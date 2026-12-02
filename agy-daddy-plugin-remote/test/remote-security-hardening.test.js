'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const remoteSec = require('../src/tunnel-security');
const webChannel = require(path.resolve(__dirname, '../../agy-daddy-plugin-web/src/channel-config'));

test('S2: classifyRequestChannel blocks LAN/external header spoofing and matches web channel-config', () => {
  const onlyTailscale = { loopback: true, lan: false, tailscale: true, bonjour: false, cloudflare: false };
  const onlyCf = { loopback: true, lan: false, tailscale: false, bonjour: false, cloudflare: true };

  const lanReq = (headers, remoteAddress = '192.168.1.50') => ({
    headers,
    socket: { remoteAddress }
  });

  const spoofCases = [
    ['LAN normal', lanReq({}), 'lan', false],
    ['LAN spoof Host *.ts.net', lanReq({ host: 'evil.ts.net' }), 'lan', false],
    ['LAN spoof x-forwarded-host *.ts.net', lanReq({ 'x-forwarded-host': 'evil.ts.net' }), 'lan', false],
    ['LAN spoof tailscale-user-login', lanReq({ 'tailscale-user-login': 'a@b' }), 'lan', false],
    ['LAN Host *.local', lanReq({ host: 'mac.local' }), 'bonjour', false],
    ['LAN spoof cf-ray', lanReq({ 'cf-ray': '1' }), 'lan', false],
    ['LAN spoof cf-connecting-ip', lanReq({ 'cf-connecting-ip': '1.2.3.4' }), 'lan', false],
    ['LAN spoof cf-visitor', lanReq({ 'cf-visitor': '{"scheme":"https"}' }), 'lan', false],
    ['LAN spoof trycloudflare host', lanReq({ host: 'abc.trycloudflare.com' }), 'lan', false],
    ['External spoof Host *.ts.net', lanReq({ host: 'evil.ts.net' }, '8.8.8.8'), 'external', false],
    ['External spoof *.local', lanReq({ host: 'mac.local' }, '8.8.8.8'), 'external', false],
    ['External spoof cf-ray', lanReq({ 'cf-ray': '1' }, '8.8.8.8'), 'external', false]
  ];

  for (const [label, req, expectedChannel, expectedTailscaleAllowed] of spoofCases) {
    const r = remoteSec.classifyRequestChannel(req, { tunnelHostname: 'https://ag.example.com' });
    const w = webChannel.classifyRequestChannel(req, { tunnelHostname: 'https://ag.example.com' });
    assert.equal(r, expectedChannel, `${label}: remote channel mismatch`);
    assert.equal(w, expectedChannel, `${label}: web channel mismatch`);
    assert.equal(remoteSec.isChannelAllowed(r, onlyTailscale), expectedTailscaleAllowed, `${label}: allowed mismatch`);
    if (r === 'lan' || r === 'external') {
      assert.equal(remoteSec.isChannelAllowed(r, onlyCf), false, `${label}: cf-only must reject`);
    }
  }

  // Legitimate loopback tunnel & direct tailscale socket cases
  assert.equal(
    remoteSec.classifyRequestChannel({ headers: { 'cf-ray': 'ray-1' }, socket: { remoteAddress: '127.0.0.1' } }),
    'cloudflare'
  );
  assert.equal(
    remoteSec.classifyRequestChannel({ headers: { host: 'ag.example.com' }, socket: { remoteAddress: '127.0.0.1' } }, { tunnelHostname: 'https://ag.example.com' }),
    'cloudflare'
  );
  assert.equal(
    remoteSec.classifyRequestChannel({ headers: { 'x-forwarded-host': 'node.tail123.ts.net' }, socket: { remoteAddress: '::ffff:127.0.0.1' } }),
    'tailscale'
  );
  assert.equal(
    remoteSec.classifyRequestChannel({ headers: {}, socket: { remoteAddress: '100.64.10.2' } }),
    'tailscale'
  );
  assert.equal(
    remoteSec.classifyRequestChannel({ headers: {}, socket: { remoteAddress: 'fd7a:115c:a1e0::1' } }),
    'tailscale'
  );
});

const crypto = require('node:crypto');
const { MobileRemoteServer } = require('../src/pwa-server');

