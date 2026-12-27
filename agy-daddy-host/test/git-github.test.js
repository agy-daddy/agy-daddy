'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const {
  STATIC_PERMISSIONS,
  HIGH_RISK_PERMISSIONS
} = require('../sdk');
const { getCapabilityPolicy, assertWorkerIpcAllowed } = require('../src/contracts/capability-policy');
const { HostGitService } = require('../src/core/git-service');
const { HostGitHubService } = require('../src/core/github-service');
const { AgyDaddyDaemon } = require('../src/core/daemon');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function initTempGitRepo() {
  const repoDir = makeTempDir('agy-git-repo-');
  const runGit = (args) => execFileSync('git', ['-C', repoDir, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test User',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test User',
      GIT_COMMITTER_EMAIL: 'test@example.com'
    }
  });
  runGit(['init']);
  const lines = [];
  for (let i = 1; i <= 30; i++) {
    lines.push(`line ${i}`);
  }
  fs.writeFileSync(path.join(repoDir, 'app.txt'), `${lines.join('\n')}\n`, 'utf8');
  runGit(['add', 'app.txt']);
  runGit(['commit', '-m', 'initial commit']);
  return { repoDir, runGit };
}

test('Capability policy: git:* 与 github:* 纳入能力表与 IPC 门禁', () => {
  for (const perm of ['git:read', 'git:write', 'github:read', 'github:write']) {
    assert.ok(STATIC_PERMISSIONS.includes(perm), `${perm} in STATIC_PERMISSIONS`);
    const policy = getCapabilityPolicy(perm);
    assert.ok(policy, `${perm} policy exists`);
    assert.equal(policy.enforcement, 'host-api-enforced');
  }
  assert.ok(HIGH_RISK_PERMISSIONS.includes('git:write'));
  assert.ok(HIGH_RISK_PERMISSIONS.includes('github:write'));

  assert.throws(
    () => assertWorkerIpcAllowed('git:accept', 'T1', ['git:read']),
    /PERMISSION_DENIED/
  );
  assert.throws(
    () => assertWorkerIpcAllowed('github:reviewPull', 'T1', ['github:read']),
    /PERMISSION_DENIED/
  );
  assert.equal(assertWorkerIpcAllowed('git:accept', 'T1', ['git:write']).requiredPermission, 'git:write');
  assert.equal(assertWorkerIpcAllowed('github:reviewPull', 'T1', ['github:write']).requiredPermission, 'github:write');
});

