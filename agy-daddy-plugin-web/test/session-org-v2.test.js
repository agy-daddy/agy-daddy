'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { createSessionOrgBridge, buildOrgBusSummary } = require('../src/session-org-bridge');
const { createWorkspaceMetaStore } = require('../src/workspace-meta-store');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createMemoryStorage(initial = null) {
  let stored = initial ? JSON.parse(JSON.stringify(initial)) : null;
  return {
    readJson(_name, fallback = null) {
      if (!stored) return { ok: true, exists: false, data: fallback };
      return { ok: true, exists: true, data: JSON.parse(JSON.stringify(stored)) };
    },
    writeJson(_name, data) {
      stored = JSON.parse(JSON.stringify(data));
      return { ok: true };
    },
    getRaw() {
      return stored;
    }
  };
}

test('S3-1: workspace-meta.json v1 zero-loss migration to session-org.json v2 with .v1.bak.json and alias remap', () => {
  const tmpDir = makeTempDir('agy-org-mig-');
  try {
    const orgPath = path.join(tmpDir, 'session-org.json');
    const projADir = path.join(tmpDir, 'proj-alpha');
    const projBDir = path.join(tmpDir, 'proj-beta');
    fs.mkdirSync(projADir, { recursive: true });
    fs.mkdirSync(projBDir, { recursive: true });

    // Seed existing v1 session-org.json with ws:* pin and group mapping
    const wsHash = require('node:crypto').createHash('sha1').update(projADir).digest('hex').slice(0, 12);
    const wsId = `ws:proj-alpha:${wsHash}`;
    fs.writeFileSync(orgPath, JSON.stringify({
      version: 1,
      groups: [{ id: 'grp_shared', name: 'Shared Group', source: 'user', order: 0, projectIds: [wsId], workspaceUris: [], sessionIds: [] }],
      pins: { sessions: ['cid-remote-pin'], projects: [wsId], groups: ['grp_shared'] },
      projectGroupMap: { [wsId]: 'grp_shared' },
      sessionGroupMap: {},
      updatedAt: '2026-11-24T00:00:00.000Z'
    }, null, 2));

    const storage = createMemoryStorage({
      version: 1,
      defaultSessionPath: path.join(tmpDir, 'default-ws'),
      readStateInitializedAt: '2026-11-24T00:00:00.000Z',
      pinnedSessions: { 'cid-web-pin': { pinnedAt: '2026-11-24T01:00:00.000Z' } },
      sessionProjectOverrides: { 'cid-1': 'proj_legacy_a', 'cid-2': null },
      groups: [{ id: 'grp_web', name: 'Web Group', sortOrder: 1, collapsed: true }],
      projects: [
        { id: 'proj_legacy_a', name: 'Alpha Custom', rootPath: projADir, groupId: null },
        { id: 'proj_legacy_b', name: 'Beta Custom', rootPath: projBDir, groupId: 'grp_web' }
      ],
      sessionReadState: { 'cid-1': { lastReadAt: '2026-11-24T02:00:00.000Z', lastReadStepCount: 5 } }
    });

    const bridge = createSessionOrgBridge({ orgPath });
    const metaStore = createWorkspaceMetaStore({ storage, sessionOrgBridge: bridge });

    // Backup .v1.bak.json created once
    const bakPath = path.join(tmpDir, 'session-org.v1.bak.json');
    assert.equal(fs.existsSync(bakPath), true);
    assert.equal(JSON.parse(fs.readFileSync(bakPath, 'utf8')).version, 1);

    const org = bridge.getOrg();
    assert.equal(org.version, 2);
    assert.ok(org.groups.some((g) => g.id === 'grp_shared' && g.pinned === true));
    assert.ok(org.groups.some((g) => g.id === 'grp_web' && g.collapsed === true));

    // ws:* pin & group mapping remapped to proj_legacy_a
    const projA = org.projects.find((p) => p.id === 'proj_legacy_a');
    assert.ok(projA);
    assert.equal(projA.name, 'Alpha Custom');
    assert.ok(projA.aliases.includes(wsId));
    assert.equal(org.pins.projects.includes('proj_legacy_a'), true);
    assert.equal(org.pins.projects.includes(wsId), false);
    assert.equal(org.projectGroupMap.proj_legacy_a, 'grp_shared');

    // Union of pinned sessions
    assert.ok(org.pins.sessions.includes('cid-remote-pin'));
    assert.ok(org.pins.sessions.includes('cid-web-pin'));
    assert.equal(org.pinTimestamps.sessions['cid-web-pin'], '2026-11-24T01:00:00.000Z');
    assert.equal(org.sessionProjectOverrides['cid-1'], 'proj_legacy_a');
    assert.equal(org.sessionProjectOverrides['cid-2'], null);

    // Telemetry persisted to workspace-meta.json without duplicating org arrays
    metaStore.markSessionRead('cid-3', { lastReadStepCount: 2 });
    const rawMeta = storage.getRaw();
    assert.equal(rawMeta.projects, undefined);
    assert.equal(rawMeta.groups, undefined);
    assert.ok(rawMeta.sessionReadState['cid-3']);

    // Idempotent re-migration
    const second = bridge.migrateWorkspaceMetaV1({
      projects: [{ id: 'proj_new_ignored', name: 'Should Not Duplicate', rootPath: projBDir }]
    });
    assert.equal(second.migrated, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('S3-1: concurrent multi-process lockfile RMW preserves all writes and recovers stale lock', async () => {
  const tmpDir = makeTempDir('agy-org-lock-');
  try {
    const orgPath = path.join(tmpDir, 'session-org.json');
    const lockPath = `${orgPath}.lock`;

    // Stale lock (>2s old) is broken cleanly
    fs.writeFileSync(lockPath, JSON.stringify({ pid: 999999, ts: Date.now() - 10_000 }));
    const bridge = createSessionOrgBridge({ orgPath });
    const g1 = bridge.mutateGroup({ action: 'upsert', id: 'grp_init', name: 'Init' });
    assert.equal(g1.ok, true);
    assert.equal(fs.existsSync(lockPath), false);

    // Spawn 2 parallel child processes mutating the same session-org.json simultaneously
    const bridgePath = path.resolve(__dirname, '..', 'src', 'session-org-bridge.js');
    const workerCode = `
      const { createSessionOrgBridge } = require(${JSON.stringify(bridgePath)});
      const b = createSessionOrgBridge({ orgPath: ${JSON.stringify(orgPath)} });
      const prefix = process.argv[1];
      for (let i = 0; i < 8; i++) {
        b.togglePin({ type: 'session', id: prefix + '-' + i, pinned: true });
      }
    `;
    const cp = require('node:child_process');
    const p1 = cp.spawn(process.execPath, ['-e', workerCode, 'w1'], { stdio: 'ignore' });
    const p2 = cp.spawn(process.execPath, ['-e', workerCode, 'w2'], { stdio: 'ignore' });
    await Promise.all([
      new Promise((resolve, reject) => p1.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`p1 exit ${code}`))))),
      new Promise((resolve, reject) => p2.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`p2 exit ${code}`)))))
    ]);
    const finalOrg = bridge.loadPersistedOrg();
    for (let i = 0; i < 8; i++) {
      assert.ok(finalOrg.pins.sessions.includes(`w1-${i}`), `missing w1-${i}`);
      assert.ok(finalOrg.pins.sessions.includes(`w2-${i}`), `missing w2-${i}`);
    }
    assert.equal(finalOrg.revision >= 17, true);
    bridge.dispose();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('S3-1: auto-unarchive detector, archive unpins atomically, and fs.watch external sync', async () => {
  const tmpDir = makeTempDir('agy-org-arch-');
  try {
    const orgPath = path.join(tmpDir, 'session-org.json');
    const externalEvents = [];
    const bridgeA = createSessionOrgBridge({
      orgPath,
      watchDisk: true,
      onExternalOrgChanged: (org, summary) => externalEvents.push({ revision: org.revision, summary })
    });
    const bridgeB = createSessionOrgBridge({ orgPath, pluginId: 'agy-daddy.remote' });
    const metaStore = createWorkspaceMetaStore({
      storage: createMemoryStorage(),
      sessionOrgBridge: bridgeA,
      conversationDbPath: null,
      sharedReadStatePath: null
    });

    // Pin then archive -> atomic unpin
    assert.equal(bridgeA.togglePin({ type: 'session', id: 'cid-idle', pinned: true }).ok, true);
    const archIdle = bridgeA.archiveSession('cid-idle', { archived: true, stepCount: 10, isRunning: false, titleSnapshot: 'Idle' });
    assert.equal(archIdle.ok, true);
    assert.equal(archIdle.unpinned, true);
    assert.equal(bridgeA.getOrg().pins.sessions.includes('cid-idle'), false);

    // Pinning an archived session fails with 409 SESSION_ARCHIVED
    const pinArchived = bridgeA.togglePin({ type: 'session', id: 'cid-idle', pinned: true });
    assert.equal(pinArchived.ok, false);
    assert.equal(pinArchived.statusCode, 409);
    assert.equal(pinArchived.error, 'SESSION_ARCHIVED');

    // Archive a currently RUNNING session -> transitioning to IDLE clears archivedWasRunning WITHOUT unarchiving
    bridgeA.archiveSession('cid-running', { archived: true, stepCount: 5, isRunning: true });
    let enriched = metaStore.enrichSessions([
      { cascadeId: 'cid-idle', status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 10 },
      { cascadeId: 'cid-running', status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 6 }
    ]);
    assert.equal(enriched.length, 0);
    assert.equal(bridgeA.loadPersistedOrg().archivedSessions['cid-running'].archivedWasRunning, false);

    // Transitioning cid-idle to RUNNING auto-unarchives WITHOUT re-pinning!
    enriched = metaStore.enrichSessions([
      { cascadeId: 'cid-idle', status: 'CASCADE_RUN_STATUS_RUNNING', stepCount: 11 },
      { cascadeId: 'cid-running', status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 6 }
    ]);
    assert.deepEqual(enriched.map((s) => s.cascadeId), ['cid-idle']);
    assert.equal(enriched[0].pinned, false);
    assert.equal(enriched[0].archived, false);

    // needsAttention auto-unarchives cid-running
    enriched = metaStore.enrichSessions([
      { cascadeId: 'cid-running', status: 'CASCADE_RUN_STATUS_IDLE', needsAttention: true, stepCount: 6 }
    ]);
    assert.deepEqual(enriched.map((s) => s.cascadeId), ['cid-running']);

    // fs.watch detects external write from bridgeB
    bridgeB.togglePin({ type: 'group', id: 'grp_ext', pinned: true });
    const deadline = Date.now() + 2000;
    while (externalEvents.length === 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 40));
    }
    assert.ok(externalEvents.length >= 1);
    assert.ok(bridgeA.getOrg().pins.groups.includes('grp_ext'));
    const busSummary = buildOrgBusSummary(bridgeA.getOrg(), 'agy-daddy.web');
    assert.ok(Array.isArray(busSummary.projects));
    assert.equal(typeof busSummary.sessionGroupMap, 'object');
    assert.equal(typeof busSummary.sessionProjectOverrides, 'object');
    assert.ok(Array.isArray(busSummary.archivedSessionIds));
    assert.ok(Array.isArray(busSummary.deletedSessionIds));

    bridgeA.dispose();
    bridgeB.dispose();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('HUB-319: group & project icons persist, sanitize, clear, and sync across session-org v2', () => {
  const tmpDir = makeTempDir('agy-org-icons-');
  try {
    const orgPath = path.join(tmpDir, 'session-org.json');
    const projDir = path.join(tmpDir, 'icon-proj');
    fs.mkdirSync(projDir, { recursive: true });

    const bridge = createSessionOrgBridge({ orgPath });
    const metaStore = createWorkspaceMetaStore({
      storage: createMemoryStorage(),
      sessionOrgBridge: bridge,
      conversationDbPath: null,
      sharedReadStatePath: null
    });

    const grp = metaStore.createGroup({ name: 'Platform', icon: 'preset:layers' });
    assert.equal(grp.ok, true);
    assert.equal(grp.group.icon, 'preset:layers');

    const proj = metaStore.createProject({ name: 'Web UI', rootPath: projDir, groupId: grp.group.id, icon: '🚀' });
    assert.equal(proj.ok, true);
    assert.equal(proj.project.icon, '🚀');

    // Invalid icon rejected
    const badGrp = metaStore.updateGroup(grp.group.id, { icon: '<script>' });
    assert.equal(badGrp.ok, false);
    assert.equal(badGrp.statusCode, 400);
    assert.equal(badGrp.error, 'INVALID_ICON');

    const badProj = metaStore.updateProject(proj.project.id, { icon: 'a'.repeat(30) });
    assert.equal(badProj.ok, false);
    assert.equal(badProj.statusCode, 400);
    assert.equal(badProj.error, 'INVALID_ICON');

    // Update & clear icons
    const updGrp = metaStore.updateGroup(grp.group.id, { icon: '🎨' });
    assert.equal(updGrp.ok, true);
    assert.equal(updGrp.group.icon, '🎨');

    const clrProj = metaStore.updateProject(proj.project.id, { icon: null });
    assert.equal(clrProj.ok, true);
    assert.equal(clrProj.project.icon, undefined);

    // Reload from disk via a second bridge
    const bridge2 = createSessionOrgBridge({ orgPath });
    const loaded = bridge2.getOrg();
    assert.equal(loaded.groups.find((g) => g.id === grp.group.id)?.icon, '🎨');
    assert.equal(loaded.projects.find((p) => p.id === proj.project.id)?.icon, undefined);

    bridge.dispose();
    bridge2.dispose();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Real-time archive & delete sync fires onExternalOrgChanged even after loadPersistedOrg and preserves consistency across reload', () => {
  const tmpDir = makeTempDir('agy-org-realtime-sync-');
  try {
    const orgPath = path.join(tmpDir, 'session-org.json');
    const aEmitted = [];
    const aExternal = [];
    const bEmitted = [];
    const bExternal = [];

    const bridgeA = createSessionOrgBridge({
      orgPath,
      pluginId: 'agy-daddy.sidebar',
      onOrgChanged: (_org, summary) => aEmitted.push(summary),
      onExternalOrgChanged: (_org, summary) => aExternal.push(summary)
    });
    const bridgeB = createSessionOrgBridge({
      orgPath,
      pluginId: 'agy-daddy.web',
      onOrgChanged: (_org, summary) => bEmitted.push(summary),
      onExternalOrgChanged: (_org, summary) => bExternal.push(summary)
    });

    // 1. Bridge B archives a session -> Bridge A happens to call loadPersistedOrg() BEFORE bus signal arrives
    const archRes = bridgeB.archiveSession('cid-sync-1', { archived: true, titleSnapshot: 'Sync Test 1' });
    assert.equal(archRes.ok, true);
    assert.equal(bEmitted.length, 1);
    assert.equal(bEmitted[0].lastMutation?.type, 'session.archived');
    assert.equal(bEmitted[0].lastMutation?.cascadeId, 'cid-sync-1');

    // Simulate a concurrent poll reading disk before state:session.org@1 arrives on Bridge A
    const polledOnA = bridgeA.loadPersistedOrg();
    assert.ok(polledOnA.archivedSessions['cid-sync-1']);

    // Now deliver bus signal to Bridge A: onExternalOrgChanged MUST STILL fire!
    const syncedA = bridgeA.syncFromExternalSignal(bEmitted[0]);
    assert.equal(syncedA, true);
    assert.equal(aExternal.length, 1);
    assert.equal(aExternal[0].lastMutation?.type, 'session.archived');
    assert.ok(aExternal[0].archivedSessionIds.includes('cid-sync-1'));

    // 2. Bridge A unarchives -> Bridge B receives external unarchive signal
    const unarchRes = bridgeA.archiveSession('cid-sync-1', { archived: false });
    assert.equal(unarchRes.ok, true);
    assert.equal(aEmitted[0].lastMutation?.type, 'session.unarchived');
    assert.equal(bridgeB.syncFromExternalSignal(aEmitted[0]), true);
    assert.equal(bExternal[0].lastMutation?.type, 'session.unarchived');
    assert.equal(bExternal[0].archivedSessionIds.includes('cid-sync-1'), false);

    // 3. Bridge A deletes session (host_deleted) -> Bridge B receives lastMutation=session.deleted
    const delRes = bridgeA.deleteSessionOrgRecord('cid-sync-1', { mode: 'host_deleted' });
    assert.equal(delRes.ok, true);
    const delSummary = aEmitted[aEmitted.length - 1];
    assert.equal(delSummary.lastMutation?.type, 'session.deleted');
    assert.equal(delSummary.lastMutation?.cascadeId, 'cid-sync-1');
    assert.equal(bridgeB.syncFromExternalSignal(delSummary), true);
    assert.equal(bExternal[bExternal.length - 1].lastMutation?.type, 'session.deleted');
    assert.equal(bExternal[bExternal.length - 1].lastMutation?.cascadeId, 'cid-sync-1');

    // 4. Reload from disk via a fresh bridge -> no stale archived entry or duplicate
    const reloaded = createSessionOrgBridge({ orgPath, pluginId: 'agy-daddy.remote' });
    const reloadedOrg = reloaded.getOrg({ includeArchived: true });
    assert.equal(Boolean(reloadedOrg.archivedSessions?.['cid-sync-1']), false);
    assert.equal(reloadedOrg.archivedCount, 0);

    bridgeA.dispose();
    bridgeB.dispose();
    reloaded.dispose();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Web createProject promoting a pinned CLI project applies explicit name and groupId', () => {
  const tmpDir = makeTempDir('agy-org-web-cli-promote-');
  try {
    const orgPath = path.join(tmpDir, 'session-org.json');
    const cliDir = path.join(tmpDir, 'cli-pinned-proj');
    fs.mkdirSync(cliDir, { recursive: true });
    const realCli = fs.realpathSync(cliDir);

    const bridge = createSessionOrgBridge({ orgPath, pluginId: 'agy-daddy.web' });
    const metaStore = createWorkspaceMetaStore({
      storage: createMemoryStorage(),
      sessionOrgBridge: bridge,
      conversationDbPath: null,
      sharedReadStatePath: null
    });

    const origGrp = metaStore.createGroup({ name: 'Original CLI group' }).group;
    const webGrp = metaStore.createGroup({ name: 'Web Target group' }).group;

    // Seed two normal projects in webGrp with a custom order before promoting the pinned CLI project
    const nDir1 = path.join(tmpDir, 'web-normal-1');
    const nDir2 = path.join(tmpDir, 'web-normal-2');
    fs.mkdirSync(nDir1, { recursive: true });
    fs.mkdirSync(nDir2, { recursive: true });
    const n1 = metaStore.createProject({ name: 'Normal One', rootPath: nDir1, groupId: webGrp.id });
    const n2 = metaStore.createProject({ name: 'Normal Two', rootPath: nDir2, groupId: webGrp.id });
    assert.equal(n1.ok, true);
    assert.equal(n2.ok, true);
    const customNormalOrder = [n1.project.id, n2.project.id];
    const seedOrderRes = bridge.reorderOrg({
      targetType: 'project',
      containerId: webGrp.id,
      zone: 'normal',
      orderedIds: customNormalOrder
    });
    assert.equal(seedOrderRes.ok, true);

    // Seed an existing pinned CLI-trusted project via shared bridge
    assert.equal(bridge.togglePin({
      type: 'project',
      id: 'ws:cli-web-promote:1',
      rootPath: realCli,
      projectName: 'Old CLI name',
      source: 'cli-trusted',
      pinned: true
    }).ok, true);
    assert.equal(bridge.mutateProject({
      action: 'update',
      id: 'ws:cli-web-promote:1',
      rootPath: realCli,
      name: 'Old CLI name',
      groupId: origGrp.id,
      source: 'cli-trusted'
    }).ok, true);

    const beforeOrg = bridge.loadPersistedOrg();
    assert.equal(beforeOrg.projects.some((p) => p.rootPath === realCli), false);
    assert.equal(beforeOrg.cliTrustedProjects.some((p) => p.rootPath === realCli), true);

    // Web user creates a manual project on the same path with new name & group
    const created = metaStore.createProject({
      name: 'Web Chosen Name',
      rootPath: cliDir,
      groupId: webGrp.id
    });
    assert.equal(created.ok, true);
    assert.equal(created.project.name, 'Web Chosen Name');
    assert.equal(created.project.groupId, webGrp.id);
    assert.equal(created.project.source, 'local');

    const listed = metaStore.listProjectsAndGroups([]);
    const webProj = listed.projects.find((p) => p.id === created.project.id);
    assert.ok(webProj);
    assert.equal(webProj.name, 'Web Chosen Name');
    assert.equal(webProj.groupId, webGrp.id);

    const afterOrg = bridge.loadPersistedOrg();
    assert.equal(afterOrg.cliTrustedProjects.some((p) => p.rootPath === realCli), false);
    assert.equal(afterOrg.projects.some((p) => p.id === created.project.id && p.name === 'Web Chosen Name'), true);
    assert.equal(afterOrg.projectGroupMap[created.project.id], webGrp.id);
    assert.equal(afterOrg.groups.find((g) => g.id === origGrp.id).projectIds.includes(created.project.id), false);
    assert.equal(afterOrg.groups.find((g) => g.id === webGrp.id).projectIds.includes(created.project.id), true);
    assert.equal(afterOrg.projectOrder[webGrp.id].pinned.includes(created.project.id), true);
    assert.equal(afterOrg.projectOrder[webGrp.id].normal.includes(created.project.id), false);
    assert.deepEqual(afterOrg.projectOrder[webGrp.id].normal, customNormalOrder);

    const replayNormalOrder = bridge.reorderOrg({
      targetType: 'project',
      containerId: webGrp.id,
      zone: 'normal',
      orderedIds: afterOrg.projectOrder[webGrp.id].normal
    });
    assert.equal(replayNormalOrder.ok, true);

    bridge.dispose();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
