'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  normalizeAlertSettings,
  maskEmail,
  createQuotaAlertEngine
} = require('../src/quota-alert-engine');
const { activate, deactivate } = require('../src/node');

function makePoolSnapshot({
  gemini5h = 0.85,
  claude5h = 0.9,
  resetTime = '2026-12-20T00:00:00Z',
  countdownText = '2h 10m',
  backoff = null,
  localShare = null,
  accounts = null
} = {}) {
  const snap = {
    source: 'rpc',
    locale: 'zh-CN',
    updatedAt: Date.now(),
    backoff,
    pools: [
      {
        id: 'gemini_main',
        title: 'Gemini',
        fiveHourBucket: gemini5h === undefined
          ? null
          : {
              remainingFraction: gemini5h,
              resetTime,
              resetTimeText: resetTime,
              countdownText
            },
        weeklyBucket: {
          remainingFraction: 0.8,
          resetTime,
          resetTimeText: resetTime,
          countdownText: '5d'
        }
      },
      {
        id: 'claude_pool',
        title: 'Claude',
        fiveHourBucket: claude5h === undefined
          ? null
          : {
              remainingFraction: claude5h,
              resetTime,
              resetTimeText: resetTime,
              countdownText
            },
        weeklyBucket: null
      }
    ]
  };
  if (localShare) snap.localShare = localShare;
  if (accounts) snap.accounts = accounts;
  return snap;
}

test('normalizeAlertSettings clamps thresholds and enforces critical <= warn', () => {
  const s = normalizeAlertSettings({
    quotaAlertWarnThreshold: 15,
    quotaAlertCriticalThreshold: 30,
    quotaAlertNotifyWeb: false
  });
  assert.equal(s.enableQuotaAlerts, true);
  assert.equal(s.quotaAlertWarnThreshold, 15);
  assert.equal(s.quotaAlertCriticalThreshold, 15);
  assert.equal(s.quotaAlertNotifyPwa, true);
  assert.equal(s.quotaAlertNotifyWeb, false);
  assert.equal(s.quotaAlertNotifyPet, true);
});

test('quota-alert-engine: threshold, same-cycle dedup, warning->critical escalation, hysteresis & cycle reset', () => {
  const engine = createQuotaAlertEngine();
  const settings = {
    enableQuotaAlerts: true,
    quotaAlertWarnThreshold: 20,
    quotaAlertCriticalThreshold: 10
  };

  // 1. Trigger warning at 18%
  const r1 = engine.evaluate(makePoolSnapshot({ claude5h: 0.18 }), settings, 1000);
  assert.equal(r1.emittedAlerts.length, 1);
  assert.equal(r1.emittedAlerts[0].kind, 'quota_low');
  assert.equal(r1.emittedAlerts[0].severity, 'warning');
  assert.equal(r1.emittedAlerts[0].remainingPercent, 18);
  assert.equal(r1.emittedAlerts[0].poolId, 'claude_pool');
  assert.equal(r1.activeAlerts.length, 1);

  // 2. Same cycle polling (17%) does NOT re-emit
  const r2 = engine.evaluate(makePoolSnapshot({ claude5h: 0.17 }), settings, 2000);
  assert.equal(r2.emittedAlerts.length, 0);
  assert.equal(r2.activeAlerts.length, 1);
  assert.equal(r2.activeAlerts[0].remainingPercent, 17);

  // 3. Escalate to critical (8% <= 10%) emits once and upgrades activeAlerts
  const r3 = engine.evaluate(makePoolSnapshot({ claude5h: 0.08 }), settings, 3000);
  assert.equal(r3.emittedAlerts.length, 1);
  assert.equal(r3.emittedAlerts[0].severity, 'critical');
  assert.equal(r3.activeAlerts.length, 1);
  assert.equal(r3.activeAlerts[0].severity, 'critical');

  // 4. Small rebound inside hysteresis (22% <= 20 + 3) does NOT clear
  const r4 = engine.evaluate(makePoolSnapshot({ claude5h: 0.22 }), settings, 4000);
  assert.equal(r4.emittedAlerts.length, 0);

  // 5. Full recovery above warn + hysteresis (24% > 23%) clears dedup, allowing re-trigger
  const r5 = engine.evaluate(makePoolSnapshot({ claude5h: 0.24 }), settings, 5000);
  assert.equal(r5.emittedAlerts.length, 0);
  assert.equal(r5.activeAlerts.length, 0);

  const r6 = engine.evaluate(makePoolSnapshot({ claude5h: 0.19 }), settings, 6000);
  assert.equal(r6.emittedAlerts.length, 1);
  assert.equal(r6.emittedAlerts[0].severity, 'warning');

  // 6. Advancing resetTime starts new cycle and triggers again
  const r7 = engine.evaluate(
    makePoolSnapshot({ claude5h: 0.19, resetTime: '2026-12-20T05:00:00Z' }),
    settings,
    7000
  );
  assert.equal(r7.emittedAlerts.length, 1);
});

