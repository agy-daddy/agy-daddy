'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { EventEmitter } = require('node:events');

const { createWebServer, requiredPermissionFor } = require('../src/web-server');
const { ApprovalQueue } = require('../../agy-daddy-host/src/core/approval-queue');

function requestJson(baseUrl, method, urlPath, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlPath, baseUrl);
    const data = body !== undefined ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: u.hostname,
        port: u.port,
        path: u.pathname + u.search,
        method,
        headers: {
          ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}),
          ...headers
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
    if (data) req.write(data);
    req.end();
  });
}

test('requiredPermissionFor requires L2 for POST /api/v1/approvals/:id/resolve and L0 for GET', () => {
  assert.equal(requiredPermissionFor('GET', '/api/v1/approvals'), 'L0');
  assert.equal(requiredPermissionFor('GET', '/api/v1/worktree-sessions'), 'L0');
  assert.equal(requiredPermissionFor('POST', '/api/v1/approvals/apr_123/resolve'), 'L2');
});

test('approvals API: list, resolve (channel=web), First-Ack Wins 409, and L0/L1/L2 permissions', async (t) => {
  const queue = new ApprovalQueue({ defaultTtlMs: 60_000 });
  t.after(() => queue.dispose());

  const req1 = queue.request({
    actionType: 'git.push',
    riskLevel: 'critical',
    title: 'Push to main',
    summary: 'git push origin main --force',
    worktreePath: '/tmp/repo-main',
    sessionId: 'sess-1',
    payload: { remote: 'origin', branch: 'main', force: true }
  }, { requesterPluginId: 'agy-daddy.git' });

  const req2 = queue.request({
    actionType: 'git.merge',
    riskLevel: 'high',
    title: 'Merge feat into dev',
    worktreePath: '/tmp/repo-wt',
    sessionId: 'sess-2',
    payload: { sourceBranch: 'feat/a', targetBranch: 'dev' }
  }, { requesterPluginId: 'agy-daddy.git' });

  let simulatedChannel = 'loopback';
  let simulatedPermission = 'L0';
  const server = createWebServer({
    host: '127.0.0.1',
    port: 0,
    pairingToken: 'test-token-123456',
    channels: { loopback: true, lan: true },
    permissionLevel: 'L0',
    getPermissionLevel: () => simulatedPermission,
    resolveChannel: () => simulatedChannel,
    approvalsClient: {
      list: (filters) => queue.list(filters),
      get: (id) => queue.get(id),
      resolve: (id, input) => queue.resolve(id, input)
    },
    worktreeSessionsClient: {
      list: () => ({
        exposure: { enabled: true, mode: 'all', includePaths: [], excludePaths: [] },
        items: [
          {
            id: 'wt:1',
            worktreePath: '/tmp/repo-main',
            branch: 'main',
            status: 'needs_approval',
            sessionCount: 1,
            pendingApprovalIds: [req1.approvalId]
          }
        ],
        count: 1,
        updatedAt: new Date().toISOString()
      })
    }
  });

  const started = await server.start();
  t.after(() => server.stop());
  const baseUrl = `http://127.0.0.1:${started.port}`;

  const authHeaders = { Authorization: 'Bearer test-token-123456' };

  // 1. GET /api/v1/approvals on loopback
  const listRes = await requestJson(baseUrl, 'GET', '/api/v1/approvals', undefined, authHeaders);
  assert.equal(listRes.status, 200);
  assert.equal(listRes.json.ok, true);
  assert.equal(listRes.json.pendingCount, 2);
  assert.equal(listRes.json.items.length, 2);

  // 2. GET /api/v1/worktree-sessions
  const wtRes = await requestJson(baseUrl, 'GET', '/api/v1/worktree-sessions', undefined, authHeaders);
  assert.equal(wtRes.status, 200);
  assert.equal(wtRes.json.ok, true);
  assert.equal(wtRes.json.items.length, 1);
  assert.equal(wtRes.json.items[0].status, 'needs_approval');

  // 3. Invalid decision -> 400
  const badRes = await requestJson(baseUrl, 'POST', `/api/v1/approvals/${req1.approvalId}/resolve`, {
    decision: 'maybe'
  }, authHeaders);
  assert.equal(badRes.status, 400);
  assert.equal(badRes.json.error, 'INVALID_APPROVAL_DECISION');

  // 4. Loopback resolves req1 -> 200 with channel=web
  const okRes = await requestJson(baseUrl, 'POST', `/api/v1/approvals/${req1.approvalId}/resolve`, {
    decision: 'approved',
    actor: 'hubert'
  }, authHeaders);
  assert.equal(okRes.status, 200);
  assert.equal(okRes.json.ok, true);
  assert.equal(okRes.json.alreadyResolved, false);
  assert.equal(okRes.json.record.status, 'approved');
  assert.equal(okRes.json.record.resolution.channel, 'web');
  assert.equal(okRes.json.record.resolution.actor, 'hubert');

  // 5. First-Ack Wins: another client (desktop) resolves req2, then web tries -> 409 with latest record
  queue.resolve(req2.approvalId, { decision: 'rejected', channel: 'desktop', actor: 'desktop-user', reason: 'Not ready' });
  const raceRes = await requestJson(baseUrl, 'POST', `/api/v1/approvals/${req2.approvalId}/resolve`, {
    decision: 'approved'
  }, authHeaders);
  assert.equal(raceRes.status, 409);
  assert.equal(raceRes.json.ok, false);
  assert.equal(raceRes.json.error, 'APPROVAL_ALREADY_RESOLVED');
  assert.equal(raceRes.json.alreadyResolved, true);
  assert.equal(raceRes.json.record.status, 'rejected');
  assert.equal(raceRes.json.record.resolution.channel, 'desktop');
  assert.equal(raceRes.json.record.resolution.reason, 'Not ready');

  // 6. Remote channel L0 & L1 -> 403, L2 -> passes auth (404 for unknown id)
  simulatedChannel = 'lan';
  for (const level of ['L0', 'L1']) {
    simulatedPermission = level;
    const denied = await requestJson(
      baseUrl,
      'POST',
      `/api/v1/approvals/${req1.approvalId}/resolve`,
      { decision: 'approved' },
      authHeaders
    );
    assert.equal(denied.status, 403, `Expected 403 for ${level} on lan`);
    assert.equal(denied.json.error, 'PERMISSION_DENIED');
    assert.equal(denied.json.required, 'L2');
  }

  simulatedPermission = 'L2';
  const allowedMissing = await requestJson(
    baseUrl,
    'POST',
    '/api/v1/approvals/apr_nonexistent/resolve',
    { decision: 'approved' },
    authHeaders
  );
  assert.equal(allowedMissing.status, 404);
  assert.equal(allowedMissing.json.error, 'APPROVAL_NOT_FOUND');
});

