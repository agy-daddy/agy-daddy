'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const { CHAT_NAV_STYLES } = require('../src/styles');
const { bundlePluginRendererSource } = require('../../agy-daddy-host/src/core/injector');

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

test('chat-nav UI styles enforce viewport bounds, WCAG AA danger buttons, focus-visible, and reduced-motion', () => {
  assert.doesNotMatch(CHAT_NAV_STYLES, /backdrop-filter\s*:/);
  assert.match(CHAT_NAV_STYLES, /#agy-batch-sessions-panel[\s\S]*?max-height:\s*min\(640px,\s*calc\(100vh - 32px\)\)/);
  assert.match(CHAT_NAV_STYLES, /#agy-batch-delete-confirm-dialog[\s\S]*?max-height:\s*calc\(100vh - 32px\)/);
  assert.match(CHAT_NAV_STYLES, /#agy-revert-confirm-modal[\s\S]*?max-height:\s*calc\(100vh - 32px\)/);
  assert.match(CHAT_NAV_STYLES, /#agy-export-png-popover[\s\S]*?max-height:\s*calc\(100vh - 32px\)/);
  assert.match(CHAT_NAV_STYLES, /#agy-export-format-menu[\s\S]*?max-height:\s*calc\(100vh - 32px\)/);
  assert.match(CHAT_NAV_STYLES, /#agy-batch-delete-confirm\s*\{[\s\S]*?background:\s*#dc2626/);
  assert.match(CHAT_NAV_STYLES, /\.agy-revert-modal-btn-danger\s*\{[\s\S]*?background:\s*#dc2626/);
  assert.match(CHAT_NAV_STYLES, /\.agy-batch-header-actions button:focus-visible/);
  assert.match(CHAT_NAV_STYLES, /\.agy-revert-modal-btn:focus-visible/);
  assert.match(CHAT_NAV_STYLES, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
});

test('chat-nav batch panel, delete confirm, and revert confirm satisfy Playwright geometry invariants across 1280x800 and 1024x680', async (t) => {
  const pw = loadPlaywright();
  if (!pw) {
    if (process.env.AGY_REQUIRE_PLAYWRIGHT === '1') {
      assert.fail('Playwright is required when AGY_REQUIRE_PLAYWRIGHT=1');
    }
    t.skip('Playwright not installed in this environment');
    return;
  }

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
  --ag-bg-popover: ${theme === 'light' ? '#ffffff' : '#18181b'};
  --ag-bg-control: ${theme === 'light' ? 'rgba(15,23,42,0.05)' : 'rgba(255,255,255,0.08)'};
  --ag-bg-control-hover: ${theme === 'light' ? 'rgba(15,23,42,0.12)' : 'rgba(255,255,255,0.14)'};
  --ag-border-panel: ${theme === 'light' ? 'rgba(15,23,42,0.14)' : 'rgba(255,255,255,0.14)'};
  --ag-border-card: ${theme === 'light' ? 'rgba(113,113,122,0.24)' : 'rgba(255,255,255,0.14)'};
  --ag-text-primary: ${theme === 'light' ? '#18181b' : '#f4f4f5'};
  --ag-text-secondary: ${theme === 'light' ? '#3f3f46' : '#a1a1aa'};
  --ag-text-muted: ${theme === 'light' ? '#71717a' : '#8e8e98'};
  --ag-custom-token-accent: #a78bfa;
  --ag-focus-ring: ${theme === 'light' ? 'rgba(24,24,27,0.45)' : 'rgba(228,228,231,0.45)'};
  --ag-ring-danger: #ef4444;
  --ag-ring-warn: #d97706;
  --ag-shadow-panel: 0 18px 46px rgba(0,0,0,0.28);
}
</style></head>
<body><div id="conversation-root"></div></body>
</html>`);

          const result = await page.evaluate(async ({ rendererSource }) => {
            const mod = { exports: {} };
            const fn = new Function('module', 'exports', 'require', rendererSource);
            fn(mod, mod.exports, () => ({}));
            const plugin = mod.exports;

            let navService = null;
            const mockSessions = Array.from({ length: 22 }, (_, i) => ({
              cascadeId: `sess-demo-${String(i + 1).padStart(4, '0')}-abcdef12`,
              title: `示例对话记录 #${i + 1}：排查多视口弹窗几何边界与滚动条可达性`,
              archived: i % 4 === 0,
              updatedAt: Date.now() - i * 60_000
            }));

            const ctx = {
              document,
              hostDom: {
                getSessionId: () => 'sess-demo-0001-abcdef12',
                getConversationRoot: () => document.getElementById('conversation-root')
              },
              anchors: {
                query: () => null,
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
                  showFloatNav: true,
                  enableOutlineRail: false,
                  enableBatchSessions: true,
                  enableCodeBlockEnhancer: false,
                  enableInlineFileEditor: false
                }),
                onChange: () => () => {}
              },
              services: {
                provide: (_name, api) => {
                  navService = api;
                  return () => {};
                },
                register: (_name, api) => {
                  navService = api;
                  return () => {};
                }
              },
              events: { subscribe: () => () => {}, publish: () => {} },
              state: { subscribe: () => () => {} },
              bridge: {
                post: async (endpoint) => {
                  if (endpoint === '/sessions/list') {
                    return { ok: true, sessions: mockSessions };
                  }
                  return { ok: true };
                }
              }
            };

            const vw = window.innerWidth;
            const vh = window.innerHeight;
            const inViewport = (r) => r.width > 0 && r.height > 0 && r.top >= -0.5 && r.left >= -0.5 && r.bottom <= vh + 0.5 && r.right <= vw + 0.5;
            const inContainer = (r, c) => r.top >= c.top - 1 && r.bottom <= c.bottom + 1 && r.left >= c.left - 1 && r.right <= c.right + 1;
            const isClickable = (el) => {
              const r = el.getBoundingClientRect();
              const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
              return Boolean(hit && (hit === el || el.contains(hit)));
            };

            await plugin.mount(ctx);
            if (!navService) return { error: 'chat-nav service not registered' };

            // 1. Batch sessions panel
            navService.setBatchPanelOpen(true);
            await new Promise((r) => setTimeout(r, 40));

            const panel = document.getElementById('agy-batch-sessions-panel');
            const sessionList = document.getElementById('agy-batch-session-list');
            const closeBtn = document.getElementById('agy-batch-close-btn');
            const selectAll = document.getElementById('agy-batch-select-all');
            const deleteBtn = document.getElementById('agy-batch-delete-btn');
            if (!panel || !sessionList || !closeBtn || !selectAll || !deleteBtn) {
              return { error: 'batch panel elements missing' };
            }
            const panelRect = panel.getBoundingClientRect();
            const listStyle = getComputedStyle(sessionList);
            sessionList.scrollTop = sessionList.scrollHeight;
            const batchPanelCheck = {
              inViewport: inViewport(panelRect),
              overflowX: panel.scrollWidth > panel.clientWidth + 1,
              listOverflowY: listStyle.overflowY,
              listScrollable: sessionList.scrollHeight > sessionList.clientHeight && sessionList.scrollTop > 0,
              closeClickable: inViewport(closeBtn.getBoundingClientRect()) && inContainer(closeBtn.getBoundingClientRect(), panelRect) && isClickable(closeBtn),
              deleteClickable: inViewport(deleteBtn.getBoundingClientRect()) && inContainer(deleteBtn.getBoundingClientRect(), panelRect) && isClickable(deleteBtn)
            };

            // 2. Batch delete confirm dialog (select all 22 sessions -> open confirm)
            selectAll.click();
            deleteBtn.click();

            const delDlg = document.getElementById('agy-batch-delete-confirm-dialog');
            const delList = delDlg?.querySelector('.agy-batch-confirm-list');
            const delCancel = document.getElementById('agy-batch-delete-cancel');
            const delConfirm = document.getElementById('agy-batch-delete-confirm');
            if (!delDlg || !delList || !delCancel || !delConfirm) {
              return { error: 'batch delete confirm dialog missing' };
            }
            const delRect = delDlg.getBoundingClientRect();
            const delListStyle = getComputedStyle(delList);
            delList.scrollTop = delList.scrollHeight;
            const deleteConfirmCheck = {
              inViewport: inViewport(delRect),
              overflowX: delDlg.scrollWidth > delDlg.clientWidth + 1,
              listOverflowY: delListStyle.overflowY,
              listScrollable: delList.scrollHeight > delList.clientHeight && delList.scrollTop > 0,
              cancelClickable: inViewport(delCancel.getBoundingClientRect()) && inContainer(delCancel.getBoundingClientRect(), delRect) && isClickable(delCancel),
              confirmClickable: inViewport(delConfirm.getBoundingClientRect()) && inContainer(delConfirm.getBoundingClientRect(), delRect) && isClickable(delConfirm)
            };
            delCancel.click();
            const delClosed = !document.getElementById('agy-batch-delete-confirm-dialog');
            navService.setBatchPanelOpen(false);

            // 3. Revert confirm modal
            navService.requestRevertTurn(1);
            const revertModal = document.getElementById('agy-revert-confirm-modal');
            const revertCancel = document.getElementById('agy-revert-cancel-btn');
            const revertConfirm = document.getElementById('agy-revert-confirm-btn');
            const revertErr = document.getElementById('agy-revert-error');
            if (!revertModal || !revertCancel || !revertConfirm) {
              return { error: 'revert confirm modal missing' };
            }
            if (revertErr) {
              revertErr.hidden = false;
              revertErr.removeAttribute('hidden');
              revertErr.textContent = '模拟错误提示：工作区存在未提交改动，请确认后再回滚。';
            }
            const revRect = revertModal.getBoundingClientRect();
            const revertCheck = {
              inViewport: inViewport(revRect),
              overflowX: revertModal.scrollWidth > revertModal.clientWidth + 1,
              cancelClickable: inViewport(revertCancel.getBoundingClientRect()) && inContainer(revertCancel.getBoundingClientRect(), revRect) && isClickable(revertCancel),
              confirmClickable: inViewport(revertConfirm.getBoundingClientRect()) && inContainer(revertConfirm.getBoundingClientRect(), revRect) && isClickable(revertConfirm)
            };
            revertCancel.click();
            const revertClosed = !document.getElementById('agy-revert-confirm-modal');

            const docOverflowX = document.documentElement.scrollWidth > vw;
            plugin.dispose();

            return {
              docOverflowX,
              batchPanelCheck,
              deleteConfirmCheck,
              delClosed,
              revertCheck,
              revertClosed
            };
          }, { rendererSource: bundledRenderer });

          const label = `chat-nav ${vp.width}x${vp.height} ${theme}`;
          assert.equal(result.error, undefined, `${label}: ${result.error}`);
          assert.equal(result.docOverflowX, false, `${label}: horizontal overflow`);

          assert.equal(result.batchPanelCheck.inViewport, true, `${label}: batch panel out of viewport`);
          assert.equal(result.batchPanelCheck.overflowX, false, `${label}: batch panel overflowX`);
          assert.ok(['auto', 'scroll'].includes(result.batchPanelCheck.listOverflowY), `${label}: batch list overflowY`);
          assert.equal(result.batchPanelCheck.listScrollable, true, `${label}: batch list must scroll internally`);
          assert.equal(result.batchPanelCheck.closeClickable, true, `${label}: batch close button unreachable`);
          assert.equal(result.batchPanelCheck.deleteClickable, true, `${label}: batch delete button unreachable`);

          assert.equal(result.deleteConfirmCheck.inViewport, true, `${label}: delete confirm dialog out of viewport`);
          assert.equal(result.deleteConfirmCheck.overflowX, false, `${label}: delete confirm overflowX`);
          assert.ok(['auto', 'scroll'].includes(result.deleteConfirmCheck.listOverflowY), `${label}: delete list overflowY`);
          assert.equal(result.deleteConfirmCheck.listScrollable, true, `${label}: delete preview list must scroll internally`);
          assert.equal(result.deleteConfirmCheck.cancelClickable, true, `${label}: delete cancel unreachable`);
          assert.equal(result.deleteConfirmCheck.confirmClickable, true, `${label}: delete confirm unreachable`);
          assert.equal(result.delClosed, true, `${label}: delete cancel did not close dialog`);

          assert.equal(result.revertCheck.inViewport, true, `${label}: revert modal out of viewport`);
          assert.equal(result.revertCheck.overflowX, false, `${label}: revert modal overflowX`);
          assert.equal(result.revertCheck.cancelClickable, true, `${label}: revert cancel unreachable`);
          assert.equal(result.revertCheck.confirmClickable, true, `${label}: revert confirm unreachable`);
          assert.equal(result.revertClosed, true, `${label}: revert cancel did not close modal`);
        } finally {
          await context.close();
        }
      }
    }
  } finally {
    await browser.close();
  }
});
