'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const { bundlePluginRendererSource } = require('../../agy-daddy-host/src/core/injector');

const RENDERER_PATH = path.resolve(__dirname, '../src/renderer.js');
const PLUGIN_DIR = path.resolve(__dirname, '..');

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

test('code block runner inline drawer satisfies Playwright geometry & 4-state invariants across light/dark and 1280x800/1024x680', async (t) => {
  const pw = loadPlaywright();
  if (!pw) {
    if (process.env.AGY_REQUIRE_PLAYWRIGHT === '1') {
      assert.fail('Playwright not found in node_modules');
    }
    t.skip('Playwright not installed in current Node environment');
    return;
  }

  const shotDir = process.env.AGY_SAVE_DRAWER_SHOT_DIR ? path.resolve(process.env.AGY_SAVE_DRAWER_SHOT_DIR) : '';
  if (shotDir) fs.mkdirSync(shotDir, { recursive: true });

  const bundledSource = bundlePluginRendererSource(RENDERER_PATH, PLUGIN_DIR);
  const browser = await pw.chromium.launch({ headless: true });

  try {
    const themes = ['light', 'dark'];
    const viewports = [
      { name: '1280x800', width: 1280, height: 800 },
      { name: '1024x680', width: 1024, height: 680 }
    ];

    for (const theme of themes) {
      for (const vp of viewports) {
        const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
        const page = await context.newPage();
        const pageErrors = [];
        page.on('pageerror', (err) => pageErrors.push(err?.message || String(err)));

        const bg = theme === 'dark' ? '#101216' : '#f8fafc';
        const fg = theme === 'dark' ? '#e5e7eb' : '#111827';
        const cardBg = theme === 'dark' ? '#181b22' : '#ffffff';
        const borderCol = theme === 'dark' ? 'rgba(255,255,255,0.14)' : 'rgba(15,23,42,0.14)';

        await page.setContent(`<!doctype html>
<html data-theme="${theme}">
<head>
  <meta charset="utf-8" />
  <style>
    :root {
      --ag-bg-panel: ${bg};
      --ag-bg-card: ${cardBg};
      --ag-bg-subcard: ${theme === 'dark' ? 'rgba(255,255,255,0.05)' : 'rgba(15,23,42,0.04)'};
      --ag-border-subcard: ${borderCol};
      --ag-text-primary: ${fg};
      --ag-text-secondary: ${theme === 'dark' ? '#9ca3af' : '#4b5563'};
      --ag-accent-bg: rgba(37, 99, 235, 0.16);
      --ag-accent-border: rgba(37, 99, 235, 0.42);
      --ag-focus-ring: rgba(59, 130, 246, 0.7);
    }
    body { margin: 0; padding: 20px; background: var(--ag-bg-panel); color: var(--ag-text-primary); font-family: -apple-system, BlinkMacSystemFont, sans-serif; }
    [data-testid="autoscroll-viewport"] { max-width: 820px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
    .code-wrap { border: 1px solid var(--ag-border-subcard); border-radius: 8px; overflow: hidden; background: var(--ag-bg-card); padding: 8px 10px; }
    .native-hdr { display: flex; align-items: center; gap: 8px; padding-bottom: 6px; border-bottom: 1px solid var(--ag-border-subcard); margin-bottom: 8px; font-size: 12px; }
    pre.code { margin: 0; font-family: ui-monospace, Menlo, monospace; font-size: 12px; overflow-x: auto; }
  </style>
</head>
<body>
  <div data-testid="autoscroll-viewport">
    <div data-testid="agent-response" class="code-wrap" id="blk-running">
      <div class="native-hdr"><span>bash</span></div>
      <pre class="code"><code class="language-bash">npm run dev --watch</code></pre>
    </div>
    <div data-testid="agent-response" class="code-wrap" id="blk-success">
      <div class="native-hdr"><span>zsh</span></div>
      <pre class="code"><code class="language-zsh">echo "build ok" &amp;&amp; git status -s</code></pre>
    </div>
    <div data-testid="agent-response" class="code-wrap" id="blk-failed">
      <div class="native-hdr"><span>sh</span></div>
      <pre class="code"><code class="language-sh">cat missing-file.txt</code></pre>
    </div>
    <div data-testid="agent-response" class="code-wrap" id="blk-confirm">
      <div class="native-hdr"><span>bash</span></div>
      <pre class="code"><code class="language-bash">rm -rf /tmp/nonexistent-root-check &amp;&amp; rm -rf /</code></pre>
    </div>
  </div>
</body>
</html>`);

        await page.evaluate((src) => {
          const mod = { exports: {} };
          const fn = new Function('module', 'exports', src);
          fn(mod, mod.exports);
          const plugin = mod.exports;

          const mockCtx = {
            settings: {
              get: () => ({
                enableCodeBlockRunner: true,
                codeBlockDefaultMode: 'inline',
                codeBlockMaxOutputBytes: 262144,
                codeBlockTimeoutSec: 120
              }),
              onChange: () => () => {}
            },
            styles: {
              inject: (css) => {
                const st = document.createElement('style');
                st.textContent = css;
                document.head.appendChild(st);
                return () => st.remove();
              }
            },
            state: { subscribe: () => () => {} },
            events: { on: () => () => {} },
            topbar: {
              registerUnit: () => () => {},
              updateUnit: async () => {},
              registerPopover: () => ({ toggle: () => {}, dispose: () => {} })
            },
            bridge: {
              post: async (route, body) => {
                if (route === '/run-inline') {
                  if (body.command.includes('rm -rf /')) {
                    return { ok: false, requiresConfirmation: true, classification: { level: 'dangerous', reason: '检测到高危递归删除命令' } };
                  }
                  if (body.command.includes('npm run dev')) {
                    return { ok: true, runId: 'run-streaming', cwd: '/workspace/agy-daddy', status: 'running', startedAt: Date.now() - 1200 };
                  }
                  if (body.command.includes('missing-file')) {
                    return { ok: true, runId: 'run-failed', cwd: '/workspace/agy-daddy', status: 'running', startedAt: Date.now() - 400 };
                  }
                  return { ok: true, runId: 'run-ok', cwd: '/workspace/agy-daddy', status: 'running', startedAt: Date.now() - 320 };
                }
                if (route === '/run-status') {
                  if (body.runId === 'run-streaming') {
                    return {
                      ok: true,
                      runId: 'run-streaming',
                      status: 'running',
                      chunks: [{ seq: 1, stream: 'stdout', text: '> dev server listening on http://127.0.0.1:3000\nWatching for file changes...\n' }]
                    };
                  }
                  if (body.runId === 'run-failed') {
                    return {
                      ok: true,
                      runId: 'run-failed',
                      status: 'failed',
                      exitCode: 1,
                      endedAt: Date.now(),
                      chunks: [{ seq: 1, stream: 'stderr', text: 'cat: missing-file.txt: No such file or directory\n' }]
                    };
                  }
                  return {
                    ok: true,
                    runId: 'run-ok',
                    status: 'completed',
                    exitCode: 0,
                    endedAt: Date.now(),
                    chunks: [{ seq: 1, stream: 'stdout', text: 'build ok\n M agy-daddy-plugin-cli/src/node.js\n' }]
                  };
                }
                return { ok: true };
              }
            }
          };

          window.__cliPlugin = plugin;
          return plugin.mount(mockCtx);
        }, bundledSource);

        // Trigger all 4 states
        await page.click('#blk-running [data-agy-cli-run="true"]');
        await page.click('#blk-success [data-agy-cli-run="true"]');
        await page.click('#blk-failed [data-agy-cli-run="true"]');
        await page.click('#blk-confirm [data-agy-cli-run="true"]');

        await page.waitForFunction(() => {
          return document.querySelectorAll('[data-agy-cli-drawer="true"]:not([hidden])').length === 4;
        });
        await page.waitForTimeout(350);

        const metrics = await page.evaluate(() => {
          const docOverflow = document.documentElement.scrollWidth > document.documentElement.clientWidth + 1;
          const drawers = Array.from(document.querySelectorAll('[data-agy-cli-drawer="true"]'));
          const statuses = drawers.map((d) => d.querySelector('.ag-cli-cb-status')?.getAttribute('data-status'));
          const allNonZero = drawers.every((d) => {
            const r = d.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
          });
          const runningStopVisible = getComputedStyle(document.querySelector('#blk-running [data-agy-cli-stop="true"]')).display !== 'none';
          const runningRerunHidden = getComputedStyle(document.querySelector('#blk-running [data-agy-cli-rerun="true"]')).display === 'none';
          const successStopHidden = getComputedStyle(document.querySelector('#blk-success [data-agy-cli-stop="true"]')).display === 'none';
          const successRerunVisible = getComputedStyle(document.querySelector('#blk-success [data-agy-cli-rerun="true"]')).display !== 'none';
          return { docOverflow, statuses, allNonZero, runningStopVisible, runningRerunHidden, successStopHidden, successRerunVisible };
        });

        assert.equal(pageErrors.length, 0, `pageErrors in ${theme}/${vp.name}: ${pageErrors.join('; ')}`);
        assert.equal(metrics.docOverflow, false, `horizontal overflow in ${theme}/${vp.name}`);
        assert.equal(metrics.allNonZero, true);
        assert.equal(metrics.runningStopVisible, true);
        assert.equal(metrics.runningRerunHidden, true);
        assert.equal(metrics.successStopHidden, true);
        assert.equal(metrics.successRerunVisible, true);
        assert.deepEqual(metrics.statuses, ['running', 'completed', 'failed', 'confirm']);

        if (shotDir) {
          await page.screenshot({
            path: path.join(shotDir, `code-block-drawer-${theme}-${vp.name}.png`),
            fullPage: true
          });
        }

        await page.evaluate(() => window.__cliPlugin?.dispose?.());
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
});
