'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  LifecycleEngine,
  extractLinkedIssueNumbers,
  branchMatchesIssue,
  deriveTaskStage
} = require('../src/lifecycle-engine');
const { activate, deactivate } = require('../src/node');
const { normalizePullItem } = require('../../agy-daddy-plugin-github/src/normalizer');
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

function createTempGitRepo(remoteUrl = 'https://github.com/agy-daddy/agy-daddy.git', branch = 'main') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-lc-vis-'));
  execFileSync('git', ['init', '-b', branch, dir], { stdio: 'ignore' });
  execFileSync('git', ['-C', dir, 'config', 'user.email', 'test@example.com'], { stdio: 'ignore' });
  execFileSync('git', ['-C', dir, 'config', 'user.name', 'Test'], { stdio: 'ignore' });
  fs.writeFileSync(path.join(dir, 'README.md'), '# test\n', 'utf8');
  execFileSync('git', ['-C', dir, 'add', '.'], { stdio: 'ignore' });
  execFileSync('git', ['-C', dir, 'commit', '-m', 'init'], { stdio: 'ignore' });
  if (remoteUrl) {
    execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', remoteUrl], { stdio: 'ignore' });
  }
  return dir;
}

test('extractLinkedIssueNumbers, branchMatchesIssue, normalizePullItem, and deriveTaskStage support Refs/Closes and external agents', () => {
  const normalized = normalizePullItem({
    number: 348,
    title: 'feat(sidebar): group sessions',
    body: 'Implements sidebar changes.\n\nRefs #345\nCloses agy-daddy/agy-daddy#344',
    state: 'OPEN',
    headRefName: 'feat/sidebar-group',
    closingIssuesReferences: [{ number: 345 }, { number: 346 }]
  });
  assert.deepEqual(normalized.closingIssueNumbers, [345, 346]);

  const linked = extractLinkedIssueNumbers(normalized);
  assert.ok(linked.includes(344));
  assert.ok(linked.includes(345));
  assert.ok(linked.includes(346));

  assert.equal(branchMatchesIssue('feat/issue-345', 345), true);
  assert.equal(branchMatchesIssue('fix/issue-345-followup', 345), true);
  assert.equal(branchMatchesIssue('feat/issue-3450', 345), false);

  // Running external agent keeps stage in Work even if worktree is dirty
  assert.equal(deriveTaskStage({ state: 'open' }, {
    worktree: { path: '/wt' },
    worktreeDirty: true,
    externalSession: { status: 'running' }
  }), 'Work');

  // Completed external agent transitions to Review
  assert.equal(deriveTaskStage({ state: 'open' }, {
    worktree: { path: '/wt' },
    worktreeDirty: false,
    externalSession: { status: 'completed' }
  }), 'Review');
});

test('resolveSnapshotContext prioritizes active session repo, then running external agent repo, and remembers explicit selection', async (t) => {
  const repoA = createTempGitRepo('https://github.com/org/aaa-other.git');
  const repoB = createTempGitRepo('https://github.com/agy-daddy/agy-daddy.git');
  t.after(() => {
    fs.rmSync(repoA, { recursive: true, force: true });
    fs.rmSync(repoB, { recursive: true, force: true });
  });

  let extSessions = [];
  const wsItems = [
    { repoRoot: repoA, worktreePath: repoA, sessionId: 'sess-a', sessionIds: ['sess-a'], status: 'idle' },
    { repoRoot: repoB, worktreePath: repoB, sessionId: 'sess-b', sessionIds: ['sess-b', 'sess-b-secondary'], status: 'idle' }
  ];

  const host = {
    workspace: {
      async listWorktreeSessions() {
        return { items: wsItems };
      }
    },
    agents: {
      async listSessions() {
        return extSessions;
      }
    }
  };

  const engine = new LifecycleEngine({ host });
  t.after(async () => engine.dispose());

  // 1. Active window sessionId selects repoB even though repoA appears first (both winner and non-winner sessionIds)
  const ctx1 = await engine.resolveSnapshotContext({ sessionId: 'sess-b' });
  assert.equal(ctx1.activeRepoPath, repoB);
  assert.equal(ctx1.repoPaths.length, 2);

  const ctx1Secondary = await engine.resolveSnapshotContext({ sessionId: 'sess-b-secondary' });
  assert.equal(ctx1Secondary.activeRepoPath, repoB);

  // 2. Without sessionId, running external agent in repoB selects repoB
  extSessions = [{ sessionId: 'ext-1', adapterId: 'codex', cwd: repoB, status: 'running' }];
  const ctx2 = await engine.resolveSnapshotContext({});
  assert.equal(ctx2.activeRepoPath, repoB);

  // 3. Explicit user selection of repoA sticks for subsequent calls without sessionId
  const ctx3 = await engine.resolveSnapshotContext({ repoPath: repoA });
  assert.equal(ctx3.activeRepoPath, repoA);
  const ctx4 = await engine.resolveSnapshotContext({});
  assert.equal(ctx4.activeRepoPath, repoA);
});

