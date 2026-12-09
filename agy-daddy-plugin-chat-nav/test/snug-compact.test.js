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
          const toggle = document.querySelector('#agy-chat-outline-toggle');
          const tracks = document.querySelector('#agy-chat-outline-tracks');
          const popover = document.querySelector('#agy-chat-outline-popover');
          const item = document.querySelector('.agy-outline-item');
          const toggleCs = getComputedStyle(toggle);
          const tracksCs = getComputedStyle(tracks);
          const toggleRect = toggle.getBoundingClientRect();

          let popoverRect = null;
          let collapsedAfterClick = false;
          if (vpInfo.compact) {
            toggle.addEventListener('click', () => {
              popover.hidden = false;
              popover.removeAttribute('hidden');
            });
            item.addEventListener('click', () => {
              popover.hidden = true;
              popover.setAttribute('hidden', 'true');
            });
            toggle.click();
            popoverRect = popover.getBoundingClientRect();
            item.click();
            collapsedAfterClick = popover.hidden === true;
          }

          const copyBtn = document.querySelector('.agy-code-copy-btn');
          const copyCs = getComputedStyle(copyBtn);
          const copyRect = copyBtn.getBoundingClientRect();
          const batchRect = document.querySelector('#agy-batch-sessions-panel').getBoundingClientRect();

          return {
            toggleDisplay: toggleCs.display,
            tracksDisplay: tracksCs.display,
            toggleRect: { width: toggleRect.width, height: toggleRect.height, bottom: toggleRect.bottom },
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
          assert.notEqual(metrics.toggleDisplay, 'none');
          assert.equal(metrics.tracksDisplay, 'none');
          assert.ok(metrics.toggleRect.width >= 32 && metrics.toggleRect.height >= 32);
          assert.ok(metrics.toggleRect.bottom <= vp.height - vp.safeBottom, `Outline toggle bottom ${metrics.toggleRect.bottom} exceeds safe area`);
          assert.ok(metrics.popoverRect.left >= 0 && metrics.popoverRect.right <= vp.width, `Outline popover width overflow`);
          assert.ok(metrics.popoverRect.bottom <= vp.height - vp.safeBottom, `Outline popover bottom ${metrics.popoverRect.bottom} exceeds safe area`);
          assert.equal(metrics.collapsedAfterClick, true);
        } else if (!vp.short) {
          assert.equal(metrics.toggleDisplay, 'none');
          assert.notEqual(metrics.tracksDisplay, 'none');
        }

        if (vp.compact || vp.short) {
          assert.ok(metrics.copyHeight >= 32, `Copy button height ${metrics.copyHeight} < 32`);
        }
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
});
