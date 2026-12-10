'use strict';

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const { createMockDocument } = require('../../agy-daddy-host/sdk/mock-harness');
const { createTranslator } = require('../src/i18n');
const renderer = require('../src/renderer');
const { createChatPathContextMenu } = require('../src/ui/file-context-menu');

const PLUGIN_DIR = path.resolve(__dirname, '..');

function collectPlaceholders(str) {
  return (String(str).match(/\{[a-zA-Z0-9_]+\}/g) || []).sort();
}

function collectText(node) {
  if (!node) return '';
  if (String(node.tagName || '').toUpperCase() === 'STYLE') return '';
  const parts = [];
  if (typeof node.textContent === 'string' && node.textContent && (!node.children || node.children.length === 0)) {
    parts.push(node.textContent);
  }
  if (node.shadowRoot) {
    parts.push(collectText(node.shadowRoot));
  }
  const kids = node.children && node.children.length ? node.children : (node.childNodes || []);
  for (const child of kids) {
    parts.push(collectText(child));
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

test('viewer locales and settings.schema.json have 100% key, placeholder, and bilingual parity', () => {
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
  validateSchemaBilingual(schema, 'viewer', missingSchema);
  assert.deepEqual(missingSchema, []);
});

test('viewer createTranslator reads state:host.locale@1 and supports dynamic setLocale', () => {
  const ctxEn = { state: { get: (k) => (k === 'state:host.locale@1' ? { locale: 'en' } : null) } };
  const t = createTranslator(null, ctxEn);
  assert.equal(t.getLocale(), 'en');
  assert.equal(t('capsule.omni'), 'Omni Viewer');

  assert.equal(t.setLocale('zh-CN'), true);
  assert.equal(t.getLocale(), 'zh-CN');
  assert.equal(t('capsule.omni'), 'Omni 检视');

  assert.equal(t.setLocale({ locale: 'en-US' }), true);
  assert.equal(t.getLocale(), 'en');
  assert.equal(t('delivery.stagedCount', { count: 2 }), '2 staged');
});

test('viewer renderer dynamically switches zh-CN <-> en across Artifact panel, Git Review + Delivery bar, and Context Menu', async () => {
  const doc = createMockDocument();
  const rightPanels = new Map();
  const services = new Map();
  const stateListeners = new Map();
  let currentLocale = 'zh-CN';

  const ctx = {
    settings: { get: () => ({ enabled: true, enableGitDiff: true, enableChatPathContextMenu: true }), onChange: () => () => {} },
    events: { on: () => () => {}, emit: () => {} },
    anchors: { query: () => null, observe: () => () => {} },
    styles: { inject: () => () => {} },
    services: {
      provide: (name, svc) => { services.set(name, svc); return () => services.delete(name); },
      get: (name) => services.get(name) || null
    },
    state: {
      get: (k) => (k === 'state:host.locale@1' ? currentLocale : undefined),
      subscribe: (k, fn) => {
        if (!stateListeners.has(k)) stateListeners.set(k, new Set());
        stateListeners.get(k).add(fn);
        return () => stateListeners.get(k)?.delete(fn);
      }
    },
    rightSidebar: {
      registerEntry: (entry) => {
        rightPanels.set(entry.id, entry);
        return { dispose: () => rightPanels.delete(entry.id) };
      },
      toggleEntry: async () => ({ ok: true })
    },
    bridge: {
      post: async (route, body) => {
        if (route === '/artifact-results/save') {
          return {
            ok: true,
            entry: body?.envelope || body
          };
        }
        if (route === '/artifact-results/list') {
          return {
            ok: true,
            items: [{
              id: 'art-1',
              title: 'Build Report',
              status: 'completed',
              summary: 'All checks passed',
              verification: ['unit tests ok'],
              recoveryPointId: 'rp-1'
            }]
          };
        }
        if (route === '/git/changes') {
          return {
            ok: true,
            isGitRepo: true,
            repoRoot: '/tmp/repo',
            branch: 'feat/i18n',
            files: [{ relPath: 'src/index.js', status: 'M', additions: 3, deletions: 1 }]
          };
        }
        if (route === '/git/recovery/list') {
          return { ok: true, recoveryPoints: [] };
        }
        if (route === '/git/delivery/status') {
          return {
            ok: true,
            isGitRepo: true,
            repoRoot: '/tmp/repo',
            branch: 'feat/i18n',
            stagedCount: 1,
            unstagedCount: 0,
            aheadCount: 1,
            hasUpstream: true,
            hasGithubRemote: true
          };
        }
        if (route === '/file/context-actions/inspect') {
          return {
            ok: true,
            exists: true,
            path: '/tmp/repo/src/index.js',
            isMac: true,
            revealLabel: 'Finder',
            apps: [{ id: 'vscode', name: 'VS Code', installed: true }]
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

    const artifactPanelEl = doc.createElement('div');
    const reviewPanelEl = doc.createElement('div');
    const disposeArtifact = rightPanels.get('artifact-results').render(artifactPanelEl);
    const disposeReview = rightPanels.get('git-review').render(reviewPanelEl);

    const viewerSvc = services.get('viewer');
    const openRes = await viewerSvc.openArtifactResult({
      id: 'art-1',
      title: 'Build Report',
      status: 'completed',
      summary: 'All checks passed',
      verification: ['unit tests ok'],
      recoveryPointId: 'rp-1'
    }, { openSidebar: false, persist: false });
    assert.equal(openRes.ok, true);

    await new Promise((r) => setTimeout(r, 30));

    // Initial zh-CN assertions
    const zhArtifactText = collectText(artifactPanelEl);
    assert.match(zhArtifactText, /恢复点回滚/);
    assert.match(zhArtifactText, /执行摘要/);

    const zhReviewText = collectText(reviewPanelEl);
    assert.match(zhReviewText, /未暂存/);
    assert.match(zhReviewText, /\d+ 已暂存/);
    assert.match(zhReviewText, /提交/);

    // Switch to English dynamically via state:host.locale@1
    emitLocale('en');
    await new Promise((r) => setTimeout(r, 30));

    const enArtifactText = collectText(artifactPanelEl);
    assert.match(enArtifactText, /Restore Recovery Point/);
    assert.match(enArtifactText, /Summary/);
    assert.equal(/[\u4e00-\u9fff]/.test(enArtifactText), false, `Unexpected Chinese in en artifact panel: ${enArtifactText}`);

    const enReviewText = collectText(reviewPanelEl);
    assert.match(enReviewText, /Unstaged/);
    assert.match(enReviewText, /\d+ staged/);
    assert.match(enReviewText, /Commit/);
    assert.equal(/[\u4e00-\u9fff]/.test(enReviewText), false, `Unexpected Chinese in en git review panel: ${enReviewText}`);

    // Verify dynamic translator works with context menu in English
    const tEn = createTranslator(doc, ctx);
    const menu = createChatPathContextMenu({
      ctx,
      doc,
      win: globalThis.window,
      t: tEn,
      getSettings: () => ({ enabled: true, enableChatPathContextMenu: true })
    });
    assert.ok(menu);

    // Switch back to zh-CN
    emitLocale('zh-CN');
    await new Promise((r) => setTimeout(r, 30));
    assert.match(collectText(artifactPanelEl), /恢复点回滚/);
    assert.match(collectText(reviewPanelEl), /\d+ 已暂存/);

    if (typeof disposeArtifact === 'function') disposeArtifact();
    if (typeof disposeReview === 'function') disposeReview();
    renderer.dispose();
  } finally {
    globalThis.document = prevDoc;
  }
});
