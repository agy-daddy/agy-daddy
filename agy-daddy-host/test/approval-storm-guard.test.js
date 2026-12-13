'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ApprovalQueue } = require('../src/core/approval-queue');
const { TaskEventMonitor } = require('../src/core/task-event-monitor');
const { createApprovalManager } = require('../../agy-daddy-plugin-telegram/src/approval-handler');

test('ApprovalQueue.request() dedupes identical fingerprint within cooldown window and resumes after window', () => {
  let now = 1_700_000_000_000;
  const dispatched = [];
  const audits = [];
  const queue = new ApprovalQueue({
    dedupeWindowMs: 8000,
    maxPendingPerSession: 10,
    nowFn: () => now,
    notificationManager: { dispatchEvent: async (ev) => dispatched.push(ev) },
    auditLogger: { record: (entry) => audits.push(entry) }
  });

  try {
    const first = queue.request({
      sessionId: 'sess-1',
      actionType: 'git.push',
      title: 'Push feature branch',
      payload: { branch: 'feat/x', remote: 'origin' }
    });
    const dup = queue.request({
      sessionId: 'sess-1',
      actionType: 'git.push',
      title: 'Push feature branch',
      payload: { remote: 'origin', branch: 'feat/x' }
    });

    assert.equal(dup.approvalId, first.approvalId);
    assert.equal(queue.list({ status: 'pending' }).length, 1);
    assert.equal(dispatched.length, 1);
    assert.equal(audits.some((a) => a.outcome === 'deduped'), true);

    now += 8001;
    const afterWindow = queue.request({
      sessionId: 'sess-1',
      actionType: 'git.push',
      title: 'Push feature branch',
      payload: { branch: 'feat/x', remote: 'origin' }
    });
    assert.notEqual(afterWindow.approvalId, first.approvalId);
    assert.equal(queue.list({ status: 'pending' }).length, 2);
    assert.equal(dispatched.length, 2);
  } finally {
    queue.dispose();
  }
});

test('ApprovalQueue.request() enforces per-session pending limit and records audit denial', () => {
  const audits = [];
  const queue = new ApprovalQueue({
    dedupeWindowMs: 0,
    maxPendingPerSession: 2,
    auditLogger: { record: (entry) => audits.push(entry) }
  });

  try {
    queue.request({ sessionId: 'sess-limit', actionType: 'git.push', title: 'Push 1' });
    queue.request({ sessionId: 'sess-limit', actionType: 'git.push', title: 'Push 2' });

    assert.throws(
      () => queue.request({ sessionId: 'sess-limit', actionType: 'git.push', title: 'Push 3' }),
      (err) => err && err.code === 'APPROVAL_SESSION_PENDING_LIMIT'
    );
    assert.equal(
      audits.some((a) => a.outcome === 'denied' && a.reason === 'APPROVAL_SESSION_PENDING_LIMIT'),
      true
    );
  } finally {
    queue.dispose();
  }
});

test('TaskEventMonitor detects approval loop when stepIndex increments with same fingerprint and suppresses notification storm', async () => {
  let now = 1_700_000_000_000;
  let stepSet = [
    { status: 'CORTEX_STEP_STATUS_WAITING', requestedInteraction: { runCommand: { proposedCommandLine: 'ls -la' } } }
  ];
  let stepCount = 1;
  const busEvents = [];
  const notifications = [];

  const monitor = new TaskEventMonitor({
    nowFn: () => now,
    approvalLoopWindowMs: 30_000,
    approvalLoopThreshold: 2,
    bus: { emitEvent: (_src, topic, payload) => busEvents.push({ topic, payload }) },
    notificationManager: { dispatchEvent: async (ev) => notifications.push(ev) },
    rpcTransport: {
      call: async (method) => {
        if (method === 'GetAllCascadeTrajectories') {
          return {
            trajectorySummaries: {
              'cas-loop': {
                status: 'CASCADE_RUN_STATUS_RUNNING',
                stepCount,
                lastModifiedTime: `t-${stepCount}`
              }
            }
          };
        }
        if (method === 'GetCascadeTrajectorySteps') {
          return { steps: stepSet, startIndex: 0 };
        }
        return {};
      }
    }
  });

  // Seed initial state (idle/no pending)
  stepSet = [];
  stepCount = 0;
  await monitor.pollOnce();

  // First waiting approval at step 0
  stepSet = [
    { status: 'CORTEX_STEP_STATUS_WAITING', requestedInteraction: { runCommand: { proposedCommandLine: 'ls -la' } } }
  ];
  stepCount = 1;
  await monitor.pollOnce();
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(busEvents.length, 1);
  assert.equal(busEvents[0].payload.meta.loopDetected, false);
  assert.equal(busEvents[0].payload.meta.repeatCount, 1);
  assert.equal(notifications.length, 1);

  // Retry at step 1 with same command fingerprint -> loop detected & notification suppressed
  now += 2000;
  stepSet = [
    { status: 'CORTEX_STEP_STATUS_DONE' },
    { status: 'CORTEX_STEP_STATUS_WAITING', requestedInteraction: { runCommand: { proposedCommandLine: 'ls -la' } } }
  ];
  stepCount = 2;
  await monitor.pollOnce();
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(busEvents.length, 2);
  assert.equal(busEvents[1].payload.meta.loopDetected, true);
  assert.equal(busEvents[1].payload.meta.repeatCount, 2);
  assert.ok(busEvents[1].payload.meta.fingerprint);
  assert.equal(notifications.length, 1);
});

test('Telegram approval-handler suppresses duplicate native approval cards on stepIndex retry loop', async () => {
  let now = 1_700_000_000_000;
  const sentMessages = [];
  const logs = [];
  const manager = createApprovalManager({
    host: {},
    getClient: () => ({
      sendMessage: async (msg) => {
        sentMessages.push(msg);
        return { ok: true, result: { message_id: sentMessages.length } };
      }
    }),
    getConfig: () => ({ botToken: 'tok', nativeLoopWindowMs: 30_000, nativeLoopThreshold: 2 }),
    nowFn: () => now,
    onLog: (lvl, msg) => logs.push({ lvl, msg })
  });

  const first = await manager.handleNativeApprovalRequested('chat-1', {
    cascadeId: 'cas-tg-1',
    stepIndex: 1,
    interactionType: 'runCommand',
    summary: '等待审批: git status'
  });
  assert.equal(first, true);
  assert.equal(sentMessages.length, 1);

  now += 1000;
  const second = await manager.handleNativeApprovalRequested('chat-1', {
    cascadeId: 'cas-tg-1',
    stepIndex: 2,
    interactionType: 'runCommand',
    summary: '等待审批: git status'
  });
  assert.equal(second, false);
  assert.equal(sentMessages.length, 1);
  assert.equal(logs.some((l) => l.lvl === 'warn'), true);
});
