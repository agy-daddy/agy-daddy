'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const PLUGIN_ROOT = path.resolve(__dirname, '..');
const HOST_ROOT = process.env.AGY_DADDY_HOST_DIR
  ? path.resolve(process.env.AGY_DADDY_HOST_DIR)
  : path.resolve(PLUGIN_ROOT, '..', 'agy-daddy-host');

const { createMockDocument } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));
const zhCN = require('../locales/zh-CN.json');
const enUS = require('../locales/en.json');
const schema = require('../settings.schema.json');
const renderer = require('../src/renderer');

function extractPlaceholders(str) {
  return Array.from(String(str || '').matchAll(/\{([a-zA-Z0-9_]+)\}/g))
    .map((m) => m[1])
    .sort();
}

function collectText(node) {
  if (!node) return '';
  const parts = [];
  if (node.textContent && (!node.children || node.children.length === 0)) {
    parts.push(String(node.textContent));
  }
  for (const child of node.children || []) {
    parts.push(collectText(child));
  }
  return parts.join(' ').trim();
}

function findAll(node, pred, out = []) {
  if (!node) return out;
  if (pred(node)) out.push(node);
  for (const child of node.children || []) {
    findAll(child, pred, out);
  }
  return out;
}

test('plugin-context locales have 100% key parity, non-empty values, and matching placeholders', () => {
  const zhKeys = Object.keys(zhCN).sort();
  const enKeys = Object.keys(enUS).sort();
  assert.deepEqual(enKeys, zhKeys);
  for (const key of zhKeys) {
    assert.equal(typeof zhCN[key], 'string', `zh-CN.${key} must be string`);
    assert.equal(typeof enUS[key], 'string', `en.${key} must be string`);
    assert.ok(zhCN[key].trim().length > 0, `zh-CN.${key} must not be empty`);
    assert.ok(enUS[key].trim().length > 0, `en.${key} must not be empty`);
    assert.deepEqual(extractPlaceholders(enUS[key]), extractPlaceholders(zhCN[key]), `placeholder mismatch for ${key}`);
  }
});

test('plugin-context settings.schema.json has complete zh-CN/en labels', () => {
  assert.ok(schema.title['zh-CN'] && schema.title.en);
  for (const field of schema.fields || []) {
    if (field.group) assert.ok(field.group['zh-CN'] && field.group.en, `${field.key}.group`);
    if (field.label) assert.ok(field.label['zh-CN'] && field.label.en, `${field.key}.label`);
    if (field.description) assert.ok(field.description['zh-CN'] && field.description.en, `${field.key}.description`);
    if (field.unit) assert.ok(field.unit['zh-CN'] && field.unit.en, `${field.key}.unit`);
    for (const opt of field.options || []) {
      if (opt.label && typeof opt.label === 'object') {
        assert.ok(opt.label['zh-CN'] && opt.label.en, `${field.key}.options.${opt.value}`);
      }
    }
  }
  for (const act of schema.actions || []) {
    assert.ok(act.label['zh-CN'] && act.label.en, `action.${act.id}.label`);
  }
});

