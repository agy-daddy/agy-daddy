'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { loadAnchorsRegistry, resolveAnchorSelectors, checkAnchorHealth } = require('../src/core/anchors');
const { discoverFromHubDaemonFiles } = require('../src/core/rpc');
const { HubProxyInjector } = require('../src/core/hub-injector');
const { AgyDaddyDaemon } = require('../src/core/daemon');
const { createMockDocument } = require('../sdk/mock-harness');

function buildHubV241Document() {
  // Mirrors the real `agy --hub` (lsVersion 2.41.1) DOM captured via Playwright:
  // every element below corresponds to a node observed in the live app, so an
  // anchor that only "passes" on an invented structure will fail here.
  const doc = createMockDocument();
  const body = doc.body;

  // Titlebar: div.@container/titlebar > div[data-testid="pane-titlebar-toolbar"]
  const titlebar = doc.createElement('div');
  titlebar.className = 'flex w-full min-w-0 select-none items-center justify-between @container/titlebar';
  const toolbar = doc.createElement('div');
  toolbar.className = 'agy-layout-vars flex items-center justify-end';
  toolbar.setAttribute('data-testid', 'pane-titlebar-toolbar');
  const auxToggle = doc.createElement('button');
  auxToggle.setAttribute('data-testid', 'toggle-aux-sidebar');
  auxToggle.setAttribute('aria-label', 'Toggle Side Panel');
  toolbar.appendChild(auxToggle);
  titlebar.appendChild(toolbar);
  body.appendChild(titlebar);

  // Composer: .surface-composer > [data-testid="agent-input-box"] with lexical editor
  const composer = doc.createElement('div');
  composer.className = 'surface-composer relative flex flex-col';
  const inputBox = doc.createElement('div');
  inputBox.setAttribute('data-testid', 'agent-input-box');
  const editor = doc.createElement('div');
  editor.setAttribute('data-lexical-editor', 'true');
  editor.setAttribute('contenteditable', 'true');
  const footer = doc.createElement('div');
  footer.className = 'agy-composer-footer flex w-full items-center';
  const sendBtn = doc.createElement('button');
  sendBtn.className = 'agy-send-button flex items-center';
  sendBtn.setAttribute('data-testid', 'send-button');
  sendBtn.setAttribute('aria-label', 'Send message');
  footer.appendChild(sendBtn);
  inputBox.appendChild(editor);
  inputBox.appendChild(footer);
  composer.appendChild(inputBox);
  body.appendChild(composer);

  // Conversation view: viewport > agent-response > turn-cards-container
  const viewport = doc.createElement('div');
  viewport.setAttribute('data-testid', 'autoscroll-viewport');
  const agentResponse = doc.createElement('div');
  agentResponse.setAttribute('data-testid', 'agent-response');
  const workedFor = doc.createElement('button');
  workedFor.setAttribute('data-testid', 'worked-for-collapsible');
  agentResponse.appendChild(workedFor);
  const turnCards = doc.createElement('div');
  turnCards.setAttribute('data-testid', 'turn-cards-container');
  const turnCardButton = doc.createElement('button');
  turnCardButton.textContent = 'Run';
  turnCards.appendChild(turnCardButton);
  agentResponse.appendChild(turnCards);
  viewport.appendChild(agentResponse);
  body.appendChild(viewport);

  // Inline permission card (real approval surface in 2.41.x)
  const permissionCard = doc.createElement('div');
  permissionCard.setAttribute('data-testid', 'inline-permission-card');
  permissionCard.setAttribute('data-permission-action', 'command');
  const allowOnce = doc.createElement('button');
  allowOnce.setAttribute('data-testid', 'inline-permission-scope-once');
  allowOnce.textContent = 'Allow once';
  permissionCard.appendChild(allowOnce);
  body.appendChild(permissionCard);

  // A decoy dialog button: it must never be picked up as chat.actionButtons.
  const decoyDialog = doc.createElement('div');
  decoyDialog.setAttribute('role', 'dialog');
  const decoyButton = doc.createElement('button');
  decoyButton.textContent = 'Delete';
  decoyDialog.appendChild(decoyButton);
  body.appendChild(decoyDialog);

  // Sidebar: div[role="navigation"][aria-label="Sidebar"]
  const sidebar = doc.createElement('div');
  sidebar.className = 'h-full w-full flex flex-col';
  sidebar.setAttribute('role', 'navigation');
  sidebar.setAttribute('aria-label', 'Sidebar');
  const navItems = doc.createElement('div');
  navItems.setAttribute('data-testid', 'sidebar-navigation-items');
  sidebar.appendChild(navItems);
  const convList = doc.createElement('div');
  convList.setAttribute('data-testid', 'conversation-list-sidebar');
  const row = doc.createElement('div');
  row.setAttribute('data-testid', 'conversation-row-sidebar');
  const rowLink = doc.createElement('a');
  rowLink.setAttribute('href', '/c/abc-123');
  row.appendChild(rowLink);
  convList.appendChild(row);
  sidebar.appendChild(convList);
  body.appendChild(sidebar);

  // Aux pane: [data-side-panel-focus-scope] > div.group/file-row[aria-label="File Viewer header"]
  const auxScope = doc.createElement('div');
  auxScope.setAttribute('data-side-panel-focus-scope', 'true');
  const fileHeader = doc.createElement('div');
  fileHeader.className = 'flex items-center justify-between group/file-row shrink-0 border-b';
  fileHeader.setAttribute('aria-label', 'File Viewer header');
  const breadcrumbs = doc.createElement('nav');
  breadcrumbs.setAttribute('aria-label', 'File path breadcrumbs');
  fileHeader.appendChild(breadcrumbs);
  auxScope.appendChild(fileHeader);
  body.appendChild(auxScope);

  // Settings: [role="dialog"][aria-label="Settings"] > sidebar + main scroller
  const settingsTrigger = doc.createElement('button');
  settingsTrigger.setAttribute('data-testid', 'settings-button');
  body.appendChild(settingsTrigger);
  const settingsDialog = doc.createElement('div');
  settingsDialog.setAttribute('role', 'dialog');
  settingsDialog.setAttribute('aria-label', 'Settings');
  const settingsSidebar = doc.createElement('div');
  settingsSidebar.setAttribute('data-testid', 'settings-sidebar');
  const settingsScroller = doc.createElement('div');
  settingsScroller.setAttribute('data-testid', 'settings-main-scroller');
  settingsDialog.appendChild(settingsSidebar);
  settingsDialog.appendChild(settingsScroller);
  body.appendChild(settingsDialog);

  return doc;
}

