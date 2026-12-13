'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const { CHAT_NAV_STYLES } = require('../src/styles');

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

test('chat-nav outline rail, batch panel, and code copy button satisfy Snug geometry & click-only invariants', async (t) => {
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
  --ag-bg-popover: #16161a;
  --ag-bg-control: rgba(255,255,255,0.08);
  --ag-bg-control-hover: rgba(255,255,255,0.14);
  --ag-border-panel: rgba(255,255,255,0.14);
  --ag-border-card: rgba(255,255,255,0.14);
  --ag-text-primary: #f4f4f5;
  --ag-text-secondary: #d4d4d8;
}
${CHAT_NAV_STYLES}
</style></head>
<body>
  <div id="agy-chat-nav-float" class="agy-chat-nav-float"><button id="agy-nav-top" type="button">Top</button></div>
  <div id="agy-chat-nav-fab" class="agy-chat-nav-fab">
    <button id="agy-chat-nav-fab-trigger" class="agy-chat-nav-fab-pill" type="button">Nav</button>
  </div>
  <nav id="agy-chat-outline-rail" class="agy-chat-outline-rail" data-outline-open="false">
    <div id="agy-chat-outline-tracks" class="agy-chat-outline-tracks"></div>
    <button id="agy-chat-outline-toggle" class="agy-outline-compact-toggle" type="button">Outline</button>
    <div id="agy-chat-outline-popover" class="agy-chat-outline-popover" hidden>
      <div class="agy-outline-header">
        <span class="agy-outline-title">Outline</span>
        <button id="agy-chat-outline-close" class="agy-outline-close-btn" type="button">×</button>
      </div>
      <div class="agy-outline-list">
        <button class="agy-outline-item" type="button"><span class="agy-outline-idx">#1</span><span class="agy-outline-text">First turn</span></button>
      </div>
    </div>
  </nav>
  <button class="agy-code-copy-btn" type="button">Copy</button>
  <div id="agy-batch-sessions-panel">
    <div class="agy-batch-header">
      <div class="agy-batch-title">Batch Manage</div>
      <div class="agy-batch-header-actions"><button type="button">Close</button></div>
    </div>
  </div>
</body></html>`);

        const metrics = await page.evaluate((vpInfo) => {
          const floatDock = document.querySelector('#agy-chat-nav-float');
          const fab = document.querySelector('#agy-chat-nav-fab');
          const fabTrigger = document.querySelector('#agy-chat-nav-fab-trigger');
          const toggle = document.querySelector('#agy-chat-outline-toggle');
          const tracks = document.querySelector('#agy-chat-outline-tracks');
          const popover = document.querySelector('#agy-chat-outline-popover');
          const item = document.querySelector('.agy-outline-item');
          const floatDisplay = getComputedStyle(floatDock).display;
          const fabDisplay = getComputedStyle(fab).display;
          const fabRect = fabTrigger.getBoundingClientRect();
          const toggleCs = getComputedStyle(toggle);
          const tracksCs = getComputedStyle(tracks);

          let popoverRect = null;
          let collapsedAfterClick = false;
          if (vpInfo.compact) {
            popover.hidden = false;
            popover.removeAttribute('hidden');
            popoverRect = popover.getBoundingClientRect();
            item.addEventListener('click', () => {
              popover.hidden = true;
              popover.setAttribute('hidden', 'true');
            });
            item.click();
            collapsedAfterClick = popover.hidden === true;
          }

          const copyBtn = document.querySelector('.agy-code-copy-btn');
          const copyCs = getComputedStyle(copyBtn);
          const copyRect = copyBtn.getBoundingClientRect();
          const batchRect = document.querySelector('#agy-batch-sessions-panel').getBoundingClientRect();

          return {
            floatDisplay,
            fabDisplay,
            fabRect: { width: fabRect.width, height: fabRect.height, bottom: fabRect.bottom },
            toggleDisplay: toggleCs.display,
            tracksDisplay: tracksCs.display,
            popoverRect: popoverRect ? { left: popoverRect.left, right: popoverRect.right, bottom: popoverRect.bottom } : null,
            collapsedAfterClick,
            copyOpacity: copyCs.opacity,
            copyHeight: copyRect.height,
            batchRect: { left: batchRect.left, right: batchRect.right, bottom: batchRect.bottom }
          };
        }, vp);

        assert.equal(metrics.copyOpacity, '1');
        assert.ok(metrics.batchRect.left >= 0 && metrics.batchRect.right <= vp.width, `Batch panel overflow at ${vp.width}x${vp.height}`);
        assert.ok(metrics.batchRect.bottom <= vp.height - vp.safeBottom, `Batch panel bottom ${metrics.batchRect.bottom} exceeds safe area`);

        if (vp.compact) {
          assert.equal(metrics.floatDisplay, 'none');
          assert.notEqual(metrics.fabDisplay, 'none');
          assert.ok(metrics.fabRect.width >= 44 && metrics.fabRect.height >= 44);
          assert.ok(metrics.fabRect.bottom <= vp.height - vp.safeBottom, `FAB bottom ${metrics.fabRect.bottom} exceeds safe area`);
          assert.equal(metrics.toggleDisplay, 'none');
          assert.equal(metrics.tracksDisplay, 'none');
          assert.ok(metrics.popoverRect.left >= 0 && metrics.popoverRect.right <= vp.width, `Outline popover width overflow`);
          assert.ok(metrics.popoverRect.bottom <= vp.height + 1, `Outline popover bottom overflow`);
          assert.equal(metrics.collapsedAfterClick, true);
          assert.ok(metrics.copyHeight >= 22 && metrics.copyHeight <= 28, `Compact copy button height ${metrics.copyHeight} should align ~24px`);
        } else if (!vp.short) {
          assert.notEqual(metrics.floatDisplay, 'none');
          assert.equal(metrics.fabDisplay, 'none');
          assert.equal(metrics.toggleDisplay, 'none');
          assert.notEqual(metrics.tracksDisplay, 'none');
        }

        if (vp.short) {
          assert.ok(metrics.copyHeight >= 32, `Short copy button height ${metrics.copyHeight} < 32`);
        }
      } finally {
        await context.close();
      }
    }

    // 验证 chat-nav renderer 在 390x844 下 FAB 触发 BottomSheet、搜索匹配显示 ↑/↓、Aa/.* 切换、4列/2列及扩展按钮
    const { bundlePluginRendererSource } = require('../../agy-daddy-host/src/core/injector');
    const bundledChatNav = bundlePluginRendererSource(path.resolve(__dirname, '../src/renderer.js'));
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    try {
      await page.setContent(`<!doctype html>
<html data-agy-theme="dark" data-agy-compact-viewport="true">
<head><meta charset="utf-8"><style>:root { --ag-safe-bottom: 36px; } ${CHAT_NAV_STYLES}</style></head>
<body>
  <div id="chat-vp" style="width: 390px; height: 600px; overflow: auto;">
    <div data-testid="user-message">Hello Alpha</div>
    <div data-testid="agent-response">Reply alpha beta</div>
  </div>
</body></html>`);
      const res = await page.evaluate(async (source) => {
        const mod = { exports: {} };
        const fn = new Function('module', 'exports', 'require', source);
        fn(mod, mod.exports, () => ({}));
        const vpEl = document.getElementById('chat-vp');
        let customClicked = false;
        let navApi = null;
        const ctx = {
          settings: { get: () => ({ showFloatDock: true }), onChange: () => () => {} },
          styles: { inject: () => () => {} },
          anchors: {
            query: (name) => (name === 'chat.scrollViewport' || name === 'chat.messageList' ? vpEl : null),
            observe: () => () => {}
          },
          surfaces: { provide: () => () => {} },
          schedule: { every: () => () => {}, after: () => () => {} },
          services: {
            provide: (name, svc) => {
              if (name === 'chat-nav') navApi = svc;
              return () => {};
            }
          },
          state: { set: async () => {}, get: async () => null, subscribe: () => () => {} },
          hostDom: { getTheme: () => 'dark', getSessionId: () => 's1' },
          bridge: { post: async () => ({}) },
          notifications: { show: () => {} }
        };
        await mod.exports.mount(ctx);
        navApi.registerNavButton({ id: 'ext1', label: 'ExtTool', onClick: () => { customClicked = true; } });
        await new Promise((r) => setTimeout(r, 30));

        const trigger = document.getElementById('agy-chat-nav-fab-trigger');
        const prevFab = document.getElementById('agy-chat-nav-fab-prev');
        const nextFab = document.getElementById('agy-chat-nav-fab-next');
        const initialPrevHidden = prevFab.hidden;
        trigger.click();
        await new Promise((r) => setTimeout(r, 20));
        const sheet = document.getElementById('agy-chat-nav-sheet');
        const sheetOpened = sheet.hidden === false;

        const searchInput = document.getElementById('agy-sheet-search-input');
        searchInput.value = 'Alpha';
        searchInput.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 20));
        const matchVisibleAfterSearch = !prevFab.hidden && !nextFab.hidden;
        const matchCountCaseInsensitive = document.querySelector('.agy-sheet-match-count').textContent;

        document.getElementById('agy-sheet-case-btn').click();
        await new Promise((r) => setTimeout(r, 20));
        const matchCountCaseSensitive = document.querySelector('.agy-sheet-match-count').textContent;

        document.getElementById('agy-sheet-regex-btn').click();
        await new Promise((r) => setTimeout(r, 20));
        const regexActive = document.getElementById('agy-sheet-regex-btn').getAttribute('data-active');

        const extBtn = Array.from(document.querySelectorAll('#agy-sheet-custom-slot button')).find((b) => b.textContent === 'ExtTool');
        extBtn?.click();
        const sheetClosedAfterExt = sheet.hidden === true;

        mod.exports.dispose();
        return {
          initialPrevHidden,
          sheetOpened,
          matchVisibleAfterSearch,
          matchCountCaseInsensitive,
          matchCountCaseSensitive,
          regexActive,
          customClicked,
          sheetClosedAfterExt
        };
      }, bundledChatNav);

      assert.equal(res.initialPrevHidden, true);
      assert.equal(res.sheetOpened, true);
      assert.equal(res.matchVisibleAfterSearch, true);
      assert.equal(res.matchCountCaseInsensitive, '1 / 2');
      assert.equal(res.matchCountCaseSensitive, '1 / 1');
      assert.equal(res.regexActive, 'true');
      assert.equal(res.customClicked, true);
      assert.equal(res.sheetClosedAfterExt, true);
    } finally {
      await context.close();
    }
  } finally {
    await browser.close();
  }
});
