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

test('sidebar locales and settings.schema.json have 100% key, placeholder, and bilingual parity', () => {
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
  validateSchemaBilingual(schema, 'sidebar', missingSchema);
  assert.deepEqual(missingSchema, []);
});

test('sidebar renderer switches zh-CN <-> en dynamically on state:host.locale@1 with zero Chinese leakage in en mode', async () => {
  const doc = createMockDocument();
  const sidebarRoot = doc.createElement('div');
  sidebarRoot.setAttribute('data-testid', 'sidebar-root');
  doc.body.appendChild(sidebarRoot);

  const stateListeners = new Map();
  let currentLocale = 'zh-CN';

  const ctx = {
    _anchorTimeoutMs: 20,
    _titlePollIntervalMs: 1000,
    _idlePollIntervalMs: 1000,
    settings: { get: () => ({ viewMode: 'enhanced', organizeBy: 'projects', statusFilter: 'all' }), onChange: () => () => {} },
    events: { on: () => () => {}, emit: () => {} },
    styles: { inject: () => () => {} },
    services: { provide: () => () => {}, get: () => null },
    commands: { register: () => () => {} },
    anchors: {
      query: (id) => (id === 'sidebar.root' ? sidebarRoot : null),
      observe: (id, cb) => {
        if (id === 'sidebar.root') cb(sidebarRoot);
        return () => {};
      }
    },
    state: {
      get: (k) => (k === 'state:host.locale@1' ? currentLocale : undefined),
      subscribe: (k, fn) => {
        if (!stateListeners.has(k)) stateListeners.set(k, new Set());
        stateListeners.get(k).add(fn);
        return () => stateListeners.get(k)?.delete(fn);
      }
    },
    bridge: {
      post: async () => ({
        ok: true,
        groups: [],
        projects: [{
          id: 'proj-1',
          name: 'DemoRepo',
          workspacePath: '/tmp/demo',
          worktrees: [{
            id: 'wt-1',
            path: '/tmp/demo',
            branch: 'main',
            isMain: true,
            status: 'running',
            sessions: [{ id: 'sess-1', title: 'Fix i18n', status: 'running', updatedAt: Date.now() }]
          }]
        }]
      })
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
    await new Promise((r) => setTimeout(r, 30));

    const zhText = collectShadowText(sidebarRoot);
    assert.match(zhText, /工作区/);
    assert.match(zhText, /新建分组/);
    assert.doesNotMatch(zhText, /\+ 新建分组/);

    emitLocale('en');
    await new Promise((r) => setTimeout(r, 30));

    const enText = collectShadowText(sidebarRoot);
    assert.match(enText, /Workspaces/);
    assert.match(enText, /New Group/);
    assert.doesNotMatch(enText, /\+ New Group/);
    assert.equal(/[\u4e00-\u9fff]/.test(enText), false, `Unexpected Chinese in en sidebar: ${enText}`);

    emitLocale('zh-CN');
    await new Promise((r) => setTimeout(r, 30));
    assert.match(collectShadowText(sidebarRoot), /工作区/);

    renderer.dispose();
  } finally {
    globalThis.document = prevDoc;
  }
});
