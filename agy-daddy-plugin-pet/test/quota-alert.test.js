'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const PLUGIN_ROOT = path.resolve(__dirname, '..');
const HOST_ROOT = process.env.AGY_DADDY_HOST_DIR
  ? path.resolve(process.env.AGY_DADDY_HOST_DIR)
  : path.resolve(PLUGIN_ROOT, '..', 'agy-daddy-host');

const { createMockHostHarness } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));

test('agy-daddy.pet queues quota-alert below approval, updates overlayHandle & state:pet.state@1, and supports dismiss', async () => {
  const harness = createMockHostHarness({
    onRpc(method, body) {
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            'cid-approval': {
              status: 'CASCADE_RUN_STATUS_IDLE',
              stepCount: 2,
              workspaces: [{ workspaceFolderAbsoluteUri: 'file:///work/alpha' }],
              annotations: { title: '审批会话' }
            }
          }
        };
      }
      if (method === 'GetCascadeTrajectorySteps' && body?.cascadeId === 'cid-approval') {
        return {
          steps: [
            { type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'CORTEX_STEP_STATUS_DONE' },
            {
              type: 'CORTEX_STEP_TYPE_RUN_COMMAND',
              status: 'CORTEX_STEP_STATUS_PENDING',
              requestedInteraction: { runCommand: { commandLine: 'rm -rf dist' } }
            }
          ]
        };
      }
      return {};
    }
  });

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });

    const loaded = await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });
    const petSvc = harness.bus.getServiceProxy('pet');

    // Wait for initial trajectory poll to pick up pending approval
    const deadline = Date.now() + 4500;
    let snap = await petSvc.getSnapshot();
    while ((snap.state.attention.pendingApprovals.length || 0) < 1 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 100));
      snap = await petSvc.getSnapshot();
    }
    assert.equal(snap.state.attention.pendingApprovals.length, 1);

    // Publish quota alert via state:quota.alerts@1 -> approval must still outrank quota-alert
    harness.bus.setState('agy-daddy.quota', 'state:quota.alerts@1', {
      alerts: [
        {
          id: 'quota-alert:default|claude|5h|quota_low|warning|1',
          kind: 'quota_low',
          severity: 'warning',
          accountId: 'default',
          accountLabel: '',
          poolId: 'claude',
          poolTitle: 'Claude',
          windowKey: '5h',
          remainingPercent: 18,
          usedPercent: 82,
          threshold: 20,
          countdownText: '2h 15m',
          channels: { pwa: true, web: true, pet: true },
          triggeredAt: 1000
        }
      ],
      updatedAt: 1000
    });

    await new Promise((r) => setTimeout(r, 50));
    snap = await petSvc.getSnapshot();
    assert.equal(snap.state.attention.pendingApprovals.length, 1);
    assert.equal(snap.state.attention.quotaAlerts.length, 1);
    assert.equal(snap.state.attention.activeBubble.kind, 'approval');

    // Dismiss approval -> quota-alert becomes activeBubble with structured fields (no hardcoded Chinese badge)
    const approvalId = snap.state.attention.pendingApprovals[0].id;
    await petSvc.handleInteraction({ action: 'bubble-dismiss', bubbleId: approvalId, source: 'desktop' });
    snap = await petSvc.getSnapshot();
    assert.equal(snap.state.attention.activeBubble.kind, 'quota-alert');
    assert.equal(snap.state.attention.activeBubble.badge, undefined);
    assert.equal(snap.state.attention.activeBubble.poolTitle, 'Claude');
    assert.equal(snap.state.attention.activeBubble.remainingPercent, 18);
    assert.equal(snap.state.attention.activeBubble.threshold, 20);

    // Register mock quota service to verify dismiss write-back
    const dismissedAtQuota = [];
    harness.bus.provideService('agy-daddy.quota', 'quota', {
      dismissAlert: async (body) => {
        dismissedAtQuota.push(typeof body === 'string' ? body : body?.id);
        return { ok: true, dismissed: true, activeAlerts: [] };
      }
    }, { realm: 'node', version: '1.0.0' });

    // Emit critical alert via quota:alert@1 -> critical outranks warning
    harness.bus.emitEvent('agy-daddy.quota', 'quota:alert@1', {
      id: 'quota-alert:default|gemini|5h|quota_low|critical|1',
      kind: 'quota_low',
      severity: 'critical',
      accountId: 'default',
      accountLabel: '',
      poolId: 'gemini',
      poolTitle: 'Gemini',
      windowKey: '5h',
      remainingPercent: 6,
      usedPercent: 94,
      threshold: 10,
      countdownText: '1h 05m',
      channels: { pwa: true, web: true, pet: true },
      triggeredAt: 2000
    });
    await new Promise((r) => setTimeout(r, 50));
    // Dismiss warning so critical becomes active, and verify quota.dismissAlert write-back
    const warnId = 'quota-alert:default|claude|5h|quota_low|warning|1';
    await petSvc.handleInteraction({ action: 'bubble-dismiss', bubbleId: warnId, source: 'desktop' });
    assert.ok(dismissedAtQuota.includes(warnId), 'Expected pet dismiss to call quota.dismissAlert');
    snap = await petSvc.getSnapshot();
    assert.equal(snap.state.attention.activeBubble.severity, 'critical');
    assert.equal(snap.state.attention.activeBubble.badge, undefined);

    const overlayDeadline = Date.now() + 1500;
    let overlayStates = Array.from(harness.overlayManager.backend.states.values());
    while (overlayStates[0]?.bubble?.badge !== '额度告急' && Date.now() < overlayDeadline) {
      await new Promise((r) => setTimeout(r, 50));
      overlayStates = Array.from(harness.overlayManager.backend.states.values());
    }
    assert.ok(overlayStates.length >= 1);
    assert.equal(overlayStates[0]?.bubble?.kind, 'info');
    assert.equal(overlayStates[0]?.bubble?.badge, '额度告急');
    assert.equal(overlayStates[0]?.bubble?.important, true);

    // Switch host locale to en -> desktop overlay badge & summary switch to English
    harness.bus.setState('agy-daddy.host', 'state:host.locale@1', { bcp47: 'en', lang: 'en' });
    const enDeadline = Date.now() + 1500;
    overlayStates = Array.from(harness.overlayManager.backend.states.values());
    while (overlayStates[0]?.bubble?.badge !== 'Quota Critical' && Date.now() < enDeadline) {
      await new Promise((r) => setTimeout(r, 50));
      overlayStates = Array.from(harness.overlayManager.backend.states.values());
    }
    assert.equal(overlayStates[0]?.bubble?.badge, 'Quota Critical');
    assert.ok(String(overlayStates[0]?.bubble?.subtitle || '').includes('6% remaining'));

    // Dismiss critical alert -> writes back to quota & persists in pet-ui.json across plugin restart
    const critId = 'quota-alert:default|gemini|5h|quota_low|critical|1';
    await petSvc.handleInteraction({ action: 'bubble-dismiss', bubbleId: critId, source: 'desktop' });
    assert.ok(dismissedAtQuota.includes(critId));
    snap = await petSvc.getSnapshot();
    assert.equal(
      snap.state.attention.quotaAlerts.some((a) => a.id === critId),
      false
    );

    // Restart pet plugin while state:quota.alerts@1 still holds critId -> must NOT re-pop
    await harness.unloadPlugin('agy-daddy.pet');
    harness.bus.setState('agy-daddy.quota', 'state:quota.alerts@1', {
      alerts: [
        {
          id: critId,
          kind: 'quota_low',
          severity: 'critical',
          accountId: 'default',
          accountLabel: '',
          poolId: 'gemini',
          poolTitle: 'Gemini',
          windowKey: '5h',
          remainingPercent: 6,
          usedPercent: 94,
          threshold: 10,
          countdownText: '1h 05m',
          channels: { pwa: true, web: true, pet: true },
          triggeredAt: 2000
        }
      ],
      updatedAt: 2500
    });
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });
    const petSvcAfterRestart = harness.bus.getServiceProxy('pet');
    const snapAfterRestart = await petSvcAfterRestart.getSnapshot();
    assert.equal(
      snapAfterRestart.state.attention.quotaAlerts.some((a) => a.id === critId),
      false,
      'Dismissed quota alert must stay suppressed across plugin restart'
    );
    assert.ok(loaded);
  } finally {
    await harness.cleanup();
  }
});
