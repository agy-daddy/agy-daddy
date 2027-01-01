'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { PrCiWatcher } = require('../src/pr-ci-watcher');
const { LifecycleEngine } = require('../src/lifecycle-engine');
const { activate, deactivate } = require('../src/node');

test('PrCiWatcher detects pending->passing/failing transitions, deduplicates per headSha, re-triggers on new SHA, and fires codex_review', async () => {
  let prState = {
    number: 12,
    title: 'Add PR watcher',
    headRefName: 'feat/pr-watch',
    baseRefName: 'main',
    headRefOid: 'sha-111'
  };
  let checkState = { overallState: 'pending', summary: { total: 2, passed: 1, failed: 0, pending: 1, skipped: 0 } };
  const emitted = [];
  const reviewed = [];

  const dataSource = {
    async resolveMode() {
      return { mode: 'github', remote: { fullRepo: 'agy-daddy/demo' } };
    },
    async callGitHubService(method) {
      if (method === 'listPulls') return { ok: true, pulls: [prState] };
      if (method === 'getPullChecks') return { ok: true, ...checkState };
      return { ok: true };
    }
  };

  const watcher = new PrCiWatcher({
    dataSource,
    onCiStateChanged: (p) => emitted.push(p),
    onCiPassingReview: async (p) => reviewed.push(p)
  });

  // Disabled by default
  const skipped = await watcher.pollProject('/repo/demo');
  assert.equal(skipped.skipped, true);

  // Enable codex_review action
  watcher.configureProject('/repo/demo', { enabled: true, action: 'codex_review', reviewAdapterId: 'codex' });

  // 1. Pending -> no event, no review
  const r1 = await watcher.pollProject('/repo/demo');
  assert.equal(r1.events.length, 0);
  assert.equal(reviewed.length, 0);

  // 2. Pending -> passing -> emits event & triggers read-only review once
  checkState = { overallState: 'passing', summary: { total: 2, passed: 2, failed: 0, pending: 0, skipped: 0 } };
  const r2 = await watcher.pollProject('/repo/demo');
  assert.equal(r2.events.length, 1);
  assert.equal(r2.events[0].overallState, 'passing');
  assert.equal(r2.events[0].reviewTriggered, true);
  assert.equal(emitted.length, 1);
  assert.equal(reviewed.length, 1);

  // 3. Re-poll same headSha still passing -> deduplicated
  const r3 = await watcher.pollProject('/repo/demo');
  assert.equal(r3.events.length, 0);
  assert.equal(reviewed.length, 1);

  // 4. New commit SHA failing -> emits failing event, no review
  prState = { ...prState, headRefOid: 'sha-222' };
  checkState = { overallState: 'failing', summary: { total: 2, passed: 1, failed: 1, pending: 0, skipped: 0 } };
  const r4 = await watcher.pollProject('/repo/demo');
  assert.equal(r4.events.length, 1);
  assert.equal(r4.events[0].overallState, 'failing');
  assert.equal(r4.events[0].reviewTriggered, false);
  assert.equal(reviewed.length, 1);

  // 5. New commit SHA turns passing -> triggers review again
  checkState = { overallState: 'passing', summary: { total: 2, passed: 2, failed: 0, pending: 0, skipped: 0 } };
  const r5 = await watcher.pollProject('/repo/demo');
  assert.equal(r5.events.length, 1);
  assert.equal(r5.events[0].reviewTriggered, true);
  assert.equal(reviewed.length, 2);

  watcher.dispose();
});

test('LifecycleEngine wires prWatcher passing event into role=review external read-only session', async (t) => {
  const enqueued = [];
  const events = [];
  const createWtCalls = [];
  const host = {
    events: { emit: async (topic, payload) => { events.push({ topic, payload }); } },
    git: {
      async listWorktrees() {
        return {
          ok: true,
          worktrees: [
            // Stale checkout on same branch name and a prunable match must be ignored
            { path: '/repo/stale-branch', branch: 'refs/heads/feat/x', head: 'oldsha0', exists: true, prunable: false },
            { path: '/repo/prunable', branch: '', head: 'abc1234', exists: false, prunable: true }
          ]
        };
      },
      async createWorktree(params) {
        createWtCalls.push(params);
        return { ok: true, worktreePath: params.worktreePath };
      }
    },
    services: {
      async call(_svc, method) {
        if (method === 'listPulls') {
          return { ok: true, pulls: [{ number: 88, title: 'Demo PR', headRefName: 'feat/x', baseRefName: 'main', headRefOid: 'abc1234' }] };
        }
        if (method === 'getPullChecks') {
          return { ok: true, overallState: 'passing', summary: { total: 1, passed: 1, failed: 0, pending: 0, skipped: 0 } };
        }
        return { ok: true };
      }
    }
  };

  const dataSource = {
    async resolveMode() { return { mode: 'github', remote: { fullRepo: 'agy-daddy/demo' } }; },
    callGitHubService: (method, params) => host.services.call('github', method, params)
  };
  const scheduler = {
    maxConcurrency: 2,
    setConfig() {},
    listSessions: () => [],
    async enqueue(params) {
      enqueued.push(params);
      return { sessionKey: `${params.taskId}:${params.role}`, ...params, status: 'queued' };
    },
    async dispose() {}
  };

  const engine = new LifecycleEngine({ host, dataSource, scheduler });
  t.after(async () => engine.dispose());

  engine.applySettings({ prWatchEnabled: true, prWatchAction: 'codex_review', prWatchReviewAdapterId: 'codex' }, { repoPaths: ['/repo/demo'] });
  await engine.prWatcher.pollProject('/repo/demo');

  assert.equal(events.length, 1);
  assert.equal(events[0].topic, 'lifecycle:pr-ci-changed@1');
  assert.equal(events[0].payload.notification.title, 'PR #88 CI passing');
  assert.equal(createWtCalls.length, 1);
  assert.equal(createWtCalls[0].detach, true);
  assert.equal(createWtCalls[0].startPoint, 'abc1234');
  assert.equal(enqueued.length, 1);
  assert.equal(enqueued[0].role, 'review');
  assert.equal(enqueued[0].mode, 'read-only');
  assert.equal(enqueued[0].worktreePath, createWtCalls[0].worktreePath);
  assert.equal(enqueued[0].runner, 'external');
  assert.equal(enqueued[0].adapterId, 'codex');
  assert.match(enqueued[0].prompt, /READ-ONLY REVIEW CONSTRAINT/);
});

