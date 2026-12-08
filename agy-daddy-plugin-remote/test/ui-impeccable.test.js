'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const renderer = require('../src/renderer');

test('remote desktop styles enforce focus-visible, overlay viewport bounds, and reduced-motion', async () => {
  const injected = [];
  const ctx = {
    settings: { get: () => ({}), onChange: () => () => {} },
    styles: {
      inject: (css) => {
        injected.push(css);
        return () => {};
      }
    },
    topbar: {
      registerUnit: () => () => {},
      updateUnit: async () => {},
      registerPopover: () => ({ toggle: () => {}, dispose: () => {} })
    },
    events: { subscribe: () => () => {} },
    state: { subscribe: () => () => {} },
    bridge: { post: async () => ({}) },
    schedule: { every: () => () => {} }
  };

  await renderer.mount(ctx);
  const allCss = injected.join('\n');
  assert.match(allCss, /\.ag-remote-revoke-btn:focus-visible/);
  assert.match(allCss, /\.ag-remote-confirm-btn:focus-visible/);
  assert.match(allCss, /\.ag-remote-confirm-overlay[\s\S]*?max-height:\s*calc\(100vh - 36px\)/);
  assert.match(allCss, /\.ag-remote-confirm-overlay[\s\S]*?overflow-y:\s*auto/);
  assert.match(allCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.ag-remote-confirm-btn/);
  renderer.dispose();
});
