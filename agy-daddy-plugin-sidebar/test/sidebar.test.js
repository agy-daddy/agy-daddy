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

function getMenuRoot(doc) {
  return doc?.getElementById?.('agy-sidebar-menu-root')?.shadowRoot
    || doc?.querySelector?.('#agy-sidebar-menu-root')?.shadowRoot
    || null;
}

function getOpenMenu(doc) {
  return getMenuRoot(doc)?.querySelector?.('.agy-sb-menu[data-flyout="true"]') || null;
}

function clickRefreshWorktrees(sr) {
  const popover = sr.querySelector('[data-popover="customize-sidebar"]');
  const wasClosed = !popover || popover.hidden;
  if (wasClosed) {
    sr.querySelector('button[data-action="customize-sidebar"]')?.click();
  }
  const btn = sr.querySelector('[data-popover="customize-sidebar"] button[data-action="refresh-worktrees"]');
  assert.ok(btn, 'Refresh worktrees button must exist inside customize-sidebar popover');
  btn.click();
  if (wasClosed) {
    sr.querySelector('button[data-action="customize-sidebar"]')?.click();
  }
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
    const g1Menu = await waitFor(() => getOpenMenu(doc));
    const delBtn = Array.from(g1Menu.querySelectorAll('button.agy-sb-menu-item')).find((b) => b.textContent === '删除');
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
    const g2Menu = await waitFor(() => getOpenMenu(doc));
    const g2DelBtn = Array.from(g2Menu.querySelectorAll('button.agy-sb-menu-item')).find((b) => b.textContent === '删除');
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
    clickRefreshWorktrees(sr2);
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
  assert.equal((SHADOW_CSS.match(/padding-top:\s*var\(--agy-sb-top-inset/g) || []).length, 1, 'Only .agy-sb-shell should apply --agy-sb-top-inset');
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
    const newProjectBtn = sr.querySelector('button[data-action="new-project"]');
    const customizeBtn = sr.querySelector('button[data-action="customize-sidebar"]');
    const searchInput = sr.querySelector('input.agy-sb-search');
    assert.equal(headerTitle.textContent, zh['header.title']);
    assert.equal(newGroupBtn.getAttribute('title'), null);
    assert.equal(newGroupBtn.getAttribute('aria-label'), zh['action.newGroup']);
    assert.equal(newGroupBtn.querySelector('.agy-sb-tooltip')?.textContent, zh['action.newGroup']);
    assert.equal(newProjectBtn.getAttribute('aria-label'), zh['action.newProject']);
    assert.equal(customizeBtn.getAttribute('aria-label'), zh['customize.title']);
    assert.equal(searchInput.placeholder, zh['search.placeholder']);

    // Switch host locale to English dynamically
    await harness.rendererHost.mountPlugin('test.locale.emitter.en', {
      mount(ctx) {
        ctx.state.set('state:host.locale@1', { lang: 'en', bcp47: 'en', locale: 'en' });
      }
    });
    await waitFor(() => headerTitle.textContent === en['header.title']);
    assert.equal(newGroupBtn.getAttribute('aria-label'), en['action.newGroup']);
    assert.equal(newGroupBtn.querySelector('.agy-sb-tooltip')?.textContent, en['action.newGroup']);
    assert.equal(newProjectBtn.getAttribute('aria-label'), en['action.newProject']);
    assert.equal(customizeBtn.getAttribute('aria-label'), en['customize.title']);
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
    assert.equal(newGroupBtn.getAttribute('aria-label'), zh['action.newGroup']);
    assert.equal(newGroupBtn.querySelector('.agy-sb-tooltip')?.textContent, zh['action.newGroup']);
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
    assert.ok(getOpenMenu(doc)?.querySelector('button[data-action="open-worktree-window"]'));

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
    clickRefreshWorktrees(sr);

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
    assert.equal(sidebarSettingsBtn.className, 'agy-sb-host-settings-btn', 'Sidebar settings button must use host topbar settings entry style');
    assert.match(sidebarSettingsBtn.innerHTML, /viewBox="0 0 24 24"/, 'Sidebar settings button must use host topbar gear SVG');
    assert.match(SHADOW_CSS, /\.agy-sb-host-settings-btn\s*\{[\s\S]*width:\s*24px;[\s\S]*height:\s*24px;[\s\S]*border-radius:\s*7px;/);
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
  assert.match(SHADOW_CSS, /\.agy-sb-running-ring\s*\{/);
  assert.match(SHADOW_CSS, /@keyframes agy-sb-running-orbit\s*\{/);
  assert.match(SHADOW_CSS, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.equal(/\.agy-sb-dot\b/.test(SHADOW_CSS), false, 'Legacy .agy-sb-dot must be replaced by .agy-sb-running-ring');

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
    const runningRow = await waitFor(() => sr.querySelector('[data-node-type="session"][data-session-id="ses-unread-1"] .agy-sb-running-ring')?.parentElement);
    assert.equal(runningRow.getAttribute('data-running'), 'true');
    assert.equal(runningRow.getAttribute('aria-busy'), 'true');
    assert.equal(runningRow.querySelector('.agy-sb-running-ring')?.getAttribute('aria-hidden'), 'true');
    assert.equal(runningRow.querySelector('.agy-sb-dot'), null);
    assert.equal(sr.querySelector('[data-unread="true"]'), null, 'Running session must not show unread dot yet');

    // Transition running -> idle with a recent completion timestamp
    currentStatus = 'CASCADE_RUN_STATUS_IDLE';
    currentSteps = 5;
    currentCompleted = new Date(Date.now() - 2 * 60 * 1000).toISOString();
    clickRefreshWorktrees(sr);

    const unreadDot = await waitFor(() => sr.querySelector('[data-session-id="ses-unread-1"] [data-unread="true"].agy-sb-unread-dot'));
    const idleRow = sr.querySelector('[data-node-type="session"][data-session-id="ses-unread-1"]');
    assert.equal(idleRow.getAttribute('data-running'), 'false');
    assert.equal(idleRow.getAttribute('aria-busy'), null);
    assert.equal(idleRow.querySelector('.agy-sb-running-ring'), null);
    assert.ok(unreadDot, 'Completed session with new reply must show blue unread dot');
    const timeEl = sr.querySelector('[data-session-id="ses-unread-1"] [data-role="session-time"]');
    assert.ok(timeEl && timeEl.textContent.trim().length > 0, 'Session row must render last completion relative time');

    // Clicking the unread session row clears the blue dot and persists read state across refresh
    const sesRow = sr.querySelector('[data-node-type="session"][data-session-id="ses-unread-1"]');
    sesRow.click();
    await waitFor(() => sr.querySelector('[data-session-id="ses-unread-1"] [data-unread="true"]') === null);
    await new Promise((r) => setTimeout(r, 40));
    clickRefreshWorktrees(sr);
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

    clickRefreshWorktrees(sr);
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

    // While an older session starts running and streams outputs (updating lastModifiedTime and even RPC lastCompletedTime),
    // autoSortByLatestReply must NOT reorder sessions/projects/groups until the reply actually completes.
    sessionsObj['ses-old-1'] = {
      ...sessionsObj['ses-old-1'],
      status: 'CASCADE_RUN_STATUS_RUNNING',
      stepCount: 5,
      lastModifiedTime: '2026-11-30T05:00:00Z',
      lastCompletedTime: '2026-11-30T05:00:00Z'
    };
    sessionsObj['ses-new-1'] = {
      ...sessionsObj['ses-new-1'],
      status: 'CASCADE_RUN_STATUS_RUNNING',
      stepCount: 6,
      lastModifiedTime: '2026-11-30T05:05:00Z',
      lastCompletedTime: '2026-11-30T05:05:00Z'
    };
    clickRefreshWorktrees(sr);
    await waitFor(() => sr.querySelector('[data-node-type="session"][data-session-id="ses-old-1"]')?.getAttribute('data-running') === 'true');
    assert.deepEqual(
      Array.from(sr.querySelectorAll('[data-node-type="group"]')).map((el) => el.getAttribute('data-group-id')),
      [gNew.id, gOld.id],
      'Streaming output while running must not promote older group above latest completed group'
    );
    assert.deepEqual(
      Array.from(sr.querySelectorAll(`[data-node-type="session"][data-container-id="${projNew.id}"]`)).map((el) => el.getAttribute('data-session-id')),
      ['ses-new-2', 'ses-new-1'],
      'Streaming output while running must not reorder running session above latest completed session'
    );

    // Once ses-old-1 finishes (RUNNING -> IDLE), it and its group promote to the top immediately
    sessionsObj['ses-old-1'] = {
      ...sessionsObj['ses-old-1'],
      status: 'CASCADE_RUN_STATUS_IDLE',
      stepCount: 7,
      lastModifiedTime: '2026-11-30T05:10:00Z',
      lastCompletedTime: '2026-11-30T05:10:00Z'
    };
    clickRefreshWorktrees(sr);
    await waitFor(() => {
      const ids = Array.from(sr.querySelectorAll('[data-node-type="group"]')).map((el) => el.getAttribute('data-group-id'));
      return ids[0] === gOld.id;
    });
    assert.deepEqual(
      Array.from(sr.querySelectorAll('[data-node-type="group"]')).map((el) => el.getAttribute('data-group-id')),
      [gOld.id, gNew.id],
      'Completed session must promote its group to top once reply finishes'
    );
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});

test('getLatestReplyMs: prioritizes completion timestamp and ignores live lastModifiedTime while running', () => {
  const { getLatestReplyMs } = require(path.join(PLUGIN_DIR, 'src', 'renderer.js'));

  // Completed session keeps lastCompletedTime even when lastModifiedTime is newer
  assert.equal(
    getLatestReplyMs({
      status: 'CASCADE_RUN_STATUS_IDLE',
      isRunning: false,
      lastCompletedTime: '2026-11-30T01:00:00Z',
      lastModifiedTime: '2026-11-30T05:00:00Z',
      createdTime: '2026-11-29T00:00:00Z'
    }),
    Date.parse('2026-11-30T01:00:00Z')
  );

  // Running session with prior completion stays frozen at prior lastCompletedTime
  assert.equal(
    getLatestReplyMs({
      status: 'CASCADE_RUN_STATUS_RUNNING',
      isRunning: true,
      lastCompletedTime: '2026-11-30T02:00:00Z',
      lastModifiedTime: '2026-11-30T06:00:00Z',
      createdTime: '2026-11-29T00:00:00Z'
    }),
    Date.parse('2026-11-30T02:00:00Z')
  );

  // Brand-new running session with no prior completion ignores live lastModifiedTime and uses stable createdTime
  assert.equal(
    getLatestReplyMs({
      status: 'CASCADE_RUN_STATUS_RUNNING',
      isRunning: true,
      lastCompletedTime: null,
      lastModifiedTime: '2026-11-30T06:30:00Z',
      createdTime: '2026-11-30T06:00:00Z'
    }),
    Date.parse('2026-11-30T06:00:00Z')
  );

  // Legacy idle session without lastCompletedTime falls back to lastModifiedTime
  assert.equal(
    getLatestReplyMs({
      status: 'CASCADE_RUN_STATUS_IDLE',
      isRunning: false,
      lastCompletedTime: null,
      lastModifiedTime: '2026-11-30T03:00:00Z',
      createdTime: '2026-11-29T00:00:00Z'
    }),
    Date.parse('2026-11-30T03:00:00Z')
  );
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
    clickRefreshWorktrees(sr);
    const grpRow = await waitFor(() => sr.querySelector(`[data-node-type="group"][data-group-id="${grpId}"]`));
    assert.ok(grpRow.querySelector('.agy-sb-node-icon[data-entity-icon="default"]'));

    grpRow.querySelector('button[data-action="group-menu"]').click();
    getOpenMenu(doc).querySelector('button[data-action="customize-group-icon"]').click();
    const grpIconDlg = await waitFor(() => sr.querySelector('[data-dialog="icon-picker"]'));
    grpIconDlg.querySelector('button[data-action="group-icon-preset-layers"]').click();
    await waitFor(() => sr.querySelector(`[data-node-type="group"][data-group-id="${grpId}"] [data-entity-icon="preset:layers"]`));

    // Verify invalid icon is rejected cleanly by backend
    const badIconRes = await callBridge('/org/project', { action: 'update', id: projId, icon: '<script>' });
    assert.equal(badIconRes.ok, false);
    assert.equal(badIconRes.error, 'INVALID_ICON');

    // Open project '...' menu and verify all 4 official items exist
    sr.querySelector(`[data-node-type="project"][data-project-id="${projId}"] button[data-action="project-menu"]`).click();
    const menuItems = Array.from(getOpenMenu(doc).querySelectorAll('.agy-sb-menu-item')).map((el) => el.textContent.trim());
    assert.ok(menuItems.includes('复制项目名称'));
    assert.ok(menuItems.includes('项目配置'));
    assert.ok(menuItems.includes('在访达中显示'));
    assert.ok(menuItems.includes('删除项目'));

    // 1. Copy project name
    getOpenMenu(doc).querySelector('button[data-action="copy-project-name"]').click();
    const copyToast = await waitFor(() => sr.querySelector('[data-banner="toast"]'));
    assert.match(copyToast.textContent, /已复制项目名称/);

    // 2. Project config: rename, assign emoji icon, assign to Design Systems group
    sr.querySelector(`[data-node-type="project"][data-project-id="${projId}"] button[data-action="project-menu"]`).click();
    getOpenMenu(doc).querySelector('button[data-action="project-config"]').click();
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
    getOpenMenu(doc).querySelector('button[data-action="reveal-in-finder"]').click();
    await new Promise((r) => setTimeout(r, 30));

    // 4. Delete project from sidebar -> removes record cleanly without deleting files on disk, stays deleted after reload
    persistedProj.querySelector('button[data-action="project-menu"]').click();
    getOpenMenu(doc).querySelector('button[data-action="delete-project"]').click();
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

    // 1. Multi-worktree project row omits '+' (new-project-session); clicking '+' on main worktree enters draft state with 0 StartCascade calls; dismiss clears it
    assert.equal(
      sr.querySelector('[data-node-type="project"] button[data-action="new-project-session"]'),
      null,
      'Multi-worktree project header row must not render new-project-session button'
    );
    const mainWtRow = Array.from(wtRows).find((r) => r.getAttribute('data-worktree-branch') === 'main');
    assert.ok(mainWtRow, 'Main worktree row must exist');
    mainWtRow.querySelector('button[data-action="new-worktree-session"]').click();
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
    assert.equal(sr.querySelector('[data-dialog="new-project"]'), null, 'Inline new-project form must be removed from sidebar');
    const modalHost = await waitFor(() => doc.getElementById('agy-sidebar-modal-root'));
    const dlg = await waitFor(() => modalHost.shadowRoot.querySelector('[data-dialog="new-project"]'));

    // Rejects forbidden system root
    dlg.querySelector('input[data-field="project-name"]').value = 'BadSys';
    dlg.querySelector('input[data-field="project-path"]').value = '/etc';
    dlg.querySelector('button[data-action="confirm-new-project"]').click();
    const errEl = await waitFor(() => {
      const e = dlg.querySelector('.agy-sb-field-error');
      return e && !e.hidden ? e : null;
    });
    assert.ok(errEl.textContent.length > 0, 'Forbidden system root displays error in modal');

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
    assert.equal(doc.getElementById('agy-sidebar-modal-root'), null, 'Modal closes after creating project');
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
  assert.equal(wtField.browse?.command, 'sidebar.browse-worktree-path', 'worktreeBasePath schema browse command registered');
  assert.equal(wtField.browse?.label?.['zh-CN'], '浏览选择');
  assert.equal(wtField.browse?.label?.en, 'Browse');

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

test('Sidebar Item 8: DnD fixes preserve DOM during dragstart, remove drag handles while keeping rows draggable by default, respect midpoint before/after & reorder pinned projects', async () => {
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

    // 1. Verify drag handle icons are removed while session & project rows remain draggable by default
    const handles = sr.querySelectorAll('.agy-sb-handle');
    assert.equal(handles.length, 0, 'Left drag handle icons must be removed from enhanced view rows');
    const draggableRows = sr.querySelectorAll('[data-node-type="session"][draggable="true"], [data-node-type="project"][draggable="true"]');
    assert.ok(draggableRows.length >= 7, 'All session and project rows must be draggable by default');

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
    clickRefreshWorktrees(sr);
    await waitFor(() => sr.querySelector('[data-section="pinned-projects"]')?.querySelector(`[data-node-type="project"][data-project-id="${alphaId}"]`));

    // 3. Archive arch-alpha via '...' menu -> disappears from pinned & Work Group, appears in 已归档
    sr.querySelector('[data-section="pinned-projects"]')
      .querySelector(`[data-node-type="project"][data-project-id="${alphaId}"]`)
      .querySelector('button[data-action="project-menu"]')
      .click();
    getOpenMenu(doc).querySelector('button[data-action="archive-project"]').click();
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
    getOpenMenu(doc).querySelector('button[data-action="unarchive-project"]').click();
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
    getOpenMenu(doc).querySelector('button[data-action="unarchive-project"]').click();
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
    const enhancedRoot = aside.querySelector('#agy-sidebar-enhanced-root');
    assert.equal(dragSpacer.getAttribute('data-agy-keep-native-header'), '1');
    assert.equal(nativeList.getAttribute('data-agy-keep-native-header'), null);
    assert.equal(enhancedRoot.style.getPropertyValue('--agy-sb-top-inset'), '0px');

    await harness.executeCommand('sidebar.toggle-view', ['native']);
    await waitFor(() => aside.getAttribute('data-agy-sidebar-mode') === null);
    assert.equal(dragSpacer.getAttribute('data-agy-keep-native-header'), null);
    assert.equal(enhancedRoot.style.getPropertyValue('--agy-sb-top-inset'), '');

    await harness.executeCommand('sidebar.toggle-view', ['enhanced']);
    await waitFor(() => aside.getAttribute('data-agy-sidebar-mode') === 'enhanced');
    assert.equal(dragSpacer.getAttribute('data-agy-keep-native-header'), '1');
    assert.equal(enhancedRoot.style.getPropertyValue('--agy-sb-top-inset'), '0px');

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

test('bottom view toggle entries: Enhanced footer switches to Native and Native floating entry switches back with locale sync & clean dispose', async () => {
  const { doc, aside } = seedSidebarDocument([
    { cascadeId: '11111111-1111-1111-1111-111111111111', title: 'Toggle Chat' }
  ]);
  aside.getBoundingClientRect = () => ({ top: 0, bottom: 800, left: 0, right: 260, width: 260, height: 800 });
  const nativeSettingsBtn = createMockElement('button', doc);
  nativeSettingsBtn.setAttribute('data-testid', 'settings-button');
  nativeSettingsBtn.getBoundingClientRect = () => ({ top: 760, bottom: 794, left: 8, right: 252, width: 244, height: 34 });
  aside.appendChild(nativeSettingsBtn);

  const harness = createMockHostHarness({
    document: doc,
    onRpc: (method) => (method === 'GetAllCascadeTrajectories'
      ? {
          trajectorySummaries: {
            '11111111-1111-1111-1111-111111111111': {
              summary: 'Toggle Chat',
              status: 'CASCADE_RUN_STATUS_IDLE',
              lastModifiedTime: '2026-12-01T08:00:00Z'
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
    const nativeToggleRoot = await waitFor(() => aside.querySelector('#agy-sidebar-native-toggle-root'));
    const sr = enhancedRoot.shadowRoot;
    const nsr = nativeToggleRoot.shadowRoot;

    const backToNativeBtn = sr.querySelector('.agy-sb-footer .agy-sb-footer-settings-row button[role="switch"][data-action="switch-to-native"]');
    const enterEnhancedBtn = nsr.querySelector('button[role="switch"][data-action="switch-to-enhanced"]');
    const nativePluginSettingsBtn = nsr.querySelector('button[data-action="open-sidebar-settings"]');
    const enhancedGroup = sr.querySelector('.agy-sb-footer .agy-sb-view-switch-group');
    const nativeGroup = nsr.querySelector('.agy-sb-view-switch-group');
    assert.ok(backToNativeBtn, 'Enhanced footer settings row must include pure Enhanced View switch');
    assert.ok(enterEnhancedBtn, 'Native view must mount pure Enhanced View switch');
    assert.ok(nativePluginSettingsBtn, 'Native view floating control bar must include plugin settings button');
    assert.equal(nativePluginSettingsBtn.className, 'agy-sb-host-settings-btn');
    assert.equal(nativePluginSettingsBtn.getAttribute('title'), '侧边栏设置');
    assert.equal(enhancedRoot.style.getPropertyValue('--agy-sb-footer-height'), '47px', 'Enhanced footer height must match native settings row vertical center');
    assert.ok(enhancedGroup && nativeGroup, 'Both switches must render inside a labeled switch group');
    assert.equal(enhancedGroup.children[0].getAttribute('data-view-label'), 'native');
    assert.equal(enhancedGroup.children[0].textContent.trim(), '原生');
    assert.equal(enhancedGroup.children[0].getAttribute('data-active'), 'false');
    assert.equal(enhancedGroup.children[1], backToNativeBtn);
    assert.equal(enhancedGroup.children[2].getAttribute('data-view-label'), 'enhanced');
    assert.equal(enhancedGroup.children[2].textContent.trim(), '增强');
    assert.equal(enhancedGroup.children[2].getAttribute('data-active'), 'true');
    assert.equal(nativeGroup.children[0].getAttribute('data-view-label'), 'native');
    assert.equal(nativeGroup.children[0].textContent.trim(), '原生');
    assert.equal(nativeGroup.children[0].getAttribute('data-active'), 'true');
    assert.equal(nativeGroup.children[1], enterEnhancedBtn);
    assert.equal(nativeGroup.children[2].getAttribute('data-view-label'), 'enhanced');
    assert.equal(nativeGroup.children[2].textContent.trim(), '增强');
    assert.equal(nativeGroup.children[2].getAttribute('data-active'), 'false');
    assert.equal(backToNativeBtn.getAttribute('aria-checked'), 'true');
    assert.equal(enterEnhancedBtn.getAttribute('aria-checked'), 'false');
    assert.equal(backToNativeBtn.textContent.trim(), '');
    assert.equal(enterEnhancedBtn.textContent.trim(), '');
    assert.equal(backToNativeBtn.getAttribute('title'), '切换为原生视图');
    assert.equal(backToNativeBtn.getAttribute('aria-label'), '切换为原生视图');
    assert.equal(enterEnhancedBtn.getAttribute('title'), '切换为增强视图');
    assert.equal(enterEnhancedBtn.getAttribute('aria-label'), '切换为增强视图');
    assert.equal(enhancedRoot.hidden, false);
    assert.equal(nativeToggleRoot.hidden, true);
    assert.equal(aside.getAttribute('data-agy-sidebar-host'), '1');

    // Click ON switch in Enhanced footer -> switches to Native view and reveals OFF switch aligned to native Settings row
    backToNativeBtn.click();
    await waitFor(() => aside.getAttribute('data-agy-sidebar-mode') === null);
    assert.equal(enhancedRoot.hidden, true);
    assert.equal(nativeToggleRoot.hidden, false);
    assert.equal(nativeToggleRoot.style.getPropertyValue('--agy-sb-native-toggle-bottom'), '11px');

    // Live locale switch updates both view switches' title, aria-label, labels, and native plugin settings button
    await harness.rendererHost.mountPlugin('test.toggle.locale', {
      mount(ctx) {
        ctx.state.set('state:host.locale@1', { lang: 'en', bcp47: 'en', locale: 'en' });
      }
    });
    await waitFor(() => enterEnhancedBtn.getAttribute('title') === 'Switch to Enhanced View');
    assert.equal(enterEnhancedBtn.getAttribute('aria-label'), 'Switch to Enhanced View');
    assert.equal(backToNativeBtn.getAttribute('title'), 'Switch to Native View');
    assert.equal(backToNativeBtn.getAttribute('aria-label'), 'Switch to Native View');
    assert.equal(nativePluginSettingsBtn.getAttribute('title'), 'Sidebar settings');
    assert.equal(nativePluginSettingsBtn.getAttribute('aria-label'), 'Sidebar settings');
    assert.equal(enhancedGroup.children[0].textContent.trim(), 'Native');
    assert.equal(enhancedGroup.children[2].textContent.trim(), 'Enhanced');
    assert.equal(nativeGroup.children[0].textContent.trim(), 'Native');
    assert.equal(nativeGroup.children[2].textContent.trim(), 'Enhanced');
    await harness.rendererHost.disposePlugin('test.toggle.locale');

    // Click plugin settings button inside Native view -> opens host plugin settings modal
    nativePluginSettingsBtn.click();
    const hostShadowNative = doc.getElementById('agy-daddy-host')?.shadowRoot;
    const settingsModalFromNative = await waitFor(() => hostShadowNative?.querySelector('[data-settings-tab], .ag-modal, [role="dialog"]'));
    assert.ok(settingsModalFromNative, 'Plugin settings button in Native view must open plugin settings');

    // Click OFF switch in Native view -> switches back to Enhanced view and hides native switch host
    enterEnhancedBtn.click();
    await waitFor(() => aside.getAttribute('data-agy-sidebar-mode') === 'enhanced');
    assert.equal(enhancedRoot.hidden, false);
    assert.equal(nativeToggleRoot.hidden, true);

    // Clicking the left "原生" label in Enhanced footer also switches to Native, and clicking right "增强" label switches back
    enhancedGroup.children[0].click();
    await waitFor(() => aside.getAttribute('data-agy-sidebar-mode') === null);
    nativeGroup.children[2].click();
    await waitFor(() => aside.getAttribute('data-agy-sidebar-mode') === 'enhanced');

    await harness.unloadPlugin('agy-daddy.sidebar');
    assert.equal(aside.querySelector('#agy-sidebar-native-toggle-root'), null);
    assert.equal(aside.getAttribute('data-agy-sidebar-host'), null);
    harness.assertCleanDispose('agy-daddy.sidebar');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    await harness.cleanup();
  }
});

test('dispose during an in-flight settings.open does not surface an unhandled rejection', async () => {
  const { doc, aside } = seedSidebarDocument([
    { cascadeId: '11111111-1111-1111-1111-111111111111', title: 'Dispose Chat' }
  ]);
  const harness = createMockHostHarness({
    document: doc,
    onRpc: (method) => (method === 'GetAllCascadeTrajectories'
      ? {
          trajectorySummaries: {
            '11111111-1111-1111-1111-111111111111': {
              summary: 'Dispose Chat',
              status: 'CASCADE_RUN_STATUS_IDLE',
              lastModifiedTime: '2026-12-01T08:00:00Z'
            }
          }
        }
      : { ok: true })
  });
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
  const rejections = [];
  const onRejection = (reason) => rejections.push(reason);
  process.on('unhandledRejection', onRejection);

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const sr = (await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;
    // Enhanced footer settings button issues ctx.settings.open without awaiting
    // it; unload immediately so the host rejects the still-pending request.
    sr.querySelector('.agy-sb-footer button[data-action="open-settings"]').click();
    await harness.unloadPlugin('agy-daddy.sidebar');
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(rejections, [], 'in-flight settings.open rejection must be observed by the plugin');
  } finally {
    process.removeListener('unhandledRejection', onRejection);
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    await harness.cleanup();
  }
});

test('session title auto-refresh: updates newly generated session from cascadeId placeholder to generated title automatically without manual refresh', async () => {
  const newUuid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  let titleReady = false;
  const { doc, aside } = seedSidebarDocument([]);

  const harness = createMockHostHarness({
    document: doc,
    onRpc: (method) => {
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            [newUuid]: {
              summary: titleReady ? '' : '',
              annotations: titleReady ? { title: '优化侧边栏标题自动刷新' } : {},
              status: titleReady ? 'CASCADE_RUN_STATUS_IDLE' : 'CASCADE_RUN_STATUS_RUNNING',
              lastModifiedTime: '2026-12-01T08:10:00Z'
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

    const sr = (await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;
    const rowInitial = await waitFor(() => sr.querySelector(`[data-node-type="session"][data-session-id="${newUuid}"]`));
    assert.equal(rowInitial.querySelector('.agy-sb-label').textContent.trim(), newUuid);

    // Backend generates title asynchronously; adaptive fast poll updates sidebar automatically without manual refresh
    titleReady = true;
    await waitFor(() => {
      const row = sr.querySelector(`[data-node-type="session"][data-session-id="${newUuid}"]`);
      return row?.querySelector('.agy-sb-label')?.textContent?.trim() === '优化侧边栏标题自动刷新';
    }, 5000);
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    await harness.cleanup();
  }
});

test('new conversation draft hygiene: keeps unsent draft across new chat creation but never carries over previously sent message', async () => {
  const tempRepos = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-draft-hygiene-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  let harness = null;

  try {
    const projDir = path.join(tempRepos, 'draft-proj');
    fs.mkdirSync(projDir, { recursive: true });
    const projReal = realPath(projDir);
    const { doc, aside } = seedSidebarDocument([
      { cascadeId: 'ses-prev-1', title: 'Previous Session' }
    ]);

    const editorEl = doc.querySelector('[data-lexical-editor="true"]');
    const sendBtnEl = doc.querySelector('[data-testid="input-send-button"]');
    const nativeNewBtn = createMockElement('button', doc);
    nativeNewBtn.setAttribute('data-testid', 'new-conversation-button');
    // Simulate native new conversation button clearing editor on click
    nativeNewBtn.addEventListener('click', () => {
      editorEl.textContent = '';
    });
    doc.body.appendChild(nativeNewBtn);

    let seq = 0;
    const trajectories = {
      'ses-prev-1': {
        summary: 'Previous Session',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastModifiedTime: '2026-12-01T08:00:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(projReal).href }]
      }
    };

    harness = createMockHostHarness({
      document: doc,
      onRpc: (method) => {
        if (method === 'GetAllCascadeTrajectories') return { trajectorySummaries: trajectories };
        if (method === 'StartCascade') {
          const cid = `ses-new-${++seq}`;
          trajectories[cid] = {
            summary: `Created ${seq}`,
            status: 'CASCADE_RUN_STATUS_IDLE',
            lastModifiedTime: '2026-12-01T08:05:00Z',
            workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(projReal).href }]
          };
          return { cascadeId: cid };
        }
        return { ok: true };
      }
    });
    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const sr = (await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;
    const newSessionBtn = await waitFor(() => sr.querySelector('button[data-action="new-project-session"]'));

    // Case 1: User types an UNSENT draft, then clicks "+" to start a new conversation -> unsent draft is preserved
    editorEl.textContent = 'Unsent draft message';
    editorEl.dispatchEvent({ type: 'input', target: editorEl });
    newSessionBtn.click();
    await waitFor(() => sr.querySelector('[data-draft="true"]'));
    assert.equal(editorEl.textContent, 'Unsent draft message', 'Unsent draft text must be preserved in new conversation');

    // Commit that message -> editor is cleared
    sendBtnEl.click();
    await waitFor(() => sr.querySelector('[data-draft="true"]') === null);
    assert.equal(editorEl.textContent, '', 'Editor must be cleared after sending draft');

    // Case 2: Simulate stale Lexical state re-populating previously sent message before user clicks "+"
    editorEl.textContent = 'Unsent draft message';
    const newSessionBtn2 = sr.querySelector('button[data-action="new-project-session"]');
    newSessionBtn2.click();
    await waitFor(() => sr.querySelector('[data-draft="true"]'));
    assert.equal(editorEl.textContent, '', 'Previously sent message must NOT be carried over as draft into new conversation');

    // Dismiss draft, simulate normal (non-draft) submission where editor retains sent text, then start new conversation
    sr.querySelector('button[data-action="dismiss-draft"]').click();
    await waitFor(() => sr.querySelector('[data-draft="true"]') === null);

    editorEl.textContent = 'Already sent in normal chat';
    editorEl.dispatchEvent({ type: 'input', target: editorEl });
    sendBtnEl.click(); // passive tracker records 'Already sent in normal chat' as submitted

    const newSessionBtn3 = sr.querySelector('button[data-action="new-project-session"]');
    newSessionBtn3.click();
    await waitFor(() => sr.querySelector('[data-draft="true"]'));
    assert.equal(editorEl.textContent, '', 'Normal sent message must NOT be carried over as draft when creating new conversation');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});

test('new conversation view reset & stale-message guard: navigates away from old session even cross-workspace, handles Cmd+Enter, DOM sent history, lowercase native triggers, and async Lexical resurgence', async () => {
  const tempRepos = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-new-reset-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  let harness = null;

  try {
    const projA = path.join(tempRepos, 'proj-a');
    const projB = path.join(tempRepos, 'proj-b');
    fs.mkdirSync(projA, { recursive: true });
    fs.mkdirSync(projB, { recursive: true });
    const projAReal = realPath(projA);
    const projBReal = realPath(projB);

    const { doc, aside } = seedSidebarDocument([
      { cascadeId: '11111111-1111-1111-1111-111111111111', title: 'Old Session A' }
    ]);

    const editorEl = doc.querySelector('[data-lexical-editor="true"]');
    // Simulate active conversation DOM already containing the last sent user message
    const historyWrap = createMockElement('div', doc);
    historyWrap.setAttribute('data-testid', 'turn-cards-container');
    const lastUserMsgEl = createMockElement('div', doc);
    lastUserMsgEl.setAttribute('data-testid', 'user-message');
    lastUserMsgEl.textContent = 'Sent before plugin reload';
    historyWrap.appendChild(lastUserMsgEl);
    doc.body.appendChild(historyWrap);

    // Lowercase aria-label with shortcut suffix (native Antigravity 2.x style)
    const nativeNewBtn = createMockElement('button', doc);
    nativeNewBtn.setAttribute('aria-label', 'New conversation (⌘⇧L)');
    let nativeNewClicks = 0;
    nativeNewBtn.addEventListener('click', () => {
      nativeNewClicks += 1;
      // Intentionally do NOT change URL on first test to verify SPA fallback to '/'
    });
    doc.body.appendChild(nativeNewBtn);

    const trajectories = {
      '11111111-1111-1111-1111-111111111111': {
        summary: 'Old Session A',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastModifiedTime: '2026-12-01T08:00:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(projAReal).href }]
      },
      '22222222-2222-2222-2222-222222222222': {
        summary: 'Old Session B',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastModifiedTime: '2026-12-01T07:50:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(projBReal).href }]
      }
    };

    harness = createMockHostHarness({
      document: doc,
      onRpc: (method) => {
        if (method === 'GetAllCascadeTrajectories') return { trajectorySummaries: trajectories };
        return { ok: true };
      }
    });

    const pushedPaths = [];
    let currentPathname = '/c/11111111-1111-1111-1111-111111111111';
    harness.mockMainWin.location = {
      get href() { return `http://localhost:3000${currentPathname}`; },
      get pathname() { return currentPathname; },
      origin: 'http://localhost:3000'
    };
    harness.mockMainWin.history = {
      pushState(_state, _title, nextUrl) {
        currentPathname = String(nextUrl || '');
        pushedPaths.push(currentPathname);
      }
    };

    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const sr = (await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;
    let sidebarSvc = null;
    await harness.rendererHost.mountPlugin('test.sidebar.reset', {
      mount(ctx) {
        sidebarSvc = {
          refresh: (opts) => ctx.services.call('sidebar', 'refresh', [opts])
        };
      }
    });
    // Set hostWindowWorkspace to projA so clicking projB "+" exercises cross-workspace new session
    await sidebarSvc.refresh({ hostWindowWorkspace: projAReal });

    const projRows = await waitFor(() => {
      const rows = sr.querySelectorAll('[data-node-type="project"]');
      return rows.length >= 2 ? Array.from(rows) : null;
    });
    const projBRow = projRows.find((r) => String(r.textContent || '').includes('proj-b')) || projRows[1];
    assert.ok(projBRow);

    // Case 1: Freshly reloaded plugin has NO in-memory lastSubmittedComposerText, yet editor still holds
    // the last sent message visible in [data-testid="user-message"]. Clicking cross-workspace "+" must:
    // (a) clear the stale message instead of carrying it over,
    // (b) click the lowercase native trigger, and
    // (c) fall back to SPA navigatePath('/') since the native button did not leave /c/<oldId>.
    editorEl.textContent = 'Sent before plugin reload';
    projBRow.querySelector('button[data-action="new-project-session"]').click();
    await waitFor(() => sr.querySelector('[data-draft="true"]'));
    await waitFor(() => pushedPaths.includes('/'));
    assert.equal(nativeNewClicks, 1, 'Must match lowercase aria-label with shortcut suffix even cross-workspace');
    assert.equal(currentPathname, '/', 'Must navigate away from /c/<oldId> to / so previous messages do not linger');
    assert.equal(editorEl.textContent, '', 'Message matching latest sent [data-testid="user-message"] must be cleared');

    // Case 2: Async Lexical resurgence right after new session is automatically cleared by the guard,
    // without wiping genuine new text typed by the user afterwards.
    editorEl.textContent = 'Sent before plugin reload';
    await waitFor(() => editorEl.textContent === '', 400);
    assert.equal(editorEl.textContent, '', 'Async Lexical resurgence of stale sent message must be cleared');

    // User types genuine new text -> guard cancels and never wipes it
    editorEl.textContent = 'Brand new question';
    editorEl.dispatchEvent({ type: 'input', target: editorEl });
    await new Promise((r) => setTimeout(r, 180));
    assert.equal(editorEl.textContent, 'Brand new question', 'Genuine new user input must not be cleared');

    // Case 3: Cmd+Enter submission followed by a Lexical input event echoing the same text must NOT
    // flip hasUnsentComposerEdit back to true or leak into the next new conversation.
    sr.querySelector('button[data-action="dismiss-draft"]').click();
    await waitFor(() => sr.querySelector('[data-draft="true"]') === null);
    currentPathname = '/c/22222222-2222-2222-2222-222222222222';
    editorEl.textContent = 'Submitted via Cmd+Enter';
    editorEl.dispatchEvent({ type: 'input', target: editorEl });
    editorEl.dispatchEvent({ type: 'keydown', key: 'Enter', metaKey: true, target: editorEl });
    // Lexical echoes an input event with the just-submitted text before clearing
    editorEl.dispatchEvent({ type: 'input', target: editorEl });

    projBRow.querySelector('button[data-action="new-project-session"]').click();
    await waitFor(() => sr.querySelector('[data-draft="true"]'));
    await waitFor(() => currentPathname === '/');
    assert.equal(editorEl.textContent, '', 'Cmd+Enter submitted message followed by echo input must NOT be carried over');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});

test('nav entries: restores Customizations (个性化) and Automations (自动化) with native trigger dispatch, fallback, and locale sync', async () => {
  const { doc, aside } = seedSidebarDocument([
    { cascadeId: 'ses-nav-1', title: 'Nav Test Chat' }
  ]);
  const navWrap = createMockElement('div', doc);
  navWrap.setAttribute('data-testid', 'sidebar-navigation-items');
  const nativeCustomBtn = createMockElement('a', doc);
  nativeCustomBtn.setAttribute('href', '/customizations');
  nativeCustomBtn.setAttribute('data-testid', 'plugins-button');
  nativeCustomBtn.textContent = '插件';
  let customClicks = 0;
  nativeCustomBtn.addEventListener('click', () => { customClicks += 1; });

  const nativeAutoBtn = createMockElement('a', doc);
  nativeAutoBtn.setAttribute('href', '/automations');
  nativeAutoBtn.textContent = 'Automations';
  let autoClicks = 0;
  nativeAutoBtn.addEventListener('click', () => { autoClicks += 1; });

  navWrap.appendChild(nativeCustomBtn);
  navWrap.appendChild(nativeAutoBtn);
  aside.appendChild(navWrap);

  const harness = createMockHostHarness({
    document: doc,
    onRpc: (method) => (method === 'GetAllCascadeTrajectories'
      ? {
          trajectorySummaries: {
            'ses-nav-1': {
              summary: 'Nav Test Chat',
              status: 'CASCADE_RUN_STATUS_IDLE',
              lastModifiedTime: '2026-12-01T08:00:00Z'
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

    const sr = (await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;
    const navSection = sr.querySelector('nav[data-section="sidebar-nav"]');
    assert.ok(navSection, 'Enhanced sidebar must render navigation section');
    const navButtons = Array.from(navSection.querySelectorAll('button'));
    assert.deepEqual(
      navButtons.map((b) => b.getAttribute('data-action')),
      ['open-customizations', 'open-automations'],
      'Navigation entries must render Customizations then Automations in order'
    );
    assert.equal(navButtons[0].textContent.trim(), '插件');
    assert.equal(navButtons[1].textContent.trim(), '自动化');

    // Clicking triggers native sidebar navigation links
    navButtons[0].click();
    assert.equal(customClicks, 1);
    assert.equal(navButtons[0].getAttribute('data-active'), 'true');

    navButtons[1].click();
    assert.equal(autoClicks, 1);
    assert.equal(navButtons[1].getAttribute('data-active'), 'true');
    assert.equal(navButtons[0].getAttribute('data-active'), 'false');

    // Live locale switch updates both nav labels
    await harness.rendererHost.mountPlugin('test.nav.locale', {
      mount(ctx) {
        ctx.state.set('state:host.locale@1', { lang: 'en', bcp47: 'en', locale: 'en' });
      }
    });
    await waitFor(() => navButtons[0].textContent.trim() === 'Plugins');
    assert.equal(navButtons[1].textContent.trim(), 'Automations');
    await harness.rendererHost.disposePlugin('test.nav.locale');

    // Remove native nav container -> Customizations falls back to host Customization Center, Automations reports honest toast
    navWrap.remove();
    navButtons[1].click();
    const unavailableToast = await waitFor(() => sr.querySelector('.agy-sb-banner[data-banner="toast"]'));
    assert.ok(unavailableToast.textContent.includes('Automations'));

    navButtons[0].click();
    const hostShadow = doc.getElementById('agy-daddy-host')?.shadowRoot;
    const settingsModal = await waitFor(() => hostShadow?.querySelector('[data-settings-tab], .ag-modal, [role="dialog"]'));
    assert.ok(settingsModal, 'Customizations fallback must open host settings modal');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    await harness.cleanup();
  }
});

test('modals: New Group & New Project migrate to body modal with auto-focus, Enter/Esc, and shortcut isolation', async () => {
  const { doc, aside } = seedSidebarDocument([
    { cascadeId: 'ses-modal-1', title: 'Modal Test Chat' }
  ]);
  const harness = createMockHostHarness({
    document: doc,
    onRpc: (method) => (method === 'GetAllCascadeTrajectories'
      ? {
          trajectorySummaries: {
            'ses-modal-1': {
              summary: 'Modal Test Chat',
              status: 'CASCADE_RUN_STATUS_IDLE',
              lastModifiedTime: '2026-12-01T08:00:00Z'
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

    const sr = (await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;

    // Track focus calls on newly created inputs
    const origCreateElement = doc.createElement.bind(doc);
    let focusedCount = 0;
    let lastFocusedField = '';
    doc.createElement = (tag) => {
      const el = origCreateElement(tag);
      const origFocus = el.focus?.bind(el);
      el.focus = () => {
        focusedCount += 1;
        lastFocusedField = el.getAttribute('data-field') || tag;
        if (origFocus) origFocus();
      };
      return el;
    };

    // 1. Open New Group modal -> must live in #agy-sidebar-modal-root, NOT inside sidebar
    sr.querySelector('button[data-action="new-group"]').click();
    assert.equal(sr.querySelector('[data-dialog="new-group"]'), null, 'Sidebar must not render inline new-group form');
    const grpModalHost = await waitFor(() => doc.getElementById('agy-sidebar-modal-root'));
    assert.equal(grpModalHost.getAttribute('role'), 'dialog');
    assert.equal(grpModalHost.getAttribute('aria-modal'), 'true');
    const grpDlg = grpModalHost.shadowRoot.querySelector('[data-dialog="new-group"]');
    assert.ok(grpDlg, 'New Group modal dialog rendered');
    const grpInput = grpDlg.querySelector('input[data-field="group-name"]');
    assert.ok(focusedCount >= 1 && lastFocusedField === 'group-name', 'New Group modal auto-focuses name input');

    // Simulate typing + Meta/shortcut keydown/keyup on document and input -> must NOT lose input or clear value
    grpInput.value = 'Platform Core';
    grpInput.dispatchEvent({ type: 'input', target: grpInput });
    let stoppedProp = false;
    grpInput.dispatchEvent({
      type: 'keydown',
      key: 'v',
      metaKey: true,
      target: grpInput,
      stopPropagation() { stoppedProp = true; },
      preventDefault() {}
    });
    assert.equal(stoppedProp, true, 'Modal input stops keydown propagation to host shortcuts');
    doc.dispatchEvent({ type: 'keydown', key: 'Meta', metaKey: true, target: grpModalHost, preventDefault() {}, stopPropagation() {} });
    doc.dispatchEvent({ type: 'keyup', key: 'Meta', metaKey: false, target: grpModalHost, preventDefault() {}, stopPropagation() {} });
    assert.equal(sr.querySelector('.agy-sidebar-shortcut-badge'), null, 'Meta key while modal open must not trigger sidebar shortcut badges/re-render');
    assert.equal(grpModalHost.shadowRoot.querySelector('input[data-field="group-name"]'), grpInput, 'Input DOM node must stay intact');
    assert.equal(grpInput.value, 'Platform Core', 'Typed value must not be cleared by shortcuts');

    // Escape closes modal
    grpInput.dispatchEvent({ type: 'keydown', key: 'Escape', target: grpInput, preventDefault() {}, stopPropagation() {} });
    assert.equal(doc.getElementById('agy-sidebar-modal-root'), null, 'Escape closes modal');

    // Re-open New Group modal and submit via Enter
    sr.querySelector('button[data-action="new-group"]').click();
    const grpModal2 = await waitFor(() => doc.getElementById('agy-sidebar-modal-root'));
    const grpInput2 = grpModal2.shadowRoot.querySelector('input[data-field="group-name"]');
    grpInput2.value = 'Platform Core';
    grpInput2.dispatchEvent({ type: 'input', target: grpInput2 });
    grpInput2.dispatchEvent({ type: 'keydown', key: 'Enter', target: grpInput2, preventDefault() {}, stopPropagation() {} });

    await waitFor(() => doc.getElementById('agy-sidebar-modal-root') === null);
    const createdGroupRow = await waitFor(() =>
      Array.from(sr.querySelectorAll('[data-node-type="group"]')).find((el) => el.textContent.includes('Platform Core'))
    );
    assert.ok(createdGroupRow, 'Enter key in New Group modal creates group');

    // 2. Open New Project modal -> auto-focuses project-name, shortcuts do not wipe inputs, Escape closes
    sr.querySelector('button[data-action="new-project"]').click();
    const projModalHost = await waitFor(() => doc.getElementById('agy-sidebar-modal-root'));
    const projDlg = projModalHost.shadowRoot.querySelector('[data-dialog="new-project"]');
    assert.ok(projDlg, 'New Project modal dialog rendered');
    assert.equal(lastFocusedField, 'project-name', 'New Project modal auto-focuses project name input');
    const nameInput = projDlg.querySelector('input[data-field="project-name"]');
    const pathInput = projDlg.querySelector('input[data-field="project-path"]');
    nameInput.value = 'My Service';
    nameInput.dispatchEvent({ type: 'input', target: nameInput });
    pathInput.value = '/tmp/my-service';
    pathInput.dispatchEvent({ type: 'input', target: pathInput });
    doc.dispatchEvent({ type: 'keydown', key: 'Meta', metaKey: true, target: projModalHost, preventDefault() {}, stopPropagation() {} });
    assert.equal(nameInput.value, 'My Service');
    assert.equal(pathInput.value, '/tmp/my-service');
    doc.dispatchEvent({ type: 'keydown', key: 'Escape', target: projModalHost, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {} });
    assert.equal(doc.getElementById('agy-sidebar-modal-root'), null, 'Document Escape closes modal');

    await harness.unloadPlugin('agy-daddy.sidebar');
    harness.assertCleanDispose('agy-daddy.sidebar');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    await harness.cleanup();
  }
});

test('remote project creation: GitHub & Google Drive pull into default worktree workspace with clean error rollback', async () => {
  const { EventEmitter } = require('node:events');
  const { createRemoteProjectProvisioner, resolveGithubCloneSpec, normalizeGoogleDriveCliSource } = require(path.join(PLUGIN_DIR, 'src', 'remote-project'));
  const workspaceOrg = require(path.join(HOST_ROOT, 'src', 'core', 'workspace-org'));

  // Unit validation checks
  assert.equal(resolveGithubCloneSpec('https://evil.com/foo/bar').ok, false);
  assert.equal(resolveGithubCloneSpec('--upload-pack=evil').ok, false);
  assert.equal(resolveGithubCloneSpec('octocat/hello-world').cloneUrl, 'https://github.com/octocat/hello-world.git');
  assert.equal(
    normalizeGoogleDriveCliSource('https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp', 'gdrive').value,
    '1AbCdEfGhIjKlMnOp'
  );
  assert.equal(normalizeGoogleDriveCliSource('https://example.com/not-drive', 'gdrive').ok, false);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-remote-'));
  const defaultWtRoot = path.join(tmpDir, 'default-worktrees');
  const fakeCloudStorage = path.join(tmpDir, 'CloudStorage');
  const fakeMountFolder = path.join(fakeCloudStorage, 'GoogleDrive-dev@example.com', 'My Drive', 'DriveApp');
  fs.mkdirSync(fakeMountFolder, { recursive: true });
  fs.writeFileSync(path.join(fakeMountFolder, 'README.md'), '# DriveApp\n', 'utf8');

  const registeredProjects = [];
  let failNextRegister = false;

  const createFakeChild = (code, stdout, stderr, onStart) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};
    setImmediate(() => {
      if (typeof onStart === 'function') onStart();
      if (stdout) child.stdout.emit('data', stdout);
      if (stderr) child.stderr.emit('data', stderr);
      child.emit('close', code, null);
    });
    return child;
  };

  const mockSpawn = (bin, args) => {
    if (bin === 'git' && args[0] === '--version') {
      return createFakeChild(0, 'git version 2.45.0\n', '');
    }
    if (bin === 'gh' && args[0] === '--version') {
      return createFakeChild(0, 'gh version 2.60.0\n', '');
    }
    if (bin === 'gh' && args[0] === 'auth') {
      return createFakeChild(0, 'Logged in to github.com account octocat (keyring)\n  - Active account: true\n', '');
    }
    if (bin === 'gh' && args[0] === 'repo' && args[1] === 'list') {
      return createFakeChild(0, JSON.stringify([{ nameWithOwner: 'octocat/demo-repo', isPrivate: false }]), '');
    }
    if (bin === 'git' && args[0] === 'clone') {
      const targetDir = args[args.length - 1];
      const cloneUrl = args[args.length - 2];
      if (cloneUrl.includes('private-denied')) {
        return createFakeChild(128, '', 'fatal: Authentication failed for https://github.com/octocat/private-denied.git\n', () => {
          fs.mkdirSync(targetDir, { recursive: true });
          fs.writeFileSync(path.join(targetDir, '.partial'), 'tmp');
        });
      }
      if (cloneUrl.includes('missing-repo')) {
        return createFakeChild(128, '', 'remote: Repository not found.\nfatal: repository not found\n');
      }
      return createFakeChild(0, 'Cloning...\n', '', () => {
        fs.mkdirSync(targetDir, { recursive: true });
        fs.writeFileSync(path.join(targetDir, 'index.js'), 'module.exports = 1;\n');
      });
    }
    if (bin === 'rclone' && args[0] === 'listremotes') {
      return createFakeChild(0, 'mydrive: drive\n', '');
    }
    if (bin === 'rclone' && args[0] === 'copy') {
      const remoteSrc = args[1];
      const targetDir = args[2];
      if (remoteSrc.includes('auth-fail')) {
        return createFakeChild(1, '', 'Failed to copy: 401 unauthorized token expired\n');
      }
      return createFakeChild(0, '', '', () => {
        fs.mkdirSync(targetDir, { recursive: true });
        fs.writeFileSync(path.join(targetDir, 'drive-cli.txt'), 'pulled via rclone\n');
      });
    }
    if (bin === 'gdrive') {
      const errChild = new EventEmitter();
      errChild.stdout = new EventEmitter();
      errChild.stderr = new EventEmitter();
      errChild.kill = () => {};
      setImmediate(() => errChild.emit('error', Object.assign(new Error('ENOENT'), { code: 'ENOENT' })));
      return errChild;
    }
    return createFakeChild(1, '', 'unexpected command');
  };

  const provisioner = createRemoteProjectProvisioner({
    workspaceOrg,
    spawnFn: mockSpawn,
    gdriveScanRoots: [fakeCloudStorage],
    getDefaultWorktreeRoot: () => defaultWtRoot,
    checkDuplicateProjectFn: (tDir) => registeredProjects.find((p) => p.rootPath === tDir) || null,
    createProjectFn: (payload) => {
      if (failNextRegister) {
        failNextRegister = false;
        return { ok: false, error: 'PROJECT_REGISTER_FAILED', message: 'Simulated register failure' };
      }
      const proj = { id: `proj_${registeredProjects.length + 1}`, ...payload };
      registeredProjects.push(proj);
      return { ok: true, project: proj };
    }
  });

  try {
    // 1. Preflight detects default worktree root, GitHub, and Google Drive Desktop mount
    const pf = await provisioner.preflight({ provider: 'all' });
    assert.equal(pf.ok, true);
    assert.equal(pf.defaultWorktreeRoot, defaultWtRoot);
    assert.equal(pf.github.gitInstalled, true);
    assert.equal(pf.github.ghAuthenticated, true);
    assert.equal(pf.gdrive.tier, 'mount');
    assert.equal(pf.gdrive.mounts.length, 1);

    // 2. GitHub invalid URL -> immediate 400 error, no folder or residual project created
    const badRes = provisioner.startJob({
      provider: 'github',
      mode: 'gh_clone',
      github: { repoSpec: 'not-a-valid-github-url' }
    });
    assert.equal(badRes.ok, false);
    assert.equal(badRes.error, 'INVALID_GITHUB_URL');
    assert.equal(registeredProjects.length, 0);

    // 3. GitHub auth failure -> AUTH_REQUIRED + partial target directory cleaned up + zero residual project
    const authFailStart = provisioner.startJob({
      provider: 'github',
      mode: 'gh_clone',
      github: { repoSpec: 'octocat/private-denied' }
    });
    assert.equal(authFailStart.ok, true);
    const authFailDone = await waitFor(() => {
      const r = provisioner.getJob(authFailStart.jobId);
      return r.job?.status !== 'running' ? r.job : null;
    });
    assert.equal(authFailDone.status, 'failed');
    assert.equal(authFailDone.error, 'AUTH_REQUIRED');
    assert.equal(fs.existsSync(path.join(defaultWtRoot, 'private-denied')), false, 'Partial clone dir must be cleaned up on auth failure');
    assert.equal(registeredProjects.length, 0, 'No residual project created on auth failure');

    // 4. GitHub clone success -> pulls into default worktree workspace and registers project
    const ghOkStart = provisioner.startJob({
      provider: 'github',
      mode: 'gh_clone',
      github: { repoSpec: 'https://github.com/octocat/demo-repo.git', branch: 'main' }
    });
    assert.equal(ghOkStart.ok, true);
    const ghOkDone = await waitFor(() => {
      const r = provisioner.getJob(ghOkStart.jobId);
      return r.job?.status !== 'running' ? r.job : null;
    });
    assert.equal(ghOkDone.status, 'succeeded');
    assert.equal(ghOkDone.targetDir, path.join(realPath(defaultWtRoot), 'demo-repo'));
    assert.equal(fs.existsSync(path.join(ghOkDone.targetDir, 'index.js')), true);
    assert.equal(registeredProjects.length, 1);
    assert.equal(registeredProjects[0].source, 'github');

    // 5. Google Drive Desktop mount pull -> copies into default worktree workspace and registers project
    const gdMountStart = provisioner.startJob({
      provider: 'gdrive',
      mode: 'gdrive_mount_pull',
      gdrive: { sourcePath: fakeMountFolder, account: 'dev@example.com' }
    });
    assert.equal(gdMountStart.ok, true);
    const gdMountDone = await waitFor(() => {
      const r = provisioner.getJob(gdMountStart.jobId);
      return r.job?.status !== 'running' ? r.job : null;
    });
    assert.equal(gdMountDone.status, 'succeeded');
    assert.equal(gdMountDone.targetDir, path.join(realPath(defaultWtRoot), 'DriveApp'));
    assert.equal(fs.existsSync(path.join(gdMountDone.targetDir, 'README.md')), true);
    assert.equal(registeredProjects.length, 2);
    assert.equal(registeredProjects[1].source, 'google-drive');

    // 6. Google Drive CLI (rclone) auth failure -> AUTH_REQUIRED + target dir cleaned up + zero residual project
    const gdCliFailStart = provisioner.startJob({
      provider: 'gdrive',
      mode: 'gdrive_cli_pull',
      gdrive: { cliTool: 'rclone', remoteName: 'mydrive', folderIdOrPath: 'projects/auth-fail' }
    });
    assert.equal(gdCliFailStart.ok, true);
    const gdCliFailDone = await waitFor(() => {
      const r = provisioner.getJob(gdCliFailStart.jobId);
      return r.job?.status !== 'running' ? r.job : null;
    });
    assert.equal(gdCliFailDone.status, 'failed');
    assert.equal(gdCliFailDone.error, 'AUTH_REQUIRED');
    assert.equal(fs.existsSync(path.join(defaultWtRoot, 'auth-fail')), false, 'Failed rclone target dir must be cleaned up');
    assert.equal(registeredProjects.length, 2);

    // 7. Google Drive CLI (rclone) success -> pulls into default worktree workspace
    const gdCliOkStart = provisioner.startJob({
      provider: 'gdrive',
      mode: 'gdrive_cli_pull',
      gdrive: { cliTool: 'rclone', remoteName: 'mydrive', folderIdOrPath: 'projects/cli-proj' }
    });
    assert.equal(gdCliOkStart.ok, true);
    const gdCliOkDone = await waitFor(() => {
      const r = provisioner.getJob(gdCliOkStart.jobId);
      return r.job?.status !== 'running' ? r.job : null;
    });
    assert.equal(gdCliOkDone.status, 'succeeded');
    assert.equal(fs.existsSync(path.join(gdCliOkDone.targetDir, 'drive-cli.txt')), true);
    assert.equal(registeredProjects.length, 3);

    // 8. Register failure rollback -> removes newly pulled target dir so no residual files or projects remain
    failNextRegister = true;
    const regFailStart = provisioner.startJob({
      provider: 'github',
      mode: 'gh_clone',
      github: { repoSpec: 'octocat/rollback-repo' }
    });
    const regFailDone = await waitFor(() => {
      const r = provisioner.getJob(regFailStart.jobId);
      return r.job?.status !== 'running' ? r.job : null;
    });
    assert.equal(regFailDone.status, 'failed');
    assert.equal(regFailDone.error, 'PROJECT_REGISTER_FAILED');
    assert.equal(fs.existsSync(path.join(defaultWtRoot, 'rollback-repo')), false, 'Rolled-back clone dir must be removed');
    assert.equal(registeredProjects.length, 3);

    // 9. End-to-end UI modal test: switch to GitHub & Google Drive tabs, trigger invalid URL error & successful pull
    const { doc, aside } = seedSidebarDocument([]);
    const harness = createMockHostHarness({
      document: doc,
      onRpc: (method) => (method === 'GetAllCascadeTrajectories' ? { trajectorySummaries: {} } : { ok: true })
    });
    const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
    const uiWorktreeRoot = path.join(tmpDir, 'ui-worktrees');
    const uiOrgPath = path.join(harness.tempRoot, 'session-org.json');
    fs.writeFileSync(uiOrgPath, JSON.stringify({ version: 2, defaultSessionPath: uiWorktreeRoot }), 'utf8');
    process.env.AGY_DADDY_SESSION_ORG_PATH = uiOrgPath;
    try {
      const { port } = await harness.bridge.start(0);
      harness.rendererHost.configure({ bridgePort: port });
      await harness.loadAndRunPlugin(PLUGIN_DIR);

      const sr = (await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;
      sr.querySelector('button[data-action="new-project"]').click();
      const modalHost = await waitFor(() => doc.getElementById('agy-sidebar-modal-root'));
      const modalSr = modalHost.shadowRoot;

      // Switch to GitHub tab -> verify invalid URL shows error banner in modal
      modalSr.querySelector('button[data-tab="github"]').click();
      await waitFor(() => modalSr.querySelector('input[data-field="github-repo-spec"]'));
      const ghInput = modalSr.querySelector('input[data-field="github-repo-spec"]');
      ghInput.value = 'https://bad-host.example/foo/bar';
      ghInput.dispatchEvent({ type: 'input', target: ghInput });
      modalSr.querySelector('button[data-action="confirm-remote-project"]').click();
      const ghErr = await waitFor(() => {
        const el = modalSr.querySelector('.agy-sb-field-error');
        return el && !el.hidden ? el : null;
      });
      assert.ok(ghErr.textContent.length > 0, 'Invalid GitHub URL displays error in modal');

      // Switch to Google Drive tab -> verify Google Drive UI renders and validates empty source
      modalSr.querySelector('button[data-tab="gdrive"]').click();
      await waitFor(() => modalSr.querySelector('[data-role="remote-worktree-root"]'));
      const wtPreview = modalSr.querySelector('[data-role="remote-worktree-root"]');
      assert.ok(wtPreview.textContent.includes(uiWorktreeRoot), 'Modal displays configured default worktree workspace');
    } finally {
      if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
      else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
      await harness.cleanup();
    }
  } finally {
    provisioner.dispose();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('fontSize setting: schema declares slider + live preview and renderer syncs --agy-sb-font-size with clamping', async () => {
  const schema = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'settings.schema.json'), 'utf8'));
  const fontField = schema.fields.find((f) => f.key === 'fontSize');
  assert.ok(fontField, 'settings.schema.json must declare fontSize field');
  assert.equal(fontField.type, 'number');
  assert.equal(fontField.control, 'slider');
  assert.equal(fontField.default, 13);
  assert.equal(fontField.min, 11);
  assert.equal(fontField.max, 18);
  assert.equal(fontField.preview?.kind, 'typography-list');
  assert.ok(Array.isArray(fontField.preview?.items) && fontField.preview.items.length >= 3);

  const { SHADOW_CSS } = require(path.join(PLUGIN_DIR, 'src', 'styles'));
  assert.match(SHADOW_CSS, /--agy-sb-font-size/);

  const { doc, aside } = seedSidebarDocument([
    { cascadeId: 'ses-font-1', title: 'Font Size Chat' }
  ]);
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

    const enhancedRoot = await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'));
    assert.equal(enhancedRoot.style.getPropertyValue('--agy-sb-font-size'), '13px');

    await harness.updatePluginSettings('agy-daddy.sidebar', { fontSize: 16 });
    await waitFor(() => enhancedRoot.style.getPropertyValue('--agy-sb-font-size') === '16px');
    assert.equal(enhancedRoot.style.getPropertyValue('--agy-sb-font-size'), '16px');

    await harness.updatePluginSettings('agy-daddy.sidebar', { fontSize: 28 });
    await waitFor(() => enhancedRoot.style.getPropertyValue('--agy-sb-font-size') === '18px');

    await harness.updatePluginSettings('agy-daddy.sidebar', { fontSize: 6 });
    await waitFor(() => enhancedRoot.style.getPropertyValue('--agy-sb-font-size') === '11px');

    await harness.unloadPlugin('agy-daddy.sidebar');
    harness.assertCleanDispose('agy-daddy.sidebar');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    await harness.cleanup();
  }
});

test('native sync, native project creation, draft image preservation, and native-aligned hover menus (Fig 1/2/3)', async () => {
  const tempRepos = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-native-sync-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  let harness = null;

  try {
    const { mainRepo, linkedWt } = initGitRepoWithWorktree(tempRepos);
    const mainUri = url.pathToFileURL(mainRepo).href;
    const linkedUri = url.pathToFileURL(linkedWt).href;
    const nativeProjectUuid = '9a3d6815-d306-401b-a387-b414933b2852';

    const { doc, aside } = seedSidebarDocument([
      { cascadeId: 'ses-sync-1', title: '界面开关样式布局设计' }
    ]);
    const composerRoot = doc.querySelector('.surface-composer');
    const editorEl = doc.querySelector('[data-lexical-editor="true"]');
    const sendBtnEl = doc.querySelector('[data-testid="input-send-button"]');
    const previewImg = createMockElement('img', doc);
    const sampleBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    previewImg.setAttribute('src', `data:image/png;base64,${sampleBase64}`);
    composerRoot.appendChild(previewImg);

    const rpcCalls = [];
    const nativeConvs = [
      {
        id: 'ses-sync-1',
        metadata: { createTime: '2026-12-01T08:00:00Z', projectId: nativeProjectUuid },
        annotations: { title: '界面开关样式布局设计', pinned: false, archived: false },
        state: { summary: '界面开关样式布局设计', runState: 'RUN_STATE_IDLE', updateTime: '2026-12-01T10:00:00Z' }
      },
      {
        id: 'ses-sync-wt',
        metadata: { createTime: '2026-12-01T09:00:00Z', projectId: nativeProjectUuid },
        annotations: { title: 'Worktree Session', pinned: false, archived: false },
        state: { summary: 'Worktree Session', runState: 'RUN_STATE_IDLE', updateTime: '2026-12-01T11:00:00Z' }
      }
    ];
    const trajSummaries = {
      'ses-sync-1': {
        summary: '界面开关样式布局设计',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastModifiedTime: '2026-12-01T10:00:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: mainUri }]
      },
      'ses-sync-wt': {
        summary: 'Worktree Session',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastModifiedTime: '2026-12-01T11:00:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: linkedUri }]
      },
      'ses-archived-native': {
        summary: 'Native Archived Ghost',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastModifiedTime: '2026-12-01T07:00:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: mainUri }]
      }
    };

    harness = createMockHostHarness({
      document: doc,
      onRpc: (method, params) => {
        rpcCalls.push({ method, params });
        if (method === 'GetAllCascadeTrajectories') {
          return { trajectorySummaries: trajSummaries };
        }
        if (method === 'product.v1.ConversationService/ListConversations') {
          return {
            conversations: nativeConvs.filter((c) => params?.includeArchived || !c.annotations?.archived)
          };
        }
        if (method === 'product.v1.ConversationService/CreateConversation') {
          const cid = `native-created-${rpcCalls.length}`;
          nativeConvs.unshift({
            id: cid,
            metadata: { createTime: '2026-12-01T12:00:00Z', projectId: params.projectId },
            annotations: { title: params.title || '', pinned: false, archived: false },
            state: { summary: '', runState: 'RUN_STATE_RUNNING', updateTime: '2026-12-01T12:00:00Z' }
          });
          trajSummaries[cid] = {
            summary: '',
            status: 'CASCADE_RUN_STATUS_RUNNING',
            lastModifiedTime: '2026-12-01T12:00:00Z',
            workspaces: [{ workspaceFolderAbsoluteUri: mainUri }]
          };
          return { conversation: { id: cid, metadata: { projectId: params.projectId } } };
        }
        if (method === 'product.v1.ConversationService/UpdateConversation') {
          const target = nativeConvs.find((c) => c.id === params.conversationId);
          if (target && params.annotations) {
            target.annotations = { ...target.annotations, ...params.annotations };
          }
          return { conversation: target || { id: params.conversationId } };
        }
        if (method === 'product.v1.ConversationService/DeleteConversation') {
          const idx = nativeConvs.findIndex((c) => c.id === params.conversationId);
          if (idx >= 0) nativeConvs.splice(idx, 1);
          return {};
        }
        if (method === 'SendUserCascadeMessage') {
          return { ok: true };
        }
        return { ok: true };
      }
    });

    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const sr = (await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;
    let getSidebarSnapshot = null;
    await harness.rendererHost.mountPlugin('test.sidebar.snap', {
      mount(ctx) {
        getSidebarSnapshot = () => ctx.services.call('sidebar', 'getSnapshot', []);
      }
    });

    // 1. Native sync: archived ghost from GetAllCascadeTrajectories must NOT appear when ConversationService is active
    await waitFor(() => sr.querySelector('[data-node-type="session"][data-session-id="ses-sync-1"]'));
    assert.equal(
      sr.querySelector('[data-node-type="session"][data-session-id="ses-archived-native"]'),
      null,
      'Native-archived conversation omitted by ConversationService must not appear in enhanced sidebar'
    );

    // 2. Multi-worktree card hierarchy (Fig 3): main worktree has home icon & relative time
    const projWrap = sr.querySelector('.agy-sb-project-wrap[data-multi-worktree="true"]');
    assert.ok(projWrap, 'Multi-worktree project must unify worktrees under one project node');
    assert.ok(projWrap.querySelector('.agy-sb-wt-home-icon'), 'Main worktree must display home icon');
    assert.ok(projWrap.querySelector('[data-role="worktree-time"]'), 'Worktree row must display latest activity time');

    // 3. Session hover menu aligned with Fig 1 (Rename, Pin, Mark unread, Copy submenu, Split submenu, Archive, Delete)
    const sesRow = sr.querySelector('[data-node-type="session"][data-session-id="ses-sync-1"]');
    assert.ok(sesRow.querySelector('button[data-action="toggle-archive-session"]'), 'Quick archive button present on session row');
    assert.ok(sesRow.querySelector('button[data-action="toggle-pin-session"]'), 'Quick pin button present on session row');
    sesRow.querySelector('button[data-action="session-menu"]').click();

    const sesMenuRoot = await waitFor(() => getMenuRoot(doc));
    const sesMenu = sesMenuRoot.querySelector('.agy-sb-menu[data-menu-type="session"]');
    assert.ok(sesMenu, 'Session menu must mount in top-level flyout portal');
    assert.equal(sr.querySelector('.agy-sb-session-wrap .agy-sb-menu'), null, 'Session menu must not expand inline inside sidebar tree');
    const sesActions = Array.from(sesMenuRoot.querySelectorAll('button[data-action]')).map((b) => b.getAttribute('data-action'));
    for (const expectedAction of [
      'rename-session',
      'pin-session',
      'toggle-unread-session',
      'session-copy-submenu',
      'copy-session-title',
      'copy-session-id',
      'copy-session-project-name',
      'session-split-submenu',
      'split-session-right',
      'split-session-new-window',
      'archive-session',
      'delete-session'
    ]) {
      assert.ok(sesActions.includes(expectedAction), `Session menu must include ${expectedAction}`);
    }

    // Exercise Copy Session ID via cascading submenu
    sesMenu.querySelector('button[data-action="session-copy-submenu"]').click();
    const copySubmenu = sesMenuRoot.querySelector('.agy-sb-submenu[data-submenu-open="true"]');
    assert.ok(copySubmenu, 'Clicking copy submenu must open right-hand cascading submenu');
    copySubmenu.querySelector('button[data-action="copy-session-id"]').click();
    await waitFor(() => sr.querySelector('.agy-sb-banner[data-banner="toast"]')?.textContent?.includes('ses-sync-1'));
    const snapAfterCopy = await getSidebarSnapshot();
    assert.equal(snapAfterCopy.lastCopiedText, 'ses-sync-1');

    // Exercise Mark Unread
    sr.querySelector('[data-node-type="session"][data-session-id="ses-sync-1"] button[data-action="session-menu"]').click();
    const sesMenu2 = await waitFor(() => getOpenMenu(doc));
    sesMenu2.querySelector('button[data-action="toggle-unread-session"]').click();
    await waitFor(() => sr.querySelector('[data-node-type="session"][data-session-id="ses-sync-1"] [data-unread="true"]'));

    // Exercise Rename Session -> syncs to ConversationService/UpdateConversation
    sr.querySelector('[data-node-type="session"][data-session-id="ses-sync-1"] button[data-action="session-menu"]').click();
    const sesMenu3 = await waitFor(() => getOpenMenu(doc));
    sesMenu3.querySelector('button[data-action="rename-session"]').click();
    const renameInput = await waitFor(() => sr.querySelector('[data-dialog="rename-session"] input[data-field="session-title"]'));
    renameInput.value = '重命名后的会话标题';
    sr.querySelector('[data-dialog="rename-session"] button[data-action="confirm-rename-session"]').click();
    await waitFor(() => rpcCalls.some((c) => c.method === 'product.v1.ConversationService/UpdateConversation' && c.params?.annotations?.title === '重命名后的会话标题'));

    // 4. Project hover menu top-4 order strictly aligned with Fig 2
    sr.querySelector('.agy-sb-project-wrap[data-multi-worktree="true"] [data-node-type="project"] button[data-action="project-menu"]').click();
    const projMenu = await waitFor(() => getOpenMenu(doc));
    const top4ProjActions = Array.from(projMenu.querySelectorAll('button[data-action]')).slice(0, 4).map((b) => b.getAttribute('data-action'));
    assert.deepEqual(
      top4ProjActions,
      ['copy-project-name', 'project-config', 'reveal-in-finder', 'delete-project'],
      'Project menu top 4 actions must match native menu order (Fig 2)'
    );

    // 5. Multi-worktree project header omits '+', while creating a new session under main worktree binds nativeProjectId via CreateConversation AND preserves composer image attachments (even image-only!)
    assert.equal(
      sr.querySelector('.agy-sb-project-wrap[data-multi-worktree="true"] [data-node-type="project"] button[data-action="new-project-session"]'),
      null,
      'Multi-worktree project header row must not expose new-project-session'
    );
    const mainWtNewBtn = sr.querySelector('.agy-sb-project-wrap[data-multi-worktree="true"] [data-node-type="worktree"] button[data-action="new-worktree-session"]');
    assert.ok(mainWtNewBtn, 'Main worktree row must expose new-worktree-session');
    mainWtNewBtn.click();
    await waitFor(() => sr.querySelector('[data-draft="true"]'));
    editorEl.textContent = ''; // Image-only submission must succeed with DOM previewImg!
    sendBtnEl.click();

    await waitFor(() => rpcCalls.some((c) => c.method === 'product.v1.ConversationService/CreateConversation'));
    const createCall = rpcCalls.find((c) => c.method === 'product.v1.ConversationService/CreateConversation');
    assert.equal(createCall.params.projectId, nativeProjectUuid, 'New session must pass native projectId to CreateConversation so it appears in native view');

    await waitFor(() => rpcCalls.some((c) => c.method === 'SendUserCascadeMessage'));
    const sendCall = rpcCalls.find((c) => c.method === 'SendUserCascadeMessage');
    assert.equal(Array.isArray(sendCall.params.images), true, 'SendUserCascadeMessage must include images array');
    assert.equal(sendCall.params.images.length, 1);
    assert.equal(sendCall.params.images[0].mimeType, 'image/png');
    assert.equal(sendCall.params.images[0].inlineData, sampleBase64);

    await harness.rendererHost.disposePlugin('test.sidebar.snap');
    await harness.unloadPlugin('agy-daddy.sidebar');
    harness.assertCleanDispose('agy-daddy.sidebar');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});

test('worktree i18n switching & fallback, side-channel ghost filtering, relative-time ticking, and opaque hover action bar', async () => {
  const { resolveTranslation, normalizeLocaleTag } = require(path.join(PLUGIN_DIR, 'src', 'renderer.js'));
  const { SHADOW_CSS } = require(path.join(PLUGIN_DIR, 'src', 'styles.js'));
  const zhDict = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'locales', 'zh-CN.json'), 'utf8'));
  const enDict = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'locales', 'en.json'), 'utf8'));

  // 1. Verify zh-CN worktree strings are localized (no untranslated English "Worktree" or "bare 仓库")
  const wtZhKeys = [
    'search.placeholder',
    'action.refreshWorktrees',
    'action.newWorktree',
    'action.removeWorktree',
    'action.pruneWorktrees',
    'action.openNewWindow',
    'wt.bareBadge',
    'wt.countBadge',
    'dialog.newWorktreeTitle',
    'confirm.removeWorktree',
    'aria.worktreeActions',
    'error.crossContainer',
    'error.worktreeBare',
    'error.worktreeLocked',
    'error.worktreeHasRunning',
    'error.worktreeAddFailed',
    'error.worktreeRemoveFailed',
    'error.worktreePruneFailed',
    'error.cannotRemoveMainWorktree'
  ];
  for (const key of wtZhKeys) {
    assert.equal(/worktree|bare/i.test(zhDict[key]), false, `zh-CN key ${key} must be localized: ${zhDict[key]}`);
  }

  // Fallback verification: unsupported locale -> en; missing key -> key literal
  assert.equal(normalizeLocaleTag('fr-FR'), 'en', 'Unsupported locale must fall back to English');
  assert.equal(resolveTranslation('fr-FR', 'action.newWorktree'), enDict['action.newWorktree']);
  assert.equal(resolveTranslation('zh-CN', 'action.newWorktree'), zhDict['action.newWorktree']);
  assert.equal(resolveTranslation('zh-CN', 'wt.detachedHead', { commit: 'abc1234' }), '游离 HEAD @ abc1234');
  assert.equal(resolveTranslation('en-US', 'wt.detachedHead', { commit: 'abc1234' }), 'detached @ abc1234');
  assert.equal(resolveTranslation('zh-CN', 'nonexistent.worktree.key'), 'nonexistent.worktree.key');

  // 2. Verify opaque hover action bar CSS (prevents underlying text bleed-through)
  assert.match(SHADOW_CSS, /\.agy-sb-row-actions\s*\{[\s\S]*?background-color:\s*var\(--sidebar,/);
  assert.match(SHADOW_CSS, /\.agy-sb-row-actions\s*\{[\s\S]*?z-index:\s*2;/);
  assert.match(SHADOW_CSS, /\.agy-sb-row-actions\s*\{[\s\S]*?box-shadow:\s*-10px 0 10px -2px var\(--sidebar,/);
  assert.match(SHADOW_CSS, /\.agy-sb-row\[data-active="true"\] \.agy-sb-row-actions\s*\{[\s\S]*?background-color:\s*var\(--sidebar,/);

  // 3. End-to-end mount: live i18n switching, side-channel ghost filtering, metadata updateTime isolation, & relative time refresh
  const tempRepos = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-i18n-ghost-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  let harness = null;

  try {
    const { mainRepo, linkedWt } = initGitRepoWithWorktree(tempRepos);
    const mainUri = url.pathToFileURL(mainRepo).href;
    const featUri = url.pathToFileURL(linkedWt).href;
    const nowIso = new Date().toISOString();
    const twoHoursAgoIso = new Date(Date.now() - 2 * 3600 * 1000).toISOString();

    const trajectories = {
      'ses-fresh': {
        summary: 'Fresh Session',
        status: 'CASCADE_RUN_STATUS_IDLE',
        stepCount: 4,
        lastModifiedTime: nowIso,
        workspaces: [{ workspaceFolderAbsoluteUri: mainUri }]
      },
      'ses-old-pinned': {
        summary: 'Old Pinned Session',
        status: 'CASCADE_RUN_STATUS_IDLE',
        stepCount: 8,
        lastModifiedTime: twoHoursAgoIso,
        workspaces: [{ workspaceFolderAbsoluteUri: featUri }]
      },
      'ses-side-btw': {
        summary: 'Side Question Ghost',
        status: 'CASCADE_RUN_STATUS_IDLE',
        stepCount: 2,
        trajectoryType: 'CORTEX_TRAJECTORY_TYPE_SIDE_QUESTION',
        lastModifiedTime: nowIso,
        workspaces: [{ workspaceFolderAbsoluteUri: mainUri }]
      },
      'ses-side-tag': {
        summary: 'Tagged Side Ghost',
        status: 'CASCADE_RUN_STATUS_IDLE',
        stepCount: 2,
        lastModifiedTime: nowIso,
        workspaces: [{ workspaceFolderAbsoluteUri: mainUri }]
      },
      'ses-side-root': {
        summary: 'Root Linked Side Ghost',
        status: 'CASCADE_RUN_STATUS_IDLE',
        stepCount: 2,
        lastModifiedTime: nowIso,
        workspaces: [{ workspaceFolderAbsoluteUri: featUri }]
      }
    };

    const nativeConversations = [
      {
        id: 'ses-fresh',
        metadata: { createTime: nowIso },
        state: { updateTime: nowIso, summary: 'Fresh Session' },
        annotations: { title: 'Fresh Session' }
      },
      {
        id: 'ses-old-pinned',
        metadata: { createTime: twoHoursAgoIso },
        // Metadata updateTime bumped to NOW (e.g. pin/rename) while trajectory lastModifiedTime is 2 hours ago
        state: { updateTime: nowIso, summary: 'Old Pinned Session' },
        annotations: { title: 'Old Pinned Session', pinned: true }
      },
      {
        id: 'ses-side-btw',
        metadata: { createTime: nowIso },
        state: { updateTime: nowIso, summary: 'Side Question Ghost' }
      },
      {
        id: 'ses-side-tag',
        metadata: { createTime: nowIso, tags: ['side-chat'] },
        state: { updateTime: nowIso, summary: 'Tagged Side Ghost' }
      },
      {
        id: 'ses-side-root',
        metadata: { createTime: nowIso, rootConversationId: 'ses-old-pinned' },
        state: { updateTime: nowIso, summary: 'Root Linked Side Ghost' }
      }
    ];

    const { doc, aside } = seedSidebarDocument([
      { cascadeId: 'ses-fresh', title: 'Fresh Session' },
      { cascadeId: 'ses-old-pinned', title: 'Old Pinned Session' }
    ]);

    harness = createMockHostHarness({
      document: doc,
      onRpc: (method) => {
        if (method === 'GetAllCascadeTrajectories') return { trajectorySummaries: trajectories };
        if (method === 'product.v1.ConversationService/ListConversations') return { conversations: nativeConversations };
        return { ok: true };
      }
    });
    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const sr = (await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;
    let sidebarApi = null;
    await harness.rendererHost.mountPlugin('test.sidebar.i18n-tick', {
      mount(ctx) {
        sidebarApi = {
          refreshRelativeTimeLabels: (ms) => ctx.services.call('sidebar', 'refreshRelativeTimeLabels', [ms]),
          getSnapshot: () => ctx.services.call('sidebar', 'getSnapshot', []),
          setLocale: (val) => ctx.state.set('state:host.locale@1', val)
        };
      }
    });

    await waitFor(() => sr.querySelector('[data-node-type="session"][data-session-id="ses-fresh"]'));

    // A. Side-channel ghost sessions MUST NOT appear in enhanced view
    assert.equal(sr.querySelector('[data-node-type="session"][data-session-id="ses-side-btw"]'), null, 'SIDE_QUESTION ghost must be hidden');
    assert.equal(sr.querySelector('[data-node-type="session"][data-session-id="ses-side-tag"]'), null, 'Tagged side-chat ghost must be hidden');
    assert.equal(sr.querySelector('[data-node-type="session"][data-session-id="ses-side-root"]'), null, 'rootConversationId side ghost must be hidden');
    const renderedSessionIds = Array.from(new Set(
      Array.from(sr.querySelectorAll('[data-node-type="session"]')).map((el) => el.getAttribute('data-session-id'))
    )).sort();
    assert.deepEqual(renderedSessionIds, ['ses-fresh', 'ses-old-pinned'], 'Only the 2 real user sessions should render');

    // B. Metadata updateTime bump must NOT reset 2-hour-old session to "刚刚"
    const oldRow = sr.querySelector('[data-node-type="session"][data-session-id="ses-old-pinned"]');
    const oldTimeEl = oldRow?.querySelector('[data-role="session-time"]');
    assert.ok(oldTimeEl, 'Old session must render relative time');
    assert.equal(oldTimeEl.textContent, '2小时前', 'Idle metadata touch must not reset session time to 刚刚');

    // C. Relative time label ticks smoothly from "刚刚" -> "2分钟前" without needing fingerprint change
    const freshRow = sr.querySelector('[data-node-type="session"][data-session-id="ses-fresh"]');
    const freshTimeEl = freshRow?.querySelector('[data-role="session-time"]');
    assert.ok(freshTimeEl, 'Fresh session must render relative time');
    assert.equal(freshTimeEl.textContent, '刚刚');
    assert.equal(freshTimeEl.getAttribute('data-timestamp'), nowIso);
    const plus2Min = Date.parse(nowIso) + 2 * 60 * 1000 + 5000;
    await sidebarApi.refreshRelativeTimeLabels(plus2Min);
    assert.equal(freshTimeEl.textContent, '2分钟前', 'refreshRelativeTimeLabels must advance 刚刚 -> 2分钟前');

    // D. Worktree i18n in zh-CN and runtime switch to en -> back to zh-CN
    sr.querySelector('button[data-action="customize-sidebar"]').click();
    const refBtn = await waitFor(() => sr.querySelector('[data-popover="customize-sidebar"] button[data-action="refresh-worktrees"]'));
    assert.equal(refBtn.getAttribute('aria-label'), zhDict['action.refreshWorktrees']);
    assert.equal(refBtn.textContent, zhDict['action.refreshWorktrees']);
    sr.querySelector('button[data-action="customize-sidebar"]').click();
    const featWtRow = Array.from(sr.querySelectorAll('[data-node-type="worktree"]'))
      .find((r) => r.getAttribute('data-worktree-branch') === 'feat/alpha');
    assert.ok(featWtRow, 'Feature worktree row must exist');
    featWtRow.querySelector('button[data-action="worktree-menu"]').click();
    const wtMenuZh = await waitFor(() => getOpenMenu(doc));
    assert.equal(wtMenuZh.querySelector('button[data-action="remove-worktree"]')?.textContent, zhDict['action.removeWorktree']);

    // Switch host locale to English -> worktree toolbar & menu update dynamically
    sidebarApi.setLocale({ lang: 'en', bcp47: 'en-US', locale: 'en-US' });
    await waitFor(() => sr.querySelector('button[data-action="new-group"]')?.getAttribute('aria-label') === enDict['action.newGroup']);
    assert.equal(sr.querySelector('button[data-action="new-group"]')?.querySelector('.agy-sb-tooltip')?.textContent, enDict['action.newGroup']);
    const wtMenuEn = getOpenMenu(doc);
    assert.equal(wtMenuEn.querySelector('button[data-action="remove-worktree"]')?.textContent, enDict['action.removeWorktree']);
    await sidebarApi.refreshRelativeTimeLabels(plus2Min);
    const freshRowEn = sr.querySelector('[data-node-type="session"][data-session-id="ses-fresh"]');
    assert.equal(
      freshRowEn?.querySelector('[data-role="session-time"]')?.textContent,
      '2m',
      'English locale relative time must show 2m'
    );

    // Switch to unsupported locale -> falls back to English
    sidebarApi.setLocale({ lang: 'de-DE', bcp47: 'de-DE', locale: 'de-DE' });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(sr.querySelector('button[data-action="new-group"]')?.getAttribute('aria-label'), enDict['action.newGroup']);

    // Switch back to zh-CN
    sidebarApi.setLocale({ lang: 'zh-CN', bcp47: 'zh-CN', locale: 'zh-CN' });
    await waitFor(() => sr.querySelector('button[data-action="new-group"]')?.getAttribute('aria-label') === zhDict['action.newGroup']);
    assert.equal(sr.querySelector('button[data-action="new-group"]')?.querySelector('.agy-sb-tooltip')?.textContent, zhDict['action.newGroup']);
    assert.equal(
      getOpenMenu(doc)?.querySelector('button[data-action="remove-worktree"]')?.textContent,
      zhDict['action.removeWorktree']
    );

    await harness.rendererHost.disposePlugin('test.sidebar.i18n-tick');
    await harness.unloadPlugin('agy-daddy.sidebar');
    harness.assertCleanDispose('agy-daddy.sidebar');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});

test('bidirectional archive/delete sync: not_found does not poison ConversationService, failure rolls back, native unarchive & concurrent delete stay consistent', async () => {
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sidebar-sync-'));
  let harness = null;

  try {
    const repoDir = path.join(tempDir, 'sync-repo');
    fs.mkdirSync(repoDir, { recursive: true });
    const repoUri = `file://${repoDir}`;

    const { doc, aside } = seedSidebarDocument([
      { cascadeId: 'ses-a', title: 'Session A' },
      { cascadeId: 'ses-b', title: 'Session B' }
    ]);

    let failNextArchive = false;
    const rpcCalls = [];
    const nativeConvs = [
      {
        id: 'ses-a',
        metadata: { createTime: '2026-12-01T08:00:00Z' },
        annotations: { title: 'Session A', pinned: false, archived: false },
        state: { summary: 'Session A', runState: 'RUN_STATE_IDLE', updateTime: '2026-12-01T10:00:00Z' }
      },
      {
        id: 'ses-b',
        metadata: { createTime: '2026-12-01T08:05:00Z' },
        annotations: { title: 'Session B', pinned: false, archived: false },
        state: { summary: 'Session B', runState: 'RUN_STATE_RUNNING', updateTime: '2026-12-01T10:05:00Z' }
      }
    ];
    const trajSummaries = {
      'ses-a': { summary: 'Session A', status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: '2026-12-01T10:00:00Z', workspaces: [{ workspaceFolderAbsoluteUri: repoUri }] },
      'ses-b': { summary: 'Session B', status: 'CASCADE_RUN_STATUS_RUNNING', lastModifiedTime: '2026-12-01T10:05:00Z', workspaces: [{ workspaceFolderAbsoluteUri: repoUri }] }
    };

    harness = createMockHostHarness({
      document: doc,
      onRpc: (method, params) => {
        rpcCalls.push({ method, params });
        if (method === 'GetAllCascadeTrajectories') {
          return { trajectorySummaries: trajSummaries };
        }
        if (method === 'product.v1.ConversationService/ListConversations') {
          return {
            conversations: nativeConvs.filter((c) => params?.includeArchived || !c.annotations?.archived)
          };
        }
        if (method === 'product.v1.ConversationService/UpdateConversation') {
          if (failNextArchive) {
            throw new Error('HTTP 500: internal server error');
          }
          const target = nativeConvs.find((c) => c.id === params.conversationId);
          if (!target) {
            throw new Error(`HTTP 404: {"code":"not_found","message":"not_found: conversation ${params.conversationId} not found"}`);
          }
          target.annotations = { ...target.annotations, ...(params.annotations || {}) };
          return { conversation: target };
        }
        if (method === 'product.v1.ConversationService/DeleteConversation') {
          const idx = nativeConvs.findIndex((c) => c.id === params.conversationId);
          if (idx < 0) {
            throw new Error(`HTTP 404: {"code":"not_found","message":"not_found: conversation ${params.conversationId} not found"}`);
          }
          nativeConvs.splice(idx, 1);
          delete trajSummaries[params.conversationId];
          return {};
        }
        if (method === 'CancelCascadeInvocation') {
          return { ok: true };
        }
        return { ok: true };
      }
    });

    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const token = harness.bridge.getPluginToken('agy-daddy.sidebar');
    const callBridge = async (subPath, body) => {
      const resp = await fetch(`http://127.0.0.1:${port}/plugins/agy-daddy.sidebar${subPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-AGY-Plugin-Token': token },
        body: JSON.stringify(body || {})
      });
      return resp.json();
    };

    const sr = (await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;
    await waitFor(() => sr.querySelector('[data-node-type="session"][data-session-id="ses-a"]'));

    // 1. A single conversation-level HTTP 404 not_found must NOT poison ConversationService
    const ghostDel = await callBridge('/session/delete', { cascadeId: 'already-gone-id' });
    assert.equal(ghostDel.ok, true, 'Concurrent delete on already-missing conversation must succeed idempotently');
    assert.equal(ghostDel.alreadyDeletedOnHost, true);

    // 2. Archive failure must NOT diverge local state and must surface error toast in UI
    failNextArchive = true;
    const rowABeforeFail = sr.querySelector('[data-node-type="session"][data-session-id="ses-a"]');
    rowABeforeFail.querySelector('button[data-action="toggle-archive-session"]').click();
    await waitFor(() => sr.querySelector('.agy-sb-banner[data-banner="toast"]'));
    assert.equal(nativeConvs.find((c) => c.id === 'ses-a').annotations.archived, false);
    const bootAfterFail = await callBridge('/bootstrap', {});
    assert.equal(bootAfterFail.sessions.some((s) => s.cascadeId === 'ses-a'), true, 'Failed archive must keep session visible in enhanced view');
    failNextArchive = false;

    // 3. Archive in Enhanced View succeeds -> syncs to native ConversationService AND hides in enhanced view
    const rowA = sr.querySelector('[data-node-type="session"][data-session-id="ses-a"]');
    rowA.querySelector('button[data-action="toggle-archive-session"]').click();
    await waitFor(() => !sr.querySelector('[data-node-type="session"][data-session-id="ses-a"]'));
    assert.equal(nativeConvs.find((c) => c.id === 'ses-a').annotations.archived, true, 'Native conversation must be archived');

    // 4. Native View unarchives ses-a -> switching back to Enhanced View reconciles & clears local archivedSessions
    nativeConvs.find((c) => c.id === 'ses-a').annotations.archived = false;
    await harness.hostApi?.commands?.execute?.('sidebar.toggle-view', ['native']);
    await harness.hostApi?.commands?.execute?.('sidebar.toggle-view', ['enhanced']);
    await waitFor(() => sr.querySelector('[data-node-type="session"][data-session-id="ses-a"]'));
    const bootAfterNativeUnarch = await callBridge('/bootstrap', { includeArchived: true });
    assert.equal(Boolean(bootAfterNativeUnarch.archivedSessions?.['ses-a']), false, 'Stale local archivedSessions entry must be cleared after native unarchive');

    // 5. Delete running session ses-b -> cancels first, calls DeleteConversation, removes from both views
    const rowB = sr.querySelector('[data-node-type="session"][data-session-id="ses-b"]');
    rowB.querySelector('button[data-action="session-menu"]').click();
    const menuB = await waitFor(() => getOpenMenu(doc));
    menuB.querySelector('button[data-action="delete-session"]').click();
    await waitFor(() => !sr.querySelector('[data-node-type="session"][data-session-id="ses-b"]'));
    assert.equal(rpcCalls.some((c) => c.method === 'CancelCascadeInvocation' && c.params?.cascadeId === 'ses-b'), true);
    assert.equal(rpcCalls.some((c) => c.method === 'product.v1.ConversationService/DeleteConversation' && c.params?.conversationId === 'ses-b'), true);
    assert.equal(nativeConvs.some((c) => c.id === 'ses-b'), false);

    await harness.unloadPlugin('agy-daddy.sidebar');
    harness.assertCleanDispose('agy-daddy.sidebar');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('legacy host archive fallback preserves existing annotations via UpdateConversationAnnotations', async () => {
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sidebar-legacy-arch-'));
  let harness = null;

  try {
    const repoDir = path.join(tempDir, 'legacy-repo');
    fs.mkdirSync(repoDir, { recursive: true });
    const repoUri = `file://${repoDir}`;
    const { doc } = seedSidebarDocument([
      { cascadeId: 'ses-legacy-1', title: 'Keep My Title' }
    ]);

    const rpcCalls = [];
    harness = createMockHostHarness({
      document: doc,
      onRpc: (method, params) => {
        rpcCalls.push({ method, params });
        if (method.startsWith('product.v1.ConversationService/')) {
          throw new Error('RPC_METHOD_BLOCKED: unimplemented');
        }
        if (method === 'GetAllCascadeTrajectories') {
          return {
            trajectorySummaries: {
              'ses-legacy-1': {
                summary: 'Keep My Title',
                annotations: { title: 'Keep My Title' },
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: '2026-12-01T10:00:00Z',
                workspaces: [{ workspaceFolderAbsoluteUri: repoUri }]
              }
            }
          };
        }
        if (method === 'UpdateConversationAnnotations') {
          return {};
        }
        return { ok: true };
      }
    });

    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const token = harness.bridge.getPluginToken('agy-daddy.sidebar');
    const callBridge = async (subPath, body) => {
      const resp = await fetch(`http://127.0.0.1:${port}/plugins/agy-daddy.sidebar${subPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-AGY-Plugin-Token': token },
        body: JSON.stringify(body || {})
      });
      return resp.json();
    };

    await callBridge('/bootstrap', {});
    const archRes = await callBridge('/session/archive', { cascadeId: 'ses-legacy-1', archived: true });
    assert.equal(archRes.ok, true);
    assert.equal(archRes.nativeSynced, true);
    const annCall = rpcCalls.find((c) => c.method === 'UpdateConversationAnnotations');
    assert.ok(annCall, 'Legacy host must fall back to UpdateConversationAnnotations');
    assert.equal(annCall.params.annotations.archived, true);
    assert.equal(annCall.params.annotations.title, 'Keep My Title', 'Fallback must preserve existing title annotation');

    await harness.unloadPlugin('agy-daddy.sidebar');
    harness.assertCleanDispose('agy-daddy.sidebar');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('New Project modal: native folder picker & inline directory browser for local path selection', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-local-browse-'));
  const realRoot = realPath(tempRoot);
  const alphaDir = path.join(realRoot, 'alpha-repo');
  const betaDir = path.join(realRoot, 'beta-workspace');
  const nestedDir = path.join(betaDir, 'nested-app');
  const hiddenDir = path.join(realRoot, '.secret-dir');
  fs.mkdirSync(path.join(alphaDir, '.git'), { recursive: true });
  fs.mkdirSync(nestedDir, { recursive: true });
  fs.mkdirSync(hiddenDir, { recursive: true });

  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  const prevDialogRes = process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT;
  let harness = null;

  try {
    const { doc, aside } = seedSidebarDocument([
      { cascadeId: 'ses-lb-1', title: 'Local Browse Session' }
    ]);
    harness = createMockHostHarness({
      document: doc,
      onRpc: (method) => {
        if (method === 'GetAllCascadeTrajectories') {
          return {
            trajectorySummaries: {
              'ses-lb-1': {
                summary: 'Local Browse Session',
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: '2026-12-01T12:00:00Z',
                workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(alphaDir).href }]
              }
            }
          };
        }
        return { ok: true };
      }
    });
    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const sr = (await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;
    const newProjBtn = await waitFor(() => sr.querySelector('button[data-action="new-project"]'));
    newProjBtn.click();

    const modalHost = await waitFor(() => doc.getElementById('agy-sidebar-modal-root'));
    const getDlg = () => modalHost.shadowRoot.querySelector('[data-dialog="new-project"]');
    await waitFor(() => getDlg());

    // 1. Native picker cancel leaves input empty and error hidden
    process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT = '__CANCEL__';
    getDlg().querySelector('button[data-action="local-pick-dir"]').click();
    await waitFor(() => {
      const btn = getDlg().querySelector('button[data-action="local-pick-dir"]');
      return btn && !btn.disabled ? btn : null;
    });
    assert.equal(getDlg().querySelector('input[data-field="project-path"]').value, '');
    assert.equal(getDlg().querySelector('.agy-sb-field-error').hidden, true);

    // 2. Native picker forbidden system root reports error without setting path
    process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT = '/etc';
    getDlg().querySelector('button[data-action="local-pick-dir"]').click();
    const errEl = await waitFor(() => {
      const e = getDlg().querySelector('.agy-sb-field-error');
      return e && !e.hidden ? e : null;
    });
    assert.ok(errEl.textContent.length > 0);
    assert.equal(getDlg().querySelector('input[data-field="project-path"]').value, '');

    // 3. Native picker valid folder populates project-path
    process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT = realRoot;
    getDlg().querySelector('button[data-action="local-pick-dir"]').click();
    await waitFor(() => getDlg().querySelector('input[data-field="project-path"]').value === realRoot);

    // 4. Native picker unavailable automatically falls back to inline folder browser
    process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT = '__UNAVAILABLE__';
    getDlg().querySelector('button[data-action="local-pick-dir"]').click();
    await waitFor(() => getDlg().querySelector('[data-role="local-browser"] [data-entry-name="alpha-repo"]'));

    const alphaItem = getDlg().querySelector('[data-role="local-browser"] [data-entry-name="alpha-repo"]');
    assert.match(alphaItem.textContent, /Git/, 'Git repo entry shows Git badge');
    assert.equal(getDlg().querySelector('[data-role="local-browser"] [data-entry-name=".secret-dir"]'), null, 'Hidden dir excluded by default');

    // 5. Show hidden toggle reveals dotfiles
    getDlg().querySelector('button[data-action="local-browse-hidden"]').click();
    await waitFor(() => getDlg().querySelector('[data-role="local-browser"] [data-entry-name=".secret-dir"]'));

    // 6. Click enter into beta-workspace -> up -> enter nested-app -> Use Current -> confirm
    const findEnterBtn = (targetPath) =>
      Array.from(getDlg().querySelectorAll('button[data-action="local-browse-enter"]'))
        .find((el) => el.getAttribute('data-entry-path') === targetPath) || null;

    const enterBetaBtn = findEnterBtn(betaDir);
    assert.ok(enterBetaBtn, 'Enter subfolder button rendered');
    enterBetaBtn.click();
    await waitFor(() => getDlg().querySelector('[data-role="local-browser"] [data-entry-name="nested-app"]'));

    getDlg().querySelector('button[data-action="local-browse-up"]').click();
    await waitFor(() => getDlg().querySelector('[data-role="local-browser"] [data-entry-name="beta-workspace"]'));

    findEnterBtn(betaDir).click();
    await waitFor(() => getDlg().querySelector('[data-role="local-browser"] [data-entry-name="nested-app"]'));

    findEnterBtn(nestedDir).click();
    await waitFor(() => getDlg().querySelector('.agy-sb-modal-browser-path')?.textContent === nestedDir);

    getDlg().querySelector('button[data-action="local-browse-select-current"]').click();
    assert.equal(getDlg().querySelector('[data-role="local-browser"]'), null);
    assert.equal(getDlg().querySelector('input[data-field="project-path"]').value, nestedDir);

    getDlg().querySelector('button[data-action="confirm-new-project"]').click();
    const createdRow = await waitFor(() =>
      Array.from(sr.querySelectorAll('[data-node-type="project"]')).find((el) => el.textContent.includes('nested-app'))
    );
    assert.ok(createdRow, 'Project created from browsed local directory appears in sidebar');
    assert.equal(doc.getElementById('agy-sidebar-modal-root'), null, 'Modal closes after creating browsed project');

    await harness.unloadPlugin('agy-daddy.sidebar');
    harness.assertCleanDispose('agy-daddy.sidebar');
  } finally {
    if (prevDialogRes === undefined) delete process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT;
    else process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT = prevDialogRes;
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('Task 1: unified session time display matches sorting timestamp exactly (including running & lastCompletedAt)', async () => {
  const { getLatestReplyTimestamp, getLatestReplyMs } = require(path.join(PLUGIN_DIR, 'src', 'renderer.js'));

  const runningNoPrior = {
    cascadeId: 'r-1',
    status: 'CASCADE_RUN_STATUS_RUNNING',
    isRunning: true,
    lastCompletedTime: null,
    lastModifiedTime: '2026-12-02T00:00:00Z',
    createdTime: '2026-12-01T23:30:00Z'
  };
  assert.equal(getLatestReplyTimestamp(runningNoPrior), '2026-12-01T23:30:00Z');
  assert.equal(getLatestReplyMs(runningNoPrior), Date.parse('2026-12-01T23:30:00Z'));

  const completedAtOnly = {
    cascadeId: 'c-1',
    status: 'CASCADE_RUN_STATUS_IDLE',
    isRunning: false,
    lastCompletedAt: '2026-12-01T22:00:00Z',
    lastModifiedTime: '2026-12-02T00:00:00Z',
    createdTime: '2026-12-01T20:00:00Z'
  };
  assert.equal(getLatestReplyTimestamp(completedAtOnly), '2026-12-01T22:00:00Z');
  assert.equal(getLatestReplyMs(completedAtOnly), Date.parse('2026-12-01T22:00:00Z'));

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-time-unify-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  let harness = null;

  try {
    const projDir = realPath(fs.mkdtempSync(path.join(tempRoot, 'proj-time-')));
    const now = Date.now();
    const isoAgo = (min) => new Date(now - min * 60 * 1000).toISOString();
    const sessionsObj = {
      'ses-top-completed': {
        summary: 'Completed 5m ago',
        status: 'CASCADE_RUN_STATUS_IDLE',
        stepCount: 4,
        createdTime: isoAgo(60),
        lastCompletedTime: isoAgo(5),
        lastModifiedTime: isoAgo(5),
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(projDir).href }]
      },
      'ses-mid-running': {
        summary: 'New Running 30m ago',
        status: 'CASCADE_RUN_STATUS_RUNNING',
        stepCount: 2,
        createdTime: isoAgo(30),
        lastModifiedTime: isoAgo(0),
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(projDir).href }]
      },
      'ses-bot-running-old-reply': {
        summary: 'Old Reply 120m ago Still Running',
        status: 'CASCADE_RUN_STATUS_RUNNING',
        stepCount: 6,
        createdTime: isoAgo(180),
        lastCompletedTime: isoAgo(120),
        lastModifiedTime: isoAgo(0),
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
    await harness.updatePluginSettings('agy-daddy.sidebar', { autoSortByLatestReply: true });
    await waitFor(() => sr.querySelectorAll('[data-node-type="session"]').length === 3);

    const rows = Array.from(sr.querySelectorAll('[data-node-type="session"]'));
    const orderedIds = rows.map((el) => el.getAttribute('data-session-id'));
    assert.deepEqual(orderedIds, ['ses-top-completed', 'ses-mid-running', 'ses-bot-running-old-reply']);

    const displayedMs = rows.map((el) => {
      const timeEl = el.querySelector('[data-role="session-time"]');
      assert.ok(timeEl, `Session ${el.getAttribute('data-session-id')} must render a time label`);
      return Date.parse(timeEl.getAttribute('data-timestamp') || '');
    });
    assert.ok(
      displayedMs[0] >= displayedMs[1] && displayedMs[1] >= displayedMs[2],
      `Displayed timestamps must be monotonically non-increasing with sort order, got: ${displayedMs.join(', ')}`
    );
    // The running session with no prior completion must NOT display live lastModifiedTime ("刚刚")
    const midLabel = rows[1].querySelector('[data-role="session-time"]')?.textContent || '';
    assert.notEqual(midLabel, '刚刚', 'Running session sorted by createdTime must not display streaming lastModifiedTime');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('Task 2: project collapse/expand works reliably across rapid toggles, active draft, and plugin reload', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-proj-collapse-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  let harness = null;

  try {
    const dirA = realPath(fs.mkdtempSync(path.join(tempRoot, 'proj-alpha-')));
    const dirB = realPath(fs.mkdtempSync(path.join(tempRoot, 'proj-beta-')));
    const sessionsObj = {
      'ses-a1': {
        summary: 'Alpha Session',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastCompletedTime: '2026-12-01T10:00:00Z',
        lastModifiedTime: '2026-12-01T10:00:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(dirA).href }]
      },
      'ses-b1': {
        summary: 'Beta Session',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastCompletedTime: '2026-12-01T11:00:00Z',
        lastModifiedTime: '2026-12-01T11:00:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(dirB).href }]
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
    await waitFor(() => sr.querySelectorAll('[data-node-type="project"]').length === 2);

    const findProjRow = (needle) =>
      Array.from(sr.querySelectorAll('[data-node-type="project"]')).find((el) => el.textContent.includes(needle));

    const rowA = findProjRow('proj-alpha-');
    const rowB = findProjRow('proj-beta-');
    assert.ok(rowA && rowB);
    const idA = rowA.getAttribute('data-project-id');
    const idB = rowB.getAttribute('data-project-id');

    // Rapidly collapse both Project A and Project B back-to-back
    rowA.click();
    findProjRow('proj-beta-').click();

    await waitFor(() => {
      const a = sr.querySelector(`[data-node-type="project"][data-project-id="${idA}"]`);
      const b = sr.querySelector(`[data-node-type="project"][data-project-id="${idB}"]`);
      return a?.getAttribute('data-collapsed') === 'true' && b?.getAttribute('data-collapsed') === 'true';
    });
    assert.equal(sr.querySelector('[data-node-type="session"][data-session-id="ses-a1"]'), null, 'Collapsed project A must hide its sessions');
    assert.equal(sr.querySelector('[data-node-type="session"][data-session-id="ses-b1"]'), null, 'Collapsed project B must hide its sessions');

    // Wait briefly to verify neither project bounces back open after async persistence
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(sr.querySelector(`[data-node-type="project"][data-project-id="${idA}"]`)?.getAttribute('data-collapsed'), 'true');
    assert.equal(sr.querySelector(`[data-node-type="project"][data-project-id="${idB}"]`)?.getAttribute('data-collapsed'), 'true');

    // Reload plugin -> both projects stay collapsed from disk
    await harness.unloadPlugin('agy-daddy.sidebar');
    await harness.loadAndRunPlugin(PLUGIN_DIR);
    const sr2 = (await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;
    await waitFor(() => sr2.querySelector(`[data-node-type="project"][data-project-id="${idA}"]`));
    assert.equal(sr2.querySelector(`[data-node-type="project"][data-project-id="${idA}"]`)?.getAttribute('data-collapsed'), 'true');
    assert.equal(sr2.querySelector(`[data-node-type="project"][data-project-id="${idB}"]`)?.getAttribute('data-collapsed'), 'true');

    // Expand Project A -> session becomes visible; start draft -> explicit click still collapses Project A
    sr2.querySelector(`[data-node-type="project"][data-project-id="${idA}"]`).click();
    await waitFor(() => sr2.querySelector('[data-node-type="session"][data-session-id="ses-a1"]'));
    sr2.querySelector(`[data-node-type="project"][data-project-id="${idA}"] button[data-action="new-project-session"]`).click();
    await waitFor(() => sr2.querySelector('[data-draft="true"]'));
    sr2.querySelector(`[data-node-type="project"][data-project-id="${idA}"]`).click();
    await waitFor(() => sr2.querySelector(`[data-node-type="project"][data-project-id="${idA}"]`)?.getAttribute('data-collapsed') === 'true');
    assert.equal(sr2.querySelector('[data-node-type="session"][data-session-id="ses-a1"]'), null);
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('Task 3: project archive skips redundant RPC fetches, shows non-blocking transition state, and restores UI on error', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-archive-fast-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  let harness = null;

  try {
    const dirOk = realPath(fs.mkdtempSync(path.join(tempRoot, 'proj-fast-')));
    const sessionsObj = {
      'ses-fast-1': {
        summary: 'Fast Archive Chat',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastCompletedTime: '2026-12-01T10:00:00Z',
        lastModifiedTime: '2026-12-01T10:00:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(dirOk).href }]
      }
    };

    let trajRpcCount = 0;
    const { doc, aside } = seedSidebarDocument([]);
    harness = createMockHostHarness({
      document: doc,
      onRpc: (method) => {
        if (method === 'GetAllCascadeTrajectories') {
          trajRpcCount += 1;
          return { trajectorySummaries: sessionsObj };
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
    const projRow = await waitFor(() => sr.querySelector('[data-node-type="project"]'));
    const projId = projRow.getAttribute('data-project-id');

    // Wait for initial bootstrap to settle, then record RPC count
    await new Promise((r) => setTimeout(r, 40));
    const rpcCountBeforeArchive = trajRpcCount;

    // Open menu and click Archive Project
    sr.querySelector(`[data-node-type="project"][data-project-id="${projId}"] button[data-action="project-menu"]`).click();
    const archiveBtn = await waitFor(() => getOpenMenu(doc)?.querySelector('button[data-action="archive-project"]'));
    archiveBtn.click();

    // Project moves to Archived section cleanly
    await waitFor(() => {
      const archCount = sr.querySelector('[data-node-type="archived-group"] .agy-sb-count')?.textContent;
      return archCount === '1';
    });
    assert.equal(
      trajRpcCount,
      rpcCountBeforeArchive,
      'Archiving a project must use fast orgOnly bootstrap without redundant GetAllCascadeTrajectories RPC fetches'
    );

    // Expand Archived and unarchive -> still 0 redundant RPC fetches
    sr.querySelector('[data-node-type="archived-group"]').click();
    await waitFor(() => sr.querySelector(`[data-section="archived-projects"] [data-node-type="project"][data-project-id="${projId}"]`));
    sr.querySelector(`[data-section="archived-projects"] [data-node-type="project"][data-project-id="${projId}"] button[data-action="project-menu"]`).click();
    const unarchiveBtn = await waitFor(() => getOpenMenu(doc)?.querySelector('button[data-action="unarchive-project"]'));
    unarchiveBtn.click();

    await waitFor(() => sr.querySelector('[data-node-type="archived-group"] .agy-sb-count')?.textContent === '0');
    assert.equal(
      trajRpcCount,
      rpcCountBeforeArchive,
      'Unarchiving a project must also avoid redundant GetAllCascadeTrajectories RPC fetches'
    );

    // Verify transition attribute + clean UI restoration when /org/project archive fails
    const { mount, dispose } = require(path.join(PLUGIN_DIR, 'src', 'renderer.js'));
    const { doc: failDoc, aside: failAside } = seedSidebarDocument([]);
    const prevGlobalDoc = globalThis.document;
    globalThis.document = failDoc;
    let resolveArchiveReq = null;
    const failBoot = {
      ok: true,
      version: 2,
      revision: 1,
      groups: [],
      projects: [{ id: 'proj-fail-1', name: 'Fail Project', rootPath: '/tmp/proj-fail-1', archived: false, pinned: false, worktrees: [] }],
      sessions: [],
      collapsedNodes: { projects: {}, worktrees: {} },
      pins: { sessions: [], projects: [], groups: [] },
      groupOrder: { pinned: [], normal: [] },
      projectOrder: {},
      sessionOrder: {},
      worktreeTombstones: {},
      archivedProjects: {},
      archivedProjectCount: 0
    };
    await mount({
      settings: { get: () => ({ viewMode: 'enhanced' }), onChange: () => () => {} },
      bridge: {
        post: (route) => {
          if (route === '/bootstrap') return Promise.resolve(failBoot);
          if (route === '/org/project') {
            return new Promise((resolve) => {
              resolveArchiveReq = resolve;
            });
          }
          return Promise.resolve({ ok: true });
        }
      },
      events: { on: () => () => {}, emit: () => {} },
      state: { set: () => {}, get: () => null, subscribe: () => () => {} },
      anchors: {
        query: (name) => (name === 'sidebar.root' ? failAside : null),
        observe: () => () => {}
      },
      services: { provide: () => () => {} }
    });

    try {
      const failRoot = await waitFor(() => failAside.querySelector('#agy-sidebar-enhanced-root'));
      const failSr = failRoot.shadowRoot;
      await waitFor(() => failSr.querySelector('[data-node-type="project"][data-project-id="proj-fail-1"]'));

      failSr.querySelector('[data-node-type="project"][data-project-id="proj-fail-1"] button[data-action="project-menu"]').click();
      getOpenMenu(failDoc).querySelector('button[data-action="archive-project"]').click();

      // While request is in flight: menu is closed, wrapper has data-archiving="archiving", badge shown
      const inFlightWrap = await waitFor(() => failSr.querySelector('.agy-sb-project-wrap[data-project-id="proj-fail-1"][data-archiving="archiving"]'));
      assert.ok(inFlightWrap, 'In-flight archive must apply data-archiving="archiving" transition state');
      assert.equal(getOpenMenu(failDoc), null, 'Context menu must close immediately on click');
      assert.ok(inFlightWrap.querySelector('[data-role="archiving-status"]'), 'Archiving progress label must render while in flight');

      // Reject/fail backend request -> UI must restore cleanly and display error banner
      resolveArchiveReq({ ok: false, statusCode: 500, error: 'ARCHIVE_PROJECT_FAILED' });
      await waitFor(() => {
        const w = failSr.querySelector('.agy-sb-project-wrap[data-project-id="proj-fail-1"]');
        return w && !w.getAttribute('data-archiving');
      });
      assert.equal(failSr.querySelector('[data-node-type="archived-group"] .agy-sb-count')?.textContent, '0');
      assert.ok(failSr.querySelector('[data-banner="toast"][data-tone="error"]'), 'Archive failure must display error feedback toast');
    } finally {
      dispose();
      globalThis.document = prevGlobalDoc;
    }
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('Task 4: auto-archive settings schema, interval matching, and uncommitted/unmerged Git safety guard', async () => {
  const { validateSettingsSchema } = require(path.join(HOST_ROOT, 'src', 'contracts', 'manifest-validator'));
  const schema = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'settings.schema.json'), 'utf8'));
  const schemaCheck = validateSettingsSchema(schema);
  assert.equal(schemaCheck.ok, true, `settings.schema.json must remain valid: ${(schemaCheck.errors || []).join('; ')}`);

  const enabledField = schema.fields.find((f) => f.key === 'autoArchiveEnabled');
  const intervalField = schema.fields.find((f) => f.key === 'autoArchiveIntervalDays');
  const cleanField = schema.fields.find((f) => f.key === 'autoArchiveOnlyCleanProjects');
  assert.ok(enabledField && enabledField.type === 'boolean' && enabledField.default === false);
  assert.ok(intervalField && intervalField.type === 'number' && intervalField.default === 14 && intervalField.min >= 1);
  assert.ok(cleanField && cleanField.type === 'boolean' && cleanField.default === true);

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-auto-archive-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  let harness = null;

  const initCleanGitRepo = (name) => {
    const dir = path.join(tempRoot, name);
    fs.mkdirSync(dir, { recursive: true });
    execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir, stdio: 'ignore' });
    fs.writeFileSync(path.join(dir, 'README.md'), `# ${name}\n`, 'utf8');
    execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
    return realPath(dir);
  };

  try {
    const recentCleanDir = initCleanGitRepo('proj-recent-clean');
    const staleCleanDir = initCleanGitRepo('proj-stale-clean');
    const staleDirtyDir = initCleanGitRepo('proj-stale-dirty');
    fs.writeFileSync(path.join(staleDirtyDir, 'uncommitted.txt'), 'wip\n', 'utf8');

    const staleUnmergedDir = initCleanGitRepo('proj-stale-unmerged');
    execFileSync('git', ['checkout', '-b', 'feat/unmerged'], { cwd: staleUnmergedDir, stdio: 'ignore' });
    fs.writeFileSync(path.join(staleUnmergedDir, 'feature.txt'), 'feat\n', 'utf8');
    execFileSync('git', ['add', '.'], { cwd: staleUnmergedDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'unmerged work'], { cwd: staleUnmergedDir, stdio: 'ignore' });

    const staleRunningDir = initCleanGitRepo('proj-stale-running');

    const nowMs = Date.now() + 10 * 24 * 60 * 60 * 1000;
    const daysAgoIso = (d) => new Date(nowMs - d * 24 * 60 * 60 * 1000).toISOString();

    const sessionsObj = {
      'ses-recent': {
        summary: 'Recent Clean',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastCompletedTime: daysAgoIso(2),
        lastModifiedTime: daysAgoIso(2),
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(recentCleanDir).href }]
      },
      'ses-stale-clean': {
        summary: 'Stale Clean',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastCompletedTime: daysAgoIso(10),
        lastModifiedTime: daysAgoIso(10),
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(staleCleanDir).href }]
      },
      'ses-stale-dirty': {
        summary: 'Stale Dirty',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastCompletedTime: daysAgoIso(10),
        lastModifiedTime: daysAgoIso(10),
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(staleDirtyDir).href }]
      },
      'ses-stale-unmerged': {
        summary: 'Stale Unmerged',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastCompletedTime: daysAgoIso(10),
        lastModifiedTime: daysAgoIso(10),
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(staleUnmergedDir).href }]
      },
      'ses-stale-running': {
        summary: 'Stale Running',
        status: 'CASCADE_RUN_STATUS_RUNNING',
        lastCompletedTime: daysAgoIso(10),
        lastModifiedTime: daysAgoIso(10),
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(staleRunningDir).href }]
      }
    };

    const { doc } = seedSidebarDocument([]);
    harness = createMockHostHarness({
      document: doc,
      onRpc: (method) => (method === 'GetAllCascadeTrajectories' ? { trajectorySummaries: sessionsObj } : { ok: true })
    });
    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const token = harness.bridge.getPluginToken('agy-daddy.sidebar');
    const callBridge = async (subPath, payload) => {
      const resp = await fetch(`http://127.0.0.1:${harness.bridge.port}/plugins/agy-daddy.sidebar${subPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-AGY-Plugin-Token': token },
        body: JSON.stringify(payload)
      });
      return resp.json();
    };

    const boot0 = await callBridge('/bootstrap', { refreshWorktrees: true });
    const projIdByDir = (dir) => boot0.projects.find((p) => p.rootPath === dir)?.id;
    const recentId = projIdByDir(recentCleanDir);
    const staleCleanId = projIdByDir(staleCleanDir);
    const staleDirtyId = projIdByDir(staleDirtyDir);
    const staleUnmergedId = projIdByDir(staleUnmergedDir);
    const staleRunningId = projIdByDir(staleRunningDir);
    assert.ok(recentId && staleCleanId && staleDirtyId && staleUnmergedId && staleRunningId);

    // 1. Default setting (autoArchiveEnabled: false) -> skips without archiving anything
    const disabledRun = await callBridge('/org/auto-archive/run', { nowMs });
    assert.equal(disabledRun.ok, true);
    assert.equal(disabledRun.skipped, true);
    assert.equal(disabledRun.reason, 'DISABLED');
    assert.deepEqual(disabledRun.archivedProjectIds, []);

    // 2. Enable auto-archive (7 days, onlyCleanProjects: true)
    await harness.updatePluginSettings('agy-daddy.sidebar', {
      autoArchiveEnabled: true,
      autoArchiveIntervalDays: 7,
      autoArchiveOnlyCleanProjects: true
    });
    const cleanOnlyRun = await callBridge('/org/auto-archive/run', { nowMs, force: true });
    assert.equal(cleanOnlyRun.ok, true);
    assert.deepEqual(
      cleanOnlyRun.archivedProjectIds,
      [staleCleanId],
      'Only stale clean project may be auto-archived when autoArchiveOnlyCleanProjects is enabled'
    );
    const skipById = new Map(cleanOnlyRun.skippedProjects.map((x) => [x.id, x.reason]));
    assert.equal(skipById.get(recentId), 'WITHIN_INTERVAL');
    assert.equal(skipById.get(staleDirtyId), 'UNCOMMITTED_CHANGES');
    assert.ok(['UNMERGED_COMMITS', 'UNMERGED_BRANCHES'].includes(skipById.get(staleUnmergedId)));
    assert.equal(skipById.get(staleRunningId), 'HAS_RUNNING_SESSION');

    // 3. Turn off autoArchiveOnlyCleanProjects -> stale dirty & unmerged projects are archived, recent & running stay protected
    await harness.updatePluginSettings('agy-daddy.sidebar', {
      autoArchiveOnlyCleanProjects: false
    });
    const allowDirtyRun = await callBridge('/org/auto-archive/run', { nowMs, force: true });
    assert.equal(allowDirtyRun.ok, true);
    assert.deepEqual(
      [...allowDirtyRun.archivedProjectIds].sort(),
      [staleDirtyId, staleUnmergedId].sort(),
      'When onlyCleanProjects is disabled, stale dirty & unmerged projects should be archived'
    );
    const bootFinal = await callBridge('/bootstrap', {});
    assert.equal(bootFinal.projects.find((p) => p.id === recentId)?.archived, false);
    assert.equal(bootFinal.projects.find((p) => p.id === staleRunningId)?.archived, false);
    assert.equal(bootFinal.projects.find((p) => p.id === staleCleanId)?.archived, true);
    assert.equal(bootFinal.projects.find((p) => p.id === staleDirtyId)?.archived, true);
    assert.equal(bootFinal.projects.find((p) => p.id === staleUnmergedId)?.archived, true);
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('Optimistic session & project archive: zero redundant bootstrap, in-place height-locked collapse animation, rapid burst & selective rollback', async () => {
  const { SHADOW_CSS } = require(path.join(PLUGIN_DIR, 'src', 'styles.js'));
  assert.match(SHADOW_CSS, /\.agy-sb-session-wrap\[data-archiving\]/, 'Session archive transition CSS must be defined');
  assert.match(SHADOW_CSS, /\.agy-sb-project-wrap\[data-archiving\]/, 'Project archive transition CSS must be defined');
  assert.match(SHADOW_CSS, /@keyframes agy-sb-archive-enter/, 'Enter/restore keyframe animation must be defined');
  assert.match(SHADOW_CSS, /@keyframes agy-sb-archive-count-pulse/, 'Archived count pulse keyframe must be defined');

  const { mount, dispose } = require(path.join(PLUGIN_DIR, 'src', 'renderer.js'));
  const { doc, aside } = seedSidebarDocument([]);
  const prevGlobalDoc = globalThis.document;
  const prevGlobalWin = globalThis.window;

  let rafSeq = 0;
  const pendingRafs = new Map();
  const mockWin = {
    requestAnimationFrame(cb) {
      const id = ++rafSeq;
      const tmr = setTimeout(() => {
        pendingRafs.delete(id);
        cb(Date.now());
      }, 8);
      tmr.unref?.();
      pendingRafs.set(id, tmr);
      return id;
    },
    cancelAnimationFrame(id) {
      const tmr = pendingRafs.get(id);
      if (tmr) {
        clearTimeout(tmr);
        pendingRafs.delete(id);
      }
    },
    matchMedia: () => ({ matches: false })
  };

  globalThis.document = doc;
  globalThis.window = mockWin;

  const eventHandlers = new Map();
  const emitEvent = (name, payload) => {
    const list = eventHandlers.get(name) || [];
    for (const fn of Array.from(list)) fn(payload);
  };

  let bootstrapCalls = 0;
  let serverRev = 1;
  const sessionResolvers = new Map();
  const projectResolvers = new Map();

  const initialBoot = {
    ok: true,
    version: 2,
    revision: 1,
    groups: [],
    projects: [
      { id: 'proj-1', name: 'Project One', rootPath: '/tmp/p1', archived: false, pinned: false, worktrees: [] },
      { id: 'proj-2', name: 'Project Two', rootPath: '/tmp/p2', archived: false, pinned: false, worktrees: [] }
    ],
    sessions: [
      { cascadeId: 'ses-1', title: 'Session One', projectId: 'proj-1', archived: false, pinned: false, lastCompletedTime: '2026-12-01T10:00:00Z' },
      { cascadeId: 'ses-2', title: 'Session Two', projectId: 'proj-1', archived: false, pinned: true, lastCompletedTime: '2026-12-01T09:50:00Z' },
      { cascadeId: 'ses-3', title: 'Session Three', projectId: 'proj-1', archived: false, pinned: false, lastCompletedTime: '2026-12-01T09:40:00Z' }
    ],
    collapsedNodes: { projects: {}, worktrees: {} },
    pins: { sessions: ['ses-2'], projects: [], groups: [] },
    groupOrder: { pinned: [], normal: [] },
    projectOrder: { __ungrouped__: { pinned: [], normal: ['proj-1', 'proj-2'] } },
    sessionOrder: { __pinned__: ['ses-2'], 'proj-1': { pinned: ['ses-2'], normal: ['ses-1', 'ses-3'] } },
    worktreeTombstones: {},
    archivedProjects: {},
    archivedProjectCount: 0,
    archivedCount: 0
  };

  try {
    await mount({
      _archiveAnimationMs: 40,
      _idlePollIntervalMs: 60_000,
      settings: { get: () => ({ viewMode: 'enhanced' }), onChange: () => () => {} },
      bridge: {
        post: (route, body) => {
          if (route === '/bootstrap') {
            bootstrapCalls += 1;
            return Promise.resolve(JSON.parse(JSON.stringify(initialBoot)));
          }
          if (route === '/session/archive') {
            return new Promise((resolve) => {
              sessionResolvers.set(body.cascadeId, (res) => resolve(res));
            });
          }
          if (route === '/org/project' && (body.action === 'archive' || body.action === 'unarchive')) {
            return new Promise((resolve) => {
              projectResolvers.set(body.id, (res) => resolve(res));
            });
          }
          return Promise.resolve({ ok: true });
        }
      },
      events: {
        on: (name, fn) => {
          if (!eventHandlers.has(name)) eventHandlers.set(name, new Set());
          eventHandlers.get(name).add(fn);
          return () => eventHandlers.get(name)?.delete(fn);
        },
        emit: () => {}
      },
      state: { set: () => {}, get: () => null, subscribe: () => () => {} },
      anchors: {
        query: (name) => (name === 'sidebar.root' ? aside : null),
        observe: () => () => {}
      },
      services: { provide: () => () => {} }
    });

    const sr = (await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;
    await waitFor(() => sr.querySelectorAll('.agy-sb-session-wrap[data-session-id="ses-1"]').length === 1);
    const bootCountAfterInit = bootstrapCalls;

    // 1. Rapid consecutive archive of ses-1, ses-2 (pinned -> 2 wraps), ses-3 BEFORE backend responds
    const wrap1 = sr.querySelector('.agy-sb-session-wrap[data-session-id="ses-1"]');
    wrap1.getBoundingClientRect = () => ({ height: 32 });
    const wrap2s = sr.querySelectorAll('.agy-sb-session-wrap[data-session-id="ses-2"]');
    for (const w of wrap2s) w.getBoundingClientRect = () => ({ height: 32 });
    const wrap3 = sr.querySelector('.agy-sb-session-wrap[data-session-id="ses-3"]');
    wrap3.getBoundingClientRect = () => ({ height: 32 });

    wrap1.querySelector('button[data-action="toggle-archive-session"]').click();
    // Frame 0: live wrap1 kept in place with measured pixel height lock (not destroyed by full render)
    assert.equal(sr.querySelector('.agy-sb-session-wrap[data-session-id="ses-1"]'), wrap1, 'Wrap DOM node must be animated in-place without full DOM teardown');
    assert.equal(wrap1.getAttribute('data-archiving'), 'archiving');
    assert.equal(wrap1.getAttribute('data-archive-phase'), 'preparing');
    assert.equal(wrap1.style.getPropertyValue('max-height'), '32px');
    assert.equal(wrap1.style.getPropertyValue('overflow'), 'hidden');

    // Immediately click ses-2 & ses-3 while ses-1 is mid-animation -> must NOT disrupt wrap1 DOM identity
    wrap2s[0].querySelector('button[data-action="toggle-archive-session"]').click();
    wrap3.querySelector('button[data-action="toggle-archive-session"]').click();
    assert.equal(sr.querySelector('.agy-sb-session-wrap[data-session-id="ses-1"]'), wrap1, 'Concurrent archiving of sibling must not tear down active animation DOM');

    // Frame 1 (after rAF): switches to collapsing with max-height: 0px + gap compensation
    await waitFor(() => wrap1.getAttribute('data-archive-phase') === 'collapsing');
    assert.equal(wrap1.style.getPropertyValue('max-height'), '0px');
    assert.equal(wrap1.style.getPropertyValue('margin-bottom'), '-1px');

    // Optimistic removal completes (~40ms) EVEN WHILE backend /session/archive requests are still pending
    await waitFor(() => (
      sr.querySelectorAll('.agy-sb-session-wrap[data-session-id="ses-1"]').length === 0
      && sr.querySelectorAll('.agy-sb-session-wrap[data-session-id="ses-2"]').length === 0
      && sr.querySelectorAll('.agy-sb-session-wrap[data-session-id="ses-3"]').length === 0
    ));
    assert.equal(sessionResolvers.size, 3, 'All 3 archive requests must execute in parallel');
    assert.equal(bootstrapCalls, bootCountAfterInit, 'Optimistic session archive must trigger 0 redundant /bootstrap calls');

    // Resolve ses-1 & ses-3 ok, FAIL ses-2 -> ONLY ses-2 rolls back (including pinned state) with error toast
    serverRev += 1;
    sessionResolvers.get('ses-1')({ ok: true, cascadeId: 'ses-1', archived: true, revision: serverRev, archivedCount: 1 });
    emitEvent('sidebar:org-updated@1', { revision: serverRev });
    serverRev += 1;
    sessionResolvers.get('ses-3')({ ok: true, cascadeId: 'ses-3', archived: true, revision: serverRev, archivedCount: 2 });
    emitEvent('sidebar:org-updated@1', { revision: serverRev });
    sessionResolvers.get('ses-2')({ ok: false, statusCode: 503, error: 'HOST_ARCHIVE_SYNC_FAILED' });

    await waitFor(() => sr.querySelector('.agy-sb-banner[data-banner="toast"][data-tone="error"]'));
    await waitFor(() => sr.querySelector('[data-section="pinned-sessions"] .agy-sb-session-wrap[data-session-id="ses-2"]'));
    assert.equal(sr.querySelector('.agy-sb-session-wrap[data-session-id="ses-1"]'), null, 'Succeeded ses-1 must stay archived when ses-2 fails');
    assert.equal(sr.querySelector('.agy-sb-session-wrap[data-session-id="ses-3"]'), null, 'Succeeded ses-3 must stay archived when ses-2 fails');
    const restoredWrap2 = sr.querySelector('.agy-sb-session-wrap[data-session-id="ses-2"]');
    assert.equal(restoredWrap2.getAttribute('data-archive-entered'), 'true', 'Rolled-back session should play subtle restore enter animation');

    // 2. Rapid consecutive project archive with mid-animation org-updated event (must NOT interrupt animation or cause redundant bootstrap)
    const pWrap1 = sr.querySelector('.agy-sb-project-wrap[data-project-id="proj-1"]');
    const pWrap2 = sr.querySelector('.agy-sb-project-wrap[data-project-id="proj-2"]');
    pWrap1.getBoundingClientRect = () => ({ height: 84 });
    pWrap2.getBoundingClientRect = () => ({ height: 34 });

    pWrap1.querySelector('button[data-action="project-menu"]').click();
    getOpenMenu(doc).querySelector('button[data-action="archive-project"]').click();
    assert.equal(getOpenMenu(doc), null, 'Project context menu must close immediately in-place');
    assert.equal(sr.querySelector('.agy-sb-project-wrap[data-project-id="proj-1"]'), pWrap1, 'Project wrap must stay in-place for smooth transition');
    assert.equal(pWrap1.style.getPropertyValue('max-height'), '84px');
    assert.ok(pWrap1.querySelector('[data-role="archiving-status"]'), 'Archiving badge applied in-place');

    // Archive proj-2 immediately while proj-1 is still collapsing
    pWrap2.querySelector('button[data-action="project-menu"]').click();
    getOpenMenu(doc).querySelector('button[data-action="archive-project"]').click();

    await waitFor(() => pWrap1.getAttribute('data-archive-phase') === 'collapsing');
    assert.equal(pWrap1.style.getPropertyValue('max-height'), '0px');
    assert.equal(pWrap1.style.getPropertyValue('margin-bottom'), '-2px');

    // Backend responds quickly & emits sidebar:org-updated@1 mid-animation
    serverRev += 1;
    projectResolvers.get('proj-1')({
      ok: true,
      action: 'archive',
      id: 'proj-1',
      archived: true,
      archivedProjects: { 'proj-1': { archivedAt: '2026-12-02T00:00:00Z', previousGroupId: null } },
      archivedProjectCount: 1,
      revision: serverRev
    });
    emitEvent('sidebar:org-updated@1', { revision: serverRev });

    serverRev += 1;
    projectResolvers.get('proj-2')({
      ok: true,
      action: 'archive',
      id: 'proj-2',
      archived: true,
      archivedProjects: {
        'proj-1': { archivedAt: '2026-12-02T00:00:00Z', previousGroupId: null },
        'proj-2': { archivedAt: '2026-12-02T00:00:01Z', previousGroupId: null }
      },
      archivedProjectCount: 2,
      revision: serverRev
    });
    emitEvent('sidebar:org-updated@1', { revision: serverRev });

    await waitFor(() => sr.querySelector('[data-node-type="archived-group"] .agy-sb-count')?.textContent === '2');
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(bootstrapCalls, bootCountAfterInit, 'Project & session archive must not trigger redundant /bootstrap calls when revision already synced');
  } finally {
    dispose();
    for (const tmr of pendingRafs.values()) clearTimeout(tmr);
    pendingRafs.clear();
    globalThis.document = prevGlobalDoc;
    globalThis.window = prevGlobalWin;
  }
});

test('Session archive skips redundant RPC/bootstrap fetches and guards against stale poll flicker & mid-animation failure', async () => {
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-ses-arch-perf-'));
  let harness = null;

  try {
    const dirA = realPath(fs.mkdtempSync(path.join(tempRoot, 'proj-ses-fast-')));
    const sessionsObj = {
      'ses-fast-a': {
        summary: 'Fast Session A',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastCompletedTime: '2026-12-01T10:00:00Z',
        lastModifiedTime: '2026-12-01T10:00:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(dirA).href }]
      },
      'ses-fast-b': {
        summary: 'Fast Session B',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastCompletedTime: '2026-12-01T09:50:00Z',
        lastModifiedTime: '2026-12-01T09:50:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(dirA).href }]
      }
    };
    const nativeConvs = [
      {
        id: 'ses-fast-a',
        metadata: { createTime: '2026-12-01T08:00:00Z' },
        annotations: { title: 'Fast Session A', pinned: false, archived: false },
        state: { summary: 'Fast Session A', runState: 'RUN_STATE_IDLE', updateTime: '2026-12-01T10:00:00Z' }
      },
      {
        id: 'ses-fast-b',
        metadata: { createTime: '2026-12-01T08:05:00Z' },
        annotations: { title: 'Fast Session B', pinned: false, archived: false },
        state: { summary: 'Fast Session B', runState: 'RUN_STATE_IDLE', updateTime: '2026-12-01T09:50:00Z' }
      }
    ];

    let trajRpcCount = 0;
    let listConvRpcCount = 0;
    const { doc, aside } = seedSidebarDocument([]);
    harness = createMockHostHarness({
      document: doc,
      onRpc: (method, params) => {
        if (method === 'GetAllCascadeTrajectories') {
          trajRpcCount += 1;
          return { trajectorySummaries: sessionsObj };
        }
        if (method === 'product.v1.ConversationService/ListConversations') {
          listConvRpcCount += 1;
          return { conversations: nativeConvs.filter((c) => params?.includeArchived || !c.annotations?.archived) };
        }
        if (method === 'product.v1.ConversationService/UpdateConversation') {
          const target = nativeConvs.find((c) => c.id === params.conversationId);
          if (target) target.annotations = { ...target.annotations, ...(params.annotations || {}) };
          return { conversation: target || {} };
        }
        return { ok: true };
      }
    });
    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const sr = (await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;
    await waitFor(() => sr.querySelector('[data-node-type="session"][data-session-id="ses-fast-a"]'));
    await new Promise((r) => setTimeout(r, 40));

    const trajBefore = trajRpcCount;
    const listBefore = listConvRpcCount;

    sr.querySelector('[data-node-type="session"][data-session-id="ses-fast-a"] button[data-action="toggle-archive-session"]').click();
    await waitFor(() => !sr.querySelector('[data-node-type="session"][data-session-id="ses-fast-a"]'));
    await new Promise((r) => setTimeout(r, 40));

    assert.equal(trajRpcCount, trajBefore, 'Session archive must NOT trigger redundant GetAllCascadeTrajectories RPC');
    assert.equal(listConvRpcCount, listBefore, 'Session archive must NOT trigger redundant ListConversations RPC');
    assert.equal(nativeConvs.find((c) => c.id === 'ses-fast-a').annotations.archived, true);

    await harness.unloadPlugin('agy-daddy.sidebar');
    harness.assertCleanDispose('agy-daddy.sidebar');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }

  // Part 2: Mid-animation failure cancels collapse cleanly & stale poll during pending optimistic archive does not flicker
  const { mount, dispose } = require(path.join(PLUGIN_DIR, 'src', 'renderer.js'));
  const { doc: d2, aside: a2 } = seedSidebarDocument([]);
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  let rafSeq = 0;
  const rafs = new Map();
  globalThis.document = d2;
  globalThis.window = {
    requestAnimationFrame(cb) {
      const id = ++rafSeq;
      const t = setTimeout(() => { rafs.delete(id); cb(Date.now()); }, 8);
      t.unref?.();
      rafs.set(id, t);
      return id;
    },
    cancelAnimationFrame(id) {
      const t = rafs.get(id);
      if (t) { clearTimeout(t); rafs.delete(id); }
    },
    matchMedia: () => ({ matches: false })
  };

  let resolveSesFail = null;
  let resolveSesStale = null;
  const staleBoot = {
    ok: true,
    version: 2,
    revision: 1,
    groups: [],
    projects: [{ id: 'p-s', name: 'Stale Proj', rootPath: '/tmp/ps', archived: false, pinned: false, worktrees: [] }],
    sessions: [
      { cascadeId: 'ses-early-fail', title: 'Early Fail', projectId: 'p-s', archived: false, pinned: false },
      { cascadeId: 'ses-stale-guard', title: 'Stale Guard', projectId: 'p-s', archived: false, pinned: false }
    ],
    collapsedNodes: { projects: {}, worktrees: {} },
    pins: { sessions: [], projects: [], groups: [] },
    groupOrder: { pinned: [], normal: [] },
    projectOrder: {},
    sessionOrder: {},
    worktreeTombstones: {},
    archivedProjects: {},
    archivedProjectCount: 0,
    archivedCount: 0
  };

  try {
    await mount({
      _archiveAnimationMs: 50,
      _idlePollIntervalMs: 80,
      settings: { get: () => ({ viewMode: 'enhanced' }), onChange: () => () => {} },
      bridge: {
        post: (route, body) => {
          if (route === '/bootstrap') return Promise.resolve(JSON.parse(JSON.stringify(staleBoot)));
          if (route === '/session/archive' && body.cascadeId === 'ses-early-fail') {
            return new Promise((r) => { resolveSesFail = r; });
          }
          if (route === '/session/archive' && body.cascadeId === 'ses-stale-guard') {
            return new Promise((r) => { resolveSesStale = r; });
          }
          return Promise.resolve({ ok: true });
        }
      },
      events: { on: () => () => {}, emit: () => {} },
      state: { set: () => {}, get: () => null, subscribe: () => () => {} },
      anchors: { query: (n) => (n === 'sidebar.root' ? a2 : null), observe: () => () => {} },
      services: { provide: () => () => {} }
    });

    const sr2 = (await waitFor(() => a2.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;
    await waitFor(() => sr2.querySelector('.agy-sb-session-wrap[data-session-id="ses-early-fail"]'));

    // A. Mid-animation failure (before 50ms animation finishes) cancels exit and restores cleanly
    const earlyWrap = sr2.querySelector('.agy-sb-session-wrap[data-session-id="ses-early-fail"]');
    earlyWrap.getBoundingClientRect = () => ({ height: 30 });
    earlyWrap.querySelector('button[data-action="toggle-archive-session"]').click();
    assert.equal(earlyWrap.getAttribute('data-archiving'), 'archiving');
    resolveSesFail({ ok: false, statusCode: 503, error: 'HOST_ARCHIVE_SYNC_FAILED' });

    await waitFor(() => sr2.querySelector('.agy-sb-banner[data-banner="toast"][data-tone="error"]'));
    await new Promise((r) => setTimeout(r, 70));
    const afterEarlyFail = sr2.querySelector('.agy-sb-session-wrap[data-session-id="ses-early-fail"]');
    assert.ok(afterEarlyFail, 'Mid-animation failed session must remain visible');
    assert.equal(afterEarlyFail.getAttribute('data-archiving'), null, 'Cancelled archive attribute must be cleared');

    // B. Stale /bootstrap poll arriving AFTER optimistic commit while request is still pending must NOT flicker item back
    const guardWrap = sr2.querySelector('.agy-sb-session-wrap[data-session-id="ses-stale-guard"]');
    guardWrap.getBoundingClientRect = () => ({ height: 30 });
    guardWrap.querySelector('button[data-action="toggle-archive-session"]').click();
    await waitFor(() => !sr2.querySelector('.agy-sb-session-wrap[data-session-id="ses-stale-guard"]'));
    // Wait long enough for at least one 80ms idle poll returning staleBoot (with ses-stale-guard archived: false)
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(
      sr2.querySelector('.agy-sb-session-wrap[data-session-id="ses-stale-guard"]'),
      null,
      'Stale /bootstrap poll must NOT resurrect optimistically archived session while request is still pending'
    );
    resolveSesStale({ ok: true, cascadeId: 'ses-stale-guard', archived: true, revision: 2, archivedCount: 1 });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(sr2.querySelector('.agy-sb-session-wrap[data-session-id="ses-stale-guard"]'), null);
  } finally {
    dispose();
    for (const t of rafs.values()) clearTimeout(t);
    rafs.clear();
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

test('Completion status sync: composer busy->idle instant trigger, follow-up queue avoids swallowed signal, skipWorktrees & notFullyIdle fingerprint', async () => {
  const { mount, dispose } = require(path.join(PLUGIN_DIR, 'src', 'renderer.js'));
  const { doc, aside } = seedSidebarDocument([]);

  // Seed composer container + cancel button (simulating active streaming reply)
  const composerRoot = createMockElement('div', doc);
  composerRoot.className = 'surface-composer';
  const cancelBtn = createMockElement('button', doc);
  cancelBtn.setAttribute('data-testid', 'input-cancel-button');
  composerRoot.appendChild(cancelBtn);
  doc.body.appendChild(composerRoot);

  // Mock MutationObserver that can be triggered synchronously in test
  const observers = [];
  class MockMutationObserver {
    constructor(cb) {
      this._cb = cb;
      this._target = null;
      this._opts = null;
      this.disconnected = false;
      observers.push(this);
    }
    observe(target, opts) {
      this._target = target;
      this._opts = opts;
    }
    disconnect() {
      this.disconnected = true;
    }
    trigger(mutations) {
      if (!this.disconnected) this._cb(mutations);
    }
  }

  const prevDoc = globalThis.document;
  const prevMO = globalThis.MutationObserver;
  globalThis.document = doc;
  globalThis.MutationObserver = MockMutationObserver;

  const bootstrapBodies = [];
  let currentRunning = true;
  let currentNotFullyIdle = false;
  let currentStatus = 'CASCADE_RUN_STATUS_RUNNING';
  let currentUnread = false;
  let holdNextBootstrap = false;
  let releaseHeldBootstrap = null;

  const makeBoot = () => ({
    ok: true,
    version: 2,
    revision: 1,
    groups: [],
    projects: [{ id: 'p-sync', name: 'Sync Project', rootPath: '/tmp/psync', archived: false, pinned: false, worktrees: [] }],
    sessions: [
      {
        cascadeId: 'ses-sync-1',
        title: 'Live Reply Session',
        projectId: 'p-sync',
        status: currentStatus,
        isRunning: currentRunning,
        notFullyIdle: currentNotFullyIdle,
        unread: currentUnread,
        lastCompletedTime: '2026-12-01T10:00:00Z',
        lastModifiedTime: '2026-12-01T10:00:00Z',
        archived: false,
        pinned: false
      }
    ],
    collapsedNodes: { projects: {}, worktrees: {} },
    pins: { sessions: [], projects: [], groups: [] },
    groupOrder: { pinned: [], normal: [] },
    projectOrder: {},
    sessionOrder: {},
    worktreeTombstones: {},
    archivedProjects: {},
    archivedProjectCount: 0,
    archivedCount: 0
  });

  try {
    await mount({
      _titlePollIntervalMs: 60_000,
      _idlePollIntervalMs: 60_000,
      settings: { get: () => ({ viewMode: 'enhanced' }), onChange: () => () => {} },
      bridge: {
        post: (route, body) => {
          if (route === '/bootstrap') {
            bootstrapBodies.push({ ...(body || {}) });
            if (holdNextBootstrap) {
              holdNextBootstrap = false;
              const staleSnap = makeBoot();
              return new Promise((resolve) => {
                releaseHeldBootstrap = () => resolve(staleSnap);
              });
            }
            return Promise.resolve(makeBoot());
          }
          return Promise.resolve({ ok: true });
        }
      },
      events: { on: () => () => {}, emit: () => {} },
      state: { set: () => {}, get: () => null, subscribe: () => () => {} },
      anchors: {
        query: (name) => {
          if (name === 'sidebar.root') return aside;
          if (name === 'composer.root') return composerRoot;
          return null;
        },
        observe: () => () => {}
      },
      services: { provide: () => () => {} }
    });

    const sr = (await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;
    const runningRow = await waitFor(() => sr.querySelector('[data-node-type="session"][data-session-id="ses-sync-1"][data-running="true"]'));
    assert.ok(runningRow.querySelector('.agy-sb-running-ring'), 'Initial running session shows orbit ring');

    // Verify nativeSubtreeObserver includes scoped attributeFilter
    const nativeObs = observers.find((o) => o._target === aside && o._opts?.subtree);
    assert.ok(nativeObs, 'nativeSubtreeObserver must be attached to sidebar root');
    assert.equal(nativeObs._opts.attributes, true, 'nativeSubtreeObserver must observe scoped attributes');
    assert.ok(Array.isArray(nativeObs._opts.attributeFilter) && nativeObs._opts.attributeFilter.includes('aria-busy'));

    // 1. Start an in-flight stale bootstrap (simulating periodic poll), THEN assistant finishes (cancel button removed)
    const composerObs = observers.find((o) => o._target === composerRoot);
    assert.ok(composerObs, 'composerBusyObserver must observe composer root');

    holdNextBootstrap = true;
    const fakeNativeChild = createMockElement('div', doc);
    nativeObs.trigger([{ type: 'attributes', target: fakeNativeChild }]);
    await waitFor(() => typeof releaseHeldBootstrap === 'function');

    // While old bootstrap is STILL in flight, reply finishes: cancel button removed & backend becomes idle+unread
    cancelBtn.remove();
    currentRunning = false;
    currentStatus = 'CASCADE_RUN_STATUS_IDLE';
    currentUnread = true;
    composerObs.trigger([{ type: 'childList', target: composerRoot, removedNodes: [cancelBtn] }]);

    // Wait >60ms so composerBusySyncTimer fires while old bootstrap is still held (queuing pendingFollowUpRefresh)
    await new Promise((r) => setTimeout(r, 85));
    // Release the stale in-flight bootstrap -> must automatically fire queued follow-up refresh with skipWorktrees: true!
    releaseHeldBootstrap();

    const completedRow = await waitFor(() => sr.querySelector('[data-node-type="session"][data-session-id="ses-sync-1"][data-running="false"]'));
    assert.ok(completedRow, 'Queued follow-up refresh must immediately transition row to completed state');
    assert.equal(completedRow.querySelector('.agy-sb-running-ring'), null);
    assert.ok(completedRow.querySelector('.agy-sb-unread-dot[data-unread="true"]'), 'Completed unread dot must appear immediately');
    assert.ok(
      bootstrapBodies.slice(1).every((b) => b.skipWorktrees === true),
      'Lightweight status refreshes triggered by DOM/composer signals must pass skipWorktrees: true'
    );

    // 2. Verify fingerprint detects notFullyIdle/isRunning flip even when status is IDLE and unread/timestamps unchanged
    currentStatus = 'CASCADE_RUN_STATUS_IDLE';
    currentUnread = false;
    currentNotFullyIdle = true;
    currentRunning = true;
    nativeObs.trigger([{ type: 'attributes', target: fakeNativeChild }]);
    await waitFor(() => sr.querySelector('[data-node-type="session"][data-session-id="ses-sync-1"][data-running="true"]'));

    // Now ONLY notFullyIdle & isRunning flip true -> false (status stays IDLE, unread stays false, timestamps unchanged)
    currentNotFullyIdle = false;
    currentRunning = false;
    nativeObs.trigger([{ type: 'attributes', target: fakeNativeChild }]);
    const clearedRow = await waitFor(() => sr.querySelector('[data-node-type="session"][data-session-id="ses-sync-1"][data-running="false"]'));
    assert.ok(clearedRow, 'Fingerprint must include isRunning/notFullyIdle so UI clears running ring even when status was already IDLE');
    assert.equal(clearedRow.querySelector('.agy-sb-running-ring'), null);
  } finally {
    dispose();
    assert.equal(observers.every((o) => o.disconnected), true, 'All observers including composerBusyObserver must disconnect on dispose');
    globalThis.document = prevDoc;
    globalThis.MutationObserver = prevMO;
  }
});

test('skipWorktrees fast poll triggers non-blocking background discovery for externally-created Git worktree and merges into multi-worktree project', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-bg-wt-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  let harness = null;

  try {
    const mainRepo = path.join(tempRoot, 'repo-bg');
    fs.mkdirSync(mainRepo, { recursive: true });
    execFileSync('git', ['init', '-b', 'main'], { cwd: mainRepo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: mainRepo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: mainRepo, stdio: 'ignore' });
    fs.writeFileSync(path.join(mainRepo, 'README.md'), '# bg\n', 'utf8');
    execFileSync('git', ['add', 'README.md'], { cwd: mainRepo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: mainRepo, stdio: 'ignore' });
    const mainReal = realPath(mainRepo);

    const sessionsObj = {
      'ses-main-1': {
        summary: 'Main Repo Session',
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastCompletedTime: '2026-12-01T10:00:00Z',
        lastModifiedTime: '2026-12-01T10:00:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(mainReal).href }]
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

    const token = harness.bridge.getPluginToken('agy-daddy.sidebar');
    const callBridge = async (subPath, body) => {
      const resp = await fetch(`http://127.0.0.1:${port}/plugins/agy-daddy.sidebar${subPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-AGY-Plugin-Token': token },
        body: JSON.stringify(body || {})
      });
      return resp.json();
    };

    const sr = (await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;
    await waitFor(() => sr.querySelector('[data-node-type="session"][data-session-id="ses-main-1"]'));
    assert.equal(sr.querySelectorAll('[data-node-type="project"]').length, 1);
    assert.equal(sr.querySelector('[data-multi-worktree="true"]'), null, 'Repo starts as single-worktree');

    // Externally create a brand-new linked worktree & land a session in it
    const extWtRaw = path.join(tempRoot, 'repo-bg-ext');
    execFileSync('git', ['worktree', 'add', '-b', 'feat/ext-bg', extWtRaw], { cwd: mainReal, stdio: 'ignore' });
    const extWtReal = realPath(extWtRaw);
    sessionsObj['ses-ext-wt'] = {
      summary: 'External Worktree Session',
      status: 'CASCADE_RUN_STATUS_IDLE',
      lastCompletedTime: '2026-12-01T10:05:00Z',
      lastModifiedTime: '2026-12-01T10:05:00Z',
      workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(extWtReal).href }]
    };

    // Trigger lightweight skipWorktrees poll -> returns immediately and warms unknown extWtReal in background
    const fastRes = await callBridge('/bootstrap', { skipWorktrees: true });
    assert.equal(fastRes.ok, true);

    // Background discovery emits sidebar:worktree-updated@1 -> renderer automatically merges under 1 multi-worktree project
    await waitFor(() => {
      const multi = sr.querySelector('.agy-sb-project-wrap[data-multi-worktree="true"]');
      const wtRows = multi ? multi.querySelectorAll('[data-node-type="worktree"]') : [];
      const extSes = multi ? multi.querySelector('[data-node-type="session"][data-session-id="ses-ext-wt"]') : null;
      return multi && wtRows.length === 2 && Boolean(extSes);
    }, 4000);
    assert.equal(
      sr.querySelectorAll('[data-node-type="project"]').length,
      1,
      'Externally-created worktree must merge into its parent multi-worktree project rather than stay split'
    );

    await harness.unloadPlugin('agy-daddy.sidebar');
    harness.assertCleanDispose('agy-daddy.sidebar');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('Footer pixel-lock alignment: compensates sidebar padding/border, finds aria-label Settings button, and self-reconciles residual shift', async () => {
  const { mount, dispose } = require(path.join(PLUGIN_DIR, 'src', 'renderer.js'));
  const { doc, aside } = seedSidebarDocument([]);

  // Simulate sidebar container with padding (8px all around) & 1px border (as in Tailwind aside)
  aside.getBoundingClientRect = () => ({ top: 0, bottom: 800, left: 0, right: 260, width: 260, height: 800 });
  // Native settings button WITHOUT data-testid, only aria-label="设置"
  const nativeBtn = createMockElement('button', doc);
  nativeBtn.setAttribute('aria-label', '设置');
  nativeBtn.textContent = '设置';
  // Center Y = 754 + 17 = 771 -> 29px above rootRect.bottom (800), 28px above padEdgeBottom (799)
  nativeBtn.getBoundingClientRect = () => ({ top: 754, bottom: 788, left: 16, right: 244, width: 228, height: 34 });
  aside.appendChild(nativeBtn);

  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  let rafSeq = 0;
  const rafs = new Map();
  globalThis.document = doc;
  globalThis.window = {
    requestAnimationFrame(cb) {
      const id = ++rafSeq;
      const t = setTimeout(() => { rafs.delete(id); cb(Date.now()); }, 5);
      t.unref?.();
      rafs.set(id, t);
      return id;
    },
    cancelAnimationFrame(id) {
      const t = rafs.get(id);
      if (t) { clearTimeout(t); rafs.delete(id); }
    },
    getComputedStyle(el) {
      if (el === aside) {
        return {
          paddingTop: '0px',
          paddingRight: '8px',
          paddingBottom: '8px',
          paddingLeft: '8px',
          borderTopWidth: '0px',
          borderRightWidth: '1px',
          borderBottomWidth: '1px',
          borderLeftWidth: '0px'
        };
      }
      if (el === nativeBtn) {
        return { paddingLeft: '10px' };
      }
      return { paddingRight: '12px', paddingLeft: '8px' };
    },
    matchMedia: () => ({ matches: false })
  };

  try {
    await mount({
      _idlePollIntervalMs: 60_000,
      settings: { get: () => ({ viewMode: 'enhanced' }), onChange: () => () => {} },
      bridge: {
        post: (route) => (route === '/bootstrap'
          ? Promise.resolve({
              ok: true,
              version: 2,
              revision: 1,
              groups: [],
              projects: [],
              sessions: [],
              collapsedNodes: { projects: {}, worktrees: {} },
              pins: { sessions: [], projects: [], groups: [] },
              groupOrder: { pinned: [], normal: [] },
              projectOrder: {},
              sessionOrder: {},
              worktreeTombstones: {},
              archivedProjects: {},
              archivedProjectCount: 0,
              archivedCount: 0
            })
          : Promise.resolve({ ok: true }))
      },
      events: { on: () => () => {}, emit: () => {} },
      state: { set: () => {}, get: () => null, subscribe: () => () => {} },
      anchors: { query: (n) => (n === 'sidebar.root' ? aside : null), observe: () => () => {} },
      services: { provide: () => () => {} }
    });

    const enhancedRoot = await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'));
    const nativeRoot = await waitFor(() => aside.querySelector('#agy-sidebar-native-toggle-root'));

    // padEdgeBottom = 800 - 1 = 799; centerFromPadBottom = 799 - 771 = 28; nativeBottom = 28 - 12 = 16px
    assert.equal(nativeRoot.style.getPropertyValue('--agy-sb-native-toggle-bottom'), '16px');
    assert.equal(nativeRoot.style.getPropertyValue('--agy-sb-native-toggle-right'), '12px');

    // contentEdgeBottom = 799 - 8 = 791; actualControlCenterY = 799 - (16 + 12) = 771
    // enhancedCenterFromBottom = 791 - 771 = 20; footerHeight = 20 * 2 + 1 = 41px
    assert.equal(enhancedRoot.style.getPropertyValue('--agy-sb-footer-height'), '41px');
    // footerPadRight = 12 - 8 = 4px (so right edge = 259 - 8 - 4 = 247 == native right edge 259 - 12)
    assert.equal(enhancedRoot.style.getPropertyValue('--agy-sb-footer-pad-right'), '4px');
    // contentEdgeLeft = 0 + 0 + 8 = 8; nativeBtn.left = 16 -> footerPadLeft = 8px, btnPadLeft = 10px
    assert.equal(enhancedRoot.style.getPropertyValue('--agy-sb-footer-pad-left'), '8px');
    assert.equal(enhancedRoot.style.getPropertyValue('--agy-sb-footer-btn-pad-left'), '10px');

    // Simulate a 3px vertical & 2px horizontal residual shift in Enhanced footer -> rAF self-reconciles to 0px
    const footerEl = enhancedRoot.shadowRoot.querySelector('.agy-sb-footer');
    const switchGroupEl = footerEl.querySelector('.agy-sb-view-switch-group');
    footerEl.getBoundingClientRect = () => ({ top: 759, bottom: 800, left: 8, right: 251, width: 243, height: 41 });
    // Center Y = 774 (26px from 800 vs target 29px -> deltaY = +3 -> +6px height => 47px)
    // Right = 245 (15px from 260 vs target 13px -> deltaX = -2 -> padRight 4 - 2 = 2px)
    switchGroupEl.getBoundingClientRect = () => ({ top: 765, bottom: 783, left: 165, right: 245, width: 80, height: 18 });

    // Trigger resize in Enhanced mode to invoke reconcileEnhancedFooterRect
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(enhancedRoot.style.getPropertyValue('--agy-sb-footer-height'), '47px');
    assert.equal(enhancedRoot.style.getPropertyValue('--agy-sb-footer-pad-right'), '2px');
  } finally {
    dispose();
    for (const t of rafs.values()) clearTimeout(t);
    rafs.clear();
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

test('新建分组弹窗图标选择区「应用」按钮防换行：输入框自适应剩余空间，按钮禁止折行与压缩', () => {
  const { SHADOW_CSS, MODAL_SHADOW_CSS } = require('../src/styles');
  for (const [name, css] of [['SHADOW_CSS', SHADOW_CSS], ['MODAL_SHADOW_CSS', MODAL_SHADOW_CSS]]) {
    assert.match(
      css,
      /\.agy-sb-icon-custom-row\s+\.agy-sb-search\s*\{[^}]*flex:\s*1\s+1\s+auto;[^}]*min-width:\s*0;[^}]*width:\s*auto;/s,
      `${name}: .agy-sb-icon-custom-row .agy-sb-search must flex without forcing width: 100%`
    );
    assert.match(
      css,
      /\.agy-sb-icon-custom-row\s+\.agy-sb-btn\s*\{[^}]*flex-shrink:\s*0;[^}]*white-space:\s*nowrap;/s,
      `${name}: .agy-sb-icon-custom-row .agy-sb-btn must disable shrink and wrapping`
    );
  }
  assert.match(
    MODAL_SHADOW_CSS,
    /\.agy-sb-btn\s*\{[^}]*line-height:\s*1;[^}]*white-space:\s*nowrap;[^}]*flex-shrink:\s*0;/s,
    'MODAL_SHADOW_CSS: .agy-sb-btn must enforce single-line no-wrap and flex-shrink: 0'
  );
});

test('includeCliSessions 开关：默认关闭不显示 CLI 会话，开启后即时刷新纳入 CLI 会话并渲染来源标识，关闭后即时隐藏', async () => {
  const tempRepos = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-cli-toggle-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  let harness = null;

  try {
    const repoDir = path.join(tempRepos, 'cli-demo-repo');
    fs.mkdirSync(repoDir, { recursive: true });
    const repoReal = realPath(repoDir);
    const repoUri = url.pathToFileURL(repoReal).href;

    const { doc, aside } = seedSidebarDocument([
      { cascadeId: '11111111-1111-1111-1111-111111111111', title: 'Desktop Session' }
    ]);

    const trajectories = {
      '11111111-1111-1111-1111-111111111111': {
        summary: 'Desktop Session',
        status: 'CASCADE_RUN_STATUS_IDLE',
        source: 'CORTEX_TRAJECTORY_SOURCE_CASCADE_CLIENT',
        stepCount: 3,
        lastModifiedTime: '2026-12-01T10:00:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: repoUri }]
      },
      '22222222-2222-2222-2222-222222222222': {
        summary: 'CLI Terminal Run',
        status: 'CASCADE_RUN_STATUS_IDLE',
        source: 'CORTEX_TRAJECTORY_SOURCE_CLI',
        stepCount: 5,
        lastModifiedTime: '2026-12-01T11:00:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: repoUri }]
      }
    };

    const nativeConversations = [
      {
        id: '11111111-1111-1111-1111-111111111111',
        annotations: { title: 'Desktop Session' },
        state: { runState: 'RUN_STATE_IDLE', updateTime: '2026-12-01T10:00:00Z' },
        metadata: { createTime: '2026-12-01T09:50:00Z' }
      }
    ];

    harness = createMockHostHarness({
      document: doc,
      onRpc: (method) => {
        if (method === 'GetAllCascadeTrajectories') return { trajectorySummaries: trajectories };
        if (method === 'product.v1.ConversationService/ListConversations') return { conversations: nativeConversations };
        return { ok: true };
      }
    });
    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    // 1. 默认设置应为关闭，不展示 CLI 会话
    assert.equal(harness.getPluginSettings('agy-daddy.sidebar').includeCliSessions, false);
    const sr = (await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;
    await waitFor(() => sr.querySelector('[data-node-type="session"][data-session-id="11111111-1111-1111-1111-111111111111"]'));
    assert.equal(
      sr.querySelector('[data-node-type="session"][data-session-id="22222222-2222-2222-2222-222222222222"]'),
      null,
      'CLI session must be hidden when includeCliSessions is off'
    );

    // 2. 在线切换为开启 -> 持久化且无需重载即可即时呈现 CLI 会话与来源标识
    const updOn = await harness.updatePluginSettings('agy-daddy.sidebar', { includeCliSessions: true });
    assert.equal(updOn.ok, true);
    assert.equal(harness.getPluginSettings('agy-daddy.sidebar').includeCliSessions, true);

    const cliRow = await waitFor(() =>
      sr.querySelector('[data-node-type="session"][data-session-id="22222222-2222-2222-2222-222222222222"]')
    );
    assert.equal(cliRow.getAttribute('data-session-source'), 'cli');
    assert.equal(cliRow.getAttribute('data-is-cli'), 'true');
    const cliBadge = cliRow.querySelector('.agy-sb-cli-badge[data-badge="cli"]');
    assert.ok(cliBadge, 'CLI session row must display a CLI source badge');
    assert.equal(cliBadge.textContent, 'CLI');

    const desktopRow = sr.querySelector('[data-node-type="session"][data-session-id="11111111-1111-1111-1111-111111111111"]');
    assert.equal(desktopRow.getAttribute('data-session-source'), 'desktop');
    assert.equal(desktopRow.querySelector('.agy-sb-cli-badge'), null);

    // 3. 在线切回关闭 -> 即时隐藏 CLI 会话，保留桌面端会话
    const updOff = await harness.updatePluginSettings('agy-daddy.sidebar', { includeCliSessions: false });
    assert.equal(updOff.ok, true);
    assert.equal(harness.getPluginSettings('agy-daddy.sidebar').includeCliSessions, false);
    await waitFor(() =>
      sr.querySelector('[data-node-type="session"][data-session-id="22222222-2222-2222-2222-222222222222"]') === null
    );
    assert.ok(
      sr.querySelector('[data-node-type="session"][data-session-id="11111111-1111-1111-1111-111111111111"]'),
      'Desktop session must remain visible after disabling includeCliSessions'
    );
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});

test('includeCliTrustedProjects 开关：默认关闭，开启后去重纳入 CLI 信任项目且保留已有组织状态，关闭后恢复原样，并与 includeCliSessions 互相独立', async () => {
  const tempRepos = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-cli-trusted-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  const prevCliSettingsPath = process.env.AGY_DADDY_CLI_SETTINGS_PATH;
  let harness = null;

  try {
    const existingDir = path.join(tempRepos, 'existing-grouped-repo');
    const cliOnlyDir = path.join(tempRepos, 'cli-trusted-only-repo');
    const cliWithSessionDir = path.join(tempRepos, 'cli-trusted-with-session');
    const missingCliDir = path.join(tempRepos, 'cli-missing-dir');
    fs.mkdirSync(existingDir, { recursive: true });
    fs.mkdirSync(cliOnlyDir, { recursive: true });
    fs.mkdirSync(cliWithSessionDir, { recursive: true });

    const existingReal = realPath(existingDir);
    const cliOnlyReal = realPath(cliOnlyDir);
    const cliWithSessionReal = realPath(cliWithSessionDir);
    const existingSymlink = path.join(tempRepos, 'existing-symlink');
    fs.symlinkSync(existingReal, existingSymlink);

    const cliSettingsFile = path.join(tempRepos, 'cli-settings.json');
    const rawCliSettings = JSON.stringify({
      trustedWorkspaces: [
        `${existingSymlink}/`,
        `${cliOnlyReal}/`,
        cliWithSessionReal,
        missingCliDir
      ]
    }, null, 2);
    fs.writeFileSync(cliSettingsFile, rawCliSettings, 'utf8');
    process.env.AGY_DADDY_CLI_SETTINGS_PATH = cliSettingsFile;

    const existingUri = url.pathToFileURL(existingReal).href;
    const cliWithSessionUri = url.pathToFileURL(cliWithSessionReal).href;

    const { doc, aside } = seedSidebarDocument([
      { cascadeId: '33333333-3333-3333-3333-333333333333', title: 'Existing Desktop Session' }
    ]);

    const trajectories = {
      '33333333-3333-3333-3333-333333333333': {
        summary: 'Existing Desktop Session',
        status: 'CASCADE_RUN_STATUS_IDLE',
        source: 'CORTEX_TRAJECTORY_SOURCE_CASCADE_CLIENT',
        stepCount: 2,
        lastModifiedTime: '2026-12-01T10:00:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: existingUri }]
      },
      '44444444-4444-4444-4444-444444444444': {
        summary: 'CLI Session In Trusted Repo',
        status: 'CASCADE_RUN_STATUS_IDLE',
        source: 'CORTEX_TRAJECTORY_SOURCE_CLI',
        stepCount: 4,
        lastModifiedTime: '2026-12-01T11:00:00Z',
        workspaces: [{ workspaceFolderAbsoluteUri: cliWithSessionUri }]
      }
    };

    const nativeConversations = [
      {
        id: '33333333-3333-3333-3333-333333333333',
        annotations: { title: 'Existing Desktop Session' },
        state: { runState: 'RUN_STATE_IDLE', updateTime: '2026-12-01T10:00:00Z' },
        metadata: { createTime: '2026-12-01T09:50:00Z' }
      }
    ];

    harness = createMockHostHarness({
      document: doc,
      onRpc: (method) => {
        if (method === 'GetAllCascadeTrajectories') return { trajectorySummaries: trajectories };
        if (method === 'product.v1.ConversationService/ListConversations') return { conversations: nativeConversations };
        return { ok: true };
      }
    });
    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    // 1. 默认关闭：仅展示现有项目，不展示 CLI 信任项目，也不展示 CLI 会话
    const initialSettings = harness.getPluginSettings('agy-daddy.sidebar');
    assert.equal(initialSettings.includeCliTrustedProjects, false);
    assert.equal(initialSettings.includeCliSessions, false);

    const sr = (await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;
    const existingProjEl = await waitFor(() =>
      Array.from(sr.querySelectorAll('[data-node-type="project"]'))
        .find((el) => el.textContent.includes('existing-grouped-repo'))
    );
    const existingProjId = existingProjEl.getAttribute('data-project-id');

    const token = harness.bridge.getPluginToken('agy-daddy.sidebar');
    const callBridge = async (subPath, payload) => {
      const resp = await fetch(`http://127.0.0.1:${harness.bridge.port}/plugins/agy-daddy.sidebar${subPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-AGY-Plugin-Token': token },
        body: JSON.stringify(payload)
      });
      return resp.json();
    };

    // 将已有项目加入自定义分组并置顶，验证后续开启 CLI 项目时不会重复也不会覆盖既有状态
    const gRes = await callBridge('/org/group', { action: 'upsert', name: 'Pinned Work' });
    assert.equal(gRes.ok, true);
    const grpId = gRes.group.id;
    const updProjRes = await callBridge('/org/project', {
      action: 'update',
      id: existingProjId,
      rootPath: existingReal,
      workspaceUri: existingUri,
      name: 'Custom Existing Name',
      groupId: grpId
    });
    assert.equal(updProjRes.ok, true);
    const pinProjRes = await callBridge('/org/pin', {
      type: 'project',
      id: existingProjId,
      rootPath: existingReal,
      pinned: true
    });
    assert.equal(pinProjRes.ok, true);

    await waitFor(() => {
      const rows = sr.querySelectorAll(`[data-node-type="project"][data-project-id="${existingProjId}"]`);
      return rows.length === 1 && rows[0].getAttribute('data-pinned') === 'true' && rows[0].textContent.includes('Custom Existing Name');
    });

    const getProjectRowsByName = (name) =>
      Array.from(sr.querySelectorAll('[data-node-type="project"]')).filter((el) => el.textContent.includes(name));

    assert.equal(getProjectRowsByName('cli-trusted-only-repo').length, 0);
    assert.equal(getProjectRowsByName('cli-trusted-with-session').length, 0);

    // 2. 仅开启 includeCliTrustedProjects（includeCliSessions 仍为关闭）
    const updTrustedOn = await harness.updatePluginSettings('agy-daddy.sidebar', { includeCliTrustedProjects: true });
    assert.equal(updTrustedOn.ok, true);

    await waitFor(() =>
      getProjectRowsByName('cli-trusted-only-repo').length === 1
      && getProjectRowsByName('cli-trusted-with-session').length === 1
    );
    assert.equal(getProjectRowsByName('cli-missing-dir').length, 0, 'Missing CLI path must be skipped');

    // 已有项目（通过 symlink + 尾部斜杠去重）不重复，且保留自定义名称、置顶、分组
    const existingAfter = sr.querySelectorAll(`[data-node-type="project"][data-project-id="${existingProjId}"]`);
    assert.equal(existingAfter.length, 1);
    assert.equal(existingAfter[0].getAttribute('data-pinned'), 'true');
    assert.ok(existingAfter[0].textContent.includes('Custom Existing Name'));
    assert.equal(getProjectRowsByName('existing-symlink').length, 0);

    // includeCliSessions 为关时，CLI 会话仍保持隐藏
    assert.equal(
      sr.querySelector('[data-node-type="session"][data-session-id="44444444-4444-4444-4444-444444444444"]'),
      null
    );

    // 3. 同时开启 includeCliSessions -> CLI 会话归入对应 CLI 信任项目下
    const updSessionsOn = await harness.updatePluginSettings('agy-daddy.sidebar', { includeCliSessions: true });
    assert.equal(updSessionsOn.ok, true);

    const cliSessionInProj = await waitFor(() => {
      const wrap = getProjectRowsByName('cli-trusted-with-session')[0]?.closest('.agy-sb-project-wrap');
      return wrap?.querySelector('[data-node-type="session"][data-session-id="44444444-4444-4444-4444-444444444444"]') || null;
    });
    assert.ok(cliSessionInProj, 'CLI session must be grouped under matching CLI trusted project');
    const cliProjId = getProjectRowsByName('cli-trusted-with-session')[0].getAttribute('data-project-id');
    assert.equal(
      sr.querySelectorAll(`[data-node-type="project"][data-project-id="${cliProjId}"]`).length,
      1
    );

    // 4. 关闭 includeCliTrustedProjects（保持 includeCliSessions 为开）：纯 CLI 信任项目消失，已有项目不受影响
    const updTrustedOff = await harness.updatePluginSettings('agy-daddy.sidebar', { includeCliTrustedProjects: false });
    assert.equal(updTrustedOff.ok, true);

    await waitFor(() => getProjectRowsByName('cli-trusted-only-repo').length === 0);
    assert.ok(
      sr.querySelector(`[data-node-type="project"][data-project-id="${existingProjId}"][data-pinned="true"]`),
      'Existing pinned project must remain intact after disabling includeCliTrustedProjects'
    );
    assert.ok(
      sr.querySelector('[data-node-type="session"][data-session-id="44444444-4444-4444-4444-444444444444"]'),
      'CLI session must remain visible while includeCliSessions is still enabled'
    );

    // 5. CLI 配置损坏或缺失时开启开关 -> 静默降级，不报错中断
    fs.writeFileSync(cliSettingsFile, '{corrupt json', 'utf8');
    const updCorrupt = await harness.updatePluginSettings('agy-daddy.sidebar', { includeCliTrustedProjects: true });
    assert.equal(updCorrupt.ok, true);
    const bootCorrupt = await callBridge('/bootstrap', { includeCliTrustedProjects: true });
    assert.equal(bootCorrupt.ok, true);

    fs.rmSync(cliSettingsFile, { force: true });
    const bootMissing = await callBridge('/bootstrap', { includeCliTrustedProjects: true });
    assert.equal(bootMissing.ok, true);
    assert.ok(fs.existsSync(cliOnlyReal) && fs.existsSync(existingReal), 'Local workspace directories must never be deleted');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (prevCliSettingsPath === undefined) delete process.env.AGY_DADDY_CLI_SETTINGS_PATH;
    else process.env.AGY_DADDY_CLI_SETTINGS_PATH = prevCliSettingsPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});

test('includeCliTrustedProjects 黑白名单：设置变更后实时过滤 CLI 信任项目，黑名单优先，不影响桌面端项目与 CLI 配置', async () => {
  const tempRepos = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-cli-filter-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  const prevCliSettingsPath = process.env.AGY_DADDY_CLI_SETTINGS_PATH;
  let harness = null;

  try {
    const desktopDir = path.join(tempRepos, 'desktop-filter-repo');
    const workDir = path.join(tempRepos, 'work');
    const cliKeepDir = path.join(workDir, 'cli-filter-keep');
    const cliSecretDir = path.join(workDir, 'cli-filter-secret');
    const cliOutsideDir = path.join(tempRepos, 'outside', 'cli-filter-outside');
    for (const d of [desktopDir, cliKeepDir, cliSecretDir, cliOutsideDir]) fs.mkdirSync(d, { recursive: true });
    const desktopReal = realPath(desktopDir);

    const cliSettingsFile = path.join(tempRepos, 'cli-settings.json');
    const rawCliSettings = JSON.stringify({ trustedWorkspaces: [cliKeepDir, cliSecretDir, cliOutsideDir, desktopReal] });
    fs.writeFileSync(cliSettingsFile, rawCliSettings, 'utf8');
    process.env.AGY_DADDY_CLI_SETTINGS_PATH = cliSettingsFile;

    const desktopUri = url.pathToFileURL(desktopReal).href;
    const { doc, aside } = seedSidebarDocument([
      { cascadeId: '55555555-5555-5555-5555-555555555555', title: 'Desktop Filter Session' }
    ]);
    harness = createMockHostHarness({
      document: doc,
      onRpc: (method) => {
        if (method === 'GetAllCascadeTrajectories') {
          return {
            trajectorySummaries: {
              '55555555-5555-5555-5555-555555555555': {
                summary: 'Desktop Filter Session',
                status: 'CASCADE_RUN_STATUS_IDLE',
                source: 'CORTEX_TRAJECTORY_SOURCE_CASCADE_CLIENT',
                stepCount: 2,
                lastModifiedTime: '2026-12-01T10:00:00Z',
                workspaces: [{ workspaceFolderAbsoluteUri: desktopUri }]
              }
            }
          };
        }
        if (method === 'product.v1.ConversationService/ListConversations') {
          return {
            conversations: [{
              id: '55555555-5555-5555-5555-555555555555',
              annotations: { title: 'Desktop Filter Session' },
              state: { runState: 'RUN_STATE_IDLE', updateTime: '2026-12-01T10:00:00Z' },
              metadata: { createTime: '2026-12-01T09:50:00Z' }
            }]
          };
        }
        return { ok: true };
      }
    });
    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const initialSettings = harness.getPluginSettings('agy-daddy.sidebar');
    assert.deepEqual(initialSettings.cliTrustedProjectsAllowlist, []);
    assert.deepEqual(initialSettings.cliTrustedProjectsBlocklist, []);

    const sr = (await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;
    const rowsByName = (name) =>
      Array.from(sr.querySelectorAll('[data-node-type="project"]')).filter((el) => el.textContent.includes(name));
    const visible = () => ({
      desktop: rowsByName('desktop-filter-repo').length,
      keep: rowsByName('cli-filter-keep').length,
      secret: rowsByName('cli-filter-secret').length,
      outside: rowsByName('cli-filter-outside').length
    });
    assert.ok(await waitFor(() => visible().desktop === 1), 'filter step 1 visible rows: ' + JSON.stringify(visible()));

    // 1. 开启纳入、未配置名单：全部 CLI 信任项目纳入
    assert.equal((await harness.updatePluginSettings('agy-daddy.sidebar', { includeCliTrustedProjects: true })).ok, true);
    assert.ok(await waitFor(() => { const v = visible(); return v.keep === 1 && v.secret === 1 && v.outside === 1; }), 'filter step 2 visible rows: ' + JSON.stringify(visible()));

    // 2. 黑名单（列表格式，含尾部斜杠）：命中项目实时隐藏，其余保留
    assert.equal((await harness.updatePluginSettings('agy-daddy.sidebar', { cliTrustedProjectsBlocklist: [`${cliSecretDir}/`] })).ok, true);
    assert.ok(await waitFor(() => { const v = visible(); return v.secret === 0 && v.keep === 1 && v.outside === 1; }), 'filter step 3 visible rows: ' + JSON.stringify(visible()));

    // 3. 白名单 + 黑名单：只保留白名单内且未被黑名单命中的项目；同时命中时黑名单优先
    assert.equal((await harness.updatePluginSettings('agy-daddy.sidebar', { cliTrustedProjectsAllowlist: [workDir, 'relative/ignored'] })).ok, true);
    assert.ok(await waitFor(() => { const v = visible(); return v.keep === 1 && v.secret === 0 && v.outside === 0; }), 'filter step 4 visible rows: ' + JSON.stringify(visible()));
    // 桌面端会话所属项目即使不在白名单内也照常显示（名单只约束 CLI 信任项目的纳入）
    assert.equal(visible().desktop, 1);

    // 4. 通配符黑名单（同时验证：即使桌面端目录本身也在黑名单里，桌面端会话项目照常显示）
    assert.equal((await harness.updatePluginSettings('agy-daddy.sidebar', { cliTrustedProjectsAllowlist: [], cliTrustedProjectsBlocklist: ['**/cli-filter-*', desktopReal] })).ok, true);
    assert.ok(await waitFor(() => { const v = visible(); return v.keep === 0 && v.secret === 0 && v.outside === 0 && v.desktop === 1; }), 'filter step 5 visible rows: ' + JSON.stringify(visible()));

    // 5. 清空名单：恢复全部纳入
    assert.equal((await harness.updatePluginSettings('agy-daddy.sidebar', { cliTrustedProjectsBlocklist: [] })).ok, true);
    assert.ok(await waitFor(() => { const v = visible(); return v.keep === 1 && v.secret === 1 && v.outside === 1; }), 'filter step 6 visible rows: ' + JSON.stringify(visible()));

    // 6. 浏览目录命令（sidebar.browse-cli-project-path）：选择、取消、不可用错误均正常返回
    const prevDialogRes = process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT;
    try {
      process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT = workDir;
      const picked = await harness.executeCommand('sidebar.browse-cli-project-path', {
        fieldKey: 'cliTrustedProjectsAllowlist',
        values: { cliTrustedProjectsAllowlist: [] }
      });
      assert.equal(picked.ok, true);
      assert.equal(picked.cancelled, false);
      assert.equal(picked.path, workDir);

      process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT = '__CANCEL__';
      const cancelled = await harness.executeCommand('sidebar.browse-cli-project-path', {
        fieldKey: 'cliTrustedProjectsBlocklist',
        values: { cliTrustedProjectsBlocklist: [] }
      });
      assert.equal(cancelled.ok, true);
      assert.equal(cancelled.cancelled, true);

      process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT = '__UNAVAILABLE__';
      const unavailable = await harness.executeCommand('sidebar.browse-cli-project-path', {
        fieldKey: 'cliTrustedProjectsAllowlist'
      });
      assert.equal(unavailable.ok, false);
      assert.equal(unavailable.error, 'NATIVE_PICKER_UNAVAILABLE');
    } finally {
      if (prevDialogRes === undefined) delete process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT;
      else process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT = prevDialogRes;
    }

    assert.equal(fs.readFileSync(cliSettingsFile, 'utf8'), rawCliSettings, 'CLI settings file must never be modified');
    for (const d of [cliKeepDir, cliSecretDir, cliOutsideDir]) assert.ok(fs.existsSync(d), 'Local directories must never be deleted');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (prevCliSettingsPath === undefined) delete process.env.AGY_DADDY_CLI_SETTINGS_PATH;
    else process.env.AGY_DADDY_CLI_SETTINGS_PATH = prevCliSettingsPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});

test('includeCliTrustedProjects regressions: out-of-order bootstrap rejection, pinned CLI hide/restore, and worktree write isolation', async () => {
  const tempRepos = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-cli-trusted-reg-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  const prevCliSettingsPath = process.env.AGY_DADDY_CLI_SETTINGS_PATH;
  let harness = null;

  try {
    const { mainRepo } = initGitRepoWithWorktree(tempRepos);
    const manualDir = path.join(tempRepos, 'manual-project-dir');
    const cliParentDir = path.join(tempRepos, 'cli-trusted-parent');
    const cliOnlyDir = path.join(cliParentDir, 'cli-only-nested-repo');
    const cliOutsideTarget = path.join(cliParentDir, 'sub-target', 'wt-blocked');
    fs.mkdirSync(manualDir, { recursive: true });
    fs.mkdirSync(cliOnlyDir, { recursive: true });
    fs.mkdirSync(cliOutsideTarget, { recursive: true });

    const manualReal = realPath(manualDir);
    const cliParentReal = realPath(cliParentDir);
    const cliOnlyReal = realPath(cliOnlyDir);
    const cliOutsideReal = realPath(cliOutsideTarget);

    const cliSettingsFile = path.join(tempRepos, 'cli-settings.json');
    fs.writeFileSync(cliSettingsFile, JSON.stringify({
      trustedWorkspaces: [cliOnlyReal, cliParentReal]
    }), 'utf8');
    process.env.AGY_DADDY_CLI_SETTINGS_PATH = cliSettingsFile;

    const mainUri = url.pathToFileURL(mainRepo).href;
    const { doc, aside } = seedSidebarDocument([
      { cascadeId: '55555555-5555-5555-5555-555555555555', title: 'Main Repo Session' }
    ]);

    harness = createMockHostHarness({
      document: doc,
      onRpc: (method) => {
        if (method === 'GetAllCascadeTrajectories') {
          return {
            trajectorySummaries: {
              '55555555-5555-5555-5555-555555555555': {
                summary: 'Main Repo Session',
                status: 'CASCADE_RUN_STATUS_IDLE',
                source: 'CORTEX_TRAJECTORY_SOURCE_CASCADE_CLIENT',
                stepCount: 2,
                lastModifiedTime: '2026-12-01T10:00:00Z',
                workspaces: [{ workspaceFolderAbsoluteUri: mainUri }]
              }
            }
          };
        }
        if (method === 'product.v1.ConversationService/ListConversations') {
          return { conversations: [] };
        }
        return { ok: true };
      }
    });
    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const token = harness.bridge.getPluginToken('agy-daddy.sidebar');
    const callBridge = async (subPath, payload) => {
      const resp = await fetch(`http://127.0.0.1:${harness.bridge.port}/plugins/agy-daddy.sidebar${subPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-AGY-Plugin-Token': token },
        body: JSON.stringify(payload)
      });
      return resp.json();
    };

    const sr = (await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;
    const getProjectRowsByName = (name) =>
      Array.from(sr.querySelectorAll('[data-node-type="project"]')).filter((el) => el.textContent.includes(name));

    await waitFor(() => getProjectRowsByName('repo-main').length === 1);

    // Create a manual project (source: 'local') to verify it stays visible regardless of CLI toggle
    const createManualRes = await callBridge('/org/project', {
      action: 'create',
      rootPath: manualReal,
      name: 'Manual Local Project'
    });
    assert.equal(createManualRes.ok, true);
    await waitFor(() => getProjectRowsByName('Manual Local Project').length === 1);

    // 1. Out-of-order /bootstrap response regression: delay ON response so OFF resolves first, then ON resolves late
    const origBootstrap = harness.bridge.pluginRoutes.get('agy-daddy.sidebar:/bootstrap');
    let holdNextOnResolve = null;
    let delayNextOn = true;
    harness.bridge.pluginRoutes.set('agy-daddy.sidebar:/bootstrap', async (body, ctx) => {
      if (delayNextOn && body?.includeCliTrustedProjects === true) {
        delayNextOn = false;
        const result = await origBootstrap(body, ctx);
        return await new Promise((resolve) => {
          holdNextOnResolve = () => resolve(result);
        });
      }
      return origBootstrap(body, ctx);
    });

    await harness.updatePluginSettings('agy-daddy.sidebar', { includeCliTrustedProjects: true });
    await waitFor(() => typeof holdNextOnResolve === 'function');
    await harness.updatePluginSettings('agy-daddy.sidebar', { includeCliTrustedProjects: false });
    await waitFor(() => getProjectRowsByName('cli-only-nested-repo').length === 0);

    // Deliver the stale ON response after OFF has completed -> must be ignored
    holdNextOnResolve();
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(
      getProjectRowsByName('cli-only-nested-repo').length,
      0,
      'Stale out-of-order ON bootstrap response must not resurrect CLI project after toggle is OFF'
    );
    harness.bridge.pluginRoutes.set('agy-daddy.sidebar:/bootstrap', origBootstrap);

    // 2. Pin CLI-only project -> toggle OFF hides it while manual project stays -> toggle ON preserves pin
    await harness.updatePluginSettings('agy-daddy.sidebar', { includeCliTrustedProjects: true });
    const cliProjRow = await waitFor(() => getProjectRowsByName('cli-only-nested-repo')[0] || null);
    const cliProjId = cliProjRow.getAttribute('data-project-id');

    const pinRes = await callBridge('/org/pin', {
      type: 'project',
      id: cliProjId,
      rootPath: cliOnlyReal,
      projectName: 'cli-only-nested-repo',
      pinned: true
    });
    assert.equal(pinRes.ok, true);
    await waitFor(() => sr.querySelector(`[data-node-type="project"][data-project-id="${cliProjId}"][data-pinned="true"]`));

    // Toggle OFF: pinned CLI-only project must disappear from both /bootstrap and DOM, manual project stays visible
    await harness.updatePluginSettings('agy-daddy.sidebar', { includeCliTrustedProjects: false });
    await waitFor(() => getProjectRowsByName('cli-only-nested-repo').length === 0);
    const bootOff = await callBridge('/bootstrap', { includeCliTrustedProjects: false });
    assert.equal(
      bootOff.projects.some((p) => p.id === cliProjId || p.rootPath === cliOnlyReal),
      false,
      'Pinned CLI-only project must not be returned when includeCliTrustedProjects is false'
    );
    assert.equal(getProjectRowsByName('Manual Local Project').length, 1, 'Manual project must stay visible when toggle is false');

    // Toggle ON again: CLI-only project returns with pinned state intact
    await harness.updatePluginSettings('agy-daddy.sidebar', { includeCliTrustedProjects: true });
    await waitFor(() => sr.querySelector(`[data-node-type="project"][data-project-id="${cliProjId}"][data-pinned="true"]`));

    // 2b. Shared authorization root isolation: pinned CLI-only project must NOT enter org.projects (Remote / Web auth roots)
    const { createSessionOrgCore } = require('../../agy-daddy-host/src/core/workspace-org');
    const sessionOrgCoreCheck = createSessionOrgCore({
      orgPath: process.env.AGY_DADDY_SESSION_ORG_PATH,
      dbPath: null
    });
    const persistedCheck = sessionOrgCoreCheck.loadPersistedOrg();
    assert.equal(
      persistedCheck.projects.some((p) => p.rootPath === cliOnlyReal),
      false,
      'Pinned CLI project must stay out of shared org.projects (Remote allowedRoots source)'
    );
    assert.equal(
      persistedCheck.projects.some((p) => p.rootPath === manualReal),
      true,
      'Manual project must stay in shared org.projects'
    );
    const { createWorkspaceMetaStore } = require('../../agy-daddy-plugin-web/src/workspace-meta-store');
    const webMetaStore = createWorkspaceMetaStore({
      sessionOrgBridge: sessionOrgCoreCheck,
      conversationDbPath: null,
      stateVscdbPath: null
    });
    const webRoots = webMetaStore.getProjectRootPaths();
    assert.equal(webRoots.includes(manualReal), true, 'Web authorized project roots must include manual project');
    assert.equal(webRoots.includes(cliOnlyReal), false, 'Web authorized project roots must exclude pinned CLI-trusted project');

    // 2c. Trust revocation / corrupt JSON / missing CLI settings while toggle stays ON -> pinned CLI-only project must disappear
    fs.writeFileSync(cliSettingsFile, JSON.stringify({ trustedWorkspaces: [cliParentReal] }), 'utf8');
    const bootRevoked = await callBridge('/bootstrap', { includeCliTrustedProjects: true });
    assert.equal(bootRevoked.ok, true);
    assert.equal(
      bootRevoked.projects.some((p) => p.id === cliProjId || p.rootPath === cliOnlyReal),
      false,
      'Revoked CLI project must not appear even if previously pinned and toggle is ON'
    );

    fs.writeFileSync(cliSettingsFile, '{corrupt json', 'utf8');
    const bootCorruptWhileOn = await callBridge('/bootstrap', { includeCliTrustedProjects: true });
    assert.equal(bootCorruptWhileOn.ok, true);
    assert.equal(
      bootCorruptWhileOn.projects.some((p) => p.id === cliProjId || p.rootPath === cliOnlyReal),
      false,
      'Pinned CLI project must not appear when CLI settings JSON is corrupt'
    );

    fs.rmSync(cliSettingsFile, { force: true });
    const bootMissingWhileOn = await callBridge('/bootstrap', { includeCliTrustedProjects: true });
    assert.equal(bootMissingWhileOn.ok, true);
    assert.equal(
      bootMissingWhileOn.projects.some((p) => p.id === cliProjId || p.rootPath === cliOnlyReal),
      false,
      'Pinned CLI project must not appear when CLI settings file is missing'
    );

    // Re-trust later -> reappears with pinned: true metadata preserved
    fs.writeFileSync(cliSettingsFile, JSON.stringify({ trustedWorkspaces: [cliOnlyReal, cliParentReal] }), 'utf8');
    const bootReTrusted = await callBridge('/bootstrap', { includeCliTrustedProjects: true });
    assert.equal(bootReTrusted.ok, true);
    const reTrustedProj = bootReTrusted.projects.find((p) => p.id === cliProjId || p.rootPath === cliOnlyReal);
    assert.ok(reTrustedProj, 'Re-trusted CLI project must reappear');
    assert.equal(reTrustedProj.pinned, true, 'Pinned metadata must be preserved across trust revocation/restoration');

    // 3. Worktree write authorization isolation: CLI trusted roots must NOT authorize git worktree add/remove
    const wtAddDenied = await callBridge('/worktree/mutate', {
      root: mainRepo,
      action: 'add',
      branch: 'feat/unauthorized-cli-root',
      path: cliOutsideReal,
      createBranch: true
    });
    assert.equal(wtAddDenied.ok, false);
    assert.equal(wtAddDenied.statusCode, 403);
    assert.equal(wtAddDenied.error, 'PATH_OUTSIDE_WORKSPACE');

    const wtRemoveDenied = await callBridge('/worktree/mutate', {
      root: mainRepo,
      action: 'remove',
      path: cliOutsideReal
    });
    assert.equal(wtRemoveDenied.ok, false);
    assert.equal(wtRemoveDenied.statusCode, 403);
    assert.equal(wtRemoveDenied.error, 'PATH_OUTSIDE_WORKSPACE');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (prevCliSettingsPath === undefined) delete process.env.AGY_DADDY_CLI_SETTINGS_PATH;
    else process.env.AGY_DADDY_CLI_SETTINGS_PATH = prevCliSettingsPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});

test('linked-worktree-only CLI trusted project preserves rename across subsequent bootstrap refreshes', async () => {
  const tempRepos = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-cli-wt-rename-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  const prevCliSettingsPath = process.env.AGY_DADDY_CLI_SETTINGS_PATH;
  let harness = null;

  try {
    const { mainRepo, linkedWt } = initGitRepoWithWorktree(tempRepos);
    const cliSettingsFile = path.join(tempRepos, 'cli-settings.json');
    fs.writeFileSync(cliSettingsFile, JSON.stringify({
      trustedWorkspaces: [linkedWt]
    }), 'utf8');
    process.env.AGY_DADDY_CLI_SETTINGS_PATH = cliSettingsFile;

    const { doc, aside } = seedSidebarDocument([]);
    harness = createMockHostHarness({
      document: doc,
      onRpc: (method) => {
        if (method === 'GetAllCascadeTrajectories') return { trajectorySummaries: {} };
        if (method === 'product.v1.ConversationService/ListConversations') return { conversations: [] };
        return { ok: true };
      }
    });
    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const token = harness.bridge.getPluginToken('agy-daddy.sidebar');
    const callBridge = async (subPath, payload) => {
      const resp = await fetch(`http://127.0.0.1:${harness.bridge.port}/plugins/agy-daddy.sidebar${subPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-AGY-Plugin-Token': token },
        body: JSON.stringify(payload)
      });
      return resp.json();
    };

    const sr = (await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;
    await harness.updatePluginSettings('agy-daddy.sidebar', { includeCliTrustedProjects: true });

    const bootInitial = await callBridge('/bootstrap', { includeCliTrustedProjects: true, refreshWorktrees: true });
    assert.equal(bootInitial.ok, true);
    const wtProject = bootInitial.projects.find((p) => p.rootPath === mainRepo || p.worktrees?.some((w) => w.path === linkedWt));
    assert.ok(wtProject, 'Linked-worktree-only CLI project should appear after enabling includeCliTrustedProjects');
    const projId = wtProject.id;

    const renameRes = await callBridge('/org/project', {
      action: 'update',
      id: projId,
      rootPath: wtProject.rootPath,
      name: 'Renamed CLI worktree project'
    });
    assert.equal(renameRes.ok, true);

    const bootAfter = await callBridge('/bootstrap', { includeCliTrustedProjects: true, refreshWorktrees: true });
    assert.equal(bootAfter.ok, true);
    const afterProj = bootAfter.projects.find((p) => p.id === projId);
    assert.ok(afterProj, 'Renamed linked-worktree CLI project must remain discoverable on subsequent bootstrap');
    assert.equal(afterProj.name, 'Renamed CLI worktree project');
    await waitFor(() => {
      const row = sr.querySelector(`[data-node-type="project"][data-project-id="${projId}"]`);
      return Boolean(row && row.textContent.includes('Renamed CLI worktree project'));
    });
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (prevCliSettingsPath === undefined) delete process.env.AGY_DADDY_CLI_SETTINGS_PATH;
    else process.env.AGY_DADDY_CLI_SETTINGS_PATH = prevCliSettingsPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});

test('restored project is skipped by runAutoArchiveSweep with RECENTLY_RESTORED until full interval elapses', async () => {
  const tempRepos = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-restore-sweep-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  let harness = null;

  try {
    const oldRepo = path.join(tempRepos, 'old-repo');
    fs.mkdirSync(oldRepo, { recursive: true });
    const realOldRepo = fs.realpathSync.native(oldRepo);
    const oldUri = url.pathToFileURL(realOldRepo).href;

    const { doc, aside } = seedSidebarDocument([]);
    harness = createMockHostHarness({
      document: doc,
      onRpc: (method) => {
        if (method === 'GetAllCascadeTrajectories') {
          return {
            trajectorySummaries: {
              'ses-old-1': {
                summary: 'Old session',
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: '2026-11-01T00:00:00Z',
                workspaces: [{ workspaceFolderAbsoluteUri: oldUri }]
              }
            }
          };
        }
        if (method === 'product.v1.ConversationService/ListConversations') {
          return {
            conversations: [{
              id: 'ses-old-1',
              metadata: { createTime: '2026-11-01T00:00:00Z' },
              annotations: { title: 'Old session', pinned: false, archived: false },
              state: { summary: 'Old session', runState: 'RUN_STATE_IDLE', updateTime: '2026-11-01T00:00:00Z' }
            }]
          };
        }
        return { ok: true };
      }
    });
    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const token = harness.bridge.getPluginToken('agy-daddy.sidebar');
    const callBridge = async (subPath, payload) => {
      const resp = await fetch(`http://127.0.0.1:${harness.bridge.port}/plugins/agy-daddy.sidebar${subPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-AGY-Plugin-Token': token },
        body: JSON.stringify(payload)
      });
      return resp.json();
    };

    await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'));
    const createdOld = await callBridge('/org/project', {
      action: 'create',
      name: 'Old Repo',
      rootPath: realOldRepo,
      workspaceUri: oldUri
    });
    assert.equal(createdOld.ok, true);
    const oldProj = createdOld.project;

    const nowMs = Date.now();
    const sweep1 = await callBridge('/org/auto-archive/run', {
      force: true,
      nowMs,
      settings: { autoArchiveEnabled: true, autoArchiveIntervalDays: 7, autoArchiveOnlyCleanProjects: false }
    });
    assert.equal(sweep1.ok, true);
    assert.ok(sweep1.archivedProjectIds.includes(oldProj.id), 'Expired project must be archived on first sweep');

    const unarch = await callBridge('/org/project', {
      action: 'unarchive',
      id: oldProj.id,
      archived: false,
      rootPath: realOldRepo
    });
    assert.equal(unarch.ok, true);

    const sweepAfterRestore = await callBridge('/org/auto-archive/run', {
      force: true,
      nowMs: nowMs + 1000,
      settings: { autoArchiveEnabled: true, autoArchiveIntervalDays: 7, autoArchiveOnlyCleanProjects: false }
    });
    assert.equal(sweepAfterRestore.ok, true);
    assert.equal(sweepAfterRestore.archivedProjectIds.length, 0);
    assert.ok(
      sweepAfterRestore.skippedProjects.some((s) => s.id === oldProj.id && s.reason === 'RECENTLY_RESTORED'),
      'Restored project must be skipped with RECENTLY_RESTORED'
    );

    const sweepAfterInterval = await callBridge('/org/auto-archive/run', {
      force: true,
      nowMs: nowMs + 8 * 24 * 60 * 60 * 1000,
      settings: { autoArchiveEnabled: true, autoArchiveIntervalDays: 7, autoArchiveOnlyCleanProjects: false }
    });
    assert.equal(sweepAfterInterval.ok, true);
    assert.ok(
      sweepAfterInterval.archivedProjectIds.includes(oldProj.id),
      'Project must become eligible for auto-archive again after full interval elapses'
    );
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});

test('linked worktree new session uses overrideWorkspaceUris without main nativeProjectId, ListProjects resolves zero-history UUID, and Cmd+Enter / project-selector sync work', async () => {
  const tempRepos = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-new-session-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  const prevCliSettingsPath = process.env.AGY_DADDY_CLI_SETTINGS_PATH;
  let harness = null;

  try {
    const { mainRepo, linkedWt } = initGitRepoWithWorktree(tempRepos);
    const zeroHistoryDir = path.join(tempRepos, 'zero-history-native');
    fs.mkdirSync(zeroHistoryDir, { recursive: true });
    const realZeroDir = fs.realpathSync.native(zeroHistoryDir);
    const mainUri = url.pathToFileURL(mainRepo).href;
    const linkedUri = url.pathToFileURL(linkedWt).href;
    const zeroUri = url.pathToFileURL(realZeroDir).href;

    const mainUuid = '11111111-1111-4111-8111-111111111111';
    const zeroUuid = '22222222-2222-4222-8222-222222222222';

    const cliSettingsFile = path.join(tempRepos, 'cli-settings.json');
    fs.writeFileSync(cliSettingsFile, JSON.stringify({ trustedWorkspaces: [mainRepo] }), 'utf8');
    process.env.AGY_DADDY_CLI_SETTINGS_PATH = cliSettingsFile;

    const { doc, aside } = seedSidebarDocument([]);
    const composerRoot = createMockElement('div', doc);
    composerRoot.className = 'surface-composer';
    const editorEl = createMockElement('div', doc);
    editorEl.setAttribute('data-lexical-editor', 'true');
    editorEl.setAttribute('contenteditable', 'true');
    const sendBtnEl = createMockElement('button', doc);
    sendBtnEl.setAttribute('data-testid', 'send-button');
    composerRoot.appendChild(editorEl);
    composerRoot.appendChild(sendBtnEl);
    doc.body.appendChild(composerRoot);
    const rpcCalls = [];
    let failCreateConv = false;

    harness = createMockHostHarness({
      document: doc,
      onRpc: (method, params) => {
        rpcCalls.push({ method, params });
        if (method === 'GetAllCascadeTrajectories') {
          return {
            trajectorySummaries: {
              'ses-main-1': {
                summary: 'Main session',
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: '2026-12-01T10:00:00Z',
                workspaces: [{ workspaceFolderAbsoluteUri: mainUri }]
              }
            }
          };
        }
        if (method === 'product.v1.ConversationService/ListConversations') {
          return {
            conversations: [{
              id: 'ses-main-1',
              metadata: { createTime: '2026-12-01T10:00:00Z', projectId: mainUuid },
              annotations: { title: 'Main session', pinned: false, archived: false },
              state: { summary: 'Main session', runState: 'RUN_STATE_IDLE', updateTime: '2026-12-01T10:00:00Z' }
            }]
          };
        }
        if (method === 'ListProjects') {
          return {
            projectResources: {
              resources: [{ id: zeroUuid, folderUri: zeroUri }]
            }
          };
        }
        if (method === 'product.v1.ConversationService/CreateConversation') {
          if (failCreateConv) throw new Error('CREATE_FAILED');
          return { conversation: { id: `native-conv-${rpcCalls.length}` } };
        }
        if (method === 'StartCascade') {
          return { cascadeId: `cascade-${rpcCalls.length}` };
        }
        if (method === 'SendUserCascadeMessage') {
          return { ok: true };
        }
        return { ok: true };
      }
    });
    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const token = harness.bridge.getPluginToken('agy-daddy.sidebar');
    const callBridge = async (subPath, payload) => {
      const resp = await fetch(`http://127.0.0.1:${harness.bridge.port}/plugins/agy-daddy.sidebar${subPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-AGY-Plugin-Token': token },
        body: JSON.stringify(payload)
      });
      return resp.json();
    };

    const sr = (await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;
    await harness.updatePluginSettings('agy-daddy.sidebar', { includeCliTrustedProjects: true });

    // 1. Zero-history native project resolves UUID via ListProjects and falls back to projectEnvConfig when CreateConversation fails
    const zeroCreated = await callBridge('/org/project', {
      action: 'create',
      name: 'Zero History',
      rootPath: realZeroDir,
      workspaceUri: zeroUri
    });
    assert.equal(zeroCreated.ok, true);
    failCreateConv = true;
    const sesZero = await callBridge('/session/create', {
      projectId: zeroCreated.project.id,
      workspaceUri: zeroUri,
      initialMessage: 'hello zero',
      requireInitialMessage: true
    });
    assert.equal(sesZero.ok, true);
    const zeroCascadeCall = rpcCalls.find((c) => c.method === 'StartCascade' && c.params?.projectEnvConfig?.projectId === zeroUuid);
    assert.ok(zeroCascadeCall, 'StartCascade must receive projectEnvConfig with resolved ListProjects UUID');

    // 2. Linked worktree new session via Cmd+Enter must NOT use mainUuid and must pass overrideWorkspaceUris
    await waitFor(() => Array.from(sr.querySelectorAll('[data-node-type="worktree"]')).some((el) => !el.querySelector('.agy-sb-wt-home-icon')));
    const wtRow = Array.from(sr.querySelectorAll('[data-node-type="worktree"]')).find((el) => !el.querySelector('.agy-sb-wt-home-icon'));
    const wtBtn = wtRow.querySelector('button[data-action="new-worktree-session"]');
    wtBtn.click();
    await waitFor(() => sr.querySelector('[data-draft="true"]'));

    editorEl.textContent = 'linked worktree cmd enter';
    editorEl.dispatchEvent({ type: 'keydown', key: 'Enter', metaKey: true, shiftKey: false, altKey: false, ctrlKey: false, isComposing: false, target: editorEl });

    await waitFor(() => rpcCalls.some((c) => c.method === 'StartCascade' && Array.isArray(c.params?.overrideWorkspaceUris) && c.params.overrideWorkspaceUris.includes(linkedUri)));
    const wtCreateConv = rpcCalls.find((c) => c.method === 'product.v1.ConversationService/CreateConversation' && c.params?.projectId === mainUuid);
    assert.equal(wtCreateConv, undefined, 'Linked worktree must never call CreateConversation with main repo nativeProjectId');

    // 3. Native project selector item "无项目关联" cancels active draftSession
    wtBtn.click();
    await waitFor(() => sr.querySelector('[data-draft="true"]'));
    const selectorItem = doc.createElement('button');
    selectorItem.setAttribute('data-testid', 'project-selector-item');
    selectorItem.textContent = '无项目关联';
    doc.body.appendChild(selectorItem);
    selectorItem.click();
    await waitFor(() => !sr.querySelector('[data-draft="true"]'));
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (prevCliSettingsPath === undefined) delete process.env.AGY_DADDY_CLI_SETTINGS_PATH;
    else process.env.AGY_DADDY_CLI_SETTINGS_PATH = prevCliSettingsPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});

test('sidebar.browse-worktree-path: defaultPath resolution (abs/~/relative/empty/forbidden), i18n title, pick/cancel/unavailable & probe linkage', async () => {
  const { resolveWorktreeBrowseOptions } = require(path.join(PLUGIN_DIR, 'src', 'node'));
  const workspaceOrg = require(path.join(HOST_ROOT, 'src', 'core', 'workspace-org'));
  const zhLocale = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'locales', 'zh-CN.json'), 'utf8'));
  const enLocale = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'locales', 'en.json'), 'utf8'));
  const manifest = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'agy-plugin.json'), 'utf8'));
  const browseCmdDecl = (manifest.contributes?.commands || []).find((c) => c.id === 'sidebar.browse-worktree-path');
  assert.ok(browseCmdDecl && browseCmdDecl.title?.['zh-CN'] && browseCmdDecl.title?.en, 'manifest declares sidebar.browse-worktree-path with bilingual title');

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-wt-browse-'));
  const absTarget = path.join(tempRoot, 'wt-store');
  fs.mkdirSync(absTarget, { recursive: true });
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  let harness = null;

  try {
    // 1. Unit checks for defaultPath & locale-aware title
    const absOpt = resolveWorktreeBrowseOptions({ values: { worktreeBasePath: absTarget }, locale: 'zh-CN' }, null, workspaceOrg);
    assert.equal(absOpt.defaultPath, path.resolve(absTarget));
    assert.equal(absOpt.title, zhLocale['dialog.worktreeBasePickerPrompt']);

    const tildeOpt = resolveWorktreeBrowseOptions({ values: { worktreeBasePath: '~/my-wt-base' }, locale: 'en' }, null, workspaceOrg);
    assert.equal(tildeOpt.defaultPath, path.join(os.homedir(), 'my-wt-base'));
    assert.equal(tildeOpt.title, enLocale['dialog.worktreeBasePickerPrompt']);

    const relOpt = resolveWorktreeBrowseOptions({ values: { worktreeBasePath: '.worktrees' }, locale: 'zh-CN' }, null, workspaceOrg);
    assert.equal(relOpt.defaultPath, '', 'Relative worktreeBasePath must fall back to empty defaultPath');

    const emptyOpt = resolveWorktreeBrowseOptions({ values: { worktreeBasePath: '' }, locale: 'en' }, null, workspaceOrg);
    assert.equal(emptyOpt.defaultPath, '');

    const forbiddenOpt = resolveWorktreeBrowseOptions({ values: { worktreeBasePath: '/etc' }, locale: 'en' }, null, workspaceOrg);
    assert.equal(forbiddenOpt.defaultPath, '', 'Forbidden system root must fall back to empty defaultPath');

    // 2. End-to-end command execution via harness: pick -> save -> validate probe, cancel, unavailable
    const { doc } = seedSidebarDocument([{ cascadeId: 'wt-browse-1', title: 'WT Browse' }]);
    harness = createMockHostHarness({
      document: doc,
      onRpc: () => ({ trajectorySummaries: {} })
    });
    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const prevDialogRes = process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT;
    try {
      process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT = absTarget;
      const picked = await harness.executeCommand('sidebar.browse-worktree-path', {
        fieldKey: 'worktreeBasePath',
        values: { worktreeBasePath: '.worktrees' },
        locale: 'zh-CN'
      });
      assert.equal(picked.ok, true);
      assert.equal(picked.cancelled, false);
      assert.equal(picked.path, path.resolve(absTarget));

      const saved = await harness.updatePluginSettings('agy-daddy.sidebar', { worktreeBasePath: picked.path });
      assert.equal(saved.ok, true);
      const probed = await harness.executeCommand('sidebar.validate-worktree-path', {
        value: picked.path,
        locale: 'zh-CN'
      });
      assert.equal(probed.found, true);
      assert.equal(probed.path, path.resolve(absTarget));
      assert.match(probed.message, /绝对路径校验通过/);

      process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT = '__CANCEL__';
      const cancelled = await harness.executeCommand('sidebar.browse-worktree-path', {
        fieldKey: 'worktreeBasePath',
        values: { worktreeBasePath: picked.path },
        locale: 'en'
      });
      assert.equal(cancelled.ok, true);
      assert.equal(cancelled.cancelled, true);

      process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT = '__UNAVAILABLE__';
      const unavailable = await harness.executeCommand('sidebar.browse-worktree-path', {
        fieldKey: 'worktreeBasePath',
        values: { worktreeBasePath: '' }
      });
      assert.equal(unavailable.ok, false);
      assert.equal(unavailable.error, 'NATIVE_PICKER_UNAVAILABLE');
    } finally {
      if (prevDialogRes === undefined) delete process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT;
      else process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT = prevDialogRes;
    }
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('AGYD-135: worktreeExposure sync, >3 idle collapse, 5-state Notification Rings, host.git mutate & background inspect', async () => {
  const { normalizeWorktreeExposureSettings, readCliConversationTranscript } = require('../src/node');
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-135-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  let harness = null;

  try {
    // 1. Unit check: normalizeWorktreeExposureSettings
    const exp = normalizeWorktreeExposureSettings({
      worktreeExposureEnabled: true,
      worktreeExposureMode: 'whitelist',
      worktreeExposureIncludePaths: '~/Projects\n/tmp/a',
      worktreeExposureExcludePaths: ['~/Downloads']
    });
    assert.deepEqual(exp, {
      enabled: true,
      mode: 'whitelist',
      includePaths: ['~/Projects', '/tmp/a'],
      excludePaths: ['~/Downloads']
    });

    // 2. Unit check: readCliConversationTranscript with missing/invalid id returns empty cleanly
    const missingTx = readCliConversationTranscript('nonexistent-id-123', { homeDir: tempRoot });
    assert.equal(missingTx.found, false);
    assert.deepEqual(missingTx.messages, []);

    // 3. Integration check with Host workspace/git/agents mocks
    const repoDir = path.join(tempRoot, 'demo-repo');
    fs.mkdirSync(repoDir, { recursive: true });
    execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repoDir });
    fs.writeFileSync(path.join(repoDir, 'README.md'), 'hello\n');
    execFileSync('git', ['add', '.'], { cwd: repoDir });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir });

    const wtIdlePaths = [];
    for (let i = 1; i <= 5; i += 1) {
      const p = path.join(tempRoot, `demo-repo-idle-${i}`);
      execFileSync('git', ['worktree', 'add', '-b', `feat/idle-${i}`, p], { cwd: repoDir });
      wtIdlePaths.push(p);
    }

    const createdViaHostGit = [];
    const removedViaHostGit = [];
    let forceDirtyError = true;

    const { doc, aside } = seedSidebarDocument([
      { cascadeId: 'sess-main-run', title: 'Main Running', workspaceUri: `file://${repoDir}`, isRunning: true }
    ]);

    harness = createMockHostHarness({
      document: doc,
      onRpc: (method) => {
        if (method === 'GetAllCascadeTrajectories') {
          return {
            trajectorySummaries: {
              'sess-main-run': {
                summary: 'Main Running',
                status: 'CASCADE_RUN_STATUS_RUNNING',
                workspaces: [{ workspaceFolderAbsoluteUri: `file://${repoDir}` }]
              },
              'cli-indexed-1': {
                summary: 'CLI Indexed',
                status: 'CASCADE_RUN_STATUS_IDLE',
                workspaces: [{ workspaceFolderAbsoluteUri: `file://${wtIdlePaths[0]}` }]
              }
            }
          };
        }
        return {};
      }
    });
    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');

    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const token = harness.bridge.getPluginToken('agy-daddy.sidebar');
    const callBridge = async (subPath, payload = {}) => {
      const resp = await fetch(`http://127.0.0.1:${port}/plugins/agy-daddy.sidebar${subPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-AGY-Plugin-Token': token, Connection: 'close' },
        body: JSON.stringify(payload)
      });
      return resp.json();
    };

    const enhancedRoot = await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'));
    const sr = enhancedRoot.shadowRoot;

    // Verify all 6 worktrees (1 main + 5 idle) render directly without idle-collapse button
    await waitFor(() => sr.querySelectorAll('[data-node-type="worktree"]').length === 6);
    assert.equal(sr.querySelector('[data-action="toggle-idle-worktrees"]'), null, 'Idle worktrees should not be collapsed');

    // Verify running ring exists on running session (or bubbled worktree when collapsed)
    const runningRing = sr.querySelector('.agy-sb-running-ring');
    assert.ok(runningRing, 'Running session/worktree should render .agy-sb-running-ring');

    // Verify background-inspect for CLI indexed vs unindexed
    const indexedRes = await callBridge('/worktree/background-inspect', {
      agentSource: 'antigravity',
      sessionId: 'cli-indexed-1',
      worktreePath: wtIdlePaths[0]
    });
    assert.equal(indexedRes.ok, true);
    assert.equal(indexedRes.lsIndexed, true);

    const unindexedRes = await callBridge('/worktree/background-inspect', {
      agentSource: 'antigravity',
      sessionId: 'cli-unindexed-999',
      worktreePath: wtIdlePaths[1]
    });
    assert.equal(unindexedRes.ok, true);
    assert.equal(unindexedRes.lsIndexed, false);
    assert.equal(Array.isArray(unindexedRes.messages), true);

    // Verify node.js direct activate with mocked host.git / host.workspace / host.agents
    const nodeMod = require('../src/node');
    await nodeMod.deactivate();
    const routes = new Map();
    const stateMap = new Map();
    const events = [];
    let exposureSaved = null;
    await nodeMod.activate({
      settings: {
        get: () => ({ worktreeExposureEnabled: true, worktreeExposureMode: 'all', worktreeExposureIncludePaths: [], worktreeExposureExcludePaths: [] }),
        update: async () => ({ ok: true }),
        onChange: () => () => {}
      },
      state: {
        set: (k, v) => stateMap.set(k, v),
        subscribe: (k, fn) => {
          if (k === 'state:host.worktree-sessions@1') {
            fn({
              exposure: { enabled: true, mode: 'all', includePaths: [], excludePaths: [] },
              items: [{
                id: 'wt-ext-1',
                repoRoot: repoDir,
                worktreePath: wtIdlePaths[0],
                branch: 'feat/idle-1',
                isMainWorktree: false,
                sessionId: 'ext-sess-1',
                agentSource: 'external',
                adapterId: 'claude-code',
                status: 'needs_approval',
                pendingApprovalIds: ['apr-1']
              }]
            });
          }
          return () => {};
        }
      },
      events: {
        emit: (t, p) => events.push({ t, p }),
        on: () => () => {}
      },
      bridge: {
        registerRoute: (subPath, fn) => { routes.set(subPath, fn); return () => routes.delete(subPath); }
      },
      git: {
        createWorktree: async (p) => {
          createdViaHostGit.push(p);
          return { ok: true, worktreePath: p.worktreePath, branch: p.branch, recoveryPointId: 'rp-create-1' };
        },
        removeWorktree: async (p) => {
          removedViaHostGit.push(p);
          if (forceDirtyError && !p.force) {
            const err = new Error('Worktree has 2 uncommitted change(s)');
            err.code = 'GIT_WORKTREE_DIRTY';
            err.details = { uncommittedCount: 2, unpushedCount: 1 };
            throw err;
          }
          return { ok: true, worktreePath: p.worktreePath, recoveryPointId: 'rp-remove-1' };
        }
      },
      workspace: {
        listWorktreeSessions: async () => ({ exposure: { enabled: true, mode: 'all', includePaths: [], excludePaths: [] }, items: [] }),
        setWorktreeExposureConfig: async (cfg) => { exposureSaved = cfg; return cfg; }
      },
      agents: {
        getSession: async (id) => ({
          sessionId: id,
          adapterId: 'claude-code',
          title: 'Fix bug',
          status: 'waiting_approval',
          events: [{ seq: 1, type: 'user_message', text: 'Run tests' }, { seq: 2, type: 'assistant', text: 'Need approval' }]
        }),
        getSessionHandoff: async () => ({ summary: '2 files modified, ready for review' })
      }
    });

    const mutateRoute = routes.get('/worktree/mutate');
    const bgRoute = routes.get('/worktree/background-inspect');
    const projRoute = routes.get('/org/project');
    const bootRoute = routes.get('/bootstrap');
    assert.ok(mutateRoute && bgRoute && projRoute && bootRoute);
    await projRoute({ action: 'create', rootPath: repoDir, name: 'demo' });
    await bootRoute({});

    // Test host.git.createWorktree via /worktree/mutate
    const addViaHost = await mutateRoute({
      root: repoDir,
      action: 'add',
      branch: 'feat/via-host',
      createBranch: true
    });
    assert.equal(addViaHost.ok, true);
    assert.equal(createdViaHostGit.length, 1);

    // Test host.git.removeWorktree GIT_WORKTREE_DIRTY details propagation
    const dirtyRes = await mutateRoute({
      root: repoDir,
      action: 'remove',
      path: wtIdlePaths[0],
      force: false
    });
    assert.equal(dirtyRes.ok, false);
    assert.equal(dirtyRes.error, 'GIT_WORKTREE_DIRTY');
    assert.equal(dirtyRes.details.uncommittedCount, 2);
    assert.equal(dirtyRes.details.unpushedCount, 1);

    // Test force remove succeeds with recoveryPointId
    const forceRes = await mutateRoute({
      root: repoDir,
      action: 'remove',
      path: wtIdlePaths[0],
      force: true
    });
    assert.equal(forceRes.ok, true);
    assert.equal(forceRes.recoveryPointId, 'rp-remove-1');
    assert.equal(removedViaHostGit.length, 2);

    // Test external agent background-inspect
    const extInspect = await bgRoute({
      agentSource: 'external',
      sessionId: 'ext-sess-1',
      worktreePath: wtIdlePaths[0]
    });
    assert.equal(extInspect.ok, true);
    assert.equal(extInspect.agentSource, 'external');
    assert.equal(extInspect.messages.length, 2);
    assert.equal(extInspect.handoff.summary, '2 files modified, ready for review');

    await nodeMod.deactivate();
    assert.equal(exposureSaved, null);
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('AGYD-153: data-agy-shared-dom-signal=1 replaces rootChildObserver with host:dom-mutated@1 and disconnects cleanly on dispose', async () => {
  const { mount, dispose } = require('../src/renderer');
  const doc = createMockDocument();
  doc.documentElement.setAttribute('data-agy-shared-dom-signal', '1');
  const aside = createMockElement('aside', doc);
  doc.body.appendChild(aside);

  const observers = [];
  class SpyMO {
    constructor(cb) {
      this._cb = cb;
      this._target = null;
      this._opts = null;
      this.disconnected = false;
      observers.push(this);
    }
    observe(target, opts) {
      this._target = target;
      this._opts = opts;
    }
    disconnect() {
      this.disconnected = true;
    }
  }

  const prevDoc = globalThis.document;
  const prevMO = globalThis.MutationObserver;
  globalThis.document = doc;
  globalThis.MutationObserver = SpyMO;

  const domListeners = new Set();
  let unsubscribed = false;
  try {
    await mount({
      _titlePollIntervalMs: 60_000,
      _idlePollIntervalMs: 60_000,
      settings: { get: () => ({ viewMode: 'enhanced' }), onChange: () => () => {} },
      bridge: {
        post: async (route) => {
          if (route === '/bootstrap') {
            return {
              ok: true,
              version: 2,
              revision: 1,
              groups: [],
              projects: [],
              sessions: [],
              collapsedNodes: { projects: {}, worktrees: {} },
              pins: { sessions: [], projects: [], groups: [] },
              groupOrder: { pinned: [], normal: [] },
              projectOrder: {},
              sessionOrder: {},
              worktreeTombstones: {},
              archivedProjects: {},
              archivedProjectCount: 0,
              archivedCount: 0
            };
          }
          return { ok: true };
        }
      },
      events: {
        on: (topic, fn) => {
          if (topic === 'host:dom-mutated@1') domListeners.add(fn);
          return () => {
            domListeners.delete(fn);
            if (topic === 'host:dom-mutated@1') unsubscribed = true;
          };
        },
        emit: () => {}
      },
      state: { set: () => {}, get: () => null, subscribe: () => () => {} },
      anchors: {
        query: (name) => (name === 'sidebar.root' ? aside : null),
        observe: () => () => {}
      },
      services: { provide: () => () => {} }
    });

    await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'));

    const childOnlyObs = observers.filter((o) => o._target === aside && o._opts?.childList === true && !o._opts?.subtree);
    assert.equal(childOnlyObs.length, 0, 'With data-agy-shared-dom-signal=1, sidebar must create 0 rootChildObserver instances');
    assert.equal(domListeners.size, 1, 'sidebar must subscribe to host:dom-mutated@1');

    // Triggering host:dom-mutated@1 should execute without throwing
    for (const fn of domListeners) fn({ structural: true, chat: false, roots: [] });

    dispose();
    assert.equal(unsubscribed, true, 'dispose() must unsubscribe host:dom-mutated@1');
    assert.equal(domListeners.size, 0);
    assert.equal(observers.every((o) => o.disconnected), true, 'All remaining scoped observers must disconnect on dispose()');
  } finally {
    dispose();
    globalThis.document = prevDoc;
    globalThis.MutationObserver = prevMO;
  }
});

test('AGYD-166 v2.39 能力对齐：状态分组、Customize Sidebar、Fork、Pin 双向同步与官方 Worktree（会话菜单不含移动到项目）', async () => {
  const tempRepos = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-v239-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  let harness = null;

  try {
    const { execFileSync } = require('node:child_process');
    const execGit = (cwd, args) => execFileSync('git', args, { cwd, stdio: 'pipe' });
    const repoDir = path.join(tempRepos, 'demo-repo');
    const nativeWtDir = path.join(tempRepos, '.gemini', 'antigravity', 'worktrees', 'demo-repo', 'wt-native');
    fs.mkdirSync(repoDir, { recursive: true });
    fs.mkdirSync(nativeWtDir, { recursive: true });
    execGit(repoDir, ['init']);
    execGit(repoDir, ['config', 'user.email', 'test@example.com']);
    execGit(repoDir, ['config', 'user.name', 'Test']);
    fs.writeFileSync(path.join(repoDir, 'README.md'), '# Demo\n', 'utf8');
    execGit(repoDir, ['add', '.']);
    execGit(repoDir, ['commit', '-m', 'init']);
    execGit(repoDir, ['worktree', 'add', '-b', 'feat/native-wt', nativeWtDir]);

    const repoReal = realPath(repoDir);
    const nativeWtReal = realPath(nativeWtDir);
    const repoUri = url.pathToFileURL(repoReal).href;
    const nativeWtUri = url.pathToFileURL(nativeWtReal).href;

    const cidRunning = 'aaaa1111-1111-1111-1111-111111111111';
    const cidForkable = 'aaaa2222-2222-2222-2222-222222222222';
    const cidEmpty = 'aaaa3333-3333-3333-3333-333333333333';
    const cidForkedChild = 'aaaa4444-4444-4444-4444-444444444444';

    let nativePinnedState = { [cidRunning]: true };
    const rpcCalls = [];

    const { doc, aside } = seedSidebarDocument([
      { cascadeId: cidRunning, title: 'Running Session' },
      { cascadeId: cidForkable, title: 'Forkable Session' },
      { cascadeId: cidEmpty, title: 'Empty Session' },
      { cascadeId: cidForkedChild, title: 'Forked Child Session' }
    ]);

    harness = createMockHostHarness({
      document: doc,
      onRpc: (method, body) => {
        rpcCalls.push({ method, body });
        if (method === 'GetAllCascadeTrajectories') {
          return {
            trajectorySummaries: {
              [cidRunning]: {
                summary: 'Running Session',
                status: 'CASCADE_RUN_STATUS_RUNNING',
                isRunning: true,
                stepCount: 3,
                lastModifiedTime: '2026-12-10T01:00:00Z',
                workspaces: [{ workspaceFolderAbsoluteUri: repoUri }]
              },
              [cidForkable]: {
                summary: 'Forkable Session',
                status: 'CASCADE_RUN_STATUS_IDLE',
                stepCount: 2,
                lastModifiedTime: '2026-12-10T00:50:00Z',
                workspaces: [{ workspaceFolderAbsoluteUri: repoUri }]
              },
              [cidEmpty]: {
                summary: 'Empty Session',
                status: 'CASCADE_RUN_STATUS_IDLE',
                stepCount: 0,
                lastModifiedTime: '2026-12-10T00:40:00Z',
                workspaces: [{ workspaceFolderAbsoluteUri: nativeWtUri }]
              },
              [cidForkedChild]: {
                summary: 'Forked Child Session',
                status: 'CASCADE_RUN_STATUS_IDLE',
                stepCount: 1,
                lastModifiedTime: '2026-12-10T00:55:00Z',
                workspaces: [{ workspaceFolderAbsoluteUri: repoUri }],
                forkedFrom: { conversationId: cidForkable, stepIndex: 1, stepType: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' }
              }
            }
          };
        }
        if (method === 'product.v1.ConversationService/ListConversations') {
          return {
            conversations: [
              {
                id: cidRunning,
                annotations: { title: 'Running Session', pinned: Boolean(nativePinnedState[cidRunning]) },
                state: { runState: 'RUN_STATE_RUNNING', updateTime: '2026-12-10T01:00:00Z' },
                metadata: { createTime: '2026-12-10T00:00:00Z' }
              },
              {
                id: cidForkable,
                annotations: { title: 'Forkable Session', pinned: false },
                state: { runState: 'RUN_STATE_IDLE', updateTime: '2026-12-10T00:50:00Z' },
                metadata: { createTime: '2026-12-10T00:00:00Z' }
              },
              {
                id: cidEmpty,
                annotations: { title: 'Empty Session', pinned: false },
                state: { runState: 'RUN_STATE_IDLE', updateTime: '2026-12-10T00:40:00Z' },
                metadata: { createTime: '2026-12-10T00:00:00Z' }
              },
              {
                id: cidForkedChild,
                annotations: { title: 'Forked Child Session', pinned: false },
                state: { runState: 'RUN_STATE_IDLE', updateTime: '2026-12-10T00:55:00Z' },
                metadata: { createTime: '2026-12-10T00:00:00Z' }
              }
            ]
          };
        }
        if (method === 'GetCascadeTrajectory') {
          if (body?.cascadeId === cidEmpty) {
            return { trajectory: { steps: [{ type: 'CORTEX_STEP_TYPE_USER_INPUT', stepIndex: 0 }] } };
          }
          return {
            trajectory: {
              steps: [
                { type: 'CORTEX_STEP_TYPE_USER_INPUT', stepIndex: 0 },
                { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', stepIndex: 1 }
              ]
            }
          };
        }
        if (method === 'ForkConversation') {
          return { cascadeId: 'bbbb9999-9999-9999-9999-999999999999' };
        }
        if (method === 'CreateWorktree') {
          return { worktreePath: nativeWtReal, branch: body?.branch || 'feat/official-wt' };
        }
        if (method === 'UpdateConversationAnnotations' || method === 'product.v1.ConversationService/UpdateConversation') {
          return { ok: true };
        }
        return { ok: true };
      }
    });

    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const sr = (await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;
    await waitFor(() => sr.querySelector(`[data-session-id="${cidForkedChild}"]`));

    const token = harness.bridge.getPluginToken('agy-daddy.sidebar');
    const callBridge = async (subPath, payload) => {
      const resp = await fetch(`http://127.0.0.1:${port}/plugins/agy-daddy.sidebar${subPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-AGY-Plugin-Token': token, Connection: 'close' },
        body: JSON.stringify(payload)
      });
      return resp.json();
    };

    // 1. Official Worktree origin='native' badge & ForkedFrom lineage badge
    assert.ok(sr.querySelector('[data-badge="wt-origin-native"]'), 'Official native worktree badge must render');
    assert.ok(sr.querySelector(`[data-session-id="${cidForkedChild}"] [data-badge="forked-from"]`), 'ForkedFrom lineage badge must render');

    // 2. Header 3-icon toolbar, Customize Sidebar popover & Status-grouped view + filter indicator
    const toolbarEl = sr.querySelector('.agy-sb-toolbar');
    const toolbarBtns = Array.from(toolbarEl?.children || []);
    assert.deepEqual(
      toolbarBtns.map((b) => b.getAttribute('data-action')),
      ['new-group', 'new-project', 'customize-sidebar']
    );
    assert.equal(toolbarEl.querySelector('[data-action="toggle-organize-by"]'), null);
    assert.equal(toolbarEl.querySelector('[data-action="refresh-worktrees"]'), null);
    for (const btn of toolbarBtns) {
      assert.equal(btn.getAttribute('title'), null, 'Header icon buttons must not use native title');
      assert.ok(btn.getAttribute('aria-label')?.trim().length > 0, 'Header icon button must have aria-label');
      assert.ok(btn.querySelector('.agy-sb-tooltip')?.textContent?.trim().length > 0, 'Header icon button must have custom tooltip');
      assert.equal(btn.querySelector('.agy-sb-tooltip')?.textContent?.startsWith('+ '), false, 'Tooltip must not include + prefix');
    }

    const customizeBtn = sr.querySelector('[data-action="customize-sidebar"]');
    assert.ok(customizeBtn, 'Customize Sidebar button must exist');
    assert.equal(customizeBtn.getAttribute('data-filter-active'), 'false');
    customizeBtn.click();
    const popover = await waitFor(() => {
      const el = sr.querySelector('[data-popover="customize-sidebar"]');
      return el && !el.hidden ? el : null;
    });
    assert.ok(popover.querySelector('button[data-action="refresh-worktrees"]'), 'Popover must include refresh-worktrees button');
    popover.querySelector('[data-organize-option="status"]').click();
    await waitFor(() => sr.querySelector('.agy-sb-body[data-organize-by="status"]'));
    assert.equal(customizeBtn.getAttribute('data-filter-active'), 'true');
    assert.ok(sr.querySelector('[data-section="status-group-running"]'), 'Running status group must render');
    assert.ok(sr.querySelector('[data-section="status-group-idle"]'), 'Idle status group must render');

    // Switch back to Projects view -> filter indicator resets to false
    popover.querySelector('[data-organize-option="projects"]').click();
    await waitFor(() => sr.querySelector('.agy-sb-body[data-organize-by="projects"]'));
    assert.equal(customizeBtn.getAttribute('data-filter-active'), 'false');
    // Status filter non-all also activates filter indicator
    popover.querySelector('[data-filter-option="unread"]').click();
    await waitFor(() => customizeBtn.getAttribute('data-filter-active') === 'true');
    popover.querySelector('[data-filter-option="all"]').click();
    await waitFor(() => customizeBtn.getAttribute('data-filter-active') === 'false');
    customizeBtn.click();

    // 3. ForkConversation & 0-step / user-only-step guard
    const forkOk = await callBridge('/session/fork', {
      cascadeId: cidForkable,
      target: 'FORK_TARGET_CURRENT_WORKSPACE'
    });
    assert.equal(forkOk.ok, true);
    assert.equal(forkOk.cascadeId, 'bbbb9999-9999-9999-9999-999999999999');
    assert.equal(forkOk.forkAtStepIndex, 1);

    const forkBlocked = await callBridge('/session/fork', {
      cascadeId: cidEmpty,
      target: 'FORK_TARGET_CURRENT_WORKSPACE'
    });
    assert.equal(forkBlocked.ok, false);
    assert.equal(forkBlocked.error, 'FORK_NO_ELIGIBLE_STEP');

    // 4. Enhanced session menu must NOT expose "Move to Project"
    const forkableRow = sr.querySelector(`[data-node-type="session"][data-session-id="${cidForkable}"]`);
    assert.ok(forkableRow);
    forkableRow.querySelector('button[data-action="session-menu"]').click();
    const openSesMenuRoot = await waitFor(() => getMenuRoot(doc));
    assert.equal(openSesMenuRoot.querySelector('button[data-action="session-move-project-submenu"]'), null, 'Enhanced session menu must not expose Move to Project submenu');
    assert.equal(openSesMenuRoot.querySelector('button[data-action="move-session-to-project"]'), null);
    assert.equal(openSesMenuRoot.querySelector('button[data-action="move-session-outside-project"]'), null);
    doc.dispatchEvent({ type: 'keydown', key: 'Escape', preventDefault() {}, stopPropagation() {} });

    // 5. Bidirectional annotations.pinned sync (native unpin -> enhanced unpin)
    assert.ok(sr.querySelector('[data-section="pinned-sessions"] [data-session-id="' + cidRunning + '"]'));
    nativePinnedState[cidRunning] = false;
    clickRefreshWorktrees(sr);
    await waitFor(() => !sr.querySelector('[data-section="pinned-sessions"] [data-session-id="' + cidRunning + '"]'));

    // 6. CreateWorktree RPC preference when no custom path is specified
    const wtRes = await callBridge('/worktree/mutate', {
      root: repoReal,
      action: 'add',
      branch: 'feat/official-wt',
      useNativeWorktree: true
    });
    assert.equal(wtRes.ok, true);
    assert.equal(wtRes.origin, 'native');
    assert.ok(rpcCalls.some((c) => c.method === 'CreateWorktree'));
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});

test('AGYD-241: show all unarchived worktrees, keep badge count consistent, and support worktree archive/restore + search', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-agyd241-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  let harness = null;

  try {
    const repoDir = path.join(tempRoot, 'demo-wt-repo');
    fs.mkdirSync(repoDir, { recursive: true });
    execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repoDir });
    fs.writeFileSync(path.join(repoDir, 'README.md'), 'hello\n');
    execFileSync('git', ['add', '.'], { cwd: repoDir });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir });

    const wtPaths = [];
    for (let i = 1; i <= 4; i += 1) {
      const p = path.join(tempRoot, `demo-wt-feat-${i}`);
      execFileSync('git', ['worktree', 'add', '-b', `feat/wt-${i}`, p], { cwd: repoDir });
      wtPaths.push(fs.realpathSync(p));
    }
    const realRepo = fs.realpathSync(repoDir);

    const { doc, aside } = seedSidebarDocument([
      { cascadeId: 'sess-wt1-1', title: 'WT1 Session', workspaceUri: `file://${wtPaths[0]}`, isRunning: false }
    ]);

    harness = createMockHostHarness({
      document: doc,
      onRpc: (method) => {
        if (method === 'GetAllCascadeTrajectories') {
          return {
            trajectorySummaries: {
              'sess-wt1-1': {
                summary: 'WT1 Session',
                status: 'CASCADE_RUN_STATUS_IDLE',
                workspaces: [{ workspaceFolderAbsoluteUri: `file://${wtPaths[0]}` }]
              }
            }
          };
        }
        return {};
      }
    });
    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');

    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const token = harness.bridge.getPluginToken('agy-daddy.sidebar');
    const callBridge = async (subPath, payload = {}) => {
      const resp = await fetch(`http://127.0.0.1:${port}/plugins/agy-daddy.sidebar${subPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-AGY-Plugin-Token': token, Connection: 'close' },
        body: JSON.stringify(payload)
      });
      return resp.json();
    };

    const enhancedRoot = await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'));
    const sr = enhancedRoot.shadowRoot;

    // 1. All 5 worktrees (1 main + 4 non-main) render directly with zero collapse
    await waitFor(() => sr.querySelectorAll('[data-node-type="worktree"]').length === 5);
    assert.equal(sr.querySelector('[data-action="toggle-idle-worktrees"]'), null);

    const getWtBadgeCount = () => {
      const currentProjRow = sr.querySelector('[data-node-type="project"]');
      if (!currentProjRow) return -1;
      const tags = Array.from(currentProjRow.querySelectorAll('.agy-sb-tag'));
      const wtTag = tags.find((el) => /\d+\s*(工作树|worktree)/i.test(el.textContent || ''));
      return wtTag ? parseInt(wtTag.textContent, 10) : -1;
    };
    assert.equal(getWtBadgeCount(), 5);

    // 2. Main worktree has NO archive button; non-main worktrees DO
    const wtRows = Array.from(sr.querySelectorAll('[data-node-type="worktree"]'));
    const mainRow = wtRows.find((r) => r.getAttribute('data-worktree-branch') === 'main');
    const feat1Row = wtRows.find((r) => r.getAttribute('data-worktree-branch') === 'feat/wt-1');
    assert.ok(mainRow);
    assert.ok(feat1Row);
    assert.equal(mainRow.querySelector('[data-action="archive-worktree"]'), null);
    const archBtn = feat1Row.querySelector('[data-action="archive-worktree"]');
    assert.ok(archBtn);

    // Backend rejects main worktree archive
    const mainWtId = mainRow.getAttribute('data-worktree-id');
    const rejectMain = await callBridge('/org/worktree/archive', { worktreeId: mainWtId, archived: true });
    assert.equal(rejectMain.ok, false);
    assert.equal(rejectMain.error, 'CANNOT_ARCHIVE_MAIN_WORKTREE');

    // 3. Archive feat/wt-1 -> disappears from active list, badge decrements to 4, appears in archived section
    const feat1Id = feat1Row.getAttribute('data-worktree-id');
    archBtn.click();
    await waitFor(() => sr.querySelectorAll('[data-node-type="worktree"]').length === 4);
    assert.equal(getWtBadgeCount(), 4);
    assert.equal(fs.existsSync(wtPaths[0]), true, 'Local worktree directory must remain untouched');

    const archHeader = sr.querySelector('[data-node-type="archived-group"]');
    assert.ok(archHeader);
    assert.equal(archHeader.querySelector('.agy-sb-count')?.textContent, '1');
    archHeader.click();
    const archWtRow = await waitFor(() => sr.querySelector(`[data-node-type="archived-worktree"][data-worktree-id="${feat1Id}"]`));
    assert.ok(archWtRow);
    assert.ok(archWtRow.querySelector('[data-role="archived-worktree-project"]'));

    // 4. Search matches archived worktree and auto-expands archived section
    sr.querySelector('[data-node-type="archived-group"]').click(); // collapse archived section
    const searchInput = sr.querySelector('input.agy-sb-search');
    assert.ok(searchInput);
    searchInput.value = 'feat/wt-1';
    searchInput.dispatchEvent({ type: 'input', target: searchInput });
    await waitFor(() => sr.querySelector(`[data-node-type="archived-worktree"][data-worktree-id="${feat1Id}"]`));
    searchInput.value = '';
    searchInput.dispatchEvent({ type: 'input', target: searchInput });

    // 5. Restore feat/wt-1 -> returns to active list, badge restores to 5, archived count becomes 0
    sr.querySelector('[data-node-type="archived-group"]').click();
    const restoreBtn = await waitFor(() => sr.querySelector(`[data-node-type="archived-worktree"][data-worktree-id="${feat1Id}"] [data-action="unarchive-worktree"]`));
    restoreBtn.click();
    await waitFor(() => sr.querySelectorAll('[data-node-type="worktree"]').length === 5);
    assert.equal(getWtBadgeCount(), 5);
    assert.equal(sr.querySelector('[data-node-type="archived-group"]')?.querySelector('.agy-sb-count')?.textContent, '0');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('cliTrustedProjectsAllowlist/Blocklist filter includeCliSessions (RPC + DB) and includeCliTrustedProjects with symlinks without affecting desktop', async () => {
  const { DatabaseSync } = require('node:sqlite');
  const tempRepos = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-cli-session-filter-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  const prevCliSettingsPath = process.env.AGY_DADDY_CLI_SETTINGS_PATH;
  const prevDbPath = process.env.AGY_DADDY_CONVERSATION_DB_PATH;
  let harness = null;

  try {
    const desktopDir = path.join(tempRepos, 'desktop-repo');
    const cliAllowedDir = path.join(tempRepos, 'cli-allowed');
    const cliBlockedRealDir = path.join(tempRepos, 'cli-blocked-real');
    const cliBlockedLinkDir = path.join(tempRepos, 'cli-blocked-link');
    const cliDbBlockedDir = path.join(tempRepos, 'cli-db-blocked');
    const cliTrustedOnlyDir = path.join(tempRepos, 'cli-trusted-only');
    for (const d of [desktopDir, cliAllowedDir, cliBlockedRealDir, cliDbBlockedDir, cliTrustedOnlyDir]) {
      fs.mkdirSync(d, { recursive: true });
    }
    fs.symlinkSync(cliBlockedRealDir, cliBlockedLinkDir);

    const desktopReal = realPath(desktopDir);
    const cliAllowedReal = realPath(cliAllowedDir);
    const cliBlockedReal = realPath(cliBlockedRealDir);
    const cliDbBlockedReal = realPath(cliDbBlockedDir);
    const cliTrustedOnlyReal = realPath(cliTrustedOnlyDir);

    const cliSettingsFile = path.join(tempRepos, 'cli-settings.json');
    const rawCliSettings = JSON.stringify({
      trustedWorkspaces: [cliAllowedReal, cliBlockedReal, cliTrustedOnlyReal]
    }, null, 2);
    fs.writeFileSync(cliSettingsFile, rawCliSettings, 'utf8');
    process.env.AGY_DADDY_CLI_SETTINGS_PATH = cliSettingsFile;

    const dbPath = path.join(tempRepos, 'conversation_summaries.db');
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
    const insertDb = db.prepare(`
      INSERT INTO conversation_summaries (conversation_id, title, step_count, last_modified_time, workspace_uris, status, source, project_id, agent_name)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertDb.run(
      'cid-cli-db-blocked',
      'CLI DB Blocked Session',
      3,
      '2026-12-01T11:00:00Z',
      JSON.stringify([url.pathToFileURL(cliDbBlockedReal).href]),
      'CASCADE_RUN_STATUS_IDLE',
      'CORTEX_TRAJECTORY_SOURCE_CLI',
      'default-cli-project',
      ''
    );
    insertDb.run(
      'cid-cli-db-allowed',
      'CLI DB Allowed Session',
      3,
      '2026-12-01T11:05:00Z',
      JSON.stringify([url.pathToFileURL(cliAllowedReal).href]),
      'CASCADE_RUN_STATUS_IDLE',
      'CORTEX_TRAJECTORY_SOURCE_CLI',
      'default-cli-project',
      ''
    );
    db.close();
    process.env.AGY_DADDY_CONVERSATION_DB_PATH = dbPath;

    const { doc, aside } = seedSidebarDocument([
      { cascadeId: 'cid-desktop-1', title: 'Desktop Session' }
    ]);

    harness = createMockHostHarness({
      document: doc,
      initialSettings: {
        includeCliSessions: true,
        includeCliTrustedProjects: false,
        cliTrustedProjectsAllowlist: [],
        cliTrustedProjectsBlocklist: [cliBlockedLinkDir, cliDbBlockedReal]
      },
      onRpc: (method) => {
        if (method === 'GetAllCascadeTrajectories') {
          return {
            trajectorySummaries: {
              'cid-desktop-1': {
                summary: 'Desktop Session',
                status: 'CASCADE_RUN_STATUS_IDLE',
                source: 'CORTEX_TRAJECTORY_SOURCE_CASCADE_CLIENT',
                stepCount: 2,
                lastModifiedTime: '2026-12-01T12:00:00Z',
                workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(desktopReal).href }]
              },
              'cid-cli-rpc-allowed': {
                summary: 'CLI RPC Allowed',
                status: 'CASCADE_RUN_STATUS_IDLE',
                source: 'CORTEX_TRAJECTORY_SOURCE_CLI',
                stepCount: 2,
                lastModifiedTime: '2026-12-01T12:01:00Z',
                workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(cliAllowedReal).href }]
              },
              'cid-cli-rpc-blocked': {
                summary: 'CLI RPC Blocked',
                status: 'CASCADE_RUN_STATUS_IDLE',
                source: 'CORTEX_TRAJECTORY_SOURCE_CLI',
                stepCount: 2,
                lastModifiedTime: '2026-12-01T12:02:00Z',
                workspaces: [{ workspaceFolderAbsoluteUri: url.pathToFileURL(cliBlockedReal).href }]
              },
              'cid-cli-rpc-nows': {
                summary: 'CLI RPC No Workspace',
                status: 'CASCADE_RUN_STATUS_IDLE',
                source: 'CORTEX_TRAJECTORY_SOURCE_CLI',
                stepCount: 2,
                lastModifiedTime: '2026-12-01T12:03:00Z',
                workspaces: []
              }
            }
          };
        }
        if (method === 'product.v1.ConversationService/ListConversations') {
          return {
            conversations: [
              {
                id: 'cid-desktop-1',
                title: 'Desktop Session',
                workspaceUris: [url.pathToFileURL(desktopReal).href],
                lastModifiedTime: '2026-12-01T12:00:00Z'
              }
            ]
          };
        }
        return { ok: true };
      }
    });
    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const token = harness.bridge.getPluginToken('agy-daddy.sidebar');
    const callBridge = async (subPath, payload) => {
      const resp = await fetch(`http://127.0.0.1:${harness.bridge.port}/plugins/agy-daddy.sidebar${subPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-AGY-Plugin-Token': token },
        body: JSON.stringify(payload)
      });
      return resp.json();
    };

    const sr = (await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;
    const hasSession = (id) => Boolean(sr.querySelector(`[data-session-id="${id}"]`));

    const createManualRes = await callBridge('/org/project', {
      action: 'create',
      rootPath: desktopReal,
      name: 'desktop-repo'
    });
    assert.equal(createManualRes.ok, true);

    // Mode 1: only includeCliSessions=true, blocklist uses symlink & realpath
    await waitFor(() => hasSession('cid-desktop-1') && hasSession('cid-cli-rpc-allowed') && hasSession('cid-cli-db-allowed'));
    assert.equal(hasSession('cid-cli-rpc-blocked'), false, 'symlink blocklist must hide realpath CLI RPC session');
    assert.equal(hasSession('cid-cli-db-blocked'), false, 'blocklist must hide CLI DB session');
    const bootOnlyBlock = await callBridge('/bootstrap', {
      includeCliSessions: true,
      includeCliTrustedProjects: false,
      cliTrustedProjectsAllowlist: [],
      cliTrustedProjectsBlocklist: [cliBlockedLinkDir, cliDbBlockedReal]
    });
    assert.equal(
      bootOnlyBlock.sessions.some((s) => s.cascadeId === 'cid-cli-rpc-nows'),
      true,
      'no-workspace CLI session must remain when only blocklist is set'
    );
    assert.equal(bootOnlyBlock.projects.some((p) => p.name === 'cli-blocked-real' || p.rootPath === cliBlockedReal), false, 'blocked CLI session must not create phantom project');
    assert.equal(bootOnlyBlock.projects.some((p) => p.name === 'cli-db-blocked' || p.rootPath === cliDbBlockedReal), false, 'blocked CLI DB session must not create phantom project');
    assert.equal(bootOnlyBlock.projects.some((p) => p.name === 'desktop-repo' || p.rootPath === desktopReal), true, 'desktop project must remain visible');

    // Update settings dynamically: set non-empty allowlist (including cliBlockedReal to verify blocklist wins)
    await harness.updatePluginSettings('agy-daddy.sidebar', {
      cliTrustedProjectsAllowlist: [cliAllowedReal, cliBlockedReal],
      cliTrustedProjectsBlocklist: [cliBlockedLinkDir, cliDbBlockedReal]
    });
    const bootAllowAndBlock = await callBridge('/bootstrap', {
      includeCliSessions: true,
      includeCliTrustedProjects: false,
      cliTrustedProjectsAllowlist: [cliAllowedReal, cliBlockedReal],
      cliTrustedProjectsBlocklist: [cliBlockedLinkDir, cliDbBlockedReal]
    });
    assert.equal(
      bootAllowAndBlock.sessions.some((s) => s.cascadeId === 'cid-cli-rpc-nows'),
      false,
      'no-workspace CLI session must be filtered out when allowlist is non-empty'
    );
    assert.equal(bootAllowAndBlock.sessions.some((s) => s.cascadeId === 'cid-desktop-1'), true, 'desktop session unaffected by CLI allowlist');
    assert.equal(bootAllowAndBlock.sessions.some((s) => s.cascadeId === 'cid-cli-rpc-allowed'), true);
    assert.equal(bootAllowAndBlock.sessions.some((s) => s.cascadeId === 'cid-cli-db-allowed'), true);
    assert.equal(bootAllowAndBlock.sessions.some((s) => s.cascadeId === 'cid-cli-rpc-blocked'), false, 'blocklist must win over allowlist');
    assert.equal(bootAllowAndBlock.sessions.some((s) => s.cascadeId === 'cid-cli-db-blocked'), false, 'blocklist must hide CLI DB session');

    // Mode 2: enable includeCliTrustedProjects too and verify cli-trusted-only is filtered out by allowlist
    await harness.updatePluginSettings('agy-daddy.sidebar', { includeCliTrustedProjects: true });
    const bootMode2 = await callBridge('/bootstrap', {
      includeCliSessions: true,
      includeCliTrustedProjects: true,
      cliTrustedProjectsAllowlist: [cliAllowedReal, cliBlockedReal],
      cliTrustedProjectsBlocklist: [cliBlockedLinkDir, cliDbBlockedReal]
    });
    assert.equal(bootMode2.projects.some((p) => p.rootPath === cliTrustedOnlyReal), false);
    assert.equal(bootMode2.projects.some((p) => p.rootPath === cliAllowedReal), true);

    assert.equal(fs.readFileSync(cliSettingsFile, 'utf8'), rawCliSettings, 'CLI settings.json must never be modified');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (prevCliSettingsPath === undefined) delete process.env.AGY_DADDY_CLI_SETTINGS_PATH;
    else process.env.AGY_DADDY_CLI_SETTINGS_PATH = prevCliSettingsPath;
    if (prevDbPath === undefined) delete process.env.AGY_DADDY_CONVERSATION_DB_PATH;
    else process.env.AGY_DADDY_CONVERSATION_DB_PATH = prevDbPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});

test('AGYD-248: sidebar Meta shortcut badges sync with chat-nav enableCmdHoldConvBadges and stay intact when chat-nav is absent', async () => {
  // Part A: chat-nav + sidebar loaded together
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

    // 1. Hold Meta -> badges show; disable enableCmdHoldConvBadges while held -> immediately hidden
    doc.dispatchEvent({ type: 'keydown', key: 'Meta', metaKey: true, shiftKey: false, ctrlKey: false, altKey: false });
    await waitFor(() => sr.querySelectorAll('.agy-sidebar-shortcut-badge').length >= 2);

    await harness.updatePluginSettings('agy-daddy.chat-nav', { enableCmdHoldConvBadges: false });
    await waitFor(() => sr.querySelectorAll('.agy-sidebar-shortcut-badge').length === 0);

    // 2. Release & hold Meta again while disabled -> badges do NOT appear
    doc.dispatchEvent({ type: 'keyup', key: 'Meta', metaKey: false });
    doc.dispatchEvent({ type: 'keydown', key: 'Meta', metaKey: true, shiftKey: false, ctrlKey: false, altKey: false });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(sr.querySelectorAll('.agy-sidebar-shortcut-badge').length, 0);

    // 3. Re-enable -> hold Meta shows badges again
    doc.dispatchEvent({ type: 'keyup', key: 'Meta', metaKey: false });
    await harness.updatePluginSettings('agy-daddy.chat-nav', { enableCmdHoldConvBadges: true });
    doc.dispatchEvent({ type: 'keydown', key: 'Meta', metaKey: true, shiftKey: false, ctrlKey: false, altKey: false });
    await waitFor(() => sr.querySelectorAll('.agy-sidebar-shortcut-badge').length >= 2);
    doc.dispatchEvent({ type: 'keyup', key: 'Meta', metaKey: false });
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    await harness.cleanup();
  }

  // Part B: sidebar alone without chat-nav -> Meta badges still work normally
  const { doc: docSolo, aside: asideSolo } = seedSidebarDocument([
    { cascadeId: 'ses-solo-1', title: 'Solo Alpha' },
    { cascadeId: 'ses-solo-2', title: 'Solo Beta' }
  ]);
  const harnessSolo = createMockHostHarness({
    document: docSolo,
    onRpc: (method) => {
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            'ses-solo-1': { summary: 'Solo Alpha', status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: '2026-11-26T12:00:00Z' },
            'ses-solo-2': { summary: 'Solo Beta', status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: '2026-11-26T11:00:00Z' }
          }
        };
      }
      return { ok: true };
    }
  });
  process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harnessSolo.tempRoot, 'session-org.json');
  try {
    const { port } = await harnessSolo.bridge.start(0);
    harnessSolo.rendererHost.configure({ bridgePort: port });
    await harnessSolo.loadAndRunPlugin(PLUGIN_DIR);

    const enhancedRoot = await waitFor(() => asideSolo.querySelector('#agy-sidebar-enhanced-root'));
    const sr = enhancedRoot.shadowRoot;
    await waitFor(() => sr.querySelectorAll('[data-node-type="session"]').length >= 2);

    docSolo.dispatchEvent({ type: 'keydown', key: 'Meta', metaKey: true, shiftKey: false, ctrlKey: false, altKey: false });
    await waitFor(() => sr.querySelectorAll('.agy-sidebar-shortcut-badge').length >= 2);
    docSolo.dispatchEvent({ type: 'keyup', key: 'Meta', metaKey: false });
    await waitFor(() => sr.querySelectorAll('.agy-sidebar-shortcut-badge').length === 0);
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    await harnessSolo.cleanup();
  }
});

test('draft page syncs target project (?project=uuid & selector), native worktree environment, main SOT reset, external worktree target bar & StartCascade projectEnvConfig', async () => {
  const tempRepos = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-draft-sync-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  let harness = null;

  try {
    const { mainRepo, linkedWt } = initGitRepoWithWorktree(tempRepos);
    const nativeEnvWtRaw = path.join(tempRepos, 'native-env-wt');
    execFileSync('git', ['-C', mainRepo, 'worktree', 'add', '-b', 'feat/native-env', nativeEnvWtRaw], { stdio: 'pipe' });
    const nativeEnvWt = realPath(nativeEnvWtRaw);

    const mainUri = url.pathToFileURL(mainRepo).href;
    const linkedUri = url.pathToFileURL(linkedWt).href;
    const nativeEnvUri = url.pathToFileURL(nativeEnvWt).href;
    const mainProjectUuid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const nativeEnvId = 'env-native-1';
    const nativeEnvName = 'native-env-wt';

    const { doc, aside } = seedSidebarDocument([]);
    const composerRoot = doc.querySelector('.surface-composer');
    const editorEl = doc.querySelector('[data-lexical-editor="true"]');
    const sendBtnEl = doc.querySelector('[data-testid="input-send-button"]');

    // Mock Antigravity draft page toolbar (project-selector-trigger + branch-pill-trigger)
    const toolbar = createMockElement('div', doc);
    toolbar.setAttribute('data-testid', 'input-box-bottom-toolbar');
    const projTrig = createMockElement('button', doc);
    projTrig.setAttribute('data-testid', 'project-selector-trigger');
    projTrig.setAttribute('data-project-selection', 'standalone');
    projTrig.textContent = '无项目';
    toolbar.appendChild(projTrig);

    const branchTrig = createMockElement('button', doc);
    branchTrig.setAttribute('data-testid', 'branch-pill-trigger');
    const branchLabel = createMockElement('span', doc);
    branchLabel.setAttribute('data-testid', 'branch-pill-label');
    branchLabel.textContent = 'main';
    const envSuffixSpan = createMockElement('span', doc);
    envSuffixSpan.textContent = '· 新工作树';
    branchTrig.appendChild(branchLabel);
    branchTrig.appendChild(envSuffixSpan);
    toolbar.appendChild(branchTrig);
    composerRoot.appendChild(toolbar);

    let activePopup = null;
    const closePopup = () => {
      if (activePopup) {
        activePopup.remove();
        activePopup = null;
      }
    };
    let copyChecked = true;
    let selectedNativeEnv = null;

    branchTrig.addEventListener('click', () => {
      closePopup();
      const popup = createMockElement('div', doc);
      popup.setAttribute('role', 'menu');
      const brOpt = createMockElement('div', doc);
      brOpt.setAttribute('data-testid', 'branch-option');
      brOpt.setAttribute('role', 'menuitem');
      brOpt.textContent = 'main';
      popup.appendChild(brOpt);

      const copySwitch = createMockElement('div', doc);
      copySwitch.setAttribute('role', 'menuitemcheckbox');
      copySwitch.setAttribute('aria-checked', copyChecked ? 'true' : 'false');
      copySwitch.textContent = '在新工作树中工作';
      copySwitch.addEventListener('click', () => {
        copyChecked = !copyChecked;
        selectedNativeEnv = null;
        copySwitch.setAttribute('aria-checked', copyChecked ? 'true' : 'false');
        branchTrig.removeAttribute('data-branch-readonly');
        envSuffixSpan.textContent = copyChecked ? '· 新工作树' : '';
        closePopup();
      });
      popup.appendChild(copySwitch);

      const envItem = createMockElement('div', doc);
      envItem.setAttribute('role', 'menuitem');
      envItem.textContent = nativeEnvName;
      if (selectedNativeEnv === nativeEnvId) {
        envItem.setAttribute('aria-selected', 'true');
      }
      envItem.addEventListener('click', () => {
        if (selectedNativeEnv === nativeEnvId) {
          selectedNativeEnv = null;
          copyChecked = false;
          branchTrig.removeAttribute('data-branch-readonly');
          branchLabel.textContent = 'main';
          envSuffixSpan.textContent = '';
        } else {
          selectedNativeEnv = nativeEnvId;
          copyChecked = false;
          branchTrig.setAttribute('data-branch-readonly', 'true');
          branchLabel.textContent = 'feat/native-env';
          envSuffixSpan.textContent = `· ${nativeEnvName}`;
        }
        closePopup();
      });
      popup.appendChild(envItem);

      doc.body.appendChild(popup);
      activePopup = popup;
    });

    const rpcCalls = [];
    harness = createMockHostHarness({
      document: doc,
      onRpc: (method, params) => {
        rpcCalls.push({ method, params });
        if (method === 'GetAllCascadeTrajectories') {
          return {
            trajectorySummaries: {
              'ses-seed-1': {
                summary: 'Seed Session',
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: '2026-12-01T10:00:00Z',
                workspaces: [{ workspaceFolderAbsoluteUri: mainUri }]
              }
            }
          };
        }
        if (method === 'ListProjects') {
          return { projectIds: [mainProjectUuid] };
        }
        if (method === 'ReadProjects') {
          return {
            projects: [{
              id: mainProjectUuid,
              name: path.basename(mainRepo),
              projectResources: {
                resources: [{ type: { case: 'gitFolder', value: { folderUri: mainUri } } }]
              },
              environments: {
                environments: [{
                  id: nativeEnvId,
                  name: nativeEnvName,
                  resources: {
                    resources: [{ type: { case: 'folderUri', value: nativeEnvUri } }]
                  }
                }]
              }
            }]
          };
        }
        if (method === 'StartCascade') {
          return { cascadeId: `cascade-sync-${rpcCalls.length}` };
        }
        if (method === 'SendUserCascadeMessage') {
          return { ok: true };
        }
        return { ok: true };
      }
    });

    const pushedUrls = [];
    let curPathAndSearch = '/c/11111111-1111-4111-8111-111111111111';
    harness.mockMainWin.location = {
      get href() { return `http://localhost:3000${curPathAndSearch}`; },
      get pathname() { return curPathAndSearch.split('?')[0]; },
      get search() {
        const q = curPathAndSearch.indexOf('?');
        return q >= 0 ? curPathAndSearch.slice(q) : '';
      },
      origin: 'http://localhost:3000'
    };
    harness.mockMainWin.history = {
      pushState(_st, _title, nextUrl) {
        curPathAndSearch = String(nextUrl || '');
        pushedUrls.push(curPathAndSearch);
        if (curPathAndSearch.includes(`project=${mainProjectUuid}`)) {
          projTrig.setAttribute('data-project-selection', 'project');
          projTrig.textContent = path.basename(mainRepo);
        }
      }
    };

    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const sr = (await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;
    await waitFor(() => sr.querySelectorAll('[data-node-type="worktree"]').length >= 3);

    // 1. Click "+" on Main worktree -> navigates to /?project=<uuid>, clears stale "新工作树" copy switch back to SOT, and shows target bar
    const mainWtRow = Array.from(sr.querySelectorAll('[data-node-type="worktree"]')).find((el) => el.querySelector('.agy-sb-wt-home-icon'));
    assert.ok(mainWtRow, 'Main worktree row must render');
    mainWtRow.querySelector('button[data-action="new-worktree-session"]').click();

    await waitFor(() => pushedUrls.includes(`/?project=${mainProjectUuid}`));
    await waitFor(() => copyChecked === false && envSuffixSpan.textContent === '');
    const draftBarHost1 = await waitFor(() => doc.querySelector('#agy-sidebar-draft-target-root'));
    const barSr1 = draftBarHost1.shadowRoot;
    assert.ok(barSr1.querySelector('[data-chip="project"]').textContent.includes(path.basename(mainRepo)));
    assert.ok(barSr1.querySelector('[data-chip="branch"]').textContent.includes('main'));

    // 2. Click "+" on Native Antigravity Worktree Environment -> navigates to /?project=<uuid>, selects native env in branch-pill menu, and submits with projectEnvConfig.environmentId
    const nativeEnvRow = Array.from(sr.querySelectorAll('[data-node-type="worktree"]')).find((el) => String(el.getAttribute('data-worktree-branch') || '').includes('feat/native-env'));
    assert.ok(nativeEnvRow, 'Native env worktree row must render');
    nativeEnvRow.querySelector('button[data-action="new-worktree-session"]').click();

    await waitFor(() => selectedNativeEnv === nativeEnvId);
    assert.equal(branchTrig.getAttribute('data-branch-readonly'), 'true');
    assert.equal(branchLabel.textContent, 'feat/native-env');
    assert.ok(envSuffixSpan.textContent.includes(nativeEnvName));
    const barSr2 = doc.querySelector('#agy-sidebar-draft-target-root').shadowRoot;
    assert.ok(barSr2.querySelector('[data-chip="worktree"]').textContent.includes(nativeEnvName));
    assert.ok(barSr2.querySelector('[data-chip="branch"]').textContent.includes('feat/native-env'));

    editorEl.textContent = 'hello native env';
    sendBtnEl.click();
    await waitFor(() => rpcCalls.some((c) => c.method === 'StartCascade' && c.params?.projectEnvConfig?.environmentId === nativeEnvId));
    const envCascadeCall = rpcCalls.find((c) => c.method === 'StartCascade' && c.params?.projectEnvConfig?.environmentId === nativeEnvId);
    assert.equal(envCascadeCall.params.projectEnvConfig.projectId, mainProjectUuid);
    assert.ok(envCascadeCall.params.workspaceUris.includes(nativeEnvUri));
    await waitFor(() => doc.querySelector('#agy-sidebar-draft-target-root') === null);

    // 3. Click "+" on External Linked Worktree -> navigates to /?project=<parentUuid>, renders bound-override target bar with worktree + branch, and dismiss button cancels draft cleanly
    const externalWtRow = Array.from(sr.querySelectorAll('[data-node-type="worktree"]')).find((el) => {
      const br = String(el.getAttribute('data-worktree-branch') || '');
      return br && br !== 'main' && !br.includes('feat/native-env');
    });
    assert.ok(externalWtRow, 'External linked worktree row must render');
    const extBranch = externalWtRow.getAttribute('data-worktree-branch');
    externalWtRow.querySelector('button[data-action="new-worktree-session"]').click();

    await waitFor(() => doc.querySelector('#agy-sidebar-draft-target-root'));
    const barSr3 = doc.querySelector('#agy-sidebar-draft-target-root').shadowRoot;
    const bar3 = barSr3.querySelector('.agy-sb-draft-bar');
    assert.equal(bar3.getAttribute('data-bound-override'), 'true');
    assert.ok(barSr3.querySelector('[data-chip="worktree"]').textContent.includes(path.basename(linkedWt)));
    assert.ok(barSr3.querySelector('[data-chip="branch"]').textContent.includes(extBranch));

    // Dismiss via draft target bar close button -> clears draft and removes target bar
    barSr3.querySelector('button[data-action="dismiss-draft-target"]').click();
    await waitFor(() => sr.querySelector('[data-draft="true"]') === null);
    assert.equal(doc.querySelector('#agy-sidebar-draft-target-root'), null);
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});

test('multi-worktree project omits right-side new-session button, new-worktree uses unified modal, and worktree with active draft can collapse/expand', async () => {
  const tempRepos = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-req3-'));
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  const orgFilePath = path.join(tempRepos, 'session-org.json');
  process.env.AGY_DADDY_SESSION_ORG_PATH = orgFilePath;

  const { mainRepo, linkedWt } = initGitRepoWithWorktree(tempRepos);
  const flatRepo = path.join(tempRepos, 'flat-repo');
  fs.mkdirSync(flatRepo, { recursive: true });

  const mainUri = url.pathToFileURL(mainRepo).href;
  const linkedUri = url.pathToFileURL(linkedWt).href;
  const flatUri = url.pathToFileURL(realPath(flatRepo)).href;

  let harness = null;
  try {
    const { doc, aside } = seedSidebarDocument([]);
    harness = createMockHostHarness({
      document: doc,
      onRpc: (method) => {
        if (method === 'GetAllCascadeTrajectories') {
          return {
            trajectorySummaries: {
              'ses-main-1': {
                summary: 'Main Session',
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: '2026-12-30T10:00:00.000Z',
                workspaces: [{ workspaceFolderAbsoluteUri: mainUri }]
              },
              'ses-linked-1': {
                summary: 'Linked Session',
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: '2026-12-30T09:50:00.000Z',
                workspaces: [{ workspaceFolderAbsoluteUri: linkedUri }]
              },
              'ses-flat-1': {
                summary: 'Flat Session',
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: '2026-12-30T09:40:00.000Z',
                workspaces: [{ workspaceFolderAbsoluteUri: flatUri }]
              }
            }
          };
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

    await waitFor(() => sr.querySelectorAll('[data-node-type="worktree"]').length === 2
      && sr.querySelectorAll('.agy-sb-project-wrap').length === 2);

    // 1. Multi-worktree project right-side actions omit new-project-session (+), while flat project keeps it
    const multiWrap = sr.querySelector('.agy-sb-project-wrap[data-multi-worktree="true"]');
    const flatWrap = sr.querySelector('.agy-sb-project-wrap[data-multi-worktree="false"]');
    assert.ok(multiWrap && flatWrap, 'Both multi-worktree and flat project wrappers must render');
    assert.equal(
      multiWrap.querySelector('[data-node-type="project"] button[data-action="new-project-session"]'),
      null,
      'Multi-worktree project row must NOT show new-project-session button'
    );
    assert.ok(
      multiWrap.querySelector('[data-node-type="project"] button[data-action="quick-new-worktree"]'),
      'Multi-worktree project row must still show quick-new-worktree button'
    );
    assert.ok(
      flatWrap.querySelector('[data-node-type="project"] button[data-action="new-project-session"]'),
      'Flat project row without worktree subgroups must keep new-project-session button'
    );

    // 2. New-worktree opens unified centered modal in #agy-sidebar-modal-root (NOT inline .agy-sb-banner)
    multiWrap.querySelector('[data-node-type="project"] button[data-action="quick-new-worktree"]').click();
    const modalHost1 = await waitFor(() => doc.querySelector('#agy-sidebar-modal-root'));
    assert.equal(sr.querySelector('[data-dialog="new-worktree"]'), null, 'new-worktree must NOT render inline inside sidebar');
    const modalSr1 = modalHost1.shadowRoot;
    const wtDialog1 = modalSr1.querySelector('.agy-sb-modal-dialog[data-dialog="new-worktree"]');
    assert.ok(wtDialog1, 'new-worktree must render inside unified .agy-sb-modal-dialog');
    assert.ok(wtDialog1.querySelector('input[data-field="worktree-branch"]'), 'Branch input must exist in modal');
    const advBody1 = wtDialog1.querySelector('.agy-sb-modal-advanced-body');
    assert.equal(advBody1.hidden, true, 'Advanced options start collapsed');
    wtDialog1.querySelector('button[data-action="toggle-worktree-advanced"]').click();
    assert.equal(advBody1.hidden, false, 'Clicking advanced toggle expands advanced section');
    wtDialog1.querySelector('button[data-action="cancel-modal"]').click();
    await waitFor(() => doc.querySelector('#agy-sidebar-modal-root') === null);

    // Also verify project ... menu -> new-worktree opens the exact same unified modal
    multiWrap.querySelector('[data-node-type="project"] button[data-action="project-menu"]').click();
    const projMenu = await waitFor(() => getOpenMenu(doc));
    projMenu.querySelector('button[data-action="new-worktree"]').click();
    const modalHost2 = await waitFor(() => doc.querySelector('#agy-sidebar-modal-root'));
    assert.ok(modalHost2.shadowRoot.querySelector('.agy-sb-modal-dialog[data-dialog="new-worktree"]'));
    modalHost2.shadowRoot.querySelector('button[data-action="close-modal"]').click();
    await waitFor(() => doc.querySelector('#agy-sidebar-modal-root') === null);

    // 3. Worktree with an active draft can be collapsed by clicking its row, and expanded again
    const linkedWtRow = Array.from(sr.querySelectorAll('[data-node-type="worktree"]'))
      .find((r) => r.getAttribute('data-worktree-branch') !== 'main');
    assert.ok(linkedWtRow, 'Linked worktree row must exist');
    const linkedWtId = linkedWtRow.getAttribute('data-worktree-id');
    linkedWtRow.querySelector('button[data-action="new-worktree-session"]').click();
    await waitFor(() => sr.querySelector(`[data-worktree-id="${linkedWtId}"] [data-draft="true"]`));

    // Click the worktree row while draft is active -> must collapse immediately and hide draft/session list
    sr.querySelector(`[data-node-type="worktree"][data-worktree-id="${linkedWtId}"]`).click();
    await waitFor(() => {
      const r = sr.querySelector(`[data-node-type="worktree"][data-worktree-id="${linkedWtId}"]`);
      return r?.getAttribute('data-collapsed') === 'true';
    });
    assert.equal(
      sr.querySelector(`.agy-sb-worktree-wrap[data-worktree-id="${linkedWtId}"] [data-draft="true"]`),
      null,
      'Collapsed worktree must hide its draft row'
    );

    // Clicking the collapsed worktree row again -> re-expands and shows the draft row
    sr.querySelector(`[data-node-type="worktree"][data-worktree-id="${linkedWtId}"]`).click();
    await waitFor(() => {
      const r = sr.querySelector(`[data-node-type="worktree"][data-worktree-id="${linkedWtId}"]`);
      return r?.getAttribute('data-collapsed') === 'false'
        && sr.querySelector(`.agy-sb-worktree-wrap[data-worktree-id="${linkedWtId}"] [data-draft="true"]`) !== null;
    });

    // Collapse again, then start a new draft on the same worktree -> manual collapse override clears and worktree expands
    sr.querySelector(`[data-node-type="worktree"][data-worktree-id="${linkedWtId}"]`).click();
    await waitFor(() => sr.querySelector(`[data-node-type="worktree"][data-worktree-id="${linkedWtId}"]`)?.getAttribute('data-collapsed') === 'true');
    sr.querySelector(`[data-node-type="worktree"][data-worktree-id="${linkedWtId}"] button[data-action="new-worktree-session"]`).click();
    await waitFor(() => {
      const r = sr.querySelector(`[data-node-type="worktree"][data-worktree-id="${linkedWtId}"]`);
      return r?.getAttribute('data-collapsed') === 'false'
        && sr.querySelector(`.agy-sb-worktree-wrap[data-worktree-id="${linkedWtId}"] [data-draft="true"]`) !== null;
    });
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});

test('flyout more menu: positions right of sidebar, clamps bottom/narrow edges, cascades submenus right/left, and closes on Escape/outside/scroll', async () => {
  const { computeFlyoutMenuPosition, computeSubmenuFlyoutPosition, mount, dispose } = require(path.join(PLUGIN_DIR, 'src', 'renderer.js'));

  const posRight = computeFlyoutMenuPosition({
    triggerRect: { left: 230, top: 180, right: 252, bottom: 202, width: 22, height: 22 },
    rowRect: { left: 8, top: 176, right: 260, bottom: 206, width: 252, height: 30 },
    sidebarRect: { left: 0, top: 0, right: 272, bottom: 800, width: 272, height: 800 },
    menuWidth: 212,
    menuHeight: 260,
    viewportWidth: 1280,
    viewportHeight: 800
  });
  assert.equal(posRight.placement, 'right');
  assert.equal(posRight.left, 278, 'Primary flyout must align to sidebar right edge + 6px gap');
  assert.equal(posRight.top, 172);
  assert.ok(posRight.top >= 8 && posRight.top + 260 <= 800 - 8);

  const posBottom = computeFlyoutMenuPosition({
    triggerRect: { left: 230, top: 630, right: 252, bottom: 652, width: 22, height: 22 },
    rowRect: { left: 8, top: 626, right: 260, bottom: 656, width: 252, height: 30 },
    sidebarRect: { left: 0, top: 0, right: 272, bottom: 680, width: 272, height: 680 },
    menuWidth: 212,
    menuHeight: 320,
    viewportWidth: 1024,
    viewportHeight: 680
  });
  assert.equal(posBottom.placement, 'right');
  assert.ok(posBottom.top >= 8 && posBottom.top + 320 <= 680 - 8, 'Bottom row flyout must stay strictly inside viewport');

  const posInside = computeFlyoutMenuPosition({
    triggerRect: { left: 340, top: 120, right: 368, bottom: 148, width: 28, height: 28 },
    rowRect: { left: 8, top: 116, right: 376, bottom: 152, width: 368, height: 36 },
    sidebarRect: { left: 0, top: 0, right: 382, bottom: 844, width: 382, height: 844 },
    menuWidth: 212,
    menuHeight: 240,
    viewportWidth: 390,
    viewportHeight: 844
  });
  assert.equal(posInside.placement, 'inside');
  assert.ok(posInside.left >= 8 && posInside.left + 212 <= 390 - 8);

  const subRight = computeSubmenuFlyoutPosition({
    parentMenuRect: { left: 278, top: 172, right: 490, bottom: 432, width: 212, height: 260 },
    triggerRect: { left: 283, top: 260, right: 485, bottom: 290, width: 202, height: 30 },
    submenuWidth: 196,
    submenuHeight: 140,
    viewportWidth: 1280,
    viewportHeight: 800
  });
  assert.equal(subRight.placement, 'right');
  assert.equal(subRight.left, 494);
  assert.ok(subRight.top >= 8 && subRight.top + 140 <= 800 - 8);

  const subLeft = computeSubmenuFlyoutPosition({
    parentMenuRect: { left: 1050, top: 172, right: 1262, bottom: 432, width: 212, height: 260 },
    triggerRect: { left: 1055, top: 260, right: 1257, bottom: 290, width: 202, height: 30 },
    submenuWidth: 196,
    submenuHeight: 140,
    viewportWidth: 1280,
    viewportHeight: 800
  });
  assert.equal(subLeft.placement, 'left');
  assert.equal(subLeft.left, 850);

  const { doc, aside } = seedSidebarDocument([]);
  const prevGlobalDoc = globalThis.document;
  globalThis.document = doc;
  let movedPayload = null;
  const boot = {
    ok: true,
    version: 2,
    revision: 1,
    groups: [{ id: 'grp-design', name: 'Design', collapsed: false, pinned: false }],
    projects: [{ id: 'proj-fly', name: 'Flyout Project', rootPath: '/tmp/proj-fly', archived: false, pinned: false, groupId: null, worktrees: [] }],
    sessions: [],
    collapsedNodes: { projects: {}, worktrees: {} },
    pins: { sessions: [], projects: [], groups: [] },
    groupOrder: { pinned: [], normal: ['grp-design'] },
    projectOrder: {},
    sessionOrder: {},
    worktreeTombstones: {},
    archivedProjects: {},
    archivedProjectCount: 0
  };

  await mount({
    settings: { get: () => ({ viewMode: 'enhanced' }), onChange: () => () => {} },
    bridge: {
      post: (route, payload) => {
        if (route === '/bootstrap') return Promise.resolve(boot);
        if (route === '/org/group' && payload?.action === 'assign') {
          movedPayload = payload;
          return Promise.resolve({ ok: true });
        }
        return Promise.resolve({ ok: true });
      }
    },
    events: { on: () => () => {}, emit: () => {} },
    state: { set: () => {}, get: () => null, subscribe: () => () => {} },
    anchors: {
      query: (name) => (name === 'sidebar.root' ? aside : null),
      observe: () => () => {}
    },
    services: { provide: () => () => {} }
  });

  try {
    const hostEl = await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'));
    hostEl.getBoundingClientRect = () => ({ left: 0, top: 0, right: 272, bottom: 800, width: 272, height: 800 });
    const sr = hostEl.shadowRoot;
    const projRow = await waitFor(() => sr.querySelector('[data-node-type="project"][data-project-id="proj-fly"]'));
    projRow.getBoundingClientRect = () => ({ left: 8, top: 140, right: 264, bottom: 170, width: 256, height: 30 });
    const projMenuBtn = projRow.querySelector('button[data-action="project-menu"]');
    projMenuBtn.getBoundingClientRect = () => ({ left: 236, top: 144, right: 258, bottom: 166, width: 22, height: 22 });

    projMenuBtn.click();
    const portalSr = getMenuRoot(doc);
    assert.ok(portalSr);
    const menuEl = getOpenMenu(doc);
    assert.ok(menuEl);
    assert.equal(sr.querySelector('.agy-sb-menu'), null);
    assert.equal(menuEl.getAttribute('data-placement'), 'right');
    assert.equal(menuEl.style.left, '278px');
    assert.equal(projRow.getAttribute('data-menu-open'), 'true');
    assert.equal(projMenuBtn.getAttribute('aria-expanded'), 'true');

    const moveTrigger = menuEl.querySelector('button[data-action="project-move-group-submenu"]');
    assert.ok(moveTrigger);
    moveTrigger.click();
    const subEl = portalSr.querySelector('.agy-sb-submenu[data-submenu-open="true"]');
    assert.ok(subEl);
    assert.equal(subEl.getAttribute('data-placement'), 'right');

    doc.dispatchEvent({ type: 'keydown', key: 'Escape', preventDefault() {}, stopPropagation() {} });
    assert.equal(portalSr.querySelector('.agy-sb-submenu[data-submenu-open="true"]'), null);
    assert.ok(getOpenMenu(doc));

    doc.dispatchEvent({ type: 'keydown', key: 'Escape', preventDefault() {}, stopPropagation() {} });
    assert.equal(getOpenMenu(doc), null);
    assert.equal(projRow.getAttribute('data-menu-open'), 'false');
    assert.equal(projMenuBtn.getAttribute('aria-expanded'), 'false');

    projMenuBtn.click();
    assert.ok(getOpenMenu(doc));
    sr.querySelector('.agy-sb-body').dispatchEvent({ type: 'scroll' });
    assert.equal(getOpenMenu(doc), null);

    projMenuBtn.click();
    getOpenMenu(doc).querySelector('button[data-action="project-move-group-submenu"]').click();
    const moveBtn = getMenuRoot(doc).querySelector('.agy-sb-submenu[data-submenu-open="true"] button[data-action="move-project-to-group"]');
    assert.ok(moveBtn);
    moveBtn.click();
    assert.equal(getOpenMenu(doc), null);
    await waitFor(() => movedPayload?.groupId === 'grp-design');
    assert.equal(movedPayload.projectId, 'proj-fly');
  } finally {
    dispose();
    assert.equal(doc.getElementById('agy-sidebar-menu-root'), null);
    globalThis.document = prevGlobalDoc;
  }
});

test('submenu safe triangle: keeps consistent geometry across slide start, slide progression, exterior pointer movement without closing, and handoff to next submenu', async () => {
  const {
    SUBMENU_SAFE_TRIANGLE_SPEC,
    computeSubmenuSafeTriangle,
    isPointInSafeTriangle,
    mount,
    dispose
  } = require(path.join(PLUGIN_DIR, 'src', 'renderer.js'));

  const rightTri = computeSubmenuSafeTriangle({
    anchorPoint: { x: 380, y: 240 },
    submenuRect: { left: 494, top: 220, right: 690, bottom: 340, width: 196, height: 120 },
    placement: 'right'
  });
  assert.equal(rightTri.apexBackoffPx, SUBMENU_SAFE_TRIANGLE_SPEC.apexBackoffPx);
  assert.equal(rightTri.verticalPadPx, SUBMENU_SAFE_TRIANGLE_SPEC.verticalPadPx);
  assert.equal(rightTri.apex.x, 380 - SUBMENU_SAFE_TRIANGLE_SPEC.apexBackoffPx);
  assert.equal(rightTri.edgeX, 494);
  assert.equal(rightTri.topVertex.y, 220 - SUBMENU_SAFE_TRIANGLE_SPEC.verticalPadPx);
  assert.equal(rightTri.bottomVertex.y, 340 + SUBMENU_SAFE_TRIANGLE_SPEC.verticalPadPx);
  assert.equal(isPointInSafeTriangle({ x: 440, y: 275 }, rightTri), true);
  assert.equal(isPointInSafeTriangle({ x: 340, y: 310 }, rightTri), false);

  const leftTri = computeSubmenuSafeTriangle({
    anchorPoint: { x: 960, y: 240 },
    submenuRect: { left: 654, top: 220, right: 850, bottom: 340, width: 196, height: 120 },
    placement: 'left'
  });
  assert.equal(leftTri.verticalSpan, rightTri.verticalSpan);
  assert.equal(isPointInSafeTriangle({ x: 900, y: 280 }, leftTri), true);
  assert.equal(isPointInSafeTriangle({ x: 1000, y: 310 }, leftTri), false);

  const { doc, aside } = seedSidebarDocument([
    { cascadeId: 'ses-tri-1', title: 'Triangle Slide Session' }
  ]);
  const prevGlobalDoc = globalThis.document;
  globalThis.document = doc;
  const boot = {
    ok: true,
    version: 2,
    revision: 1,
    groups: [],
    projects: [{ id: 'proj-tri', name: 'Tri Repo', rootPath: '/tmp/proj-tri', archived: false, pinned: false, groupId: null, worktrees: [] }],
    sessions: [{
      cascadeId: 'ses-tri-1',
      title: 'Triangle Slide Session',
      projectId: 'proj-tri',
      workspaceUri: 'file:///tmp/proj-tri',
      stepCount: 3,
      archived: false,
      pinned: false,
      unread: false
    }],
    collapsedNodes: { projects: {}, worktrees: {} },
    pins: { sessions: [], projects: [], groups: [] },
    groupOrder: { pinned: [], normal: [] },
    projectOrder: {},
    sessionOrder: {},
    worktreeTombstones: {},
    archivedProjects: {},
    archivedProjectCount: 0,
    pcWebUrl: 'http://127.0.0.1:4199'
  };

  await mount({
    settings: { get: () => ({ viewMode: 'enhanced' }), onChange: () => () => {} },
    bridge: { post: (route) => Promise.resolve(route === '/bootstrap' ? boot : { ok: true }) },
    events: { on: () => () => {}, emit: () => {} },
    state: { set: () => {}, get: () => null, subscribe: () => () => {} },
    anchors: { query: (name) => (name === 'sidebar.root' ? aside : null), observe: () => () => {} },
    services: { provide: () => () => {} }
  });

  try {
    const hostEl = await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'));
    hostEl.getBoundingClientRect = () => ({ left: 0, top: 0, right: 272, bottom: 800, width: 272, height: 800 });
    const sr = hostEl.shadowRoot;
    const sesRow = await waitFor(() => sr.querySelector('[data-node-type="session"][data-session-id="ses-tri-1"]'));
    sesRow.getBoundingClientRect = () => ({ left: 8, top: 140, right: 264, bottom: 170, width: 256, height: 30 });
    const sesMenuBtn = sesRow.querySelector('button[data-action="session-menu"]');
    sesMenuBtn.getBoundingClientRect = () => ({ left: 236, top: 144, right: 258, bottom: 166, width: 22, height: 22 });

    sesMenuBtn.click();
    const portalSr = getMenuRoot(doc);
    const menuEl = getOpenMenu(doc);
    menuEl.offsetWidth = 212;
    menuEl.offsetHeight = 320;
    menuEl.getBoundingClientRect = () => ({ left: 278, top: 136, right: 490, bottom: 456, width: 212, height: 320 });

    const copyBtn = menuEl.querySelector('button[data-action="session-copy-submenu"]');
    const splitBtn = menuEl.querySelector('button[data-action="session-split-submenu"]');
    const forkBtn = menuEl.querySelector('button[data-action="session-fork-submenu"]');
    copyBtn.getBoundingClientRect = () => ({ left: 283, top: 240, right: 485, bottom: 270, width: 202, height: 30 });
    splitBtn.getBoundingClientRect = () => ({ left: 283, top: 272, right: 485, bottom: 302, width: 202, height: 30 });
    forkBtn.getBoundingClientRect = () => ({ left: 283, top: 304, right: 485, bottom: 334, width: 202, height: 30 });

    const copySubKey = copyBtn.getAttribute('data-submenu-trigger');
    const splitSubKey = splitBtn.getAttribute('data-submenu-trigger');
    const copySubEl = portalSr.querySelector(`.agy-sb-submenu[data-submenu-for="${copySubKey}"]`);
    const splitSubEl = portalSr.querySelector(`.agy-sb-submenu[data-submenu-for="${splitSubKey}"]`);
    copySubEl.offsetWidth = 196;
    copySubEl.offsetHeight = 110;
    splitSubEl.offsetWidth = 196;
    splitSubEl.offsetHeight = 110;

    const readTriAttrs = () => ({
      key: menuEl.getAttribute('data-safe-triangle-key'),
      locked: menuEl.getAttribute('data-safe-triangle-locked'),
      placement: menuEl.getAttribute('data-safe-triangle-placement'),
      apex: menuEl.getAttribute('data-safe-triangle-apex'),
      edgeX: Number(menuEl.getAttribute('data-safe-triangle-edge-x')),
      topY: Number(menuEl.getAttribute('data-safe-triangle-top-y')),
      bottomY: Number(menuEl.getAttribute('data-safe-triangle-bottom-y')),
      padY: Number(menuEl.getAttribute('data-safe-triangle-pad-y')),
      backoff: Number(menuEl.getAttribute('data-safe-triangle-backoff'))
    });

    copyBtn.click();
    doc.dispatchEvent({ type: 'pointermove', clientX: 390, clientY: 255 });
    const startTri = readTriAttrs();
    assert.equal(startTri.key, copySubKey);
    assert.equal(startTri.locked, 'false');
    assert.equal(startTri.edgeX, 494);

    copyBtn.dispatchEvent({ type: 'mouseleave' });
    doc.dispatchEvent({ type: 'pointermove', clientX: 430, clientY: 284 });
    splitBtn.dispatchEvent({ type: 'mouseenter', clientX: 430, clientY: 284 });
    const midTriInside = readTriAttrs();
    assert.equal(copySubEl.getAttribute('data-submenu-open'), 'true');
    assert.equal(splitSubEl.getAttribute('data-submenu-open'), 'false');
    assert.equal(midTriInside.locked, 'true');
    assert.equal(midTriInside.apex, startTri.apex);
    assert.equal(midTriInside.topY, startTri.topY);
    assert.equal(midTriInside.bottomY, startTri.bottomY);

    doc.dispatchEvent({ type: 'pointermove', clientX: 492, clientY: 292 });
    doc.dispatchEvent({ type: 'pointermove', clientX: 740, clientY: 500 });
    await new Promise((r) => setTimeout(r, 240));
    assert.ok(getOpenMenu(doc));
    assert.equal(copySubEl.getAttribute('data-submenu-open'), 'true');
    assert.deepEqual(readTriAttrs(), midTriInside);

    doc.dispatchEvent({ type: 'pointermove', clientX: 540, clientY: 270 });
    copySubEl.dispatchEvent({ type: 'mouseenter', clientX: 540, clientY: 270 });
    doc.dispatchEvent({ type: 'pointermove', clientX: 720, clientY: 420 });
    await new Promise((r) => setTimeout(r, 200));
    assert.ok(getOpenMenu(doc));
    assert.equal(copySubEl.getAttribute('data-submenu-open'), 'true');

    doc.dispatchEvent({ type: 'pointermove', clientX: 395, clientY: 286 });
    splitBtn.dispatchEvent({ type: 'mouseenter', clientX: 395, clientY: 286 });
    assert.equal(splitSubEl.getAttribute('data-submenu-open'), 'true');
    const splitStartTri = readTriAttrs();
    assert.equal(splitStartTri.key, splitSubKey);
    assert.equal(splitStartTri.edgeX, startTri.edgeX);
    assert.equal(splitStartTri.padY, startTri.padY);
    assert.equal(splitStartTri.backoff, startTri.backoff);

    splitBtn.dispatchEvent({ type: 'mouseleave' });
    doc.dispatchEvent({ type: 'pointermove', clientX: 440, clientY: 316 });
    forkBtn.dispatchEvent({ type: 'mouseenter', clientX: 440, clientY: 316 });
    const splitMidTri = readTriAttrs();
    assert.equal(splitSubEl.getAttribute('data-submenu-open'), 'true');
    assert.equal(splitMidTri.locked, 'true');
    assert.equal(splitMidTri.apex, splitStartTri.apex);

    doc.dispatchEvent({ type: 'pointermove', clientX: 820, clientY: 120 });
    await new Promise((r) => setTimeout(r, 240));
    assert.ok(getOpenMenu(doc));
    assert.equal(splitSubEl.getAttribute('data-submenu-open'), 'true');
    assert.deepEqual(readTriAttrs(), splitMidTri);
  } finally {
    dispose();
    globalThis.document = prevGlobalDoc;
  }
});

test('Native /swarm workers in dedicated worktrees: renders with Worker badge, opens worker chat directly, jumps to parent, and respects Customize toggle', async () => {
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  const tempRepos = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-swarm-wt-'));
  let harness = null;

  try {
    const repoMain = path.join(tempRepos, 'swarm-repo');
    const wtWorker = path.join(tempRepos, 'swarm-repo-worker');
    fs.mkdirSync(repoMain, { recursive: true });
    execFileSync('git', ['init', '-b', 'main'], { cwd: repoMain, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoMain, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repoMain, stdio: 'ignore' });
    fs.writeFileSync(path.join(repoMain, 'README.md'), 'swarm\n', 'utf8');
    execFileSync('git', ['add', '.'], { cwd: repoMain, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repoMain, stdio: 'ignore' });
    execFileSync('git', ['worktree', 'add', '-b', 'feat/worker-a', wtWorker], { cwd: repoMain, stdio: 'ignore' });

    const realMain = realPath(repoMain);
    const realWorker = realPath(wtWorker);
    const mainUri = url.pathToFileURL(realMain).href;
    const workerUri = url.pathToFileURL(realWorker).href;

    const navigatedPaths = [];
    const { doc, aside } = seedSidebarDocument([]);
    harness = createMockHostHarness({
      document: doc,
      hostDom: {
        navigatePath: async (p) => {
          navigatedPaths.push(p);
          return { ok: true };
        }
      },
      onRpc: (method) => {
        // Real Antigravity ListConversations omits swarm workers; only GetAllCascadeTrajectories returns them
        if (method === 'product.v1.ConversationService/ListConversations') {
          return {
            conversations: [
              {
                id: 'parent-chat-1',
                metadata: { createTime: '2026-12-30T09:00:00.000Z' },
                annotations: { title: 'Main Coordinator Chat', pinned: false, archived: false },
                state: { summary: 'Main Coordinator Chat', runState: 'RUN_STATE_IDLE', updateTime: '2026-12-30T10:00:00.000Z' }
              }
            ]
          };
        }
        if (method === 'GetAllCascadeTrajectories') {
          return {
            trajectorySummaries: {
              'parent-chat-1': {
                summary: 'Main Coordinator Chat',
                status: 'CASCADE_RUN_STATUS_IDLE',
                stepCount: 8,
                lastModifiedTime: '2026-12-30T10:00:00.000Z',
                workspaces: [{ workspaceFolderAbsoluteUri: mainUri }]
              },
              'worker-linked-1': {
                summary: 'Build Sidebar Worker Visibility',
                status: 'CASCADE_RUN_STATUS_RUNNING',
                stepCount: 15,
                lastModifiedTime: '2026-12-30T10:05:00.000Z',
                parentConversationId: 'parent-chat-1',
                agentName: 'backend-web-eng',
                source: '',
                workspaces: [
                  { workspaceFolderAbsoluteUri: mainUri },
                  { workspaceFolderAbsoluteUri: workerUri }
                ]
              },
              'worker-main-hidden': {
                summary: 'Main Worktree Monitor',
                status: 'CASCADE_RUN_STATUS_RUNNING',
                stepCount: 4,
                lastModifiedTime: '2026-12-30T10:04:00.000Z',
                parentConversationId: 'parent-chat-1',
                agentName: 'monitor',
                source: '',
                workspaces: [{ workspaceFolderAbsoluteUri: mainUri }]
              },
              'subagent-browser-hidden': {
                summary: 'Browser Check',
                status: 'CASCADE_RUN_STATUS_IDLE',
                stepCount: 3,
                lastModifiedTime: '2026-12-30T10:03:00.000Z',
                parentConversationId: 'parent-chat-1',
                agentName: 'browser',
                source: '',
                workspaces: [{ workspaceFolderAbsoluteUri: workerUri }]
              },
              'worker-killed-hidden': {
                summary: 'Killed Historical Worker',
                status: 'CASCADE_RUN_STATUS_IDLE',
                stepCount: 6,
                killed: true,
                lastModifiedTime: '2026-12-30T10:01:00.000Z',
                parentConversationId: 'parent-chat-1',
                agentName: 'old-worker',
                source: '',
                workspaces: [{ workspaceFolderAbsoluteUri: workerUri }]
              }
            }
          };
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

    // 1. Linked worktree swarm worker renders under linked worktree with Worker badge; main/browser/killed workers stay hidden
    const workerRow = await waitFor(() => sr.querySelector('[data-node-type="session"][data-session-id="worker-linked-1"]'));
    assert.equal(workerRow.getAttribute('data-swarm-worker'), 'true');
    assert.equal(workerRow.getAttribute('data-swarm-agent'), 'backend-web-eng');
    assert.equal(workerRow.getAttribute('data-running'), 'true');
    assert.ok(workerRow.querySelector('[data-badge="swarm-worker"]'), 'Worker badge must render');

    const linkedWtRow = Array.from(sr.querySelectorAll('[data-node-type="worktree"]'))
      .find((r) => r.getAttribute('data-worktree-branch') === 'feat/worker-a');
    const linkedWtWrap = linkedWtRow?.parentElement;
    assert.ok(linkedWtWrap, 'Dedicated linked worktree subgroup must render');
    assert.ok(linkedWtWrap.querySelector('[data-session-id="worker-linked-1"]'), 'Worker must appear under dedicated linked worktree, not main');

    assert.equal(sr.querySelector('[data-session-id="worker-main-hidden"]'), null, 'Main-worktree worker must stay hidden');
    assert.equal(sr.querySelector('[data-session-id="subagent-browser-hidden"]'), null, 'Built-in browser subagent must stay hidden');
    assert.equal(sr.querySelector('[data-session-id="worker-killed-hidden"]'), null, 'Killed idle worker must stay hidden');

    // 2. Clicking worker row directly opens worker's own conversation (/c/worker-linked-1)
    workerRow.click();
    await waitFor(() => navigatedPaths.includes('/c/worker-linked-1'));
    assert.equal(sr.querySelector('[data-banner="guidance"]'), null, 'Clicking same-repo worker must navigate directly without cross-workspace guidance');

    // 3. Worker more menu exposes jump-swarm-parent and clicking it opens parent conversation
    sr.querySelector('[data-node-type="session"][data-session-id="worker-linked-1"] button[data-action="session-menu"]').click();
    const jumpParentBtn = await waitFor(() => getOpenMenu(doc)?.querySelector('button[data-action="jump-swarm-parent"]'));
    assert.ok(jumpParentBtn, 'Worker session menu must include jump-swarm-parent action');
    jumpParentBtn.click();
    await waitFor(() => navigatedPaths.includes('/c/parent-chat-1'));

    // 4. Customize Sidebar toggle hides/restores worktree swarm workers cleanly
    sr.querySelector('button[data-action="customize-sidebar"]').click();
    const toggleCb = await waitFor(() => sr.querySelector('input[data-customize-worktree-swarm-workers="true"]'));
    assert.equal(toggleCb.checked, true, 'showWorktreeSwarmWorkers defaults to checked');

    toggleCb.checked = false;
    toggleCb.dispatchEvent({ type: 'change' });
    await waitFor(() => sr.querySelector('[data-session-id="worker-linked-1"]') === null);
    assert.ok(sr.querySelector('[data-session-id="parent-chat-1"]'), 'Main coordinator session remains visible when worker toggle is off');

    toggleCb.checked = true;
    toggleCb.dispatchEvent({ type: 'change' });
    await waitFor(() => sr.querySelector('[data-session-id="worker-linked-1"]') !== null);
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});

test('Worktree Plan A naming (detached dir fallback), More menu Rename/Reset, and optional LLM auto-naming toggle', async () => {
  const {
    selectFastAutoNameModels,
    cleanAutoWorktreeName,
    buildWorktreeAutoNamePrompt
  } = require(path.join(PLUGIN_DIR, 'src', 'node.js'));

  // 1. Unit checks for LLM auto-naming helpers
  assert.deepEqual(
    selectFastAutoNameModels({
      entries: [
        { model: 'claude-4-sonnet', label: 'Claude 4 Sonnet' },
        { model: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' },
        { model: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite' }
      ]
    }).slice(0, 2),
    ['gemini-3.5-flash-lite', 'gemini-3.8-flash']
  );
  assert.equal(cleanAutoWorktreeName('<think>analyzing</think>\n工作树名称：「修复登录回环」。'), '修复登录回环');
  assert.equal(cleanAutoWorktreeName('Name: "Sidebar Rename"\nExtra explanation'), 'Sidebar Rename');
  assert.equal(cleanAutoWorktreeName('抱歉'), '');
  const samplePrompt = buildWorktreeAutoNamePrompt({
    wt: { branch: 'feat/auth', path: '/tmp/wt-auth' },
    wtSessions: [{ title: '排查 OAuth 回调超时' }],
    locale: 'zh-CN'
  });
  assert.match(samplePrompt, /排查 OAuth 回调超时/);

  // 2. Integration test with real Git repo: main + named linked worktree + detached HEAD worktree
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  const tempRepos = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-wt-naming-'));
  let harness = null;

  try {
    const repoMain = path.join(tempRepos, 'naming-repo');
    const wtBranch = path.join(tempRepos, 'wt-branch-task');
    const wtDetached = path.join(tempRepos, 'tf2-review-pr50');
    fs.mkdirSync(repoMain, { recursive: true });
    execFileSync('git', ['init', '-b', 'main'], { cwd: repoMain, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoMain, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repoMain, stdio: 'ignore' });
    fs.writeFileSync(path.join(repoMain, 'README.md'), 'naming\n', 'utf8');
    execFileSync('git', ['add', '.'], { cwd: repoMain, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repoMain, stdio: 'ignore' });
    execFileSync('git', ['worktree', 'add', '-b', 'feat/oauth-fix', wtBranch], { cwd: repoMain, stdio: 'ignore' });
    execFileSync('git', ['worktree', 'add', '--detach', wtDetached, 'HEAD'], { cwd: repoMain, stdio: 'ignore' });

    const mainUri = url.pathToFileURL(realPath(repoMain)).href;
    const branchUri = url.pathToFileURL(realPath(wtBranch)).href;
    const detachedUri = url.pathToFileURL(realPath(wtDetached)).href;

    const llmCalls = [];
    const { doc, aside } = seedSidebarDocument([]);
    harness = createMockHostHarness({
      document: doc,
      onRpc: (method, params) => {
        if (method === 'GetAvailableModels') {
          return {
            models: {
              'gemini-3.5-flash-lite': { model: 'gemini-3.5-flash-lite', displayName: 'Gemini 3.5 Flash Lite' },
              'gemini-3.8-flash': { model: 'gemini-3.8-flash', displayName: 'Gemini 3.8 Flash' }
            }
          };
        }
        if (method === 'GetModelResponse') {
          llmCalls.push(params);
          if (String(params?.prompt || '').includes('修复登录回环')) {
            return { response: '「登录回环修复」' };
          }
          return { response: 'PR50 代码评审' };
        }
        if (method === 'GetAllCascadeTrajectories') {
          return {
            trajectorySummaries: {
              'ses-main-1': {
                summary: '主仓库常规讨论',
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: '2026-12-30T10:00:00.000Z',
                workspaces: [{ workspaceFolderAbsoluteUri: mainUri }]
              },
              'ses-branch-1': {
                summary: '排查并修复登录回环与回调超时',
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: '2026-12-30T10:05:00.000Z',
                workspaces: [{ workspaceFolderAbsoluteUri: branchUri }]
              },
              'ses-detached-1': {
                summary: '复核 PR #50 的截图保存交互',
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: '2026-12-30T10:04:00.000Z',
                workspaces: [{ workspaceFolderAbsoluteUri: detachedUri }]
              }
            }
          };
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

    // Wait for all 3 worktrees to render
    await waitFor(() => sr.querySelectorAll('[data-node-type="worktree"]').length === 3);

    // A. Plan A default display: named branch shows branch; detached HEAD shows folder name on line 1 & detached info on line 2
    const findWtRow = (pred) => Array.from(sr.querySelectorAll('[data-node-type="worktree"]')).find(pred);
    const branchWtRow = findWtRow((r) => r.getAttribute('data-worktree-branch') === 'feat/oauth-fix');
    const detachedWtRow = findWtRow((r) => String(r.getAttribute('data-worktree-branch') || '').includes('HEAD'));
    assert.ok(branchWtRow && detachedWtRow, 'Both named and detached worktrees must render');

    assert.equal(branchWtRow.querySelector('.agy-sb-wt-branch')?.textContent, 'feat/oauth-fix');
    assert.equal(
      detachedWtRow.querySelector('.agy-sb-wt-branch')?.textContent,
      'tf2-review-pr50',
      'Detached HEAD worktree must display folder name on primary line per Plan A'
    );
    assert.match(
      detachedWtRow.querySelector('.agy-sb-wt-subpath')?.textContent || '',
      /HEAD/,
      'Detached HEAD worktree must show detached HEAD info on secondary line'
    );
    // Default autoNameWorktrees is false -> 0 LLM calls
    assert.equal(llmCalls.length, 0, 'LLM must NOT be called when autoNameWorktrees is disabled');

    // B. More menu -> Rename sets manual alias while retaining branch/path context on secondary line
    const detachedWtId = detachedWtRow.getAttribute('data-worktree-id');
    detachedWtRow.querySelector('button[data-action="worktree-menu"]').click();
    const renameBtn = await waitFor(() => getOpenMenu(doc)?.querySelector('button[data-action="rename-worktree"]'));
    renameBtn.click();

    const renameInput = await waitFor(() => sr.querySelector('input[data-field="worktree-rename-input"]'));
    renameInput.value = '我的 PR 评审';
    renameInput.dispatchEvent({ type: 'input', target: renameInput });
    sr.querySelector('button[data-action="confirm-rename-worktree"]').click();

    await waitFor(() => {
      const r = sr.querySelector(`[data-node-type="worktree"][data-worktree-id="${detachedWtId}"]`);
      return r?.querySelector('.agy-sb-wt-branch')?.textContent === '我的 PR 评审';
    });
    const renamedRow = sr.querySelector(`[data-node-type="worktree"][data-worktree-id="${detachedWtId}"]`);
    assert.equal(renamedRow.getAttribute('data-worktree-custom-name'), '我的 PR 评审');
    assert.equal(renamedRow.getAttribute('data-worktree-name-source'), 'manual');
    assert.match(renamedRow.querySelector('.agy-sb-wt-subpath')?.textContent || '', /HEAD/);

    // C. Enable AI auto-naming toggle in Customize Sidebar:
    //    - Auto-names unnamed feat/oauth-fix worktree via fast model
    //    - Does NOT overwrite manually renamed detached worktree
    //    - Does NOT auto-name main worktree
    sr.querySelector('button[data-action="customize-sidebar"]').click();
    const autoNameCb = await waitFor(() => sr.querySelector('input[data-customize-auto-name-worktrees="true"]'));
    assert.equal(autoNameCb.checked, false, 'autoNameWorktrees defaults to false');
    autoNameCb.checked = true;
    autoNameCb.dispatchEvent({ type: 'change' });

    const branchWtId = branchWtRow.getAttribute('data-worktree-id');
    await waitFor(() => {
      const r = sr.querySelector(`[data-node-type="worktree"][data-worktree-id="${branchWtId}"]`);
      return r?.querySelector('.agy-sb-wt-branch')?.textContent === '登录回环修复';
    });
    const autoRow = sr.querySelector(`[data-node-type="worktree"][data-worktree-id="${branchWtId}"]`);
    assert.equal(autoRow.getAttribute('data-worktree-name-source'), 'auto');
    assert.match(autoRow.querySelector('.agy-sb-wt-subpath')?.textContent || '', /feat\/oauth-fix/);
    const oauthCall = llmCalls.find((c) => String(c?.prompt || '').includes('修复登录回环'));
    assert.ok(oauthCall, 'LLM must be called for the unnamed linked worktree');
    assert.equal(oauthCall.model, 'gemini-3.5-flash-lite', 'Auto-naming should pick the fastest lightweight model');
    assert.equal(
      llmCalls.some((c) => String(c?.prompt || '').includes('主仓库常规讨论')),
      false,
      'LLM must NEVER auto-name the main worktree'
    );
    assert.equal(
      llmCalls.some((c) => String(c?.prompt || '').includes('复核 PR #50')),
      false,
      'LLM must NEVER overwrite a manually renamed worktree'
    );

    // Manual alias remains untouched
    const manualRowAfterAi = sr.querySelector(`[data-node-type="worktree"][data-worktree-id="${detachedWtId}"]`);
    assert.equal(manualRowAfterAi.querySelector('.agy-sb-wt-branch')?.textContent, '我的 PR 评审');

    // D. Reopen Rename dialog on manually renamed worktree and click Reset Default -> restores Plan A folder name
    manualRowAfterAi.querySelector('button[data-action="worktree-menu"]').click();
    (await waitFor(() => getOpenMenu(doc)?.querySelector('button[data-action="rename-worktree"]'))).click();
    const resetBtn = await waitFor(() => sr.querySelector('button[data-action="reset-worktree-name"]'));
    resetBtn.click();
    await waitFor(() => {
      const r = sr.querySelector(`[data-node-type="worktree"][data-worktree-id="${detachedWtId}"]`);
      return r?.querySelector('.agy-sb-wt-branch')?.textContent === 'tf2-review-pr50'
        && !r.getAttribute('data-worktree-custom-name');
    });
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});

test('Async worktree creation passes asyncCheckout=true to host.git and renders non-blocking preparing badge in sidebar', async () => {
  const { mount, dispose } = require(path.join(PLUGIN_DIR, 'src', 'renderer.js'));
  const { doc, aside } = seedSidebarDocument([]);
  const prevGlobalDoc = globalThis.document;
  globalThis.document = doc;

  const baseBoot = {
    ok: true,
    version: 2,
    revision: 1,
    groups: [],
    projects: [
      {
        id: 'proj-prep',
        name: 'LargeRepo',
        rootPath: '/tmp/large-repo',
        repoRootPath: '/tmp/large-repo',
        isMultiWorktree: true,
        archived: false,
        pinned: false,
        worktrees: [
          {
            worktreeId: 'wt-main',
            path: '/tmp/large-repo',
            branch: 'main',
            displayLabel: 'main',
            displaySubpath: 'Main',
            isMain: true,
            exists: true,
            status: 'ready'
          },
          {
            worktreeId: 'wt-prep',
            path: '/tmp/large-repo-project-workflow',
            branch: 'project-workflow',
            displayLabel: 'project-workflow',
            displaySubpath: '../large-repo-project-workflow',
            isMain: false,
            exists: true,
            status: 'ready'
          }
        ]
      }
    ],
    sessions: [],
    worktreeSessions: [
      {
        id: 'wt-prep',
        worktreePath: '/tmp/large-repo-project-workflow',
        branch: 'project-workflow',
        status: 'idle',
        preparing: true,
        preparePercent: 35
      }
    ],
    collapsedNodes: { projects: {}, worktrees: {} },
    pins: { sessions: [], projects: [], groups: [] },
    groupOrder: { pinned: [], normal: [] },
    projectOrder: {},
    sessionOrder: {},
    worktreeTombstones: {},
    archivedProjects: {},
    archivedProjectCount: 0,
    archivedWorktrees: {},
    archivedWorktreeCount: 0
  };

  try {
    await mount({
      settings: { get: () => ({ viewMode: 'enhanced' }), onChange: () => () => {} },
      bridge: {
        post: (route) => (route === '/bootstrap' ? Promise.resolve(JSON.parse(JSON.stringify(baseBoot))) : Promise.resolve({ ok: true }))
      },
      events: { on: () => () => {}, emit: () => {} },
      state: { set: () => {}, get: () => null, subscribe: () => () => {} },
      anchors: { query: (n) => (n === 'sidebar.root' ? aside : null), observe: () => () => {} },
      services: { provide: () => () => {} }
    });

    const sr = (await waitFor(() => aside.querySelector('#agy-sidebar-enhanced-root'))).shadowRoot;
    const prepBadge = await waitFor(() => sr.querySelector('[data-worktree-id="wt-prep"] [data-badge="preparing-worktree"]'));
    assert.ok(prepBadge, 'Preparing worktree must display preparing badge');
    assert.match(prepBadge.textContent || '', /35%/, 'Preparing badge must include checkout progress percent');

    // Open worktree more menu -> remove-worktree must be disabled while preparing
    sr.querySelector('[data-node-type="worktree"][data-worktree-id="wt-prep"] button[data-action="worktree-menu"]').click();
    const rmBtn = await waitFor(() => getOpenMenu(doc)?.querySelector('button[data-action="remove-worktree"]'));
    assert.equal(rmBtn.disabled, true, 'Remove worktree must be disabled while background checkout is running');
  } finally {
    dispose();
    globalThis.document = prevGlobalDoc;
  }
});

test('Auto-discovers all real existing worktrees on skipWorktrees poll when created/deleted externally with zero sessions', async () => {
  const prevOrgPath = process.env.AGY_DADDY_SESSION_ORG_PATH;
  const tempRepos = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sb-autodisc-'));
  let harness = null;

  try {
    const repoMain = path.join(tempRepos, 'auto-repo');
    const wtExt = path.join(tempRepos, 'auto-repo-ext');
    fs.mkdirSync(repoMain, { recursive: true });
    execFileSync('git', ['init', '-b', 'main'], { cwd: repoMain, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoMain, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repoMain, stdio: 'ignore' });
    fs.writeFileSync(path.join(repoMain, 'README.md'), 'auto\n', 'utf8');
    execFileSync('git', ['add', '.'], { cwd: repoMain, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repoMain, stdio: 'ignore' });
    const mainUri = url.pathToFileURL(realPath(repoMain)).href;

    const { doc, aside } = seedSidebarDocument([]);
    harness = createMockHostHarness({
      document: doc,
      onRpc: (method) => {
        if (method === 'GetAllCascadeTrajectories') {
          return {
            trajectorySummaries: {
              'ses-auto-main': {
                summary: 'Main Repo Session',
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: '2026-12-30T10:00:00.000Z',
                workspaces: [{ workspaceFolderAbsoluteUri: mainUri }]
              }
            }
          };
        }
        return { ok: true };
      }
    });

    process.env.AGY_DADDY_SESSION_ORG_PATH = path.join(harness.tempRoot, 'session-org.json');
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR);

    const token = harness.bridge.getPluginToken('agy-daddy.sidebar');
    const callBoot = async (body) => {
      const resp = await fetch(`http://127.0.0.1:${port}/plugins/agy-daddy.sidebar/bootstrap`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-AGY-Plugin-Token': token },
        body: JSON.stringify(body)
      });
      return resp.json();
    };

    const boot0 = await callBoot({});
    const proj0 = boot0.projects.find((p) => p.name === 'auto-repo');
    assert.ok(proj0);
    assert.equal(proj0.isMultiWorktree, false, 'Single-worktree repo starts flat');

    // Externally create a new worktree with ZERO sessions in it, then run fast skipWorktrees poll
    execFileSync('git', ['worktree', 'add', '-b', 'feat/external-zero-session', wtExt], { cwd: repoMain, stdio: 'ignore' });
    const boot1 = await callBoot({ skipWorktrees: true });
    const proj1 = boot1.projects.find((p) => p.name === 'auto-repo');
    assert.equal(proj1.isMultiWorktree, true, 'Fast skipWorktrees poll must auto-detect externally created worktree');
    assert.deepEqual(
      proj1.worktrees.map((w) => w.branch).sort(),
      ['feat/external-zero-session', 'main']
    );

    // Externally delete the directory on disk -> fast skipWorktrees poll automatically drops the 0-session deleted ghost
    fs.rmSync(wtExt, { recursive: true, force: true });
    const boot2 = await callBoot({ skipWorktrees: true });
    const proj2 = boot2.projects.find((p) => p.name === 'auto-repo');
    assert.equal(proj2.isMultiWorktree, false, 'Deleted 0-session worktree must disappear automatically on next fast poll');
    assert.deepEqual(proj2.worktrees, [], 'Single-worktree repo returns to flat project cleanly');
  } finally {
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
    if (harness) await harness.cleanup();
    fs.rmSync(tempRepos, { recursive: true, force: true });
  }
});
