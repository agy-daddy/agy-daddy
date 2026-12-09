'use strict';

const MONTH_SHORT_EN = Object.freeze([
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
]);

const HISTORY_CHART_STYLES_CSS = `
#agy-usage-panel .ag-usage-history-card {
  gap: 5px;
  min-width: 0;
}

#agy-usage-panel .ag-usage-history-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 4px 8px;
  min-width: 0;
}

#agy-usage-panel .ag-usage-history-title-wrap {
  display: inline-flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px 6px;
  min-width: 0;
}

#agy-usage-panel .ag-usage-history-sub {
  font-size: 11.5px;
  color: var(--ag-text-muted);
  white-space: normal;
  overflow-wrap: anywhere;
  min-width: 0;
}

#agy-usage-panel .ag-usage-history-tabs {
  display: inline-flex;
  flex-wrap: wrap;
  width: fit-content;
  max-width: 100%;
  box-sizing: border-box;
  gap: 2px;
}

#agy-usage-panel .ag-usage-history-tabs .switch-pill-btn {
  padding: 2px 8px;
  font-size: 12px;
  line-height: 1.3;
}

#agy-usage-panel .ag-usage-history-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 4px 10px;
  font-size: 11.5px;
  color: var(--ag-text-muted);
}

#agy-usage-panel .ag-usage-chart-legend {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

#agy-usage-panel .ag-usage-legend-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}

#agy-usage-panel .ag-usage-legend-bar {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 2px;
  background: var(--ag-custom-token-accent, var(--ag-text-primary, #a78bfa));
  opacity: 0.65;
}

#agy-usage-panel .ag-usage-legend-line {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 12px;
  height: 8px;
}

#agy-usage-panel .ag-usage-legend-line::before {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  top: 50%;
  height: 1.8px;
  margin-top: -0.9px;
  border-radius: 1px;
  background: var(--ag-ring-warn, #f59e0b);
}

#agy-usage-panel .ag-usage-legend-line::after {
  content: '';
  position: relative;
  width: 4.5px;
  height: 4.5px;
  border-radius: 999px;
  background: var(--ag-bg-card, #191919);
  border: 1.5px solid var(--ag-ring-warn, #f59e0b);
  box-sizing: border-box;
}

#agy-usage-panel .ag-usage-history-totals {
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

#agy-usage-panel .ag-usage-history-body {
  display: grid;
  grid-template-columns: minmax(0, 1.24fr) minmax(0, 1fr);
  gap: 8px;
  align-items: stretch;
  min-width: 0;
}

#agy-usage-panel .ag-usage-chart-wrap {
  position: relative;
  width: 100%;
  min-width: 0;
  display: flex;
  align-items: center;
  padding: 5px 5px 3px;
  border-radius: 8px;
  background: var(--ag-bg-subcard);
  box-sizing: border-box;
}

#agy-usage-panel .ag-usage-chart-stage {
  width: 100%;
  min-width: 0;
  overflow-x: auto;
}

#agy-usage-panel .ag-usage-chart-stage svg {
  display: block;
  width: 100%;
  height: auto;
  overflow: visible;
}

#agy-usage-panel .agy-chart-grid {
  stroke: var(--ag-border-card, rgba(161, 161, 170, 0.22));
  stroke-width: 1;
  stroke-dasharray: 2 3;
}

#agy-usage-panel .agy-chart-baseline {
  stroke: var(--ag-border-card, rgba(161, 161, 170, 0.34));
  stroke-width: 1;
}

#agy-usage-panel .agy-chart-axis-text {
  font-size: 10.5px;
  fill: var(--ag-text-muted, #8e8e98);
  font-variant-numeric: tabular-nums;
}

#agy-usage-panel .agy-chart-axis-cost {
  font-size: 10.5px;
  fill: var(--ag-text-warn, #9a5400);
  opacity: 1;
  font-variant-numeric: tabular-nums;
}

#agy-usage-panel .agy-chart-bar {
  fill: var(--ag-custom-token-accent, var(--ag-text-primary, #a78bfa));
  fill-opacity: 0.34;
  transition: fill-opacity 120ms ease;
}

#agy-usage-panel .agy-chart-bar-current {
  fill-opacity: 0.66;
}

#agy-usage-panel .agy-chart-bar.is-active {
  fill-opacity: 0.88;
}

#agy-usage-panel .agy-chart-line {
  fill: none;
  stroke: var(--ag-ring-warn, #f59e0b);
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}

#agy-usage-panel .agy-chart-dot {
  fill: var(--ag-bg-card, #191919);
  stroke: var(--ag-ring-warn, #f59e0b);
  stroke-width: 1.7;
  transition: r 120ms ease, fill 120ms ease;
}

#agy-usage-panel .agy-chart-dot-current {
  fill: var(--ag-ring-warn, #f59e0b);
}

#agy-usage-panel .agy-chart-dot.is-active {
  fill: var(--ag-ring-warn, #f59e0b);
  stroke: var(--ag-bg-panel, #101010);
  stroke-width: 1.8;
}

#agy-usage-panel .agy-chart-guide {
  stroke: var(--ag-text-muted, #8e8e98);
  stroke-width: 1;
  stroke-dasharray: 2 2;
  opacity: 0;
  pointer-events: none;
  transition: opacity 100ms ease;
}

@media (prefers-reduced-motion: reduce) {
  #agy-usage-panel .agy-chart-bar,
  #agy-usage-panel .agy-chart-dot,
  #agy-usage-panel .agy-chart-guide {
    transition: none;
  }
}

#agy-usage-panel .agy-chart-guide.is-active {
  opacity: 0.55;
}

#agy-usage-panel .agy-chart-hit {
  fill: transparent;
  cursor: pointer;
}

#agy-usage-panel .agy-chart-empty-text {
  font-size: 12px;
  fill: var(--ag-text-muted, #8e8e98);
}

#agy-usage-panel .ag-usage-chart-tooltip {
  position: absolute;
  top: 6px;
  left: 8px;
  z-index: 4;
  max-width: calc(100% - 16px);
  padding: 6px 9px;
  border-radius: 8px;
  background: var(--ag-bg-panel, #101010);
  border: 1px solid var(--ag-border-card, rgba(255, 255, 255, 0.14));
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.28);
  pointer-events: none;
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 11.5px;
  line-height: 1.38;
  color: var(--ag-text-primary);
  font-variant-numeric: tabular-nums;
}

#agy-usage-panel .ag-usage-chart-tooltip[data-align="right"] {
  left: auto;
  right: 8px;
}

#agy-usage-panel .ag-usage-tooltip-title {
  font-weight: 600;
  color: var(--ag-text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

#agy-usage-panel .ag-usage-tooltip-line {
  color: var(--ag-text-secondary);
  white-space: nowrap;
}

#agy-usage-panel .ag-usage-history-list {
  display: flex;
  flex-direction: column;
  gap: 1px;
  max-height: 132px;
  overflow-y: auto;
  scrollbar-width: thin;
  min-width: 0;
}

#agy-usage-panel .ag-usage-history-header,
#agy-usage-panel .ag-usage-history-row {
  display: grid;
  grid-template-columns: minmax(0, 1.32fr) minmax(0, 0.84fr) minmax(0, 0.56fr) minmax(0, 0.88fr);
  align-items: center;
  gap: 5px;
  padding: 2.5px 6px;
  border-radius: 5px;
  font-size: 12px;
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
}

#agy-usage-panel .ag-usage-history-header {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--ag-text-muted);
  padding-bottom: 2px;
}

#agy-usage-panel .ag-usage-history-row {
  cursor: pointer;
  color: var(--ag-text-secondary);
  transition: background-color 110ms ease, color 110ms ease;
}

#agy-usage-panel .ag-usage-history-row:hover,
#agy-usage-panel .ag-usage-history-row[data-active="true"] {
  background: var(--ag-bg-control);
  color: var(--ag-text-primary);
}

#agy-usage-panel .ag-usage-history-row[data-is-current="true"] .ag-usage-history-period {
  color: var(--ag-text-primary);
  font-weight: 600;
}

#agy-usage-panel .ag-usage-history-period {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

#agy-usage-panel .ag-usage-history-tag {
  flex-shrink: 0;
  font-size: 10.5px;
  font-weight: 500;
  padding: 0 4px;
  border-radius: 4px;
  background: var(--ag-bg-subtle-pill);
  color: var(--ag-text-primary);
}

@media (max-width: 720px) {
  #agy-usage-panel .ag-usage-history-body {
    grid-template-columns: minmax(0, 1fr);
  }
}

:host([data-agy-compact-viewport="true"]) #agy-usage-panel .ag-usage-history-body {
  grid-template-columns: minmax(0, 1fr);
}

:host([data-agy-compact-viewport="true"]) #agy-usage-panel .ag-usage-history-tabs .switch-pill-btn,
:host([data-agy-short-viewport="true"]) #agy-usage-panel .ag-usage-history-tabs .switch-pill-btn {
  min-height: 32px;
  padding: 4px 10px;
}

:host([data-agy-compact-viewport="true"]) #agy-usage-panel .ag-usage-history-row,
:host([data-agy-short-viewport="true"]) #agy-usage-panel .ag-usage-history-row {
  min-height: 32px;
}

:host([data-agy-compact-viewport="true"]) #agy-usage-panel .ag-usage-history-totals {
  white-space: normal;
  overflow-wrap: anywhere;
}

:host([data-agy-compact-viewport="true"]) #agy-usage-panel .ag-usage-tooltip-line {
  white-space: normal;
  overflow-wrap: anywhere;
}

#agy-usage-panel .ag-usage-history-num {
  text-align: right;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

#agy-usage-panel .ag-usage-history-cost {
  text-align: right;
  white-space: nowrap;
  color: var(--ag-text-primary);
}
`.trim();