test('S3/F3: confirm tokens bind strictly to non-empty action, expire <=60s, are single-use, and never leak in 403 or /api/v1/confirm', async () => {
  const secret = 'confirm-secret-s3-f3';
  const now = 1_700_000_000_000;

  // F3: empty action / empty act must be rejected and cannot mint wildcard tokens
  assert.throws(() => remoteSec.createConfirmToken(secret, { action: '', now }), /CONFIRM_ACTION_REQUIRED/);
  assert.throws(() => remoteSec.createConfirmToken(secret, { action: '   ', now }), /CONFIRM_ACTION_REQUIRED/);

  const forgedEmptyActPayload = Buffer.from(JSON.stringify({ exp: now + 30_000, nonce: 'n1', act: '' }), 'utf8').toString('base64url');
  const forgedSig = crypto.createHmac('sha256', secret).update(forgedEmptyActPayload).digest('base64url');
  assert.equal(remoteSec.verifyConfirmToken(`${forgedEmptyActPayload}.${forgedSig}`, secret, { action: 'POST /api/v1/sessions', now }), false);

  // TTL clamped to <= 60s
  const longTtlTok = remoteSec.createConfirmToken(secret, { action: 'POST /api/v1/sessions', ttlMs: 999_999_999, now });
  assert.equal(remoteSec.verifyConfirmToken(longTtlTok, secret, { action: 'POST /api/v1/sessions', now: now + 60_000 }), true);
  assert.equal(remoteSec.verifyConfirmToken(longTtlTok, secret, { action: 'POST /api/v1/sessions', now: now + 60_001 }), false);

  // Action mismatch rejected, empty verify action rejected
  assert.equal(remoteSec.verifyConfirmToken(longTtlTok, secret, { action: '', now: now + 1000 }), false);
  assert.equal(remoteSec.verifyConfirmToken(longTtlTok, secret, { action: 'DELETE /api/v1/sessions/1', now: now + 1000 }), false);

  // HTTP server checks: 403 has no token, /api/v1/confirm disabled, code & token are single-use and action-bound
  let created = 0;
  const token = 's3-tok-'.padEnd(48, 'a');
  const srv = new MobileRemoteServer({
    port: 0,
    staticDir: '',
    getToken: () => token,
    getConfirmSecret: () => secret,
    getPermissionLevel: () => 'L1',
    isWriteEnabled: () => true,
    getChannels: () => ({ loopback: true, cloudflare: true }),
    v1Handlers: {
      createSession: async () => { created += 1; return { ok: true, created }; },
      togglePin: async () => ({ ok: true, pinned: true })
    }
  });
  await srv.start();
  try {
    const base = `http://127.0.0.1:${srv.port}`;
    const cfHeaders = { Authorization: `Bearer ${token}`, 'cf-ray': 'ray-s3', 'Content-Type': 'application/json' };

    // 1. Self-issue /api/v1/confirm must fail
    const selfIssue = await fetch(`${base}/api/v1/confirm`, {
      method: 'POST',
      headers: cfHeaders,
      body: JSON.stringify({ scope: 'session' })
    });
    assert.equal(selfIssue.status, 403);
    const selfJson = await selfIssue.json();
    assert.equal(selfJson.error, 'CONFIRM_SELF_ISSUE_DISABLED');
    assert.equal(selfJson.confirmToken, undefined);
    assert.equal(selfJson.sessionConfirmToken, undefined);

    // 2. First write returns 403 without any token
    const r1 = await fetch(`${base}/api/v1/sessions`, { method: 'POST', headers: cfHeaders, body: '{}' });
    assert.equal(r1.status, 403);
    const j1 = await r1.json();
    assert.equal(j1.error, 'CONFIRMATION_REQUIRED');
    assert.equal(j1.confirmToken, undefined);
    assert.equal(j1.sessionConfirmToken, undefined);
    assert.equal(j1.code, undefined);
    assert.ok(j1.confirmId);

    const pending = srv.listPendingConfirmations().find((p) => p.id === j1.confirmId);
    assert.match(pending?.code || '', /^\d{6}$/);

    // 3. Cannot use code for a different action
    const wrongAction = await fetch(`${base}/api/v1/sessions/pin`, {
      method: 'POST',
      headers: { ...cfHeaders, 'X-Agy-Confirm': pending.code },
      body: '{}'
    });
    assert.equal(wrongAction.status, 403);

    // 4. Correct action + code succeeds once, replay fails
    const r2 = await fetch(`${base}/api/v1/sessions`, {
      method: 'POST',
      headers: { ...cfHeaders, 'X-Agy-Confirm': pending.code },
      body: '{}'
    });
    assert.equal(r2.status, 200);
    assert.equal((await r2.json()).created, 1);

    const r3 = await fetch(`${base}/api/v1/sessions`, {
      method: 'POST',
      headers: { ...cfHeaders, 'X-Agy-Confirm': pending.code },
      body: '{}'
    });
    assert.equal(r3.status, 403);

    // 5. Host deny clears pending request and status endpoint reports denied without token
    const r4 = await fetch(`${base}/api/v1/sessions`, { method: 'POST', headers: cfHeaders, body: '{}' });
    const j4 = await r4.json();
    assert.equal(srv.decidePendingConfirmation(j4.confirmId, 'deny').status, 'denied');
    const stDenied = await fetch(`${base}/api/v1/confirm/status?id=${encodeURIComponent(j4.confirmId)}`, { headers: cfHeaders });
    const stDeniedJson = await stDenied.json();
    assert.equal(stDeniedJson.status, 'denied');
    assert.equal(stDeniedJson.confirmToken, undefined);
  } finally {
    await srv.stop();
  }
});

