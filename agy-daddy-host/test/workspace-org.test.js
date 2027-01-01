'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const {
  normalizeLocalPath,
  canonicalizePath,
  canonicalKey,
  isForbiddenSystemRoot,
  isTempBridgeWorkspace,
  isImplicitAppTempWorkspace,
  makeWorktreeId,
  matchWorktreeByLongestPrefix,
  matchPreferredWorktreeForSession,
  isSwarmWorkerCandidate,
  isLinkedWorktreeSwarmWorker,
  parseWorktreePorcelain,
  sortWorktreeSubgroups,
  isSafeSiblingWorktreeTarget,
  createWorktreeDiscoveryService,
  createSessionOrgCore,
  resolveAndValidateSessionTarget,
  createWorkspaceOrgRuntime
} = require('../src/core/workspace-org');
const { buildOrgBusSummary } = require('../src/core/workspace-org/session-org-core');

function cleanupDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

function initGitRepo(repoDir, branch = 'main') {
  fs.mkdirSync(repoDir, { recursive: true });
  execFileSync('git', ['init', '-b', branch], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: repoDir, stdio: 'ignore' });
  fs.writeFileSync(path.join(repoDir, 'README.md'), 'hello\n', 'utf8');
  execFileSync('git', ['add', 'README.md'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir, stdio: 'ignore' });
}

test('path-canonicalizer: file:// CJK decoding, deleted ancestor realpath, forbidden roots & nested longest-prefix matching', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-wo-canon-'));
  try {
    const cjkSub = path.join(base, '中文 目录', 'sub');
    fs.mkdirSync(cjkSub, { recursive: true });
    const uri = `file://${encodeURI(cjkSub)}/`;
    assert.equal(normalizeLocalPath(uri), path.resolve(cjkSub));

    // Deleted descendant under /tmp still expands symlinked ancestor (/tmp -> /private/tmp on macOS)
    const missingDescendant = path.join(base, 'deleted-dir', 'nested');
    const canonMissing = canonicalizePath(missingDescendant);
    const realBase = fs.realpathSync.native(base);
    assert.equal(canonMissing, path.join(realBase, 'deleted-dir', 'nested'));

    // Forbidden system roots
    assert.equal(isForbiddenSystemRoot('/'), true);
    assert.equal(isForbiddenSystemRoot('/etc'), true);
    assert.equal(isForbiddenSystemRoot('/System'), true);
    assert.equal(isForbiddenSystemRoot(path.join(os.homedir(), '.ssh')), true);
    assert.equal(isForbiddenSystemRoot('C:\\'), true);
    assert.equal(isForbiddenSystemRoot(cjkSub), false);

    // Longest-prefix matching with nested .worktrees/wt-inner inside repo
    const repo = path.join(realBase, 'repo');
    const innerWt = path.join(repo, '.worktrees', 'wt-inner');
    const candidates = [
      { worktreeId: makeWorktreeId(repo), path: repo, canonicalKey: canonicalKey(repo) },
      { worktreeId: makeWorktreeId(innerWt), path: innerWt, canonicalKey: canonicalKey(innerWt) }
    ];
    const hitInner = matchWorktreeByLongestPrefix(path.join(innerWt, 'src', 'index.js'), candidates);
    const hitMain = matchWorktreeByLongestPrefix(path.join(repo, 'src', 'index.js'), candidates);
    const hitSibling = matchWorktreeByLongestPrefix(path.join(realBase, 'repo-other', 'file.js'), candidates);
    assert.equal(hitInner?.worktreeId, makeWorktreeId(innerWt));
    assert.equal(hitMain?.worktreeId, makeWorktreeId(repo));
    assert.equal(hitSibling, null);

    // Temp workspace filtering: /var/folders/.../T/... must NOT be blocked as temp bridge workspace
    const macTmpProject = '/var/folders/3n/8vkwhj6x64dfnxs_mb25ztdc0000gn/T/agy-wo-wt-123/app-repo';
    const macTmpBridge = '/private/var/folders/3n/8vkwhj6x64dfnxs_mb25ztdc0000gn/T/magpie-agy-bridge-XVAljS';
    assert.equal(isTempBridgeWorkspace(macTmpProject), false);
    assert.equal(isTempBridgeWorkspace(macTmpBridge), true);
    assert.equal(isTempBridgeWorkspace('/tmp/magpie-agy-bridge-123'), true);
    assert.equal(isImplicitAppTempWorkspace(macTmpProject), false);

    // Outside test mode, implicit state.vscdb /var/folders/.../T/... paths are filtered while explicit seedRoots stay allowed
    const prevEnv = {
      AGY_DADDY_TEST_MODE: process.env.AGY_DADDY_TEST_MODE,
      NODE_ENV: process.env.NODE_ENV,
      NODE_TEST_CONTEXT: process.env.NODE_TEST_CONTEXT
    };
    try {
      delete process.env.AGY_DADDY_TEST_MODE;
      delete process.env.NODE_ENV;
      delete process.env.NODE_TEST_CONTEXT;
      assert.equal(isTempBridgeWorkspace(macTmpProject), false);
      assert.equal(isImplicitAppTempWorkspace(macTmpProject), true);
    } finally {
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  } finally {
    cleanupDir(base);
  }
});

test('worktree-discovery: porcelain states, deterministic sorting, cold .git/worktrees fallback, and sibling guard', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-wo-wt-'));
  try {
    const bareRepo = path.join(tmp, 'repo.git');
    const mainWt = path.join(tmp, 'repo');
    const featWt = path.join(tmp, 'repo-feat-auth');
    const lockedWt = path.join(tmp, 'repo-locked');
    const missingWt = path.join(tmp, 'repo-gone');

    const porcelain = [
      `worktree ${bareRepo}`,
      'bare',
      '',
      `worktree ${mainWt}`,
      'HEAD 1111111222222333333444444',
      'branch refs/heads/main',
      '',
      `worktree ${featWt}`,
      'HEAD aaaaaaa222222333333444444',
      'detached',
      '',
      `worktree ${lockedWt}`,
      'HEAD bbbbbbb222222333333444444',
      'branch refs/heads/hotfix',
      'locked reason',
      '',
      `worktree ${missingWt}`,
      'HEAD ccccccc222222333333444444',
      'branch refs/heads/old',
      'prunable gitdir file points to non-existent location',
      ''
    ].join('\n');

    fs.mkdirSync(bareRepo, { recursive: true });
    fs.mkdirSync(mainWt, { recursive: true });
    fs.mkdirSync(featWt, { recursive: true });
    fs.mkdirSync(lockedWt, { recursive: true });

    const parsed = parseWorktreePorcelain(porcelain, mainWt);
    assert.equal(parsed.length, 5);
    assert.equal(parsed[0].status, 'bare');
    assert.equal(parsed[1].isCurrent, true);
    assert.equal(parsed[1].status, 'ready');
    assert.equal(parsed[2].status, 'detached');
    assert.equal(parsed[3].status, 'locked');
    assert.equal(parsed[4].status, 'missing');

    const sorted = sortWorktreeSubgroups(parsed);
    assert.equal(sorted[0].path, canonicalizePath(mainWt));
    assert.equal(sorted[sorted.length - 1].bare || sorted[sorted.length - 1].status === 'missing', true);

    // Real git repo: discovery + cold cache fallback + safe sibling target validation
    const realRepo = path.join(tmp, 'app-repo');
    const siblingBranchDir = path.join(tmp, 'app-repo-feat-login');
    const bogusSibling = path.join(tmp, 'app-repo-other');
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-outside-'));
    try {
      initGitRepo(realRepo, 'main');
      assert.equal(isSafeSiblingWorktreeTarget(realRepo, siblingBranchDir, { branch: 'feat/login' }), true);
      assert.equal(isSafeSiblingWorktreeTarget(realRepo, bogusSibling, { branch: 'feat/login' }), false);
      assert.equal(isSafeSiblingWorktreeTarget(realRepo, outsideDir, { branch: 'feat/login' }), false);

      execFileSync('git', ['worktree', 'add', '-b', 'feat/login', siblingBranchDir], { cwd: realRepo, stdio: 'ignore' });
      const svc = createWorktreeDiscoveryService();

      // Before warm probe, cold fallback reads .git/worktrees/<name>/gitdir synchronously
      const coldRoots = svc.getAuthorizedWorktreeRoots([realRepo]);
      assert.equal(coldRoots.includes(canonicalizePath(realRepo)), true);
      assert.equal(coldRoots.includes(canonicalizePath(siblingBranchDir)), true);

      const listed = await svc.listWorktrees({ root: realRepo, refresh: true });
      assert.equal(listed.ok, true);
      assert.equal(listed.isGitRepo, true);
      assert.equal(listed.worktrees.length, 2);
      assert.equal(listed.isMultiWorktree, true);
    } finally {
      cleanupDir(outsideDir);
    }
  } finally {
    cleanupDir(tmp);
  }
});

