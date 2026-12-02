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
    const devSess = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 's3-dev' } }, { channel: 'cloudflare' });
    const cfHeaders = { Authorization: `Bearer ${devSess.token}`, 'cf-ray': 'ray-s3', 'Content-Type': 'application/json' };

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
      headers: { ...cfHeaders, 'X-Agy-Confirm': pending.code, 'X-Agy-Confirm-Id': j1.confirmId },
      body: '{}'
    });
    assert.equal(wrongAction.status, 403);

    // 4. Correct action + code succeeds once, replay fails
    const r2 = await fetch(`${base}/api/v1/sessions`, {
      method: 'POST',
      headers: { ...cfHeaders, 'X-Agy-Confirm': pending.code, 'X-Agy-Confirm-Id': j1.confirmId },
      body: '{}'
    });
    assert.equal(r2.status, 200);
    assert.equal((await r2.json()).created, 1);

    const r3 = await fetch(`${base}/api/v1/sessions`, {
      method: 'POST',
      headers: { ...cfHeaders, 'X-Agy-Confirm': pending.code, 'X-Agy-Confirm-Id': j1.confirmId },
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
const {
  createMobileWorkspaceService,
  isSensitiveWorkspacePath,
  unquoteGitPath,
  filterSensitiveGitDiff
} = require('../src/mobile-workspace');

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
      const devSess = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 's4-dev' } });
      const auth = { Authorization: `Bearer ${devSess.token}`, 'Content-Type': 'application/json' };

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

    // 0. Raw long-term pairing token cannot authenticate APIs, /api/v1/auth/session, /api/v1/auth/exchange, or /?token=
    const rawApiRes = await fetch(`${base}/api/v1/sessions`, { headers: { Authorization: `Bearer ${pairingToken}` } });
    assert.equal(rawApiRes.status, 401);
    const rawSessRes = await fetch(`${base}/api/v1/auth/session`, { headers: { Authorization: `Bearer ${pairingToken}` } });
    assert.equal(rawSessRes.status, 200);
    assert.equal((await rawSessRes.json()).authenticated, false);
    const rawExRes = await fetch(`${base}/api/v1/auth/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: pairingToken })
    });
    assert.equal(rawExRes.status, 401);
    const rawRedir = await fetch(`${base}/?token=${pairingToken}&enter=1`, { redirect: 'manual' });
    assert.equal(rawRedir.status, 200);
    assert.equal(rawRedir.headers.get('set-cookie'), null);

    // 1. Visiting /?token=<singleUseTicket>&enter=1 redirects 302 stripping token & setting HttpOnly cookie, and cannot be replayed
    const bootTicket = srv.issuePairingTicket().ticket;
    const redir = await fetch(`${base}/?token=${bootTicket}&enter=1&session=s1`, { redirect: 'manual' });
    assert.equal(redir.status, 302);
    const location = redir.headers.get('location') || '';
    assert.equal(location, '/?enter=1&session=s1');
    assert.equal(location.includes(bootTicket), false);
    const setCookie = redir.headers.get('set-cookie') || '';
    assert.match(setCookie, /agy_remote_session=ags_/);
    assert.match(setCookie, /HttpOnly/i);
    const cookieHeader = setCookie.split(';')[0];

    const replayTicket = await fetch(`${base}/?token=${bootTicket}&enter=1`, { redirect: 'manual' });
    assert.equal(replayTicket.status, 200);
    assert.equal(replayTicket.headers.get('set-cookie'), null);

    // Cookie authenticates API without URL or Bearer token
    const sessCheck = await fetch(`${base}/api/v1/auth/session`, { headers: { Cookie: cookieHeader } });
    assert.equal(sessCheck.status, 200);
    const sessCheckJson = await sessCheck.json();
    assert.equal(sessCheckJson.authenticated, true);
    assert.ok(sessCheckJson.deviceId);

    // 2. Two devices exchange separate single-use pairing tickets -> distinct per-device session tokens
    const ticketA = srv.issuePairingTicket().ticket;
    const exA = await fetch(`${base}/api/v1/auth/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-AG-Device-Hint': 'iPhone-A' },
      body: JSON.stringify({ token: ticketA })
    });
    assert.equal(exA.status, 200);
    const devA = await exA.json();
    assert.match(devA.sessionToken, /^ags_/);

    // Reusing ticketA fails 401
    const exAReplay = await fetch(`${base}/api/v1/auth/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: ticketA })
    });
    assert.equal(exAReplay.status, 401);

    const ticketB = srv.issuePairingTicket().ticket;
    const exB = await fetch(`${base}/api/v1/auth/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-AG-Device-Hint': 'iPad-B' },
      body: JSON.stringify({ token: ticketB })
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
    const devSess = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 's6-dev' } });
    const auth = { Authorization: `Bearer ${devSess.token}`, 'Content-Type': 'application/json' };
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

