'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { activate, deactivate } = require('../src/node');
const {
  evaluateNativeApprovalSafety,
  createNativeGuardState
} = require('../src/native-guard');
const {
  detectPermissionDrift,
  alignPermissionSettings
} = require('../src/permission-drift');

test('L2 safety: default disabled blocks everything, allowlist uses strict word boundary, hard blacklist is unbypassable', () => {
  // Default off
  assert.deepEqual(
    evaluateNativeApprovalSafety({ interactionType: 'approvalInteraction' }, {}),
    { allowed: false, reason: 'DISABLED' }
  );

  const settings = {
    nativeAutoApproveEnabled: true,
    nativeAllowInteractionTypes: 'approvalInteraction,readUrlContent',
    nativeAllowCommandPrefixes: 'git status,ls'
  };

  // Allowed safe interaction & safe command
  assert.equal(
    evaluateNativeApprovalSafety({ interactionType: 'approvalInteraction' }, settings).allowed,
    true
  );
  assert.equal(
    evaluateNativeApprovalSafety({ interactionType: 'runCommand', commandLine: 'git status --short' }, settings).allowed,
    true
  );
  assert.equal(
    evaluateNativeApprovalSafety({ interactionType: 'runCommand', commandLine: 'ls -la' }, settings).allowed,
    true
  );

  // Strict lexical boundary: lsblk must NOT match 'ls'
  assert.equal(
    evaluateNativeApprovalSafety({ interactionType: 'runCommand', commandLine: 'lsblk' }, settings).allowed,
    false
  );

  // Host ApprovalQueue record must NEVER be auto-approved
  assert.equal(
    evaluateNativeApprovalSafety({ approvalId: 'apr_1', actionType: 'git.push', interactionType: 'approvalInteraction' }, settings).reason,
    'HOST_APPROVAL_QUEUE_FORBIDDEN'
  );

  // Hard blacklist cannot be bypassed even if user puts 'rm' or 'sudo' in allowlist
  const permissiveSettings = {
    nativeAutoApproveEnabled: true,
    nativeAllowInteractionTypes: 'approvalInteraction,filePermission',
    nativeAllowCommandPrefixes: 'rm,sudo,git push,git reset,ls'
  };
  for (const dangerous of [
    'rm -rf /tmp/foo',
    'sudo ls',
    'git push --force origin main',
    'git reset --hard HEAD~1',
    'ls && rm -rf /',
    'ls; cat /etc/passwd',
    'ls | sh',
    'ls $(whoami)',
    'ls `id`'
  ]) {
    const res = evaluateNativeApprovalSafety({ interactionType: 'runCommand', commandLine: dangerous }, permissiveSettings);
    assert.equal(res.allowed, false, `Expected blocked for: ${dangerous}`);
  }

  // Sensitive paths & outside workspace blocked
  assert.equal(
    evaluateNativeApprovalSafety({ interactionType: 'filePermission', absolutePathUri: 'file:///Users/test/.ssh/id_rsa' }, permissiveSettings).allowed,
    false
  );
  assert.equal(
    evaluateNativeApprovalSafety({ interactionType: 'filePermission', absolutePathUri: 'file:///app/.env.production' }, permissiveSettings).allowed,
    false
  );
  assert.equal(
    evaluateNativeApprovalSafety({ interactionType: 'filePermission', absolutePathUri: 'file:///tmp/out.txt', outsideWorkspace: true }, permissiveSettings).allowed,
    false
  );
});

test('L2 circuit breaker trips at consecutive repeat limit and resets cleanly', () => {
  let now = 1_700_000_000_000;
  const guard = createNativeGuardState({ maxConsecutiveRepeats: 3, windowMs: 60_000, nowFn: () => now });

  assert.equal(guard.canAutoApprove().ok, true);
  assert.equal(guard.recordAutoApprove('cas-1', 'fp-1').tripped, false);
  assert.equal(guard.recordAutoApprove('cas-1', 'fp-1').tripped, false);
  assert.equal(guard.recordAutoApprove('cas-1', 'fp-1').tripped, true);
  assert.equal(guard.canAutoApprove().ok, false);
  assert.equal(guard.getStatus().circuitOpen, true);

  guard.resetCircuit();
  assert.equal(guard.canAutoApprove().ok, true);
  assert.equal(guard.getStatus().circuitOpen, false);
});

