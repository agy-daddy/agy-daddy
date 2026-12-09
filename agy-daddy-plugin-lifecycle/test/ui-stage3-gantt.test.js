'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  parseTaskDependencies,
  deriveTaskTimelineInterval,
  extractMilestones,
  buildGanttModel
} = require('../src/ui/gantt-timeline');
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

test('parseTaskDependencies extracts Blocked by, Depends on, and local deps without self-refs', () => {
  const ghTask = {
    id: '#128',
    number: 128,
    body: 'Implement Gantt.\nBlocked by #125, #127\nDepends on: #109 and #128'
  };
  assert.deepEqual(parseTaskDependencies(ghTask), ['#125', '#127', '#109']);

  const localTask = {
    id: 'T-003',
    deps: ['T-001', 'T-003', '#42'],
    body: ''
  };
  assert.deepEqual(parseTaskDependencies(localTask), ['T-001', '#42']);
});

test('deriveTaskTimelineInterval computes ongoing vs merged/closed intervals', () => {
  const nowMs = Date.parse('2026-12-09T12:00:00Z');
  const ongoing = deriveTaskTimelineInterval({
    id: '#128',
    stage: 'Work',
    createdAt: '2026-12-07T10:00:00Z',
    startedAt: '2026-12-08T08:00:00Z'
  }, nowMs);
  assert.equal(ongoing.isOngoing, true);
  assert.equal(ongoing.startMs, Date.parse('2026-12-07T10:00:00Z'));
  assert.equal(ongoing.workStartedMs, Date.parse('2026-12-08T08:00:00Z'));
  assert.equal(ongoing.endMs, nowMs);

  const merged = deriveTaskTimelineInterval({
    id: '#125',
    stage: 'Done',
    done: true,
    createdAt: '2026-12-05T09:00:00Z',
    pull: { mergedAt: '2026-12-06T16:00:00Z' }
  }, nowMs);
  assert.equal(merged.isOngoing, false);
  assert.equal(merged.endMs, Date.parse('2026-12-06T16:00:00Z'));
});

test('buildGanttModel resolves milestones, zoom scales, dependency edges, and stage filters', () => {
  const nowMs = Date.parse('2026-12-09T12:00:00Z');
  const tasks = [
    {
      id: '#125',
      number: 125,
      title: 'Stage 1 Engine',
      stage: 'Done',
      done: true,
      createdAt: '2026-12-05T08:00:00Z',
      pull: { number: 214, mergedAt: '2026-12-07T14:00:00Z' },
      milestone: { number: 1, title: 'v1.2.0-lifecycle', dueOn: '2026-12-10T23:59:59Z' }
    },
    {
      id: '#127',
      number: 127,
      title: 'Stage 2 Drawer',
      stage: 'Work',
      createdAt: '2026-12-07T09:00:00Z',
      startedAt: '2026-12-08T10:00:00Z',
      body: 'Blocked by #125',
      headlessSession: { status: 'running', startedAt: '2026-12-08T10:00:00Z' },
      milestone: { number: 1, title: 'v1.2.0-lifecycle', dueOn: '2026-12-10T23:59:59Z' }
    },
    {
      id: '#128',
      number: 128,
      title: 'Stage 3 Gantt',
      stage: 'Review',
      createdAt: '2026-12-08T11:00:00Z',
      body: 'Depends on #127',
      pendingApprovals: [{ id: 'ap-1' }],
      pull: { number: 218, checksSummary: { failed: 1 } }
    }
  ];

  const dayModel = buildGanttModel({ tasks, nowMs, scale: 'day', stageFilter: 'all' });
  const hourModel = buildGanttModel({ tasks, nowMs, scale: 'hour', stageFilter: 'all' });
  const weekModel = buildGanttModel({ tasks, nowMs, scale: 'week', stageFilter: 'all' });

  assert.equal(dayModel.rows.length, 3);
  assert.equal(dayModel.milestones.length, 1);
  assert.equal(dayModel.milestones[0].title, 'v1.2.0-lifecycle');
  assert.ok(dayModel.milestones[0].x > dayModel.range.nowX, 'Milestone due date after now should be right of nowX');
  assert.equal(dayModel.edges.length, 2);
  assert.deepEqual(
    dayModel.edges.map((e) => `${e.fromId}->${e.toId}`),
    ['#125->#127', '#127->#128']
  );
  assert.equal(dayModel.rows[1].badges.running, true);
  assert.equal(dayModel.rows[2].badges.approval, true);
  assert.equal(dayModel.rows[2].badges.ciFailed, true);

  assert.ok(hourModel.range.totalWidthPx > dayModel.range.totalWidthPx, 'hour zoom should be wider than day zoom');
  assert.ok(dayModel.range.totalWidthPx >= weekModel.range.totalWidthPx, 'day zoom should be >= week zoom');

  const activeOnly = buildGanttModel({ tasks, nowMs, scale: 'day', stageFilter: 'active' });
  assert.equal(activeOnly.rows.length, 2);
  assert.deepEqual(activeOnly.rows.map((r) => r.task.id), ['#127', '#128']);
});