test('session-org-core: group validation/fallback, collapsedNodes, cross-container lock & resolveAndValidateSessionTarget', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-wo-org-'));
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-wo-out-'));
  try {
    const repo = path.join(tmp, 'proj-repo');
    const wtFeat = path.join(tmp, 'proj-repo-feat-x');
    const bareRepo = path.join(tmp, 'bare-repo.git');
    initGitRepo(repo, 'main');
    execFileSync('git', ['worktree', 'add', '-b', 'feat/x', wtFeat], { cwd: repo, stdio: 'ignore' });
    fs.mkdirSync(bareRepo, { recursive: true });
    execFileSync('git', ['init', '--bare'], { cwd: bareRepo, stdio: 'ignore' });

    const runtime = createWorkspaceOrgRuntime();
    const orgPath = path.join(tmp, 'session-org.json');
    const core = createSessionOrgCore({
      orgPath,
      dbPath: null,
      worktreeDiscovery: runtime.worktreeDiscovery
    });

    // 1. Group name length bounds & atomic non-empty group delete fallback
    assert.equal(core.mutateGroup({ action: 'create', name: '   ' }).error, 'INVALID_GROUP_NAME');
    assert.equal(core.mutateGroup({ action: 'create', name: 'x'.repeat(65) }).error, 'INVALID_GROUP_NAME');
    const grpRes = core.mutateGroup({ action: 'create', name: 'Backend' });
    assert.equal(grpRes.ok, true);

    let savedProjId = '';
    core.mutateOrgAtomically((org) => {
      const p = core.materializeProjectInOrg(org, {
        id: 'proj-main',
        name: 'Proj Repo',
        rootPath: repo,
        groupId: grpRes.group.id
      });
      savedProjId = p.id;
      org.projectGroupMap[p.id] = grpRes.group.id;
      return { buildResult: (saved) => saved };
    });
    const delGrp = core.mutateGroup({ action: 'delete', id: grpRes.group.id });
    assert.equal(delGrp.ok, true);
    assert.equal(delGrp.movedProjectCount, 1);
    assert.deepEqual(delGrp.movedProjectIds, [savedProjId]);

    // 2. Collapse state persistence for project & worktree
    const wtId = makeWorktreeId(wtFeat);
    assert.equal(core.setNodeCollapsed({ nodeType: 'project', nodeId: savedProjId, collapsed: true }).ok, true);
    assert.equal(core.setNodeCollapsed({ nodeType: 'worktree', nodeId: wtId, collapsed: true }).ok, true);
    assert.equal(core.setNodeCollapsed({ nodeType: 'bad', nodeId: 'x', collapsed: true }).statusCode, 400);
    const snap = core.getOrg();
    assert.equal(snap.collapsedNodes.projects[savedProjId], true);
    assert.equal(snap.collapsedNodes.worktrees[wtId], true);

    // 3. Reorder cross-container move rejection & topology dynamic preservation
    core.bindSessionWorkspace('cid-1', { worktreeId: wtId, workspacePath: wtFeat });
    const crossMove = core.reorderOrg({
      targetType: 'session',
      zone: 'normal',
      containerId: makeWorktreeId(repo),
      orderedIds: ['cid-1'],
      sessionContainers: { 'cid-1': wtId }
    });
    assert.equal(crossMove.ok, false);
    assert.equal(crossMove.statusCode, 409);
    assert.equal(crossMove.error, 'CROSS_CONTAINER_SESSION_MOVE_FORBIDDEN');

    core.mutateOrgAtomically((org) => {
      org.sessionOrder[savedProjId] = { pinned: ['cid-1'], normal: ['cid-2'] };
      return { buildResult: (saved) => saved };
    });
    const mainWtId = makeWorktreeId(repo);
    const topoUpgrade = core.syncWorktreeTopology({
      repoProjectId: savedProjId,
      mainWorktreeId: mainWtId,
      isMultiWorktree: true,
      missingWorktrees: [
        { worktreeId: 'wt-gone', repoRootPath: repo, path: path.join(tmp, 'proj-repo-gone'), branch: 'old' }
      ]
    });
    assert.equal(topoUpgrade.ok, true);
    assert.equal(core.loadPersistedOrg().sessionOrder[mainWtId].pinned.includes('cid-1'), true);
    assert.equal(Boolean(core.loadPersistedOrg().worktreeTombstones['wt-gone']), true);

    const topoDowngrade = core.syncWorktreeTopology({
      repoProjectId: savedProjId,
      mainWorktreeId: mainWtId,
      isMultiWorktree: false
    });
    assert.equal(topoDowngrade.ok, true);
    assert.equal(core.loadPersistedOrg().sessionOrder[savedProjId].normal.includes('cid-2'), true);

    // 4. resolveAndValidateSessionTarget checks
    await runtime.worktreeDiscovery.warmRoots([repo, bareRepo], { refresh: true });
    const validTarget = await resolveAndValidateSessionTarget(
      { projectId: savedProjId, worktreePath: wtFeat },
      { getAllowedRoots: () => [repo], worktreeDiscovery: runtime.worktreeDiscovery }
    );
    assert.equal(validTarget.ok, true);
    assert.equal(validTarget.worktreeId, wtId);

    const missingRes = await resolveAndValidateSessionTarget(
      { worktreePath: path.join(tmp, 'does-not-exist') },
      { getAllowedRoots: () => [repo], worktreeDiscovery: runtime.worktreeDiscovery }
    );
    assert.equal(missingRes.ok, false);
    assert.equal(missingRes.statusCode, 404);
    assert.equal(missingRes.error, 'WORKTREE_PATH_MISSING');

    const bareRes = await resolveAndValidateSessionTarget(
      { worktreePath: bareRepo },
      { getAllowedRoots: () => [bareRepo], worktreeDiscovery: runtime.worktreeDiscovery }
    );
    assert.equal(bareRes.ok, false);
    assert.equal(bareRes.statusCode, 400);
    assert.equal(bareRes.error, 'WORKTREE_IS_BARE');

    const outRes = await resolveAndValidateSessionTarget(
      { worktreePath: outsideDir },
      { getAllowedRoots: () => [repo], worktreeDiscovery: runtime.worktreeDiscovery }
    );
    assert.equal(outRes.ok, false);
    assert.equal(outRes.statusCode, 403);
    assert.equal(outRes.error, 'PATH_OUTSIDE_WORKSPACE');

    const sysRes = await resolveAndValidateSessionTarget(
      { worktreePath: '/' },
      { getAllowedRoots: () => [repo], worktreeDiscovery: runtime.worktreeDiscovery }
    );
    assert.equal(sysRes.ok, false);
    assert.equal(sysRes.statusCode, 403);
    assert.equal(sysRes.error, 'FORBIDDEN_SYSTEM_ROOT');
  } finally {
    cleanupDir(tmp);
    cleanupDir(outsideDir);
  }
});

