'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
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

test('remote desktop QR popover and confirm overlay satisfy Snug geometry & >=32px touch invariants across 4 viewports', async (t) => {
  const pw = loadPlaywright();
  if (!pw) {
    t.skip('Playwright not installed in this environment');
    return;
  }

  const hostCss = fs.readFileSync(HOST_CSS_PATH, 'utf8');
  const bundledRenderer = bundlePluginRendererSource(RENDERER_PATH);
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
  --ag-bg-segmented: rgba(255,255,255,0.06);
  --ag-bg-segmented-active: rgba(255,255,255,0.16);
  --ag-bg-control-hover: rgba(255,255,255,0.13);
  --ag-border-card: rgba(255,255,255,0.12);
  --ag-border-subcard: rgba(255,255,255,0.08);
  --ag-text-primary: #f4f4f5;
  --ag-text-secondary: #d4d4d8;
  --ag-text-muted: #a1a1aa;
  --ag-custom-token-accent: #a78bfa;
  --ag-focus-ring: rgba(228,228,231,0.45);
  --ag-ease-out: cubic-bezier(0.22, 1, 0.36, 1);
}
</style></head>
<body><div id="agy-daddy-host" data-theme="dark"${vp.compact ? ' data-agy-compact-viewport="true"' : ''}${vp.short ? ' data-agy-short-viewport="true"' : ''} style="--ag-safe-bottom: ${vp.safeBottom}px;"></div></body>
</html>`);

        const metrics = await page.evaluate(async ({ rendererSource, hostCssText }) => {
          const hostEl = document.getElementById('agy-daddy-host');
          const shadow = hostEl.attachShadow({ mode: 'open' });

          const hostStyle = document.createElement('style');
          hostStyle.textContent = hostCssText;
          shadow.appendChild(hostStyle);

          const panel = document.createElement('div');
          panel.className = 'ag-panel';
          panel.setAttribute('data-agy-popover', 'agy-daddy.remote:remote-panel');
          panel.style.left = '16px';
          panel.style.top = '40px';
          panel.innerHTML = '<div class="ag-panel-head"><div class="ag-panel-title-wrap"><span class="ag-panel-title">远程访问</span></div><div class="ag-panel-actions"><button type="button" class="ag-icon-btn" id="panel-close" aria-label="关闭">×</button></div></div><div class="ag-panel-body" id="panel-body"></div>';
          shadow.appendChild(panel);

          const bodyEl = shadow.getElementById('panel-body');

          const mod = { exports: {} };
          const fn = new Function('module', 'exports', 'require', rendererSource);
          fn(mod, mod.exports, () => ({}));
          const plugin = mod.exports;

          let renderFn = null;
          const now = Date.now();
          const mockStatus = {
            ok: true,
            running: true,
            primaryChannel: 'cloudflare',
            channels: {
              cloudflare: { enabled: true, running: true, url: 'https://demo-tunnel.trycloudflare.com/#token=secret123', qrSvg: '<svg viewBox="0 0 21 21"><rect width="21" height="21" fill="#000"/></svg>' },
              tailscale: { enabled: true, running: true, url: 'https://100.64.0.1:8443/#token=secret123', qrSvg: '<svg viewBox="0 0 21 21"><rect width="21" height="21" fill="#000"/></svg>' }
            },
            permissionLevel: 'read_write',
            activeSessions: [{ id: 's1', label: 'iPhone 16 Pro · Safari', lastSeenAt: now }],
            pendingConfirmations: [
              { id: 'c1', status: 'pending', action: 'send_message', channel: 'cloudflare', targetSummary: 'Send message to sess-1', code: '123456', expiresAt: now + 60000 }
            ]
          };

          const ctx = {
            settings: { get: () => ({ enabled: true, permissionLevel: 'read_write' }), onChange: () => () => {} },
            styles: {
              inject: (css) => {
                const s = document.createElement('style');
                s.textContent = css;
                shadow.appendChild(s);
                return () => s.remove();
              }
            },
            schedule: { every: () => () => {}, after: () => () => {} },
            events: { subscribe: () => () => {} },
            state: { subscribe: () => () => {} },
            topbar: {
              registerUnit: () => () => {},
              updateUnit: async () => {},
              registerPopover: (def) => {
                renderFn = def.render;
                return { toggle: () => {}, dispose: () => {} };
              }
            },
            bridge: { post: async () => mockStatus }
          };

          await plugin.mount(ctx);
          await renderFn(bodyEl);
          await new Promise((r) => setTimeout(r, 30));

          const panelRect = panel.getBoundingClientRect();
          const overlayEl = shadow.querySelector('.ag-remote-confirm-overlay');
          const overlayRect = overlayEl ? overlayEl.getBoundingClientRect() : null;
          const buttons = Array.from(shadow.querySelectorAll('.ag-remote-channel-btn, .ag-remote-mode-btn, .ag-remote-actions .ag-btn, .ag-remote-revoke-btn, .ag-remote-confirm-btn')).map((b) => ({
            text: b.textContent.trim(),
            height: b.getBoundingClientRect().height,
            right: b.getBoundingClientRect().right
          }));

          plugin.dispose();
          return {
            panelScrollW: panel.scrollWidth,
            panelClientW: panel.clientWidth,
            panelLeft: panelRect.left,
            panelRight: panelRect.right,
            panelTop: panelRect.top,
            panelBottom: panelRect.bottom,
            overlayLeft: overlayRect ? overlayRect.left : 0,
            overlayRight: overlayRect ? overlayRect.right : 0,
            overlayBottom: overlayRect ? overlayRect.bottom : 0,
            buttons
          };
        }, { rendererSource: bundledRenderer, hostCssText: hostCss });

        assert.ok(metrics.panelScrollW <= metrics.panelClientW + 1, `${vp.width}x${vp.height}: panel overflow ${metrics.panelScrollW} > ${metrics.panelClientW}`);
        assert.ok(metrics.panelLeft >= 0 && metrics.panelRight <= vp.width + 1);
        assert.ok(metrics.panelTop >= 0 && metrics.panelBottom <= vp.height - vp.safeBottom + 1);
        if (metrics.overlayRight > 0) {
          assert.ok(metrics.overlayLeft >= 0 && metrics.overlayRight <= vp.width + 1);
          assert.ok(metrics.overlayBottom <= vp.height - vp.safeBottom + 1, `${vp.width}x${vp.height}: confirm overlay bottom ${metrics.overlayBottom} > ${vp.height - vp.safeBottom}`);
        }
        assert.ok(metrics.buttons.length >= 2);
        for (const btn of metrics.buttons) {
          assert.ok(btn.right <= vp.width + 1, `button "${btn.text}" clipped`);
          if (vp.compact || vp.short) {
            assert.ok(btn.height >= 32, `${vp.width}x${vp.height}: button "${btn.text}" height ${btn.height} < 32`);
          }
        }
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
});
