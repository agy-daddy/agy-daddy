'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const HOST_ROOT = process.env.AGY_DADDY_HOST_DIR
  ? path.resolve(process.env.AGY_DADDY_HOST_DIR)
  : path.resolve(PLUGIN_ROOT, '..', 'agy-daddy-host');
const { createMockHostHarness } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));

const {
  SshUsageStore,
  extractSshHostFromWindowLabel
} = require('../src/ssh-usage-store');
const {
  filterCallsBySource,
  summarizeApiCost
} = require('../src/pricing-ledger');
const {
  normalizeHexColor,
  interpolateHexColors,
  parseHeatmapCustomLevels,
  formatHeatmapCustomLevels,
  parseHeatmapCustomRange,
  resolveHeatmapLevels,
  applyColorSchemeToPanel
} = require('../src/color-schemes');
const { renderHeatmapSvg } = require('../src/heatmap-svg');

// PLUGIN_ROOT already defined above

async function waitUntil(predicate, timeoutMs = 2000, intervalMs = 20) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return Boolean(predicate());
}

test('SSH 只读按天聚合存储：去重、容错、主机解析与不污染本地 ledger', () => {
  assert.equal(extractSshHostFromWindowLabel('my-project [SSH: prod-gpu-01] - Antigravity'), 'prod-gpu-01');
  assert.equal(extractSshHostFromWindowLabel('vscode-remote://ssh-remote+dev-box/home/user'), 'dev-box');
  assert.equal(extractSshHostFromWindowLabel('local-workspace'), null);

  let mem = null;
  const storage = {
    readJson(_name, fallback) {
      return mem ? { ok: true, data: mem, corrupted: false } : { ok: true, data: fallback, corrupted: false };
    },
    writeJson(_name, data) {
      mem = JSON.parse(JSON.stringify(data));
      return { ok: true };
    }
  };

  const store = new SshUsageStore(storage);
  store.load();

  const first = store.upsertDailySnapshots([
    {
      hostId: 'prod-gpu-01',
      hostLabel: 'prod-gpu-01',
      date: '2026-12-08',
      inputTokens: 1000,
      outputTokens: 500,
      cacheReadTokens: 200,
      callsCount: 4,
      byModel: {
        'gemini-4-hydrogen': { inputTokens: 1000, outputTokens: 500, cacheReadTokens: 200, calls: 4 }
      }
    },
    // 非法记录应被安全忽略
    { hostId: 'bad', date: 'invalid-date', totalTokens: 999 },
    { hostId: 'zero', date: '2026-12-08', totalTokens: -10 }
  ], { syncedAt: 1700000000000 });

  assert.equal(first.changed, true);
  assert.equal(first.updatedCount, 1);

  // 重复同步相同快照不产生变更（幂等去重）
  const dup = store.upsertDailySnapshots([
    {
      hostId: 'prod-gpu-01',
      hostLabel: 'prod-gpu-01',
      date: '2026-12-08',
      inputTokens: 1000,
      outputTokens: 500,
      cacheReadTokens: 200,
      callsCount: 4,
      byModel: {
        'gemini-4-hydrogen': { inputTokens: 1000, outputTokens: 500, cacheReadTokens: 200, calls: 4 }
      }
    }
  ], { syncedAt: 1700000005000 });
  assert.equal(dup.changed, false);

  // 增量呼叫聚合
  const ing = store.ingestSshCalls([
    { source: 'ssh', date: '2026-12-09', model: 'claude-4-sonnet', inputTokens: 300, outputTokens: 100 },
    { source: 'ssh', date: '2026-12-09', model: 'claude-4-sonnet', inputTokens: 200, outputTokens: 50 }
  ], { hostId: 'dev-box', hostLabel: 'dev-box' });
  assert.equal(ing.changed, true);

  const status = store.getStatus();
  assert.equal(status.hasRecords, true);
  assert.equal(status.hostsCount, 2);
  assert.equal(status.totalDays, 2);
  assert.equal(status.totalTokens, 1700 + 650);

  const vCalls = store.toVirtualCalls();
  assert.equal(vCalls.length, 2);
  assert.ok(vCalls.every((c) => c.source === 'ssh' && c.aggregated === true));
  const summary = summarizeApiCost(vCalls);
  assert.equal(summary.totalTokens, 2350);
  assert.equal(summary.callsCount, 6);

  // 损坏 JSON 容错
  const corruptStore = new SshUsageStore({
    readJson: () => ({ ok: false, data: null, corrupted: true }),
    writeJson: () => ({ ok: true })
  });
  const loadRes = corruptStore.load();
  assert.equal(loadRes.ok, false);
  assert.equal(loadRes.corrupted, true);
  assert.equal(corruptStore.getStatus().hasRecords, false);
});