test('Review-1 (S3): remote.status mobile command sanitizes host status across L0/L1/L2 and never leaks confirm codes or pairing tokens', async () => {
  const HOST_ROOT = process.env.AGY_DADDY_HOST_DIR
    ? path.resolve(process.env.AGY_DADDY_HOST_DIR)
    : path.resolve(__dirname, '..', '..', 'agy-daddy-host');
  const { createMockHostHarness } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));
  const PLUGIN_ROOT = path.resolve(__dirname, '..');

  const harness = createMockHostHarness();
  try {
    const { port: bridgePort } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort, hostToken: harness.bridge.hostToken });
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    const remoteSvc = harness.bus.getServiceProxy('remote');
    await harness.updatePluginSettings('agy-daddy.remote', { cloudflare: true, permissionLevel: 'L1', allowRemoteWrite: true });
    const st = await remoteSvc.getStatus();
    const { ticket } = await remoteSvc.issuePairingTicket();
    const ex = await fetch(`${st.url}/api/v1/auth/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: ticket })
    });
    const sessionToken = (await ex.json()).sessionToken;
    const auth = { Authorization: `Bearer ${sessionToken}`, 'Content-Type': 'application/json' };

    // Trigger pending confirmation via Cloudflare so host has an active 6-digit confirm code
    const cfRes = await fetch(`${st.url}/api/v1/sessions`, {
      method: 'POST',
      headers: { ...auth, 'cf-ray': 'cf-s3-leak' },
      body: '{}'
    });
    assert.equal(cfRes.status, 403);
    const hostStatusBefore = await remoteSvc.getStatus();
    assert.ok(Array.isArray(hostStatusBefore.pendingConfirmations) && hostStatusBefore.pendingConfirmations.length >= 1);
    const secretCode = hostStatusBefore.pendingConfirmations[0].code;
    assert.match(secretCode, /^\d{6}$/);

    // Check mobile remote.status at L0, L1, L2
    for (const level of ['L0', 'L1', 'L2']) {
      await harness.updatePluginSettings('agy-daddy.remote', { permissionLevel: level, allowRemoteWrite: level !== 'L0' });
      const mobRes = await fetch(`${st.url}/api/v1/commands/run`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ commandId: 'remote.status' })
      });
      assert.equal(mobRes.status, 200);
      const mobText = await mobRes.text();
      const mobJson = JSON.parse(mobText);
      assert.equal('pendingConfirmations' in mobJson.result, false, `${level}: must not expose pendingConfirmations`);
      assert.equal('tokenPreview' in mobJson.result, false, `${level}: must not expose tokenPreview`);
      assert.equal('deviceSessions' in mobJson.result, false, `${level}: must not expose deviceSessions`);
      assert.equal('pcWeb' in mobJson.result, false, `${level}: must not expose pcWeb`);
      assert.equal(mobText.includes(secretCode), false, `${level}: must not leak 6-digit confirm code`);
      assert.equal(String(mobJson.result.primaryUrl || '').includes('?t='), false, `${level}: primaryUrl must be tokenless`);
      assert.equal(String(mobJson.result.primaryUrl || '').includes('?token='), false, `${level}: primaryUrl must be tokenless`);
      assert.equal(mobJson.result.pendingConfirmationsCount >= 1, true);
    }

    await harness.unloadPlugin('agy-daddy.remote');
    harness.assertCleanDispose('agy-daddy.remote');
  } finally {
    await harness.cleanup();
  }
});

test('Review-2 & Review-3 (S3): legacy POST /api/action requires Cloudflare confirm; confirm binds to deviceId, locks after 5 bad codes, and never evicts unexpired nonces', async () => {
  let actionCount = 0;
  const srv = new MobileRemoteServer({
    port: 0,
    staticDir: '',
    getToken: () => 'pair-r2-r3',
    getConfirmSecret: () => 'confirm-secret-r2-r3',
    getPermissionLevel: () => 'L1',
    isWriteEnabled: () => true,
    getChannels: () => ({ loopback: true, cloudflare: true }),
    onAction: async (body) => {
      actionCount += 1;
      return { ok: true, action: body.action, count: actionCount };
    }
  });
  await srv.start();
  try {
    const base = `http://127.0.0.1:${srv.port}`;
    const devA = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 'dev-A' } }, { channel: 'cloudflare' });
    const devB = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 'dev-B' } }, { channel: 'cloudflare' });
    const cfA = { Authorization: `Bearer ${devA.token}`, 'cf-ray': 'ray-a', 'Content-Type': 'application/json' };
    const cfB = { Authorization: `Bearer ${devB.token}`, 'cf-ray': 'ray-b', 'Content-Type': 'application/json' };

    // Review-2: legacy POST /api/action over Cloudflare requires confirmation
    const leg1 = await fetch(`${base}/api/action`, {
      method: 'POST',
      headers: cfA,
      body: JSON.stringify({ action: 'compact' })
    });
    assert.equal(leg1.status, 403);
    const jLeg1 = await leg1.json();
    assert.equal(jLeg1.error, 'CONFIRMATION_REQUIRED');
    const confirmId = jLeg1.confirmId;

    // Review-3: Device B cannot poll Device A's confirm/status
    const pollB = await fetch(`${base}/api/v1/confirm/status?id=${encodeURIComponent(confirmId)}`, { headers: cfB });
    assert.equal(pollB.status, 403);
    assert.equal((await pollB.json()).error, 'CONFIRM_DEVICE_MISMATCH');

    // Device A can poll its own status (pending, no confirmToken)
    const pollA = await fetch(`${base}/api/v1/confirm/status?id=${encodeURIComponent(confirmId)}`, { headers: cfA });
    assert.equal(pollA.status, 200);
    assert.equal((await pollA.json()).status, 'pending');

    // Device B cannot consume Device A's 6-digit code
    const codeA = srv.listPendingConfirmations().find((p) => p.id === confirmId).code;
    const stealB = await fetch(`${base}/api/action`, {
      method: 'POST',
      headers: { ...cfB, 'X-Agy-Confirm': codeA, 'X-Agy-Confirm-Id': confirmId },
      body: JSON.stringify({ action: 'compact' })
    });
    assert.equal(stealB.status, 403);

    // Device A can approve via host decision and token is bound to Device A
    const decided = srv.decidePendingConfirmation(confirmId, 'approve');
    assert.equal(decided.status, 'approved');
    const pollAApproved = await (await fetch(`${base}/api/v1/confirm/status?id=${encodeURIComponent(confirmId)}`, { headers: cfA })).json();
    assert.ok(pollAApproved.confirmToken);

    // Device B cannot use Device A's confirmToken
    const tokStealB = await fetch(`${base}/api/action`, {
      method: 'POST',
      headers: { ...cfB, 'X-Agy-Confirm': pollAApproved.confirmToken, 'X-Agy-Confirm-Id': confirmId },
      body: JSON.stringify({ action: 'compact' })
    });
    assert.equal(tokStealB.status, 403);

    // Device A succeeds once with its confirmToken + matching confirmId, replay fails
    const legOk = await fetch(`${base}/api/action`, {
      method: 'POST',
      headers: { ...cfA, 'X-Agy-Confirm': pollAApproved.confirmToken, 'X-Agy-Confirm-Id': confirmId },
      body: JSON.stringify({ action: 'compact' })
    });
    assert.equal(legOk.status, 200);
    assert.equal((await legOk.json()).count, 1);

    const legReplay = await fetch(`${base}/api/action`, {
      method: 'POST',
      headers: { ...cfA, 'X-Agy-Confirm': pollAApproved.confirmToken, 'X-Agy-Confirm-Id': confirmId },
      body: JSON.stringify({ action: 'compact' })
    });
    assert.equal(legReplay.status, 403);

    // Review-3: 6-digit wrong code attempts lock after 5 tries
    const attemptReq = await fetch(`${base}/api/action`, {
      method: 'POST',
      headers: cfA,
      body: JSON.stringify({ action: 'compact' })
    });
    assert.equal(attemptReq.status, 403);
    const attemptCid = (await attemptReq.json()).confirmId;
    const realCode = srv.listPendingConfirmations().find((p) => p.id === attemptCid).code;
    const wrongCode = realCode === '000000' ? '000001' : '000000';
    for (let i = 1; i <= 4; i++) {
      const r = await fetch(`${base}/api/action`, {
        method: 'POST',
        headers: { ...cfA, 'X-Agy-Confirm': wrongCode, 'X-Agy-Confirm-Id': attemptCid },
        body: JSON.stringify({ action: 'compact' })
      });
      assert.equal(r.status, 403);
      const j = await r.json();
      assert.equal(j.confirmId, attemptCid);
      assert.equal(j.remainingAttempts, 5 - i);
    }
    const fifth = await fetch(`${base}/api/action`, {
      method: 'POST',
      headers: { ...cfA, 'X-Agy-Confirm': wrongCode, 'X-Agy-Confirm-Id': attemptCid },
      body: JSON.stringify({ action: 'compact' })
    });
    assert.equal(fifth.status, 403);
    assert.equal((await fifth.json()).error, 'CONFIRM_ATTEMPTS_EXCEEDED');

    // Review-3: usedConfirmNonces preserves unexpired entries at 4096 cap (never evicts unexpired nonce)
    const now = Date.now();
    assert.equal(srv._consumeConfirmNonce('first-unexpired', now + 60_000, now), true);
    const remaining = 4096 - srv.usedConfirmNonces.size;
    for (let i = 0; i < remaining; i++) {
      assert.equal(srv._consumeConfirmNonce(`fill-${i}`, now + 60_000, now), true);
    }
    assert.equal(srv._consumeConfirmNonce('overflow-nonce', now + 60_000, now), false);
    assert.equal(srv.usedConfirmNonces.has('first-unexpired'), true);
  } finally {
    await srv.stop();
  }
});

