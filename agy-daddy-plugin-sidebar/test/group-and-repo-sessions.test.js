'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const url = require('node:url');

const PLUGIN_DIR = path.resolve(__dirname, '..');
const MONOREPO_ROOT = path.resolve(PLUGIN_DIR, '..');
const HOST_ROOT = path.join(MONOREPO_ROOT, 'agy-daddy-host');

const { createMockHostHarness, createMockDocument, createMockElement } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));

function realPath(p) {
  return (fs.realpathSync.native || fs.realpathSync)(p);
}

async function waitFor(predicate, timeoutMs = 2500, intervalMs = 20) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = predicate();
    if (val) return val;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return predicate();
}

function seedSidebarWithComposer(sessions = []) {
  const doc = createMockDocument([]);
  const aside = createMockElement('aside', doc);
  aside.setAttribute('data-testid', 'sidebar-panel');
  aside.className = 'bg-sidebar';

  const nativeList = createMockElement('div', doc);
  nativeList.setAttribute('data-testid', 'native-list');
  for (const s of sessions) {
    const row = createMockElement('div', doc);
    row.setAttribute('data-testid', 'conversation-row-sidebar');
    row.setAttribute('data-cascade-id', s.cascadeId);
    row.textContent = s.title || s.summary || s.cascadeId;
    nativeList.appendChild(row);
  }
  aside.appendChild(nativeList);
  doc.body.appendChild(aside);

  const composerRoot = createMockElement('div', doc);
  composerRoot.className = 'surface-composer';
  const editorEl = createMockElement('div', doc);
  editorEl.setAttribute('data-lexical-editor', 'true');
  editorEl.setAttribute('contenteditable', 'true');
  editorEl.setAttribute('role', 'textbox');
  const sendBtnEl = createMockElement('button', doc);
  sendBtnEl.setAttribute('data-testid', 'send-button');
  composerRoot.appendChild(editorEl);
  composerRoot.appendChild(sendBtnEl);
  doc.body.appendChild(composerRoot);

  return { doc, aside, editorEl };
}