test('5 档色阶校验、线性插值、异常 HEX 回退与 SVG 渲染', () => {
  assert.equal(normalizeHexColor('#AbC'), '#aabbcc');
  assert.equal(normalizeHexColor('8b5cf6'), '#8b5cf6');
  assert.equal(normalizeHexColor('#12345'), null);
  assert.equal(normalizeHexColor('rgb(1,2,3)'), null);
  assert.equal(normalizeHexColor(''), null);

  const interp = interpolateHexColors('#000000', '#ffffff', 5);
  assert.deepEqual(interp, ['#000000', '#404040', '#808080', '#bfbfbf', '#ffffff']);
  assert.equal(interpolateHexColors('xyz', '#ffffff', 5), null);

  const parsed = parseHeatmapCustomLevels(['#111111', 'invalid', '#333333', '#444444', '#555555']);
  assert.deepEqual(parsed, ['#111111', null, '#333333', '#444444', '#555555']);
  assert.equal(parseHeatmapCustomLevels('invalid,nope'), null);

  const merged = resolveHeatmapLevels(['#a0a0a0', '#b0b0b0', '#c0c0c0', '#d0d0d0', '#e0e0e0'], parsed);
  assert.deepEqual(merged, ['#111111', '#b0b0b0', '#333333', '#444444', '#555555']);

  assert.equal(formatHeatmapCustomLevels(parsed), '#111111,,#333333,#444444,#555555');
  assert.deepEqual(parseHeatmapCustomRange('#27272a,#c4b5fd'), { start: '#27272a', end: '#c4b5fd' });
  assert.equal(parseHeatmapCustomRange('#27272a,xyz'), null);

  const fakeEl = {
    attrs: {},
    props: new Map(),
    setAttribute(k, v) { this.attrs[k] = v; },
    style: {
      setProperty(k, v) { fakeEl.props.set(k, v); },
      removeProperty(k) { fakeEl.props.delete(k); }
    }
  };
  applyColorSchemeToPanel(fakeEl, 'default', ['#101010', '#202020', '#303030', '#404040', '#505050']);
  assert.equal(fakeEl.props.get('--ag-custom-heat-lvl-0'), '#101010');
  assert.equal(fakeEl.props.get('--ag-custom-heat-lvl-4'), '#505050');

  applyColorSchemeToPanel(fakeEl, 'default', null);
  assert.equal(fakeEl.props.has('--ag-custom-heat-lvl-0'), false);

  const svg = renderHeatmapSvg(
    { weeks: 1, days: [{ date: '2026-12-09', tokens: 100, level: 4 }] },
    { customHeatLevels: ['#101010', '#202020', '#303030', '#404040', '#8b5cf6'] }
  );
  assert.match(svg, /var\(--ag-custom-heat-lvl-4, #8b5cf6\)/);
});

test('4 来源筛选（全部/桌面端/CLI/SSH）数据一致性与 CSV 导出口径同步', async () => {
  const calls = [
    { id: 'd1', source: 'desktop', model: 'gemini-4-hydrogen', inputTokens: 1000, outputTokens: 200, timestamp: Date.now() },
    { id: 'c1', source: 'cli', model: 'gemini-4-hydrogen', inputTokens: 500, outputTokens: 100, timestamp: Date.now() },
    { id: 's1', source: 'ssh', aggregated: true, callsCount: 3, model: 'claude-4-sonnet', inputTokens: 300, outputTokens: 100, timestamp: Date.now() }
  ];
  assert.equal(filterCallsBySource(calls, { sourceFilter: 'all' }).length, 3);
  assert.equal(filterCallsBySource(calls, { sourceFilter: 'desktop' }).length, 1);
  assert.equal(filterCallsBySource(calls, { sourceFilter: 'cli' }).length, 1);
  assert.equal(filterCallsBySource(calls, { sourceFilter: 'ssh' }).length, 1);
  assert.equal(filterCallsBySource(calls, { includeSshUsage: false }).length, 2);

  const harness = createMockHostHarness({
    onRpc: (method) => {
      if (method === 'GetUserStatus') {
        return { userStatus: { userTier: { id: 'g1-ultra-tier', name: 'Google AI Ultra' } } };
      }
      return {};
    }
  });
  try {
    const { port, hostToken } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port, hostToken });

    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });
    const usageService = harness.bus.getServiceProxy('usage');
    assert.ok(usageService, 'Expected usage service');

    await usageService.recordCalls([
      { callId: 'ide-call-1', source: 'desktop', model: 'gemini-4-hydrogen', inputTokens: 2000, outputTokens: 500, timestamp: Date.now() },
      { callId: 'cli-call-1', source: 'cli', model: 'gemini-4-hydrogen', inputTokens: 1000, outputTokens: 200, timestamp: Date.now() }
    ]);
    const d = new Date();
    const localToday = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    await usageService.ingestSshSnapshots([
      {
        hostId: 'gpu-node-a',
        hostLabel: 'gpu-node-a',
        date: localToday,
        inputTokens: 4000,
        outputTokens: 1000,
        callsCount: 2,
        byModel: { 'claude-4-sonnet': { inputTokens: 4000, outputTokens: 1000, calls: 2 } }
      }
    ]);

    const allSum = await usageService.getSummary({ sourceFilter: 'all' });
    const ideSum = await usageService.getSummary({ sourceFilter: 'desktop' });
    const cliSum = await usageService.getSummary({ sourceFilter: 'cli' });
    const sshSum = await usageService.getSummary({ sourceFilter: 'ssh' });

    assert.equal(ideSum.totalTokens, 2500);
    assert.equal(cliSum.totalTokens, 1200);
    assert.equal(sshSum.totalTokens, 5000);
    assert.equal(allSum.totalTokens, 8700);
    assert.equal(allSum.sshStatus.hasRecords, true);
    assert.equal(allSum.sshStatus.hostsCount, 1);

    const csvSsh = await usageService.exportCsv({ sourceFilter: 'ssh', period: 'allTime' });
    assert.equal(csvSsh.rowCount, 1);
    assert.match(csvSsh.csv, /claude-4-sonnet/);
    assert.doesNotMatch(csvSsh.csv, /gemini-4-hydrogen/);

    const csvCli = await usageService.exportCsv({ sourceFilter: 'cli', period: 'allTime' });
    assert.equal(csvCli.rowCount, 1);
    assert.match(csvCli.csv, /gemini-4-hydrogen/);
    assert.doesNotMatch(csvCli.csv, /claude-4-sonnet/);
  } finally {
    await harness.cleanup();
  }
});

