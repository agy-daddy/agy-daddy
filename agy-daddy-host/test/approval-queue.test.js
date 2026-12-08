'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  STATIC_PERMISSIONS,
  HIGH_RISK_PERMISSIONS,
  validateManifest,
  evaluateTrustPolicy
} = require('../sdk');
const { getCapabilityPolicy, assertWorkerIpcAllowed } = require('../src/contracts/capability-policy');
const { ApprovalQueue, APPROVAL_BUS_TOPICS } = require('../src/core/approval-queue');
const { FourRealmBus } = require('../src/core/bus');
const { CapabilityAuditLogger } = require('../src/core/audit-log');
const { createRedactor } = require('../src/core/redactor');
const { AgyDaddyDaemon } = require('../src/core/daemon');
const { CdpInjector } = require('../src/core/injector');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writePlugin(dir, manifest, nodeSource) {
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'agy-plugin.json'), JSON.stringify(manifest, null, 2));
  fs.writeFileSync(path.join(dir, 'src', 'node.js'), nodeSource);
}

test('Capability policy & manifest validator: approvals:* 权限纳入静态表、高危表与 IPC 门禁', () => {
  for (const perm of ['approvals:request', 'approvals:respond']) {
    assert.ok(STATIC_PERMISSIONS.includes(perm), `${perm} in STATIC_PERMISSIONS`);
    const policy = getCapabilityPolicy(perm);
    assert.ok(policy, `${perm} policy exists`);
    assert.equal(policy.enforcement, 'host-api-enforced');
  }
  assert.ok(HIGH_RISK_PERMISSIONS.includes('approvals:respond'));

  assert.throws(
    () => assertWorkerIpcAllowed('approvals:resolve', 'T1', ['approvals:request']),
    /PERMISSION_DENIED/
  );
  assert.throws(
    () => assertWorkerIpcAllowed('approvals:request', 'T2', ['dom:read']),
    /PERMISSION_DENIED/
  );
  assert.equal(assertWorkerIpcAllowed('approvals:resolve', 'T1', ['approvals:respond']).requiredPermission, 'approvals:respond');
  assert.equal(assertWorkerIpcAllowed('approvals:request', 'T1', ['approvals:request']).requiredPermission, 'approvals:request');

  const manifest = {
    schemaVersion: 1,
    id: 'community.approval-tester',
    publisher: 'community',
    version: '1.0.0',
    displayName: 'Approval Tester',
    engines: { agyDaddy: '^1.0.0' },
    main: 'src/node.js',
    permissions: ['approvals:request', 'approvals:respond']
  };
  assert.equal(validateManifest(manifest).ok, true);
  const trust = evaluateTrustPolicy(manifest, 'T1', ['approvals:request']);
  assert.ok(trust.granted.includes('approvals:request'));
  assert.deepEqual(trust.denied, ['approvals:respond']);
});

