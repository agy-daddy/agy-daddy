'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { ApprovalQueue } = require('../../agy-daddy-host/src/core/approval-queue');
const { LifecycleDataSource } = require('../src/data-source');
const { IssueWatcher } = require('../src/issue-watcher');

function makeTempGitRepo(remoteUrl) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-lc-watch-'));
  execFileSync('git', ['init', '-b', 'main', dir], { stdio: 'ignore' });
  execFileSync('git', ['-C', dir, 'config', 'user.email', 'test@example.com'], { stdio: 'ignore' });
  execFileSync('git', ['-C', dir, 'config', 'user.name', 'Test User'], { stdio: 'ignore' });
  fs.writeFileSync(path.join(dir, 'README.md'), '# watch\n', 'utf8');
  execFileSync('git', ['-C', dir, 'add', 'README.md'], { stdio: 'ignore' });
  execFileSync('git', ['-C', dir, 'commit', '-m', 'init'], { stdio: 'ignore' });
  execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', remoteUrl], { stdio: 'ignore' });
  return dir;
}

async function waitForPending(queue, count = 1, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const list = queue.list({ status: 'pending' });
    if (list.length >= count) return list;
    await new Promise((r) => setTimeout(r, 20));
  }
  return queue.list({ status: 'pending' });
}

test('IssueWatcher requests ApprovalQueue confirmation + broadcasts notification; approved starts, rejected/expired fail-closed', async (t) => {
  const repoDir = makeTempGitRepo('https://github.com/agy-daddy/demo.git');
  const notifications = [];
  const queue = new ApprovalQueue({
    notificationManager: {
      dispatchEvent(evt) {
        notifications.push(evt);
        return Promise.resolve();
      }
    }
  });

  t.after(() => {
    queue.dispose();
    fs.rmSync(repoDir, { recursive: true, force: true });
  });

  const issues = [
    {
      number: 101,
      title: 'Auto task approved',
      body: 'Fix bug',
      state: 'open',
      labels: [{ name: 'agy:auto' }],
      author: { login: 'hubo1989' }
    },
    {
      number: 102,
      title: 'Non-allowlisted author',
      body: 'Ignore me',
      state: 'open',
      labels: [{ name: 'agy:auto' }],
      author: { login: 'stranger' }
    }
  ];

  const scopedApprovals = queue.createScopedApi('agy-daddy.lifecycle', {
    permissions: ['approvals:request'],
    trustLevel: 'T0'
  });

  const host = {
    approvals: scopedApprovals,
    services: {
      async call(_svc, method) {
        if (method === 'getAuthStatus') return { ok: true, mode: 'gh', login: 'hubo1989' };
        if (method === 'listIssues') return { ok: true, issues };
        return { ok: true };
      }
    }
  };

  const startedTasks = [];
  const ds = new LifecycleDataSource({ host });
  const watcher = new IssueWatcher({
    host,
    dataSource: ds,
    onApprovedTask: async ({ issue }) => {
      startedTasks.push(issue.id);
      return { ok: true };
    }
  });
  t.after(() => watcher.dispose());

  watcher.configureProject(repoDir, {
    enabled: true,
    requireConfirmation: true,
    requiredLabel: 'agy:auto',
    ttlMs: 5000
  });

  // Start pollProject and approve the pending request asynchronously
  const pollPromise = watcher.pollProject(repoDir);
  const pending = await waitForPending(queue, 1);
  assert.equal(pending.length, 1);
  assert.equal(pending[0].actionType, 'lifecycle.autoCode');
  assert.equal(notifications.some((n) => n.type === 'waiting_approval'), true);

  queue.resolve(pending[0].approvalId, { decision: 'approved', actor: 'hubert' });
  const pollRes = await pollPromise;
  assert.equal(pollRes.triggered.length, 1);
  assert.equal(pollRes.triggered[0].started, true);
  assert.deepEqual(startedTasks, ['#101']);

  // Now test rejection & timeout fail-closed
  issues.push({
    number: 103,
    title: 'Rejected task',
    body: 'Nope',
    state: 'open',
    labels: [{ name: 'agy:auto' }],
    author: { login: 'hubo1989' }
  });
  const pollReject = watcher.pollProject(repoDir);
  const pending2 = await waitForPending(queue, 1);
  assert.equal(pending2.length, 1);
  queue.resolve(pending2[0].approvalId, { decision: 'rejected', actor: 'hubert' });
  const rejectRes = await pollReject;
  assert.equal(rejectRes.triggered[0].started, false);
  assert.equal(rejectRes.triggered[0].status, 'rejected');
  assert.deepEqual(startedTasks, ['#101']);

  // Timeout fail-closed
  watcher.configureProject(repoDir, { ttlMs: 40 });
  issues.push({
    number: 104,
    title: 'Timeout task',
    body: 'Expire',
    state: 'open',
    labels: [{ name: 'agy:auto' }],
    author: { login: 'hubo1989' }
  });
  const timeoutRes = await watcher.pollProject(repoDir);
  assert.equal(timeoutRes.triggered[0].started, false);
  assert.equal(timeoutRes.triggered[0].status, 'expired');
  assert.deepEqual(startedTasks, ['#101']);
});
