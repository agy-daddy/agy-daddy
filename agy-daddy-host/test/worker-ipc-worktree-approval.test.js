'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { AgyDaddyDaemon } = require('../src/core/daemon');
const { assertWorkerIpcAllowed } = require('../src/contracts/capability-policy');

function runGit(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      GIT_AUTHOR_NAME: 'Test User',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test User',
      GIT_COMMITTER_EMAIL: 'test@example.com'
    }
  }).trim();
}

function createTempRepoWithWorktree() {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-ipc-wt-'));
  const repoDir = path.join(baseDir, 'repo');
  const wtDir = path.join(baseDir, 'repo-wt1');
  fs.mkdirSync(repoDir, { recursive: true });
  runGit(repoDir, ['init', '-b', 'main']);
  fs.writeFileSync(path.join(repoDir, 'README.md'), '# Test\n', 'utf8');
  runGit(repoDir, ['add', 'README.md']);
  runGit(repoDir, ['commit', '-m', 'init']);
  runGit(repoDir, ['worktree', 'add', '-b', 'feat/wt1', wtDir]);
  return {
    baseDir,
    repoDir: fs.realpathSync(repoDir),
    wtDir: fs.realpathSync(wtDir),
    cleanup: () => fs.rmSync(baseDir, { recursive: true, force: true })
  };
}

async function waitForCondition(predicate, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error(`Condition not met within ${timeoutMs}ms`);
}

test('capability-policy: workspace:setWorktreeExposureConfig allows only T0', () => {
  const spec = assertWorkerIpcAllowed('workspace:setWorktreeExposureConfig', 'T0', []);
  assert.equal(spec.access, 'write');
  assert.throws(
    () => assertWorkerIpcAllowed('workspace:setWorktreeExposureConfig', 'T1', []),
    (err) => err?.code === 'IPC_ACTION_DENIED'
  );
  assert.throws(
    () => assertWorkerIpcAllowed('workspace:setWorktreeExposureConfig', 'T2', []),
    (err) => err?.code === 'IPC_ACTION_DENIED'
  );
});

