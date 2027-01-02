'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { ApprovalQueue } = require('../../agy-daddy-host/src/core/approval-queue');
const { HostGitService } = require('../../agy-daddy-host/src/core/git-service');
const { LifecycleDataSource } = require('../src/data-source');
const { IssueWatcher } = require('../src/issue-watcher');
const { activate, deactivate } = require('../src/node');

function makeTempGitRepo(remoteUrl) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-lc-watch-'));
  execFileSync('git', ['init', '-b', 'main', dir], { stdio: 'ignore' });
  execFileSync('git', ['-C', dir, 'config', 'user.email', 'test@example.com'], { stdio: 'ignore' });
  execFileSync('git', ['-C', dir, 'config', 'user.name', 'Test User'], { stdio: 'ignore' });
  fs.writeFileSync(path.join(dir, 'README.md'), '# watch\n', 'utf8');
  execFileSync('git', ['-C', dir, 'add', 'README.md'], { stdio: 'ignore' });
  execFileSync('git', ['-C', dir, 'commit', '-m', 'init'], { stdio: 'ignore' });
  execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', remoteUrl], { stdio: 'ignore' });
  return dir;
}

async function waitForPending(queue, count = 1, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const list = queue.list({ status: 'pending' });
    if (list.length >= count) return list;
    await new Promise((r) => setTimeout(r, 20));
  }
  return queue.list({ status: 'pending' });
}

test('IssueWatcher requests ApprovalQueue confirmation + broadcasts notification; approved starts, rejected/expired fail-closed', async (t) => {
  const repoDir = makeTempGitRepo('https://github.com/agy-daddy/demo.git');
  const notifications = [];
  const queue = new ApprovalQueue({
    notificationManager: {
      dispatchEvent(evt) {
        notifications.push(evt);
        return Promise.resolve();
      }
    }
  });

  t.after(() => {
    queue.dispose();
    fs.rmSync(repoDir, { recursive: true, force: true });
  });

  const issues = [
    {
      number: 101,
      title: 'Auto task approved',
      body: 'Fix bug',
      state: 'open',
      labels: [{ name: 'agy:auto' }],
      author: { login: 'hubo1989' }
    },
    {
      number: 102,
      title: 'Non-allowlisted author',
      body: 'Ignore me',
      state: 'open',
      labels: [{ name: 'agy:auto' }],
      author: { login: 'stranger' }
    }
  ];

  const scopedApprovals = queue.createScopedApi('agy-daddy.lifecycle', {
    permissions: ['approvals:request'],
    trustLevel: 'T0'
  });

  const host = {
    approvals: scopedApprovals,
    services: {
      async call(_svc, method) {
        if (method === 'getAuthStatus') return { ok: true, mode: 'gh', login: 'hubo1989' };
        if (method === 'listIssues') return { ok: true, issues };
        return { ok: true };
      }
    }
  };

  const startedTasks = [];
  const ds = new LifecycleDataSource({ host });
  const watcher = new IssueWatcher({
    host,
    dataSource: ds,
    onApprovedTask: async ({ issue }) => {
      startedTasks.push(issue.id);
      return { ok: true };
    }
  });
  t.after(() => watcher.dispose());

  watcher.configureProject(repoDir, {
    enabled: true,
    requireConfirmation: true,
    requiredLabel: 'agy:auto',
    ttlMs: 5000
  });

  // Start pollProject and approve the pending request asynchronously
  const pollPromise = watcher.pollProject(repoDir);
  const pending = await waitForPending(queue, 1);
  assert.equal(pending.length, 1);
  assert.equal(pending[0].actionType, 'lifecycle.autoCode');
  assert.equal(notifications.some((n) => n.type === 'waiting_approval'), true);

  queue.resolve(pending[0].approvalId, { decision: 'approved', actor: 'hubert' });
  const pollRes = await pollPromise;
  assert.equal(pollRes.triggered.length, 1);
  assert.equal(pollRes.triggered[0].started, true);
  assert.deepEqual(startedTasks, ['#101']);

  // Now test rejection & timeout fail-closed
  issues.push({
    number: 103,
    title: 'Rejected task',
    body: 'Nope',
    state: 'open',
    labels: [{ name: 'agy:auto' }],
    author: { login: 'hubo1989' }
  });
  const pollReject = watcher.pollProject(repoDir);
  const pending2 = await waitForPending(queue, 1);
  assert.equal(pending2.length, 1);
  queue.resolve(pending2[0].approvalId, { decision: 'rejected', actor: 'hubert' });
  const rejectRes = await pollReject;
  assert.equal(rejectRes.triggered[0].started, false);
  assert.equal(rejectRes.triggered[0].status, 'rejected');
  assert.deepEqual(startedTasks, ['#101']);

  // Timeout fail-closed
  watcher.configureProject(repoDir, { ttlMs: 40 });
  issues.push({
    number: 104,
    title: 'Timeout task',
    body: 'Expire',
    state: 'open',
    labels: [{ name: 'agy:auto' }],
    author: { login: 'hubo1989' }
  });
  const timeoutRes = await watcher.pollProject(repoDir);
  assert.equal(timeoutRes.triggered[0].started, false);
  assert.equal(timeoutRes.triggered[0].status, 'expired');
  assert.deepEqual(startedTasks, ['#101']);
});

