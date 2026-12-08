'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { COMPOSER_STYLES } = require('../src/styles');

test('composer UI styles enforce focus-visible, viewport-safe modal, primary tokens, and reduced-motion', () => {
  assert.doesNotMatch(COMPOSER_STYLES, /backdrop-filter\s*:/);
  assert.match(COMPOSER_STYLES, /\.agy-secret-guard-btn:focus-visible/);
  assert.match(COMPOSER_STYLES, /#agy-prompt-opt-status:focus-visible/);
  assert.match(COMPOSER_STYLES, /#agy-composer-float-toast:focus-visible/);
  assert.match(COMPOSER_STYLES, /\.agy-secret-guard-dialog[\s\S]*?max-height:\s*min\(80vh,\s*calc\(100vh - 32px\)\)/);
  assert.match(COMPOSER_STYLES, /\.agy-secret-guard-dialog[\s\S]*?overflow-y:\s*auto/);
  assert.match(COMPOSER_STYLES, /\.agy-secret-guard-btn\[data-variant="primary"\][\s\S]*?--ag-primary-bg/);
  assert.match(COMPOSER_STYLES, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
});
