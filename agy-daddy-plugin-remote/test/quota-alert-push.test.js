'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');

const PLUGIN_ROOT = path.resolve(__dirname, '..');
const HOST_ROOT = process.env.AGY_DADDY_HOST_DIR
  ? path.resolve(process.env.AGY_DADDY_HOST_DIR)
  : path.resolve(PLUGIN_ROOT, '..', 'agy-daddy-host');

const { createMockHostHarness } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));

function httpRequest(urlStr, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const req = http.request(
      {
        hostname: u.hostname,
        port: u.port,
        path: u.pathname + u.search,
        method,
        headers
      },
      (res) => {
        const chunks = [];
        res.on('data', (d) => chunks.push(d));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = {};
          try { json = JSON.parse(text); } catch {}
          resolve({ status: res.statusCode, text, json });
        });
      }
    );
    req.on('error', reject);
    if (body !== undefined) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}

test('agy-daddy.remote forwards quota:alert@1 to SSE quota.alert and respects channels.pwa and enablePushNotifications', async () => {
  const harness = createMockHostHarness({
    initialSettings: {
      'agy-daddy.remote': {
        enablePushNotifications: true,
        enableAppBadge: true
      }
    }
  });

  let sseReq = null;
  try {
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });
    const remoteSvc = harness.bus.getServiceProxy('remote');
    const st0 = await remoteSvc.getStatus();
    const { ticket } = await remoteSvc.issuePairingTicket();
    const ex = await httpRequest(`${st0.url}/api/v1/auth/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: { token: ticket }
    });
    const token = ex.json.sessionToken;

    const receivedEvents = [];
    await new Promise((resolve, reject) => {
      const u = new URL(`${st0.url}/api/v1/stream?t=${encodeURIComponent(token)}`);
      sseReq = http.request(
        {
          hostname: u.hostname,
          port: u.port,
          path: u.pathname + u.search
        },
        (res) => {
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            for (const line of String(chunk).split('\n')) {
              if (line.startsWith('event: ')) {
                receivedEvents.push(line.slice(7).trim());
              }
            }
          });
          resolve();
        }
      );
      sseReq.on('error', reject);
      sseReq.end();
    });

    // Emit quota:alert@1 with pwa: true -> emits SSE quota.alert
    harness.bus.emitEvent('agy-daddy.quota', 'quota:alert@1', {
      id: 'quota-alert:default|claude|5h|quota_low|critical|1',
      kind: 'quota_low',
      severity: 'critical',
      accountId: 'default',
      accountLabel: '',
      poolId: 'claude',
      poolTitle: 'Claude',
      windowKey: '5h',
      remainingPercent: 8,
      usedPercent: 92,
      threshold: 10,
      countdownText: '1h 20m',
      channels: { pwa: true, web: true, pet: true },
      triggeredAt: Date.now()
    });

    await new Promise((r) => setTimeout(r, 80));
    assert.ok(receivedEvents.includes('quota.alert'), `Expected quota.alert in ${receivedEvents.join(',')}`);

    // Emit quota:alert@1 with pwa: false -> should NOT emit quota.alert
    const countBefore = receivedEvents.filter((e) => e === 'quota.alert').length;
    harness.bus.emitEvent('agy-daddy.quota', 'quota:alert@1', {
      id: 'quota-alert:default|gemini|5h|quota_low|warning|1',
      kind: 'quota_low',
      severity: 'warning',
      accountId: 'default',
      accountLabel: '',
      poolId: 'gemini',
      poolTitle: 'Gemini',
      windowKey: '5h',
      remainingPercent: 18,
      usedPercent: 82,
      threshold: 20,
      channels: { pwa: false, web: true, pet: true },
      triggeredAt: Date.now()
    });
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(receivedEvents.filter((e) => e === 'quota.alert').length, countBefore);

    // Register mock quota service to verify /api/v1/quota/alerts/dismiss forwarding
    const dismissedIds = [];
    harness.bus.provideService('agy-daddy.quota', 'quota', {
      dismissAlert: async (body) => {
        const id = typeof body === 'string' ? body : body?.id;
        dismissedIds.push(id);
        return { ok: true, dismissed: true, activeAlerts: [] };
      }
    }, { realm: 'node', version: '1.0.0' });

    // Unauthenticated dismiss should be rejected with 401
    const unauthDismiss = await httpRequest(`${st0.url}/api/v1/quota/alerts/dismiss`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: { id: 'quota-alert:default|claude|5h|quota_low|critical|1' }
    });
    assert.equal(unauthDismiss.status, 401);

    // Authenticated dismiss forwards to quota.dismissAlert
    const okDismiss = await httpRequest(`${st0.url}/api/v1/quota/alerts/dismiss`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: { id: 'quota-alert:default|claude|5h|quota_low|critical|1' }
    });
    assert.equal(okDismiss.status, 200);
    assert.equal(okDismiss.json.ok, true);
    assert.equal(okDismiss.json.dismissed, true);
    assert.deepEqual(dismissedIds, ['quota-alert:default|claude|5h|quota_low|critical|1']);

    await harness.unloadPlugin('agy-daddy.remote');
  } finally {
    try { sseReq?.destroy(); } catch {}
    await harness.cleanup();
  }
});

test('sw.js preserves quota_alert deep-link url on push and posts NAVIGATE_QUOTA / opens url on notificationclick', async () => {
  const fs = require('node:fs');
  const vm = require('node:vm');
  const swPath = path.join(PLUGIN_ROOT, 'web', 'public', 'sw.js');
  const swCode = fs.readFileSync(swPath, 'utf8');

  const listeners = new Map();
  const shown = [];
  const postedMessages = [];
  const openedUrls = [];
  let clientsMode = 'focused';

  const sandbox = {
    self: {
      location: { origin: 'https://remote.local' },
      navigator: { clearAppBadge: async () => {}, setAppBadge: async () => {} },
      addEventListener: (name, fn) => listeners.set(name, fn),
      skipWaiting: () => {},
      registration: {
        showNotification: async (title, opts) => {
          shown.push({ title, opts });
        }
      },
      clients: {
        claim: async () => {},
        matchAll: async () => (
          clientsMode === 'focused'
            ? [{ focus: async () => {}, postMessage: (msg) => postedMessages.push(msg) }]
            : []
        ),
        openWindow: async (url) => {
          openedUrls.push(url);
        }
      }
    },
    caches: { open: async () => ({ addAll: async () => {} }), keys: async () => [], delete: async () => {} },
    URL,
    Promise,
    encodeURIComponent,
    Number,
    Math,
    Boolean,
    String
  };
  vm.runInNewContext(swCode, sandbox);

  const pushHandler = listeners.get('push');
  const clickHandler = listeners.get('notificationclick');
  assert.equal(typeof pushHandler, 'function');
  assert.equal(typeof clickHandler, 'function');

  let waitPromise = Promise.resolve();
  pushHandler({
    data: {
      json: () => ({
        type: 'quota_alert',
        alertId: 'alert-42',
        title: 'Quota Critical',
        body: '8% remaining',
        url: '/?enter=1&sheet=telemetry&tab=quota',
        tag: 'agy-quota-alert-alert-42'
      })
    },
    waitUntil: (p) => { waitPromise = p; }
  });
  await waitPromise;

  assert.equal(shown.length, 1);
  assert.equal(shown[0].opts.data.url, '/?enter=1&sheet=telemetry&tab=quota');
  assert.equal(shown[0].opts.data.type, 'quota_alert');
  assert.equal(shown[0].opts.data.alertId, 'alert-42');

  // Case 1: existing open window -> postMessage NAVIGATE_QUOTA
  clientsMode = 'focused';
  clickHandler({
    notification: { data: shown[0].opts.data, close: () => {} },
    waitUntil: (p) => { waitPromise = p; }
  });
  await waitPromise;
  assert.equal(postedMessages.length, 1);
  assert.equal(postedMessages[0].type, 'NAVIGATE_QUOTA');
  assert.equal(postedMessages[0].url, '/?enter=1&sheet=telemetry&tab=quota');

  // Case 2: no open window -> openWindow with preserved deep-link URL
  clientsMode = 'none';
  clickHandler({
    notification: { data: shown[0].opts.data, close: () => {} },
    waitUntil: (p) => { waitPromise = p; }
  });
  await waitPromise;
  assert.deepEqual(openedUrls, ['/?enter=1&sheet=telemetry&tab=quota']);
});
