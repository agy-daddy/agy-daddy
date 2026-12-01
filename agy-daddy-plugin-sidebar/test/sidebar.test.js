'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const url = require('node:url');

const PLUGIN_DIR = path.resolve(__dirname, '..');
const MONOREPO_ROOT = path.resolve(PLUGIN_DIR, '..');
const HOST_ROOT = path.join(MONOREPO_ROOT, 'agy-daddy-host');
const CHAT_NAV_DIR = path.join(MONOREPO_ROOT, 'agy-daddy-plugin-chat-nav');

const { createMockHostHarness, createMockDocument, createMockElement } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));

function realPath(p) {
  return (fs.realpathSync.native || fs.realpathSync)(p);
}

function seedSidebarDocument(sessions = []) {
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
  return { doc, aside, nativeList };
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

function initGitRepoWithWorktree(baseDir) {
  const mainRepo = path.join(baseDir, 'repo-main');
  const linkedWt = path.join(baseDir, 'repo-main-feat-alpha');
  fs.mkdirSync(mainRepo, { recursive: true });
  execFileSync('git', ['init', '-b', 'main'], { cwd: mainRepo, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: mainRepo, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: mainRepo, stdio: 'ignore' });
  fs.writeFileSync(path.join(mainRepo, 'README.md'), '# test\n', 'utf8');
  execFileSync('git', ['add', 'README.md'], { cwd: mainRepo, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: mainRepo, stdio: 'ignore' });
  execFileSync('git', ['worktree', 'add', '-b', 'feat/alpha', linkedWt], { cwd: mainRepo, stdio: 'ignore' });
  return {
    mainRepo: realPath(mainRepo),
    linkedWt: realPath(linkedWt)
  };
}

test('manifest & package: strict world=isolated, minimal permissions, zero dependencies', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'agy-plugin.json'), 'utf8'));
  const pkg = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'package.json'), 'utf8'));

  assert.equal(manifest.id, 'agy-daddy.sidebar');
  assert.equal(manifest.world, 'isolated');
  assert.deepEqual(manifest.requires?.anchors, ['sidebar.root']);
  for (const forbidden of ['page:main-world', 'host:control', 'net:listen', 'host:launch-args', 'native:install']) {
    assert.equal(manifest.permissions.includes(forbidden), false, `Forbidden permission present: ${forbidden}`);
  }
  assert.equal(Object.keys(pkg.dependencies || {}).length, 0);
  assert.equal(pkg.files.some((f) => f.startsWith('test')), false);
});

test('mount & view toggle: Shadow DOM isolated mount, Enhanced <-> Native non-destructive toggle & clean dispose', async () => {
  const { doc, aside } = seedSidebarDocument([
    { cascadeId: '11111111-1111-1111-1111-111111111111', title: 'First Chat' }
  ]);
  const harness = createMockHostHarness({
    document: doc,
    onRpc: (method) => {
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            '11111111-1111-1111-1111-111111111111': {
              summary: 'First Chat',
              status: 'CASCADE_RUN_STATUS_IDLE',
              lastModifiedTime: '2026-11-26T10:00:00Z'
            }
          }
        };
      }
      return { ok: true };
    }
  });
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const enhancedRoot = await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'));
    assert.ok(enhancedRoot, 'Shadow host root must be mounted on sidebar.root');
    assert.ok(enhancedRoot.shadowRoot, 'Shadow root must be attached');
    await waitFor(() => aside.getAttribute('data-agy-sidebar-mode') === 'enhanced');
    assert.equal(aside.getAttribute('data-agy-sidebar-mode'), 'enhanced');
    assert.equal(enhancedRoot.hidden, false);
    await waitFor(() => harness.bus.getState('state:sidebar.health@1')?.value?.viewMode === 'enhanced');

    // Native rows remain untouched in Light DOM
    const nativeRows = doc.querySelectorAll('[data-testid="conversation-row-sidebar"]');
    assert.equal(nativeRows.length, 1);

    // Topbar unit must not be registered (entry converged to sidebar + plugin settings)
    const hostShadow = doc.getElementById('agy-daddy-host')?.shadowRoot;
    assert.equal(
      hostShadow?.querySelector('[data-unit-id="sidebar-toggle"]') || null,
      null,
      'Topbar unit sidebar-toggle must not be registered'
    );

    // Toggle to Native view via command
    const toggleRes = await harness.executeCommand('sidebar.toggle-view');
    assert.equal(toggleRes.viewMode, 'native');
    await waitFor(() => aside.getAttribute('data-agy-sidebar-mode') === null);
    assert.equal(enhancedRoot.hidden, true);
    assert.equal(harness.getPluginSettings('agy-daddy.sidebar').viewMode, 'native');
    await waitFor(() => harness.bus.getState('state:sidebar.health@1')?.value?.viewMode === 'native');

    // Toggle back to Enhanced via plugin settings update (settings.update / ctx.settings.onChange)
    const enhSettingsRes = await harness.updatePluginSettings('agy-daddy.sidebar', { viewMode: 'enhanced' });
    assert.equal(enhSettingsRes.ok, true);
    await waitFor(() => aside.getAttribute('data-agy-sidebar-mode') === 'enhanced');
    assert.equal(enhancedRoot.hidden, false);
    await waitFor(() => harness.bus.getState('state:sidebar.health@1')?.value?.viewMode === 'enhanced');
    assert.equal(harness.bus.getState('state:sidebar.health@1')?.value?.viewMode, 'enhanced');

    // Toggle to Native via plugin settings update, then back to Enhanced via UI button inside shadowRoot
    const natSettingsRes = await harness.updatePluginSettings('agy-daddy.sidebar', { viewMode: 'native' });
    assert.equal(natSettingsRes.ok, true);
    await waitFor(() => aside.getAttribute('data-agy-sidebar-mode') === null);
    assert.equal(enhancedRoot.hidden, true);
    await waitFor(() => harness.bus.getState('state:sidebar.health@1')?.value?.viewMode === 'native');
    assert.equal(harness.bus.getState('state:sidebar.health@1')?.value?.viewMode, 'native');

    // Top-left view switcher pill & buttons must be completely removed
    const sr = enhancedRoot.shadowRoot;
    assert.equal(sr.querySelector('.agy-sb-mode-pill'), null, 'Top-left mode pill must be removed');
    assert.equal(sr.querySelector('button[data-mode="enhanced"]'), null, 'Enhanced mode button must be removed');
    assert.equal(sr.querySelector('button[data-mode="native"]'), null, 'Native mode button must be removed');
    assert.equal(
      hostShadow?.querySelector('[data-unit-id="sidebar-toggle"]') || null,
      null,
      'Topbar unit sidebar-toggle must stay removed'
    );

    // Toggle back to Enhanced via command
    const toggleBackRes = await harness.executeCommand('sidebar.toggle-view', ['enhanced']);
    assert.equal(toggleBackRes.viewMode, 'enhanced');
    assert.equal(harness.getPluginSettings('agy-daddy.sidebar').viewMode, 'enhanced');
    await waitFor(() => aside.getAttribute('data-agy-sidebar-mode') === 'enhanced');
    assert.equal(enhancedRoot.hidden, false);
    await waitFor(() => harness.bus.getState('state:sidebar.health@1')?.value?.viewMode === 'enhanced');
    assert.equal(harness.bus.getState('state:sidebar.health@1')?.value?.viewMode, 'enhanced');

    await harness.unloadPlugin('agy-daddy.sidebar');
    harness.assertCleanDispose('agy-daddy.sidebar');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    await harness.cleanup();
  }
});

test('groups, non-empty delete confirm, collapse persistence, 600ms hover expand & cross-worktree drop block', async () => {
  const tempRepos = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-wt-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  let harness = null;

  try {
    const { mainRepo, linkedWt } = initGitRepoWithWorktree(tempRepos);
    const singleRepo = path.join(tempRepos, 'plain-proj');
    fs.mkdirSync(singleRepo, { recursive: true });
    const singleRepoReal = realPath(singleRepo);

    const sessionsObj = {
      'ses-main-1': {
        summary: 'Main Task 1',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastModifiedTime: '2026-11-26T12:00:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(mainRepo).href }]
      },
      'ses-main-2': {
        summary: 'Main Task 2',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastModifiedTime: '2026-11-26T11:00:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(mainRepo).href }]
      },
      'ses-wt-1': {
        summary: 'Feat Alpha Task',
        status: 'CASCADE_RUN_STATUS_RUNNING',
        lastModifiedTime: '2026-11-26T13:00:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(linkedWt).href }]
      },
      'ses-single-1': {
        summary: 'Single Repo Task',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastModifiedTime: '2026-11-26T09:00:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(singleRepoReal).href }]
      }
    };

    const { doc, aside } = seedSidebarDocument([
      { cascadeId: 'ses-main-1', title: 'Main Task 1' },
      { cascadeId: 'ses-wt-1', title: 'Feat Alpha Task' }
    ]);

    let startCascadeCalls = [];
    let sendMessageCalls = [];
    harness = createMockHostHarness({
      document: doc,
      onRpc: (method, body) => {
        if (method === 'GetAllCascadeTrajectories') {
          return { trajectorySummaries: sessionsObj };
        }
        if (method === 'StartCascade') {
          startCascadeCalls.push(body);
          return { cascadeId: `ses-created-${startCascadeCalls.length}` };
        }
        if (method === 'SendUserCascadeMessage') {
          sendMessageCalls.push(body);
          return { ok: true };
        }
        return { ok: true };
      }
    });
    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });

    await harness.loadAndRunPlugin(PLUGIN_DIR);
    const enhancedRoot = await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'));
    const sr = enhancedRoot.shadowRoot;

    // Wait for bootstrap to render projects
    const multiProjWrap = await waitFor(() => sr.querySelector('[data-multi-worktree="true"]'));
    assert.ok(multiProjWrap, 'Multi-worktree repo must render aggregated project node');
    const singleProjWrap = sr.querySelector('[data-multi-worktree="false"]');
    assert.ok(singleProjWrap, 'Single directory project must render flat without worktree subgroup');
    assert.equal(singleProjWrap.querySelectorAll('[data-node-type="worktree"]').length, 0);

    const wtRows = multiProjWrap.querySelectorAll('[data-node-type="worktree"]');
    assert.equal(wtRows.length, 2, 'Multi-worktree repo must render 2 worktree subgroups');

    // Click '+' on linked worktree -> initializes draft state ONLY (0 StartCascade calls until first message sent)
    const linkedWtRow = Array.from(wtRows).find((r) => String(r.textContent).includes('feat/alpha'));
    assert.ok(linkedWtRow);
    const newWtSessionBtn = linkedWtRow.querySelector('button[data-action="new-worktree-session"]');
    assert.ok(newWtSessionBtn);
    newWtSessionBtn.click();
    const draftRow = await waitFor(() => sr.querySelector('[data-node-type="session"][data-draft="true"]'));
    assert.ok(draftRow, 'Clicking + must render a draft session row under the target worktree');
    assert.equal(startCascadeCalls.length, 0, 'Must NOT call StartCascade before first message is sent');

    // Send first message via composer -> creates & persists session ID with exact workspaceUris
    const editorEl = doc.querySelector('[data-lexical-editor="true"]');
    const sendBtnEl = doc.querySelector('[data-testid="input-send-button"]');
    assert.ok(editorEl && sendBtnEl);
    editorEl.textContent = 'First message in worktree';
    sendBtnEl.click();

    await waitFor(() => startCascadeCalls.length === 1 && sendMessageCalls.length === 1);
    assert.deepEqual(startCascadeCalls[0].workspaceUris, [url.pathToFileURL(linkedWt).href]);
    assert.equal(sendMessageCalls[0].cascadeId, 'ses-created-1');
    assert.equal(sendMessageCalls[0].items?.[0]?.text, 'First message in worktree');
    await waitFor(() => sr.querySelector('[data-draft="true"]') === null);

    // Create group G1 & G2, move multiProj into G1, collapse G1
    const g1Res = await harness.bridge.invokeHostRoute('/host/commands/run', {
      commandId: 'sidebar.create-group',
      args: ['Core Group']
    }).catch(() => null);
    // Use bridge directly via sidebar-node service or plugin token
    const token = harness.bridge.getPluginToken('agy-daddy.sidebar');
    const callBridge = async (subPath, payload) => {
      const resp = await fetch(`http://127.0.0.1:${harness.bridge.port}/plugins/agy-daddy.sidebar${subPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-AGY-Plugin-Token': token },
        body: JSON.stringify(payload)
      });
      return resp.json();
    };

    assert.ok(g1Res);
    const boot1 = await callBridge('/bootstrap', { refreshWorktrees: true });
    const g1 = boot1.groups.find((g) => g.name === 'Core Group');
    assert.ok(g1);
    const g2Create = await callBridge('/org/group', { action: 'upsert', name: 'Empty Group' });
    assert.equal(g2Create.ok, true);
    const g2 = g2Create.group;

    const multiProjId = boot1.projects.find((p) => p.isMultiWorktree).id;
    const assignRes = await callBridge('/org/group', { action: 'assign', projectId: multiProjId, groupId: g1.id });
    assert.equal(assignRes.ok, true);

    // Persist collapsed state for G1 across plugin reload
    const colRes = await callBridge('/org/collapse', { nodeType: 'group', id: g1.id, collapsed: true });
    assert.equal(colRes.ok, true);

    await harness.unloadPlugin('agy-daddy.sidebar');
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const enhancedRoot2 = await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'));
    const sr2 = enhancedRoot2.shadowRoot;
    const g1Row = await waitFor(() => sr2.querySelector(`[data-node-type="group"][data-group-id="${g1.id}"]`));
    assert.ok(g1Row);
    // Group G1 is collapsed so its project child is hidden until expanded
    const g1Wrap = sr2.querySelector(`.agy-sb-group-wrap[data-group-id="${g1.id}"]`);
    assert.equal(g1Wrap.querySelectorAll('[data-node-type="project"]').length, 0);

    // 600ms hover on collapsed group during project drag auto-expands G1
    const singleProjEl = sr2.querySelector(`[data-node-type="project"][data-project-id="${boot1.projects.find((p) => !p.isMultiWorktree).id}"]`);
    assert.ok(singleProjEl);
    singleProjEl.dispatchEvent({ type: 'dragstart' });
    g1Row.dispatchEvent({ type: 'dragover', preventDefault() {} });
    await new Promise((r) => setTimeout(r, 700));
    assert.ok(
      sr2.querySelector(`.agy-sb-group-wrap[data-group-id="${g1.id}"] [data-node-type="project"]`),
      'Collapsed group must auto-expand after 600ms drag hover'
    );
    singleProjEl.dispatchEvent({ type: 'dragend' });

    // Re-open group G1 menu and click Delete -> must trigger non-empty confirmation dialog
    const token2 = harness.bridge.getPluginToken('agy-daddy.sidebar');
    const callBridge2 = async (subPath, payload) => {
      const resp = await fetch(`http://127.0.0.1:${harness.bridge.port}/plugins/agy-daddy.sidebar${subPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-AGY-Plugin-Token': token2 },
        body: JSON.stringify(payload)
      });
      return resp.json();
    };

    const g1MenuBtn = sr2.querySelector(`[data-node-type="group"][data-group-id="${g1.id}"] button[data-action="group-menu"]`);
    g1MenuBtn.click();
    const g1WrapAfterMenu = sr2.querySelector(`.agy-sb-group-wrap[data-group-id="${g1.id}"]`);
    const delBtn = Array.from(g1WrapAfterMenu.querySelectorAll('button.agy-sb-menu-item')).find((b) => b.textContent === '删除');
    assert.ok(delBtn);
    delBtn.click();

    const confirmDlg = await waitFor(() => sr2.querySelector('[data-dialog="delete-group"]'));
    assert.ok(confirmDlg, 'Deleting non-empty group must show confirmation dialog');
    assert.match(confirmDlg.textContent, /1 个项目将自动移回/);
    confirmDlg.querySelector('button[data-action="confirm-delete-group"]').click();

    await waitFor(() => !sr2.querySelector(`[data-node-type="group"][data-group-id="${g1.id}"]`));
    const bootAfterDel = await callBridge2('/bootstrap', {});
    const movedBackProj = bootAfterDel.projects.find((p) => p.id === multiProjId);
    assert.equal(movedBackProj.groupId, null, 'Project must fall back to ungrouped after non-empty group delete');

    // Empty group deletes directly without confirmation dialog
    const g2MenuBtn = sr2.querySelector(`[data-node-type="group"][data-group-id="${g2.id}"] button[data-action="group-menu"]`);
    g2MenuBtn.click();
    const g2Wrap = sr2.querySelector(`.agy-sb-group-wrap[data-group-id="${g2.id}"]`);
    const g2DelBtn = Array.from(g2Wrap.querySelectorAll('button.agy-sb-menu-item')).find((b) => b.textContent === '删除');
    g2DelBtn.click();
    await waitFor(() => !sr2.querySelector(`[data-node-type="group"][data-group-id="${g2.id}"]`));
    assert.equal(sr2.querySelector('[data-dialog="delete-group"]'), null);

    // Cross-worktree session drag-drop must be blocked with 409
    const bootMulti = await callBridge2('/bootstrap', {});
    const multiP = bootMulti.projects.find((p) => p.isMultiWorktree);
    const mainWtDto = multiP.worktrees.find((w) => w.isMain);
    const featWtDto = multiP.worktrees.find((w) => !w.isMain);

    const crossReorder = await callBridge2('/org/reorder', {
      targetType: 'session',
      containerId: featWtDto.worktreeId,
      zone: 'normal',
      orderedIds: ['ses-main-1', 'ses-wt-1']
    });
    assert.equal(crossReorder.ok, false);
    assert.equal(crossReorder.error, 'CROSS_CONTAINER_SESSION_MOVE_FORBIDDEN');

    // Client-side DOM drag-and-drop across worktrees triggers error toast
    const sesMainRow = sr2.querySelector('[data-node-type="session"][data-session-id="ses-main-1"]');
    const sesWtRow = sr2.querySelector('[data-node-type="session"][data-session-id="ses-wt-1"]');
    assert.ok(sesMainRow && sesWtRow);
    sesMainRow.dispatchEvent({ type: 'dragstart' });
    sesWtRow.dispatchEvent({ type: 'drop', preventDefault() {} });
    const toastEl = await waitFor(() => sr2.querySelector('[data-banner="toast"]'));
    assert.ok(toastEl, 'Cross-worktree session drop must show error toast');

    // Cross-workspace honest guidance bar when native window points to mainRepo and user clicks linked worktree session
    const bootWithWindow = await callBridge2('/bootstrap', { hostWindowWorkspace: mainRepo });
    assert.equal(bootWithWindow.hostWindowWorkspace, mainRepo);
    const prevWtSessionRow = sr2.querySelector('[data-node-type="session"][data-session-id="ses-wt-1"]');
    sr2.querySelector('button[data-action="refresh-worktrees"]').click();
    const freshWtSessionRow = await waitFor(() => {
      const cur = sr2.querySelector('[data-node-type="session"][data-session-id="ses-wt-1"]');
      return cur && cur !== prevWtSessionRow ? cur : null;
    });
    freshWtSessionRow.click();
    const guidanceEl = await waitFor(() => sr2.querySelector('[data-banner="cross-workspace"]'));
    assert.ok(guidanceEl, 'Cross-workspace guidance bar must appear honestly');
    const normalizedLinkedWt = linkedWt.replace(/\\/g, '/');
    assert.match(guidanceEl.textContent.replace(/\\/g, '/'), new RegExp(normalizedLinkedWt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

    // /workspace/open-window simulated cleanly in test mode, blocks forbidden root
    const openOk = await callBridge2('/workspace/open-window', { path: linkedWt });
    assert.equal(openOk.ok, true);
    assert.equal(openOk.opened, true);
    const openForbidden = await callBridge2('/workspace/open-window', { path: '/etc' });
    assert.equal(openForbidden.ok, false);
    assert.equal(openForbidden.error, 'FORBIDDEN_SYSTEM_ROOT');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});

