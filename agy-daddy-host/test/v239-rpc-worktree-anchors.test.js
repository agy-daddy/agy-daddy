'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const {
  RPC_READ_ALLOWLIST,
  RPC_WRITE_ALLOWLIST,
  FORK_CONVERSATION_TARGETS,
  NATIVE_RPC_CAPABILITIES
} = require('../src/contracts/constants');
const { createScopedRpcClient } = require('../src/core/rpc');
const { loadAnchorsRegistry, checkAnchorHealth, resolveAnchorSelectors } = require('../src/core/anchors');
const { createMockDocument } = require('../sdk/mock-harness');
const {
  createWorktreeDiscoveryService,
  isSafeSiblingWorktreeTarget,
  isNativeWorktreePath,
  normalizeForkedFrom
} = require('../src/core/workspace-org/worktree-discovery');
const {
  canonicalizePath,
  canonicalKey,
  pathToFileUri
} = require('../src/core/workspace-org/path-canonicalizer');
const { WorktreeSessionRegistry } = require('../src/core/workspace-org/worktree-session-registry');
const { HostGitService } = require('../src/core/git-service');
const { ApprovalQueue } = require('../src/core/approval-queue');

function initTempGitRepo(rootDir) {
  const repoDir = path.join(rootDir, 'demo-repo');
  fs.mkdirSync(repoDir, { recursive: true });
  execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: repoDir, stdio: 'ignore' });
  fs.writeFileSync(path.join(repoDir, 'README.md'), '# demo\n', 'utf8');
  execFileSync('git', ['add', 'README.md'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir, stdio: 'ignore' });
  return canonicalizePath(repoDir) || fs.realpathSync(repoDir);
}

test('v2.39 RPC allowlist, capabilities, and ForkConversation/CreateWorktree parameter validation', async () => {
  for (const m of ['ForkConversation', 'CreateWorktree', 'DeleteWorktree', 'CheckoutWorktree']) {
    assert.equal(RPC_WRITE_ALLOWLIST.includes(m), true, `Missing write RPC: ${m}`);
  }
  for (const m of ['GetConversationMetadata', 'GetWorktreeDiff']) {
    assert.equal(RPC_READ_ALLOWLIST.includes(m), true, `Missing read RPC: ${m}`);
  }
  assert.deepEqual(NATIVE_RPC_CAPABILITIES, {
    nativeForkRpc: true,
    nativeWorktreeRpc: true,
    nativeSideChatRpc: false
  });
  assert.ok(FORK_CONVERSATION_TARGETS.includes('FORK_TARGET_CURRENT_WORKSPACE'));
  assert.ok(FORK_CONVERSATION_TARGETS.includes('FORK_TARGET_NEW_WORKTREE'));

  const calls = [];
  const transport = {
    getOrigin: () => 'https://127.0.0.1:50000',
    async call(method, body) {
      calls.push({ method, body });
      if (method === 'CreateWorktree') {
        return { worktreeDirUri: 'file:///Users/test/.gemini/antigravity/worktrees/demo/wt-1', worktreeName: 'wt-1' };
      }
      if (method === 'ForkConversation') {
        return { cascadeId: `forked-${body.target}` };
      }
      if (method === 'GetWorktreeDiff') {
        return { diff: '' };
      }
      return { ok: true };
    }
  };

  const readOnlyClient = createScopedRpcClient('test.reader', ['rpc:read'], transport);
  assert.deepEqual(readOnlyClient.capabilities, NATIVE_RPC_CAPABILITIES);
  assert.deepEqual(readOnlyClient.getCapabilities(), NATIVE_RPC_CAPABILITIES);
  await assert.rejects(
    () => readOnlyClient.call('ForkConversation', { sourceCascadeId: 'c1', forkAtStepIndex: 1 }),
    /RPC_PERMISSION_DENIED/
  );
  const diffRes = await readOnlyClient.call('GetWorktreeDiff', { worktreeUri: 'file:///tmp/wt' });
  assert.deepEqual(diffRes, { diff: '' });

  const writeClient = createScopedRpcClient('test.writer', ['rpc:read', 'rpc:write'], transport);
  const wtRes = await writeClient.call('CreateWorktree', { repoUri: 'file:///tmp/demo-repo' });
  assert.equal(wtRes.worktreeName, 'wt-1');

  const forkCur = await writeClient.call('ForkConversation', {
    sourceCascadeId: 'c1',
    target: 'FORK_TARGET_CURRENT_WORKSPACE',
    forkAtStepIndex: 2
  });
  assert.equal(forkCur.cascadeId, 'forked-FORK_TARGET_CURRENT_WORKSPACE');

  const forkWt = await writeClient.call('ForkConversation', {
    sourceCascadeId: 'c1',
    target: 'FORK_TARGET_NEW_WORKTREE',
    forkAtStepIndex: 3
  });
  assert.equal(forkWt.cascadeId, 'forked-FORK_TARGET_NEW_WORKTREE');

  await assert.rejects(
    () => writeClient.call('ForkConversation', { sourceCascadeId: 'c1', forkAtStepIndex: -1 }),
    /RPC_INVALID_PARAMS/
  );
  await assert.rejects(
    () => writeClient.call('ForkConversation', { sourceCascadeId: 'c1', forkAtStepIndex: 0, stepType: 'CORTEX_STEP_TYPE_USER_INPUT' }),
    /non-user-message step/
  );
  await assert.rejects(
    () => writeClient.call('CreateWorktree', {}),
    /RPC_INVALID_PARAMS/
  );
});

