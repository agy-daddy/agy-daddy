'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMockDocument } = require('../../agy-daddy-host/sdk/mock-harness');
const renderer = require('../src/renderer');

test('quota panel injects responsive/reduced-motion CSS, progressbar ARIA, and refresh error banner', async () => {
  const doc = createMockDocument([]);
  const panelBody = doc.createElement('div');
  let injectedCss = '';
  let renderFn = null;
  let shouldFailRefresh = false;

  const ctx = {
    settings: { get: () => ({}), onChange: () => () => {} },
    styles: {
      inject(css) {
        injectedCss += css;
        return () => {};
      }
    },
    state: { get: async () => null, set: async () => {}, subscribe: () => () => {} },
    schedule: { every: () => () => {}, after: () => () => {} },
    hostDom: {},
    topbar: {
      registerUnit: () => () => {},
      updateUnit: async () => {},
      registerPopover: (def) => {
        renderFn = def.render;
        return { toggle: () => {}, dispose: () => {} };
      }
    },
    bridge: {
      post: async (ep) => {
        if (ep === '/refresh' && shouldFailRefresh) {
          throw new Error('network timeout');
        }
        return {
          pools: [
            {
              title: 'Gemini',
              tightestFraction: 0.75,
              tightestPercentText: '75%',
              fiveHourBucket: { remainingFraction: 0.75, remainingPercentText: '75%', countdownText: '2h 10m' }
            }
          ],
          tightestFraction: 0.75,
          tightestPercentText: '75%'
        };
      }
    }
  };

  await renderer.mount(ctx, { document: doc });
  renderFn(panelBody);

  assert.match(injectedCss, /\.ag-quota-toolbar/);
  assert.match(injectedCss, /flex-wrap:\s*wrap/);
  assert.match(injectedCss, /--ag-text-warn/);
  assert.match(injectedCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);

  const track = panelBody.querySelector('[role="progressbar"]');
  assert.ok(track, 'quota pool bar should expose role="progressbar"');
  assert.equal(track.getAttribute('aria-valuenow'), '75');

  shouldFailRefresh = true;
  const refreshBtn = Array.from(panelBody.querySelectorAll('button')).find((b) => (b.textContent || '').includes('刷新'));
  assert.ok(refreshBtn, 'refresh button should exist');
  refreshBtn.click();
  await new Promise((r) => setTimeout(r, 20));
  const alertEl = panelBody.querySelector('[role="alert"]');
  assert.ok(alertEl, 'failed manual refresh should display an alert banner');
  renderer.dispose();
});
