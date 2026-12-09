'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { createMockDocument, createMockElement } = require('../../agy-daddy-host/sdk');
const { FourRealmBus } = require('../../agy-daddy-host/src/core/bus');
const { ApprovalQueue, APPROVAL_BUS_TOPICS } = require('../../agy-daddy-host/src/core/approval-queue');
const { HostGitService } = require('../../agy-daddy-host/src/core/git-service');
const { activate, deactivate } = require('../src/node');
const { mountGitReviewPanel } = require('../src/ui/git-review-panel');
const { createGitDeliveryBar } = require('../src/ui/git-delivery-bar');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function runGit(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com'
    }
  });
}

test('viewer node.js: /git/commit(stagedOnly), /git/push(ApprovalQueue), /git/delivery-state 正常工作', async () => {
  const root = makeTempDir('agy-viewer-git-');
  const bareDir = path.join(root, 'remote.git');
  const repoDir = path.join(root, 'repo');
  const stateDir = makeTempDir('agy-viewer-state-');

  const bus = new FourRealmBus();
  const queue = new ApprovalQueue({ bus, defaultTtlMs: 30_000 });

  try {
    execFileSync('git', ['init', '--bare', bareDir], { encoding: 'utf8' });
    fs.mkdirSync(repoDir, { recursive: true });
    runGit(repoDir, ['init', '-b', 'main']);
    runGit(repoDir, ['config', 'user.name', 'Test']);
    runGit(repoDir, ['config', 'user.email', 'test@example.com']);
    fs.writeFileSync(path.join(repoDir, 'a.txt'), 'line1\nline2\n', 'utf8');
    fs.writeFileSync(path.join(repoDir, 'b.txt'), 'b1\n', 'utf8');
    runGit(repoDir, ['add', 'a.txt', 'b.txt']);
    runGit(repoDir, ['commit', '-m', 'init']);
    runGit(repoDir, ['remote', 'add', 'origin', bareDir]);
    runGit(repoDir, ['push', '-u', 'origin', 'main']);

    // Stage only a.txt, leave b.txt unstaged
    fs.writeFileSync(path.join(repoDir, 'a.txt'), 'line1\nline2 staged\n', 'utf8');
    runGit(repoDir, ['add', 'a.txt']);
    fs.writeFileSync(path.join(repoDir, 'b.txt'), 'b1 unstaged\n', 'utf8');

    const gitSvc = new HostGitService({ stateDir, approvalQueue: queue, allowFileProtocol: true });
    const routes = new Map();
    const fakeHost = {
      settings: {
        get: () => ({ enabled: false, allowedRoots: [repoDir] }),
        onChange: () => () => {}
      },
      bridge: {
        registerRoute: async (p, fn) => {
          routes.set(p, fn);
          return () => routes.delete(p);
        }
      },
      services: { provide: async () => () => {} },
      commands: { register: async () => () => {} },
      events: { emit: () => {}, on: () => () => {} },
      state: { set: () => {}, get: () => null },
      git: gitSvc.createScopedApi('agy-daddy.viewer', { permissions: ['git:read', 'git:write'] }),
      github: {
        getRepoInfo: async () => ({ ok: true, repo: { nameWithOwner: 'agy-daddy/agy-daddy' } }),
        createPull: async () => ({ ok: true, url: 'https://github.com/agy-daddy/agy-daddy/pull/1', number: 1, draft: false })
      }
    };

    await activate(fakeHost);

    // Reject unsafe options
    const badOpt = await routes.get('/git/commit')({ repoPath: repoDir, message: 'feat: bad', amend: true });
    assert.equal(badOpt.ok, false);
    assert.equal(badOpt.errorCode, 'GIT_UNSAFE_OPTION');

    // Commit strictly stagedOnly: b.txt must remain unstaged!
    const commitRes = await routes.get('/git/commit')({ repoPath: repoDir, message: 'feat(viewer): stage only a.txt' });
    assert.equal(commitRes.ok, true);
    assert.ok(commitRes.recoveryPointId);

    const statusAfter = await routes.get('/git/delivery-state')({ repoPath: repoDir });
    assert.equal(statusAfter.ok, true);
    assert.equal(statusAfter.counts.staged, 0);
    assert.equal(statusAfter.counts.unstaged, 1);
    assert.equal(statusAfter.ahead, 1);
    assert.equal(statusAfter.hasUpstream, true);
    assert.equal(statusAfter.hasGithubRemote, false);

    // Push rejected via ApprovalQueue
    const offReject = bus.onEvent('test.reject', APPROVAL_BUS_TOPICS.REQUESTED, (evt) => {
      const id = evt?.approvalId || evt?.payload?.approvalId || evt?.id;
      if (id) queue.resolve(id, { decision: 'rejected', reason: 'no' });
    });
    const pushRejected = await routes.get('/git/push')({ repoPath: repoDir, branch: 'main' });
    offReject();
    assert.equal(pushRejected.ok, false);
    assert.equal(pushRejected.errorCode, 'APPROVAL_REJECTED');

    // Push expired via ApprovalQueue
    const pushExpired = await routes.get('/git/push')({ repoPath: repoDir, branch: 'main', approvalTimeoutMs: 40 });
    assert.equal(pushExpired.ok, false);
    assert.equal(pushExpired.errorCode, 'APPROVAL_EXPIRED');

    // Push approved via ApprovalQueue
    const offApprove = bus.onEvent('test.approve', APPROVAL_BUS_TOPICS.REQUESTED, (evt) => {
      const id = evt?.approvalId || evt?.payload?.approvalId || evt?.id;
      if (id) queue.resolve(id, { decision: 'approved' });
    });
    const pushOk = await routes.get('/git/push')({ repoPath: repoDir, branch: 'main' });
    offApprove();
    assert.equal(pushOk.ok, true);
    assert.equal(pushOk.pushed, true);
  } finally {
    queue.dispose();
    await deactivate();
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
});

test('viewer node.js: /git/commit-message/generate 支持 2C LLM 成功路径与 401/失败自动回退 2A', async () => {
  const routes = new Map();
  let rpcBehavior = 'success';
  let modelCallCount = 0;

  const fakeHost = {
    settings: {
      get: () => ({ enabled: false, allowedRoots: ['/tmp/repo'] }),
      onChange: () => () => {}
    },
    bridge: {
      registerRoute: async (p, fn) => {
        routes.set(p, fn);
        return () => routes.delete(p);
      }
    },
    services: {
      provide: async () => () => {},
      call: async () => ({ ok: false, skipped: true })
    },
    commands: { register: async () => () => {} },
    events: { emit: () => {}, on: () => () => {} },
    state: { set: () => {}, get: () => null },
    rpc: {
      call: async (method, params) => {
        if (method === 'GetUserStatus') {
          return {
            userStatus: {
              cascadeModelConfigData: {
                clientModelConfigs: [
                  { modelId: 'flash-low', label: 'Flash Low', modelOrAlias: { model: 'MODEL_FLASH_LOW' }, quotaInfo: { remainingFraction: 1 } },
                  { modelId: 'sonnet', label: 'Sonnet', modelOrAlias: { model: 'MODEL_SONNET' }, quotaInfo: { remainingFraction: 1 } }
                ]
              }
            }
          };
        }
        if (method === 'GetModelResponse') {
          modelCallCount++;
          assert.doesNotMatch(params.prompt, /ghp_secret1234567890abcdef/);
          if (rpcBehavior === '401') {
            const err = new Error('HTTP 401 Unauthorized');
            err.status = 401;
            throw err;
          }
          return { response: '```\nfeat(plugin-viewer): add delivery bar\n\n- mount bottom bar\n```' };
        }
        return {};
      }
    },
    git: {
      getStatus: async () => ({ ok: true, repoRoot: '/tmp/repo', branch: 'feat/AGYD-132-delivery' }),
      listChanges: async () => ({
        ok: true,
        files: [{ relPath: 'agy-daddy-plugin-viewer/src/node.js', status: 'M', additions: 5, deletions: 1 }]
      }),
      getDiff: async () => ({
        ok: true,
        files: [{
          relPath: 'agy-daddy-plugin-viewer/src/node.js',
          hunks: [{
            header: '@@ -1,1 +1,2 @@',
            lines: [{ type: 'add', content: 'const tok = "ghp_secret1234567890abcdef";' }]
          }]
        }]
      })
    },
    github: {}
  };

  await activate(fakeHost);
  try {
    const llmRes = await routes.get('/git/commit-message/generate')({ repoPath: '/tmp/repo' });
    assert.equal(llmRes.ok, true);
    assert.equal(llmRes.source, 'llm');
    assert.equal(llmRes.subject, 'feat(plugin-viewer): add delivery bar');
    assert.equal(llmRes.body, '- mount bottom bar');

    modelCallCount = 0;
    rpcBehavior = '401';
    const fbRes = await routes.get('/git/commit-message/generate')({ repoPath: '/tmp/repo' });
    assert.equal(fbRes.ok, true);
    assert.equal(fbRes.source, 'local-fallback');
    assert.equal(modelCallCount, 1); // stops immediately on 401 without polling second candidate
    assert.match(fbRes.subject, /^feat\(plugin-viewer\): update node\.js \(AGYD-132\)$/);
  } finally {
    await deactivate();
  }
});

test('viewer node.js: /github/pull/create 3A 双层回退（agy-daddy.github -> host.github -> auth error）', async () => {
  const routes = new Map();
  let pluginInstalled = true;
  let hostGhError = null;
  const calls = [];

  const fakeHost = {
    settings: {
      get: () => ({ enabled: false, allowedRoots: ['/tmp/repo'] }),
      onChange: () => () => {}
    },
    bridge: {
      registerRoute: async (p, fn) => {
        routes.set(p, fn);
        return () => routes.delete(p);
      }
    },
    services: {
      provide: async () => () => {},
      call: async (name, method, args) => {
        calls.push({ target: 'service', name, method, args });
        if (!pluginInstalled) {
          return { ok: false, skipped: true, reason: 'SERVICE_NOT_FOUND' };
        }
        return { ok: true, value: { ok: true, url: 'https://github.com/agy-daddy/agy-daddy/pull/99', number: 99, draft: false } };
      }
    },
    commands: { register: async () => () => {} },
    events: { emit: () => {}, on: () => () => {} },
    state: { set: () => {}, get: () => null },
    git: {},
    github: {
      createPull: async (params) => {
        calls.push({ target: 'host', params });
        if (hostGhError) {
          const e = new Error(hostGhError);
          e.code = hostGhError;
          throw e;
        }
        return { ok: true, url: 'https://github.com/agy-daddy/agy-daddy/pull/100', number: 100, draft: Boolean(params.draft) };
      }
    }
  };

  await activate(fakeHost);
  try {
    // 1. Plugin service installed -> priority
    const r1 = await routes.get('/github/pull/create')({ repoPath: '/tmp/repo', title: 'feat: pr 1' });
    assert.equal(r1.ok, true);
    assert.equal(r1.number, 99);
    assert.equal(r1.via, 'plugin:github');

    // 2. Plugin service not installed -> fallback to host.github.createPull
    pluginInstalled = false;
    const r2 = await routes.get('/github/pull/create')({ repoPath: '/tmp/repo', title: 'feat: pr 2', draft: true });
    assert.equal(r2.ok, true);
    assert.equal(r2.number, 100);
    assert.equal(r2.via, 'host:github');

    // 3. GH_AUTH_REQUIRED propagates cleanly
    hostGhError = 'GH_AUTH_REQUIRED';
    const r3 = await routes.get('/github/pull/create')({ repoPath: '/tmp/repo', title: 'feat: pr 3' });
    assert.equal(r3.ok, false);
    assert.equal(r3.errorCode, 'GH_AUTH_REQUIRED');
  } finally {
    await deactivate();
  }
});

test('mountGitReviewPanel: 4B 移除 GitHub Tab、支持 Unstaged/Staged 切换并挂载底部交付条与降级引导', async () => {
  const doc = createMockDocument();
  const panelBody = createMockElement('div', doc);
  const bridgeCalls = [];
  let hasRemote = false;

  const ctx = {
    settings: { open: () => {} },
    bridge: {
      post: async (route, body) => {
        bridgeCalls.push({ route, body });
        if (route === '/git/changes') {
          return {
            ok: true,
            repoRoot: '/tmp/repo',
            repoName: 'repo',
            branch: 'feat/AGYD-132',
            files: [{ relPath: 'app.js', status: 'M' }]
          };
        }
        if (route === '/git/diff') {
          return {
            ok: true,
            files: [{
              hunks: [{
                header: '@@ -1,1 +1,2 @@',
                lines: [{ type: 'add', oldLine: null, newLine: 2, content: 'console.log(1);' }]
              }]
            }]
          };
        }
        if (route === '/git/recovery/list') {
          return { ok: true, recoveryPoints: [{ id: 'rec_1', relPath: 'app.js', summary: 'Revert hunk in app.js' }] };
        }
        if (route === '/git/delivery-state') {
          return {
            ok: true,
            repoRoot: '/tmp/repo',
            branch: 'feat/AGYD-132',
            counts: { total: 1, staged: 1, unstaged: 1, untracked: 0, conflicted: 0 },
            upstream: null,
            hasUpstream: false,
            ahead: 0,
            behind: 0,
            hasGithubRemote: hasRemote,
            githubBaseUrl: hasRemote ? 'https://github.com/agy-daddy/agy-daddy' : null,
            lastCommitSubject: 'feat(viewer): initial',
            branches: [{ name: 'main', current: false, remote: false }]
          };
        }
        return { ok: true };
      }
    }
  };

  const t = (k) => k;
  const dispose = mountGitReviewPanel({ ctx, doc, t, panelBodyEl: panelBody, getRepoHint: () => '/tmp/repo' });

  await new Promise((r) => setTimeout(r, 30));

  const serialize = (el) => {
    if (!el) return '';
    const txt = el.textContent || '';
    const kids = (el.children || []).map(serialize).join(' ');
    return `${txt} ${kids}`;
  };
  const allText = serialize(panelBody);
  assert.doesNotMatch(allText, /review\.tabGitHub/);
  assert.match(allText, /review\.scopeUnstaged/);
  assert.match(allText, /review\.scopeStaged/);
  assert.match(allText, /delivery\.commitBtn/);
  assert.ok(bridgeCalls.some((c) => c.route === '/git/delivery-state'));
  assert.ok(!bridgeCalls.some((c) => c.route === '/github/pulls'));

  dispose();
});

test('createGitDeliveryBar: PR 降级引导复制命令与创建成功后复制 PR 链接均写入目标文本', async () => {
  const doc = createMockDocument();
  const copiedTexts = [];
  const notices = [];
  let failClipboard = false;
  let prMode = 'auth_error';

  const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    writable: true,
    value: {
      clipboard: {
        writeText: async (text) => {
          if (failClipboard) throw new Error('clipboard denied');
          copiedTexts.push(text);
        }
      }
    }
  });

  const ctx = {
    settings: { open: () => {} },
    bridge: {
      post: async (route) => {
        if (route === '/git/delivery-state') {
          return {
            ok: true,
            repoRoot: '/tmp/repo',
            branch: 'feat/AGYD-132',
            counts: { total: 1, staged: 1, unstaged: 0, untracked: 0, conflicted: 0 },
            upstream: 'origin/feat/AGYD-132',
            hasUpstream: true,
            ahead: 1,
            behind: 0,
            hasGithubRemote: true,
            githubBaseUrl: 'https://github.com/agy-daddy/agy-daddy',
            lastCommitSubject: 'feat(plugin-viewer): fix clipboard copy',
            branches: [{ name: 'main', current: false, remote: false }]
          };
        }
        if (route === '/github/pull/create') {
          if (prMode === 'auth_error') {
            return { ok: false, errorCode: 'GH_AUTH_REQUIRED', message: 'gh not authenticated' };
          }
          return { ok: true, number: 204, url: 'https://github.com/agy-daddy/agy-daddy/pull/204' };
        }
        return { ok: true };
      }
    }
  };

  const t = (k) => k;
  const bar = createGitDeliveryBar({
    ctx,
    doc,
    t,
    getRepoPath: () => '/tmp/repo',
    onNotice: (text) => notices.push(text)
  });

  const flush = () => new Promise((r) => setTimeout(r, 20));
  const findBtn = (label) => bar.element.querySelectorAll('button').find((b) => b.textContent === label);

  try {
    await flush();

    // Open PR form (auto-prefills prTitle from lastCommitSubject)
    const openPrBtn = findBtn('delivery.createPrBtn');
    assert.ok(openPrBtn, 'createPrBtn should render');
    openPrBtn.click();
    await flush();

    // 1. Trigger GH_AUTH_REQUIRED and click copy `gh auth login`
    const submitPrBtn = findBtn('delivery.prSubmitBtn');
    assert.ok(submitPrBtn, 'prSubmitBtn should render');
    submitPrBtn.click();
    await flush();

    const copyCmdBtn = findBtn('delivery.prAuthCopyCmd');
    assert.ok(copyCmdBtn, 'prAuthCopyCmd button should render in auth fallback guide');
    copyCmdBtn.click();
    await flush();

    assert.deepEqual(copiedTexts, ['gh auth login']);
    assert.equal(notices.filter((n) => n === 'common.copied').length, 1);

    // 2. Succeed creating PR and click copy PR link
    prMode = 'success';
    const submitPrBtn2 = findBtn('delivery.prSubmitBtn');
    assert.ok(submitPrBtn2, 'prSubmitBtn should still render after auth error');
    submitPrBtn2.click();
    await flush();

    const copyLinkBtn = findBtn('delivery.prCopyLink');
    assert.ok(copyLinkBtn, 'prCopyLink button should render after PR creation');
    copyLinkBtn.click();
    await flush();

    assert.deepEqual(copiedTexts, [
      'gh auth login',
      'https://github.com/agy-daddy/agy-daddy/pull/204'
    ]);
    assert.equal(notices.filter((n) => n === 'common.copied').length, 2);

    // 3. When clipboard write fails, do not report common.copied
    failClipboard = true;
    const copyLinkBtn2 = findBtn('delivery.prCopyLink');
    copyLinkBtn2.click();
    await flush();
    assert.equal(notices.filter((n) => n === 'common.copied').length, 2);
  } finally {
    bar.dispose();
    if (origNavDesc) {
      Object.defineProperty(globalThis, 'navigator', origNavDesc);
    } else {
      delete globalThis.navigator;
    }
  }
});