test('listTasks aggregates non-standard PR↔Issue links, standalone open PRs, unmatched worktrees, and external agent sessions', async (t) => {
  const repoDir = createTempGitRepo('https://github.com/agy-daddy/agy-daddy.git', 'feat/slim-plugin-settings-ui');
  const wt345 = path.join(os.tmpdir(), `agy-lc-wt345-${Date.now()}`);
  const wtGrants = path.join(os.tmpdir(), `agy-lc-wtgrants-${Date.now()}`);
  fs.mkdirSync(wt345, { recursive: true });
  fs.mkdirSync(wtGrants, { recursive: true });
  t.after(() => {
    fs.rmSync(repoDir, { recursive: true, force: true });
    fs.rmSync(wt345, { recursive: true, force: true });
    fs.rmSync(wtGrants, { recursive: true, force: true });
  });

  const host = {
    git: {
      async listWorktrees() {
        return {
          worktrees: [
            { path: repoDir, branch: 'refs/heads/feat/slim-plugin-settings-ui', isMain: true, exists: true },
            { path: wt345, branch: 'refs/heads/feat/sidebar-group-session', isMain: false, exists: true },
            { path: wtGrants, branch: 'refs/heads/feat/host-fs-grants', isMain: false, exists: true }
          ]
        };
      },
      async getStatus({ repoPath }) {
        return { dirty: repoPath === wtGrants };
      }
    },
    workspace: {
      async listWorktreeSessions() {
        return {
          items: [
            { repoRoot: repoDir, worktreePath: repoDir, sessionId: 'gui-main', status: 'running' },
            { repoRoot: repoDir, worktreePath: wt345, sessionId: 'gui-345', status: 'idle' }
          ]
        };
      }
    },
    agents: {
      async listSessions() {
        return [
          {
            sessionId: 'codex-1',
            adapterId: 'codex',
            adapterName: 'Codex',
            cwd: wtGrants,
            status: 'running',
            title: 'Implement host FS grants',
            summary: 'Editing host-fs-grants UI'
          },
          {
            sessionId: 'claude-old',
            adapterId: 'claude-code',
            adapterName: 'Claude Code',
            cwd: repoDir,
            status: 'stopped'
          }
        ];
      }
    },
    approvals: {
      async list() {
        return [];
      }
    },
    services: {
      async call(_svc, method, args) {
        assert.ok(Array.isArray(args), 'services.call args must be an array');
        if (method === 'listIssues') {
          return {
            ok: true,
            value: {
              ok: true,
              issues: [
                { number: 345, title: 'Sidebar group session', state: 'OPEN' }
              ]
            }
          };
        }
        if (method === 'listPulls') {
          return {
            ok: true,
            value: {
              ok: true,
              pulls: [
                {
                  number: 348,
                  title: 'feat(sidebar): group sessions',
                  body: 'Refs #345',
                  state: 'OPEN',
                  headRefName: 'feat/sidebar-group-session'
                },
                {
                  number: 342,
                  title: 'feat(ui): slim plugin settings UI',
                  body: 'Standalone PR without issue',
                  state: 'OPEN',
                  headRefName: 'feat/slim-plugin-settings-ui'
                }
              ]
            }
          };
        }
        return { ok: true, value: { ok: true } };
      }
    }
  };

  const engine = new LifecycleEngine({ host });
  t.after(async () => engine.dispose());

  const res = await engine.listTasks({ repoPath: repoDir });
  assert.equal(res.ok, true);
  assert.equal(res.externalSessions.length, 1);
  assert.equal(res.externalSessions[0].sessionId, 'codex-1');

  // 1. Issue #345 matched PR #348 via Refs #345 AND matched non-standard branch worktree wt345
  const t345 = res.tasks.find((x) => x.id === '#345');
  assert.ok(t345);
  assert.equal(t345.pull?.number, 348);
  assert.equal(t345.worktreePath, wt345);
  assert.equal(t345.stage, 'Ship');

  // 2. Standalone PR #342 surfaced as kind=pull in Ship and attached to main worktree
  const tPr342 = res.tasks.find((x) => x.id === 'pr-342');
  assert.ok(tPr342);
  assert.equal(tPr342.kind, 'pull');
  assert.equal(tPr342.stage, 'Ship');
  assert.equal(tPr342.worktreePath, repoDir);
  assert.equal(tPr342.isMainWorktree, true);

  // 3. Unmatched worktree wtGrants surfaced as kind=worktree with running Codex external session in Work
  const tGrants = res.tasks.find((x) => x.kind === 'worktree' && x.worktreePath === wtGrants);
  assert.ok(tGrants);
  assert.equal(tGrants.externalSession?.adapterId, 'codex');
  assert.equal(tGrants.externalSession?.status, 'running');
  assert.equal(tGrants.stage, 'Work');
});