test('anchors.json >=2.41.0 matches all 15 anchors on the real agy --hub 2.41.1 DOM shape', () => {
  const registry = loadAnchorsRegistry();
  const anchorNames = Object.keys(registry.anchors || {});
  assert.equal(anchorNames.length, 15, 'expected 15 core anchors in anchors.json');

  for (const name of anchorNames) {
    const resolved = resolveAnchorSelectors(name, '2.41.1', registry);
    assert.equal(resolved.found, true, `${name} must resolve for 2.41.1`);
    assert.ok(resolved.selectors.length > 0, `${name} must have selectors for 2.41.1`);
  }

  const doc = buildHubV241Document();

  const health = checkAnchorHealth(registry, '2.41.1', (sel) => doc.querySelector(sel));
  assert.equal(health.healthy, true, `missing anchors on 2.41.1 fixture: ${health.missing.join(', ')}`);
  assert.equal(health.missing.length, 0);
});

test('fileViewer.header resolves to the aux-pane header row, never the app root', () => {
  const registry = loadAnchorsRegistry();
  const doc = buildHubV241Document();
  const resolved = resolveAnchorSelectors('fileViewer.header', '2.41.1', registry);
  let hit = null;
  for (const sel of resolved.selectors) {
    hit = doc.querySelector(sel);
    if (hit) break;
  }
  assert.ok(hit, 'fileViewer.header must match on the 2.41.1 DOM');
  assert.equal(hit.getAttribute('aria-label'), 'File Viewer header');
  assert.notEqual(hit.id, 'root', 'must not anchor on #root');
  assert.ok(!hit.contains(doc.body), 'anchor must be a leaf header, not a page-wide container');
});

test('chat.actionButtons only yields inline permission actions on 2.41.1', () => {
  const registry = loadAnchorsRegistry();
  const doc = buildHubV241Document();
  const resolved = resolveAnchorSelectors('chat.actionButtons', '2.41.1', registry);
  const buttons = [];
  for (const sel of resolved.selectors) {
    const found = doc.querySelectorAll(sel);
    if (found.length) {
      buttons.push(...found);
      break;
    }
  }
  assert.ok(buttons.length > 0, 'chat.actionButtons must resolve');
  for (const btn of buttons) {
    assert.ok(
      btn.getAttribute('data-testid')?.startsWith('inline-permission-scope-'),
      `unexpected action button: ${btn.outerHTML}`
    );
  }
});

test('settings.content resolves to the 2.41 settings scroller', () => {
  const registry = loadAnchorsRegistry();
  const doc = buildHubV241Document();
  const resolved = resolveAnchorSelectors('settings.content', '2.41.1', registry);
  let hit = null;
  for (const sel of resolved.selectors) {
    hit = doc.querySelector(sel);
    if (hit) break;
  }
  assert.ok(hit, 'settings.content must resolve on 2.41.1');
  assert.equal(hit.getAttribute('data-testid'), 'settings-main-scroller');
});

