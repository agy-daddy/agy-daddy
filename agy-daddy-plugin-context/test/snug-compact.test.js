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

test('context popover and pulse capsule satisfy Snug geometry & >=32px touch invariants across 4 viewports', async (t) => {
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
  --ag-border-subcard: rgba(255,255,255,0.08);
  --ag-text-primary: #f4f4f5;
  --ag-text-secondary: #d4d4d8;
  --ag-text-muted: #a1a1aa;
  --ag-focus-ring: rgba(228,228,231,0.45);
  --ag-ease-out: cubic-bezier(0.22, 1, 0.36, 1);
}
</style></head>
<body>
  <div class="surface-composer" style="width: 100%; box-sizing: border-box; padding: 8px;"></div>
  <div id="agy-daddy-host" data-theme="dark"${vp.compact ? ' data-agy-compact-viewport="true"' : ''}${vp.short ? ' data-agy-short-viewport="true"' : ''} style="--ag-safe-bottom: ${vp.safeBottom}px;"></div>
</body>
</html>`);

        const metrics = await page.evaluate(async ({ rendererSource, hostCssText }) => {
          const hostEl = document.getElementById('agy-daddy-host');
          const shadow = hostEl.attachShadow({ mode: 'open' });

          const hostStyle = document.createElement('style');
          hostStyle.textContent = hostCssText;
          shadow.appendChild(hostStyle);

          const panel = document.createElement('div');
          panel.className = 'ag-panel';
          panel.setAttribute('data-agy-popover', 'agy-daddy.context:context-panel');
          panel.style.left = '16px';
          panel.style.top = '40px';
          panel.innerHTML = '<div class="ag-panel-head"><div class="ag-panel-title-wrap"><span class="ag-panel-title">上下文窗口</span></div><div class="ag-panel-actions"><button type="button" class="ag-icon-btn" id="panel-close" aria-label="关闭">×</button></div></div><div class="ag-panel-body" id="panel-body"></div>';
          shadow.appendChild(panel);

          const bodyEl = shadow.getElementById('panel-body');

          const mod = { exports: {} };
          const fn = new Function('module', 'exports', 'require', rendererSource);
          fn(mod, mod.exports, () => ({}));
          const plugin = mod.exports;

          let renderFn = null;
          const composerEl = document.querySelector('.surface-composer');

          const snapshot = {
            hasSession: true,
            cascadeId: 'sess-snug-1',
            model: 'Gemini 4 Hydrogen (Very Long Model Name Test)',
            used: 245000,
            budget: 328000,
            percent: 75,
            remainPercent: 25,
            cacheHitRate: 88,
            cachedTokens: 180000,
            inputTokens: 205000,
            outputTokens: 12000,
            sessionUsage: { totalTokens: 420000, outputTokens: 24000, cachedTokens: 320000, callsCount: 6 },
            referenceCost: { hasCost: true, displayText: '$0.42', currency: 'USD' },
            speed: { tps: 62.5, streamingTps: 68.1, ttft: 1.2 },
            attachments: {
              count: 2,
              estimatedTokensHigh: 14000,
              items: [
                { name: '/very/long/nested/workspace/path/components/DashboardHeader.tsx', estimatedTokens: 9000 },
                { name: '/very/long/nested/workspace/path/styles/responsive-layout.css', estimatedTokens: 5000 }
              ]
            },
            groups: [
              { label: '对话历史', val: 120000 },
              { label: '工具输出', val: 85000 },
              { label: '系统提示', val: 40000 }
            ],
            alerts: [{ level: 'warn', message: '接近 240K 缓存断崖，建议适时压缩' }]
          };

          const ctx = {
            settings: { get: () => ({ displayLocation: 'bottom', showContextDisplay: true, showCost: true, showSpeed: true }), onChange: () => () => {} },
            styles: {
              inject: (css, opts) => {
                const s = document.createElement('style');
                s.textContent = css;
                if (opts?.scope === 'document') document.head.appendChild(s);
                else shadow.appendChild(s);
                return () => s.remove();
              }
            },
            anchors: {
              query: (name) => (name === 'composer.root' ? composerEl : null),
              observe: () => () => {}
            },
            schedule: { every: () => () => {}, after: () => () => {} },
            services: { provide: () => () => {} },
            state: { set: async () => {}, get: async () => null, subscribe: () => () => {} },
            hostDom: { getTheme: () => 'dark', getSessionId: () => 'sess-snug-1' },
            topbar: {
              setAvailable: () => {},
              registerUnit: () => () => {},
              updateUnit: async () => {},
              registerPopover: (def) => {
                renderFn = def.render;
                return { toggle: () => {}, dispose: () => {} };
              }
            },
            bridge: { post: async () => snapshot }
          };

          await plugin.mount(ctx);
          await renderFn(bodyEl);
          await new Promise((r) => setTimeout(r, 30));

          const panelRect = panel.getBoundingClientRect();
          const refreshBtn = shadow.querySelector('.ag-ctx-refresh');
          const refreshRect = refreshBtn ? refreshBtn.getBoundingClientRect() : null;
          const capsuleBtn = document.querySelector('#agy-pulse-context-capsule');
          const capsuleWrap = capsuleBtn ? capsuleBtn.parentElement : null;
          const capsuleRect = capsuleBtn ? capsuleBtn.getBoundingClientRect() : null;
          const wrapCs = capsuleWrap ? getComputedStyle(capsuleWrap) : null;
          const capCs = capsuleBtn ? getComputedStyle(capsuleBtn) : null;
          const wrapFlexWrap = wrapCs ? wrapCs.flexWrap : '';
          const capWhiteSpace = capCs ? capCs.whiteSpace : '';

          plugin.dispose();
          return {
            vw: window.innerWidth,
            vh: window.innerHeight,
            panelScrollW: panel.scrollWidth,
            panelClientW: panel.clientWidth,
            panelLeft: panelRect.left,
            panelRight: panelRect.right,
            panelTop: panelRect.top,
            panelBottom: panelRect.bottom,
            refreshHeight: refreshRect ? refreshRect.height : 0,
            capsuleHeight: capsuleRect ? capsuleRect.height : 0,
            capsuleRight: capsuleRect ? capsuleRect.right : 0,
            wrapFlexWrap,
            capWhiteSpace
          };
        }, { rendererSource: bundledRenderer, hostCssText: hostCss });

        assert.ok(metrics.panelScrollW <= metrics.panelClientW + 1, `${vp.width}x${vp.height}: panel overflow ${metrics.panelScrollW} > ${metrics.panelClientW}`);
        assert.ok(metrics.panelLeft >= 0 && metrics.panelRight <= vp.width + 1, `${vp.width}x${vp.height}: panel horizontal bounds [${metrics.panelLeft}, ${metrics.panelRight}]`);
        if (vp.compact) {
          assert.ok(metrics.panelTop >= 0 && metrics.panelBottom <= vp.height + 1, `${vp.width}x${vp.height}: panel bottomSheet ${metrics.panelBottom} exceeds ${vp.height}`);
          assert.ok(metrics.refreshHeight >= 32, `${vp.width}x${vp.height}: refresh button height ${metrics.refreshHeight} < 32`);
          assert.ok(metrics.capsuleHeight >= 26 && metrics.capsuleHeight <= 30, `${vp.width}x${vp.height}: compact pulse capsule height ${metrics.capsuleHeight} should align ~28px`);
          assert.equal(metrics.wrapFlexWrap, 'nowrap');
          assert.equal(metrics.capWhiteSpace, 'nowrap');
        } else {
          assert.ok(metrics.panelTop >= 0 && metrics.panelBottom <= vp.height - vp.safeBottom + 1, `${vp.width}x${vp.height}: panel bottom ${metrics.panelBottom} exceeds ${vp.height - vp.safeBottom}`);
          if (vp.short) {
            assert.ok(metrics.refreshHeight >= 32, `${vp.width}x${vp.height}: refresh button height ${metrics.refreshHeight} < 32`);
            assert.ok(metrics.capsuleHeight >= 32, `${vp.width}x${vp.height}: pulse capsule height ${metrics.capsuleHeight} < 32`);
          }
        }
        assert.ok(metrics.capsuleRight <= vp.width + 1, `${vp.width}x${vp.height}: pulse capsule right ${metrics.capsuleRight} > ${vp.width}`);
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
});
