'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const remoteSec = require('../src/tunnel-security');
const { MobileRemoteServer } = require('../src/pwa-server');
const { createMobileWorkspaceService } = require('../src/mobile-workspace');
const { resolveWorkspaceOrg } = require('../src/session-org-store');

const realpathNative = (p) => (fs.realpathSync.native ? fs.realpathSync.native(p) : fs.realpathSync(p));

test('S3/F3: confirm tokens bind strictly to non-empty action, expire <=60s, are single-use, and never leak in 403 or /api/v1/confirm', async () => {
  const secret = 'confirm-secret-s3-f3';
  const now = 1_700_000_000_000;

  assert.throws(() => remoteSec.createConfirmToken(secret, { action: '', now }), /CONFIRM_ACTION_REQUIRED/);
  assert.throws(() => remoteSec.createConfirmToken(secret, { action: '   ', now }), /CONFIRM_ACTION_REQUIRED/);

  const forgedEmptyActPayload = Buffer.from(JSON.stringify({ exp: now + 30_000, nonce: 'n1', act: '' }), 'utf8').toString('base64url');
  const forgedSig = crypto.createHmac('sha256', secret).update(forgedEmptyActPayload).digest('base64url');
  assert.equal(remoteSec.verifyConfirmToken(`${forgedEmptyActPayload}.${forgedSig}`, secret, { action: 'POST /api/v1/sessions', now }), false);

  const longTtlTok = remoteSec.createConfirmToken(secret, { action: 'POST /api/v1/sessions', ttlMs: 999_999_999, now });
  assert.equal(remoteSec.verifyConfirmToken(longTtlTok, secret, { action: 'POST /api/v1/sessions', now: now + 60_000 }), true);
  assert.equal(remoteSec.verifyConfirmToken(longTtlTok, secret, { action: 'POST /api/v1/sessions', now: now + 60_001 }), false);

  assert.equal(remoteSec.verifyConfirmToken(longTtlTok, secret, { action: '', now: now + 1000 }), false);
  assert.equal(remoteSec.verifyConfirmToken(longTtlTok, secret, { action: 'DELETE /api/v1/sessions/1', now: now + 1000 }), false);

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
    const sessToken = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 's3-dev' } }).token;
    const cfHeaders = {
      Authorization: `Bearer ${sessToken}`,
      'X-AG-Client-Id': 's3-dev',
      'cf-ray': 'ray-s3',
      'Content-Type': 'application/json'
    };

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

    const wrongAction = await fetch(`${base}/api/v1/sessions/pin`, {
      method: 'POST',
      headers: { ...cfHeaders, 'X-Agy-Confirm': pending.code, 'X-Agy-Confirm-Id': j1.confirmId },
      body: '{}'
    });
    assert.equal(wrongAction.status, 403);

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

