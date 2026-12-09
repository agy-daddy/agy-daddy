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

test('quota popover satisfies Snug geometry & >=32px touch invariants across 4 viewports', async (t) => {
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
  --ag-bg-control: rgba(255,255,255,0.08);
  --ag-bg-control-hover: rgba(255,255,255,0.13);
  --ag-border-card: rgba(255,255,255,0.12);
  --ag-text-primary: #f4f4f5;
  --ag-text-secondary: #d4d4d8;
  --ag-text-muted: #a1a1aa;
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
          panel.setAttribute('data-agy-popover', 'agy-daddy.quota:quota-panel');
          panel.style.left = '16px';
          panel.style.top = '40px';
          panel.innerHTML = '<div class="ag-panel-head"><div class="ag-panel-title-wrap"><span class="ag-panel-title">模型配额</span></div><div class="ag-panel-actions"><button type="button" class="ag-icon-btn" id="panel-close" aria-label="关闭">×</button></div></div><div class="ag-panel-body" id="panel-body"></div>';
          shadow.appendChild(panel);

          const bodyEl = shadow.getElementById('panel-body');

          const mod = { exports: {} };
          const fn = new Function('module', 'exports', 'require', rendererSource);
          fn(mod, mod.exports, () => ({}));
          const plugin = mod.exports;

          let renderFn = null;
          const mockSnap = {
            source: 'local',
            ok: true,
            updatedAt: Date.now(),
            account: { email: 'user@example.com', planName: 'Pro Plan' },
            models: [
              { id: 'gemini-4', label: 'Gemini 4 Hydrogen (Reasoning)', remainingFraction: 0.82, resetTime: '2026-12-10T00:00:00Z' },
              { id: 'claude-4', label: 'Claude Opus 4.6 Thinking', remainingFraction: 0.34, resetTime: '2026-12-10T00:00:00Z' }
            ],
            pools: [
              { key: 'flash', label: 'Flash 配额池', remainingFraction: 0.91, modelsCount: 3 }
            ]
          };

          const ctx = {
            settings: { get: () => ({ sourceMode: 'local', showInTopbar: true }), onChange: () => () => {} },
            styles: {
              inject: (css) => {
                const s = document.createElement('style');
                s.textContent = css;
                shadow.appendChild(s);
                return () => s.remove();
              }
            },
            schedule: { every: () => () => {}, after: () => () => {} },
            services: { provide: () => () => {} },
            state: { set: async () => {}, get: async () => null, subscribe: () => () => {} },
            topbar: {
              setAvailable: () => {},
              registerUnit: () => () => {},
              updateUnit: async () => {},
              registerPopover: (def) => {
                renderFn = def.render;
                return { toggle: () => {}, dispose: () => {} };
              }
            },
            bridge: { post: async () => mockSnap }
          };

          await plugin.mount(ctx);
          await renderFn(bodyEl);
          await new Promise((r) => setTimeout(r, 30));

          const panelRect = panel.getBoundingClientRect();
          const buttons = Array.from(shadow.querySelectorAll('#agy-quota-panel .ag-btn')).map((b) => ({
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
            buttons
          };
        }, { rendererSource: bundledRenderer, hostCssText: hostCss });

        assert.ok(metrics.panelScrollW <= metrics.panelClientW + 1, `${vp.width}x${vp.height}: panel overflow ${metrics.panelScrollW} > ${metrics.panelClientW}`);
        assert.ok(metrics.panelLeft >= 0 && metrics.panelRight <= vp.width + 1);
        assert.ok(metrics.panelTop >= 0 && metrics.panelBottom <= vp.height - vp.safeBottom + 1);
        assert.ok(metrics.buttons.length >= 1);
        for (const btn of metrics.buttons) {
          assert.ok(btn.right <= vp.width + 1, `button ${btn.text} clipped`);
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
