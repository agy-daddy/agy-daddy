'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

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
