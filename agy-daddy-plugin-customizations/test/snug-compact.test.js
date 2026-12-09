'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const { POPOVER_CSS, SHADOW_CSS } = require('../src/styles');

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

test('customizations popover, single-column grid, and list<->detail flow satisfy Snug invariants', async (t) => {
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
html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #101012; }
:root {
  --ag-safe-bottom: ${vp.safeBottom}px;
  --background: #101012;
  --foreground: #f4f4f5;
  --card: #18181b;
  --card-border: rgba(255,255,255,0.14);
  --muted: rgba(255,255,255,0.06);
  --secondary: rgba(255,255,255,0.1);
  --secondary-foreground: #d4d4d8;
  --muted-foreground: #a1a1aa;
  --border: rgba(255,255,255,0.12);
  --primary: #a78bfa;
  --primary-foreground: #ffffff;
}
</style></head>
<body></body></html>`);

        const metrics = await page.evaluate(({ popCss, pageCss, vpInfo }) => {
          const makeShadow = (id, css) => {
            const host = document.createElement('div');
            host.id = id;
            if (vpInfo.compact) host.setAttribute('data-agy-compact-viewport', 'true');
            if (vpInfo.short) host.setAttribute('data-agy-short-viewport', 'true');
            host.style.width = '100%';
            const root = host.attachShadow({ mode: 'open' });
            const style = document.createElement('style');
            style.textContent = css;
            root.appendChild(style);
            document.body.appendChild(host);
            return { host, root };
          };

          // 1. Popover
          const p = makeShadow('c-pop', popCss);
          p.root.innerHTML += `
            <div class="agy-cc-pop">
              <div class="agy-cc-pop-mini-grid">
                <div class="agy-cc-pop-mini-cell"><span class="agy-cc-pop-mini-label">Global</span><span class="agy-cc-pop-mini-value">12</span></div>
                <div class="agy-cc-pop-mini-cell"><span class="agy-cc-pop-mini-label">Workspace</span><span class="agy-cc-pop-mini-value">4</span></div>
                <div class="agy-cc-pop-mini-cell"><span class="agy-cc-pop-mini-label">MCP</span><span class="agy-cc-pop-mini-value">3</span></div>
              </div>
              <button class="agy-cc-pop-open-btn" type="button">Open</button>
            </div>`;
          const popEl = p.root.querySelector('.agy-cc-pop');
          const popRect = popEl.getBoundingClientRect();
          const popOverflow = popEl.scrollWidth > vpInfo.width + 1;
          p.host.remove();

          // 2. Main page + detail modal flow
          const m = makeShadow('c-page', pageCss);
          m.host.style.height = `${vpInfo.height}px`;
          m.root.innerHTML += `
            <div class="cc-page-shell">
              <div class="cc-page-header">
                <div class="cc-header-inner">
                  <div class="cc-header-left">
                    <div class="cc-title-line"><h1 class="cc-page-title">Customizations</h1></div>
                    <p class="cc-page-subtitle">Manage global & workspace skills, rules, hooks, MCP, plugins, and agents</p>
                  </div>
                  <div class="cc-header-right">
                    <button class="cc-btn cc-btn-primary" type="button">Import</button>
                  </div>
                </div>
              </div>
              <div class="cc-page-scroll">
                <div class="cc-page-inner">
                  <div class="cc-toolbar-row">
                    <div class="cc-search-wrap"><input class="cc-input cc-search-input" type="text" placeholder="Search..." /></div>
                    <div class="cc-segmented">
                      <button class="cc-seg-btn active" type="button">All (3)</button>
                      <button class="cc-seg-btn" type="button">Global (2)</button>
                    </div>
                  </div>
                  <div class="cc-grid">
                    <div class="cc-asset-card">
                      <div class="cc-card-title-row"><span class="cc-card-title">skill-one</span></div>
                      <button class="cc-btn cc-btn-compact" data-role="open-detail" type="button">View</button>
                    </div>
                    <div class="cc-asset-card">
                      <div class="cc-card-title-row"><span class="cc-card-title">skill-two</span></div>
                      <button class="cc-btn cc-btn-compact" type="button">View</button>
                    </div>
                  </div>
                </div>
              </div>
              <div class="cc-modal-backdrop" style="display:none">
                <div class="cc-modal-dialog cc-modal-dialog-wide">
                  <div class="cc-modal-header">
                    <button class="cc-btn cc-btn-compact cc-back-to-list-btn" data-role="back-to-list" type="button">← Back to List</button>
                    <div><h3 class="cc-modal-title">skill-one</h3></div>
                    <button class="cc-icon-btn" type="button">×</button>
                  </div>
                  <div class="cc-modal-body">
                    <div class="cc-form-row">
                      <span class="cc-field-label">Command</span>
                      <input class="cc-input" type="text" value="npx mcp-server" />
                    </div>
                  </div>
                  <div class="cc-modal-footer">
                    <div class="cc-foot-actions">
                      <button class="cc-btn cc-btn-primary" type="button">Save Config</button>
                    </div>
                  </div>
                </div>
              </div>
            </div>`;

          const shell = m.root.querySelector('.cc-page-shell');
          const scroll = m.root.querySelector('.cc-page-scroll');
          const cards = [...m.root.querySelectorAll('.cc-asset-card')];
          const card0Rect = cards[0].getBoundingClientRect();
          const card1Rect = cards[1].getBoundingClientRect();
          const singleColumnCards = card1Rect.top >= card0Rect.bottom - 1;
          const pageOverflow = scroll.scrollWidth > scroll.clientWidth + 1 || shell.scrollWidth > shell.clientWidth + 1;

          // Simulate list -> detail -> back to list
          const openBtn = m.root.querySelector('[data-role="open-detail"]');
          const backdrop = m.root.querySelector('.cc-modal-backdrop');
          const dialog = m.root.querySelector('.cc-modal-dialog');
          const backBtn = m.root.querySelector('[data-role="back-to-list"]');
          openBtn.addEventListener('click', () => { backdrop.style.display = 'flex'; });
          backBtn.addEventListener('click', () => { backdrop.style.display = 'none'; });

          openBtn.click();
          const detailRect = dialog.getBoundingClientRect();
          const backBtnDisplay = getComputedStyle(backBtn).display;
          const backBtnRect = backBtn.getBoundingClientRect();
          backBtn.click();
          const closedAfterBack = getComputedStyle(backdrop).display === 'none';

          m.host.remove();
          return {
            popOverflow,
            popWidth: popRect.width,
            pageOverflow,
            singleColumnCards,
            detailWidth: detailRect.width,
            detailHeight: detailRect.height,
            backBtnDisplay,
            backBtnHeight: backBtnRect.height,
            closedAfterBack
          };
        }, { popCss: POPOVER_CSS, pageCss: SHADOW_CSS, vpInfo: vp });

        assert.equal(metrics.popOverflow, false, `${vp.width}x${vp.height} popover should not overflow`);
        assert.equal(metrics.pageOverflow, false, `${vp.width}x${vp.height} page should not overflow`);
        assert.equal(metrics.closedAfterBack, true, 'clicking Back to List should return to list');

        if (vp.compact) {
          assert.ok(metrics.popWidth <= vp.width, `popover width ${metrics.popWidth} <= ${vp.width}`);
          assert.equal(metrics.singleColumnCards, true, `${vp.width}x${vp.height} cards should stack in single column`);
          assert.ok(metrics.detailWidth >= vp.width - 4, `detail view should be full-width (${metrics.detailWidth} vs ${vp.width})`);
          assert.notEqual(metrics.backBtnDisplay, 'none', 'Back to List button must be visible on compact viewports');
          assert.ok(metrics.backBtnHeight >= 32, `Back to List button height ${metrics.backBtnHeight} >= 32`);
        } else {
          assert.equal(metrics.backBtnDisplay, 'none', 'Back to List button must stay hidden on desktop');
        }
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
});