const fs = require('node:fs');
const os = require('node:os');
const { createMobileWorkspaceService, isSensitiveWorkspacePath } = require('../src/mobile-workspace');

test('S4: blocks all sensitive secret patterns (case-insensitive, symlink-aware) on L0 read, L2 write, and tree listing', async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-s4-'));
  try {
    const sensitiveFiles = [
      '.env',
      '.env.local',
      '.ENV.PRODUCTION',
      'certs/server.pem',
      'certs/PRIVATE.KEY',
      'certs/client.p12',
      'certs/bundle.PFX',
      'keys/id_rsa',
      'keys/id_rsa.pub',
      'keys/ID_ED25519_work',
      '.npmrc',
      '.pypirc',
      '.netrc',
      '.git/config',
      '.git-credentials',
      '.aws/credentials',
      '.ssh/config',
      '.docker/config.json'
    ];
    for (const rel of sensitiveFiles) {
      const full = path.join(ws, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, `SECRET=${rel}\n`);
    }
    fs.writeFileSync(path.join(ws, 'README.md'), '# Safe readme\n');
    fs.mkdirSync(path.join(ws, 'src'), { recursive: true });
    fs.writeFileSync(path.join(ws, 'src/app.js'), 'console.log(1);\n');

    // Symlinks pointing to sensitive files inside the same workspace
    fs.symlinkSync(path.join(ws, '.env'), path.join(ws, 'public-link.txt'));
    fs.symlinkSync(path.join(ws, '.ssh'), path.join(ws, 'safe-ssh-dir'));

    assert.equal(isSensitiveWorkspacePath('.env'), true);
    assert.equal(isSensitiveWorkspacePath('src/app.js'), false);

    let perm = 'L0';
    const token = 's4-tok-'.padEnd(48, 'b');
    const wsSvc = createMobileWorkspaceService({ allowedRoots: [ws] });
    const srv = new MobileRemoteServer({
      port: 0,
      staticDir: '',
      getToken: () => token,
      getPermissionLevel: () => perm,
      mobileWorkspace: wsSvc
    });
    await srv.start();
    try {
      const base = `http://127.0.0.1:${srv.port}`;
      const realWs = fs.realpathSync(ws);
      const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

      // L0 read blocked for every sensitive pattern + symlink
      for (const rel of [...sensitiveFiles, 'public-link.txt', 'safe-ssh-dir/config']) {
        const q = new URLSearchParams({ root: realWs, path: rel });
        const r = await fetch(`${base}/api/v1/fs/read?${q}`, { headers: auth });
        assert.equal(r.status, 403, `Expected 403 reading ${rel}`);
        const j = await r.json();
        assert.equal(j.error, 'SENSITIVE_FILE_BLOCKED', `Unexpected error for ${rel}`);
      }

      // Normal file still readable at L0
      const okRead = await fetch(`${base}/api/v1/fs/read?${new URLSearchParams({ root: realWs, path: 'README.md' })}`, { headers: auth });
      assert.equal(okRead.status, 200);

      // Tree hides all sensitive files, .aws/.ssh, and symlinks to sensitive targets
      const treeRes = await fetch(`${base}/api/v1/fs/tree?${new URLSearchParams({ root: realWs, depth: '4' })}`, { headers: auth });
      assert.equal(treeRes.status, 200);
      const treeJson = await treeRes.json();
      const collectPaths = (entries) => {
        const out = [];
        for (const e of entries || []) {
          out.push(e.path);
          if (Array.isArray(e.children)) out.push(...collectPaths(e.children));
        }
        return out;
      };
      const listed = collectPaths(treeJson.entries);
      assert.ok(listed.includes('README.md'));
      assert.ok(listed.includes('src/app.js'));
      for (const hidden of [...sensitiveFiles, '.aws', '.ssh', 'public-link.txt', 'safe-ssh-dir']) {
        assert.equal(listed.includes(hidden), false, `Tree must hide ${hidden}`);
      }

      // L2 write also blocked for sensitive files and symlinks to sensitive files
      perm = 'L2';
      for (const rel of ['.env', '.env.prod', 'certs/new.key', '.npmrc', '.ssh/authorized_keys', '.docker/config.json', 'public-link.txt']) {
        const w = await fetch(`${base}/api/v1/fs/write`, {
          method: 'PUT',
          headers: auth,
          body: JSON.stringify({ root: realWs, path: rel, content: 'overwritten' })
        });
        assert.equal(w.status, 403, `Expected 403 writing ${rel}`);
        const wj = await w.json();
        assert.equal(wj.error, 'SENSITIVE_FILE_BLOCKED');
      }
      assert.equal(fs.readFileSync(path.join(ws, '.env'), 'utf8'), 'SECRET=.env\n');
    } finally {
      await srv.stop();
    }
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('S5: URL token 302 redirect strips token, issues per-device expiring sessions, supports single-device revoke & full rotate, and redacts sensitive logs', async () => {
  const redacted = remoteSec.redactSensitiveText(
    'GET https://ag.example.com/?token=secret123&t=abc x-agy-token: mytok authorization: Bearer jwt_xyz Cookie: agy_remote_session=ags_999'
  );
  assert.equal(redacted.includes('secret123'), false);
  assert.equal(redacted.includes('abc'), false);
  assert.equal(redacted.includes('mytok'), false);
  assert.equal(redacted.includes('jwt_xyz'), false);
  assert.equal(redacted.includes('ags_999'), false);
  assert.match(redacted, /token=\[REDACTED\]/);
  assert.match(redacted, /x-agy-token: \[REDACTED\]/i);
  assert.match(redacted, /Bearer \[REDACTED\]/i);

  let pairingToken = 'pair-tok-'.padEnd(48, 'c');
  let ttlMs = 7 * 24 * 60 * 60 * 1000;
  const srv = new MobileRemoteServer({
    port: 0,
    staticDir: '',
    getToken: () => pairingToken,
    getSessionTtlMs: () => ttlMs,
    getChannels: () => ({ loopback: true, cloudflare: true }),
    v1Handlers: {
      listSessions: async () => ({ ok: true, sessions: [] })
    }
  });
  await srv.start();
  try {
    const base = `http://127.0.0.1:${srv.port}`;

    // 1. Visiting /?token=<pairingToken>&enter=1 redirects 302 stripping token & setting HttpOnly cookie
    const redir = await fetch(`${base}/?token=${pairingToken}&enter=1&session=s1`, { redirect: 'manual' });
    assert.equal(redir.status, 302);
    const location = redir.headers.get('location') || '';
    assert.equal(location, '/?enter=1&session=s1');
    assert.equal(location.includes(pairingToken), false);
    const setCookie = redir.headers.get('set-cookie') || '';
    assert.match(setCookie, /agy_remote_session=ags_/);
    assert.match(setCookie, /HttpOnly/i);
    const cookieHeader = setCookie.split(';')[0];

    // Cookie authenticates API without URL or Bearer token
    const sessCheck = await fetch(`${base}/api/v1/auth/session`, { headers: { Cookie: cookieHeader } });
    assert.equal(sessCheck.status, 200);
    const sessCheckJson = await sessCheck.json();
    assert.equal(sessCheckJson.authenticated, true);
    assert.ok(sessCheckJson.deviceId);

    // 2. Two devices exchange pairing token -> distinct per-device session tokens
    const exA = await fetch(`${base}/api/v1/auth/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-AG-Device-Hint': 'iPhone-A' },
      body: JSON.stringify({ token: pairingToken })
    });
    assert.equal(exA.status, 200);
    const devA = await exA.json();
    assert.match(devA.sessionToken, /^ags_/);

    const exB = await fetch(`${base}/api/v1/auth/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-AG-Device-Hint': 'iPad-B' },
      body: JSON.stringify({ token: pairingToken })
    });
    assert.equal(exB.status, 200);
    const devB = await exB.json();
    assert.match(devB.sessionToken, /^ags_/);
    assert.notEqual(devA.sessionToken, devB.sessionToken);
    assert.notEqual(devA.deviceId, devB.deviceId);

    // Host sees all issued devices
    const listed = srv.listDeviceSessions();
    assert.ok(listed.some((d) => d.id === devA.deviceId && d.deviceHint === 'iPhone-A'));
    assert.ok(listed.some((d) => d.id === devB.deviceId && d.deviceHint === 'iPad-B'));

    // Single-device revoke disconnects only device A; device B continues working
    const revRes = srv.revokeDeviceSession(devA.deviceId);
    assert.equal(revRes.ok, true);
    assert.equal(revRes.revoked, true);

    const probeA = await fetch(`${base}/api/v1/sessions`, { headers: { Authorization: `Bearer ${devA.sessionToken}` } });
    assert.equal(probeA.status, 401);
    const probeB = await fetch(`${base}/api/v1/sessions`, { headers: { Authorization: `Bearer ${devB.sessionToken}` } });
    assert.equal(probeB.status, 200);

    // Token rotation clears all device sessions
    pairingToken = 'rotated-tok-'.padEnd(48, 'd');
    srv.clearDeviceSessions();
    const probeBAfterRotate = await fetch(`${base}/api/v1/sessions`, { headers: { Authorization: `Bearer ${devB.sessionToken}` } });
    assert.equal(probeBAfterRotate.status, 401);

    // Expired session rejected
    const expiredSess = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 'Expired-Dev' } }, { now: Date.now() - 10 * 24 * 60 * 60 * 1000 });
    assert.equal(srv.verifyDeviceSession(expiredSess.token), null);
  } finally {
    await srv.stop();
  }
});

