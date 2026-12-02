'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const { MobileRemoteServer } = require('../src/pwa-server');
const { validateAccessPin, hashPinSecret, applyManagedSettingsToConfig } = require('../src/node');

function requestJson(port, reqPath, options = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: reqPath,
      method: options.method || 'GET',
      agent: false,
      headers: {
        Connection: 'close',
        ...(options.headers || {})
      }
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch {}
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    if (options.body !== undefined) {
      req.write(typeof options.body === 'string' ? options.body : JSON.stringify(options.body));
    }
    req.end();
  });
}

test('settings.schema.json declares pinEnabled & writeOnly accessPin, and applyManagedSettingsToConfig hashes without wiping on empty string', () => {
  const schema = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, '..', 'settings.schema.json'), 'utf8')
  );
  const pinEnabledField = schema.fields.find((f) => f.key === 'pinEnabled');
  const accessPinField = schema.fields.find((f) => f.key === 'accessPin');
  assert.ok(pinEnabledField);
  assert.equal(pinEnabledField.type, 'boolean');
  assert.equal(pinEnabledField.default, false);
  assert.ok(accessPinField);
  assert.equal(accessPinField.secret, true);
  assert.equal(accessPinField.writeOnly, true);

  assert.equal(validateAccessPin('123').ok, false);
  assert.equal(validateAccessPin('1234').ok, true);

  const cfg = {
    permissionLevel: 'L0',
    allowRemoteWrite: false,
    channels: { loopback: true },
    orchestratorThinking: {},
    tunnelMode: 'quick',
    pinEnabled: false,
    pinSalt: '',
    pinHash: ''
  };

  const r1 = applyManagedSettingsToConfig(cfg, { pinEnabled: true, accessPin: '2468' });
  assert.equal(r1.pinChanged, true);
  assert.equal(cfg.pinEnabled, true);
  assert.ok(cfg.pinSalt.length === 32);
  assert.equal(cfg.pinHash, hashPinSecret('2468', cfg.pinSalt));
  assert.notEqual(cfg.pinHash, '2468');

  // Empty writeOnly accessPin when saving other settings must NOT wipe existing pinHash
  const savedHash = cfg.pinHash;
  const savedSalt = cfg.pinSalt;
  const r2 = applyManagedSettingsToConfig(cfg, { pinEnabled: true, accessPin: '' });
  assert.equal(r2.pinChanged, false);
  assert.equal(cfg.pinHash, savedHash);
  assert.equal(cfg.pinSalt, savedSalt);
});

test('MobileRemoteServer enforces PIN across API/SSE/WS, rate-limits wrong attempts, and invalidates sessions on epoch change', async () => {
  const token = 'tok-remote-pin-test-0123456789';
  const pinSalt = '00112233445566778899aabbccddeeff';
  let pinEpoch = 1;
  let pinConfig = {
    enabled: true,
    pinSalt,
    pinHash: hashPinSecret('4321', pinSalt),
    pinEpoch
  };

  const srv = new MobileRemoteServer({
    host: '127.0.0.1',
    port: 0,
    staticDir: '',
    getToken: () => token,
    getPermissionLevel: () => 'L2',
    isWriteEnabled: () => true,
    getPinConfig: () => ({ ...pinConfig, pinEpoch })
  });
  const started = await srv.start();
  const port = started.port;

  try {
    // 1. Without pairing token -> 401 UNAUTHORIZED
    const noTok = await requestJson(port, '/api/v1/auth/pin-status');
    assert.equal(noTok.status, 401);
    assert.equal(noTok.json.error, 'UNAUTHORIZED');

    // 2. With per-device session token, pin-status reports pinRequired=true, pinVerified=false
    const devSess = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 'pin-test-dev' } });
    const sessToken = devSess.token;
    const authHeaders = { Authorization: `Bearer ${sessToken}` };
    const statusBefore = await requestJson(port, '/api/v1/auth/pin-status', { headers: authHeaders });
    assert.equal(statusBefore.status, 200);
    assert.equal(statusBefore.json.pinRequired, true);
    assert.equal(statusBefore.json.pinVerified, false);

    // 3. Protected endpoints reject with 401 PIN_REQUIRED before verification
    const bootLocked = await requestJson(port, '/api/v1/bootstrap', { headers: authHeaders });
    assert.equal(bootLocked.status, 401);
    assert.equal(bootLocked.json.error, 'PIN_REQUIRED');

    const streamLocked = await requestJson(port, `/api/v1/stream?t=${sessToken}`);
    assert.equal(streamLocked.status, 401);
    assert.equal(streamLocked.json.error, 'PIN_REQUIRED');

    // 4. WebSocket /ws/pty rejects with 401 before upgrade when PIN is not verified
    const wsRes = await requestJson(port, `/ws/pty?t=${sessToken}`, {
      headers: { Connection: 'Upgrade', Upgrade: 'websocket' }
    });
    assert.equal(wsRes.status, 401);

    // 5. Wrong PIN decrements remainingAttempts and locks after 5 failures
    for (let i = 1; i <= 4; i++) {
      const bad = await requestJson(port, '/api/v1/auth/verify-pin', {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: { pin: '0000' }
      });
      assert.equal(bad.status, 401);
      assert.equal(bad.json.error, 'INVALID_PIN');
      assert.equal(bad.json.remainingAttempts, 5 - i);
    }
    const fifthBad = await requestJson(port, '/api/v1/auth/verify-pin', {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: { pin: '0000' }
    });
    assert.equal(fifthBad.status, 401);
    assert.equal(fifthBad.json.remainingAttempts, 0);
    assert.ok(fifthBad.json.lockedUntilMs > Date.now());

    // Even valid PIN is blocked while rate-limited
    const blocked = await requestJson(port, '/api/v1/auth/verify-pin', {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: { pin: '4321' }
    });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.json.error, 'PIN_RATE_LIMITED');

    // Reset rate limit window and verify correct PIN
    srv.pinRateLimits.clear();
    const okVerify = await requestJson(port, '/api/v1/auth/verify-pin', {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: { pin: '4321' }
    });
    assert.equal(okVerify.status, 200);
    assert.equal(okVerify.json.pinVerified, true);
    const pinSession = okVerify.json.pinSessionToken;
    assert.ok(pinSession && pinSession.length >= 32);

    // 6. Protected endpoint succeeds with X-Agy-Pin-Session
    const bootUnlocked = await requestJson(port, '/api/v1/bootstrap', {
      headers: { ...authHeaders, 'X-Agy-Pin-Session': pinSession }
    });
    assert.equal(bootUnlocked.status, 200);
    assert.equal(bootUnlocked.json.ok, true);

    // 7. Rotating pinEpoch / clearing PIN sessions immediately revokes prior session
    pinEpoch += 1;
    srv.clearPinSessions();
    const bootRevoked = await requestJson(port, '/api/v1/bootstrap', {
      headers: { ...authHeaders, 'X-Agy-Pin-Session': pinSession }
    });
    assert.equal(bootRevoked.status, 401);
    assert.equal(bootRevoked.json.error, 'PIN_REQUIRED');
  } finally {
    await srv.stop();
  }
});