test('Review-1 (S3): remote.status mobile command sanitizes host status across L0/L1/L2 and never leaks confirm codes', async () => {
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
    const exRes = await fetch(`${st.url}/api/v1/auth/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: ticket })
    });
    assert.equal(exRes.status, 200);
    const { sessionToken } = await exRes.json();
    const auth = { Authorization: `Bearer ${sessionToken}`, 'X-AG-Client-Id': 'r1-dev', 'Content-Type': 'application/json' };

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
      assert.equal('pcWeb' in mobJson.result, false, `${level}: must not expose pcWeb`);
      assert.equal(typeof mobJson.result.updatedAt, 'number');
      const mobTextWithoutTimestamp = JSON.stringify({
        ...mobJson,
        result: { ...mobJson.result, updatedAt: 0 }
      });
      assert.equal(mobTextWithoutTimestamp.includes(secretCode), false, `${level}: must not leak 6-digit confirm code`);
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
  const token = 'pair-r2-r3-'.padEnd(48, 'b');
  const srv = new MobileRemoteServer({
    port: 0,
    staticDir: '',
    getToken: () => token,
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
    const sessAToken = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 'dev-A' } }).token;
    const sessBToken = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 'dev-B' } }).token;
    const cfA = { Authorization: `Bearer ${sessAToken}`, 'X-AG-Client-Id': 'dev-A', 'cf-ray': 'ray-a', 'Content-Type': 'application/json' };
    const cfB = { Authorization: `Bearer ${sessBToken}`, 'X-AG-Client-Id': 'dev-B', 'cf-ray': 'ray-b', 'Content-Type': 'application/json' };

    const leg1 = await fetch(`${base}/api/action`, {
      method: 'POST',
      headers: cfA,
      body: JSON.stringify({ action: 'compact' })
    });
    assert.equal(leg1.status, 403);
    const jLeg1 = await leg1.json();
    assert.equal(jLeg1.error, 'CONFIRMATION_REQUIRED');
    const confirmId = jLeg1.confirmId;

    const pollB = await fetch(`${base}/api/v1/confirm/status?id=${encodeURIComponent(confirmId)}`, { headers: cfB });
    assert.equal(pollB.status, 403);
    assert.equal((await pollB.json()).error, 'CONFIRM_DEVICE_MISMATCH');

    const pollA = await fetch(`${base}/api/v1/confirm/status?id=${encodeURIComponent(confirmId)}`, { headers: cfA });
    assert.equal(pollA.status, 200);
    assert.equal((await pollA.json()).status, 'pending');

    const codeA = srv.listPendingConfirmations().find((p) => p.id === confirmId).code;
    const stealB = await fetch(`${base}/api/action`, {
      method: 'POST',
      headers: { ...cfB, 'X-Agy-Confirm': codeA, 'X-Agy-Confirm-Id': confirmId },
      body: JSON.stringify({ action: 'compact' })
    });
    assert.equal(stealB.status, 403);

    const decided = srv.decidePendingConfirmation(confirmId, 'approve');
    assert.equal(decided.status, 'approved');
    const pollAApproved = await (await fetch(`${base}/api/v1/confirm/status?id=${encodeURIComponent(confirmId)}`, { headers: cfA })).json();
    assert.ok(pollAApproved.confirmToken);

    const tokStealB = await fetch(`${base}/api/action`, {
      method: 'POST',
      headers: { ...cfB, 'X-Agy-Confirm': pollAApproved.confirmToken, 'X-Agy-Confirm-Id': confirmId },
      body: JSON.stringify({ action: 'compact' })
    });
    assert.equal(tokStealB.status, 403);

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

test('Review2-2 & Review2-3 (S3): confirmation binds exact target params, requires confirmId, and locks across device+action retries', async () => {
  const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-s3-target-'));
  try {
    const realWs = realpathNative(wsDir);
    const wsSvc = createMobileWorkspaceService({ allowedRoots: [realWs] });
    const token = 'tok-s3-target-'.padEnd(48, 'c');
    const srv = new MobileRemoteServer({
      port: 0,
      staticDir: '',
      getToken: () => token,
      getConfirmSecret: () => 'sec-s3-target',
      getPermissionLevel: () => 'L2',
      isWriteEnabled: () => true,
      getChannels: () => ({ loopback: true, cloudflare: true }),
      mobileWorkspace: wsSvc
    });
    await srv.start();
    try {
      const base = `http://127.0.0.1:${srv.port}`;
      const sessAToken = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 'dev-t-A' } }).token;
      const cfA = { Authorization: `Bearer ${sessAToken}`, 'X-AG-Client-Id': 'dev-t-A', 'cf-ray': 'ray-t-a', 'Content-Type': 'application/json' };

      const badWrite = await fetch(`${base}/api/v1/fs/write`, {
        method: 'PUT',
        headers: cfA,
        body: JSON.stringify({ root: realWs, path: '', content: 'x' })
      });
      assert.equal(badWrite.status, 400);
      assert.equal(srv.listPendingConfirmations().length, 0);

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

      const noIdRes = await fetch(`${base}/api/v1/fs/write`, {
        method: 'PUT',
        headers: { ...cfA, 'X-Agy-Confirm': stJson.confirmToken },
        body: JSON.stringify({ root: realWs, path: 'safe.txt', content: 'approved-v1' })
      });
      assert.equal(noIdRes.status, 403);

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

      const exactOk = await fetch(`${base}/api/v1/fs/write`, {
        method: 'PUT',
        headers: { ...cfA, 'X-Agy-Confirm': stJson.confirmToken, 'X-Agy-Confirm-Id': challJson.confirmId },
        body: JSON.stringify({ root: realWs, path: 'safe.txt', content: 'approved-v1' })
      });
      assert.equal(exactOk.status, 200);
      assert.equal(fs.readFileSync(path.join(realWs, 'safe.txt'), 'utf8'), 'approved-v1');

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

