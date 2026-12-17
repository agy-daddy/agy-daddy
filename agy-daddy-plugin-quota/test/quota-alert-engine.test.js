'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeAlertSettings,
  createQuotaAlertEngine
} = require('../src/quota-alert-engine');
const { activate, deactivate } = require('../src/node');

function makePoolSnapshot({
  remainingFraction = 0.5,
  weeklyFraction = 0.8,
  resetTime = '2026-12-16T00:00:00Z',
  weeklyResetTime = '2026-12-22T00:00:00Z',
  accounts = null,
  localShare = null,
  backoff = null,
  source = 'rpc',
  ok = true,
  cliStatus = null
} = {}) {
  return {
    ok,
    source,
    backoff,
    cliStatus,
    activeAccountKey: 'hubo@example.com',
    updatedAt: 1700000000000,
    pools: [
      {
        id: 'shared_gemini_main',
        title: 'Gemini Main Pool',
        fiveHourBucket: {
          remainingFraction,
          resetTime,
          resetTimeText: '12:00',
          countdownText: '2h 0m',
          hasQuota: true
        },
        weeklyBucket: {
          remainingFraction: weeklyFraction,
          resetTime: weeklyResetTime,
          resetTimeText: 'Dec 22',
          countdownText: '5d 0h',
          hasQuota: true
        }
      }
    ],
    ...(accounts ? { accounts } : {}),
    ...(localShare ? { localShare } : {})
  };
}

test('normalizeAlertSettings clamps thresholds and enforces critical <= warn', () => {
  const def = normalizeAlertSettings();
  assert.equal(def.enableQuotaAlerts, true);
  assert.equal(def.quotaAlertWarnThreshold, 20);
  assert.equal(def.quotaAlertCriticalThreshold, 10);
  assert.equal(def.quotaAlertIncludeLocalShare, true);
  assert.equal(def.quotaAlertNotifyPwa, true);
  assert.equal(def.quotaAlertNotifyWeb, true);
  assert.equal(def.quotaAlertNotifyPet, true);

  const clamped = normalizeAlertSettings({
    quotaAlertWarnThreshold: 15,
    quotaAlertCriticalThreshold: 30,
    quotaAlertNotifyPwa: false
  });
  assert.equal(clamped.quotaAlertWarnThreshold, 15);
  assert.equal(clamped.quotaAlertCriticalThreshold, 15);
  assert.equal(clamped.quotaAlertNotifyPwa, false);
  assert.equal(clamped.quotaAlertNotifyWeb, true);
});

test('quota-alert-engine: threshold, same-cycle dedup, escalation, hysteresis recovery, and new reset cycle', () => {
  const engine = createQuotaAlertEngine();
  const settings = {
    enableQuotaAlerts: true,
    quotaAlertWarnThreshold: 20,
    quotaAlertCriticalThreshold: 10
  };

  // 1. Healthy (50%) -> 0 alerts
  let res = engine.evaluate(makePoolSnapshot({ remainingFraction: 0.5 }), settings, { nowMs: 1000 });
  assert.equal(res.emitted.length, 0);
  assert.equal(res.activeAlerts.length, 0);

  // 2. Drops to 18% -> triggers warning once
  res = engine.evaluate(makePoolSnapshot({ remainingFraction: 0.18 }), settings, { nowMs: 2000 });
  assert.equal(res.emitted.length, 1);
  assert.equal(res.emitted[0].severity, 'warning');
  assert.equal(res.emitted[0].kind, 'quota_low');
  assert.equal(res.emitted[0].windowKey, '5h');
  assert.equal(res.emitted[0].remainingPercent, 18);
  assert.equal(res.activeAlerts.length, 1);

  // 3. Same cycle polling at 16% -> deduped (0 emitted, still active)
  res = engine.evaluate(makePoolSnapshot({ remainingFraction: 0.16 }), settings, { nowMs: 62000 });
  assert.equal(res.emitted.length, 0);
  assert.equal(res.activeAlerts.length, 1);

  // 4. Escalates to 8% -> triggers critical once
  res = engine.evaluate(makePoolSnapshot({ remainingFraction: 0.08 }), settings, { nowMs: 122000 });
  assert.equal(res.emitted.length, 1);
  assert.equal(res.emitted[0].severity, 'critical');
  assert.equal(res.emitted[0].remainingPercent, 8);
  assert.equal(res.activeAlerts.length, 1);

  // 5. Same cycle polling at 5% -> deduped
  res = engine.evaluate(makePoolSnapshot({ remainingFraction: 0.05 }), settings, { nowMs: 182000 });
  assert.equal(res.emitted.length, 0);

  // 6. Small bounce to 21% (within +3% hysteresis band of 20%) -> does NOT clear warning dedup
  res = engine.evaluate(makePoolSnapshot({ remainingFraction: 0.21 }), settings, { nowMs: 242000 });
  assert.equal(res.emitted.length, 0);
  assert.equal(res.activeAlerts.length, 0);

  // Drop back to 19% -> still deduped because it didn't exceed 23%
  res = engine.evaluate(makePoolSnapshot({ remainingFraction: 0.19 }), settings, { nowMs: 302000 });
  assert.equal(res.emitted.length, 0);

  // 7. Full recovery to 25% (> 20 + 3%) -> clears dedup
  res = engine.evaluate(makePoolSnapshot({ remainingFraction: 0.25 }), settings, { nowMs: 362000 });
  assert.equal(res.emitted.length, 0);

  // Drops back to 19% -> re-triggers warning!
  res = engine.evaluate(makePoolSnapshot({ remainingFraction: 0.19 }), settings, { nowMs: 422000 });
  assert.equal(res.emitted.length, 1);
  assert.equal(res.emitted[0].severity, 'warning');

  // 8. New reset cycle -> clears dedup and re-triggers even without recovery
  res = engine.evaluate(
    makePoolSnapshot({ remainingFraction: 0.15, resetTime: '2026-12-16T05:00:00Z' }),
    settings,
    { nowMs: 500000 }
  );
  assert.equal(res.emitted.length, 1);
  assert.equal(res.emitted[0].severity, 'warning');
});

