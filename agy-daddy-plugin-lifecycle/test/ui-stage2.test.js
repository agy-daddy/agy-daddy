'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');

const { LIFECYCLE_UI_STYLES } = require('../src/styles');
const {
  normalizeCapsuleMode,
  selectActiveTask,
  buildCapsuleViewModel
} = require('../src/ui/topbar-capsule');
const { canTransitionStage, getAdjacentStages } = require('../src/ui/kanban-board');
const { resolvePipelineTask, formatCiSummary } = require('../src/ui/task-pipeline');
const { createTranslator } = require('../src/i18n');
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

test('lifecycle UI styles enforce focus-visible, reduced-motion, overscroll containment, tabular-nums, container queries, and non-purple fallbacks', () => {
  assert.match(LIFECYCLE_UI_STYLES, /:focus-visible/);
  assert.match(LIFECYCLE_UI_STYLES, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(LIFECYCLE_UI_STYLES, /color-scheme:\s*light dark/);
  assert.match(LIFECYCLE_UI_STYLES, /font-variant-numeric:\s*tabular-nums/);
  assert.match(LIFECYCLE_UI_STYLES, /overscroll-behavior:\s*contain/);
  assert.match(LIFECYCLE_UI_STYLES, /@container\s+lifecycle-drawer/);
  assert.doesNotMatch(LIFECYCLE_UI_STYLES, /#(7c3aed|a78bfa|8b5cf6|6366f1|9333ea)|124,\s*58,\s*237/i);
  assert.match(LIFECYCLE_UI_STYLES, /#2563eb/);
});

test('topbar capsule view model handles off, compact, standard, and idle states', () => {
  const t = createTranslator('zh-CN');
  assert.equal(normalizeCapsuleMode('off'), 'off');
  assert.equal(normalizeCapsuleMode('standard'), 'standard');
  assert.equal(normalizeCapsuleMode('unknown'), 'compact');

  assert.equal(buildCapsuleViewModel({ tasks: [] }, 'off', t).visible, false);
  const idleCompact = buildCapsuleViewModel({ tasks: [] }, 'compact', t);
  assert.equal(idleCompact.visible, true);
  assert.equal(idleCompact.idle, true);
  assert.equal(idleCompact.label, '');

  const tasks = [
    { id: '1', number: 101, title: 'Plan task', stage: 'Plan' },
    { id: '2', number: 127, title: 'UI task', stage: 'Work', pendingApprovals: [{ id: 'ap-1' }] }
  ];
  assert.equal(selectActiveTask(tasks).id, '2');
  const activeStd = buildCapsuleViewModel({ tasks }, 'standard', t);
  assert.equal(activeStd.idle, false);
  assert.equal(activeStd.tone, 'warn');
  assert.match(activeStd.label, /● ● ○ ○/);
  assert.match(activeStd.label, /#127 Work/);
  assert.match(activeStd.label, /待审批/);
});

test('kanban stage transitions and pipeline helpers enforce allowed paths', () => {
  assert.equal(canTransitionStage('Plan', 'Work'), true);
  assert.equal(canTransitionStage('Work', 'Plan'), true);
  assert.equal(canTransitionStage('Work', 'Review'), true);
  assert.equal(canTransitionStage('Review', 'Ship'), true);
  assert.equal(canTransitionStage('Plan', 'Ship'), false);
  assert.equal(canTransitionStage('Ship', 'Plan'), false);

  assert.deepEqual(getAdjacentStages('Work'), { prev: 'Plan', next: 'Review' });
  assert.deepEqual(getAdjacentStages('Plan'), { prev: null, next: 'Work' });

  const picked = resolvePipelineTask([{ id: 'a', stage: 'Done' }, { id: 'b', stage: 'Work' }]);
  assert.equal(picked.id, 'b');

  const t = createTranslator('en');
  assert.equal(formatCiSummary({ checks: [{ conclusion: 'failure' }] }, t).tone, 'danger');
  assert.equal(formatCiSummary({ checks: [{ conclusion: 'success' }] }, t).tone, 'success');
});

test('lifecycle UI Playwright geometry, capsule 3-mode switch, kanban transitions, rollback, and cross-plugin integration across 1280x800 and 1024x680', async (t) => {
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
  --ag-bg-panel: ${theme === 'light' ? '#ffffff' : '#111114'};
  --ag-bg-card: ${theme === 'light' ? '#f8fafc' : '#18181b'};
  --ag-bg-subcard: ${theme === 'light' ? 'rgba(15,23,42,0.05)' : 'rgba(161,161,170,0.09)'};
  --ag-bg-input: ${theme === 'light' ? '#ffffff' : 'rgba(255,255,255,0.06)'};
  --ag-text-primary: ${theme === 'light' ? '#0f172a' : '#f4f4f5'};
  --ag-text-secondary: ${theme === 'light' ? '#475569' : '#a1a1aa'};
  --ag-text-muted: ${theme === 'light' ? '#64748b' : '#8e8e98'};
  --ag-border-card: ${theme === 'light' ? 'rgba(15,23,42,0.14)' : 'rgba(161,161,170,0.22)'};
  --ag-effective-accent: ${theme === 'light' ? '#2563eb' : '#3b82f6'};
  --ag-primary-bg: ${theme === 'light' ? '#2563eb' : '#3b82f6'};
  --ag-primary-fg: #ffffff;
  --ag-text-success: ${theme === 'light' ? '#15803d' : '#4ade80'};
  --ag-text-danger: ${theme === 'light' ? '#dc2626' : '#f87171'};
  --ag-text-warn: ${theme === 'light' ? '#b45309' : '#fbbf24'};
  --ag-ring-warn: ${theme === 'light' ? '#b45309' : '#fbbf24'};
}
html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: var(--ag-bg-panel); color: var(--ag-text-primary); font-family: -apple-system, sans-serif; }
#topbar { display: flex; align-items: center; justify-content: flex-end; gap: 6px; padding: 6px 12px; border-bottom: 1px solid var(--ag-border-card); }
.mock-pill { font-size: 11px; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--ag-border-card); white-space: nowrap; }
#drawer-shell { position: fixed; top: 44px; right: 12px; bottom: 12px; width: 420px; max-width: calc(100vw - 24px); border: 1px solid var(--ag-border-card); border-radius: 12px; background: var(--ag-bg-panel); overflow: hidden; display: flex; flex-direction: column; }
</style></head>
<body>
  <div id="topbar">
    <span class="mock-pill">Context 42%</span>
    <span class="mock-pill">Quota 88%</span>
    <span class="mock-pill">Usage $1.2</span>
    <div id="lifecycle-topbar-slot"></div>
  </div>
  <div id="drawer-shell"></div>
</body></html>`);

          const testResult = await page.evaluate(async (code) => {
            const mod = { exports: {} };
            const fn = new Function('module', 'exports', code);
            fn(mod, mod.exports);

            let currentSettings = {
              topbarCapsuleMode: 'compact',
              drawerDefaultExpanded: false,
              maxConcurrency: 2,
              watchEnabled: false
            };
            const settingsListeners = new Set();
            const eventListeners = new Map();
            const invokedCommands = [];
            const invokedServices = [];
            const transitionCalls = [];
            let rejectShip = true;

            let tasks = [
              {
                id: 'task-1',
                number: 101,
                title: 'Implement auth flow',
                stage: 'Plan',
                branch: 'feat/issue-101',
                worktreePath: '/repo/.worktrees/app-issue-101',
                worktreeDirty: true,
                hostSession: { cascadeId: 'cas-101', status: 'idle' },
                pendingApprovals: [{ id: 'ap-1' }],
                pull: { number: 42, state: 'open' }
              },
              {
                id: 'task-2',
                number: 102,
                title: 'Fix CI lint',
                stage: 'Review',
                branch: 'feat/issue-102',
                worktreePath: '/repo/.worktrees/app-issue-102',
                worktreeDirty: false
              }
            ];

            const topbarSlot = document.getElementById('lifecycle-topbar-slot');
            const drawerShell = document.getElementById('drawer-shell');
            let topbarEl = null;

            const ctx = {
              settings: {
                get: () => ({ ...currentSettings }),
                update: async (patch) => {
                  currentSettings = { ...currentSettings, ...patch };
                  for (const cb of settingsListeners) cb(currentSettings);
                },
                onChange: (cb) => {
                  settingsListeners.add(cb);
                  return () => settingsListeners.delete(cb);
                }
              },
              topbar: {
                setAvailable: () => {},
                registerUnit: (def) => {
                  topbarEl = document.createElement('button');
                  topbarEl.type = 'button';
                  topbarEl.id = 'lc-topbar-btn';
                  topbarEl.className = 'mock-pill';
                  topbarEl.textContent = def.label || '◈';
                  topbarSlot.appendChild(topbarEl);
                  return () => {
                    topbarEl?.remove();
                    topbarEl = null;
                  };
                },
                updateUnit: (_id, patch) => {
                  if (topbarEl) topbarEl.textContent = patch.label || '◈';
                }
              },
              rightSidebar: {
                registerEntry: (def) => {
                  drawerShell.style.width = `${def.panelWidth || 420}px`;
                  const cleanup = def.render(drawerShell, {
                    update: (patch) => {
                      if (patch.panelWidth) drawerShell.style.width = `${patch.panelWidth}px`;
                    },
                    close: () => {}
                  });
                  return {
                    update: (patch) => {
                      if (patch.panelWidth) drawerShell.style.width = `${patch.panelWidth}px`;
                    },
                    toggle: () => {},
                    dispose: () => cleanup?.()
                  };
                }
              },
              bridge: {
                post: async (route, body) => {
                  if (route === '/snapshot') {
                    return {
                      ok: true,
                      repoPath: '/repo',
                      dataSource: 'github',
                      repo: 'agy-daddy/agy-daddy',
                      tasks,
                      sessions: [{ taskId: 'task-1', status: 'running' }],
                      maxConcurrency: currentSettings.maxConcurrency,
                      watcher: { enabled: currentSettings.watchEnabled },
                      recoveryPoints: [{ id: 'rp-1', label: 'before worktree', headSha: 'abc1234' }]
                    };
                  }
                  if (route === '/pull-checks') {
                    return {
                      ok: true,
                      checks: [{ name: 'verify', conclusion: 'failure' }],
                      failedLogs: 'Test failed at line 12'
                    };
                  }
                  if (route === '/transition') {
                    transitionCalls.push(body);
                    if (body.toStage === 'Ship' && rejectShip) {
                      return { ok: false, errorCode: 'APPROVAL_REJECTED', message: 'User rejected push/PR approval' };
                    }
                    const target = tasks.find((t) => t.id === body.taskId);
                    if (target && body.toStage) target.stage = body.toStage;
                    if (target && body.action === 'merge_pull') target.stage = 'Done';
                    return { ok: true, action: body.action || 'transition' };
                  }
                  if (route === '/restore-recovery-point') {
                    transitionCalls.push({ action: 'restore_rp', ...body });
                    return { ok: true };
                  }
                  return { ok: true };
                }
              },
              commands: {
                execute: async (cmd, ...args) => {
                  invokedCommands.push([cmd, ...args]);
                  return { ok: true };
                }
              },
              services: {
                call: async (svc, method, params) => {
                  invokedServices.push([svc, method, params]);
                  return { ok: true };
                }
              },
              events: {
                on: (topic, cb) => {
                  if (!eventListeners.has(topic)) eventListeners.set(topic, new Set());
                  eventListeners.get(topic).add(cb);
                  return () => eventListeners.get(topic).delete(cb);
                },
                emit: async () => {}
              }
            };

            const inst = await mod.exports.mount(ctx);
            await new Promise((r) => setTimeout(r, 30));

            // 1. Check topbar capsule modes
            const topbarRectCompact = topbarSlot.getBoundingClientRect();
            await ctx.settings.update({ topbarCapsuleMode: 'standard' });
            const standardText = document.getElementById('lc-topbar-btn')?.textContent || '';
            await ctx.settings.update({ topbarCapsuleMode: 'off' });
            const offCount = topbarSlot.children.length;
            await ctx.settings.update({ topbarCapsuleMode: 'compact' });

            // 2. Narrow pipeline cross-plugin actions
            document.querySelector('[data-action="open-gui-session"]')?.click();
            document.querySelector('[data-action="open-viewer-diff"]')?.click();
            document.querySelector('[data-action="open-approvals"]')?.click();
            document.querySelector('[data-action="restore-recovery-point"]')?.click();
            await new Promise((r) => setTimeout(r, 20));

            // 3. Expand to 4-lane Kanban board
            document.querySelector('[data-action="toggle-expand"]')?.click();
            await new Promise((r) => setTimeout(r, 20));
            const expandedRect = drawerShell.getBoundingClientRect();
            const measureLanes = () => Array.from(document.querySelectorAll('.agy-lc-lane')).map((el) => {
              const r = el.getBoundingClientRect();
              return { top: r.top, left: r.left, right: r.right, width: r.width };
            });
            const laneRectsExpanded = measureLanes();

            // Also verify 4-lane single-row integrity when host clamps right sidebar panelWidth to 640px
            const prevWidth = drawerShell.style.width;
            drawerShell.style.width = '640px';
            await new Promise((r) => setTimeout(r, 20));
            const clampedDrawerRect = drawerShell.getBoundingClientRect();
            const laneRectsClamped = measureLanes();
            drawerShell.style.width = prevWidth;
            await new Promise((r) => setTimeout(r, 20));

            const laneCount = laneRectsExpanded.length;

            // 4. Test Plan -> Work transition via move button
            const planCardMoveNext = document.querySelector('[data-task-id="task-1"] [data-move-to="Work"]');
            planCardMoveNext?.click();
            await new Promise((r) => setTimeout(r, 30));

            // 5. Test Review -> Ship rejected by ApprovalQueue (must revert + show alert)
            const reviewCardMoveNext = document.querySelector('[data-task-id="task-2"] [data-move-to="Ship"]');
            reviewCardMoveNext?.click();
            await new Promise((r) => setTimeout(r, 30));
            const alertText = document.querySelector('.agy-lc-banner-error')?.textContent || '';
            const task2StageAfterReject = document.querySelector('[data-task-id="task-2"]')?.getAttribute('data-stage');

            inst.dispose();
            return {
              topbarHeight: topbarRectCompact.height,
              standardText,
              offCount,
              expandedRight: expandedRect.right,
              expandedLeft: expandedRect.left,
              laneCount,
              laneRectsExpanded,
              clampedDrawerRight: clampedDrawerRect.right,
              laneRectsClamped,
              invokedCommands,
              invokedServices,
              transitionCalls,
              alertText,
              task2StageAfterReject
            };
          }, bundledCode);

          assert.ok(testResult.topbarHeight <= 36, `Topbar height too tall at ${vp.width}x${vp.height}: ${testResult.topbarHeight}`);
          assert.match(testResult.standardText, /●/);
          assert.equal(testResult.offCount, 0);
          assert.ok(testResult.expandedLeft >= 0 && testResult.expandedRight <= vp.width, 'Drawer must fit inside viewport');
          assert.equal(testResult.laneCount, 4);
          for (const [label, rects, maxRight] of [
            ['expanded', testResult.laneRectsExpanded, testResult.expandedRight],
            ['clamped-640px', testResult.laneRectsClamped, testResult.clampedDrawerRight]
          ]) {
            const tops = rects.map((r) => r.top);
            assert.ok(Math.max(...tops) - Math.min(...tops) <= 2, `All 4 lanes must stay on a single row (${label}) at ${vp.width}x${vp.height}`);
            for (let i = 1; i < rects.length; i += 1) {
              assert.ok(rects[i].left >= rects[i - 1].right - 1, `Lanes must not overlap (${label})`);
            }
            assert.ok(rects[rects.length - 1].right <= maxRight + 1, `Lanes must fit inside drawer (${label})`);
          }
          assert.ok(testResult.invokedCommands.some((c) => c[0] === 'host.openSession' && c[1] === 'cas-101'));
          assert.ok(testResult.invokedServices.some((s) => s[0] === 'viewer' && s[1] === 'openDiffDrawer'));
          assert.ok(testResult.invokedCommands.some((c) => c[0] === 'approvals.openCenter'));
          assert.ok(testResult.transitionCalls.some((c) => c.action === 'restore_rp'));
          assert.ok(testResult.transitionCalls.some((c) => c.taskId === 'task-1' && c.toStage === 'Work'));
          assert.match(testResult.alertText, /User rejected/);
          assert.equal(testResult.task2StageAfterReject, 'Review');
        } finally {
          await context.close();
        }
      }
    }
  } finally {
    await browser.close();
  }
});