test('workspace-org: filters named subagents & CLI-only DB project spam, preserves nativeProjectId, and notifies on cold worktree discovery', async () => {
  const { DatabaseSync } = require('node:sqlite');
  const url = require('node:url');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-ws-org-native-'));
  try {
    const repo = path.join(tmp, 'prd');
    const wtNext = path.join(tmp, 'prd-next');
    const cliJunk = path.join(tmp, 'cli-junk');
    fs.mkdirSync(cliJunk, { recursive: true });
    initGitRepo(repo, 'main');
    execFileSync('git', ['worktree', 'add', '-b', 'hubo/next-fork', wtNext], { cwd: repo, stdio: 'ignore' });
    const realRepo = fs.realpathSync.native(repo);
    const realWtNext = fs.realpathSync.native(wtNext);
    const realCliJunk = fs.realpathSync.native(cliJunk);

    const dbPath = path.join(tmp, 'conversation_summaries.db');
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE conversation_summaries (
        conversation_id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT '',
        preview TEXT NOT NULL DEFAULT '',
        step_count INTEGER NOT NULL DEFAULT 0,
        last_modified_time TEXT NOT NULL DEFAULT '',
        workspace_uris TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT '',
        project_id TEXT NOT NULL DEFAULT '',
        agent_name TEXT NOT NULL DEFAULT '',
        parent_conversation_id TEXT NOT NULL DEFAULT '',
        nesting_depth INTEGER NOT NULL DEFAULT 0,
        group_id TEXT NOT NULL DEFAULT ''
      );
    `);
    const nativeUuid = '8e583a6a-fbdb-49ef-ac7b-d070004a02b9';
    const repoUri = url.pathToFileURL(realRepo).href;
    const nextUri = url.pathToFileURL(realWtNext).href;
    const cliUri = url.pathToFileURL(realCliJunk).href;
    db.prepare(`
      INSERT INTO conversation_summaries (conversation_id, title, step_count, last_modified_time, workspace_uris, status, source, project_id, agent_name)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run('cid-main', 'Main PRD Chat', 5, '2026-12-01T10:00:00Z', JSON.stringify([repoUri]), 'CASCADE_RUN_STATUS_IDLE', '', nativeUuid, '');
    db.prepare(`
      INSERT INTO conversation_summaries (conversation_id, title, step_count, last_modified_time, workspace_uris, status, source, project_id, agent_name)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run('cid-next', 'Next Fork Chat', 3, '2026-12-01T11:00:00Z', JSON.stringify([nextUri]), 'CASCADE_RUN_STATUS_IDLE', '', nativeUuid, '');
    db.prepare(`
      INSERT INTO conversation_summaries (conversation_id, title, step_count, last_modified_time, workspace_uris, status, source, project_id, agent_name)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run('cid-subagent', '', 4, '2026-12-01T11:05:00Z', JSON.stringify([repoUri]), 'CASCADE_RUN_STATUS_IDLE', '', nativeUuid, 'research');
    db.prepare(`
      INSERT INTO conversation_summaries (conversation_id, title, step_count, last_modified_time, workspace_uris, status, source, project_id, agent_name)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run('cid-cli', 'CLI Run', 2, '2026-12-01T09:00:00Z', JSON.stringify([cliUri]), 'CASCADE_RUN_STATUS_IDLE', 'CORTEX_TRAJECTORY_SOURCE_CLI', 'default-cli-project', '');
    db.close();

    const runtime = createWorkspaceOrgRuntime();
    const events = [];
    const unsub = runtime.worktreeDiscovery.onWorktreeUpdated((ev) => events.push(ev));
    const core = runtime.createSessionOrgCore({
      orgPath: path.join(tmp, 'session-org.json'),
      dbPath,
      worktreeDiscovery: runtime.worktreeDiscovery
    });

    const dbRoots = core.getKnownDbWorkspaceRoots();
    assert.equal(dbRoots.some((r) => r.includes('cli-junk')), false, 'CLI-only workspaces must not be warmed as projects');
    await runtime.worktreeDiscovery.warmRoots(dbRoots, { refresh: false, softTimeoutMs: 2000 });
    assert.ok(events.some((e) => e.action === 'discover' && e.isMultiWorktree), 'Cold discovery must emit worktree.updated');
    unsub();

    const enriched = core.enrichSessionsAndOrg({
      rpcSessions: [
        { cascadeId: 'cid-main', title: 'Main PRD Chat', workspaceUri: repoUri, nativeProjectId: nativeUuid, lastModifiedTime: '2026-12-01T10:00:00Z' },
        { cascadeId: 'cid-next', title: 'Next Fork Chat', workspaceUri: nextUri, nativeProjectId: nativeUuid, lastModifiedTime: '2026-12-01T11:00:00Z' },
        { cascadeId: 'cid-subagent', title: '', workspaceUri: repoUri, nativeProjectId: nativeUuid, lastModifiedTime: '2026-12-01T11:05:00Z' }
      ],
      includeArchived: false
    });

    assert.equal(enriched.sessions.some((s) => s.cascadeId === 'cid-subagent'), false, 'Named subagent (agent_name=research) must be hidden');
    assert.equal(enriched.projects.some((p) => p.id === 'default-cli-project' || p.name === 'cli-junk'), false, 'CLI-only projects must not pollute sidebar');
    const prdProj = enriched.projects.find((p) => p.name === 'prd');
    assert.ok(prdProj, 'Unified prd project must exist');
    assert.equal(prdProj.nativeProjectId, nativeUuid);
    assert.equal(prdProj.isMultiWorktree, true);
    assert.equal(prdProj.worktrees.length, 2);
    const nextWt = prdProj.worktrees.find((w) => w.branch === 'hubo/next-fork');
    assert.ok(nextWt && nextWt.sessionCount === 1 && nextWt.latestSessionTime === '2026-12-01T11:00:00Z');
  } finally {
    cleanupDir(tmp);
  }
});

test('side-channel & zero-input ghost sessions are excluded from visible sessions and worktree counts without hiding normal sessions', async () => {
  const { DatabaseSync } = require('node:sqlite');
  const url = require('node:url');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-ws-org-sidechannel-'));
  try {
    const repo = path.join(tmp, 'app');
    const wtFeat = path.join(tmp, 'app-feat');
    initGitRepo(repo, 'main');
    execFileSync('git', ['worktree', 'add', '-b', 'feat/side-test', wtFeat], { cwd: repo, stdio: 'ignore' });
    const realRepo = fs.realpathSync.native(repo);
    const realWtFeat = fs.realpathSync.native(wtFeat);
    const repoUri = url.pathToFileURL(realRepo).href;
    const featUri = url.pathToFileURL(realWtFeat).href;

    const dbPath = path.join(tmp, 'conversation_summaries.db');
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE conversation_summaries (
        conversation_id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT '',
        preview TEXT NOT NULL DEFAULT '',
        step_count INTEGER NOT NULL DEFAULT 0,
        last_modified_time TEXT NOT NULL DEFAULT '',
        workspace_uris TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT '',
        project_id TEXT NOT NULL DEFAULT '',
        agent_name TEXT NOT NULL DEFAULT '',
        parent_conversation_id TEXT NOT NULL DEFAULT '',
        nesting_depth INTEGER NOT NULL DEFAULT 0,
        group_id TEXT NOT NULL DEFAULT '',
        last_user_input_step_index INTEGER NOT NULL DEFAULT -1,
        last_user_input_time TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE conversation_parents (
        conversation_id TEXT PRIMARY KEY,
        parent_id TEXT NOT NULL
      );
    `);
    const ins = db.prepare(`
      INSERT INTO conversation_summaries (
        conversation_id, title, preview, step_count, last_modified_time,
        workspace_uris, status, source, project_id, agent_name,
        parent_conversation_id, nesting_depth, group_id,
        last_user_input_step_index, last_user_input_time
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    // 1. Normal user session in main worktree
    ins.run('ses-normal', 'Normal Session', 'hello', 10, '2026-12-01T10:00:00Z', JSON.stringify([repoUri]), 'CASCADE_RUN_STATUS_IDLE', '', '', '', '', 0, '', 8, '2026-12-01T09:58:00Z');
    // 2. Historical normal session with last_user_input_step_index = -1 but real title & steps (MUST remain visible!)
    ins.run('ses-legacy-real', 'Legacy Real Session', 'old chat', 42, '2026-12-01T08:00:00Z', JSON.stringify([featUri]), 'CASCADE_RUN_STATUS_IDLE', '', '', '', '', 0, '', -1, '2026-12-01T07:50:00Z');
    // 3. Empty zero-step ghost session (last_user_input_step_index = -1, step_count = 0, no title/preview)
    ins.run('ses-empty-ghost', '', '', 0, '2026-12-01T12:55:00Z', JSON.stringify([repoUri]), 'CASCADE_RUN_STATUS_IDLE', '', '', '', '', 0, '', -1, '');
    // 4. Parent-linked side-channel session via conversation_parents table
    db.prepare('INSERT INTO conversation_parents (conversation_id, parent_id) VALUES (?, ?)').run('ses-parent-side', 'ses-normal');
    db.close();

    const runtime = createWorkspaceOrgRuntime();
    const core = runtime.createSessionOrgCore({
      orgPath: path.join(tmp, 'session-org.json'),
      dbPath,
      worktreeDiscovery: runtime.worktreeDiscovery
    });
    await runtime.worktreeDiscovery.warmRoots([realRepo, realWtFeat], { refresh: true, softTimeoutMs: 2000 });

    const enriched = core.enrichSessionsAndOrg({
      rpcSessions: [
        { cascadeId: 'ses-normal', title: 'Normal Session', stepCount: 10, workspaceUri: repoUri, lastModifiedTime: '2026-12-01T10:00:00Z' },
        { cascadeId: 'ses-legacy-real', title: 'Legacy Real Session', stepCount: 42, workspaceUri: featUri, lastModifiedTime: '2026-12-01T08:00:00Z' },
        { cascadeId: 'ses-empty-ghost', title: '', summary: '', stepCount: 0, workspaceUri: repoUri, lastModifiedTime: '2026-12-01T12:55:00Z' },
        { cascadeId: 'ses-btw-side', title: 'Side Question', stepCount: 2, workspaceUri: repoUri, trajectoryType: 'CORTEX_TRAJECTORY_TYPE_SIDE_QUESTION', lastModifiedTime: '2026-12-01T12:56:00Z' },
        { cascadeId: 'ses-channel-side', title: 'Side Channel', stepCount: 2, workspaceUri: featUri, trajectoryType: 'SIDE_CHANNEL', lastModifiedTime: '2026-12-01T12:57:00Z' },
        { cascadeId: 'ses-parent-side', title: 'Parent Linked Side', stepCount: 2, workspaceUri: repoUri, lastModifiedTime: '2026-12-01T12:58:00Z' },
        { cascadeId: 'ses-tag-side', title: 'Tagged Side', stepCount: 2, workspaceUri: repoUri, tags: ['side-chat'], lastModifiedTime: '2026-12-01T12:59:00Z' },
        { cascadeId: 'ses-root-side', title: 'Root Linked Side', stepCount: 2, workspaceUri: repoUri, rootConversationId: 'ses-normal', lastModifiedTime: '2026-12-01T12:59:30Z' },
        { cascadeId: 'ses-new-user', title: '', summary: '', stepCount: 0, recentlyCreated: true, workspaceUri: repoUri, lastModifiedTime: '2026-12-01T10:05:00Z' }
      ],
      includeArchived: false
    });

    const visibleIds = enriched.sessions.map((s) => s.cascadeId);
    assert.deepEqual(
      visibleIds.sort(),
      ['ses-legacy-real', 'ses-new-user', 'ses-normal'],
      'Only real user sessions and brand-new user sessions may appear in visibleSessions'
    );

    const appProj = enriched.projects.find((p) => p.name === 'app');
    assert.ok(appProj && appProj.isMultiWorktree, 'Project app must exist as multi-worktree');
    const mainWt = appProj.worktrees.find((w) => w.isMain);
    const featWt = appProj.worktrees.find((w) => w.branch === 'feat/side-test');
    assert.equal(mainWt.sessionCount, 2, 'Main worktree count must exclude all side-channel and empty ghost sessions');
    assert.equal(mainWt.latestSessionTime, '2026-12-01T10:05:00Z', 'Main worktree latestSessionTime must not be polluted by ghost/side-channel timestamps');
    assert.equal(featWt.sessionCount, 1, 'Feature worktree count must exclude SIDE_CHANNEL session');
    assert.equal(featWt.latestSessionTime, '2026-12-01T08:00:00Z', 'Feature worktree latestSessionTime must stay at legacy real session timestamp');
  } finally {
    cleanupDir(tmp);
  }
});

test('setNodeCollapsed stays consistent across project aliases/merged IDs and archive returns archivedProjects map', async () => {
  const url = require('node:url');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-ws-org-collapse-'));
  try {
    const repo = path.join(tmp, 'repo-collapse');
    fs.mkdirSync(repo, { recursive: true });
    execFileSync('git', ['init', '-b', 'main'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repo, stdio: 'ignore' });
    fs.writeFileSync(path.join(repo, 'README.md'), '# hello\n', 'utf8');
    execFileSync('git', ['add', '.'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repo, stdio: 'ignore' });

    const realRepo = fs.realpathSync.native(repo);
    const repoUri = url.pathToFileURL(realRepo).href;

    const runtime = createWorkspaceOrgRuntime();
    const core = runtime.createSessionOrgCore({
      orgPath: path.join(tmp, 'session-org.json'),
      dbPath: path.join(tmp, 'missing.db'),
      worktreeDiscovery: runtime.worktreeDiscovery
    });

    const created = core.mutateProject({
      action: 'create',
      name: 'Repo Collapse',
      rootPath: realRepo,
      workspaceUri: repoUri
    });
    assert.equal(created.ok, true);
    const canonicalId = created.project.id;
    const aliasId = (created.project.aliases || []).find((a) => a !== canonicalId);
    assert.ok(aliasId, 'Persisted project must have at least one derived alias');

    // Collapsing via alias ID must mark project collapsed and mirror collapsedNodes for canonical ID
    const colRes = core.setNodeCollapsed({
      nodeType: 'project',
      id: aliasId,
      rootPath: realRepo,
      collapsed: true
    });
    assert.equal(colRes.ok, true);

    const enrichedCollapsed = core.enrichSessionsAndOrg({ rpcSessions: [], includeArchived: false });
    const projCollapsed = enrichedCollapsed.projects.find((p) => p.id === canonicalId);
    assert.ok(projCollapsed);
    assert.equal(projCollapsed.collapsed, true);
    assert.equal(enrichedCollapsed.collapsedNodes.projects[canonicalId], true);

    // Expanding via canonical ID must clear both canonical and alias keys
    const expRes = core.setNodeCollapsed({
      nodeType: 'project',
      id: canonicalId,
      aliasIds: [aliasId],
      collapsed: false
    });
    assert.equal(expRes.ok, true);
    assert.equal(expRes.collapsedNodes.projects[canonicalId], undefined);
    assert.equal(expRes.collapsedNodes.projects[aliasId], undefined);

    const enrichedExpanded = core.enrichSessionsAndOrg({ rpcSessions: [], includeArchived: false });
    const projExpanded = enrichedExpanded.projects.find((p) => p.id === canonicalId);
    assert.equal(projExpanded.collapsed, false);

    // Archiving project must include archivedProjects map in mutation result for instant UI update
    const archRes = core.mutateProject({
      action: 'archive',
      id: canonicalId,
      archived: true,
      rootPath: realRepo
    });
    assert.equal(archRes.ok, true);
    assert.ok(archRes.archivedProjects && archRes.archivedProjects[canonicalId], 'Archive response must include archivedProjects map');
  } finally {
    cleanupDir(tmp);
  }
});

test('includeCliSessions=false hides CLI sessions/projects by default, includeCliSessions=true merges RPC & DB CLI sessions with isCli and preview title fallback', async () => {
  const { DatabaseSync } = require('node:sqlite');
  const url = require('node:url');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-ws-org-cli-opt-'));
  try {
    const repo = path.join(tmp, 'my-repo');
    const cliOnlyDir = path.join(tmp, 'cli-only-proj');
    initGitRepo(repo, 'main');
    fs.mkdirSync(cliOnlyDir, { recursive: true });
    const realRepo = fs.realpathSync.native(repo);
    const realCliOnly = fs.realpathSync.native(cliOnlyDir);
    const repoUri = url.pathToFileURL(realRepo).href;
    const cliOnlyUri = url.pathToFileURL(realCliOnly).href;

    const dbPath = path.join(tmp, 'conversation_summaries.db');
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE conversation_summaries (
        conversation_id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT '',
        preview TEXT NOT NULL DEFAULT '',
        step_count INTEGER NOT NULL DEFAULT 0,
        last_modified_time TEXT NOT NULL DEFAULT '',
        workspace_uris TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT '',
        project_id TEXT NOT NULL DEFAULT '',
        agent_name TEXT NOT NULL DEFAULT '',
        parent_conversation_id TEXT NOT NULL DEFAULT '',
        nesting_depth INTEGER NOT NULL DEFAULT 0,
        group_id TEXT NOT NULL DEFAULT ''
      );
    `);
    db.prepare(`
      INSERT INTO conversation_summaries (conversation_id, title, preview, step_count, last_modified_time, workspace_uris, status, source, project_id, agent_name)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run('cid-desktop', 'Desktop Task', 'Desktop prompt', 4, '2026-12-01T10:00:00Z', JSON.stringify([repoUri]), 'CASCADE_RUN_STATUS_IDLE', '', '', '');
    db.prepare(`
      INSERT INTO conversation_summaries (conversation_id, title, preview, step_count, last_modified_time, workspace_uris, status, source, project_id, agent_name)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run('cid-cli-db', '', 'Run CLI unit tests on my-repo', 6, '2026-12-01T11:00:00Z', JSON.stringify([repoUri]), 'CASCADE_RUN_STATUS_IDLE', 'CORTEX_TRAJECTORY_SOURCE_CLI', 'default-cli-project', '');
    db.prepare(`
      INSERT INTO conversation_summaries (conversation_id, title, preview, step_count, last_modified_time, workspace_uris, status, source, project_id, agent_name)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run('cid-cli-only', 'CLI Standalone Project Run', 'Preview text', 3, '2026-12-01T11:30:00Z', JSON.stringify([cliOnlyUri]), 'CASCADE_RUN_STATUS_IDLE', 'CORTEX_TRAJECTORY_SOURCE_CLI', 'default-cli-project', '');
    db.prepare(`
      INSERT INTO conversation_summaries (conversation_id, title, preview, step_count, last_modified_time, workspace_uris, status, source, project_id, agent_name)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run('cid-cli-sub', 'Hidden Subagent', '', 2, '2026-12-01T11:35:00Z', JSON.stringify([repoUri]), 'CASCADE_RUN_STATUS_IDLE', 'CORTEX_TRAJECTORY_SOURCE_CLI', 'default-cli-project', 'research');
    db.close();

    const runtime = createWorkspaceOrgRuntime();
    const core = runtime.createSessionOrgCore({
      orgPath: path.join(tmp, 'session-org.json'),
      dbPath,
      worktreeDiscovery: runtime.worktreeDiscovery
    });

    const rpcInput = [
      { cascadeId: 'cid-desktop', title: 'Desktop Task', workspaceUri: repoUri, lastModifiedTime: '2026-12-01T10:00:00Z' },
      { cascadeId: 'cid-cli-rpc', title: 'CLI RPC Session', workspaceUri: repoUri, source: 'CORTEX_TRAJECTORY_SOURCE_CLI', lastModifiedTime: '2026-12-01T12:00:00Z' }
    ];

    // Default (includeCliSessions: false) -> excludes both RPC CLI & DB CLI sessions and CLI-only roots
    assert.equal(core.getKnownDbWorkspaceRoots().some((r) => r.includes('cli-only-proj')), false);
    const offRes = core.enrichSessionsAndOrg({ rpcSessions: rpcInput, includeArchived: false });
    assert.deepEqual(offRes.sessions.map((s) => s.cascadeId), ['cid-desktop']);
    assert.equal(offRes.projects.some((p) => p.name === 'cli-only-proj'), false);
    assert.equal(offRes.projects.find((p) => p.name === 'my-repo')?.sessionCount, 1);

    // Enabled (includeCliSessions: true) -> includes RPC CLI + DB CLI (not subagent), marks isCli, uses preview fallback title
    assert.equal(core.getKnownDbWorkspaceRoots({ includeCliSessions: true }).some((r) => r.includes('cli-only-proj')), true);
    const onRes = core.enrichSessionsAndOrg({ rpcSessions: rpcInput, includeArchived: false, includeCliSessions: true });
    const ids = onRes.sessions.map((s) => s.cascadeId);
    assert.equal(ids.includes('cid-desktop'), true);
    assert.equal(ids.includes('cid-cli-rpc'), true);
    assert.equal(ids.includes('cid-cli-db'), true);
    assert.equal(ids.includes('cid-cli-only'), true);
    assert.equal(ids.includes('cid-cli-sub'), false, 'CLI subagents must stay hidden');

    const desktopSes = onRes.sessions.find((s) => s.cascadeId === 'cid-desktop');
    const cliDbSes = onRes.sessions.find((s) => s.cascadeId === 'cid-cli-db');
    const cliRpcSes = onRes.sessions.find((s) => s.cascadeId === 'cid-cli-rpc');
    assert.equal(desktopSes.isCli, false);
    assert.equal(cliRpcSes.isCli, true);
    assert.equal(cliDbSes.isCli, true);
    assert.equal(cliDbSes.title, 'Run CLI unit tests on my-repo');
    assert.equal(onRes.projects.find((p) => p.name === 'my-repo')?.sessionCount, 3);
    assert.ok(onRes.projects.find((p) => p.name === 'cli-only-proj'), 'CLI-only project appears when includeCliSessions=true');
  } finally {
    cleanupDir(tmp);
  }
});

test('cliTrustedProjects metadata is isolated from shared org.projects, migrates legacy entries, and re-validates trust on load', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-ws-cli-trust-'));
  try {
    const orgPath = path.join(tmp, 'session-org.json');
    const cliRepo = path.join(tmp, 'cli-repo');
    const manualRepo = path.join(tmp, 'manual-repo');
    const legacyCliRepo = path.join(tmp, 'legacy-cli-repo');
    fs.mkdirSync(cliRepo, { recursive: true });
    fs.mkdirSync(manualRepo, { recursive: true });
    fs.mkdirSync(legacyCliRepo, { recursive: true });

    const realCli = canonicalizePath(cliRepo);
    const realManual = canonicalizePath(manualRepo);
    const realLegacyCli = canonicalizePath(legacyCliRepo);

    // Seed legacy org JSON where a cli-trusted project was written into shared projects[]
    fs.writeFileSync(orgPath, JSON.stringify({
      version: 2,
      revision: 1,
      projects: [
        { id: 'ws:legacy-cli:1111', name: 'legacy-cli-repo', rootPath: realLegacyCli, source: 'cli-trusted' }
      ]
    }), 'utf8');

    const core = createSessionOrgCore({ orgPath, dbPath: null });
    const migrated = core.loadPersistedOrg();
    assert.equal(migrated.projects.length, 0, 'Legacy cli-trusted entry must be migrated out of shared org.projects');
    assert.equal(migrated.cliTrustedProjects.length, 1);
    assert.equal(migrated.cliTrustedProjects[0].rootPath, realLegacyCli);

    assert.equal(core.mutateProject({ action: 'create', rootPath: realManual, name: 'Manual Repo' }).ok, true);
    const grpRes = core.mutateGroup({ action: 'upsert', name: 'CLI Group' });
    assert.equal(grpRes.ok, true);

    assert.equal(core.togglePin({
      type: 'project',
      id: 'ws:cli-repo:2222',
      rootPath: realCli,
      projectName: 'cli-repo',
      source: 'cli-trusted',
      pinned: true
    }).ok, true);
    assert.equal(core.mutateGroup({
      action: 'assign',
      groupId: grpRes.group.id,
      projectId: 'ws:cli-repo:2222',
      rootPath: realCli,
      source: 'cli-trusted'
    }).ok, true);

    const afterPin = core.loadPersistedOrg();
    assert.equal(afterPin.projects.some((p) => p.rootPath === realCli), false, 'CLI project must never enter shared org.projects');
    assert.equal(afterPin.projects.some((p) => p.rootPath === realManual), true);
    assert.equal(afterPin.cliTrustedProjects.some((p) => p.rootPath === realCli), true);
    assert.equal(buildOrgBusSummary(afterPin).projects.some((p) => p.rootPath === realCli), false);

    // Trust active -> visible with pinned & groupId preserved
    const trustedRes = core.enrichSessionsAndOrg({
      rpcSessions: [],
      allowedRoots: [realManual],
      includeCliTrustedProjects: true,
      cliTrustedRoots: [realCli]
    });
    const cliEntry = trustedRes.projects.find((p) => p.rootPath === realCli);
    assert.ok(cliEntry);
    assert.equal(cliEntry.pinned, true);
    assert.equal(cliEntry.groupId, grpRes.group.id);

    // Trust revoked (cliTrustedRoots: []) even while includeCliTrustedProjects: true -> hidden, manual stays
    const revokedRes = core.enrichSessionsAndOrg({
      rpcSessions: [],
      allowedRoots: [realManual],
      includeCliTrustedProjects: true,
      cliTrustedRoots: []
    });
    assert.equal(revokedRes.projects.some((p) => p.rootPath === realCli), false);
    assert.equal(revokedRes.projects.some((p) => p.rootPath === realManual), true);

    // Manual creation on previously cli-trusted path promotes it into shared org.projects as 'local'
    const promoteRes = core.mutateProject({ action: 'create', rootPath: realCli, name: 'Promoted Manual' });
    assert.equal(promoteRes.ok, true);
    const afterPromote = core.loadPersistedOrg();
    assert.equal(afterPromote.projects.some((p) => p.rootPath === realCli && p.source === 'local'), true);
    assert.equal(afterPromote.cliTrustedProjects.some((p) => p.rootPath === realCli), false);
  } finally {
    cleanupDir(tmp);
  }
});

test('materializeProjectInOrg promotion applies submitted name, icon, groupId, groupIds, and projectOrder on pinned CLI project', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-ws-cli-promote-'));
  try {
    const orgPath = path.join(tmp, 'session-org.json');
    const cliRepo = path.join(tmp, 'cli-promote-repo');
    const cliUngroupRepo = path.join(tmp, 'cli-ungroup-repo');
    fs.mkdirSync(cliRepo, { recursive: true });
    fs.mkdirSync(cliUngroupRepo, { recursive: true });

    const realCli = canonicalizePath(cliRepo);
    const realUngroupCli = canonicalizePath(cliUngroupRepo);
    const core = createSessionOrgCore({ orgPath, dbPath: null });

    const origGrp = core.mutateGroup({ action: 'upsert', name: 'Original CLI group' }).group;
    const targetGrp = core.mutateGroup({ action: 'upsert', name: 'Target Web group' }).group;

    // Seed a pinned + grouped CLI project with an old custom name
    assert.equal(core.togglePin({
      type: 'project',
      id: 'ws:cli-promote:1001',
      rootPath: realCli,
      projectName: 'Old CLI name',
      source: 'cli-trusted',
      pinned: true
    }).ok, true);
    assert.equal(core.mutateProject({
      action: 'update',
      id: 'ws:cli-promote:1001',
      rootPath: realCli,
      name: 'Old CLI name',
      groupId: origGrp.id,
      source: 'cli-trusted'
    }).ok, true);

    // Promote via materializeProjectInOrg inside mutateOrgAtomically (mirrors Web/Remote createProject with existing custom normal order)
    const promoted = core.mutateOrgAtomically((org) => {
      org.projectOrder[origGrp.id] = { pinned: ['ws:cli-promote:1001'], normal: [] };
      org.projectOrder[targetGrp.id] = { pinned: [], normal: ['p-alpha', 'p-beta'] };
      const p = core.materializeProjectInOrg(org, {
        id: 'proj_web_new_1',
        name: 'Web Chosen Name',
        icon: '🚀',
        rootPath: realCli,
        groupId: targetGrp.id,
        source: 'local',
        syncedFromApp: false
      });
      // Simulate an unsafe caller appending promoted ID into normal without checking pins
      org.projectOrder[targetGrp.id].normal.unshift(p.id);
      return { buildResult: () => p };
    });

    assert.equal(promoted.name, 'Web Chosen Name');
    assert.equal(promoted.icon, '🚀');
    assert.equal(promoted.groupId, targetGrp.id);
    assert.equal(promoted.source, 'local');

    const saved = core.loadPersistedOrg();
    assert.equal(saved.cliTrustedProjects.some((p) => p.rootPath === realCli), false);
    const savedProj = saved.projects.find((p) => p.rootPath === realCli);
    assert.ok(savedProj);
    assert.equal(savedProj.name, 'Web Chosen Name');
    assert.equal(savedProj.groupId, targetGrp.id);
    assert.equal(saved.projectGroupMap[savedProj.id], targetGrp.id);
    assert.equal(saved.groups.find((g) => g.id === origGrp.id).projectIds.includes(savedProj.id), false);
    assert.equal(saved.groups.find((g) => g.id === targetGrp.id).projectIds.includes(savedProj.id), true);
    assert.equal(saved.projectOrder[origGrp.id].pinned.includes(savedProj.id), false);
    assert.equal(saved.projectOrder[targetGrp.id].pinned.includes(savedProj.id), true);
    assert.deepEqual(saved.projectOrder[targetGrp.id].normal, ['p-alpha', 'p-beta']);
    const replayRes = core.reorderOrg({
      targetType: 'project',
      containerId: targetGrp.id,
      zone: 'normal',
      orderedIds: saved.projectOrder[targetGrp.id].normal
    });
    assert.equal(replayRes.ok, true);

    // Also test promoting a grouped CLI project explicitly with groupId: null (ungrouped)
    assert.equal(core.mutateProject({
      action: 'update',
      id: 'ws:cli-ungroup:1002',
      rootPath: realUngroupCli,
      name: 'Grouped CLI Old',
      groupId: origGrp.id,
      source: 'cli-trusted'
    }).ok, true);
    const ungrouped = core.mutateProject({
      action: 'create',
      rootPath: realUngroupCli,
      name: 'Manual Ungrouped Name',
      groupId: null
    });
    assert.equal(ungrouped.ok, true);
    const savedAfterUngroup = core.loadPersistedOrg();
    const promotedUngroup = savedAfterUngroup.projects.find((p) => p.rootPath === realUngroupCli);
    assert.ok(promotedUngroup);
    assert.equal(promotedUngroup.name, 'Manual Ungrouped Name');
    assert.equal(promotedUngroup.groupId, null);
    assert.equal(savedAfterUngroup.projectGroupMap[promotedUngroup.id], undefined);
    assert.equal(savedAfterUngroup.groups.find((g) => g.id === origGrp.id).projectIds.includes(promotedUngroup.id), false);
  } finally {
    cleanupDir(tmp);
  }
});

test('unarchive persists restoredAt, clears multi-worktree sibling archive keys, and activates deferred CLI projects via sessionProjectOverrides', async () => {
  const url = require('node:url');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-ws-org-restore-cli-'));
  try {
    const repo = path.join(tmp, 'wt-restore-repo');
    const wtFeat = path.join(tmp, 'wt-restore-feat');
    const cliRepo = path.join(tmp, 'cli-override-repo');
    initGitRepo(repo, 'main');
    execFileSync('git', ['worktree', 'add', '-b', 'feat/restore', wtFeat], { cwd: repo, stdio: 'ignore' });
    fs.mkdirSync(cliRepo, { recursive: true });

    const realRepo = fs.realpathSync.native(repo);
    const realWtFeat = fs.realpathSync.native(wtFeat);
    const realCliRepo = fs.realpathSync.native(cliRepo);
    const repoUri = url.pathToFileURL(realRepo).href;
    const wtUri = url.pathToFileURL(realWtFeat).href;

    const runtime = createWorkspaceOrgRuntime();
    const core = runtime.createSessionOrgCore({
      orgPath: path.join(tmp, 'session-org.json'),
      dbPath: path.join(tmp, 'missing.db'),
      worktreeDiscovery: runtime.worktreeDiscovery
    });
    await runtime.worktreeDiscovery.warmRoots([realRepo, realWtFeat], { refresh: true, softTimeoutMs: 2000 });

    const mainCreated = core.mutateProject({ action: 'create', name: 'Main WT', rootPath: realRepo, workspaceUri: repoUri });
    const featCreated = core.mutateProject({ action: 'create', name: 'Feat WT', rootPath: realWtFeat, workspaceUri: wtUri });
    assert.equal(mainCreated.ok, true);
    assert.equal(featCreated.ok, true);

    // Archive both sibling keys to simulate merged worktree archive state
    assert.equal(core.mutateProject({ action: 'archive', id: mainCreated.project.id, archived: true, rootPath: realRepo }).ok, true);
    assert.equal(core.mutateProject({ action: 'archive', id: featCreated.project.id, archived: true, rootPath: realWtFeat }).ok, true);

    // Unarchive primary without explicitly passing sibling ID -> must clear all sibling worktree archive keys
    const unarch = core.mutateProject({ action: 'unarchive', id: mainCreated.project.id, archived: false, rootPath: realRepo });
    assert.equal(unarch.ok, true);
    assert.ok(unarch.project.restoredAt, 'Unarchive must persist restoredAt');
    assert.equal(Object.keys(unarch.archivedProjects).length, 0, 'All sibling worktree archive keys must be cleared');

    const snap = core.enrichSessionsAndOrg({ rpcSessions: [], includeArchived: false });
    const aggProj = snap.projects.find((p) => p.id === mainCreated.project.id);
    assert.ok(aggProj);
    assert.equal(aggProj.archived, false);
    assert.ok(aggProj.restoredAt, 'Aggregated project must expose restoredAt');

    // Deferred cli-trusted project hit by sessionProjectOverrides must be activated
    const cliUpdate = core.mutateProject({
      action: 'update',
      id: 'ws:cli-deferred-1',
      rootPath: realCliRepo,
      name: 'Deferred CLI',
      source: 'cli-trusted'
    });
    assert.equal(cliUpdate.ok, true);
    core.mutateOrgAtomically((org) => {
      org.sessionProjectOverrides['ses-cli-override'] = 'ws:cli-deferred-1';
    });

    const enrichedWithOverride = core.enrichSessionsAndOrg({
      rpcSessions: [{ cascadeId: 'ses-cli-override', title: 'Overridden', stepCount: 1, lastModifiedTime: '2026-12-02T10:00:00Z' }],
      includeArchived: false
    });
    assert.ok(
      enrichedWithOverride.projects.some((p) => p.id === 'ws:cli-deferred-1'),
      'Deferred CLI project referenced by sessionProjectOverrides must be activated'
    );
    const ses = enrichedWithOverride.sessions.find((s) => s.cascadeId === 'ses-cli-override');
    assert.equal(ses?.projectId, 'ws:cli-deferred-1');
  } finally {
    cleanupDir(tmp);
  }
});

test('archiveWorktree persists metadata, rejects main worktree, keeps isMultiWorktree, and restores cleanly', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-ws-org-wt-arch-'));
  const runtime = createWorkspaceOrgRuntime();
  try {
    const repoDir = path.join(tmp, 'wt-arch-repo');
    const wtFeat1 = path.join(tmp, 'wt-arch-feat-1');
    fs.mkdirSync(repoDir, { recursive: true });
    execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repoDir });
    fs.writeFileSync(path.join(repoDir, 'README.md'), 'init\n');
    execFileSync('git', ['add', '.'], { cwd: repoDir });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir });
    execFileSync('git', ['worktree', 'add', '-b', 'feat/arch-1', wtFeat1], { cwd: repoDir });

    const realRepo = fs.realpathSync(repoDir);
    const realWt1 = fs.realpathSync(wtFeat1);
    const orgPath = path.join(tmp, 'session-org.json');
    const dbPath = path.join(tmp, 'missing-db.sqlite');

    const core = runtime.createSessionOrgCore({
      orgPath,
      dbPath,
      worktreeDiscovery: runtime.worktreeDiscovery
    });
    await runtime.worktreeDiscovery.warmRoots([realRepo, realWt1], { refresh: true, softTimeoutMs: 2000 });

    const created = core.mutateProject({
      action: 'create',
      name: 'WT Archive Demo',
      rootPath: realRepo,
      workspaceUri: `file://${realRepo}`
    });
    assert.equal(created.ok, true);

    const beforeSnap = core.enrichSessionsAndOrg({ rpcSessions: [], includeArchived: false });
    const projBefore = beforeSnap.projects.find((p) => p.id === created.project.id);
    assert.ok(projBefore);
    assert.equal(projBefore.isMultiWorktree, true);
    assert.equal(projBefore.worktrees.length, 2);

    const mainWt = projBefore.worktrees.find((w) => w.isMain);
    const featWt = projBefore.worktrees.find((w) => !w.isMain);
    assert.ok(mainWt);
    assert.ok(featWt);

    // Guardrail: main worktree cannot be archived
    const mainErr = core.archiveWorktree(mainWt.worktreeId, { archived: true });
    assert.equal(mainErr.ok, false);
    assert.equal(mainErr.error, 'CANNOT_ARCHIVE_MAIN_WORKTREE');

    // Archive non-main worktree
    const archRes = core.archiveWorktree(featWt.worktreeId, {
      archived: true,
      projectId: projBefore.id,
      projectName: projBefore.name,
      repoRootPath: realRepo,
      path: realWt1,
      branch: featWt.branch,
      displayLabel: featWt.displayLabel
    });
    assert.equal(archRes.ok, true);
    assert.equal(archRes.archived, true);
    assert.equal(archRes.archivedWorktreeCount, 1);
    assert.ok(archRes.archivedWorktrees[featWt.worktreeId]);
    assert.equal(fs.existsSync(realWt1), true, 'Archiving must never delete local worktree directory');

    // Reload core from disk and verify persistence & isMultiWorktree preserved
    const coreReloaded = runtime.createSessionOrgCore({
      orgPath,
      dbPath,
      worktreeDiscovery: runtime.worktreeDiscovery
    });
    const afterSnap = coreReloaded.enrichSessionsAndOrg({ rpcSessions: [], includeArchived: false });
    assert.equal(afterSnap.archivedWorktreeCount, 1);
    const projAfter = afterSnap.projects.find((p) => p.id === created.project.id);
    assert.ok(projAfter);
    assert.equal(projAfter.isMultiWorktree, true, 'isMultiWorktree must remain true even when only main worktree is unarchived');
    const featWtAfter = projAfter.worktrees.find((w) => w.worktreeId === featWt.worktreeId);
    assert.equal(featWtAfter?.archived, true);
    assert.ok(featWtAfter?.archivedAt);
    const mainWtAfter = projAfter.worktrees.find((w) => w.worktreeId === mainWt.worktreeId);
    assert.equal(mainWtAfter?.archived, false);

    // Unarchive restores cleanly
    const unarchRes = coreReloaded.archiveWorktree(featWt.worktreeId, { archived: false });
    assert.equal(unarchRes.ok, true);
    assert.equal(unarchRes.archived, false);
    assert.equal(unarchRes.archivedWorktreeCount, 0);

    const restoredSnap = coreReloaded.enrichSessionsAndOrg({ rpcSessions: [], includeArchived: false });
    const projRestored = restoredSnap.projects.find((p) => p.id === created.project.id);
    const featWtRestored = projRestored?.worktrees.find((w) => w.worktreeId === featWt.worktreeId);
    assert.equal(featWtRestored?.archived, false);
  } finally {
    cleanupDir(tmp);
  }
});