test('activate initializes IssueWatcher from settings and host.settings.onChange dynamically enables, updates, and disables watcher', async (t) => {
  const repoDir = makeTempGitRepo('https://github.com/agy-daddy/demo.git');
  const queue = new ApprovalQueue();
  const gitService = new HostGitService({ approvalQueue: queue, recoveryDir: path.join(repoDir, '.recovery-tmp') });

  t.after(async () => {
    await deactivate();
    queue.dispose();
    fs.rmSync(repoDir, { recursive: true, force: true });
  });

  const issues = [
    {
      number: 201,
      title: 'Custom label issue',
      body: 'Body 201',
      state: 'open',
      labels: [{ name: 'custom:auto' }],
      author: { login: 'hubo1989' }
    },
    {
      number: 202,
      title: 'Default label issue',
      body: 'Body 202',
      state: 'open',
      labels: [{ name: 'agy:auto' }],
      author: { login: 'hubo1989' }
    }
  ];

  let currentSettings = {
    maxConcurrency: 2,
    watchEnabled: true,
    watchRequireConfirmation: true,
    watchLabel: 'custom:auto'
  };
  let settingsListener = null;
  let wsEventListener = null;

  const host = {
    git: gitService.createScopedApi('agy-daddy.lifecycle', { permissions: ['git:read', 'git:write'] }),
    approvals: queue.createScopedApi('agy-daddy.lifecycle', { permissions: ['approvals:request'], trustLevel: 'T0' }),
    settings: {
      get: () => currentSettings,
      onChange: (fn) => {
        settingsListener = fn;
        return () => { settingsListener = null; };
      }
    },
    events: {
      emit: async () => {},
      on: (topic, fn) => {
        if (topic === 'host:worktree-sessions-changed@1') wsEventListener = fn;
        return () => {
          if (topic === 'host:worktree-sessions-changed@1') wsEventListener = null;
        };
      }
    },
    workspace: {
      async listWorktreeSessions() {
        return {
          items: [{ id: 'ws-1', repoRoot: repoDir, worktreePath: repoDir, status: 'idle' }],
          count: 1
        };
      }
    },
    services: {
      async provide() {},
      async call(_svc, method, args) {
        assert.ok(Array.isArray(args), 'services.call args must be an array');
        const params = args[0] || {};
        if (method === 'getAuthStatus') return { ok: true, value: { ok: true, mode: 'gh', login: 'hubo1989' } };
        if (method === 'listIssues') return { ok: true, value: { ok: true, issues } };
        if (method === 'getIssue') {
          const found = issues.find((i) => i.number === Number(params.number));
          return { ok: true, value: { ok: true, issue: found } };
        }
        return { ok: true, value: { ok: true } };
      }
    }
  };

  // 1. Activate with watchEnabled=true and custom watchLabel
  const { engine } = await activate(host, {
    disableMcpBridge: true,
    cliCommand: process.execPath,
    pollIntervalMs: 60_000
  });

  const cfgAtStart = engine.watcher.getProjectConfig(repoDir);
  assert.equal(cfgAtStart.enabled, true);
  assert.equal(cfgAtStart.requireConfirmation, true);
  assert.equal(cfgAtStart.requiredLabel, 'custom:auto');
  assert.ok(engine.watcher._timer !== null);

  // Stub startTask so we don't spawn a real headless CLI during watcher trigger assertion
  const started = [];
  engine.startTask = async ({ repoPath, taskId, startHeadless }) => {
    started.push({ repoPath, taskId, startHeadless });
    return { ok: true, taskId };
  };

  // pollAll should only match #201 (custom:auto), NOT #202 (agy:auto), and require confirmation
  const poll1Promise = engine.watcher.pollAll();
  const pending1 = await waitForPending(queue, 1);
  assert.equal(pending1.length, 1);
  assert.equal(pending1[0].payload.taskId, '#201');
  queue.resolve(pending1[0].approvalId, { decision: 'approved', actor: 'hubert' });
  const poll1Res = await poll1Promise;
  assert.equal(poll1Res.length, 1);
  assert.equal(poll1Res[0].triggered.length, 1);
  assert.equal(poll1Res[0].triggered[0].taskId, '#201');
  assert.deepEqual(started.map((s) => s.taskId), ['#201']);

  // 2. Runtime settings change: disable watcher -> project disabled & timer cleared
  assert.equal(typeof settingsListener, 'function');
  currentSettings = {
    ...currentSettings,
    watchEnabled: false
  };
  settingsListener(currentSettings);
  assert.equal(engine.watcher.getProjectConfig(repoDir).enabled, false);
  assert.equal(engine.watcher._timer, null);

  const skippedRes = await engine.watcher.pollProject(repoDir);
  assert.equal(skippedRes.skipped, true);
  assert.equal(skippedRes.reason, 'watcher_disabled');

  // 3. Runtime settings change: re-enable with empty watchLabel (author-only) & watchRequireConfirmation=false
  // Also preserve per-project allowAuthors when settings change
  engine.watcher.configureProject(repoDir, { allowAuthors: ['maintainer'] });
  currentSettings = {
    ...currentSettings,
    watchEnabled: true,
    watchRequireConfirmation: false,
    watchLabel: ''
  };
  settingsListener(currentSettings);
  await new Promise((r) => setTimeout(r, 20));

  const cfgAfterUpdate = engine.watcher.getProjectConfig(repoDir);
  assert.equal(cfgAfterUpdate.enabled, true);
  assert.equal(cfgAfterUpdate.requireConfirmation, false);
  assert.equal(cfgAfterUpdate.requiredLabel, '');
  assert.deepEqual(cfgAfterUpdate.allowAuthors, ['maintainer']);
  assert.ok(engine.watcher._timer !== null);

  // Now #202 (previously skipped by label filter) matches without confirmation
  const poll2Res = await engine.watcher.pollAll();
  assert.equal(poll2Res[0].triggered.length, 1);
  assert.equal(poll2Res[0].triggered[0].taskId, '#202');
  assert.equal(poll2Res[0].triggered[0].started, true);
  assert.deepEqual(started.map((s) => s.taskId), ['#201', '#202']);

  // 4. deactivate cleans up timer and listeners
  await deactivate();
  assert.equal(engine.watcher._timer, null);
  assert.equal(settingsListener, null);
  assert.equal(wsEventListener, null);
});

