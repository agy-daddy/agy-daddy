'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const { COMPOSER_STYLES } = require('../src/styles');
const { bundlePluginRendererSource } = require('../../agy-daddy-host/src/core/injector');

const HOST_CSS_PATH = path.resolve(__dirname, '../../agy-daddy-host/src/renderer/styles.css');
const RENDERER_PATH = path.resolve(__dirname, '../src/renderer.js');

function loadPlaywright() {
  const mods = ['playwright', 'playwright-core'];
  for (const mod of mods) {
    try { return require(mod); } catch {}
  }
  const execDir = path.dirname(process.execPath);
  const candidateRoots = [
    path.resolve(execDir, '../lib/node_modules'),
    path.join(execDir, 'node_modules')
  ];
  try {
    const cleanEnv = { ...process.env };
    delete cleanEnv.npm_config_prefix;
    delete cleanEnv.NPM_CONFIG_PREFIX;
    const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const globalRoot = execFileSync(npmBin, ['root', '-g'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      env: cleanEnv
    }).trim();
    if (globalRoot) candidateRoots.push(globalRoot);
  } catch {}
  for (const root of candidateRoots) {
    for (const mod of mods) {
      const cand = path.join(root, mod);
      if (fs.existsSync(cand)) return require(cand);
    }
  }
  return null;
}

