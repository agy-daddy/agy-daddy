'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { createMockDocument, createMockElement } = require('../../agy-daddy-host/sdk');
const { HostGitService } = require('../../agy-daddy-host/src/core/git-service');
const { activate, deactivate } = require('../src/node');
const { mountGitReviewPanel } = require('../src/ui/git-review-panel');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('viewer node.js: /git/* 与 /github/* 桥接路由正常工作', async () => {
  const repoDir = makeTempDir('agy-viewer-git-');
  const stateDir = makeTempDir('agy-viewer-state-');
  try {
    execFileSync('git', ['-C', repoDir, 'init'], { encoding: 'utf8' });
    fs.writeFileSync(path.join(repoDir, 'a.txt'), 'line1\nline2\n', 'utf8');
    execFileSync('git', ['-C', repoDir, 'add', 'a.txt'], { encoding: 'utf8' });
    execFileSync('git', ['-C', repoDir, 'commit', '-m', 'init'], {
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'T',
        GIT_AUTHOR_EMAIL: 't@example.com',
        GIT_COMMITTER_NAME: 'T',
        GIT_COMMITTER_EMAIL: 't@example.com'
      }
    });
    fs.writeFileSync(path.join(repoDir, 'a.txt'), 'line1\nline2 edited\n', 'utf8');

    const gitSvc = new HostGitService({ stateDir });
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
        listIssues: async () => ({ ok: true, state: 'open', issues: [] }),
        listPulls: async () => ({ ok: true, state: 'open', pulls: [] })
      }
    };

    await activate(fakeHost);

    const status = await routes.get('/git/status')({ repoPath: repoDir });
    assert.equal(status.ok, true);
    assert.equal(status.dirty, true);

    const rejectRes = await routes.get('/git/reject')({ repoPath: repoDir, filePath: 'a.txt', hunkIndex: 0 });
    assert.equal(rejectRes.ok, true);
    assert.ok(rejectRes.recoveryPoint.id);

    const restoreRes = await routes.get('/git/recovery/restore')({ repoPath: repoDir, recoveryId: rejectRes.recoveryPoint.id });
    assert.equal(restoreRes.ok, true);
    assert.equal(restoreRes.restored, true);

    const ghRepo = await routes.get('/github/repo')({ repoPath: repoDir });
    assert.equal(ghRepo.ok, true);
    assert.equal(ghRepo.repo.nameWithOwner, 'agy-daddy/agy-daddy');
  } finally {
    await deactivate();
    fs.rmSync(repoDir, { recursive: true, force: true });
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
});

test('mountGitReviewPanel: 渲染 Diff 审批、恢复点与 GitHub 二次确认写操作', async () => {
  const doc = createMockDocument();
  const panelBody = createMockElement('div', doc);
  const bridgeCalls = [];

  const ctx = {
    bridge: {
      post: async (route, body) => {
        bridgeCalls.push({ route, body });
        if (route === '/git/changes') {
          return {
            ok: true,
            repoRoot: '/tmp/repo',
            repoName: 'repo',
            branch: 'main',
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
        if (route === '/git/accept') return { ok: true, accepted: true };
        if (route === '/git/recovery/restore') return { ok: true, restored: true };
        if (route === '/github/repo') return { ok: true, repo: { nameWithOwner: 'agy-daddy/agy-daddy' } };
        if (route === '/github/pulls') return { ok: true, pulls: [{ number: 12, title: 'Test PR', author: { login: 'hubo' } }] };
        return { ok: true };
      }
    }
  };

  const t = (k) => k;
  const dispose = mountGitReviewPanel({ ctx, doc, t, panelBodyEl: panelBody, getRepoHint: () => '/tmp/repo' });

  await new Promise((r) => setTimeout(r, 30));
  assert.ok(bridgeCalls.some((c) => c.route === '/git/changes'));
  assert.ok(bridgeCalls.some((c) => c.route === '/git/diff'));
  assert.ok(bridgeCalls.some((c) => c.route === '/git/recovery/list'));

  dispose();
});