test('plugin-context live-switches session panel, cache card, benchmark tab, and topbar units via state:host.locale@1', async () => {
  const doc = createMockDocument();
  const prevDoc = globalThis.document;
  globalThis.document = doc;

  const localeListeners = new Set();
  let currentLocaleState = { locale: 'zh-CN' };
  const topbarUnits = new Map();
  let popoverSpec = null;
  const panelBody = doc.createElement('div');

  const snapshot = {
    ok: true,
    hasSession: true,
    cascadeId: 'cas-i18n',
    model: 'gemini-3-pro',
    used: 250000,
    budget: 1000000,
    percent: 25,
    remainPercent: 75,
    cacheHitRate: 82.5,
    cachedTokens: 200000,
    inputTokens: 42000,
    uncachedInput: 42000,
    outputTokens: 3000,
    cacheCliffRisk: 'warn',
    cacheDropDetected: false,
    alerts: [{ level: 'warn', code: 'cache_warn', message: '建议压缩上下文 (>240K 缓存衰减风险)' }],
    cacheDiagnostics: {
      state: 'healthy',
      severity: 'ok',
      label: '缓存正常',
      reason: '前缀缓存稳定复用中',
      cacheHitRate: 82.5,
      cachedTokens: 200000,
      uncachedInput: 42000,
      sessionCacheHitRate: 80.2
    },
    sessionUsage: {
      totalTokens: 300000,
      outputTokens: 12000,
      cachedTokens: 220000,
      inputTokens: 68000,
      thinkingTokens: 4000,
      responseTokens: 8000,
      callsCount: 4,
      avgTps: 52.1,
      avgStreamingTps: 64.2
    },
    speed: { tps: 55.3, streamingTps: 68.1, ttft: 0.9, outputTokens: 3000, duration: 12.4 },
    groups: { system: 10000, user: 5000, assistant: 3000, tool: 8000, thinking: 2000 },
    attachments: { totals: { count: 1, high: 1200 }, items: [{ name: 'notes.md', status: 'measured', high: 1200 }] },
    referenceCost: { hasCost: true, displayText: '$0.42', compactText: '$0.42', currency: 'USD', modelBreakdown: [] }
  };

  const benchmarkPayload = {
    ok: true,
    totalSamples: 5,
    groups: [
      { key: 'gemini-3-pro · High', count: 5, lowSample: false, medianTps: 55.3, medianTtftSec: 0.9, medianDurationSec: 12.4 }
    ],
    seriesByGroup: {
      'gemini-3-pro · High': [
        { timestamp: Date.now() - 1000, tps: 52.0, ttftSec: 1.0, durationSec: 13.0, outputTokens: 1200 },
        { timestamp: Date.now(), tps: 55.3, ttftSec: 0.9, durationSec: 12.4, outputTokens: 1500 }
      ]
    }
  };

  const ctx = {
    settings: {
      get: () => ({ displayLocation: 'topbar', showCacheHitBadge: true, showTopbarCompactButton: true, pollIntervalMs: 60000 }),
      onChange: () => () => {}
    },
    styles: { inject: () => () => {} },
    events: { on: () => () => {} },
    timers: { every: () => () => {} },
    schedule: { every: () => () => {} },
    services: { provide: () => () => {} },
    anchors: { query: () => null, observe: () => () => {} },
    state: {
      get: (k) => (k === 'state:host.locale@1' ? currentLocaleState : null),
      set: async () => {},
      subscribe: (k, fn) => {
        if (k === 'state:host.locale@1') {
          localeListeners.add(fn);
          return () => localeListeners.delete(fn);
        }
        return () => {};
      }
    },
    topbar: {
      setAvailable: () => {},
      registerUnit: (spec) => {
        topbarUnits.set(spec.id, { ...spec });
        return () => topbarUnits.delete(spec.id);
      },
      updateUnit: async (id, patch) => {
        const cur = topbarUnits.get(id) || {};
        topbarUnits.set(id, { ...cur, ...patch });
      },
      registerPopover: (spec) => {
        popoverSpec = spec;
        spec.render(panelBody);
        return {
          toggle: () => {},
          setTitle: (t) => { popoverSpec.title = t; },
          dispose: () => {}
        };
      }
    },
    bridge: {
      call: async (route) => {
        if (route === '/snapshot') return snapshot;
        if (route === '/speed-benchmark') return benchmarkPayload;
        return null;
      },
      post: async (route) => {
        if (route === '/snapshot') return snapshot;
        if (route === '/speed-benchmark') return benchmarkPayload;
        return null;
      }
    }
  };

  try {
    await renderer.mount(ctx);
    await new Promise((r) => setTimeout(r, 20));

    assert.match(collectText(panelBody), /本对话累计/);
    assert.match(collectText(panelBody), /缓存正常/);

    currentLocaleState = { locale: 'en' };
    for (const fn of localeListeners) fn(currentLocaleState);
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(popoverSpec.title, 'Current Conversation Monitor');
    const enSessionText = collectText(panelBody);
    assert.doesNotMatch(enSessionText, /[\u4e00-\u9fa5]/);
    assert.match(enSessionText, /Session Total/);
    assert.match(enSessionText, /Cache Healthy/);
    assert.doesNotMatch(String(topbarUnits.get('cache-hit')?.title || ''), /[\u4e00-\u9fa5]/);
    assert.doesNotMatch(String(topbarUnits.get('compact')?.title || ''), /[\u4e00-\u9fa5]/);

    // Switch to benchmark tab in English
    const benchTabBtn = findAll(panelBody, (n) => n.getAttribute?.('data-ctx-tab') === 'benchmark')[0];
    assert.ok(benchTabBtn);
    benchTabBtn.click();
    await new Promise((r) => setTimeout(r, 30));

    const enBenchText = collectText(panelBody);
    assert.doesNotMatch(enBenchText, /[\u4e00-\u9fa5]/);
    assert.match(enBenchText, /Model × Effort Median Comparison/);

    // Switch back to zh-CN
    currentLocaleState = { locale: 'zh-CN' };
    for (const fn of localeListeners) fn(currentLocaleState);
    await new Promise((r) => setTimeout(r, 20));
    assert.match(collectText(panelBody), /模型 × Effort 中位数对比/);
  } finally {
    renderer.dispose();
    globalThis.document = prevDoc;
  }
});
