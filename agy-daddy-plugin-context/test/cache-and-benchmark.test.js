'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  evaluateCacheDiagnostics,
  analyzeTrajectorySteps
} = require('../src/context-analyzer');
const {
  extractEffortTier,
  formatEffortLabel,
  filterValidSpeedSamples,
  computeMedian,
  aggregateBenchmarkGroups,
  createSpeedBenchmarkStore,
  renderBenchmarkBarChartSvg,
  renderBenchmarkTrendSvg
} = require('../src/speed-benchmark');
const { mount, dispose } = require('../src/renderer');

test('evaluateCacheDiagnostics: 首轮冷启动不误报异常，多轮失效分级告警且汇总四维指标', () => {
  // 1) 首轮冷启动（即使输入 200K 且缓存读 0，也不误报）
  const cold = evaluateCacheDiagnostics({
    hasPreciseUsage: true,
    turnsWithUsage: 1,
    callsCount: 1,
    userMessages: 1,
    latestInput: 200000,
    latestCacheRead: 0,
    cacheHitRate: 0,
    maxPriorCacheRead: 0,
    peakPriorHitRate: null,
    sessionUsage: { inputTokens: 200000, cachedTokens: 0, callsCount: 1 },
    warnThreshold: 240000,
    compressionDetected: false
  });
  assert.equal(cold.state, 'cold_start');
  assert.equal(cold.severity, 'neutral');
  assert.equal(cold.cacheDropDetected, false);
  assert.equal(cold.cacheHitRate, 0);
  assert.equal(cold.cachedTokens, 0);
  assert.equal(cold.uncachedInput, 200000);
  assert.equal(cold.sessionCacheHitRate, 0);

  // 2) 多轮正常复用
  const healthy = evaluateCacheDiagnostics({
    hasPreciseUsage: true,
    turnsWithUsage: 3,
    callsCount: 3,
    userMessages: 2,
    latestInput: 12000,
    latestCacheRead: 108000,
    cacheHitRate: 90,
    maxPriorCacheRead: 90000,
    peakPriorHitRate: 90,
    sessionUsage: { inputTokens: 30000, cachedTokens: 270000, callsCount: 3 }
  });
  assert.equal(healthy.state, 'healthy');
  assert.equal(healthy.severity, 'ok');
  assert.equal(healthy.cacheDropDetected, false);
  assert.equal(healthy.sessionCacheHitRate, 90);

  // 3) 多轮命中偏低预警 (warn_drop)
  const warnDrop = evaluateCacheDiagnostics({
    hasPreciseUsage: true,
    turnsWithUsage: 3,
    callsCount: 3,
    userMessages: 3,
    latestInput: 35000,
    latestCacheRead: 25000,
    cacheHitRate: 41.7,
    maxPriorCacheRead: 80000,
    peakPriorHitRate: 88,
    sessionUsage: { inputTokens: 60000, cachedTokens: 140000, callsCount: 3 }
  });
  assert.equal(warnDrop.state, 'warn_drop');
  assert.equal(warnDrop.severity, 'warn');
  assert.equal(warnDrop.cacheDropDetected, false);

  // 4) 多轮缓存失效告警 (critical_drop)
  const critDrop = evaluateCacheDiagnostics({
    hasPreciseUsage: true,
    turnsWithUsage: 4,
    callsCount: 4,
    userMessages: 3,
    latestInput: 160000,
    latestCacheRead: 10000,
    cacheHitRate: 5.9,
    maxPriorCacheRead: 120000,
    peakPriorHitRate: 88,
    sessionUsage: { inputTokens: 190000, cachedTokens: 210000, callsCount: 4 }
  });
  assert.equal(critDrop.state, 'critical_drop');
  assert.equal(critDrop.severity, 'danger');
  assert.equal(critDrop.cacheDropDetected, true);

  // 5) analyzeTrajectorySteps 首轮冷启动 260k 也不误报 cacheDropDetected
  const firstTurnSteps = [
    { userInput: { userResponse: '大附件首轮' } },
    {
      plannerResponse: { response: '收到' },
      metadata: { modelUsage: { model: 'gemini-4-hydrogen', inputTokens: 260000, cacheReadTokens: 0, outputTokens: 500 } }
    }
  ];
  const firstTurnAnalysis = analyzeTrajectorySteps(firstTurnSteps);
  assert.equal(firstTurnAnalysis.cacheDiagnostics.state, 'cold_start');
  assert.equal(firstTurnAnalysis.cacheDropDetected, false);
});

