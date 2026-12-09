'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { activate, deactivate } = require('../src/node');

test('node bridge subscribes to host approval events and handles resolve/recovery errors cleanly', async () => {
  const routes = new Map();
  const eventHandlers = new Map();
  const records = new Map();

  const rec1 = {
    approvalId: 'apr_node_1',
    actionType: 'git.push',
    riskLevel: 'high',
    status: 'pending',
    title: 'Push feat/x to origin'
  };
  records.set(rec1.approvalId, rec1);

  const ctx = {
    events: {
      on: async (topic, fn) => {
        eventHandlers.set(topic, fn);
        return () => eventHandlers.delete(topic);
      }
    },
    state: {
      subscribe: async () => () => {}
    },
    approvals: {
      list: async () => Array.from(records.values()),
      get: async (id) => records.get(id) || null,
      resolve: async (id, input) => {
        const existing = records.get(id);
        if (existing.status !== 'pending') {
          const err = new Error('Already resolved');
          err.code = 'APPROVAL_ALREADY_RESOLVED';
          throw err;
        }
        const updated = {
          ...existing,
          status: input.decision,
          resolution: { decision: input.decision, channel: input.channel || 'desktop' }
        };
        records.set(id, updated);
        return updated;
      }
    },
    git: {
      getStatus: async () => ({ ok: true, dirty: false }),
      listChanges: async () => ({ ok: true, files: [] }),
      listRecoveryPoints: async () => ({ ok: true, repoRoot: '/repo', recoveryPoints: [{ id: 'rec_1', kind: 'patch' }] }),
      restoreRecoveryPoint: async () => {
        const err = new Error('Remote changed');
        err.code = 'GIT_RECOVERY_CONFLICT';
        throw err;
      }
    },
    bridge: {
      registerRoute: async (routePath, handler) => {
        routes.set(routePath, handler);
        return () => routes.delete(routePath);
      }
    }
  };

  await activate(ctx);
  try {
    eventHandlers.get('host:approval-requested@1')(rec1);
    const syncRes = await routes.get('/approvals/sync')({ sinceSeq: 0 });
    assert.equal(syncRes.ok, true);
    assert.equal(syncRes.pendingCount, 1);
    assert.equal(syncRes.events.length, 1);
    assert.equal(syncRes.events[0].type, 'requested');

    const resolveRes = await routes.get('/approvals/resolve')({
      approvalId: 'apr_node_1',
      input: { decision: 'approved' }
    });
    assert.equal(resolveRes.ok, true);
    assert.equal(resolveRes.record.status, 'approved');
    assert.equal(resolveRes.record.resolution.channel, 'desktop');

    // Second resolve simulates cross-device collision
    const collisionRes = await routes.get('/approvals/resolve')({
      approvalId: 'apr_node_1',
      input: { decision: 'rejected' }
    });
    assert.equal(collisionRes.ok, false);
    assert.equal(collisionRes.errorCode, 'APPROVAL_ALREADY_RESOLVED');
    assert.equal(collisionRes.currentRecord.status, 'approved');

    // Recovery conflict
    const restoreRes = await routes.get('/git/restore-recovery-point')({ repoPath: '/repo', recoveryId: 'rec_1' });
    assert.equal(restoreRes.ok, false);
    assert.equal(restoreRes.errorCode, 'GIT_RECOVERY_CONFLICT');
  } finally {
    await deactivate();
  }
});