test('Review3-1 (S3): generic confirms ignore spoofed target/targetSummary and fs/write binds exact validated path & content', async () => {
  const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-r3-parity-'));
  try {
    const realWs = realpathNative(wsDir);
    const wsSvc = createMobileWorkspaceService({ allowedRoots: [realWs] });
    const createdBodies = [];
    const token = 'tok-r3-parity-'.padEnd(48, 'd');
    const srv = new MobileRemoteServer({
      port: 0,
      staticDir: '',
      getToken: () => token,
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
      const sessToken = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 'dev-r3-1' } }).token;
      const cf = { Authorization: `Bearer ${sessToken}`, 'X-AG-Client-Id': 'dev-r3-1', 'cf-ray': 'ray-r3-1', 'Content-Type': 'application/json' };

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

        const slashTamper = await fetch(`${base}/api/v1/fs/write`, {
          method: 'PUT',
          headers: { ...cf, 'X-Agy-Confirm': bsTok, 'X-Agy-Confirm-Id': bsCid },
          body: JSON.stringify({ root: realWs, path: 'a/b.txt', content: 'backslash-data' })
        });
        assert.equal(slashTamper.status, 403);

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

test('Review3-2 (S3): expiry check samples time AFTER HTTP body read completes', async () => {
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

  const token = 'tok-r3-timing-'.padEnd(48, 'e');
  const srv = new MobileRemoteServer({
    port: 0,
    staticDir: '',
    getToken: () => token,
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
    const sessToken = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 'dev-timing' } }).token;
    const cf = { Authorization: `Bearer ${sessToken}`, 'X-AG-Client-Id': 'dev-timing', 'cf-ray': 'ray-timing' };

    const cChall = await (await fetch(`${base}/api/v1/sessions`, {
      method: 'POST',
      headers: { ...cf, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'slow-confirm' })
    })).json();
    const pendingEntry = srv.pendingConfirmations.get(cChall.confirmId);
    pendingEntry.expiresAt = Date.now() + 1200;
    srv.decidePendingConfirmation(cChall.confirmId, 'approve');
    const cSt = await (await fetch(`${base}/api/v1/confirm/status?id=${encodeURIComponent(cChall.confirmId)}`, { headers: cf })).json();
    pendingEntry.expiresAt = Date.now() + 35;

    const slowConfirmRes = await sendSlowBodyJson(
      `${base}/api/v1/sessions`,
      { ...cf, 'X-Agy-Confirm': cSt.confirmToken, 'X-Agy-Confirm-Id': cChall.confirmId },
      '{"name":',
      '"slow-confirm"}',
      85
    );
    assert.equal(slowConfirmRes.status, 403);
  } finally {
    await srv.stop();
  }
});

test('Review3-3 (S3): CORS preflight allows X-Agy-Confirm-Id on trusted Origin and retry succeeds cross-origin', async () => {
  const token = 'tok-r3-cors-'.padEnd(48, 'f');
  const srv = new MobileRemoteServer({
    port: 0,
    staticDir: '',
    getToken: () => token,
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
    const origin = 'https://remote-test.example.com';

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

    const sessToken = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 'dev-cors' } }).token;
    const cfOriginHeaders = {
      Authorization: `Bearer ${sessToken}`,
      'X-AG-Client-Id': 'dev-cors',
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

test('Review4-1 (S3): createSession & worktree host confirm summaries expose and bind actual resolved execution targets', async () => {
  const { execFileSync } = require('node:child_process');
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-r4-target-'));
  try {
    const realRepo = realpathNative(repo);
    execFileSync('git', ['init'], { cwd: realRepo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: realRepo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: realRepo, stdio: 'ignore' });
    fs.writeFileSync(path.join(realRepo, 'README.md'), '# base\n');
    execFileSync('git', ['add', '-A'], { cwd: realRepo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: realRepo, stdio: 'ignore' });

    const wsSvc = createMobileWorkspaceService({ allowedRoots: [realRepo] });
    const createdCalls = [];
    const token = 'tok-r4-target-'.padEnd(48, 'g');
    const srv = new MobileRemoteServer({
      port: 0,
      staticDir: '',
      getToken: () => token,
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
        createSession: async (body, opts) => {
          createdCalls.push({ body, opts });
          const effectiveUri = opts?.resolvedTarget?.workspaceUri || body.workspaceUri;
          return { ok: true, cascadeId: 'cid-r4-1', workspaceUri: effectiveUri };
        }
      }
    });
    await srv.start();
    try {
      const base = `http://127.0.0.1:${srv.port}`;
      const sessToken = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 'dev-r4-1' } }).token;
      const cf = { Authorization: `Bearer ${sessToken}`, 'X-AG-Client-Id': 'dev-r4-1', 'cf-ray': 'ray-r4-1', 'Content-Type': 'application/json' };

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
      assert.equal(createdCalls[0].body.workspaceUri, undefined);
      assert.equal(createdCalls[0].body._resolvedTarget, undefined);
      assert.equal(createdCalls[0].opts?.resolvedTarget?.workspaceUri, `file://${realRepo}`);
      assert.equal(createdCalls[0].opts?.resolvedTarget?.workspacePath, realRepo);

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

test('Review4-2 (S3): post-body live permission check blocks downgrade', async () => {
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
    const realWs = realpathNative(wsDir);
    const wsSvc = createMobileWorkspaceService({ allowedRoots: [realWs] });
    let perm = 'L2';
    const token = 'tok-r4-perm-'.padEnd(48, 'h');
    const srv = new MobileRemoteServer({
      port: 0,
      staticDir: '',
      getToken: () => token,
      getConfirmSecret: () => 'sec-r4-perm',
      getPermissionLevel: () => perm,
      isWriteEnabled: () => true,
      getChannels: () => ({ loopback: true, cloudflare: true }),
      mobileWorkspace: wsSvc
    });
    await srv.start();
    try {
      const base = `http://127.0.0.1:${srv.port}`;
      const sessToken = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 'dev-r4-perm' } }).token;
      const cf = { Authorization: `Bearer ${sessToken}`, 'X-AG-Client-Id': 'dev-r4-perm', 'cf-ray': 'ray-r4-perm', 'Content-Type': 'application/json' };

      const chall = await (await fetch(`${base}/api/v1/fs/write`, {
        method: 'PUT',
        headers: cf,
        body: JSON.stringify({ root: realWs, path: 'downgrade.txt', content: 'should-not-write' })
      })).json();
      srv.decidePendingConfirmation(chall.confirmId, 'approve');
      const st = await (await fetch(`${base}/api/v1/confirm/status?id=${encodeURIComponent(chall.confirmId)}`, { headers: cf })).json();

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
    } finally {
      await srv.stop();
    }
  } finally {
    fs.rmSync(wsDir, { recursive: true, force: true });
  }
});