test('/snapshot bridge route passes sessionId selection and returns externalSessions + tasksError', async (t) => {
  const repoA = createTempGitRepo('https://github.com/org/first.git');
  const repoB = createTempGitRepo('https://github.com/org/second.git');
  t.after(() => {
    fs.rmSync(repoA, { recursive: true, force: true });
    fs.rmSync(repoB, { recursive: true, force: true });
  });

  const routes = new Map();
  const host = {
    settings: { get: () => ({ watchEnabled: false }), onChange: () => () => {} },
    events: { on: () => () => {}, emit: () => {} },
    state: { set: async () => {} },
    services: {
      provide: async () => {},
      call: async () => {
        const err = new Error('GitHub auth missing');
        err.code = 'GITHUB_SERVICE_UNAVAILABLE';
        throw err;
      }
    },
    workspace: {
      async listWorktreeSessions() {
        return {
          items: [
            { repoRoot: repoA, worktreePath: repoA, sessionId: 'win-a', status: 'idle' },
            { repoRoot: repoB, worktreePath: repoB, sessionId: 'win-b', status: 'running' }
          ]
        };
      }
    },
    agents: {
      async listSessions() {
        return [{ sessionId: 'pi-1', adapterId: 'pi', adapterName: 'Pi', cwd: repoB, status: 'running' }];
      }
    },
    bridge: {
      registerRoute: async (route, handler) => {
        routes.set(route, handler);
        return () => routes.delete(route);
      }
    }
  };

  await activate(host);
  t.after(async () => deactivate());

  const snapshotHandler = routes.get('/snapshot');
  assert.equal(typeof snapshotHandler, 'function');

  const res = await snapshotHandler({ body: { sessionId: 'win-b' } });
  assert.equal(res.ok, true);
  assert.equal(res.repoPath, repoB);
  assert.equal(res.repoPaths.length, 2);
  assert.equal(res.externalSessions.length, 1);
  assert.equal(res.tasksError?.code, 'GITHUB_SERVICE_UNAVAILABLE');
});