test('Review-4 (S4): .env. boundary and /api/v1/git/diff blocks/strips sensitive tracked, staged, and symlinked files', async (t) => {
  const { execFileSync } = require('node:child_process');
  assert.equal(isSensitiveWorkspacePath('.env.'), true);
  assert.equal(isSensitiveWorkspacePath('.ENV.'), true);

  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-s4-git-'));
  try {
    execFileSync('git', ['init'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repo, stdio: 'ignore' });
    fs.writeFileSync(path.join(repo, 'app.js'), 'const a = 1;\n');
    execFileSync('git', ['add', 'app.js'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repo, stdio: 'ignore' });

    // Modify normal file + tracked/staged sensitive files + symlink to .env
    const isWin = process.platform === 'win32';
    fs.writeFileSync(path.join(repo, 'app.js'), 'const a = 2;\n');
    fs.writeFileSync(path.join(repo, '.env'), 'SECRET_ENV_VAL=topsecret1\n');
    fs.writeFileSync(path.join(repo, 'private.key'), 'PRIVATE_KEY_DATA\n');
    const filesToStage = ['.env', 'private.key'];
    if (!isWin) {
      // Windows NTFS strips trailing dots on paths like ".env."; path policy for ".env." is still asserted below
      fs.writeFileSync(path.join(repo, '.env.'), 'SECRET_DOT_VAL=topsecret2\n');
      filesToStage.push('.env.');
    }
    let hasSymlink = false;
    try {
      fs.symlinkSync(path.join(repo, '.env'), path.join(repo, 'link-to-env.txt'), 'file');
      hasSymlink = true;
    } catch (err) {
      if (isWin && (err?.code === 'EPERM' || err?.code === 'EACCES')) {
        t.diagnostic(`Skipping Windows symlink fixture creation due to ${err.code}`);
      } else {
        throw err;
      }
    }
    execFileSync('git', ['add', ...filesToStage], { cwd: repo, stdio: 'ignore' });

    const wsSvc = createMobileWorkspaceService({ allowedRoots: [repo] });
    const srv = new MobileRemoteServer({
      port: 0,
      staticDir: '',
      getToken: () => 'tok-s4-git',
      getPermissionLevel: () => 'L0',
      mobileWorkspace: wsSvc
    });
    await srv.start();
    try {
      const base = `http://127.0.0.1:${srv.port}`;
      const realRepo = fs.realpathSync(repo);
      const devSess = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 's4-git' } });
      const auth = { Authorization: `Bearer ${devSess.token}` };

      // Single-file diff for .env, .env., private.key, and (when present) symlink-to-env returns 403 on all platforms
      const singleChecks = ['.env', '.env.', 'private.key', ...(hasSymlink ? ['link-to-env.txt'] : [])];
      for (const rel of singleChecks) {
        const res = await fetch(`${base}/api/v1/git/diff?${new URLSearchParams({ root: realRepo, path: rel })}`, { headers: auth });
        assert.equal(res.status, 403, `Expected 403 git diff for ${rel}`);
        assert.equal((await res.json()).error, 'SENSITIVE_FILE_BLOCKED');
      }

      // Whole-repo diff omits all sensitive files from both files[] and diffText
      const allRes = await fetch(`${base}/api/v1/git/diff?${new URLSearchParams({ root: realRepo })}`, { headers: auth });
      assert.equal(allRes.status, 200);
      const allJson = await allRes.json();
      assert.ok(allJson.files.some((f) => f.path === 'app.js'));
      assert.equal(allJson.files.some((f) => ['.env', '.env.', 'private.key', 'link-to-env.txt'].includes(f.path)), false);
      assert.match(allJson.diffText, /const a = 2;/);
      assert.equal(allJson.diffText.includes('SECRET_ENV_VAL'), false);
      assert.equal(allJson.diffText.includes('SECRET_DOT_VAL'), false);
      assert.equal(allJson.diffText.includes('PRIVATE_KEY_DATA'), false);
    } finally {
      await srv.stop();
    }
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('Review-6 & Review-7 (S5): revoke/rotate terminates live SSE & WS PTY connections; logout clears session & cookie; Tailscale direct HTTP omits Secure cookie', async () => {
  const http = require('node:http');
  const net = require('node:net');
  const { createSseBroker } = require('../src/sse-broker');

  const broker = createSseBroker({ heartbeatIntervalMs: 0, pollIntervalMs: 0 });
  const ptySockets = [];
  const srv = new MobileRemoteServer({
    port: 0,
    staticDir: '',
    getToken: () => 'tok-r6-r7',
    getPermissionLevel: () => 'L2',
    isWriteEnabled: () => true,
    getChannels: () => ({ loopback: true, tailscale: true, cloudflare: true }),
    sseBroker: broker,
    onPtyUpgrade: (req, socket) => {
      const key = req.headers['sec-websocket-key'];
      const accept = crypto.createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
      socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
      ptySockets.push(socket);
    }
  });
  await srv.start();
  try {
    const base = `http://127.0.0.1:${srv.port}`;
    const devA = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 'live-A' } });
    const devB = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 'live-B' } });

    const openRawSse = (tok) => new Promise((resolve, reject) => {
      const req = http.get(`${base}/api/v1/stream?t=${encodeURIComponent(tok)}`, (res) => {
        let closed = false;
        const onClosed = new Promise((r) => {
          res.on('end', () => { closed = true; r('end'); });
          res.on('close', () => { closed = true; r('close'); });
        });
        res.resume();
        resolve({ status: res.statusCode, isClosed: () => closed, onClosed, req });
      });
      req.on('error', reject);
    });

    const openRawWs = (tok) => new Promise((resolve, reject) => {
      const sock = net.createConnection({ host: '127.0.0.1', port: srv.port }, () => {
        const wsKey = crypto.randomBytes(16).toString('base64');
        sock.write(`GET /ws/pty?t=${encodeURIComponent(tok)} HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${wsKey}\r\nSec-WebSocket-Version: 13\r\n\r\n`);
      });
      let upgraded = false;
      const onClosed = new Promise((r) => sock.on('close', () => r(true)));
      sock.on('data', (chunk) => {
        if (!upgraded && chunk.toString('utf8').includes('101 Switching Protocols')) {
          upgraded = true;
          resolve({ sock, onClosed });
        }
      });
      sock.on('error', reject);
    });

    const sseA = await openRawSse(devA.token);
    const sseB = await openRawSse(devB.token);
    const wsA = await openRawWs(devA.token);
    const wsB = await openRawWs(devB.token);
    assert.equal(sseA.status, 200);
    assert.equal(sseB.status, 200);

    // Revoking Device A immediately closes Device A's SSE and PTY WS while leaving Device B open
    srv.revokeDeviceSession(devA.id);
    await Promise.all([sseA.onClosed, wsA.onClosed]);
    assert.equal(sseB.isClosed(), false);
    assert.equal(wsB.sock.destroyed, false);

    // Clearing all sessions (rotate) immediately closes Device B's SSE and PTY WS
    srv.clearDeviceSessions();
    await Promise.all([sseB.onClosed, wsB.onClosed]);

    // Logout revokes session and clears cookie (Max-Age=0)
    const devC = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 'logout-C' } });
    const logoutRes = await fetch(`${base}/api/v1/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${devC.token}` }
    });
    assert.equal(logoutRes.status, 200);
    assert.match(logoutRes.headers.get('set-cookie') || '', /Max-Age=0/);
    assert.equal((await fetch(`${base}/api/v1/sessions`, { headers: { Authorization: `Bearer ${devC.token}` } })).status, 401);

    // Review-7: Cookie Secure flag matches actual HTTPS transport
    assert.equal(srv._isHttpsRequest({ socket: { remoteAddress: '100.64.10.2', encrypted: false }, headers: { host: '100.64.10.2:18765' } }, 'tailscale'), false);
    assert.equal(srv._buildDeviceSessionCookie('ags_x', 60000, 'tailscale', { socket: { remoteAddress: '100.64.10.2', encrypted: false }, headers: { host: '100.64.10.2:18765' } }).includes('; Secure'), false);
    assert.equal(srv._isHttpsRequest({ socket: { remoteAddress: '127.0.0.1' }, headers: { host: 'node.tail123.ts.net' } }, 'tailscale'), true);
    assert.equal(srv._buildDeviceSessionCookie('ags_x', 60000, 'tailscale', { socket: { remoteAddress: '127.0.0.1' }, headers: { host: 'node.tail123.ts.net' } }).includes('; Secure'), true);
    assert.equal(srv._buildDeviceSessionCookie('ags_x', 60000, 'cloudflare', { socket: { remoteAddress: '127.0.0.1' }, headers: { 'cf-ray': 'r1' } }).includes('; Secure'), true);
  } finally {
    broker.dispose();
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

  // Bare wildcard domains must be rejected
  for (const bare of [
    'https://push.services.mozilla.com/wpush/v2/abc',
    'https://push.apple.com/QBS123',
    'https://notify.windows.com/w/?token=xyz'
  ]) {
    assert.equal(validateSubscriptionInput({ endpoint: bare, keys }).ok, false, `Expected bare domain rejected: ${bare}`);
  }

  // Legacy stored disallowed subscription must NOT trigger fetchImpl; valid subscription must pass redirect: 'error'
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

  // 3xx redirect from custom fetch is treated as failed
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

test('Review-9 (S2) & Review-10 (S8) & Redaction: proxy headers rejected over HTTP/WS without proxySecret; rate-limit capacity preserves active buckets; bare & JSON tokens redacted', async () => {
  const net = require('node:net');

  // Review-9: classifyRequestChannel parity with web even when proxySecret is empty
  const proxyReq = { headers: { 'x-agy-proxy-channel': 'loopback', 'x-agy-proxy-secret': 'anything' }, socket: { remoteAddress: '127.0.0.1' } };
  assert.equal(remoteSec.classifyRequestChannel(proxyReq, { tunnelHostname: 'https://ag.example.com' }), 'external');
  assert.equal(webChannel.classifyRequestChannel(proxyReq, { tunnelHostname: 'https://ag.example.com' }), 'external');

  const srv = new MobileRemoteServer({
    port: 0,
    staticDir: '',
    maxRateLimitEntries: 3,
    getToken: () => 'tok-r9-r10',
    getProxySecret: () => 'real-proxy-sec',
    getPermissionLevel: () => 'L2',
    getChannels: () => ({ loopback: true })
  });
  await srv.start();
  try {
    const base = `http://127.0.0.1:${srv.port}`;
    const httpSpoof = await fetch(`${base}/api/ping`, {
      headers: { 'x-agy-proxy-channel': 'loopback', 'x-agy-proxy-secret': 'wrong' }
    });
    assert.equal(httpSpoof.status, 403);
    assert.equal((await httpSpoof.json()).channel, 'external');

    const wsStatus = await new Promise((resolve, reject) => {
      const sock = net.createConnection({ host: '127.0.0.1', port: srv.port }, () => {
        const wsKey = crypto.randomBytes(16).toString('base64');
        sock.write(`GET /ws/pty HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${wsKey}\r\nSec-WebSocket-Version: 13\r\nx-agy-proxy-channel: loopback\r\nx-agy-proxy-secret: wrong\r\n\r\n`);
      });
      sock.once('data', (d) => {
        resolve(d.toString('utf8').split('\r\n')[0]);
        sock.destroy();
      });
      sock.on('error', reject);
    });
    assert.match(wsStatus, /^HTTP\/1\.1 403 /);

    // Review-10: full rate-limit map preserves existing active/locked buckets instead of evicting them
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

  // Redaction: bare token= and JSON structured headers
  const bareRedacted = remoteSec.redactSensitiveText('token=bare_secret_1 t=t_bare_2');
  assert.equal(bareRedacted.includes('bare_secret_1'), false);
  assert.equal(bareRedacted.includes('t_bare_2'), false);
  const jsonRedacted = remoteSec.redactSensitiveText(JSON.stringify({
    authorization: 'Bearer json_jwt_123',
    'x-agy-token': 'json_tok_456',
    cookie: 'agy_remote_session=ags_cookie_789; Path=/'
  }));
  assert.equal(jsonRedacted.includes('json_jwt_123'), false);
  assert.equal(jsonRedacted.includes('json_tok_456'), false);
  assert.equal(jsonRedacted.includes('ags_cookie_789'), false);
});

test('Review2-1 (S5): switch tickets are bound to source device lifecycle, auth generation, and channel checks', async () => {
  let channelsCfg = { loopback: true, tailscale: true, cloudflare: true };
  const srv = new MobileRemoteServer({
    port: 0,
    staticDir: '',
    getToken: () => 'tok-switch-review2',
    getPermissionLevel: () => 'L1',
    getChannels: () => channelsCfg
  });
  await srv.start();
  try {
    const base = `http://127.0.0.1:${srv.port}`;

    // 1. Revoking the issuing device invalidates its unredeemed switch ticket
    const dev1 = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 'dev-sw-1' } }, { channel: 'cloudflare' });
    const t1Res = await fetch(`${base}/api/v1/channels/switch-ticket`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${dev1.token}`, 'cf-ray': 'ray-sw-1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetChannel: 'tailscale', sessionId: 's-1', draftText: 'draft-1' })
    });
    assert.equal(t1Res.status, 200);
    const t1 = (await t1Res.json()).ticket;
    srv.revokeDeviceSession(dev1.id);

    const redeemRevoked = await fetch(`${base}/api/v1/channels/redeem-ticket`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket: t1 })
    });
    assert.equal(redeemRevoked.status, 401);
    assert.equal((await redeemRevoked.json()).error, 'INVALID_OR_EXPIRED_TICKET');

    // 2. Logout (/api/v1/auth/logout) also invalidates unredeemed switch tickets
    const dev2 = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 'dev-sw-2' } }, { channel: 'loopback' });
    const t2Res = await fetch(`${base}/api/v1/channels/switch-ticket`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${dev2.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetChannel: 'tailscale' })
    });
    const t2 = (await t2Res.json()).ticket;
    const logoutRes = await fetch(`${base}/api/v1/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${dev2.token}` }
    });
    assert.equal(logoutRes.status, 200);
    const redeemLoggedOut = await fetch(`${base}/api/v1/channels/redeem-ticket`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket: t2 })
    });
    assert.equal(redeemLoggedOut.status, 401);

    // 3. Expired issuing session invalidates its switch ticket
    const dev3 = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 'dev-sw-3' } }, { channel: 'loopback' });
    const t3Res = await fetch(`${base}/api/v1/channels/switch-ticket`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${dev3.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetChannel: 'loopback' })
    });
    const t3 = (await t3Res.json()).ticket;
    srv.deviceSessions.get(dev3.token).expiresAt = Date.now() - 1000;
    const redeemExpiredSess = await fetch(`${base}/api/v1/channels/redeem-ticket`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket: t3 })
    });
    assert.equal(redeemExpiredSess.status, 401);

    // 4. clearDeviceSessions() (authEpoch rotate) clears all switch tickets & increments authGeneration
    const dev4 = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 'dev-sw-4' } }, { channel: 'loopback' });
    const t4Res = await fetch(`${base}/api/v1/channels/switch-ticket`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${dev4.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetChannel: 'loopback' })
    });
    const t4 = (await t4Res.json()).ticket;
    srv.clearDeviceSessions();
    const redeemRotated = await fetch(`${base}/api/v1/channels/redeem-ticket`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket: t4 })
    });
    assert.equal(redeemRotated.status, 401);

    // 5. Channel validation: disabled targetChannel or mismatched non-loopback targetChannel is rejected
    const dev5 = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 'dev-sw-5' } }, { channel: 'loopback' });
    const t5Res = await fetch(`${base}/api/v1/channels/switch-ticket`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${dev5.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetChannel: 'tailscale' })
    });
    const t5 = (await t5Res.json()).ticket;
    channelsCfg = { loopback: true, tailscale: false, cloudflare: true };
    const redeemDisabled = await fetch(`${base}/api/v1/channels/redeem-ticket`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket: t5 })
    });
    assert.equal(redeemDisabled.status, 403);
    assert.equal((await redeemDisabled.json()).error, 'CHANNEL_DISABLED');

    channelsCfg = { loopback: true, tailscale: true, cloudflare: true };
    const t6Res = await fetch(`${base}/api/v1/channels/switch-ticket`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${dev5.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetChannel: 'tailscale' })
    });
    const t6 = (await t6Res.json()).ticket;
    const redeemMismatch = await fetch(`${base}/api/v1/channels/redeem-ticket`, {
      method: 'POST',
      headers: { 'cf-ray': 'ray-mismatch', 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket: t6 })
    });
    assert.equal(redeemMismatch.status, 403);
    assert.equal((await redeemMismatch.json()).error, 'CHANNEL_MISMATCH');
  } finally {
    await srv.stop();
  }
});

test('Review2-2 & Review2-3 (S3): confirmation binds exact target params, requires confirmId, and locks across device+action retries', async () => {
  const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-s3-target-'));
  try {
    const realWs = fs.realpathSync(wsDir);
    const wsSvc = createMobileWorkspaceService({ allowedRoots: [realWs] });
    const srv = new MobileRemoteServer({
      port: 0,
      staticDir: '',
      getToken: () => 'tok-s3-target',
      getConfirmSecret: () => 'sec-s3-target',
      getPermissionLevel: () => 'L2',
      isWriteEnabled: () => true,
      getChannels: () => ({ loopback: true, cloudflare: true }),
      mobileWorkspace: wsSvc
    });
    await srv.start();
    try {
      const base = `http://127.0.0.1:${srv.port}`;
      const devA = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 'dev-t-A' } }, { channel: 'cloudflare' });
      const cfA = { Authorization: `Bearer ${devA.token}`, 'cf-ray': 'ray-t-a', 'Content-Type': 'application/json' };

      // Malformed / sensitive fs/write rejected BEFORE creating any pending confirmation
      const badWrite = await fetch(`${base}/api/v1/fs/write`, {
        method: 'PUT',
        headers: cfA,
        body: JSON.stringify({ root: realWs, path: '', content: 'x' })
      });
      assert.equal(badWrite.status, 400);
      assert.equal(srv.listPendingConfirmations().length, 0);

      const envWrite = await fetch(`${base}/api/v1/fs/write`, {
        method: 'PUT',
        headers: cfA,
        body: JSON.stringify({ root: realWs, path: '.env', content: 'x' })
      });
      assert.equal(envWrite.status, 403);
      assert.equal((await envWrite.json()).error, 'SENSITIVE_FILE_BLOCKED');
      assert.equal(srv.listPendingConfirmations().length, 0);

      // Valid write request issues pending confirmation with readable targetSummary
      const chall = await fetch(`${base}/api/v1/fs/write`, {
        method: 'PUT',
        headers: cfA,
        body: JSON.stringify({ root: realWs, path: 'safe.txt', content: 'approved-v1' })
      });
      assert.equal(chall.status, 403);
      const challJson = await chall.json();
      assert.ok(challJson.confirmId);
      assert.ok(String(challJson.targetSummary || '').includes('safe.txt'));
      assert.equal(srv.decidePendingConfirmation(challJson.confirmId, 'approve').ok, true);
      const stJson = await (await fetch(`${base}/api/v1/confirm/status?id=${encodeURIComponent(challJson.confirmId)}`, { headers: cfA })).json();
      assert.ok(stJson.confirmToken);

      // Missing X-Agy-Confirm-Id is rejected even with valid token & matching target
      const noIdRes = await fetch(`${base}/api/v1/fs/write`, {
        method: 'PUT',
        headers: { ...cfA, 'X-Agy-Confirm': stJson.confirmToken },
        body: JSON.stringify({ root: realWs, path: 'safe.txt', content: 'approved-v1' })
      });
      assert.equal(noIdRes.status, 403);

      // Tampering path or content is rejected (targetHash mismatch) without consuming approved confirmation
      const tamperPathRes = await fetch(`${base}/api/v1/fs/write`, {
        method: 'PUT',
        headers: { ...cfA, 'X-Agy-Confirm': stJson.confirmToken, 'X-Agy-Confirm-Id': challJson.confirmId },
        body: JSON.stringify({ root: realWs, path: 'evil.txt', content: 'approved-v1' })
      });
      assert.equal(tamperPathRes.status, 403);
      assert.equal(fs.existsSync(path.join(realWs, 'evil.txt')), false);

      const tamperContentRes = await fetch(`${base}/api/v1/fs/write`, {
        method: 'PUT',
        headers: { ...cfA, 'X-Agy-Confirm': stJson.confirmToken, 'X-Agy-Confirm-Id': challJson.confirmId },
        body: JSON.stringify({ root: realWs, path: 'safe.txt', content: 'tampered-v2' })
      });
      assert.equal(tamperContentRes.status, 403);

      // Exact matching target + confirmId succeeds
      const exactOk = await fetch(`${base}/api/v1/fs/write`, {
        method: 'PUT',
        headers: { ...cfA, 'X-Agy-Confirm': stJson.confirmToken, 'X-Agy-Confirm-Id': challJson.confirmId },
        body: JSON.stringify({ root: realWs, path: 'safe.txt', content: 'approved-v1' })
      });
      assert.equal(exactOk.status, 200);
      assert.equal(fs.readFileSync(path.join(realWs, 'safe.txt'), 'utf8'), 'approved-v1');

      // Review2-3: Device+action budget locks across re-created confirmations AND blocks /confirm/request
      for (let i = 0; i < 5; i++) {
        const cReq = await fetch(`${base}/api/action`, {
          method: 'POST',
          headers: cfA,
          body: JSON.stringify({ action: 'compact', n: i })
        });
        assert.equal(cReq.status, 403);
        const cid = (await cReq.json()).confirmId;
        const p = srv.listPendingConfirmations().find((x) => x.id === cid);
        const bad = p.code === '111111' ? '222222' : '111111';
        const tryRes = await fetch(`${base}/api/action`, {
          method: 'POST',
          headers: { ...cfA, 'X-Agy-Confirm': bad, 'X-Agy-Confirm-Id': cid },
          body: JSON.stringify({ action: 'compact', n: i })
        });
        assert.equal(tryRes.status, 403);
        if (i === 4) {
          assert.equal((await tryRes.json()).error, 'CONFIRM_ATTEMPTS_EXCEEDED');
        }
      }

      // Locked device+action cannot issue fresh confirmations via endpoint OR /api/v1/confirm/request
      const blockedReissue = await fetch(`${base}/api/action`, {
        method: 'POST',
        headers: cfA,
        body: JSON.stringify({ action: 'compact', n: 99 })
      });
      assert.equal(blockedReissue.status, 403);
      assert.equal((await blockedReissue.json()).error, 'CONFIRM_ATTEMPTS_EXCEEDED');

      const blockedReqApi = await fetch(`${base}/api/v1/confirm/request`, {
        method: 'POST',
        headers: cfA,
        body: JSON.stringify({ action: 'POST /api/action:compact' })
      });
      assert.equal(blockedReqApi.status, 403);
      assert.equal((await blockedReqApi.json()).error, 'CONFIRM_ATTEMPTS_EXCEEDED');
    } finally {
      await srv.stop();
    }
  } finally {
    fs.rmSync(wsDir, { recursive: true, force: true });
  }
});

