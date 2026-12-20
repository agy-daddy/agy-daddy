'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { loadAnchorsRegistry, resolveAnchorSelectors, checkAnchorHealth } = require('../src/core/anchors');
const { createHostRuntime } = require('../src/renderer/host-runtime');
const { createMockDocument } = require('../sdk/mock-harness');

const V242_XWORLD_NONCE = 'v242-compat-test';

function invokeHostDomAction(doc, payload) {
  const channelName = `__agy_xworld_${V242_XWORLD_NONCE}`;
  const reqId = `req-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return new Promise((resolve, reject) => {
    const listener = (ev) => {
      const detail = ev?.detail;
      if (!detail || detail.direction !== 'to-isolated') return;
      if (detail.reqId !== reqId) return;
      doc.removeEventListener(channelName, listener);
      if (detail.reply?.ok) resolve(detail.reply.value);
      else reject(new Error(detail.reply?.error || 'XWORLD_ACTION_FAILED'));
    };
    doc.addEventListener(channelName, listener);
    doc.dispatchEvent({
      type: channelName,
      detail: { direction: 'to-main', reqId, pluginId: 'agy-daddy.host-test', ...payload }
    });
  });
}

function buildV242Document({ lang = 'en', includeSettings = true, includeDecoyDialogs = true } = {}) {
  const doc = createMockDocument();
  doc.documentElement.lang = lang;
  const body = doc.body;

  // Titlebar
  const titlebar = doc.createElement('div');
  titlebar.className = 'flex w-full min-w-0 select-none items-center justify-between @container/titlebar';
  const toolbar = doc.createElement('div');
  toolbar.className = 'agy-layout-vars flex items-center justify-end shrink-0';
  toolbar.setAttribute('data-testid', 'pane-titlebar-toolbar');
  const auxToggle = doc.createElement('button');
  auxToggle.setAttribute('data-testid', 'toggle-aux-sidebar');
  auxToggle.setAttribute('aria-label', lang === 'zh-CN' ? '切换侧边栏' : 'Toggle Side Panel');
  toolbar.appendChild(auxToggle);
  titlebar.appendChild(toolbar);
  body.appendChild(titlebar);

  // Sidebar with localized aria-label (no hardcoded "Sidebar" in non-en)
  const sidebar = doc.createElement('div');
  sidebar.className = 'h-full w-full flex flex-col pb-2 bg-sidebar';
  sidebar.setAttribute('role', 'navigation');
  sidebar.setAttribute('aria-label', lang === 'zh-CN' ? '侧边栏' : 'Sidebar');
  const navItems = doc.createElement('div');
  navItems.setAttribute('data-testid', 'sidebar-navigation-items');
  sidebar.appendChild(navItems);
  const convList = doc.createElement('div');
  convList.setAttribute('data-testid', 'conversation-list-sidebar');
  const row = doc.createElement('div');
  row.setAttribute('data-testid', 'conversation-row-sidebar');
  convList.appendChild(row);
  sidebar.appendChild(convList);
  body.appendChild(sidebar);

  // Composer + Conversation
  const composer = doc.createElement('div');
  composer.className = 'surface-composer';
  const inputBox = doc.createElement('div');
  inputBox.setAttribute('data-testid', 'agent-input-box');
  const editor = doc.createElement('div');
  editor.setAttribute('data-lexical-editor', 'true');
  editor.setAttribute('contenteditable', 'true');
  const sendBtn = doc.createElement('button');
  sendBtn.setAttribute('data-testid', 'send-button');
  inputBox.appendChild(editor);
  inputBox.appendChild(sendBtn);
  composer.appendChild(inputBox);
  body.appendChild(composer);

  const viewport = doc.createElement('div');
  viewport.setAttribute('data-testid', 'autoscroll-viewport');
  const turnCards = doc.createElement('div');
  turnCards.setAttribute('data-testid', 'turn-cards-container');
  const workedFor = doc.createElement('button');
  workedFor.setAttribute('data-testid', 'worked-for-collapsible');
  turnCards.appendChild(workedFor);
  viewport.appendChild(turnCards);
  body.appendChild(viewport);

  const permCard = doc.createElement('div');
  permCard.setAttribute('data-testid', 'inline-permission-card');
  const scopeBtn = doc.createElement('button');
  scopeBtn.setAttribute('data-testid', 'inline-permission-scope-once');
  permCard.appendChild(scopeBtn);
  body.appendChild(permCard);

  // File Viewer header with localized aria-label (v2.42.0 group/file-row)
  const auxScope = doc.createElement('div');
  auxScope.setAttribute('data-side-panel-focus-scope', 'true');
  const fileHeader = doc.createElement('div');
  fileHeader.className = 'flex items-center justify-between group/file-row shrink-0 border-b';
  fileHeader.setAttribute('aria-label', lang === 'zh-CN' ? '文件查看器标题栏' : 'File Viewer');
  auxScope.appendChild(fileHeader);
  body.appendChild(auxScope);

  // Settings open trigger
  const openBtn = doc.createElement('button');
  openBtn.setAttribute('data-testid', 'settings-button');
  body.appendChild(openBtn);

  // Decoy dialogs that must NEVER match settings.dialog or settings.content
  if (includeDecoyDialogs) {
    const promptDialog = doc.createElement('div');
    promptDialog.setAttribute('role', 'dialog');
    promptDialog.setAttribute('data-testid', 'webview-prompt-card');
    const promptMain = doc.createElement('main');
    promptDialog.appendChild(promptMain);
    body.appendChild(promptDialog);
  }

  let settingsDialog = null;
  let closeClicked = false;
  if (includeSettings) {
    settingsDialog = doc.createElement('div');
    settingsDialog.setAttribute('role', 'dialog');
    settingsDialog.setAttribute('aria-label', lang === 'zh-CN' ? '设置' : 'Settings');
    settingsDialog.className = 'agy-dialog bg-background w-full h-full overflow-hidden flex flex-col relative settings-modal-container';

    // v2.42.0 ModalCloseButton (xEb) with data-autofocus="true" and localized aria-label
    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.setAttribute('data-autofocus', 'true');
    closeBtn.setAttribute('aria-label', lang === 'zh-CN' ? '关闭' : 'Close');
    closeBtn.className = 'absolute z-30 no-focus-ring top-4 right-4';
    closeBtn.addEventListener('click', () => {
      closeClicked = true;
      if (typeof settingsDialog.parentElement?.removeChild === 'function') {
        settingsDialog.parentElement.removeChild(settingsDialog);
      } else if (typeof settingsDialog.remove === 'function') {
        settingsDialog.remove();
      }
    });
    settingsDialog.appendChild(closeBtn);

    const splitWrap = doc.createElement('div');
    splitWrap.className = 'flex-1 min-h-0 w-full relative flex';

    const settingsSidebar = doc.createElement('div');
    settingsSidebar.setAttribute('data-testid', 'settings-sidebar');
    settingsSidebar.className = 'h-full w-full flex flex-col bg-sidebar';

    const scrollList = doc.createElement('div');
    scrollList.className = 'flex-1 flex flex-col gap-1 pb-3 overflow-y-auto pt-3';

    for (const sec of ['Preferences', 'Agent', 'System']) {
      const hdr = doc.createElement('div');
      hdr.className = 'px-4 pt-4 pb-0.5';
      const h2 = doc.createElement('h2');
      h2.textContent = sec;
      hdr.appendChild(h2);
      scrollList.appendChild(hdr);
    }

    const accountBtn = doc.createElement('button');
    accountBtn.setAttribute('data-testid', 'settings-nav-item-Account');
    accountBtn.textContent = lang === 'zh-CN' ? '账号' : 'Account';
    scrollList.appendChild(accountBtn);

    const wsHeader = doc.createElement('div');
    wsHeader.className = 'px-4 pt-4 pb-0.5';
    const wsH2 = doc.createElement('h2');
    wsH2.textContent = lang === 'zh-CN' ? '工作区' : 'Workspaces';
    wsHeader.appendChild(wsH2);
    scrollList.appendChild(wsHeader);

    settingsSidebar.appendChild(scrollList);
    splitWrap.appendChild(settingsSidebar);

    const contentWrap = doc.createElement('div');
    contentWrap.className = 'relative w-full h-full min-h-0 flex-grow flex flex-col';
    const scroller = doc.createElement('div');
    scroller.setAttribute('data-testid', 'settings-main-scroller');
    scroller.className = 'flex w-full h-full overflow-auto min-h-0';
    contentWrap.appendChild(scroller);
    splitWrap.appendChild(contentWrap);

    settingsDialog.appendChild(splitWrap);
    body.appendChild(settingsDialog);
  }

  return {
    doc,
    getCloseClicked: () => closeClicked
  };
}

test('agy-daddy-host/data/anchors.json and agy-daddy-registry/anchors.json are identical', () => {
  const hostAnchors = fs.readFileSync(path.resolve(__dirname, '../data/anchors.json'), 'utf8');
  const regAnchors = fs.readFileSync(path.resolve(__dirname, '../../agy-daddy-registry/anchors.json'), 'utf8');
  assert.equal(hostAnchors, regAnchors);
});

test('anchors.json >=2.42.0 matches localized v2.42.0 DOM and rejects decoy dialogs / closed state', () => {
  const registry = loadAnchorsRegistry();

  for (const lang of ['en', 'zh-CN']) {
    const { doc } = buildV242Document({ lang, includeSettings: true, includeDecoyDialogs: true });
    const health = checkAnchorHealth(registry, '2.42.0', (sel) => doc.querySelector(sel));
    assert.equal(health.healthy, true, `All anchors must match in ${lang}: ${JSON.stringify(health.missing)}`);
    assert.equal(health.missing.length, 0, `No anchor may be missing in ${lang}: ${JSON.stringify(health.missing)}`);
    assert.equal(Object.keys(health.matched).length, Object.keys(registry.anchors).length);
  }

  // Negative checks: when settings dialog is closed, decoy dialog must NOT match settings.dialog or settings.content
  const { doc: closedDoc } = buildV242Document({ lang: 'zh-CN', includeSettings: false, includeDecoyDialogs: true });
  const dialogSelectors = resolveAnchorSelectors('settings.dialog', '2.42.0', registry).selectors;
  const contentSelectors = resolveAnchorSelectors('settings.content', '2.42.0', registry).selectors;
  for (const sel of dialogSelectors) {
    assert.equal(closedDoc.querySelector(sel), null, `Decoy dialog must not match settings.dialog selector: ${sel}`);
  }
  for (const sel of contentSelectors) {
    assert.equal(closedDoc.querySelector(sel), null, `Decoy dialog must not match settings.content selector: ${sel}`);
  }
});

test('anchors.json >=2.42.0 sidebar.root never resolves to the settings sidebar', () => {
  const registry = loadAnchorsRegistry();
  const { doc } = buildV242Document({ lang: 'zh-CN', includeSettings: true, includeDecoyDialogs: true });
  const settingsSidebar = doc.querySelector('[data-testid="settings-sidebar"]');
  assert.ok(settingsSidebar, 'fixture must contain the settings sidebar');
  const resolved = resolveAnchorSelectors('sidebar.root', '2.42.0', registry);
  for (const sel of resolved.selectors) {
    const hits = doc.querySelectorAll(sel);
    assert.equal(hits.includes(settingsSidebar), false, `sidebar.root selector must not match settings sidebar: ${sel}`);
  }
  const host = createHostRuntime({
    document: doc,
    window: { location: { href: 'http://127.0.0.1/' } },
    antigravityVersion: '2.42.0',
    anchorsRegistry: registry
  });
  const sidebarRoot = host.queryAnchor('sidebar.root');
  assert.ok(sidebarRoot, 'sidebar.root must resolve on the v2.42.0 document');
  assert.equal(sidebarRoot.getAttribute('data-testid'), null);
  assert.equal(sidebarRoot.getAttribute('role'), 'navigation');
  assert.equal(sidebarRoot, doc.querySelector('div[role="navigation"]'));
  host.dispose?.();
});

test('host-runtime native settings injection and close work on v2.42.0 partitioned settings in en and zh-CN', async () => {
  const registry = loadAnchorsRegistry();

  for (const lang of ['en', 'zh-CN']) {
    const { doc, getCloseClicked } = buildV242Document({ lang, includeSettings: true, includeDecoyDialogs: true });
    const host = createHostRuntime({
      document: doc,
      window: {
        location: { href: 'http://127.0.0.1/' },
        chrome: lang === 'zh-CN' ? { i18n: { getUILanguage: () => 'zh-CN', getMessage: () => '设置' } } : undefined
      },
      antigravityVersion: '2.42.0',
      anchorsRegistry: registry,
      xworldNonce: V242_XWORLD_NONCE,
      hostSettings: { injectNativeSettings: true }
    });

    await host.openSettings?.();
    const navBtn = doc.querySelector('[data-agy-native-nav="true"]');
    assert.ok(navBtn, `Native nav button should be injected in ${lang}`);

    const mountHost = doc.querySelector('[data-host-role="native-settings"]');
    assert.ok(mountHost, `Native settings mount host should exist in ${lang}`);

    // Clicking injected nav button activates Agy-Daddy native settings view
    navBtn.click();
    assert.equal(navBtn.getAttribute('data-active'), 'true');

    // Closing native settings dialog clicks v2.42.0 ModalCloseButton (xEb)
    const closed = await invokeHostDomAction(doc, { action: 'hostDom.closeNativeSettings' });
    assert.equal(closed.ok, true, `close action must succeed in ${lang}`);
    assert.equal(closed.closed, true, `native settings dialog must be reported closed in ${lang}`);
    assert.equal(getCloseClicked(), true, `v2.42.0 ModalCloseButton must be clicked in ${lang}`);
    assert.equal(doc.querySelector('.settings-modal-container'), null, `native dialog must be gone in ${lang}`);

    host.dispose?.();
  }
});

test('anchors.json composer.editor matches official v2.42.0 Chinese aria-label without fallbacks and rejects unrelated contenteditable', () => {
  const registry = loadAnchorsRegistry();
  const selectors = resolveAnchorSelectors('composer.editor', '2.42.0', registry).selectors;
  const newSel = '[aria-label="消息输入框"][contenteditable="true"]';
  const oldSel = '[aria-label="消息输入"][contenteditable="true"]';
  assert.ok(selectors.includes(newSel), 'composer.editor must include official v2.42.0 Chinese selector');
  assert.ok(selectors.includes(oldSel), 'composer.editor must keep legacy Chinese selector for backward compatibility');
  assert.ok(selectors.indexOf(newSel) < selectors.indexOf(oldSel), '消息输入框 must appear before legacy 消息输入');

  // Standalone document without .surface-composer, [data-testid="agent-input-box"], [data-lexical-editor="true"], or [role="textbox"]
  const doc = createMockDocument([]);
  doc.body.children.length = 0;
  doc.body.childNodes.length = 0;
  const unrelated = doc.createElement('div');
  unrelated.setAttribute('contenteditable', 'true');
  unrelated.setAttribute('aria-label', '备注');
  const targetEditor = doc.createElement('div');
  targetEditor.setAttribute('contenteditable', 'true');
  targetEditor.setAttribute('aria-label', '消息输入框');
  doc.body.appendChild(unrelated);
  doc.body.appendChild(targetEditor);
  assert.equal(doc.querySelector('.surface-composer'), null);

  const host = createHostRuntime({
    document: doc,
    window: { location: { href: 'http://127.0.0.1/' } },
    antigravityVersion: '2.42.0',
    anchorsRegistry: registry
  });
  try {
    const resolved = host.queryAnchor('composer.editor');
    assert.equal(resolved === targetEditor, true, 'composer.editor must resolve standalone [aria-label="消息输入框"][contenteditable="true"]');
    assert.equal(resolved !== unrelated, true, 'composer.editor must not match unrelated contenteditable nodes');
  } finally {
    host.dispose?.();
  }

  // Negative check: when only unrelated contenteditable exists, composer.editor must not match it
  const unrelatedOnlyDoc = createMockDocument([]);
  unrelatedOnlyDoc.body.children.length = 0;
  unrelatedOnlyDoc.body.childNodes.length = 0;
  const onlyUnrelated = unrelatedOnlyDoc.createElement('div');
  onlyUnrelated.setAttribute('contenteditable', 'true');
  onlyUnrelated.setAttribute('aria-label', '备注');
  unrelatedOnlyDoc.body.appendChild(onlyUnrelated);
  const unrelatedHost = createHostRuntime({
    document: unrelatedOnlyDoc,
    window: { location: { href: 'http://127.0.0.1/' } },
    antigravityVersion: '2.42.0',
    anchorsRegistry: registry
  });
  try {
    assert.equal(unrelatedHost.queryAnchor('composer.editor') === null, true, 'composer.editor must return null when only unrelated contenteditable exists');
  } finally {
    unrelatedHost.dispose?.();
  }
});
