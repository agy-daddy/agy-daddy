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

        if (vp.compact || vp.short) {
          assert.ok(metrics.composer.bottom <= vp.height - vp.safeBottom, `Composer bottom ${metrics.composer.bottom} did not clear safeBottom ${vp.safeBottom}`);
          assert.ok(metrics.qBtn.height >= 32, `Quick button height ${metrics.qBtn.height} < 32`);
          assert.ok(metrics.extItem.height >= 36, `Ext agent item height ${metrics.extItem.height} < 36`);
          assert.ok(metrics.guardBtn.height >= 36, `Guard button height ${metrics.guardBtn.height} < 36`);
        }
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
});
