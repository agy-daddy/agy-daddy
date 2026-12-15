'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHostProxy } = require('../src/host-proxy');

test('host-proxy getTopbar syncs active state:quota.alerts@1 and dismissQuotaAlert forwards to quota service', async () => {
  const dismissedIds = [];
  const stateMap = new Map([
    [
      'state:quota.alerts@1',
      {
        alerts: [
          {
            id: 'alert-web-1',
            kind: 'quota_low',
            severity: 'critical',
            poolId: 'claude',
            poolTitle: 'Claude',
            windowKey: '5h',
            remainingPercent: 8,
            usedPercent: 92,
            threshold: 10,
            channels: { pwa: true, web: true, pet: true }
          },
          {
            id: 'alert-hidden-web',
            kind: 'quota_low',
            severity: 'warning',
            poolId: 'gemini',
            poolTitle: 'Gemini',
            windowKey: '5h',
            remainingPercent: 18,
            usedPercent: 82,
            threshold: 20,
            channels: { pwa: true, web: false, pet: true }
          }
        ],
        updatedAt: 1000
      }
    ]
  ]);

  const mockHost = {
    state: {
      get: (key) => stateMap.get(key)
    },
    services: {
      call: async (svc, method, args) => {
        if (svc === 'quota' && method === 'dismissAlert') {
          const arg = args?.[0];
          const id = typeof arg === 'string' ? arg : arg?.id;
          dismissedIds.push(id);
          return { ok: true, value: { ok: true, dismissed: true, activeAlerts: [] } };
        }
        return { ok: false, unavailable: true };
      }
    }
  };

  const proxy = createHostProxy({ host: mockHost });
  const topbar = await proxy.getTopbar();
  assert.equal(topbar.ok, true);
  assert.equal(Array.isArray(topbar.quotaAlerts), true);
  assert.equal(topbar.quotaAlerts.length, 1);
  assert.equal(topbar.quotaAlerts[0].id, 'alert-web-1');

  const res = await proxy.dismissQuotaAlert('alert-web-1');
  assert.equal(res.ok, true);
  assert.equal(res.dismissed, true);
  assert.deepEqual(dismissedIds, ['alert-web-1']);

  const badRes = await proxy.dismissQuotaAlert('');
  assert.equal(badRes.ok, false);
  assert.equal(badRes.statusCode, 400);
});