test('S3 regression: rejects spoofed _resolvedTarget on createSession and re-checks permission/expiry after async binding', async () => {
  const workspaceOrg = resolveWorkspaceOrg({});
  const allowedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-s3-allow-'));
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-s3-out-'));
  try {
    const realAllowed = realpathNative(allowedDir);
    const realOutside = realpathNative(outsideDir);
    const token = 'tok-s3-recheck-'.padEnd(48, 'k');
    let perm = 'L2';
    let delayTargetResolve = false;
    const createdCalls = [];

    const srv = new MobileRemoteServer({
      port: 0,
      staticDir: '',
      getToken: () => token,
      getConfirmSecret: () => 'sec-s3-recheck',
      getPermissionLevel: () => perm,
      isWriteEnabled: () => true,
      getChannels: () => ({ loopback: true, cloudflare: true }),
      v1Handlers: {
        resolveCreateSessionTarget: async (body) => {
          if (delayTargetResolve) {
            await new Promise((r) => setTimeout(r, 60));
          }
          return await workspaceOrg.resolveAndValidateSessionTarget(body, {
            getAllowedRoots: () => [realAllowed]
          });
        },
        createSession: async (body = {}, opts = {}) => {
          const preResolved = opts && typeof opts === 'object' && opts.resolvedTarget && opts.resolvedTarget.ok
            ? opts.resolvedTarget
            : null;
          const sanitizedBody = { ...body };
          delete sanitizedBody._resolvedTarget;
          const resolved = preResolved || await workspaceOrg.resolveAndValidateSessionTarget(sanitizedBody, {
            getAllowedRoots: () => [realAllowed]
          });
          if (!resolved.ok) {
            return { ok: false, statusCode: resolved.statusCode, error: resolved.error };
          }
          createdCalls.push({ body: sanitizedBody, opts });
          return { ok: true, cascadeId: 'cid-s3-recheck', workspaceUri: resolved.workspaceUri };
        }
      }
    });
    await srv.start();
    try {
      const base = `http://127.0.0.1:${srv.port}`;
      const sessToken = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 'dev-s3-recheck' } }).token;
      const loopbackHdrs = { Authorization: `Bearer ${sessToken}`, 'Content-Type': 'application/json' };
      const cfHdrs = { ...loopbackHdrs, 'X-AG-Client-Id': 'dev-s3-recheck', 'cf-ray': 'ray-s3-recheck' };

      // 1. Non-CF/loopback caller spoofing _resolvedTarget cannot bypass workspace allowlist
      const spoofRes = await fetch(`${base}/api/v1/sessions`, {
        method: 'POST',
        headers: loopbackHdrs,
        body: JSON.stringify({
          workspaceUri: realOutside,
          _resolvedTarget: {
            ok: true,
            workspacePath: realAllowed,
            workspaceUri: `file://${realAllowed}`
          }
        })
      });
      assert.equal(spoofRes.status, 403);
      const spoofJson = await spoofRes.json();
      assert.equal(spoofJson.ok, false);
      assert.equal(createdCalls.length, 0);

      // 2. Async _buildConfirmTargetBinding downgrade + confirm expiry re-check
      const chall = await (await fetch(`${base}/api/v1/sessions`, {
        method: 'POST',
        headers: cfHdrs,
        body: JSON.stringify({ workspaceUri: realAllowed, title: 'Async Re-check' })
      })).json();
      srv.decidePendingConfirmation(chall.confirmId, 'approve');
      const st = await (await fetch(`${base}/api/v1/confirm/status?id=${encodeURIComponent(chall.confirmId)}`, { headers: cfHdrs })).json();
      const pending = srv.pendingConfirmations.get(chall.confirmId);
      assert.ok(pending);

      // Force permission drop DURING async _buildConfirmTargetBinding
      delayTargetResolve = true;
      const downgradedPromise = fetch(`${base}/api/v1/sessions`, {
        method: 'POST',
        headers: { ...cfHdrs, 'X-Agy-Confirm': st.confirmToken, 'X-Agy-Confirm-Id': chall.confirmId },
        body: JSON.stringify({ workspaceUri: realAllowed, title: 'Async Re-check' })
      });
      setTimeout(() => { perm = 'L0'; }, 15);
      const downgradedRes = await downgradedPromise;
      assert.equal(downgradedRes.status, 403);
      assert.equal((await downgradedRes.json()).error, 'PERMISSION_DENIED');
      assert.equal(createdCalls.length, 0);

      // Restore L2, expire pending challenge DURING async _buildConfirmTargetBinding -> must reject
      perm = 'L2';
      pending.expiresAt = Date.now() + 25;
      const expiredPromise = fetch(`${base}/api/v1/sessions`, {
        method: 'POST',
        headers: { ...cfHdrs, 'X-Agy-Confirm': st.confirmToken, 'X-Agy-Confirm-Id': chall.confirmId },
        body: JSON.stringify({ workspaceUri: realAllowed, title: 'Async Re-check' })
      });
      const expiredRes = await expiredPromise;
      assert.equal(expiredRes.status, 403);
      assert.equal(createdCalls.length, 0);
    } finally {
      await srv.stop();
    }
  } finally {
    fs.rmSync(allowedDir, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
  }
});

