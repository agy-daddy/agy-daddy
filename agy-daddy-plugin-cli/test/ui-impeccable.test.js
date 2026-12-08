'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createMockDocument } = require('../../agy-daddy-host/sdk/mock-harness');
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

test('cli popover injects layout styles, focus-visible, reduced-motion, and renders structured cards', async () => {
  const doc = createMockDocument([]);
  const bodyEl = doc.createElement('div');
  let injectedCss = '';
  let disposedCss = false;
  let renderFn = null;

  const ctx = {
    settings: {
      get: () => ({
        terminalApp: 'auto',
        cliLabel: 'CLI',
        cliPermissionMode: 'default',
        quickCommands: [{ id: 'q1', name: 'Status', command: 'git status', pinToTopbar: false }]
      }),
      onChange: () => () => {}
    },
    styles: {
      inject: (css) => {
        injectedCss = css;
        return () => { disposedCss = true; };
      }
    },
    state: { subscribe: () => () => {} },
    topbar: {
      registerUnit: () => () => {},
      updateUnit: async () => {},
      registerPopover: (def) => {
        renderFn = def.render;
        return { toggle: () => {}, dispose: () => {} };
      }
    },
    bridge: { post: async () => ({ ok: true, cwd: '/tmp/demo' }) }
  };

  await renderer.mount(ctx);
  assert.match(injectedCss, /\.ag-cli-popover/);
  assert.match(injectedCss, /\.ag-cli-launch-btn:focus-visible/);
  assert.match(injectedCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);

  renderFn(bodyEl);
  assert.ok(bodyEl.querySelector('.ag-cli-popover'));
  assert.ok(bodyEl.querySelector('.ag-cli-card'));
  assert.ok(bodyEl.querySelector('.ag-cli-cwd'));
  assert.ok(bodyEl.querySelector('.ag-cli-launch-btn'));
  assert.ok(bodyEl.querySelector('.ag-cli-cmd-btn'));

  renderer.dispose();
  assert.equal(disposedCss, true);
});