test('worktree-discovery & WorktreeSessionRegistry discover native ~/.gemini/antigravity/worktrees with origin=native', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-v239-native-wt-'));
  try {
    const repoDir = initTempGitRepo(tmpRoot);
    const nativeWtDir = path.join(tmpRoot, 'home', '.gemini', 'antigravity', 'worktrees', 'demo-repo', 'brave-fox');
    fs.mkdirSync(path.dirname(nativeWtDir), { recursive: true });
    execFileSync('git', ['worktree', 'add', '-b', 'brave-fox', nativeWtDir], { cwd: repoDir, stdio: 'ignore' });
    const realNativeWt = canonicalizePath(nativeWtDir) || fs.realpathSync(nativeWtDir);
    const realNativeWtKey = canonicalKey(realNativeWt);
    const repoDirKey = canonicalKey(repoDir);

    assert.equal(isNativeWorktreePath(realNativeWt), true);
    assert.equal(
      isNativeWorktreePath('C:\\Users\\demo\\.gemini\\antigravity\\worktrees\\demo-repo\\brave-fox'),
      true
    );
    assert.equal(isSafeSiblingWorktreeTarget(repoDir, realNativeWt, { branch: 'brave-fox' }), false);

    const discovery = createWorktreeDiscoveryService();
    const listRes = await discovery.listWorktrees({ root: repoDir, refresh: true });
    assert.equal(listRes.ok, true);
    assert.equal(listRes.isMultiWorktree, true);

    const nativeDto = listRes.worktrees.find((w) => canonicalKey(w.path) === realNativeWtKey);
    assert.ok(nativeDto, 'Native worktree must be discovered');
    assert.equal(nativeDto.origin, 'native');
    assert.equal(nativeDto.branch, 'brave-fox');
    assert.equal(nativeDto.allowed, true);
    assert.equal(nativeDto.exists, true);

    const mainDto = listRes.worktrees.find((w) => canonicalKey(w.path) === repoDirKey);
    assert.ok(mainDto);
    assert.equal(mainDto.origin, 'external');

    const registry = new WorktreeSessionRegistry({
      worktreeDiscovery: discovery,
      initialRoots: [repoDir],
      taskEventMonitor: {
        getSessionStates: () => [{
          sessionId: 'cascade-native-1',
          rawStatus: 'CASCADE_RUN_STATUS_IDLE',
          stepCount: 4,
          workspaceUris: [pathToFileUri(realNativeWt)],
          trajectory: {
            parentReferences: [{
              stepIndex: 3,
              stepType: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
              conversationId: 'cascade-parent-0'
            }]
          }
        }]
      }
    });
    const snap = await registry.refreshNow({ forceProbe: true });
    const nativeRec = snap.items.find((r) => canonicalKey(r.worktreePath) === realNativeWtKey);
    assert.ok(nativeRec, 'Native worktree must appear in WorktreeSessionRegistry');
    assert.equal(nativeRec.origin, 'native');
    assert.equal(canonicalKey(nativeRec.repoRoot), repoDirKey);
    assert.equal(nativeRec.sessionId, 'cascade-native-1');
    assert.deepEqual(nativeRec.forkedFrom, {
      conversationId: 'cascade-parent-0',
      stepIndex: 3,
      stepType: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE'
    });
    registry.dispose();
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('HostGitService: origin=native worktree 409 active-session conflict + ApprovalQueue + RecoveryPoint removal', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-v239-git-rm-'));
  try {
    const repoDir = initTempGitRepo(tmpRoot);
    const nativeWtDir = path.join(tmpRoot, 'home', '.gemini', 'antigravity', 'worktrees', 'demo-repo', 'swift-owl');
    fs.mkdirSync(path.dirname(nativeWtDir), { recursive: true });
    execFileSync('git', ['worktree', 'add', '-b', 'swift-owl', nativeWtDir], { cwd: repoDir, stdio: 'ignore' });
    const realNativeWt = canonicalizePath(nativeWtDir) || fs.realpathSync(nativeWtDir);

    const approvalQueue = new ApprovalQueue({ defaultTimeoutMs: 5000 });
    let activeForWt = [{ sessionId: 'sess-running-1', status: 'running', agentSource: 'antigravity' }];
    const gitSvc = new HostGitService({
      stateDir: path.join(tmpRoot, 'state'),
      approvalQueue,
      getActiveWorktreeSessions: () => activeForWt
    });

    const st = await gitSvc.getStatus({ repoPath: realNativeWt });
    assert.equal(st.ok, true);
    assert.equal(st.branch, 'swift-owl');

    // 1. Active session triggers 409 conflict without touching ApprovalQueue or deleting worktree
    await assert.rejects(
      () => gitSvc.removeWorktree({ repoPath: repoDir, worktreePath: realNativeWt }),
      (err) => err && err.code === 'GIT_WORKTREE_ACTIVE_SESSION' && err.statusCode === 409
    );
    assert.equal(fs.existsSync(realNativeWt), true);
    assert.equal(approvalQueue.list({ status: 'pending' }).length, 0);

    // 2. Idle session -> ApprovalQueue approval -> RecoveryPoint + safe removal
    activeForWt = [];
    const approvalPromise = new Promise((resolve) => {
      const check = () => {
        const pending = approvalQueue.list({ status: 'pending' });
        if (pending.length > 0) {
          approvalQueue.resolve(pending[0].approvalId, { decision: 'approved', decidedBy: 'test' });
          resolve();
        } else {
          setTimeout(check, 10);
        }
      };
      setTimeout(check, 10);
    });

    const rmRes = await gitSvc.removeWorktree({ repoPath: repoDir, worktreePath: realNativeWt });
    await approvalPromise;
    assert.equal(rmRes.ok, true);
    assert.equal(rmRes.removed, true);
    assert.ok(rmRes.recoveryPointId);
    assert.equal(fs.existsSync(realNativeWt), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('anchors.json hits sidebar.root, sidebar.conversationRows, settings.dialog on both <2.39 and >=2.39 DOM fixtures', () => {
  const registry = loadAnchorsRegistry();

  // <2.39 fixture
  const oldDoc = createMockDocument();
  const oldSidebar = oldDoc.createElement('aside');
  oldSidebar.setAttribute('data-testid', 'sidebar-panel');
  oldSidebar.className = 'bg-sidebar';
  const oldRow = oldDoc.createElement('div');
  oldRow.setAttribute('data-testid', 'conversation-row-sidebar');
  oldSidebar.appendChild(oldRow);
  oldDoc.body.appendChild(oldSidebar);
  const oldDialog = oldDoc.createElement('div');
  oldDialog.setAttribute('data-testid', 'settings-dialog');
  oldDialog.setAttribute('role', 'dialog');
  oldDoc.body.appendChild(oldDialog);
  const oldHealth = checkAnchorHealth(registry, '2.33.0', (sel) => oldDoc.querySelector(sel));
  assert.ok(oldHealth.matched['sidebar.root']);
  assert.ok(oldHealth.matched['sidebar.conversationRows']);
  assert.ok(oldHealth.matched['settings.dialog']);

  // >=2.39 fixture (legacy sidebar-panel, conversation-row-sidebar, settings-dialog removed)
  const v239Doc = createMockDocument();
  const v239Sidebar = v239Doc.createElement('aside');
  v239Sidebar.className = 'bg-sidebar';
  const v239List = v239Doc.createElement('div');
  v239List.setAttribute('data-testid', 'conversation-list-sidebar');
  const v239Row = v239Doc.createElement('button');
  v239Row.setAttribute('role', 'listitem');
  v239List.appendChild(v239Row);
  const v239Plugins = v239Doc.createElement('div');
  v239Plugins.setAttribute('data-testid', 'plugins-section');
  v239Sidebar.appendChild(v239List);
  v239Sidebar.appendChild(v239Plugins);
  v239Doc.body.appendChild(v239Sidebar);

  const v239Dialog = v239Doc.createElement('div');
  v239Dialog.setAttribute('role', 'dialog');
  const v239AccountNav = v239Doc.createElement('div');
  v239AccountNav.setAttribute('data-testid', 'settings-nav-item-Account');
  v239Dialog.appendChild(v239AccountNav);
  v239Doc.body.appendChild(v239Dialog);

  const v239Health = checkAnchorHealth(registry, '2.39.0', (sel) => v239Doc.querySelector(sel));
  assert.ok(v239Health.matched['sidebar.root'], 'v2.39 sidebar.root must match');
  assert.ok(v239Health.matched['sidebar.conversationRows'], 'v2.39 sidebar.conversationRows must match');
  assert.ok(v239Health.matched['settings.dialog'], 'v2.39 settings.dialog must match');

  const resolved239 = resolveAnchorSelectors('sidebar.root', '2.39.0', registry);
  assert.ok(resolved239.selectors.some((s) => s.includes('conversation-list-sidebar')));
  assert.ok(resolved239.selectors.some((s) => s.includes('plugins-section')));
});

test('normalizeForkedFrom normalizes trajectory.parentReferences', () => {
  assert.equal(normalizeForkedFrom(null), null);
  assert.equal(normalizeForkedFrom({ trajectory: { parentReferences: [] } }), null);
  assert.deepEqual(
    normalizeForkedFrom({
      trajectory: {
        parentReferences: [
          { stepIndex: 5, stepType: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', conversationId: 'conv-abc' }
        ]
      }
    }),
    {
      conversationId: 'conv-abc',
      stepIndex: 5,
      stepType: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE'
    }
  );
});