test('quota-alert-engine: never false-alerts on null/unknown/NaN/backoff/expired-stale snapshots', () => {
  const engine = createQuotaAlertEngine();
  const settings = { enableQuotaAlerts: true, quotaAlertWarnThreshold: 20, quotaAlertCriticalThreshold: 10 };

  const nullSnap = makePoolSnapshot({ gemini5h: null, claude5h: Number.NaN });
  assert.equal(engine.evaluate(nullSnap, settings, 1000).emittedAlerts.length, 0);

  const backoffSnap = makePoolSnapshot({ gemini5h: 0.0, backoff: { statusCode: 429 } });
  assert.equal(engine.evaluate(backoffSnap, settings, 2000).emittedAlerts.length, 0);

  const staleExpiredSnap = makePoolSnapshot({
    accounts: [
      {
        accountId: 'acc-1',
        email: 'alice@example.com',
        isActive: false,
        source: 'cached',
        stale: true,
        resetPassed: true,
        pools: [
          {
            id: 'claude_pool',
            title: 'Claude',
            fiveHourBucket: { remainingFraction: 0, resetTime: '2026-12-19T00:00:00Z' }
          }
        ]
      }
    ]
  });
  assert.equal(engine.evaluate(staleExpiredSnap, settings, 3000).emittedAlerts.length, 0);
});

test('quota-alert-engine: local_share_high, channel flags, and multi-account attribution', () => {
  const engine = createQuotaAlertEngine();
  const settings = {
    enableQuotaAlerts: true,
    quotaAlertWarnThreshold: 20,
    quotaAlertCriticalThreshold: 10,
    enableLocalQuotaShare: true,
    quotaAlertIncludeLocalShare: true,
    localShareAlertThreshold: 60,
    quotaAlertNotifyPwa: true,
    quotaAlertNotifyWeb: false,
    quotaAlertNotifyPet: true
  };

  const snap = makePoolSnapshot({
    localShare: {
      pools: [
        {
          accountKey: 'default',
          poolId: 'gemini_main',
          poolTitle: 'Gemini',
          windowKey: '5h',
          localUsedPercent: 68,
          lastTotalUsedPercent: 80,
          alertThreshold: 60,
          resetTime: '2026-12-20T00:00:00Z'
        }
      ]
    },
    accounts: [
      {
        accountId: 'acc-a',
        email: 'alice@example.com',
        isActive: true,
        source: 'rpc',
        pools: [
          {
            id: 'claude_pool',
            title: 'Claude',
            fiveHourBucket: { remainingFraction: 0.05, resetTime: '2026-12-20T00:00:00Z' }
          }
        ]
      },
      {
        accountId: 'acc-b',
        email: 'bob@example.com',
        label: 'Work Bob',
        isActive: false,
        source: 'cli-profile',
        pools: [
          {
            id: 'gemini_main',
            title: 'Gemini',
            fiveHourBucket: { remainingFraction: 0.15, resetTime: '2026-12-20T00:00:00Z' }
          }
        ]
      }
    ]
  });

  const res = engine.evaluate(snap, settings, 1000);
  assert.equal(res.emittedAlerts.length, 3);
  const accA = res.emittedAlerts.find((a) => a.accountId === 'acc-a');
  const accB = res.emittedAlerts.find((a) => a.accountId === 'acc-b');
  const localShare = res.emittedAlerts.find((a) => a.kind === 'local_share_high');

  assert.equal(accA.accountLabel, maskEmail('alice@example.com'));
  assert.equal(accA.severity, 'critical');
  assert.deepEqual(accA.channels, { pwa: true, web: false, pet: true });

  assert.equal(accB.accountLabel, 'Work Bob');
  assert.equal(accB.severity, 'warning');

  assert.ok(localShare);
  assert.equal(localShare.usedPercent, 68);
  assert.equal(localShare.threshold, 60);
});