test('coexistence: chat-nav ⌘1~⌘9 shortcuts & Meta badges coexist with sidebar enhanced view', async () => {
  const { doc, aside } = seedSidebarDocument([
    { cascadeId: 'ses-a', title: 'Chat Alpha' },
    { cascadeId: 'ses-b', title: 'Chat Beta' }
  ]);
  const harness = createMockHostHarness({
    document: doc,
    onRpc: (method) => {
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            'ses-a': { summary: 'Chat Alpha', status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: '2026-11-26T12:00:00Z' },
            'ses-b': { summary: 'Chat Beta', status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: '2026-11-26T11:00:00Z' }
          }
        };
      }
      return { ok: true };
    }
  });
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(CHAT_NAV_DIR);
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const enhancedRoot = await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'));
    const sr = enhancedRoot.shadowRoot;
    await waitFor(() => sr.querySelectorAll('[data-node-type="session"]').length >= 2);

    // Hold Meta -> sidebar shows 1..N shortcut badges inside Shadow DOM
    doc.dispatchEvent({ type: 'keydown', key: 'Meta', metaKey: true, shiftKey: false, ctrlKey: false, altKey: false });
    const badges = await waitFor(() => {
      const list = sr.querySelectorAll('.agy-sidebar-shortcut-badge');
      return list.length >= 2 ? list : null;
    });
    assert.equal(badges[0].textContent, '1');
    assert.equal(badges[1].textContent, '2');

    // Press Cmd+2 -> chat-nav switches native 2nd conversation row cleanly without sidebar blocking it
    doc.dispatchEvent({
      type: 'keydown',
      key: '2',
      code: 'Digit2',
      metaKey: true,
      shiftKey: false,
      ctrlKey: false,
      altKey: false,
      preventDefault() {},
      stopPropagation() {},
      stopImmediatePropagation() {}
    });
    const rows = doc.querySelectorAll('[data-testid="conversation-row-sidebar"]');
    assert.equal(rows[1].getAttribute('aria-selected'), 'true');

    // Release Meta -> badges hide
    doc.dispatchEvent({ type: 'keyup', key: 'Meta', metaKey: false });
    await waitFor(() => sr.querySelectorAll('.agy-sidebar-shortcut-badge').length === 0);
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    await harness.cleanup();
  }
});

test('silent fallback: missing sidebar.root degrades silently after timeout and updates HostHealth without topbar unit', async () => {
  const doc = createMockDocument([]); // No sidebar.root and no conversationRows
  const harness = createMockHostHarness({ document: doc });
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const healthState = await waitFor(() => {
      const st = harness.bus.getState('state:sidebar.health@1');
      return st?.value?.status === 'degraded' ? st.value : null;
    }, 4500, 50);

    assert.equal(healthState.status, 'degraded');
    assert.equal(healthState.reason, 'ANCHOR_MISSING');
    assert.equal(healthState.fallback, 'native');
    assert.equal(doc.querySelector('#agy-sidebar-enhanced-root'), null);

    const hostShadow = doc.getElementById('agy-daddy-host')?.shadowRoot;
    assert.equal(
      hostShadow?.querySelector('[data-unit-id="sidebar-toggle"]') || null,
      null,
      'Topbar unit sidebar-toggle must not be registered in degraded mode'
    );

    await harness.unloadPlugin('agy-daddy.sidebar');
    harness.assertCleanDispose('agy-daddy.sidebar');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    await harness.cleanup();
  }
});

test('visual hygiene & top inset: dynamic titlebar overlap clearance and native neutral tokens', async () => {
  const { SHADOW_CSS } = require(path.join(PLUGIN_DIR, 'src', 'styles'));
  assert.match(SHADOW_CSS, /padding-top:\s*var\(--agy-sb-top-inset,\s*40px\)/);
  assert.equal(/#a78bfa/i.test(SHADOW_CSS), false, 'Forbidden purple fallback must not exist in SHADOW_CSS');

  const { doc, aside } = seedSidebarDocument([
    { cascadeId: 'ses-top-1', title: 'Top Inset Chat' }
  ]);
  const titlebar = doc.querySelector('[class*="@container/titlebar"]');
  titlebar.getBoundingClientRect = () => ({ top: 0, left: 0, right: 800, bottom: 42, width: 800, height: 42 });
  aside.getBoundingClientRect = () => ({ top: 0, left: 0, right: 280, bottom: 800, width: 280, height: 800 });

  const harness = createMockHostHarness({
    document: doc,
    onRpc: (method) => {
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            'ses-top-1': {
              summary: 'Top Inset Chat',
              status: 'CASCADE_RUN_STATUS_IDLE',
              lastModifiedTime: '2026-11-26T10:00:00Z'
            }
          }
        };
      }
      return { ok: true };
    }
  });
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const enhancedRoot = await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'));
    await waitFor(() => enhancedRoot.style.getPropertyValue('--agy-sb-top-inset') === '42px');
    assert.equal(enhancedRoot.style.getPropertyValue('--agy-sb-top-inset'), '42px');

    await harness.unloadPlugin('agy-daddy.sidebar');
    harness.assertCleanDispose('agy-daddy.sidebar');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    await harness.cleanup();
  }
});

test('i18n: locale bundles have 1:1 key parity and live-switch via state:host.locale@1 without losing search input', async () => {
  const zh = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'locales', 'zh-CN.json'), 'utf8'));
  const en = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'locales', 'en.json'), 'utf8'));
  const zhKeys = Object.keys(zh).sort();
  const enKeys = Object.keys(en).sort();
  assert.deepEqual(zhKeys, enKeys, 'zh-CN.json and en.json must share exact key parity');
  for (const k of zhKeys) {
    assert.equal(typeof zh[k], 'string');
    assert.ok(zh[k].trim().length > 0, `zh-CN key ${k} must be non-empty`);
    assert.equal(typeof en[k], 'string');
    assert.ok(en[k].trim().length > 0, `en key ${k} must be non-empty`);
  }

  const { doc, aside } = seedSidebarDocument([
    { cascadeId: 'ses-i18n-1', title: 'Locale Check' }
  ]);
  const harness = createMockHostHarness({
    document: doc,
    onRpc: (method) => {
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            'ses-i18n-1': {
              summary: 'Locale Check',
              status: 'CASCADE_RUN_STATUS_IDLE',
              lastModifiedTime: '2026-11-28T10:00:00Z'
            }
          }
        };
      }
      return { ok: true };
    }
  });
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const enhancedRoot = await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'));
    const sr = enhancedRoot.shadowRoot;
    const headerTitle = sr.querySelector('[data-role="header-title"]');
    const newGroupBtn = sr.querySelector('button[data-action="new-group"]');
    const searchInput = sr.querySelector('input.agy-sb-search');
    assert.equal(headerTitle.textContent, zh['header.title']);
    assert.equal(newGroupBtn.textContent, zh['action.newGroup']);
    assert.equal(searchInput.placeholder, zh['search.placeholder']);

    // Switch host locale to English dynamically
    await harness.rendererHost.mountPlugin('test.locale.emitter.en', {
      mount(ctx) {
        ctx.state.set('state:host.locale@1', { lang: 'en', bcp47: 'en', locale: 'en' });
      }
    });
    await waitFor(() => headerTitle.textContent === en['header.title']);
    assert.equal(newGroupBtn.textContent, en['action.newGroup']);
    assert.equal(searchInput.placeholder, en['search.placeholder']);
    assert.equal(searchInput.getAttribute('aria-label'), en['aria.search']);
    // Persistent header preserves exact search input instance across locale re-render
    assert.equal(sr.querySelector('input.agy-sb-search'), searchInput);

    const hostShadow = doc.getElementById('agy-daddy-host')?.shadowRoot;
    assert.equal(hostShadow?.querySelector('[data-unit-id="sidebar-toggle"]') || null, null);
    await harness.rendererHost.disposePlugin('test.locale.emitter.en');

    // Switch back to zh-CN
    await harness.rendererHost.mountPlugin('test.locale.emitter.zh', {
      mount(ctx) {
        ctx.state.set('state:host.locale@1', { lang: 'zh-CN', bcp47: 'zh-CN', locale: 'zh-CN' });
      }
    });
    await waitFor(() => headerTitle.textContent === zh['header.title']);
    assert.equal(newGroupBtn.textContent, zh['action.newGroup']);
    assert.equal(searchInput.placeholder, zh['search.placeholder']);
    await harness.rendererHost.disposePlugin('test.locale.emitter.zh');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    await harness.cleanup();
  }
});

test('sidebar toggle collapse/reopen preserves Shadow DOM nodes, avoids degraded flash, and skips redundant bootstrap', async () => {
  const { doc, aside } = seedSidebarDocument([
    { cascadeId: 'ses-toggle-1', title: 'Toggle Perf Session' }
  ]);
  let rpcCalls = 0;
  const harness = createMockHostHarness({
    document: doc,
    onRpc: (method) => {
      if (method === 'GetAllCascadeTrajectories') {
        rpcCalls += 1;
        return {
          trajectorySummaries: {
            'ses-toggle-1': {
              summary: 'Toggle Perf Session',
              status: 'CASCADE_RUN_STATUS_IDLE',
              lastModifiedTime: '2026-11-26T12:00:00Z'
            }
          }
        };
      }
      return { ok: true };
    }
  });
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const enhancedRoot = await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'));
    const sr = enhancedRoot.shadowRoot;
    await waitFor(() => sr.querySelector('[data-session-id="ses-toggle-1"]'));
    const initialBodyEl = sr.querySelector('.agy-sb-body');
    assert.ok(initialBodyEl, 'Initial sidebar body must be rendered');
    const callsAfterMount = rpcCalls;
    assert.ok(callsAfterMount >= 1, 'Initial mount should bootstrap once');

    // Simulate closing the left sidebar (host unmounts aside)
    aside.remove();
    await waitFor(() => enhancedRoot.hidden === true);
    const healthAfterClose = harness.bus.getState('state:sidebar.health@1')?.value;
    assert.equal(healthAfterClose?.status, 'ok', 'Closing sidebar must not flash degraded health');

    // Simulate reopening the left sidebar with a fresh aside element
    const aside2 = doc.createElement('aside');
    aside2.setAttribute('data-testid', 'sidebar-panel');
    aside2.className = 'bg-sidebar';
    doc.body.appendChild(aside2);

    await waitFor(() => aside2.querySelector('#agy-sidebar-enhanced-root') === enhancedRoot && enhancedRoot.hidden === false);
    await new Promise((r) => setTimeout(r, 80));

    assert.equal(
      sr.querySelector('.agy-sb-body'),
      initialBodyEl,
      'Reopening sidebar must reuse existing Shadow DOM nodes without full rebuild'
    );
    assert.equal(
      rpcCalls,
      callsAfterMount,
      'Reopening sidebar within cooldown must skip redundant GetAllCascadeTrajectories RPC'
    );

    await harness.unloadPlugin('agy-daddy.sidebar');
    harness.assertCleanDispose('agy-daddy.sidebar');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    await harness.cleanup();
  }
});

