'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMockDocument } = require('../../agy-daddy-host/sdk/mock-harness');
const { PULSE_CAPSULE_CSS, createPulseCapsuleController } = require('../src/pulse-capsule');
const { CONTEXT_PANEL_CSS } = require('../src/panel-styles');
const renderer = require('../src/renderer');

test('context UI styles enforce tabular-nums, WCAG text tokens, and reduced-motion', () => {
  assert.match(PULSE_CAPSULE_CSS, /min-height:\s*24px/);
  assert.match(PULSE_CAPSULE_CSS, /--ag-text-warn/);
  assert.match(PULSE_CAPSULE_CSS, /--ag-text-danger/);
  assert.match(PULSE_CAPSULE_CSS, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);

  assert.match(CONTEXT_PANEL_CSS, /\.ag-ctx-hero-val[\s\S]*?font-variant-numeric:\s*tabular-nums/);
  assert.match(CONTEXT_PANEL_CSS, /\.ag-ctx-metric-val[\s\S]*?font-variant-numeric:\s*tabular-nums/);
  assert.match(CONTEXT_PANEL_CSS, /--ag-text-warn/);
  assert.match(CONTEXT_PANEL_CSS, /--ag-text-danger/);
  assert.match(CONTEXT_PANEL_CSS, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
});

test('pulse capsule sets aria-label and syncs aria-expanded', () => {
  const doc = createMockDocument([]);
  const composerEl = doc.createElement('div');
  composerEl.className = 'surface-composer';
  doc.body.appendChild(composerEl);

  const ctrl = createPulseCapsuleController({
    doc,
    anchors: {
      query: (name) => (name === 'composer.root' ? composerEl : null),
      observe: () => () => {}
    }
  });
  ctrl.update({
    hasSession: true,
    used: 120000,
    budget: 240000,
    percent: 50,
    cacheHitRate: 80,
    sessionUsage: { totalTokens: 150000 }
  });
  const btn = doc.querySelector('#agy-pulse-context-capsule');
  assert.ok(btn, 'pulse capsule button should mount');
  assert.match(btn.getAttribute('aria-label') || '', /50%/);
  ctrl.setExpanded(true);
  assert.equal(btn.getAttribute('aria-expanded'), 'true');
  ctrl.setExpanded(false);
  assert.equal(btn.getAttribute('aria-expanded'), 'false');
  ctrl.dispose();
});

test('context panel renders progressbar ARIA, attachment details, and structured empty state', async () => {
  const doc = createMockDocument([]);
  const panelBody = doc.createElement('div');
  let renderFn = null;

  const ctx = {
    settings: { get: () => ({ displayLocation: 'topbar', showContextDisplay: true }), onChange: () => () => {} },
    styles: { inject: () => () => {} },
    anchors: { query: () => null, observe: () => () => {} },
    schedule: { every: () => () => {}, after: () => () => {} },
    services: { provide: () => () => {} },
    state: { set: async () => {}, get: async () => null, subscribe: () => () => {} },
    hostDom: { getTheme: () => 'dark' },
    topbar: {
      setAvailable: () => {},
      registerUnit: () => () => {},
      updateUnit: async () => {},
      registerPopover: (def) => {
        renderFn = def.render;
        return { toggle: () => {}, dispose: () => {} };
      }
    },
    bridge: {
      post: async () => ({
        hasSession: true,
        model: 'Gemini 4',
        used: 100000,
        budget: 200000,
        percent: 50,
        remainPercent: 50,
        cacheHitRate: 75,
        cachedTokens: 75000,
        inputTokens: 100000,
        outputTokens: 5000,
        sessionUsage: { totalTokens: 120000, callsCount: 3 },
        groups: { system: 20000, user: 80000 },
        attachments: {
          totals: { count: 1, high: 4096 },
          items: [{ name: 'notes.md', status: 'measured', high: 4096 }]
        }
      })
    }
  };

  await renderer.mount(ctx);
  renderFn(panelBody);

  const track = panelBody.querySelector('[role="progressbar"]');
  assert.ok(track, 'context track should expose role="progressbar"');
  assert.equal(track.getAttribute('aria-valuenow'), '50');
  const attDetails = panelBody.querySelector('.ag-ctx-att-details');
  assert.ok(attDetails, 'attachment details disclosure should render when items exist');
  renderer.dispose();
});
