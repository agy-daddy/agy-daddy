'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { createMobileWorkspaceService } = require('../src/mobile-workspace');
const { MobileRemoteServer } = require('../src/pwa-server');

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