test('Review2-4 (S4): NUL-separated git diff strips non-ASCII octal-escaped sensitive paths, renames, and malformed patches', async () => {
  const { execFileSync } = require('node:child_process');

  // Direct C-escape octal decode & fail-closed chunk checks
  assert.equal(unquoteGitPath('".env.\\344\\270\\255\\346\\226\\207"'), '.env.中文');
  assert.equal(unquoteGitPath('"unterminated'), null);
  assert.equal(filterSensitiveGitDiff('', 'stray hunk without diff --git header\n+SECRET=1\n'), '');
  assert.equal(filterSensitiveGitDiff('', 'diff --git "unterminated "b/x"\n+SECRET=1\n'), '');

  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-s4-octal-'));
  try {
    execFileSync('git', ['init'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repo, stdio: 'ignore' });
    // Force C-style octal quoting in git config to simulate default macOS behavior explicitly
    execFileSync('git', ['config', 'core.quotepath', 'true'], { cwd: repo, stdio: 'ignore' });

    fs.writeFileSync(path.join(repo, 'app.js'), 'export const x = 1;\n');
    fs.writeFileSync(path.join(repo, 'public-src.txt'), 'NORMAL_BEFORE_RENAME_TO_SENSITIVE=secret_r2\n');
    fs.writeFileSync(path.join(repo, '.env.secret'), 'SENSITIVE_BEFORE_RENAME=secret_r1\n');
    execFileSync('git', ['add', 'app.js', 'public-src.txt', '.env.secret'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repo, stdio: 'ignore' });

    fs.writeFileSync(path.join(repo, 'app.js'), 'export const x = 2;\n');
    fs.writeFileSync(path.join(repo, '.env.中文'), 'SECRET_NON_ASCII=octal_secret\n');
    fs.renameSync(path.join(repo, '.env.secret'), path.join(repo, 'renamed-public.txt'));
    fs.renameSync(path.join(repo, 'public-src.txt'), path.join(repo, '.env.重命名'));
    execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'ignore' });

    const wsSvc = createMobileWorkspaceService({ allowedRoots: [repo] });
    const diffRes = await wsSvc.getGitDiff({ root: fs.realpathSync(repo) });
    assert.equal(diffRes.ok, true);
    assert.ok(diffRes.files.some((f) => f.path === 'app.js'));
    assert.equal(diffRes.files.some((f) => f.path.includes('.env') || f.path === 'renamed-public.txt'), false);
    assert.match(diffRes.diffText, /export const x = 2;/);
    assert.equal(diffRes.diffText.includes('octal_secret'), false);
    assert.equal(diffRes.diffText.includes('secret_r1'), false);
    assert.equal(diffRes.diffText.includes('secret_r2'), false);
    assert.equal(diffRes.diffText.includes('renamed-public.txt'), false);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('Review3-1 (S3): generic confirms ignore spoofed target/targetSummary and fs/write binds exact validated path & content', async () => {
  const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-r3-parity-'));
  try {
    const realWs = fs.realpathSync(wsDir);
    const wsSvc = createMobileWorkspaceService({ allowedRoots: [realWs] });
    const createdBodies = [];
    const srv = new MobileRemoteServer({
      port: 0,
      staticDir: '',
      getToken: () => 'tok-r3-parity',
      getConfirmSecret: () => 'sec-r3-parity',
      getPermissionLevel: () => 'L2',
      isWriteEnabled: () => true,
      getChannels: () => ({ loopback: true, cloudflare: true }),
      mobileWorkspace: wsSvc,
      v1Handlers: {
        createSession: async (body) => {
          createdBodies.push(body);
          return { ok: true, id: `s-${createdBodies.length}` };
        }
      }
    });
    await srv.start();
    try {
      const base = `http://127.0.0.1:${srv.port}`;
      const dev = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 'dev-r3-1' } }, { channel: 'cloudflare' });
      const cf = { Authorization: `Bearer ${dev.token}`, 'cf-ray': 'ray-r3-1', 'Content-Type': 'application/json' };

      // 1. Generic endpoint ignores client target/targetSummary spoofing and binds full request body
      const genChall = await fetch(`${base}/api/v1/sessions`, {
        method: 'POST',
        headers: cf,
        body: JSON.stringify({
          workspaceUri: '/safe',
          target: { harmless: true },
          targetSummary: 'SPOOFED SUMMARY SHOULD BE IGNORED'
        })
      });
      assert.equal(genChall.status, 403);
      const genChallJson = await genChall.json();
      assert.equal(genChallJson.targetSummary.includes('SPOOFED'), false);
      assert.equal(srv.decidePendingConfirmation(genChallJson.confirmId, 'approve').ok, true);
      const genSt = await (await fetch(`${base}/api/v1/confirm/status?id=${encodeURIComponent(genChallJson.confirmId)}`, { headers: cf })).json();
      assert.equal(genSt.targetSummary.includes('SPOOFED'), false);

      // Mutating actual execution field while keeping spoofed `target` identical must fail 403
      const genTampered = await fetch(`${base}/api/v1/sessions`, {
        method: 'POST',
        headers: { ...cf, 'X-Agy-Confirm': genSt.confirmToken, 'X-Agy-Confirm-Id': genChallJson.confirmId },
        body: JSON.stringify({
          workspaceUri: '/evil',
          target: { harmless: true },
          targetSummary: 'SPOOFED SUMMARY SHOULD BE IGNORED'
        })
      });
      assert.equal(genTampered.status, 403);
      assert.equal(createdBodies.length, 0);

      // Exact matching body succeeds
      const genOk = await fetch(`${base}/api/v1/sessions`, {
        method: 'POST',
        headers: { ...cf, 'X-Agy-Confirm': genSt.confirmToken, 'X-Agy-Confirm-Id': genChallJson.confirmId },
        body: JSON.stringify({
          workspaceUri: '/safe',
          target: { harmless: true },
          targetSummary: 'SPOOFED SUMMARY SHOULD BE IGNORED'
        })
      });
      assert.equal(genOk.status, 200);
      assert.equal(createdBodies.length, 1);
      assert.equal(createdBodies[0].workspaceUri, '/safe');

      // 2. POSIX fs/write preserves whitespace & literal backslash distinction between confirm and write
      if (process.platform !== 'win32') {
        const wChall = await fetch(`${base}/api/v1/fs/write`, {
          method: 'PUT',
          headers: cf,
          body: JSON.stringify({ root: realWs, path: 'foo.txt', content: 'data' })
        });
        assert.equal(wChall.status, 403);
        const wCid = (await wChall.json()).confirmId;
        srv.decidePendingConfirmation(wCid, 'approve');
        const wTok = (await (await fetch(`${base}/api/v1/confirm/status?id=${encodeURIComponent(wCid)}`, { headers: cf })).json()).confirmToken;

        const spacePathRes = await fetch(`${base}/api/v1/fs/write`, {
          method: 'PUT',
          headers: { ...cf, 'X-Agy-Confirm': wTok, 'X-Agy-Confirm-Id': wCid },
          body: JSON.stringify({ root: realWs, path: ' foo.txt ', content: 'data' })
        });
        assert.equal(spacePathRes.status, 403);
        assert.equal(fs.existsSync(path.join(realWs, ' foo.txt ')), false);

        const bsChall = await fetch(`${base}/api/v1/fs/write`, {
          method: 'PUT',
          headers: cf,
          body: JSON.stringify({ root: realWs, path: 'a\\b.txt', content: 'backslash-data' })
        });
        assert.equal(bsChall.status, 403);
        const bsCid = (await bsChall.json()).confirmId;
        srv.decidePendingConfirmation(bsCid, 'approve');
        const bsTok = (await (await fetch(`${base}/api/v1/confirm/status?id=${encodeURIComponent(bsCid)}`, { headers: cf })).json()).confirmToken;

        // Forward-slash sub/file path must not satisfy backslash literal file confirm
        const slashTamper = await fetch(`${base}/api/v1/fs/write`, {
          method: 'PUT',
          headers: { ...cf, 'X-Agy-Confirm': bsTok, 'X-Agy-Confirm-Id': bsCid },
          body: JSON.stringify({ root: realWs, path: 'a/b.txt', content: 'backslash-data' })
        });
        assert.equal(slashTamper.status, 403);

        // Literal backslash file write succeeds cleanly
        const bsOk = await fetch(`${base}/api/v1/fs/write`, {
          method: 'PUT',
          headers: { ...cf, 'X-Agy-Confirm': bsTok, 'X-Agy-Confirm-Id': bsCid },
          body: JSON.stringify({ root: realWs, path: 'a\\b.txt', content: 'backslash-data' })
        });
        assert.equal(bsOk.status, 200);
        assert.equal(fs.readFileSync(path.join(realWs, 'a\\b.txt'), 'utf8'), 'backslash-data');
      }
    } finally {
      await srv.stop();
    }
  } finally {
    fs.rmSync(wsDir, { recursive: true, force: true });
  }
});

