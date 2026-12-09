'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const { VIEWER_HEADER_STYLES, VIEWER_STAGE_STYLES, VIEWER_DRAWER_STYLES } = require('../src/styles');
const { bundlePluginRendererSource } = require('../../agy-daddy-host/src/core/injector');

const RENDERER_PATH = path.resolve(__dirname, '../src/renderer.js');
const REVIEW_PANEL_PATH = path.resolve(__dirname, '../src/ui/git-review-panel.js');
const DOM_HELPERS_PATH = path.resolve(__dirname, '../src/ui/dom-helpers.js');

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

test('viewer UI styles & components enforce focus-visible, reduced-motion, overscroll containment, semantic tokens, and ARIA', () => {
  assert.match(VIEWER_HEADER_STYLES, /\.agy-v-pill-btn:focus-visible/);
  assert.match(VIEWER_HEADER_STYLES, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(VIEWER_HEADER_STYLES, /--ag-text-success/);
  assert.match(VIEWER_HEADER_STYLES, /--ag-text-danger/);

  assert.match(VIEWER_STAGE_STYLES, /\.agy-v-btn:focus-visible/);
  assert.match(VIEWER_STAGE_STYLES, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(VIEWER_STAGE_STYLES, /overscroll-behavior:\s*contain/);
  assert.match(VIEWER_STAGE_STYLES, /font-variant-numeric:\s*tabular-nums/);
  assert.match(VIEWER_STAGE_STYLES, /minmax\(0,\s*1fr\)/);
  assert.match(VIEWER_DRAWER_STYLES, /color-scheme:\s*light dark/);

  const reviewSrc = fs.readFileSync(REVIEW_PANEL_PATH, 'utf8');
  assert.doesNotMatch(reviewSrc, /59,\s*130,\s*246|#3b82f6/i);
  assert.match(reviewSrc, /--ag-effective-accent/);
  assert.match(reviewSrc, /role:\s*'tablist'/);
  assert.match(reviewSrc, /role:\s*'tab'/);

  const domHelpersSrc = fs.readFileSync(DOM_HELPERS_PATH, 'utf8');
  assert.match(domHelpersSrc, /role:\s*danger\s*\?\s*'alert'\s*:\s*'status'/);
});

test('viewer multi-format views satisfy real-browser Playwright geometry, aspect-ratio, and theme invariants across 1280x800 and 1024x680', async (t) => {
  const pw = loadPlaywright();
  if (!pw) {
    if (process.env.AGY_REQUIRE_PLAYWRIGHT === '1') {
      assert.fail('Playwright is required when AGY_REQUIRE_PLAYWRIGHT=1');
    }
    t.skip('Playwright not installed in this environment');
    return;
  }

  const bundledCode = bundlePluginRendererSource(RENDERER_PATH);
  const sampleSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200" width="320" height="200">
    <rect x="8" y="8" width="304" height="184" rx="12" fill="#1e1b4b" stroke="#a78bfa" stroke-width="2"/>
  </svg>`;

  const browser = await pw.chromium.launch({ headless: true });
  try {
    const viewports = [
      { width: 1280, height: 800 },
      { width: 1024, height: 680 }
    ];
    const themes = ['light', 'dark'];
    const views = ['svg', 'csv', 'diff', 'error'];

    for (const vp of viewports) {
      for (const theme of themes) {
        for (const view of views) {
          const context = await browser.newContext({ viewport: vp });
          const page = await context.newPage();
          try {
            await page.setContent(`<!doctype html>
<html lang="zh-CN" data-agy-theme="${theme}">
<head><meta charset="utf-8"><style>
:root {
  --ag-bg-panel: ${theme === 'light' ? '#ffffff' : '#101012'};
  --ag-bg-card: ${theme === 'light' ? '#f8fafc' : '#18181b'};
  --ag-bg-subcard: ${theme === 'light' ? 'rgba(15,23,42,0.05)' : 'rgba(161,161,170,0.09)'};
  --ag-bg-input: ${theme === 'light' ? '#ffffff' : 'rgba(255,255,255,0.06)'};
  --ag-text-primary: ${theme === 'light' ? '#0f172a' : '#f4f4f5'};
  --ag-text-secondary: ${theme === 'light' ? '#475569' : '#a1a1aa'};
  --ag-text-muted: ${theme === 'light' ? '#64748b' : '#8e8e98'};
  --ag-border-card: ${theme === 'light' ? 'rgba(15,23,42,0.14)' : 'rgba(161,161,170,0.22)'};
  --ag-effective-accent: ${theme === 'light' ? '#7c3aed' : '#a78bfa'};
  --ag-accent-bg: ${theme === 'light' ? 'rgba(124,58,237,0.10)' : 'rgba(167,139,250,0.16)'};
  --ag-text-success: ${theme === 'light' ? '#15803d' : '#4ade80'};
  --ag-text-danger: ${theme === 'light' ? '#dc2626' : '#f87171'};
  --ag-ring-warn: ${theme === 'light' ? '#d97706' : '#f59e0b'};
  --ag-ring-danger: ${theme === 'light' ? '#dc2626' : '#ef4444'};
}
html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; }
.shell { display: flex; flex-direction: column; width: 100%; height: 100%; }
.file-header { display: flex; align-items: center; gap: 8px; padding: 8px 14px; }
.file-title { flex: 1 1 auto; }
.file-body { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; }
</style></head>
<body>
  <div class="shell">
    <div id="fv-header" class="file-header" data-file-path="/workspace/demo/sample.${view === 'diff' ? 'ts' : (view === 'error' ? 'svg' : view)}">
      <span class="file-title">sample.${view === 'diff' ? 'ts' : (view === 'error' ? 'svg' : view)}</span>
    </div>
    <div id="fv-body" class="file-body"></div>
  </div>
</body>
</html>`);

            const metrics = await page.evaluate(async ({ code, viewKind, svgStr, vpHeight, vpWidth }) => {
              const headerEl = document.getElementById('fv-header');
              window.fetch = async (url) => {
                const u = String(url);
                if (u.includes('/v1/svg/')) {
                  return new Response(JSON.stringify({
                    ok: true, naturalWidth: 320, naturalHeight: 200, viewBox: '0 0 320 200', content: svgStr
                  }), { status: 200, headers: { 'content-type': 'application/json' } });
                }
                if (u.includes('/v1/csv/') && u.includes('/meta')) {
                  return new Response(JSON.stringify({
                    ok: true,
                    headers: ['id', 'service', 'status', 'latency', 'owner', 'notes'],
                    columnCount: 6,
                    indexing: { complete: true, indexedDataRows: 3, progressRatio: 1 },
                    chunk: {
                      rows: [
                        { rowNumber: 1, cells: ['1', 'gateway', 'ok', '12.4', 'core', 'streaming'], truncatedCols: [] },
                        { rowNumber: 2, cells: ['2', 'diff', 'ok', '8.2', 'dev', 'word spans'], truncatedCols: [] },
                        { rowNumber: 3, cells: ['3', 'csv', 'ok', '45.0', 'data', 'virtual scroll'], truncatedCols: [] }
                      ]
                    }
                  }), { status: 200, headers: { 'content-type': 'application/json' } });
                }
                return new Response('{}', { status: 200 });
              };

              let viewerService = null;
              const catMap = { svg: 'svg', csv: 'csv', diff: 'other', error: 'svg' };
              const ctx = {
                settings: {
                  get: () => ({ enabled: true, showHeaderSwitchButton: true, enableGitDiff: true }),
                  onChange: () => () => {}
                },
                events: { on: () => () => {}, emit: async () => {} },
                services: { provide: (_n, api) => { viewerService = api; return () => {}; } },
                rightSidebar: { registerEntry: () => ({ dispose: () => {} }) },
                anchors: {
                  query: (n) => n === 'fileViewer.header' ? headerEl : null,
                  observe: (n, cb) => { if (n === 'fileViewer.header') cb(headerEl); return () => {}; }
                },
                bridge: {
                  post: async (route) => {
                    if (route === '/file/inspect') {
                      return {
                        authorized: true, exists: true,
                        filePath: '/workspace/demo/sample.' + (viewKind === 'diff' ? 'ts' : (viewKind === 'error' ? 'svg' : viewKind)),
                        category: catMap[viewKind],
                        ext: '.' + (viewKind === 'diff' ? 'ts' : (viewKind === 'error' ? 'svg' : viewKind)),
                        gitChanged: viewKind !== 'error',
                        gitStats: { additions: 4, deletions: 2 }
                      };
                    }
                    if (route === '/gateway/ticket') {
                      if (viewKind === 'error') {
                        return { ok: false, errorCode: 'PATH_OUT_OF_BOUNDS', message: 'Blocked' };
                      }
                      return {
                        ok: true, ticketId: 't1', token: 'tok', baseUrl: 'http://127.0.0.1:0',
                        fileMeta: { name: 'sample.' + viewKind, ext: '.' + viewKind, size: 1024 }
                      };
                    }
                    if (route === '/diff/file') {
                      return {
                        ok: true, state: 'OK', repoName: 'agy-daddy', branch: 'main', status: 'M',
                        relPath: 'src/a.ts', stats: { additions: 1, deletions: 1 },
                        hunks: [{
                          header: '@@ -1,2 +1,2 @@',
                          lines: [
                            { type: 'del', oldLine: 1, newLine: null, content: 'const x = "very_long_identifier_without_spaces_to_test_split_cell_wrapping_1234567890";' },
                            { type: 'add', oldLine: null, newLine: 1, content: 'const x = "updated_long_identifier_without_spaces_to_test_split_cell_wrapping_1234567890";' }
                          ]
                        }]
                      };
                    }
                    return { ok: true };
                  }
                }
              };

              const mod = { exports: {} };
              (new Function('module', 'exports', code))(mod, mod.exports);
              await mod.exports.mount(ctx);
              await new Promise((r) => setTimeout(r, 80));
              if (viewKind === 'diff') await viewerService.openFileDiff();
              else await viewerService.switchToOmni();
              await new Promise((r) => setTimeout(r, 120));

              const stageHost = document.getElementById('agy-viewer-stage-host');
              const sr = stageHost?.shadowRoot;
              const toolbar = sr?.querySelector('.agy-v-toolbar');
              const toolbarRect = toolbar?.getBoundingClientRect();
              const buttons = Array.from(sr?.querySelectorAll('.agy-v-toolbar .agy-v-btn') || [])
                .filter((b) => getComputedStyle(b).display !== 'none');
              const anyBtnClipped = buttons.some((b) => {
                const r = b.getBoundingClientRect();
                return r.width === 0 || r.height === 0 || r.right > vpWidth + 1 || r.bottom > vpHeight + 1;
              });

              let svgAspectDiff = 0;
              if (viewKind === 'svg') {
                const img = sr?.querySelector('.agy-v-svg-img');
                const rect = img?.getBoundingClientRect();
                if (rect && rect.height > 0) {
                  const ratio = rect.width / rect.height;
                  const natRatio = 320 / 200;
                  svgAspectDiff = Math.abs(ratio - natRatio) / natRatio;
                }
              }

              let cardBoundsOk = true;
              if (viewKind === 'error') {
                const card = sr?.querySelector('.agy-v-card');
                const cr = card?.getBoundingClientRect();
                cardBoundsOk = Boolean(cr && cr.top >= 0 && cr.bottom <= vpHeight && cr.left >= 0 && cr.right <= vpWidth);
              }

              return {
                hasStage: Boolean(stageHost && sr),
                docOverflow: document.documentElement.scrollWidth > window.innerWidth,
                toolbarBottomOk: !toolbarRect || toolbarRect.bottom <= vpHeight,
                anyBtnClipped,
                svgAspectDiff,
                cardBoundsOk
              };
            }, { code: bundledCode, viewKind: view, svgStr: sampleSvg, vpHeight: vp.height, vpWidth: vp.width });

            assert.equal(metrics.hasStage, true, `${vp.width}x${vp.height} ${theme} ${view}: stage mounted`);
            assert.equal(metrics.docOverflow, false, `${vp.width}x${vp.height} ${theme} ${view}: no horizontal overflow`);
            assert.equal(metrics.toolbarBottomOk, true, `${vp.width}x${vp.height} ${theme} ${view}: toolbar within viewport`);
            assert.equal(metrics.anyBtnClipped, false, `${vp.width}x${vp.height} ${theme} ${view}: no clipped toolbar buttons`);
            if (view === 'svg') {
              assert.ok(metrics.svgAspectDiff <= 0.02, `SVG aspect ratio diff ${metrics.svgAspectDiff} <= 2%`);
            }
            if (view === 'error') {
              assert.equal(metrics.cardBoundsOk, true, 'Status card fully within viewport');
            }
          } finally {
            await context.close();
          }
        }
      }
    }
  } finally {
    await browser.close();
  }
});

test('viewer git-delivery-bar satisfies <=40px bar, no overflow, and form bounds across 1280x800 & 1024x680 light/dark', async (t) => {
  const pw = loadPlaywright();
  if (!pw) {
    if (process.env.AGY_REQUIRE_PLAYWRIGHT === '1') {
      assert.fail('Playwright is required when AGY_REQUIRE_PLAYWRIGHT=1');
    }
    t.skip('Playwright not installed in this environment');
    return;
  }

  const bundledCode = bundlePluginRendererSource(RENDERER_PATH);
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
<html lang="zh-CN" data-agy-theme="${theme}">
<head><meta charset="utf-8"><style>
:root {
  --ag-bg-panel: ${theme === 'light' ? '#ffffff' : '#101012'};
  --ag-bg-card: ${theme === 'light' ? '#f8fafc' : '#18181b'};
  --ag-bg-subcard: ${theme === 'light' ? 'rgba(15,23,42,0.05)' : 'rgba(161,161,170,0.09)'};
  --ag-bg-input: ${theme === 'light' ? '#ffffff' : 'rgba(255,255,255,0.06)'};
  --ag-text-primary: ${theme === 'light' ? '#0f172a' : '#f4f4f5'};
  --ag-text-secondary: ${theme === 'light' ? '#475569' : '#a1a1aa'};
  --ag-border-card: ${theme === 'light' ? 'rgba(15,23,42,0.14)' : 'rgba(161,161,170,0.22)'};
  --ag-effective-accent: ${theme === 'light' ? '#7c3aed' : '#a78bfa'};
  --ag-accent-bg: ${theme === 'light' ? 'rgba(124,58,237,0.10)' : 'rgba(167,139,250,0.16)'};
  --ag-text-success: ${theme === 'light' ? '#15803d' : '#4ade80'};
  --ag-text-danger: ${theme === 'light' ? '#dc2626' : '#f87171'};
  --ag-ring-warn: ${theme === 'light' ? '#d97706' : '#f59e0b'};
  --ag-ring-danger: ${theme === 'light' ? '#dc2626' : '#ef4444'};
}
html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; }
.layout { display: flex; width: 100%; height: 100%; }
.main-col { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; height: 100%; }
.file-header { display: flex; align-items: center; gap: 8px; padding: 8px 14px; }
.file-body { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; }
.right-sidebar { width: 420px; flex-shrink: 0; height: 100%; border-left: 1px solid var(--ag-border-card); display: flex; flex-direction: column; }
</style></head>
<body>
  <div class="layout">
    <div class="main-col">
      <div id="fv-header" class="file-header" data-file-path="/workspace/demo/sample.ts">
        <span>sample.ts</span>
      </div>
      <div id="fv-body" class="file-body"></div>
    </div>
    <div id="rs-body" class="right-sidebar"></div>
  </div>
</body>
</html>`);

          const metrics = await page.evaluate(async ({ code, vpWidth, vpHeight }) => {
            const headerEl = document.getElementById('fv-header');
            const rsBody = document.getElementById('rs-body');
            let viewerService = null;
            let sidebarEntry = null;

            const ctx = {
              settings: {
                get: () => ({ enabled: true, showHeaderSwitchButton: true, enableGitDiff: true }),
                onChange: () => () => {}
              },
              events: { on: () => () => {}, emit: async () => {} },
              services: { provide: (_n, api) => { viewerService = api; return () => {}; } },
              rightSidebar: {
                registerEntry: (entry) => {
                  if (entry?.id === 'git-review') sidebarEntry = entry;
                  return { dispose: () => {} };
                }
              },
              anchors: {
                query: (n) => n === 'fileViewer.header' ? headerEl : null,
                observe: (n, cb) => { if (n === 'fileViewer.header') cb(headerEl); return () => {}; }
              },
              bridge: {
                post: async (route) => {
                  if (route === '/file/inspect') {
                    return { authorized: true, exists: true, filePath: '/workspace/demo/sample.ts', category: 'other', ext: '.ts', gitChanged: true, gitStats: { additions: 3, deletions: 1 } };
                  }
                  if (route === '/diff/file' || route === '/git/diff') {
                    return {
                      ok: true, state: 'OK', repoName: 'agy-daddy', branch: 'feat/AGYD-132-very-long-branch-name', status: 'M',
                      relPath: 'src/a.ts', stats: { additions: 1, deletions: 1 },
                      files: [{
                        relPath: 'src/a.ts',
                        hunks: [{
                          header: '@@ -1,1 +1,2 @@',
                          lines: [
                            { type: 'del', oldLine: 1, newLine: null, content: 'const a = 1;' },
                            { type: 'add', oldLine: null, newLine: 1, content: 'const a = 2;' }
                          ]
                        }]
                      }],
                      hunks: [{
                        header: '@@ -1,1 +1,2 @@',
                        lines: [
                          { type: 'del', oldLine: 1, newLine: null, content: 'const a = 1;' },
                          { type: 'add', oldLine: null, newLine: 1, content: 'const a = 2;' }
                        ]
                      }]
                    };
                  }
                  if (route === '/diff/workspace') {
                    return {
                      ok: true, isGitRepo: true, repoRoot: '/workspace/demo', repoName: 'agy-daddy', branch: 'feat/AGYD-132-very-long-branch-name',
                      files: [{ filePath: '/workspace/demo/src/a.ts', relPath: 'src/a.ts', status: 'M', additions: 1, deletions: 1 }]
                    };
                  }
                  if (route === '/git/changes') {
                    return {
                      ok: true, repoRoot: '/workspace/demo', repoName: 'agy-daddy', branch: 'feat/AGYD-132-very-long-branch-name',
                      files: [{ relPath: 'src/a.ts', status: 'M' }]
                    };
                  }
                  if (route === '/git/recovery/list') {
                    return { ok: true, recoveryPoints: [] };
                  }
                  if (route === '/git/delivery-state') {
                    return {
                      ok: true, repoRoot: '/workspace/demo', branch: 'feat/AGYD-132-very-long-branch-name',
                      counts: { total: 1, staged: 1, unstaged: 1, untracked: 0, conflicted: 0 },
                      upstream: 'origin/feat/AGYD-132', hasUpstream: true, ahead: 1, behind: 0,
                      hasGithubRemote: true, githubBaseUrl: 'https://github.com/agy-daddy/agy-daddy',
                      lastCommitSubject: 'feat(viewer): initial',
                      branches: [{ name: 'main', current: false, remote: false }]
                    };
                  }
                  return { ok: true };
                }
              }
            };

            const mod = { exports: {} };
            (new Function('module', 'exports', code))(mod, mod.exports);
            await mod.exports.mount(ctx);
            await new Promise((r) => setTimeout(r, 60));

            // 1. Single-file diff must NOT mount git-delivery-bar
            await viewerService.openFileDiff();
            await new Promise((r) => setTimeout(r, 80));
            const stageSr = document.getElementById('agy-viewer-stage-host')?.shadowRoot;
            const stageDeliveryBars = stageSr?.querySelectorAll('[data-testid="git-delivery-bar"]').length || 0;

            // 2. Mount right sidebar review panel (420px compact)
            const disposeSidebar = sidebarEntry.render(rsBody);
            await new Promise((r) => setTimeout(r, 80));
            const rsBar = rsBody.querySelector('[data-testid="git-delivery-bar"] .agy-v-delivery-bar');
            const rsBarRect = rsBar?.getBoundingClientRect();
            const rsOverflowBtn = rsBody.querySelector('[aria-haspopup="menu"]');
            const rsHasGithubTab = rsBody.textContent.includes('GitHub');

            // 3. Open workspace diff drawer
            await viewerService.openDiffDrawer();
            await new Promise((r) => setTimeout(r, 100));
            const drawerSr = document.getElementById('agy-viewer-drawer-host')?.shadowRoot;
            const drawerBar = drawerSr?.querySelector('.agy-v-delivery-bar');
            const drawerBarRect = drawerBar?.getBoundingClientRect();
            const diffPane = drawerSr?.querySelector('.agy-v-stage-root');
            const diffPaneRect = diffPane?.getBoundingClientRect();

            // Expand commit form inside drawer
            const commitToggle = Array.from(drawerSr?.querySelectorAll('.agy-v-delivery-btn') || []).find((b) => b.textContent === '提交' || b.textContent === 'Commit');
            commitToggle?.click();
            await new Promise((r) => setTimeout(r, 30));
            const commitForm = drawerSr?.querySelector('[data-testid="git-commit-form"]');
            const commitFormRect = commitForm?.getBoundingClientRect();

            // Expand PR form inside drawer
            const prToggle = Array.from(drawerSr?.querySelectorAll('.agy-v-delivery-btn') || []).find((b) => b.textContent === '创建 PR' || b.textContent === 'Create PR');
            prToggle?.click();
            await new Promise((r) => setTimeout(r, 30));
            const prForm = drawerSr?.querySelector('[data-testid="git-pr-form"]');
            const prFormRect = prForm?.getBoundingClientRect();

            disposeSidebar();

            return {
              stageDeliveryBars,
              rsHasGithubTab,
              rsHasOverflowMenu: Boolean(rsOverflowBtn),
              rsBarHeight: rsBarRect?.height || 0,
              rsBarBottomOk: Boolean(rsBarRect && rsBarRect.bottom <= vpHeight + 1),
              drawerBarHeight: drawerBarRect?.height || 0,
              drawerBarBottomOk: Boolean(drawerBarRect && drawerBarRect.bottom <= vpHeight + 1),
              diffPaneHeight: diffPaneRect?.height || 0,
              commitFormOk: Boolean(commitFormRect && commitFormRect.top >= 0 && commitFormRect.bottom <= vpHeight + 1),
              prFormOk: Boolean(prFormRect && prFormRect.top >= 0 && prFormRect.bottom <= vpHeight + 1),
              docOverflow: document.documentElement.scrollWidth > window.innerWidth
            };
          }, { code: bundledCode, vpWidth: vp.width, vpHeight: vp.height });

          assert.equal(metrics.stageDeliveryBars, 0, 'mountDiffStage must not mount delivery bar');
          assert.equal(metrics.rsHasGithubTab, false, 'Right sidebar must not have GitHub tab');
          assert.equal(metrics.rsHasOverflowMenu, true, 'Narrow 420px sidebar collapses secondary actions to overflow menu');
          assert.ok(metrics.rsBarHeight > 0 && metrics.rsBarHeight <= 40, `Sidebar delivery bar height ${metrics.rsBarHeight} <= 40px`);
          assert.equal(metrics.rsBarBottomOk, true, 'Sidebar delivery bar within viewport');
          assert.ok(metrics.drawerBarHeight > 0 && metrics.drawerBarHeight <= 40, `Drawer delivery bar height ${metrics.drawerBarHeight} <= 40px`);
          assert.equal(metrics.drawerBarBottomOk, true, 'Drawer delivery bar within viewport');
          assert.ok(metrics.diffPaneHeight >= 100, `Diff pane height ${metrics.diffPaneHeight} not squeezed`);
          assert.equal(metrics.commitFormOk, true, 'Commit form within viewport bounds');
          assert.equal(metrics.prFormOk, true, 'PR form within viewport bounds');
          assert.equal(metrics.docOverflow, false, `${vp.width}x${vp.height} ${theme}: no horizontal overflow`);
        } finally {
          await context.close();
        }
      }
    }
  } finally {
    await browser.close();
  }
});
