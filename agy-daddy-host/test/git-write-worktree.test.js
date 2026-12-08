'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { FourRealmBus } = require('../src/core/bus');
const { ApprovalQueue, APPROVAL_BUS_TOPICS } = require('../src/core/approval-queue');
const { HostGitService } = require('../src/core/git-service');
const { AgyDaddyDaemon } = require('../src/core/daemon');
const { assertWorkerIpcAllowed } = require('../src/contracts/capability-policy');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function runGit(cwd, args) {
  return execFileSync('git', ['-c', 'protocol.file.allow=always', '-C', cwd, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test User',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test User',
      GIT_COMMITTER_EMAIL: 'test@example.com'
    }
  });
}

function initTempRepoWithBareRemote() {
  const root = makeTempDir('agy-git-wt-');
  const bareDir = path.join(root, 'remote.git');
  const repoDir = path.join(root, 'repo');

  fs.mkdirSync(bareDir, { recursive: true });
  runGit(bareDir, ['init', '--bare']);

  fs.mkdirSync(repoDir, { recursive: true });
  runGit(repoDir, ['init', '-b', 'main']);
  fs.writeFileSync(path.join(repoDir, 'README.md'), 'hello\nline2\n', 'utf8');
  runGit(repoDir, ['add', 'README.md']);
  runGit(repoDir, ['commit', '-m', 'initial commit']);
  runGit(repoDir, ['remote', 'add', 'origin', bareDir]);
  runGit(repoDir, ['push', '-u', 'origin', 'main']);

  return { root, bareDir, repoDir };
}