test('PrCiWatcher isolates pollAll errors, persists reviewed keys, and skips PRs without a real headSha', async () => {
  const storageMap = new Map();
  let shouldThrow = true;
  let calls = 0;
  const host = {
    storage: {
      readJson(k) {
        const exists = storageMap.has(k);
        return { ok: true, exists, data: exists ? storageMap.get(k) : null };
      },
      writeJson(k, v) {
        storageMap.set(k, v);
        return { ok: true };
      }
    }
  };
  const dataSource = {
    async resolveMode(repoPath) {
      if (repoPath === '/bad-repo') throw new Error('network down');
      return { mode: 'github', remote: { fullRepo: 'agy-daddy/good' } };
    },
    async callGitHubService(method) {
      if (method === 'listPulls') {
        return {
          ok: true,
          pulls: [
            { number: 1, title: 'No SHA PR', updatedAt: '2026-12-27T00:00:00Z' },
            { number: 2, title: 'Real SHA PR', headRefOid: 'deadbeef' }
          ]
        };
      }
      if (method === 'getPull') return { ok: true, pull: {} };
      if (method === 'getPullChecks') return { ok: true, overallState: 'passing', summary: { total: 1, passed: 1, failed: 0, pending: 0, skipped: 0 } };
      return { ok: true };
    }
  };

  const w1 = new PrCiWatcher({
    host,
    dataSource,
    onCiPassingReview: async () => {
      calls += 1;
      if (shouldThrow) throw new Error('enqueue failed');
    }
  });
  w1.configureProject('/bad-repo', { enabled: true, action: 'codex_review' });
  w1.configureProject('/good-repo', { enabled: true, action: 'codex_review' });

  const first = await w1.pollAll();
  assert.equal(first.find((r) => r.repoPath === '/bad-repo').ok, false);
  assert.equal(first.find((r) => r.repoPath === '/good-repo').ok, false);
  // Failed enqueue must NOT mark deadbeef reviewed
  assert.equal(w1.reviewTriggeredKeys.size, 0);

  shouldThrow = false;
  const second = await w1.pollProject('/good-repo');
  assert.equal(second.events.length, 1);
  assert.equal(second.events[0].number, 2);
  assert.equal(second.events[0].reviewTriggered, true);
  assert.equal(calls, 2);

  // New watcher instance loading persisted state must NOT re-trigger PR #2@deadbeef
  const w2 = new PrCiWatcher({
    host,
    dataSource,
    onCiPassingReview: async () => { calls += 1; }
  });
  w2.configureProject('/good-repo', { enabled: true, action: 'codex_review' });
  const third = await w2.pollProject('/good-repo');
  assert.equal(third.events[0].reviewTriggered, false);
  assert.equal(calls, 2);
});

test('activate syncs PrCiWatcher on host:worktree-sessions-changed@1 even when IssueWatcher is disabled', async (t) => {
  const eventHandlers = new Map();
  let workspaceRepos = [{ repoRoot: '/repo/initial' }];

  const host = {
    settings: {
      get: () => ({ watchEnabled: false, prWatchEnabled: true, prWatchAction: 'notify' }),
      onChange: () => () => {}
    },
    events: {
      on(topic, fn) {
        eventHandlers.set(topic, fn);
        return () => eventHandlers.delete(topic);
      },
      emit: async () => {}
    },
    workspace: {
      async listWorktreeSessions() {
        return workspaceRepos;
      }
    },
    services: { provide: async () => {} }
  };

  t.after(async () => {
    await deactivate();
  });

  const { engine } = await activate(host, { disableMcpBridge: true, pollIntervalMs: 60_000 });
  assert.equal(engine.watcher.defaults.enabled, false);
  assert.equal(engine.prWatcher.defaults.enabled, true);
  assert.equal(engine.prWatcher.projects.has('/repo/initial'), true);
  assert.equal(engine.prWatcher.projects.has('/repo/newly-opened'), false);

  workspaceRepos = [{ repoRoot: '/repo/initial' }, { repoRoot: '/repo/newly-opened' }];
  const wsHandler = eventHandlers.get('host:worktree-sessions-changed@1');
  assert.equal(typeof wsHandler, 'function');
  wsHandler();
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(engine.prWatcher.projects.has('/repo/newly-opened'), true);
  assert.equal(engine.prWatcher.getProjectConfig('/repo/newly-opened').enabled, true);
});