test('L2 node integration: default off never calls HandleCascadeUserInteraction; enabled auto-approves safe and trips at limit', async () => {
  const routes = new Map();
  const eventHandlers = new Map();
  const rpcCalls = [];
  let currentSettings = { nativeAutoApproveEnabled: false, nativeCircuitBreakerLimit: 3 };
  let onChangeCb = null;

  const ctx = {
    settings: {
      get: () => currentSettings,
      onChange: async (fn) => {
        onChangeCb = fn;
        return () => { onChangeCb = null; };
      }
    },
    events: {
      on: async (topic, fn) => {
        eventHandlers.set(topic, fn);
        return () => eventHandlers.delete(topic);
      }
    },
    state: { subscribe: async () => () => {} },
    approvals: { list: async () => [], get: async () => null, resolve: async () => null },
    git: { getStatus: async () => ({}), listChanges: async () => ({}), listRecoveryPoints: async () => ({}), restoreRecoveryPoint: async () => ({}) },
    rpc: {
      call: async (method, params) => {
        rpcCalls.push({ method, params });
        if (method === 'GetCascadeTrajectorySteps') {
          return {
            steps: [
              {
                status: 'CORTEX_STEP_STATUS_WAITING',
                sourceTrajectoryStepInfo: { stepIndex: params.cascadeId === 'cas-safe' ? 0 : 0, trajectoryId: 'traj-1' },
                requestedInteraction: { approvalInteraction: { summary: 'Continue' } }
              }
            ]
          };
        }
        return {};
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
    // 1) Default off -> no RPC calls
    await eventHandlers.get('host.task.event')({
      type: 'waiting_approval',
      sessionId: 'cas-safe',
      summary: '等待审批',
      meta: { interactionType: 'approvalInteraction', stepIndex: 0 }
    });
    assert.equal(rpcCalls.length, 0);

    // 2) Enable allowlisted auto-approve -> approves 3 times and trips circuit on 3rd
    currentSettings = {
      nativeAutoApproveEnabled: true,
      nativeAllowInteractionTypes: 'approvalInteraction',
      nativeCircuitBreakerLimit: 3
    };
    onChangeCb(currentSettings);

    for (let i = 0; i < 4; i++) {
      await eventHandlers.get('host.task.event')({
        type: 'waiting_approval',
        sessionId: 'cas-safe',
        summary: '等待审批',
        meta: { interactionType: 'approvalInteraction', stepIndex: 0, fingerprint: 'fp-same' }
      });
    }
    const handleCalls = rpcCalls.filter((c) => c.method === 'HandleCascadeUserInteraction');
    assert.equal(handleCalls.length, 3);

    const statusRes = await routes.get('/approvals/native-guard-status')({});
    assert.equal(statusRes.guard.circuitOpen, true);
    assert.equal(statusRes.guard.totalAutoApproved, 3);
    assert.equal(statusRes.guard.totalBlocked, 1);

    const resetRes = await routes.get('/approvals/native-guard-reset')({});
    assert.equal(resetRes.guard.circuitOpen, false);
  } finally {
    await deactivate();
  }
});

test('L3 permission drift: detects drift, aligns on explicit click with readback, and degrades gracefully on error/empty', async () => {
  // Drift detection
  const drifted = detectPermissionDrift({
    globalPreset: 'AGENT_PERMISSION_PRESET_REQUEST_REVIEW',
    globalArtifactReviewMode: 'ARTIFACT_REVIEW_MODE_ALWAYS'
  });
  assert.equal(drifted.supported, true);
  assert.equal(drifted.drifted, true);
  assert.equal(drifted.items.length, 2);

  // Graceful degradation on null / empty
  assert.equal(detectPermissionDrift(null).supported, false);
  assert.equal(detectPermissionDrift({}).supported, false);

  // Explicit align + readback verification
  let preset = 'AGENT_PERMISSION_PRESET_REQUEST_REVIEW';
  let artifactMode = 'ARTIFACT_REVIEW_MODE_ALWAYS';
  const rpc = {
    call: async (method, params) => {
      if (method === 'GetPermissionSettings') {
        return { globalPreset: preset, globalArtifactReviewMode: artifactMode };
      }
      if (method === 'UpdatePermissionSettings') {
        preset = params.preset;
        artifactMode = params.artifactReviewMode;
        return {};
      }
      throw new Error('unexpected');
    }
  };

  const alignRes = await alignPermissionSettings(rpc);
  assert.equal(alignRes.ok, true);
  assert.equal(alignRes.aligned, true);
  assert.equal(alignRes.before.drifted, true);
  assert.equal(alignRes.after.drifted, false);
});