function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function computeNiceAxisMax(maxValue) {
  const raw = Number(maxValue);
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  const exp = Math.floor(Math.log10(raw));
  const mag = Math.pow(10, exp);
  const norm = raw / mag;
  let mult = 10;
  if (norm <= 1) mult = 1;
  else if (norm <= 1.2) mult = 1.2;
  else if (norm <= 1.5) mult = 1.5;
  else if (norm <= 2) mult = 2;
  else if (norm <= 2.5) mult = 2.5;
  else if (norm <= 3) mult = 3;
  else if (norm <= 4) mult = 4;
  else if (norm <= 5) mult = 5;
  else if (norm <= 6) mult = 6;
  else if (norm <= 8) mult = 8;
  return Number((mult * mag).toPrecision(12));
}

function formatAxisTokensTick(v) {
  const num = Math.max(0, Number(v) || 0);
  if (num === 0) return '0';
  if (num >= 1e9) return `${Number((num / 1e9).toFixed(1))}B`;
  if (num >= 1e6) return `${Number((num / 1e6).toFixed(1))}M`;
  if (num >= 1e3) return `${Number((num / 1e3).toFixed(1))}k`;
  return String(Math.round(num));
}

function formatAxisCostTick(value, currencySymbol = '$') {
  const num = Math.max(0, Number(value) || 0);
  if (num === 0) return `${currencySymbol}0`;
  if (num >= 1e6) return `${currencySymbol}${Number((num / 1e6).toFixed(1))}M`;
  if (num >= 1e3) return `${currencySymbol}${Number((num / 1e3).toFixed(1))}k`;
  if (num >= 10) return `${currencySymbol}${Number(num.toFixed(1))}`;
  if (num >= 1) return `${currencySymbol}${Number(num.toFixed(2))}`;
  return `${currencySymbol}${Number(num.toFixed(3))}`;
}