test('Lifecycle UI renders repo switcher, tasksError banner, standalone PR/worktree cards, and external agent badges', async (t) => {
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
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    await page.setContent(`<!doctype html>
<html lang="zh-CN" data-agy-theme="dark">
<head><meta charset="utf-8"><style>
html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: #111114; color: #f4f4f5; font-family: -apple-system, sans-serif; }
#drawer-shell { position: fixed; top: 20px; right: 20px; bottom: 20px; width: 820px; display: flex; flex-direction: column; }
</style></head>
<body><div id="drawer-shell"></div></body>
</html>`);

    const out = await page.evaluate(async (code) => {
      const mod = { exports: {} };
      const fn = new Function('module', 'exports', code);
      fn(mod, mod.exports);

      const snapshotPayloads = [];
      const repoA = '/Volumes/external/lkl/PMStudio';
      const repoB = '/Volumes/external/Projects/agy-daddy';

      let activeDomSessionId = 'sess-agy';
      const ctx = {
        hostDom: {
          getSessionId: () => activeDomSessionId
        },
        settings: {
          get: () => ({ drawerDefaultExpanded: true, maxConcurrency: 2, watchEnabled: false }),
          update: async () => {},
          onChange: () => () => {}
        },
        topbar: { setAvailable: () => {}, registerUnit: () => () => {}, updateUnit: () => {} },
        rightSidebar: {
          registerEntry: (def) => {
            const cleanup = def.render(document.getElementById('drawer-shell'), { update: () => {}, close: () => {} });
            return { update: () => {}, toggle: () => {}, dispose: () => cleanup?.() };
          }
        },
        bridge: {
          post: async (url, payload) => {
            if (url === '/snapshot') {
              snapshotPayloads.push(payload);
              const active = payload.repoPath || repoB;
              if (active === repoA) {
                return {
                  ok: true,
                  repoPath: repoA,
                  repoPaths: [repoA, repoB],
                  tasks: [],
                  sessions: [],
                  externalSessions: [],
                  maxConcurrency: 2,
                  watcher: { enabled: false },
                  tasksError: { code: 'GITHUB_SERVICE_UNAVAILABLE', message: 'GitHub unavailable' },
                  recoveryPoints: []
                };
              }
              return {
                ok: true,
                repoPath: repoB,
                repoPaths: [repoA, repoB],
                dataSource: 'github',
                repo: 'agy-daddy/agy-daddy',
                sessions: [{ taskId: '#345', status: 'running' }],
                externalSessions: [{ sessionId: 'ext-codex', adapterId: 'codex', adapterName: 'Codex', status: 'running' }],
                maxConcurrency: 2,
                watcher: { enabled: false },
                recoveryPoints: [],
                tasks: [
                  {
                    id: 'pr-342',
                    kind: 'pull',
                    title: 'feat(ui): slim plugin settings UI',
                    stage: 'Ship',
                    branch: 'feat/slim-plugin-settings-ui',
                    worktreePath: repoB,
                    isMainWorktree: true,
                    pull: { number: 342, state: 'OPEN' }
                  },
                  {
                    id: 'wt-host-fs-grants',
                    kind: 'worktree',
                    title: 'feat/host-fs-grants',
                    stage: 'Work',
                    branch: 'feat/host-fs-grants',
                    worktreePath: '/Volumes/external/worktrees/agy-daddy-ws-grants',
                    externalSession: {
                      sessionId: 'ext-codex',
                      adapterId: 'codex',
                      adapterName: 'Codex',
                      status: 'running',
                      summary: 'Running unit tests for host-fs-grants'
                    }
                  }
                ]
              };
            }
            return { ok: true };
          }
        },
        events: { on: () => () => {} },
        state: { get: () => ({ locale: 'zh-CN' }), subscribe: () => () => {} }
      };

      const inst = await mod.exports.mount(ctx);
      await new Promise((r) => setTimeout(r, 40));

      const shell = document.getElementById('drawer-shell');
      const repoSelect = shell.querySelector('[data-action="select-repo"]');
      const initialRepo = repoSelect?.value || '';
      const initialText = shell.textContent || '';
      const concurrencyText = shell.querySelector('[data-testid="concurrency-indicator"]')?.textContent || '';

      // Click worktree card to open pipeline and verify external agent KV rows
      shell.querySelector('[data-task-id="wt-host-fs-grants"]').click();
      await new Promise((r) => setTimeout(r, 20));
      const pipelineText = shell.textContent || '';

      // Switch repository via dropdown to repoA and verify tasksError banner surfaces
      const selectAfter = shell.querySelector('[data-action="select-repo"]');
      selectAfter.value = repoA;
      selectAfter.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 40));

      const errorBannerText = shell.querySelector('[role="alert"]')?.textContent || '';
      const switchedRepo = shell.querySelector('[data-action="select-repo"]')?.value || '';

      // Switching Antigravity conversation clears manual repo selection and follows the new session's repo
      activeDomSessionId = 'sess-agy-new';
      window.dispatchEvent(new Event('popstate'));
      await new Promise((r) => setTimeout(r, 40));
      const followedRepoAfterSessionSwitch = shell.querySelector('[data-action="select-repo"]')?.value || '';
      const payloadAfterSessionSwitch = snapshotPayloads[snapshotPayloads.length - 1];

      inst.dispose();
      return {
        snapshotPayloads,
        initialRepo,
        initialText,
        concurrencyText,
        pipelineText,
        errorBannerText,
        switchedRepo,
        followedRepoAfterSessionSwitch,
        payloadAfterSessionSwitch,
        repoA,
        repoB
      };
    }, bundledCode);

    assert.equal(out.snapshotPayloads[0]?.sessionId, 'sess-agy');
    assert.equal(out.initialRepo, out.repoB);
    assert.match(out.initialText, /PR #342/);
    assert.match(out.initialText, /Codex · 运行中/);
    assert.match(out.concurrencyText, /2\/2/);
    assert.match(out.pipelineText, /外部 Agent/);
    assert.match(out.pipelineText, /Running unit tests for host-fs-grants/);
    assert.equal(out.switchedRepo, out.repoA);
    assert.equal(out.followedRepoAfterSessionSwitch, out.repoB);
    assert.equal(out.payloadAfterSessionSwitch?.sessionId, 'sess-agy-new');
    assert.equal(out.payloadAfterSessionSwitch?.repoPath, undefined);
    assert.match(out.errorBannerText, /agy-daddy\.github/);
  } finally {
    await browser.close();
  }
});
