'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { FourRealmBus } = require('../src/core/bus');
const { ApprovalQueue } = require('../src/core/approval-queue');
const { HostGitService } = require('../src/core/git-service');
const { ExternalAgentManager } = require('../src/core/external-agent-manager');
const { TaskEventMonitor } = require('../src/core/task-event-monitor');
const { AgyDaddyDaemon } = require('../src/core/daemon');
const {
  createWorktreeDiscoveryService,
  WorktreeSessionRegistry,
  WORKTREE_SESSION_BUS_TOPICS,
  isWorktreeExposed,
  canonicalizePath,
  canonicalKey
} = require('../src/core/workspace-org');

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

function createTempMultiWorktreeRepo() {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-wt-reg-'));
  const repoDir = path.join(baseDir, 'repo');
  const wt1Dir = path.join(baseDir, 'repo-wt1');
  const wt2Dir = path.join(baseDir, 'repo-wt2');
  fs.mkdirSync(repoDir, { recursive: true });

  runGit(repoDir, ['init', '-b', 'main']);
  fs.writeFileSync(path.join(repoDir, 'README.md'), '# Test Repo\n', 'utf8');
  runGit(repoDir, ['add', 'README.md']);
  runGit(repoDir, ['commit', '-m', 'init']);

  runGit(repoDir, ['worktree', 'add', '-b', 'feat/wt1', wt1Dir]);
  runGit(repoDir, ['worktree', 'add', '-b', 'feat/wt2', wt2Dir]);

  return {
    baseDir,
    repoDir: canonicalizePath(repoDir) || repoDir,
    wt1Dir: canonicalizePath(wt1Dir) || wt1Dir,
    wt2Dir: canonicalizePath(wt2Dir) || wt2Dir,
    cleanup: () => fs.rmSync(baseDir, { recursive: true, force: true })
  };
}

