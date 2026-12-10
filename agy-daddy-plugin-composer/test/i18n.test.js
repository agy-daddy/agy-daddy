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

test('plugin-composer locales have 100% key parity, non-empty values, and matching placeholders', () => {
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

test('plugin-composer settings.schema.json has complete zh-CN/en labels', () => {
  assert.ok(schema.title['zh-CN'] && schema.title.en);
  for (const field of schema.fields || []) {
    if (field.group) assert.ok(field.group['zh-CN'] && field.group.en, `${field.key}.group`);
    if (field.label) assert.ok(field.label['zh-CN'] && field.label.en, `${field.key}.label`);
    if (field.description) assert.ok(field.description['zh-CN'] && field.description.en, `${field.key}.description`);
    for (const opt of field.options || []) {
      if (opt.label && typeof opt.label === 'object') {
        assert.ok(opt.label['zh-CN'] && opt.label.en, `${field.key}.options.${opt.value}`);
      }
    }
  }
});

test('plugin-composer live-switches quick bar, ghost suggestions, external-agent menu & delegation bar via state:host.locale@1', async () => {
  const doc = createMockDocument();
  const composerRoot = doc.createElement('div');
  composerRoot.className = 'surface-composer';
  const editor = doc.createElement('div');
  editor.setAttribute('contenteditable', 'true');
  editor.setAttribute('role', 'textbox');
  const sendBtn = doc.createElement('button');
  sendBtn.setAttribute('data-testid', 'input-send-button');
  composerRoot.appendChild(editor);
  composerRoot.appendChild(sendBtn);
  doc.body.appendChild(composerRoot);

  const prevDoc = globalThis.document;
  globalThis.document = doc;

  const localeListeners = new Set();
  let currentLocaleState = { locale: 'zh-CN' };

  const adaptersPayload = {
    ok: true,
    adapters: [
      {
        id: 'codex',
        displayName: { 'zh-CN': 'Codex CLI', en: 'Codex CLI' },
        description: { 'zh-CN': '使用 Codex 执行任务', en: 'Run task with Codex' },
        availability: { available: true }
      }
    ]
  };
  const worktreesPayload = {
    ok: true,
    dirty: true,
    worktrees: [{ path: '/tmp/wt-1', branch: 'feat/demo', displayLabel: 'feat/demo' }]
  };

  const ctx = {
    settings: {
      get: () => ({ showQuickBar: true, ghostSuggest: true, showPromptOptimizer: true }),
      onChange: () => () => {}
    },
    styles: { inject: () => () => {} },
    events: { on: () => () => {} },
    services: { provide: () => () => {} },
    surfaces: { mount: () => () => {} },
    anchors: {
      query: (name) => {
        if (name === 'composer.root') return composerRoot;
        if (name === 'composer.editor') return editor;
        if (name === 'composer.sendButton') return sendBtn;
        return null;
      },
      observe: () => () => {}
    },
    state: {
      get: (k) => (k === 'state:host.locale@1' ? currentLocaleState : null),
      subscribe: (k, fn) => {
        if (k === 'state:host.locale@1') {
          localeListeners.add(fn);
          return () => localeListeners.delete(fn);
        }
        return () => {};
      }
    },
    hostDom: {
      getSessionId: () => 'sess-i18n',
      isAssistantBusy: () => false
    },
    bridge: {
      post: async (route, body) => {
        if (route === '/external-agents' && body?.action === 'listAdapters') return adaptersPayload;
        if (route === '/external-agents' && body?.action === 'listWorktrees') return worktreesPayload;
        return { ok: false };
      }
    }
  };

  try {
    await renderer.mount(ctx, { document: doc });
    await new Promise((r) => setTimeout(r, 20));

    const extBtn = findAll(doc.body, (n) => n.id === 'agy-ext-agent-btn')[0];
    assert.ok(extBtn);
    assert.equal(collectText(extBtn), '外部 Agent');

    // Open external agent menu and select codex to render delegation bar
    extBtn.click();
    await new Promise((r) => setTimeout(r, 20));
    const menuEl = findAll(doc.body, (n) => n.id === 'agy-ext-agent-menu')[0];
    assert.ok(menuEl);
    assert.match(collectText(menuEl), /外部 CLI Agent/);
    const adapterOpt = findAll(menuEl, (n) => n.getAttribute?.('data-adapter-id') === 'codex')[0];
    assert.ok(adapterOpt);
    adapterOpt.click();
    await new Promise((r) => setTimeout(r, 20));

    const delBar = findAll(doc.body, (n) => n.id === 'agy-delegation-bar')[0];
    assert.ok(delBar);
    assert.match(collectText(delBar), /新建隔离 Worktree/);

    // Switch to en via state:host.locale@1
    currentLocaleState = { locale: 'en' };
    for (const fn of localeListeners) fn(currentLocaleState);
    await new Promise((r) => setTimeout(r, 20));

    const extBtnAfterEn = findAll(doc.body, (n) => n.id === 'agy-ext-agent-btn')[0];
    assert.ok(extBtnAfterEn);
    assert.equal(collectText(extBtnAfterEn), 'External Agent');
    assert.doesNotMatch(collectText(delBar), /[\u4e00-\u9fa5]/);
    assert.match(collectText(delBar), /New isolated Worktree/);
    assert.match(collectText(delBar), /Back to Main Chat/);

    const quickBar = extBtnAfterEn.parentElement;
    assert.ok(quickBar);
    assert.doesNotMatch(collectText(quickBar), /[\u4e00-\u9fa5]/);
    const ghostBar = findAll(doc.body, (n) => String(n.id || '').includes('ghost'))[0];
    if (ghostBar) {
      assert.doesNotMatch(collectText(ghostBar), /[\u4e00-\u9fa5]/);
    }

    // Switch back to zh-CN
    currentLocaleState = { locale: 'zh-CN' };
    for (const fn of localeListeners) fn(currentLocaleState);
    await new Promise((r) => setTimeout(r, 20));
    const extBtnAfterZh = findAll(doc.body, (n) => n.id === 'agy-ext-agent-btn')[0];
    assert.equal(collectText(extBtnAfterZh), '外部 Agent');
    assert.match(collectText(delBar), /新建隔离 Worktree/);
  } finally {
    renderer.dispose();
    globalThis.document = prevDoc;
  }
});