test('multi-workspace: autoExpandActiveWorktree, normalizePathForCompare, current-window badge & search filtering', async () => {
  const { normalizePathForCompare } = require('../src/renderer');
  assert.equal(normalizePathForCompare('file:///Users/dev/my%20repo/'), '/Users/dev/my repo');
  assert.equal(normalizePathForCompare('file:///C:/Work/Proj/'), 'C:/Work/Proj');
  assert.equal(normalizePathForCompare('C:\\Work\\Proj\\'), 'C:/Work/Proj');

  const tempRepos = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-mw-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  let harness = null;

  try {
    const { mainRepo, linkedWt } = initGitRepoWithWorktree(tempRepos);
    const sessionsObj = {
      'ses-main': {
        summary: 'Main Workspace Chat',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastModifiedTime: '2026-11-28T10:00:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(mainRepo).href }]
      },
      'ses-wt': {
        summary: 'Feature Worktree Chat',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastModifiedTime: '2026-11-28T11:00:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(linkedWt).href }]
      }
    };

    const { doc, aside } = seedSidebarDocument([
      { cascadeId: 'ses-main', title: 'Main Workspace Chat' },
      { cascadeId: 'ses-wt', title: 'Feature Worktree Chat' }
    ]);

    harness = createMockHostHarness({
      document: doc,
      onRpc: (method) => {
        if (method === 'GetAllCascadeTrajectories') return { trajectorySummaries: sessionsObj };
        return { ok: true };
      }
    });
    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const enhancedRoot = await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'));
    const sr = enhancedRoot.shadowRoot;
    const token = harness.bridge.getPluginToken('agy-daddy.sidebar');
    const callBridge = async (subPath, payload) => {
      const resp = await fetch(`http://127.0.0.1:${harness.bridge.port}/plugins/agy-daddy.sidebar${subPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-AGY-Plugin-Token': token },
        body: JSON.stringify(payload)
      });
      return resp.json();
    };

    const boot = await callBridge('/bootstrap', {
      refreshWorktrees: true,
      hostWindowWorkspace: url.pathToFileURL(linkedWt).href
    });
    const multiP = boot.projects.find((p) => p.isMultiWorktree);
    assert.ok(multiP);
    const featWt = multiP.worktrees.find((w) => !w.isMain);
    assert.ok(featWt);

    // Create a group, assign multiP to it, then collapse group, project, and featWt on disk
    const grpRes = await callBridge('/org/group', { action: 'upsert', name: 'Platform Group' });
    assert.equal(grpRes.ok, true);
    const grpId = grpRes.group.id;
    await callBridge('/org/group', { action: 'assign', projectId: multiP.id, groupId: grpId });
    await callBridge('/org/collapse', { nodeType: 'worktree', id: featWt.worktreeId, collapsed: true });
    await callBridge('/org/collapse', { nodeType: 'project', id: multiP.id, collapsed: true });
    await callBridge('/org/collapse', { nodeType: 'group', id: grpId, collapsed: true });

    let sidebarSvc = null;
    await harness.rendererHost.mountPlugin('test.sidebar.caller', {
      mount(ctx) {
        sidebarSvc = {
          refresh: (opts) => ctx.services.call('sidebar', 'refresh', [opts]),
          clickSession: (id) => ctx.services.call('sidebar', 'clickSession', [id])
        };
      }
    });
    await sidebarSvc.refresh({ hostWindowWorkspace: url.pathToFileURL(linkedWt).href });
    await waitFor(() => sr.querySelector(`[data-node-type="group"][data-group-id="${grpId}"]`));

    // Collapsed on disk -> featWt session hidden before activation
    assert.equal(sr.querySelector('[data-node-type="session"][data-session-id="ses-wt"]'), null);

    // Activating ses-wt auto-expands group -> project -> featWt without overwriting persisted collapse state
    const clickRes = await sidebarSvc.clickSession('ses-wt');
    await harness.rendererHost.disposePlugin('test.sidebar.caller');
    assert.equal(clickRes.ok, true);
    assert.equal(clickRes.mode, 'native-click', 'file:// URI vs POSIX path for identical worktree must NOT trigger cross-workspace guidance');
    assert.equal(sr.querySelector('[data-banner="cross-workspace"]'), null);
    const expandedSesRow = await waitFor(() => sr.querySelector('[data-node-type="session"][data-session-id="ses-wt"]'));
    assert.ok(expandedSesRow, 'autoExpandActiveWorktree must temporarily reveal active session');
    assert.equal(expandedSesRow.getAttribute('data-depth'), '3', 'Grouped worktree session must be at depth 3');

    // Verify persisted collapsed flags remain true on disk
    const bootAfterAutoExpand = await callBridge('/bootstrap', {});
    assert.equal(bootAfterAutoExpand.groups.find((g) => g.id === grpId).collapsed, true);
    assert.equal(bootAfterAutoExpand.collapsedNodes.projects[multiP.id], true);
    assert.equal(bootAfterAutoExpand.collapsedNodes.worktrees[featWt.worktreeId], true);

    // Current-window badge appears on matching linked worktree row & open-worktree-window exists in menu
    const featWtRow = sr.querySelector(`[data-node-type="worktree"][data-worktree-id="${featWt.worktreeId}"]`);
    assert.ok(featWtRow);
    assert.equal(featWtRow.getAttribute('data-active'), 'true');
    assert.ok(featWtRow.querySelector('[data-badge="current-window"]'));
    featWtRow.querySelector('button[data-action="worktree-menu"]').click();
    assert.ok(sr.querySelector('button[data-action="open-worktree-window"]'));

    // Search input stays mounted as the exact same DOM instance across filtering & shows empty state on no match
    const searchInput = sr.querySelector('input.agy-sb-search');
    searchInput.value = 'Platform Group';
    searchInput.dispatchEvent({ type: 'input', target: searchInput });
    assert.equal(sr.querySelector('input.agy-sb-search'), searchInput);
    assert.ok(sr.querySelector(`[data-node-type="group"][data-group-id="${grpId}"]`));

    searchInput.value = 'non-existent-workspace-xyz';
    searchInput.dispatchEvent({ type: 'input', target: searchInput });
    assert.equal(sr.querySelector('input.agy-sb-search'), searchInput);
    assert.ok(sr.querySelector('[data-empty="search"]'));
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});

test('styles & indentation: official tokens, zero view switcher CSS, zero forbidden hex & 4-level indentation hierarchy', async () => {
  const { SHADOW_CSS } = require('../src/styles');
  assert.equal(/\.agy-sb-mode-(?:pill|btn)/.test(SHADOW_CSS), false, 'Mode pill CSS must be removed');
  assert.equal(/color:\s*var\(--sidebar-(?:muted|secondary)/.test(SHADOW_CSS), false, 'Surface background tokens must not be used as text color');
  for (const hex of ['#10b981', '#34d399', '#059669', '#38bdf8', '#7dd3fc', '#0369a1', '#0c4a6e', '#fb923c', '#c2410c']) {
    assert.equal(SHADOW_CSS.toLowerCase().includes(hex), false, `Forbidden Gate 4 hex present: ${hex}`);
  }
  assert.match(SHADOW_CSS, /\.agy-sb-indent-0\s*\{\s*padding-left:\s*8px;/);
  assert.match(SHADOW_CSS, /\.agy-sb-indent-1\s*\{\s*padding-left:\s*20px;/);
  assert.match(SHADOW_CSS, /\.agy-sb-indent-2\s*\{\s*padding-left:\s*32px;/);
  assert.match(SHADOW_CSS, /\.agy-sb-indent-3\s*\{\s*padding-left:\s*44px;/);

  const tempRepos = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-indent-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  let harness = null;

  try {
    const { mainRepo, linkedWt } = initGitRepoWithWorktree(tempRepos);
    const ungroupedRepo = path.join(tempRepos, 'ungrouped-proj');
    fs.mkdirSync(ungroupedRepo, { recursive: true });
    const ungroupedReal = realPath(ungroupedRepo);

    const sessionsObj = {
      'ses-wt': {
        summary: 'Grouped WT Session',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastModifiedTime: '2026-11-28T11:00:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(linkedWt).href }]
      },
      'ses-ungrouped': {
        summary: 'Ungrouped Flat Session',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastModifiedTime: '2026-11-28T10:00:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(ungroupedReal).href }]
      }
    };

    const { doc, aside } = seedSidebarDocument([]);
    harness = createMockHostHarness({
      document: doc,
      onRpc: (method) => (method === 'GetAllCascadeTrajectories' ? { trajectorySummaries: sessionsObj } : { ok: true })
    });
    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const enhancedRoot = await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'));
    const sr = enhancedRoot.shadowRoot;
    const token = harness.bridge.getPluginToken('agy-daddy.sidebar');
    const callBridge = async (subPath, payload) => {
      const resp = await fetch(`http://127.0.0.1:${harness.bridge.port}/plugins/agy-daddy.sidebar${subPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-AGY-Plugin-Token': token },
        body: JSON.stringify(payload)
      });
      return resp.json();
    };

    const boot = await callBridge('/bootstrap', { refreshWorktrees: true });
    const multiP = boot.projects.find((p) => p.isMultiWorktree);
    const singleP = boot.projects.find((p) => !p.isMultiWorktree);
    const grp = await callBridge('/org/group', { action: 'upsert', name: 'Indent Group' });
    await callBridge('/org/group', { action: 'assign', projectId: multiP.id, groupId: grp.group.id });
    sr.querySelector('button[data-action="refresh-worktrees"]').click();

    const grpRow = await waitFor(() => sr.querySelector(`[data-node-type="group"][data-group-id="${grp.group.id}"]`));
    const groupedProjRow = sr.querySelector(`[data-node-type="project"][data-project-id="${multiP.id}"]`);
    const ungroupedProjRow = sr.querySelector(`[data-node-type="project"][data-project-id="${singleP.id}"]`);
    const groupedWtRow = sr.querySelector(`[data-multi-worktree="true"] [data-node-type="worktree"]`);
    const groupedSesRow = sr.querySelector('[data-node-type="session"][data-session-id="ses-wt"]');
    const ungroupedSesRow = sr.querySelector('[data-node-type="session"][data-session-id="ses-ungrouped"]');

    assert.match(grpRow.className, /\bagy-sb-indent-0\b/);
    assert.match(groupedProjRow.className, /\bagy-sb-indent-1\b/);
    assert.match(groupedWtRow.className, /\bagy-sb-indent-2\b/);
    assert.match(groupedSesRow.className, /\bagy-sb-indent-3\b/);
    assert.match(ungroupedProjRow.className, /\bagy-sb-indent-0\b/);
    assert.match(ungroupedSesRow.className, /\bagy-sb-indent-1\b/);
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});

