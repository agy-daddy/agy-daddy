'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { createHarnessAdapter, normalizeSessionSummary } = require('../src/harness-adapter');
const { createWorkspaceService } = require('../src/workspace-service');
const { WebServer } = require('../src/web-server');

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

test('normalizeSessionSummary preserves forkedFrom from trajectory.parentReferences', () => {
  const summary = normalizeSessionSummary('cid-child', {
    title: 'Child session',
    stepCount: 4,
    trajectory: {
      parentReferences: [
        { conversationId: 'cid-parent-1234', stepIndex: 3, stepType: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' }
      ]
    }
  });
  assert.deepEqual(summary.forkedFrom, {
    conversationId: 'cid-parent-1234',
    stepIndex: 3,
    stepType: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE'
  });
});

test('harnessAdapter.forkSession auto-resolves non-user step, rejects user/empty steps, and calls ForkConversation', async () => {
  const rpcCalls = [];
  const adapter = createHarnessAdapter({
    rpc: {
      capabilities: { nativeForkRpc: true, nativeWorktreeRpc: true, nativeSideChatRpc: false },
      async call(method, body) {
        rpcCalls.push({ method, body });
        if (method === 'GetCascadeTrajectory') {
          if (body.cascadeId === 'cid-empty') {
            return { trajectory: { steps: [] } };
          }
          if (body.cascadeId === 'cid-user-only') {
            return {
              trajectory: {
                steps: [{ type: 'CORTEX_STEP_TYPE_USER_INPUT', userInput: { userResponse: 'hi' } }]
              }
            };
          }
          return {
            trajectory: {
              steps: [
                { type: 'CORTEX_STEP_TYPE_USER_INPUT', userInput: { userResponse: 'hi' } },
                { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', plannerResponse: { response: 'ok' } },
                { type: 'CORTEX_STEP_TYPE_USER_INPUT', userInput: { userResponse: 'next' } }
              ]
            }
          };
        }
        if (method === 'ForkConversation') {
          return { cascadeId: 'cid-forked-999' };
        }
        return {};
      }
    }
  });

  // 0-step session -> 400 FORK_NO_VALID_STEP
  await assert.rejects(
    () => adapter.forkSession('cid-empty', { target: 'FORK_TARGET_CURRENT_WORKSPACE' }),
    (err) => err.statusCode === 400 && err.code === 'FORK_NO_VALID_STEP'
  );

  // User-input-only session -> 400 FORK_NO_VALID_STEP
  await assert.rejects(
    () => adapter.forkSession('cid-user-only', { target: 'FORK_TARGET_CURRENT_WORKSPACE' }),
    (err) => err.statusCode === 400 && err.code === 'FORK_NO_VALID_STEP'
  );

  // Explicit user step index -> 400 FORK_USER_STEP_FORBIDDEN
  await assert.rejects(
    () => adapter.forkSession('cid-ok', { target: 'FORK_TARGET_CURRENT_WORKSPACE', forkAtStepIndex: 2 }),
    (err) => err.statusCode === 400 && err.code === 'FORK_USER_STEP_FORBIDDEN'
  );

  // Explicit step index on 0-step session -> fail-closed 400 FORK_NO_VALID_STEP (never calls ForkConversation)
  await assert.rejects(
    () => adapter.forkSession('cid-empty', { target: 'FORK_TARGET_CURRENT_WORKSPACE', forkAtStepIndex: 0 }),
    (err) => err.statusCode === 400 && err.code === 'FORK_NO_VALID_STEP'
  );

  // Out-of-bounds explicit step index -> 400 FORK_INVALID_STEP_INDEX
  await assert.rejects(
    () => adapter.forkSession('cid-ok', { target: 'FORK_TARGET_CURRENT_WORKSPACE', forkAtStepIndex: 99 }),
    (err) => err.statusCode === 400 && err.code === 'FORK_INVALID_STEP_INDEX'
  );

  // Auto-resolve selects step 1 (latest non-user step)
  const res = await adapter.forkSession('cid-ok', { target: 'FORK_TARGET_NEW_WORKTREE' });
  assert.equal(res.ok, true);
  assert.equal(res.cascadeId, 'cid-forked-999');
  assert.equal(res.forkAtStepIndex, 1);
  const forkCall = rpcCalls.find((c) => c.method === 'ForkConversation');
  assert.deepEqual(forkCall.body, {
    sourceCascadeId: 'cid-ok',
    target: 'FORK_TARGET_NEW_WORKTREE',
    forkAtStepIndex: 1
  });
});

test('harnessAdapter.forkSession fails closed when GetCascadeTrajectory throws even with explicit forkAtStepIndex', async () => {
  let forkCalled = false;
  const adapter = createHarnessAdapter({
    rpc: {
      capabilities: { nativeForkRpc: true, nativeWorktreeRpc: true, nativeSideChatRpc: false },
      async call(method) {
        if (method === 'GetCascadeTrajectory') {
          throw new Error('RPC_TIMEOUT');
        }
        if (method === 'ForkConversation') {
          forkCalled = true;
          return { cascadeId: 'should-not-happen' };
        }
        return {};
      }
    }
  });

  await assert.rejects(
    () => adapter.forkSession('cid-fail', { target: 'FORK_TARGET_CURRENT_WORKSPACE', forkAtStepIndex: 1 }),
    (err) => err.statusCode === 503 && err.code === 'FORK_STEPS_UNAVAILABLE'
  );
  assert.equal(forkCalled, false);
});

test('WebServer POST /api/v1/sessions/:id/fork enforces L1 + Cloudflare X-Agy-Confirm and Move to Project syncs UpdateConversationAnnotations', async (t) => {
  const rpcCalls = [];
  let permLevel = 'L0';
  const harnessAdapter = createHarnessAdapter({
    rpc: {
      capabilities: { nativeForkRpc: true, nativeWorktreeRpc: true, nativeSideChatRpc: false },
      async call(method, body) {
        rpcCalls.push({ method, body });
        if (method === 'GetCascadeTrajectory') {
          return {
            trajectory: {
              steps: [
                { type: 'CORTEX_STEP_TYPE_USER_INPUT', userInput: { userResponse: 'hi' } },
                { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', plannerResponse: { response: 'done' } }
              ]
            }
          };
        }
        if (method === 'ForkConversation') return { cascadeId: 'cid-new-fork' };
        return {};
      }
    }
  });

  const server = new WebServer({
    host: '127.0.0.1',
    port: 0,
    pairingToken: 'pair-tok-test',
    getChannels: () => ({ loopback: true, cloudflare: true }),
    getPermissionLevel: () => permLevel,
    harnessAdapter,
    workspaceMetaStore: {
      assignSessionProject: (id, projectId) => ({ ok: true, cascadeId: id, projectId, revision: 2 })
    }
  });
  await server.start();
  t.after(async () => {
    await server.stop();
  });

  const baseUrl = `http://127.0.0.1:${server.port}`;
  const cfHeaders = {
    Authorization: 'Bearer pair-tok-test',
    'CF-Connecting-IP': '1.2.3.4'
  };

  // L0 blocked
  const l0Res = await httpRequest(`${baseUrl}/api/v1/sessions/cid-1/fork`, {
    method: 'POST',
    headers: cfHeaders,
    body: { target: 'FORK_TARGET_CURRENT_WORKSPACE' }
  });
  assert.equal(l0Res.status, 403);
  assert.equal(l0Res.json.error, 'PERMISSION_DENIED');

  // L1 via Cloudflare requires confirm token
  permLevel = 'L1';
  const noConfirm = await httpRequest(`${baseUrl}/api/v1/sessions/cid-1/fork`, {
    method: 'POST',
    headers: cfHeaders,
    body: { target: 'FORK_TARGET_CURRENT_WORKSPACE' }
  });
  assert.equal(noConfirm.status, 403);
  assert.equal(noConfirm.json.error, 'CONFIRMATION_REQUIRED');
  assert.ok(noConfirm.json.confirmToken);

  // With confirm token -> 200
  const okFork = await httpRequest(`${baseUrl}/api/v1/sessions/cid-1/fork`, {
    method: 'POST',
    headers: { ...cfHeaders, 'X-Agy-Confirm': noConfirm.json.confirmToken },
    body: { target: 'FORK_TARGET_CURRENT_WORKSPACE' }
  });
  assert.equal(okFork.status, 200);
  assert.equal(okFork.json.ok, true);
  assert.equal(okFork.json.cascadeId, 'cid-new-fork');
  assert.equal(okFork.json.forkAtStepIndex, 1);

  // Loopback Move to Project calls UpdateConversationAnnotations
  const moveRes = await httpRequest(`${baseUrl}/api/v1/sessions/cid-1/project`, {
    method: 'PUT',
    headers: { Authorization: 'Bearer pair-tok-test' },
    body: { projectId: 'proj-alpha' }
  });
  assert.equal(moveRes.status, 200);
  assert.equal(moveRes.json.nativeSynced, true);
  const annCall = rpcCalls.find((c) => c.method === 'UpdateConversationAnnotations');
  assert.deepEqual(annCall.body, {
    cascadeId: 'cid-1',
    annotations: { projectId: 'proj-alpha' }
  });

  // Moving session out of project uses Stage 0 contract 'outside-of-project'
  const unassignRes = await httpRequest(`${baseUrl}/api/v1/sessions/cid-1/project`, {
    method: 'PUT',
    headers: { Authorization: 'Bearer pair-tok-test' },
    body: { projectId: null }
  });
  assert.equal(unassignRes.status, 200);
  assert.equal(unassignRes.json.nativeSynced, true);
  const unassignCall = rpcCalls.filter((c) => c.method === 'UpdateConversationAnnotations').at(-1);
  assert.deepEqual(unassignCall.body, {
    cascadeId: 'cid-1',
    annotations: { projectId: 'outside-of-project' }
  });
});

test('workspace-service gitWorktree remove delegates to hostGit.removeWorktree when provided', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agyd-web-wt-'));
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
    const ws = createWorkspaceService({
      allowedRoots: [tmpDir],
      hostGit: {
        async removeWorktree(params) {
          calls.push(params);
          return { worktreePath: params.worktreePath, recoveryPointId: 'rp-123' };
        }
      }
    });

    const res = await ws.gitWorktree({ root: repoDir, action: 'remove', path: wtDir });
    assert.equal(res.ok, true);
    assert.equal(res.recoveryPointId, 'rp-123');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].repoPath, resolveRealPath(repoDir));
    assert.equal(calls[0].worktreePath, resolveRealPath(wtDir));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('side-chat-service documents Stage 0 boundary and nativeSideChatRpc=false', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'side-chat-service.js'), 'utf8');
  assert.match(src, /Stage 0 \(AGYD-163\)/);
  assert.match(src, /nativeSideChatRpc/);
});