test('Review3-2 (S3/S5): expiry & live authorization checks sample time AFTER HTTP body read completes', async () => {
  const http = require('node:http');
  const sendSlowBodyJson = (url, headers, firstPart, secondPart, delayMs) => new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = http.request({
      hostname: u.hostname,
      port: Number(u.port),
      path: `${u.pathname}${u.search}`,
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' }
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let json = {};
        try { json = JSON.parse(raw); } catch {}
        resolve({ status: res.statusCode, json });
      });
    });
    req.on('error', reject);
    req.write(firstPart);
    setTimeout(() => {
      req.end(secondPart);
    }, delayMs);
  });

  const srv = new MobileRemoteServer({
    port: 0,
    staticDir: '',
    getToken: () => 'tok-r3-timing',
    getConfirmSecret: () => 'sec-r3-timing',
    getPermissionLevel: () => 'L1',
    isWriteEnabled: () => true,
    getChannels: () => ({ loopback: true, cloudflare: true }),
    v1Handlers: {
      createSession: async () => ({ ok: true, id: 'should-not-create' })
    }
  });
  await srv.start();
  try {
    const base = `http://127.0.0.1:${srv.port}`;
    const dev = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 'dev-timing' } }, { channel: 'cloudflare' });
    const cf = { Authorization: `Bearer ${dev.token}`, 'cf-ray': 'ray-timing' };

    // 1. Pending confirmation approved while valid, then HTTP request body arrives AFTER expiresAt
    const cChall = await (await fetch(`${base}/api/v1/sessions`, {
      method: 'POST',
      headers: { ...cf, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'slow-confirm' })
    })).json();
    const pendingEntry = srv.pendingConfirmations.get(cChall.confirmId);
    pendingEntry.expiresAt = Date.now() + 1200; // >=1s remaining so createConfirmToken issues >=1s TTL
    srv.decidePendingConfirmation(cChall.confirmId, 'approve');
    const cSt = await (await fetch(`${base}/api/v1/confirm/status?id=${encodeURIComponent(cChall.confirmId)}`, { headers: cf })).json();
    // Force pending entry expiration to 35ms from now (simulate slow body crossing expiry window)
    pendingEntry.expiresAt = Date.now() + 35;

    const slowConfirmRes = await sendSlowBodyJson(
      `${base}/api/v1/sessions`,
      { ...cf, 'X-Agy-Confirm': cSt.confirmToken, 'X-Agy-Confirm-Id': cChall.confirmId },
      '{"name":',
      '"slow-confirm"}',
      85
    );
    assert.equal(slowConfirmRes.status, 403);

    // 2. Switch ticket valid when headers sent, expires while reading body
    const swRes = await (await fetch(`${base}/api/v1/channels/switch-ticket`, {
      method: 'POST',
      headers: { ...cf, 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetChannel: 'loopback' })
    })).json();
    const swEntry = srv.switchTickets.get(swRes.ticket);
    swEntry.expiresAt = Date.now() + 35;

    const slowSwitchRes = await sendSlowBodyJson(
      `${base}/api/v1/channels/redeem-ticket`,
      {},
      '{"ticket":',
      `${JSON.stringify(swRes.ticket)}}`,
      85
    );
    assert.equal(slowSwitchRes.status, 401);
    assert.equal(slowSwitchRes.json.error, 'INVALID_OR_EXPIRED_TICKET');
  } finally {
    await srv.stop();
  }
});