test('footer & fade-out: bottom fade mask exists, settings entry triggers native trigger or fallback, and switches locale', async () => {
  const { SHADOW_CSS } = require('../src/styles');
  assert.match(SHADOW_CSS, /\.agy-sb-bottom-fade\s*\{[\s\S]*pointer-events:\s*none;[\s\S]*linear-gradient\(/);
  assert.match(SHADOW_CSS, /\.agy-sb-body\s*\{[\s\S]*padding:\s*6px 8px 28px;/);

  const { doc, aside } = seedSidebarDocument([
    { cascadeId: 'ses-footer-1', title: 'Footer Check' }
  ]);
  const nativeSettingsBtn = createMockElement('button', doc);
  nativeSettingsBtn.setAttribute('data-testid', 'settings-button');
  let nativeSettingsClicks = 0;
  nativeSettingsBtn.addEventListener('click', () => { nativeSettingsClicks += 1; });
  doc.body.appendChild(nativeSettingsBtn);

  const harness = createMockHostHarness({
    document: doc,
    onRpc: (method) => (method === 'GetAllCascadeTrajectories'
      ? {
          trajectorySummaries: {
            'ses-footer-1': {
              summary: 'Footer Check',
              status: 'CASCADE_RUN_STATUS_IDLE',
              lastModifiedTime: '2026-11-30T03:00:00Z'
            }
          }
        }
      : { ok: true })
  });
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const enhancedRoot = await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'));
    const sr = enhancedRoot.shadowRoot;
    await waitFor(() => sr.querySelector('.agy-sb-scroll-wrap .agy-sb-bottom-fade'));

    const footer = sr.querySelector('.agy-sb-footer');
    assert.ok(footer, 'Footer must be mounted');
    const openSettingsBtn = footer.querySelector('button[data-action="open-settings"]');
    const sidebarSettingsBtn = footer.querySelector('button[data-action="open-sidebar-settings"]');
    assert.ok(openSettingsBtn && sidebarSettingsBtn);
    assert.equal(openSettingsBtn.textContent.trim(), '设置');

    // Click main settings button -> triggers native [data-testid="settings-button"]
    openSettingsBtn.click();
    assert.equal(nativeSettingsClicks, 1);

    // Locale switch updates footer button text
    await harness.rendererHost.mountPlugin('test.footer.locale', {
      mount(ctx) {
        ctx.state.set('state:host.locale@1', { lang: 'en', bcp47: 'en', locale: 'en' });
      }
    });
    await waitFor(() => openSettingsBtn.textContent.trim() === 'Settings');
    assert.equal(sidebarSettingsBtn.getAttribute('title'), 'Sidebar settings');
    await harness.rendererHost.disposePlugin('test.footer.locale');

    // Remove native trigger -> fallback opens host settings modal cleanly
    nativeSettingsBtn.remove();
    openSettingsBtn.click();
    const hostShadow = doc.getElementById('agy-daddy-host')?.shadowRoot;
    const settingsModal = await waitFor(() => hostShadow?.querySelector('[data-settings-tab], .ag-modal, [role="dialog"]'));
    assert.ok(settingsModal, 'Fallback settings modal must open when native settings trigger is missing');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    await harness.cleanup();
  }
});

test('session click: matches native rows with metadata text, nested links, and file:// URI workspace', async () => {
  const doc = createMockDocument([]);
  const aside = createMockElement('aside', doc);
  aside.setAttribute('data-testid', 'sidebar-panel');
  aside.className = 'bg-sidebar';

  const nativeList = createMockElement('div', doc);
  nativeList.setAttribute('data-testid', 'native-list');

  // Row 1: no data-cascade-id, title + trailing timestamp in nested spans
  const row1 = createMockElement('div', doc);
  row1.setAttribute('data-testid', 'conversation-row-sidebar');
  const titleSpan = createMockElement('span', doc);
  titleSpan.textContent = 'Refactor Sidebar Click';
  const timeSpan = createMockElement('span', doc);
  timeSpan.textContent = '2m';
  row1.appendChild(titleSpan);
  row1.appendChild(timeSpan);
  let row1Clicks = 0;
  row1.addEventListener('click', () => { row1Clicks += 1; });

  // Row 2: no data-cascade-id, multiline textContent with inner <a href>
  const row2 = createMockElement('div', doc);
  row2.setAttribute('data-testid', 'conversation-row-sidebar');
  const link2 = createMockElement('a', doc);
  link2.setAttribute('href', '#conversation');
  link2.textContent = 'Nested Link Session\n5m ago';
  let link2Clicks = 0;
  link2.addEventListener('click', () => { link2Clicks += 1; });
  row2.appendChild(link2);

  nativeList.appendChild(row1);
  nativeList.appendChild(row2);
  aside.appendChild(nativeList);
  doc.body.appendChild(aside);

  const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-click-'));
  const wsReal = realPath(wsDir);
  const wsUri = url.pathToFileURL(wsReal).href;

  const harness = createMockHostHarness({
    document: doc,
    onRpc: (method) => {
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            'ses-meta-1': {
              summary: 'Refactor Sidebar Click',
              status: 'CASCADE_RUN_STATUS_IDLE',
              lastModifiedTime: '2026-11-28T10:00:00Z',
              workspaces: [{ workspaceFolderAbsoluteUri: wsUri }]
            },
            'ses-link-2': {
              summary: 'Nested Link Session',
              status: 'CASCADE_RUN_STATUS_IDLE',
              lastModifiedTime: '2026-11-28T09:00:00Z',
              workspaces: [{ workspaceFolderAbsoluteUri: wsUri }]
            }
          }
        };
      }
      return { ok: true };
    }
  });
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const enhancedRoot = await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'));
    const sr = enhancedRoot.shadowRoot;
    await waitFor(() => sr.querySelectorAll('[data-node-type="session"]').length === 2);

    // Simulate hostWindowWorkspace as local path while session has file:// URI
    const token = harness.bridge.getPluginToken('agy-daddy.sidebar');
    await fetch(`http://127.0.0.1:${harness.bridge.port}/plugins/agy-daddy.sidebar/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-AGY-Plugin-Token': token },
      body: JSON.stringify({ hostWindowWorkspace: wsReal })
    });

    const ses1El = sr.querySelector('[data-node-type="session"][data-session-id="ses-meta-1"]');
    assert.ok(ses1El);
    ses1El.click();
    await waitFor(() => row1Clicks === 1);
    assert.equal(row1Clicks, 1, 'Clicking session must click native row even without data-cascade-id and with timestamp text');
    assert.equal(sr.querySelector('[data-banner="cross-workspace"]'), null);

    const ses2El = sr.querySelector('[data-node-type="session"][data-session-id="ses-link-2"]');
    assert.ok(ses2El);
    ses2El.click();
    await waitFor(() => link2Clicks === 1);
    assert.equal(link2Clicks, 1, 'Clicking session must click inner <a href> when native row wraps a link');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    await harness.cleanup();
    fs.rmSync(wsDir, { recursive: true, force: true });
  }
});

test('session time & blue unread dot: tracks running->idle completion time, renders #3b82f6 dot, and marks read on click', async () => {
  const { SHADOW_CSS } = require('../src/styles');
  const { formatRelativeTime } = require('../src/renderer');
  assert.match(SHADOW_CSS, /\.agy-sb-unread-dot\s*\{[\s\S]*#3b82f6/);

  const baseNow = Date.parse('2026-11-30T04:00:00Z');
  assert.equal(formatRelativeTime('2026-11-30T03:59:40Z', 'zh-CN', baseNow), '刚刚');
  assert.equal(formatRelativeTime('2026-11-30T03:59:40Z', 'en', baseNow), 'now');
  assert.equal(formatRelativeTime('2026-11-30T03:55:00Z', 'zh-CN', baseNow), '5分钟前');
  assert.equal(formatRelativeTime('2026-11-30T03:55:00Z', 'en', baseNow), '5m');
  assert.equal(formatRelativeTime('2026-11-30T01:00:00Z', 'zh-CN', baseNow), '3小时前');
  assert.equal(formatRelativeTime('2026-11-30T01:00:00Z', 'en', baseNow), '3h');
  assert.equal(formatRelativeTime('2026-11-28T04:00:00Z', 'zh-CN', baseNow), '2天前');
  assert.equal(formatRelativeTime('2026-11-28T04:00:00Z', 'en', baseNow), '2d');

  let currentStatus = 'CASCADE_RUN_STATUS_RUNNING';
  let currentCompleted = null;
  let currentSteps = 4;
  const { doc, aside } = seedSidebarDocument([
    { cascadeId: 'ses-unread-1', title: 'Async Reply Chat' }
  ]);
  const harness = createMockHostHarness({
    document: doc,
    onRpc: (method) => {
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            'ses-unread-1': {
              summary: 'Async Reply Chat',
              status: currentStatus,
              stepCount: currentSteps,
              lastModifiedTime: '2026-11-30T03:50:00Z',
              ...(currentCompleted ? { lastCompletedTime: currentCompleted } : {})
            }
          }
        };
      }
      return { ok: true };
    }
  });
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const enhancedRoot = await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'));
    const sr = enhancedRoot.shadowRoot;
    await waitFor(() => sr.querySelector('[data-node-type="session"][data-session-id="ses-unread-1"] .agy-sb-dot'));
    assert.equal(sr.querySelector('[data-unread="true"]'), null, 'Running session must not show unread dot yet');

    // Transition running -> idle with a recent completion timestamp
    currentStatus = 'CASCADE_RUN_STATUS_IDLE';
    currentSteps = 5;
    currentCompleted = new Date(Date.now() - 2 * 60 * 1000).toISOString();
    sr.querySelector('button[data-action="refresh-worktrees"]').click();

    const unreadDot = await waitFor(() => sr.querySelector('[data-session-id="ses-unread-1"] [data-unread="true"].agy-sb-unread-dot'));
    assert.ok(unreadDot, 'Completed session with new reply must show blue unread dot');
    const timeEl = sr.querySelector('[data-session-id="ses-unread-1"] [data-role="session-time"]');
    assert.ok(timeEl && timeEl.textContent.trim().length > 0, 'Session row must render last completion relative time');

    // Clicking the unread session row clears the blue dot and persists read state across refresh
    const sesRow = sr.querySelector('[data-node-type="session"][data-session-id="ses-unread-1"]');
    sesRow.click();
    await waitFor(() => sr.querySelector('[data-session-id="ses-unread-1"] [data-unread="true"]') === null);
    await new Promise((r) => setTimeout(r, 40));
    sr.querySelector('button[data-action="refresh-worktrees"]').click();
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(sr.querySelector('[data-session-id="ses-unread-1"] [data-unread="true"]'), null, 'Unread dot must stay cleared after refresh');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    await harness.cleanup();
  }
});

test('autoSortByLatestReply: sorts groups, projects, and sessions descending by latest reply when enabled', async () => {
  const tempRepos = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-sort-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  let harness = null;

  try {
    const pOldDir = realPath(fs.mkdtempSync(path.join(tempRepos, 'proj-old-')));
    const pNewDir = realPath(fs.mkdtempSync(path.join(tempRepos, 'proj-new-')));
    const sessionsObj = {
      'ses-old-1': {
        summary: 'Old Chat 1',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastCompletedTime: '2026-11-30T01:00:00Z',
        lastModifiedTime: '2026-11-30T01:00:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(pOldDir).href }]
      },
      'ses-new-1': {
        summary: 'New Chat 1',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastCompletedTime: '2026-11-30T03:00:00Z',
        lastModifiedTime: '2026-11-30T03:00:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(pNewDir).href }]
      },
      'ses-new-2': {
        summary: 'New Chat 2 (Latest)',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastCompletedTime: '2026-11-30T03:30:00Z',
        lastModifiedTime: '2026-11-30T03:30:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(pNewDir).href }]
      }
    };

    const { doc, aside } = seedSidebarDocument([]);
    harness = createMockHostHarness({
      document: doc,
      onRpc: (method) => (method === 'GetAllCascadeTrajectories' ? { trajectorySummaries: sessionsObj } : { ok: true })
    });
    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const enhancedRoot = await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'));
    const sr = enhancedRoot.shadowRoot;
    const token = harness.bridge.getPluginToken('agy-daddy.sidebar');
    const callBridge = async (subPath, payload) => {
      const resp = await fetch(`http://127.0.0.1:${harness.bridge.port}/plugins/agy-daddy.sidebar${subPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-AGY-Plugin-Token': token },
        body: JSON.stringify(payload)
      });
      return resp.json();
    };

    const boot = await callBridge('/bootstrap', {});
    const projOld = boot.projects.find((p) => p.rootPath === pOldDir);
    const projNew = boot.projects.find((p) => p.rootPath === pNewDir);
    const gOld = (await callBridge('/org/group', { action: 'upsert', name: 'Older Group' })).group;
    const gNew = (await callBridge('/org/group', { action: 'upsert', name: 'Newer Group' })).group;

    // Assign projects to separate groups and set explicit manual order putting Older Group & ses-new-1 first
    await callBridge('/org/group', { action: 'assign', projectId: projOld.id, groupId: gOld.id });
    await callBridge('/org/group', { action: 'assign', projectId: projNew.id, groupId: gNew.id });
    await callBridge('/org/reorder', {
      targetType: 'group',
      containerId: '__groups__',
      zone: 'normal',
      orderedIds: [gOld.id, gNew.id]
    });
    await callBridge('/org/reorder', {
      targetType: 'session',
      containerId: projNew.id,
      zone: 'normal',
      orderedIds: ['ses-new-1', 'ses-new-2']
    });

    sr.querySelector('button[data-action="refresh-worktrees"]').click();
    await waitFor(() => sr.querySelectorAll('[data-node-type="group"]').length === 2);

    // Manual order before enabling autoSortByLatestReply
    const manualGroupIds = Array.from(sr.querySelectorAll('[data-node-type="group"]')).map((el) => el.getAttribute('data-group-id'));
    assert.deepEqual(manualGroupIds, [gOld.id, gNew.id]);
    const manualSesIds = Array.from(sr.querySelectorAll(`[data-node-type="session"][data-container-id="${projNew.id}"]`)).map((el) => el.getAttribute('data-session-id'));
    assert.deepEqual(manualSesIds, ['ses-new-1', 'ses-new-2']);

    // Enable autoSortByLatestReply -> Newer Group and latest session move to top automatically
    await harness.updatePluginSettings('agy-daddy.sidebar', { autoSortByLatestReply: true });
    await waitFor(() => {
      const ids = Array.from(sr.querySelectorAll('[data-node-type="group"]')).map((el) => el.getAttribute('data-group-id'));
      return ids[0] === gNew.id;
    });
    const autoGroupIds = Array.from(sr.querySelectorAll('[data-node-type="group"]')).map((el) => el.getAttribute('data-group-id'));
    assert.deepEqual(autoGroupIds, [gNew.id, gOld.id]);
    const autoSesIds = Array.from(sr.querySelectorAll(`[data-node-type="session"][data-container-id="${projNew.id}"]`)).map((el) => el.getAttribute('data-session-id'));
    assert.deepEqual(autoSesIds, ['ses-new-2', 'ses-new-1']);
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});

