'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { cdpTargetFilterReason } = require('../src/core/cdp');
const { loadAnchorsRegistry, resolveAnchorSelectors, checkAnchorHealth } = require('../src/core/anchors');
const { createMockDocument } = require('../sdk/mock-harness');

test('cdpTargetFilterReason accepts both http:// and https:// 127.0.0.1 workbench pages', () => {
  assert.equal(
    cdpTargetFilterReason({ id: 'p240', type: 'page', url: 'http://127.0.0.1:57276/c/abc' }),
    null
  );
  assert.equal(
    cdpTargetFilterReason({ id: 'p239', type: 'page', url: 'https://127.0.0.1:51410/' }),
    null
  );
  assert.equal(
    cdpTargetFilterReason({ id: 'splash', type: 'page', url: 'data:text/html,<h1>loading</h1>' }),
    'unexpected_url'
  );
  assert.equal(
    cdpTargetFilterReason({ id: 'worker', type: 'service_worker', url: 'http://127.0.0.1:57276/sw.js' }),
    'unsupported_target_type'
  );
});

test('anchors.json >=2.40.0 matches div.bg-sidebar root and voice-start-button fallback', () => {
  const registry = loadAnchorsRegistry();

  const resolvedSidebar = resolveAnchorSelectors('sidebar.root', '2.40.0', registry);
  assert.equal(resolvedSidebar.found, true);
  assert.equal(resolvedSidebar.selectors[0], 'div.bg-sidebar:has([data-testid="conversation-list-sidebar"])');

  const doc = createMockDocument();
  const sidebarDiv = doc.createElement('div');
  sidebarDiv.className = 'h-full w-full flex flex-col pb-2 bg-sidebar';

  const navItems = doc.createElement('div');
  navItems.setAttribute('data-testid', 'sidebar-navigation-items');
  const convList = doc.createElement('div');
  convList.setAttribute('data-testid', 'conversation-list-sidebar');
  const convRow = doc.createElement('div');
  convRow.setAttribute('data-testid', 'conversation-row-sidebar');
  convList.appendChild(convRow);

  sidebarDiv.appendChild(navItems);
  sidebarDiv.appendChild(convList);
  doc.body.appendChild(sidebarDiv);

  const composer = doc.createElement('div');
  composer.className = 'surface-composer';
  const voiceBtn = doc.createElement('button');
  voiceBtn.setAttribute('data-testid', 'voice-start-button');
  composer.appendChild(voiceBtn);
  doc.body.appendChild(composer);

  const resolvedSend = resolveAnchorSelectors('composer.sendButton', '2.40.0', registry);
  assert.equal(resolvedSend.found, true);
  assert.equal(resolvedSend.selectors[0], '.surface-composer [data-testid="input-send-button"]');
  assert.equal(resolvedSend.selectors[resolvedSend.selectors.length - 1], '.surface-composer [data-testid="voice-start-button"]');

  const health = checkAnchorHealth(registry, '2.40.0', (sel) => doc.querySelector(sel));
  assert.ok(health.matched['sidebar.root'] && health.matched['sidebar.root'].startsWith('div.bg-sidebar'));
  assert.ok(health.matched['composer.sendButton']);
});
