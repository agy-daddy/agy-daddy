'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMockDocument } = require('../../agy-daddy-host/sdk/mock-harness');
const renderer = require('../src/renderer');

test('cli popover injects layout styles, focus-visible, reduced-motion, and renders structured cards', async () => {
  const doc = createMockDocument([]);
  const bodyEl = doc.createElement('div');
  let injectedCss = '';
  let disposedCss = false;
  let renderFn = null;

  const ctx = {
    settings: {
      get: () => ({
        terminalApp: 'auto',
        cliLabel: 'CLI',
        cliPermissionMode: 'default',
        quickCommands: [{ id: 'q1', name: 'Status', command: 'git status', pinToTopbar: false }]
      }),
      onChange: () => () => {}
    },
    styles: {
      inject: (css) => {
        injectedCss = css;
        return () => { disposedCss = true; };
      }
    },
    state: { subscribe: () => () => {} },
    topbar: {
      registerUnit: () => () => {},
      updateUnit: async () => {},
      registerPopover: (def) => {
        renderFn = def.render;
        return { toggle: () => {}, dispose: () => {} };
      }
    },
    bridge: { post: async () => ({ ok: true, cwd: '/tmp/demo' }) }
  };

  await renderer.mount(ctx);
  assert.match(injectedCss, /\.ag-cli-popover/);
  assert.match(injectedCss, /\.ag-cli-launch-btn:focus-visible/);
  assert.match(injectedCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);

  renderFn(bodyEl);
  assert.ok(bodyEl.querySelector('.ag-cli-popover'));
  assert.ok(bodyEl.querySelector('.ag-cli-card'));
  assert.ok(bodyEl.querySelector('.ag-cli-cwd'));
  assert.ok(bodyEl.querySelector('.ag-cli-launch-btn'));
  assert.ok(bodyEl.querySelector('.ag-cli-cmd-btn'));

  renderer.dispose();
  assert.equal(disposedCss, true);
});
