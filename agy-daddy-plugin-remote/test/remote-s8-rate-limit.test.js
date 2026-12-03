'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');

const { MobileRemoteServer } = require('../src/pwa-server');

test('S8: rate limiter isolates Cloudflare visitors via trusted cf-connecting-ip, ignores spoofed headers from LAN/missing sockets, prunes expired entries, and caps Map size', () => {
  const srv = new MobileRemoteServer({ port: 0, staticDir: '' });
  const now = 1_700_000_000_000;

  const cfVisitorA = { headers: { 'cf-connecting-ip': '203.0.113.10' }, socket: { remoteAddress: '127.0.0.1' } };
  const cfVisitorB = { headers: { 'cf-connecting-ip': '203.0.113.11' }, socket: { remoteAddress: '127.0.0.1' } };
  for (let i = 0; i < 20; i++) {
    assert.equal(srv._checkRedeemRateLimit(cfVisitorA, now), true);
  }
  assert.equal(srv._checkRedeemRateLimit(cfVisitorA, now), false);
  assert.equal(srv._checkRedeemRateLimit(cfVisitorB, now), true);

  for (let i = 0; i < 20; i++) {
    assert.equal(
      srv._checkRedeemRateLimit({ headers: { 'cf-connecting-ip': `198.51.100.${i}` }, socket: { remoteAddress: '192.168.1.99' } }, now),
      true
    );
  }
  assert.equal(
    srv._checkRedeemRateLimit({ headers: { 'cf-connecting-ip': '198.51.100.250' }, socket: { remoteAddress: '192.168.1.99' } }, now),
    false
  );

  assert.equal(srv._resolveRateLimitKey({ headers: { 'cf-connecting-ip': '1.1.1.1' }, socket: {} }), 'unknown');

  for (let i = 0; i < 2500; i++) {
    srv._checkRedeemRateLimit({ headers: {}, socket: { remoteAddress: `10.0.${Math.floor(i / 256)}.${i % 256}` } }, now + 1000);
  }
  assert.ok(srv.redeemRateLimits.size <= 2048);

  srv._checkRedeemRateLimit(cfVisitorB, now + 120_000);
  assert.equal(srv.redeemRateLimits.size, 1);
});

test('Review-10 (S8): rate-limit map at capacity preserves active/locked redeem & PIN buckets without evicting them', async () => {
  const srv = new MobileRemoteServer({
    port: 0,
    staticDir: '',
    maxRateLimitEntries: 3,
    getToken: () => 'tok-r10'
  });
  await srv.start();
  try {
    const now = 1_700_000_000_000;
    const reqA = { headers: {}, socket: { remoteAddress: '10.1.1.1' } };
    const reqB = { headers: {}, socket: { remoteAddress: '10.1.1.2' } };
    const reqC = { headers: {}, socket: { remoteAddress: '10.1.1.3' } };
    const reqNew = { headers: {}, socket: { remoteAddress: '10.1.1.4' } };

    for (let i = 0; i < 20; i++) assert.equal(srv._checkRedeemRateLimit(reqA, now), true);
    assert.equal(srv._checkRedeemRateLimit(reqA, now), false);
    assert.equal(srv._checkRedeemRateLimit(reqB, now), true);
    assert.equal(srv._checkRedeemRateLimit(reqC, now), true);

    // Map at capacity (3): new unknown IP denied conservatively, and reqA stays rate-limited
    assert.equal(srv._checkRedeemRateLimit(reqNew, now), false);
    assert.equal(srv._checkRedeemRateLimit(reqA, now), false);

    // PIN lock bucket preserved at capacity
    for (let i = 0; i < 5; i++) srv._recordPinFailure(reqA, now);
    srv._recordPinFailure(reqB, now);
    srv._recordPinFailure(reqC, now);
    assert.equal(srv._getPinLockStatus(reqA, now).locked, true);
    assert.equal(srv._getPinLockStatus(reqNew, now).locked, true);
    assert.equal(srv._getPinLockStatus(reqA, now).locked, true);
  } finally {
    await srv.stop();
  }
});

test('S8 regression: /api/v1/auth/verify-pin re-checks live lock and capacity AFTER reading request body', async () => {
  const pinSalt = crypto.randomBytes(16).toString('hex');
  const pinHash = crypto.scryptSync('2580', Buffer.from(pinSalt, 'hex'), 32).toString('hex');
  const token = 'tok-s8-pin-race';
  const srv = new MobileRemoteServer({
    host: '127.0.0.1',
    port: 0,
    staticDir: '',
    maxRateLimitEntries: 2,
    getToken: () => token,
    getChannels: () => ({ loopback: true, cloudflare: true }),
    getPinConfig: () => ({ enabled: true, pinSalt, pinHash, pinEpoch: 1 })
  });
  await srv.start();
  const sessToken = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 's8-pin-dev' } }).token;

  const sendSlowVerify = (port, headers, pinBody, onHeadersSent) => new Promise((resolve, reject) => {
    const raw = JSON.stringify(pinBody);
    const cut = Math.floor(raw.length / 2);
    const req = http.request({
      host: '127.0.0.1',
      port,
      path: '/api/v1/auth/verify-pin',
      method: 'POST',
      headers: {
        Authorization: `Bearer ${sessToken}`,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(raw),
        ...headers
      }
    }, (res) => {
      let data = '';
      res.on('data', (d) => { data += d; });
      res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(data || '{}') }));
    });
    req.on('error', reject);
    req.write(raw.slice(0, cut));
    Promise.resolve(onHeadersSent?.()).then(
      () => req.end(raw.slice(cut)),
      (err) => { req.destroy(err); reject(err); }
    );
  });

  try {
    const { port } = srv.getStatus ? srv.getStatus() : { port: srv.port };
    const base = `http://127.0.0.1:${port}`;

    // 1. Slow valid-PIN request from visitor A arrives BEFORE lock, body completes AFTER 5 wrong attempts lock visitor A
    const slowLockedRes = await sendSlowVerify(
      port,
      { 'cf-connecting-ip': '198.51.100.10' },
      { pin: '2580' },
      async () => {
        for (let i = 0; i < 5; i++) {
          const r = await fetch(`${base}/api/v1/auth/verify-pin`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${sessToken}`,
              'Content-Type': 'application/json',
              'cf-connecting-ip': '198.51.100.10'
            },
            body: JSON.stringify({ pin: '0000' })
          });
          assert.equal(r.status, 401);
        }
      }
    );
    assert.equal(slowLockedRes.status, 429);
    assert.equal(slowLockedRes.json.error, 'PIN_RATE_LIMITED');
    assert.equal(slowLockedRes.json.pinSessionToken, undefined);

    // 2. Slow valid-PIN request from visitor C arrives when capacity has room (1/2 used by A),
    //    body completes AFTER visitor B consumes remaining slot (2/2) -> must deny at capacity
    const slowCapacityRes = await sendSlowVerify(
      port,
      { 'cf-connecting-ip': '198.51.100.30' },
      { pin: '2580' },
      async () => {
        const r = await fetch(`${base}/api/v1/auth/verify-pin`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${sessToken}`,
            'Content-Type': 'application/json',
            'cf-connecting-ip': '198.51.100.20'
          },
          body: JSON.stringify({ pin: '0000' })
        });
        assert.equal(r.status, 401);
      }
    );
    assert.equal(slowCapacityRes.status, 429);
    assert.equal(slowCapacityRes.json.error, 'PIN_RATE_LIMITED');
    assert.equal(slowCapacityRes.json.pinSessionToken, undefined);
  } finally {
    await srv.stop();
  }
});
