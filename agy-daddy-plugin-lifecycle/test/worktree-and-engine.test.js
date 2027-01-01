'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { ApprovalQueue } = require('../../agy-daddy-host/src/core/approval-queue');
const { HostGitService } = require('../../agy-daddy-host/src/core/git-service');
const { LifecycleEngine } = require('../src/lifecycle-engine');

function setupGitRepoWithBareRemote(remoteOriginUrl = '') {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-lc-wt-'));
  const bareDir = path.join(baseDir, 'bare.git');
  const repoDir = path.join(baseDir, 'repo');

  execFileSync('git', ['init', '--bare', '-b', 'main', bareDir], { stdio: 'ignore' });
  execFileSync('git', ['init', '-b', 'main', repoDir], { stdio: 'ignore' });
  execFileSync('git', ['-C', repoDir, 'config', 'user.email', 'test@example.com'], { stdio: 'ignore' });
  execFileSync('git', ['-C', repoDir, 'config', 'user.name', 'Test User'], { stdio: 'ignore' });

  fs.mkdirSync(path.join(repoDir, '.github'), { recursive: true });
  fs.writeFileSync(path.join(repoDir, 'README.md'), '# demo\n', 'utf8');
  fs.writeFileSync(path.join(repoDir, '.gitignore'), 'node_modules/\n', 'utf8');
  fs.writeFileSync(path.join(repoDir, '.github', 'PULL_REQUEST_TEMPLATE.md'), '## Changes\n- ...', 'utf8');

  execFileSync('git', ['-C', repoDir, 'add', '.'], { stdio: 'ignore' });
  execFileSync('git', ['-C', repoDir, 'commit', '-m', 'init'], { stdio: 'ignore' });
  execFileSync('git', ['-C', repoDir, 'remote', 'add', 'bare', bareDir], { stdio: 'ignore' });
  execFileSync('git', ['-C', repoDir, 'push', '-u', 'bare', 'main'], { stdio: 'ignore' });
  if (remoteOriginUrl) {
    execFileSync('git', ['-C', repoDir, 'remote', 'add', 'origin', remoteOriginUrl], { stdio: 'ignore' });
  }
  return { baseDir, repoDir, bareDir };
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

test('Worktree derivation is idempotent, writes CURRENT_TASK.md, excludes via .git/info/exclude, and keeps git status clean', async (t) => {
  const { baseDir, repoDir } = setupGitRepoWithBareRemote('https://github.com/agy-daddy/demo.git');
  const queue = new ApprovalQueue();
  const gitService = new HostGitService({ approvalQueue: queue, recoveryDir: path.join(baseDir, 'recovery'), allowFileProtocol: true });

  t.after(() => {
    queue.dispose();
    fs.rmSync(baseDir, { recursive: true, force: true });
  });

  const scopedGit = gitService.createScopedApi('agy-daddy.lifecycle', {
    permissions: ['git:read', 'git:write']
  });

  const githubCalls = [];
  const host = {
    git: scopedGit,
    approvals: queue.createScopedApi('agy-daddy.lifecycle', { permissions: ['approvals:request'], trustLevel: 'T0' }),
    services: {
      async call(svc, method, args) {
        assert.ok(Array.isArray(args), 'services.call args must be an array');
        const params = args[0] || {};
        githubCalls.push({ svc, method, params });
        if (method === 'getIssue') {
          return {
            ok: true,
            value: {
              ok: true,
              issue: {
                number: 17,
                title: 'Add lifecycle engine',
                body: 'Full details for issue 17',
                state: 'open',
                url: 'https://github.com/agy-daddy/demo/issues/17'
              }
            }
          };
        }
        if (method === 'listIssues') {
          return {
            ok: true,
            value: {
              ok: true,
              issues: [{ number: 17, title: 'Add lifecycle engine', state: 'open' }]
            }
          };
        }
        if (method === 'listPulls') {
          return { ok: true, value: { ok: true, pulls: [] } };
        }
        if (method === 'createPull') {
          return { ok: true, value: { ok: true, pull: { number: 99, state: 'open', headRefName: params.head, title: params.title, body: params.body } } };
        }
        if (method === 'mergePull') {
          return { ok: true, value: { ok: true, merged: true, number: params.number } };
        }
        return { ok: true, value: { ok: true } };
      }
    }
  };

  const engine = new LifecycleEngine({ host });
  t.after(async () => engine.dispose());

  // 1. Derive worktree first time
  const wt1 = await engine.deriveWorktree({ repoPath: repoDir, taskId: '#17' });
  assert.equal(wt1.ok, true);
  assert.equal(wt1.reused, false);
  assert.equal(wt1.branch, 'feat/issue-17');
  assert.ok(fs.existsSync(wt1.contextFilePath));

  const taskMd = fs.readFileSync(wt1.contextFilePath, 'utf8');
  assert.ok(taskMd.includes('taskId: "#17"'));
  assert.ok(taskMd.includes('Full details for issue 17'));

  // .git/info/exclude updated, .gitignore untouched, git status --porcelain empty
  const excludeText = fs.readFileSync(wt1.excludePath, 'utf8');
  assert.ok(excludeText.includes('.agents/CURRENT_TASK.md'));
  assert.equal(
    fs.readFileSync(path.join(wt1.worktreePath, '.gitignore'), 'utf8').replace(/\r\n/g, '\n'),
    'node_modules/\n'
  );
  const porcelain = execFileSync('git', ['-C', wt1.worktreePath, 'status', '--porcelain'], { encoding: 'utf8' });
  assert.equal(porcelain.trim(), '');

  // 2. Re-trigger deriveWorktree -> idempotent reuse
  const wt2 = await engine.deriveWorktree({ repoPath: repoDir, taskId: '#17' });
  assert.equal(wt2.reused, true);
  assert.equal(fs.realpathSync(wt2.worktreePath), fs.realpathSync(wt1.worktreePath));

  // 3. Stage should now be Work
  const list1 = await engine.listTasks({ repoPath: repoDir });
  assert.equal(list1.tasks[0].stage, 'Work');

  // 4. Write a file in worktree -> submitForReview commits it
  fs.writeFileSync(path.join(wt1.worktreePath, 'feature.txt'), 'hello\n', 'utf8');
  const listDirty = await engine.listTasks({ repoPath: repoDir });
  assert.equal(listDirty.tasks[0].stage, 'Review');

  const submitRes = await engine.submitForReview({
    repoPath: repoDir,
    taskId: '#17',
    message: 'feat: implement #17'
  });
  assert.equal(submitRes.ok, true);

  // 5. Rejects forbidden bypass flags
  await assert.rejects(
    () => engine.createPullRequest({ repoPath: repoDir, taskId: '#17', noVerify: true }),
    (err) => err.code === 'FORBIDDEN_BYPASS_FLAG'
  );

  // 6. Push (ApprovalQueue) + createPull (reads PR template + fills Refs #17 by default)
  // Point origin to bareDir for push test while keeping github remote name or using bare remote
  execFileSync('git', ['-C', wt1.worktreePath, 'remote', 'set-url', 'origin', execFileSync('git', ['-C', repoDir, 'remote', 'get-url', 'bare'], { encoding: 'utf8' }).trim()], { stdio: 'ignore' });
  // Re-add github remote as upstream so detectGitHubRemote still sees github.com
  execFileSync('git', ['-C', repoDir, 'remote', 'add', 'github', 'https://github.com/agy-daddy/demo.git'], { stdio: 'ignore' });

  const prPromise = engine.createPullRequest({
    repoPath: repoDir,
    taskId: '#17',
    worktreePath: wt1.worktreePath
  });
  const pendingPush = await waitForPending(queue, 1);
  assert.equal(pendingPush.length, 1);
  assert.equal(pendingPush[0].actionType, 'git.push');
  queue.resolve(pendingPush[0].approvalId, { decision: 'approved', actor: 'hubert' });

  const prRes = await prPromise;
  assert.equal(prRes.ok, true);
  assert.equal(prRes.pull.number, 99);
  assert.ok(prRes.pull.body.includes('## Changes'));
  assert.ok(prRes.pull.body.includes('Refs #17'));
  assert.ok(!prRes.pull.body.includes('Closes #17'));

  // 7. mergePull delegates to github service + optional removeWorktree (ApprovalQueue)
  const mergePromise = engine.mergePull({
    repoPath: repoDir,
    number: 99,
    cleanupWorktree: true,
    worktreePath: wt1.worktreePath,
    taskId: '#17'
  });
  const pendingRm = await waitForPending(queue, 1);
  assert.equal(pendingRm.length, 1);
  assert.equal(pendingRm[0].actionType, 'git.removeWorktree');
  queue.resolve(pendingRm[0].approvalId, { decision: 'approved', actor: 'hubert' });

  const mergeRes = await mergePromise;
  assert.equal(mergeRes.ok, true);
  assert.equal(mergeRes.merge.merged, true);
  assert.equal(fs.existsSync(wt1.worktreePath), false);
});

test('Worktree derivation keeps .gitignore untouched and git status clean under core.autocrlf=true', async (t) => {
  const { baseDir, repoDir } = setupGitRepoWithBareRemote('https://github.com/agy-daddy/demo.git');
  execFileSync('git', ['-C', repoDir, 'config', 'core.autocrlf', 'true'], { stdio: 'ignore' });

  const queue = new ApprovalQueue();
  const gitService = new HostGitService({ approvalQueue: queue, recoveryDir: path.join(baseDir, 'recovery'), allowFileProtocol: true });

  t.after(() => {
    queue.dispose();
    fs.rmSync(baseDir, { recursive: true, force: true });
  });

  const host = {
    git: gitService.createScopedApi('agy-daddy.lifecycle', { permissions: ['git:read', 'git:write'] }),
    approvals: queue.createScopedApi('agy-daddy.lifecycle', { permissions: ['approvals:request'], trustLevel: 'T0' }),
    services: {
      async call(_svc, method) {
        if (method === 'getIssue') {
          return { ok: true, issue: { number: 21, title: 'CRLF check', body: 'Win test', state: 'open' } };
        }
        return { ok: true };
      }
    }
  };

  const engine = new LifecycleEngine({ host });
  t.after(async () => engine.dispose());

  const wt = await engine.deriveWorktree({ repoPath: repoDir, taskId: '#21' });
  assert.equal(wt.ok, true);
  const gitignoreText = fs.readFileSync(path.join(wt.worktreePath, '.gitignore'), 'utf8');
  assert.equal(gitignoreText.replace(/\r\n/g, '\n'), 'node_modules/\n');
  assert.equal(gitignoreText.includes('CURRENT_TASK.md'), false);
  const porcelain = execFileSync('git', ['-C', wt.worktreePath, 'status', '--porcelain'], { encoding: 'utf8' });
  assert.equal(porcelain.trim(), '');
});

test('createPullRequest respects autoCloseIssue setting/override (Refs #N vs Closes #N) and mergePull passes mergeMethod', async (t) => {
  const { baseDir, repoDir } = setupGitRepoWithBareRemote('https://github.com/agy-daddy/demo.git');
  const queue = new ApprovalQueue();
  const gitService = new HostGitService({ approvalQueue: queue, recoveryDir: path.join(baseDir, 'recovery'), allowFileProtocol: true });

  t.after(() => {
    queue.dispose();
    fs.rmSync(baseDir, { recursive: true, force: true });
  });

  const capturedCalls = [];
  const host = {
    git: {
      ...gitService.createScopedApi('agy-daddy.lifecycle', { permissions: ['git:read', 'git:write'] }),
      async push() { return { ok: true }; }
    },
    approvals: queue.createScopedApi('agy-daddy.lifecycle', { permissions: ['approvals:request'], trustLevel: 'T0' }),
    services: {
      async call(_svc, method, args) {
        assert.ok(Array.isArray(args), 'services.call args must be an array');
        const params = args[0] || {};
        capturedCalls.push({ method, params });
        if (method === 'getIssue') {
          return { ok: true, value: { ok: true, issue: { number: 42, title: 'Keep open until verified', body: 'details', state: 'open' } } };
        }
        if (method === 'createPull') {
          return { ok: true, value: { ok: true, pull: { number: 100, body: params.body } } };
        }
        if (method === 'mergePull') {
          return { ok: true, value: { ok: true, merged: true, mergeMethod: params.mergeMethod } };
        }
        return { ok: true, value: { ok: true } };
      }
    }
  };

  const engine = new LifecycleEngine({ host });
  t.after(async () => engine.dispose());

  // 1. Default autoCloseIssue=false -> Refs #42 (no Closes #42)
  const prDefault = await engine.createPullRequest({ repoPath: repoDir, taskId: '#42', body: 'Initial body' });
  assert.match(prDefault.pull.body, /Refs #42/);
  assert.doesNotMatch(prDefault.pull.body, /Closes #42/);

  // 2. Per-call override autoCloseIssue=true -> Closes #42
  const prCloses = await engine.createPullRequest({ repoPath: repoDir, taskId: '#42', body: 'Auto close', autoCloseIssue: true });
  assert.match(prCloses.pull.body, /Closes #42/);
  assert.doesNotMatch(prCloses.pull.body, /Refs #42/);

  // 3. Plugin setting autoCloseIssue=true -> Closes #42; switching back to false neutralizes existing closing keywords while preserving original targets
  engine.applySettings({ autoCloseIssue: true });
  const prSettingOn = await engine.createPullRequest({ repoPath: repoDir, taskId: '#42', body: 'Setting on' });
  assert.match(prSettingOn.pull.body, /Closes #42/);

  engine.applySettings({ autoCloseIssue: false });
  const prSettingOff = await engine.createPullRequest({
    repoPath: repoDir,
    taskId: '#42',
    body: 'Setting off\n\nFixes #42\nCloses: #42\nResolves other-org/other-repo#42\nFixes https://github.com/other-org/other-repo/issues/42#issuecomment-99'
  });
  assert.match(prSettingOff.pull.body, /Refs #42/);
  assert.match(prSettingOff.pull.body, /Refs other-org\/other-repo#42/);
  assert.match(prSettingOff.pull.body, /Refs https:\/\/github\.com\/other-org\/other-repo\/issues\/42#issuecomment-99/);
  assert.doesNotMatch(
    prSettingOff.pull.body,
    /\b(?:close|closes|closed|fix|fixes|fixed|resolve|resolves|resolved)\s*:?\s*(?:[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+#42|https?:\/\/github\.com\/[^\s/]+\/[^\s/]+\/issues\/42|#42)\b/i
  );

  // Foreign-only reference must still append current-repo Refs #42
  const prForeignOnly = await engine.createPullRequest({
    repoPath: repoDir,
    taskId: '#42',
    body: 'Fixes other-org/other-repo#42'
  });
  assert.match(prForeignOnly.pull.body, /Refs other-org\/other-repo#42/);
  assert.match(prForeignOnly.pull.body, /(?:^|\n)Refs #42$/m);

  // 4. mergePull forwards legacy `method` and explicit `mergeMethod` as `mergeMethod`
  await engine.mergePull({ repoPath: repoDir, number: 100, method: 'squash' });
  await engine.mergePull({ repoPath: repoDir, number: 101, mergeMethod: 'rebase' });
  const mergeCalls = capturedCalls.filter((c) => c.method === 'mergePull');
  assert.equal(mergeCalls.length, 2);
  assert.equal(mergeCalls[0].params.mergeMethod, 'squash');
  assert.equal('method' in mergeCalls[0].params, false);
  assert.equal(mergeCalls[1].params.mergeMethod, 'rebase');
});

test('deriveTaskStage transitions merged PR with open GitHub issue to Verify, and closed issue to Done', () => {
  const { deriveTaskStage } = require('../src/lifecycle-engine');
  assert.equal(
    deriveTaskStage({ source: 'github', state: 'open' }, { pull: { state: 'merged', merged: true } }),
    'Verify'
  );
  assert.equal(
    deriveTaskStage({ source: 'github', state: 'closed' }, { pull: { state: 'merged', merged: true } }),
    'Done'
  );
  assert.equal(
    deriveTaskStage({ source: 'local', state: 'open' }, { pull: { state: 'merged', merged: true } }),
    'Done'
  );
});

test('LifecycleEngine mergePull forwards requireChecksPassing from settings or call override', async (t) => {
  const { baseDir, repoDir } = setupGitRepoWithBareRemote('https://github.com/agy-daddy/demo.git');
  t.after(() => fs.rmSync(baseDir, { recursive: true, force: true }));

  const mergeCalls = [];
  const host = {
    services: {
      async call(_svc, method, args) {
        assert.ok(Array.isArray(args), 'services.call args must be an array');
        const params = args[0] || {};
        if (method === 'mergePull') {
          mergeCalls.push(params);
          return { ok: true, value: { ok: true, merged: true } };
        }
        return { ok: true, value: { ok: true } };
      }
    }
  };
  const engine = new LifecycleEngine({ host });
  t.after(async () => engine.dispose());

  await engine.mergePull({ repoPath: repoDir, number: 1 });
  assert.equal(Boolean(mergeCalls[0].requireChecksPassing), false);

  engine.applySettings({ requireChecksPassing: true });
  await engine.mergePull({ repoPath: repoDir, number: 2 });
  assert.equal(mergeCalls[1].requireChecksPassing, true);

  await engine.mergePull({ repoPath: repoDir, number: 3, requireChecksPassing: false });
  assert.equal(Boolean(mergeCalls[2].requireChecksPassing), false);
});