test('mock selector engine honours ancestor constraints (regression for false-green anchors)', () => {
  const doc = createMockDocument();
  const orphanButton = doc.createElement('button');
  orphanButton.textContent = 'Accept';
  doc.body.appendChild(orphanButton);

  // No turn-cards-container ancestor exists: the selector must not match.
  assert.equal(doc.querySelectorAll('[data-testid="turn-cards-container"] button').length, 0);
  // :has() must match only real ancestors, and only of the requested tag.
  const hasHits = doc.querySelectorAll('div:has([data-testid="toggle-aux-sidebar"])');
  assert.ok(hasHits.length > 0, 'the seeded titlebar is a div ancestor and must match');
  for (const el of hasHits) {
    assert.equal(el.tagName, 'DIV');
    assert.ok(el.querySelector('[data-testid="toggle-aux-sidebar"]'));
  }
  assert.equal(doc.querySelectorAll('aside:has([data-testid="toggle-aux-sidebar"]) > div:first-child').length, 0);
  assert.equal(doc.querySelectorAll('div:has([data-testid="definitely-absent"])').length, 0);
  // Descendant combinator must be enforced, not just the final token.
  const host = doc.createElement('div');
  host.setAttribute('data-testid', 'turn-cards-container');
  const child = doc.createElement('button');
  host.appendChild(child);
  doc.body.appendChild(host);
  assert.equal(doc.querySelectorAll('[data-testid="turn-cards-container"] button').length, 1);
  assert.equal(orphanButton.matches('[data-testid="turn-cards-container"] button'), false);
});

test('2.41.1 negative cases: closed settings, non-File-Viewer aux headers, and dialog buttons must not false-match', () => {
  const registry = loadAnchorsRegistry();
  const doc = createMockDocument();

  // Aux pane open on Review tab (not File Viewer) + titlebar toggle button
  const titlebar = doc.createElement('div');
  titlebar.id = 'root';
  const auxToggle = doc.createElement('button');
  auxToggle.setAttribute('data-testid', 'toggle-aux-sidebar');
  titlebar.appendChild(auxToggle);
  const reviewHeader = doc.createElement('div');
  reviewHeader.className = 'group/file-row';
  reviewHeader.setAttribute('aria-label', 'Review header');
  titlebar.appendChild(reviewHeader);
  doc.body.appendChild(titlebar);

  // Settings dialog open with buttons, but no inline permission card or turn-cards-container
  const settingsDialog = doc.createElement('div');
  settingsDialog.setAttribute('role', 'dialog');
  settingsDialog.setAttribute('aria-label', 'Settings');
  const settingsBtn = doc.createElement('button');
  settingsBtn.textContent = 'Close';
  settingsDialog.appendChild(settingsBtn);
  doc.body.appendChild(settingsDialog);

  for (const sel of resolveAnchorSelectors('fileViewer.header', '2.41.1', registry).selectors) {
    assert.equal(doc.querySelector(sel), null, `fileViewer.header must not match: ${sel}`);
  }
  for (const sel of resolveAnchorSelectors('chat.actionButtons', '2.41.1', registry).selectors) {
    assert.equal(doc.querySelectorAll(sel).length, 0, `chat.actionButtons must not match dialog button: ${sel}`);
  }
  for (const sel of resolveAnchorSelectors('settings.content', '2.41.1', registry).selectors) {
    assert.equal(doc.querySelector(sel), null, `settings.content must not match without scroller/main: ${sel}`);
  }
});

test('discoverFromHubDaemonFiles and daemon resolveHubLsVersion read lsVersion from hub_<port>.json', () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-hub-lsver-'));
  try {
    const cliDaemonDir = path.join(tmpHome, '.gemini', 'antigravity-cli', 'daemon');
    fs.mkdirSync(cliDaemonDir, { recursive: true });
    fs.writeFileSync(
      path.join(cliDaemonDir, 'hub_4400.json'),
      JSON.stringify({
        pid: process.pid,
        httpPort: 4400,
        httpsPort: 0,
        lsVersion: '2.42.3',
        csrfToken: 'tok-test',
        subclientType: 'hub'
      })
    );

    const discovered = discoverFromHubDaemonFiles({
      homeDir: tmpHome,
      isPidAlive: () => true
    });
    assert.ok(discovered);
    assert.equal(discovered.lsVersion, '2.42.3');
    assert.equal(discovered.targetKind, 'hub');

    const injector = new HubProxyInjector({ antigravityVersion: '' });
    assert.equal(injector.antigravityVersion, '2.41.1');

    const stateDir = path.join(tmpHome, 'state');
    const daemon = new AgyDaddyDaemon({
      stateDir,
      homeDir: tmpHome,
      mode: 'hub',
      hubProxy: { enabled: true, hubPort: 4400 }
    });
    assert.equal(daemon.resolveHubLsVersion(4400), '2.42.3');
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});