test('Review3-3 (S3): CORS preflight allows X-Agy-Confirm-Id on trusted Origin and retry succeeds cross-origin', async () => {
  const srv = new MobileRemoteServer({
    port: 0,
    staticDir: '',
    getToken: () => 'tok-r3-cors',
    getConfirmSecret: () => 'sec-r3-cors',
    getPermissionLevel: () => 'L1',
    isWriteEnabled: () => true,
    getTunnelHostname: () => 'https://remote-test.example.com',
    getChannels: () => ({ loopback: true, cloudflare: true }),
    v1Handlers: {
      createSession: async () => ({ ok: true, id: 'cors-sess-1' })
    }
  });
  await srv.start();
  try {
    const base = `http://127.0.0.1:${srv.port}`;
    const dev = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 'dev-cors' } }, { channel: 'cloudflare' });
    const origin = 'https://remote-test.example.com';

    // 1. Browser CORS preflight requesting X-Agy-Confirm and X-Agy-Confirm-Id
    const preflight = await fetch(`${base}/api/v1/sessions`, {
      method: 'OPTIONS',
      headers: {
        Origin: origin,
        'cf-ray': 'ray-cors-1',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'authorization, content-type, x-agy-confirm, x-agy-confirm-id'
      }
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
    const allowHdrs = String(preflight.headers.get('access-control-allow-headers') || '').toLowerCase();
    assert.equal(allowHdrs.includes('x-agy-confirm'), true);
    assert.equal(allowHdrs.includes('x-agy-confirm-id'), true);

    // 2. Cross-origin challenge -> approve -> retry with X-Agy-Confirm & X-Agy-Confirm-Id
    const cfOriginHeaders = {
      Authorization: `Bearer ${dev.token}`,
      Origin: origin,
      'cf-ray': 'ray-cors-2',
      'Content-Type': 'application/json'
    };
    const chall = await fetch(`${base}/api/v1/sessions`, {
      method: 'POST',
      headers: cfOriginHeaders,
      body: JSON.stringify({ title: 'cors-confirm' })
    });
    assert.equal(chall.status, 403);
    const challJson = await chall.json();
    srv.decidePendingConfirmation(challJson.confirmId, 'approve');
    const stJson = await (await fetch(`${base}/api/v1/confirm/status?id=${encodeURIComponent(challJson.confirmId)}`, {
      headers: cfOriginHeaders
    })).json();

    const retry = await fetch(`${base}/api/v1/sessions`, {
      method: 'POST',
      headers: {
        ...cfOriginHeaders,
        'X-Agy-Confirm': stJson.confirmToken,
        'X-Agy-Confirm-Id': challJson.confirmId
      },
      body: JSON.stringify({ title: 'cors-confirm' })
    });
    assert.equal(retry.status, 200);
    assert.equal(retry.headers.get('access-control-allow-origin'), origin);
    assert.equal((await retry.json()).id, 'cors-sess-1');
  } finally {
    await srv.stop();
  }
});