test('workspace:setWorktreeExposureConfig persists host-settings, refreshes registry, broadcasts state, and rejects T2 worker', async () => {
  const fixture = createTempRepoWithWorktree();
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-daemon-exp-'));
  const pluginsDir = path.join(stateDir, 'plugins');
  const t0Dir = path.join(pluginsDir, 'official.t0-settings');
  const t2Dir = path.join(pluginsDir, 'thirdparty.t2-worker');
  fs.mkdirSync(t0Dir, { recursive: true });
  fs.mkdirSync(t2Dir, { recursive: true });

  fs.writeFileSync(path.join(t0Dir, 'agy-plugin.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'official.t0-settings',
    publisher: 'official',
    version: '1.0.0',
    displayName: 'T0 Settings',
    engines: { agyDaddy: '^1.0.0' },
    main: 'node.js',
    permissions: []
  }), 'utf8');
  fs.writeFileSync(path.join(t0Dir, 'node.js'), `
    'use strict';
    module.exports = {
      activate(host) {
        host.services.provide('t0.wt', {
          setExposure: (cfg) => host.workspace.setWorktreeExposureConfig(cfg)
        });
      }
    };
  `, 'utf8');

  fs.writeFileSync(path.join(t2Dir, 'agy-plugin.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'thirdparty.t2-worker',
    publisher: 'thirdparty',
    version: '1.0.0',
    displayName: 'T2 Worker',
    engines: { agyDaddy: '^1.0.0' },
    main: 'node.js',
    permissions: []
  }), 'utf8');
  fs.writeFileSync(path.join(t2Dir, 'node.js'), `
    'use strict';
    module.exports = {
      activate(host) {
        host.services.provide('t2.wt', {
          async trySetExposure(cfg) {
            try {
              await host.workspace.setWorktreeExposureConfig(cfg);
              return { ok: true };
            } catch (err) {
              return { ok: false, code: err.code || null, message: err.message };
            }
          }
        });
      }
    };
  `, 'utf8');

  const daemon = new AgyDaddyDaemon({
    stateDir,
    pluginsDir,
    workspaceRoot: fixture.repoDir,
    plugins: [
      {
        id: 'official.t0-settings',
        enabled: true,
        trustLevel: 'T0',
        grantedPermissions: [],
        installPath: t0Dir
      },
      {
        id: 'thirdparty.t2-worker',
        enabled: true,
        trustLevel: 'T2',
        grantedPermissions: [],
        installPath: t2Dir
      }
    ]
  });

  const changedEvents = [];
  let setExposureCalls = 0;
  try {
    await daemon.start();
    assert.equal(daemon.pluginErrors.get('official.t0-settings'), undefined);
    assert.equal(daemon.pluginErrors.get('thirdparty.t2-worker'), undefined);
    const origSetExposure = daemon.worktreeSessionRegistry.setExposureConfig.bind(daemon.worktreeSessionRegistry);
    daemon.worktreeSessionRegistry.setExposureConfig = (cfg, opts) => {
      setExposureCalls += 1;
      return origSetExposure(cfg, opts);
    };
    daemon.bus.onEvent('test.observer', 'host:worktree-sessions-changed@1', (payload) => {
      changedEvents.push(payload);
    });

    await waitForCondition(async () => {
      const snap = await daemon.worktreeSessionRegistry.listWorktreeSessions();
      return snap.count === 2;
    });

    // T2 worker must be denied
    const t2Res = await daemon.bus.callService('t2.wt', 'trySetExposure', [{ mode: 'whitelist', includePaths: [fixture.repoDir] }], { callerRealm: 'node' });
    assert.equal(t2Res.ok, true);
    assert.equal(t2Res.value.ok, false);
    assert.equal(t2Res.value.code, 'IPC_ACTION_DENIED');

    // T0 plugin can update worktreeExposure, persist to host-settings.json, and broadcast updated state
    const t0Res = await daemon.bus.callService('t0.wt', 'setExposure', [{
      enabled: true,
      mode: 'whitelist',
      includePaths: [fixture.repoDir],
      excludePaths: [fixture.wtDir]
    }], { callerRealm: 'node' });
    assert.equal(t0Res.ok, true);
    assert.equal(t0Res.value.mode, 'whitelist');
    assert.deepEqual(t0Res.value.includePaths, [fixture.repoDir]);
    assert.deepEqual(t0Res.value.excludePaths, [fixture.wtDir]);
    assert.equal(setExposureCalls, 1);

    const savedSettings = JSON.parse(fs.readFileSync(path.join(stateDir, 'host-settings.json'), 'utf8'));
    assert.equal(savedSettings.worktreeExposure.mode, 'whitelist');
    assert.deepEqual(savedSettings.worktreeExposure.excludePaths, [fixture.wtDir]);

    const busState = daemon.bus.getState('state:host.worktree-sessions@1');
    assert.equal(busState.value.exposure.mode, 'whitelist');
    assert.equal(busState.value.count, 1);
    assert.equal(changedEvents.length >= 1, true);
    assert.equal(changedEvents.at(-1).exposure.mode, 'whitelist');
  } finally {
    await daemon.stop();
    fs.rmSync(stateDir, { recursive: true, force: true });
    fixture.cleanup();
  }
});