function formatAxisBucketLabel(item, dimension, locale = 'zh-CN') {
  const raw = String(item?.shortLabel || item?.label || item?.key || '');
  const isZh = !locale || String(locale).toLowerCase().startsWith('zh');
  if (dimension === 'monthly' && !isZh) {
    const mMatch = /^(\d{2})月$/.exec(raw);
    if (mMatch) {
      const mIdx = Number(mMatch[1]) - 1;
      if (mIdx >= 0 && mIdx < 12) return MONTH_SHORT_EN[mIdx];
    }
  }
  return raw;
}

function renderHistoryComboChartSvg(series = {}, options = {}) {
  const items = Array.isArray(series?.items) ? series.items : [];
  const count = items.length;
  const dimension = String(series?.dimension || 'daily');
  const currency = options.currency === 'CNY' ? 'CNY' : 'USD';
  const rate = Number(options.exchangeRate) > 0 ? Number(options.exchangeRate) : 1;
  const currencySymbol = options.currencySymbol || (currency === 'CNY' ? '¥' : '$');
  const locale = options.locale || 'zh-CN';
  const activeIdx = Number.isInteger(options.activeIndex) ? options.activeIndex : -1;
  const emptyText = options.emptyText || (String(locale).toLowerCase().startsWith('zh')
    ? '当前维度历史窗口内暂无记录'
    : 'No usage recorded in this lookback window');

  const width = Number(options.width) > 0 ? Number(options.width) : 340;
  const height = Number(options.height) > 0 ? Number(options.height) : 172;
  const padLeft = 42;
  const padRight = 44;
  const padTop = 14;
  const padBottom = 26;
  const plotW = Math.max(80, width - padLeft - padRight);
  const plotH = Math.max(60, height - padTop - padBottom);
  const plotBottom = padTop + plotH;

  const tokenVals = items.map((it) => Math.max(0, Number(it?.totalTokens) || 0));
  const costVals = items.map((it) => Math.max(0, (Number(it?.totalUsd) || 0) * rate));
  const rawMaxTokens = tokenVals.length ? Math.max(...tokenVals) : 0;
  const rawMaxCost = costVals.length ? Math.max(...costVals) : 0;
  const niceTokenMax = computeNiceAxisMax(rawMaxTokens);
  const niceCostMax = computeNiceAxisMax(rawMaxCost);

  const parts = [];

  // 1. 水平网格线与左右双 Y 轴刻度（0%, 50%, 100%）
  const gridLevels = [0, 0.5, 1];
  for (const frac of gridLevels) {
    const y = Number((plotBottom - frac * plotH).toFixed(2));
    const lineCls = frac === 0 ? 'agy-chart-baseline' : 'agy-chart-grid';
    parts.push(`<line class="${lineCls}" x1="${padLeft}" y1="${y}" x2="${padLeft + plotW}" y2="${y}"/>`);

    const tokTickVal = niceTokenMax * frac;
    const costTickVal = niceCostMax * frac;
    if (frac === 0 || niceTokenMax > 0) {
      parts.push(
        `<text class="agy-chart-axis-text" x="${padLeft - 5}" y="${Number((y + 3).toFixed(2))}" text-anchor="end">${escapeXml(formatAxisTokensTick(tokTickVal))}</text>`
      );
    }
    if (frac === 0 || niceCostMax > 0) {
      parts.push(
        `<text class="agy-chart-axis-cost" x="${padLeft + plotW + 5}" y="${Number((y + 3).toFixed(2))}" text-anchor="start">${escapeXml(formatAxisCostTick(costTickVal, currencySymbol))}</text>`
      );
    }
  }

  if (count > 0) {
    const slotW = plotW / count;
    const barW = Math.max(8, Math.min(24, Number((slotW * 0.56).toFixed(2))));
    const guides = [];
    const bars = [];
    const lineCoords = [];
    const dots = [];
    const xLabels = [];
    const hits = [];

    for (let i = 0; i < count; i++) {
      const it = items[i] || {};
      const tok = tokenVals[i];
      const cost = costVals[i];
      const cx = Number((padLeft + (i + 0.5) * slotW).toFixed(2));
      const bx = Number((cx - barW / 2).toFixed(2));
      const isCurrent = Boolean(it.isCurrent);
      const isActive = i === activeIdx;

      guides.push(
        `<line class="agy-chart-guide${isActive ? ' is-active' : ''}" x1="${cx}" y1="${padTop}" x2="${cx}" y2="${plotBottom}" data-history-idx="${i}"/>`
      );

      let bh = 0;
      let by = plotBottom;
      if (tok > 0 && niceTokenMax > 0) {
        bh = Number(Math.max(2.5, Math.min(plotH, (tok / niceTokenMax) * plotH)).toFixed(2));
        by = Number((plotBottom - bh).toFixed(2));
      }
      const barCls = [
        'agy-chart-bar',
        isCurrent ? 'agy-chart-bar-current' : '',
        tok === 0 ? 'agy-chart-bar-zero' : '',
        isActive ? 'is-active' : ''
      ].filter(Boolean).join(' ');
      bars.push(
        `<rect class="${barCls}" x="${bx}" y="${by}" width="${barW}" height="${bh}" rx="2.5" data-history-idx="${i}" data-key="${escapeXml(it.key || '')}" data-tokens="${tok}"/>`
      );

      const cy = niceCostMax > 0
        ? Number((plotBottom - Math.max(0, Math.min(plotH, (cost / niceCostMax) * plotH))).toFixed(2))
        : plotBottom;
      lineCoords.push(`${i === 0 ? 'M' : 'L'}${cx} ${cy}`);

      const dotCls = [
        'agy-chart-dot',
        isCurrent ? 'agy-chart-dot-current' : '',
        isActive ? 'is-active' : ''
      ].filter(Boolean).join(' ');
      const dotR = isActive ? '4' : '2.8';
      dots.push(
        `<circle class="${dotCls}" cx="${cx}" cy="${cy}" r="${dotR}" data-history-idx="${i}" data-cost="${Number(cost.toFixed(4))}"/>`
      );

      const showXLabel = count <= 8 || i % 2 === 1 || i === count - 1;
      if (showXLabel) {
        const axisText = formatAxisBucketLabel(it, dimension, locale);
        xLabels.push(
          `<text class="agy-chart-axis-text" x="${cx}" y="${height - 8}" text-anchor="middle">${escapeXml(axisText)}</text>`
        );
      }

      const hitX = Number((padLeft + i * slotW).toFixed(2));
      const hitW = Number(slotW.toFixed(2));
      const titleText = `${it.rangeText || it.label || it.key || ''} · ${formatAxisTokensTick(tok)} Tokens · ${formatAxisCostTick(cost, currencySymbol)} · ${Number(it.callsCount) || 0}`;
      hits.push(
        `<rect class="agy-chart-hit" x="${hitX}" y="${padTop}" width="${hitW}" height="${plotH}" data-history-idx="${i}" data-key="${escapeXml(it.key || '')}" data-tokens="${tok}" data-cost="${Number(cost.toFixed(4))}"><title>${escapeXml(titleText)}</title></rect>`
      );
    }

    parts.push(...guides);
    parts.push(...bars);
    if (lineCoords.length > 0) {
      parts.push(`<path class="agy-chart-line" d="${lineCoords.join(' ')}"/>`);
    }
    parts.push(...dots);
    parts.push(...xLabels);
    parts.push(...hits);
  }

  if (rawMaxTokens === 0 && rawMaxCost === 0) {
    const midX = Number((padLeft + plotW / 2).toFixed(2));
    const midY = Number((padTop + plotH / 2).toFixed(2));
    parts.push(`<text class="agy-chart-empty-text" x="${midX}" y="${midY}" text-anchor="middle">${escapeXml(emptyText)}</text>`);
  }

  const ariaLabel = `${dimension} history combo chart (${count} periods)`;
  return `<svg class="agy-history-chart-svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" data-dimension="${escapeXml(dimension)}" data-count="${count}" data-currency="${escapeXml(currency)}" role="img" aria-label="${escapeXml(ariaLabel)}">${parts.join('')}</svg>`;
}

module.exports = {
  HISTORY_CHART_STYLES_CSS,
  computeNiceAxisMax,
  formatAxisTokensTick,
  formatAxisCostTick,
  formatAxisBucketLabel,
  renderHistoryComboChartSvg
};