test('cli launcher popover satisfies real-browser Playwright geometry invariants across 1280x800 and 1024x680', async (t) => {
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
            panel.innerHTML = '<div class="ag-panel-head"><div class="ag-panel-title-wrap"><span class="ag-panel-title">终端启动器</span></div><div class="ag-panel-actions"><button type="button" class="ag-icon-btn" id="panel-close" aria-label="关闭">×</button></div></div><div class="ag-panel-body" id="panel-body"></div>';
            shadow.appendChild(panel);

            const bodyEl = shadow.getElementById('panel-body');
            const closeBtn = shadow.getElementById('panel-close');

            const mod = { exports: {} };
            const fn = new Function('module', 'exports', 'require', rendererSource);
            fn(mod, mod.exports, () => ({}));
            const plugin = mod.exports;

            let renderFn = null;
            const quickCommands = Array.from({ length: 16 }, (_, i) => ({
              id: `cmd-${i + 1}`,
              name: `快捷终端任务 #${i + 1}：运行端到端验证与日志诊断脚本`,
              command: `npm run verify:target -- package-${i + 1}`,
              pinToTopbar: false
            }));

            const ctx = {
              settings: {
                get: () => ({
                  terminalApp: 'auto',
                  cliLabel: 'CLI',
                  cliPermissionMode: 'default',
                  quickCommands
                }),
                onChange: () => () => {}
              },
              styles: {
                inject: (css) => {
                  const st = document.createElement('style');
                  st.textContent = css;
                  shadow.appendChild(st);
                  return () => st.remove();
                }
              },
              state: { subscribe: () => () => {} },
              topbar: {
                registerUnit: () => () => {},
                updateUnit: async () => {},
                registerPopover: (def) => {
                  renderFn = def.render;
                  return { toggle: () => {}, dispose: () => {} };
                }
              },
              bridge: {
                post: async () => ({
                  ok: true,
                  cwd: '/Volumes/external/workspace/very-long-monorepo-directory-name/packages/agy-daddy-plugin-cli'
                })
              }
            };

            await plugin.mount(ctx);
            renderFn(bodyEl);
            await new Promise((r) => setTimeout(r, 30));

            const vw = window.innerWidth;
            const vh = window.innerHeight;
            const pRect = panel.getBoundingClientRect();
            const bStyle = getComputedStyle(bodyEl);
            const launchBtn = bodyEl.querySelector('.ag-cli-launch-btn');
            const cwdEl = bodyEl.querySelector('.ag-cli-cwd');
            const cmdBtns = Array.from(bodyEl.querySelectorAll('.ag-cli-cmd-btn'));

            const checkInPanel = (el) => {
              const r = el.getBoundingClientRect();
              const hit = shadow.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
              return {
                inViewport: r.width > 0 && r.height > 0 && r.top >= -0.5 && r.left >= -0.5 && r.bottom <= vh + 0.5 && r.right <= vw + 0.5,
                inPanel: r.top >= pRect.top - 1 && r.bottom <= pRect.bottom + 1 && r.left >= pRect.left - 1 && r.right <= pRect.right + 1,
                clickable: Boolean(hit && (hit === el || el.contains(hit)))
              };
            };

            const closeCheck = checkInPanel(closeBtn);
            const launchCheck = checkInPanel(launchBtn);
            const cwdRect = cwdEl.getBoundingClientRect();
            const cwdWithinPanel = cwdRect.right <= pRect.right + 1 && cwdRect.height < 40;

            bodyEl.scrollTop = bodyEl.scrollHeight;
            const bodyScrollable = bodyEl.scrollHeight > bodyEl.clientHeight && bodyEl.scrollTop > 0;
            const lastCmdCheck = checkInPanel(cmdBtns[cmdBtns.length - 1]);

            plugin.dispose();

            return {
              docOverflowX: document.documentElement.scrollWidth > vw,
              panelInViewport: pRect.width > 0 && pRect.height > 0 && pRect.top >= -0.5 && pRect.left >= -0.5 && pRect.bottom <= vh + 0.5 && pRect.right <= vw + 0.5,
              panelOverflowX: panel.scrollWidth > panel.clientWidth + 1,
              bodyOverflowY: bStyle.overflowY,
              bodyScrollable,
              closeCheck,
              launchCheck,
              cwdWithinPanel,
              lastCmdCheck
            };
          }, { rendererSource: bundledRenderer, hostCssText: hostCss, themeMode: theme });

          const label = `cli popover ${vp.width}x${vp.height} ${theme}`;
          assert.equal(result.docOverflowX, false, `${label}: horizontal overflow`);
          assert.equal(result.panelInViewport, true, `${label}: panel clipped outside viewport`);
          assert.equal(result.panelOverflowX, false, `${label}: panel horizontal overflow`);
          assert.ok(['auto', 'scroll'].includes(result.bodyOverflowY), `${label}: body overflowY=${result.bodyOverflowY}`);
          assert.equal(result.bodyScrollable, true, `${label}: panel body must scroll internally when many commands exist`);
          assert.equal(result.closeCheck.inViewport && result.closeCheck.inPanel && result.closeCheck.clickable, true, `${label}: close button unreachable`);
          assert.equal(result.launchCheck.inViewport && result.launchCheck.inPanel && result.launchCheck.clickable, true, `${label}: launch button unreachable`);
          assert.equal(result.cwdWithinPanel, true, `${label}: cwd pill overflowed panel width or wrapped`);
          assert.equal(result.lastCmdCheck.inViewport && result.lastCmdCheck.inPanel && result.lastCmdCheck.clickable, true, `${label}: scrolled last quick-command button unreachable`);
        } finally {
          await context.close();
        }
      }
    }
  } finally {
    await browser.close();
  }
});