test('worker git:removeWorktree propagates structured err.details (redacted) and survives >8000ms approval wait', async () => {
  const fixture = createTempRepoWithWorktree();
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-daemon-git-ipc-'));
  const pluginsDir = path.join(stateDir, 'plugins');
  const pluginDir = path.join(pluginsDir, 'test.git-worker');
  fs.mkdirSync(pluginDir, { recursive: true });

  fs.writeFileSync(path.join(pluginDir, 'agy-plugin.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'test.git-worker',
    publisher: 'test',
    version: '1.0.0',
    displayName: 'Git Worker',
    engines: { agyDaddy: '^1.0.0' },
    main: 'node.js',
    permissions: ['git:read', 'git:write', 'bridge:route']
  }), 'utf8');

  fs.writeFileSync(path.join(pluginDir, 'node.js'), `
    'use strict';
    module.exports = {
      activate(host) {
        host.bridge.registerRoute('/wt-remove', async (body) => {
          try {
            const res = await host.git.removeWorktree(body || {});
            return { ok: true, res };
          } catch (err) {
            return {
              ok: false,
              code: err.code || null,
              message: err.message,
              details: err.details || null,
              hasStackInDetails: Boolean(err.details && err.details.stack)
            };
          }
        }, { timeoutMs: 25000 });
      }
    };
  `, 'utf8');

  const daemon = new AgyDaddyDaemon({
    stateDir,
    pluginsDir,
    workspaceRoot: fixture.repoDir,
    plugins: [{
      id: 'test.git-worker',
      enabled: true,
      trustLevel: 'T2',
      grantedPermissions: ['git:read', 'git:write', 'bridge:route'],
      installPath: pluginDir
    }]
  });

  try {
    await daemon.start();
    assert.equal(daemon.pluginErrors.get('official.t0-settings'), undefined);
    assert.equal(daemon.pluginErrors.get('thirdparty.t2-worker'), undefined);

    // Seed a secret to verify redaction in serialized IPC error message/details
    const secretToken = 'ghp_superSecretTokenValue1234567890';
    daemon.saveHostSettings({ githubToken: secretToken }, { skipTraySync: true });

    const pluginToken = daemon.bridge.pluginTokens.get('test.git-worker');
    const callWorkerRemove = async (body) => {
      const resp = await fetch(`http://127.0.0.1:${daemon.bridge.port}/plugins/test.git-worker/wt-remove`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-agy-plugin-token': pluginToken
        },
        body: JSON.stringify(body)
      });
      const json = await resp.json();
      assert.equal(resp.status, 200);
      return json;
    };

    // 1. GIT_WORKTREE_DIRTY preserves err.code and err.details.{uncommittedCount, unpushedCount}
    fs.writeFileSync(path.join(fixture.wtDir, 'dirty.txt'), 'uncommitted change\n', 'utf8');
    const dirtyRes = await callWorkerRemove({
      repoPath: fixture.repoDir,
      worktreePath: fixture.wtDir
    });
    assert.equal(dirtyRes.ok, false);
    assert.equal(dirtyRes.code, 'GIT_WORKTREE_DIRTY');
    assert.equal(dirtyRes.details.uncommittedCount, 1);
    assert.equal(typeof dirtyRes.details.unpushedCount, 'number');
    assert.equal(dirtyRes.hasStackInDetails, false);

    // 2. GIT_RECOVERY_TOO_LARGE preserves err.code and err.details.{totalBytes, maxBytes, relPath}
    const bigFile = path.join(fixture.wtDir, 'large-untracked.bin');
    fs.writeFileSync(bigFile, Buffer.alloc(6 * 1024 * 1024, 0x61));
    const largeRes = await callWorkerRemove({
      repoPath: fixture.repoDir,
      worktreePath: fixture.wtDir,
      force: true
    });
    assert.equal(largeRes.ok, false);
    assert.equal(largeRes.code, 'GIT_RECOVERY_TOO_LARGE');
    assert.equal(largeRes.details.relPath, 'large-untracked.bin');
    assert.ok(largeRes.details.totalBytes > largeRes.details.maxBytes);
    fs.unlinkSync(bigFile);
    fs.unlinkSync(path.join(fixture.wtDir, 'dirty.txt'));

    // 3. Redaction check on serializeWorkerIpcError
    const redactedErr = daemon.serializeWorkerIpcError(Object.assign(
      new Error(`Failed with token ${secretToken}`),
      { code: 'TEST_ERR', tokenEcho: secretToken, details: { nested: `bearer ${secretToken}` } }
    ));
    assert.equal(redactedErr.code, 'TEST_ERR');
    assert.equal(redactedErr.message.includes(secretToken), false);
    assert.equal(redactedErr.details.tokenEcho.includes(secretToken), false);
    assert.equal(redactedErr.details.nested.includes(secretToken), false);

    // 4. Approval wait > 8000ms (8500ms) does not hit Worker IPC timeout or bridge route timeout
    let approvalTimer = null;
    const onRequested = (rec) => {
      if (rec?.actionType === 'git.removeWorktree') {
        approvalTimer = setTimeout(() => {
          daemon.approvalQueue.resolve(rec.approvalId, {
            decision: 'approved',
            actor: 'human:tester',
            channel: 'test'
          });
        }, 8500);
      }
    };
    const offRequested = daemon.bus.onEvent('test.observer', 'host:approval-requested@1', onRequested);
    try {
      const removeRes = await callWorkerRemove({
        repoPath: fixture.repoDir,
        worktreePath: fixture.wtDir,
        approvalTimeoutMs: 20000
      });
      assert.equal(removeRes.ok, true, `Expected removeWorktree to succeed after 8.5s wait, got: ${JSON.stringify(removeRes)}`);
      assert.equal(removeRes.res.ok, true);
      assert.equal(fs.existsSync(fixture.wtDir), false);
    } finally {
      offRequested();
      if (approvalTimer) clearTimeout(approvalTimer);
    }
  } finally {
    await daemon.stop();
    fs.rmSync(stateDir, { recursive: true, force: true });
    fixture.cleanup();
  }
});
