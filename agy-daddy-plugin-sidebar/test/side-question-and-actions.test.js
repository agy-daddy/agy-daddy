'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createMockHostHarness, createMockDocument, createMockElement } = require('../../agy-daddy-host/sdk/mock-harness');
const {
  HOST_TOGGLE_CSS,
  SHADOW_CSS
} = require('../src/styles');
const {
  HIDE_ARCHIVE_ATTR,
  HIDE_PIN_ATTR,
  CONVERSATION_ACTIONS_HOST_CSS,
  CONVERSATION_ACTIONS_SHADOW_CSS
} = require('../src/conversation-actions');
const {
  SQ_HINT_ATTR,
  createSideQuestionTracker
} = require('../src/side-question-unread');

const PLUGIN_DIR = path.resolve(__dirname, '..');

function loadPlaywright() {
  const mods = ['playwright', 'playwright-core'];
  for (const mod of mods) {
    try { return require(mod); } catch {}
  }
  const execDir = path.dirname(process.execPath);
  const candidateRoots = [
    path.resolve(execDir, '../lib/node_modules'),
    path.join(execDir, 'node_modules')
  ];
  try {
    const cleanEnv = { ...process.env };
    delete cleanEnv.npm_config_prefix;
    delete cleanEnv.NPM_CONFIG_PREFIX;
    const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const globalRoot = execFileSync(npmBin, ['root', '-g'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      env: cleanEnv
    }).trim();
    if (globalRoot) candidateRoots.push(globalRoot);
  } catch {}
  for (const root of candidateRoots) {
    for (const mod of mods) {
      const cand = path.join(root, mod);
      if (fs.existsSync(cand)) return require(cand);
    }
  }
  return null;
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

function createFakeLocalStorage() {
  const data = new Map();
  return {
    getItem(k) { return data.has(k) ? data.get(k) : null; },
    setItem(k, v) { data.set(k, String(v)); },
    removeItem(k) { data.delete(k); },
    dump() { return Object.fromEntries(data.entries()); }
  };
}

test('settings.schema.json & locales: declare Side Question and conversation action toggles with 1:1 i18n parity', () => {
  const schema = JSON.parse(fs.readFileSync(path.join(__dirname, '../settings.schema.json'), 'utf8'));
  const zh = JSON.parse(fs.readFileSync(path.join(__dirname, '../locales/zh-CN.json'), 'utf8'));
  const en = JSON.parse(fs.readFileSync(path.join(__dirname, '../locales/en.json'), 'utf8'));

  const sqField = schema.fields.find((f) => f.key === 'enableSideQuestionUnread');
  const archField = schema.fields.find((f) => f.key === 'showConversationArchiveButton');
  const pinField = schema.fields.find((f) => f.key === 'showConversationPinButton');
  assert.ok(sqField && sqField.type === 'boolean' && sqField.default === true);
  assert.ok(archField && archField.type === 'boolean' && archField.default === true);
  assert.ok(pinField && pinField.type === 'boolean' && pinField.default === true);

  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort());
  for (const key of ['sq.running', 'sq.unread', 'action.jumpSideQuestion', 'action.markSideQuestionRead']) {
    assert.ok(zh[key] && en[key], `Missing locale key ${key}`);
  }
});