test('quota-alert-engine: ignores unknown, missing, backoff, signInHold, and resetPassed snapshots', () => {
  const engine = createQuotaAlertEngine();
  const settings = { enableQuotaAlerts: true, quotaAlertWarnThreshold: 20, quotaAlertCriticalThreshold: 10 };

  assert.equal(engine.evaluate(null, settings).emitted.length, 0);
  assert.equal(engine.evaluate({ ok: false, pools: [] }, settings).emitted.length, 0);
  assert.equal(engine.evaluate(makePoolSnapshot({ remainingFraction: 0, backoff: { active: true, statusCode: 429 } }), settings).emitted.length, 0);
  assert.equal(engine.evaluate(makePoolSnapshot({ remainingFraction: 0, source: 'none' }), settings).emitted.length, 0);
  assert.equal(engine.evaluate(makePoolSnapshot({ remainingFraction: 0, cliStatus: { state: 'sign_in_required' } }), settings).emitted.length, 0);

  // Unknown fraction (null) or resetPassed must not trigger 0% false alarm
  const unknownSnap = makePoolSnapshot({ remainingFraction: null });
  assert.equal(engine.evaluate(unknownSnap, settings).emitted.length, 0);

  const resetPassedSnap = makePoolSnapshot({ remainingFraction: 0.05 });
  resetPassedSnap.pools[0].fiveHourBucket.resetPassed = true;
  assert.equal(engine.evaluate(resetPassedSnap, settings).emitted.length, 0);
});