test('HostGitService: createWorktree -> branch/commit(免审批+RecoveryPoint) -> push/merge/removeWorktree(审批闭环)', async () => {
  const { root, bareDir, repoDir } = initTempRepoWithBareRemote();
  const stateDir = makeTempDir('agy-git-state-');
  const bus = new FourRealmBus();
  const queue = new ApprovalQueue({ bus, defaultTtlMs: 30_000 });
  const gitSvc = new HostGitService({ stateDir, approvalQueue: queue, allowFileProtocol: true });

  const requestedEvents = [];
  const offRequested = bus.onEvent('test.listener', APPROVAL_BUS_TOPICS.REQUESTED, (rec) => {
    requestedEvents.push(rec);
  });

  try {
    // 1. listWorktrees
    const wtBefore = await gitSvc.listWorktrees({ repoPath: repoDir });
    assert.equal(wtBefore.ok, true);
    assert.equal(wtBefore.worktrees.length, 1);
    assert.equal(wtBefore.worktrees[0].isMain, true);

    // 2. createWorktree (local reversible write, no approval needed)
    const wtPath = path.join(root, 'wt-feature');
    const createWtRes = await gitSvc.createWorktree({
      repoPath: repoDir,
      worktreePath: wtPath,
      branch: 'feat/alpha',
      createBranch: true
    });
    assert.equal(createWtRes.ok, true);
    assert.equal(createWtRes.created, true);
    assert.ok(createWtRes.recoveryPointId);
    assert.equal(requestedEvents.length, 0);

    const wtAfterCreate = await gitSvc.listWorktrees({ repoPath: repoDir });
    assert.equal(wtAfterCreate.worktrees.length, 2);

    // 3. createBranch & checkoutBranch & listBranches inside worktree
    const createBrRes = await gitSvc.createBranch({
      repoPath: wtPath,
      branchName: 'feat/beta',
      checkout: true
    });
    assert.equal(createBrRes.ok, true);
    assert.equal(createBrRes.checkedOut, true);
    assert.ok(createBrRes.recoveryPointId);

    const branchesRes = await gitSvc.listBranches({ repoPath: wtPath });
    assert.equal(branchesRes.currentBranch, 'feat/beta');
    assert.ok(branchesRes.branches.some((b) => b.name === 'feat/alpha'));
    assert.ok(branchesRes.branches.some((b) => b.name === 'feat/beta' && b.current));

    const coRes = await gitSvc.checkoutBranch({ repoPath: wtPath, branchName: 'feat/alpha' });
    assert.equal(coRes.ok, true);
    assert.equal(coRes.branch, 'feat/alpha');
    assert.equal(coRes.previousBranch, 'feat/beta');

    // 4. commit (no approval popup, generates recoveryPointId, blocks amend/noVerify)
    fs.writeFileSync(path.join(wtPath, 'feature.txt'), 'new feature\n', 'utf8');
    fs.writeFileSync(path.join(wtPath, 'other.txt'), 'untracked other\n', 'utf8');

    await assert.rejects(
      () => gitSvc.commit({ repoPath: wtPath, message: 'bad', amend: true }),
      (err) => err.code === 'GIT_UNSAFE_OPTION'
    );
    await assert.rejects(
      () => gitSvc.commit({ repoPath: wtPath, message: 'bad', noVerify: true }),
      (err) => err.code === 'GIT_UNSAFE_OPTION'
    );

    const commitRes = await gitSvc.commit({
      repoPath: wtPath,
      message: 'feat: add feature.txt',
      paths: ['feature.txt']
    });
    assert.equal(commitRes.ok, true);
    assert.equal(commitRes.committed, true);
    assert.ok(commitRes.commitOid);
    assert.ok(commitRes.recoveryPointId);
    assert.equal(requestedEvents.length, 0);
    // other.txt should remain untracked since paths only included feature.txt
    assert.ok(runGit(wtPath, ['status', '--porcelain']).includes('other.txt'));

    // 5. push (requires ApprovalQueue approval)
    const approveNext = (expectedActionType, assertPayload) => {
      return new Promise((resolve) => {
        const off = bus.onEvent('test.approver', APPROVAL_BUS_TOPICS.REQUESTED, (rec) => {
          if (rec.actionType !== expectedActionType) return;
          off();
          if (assertPayload) assertPayload(rec);
          setImmediate(() => {
            queue.resolve(rec.approvalId, {
              decision: 'approved',
              actor: 'hubert',
              channel: 'desktop'
            });
            resolve(rec);
          });
        });
      });
    };

    const pushApprovalPromise = approveNext('git.push', (rec) => {
      assert.equal(rec.payload.branch, 'feat/alpha');
      assert.equal(rec.payload.remote, 'origin');
    });
    const pushRes = await gitSvc.push({
      repoPath: wtPath,
      remote: 'origin',
      branch: 'feat/alpha',
      setUpstream: true
    });
    await pushApprovalPromise;
    assert.equal(pushRes.ok, true);
    assert.equal(pushRes.pushed, true);
    assert.ok(pushRes.approvalId);
    assert.ok(pushRes.recoveryPointId);

    const remoteHeads = runGit(bareDir, ['branch', '--list']);
    assert.ok(remoteHeads.includes('feat/alpha'));

    // 6. merge (requires ApprovalQueue approval)
    const mergeApprovalPromise = approveNext('git.merge', (rec) => {
      assert.equal(rec.payload.sourceBranch, 'feat/alpha');
      assert.equal(rec.payload.targetBranch, 'main');
    });
    const mergeRes = await gitSvc.merge({
      repoPath: repoDir,
      sourceBranch: 'feat/alpha',
      noFf: true
    });
    await mergeApprovalPromise;
    assert.equal(mergeRes.ok, true);
    assert.equal(mergeRes.merged, true);
    assert.ok(fs.existsSync(path.join(repoDir, 'feature.txt')));

    // 7. merge conflict returns structured conflicts list
    runGit(repoDir, ['checkout', '-b', 'conflict-branch']);
    fs.writeFileSync(path.join(repoDir, 'README.md'), 'conflict-side-A\nline2\n', 'utf8');
    runGit(repoDir, ['add', 'README.md']);
    runGit(repoDir, ['commit', '-m', 'side A']);

    runGit(repoDir, ['checkout', 'main']);
    fs.writeFileSync(path.join(repoDir, 'README.md'), 'conflict-side-B\nline2\n', 'utf8');
    runGit(repoDir, ['add', 'README.md']);
    runGit(repoDir, ['commit', '-m', 'side B']);

    const conflictApproval = approveNext('git.merge');
    await assert.rejects(
      () => gitSvc.merge({ repoPath: repoDir, sourceBranch: 'conflict-branch', abortOnConflict: true }),
      (err) => {
        assert.equal(err.code, 'GIT_MERGE_CONFLICT');
        assert.ok(Array.isArray(err.conflicts));
        assert.ok(err.conflicts.includes('README.md'));
        assert.ok(err.recoveryPointId);
        return true;
      }
    );
    await conflictApproval;

    // 8. removeWorktree: dirty refuses without force, succeeds with force + approval
    await assert.rejects(
      () => gitSvc.removeWorktree({ repoPath: repoDir, worktreePath: wtPath }),
      (err) => err.code === 'GIT_WORKTREE_DIRTY'
    );

    const rmApproval = approveNext('git.removeWorktree', (rec) => {
      assert.equal(rec.payload.dirty, true);
      assert.equal(rec.payload.force, true);
      assert.ok(rec.summary.includes('uncommitted'));
    });
    const rmRes = await gitSvc.removeWorktree({
      repoPath: repoDir,
      worktreePath: wtPath,
      force: true
    });
    await rmApproval;
    assert.equal(rmRes.ok, true);
    assert.equal(rmRes.removed, true);
    assert.ok(rmRes.recoveryPointId);

    const wtFinal = await gitSvc.listWorktrees({ repoPath: repoDir });
    assert.equal(wtFinal.worktrees.length, 1);

    // Recovery points recorded across operations
    const rpList = await gitSvc.listRecoveryPoints({ repoPath: repoDir });
    assert.ok(rpList.recoveryPoints.length >= 3);
  } finally {
    offRequested();
    queue.dispose();
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
});

test('负向门禁：ApprovalQueue 拒绝或超时过期时严格不执行 push / merge / removeWorktree，且无法绕过', async () => {
  const { root, bareDir, repoDir } = initTempRepoWithBareRemote();
  const stateDir = makeTempDir('agy-git-neg-');
  const bus = new FourRealmBus();
  const queue = new ApprovalQueue({ bus, defaultTtlMs: 30_000 });
  const gitSvc = new HostGitService({ stateDir, approvalQueue: queue, allowFileProtocol: true });

  try {
    const wtPath = path.join(root, 'wt-neg');
    await gitSvc.createWorktree({
      repoPath: repoDir,
      worktreePath: wtPath,
      branch: 'feat/neg',
      createBranch: true
    });
    fs.writeFileSync(path.join(wtPath, 'neg.txt'), 'neg\n', 'utf8');
    await gitSvc.commit({ repoPath: wtPath, message: 'neg commit', paths: ['neg.txt'] });

    const headBefore = runGit(repoDir, ['rev-parse', 'HEAD']).trim();

    // Reject push (even if skipApproval: true is passed)
    const offReject = bus.onEvent('test.rejector', APPROVAL_BUS_TOPICS.REQUESTED, (rec) => {
      setImmediate(() => {
        queue.resolve(rec.approvalId, {
          decision: 'rejected',
          actor: 'hubert',
          channel: 'mobile',
          reason: 'Denied by reviewer'
        });
      });
    });

    await assert.rejects(
      () => gitSvc.push({ repoPath: wtPath, remote: 'origin', branch: 'feat/neg', skipApproval: true }),
      (err) => err.code === 'APPROVAL_REJECTED'
    );
    await assert.rejects(
      () => gitSvc.merge({ repoPath: repoDir, sourceBranch: 'feat/neg', skipApproval: true }),
      (err) => err.code === 'APPROVAL_REJECTED'
    );
    await assert.rejects(
      () => gitSvc.removeWorktree({ repoPath: repoDir, worktreePath: wtPath, skipApproval: true }),
      (err) => err.code === 'APPROVAL_REJECTED'
    );
    offReject();

    // Verify zero side effects on remote, main branch, and worktree
    assert.equal(runGit(bareDir, ['branch', '--list']).includes('feat/neg'), false);
    assert.equal(runGit(repoDir, ['rev-parse', 'HEAD']).trim(), headBefore);
    assert.equal(fs.existsSync(wtPath), true);

    // Timeout expiry (fail-closed)
    await assert.rejects(
      () => gitSvc.push({ repoPath: wtPath, remote: 'origin', branch: 'feat/neg', approvalTimeoutMs: 40 }),
      (err) => err.code === 'APPROVAL_EXPIRED'
    );
    assert.equal(runGit(bareDir, ['branch', '--list']).includes('feat/neg'), false);

    // Fail-closed when approvalQueue is missing
    const noQueueSvc = new HostGitService({ stateDir });
    await assert.rejects(
      () => noQueueSvc.push({ repoPath: wtPath, remote: 'origin', branch: 'feat/neg' }),
      (err) => err.code === 'APPROVAL_QUEUE_UNAVAILABLE'
    );
  } finally {
    queue.dispose();
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
});

test('路径安全与权限门禁：拦截路径穿越/禁区路径，无 git:write 权限调用被拒并记审计', async () => {
  const { root, repoDir } = initTempRepoWithBareRemote();
  const stateDir = makeTempDir('agy-git-sec-');
  const pluginsDir = makeTempDir('agy-git-plugins-');
  const daemon = new AgyDaddyDaemon({ stateDir, pluginsDir });

  try {
    // 1. Path traversal & forbidden path checks
    await assert.rejects(
      () => daemon.gitService.createWorktree({ repoPath: repoDir, worktreePath: '../escape-wt', branch: 'feat/x', createBranch: true }),
      (err) => err.code === 'GIT_PATH_ESCAPE'
    );
    await assert.rejects(
      () => daemon.gitService.createWorktree({ repoPath: repoDir, worktreePath: '/etc/evil-wt', branch: 'feat/x', createBranch: true }),
      (err) => err.code === 'GIT_FORBIDDEN_PATH'
    );
    await assert.rejects(
      () => daemon.gitService.createWorktree({ repoPath: repoDir, worktreePath: path.join(os.homedir(), '.ssh', 'evil-wt'), branch: 'feat/x', createBranch: true }),
      (err) => err.code === 'GIT_FORBIDDEN_PATH'
    );
    await assert.rejects(
      () => daemon.gitService.removeWorktree({ repoPath: repoDir, worktreePath: repoDir }),
      (err) => err.code === 'GIT_FORBIDDEN_PATH'
    );

    // 2. Capability & Worker IPC enforcement
    for (const readAction of ['git:listBranches', 'git:listWorktrees']) {
      assert.equal(assertWorkerIpcAllowed(readAction, 'T1', ['git:read']).requiredPermission, 'git:read');
    }
    for (const writeAction of [
      'git:createBranch',
      'git:checkoutBranch',
      'git:commit',
      'git:push',
      'git:merge',
      'git:createWorktree',
      'git:removeWorktree'
    ]) {
      assert.throws(
        () => assertWorkerIpcAllowed(writeAction, 'T1', ['git:read']),
        /PERMISSION_DENIED/
      );
      assert.equal(assertWorkerIpcAllowed(writeAction, 'T1', ['git:write']).requiredPermission, 'git:write');
    }

    const readonlyManifest = {
      schemaVersion: 1,
      id: 'third.readonly-git-wt',
      publisher: 'third',
      version: '1.0.0',
      displayName: 'Readonly Git WT',
      engines: { agyDaddy: '^1.0.0' },
      permissions: ['git:read']
    };
    const hostApi = daemon.buildInProcessHostApi(
      readonlyManifest.id,
      readonlyManifest,
      { trustLevel: 'T2', granted: ['git:read'] }
    );

    const branches = await hostApi.git.listBranches({ repoPath: repoDir });
    assert.equal(branches.ok, true);
    const worktrees = await hostApi.git.listWorktrees({ repoPath: repoDir });
    assert.equal(worktrees.ok, true);

    await assert.rejects(() => hostApi.git.createBranch({ repoPath: repoDir, branchName: 'feat/denied' }), /PERMISSION_DENIED/);
    await assert.rejects(() => hostApi.git.checkoutBranch({ repoPath: repoDir, branchName: 'main' }), /PERMISSION_DENIED/);
    await assert.rejects(() => hostApi.git.commit({ repoPath: repoDir, message: 'denied' }), /PERMISSION_DENIED/);
    await assert.rejects(() => hostApi.git.push({ repoPath: repoDir, branch: 'main' }), /PERMISSION_DENIED/);
    await assert.rejects(() => hostApi.git.merge({ repoPath: repoDir, sourceBranch: 'main' }), /PERMISSION_DENIED/);
    await assert.rejects(() => hostApi.git.createWorktree({ repoPath: repoDir, worktreePath: path.join(root, 'wt-denied'), branch: 'feat/d', createBranch: true }), /PERMISSION_DENIED/);
    await assert.rejects(() => hostApi.git.removeWorktree({ repoPath: repoDir, worktreePath: path.join(root, 'wt-denied') }), /PERMISSION_DENIED/);

    const audit = daemon.auditLogger.query({ pluginId: 'third.readonly-git-wt', outcome: 'denied' });
    assert.ok(audit.items.length >= 7);
    assert.ok(audit.items.some((e) => e.capability === 'git:write' && e.action === 'push'));
    assert.ok(audit.items.some((e) => e.capability === 'git:write' && e.action === 'removeWorktree'));
  } finally {
    daemon.approvalQueue?.dispose?.();
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(stateDir, { recursive: true, force: true });
    fs.rmSync(pluginsDir, { recursive: true, force: true });
  }
});