test('HostGitService: 按 hunk 接受一部分、回退一部分，自动留恢复点并可恢复', async () => {
  const { repoDir, runGit } = initTempGitRepo();
  const stateDir = makeTempDir('agy-git-state-');
  try {
    const svc = new HostGitService({ stateDir });

    // Modify two distant lines so git produces 2 distinct hunks
    const filePath = path.join(repoDir, 'app.txt');
    const lines = fs.readFileSync(filePath, 'utf8').split('\n');
    lines[1] = 'line 2 EDITED BY AGENT (ACCEPT)';
    lines[24] = 'line 25 EDITED BY AGENT (REJECT)';
    fs.writeFileSync(filePath, lines.join('\n'), 'utf8');

    // Also add an untracked file
    fs.writeFileSync(path.join(repoDir, 'temp-note.txt'), 'agent untracked note\n', 'utf8');

    const status = await svc.getStatus({ repoPath: repoDir });
    assert.equal(status.ok, true);
    assert.equal(status.dirty, true);
    assert.equal(status.counts.unstaged, 1);
    assert.equal(status.counts.untracked, 1);

    const diff = await svc.getDiff({ repoPath: repoDir, filePath: 'app.txt', scope: 'unstaged' });
    assert.equal(diff.files.length, 1);
    assert.equal(diff.files[0].hunks.length, 2);

    // Accept hunk 0 (stages hunk 0)
    const acceptRes = await svc.accept({
      repoPath: repoDir,
      filePath: 'app.txt',
      hunkIndex: 0,
      hunkHeader: diff.files[0].hunks[0].header
    });
    assert.equal(acceptRes.ok, true);
    assert.equal(acceptRes.accepted, true);

    const unstagedAfterAccept = runGit(['diff', '--', 'app.txt']);
    assert.ok(!unstagedAfterAccept.includes('line 2 EDITED BY AGENT (ACCEPT)'));
    assert.ok(unstagedAfterAccept.includes('line 25 EDITED BY AGENT (REJECT)'));

    const stagedAfterAccept = runGit(['diff', '--cached', '--', 'app.txt']);
    assert.ok(stagedAfterAccept.includes('line 2 EDITED BY AGENT (ACCEPT)'));

    // Reject remaining hunk (now index 0 in unstaged diff)
    const diffAfterAccept = await svc.getDiff({ repoPath: repoDir, filePath: 'app.txt', scope: 'unstaged' });
    assert.equal(diffAfterAccept.files[0].hunks.length, 1);

    const rejectRes = await svc.reject({
      repoPath: repoDir,
      filePath: 'app.txt',
      hunkIndex: 0,
      hunkHeader: diffAfterAccept.files[0].hunks[0].header,
      reason: 'reject unwanted agent edit'
    });
    assert.equal(rejectRes.ok, true);
    assert.equal(rejectRes.reverted, true);
    assert.ok(rejectRes.recoveryPoint.id);

    // Unstaged diff is now clean!
    assert.equal(runGit(['diff', '--', 'app.txt']).trim(), '');

    // List recovery points and restore
    const listRes = await svc.listRecoveryPoints({ repoPath: repoDir });
    assert.equal(listRes.recoveryPoints.length, 1);
    assert.equal(listRes.recoveryPoints[0].id, rejectRes.recoveryPoint.id);

    const restoreRes = await svc.restoreRecoveryPoint({
      repoPath: repoDir,
      recoveryId: rejectRes.recoveryPoint.id
    });
    assert.equal(restoreRes.ok, true);
    assert.equal(restoreRes.restored, true);

    const unstagedAfterRestore = runGit(['diff', '--', 'app.txt']);
    assert.ok(unstagedAfterRestore.includes('line 25 EDITED BY AGENT (REJECT)'));

    // Test untracked file reject + restore
    const rejectUntracked = await svc.reject({ repoPath: repoDir, filePath: 'temp-note.txt' });
    assert.equal(rejectUntracked.reverted, true);
    assert.equal(fs.existsSync(path.join(repoDir, 'temp-note.txt')), false);

    await svc.restoreRecoveryPoint({ repoPath: repoDir, recoveryId: rejectUntracked.recoveryPoint.id });
    assert.equal(fs.existsSync(path.join(repoDir, 'temp-note.txt')), true);
    assert.equal(fs.readFileSync(path.join(repoDir, 'temp-note.txt'), 'utf8'), 'agent untracked note\n');
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
});

test('HostGitHubService: 读取 issue/PR/diff 与写操作，并对错误中的 token 脱敏', async () => {
  const calls = [];
  const ghSvc = new HostGitHubService({
    execGhFn: async (args) => {
      calls.push({ type: 'exec', args });
      if (args[0] === 'repo') {
        return { ok: true, stdout: JSON.stringify({ nameWithOwner: 'agy-daddy/agy-daddy', url: 'https://github.com/agy-daddy/agy-daddy' }), stderr: '' };
      }
      if (args[0] === 'issue' && args[1] === 'list') {
        return { ok: true, stdout: JSON.stringify([{ number: 41, title: 'Git base', state: 'OPEN', url: 'https://github.com/agy-daddy/agy-daddy/issues/41' }]), stderr: '' };
      }
      if (args[0] === 'pr' && args[1] === 'diff') {
        return {
          ok: true,
          stdout: 'diff --git a/foo.js b/foo.js\n--- a/foo.js\n+++ b/foo.js\n@@ -1,1 +1,2 @@\n const a = 1;\n+const b = 2;\n',
          stderr: ''
        };
      }
      if (args[0] === 'pr' && args[1] === 'list') {
        return { ok: false, code: 1, stdout: '', stderr: 'error using token ghp_1234567890abcdef1234567890abcdef1234' };
      }
      return { ok: true, stdout: '{}', stderr: '' };
    },
    execGhStdinFn: async (args, stdin) => {
      calls.push({ type: 'stdin', args, stdin });
      return { ok: true, stdout: 'https://github.com/agy-daddy/agy-daddy/pull/99#issuecomment-1\n', stderr: '' };
    }
  });

  const info = await ghSvc.getRepoInfo({ repo: 'agy-daddy/agy-daddy' });
  assert.equal(info.repo.nameWithOwner, 'agy-daddy/agy-daddy');

  const issues = await ghSvc.listIssues({ repo: 'agy-daddy/agy-daddy' });
  assert.equal(issues.issues.length, 1);
  assert.equal(issues.issues[0].number, 41);

  const prDiff = await ghSvc.getPullDiff({ repo: 'agy-daddy/agy-daddy', number: 99 });
  assert.equal(prDiff.files.length, 1);
  assert.equal(prDiff.files[0].hunks.length, 1);

  const commentRes = await ghSvc.commentPull({ repo: 'agy-daddy/agy-daddy', number: 99, body: 'LGTM' });
  assert.equal(commentRes.ok, true);

  await assert.rejects(
    () => ghSvc.listPulls({ repo: 'agy-daddy/agy-daddy' }),
    (err) => {
      assert.ok(!err.message.includes('ghp_1234567890abcdef1234567890abcdef1234'));
      assert.ok(err.message.includes('<REDACTED>'));
      return true;
    }
  );
});

test('未授予 capability 的插件调用 Git / GitHub 写接口被拒绝并记入审计', async () => {
  const stateDir = makeTempDir('agy-git-perm-');
  const pluginsDir = makeTempDir('agy-git-plugins-');
  const { repoDir } = initTempGitRepo();
  const daemon = new AgyDaddyDaemon({ stateDir, pluginsDir });
  try {
    const manifest = {
      schemaVersion: 1,
      id: 'third.readonly-git',
      publisher: 'third',
      version: '1.0.0',
      displayName: 'Readonly Git',
      engines: { agyDaddy: '^1.0.0' },
      permissions: ['git:read', 'github:read']
    };
    const hostApi = daemon.buildInProcessHostApi(
      manifest.id,
      manifest,
      { trustLevel: 'T2', granted: ['git:read', 'github:read'] }
    );

    const status = await hostApi.git.getStatus({ repoPath: repoDir });
    assert.equal(status.ok, true);

    await assert.rejects(
      () => hostApi.git.accept({ repoPath: repoDir, filePath: 'app.txt' }),
      /PERMISSION_DENIED/
    );
    await assert.rejects(
      () => hostApi.git.reject({ repoPath: repoDir, filePath: 'app.txt' }),
      /PERMISSION_DENIED/
    );
    await assert.rejects(
      () => hostApi.github.commentPull({ repo: 'agy-daddy/agy-daddy', number: 1, body: 'hi' }),
      /PERMISSION_DENIED/
    );
    await assert.rejects(
      () => hostApi.github.reviewPull({ repo: 'agy-daddy/agy-daddy', number: 1, event: 'approve' }),
      /PERMISSION_DENIED/
    );

    const audit = daemon.auditLogger.query({ pluginId: 'third.readonly-git', outcome: 'denied' });
    assert.ok(audit.items.length >= 4);
    assert.ok(audit.items.some((e) => e.capability === 'git:write' && e.action === 'accept'));
    assert.ok(audit.items.some((e) => e.capability === 'github:write' && e.action === 'reviewPull'));
  } finally {
    fs.rmSync(stateDir, { recursive: true, force: true });
    fs.rmSync(pluginsDir, { recursive: true, force: true });
    fs.rmSync(repoDir, { recursive: true, force: true });
  }
});

test("HostGitHubService mergePull with requireChecksPassing=true fails closed on failing/pending/unknown before ApprovalQueue", async (t) => {
  const { ApprovalQueue } = require("../src/core/approval-queue");
  const { HostGitHubService } = require("../src/core/github-service");
  const queue = new ApprovalQueue();
  t.after(() => queue.dispose());

  let checksReturn = { ok: true, stdout: JSON.stringify([{ name: "ci", bucket: "fail", state: "FAILURE" }]), stderr: "" };
  let mergeInvoked = 0;
  let approvalRequested = 0;
  const origReq = queue.requestAndWait.bind(queue);
  queue.requestAndWait = async (...args) => {
    approvalRequested += 1;
    const p = origReq(...args);
    const list = queue.list({ status: "pending" });
    if (list.length > 0) queue.resolve(list[0].approvalId, { decision: "approved", actor: "tester" });
    return p;
  };

  const svc = new HostGitHubService({
    approvalQueue: queue,
    execGhFn: async (args) => {
      if (args[0] === "pr" && args[1] === "view") {
        return { ok: true, stdout: JSON.stringify({ number: 5, title: "Gate test", baseRefName: "main", headRefName: "feat/g" }), stderr: "" };
      }
      if (args[0] === "pr" && args[1] === "checks") return checksReturn;
      if (args[0] === "pr" && args[1] === "merge") { mergeInvoked += 1; return { ok: true, stdout: "merged", stderr: "" }; }
      return { ok: true, stdout: "{}", stderr: "" };
    }
  });

  await assert.rejects(() => svc.mergePull({ repo: "agy-daddy/agy-daddy", number: 5, requireChecksPassing: true }), (err) => err.code === "GITHUB_CI_NOT_PASSING");
  assert.equal(approvalRequested, 0);
  assert.equal(mergeInvoked, 0);

  checksReturn = { ok: true, stdout: JSON.stringify([{ name: "ci", bucket: "pending", state: "IN_PROGRESS" }]), stderr: "" };
  await assert.rejects(() => svc.mergePull({ repo: "agy-daddy/agy-daddy", number: 5, requireChecksPassing: true }), (err) => err.code === "GITHUB_CI_NOT_PASSING");
  assert.equal(approvalRequested, 0);

  checksReturn = { ok: false, stdout: "", stderr: "network error" };
  await assert.rejects(() => svc.mergePull({ repo: "agy-daddy/agy-daddy", number: 5, requireChecksPassing: true }), (err) => err.code === "GITHUB_CI_NOT_PASSING");
  assert.equal(approvalRequested, 0);

  checksReturn = { ok: true, stdout: JSON.stringify([{ name: "ci", bucket: "pass", state: "SUCCESS" }]), stderr: "" };
  const merged = await svc.mergePull({ repo: "agy-daddy/agy-daddy", number: 5, requireChecksPassing: true });
  assert.equal(merged.merged, true);
  assert.equal(approvalRequested, 1);
  assert.equal(mergeInvoked, 1);
});