test('前端交互：来源筛选栏、5 档调色抽屉、自定义取色器与 EyeDropper 降级', async () => {
  const schema = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'settings.schema.json'), 'utf8'));
  const keys = new Set(schema.fields.map((f) => f.key));
  assert.ok(keys.has('colorScheme'));
  assert.equal(keys.has('includeSshUsage'), false);
  assert.equal(keys.has('heatmapCustomLevels'), false);
  assert.equal(keys.has('heatmapCustomRange'), false);

  const harness = createMockHostHarness({
    onRpc: (method) => {
      if (method === 'GetUserStatus') {
        return { userStatus: { userTier: { id: 'g1-ultra-tier', name: 'Google AI Ultra' } } };
      }
      return {};
    }
  });
  const origEyeDropper = globalThis.EyeDropper;
  const origWin = globalThis.window;
  try {
    const { port, hostToken } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port, hostToken });

    // 先验证无 EyeDropper 时正常渲染且无吸管按钮
    delete globalThis.EyeDropper;
    if (globalThis.window) delete globalThis.window.EyeDropper;

    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });
    const usageService = harness.bus.getServiceProxy('usage');
    await usageService.recordCalls([
      { callId: 'ui-d1', source: 'desktop', model: 'gemini-4-hydrogen', inputTokens: 1500, outputTokens: 300, timestamp: Date.now() },
      { callId: 'ui-c1', source: 'cli', model: 'gemini-4-hydrogen', inputTokens: 600, outputTokens: 100, timestamp: Date.now() }
    ]);

    const shadowRoot = harness.mockDoc.getElementById('agy-daddy-host').shadowRoot;
    const unit = shadowRoot.querySelector('#agy-topbar-slots').children.find((c) => c.id === 'agy-unit-agy-daddy.usage-tokens');
    unit.click();
    await new Promise((r) => setTimeout(r, 80));

    const panel = shadowRoot.querySelector('#agy-usage-panel');
    assert.ok(panel.querySelector('[data-usage-source-bar="true"]'), 'Expected source filter bar');
    assert.equal(panel.querySelector('[data-usage-source-filter="ssh"]'), null, 'SSH tab hidden when no SSH records');

    // 注入 SSH 记录并刷新
    const d = new Date();
    const localToday = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    await usageService.ingestSshSnapshots([
      { hostId: 'ssh-box', hostLabel: 'ssh-box', date: localToday, inputTokens: 2000, outputTokens: 400, callsCount: 1 }
    ]);
    const pushedState = harness.bus.getState('state:usage.summary@1')?.value;
    if (pushedState) {
      harness.rendererHost.setStickyState('state:usage.summary@1', pushedState);
    }
    await new Promise((r) => setTimeout(r, 60));

    const sshBtn = panel.querySelector('[data-usage-source-filter="ssh"]');
    assert.ok(sshBtn, 'SSH tab should appear when SSH records exist');
    sshBtn.click();
    await new Promise((r) => setTimeout(r, 80));
    const sshBtnAfter = panel.querySelector('[data-usage-source-filter="ssh"]');
    assert.equal(sshBtnAfter.getAttribute('aria-selected'), 'true');

    // 展开 5 档热力图调色抽屉
    const legendToggle = panel.querySelector('[data-usage-heatmap-legend-toggle="true"]');
    assert.ok(legendToggle, 'Expected heatmap legend toggle button');
    legendToggle.click();
    const drawer = panel.querySelector('[data-usage-heat-editor="true"]');
    assert.ok(drawer, 'Expected heatmap editor drawer');

    // 点击第 4 档（index=3）打开内置颜色选取器（无 EyeDropper）
    const lv4Btn = panel.querySelector('[data-usage-heat-level-btn="3"]');
    lv4Btn.click();
    const picker = panel.querySelector('[data-usage-color-picker="true"]');
    assert.ok(picker, 'Expected color picker popover');
    assert.equal(panel.querySelector('[data-usage-picker-eyedropper="true"]'), null, 'EyeDropper button hidden when unsupported');

    // 输入非法 HEX 应报错且不破坏现有设置
    const hexInput = panel.querySelector('[data-usage-picker-hex-input="true"]');
    hexInput.value = 'not-hex';
    hexInput.dispatchEvent({ type: 'input', target: hexInput });
    assert.ok(panel.querySelector('[data-usage-picker-error="true"]'), 'Expected invalid HEX error');

    // 输入合法 HEX 应生效并写入设置
    const hexInput2 = panel.querySelector('[data-usage-picker-hex-input="true"]');
    hexInput2.value = '#8b5cf6';
    hexInput2.dispatchEvent({ type: 'input', target: hexInput2 });
    assert.ok(
      await waitUntil(() => String(harness.getPluginSettings('agy-daddy.usage').heatmapCustomLevels || '').includes('#8b5cf6')),
      'Expected #8b5cf6 to be persisted in heatmapCustomLevels'
    );

    // 点击两端插值
    const beforeInterpolate = String(harness.getPluginSettings('agy-daddy.usage').heatmapCustomLevels || '');
    panel.querySelector('[data-usage-heat-interpolate="true"]').click();
    assert.ok(
      await waitUntil(() => {
        const val = String(harness.getPluginSettings('agy-daddy.usage').heatmapCustomLevels || '');
        return val !== beforeInterpolate && !val.includes('#8b5cf6') && val.split(',').length === 5;
      }),
      'Expected 5 interpolated colors in heatmapCustomLevels'
    );

    // 模拟支持 EyeDropper 的环境（注入到 mockDoc.defaultView 以兼容 isolated vm.Context）
    const MockEyeDropper = class MockEyeDropper {
      async open() { return { sRGBHex: '#6366f1' }; }
    };
    globalThis.EyeDropper = MockEyeDropper;
    if (globalThis.window) globalThis.window.EyeDropper = MockEyeDropper;
    if (harness.mockDoc) {
      harness.mockDoc.defaultView = { ...(harness.mockDoc.defaultView || {}), EyeDropper: MockEyeDropper };
    }
    panel.querySelector('[data-usage-heat-level-btn="2"]').click();
    const eyeBtn = panel.querySelector('[data-usage-picker-eyedropper="true"]');
    assert.ok(eyeBtn, 'EyeDropper button should appear when supported');
    eyeBtn.click();
    assert.ok(
      await waitUntil(() => String(harness.getPluginSettings('agy-daddy.usage').heatmapCustomLevels || '').includes('#6366f1')),
      'Expected #6366f1 from EyeDropper to be persisted in heatmapCustomLevels'
    );

    // 恢复预设
    panel.querySelector('[data-usage-heat-reset="true"]').click();
    assert.ok(
      await waitUntil(() => harness.getPluginSettings('agy-daddy.usage').heatmapCustomLevels === ''),
      'Expected heatmapCustomLevels to reset to empty string'
    );
  } finally {
    if (origEyeDropper === undefined) delete globalThis.EyeDropper;
    else globalThis.EyeDropper = origEyeDropper;
    if (origWin !== undefined) globalThis.window = origWin;
    await harness.cleanup();
  }
});