test('quota-alert-engine: local_share_high, channel flags, multi-account labels, and persistence', () => {
  const engine = createQuotaAlertEngine();
  const settings = {
    enableQuotaAlerts: true,
    enableLocalQuotaShare: true,
    quotaAlertIncludeLocalShare: true,
    quotaAlertNotifyPwa: true,
    quotaAlertNotifyWeb: false,
    quotaAlertNotifyPet: true
  };

  const snap = makePoolSnapshot({
    remainingFraction: 0.6,
    accounts: [
      {
        accountKey: 'hubo@example.com',
        email: 'hubo@example.com',
        isActive: true,
        pools: []
      },
      {
        accountKey: 'work@company.com',
        email: 'work@company.com',
        isActive: false,
        pools: [
          {
            id: 'shared_3p_pool',
            title: 'Claude / 3P Shared Pool',
            fiveHourBucket: {
              remainingFraction: 0.09,
              resetTime: '2026-12-16T01:00:00Z',
              hasQuota: true
            }
          }
        ]
      }
    ],
    localShare: {
      enabled: true,
      isRemoteSsh: false,
      accountKey: 'hubo@example.com',
      alertThreshold: 70,
      pools: [
        {
          poolId: 'shared_gemini_main',
          title: 'Gemini Main Pool',
          localSharePercent: 75,
          totalUsedPercent: 40,
          alert: true,
          resetTime: '2026-12-22T00:00:00Z'
        }
      ]
    }
  });

  const res = engine.evaluate(snap, settings, { nowMs: 1000 });
  assert.equal(res.emitted.length, 2);

  const offlineAlert = res.emitted.find((a) => a.accountId === 'work@company.com');
  assert.ok(offlineAlert);
  assert.equal(offlineAlert.severity, 'critical');
  assert.equal(offlineAlert.accountLabel, 'wo***@company.com');
  assert.deepEqual(offlineAlert.channels, { pwa: true, web: false, pet: true });

  const shareAlert = res.emitted.find((a) => a.kind === 'local_share_high');
  assert.ok(shareAlert);
  assert.equal(shareAlert.severity, 'warning');
  assert.equal(shareAlert.usedPercent, 75);
  assert.equal(shareAlert.threshold, 70);

  // Persistence round-trip prevents duplicate emit after restart
  const exported = engine.exportState();
  const engine2 = createQuotaAlertEngine(exported);
  const res2 = engine2.evaluate(snap, settings, { nowMs: 2000 });
  assert.equal(res2.emitted.length, 0);
  assert.equal(res2.activeAlerts.length, 2);

  // Dismiss removes from activeAlerts and blocks re-emit in same cycle
  const dismissed = engine2.dismissAlert(offlineAlert.id);
  assert.equal(dismissed.ok, true);
  assert.equal(dismissed.activeAlerts.length, 1);
  const res3 = engine2.evaluate(snap, settings, { nowMs: 3000 });
  assert.equal(res3.emitted.length, 0);
  assert.equal(res3.activeAlerts.length, 1);
});

test('node.js emits quota:alert@1, updates state:quota.alerts@1, and handles /alerts/dismiss', async () => {
  const emittedEvents = [];
  const stateStore = new Map();
  const routes = new Map();
  const storageMap = new Map();

  const host = {
    pluginId: 'agy-daddy.quota',
    settings: {
      get: () => ({
        enableQuotaAlerts: true,
        quotaAlertWarnThreshold: 20,
        quotaAlertCriticalThreshold: 10
      }),
      onChange: () => () => {}
    },
    state: {
      get: (k) => stateStore.get(k),
      set: (k, v) => { stateStore.set(k, v); },
      subscribe: () => () => {}
    },
    events: {
      emit: (topic, payload) => { emittedEvents.push({ topic, payload }); }
    },
    rpc: {
      call: async (method) => {
        if (method === 'RetrieveUserQuotaSummary') {
          return {
            groups: [
              {
                groupId: 'shared_gemini_main',
                displayName: 'Gemini Main Pool',
                buckets: [
                  { window: '5h', remainingFraction: 0.08, resetTime: '2026-12-16T00:00:00Z' }
                ]
              }
            ]
          };
        }
        return null;
      }
    },
    services: {
      provide: () => () => {},
      call: async () => ({ ok: false })
    },
    bridge: {
      registerRoute: async (routePath, handler) => {
        routes.set(routePath, handler);
        return () => routes.delete(routePath);
      }
    },
    storage: {
      readJson: (file, fallback) => (storageMap.has(file) ? storageMap.get(file) : fallback),
      writeJson: (file, data) => { storageMap.set(file, data); }
    }
  };

  await activate(host, { nowMs: 1700000000000 });
  try {
    const refreshHandler = routes.get('/refresh');
    assert.ok(refreshHandler);
    await refreshHandler({ nowMs: 1700000005000 });

    const alertEvents = emittedEvents.filter((e) => e.topic === 'quota:alert@1');
    assert.equal(alertEvents.length, 1);
    assert.equal(alertEvents[0].payload.severity, 'critical');
    assert.equal(alertEvents[0].payload.remainingPercent, 8);

    const alertsState = stateStore.get('state:quota.alerts@1');
    assert.ok(alertsState);
    assert.equal(alertsState.alerts.length, 1);

    const dismissHandler = routes.get('/alerts/dismiss');
    assert.ok(dismissHandler);
    const dismissRes = await dismissHandler({ alertId: alertEvents[0].payload.id });
    assert.equal(dismissRes.ok, true);
    assert.equal(dismissRes.alerts.length, 0);
    assert.equal(stateStore.get('state:quota.alerts@1').alerts.length, 0);
  } finally {
    await deactivate();
  }
});