test('resolveAndValidateSessionTarget supports group multi-workspace and repo/worktree scopes; bindSessionWorkspace persists groupId and workspaceUris', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-wo-group-'));
  try {
    const repoA = path.join(tmp, 'repo-a');
    const repoB = path.join(tmp, 'repo-b');
    const wtA = path.join(tmp, 'repo-a-feat');
    initGitRepo(repoA, 'main');
    initGitRepo(repoB, 'main');
    execFileSync('git', ['worktree', 'add', '-b', 'feat/a', wtA], { cwd: repoA, stdio: 'ignore' });

    const runtime = createWorkspaceOrgRuntime();
    const orgPath = path.join(tmp, 'session-org.json');
    const core = createSessionOrgCore({
      orgPath,
      dbPath: null,
      worktreeDiscovery: runtime.worktreeDiscovery
    });

    const grp = core.mutateGroup({ action: 'create', name: 'Platform' });
    assert.equal(grp.ok, true);
    const groupId = grp.group.id;

    // Missing group -> 404 GROUP_NOT_FOUND
    const missingRes = await resolveAndValidateSessionTarget(
      { groupId: 'grp-missing', targetScope: 'group' },
      { resolveGroupById: () => null }
    );
    assert.equal(missingRes.ok, false);
    assert.equal(missingRes.statusCode, 404);
    assert.equal(missingRes.error, 'GROUP_NOT_FOUND');

    // Empty/invalid group -> 400 GROUP_HAS_NO_VALID_WORKSPACES
    const emptyRes = await resolveAndValidateSessionTarget(
      { groupId, targetScope: 'group' },
      {
        resolveGroupById: () => ({
          id: groupId,
          name: 'Platform',
          workspaceUris: ['/etc', path.join(tmp, 'does-not-exist')]
        })
      }
    );
    assert.equal(emptyRes.ok, false);
    assert.equal(emptyRes.statusCode, 400);
    assert.equal(emptyRes.error, 'GROUP_HAS_NO_VALID_WORKSPACES');

    // Valid group with duplicate + forbidden path -> deduplicated multi-workspace result
    const groupRes = await resolveAndValidateSessionTarget(
      { groupId, targetScope: 'group' },
      {
        getAllowedRoots: () => [repoA, repoB],
        worktreeDiscovery: runtime.worktreeDiscovery,
        resolveGroupById: () => ({
          id: groupId,
          name: 'Platform',
          projects: [{ rootPath: repoA }, { rootPath: repoB }],
          workspaceUris: [`file://${repoA}`, '/etc']
        })
      }
    );
    assert.equal(groupRes.ok, true);
    assert.equal(groupRes.targetScope, 'group');
    assert.equal(groupRes.groupId, groupId);
    assert.equal(groupRes.groupName, 'Platform');
    assert.equal(groupRes.workspacePaths.length, 2);
    assert.equal(groupRes.workspaceUris.length, 2);
    assert.equal(groupRes.worktreeId, null);

    // Explicit repo vs worktree scopes
    const repoRes = await resolveAndValidateSessionTarget(
      { projectId: 'proj-a', targetScope: 'repo' },
      { resolveProjectById: () => ({ id: 'proj-a', name: 'Repo A', rootPath: repoA }) }
    );
    assert.equal(repoRes.ok, true);
    assert.equal(repoRes.targetScope, 'repo');
    assert.equal(repoRes.workspaceUris.length, 1);

    const wtRes = await resolveAndValidateSessionTarget(
      { worktreePath: wtA },
      { worktreeDiscovery: runtime.worktreeDiscovery }
    );
    assert.equal(wtRes.ok, true);
    assert.equal(wtRes.targetScope, 'worktree');
    assert.equal(wtRes.workspaceUris.length, 1);

    // bindSessionWorkspace persists groupId, targetScope, workspaceUris, sessionGroupMap, groups[].sessionIds
    const bindRes = core.bindSessionWorkspace('cid-group-1', {
      groupId,
      targetScope: 'group',
      workspacePath: groupRes.workspacePath,
      workspaceUri: groupRes.workspaceUri,
      workspaceUris: groupRes.workspaceUris
    });
    assert.equal(bindRes.ok, true);
    assert.equal(bindRes.binding.groupId, groupId);
    assert.equal(bindRes.binding.targetScope, 'group');
    assert.equal(bindRes.binding.worktreeId, null);
    assert.equal(bindRes.binding.workspaceUris.length, 2);

    const orgSnap = core.getOrg();
    assert.equal(orgSnap.sessionGroupMap['cid-group-1'], groupId);
    const savedGrp = orgSnap.groups.find((g) => g.id === groupId);
    assert.ok(savedGrp?.sessionIds.includes('cid-group-1'));
  } finally {
    cleanupDir(tmp);
  }
});

