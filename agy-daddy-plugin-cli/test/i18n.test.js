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
  if (Array.isArray(node.children) && node.children.length > 0) {
    return node.children.map(collectText).join(' ');
  }
  return String(node.textContent || '');
}

function findAll(node, pred, out = []) {
  if (!node) return out;
  if (pred(node)) out.push(node);
  for (const child of node.children || []) {
    findAll(child, pred, out);
  }
  return out;
}

test('plugin-cli locales have 100% key parity, non-empty values, and matching placeholders', () => {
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

test('plugin-cli settings.schema.json has complete zh-CN/en labels', () => {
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

test('plugin-cli live-switches popover and code-block-runner UI between zh-CN and en via state:host.locale@1', async () => {
  const doc = createMockDocument();
  const viewport = doc.createElement('div');
  viewport.setAttribute('data-testid', 'autoscroll-viewport');
  const pre = doc.createElement('pre');
  const code = doc.createElement('code');
  code.className = 'language-bash';
  code.textContent = 'echo hello';
  pre.appendChild(code);
  viewport.appendChild(pre);
  doc.body.appendChild(viewport);

  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.document = doc;
  globalThis.window = { document: doc };

  const localeListeners = new Set();
  let currentLocaleState = { locale: 'zh-CN' };
  let popoverSpec = null;
  const popoverBody = doc.createElement('div');

  const ctx = {
    settings: {
      get: () => ({
        terminalApp: 'ghostty',
        cliPermissionMode: 'plan',
        quickCommands: [{ id: 'q1', name: 'Dev', command: 'npm run dev', pinToTopbar: false }],
        enableCodeBlockRunner: true
      }),
      onChange: () => () => {}
    },
    styles: { inject: () => () => {} },
    events: { on: () => () => {} },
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
    topbar: {
      registerUnit: () => () => {},
      updateUnit: async () => {},
      registerPopover: (spec) => {
        popoverSpec = spec;
        spec.render(popoverBody);
        return {
          toggle: () => {},
          setTitle: (t) => { popoverSpec.title = t; },
          dispose: () => {}
        };
      }
    },
    bridge: {
      post: async (route) => (route === '/workspace' ? { ok: true, cwd: '/tmp/demo' } : { ok: true })
    }
  };

  try {
    await renderer.mount(ctx);
    await new Promise((r) => setTimeout(r, 20));

    const zhPopoverText = collectText(popoverBody);
    assert.match(zhPopoverText, /自定义快捷命令/);
    assert.match(zhPopoverText, /规划只读/);
    const runBtn = findAll(doc.body, (n) => n.getAttribute?.('data-agy-cli-run') === 'true')[0];
    assert.ok(runBtn);
    assert.equal(runBtn.textContent, '▶ 运行');

    currentLocaleState = { locale: 'en' };
    for (const fn of localeListeners) fn(currentLocaleState);
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(popoverSpec.title, 'CLI Quick Launch');
    const enPopoverText = collectText(popoverBody);
    assert.doesNotMatch(enPopoverText, /[\u4e00-\u9fa5]/);
    assert.match(enPopoverText, /Custom Quick Commands/);
    assert.match(enPopoverText, /Plan Mode/);
    assert.equal(runBtn.textContent, '▶ Run');
    const copyBtn = findAll(doc.body, (n) => n.getAttribute?.('data-agy-cli-copy') === 'true')[0];
    assert.equal(copyBtn.textContent, 'Copy Output');
    const drawer = findAll(doc.body, (n) => n.getAttribute?.('data-agy-cli-drawer') === 'true')[0];
    assert.doesNotMatch(collectText(drawer), /[\u4e00-\u9fa5]/);

    currentLocaleState = { locale: 'zh-CN' };
    for (const fn of localeListeners) fn(currentLocaleState);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(runBtn.textContent, '▶ 运行');
    assert.match(collectText(popoverBody), /自定义快捷命令/);
  } finally {
    renderer.dispose();
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});
