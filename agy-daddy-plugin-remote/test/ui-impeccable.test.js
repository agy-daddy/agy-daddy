'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const { bundlePluginRendererSource } = require('../../agy-daddy-host/src/core/injector');
const renderer = require('../src/renderer');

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

test('remote desktop styles enforce focus-visible, overlay viewport bounds, and reduced-motion', async () => {
  const injected = [];
  const ctx = {
    settings: { get: () => ({}), onChange: () => () => {} },
    styles: {
      inject: (css) => {
        injected.push(css);
        return () => {};
      }
    },
    topbar: {
      registerUnit: () => () => {},
      updateUnit: async () => {},
      registerPopover: () => ({ toggle: () => {}, dispose: () => {} })
    },
    events: { subscribe: () => () => {} },
    state: { subscribe: () => () => {} },
    bridge: { post: async () => ({}) },
    schedule: { every: () => () => {} }
  };

  await renderer.mount(ctx);
  const allCss = injected.join('\n');
  assert.match(allCss, /\.ag-remote-revoke-btn:focus-visible/);
  assert.match(allCss, /\.ag-remote-confirm-btn:focus-visible/);
  assert.match(allCss, /\.ag-remote-confirm-overlay[\s\S]*?max-height:\s*calc\(100vh - 36px\)/);
  assert.match(allCss, /\.ag-remote-confirm-overlay[\s\S]*?overflow-y:\s*auto/);
  assert.match(allCss, /\.ag-remote-confirm-card[\s\S]*?flex-shrink:\s*0/);
  assert.match(allCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.ag-remote-confirm-btn/);
  renderer.dispose();
});