test('S3 regression: pre-confirm resolveCreateSessionTarget never creates missing defaultSessionPath when denied or expired', async () => {
  const { createSessionHandlers } = require('../src/node');
  const workspaceOrg = resolveWorkspaceOrg({});
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-s3-defdir-'));
  try {
    const realBase = realpathNative(baseDir);
    const missingDefaultDir = path.join(realBase, 'deferred-default-workspace');
    const orgState = { defaultSessionPath: missingDefaultDir, projects: [] };
    const harnessCalls = [];
    const handlers = createSessionHandlers({
      workspaceOrg,
      getAllowedRoots: () => [realBase],
      sessionOrgStore: {
        loadPersistedOrg: () => orgState,
        bindSessionWorkspace: () => {},
        mutateOrgAtomically: (fn) => fn({ sessionProjectOverrides: {} })
      },
      callHarness: async (method, args) => {
        harnessCalls.push({ method, args });
        return { ok: true, cascadeId: 'cid-s3-defdir' };
      }
    });

    const token = 'tok-s3-defdir-'.padEnd(48, 'm');
    const srv = new MobileRemoteServer({
      port: 0,
      staticDir: '',
      getToken: () => token,
      getConfirmSecret: () => 'sec-s3-defdir',
      getPermissionLevel: () => 'L2',
      isWriteEnabled: () => true,
      getChannels: () => ({ loopback: true, cloudflare: true }),
      v1Handlers: {
        resolveCreateSessionTarget: (...args) => handlers.resolveCreateSessionTarget(...args),
        createSession: (...args) => handlers.createSession(...args)
      }
    });
    await srv.start();
    try {
      const base = `http://127.0.0.1:${srv.port}`;
      const sessToken = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 'dev-s3-defdir' } }).token;
      const cfHdrs = {
        Authorization: `Bearer ${sessToken}`,
        'X-AG-Client-Id': 'dev-s3-defdir',
        'cf-ray': 'ray-s3-defdir',
        'Content-Type': 'application/json'
      };

      // 1. Challenge + deny: missingDefaultDir must NOT be created
      const denyChall = await (await fetch(`${base}/api/v1/sessions`, {
        method: 'POST',
        headers: cfHdrs,
        body: JSON.stringify({ title: 'Should Not Create Dir On Deny' })
      })).json();
      assert.equal(denyChall.error, 'CONFIRMATION_REQUIRED');
      assert.equal(denyChall.targetSummary.includes(missingDefaultDir), true);
      assert.equal(fs.existsSync(missingDefaultDir), false);
      srv.decidePendingConfirmation(denyChall.confirmId, 'deny');
      assert.equal(fs.existsSync(missingDefaultDir), false);

      // 2. Challenge + expiry: missingDefaultDir must NOT be created
      const expChall = await (await fetch(`${base}/api/v1/sessions`, {
        method: 'POST',
        headers: cfHdrs,
        body: JSON.stringify({ title: 'Should Not Create Dir On Expiry' })
      })).json();
      assert.equal(fs.existsSync(missingDefaultDir), false);
      srv.decidePendingConfirmation(expChall.confirmId, 'approve');
      const expSt = await (await fetch(`${base}/api/v1/confirm/status?id=${encodeURIComponent(expChall.confirmId)}`, { headers: cfHdrs })).json();
      const pendingExp = srv.pendingConfirmations.get(expChall.confirmId);
      pendingExp.expiresAt = Date.now() - 1;
      const expRes = await fetch(`${base}/api/v1/sessions`, {
        method: 'POST',
        headers: { ...cfHdrs, 'X-Agy-Confirm': expSt.confirmToken, 'X-Agy-Confirm-Id': expChall.confirmId },
        body: JSON.stringify({ title: 'Should Not Create Dir On Expiry' })
      });
      assert.equal(expRes.status, 403);
      assert.equal(fs.existsSync(missingDefaultDir), false);
      assert.equal(harnessCalls.length, 0);

      // 3. Challenge + approve + execute: created ONLY on post-confirm execution
      const okChall = await (await fetch(`${base}/api/v1/sessions`, {
        method: 'POST',
        headers: cfHdrs,
        body: JSON.stringify({ title: 'Create Dir After Approval' })
      })).json();
      assert.equal(fs.existsSync(missingDefaultDir), false);
      srv.decidePendingConfirmation(okChall.confirmId, 'approve');
      const okSt = await (await fetch(`${base}/api/v1/confirm/status?id=${encodeURIComponent(okChall.confirmId)}`, { headers: cfHdrs })).json();
      assert.equal(fs.existsSync(missingDefaultDir), false);
      const okRes = await fetch(`${base}/api/v1/sessions`, {
        method: 'POST',
        headers: { ...cfHdrs, 'X-Agy-Confirm': okSt.confirmToken, 'X-Agy-Confirm-Id': okChall.confirmId },
        body: JSON.stringify({ title: 'Create Dir After Approval' })
      });
      assert.equal(okRes.status, 200);
      assert.equal(fs.existsSync(missingDefaultDir), true);
      assert.equal(harnessCalls.length, 1);
    } finally {
      await srv.stop();
    }
  } finally {
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
});

