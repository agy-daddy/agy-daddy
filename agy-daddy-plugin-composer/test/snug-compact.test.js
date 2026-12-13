'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const { COMPOSER_STYLES } = require('../src/styles');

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

test('composer styles do not rely on pointer: coarse', () => {
  assert.equal(/pointer:\s*coarse/i.test(COMPOSER_STYLES), false);
});

test('composer quick bar, ext-agent menu, and guard modal satisfy Snug geometry & click-only invariants', async (t) => {
  const pw = loadPlaywright();
  if (!pw) {
    t.skip('Playwright not installed in this environment');
    return;
  }

  const browser = await pw.chromium.launch({ headless: true });
  try {
    const viewports = [
      { width: 390, height: 844, compact: true, short: false, safeBottom: 36 },
      { width: 540, height: 950, compact: true, short: false, safeBottom: 36 },
      { width: 957, height: 525, compact: false, short: true, safeBottom: 36 },
      { width: 1280, height: 800, compact: false, short: false, safeBottom: 0 }
    ];

    for (const vp of viewports) {
      const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
      const page = await context.newPage();
      try {
        await page.setContent(`<!doctype html>
<html data-agy-theme="dark"${vp.compact ? ' data-agy-compact-viewport="true"' : ''}${vp.short ? ' data-agy-short-viewport="true"' : ''}>
<head><meta charset="utf-8"><style>
html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #101010; }
:root {
  --ag-safe-bottom: ${vp.safeBottom}px;
  --ag-bg-panel: #16161a;
  --ag-bg-elevated: #18181b;
  --ag-bg-control: rgba(255,255,255,0.08);
  --ag-bg-control-hover: rgba(255,255,255,0.14);
  --ag-border-card: rgba(255,255,255,0.14);
  --ag-border-subcard: rgba(255,255,255,0.12);
  --ag-text-primary: #f4f4f5;
  --ag-text-secondary: #d4d4d8;
}
.surface-composer {
  position: fixed;
  left: 8px;
  right: 8px;
  bottom: 0;
  background: #18181b;
  padding: 8px;
}
${COMPOSER_STYLES}
</style></head>
<body>
  <div class="surface-composer">
    <div id="agy-ext-agent-menu">
      <button class="agy-ext-menu-item" type="button">
        <div class="agy-ext-menu-main">
          <div class="agy-ext-menu-title">Codex CLI</div>
          <div class="agy-ext-menu-desc">Delegate task to Codex CLI agent with very long description text</div>
        </div>
        <span class="agy-ext-menu-badge">Available</span>
      </button>
    </div>
    <div id="agy-quick-capsule-bar">
      <button class="agy-qcap-btn" type="button"><span class="agy-qcap-label">Plan</span></button>
      <button class="agy-ext-agent-trigger" type="button">#agent</button>
      <button class="agy-qcap-btn agy-qcap-more-btn" type="button">More</button>
    </div>
  </div>
  <div id="agy-secret-guard-backdrop">
    <div class="agy-secret-guard-dialog">
      <div class="agy-secret-guard-header">High Risk Warning</div>
      <div class="agy-secret-guard-actions">
        <button class="agy-secret-guard-btn" type="button">Cancel</button>
        <button class="agy-secret-guard-btn" data-variant="danger" type="button">Confirm</button>
      </div>
    </div>
  </div>
</body></html>`);

        const metrics = await page.evaluate(() => {
          const composer = document.querySelector('.surface-composer').getBoundingClientRect();
          const bar = document.querySelector('#agy-quick-capsule-bar').getBoundingClientRect();
          const qBtn = document.querySelector('.agy-qcap-btn').getBoundingClientRect();
          const extMenu = document.querySelector('#agy-ext-agent-menu').getBoundingClientRect();
          const extItem = document.querySelector('.agy-ext-menu-item');
          let extClicked = false;
          extItem.addEventListener('click', () => { extClicked = true; });
          extItem.click();
          const extItemRect = extItem.getBoundingClientRect();
          const guardDialog = document.querySelector('.agy-secret-guard-dialog').getBoundingClientRect();
          const guardBtn = document.querySelector('.agy-secret-guard-btn[data-variant="danger"]').getBoundingClientRect();
          return {
            extClicked,
            composer: { bottom: composer.bottom, left: composer.left, right: composer.right },
            bar: { left: bar.left, right: bar.right },
            qBtn: { height: qBtn.height },
            extMenu: { left: extMenu.left, right: extMenu.right },
            extItem: { height: extItemRect.height },
            guardDialog: { left: guardDialog.left, right: guardDialog.right, bottom: guardDialog.bottom },
            guardBtn: { height: guardBtn.height }
          };
        });

        assert.equal(metrics.extClicked, true);
        assert.ok(metrics.bar.left >= 0 && metrics.bar.right <= vp.width, `Quick bar overflow at ${vp.width}x${vp.height}`);
        assert.ok(metrics.extMenu.left >= 0 && metrics.extMenu.right <= vp.width, `Ext agent menu overflow at ${vp.width}x${vp.height}`);
        assert.ok(metrics.guardDialog.left >= 0 && metrics.guardDialog.right <= vp.width, `Guard dialog width overflow at ${vp.width}x${vp.height}`);
        assert.ok(metrics.guardDialog.bottom <= vp.height - vp.safeBottom, `Guard dialog bottom ${metrics.guardDialog.bottom} exceeds safe area`);

        if (vp.compact) {
          assert.ok(metrics.composer.bottom <= vp.height - vp.safeBottom, `Composer bottom ${metrics.composer.bottom} did not clear safeBottom ${vp.safeBottom}`);
          assert.ok(metrics.qBtn.height >= 26 && metrics.qBtn.height <= 30, `Compact quick pill height ${metrics.qBtn.height} should align ~28px`);
          assert.ok(metrics.extItem.height >= 36, `Ext agent item height ${metrics.extItem.height} < 36`);
          assert.ok(metrics.guardBtn.height >= 36, `Guard button height ${metrics.guardBtn.height} < 36`);
        } else if (vp.short) {
          assert.ok(metrics.composer.bottom <= vp.height - vp.safeBottom, `Composer bottom ${metrics.composer.bottom} did not clear safeBottom ${vp.safeBottom}`);
          assert.ok(metrics.qBtn.height >= 32, `Short viewport quick button height ${metrics.qBtn.height} < 32`);
          assert.ok(metrics.extItem.height >= 36, `Ext agent item height ${metrics.extItem.height} < 36`);
          assert.ok(metrics.guardBtn.height >= 36, `Guard button height ${metrics.guardBtn.height} < 36`);
        }
      } finally {
        await context.close();
      }
    }

    // 验证 composer renderer 在 390x844 下免隐藏全量进横滑轨道 + data-fade + wheel 横滑，在 1280x800 下保持 +N 溢出
    const { bundlePluginRendererSource } = require('../../agy-daddy-host/src/core/injector');
    const bundledComposer = bundlePluginRendererSource(path.resolve(__dirname, '../src/renderer.js'));
    for (const vp of [{ width: 390, height: 844, compact: true }, { width: 1280, height: 800, compact: false }]) {
      const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
      const page = await context.newPage();
      try {
        await page.setContent(`<!doctype html>
<html data-agy-theme="dark"${vp.compact ? ' data-agy-compact-viewport="true"' : ''}>
<head><meta charset="utf-8"><style>${COMPOSER_STYLES}</style></head>
<body>
  <div id="composer-wrap" style="width: ${vp.compact ? '360px' : '260px'};">
    <div id="composer-root">
      <div data-lexical-editor="true" contenteditable="true"></div>
      <button type="button" data-testid="send-button">Send</button>
    </div>
  </div>
</body></html>`);
        const res = await page.evaluate(async ({ source, isCompact }) => {
          const mod = { exports: {} };
          const fn = new Function('module', 'exports', 'require', source);
          fn(mod, mod.exports, () => ({}));
          const rootEl = document.getElementById('composer-root');
          const sendBtn = document.querySelector('[data-testid="send-button"]');
          const editor = document.querySelector('[contenteditable="true"]');
          const ctx = {
            settings: {
              get: () => ({
                showQuickBar: true,
                customQuickPrompts: [
                  { id: 'q1', label: 'Summarize Thread', prompt: 'Summarize' },
                  { id: 'q2', label: 'Find Root Cause', prompt: 'Root cause' },
                  { id: 'q3', label: 'Write Unit Tests', prompt: 'Write tests' },
                  { id: 'q4', label: 'Review Security', prompt: 'Review security' },
                  { id: 'q5', label: 'Refactor Cleanly', prompt: 'Refactor' }
                ]
              }),
              onChange: () => () => {}
            },
            styles: { inject: () => () => {} },
            anchors: {
              query: (name) => (name === 'composer.root' ? rootEl : name === 'composer.input' ? editor : name === 'composer.sendButton' ? sendBtn : null),
              observe: () => () => {}
            },
            surfaces: { provide: () => () => {} },
            schedule: { every: () => () => {}, after: () => () => {} },
            services: { provide: () => () => {} },
            state: { set: async () => {}, get: async () => null, subscribe: () => () => {} },
            hostDom: { getTheme: () => 'dark' },
            bridge: { post: async () => ({}) },
            notifications: { show: () => {} }
          };
          await mod.exports.mount(ctx);
          await new Promise((r) => setTimeout(r, 40));
          const bar = document.getElementById('agy-quick-capsule-bar');
          const pills = Array.from(bar.querySelectorAll('.agy-qcap-btn:not(.agy-qcap-more-btn)'));
          const hiddenCount = pills.filter((b) => b.getAttribute('data-overflow-hidden') === 'true').length;
          const moreBtn = bar.querySelector('.agy-qcap-more-btn');
          const moreVisible = Boolean(moreBtn && !moreBtn.hidden);
          const scrollW = bar.scrollWidth;
          const clientW = bar.clientWidth;
          const fadeBefore = bar.getAttribute('data-fade');
          if (isCompact) {
            bar.dispatchEvent(new WheelEvent('wheel', { deltaY: 80, bubbles: true, cancelable: true }));
            bar.dispatchEvent(new Event('scroll'));
            await new Promise((r) => setTimeout(r, 20));
          }
          const scrollLeftAfter = bar.scrollLeft;
          const fadeAfter = bar.getAttribute('data-fade');
          mod.exports.dispose();
          return { pillCount: pills.length, hiddenCount, moreVisible, scrollW, clientW, fadeBefore, scrollLeftAfter, fadeAfter };
        }, { source: bundledComposer, isCompact: vp.compact });

        assert.ok(res.pillCount >= 5);
        if (vp.compact) {
          assert.equal(res.hiddenCount, 0, 'compact viewport must not hide quick pills into +N');
          assert.equal(res.moreVisible, false, '+N button must be hidden in compact viewport');
          assert.ok(res.scrollW > res.clientW, `compact quick bar must scroll horizontally (${res.scrollW} <= ${res.clientW})`);
          assert.equal(res.fadeBefore, 'right');
          assert.ok(res.scrollLeftAfter > 0, `wheel must scroll quick bar (${res.scrollLeftAfter})`);
          assert.ok(['both', 'left'].includes(res.fadeAfter), `fadeAfter=${res.fadeAfter}`);
        } else {
          assert.ok(res.hiddenCount > 0, 'wide viewport with narrow container must still overflow into +N');
          assert.equal(res.moreVisible, true);
          assert.equal(res.fadeBefore, 'none');
        }
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
});