test('pinned sessions & pinned projects: quick-pin buttons promote items to top pinned sections without duplicate project nodes', async () => {
  const tempRepos = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-pin-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  let harness = null;

  try {
    const projDir = realPath(fs.mkdtempSync(path.join(tempRepos, 'pin-proj-')));
    const sessionsObj = {
      'ses-pin-1': {
        summary: 'Pin Me Chat',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastModifiedTime: '2026-11-30T02:00:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(projDir).href }]
      }
    };
    const { doc, aside } = seedSidebarDocument([]);
    harness = createMockHostHarness({
      document: doc,
      onRpc: (method) => (method === 'GetAllCascadeTrajectories' ? { trajectorySummaries: sessionsObj } : { ok: true })
    });
    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const enhancedRoot = await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'));
    const sr = enhancedRoot.shadowRoot;
    const sesRow = await waitFor(() => sr.querySelector('[data-node-type="session"][data-session-id="ses-pin-1"]'));
    const projRow = sr.querySelector('[data-node-type="project"]');
    const projId = projRow.getAttribute('data-project-id');

    // Pin session via quick-pin action button
    sesRow.querySelector('button[data-action="toggle-pin-session"]').click();
    const pinnedSesSec = await waitFor(() => sr.querySelector('[data-section="pinned-sessions"]'));
    assert.ok(pinnedSesSec.querySelector('[data-session-id="ses-pin-1"][data-pinned="true"] [data-badge="pinned"]'));

    // Pin project via quick-pin action button -> moves to [data-section="pinned-projects"] at depth 0 without duplication
    sr.querySelector(`[data-node-type="project"][data-project-id="${projId}"] button[data-action="toggle-pin-project"]`).click();
    const pinnedProjSec = await waitFor(() => sr.querySelector('[data-section="pinned-projects"]'));
    const pinnedProjRow = pinnedProjSec.querySelector(`[data-node-type="project"][data-project-id="${projId}"][data-pinned="true"]`);
    assert.ok(pinnedProjRow);
    assert.equal(pinnedProjRow.getAttribute('data-depth'), '0');
    assert.ok(pinnedProjRow.querySelector('[data-badge="pinned"]'));
    assert.equal(sr.querySelectorAll(`[data-node-type="project"][data-project-id="${projId}"]`).length, 1, 'Pinned project must not render twice');

    // Unpin project -> returns cleanly out of pinned-projects section
    pinnedProjRow.querySelector('button[data-action="toggle-pin-project"]').click();
    await waitFor(() => sr.querySelector('[data-section="pinned-projects"]') === null);
    assert.ok(sr.querySelector(`[data-node-type="project"][data-project-id="${projId}"][data-pinned="false"]`));
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});

test('custom icons, project ... menu (copy, config, reveal in finder, delete), and alignment tokens', async () => {
  const { SHADOW_CSS } = require('../src/styles');
  assert.match(SHADOW_CSS, /\.agy-sb-row\s*\{[\s\S]*line-height:\s*1\.45;/);
  assert.match(SHADOW_CSS, /\.agy-sb-label\s*\{[\s\S]*line-height:\s*1\.45;/);
  assert.match(SHADOW_CSS, /\.agy-sb-footer-btn\s*\{[\s\S]*line-height:\s*1\.45;/);

  const tempRepos = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-menu-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  let harness = null;

  try {
    const projDir = realPath(fs.mkdtempSync(path.join(tempRepos, 'alpha-proj-')));
    fs.writeFileSync(path.join(projDir, 'keep.txt'), 'keep me', 'utf8');
    const sessionsObj = {
      'ses-menu-1': {
        summary: 'Menu Test Chat',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastModifiedTime: '2026-11-30T05:00:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(projDir).href }]
      }
    };
    const { doc, aside } = seedSidebarDocument([]);
    harness = createMockHostHarness({
      document: doc,
      onRpc: (method) => (method === 'GetAllCascadeTrajectories' ? { trajectorySummaries: sessionsObj } : { ok: true })
    });
    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const enhancedRoot = await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'));
    const sr = enhancedRoot.shadowRoot;
    const projRow = await waitFor(() => sr.querySelector('[data-node-type="project"]'));
    const projId = projRow.getAttribute('data-project-id');
    assert.ok(projRow.querySelector('.agy-sb-node-icon[data-entity-icon="default"]'), 'Default project icon must render');

    const token = harness.bridge.getPluginToken('agy-daddy.sidebar');
    const callBridge = async (subPath, payload) => {
      const resp = await fetch(`http://127.0.0.1:${harness.bridge.port}/plugins/agy-daddy.sidebar${subPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-AGY-Plugin-Token': token },
        body: JSON.stringify(payload)
      });
      return resp.json();
    };

    // Create a group and customize its icon via the group '...' menu -> icon-picker
    const gRes = await callBridge('/org/group', { action: 'upsert', name: 'Design Systems' });
    assert.equal(gRes.ok, true);
    const grpId = gRes.group.id;
    sr.querySelector('button[data-action="refresh-worktrees"]').click();
    const grpRow = await waitFor(() => sr.querySelector(`[data-node-type="group"][data-group-id="${grpId}"]`));
    assert.ok(grpRow.querySelector('.agy-sb-node-icon[data-entity-icon="default"]'));

    grpRow.querySelector('button[data-action="group-menu"]').click();
    sr.querySelector('button[data-action="customize-group-icon"]').click();
    const grpIconDlg = await waitFor(() => sr.querySelector('[data-dialog="icon-picker"]'));
    grpIconDlg.querySelector('button[data-action="group-icon-preset-layers"]').click();
    await waitFor(() => sr.querySelector(`[data-node-type="group"][data-group-id="${grpId}"] [data-entity-icon="preset:layers"]`));

    // Verify invalid icon is rejected cleanly by backend
    const badIconRes = await callBridge('/org/project', { action: 'update', id: projId, icon: '<script>' });
    assert.equal(badIconRes.ok, false);
    assert.equal(badIconRes.error, 'INVALID_ICON');

    // Open project '...' menu and verify all 4 official items exist
    sr.querySelector(`[data-node-type="project"][data-project-id="${projId}"] button[data-action="project-menu"]`).click();
    const menuItems = Array.from(sr.querySelectorAll('.agy-sb-project-wrap .agy-sb-menu-item')).map((el) => el.textContent.trim());
    assert.ok(menuItems.includes('复制项目名称'));
    assert.ok(menuItems.includes('项目配置'));
    assert.ok(menuItems.includes('在访达中显示'));
    assert.ok(menuItems.includes('删除项目'));

    // 1. Copy project name
    sr.querySelector('button[data-action="copy-project-name"]').click();
    const copyToast = await waitFor(() => sr.querySelector('[data-banner="toast"]'));
    assert.match(copyToast.textContent, /已复制项目名称/);

    // 2. Project config: rename, assign emoji icon, assign to Design Systems group
    sr.querySelector(`[data-node-type="project"][data-project-id="${projId}"] button[data-action="project-menu"]`).click();
    sr.querySelector('button[data-action="project-config"]').click();
    const cfgDlg = await waitFor(() => sr.querySelector('[data-dialog="project-config"]'));
    const nameInput = cfgDlg.querySelector('input[data-field="project-name"]');
    const grpSelect = cfgDlg.querySelector('select[data-field="project-group"]');
    nameInput.value = 'Renamed Alpha';
    grpSelect.value = grpId;
    cfgDlg.querySelector('button[data-action="config-icon-emoji"][data-emoji="🚀"]').click();
    const cfgDlgAfterEmoji = sr.querySelector('[data-dialog="project-config"]');
    cfgDlgAfterEmoji.querySelector('input[data-field="project-name"]').value = 'Renamed Alpha';
    cfgDlgAfterEmoji.querySelector('select[data-field="project-group"]').value = grpId;
    cfgDlgAfterEmoji.querySelector('button[data-action="save-project-config"]').click();

    await waitFor(() => {
      const updated = sr.querySelector(`[data-node-type="project"][data-project-id="${projId}"]`);
      return updated && updated.textContent.includes('Renamed Alpha') && updated.querySelector('[data-entity-icon="🚀"]');
    });

    // Reload plugin -> verify group icon & project config (name, icon, groupId) persisted on disk
    await harness.unloadPlugin('agy-daddy.sidebar');
    await harness.loadAndRunPlugin(PLUGIN_DIR);
    const sr2 = (await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;
    const persistedGrp = await waitFor(() => sr2.querySelector(`[data-node-type="group"][data-group-id="${grpId}"]`));
    assert.ok(persistedGrp.querySelector('[data-entity-icon="preset:layers"]'));
    const persistedProj = sr2.querySelector(`.agy-sb-group-wrap[data-group-id="${grpId}"] [data-node-type="project"][data-project-id="${projId}"]`);
    assert.ok(persistedProj && persistedProj.textContent.includes('Renamed Alpha'));
    assert.ok(persistedProj.querySelector('[data-entity-icon="🚀"]'));

    // 3. Reveal in Finder route: succeeds for authorized workspace, rejects /etc
    const token2 = harness.bridge.getPluginToken('agy-daddy.sidebar');
    const callBridge2 = async (subPath, payload) => {
      const resp = await fetch(`http://127.0.0.1:${harness.bridge.port}/plugins/agy-daddy.sidebar${subPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-AGY-Plugin-Token': token2 },
        body: JSON.stringify(payload)
      });
      return resp.json();
    };
    const revealOk = await callBridge2('/workspace/reveal', { path: projDir });
    assert.equal(revealOk.ok, true);
    assert.equal(revealOk.revealed, true);
    const revealForbidden = await callBridge2('/workspace/reveal', { path: '/etc' });
    assert.equal(revealForbidden.ok, false);
    assert.equal(revealForbidden.error, 'FORBIDDEN_SYSTEM_ROOT');

    // Click '在访达中显示' in menu
    persistedProj.querySelector('button[data-action="project-menu"]').click();
    sr2.querySelector('button[data-action="reveal-in-finder"]').click();
    await new Promise((r) => setTimeout(r, 30));

    // 4. Delete project from sidebar -> removes record cleanly without deleting files on disk, stays deleted after reload
    persistedProj.querySelector('button[data-action="project-menu"]').click();
    sr2.querySelector('button[data-action="delete-project"]').click();
    const delDlg = await waitFor(() => sr2.querySelector('[data-dialog="delete-project"]'));
    delDlg.querySelector('button[data-action="confirm-delete-project"]').click();
    await waitFor(() => sr2.querySelector(`[data-node-type="project"][data-project-id="${projId}"]`) === null);
    assert.equal(fs.existsSync(path.join(projDir, 'keep.txt')), true, 'Local disk files must NOT be deleted');

    const bootAfterDelete = await callBridge2('/bootstrap', {});
    assert.equal(bootAfterDelete.projects.some((p) => p.id === projId), false, 'Deleted project must stay suppressed');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});

test('worktree Git branch pill & draft-first new conversation lifecycle', async () => {
  const tempRepos = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-draft-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  let harness = null;

  try {
    const { mainRepo, linkedWt } = initGitRepoWithWorktree(tempRepos);
    const sessionsObj = {
      'ses-existing': {
        summary: 'Existing Main Chat',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastModifiedTime: '2026-11-30T04:00:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(mainRepo).href }]
      }
    };

    const { doc, aside } = seedSidebarDocument([
      { cascadeId: 'ses-existing', title: 'Existing Main Chat' }
    ]);
    let startCascadeCalls = [];
    let sendMessageCalls = [];
    let failFirstSend = false;
    harness = createMockHostHarness({
      document: doc,
      onRpc: (method, body) => {
        if (method === 'GetAllCascadeTrajectories') return { trajectorySummaries: sessionsObj };
        if (method === 'StartCascade') {
          startCascadeCalls.push(body);
          return { cascadeId: `ses-draft-commit-${startCascadeCalls.length}` };
        }
        if (method === 'SendUserCascadeMessage') {
          if (failFirstSend) {
            failFirstSend = false;
            throw new Error('simulated send failure');
          }
          sendMessageCalls.push(body);
          sessionsObj[body.cascadeId] = {
            summary: body.items?.[0]?.text || 'New Chat',
            status: 'CASCADE_RUN_STATUS_IDLE',
            lastModifiedTime: new Date().toISOString(),
            workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(linkedWt).href }]
          };
          return { ok: true };
        }
        return { ok: true };
      }
    });
    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const enhancedRoot = await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'));
    const sr = enhancedRoot.shadowRoot;

    // Worktree rows explicitly render Git branch badge [data-role="worktree-branch"]
    const wtRows = await waitFor(() => {
      const list = sr.querySelectorAll('[data-node-type="worktree"]');
      return list.length === 2 ? list : null;
    });
    const branches = Array.from(wtRows).map((r) => r.querySelector('[data-role="worktree-branch"]')?.getAttribute('data-branch'));
    assert.ok(branches.includes('main'), 'Main worktree must explicitly show main branch');
    assert.ok(branches.includes('feat/alpha'), 'Linked worktree must explicitly show feat/alpha branch');

    // 1. Clicking '+' on project enters draft state with 0 StartCascade calls; dismiss clears it
    const projAddBtn = sr.querySelector('[data-node-type="project"] button[data-action="new-project-session"]');
    projAddBtn.click();
    const draft1 = await waitFor(() => sr.querySelector('[data-node-type="session"][data-draft="true"]'));
    assert.ok(draft1);
    assert.equal(startCascadeCalls.length, 0);
    draft1.querySelector('button[data-action="dismiss-draft"]').click();
    await waitFor(() => sr.querySelector('[data-draft="true"]') === null);
    assert.equal(startCascadeCalls.length, 0);

    // 2. Empty Enter or empty Send click does NOT trigger StartCascade
    const linkedWtRow = Array.from(wtRows).find((r) => r.getAttribute('data-worktree-branch') === 'feat/alpha');
    linkedWtRow.querySelector('button[data-action="new-worktree-session"]').click();
    await waitFor(() => sr.querySelector('[data-draft="true"]'));
    const editorEl = doc.querySelector('[data-lexical-editor="true"]');
    const sendBtnEl = doc.querySelector('[data-testid="input-send-button"]');
    editorEl.textContent = '   ';
    sendBtnEl.click();
    editorEl.dispatchEvent({ type: 'keydown', key: 'Enter', preventDefault() {}, stopPropagation() {} });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(startCascadeCalls.length, 0, 'Empty message must never create a cascade');

    // 3. Switching to an existing session discards active draft without StartCascade
    sr.querySelector('[data-node-type="session"][data-session-id="ses-existing"]').click();
    await waitFor(() => sr.querySelector('[data-draft="true"]') === null);
    assert.equal(startCascadeCalls.length, 0);

    // 4. Simulated SendUserCascadeMessage failure preserves draft state cleanly and shows error toast
    linkedWtRow.querySelector('button[data-action="new-worktree-session"]').click();
    await waitFor(() => sr.querySelector('[data-draft="true"]'));
    failFirstSend = true;
    editorEl.textContent = 'Implement sidebar draft commit';
    editorEl.dispatchEvent({ type: 'keydown', key: 'Enter', target: editorEl, preventDefault() {}, stopPropagation() {} });
    const failToast = await waitFor(() => sr.querySelector('[data-banner="toast"][data-tone="error"]'));
    assert.ok(failToast, 'Failed initial message send must display error toast');
    const preservedDraft = sr.querySelector('[data-node-type="session"][data-draft="true"][data-draft-status="draft"]');
    assert.ok(preservedDraft, 'Draft row must recover back to draft status on commit failure');

    // 5. Retry commit with first message -> creates & sends once and transitions into persisted session
    editorEl.textContent = 'Implement sidebar draft commit';
    editorEl.dispatchEvent({ type: 'keydown', key: 'Enter', target: editorEl, preventDefault() {}, stopPropagation() {} });

    await waitFor(() => startCascadeCalls.length === 2 && sendMessageCalls.length === 1);
    assert.deepEqual(startCascadeCalls[1].workspaceUris, [url.pathToFileURL(linkedWt).href]);
    assert.equal(sendMessageCalls[0].items?.[0]?.text, 'Implement sidebar draft commit');
    await waitFor(() => sr.querySelector('[data-node-type="session"][data-session-id="ses-draft-commit-2"]'));
    assert.equal(sr.querySelector('[data-draft="true"]'), null, 'Draft row must transition into persisted session row');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});

test('Sidebar Item 5 & 6: Web-aligned 2-line worktree layout & + 新建项目 creation with validation', async () => {
  const tempRepos = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-newproj-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  let harness = null;

  try {
    const { mainRepo, linkedWt } = initGitRepoWithWorktree(tempRepos);
    const sessionsObj = {
      'ses-wt-main': {
        summary: 'Main Repo Session',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastModifiedTime: '2026-11-30T04:00:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(mainRepo).href }]
      },
      'ses-wt-feat': {
        summary: 'Feature Session',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastModifiedTime: '2026-11-30T04:05:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(linkedWt).href }]
      }
    };

    const { doc, aside } = seedSidebarDocument([
      { cascadeId: 'ses-wt-main', title: 'Main Repo Session' },
      { cascadeId: 'ses-wt-feat', title: 'Feature Session' }
    ]);
    harness = createMockHostHarness({
      document: doc,
      onRpc: (method) => {
        if (method === 'GetAllCascadeTrajectories') return { trajectorySummaries: sessionsObj };
        return { ok: true };
      }
    });
    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const sr = (await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;

    // Item 5: Worktree renders stacked 2-line layout (branch title line + subpath line) + hover row actions
    const wtRows = await waitFor(() => {
      const list = sr.querySelectorAll('[data-node-type="worktree"]');
      return list.length === 2 ? list : null;
    });
    const linkedWtRow = Array.from(wtRows).find((r) => r.getAttribute('data-worktree-branch') === 'feat/alpha');
    assert.ok(linkedWtRow, 'Linked worktree row rendered');
    const stack = linkedWtRow.querySelector('.agy-sb-wt-stack');
    assert.ok(stack, 'Worktree uses stacked 2-line container .agy-sb-wt-stack');
    const titleLine = stack.querySelector('.agy-sb-wt-title-line');
    const subpathLine = stack.querySelector('.agy-sb-wt-subpath');
    assert.ok(titleLine && titleLine.querySelector('[data-role="worktree-branch"][data-branch="feat/alpha"]'), 'Line 1 shows branch title');
    assert.ok(subpathLine && subpathLine.textContent.trim().length > 0, 'Line 2 shows worktree directory/subpath');
    assert.ok(linkedWtRow.querySelector('.agy-sb-meta-idle .agy-sb-count'), 'Idle count sits inside .agy-sb-meta-idle');
    assert.ok(linkedWtRow.querySelector('.agy-sb-row-actions'), 'Actions sit inside hover-reveal .agy-sb-row-actions');

    const projRow = sr.querySelector('[data-node-type="project"]');
    assert.equal(projRow.querySelector('.agy-sb-branch-pill'), null, 'Project row must not squeeze worktree branch pill onto same line');
    assert.ok(projRow.querySelector('.agy-sb-row-actions'), 'Project row uses hover-reveal .agy-sb-row-actions');

    // Item 6: Toolbar exposes + 新建项目 next to + 新建分组
    const newGrpBtn = sr.querySelector('button[data-action="new-group"]');
    const newProjBtn = sr.querySelector('button[data-action="new-project"]');
    assert.ok(newGrpBtn && newProjBtn, 'Both 新建分组 and 新建项目 buttons rendered');
    assert.equal(newGrpBtn.parentElement, newProjBtn.parentElement, 'Both buttons live in the same top toolbar');

    newProjBtn.click();
    const dlg = await waitFor(() => sr.querySelector('[data-dialog="new-project"]'));

    // Rejects forbidden system root
    dlg.querySelector('input[data-field="project-name"]').value = 'BadSys';
    dlg.querySelector('input[data-field="project-path"]').value = '/etc';
    dlg.querySelector('button[data-action="confirm-new-project"]').click();
    const errEl = await waitFor(() => {
      const e = dlg.querySelector('.agy-sb-field-error');
      return e && !e.hidden ? e : null;
    });
    assert.ok(errEl.textContent.length > 0, 'Forbidden system root displays inline error');

    // Create new project with createDir=true in a fresh folder
    const createdDir = path.join(tempRepos, 'brand-new-project');
    assert.equal(fs.existsSync(createdDir), false);
    dlg.querySelector('input[data-field="project-name"]').value = 'Brand New App';
    dlg.querySelector('input[data-field="project-path"]').value = createdDir;
    dlg.querySelector('input[data-field="project-create-dir"]').checked = true;
    dlg.querySelector('button[data-action="confirm-new-project"]').click();

    const createdRow = await waitFor(() =>
      Array.from(sr.querySelectorAll('[data-node-type="project"]')).find((el) => el.textContent.includes('Brand New App'))
    );
    assert.ok(createdRow, 'Created project appears in sidebar');
    assert.equal(fs.existsSync(createdDir), true, 'createDir created directory on disk');

    // Persists across reload
    await harness.unloadPlugin('agy-daddy.sidebar');
    await harness.loadAndRunPlugin(PLUGIN_DIR);
    const sr2 = (await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;
    const persistedProj = await waitFor(() =>
      Array.from(sr2.querySelectorAll('[data-node-type="project"]')).find((el) => el.textContent.includes('Brand New App'))
    );
    assert.ok(persistedProj, 'Newly created project persists after reload');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});

test('Sidebar Item 7: worktreeBasePath setting, validation probe & relative/absolute/default creation', async () => {
  const { validateWorktreeBasePath } = require(path.join(PLUGIN_DIR, 'src', 'node'));
  const workspaceOrg = require(path.join(HOST_ROOT, 'src', 'core', 'workspace-org'));
  const schema = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'settings.schema.json'), 'utf8'));
  const wtField = (schema.fields || []).find((f) => f.key === 'worktreeBasePath');
  assert.ok(wtField && wtField.probe?.command === 'sidebar.validate-worktree-path', 'worktreeBasePath schema field & probe registered');

  const tempRepos = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-wtpath-'));
  const customAbsDir = path.join(tempRepos, 'abs-wt-store');
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  let harness = null;

  try {
    // Validate blank, relative, absolute, tilde, forbidden root, and control chars
    assert.deepEqual(
      { isDefault: validateWorktreeBasePath('', workspaceOrg).isDefault, isRelative: validateWorktreeBasePath('', workspaceOrg).isRelative },
      { isDefault: true, isRelative: false }
    );
    assert.deepEqual(
      { ok: validateWorktreeBasePath('.worktrees', workspaceOrg).ok, isRelative: validateWorktreeBasePath('.worktrees', workspaceOrg).isRelative },
      { ok: true, isRelative: true }
    );
    assert.deepEqual(
      { ok: validateWorktreeBasePath('~/my-worktrees', workspaceOrg).ok, isDefault: validateWorktreeBasePath('~/my-worktrees', workspaceOrg).isDefault, isRelative: validateWorktreeBasePath('~/my-worktrees', workspaceOrg).isRelative },
      { ok: true, isDefault: false, isRelative: false }
    );
    assert.deepEqual(
      { ok: validateWorktreeBasePath(customAbsDir, workspaceOrg).ok, isDefault: validateWorktreeBasePath(customAbsDir, workspaceOrg).isDefault, isRelative: validateWorktreeBasePath(customAbsDir, workspaceOrg).isRelative },
      { ok: true, isDefault: false, isRelative: false }
    );
    assert.equal(validateWorktreeBasePath('/etc', workspaceOrg).error, 'FORBIDDEN_SYSTEM_ROOT');
    assert.equal(validateWorktreeBasePath('bad\x01path', workspaceOrg).error, 'INVALID_WORKTREE_BASE_PATH');

    const { mainRepo } = initGitRepoWithWorktree(tempRepos);
    const sessionsObj = {
      'ses-wt-base': {
        summary: 'Base Repo Chat',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastModifiedTime: '2026-11-30T04:00:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(mainRepo).href }]
      }
    };
    const { doc, aside } = seedSidebarDocument([{ cascadeId: 'ses-wt-base', title: 'Base Repo Chat' }]);
    harness = createMockHostHarness({
      document: doc,
      onRpc: (method) => {
        if (method === 'GetAllCascadeTrajectories') return { trajectorySummaries: sessionsObj };
        return { ok: true };
      }
    });
    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const token = harness.bridge.getPluginToken('agy-daddy.sidebar');
    const callBridge = async (subPath, payload) => {
      const resp = await fetch(`http://127.0.0.1:${port}/plugins/agy-daddy.sidebar${subPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-AGY-Plugin-Token': token, Connection: 'close' },
        body: JSON.stringify(payload)
      });
      return resp.json();
    };
    await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'));

    // 1. Relative worktreeBasePath ('.worktrees') resolves relative to repoRoot
    const relRes = await callBridge('/worktree/mutate', {
      root: mainRepo,
      action: 'add',
      branch: 'feat/rel-wt',
      basePath: '.worktrees',
      createBranch: true
    });
    assert.equal(relRes.ok, true, `Relative worktree creation must succeed: ${JSON.stringify(relRes)}`);
    assert.equal(
      relRes.targetPath,
      realPath(path.join(mainRepo, '.worktrees', 'repo-main-feat-rel-wt')),
      'Relative base path resolves under Git repoRoot'
    );

    // 2. Absolute worktreeBasePath creates worktree inside configured absolute dir
    const absRes = await callBridge('/worktree/mutate', {
      root: mainRepo,
      action: 'add',
      branch: 'feat/abs-wt',
      basePath: customAbsDir,
      createBranch: true
    });
    assert.equal(absRes.ok, true, `Absolute worktree creation must succeed: ${JSON.stringify(absRes)}`);
    assert.equal(
      absRes.targetPath,
      realPath(path.join(customAbsDir, 'repo-main-feat-abs-wt')),
      'Absolute base path creates worktree inside custom directory'
    );

    // 3. useDefaultPath=true ignores configured custom basePath and creates at default sibling path
    const defRes = await callBridge('/worktree/mutate', {
      root: mainRepo,
      action: 'add',
      branch: 'feat/def-wt',
      basePath: customAbsDir,
      useDefaultPath: true,
      createBranch: true
    });
    assert.equal(defRes.ok, true, `Default sibling worktree creation must succeed: ${JSON.stringify(defRes)}`);
    assert.equal(
      defRes.targetPath,
      realPath(path.join(path.dirname(mainRepo), 'repo-main-feat-def-wt')),
      'useDefaultPath=true creates at default sibling directory'
    );
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});

test('Sidebar Item 8: DnD fixes preserve DOM during dragstart, use <span> handles, respect midpoint before/after & reorder pinned projects', async () => {
  const tempRepos = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-dnd-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  let harness = null;

  try {
    const dirA = path.join(tempRepos, 'proj-a');
    const dirB = path.join(tempRepos, 'proj-b');
    const dirC = path.join(tempRepos, 'proj-c');
    for (const d of [dirA, dirB, dirC]) fs.mkdirSync(d, { recursive: true });
    const projAReal = realPath(dirA);
    const projBReal = realPath(dirB);
    const projCReal = realPath(dirC);

    const sessionsObj = {
      'ses-a1': { summary: 'A1', status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: '2026-11-30T01:00:00Z', workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(projAReal).href }] },
      'ses-a2': { summary: 'A2', status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: '2026-11-30T02:00:00Z', workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(projAReal).href }] },
      'ses-b1': { summary: 'B1', status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: '2026-11-30T03:00:00Z', workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(projBReal).href }] },
      'ses-c1': { summary: 'C1', status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: '2026-11-30T04:00:00Z', workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(projCReal).href }] }
    };
    const { doc, aside } = seedSidebarDocument([
      { cascadeId: 'ses-a1', title: 'A1' },
      { cascadeId: 'ses-a2', title: 'A2' },
      { cascadeId: 'ses-b1', title: 'B1' },
      { cascadeId: 'ses-c1', title: 'C1' }
    ]);
    harness = createMockHostHarness({
      document: doc,
      onRpc: (method) => {
        if (method === 'GetAllCascadeTrajectories') return { trajectorySummaries: sessionsObj };
        return { ok: true };
      }
    });
    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const sr = (await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;
    await waitFor(() => sr.querySelectorAll('[data-node-type="project"]').length === 3);

    // 1. Verify handles are <span role="button"> rather than <button>
    const handles = sr.querySelectorAll('.agy-sb-handle');
    assert.ok(handles.length >= 3);
    for (const h of handles) {
      assert.equal(h.tagName, 'SPAN', 'Drag handle must not be a native <button> so Chromium HTML5 drag is never canceled');
    }

    // 2. Real DOM dragstart on ungrouped proj-a MUST NOT destroy dragged element or clear dataTransfer
    const rowA = sr.querySelector('[data-node-type="project"][data-project-id]')
      ? Array.from(sr.querySelectorAll('[data-node-type="project"]')).find((el) => el.textContent.includes('proj-a'))
      : null;
    const rowC = Array.from(sr.querySelectorAll('[data-node-type="project"]')).find((el) => el.textContent.includes('proj-c'));
    assert.ok(rowA && rowC);
    const idA = rowA.getAttribute('data-project-id');
    const idC = rowC.getAttribute('data-project-id');

    const dtStore = {};
    const dt = {
      effectAllowed: '',
      dropEffect: '',
      setData(k, v) { dtStore[k] = v; },
      getData(k) { return dtStore[k]; }
    };
    rowA.dispatchEvent({ type: 'dragstart', dataTransfer: dt, stopPropagation() {}, preventDefault() {} });
    assert.ok(rowA.parentElement !== null, 'Dragged row must remain attached in DOM during dragstart (root cause #1 fix)');
    assert.equal(rowA.getAttribute('data-dragging'), 'true');
    assert.equal(dt.effectAllowed, 'move');
    assert.equal(dtStore['text/plain'], `project:${idA}`);
    assert.equal(sr.querySelector('.agy-sb-body').getAttribute('data-dragging-type'), 'project');

    // Drag over & drop below midpoint of rowC -> moves proj-a AFTER proj-c
    rowC.getBoundingClientRect = () => ({ top: 100, bottom: 132, left: 0, right: 200, width: 200, height: 32 });
    rowC.dispatchEvent({ type: 'dragover', clientY: 128, dataTransfer: dt, preventDefault() {}, stopPropagation() {} });
    assert.equal(rowC.getAttribute('data-drop-position'), 'after', 'Hovering lower half highlights drop after');
    rowC.dispatchEvent({ type: 'drop', clientY: 128, dataTransfer: dt, preventDefault() {}, stopPropagation() {} });

    await waitFor(() => {
      const ugSec = sr.querySelector('[data-section="ungrouped-projects"]');
      if (!ugSec) return null;
      const names = Array.from(ugSec.querySelectorAll('[data-node-type="project"]'))
        .map((e) => e.querySelector('.agy-sb-label')?.textContent);
      return names[names.length - 1] === 'proj-a' ? names : null;
    });

    // 3. Reorder sessions inside proj-a (drag ses-a1 after ses-a2)
    const sesRows = Array.from(sr.querySelectorAll('[data-node-type="session"]')).filter((e) => e.getAttribute('data-session-id')?.startsWith('ses-a'));
    const rowS1 = sesRows.find((e) => e.getAttribute('data-session-id') === 'ses-a1');
    const rowS2 = sesRows.find((e) => e.getAttribute('data-session-id') === 'ses-a2');
    rowS2.getBoundingClientRect = () => ({ top: 200, bottom: 230, left: 0, right: 200, width: 200, height: 30 });
    rowS1.dispatchEvent({ type: 'dragstart', dataTransfer: dt, stopPropagation() {} });
    rowS2.dispatchEvent({ type: 'drop', clientY: 225, dataTransfer: dt, preventDefault() {}, stopPropagation() {} });
    await waitFor(() => {
      const pWrapA = sr.querySelector(`.agy-sb-project-wrap[data-project-id="${idA}"]`);
      if (!pWrapA) return false;
      const ids = Array.from(pWrapA.querySelectorAll('[data-node-type="session"]')).map((e) => e.getAttribute('data-session-id'));
      return ids[0] === 'ses-a2' && ids[1] === 'ses-a1';
    });

    // 4. Pin two projects and drag-reorder inside __pinned_projects__
    const pinBtnA = Array.from(sr.querySelectorAll('[data-node-type="project"]')).find((el) => el.getAttribute('data-project-id') === idA).querySelector('button[data-action="toggle-pin-project"]');
    pinBtnA.click();
    await waitFor(() => sr.querySelector('[data-section="pinned-projects"]')?.querySelector(`[data-node-type="project"][data-project-id="${idA}"]`));
    const pinBtnC = Array.from(sr.querySelectorAll('[data-node-type="project"]')).find((el) => el.getAttribute('data-project-id') === idC).querySelector('button[data-action="toggle-pin-project"]');
    pinBtnC.click();
    await waitFor(() => sr.querySelector('[data-section="pinned-projects"]')?.querySelectorAll('[data-node-type="project"]').length === 2);

    const pinnedNodesBefore = Array.from(sr.querySelector('[data-section="pinned-projects"]').querySelectorAll('[data-node-type="project"]'));
    const firstPinned = pinnedNodesBefore[0];
    const secondPinned = pinnedNodesBefore[1];
    const firstPid = firstPinned.getAttribute('data-project-id');
    const secondPid = secondPinned.getAttribute('data-project-id');
    secondPinned.getBoundingClientRect = () => ({ top: 100, bottom: 132, left: 0, right: 200, width: 200, height: 32 });
    firstPinned.dispatchEvent({ type: 'dragstart', dataTransfer: dt, stopPropagation() {} });
    secondPinned.dispatchEvent({ type: 'drop', clientY: 128, dataTransfer: dt, preventDefault() {}, stopPropagation() {} });
    await waitFor(() => {
      const sec = sr.querySelector('[data-section="pinned-projects"]');
      if (!sec) return false;
      const pinnedIds = Array.from(sec.querySelectorAll('[data-node-type="project"]')).map((e) => e.getAttribute('data-project-id'));
      return pinnedIds[0] === secondPid && pinnedIds[1] === firstPid;
    });

    // Reload -> pinned project order & ungrouped order & session order all persisted
    await harness.unloadPlugin('agy-daddy.sidebar');
    await harness.loadAndRunPlugin(PLUGIN_DIR);
    const sr2 = (await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;
    await waitFor(() => sr2.querySelector('[data-section="pinned-projects"]')?.querySelectorAll('[data-node-type="project"]').length === 2);
    const persistedPinnedIds = Array.from(sr2.querySelector('[data-section="pinned-projects"]').querySelectorAll('[data-node-type="project"]')).map((e) => e.getAttribute('data-project-id'));
    assert.deepEqual(persistedPinnedIds, [secondPid, firstPid], 'Reordered pinned projects persist after reload');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});

test('Sidebar Item 9: fixed 已归档 group, archive/unarchive preserving previousGroupId & drag-to-archive', async () => {
  const tempRepos = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-archproj-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  let harness = null;

  try {
    const dirA = realPath((() => { const d = path.join(tempRepos, 'arch-alpha'); fs.mkdirSync(d, { recursive: true }); return d; })());
    const dirB = realPath((() => { const d = path.join(tempRepos, 'arch-beta'); fs.mkdirSync(d, { recursive: true }); return d; })());

    const sessionsObj = {
      'ses-aa': { summary: 'Alpha Chat', status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: '2026-11-30T01:00:00Z', workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(dirA).href }] },
      'ses-bb': { summary: 'Beta Chat', status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: '2026-11-30T02:00:00Z', workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(dirB).href }] }
    };
    const { doc, aside } = seedSidebarDocument([
      { cascadeId: 'ses-aa', title: 'Alpha Chat' },
      { cascadeId: 'ses-bb', title: 'Beta Chat' }
    ]);
    harness = createMockHostHarness({
      document: doc,
      onRpc: (method) => {
        if (method === 'GetAllCascadeTrajectories') return { trajectorySummaries: sessionsObj };
        return { ok: true };
      }
    });
    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const token = harness.bridge.getPluginToken('agy-daddy.sidebar');
    const callBridge = async (subPath, payload) => {
      const resp = await fetch(`http://127.0.0.1:${port}/plugins/agy-daddy.sidebar${subPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-AGY-Plugin-Token': token, Connection: 'close' },
        body: JSON.stringify(payload)
      });
      return resp.json();
    };

    const sr = (await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;
    await waitFor(() => sr.querySelectorAll('[data-node-type="project"]').length === 2);

    // 1. Fixed 已归档 section renders after 未分组项目
    const bodyChildren = sr.querySelector('.agy-sb-body').children;
    const ungroupedIdx = bodyChildren.findIndex((el) => el.getAttribute('data-section') === 'ungrouped-projects');
    const archivedIdx = bodyChildren.findIndex((el) => el.getAttribute('data-section') === 'archived-projects');
    assert.ok(ungroupedIdx >= 0 && archivedIdx > ungroupedIdx, 'Fixed 已归档 group must appear after 未分组项目');
    const archHeader = sr.querySelector('[data-node-type="archived-group"]');
    assert.ok(archHeader && archHeader.textContent.includes('已归档'));

    // 2. Create a group, assign arch-alpha into it, and pin arch-alpha
    const grpRes = await callBridge('/org/group', { action: 'upsert', name: 'Work Group' });
    assert.equal(grpRes.ok, true);
    const gid = grpRes.group.id;
    const rowAlpha = Array.from(sr.querySelectorAll('[data-node-type="project"]')).find((el) => el.textContent.includes('arch-alpha'));
    const alphaId = rowAlpha.getAttribute('data-project-id');
    await callBridge('/org/group', { action: 'assign', projectId: alphaId, groupId: gid });
    await callBridge('/org/pin', { type: 'project', id: alphaId, pinned: true, rootPath: dirA, projectName: 'arch-alpha' });
    sr.querySelector('button[data-action="refresh-worktrees"]').click();
    await waitFor(() => sr.querySelector('[data-section="pinned-projects"]')?.querySelector(`[data-node-type="project"][data-project-id="${alphaId}"]`));

    // 3. Archive arch-alpha via '...' menu -> disappears from pinned & Work Group, appears in 已归档
    sr.querySelector('[data-section="pinned-projects"]')
      .querySelector(`[data-node-type="project"][data-project-id="${alphaId}"]`)
      .querySelector('button[data-action="project-menu"]')
      .click();
    sr.querySelector('button[data-action="archive-project"]').click();
    await waitFor(() => !sr.querySelector('[data-section="pinned-projects"]')?.querySelector(`[data-node-type="project"][data-project-id="${alphaId}"]`));
    assert.equal(sr.querySelector(`.agy-sb-group-wrap[data-group-id="${gid}"]`)?.querySelector(`[data-node-type="project"][data-project-id="${alphaId}"]`) || null, null);

    sr.querySelector('[data-action="toggle-archived-projects"]').click();
    const archRowAlpha = await waitFor(() => sr.querySelector('[data-section="archived-projects"]')?.querySelector(`[data-node-type="project"][data-project-id="${alphaId}"]`));
    assert.ok(archRowAlpha, 'Archived project appears inside fixed 已归档 group');

    // Reload -> archived state persists
    await harness.unloadPlugin('agy-daddy.sidebar');
    await harness.loadAndRunPlugin(PLUGIN_DIR);
    const sr2 = (await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;
    await waitFor(() => sr2.querySelector('[data-action="toggle-archived-projects"]'));
    sr2.querySelector('[data-action="toggle-archived-projects"]').click();
    await waitFor(() => sr2.querySelector('[data-section="archived-projects"]')?.querySelector(`[data-node-type="project"][data-project-id="${alphaId}"]`));

    // 4. Restore arch-alpha -> returns to Work Group (previousGroupId)
    sr2.querySelector('[data-section="archived-projects"]')
      .querySelector(`[data-node-type="project"][data-project-id="${alphaId}"]`)
      .querySelector('button[data-action="project-menu"]')
      .click();
    sr2.querySelector('button[data-action="unarchive-project"]').click();
    await waitFor(() => sr2.querySelector(`.agy-sb-group-wrap[data-group-id="${gid}"]`)?.querySelector(`[data-node-type="project"][data-project-id="${alphaId}"]`));
    assert.equal(sr2.querySelector('[data-section="archived-projects"]')?.querySelector(`[data-node-type="project"][data-project-id="${alphaId}"]`) || null, null);

    // 5. Drag active project onto 已归档 header to archive, then delete Work Group -> unarchiving falls back to 未分组项目
    const dt = { effectAllowed: '', dropEffect: '', setData() {}, getData() { return ''; } };
    const groupedAlpha = sr2.querySelector(`.agy-sb-group-wrap[data-group-id="${gid}"]`)?.querySelector(`[data-node-type="project"][data-project-id="${alphaId}"]`);
    groupedAlpha.dispatchEvent({ type: 'dragstart', dataTransfer: dt, stopPropagation() {} });
    sr2.querySelector('[data-node-type="archived-group"]').dispatchEvent({ type: 'drop', dataTransfer: dt, preventDefault() {}, stopPropagation() {} });
    await waitFor(() => sr2.querySelector('[data-section="archived-projects"]')?.querySelector(`[data-node-type="project"][data-project-id="${alphaId}"]`));

    const token2 = harness.bridge.getPluginToken('agy-daddy.sidebar');
    await fetch(`http://127.0.0.1:${port}/plugins/agy-daddy.sidebar/org/group`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-AGY-Plugin-Token': token2, Connection: 'close' },
      body: JSON.stringify({ action: 'delete', groupId: gid, force: true })
    });
    sr2.querySelector('[data-section="archived-projects"]')
      .querySelector(`[data-node-type="project"][data-project-id="${alphaId}"]`)
      .querySelector('button[data-action="project-menu"]')
      .click();
    sr2.querySelector('button[data-action="unarchive-project"]').click();
    await waitFor(() => sr2.querySelector('[data-section="ungrouped-projects"]')?.querySelector(`[data-node-type="project"][data-project-id="${alphaId}"]`));
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});

test('Flat project session DnD boundary (same-project reorder succeeds, cross-project & cross-worktree blocked with i18n toast) + full i18n key parity', async () => {
  const schema = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'settings.schema.json'), 'utf8'));
  const viewField = (schema.fields || []).find((f) => f.key === 'viewMode');
  assert.equal(viewField?.control, 'switch', 'viewMode schema must declare control=switch');

  // Verify ALL t('...') keys in renderer.js exist in both zh-CN.json and en.json with 1:1 parity
  const rendererSrc = fs.readFileSync(path.join(PLUGIN_DIR, 'src', 'renderer.js'), 'utf8');
  const zhDict = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'locales', 'zh-CN.json'), 'utf8'));
  const enDict = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'locales', 'en.json'), 'utf8'));
  assert.deepEqual(Object.keys(zhDict).sort(), Object.keys(enDict).sort(), 'Locale dictionaries must have exact 1:1 keys');
  for (const m of rendererSrc.matchAll(/\bt\(\s*['"]([^'"]+)['"]/g)) {
    assert.ok(m[1] in zhDict, `Missing zh-CN key: ${m[1]}`);
    assert.ok(m[1] in enDict, `Missing en key: ${m[1]}`);
  }

  const tempRepos = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-flatdnd-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  let harness = null;

  try {
    // 1. Flat single-worktree Git project (proj-flat, no worktree subgroup rendered) + multi-worktree repo (proj-multi)
    const { mainRepo: flatRepo } = (() => {
      const p = path.join(tempRepos, 'proj-flat');
      fs.mkdirSync(p, { recursive: true });
      execFileSync('git', ['init', '-b', 'main'], { cwd: p, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: p, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: p, stdio: 'ignore' });
      fs.writeFileSync(path.join(p, 'README.md'), '# flat\n', 'utf8');
      execFileSync('git', ['add', 'README.md'], { cwd: p, stdio: 'ignore' });
      execFileSync('git', ['commit', '-m', 'init'], { cwd: p, stdio: 'ignore' });
      return { mainRepo: realPath(p) };
    })();
    const multiContainer = path.join(tempRepos, 'multi');
    fs.mkdirSync(multiContainer, { recursive: true });
    const { mainRepo: multiMain, linkedWt: multiFeat } = initGitRepoWithWorktree(multiContainer);

    const sessionsObj = {
      'ses-flat-1': {
        summary: 'Flat Session 1',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastModifiedTime: '2026-11-30T01:00:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(flatRepo).href }]
      },
      'ses-flat-2': {
        summary: 'Flat Session 2',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastModifiedTime: '2026-11-30T02:00:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(flatRepo).href }]
      },
      'ses-multi-1': {
        summary: 'Multi Main Session',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastModifiedTime: '2026-11-30T03:00:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(multiMain).href }]
      },
      'ses-multi-2': {
        summary: 'Multi Feat Session',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastModifiedTime: '2026-11-30T04:00:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(multiFeat).href }]
      }
    };

    const { doc, aside } = seedSidebarDocument([
      { cascadeId: 'ses-flat-1', title: 'Flat Session 1' },
      { cascadeId: 'ses-flat-2', title: 'Flat Session 2' },
      { cascadeId: 'ses-multi-1', title: 'Multi Main Session' },
      { cascadeId: 'ses-multi-2', title: 'Multi Feat Session' }
    ]);
    harness = createMockHostHarness({
      document: doc,
      onRpc: (method) => {
        if (method === 'GetAllCascadeTrajectories') return { trajectorySummaries: sessionsObj };
        return { ok: true };
      }
    });
    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const sr = (await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;
    await waitFor(() => sr.querySelectorAll('[data-node-type="session"]').length === 4);

    // Confirm proj-flat renders flat (0 worktree subgroups) while repo-main shows 2 worktree subgroups
    const flatWrap = Array.from(sr.querySelectorAll('.agy-sb-project-wrap')).find((el) => el.textContent.includes('proj-flat'));
    const multiWrap = Array.from(sr.querySelectorAll('.agy-sb-project-wrap')).find((el) => el.textContent.includes('repo-main'));
    assert.ok(flatWrap && multiWrap);
    assert.equal(flatWrap.getAttribute('data-multi-worktree'), 'false', 'Single-worktree Git repo hides worktree subgroup row');
    assert.equal(flatWrap.querySelectorAll('[data-node-type="worktree"]').length, 0);
    assert.equal(multiWrap.getAttribute('data-multi-worktree'), 'true');

    const dt = { effectAllowed: '', dropEffect: '', setData() {}, getData() { return ''; } };

    // A. Same-project reorder inside flat Git project (previously blocked by worktreeId mismatch) must SUCCEED!
    const sFlat1 = sr.querySelector('[data-node-type="session"][data-session-id="ses-flat-1"]');
    const sFlat2 = sr.querySelector('[data-node-type="session"][data-session-id="ses-flat-2"]');
    sFlat2.getBoundingClientRect = () => ({ top: 100, bottom: 130, left: 0, right: 200, width: 200, height: 30 });
    sFlat1.dispatchEvent({ type: 'dragstart', dataTransfer: dt, stopPropagation() {} });
    sFlat2.dispatchEvent({ type: 'drop', clientY: 125, dataTransfer: dt, preventDefault() {}, stopPropagation() {} });

    await waitFor(() => {
      const ids = Array.from(flatWrap.querySelectorAll('[data-node-type="session"]')).map((e) => e.getAttribute('data-session-id'));
      return ids[0] === 'ses-flat-2' && ids[1] === 'ses-flat-1';
    });

    // B. Cross-project: drag flat session onto multi-worktree project's row -> dragover marks 'forbidden', drop shows error.crossContainer toast
    const sFlat1After = sr.querySelector('[data-node-type="session"][data-session-id="ses-flat-1"]');
    const multiProjRow = multiWrap.querySelector('[data-node-type="project"]');
    sFlat1After.dispatchEvent({ type: 'dragstart', dataTransfer: dt, stopPropagation() {} });
    multiProjRow.dispatchEvent({ type: 'dragover', dataTransfer: dt, preventDefault() {}, stopPropagation() {} });
    assert.equal(multiProjRow.getAttribute('data-drop-position'), 'forbidden', 'Dragging session over another project must show forbidden drop state');
    assert.equal(dt.dropEffect, 'none');
    multiProjRow.dispatchEvent({ type: 'drop', dataTransfer: dt, preventDefault() {}, stopPropagation() {} });

    const crossProjToast = await waitFor(() => sr.querySelector('[data-banner="toast"][data-tone="error"]'));
    assert.equal(crossProjToast.textContent.includes(zhDict['error.crossContainer']), true, 'Must display crossContainer prohibition toast');

    // Dismiss toast before C so C verifies its own newly triggered toast
    const dismissBtn = crossProjToast.querySelector('button[aria-label="关闭"]');
    if (dismissBtn) dismissBtn.click();
    await waitFor(() => !sr.querySelector('[data-banner="toast"]'));

    // C. Cross-worktree: drag session over another worktree row -> marks 'forbidden' & blocks with toast
    const wtRows = Array.from(multiWrap.querySelectorAll('[data-node-type="worktree"]'));
    const wtFeatRow = wtRows.find((r) => r.getAttribute('data-worktree-branch') === 'feat/alpha');
    const sMultiMain = sr.querySelector('[data-node-type="session"][data-session-id="ses-multi-1"]');
    sMultiMain.dispatchEvent({ type: 'dragstart', dataTransfer: dt, stopPropagation() {} });
    wtFeatRow.dispatchEvent({ type: 'dragover', dataTransfer: dt, preventDefault() {}, stopPropagation() {} });
    assert.equal(wtFeatRow.getAttribute('data-drop-position'), 'forbidden', 'Dragging session over another worktree row must show forbidden state');
    wtFeatRow.dispatchEvent({ type: 'drop', dataTransfer: dt, preventDefault() {}, stopPropagation() {} });
    await waitFor(() => sr.querySelector('[data-banner="toast"][data-tone="error"]')?.textContent?.includes(zhDict['error.crossContainer']));

    // D. Validate-worktree-path probe respects English and Chinese locales cleanly (zero hardcoded text)
    const probeZh = await harness.bus.callCommand?.('sidebar.validate-worktree-path', [{ value: '.worktrees', locale: 'zh-CN' }])
      .catch(() => null);
    if (probeZh) {
      assert.equal(probeZh.message.includes('相对路径校验通过'), true);
      const probeEn = await harness.bus.callCommand('sidebar.validate-worktree-path', [{ value: '.worktrees', locale: 'en' }]);
      assert.equal(probeEn.message.includes('Relative path valid'), true);
      const probeErrEn = await harness.bus.callCommand('sidebar.validate-worktree-path', [{ value: '/etc', locale: 'en' }]);
      assert.equal(probeErrEn.title, enDict['probe.worktreePathInvalidTitle']);
      assert.equal(probeErrEn.message, enDict['probe.worktreePathForbiddenRoot']);
    }
    await new Promise((r) => setTimeout(r, 30));
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});

test('native header spacer preservation: keeps app-region drag spacer visible in enhanced mode & cleans up on native/dispose', async () => {
  const { doc, aside, nativeList } = seedSidebarDocument([
    { cascadeId: 'spacer-chat-1', title: 'Spacer Chat' }
  ]);
  const dragSpacer = createMockElement('div', doc);
  dragSpacer.className = 'shrink-0 flex items-center pr-2';
  dragSpacer.setAttribute('style', 'height: 40px; padding-top: 0px; app-region: drag;');
  dragSpacer.appendChild(createMockElement('div', doc));
  aside.insertBefore(dragSpacer, nativeList);

  const harness = createMockHostHarness({
    document: doc,
    onRpc: () => ({ trajectorySummaries: {} })
  });
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    await waitFor(() => aside.getAttribute('data-agy-sidebar-mode') === 'enhanced');
    assert.equal(dragSpacer.getAttribute('data-agy-keep-native-header'), '1');
    assert.equal(nativeList.getAttribute('data-agy-keep-native-header'), null);

    await harness.executeCommand('sidebar.toggle-view', ['native']);
    await waitFor(() => aside.getAttribute('data-agy-sidebar-mode') === null);
    assert.equal(dragSpacer.getAttribute('data-agy-keep-native-header'), null);

    await harness.executeCommand('sidebar.toggle-view', ['enhanced']);
    await waitFor(() => aside.getAttribute('data-agy-sidebar-mode') === 'enhanced');
    assert.equal(dragSpacer.getAttribute('data-agy-keep-native-header'), '1');

    await harness.unloadPlugin('agy-daddy.sidebar');
    assert.equal(dragSpacer.getAttribute('data-agy-keep-native-header'), null);
    harness.assertCleanDispose('agy-daddy.sidebar');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    await harness.cleanup();
  }
});