async function waitForCondition(predicate, { timeoutMs = 4000, intervalMs = 25 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await predicate();
    if (val) return val;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out waiting for condition after ${timeoutMs}ms`);
}

test('WorktreeSessionRegistry discovers all worktrees in a real git repo including idle worktrees without sessions', async () => {
  const fixture = createTempMultiWorktreeRepo();
  const bus = new FourRealmBus();
  const worktreeDiscovery = createWorktreeDiscoveryService({ cacheTtlMs: 1000 });
  const registry = new WorktreeSessionRegistry({
    worktreeDiscovery,
    bus,
    debounceMs: 10,
    minProbeIntervalMs: 0,
    initialRoots: [fixture.repoDir]
  });

  try {
    const snap = await registry.refreshNow({ forceProbe: true });
    assert.equal(snap.count, 3);
    assert.equal(snap.items.length, 3);

    const byKey = new Map(snap.items.map((item) => [canonicalKey(item.worktreePath), item]));
    const mainRec = byKey.get(canonicalKey(fixture.repoDir));
    const wt1Rec = byKey.get(canonicalKey(fixture.wt1Dir));
    const wt2Rec = byKey.get(canonicalKey(fixture.wt2Dir));

    assert.ok(mainRec, 'main worktree should be discovered');
    assert.equal(mainRec.isMainWorktree, true);
    assert.equal(mainRec.branch, 'main');
    assert.equal(mainRec.sessionId, null);
    assert.equal(mainRec.agentSource, 'none');
    assert.equal(mainRec.status, 'idle');
    assert.deepEqual(mainRec.pendingApprovalIds, []);

    assert.ok(wt1Rec, 'wt1 should be discovered');
    assert.equal(wt1Rec.isMainWorktree, false);
    assert.equal(wt1Rec.branch, 'feat/wt1');
    assert.equal(wt1Rec.status, 'idle');

    assert.ok(wt2Rec, 'wt2 should be discovered');
    assert.equal(wt2Rec.isMainWorktree, false);
    assert.equal(wt2Rec.branch, 'feat/wt2');
    assert.equal(wt2Rec.status, 'idle');

    const busState = bus.getState(WORKTREE_SESSION_BUS_TOPICS.STATE);
    assert.ok(busState && busState.value);
    assert.equal(busState.value.count, 3);
  } finally {
    registry.dispose();
    fixture.cleanup();
  }
});

test('WorktreeSessionRegistry enforces master switch and all/whitelist/blacklist filtering with cross-platform paths', async () => {
  const fixture = createTempMultiWorktreeRepo();
  const bus = new FourRealmBus();
  const worktreeDiscovery = createWorktreeDiscoveryService({ cacheTtlMs: 1000 });
  const registry = new WorktreeSessionRegistry({
    worktreeDiscovery,
    bus,
    debounceMs: 10,
    minProbeIntervalMs: 0,
    initialRoots: [fixture.repoDir]
  });

  try {
    await registry.refreshNow({ forceProbe: true });

    // 1. Master switch disabled -> empty exposure list
    registry.setExposureConfig({ enabled: false, mode: 'all' }, { refresh: false });
    let snap = await registry.refreshNow();
    assert.equal(snap.count, 0);
    assert.deepEqual(snap.items, []);
    assert.equal(bus.getState(WORKTREE_SESSION_BUS_TOPICS.STATE).value.count, 0);

    // 2. Whitelist mode (using uncanonicalized path or symlinked /tmp prefix)
    registry.setExposureConfig({
      enabled: true,
      mode: 'whitelist',
      includePaths: [fixture.wt1Dir]
    }, { refresh: false });
    snap = await registry.refreshNow();
    assert.equal(snap.count, 1);
    assert.equal(canonicalKey(snap.items[0].worktreePath), canonicalKey(fixture.wt1Dir));

    // 3. Blacklist mode
    registry.setExposureConfig({
      enabled: true,
      mode: 'blacklist',
      excludePaths: [fixture.wt2Dir]
    }, { refresh: false });
    snap = await registry.refreshNow();
    assert.equal(snap.count, 2);
    assert.equal(snap.items.some((i) => canonicalKey(i.worktreePath) === canonicalKey(fixture.wt2Dir)), false);

    // 4. Cross-platform Windows drive letter & case-insensitivity check
    assert.equal(
      isWorktreeExposed('C:\\Work\\Project-wt1', {
        enabled: true,
        mode: 'whitelist',
        includePaths: ['c:/work/project-wt1']
      }, { platform: 'win32', caseInsensitive: true }),
      true
    );
    assert.equal(
      isWorktreeExposed('D:\\Work\\Project-wt2', {
        enabled: true,
        mode: 'blacklist',
        excludePaths: ['d:/work/project-*']
      }, { platform: 'win32', caseInsensitive: true }),
      false
    );
  } finally {
    registry.dispose();
    fixture.cleanup();
  }
});

test('WorktreeSessionRegistry aggregates status priority (needs_approval > running > error > done > idle) and broadcasts changes', async () => {
  const fixture = createTempMultiWorktreeRepo();
  const bus = new FourRealmBus();
  const approvalQueue = new ApprovalQueue({ bus, defaultTtlMs: 30_000 });
  const worktreeDiscovery = createWorktreeDiscoveryService({ cacheTtlMs: 1000 });
  const externalAgentManager = new ExternalAgentManager({ defaultCwd: fixture.repoDir });

  let resolveRun;
  externalAgentManager.registerPluginAdapter('test.adapter', {
    id: 'mock-ext',
    displayName: 'Mock Ext',
    sendMessage: () => new Promise((resolve) => {
      resolveRun = resolve;
    })
  });

  // Mock TaskEventMonitor RPC for Antigravity native sessions
  let antigravityStatus = 'CASCADE_RUN_STATUS_IDLE';
  let antigravitySteps = [{ type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_DONE' }];
  const taskEventMonitor = new TaskEventMonitor({
    bus,
    rpcTransport: {
      call: async (method) => {
        if (method === 'GetAllCascadeTrajectories') {
          return {
            trajectorySummaries: {
              'agy-sess-1': {
                status: antigravityStatus,
                stepCount: antigravitySteps.length,
                lastModifiedTime: new Date().toISOString(),
                title: 'Native Task',
                workspaces: [{ workspaceFolderAbsoluteUri: `file://${fixture.wt2Dir}` }]
              }
            }
          };
        }
        if (method === 'GetCascadeTrajectorySteps') {
          return { steps: antigravitySteps };
        }
        return {};
      }
    }
  });

  const changedEvents = [];
  bus.onEvent('test.listener', WORKTREE_SESSION_BUS_TOPICS.CHANGED, (evt) => {
    changedEvents.push(evt);
  });

  const registry = new WorktreeSessionRegistry({
    worktreeDiscovery,
    taskEventMonitor,
    externalAgentManager,
    approvalQueue,
    bus,
    debounceMs: 15,
    minProbeIntervalMs: 0,
    initialRoots: [fixture.repoDir]
  });

  try {
    await registry.refreshNow({ forceProbe: true });

    // Start external session on wt1 (status becomes running)
    const sendPromise = externalAgentManager.sendMessage({
      adapterId: 'test.adapter:mock-ext',
      cwd: fixture.wt1Dir,
      prompt: 'implement feature'
    });

    await waitForCondition(async () => {
      const s = await registry.listWorktreeSessions({ worktreePath: fixture.wt1Dir });
      return s.items[0]?.status === 'running';
    });

    let wt1List = await registry.listWorktreeSessions({ worktreePath: fixture.wt1Dir });
    assert.equal(wt1List.items[0].agentSource, 'external');
    assert.equal(wt1List.items[0].adapterId, 'test.adapter:mock-ext');
    assert.equal(wt1List.items[0].status, 'running');
    assert.ok(Array.isArray(wt1List.items[0].sessionIds) && wt1List.items[0].sessionIds.includes(wt1List.items[0].sessionId));

    // Poll Antigravity session on wt2 (IDLE with planner done -> done)
    await taskEventMonitor.pollOnce();
    await waitForCondition(async () => {
      const s = await registry.listWorktreeSessions({ worktreePath: fixture.wt2Dir });
      return s.items[0]?.status === 'done';
    });
    const wt2List = await registry.listWorktreeSessions({ worktreePath: fixture.wt2Dir });
    assert.ok(Array.isArray(wt2List.items[0].sessionIds) && wt2List.items[0].sessionIds.includes(wt2List.items[0].sessionId));

    // Request approval on wt1 -> priority escalates running -> needs_approval
    const approval = approvalQueue.request({
      actionType: 'git.push',
      riskLevel: 'high',
      title: 'Push feat/wt1',
      worktreePath: fixture.wt1Dir
    }, { requesterPluginId: 'test.plugin' });

    await waitForCondition(async () => {
      const s = await registry.listWorktreeSessions({ worktreePath: fixture.wt1Dir });
      return s.items[0]?.status === 'needs_approval';
    });

    wt1List = await registry.listWorktreeSessions({ worktreePath: fixture.wt1Dir });
    assert.deepEqual(wt1List.items[0].pendingApprovalIds, [approval.approvalId]);

    // Resolve approval -> falls back to running
    approvalQueue.resolve(approval.approvalId, { decision: 'approved', actor: 'hubert', channel: 'desktop' });
    await waitForCondition(async () => {
      const s = await registry.listWorktreeSessions({ worktreePath: fixture.wt1Dir });
      return s.items[0]?.status === 'running';
    });

    // Finish external session -> transitions to done
    resolveRun({ ok: true, outputText: 'done' });
    await sendPromise;
    await waitForCondition(async () => {
      const s = await registry.listWorktreeSessions({ worktreePath: fixture.wt1Dir });
      return s.items[0]?.status === 'done';
    });

    // Antigravity session transitions to error
    antigravityStatus = 'CASCADE_RUN_STATUS_ERROR';
    await taskEventMonitor.pollOnce();
    await waitForCondition(async () => {
      const s = await registry.listWorktreeSessions({ worktreePath: fixture.wt2Dir });
      return s.items[0]?.status === 'error';
    });

    assert.ok(changedEvents.length >= 3, 'should broadcast host:worktree-sessions-changed@1 on transitions');
  } finally {
    registry.dispose();
    taskEventMonitor.stop();
    await externalAgentManager.disposeAll();
    approvalQueue.dispose();
    fixture.cleanup();
  }
});

