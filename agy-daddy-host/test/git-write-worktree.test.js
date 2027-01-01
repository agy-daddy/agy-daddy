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
  runGit(repoDir, ['config', 'user.name', 'Test User']);
  runGit(repoDir, ['config', 'user.email', 'test@example.com']);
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

test('Recovery Point 回滚闭环：branch / commit / merge / worktree / push 均可安全回滚且冲突时 fail-closed', async () => {
  const { root, bareDir, repoDir } = initTempRepoWithBareRemote();
  const stateDir = makeTempDir('agy-git-rec-');
  const bus = new FourRealmBus();
  const queue = new ApprovalQueue({ bus, defaultTtlMs: 30_000 });
  const gitSvc = new HostGitService({ stateDir, approvalQueue: queue, allowFileProtocol: true });

  const approveNext = (expectedActionType, decision = 'approved') => {
    return new Promise((resolve) => {
      const off = bus.onEvent('test.rec.approver', APPROVAL_BUS_TOPICS.REQUESTED, (rec) => {
        if (rec.actionType !== expectedActionType) return;
        off();
        setImmediate(() => {
          queue.resolve(rec.approvalId, {
            decision,
            actor: 'hubert',
            channel: 'desktop',
            reason: decision === 'approved' ? 'ok' : 'denied'
          });
          resolve(rec);
        });
      });
    });
  };

  try {
    // 1. createBranch(checkout: true) -> restoreRecoveryPoint switches back and deletes branch
    const createBr = await gitSvc.createBranch({ repoPath: repoDir, branchName: 'feat/rec-branch', checkout: true });
    assert.equal(runGit(repoDir, ['symbolic-ref', '--short', 'HEAD']).trim(), 'feat/rec-branch');
    const rbCreateBr = await gitSvc.restoreRecoveryPoint({ repoPath: repoDir, recoveryId: createBr.recoveryPointId });
    assert.equal(rbCreateBr.ok, true);
    assert.equal(rbCreateBr.restored, true);
    assert.equal(rbCreateBr.kind, 'branch-create');
    assert.equal(runGit(repoDir, ['symbolic-ref', '--short', 'HEAD']).trim(), 'main');
    assert.equal(runGit(repoDir, ['branch', '--list', 'feat/rec-branch']).trim(), '');

    // 1b. createBranch rollback refuses to delete branch if newer commits were added
    const createBrMoved = await gitSvc.createBranch({ repoPath: repoDir, branchName: 'feat/rec-moved', checkout: true });
    fs.writeFileSync(path.join(repoDir, 'keep-me.txt'), 'important work\n', 'utf8');
    await gitSvc.commit({ repoPath: repoDir, message: 'new work on branch', paths: ['keep-me.txt'] });
    await assert.rejects(
      () => gitSvc.restoreRecoveryPoint({ repoPath: repoDir, recoveryId: createBrMoved.recoveryPointId }),
      (err) => err.code === 'GIT_RECOVERY_CONFLICT'
    );
    assert.ok(runGit(repoDir, ['branch', '--list', 'feat/rec-moved']).includes('feat/rec-moved'));
    runGit(repoDir, ['branch', '-D', 'feat/rec-moved']);

    // 2. checkoutBranch -> restoreRecoveryPoint switches back
    await gitSvc.createBranch({ repoPath: repoDir, branchName: 'feat/rec-co', checkout: false });
    const coBr = await gitSvc.checkoutBranch({ repoPath: repoDir, branchName: 'feat/rec-co' });
    assert.equal(runGit(repoDir, ['symbolic-ref', '--short', 'HEAD']).trim(), 'feat/rec-co');
    const rbCo = await gitSvc.restoreRecoveryPoint({ repoPath: repoDir, recoveryId: coBr.recoveryPointId });
    assert.equal(rbCo.ok, true);
    assert.equal(rbCo.kind, 'branch-checkout');
    assert.equal(runGit(repoDir, ['symbolic-ref', '--short', 'HEAD']).trim(), 'main');

    // 3. commit -> restoreRecoveryPoint resets HEAD cleanly while preserving file edits
    const headBeforeCommit = runGit(repoDir, ['rev-parse', 'HEAD']).trim();
    fs.writeFileSync(path.join(repoDir, 'rec-commit.txt'), 'commit payload\n', 'utf8');
    const commitRes = await gitSvc.commit({ repoPath: repoDir, message: 'temp commit', paths: ['rec-commit.txt'] });
    assert.notEqual(commitRes.commitOid, headBeforeCommit);

    const rbCommit = await gitSvc.restoreRecoveryPoint({ repoPath: repoDir, recoveryId: commitRes.recoveryPointId });
    assert.equal(rbCommit.ok, true);
    assert.equal(rbCommit.kind, 'commit');
    assert.equal(runGit(repoDir, ['rev-parse', 'HEAD']).trim(), headBeforeCommit);
    assert.equal(fs.readFileSync(path.join(repoDir, 'rec-commit.txt'), 'utf8').replace(/\r\n/g, '\n'), 'commit payload\n');
    fs.rmSync(path.join(repoDir, 'rec-commit.txt'), { force: true });

    // 4. createWorktree -> restoreRecoveryPoint refuses dirty worktree, succeeds when clean
    const wtCleanPath = path.join(root, 'wt-rec-clean');
    const createWt = await gitSvc.createWorktree({
      repoPath: repoDir,
      worktreePath: wtCleanPath,
      branch: 'feat/rec-wt',
      createBranch: true
    });
    assert.equal(fs.existsSync(wtCleanPath), true);
    fs.writeFileSync(path.join(wtCleanPath, 'dirty-guard.txt'), 'uncommitted\n', 'utf8');
    await assert.rejects(
      () => gitSvc.restoreRecoveryPoint({ repoPath: repoDir, recoveryId: createWt.recoveryPointId }),
      (err) => err.code === 'GIT_WORKTREE_DIRTY'
    );
    fs.rmSync(path.join(wtCleanPath, 'dirty-guard.txt'), { force: true });

    const rbCreateWt = await gitSvc.restoreRecoveryPoint({ repoPath: repoDir, recoveryId: createWt.recoveryPointId });
    assert.equal(rbCreateWt.ok, true);
    assert.equal(rbCreateWt.kind, 'worktree-create');
    assert.equal(fs.existsSync(wtCleanPath), false);
    assert.equal(runGit(repoDir, ['branch', '--list', 'feat/rec-wt']).trim(), '');

    // 5. merge (clean merge) -> restoreRecoveryPoint rolls back main to pre-merge HEAD
    await gitSvc.checkoutBranch({ repoPath: repoDir, branchName: 'feat/rec-co' });
    fs.writeFileSync(path.join(repoDir, 'merged-file.txt'), 'from feat/rec-co\n', 'utf8');
    await gitSvc.commit({ repoPath: repoDir, message: 'feat commit', paths: ['merged-file.txt'] });
    await gitSvc.checkoutBranch({ repoPath: repoDir, branchName: 'main' });

    const headBeforeMerge = runGit(repoDir, ['rev-parse', 'HEAD']).trim();
    const mergeApprove = approveNext('git.merge');
    const mergeRes = await gitSvc.merge({ repoPath: repoDir, sourceBranch: 'feat/rec-co', noFf: true });
    await mergeApprove;
    assert.equal(fs.existsSync(path.join(repoDir, 'merged-file.txt')), true);

    const rbMerge = await gitSvc.restoreRecoveryPoint({ repoPath: repoDir, recoveryId: mergeRes.recoveryPointId });
    assert.equal(rbMerge.ok, true);
    assert.equal(rbMerge.kind, 'merge');
    assert.equal(runGit(repoDir, ['rev-parse', 'HEAD']).trim(), headBeforeMerge);
    assert.equal(fs.existsSync(path.join(repoDir, 'merged-file.txt')), false);

    // 5b. merge conflict (abortOnConflict: false) -> restoreRecoveryPoint aborts conflicted merge
    runGit(repoDir, ['checkout', '-b', 'feat/rec-conflict']);
    fs.writeFileSync(path.join(repoDir, 'README.md'), 'conflict-1\nline2\n', 'utf8');
    runGit(repoDir, ['add', 'README.md']);
    runGit(repoDir, ['commit', '-m', 'conflict side 1']);
    runGit(repoDir, ['checkout', 'main']);
    fs.writeFileSync(path.join(repoDir, 'README.md'), 'conflict-2\nline2\n', 'utf8');
    runGit(repoDir, ['add', 'README.md']);
    runGit(repoDir, ['commit', '-m', 'conflict side 2']);

    const headBeforeConflict = runGit(repoDir, ['rev-parse', 'HEAD']).trim();
    const conflictApprove = approveNext('git.merge');
    let conflictRecoveryId = null;
    await assert.rejects(
      () => gitSvc.merge({ repoPath: repoDir, sourceBranch: 'feat/rec-conflict', abortOnConflict: false }),
      (err) => {
        assert.equal(err.code, 'GIT_MERGE_CONFLICT');
        conflictRecoveryId = err.recoveryPointId;
        return true;
      }
    );
    await conflictApprove;
    const rbConflict = await gitSvc.restoreRecoveryPoint({ repoPath: repoDir, recoveryId: conflictRecoveryId });
    assert.equal(rbConflict.ok, true);
    assert.equal(runGit(repoDir, ['rev-parse', 'HEAD']).trim(), headBeforeConflict);
    assert.equal(runGit(repoDir, ['status', '--porcelain']).trim(), '');

    // 6. removeWorktree(force: true on dirty worktree) -> restoreRecoveryPoint recreates worktree & dirty/untracked files
    const wtDirtyPath = path.join(root, 'wt-rec-dirty');
    await gitSvc.createWorktree({
      repoPath: repoDir,
      worktreePath: wtDirtyPath,
      branch: 'feat/rec-dirty',
      createBranch: true
    });
    fs.writeFileSync(path.join(wtDirtyPath, 'README.md'), 'dirty tracked edit\n', 'utf8');
    fs.writeFileSync(path.join(wtDirtyPath, 'notes.txt'), 'untracked note\n', 'utf8');

    const rmApprove = approveNext('git.removeWorktree');
    const rmRes = await gitSvc.removeWorktree({ repoPath: repoDir, worktreePath: wtDirtyPath, force: true });
    await rmApprove;
    assert.equal(fs.existsSync(wtDirtyPath), false);

    const rbRmWt = await gitSvc.restoreRecoveryPoint({ repoPath: repoDir, recoveryId: rmRes.recoveryPointId });
    assert.equal(rbRmWt.ok, true);
    assert.equal(rbRmWt.kind, 'worktree-remove');
    assert.equal(fs.existsSync(wtDirtyPath), true);
    assert.equal(fs.readFileSync(path.join(wtDirtyPath, 'README.md'), 'utf8').replace(/\r\n/g, '\n'), 'dirty tracked edit\n');
    assert.equal(fs.readFileSync(path.join(wtDirtyPath, 'notes.txt'), 'utf8').replace(/\r\n/g, '\n'), 'untracked note\n');

    // 7. push -> restoreRecoveryPoint requires ApprovalQueue and reverts remote branch
    const pushApprove = approveNext('git.push');
    const pushRes = await gitSvc.push({ repoPath: repoDir, remote: 'origin', branch: 'feat/rec-co' });
    await pushApprove;
    assert.ok(runGit(bareDir, ['branch', '--list']).includes('feat/rec-co'));

    // Rejected push rollback leaves remote untouched
    const rejectRbPush = approveNext('git.push.rollback', 'rejected');
    await assert.rejects(
      () => gitSvc.restoreRecoveryPoint({ repoPath: repoDir, recoveryId: pushRes.recoveryPointId }),
      (err) => err.code === 'APPROVAL_REJECTED'
    );
    await rejectRbPush;
    assert.ok(runGit(bareDir, ['branch', '--list']).includes('feat/rec-co'));

    // Approved push rollback removes newly pushed branch from remote
    const approveRbPush = approveNext('git.push.rollback', 'approved');
    const rbPush = await gitSvc.restoreRecoveryPoint({ repoPath: repoDir, recoveryId: pushRes.recoveryPointId });
    await approveRbPush;
    assert.equal(rbPush.ok, true);
    assert.equal(rbPush.kind, 'push');
    assert.ok(rbPush.approvalId);
    assert.equal(runGit(bareDir, ['branch', '--list']).includes('feat/rec-co'), false);
  } finally {
    queue.dispose();
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
});

test('TOCTOU 防护：等待审批期间分支前进、目标变更或 worktree 被修改时必须 fail-closed (GIT_APPROVAL_STALE)', async () => {
  const { root, bareDir, repoDir } = initTempRepoWithBareRemote();
  const stateDir = makeTempDir('agy-git-toctou-');
  const bus = new FourRealmBus();
  const queue = new ApprovalQueue({ bus, defaultTtlMs: 30_000 });
  const gitSvc = new HostGitService({ stateDir, approvalQueue: queue, allowFileProtocol: true });

  const mutateThenApprove = (expectedActionType, mutateFn) => {
    return new Promise((resolve) => {
      const off = bus.onEvent('test.toctou', APPROVAL_BUS_TOPICS.REQUESTED, (rec) => {
        if (rec.actionType !== expectedActionType) return;
        off();
        setImmediate(() => {
          mutateFn(rec);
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

  try {
    // Prepare worktree & branch
    const wtPath = path.join(root, 'wt-toctou');
    await gitSvc.createWorktree({
      repoPath: repoDir,
      worktreePath: wtPath,
      branch: 'feat/toctou',
      createBranch: true
    });
    fs.writeFileSync(path.join(wtPath, 'a.txt'), 'v1\n', 'utf8');
    await gitSvc.commit({ repoPath: wtPath, message: 'v1', paths: ['a.txt'] });

    // 1. push TOCTOU: local branch advances while waiting for approval -> GIT_APPROVAL_STALE & remote untouched
    const pushMutate = mutateThenApprove('git.push', (rec) => {
      assert.ok(rec.payload.branchOid);
      fs.writeFileSync(path.join(wtPath, 'sneaky.txt'), 'unapproved commit\n', 'utf8');
      runGit(wtPath, ['add', 'sneaky.txt']);
      runGit(wtPath, ['commit', '-m', 'sneaky commit during approval']);
    });
    await assert.rejects(
      () => gitSvc.push({ repoPath: wtPath, remote: 'origin', branch: 'feat/toctou' }),
      (err) => err.code === 'GIT_APPROVAL_STALE'
    );
    await pushMutate;
    assert.equal(runGit(bareDir, ['branch', '--list']).includes('feat/toctou'), false);

    // 2a. merge TOCTOU: source branch advances while waiting for approval -> GIT_APPROVAL_STALE & main untouched
    const mainBeforeMerge = runGit(repoDir, ['rev-parse', 'HEAD']).trim();
    const mergeSourceMutate = mutateThenApprove('git.merge', (rec) => {
      assert.ok(rec.payload.sourceOid);
      assert.ok(rec.payload.targetOid);
      fs.writeFileSync(path.join(wtPath, 'sneaky2.txt'), 'unapproved merge payload\n', 'utf8');
      runGit(wtPath, ['add', 'sneaky2.txt']);
      runGit(wtPath, ['commit', '-m', 'sneaky source commit']);
    });
    await assert.rejects(
      () => gitSvc.merge({ repoPath: repoDir, sourceBranch: 'feat/toctou', noFf: true }),
      (err) => err.code === 'GIT_APPROVAL_STALE'
    );
    await mergeSourceMutate;
    assert.equal(runGit(repoDir, ['rev-parse', 'HEAD']).trim(), mainBeforeMerge);

    // 2b. merge TOCTOU: target branch advances while waiting for approval -> GIT_APPROVAL_STALE
    const mergeTargetMutate = mutateThenApprove('git.merge', () => {
      fs.writeFileSync(path.join(repoDir, 'main-drift.txt'), 'target moved\n', 'utf8');
      runGit(repoDir, ['add', 'main-drift.txt']);
      runGit(repoDir, ['commit', '-m', 'target drift']);
    });
    await assert.rejects(
      () => gitSvc.merge({ repoPath: repoDir, sourceBranch: 'feat/toctou', noFf: true }),
      (err) => err.code === 'GIT_APPROVAL_STALE'
    );
    await mergeTargetMutate;
    assert.equal(fs.existsSync(path.join(repoDir, 'a.txt')), false);

    // 3a. removeWorktree TOCTOU: clean worktree becomes dirty while waiting for approval -> GIT_APPROVAL_STALE & kept
    const rmCleanMutate = mutateThenApprove('git.removeWorktree', (rec) => {
      assert.equal(rec.payload.dirty, false);
      assert.ok(rec.payload.stateFingerprint);
      fs.writeFileSync(path.join(wtPath, 'unsaved-work.txt'), 'do not delete me\n', 'utf8');
    });
    await assert.rejects(
      () => gitSvc.removeWorktree({ repoPath: repoDir, worktreePath: wtPath }),
      (err) => err.code === 'GIT_APPROVAL_STALE'
    );
    await rmCleanMutate;
    assert.equal(fs.existsSync(wtPath), true);
    assert.equal(fs.existsSync(path.join(wtPath, 'unsaved-work.txt')), true);

    // 3b. removeWorktree(force: true) TOCTOU: additional dirty file written during approval -> GIT_APPROVAL_STALE & kept
    const rmForceMutate = mutateThenApprove('git.removeWorktree', (rec) => {
      assert.equal(rec.payload.dirty, true);
      assert.equal(rec.payload.force, true);
      fs.writeFileSync(path.join(wtPath, 'extra-unsaved.txt'), 'written during approval\n', 'utf8');
    });
    await assert.rejects(
      () => gitSvc.removeWorktree({ repoPath: repoDir, worktreePath: wtPath, force: true }),
      (err) => err.code === 'GIT_APPROVAL_STALE'
    );
    await rmForceMutate;
    assert.equal(fs.existsSync(wtPath), true);
    assert.equal(fs.existsSync(path.join(wtPath, 'extra-unsaved.txt')), true);
  } finally {
    queue.dispose();
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
});

test('removeWorktree 快照完整性 fail-closed：单文件/累计超 5MB 或快照截断时严禁删除且禁止部分恢复', async () => {
  const { root, repoDir } = initTempRepoWithBareRemote();
  const stateDir = makeTempDir('agy-git-snap-');
  const bus = new FourRealmBus();
  const queue = new ApprovalQueue({ bus, defaultTtlMs: 30_000 });
  const gitSvc = new HostGitService({ stateDir, approvalQueue: queue, allowFileProtocol: true });

  const requestedEvents = [];
  const offReq = bus.onEvent('test.snap.listener', APPROVAL_BUS_TOPICS.REQUESTED, (rec) => {
    requestedEvents.push(rec);
  });

  try {
    // 1. Single untracked file > 5MB (6MB large.bin + small.txt): fail-closed before approval & removal
    const wtSinglePath = path.join(root, 'wt-oversize-single');
    await gitSvc.createWorktree({
      repoPath: repoDir,
      worktreePath: wtSinglePath,
      branch: 'feat/oversize-single',
      createBranch: true
    });
    fs.writeFileSync(path.join(wtSinglePath, 'large.bin'), Buffer.alloc(6 * 1024 * 1024, 0x61));
    fs.writeFileSync(path.join(wtSinglePath, 'small.txt'), 'keep me\n', 'utf8');

    const rpBeforeSingle = (await gitSvc.listRecoveryPoints({ repoPath: repoDir })).recoveryPoints.length;
    await assert.rejects(
      () => gitSvc.removeWorktree({ repoPath: repoDir, worktreePath: wtSinglePath, force: true }),
      (err) => err.code === 'GIT_RECOVERY_TOO_LARGE'
    );
    assert.equal(requestedEvents.length, 0);
    assert.equal(fs.existsSync(wtSinglePath), true);
    assert.equal(fs.existsSync(path.join(wtSinglePath, 'large.bin')), true);
    assert.equal(fs.existsSync(path.join(wtSinglePath, 'small.txt')), true);
    assert.equal((await gitSvc.listRecoveryPoints({ repoPath: repoDir })).recoveryPoints.length, rpBeforeSingle);

    // 2. Cumulative untracked files > 5MB (two 3MB files = 6MB): fail-closed, nothing deleted
    const wtCumPath = path.join(root, 'wt-oversize-cum');
    await gitSvc.createWorktree({
      repoPath: repoDir,
      worktreePath: wtCumPath,
      branch: 'feat/oversize-cum',
      createBranch: true
    });
    fs.writeFileSync(path.join(wtCumPath, 'part1.bin'), Buffer.alloc(3 * 1024 * 1024, 0x62));
    fs.writeFileSync(path.join(wtCumPath, 'part2.bin'), Buffer.alloc(3 * 1024 * 1024, 0x63));

    await assert.rejects(
      () => gitSvc.removeWorktree({ repoPath: repoDir, worktreePath: wtCumPath, force: true }),
      (err) => err.code === 'GIT_RECOVERY_TOO_LARGE'
    );
    assert.equal(fs.existsSync(wtCumPath), true);
    assert.equal(fs.existsSync(path.join(wtCumPath, 'part1.bin')), true);
    assert.equal(fs.existsSync(path.join(wtCumPath, 'part2.bin')), true);

    // 3. Oversized tracked diff (> 5MB) caught in _captureWorktreeSnapshot after approval -> fail-closed, worktree kept
    const wtDiffPath = path.join(root, 'wt-oversize-diff');
    await gitSvc.createWorktree({
      repoPath: repoDir,
      worktreePath: wtDiffPath,
      branch: 'feat/oversize-diff',
      createBranch: true
    });
    fs.writeFileSync(path.join(wtDiffPath, 'README.md'), 'x'.repeat(6 * 1024 * 1024) + '\n', 'utf8');

    const offAutoApprove = bus.onEvent('test.snap.approver', APPROVAL_BUS_TOPICS.REQUESTED, (rec) => {
      if (rec.actionType !== 'git.removeWorktree') return;
      setImmediate(() => {
        queue.resolve(rec.approvalId, { decision: 'approved', actor: 'hubert', channel: 'desktop' });
      });
    });
    try {
      const rpBeforeDiff = (await gitSvc.listRecoveryPoints({ repoPath: repoDir })).recoveryPoints.length;
      await assert.rejects(
        () => gitSvc.removeWorktree({ repoPath: repoDir, worktreePath: wtDiffPath, force: true }),
        (err) => err.code === 'GIT_RECOVERY_TOO_LARGE'
      );
      assert.equal(fs.existsSync(wtDiffPath), true);
      assert.equal((await gitSvc.listRecoveryPoints({ repoPath: repoDir })).recoveryPoints.length, rpBeforeDiff);
    } finally {
      offAutoApprove();
    }

    // 4. Defense-in-depth: restoreRecoveryPoint rejects any recovery record flagged untrackedTruncated
    const repoCtx = await gitSvc._resolveRepoContext(repoDir);
    const corruptedRp = gitSvc._saveRecoveryPoint(repoCtx, {
      relPath: '.',
      mode: 'worktree',
      kind: 'worktree-remove',
      scope: 'head',
      applied: true,
      worktreePath: path.join(root, 'wt-corrupted-truncated'),
      branch: 'feat/corrupted',
      untrackedTruncated: true,
      summary: 'Simulated truncated snapshot'
    });
    await assert.rejects(
      () => gitSvc.restoreRecoveryPoint({ repoPath: repoDir, recoveryId: corruptedRp.id }),
      (err) => err.code === 'GIT_RECOVERY_INVALID'
    );
  } finally {
    offReq();
    queue.dispose();
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
});

test('HostGitService: asyncCheckout creates worktree folder immediately via --no-checkout, checks out files in background, and sanitizes progress stderr', async () => {
  const { sanitizeGitErrorOutput } = require('../src/core/git-service');

  // 1. sanitizeGitErrorOutput collapses \r progress spam and produces clean timeout/error messages
  const rawProgressSpam = "Preparing worktree (new branch 'project-workflow')\nUpdating files: 0% (8/1294)\rUpdating files: 1% (13/1294)\rUpdating files: 7% (97/1294)";
  assert.equal(
    sanitizeGitErrorOutput(rawProgressSpam, { killed: true }),
    'Git command timed out while preparing worktree files'
  );
  assert.equal(
    sanitizeGitErrorOutput(`${rawProgressSpam}\nfatal: cannot lock ref 'refs/heads/project-workflow'`, { killed: false }),
    "fatal: cannot lock ref 'refs/heads/project-workflow'"
  );

  const { root, repoDir } = initTempRepoWithBareRemote();
  const stateDir = makeTempDir('agy-git-async-state-');
  try {
    fs.writeFileSync(path.join(repoDir, 'file-a.txt'), 'alpha\n', 'utf8');
    fs.writeFileSync(path.join(repoDir, 'file-b.txt'), 'beta\n', 'utf8');
    runGit(repoDir, ['add', '.']);
    runGit(repoDir, ['commit', '-m', 'add files']);

    const gitSvc = new HostGitService({ stateDir });
    const events = [];
    let resolveDone = null;
    const donePromise = new Promise((resolve) => { resolveDone = resolve; });
    const off = gitSvc.onWorktreeChanged((evt) => {
      events.push(evt);
      if (evt?.action === 'prepare-done' || evt?.action === 'prepare-error') {
        resolveDone?.(evt);
      }
    });

    try {
      const wtPath = path.join(root, 'wt-async-fast');
      const created = await gitSvc.createWorktree({
        repoPath: repoDir,
        worktreePath: wtPath,
        branch: 'feat/async-checkout',
        createBranch: true,
        asyncCheckout: true
      });
      assert.equal(created.ok, true);
      assert.equal(created.created, true);
      assert.equal(created.preparing, true);
      assert.equal(fs.existsSync(created.worktreePath), true, 'Worktree folder must exist immediately');
      assert.equal(fs.existsSync(path.join(created.worktreePath, '.git')), true, '.git link must exist immediately');

      // Wait for background checkout to finish
      const finalEvt = await Promise.race([
        donePromise,
        new Promise((_, reject) => setTimeout(() => reject(new Error('Background checkout timed out')), 10_000))
      ]);
      assert.equal(finalEvt.action, 'prepare-done');
      assert.equal(gitSvc.getWorktreePrepareState(created.worktreePath), null);
      assert.equal(fs.readFileSync(path.join(created.worktreePath, 'file-a.txt'), 'utf8').replace(/\r\n/g, '\n'), 'alpha\n');
      assert.equal(fs.readFileSync(path.join(created.worktreePath, 'file-b.txt'), 'utf8').replace(/\r\n/g, '\n'), 'beta\n');
      assert.equal(runGit(created.worktreePath, ['status', '--porcelain']).trim(), '', 'Checked-out worktree must be clean');
      assert.ok(events.some((e) => e.action === 'create' && e.preparing === true));
    } finally {
      off();
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
});