test('ApprovalQueue: 申请、查询、列表、批准/拒绝、取消、fail-closed 超时过期与 dispose 清理', async () => {
  const tmpDir = makeTempDir('agy-approval-unit-');
  const bus = new FourRealmBus();
  const auditLogger = new CapabilityAuditLogger({ stateDir: tmpDir });
  const dispatchedNotifications = [];
  const notificationManager = {
    async dispatchEvent(evt) {
      dispatchedNotifications.push(evt);
      return { ok: true, dispatched: 1, results: [] };
    }
  };

  const queue = new ApprovalQueue({
    bus,
    notificationManager,
    auditLogger,
    redactor: createRedactor(),
    defaultTtlMs: 5000
  });

  const busRequested = [];
  const busResolved = [];
  bus.onEvent('test.listener', APPROVAL_BUS_TOPICS.REQUESTED, (p) => busRequested.push(p));
  bus.onEvent('test.listener', APPROVAL_BUS_TOPICS.RESOLVED, (p) => busResolved.push(p));

  try {
    // 1. 申请与脱敏
    const secretToken = 'ghp_1234567890abcdef1234567890abcdef1234';
    const req1 = queue.request({
      actionType: 'git.push',
      riskLevel: 'high',
      title: 'Push branch feat/test',
      summary: `Push with token ${secretToken}`,
      payload: { remote: 'origin', branch: 'feat/test', token: secretToken },
      worktreePath: '/tmp/repo-wt',
      sessionId: 'sess-101'
    }, { requesterPluginId: 'agy-daddy.git' });

    assert.ok(req1.approvalId.startsWith('apr_'));
    assert.equal(req1.status, 'pending');
    assert.equal(req1.requesterPluginId, 'agy-daddy.git');
    assert.equal(req1.summary.includes(secretToken), false);
    assert.equal(req1.payload.token.includes(secretToken), false);
    assert.equal(busRequested.length, 1);
    assert.equal(bus.getState(APPROVAL_BUS_TOPICS.STATE).value.pendingCount, 1);

    // 等待异步通知派发
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(dispatchedNotifications.length, 1);
    assert.equal(dispatchedNotifications[0].type, 'waiting_approval');
    assert.equal(dispatchedNotifications[0].meta.approvalId, req1.approvalId);

    // 2. 查询与列表
    assert.equal(queue.get(req1.approvalId).approvalId, req1.approvalId);
    assert.equal(queue.list({ status: 'pending' }).length, 1);

    // 3. 批准
    const waitPromise = queue.waitForDecision(req1.approvalId);
    const resolved1 = queue.resolve(req1.approvalId, {
      decision: 'approved',
      actor: 'hubert',
      channel: 'desktop',
      reason: `ok ${secretToken}`
    });
    assert.equal(resolved1.status, 'approved');
    assert.equal(resolved1.resolution.actor, 'hubert');
    assert.equal(resolved1.resolution.channel, 'desktop');
    assert.equal(resolved1.resolution.reason.includes(secretToken), false);
    assert.equal(busResolved.length, 1);
    assert.equal(bus.getState(APPROVAL_BUS_TOPICS.STATE).value.pendingCount, 0);

    const waited = await waitPromise;
    assert.equal(waited.status, 'approved');

    // 4. 取消
    const req2 = queue.request({ actionType: 'git.merge', title: 'Merge PR' }, { requesterPluginId: 'p1' });
    const cancelled = queue.cancel(req2.approvalId, { actor: 'p1', reason: 'User aborted' });
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(cancelled.resolution.decision, 'cancelled');

    // 5. Fail-closed 超时过期
    const expired = await queue.requestAndWait({
      actionType: 'worktree.remove',
      title: 'Remove worktree',
      ttlMs: 40
    }, { requesterPluginId: 'p1' });
    assert.equal(expired.status, 'expired');
    assert.equal(expired.resolution.decision, 'expired');

    // 6. 审计日志记录完整
    const audit = auditLogger.query({ category: 'approvals' });
    assert.ok(audit.items.some((e) => e.action === 'request' && e.target === req1.approvalId));
    assert.ok(audit.items.some((e) => e.action === 'resolve:approved' && e.target === req1.approvalId));
    assert.ok(audit.items.some((e) => e.action === 'cancel' && e.target === req2.approvalId));
    assert.ok(audit.items.some((e) => e.action === 'expire' && e.target === expired.approvalId));

    // 7. dispose 清理所有活跃 timer 并拒绝未决等待
    const req3 = queue.request({ actionType: 'github.mergePull', title: 'Long wait', ttlMs: 60000 });
    const pendingWait = queue.waitForDecision(req3.approvalId);
    assert.equal(queue._timers.size, 1);
    queue.dispose();
    assert.equal(queue._timers.size, 0);
    await assert.rejects(() => pendingWait, (err) => err.code === 'APPROVAL_QUEUE_DISPOSED');
  } finally {
    queue.dispose();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ApprovalQueue: 并发多端 First-Ack Wins，仅首笔生效并广播一次', async () => {
  const bus = new FourRealmBus();
  const queue = new ApprovalQueue({ bus, defaultTtlMs: 5000 });
  const resolvedEvents = [];
  let waiterCallbacks = 0;
  bus.onEvent('watcher', APPROVAL_BUS_TOPICS.RESOLVED, (ev) => resolvedEvents.push(ev));

  try {
    const req = queue.request({
      actionType: 'github.mergePull',
      riskLevel: 'critical',
      title: 'Merge PR #42'
    }, { requesterPluginId: 'agy-daddy.github' });

    const waitP = queue.waitForDecision(req.approvalId).then((res) => {
      waiterCallbacks++;
      return res;
    });

    const attempts = [
      { decision: 'approved', actor: 'user-desktop', channel: 'desktop' },
      { decision: 'rejected', actor: 'user-pwa', channel: 'pwa', reason: 'Wait' },
      { decision: 'approved', actor: 'user-telegram', channel: 'telegram' }
    ];

    const settled = await Promise.allSettled(
      attempts.map((input) => Promise.resolve().then(() => queue.resolve(req.approvalId, input)))
    );

    const fulfilled = settled.filter((s) => s.status === 'fulfilled');
    const rejected = settled.filter((s) => s.status === 'rejected');
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 2);
    assert.equal(fulfilled[0].value.resolution.channel, 'desktop');
    for (const r of rejected) {
      assert.equal(r.reason.code, 'APPROVAL_ALREADY_RESOLVED');
    }

    const finalRes = await waitP;
    assert.equal(finalRes.status, 'approved');
    assert.equal(waiterCallbacks, 1);
    assert.equal(resolvedEvents.length, 1);
    assert.equal(resolvedEvents[0].approvalId, req.approvalId);
  } finally {
    queue.dispose();
  }
});

