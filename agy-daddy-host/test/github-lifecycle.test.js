'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { FourRealmBus } = require('../src/core/bus');
const { ApprovalQueue, APPROVAL_BUS_TOPICS } = require('../src/core/approval-queue');
const { HostGitHubService } = require('../src/core/github-service');
const { AgyDaddyDaemon } = require('../src/core/daemon');
const { assertWorkerIpcAllowed } = require('../src/contracts/capability-policy');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('HostGitHubService: getPullChecks / listWorkflowRuns / listReleases 只读查询与聚合', async () => {
  const calls = [];
  const ghSvc = new HostGitHubService({
    execGhFn: async (args) => {
      calls.push(args);
      if (args[0] === 'pr' && args[1] === 'checks') {
        // gh pr checks exits non-zero (8) when checks are pending even with --json
        return {
          ok: false,
          code: 8,
          stdout: JSON.stringify([
            { name: 'lint', bucket: 'pass', state: 'SUCCESS', workflow: 'CI' },
            { name: 'test', bucket: 'pending', state: 'IN_PROGRESS', workflow: 'CI' },
            { name: 'optional', bucket: 'skipping', state: 'SKIPPED', workflow: 'CI' }
          ]),
          stderr: ''
        };
      }
      if (args[0] === 'run' && args[1] === 'list') {
        return {
          ok: true,
          stdout: JSON.stringify([
            { databaseId: 101, displayTitle: 'CI', headBranch: 'main', status: 'completed', conclusion: 'success' }
          ]),
          stderr: ''
        };
      }
      if (args[0] === 'release' && args[1] === 'list') {
        return {
          ok: true,
          stdout: JSON.stringify([
            { databaseId: 55, tagName: 'v1.2.0', name: 'v1.2.0', isDraft: false, isPrerelease: false, isLatest: true }
          ]),
          stderr: ''
        };
      }
      return { ok: true, stdout: '[]', stderr: '' };
    }
  });

  const checks = await ghSvc.getPullChecks({ repo: 'agy-daddy/agy-daddy', number: 199 });
  assert.equal(checks.ok, true);
  assert.equal(checks.number, 199);
  assert.equal(checks.overallState, 'pending');
  assert.deepEqual(checks.summary, { total: 3, passed: 1, failed: 0, pending: 1, skipped: 1 });
  assert.equal(checks.checks.length, 3);

  const runs = await ghSvc.listWorkflowRuns({
    repo: 'agy-daddy/agy-daddy',
    branch: 'main',
    workflow: 'ci.yml',
    status: 'completed',
    limit: 10
  });
  assert.equal(runs.ok, true);
  assert.equal(runs.runs.length, 1);
  assert.equal(runs.runs[0].databaseId, 101);
  assert.ok(calls.some((a) => a[0] === 'run' && a.includes('--branch') && a.includes('main') && a.includes('--status') && a.includes('completed')));

  const releases = await ghSvc.listReleases({
    repo: 'agy-daddy/agy-daddy',
    excludeDrafts: true,
    excludePreReleases: true
  });
  assert.equal(releases.ok, true);
  assert.equal(releases.releases.length, 1);
  assert.equal(releases.releases[0].tagName, 'v1.2.0');
  assert.ok(calls.some((a) => a[0] === 'release' && a.includes('--exclude-drafts') && a.includes('--exclude-pre-releases')));

  await assert.rejects(
    () => ghSvc.listWorkflowRuns({ repo: 'agy-daddy/agy-daddy', status: 'bogus_status' }),
    (err) => err.code === 'GITHUB_INVALID_INPUT'
  );
  await assert.rejects(
    () => ghSvc.listWorkflowRuns({ repo: 'agy-daddy/agy-daddy', branch: '--malicious-flag' }),
    (err) => err.code === 'GITHUB_INVALID_INPUT'
  );
});

