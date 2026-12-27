'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { PrCiWatcher } = require('../src/pr-ci-watcher');
const { LifecycleEngine } = require('../src/lifecycle-engine');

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
  const host = {
    events: { emit: async (topic, payload) => { events.push({ topic, payload }); } },
    services: {
      async call(_svc, method) {
        if (method === 'listPulls') {
          return { ok: true, pulls: [{ number: 88, title: 'Demo PR', headRefName: 'feat/x', baseRefName: 'main', headRefOid: 'abc' }] };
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
  assert.equal(enqueued.length, 1);
  assert.equal(enqueued[0].role, 'review');
  assert.equal(enqueued[0].runner, 'external');
  assert.equal(enqueued[0].adapterId, 'codex');
  assert.match(enqueued[0].prompt, /READ-ONLY REVIEW CONSTRAINT/);
});