test('worktree swarm workers: prefers linked worktree over main, hides main/builtin/killed workers, and backfills live DB workers', async () => {
  const { DatabaseSync } = require('node:sqlite');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-wo-swarm-'));
  try {
    const repoMain = path.join(tmp, 'repo-main');
    const wtLinked = path.join(tmp, 'repo-wt-worker');
    initGitRepo(repoMain, 'main');
    execFileSync('git', ['worktree', 'add', '-b', 'feat/swarm-worker', wtLinked], { cwd: repoMain, stdio: 'ignore' });

    const realMain = canonicalizePath(repoMain) || repoMain;
    const realLinked = canonicalizePath(wtLinked) || wtLinked;
    const mainUri = `file://${encodeURI(realMain)}`;
    const linkedUri = `file://${encodeURI(realLinked)}`;

    const discovery = createWorktreeDiscoveryService();
    await discovery.warmRoots([realMain, realLinked], { refresh: true });
    const knownWts = discovery.getAllKnownWorktrees();
    assert.equal(knownWts.length, 2);

    // 1. matchPreferredWorktreeForSession prefers linked worktree even when main repo is at index 0
    const preferred = matchPreferredWorktreeForSession([mainUri, linkedUri], knownWts);
    assert.ok(preferred && !preferred.isMain, 'Linked worktree must win over main repo');
    assert.equal(canonicalKey(preferred.path), canonicalKey(realLinked));

    // Helper predicate checks
    assert.equal(isSwarmWorkerCandidate({ parentConversationId: 'p1', agentName: 'backend-web-eng', source: '' }), true);
    assert.equal(isSwarmWorkerCandidate({ parentConversationId: 'p1', agentName: 'browser', source: '' }), false);
    assert.equal(isSwarmWorkerCandidate({ parentConversationId: 'p1', agentName: 'research', source: '' }), false);
    assert.equal(isSwarmWorkerCandidate({ parentConversationId: 'p1', agentName: 'image-generator', source: '' }), false);
    assert.equal(isSwarmWorkerCandidate({ parentConversationId: 'p1', agentName: 'backend-web-eng', isSideQuestion: true }), false);
    assert.equal(isSwarmWorkerCandidate({ parentConversationId: 'p1', agentName: 'backend-web-eng', killed: true, isRunning: false }), false);
    assert.equal(isLinkedWorktreeSwarmWorker({ parentConversationId: 'p1', agentName: 'backend-web-eng' }, knownWts.find((w) => w.isMain)), false);
    assert.equal(isLinkedWorktreeSwarmWorker({ parentConversationId: 'p1', agentName: 'backend-web-eng' }, preferred), true);

    // 2. Seed SQLite conversation_summaries.db with a live DB-only swarm worker (last_user_input_step_index = -1) and a killed DB worker
    const dbPath = path.join(tmp, 'conversation_summaries.db');
    const db = new DatabaseSync(dbPath);
    try {
      db.exec(`
        CREATE TABLE conversation_summaries (
          conversation_id TEXT PRIMARY KEY,
          title TEXT,
          preview TEXT,
          step_count INTEGER,
          last_modified_time INTEGER,
          workspace_uris TEXT,
          status TEXT,
          source TEXT,
          project_id TEXT,
          agent_name TEXT,
          parent_conversation_id TEXT,
          nesting_depth INTEGER,
          group_id TEXT DEFAULT '',
          killed INTEGER DEFAULT 0,
          last_user_input_step_index INTEGER DEFAULT -1,
          last_user_input_time INTEGER DEFAULT 0
        );
      `);
      const nowSec = Math.floor(Date.now() / 1000);
      db.prepare(`
        INSERT INTO conversation_summaries
        (conversation_id, title, preview, step_count, last_modified_time, workspace_uris, status, source, project_id, agent_name, parent_conversation_id, nesting_depth, killed, last_user_input_step_index)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        'worker-db-live',
        '',
        '',
        12,
        nowSec,
        JSON.stringify([mainUri, linkedUri]),
        'CASCADE_RUN_STATUS_IDLE',
        '',
        '',
        'bridge-fix',
        'parent-main-1',
        1,
        0,
        -1
      );
      db.prepare(`
        INSERT INTO conversation_summaries
        (conversation_id, title, preview, step_count, last_modified_time, workspace_uris, status, source, project_id, agent_name, parent_conversation_id, nesting_depth, killed, last_user_input_step_index)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        'worker-db-killed',
        'Old Killed Worker',
        '',
        8,
        nowSec - 10,
        JSON.stringify([mainUri, linkedUri]),
        'CASCADE_RUN_STATUS_IDLE',
        '',
        '',
        'old-worker',
        'parent-main-1',
        1,
        1,
        -1
      );
    } finally {
      db.close();
    }

    const core = createSessionOrgCore({
      orgPath: path.join(tmp, 'session-org.json'),
      dbPath,
      worktreeDiscovery: discovery
    });

    // getKnownDbWorkspaceRoots exposes linked worktree root when includeWorktreeSwarmWorkers is true
    const rootsWithout = core.getKnownDbWorkspaceRoots({ includeWorktreeSwarmWorkers: false });
    const rootsWith = core.getKnownDbWorkspaceRoots({ includeWorktreeSwarmWorkers: true });
    assert.equal(rootsWithout.some((r) => canonicalKey(r) === canonicalKey(realLinked)), false);
    assert.equal(rootsWith.some((r) => canonicalKey(r) === canonicalKey(realLinked)), true);

    const rpcSessions = [
      {
        cascadeId: 'parent-main-1',
        title: 'Main Coordinator Chat',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastModifiedTime: '2026-12-30T10:00:00.000Z',
        workspaceUri: mainUri,
        workspaces: [{ workspaceFolderAbsoluteUri: mainUri }]
      },
      {
        cascadeId: 'worker-linked-live',
        title: 'Implement Swarm Visibility',
        status: 'CASCADE_RUN_STATUS_RUNNING',
        isRunning: true,
        lastModifiedTime: '2026-12-30T10:05:00.000Z',
        parentConversationId: 'parent-main-1',
        agentName: 'backend-web-eng',
        source: '',
        isSubagent: true,
        workspaceUri: mainUri,
        workspaces: [
          { workspaceFolderAbsoluteUri: mainUri },
          { workspaceFolderAbsoluteUri: linkedUri }
        ]
      },
      {
        cascadeId: 'worker-main-only',
        title: 'Main Repo Worker Should Stay Hidden',
        status: 'CASCADE_RUN_STATUS_RUNNING',
        isRunning: true,
        lastModifiedTime: '2026-12-30T10:04:00.000Z',
        parentConversationId: 'parent-main-1',
        agentName: 'monitor',
        source: '',
        isSubagent: true,
        workspaceUri: mainUri,
        workspaces: [{ workspaceFolderAbsoluteUri: mainUri }]
      },
      {
        cascadeId: 'subagent-browser-linked',
        title: 'Browser Utility Subagent',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastModifiedTime: '2026-12-30T10:03:00.000Z',
        parentConversationId: 'parent-main-1',
        agentName: 'browser',
        source: '',
        isSubagent: true,
        workspaceUri: linkedUri,
        workspaces: [{ workspaceFolderAbsoluteUri: linkedUri }]
      },
      {
        cascadeId: 'worker-linked-killed',
        title: 'Killed Worker',
        status: 'CASCADE_RUN_STATUS_IDLE',
        isRunning: false,
        killed: true,
        lastModifiedTime: '2026-12-30T10:02:00.000Z',
        parentConversationId: 'parent-main-1',
        agentName: 'dead-worker',
        source: '',
        isSubagent: true,
        workspaceUri: linkedUri,
        workspaces: [{ workspaceFolderAbsoluteUri: linkedUri }]
      }
    ];

    // Enabled: shows parent + linked RPC worker + live DB-backfilled worker; hides main worker, browser subagent, killed workers
    const enrichedOn = core.enrichSessionsAndOrg({
      rpcSessions,
      includeWorktreeSwarmWorkers: true,
      limit: 50
    });
    const idsOn = enrichedOn.sessions.map((s) => s.cascadeId).sort();
    assert.deepEqual(idsOn, ['parent-main-1', 'worker-db-live', 'worker-linked-live']);

    const rpcWorker = enrichedOn.sessions.find((s) => s.cascadeId === 'worker-linked-live');
    assert.equal(rpcWorker.isSwarmWorker, true);
    assert.equal(rpcWorker.worktreeId, preferred.worktreeId);
    assert.equal(rpcWorker.agentName, 'backend-web-eng');

    const dbWorker = enrichedOn.sessions.find((s) => s.cascadeId === 'worker-db-live');
    assert.equal(dbWorker.isSwarmWorker, true);
    assert.equal(dbWorker.worktreeId, preferred.worktreeId);
    assert.equal(dbWorker.title, 'bridge-fix', 'Empty worker title should fall back to agentName');

    // Disabled: hides all swarm workers
    const enrichedOff = core.enrichSessionsAndOrg({
      rpcSessions,
      includeWorktreeSwarmWorkers: false,
      limit: 50
    });
    assert.deepEqual(enrichedOff.sessions.map((s) => s.cascadeId), ['parent-main-1']);
  } finally {
    cleanupDir(tmp);
  }
});