test('S3 regression: implicit defaultSessionPath outside allowedRoots succeeds after confirm without promoting to explicitTargetProvided', async () => {
  const { createSessionHandlers } = require('../src/node');
  const workspaceOrg = resolveWorkspaceOrg({});
  const rootParent = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-s3-roots-'));
  try {
    const realParent = realpathNative(rootParent);
    const projectRoot = path.join(realParent, 'project-root');
    const outsideDefaultDir = path.join(realParent, 'outside-default-ws');
    const explicitOutsideDir = path.join(realParent, 'explicit-outside');
    fs.mkdirSync(projectRoot, { recursive: true });

    const harnessCalls = [];
    const handlers = createSessionHandlers({
      workspaceOrg,
      getAllowedRoots: () => [projectRoot],
      sessionOrgStore: {
        loadPersistedOrg: () => ({ defaultSessionPath: outsideDefaultDir, projects: [] }),
        bindSessionWorkspace: () => {},
        mutateOrgAtomically: (fn) => fn({ sessionProjectOverrides: {} })
      },
      callHarness: async (method, args) => {
        harnessCalls.push({ method, args });
        return { ok: true, cascadeId: 'cid-s3-implicit-ok' };
      }
    });

    const token = 'tok-s3-implicit-'.padEnd(48, 'p');
    const srv = new MobileRemoteServer({
      port: 0,
      staticDir: '',
      getToken: () => token,
      getConfirmSecret: () => 'sec-s3-implicit',
      getPermissionLevel: () => 'L2',
      isWriteEnabled: () => true,
      getChannels: () => ({ loopback: true, cloudflare: true }),
      v1Handlers: {
        resolveCreateSessionTarget: (...args) => handlers.resolveCreateSessionTarget(...args),
        createSession: (...args) => handlers.createSession(...args)
      }
    });
    await srv.start();
    try {
      const base = `http://127.0.0.1:${srv.port}`;
      const sessToken = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 'dev-s3-implicit' } }).token;
      const cfHdrs = {
        Authorization: `Bearer ${sessToken}`,
        'X-AG-Client-Id': 'dev-s3-implicit',
        'cf-ray': 'ray-s3-implicit',
        'Content-Type': 'application/json'
      };

      // 1. Implicit defaultSessionPath outside projectRoot: pre-confirm does not create dir, post-confirm returns 200 (not 403)
      const ch = await (await fetch(`${base}/api/v1/sessions`, {
        method: 'POST',
        headers: cfHdrs,
        body: JSON.stringify({ title: 'Implicit Outside Default' })
      })).json();
      assert.equal(ch.error, 'CONFIRMATION_REQUIRED');
      assert.equal(fs.existsSync(outsideDefaultDir), false);

      srv.decidePendingConfirmation(ch.confirmId, 'approve');
      const st = await (await fetch(`${base}/api/v1/confirm/status?id=${encodeURIComponent(ch.confirmId)}`, { headers: cfHdrs })).json();
      assert.equal(fs.existsSync(outsideDefaultDir), false);

      const okRes = await fetch(`${base}/api/v1/sessions`, {
        method: 'POST',
        headers: { ...cfHdrs, 'X-Agy-Confirm': st.confirmToken, 'X-Agy-Confirm-Id': ch.confirmId },
        body: JSON.stringify({ title: 'Implicit Outside Default' })
      });
      assert.equal(okRes.status, 200);
      const okJson = await okRes.json();
      assert.equal(okJson.cascadeId, 'cid-s3-implicit-ok');
      assert.equal(fs.existsSync(outsideDefaultDir), true);
      assert.equal(harnessCalls.length, 1);

      // 2. Explicit outside workspaceUri still fails 403 PATH_OUTSIDE_WORKSPACE without creating dir
      const explicitRes = await fetch(`${base}/api/v1/sessions`, {
        method: 'POST',
        headers: cfHdrs,
        body: JSON.stringify({ workspaceUri: explicitOutsideDir, title: 'Explicit Disallowed' })
      });
      assert.equal(explicitRes.status, 403);
      assert.equal((await explicitRes.json()).error, 'PATH_OUTSIDE_WORKSPACE');
      assert.equal(fs.existsSync(explicitOutsideDir), false);
      assert.equal(harnessCalls.length, 1);
    } finally {
      await srv.stop();
    }
  } finally {
    fs.rmSync(rootParent, { recursive: true, force: true });
  }
});