test('side-question-unread: full lifecycle (running -> completed -> unread -> focused view clear), cancel guard & persistence', () => {
  const storage = createFakeLocalStorage();
  let clock = 1_700_000_000_000;
  const tracker = createSideQuestionTracker({ storage, now: () => clock });

  // 1. Running state
  tracker.reconcile([
    {
      cascadeId: 'sq-1',
      parentConversationId: 'parent-1',
      title: 'Why is this slow?',
      status: 'CASCADE_RUN_STATUS_RUNNING',
      isRunning: true,
      stepCount: 1
    }
  ]);
  let summary = tracker.getParentSummary('parent-1');
  assert.equal(summary.state, 'running');
  assert.equal(summary.runningCount, 1);
  assert.equal(summary.unreadCount, 0);

  // 2. Completed while not viewing -> transitions to unread and persists
  clock += 5000;
  tracker.reconcile([
    {
      cascadeId: 'sq-1',
      parentConversationId: 'parent-1',
      title: 'Why is this slow?',
      status: 'CASCADE_RUN_STATUS_IDLE',
      isRunning: false,
      stepCount: 2,
      lastCompletedTime: new Date(clock).toISOString()
    }
  ], { activeParentId: 'other-parent', isWindowFocused: true });
  summary = tracker.getParentSummary('parent-1');
  assert.equal(summary.state, 'unread');
  assert.equal(summary.unreadCount, 1);
  assert.deepEqual(summary.unreadIds, ['sq-1']);

  // 3. Persistence across restart
  const trackerReloaded = createSideQuestionTracker({ storage, now: () => clock + 1000 });
  const reloadedSummary = trackerReloaded.getParentSummary('parent-1');
  assert.equal(reloadedSummary.state, 'unread');
  assert.equal(reloadedSummary.unreadCount, 1);

  // 4. User-cancelled Side Question must NOT mark unread
  trackerReloaded.reconcile([
    {
      cascadeId: 'sq-cancel',
      parentConversationId: 'parent-1',
      title: 'Cancelled question',
      status: 'CASCADE_RUN_STATUS_RUNNING',
      isRunning: true,
      stepCount: 1
    }
  ]);
  trackerReloaded.reconcile([
    {
      cascadeId: 'sq-cancel',
      parentConversationId: 'parent-1',
      title: 'Cancelled question',
      status: 'CASCADE_RUN_STATUS_CANCELLED',
      isRunning: false,
      isCancelled: true,
      stepCount: 1
    }
  ]);
  const afterCancel = trackerReloaded.getParentSummary('parent-1');
  assert.equal(afterCancel.unreadCount, 1);
  assert.deepEqual(afterCancel.unreadIds, ['sq-1']);

  // 5. AuxPane hint sync: collapsed toggle gets hint; unfocused open tab does NOT clear; focused open tab DOES clear
  const doc = createMockDocument();
  const toggleBtn = doc.querySelector('[data-testid="toggle-aux-sidebar"]');
  assert.ok(toggleBtn);
  const auxRoot = createMockElement('div', doc);
  auxRoot.setAttribute('data-testid', 'aux-pane-split');
  auxRoot.setAttribute('data-aux-pane-open', 'false');
  const tabEl = createMockElement('button', doc);
  tabEl.setAttribute('role', 'tab');
  tabEl.setAttribute('data-cascade-id', 'sq-1');
  tabEl.setAttribute('aria-selected', 'true');
  auxRoot.appendChild(tabEl);
  doc.body.appendChild(auxRoot);

  // Collapsed -> hint on toggleBtn
  trackerReloaded.syncAuxPaneHints({ doc, activeParentId: 'parent-1', enabled: true, isWindowFocused: true });
  assert.equal(toggleBtn.getAttribute(SQ_HINT_ATTR), 'unread');

  // Expanded but window blurred -> hint on tabEl, NOT cleared yet
  auxRoot.setAttribute('data-aux-pane-open', 'true');
  trackerReloaded.syncAuxPaneHints({ doc, activeParentId: 'parent-1', enabled: true, isWindowFocused: false });
  assert.equal(tabEl.getAttribute(SQ_HINT_ATTR), 'unread');
  assert.equal(trackerReloaded.getParentSummary('parent-1').unreadCount, 1);

  // Expanded AND window focused -> strictly cleared
  trackerReloaded.syncAuxPaneHints({ doc, activeParentId: 'parent-1', enabled: true, isWindowFocused: true });
  assert.equal(trackerReloaded.getParentSummary('parent-1').state, 'idle');
  assert.equal(tabEl.getAttribute(SQ_HINT_ATTR), null);
  assert.equal(toggleBtn.getAttribute(SQ_HINT_ATTR), null);
});

