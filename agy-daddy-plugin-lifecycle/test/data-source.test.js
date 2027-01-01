'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const {
  parseGitHubRemoteUrl,
  detectGitHubRemote,
  parseTasksMarkdown,
  applyTasksMarkdownPatch,
  LocalTasksStore,
  LifecycleDataSource
} = require('../src/data-source');
const { FourRealmBus } = require('../../agy-daddy-host/src/core/bus');

function makeTempGitRepo(remoteUrl = '') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-lc-ds-'));
  execFileSync('git', ['init', '-b', 'main', dir], { stdio: 'ignore' });
  execFileSync('git', ['-C', dir, 'config', 'user.email', 'test@example.com'], { stdio: 'ignore' });
  execFileSync('git', ['-C', dir, 'config', 'user.name', 'Test User'], { stdio: 'ignore' });
  fs.writeFileSync(path.join(dir, 'README.md'), '# temp\n', 'utf8');
  execFileSync('git', ['-C', dir, 'add', 'README.md'], { stdio: 'ignore' });
  execFileSync('git', ['-C', dir, 'commit', '-m', 'init'], { stdio: 'ignore' });
  if (remoteUrl) {
    execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', remoteUrl], { stdio: 'ignore' });
  }
  return dir;
}

test('parseGitHubRemoteUrl parses HTTPS and SSH GitHub remotes', () => {
  assert.deepEqual(parseGitHubRemoteUrl('https://github.com/agy-daddy/agy-daddy.git'), {
    owner: 'agy-daddy',
    repo: 'agy-daddy',
    fullRepo: 'agy-daddy/agy-daddy'
  });
  assert.deepEqual(parseGitHubRemoteUrl('git@github.com:hubo1989/demo.git'), {
    owner: 'hubo1989',
    repo: 'demo',
    fullRepo: 'hubo1989/demo'
  });
  assert.equal(parseGitHubRemoteUrl('https://gitlab.com/org/repo.git'), null);
});

test('GitHub remote repo strictly uses host.services.call("github", ...) and never creates TASKS.md or calls host.github.*', async (t) => {
  const repoDir = makeTempGitRepo('https://github.com/agy-daddy/demo.git');
  t.after(() => fs.rmSync(repoDir, { recursive: true, force: true }));

  const serviceCalls = [];
  let directHostGithubCalled = false;

  const mockHost = {
    github: new Proxy({}, {
      get() {
        directHostGithubCalled = true;
        throw new Error('FORBIDDEN: direct host.github.* call');
      }
    }),
    services: {
      async call(serviceName, method, args) {
        assert.ok(Array.isArray(args), 'host.services.call args must be an array');
        const params = args[0] || {};
        serviceCalls.push({ serviceName, method, params });
        if (method === 'listIssues') {
          return {
            ok: true,
            unavailable: false,
            value: {
              ok: true,
              state: 'open',
              issues: [
                {
                  number: 42,
                  title: 'Implement feature X',
                  body: 'Details here',
                  state: 'open',
                  labels: [{ name: 'agy:auto' }],
                  author: { login: 'hubo1989' },
                  url: 'https://github.com/agy-daddy/demo/issues/42'
                }
              ]
            }
          };
        }
        return { ok: true, unavailable: false, value: { ok: true } };
      }
    }
  };

  const ds = new LifecycleDataSource({ host: mockHost });
  const detected = await detectGitHubRemote(repoDir);
  assert.equal(detected.hasGitHubRemote, true);
  assert.equal(detected.fullRepo, 'agy-daddy/demo');

  const res = await ds.listTasks({ repoPath: repoDir });
  assert.equal(res.ok, true);
  assert.equal(res.dataSource, 'github');
  assert.equal(res.tasks.length, 1);
  assert.equal(res.tasks[0].id, '#42');
  assert.equal(directHostGithubCalled, false);
  assert.equal(serviceCalls.length, 1);
  assert.equal(serviceCalls[0].serviceName, 'github');
  assert.equal(serviceCalls[0].method, 'listIssues');
  assert.equal(serviceCalls[0].params.repoPath, repoDir);
  assert.equal(serviceCalls[0].params.repo, 'agy-daddy/demo');

  // Even calling updateLocalTaskMetadata must NOT create .agents/TASKS.md
  const skipRes = await ds.updateLocalTaskMetadata(repoDir, '#42', { section: 'in_progress' });
  assert.equal(skipRes.skipped, true);
  assert.equal(fs.existsSync(path.join(repoDir, '.agents', 'TASKS.md')), false);
  assert.equal(fs.existsSync(path.join(repoDir, 'TASKS.md')), false);
});

