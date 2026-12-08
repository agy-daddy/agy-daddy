'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { CHAT_NAV_STYLES } = require('../src/styles');

test('chat-nav UI styles enforce viewport bounds, WCAG AA danger buttons, focus-visible, and reduced-motion', () => {
  assert.doesNotMatch(CHAT_NAV_STYLES, /backdrop-filter\s*:/);
  assert.match(CHAT_NAV_STYLES, /#agy-batch-sessions-panel[\s\S]*?max-height:\s*min\(640px,\s*calc\(100vh - 32px\)\)/);
  assert.match(CHAT_NAV_STYLES, /#agy-batch-delete-confirm-dialog[\s\S]*?max-height:\s*calc\(100vh - 32px\)/);
  assert.match(CHAT_NAV_STYLES, /#agy-revert-confirm-modal[\s\S]*?max-height:\s*calc\(100vh - 32px\)/);
  assert.match(CHAT_NAV_STYLES, /#agy-export-png-popover[\s\S]*?max-height:\s*calc\(100vh - 32px\)/);
  assert.match(CHAT_NAV_STYLES, /#agy-export-format-menu[\s\S]*?max-height:\s*calc\(100vh - 32px\)/);
  assert.match(CHAT_NAV_STYLES, /#agy-batch-delete-confirm\s*\{[\s\S]*?background:\s*#dc2626/);
  assert.match(CHAT_NAV_STYLES, /\.agy-revert-modal-btn-danger\s*\{[\s\S]*?background:\s*#dc2626/);
  assert.match(CHAT_NAV_STYLES, /\.agy-batch-header-actions button:focus-visible/);
  assert.match(CHAT_NAV_STYLES, /\.agy-revert-modal-btn:focus-visible/);
  assert.match(CHAT_NAV_STYLES, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
});