test('Review3-4 & Review3-5 (S4): ordinary a/ b/ dirs preserve Git diff patches and POSIX literal backslashes follow OS path semantics', async () => {
  const { execFileSync } = require('node:child_process');

  // Empty safe set fail-closed guard
  assert.equal(
    filterSensitiveGitDiff('', 'diff --git a/notes.txt b/notes.txt\n+++ b/notes.txt\n+hi\n', {
      knownSafePaths: new Set(),
      requireKnownSafePaths: true
    }),
    ''
  );

  // Platform-aware backslash path semantics
  assert.equal(isSensitiveWorkspacePath('certs\\server.pem', { platform: 'win32' }), true);
  assert.equal(isSensitiveWorkspacePath('.env.\\foo', { platform: 'posix' }), true);

  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-s4-ab-'));
  try {
    execFileSync('git', ['init'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repo, stdio: 'ignore' });

    fs.mkdirSync(path.join(repo, 'a'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'b'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'a', 'notes.txt'), 'a initial\n');
    fs.writeFileSync(path.join(repo, 'b', 'readme.md'), 'b initial\n');
    execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repo, stdio: 'ignore' });

    fs.writeFileSync(path.join(repo, 'a', 'notes.txt'), 'a modified\n');
    fs.writeFileSync(path.join(repo, 'b', 'readme.md'), 'b modified\n');
    if (process.platform !== 'win32') {
      fs.writeFileSync(path.join(repo, '.env.\\foo'), 'POSIX_BACKSLASH_SECRET=1\n');
      fs.writeFileSync(path.join(repo, 'safe\\dot.env'), 'LITERAL_SAFE_NAME=ok\n');
    }
    execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'ignore' });

    const realRepo = fs.realpathSync(repo);
    const wsSvc = createMobileWorkspaceService({ allowedRoots: [realRepo] });

    // Whole-repo diff preserves both a/notes.txt and b/readme.md patches and excludes .env.\foo
    const allDiff = await wsSvc.getGitDiff({ root: realRepo });
    assert.equal(allDiff.ok, true);
    assert.equal(allDiff.files.some((f) => f.path === 'a/notes.txt'), true);
    assert.equal(allDiff.files.some((f) => f.path === 'b/readme.md'), true);
    assert.match(allDiff.diffText, /diff --git a\/a\/notes\.txt b\/a\/notes\.txt/);
    assert.match(allDiff.diffText, /a modified/);
    assert.match(allDiff.diffText, /diff --git a\/b\/readme\.md b\/b\/readme\.md/);
    assert.match(allDiff.diffText, /b modified/);
    assert.equal(allDiff.diffText.includes('POSIX_BACKSLASH_SECRET'), false);

    // Single-file diffs for a/notes.txt and b/readme.md also return full patches
    const aDiff = await wsSvc.getGitDiff({ root: realRepo, path: 'a/notes.txt' });
    assert.equal(aDiff.ok, true);
    assert.match(aDiff.diffText, /a modified/);
    const bDiff = await wsSvc.getGitDiff({ root: realRepo, path: 'b/readme.md' });
    assert.equal(bDiff.ok, true);
    assert.match(bDiff.diffText, /b modified/);

    // Direct listTree, readFile, writeFile enforce same POSIX backslash basename policy
    if (process.platform !== 'win32') {
      const readBlocked = wsSvc.readFile({ root: realRepo, path: '.env.\\foo' });
      assert.equal(readBlocked.statusCode, 403);
      assert.equal(readBlocked.error, 'SENSITIVE_FILE_BLOCKED');

      const writeBlocked = wsSvc.writeFile({ root: realRepo, path: '.env.\\bar', content: 'x' });
      assert.equal(writeBlocked.statusCode, 403);
      assert.equal(writeBlocked.error, 'SENSITIVE_FILE_BLOCKED');

      const treeRes = wsSvc.listTree({ root: realRepo, depth: 3 });
      assert.equal(treeRes.ok, true);
      const treeNames = treeRes.entries.map((e) => e.name);
      assert.equal(treeNames.includes('.env.\\foo'), false);
      assert.equal(treeNames.includes('safe\\dot.env'), true);

      const safeRead = wsSvc.readFile({ root: realRepo, path: 'safe\\dot.env' });
      assert.equal(safeRead.ok, true);
      assert.equal(safeRead.content, 'LITERAL_SAFE_NAME=ok\n');
    }
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('Review4-1 (S3): createSession & worktree host confirm summaries expose and bind actual resolved execution targets', async () => {
  const { execFileSync } = require('node:child_process');
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-r4-target-'));
  try {
    const realRepo = fs.realpathSync(repo);
    execFileSync('git', ['init'], { cwd: realRepo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: realRepo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: realRepo, stdio: 'ignore' });
    fs.writeFileSync(path.join(realRepo, 'README.md'), '# base\n');
    execFileSync('git', ['add', '-A'], { cwd: realRepo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: realRepo, stdio: 'ignore' });

    const wsSvc = createMobileWorkspaceService({ allowedRoots: [realRepo] });
    const createdCalls = [];
    const srv = new MobileRemoteServer({
      port: 0,
      staticDir: '',
      getToken: () => 'tok-r4-target',
      getConfirmSecret: () => 'sec-r4-target',
      getPermissionLevel: () => 'L2',
      isWriteEnabled: () => true,
      getChannels: () => ({ loopback: true, cloudflare: true }),
      mobileWorkspace: wsSvc,
      v1Handlers: {
        resolveCreateSessionTarget: async (body) => ({
          ok: true,
          workspacePath: body.projectId === 'proj-1' ? realRepo : '',
          workspaceUri: `file://${realRepo}`,
          projectId: body.projectId || '',
          worktreeId: ''
        }),
        createSession: async (body) => {
          createdCalls.push(body);
          return { ok: true, cascadeId: 'cid-r4-1', workspaceUri: body.workspaceUri };
        }
      }
    });
    await srv.start();
    try {
      const base = `http://127.0.0.1:${srv.port}`;
      const dev = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 'dev-r4-1' } }, { channel: 'cloudflare' });
      const cf = { Authorization: `Bearer ${dev.token}`, 'cf-ray': 'ray-r4-1', 'Content-Type': 'application/json' };

      // 1. POST /api/v1/sessions resolves projectId -> realRepo in targetSummary and passes _resolvedTarget to handler
      const sChall = await fetch(`${base}/api/v1/sessions`, {
        method: 'POST',
        headers: cf,
        body: JSON.stringify({ projectId: 'proj-1', title: 'Audit Task' })
      });
      assert.equal(sChall.status, 403);
      const sChallJson = await sChall.json();
      assert.equal(sChallJson.targetSummary.includes(realRepo), true);
      assert.equal(srv.decidePendingConfirmation(sChallJson.confirmId, 'approve').ok, true);
      const sSt = await (await fetch(`${base}/api/v1/confirm/status?id=${encodeURIComponent(sChallJson.confirmId)}`, { headers: cf })).json();
      const sOk = await fetch(`${base}/api/v1/sessions`, {
        method: 'POST',
        headers: { ...cf, 'X-Agy-Confirm': sSt.confirmToken, 'X-Agy-Confirm-Id': sChallJson.confirmId },
        body: JSON.stringify({ projectId: 'proj-1', title: 'Audit Task' })
      });
      assert.equal(sOk.status, 200);
      assert.equal(createdCalls.length, 1);
      assert.equal(createdCalls[0].workspaceUri, `file://${realRepo}`);
      assert.equal(createdCalls[0]._resolvedTarget?.workspacePath, realRepo);

      // 2. POST /api/v1/git/worktree (add & remove) includes BOTH resolved path AND branch in targetSummary
      const wtRelPath = 'wt-feat';
      const wtAbsPath = path.join(realRepo, wtRelPath);
      const wtAddChall = await fetch(`${base}/api/v1/git/worktree`, {
        method: 'POST',
        headers: cf,
        body: JSON.stringify({ root: realRepo, action: 'add', path: wtRelPath, branch: 'feat-r4', createBranch: true })
      });
      assert.equal(wtAddChall.status, 403);
      const wtAddJson = await wtAddChall.json();
      assert.equal(wtAddJson.targetSummary.includes(wtAbsPath), true);
      assert.equal(wtAddJson.targetSummary.includes('feat-r4'), true);
      assert.equal(srv.decidePendingConfirmation(wtAddJson.confirmId, 'approve').ok, true);
      const wtAddSt = await (await fetch(`${base}/api/v1/confirm/status?id=${encodeURIComponent(wtAddJson.confirmId)}`, { headers: cf })).json();
      const wtAddOk = await fetch(`${base}/api/v1/git/worktree`, {
        method: 'POST',
        headers: { ...cf, 'X-Agy-Confirm': wtAddSt.confirmToken, 'X-Agy-Confirm-Id': wtAddJson.confirmId },
        body: JSON.stringify({ root: realRepo, action: 'add', path: wtRelPath, branch: 'feat-r4', createBranch: true })
      });
      assert.equal(wtAddOk.status, 200);
      assert.equal(fs.existsSync(wtAbsPath), true);

      const wtRmChall = await fetch(`${base}/api/v1/git/worktree`, {
        method: 'POST',
        headers: cf,
        body: JSON.stringify({ root: realRepo, action: 'remove', path: wtRelPath, branch: 'feat-r4' })
      });
      assert.equal(wtRmChall.status, 403);
      const wtRmJson = await wtRmChall.json();
      assert.equal(wtRmJson.targetSummary.includes(wtAbsPath), true);
      assert.equal(wtRmJson.targetSummary.includes('feat-r4'), true);
      assert.equal(srv.decidePendingConfirmation(wtRmJson.confirmId, 'approve').ok, true);
      const wtRmSt = await (await fetch(`${base}/api/v1/confirm/status?id=${encodeURIComponent(wtRmJson.confirmId)}`, { headers: cf })).json();
      const wtRmOk = await fetch(`${base}/api/v1/git/worktree`, {
        method: 'POST',
        headers: { ...cf, 'X-Agy-Confirm': wtRmSt.confirmToken, 'X-Agy-Confirm-Id': wtRmJson.confirmId },
        body: JSON.stringify({ root: realRepo, action: 'remove', path: wtRelPath, branch: 'feat-r4' })
      });
      assert.equal(wtRmOk.status, 200);
      assert.equal(fs.existsSync(wtAbsPath), false);
    } finally {
      await srv.stop();
    }
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('Review4-2 & Review4-3 (S3/S5): post-body live permission check blocks downgrade and auth/exchange checks post-body expiry', async () => {
  const http = require('node:http');
  const sendSlowBody = (url, method, headers, firstPart, secondPart, onHeadersSent) => new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = http.request({
      hostname: u.hostname,
      port: Number(u.port),
      path: `${u.pathname}${u.search}`,
      method,
      headers: { ...headers, 'Content-Type': 'application/json' }
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        let json = {};
        try { json = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {}
        resolve({ status: res.statusCode, json });
      });
    });
    req.on('error', reject);
    req.write(firstPart);
    Promise.resolve(onHeadersSent?.()).then(
      () => req.end(secondPart),
      (err) => { req.destroy(err); reject(err); }
    );
  });

  const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-r4-perm-'));
  try {
    const realWs = fs.realpathSync(wsDir);
    const wsSvc = createMobileWorkspaceService({ allowedRoots: [realWs] });
    let perm = 'L2';
    const srv = new MobileRemoteServer({
      port: 0,
      staticDir: '',
      getToken: () => 'tok-r4-perm',
      getConfirmSecret: () => 'sec-r4-perm',
      getPermissionLevel: () => perm,
      isWriteEnabled: () => true,
      getChannels: () => ({ loopback: true, cloudflare: true }),
      mobileWorkspace: wsSvc
    });
    await srv.start();
    try {
      const base = `http://127.0.0.1:${srv.port}`;
      const dev = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 'dev-r4-perm' } }, { channel: 'cloudflare' });
      const cf = { Authorization: `Bearer ${dev.token}`, 'cf-ray': 'ray-r4-perm', 'Content-Type': 'application/json' };

      // 1. Pre-approve PUT /api/v1/fs/write at L2
      const chall = await (await fetch(`${base}/api/v1/fs/write`, {
        method: 'PUT',
        headers: cf,
        body: JSON.stringify({ root: realWs, path: 'downgrade.txt', content: 'should-not-write' })
      })).json();
      srv.decidePendingConfirmation(chall.confirmId, 'approve');
      const st = await (await fetch(`${base}/api/v1/confirm/status?id=${encodeURIComponent(chall.confirmId)}`, { headers: cf })).json();

      // Send body slowly while host drops permission L2 -> L1 in flight
      const bodyJson = JSON.stringify({ root: realWs, path: 'downgrade.txt', content: 'should-not-write' });
      const cut = Math.floor(bodyJson.length / 2);
      const downgradedRes = await sendSlowBody(
        `${base}/api/v1/fs/write`,
        'PUT',
        { ...cf, 'X-Agy-Confirm': st.confirmToken, 'X-Agy-Confirm-Id': chall.confirmId },
        bodyJson.slice(0, cut),
        bodyJson.slice(cut),
        async () => {
          await new Promise((r) => setTimeout(r, 40));
          perm = 'L1';
        }
      );
      assert.equal(downgradedRes.status, 403);
      assert.equal(downgradedRes.json.error, 'PERMISSION_DENIED');
      assert.equal(fs.existsSync(path.join(realWs, 'downgrade.txt')), false);

      // 2. Pairing ticket valid at headers arrival, expires while reading body on /api/v1/auth/exchange
      const ticketObj = srv.issuePairingTicket({ ttlMs: 1000 });
      const ticketEntry = srv.pairingTickets.get(ticketObj.ticket);
      ticketEntry.expiresAt = Date.now() + 35;

      const expiredExchange = await sendSlowBody(
        `${base}/api/v1/auth/exchange`,
        'POST',
        {},
        '{"token":',
        `${JSON.stringify(ticketObj.ticket)}}`,
        async () => {
          await new Promise((r) => setTimeout(r, 85));
        }
      );
      assert.equal(expiredExchange.status, 401);
      assert.equal(expiredExchange.json.error, 'UNAUTHORIZED');
    } finally {
      await srv.stop();
    }
  } finally {
    fs.rmSync(wsDir, { recursive: true, force: true });
  }
});

