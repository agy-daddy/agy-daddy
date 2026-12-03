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
  MIN_POLL_INTERVAL_MS,
  DEFAULT_POLL_INTERVAL_MS,
  MAX_POLL_INTERVAL_MS,
  normalizeQuotaSettings: normalizeNodeQuotaSettings,
  classifyRpcBackoffError,
  getPassiveFreshWindowMs,
  activate,
  deactivate
} = require('../src/node');
const rendererModule = require('../src/renderer');
const {
  parseQuotaFraction,
  computeUsedFraction,
  formatQuotaDisplayPercent,
  formatQuotaResetMeta,
  buildModelQuotaSnapshot,
  getQuotaAccentToken,
  DEFAULT_CAPSULE_COLOR_RULES,
  serializeCapsuleColorRule,
  parseCapsuleColorRule,
  evaluateCapsuleColorRules
} = require('../src/quota-engine');

test('parseQuotaFraction / formatQuotaResetMeta 与共享池分组解析', () => {
  // quota_summary_bucket 缺省字段不得误判耗尽
  const missingBucket = parseQuotaFraction({ resetTime: '2026-11-22T00:00:00Z' }, { schemaKind: 'quota_summary_bucket' });
  assert.equal(missingBucket.fraction, null);
  assert.equal(missingBucket.isExhausted, false);

  // codeium_quota_info scalar float 省略 0 + resetTime -> 耗尽
  const protoZero = parseQuotaFraction({ resetTime: '2026-11-22T00:00:00Z' }, { schemaKind: 'codeium_quota_info' });
  assert.equal(protoZero.fraction, 0);
  assert.equal(protoZero.isExhausted, true);

  // amount / total ratio
  const ratio = parseQuotaFraction({ remainingAmount: '30', totalAmount: '100' });
  assert.equal(ratio.fraction, 0.3);
  assert.equal(computeUsedFraction(0.3), 0.7);
  assert.equal(formatQuotaDisplayPercent(0.3, 'remaining'), '30%');
  assert.equal(formatQuotaDisplayPercent(0.3, 'used'), '70%');

  const nowMs = Date.parse('2026-11-21T10:00:00Z');
  const cd = formatQuotaResetMeta('2026-11-21T12:30:00Z', nowMs);
  assert.equal(cd.countdownText, '2小时30分');

  const snap = buildModelQuotaSnapshot({
    nowMs,
    quotaSummaryRes: {
      groups: [
        {
          groupId: 'gemini_main',
          displayName: 'Gemini',
          buckets: [
            { window: '5h', remainingFraction: 0.85, resetTime: '2026-11-21T13:00:00Z' },
            { window: 'weekly', remainingFraction: 0.60, resetTime: '2026-11-25T00:00:00Z' }
          ]
        },
        { groupId: '3p_pool', displayName: 'Claude / 3P', buckets: [{ window: 'weekly', remainingFraction: 0.15, resetTime: '2026-11-25T00:00:00Z' }] }
      ]
    }
  });
  assert.equal(snap.gemini.percentText, '60%');
  assert.equal(snap.gemini.usedPercentText, '40%');
  assert.equal(snap.pools[0].fiveHourBucket.percentText, '85%');
  assert.equal(snap.pools[0].weeklyBucket.percentText, '60%');
  assert.equal(snap.pools[0].tightestPercentText, '剩余最少 60%');
  assert.equal(snap.pools[0].highestUsedPercentText, '已用最多 40%');
  assert.equal(snap.claude.percentText, '15%');
  assert.equal(snap.tightestPercentText, '剩余最少 15%');
  assert.equal(snap.highestUsedPercentText, '已用最多 85%');
  assert.match(getQuotaAccentToken(0.85), /#71717a|currentColor/);
  assert.match(getQuotaAccentToken(0.15), /#ef4444/);
});

test('胶囊颜色规则解析、序列化、优先级匹配与禁用语义', () => {
  const canonical = parseCapsuleColorRule('claude_weekly:remaining<=20:#8b5cf6');
  assert.ok(canonical);
  assert.equal(canonical.target, 'claude_weekly');
  assert.equal(canonical.metric, 'remaining');
  assert.equal(canonical.operator, 'lte');
  assert.equal(canonical.threshold, 20);
  assert.equal(canonical.color, '#8b5cf6');
  assert.equal(canonical.summary, 'Claude Week 剩余 ≤ 20%');
  assert.equal(serializeCapsuleColorRule(canonical), 'claude_weekly:remaining<=20:#8b5cf6');

  const shorthand1 = parseCapsuleColorRule('claude_weekly <= 20% -> purple');
  assert.equal(shorthand1?.color, '#8b5cf6');
  assert.equal(shorthand1?.raw, 'claude_weekly:remaining<=20:#8b5cf6');

  const shorthand2 = parseCapsuleColorRule('gemini_5h used >= 80% #3b82f6');
  assert.equal(shorthand2?.target, 'gemini_5h');
  assert.equal(shorthand2?.metric, 'used');
  assert.equal(shorthand2?.operator, 'gte');
  assert.equal(shorthand2?.threshold, 80);
  assert.equal(shorthand2?.color, '#3b82f6');
  assert.equal(shorthand2?.summary, 'Gemini 5H 已用 ≥ 80%');

  const snap = buildModelQuotaSnapshot({
    nowMs: Date.parse('2026-11-21T10:00:00Z'),
    quotaSummaryRes: {
      groups: [
        {
          groupId: 'shared_gemini_main',
          displayName: 'Gemini Pool',
          buckets: [
            { window: '5h', remainingFraction: 0.72, resetTime: '2026-11-21T13:00:00Z' },
            { window: 'weekly', remainingFraction: 0.85, resetTime: '2026-11-25T00:00:00Z' }
          ]
        },
        {
          groupId: 'shared_3p_pool',
          displayName: 'Claude Pool',
          buckets: [
            { window: '5h', remainingFraction: 0.90, resetTime: '2026-11-21T13:00:00Z' },
            { window: 'weekly', remainingFraction: 0.45, resetTime: '2026-11-25T00:00:00Z' }
          ]
        }
      ]
    }
  });

  // 按顺序匹配，第一条命中生效
  const r1 = evaluateCapsuleColorRules(snap, [
    'claude_weekly:remaining<=50:#8b5cf6',
    'gemini_5h:used>=25:#22c55e'
  ]);
  assert.equal(r1.matched, true);
  assert.equal(r1.color, '#8b5cf6');
  assert.equal(r1.matchedWindowKey, 'weekly');

  const r2 = evaluateCapsuleColorRules(snap, [
    'gemini_5h:used>=25:#22c55e',
    'claude_weekly:remaining<=50:#8b5cf6'
  ]);
  assert.equal(r2.matched, true);
  assert.equal(r2.color, '#22c55e');
  assert.equal(r2.matchedWindowKey, '5h');

  // any_weekly 精确筛选 weekly 窗口
  const r3 = evaluateCapsuleColorRules(snap, ['any_weekly:remaining<=50:#3b82f6']);
  assert.equal(r3.matched, true);
  assert.equal(r3.color, '#3b82f6');

  // 空数组明确关闭规则着色
  const rEmpty = evaluateCapsuleColorRules(snap, []);
  assert.deepEqual(rEmpty, { matched: false, color: '', tone: '', rule: null });
});

test('插件契约：主题门禁、isolated 隔离世界、统一 Popover 包壳、5H/Week 倒计时、已用/剩余切换、自定义颜色规则与零残留 dispose', async () => {
  const forbidden = [/#10b981/i, /#34d399/i, /#059669/i, /#38bdf8/i, /#7dd3fc/i, /#fb923c/i, /#c2410c/i];
  for (const file of fs.readdirSync(path.join(PLUGIN_ROOT, 'src'))) {
    const src = fs.readFileSync(path.join(PLUGIN_ROOT, 'src', file), 'utf8');
    for (const re of forbidden) assert.equal(re.test(src), false, `${file} violated theme gate: ${re}`);
  }

  const onRpc = (method) => {
    if (method === 'RetrieveUserQuotaSummary') {
      return {
        groups: [
          {
            groupId: 'shared_gemini_main',
            displayName: 'Gemini Pool',
            buckets: [
              { window: '5h', remainingFraction: 0.72, resetTime: new Date(Date.now() + 3600000).toISOString() },
              { window: 'weekly', remainingFraction: 0.85, resetTime: new Date(Date.now() + 3 * 86400000).toISOString() }
            ]
          },
          {
            groupId: 'shared_3p_pool',
            displayName: 'Claude Pool',
            buckets: [
              { window: '5h', remainingFraction: 0.90, resetTime: new Date(Date.now() + 7200000).toISOString() },
              { window: 'weekly', remainingFraction: 0.45, resetTime: new Date(Date.now() + 2 * 86400000).toISOString() }
            ]
          }
        ]
      };
    }
    return { userStatus: { cascadeModelConfigData: { clientModelConfigs: [] } } };
  };

  const baseFetch = globalThis.fetch;
  let inFlightSettingsSaves = 0;
  let completedSettingsSaves = 0;
  globalThis.fetch = async function trackedFetch(input, init) {
    const rawUrl = typeof input === 'string' ? input : input?.url;
    let isSettingsSave = false;
    if (typeof rawUrl === 'string' && rawUrl.includes('/host/settings') && typeof init?.body === 'string') {
      try {
        const body = JSON.parse(init.body);
        isSettingsSave = body?.action === 'update' || body?.action === 'save';
      } catch {}
    }
    if (!isSettingsSave) {
      return baseFetch.apply(this, arguments);
    }
    inFlightSettingsSaves += 1;
    let settled = false;
    const markSettled = () => {
      if (settled) return;
      settled = true;
      inFlightSettingsSaves = Math.max(0, inFlightSettingsSaves - 1);
      completedSettingsSaves += 1;
    };
    try {
      const resp = await baseFetch.apply(this, arguments);
      const origJson = typeof resp?.json === 'function' ? resp.json.bind(resp) : null;
      if (!origJson) {
        setImmediate(markSettled);
        return resp;
      }
      resp.json = async () => {
        try {
          return await origJson();
        } finally {
          // Wait one macrotask turn so hostBridgePost -> updatePluginSettings -> commitFieldValue's final renderSettingsBody() completes.
          setImmediate(markSettled);
        }
      };
      return resp;
    } catch (err) {
      markSettled();
      throw err;
    }
  };

  const harness = createMockHostHarness({ onRpc });
  const quotaStateWaiters = new Set();
  try {
    const { port, hostToken } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port, hostToken });

    // 监听跨世界 state:quota.snapshot@1 广播（供 context 胶囊等消费）
    const observedQuotaStates = [];
    const waitForCondition = async (predicate, { timeoutMs = 5000, intervalMs = 5, label = 'condition' } = {}) => {
      const deadline = Date.now() + timeoutMs;
      while (!predicate()) {
        if (Date.now() >= deadline) {
          throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}`);
        }
        await new Promise((r) => setTimeout(r, intervalMs));
      }
    };
    const waitForQuotaState = (predicate, label = 'state:quota.snapshot@1', timeoutMs = 5000) => new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        quotaStateWaiters.delete(onState);
        clearTimeout(timer);
      };
      const onState = (val) => {
        if (settled) return;
        let matched = false;
        try {
          matched = Boolean(predicate(val));
        } catch (err) {
          settled = true;
          cleanup();
          reject(err);
          return;
        }
        if (matched) {
          settled = true;
          cleanup();
          resolve(val);
        }
      };
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(`Timed out after ${timeoutMs}ms waiting for ${label}`));
      }, timeoutMs);
      quotaStateWaiters.add(onState);
    });
    await harness.rendererHost.mountPlugin('test.quota.obs', {
      mount(ctx) {
        ctx.state.subscribe('state:quota.snapshot@1', (val) => {
          observedQuotaStates.push(val);
          for (const waiter of Array.from(quotaStateWaiters)) {
            waiter(val);
          }
        });
      }
    });

    // 1. 不装 usage/subscription 在 isolated 隔离世界独立启动
    const loaded = await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });
    assert.equal(loaded.manifest.world, 'isolated');
    assert.equal(loaded.trust.world, 'isolated');
    assert.equal((loaded.manifest.permissions || []).includes('page:main-world'), false);
    assert.equal('migrations' in (loaded.manifest.contributes || {}), false);

    const quotaSvc = harness.bus.getServiceProxy('quota');
    const st1 = await quotaSvc.getSnapshot();
    assert.equal(st1.ultraSubTier, null);
    assert.equal(st1.quotaMultiplier, 1);
    assert.equal(st1.gemini.percentText, '72%');
    assert.equal(st1.claude.percentText, '45%');

    const mob1 = await quotaSvc.getMobileSnapshot();
    assert.equal(mob1.gemini.fiveHour.remainingPercent, 72);
    assert.equal(mob1.gemini.weekly.remainingPercent, 85);
    assert.equal(mob1.claude.fiveHour.remainingPercent, 90);
    assert.equal(mob1.claude.weekly.remainingPercent, 45);
    assert.ok(mob1.gemini.fiveHour.countdownText);
    assert.ok(mob1.claude.weekly.countdownText);

    // 验证 isolated renderer 已发布 state:quota.snapshot@1 给跨世界订阅者
    assert.ok(observedQuotaStates.length >= 1);
    assert.equal(observedQuotaStates[observedQuotaStates.length - 1].gemini.percentText, '72%');

    const shadowRoot = harness.mockDoc.getElementById('agy-daddy-host').shadowRoot;
    const barChildren = shadowRoot.querySelector('#agy-topbar-slots').children;
    const quotaBtn = barChildren.find((c) => c.id === 'agy-unit-agy-daddy.quota-quota');
    assert.ok(quotaBtn);
    assert.match(quotaBtn.textContent, /G:72%.*C:45%/);
    assert.match(quotaBtn.textContent, /5H:/);
    assert.match(quotaBtn.textContent, /W:/);

    // 验证自定义颜色规则：Claude Week <= 50% -> 紫色 (#8b5cf6)
    await harness.updatePluginSettings('agy-daddy.quota', {
      capsuleColorRules: ['claude_weekly:remaining<=50:#8b5cf6', 'gemini_5h:used>=25:#22c55e']
    });
    assert.equal(quotaBtn.getAttribute('data-custom-color'), '#8b5cf6');
    assert.match(quotaBtn.getAttribute('title') || '', /Claude Week/);

    // 调整顺序让 Gemini 5H 已用 >= 25% -> 绿色 (#22c55e) 在前
    await harness.updatePluginSettings('agy-daddy.quota', {
      capsuleColorRules: ['gemini_5h:used>=25:#22c55e', 'claude_weekly:remaining<=50:#8b5cf6']
    });
    assert.equal(quotaBtn.getAttribute('data-custom-color'), '#22c55e');

    // 清空规则则取消自定义胶囊颜色
    await harness.updatePluginSettings('agy-daddy.quota', {
      capsuleColorRules: []
    });
    assert.equal(quotaBtn.getAttribute('data-custom-color'), null);

    // 低于 30000ms 下限或超过 3600000ms 上限的 pollIntervalMs、超界 pollJitterPercent 应被 Schema 校验拒绝
    const rejectedPollRes = await harness.updatePluginSettings('agy-daddy.quota', {
      pollIntervalMs: 15000
    });
    assert.equal(rejectedPollRes.ok, false);
    const rejectedHighPollRes = await harness.updatePluginSettings('agy-daddy.quota', {
      pollIntervalMs: 4000000
    });
    assert.equal(rejectedHighPollRes.ok, false);
    const rejectedJitterHighRes = await harness.updatePluginSettings('agy-daddy.quota', {
      pollJitterPercent: 60
    });
    assert.equal(rejectedJitterHighRes.ok, false);
    const rejectedJitterNegRes = await harness.updatePluginSettings('agy-daddy.quota', {
      pollJitterPercent: -5
    });
    assert.equal(rejectedJitterNegRes.ok, false);

    // 验证托管配置实时生效：开放高频/低频间隔（30s–60m）+ 随机偏移量 + off / 5h / weekly / both 四态倒计时切换
    const validPollRes = await harness.updatePluginSettings('agy-daddy.quota', {
      topbarCountdownMode: 'off',
      pollIntervalMs: 300000,
      pollJitterPercent: 35
    });
    assert.equal(validPollRes.ok, true);
    assert.equal(harness.getPluginSettings('agy-daddy.quota').pollIntervalMs, 300000);
    assert.equal(harness.getPluginSettings('agy-daddy.quota').pollJitterPercent, 35);
    assert.doesNotMatch(quotaBtn.textContent, /\(/);

    await harness.updatePluginSettings('agy-daddy.quota', {
      topbarCountdownMode: '5h'
    });
    assert.match(quotaBtn.textContent, /\(5H:/);
    assert.doesNotMatch(quotaBtn.textContent, /W:/);

    await harness.updatePluginSettings('agy-daddy.quota', {
      topbarCountdownMode: 'weekly'
    });
    assert.match(quotaBtn.textContent, /\(W:/);
    assert.doesNotMatch(quotaBtn.textContent, /5H:/);

    await harness.updatePluginSettings('agy-daddy.quota', {
      topbarCountdownMode: 'both'
    });
    assert.match(quotaBtn.textContent, /\(5H:.*W:/);

    // 验证统一 Popover 包壳与标题「额度监控」（宿主渲染 .ag-panel-head + ⚙ + ✕，插件内容区不重复绘制）
    const outerPopover = shadowRoot.querySelector('[data-agy-popover="agy-daddy.quota:quota-panel"]');
    assert.ok(outerPopover);
    assert.match(outerPopover.querySelector('.ag-panel-title')?.textContent || outerPopover.textContent, /额度监控/);
    assert.ok(outerPopover.querySelector('.ag-popover-settings-btn'));
    assert.ok(outerPopover.querySelector('.ag-popover-close-btn'));

    const quotaPanel = shadowRoot.querySelector('#agy-quota-panel');
    assert.ok(quotaPanel);
    assert.equal(quotaPanel.querySelector('.ag-panel-head'), null, 'Plugin body must not duplicate .ag-panel-head');
    assert.equal(quotaPanel.querySelector('[data-quota-rules-toggle]'), null, 'Popover must keep rules configuration in Settings page');
    assert.equal(quotaPanel.querySelector('[data-quota-rules-editor]'), null);
    assert.match(quotaPanel.textContent, /剩余最少 45%/);
    assert.match(quotaPanel.textContent, /5h 剩余:/);
    assert.match(quotaPanel.textContent, /每周 剩余:/);

    // 打开宿主统一「设置页面」中的额度监控详情页，验证颜色规则可视化编辑器与顶栏实时联动
    const quotaSchema = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'settings.schema.json'), 'utf8'));
    harness.rendererHost.configure({
      pluginMeta: {
        'agy-daddy.quota': {
          id: 'agy-daddy.quota',
          displayName: '额度监控',
          version: loaded.manifest.version,
          trustLevel: 'T0',
          settingsSchema: quotaSchema,
          settingsValues: harness.getPluginSettings('agy-daddy.quota')
        }
      }
    });
    await harness.rendererHost.openSettings({ tab: 'plugins', pluginId: 'agy-daddy.quota' });
    const ruleEditor = shadowRoot.querySelector('[data-rule-editor="capsuleColorRules"]');
    assert.ok(ruleEditor, 'Expected capsuleColorRules visual rule editor in Settings page');

    const targetSel = ruleEditor.querySelector('[data-rule-target="capsuleColorRules"]');
    const metricSel = ruleEditor.querySelector('[data-rule-metric="capsuleColorRules"]');
    const thrInput = ruleEditor.querySelector('[data-rule-threshold="capsuleColorRules"]');
    const blueSwatch = ruleEditor.querySelector('[data-rule-color-preset="capsuleColorRules:#3b82f6"]');
    targetSel.value = 'claude_weekly';
    metricSel.value = 'remaining<=';
    thrInput.value = '50';
    blueSwatch.click();

    const addRuleBtn = ruleEditor.querySelector('[data-list-add="capsuleColorRules"]');
    assert.ok(addRuleBtn);
    const expectedAddSave = completedSettingsSaves + 1;
    addRuleBtn.click();
    await waitForCondition(
      () =>
        completedSettingsSaves >= expectedAddSave &&
        inFlightSettingsSaves === 0 &&
        JSON.stringify(harness.getPluginSettings('agy-daddy.quota').capsuleColorRules) ===
          JSON.stringify(['claude_weekly:remaining<=50:#3b82f6']) &&
        quotaBtn.getAttribute('data-custom-color') === '#3b82f6',
      { label: 'addRuleBtn click to persist rule, finish save response, and update topbar color' }
    );
    assert.deepEqual(
      harness.getPluginSettings('agy-daddy.quota').capsuleColorRules,
      ['claude_weekly:remaining<=50:#3b82f6']
    );
    assert.equal(quotaBtn.getAttribute('data-custom-color'), '#3b82f6');

    // 直接在设置页原地编辑该条规则的阈值和颜色
    const inlineThr = shadowRoot.querySelector('[data-rule-item-threshold="capsuleColorRules:0"]');
    assert.ok(inlineThr);
    inlineThr.value = '48';
    const expectedThrSave = completedSettingsSaves + 1;
    inlineThr.dispatchEvent({ type: 'change' });
    await waitForCondition(
      () =>
        completedSettingsSaves >= expectedThrSave &&
        inFlightSettingsSaves === 0 &&
        JSON.stringify(harness.getPluginSettings('agy-daddy.quota').capsuleColorRules) ===
          JSON.stringify(['claude_weekly:remaining<=48:#3b82f6']),
      { label: 'inline threshold change to persist updated rule and finish save response' }
    );
    assert.deepEqual(
      harness.getPluginSettings('agy-daddy.quota').capsuleColorRules,
      ['claude_weekly:remaining<=48:#3b82f6']
    );

    const inlineColor = shadowRoot.querySelector('[data-rule-item-color="capsuleColorRules:0"]');
    assert.ok(inlineColor);
    inlineColor.value = '#ec4899';
    const expectedColorSave = completedSettingsSaves + 1;
    inlineColor.dispatchEvent({ type: 'change' });
    await waitForCondition(
      () =>
        completedSettingsSaves >= expectedColorSave &&
        inFlightSettingsSaves === 0 &&
        JSON.stringify(harness.getPluginSettings('agy-daddy.quota').capsuleColorRules) ===
          JSON.stringify(['claude_weekly:remaining<=48:#ec4899']) &&
        quotaBtn.getAttribute('data-custom-color') === '#ec4899',
      { label: 'inline color change to persist updated rule, finish save response, and update topbar color' }
    );
    assert.deepEqual(
      harness.getPluginSettings('agy-daddy.quota').capsuleColorRules,
      ['claude_weekly:remaining<=48:#ec4899']
    );
    assert.equal(quotaBtn.getAttribute('data-custom-color'), '#ec4899');

    const resetRulesBtn = shadowRoot.querySelector('[data-rule-reset="capsuleColorRules"]');
    assert.ok(resetRulesBtn);
    const expectedResetSave = completedSettingsSaves + 1;
    resetRulesBtn.click();
    await waitForCondition(
      () =>
        completedSettingsSaves >= expectedResetSave &&
        inFlightSettingsSaves === 0 &&
        JSON.stringify(harness.getPluginSettings('agy-daddy.quota').capsuleColorRules) ===
          JSON.stringify([...DEFAULT_CAPSULE_COLOR_RULES]) &&
        quotaBtn.getAttribute('data-custom-color') === null,
      { label: 'resetRulesBtn click to restore default rules, finish save response, and clear topbar color' }
    );
    assert.deepEqual(
      harness.getPluginSettings('agy-daddy.quota').capsuleColorRules,
      [...DEFAULT_CAPSULE_COLOR_RULES]
    );
    assert.equal(quotaBtn.getAttribute('data-custom-color'), null);
    await harness.rendererHost.closeSettings();

    // 切换为「已使用额度」显示模式并验证顶栏与面板即时更新
    await harness.updatePluginSettings('agy-daddy.quota', {
      quotaDisplayMode: 'used'
    });
    assert.match(quotaBtn.textContent, /G:28%.*C:55%/);
    assert.match(quotaPanel.textContent, /已用最多 55%/);
    assert.match(quotaPanel.textContent, /5h 已用:/);
    assert.match(quotaPanel.textContent, /每周 已用:/);

    // 切回「剩余额度」
    await harness.updatePluginSettings('agy-daddy.quota', {
      quotaDisplayMode: 'remaining'
    });
    assert.match(quotaBtn.textContent, /G:72%.*C:45%/);
    assert.match(quotaPanel.textContent, /剩余最少 45%/);

    // 2. 上线 subscription 服务后补齐 Ultra 20x 倍率，并通过面板刷新按钮同步 UI
    harness.bus.provideService('agy-daddy.usage', 'subscription', {
      getUltraSubTier: () => '20x'
    }, { realm: 'node' });
    const st2 = await quotaSvc.refresh();
    assert.equal(st2.ultraSubTier, '20x');
    assert.equal(st2.quotaMultiplier, 20);

    const refreshBtn = quotaPanel.querySelector('button.ag-btn-primary');
    assert.ok(refreshBtn);
    const refreshedPromise = waitForQuotaState(
      (val) => val?.ultraSubTier === '20x',
      'refreshBtn click to publish Ultra 20x snapshot'
    );
    refreshBtn.click();
    await refreshedPromise;
    assert.match(quotaPanel.textContent, /Ultra 20x \(20x\)/);

    await harness.rendererHost.disposePlugin('test.quota.obs');
    await harness.unloadPlugin('agy-daddy.quota');
    assert.equal(shadowRoot.querySelector('style[data-agy-style="agy-daddy.quota"]'), null);
    harness.assertCleanDispose('agy-daddy.quota');
  } finally {
    globalThis.fetch = baseFetch;
    quotaStateWaiters.clear();
    await harness.cleanup();
  }
});

function makeQuotaSummary(remainingFraction = 0.72, nowMs = 1_700_000_000_000) {
  return {
    groups: [
      {
        groupId: 'shared_gemini_main',
        displayName: 'Gemini Pool',
        buckets: [
          { window: '5h', remainingFraction, resetTime: new Date(nowMs + 3600_000).toISOString() },
          { window: 'weekly', remainingFraction: 0.85, resetTime: new Date(nowMs + 3 * 86400_000).toISOString() }
        ]
      },
      {
        groupId: 'shared_3p_pool',
        displayName: 'Claude Pool',
        buckets: [
          { window: '5h', remainingFraction: 0.90, resetTime: new Date(nowMs + 7200_000).toISOString() },
          { window: 'weekly', remainingFraction: 0.45, resetTime: new Date(nowMs + 2 * 86400_000).toISOString() }
        ]
      }
    ]
  };
}

function createNodeHostMock({
  settings = {},
  initialState = null,
  initialStorage = null,
  onRpc = async () => ({}),
  onServiceCall = async () => ({ ok: false })
} = {}) {
  let savedSettings = { ...settings };
  let stateValue = initialState;
  let storageSnapshot = initialStorage;
  let providedQuotaSvc = null;
  const stateListeners = new Set();
  const settingsListeners = new Set();
  const rpcCalls = [];
  const stateWrites = [];
  const storageWrites = [];

  const host = {
    settings: {
      get: () => ({ ...savedSettings }),
      onChange: (fn) => {
        settingsListeners.add(fn);
        return () => settingsListeners.delete(fn);
      }
    },
    state: {
      get: async () => stateValue,
      set: async (_key, val) => {
        stateValue = val;
        stateWrites.push(val);
      },
      subscribe: (_key, fn) => {
        stateListeners.add(fn);
        return () => stateListeners.delete(fn);
      }
    },
    storage: {
      readJson: async (_file, fallback = null) => (storageSnapshot !== null ? storageSnapshot : fallback),
      writeJson: async (_file, data) => {
        storageSnapshot = { data };
        storageWrites.push(data);
      }
    },
    rpc: {
      call: async (method, body, opts) => {
        rpcCalls.push({ method, body, opts });
        return await onRpc(method, body, opts);
      }
    },
    services: {
      provide: (_name, methods) => {
        providedQuotaSvc = methods;
        return () => { providedQuotaSvc = null; };
      },
      call: async (...args) => await onServiceCall(...args)
    },
    bridge: {
      registerRoute: async () => () => {}
    }
  };

  return {
    host,
    rpcCalls,
    stateWrites,
    storageWrites,
    getQuotaService: () => providedQuotaSvc,
    emitState: (val) => {
      stateValue = val;
      for (const fn of stateListeners) fn(val);
    },
    emitSettings: (next) => {
      savedSettings = { ...next };
      for (const fn of settingsListeners) fn(savedSettings);
    },
    getListenerCounts: () => ({
      state: stateListeners.size,
      settings: settingsListeners.size
    })
  };
}

test('node.js 与 renderer.js normalizeQuotaSettings 轮询间隔 (30s–60m) 与随机偏移量 (0%–50%，默认 20%) 边界', () => {
  assert.equal(MIN_POLL_INTERVAL_MS, 30000);
  assert.equal(DEFAULT_POLL_INTERVAL_MS, 60000);
  assert.equal(MAX_POLL_INTERVAL_MS, 3600000);
  assert.equal(rendererModule.MIN_POLL_INTERVAL_MS, 30000);
  assert.equal(rendererModule.DEFAULT_POLL_INTERVAL_MS, 60000);
  assert.equal(rendererModule.MAX_POLL_INTERVAL_MS, 3600000);
  assert.equal(rendererModule.MIN_POLL_JITTER_PERCENT, 0);
  assert.equal(rendererModule.DEFAULT_POLL_JITTER_PERCENT, 20);
  assert.equal(rendererModule.MAX_POLL_JITTER_PERCENT, 50);

  const cases = [
    [undefined, 60000],
    [null, 60000],
    ['', 60000],
    [false, 60000],
    ['abc', 60000],
    [0, 60000],
    [-500, 60000],
    [5000, 30000],
    [15000, 30000],
    [29999, 30000],
    [30000, 30000],
    [45000, 45000],
    [60000, 60000],
    [600000, 600000],
    [3600000, 3600000],
    [9999999, 3600000]
  ];

  for (const [input, expected] of cases) {
    assert.equal(
      normalizeNodeQuotaSettings({ pollIntervalMs: input }).pollIntervalMs,
      expected,
      `node normalizeQuotaSettings(${String(input)})`
    );
    assert.equal(
      rendererModule.normalizeQuotaSettings({ pollIntervalMs: input }).pollIntervalMs,
      expected,
      `renderer normalizeQuotaSettings(${String(input)})`
    );
  }

  const jitterCases = [
    [undefined, 20],
    [null, 20],
    ['', 20],
    [false, 20],
    ['bad', 20],
    [0, 0],
    [-10, 0],
    [15, 15],
    [25.4, 25],
    [50, 50],
    [80, 50]
  ];
  for (const [input, expected] of jitterCases) {
    assert.equal(normalizeNodeQuotaSettings({ pollJitterPercent: input }).pollJitterPercent, expected);
    assert.equal(rendererModule.normalizeQuotaSettings({ pollJitterPercent: input }).pollJitterPercent, expected);
  }

  assert.equal(getPassiveFreshWindowMs(60000), 54000);
  assert.equal(getPassiveFreshWindowMs(60000, 0), 54000);
  assert.equal(getPassiveFreshWindowMs(60000, 20), 43200);
  assert.equal(getPassiveFreshWindowMs(30000, 20), 27000);
  assert.equal(getPassiveFreshWindowMs(15000), 27000);
  assert.equal(getPassiveFreshWindowMs(undefined), 54000);
});

test('node.js 冷启动被动水合、新鲜度缓存零 RPC、并发单飞与 RetrieveUserQuotaSummary 单接口优先', async () => {
  const baseNow = 1_700_000_000_000;

  // 1. 从 host.state 被动水合（含 { value } 解包），冷启动及新鲜期零 RPC
  const hydratedFromState = buildModelQuotaSnapshot({
    nowMs: baseNow - 20_000,
    quotaSummaryRes: makeQuotaSummary(0.75, baseNow - 20_000)
  });
  const envState = createNodeHostMock({
    initialState: { value: hydratedFromState, version: 1 },
    onRpc: async () => makeQuotaSummary(0.66, baseNow)
  });

  try {
    await activate(envState.host, { nowMs: baseNow });
    assert.equal(envState.rpcCalls.length, 0);

    const svc = envState.getQuotaService();
    const s1 = await svc.getSnapshot({ nowMs: baseNow });
    assert.equal(s1.gemini.percentText, '75%');
    assert.equal(envState.rpcCalls.length, 0);

    const mob1 = await svc.getMobileSnapshot({ nowMs: baseNow + 10_000 });
    assert.equal(mob1.gemini.fiveHour.remainingPercent, 75);
    assert.equal(envState.rpcCalls.length, 0);

    // 超过新鲜窗口 (54000ms) 后触发主动 RPC，且仅调 RetrieveUserQuotaSummary（不调 GetUserStatus）
    const s2 = await svc.getSnapshot({ nowMs: baseNow + 35_000 });
    assert.equal(s2.gemini.percentText, '66%');
    assert.deepEqual(envState.rpcCalls.map((c) => c.method), ['RetrieveUserQuotaSummary']);
  } finally {
    await deactivate();
  }

  // 2. host.state 为空时从 latest-snapshot.json 被动水合，并发单飞合并 RPC，groups 为空时回退 GetUserStatus
  const hydratedFromDisk = buildModelQuotaSnapshot({
    nowMs: baseNow - 10_000,
    quotaSummaryRes: makeQuotaSummary(0.81, baseNow - 10_000)
  });
  let resolveSlowRpc;
  const envDisk = createNodeHostMock({
    initialStorage: { data: hydratedFromDisk },
    onRpc: async (method) => {
      if (method === 'RetrieveUserQuotaSummary') {
        return await new Promise((resolve) => {
          resolveSlowRpc = resolve;
        });
      }
      if (method === 'GetUserStatus') {
        return {
          userStatus: {
            cascadeModelConfigData: {
              clientModelConfigs: [
                {
                  modelOrAlias: { model: 'MODEL_PLACEHOLDER_M18' },
                  quotaInfo: { remainingFraction: 0.55, resetTime: new Date(baseNow + 3600_000).toISOString() }
                }
              ]
            }
          }
        };
      }
      return {};
    }
  });

  try {
    await activate(envDisk.host, { nowMs: baseNow });
    assert.equal(envDisk.rpcCalls.length, 0);

    const svc = envDisk.getQuotaService();
    const sDisk = await svc.getSnapshot({ nowMs: baseNow });
    assert.equal(sDisk.gemini.percentText, '81%');
    assert.equal(envDisk.rpcCalls.length, 0);

    // 并发单飞：同时发起 getSnapshot(force) / refresh / getMobileSnapshot(force) 只发 1 次 RetrieveUserQuotaSummary
    const p1 = svc.getSnapshot({ force: true, nowMs: baseNow + 1000 });
    const p2 = svc.refresh({ nowMs: baseNow + 1000 });
    const p3 = svc.getMobileSnapshot({ force: true, nowMs: baseNow + 1000 });
    assert.equal(envDisk.rpcCalls.length, 1);
    assert.equal(envDisk.rpcCalls[0].method, 'RetrieveUserQuotaSummary');

    // 返回空 groups 触发回退 GetUserStatus
    resolveSlowRpc({ groups: [] });
    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    assert.equal(r1.gemini.percentText, '55%');
    assert.equal(r2.gemini.percentText, '55%');
    assert.equal(r3.gemini.remainingPercent, 55);
    assert.deepEqual(
      envDisk.rpcCalls.map((c) => c.method),
      ['RetrieveUserQuotaSummary', 'GetUserStatus']
    );

    // 收到更新的被动 state 广播后，缓存命中零 RPC
    const pushed = buildModelQuotaSnapshot({
      nowMs: baseNow + 5_000,
      quotaSummaryRes: makeQuotaSummary(0.64, baseNow + 5_000)
    });
    envDisk.emitState({ value: pushed, version: 2 });
    const sPassive = await svc.getSnapshot({ nowMs: baseNow + 6_000 });
    assert.equal(sPassive.gemini.percentText, '64%');
    assert.equal(envDisk.rpcCalls.length, 2);
  } finally {
    await deactivate();
  }
});

test('node.js 403/429 立即止损（不调 GetUserStatus）、指数退避、退避窗口零 RPC 与到期恢复', async () => {
  // 1. classifyRpcBackoffError 识别 403 / 429 与 Retry-After
  assert.equal(classifyRpcBackoffError(null), null);
  assert.equal(classifyRpcBackoffError(new Error('HTTP 500: internal')), null);

  const err429 = classifyRpcBackoffError({ statusCode: 429, retryAfter: '180', message: 'HTTP 429: Too Many Requests' });
  assert.deepEqual(err429, {
    statusCode: 429,
    reason: 'RATE_LIMITED',
    retryAfterMs: 180000,
    message: 'HTTP 429: Too Many Requests'
  });

  const err403 = classifyRpcBackoffError(new Error('RPC failed with status: 403 retry-after: 600'));
  assert.equal(err403.statusCode, 403);
  assert.equal(err403.reason, 'FORBIDDEN');
  assert.equal(err403.retryAfterMs, 600000);

  const baseNow = 1_700_000_000_000;
  let rpcMode = 'ok';
  let rpcErrFactory = null;
  const env = createNodeHostMock({
    settings: { pollIntervalMs: 60000 },
    onRpc: async (method) => {
      if (method === 'RetrieveUserQuotaSummary') {
        if (rpcMode === 'throw') throw rpcErrFactory();
        return makeQuotaSummary(0.68, baseNow);
      }
      throw new Error(`Unexpected fallback RPC call: ${method}`);
    }
  });

  try {
    await activate(env.host, { nowMs: baseNow });
    const svc = env.getQuotaService();

    // 先拿一次正常快照，后续退避应保留最近有效池数据
    const initial = await svc.getSnapshot({ nowMs: baseNow });
    assert.equal(initial.gemini.percentText, '68%');
    assert.equal(initial.backoff, null);
    assert.equal(env.rpcCalls.length, 1);

    // 首次遇到 429：立即短路，不调 GetUserStatus，退避 120000ms (2m)
    rpcMode = 'throw';
    rpcErrFactory = () => Object.assign(new Error('HTTP 429: rate limited'), { statusCode: 429 });
    const b1 = await svc.refresh({ nowMs: baseNow + 1000 });
    assert.equal(env.rpcCalls.length, 2);
    assert.deepEqual(env.rpcCalls.map((c) => c.method), ['RetrieveUserQuotaSummary', 'RetrieveUserQuotaSummary']);
    assert.equal(b1.gemini.percentText, '68%');
    assert.equal(b1.backoff.active, true);
    assert.equal(b1.backoff.statusCode, 429);
    assert.equal(b1.backoff.consecutiveHits, 1);
    assert.equal(b1.backoff.backoffUntilMs, baseNow + 1000 + 120000);

    // 退避窗口内 getSnapshot / refresh / getMobileSnapshot 全部零 RPC
    const during1 = await svc.getSnapshot({ nowMs: baseNow + 60_000 });
    const during2 = await svc.refresh({ nowMs: baseNow + 60_000 });
    const during3 = await svc.getMobileSnapshot({ nowMs: baseNow + 60_000 });
    assert.equal(during1.backoff.active, true);
    assert.equal(during2.backoff.statusCode, 429);
    assert.equal(during3.backoff.active, true);
    assert.equal(env.rpcCalls.length, 2);

    // 到期后第 2 次 429 -> 240000ms (4m)
    const t2 = baseNow + 1000 + 120000;
    const b2 = await svc.getSnapshot({ nowMs: t2 });
    assert.equal(env.rpcCalls.length, 3);
    assert.equal(b2.backoff.consecutiveHits, 2);
    assert.equal(b2.backoff.backoffUntilMs, t2 + 240000);

    // 到期后第 3 次 429 -> 480000ms (8m)
    const t3 = t2 + 240000;
    const b3 = await svc.refresh({ nowMs: t3 });
    assert.equal(env.rpcCalls.length, 4);
    assert.equal(b3.backoff.consecutiveHits, 3);
    assert.equal(b3.backoff.backoffUntilMs, t3 + 480000);

    // 到期后第 4 次 429 -> 封顶 900000ms (15m)
    const t4 = t3 + 480000;
    const b4 = await svc.refresh({ nowMs: t4 });
    assert.equal(env.rpcCalls.length, 5);
    assert.equal(b4.backoff.consecutiveHits, 4);
    assert.equal(b4.backoff.backoffUntilMs, t4 + 900000);

    // 到期后恢复 HTTP 200 -> 清除 backoff
    rpcMode = 'ok';
    const tRecover = t4 + 900000;
    const recovered = await svc.getSnapshot({ nowMs: tRecover });
    assert.equal(env.rpcCalls.length, 6);
    assert.equal(recovered.backoff, null);
    assert.equal(recovered.gemini.percentText, '68%');

    // 恢复后再次遇 403 且带 Retry-After -> consecutiveHits 从 1 重新起算，403 基准 300000ms，Retry-After 更大时取 Retry-After
    rpcMode = 'throw';
    rpcErrFactory = () => Object.assign(new Error('HTTP 403: forbidden'), { statusCode: 403, retryAfter: 450 });
    const b403 = await svc.refresh({ nowMs: tRecover + 1000 });
    assert.equal(env.rpcCalls.length, 7);
    assert.equal(b403.backoff.statusCode, 403);
    assert.equal(b403.backoff.consecutiveHits, 1);
    assert.equal(b403.backoff.backoffUntilMs, tRecover + 1000 + 450000);
  } finally {
    await deactivate();
  }

  // 2. 冷启动从 storage 恢复未过期退避状态，窗口内零 RPC
  const persistedBackoff = buildModelQuotaSnapshot({
    nowMs: baseNow - 5_000,
    quotaSummaryRes: makeQuotaSummary(0.50, baseNow - 5_000)
  });
  persistedBackoff.backoff = {
    active: true,
    statusCode: 403,
    reason: 'FORBIDDEN',
    consecutiveHits: 1,
    triggeredAt: baseNow - 5_000,
    backoffUntilMs: baseNow + 295_000,
    retryAfterMs: 295_000,
    message: 'HTTP 403'
  };
  const envHydratedBackoff = createNodeHostMock({
    initialStorage: { data: persistedBackoff },
    onRpc: async () => makeQuotaSummary(0.61, baseNow)
  });
  try {
    await activate(envHydratedBackoff.host, { nowMs: baseNow });
    const svc = envHydratedBackoff.getQuotaService();
    const blocked = await svc.getSnapshot({ nowMs: baseNow + 10_000 });
    assert.equal(blocked.backoff.active, true);
    assert.equal(blocked.backoff.statusCode, 403);
    assert.equal(envHydratedBackoff.rpcCalls.length, 0);

    const afterExpiry = await svc.getSnapshot({ nowMs: baseNow + 300_000 });
    assert.equal(afterExpiry.backoff, null);
    assert.equal(afterExpiry.gemini.percentText, '61%');
    assert.equal(envHydratedBackoff.rpcCalls.length, 1);
  } finally {
    await deactivate();
  }
});

test('P2-4: plugin-quota 快照核心字段未变化时跳过 latest-snapshot.json 落盘，且优先使用 writeJsonAsync', async () => {
  const { activate, deactivate } = require('../src/node');
  let remaining = 0.72;
  let asyncWrites = 0;
  let syncWrites = 0;
  let quotaSvc = null;
  const fixedNow = Date.parse('2026-11-25T10:00:00Z');
  const fixedReset = '2026-11-25T13:00:00Z';

  const mockHost = {
    settings: { get: () => ({}), onChange: () => () => {} },
    storage: {
      writeJson() { syncWrites += 1; return { ok: true }; },
      async writeJsonAsync() { asyncWrites += 1; return { ok: true }; }
    },
    state: { set() {} },
    services: {
      provide(_name, methods) { quotaSvc = methods; return () => {}; },
      async call() { return { ok: false }; }
    },
    bridge: { async registerRoute() { return () => {}; } },
    rpc: {
      async call(method) {
        if (method === 'RetrieveUserQuotaSummary') {
          return {
            groups: [
              { groupId: 'gemini_main', displayName: 'Gemini', buckets: [{ window: '5h', remainingFraction: remaining, resetTime: fixedReset }] }
            ]
          };
        }
        return { userStatus: { cascadeModelConfigData: { clientModelConfigs: [] } } };
      }
    }
  };

  await activate(mockHost);
  try {
    await quotaSvc.refresh({ nowMs: fixedNow });
    assert.equal(asyncWrites, 1);
    assert.equal(syncWrites, 0);

    // 仅 updatedAt/nowMs 微变、额度核心字段完全未变化 -> 跳过落盘
    await quotaSvc.refresh({ nowMs: fixedNow + 5000 });
    assert.equal(asyncWrites, 1, 'Expected unchanged quota snapshot to skip disk write');

    // 额度变化 -> 触发落盘
    remaining = 0.65;
    await quotaSvc.refresh({ nowMs: fixedNow + 10000 });
    assert.equal(asyncWrites, 2, 'Expected changed quota snapshot to persist');
  } finally {
    await deactivate();
  }
});

test('default disabled (quotaUsageEnabled=false) keeps v1.2.0 RPC behavior with zero agy spawn', async () => {
  const { activate, deactivate } = require('../src/node');
  let spawnCount = 0;
  let cliFetchCount = 0;
  const env = createNodeHostMock({
    settings: {},
    onRpc: async () => makeQuotaSummary(0.77, 1_700_000_000_000)
  });
  await activate(env.host, {
    nowMs: 1_700_000_000_000,
    spawnFn: () => {
      spawnCount += 1;
      throw new Error('spawn must not be called when quotaUsageEnabled is false');
    },
    cliUsageFetcher: async () => {
      cliFetchCount += 1;
      return { ok: true };
    }
  });
  try {
    const svc = env.getQuotaService();
    const snap = await svc.getSnapshot({ nowMs: 1_700_000_000_000 });
    assert.equal(snap.ok, true);
    assert.equal(snap.source, 'rpc');
    assert.equal(snap.gemini.percentText, '77%');
    assert.equal(spawnCount, 0);
    assert.equal(cliFetchCount, 0);
    assert.equal(env.rpcCalls.length, 1);
  } finally {
    await deactivate();
  }
});

test('opt-in consent flow: enabled without consent stays RPC, accept uses CLI, 403/429 reuses backoff, disable aborts & clears cache', async () => {
  const { activate, deactivate } = require('../src/node');
  const { verifyAgyVersion, clearCliCaches } = require('../src/cli-usage-source');
  clearCliCaches();

  const files = new Map();
  let savedSettings = { quotaUsageEnabled: true };
  const settingsSubs = new Set();
  const routes = new Map();
  let svc = null;
  let rpcCount = 0;
  let cliCount = 0;
  let cliMode = 'ok';
  let abortedSignals = 0;

  const host = {
    settings: {
      get: () => ({ ...savedSettings }),
      onChange: (fn) => { settingsSubs.add(fn); return () => settingsSubs.delete(fn); }
    },
    storage: {
      readJson: async (file, fallback = null) => (files.has(file) ? files.get(file) : fallback),
      writeJsonAsync: async (file, data) => { files.set(file, { data }); return { ok: true }; }
    },
    state: {
      get: async () => null,
      set: () => {},
      subscribe: () => () => {}
    },
    rpc: {
      call: async () => {
        rpcCount += 1;
        return makeQuotaSummary(0.81, 1_700_000_000_000);
      }
    },
    services: {
      provide: (_name, methods) => { svc = methods; return () => {}; },
      call: async () => ({ ok: false })
    },
    bridge: {
      registerRoute: async (route, handler) => {
        routes.set(route, handler);
        return () => routes.delete(route);
      }
    }
  };

  // Populate version cache to verify switch-off clears CLI caches
  const vCacheMap = [];
  await verifyAgyVersion('/mock/agy', {
    statFn: async () => ({ isFile: () => true, dev: 1, ino: 99, size: 500, mtimeMs: 1234, ctimeMs: 1234 }),
    runCommand: async () => {
      vCacheMap.push('probe');
      return { code: 0, stdout: '1.5.22', stderr: '', timedOut: false };
    }
  });
  assert.equal(vCacheMap.length, 1);

  await activate(host, {
    nowMs: 1_700_000_000_000,
    cliUsageFetcher: async ({ signal }) => {
      cliCount += 1;
      if (cliMode === 'hang') {
        return await new Promise((resolve) => {
          signal.addEventListener('abort', () => {
            abortedSignals += 1;
            resolve({ ok: false, aborted: true, failureKind: 'aborted', error: 'aborted' });
          }, { once: true });
        });
      }
      if (cliMode === '429') {
        return { ok: false, status: 'error', failureKind: 'rate-limited', statusCode: 429, error: 'rate limited' };
      }
      return {
        ok: true,
        status: 'ok',
        version: '1.5.22',
        quotaSummaryRes: {
          groups: [
            {
              groupId: 'gemini_main',
              displayName: 'Gemini',
              buckets: [{ id: 'g-5h', window: '5h', windowMinutes: 300, remainingFraction: 0.64, resetTime: '2026-12-03T15:00:00Z' }]
            }
          ]
        }
      };
    }
  });

  try {
    // 1. Enabled but unconsented -> must stay on RPC, 0 CLI calls
    const beforeConsent = await svc.getSnapshot({ nowMs: 1_700_000_000_000 });
    assert.equal(beforeConsent.source, 'rpc');
    assert.equal(beforeConsent.cliConsent?.pending, true);
    assert.equal(cliCount, 0);
    assert.equal(rpcCount, 1);

    // 2. Accept consent -> switches to CLI and records consent
    const consentRoute = routes.get('/cli-consent');
    const acceptRes = await consentRoute({ action: 'accept', nowMs: 1_700_000_010_000 });
    assert.equal(acceptRes.consented, true);
    assert.equal(acceptRes.snapshot.source, 'cli');
    assert.equal(acceptRes.snapshot.gemini.percentText, '64%');
    assert.equal(cliCount, 1);
    assert.ok(files.get('cli-consent.json')?.data?.quotaUsageConsentAt > 0);

    // 3. CLI 429 reuses exponential backoff
    cliMode = '429';
    const backoffSnap = await svc.refresh({ nowMs: 1_700_000_020_000 });
    assert.equal(backoffSnap.backoff?.active, true);
    assert.equal(backoffSnap.backoff?.statusCode, 429);
    assert.equal(backoffSnap.source, 'cli');

    // Clear backoff by advancing past backoff window & test hang abort on switch-off
    cliMode = 'hang';
    const hangPromise = svc.refresh({ nowMs: 1_700_000_300_000, force: true });
    await new Promise((r) => setTimeout(r, 20));

    savedSettings = { quotaUsageEnabled: false };
    for (const fn of settingsSubs) fn(savedSettings);
    await hangPromise;
    assert.equal(abortedSignals, 1);
    assert.equal(files.get('cli-consent.json')?.data?.quotaUsageConsentAt, null);

    // Verify CLI version cache was cleared on switch-off
    await verifyAgyVersion('/mock/agy', {
      statFn: async () => ({ isFile: () => true, dev: 1, ino: 99, size: 500, mtimeMs: 1234, ctimeMs: 1234 }),
      runCommand: async () => {
        vCacheMap.push('probe2');
        return { code: 0, stdout: '1.5.22', stderr: '', timedOut: false };
      }
    });
    assert.equal(vCacheMap.length, 2, 'clearCliCaches must clear cached binary version on switch-off');

    // Next snapshot returns to RPC
    const backToRpc = await svc.getSnapshot({ nowMs: 1_700_000_301_000 });
    assert.equal(backToRpc.source, 'rpc');
    assert.equal(rpcCount, 2);
  } finally {
    await deactivate();
  }
});

test('contract snapshot: state:quota.snapshot@1 and quota service v1.0.0 retain all v1.2.0 fields', async () => {
  const { activate, deactivate } = require('../src/node');
  const V120_SNAPSHOT_KEYS = [
    'ok',
    'ultraSubTier',
    'quotaMultiplier',
    'pools',
    'gemini',
    'claude',
    'geminiWindows',
    'claudeWindows',
    'tightestFraction',
    'tightestPercentText',
    'highestUsedFraction',
    'highestUsedPercentText',
    'updatedAt',
    'backoff'
  ];
  const V120_POOL_KEYS = [
    'id',
    'title',
    'sharedGroupKey',
    'buckets',
    'primaryBucket',
    'fiveHourBucket',
    'weeklyBucket',
    'tightestBucket',
    'tightestFraction',
    'tightestPercentText',
    'highestUsedFraction',
    'highestUsedPercentText'
  ];
  const V120_BUCKET_KEYS = [
    'bucketId',
    'windowKey',
    'windowShort',
    'windowLabel',
    'remainingFraction',
    'percentText',
    'usedFraction',
    'usedPercentText',
    'isExhausted',
    'fractionSource',
    'hasResetTime',
    'resetTimeIso',
    'resetAtMs',
    'resetTimeText',
    'countdownText',
    'countdownMs',
    'isResetPassed'
  ];
  const V120_MOBILE_KEYS = [
    'ultraSubTier',
    'quotaMultiplier',
    'gemini',
    'claude',
    'poolsCount',
    'updatedAt',
    'backoff'
  ];

  const env = createNodeHostMock({
    onRpc: async () => makeQuotaSummary(0.75, 1_700_000_000_000)
  });
  await activate(env.host, { nowMs: 1_700_000_000_000 });
  try {
    const svc = env.getQuotaService();
    assert.equal(typeof svc.getSnapshot, 'function');
    assert.equal(typeof svc.refresh, 'function');
    assert.equal(typeof svc.getMobileSnapshot, 'function');

    const snap = await svc.getSnapshot({ nowMs: 1_700_000_000_000 });
    for (const key of V120_SNAPSHOT_KEYS) {
      assert.ok(Object.prototype.hasOwnProperty.call(snap, key), `Missing v1.2.0 snapshot key: ${key}`);
    }
    assert.ok(snap.pools.length > 0);
    for (const key of V120_POOL_KEYS) {
      assert.ok(Object.prototype.hasOwnProperty.call(snap.pools[0], key), `Missing v1.2.0 pool key: ${key}`);
    }
    for (const key of V120_BUCKET_KEYS) {
      assert.ok(Object.prototype.hasOwnProperty.call(snap.pools[0].buckets[0], key), `Missing v1.2.0 bucket key: ${key}`);
    }

    const mobile = await svc.getMobileSnapshot({ nowMs: 1_700_000_000_000 });
    for (const key of V120_MOBILE_KEYS) {
      assert.ok(Object.prototype.hasOwnProperty.call(mobile, key), `Missing v1.2.0 mobile snapshot key: ${key}`);
    }
  } finally {
    await deactivate();
  }
});