const { validateSubscriptionInput, createWebPushManager } = require('../src/web-push');

test('S6: Web Push restricts endpoints to https + known push providers and requires L1+ on subscribe/unsubscribe/test', async () => {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const keys = {
    p256dh: ecdh.getPublicKey().toString('base64url'),
    auth: crypto.randomBytes(16).toString('base64url')
  };

  // Valid known push providers
  for (const okEndpoint of [
    'https://fcm.googleapis.com/fcm/send/abc',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://web.push.apple.com/QBS123',
    'https://wns2-bl2p.notify.windows.com/w/?token=xyz'
  ]) {
    assert.equal(validateSubscriptionInput({ endpoint: okEndpoint, keys }).ok, true, `Expected valid: ${okEndpoint}`);
  }

  // Disallowed / SSRF / protocol / suffix-spoof endpoints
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
    const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const validSub = { endpoint: 'https://fcm.googleapis.com/fcm/send/s6', keys };

    // L0 cannot subscribe, unsubscribe, or test push
    assert.equal((await fetch(`${base}/api/v1/push/subscribe`, { method: 'POST', headers: auth, body: JSON.stringify({ subscription: validSub }) })).status, 403);
    assert.equal((await fetch(`${base}/api/v1/push/subscribe`, { method: 'DELETE', headers: auth, body: JSON.stringify({ endpoint: validSub.endpoint }) })).status, 403);
    assert.equal((await fetch(`${base}/api/v1/push/test`, { method: 'POST', headers: auth, body: '{}' })).status, 403);

    // L1 can subscribe with whitelisted endpoint, but SSRF endpoint is rejected 400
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

test('S8: rate limiter isolates Cloudflare visitors via trusted cf-connecting-ip, ignores spoofed headers from LAN/missing sockets, prunes expired entries, and caps Map size', () => {
  const srv = new MobileRemoteServer({ port: 0, staticDir: '' });
  const now = 1_700_000_000_000;

  // 1. Cloudflare visitors over loopback socket are isolated per cf-connecting-ip
  const cfVisitorA = { headers: { 'cf-connecting-ip': '203.0.113.10' }, socket: { remoteAddress: '127.0.0.1' } };
  const cfVisitorB = { headers: { 'cf-connecting-ip': '203.0.113.11' }, socket: { remoteAddress: '127.0.0.1' } };
  for (let i = 0; i < 20; i++) {
    assert.equal(srv._checkRedeemRateLimit(cfVisitorA, now), true);
  }
  assert.equal(srv._checkRedeemRateLimit(cfVisitorA, now), false);
  // Visitor B is unaffected by visitor A exhausting quota
  assert.equal(srv._checkRedeemRateLimit(cfVisitorB, now), true);

  // 2. Non-loopback socket cannot spoof cf-connecting-ip to evade rate limit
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

  // 3. Missing socket remoteAddress never defaults to trusting cf-connecting-ip
  assert.equal(srv._resolveRateLimitKey({ headers: { 'cf-connecting-ip': '1.1.1.1' }, socket: {} }), 'unknown');

  // 4. Expired entries are pruned and Map size is bounded
  for (let i = 0; i < 2500; i++) {
    srv._checkRedeemRateLimit({ headers: {}, socket: { remoteAddress: `10.0.${Math.floor(i / 256)}.${i % 256}` } }, now + 1000);
  }
  assert.ok(srv.redeemRateLimits.size <= 2048);

  // After window expires, pruning removes stale entries
  srv._checkRedeemRateLimit(cfVisitorB, now + 120_000);
  assert.equal(srv.redeemRateLimits.size, 1);
});
