'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const remoteSec = require('../src/tunnel-security');
const { MobileRemoteServer } = require('../src/pwa-server');
const { createSseBroker } = require('../src/sse-broker');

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


test('Review3-2 & Review4-3 (S5): switch-ticket redeem and auth/exchange check post-body expiry', async () => {
  const http = require('node:http');
  const sendSlowBodyJson = (url, headers, firstPart, secondPart, onHeadersSent) => new Promise((resolve, reject) => {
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

  const srv = new MobileRemoteServer({
    port: 0,
    staticDir: '',
    getToken: () => 'tok-s5-timing',
    getChannels: () => ({ loopback: true, cloudflare: true })
  });
  await srv.start();
  try {
    const base = `http://127.0.0.1:${srv.port}`;
    const dev = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 'dev-s5-timing' } }, { channel: 'cloudflare' });
    const cf = { Authorization: `Bearer ${dev.token}`, 'cf-ray': 'ray-s5-timing', 'Content-Type': 'application/json' };

    const swRes = await (await fetch(`${base}/api/v1/channels/switch-ticket`, {
      method: 'POST',
      headers: cf,
      body: JSON.stringify({ targetChannel: 'loopback' })
    })).json();
    srv.switchTickets.get(swRes.ticket).expiresAt = Date.now() + 35;

    const slowSwitchRes = await sendSlowBodyJson(
      `${base}/api/v1/channels/redeem-ticket`,
      {},
      '{"ticket":',
      `${JSON.stringify(swRes.ticket)}}`,
      () => new Promise((r) => setTimeout(r, 85))
    );
    assert.equal(slowSwitchRes.status, 401);
    assert.equal(slowSwitchRes.json.error, 'INVALID_OR_EXPIRED_TICKET');

    const ticketObj = srv.issuePairingTicket({ ttlMs: 1000 });
    srv.pairingTickets.get(ticketObj.ticket).expiresAt = Date.now() + 35;
    const expiredExchange = await sendSlowBodyJson(
      `${base}/api/v1/auth/exchange`,
      {},
      '{"token":',
      `${JSON.stringify(ticketObj.ticket)}}`,
      () => new Promise((r) => setTimeout(r, 85))
    );
    assert.equal(expiredExchange.status, 401);
    assert.equal(expiredExchange.json.error, 'UNAUTHORIZED');
  } finally {
    await srv.stop();
  }
});

test('S5 Redaction: redactSensitiveText masks bare tokens and JSON auth/cookie headers', () => {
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
