'use strict';

const {
  computeNiceAxisMax,
  formatAxisTokensTick,
  formatAxisCostTick,
  formatAxisBucketLabel
} = require('./history-chart-svg');
const {
  HOST_DEFAULT_PALETTES,
  COLOR_SCHEME_PRESETS,
  normalizeColorScheme
} = require('./color-schemes');

const SHARE_CARD_WIDTH = 1040;
const SHARE_CARD_HEIGHT = 710;

const SHARE_CARD_STYLES_CSS = `
#agy-usage-panel .ag-usage-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-top: 7px;
  margin-top: 1px;
  border-top: 1px solid var(--ag-border-card);
  flex-shrink: 0;
}

#agy-usage-panel .ag-usage-footer-info {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-size: 12.5px;
  color: var(--ag-text-muted);
}

#agy-usage-panel .ag-usage-footer-hint {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

#agy-usage-panel .ag-usage-footer-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

#agy-usage-panel .ag-usage-share-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 30px;
  padding: 0 14px;
  border-radius: 999px;
  border: 1px solid var(--ag-accent-border);
  background: var(--ag-primary-bg);
  color: var(--ag-primary-fg);
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: opacity 140ms var(--ag-ease-out), transform 140ms var(--ag-ease-out);
}

#agy-usage-panel .ag-usage-share-btn:hover:not([disabled]) {
  opacity: 0.9;
}

#agy-usage-panel .ag-usage-share-btn:focus-visible {
  outline: 2px solid var(--ag-focus-ring);
  outline-offset: 2px;
}

#agy-usage-panel .ag-usage-share-btn[disabled] {
  opacity: 0.55;
  cursor: not-allowed;
}

#agy-usage-panel[data-share-open="true"] {
  overflow: hidden;
}

#agy-usage-panel .ag-usage-share-overlay {
  position: absolute;
  inset: 0;
  z-index: 20;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 16px 12px;
  background: var(--ag-bg-panel);
  box-sizing: border-box;
}

#agy-usage-panel .ag-usage-share-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-shrink: 0;
}

#agy-usage-panel .ag-usage-share-title-group {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

#agy-usage-panel .ag-usage-share-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--ag-text-primary);
}

#agy-usage-panel .ag-usage-share-head-controls {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

#agy-usage-panel .ag-usage-share-stage {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 8px;
  border-radius: 10px;
  background: var(--ag-bg-subcard);
  border: 1px solid var(--ag-border-card);
  overflow: hidden;
  box-sizing: border-box;
}

#agy-usage-panel .ag-usage-share-preview-img {
  display: block;
  max-width: 100%;
  max-height: 100%;
  width: auto;
  height: auto;
  border-radius: 8px;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.24);
  object-fit: contain;
}

#agy-usage-panel .ag-usage-share-preview-svg {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
}

#agy-usage-panel .ag-usage-share-preview-svg svg {
  display: block;
  max-width: 100%;
  max-height: 100%;
  width: auto;
  height: auto;
  border-radius: 8px;
}

#agy-usage-panel .ag-usage-share-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-shrink: 0;
}

#agy-usage-panel .ag-usage-share-status {
  font-size: 12.5px;
  color: var(--ag-text-muted);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

#agy-usage-panel .ag-usage-share-status[data-tone="warn"] {
  color: var(--ag-text-warn, #9a5400);
}

#agy-usage-panel .ag-usage-share-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

#agy-usage-panel .ag-usage-share-overlay .ag-btn {
  height: 30px;
  padding: 0 13px;
  font-size: 12.5px;
}

:host([data-agy-compact-viewport="true"]) #agy-usage-panel .ag-usage-footer,
:host([data-agy-compact-viewport="true"]) #agy-usage-panel .ag-usage-share-head,
:host([data-agy-compact-viewport="true"]) #agy-usage-panel .ag-usage-share-bar {
  flex-wrap: wrap;
}

:host([data-agy-compact-viewport="true"]) #agy-usage-panel .ag-usage-share-overlay {
  padding: 8px 10px;
  overflow-y: auto;
}

:host([data-agy-compact-viewport="true"]) #agy-usage-panel .ag-usage-share-btn,
:host([data-agy-short-viewport="true"]) #agy-usage-panel .ag-usage-share-btn,
:host([data-agy-compact-viewport="true"]) #agy-usage-panel .ag-usage-share-overlay .ag-btn,
:host([data-agy-short-viewport="true"]) #agy-usage-panel .ag-usage-share-overlay .ag-btn {
  min-height: 32px;
  height: auto;
}

@media (prefers-reduced-motion: reduce) {
  #agy-usage-panel .ag-usage-share-btn {
    transition: none;
  }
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

function truncateText(text, maxChars) {
  const s = String(text ?? '');
  if (s.length <= maxChars) return s;
  return `${s.slice(0, Math.max(1, maxChars - 1))}…`;
}

function estimateTextWidth(text, fontSize = 12) {
  let units = 0;
  for (const ch of String(text ?? '')) {
    const code = ch.codePointAt(0) || 0;
    if (code > 0x2e7f) units += 1.0;
    else if (/[A-Z0-9WM]/.test(ch)) units += 0.66;
    else if (/[ilI1.,:;|! ]/.test(ch)) units += 0.34;
    else units += 0.56;
  }
  return Math.ceil(units * fontSize);
}

function parseHeatmapRectsFromSvg(svgString = '') {
  const raw = String(svgString || '');
  if (!raw) return { weeks: 52, width: 622, height: 82, activeDays: 0, totalTokens: 0, rects: [] };

  const weeksMatch = /data-weeks="(\d+)"/.exec(raw);
  const viewBoxMatch = /viewBox="0 0 (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)"/.exec(raw);
  const weeks = weeksMatch ? Number(weeksMatch[1]) || 52 : 52;
  const width = viewBoxMatch ? Number(viewBoxMatch[1]) || 622 : 622;
  const height = viewBoxMatch ? Number(viewBoxMatch[2]) || 82 : 82;

  const rects = [];
  let activeDays = 0;
  let totalTokens = 0;
  const rectRe = /<rect\s+([^/>]+)\/>/g;
  let m;
  while ((m = rectRe.exec(raw)) !== null) {
    const attrs = m[1];
    const xM = /\bx="([\d.]+)"/.exec(attrs);
    const yM = /\by="([\d.]+)"/.exec(attrs);
    const wM = /\bwidth="([\d.]+)"/.exec(attrs);
    const hM = /\bheight="([\d.]+)"/.exec(attrs);
    if (!xM || !yM) continue;
    const tokM = /data-tokens="(\d+)"/.exec(attrs);
    const tokens = tokM ? Number(tokM[1]) || 0 : 0;
    let level = 0;
    const lvlM = /--ag-custom-heat-lvl-(\d)/.exec(attrs);
    if (lvlM) {
      level = Math.max(0, Math.min(4, Number(lvlM[1]) || 0));
    } else if (tokens > 0) {
      level = 2;
    }
    if (tokens > 0 || level > 0) activeDays += 1;
    totalTokens += tokens;
    rects.push({
      x: Number(xM[1]),
      y: Number(yM[1]),
      w: wM ? Number(wM[1]) : 10,
      h: hM ? Number(hM[1]) : 10,
      level,
      tokens
    });
  }
  return { weeks, width, height, activeDays, totalTokens, rects };
}

function formatGeneratedTimestamp(nowDate = new Date()) {
  const d = nowDate instanceof Date && !Number.isNaN(nowDate.getTime()) ? nowDate : new Date();
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${mo}-${day} ${hh}:${mm}`;
}