test('remote QR popover and public-write confirm overlay satisfy Playwright geometry invariants across 1280x800 and 1024x680', async (t) => {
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
  --ag-bg-card: ${theme === 'light' ? '#ffffff' : '#18181b'};
  --ag-bg-subcard: ${theme === 'light' ? 'rgba(15,23,42,0.04)' : 'rgba(255,255,255,0.06)'};
  --ag-bg-control-hover: ${theme === 'light' ? 'rgba(15,23,42,0.10)' : 'rgba(255,255,255,0.13)'};
  --ag-border-card: ${theme === 'light' ? 'rgba(15,23,42,0.14)' : 'rgba(255,255,255,0.12)'};
  --ag-text-primary: ${theme === 'light' ? '#18181b' : '#f4f4f5'};
  --ag-text-secondary: ${theme === 'light' ? '#3f3f46' : '#d4d4d8'};
  --ag-text-muted: ${theme === 'light' ? '#71717a' : '#a1a1aa'};
  --ag-custom-token-accent: #a78bfa;
  --ag-focus-ring: ${theme === 'light' ? 'rgba(24,24,27,0.45)' : 'rgba(228,228,231,0.45)'};
  --ag-ease-out: cubic-bezier(0.22, 1, 0.36, 1);
}
</style></head>
<body><div id="agy-daddy-host" data-theme="${theme}"></div></body>
</html>`);

          const result = await page.evaluate(async ({ rendererSource, hostCssText, themeMode }) => {
            const hostEl = document.getElementById('agy-daddy-host');
            hostEl.setAttribute('data-theme', themeMode);
            const shadow = hostEl.attachShadow({ mode: 'open' });

            const hostStyle = document.createElement('style');
            hostStyle.textContent = hostCssText;
            shadow.appendChild(hostStyle);

            const panel = document.createElement('div');
            panel.className = 'ag-panel';
            panel.style.left = '16px';
            panel.style.right = 'auto';
            panel.innerHTML = '<div class="ag-panel-head"><div class="ag-panel-title-wrap"><span class="ag-panel-title">远程访问</span></div><div class="ag-panel-actions"><button type="button" class="ag-icon-btn" id="panel-close" aria-label="关闭">×</button></div></div><div class="ag-panel-body" id="panel-body"></div>';
            shadow.appendChild(panel);

            const bodyEl = shadow.getElementById('panel-body');
            const closeBtn = shadow.getElementById('panel-close');

            const mod = { exports: {} };
            const fn = new Function('module', 'exports', 'require', rendererSource);
            fn(mod, mod.exports, () => ({}));
            const plugin = mod.exports;

            let renderFn = null;
            const now = Date.now();
            const pendingConfirmations = Array.from({ length: 6 }, (_, i) => ({
              id: `cfm-${i + 1}`,
              status: 'pending',
              action: `send_message #${i + 1}`,
              channel: 'cloudflare',
              targetSummary: `远端公网写操作确认请求 #${i + 1}：向会话 demo-session-${i + 1} 发送指令`,
              code: String(100000 + i * 11111),
              expiresAt: now + 120_000
            }));

            const mockStatus = {
              ok: true,
              running: true,
              port: 18900,
              url: 'http://192.168.1.42:18900',
              primaryUrl: 'http://192.168.1.42:18900/?t=demo',
              primaryChannel: 'lan',
              permissionLevel: 'L1',
              allowRemoteWrite: true,
              channels: { loopback: true, lan: true, tailscale: true, cloudflare: true },
              sessions: [
                { id: 'dev-1', device: 'iPhone 16 Pro · Safari', lastSeen: now },
                { id: 'dev-2', device: 'iPad Air · PWA', lastSeen: now - 30_000 }
              ],
              deviceCount: 2,
              pendingConfirmations
            };

            const mockPairing = {
              ok: true,
              primaryChannel: 'lan',
              primaryUrl: 'http://192.168.1.42:18900/?t=demo',
              urls: {
                lan: 'http://192.168.1.42:18900/?t=demo',
                tailscale: 'http://100.64.0.12:18900/?t=demo',
                cloudflare: 'https://demo.trycloudflare.com/?t=demo'
              },
              qrSvg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" fill="#fff"/><rect x="12" y="12" width="32" height="32" fill="#000"/></svg>'
            };

            const ctx = {
              document,
              settings: {
                get: () => ({ allowRemoteWrite: true, permissionLevel: 'L1' }),
                onChange: () => () => {},
                update: async () => {}
              },
              styles: {
                inject: (css, opts) => {
                  const st = document.createElement('style');
                  st.textContent = css;
                  if (opts && opts.scope === 'document') {
                    document.head.appendChild(st);
                  } else {
                    shadow.appendChild(st);
                  }
                  return () => st.remove();
                }
              },
              topbar: {
                registerUnit: () => () => {},
                updateUnit: async () => {},
                registerPopover: (def) => {
                  renderFn = def.render;
                  return { toggle: () => {}, dispose: () => {} };
                }
              },
              events: { subscribe: () => () => {} },
              state: { subscribe: () => () => {} },
              bridge: {
                post: async (endpoint) => {
                  if (endpoint === '/status') return mockStatus;
                  if (endpoint === '/pairing') return mockPairing;
                  return { ok: true };
                }
              },
              schedule: { every: () => () => {} }
            };

            await plugin.mount(ctx);
            renderFn(bodyEl);
            await new Promise((r) => setTimeout(r, 50));

            const vw = window.innerWidth;
            const vh = window.innerHeight;
            const inViewport = (r) => r.width > 0 && r.height > 0 && r.top >= -0.5 && r.left >= -0.5 && r.bottom <= vh + 0.5 && r.right <= vw + 0.5;

            const pRect = panel.getBoundingClientRect();
            const closeRect = closeBtn.getBoundingClientRect();
            const closeHit = shadow.elementFromPoint(closeRect.left + closeRect.width / 2, closeRect.top + closeRect.height / 2);

            const overlay = document.querySelector('.ag-remote-confirm-overlay');
            const cards = Array.from(document.querySelectorAll('.ag-remote-confirm-card'));
            if (!overlay || cards.length !== 6) {
              return { error: `confirm overlay missing or card count mismatch: ${cards.length}` };
            }
            const oRect = overlay.getBoundingClientRect();
            const overlayOverflowY = getComputedStyle(overlay).overflowY;
            const minCardHeight = Math.min(...cards.map((c) => c.getBoundingClientRect().height));

            overlay.scrollTop = overlay.scrollHeight;
            const overlayScrollable = overlay.scrollHeight > overlay.clientHeight && overlay.scrollTop > 0;

            const lastCard = cards[cards.length - 1];
            const lastBtns = Array.from(lastCard.querySelectorAll('.ag-remote-confirm-btn'));
            const lastBtnChecks = lastBtns.map((btn) => {
              const r = btn.getBoundingClientRect();
              const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
              return {
                inViewport: inViewport(r),
                inOverlay: r.top >= oRect.top - 1 && r.bottom <= oRect.bottom + 1 && r.left >= oRect.left - 1 && r.right <= oRect.right + 1,
                clickable: Boolean(hit && (hit === btn || btn.contains(hit)))
              };
            });

            plugin.dispose();

            return {
              docOverflowX: document.documentElement.scrollWidth > vw,
              panelInViewport: inViewport(pRect),
              panelOverflowX: panel.scrollWidth > panel.clientWidth + 1,
              closeClickable: inViewport(closeRect) && Boolean(closeHit && (closeHit === closeBtn || closeBtn.contains(closeHit))),
              overlayInViewport: inViewport(oRect),
              overlayOverflowX: overlay.scrollWidth > overlay.clientWidth + 1,
              overlayOverflowY,
              overlayScrollable,
              minCardHeight,
              lastBtnChecks
            };
          }, { rendererSource: bundledRenderer, hostCssText: hostCss, themeMode: theme });

          const label = `remote ${vp.width}x${vp.height} ${theme}`;
          assert.equal(result.error, undefined, `${label}: ${result.error}`);
          assert.equal(result.docOverflowX, false, `${label}: horizontal overflow`);
          assert.equal(result.panelInViewport, true, `${label}: QR panel out of viewport`);
          assert.equal(result.panelOverflowX, false, `${label}: QR panel horizontal overflow`);
          assert.equal(result.closeClickable, true, `${label}: QR panel close button unreachable`);
          assert.equal(result.overlayInViewport, true, `${label}: confirm overlay clipped outside viewport`);
          assert.equal(result.overlayOverflowX, false, `${label}: confirm overlay horizontal overflow`);
          assert.ok(['auto', 'scroll'].includes(result.overlayOverflowY), `${label}: confirm overlay overflowY=${result.overlayOverflowY}`);
          assert.equal(result.overlayScrollable, true, `${label}: confirm overlay must scroll internally with stacked cards`);
          assert.ok(result.minCardHeight >= 110, `${label}: confirm cards squished by flex shrink (minHeight=${result.minCardHeight})`);
          assert.equal(result.lastBtnChecks.length, 2, `${label}: expected deny/allow buttons on last confirm card`);
          for (const b of result.lastBtnChecks) {
            assert.equal(b.inViewport && b.inOverlay && b.clickable, true, `${label}: confirm action button unreachable after scroll`);
          }
        } finally {
          await context.close();
        }
      }
    }
  } finally {
    await browser.close();
  }
});