test('speed-benchmark: 过滤无效/估算样本，按模型×Effort 聚合中位数与样本少标注，SVG 渲染正常', async () => {
  const now = Date.now();
  const rawCalls = [
    // 有效样本：Gemini 4 Hydrogen High (3 条)
    { callId: 'c1', model: 'Gemini 4 Hydrogen', effort: 'high', status: 'final', isEstimated: false, outputTokens: 300, durationSec: 3.0, tps: 100.0, ttftSec: 0.8, timestamp: now - 3600_000 },
    { callId: 'c2', model: 'Gemini 4 Hydrogen', effort: 'high', status: 'final', isEstimated: false, outputTokens: 480, durationSec: 4.0, tps: 120.0, ttftSec: 1.0, timestamp: now - 2400_000 },
    { callId: 'c3', model: 'Gemini 4 Hydrogen', effort: 'high', status: 'final', isEstimated: false, outputTokens: 660, durationSec: 6.0, tps: 110.0, ttftSec: 0.9, timestamp: now - 1200_000 },
    // 有效样本：Claude Opus 5.5 Medium (2 条 -> lowSample=true)
    { callId: 'c4', model: 'Claude Opus 5.5', effort: 'medium', status: 'final', isEstimated: false, outputTokens: 200, durationSec: 4.0, tps: 50.0, ttftSec: 1.2, timestamp: now - 1800_000 },
    { callId: 'c5', model: 'Claude Opus 5.5', effort: 'medium', status: 'final', isEstimated: false, outputTokens: 280, durationSec: 4.0, tps: 70.0, ttftSec: 1.4, timestamp: now - 900_000 },
    // 超过 7 天的样本
    { callId: 'c-old', model: 'Claude Opus 5.5', effort: 'medium', status: 'final', isEstimated: false, outputTokens: 200, durationSec: 2.0, tps: 100.0, ttftSec: 0.5, timestamp: now - 15 * 24 * 3600_000 },
    // 应被过滤的无效/估算/影子样本
    { callId: 'bad-est', model: 'Gemini 4 Hydrogen', effort: 'high', status: 'final', isEstimated: true, outputTokens: 100, durationSec: 1.0, tps: 100.0, timestamp: now },
    { callId: 'bad-stream', model: 'Gemini 4 Hydrogen', effort: 'high', status: 'streaming', isEstimated: false, outputTokens: 100, durationSec: 1.0, tps: 100.0, timestamp: now },
    { callId: 'bad-zero', model: 'Gemini 4 Hydrogen', effort: 'high', status: 'final', isEstimated: false, outputTokens: 0, durationSec: 1.0, tps: 0, timestamp: now },
    { callId: 'bad-shadow', model: 'MODEL_PLACEHOLDER_M50', effort: 'low', status: 'final', isEstimated: false, outputTokens: 100, durationSec: 1.0, tps: 100.0, timestamp: now }
  ];

  const valid = filterValidSpeedSamples(rawCalls);
  assert.equal(valid.length, 6);
  assert.equal(extractEffortTier({ model: 'GPT-5 (High)' }), 'high');
  assert.equal(formatEffortLabel('xhigh'), 'Max');
  assert.equal(computeMedian([100, 120, 110], 1), 110);
  assert.equal(computeMedian([50, 70], 1), 60);

  const agg7d = aggregateBenchmarkGroups(valid, { range: '7d', metric: 'tps', nowMs: now });
  assert.equal(agg7d.totalSamples, 5);
  assert.equal(agg7d.groups.length, 2);
  assert.equal(agg7d.groups[0].key, 'Gemini 4 Hydrogen · High');
  assert.equal(agg7d.groups[0].medianTps, 110);
  assert.equal(agg7d.groups[0].lowSample, false);
  assert.equal(agg7d.groups[1].key, 'Claude Opus 5.5 · Medium');
  assert.equal(agg7d.groups[1].medianTps, 60);
  assert.equal(agg7d.groups[1].lowSample, true);

  const agg30d = aggregateBenchmarkGroups(valid, { range: '30d', metric: 'tps', nowMs: now });
  assert.equal(agg30d.totalSamples, 6);

  const barSvg = renderBenchmarkBarChartSvg(agg7d.groups, 'tps');
  assert.match(barSvg, /<svg/);
  assert.match(barSvg, /Gemini 4 Hydrogen · High/);
  assert.match(barSvg, /样本少/);
  assert.equal(renderBenchmarkBarChartSvg([], 'tps'), '');

  const trendSvg = renderBenchmarkTrendSvg(agg7d.seriesByGroup['Gemini 4 Hydrogen · High'], 'tps');
  assert.match(trendSvg, /<polyline/);
  assert.equal(renderBenchmarkTrendSvg([], 'tps'), '');

  // 持久化存储与去重/条数上限
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agyd-bench-'));
  const filePath = path.join(tmpDir, 'bench.json');
  const storage = {
    readJson(k) {
      if (!fs.existsSync(filePath)) return null;
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    },
    writeJson(k, v) {
      fs.writeFileSync(filePath, JSON.stringify(v), 'utf8');
    }
  };
  const store1 = createSpeedBenchmarkStore({ storage, maxSamples: 4 });
  const added = await store1.recordCalls(rawCalls);
  assert.equal(added, 6);
  assert.equal(store1.size(), 4);

  const store2 = createSpeedBenchmarkStore({ storage, maxSamples: 4 });
  const q = await store2.query({ range: 'all', metric: 'tps', nowMs: now });
  assert.equal(q.totalSamples, 4);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('renderer 集成：顶栏 cache-hit 与纯图标 /compact 安全拦截、四维缓存卡与速度对比 Tab', async () => {
  const registeredUnits = new Map();
  let busyFlag = false;
  const sentTexts = [];
  let panelBody = null;
  let popoverTrigger = null;

  const mockDoc = {
    createElement(tag) {
      const attrs = new Map();
      const children = [];
      let _text = '';
      let _innerHTML = '';
      const listeners = new Map();
      const el = {
        tagName: tag.toUpperCase(),
        className: '',
        type: '',
        disabled: false,
        open: false,
        selected: false,
        value: '',
        children,
        style: {
          setProperty() {},
          removeProperty() {}
        },
        setAttribute(k, v) { attrs.set(k, String(v)); },
        getAttribute(k) { return attrs.get(k) ?? null; },
        removeAttribute(k) { attrs.delete(k); },
        appendChild(c) { children.push(c); return c; },
        addEventListener(ev, fn) {
          if (!listeners.has(ev)) listeners.set(ev, []);
          listeners.get(ev).push(fn);
        },
        removeEventListener() {},
        click() {
          for (const fn of (listeners.get('click') || [])) fn({ preventDefault() {}, stopPropagation() {} });
        },
        querySelector(sel) {
          if (sel === '[data-ctx-cache-card="1"]') {
            const walk = (n) => {
              if (n.getAttribute?.('data-ctx-cache-card') === '1') return n;
              for (const ch of (n.children || [])) {
                const found = walk(ch);
                if (found) return found;
              }
              return null;
            };
            return walk(el);
          }
          return null;
        },
        get textContent() {
          if (children.length === 0) return _text;
          return children.map((c) => c.textContent).join(' ');
        },
        set textContent(v) {
          _text = String(v ?? '');
          children.length = 0;
        },
        get innerHTML() { return _innerHTML; },
        set innerHTML(v) { _innerHTML = String(v ?? ''); }
      };
      return el;
    },
    addEventListener() {},
    removeEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; }
  };

  const prevDoc = globalThis.document;
  globalThis.document = mockDoc;

  try {
    const settingsObj = {
      displayLocation: 'topbar',
      showCacheHitBadge: true,
      showTopbarCompactButton: true,
      enableSpeedBenchmark: true
    };
    const host = {
      settings: { get: () => settingsObj, onChange: () => () => {} },
      services: { provide: () => () => {}, call: async () => ({ ok: false }) },
      state: { set: () => {}, subscribe: () => () => {} },
      events: { emit: () => {} }
    };

    const snap = {
      ok: true,
      hasSession: true,
      cascadeId: 'cid-bench-1',
      revision: 1,
      model: 'Gemini 4 Hydrogen',
      status: 'reported',
      used: 120000,
      budget: 1000000,
      percent: 12,
      remainPercent: 88,
      inputTokens: 120000,
      cachedTokens: 96000,
      uncachedInput: 24000,
      cacheHitRate: 80,
      outputTokens: 500,
      sessionUsage: { totalTokens: 150000, inputTokens: 30000, cachedTokens: 120000, outputTokens: 500, callsCount: 3 },
      cacheDiagnostics: {
        state: 'healthy',
        severity: 'ok',
        label: '缓存正常',
        reason: '前缀缓存稳定复用中',
        cacheHitRate: 80,
        cachedTokens: 96000,
        uncachedInput: 24000,
        sessionCacheHitRate: 80
      },
      alerts: [],
      groups: { user: { high: 1000 } },
      attachments: { items: [], totals: { count: 0, high: 0 } }
    };

    const benchResp = {
      ok: true,
      enabled: true,
      range: '7d',
      metric: 'tps',
      totalSamples: 2,
      groups: [
        { key: 'Gemini 4 Hydrogen · High', model: 'Gemini 4 Hydrogen', effort: 'high', effortLabel: 'High', count: 2, lowSample: true, medianTps: 115, medianTtft: 0.9, medianDuration: 3.5 }
      ],
      seriesByGroup: {
        'Gemini 4 Hydrogen · High': [
          { timestamp: Date.now() - 10000, tps: 110, ttftSec: 0.9, durationSec: 3.6, outputTokens: 300 },
          { timestamp: Date.now(), tps: 120, ttftSec: 0.9, durationSec: 3.4, outputTokens: 400 }
        ]
      }
    };

    const ctx = {
      ...host,
      schedule: { every: () => () => {} },
      styles: { inject: () => () => {} },
      anchors: {
        query: () => null,
        observe: () => () => {}
      },
      hostDom: {
        getSessionId: () => 'cid-bench-1',
        isAssistantBusy: () => busyFlag,
        sendText: (t) => { sentTexts.push(t); return true; }
      },
      topbar: {
        setAvailable() {},
        registerUnit(def) {
          const node = mockDoc.createElement('button');
          if (def.render) def.render(node);
          registeredUnits.set(def.id, { def, node });
          return () => { registeredUnits.delete(def.id); };
        },
        updateUnit(id, patch) {
          const rec = registeredUnits.get(id);
          if (rec) rec.patch = patch;
        },
        registerPopover(def) {
          panelBody = mockDoc.createElement('div');
          def.render(panelBody);
          popoverTrigger = () => def.render(panelBody);
          return { toggle: () => {}, dispose: () => {} };
        }
      },
      bridge: {
        call: async (route) => {
          if (route === '/snapshot') return snap;
          if (route === '/speed-benchmark') return benchResp;
          return { ok: true };
        },
        post: async (route) => {
          if (route === '/snapshot') return snap;
          if (route === '/speed-benchmark') return benchResp;
          return { ok: true };
        }
      }
    };

    await mount(ctx);
    assert.ok(registeredUnits.has('cache-hit'), 'cache-hit unit should be registered');
    assert.ok(registeredUnits.has('compact'), 'compact unit should be registered');
    assert.equal(registeredUnits.get('cache-hit').patch.label, '80%');

    // 流式生成中点击 compact 单元应被安全拦截
    busyFlag = true;
    registeredUnits.get('compact').def.onClick();
    assert.equal(sentTexts.length, 0);

    // 空闲时点击 compact 单元应发送 /compact
    busyFlag = false;
    registeredUnits.get('compact').def.onClick();
    assert.deepEqual(sentTexts, ['/compact']);

    // 详情面板包含四维缓存速览卡
    const cacheCard = panelBody.querySelector('[data-ctx-cache-card="1"]');
    assert.ok(cacheCard, '4-dim cache card should be rendered in panel');
    assert.match(cacheCard.textContent, /80%/);
    assert.match(cacheCard.textContent, /96k/);
    assert.match(cacheCard.textContent, /24k/);

    // 切换到「速度对比」Tab 并渲染图表
    const tabsBar = panelBody.children.find((c) => c.className === 'ag-ctx-tabs');
    assert.ok(tabsBar, 'tabs bar should exist');
    const benchTabBtn = tabsBar.children.find((b) => b.getAttribute('data-ctx-tab') === 'benchmark');
    assert.ok(benchTabBtn, 'benchmark tab button should exist');
    benchTabBtn.click();
    await new Promise((r) => setTimeout(r, 30));
    assert.match(panelBody.textContent, /模型 × Effort 中位数对比/);
    assert.match(panelBody.textContent, /2 条样本/);
  } finally {
    dispose();
    globalThis.document = prevDoc;
  }
});