test('renameWorktree persists manual/auto aliases, locks manual names against auto overwrite, validates length, and resets on empty name', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-wo-wt-rename-'));
  try {
    const repoMain = path.join(tmp, 'repo-main');
    const wtLinked = path.join(tmp, 'wt-feature');
    initGitRepo(repoMain, 'main');
    execFileSync('git', ['worktree', 'add', '-b', 'feat/rename-test', wtLinked], { cwd: repoMain, stdio: 'ignore' });

    const realMain = canonicalizePath(repoMain) || repoMain;
    const realLinked = canonicalizePath(wtLinked) || wtLinked;
    const discovery = createWorktreeDiscoveryService();
    await discovery.warmRoots([realMain, realLinked], { refresh: true });

    const orgPath = path.join(tmp, 'session-org.json');
    const core = createSessionOrgCore({ orgPath, dbPath: null, worktreeDiscovery: discovery });
    const created = core.mutateProject({ action: 'create', rootPath: realMain, name: 'RepoMain' });
    assert.equal(created.ok, true);

    const snap0 = core.enrichSessionsAndOrg({ rpcSessions: [] });
    const proj0 = snap0.projects.find((p) => p.id === created.project.id);
    const linkedWt = proj0.worktrees.find((w) => !w.isMain);
    assert.ok(linkedWt);

    // 1. Validation: reject > 80 chars
    const tooLong = core.renameWorktree(linkedWt.worktreeId, { name: 'a'.repeat(81), source: 'manual' });
    assert.equal(tooLong.ok, false);
    assert.equal(tooLong.error, 'INVALID_WORKTREE_NAME');

    // 2. Auto rename succeeds when unnamed
    const auto1 = core.renameWorktree(linkedWt.worktreeId, { name: '工作树自动命名', source: 'auto', signature: 'sig-1' });
    assert.equal(auto1.ok, true);
    assert.equal(auto1.source, 'auto');
    const snapAuto = core.enrichSessionsAndOrg({ rpcSessions: [] });
    const wtAuto = snapAuto.projects.find((p) => p.id === created.project.id).worktrees.find((w) => w.worktreeId === linkedWt.worktreeId);
    assert.equal(wtAuto.customName, '工作树自动命名');
    assert.equal(wtAuto.customNameSource, 'auto');
    assert.equal(wtAuto.customNameSignature, 'sig-1');

    // 3. Manual rename overrides auto name and persists across reload
    const manualRes = core.renameWorktree(linkedWt.worktreeId, { name: '手动别名', source: 'manual' });
    assert.equal(manualRes.ok, true);
    assert.equal(manualRes.source, 'manual');

    // 4. Subsequent auto rename MUST NOT overwrite manual alias
    const blockedAuto = core.renameWorktree(linkedWt.worktreeId, { name: 'AI新名字', source: 'auto', signature: 'sig-2' });
    assert.equal(blockedAuto.ok, true);
    assert.equal(blockedAuto.skipped, true);
    assert.equal(blockedAuto.reason, 'MANUAL_NAME_LOCKED');

    const coreReloaded = createSessionOrgCore({ orgPath, dbPath: null, worktreeDiscovery: discovery });
    const snapManual = coreReloaded.enrichSessionsAndOrg({ rpcSessions: [] });
    const wtManual = snapManual.projects.find((p) => p.id === created.project.id).worktrees.find((w) => w.worktreeId === linkedWt.worktreeId);
    assert.equal(wtManual.customName, '手动别名');
    assert.equal(wtManual.customNameSource, 'manual');

    // 5. Empty name clears alias and restores default
    const resetRes = coreReloaded.renameWorktree(linkedWt.worktreeId, { name: '   ', source: 'manual' });
    assert.equal(resetRes.ok, true);
    assert.equal(resetRes.name, null);
    const snapReset = coreReloaded.enrichSessionsAndOrg({ rpcSessions: [] });
    const wtReset = snapReset.projects.find((p) => p.id === created.project.id).worktrees.find((w) => w.worktreeId === linkedWt.worktreeId);
    assert.equal(wtReset.customName, undefined);
    assert.equal(wtReset.customNameSource, undefined);
  } finally {
    cleanupDir(tmp);
  }
});