test('activate defaults watchEnabled=false safely and enables watcher when toggled on via host.settings.onChange', async (t) => {
  const repoDir = makeTempGitRepo('https://github.com/agy-daddy/demo.git');
  t.after(async () => {
    await deactivate();
    fs.rmSync(repoDir, { recursive: true, force: true });
  });

  let settingsListener = null;
  let workspaceRepos = [];
  const host = {
    settings: {
      get: () => ({ maxConcurrency: 2, watchEnabled: false, watchRequireConfirmation: true, watchLabel: 'agy:auto' }),
      onChange: (fn) => {
        settingsListener = fn;
        return () => { settingsListener = null; };
      }
    },
    workspace: {
      async listWorktreeSessions() {
        return {
          items: workspaceRepos.map((r, idx) => ({ id: `ws-${idx}`, repoRoot: r, worktreePath: r, status: 'idle' })),
          count: workspaceRepos.length
        };
      }
    },
    services: {
      async provide() {},
      async call() { return { ok: true }; }
    }
  };

  const { engine } = await activate(host, { disableMcpBridge: true, pollIntervalMs: 60_000 });
  assert.equal(engine.watcher.getProjectConfig(repoDir).enabled, false);
  assert.equal(engine.watcher._timer, null);

  // Later workspace opens a repo and user turns watchEnabled ON in settings
  workspaceRepos = [repoDir];
  settingsListener({
    maxConcurrency: 2,
    watchEnabled: true,
    watchRequireConfirmation: true,
    watchLabel: 'auto-fix'
  });
  await new Promise((r) => setTimeout(r, 30));

  const cfg = engine.watcher.getProjectConfig(repoDir);
  assert.equal(cfg.enabled, true);
  assert.equal(cfg.requireConfirmation, true);
  assert.equal(cfg.requiredLabel, 'auto-fix');
  assert.ok(engine.watcher._timer !== null);

  await deactivate();
  assert.equal(engine.watcher._timer, null);
});