test('session switching: clicks inner <a href> when native row exists & falls back to SPA navigatePath for virtualized rows without false cross-workspace error', async () => {
  const tempRepos = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-switch-'));
  const projDir = realPath(fs.mkdtempSync(path.join(tempRepos, 'proj-')));
  const { doc, aside, nativeList } = seedSidebarDocument([]);

  // Seed one native row whose click handler is ONLY on the inner <a>, not on the outer <div>
  const nativeRow = createMockElement('div', doc);
  nativeRow.setAttribute('data-testid', 'conversation-row-sidebar');
  nativeRow.setAttribute('data-cascade-id', 'ses-in-dom');
  const innerLink = createMockElement('a', doc);
  innerLink.setAttribute('href', '/c/ses-in-dom');
  let innerLinkClicks = 0;
  let outerDivClicks = 0;
  nativeRow.addEventListener('click', () => { outerDivClicks += 1; });
  innerLink.addEventListener('click', () => { innerLinkClicks += 1; });
  nativeRow.appendChild(innerLink);
  nativeList.appendChild(nativeRow);

  const harness = createMockHostHarness({
    document: doc,
    onRpc: (method) => {
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            'ses-in-dom': {
              summary: 'Mounted Chat',
              status: 'CASCADE_RUN_STATUS_IDLE',
              lastModifiedTime: '2026-11-30T10:00:00Z',
              workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(projDir).href }]
            },
            'ses-virtualized': {
              summary: 'Virtualized Chat',
              status: 'CASCADE_RUN_STATUS_IDLE',
              lastModifiedTime: '2026-11-30T09:50:00Z',
              workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(projDir).href }]
            }
          }
        };
      }
      return { ok: true };
    }
  });
  const pushedPaths = [];
  harness.mockMainWin.history = {
    pushState(_state, _title, nextUrl) {
      pushedPaths.push(String(nextUrl || ''));
    }
  };

  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const enhancedRoot = await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'));
    const sr = enhancedRoot.shadowRoot;
    await waitFor(() => sr.querySelector('[data-node-type="session"][data-session-id="ses-in-dom"]'));
    await waitFor(() => sr.querySelector('[data-node-type="session"][data-session-id="ses-virtualized"]'));

    let sidebarSvc = null;
    await harness.rendererHost.mountPlugin('test.sidebar.switcher', {
      mount(ctx) {
        sidebarSvc = {
          clickSession: (id) => ctx.services.call('sidebar', 'clickSession', [id])
        };
      }
    });

    // 1. Mounted row: clicks inner <a>, does NOT show cross-workspace banner
    const mountedRes = await sidebarSvc.clickSession('ses-in-dom');
    assert.equal(mountedRes.ok, true);
    assert.equal(mountedRes.mode, 'native-click');
    assert.equal(innerLinkClicks, 1);
    assert.equal(sr.querySelector('[data-banner="cross-workspace"]'), null);
    assert.equal(pushedPaths.length, 0);

    // 2. Virtualized / unmounted row with unset hostWindowWorkspace: navigates via SPA pushState without false "未知窗口" banner
    const virtRes = await sidebarSvc.clickSession('ses-virtualized');
    assert.equal(virtRes.ok, true);
    assert.equal(virtRes.mode, 'spa-navigate');
    assert.equal(virtRes.crossWorkspace, false);
    assert.deepEqual(pushedPaths, ['/c/ses-virtualized']);
    assert.equal(sr.querySelector('[data-banner="cross-workspace"]'), null);

    await harness.rendererHost.disposePlugin('test.sidebar.switcher');
    await harness.unloadPlugin('agy-daddy.sidebar');
    harness.assertCleanDispose('agy-daddy.sidebar');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});