test('Isolated Worker: host.approvals RPC 转发、广播事件与无 approvals:respond 越权自批拦截', async () => {
  const tmpRoot = makeTempDir('agy-approval-worker-');
  const stateDir = path.join(tmpRoot, 'state');
  const requesterDir = path.join(tmpRoot, 'plugin-requester');
  const responderDir = path.join(tmpRoot, 'plugin-responder');
  fs.mkdirSync(stateDir, { recursive: true });

  writePlugin(requesterDir, {
    schemaVersion: 1,
    id: 'community.req-plugin',
    publisher: 'community',
    version: '1.0.0',
    displayName: 'Requester Plugin',
    engines: { agyDaddy: '^1.0.0' },
    main: 'src/node.js',
    permissions: ['approvals:request']
  }, `
    'use strict';
    let hostRef = null;
    async function activate(host) {
      hostRef = host;
      host.commands.register('req.runFlow', async () => {
        const created = await host.approvals.request({
          actionType: 'git.push',
          riskLevel: 'high',
          title: 'Worker push request',
          payload: { branch: 'feat/x', secret: 'ghp_1234567890abcdef1234567890abcdef1234' },
          ttlMs: 10000
        });
        let selfApproveCode = null;
        try {
          await host.approvals.resolve(created.approvalId, { decision: 'approved', channel: 'self' });
        } catch (err) {
          selfApproveCode = err.code || err.message;
        }
        const fetched = await host.approvals.get(created.approvalId);
        const listed = await host.approvals.list({ status: 'pending' });
        return { created, selfApproveCode, fetched, listedCount: listed.length };
      });
      host.commands.register('req.waitFor', async (approvalId) => {
        return host.approvals.waitForDecision(approvalId);
      });
    }
    module.exports = { activate };
  `);

  writePlugin(responderDir, {
    schemaVersion: 1,
    id: 'community.resp-plugin',
    publisher: 'community',
    version: '1.0.0',
    displayName: 'Responder Plugin',
    engines: { agyDaddy: '^1.0.0' },
    main: 'src/node.js',
    permissions: ['approvals:respond']
  }, `
    'use strict';
    const seenEvents = [];
    async function activate(host) {
      host.events.on('host:approval-requested@1', (ev) => seenEvents.push({ type: 'requested', ev }));
      host.events.on('host:approval-resolved@1', (ev) => seenEvents.push({ type: 'resolved', ev }));
      host.commands.register('resp.approve', async (approvalId) => {
        return host.approvals.resolve(approvalId, {
          decision: 'approved',
          actor: 'remote-operator',
          channel: 'remote-pwa'
        });
      });
      host.commands.register('resp.getEvents', async () => seenEvents);
    }
    module.exports = { activate };
  `);

  const daemon = new AgyDaddyDaemon({
    stateDir,
    plugins: [
      { id: 'community.req-plugin', trustLevel: 'T1', enabled: true, installPath: requesterDir, grantedPermissions: ['approvals:request'] },
      { id: 'community.resp-plugin', trustLevel: 'T1', enabled: true, installPath: responderDir, grantedPermissions: ['approvals:respond'] }
    ],
    injector: new CdpInjector({ stateDir, discoverTargets: async () => [] })
  });

  try {
    await daemon.start();

    const flowRes = await daemon.executeCommand('req.runFlow', [], {
      callerPluginId: 'community.req-plugin',
      callerTrustLevel: 'T1',
      callerPermissions: ['approvals:request']
    });
    assert.ok(flowRes.created.approvalId.startsWith('apr_'));
    assert.equal(flowRes.created.payload.secret.includes('ghp_'), false);
    assert.equal(flowRes.selfApproveCode, 'PERMISSION_DENIED');
    assert.equal(flowRes.fetched.approvalId, flowRes.created.approvalId);
    assert.equal(flowRes.listedCount, 1);

    const waitPromise = daemon.executeCommand('req.waitFor', [flowRes.created.approvalId], {
      callerPluginId: 'community.req-plugin',
      callerTrustLevel: 'T1',
      callerPermissions: ['approvals:request']
    });

    const approveRes = await daemon.executeCommand('resp.approve', [flowRes.created.approvalId], {
      callerPluginId: 'community.resp-plugin',
      callerTrustLevel: 'T1',
      callerPermissions: ['approvals:respond']
    });
    assert.equal(approveRes.status, 'approved');
    assert.equal(approveRes.resolution.channel, 'remote-pwa');

    const waited = await waitPromise;
    assert.equal(waited.status, 'approved');

    await new Promise((r) => setTimeout(r, 30));
    const events = await daemon.executeCommand('resp.getEvents', [], {
      callerPluginId: 'community.resp-plugin',
      callerTrustLevel: 'T1',
      callerPermissions: ['approvals:respond']
    });
    assert.ok(events.some((e) => e.type === 'requested' && e.ev.approvalId === flowRes.created.approvalId));
    assert.ok(events.some((e) => e.type === 'resolved' && e.ev.approvalId === flowRes.created.approvalId));
  } finally {
    await daemon.stop();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