function buildShareFilename(periodKey = 'allTime', nowDate = new Date(), extension = 'png') {
  const d = nowDate instanceof Date && !Number.isNaN(nowDate.getTime()) ? nowDate : new Date();
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const safePeriod = String(periodKey || 'allTime').replace(/[^a-zA-Z0-9_-]/g, '');
  const safeExt = extension === 'svg' ? 'svg' : 'png';
  return `agy-usage-${safePeriod}-${y}-${mo}-${day}.${safeExt}`;
}

function resolvePaletteForSvg(options = {}) {
  if (options.palette && typeof options.palette === 'object' && options.palette.panelBg) {
    return options.palette;
  }
  const schemeKey = normalizeColorScheme(options.colorScheme);
  if (schemeKey !== 'default' && COLOR_SCHEME_PRESETS[schemeKey]) {
    return COLOR_SCHEME_PRESETS[schemeKey];
  }
  const mode = options.theme === 'light' ? 'light' : 'dark';
  return HOST_DEFAULT_PALETTES[mode] || HOST_DEFAULT_PALETTES.dark;
}

function renderShareCardSvg(model = {}, options = {}) {
  const palette = resolvePaletteForSvg(options);
  const schemeId = palette.id || normalizeColorScheme(options.colorScheme);
  const modeKey = palette.mode === 'light' ? 'light' : 'dark';
  const isZh = !model.locale || String(model.locale).toLowerCase().startsWith('zh');
  const fontStack = 'system-ui, -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", sans-serif';
  const monoStack = '"SF Mono", ui-monospace, Menlo, Monaco, Consolas, monospace';

  const W = SHARE_CARD_WIDTH; // 1040
  const H = SHARE_CARD_HEIGHT; // 710
  const padX = 18;
  const innerW = W - padX * 2; // 1004
  const heatLevels = Array.isArray(palette.heatLevels) && palette.heatLevels.length === 5
    ? palette.heatLevels
    : HOST_DEFAULT_PALETTES[modeKey].heatLevels;

  const parts = [];

  // Exact panel background + border (100% consistent with live panel)
  parts.push(
    `<rect x="0" y="0" width="${W}" height="${H}" rx="14" fill="${escapeXml(palette.panelBg)}"/>`,
    `<rect x="0.75" y="0.75" width="${W - 1.5}" height="${H - 1.5}" rx="13.5" fill="none" stroke="${escapeXml(palette.panelBorder)}" stroke-width="1.2"/>`
  );

  // 1. Header Band (y: 16..58)
  const titleText = model.title || (isZh ? '用量统计与计费' : 'Usage & Subscription');
  const periodPillText = model.periodFullLabel || model.periodLabel || (isZh ? '累计' : 'All Time');
  parts.push(
    `<rect x="${padX}" y="18" width="28" height="28" rx="8" fill="${escapeXml(palette.subcardBg)}" stroke="${escapeXml(palette.cardBorder)}" stroke-width="1"/>`,
    `<rect x="${padX + 6}" y="31" width="4" height="9" rx="1.2" fill="${escapeXml(palette.accent)}" opacity="0.55"/>`,
    `<rect x="${padX + 12}" y="27" width="4" height="13" rx="1.2" fill="${escapeXml(palette.accent)}" opacity="0.78"/>`,
    `<rect x="${padX + 18}" y="23" width="4" height="17" rx="1.2" fill="${escapeXml(palette.accent)}"/>`,
    `<text x="${padX + 38}" y="37" font-family="${escapeXml(fontStack)}" font-size="16" font-weight="600" fill="${escapeXml(palette.textPrimary)}">${escapeXml(titleText)}</text>`
  );

  const titleW = estimateTextWidth(titleText, 16);
  const pillX = padX + 38 + titleW + 10;
  const pillW = Math.max(48, estimateTextWidth(periodPillText, 12.5) + 20);
  parts.push(
    `<rect x="${pillX}" y="20" width="${pillW}" height="24" rx="12" fill="${escapeXml(palette.subtlePillBg)}" stroke="${escapeXml(palette.accentBorder)}" stroke-width="1"/>`,
    `<text x="${pillX + pillW / 2}" y="36" text-anchor="middle" font-family="${escapeXml(fontStack)}" font-size="12.5" font-weight="600" fill="${escapeXml(palette.textPrimary)}">${escapeXml(periodPillText)}</text>`
  );

  // Right-aligned Meta Chips
  const chips = Array.isArray(model.chips) ? model.chips.filter(Boolean) : [];
  let chipCursorRight = W - padX;
  for (let i = chips.length - 1; i >= 0; i--) {
    const label = String(chips[i]);
    const cw = Math.max(42, estimateTextWidth(label, 12) + 18);
    const cx = chipCursorRight - cw;
    if (cx < pillX + pillW + 14) break;
    const isTierChip = i === 0;
    parts.push(
      `<rect x="${cx}" y="20" width="${cw}" height="24" rx="12" fill="${escapeXml(isTierChip ? palette.subtlePillBg : palette.subcardBg)}"/>`,
      `<text x="${cx + cw / 2}" y="36" text-anchor="middle" font-family="${escapeXml(fontStack)}" font-size="12" font-weight="500" fill="${escapeXml(isTierChip ? palette.textSecondary : palette.textMuted)}">${escapeXml(label)}</text>`
    );
    chipCursorRight = cx - 6;
  }

  // Divider line under header (matching .ag-panel-head border-bottom)
  parts.push(
    `<line x1="0" y1="56" x2="${W}" y2="56" stroke="${escapeXml(palette.cardBorder)}" stroke-width="1"/>`
  );

  // Optional cycle/week range chip bar right below header if active
  let cursorY = 66;
  if (model.rangeNote) {
    parts.push(
      `<rect x="${padX}" y="${cursorY}" width="${innerW}" height="26" rx="7" fill="${escapeXml(palette.subcardBg)}"/>`,
      `<text x="${padX + 12}" y="${cursorY + 17}" font-family="${escapeXml(fontStack)}" font-size="12" fill="${escapeXml(palette.textMuted)}">${escapeXml(truncateText(model.rangeNote, 110))}</text>`
    );
    cursorY += 34;
  }

  // 2. Hero 4-Column KPI Row (exact +1 stepped typography: 12px label, 17px bold value, 11.5px sub)
  const kpis = Array.isArray(model.kpis) ? model.kpis.slice(0, 4) : [];
  const kpiGap = 8;
  const kpiW = (innerW - kpiGap * 3) / 4; // 245px
  const kpiH = 72;
  for (let i = 0; i < kpis.length; i++) {
    const kpi = kpis[i];
    const kx = padX + i * (kpiW + kpiGap);
    parts.push(
      `<rect x="${kx}" y="${cursorY}" width="${kpiW}" height="${kpiH}" rx="9" fill="${escapeXml(palette.subcardBg)}"/>`,
      `<text x="${kx + 12}" y="${cursorY + 20}" font-family="${escapeXml(fontStack)}" font-size="12" font-weight="500" fill="${escapeXml(palette.textMuted)}">${escapeXml(kpi.label || '')}</text>`,
      `<text x="${kx + 12}" y="${cursorY + 44}" font-family="${escapeXml(monoStack)}" font-size="17" font-weight="600" fill="${escapeXml(palette.textPrimary)}">${escapeXml(truncateText(kpi.value || '0', 20))}</text>`
    );
    if (kpi.sub) {
      parts.push(
        `<text x="${kx + 12}" y="${cursorY + 62}" font-family="${escapeXml(fontStack)}" font-size="11.5" fill="${escapeXml(palette.textMuted)}">${escapeXml(truncateText(kpi.sub, 34))}</text>`
      );
    }
  }
  cursorY += kpiH + 9;

  // 3. Period Breakdown Card (6 columns + inline ROI banner)
  const periodCardH = 104;
  parts.push(
    `<rect x="${padX}" y="${cursorY}" width="${innerW}" height="${periodCardH}" rx="10" fill="${escapeXml(palette.cardBg)}" stroke="${escapeXml(palette.cardBorder)}" stroke-width="1"/>`,
    `<text x="${padX + 12}" y="${cursorY + 23}" font-family="${escapeXml(fontStack)}" font-size="13" font-weight="600" fill="${escapeXml(palette.textPrimary)}">${escapeXml(isZh ? '分期统计' : 'Period Summary')}</text>`
  );

  if (model.roi?.mainText) {
    const roiBoxX = padX + 86;
    const roiBoxW = innerW - 98;
    parts.push(
      `<rect x="${roiBoxX}" y="${cursorY + 7}" width="${roiBoxW}" height="24" rx="7" fill="${escapeXml(palette.subtlePillBg)}"/>`,
      `<text x="${roiBoxX + 10}" y="${cursorY + 23}" font-family="${escapeXml(fontStack)}" font-size="12" font-weight="500" fill="${escapeXml(palette.textSecondary)}">${escapeXml(truncateText(model.roi.mainText, 70))}</text>`
    );
    if (model.roi.noteText) {
      parts.push(
        `<text x="${roiBoxX + roiBoxW - 10}" y="${cursorY + 23}" text-anchor="end" font-family="${escapeXml(fontStack)}" font-size="12" fill="${escapeXml(palette.textMuted)}">${escapeXml(truncateText(model.roi.noteText, 30))}</text>`
      );
    }
  }

  const periodCells = Array.isArray(model.periodCells) ? model.periodCells.slice(0, 6) : [];
  const pGap = 7;
  const pInnerW = innerW - 24;
  const pCellW = periodCells.length > 0 ? (pInnerW - pGap * (periodCells.length - 1)) / periodCells.length : pInnerW;
  const pCellY = cursorY + 37;
  const pCellH = 58;
  for (let i = 0; i < periodCells.length; i++) {
    const pc = periodCells[i];
    const px = padX + 12 + i * (pCellW + pGap);
    const isActive = Boolean(pc.active);
    parts.push(
      `<rect x="${px}" y="${pCellY}" width="${pCellW}" height="${pCellH}" rx="8" fill="${escapeXml(isActive ? palette.activeCellBg : palette.subcardBg)}"${isActive ? ` stroke="${escapeXml(palette.accentBorder)}" stroke-width="1"` : ''}/>`,
      `<text x="${px + 10}" y="${pCellY + 17}" font-family="${escapeXml(fontStack)}" font-size="11.5" fill="${escapeXml(palette.textMuted)}">${escapeXml(pc.label || '')}</text>`,
      `<text x="${px + 10}" y="${pCellY + 35}" font-family="${escapeXml(monoStack)}" font-size="13.5" font-weight="600" fill="${escapeXml(palette.textPrimary)}">${escapeXml(pc.tokensText || '0')}</text>`,
      `<text x="${px + 10}" y="${pCellY + 51}" font-family="${escapeXml(monoStack)}" font-size="12" fill="${escapeXml(palette.textMuted)}">${escapeXml(pc.costText || '')}</text>`
    );
  }
  cursorY += periodCardH + 9;

  // 4. SAME ROW: 历史趋势与回溯 (Left 58%) + 52 周用量热力图 (Right 42%)
  const hasRangeNote = Boolean(model.rangeNote);
  const trendHeatH = hasRangeNote ? 196 : 216;
  const colGap = 10;
  const hasHeatmap = Boolean(model.heatmap && Array.isArray(model.heatmap.rects) && model.heatmap.rects.length > 0);
  const leftW = hasHeatmap ? 584 : innerW;
  const rightW = hasHeatmap ? (innerW - leftW - colGap) : 0; // 410
  const rightX = padX + leftW + colGap;

  // 4A. Left Card: Historical Trend Combo Chart
  parts.push(
    `<rect x="${padX}" y="${cursorY}" width="${leftW}" height="${trendHeatH}" rx="10" fill="${escapeXml(palette.cardBg)}" stroke="${escapeXml(palette.cardBorder)}" stroke-width="1"/>`
  );
  const hist = model.history || null;
  const histTitle = hist?.title || (isZh ? '历史趋势与回溯' : 'Historical Trend');
  const histSub = hist?.rangeSub || '';
  parts.push(
    `<text x="${padX + 12}" y="${cursorY + 23}" font-family="${escapeXml(fontStack)}" font-size="13" font-weight="600" fill="${escapeXml(palette.textPrimary)}">${escapeXml(histTitle)}</text>`,
    `<text x="${padX + leftW - 12}" y="${cursorY + 23}" text-anchor="end" font-family="${escapeXml(fontStack)}" font-size="11.5" fill="${escapeXml(palette.textMuted)}">${escapeXml(truncateText(histSub, 44))}</text>`
  );

  // Legend + totals
  const legendY = cursorY + 42;
  parts.push(
    `<rect x="${padX + 12}" y="${legendY - 8.5}" width="9" height="9" rx="2" fill="${escapeXml(palette.accent)}" opacity="0.65"/>`,
    `<text x="${padX + 26}" y="${legendY}" font-family="${escapeXml(fontStack)}" font-size="11.5" fill="${escapeXml(palette.textMuted)}">${escapeXml(isZh ? '用量 (Tokens)' : 'Tokens')}</text>`,
    `<line x1="${padX + 114}" y1="${legendY - 4}" x2="${padX + 128}" y2="${legendY - 4}" stroke="${escapeXml(palette.costAccent)}" stroke-width="2" stroke-linecap="round"/>`,
    `<circle cx="${padX + 121}" cy="${legendY - 4}" r="2.6" fill="${escapeXml(palette.dotFill)}" stroke="${escapeXml(palette.costAccent)}" stroke-width="1.5"/>`,
    `<text x="${padX + 134}" y="${legendY}" font-family="${escapeXml(fontStack)}" font-size="11.5" fill="${escapeXml(palette.textMuted)}">${escapeXml(hist?.costLegend || (isZh ? '参考费用' : 'Est. Cost'))}</text>`
  );
  if (hist?.totalsText) {
    parts.push(
      `<text x="${padX + leftW - 12}" y="${legendY}" text-anchor="end" font-family="${escapeXml(monoStack)}" font-size="11.5" fill="${escapeXml(palette.textMuted)}">${escapeXml(truncateText(hist.totalsText, 36))}</text>`
    );
  }

  // Combo Chart inside subcard
  const chartBoxX = padX + 12;
  const chartBoxY = cursorY + 51;
  const chartBoxW = leftW - 24;
  const chartBoxH = trendHeatH - 61;
  parts.push(
    `<rect x="${chartBoxX}" y="${chartBoxY}" width="${chartBoxW}" height="${chartBoxH}" rx="8" fill="${escapeXml(palette.subcardBg)}"/>`
  );

  const histItems = Array.isArray(hist?.items) ? hist.items : [];
  const rate = Number(model.exchangeRate) > 0 ? Number(model.exchangeRate) : 1;
  const currSym = model.currencySymbol || '$';
  const cPadL = 48;
  const cPadR = 52;
  const cPadT = 16;
  const cPadB = 28;
  const plotX = chartBoxX + cPadL;
  const plotY = chartBoxY + cPadT;
  const plotW = chartBoxW - cPadL - cPadR;
  const plotH = Math.max(48, chartBoxH - cPadT - cPadB);
  const plotBottom = plotY + plotH;

  const tokVals = histItems.map((it) => Math.max(0, Number(it?.totalTokens) || 0));
  const costVals = histItems.map((it) => Math.max(0, (Number(it?.totalUsd) || 0) * rate));
  const rawMaxTok = tokVals.length ? Math.max(...tokVals) : 0;
  const rawMaxCost = costVals.length ? Math.max(...costVals) : 0;
  const niceTokMax = computeNiceAxisMax(rawMaxTok);
  const niceCostMax = computeNiceAxisMax(rawMaxCost);

  for (const frac of [0, 0.5, 1]) {
    const gy = Number((plotBottom - frac * plotH).toFixed(2));
    parts.push(
      `<line x1="${plotX}" y1="${gy}" x2="${plotX + plotW}" y2="${gy}" stroke="${escapeXml(frac === 0 ? palette.baseline : palette.gridLine)}" stroke-width="1"${frac === 0 ? '' : ' stroke-dasharray="2 3"'}/>`
    );
    if (frac === 0 || niceTokMax > 0) {
      parts.push(
        `<text x="${plotX - 6}" y="${Number((gy + 3.5).toFixed(2))}" text-anchor="end" font-family="${escapeXml(monoStack)}" font-size="10.5" fill="${escapeXml(palette.textMuted)}">${escapeXml(formatAxisTokensTick(niceTokMax * frac))}</text>`
      );
    }
    if (frac === 0 || niceCostMax > 0) {
      parts.push(
        `<text x="${plotX + plotW + 6}" y="${Number((gy + 3.5).toFixed(2))}" text-anchor="start" font-family="${escapeXml(monoStack)}" font-size="10.5" fill="${escapeXml(palette.costAccent)}">${escapeXml(formatAxisCostTick(niceCostMax * frac, currSym))}</text>`
      );
    }
  }

  if (histItems.length > 0 && (rawMaxTok > 0 || rawMaxCost > 0)) {
    const slotW = plotW / histItems.length;
    const barW = Math.max(12, Math.min(34, Number((slotW * 0.54).toFixed(2))));
    const lineCoords = [];
    const dotNodes = [];
    for (let i = 0; i < histItems.length; i++) {
      const it = histItems[i] || {};
      const tok = tokVals[i];
      const cost = costVals[i];
      const cx = Number((plotX + (i + 0.5) * slotW).toFixed(2));
      const bx = Number((cx - barW / 2).toFixed(2));
      let bh = 0;
      let by = plotBottom;
      if (tok > 0 && niceTokMax > 0) {
        bh = Number(Math.max(3, Math.min(plotH, (tok / niceTokMax) * plotH)).toFixed(2));
        by = Number((plotBottom - bh).toFixed(2));
      }
      parts.push(
        `<rect x="${bx}" y="${by}" width="${barW}" height="${bh}" rx="3" fill="${escapeXml(palette.accent)}" fill-opacity="${it.isCurrent ? '0.68' : '0.35'}"/>`
      );
      const cy = niceCostMax > 0
        ? Number((plotBottom - Math.max(0, Math.min(plotH, (cost / niceCostMax) * plotH))).toFixed(2))
        : plotBottom;
      lineCoords.push(`${i === 0 ? 'M' : 'L'}${cx} ${cy}`);
      dotNodes.push(
        `<circle cx="${cx}" cy="${cy}" r="${it.isCurrent ? '3.8' : '3'}" fill="${escapeXml(it.isCurrent ? palette.costAccent : palette.dotFill)}" stroke="${escapeXml(palette.costAccent)}" stroke-width="1.8"/>`
      );

      const showX = histItems.length <= 8 || i % 2 === 1 || i === histItems.length - 1;
      if (showX) {
        const axisText = formatAxisBucketLabel(it, hist?.dimension || 'daily', model.locale || 'zh-CN');
        parts.push(
          `<text x="${cx}" y="${chartBoxY + chartBoxH - 9}" text-anchor="middle" font-family="${escapeXml(monoStack)}" font-size="10.5" fill="${escapeXml(it.isCurrent ? palette.textPrimary : palette.textMuted)}" font-weight="${it.isCurrent ? '600' : '400'}">${escapeXml(axisText)}</text>`
        );
      }
    }
    if (lineCoords.length > 0) {
      parts.push(
        `<path d="${lineCoords.join(' ')}" fill="none" stroke="${escapeXml(palette.costAccent)}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`
      );
    }
    parts.push(...dotNodes);
  } else {
    parts.push(
      `<text x="${plotX + plotW / 2}" y="${plotY + plotH / 2}" text-anchor="middle" font-family="${escapeXml(fontStack)}" font-size="12" fill="${escapeXml(palette.textMuted)}">${escapeXml(isZh ? '当前维度历史窗口内暂无记录' : 'No usage recorded in this lookback window')}</text>`
    );
  }

  // 4B. Right Card (SAME ROW): 52-Week Heatmap
  if (hasHeatmap) {
    parts.push(
      `<rect x="${rightX}" y="${cursorY}" width="${rightW}" height="${trendHeatH}" rx="10" fill="${escapeXml(palette.cardBg)}" stroke="${escapeXml(palette.cardBorder)}" stroke-width="1"/>`,
      `<text x="${rightX + 12}" y="${cursorY + 23}" font-family="${escapeXml(fontStack)}" font-size="13" font-weight="600" fill="${escapeXml(palette.textPrimary)}">${escapeXml(isZh ? '52 周用量热力图' : '52-Week Heatmap')}</text>`
    );

    // 少 □□□□□ 多 legend
    const lessWord = isZh ? '少' : 'Less';
    const moreWord = isZh ? '多' : 'More';
    const moreX = rightX + rightW - 12;
    const swatchesStartX = moreX - estimateTextWidth(moreWord, 11) - 6 - 5 * 12;
    parts.push(
      `<text x="${swatchesStartX - 5}" y="${cursorY + 22}" text-anchor="end" font-family="${escapeXml(fontStack)}" font-size="11" fill="${escapeXml(palette.textMuted)}">${escapeXml(lessWord)}</text>`
    );
    for (let lvl = 0; lvl < 5; lvl++) {
      parts.push(
        `<rect x="${swatchesStartX + lvl * 12}" y="${cursorY + 13}" width="9.5" height="9.5" rx="2" fill="${escapeXml(heatLevels[lvl])}"/>`
      );
    }
    parts.push(
      `<text x="${moreX}" y="${cursorY + 22}" text-anchor="end" font-family="${escapeXml(fontStack)}" font-size="11" fill="${escapeXml(palette.textMuted)}">${escapeXml(moreWord)}</text>`
    );

    // Heatmap subcard centered vertically
    const hmBoxX = rightX + 12;
    const hmBoxY = cursorY + 36;
    const hmBoxW = rightW - 24; // 386
    const hmBoxH = trendHeatH - 68;
    parts.push(
      `<rect x="${hmBoxX}" y="${hmBoxY}" width="${hmBoxW}" height="${hmBoxH}" rx="8" fill="${escapeXml(palette.subcardBg)}"/>`
    );

    const srcW = model.heatmap.width || 622;
    const srcH = model.heatmap.height || 82;
    const availW = hmBoxW - 16;
    const availH = hmBoxH - 18;
    const scale = Math.min(availW / srcW, availH / srcH);
    const drawW = srcW * scale;
    const drawH = srcH * scale;
    const ox = hmBoxX + (hmBoxW - drawW) / 2;
    const oy = hmBoxY + (hmBoxH - drawH) / 2;
    const cellNodes = [];
    for (const r of model.heatmap.rects) {
      const rx = Number((ox + r.x * scale).toFixed(2));
      const ry = Number((oy + r.y * scale).toFixed(2));
      const rw = Number(Math.max(1.5, r.w * scale).toFixed(2));
      const rh = Number(Math.max(1.5, r.h * scale).toFixed(2));
      const fill = heatLevels[Math.max(0, Math.min(4, r.level || 0))];
      cellNodes.push(`<rect x="${rx}" y="${ry}" width="${rw}" height="${rh}" rx="1.2" fill="${escapeXml(fill)}"/>`);
    }
    parts.push(cellNodes.join(''));

    // Bottom 52-week summary line inside heatmap card
    const hmSummaryLeft = model.heatmapSummaryLeft || '';
    const hmSummaryRight = model.heatmapSummaryRight || '';
    if (hmSummaryLeft) {
      parts.push(
        `<text x="${rightX + 12}" y="${cursorY + trendHeatH - 12}" font-family="${escapeXml(fontStack)}" font-size="11.5" fill="${escapeXml(palette.textMuted)}">${escapeXml(hmSummaryLeft)}</text>`
      );
    }
    if (hmSummaryRight) {
      parts.push(
        `<text x="${rightX + rightW - 12}" y="${cursorY + trendHeatH - 12}" text-anchor="end" font-family="${escapeXml(monoStack)}" font-size="11.5" fill="${escapeXml(palette.textMuted)}">${escapeXml(hmSummaryRight)}</text>`
      );
    }
  }
  cursorY += trendHeatH + 9;

  // 5. Full-Width 2-Column Model Breakdown Card (matching panel's .ag-usage-models-grid)
  const footerReservedH = 38;
  const modCardH = Math.max(118, H - cursorY - footerReservedH);
  parts.push(
    `<rect x="${padX}" y="${cursorY}" width="${innerW}" height="${modCardH}" rx="10" fill="${escapeXml(palette.cardBg)}" stroke="${escapeXml(palette.cardBorder)}" stroke-width="1"/>`,
    `<text x="${padX + 12}" y="${cursorY + 23}" font-family="${escapeXml(fontStack)}" font-size="13" font-weight="600" fill="${escapeXml(palette.textPrimary)}">${escapeXml(isZh ? '分模型用量分布' : 'Model Breakdown')}</text>`
  );

  const models = Array.isArray(model.models) ? model.models.slice(0, 7) : [];
  if (models.length > 0) {
    const colGapMod = 20;
    const modColW = (innerW - 24 - colGapMod) / 2; // 480px per column
    const rowsCount = Math.ceil(models.length / 2);
    const startY = cursorY + 44;
    const availModH = modCardH - 50;
    const rowStep = Math.min(31, Math.max(24, Math.floor(availModH / Math.max(1, rowsCount))));
    for (let i = 0; i < models.length; i++) {
      const m = models[i];
      const col = i % 2;
      const row = Math.floor(i / 2);
      const mx = padX + 12 + col * (modColW + colGapMod);
      const my = startY + row * rowStep;
      const pct = Math.max(0, Math.min(100, Number(m.pct) || 0));
      const fillW = Math.max(pct > 0 ? 4 : 0, Number(((modColW * pct) / 100).toFixed(2)));
      parts.push(
        `<text x="${mx}" y="${my}" font-family="${escapeXml(fontStack)}" font-size="12" font-weight="500" fill="${escapeXml(palette.textSecondary)}">${escapeXml(truncateText(m.name || '', 34))}</text>`,
        `<text x="${mx + modColW}" y="${my}" text-anchor="end" font-family="${escapeXml(monoStack)}" font-size="12" fill="${escapeXml(palette.textMuted)}">${escapeXml(m.statText || '')}</text>`,
        `<rect x="${mx}" y="${my + 6}" width="${modColW}" height="5.5" rx="2.75" fill="${escapeXml(palette.subcardBg)}"/>`,
        `<rect x="${mx}" y="${my + 6}" width="${fillW}" height="5.5" rx="2.75" fill="${escapeXml(palette.accent)}"/>`
      );
    }
  } else {
    parts.push(
      `<text x="${padX + innerW / 2}" y="${cursorY + modCardH / 2 + 6}" text-anchor="middle" font-family="${escapeXml(fontStack)}" font-size="12" fill="${escapeXml(palette.textMuted)}">${escapeXml(isZh ? '暂无分模型记录' : 'No model breakdown')}</text>`
    );
  }

  // 6. Footer Brand Watermark
  const footY = H - 14;
  parts.push(
    `<line x1="${padX}" y1="${H - 31}" x2="${W - padX}" y2="${H - 31}" stroke="${escapeXml(palette.cardBorder)}" stroke-width="1"/>`,
    `<text x="${padX}" y="${footY}" font-family="${escapeXml(fontStack)}" font-size="11.5" font-weight="500" fill="${escapeXml(palette.textMuted)}">Agy-Daddy · Antigravity Usage &amp; Billing</text>`,
    `<text x="${W - padX}" y="${footY}" text-anchor="end" font-family="${escapeXml(monoStack)}" font-size="11.5" fill="${escapeXml(palette.textMuted)}">${escapeXml(model.generatedAt || formatGeneratedTimestamp())}</text>`
  );

  return `<svg xmlns="http://www.w3.org/2000/svg" class="agy-share-card-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" data-theme="${modeKey}" data-color-scheme="${escapeXml(schemeId)}" data-period="${escapeXml(model.periodKey || 'allTime')}" role="img" aria-label="${escapeXml(titleText)}">${parts.join('')}</svg>`;
}