test('Review4-4 (S4): Git diff preserves ordinary patches even with repo diff.noprefix=true or diff.mnemonicPrefix=true', async () => {
  const { execFileSync } = require('node:child_process');
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-r4-prefix-'));
  try {
    const realRepo = fs.realpathSync(repo);
    execFileSync('git', ['init'], { cwd: realRepo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: realRepo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: realRepo, stdio: 'ignore' });

    fs.mkdirSync(path.join(realRepo, 'a'), { recursive: true });
    fs.writeFileSync(path.join(realRepo, 'app.js'), 'const v = 1;\n');
    fs.writeFileSync(path.join(realRepo, 'a', 'notes.txt'), 'notes 1\n');
    execFileSync('git', ['add', '-A'], { cwd: realRepo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: realRepo, stdio: 'ignore' });

    fs.writeFileSync(path.join(realRepo, 'app.js'), 'const v = 2;\n');
    fs.writeFileSync(path.join(realRepo, 'a', 'notes.txt'), 'notes 2\n');
    fs.writeFileSync(path.join(realRepo, '.env'), 'PREFIX_SECRET=leak\n');
    execFileSync('git', ['add', '-A'], { cwd: realRepo, stdio: 'ignore' });

    const wsSvc = createMobileWorkspaceService({ allowedRoots: [realRepo] });

    for (const [cfgKey, cfgVal] of [['diff.noprefix', 'true'], ['diff.mnemonicPrefix', 'true']]) {
      execFileSync('git', ['config', cfgKey, cfgVal], { cwd: realRepo, stdio: 'ignore' });
      const allDiff = await wsSvc.getGitDiff({ root: realRepo });
      assert.equal(allDiff.ok, true);
      assert.equal(allDiff.files.some((f) => f.path === 'app.js'), true, `${cfgKey}: missing app.js in files`);
      assert.equal(allDiff.files.some((f) => f.path === 'a/notes.txt'), true, `${cfgKey}: missing a/notes.txt in files`);
      assert.match(allDiff.diffText, /const v = 2;/, `${cfgKey}: missing app.js patch`);
      assert.match(allDiff.diffText, /notes 2/, `${cfgKey}: missing a/notes.txt patch`);
      assert.equal(allDiff.diffText.includes('PREFIX_SECRET'), false, `${cfgKey}: leaked .env`);

      const singleDiff = await wsSvc.getGitDiff({ root: realRepo, path: 'a/notes.txt' });
      assert.equal(singleDiff.ok, true);
      assert.match(singleDiff.diffText, /notes 2/, `${cfgKey}: missing single-file a/notes.txt patch`);

      execFileSync('git', ['config', '--unset', cfgKey], { cwd: realRepo, stdio: 'ignore' });
    }
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});