test('node.js emits quota:alert@1, updates state:quota.alerts@1, and supports /alerts/dismiss', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quota-alert-node-'));
  const emittedEvents = [];
  const stateMap = new Map();
  const routes = new Map();

  const host = {
    pluginId: 'agy-daddy.quota',
    storage: {
      dir: tmpDir,
      async readJson(name) {
        const p = path.join(tmpDir, name);
        if (!fs.existsSync(p)) return null;
        return JSON.parse(fs.readFileSync(p, 'utf8'));
      },
      async writeJsonAsync(name, val) {
        fs.writeFileSync(path.join(tmpDir, name), JSON.stringify(val));
      },
      writeJson(name, val) {
        fs.writeFileSync(path.join(tmpDir, name), JSON.stringify(val));
      }
    },
    settings: {
      get: () => ({
        enableQuotaAlerts: true,
        quotaAlertWarnThreshold: 20,
        quotaAlertCriticalThreshold: 10
      }),
      onChange: () => () => {}
    },
    state: {
      get: (k) => stateMap.get(k) ?? null,
      set: (k, v) => { stateMap.set(k, v); },
      subscribe: () => () => {}
    },
    events: {
      emit: (topic, payload) => emittedEvents.push({ topic, payload })
    },
    bridge: {
      async registerRoute(routePath, handler) {
        routes.set(routePath, handler);
        return () => routes.delete(routePath);
      }
    },
    services: {
      provide: () => () => {}
    },
    rpc: {
      async call(method) {
        if (method === 'RetrieveUserQuotaSummary') {
          return {
            groups: [
              {
                groupId: 'shared_claude_main',
                displayName: 'Claude',
                buckets: [
                  {
                    window: '5h',
                    remainingFraction: 0.08,
                    resetTime: '2026-12-20T00:00:00Z'
                  }
                ]
              }
            ]
          };
        }
        return {};
      }
    }
  };

  try {
    await activate(host, { now: () => 1700000000000 });
    const refreshHandler = routes.get('/refresh');
    assert.ok(refreshHandler);
    await refreshHandler({ force: true });

    const alertEvents = emittedEvents.filter((e) => e.topic === 'quota:alert@1');
    assert.equal(alertEvents.length, 1);
    assert.equal(alertEvents[0].payload.severity, 'critical');
    assert.equal(alertEvents[0].payload.remainingPercent, 8);

    const alertsState = stateMap.get('state:quota.alerts@1');
    assert.ok(alertsState);
    assert.equal(alertsState.alerts.length, 1);

    const dismissHandler = routes.get('/alerts/dismiss');
    const dismissRes = await dismissHandler({ id: alertEvents[0].payload.id });
    assert.equal(dismissRes.ok, true);
    assert.equal(dismissRes.dismissed, true);
    assert.equal(stateMap.get('state:quota.alerts@1').alerts.length, 0);

    // Re-refresh in same cycle should NOT re-emit dismissed alert
    await refreshHandler({ force: true });
    assert.equal(emittedEvents.filter((e) => e.topic === 'quota:alert@1').length, 1);
  } finally {
    await deactivate();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
