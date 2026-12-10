'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { createMobileWorkspaceService } = require('../src/mobile-workspace');
const { MobileRemoteServer } = require('../src/pwa-server');
const { normalizeSummary } = require('../src/node');

const PLUGIN_ROOT = path.resolve(__dirname, '..');
const HOST_ROOT = process.env.AGY_DADDY_HOST_DIR
  ? path.resolve(process.env.AGY_DADDY_HOST_DIR)
  : path.resolve(PLUGIN_ROOT, '..', 'agy-daddy-host');
const { createMockHostHarness } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));

function resolveRealPath(targetPath) {
  if (typeof fs.realpathSync.native === 'function') {
    try {
      return fs.realpathSync.native(targetPath);
    } catch {
      return fs.realpathSync(targetPath);
    }
  }
  return fs.realpathSync(targetPath);
}

function httpRequest(urlStr, opts = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const bodyStr = opts.body !== undefined ? JSON.stringify(opts.body) : null;
    const req = http.request(
      {
        hostname: u.hostname,
        port: u.port,
        path: u.pathname + u.search,
        method: opts.method || 'GET',
        headers: {
          ...(bodyStr ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(bodyStr) } : {}),
          ...(opts.headers || {})
        }
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {}
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      }
    );
    req.on('error', reject);
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

test('mobile-workspace.js removes duplicate parseWorktreePorcelain and delegates remove to hostGit', async () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'mobile-workspace.js'), 'utf8');
  assert.equal(src.includes('function parseWorktreePorcelain'), false);
  assert.equal(src.includes('workspaceOrg.parseWorktreePorcelain'), true);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agyd-rem-wt-'));
  try {
    const repoDir = path.join(tmpDir, 'repo');
    const wtDir = path.join(tmpDir, 'repo-wt');
    fs.mkdirSync(repoDir, { recursive: true });
    fs.mkdirSync(wtDir, { recursive: true });
    const cp = require('node:child_process');
    cp.execFileSync('git', ['init'], { cwd: repoDir });
    cp.execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir });
    cp.execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repoDir });
    fs.writeFileSync(path.join(repoDir, 'README.md'), 'hi\n');
    cp.execFileSync('git', ['add', '.'], { cwd: repoDir });
    cp.execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir });

    const calls = [];
    const mw = createMobileWorkspaceService({
      allowedRoots: [tmpDir],
      hostGit: {
        async removeWorktree(params) {
          calls.push(params);
          return { worktreePath: params.worktreePath, recoveryPointId: 'rp-rem-1' };
        }
      }
    });

    const res = await mw.gitWorktree({ root: repoDir, action: 'remove', path: wtDir });
    assert.equal(res.ok, true);
    assert.equal(res.recoveryPointId, 'rp-rem-1');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].repoPath, resolveRealPath(repoDir));
    assert.equal(calls[0].worktreePath, resolveRealPath(wtDir));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('PwaServer POST /api/v1/sessions/:id/fork enforces L1 + Cloudflare confirm', async (t) => {
  let permLevel = 'L0';
  const forkCalls = [];
  const server = new MobileRemoteServer({
    host: '127.0.0.1',
    port: 0,
    staticDir: path.join(__dirname, '..', 'dist', 'web'),
    pairingToken: 'rem-pair-tok',
    getChannels: () => ({ loopback: true, cloudflare: true }),
    isWriteEnabled: () => true,
    permissionLevel: () => permLevel,
    getPermissionLevel: () => permLevel,
    v1Handlers: {
      async forkSession(id, body) {
        forkCalls.push({ id, body });
        return {
          ok: true,
          sourceCascadeId: id,
          cascadeId: 'cid-rem-forked',
          target: body.target || 'FORK_TARGET_CURRENT_WORKSPACE',
          forkAtStepIndex: 2
        };
      }
    }
  });
  await server.start();
  t.after(async () => {
    await server.stop();
  });

  const baseUrl = `http://127.0.0.1:${server.port}`;
  const { ticket } = server.issuePairingTicket();
  const exRes = await httpRequest(`${baseUrl}/api/v1/auth/exchange`, {
    method: 'POST',
    body: { token: ticket, deviceName: 'TestDevice' }
  });
  assert.equal(exRes.status, 200);
  const sessionToken = exRes.json.sessionToken;
  const cfHeaders = {
    Authorization: `Bearer ${sessionToken}`,
    'CF-Connecting-IP': '1.2.3.4'
  };

  const l0Res = await httpRequest(`${baseUrl}/api/v1/sessions/cid-r1/fork`, {
    method: 'POST',
    headers: cfHeaders,
    body: { target: 'FORK_TARGET_NEW_WORKTREE' }
  });
  assert.equal(l0Res.status, 403);
  assert.equal(l0Res.json.error, 'PERMISSION_DENIED');

  permLevel = 'L1';
  const noConfirm = await httpRequest(`${baseUrl}/api/v1/sessions/cid-r1/fork`, {
    method: 'POST',
    headers: cfHeaders,
    body: { target: 'FORK_TARGET_NEW_WORKTREE' }
  });
  assert.equal(noConfirm.status, 403);
  assert.equal(noConfirm.json.error, 'CONFIRMATION_REQUIRED');
  assert.ok(noConfirm.json.confirmId);

  const pending = server.pendingConfirmations.get(noConfirm.json.confirmId);
  assert.ok(pending?.code);

  const okRes = await httpRequest(`${baseUrl}/api/v1/sessions/cid-r1/fork`, {
    method: 'POST',
    headers: {
      ...cfHeaders,
      'X-Agy-Confirm': pending.code,
      'X-Agy-Confirm-Id': noConfirm.json.confirmId
    },
    body: { target: 'FORK_TARGET_NEW_WORKTREE' }
  });
  assert.equal(okRes.status, 200, okRes.text);
  assert.equal(okRes.json.cascadeId, 'cid-rem-forked');
  assert.equal(forkCalls.length, 1);
  assert.equal(forkCalls[0].body.target, 'FORK_TARGET_NEW_WORKTREE');
});