test('HostGitService createWorktree/removeWorktree and isolated worker plugin integration with AgyDaddyDaemon', async () => {
  const fixture = createTempMultiWorktreeRepo();
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-daemon-wt-'));
  const pluginsDir = path.join(stateDir, 'plugins');
  const pluginDir = path.join(pluginsDir, 'test.wt-consumer');
  fs.mkdirSync(pluginDir, { recursive: true });

  fs.writeFileSync(path.join(pluginDir, 'agy-plugin.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'test.wt-consumer',
    publisher: 'test',
    version: '1.0.0',
    displayName: 'WT Consumer',
    engines: { agyDaddy: '^1.0.0' },
    main: 'node.js',
    permissions: ['git:read', 'git:write', 'approvals:request', 'approvals:respond']
  }), 'utf8');

  fs.writeFileSync(path.join(pluginDir, 'node.js'), `
    'use strict';
    let receivedEvents = [];
    module.exports = {
      async activate(host) {
        await host.events.on('host:worktree-sessions-changed@1', (evt) => {
          receivedEvents.push(evt);
        });
        host.services.provide('wt.probe', {
          async snapshot() {
            const state = await host.state.get('state:host.worktree-sessions@1');
            const list = await host.workspace.listWorktreeSessions();
            const cfg = await host.workspace.getWorktreeExposureConfig();
            return { state, list, cfg, eventsCount: receivedEvents.length };
          }
        });
      }
    };
  `, 'utf8');

  const daemon = new AgyDaddyDaemon({
    stateDir,
    pluginsDir,
    workspaceRoot: fixture.repoDir,
    plugins: [{
      id: 'test.wt-consumer',
      enabled: true,
      trustLevel: 'T2',
      grantedPermissions: ['git:read', 'git:write', 'approvals:request', 'approvals:respond'],
      installPath: pluginDir
    }]
  });

  try {
    await daemon.start();

    await waitForCondition(async () => {
      const snap = await daemon.worktreeSessionRegistry.listWorktreeSessions();
      return snap.count === 3;
    });

    // Verify isolated worker can read state:host.worktree-sessions@1 and call host.workspace.*
    const probe1 = await daemon.bus.callService('wt.probe', 'snapshot', [], { callerRealm: 'node' });
    assert.equal(probe1.ok, true);
    assert.equal(probe1.value.list.count, 3);
    assert.equal(probe1.value.cfg.enabled, true);
    assert.equal(probe1.value.cfg.mode, 'all');
    assert.equal(probe1.value.state.value.count, 3);

    // Create a new worktree via HostGitService -> registry refreshes automatically & records recoveryPointId
    const wt3Dir = path.join(fixture.baseDir, 'repo-wt3');
    const created = await daemon.gitService.createWorktree({
      repoPath: fixture.repoDir,
      worktreePath: wt3Dir,
      branch: 'feat/wt3',
      createBranch: true
    });
    assert.equal(created.ok, true);

    await waitForCondition(async () => {
      const snap = await daemon.worktreeSessionRegistry.listWorktreeSessions();
      return snap.count === 4;
    });

    const wt3Snap = await daemon.worktreeSessionRegistry.listWorktreeSessions({ worktreePath: wt3Dir });
    assert.equal(wt3Snap.count, 1);
    assert.equal(wt3Snap.items[0].recoveryPointId, created.recoveryPointId);

    // Save Host settings to blacklist wt3 -> worker sees updated exposure & filtered list
    const saveRes = daemon.saveHostSettings({
      worktreeExposure: {
        enabled: true,
        mode: 'blacklist',
        includePaths: [],
        excludePaths: [wt3Dir]
      }
    }, { skipTraySync: true });
    assert.equal(saveRes.ok, true);

    await waitForCondition(async () => {
      const snap = await daemon.worktreeSessionRegistry.listWorktreeSessions();
      return snap.count === 3;
    });

    const probe2 = await daemon.bus.callService('wt.probe', 'snapshot', [], { callerRealm: 'node' });
    assert.equal(probe2.ok, true);
    assert.equal(probe2.value.list.count, 3);
    assert.equal(probe2.value.cfg.mode, 'blacklist');
    assert.ok(probe2.value.eventsCount >= 1, 'isolated worker should receive host:worktree-sessions-changed@1');
  } finally {
    await daemon.stop();
    fs.rmSync(stateDir, { recursive: true, force: true });
    fixture.cleanup();
  }
});

