'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { MobileRemoteServer } = require('../src/pwa-server');
const { createWebPushManager, validateSubscriptionInput } = require('../src/web-push');

test('S6: Web Push restricts endpoints to https + known push providers and requires L1+ on subscribe/unsubscribe/test', async () => {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const keys = {
    p256dh: ecdh.getPublicKey().toString('base64url'),
    auth: crypto.randomBytes(16).toString('base64url')
  };

  for (const okEndpoint of [
    'https://fcm.googleapis.com/fcm/send/abc',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://web.push.apple.com/QBS123',
    'https://wns2-bl2p.notify.windows.com/w/?token=xyz'
  ]) {
    assert.equal(validateSubscriptionInput({ endpoint: okEndpoint, keys }).ok, true, `Expected valid: ${okEndpoint}`);
  }

  for (const badEndpoint of [
    'http://127.0.0.1:8080/hook',
    'https://127.0.0.1/hook',
    'https://192.168.1.1/hook',
    'https://169.254.169.254/latest/meta-data',
    'https://evil.com/push',
    'https://evilfcm.googleapis.com/send',
    'https://evilpush.apple.com/send',
    'https://fcm.googleapis.com@evil.com/send',
    'https://fcm.googleapis.com:8443/fcm/send/abc',
    'http://fcm.googleapis.com/fcm/send/abc'
  ]) {
    assert.equal(validateSubscriptionInput({ endpoint: badEndpoint, keys }).ok, false, `Expected rejected: ${badEndpoint}`);
  }

  let perm = 'L0';
  const token = 's6-tok-'.padEnd(48, 'e');
  const webPush = createWebPushManager({ isTestMode: true });
  const srv = new MobileRemoteServer({
    port: 0,
    staticDir: '',
    getToken: () => token,
    getPermissionLevel: () => perm,
    webPush
  });
  await srv.start();
  try {
    const base = `http://127.0.0.1:${srv.port}`;
    const sessToken = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 's6-push-dev' } }).token;
    const auth = { Authorization: `Bearer ${sessToken}`, 'Content-Type': 'application/json' };
    const validSub = { endpoint: 'https://fcm.googleapis.com/fcm/send/s6', keys };

    assert.equal((await fetch(`${base}/api/v1/push/subscribe`, { method: 'POST', headers: auth, body: JSON.stringify({ subscription: validSub }) })).status, 403);
    assert.equal((await fetch(`${base}/api/v1/push/subscribe`, { method: 'DELETE', headers: auth, body: JSON.stringify({ endpoint: validSub.endpoint }) })).status, 403);
    assert.equal((await fetch(`${base}/api/v1/push/test`, { method: 'POST', headers: auth, body: '{}' })).status, 403);

    perm = 'L1';
    const ssrfRes = await fetch(`${base}/api/v1/push/subscribe`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ subscription: { endpoint: 'https://127.0.0.1/ssrf', keys } })
    });
    assert.equal(ssrfRes.status, 400);
    assert.equal((await ssrfRes.json()).error, 'DISALLOWED_PUSH_ENDPOINT');

    const okSub = await fetch(`${base}/api/v1/push/subscribe`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ subscription: validSub })
    });
    assert.equal(okSub.status, 200);
    assert.equal((await fetch(`${base}/api/v1/push/subscribe`, { method: 'DELETE', headers: auth, body: JSON.stringify({ endpoint: validSub.endpoint }) })).status, 200);
  } finally {
    await srv.stop();
  }
});

test('Review-8 (S6): rejects bare wildcard push domains, blocks legacy disallowed stored subscriptions on send, and sets redirect=error', async () => {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const keys = {
    p256dh: ecdh.getPublicKey().toString('base64url'),
    auth: crypto.randomBytes(16).toString('base64url')
  };

  for (const bare of [
    'https://push.services.mozilla.com/wpush/v2/abc',
    'https://push.apple.com/QBS123',
    'https://notify.windows.com/w/?token=xyz'
  ]) {
    assert.equal(validateSubscriptionInput({ endpoint: bare, keys }).ok, false, `Expected bare domain rejected: ${bare}`);
  }

  const fetchCalls = [];
  const memMap = new Map([
    ['push-subs.json', [
      { endpoint: 'http://127.0.0.1:9999/ssrf-legacy', keys },
      { endpoint: 'https://push.apple.com/bare-legacy', keys },
      { endpoint: 'https://fcm.googleapis.com/fcm/send/ok-1', keys }
    ]]
  ]);
  const storage = {
    readJson: (k, fb) => (memMap.has(k) ? { ok: true, data: memMap.get(k) } : { ok: true, data: fb }),
    writeJson: (k, v) => { memMap.set(k, v); return { ok: true }; }
  };
  const mgr = createWebPushManager({
    storage,
    isTestMode: false,
    fetchImpl: async (url, init) => {
      fetchCalls.push({ url, redirect: init?.redirect });
      return { status: 201 };
    }
  });
  const res = await mgr.sendNotification({ title: 'hi' });
  assert.equal(res.sent, 1);
  assert.equal(res.failed, 2);
  assert.deepEqual(fetchCalls, [{ url: 'https://fcm.googleapis.com/fcm/send/ok-1', redirect: 'error' }]);

  const mgr3xx = createWebPushManager({
    isTestMode: false,
    fetchImpl: async () => ({ status: 302 })
  });
  mgr3xx.subscribe({ endpoint: 'https://fcm.googleapis.com/fcm/send/ok-2', keys });
  const res3xx = await mgr3xx.sendNotification({ title: 'hi' });
  assert.equal(res3xx.sent, 0);
  assert.equal(res3xx.failed, 1);
  assert.equal(res3xx.results[0].error, 'PUSH_REDIRECT_BLOCKED');
});