test('normalizeSummary extracts forkedFrom from entry, entry.metadata, and parentReferences', () => {
  const fromDirect = normalizeSummary('cid-direct', {
    title: 'Direct',
    forkedFrom: { conversationId: 'cid-p1', stepIndex: 2, stepType: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' }
  });
  assert.deepEqual(fromDirect.forkedFrom, {
    conversationId: 'cid-p1',
    stepIndex: 2,
    stepType: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE'
  });

  const fromMeta = normalizeSummary('cid-meta', {
    title: 'From Metadata',
    metadata: {
      forkedFrom: { conversationId: 'cid-p2', stepIndex: 5, stepType: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' }
    }
  });
  assert.deepEqual(fromMeta.forkedFrom, {
    conversationId: 'cid-p2',
    stepIndex: 5,
    stepType: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE'
  });

  const fromTrajRefs = normalizeSummary('cid-traj', {
    title: 'From Trajectory',
    trajectory: {
      parentReferences: [{ conversationId: 'cid-p3', stepIndex: 3, stepType: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' }]
    }
  });
  assert.deepEqual(fromTrajRefs.forkedFrom, {
    conversationId: 'cid-p3',
    stepIndex: 3,
    stepType: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE'
  });

  const fromMetaRefs = normalizeSummary('cid-meta-refs', {
    title: 'From Meta ParentRefs',
    metadata: {
      parentReferences: [{ conversationId: 'cid-p4', stepIndex: 4, stepType: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' }]
    }
  });
  assert.deepEqual(fromMetaRefs.forkedFrom, {
    conversationId: 'cid-p4',
    stepIndex: 4,
    stepType: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE'
  });

  const withoutFork = normalizeSummary('cid-none', { title: 'Plain' });
  assert.equal(withoutFork.forkedFrom, undefined);
});

test('remote plugin forkSession fails closed on trajectory error/empty/user-step and unassign syncs outside-of-project', async (t) => {
  const rpcCalls = [];
  const harness = createMockHostHarness({
    onRpc(method, params) {
      rpcCalls.push({ method, params });
      if (method === 'GetCascadeTrajectory') {
        if (params.cascadeId === 'cid-err') {
          throw new Error('RPC_TIMEOUT');
        }
        if (params.cascadeId === 'cid-empty') {
          return { trajectory: { steps: [] } };
        }
        return {
          trajectory: {
            steps: [
              { type: 'CORTEX_STEP_TYPE_USER_INPUT', userInput: { userResponse: 'hi' } },
              { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', plannerResponse: { response: 'ok' } }
            ]
          }
        };
      }
      if (method === 'ForkConversation') {
        return { cascadeId: 'cid-rem-fork-ok' };
      }
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            'cid-ok': { summary: 'Remote Session', status: 'CASCADE_RUN_STATUS_IDLE' }
          }
        };
      }
      if (method === 'GetUserStatus') {
        return { userStatus: { cascadeModelConfigData: { clientModelConfigs: [] } } };
      }
      if (method === 'GetAvailableModels') {
        return { response: { models: {} } };
      }
      return { ok: true };
    }
  });

  const { port: bridgePort } = await harness.bridge.start(0);
  harness.rendererHost.configure({ bridgePort, hostToken: harness.bridge.hostToken });
  await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });
  t.after(() => harness.cleanup());

  await harness.updatePluginSettings('agy-daddy.remote', {
    permissionLevel: 'L1',
    loopback: true
  });

  const remoteSvc = harness.bus.getServiceProxy('remote');
  const st = await remoteSvc.getStatus();
  const base = st.url;
  const { ticket } = await remoteSvc.issuePairingTicket();
  const ex = await httpRequest(`${base}/api/v1/auth/exchange`, {
    method: 'POST',
    body: { token: ticket, deviceName: 'ForkTest' }
  });
  assert.equal(ex.status, 200);
  const auth = { Authorization: `Bearer ${ex.json.sessionToken}` };

  // Fail-closed: GetCascadeTrajectory throws -> 503 FORK_STEPS_UNAVAILABLE even with explicit forkAtStepIndex
  const errRes = await httpRequest(`${base}/api/v1/sessions/cid-err/fork`, {
    method: 'POST',
    headers: auth,
    body: { target: 'FORK_TARGET_CURRENT_WORKSPACE', forkAtStepIndex: 1 }
  });
  assert.equal(errRes.status, 503, errRes.text);
  assert.equal(errRes.json.error, 'FORK_STEPS_UNAVAILABLE');

  // Fail-closed: 0-step session -> 400 FORK_NO_VALID_STEP even with explicit forkAtStepIndex
  const emptyRes = await httpRequest(`${base}/api/v1/sessions/cid-empty/fork`, {
    method: 'POST',
    headers: auth,
    body: { target: 'FORK_TARGET_CURRENT_WORKSPACE', forkAtStepIndex: 0 }
  });
  assert.equal(emptyRes.status, 400, emptyRes.text);
  assert.equal(emptyRes.json.error, 'FORK_NO_VALID_STEP');

  // Explicit user step -> 400 FORK_USER_STEP_FORBIDDEN
  const userStepRes = await httpRequest(`${base}/api/v1/sessions/cid-ok/fork`, {
    method: 'POST',
    headers: auth,
    body: { target: 'FORK_TARGET_CURRENT_WORKSPACE', forkAtStepIndex: 0 }
  });
  assert.equal(userStepRes.status, 400, userStepRes.text);
  assert.equal(userStepRes.json.error, 'FORK_USER_STEP_FORBIDDEN');
  assert.equal(rpcCalls.filter((c) => c.method === 'ForkConversation').length, 0);

  // Valid auto-resolved fork -> 200
  const okFork = await httpRequest(`${base}/api/v1/sessions/cid-ok/fork`, {
    method: 'POST',
    headers: auth,
    body: { target: 'FORK_TARGET_NEW_WORKTREE' }
  });
  assert.equal(okFork.status, 200, okFork.text);
  assert.equal(okFork.json.cascadeId, 'cid-rem-fork-ok');
  assert.equal(okFork.json.forkAtStepIndex, 1);

  // Unassign session project -> UpdateConversationAnnotations({ annotations: { projectId: 'outside-of-project' } })
  const unassignRes = await httpRequest(`${base}/api/v1/sessions/cid-ok/project`, {
    method: 'PUT',
    headers: auth,
    body: { projectId: null }
  });
  assert.equal(unassignRes.status, 200, unassignRes.text);
  assert.equal(unassignRes.json.nativeSynced, true);
  const annCall = rpcCalls.filter((c) => c.method === 'UpdateConversationAnnotations').at(-1);
  assert.deepEqual(annCall.params, {
    cascadeId: 'cid-ok',
    annotations: { projectId: 'outside-of-project' }
  });
});
