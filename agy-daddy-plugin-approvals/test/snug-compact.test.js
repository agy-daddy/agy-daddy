'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const { MODAL_STYLES, DRAWER_STYLES, TOAST_STYLES } = require('../src/styles');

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

test('approvals modal, drawer, and toast satisfy Snug geometry, safe-bottom, and touch-target invariants', async (t) => {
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
  --ag-bg-card: #18181b;
  --ag-bg-subcard: rgba(255,255,255,0.06);
  --ag-border-card: rgba(255,255,255,0.14);
  --ag-text-primary: #f4f4f5;
  --ag-text-secondary: #d4d4d8;
}
</style></head>
<body></body></html>`);

        const metrics = await page.evaluate(({ modalCss, drawerCss, toastCss, vpInfo }) => {
          const makeShadow = (id, css, compact, short) => {
            const host = document.createElement('div');
            host.id = id;
            if (compact) host.setAttribute('data-agy-compact-viewport', 'true');
            if (short) host.setAttribute('data-agy-short-viewport', 'true');
            const root = host.attachShadow({ mode: 'open' });
            const style = document.createElement('style');
            style.textContent = css;
            root.appendChild(style);
            document.body.appendChild(host);
            return { host, root };
          };

          // 1. Modal
          const m = makeShadow('m-host', modalCss, vpInfo.compact, vpInfo.short);
          m.root.innerHTML += `
            <div class="agy-a-backdrop">
              <div class="agy-a-dialog">
                <div class="agy-a-modal-head">
                  <span>Approval</span>
                  <button class="agy-a-close-btn" type="button">Close</button>
                </div>
                <div class="agy-a-modal-body">
                  <div class="agy-a-kv-card">
                    <div class="agy-a-kv-label">Command</div>
                    <div class="agy-a-kv-value">git push --force origin feature/very-long-branch-name-that-could-overflow</div>
                  </div>
                </div>
                <div class="agy-a-modal-foot">
                  <button class="agy-a-btn-reject" type="button">Reject</button>
                  <button class="agy-a-btn-approve" data-danger="true" type="button">Approve</button>
                </div>
              </div>
            </div>`;
          const dialog = m.root.querySelector('.agy-a-dialog');
          const rejectBtn = m.root.querySelector('.agy-a-btn-reject');
          const approveBtn = m.root.querySelector('.agy-a-btn-approve');
          let approvedClicked = false;
          approveBtn.addEventListener('click', () => { approvedClicked = true; });
          approveBtn.click();

          const dRect = dialog.getBoundingClientRect();
          const rRect = rejectBtn.getBoundingClientRect();
          const aRect = approveBtn.getBoundingClientRect();

          // 2. Drawer
          const d = makeShadow('d-host', drawerCss, vpInfo.compact, vpInfo.short);
          d.root.innerHTML += `
            <div class="agy-a-drawer-backdrop">
              <div class="agy-a-drawer">
                <div class="agy-a-drawer-head">
                  <h2 class="agy-a-drawer-title">Center</h2>
                  <button class="agy-a-close-btn" type="button">Close</button>
                </div>
                <div class="agy-a-tabs">
                  <button class="agy-a-tab" aria-selected="true" type="button">Pending</button>
                  <button class="agy-a-tab" type="button">History</button>
                </div>
                <div class="agy-a-drawer-body"><div>Item</div></div>
              </div>
            </div>`;
          const drawerRect = d.root.querySelector('.agy-a-drawer').getBoundingClientRect();

          // 3. Toast
          const t = makeShadow('t-host', toastCss, vpInfo.compact, vpInfo.short);
          t.root.innerHTML += `
            <div class="agy-a-toast agy-a-toast-clickable" role="status">
              <div class="agy-a-toast-title">Pending approval</div>
              <div class="agy-a-toast-sub"><span>git push</span><span>Review</span></div>
            </div>`;
          const toastRect = t.root.querySelector('.agy-a-toast').getBoundingClientRect();

          return {
            approvedClicked,
            dialog: { left: dRect.left, right: dRect.right, top: dRect.top, bottom: dRect.bottom },
            reject: { height: rRect.height, right: rRect.right, bottom: rRect.bottom },
            approve: { height: aRect.height, left: aRect.left, bottom: aRect.bottom },
            drawer: { left: drawerRect.left, right: drawerRect.right, top: drawerRect.top, bottom: drawerRect.bottom },
            toast: { left: toastRect.left, right: toastRect.right, bottom: toastRect.bottom, height: toastRect.height }
          };
        }, { modalCss: MODAL_STYLES, drawerCss: DRAWER_STYLES, toastCss: TOAST_STYLES, vpInfo: vp });

        assert.equal(metrics.approvedClicked, true);
        assert.ok(metrics.dialog.left >= 0 && metrics.dialog.right <= vp.width, `Modal width overflow at ${vp.width}x${vp.height}`);
        assert.ok(metrics.dialog.top >= 0 && metrics.dialog.bottom <= vp.height - vp.safeBottom, `Modal bottom ${metrics.dialog.bottom} exceeds safe area at ${vp.width}x${vp.height}`);
        assert.ok(metrics.drawer.left >= 0 && metrics.drawer.right <= vp.width, `Drawer width overflow at ${vp.width}x${vp.height}`);
        assert.ok(metrics.drawer.bottom <= vp.height - vp.safeBottom, `Drawer bottom ${metrics.drawer.bottom} exceeds safe area at ${vp.width}x${vp.height}`);
        assert.ok(metrics.toast.left >= 0 && metrics.toast.right <= vp.width, `Toast width overflow at ${vp.width}x${vp.height}`);

        if (vp.compact || vp.short) {
          assert.ok(metrics.approve.height >= 36, `Approve button height ${metrics.approve.height} < 36`);
          assert.ok(metrics.reject.height >= 36, `Reject button height ${metrics.reject.height} < 36`);
          assert.ok(metrics.toast.bottom <= vp.height - 40, `Toast bottom ${metrics.toast.bottom} did not clear 40px at ${vp.width}x${vp.height}`);
        }
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
});
