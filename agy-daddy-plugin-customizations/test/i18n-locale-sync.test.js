'use strict';

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const { createMockDocument } = require('../../agy-daddy-host/sdk/mock-harness');
const renderer = require('../src/renderer');

const PLUGIN_DIR = path.resolve(__dirname, '..');

function collectPlaceholders(str) {
  return (String(str).match(/\{[a-zA-Z0-9_]+\}/g) || []).sort();
}

function collectShadowText(node) {
  if (!node) return '';
  if (String(node.tagName || '').toUpperCase() === 'STYLE') return '';
  const parts = [];
  if (typeof node.textContent === 'string' && (!node.children || node.children.length === 0)) {
    parts.push(node.textContent);
  }
  for (const attr of ['title', 'placeholder', 'aria-label']) {
    const v = node.getAttribute?.(attr);
    if (v) parts.push(v);
  }
  if (node.shadowRoot) {
    parts.push(collectShadowText(node.shadowRoot));
  }
  for (const child of node.children || []) {
    parts.push(collectShadowText(child));
  }
  return parts.join(' ');
}

function validateSchemaBilingual(obj, pathLabel, missing) {
  if (!obj || typeof obj !== 'object') return;
  if ('zh-CN' in obj || 'en' in obj) {
    if (!obj['zh-CN'] || !String(obj['zh-CN']).trim()) missing.push(`${pathLabel}.zh-CN`);
    if (!obj.en || !String(obj.en).trim()) missing.push(`${pathLabel}.en`);
    return;
  }
  for (const [k, v] of Object.entries(obj)) {
    if (Array.isArray(v)) {
      v.forEach((item, idx) => validateSchemaBilingual(item, `${pathLabel}.${k}[${idx}]`, missing));
    } else if (v && typeof v === 'object') {
      validateSchemaBilingual(v, `${pathLabel}.${k}`, missing);
    }
  }
}

test('customizations locales and settings.schema.json have 100% key, placeholder, and bilingual parity', () => {
  const en = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'locales/en.json'), 'utf8'));
  const zh = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'locales/zh-CN.json'), 'utf8'));
  const schema = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'settings.schema.json'), 'utf8'));

  const enKeys = Object.keys(en).sort();
  const zhKeys = Object.keys(zh).sort();
  assert.deepEqual(enKeys, zhKeys);

  for (const k of enKeys) {
    assert.ok(String(en[k]).trim().length > 0, `Empty en value for ${k}`);
    assert.ok(String(zh[k]).trim().length > 0, `Empty zh-CN value for ${k}`);
    assert.deepEqual(collectPlaceholders(en[k]), collectPlaceholders(zh[k]), `Placeholder mismatch on ${k}`);
  }

  const missingSchema = [];
  validateSchemaBilingual(schema, 'customizations', missingSchema);
  assert.deepEqual(missingSchema, []);
});

test('customizations renderer dynamically switches zh-CN <-> en on state:host.locale@1 with zero Chinese leakage in en mode', async () => {
  const doc = createMockDocument();
  const stateListeners = new Map();
  const services = new Map();
  let currentLocale = 'zh-CN';

  const ctx = {
    document: doc,
    settings: {
      get: () => ({ displayMode: 'standalone-page', viewMode: 'enhanced', showTopbarUnit: true, tokenBudget: 20000 }),
      onChange: () => () => {}
    },
    events: { on: () => () => {}, emit: () => {} },
    anchors: { query: () => null, observe: () => () => {} },
    styles: { inject: () => () => {} },
    services: {
      provide: (id, svc) => { services.set(id, svc); return () => services.delete(id); },
      get: (id) => services.get(id) || null
    },
    topbar: { registerUnit: () => ({ update: () => {}, dispose: () => {} }) },
    state: {
      get: (k) => (k === 'state:host.locale@1' ? currentLocale : undefined),
      subscribe: (k, fn) => {
        if (!stateListeners.has(k)) stateListeners.set(k, new Set());
        stateListeners.get(k).add(fn);
        return () => stateListeners.get(k)?.delete(fn);
      }
    },
    bridge: {
      post: async (route) => {
        if (route === '/scan') {
          return {
            ok: true,
            workspacePath: '/tmp/ws',
            workspaceName: 'ws',
            budgets: {
              customizations: { limit: 20000, used: 1200, warnThreshold: 16000, excludedCount: 0 },
              rules: { limit: 20000, used: 400, warnThreshold: 16000, excludedCount: 0 }
            },
            items: [{
              id: 'skill:alpha',
              kind: 'skills',
              rawType: 'skill',
              name: 'alpha-skill',
              displayName: 'alpha-skill',
              scope: 'global',
              enabled: true,
              tokens: 500
            }]
          };
        }
        return { ok: true };
      }
    }
  };

  const emitLocale = (next) => {
    currentLocale = next;
    for (const fn of stateListeners.get('state:host.locale@1') || []) {
      fn(next);
    }
  };

  const prevDoc = globalThis.document;
  globalThis.document = doc;
  try {
    await renderer.mount(ctx);
    await services.get('customizations').openCenter();
    await new Promise((r) => setTimeout(r, 30));

    const zhText = collectShadowText(doc.body);
    assert.match(zhText, /上下文预算/);
    assert.match(zhText, /导入 \/ 安装/);

    emitLocale('en');
    await new Promise((r) => setTimeout(r, 30));

    const enText = collectShadowText(doc.body);
    assert.match(enText, /Context Budget/);
    assert.match(enText, /Import \/ Install/);
    assert.equal(/[\u4e00-\u9fff]/.test(enText), false, `Unexpected Chinese in en customizations: ${enText}`);

    emitLocale('zh-CN');
    await new Promise((r) => setTimeout(r, 30));
    assert.match(collectShadowText(doc.body), /上下文预算/);

    renderer.dispose();
  } finally {
    globalThis.document = prevDoc;
  }
});
