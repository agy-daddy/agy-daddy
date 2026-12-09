'use strict';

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

  const rects = [];
  for (let idx = 0; idx < days.length; idx++) {
    const d = days[idx] || {};
    const w = Math.floor(idx / 7);
    const row = idx % 7;
    if (w >= weeks) break;
    const x = w * step;
    const y = row * step;
    const lvl = Math.max(0, Math.min(4, Number(d.level) || 0));
    const fill = HEAT_LEVEL_VARS[lvl];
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
