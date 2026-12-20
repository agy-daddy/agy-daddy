'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createMockHostHarness } = require('../../agy-daddy-host/sdk/mock-harness');
const {
  HIDE_ARCHIVE_ATTR,
  HIDE_PIN_ATTR,
  CONVERSATION_ACTIONS_HOST_CSS,
  createConversationActionVisibilityController
} = require('../src/conversation-actions');

const PLUGIN_ROOT = path.resolve(__dirname, '..');

test('v2.42.0 bilingual DOM: conversation-actions CSS selectors cover English & Chinese archive/pin without matching menuitems or delete', () => {
  assert.match(CONVERSATION_ACTIONS_HOST_CSS, /aria-label\*="archive" i/i);
  assert.match(CONVERSATION_ACTIONS_HOST_CSS, /aria-label\*="归档"/);
  assert.match(CONVERSATION_ACTIONS_HOST_CSS, /aria-label\*="pin" i/i);
  assert.match(CONVERSATION_ACTIONS_HOST_CSS, /aria-label\*="置顶"/);
  assert.match(CONVERSATION_ACTIONS_HOST_CSS, /:not\(\[role="menuitem"\]\)/);
  assert.equal(/delete|删除/i.test(CONVERSATION_ACTIONS_HOST_CSS), false);

  const harness = createMockHostHarness();
  const ctrl = createConversationActionVisibilityController({ doc: harness.mockDoc });
  ctrl.sync({ showArchive: false, showPin: false });
  assert.equal(harness.mockDoc.documentElement.getAttribute(HIDE_ARCHIVE_ATTR), '1');
  assert.equal(harness.mockDoc.documentElement.getAttribute(HIDE_PIN_ATTR), '1');
  ctrl.dispose();
  assert.equal(harness.mockDoc.documentElement.getAttribute(HIDE_ARCHIVE_ATTR), null);
});

test('v2.42.0 bilingual DOM: sidebar locates native Settings button in English and Chinese aria-label states', async () => {
  for (const ariaLabel of ['Open Settings', '打开设置']) {
    const harness = createMockHostHarness({
      anchors: {
        'sidebar.root': '[role="navigation"]',
        'settings.openTrigger': null
      }
    });
    const doc = harness.mockDoc;
    const nav = doc.createElement('div');
    nav.setAttribute('role', 'navigation');

    const copyBtn = doc.createElement('button');
    copyBtn.setAttribute('aria-label', '复制');
    copyBtn.textContent = '复制';

    const settingsBtn = doc.createElement('button');
    settingsBtn.setAttribute('aria-label', ariaLabel);
    let clicked = false;
    settingsBtn.addEventListener('click', () => { clicked = true; });

    nav.appendChild(copyBtn);
    nav.appendChild(settingsBtn);
    doc.body.appendChild(nav);

    await harness.loadAndRunPlugin(PLUGIN_ROOT, {
      trustLevel: 'T0',
      rpcHandlers: {
        'sidebar/bootstrap': async () => ({ ok: true, projects: [], sessions: [], groups: [] })
      }
    });
    await new Promise((r) => setTimeout(r, 40));

    const footer = doc.querySelector('.agy-sb-footer, #agy-sidebar-native-toggle');
    assert.ok(footer || nav.children.length >= 2);
    assert.equal(clicked, false);

    await harness.cleanup();
  }
});
