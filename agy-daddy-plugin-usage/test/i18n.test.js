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

test('plugin-usage locales have 100% key parity, non-empty values, and matching placeholders', () => {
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

test('plugin-usage settings.schema.json has complete zh-CN/en labels', () => {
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

test('plugin-usage live-switches panel, SSH source filter & heatmap color editor via state:host.locale@1', async () => {
  const doc = createMockDocument();
  const prevDoc = globalThis.document;
  globalThis.document = doc;

  const localeListeners = new Set();
  let currentLocaleState = { locale: 'zh-CN' };
  let popoverSpec = null;
  const panelBody = doc.createElement('div');
  const topbarUnits = new Map();

  const bucket = {
    totalTokens: 120000,
    geminiTokens: 100000,
    otherTokens: 20000,
    totalUsd: 1.25,
    callsCount: 10,
    byModel: {
      'gemini-3-pro': { tokens: 100000, costUSD: 1.25, isPriced: true },
      'unknown': { tokens: 20000, costUSD: 0, isPriced: false }
    }
  };

  const summary = {
    ok: true,
    revision: 1,
    currency: 'USD',
    exchangeRate: 7.2,
    totalTokens: 120000,
    totalUsd: 1.25,
    callsCount: 10,
    sshStatus: { hasRecords: true, synced: true, hostCount: 1 },
    periods: {
      today: bucket,
      currentCycle: bucket,
      week: bucket,
      month: bucket,
      year: bucket,
      allTime: bucket
    },
    budget: { active: true, tone: 'ok', percent: 20, status: 'normal', metric: 'cost', period: 'month' }
  };

  const ctx = {
    settings: {
      get: () => ({
        includeIdeUsage: true,
        includeCliUsage: true,
        includeSshUsage: true,
        colorScheme: 'amethyst',
        currency: 'USD'
      }),
      onChange: () => () => {},
      update: async () => {}
    },
    styles: { inject: () => () => {} },
    events: { on: () => () => {} },
    schedule: { every: () => () => {} },
    services: { provide: () => () => {} },
    state: {
      get: (k) => {
        if (k === 'state:host.locale@1') return currentLocaleState;
        if (k === 'state:usage.summary@1') return summary;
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
      post: async (route) => {
        if (route === '/summary') return summary;
        if (route === '/heatmap-svg') return { ok: true, svg: '<svg></svg>' };
        if (route === '/history') return { ok: true, rows: [] };
        return { ok: true };
      }
    }
  };

  try {
    await renderer.mount(ctx, { document: doc });
    await new Promise((r) => setTimeout(r, 20));

    assert.match(collectText(panelBody), /分模型用量分布/);

    // Switch to en via state:host.locale@1
    currentLocaleState = { locale: 'en' };
    for (const fn of localeListeners) fn(currentLocaleState);
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(popoverSpec.title, 'Usage & Subscription');
    const enPanelText = collectText(panelBody);
    assert.doesNotMatch(enPanelText, /[\u4e00-\u9fa5]/);
    assert.match(enPanelText, /Usage by Model/);
    assert.match(enPanelText, /Unpriced/);
    assert.doesNotMatch(String(topbarUnits.get('tokens')?.title || ''), /[\u4e00-\u9fa5]/);

    // Switch back to zh-CN
    currentLocaleState = { locale: 'zh-CN' };
    for (const fn of localeListeners) fn(currentLocaleState);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(popoverSpec.title, '用量统计与计费');
    assert.match(collectText(panelBody), /分模型用量分布/);
  } finally {
    renderer.dispose();
    globalThis.document = prevDoc;
  }
});