test('HostGitHubService: createIssue / updateIssue / createPull 协同写与输入校验', async () => {
  const execCalls = [];
  const stdinCalls = [];
  const ghSvc = new HostGitHubService({
    execGhFn: async (args) => {
      execCalls.push(args);
      if (args[0] === 'issue' && args[1] === 'create') {
        return { ok: true, stdout: 'https://github.com/agy-daddy/agy-daddy/issues/201\n', stderr: '' };
      }
      if (args[0] === 'pr' && args[1] === 'create') {
        return { ok: true, stdout: 'https://github.com/agy-daddy/agy-daddy/pull/202\n', stderr: '' };
      }
      return { ok: true, stdout: '', stderr: '' };
    },
    execGhStdinFn: async (args, stdin) => {
      stdinCalls.push({ args, stdin });
      if (args[0] === 'issue' && args[1] === 'create') {
        return { ok: true, stdout: 'https://github.com/agy-daddy/agy-daddy/issues/201\n', stderr: '' };
      }
      if (args[0] === 'pr' && args[1] === 'create') {
        return { ok: true, stdout: 'https://github.com/agy-daddy/agy-daddy/pull/202\n', stderr: '' };
      }
      return { ok: true, stdout: '', stderr: '' };
    }
  });

  const issueRes = await ghSvc.createIssue({
    repo: 'agy-daddy/agy-daddy',
    title: 'feat(host): test issue',
    body: 'Issue body text',
    labels: ['host', 'enhancement'],
    assignees: ['hubo1989']
  });
  assert.equal(issueRes.ok, true);
  assert.equal(issueRes.number, 201);
  assert.equal(issueRes.url, 'https://github.com/agy-daddy/agy-daddy/issues/201');
  assert.equal(stdinCalls[0].stdin, 'Issue body text');
  assert.ok(stdinCalls[0].args.includes('--label') && stdinCalls[0].args.includes('host'));
  assert.ok(stdinCalls[0].args.includes('--assignee') && stdinCalls[0].args.includes('hubo1989'));

  const updateRes = await ghSvc.updateIssue({
    repo: 'agy-daddy/agy-daddy',
    number: 201,
    title: 'feat(host): updated issue',
    addLabels: ['triaged'],
    removeLabels: ['enhancement'],
    state: 'closed',
    stateReason: 'completed'
  });
  assert.equal(updateRes.ok, true);
  assert.equal(updateRes.number, 201);
  assert.equal(updateRes.state, 'closed');
  assert.equal(updateRes.updated, true);
  assert.ok(execCalls.some((a) => a[0] === 'issue' && a[1] === 'edit' && a.includes('--add-label') && a.includes('--remove-label')));
  assert.ok(execCalls.some((a) => a[0] === 'issue' && a[1] === 'close' && a.includes('--reason') && a.includes('completed')));

  const reopenRes = await ghSvc.updateIssue({
    repo: 'agy-daddy/agy-daddy',
    number: 201,
    state: 'open'
  });
  assert.equal(reopenRes.state, 'open');
  assert.ok(execCalls.some((a) => a[0] === 'issue' && a[1] === 'reopen'));

  const prRes = await ghSvc.createPull({
    repo: 'agy-daddy/agy-daddy',
    title: 'feat(host): add github lifecycle (AGYD-109)',
    body: 'Summary of changes\n\nCloses #108',
    base: 'main',
    head: 'agent/builder/test',
    draft: true,
    closesIssues: [108, 109]
  });
  assert.equal(prRes.ok, true);
  assert.equal(prRes.number, 202);
  assert.equal(prRes.draft, true);
  const prStdin = stdinCalls.find((c) => c.args[0] === 'pr' && c.args[1] === 'create');
  assert.ok(prStdin);
  assert.ok(prStdin.args.includes('--draft'));
  assert.ok(prStdin.args.includes('--base') && prStdin.args.includes('main'));
  assert.ok(prStdin.args.includes('--head') && prStdin.args.includes('agent/builder/test'));
  assert.equal((prStdin.stdin.match(/Closes #108/g) || []).length, 1);
  assert.match(prStdin.stdin, /Closes #109/);

  await assert.rejects(() => ghSvc.createIssue({ repo: 'agy-daddy/agy-daddy', title: '   ' }), (e) => e.code === 'GITHUB_EMPTY_TITLE');
  await assert.rejects(() => ghSvc.createPull({ repo: 'agy-daddy/agy-daddy', title: '' }), (e) => e.code === 'GITHUB_EMPTY_TITLE');
  await assert.rejects(() => ghSvc.updateIssue({ repo: 'agy-daddy/agy-daddy', number: 201, state: 'merged' }), (e) => e.code === 'GITHUB_INVALID_STATE');
  await assert.rejects(() => ghSvc.updateIssue({ repo: 'agy-daddy/agy-daddy', number: 201 }), (e) => e.code === 'GITHUB_INVALID_INPUT');
});

test('HostGitHubService.mergePull: 强制 ApprovalQueue 门禁（批准合并 / 拒绝与超时绝不执行 gh pr merge）', async () => {
  const bus = new FourRealmBus();
  const queue = new ApprovalQueue({ bus, defaultTtlMs: 30_000 });
  const mergeExecCalls = [];

  const ghSvc = new HostGitHubService({
    approvalQueue: queue,
    execGhFn: async (args) => {
      if (args[0] === 'pr' && args[1] === 'view') {
        return {
          ok: true,
          stdout: JSON.stringify({
            number: 199,
            title: 'feat(host): Stage 3 github lifecycle (AGYD-109)',
            headRefName: 'agent/builder/agyd-109',
            baseRefName: 'main',
            state: 'OPEN'
          }),
          stderr: ''
        };
      }
      if (args[0] === 'pr' && args[1] === 'checks') {
        return {
          ok: true,
          stdout: JSON.stringify([
            { name: 'verify', bucket: 'pass', state: 'SUCCESS', workflow: 'CI' },
            { name: 'lint', bucket: 'pass', state: 'SUCCESS', workflow: 'CI' }
          ]),
          stderr: ''
        };
      }
      if (args[0] === 'pr' && args[1] === 'merge') {
        mergeExecCalls.push(args);
        return { ok: true, stdout: 'Merged pull request #199\n', stderr: '' };
      }
      return { ok: true, stdout: '{}', stderr: '' };
    }
  });

  try {
    // 1. Approved case
    let capturedApproval = null;
    const unsubApprove = bus.onEvent('test.gh.approver', APPROVAL_BUS_TOPICS.REQUESTED, (rec) => {
      if (rec?.actionType === 'github.mergePull') {
        capturedApproval = rec;
        queue.resolve(rec.approvalId, {
          decision: 'approved',
          actor: 'hubert',
          channel: 'desktop'
        });
      }
    });

    const mergeRes = await ghSvc.mergePull({
      repo: 'agy-daddy/agy-daddy',
      number: 199,
      mergeMethod: 'squash',
      deleteBranch: true
    });
    unsubApprove();

    assert.equal(mergeRes.ok, true);
    assert.equal(mergeRes.merged, true);
    assert.equal(mergeRes.number, 199);
    assert.equal(mergeRes.mergeMethod, 'squash');
    assert.equal(mergeRes.baseBranch, 'main');
    assert.equal(mergeRes.ciState.overallState, 'passing');
    assert.ok(mergeRes.approvalId);
    assert.equal(mergeExecCalls.length, 1);
    assert.ok(mergeExecCalls[0].includes('--squash'));
    assert.ok(mergeExecCalls[0].includes('--delete-branch'));

    assert.ok(capturedApproval);
    assert.match(capturedApproval.summary, /#199/);
    assert.match(capturedApproval.summary, /main/);
    assert.match(capturedApproval.summary, /squash/);
    assert.match(capturedApproval.summary, /passing/);

    // 2. Rejected case -> must NOT execute gh pr merge
    const unsubReject = bus.onEvent('test.gh.rejector', APPROVAL_BUS_TOPICS.REQUESTED, (rec) => {
      if (rec?.actionType === 'github.mergePull') {
        queue.resolve(rec.approvalId, {
          decision: 'rejected',
          actor: 'hubert',
          channel: 'mobile-pwa',
          reason: 'Wait for release window'
        });
      }
    });

    await assert.rejects(
      () => ghSvc.mergePull({ repo: 'agy-daddy/agy-daddy', number: 199, mergeMethod: 'merge' }),
      (err) => err.code === 'APPROVAL_REJECTED' && /Wait for release window/.test(err.message)
    );
    unsubReject();
    assert.equal(mergeExecCalls.length, 1, 'Rejected mergePull must NOT call gh pr merge');

    // 3. Expired (fail-closed) case -> must NOT execute gh pr merge
    await assert.rejects(
      () => ghSvc.mergePull({
        repo: 'agy-daddy/agy-daddy',
        number: 199,
        mergeMethod: 'rebase',
        approvalTimeoutMs: 25
      }),
      (err) => err.code === 'APPROVAL_EXPIRED'
    );
    assert.equal(mergeExecCalls.length, 1, 'Expired mergePull must NOT call gh pr merge');

    // 4. Missing approvalQueue -> fail-closed
    const noQueueSvc = new HostGitHubService({
      execGhFn: async (args) => {
        if (args[0] === 'pr' && args[1] === 'view') {
          return { ok: true, stdout: JSON.stringify({ number: 199, title: 'T', baseRefName: 'main' }), stderr: '' };
        }
        if (args[0] === 'pr' && args[1] === 'checks') {
          return { ok: true, stdout: '[]', stderr: '' };
        }
        if (args[0] === 'pr' && args[1] === 'merge') {
          mergeExecCalls.push(args);
        }
        return { ok: true, stdout: '{}', stderr: '' };
      }
    });
    await assert.rejects(
      () => noQueueSvc.mergePull({ repo: 'agy-daddy/agy-daddy', number: 199 }),
      (err) => err.code === 'APPROVAL_QUEUE_UNAVAILABLE'
    );
    assert.equal(mergeExecCalls.length, 1);
  } finally {
    queue.dispose();
  }
});

test('HostGitHubService: gh 未登录 / 非法参数 / token 脱敏与 Daemon+Worker 权限隔离', async () => {
  const stateDir = makeTempDir('agy-gh-life-state-');
  const pluginsDir = makeTempDir('agy-gh-life-plugins-');

  const unauthSvc = new HostGitHubService({
    execGhFn: async () => ({
      ok: false,
      code: 1,
      stdout: '',
      stderr: 'You are not logged into any GitHub hosts. Run gh auth login using ghp_abcdefghijklmnopqrstuvwxyz0123456789'
    })
  });

  await assert.rejects(
    () => unauthSvc.listWorkflowRuns({ repo: 'agy-daddy/agy-daddy' }),
    (err) => err.code === 'GH_AUTH_REQUIRED'
  );

  const leakSvc = new HostGitHubService({
    execGhFn: async () => ({
      ok: false,
      code: 1,
      stdout: '',
      stderr: 'HTTP 500 with token ghp_secret1234567890abcdef1234567890abcdef'
    })
  });
  await assert.rejects(
    () => leakSvc.listReleases({ repo: 'agy-daddy/agy-daddy' }),
    (err) => {
      assert.equal(err.code, 'GH_COMMAND_FAILED');
      assert.ok(!err.message.includes('ghp_secret1234567890abcdef1234567890abcdef'));
      assert.ok(err.message.includes('<REDACTED>'));
      return true;
    }
  );

  await assert.rejects(
    () => unauthSvc.mergePull({ repo: 'invalid slug', number: 1 }),
    (err) => err.code === 'GITHUB_INVALID_REPO'
  );
  await assert.rejects(
    () => unauthSvc.mergePull({ repo: 'agy-daddy/agy-daddy', number: -5 }),
    (err) => err.code === 'GITHUB_INVALID_NUMBER'
  );
  await assert.rejects(
    () => unauthSvc.mergePull({ repo: 'agy-daddy/agy-daddy', number: 1, mergeMethod: 'fast-forward' }),
    (err) => err.code === 'GITHUB_INVALID_MERGE_METHOD'
  );

  // Worker IPC policy & Daemon scoped API checks
  for (const readAction of ['github:getPullChecks', 'github:listWorkflowRuns', 'github:listReleases']) {
    assert.equal(assertWorkerIpcAllowed(readAction, 'T1', ['github:read']).requiredPermission, 'github:read');
  }
  for (const writeAction of ['github:createIssue', 'github:updateIssue', 'github:createPull', 'github:mergePull']) {
    assert.throws(() => assertWorkerIpcAllowed(writeAction, 'T1', ['github:read']), /PERMISSION_DENIED/);
    assert.equal(assertWorkerIpcAllowed(writeAction, 'T1', ['github:write']).requiredPermission, 'github:write');
  }

  const daemon = new AgyDaddyDaemon({
    stateDir,
    pluginsDir
  });

  try {
    assert.equal(daemon.githubService.approvalQueue, daemon.approvalQueue, 'Daemon must inject approvalQueue into HostGitHubService');
    daemon.githubService.execGhFn = async (args) => {
      if (args[0] === 'pr' && args[1] === 'checks') return { ok: true, stdout: '[]', stderr: '' };
      if (args[0] === 'run' && args[1] === 'list') return { ok: true, stdout: '[]', stderr: '' };
      if (args[0] === 'release' && args[1] === 'list') return { ok: true, stdout: '[]', stderr: '' };
      return { ok: true, stdout: '{}', stderr: '' };
    };

    const manifest = {
      schemaVersion: 1,
      id: 'third.readonly-gh',
      publisher: 'third',
      version: '1.0.0',
      displayName: 'Readonly GitHub',
      engines: { agyDaddy: '^1.0.0' },
      permissions: ['github:read']
    };
    const hostApi = daemon.buildInProcessHostApi(
      manifest.id,
      manifest,
      { trustLevel: 'T2', granted: ['github:read'] }
    );

    const checksRes = await hostApi.github.getPullChecks({ repo: 'agy-daddy/agy-daddy', number: 1 });
    assert.equal(checksRes.ok, true);
    const runsRes = await hostApi.github.listWorkflowRuns({ repo: 'agy-daddy/agy-daddy' });
    assert.equal(runsRes.ok, true);
    const relRes = await hostApi.github.listReleases({ repo: 'agy-daddy/agy-daddy' });
    assert.equal(relRes.ok, true);

    await assert.rejects(() => hostApi.github.createIssue({ repo: 'agy-daddy/agy-daddy', title: 'nope' }), /PERMISSION_DENIED/);
    await assert.rejects(() => hostApi.github.updateIssue({ repo: 'agy-daddy/agy-daddy', number: 1, state: 'closed' }), /PERMISSION_DENIED/);
    await assert.rejects(() => hostApi.github.createPull({ repo: 'agy-daddy/agy-daddy', title: 'nope' }), /PERMISSION_DENIED/);
    await assert.rejects(() => hostApi.github.mergePull({ repo: 'agy-daddy/agy-daddy', number: 1 }), /PERMISSION_DENIED/);

    const audit = daemon.auditLogger.query({ pluginId: 'third.readonly-gh', outcome: 'denied' });
    assert.ok(audit.items.some((e) => e.capability === 'github:write' && e.action === 'mergePull'));
    assert.ok(audit.items.some((e) => e.capability === 'github:write' && e.action === 'createPull'));
  } finally {
    daemon.approvalQueue?.dispose?.();
    fs.rmSync(stateDir, { recursive: true, force: true });
    fs.rmSync(pluginsDir, { recursive: true, force: true });
  }
});
