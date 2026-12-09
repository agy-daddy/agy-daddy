'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const { SHADOW_CSS, MODAL_SHADOW_CSS } = require('../src/styles');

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

test('sidebar worktree actions are always visible without hover and modals fit Snug viewports', async (t) => {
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
  --ag-bg-sidebar: #16161a;
  --ag-bg-panel: #18181b;
  --ag-border-panel: rgba(255,255,255,0.14);
  --ag-text-primary: #f4f4f5;
  --ag-text-secondary: #d4d4d8;
}
#sb-host { width: ${Math.min(320, vp.width)}px; height: 100%; display: block; }
</style></head>
<body><div id="sb-host"></div><div id="sb-modal-host"></div></body></html>`);

        const metrics = await page.evaluate(({ sbCss, modalCss, vpInfo }) => {
          const sbHost = document.querySelector('#sb-host');
          if (vpInfo.compact) sbHost.setAttribute('data-agy-compact-viewport', 'true');
          if (vpInfo.short) sbHost.setAttribute('data-agy-short-viewport', 'true');
          const sbRoot = sbHost.attachShadow({ mode: 'open' });
          const sbStyle = document.createElement('style');
          sbStyle.textContent = sbCss;
          sbRoot.appendChild(sbStyle);

          const shell = document.createElement('div');
          shell.className = 'agy-sb-shell';
          shell.innerHTML = `
            <div class="agy-sb-body">
              <div class="agy-sb-row">
                <div class="agy-sb-wt-stack">
                  <div class="agy-sb-wt-title-line">
                    <span class="agy-sb-wt-branch">feature/very-long-worktree-branch-name-for-snug-testing</span>
                  </div>
                  <div class="agy-sb-wt-subpath">/Users/test/workspace/project/worktree-very-long-path</div>
                </div>
                <span class="agy-sb-session-status" data-ring-state="done"></span>
                <span class="agy-sb-row-actions">
                  <button class="agy-sb-icon-btn" type="button">+</button>
                  <button class="agy-sb-icon-btn" type="button">…</button>
                </span>
              </div>
            </div>`;
          sbRoot.appendChild(shell);

          const actions = sbRoot.querySelector('.agy-sb-row-actions');
          const actionsCs = getComputedStyle(actions);
          const iconBtn = sbRoot.querySelector('.agy-sb-icon-btn');
          let iconClicked = false;
          iconBtn.addEventListener('click', () => { iconClicked = true; });
          iconBtn.click();
          const iconRect = iconBtn.getBoundingClientRect();
          const row = sbRoot.querySelector('.agy-sb-row');

          const mHost = document.querySelector('#sb-modal-host');
          if (vpInfo.compact) mHost.setAttribute('data-agy-compact-viewport', 'true');
          if (vpInfo.short) mHost.setAttribute('data-agy-short-viewport', 'true');
          const mRoot = mHost.attachShadow({ mode: 'open' });
          const mStyle = document.createElement('style');
          mStyle.textContent = modalCss;
          mRoot.appendChild(mStyle);
          const backdrop = document.createElement('div');
          backdrop.className = 'agy-sb-modal-backdrop';
          backdrop.innerHTML = `
            <div class="agy-sb-modal-dialog">
              <div class="agy-sb-modal-header">
                <div class="agy-sb-modal-title">New Worktree</div>
                <button class="agy-sb-modal-close" type="button">×</button>
              </div>
              <div class="agy-sb-modal-body">Body</div>
              <div class="agy-sb-modal-footer">
                <button class="agy-sb-modal-btn" type="button">Cancel</button>
                <button class="agy-sb-modal-btn" type="button">Create</button>
              </div>
            </div>`;
          mRoot.appendChild(backdrop);

          const dialogRect = mRoot.querySelector('.agy-sb-modal-dialog').getBoundingClientRect();
          const modalBtnRect = mRoot.querySelector('.agy-sb-modal-btn').getBoundingClientRect();

          return {
            iconClicked,
            actionsOpacity: actionsCs.opacity,
            actionsPointerEvents: actionsCs.pointerEvents,
            iconWidth: iconRect.width,
            iconHeight: iconRect.height,
            rowOverflowX: row.scrollWidth > row.clientWidth + 1,
            dialog: { left: dialogRect.left, right: dialogRect.right, bottom: dialogRect.bottom },
            modalBtnHeight: modalBtnRect.height
          };
        }, { sbCss: SHADOW_CSS, modalCss: MODAL_SHADOW_CSS, vpInfo: vp });

        assert.equal(metrics.iconClicked, true);
        assert.equal(metrics.rowOverflowX, false, `Sidebar row overflowed horizontally at ${vp.width}x${vp.height}`);
        assert.ok(metrics.dialog.left >= 0 && metrics.dialog.right <= vp.width, `Sidebar modal overflow at ${vp.width}x${vp.height}`);
        assert.ok(metrics.dialog.bottom <= vp.height - vp.safeBottom, `Sidebar modal bottom ${metrics.dialog.bottom} exceeds safe area`);

        if (vp.compact || vp.short) {
          assert.equal(metrics.actionsOpacity, '1', `Row actions must be visible without hover at ${vp.width}x${vp.height}`);
          assert.equal(metrics.actionsPointerEvents, 'auto');
          assert.ok(metrics.iconWidth >= 32 && metrics.iconHeight >= 32, `Icon button ${metrics.iconWidth}x${metrics.iconHeight} < 32`);
          assert.ok(metrics.modalBtnHeight >= 36, `Modal button height ${metrics.modalBtnHeight} < 36`);
        }
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
});