test('model resolution helpers: canonicalizes defaultAgentModelId slug, override fallback, GetCascadeModelConfigData, label matching & internal filtering', () => {
  const { extractModelCatalog, resolveModelFromCatalog } = require(path.join(PLUGIN_DIR, 'src', 'node.js'));

  // 1. Slug defaultAgentModelId -> canonical MODEL_PLACEHOLDER_* enum + internal models filtered
  const catalog1 = extractModelCatalog(
    {
      userStatus: {
        cascadeModelConfigData: {
          defaultOverrideModelConfig: { modelOrAlias: { model: 'MODEL_PLACEHOLDER_M533' } },
          clientModelConfigs: [
            { label: 'Gemini 4 Neon (High)', modelOrAlias: { model: 'MODEL_PLACEHOLDER_M532' }, modelId: 'gemini-4-neon-high' },
            { label: 'Gemini 4 Neon (Medium)', modelOrAlias: { model: 'MODEL_PLACEHOLDER_M533' }, modelId: 'gemini-4-neon-medium', recommended: true },
            { label: 'Disabled Model', modelOrAlias: { model: 'MODEL_PLACEHOLDER_M999' }, modelId: 'disabled-model', disabled: true }
          ]
        }
      }
    },
    {
      response: {
        defaultAgentModelId: 'gemini-4-neon-high',
        models: {
          'gemini-4-neon-high': { model: 'MODEL_PLACEHOLDER_M532', displayName: 'Gemini 4 Neon (High)' },
          'gemini-4-neon-medium': { model: 'MODEL_PLACEHOLDER_M533', displayName: 'Gemini 4 Neon (Medium)' },
          tab_flash_lite_preview: { model: 'MODEL_PLACEHOLDER_M19' },
          'gemini-4-hydrogen-sonar': { model: 'MODEL_PLACEHOLDER_M578', displayName: 'Sonar' },
          'gemini-3.8-flash-tiered': { model: 'MODEL_PLACEHOLDER_M322', displayName: 'Tiered' },
          'gemini-flash-worker-agy': { model: 'MODEL_PLACEHOLDER_M669', displayName: 'Worker' }
        }
      }
    },
    null
  );

  const ids1 = catalog1.entries.map((e) => e.model);
  assert.equal(ids1.includes('MODEL_PLACEHOLDER_M19'), false);
  assert.equal(ids1.includes('MODEL_PLACEHOLDER_M578'), false);
  assert.equal(ids1.includes('MODEL_PLACEHOLDER_M322'), false);
  assert.equal(ids1.includes('MODEL_PLACEHOLDER_M669'), false);
  assert.equal(resolveModelFromCatalog(catalog1), 'MODEL_PLACEHOLDER_M532');

  // Separator variations in modelLabel match canonical enum; unmatched garbage falls back to default
  assert.equal(resolveModelFromCatalog(catalog1, { modelLabel: 'Gemini 4 Neon · Medium' }), 'MODEL_PLACEHOLDER_M533');
  assert.equal(resolveModelFromCatalog(catalog1, { modelLabel: 'Gemini 4 Neon (High)' }), 'MODEL_PLACEHOLDER_M532');
  assert.equal(resolveModelFromCatalog(catalog1, { modelLabel: 'Unknown Garbage Text' }), 'MODEL_PLACEHOLDER_M532');

  // 2. defaultOverrideModelConfig used when defaultAgentModelId is absent
  const catalog2 = extractModelCatalog(
    {
      userStatus: {
        cascadeModelConfigData: {
          defaultOverrideModelConfig: { modelOrAlias: { model: 'MODEL_PLACEHOLDER_M533' } },
          clientModelConfigs: [
            { label: 'Gemini 4 Neon (Medium)', modelOrAlias: { model: 'MODEL_PLACEHOLDER_M533' }, modelId: 'gemini-4-neon-medium' }
          ]
        }
      }
    },
    { response: { models: {} } },
    null
  );
  assert.equal(resolveModelFromCatalog(catalog2), 'MODEL_PLACEHOLDER_M533');

  // 3. GetCascadeModelConfigData fallback + disabled model skipped during fallback selection
  const catalog3 = extractModelCatalog(
    null,
    null,
    {
      clientModelConfigs: [
        { label: 'Disabled First', modelOrAlias: { model: 'MODEL_PLACEHOLDER_M900' }, disabled: true, recommended: true },
        { label: 'Enabled Second', modelOrAlias: { model: 'MODEL_PLACEHOLDER_M537' }, modelId: 'gemini-pro-orchestrator-neon' }
      ]
    }
  );
  assert.equal(resolveModelFromCatalog(catalog3), 'MODEL_PLACEHOLDER_M537');
});

