'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { SHADOW_CSS, MODAL_SHADOW_CSS } = require('../src/styles');

test('sidebar UI styles enforce WCAG danger tokens, focus-visible, viewport-safe modal, and reduced-motion', () => {
  assert.doesNotMatch(SHADOW_CSS, /#fca5a5|#f87171/i);
  assert.doesNotMatch(MODAL_SHADOW_CSS, /#fca5a5|#f87171/i);
  assert.doesNotMatch(MODAL_SHADOW_CSS, /backdrop-filter\s*:/);
  assert.match(SHADOW_CSS, /--ag-text-danger/);
  assert.match(MODAL_SHADOW_CSS, /--ag-text-danger/);
  assert.match(SHADOW_CSS, /\.agy-sb-menu-item:focus-visible/);
  assert.match(MODAL_SHADOW_CSS, /\.agy-sb-search:focus-visible/);
  assert.match(MODAL_SHADOW_CSS, /\.agy-sb-modal-btn:focus-visible/);
  assert.match(MODAL_SHADOW_CSS, /\.agy-sb-modal-close:focus-visible/);
  assert.match(MODAL_SHADOW_CSS, /\.agy-sb-modal-dialog[\s\S]*?max-height:\s*min\(calc\(100vh - 32px\),\s*720px\)/);
  assert.match(MODAL_SHADOW_CSS, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
});