test('WorktreeSessionRegistry exposure filter supports symlinks, wildcard-hitting-symlink, and (dev, ino) aliases', () => {
  const { isWorktreeExposed } = require('../src/core/workspace-org');
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-wt-exposure-links-'));
  try {
    const realWt = path.join(tempRoot, 'real-wt');
    const linkWt = path.join(tempRoot, 'link-wt');
    const wildcardHit = path.join(tempRoot, 'multica_wt');
    fs.mkdirSync(realWt, { recursive: true });
    fs.symlinkSync(realWt, linkWt);
    fs.symlinkSync(realWt, wildcardHit);

    const canonWt = fs.realpathSync.native(realWt);
    assert.equal(isWorktreeExposed(canonWt, { enabled: true, mode: 'whitelist', includePaths: [linkWt] }), true);
    assert.equal(isWorktreeExposed(linkWt, { enabled: true, mode: 'blacklist', excludePaths: [canonWt] }), false);
    assert.equal(isWorktreeExposed(canonWt, { enabled: true, mode: 'whitelist', includePaths: [`${tempRoot}/multica_*`] }), true);
    assert.equal(isWorktreeExposed(canonWt, { enabled: true, mode: 'blacklist', excludePaths: [`${tempRoot}/multica_*`] }), false);

    // Same (dev, ino) alias via custom fsImpl
    const { compileExposureFilterRules, matchesExposureFilterRules } = require('../src/core/workspace-org/worktree-session-registry');
    const mockFs = {
      statSync: (p) => {
        if (String(p).includes('bind-wt') || String(p).includes('real-wt')) {
          return { dev: 11n, ino: 222n, isDirectory: () => true };
        }
        return { dev: 12n, ino: 222n, isDirectory: () => true };
      },
      lstatSync: () => null,
      realpathSync: Object.assign((p) => p, { native: (p) => p })
    };
    const rules = compileExposureFilterRules('/mnt/bind-wt', { fsImpl: mockFs, caseInsensitive: false, platform: 'darwin' });
    assert.equal(matchesExposureFilterRules(rules, ['/data/real-wt/sub'], { fsImpl: mockFs, caseInsensitive: false, platform: 'darwin' }), true);
    assert.equal(matchesExposureFilterRules(rules, ['/other/wt'], { fsImpl: mockFs, caseInsensitive: false, platform: 'darwin' }), false);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