test('draft session commit resolves and passes cascadeConfig.plannerConfig.requestedModel on SendUserCascadeMessage', async () => {
  const tempRepos = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-model-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  let harness = null;

  try {
    const { mainRepo, linkedWt } = initGitRepoWithWorktree(tempRepos);
    const sessionsObj = {
      'ses-existing': {
        summary: 'Existing Chat',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastModifiedTime: '2026-11-30T04:00:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(mainRepo).href }]
      }
    };

    const { doc, aside } = seedSidebarDocument([
      { cascadeId: 'ses-existing', title: 'Existing Chat' }
    ]);

    const startCascadeCalls = [];
    const sendMessageCalls = [];
    harness = createMockHostHarness({
      document: doc,
      onRpc: (method, body) => {
        if (method === 'GetAllCascadeTrajectories') return { trajectorySummaries: sessionsObj };
        if (method === 'GetUserStatus') {
          return {
            userStatus: {
              cascadeModelConfigData: {
                defaultOverrideModelConfig: { modelOrAlias: { model: 'MODEL_PLACEHOLDER_M533' } },
                clientModelConfigs: [
                  { label: 'Gemini 4 Neon (High)', modelOrAlias: { model: 'MODEL_PLACEHOLDER_M532' }, modelId: 'gemini-4-neon-high' },
                  { label: 'Gemini 4 Neon (Medium)', modelOrAlias: { model: 'MODEL_PLACEHOLDER_M533' }, modelId: 'gemini-4-neon-medium' }
                ]
              }
            }
          };
        }
        if (method === 'GetAvailableModels') {
          return {
            response: {
              defaultAgentModelId: 'gemini-4-neon-medium',
              models: {
                'gemini-4-neon-high': { model: 'MODEL_PLACEHOLDER_M532', displayName: 'Gemini 4 Neon (High)' },
                'gemini-4-neon-medium': { model: 'MODEL_PLACEHOLDER_M533', displayName: 'Gemini 4 Neon (Medium)' }
              }
            }
          };
        }
        if (method === 'StartCascade') {
          startCascadeCalls.push(body);
          return { cascadeId: `ses-model-${startCascadeCalls.length}` };
        }
        if (method === 'SendUserCascadeMessage') {
          sendMessageCalls.push(body);
          sessionsObj[body.cascadeId] = {
            summary: body.items?.[0]?.text || 'New Chat',
            status: 'CASCADE_RUN_STATUS_IDLE',
            lastModifiedTime: new Date().toISOString(),
            workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(linkedWt).href }]
          };
          return { ok: true };
        }
        return { ok: true };
      }
    });
    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const enhancedRoot = await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'));
    const sr = enhancedRoot.shadowRoot;
    const wtRows = await waitFor(() => {
      const list = sr.querySelectorAll('[data-node-type="worktree"]');
      return list.length === 2 ? list : null;
    });
    const linkedWtRow = Array.from(wtRows).find((r) => r.getAttribute('data-worktree-branch') === 'feat/alpha');
    assert.ok(linkedWtRow);

    const editorEl = doc.querySelector('[data-lexical-editor="true"]');
    const sendBtnEl = doc.querySelector('[data-testid="input-send-button"]');

    // 1. Without explicit composer model selector button, uses canonical default model (MODEL_PLACEHOLDER_M533)
    linkedWtRow.querySelector('button[data-action="new-worktree-session"]').click();
    await waitFor(() => sr.querySelector('[data-draft="true"]'));
    editorEl.textContent = 'Default model message';
    sendBtnEl.click();

    await waitFor(() => sendMessageCalls.length === 1);
    assert.equal(sendMessageCalls[0].cascadeConfig?.plannerConfig?.requestedModel?.model, 'MODEL_PLACEHOLDER_M533');
    await waitFor(() => sr.querySelector('[data-draft="true"]') === null);

    // 2. With composer model selector button, resolves selected model label -> MODEL_PLACEHOLDER_M532
    const composerRoot = doc.querySelector('.surface-composer');
    const modelBtn = createMockElement('button', doc);
    modelBtn.setAttribute('data-testid', 'composer-model-selector');
    modelBtn.textContent = 'Gemini 4 Neon (High)';
    composerRoot.appendChild(modelBtn);

    linkedWtRow.querySelector('button[data-action="new-worktree-session"]').click();
    await waitFor(() => sr.querySelector('[data-draft="true"]'));
    editorEl.textContent = 'Selected model message';
    sendBtnEl.click();

    await waitFor(() => sendMessageCalls.length === 2);
    assert.equal(sendMessageCalls[1].cascadeConfig?.plannerConfig?.requestedModel?.model, 'MODEL_PLACEHOLDER_M532');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});