function encodeSvgDataUrl(svgString) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(String(svgString || ''))}`;
}

function loadImageFromUrl(url) {
  return new Promise((resolve, reject) => {
    const ImgCtor = globalThis.Image;
    if (typeof ImgCtor !== 'function') {
      reject(new Error('Image API unavailable'));
      return;
    }
    const img = new ImgCtor();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode SVG image'));
    img.src = url;
  });
}

async function renderShareCardPng(svgString, options = {}) {
  const width = Number(options.width) > 0 ? Number(options.width) : SHARE_CARD_WIDTH;
  const height = Number(options.height) > 0 ? Number(options.height) : SHARE_CARD_HEIGHT;
  const scale = Number(options.scale) > 0 ? Number(options.scale) : 2;
  const docRef = options.docRef || globalThis.document;
  const svgDataUrl = encodeSvgDataUrl(svgString);

  if (!docRef?.createElement || typeof globalThis.Image !== 'function') {
    return {
      ok: true,
      format: 'svg',
      extension: 'svg',
      mimeType: 'image/svg+xml',
      dataUrl: svgDataUrl,
      blob: typeof globalThis.Blob === 'function'
        ? new globalThis.Blob([svgString], { type: 'image/svg+xml;charset=utf-8' })
        : null,
      svg: svgString
    };
  }

  let canvas = null;
  let ctx2d = null;
  try {
    canvas = docRef.createElement('canvas');
    if (canvas && typeof canvas.getContext === 'function') {
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      ctx2d = canvas.getContext('2d');
    }
  } catch {}

  if (!canvas || !ctx2d || typeof ctx2d.drawImage !== 'function') {
    return {
      ok: true,
      format: 'svg',
      extension: 'svg',
      mimeType: 'image/svg+xml',
      dataUrl: svgDataUrl,
      blob: typeof globalThis.Blob === 'function'
        ? new globalThis.Blob([svgString], { type: 'image/svg+xml;charset=utf-8' })
        : null,
      svg: svgString
    };
  }

  let blobUrl = null;
  let img = null;
  try {
    if (typeof globalThis.Blob === 'function' && typeof globalThis.URL?.createObjectURL === 'function') {
      const svgBlob = new globalThis.Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
      blobUrl = globalThis.URL.createObjectURL(svgBlob);
      try {
        img = await loadImageFromUrl(blobUrl);
      } catch {
        img = null;
      }
    }
    if (!img) {
      img = await loadImageFromUrl(svgDataUrl);
    }

    ctx2d.clearRect(0, 0, canvas.width, canvas.height);
    ctx2d.save();
    ctx2d.scale(scale, scale);
    ctx2d.drawImage(img, 0, 0, width, height);
    ctx2d.restore();

    const pngBlob = await new Promise((resolve) => {
      if (typeof canvas.toBlob === 'function') {
        try {
          canvas.toBlob((b) => resolve(b || null), 'image/png');
          return;
        } catch {}
      }
      resolve(null);
    });

    let pngDataUrl = '';
    try {
      if (typeof canvas.toDataURL === 'function') {
        pngDataUrl = canvas.toDataURL('image/png');
      }
    } catch {}

    if (pngDataUrl || pngBlob) {
      return {
        ok: true,
        format: 'png',
        extension: 'png',
        mimeType: 'image/png',
        dataUrl: pngDataUrl || svgDataUrl,
        blob: pngBlob,
        svg: svgString
      };
    }
  } catch {
    // Fall through to SVG export
  } finally {
    if (blobUrl && typeof globalThis.URL?.revokeObjectURL === 'function') {
      try { globalThis.URL.revokeObjectURL(blobUrl); } catch {}
    }
  }

  return {
    ok: true,
    format: 'svg',
    extension: 'svg',
    mimeType: 'image/svg+xml',
    dataUrl: svgDataUrl,
    blob: typeof globalThis.Blob === 'function'
      ? new globalThis.Blob([svgString], { type: 'image/svg+xml;charset=utf-8' })
      : null,
    svg: svgString
  };
}

function triggerFileDownload(docRef, { blob, dataUrl, filename }) {
  if (!docRef?.createElement) return false;
  let href = dataUrl || '';
  let revokeUrl = null;
  if (blob && typeof globalThis.URL?.createObjectURL === 'function') {
    try {
      href = globalThis.URL.createObjectURL(blob);
      revokeUrl = href;
    } catch {}
  }
  if (!href) return false;

  const anchor = docRef.createElement('a');
  anchor.href = href;
  anchor.download = filename || 'agy-usage-share.png';
  anchor.style?.setProperty?.('display', 'none');
  const mountParent = docRef.body || docRef.documentElement;
  mountParent?.appendChild?.(anchor);
  try {
    anchor.click?.();
  } finally {
    anchor.remove?.();
    if (revokeUrl && typeof globalThis.URL?.revokeObjectURL === 'function') {
      setTimeout(() => {
        try { globalThis.URL.revokeObjectURL(revokeUrl); } catch {}
      }, 1500);
    }
  }
  return true;
}

async function copyPngBlobToClipboard(blob) {
  const nav = globalThis.navigator;
  const ClipboardItemCtor = globalThis.ClipboardItem;
  if (!blob || typeof nav?.clipboard?.write !== 'function' || typeof ClipboardItemCtor !== 'function') {
    return false;
  }
  try {
    await nav.clipboard.write([new ClipboardItemCtor({ 'image/png': blob })]);
    return true;
  } catch {
    return false;
  }
}

module.exports = {
  SHARE_CARD_WIDTH,
  SHARE_CARD_HEIGHT,
  SHARE_CARD_STYLES_CSS,
  parseHeatmapRectsFromSvg,
  formatGeneratedTimestamp,
  buildShareFilename,
  renderShareCardSvg,
  encodeSvgDataUrl,
  renderShareCardPng,
  triggerFileDownload,
  copyPngBlobToClipboard
};