test('SSE stream forwards host:approval-requested@1, host:approval-resolved@1, state:host.approvals@1, and state:host.worktree-sessions@1', async (t) => {
  const emitter = new EventEmitter();
  const server = createWebServer({
    host: '127.0.0.1',
    port: 0,
    pairingToken: 'sse-token-123456'
  });
  const started = await server.start();
  t.after(() => server.stop());

  const onAny = (ev) => {
    if (ev.kind === 'state') {
      server.broadcast('state.patch', { key: ev.topicOrKey, value: ev.payload });
    } else {
      server.broadcast('host.event', { topic: ev.topicOrKey, payload: ev.payload });
    }
  };
  emitter.on('any', onAny);
  t.after(() => emitter.off('any', onAny));

  const received = [];
  await new Promise((resolve, reject) => {
    const req = http.get(`http://127.0.0.1:${started.port}/api/v1/stream`, {
      headers: { Authorization: 'Bearer sse-token-123456' }
    }, (res) => {
      assert.equal(res.statusCode, 200);
      res.setEncoding('utf8');
      let buf = '';
      res.on('data', (chunk) => {
        buf += chunk;
        const frames = buf.split('\n\n');
        buf = frames.pop() || '';
        for (const frame of frames) {
          if (frame.includes('event: ')) {
            received.push(frame);
          }
        }
        if (received.length >= 4) {
          req.destroy();
          resolve();
        }
      });

      setTimeout(() => {
        emitter.emit('any', {
          kind: 'event',
          topicOrKey: 'host:approval-requested@1',
          payload: { approvalId: 'apr_1', status: 'pending' }
        });
        emitter.emit('any', {
          kind: 'event',
          topicOrKey: 'host:approval-resolved@1',
          payload: { approvalId: 'apr_1', status: 'approved' }
        });
        emitter.emit('any', {
          kind: 'state',
          topicOrKey: 'state:host.approvals@1',
          payload: { pending: [], pendingCount: 0 }
        });
        emitter.emit('any', {
          kind: 'state',
          topicOrKey: 'state:host.worktree-sessions@1',
          payload: { items: [{ id: 'wt:1', status: 'needs_approval' }], count: 1 }
        });
      }, 30);
    });
    req.on('error', (err) => {
      if (received.length >= 4) resolve();
      else reject(err);
    });
  });

  const joined = received.join('\n');
  assert.match(joined, /host:approval-requested@1/);
  assert.match(joined, /host:approval-resolved@1/);
  assert.match(joined, /state:host\.approvals@1/);
  assert.match(joined, /state:host\.worktree-sessions@1/);
});