test('S3 + S5 integration: real S5 device sessions bind HTTP and /ws/pty confirmation ownership even under spoofed X-AG-Client-Id', async () => {
  const net = require('node:net');
  const upgradeWs = (port, pathStr, extraHeaders = {}) => new Promise((resolve, reject) => {
    const sock = net.connect(port, '127.0.0.1', () => {
      const key = crypto.randomBytes(16).toString('base64');
      const lines = [
        `GET ${pathStr} HTTP/1.1`,
        `Host: 127.0.0.1:${port}`,
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Key: ${key}`,
        'Sec-WebSocket-Version: 13'
      ];
      for (const [k, v] of Object.entries(extraHeaders)) {
        lines.push(`${k}: ${v}`);
      }
      lines.push('', '');
      sock.write(lines.join('\r\n'));
    });
    let head = '';
    sock.on('data', (chunk) => {
      head += chunk.toString('utf8');
      if (head.includes('\r\n\r\n')) {
        const statusLine = head.split('\r\n')[0];
        const code = Number(statusLine.split(' ')[1] || 0);
        sock.destroy();
        resolve(code);
      }
    });
    sock.on('error', reject);
  });

  const srv = new MobileRemoteServer({
    port: 0,
    staticDir: '',
    getToken: () => 'pair-s3-s5-ws-'.padEnd(48, 'z'),
    getConfirmSecret: () => 'sec-s3-s5-ws',
    getPermissionLevel: () => 'L2',
    isWriteEnabled: () => true,
    getChannels: () => ({ loopback: true, cloudflare: true }),
    onPtyUpgrade: (_req, socket) => {
      socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
      socket.destroy();
    },
    v1Handlers: {
      createSession: async (body) => ({ ok: true, title: body.title || 'ok' })
    }
  });
  await srv.start();
  try {
    const base = `http://127.0.0.1:${srv.port}`;
    const sessA = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 'iphone-A', 'x-ag-client-id': 'shared-spoof-cid' } });
    const sessB = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 'ipad-B', 'x-ag-client-id': 'shared-spoof-cid' } });
    assert.notEqual(sessA.id, sessB.id);

    const hdrsA = {
      Authorization: `Bearer ${sessA.token}`,
      'X-AG-Client-Id': 'shared-spoof-cid',
      'cf-ray': 'ray-s5-a',
      'Content-Type': 'application/json'
    };
    const hdrsB = {
      Authorization: `Bearer ${sessB.token}`,
      'X-AG-Client-Id': 'shared-spoof-cid',
      'cf-ray': 'ray-s5-b',
      'Content-Type': 'application/json'
    };

    // 1. HTTP confirmation owned by sessA.id; sessB with same X-AG-Client-Id is rejected
    const httpChall = await (await fetch(`${base}/api/v1/sessions`, {
      method: 'POST',
      headers: hdrsA,
      body: JSON.stringify({ title: 'S5-Bound-Session' })
    })).json();
    assert.equal(httpChall.error, 'CONFIRMATION_REQUIRED');
    assert.equal(srv.pendingConfirmations.get(httpChall.confirmId).deviceId, sessA.id);
    srv.decidePendingConfirmation(httpChall.confirmId, 'approve');

    const pollSpoofB = await fetch(`${base}/api/v1/confirm/status?id=${encodeURIComponent(httpChall.confirmId)}`, { headers: hdrsB });
    assert.equal(pollSpoofB.status, 403);
    assert.equal((await pollSpoofB.json()).error, 'CONFIRM_DEVICE_MISMATCH');

    const pollOwnA = await (await fetch(`${base}/api/v1/confirm/status?id=${encodeURIComponent(httpChall.confirmId)}`, { headers: hdrsA })).json();
    assert.ok(pollOwnA.confirmToken);

    const useSpoofB = await fetch(`${base}/api/v1/sessions`, {
      method: 'POST',
      headers: { ...hdrsB, 'X-Agy-Confirm': pollOwnA.confirmToken, 'X-Agy-Confirm-Id': httpChall.confirmId },
      body: JSON.stringify({ title: 'S5-Bound-Session' })
    });
    assert.equal(useSpoofB.status, 403);

    const useOwnA = await fetch(`${base}/api/v1/sessions`, {
      method: 'POST',
      headers: { ...hdrsA, 'X-Agy-Confirm': pollOwnA.confirmToken, 'X-Agy-Confirm-Id': httpChall.confirmId },
      body: JSON.stringify({ title: 'S5-Bound-Session' })
    });
    assert.equal(useOwnA.status, 200);

    // 2. /ws/pty confirmation owned by sessA.id; sessB with same X-AG-Client-Id is rejected
    const ptyChall = await (await fetch(`${base}/api/v1/confirm/request`, {
      method: 'POST',
      headers: hdrsA,
      body: JSON.stringify({ action: '/ws/pty', target: { action: '/ws/pty' } })
    })).json();
    assert.equal(ptyChall.ok, true);
    assert.equal(srv.pendingConfirmations.get(ptyChall.confirmId).deviceId, sessA.id);
    srv.decidePendingConfirmation(ptyChall.confirmId, 'approve');

    const ptyStA = await (await fetch(`${base}/api/v1/confirm/status?id=${encodeURIComponent(ptyChall.confirmId)}`, { headers: hdrsA })).json();
    assert.ok(ptyStA.confirmToken);

    const ptySpoofB = await upgradeWs(srv.port, '/ws/pty', {
      Authorization: `Bearer ${sessB.token}`,
      'X-AG-Client-Id': 'shared-spoof-cid',
      'cf-ray': 'ray-pty-b',
      'X-Agy-Confirm': ptyStA.confirmToken,
      'X-Agy-Confirm-Id': ptyChall.confirmId
    });
    assert.equal(ptySpoofB, 403);

    const ptyOwnA = await upgradeWs(srv.port, '/ws/pty', {
      Authorization: `Bearer ${sessA.token}`,
      'X-AG-Client-Id': 'shared-spoof-cid',
      'cf-ray': 'ray-pty-a',
      'X-Agy-Confirm': ptyStA.confirmToken,
      'X-Agy-Confirm-Id': ptyChall.confirmId
    });
    assert.equal(ptyOwnA, 101);

    const ptyReplayA = await upgradeWs(srv.port, '/ws/pty', {
      Authorization: `Bearer ${sessA.token}`,
      'X-AG-Client-Id': 'shared-spoof-cid',
      'cf-ray': 'ray-pty-a2',
      'X-Agy-Confirm': ptyStA.confirmToken,
      'X-Agy-Confirm-Id': ptyChall.confirmId
    });
    assert.equal(ptyReplayA, 403);
  } finally {
    await srv.stop();
  }
});
