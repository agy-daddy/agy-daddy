'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const { ApprovalQueue } = require('../../agy-daddy-host/src/core/approval-queue');
const { createMockHostHarness } = require('../../agy-daddy-host/sdk/mock-harness');
const { MobileRemoteServer } = require('../src/pwa-server');
const { isCriticalApproval, enrichApprovalRecord } = require('../src/approval-helpers');
const { redactSensitiveText } = require('../src/tunnel-security');

const PLUGIN_ROOT = path.resolve(__dirname, '..');

function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pin, Buffer.from(salt, 'hex'), 32).toString('hex');
  return { salt, hash };
}

async function requestJson(baseUrl, reqPath, { method = 'GET', headers = {}, body } = {}) {
  const res = await fetch(`${baseUrl}${reqPath}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, headers: res.headers, json };
}

test('isCriticalApproval & enrichApprovalRecord classify high-risk vs critical actions accurately', () => {
  assert.equal(
    isCriticalApproval({ actionType: 'git.push', riskLevel: 'high', payload: { remote: 'origin', branch: 'feat/x' } }),
    false
  );
  assert.equal(
    isCriticalApproval({ actionType: 'git.push', riskLevel: 'high', payload: { branch: 'feat/x', force: true } }),
    true
  );
  assert.equal(
    isCriticalApproval({ actionType: 'git.push', riskLevel: 'high', payload: { branch: 'origin/main' } }),
    true
  );
  assert.equal(
    isCriticalApproval({ actionType: 'git.push.rollback', riskLevel: 'high', payload: {} }),
    true
  );
  assert.equal(
    isCriticalApproval({ actionType: 'git.removeWorktree', riskLevel: 'high', payload: { uncommittedCount: 2 } }),
    true
  );
  assert.equal(
    isCriticalApproval({ actionType: 'worktree.remove', riskLevel: 'high', payload: { dirty: false, uncommittedCount: 0 } }),
    false
  );
  assert.equal(
    isCriticalApproval({ actionType: 'github.mergePull', riskLevel: 'high', payload: { ciState: { overallState: 'failure' } } }),
    true
  );
  assert.equal(
    isCriticalApproval({ actionType: 'github.mergePull', riskLevel: 'high', payload: { ciState: { overallState: 'success' } } }),
    false
  );
  assert.equal(
    isCriticalApproval({ actionType: 'custom.danger', riskLevel: 'critical', payload: {} }),
    true
  );

  const enriched = enrichApprovalRecord(
    {
      approvalId: 'apr_1',
      actionType: 'git.push',
      riskLevel: 'high',
      worktreePath: '/tmp/repo-wt',
      payload: { branch: 'main' }
    },
    { sessions: [{ worktreePath: '/tmp/repo-wt', projectName: 'MyRepo', branch: 'main' }] }
  );
  assert.equal(enriched.isCritical, true);
  assert.equal(enriched.projectName, 'MyRepo');
  assert.equal(enriched.branch, 'main');
});

test('redactSensitiveText masks pin and resolveNonce in JSON payloads', () => {
  const raw = JSON.stringify({ pin: '123456', resolveNonce: 'abc.def', decision: 'approved' });
  const redacted = redactSensitiveText(raw);
  assert.equal(redacted.includes('123456'), false);
  assert.equal(redacted.includes('abc.def'), false);
  assert.match(redacted, /"pin":"\[REDACTED\]"/);
  assert.match(redacted, /"resolveNonce":"\[REDACTED\]"/);
});

test('MobileRemoteServer /api/v1/approvals enforces L0/L1/L2, Cloudflare PIN + Step-up PIN, nonce anti-replay & First-Ack Wins', async () => {
  const queue = new ApprovalQueue();
  const pairingToken = 'test-pairing-token-123456';
  const confirmSecret = 'test-confirm-secret-abcdef';
  const pinData = hashPin('246810');

  let permissionLevel = 'L2';
  let pinEnabled = true;

  const server = new MobileRemoteServer({
    host: '127.0.0.1',
    port: 0,
    staticDir: '',
    getToken: () => pairingToken,
    getConfirmSecret: () => confirmSecret,
    getPermissionLevel: () => permissionLevel,
    getChannels: () => ({ loopback: true, lan: true, tailscale: true, bonjour: true, cloudflare: true }),
    getPinConfig: () => ({
      enabled: pinEnabled,
      pinSalt: pinData.salt,
      pinHash: pinData.hash,
      pinEpoch: 1
    }),
    approvalsService: {
      list: (filters) => queue.list(filters),
      get: (id) => queue.get(id),
      resolve: (id, input) => queue.resolve(id, input)
    },
    getWorktreeSessions: () => ({
      sessions: [{ worktreePath: '/tmp/wt-a', projectName: 'AgyDaddy', branch: 'feat/test' }]
    })
  });

  await server.start();
  const baseUrl = server.getLocalUrl();

  try {
    // Issue device sessions directly for two devices
    const sessA = server.issueDeviceSession({ deviceHint: 'iphone-a', channel: 'loopback' });
    const devTokenA = sessA.token;

    const sessB = server.issueDeviceSession({ deviceHint: 'iphone-b', channel: 'loopback' });
    const devTokenB = sessB.token;

    // Verify PIN to get pinSession
    const pinRes = await requestJson(baseUrl, '/api/v1/auth/verify-pin', {
      method: 'POST',
      headers: { Authorization: `Bearer ${devTokenA}` },
      body: { pin: '246810' }
    });
    assert.equal(pinRes.status, 200);
    const pinSession = pinRes.json.pinSessionToken;

    const authHeadersA = {
      Authorization: `Bearer ${devTokenA}`,
      'x-agy-pin-session': pinSession
    };
    const cfHeadersA = {
      ...authHeadersA,
      'cf-ray': 'test-ray-1',
      'cf-connecting-ip': '203.0.113.10'
    };

    // 1. List filtering: create 1 pending, 1 already resolved, 1 short-TTL expired
    const aprNormal = queue.request({
      actionType: 'git.push',
      riskLevel: 'high',
      title: 'Push feat/test',
      worktreePath: '/tmp/wt-a',
      payload: { remote: 'origin', branch: 'feat/test' }
    });
    const aprResolved = queue.request({
      actionType: 'git.merge',
      riskLevel: 'high',
      title: 'Merge branch',
      payload: { sourceBranch: 'a', targetBranch: 'b' }
    });
    queue.resolve(aprResolved.approvalId, { decision: 'approved', actor: 'desktop', channel: 'desktop' });

    const listRes = await requestJson(baseUrl, '/api/v1/approvals?status=pending', { headers: authHeadersA });
    assert.equal(listRes.status, 200);
    assert.equal(listRes.json.approvals.length, 1);
    assert.equal(listRes.json.approvals[0].approvalId, aprNormal.approvalId);
    assert.equal(listRes.json.approvals[0].projectName, 'AgyDaddy');
    assert.equal(listRes.json.approvals[0].isCritical, false);

    // 2. L0 and L1 must be rejected with 403 PERMISSION_DENIED on resolve
    const pre1 = await requestJson(baseUrl, `/api/v1/approvals/${aprNormal.approvalId}?decision=approved`, {
      headers: authHeadersA
    });
    assert.equal(pre1.status, 200);
    assert.ok(pre1.json.resolveNonce);

    permissionLevel = 'L0';
    const l0Res = await requestJson(baseUrl, `/api/v1/approvals/${aprNormal.approvalId}/resolve`, {
      method: 'POST',
      headers: authHeadersA,
      body: { decision: 'approved', resolveNonce: pre1.json.resolveNonce }
    });
    assert.equal(l0Res.status, 403);
    assert.equal(l0Res.json.error, 'PERMISSION_DENIED');

    permissionLevel = 'L1';
    const l1Res = await requestJson(baseUrl, `/api/v1/approvals/${aprNormal.approvalId}/resolve`, {
      method: 'POST',
      headers: authHeadersA,
      body: { decision: 'approved', resolveNonce: pre1.json.resolveNonce }
    });
    assert.equal(l1Res.status, 403);
    assert.equal(l1Res.json.error, 'PERMISSION_DENIED');

    permissionLevel = 'L2';

    // 3. Tamper decision or deviceId with pre1.resolveNonce -> 403 INVALID_OR_REPLAYED_NONCE
    const tamperDecision = await requestJson(baseUrl, `/api/v1/approvals/${aprNormal.approvalId}/resolve`, {
      method: 'POST',
      headers: authHeadersA,
      body: { decision: 'rejected', resolveNonce: pre1.json.resolveNonce }
    });
    assert.equal(tamperDecision.status, 403);
    assert.equal(tamperDecision.json.error, 'INVALID_OR_REPLAYED_NONCE');

    const tamperDevice = await requestJson(baseUrl, `/api/v1/approvals/${aprNormal.approvalId}/resolve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${devTokenB}`, 'x-agy-pin-session': pinSession },
      body: { decision: 'approved', resolveNonce: pre1.json.resolveNonce }
    });
    assert.equal(tamperDevice.status, 403);
    assert.equal(tamperDevice.json.error, 'INVALID_OR_REPLAYED_NONCE');

    // 4. Cloudflare + normal high-risk passes with deviceSession + pinSession (no step-up PIN needed)
    const cfNormalOk = await requestJson(baseUrl, `/api/v1/approvals/${aprNormal.approvalId}/resolve`, {
      method: 'POST',
      headers: cfHeadersA,
      body: { decision: 'approved', resolveNonce: pre1.json.resolveNonce }
    });
    assert.equal(cfNormalOk.status, 200);
    assert.equal(cfNormalOk.json.approval.status, 'approved');
    assert.equal(cfNormalOk.json.approval.resolution.channel, 'remote:cloudflare');

    // 5. Replaying same resolveNonce fails (even if tested on another or same approval)
    const replayRes = await requestJson(baseUrl, `/api/v1/approvals/${aprNormal.approvalId}/resolve`, {
      method: 'POST',
      headers: cfHeadersA,
      body: { decision: 'approved', resolveNonce: pre1.json.resolveNonce }
    });
    assert.equal(replayRes.status, 409); // already resolved checked before nonce or 403

    // 6. Cloudflare without PIN enabled -> 403 CLOUDFLARE_PIN_REQUIRED
    const aprCritical = queue.request({
      actionType: 'git.push',
      riskLevel: 'high',
      title: 'Force push main',
      payload: { branch: 'main', force: true }
    });
    pinEnabled = false;
    const preCritNoPin = await requestJson(baseUrl, `/api/v1/approvals/${aprCritical.approvalId}?decision=approved`, {
      headers: cfHeadersA
    });
    assert.equal(preCritNoPin.json.canResolve, false);
    assert.equal(preCritNoPin.json.policy.cloudflarePinRequired, true);

    const noPinResolve = await requestJson(baseUrl, `/api/v1/approvals/${aprCritical.approvalId}/resolve`, {
      method: 'POST',
      headers: cfHeadersA,
      body: { decision: 'approved', resolveNonce: 'dummy' }
    });
    assert.equal(noPinResolve.status, 403);
    assert.equal(noPinResolve.json.error, 'CLOUDFLARE_PIN_REQUIRED');

    // 7. Cloudflare with PIN enabled + critical risk -> requires Step-up PIN + rate limits after 5 wrong attempts
    pinEnabled = true;
    const preCrit = await requestJson(baseUrl, `/api/v1/approvals/${aprCritical.approvalId}?decision=approved`, {
      headers: cfHeadersA
    });
    assert.equal(preCrit.json.canResolve, true);
    assert.equal(preCrit.json.requireStepUpPin, true);

    const missingStepUp = await requestJson(baseUrl, `/api/v1/approvals/${aprCritical.approvalId}/resolve`, {
      method: 'POST',
      headers: cfHeadersA,
      body: { decision: 'approved', resolveNonce: preCrit.json.resolveNonce }
    });
    assert.equal(missingStepUp.status, 403);
    assert.equal(missingStepUp.json.error, 'STEP_UP_PIN_REQUIRED');

    for (let i = 0; i < 5; i += 1) {
      const badStepUp = await requestJson(baseUrl, `/api/v1/approvals/${aprCritical.approvalId}/resolve`, {
        method: 'POST',
        headers: cfHeadersA,
        body: { decision: 'approved', resolveNonce: preCrit.json.resolveNonce, pin: '000000' }
      });
      assert.equal(badStepUp.status, 403);
      assert.equal(badStepUp.json.error, 'INVALID_STEP_UP_PIN');
    }
    const lockedStepUp = await requestJson(baseUrl, `/api/v1/approvals/${aprCritical.approvalId}/resolve`, {
      method: 'POST',
      headers: cfHeadersA,
      body: { decision: 'approved', resolveNonce: preCrit.json.resolveNonce, pin: '246810' }
    });
    assert.equal(lockedStepUp.status, 429);
    assert.equal(lockedStepUp.json.error, 'PIN_RATE_LIMITED');

    // Clear rate limit for clean IP & verify with right PIN
    const cfHeadersFreshIp = {
      ...authHeadersA,
      'cf-ray': 'test-ray-2',
      'cf-connecting-ip': '203.0.113.11'
    };
    const okCrit = await requestJson(baseUrl, `/api/v1/approvals/${aprCritical.approvalId}/resolve`, {
      method: 'POST',
      headers: cfHeadersFreshIp,
      body: { decision: 'approved', resolveNonce: preCrit.json.resolveNonce, pin: '246810' }
    });
    assert.equal(okCrit.status, 200);
    assert.equal(okCrit.json.approval.status, 'approved');

    // Replay same resolveNonce on a brand new approval fails
    const aprSecond = queue.request({
      actionType: 'git.push',
      riskLevel: 'high',
      title: 'Push another',
      payload: { branch: 'feat/b' }
    });
    const replayNewTarget = await requestJson(baseUrl, `/api/v1/approvals/${aprSecond.approvalId}/resolve`, {
      method: 'POST',
      headers: cfHeadersFreshIp,
      body: { decision: 'approved', resolveNonce: preCrit.json.resolveNonce, pin: '246810' }
    });
    assert.equal(replayNewTarget.status, 403);
    assert.equal(replayNewTarget.json.error, 'INVALID_OR_REPLAYED_NONCE');

    // 8. First-Ack Wins: desktop resolves aprSecond first -> mobile preflight & resolve see APPROVAL_ALREADY_RESOLVED
    const preSecond = await requestJson(baseUrl, `/api/v1/approvals/${aprSecond.approvalId}?decision=rejected`, {
      headers: authHeadersA
    });
    assert.equal(preSecond.json.canResolve, true);
    queue.resolve(aprSecond.approvalId, { decision: 'approved', actor: 'desktop', channel: 'desktop' });

    const preAfter = await requestJson(baseUrl, `/api/v1/approvals/${aprSecond.approvalId}?decision=rejected`, {
      headers: authHeadersA
    });
    assert.equal(preAfter.json.canResolve, false);
    assert.equal(preAfter.json.approval.resolution.channel, 'desktop');

    const postAfter = await requestJson(baseUrl, `/api/v1/approvals/${aprSecond.approvalId}/resolve`, {
      method: 'POST',
      headers: authHeadersA,
      body: { decision: 'rejected', resolveNonce: preSecond.json.resolveNonce, reason: 'too late' }
    });
    assert.equal(postAfter.status, 409);
    assert.equal(postAfter.json.error, 'APPROVAL_ALREADY_RESOLVED');
  } finally {
    await server.stop();
    queue.dispose();
  }
});

test('node.js activate() subscribes to ApprovalQueue bus events, emits SSE, and cleans up on deactivate()', async () => {
  const harness = createMockHostHarness({
    pluginSettings: {
      'agy-daddy.remote': {
        permissionLevel: 'L2',
        allowRemoteWrite: true,
        loopback: true
      }
    },
    onRpc(method) {
      if (method === 'GetAllCascadeTrajectories') return { trajectorySummaries: {} };
      return {};
    }
  });

  try {
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });
    const remoteSvc = harness.bus.getServiceProxy('remote');
    const st0 = await remoteSvc.getStatus();
    const { ticket } = await remoteSvc.issuePairingTicket();
    const ex = await requestJson(st0.url, '/api/v1/auth/exchange', {
      method: 'POST',
      body: { token: ticket }
    });
    assert.equal(ex.status, 200);
    const token = ex.json.sessionToken;

    // Connect SSE stream and verify approval.requested & approval.resolved are broadcast
    const receivedEvents = [];
    const ctrl = new AbortController();
    const ssePromise = (async () => {
      const res = await fetch(`${st0.url}/api/v1/stream?t=${encodeURIComponent(token)}`, {
        signal: ctrl.signal
      });
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        if (buf.includes('event: approval.requested') && buf.includes('event: approval.resolved')) {
          receivedEvents.push(buf);
          ctrl.abort();
          break;
        }
      }
    })().catch(() => {});

    await new Promise((r) => setTimeout(r, 80));

    const fakeApproval = {
      approvalId: 'apr_sse_1',
      actionType: 'git.push',
      riskLevel: 'high',
      title: 'SSE test push',
      payload: { branch: 'main', force: true },
      status: 'pending',
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 60_000).toISOString()
    };
    harness.bus.emitEvent('agy-daddy.host', 'host:approval-requested@1', fakeApproval);
    harness.bus.emitEvent('agy-daddy.host', 'host:approval-resolved@1', {
      ...fakeApproval,
      status: 'approved',
      resolution: { decision: 'approved', actor: 'desktop', channel: 'desktop' }
    });

    await Promise.race([ssePromise, new Promise((r) => setTimeout(r, 1500))]);
    ctrl.abort();
    assert.ok(receivedEvents.length > 0, 'Expected SSE stream to receive approval.requested and approval.resolved');
    await harness.unloadPlugin('agy-daddy.remote');
    harness.assertCleanDispose('agy-daddy.remote');
  } finally {
    await harness.cleanup();
  }
});
