'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { HOST_DEFAULT_PALETTES, COLOR_SCHEME_PRESETS, MANAGED_CSS_VARS } = require('../src/color-schemes');
const { HISTORY_CHART_STYLES_CSS } = require('../src/history-chart-svg');
const { HEATMAP_STYLES_CSS } = require('../src/heatmap-svg');
const { SHARE_CARD_STYLES_CSS } = require('../src/share-card');

test('usage color schemes and SVG styles enforce WCAG AA text-warn tokens, tabular-nums, focus-visible, and reduced-motion', () => {
  assert.ok(MANAGED_CSS_VARS.includes('--ag-text-warn'));
  assert.equal(HOST_DEFAULT_PALETTES.light.costTextAccent, '#9a5400');
  assert.equal(COLOR_SCHEME_PRESETS.paper.costTextAccent, '#9a5400');
  assert.equal(COLOR_SCHEME_PRESETS['slate-light'].costTextAccent, '#9a5400');

  assert.match(HISTORY_CHART_STYLES_CSS, /\.agy-chart-axis-cost[\s\S]*?--ag-text-warn/);
  assert.match(HISTORY_CHART_STYLES_CSS, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);

  assert.match(HEATMAP_STYLES_CSS, /\.ag-kpi-value[\s\S]*?font-variant-numeric:\s*tabular-nums/);
  assert.match(HEATMAP_STYLES_CSS, /\.switch-pill-btn:focus-visible/);

  assert.match(SHARE_CARD_STYLES_CSS, /\.ag-usage-share-btn:focus-visible/);
  assert.match(SHARE_CARD_STYLES_CSS, /\.ag-usage-share-status\[data-tone="warn"\][\s\S]*?--ag-text-warn/);
  assert.match(SHARE_CARD_STYLES_CSS, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
});