test('Gantt UI Playwright interaction, jump to pipeline, 1024x680 viewport, and light/dark themes', async (t) => {
  const pw = loadPlaywright();
  if (!pw?.chromium) {
    t.skip('Playwright chromium not installed in current test environment');
    return;
  }

  const bundled = bundlePluginRendererSource(RENDERER_PATH);
  const browser = await pw.chromium.launch({ headless: true });

  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const tasks = [];
    const baseMs = Date.parse('2026-12-04T09:00:00Z');
    for (let i = 1; i <= 12; i++) {
      const stage = i <= 3 ? 'Done' : (i <= 6 ? 'Ship' : (i <= 9 ? 'Review' : 'Work'));
      tasks.push({
        id: `#${120 + i}`,
        number: 120 + i,
        title: `Lifecycle Task ${i} — Timeline & Milestone`,
        stage,
        done: stage === 'Done',
        createdAt: new Date(baseMs + i * 6 * 3600 * 1000).toISOString(),
        updatedAt: new Date(baseMs + (i + 3) * 12 * 3600 * 1000).toISOString(),
        body: i > 1 ? `Blocked by #${120 + i - 1}` : '',
        milestone: i <= 8 ? { number: 1, title: 'v1.2.0', dueOn: '2026-12-12T23:59:59Z' } : null,
        headlessSession: stage === 'Work' ? { status: 'running' } : null,
        pendingApprovals: stage === 'Review' ? [{ id: `ap-${i}` }] : []
      });
    }

    await page.setContent(`
      <!doctype html>
      <html>
      <head>
        <meta charset="utf-8" />
        <style>
          html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #111115; color: #f4f4f5; font-family: -apple-system, sans-serif; }
          #app { display: flex; flex-direction: column; height: 100%; width: 100%; }
          #topbar { height: 36px; display: flex; align-items: center; padding: 0 12px; border-bottom: 1px solid #27272a; }
          #drawer { flex: 1 1 auto; min-height: 0; display: flex; justify-content: flex-end; }
          #panel { width: 820px; height: 100%; display: flex; flex-direction: column; border-left: 1px solid #27272a; }
        </style>
      </head>
      <body>
        <div id="app">
          <div id="topbar"></div>
          <div id="drawer"><div id="panel"></div></div>
        </div>
        <script>
          window.__panelWidth = 820;
          const module = { exports: {} };
          const exports = module.exports;
          ${bundled}
          const renderer = module.exports;
          const panel = document.getElementById('panel');
          const topbar = document.getElementById('topbar');
          const ctx = {
            settings: { get: () => ({ topbarCapsuleMode: 'standard', drawerDefaultExpanded: true }), update: async () => ({ ok: true }) },
            rightSidebar: {
              registerEntry: (cfg) => {
                setTimeout(() => cfg.render(panel, {
                  update: (u) => { if (u?.panelWidth) { window.__panelWidth = u.panelWidth; panel.style.width = u.panelWidth + 'px'; } },
                  close: () => {}
                }), 0);
                return { update: () => {}, dispose: () => {} };
              }
            },
            topbar: { registerSlot: (cfg) => { const el = document.createElement('div'); topbar.appendChild(el); cfg.render(el); return { dispose: () => {} }; } },
            bridge: {
              post: async (ep) => {
                if (ep === '/snapshot') {
                  return { ok: true, repoPath: '/tmp/repo', dataSource: 'github', tasks: ${JSON.stringify(tasks)}, sessions: [], recoveryPoints: [] };
                }
                return { ok: true };
              }
            },
            events: { on: () => () => {} }
          };
          renderer.mount(ctx).then((inst) => { window.__lc = inst; });
        </script>
      </body>
      </html>
    `);

    await page.waitForSelector('[data-tab="gantt"]');
    const ganttDisabled = await page.getAttribute('[data-tab="gantt"]', 'disabled');
    assert.equal(ganttDisabled, null, 'Gantt tab must be enabled in Stage 3');

    await page.click('[data-tab="gantt"]');
    await page.waitForSelector('.agy-lc-gantt-scroll');

    const counts = await page.evaluate(() => ({
      bars: document.querySelectorAll('.agy-lc-gantt-bar').length,
      nowLines: document.querySelectorAll('[data-role="now-line"]').length,
      milestoneLines: document.querySelectorAll('[data-role="milestone-line"]').length,
      depPaths: document.querySelectorAll('.agy-lc-gantt-dep-path').length
    }));
    assert.equal(counts.bars, 12);
    assert.equal(counts.nowLines, 1);
    assert.equal(counts.milestoneLines, 1);
    assert.equal(counts.depPaths, 11);

    // Zoom switch: hour -> week
    await page.click('[data-scale="hour"]');
    const hourWidth = await page.evaluate(() => document.querySelector('.agy-lc-gantt-axis').getBoundingClientRect().width);
    await page.click('[data-scale="week"]');
    const weekWidth = await page.evaluate(() => document.querySelector('.agy-lc-gantt-axis').getBoundingClientRect().width);
    assert.ok(hourWidth > weekWidth, `Expected hourWidth (${hourWidth}) > weekWidth (${weekWidth})`);

    // Short viewport 1024x680 + light color scheme check
    await page.setViewportSize({ width: 1024, height: 680 });
    await page.emulateMedia({ colorScheme: 'light' });
    const geom = await page.evaluate(() => {
      const root = document.querySelector('.agy-lc-root').getBoundingClientRect();
      const scroll = document.querySelector('.agy-lc-gantt-scroll').getBoundingClientRect();
      return {
        rootTop: root.top,
        rootBottom: root.bottom,
        scrollTop: scroll.top,
        scrollBottom: scroll.bottom,
        vh: window.innerHeight,
        docOverflowX: document.documentElement.scrollWidth > window.innerWidth
      };
    });
    assert.ok(geom.rootTop >= 0 && geom.rootBottom <= geom.vh, `Root must fit in 680px viewport: ${JSON.stringify(geom)}`);
    assert.ok(geom.scrollBottom <= geom.vh, 'Gantt scroll area must not overflow viewport height');
    assert.equal(geom.docOverflowX, false, 'Page must not overflow horizontally');

    // Clicking a Gantt bar jumps to Pipeline with that task selected
    await page.click('.agy-lc-gantt-bar[data-task-id="#125"]');
    await page.waitForSelector('.agy-lc-pipeline');
    const selectedTab = await page.getAttribute('[data-tab="pipeline"]', 'aria-selected');
    assert.equal(selectedTab, 'true');
    const selectedTaskVal = await page.evaluate(() => document.querySelector('.agy-lc-pipeline .agy-lc-select')?.value);
    assert.equal(selectedTaskVal, '#125');
  } finally {
    await browser.close();
  }
});
