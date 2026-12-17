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

test('anchors.json >=2.41.0 matches all 15 anchors on agy --hub 2.41.1 DOM fixture', () => {
  const registry = loadAnchorsRegistry();
  const anchorNames = Object.keys(registry.anchors || {});
  assert.equal(anchorNames.length, 15, 'expected 15 core anchors in anchors.json');

  for (const name of anchorNames) {
    const resolved = resolveAnchorSelectors(name, '2.41.1', registry);
    assert.equal(resolved.found, true, `${name} must resolve for 2.41.1`);
    assert.ok(resolved.selectors.length > 0, `${name} must have selectors for 2.41.1`);
  }

  const doc = createMockDocument();

  // 1. topbar.rightCluster
  const titlebar = doc.createElement('div');
  titlebar.className = '@container/titlebar flex items-center';
  const titlebarRight = doc.createElement('div');
  titlebarRight.className = 'shrink-0 flex items-center';
  titlebar.appendChild(titlebarRight);
  doc.body.appendChild(titlebar);

  // 2. composer.root, composer.editor, composer.sendButton
  const composer = doc.createElement('div');
  composer.className = 'surface-composer';
  const editor = doc.createElement('div');
  editor.setAttribute('data-lexical-editor', 'true');
  const sendBtn = doc.createElement('button');
  sendBtn.setAttribute('data-testid', 'input-send-button');
  composer.appendChild(editor);
  composer.appendChild(sendBtn);
  doc.body.appendChild(composer);

  // 3. chat.scrollViewport, chat.messageList, chat.thinkingTrigger, chat.actionButtons
  const viewport = doc.createElement('div');
  viewport.setAttribute('data-testid', 'autoscroll-viewport');
  const turnCards = doc.createElement('div');
  turnCards.setAttribute('data-testid', 'turn-cards-container');
  const thinkingBtn = doc.createElement('button');
  thinkingBtn.setAttribute('data-testid', 'thinking-collapsible-trigger');
  const actionBtn = doc.createElement('button');
  turnCards.appendChild(thinkingBtn);
  turnCards.appendChild(actionBtn);
  viewport.appendChild(turnCards);
  doc.body.appendChild(viewport);

  // 4. sidebar.root, sidebar.conversationRows (no legacy sidebar-panel or conversation-row-sidebar)
  const sidebar = doc.createElement('div');
  sidebar.className = 'flex flex-col bg-sidebar';
  const convList = doc.createElement('div');
  convList.setAttribute('data-testid', 'conversation-list-sidebar');
  const convLink = doc.createElement('a');
  convLink.setAttribute('href', '/c/abc-123');
  convList.appendChild(convLink);
  sidebar.appendChild(convList);
  doc.body.appendChild(sidebar);

  // 5. fileViewer.header (no legacy aria-label="File Viewer header")
  const auxHeader = doc.createElement('div');
  auxHeader.setAttribute('data-testid', 'aux-sidebar-header');
  const toggleAux = doc.createElement('button');
  toggleAux.setAttribute('data-testid', 'toggle-aux-sidebar');
  auxHeader.appendChild(toggleAux);
  doc.body.appendChild(auxHeader);

  // 6. settings.dialog, settings.nav, settings.content, settings.openTrigger
  // (no legacy settings-dialog or settings-content)
  const settingsBtn = doc.createElement('button');
  settingsBtn.setAttribute('data-testid', 'settings-button');
  doc.body.appendChild(settingsBtn);

  const settingsDialog = doc.createElement('div');
  settingsDialog.setAttribute('role', 'dialog');
  const settingsNav = doc.createElement('div');
  settingsNav.setAttribute('data-testid', 'settings-sidebar');
  const settingsPanel = doc.createElement('main');
  settingsDialog.appendChild(settingsNav);
  settingsDialog.appendChild(settingsPanel);
  doc.body.appendChild(settingsDialog);

  const health = checkAnchorHealth(registry, '2.41.1', (sel) => doc.querySelector(sel));
  assert.equal(health.healthy, true, `missing anchors on 2.41.1 fixture: ${health.missing.join(', ')}`);
  assert.equal(health.missing.length, 0);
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
