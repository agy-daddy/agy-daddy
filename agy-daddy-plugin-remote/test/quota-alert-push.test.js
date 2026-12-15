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

    await harness.unloadPlugin('agy-daddy.remote');
  } finally {
    try { sseReq?.destroy(); } catch {}
    await harness.cleanup();
  }
});