test('composer UI styles enforce focus-visible, viewport-safe modal, primary tokens, and reduced-motion', () => {
  assert.doesNotMatch(COMPOSER_STYLES, /backdrop-filter\s*:/);
  assert.match(COMPOSER_STYLES, /\.agy-secret-guard-btn:focus-visible/);
  assert.match(COMPOSER_STYLES, /#agy-prompt-opt-status:focus-visible/);
  assert.match(COMPOSER_STYLES, /#agy-composer-float-toast:focus-visible/);
  assert.match(COMPOSER_STYLES, /\.agy-secret-guard-dialog[\s\S]*?max-height:\s*min\(80vh,\s*calc\(100vh - 32px\)\)/);
  assert.match(COMPOSER_STYLES, /\.agy-secret-guard-dialog[\s\S]*?overflow-y:\s*auto/);
  assert.match(COMPOSER_STYLES, /\.agy-secret-guard-btn\[data-variant="primary"\][\s\S]*?--ag-primary-bg/);
  assert.match(COMPOSER_STYLES, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
});

test('composer secret-guard modal satisfies real-browser Playwright geometry invariants across 1280x800 and 1024x680', async (t) => {
  const pw = loadPlaywright();
  if (!pw) {
    if (process.env.AGY_REQUIRE_PLAYWRIGHT === '1') {
      assert.fail('Playwright is required when AGY_REQUIRE_PLAYWRIGHT=1');
    }
    t.skip('Playwright not installed in this environment');
    return;
  }

  const hostCss = fs.readFileSync(HOST_CSS_PATH, 'utf8');
  const bundledRenderer = bundlePluginRendererSource(RENDERER_PATH);
  const browser = await pw.chromium.launch({ headless: true });

  try {
    const viewports = [
      { width: 1280, height: 800 },
      { width: 1024, height: 680 }
    ];
    const themes = ['light', 'dark'];

    for (const vp of viewports) {
      for (const theme of themes) {
        const context = await browser.newContext({ viewport: vp });
        const page = await context.newPage();
        try {
          await page.setContent(`<!doctype html>
<html data-agy-theme="${theme}">
<head><meta charset="utf-8"><style>
html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: ${theme === 'light' ? '#ffffff' : '#101010'}; }
:root {
  --ag-bg-panel: ${theme === 'light' ? '#ffffff' : '#18181b'};
  --ag-text-main: ${theme === 'light' ? '#18181b' : '#f4f4f5'};
  --ag-text-muted: ${theme === 'light' ? '#52525b' : '#a1a1aa'};
  --ag-primary-bg: ${theme === 'light' ? '#18181b' : '#e4e4e7'};
  --ag-primary-fg: ${theme === 'light' ? '#ffffff' : '#101010'};
  --ag-focus-ring: ${theme === 'light' ? 'rgba(24,24,27,0.45)' : 'rgba(228,228,231,0.45)'};
  --ag-ring-danger: #ef4444;
  --ag-shadow-panel: 0 18px 42px rgba(0,0,0,0.35);
}
</style></head>
<body>
  <div id="composer-wrap">
    <div id="editor" contenteditable="true" role="textbox" aria-label="Chat input" style="width:600px;height:60px;"></div>
    <button id="send-btn" type="button" aria-label="Send">Send</button>
  </div>
</body>
</html>`);

          const result = await page.evaluate(async ({ rendererSource, hostCssText }) => {
            const mod = { exports: {} };
            const fn = new Function('module', 'exports', 'require', rendererSource);
            fn(mod, mod.exports, () => ({}));
            const plugin = mod.exports;

            const editor = document.getElementById('editor');
            const sendBtn = document.getElementById('send-btn');

            const ctx = {
              document,
              hostDom: {
                getComposerEditor: () => editor,
                getComposerContainer: () => document.getElementById('composer-wrap'),
                getSendButton: () => sendBtn
              },
              anchors: {
                query: (name) => {
                  if (name === 'composer.editor') return editor;
                  if (name === 'composer.container') return document.getElementById('composer-wrap');
                  if (name === 'composer.sendButton') return sendBtn;
                  return null;
                },
                observe: () => () => {}
              },
              styles: {
                inject: (css) => {
                  const style = document.createElement('style');
                  style.textContent = css;
                  document.head.appendChild(style);
                  return () => style.remove();
                }
              },
              settings: {
                get: () => ({
                  secretGuardEnabled: true,
                  secretGuardAction: 'prompt',
                  secretGuardWhitelist: '',
                  quickCapsulesEnabled: false,
                  promptOptimizerEnabled: false,
                  highRiskGuardEnabled: true
                }),
                onChange: () => () => {}
              },
              services: { provide: () => () => {}, register: () => () => {} },
              events: { subscribe: () => () => {}, publish: () => {} },
              state: { subscribe: () => () => {} },
              bridge: { post: async () => ({ ok: true }) },
              redactor: {
                detect: (text) => {
                  const matches = [];
                  const re = /sk-proj-[A-Za-z0-9]{20,}/g;
                  let m;
                  while ((m = re.exec(text)) !== null) {
                    matches.push({ ruleId: 'openai-api-key', start: m.index, end: m.index + m[0].length });
                  }
                  return matches;
                },
                redactText: (text) => text.replace(/sk-proj-[A-Za-z0-9]{20,}/g, '[REDACTED]')
              }
            };

            const hostStyle = document.createElement('style');
            hostStyle.textContent = hostCssText;
            document.head.appendChild(hostStyle);

            await plugin.mount(ctx);

            const secretLines = [];
            for (let i = 1; i <= 12; i += 1) {
              const suffix = String(i).padStart(4, '0');
              secretLines.push(`KEY_${i}=sk-proj-TestSecretToken00000000${suffix}`);
            }
            editor.focus();
            editor.textContent = secretLines.join('\n');

            const enterEv = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
            editor.dispatchEvent(enterEv);

            const dialog = document.querySelector('.agy-secret-guard-dialog');
            const list = document.querySelector('.agy-secret-guard-list');
            const buttons = Array.from(document.querySelectorAll('.agy-secret-guard-btn'));
            if (!dialog || !list) {
              return { error: 'secret-guard dialog did not open' };
            }

            const vw = window.innerWidth;
            const vh = window.innerHeight;
            const dRect = dialog.getBoundingClientRect();
            const listOverflowY = getComputedStyle(list).overflowY;
            const initialActiveAction = document.activeElement?.getAttribute?.('data-secret-action') || null;

            const listScrollHeight = list.scrollHeight;
            const listClientHeight = list.clientHeight;
            list.scrollTop = list.scrollHeight;
            const listScrolledTop = list.scrollTop;

            const buttonChecks = buttons.map((btn) => {
              const r = btn.getBoundingClientRect();
              const cx = r.left + r.width / 2;
              const cy = r.top + r.height / 2;
              const hit = document.elementFromPoint(cx, cy);
              return {
                action: btn.getAttribute('data-secret-action'),
                inViewport: r.width > 0 && r.height > 0 && r.top >= -0.5 && r.left >= -0.5 && r.bottom <= vh + 0.5 && r.right <= vw + 0.5,
                inDialog: r.top >= dRect.top - 1 && r.bottom <= dRect.bottom + 1 && r.left >= dRect.left - 1 && r.right <= dRect.right + 1,
                clickable: Boolean(hit && (hit === btn || btn.contains(hit)))
              };
            });

            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
            const closedAfterEsc = !document.querySelector('#agy-secret-guard-backdrop');
            const focusReturnedToEditor = document.activeElement === editor;

            plugin.dispose();

            return {
              vw,
              vh,
              docOverflowX: document.documentElement.scrollWidth > vw,
              dialogInViewport: dRect.width > 0 && dRect.height > 0 && dRect.top >= -0.5 && dRect.left >= -0.5 && dRect.bottom <= vh + 0.5 && dRect.right <= vw + 0.5,
              dialogOverflowX: dialog.scrollWidth > dialog.clientWidth + 1,
              listOverflowY,
              listScrollable: listScrollHeight > listClientHeight && listScrolledTop > 0,
              initialActiveAction,
              buttonCount: buttons.length,
              buttonChecks,
              closedAfterEsc,
              focusReturnedToEditor
            };
          }, { rendererSource: bundledRenderer, hostCssText: hostCss });

          const label = `composer secret-guard ${vp.width}x${vp.height} ${theme}`;
          assert.equal(result.error, undefined, `${label}: ${result.error}`);
          assert.equal(result.docOverflowX, false, `${label}: horizontal overflow`);
          assert.equal(result.dialogInViewport, true, `${label}: dialog clipped outside viewport`);
          assert.equal(result.dialogOverflowX, false, `${label}: dialog internal horizontal overflow`);
          assert.ok(['auto', 'scroll'].includes(result.listOverflowY), `${label}: list overflowY=${result.listOverflowY}`);
          assert.equal(result.listScrollable, true, `${label}: internal secret list must scroll when overflowing`);
          assert.equal(result.initialActiveAction, 'redact-and-send', `${label}: initial focus must be primary action`);
          assert.equal(result.buttonCount, 4, `${label}: expected 4 action buttons`);
          for (const b of result.buttonChecks) {
            assert.equal(b.inViewport, true, `${label}: button ${b.action} out of viewport`);
            assert.equal(b.inDialog, true, `${label}: button ${b.action} out of dialog bounds`);
            assert.equal(b.clickable, true, `${label}: button ${b.action} not clickable via elementFromPoint`);
          }
          assert.equal(result.closedAfterEsc, true, `${label}: Escape did not close dialog`);
          assert.equal(result.focusReturnedToEditor, true, `${label}: focus did not return to editor after Escape`);
        } finally {
          await context.close();
        }
      }
    }
  } finally {
    await browser.close();
  }
});