test('auto-discover real existing worktrees: detects external add/branch-switch/delete without manual refresh and filters 0-session deleted ghosts', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-wo-autodisc-'));
  try {
    const repoMain = path.join(tmp, 'repo-main');
    const wtLive = path.join(tmp, 'wt-live-1');
    const wtGhost = path.join(tmp, 'wt-deleted-ghost');
    initGitRepo(repoMain, 'main');

    const realMain = canonicalizePath(repoMain) || repoMain;
    const discovery = createWorktreeDiscoveryService({ cacheTtlMs: 60_000 });
    await discovery.warmRoots([realMain], { refresh: true });
    assert.equal(discovery.getCachedWorktrees(realMain).length, 1);
    assert.deepEqual(discovery.detectChangedCachedRepos(), [], 'Unchanged repo must report zero drift');

    // 1. Externally add two worktrees via git CLI -> drift detected immediately without waiting for TTL
    execFileSync('git', ['worktree', 'add', '-b', 'feat/live-1', wtLive], { cwd: repoMain, stdio: 'ignore' });
    execFileSync('git', ['worktree', 'add', '-b', 'feat/ghost-1', wtGhost], { cwd: repoMain, stdio: 'ignore' });
    const changedAfterAdd = discovery.detectChangedCachedRepos();
    assert.equal(changedAfterAdd.length, 1, 'External git worktree add must trigger topology drift');
    await discovery.refreshChangedRepos({ softTimeoutMs: 0 });
    assert.equal(discovery.getCachedWorktrees(realMain).length, 3, 'All 3 real worktrees must be discovered');
    assert.deepEqual(discovery.detectChangedCachedRepos(), []);

    // 2. Externally switch branch inside linked worktree -> drift detected & branch updated
    execFileSync('git', ['checkout', '-b', 'feat/live-renamed'], { cwd: wtLive, stdio: 'ignore' });
    assert.equal(discovery.detectChangedCachedRepos().length, 1, 'External branch switch must trigger topology drift');
    await discovery.refreshChangedRepos({ softTimeoutMs: 0 });
    const updatedLive = discovery.getCachedWorktrees(realMain).find((w) => canonicalKey(w.path) === canonicalKey(canonicalizePath(wtLive) || wtLive));
    assert.equal(updatedLive?.branch, 'feat/live-renamed');

    // 3. Externally delete wtGhost directory on disk (without git worktree prune) -> drift detected & 0-session ghost filtered out
    fs.rmSync(wtGhost, { recursive: true, force: true });
    assert.equal(discovery.detectChangedCachedRepos().length, 1, 'External worktree deletion must trigger topology drift');
    await discovery.refreshChangedRepos({ softTimeoutMs: 0 });

    const core = createSessionOrgCore({
      orgPath: path.join(tmp, 'session-org.json'),
      dbPath: null,
      worktreeDiscovery: discovery
    });
    const created = core.mutateProject({ action: 'create', rootPath: realMain, name: 'AutoDiscRepo' });
    assert.equal(created.ok, true);

    const snap = core.enrichSessionsAndOrg({ rpcSessions: [] });
    const proj = snap.projects.find((p) => p.id === created.project.id);
    const branches = (proj?.worktrees || []).map((w) => w.branch).sort();
    assert.deepEqual(
      branches,
      ['feat/live-renamed', 'main'],
      'Only real existing worktrees should be shown; 0-session deleted ghost worktree must be excluded'
    );
  } finally {
    cleanupDir(tmp);
  }
});