test('sidebar #345: group multi-workspace & repo-level session creation, persistence, error codes, and bootstrap hygiene', async () => {
  const tempRepos = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-group-node-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  const prevHostDir = process.env.AGY_DADDY_HOST_DIR;
  process.env.AGY_DADDY_HOST_DIR = HOST_ROOT;
  const repoADir = path.join(tempRepos, 'repo-alpha');
  const repoBDir = path.join(tempRepos, 'repo-beta');
  fs.mkdirSync(repoADir, { recursive: true });
  fs.mkdirSync(repoBDir, { recursive: true });
  const realA = realPath(repoADir);
  const realB = realPath(repoBDir);
  const uriA = url.pathToFileURL(realA).href;
  const uriB = url.pathToFileURL(realB).href;

  const rpcCalls = [];
  let seq = 0;
  let harness = null;

  try {
    const { doc, aside } = seedSidebarWithComposer([]);
    harness = createMockHostHarness({
      document: doc,
      onRpc: (method, params) => {
        rpcCalls.push({ method, params });
        if (method === 'GetAllCascadeTrajectories') {
          return { trajectorySummaries: {} };
        }
        if (method === 'StartCascade') {
          seq += 1;
          return { cascadeId: `00000000-0000-4000-8000-00000000000${seq}` };
        }
        if (method === 'SendUserCascadeMessage') {
          return { ok: true };
        }
        return { ok: true };
      }
    });
    const orgFile = path.join(harness.tempRoot, 'session-org.json');
    process.env.AGY_DADDY_SESSION_ORG_PATH = orgFile;

    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);
    await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'));

    const token = harness.bridge.getPluginToken('agy-daddy.sidebar');
    const callBridge = async (subPath, payload = {}) => {
      const resp = await fetch(`http://127.0.0.1:${harness.bridge.port}/plugins/agy-daddy.sidebar${subPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-AGY-Plugin-Token': token },
        body: JSON.stringify(payload)
      });
      return { status: resp.status, body: await resp.json() };
    };

    // 1. Bootstrap payload must not expose leaked resolveGroupById function key
    const boot = await callBridge('/bootstrap', {});
    assert.equal(boot.status, 200);
    assert.equal(boot.body.ok, true);
    assert.equal(Object.prototype.hasOwnProperty.call(boot.body, 'resolveGroupById'), false);

    // 2. Create group with two repos and an empty group
    const grpRes = await callBridge('/org/group', { action: 'create', name: 'Fullstack Group' });
    assert.equal(grpRes.body.ok, true);
    const groupId = grpRes.body.group.id;

    const emptyGrpRes = await callBridge('/org/group', { action: 'create', name: 'Empty Group' });
    assert.equal(emptyGrpRes.body.ok, true);
    const emptyGroupId = emptyGrpRes.body.group.id;

    const projARes = await callBridge('/org/project', {
      action: 'create',
      name: 'Repo Alpha',
      rootPath: realA,
      workspaceUri: uriA,
      groupId
    });
    assert.equal(projARes.body.ok, true);

    const projBRes = await callBridge('/org/project', {
      action: 'create',
      name: 'Repo Beta',
      rootPath: realB,
      workspaceUri: uriB,
      groupId
    });
    assert.equal(projBRes.body.ok, true);

    // 3. Create group-scoped multi-workspace session
    rpcCalls.length = 0;
    const grpSes = await callBridge('/session/create', {
      groupId,
      targetScope: 'group',
      initialMessage: 'cross repo task',
      requireInitialMessage: true
    });
    assert.equal(grpSes.status, 200);
    assert.equal(grpSes.body.ok, true);
    assert.equal(grpSes.body.targetScope, 'group');
    assert.equal(grpSes.body.groupId, groupId);
    assert.equal(grpSes.body.groupName, 'Fullstack Group');
    assert.deepEqual(grpSes.body.workspaceUris, [uriA, uriB]);

    const createConvCall = rpcCalls.find((c) => c.method === 'product.v1.ConversationService/CreateConversation');
    assert.equal(createConvCall, undefined, 'Group session must skip single-project CreateConversation');

    const startCall = rpcCalls.find((c) => c.method === 'StartCascade');
    assert.ok(startCall, 'Group session must call StartCascade');
    assert.deepEqual(startCall.params.workspaceUris, [uriA, uriB]);
    assert.deepEqual(startCall.params.overrideWorkspaceUris, [uriA, uriB]);
    assert.equal(startCall.params.projectEnvConfig, undefined);

    const persisted = JSON.parse(fs.readFileSync(orgFile, 'utf8'));
    const binding = persisted.sessionWorktreeBindings?.[grpSes.body.cascadeId];
    assert.ok(binding, 'Group session binding must be persisted');
    assert.equal(binding.groupId, groupId);
    assert.equal(binding.targetScope, 'group');
    assert.deepEqual(binding.workspaceUris, [uriA, uriB]);
    assert.equal(persisted.sessionGroupMap?.[grpSes.body.cascadeId], groupId);
    const savedGrp = persisted.groups.find((g) => g.id === groupId);
    assert.ok(savedGrp?.sessionIds?.includes(grpSes.body.cascadeId));

    // 4. Error handling: missing group -> 404, empty group -> 400
    const missingGrp = await callBridge('/session/create', {
      groupId: 'grp_does_not_exist',
      targetScope: 'group',
      initialMessage: 'nope',
      requireInitialMessage: true
    });
    assert.equal(missingGrp.body.ok, false);
    assert.equal(missingGrp.body.error, 'GROUP_NOT_FOUND');

    const emptyGrp = await callBridge('/session/create', {
      groupId: emptyGroupId,
      targetScope: 'group',
      initialMessage: 'nope',
      requireInitialMessage: true
    });
    assert.equal(emptyGrp.body.ok, false);
    assert.equal(emptyGrp.body.error, 'GROUP_HAS_NO_VALID_WORKSPACES');

    // 5. Repo-level session creation without child worktree
    rpcCalls.length = 0;
    const repoSes = await callBridge('/session/create', {
      projectId: projARes.body.project.id,
      targetScope: 'repo',
      workspaceUri: uriA,
      initialMessage: 'single repo task',
      requireInitialMessage: true
    });
    assert.equal(repoSes.status, 200);
    assert.equal(repoSes.body.ok, true);
    assert.equal(repoSes.body.targetScope, 'repo');
    assert.equal(repoSes.body.projectId, projARes.body.project.id);
    assert.deepEqual(repoSes.body.workspaceUris, [uriA]);
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (prevHostDir === undefined) delete process.env.AGY_DADDY_HOST_DIR;
    else process.env.AGY_DADDY_HOST_DIR = prevHostDir;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});

test('sidebar #345 renderer: group + renders draft inside group (not standalone), cleans transient expand on dismiss, submits groupId, and renders direct group sessions under group', async () => {
  const tempRepos = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-group-ui-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  const prevHostDir = process.env.AGY_DADDY_HOST_DIR;
  process.env.AGY_DADDY_HOST_DIR = HOST_ROOT;
  const repoADir = path.join(tempRepos, 'repo-a');
  const repoBDir = path.join(tempRepos, 'repo-b');
  fs.mkdirSync(repoADir, { recursive: true });
  fs.mkdirSync(repoBDir, { recursive: true });
  const realA = realPath(repoADir);
  const realB = realPath(repoBDir);
  const uriA = url.pathToFileURL(realA).href;
  const uriB = url.pathToFileURL(realB).href;

  const rpcCalls = [];
  const directCid = '22222222-2222-4222-8222-222222222222';
  const createdCid = '33333333-3333-4333-8333-333333333333';
  let harness = null;

  try {
    const { doc, aside, editorEl } = seedSidebarWithComposer([]);
    harness = createMockHostHarness({
      document: doc,
      onRpc: (method, params) => {
        rpcCalls.push({ method, params });
        if (method === 'GetAllCascadeTrajectories') {
          return {
            trajectorySummaries: {
              [directCid]: {
                summary: 'Direct Group Session',
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: '2026-12-28T10:00:00Z'
              }
            }
          };
        }
        if (method === 'StartCascade') {
          return { cascadeId: createdCid };
        }
        if (method === 'SendUserCascadeMessage') {
          return { ok: true };
        }
        return { ok: true };
      }
    });

    const orgFile = path.join(harness.tempRoot, 'session-org.json');
    process.env.AGY_DADDY_SESSION_ORG_PATH = orgFile;
    const seededOrg = {
      version: 2,
      revision: 1,
      groups: [
        {
          id: 'grp_ui_1',
          name: 'UI Group',
          collapsed: true,
          projectIds: ['proj_a', 'proj_b'],
          workspaceUris: [uriA, uriB],
          sessionIds: [directCid],
          order: 0
        }
      ],
      projects: [
        { id: 'proj_a', name: 'Alpha', rootPath: realA, uri: uriA, groupId: 'grp_ui_1', source: 'user' },
        { id: 'proj_b', name: 'Beta', rootPath: realB, uri: uriB, groupId: 'grp_ui_1', source: 'user' }
      ],
      projectGroupMap: { proj_a: 'grp_ui_1', proj_b: 'grp_ui_1' },
      sessionGroupMap: { [directCid]: 'grp_ui_1' },
      sessionProjectOverrides: { [directCid]: null },
      sessionWorktreeBindings: {
        [directCid]: {
          groupId: 'grp_ui_1',
          targetScope: 'group',
          workspaceUris: [uriA, uriB]
        }
      }
    };
    fs.writeFileSync(orgFile, JSON.stringify(seededOrg, null, 2), 'utf8');

    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const enhancedRoot = await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'));
    const sr = enhancedRoot.shadowRoot;

    const groupWrap = await waitFor(() => sr.querySelector('.agy-sb-group-wrap[data-group-id="grp_ui_1"]'));
    assert.ok(groupWrap, 'Group wrap must render');

    // Initially collapsed: direct group session must NOT leak into standalone section
    assert.equal(sr.querySelector(`[data-session-id="${directCid}"]`), null, 'Collapsed group direct session must not leak into standalone');

    // Click group + button -> expands group and renders draft inside group (not standalone)
    const addGroupBtn = groupWrap.querySelector('button[data-action="new-group-session"]');
    assert.ok(addGroupBtn, 'Group header must have new-group-session + button');
    addGroupBtn.click();

    await waitFor(() => sr.querySelector('.agy-sb-group-wrap[data-group-id="grp_ui_1"] [data-draft="true"]'));
    const draftInsideGroup = sr.querySelector('.agy-sb-group-wrap[data-group-id="grp_ui_1"] [data-draft="true"]');
    assert.ok(draftInsideGroup, 'Group draft must render inside its group node');
    assert.equal(sr.querySelectorAll('[data-draft="true"]').length, 1, 'Draft must not duplicate into standalone');

    // Direct group session renders inside the group node when expanded
    const directRowInGroup = sr.querySelector(`.agy-sb-group-wrap[data-group-id="grp_ui_1"] [data-group-sessions="grp_ui_1"] [data-session-id="${directCid}"]`);
    assert.ok(directRowInGroup, 'Direct group session must render under group-sessions container');

    // Dismissing draft clears transient group expansion so collapsed group collapses back
    const dismissBtn = draftInsideGroup.querySelector('button[data-action="dismiss-draft"]');
    assert.ok(dismissBtn);
    dismissBtn.click();
    await waitFor(() => !sr.querySelector('[data-draft="true"]'));
    assert.equal(
      sr.querySelector('.agy-sb-group-wrap[data-group-id="grp_ui_1"] [data-group-sessions="grp_ui_1"]'),
      null,
      'Transient expansion for collapsed group must clear after dismissing draft'
    );

    // Trigger group draft again and submit initial message -> StartCascade receives both workspaceUris
    const freshAddBtn = sr.querySelector('.agy-sb-group-wrap[data-group-id="grp_ui_1"] button[data-action="new-group-session"]');
    freshAddBtn.click();
    await waitFor(() => sr.querySelector('.agy-sb-group-wrap[data-group-id="grp_ui_1"] [data-draft="true"]'));

    editorEl.textContent = 'launch multi-repo group chat';
    editorEl.dispatchEvent({
      type: 'keydown',
      key: 'Enter',
      metaKey: false,
      shiftKey: false,
      altKey: false,
      ctrlKey: false,
      isComposing: false,
      target: editorEl
    });

    await waitFor(() => rpcCalls.some((c) => c.method === 'StartCascade' && Array.isArray(c.params?.workspaceUris) && c.params.workspaceUris.length === 2));
    const startCall = rpcCalls.find((c) => c.method === 'StartCascade');
    assert.deepEqual(startCall.params.workspaceUris, [uriA, uriB]);
    assert.deepEqual(startCall.params.overrideWorkspaceUris, [uriA, uriB]);
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (prevHostDir === undefined) delete process.env.AGY_DADDY_HOST_DIR;
    else process.env.AGY_DADDY_HOST_DIR = prevHostDir;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});
