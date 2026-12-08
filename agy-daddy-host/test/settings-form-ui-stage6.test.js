'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHostRuntime } = require('../src/renderer/host-runtime');
const { createMockDocument } = require('../sdk/mock-harness');

function findByAttr(root, attr, val) {
  const out = [];
  const walk = (node) => {
    if (!node) return;
    if (typeof node.getAttribute === 'function') {
      const got = node.getAttribute(attr);
      if (val === undefined ? got !== null : got === val) {
        out.push(node);
      }
    }
    if (Array.isArray(node.children)) {
      for (const c of node.children) walk(c);
    }
    if (node.shadowRoot) walk(node.shadowRoot);
  };
  walk(root);
  return out;
}

test('Stage 6 settings form base: a11y attributes, secret toggle aria-pressed, combobox listbox, and inline action result banner', async () => {
  const doc = createMockDocument();
  let executedCmd = null;

  const runtime = createHostRuntime({
    document: doc,
    bridgePort: 45123,
    hostToken: 'test-token',
    fetch: async (url, init = {}) => {
      const pathname = new URL(url).pathname;
      const body = init.body ? JSON.parse(init.body) : {};
      if (pathname === '/host/plugins') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            plugins: [
              {
                id: 'test.stage6',
                name: 'Stage 6 Demo',
                enabled: true,
                trustTier: 'T0',
                settingsSchema: {
                  title: { 'zh-CN': 'Stage 6 Demo' },
                  fields: [
                    {
                      key: 'enabled',
                      type: 'boolean',
                      default: true,
                      label: { 'zh-CN': '启用开关' }
                    },
                    {
                      key: 'apiKey',
                      type: 'string',
                      secret: true,
                      default: '',
                      label: { 'zh-CN': 'API 密钥' }
                    },
                    {
                      key: 'preset',
                      type: 'string',
                      default: 'a',
                      options: [
                        { value: 'a', label: 'Option A' },
                        { value: 'b', label: 'Option B' }
                      ],
                      label: { 'zh-CN': '预设选项' }
                    }
                  ],
                  actions: [
                    {
                      id: 'probe',
                      command: 'demo.probe',
                      label: { 'zh-CN': '探测连通性' }
                    }
                  ]
                },
                settings: { enabled: true, apiKey: '', preset: 'a' }
              }
            ]
          })
        };
      }
      if (pathname === '/host/commands/run') {
        executedCmd = body;
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, result: { message: '直连正常 (12ms)' } })
        };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
  });

  await runtime.openSettings({ tab: 'plugins', pluginId: 'test.stage6' });
  await new Promise((r) => setTimeout(r, 30));
  const hostEl = doc.getElementById('agy-daddy-host');
  assert.ok(hostEl && hostEl.shadowRoot, 'host shadowRoot should exist');
  const root = hostEl.shadowRoot;

  // 1. Boolean toggle has role="switch" and aria-checked
  const toggleInputs = findByAttr(root, 'data-setting-key', 'enabled');
  assert.equal(toggleInputs.length, 1);
  assert.equal(toggleInputs[0].getAttribute('role'), 'switch');
  assert.equal(toggleInputs[0].getAttribute('aria-checked'), 'true');
  assert.ok(toggleInputs[0].id, 'toggle input should have an id matching label[for]');

  // 2. Secret toggle has aria-pressed and updates on click
  const secretToggle = findByAttr(root, 'data-secret-toggle', 'apiKey')[0];
  const secretInput = findByAttr(root, 'data-setting-key', 'apiKey')[0];
  assert.ok(secretToggle && secretInput);
  assert.equal(secretToggle.getAttribute('aria-pressed'), 'false');
  assert.equal(secretInput.type, 'password');
  secretToggle.click();
  assert.equal(secretToggle.getAttribute('aria-pressed'), 'true');
  assert.equal(secretInput.type, 'text');

  // 3. Combobox has role="combobox", listbox, and option roles
  const comboInput = findByAttr(root, 'data-combobox-input', 'preset')[0];
  const comboMenu = findByAttr(root, 'data-combobox-menu', 'preset')[0];
  const comboOptions = findByAttr(root, 'role', 'option');
  assert.equal(comboInput.getAttribute('role'), 'combobox');
  assert.equal(comboMenu.getAttribute('role'), 'listbox');
  assert.equal(comboInput.getAttribute('aria-controls'), comboMenu.id);
  assert.equal(comboOptions.length, 2);

  // 4. Schema action renders inline result banner under #agy-plugin-detail-actions
  const probeBtn = findByAttr(root, 'data-schema-action', 'probe')[0];
  assert.ok(probeBtn);
  probeBtn.click();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(executedCmd?.commandId || executedCmd?.command, 'demo.probe');
  const resultBanners = findByAttr(root, 'data-action-result', 'probe');
  assert.equal(resultBanners.length, 1);
  assert.equal(resultBanners[0].getAttribute('data-tone'), 'ok');
  assert.equal(resultBanners[0].getAttribute('role'), 'status');
  assert.match(resultBanners[0].textContent, /直连正常 \(12ms\)/);

  runtime.dispose();
});

test('Stage 6 CSS and plugin UI hygiene: responsive flex-wrap, focus-visible, and reduced-motion', () => {
  const repoRoot = path.resolve(__dirname, '../..');
  const stylesCss = fs.readFileSync(path.join(repoRoot, 'agy-daddy-host/src/renderer/styles.css'), 'utf8');
  assert.match(stylesCss, /\.ag-field-top\s*\{[^}]*flex-wrap:\s*wrap;/s);
  assert.match(stylesCss, /\.ag-secret-input-wrap\s*\{[^}]*flex-wrap:\s*wrap;/s);
  assert.match(stylesCss, /\.agy-settings-view\s+select\.settings-input\s*\{[^}]*max-width:\s*100%;/s);
  assert.match(stylesCss, /\.ag-action-result-banner\[data-tone="error"\]/);
  assert.match(stylesCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);

  const themeRenderer = fs.readFileSync(path.join(repoRoot, 'agy-daddy-plugin-theme/src/renderer.js'), 'utf8');
  assert.match(themeRenderer, /\.agy-theme-preset-btn:focus-visible/);
  assert.match(themeRenderer, /data-swatch-native/);

  const cotOverlay = fs.readFileSync(path.join(repoRoot, 'agy-daddy-plugin-zh-cn/src/cot-overlay.js'), 'utf8');
  assert.match(cotOverlay, /\.agy-cot-btn:focus-visible/);
  assert.match(cotOverlay, /var\(--ag-font-sans/);
  assert.match(cotOverlay, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
});
