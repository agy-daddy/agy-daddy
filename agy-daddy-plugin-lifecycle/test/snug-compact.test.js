'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');

const { createTranslator } = require('../src/i18n');
const { buildCapsuleViewModel } = require('../src/ui/topbar-capsule');
const { getAllowedTargetStages } = require('../src/ui/kanban-board');
const { bundlePluginRendererSource } = require('../../agy-daddy-host/src/core/injector');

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

test('getAllowedTargetStages and compact topbar capsule downgrade work as expected', () => {
  assert.deepEqual(getAllowedTargetStages('Plan').map((l) => l.stage), ['Work']);
  assert.deepEqual(getAllowedTargetStages('Work').map((l) => l.stage), ['Plan', 'Review']);
  assert.deepEqual(getAllowedTargetStages('Review').map((l) => l.stage), ['Ship']);
  assert.deepEqual(getAllowedTargetStages('Ship').map((l) => l.stage), []);

  const t = createTranslator('zh-CN');
  const tasks = [
    { id: 't1', number: 148, title: 'Snug mobile', stage: 'Work', pendingApprovals: [{ id: 'ap-1' }] }
  ];
  const vm = buildCapsuleViewModel({ tasks }, 'standard', t, { compactViewport: true });
  assert.equal(vm.visible, true);
  assert.equal(vm.mode, 'compact');
  assert.equal(vm.compactViewport, true);
  assert.doesNotMatch(vm.label, /●/);
  assert.match(vm.label, /#148 · 待审批/);
});

test('Snug mobile viewports (390x844, 540x950, 957x525, 1280x800): pure-click Plan->Work->Review->Ship, single-lane tabs, and 3-view geometry', async (t) => {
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

  const viewports = [
    { width: 390, height: 844, theme: 'dark', compact: true, short: false },
    { width: 540, height: 950, theme: 'light', compact: true, short: false },
    { width: 957, height: 525, theme: 'dark', compact: false, short: true },
    { width: 1280, height: 800, theme: 'light', compact: false, short: false }
  ];

  try {
    for (const vp of viewports) {
      const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
      const page = await context.newPage();
      try {
        const safeBottom = (vp.compact || vp.short) ? 36 : 0;
        const drawerStyle = vp.compact
          ? `position:fixed;top:44px;left:8px;right:8px;bottom:${safeBottom}px;width:auto;max-width:calc(100vw - 16px);`
          : `position:fixed;top:44px;right:12px;bottom:${Math.max(12, safeBottom)}px;width:820px;max-width:calc(100vw - 24px);`;

        await page.setContent(`<!doctype html>
<html lang="zh-CN" data-agy-theme="${vp.theme}" ${vp.compact ? 'data-agy-compact-viewport="true"' : ''} ${vp.short ? 'data-agy-short-viewport="true"' : ''}>
<head><meta charset="utf-8"><style>
:root {
  --ag-safe-bottom: ${safeBottom}px;
  --ag-bg-panel: ${vp.theme === 'light' ? '#ffffff' : '#111114'};
  --ag-bg-card: ${vp.theme === 'light' ? '#f8fafc' : '#18181b'};
  --ag-bg-subcard: ${vp.theme === 'light' ? 'rgba(15,23,42,0.05)' : 'rgba(161,161,170,0.09)'};
  --ag-bg-input: ${vp.theme === 'light' ? '#ffffff' : 'rgba(255,255,255,0.06)'};
  --ag-text-primary: ${vp.theme === 'light' ? '#0f172a' : '#f4f4f5'};
  --ag-text-secondary: ${vp.theme === 'light' ? '#475569' : '#a1a1aa'};
  --ag-text-muted: ${vp.theme === 'light' ? '#64748b' : '#8e8e98'};
  --ag-border-card: ${vp.theme === 'light' ? 'rgba(15,23,42,0.14)' : 'rgba(161,161,170,0.22)'};
  --ag-effective-accent: ${vp.theme === 'light' ? '#2563eb' : '#3b82f6'};
  --ag-primary-bg: ${vp.theme === 'light' ? '#2563eb' : '#3b82f6'};
  --ag-primary-fg: #ffffff;
  --ag-text-success: ${vp.theme === 'light' ? '#15803d' : '#4ade80'};
  --ag-text-danger: ${vp.theme === 'light' ? '#dc2626' : '#f87171'};
  --ag-text-warn: ${vp.theme === 'light' ? '#b45309' : '#fbbf24'};
  --ag-ring-warn: ${vp.theme === 'light' ? '#b45309' : '#fbbf24'};
}
html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: var(--ag-bg-panel); color: var(--ag-text-primary); font-family: -apple-system, sans-serif; }
#drawer-shell { ${drawerStyle} border: 1px solid var(--ag-border-card); border-radius: 12px; background: var(--ag-bg-panel); overflow: hidden; display: flex; flex-direction: column; }
</style></head>
<body><div id="drawer-shell"></div></body></html>`);

        const result = await page.evaluate(async (code) => {
          const mod = { exports: {} };
          const fn = new Function('module', 'exports', code);
          fn(mod, mod.exports);

          let rejectShip = true;
          const transitionCalls = [];
          const tasks = [
            {
              id: 'task-1',
              number: 148,
              title: 'Stage 5 Lifecycle 控制台 Snug 手机屏适配与纯点击流转',
              stage: 'Plan',
              branch: 'feat/agyd-148-snug-lifecycle',
              worktreePath: '/Volumes/external/repo/.worktrees/agyd-148',
              worktreeDirty: true,
              createdAt: '2026-12-06T09:00:00Z',
              hostSession: { cascadeId: 'cas-148', status: 'running' },
              pendingApprovals: [{ id: 'ap-148' }],
              pull: { number: 238, state: 'open' },
              milestone: { number: 1, title: 'Snug Mobile', dueOn: '2026-12-12T23:59:59Z' }
            },
            {
              id: 'task-2',
              number: 147,
              title: 'Stage 4 Viewer 与 Customizations 适配',
              stage: 'Work',
              branch: 'feat/agyd-147',
              worktreePath: '/Volumes/external/repo/.worktrees/agyd-147',
              createdAt: '2026-12-07T09:00:00Z',
              startedAt: '2026-12-08T08:00:00Z',
              body: 'Blocked by #148',
              milestone: { number: 1, title: 'Snug Mobile', dueOn: '2026-12-12T23:59:59Z' }
            }
          ];

          const drawerShell = document.getElementById('drawer-shell');
          const ctx = {
            settings: {
              get: () => ({ topbarCapsuleMode: 'compact', drawerDefaultExpanded: true, maxConcurrency: 2, watchEnabled: true }),
              update: async () => {},
              onChange: () => () => {}
            },
            topbar: { setAvailable: () => {}, registerUnit: () => () => {}, updateUnit: () => {} },
            rightSidebar: {
              registerEntry: (def) => {
                const cleanup = def.render(drawerShell, { update: () => {}, close: () => {} });
                return { update: () => {}, toggle: () => {}, dispose: () => cleanup?.() };
              }
            },
            bridge: {
              post: async (url, payload) => {
                if (url === '/snapshot') {
                  return {
                    ok: true,
                    repoPath: '/repo/agy-daddy',
                    repo: 'agy-daddy/agy-daddy',
                    dataSource: 'github',
                    tasks,
                    sessions: [{ taskId: 'task-1', status: 'running' }],
                    maxConcurrency: 2,
                    watcher: { enabled: true },
                    recoveryPoints: [{ id: 'rp-1', label: 'Before transition', headSha: 'a2fcfbc' }]
                  };
                }
                if (url === '/pull-checks') {
                  return {
                    ok: true,
                    checks: [{ name: 'verify', conclusion: 'failure' }],
                    failedLogs: 'Error in test'
                  };
                }
                if (url === '/transition') {
                  transitionCalls.push(payload);
                  if (payload.toStage === 'Ship' && rejectShip) {
                    return { ok: false, message: 'Approval rejected by policy' };
                  }
                  const target = tasks.find((x) => x.id === payload.taskId);
                  if (target && payload.toStage) target.stage = payload.toStage;
                  return { ok: true };
                }
                return { ok: true };
              }
            },
            events: { on: () => () => {}, emit: async () => {} },
            commands: { execute: async () => {} },
            services: { call: async () => {} }
          };

          await mod.exports.mount(ctx);
          await new Promise((r) => setTimeout(r, 80));

          const root = document.querySelector('.agy-lc-root');
          const expandBtn = document.querySelector('[data-action="toggle-expand"]');
          const expandDisplay = expandBtn ? getComputedStyle(expandBtn).display : '';
          const laneTabs = Array.from(document.querySelectorAll('.agy-lc-lane-tab'));
          const laneTabsVisible = laneTabs.filter((el) => getComputedStyle(el).display !== 'none');
          const laneTabHeights = laneTabsVisible.map((el) => el.getBoundingClientRect().height);
          const visibleLanesInitial = Array.from(document.querySelectorAll('.agy-lc-lane')).filter((el) => getComputedStyle(el).display !== 'none');

          // Pure-click transition flow (NO DragEvent): Plan -> Work -> Review -> Ship (reject then approve)
          const clickMoveTarget = async (laneStage, taskId, targetStage) => {
            const tab = document.querySelector(`.agy-lc-lane-tab[data-lane-tab="${laneStage}"]`);
            if (tab && getComputedStyle(tab).display !== 'none') {
              tab.click();
              await new Promise((r) => setTimeout(r, 40));
            }
            const card = document.querySelector(`.agy-lc-card[data-task-id="${taskId}"]`);
            const trigger = card?.querySelector('[data-action="toggle-move-menu"]');
            const triggerHeight = trigger ? trigger.getBoundingClientRect().height : 0;
            trigger?.click();
            await new Promise((r) => setTimeout(r, 40));
            const opt = document.querySelector(`.agy-lc-card[data-task-id="${taskId}"] .agy-lc-move-option[data-move-target="${targetStage}"]`);
            const optHeight = opt ? opt.getBoundingClientRect().height : 0;
            opt?.click();
            await new Promise((r) => setTimeout(r, 80));
            return { triggerHeight, optHeight };
          };

          const step1 = await clickMoveTarget('Plan', 'task-1', 'Work');
          const step2 = await clickMoveTarget('Work', 'task-1', 'Review');
          const step3Reject = await clickMoveTarget('Review', 'task-1', 'Ship');
          const rejectBanner = document.querySelector('.agy-lc-banner-error')?.textContent || '';
          const stageAfterReject = tasks.find((x) => x.id === 'task-1')?.stage;

          rejectShip = false;
          await clickMoveTarget('Review', 'task-1', 'Ship');
          const stageAfterApprove = tasks.find((x) => x.id === 'task-1')?.stage;

          const boardOverflowX = root.scrollWidth - root.clientWidth;
          const docOverflowX = document.documentElement.scrollWidth - window.innerWidth;

          // Switch to Pipeline view and measure geometry
          document.querySelector('.agy-lc-tab[data-tab="pipeline"]')?.click();
          await new Promise((r) => setTimeout(r, 80));
          const pipelineOverflowX = root.scrollWidth - root.clientWidth;
          const pipelineBtnHeights = Array.from(document.querySelectorAll('.agy-lc-pipeline .agy-lc-btn')).map((b) => b.getBoundingClientRect().height);
          const bodyPaddingBottom = parseFloat(getComputedStyle(document.querySelector('.agy-lc-body')).paddingBottom || '0');

          // Switch to Gantt view, measure geometry, and click bar to jump to pipeline
          document.querySelector('.agy-lc-tab[data-tab="gantt"]')?.click();
          await new Promise((r) => setTimeout(r, 80));
          const ganttRootOverflowX = root.scrollWidth - root.clientWidth;
          const ganttColWidth = document.querySelector('.agy-lc-gantt-task-cell')?.getBoundingClientRect().width || 0;
          const ganttZoomHeights = Array.from(document.querySelectorAll('.agy-lc-gantt-zoom-btn')).map((b) => b.getBoundingClientRect().height);
          const ganttScrollBottomPad = parseFloat(getComputedStyle(document.querySelector('.agy-lc-gantt-scroll')).paddingBottom || '0');
          document.querySelector('.agy-lc-gantt-bar[data-task-id="task-1"]')?.click();
          await new Promise((r) => setTimeout(r, 60));
          const jumpedToPipeline = document.querySelector('.agy-lc-tab[data-tab="pipeline"]')?.getAttribute('aria-selected') === 'true';

          return {
            expandDisplay,
            laneTabsCount: laneTabs.length,
            laneTabsVisibleCount: laneTabsVisible.length,
            laneTabHeights,
            visibleLanesInitialCount: visibleLanesInitial.length,
            step1,
            step2,
            step3Reject,
            rejectBanner,
            stageAfterReject,
            stageAfterApprove,
            boardOverflowX,
            docOverflowX,
            pipelineOverflowX,
            pipelineBtnHeights,
            bodyPaddingBottom,
            ganttRootOverflowX,
            ganttColWidth,
            ganttZoomHeights,
            ganttScrollBottomPad,
            jumpedToPipeline,
            transitionCount: transitionCalls.length
          };
        }, bundledCode);

        assert.equal(result.stageAfterReject, 'Review');
        assert.match(result.rejectBanner, /Approval rejected/);
        assert.equal(result.stageAfterApprove, 'Ship');
        assert.equal(result.transitionCount, 4);
        assert.equal(result.jumpedToPipeline, true);

        assert.ok(result.docOverflowX <= 1, `Document horizontal overflow at ${vp.width}x${vp.height}: ${result.docOverflowX}`);
        assert.ok(result.boardOverflowX <= 1, `Board horizontal overflow at ${vp.width}x${vp.height}: ${result.boardOverflowX}`);
        assert.ok(result.pipelineOverflowX <= 1, `Pipeline horizontal overflow at ${vp.width}x${vp.height}: ${result.pipelineOverflowX}`);
        assert.ok(result.ganttRootOverflowX <= 1, `Gantt outer horizontal overflow at ${vp.width}x${vp.height}: ${result.ganttRootOverflowX}`);

        if (vp.compact) {
          assert.equal(result.expandDisplay, 'none', `Expand button must be hidden at ${vp.width}x${vp.height}`);
          assert.equal(result.laneTabsVisibleCount, 4, `All 4 lane tabs must be visible at ${vp.width}x${vp.height}`);
          assert.equal(result.visibleLanesInitialCount, 1, `Only 1 active lane must be visible at ${vp.width}x${vp.height}`);
          assert.ok(result.laneTabHeights.every((h) => h >= 36), `Lane tabs must be >= 36px: ${result.laneTabHeights}`);
          assert.ok(result.step1.triggerHeight >= 36 && result.step1.optHeight >= 36, 'Move trigger and menu options must be >= 36px');
          assert.ok(result.pipelineBtnHeights.every((h) => h >= 36), `Pipeline buttons must be >= 36px: ${result.pipelineBtnHeights}`);
          assert.ok(result.ganttZoomHeights.every((h) => h >= 36), `Gantt zoom buttons must be >= 36px: ${result.ganttZoomHeights}`);
          assert.ok(result.bodyPaddingBottom >= 36, `Body bottom padding must clear 36px safe area: ${result.bodyPaddingBottom}`);
          assert.ok(result.ganttScrollBottomPad >= 36, `Gantt scroll bottom padding must clear 36px safe area: ${result.ganttScrollBottomPad}`);
          assert.ok(result.ganttColWidth > 0 && result.ganttColWidth <= 140, `Gantt task col width must narrow: ${result.ganttColWidth}`);
        } else {
          assert.notEqual(result.expandDisplay, 'none', `Expand button must be visible at ${vp.width}x${vp.height}`);
          assert.equal(result.visibleLanesInitialCount, 4, `All 4 lanes must be visible at ${vp.width}x${vp.height}`);
          if (vp.short) {
            assert.ok(result.bodyPaddingBottom >= 36, `Short viewport body bottom padding must clear 36px safe area: ${result.bodyPaddingBottom}`);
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
