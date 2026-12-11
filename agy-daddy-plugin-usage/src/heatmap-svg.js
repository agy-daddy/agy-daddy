// @ts-check
'use strict';

const { parseHeatmapCustomLevels } = require('./color-schemes');

const HEAT_LEVEL_VARS = Object.freeze([
  'var(--ag-custom-heat-lvl-0, rgba(113, 113, 122, 0.14))',
  'var(--ag-custom-heat-lvl-1, rgba(113, 113, 122, 0.34))',
  'var(--ag-custom-heat-lvl-2, rgba(113, 113, 122, 0.56))',
  'var(--ag-custom-heat-lvl-3, rgba(113, 113, 122, 0.78))',
  'var(--ag-custom-heat-lvl-4, var(--ag-text-primary, #18181b))'
]);

const HEATMAP_STYLES_CSS = `
.ag-panel[data-agy-popover="agy-daddy.usage:usage-panel"] {
  width: min(1040px, calc(100vw - 24px));
}

.ag-panel[data-agy-popover="agy-daddy.usage:usage-panel"] > .ag-panel-head {
  padding: 9px 14px 9px 16px;
}

.ag-panel[data-agy-popover="agy-daddy.usage:usage-panel"] > .ag-panel-head .ag-panel-title {
  font-size: 15px;
}

.ag-panel[data-agy-popover="agy-daddy.usage:usage-panel"] > .ag-panel-body {
  position: relative;
  gap: 7px;
  padding: 8px 16px 10px;
}

#agy-usage-panel .settings-card-box {
  padding: 8px 12px;
  gap: 6px;
  border-radius: 10px;
}

#agy-usage-panel .ag-card-title {
  font-size: 13px;
  line-height: 1.3;
}

#agy-usage-panel .ag-usage-top-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 10px;
  min-width: 0;
}

.ag-usage-tabs {
  display: inline-flex;
  flex-wrap: wrap;
  width: fit-content;
  max-width: 100%;
  box-sizing: border-box;
  gap: 2px;
}

#agy-usage-panel .ag-usage-tabs .switch-pill-btn {
  padding: 3px 9px;
  font-size: 12.5px;
  line-height: 1.35;
}

#agy-usage-panel .switch-pill-btn:focus-visible {
  outline: 2px solid var(--ag-focus-ring);
  outline-offset: 1px;
}

#agy-usage-panel .ag-usage-toolbar {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  flex: 1 1 auto;
  min-width: 0;
}

#agy-usage-panel .ag-usage-toolbar > .ag-channels-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 5px;
  flex: 1 1 auto;
  min-width: 0;
}

#agy-usage-panel .ag-usage-toolbar .ag-chip {
  padding: 2px 8px;
  font-size: 12px;
}

#agy-usage-panel .ag-usage-toolbar > .ag-btn {
  flex-shrink: 0;
  height: 27px;
  padding: 0 11px;
  font-size: 12.5px;
}

#agy-usage-panel .ag-kpi-grid {
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}

#agy-usage-panel .ag-kpi-cell {
  min-width: 0;
  padding: 7px 12px;
  gap: 2px;
  border-radius: 9px;
}

#agy-usage-panel .ag-kpi-label {
  font-size: 12px;
  line-height: 1.25;
}

#agy-usage-panel .ag-kpi-value {
  font-size: 16.5px;
  font-variant-numeric: tabular-nums;
  line-height: 1.25;
  overflow-wrap: anywhere;
}

#agy-usage-panel .ag-usage-period-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 4px 10px;
  min-width: 0;
}

#agy-usage-panel .ag-usage-period-head > .ag-card-title {
  flex-shrink: 0;
}

#agy-usage-panel .ag-usage-period-grid {
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 7px;
}

#agy-usage-panel .ag-usage-period-grid .ag-panel-mini-cell {
  min-width: 0;
  overflow: hidden;
  padding: 6px 10px;
  gap: 2px;
  border-radius: 8px;
}

#agy-usage-panel .ag-usage-period-grid .ag-panel-mini-cell[data-active-period="true"] {
  outline: 1px solid var(--ag-accent-border);
  background: var(--ag-bg-control);
}

#agy-usage-panel .ag-usage-period-grid .ag-panel-mini-label {
  font-size: 11.5px;
  line-height: 1.25;
}

#agy-usage-panel .ag-usage-period-grid .ag-panel-mini-value {
  font-size: 13.5px;
  font-variant-numeric: tabular-nums;
  line-height: 1.25;
}

#agy-usage-panel .ag-usage-period-grid .ag-muted {
  font-size: 12px;
  line-height: 1.25;
}

#agy-usage-panel .ag-usage-period-grid .ag-panel-mini-cell > span {
  min-width: 0;
  overflow-wrap: anywhere;
}

#agy-usage-panel .ag-usage-roi-banner {
  display: flex;
  flex-direction: row;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 2px 12px;
  flex: 1 1 auto;
  max-width: 100%;
  min-width: 0;
  box-sizing: border-box;
  padding: 3px 10px;
  border-radius: 7px;
  font-size: 12px;
  white-space: normal;
  overflow-wrap: anywhere;
  word-break: break-word;
  line-height: 1.35;
}

#agy-usage-panel .ag-usage-roi-main,
#agy-usage-panel .ag-usage-roi-note {
  display: inline-block;
  max-width: 100%;
  min-width: 0;
  white-space: normal;
  overflow-wrap: anywhere;
}

#agy-usage-panel .ag-usage-roi-note {
  color: var(--ag-text-muted);
}

#agy-usage-panel .ag-usage-wrap-chip {
  display: block;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  box-sizing: border-box;
  padding: 4px 10px;
  border-radius: 7px;
  font-size: 12px;
  white-space: normal;
  overflow-wrap: anywhere;
  word-break: break-word;
  line-height: 1.35;
}

#agy-usage-panel .ag-usage-trend-heat-row {
  display: grid;
  grid-template-columns: minmax(0, 1.48fr) minmax(0, 1fr);
  gap: 8px;
  align-items: stretch;
  min-width: 0;
}

#agy-usage-panel .ag-usage-trend-heat-row[data-single-col="true"] {
  grid-template-columns: minmax(0, 1fr);
}

#agy-usage-panel .ag-usage-heatmap-card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
}

#agy-usage-panel .ag-usage-heatmap-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

#agy-usage-panel .ag-usage-heatmap-legend {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  color: var(--ag-text-muted);
  flex-shrink: 0;
}

#agy-usage-panel .ag-usage-heatmap-swatch {
  display: inline-block;
  width: 9px;
  height: 9px;
  border-radius: 2px;
}

#agy-usage-panel .ag-usage-heatmap-legend-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px;
  border-radius: 6px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--ag-text-muted);
  font-size: 11px;
  cursor: pointer;
}

#agy-usage-panel .ag-usage-heatmap-legend-btn:hover,
#agy-usage-panel .ag-usage-heatmap-legend-btn[aria-expanded="true"] {
  background: var(--ag-bg-control);
  border-color: var(--ag-border-card);
  color: var(--ag-text-primary);
}

#agy-usage-panel .ag-usage-heatmap-legend-btn:focus-visible,
#agy-usage-panel .ag-heat-editor-swatch:focus-visible,
#agy-usage-panel .ag-heat-editor-btn:focus-visible,
#agy-usage-panel .ag-color-picker-preset-dot:focus-visible,
#agy-usage-panel .ag-color-picker-btn:focus-visible {
  outline: 2px solid var(--ag-focus-ring);
  outline-offset: 1px;
}

#agy-usage-panel .ag-usage-source-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 10px;
  min-width: 0;
}

#agy-usage-panel .ag-usage-source-left {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
}

#agy-usage-panel .ag-usage-source-label {
  font-size: 12px;
  color: var(--ag-text-muted);
}

#agy-usage-panel .ag-usage-source-tabs .switch-pill-btn {
  padding: 2px 8px;
  font-size: 12px;
  line-height: 1.35;
}

#agy-usage-panel .ag-usage-ssh-sync-chip {
  font-size: 11.5px;
  padding: 2px 8px;
  border-radius: 6px;
}

#agy-usage-panel .ag-heat-editor-drawer {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--ag-bg-subcard);
  border: 1px solid var(--ag-border-card);
  min-width: 0;
}

#agy-usage-panel .ag-heat-editor-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--ag-text-primary);
}

#agy-usage-panel .ag-heat-editor-levels {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

#agy-usage-panel .ag-heat-editor-slot {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 7px;
  border-radius: 6px;
  border: 1px solid var(--ag-border-card);
  background: var(--ag-bg-control);
  color: var(--ag-text-secondary);
  font-size: 11.5px;
  cursor: pointer;
}

#agy-usage-panel .ag-heat-editor-slot[data-active="true"] {
  border-color: var(--ag-accent-border);
  background: var(--ag-bg-segmented-active);
  color: var(--ag-text-primary);
}

#agy-usage-panel .ag-heat-editor-swatch {
  display: inline-block;
  width: 13px;
  height: 13px;
  border-radius: 3px;
  border: 1px solid var(--ag-border-card);
  flex-shrink: 0;
}

#agy-usage-panel .ag-heat-editor-range {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px;
}

#agy-usage-panel .ag-heat-editor-range-ends {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

#agy-usage-panel .ag-heat-editor-actions {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

#agy-usage-panel .ag-heat-editor-btn,
#agy-usage-panel .ag-color-picker-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 26px;
  padding: 0 9px;
  border-radius: 6px;
  border: 1px solid var(--ag-border-card);
  background: var(--ag-bg-control);
  color: var(--ag-text-primary);
  font-size: 11.5px;
  cursor: pointer;
  white-space: nowrap;
}

#agy-usage-panel .ag-heat-editor-btn:hover,
#agy-usage-panel .ag-color-picker-btn:hover {
  background: var(--ag-bg-control-hover);
}

#agy-usage-panel .ag-color-picker-popover {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border-radius: 9px;
  background: var(--ag-bg-panel);
  border: 1px solid var(--ag-border-panel);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
  width: min(260px, 100%);
  box-sizing: border-box;
}

#agy-usage-panel .ag-color-picker-sv {
  position: relative;
  width: 100%;
  height: 112px;
  border-radius: 6px;
  border: 1px solid var(--ag-border-card);
  cursor: crosshair;
  overflow: hidden;
  user-select: none;
  touch-action: none;
}

#agy-usage-panel .ag-color-picker-sv-white {
  position: absolute;
  inset: 0;
  background: linear-gradient(to right, #ffffff, rgba(255, 255, 255, 0));
}

#agy-usage-panel .ag-color-picker-sv-black {
  position: absolute;
  inset: 0;
  background: linear-gradient(to top, #000000, rgba(0, 0, 0, 0));
}

#agy-usage-panel .ag-color-picker-sv-thumb {
  position: absolute;
  width: 12px;
  height: 12px;
  border-radius: 999px;
  border: 2px solid #ffffff;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.55);
  transform: translate(-50%, -50%);
  pointer-events: none;
}

#agy-usage-panel .ag-color-picker-hue {
  position: relative;
  width: 100%;
  height: 12px;
  border-radius: 999px;
  background: linear-gradient(to right, #ff0000, #ffff00, #00ff00, #00ffff, #0000ff, #ff00ff, #ff0000);
  border: 1px solid var(--ag-border-card);
  cursor: pointer;
  user-select: none;
  touch-action: none;
}

#agy-usage-panel .ag-color-picker-hue-thumb {
  position: absolute;
  top: 50%;
  width: 12px;
  height: 12px;
  border-radius: 999px;
  background: #ffffff;
  border: 2px solid #18181b;
  transform: translate(-50%, -50%);
  pointer-events: none;
}

#agy-usage-panel .ag-color-picker-hex-row {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}

#agy-usage-panel .ag-color-picker-hex-input {
  flex: 1 1 auto;
  min-width: 0;
  height: 26px;
  padding: 0 7px;
  border-radius: 6px;
  border: 1px solid var(--ag-border-card);
  background: var(--ag-bg-subcard);
  color: var(--ag-text-primary);
  font-size: 12px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  box-sizing: border-box;
}

#agy-usage-panel .ag-color-picker-presets {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
}

#agy-usage-panel .ag-color-picker-preset-dot {
  width: 16px;
  height: 16px;
  padding: 0;
  border-radius: 4px;
  border: 1px solid var(--ag-border-card);
  cursor: pointer;
}

#agy-usage-panel .ag-color-picker-error {
  font-size: 11px;
  color: var(--ag-text-warn);
}

.ag-heatmap-box {
  width: 100%;
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow-x: auto;
  padding: 10px 8px;
  border-radius: 8px;
  background: var(--ag-bg-subcard);
  border: none;
  box-sizing: border-box;
}

.ag-heatmap-box svg {
  display: block;
  width: 100%;
  height: auto;
}

#agy-usage-panel .ag-usage-heatmap-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11.5px;
  color: var(--ag-text-muted);
  font-variant-numeric: tabular-nums;
}

#agy-usage-panel .ag-usage-models-card {
  gap: 6px;
  min-width: 0;
}

#agy-usage-panel .ag-usage-models-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 5px 18px;
  min-width: 0;
}

#agy-usage-panel .ag-usage-models-card .ag-bar-row {
  gap: 3px;
  min-width: 0;
}

#agy-usage-panel .ag-usage-models-card .ag-progress-track {
  height: 5px;
}

#agy-usage-panel .ag-usage-models-card .ag-progress-fill {
  background: var(--ag-custom-token-accent, var(--ag-text-primary));
}

#agy-usage-panel .ag-usage-model-meta {
  gap: 8px;
  min-width: 0;
  font-size: 12px;
  line-height: 1.3;
}

#agy-usage-panel .ag-usage-model-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

#agy-usage-panel .ag-usage-model-stat {
  flex-shrink: 0;
  white-space: nowrap;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

@media (max-width: 900px) {
  #agy-usage-panel .ag-usage-trend-heat-row {
    grid-template-columns: minmax(0, 1fr);
  }

  #agy-usage-panel .ag-usage-models-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 720px) {
  #agy-usage-panel .ag-kpi-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  #agy-usage-panel .ag-usage-period-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

:host([data-agy-compact-viewport="true"]) .ag-panel[data-agy-popover="agy-daddy.usage:usage-panel"] > .ag-panel-head {
  padding: 9px 12px;
}

:host([data-agy-compact-viewport="true"]) .ag-panel[data-agy-popover="agy-daddy.usage:usage-panel"] > .ag-panel-body {
  padding: 8px 10px 10px;
}

:host([data-agy-compact-viewport="true"]) #agy-usage-panel .ag-usage-period-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

:host([data-agy-compact-viewport="true"]) #agy-usage-panel .ag-usage-heatmap-head,
:host([data-agy-compact-viewport="true"]) #agy-usage-panel .ag-usage-heatmap-summary {
  flex-wrap: wrap;
}

:host([data-agy-compact-viewport="true"]) #agy-usage-panel .ag-usage-tabs .switch-pill-btn,
:host([data-agy-short-viewport="true"]) #agy-usage-panel .ag-usage-tabs .switch-pill-btn,
:host([data-agy-compact-viewport="true"]) #agy-usage-panel .ag-usage-source-tabs .switch-pill-btn,
:host([data-agy-short-viewport="true"]) #agy-usage-panel .ag-usage-source-tabs .switch-pill-btn,
:host([data-agy-compact-viewport="true"]) #agy-usage-panel .ag-heat-editor-btn,
:host([data-agy-short-viewport="true"]) #agy-usage-panel .ag-heat-editor-btn,
:host([data-agy-compact-viewport="true"]) #agy-usage-panel .ag-usage-toolbar > .ag-btn,
:host([data-agy-short-viewport="true"]) #agy-usage-panel .ag-usage-toolbar > .ag-btn {
  min-height: 32px;
  height: auto;
}

:host([data-agy-compact-viewport="true"]) #agy-usage-panel .ag-usage-toolbar {
  justify-content: flex-start;
}

:host([data-agy-compact-viewport="true"]) #agy-usage-panel .ag-usage-toolbar > .ag-channels-row {
  justify-content: flex-start;
}
`.trim();

