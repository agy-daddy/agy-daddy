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

test('plugin-quota locales have 100% key parity, non-empty values, and matching placeholders', () => {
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

test('plugin-quota settings.schema.json has complete zh-CN/en labels', () => {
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
});

test('plugin-quota live-switches panel, shortcuts overlay, local share & sidebar card via state:host.locale@1', async () => {
  const doc = createMockDocument();
  const prevDoc = globalThis.document;
  globalThis.document = doc;

  const localeListeners = new Set();
  let currentLocaleState = { locale: 'zh-CN' };
  let popoverSpec = null;
  const panelBody = doc.createElement('div');
  const topbarUnits = new Map();

  const snapshot = {
    ok: true,
    source: 'rpc',
    fetchedAt: Date.now(),
    tightestFraction: 0.72,
    tightestPercentText: '72%',
    highestUsedPercentText: '28%',
    gemini: { remainingFraction: 0.72, percentText: '72%', usedPercentText: '28%' },
    claude: { remainingFraction: 0.80, percentText: '80%', usedPercentText: '20%' },
    pools: [
      {
        id: 'gemini',
        title: 'Gemini',
        tightestFraction: 0.72,
        tightestPercentText: '72%',
        highestUsedPercentText: '28%',
        fiveHourBucket: { remainingFraction: 0.72, percentText: '72%', usedPercentText: '28%', countdownText: '3h 10m' },
        weeklyBucket: { remainingFraction: 0.85, percentText: '85%', usedPercentText: '15%', countdownText: '4d 2h' },
        models: [{ id: 'gemini-3-pro', label: 'Gemini 3 Pro' }]
      }
    ],
    localShare: {
      hasCycle: true,
      localSharePct: 18,
      otherDevicesPct: 10,
      totalUsedPct: 28,
      alertTriggered: false,
      weights: { input: 1, output: 3, cacheRead: 0.1 }
    }
  };

  const ctx = {
    settings: {
      get: () => ({
        quotaDisplayLocation: 'topbar',
        quotaDisplayMode: 'remaining',
        enableLocalQuotaShare: true,
        pollIntervalMs: 60000
      }),
      onChange: () => () => {},
      update: async () => {}
    },
    styles: { inject: () => () => {} },
    events: { on: () => () => {} },
    schedule: { every: () => () => {} },
    hostDom: { openNativeSettings: () => {} },
    state: {
      get: (k) => {
        if (k === 'state:host.locale@1') return currentLocaleState;
        if (k === 'state:quota.snapshot@1') return snapshot;
        return null;
      },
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
      post: async () => snapshot
    }
  };

  try {
    await renderer.mount(ctx, { document: doc });
    await new Promise((r) => setTimeout(r, 20));

    assert.match(collectText(panelBody), /最低可用/);
    assert.match(collectText(panelBody), /拼车本机周期占比/);

    // Switch to en via state:host.locale@1
    currentLocaleState = { locale: 'en' };
    for (const fn of localeListeners) fn(currentLocaleState);
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(popoverSpec.title, 'Quota Monitor');
    const enPanelText = collectText(panelBody);
    assert.doesNotMatch(enPanelText, /[\u4e00-\u9fa5]/);
    assert.match(enPanelText, /Lowest avail:/);
    assert.match(enPanelText, /Local Cycle Quota Share/);
    assert.match(enPanelText, /Model Settings/);
    assert.doesNotMatch(String(topbarUnits.get('quota')?.title || ''), /[\u4e00-\u9fa5]/);

    // Switch back to zh-CN
    currentLocaleState = { locale: 'zh-CN' };
    for (const fn of localeListeners) fn(currentLocaleState);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(popoverSpec.title, '额度监控');
    assert.match(collectText(panelBody), /最低可用/);
  } finally {
    renderer.dispose();
    globalThis.document = prevDoc;
  }
});