test('LifecycleDataSource forwards repoPath/repo and unwraps value over real FourRealmBus', async (t) => {
  const repoDir = makeTempGitRepo('https://github.com/agy-daddy/demo.git');
  t.after(() => fs.rmSync(repoDir, { recursive: true, force: true }));

  const bus = new FourRealmBus();
  const received = [];
  bus.provideService('agy-daddy.github', 'github', {
    async listIssues(params = {}) {
      received.push(params);
      return {
        ok: true,
        issues: [{ number: 7, title: 'Bus wired issue', state: 'open' }]
      };
    }
  }, { version: '1.0.0', realm: 'node' });

  const ds = new LifecycleDataSource({
    host: {
      services: {
        call: (name, method, args = [], opts = {}) => bus.callService(name, method, args, { ...opts, callerRealm: 'node' })
      }
    }
  });

  const res = await ds.listTasks({ repoPath: repoDir });
  assert.equal(res.ok, true);
  assert.equal(res.dataSource, 'github');
  assert.equal(res.tasks.length, 1);
  assert.equal(res.tasks[0].id, '#7');
  assert.equal(received.length, 1);
  assert.equal(received[0].repoPath, repoDir);
  assert.equal(received[0].repo, 'agy-daddy/demo');
});

test('GitHub repo surfaces structured error when github service is unavailable or unauthenticated', async (t) => {
  const repoDir = makeTempGitRepo('https://github.com/agy-daddy/demo.git');
  t.after(() => fs.rmSync(repoDir, { recursive: true, force: true }));

  const dsUnavailable = new LifecycleDataSource({ host: {} });
  await assert.rejects(
    () => dsUnavailable.listTasks({ repoPath: repoDir }),
    (err) => err.code === 'GITHUB_SERVICE_UNAVAILABLE' && typeof err.hint === 'string'
  );

  const dsAuthErr = new LifecycleDataSource({
    host: {
      services: {
        async call() {
          const e = new Error('Run gh auth login');
          e.code = 'GH_AUTH_REQUIRED';
          e.hint = 'Run "gh auth login" or switch to PAT mode.';
          throw e;
        }
      }
    }
  });
  await assert.rejects(
    () => dsAuthErr.listTasks({ repoPath: repoDir }),
    (err) => err.code === 'GH_AUTH_REQUIRED' && err.dataSource === 'github' && err.hint.includes('PAT')
  );
});

test('Pure local repo uses .agents/TASKS.md with minimal diff writeback and mtime/hash conflict detection', async (t) => {
  const repoDir = makeTempGitRepo('');
  t.after(() => fs.rmSync(repoDir, { recursive: true, force: true }));

  const tasksPath = path.join(repoDir, '.agents', 'TASKS.md');
  fs.mkdirSync(path.dirname(tasksPath), { recursive: true });
  const initialContent = [
    '# Project Tasks',
    '',
    'User intro note that must stay untouched.',
    '',
    '## Backlog',
    '- [ ] [T-01] First task <!-- agy:deps=T-00 -->',
    '  - Sub-item note must stay intact',
    '- [ ] [T-02] Second task',
    '',
    '## In Progress',
    '',
    '## Done',
    '- [x] [T-00] Init repo',
    ''
  ].join('\n');
  fs.writeFileSync(tasksPath, initialContent, 'utf8');

  const store = new LocalTasksStore();
  const ds = new LifecycleDataSource({ host: {}, localStore: store });

  const listRes = await ds.listTasks({ repoPath: repoDir });
  assert.equal(listRes.dataSource, 'local');
  assert.equal(listRes.tasks.length, 3);
  assert.deepEqual(listRes.tasks[0].deps, ['T-00']);

  // Minimal diff: move T-01 to In Progress with branch/wt metadata
  await ds.updateLocalTaskMetadata(repoDir, 'T-01', {
    section: 'in_progress',
    meta: { branch: 'feat/t-01', wt: '/tmp/wt-01' }
  });

  const updated = fs.readFileSync(tasksPath, 'utf8');
  assert.ok(updated.includes('User intro note that must stay untouched.'));
  assert.ok(updated.includes('  - Sub-item note must stay intact'));
  const parsed = parseTasksMarkdown(updated);
  const t01 = parsed.find((x) => x.id === 'T-01');
  assert.equal(t01.section, 'in_progress');
  assert.equal(t01.branch, 'feat/t-01');
  assert.equal(t01.worktreePath, '/tmp/wt-01');

  // External edit conflict detection
  fs.writeFileSync(tasksPath, updated + '\n<!-- external edit -->\n', 'utf8');
  await assert.rejects(
    () => ds.updateLocalTaskMetadata(repoDir, 'T-02', { done: true }),
    (err) => err.code === 'TASKS_FILE_CONFLICT'
  );
});