function renderHeatmapSvg(heatmapData = {}, options = {}) {
  const weeks = Number(heatmapData.weeks) > 0 ? Number(heatmapData.weeks) : 52;
  const days = Array.isArray(heatmapData.days) ? heatmapData.days : [];
  const cell = Number(options.cellSize) > 0 ? Number(options.cellSize) : 10;
  const gap = Number(options.gap) >= 0 ? Number(options.gap) : 2;
  const step = cell + gap;
  const width = weeks * step - gap;
  const height = 7 * step - gap;
  const customLevels = parseHeatmapCustomLevels(options.customHeatLevels);

  const rects = [];
  for (let idx = 0; idx < days.length; idx++) {
    const d = days[idx] || {};
    const w = Math.floor(idx / 7);
    const row = idx % 7;
    if (w >= weeks) break;
    const x = w * step;
    const y = row * step;
    const lvl = Math.max(0, Math.min(4, Number(d.level) || 0));
    const fill = customLevels?.[lvl]
      ? `var(--ag-custom-heat-lvl-${lvl}, ${customLevels[lvl]})`
      : HEAT_LEVEL_VARS[lvl];
    const dateAttr = d.date ? ` data-date="${String(d.date).replace(/"/g, '')}"` : '';
    const tokAttr = ` data-tokens="${Number(d.tokens) || 0}"`;
    rects.push(`<rect x="${x}" y="${y}" width="${cell}" height="${cell}" rx="2" fill="${fill}"${dateAttr}${tokAttr}/>`);
  }

  return `<svg class="agy-heatmap-svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" data-weeks="${weeks}" data-days="${days.length}" role="img" aria-label="52-week usage heatmap">${rects.join('')}</svg>`;
}

module.exports = {
  HEAT_LEVEL_VARS,
  HEATMAP_STYLES_CSS,
  renderHeatmapSvg
};