test('end-to-end harness: Side Question running -> unread concentric ring, quick jump, real-time action hide & clean dispose', async () => {
  const doc = createMockDocument([]);
  const aside = createMockElement('aside', doc);
  aside.setAttribute('data-testid', 'sidebar-panel');
  aside.className = 'bg-sidebar';
  const nativeList = createMockElement('div', doc);
  nativeList.setAttribute('data-testid', 'native-list');
  aside.appendChild(nativeList);
  doc.body.appendChild(aside);

  const toggleAuxBtn = doc.querySelector('[data-testid="toggle-aux-sidebar"]');
  const auxRoot = createMockElement('div', doc);
  auxRoot.setAttribute('data-testid', 'aux-pane-split');
  auxRoot.setAttribute('data-aux-pane-open', 'false');
  let auxOpened = false;
  let sqTabClicked = false;
  toggleAuxBtn.addEventListener('click', () => {
    auxOpened = true;
    auxRoot.setAttribute('data-aux-pane-open', 'true');
  });
  const sqTab = createMockElement('button', doc);
  sqTab.setAttribute('role', 'tab');
  sqTab.setAttribute('data-cascade-id', 'sq-a');
  sqTab.addEventListener('click', () => {
    sqTabClicked = true;
    sqTab.setAttribute('aria-selected', 'true');
  });
  auxRoot.appendChild(sqTab);
  doc.body.appendChild(auxRoot);

  let sqStatus = 'CASCADE_RUN_STATUS_RUNNING';
  let sqStepCount = 1;

  const harness = createMockHostHarness({
    document: doc,
    settings: {
      viewMode: 'enhanced',
      enableSideQuestionUnread: true,
      showConversationArchiveButton: true,
      showConversationPinButton: true
    },
    onRpc: (method) => {
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            '11111111-1111-1111-1111-111111111111': {
              cascadeId: '11111111-1111-1111-1111-111111111111',
              summary: 'Parent Chat',
              status: 'CASCADE_RUN_STATUS_IDLE',
              stepCount: 3,
              unread: true,
              lastModifiedTime: '2026-12-10T01:00:00Z'
            },
            'sq-a': {
              cascadeId: 'sq-a',
              parentConversationId: '11111111-1111-1111-1111-111111111111',
              summary: 'Side Q',
              trajectoryType: 'CORTEX_TRAJECTORY_TYPE_SIDE_QUESTION',
              status: sqStatus,
              stepCount: sqStepCount,
              lastModifiedTime: '2026-12-10T01:02:00Z',
              lastCompletedTime: '2026-12-10T01:02:00Z'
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
    assert.ok(enhancedRoot);
    const sr = enhancedRoot.shadowRoot;

    // Wait for parent row with Side Question running ring
    const runningRow = await waitFor(() => {
      const r = sr.querySelector('.agy-sb-row[data-session-id="11111111-1111-1111-1111-111111111111"]');
      return r && r.getAttribute('data-sq-state') === 'running' ? r : null;
    });
    assert.ok(runningRow, 'Parent row should show running Side Question state');
    // Side Question itself must NOT appear as a top-level session row
    assert.equal(sr.querySelector('.agy-sb-row[data-session-id="sq-a"]'), null);

    // Transition Side Question to completed -> unread
    sqStatus = 'CASCADE_RUN_STATUS_IDLE';
    sqStepCount = 2;
    harness.bus.emitEvent('agy-daddy.sidebar', 'sidebar:org-updated@1', { forceSessionSync: true });

    const unreadRow = await waitFor(() => {
      const r = sr.querySelector('.agy-sb-row[data-session-id="11111111-1111-1111-1111-111111111111"]');
      return r && r.getAttribute('data-sq-state') === 'unread' ? r : null;
    });
    assert.ok(unreadRow, 'Parent row should transition to unread Side Question state');
    const sqRing = unreadRow.querySelector('.agy-sb-sq-ring[data-sq-state="unread"]');
    assert.ok(sqRing);

    // Toggle archive & pin buttons off in real time
    await harness.updatePluginSettings('agy-daddy.sidebar', { showConversationArchiveButton: false, showConversationPinButton: false });
    await waitFor(() => doc.documentElement.getAttribute(HIDE_ARCHIVE_ATTR) === '1');
    assert.equal(doc.documentElement.getAttribute(HIDE_ARCHIVE_ATTR), '1');
    assert.equal(doc.documentElement.getAttribute(HIDE_PIN_ATTR), '1');
    assert.equal(enhancedRoot.getAttribute(HIDE_ARCHIVE_ATTR), '1');
    assert.equal(enhancedRoot.getAttribute(HIDE_PIN_ATTR), '1');

    // Quick jump opens AuxPane and clicks Side Question tab, clearing unread
    const jumpBtn = unreadRow.querySelector('.agy-sb-sq-jump-inline[data-action="jump-side-question"]');
    assert.ok(jumpBtn);
    jumpBtn.click();
    await waitFor(() => auxOpened && sqTabClicked);
    assert.equal(auxOpened, true);
    assert.equal(sqTabClicked, true);

    // Unload plugin -> clean dispose removes attributes & hints
    await harness.cleanup();
    assert.equal(doc.documentElement.getAttribute(HIDE_ARCHIVE_ATTR), null);
    assert.equal(doc.documentElement.getAttribute(HIDE_PIN_ATTR), null);
    assert.equal(doc.querySelectorAll(`[${SQ_HINT_ATTR}]`).length, 0);
  } finally {
    await harness.cleanup().catch(() => {});
    if (prevOrgPath === undefined) delete process.env.AGY_DADDY_SESSION_ORG_PATH;
    else process.env.AGY_DADDY_SESSION_ORG_PATH = prevOrgPath;
  }
});

test('Playwright CSS check: hides inline archive/pin on native & enhanced rows without affecting menuitem, zero purple hex', async (t) => {
  assert.doesNotMatch(HOST_TOGGLE_CSS + SHADOW_CSS + CONVERSATION_ACTIONS_HOST_CSS + CONVERSATION_ACTIONS_SHADOW_CSS, /#a855f7|#8b5cf6|#7c3aed|#9333ea/i);

  const pw = loadPlaywright();
  if (!pw) {
    t.skip('Playwright not installed in this environment');
    return;
  }

  const browser = await pw.chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    await page.setContent(`<!doctype html>
<html data-agy-theme="dark" data-agy-hide-conv-archive="1" data-agy-hide-conv-pin="1">
<head>
  <meta charset="utf-8">
  <style>${HOST_TOGGLE_CSS}</style>
</head>
<body>
  <div data-testid="conversation-row-sidebar">
    <span>Conversation A</span>
    <button id="native-inline-archive" aria-label="Archive">Archive</button>
    <button id="native-inline-pin" aria-label="Pin">Pin</button>
    <button id="native-inline-more" aria-label="More">...</button>
  </div>
  <div role="menu">
    <button id="menu-archive" role="menuitem" aria-label="Archive">Archive</button>
    <button id="menu-pin" role="menuitem" aria-label="Pin">Pin</button>
  </div>
</body>
</html>`);

    const visibility = await page.evaluate(() => ({
      inlineArchive: getComputedStyle(document.getElementById('native-inline-archive')).display,
      inlinePin: getComputedStyle(document.getElementById('native-inline-pin')).display,
      inlineMore: getComputedStyle(document.getElementById('native-inline-more')).display,
      menuArchive: getComputedStyle(document.getElementById('menu-archive')).display,
      menuPin: getComputedStyle(document.getElementById('menu-pin')).display
    }));

    assert.equal(visibility.inlineArchive, 'none');
    assert.equal(visibility.inlinePin, 'none');
    assert.notEqual(visibility.inlineMore, 'none');
    assert.notEqual(visibility.menuArchive, 'none');
    assert.notEqual(visibility.menuPin, 'none');
  } finally {
    await browser.close();
  }
});
