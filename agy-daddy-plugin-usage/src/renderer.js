'use strict';

const {
  USD_TO_CNY_RATE,
  VALID_HISTORY_DIMENSIONS,
  normalizeHistoryDimension,
  normalizeSourceFilter
} = require('./pricing-ledger');
const { normalizeBudgetSettings } = require('./budget-forecast');
const { HEAT_LEVEL_VARS, HEATMAP_STYLES_CSS } = require('./heatmap-svg');
const { HISTORY_CHART_STYLES_CSS, renderHistoryComboChartSvg } = require('./history-chart-svg');
const {
  VALID_COLOR_SCHEMES,
  COLOR_PICKER_PRESETS,
  HOST_DEFAULT_PALETTES,
  COLOR_SCHEME_PRESETS,
  normalizeColorScheme,
  getColorSchemeLabel,
  detectHostThemeMode,
  normalizeHexColor,
  hexToHsv,
  hsvToHex,
  interpolateHexColors,
  parseHeatmapCustomLevels,
  formatHeatmapCustomLevels,
  parseHeatmapCustomRange,
  formatHeatmapCustomRange,
  resolveHeatmapLevels,
  applyColorSchemeToPanel,
  resolveEffectivePalette
} = require('./color-schemes');
const {
  SHARE_CARD_STYLES_CSS,
  parseHeatmapRectsFromSvg,
  formatGeneratedTimestamp,
  buildShareFilename,
  renderShareCardSvg,
  renderShareCardPng,
  triggerFileDownload,
  copyPngBlobToClipboard
} = require('./share-card');
const LOCALE_ZH_CN = require('../locales/zh-CN.json');
const LOCALE_EN = require('../locales/en.json');

let disposers = [];

function mountSafeChartSvg(containerEl, rawSvg, docRef) {
  if (!containerEl) return;
  containerEl.textContent = '';
  if (Array.isArray(containerEl.children)) containerEl.children.length = 0;
  if (typeof rawSvg !== 'string') return;
  const trimmed = rawSvg.trim();
  if (!trimmed || !/^<svg\b[\s\S]*<\/svg>$/i.test(trimmed)) return;

  const allowedTags = new Map([
    ['svg', 'svg'], ['g', 'g'], ['path', 'path'], ['circle', 'circle'], ['ellipse', 'ellipse'],
    ['rect', 'rect'], ['line', 'line'], ['polyline', 'polyline'], ['polygon', 'polygon'],
    ['defs', 'defs'], ['lineargradient', 'linearGradient'], ['radialgradient', 'radialGradient'],
    ['stop', 'stop'], ['title', 'title'], ['clippath', 'clipPath'], ['mask', 'mask'],
    ['use', 'use'], ['text', 'text'], ['tspan', 'tspan']
  ]);
  const allowedAttrs = new Set([
    'xmlns', 'viewbox', 'preserveaspectratio', 'width', 'height', 'x', 'y', 'x1', 'y1', 'x2', 'y2',
    'cx', 'cy', 'r', 'rx', 'ry', 'dx', 'dy', 'd', 'points', 'offset', 'gradientunits',
    'gradienttransform', 'spreadmethod', 'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width',
    'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-opacity',
    'opacity', 'color', 'stop-color', 'stop-opacity', 'clip-path', 'clip-rule', 'mask', 'transform',
    'class', 'id', 'role', 'aria-hidden', 'aria-label', 'shape-rendering', 'font-family',
    'font-size', 'font-weight', 'font-style', 'text-anchor', 'dominant-baseline', 'letter-spacing',
    'href', 'xlink:href'
  ]);
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const ParserCtor = docRef?.defaultView?.DOMParser || (typeof globalThis.DOMParser === 'function' ? globalThis.DOMParser : null);
  if (typeof ParserCtor === 'function') {
    let parsed;
    try {
      parsed = new ParserCtor().parseFromString(trimmed, 'image/svg+xml');
    } catch {
      return;
    }
    if (!parsed || !parsed.documentElement || parsed.getElementsByTagName('parsererror').length > 0) return;
    if (String(parsed.documentElement.localName || '').toLowerCase() !== 'svg') return;
    const buildNode = (srcNode) => {
      const tag = allowedTags.get(String(srcNode.localName || srcNode.tagName || '').toLowerCase());
      if (!tag) return null;
      const out = typeof docRef?.createElementNS === 'function'
        ? docRef.createElementNS(SVG_NS, tag)
        : docRef.createElement(tag);
      for (const attr of Array.from(srcNode.attributes || [])) {
        const nameLower = String(attr.name || '').toLowerCase();
        const val = String(attr.value ?? '');
        if (nameLower.startsWith('on') || nameLower === 'style') return null;
        if ((nameLower === 'href' || nameLower === 'xlink:href') && !/^#[A-Za-z_][A-Za-z0-9_.:-]*$/.test(val.trim())) {
          return null;
        }
        if (!allowedAttrs.has(nameLower) && !/^data-[a-z0-9_-]+$/i.test(attr.name)) continue;
        if (nameLower === 'xmlns' && typeof docRef?.createElementNS === 'function') continue;
        out.setAttribute(attr.name, val);
      }
      const canHoldText = tag === 'title' || tag === 'text' || tag === 'tspan';
      for (const ch of Array.from(srcNode.childNodes || [])) {
        if (ch.nodeType === 1) {
          const built = buildNode(ch);
          if (!built) return null;
          out.appendChild(built);
        } else if (ch.nodeType === 3 && canHoldText && ch.nodeValue) {
          if (typeof docRef?.createTextNode === 'function') {
            out.appendChild(docRef.createTextNode(ch.nodeValue));
          } else {
            out.textContent = (out.textContent || '') + ch.nodeValue;
          }
        }
      }
      return out;
    };
    const svgEl = buildNode(parsed.documentElement);
    if (svgEl) containerEl.appendChild(svgEl);
    return;
  }
  if (/<(?:script|foreignObject|iframe|object|embed|link|style|a|animate|set)\b/i.test(trimmed)) return;
  if (/\bon[a-z]+\s*=|javascript\s*:|style\s*=|(?:xlink:)?href\s*=\s*["']\s*(?!#)/i.test(trimmed)) return;
  containerEl.innerHTML = trimmed;
}

const VALID_PERIOD_KEYS = Object.freeze(['currentCycle', 'today', 'week', 'month', 'year', 'allTime']);

const EMPTY_PERIOD_BUCKET = Object.freeze({
  totalTokens: 0,
  geminiTokens: 0,
  otherTokens: 0,
  totalUsd: 0,
  callsCount: 0,
  cacheReadTokens: 0,
  byModel: {}
});

const BUDGET_CSV_STYLES_CSS = `
#agy-usage-panel .ag-usage-budget-toast {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 10px;
  padding: 7px 10px;
  border-radius: 9px;
  border: 1px solid var(--ag-border-card);
  background: var(--ag-bg-card);
  font-size: 12px;
  line-height: 1.4;
  min-width: 0;
}

#agy-usage-panel .ag-usage-budget-toast[data-tone="warn"] {
  border-color: var(--ag-ring-warn, #f59e0b);
  background: rgba(245, 158, 11, 0.12);
}

#agy-usage-panel .ag-usage-budget-toast[data-tone="danger"] {
  border-color: var(--ag-ring-danger, #ef4444);
  background: rgba(239, 68, 68, 0.12);
}

#agy-usage-panel .ag-usage-budget-toast-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

#agy-usage-panel .ag-usage-budget-toast-title {
  font-weight: 600;
  color: var(--ag-text-primary);
}

#agy-usage-panel .ag-usage-budget-toast-text {
  color: var(--ag-text-secondary, var(--ag-text-muted));
}

#agy-usage-panel .ag-usage-budget-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

#agy-usage-panel .ag-usage-budget-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 8px;
}

#agy-usage-panel .ag-usage-budget-head-left {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

#agy-usage-panel .ag-usage-budget-numbers {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  font-size: 12.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--ag-text-primary);
}

#agy-usage-panel .ag-usage-budget-track {
  position: relative;
  width: 100%;
  height: 7px;
  border-radius: 999px;
  background: var(--ag-bg-subtle, rgba(167, 139, 250, 0.12));
  overflow: visible;
}

#agy-usage-panel .ag-usage-budget-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--ag-custom-token-accent, #a78bfa);
  transition: width 180ms ease;
}

#agy-usage-panel .ag-usage-budget-fill[data-tone="warn"] {
  background: var(--ag-ring-warn, #f59e0b);
}

#agy-usage-panel .ag-usage-budget-fill[data-tone="danger"] {
  background: var(--ag-ring-danger, #ef4444);
}

#agy-usage-panel .ag-usage-budget-tick {
  position: absolute;
  top: -2px;
  bottom: -2px;
  width: 1.5px;
  background: var(--ag-text-muted);
  opacity: 0.55;
  pointer-events: none;
}

#agy-usage-panel .ag-usage-budget-forecast-row {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 12px;
}

#agy-usage-panel .ag-usage-budget-forecast {
  color: var(--ag-text-primary);
  font-weight: 500;
}

#agy-usage-panel .ag-usage-budget-method {
  color: var(--ag-text-muted);
  font-size: 11.5px;
}

#agy-usage-panel .ag-usage-csv-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 30px;
  padding: 0 12px;
  border-radius: 999px;
  border: 1px solid var(--ag-border-card);
  background: transparent;
  color: var(--ag-text-primary);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}

#agy-usage-panel .ag-usage-csv-btn:hover:not([disabled]) {
  border-color: var(--ag-accent-border);
}

#agy-usage-panel .ag-usage-csv-btn:focus-visible {
  outline: 2px solid var(--ag-focus-ring);
  outline-offset: 2px;
}

:host([data-agy-compact-viewport="true"]) #agy-usage-panel .ag-usage-csv-btn,
:host([data-agy-short-viewport="true"]) #agy-usage-panel .ag-usage-csv-btn {
  min-height: 32px;
  height: auto;
}

:host([data-agy-compact-viewport="true"]) #agy-usage-panel .ag-usage-budget-toast {
  margin-bottom: 4px;
}

@media (prefers-reduced-motion: reduce) {
  #agy-usage-panel .ag-usage-budget-fill {
    transition: none;
  }
}

#agy-usage-panel .ag-usage-csv-btn[disabled] {
  opacity: 0.55;
  cursor: not-allowed;
}

#agy-usage-panel .ag-usage-csv-status {
  font-size: 12px;
  color: var(--ag-text-muted);
  margin-left: 6px;
}
`;

const AUTO_LOCALE_LABELS = Object.freeze({
  'zh-CN': '自动',
  zh: '自动',
  'zh-TW': '自動',
  en: 'Auto',
  ja: '自動',
  ko: '자동',
  es: 'Automático',
  pt: 'Automático',
  fr: 'Auto',
  ru: 'Авто',
  it: 'Auto'
});

function getLocaleDict(locale = 'zh-CN') {
  const raw = String(locale || 'zh-CN').trim().toLowerCase();
  if (!raw || raw.startsWith('zh')) return LOCALE_ZH_CN;
  return LOCALE_EN;
}

function t(locale, key, fallback = '') {
  const dict = getLocaleDict(locale);
  if (Object.prototype.hasOwnProperty.call(dict, key)) return dict[key];
  if (Object.prototype.hasOwnProperty.call(LOCALE_ZH_CN, key)) return LOCALE_ZH_CN[key];
  return fallback;
}

function getPeriodCompactLabel(periodKey, locale = 'zh-CN', forUnit = false) {
  const key = normalizePeriodKey(periodKey);
  if (key === 'today') return t(locale, 'period.today', '今日');
  if (key === 'currentCycle') return t(locale, 'period.currentCycleShort', '本周期');
  if (key === 'week') return t(locale, 'period.week', '本周');
  if (key === 'month') return t(locale, 'period.month', '本月');
  if (key === 'year') return t(locale, 'period.year', '今年');
  return t(locale, forUnit ? 'unit.prefix' : 'period.allTime', '累计');
}

function getPeriodFullLabel(periodKey, locale = 'zh-CN') {
  const key = normalizePeriodKey(periodKey);
  if (key === 'currentCycle') return t(locale, 'period.currentCycle', '本重置周期');
  return getPeriodCompactLabel(key, locale, false);
}

function normalizePeriodKey(val) {
  return VALID_PERIOD_KEYS.includes(val) ? val : 'allTime';
}

function mapPeriodToHistoryDimension(periodKey, fallbackDim = 'daily') {
  const key = normalizePeriodKey(periodKey);
  if (key === 'today') return 'daily';
  if (key === 'currentCycle') return 'cycle';
  if (key === 'week') return 'weekly';
  if (key === 'month' || key === 'year') return 'monthly';
  return normalizeHistoryDimension(fallbackDim);
}

function getHistoryDimensionLabel(dimKey, locale = 'zh-CN') {
  const dim = normalizeHistoryDimension(dimKey);
  if (dim === 'cycle') return t(locale, 'history.dim.cycle', '按周期');
  if (dim === 'weekly') return t(locale, 'history.dim.weekly', '按周');
  if (dim === 'monthly') return t(locale, 'history.dim.monthly', '按月');
  return t(locale, 'history.dim.daily', '按日');
}

function getHistoryDimensionRangeLabel(dimKey, locale = 'zh-CN') {
  const dim = normalizeHistoryDimension(dimKey);
  if (dim === 'cycle') return t(locale, 'history.range.cycle', '前 8 周期');
  if (dim === 'weekly') return t(locale, 'history.range.weekly', '前 8 周');
  if (dim === 'monthly') return t(locale, 'history.range.monthly', '前 6 个月');
  return t(locale, 'history.range.daily', '前 10 天');
}

function resolvePeriodBucket(summary, activePeriod = 'allTime') {
  if (!summary) return EMPTY_PERIOD_BUCKET;
  const periodKey = normalizePeriodKey(activePeriod);
  if (summary.periods && typeof summary.periods === 'object') {
    if (summary.periods[periodKey]) return summary.periods[periodKey];
    return periodKey === 'allTime' ? summary : EMPTY_PERIOD_BUCKET;
  }
  return summary;
}

function getLocalizedAutoLabel(locale = 'zh-CN') {
  const raw = String(locale || 'zh-CN').trim();
  if (!raw) return '自动';
  if (AUTO_LOCALE_LABELS[raw]) return AUTO_LOCALE_LABELS[raw];
  const lower = raw.toLowerCase();
  if (lower.startsWith('zh-tw') || lower.startsWith('zh-hk') || lower.startsWith('zh-hant')) return AUTO_LOCALE_LABELS['zh-TW'];
  if (lower.startsWith('zh')) return AUTO_LOCALE_LABELS['zh-CN'];
  const short = lower.split(/[-_]/)[0];
  return AUTO_LOCALE_LABELS[short] || AUTO_LOCALE_LABELS.en;
}

function formatTierChipLabel(settings = {}, summary = null, locale = 'zh-CN') {
  const sel = String(settings?.ultraSubTier || 'auto').trim().toLowerCase();
  if (sel === '5x') return 'Ultra 5X';
  if (sel === '20x') return 'Ultra 20X';
  if (sel === 'pro') return 'Pro';

  const autoWord = getLocalizedAutoLabel(locale);
  const plan = summary?.plan || {};
  let detectedPkg = plan.detectedLabel || '';
  if (!detectedPkg) {
    const sub = String(plan.detectedSubTier || '').toLowerCase();
    if (sub === '20x') detectedPkg = '20X';
    else if (sub === '5x') detectedPkg = '5X';
    else if (plan.detectedTier === 'pro') detectedPkg = 'Pro';
    else if (plan.detectedTier === 'ultra') detectedPkg = 'Ultra';
    else if (plan.detectedTier === 'free') detectedPkg = 'Free';
  }
  return detectedPkg ? `${autoWord} · ${detectedPkg}` : autoWord;
}

function normalizeUsageSettings(raw = {}) {
  const src = /** @type {Record<string, any>} */ (raw && typeof raw === 'object' ? raw : {});
  const budgetCfg = normalizeBudgetSettings(src);
  return {
    activePeriod: normalizePeriodKey(src.activePeriod),
    includeIdeUsage: src.includeIdeUsage !== false,
    includeCliUsage: src.includeCliUsage !== false,
    includeSshUsage: src.includeSshUsage !== false,
    ultraSubTier: src.ultraSubTier || 'auto',
    subscriptionRegion: src.subscriptionRegion || 'US',
    subscriptionCurrency: src.subscriptionCurrency || 'AUTO',
    subscriptionPriceMode: src.subscriptionPriceMode === 'custom' ? 'custom' : 'preset',
    actualPricePaid: Number.isFinite(Number(src.actualPricePaid)) ? Math.max(0, Number(src.actualPricePaid)) : 0,
    billingCycle: ['monthly', 'yearly', 'free'].includes(src.billingCycle) ? src.billingCycle : 'monthly',
    currency: src.currency === 'CNY' ? 'CNY' : 'USD',
    colorScheme: normalizeColorScheme(src.colorScheme),
    heatmapCustomLevels: formatHeatmapCustomLevels(parseHeatmapCustomLevels(src.heatmapCustomLevels)),
    heatmapCustomRange: formatHeatmapCustomRange(parseHeatmapCustomRange(src.heatmapCustomRange)),
    ...budgetCfg
  };
}

function formatNumberWithCommas(value, { decimals = null, trimTrailingZeros = false } = {}) {
  const num = Number(value);
  const safe = Number.isFinite(num) ? num : 0;
  const sign = safe < 0 ? '-' : '';
  const absVal = Math.abs(safe);
  const rawStr = typeof decimals === 'number' && Number.isInteger(decimals) && decimals >= 0
    ? absVal.toFixed(decimals)
    : String(absVal);
  let [intPart, fracPart] = rawStr.split('.');
  if (trimTrailingZeros && fracPart !== undefined) {
    fracPart = fracPart.replace(/0+$/, '');
  }
  const isZero = intPart === '0' && (!fracPart || /^0+$/.test(fracPart));
  const groupedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${isZero ? '' : sign}${groupedInt}${fracPart ? `.${fracPart}` : ''}`;
}

function formatTokensCompact(v) {
  const num = Math.max(0, Number(v) || 0);
  if (num >= 1e9) {
    return `${formatNumberWithCommas(num / 1e9, { decimals: 2, trimTrailingZeros: true })}B`;
  }
  if (num >= 1e6) {
    const mScaled = num / 1e6;
    if (Number(mScaled.toFixed(2)) >= 1000) {
      return `${formatNumberWithCommas(num / 1e9, { decimals: 2, trimTrailingZeros: true })}B`;
    }
    return `${formatNumberWithCommas(mScaled, { decimals: 2, trimTrailingZeros: true })}M`;
  }
  if (num >= 1000) {
    const kScaled = num / 1000;
    if (Number(kScaled.toFixed(1)) >= 1000) {
      return `${formatNumberWithCommas(num / 1e6, { decimals: 2, trimTrailingZeros: true })}M`;
    }
    return `${formatNumberWithCommas(kScaled, { decimals: 1, trimTrailingZeros: true })}k`;
  }
  const rounded = Math.round(num);
  if (rounded >= 1000) return '1k';
  return formatNumberWithCommas(rounded, { decimals: 0 });
}

function formatCurrencyAmount(usdVal, currency = 'USD', exchangeRate = null, decimals = 2) {
  const isCny = currency === 'CNY';
  const rate = Number(exchangeRate) > 0 ? Number(exchangeRate) : (isCny ? USD_TO_CNY_RATE : 1);
  const symbol = isCny ? '¥' : '$';
  const converted = (Number(usdVal) || 0) * rate;
  const formatted = formatNumberWithCommas(Math.abs(converted), { decimals });
  const isNeg = converted < 0 && formatted !== Number(0).toFixed(decimals);
  return `${isNeg ? '-' : ''}${symbol}${formatted}`;
}

function formatUnitText(summary, activePeriod = 'allTime', locale = 'zh-CN') {
  const periodKey = normalizePeriodKey(activePeriod);
  const periodLabel = getPeriodCompactLabel(periodKey, locale, true);
  const otherLabel = t(locale, 'unit.other', '其他');
  if (!summary) return `${periodLabel} G:-- · ${otherLabel}:--`;
  const bucket = resolvePeriodBucket(summary, periodKey);
  const totalTok = Math.max(0, Number(bucket?.totalTokens) || 0);
  const geminiTok = Math.max(0, Number(bucket?.geminiTokens ?? 0) || 0);
  const otherTok = Math.max(
    0,
    bucket?.otherTokens !== undefined && bucket?.otherTokens !== null
      ? Number(bucket.otherTokens) || 0
      : Math.max(0, totalTok - geminiTok)
  );
  return `${periodLabel} G:${formatTokensCompact(geminiTok)} · ${otherLabel}:${formatTokensCompact(otherTok)}`;
}

function formatSourceScopeLabel(settings = {}, { sourceFilter = 'all', hasSshRecords = false, locale = 'zh-CN' } = {}) {
  const sf = normalizeSourceFilter(sourceFilter);
  if (sf === 'desktop') return t(locale, 'source.desktopOnly', '仅桌面端');
  if (sf === 'cli') return t(locale, 'source.cliOnly', '仅 CLI');
  if (sf === 'ssh') return t(locale, 'source.sshOnly', '仅 SSH');
  const ide = settings.includeIdeUsage !== false;
  const cli = settings.includeCliUsage !== false;
  const ssh = settings.includeSshUsage !== false && hasSshRecords;
  const parts = [];
  if (ide) parts.push('IDE');
  if (cli) parts.push('CLI');
  if (ssh) parts.push('SSH');
  return parts.length > 0 ? parts.join(' + ') : t(locale, 'source.none', '未选来源');
}

function buildUsageIconSvg() {
  return '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">'
    + '<rect x="1.5" y="7" width="2.5" height="5" rx="0.8" fill="var(--ag-custom-token-accent, currentColor)" opacity="0.55"/>'
    + '<rect x="5.75" y="4.5" width="2.5" height="7.5" rx="0.8" fill="var(--ag-custom-token-accent, currentColor)" opacity="0.78"/>'
    + '<rect x="10" y="2" width="2.5" height="10" rx="0.8" fill="var(--ag-custom-token-accent, currentColor)"/>'
    + '</svg>';
}

function buildEl(docRef, tag, cls, text) {
  const el = docRef.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}

async function mount(ctx) {
  dispose();

  let settings = normalizeUsageSettings(typeof ctx.settings?.get === 'function' ? ctx.settings.get() : {});
  let activeLocale = 'zh-CN';
  let latestSummary = null;
  let latestHeatmapSvg = '';
  let knownSummaryRevision = null;
  let knownHeatmapRevision = null;
  let popoverOpen = false;
  let isManualRefreshing = false;
  let activePeriod = settings.activePeriod || 'allTime';
  let activeSourceFilter = 'all';
  let activeHistoryDim = mapPeriodToHistoryDimension(activePeriod, 'daily');
  let pinnedHistoryIdx = null;
  let heatEditorOpen = false;
  let colorPickerTarget = null; // null | { kind: 'level', index: 0..4 } | { kind: 'range', end: 'start'|'end' }
  let colorPickerHexInput = '';
  let colorPickerHexError = '';
  let colorPickerCopied = false;
  let heatmapPersistChain = Promise.resolve();
  let heatmapPendingPersistCount = 0;
  let sharePreviewState = null;
  let shareRenderSeq = 0;
  let csvStatusState = { text: '', tone: '', busy: false };
  const dismissedAlertIds = new Set();
  let unitNode = null;
  let panelNode = null;
  let popover = null;

  const stopHeatmapStyles = typeof ctx.styles?.inject === 'function'
    ? ctx.styles.inject(HEATMAP_STYLES_CSS, { scope: 'shadow', id: 'usage-heatmap-styles' })
    : () => {};
  const stopHistoryChartStyles = typeof ctx.styles?.inject === 'function'
    ? ctx.styles.inject(HISTORY_CHART_STYLES_CSS, { scope: 'shadow', id: 'usage-history-chart-styles' })
    : () => {};
  const stopShareCardStyles = typeof ctx.styles?.inject === 'function'
    ? ctx.styles.inject(SHARE_CARD_STYLES_CSS, { scope: 'shadow', id: 'usage-share-card-styles' })
    : () => {};
  const stopBudgetCsvStyles = typeof ctx.styles?.inject === 'function'
    ? ctx.styles.inject(BUDGET_CSV_STYLES_CSS, { scope: 'shadow', id: 'usage-budget-csv-styles' })
    : () => {};

  function resolveActiveCurrency() {
    return settings.currency || latestSummary?.currency || latestSummary?.plan?.currency || 'USD';
  }

  function resolveExchangeRate(currency) {
    if (latestSummary?.currency === currency && Number(latestSummary?.exchangeRate) > 0) {
      return Number(latestSummary.exchangeRate);
    }
    return currency === 'CNY' ? USD_TO_CNY_RATE : 1;
  }

  function resolveTierLabel() {
    return formatTierChipLabel(settings, latestSummary, activeLocale);
  }

  function formatBudgetMetricValue(val, metric, currency) {
    if (metric === 'tokens') {
      return `${formatTokensCompact(val)} Tokens`;
    }
    const sym = currency === 'CNY' ? '¥' : '$';
    return `${sym}${formatNumberWithCommas(Number(val) || 0, { decimals: 2 })}`;
  }

  function formatBudgetRateValue(rateVal, metric, currency) {
    if (metric === 'tokens') {
      return `${formatTokensCompact(rateVal)}`;
    }
    const sym = currency === 'CNY' ? '¥' : '$';
    return `${sym}${formatNumberWithCommas(Number(rateVal) || 0, { decimals: 2 })}`;
  }

  function formatBudgetForecastParts(budget, currency) {
    const forecast = budget?.forecast || null;
    if (!forecast || forecast.status === 'disabled') return null;
    const m = forecast.method || {};
    const lookback = m.lookbackDays || settings.forecastLookbackDays || 7;
    const activeDays = m.activeDays || 0;
    const spanDays = m.sampleSpanDays || 0;
    const rateText = formatBudgetRateValue(m.dailyRate || 0, budget.metric, currency);
    const methodText = t(
      activeLocale,
      'budget.forecast.method',
      '计算方法：近 {lookback} 天（有效 {active} 天 / 跨度 {span} 天）日均 {rate}/天，剩余预算 ÷ 日均速率'
    )
      .replace('{lookback}', String(lookback))
      .replace('{active}', String(activeDays))
      .replace('{span}', String(spanDays))
      .replace('{rate}', rateText);

    let summaryText = '';
    if (forecast.status === 'exhausted') {
      summaryText = t(activeLocale, 'budget.forecast.exhausted', '本周期预算已耗尽');
    } else if (forecast.status === 'zero_usage') {
      summaryText = t(activeLocale, 'budget.forecast.zeroUsage', '零用量（近 {days} 天无消耗）').replace('{days}', String(lookback));
    } else if (forecast.status === 'insufficient_data') {
      summaryText = t(activeLocale, 'budget.forecast.insufficientData', '数据不足');
    } else if (forecast.status === 'will_exhaust') {
      summaryText = t(activeLocale, 'budget.forecast.willExhaust', '预计 {date} 用完（约 {days} 天后）')
        .replace('{date}', forecast.predictedExhaustDate || '--')
        .replace('{days}', formatNumberWithCommas(forecast.daysRemaining ?? 0, { decimals: 1, trimTrailingZeros: true }));
    } else {
      summaryText = t(activeLocale, 'budget.forecast.withinBudget', '按当前速率本周期内不会耗尽（约 {days} 天余量）')
        .replace('{days}', formatNumberWithCommas(forecast.daysRemaining ?? 0, { decimals: 1, trimTrailingZeros: true }));
    }
    return { status: forecast.status, summaryText, methodText };
  }

  function renderBudgetToast(docRef, budget, currency) {
    const alert = budget?.activeAlert;
    if (!alert || !budget?.active || dismissedAlertIds.has(alert.id)) return null;
    const toast = buildEl(docRef, 'div', 'ag-usage-budget-toast');
    toast.setAttribute('data-usage-budget-toast', 'true');
    toast.setAttribute('data-budget-alert-id', alert.id);
    toast.setAttribute('data-tone', alert.tone === 'danger' ? 'danger' : 'warn');
    toast.setAttribute('role', 'status');

    const main = buildEl(docRef, 'div', 'ag-usage-budget-toast-main');
    const periodLabel = t(activeLocale, `budget.period.${alert.period}`, alert.period);
    const metricLabel = t(activeLocale, `budget.metric.${alert.metric}`, alert.metric);
    main.appendChild(buildEl(
      docRef,
      'div',
      'ag-usage-budget-toast-title',
      `${t(activeLocale, 'budget.toast.title', '预算阈值提醒')} · ${alert.threshold}%`
    ));
    const curText = formatBudgetMetricValue(alert.currentValue, alert.metric, alert.currency || currency);
    const limText = formatBudgetMetricValue(alert.limit, alert.metric, alert.currency || currency);
    const isZh = !activeLocale || String(activeLocale).toLowerCase().startsWith('zh');
    const bodyMsg = isZh
      ? `${periodLabel}${metricLabel}已达 ${curText} / ${limText}（${formatNumberWithCommas(alert.percent, { decimals: 1, trimTrailingZeros: true })}%），已跨过 ${alert.threshold}% 阈值。`
      : `${periodLabel} ${metricLabel} reached ${curText} / ${limText} (${formatNumberWithCommas(alert.percent, { decimals: 1, trimTrailingZeros: true })}%), crossing the ${alert.threshold}% threshold.`;
    main.appendChild(buildEl(docRef, 'div', 'ag-usage-budget-toast-text', bodyMsg));
    toast.appendChild(main);

    const dismissBtn = buildEl(docRef, 'button', 'ag-btn ag-usage-budget-toast-dismiss', t(activeLocale, 'budget.toast.dismiss', '关闭'));
    dismissBtn.type = 'button';
    dismissBtn.setAttribute('data-usage-budget-toast-dismiss', 'true');
    dismissBtn.addEventListener('click', () => {
      dismissedAlertIds.add(alert.id);
      renderPanel();
    });
    toast.appendChild(dismissBtn);
    return toast;
  }

  function renderBudgetCard(docRef, budget, currency) {
    if (!budget || !budget.enabled) return null;
    const card = buildEl(docRef, 'div', 'settings-card-box ag-usage-budget-card');
    card.setAttribute('data-usage-budget-card', 'true');
    card.setAttribute('data-budget-status', budget.tone || (budget.active ? 'normal' : 'unconfigured'));

    const head = buildEl(docRef, 'div', 'ag-usage-budget-head');
    const headLeft = buildEl(docRef, 'div', 'ag-usage-budget-head-left');
    headLeft.appendChild(buildEl(docRef, 'div', 'ag-card-title', t(activeLocale, 'budget.title', '预算与耗尽预测')));

    const periodLabel = t(activeLocale, `budget.period.${budget.period}`, budget.period);
    const metricLabel = t(activeLocale, `budget.metric.${budget.metric}`, budget.metric);
    const metaChip = buildEl(docRef, 'span', 'ag-chip', `${periodLabel} · ${metricLabel}`);
    metaChip.setAttribute('data-tone', 'muted');
    headLeft.appendChild(metaChip);

    let statusText = t(activeLocale, 'budget.status.normal', '正常');
    let statusTone = 'muted';
    if (!budget.active) {
      statusText = t(activeLocale, 'budget.status.unconfigured', '未设置上限');
      statusTone = 'warn';
    } else if (budget.tone === 'danger') {
      statusText = t(activeLocale, 'budget.status.danger', '已超预算');
      statusTone = 'danger';
    } else if (budget.tone === 'warn') {
      statusText = t(activeLocale, 'budget.status.warn', '已达预警阈值');
      statusTone = 'warn';
    }
    const statusChip = buildEl(docRef, 'span', 'ag-chip', statusText);
    statusChip.setAttribute('data-tone', statusTone);
    statusChip.setAttribute('data-usage-budget-status-chip', 'true');
    headLeft.appendChild(statusChip);
    head.appendChild(headLeft);

    const nums = buildEl(docRef, 'div', 'ag-usage-budget-numbers');
    if (budget.active) {
      const curText = formatBudgetMetricValue(budget.currentValue, budget.metric, budget.currency || currency);
      const limText = formatBudgetMetricValue(budget.limit, budget.metric, budget.currency || currency);
      nums.textContent = `${curText} / ${limText} (${formatNumberWithCommas(budget.percent, { decimals: 1, trimTrailingZeros: true })}%)`;
    } else {
      nums.textContent = formatBudgetMetricValue(budget.currentValue || 0, budget.metric, budget.currency || currency);
    }
    head.appendChild(nums);
    card.appendChild(head);

    if (budget.active) {
      const track = buildEl(docRef, 'div', 'ag-usage-budget-track');
      track.setAttribute('role', 'progressbar');
      track.setAttribute('aria-label', t(activeLocale, 'budget.title', '预算'));
      track.setAttribute('aria-valuemin', '0');
      track.setAttribute('aria-valuemax', '100');
      track.setAttribute('aria-valuenow', String(Math.max(0, Math.min(100, Math.round(Number(budget.percent) || 0)))));
      const fill = buildEl(docRef, 'div', 'ag-usage-budget-fill');
      fill.style?.setProperty?.('width', `${Math.max(0, Math.min(100, Number(budget.percent) || 0))}%`);
      if (budget.tone) fill.setAttribute('data-tone', budget.tone);
      track.appendChild(fill);
      for (const th of (Array.isArray(budget.thresholds) ? budget.thresholds : [])) {
        if (th > 0 && th < 100) {
          const tick = buildEl(docRef, 'span', 'ag-usage-budget-tick');
          tick.style?.setProperty?.('left', `${th}%`);
          tick.title = `${th}%`;
          track.appendChild(tick);
        }
      }
      card.appendChild(track);

      const forecastParts = formatBudgetForecastParts(budget, budget.currency || currency);
      if (forecastParts) {
        const fWrap = buildEl(docRef, 'div', 'ag-usage-budget-forecast-row');
        const fLine = buildEl(
          docRef,
          'div',
          'ag-usage-budget-forecast',
          `${t(activeLocale, 'budget.forecast.label', '耗尽预测')}: ${forecastParts.summaryText}`
        );
        fLine.setAttribute('data-usage-budget-forecast', forecastParts.status);
        const mLine = buildEl(docRef, 'div', 'ag-usage-budget-method', forecastParts.methodText);
        mLine.setAttribute('data-usage-budget-method', 'true');
        fWrap.appendChild(fLine);
        fWrap.appendChild(mLine);
        card.appendChild(fWrap);
      }
    }

    return card;
  }

  async function handleExportCsv() {
    if (csvStatusState.busy) return;
    const docRef = panelNode?.ownerDocument || globalThis.document;
    csvStatusState = {
      text: t(activeLocale, 'csv.exporting', '导出中...'),
      tone: '',
      busy: true
    };
    renderPanel();
    try {
      const currency = resolveActiveCurrency();
      const res = await ctx.bridge.post('/export-csv', {
        period: activePeriod,
        sourceFilter: activeSourceFilter,
        currency,
        locale: activeLocale
      });
      if (!res || typeof res.csv !== 'string') {
        throw new Error('Invalid CSV response');
      }
      const blob = typeof globalThis.Blob === 'function'
        ? new globalThis.Blob([res.csv], { type: 'text/csv;charset=utf-8' })
        : null;
      const dataUrl = `data:text/csv;charset=utf-8,${encodeURIComponent(res.csv)}`;
      const ok = triggerFileDownload(docRef, {
        blob,
        dataUrl,
        filename: res.filename || 'agy-usage.csv'
      });
      if (!ok) {
        throw new Error('Download unavailable');
      }
      csvStatusState = {
        text: res.rowCount > 0
          ? `${t(activeLocale, 'csv.exported', '已导出 {rows} 条明细').replace('{rows}', String(res.rowCount))} (${res.filename})`
          : t(activeLocale, 'csv.empty', '当前周期暂无可导出明细'),
        tone: res.rowCount > 0 ? '' : 'warn',
        busy: false
      };
    } catch {
      csvStatusState = {
        text: t(activeLocale, 'csv.error', 'CSV 导出失败'),
        tone: 'warn',
        busy: false
      };
    }
    renderPanel();
  }

  function selectPeriod(nextPeriod) {
    const normalized = normalizePeriodKey(nextPeriod);
    activePeriod = normalized;
    settings = { ...settings, activePeriod: normalized };
    if (
      normalized === 'today' ||
      normalized === 'currentCycle' ||
      normalized === 'week' ||
      normalized === 'month' ||
      normalized === 'year'
    ) {
      activeHistoryDim = mapPeriodToHistoryDimension(normalized, activeHistoryDim);
      pinnedHistoryIdx = null;
    }
    renderPanel();
    void renderUnit();
    if (typeof ctx.settings?.update === 'function') {
      try {
        void Promise.resolve(ctx.settings.update({ activePeriod: normalized })).catch(() => {});
      } catch {}
    }
  }

  function selectHistoryDimension(nextDim) {
    activeHistoryDim = normalizeHistoryDimension(nextDim);
    pinnedHistoryIdx = null;
    renderPanel();
  }

  function formatRoiParts(periods, currency, rate) {
    const periodRoi = periods?.roiByPeriod?.[activePeriod] || periods?.roi;
    if (!periodRoi) return null;
    const sym = periodRoi.subscriptionCurrencySymbol || '$';
    const nativeAmt = Number(periodRoi.monthlyNative ?? periodRoi.actualPaidNative ?? 0);
    const nativeText = periodRoi.billingCycle === 'free'
      ? `${sym}0 (免费)`
      : (periodRoi.billingCycle === 'yearly'
        ? `${sym}${formatNumberWithCommas(Number(periodRoi.actualPaidNative || 0), { decimals: 2 })}/年`
        : `${sym}${formatNumberWithCommas(nativeAmt, { decimals: 2 })}/月`);
    const estStr = formatCurrencyAmount(periodRoi.estimatedApiUsd || 0, currency, rate, 2);
    const paidStr = formatCurrencyAmount(periodRoi.actualPaidUsd || 0, currency, rate, 2);
    const savedUsd = Number(periodRoi.effectiveSavedUsd || 0);
    const diffLabel = savedUsd >= 0 ? '净省' : '差额';
    const diffVal = formatCurrencyAmount(Math.abs(savedUsd), currency, rate, 2);
    const mainText = `回本(${getPeriodCompactLabel(activePeriod, activeLocale, false)}): API ${estStr} - 成本 ${paidStr} = ${diffLabel} ${diffVal}`;
    const noteText = periodRoi.subscriptionCurrency !== currency
      ? `实付${nativeText}≈${paidStr}`
      : `实付${nativeText}`;
    return { mainText, noteText };
  }

  function renderCycleMetaBar(docRef, cw) {
    const metaBar = buildEl(docRef, 'div', 'ag-bar-meta');
    const chip = buildEl(docRef, 'span', 'ag-chip ag-usage-wrap-chip');
    if (cw && !cw.isFallback) {
      chip.setAttribute('data-tone', 'muted');
      chip.setAttribute('data-usage-cycle-meta', 'range');
      const winLabel = cw.windowKey === '5h'
        ? t(activeLocale, 'cycle.fiveHourLabel', '5H 窗口')
        : t(activeLocale, 'cycle.weeklyLabel', '周配额周期');
      if (cw.rangeText) {
        chip.textContent = `${winLabel} · ${cw.rangeText}`;
      } else if (cw.resetTimeText) {
        chip.textContent = `${winLabel} · ${t(activeLocale, 'cycle.resetPrefix', '重置')} ${cw.resetTimeText}`;
      } else {
        chip.textContent = winLabel;
      }
    } else {
      chip.setAttribute('data-tone', 'warn');
      chip.setAttribute('data-usage-cycle-meta', 'fallback');
      const notice = t(activeLocale, 'cycle.fallbackNotice', '暂未获取实时配额重置时间，按本周（周一 00:00 起）统计');
      chip.textContent = cw?.rangeText ? `${notice} · ${cw.rangeText}` : notice;
    }
    metaBar.appendChild(chip);
    return metaBar;
  }

  function renderWeekMetaBar(docRef, weekRange) {
    const metaBar = buildEl(docRef, 'div', 'ag-bar-meta');
    const chip = buildEl(docRef, 'span', 'ag-chip ag-usage-wrap-chip');
    chip.setAttribute('data-tone', 'muted');
    chip.setAttribute('data-usage-week-meta', 'range');
    const weekHint = t(activeLocale, 'history.weekHint', '自然周 · 周一 00:00 起');
    chip.textContent = weekRange?.rangeText ? `${weekHint} · ${weekRange.rangeText}` : weekHint;
    metaBar.appendChild(chip);
    return metaBar;
  }

  function renderHistoryCard(docRef, historyData, currency, rate) {
    if (!historyData || typeof historyData !== 'object') return null;
    const dimKey = normalizeHistoryDimension(activeHistoryDim);
    const series = historyData[dimKey];
    if (!series || !Array.isArray(series.items) || series.items.length === 0) return null;

    const currencySymbol = currency === 'CNY' ? '¥' : '$';
    const items = series.items;
    const card = buildEl(docRef, 'div', 'settings-card-box ag-usage-history-card');
    card.setAttribute('data-usage-history-card', 'true');
    card.setAttribute('data-history-dim', dimKey);

    // 标题 + 回溯窗口说明 + 4 维度切换器（同一行节省纵向空间）
    const head = buildEl(docRef, 'div', 'ag-usage-history-head');
    const titleWrap = buildEl(docRef, 'div', 'ag-usage-history-title-wrap');
    titleWrap.appendChild(buildEl(docRef, 'div', 'ag-card-title', t(activeLocale, 'history.title', '历史趋势与回溯')));
    let rangeSub = getHistoryDimensionRangeLabel(dimKey, activeLocale);
    if (dimKey === 'cycle' && series.cycleMeta) {
      const cycleKind = series.cycleMeta.isFallback
        ? t(activeLocale, 'history.weekHint', '自然周 · 周一 00:00 起')
        : (series.cycleMeta.windowKey === '5h'
          ? t(activeLocale, 'cycle.fiveHourLabel', '5H 窗口')
          : t(activeLocale, 'cycle.weeklyLabel', '周配额周期'));
      rangeSub = `${rangeSub} · ${cycleKind}`;
    } else if (dimKey === 'weekly') {
      rangeSub = `${rangeSub} · ${t(activeLocale, 'history.weekHint', '自然周 · 周一 00:00 起')}`;
    }
    titleWrap.appendChild(buildEl(docRef, 'span', 'ag-usage-history-sub', rangeSub));
    head.appendChild(titleWrap);

    // 4 维度切换器：按日 / 按周期 / 按周 / 按月
    const dimTabs = buildEl(docRef, 'div', 'ag-segmented ag-usage-history-tabs');
    dimTabs.setAttribute('role', 'tablist');
    dimTabs.setAttribute('aria-label', '历史回溯维度');
    for (const dId of VALID_HISTORY_DIMENSIONS) {
      const btn = buildEl(
        docRef,
        'button',
        `switch-pill-btn${dimKey === dId ? ' active' : ''}`,
        getHistoryDimensionLabel(dId, activeLocale)
      );
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', dimKey === dId ? 'true' : 'false');
      btn.setAttribute('data-usage-history-dim', dId);
      btn.addEventListener('click', () => {
        selectHistoryDimension(dId);
      });
      dimTabs.appendChild(btn);
    }
    head.appendChild(dimTabs);
    card.appendChild(head);

    // 图例 + 区间汇总
    const metaRow = buildEl(docRef, 'div', 'ag-usage-history-meta');
    const legend = buildEl(docRef, 'div', 'ag-usage-chart-legend');

    const barLegend = buildEl(docRef, 'span', 'ag-usage-legend-item');
    barLegend.appendChild(buildEl(docRef, 'span', 'ag-usage-legend-bar'));
    barLegend.appendChild(buildEl(docRef, 'span', '', t(activeLocale, 'history.legend.tokens', '用量 (Tokens)')));
    legend.appendChild(barLegend);

    const lineLegend = buildEl(docRef, 'span', 'ag-usage-legend-item');
    lineLegend.appendChild(buildEl(docRef, 'span', 'ag-usage-legend-line'));
    lineLegend.appendChild(buildEl(docRef, 'span', '', `${t(activeLocale, 'history.legend.cost', '参考费用')} (${currency})`));
    legend.appendChild(lineLegend);
    metaRow.appendChild(legend);

    const totalPrefix = t(activeLocale, 'history.totalPrefix', '合计');
    const activeSuffix = (series.activeBuckets > 0 && series.activeBuckets < series.count)
      ? ` · ${series.activeBuckets}/${series.count}`
      : '';
    const totalsText = `${totalPrefix} ${formatTokensCompact(series.totalTokens)} · ${formatCurrencyAmount(series.totalUsd || 0, currency, rate, 2)}${activeSuffix}`;
    metaRow.appendChild(buildEl(docRef, 'span', 'ag-usage-history-totals', totalsText));
    card.appendChild(metaRow);

    // 组合图表（左）+ 历史明细表（右）并排，使历史趋势卡片与 52 周热力图同高对齐
    const histBody = buildEl(docRef, 'div', 'ag-usage-history-body');

    // 组合图表容器（柱状图 = Tokens 用量，折线图 = 参考 API 费用）+ 悬浮 Tooltip
    const chartWrap = buildEl(docRef, 'div', 'ag-usage-chart-wrap');
    const tooltipEl = buildEl(docRef, 'div', 'ag-usage-chart-tooltip');
    tooltipEl.setAttribute('data-usage-history-tooltip', 'true');
    tooltipEl.hidden = true;
    chartWrap.appendChild(tooltipEl);

    const validPinned = Number.isInteger(pinnedHistoryIdx) && pinnedHistoryIdx >= 0 && pinnedHistoryIdx < items.length
      ? pinnedHistoryIdx
      : null;
    const chartSvg = renderHistoryComboChartSvg(series, {
      width: 360,
      height: 136,
      currency,
      exchangeRate: rate,
      currencySymbol,
      locale: activeLocale,
      activeIndex: validPinned,
      emptyText: t(activeLocale, 'history.empty', '当前维度历史窗口内暂无记录')
    });
    const chartStage = buildEl(docRef, 'div', 'ag-usage-chart-stage');
    chartStage.setAttribute('data-history-dim', dimKey);
    chartStage.setAttribute('data-history-count', String(items.length));
    chartStage.setAttribute('data-chart-svg', chartSvg);
    mountSafeChartSvg(chartStage, chartSvg, docRef);
    chartWrap.appendChild(chartStage);
    histBody.appendChild(chartWrap);

    // 历史明细表（与图表一一对应，最新时段置顶）
    const listWrap = buildEl(docRef, 'div', 'ag-usage-history-list');
    const listHead = buildEl(docRef, 'div', 'ag-usage-history-header');
    listHead.appendChild(buildEl(docRef, 'span', '', t(activeLocale, 'history.col.period', '时段')));
    listHead.appendChild(buildEl(docRef, 'span', 'ag-usage-history-num', t(activeLocale, 'history.col.tokens', '用量')));
    listHead.appendChild(buildEl(docRef, 'span', 'ag-usage-history-num', t(activeLocale, 'history.col.calls', '调用')));
    listHead.appendChild(buildEl(docRef, 'span', 'ag-usage-history-num', t(activeLocale, 'history.col.cost', '费用')));
    listWrap.appendChild(listHead);

    const rowNodesByIdx = new Map();
    const currentTag = t(activeLocale, 'history.currentTag', '当前');
    const otherLabel = t(activeLocale, 'unit.other', '其他');
    const callsColLabel = t(activeLocale, 'history.col.calls', '调用');
    const costColLabel = t(activeLocale, 'history.col.cost', '费用');

    const applyActiveBucket = (idx) => {
      const hasIdx = Number.isInteger(idx) && idx >= 0 && idx < items.length;
      for (const [rIdx, rNode] of rowNodesByIdx.entries()) {
        if (hasIdx && rIdx === idx) rNode.setAttribute('data-active', 'true');
        else rNode.removeAttribute('data-active');
      }

      // 真实浏览器下同步高亮 SVG 柱体、折线点与参考竖线
      try {
        const svgEl = chartStage.querySelector?.('svg');
        if (svgEl && typeof svgEl.querySelectorAll === 'function') {
          for (const el of svgEl.querySelectorAll('.agy-chart-bar, .agy-chart-dot, .agy-chart-guide')) {
            const elIdx = Number(el.getAttribute('data-history-idx'));
            const match = hasIdx && elIdx === idx;
            el.classList?.toggle?.('is-active', match);
            if (el.classList?.contains?.('agy-chart-dot')) {
              el.setAttribute('r', match ? '4' : '2.8');
            }
          }
        }
      } catch {}

      if (!hasIdx) {
        tooltipEl.hidden = true;
        tooltipEl.textContent = '';
        return;
      }

      const item = items[idx];
      tooltipEl.textContent = '';
      const titleText = item.isCurrent
        ? `${item.rangeText || item.label} (${currentTag})`
        : (item.rangeText || item.label);
      tooltipEl.appendChild(buildEl(docRef, 'div', 'ag-usage-tooltip-title', titleText));
      tooltipEl.appendChild(buildEl(
        docRef,
        'div',
        'ag-usage-tooltip-line',
        `Tokens: ${formatTokensCompact(item.totalTokens)} (G:${formatTokensCompact(item.geminiTokens)} · ${otherLabel}:${formatTokensCompact(item.otherTokens)})`
      ));
      tooltipEl.appendChild(buildEl(
        docRef,
        'div',
        'ag-usage-tooltip-line',
        `${costColLabel}: ${formatCurrencyAmount(item.totalUsd || 0, currency, rate, 2)} · ${callsColLabel}: ${formatNumberWithCommas(Math.max(0, Math.round(Number(item.callsCount) || 0)), { decimals: 0 })} · Cache: ${formatTokensCompact(item.cacheReadTokens || 0)}`
      ));
      tooltipEl.setAttribute('data-align', idx < items.length / 2 ? 'right' : 'left');
      tooltipEl.hidden = false;
    };

    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i];
      const row = buildEl(docRef, 'div', 'ag-usage-history-row');
      row.setAttribute('data-usage-history-row', 'true');
      row.setAttribute('data-history-idx', String(i));
      row.setAttribute('data-history-key', String(item.key || ''));
      row.setAttribute('data-is-current', item.isCurrent ? 'true' : 'false');
      row.title = item.rangeText || item.label || '';

      const periodCell = buildEl(docRef, 'span', 'ag-usage-history-period');
      periodCell.appendChild(buildEl(docRef, 'span', '', item.label || item.key || ''));
      if (item.isCurrent) {
        periodCell.appendChild(buildEl(docRef, 'span', 'ag-usage-history-tag', currentTag));
      }
      row.appendChild(periodCell);
      row.appendChild(buildEl(docRef, 'span', 'ag-usage-history-num', formatTokensCompact(item.totalTokens)));
      row.appendChild(buildEl(docRef, 'span', 'ag-usage-history-num', formatNumberWithCommas(Math.max(0, Math.round(Number(item.callsCount) || 0)), { decimals: 0 })));
      row.appendChild(buildEl(docRef, 'span', 'ag-usage-history-cost', formatCurrencyAmount(item.totalUsd || 0, currency, rate, 2)));

      row.addEventListener('mouseenter', () => { applyActiveBucket(i); });
      row.addEventListener('mouseleave', () => { applyActiveBucket(pinnedHistoryIdx); });
      row.addEventListener('click', () => {
        pinnedHistoryIdx = pinnedHistoryIdx === i ? null : i;
        applyActiveBucket(pinnedHistoryIdx);
      });

      rowNodesByIdx.set(i, row);
      listWrap.appendChild(row);
    }
    histBody.appendChild(listWrap);
    card.appendChild(histBody);

    const resolveSvgHitIdx = (ev) => {
      const hit = ev?.target?.closest?.('[data-history-idx]');
      if (!hit) return null;
      const idx = Number(hit.getAttribute('data-history-idx'));
      return Number.isInteger(idx) && idx >= 0 && idx < items.length ? idx : null;
    };
    chartStage.addEventListener('mouseover', (ev) => {
      const idx = resolveSvgHitIdx(ev);
      if (idx !== null) applyActiveBucket(idx);
    });
    chartStage.addEventListener('mousemove', (ev) => {
      const idx = resolveSvgHitIdx(ev);
      if (idx !== null) applyActiveBucket(idx);
    });
    chartStage.addEventListener('mouseleave', () => {
      applyActiveBucket(pinnedHistoryIdx);
    });
    chartStage.addEventListener('click', (ev) => {
      const idx = resolveSvgHitIdx(ev);
      if (idx !== null) {
        pinnedHistoryIdx = pinnedHistoryIdx === idx ? null : idx;
        applyActiveBucket(pinnedHistoryIdx);
      }
    });

    if (validPinned !== null) {
      applyActiveBucket(validPinned);
    }

    return card;
  }

  function buildCurrentShareCardModel(nowDate = new Date()) {
    const currency = resolveActiveCurrency();
    const rate = resolveExchangeRate(currency);
    const currencySymbol = currency === 'CNY' ? '¥' : '$';
    const periods = latestSummary?.periods || {};
    const bucket = resolvePeriodBucket(latestSummary, activePeriod);

    const chips = [resolveTierLabel(), currency];
    const costInfo = latestSummary?.plan?.costInfo;
    if (costInfo?.regionName) {
      chips.push(`${costInfo.regionFlag || ''} ${costInfo.regionName}`.trim());
    }
    chips.push(formatSourceScopeLabel(settings));
    if (latestSummary?.backfillStatus?.earliestDate) {
      chips.push(`${latestSummary.backfillStatus.earliestDate} 起`);
    }

    let rangeNote = '';
    if (activePeriod === 'currentCycle') {
      const cw = latestSummary?.cycleWindow || periods.cycleWindow || null;
      if (cw && !cw.isFallback) {
        const winLabel = cw.windowKey === '5h'
          ? t(activeLocale, 'cycle.fiveHourLabel', '5H 窗口')
          : t(activeLocale, 'cycle.weeklyLabel', '周配额周期');
        rangeNote = cw.rangeText ? `${winLabel} · ${cw.rangeText}` : winLabel;
      } else {
        const notice = t(activeLocale, 'cycle.fallbackNotice', '暂未获取实时配额重置时间，按本周（周一 00:00 起）统计');
        rangeNote = cw?.rangeText ? `${notice} · ${cw.rangeText}` : notice;
      }
    } else if (activePeriod === 'week') {
      const weekHint = t(activeLocale, 'history.weekHint', '自然周 · 周一 00:00 起');
      rangeNote = periods.weekRange?.rangeText ? `${weekHint} · ${periods.weekRange.rangeText}` : weekHint;
    }

    const totalTok = Math.max(0, Number(bucket?.totalTokens) || 0);
    const geminiTok = Math.max(0, Number(bucket?.geminiTokens) || 0);
    const otherTok = Math.max(
      0,
      bucket?.otherTokens !== undefined && bucket?.otherTokens !== null
        ? Number(bucket.otherTokens) || 0
        : Math.max(0, totalTok - geminiTok)
    );
    const cacheReadTok = Math.max(0, Number(bucket?.cacheReadTokens) || 0);
    const cachePct = totalTok > 0 ? Math.min(100, Math.round((cacheReadTok / totalTok) * 100)) : 0;
    const otherLabel = t(activeLocale, 'unit.other', '其他');

    const kpis = [
      {
        label: 'Tokens',
        value: formatTokensCompact(totalTok),
        sub: `G: ${formatTokensCompact(geminiTok)} · ${otherLabel}: ${formatTokensCompact(otherTok)}`,
        accent: 'token'
      },
      {
        label: t(activeLocale, 'kpi.refCost', '参考 API 费用'),
        value: formatCurrencyAmount(bucket?.totalUsd || 0, currency, rate, 2),
        sub: `${getPeriodFullLabel(activePeriod, activeLocale)} · ${currency}`,
        accent: 'cost'
      },
      {
        label: t(activeLocale, 'kpi.calls', '调用次数'),
        value: t(activeLocale, 'kpi.callsVal', '{count} 次').replace('{count}', formatNumberWithCommas(Math.max(0, Math.round(Number(bucket?.callsCount) || 0)), { decimals: 0 })),
        sub: formatSourceScopeLabel(settings, { locale: activeLocale })
      },
      {
        label: t(activeLocale, 'kpi.cacheRead', '缓存命中量'),
        value: formatTokensCompact(cacheReadTok),
        sub: totalTok > 0 ? t(activeLocale, 'kpi.cacheShare', '命中占比 {pct}%').replace('{pct}', String(cachePct)) : ''
      }
    ];

    const periodCells = [
      { id: 'today', label: t(activeLocale, 'period.today', '今日'), data: periods.today },
      { id: 'currentCycle', label: t(activeLocale, 'period.currentCycleShort', '本周期'), data: periods.currentCycle },
      { id: 'week', label: t(activeLocale, 'period.week', '本周'), data: periods.week },
      { id: 'month', label: t(activeLocale, 'period.month', '本月'), data: periods.month },
      { id: 'year', label: t(activeLocale, 'period.year', '今年'), data: periods.year },
      { id: 'allTime', label: t(activeLocale, 'period.allTime', '累计'), data: periods.allTime || latestSummary }
    ].map((item) => ({
      id: item.id,
      label: item.label,
      active: activePeriod === item.id,
      tokensText: formatTokensCompact(item.data?.totalTokens),
      costText: formatCurrencyAmount(item.data?.totalUsd || 0, currency, rate, 2)
    }));

    const roi = formatRoiParts(periods, currency, rate);

    const dimKey = normalizeHistoryDimension(activeHistoryDim);
    const series = latestSummary?.history?.[dimKey] || null;
    let history = null;
    if (series && Array.isArray(series.items) && series.items.length > 0) {
      let rangeSub = `${getHistoryDimensionLabel(dimKey, activeLocale)} · ${getHistoryDimensionRangeLabel(dimKey, activeLocale)}`;
      if (dimKey === 'cycle' && series.cycleMeta) {
        const cycleKind = series.cycleMeta.isFallback
          ? t(activeLocale, 'history.weekHint', '自然周 · 周一 00:00 起')
          : (series.cycleMeta.windowKey === '5h'
            ? t(activeLocale, 'cycle.fiveHourLabel', '5H 窗口')
            : t(activeLocale, 'cycle.weeklyLabel', '周配额周期'));
        rangeSub = `${rangeSub} · ${cycleKind}`;
      }
      const totalPrefix = t(activeLocale, 'history.totalPrefix', '合计');
      history = {
        dimension: dimKey,
        title: t(activeLocale, 'history.title', '历史趋势与回溯'),
        rangeSub,
        costLegend: `${t(activeLocale, 'history.legend.cost', '参考费用')} (${currency})`,
        totalsText: `${totalPrefix} ${formatTokensCompact(series.totalTokens)} · ${formatCurrencyAmount(series.totalUsd || 0, currency, rate, 2)}`,
        items: series.items
      };
    }

    const byModelEntries = Object.entries(bucket?.byModel || {}).sort((a, b) => (b[1]?.tokens || 0) - (a[1]?.tokens || 0));
    const totalForModels = Number(bucket?.totalTokens) || 1;
    const topRows = byModelEntries.slice(0, 6);
    if (byModelEntries.length > 6) {
      const rest = byModelEntries.slice(6);
      const restTokens = rest.reduce((acc, [, s]) => acc + (Number(s?.tokens) || 0), 0);
      const restCostUSD = rest.reduce((acc, [, s]) => acc + (Number(s?.costUSD) || 0), 0);
      const restPriced = rest.some(([, s]) => s?.isPriced || Number(s?.costUSD) > 0);
      topRows.push([
        `其他模型 (${formatNumberWithCommas(rest.length, { decimals: 0 })})`,
        { tokens: restTokens, costUSD: restCostUSD, isPriced: restPriced }
      ]);
    }
    const models = topRows.map(([mName, mStat]) => {
      const displayName = mName === 'unknown' ? t(activeLocale, 'panel.unknownModel', '未标注模型') : mName;
      const costText = mStat?.isPriced === false && !(Number(mStat?.costUSD) > 0)
        ? t(activeLocale, 'panel.unpriced', '未定价')
        : formatCurrencyAmount(mStat?.costUSD || 0, currency, rate, 2);
      return {
        name: displayName,
        pct: Math.max(0, Math.min(100, Math.round(((mStat?.tokens || 0) / totalForModels) * 100))),
        statText: `${formatTokensCompact(mStat?.tokens || 0)} · ${costText}`
      };
    });

    const heatmap = latestHeatmapSvg ? parseHeatmapRectsFromSvg(latestHeatmapSvg) : null;
    const heatmapSummaryLeft = heatmap
      ? `${t(activeLocale, 'heatmap.activeDaysPrefix', '近 52 周活跃')} ${formatNumberWithCommas(heatmap.activeDays, { decimals: 0 })} ${t(activeLocale, 'heatmap.activeDaysUnit', '天')}`
      : '';
    const heatmapSummaryRight = heatmap
      ? `${t(activeLocale, 'heatmap.totalPrefix', '累计')} ${formatTokensCompact(heatmap.totalTokens)} Tokens`
      : '';

    return {
      title: t(activeLocale, 'popover.title', '用量统计与计费'),
      locale: activeLocale,
      colorScheme: settings.colorScheme,
      periodKey: activePeriod,
      periodLabel: getPeriodCompactLabel(activePeriod, activeLocale, false),
      periodFullLabel: getPeriodFullLabel(activePeriod, activeLocale),
      currency,
      exchangeRate: rate,
      currencySymbol,
      chips,
      rangeNote,
      kpis,
      periodCells,
      roi,
      history,
      models,
      heatmap,
      heatmapSummaryLeft,
      heatmapSummaryRight,
      generatedAt: formatGeneratedTimestamp(nowDate)
    };
  }

  async function openSharePreview() {
    if (!latestSummary) return;
    const seq = ++shareRenderSeq;
    const activeScheme = normalizeColorScheme(settings.colorScheme);

    if (!latestHeatmapSvg) {
      await refresh({ includeHeatmap: true }).catch(() => {});
      if (seq !== shareRenderSeq) return;
    }

    // 采集与当前面板完全一致的配色（支持默认宿主动态色板与自定义配色方案 + 5 档热力图自定义色）
    applyColorSchemeToPanel(panelNode, activeScheme, settings.heatmapCustomLevels);
    const palette = resolveEffectivePalette(panelNode, activeScheme, settings.heatmapCustomLevels);
    const model = buildCurrentShareCardModel(new Date());
    const svg = renderShareCardSvg(model, { palette, colorScheme: activeScheme });

    sharePreviewState = {
      colorScheme: activeScheme,
      palette,
      model,
      svg,
      format: 'svg',
      extension: 'svg',
      dataUrl: '',
      blob: null,
      generating: true,
      statusText: t(activeLocale, 'share.generating', '正在生成...'),
      statusTone: ''
    };
    renderPanel();

    const docRef = panelNode?.ownerDocument || globalThis.document;
    const rendered = await renderShareCardPng(svg, { docRef, scale: 2 });
    if (seq !== shareRenderSeq || !sharePreviewState) return;

    sharePreviewState = {
      ...sharePreviewState,
      format: rendered.format,
      extension: rendered.extension,
      dataUrl: rendered.dataUrl,
      blob: rendered.blob,
      generating: false,
      statusText: rendered.format === 'png'
        ? `${buildShareFilename(activePeriod, new Date(), 'png')} · 2080×1420 PNG`
        : `${buildShareFilename(activePeriod, new Date(), 'svg')} · SVG`,
      statusTone: ''
    };
    renderPanel();
  }

  function closeSharePreview() {
    if (!sharePreviewState) return;
    shareRenderSeq++;
    sharePreviewState = null;
    renderPanel();
  }

  function clampPopoverWithinViewport() {
    try {
      const outer = panelNode?.parentElement;
      if (!outer?.style?.setProperty || typeof outer.getBoundingClientRect !== 'function') return;
      const winRef = outer.ownerDocument?.defaultView || globalThis.window;
      const vw = Number(winRef?.innerWidth || outer.ownerDocument?.documentElement?.clientWidth || 0);
      if (!(vw > 0)) return;
      const rect = outer.getBoundingClientRect();
      if (!rect || !(rect.width > 0)) return;
      if (rect.left < 12) {
        const maxRight = Math.max(12, Math.round(vw - rect.width - 12));
        outer.style.setProperty('right', `${maxRight}px`);
        outer.style.setProperty('left', 'auto');
      } else if (rect.right > vw - 12) {
        outer.style.setProperty('right', '12px');
        outer.style.setProperty('left', 'auto');
      }
    } catch {}
  }

  function buildSharePreviewOverlay(docRef) {
    const st = sharePreviewState;
    const overlay = buildEl(docRef, 'div', 'ag-usage-share-overlay');
    overlay.setAttribute('data-usage-share-overlay', 'true');
    overlay.setAttribute('data-share-color-scheme', st.colorScheme || 'default');
    overlay.setAttribute('data-share-theme', st.palette?.mode || 'dark');
    overlay.setAttribute('data-share-format', st.format);

    const head = buildEl(docRef, 'div', 'ag-usage-share-head');
    const titleGroup = buildEl(docRef, 'div', 'ag-usage-share-title-group');
    titleGroup.appendChild(buildEl(docRef, 'span', 'ag-usage-share-title', t(activeLocale, 'share.title', '用量分享图片预览')));
    const schemeBadge = buildEl(
      docRef,
      'span',
      'ag-chip',
      `${t(activeLocale, 'share.schemePrefix', '配色')}: ${getColorSchemeLabel(st.colorScheme, activeLocale)}`
    );
    schemeBadge.setAttribute('data-tone', 'muted');
    schemeBadge.setAttribute('data-usage-share-scheme-badge', st.colorScheme || 'default');
    titleGroup.appendChild(schemeBadge);
    head.appendChild(titleGroup);

    const headControls = buildEl(docRef, 'div', 'ag-usage-share-head-controls');
    const closeBtn = buildEl(docRef, 'button', 'ag-btn', t(activeLocale, 'share.close', '返回'));
    closeBtn.type = 'button';
    closeBtn.setAttribute('data-usage-share-close', 'true');
    closeBtn.addEventListener('click', () => { closeSharePreview(); });
    headControls.appendChild(closeBtn);
    head.appendChild(headControls);
    overlay.appendChild(head);

    const stage = buildEl(docRef, 'div', 'ag-usage-share-stage');
    if (st.format === 'png' && st.dataUrl) {
      const imgEl = buildEl(docRef, 'img', 'ag-usage-share-preview-img');
      imgEl.setAttribute('data-usage-share-img', 'true');
      imgEl.src = st.dataUrl;
      imgEl.alt = t(activeLocale, 'share.title', '用量分享图片预览');
      stage.appendChild(imgEl);
    } else {
      const svgWrap = buildEl(docRef, 'div', 'ag-usage-share-preview-svg');
      svgWrap.setAttribute('data-usage-share-svg', st.svg || '');
      mountSafeChartSvg(svgWrap, st.svg || '', docRef);
      stage.appendChild(svgWrap);
    }
    overlay.appendChild(stage);

    const bar = buildEl(docRef, 'div', 'ag-usage-share-bar');
    const statusEl = buildEl(docRef, 'span', 'ag-usage-share-status', st.statusText || '');
    statusEl.setAttribute('data-usage-share-status', 'true');
    if (st.statusTone) statusEl.setAttribute('data-tone', st.statusTone);
    bar.appendChild(statusEl);

    const actions = buildEl(docRef, 'div', 'ag-usage-share-actions');
    const canCopyPng = st.format === 'png' && Boolean(st.blob) && typeof globalThis.navigator?.clipboard?.write === 'function' && typeof globalThis.ClipboardItem === 'function';
    if (canCopyPng) {
      const copyBtn = buildEl(docRef, 'button', 'ag-btn', t(activeLocale, 'share.copy', '复制图片'));
      copyBtn.type = 'button';
      copyBtn.setAttribute('data-usage-share-copy', 'true');
      copyBtn.addEventListener('click', async () => {
        const ok = await copyPngBlobToClipboard(sharePreviewState?.blob);
        if (!sharePreviewState) return;
        sharePreviewState = {
          ...sharePreviewState,
          statusText: ok
            ? t(activeLocale, 'share.copied', '已复制到剪贴板')
            : t(activeLocale, 'share.copyFailed', '复制失败，请使用保存图片'),
          statusTone: ok ? '' : 'warn'
        };
        renderPanel();
      });
      actions.appendChild(copyBtn);
    }

    const downloadLabel = st.format === 'png'
      ? t(activeLocale, 'share.download', '保存图片')
      : t(activeLocale, 'share.downloadSvg', '保存 SVG');
    const dlBtn = buildEl(docRef, 'button', 'ag-usage-share-btn', downloadLabel);
    dlBtn.type = 'button';
    dlBtn.setAttribute('data-usage-share-download', 'true');
    if (st.generating) dlBtn.disabled = true;
    dlBtn.addEventListener('click', () => {
      if (!sharePreviewState) return;
      const filename = buildShareFilename(activePeriod, new Date(), sharePreviewState.extension);
      const ok = triggerFileDownload(docRef, {
        blob: sharePreviewState.blob,
        dataUrl: sharePreviewState.dataUrl,
        filename
      });
      sharePreviewState = {
        ...sharePreviewState,
        statusText: ok
          ? `${t(activeLocale, 'share.saved', '已保存分享图片')}: ${filename}`
          : t(activeLocale, 'share.error', '生成失败，请重试'),
        statusTone: ok ? '' : 'warn'
      };
      renderPanel();
    });
    actions.appendChild(dlBtn);
    bar.appendChild(actions);
    overlay.appendChild(bar);

    return overlay;
  }

  function getBaseHeatLevelsForPanel() {
    const scheme = normalizeColorScheme(settings.colorScheme);
    if (scheme !== 'default' && COLOR_SCHEME_PRESETS[scheme]) {
      return COLOR_SCHEME_PRESETS[scheme].heatLevels;
    }
    const mode = detectHostThemeMode(panelNode);
    return (HOST_DEFAULT_PALETTES[mode] || HOST_DEFAULT_PALETTES.dark).heatLevels;
  }

  function getEffectiveHeatLevels() {
    const base = getBaseHeatLevelsForPanel();
    return resolveHeatmapLevels(base, settings.heatmapCustomLevels);
  }

  function getEffectiveRangeEnds() {
    const parsed = parseHeatmapCustomRange(settings.heatmapCustomRange);
    if (parsed) return parsed;
    const levels = getEffectiveHeatLevels();
    const startHex = normalizeHexColor(levels[0]) || '#27272a';
    const endHex = normalizeHexColor(levels[4]) || '#8b5cf6';
    return { start: startHex, end: endHex };
  }

  function persistHeatmapColors(nextLevels, nextRange) {
    const formattedLevels = formatHeatmapCustomLevels(nextLevels);
    const formattedRange = formatHeatmapCustomRange(nextRange);
    settings = {
      ...settings,
      heatmapCustomLevels: formattedLevels,
      heatmapCustomRange: formattedRange
    };
    applyColorSchemeToPanel(panelNode, settings.colorScheme, settings.heatmapCustomLevels);
    renderPanel();
    if (typeof ctx.settings?.update !== 'function') return Promise.resolve();
    heatmapPendingPersistCount += 1;
    heatmapPersistChain = heatmapPersistChain
      .then(() => ctx.settings.update({
        heatmapCustomLevels: formattedLevels,
        heatmapCustomRange: formattedRange
      }))
      .catch(() => {})
      .finally(() => {
        heatmapPendingPersistCount = Math.max(0, heatmapPendingPersistCount - 1);
      });
    return heatmapPersistChain;
  }

  function openColorPickerFor(target, currentColor) {
    colorPickerTarget = target;
    colorPickerHexInput = normalizeHexColor(currentColor) || '#8b5cf6';
    colorPickerHexError = '';
    colorPickerCopied = false;
    renderPanel();
  }

  function applyColorToPickerTarget(validHex) {
    const hex = normalizeHexColor(validHex);
    if (!hex || !colorPickerTarget) return;
    colorPickerHexInput = hex;
    colorPickerHexError = '';
    if (colorPickerTarget.kind === 'level') {
      const levels = getEffectiveHeatLevels();
      levels[colorPickerTarget.index] = hex;
      void persistHeatmapColors(levels, parseHeatmapCustomRange(settings.heatmapCustomRange));
    } else if (colorPickerTarget.kind === 'range') {
      const range = getEffectiveRangeEnds();
      range[colorPickerTarget.end] = hex;
      const currentLevels = parseHeatmapCustomLevels(settings.heatmapCustomLevels);
      void persistHeatmapColors(currentLevels, range);
    }
  }

  function renderColorPickerPopover(docRef) {
    if (!colorPickerTarget) return null;
    const pop = buildEl(docRef, 'div', 'ag-color-picker-popover');
    pop.setAttribute('data-usage-color-picker', 'true');
    const activeHex = normalizeHexColor(colorPickerHexInput) || '#8b5cf6';
    const hsv = hexToHsv(activeHex);
    const pureHueHex = hsvToHex(hsv.h, 1, 1);

    const svPad = buildEl(docRef, 'div', 'ag-color-picker-sv');
    svPad.setAttribute('data-usage-picker-sv', 'true');
    svPad.style.setProperty('background', pureHueHex);
    svPad.appendChild(buildEl(docRef, 'div', 'ag-color-picker-sv-white'));
    svPad.appendChild(buildEl(docRef, 'div', 'ag-color-picker-sv-black'));
    const svThumb = buildEl(docRef, 'div', 'ag-color-picker-sv-thumb');
    svThumb.style.setProperty('left', `${Math.round(hsv.s * 100)}%`);
    svThumb.style.setProperty('top', `${Math.round((1 - hsv.v) * 100)}%`);
    svPad.appendChild(svThumb);

    const pickSvAt = (ev) => {
      const rect = svPad.getBoundingClientRect?.();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      const clientX = Number(ev?.clientX ?? rect.left);
      const clientY = Number(ev?.clientY ?? rect.top);
      const nextS = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const nextV = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / rect.height));
      applyColorToPickerTarget(hsvToHex(hsv.h, nextS, nextV));
    };
    svPad.addEventListener('click', pickSvAt);
    pop.appendChild(svPad);

    const hueBar = buildEl(docRef, 'div', 'ag-color-picker-hue');
    hueBar.setAttribute('data-usage-picker-hue', 'true');
    const hueThumb = buildEl(docRef, 'div', 'ag-color-picker-hue-thumb');
    hueThumb.style.setProperty('left', `${Math.round((hsv.h / 360) * 100)}%`);
    hueBar.appendChild(hueThumb);
    hueBar.addEventListener('click', (ev) => {
      const rect = hueBar.getBoundingClientRect?.();
      if (!rect || rect.width <= 0) return;
      const clientX = Number(ev?.clientX ?? rect.left);
      const nextH = Math.max(0, Math.min(359, Math.round(((clientX - rect.left) / rect.width) * 360)));
      applyColorToPickerTarget(hsvToHex(nextH, hsv.s, hsv.v));
    });
    pop.appendChild(hueBar);

    const hexRow = buildEl(docRef, 'div', 'ag-color-picker-hex-row');
    const hexInput = buildEl(docRef, 'input', 'ag-color-picker-hex-input');
    hexInput.type = 'text';
    hexInput.value = colorPickerHexInput;
    hexInput.setAttribute('maxlength', '9');
    hexInput.setAttribute('aria-label', 'HEX color');
    hexInput.setAttribute('data-usage-picker-hex-input', 'true');
    hexInput.addEventListener('input', (ev) => {
      const val = String(ev?.target?.value ?? '');
      colorPickerHexInput = val;
      const valid = normalizeHexColor(val);
      if (valid) {
        colorPickerHexError = '';
        applyColorToPickerTarget(valid);
      } else {
        colorPickerHexError = t(activeLocale, 'heatmap.hexInvalid', '请输入有效 HEX（如 #8b5cf6）');
        renderPanel();
      }
    });
    hexRow.appendChild(hexInput);

    const copyBtn = buildEl(
      docRef,
      'button',
      'ag-color-picker-btn',
      colorPickerCopied ? t(activeLocale, 'heatmap.copiedHex', '已复制') : t(activeLocale, 'heatmap.copyHex', '复制')
    );
    copyBtn.type = 'button';
    copyBtn.setAttribute('data-usage-picker-copy', 'true');
    copyBtn.addEventListener('click', async () => {
      const valid = normalizeHexColor(colorPickerHexInput);
      if (!valid) return;
      try {
        await globalThis.navigator?.clipboard?.writeText?.(valid);
      } catch {}
      colorPickerCopied = true;
      renderPanel();
    });
    hexRow.appendChild(copyBtn);

    const EyeDropperCtor = /** @type {any} */ (docRef?.defaultView)?.EyeDropper || /** @type {any} */ (globalThis.window)?.EyeDropper || /** @type {any} */ (globalThis).EyeDropper;
    if (typeof EyeDropperCtor === 'function') {
      const eyeBtn = buildEl(docRef, 'button', 'ag-color-picker-btn', t(activeLocale, 'heatmap.eyedropper', '吸管取色'));
      eyeBtn.type = 'button';
      eyeBtn.setAttribute('data-usage-picker-eyedropper', 'true');
      eyeBtn.addEventListener('click', async () => {
        try {
          const dropper = new EyeDropperCtor();
          const res = await dropper.open();
          if (res?.sRGBHex) {
            applyColorToPickerTarget(res.sRGBHex);
          }
        } catch {}
      });
      hexRow.appendChild(eyeBtn);
    }
    pop.appendChild(hexRow);

    if (colorPickerHexError) {
      const errEl = buildEl(docRef, 'div', 'ag-color-picker-error', colorPickerHexError);
      errEl.setAttribute('data-usage-picker-error', 'true');
      pop.appendChild(errEl);
    }

    const presetsRow = buildEl(docRef, 'div', 'ag-color-picker-presets');
    for (const presetHex of COLOR_PICKER_PRESETS) {
      const dot = buildEl(docRef, 'button', 'ag-color-picker-preset-dot');
      dot.type = 'button';
      dot.title = presetHex;
      dot.setAttribute('aria-label', presetHex);
      dot.setAttribute('data-usage-picker-preset', presetHex);
      dot.style.setProperty('background', presetHex);
      dot.addEventListener('click', () => {
        applyColorToPickerTarget(presetHex);
      });
      presetsRow.appendChild(dot);
    }
    pop.appendChild(presetsRow);
    return pop;
  }

  function renderHeatmapEditorDrawer(docRef) {
    if (!heatEditorOpen) return null;
    const drawer = buildEl(docRef, 'div', 'ag-heat-editor-drawer');
    drawer.setAttribute('data-usage-heat-editor', 'true');

    const head = buildEl(docRef, 'div', 'ag-heat-editor-head');
    head.appendChild(buildEl(docRef, 'span', '', t(activeLocale, 'heatmap.editorTitle', '热力图 5 档调色')));
    const closeBtn = buildEl(docRef, 'button', 'ag-heat-editor-btn', t(activeLocale, 'heatmap.closeEditor', '收起'));
    closeBtn.type = 'button';
    closeBtn.setAttribute('data-usage-heat-editor-close', 'true');
    closeBtn.addEventListener('click', () => {
      heatEditorOpen = false;
      colorPickerTarget = null;
      renderPanel();
    });
    head.appendChild(closeBtn);
    drawer.appendChild(head);

    const levels = getEffectiveHeatLevels();
    const levelsRow = buildEl(docRef, 'div', 'ag-heat-editor-levels');
    for (let i = 0; i < 5; i++) {
      const isSelected = colorPickerTarget?.kind === 'level' && colorPickerTarget.index === i;
      const slot = buildEl(docRef, 'button', 'ag-heat-editor-slot');
      slot.type = 'button';
      slot.setAttribute('data-usage-heat-level-btn', String(i));
      slot.setAttribute('data-active', isSelected ? 'true' : 'false');
      const sw = buildEl(docRef, 'span', 'ag-heat-editor-swatch');
      sw.style.setProperty('background', levels[i]);
      slot.appendChild(sw);
      const lbl = t(activeLocale, 'heatmap.levelLabel', '第 {level} 档').replace('{level}', String(i + 1));
      slot.appendChild(buildEl(docRef, 'span', '', lbl));
      slot.addEventListener('click', () => {
        if (isSelected) {
          colorPickerTarget = null;
          renderPanel();
        } else {
          openColorPickerFor({ kind: 'level', index: i }, levels[i]);
        }
      });
      levelsRow.appendChild(slot);
    }
    drawer.appendChild(levelsRow);

    const rangeEnds = getEffectiveRangeEnds();
    const rangeRow = buildEl(docRef, 'div', 'ag-heat-editor-range');
    const rangeEndsWrap = buildEl(docRef, 'div', 'ag-heat-editor-range-ends');

    for (const [endKey, labelKey, fallbackLabel] of [
      ['start', 'heatmap.lowEnd', '少端'],
      ['end', 'heatmap.highEnd', '多端']
    ]) {
      const isSelected = colorPickerTarget?.kind === 'range' && colorPickerTarget.end === endKey;
      const btn = buildEl(docRef, 'button', 'ag-heat-editor-slot');
      btn.type = 'button';
      btn.setAttribute('data-usage-heat-range-btn', endKey);
      btn.setAttribute('data-active', isSelected ? 'true' : 'false');
      const sw = buildEl(docRef, 'span', 'ag-heat-editor-swatch');
      sw.style.setProperty('background', rangeEnds[endKey]);
      btn.appendChild(sw);
      btn.appendChild(buildEl(docRef, 'span', '', t(activeLocale, labelKey, fallbackLabel)));
      btn.addEventListener('click', () => {
        if (isSelected) {
          colorPickerTarget = null;
          renderPanel();
        } else {
          openColorPickerFor({ kind: 'range', end: endKey }, rangeEnds[endKey]);
        }
      });
      rangeEndsWrap.appendChild(btn);
    }

    const interpBtn = buildEl(docRef, 'button', 'ag-heat-editor-btn', t(activeLocale, 'heatmap.interpolate', '两端插值'));
    interpBtn.type = 'button';
    interpBtn.setAttribute('data-usage-heat-interpolate', 'true');
    interpBtn.addEventListener('click', () => {
      const interpolated = interpolateHexColors(rangeEnds.start, rangeEnds.end, 5);
      if (interpolated) {
        void persistHeatmapColors(interpolated, rangeEnds);
      }
    });
    rangeEndsWrap.appendChild(interpBtn);
    rangeRow.appendChild(rangeEndsWrap);

    const actionsWrap = buildEl(docRef, 'div', 'ag-heat-editor-actions');
    const resetBtn = buildEl(docRef, 'button', 'ag-heat-editor-btn', t(activeLocale, 'heatmap.resetPreset', '恢复预设'));
    resetBtn.type = 'button';
    resetBtn.setAttribute('data-usage-heat-reset', 'true');
    resetBtn.addEventListener('click', () => {
      colorPickerTarget = null;
      colorPickerHexError = '';
      void persistHeatmapColors(null, null);
    });
    actionsWrap.appendChild(resetBtn);
    rangeRow.appendChild(actionsWrap);
    drawer.appendChild(rangeRow);

    const picker = renderColorPickerPopover(docRef);
    if (picker) drawer.appendChild(picker);

    return drawer;
  }

  function selectSourceFilter(nextSource) {
    const normalized = normalizeSourceFilter(nextSource);
    if (normalized === activeSourceFilter) return;
    activeSourceFilter = normalized;
    knownSummaryRevision = null;
    knownHeatmapRevision = null;
    renderPanel();
    void refresh({ includeHeatmap: popoverOpen });
  }

  function detectWindowSshHost() {
    try {
      const docRef = panelNode?.ownerDocument || globalThis.document;
      const title = String(docRef?.title || '');
      const titleMatch = title.match(/\[SSH:\s*([^\]]+)\]/i);
      if (titleMatch && titleMatch[1]) return titleMatch[1].trim();
      const sshEl = docRef?.querySelector?.('[aria-label*="SSH:"]');
      const aria = String(sshEl?.getAttribute?.('aria-label') || '');
      const ariaMatch = aria.match(/SSH:\s*([^\s,]+)/i);
      if (ariaMatch && ariaMatch[1]) return ariaMatch[1].trim();
    } catch {}
    return null;
  }

  function formatSyncTimeShort(tsMs) {
    if (!Number.isFinite(Number(tsMs)) || Number(tsMs) <= 0) return '';
    const dt = new Date(Number(tsMs));
    const hh = String(dt.getHours()).padStart(2, '0');
    const mm = String(dt.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  }

  function renderSourceFilterBar(docRef) {
    const sshStatus = latestSummary?.sshStatus || {};
    const hasSsh = Boolean(sshStatus.hasRecords);
    const currentSshHost = sshStatus.currentWindowSshHost || detectWindowSshHost();
    const showSshTab = hasSsh || Boolean(currentSshHost) || activeSourceFilter === 'ssh';

    const bar = buildEl(docRef, 'div', 'ag-usage-source-bar');
    bar.setAttribute('data-usage-source-bar', 'true');

    const left = buildEl(docRef, 'div', 'ag-usage-source-left');
    left.appendChild(buildEl(docRef, 'span', 'ag-usage-source-label', t(activeLocale, 'source.label', '来源')));

    const sourceTabs = buildEl(docRef, 'div', 'ag-segmented ag-usage-source-tabs');
    sourceTabs.setAttribute('role', 'tablist');
    sourceTabs.setAttribute('aria-label', t(activeLocale, 'source.label', '来源'));

    const options = [
      { id: 'all', label: t(activeLocale, 'source.all', '全部') },
      { id: 'desktop', label: t(activeLocale, 'source.desktop', '桌面端') },
      { id: 'cli', label: t(activeLocale, 'source.cli', 'CLI') }
    ];
    if (showSshTab) {
      options.push({ id: 'ssh', label: t(activeLocale, 'source.ssh', 'SSH') });
    }

    for (const opt of options) {
      const btn = buildEl(
        docRef,
        'button',
        `switch-pill-btn${activeSourceFilter === opt.id ? ' active' : ''}`,
        opt.label
      );
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', activeSourceFilter === opt.id ? 'true' : 'false');
      btn.setAttribute('data-usage-source-filter', opt.id);
      btn.addEventListener('click', () => {
        selectSourceFilter(opt.id);
      });
      sourceTabs.appendChild(btn);
    }
    left.appendChild(sourceTabs);
    bar.appendChild(left);

    if (hasSsh || currentSshHost) {
      const syncTime = formatSyncTimeShort(sshStatus.lastSyncedAt);
      const hostHint = currentSshHost || (sshStatus.hosts?.[0]?.hostLabel || '');
      const syncText = hasSsh
        ? `${t(activeLocale, 'source.sshSynced', 'SSH 已同步')}${hostHint ? ` · ${hostHint}` : ''}${syncTime ? ` (${syncTime})` : ''}`
        : `${t(activeLocale, 'source.sshUnsynced', 'SSH 未同步')}${hostHint ? ` · ${hostHint}` : ''}`;
      const syncChip = buildEl(docRef, 'span', 'ag-chip ag-usage-ssh-sync-chip', syncText);
      syncChip.setAttribute('data-tone', hasSsh ? 'muted' : 'warn');
      syncChip.setAttribute('data-usage-ssh-sync-chip', hasSsh ? 'synced' : 'unsynced');
      bar.appendChild(syncChip);
    } else if (settings.includeSshUsage) {
      const syncChip = buildEl(
        docRef,
        'span',
        'ag-chip ag-usage-ssh-sync-chip',
        t(activeLocale, 'source.sshUnsynced', 'SSH 未同步')
      );
      syncChip.setAttribute('data-tone', 'muted');
      syncChip.setAttribute('data-usage-ssh-sync-chip', 'unsynced');
      bar.appendChild(syncChip);
    }

    return bar;
  }

  function renderPanel() {
    if (!panelNode) return;
    if (latestHeatmapSvg) {
      panelNode.setAttribute?.('data-heatmap-svg', latestHeatmapSvg);
    }
    const currency = resolveActiveCurrency();
    const rate = resolveExchangeRate(currency);
    const docRef = panelNode.ownerDocument || globalThis.document;
    if (!docRef?.createElement) {
      if (!latestSummary) {
        panelNode.textContent = t(activeLocale, 'panel.noData', '暂无累计用量记录');
        return;
      }
      const periods = latestSummary.periods;
      const lines = [
        `套餐: ${resolveTierLabel()}`,
        `${t(activeLocale, 'text.scope', '范围')}: ${formatSourceScopeLabel(settings, { locale: activeLocale })} · ${getPeriodFullLabel(activePeriod, activeLocale)}`,
        `累计 Tokens: ${formatTokensCompact(latestSummary.totalTokens)} (${formatNumberWithCommas(Math.max(0, Math.round(Number(latestSummary.callsCount) || 0)), { decimals: 0 })} 次调用)`,
        `${t(activeLocale, 'kpi.refCost', '参考 API 费用')}: ${formatCurrencyAmount(latestSummary.totalUsd || 0, currency, rate, 4)}`
      ];
      if (activePeriod === 'currentCycle') {
        const cw = latestSummary.cycleWindow || periods?.cycleWindow || null;
        if (cw && !cw.isFallback) {
          const winLabel = cw.windowKey === '5h'
            ? t(activeLocale, 'cycle.fiveHourLabel', '5H 窗口')
            : t(activeLocale, 'cycle.weeklyLabel', '周配额周期');
          lines.push(cw.rangeText ? `${winLabel}: ${cw.rangeText}` : winLabel);
        } else {
          const notice = t(activeLocale, 'cycle.fallbackNotice', '暂未获取实时配额重置时间，按本周（周一 00:00 起）统计');
          lines.push(cw?.rangeText ? `${notice} · ${cw.rangeText}` : notice);
        }
      }
      if (latestSummary.backfillStatus?.earliestDate) {
        lines.push(t(activeLocale, 'text.since', '统计范围: {date} 起').replace('{date}', latestSummary.backfillStatus.earliestDate));
      }
      if (periods) {
        lines.push(
          `${t(activeLocale, 'period.summaryTitle', '分期统计')} · ${t(activeLocale, 'period.today', '今日')} ${formatTokensCompact(periods.today?.totalTokens)}`
          + ` · ${t(activeLocale, 'period.currentCycleShort', '本周期')} ${formatTokensCompact(periods.currentCycle?.totalTokens)}`
          + ` · ${t(activeLocale, 'period.week', '本周')} ${formatTokensCompact(periods.week?.totalTokens)}`
        );
      }
      if (latestSummary.history && latestSummary.history[activeHistoryDim]) {
        const hSeries = latestSummary.history[activeHistoryDim];
        lines.push(
          `历史回溯(${getHistoryDimensionRangeLabel(activeHistoryDim, activeLocale)}): ${formatTokensCompact(hSeries.totalTokens)} · ${formatCurrencyAmount(hSeries.totalUsd || 0, currency, rate, 2)}`
        );
      }
      if (latestSummary.budget?.enabled) {
        const fp = formatBudgetForecastParts(latestSummary.budget, currency);
        lines.push(`预算: ${latestSummary.budget.percent || 0}%${fp ? ` · ${fp.summaryText}` : ''}`);
      }
      panelNode.textContent = lines.join('\n');
      return;
    }

    panelNode.textContent = '';
    applyColorSchemeToPanel(panelNode, settings.colorScheme, settings.heatmapCustomLevels);
    if (sharePreviewState) {
      panelNode.setAttribute?.('data-share-open', 'true');
      if (typeof panelNode.scrollTop === 'number') panelNode.scrollTop = 0;
    } else {
      panelNode.removeAttribute?.('data-share-open');
    }

    // 宿主已统一包壳（标题 + ⚙ + ✕），内容区采用宽屏紧凑多列布局（一屏展示）
    const toolbar = buildEl(docRef, 'div', 'ag-bar-meta ag-usage-toolbar');
    const chipsWrap = buildEl(docRef, 'div', 'ag-channels-row');
    chipsWrap.appendChild(buildEl(docRef, 'span', 'ag-chip', resolveTierLabel()));
    const currChip = buildEl(docRef, 'span', 'ag-chip', currency);
    currChip.setAttribute('data-tone', 'muted');
    chipsWrap.appendChild(currChip);

    const costInfo = latestSummary?.plan?.costInfo;
    if (costInfo?.regionName) {
      const regChip = buildEl(docRef, 'span', 'ag-chip', `${costInfo.regionFlag || ''} ${costInfo.regionName}`.trim());
      regChip.setAttribute('data-tone', 'muted');
      chipsWrap.appendChild(regChip);
    }

    const hasSshRecords = Boolean(latestSummary?.sshStatus?.hasRecords);
    const scopeChip = buildEl(
      docRef,
      'span',
      'ag-chip',
      formatSourceScopeLabel(settings, { sourceFilter: activeSourceFilter, hasSshRecords, locale: activeLocale })
    );
    scopeChip.setAttribute('data-tone', (!settings.includeIdeUsage && !settings.includeCliUsage && !settings.includeSshUsage) ? 'warn' : 'muted');
    chipsWrap.appendChild(scopeChip);

    if (latestSummary?.backfillStatus?.earliestDate) {
      const rangeChip = buildEl(docRef, 'span', 'ag-chip', `${latestSummary.backfillStatus.earliestDate} 起`);
      rangeChip.setAttribute('data-tone', 'muted');
      chipsWrap.appendChild(rangeChip);
    }
    toolbar.appendChild(chipsWrap);

    const refreshBtn = buildEl(docRef, 'button', 'ag-btn ag-btn-primary');
    refreshBtn.type = 'button';
    refreshBtn.disabled = isManualRefreshing;
    refreshBtn.setAttribute('aria-busy', isManualRefreshing ? 'true' : 'false');
    const refreshIcon = buildEl(docRef, 'span', 'ag-svg-icon');
    refreshIcon.setAttribute('aria-hidden', 'true');
    refreshIcon.innerHTML = '<svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>';
    refreshBtn.appendChild(refreshIcon);
    refreshBtn.appendChild(buildEl(docRef, 'span', '', isManualRefreshing ? t(activeLocale, 'panel.refreshing', '刷新中...') : t(activeLocale, 'panel.refresh', '刷新')));
    refreshBtn.addEventListener('click', () => { void refresh({ includeHeatmap: true, manual: true }); });
    toolbar.appendChild(refreshBtn);

    if (!latestSummary) {
      panelNode.appendChild(toolbar);
      const empty = buildEl(docRef, 'div', 'settings-card-box');
      empty.appendChild(buildEl(docRef, 'div', 'ag-card-title', t(activeLocale, 'panel.noData', '暂无累计用量记录')));
      empty.appendChild(buildEl(docRef, 'div', 'ag-muted', t(activeLocale, 'panel.noDataHint', '发起任意对话或点击右上角「刷新」后将自动汇总用量与参考费用。')));
      panelNode.appendChild(empty);
      return;
    }

    const periods = latestSummary.periods || {};

    // 顶部一行整合：周期 Tab（左）+ 档位/币种/区域/来源/刷新（右）
    const topBar = buildEl(docRef, 'div', 'ag-usage-top-bar');
    const tabRow = buildEl(docRef, 'div', 'ag-segmented ag-usage-tabs');
    tabRow.setAttribute('role', 'tablist');
    tabRow.setAttribute('aria-label', t(activeLocale, 'panel.periodAria', '统计周期'));
    for (const pId of ['today', 'currentCycle', 'week', 'month', 'year', 'allTime']) {
      const btn = buildEl(
        docRef,
        'button',
        `switch-pill-btn${activePeriod === pId ? ' active' : ''}`,
        getPeriodCompactLabel(pId, activeLocale, false)
      );
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', activePeriod === pId ? 'true' : 'false');
      btn.setAttribute('data-usage-period', pId);
      btn.addEventListener('click', () => {
        selectPeriod(pId);
      });
      tabRow.appendChild(btn);
    }
    topBar.appendChild(tabRow);
    topBar.appendChild(toolbar);
    panelNode.appendChild(topBar);
    panelNode.appendChild(renderSourceFilterBar(docRef));

    if (activePeriod === 'currentCycle') {
      const cw = latestSummary.cycleWindow || periods.cycleWindow || null;
      panelNode.appendChild(renderCycleMetaBar(docRef, cw));
    } else if (activePeriod === 'week') {
      panelNode.appendChild(renderWeekMetaBar(docRef, periods.weekRange || null));
    }

    const budgetToast = renderBudgetToast(docRef, latestSummary.budget, currency);
    if (budgetToast) {
      panelNode.appendChild(budgetToast);
    }

    const bucket = resolvePeriodBucket(latestSummary, activePeriod);

    // 4 列横向 KPI 条
    const kpiGrid = buildEl(docRef, 'div', 'ag-kpi-grid');
    for (const k of [
      { label: 'Tokens', value: formatTokensCompact(bucket.totalTokens) },
      { label: t(activeLocale, 'kpi.refCost', '参考 API 费用'), value: formatCurrencyAmount(bucket.totalUsd || 0, currency, rate, 2) },
      { label: t(activeLocale, 'kpi.calls', '调用次数'), value: t(activeLocale, 'kpi.callsVal', '{count} 次').replace('{count}', formatNumberWithCommas(Math.max(0, Math.round(Number(bucket.callsCount) || 0)), { decimals: 0 })) },
      { label: t(activeLocale, 'kpi.cacheRead', '缓存命中量'), value: formatTokensCompact(bucket.cacheReadTokens || 0) }
    ]) {
      const cell = buildEl(docRef, 'div', 'ag-kpi-cell');
      cell.appendChild(buildEl(docRef, 'span', 'ag-kpi-label', k.label));
      cell.appendChild(buildEl(docRef, 'span', 'ag-kpi-value', k.value));
      kpiGrid.appendChild(cell);
    }
    panelNode.appendChild(kpiGrid);

    // 6 列横向分期统计 + 顶部同行 ROI 回本条
    if (periods.today || periods.currentCycle || periods.week || periods.month || periods.year || periods.roi) {
      const sumCard = buildEl(docRef, 'div', 'settings-card-box ag-usage-period-card');
      const periodHead = buildEl(docRef, 'div', 'ag-usage-period-head');
      periodHead.appendChild(buildEl(docRef, 'div', 'ag-card-title', t(activeLocale, 'period.summaryTitle', '分期统计')));
      const roiParts = formatRoiParts(periods, currency, rate);
      if (roiParts) {
        const roiBox = buildEl(docRef, 'div', 'ag-chip ag-usage-roi-banner');
        roiBox.appendChild(buildEl(docRef, 'span', 'ag-usage-roi-main', roiParts.mainText));
        if (roiParts.noteText) {
          roiBox.appendChild(buildEl(docRef, 'span', 'ag-usage-roi-note', roiParts.noteText));
        }
        periodHead.appendChild(roiBox);
      }
      sumCard.appendChild(periodHead);

      const pGrid = buildEl(docRef, 'div', 'ag-panel-mini-grid ag-usage-period-grid');
      for (const item of [
        { id: 'today', label: t(activeLocale, 'period.today', '今日'), data: periods.today },
        { id: 'currentCycle', label: t(activeLocale, 'period.currentCycleShort', '本周期'), data: periods.currentCycle },
        { id: 'week', label: t(activeLocale, 'period.week', '本周'), data: periods.week },
        { id: 'month', label: t(activeLocale, 'period.month', '本月'), data: periods.month },
        { id: 'year', label: t(activeLocale, 'period.year', '今年'), data: periods.year },
        { id: 'allTime', label: t(activeLocale, 'period.allTime', '累计'), data: periods.allTime || latestSummary }
      ]) {
        const cell = buildEl(docRef, 'div', 'ag-panel-mini-cell');
        if (activePeriod === item.id) {
          cell.setAttribute('data-active-period', 'true');
        }
        cell.appendChild(buildEl(docRef, 'span', 'ag-panel-mini-label', item.label));
        cell.appendChild(buildEl(docRef, 'span', 'ag-panel-mini-value', formatTokensCompact(item.data?.totalTokens)));
        cell.appendChild(buildEl(docRef, 'span', 'ag-muted', formatCurrencyAmount(item.data?.totalUsd || 0, currency, rate, 2)));
        pGrid.appendChild(cell);
      }
      sumCard.appendChild(pGrid);
      panelNode.appendChild(sumCard);
    }

    const budgetCard = renderBudgetCard(docRef, latestSummary.budget, currency);
    if (budgetCard) {
      panelNode.appendChild(budgetCard);
    }

    // 历史趋势与回溯 + 52 周用量热力图 同行并排展示
    const historyCard = renderHistoryCard(docRef, latestSummary.history, currency, rate);

    let hmCard = null;
    if (latestHeatmapSvg) {
      hmCard = buildEl(docRef, 'div', 'settings-card-box ag-usage-heatmap-card');
      hmCard.setAttribute('data-usage-heatmap-card', 'true');
      const hmHead = buildEl(docRef, 'div', 'ag-usage-heatmap-head');
      hmHead.appendChild(buildEl(docRef, 'div', 'ag-card-title', '52 周用量热力图'));
      const hmLegend = buildEl(docRef, 'button', 'ag-usage-heatmap-legend ag-usage-heatmap-legend-btn');
      hmLegend.type = 'button';
      hmLegend.setAttribute('data-usage-heatmap-legend-toggle', 'true');
      hmLegend.setAttribute('aria-expanded', heatEditorOpen ? 'true' : 'false');
      hmLegend.title = t(activeLocale, 'heatmap.editorTitle', '热力图 5 档调色');
      hmLegend.appendChild(buildEl(docRef, 'span', '', t(activeLocale, 'heatmap.less', '少')));
      for (let lvl = 0; lvl < HEAT_LEVEL_VARS.length; lvl++) {
        const swatch = buildEl(docRef, 'span', 'ag-usage-heatmap-swatch');
        swatch.style?.setProperty?.('background', HEAT_LEVEL_VARS[lvl]);
        hmLegend.appendChild(swatch);
      }
      hmLegend.appendChild(buildEl(docRef, 'span', '', t(activeLocale, 'heatmap.more', '多')));
      hmLegend.addEventListener('click', () => {
        heatEditorOpen = !heatEditorOpen;
        if (!heatEditorOpen) colorPickerTarget = null;
        renderPanel();
      });
      hmHead.appendChild(hmLegend);
      hmCard.appendChild(hmHead);

      const editorDrawer = renderHeatmapEditorDrawer(docRef);
      if (editorDrawer) {
        hmCard.appendChild(editorDrawer);
      }

      const hmBox = buildEl(docRef, 'div', 'ag-heatmap-box');
      mountSafeChartSvg(hmBox, latestHeatmapSvg, docRef);
      hmCard.appendChild(hmBox);

      const parsedHm = parseHeatmapRectsFromSvg(latestHeatmapSvg);
      const hmSummary = buildEl(docRef, 'div', 'ag-usage-heatmap-summary');
      hmSummary.appendChild(buildEl(
        docRef,
        'span',
        '',
        `${t(activeLocale, 'heatmap.activeDaysPrefix', '近 52 周活跃')} ${formatNumberWithCommas(parsedHm.activeDays, { decimals: 0 })} ${t(activeLocale, 'heatmap.activeDaysUnit', '天')}`
      ));
      hmSummary.appendChild(buildEl(
        docRef,
        'span',
        '',
        `${t(activeLocale, 'heatmap.totalPrefix', '累计')} ${formatTokensCompact(parsedHm.totalTokens)} Tokens`
      ));
      hmCard.appendChild(hmSummary);
    }

    if (historyCard || hmCard) {
      const trendHeatRow = buildEl(docRef, 'div', 'ag-usage-trend-heat-row');
      trendHeatRow.setAttribute('data-usage-trend-heat-row', 'true');
      if (!historyCard || !hmCard) {
        trendHeatRow.setAttribute('data-single-col', 'true');
      }
      if (historyCard) trendHeatRow.appendChild(historyCard);
      if (hmCard) trendHeatRow.appendChild(hmCard);
      panelNode.appendChild(trendHeatRow);
    }

    // 分模型用量分布（全宽 2 列网格，保证放大字号后模型名完整展示）
    const byModelEntries = Object.entries(bucket.byModel || {}).sort((a, b) => (b[1]?.tokens || 0) - (a[1]?.tokens || 0));
    if (byModelEntries.length) {
      const modCard = buildEl(docRef, 'div', 'settings-card-box ag-usage-models-card');
      modCard.appendChild(buildEl(docRef, 'div', 'ag-card-title', t(activeLocale, 'panel.modelsTitle', '分模型用量分布')));
      const modGrid = buildEl(docRef, 'div', 'ag-usage-models-grid');
      const totalTok = Number(bucket.totalTokens) || 1;
      const formatModelDisplayName = (name) => (name === 'unknown' ? t(activeLocale, 'panel.unknownModel', '未标注模型') : name);
      const formatModelCostText = (mStat) => (
        mStat?.isPriced === false && !(Number(mStat?.costUSD) > 0)
          ? t(activeLocale, 'panel.unpriced', '未定价')
          : formatCurrencyAmount(mStat?.costUSD || 0, currency, rate, 2)
      );
      const topRows = byModelEntries.slice(0, 6);
      if (byModelEntries.length > 6) {
        const rest = byModelEntries.slice(6);
        const restTokens = rest.reduce((acc, [, s]) => acc + (Number(s?.tokens) || 0), 0);
        const restCostUSD = rest.reduce((acc, [, s]) => acc + (Number(s?.costUSD) || 0), 0);
        const restCalls = rest.reduce((acc, [, s]) => acc + (Number(s?.calls) || 0), 0);
        const restPriced = rest.some(([, s]) => s?.isPriced || Number(s?.costUSD) > 0);
        topRows.push([
          `其他模型 (${formatNumberWithCommas(rest.length, { decimals: 0 })})`,
          { calls: restCalls, tokens: restTokens, costUSD: restCostUSD, isPriced: restPriced }
        ]);
      }
      for (const [mName, mStat] of topRows) {
        const pct = Math.max(0, Math.min(100, Math.round(((mStat?.tokens || 0) / totalTok) * 100)));
        const row = buildEl(docRef, 'div', 'ag-bar-row');
        const meta = buildEl(docRef, 'div', 'ag-bar-meta ag-usage-model-meta');
        const displayName = formatModelDisplayName(mName);
        const nameEl = buildEl(docRef, 'span', 'ag-usage-model-name', displayName);
        nameEl.title = displayName;
        meta.appendChild(nameEl);
        meta.appendChild(buildEl(docRef, 'span', 'ag-muted ag-usage-model-stat', `${formatTokensCompact(mStat?.tokens || 0)} · ${formatModelCostText(mStat)}`));
        row.appendChild(meta);
        const track = buildEl(docRef, 'div', 'ag-progress-track');
        track.setAttribute('role', 'progressbar');
        track.setAttribute('aria-label', `${displayName} 用量占比`);
        track.setAttribute('aria-valuemin', '0');
        track.setAttribute('aria-valuemax', '100');
        track.setAttribute('aria-valuenow', String(pct));
        const fill = buildEl(docRef, 'div', 'ag-progress-fill');
        fill.style?.setProperty?.('width', `${pct}%`);
        track.appendChild(fill);
        row.appendChild(track);
        modGrid.appendChild(row);
      }
      modCard.appendChild(modGrid);
      panelNode.appendChild(modCard);
    }

    // 底部操作区：CSV 导出与生成分享图片入口（包含在一屏展示范围内）
    const footer = buildEl(docRef, 'div', 'ag-usage-footer');
    footer.setAttribute('data-usage-footer', 'true');
    const footerInfo = buildEl(docRef, 'div', 'ag-usage-footer-info');
    footerInfo.appendChild(buildEl(
      docRef,
      'span',
      'ag-usage-footer-hint',
      t(activeLocale, 'share.hint', '导出当前周期用量与计费分享卡片 (PNG)')
    ));
    if (csvStatusState.text) {
      const csvStatusEl = buildEl(docRef, 'span', 'ag-usage-csv-status', csvStatusState.text);
      csvStatusEl.setAttribute('data-usage-csv-status', 'true');
      if (csvStatusState.tone) csvStatusEl.setAttribute('data-tone', csvStatusState.tone);
      footerInfo.appendChild(csvStatusEl);
    }
    footer.appendChild(footerInfo);

    const footerActions = buildEl(docRef, 'div', 'ag-usage-footer-actions');
    const csvBtn = buildEl(docRef, 'button', 'ag-usage-csv-btn');
    csvBtn.type = 'button';
    csvBtn.setAttribute('data-usage-export-csv', 'true');
    if (csvStatusState.busy) csvBtn.disabled = true;
    const csvIcon = buildEl(docRef, 'span', 'ag-svg-icon');
    csvIcon.setAttribute('aria-hidden', 'true');
    csvIcon.innerHTML = '<svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>';
    csvBtn.appendChild(csvIcon);
    csvBtn.appendChild(buildEl(docRef, 'span', '', t(activeLocale, 'csv.button', '导出 CSV')));
    csvBtn.addEventListener('click', () => {
      void handleExportCsv();
    });
    footerActions.appendChild(csvBtn);

    const shareBtn = buildEl(docRef, 'button', 'ag-usage-share-btn');
    shareBtn.type = 'button';
    shareBtn.setAttribute('data-usage-share-btn', 'true');
    const shareIcon = buildEl(docRef, 'span', 'ag-svg-icon');
    shareIcon.setAttribute('aria-hidden', 'true');
    shareIcon.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2.5"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>';
    shareBtn.appendChild(shareIcon);
    shareBtn.appendChild(buildEl(docRef, 'span', '', t(activeLocale, 'share.button', '生成分享图片')));
    shareBtn.addEventListener('click', () => {
      void openSharePreview();
    });
    footerActions.appendChild(shareBtn);
    footer.appendChild(footerActions);
    panelNode.appendChild(footer);

    if (sharePreviewState) {
      panelNode.appendChild(buildSharePreviewOverlay(docRef));
    }
  }

  async function renderUnit() {
    const text = formatUnitText(latestSummary, activePeriod, activeLocale);
    const iconSvg = buildUsageIconSvg();
    const budget = latestSummary?.budget || null;
    const tone = budget?.active ? (budget.tone || '') : '';
    const budgetSuffix = budget?.active
      ? ` · ${t(activeLocale, 'budget.title', '预算')}: ${formatNumberWithCommas(budget.percent || 0, { decimals: 1, trimTrailingZeros: true })}%`
      : '';
    const title = `${t(activeLocale, 'unit.title', '用量统计')} (${getPeriodFullLabel(activePeriod, activeLocale)} · ${formatSourceScopeLabel(settings, { sourceFilter: activeSourceFilter, hasSshRecords: Boolean(latestSummary?.sshStatus?.hasRecords), locale: activeLocale })})${budgetSuffix}`;
    if (typeof ctx.topbar?.updateUnit === 'function') {
      try {
        await ctx.topbar.updateUnit('tokens', { label: text, iconSvg, title, tone });
        return;
      } catch {}
    }
    if (!unitNode) return;
    if (tone) {
      unitNode.setAttribute?.('data-tone', tone);
      unitNode.setAttribute?.('data-risk', tone);
    } else {
      unitNode.removeAttribute?.('data-tone');
      unitNode.removeAttribute?.('data-risk');
    }
    const docRef = unitNode.ownerDocument || globalThis.document;
    if (docRef?.createElement) {
      unitNode.textContent = '';
      const iconSpan = buildEl(docRef, 'span', 'ag-unit-icon');
      iconSpan.innerHTML = iconSvg;
      const lblSpan = buildEl(docRef, 'span', 'ag-unit-label', text);
      unitNode.appendChild(iconSpan);
      unitNode.appendChild(lblSpan);
    } else {
      unitNode.textContent = text;
    }
  }

  async function refresh({ includeHeatmap = false, manual = false } = {}) {
    if (manual) {
      isManualRefreshing = true;
      renderPanel();
    }
    try {
      const sumReq = {
        ...(knownSummaryRevision !== null ? { knownRevision: knownSummaryRevision } : {}),
        sourceFilter: activeSourceFilter
      };
      const requests = [ctx.bridge.post('/summary', sumReq)];
      if (includeHeatmap) {
        const hmReq = {
          ...(knownHeatmapRevision !== null ? { knownRevision: knownHeatmapRevision } : {}),
          sourceFilter: activeSourceFilter
        };
        requests.push(ctx.bridge.post('/heatmap-svg', hmReq).catch(() => null));
      }
      const [sum, hm] = await Promise.all(requests);
      let changed = false;
      if (sum && typeof sum === 'object') {
        if (sum.unchanged === true) {
          if (sum.revision !== undefined && sum.revision !== null) {
            knownSummaryRevision = sum.revision;
          }
        } else {
          latestSummary = sum;
          if (sum.revision !== undefined && sum.revision !== null) {
            knownSummaryRevision = sum.revision;
          }
          changed = true;
        }
      }
      if (includeHeatmap && hm && typeof hm === 'object') {
        if (hm.unchanged === true) {
          if (hm.revision !== undefined && hm.revision !== null) {
            knownHeatmapRevision = hm.revision;
          }
        } else if (typeof hm.svg === 'string') {
          latestHeatmapSvg = hm.svg;
          if (hm.revision !== undefined && hm.revision !== null) {
            knownHeatmapRevision = hm.revision;
          }
          changed = true;
        }
      }
      if (changed || !latestSummary) {
        await renderUnit();
        renderPanel();
      }
    } catch {} finally {
      if (manual) {
        isManualRefreshing = false;
        renderPanel();
      }
    }
  }

  const updateLocaleFromState = (val) => {
    const next = String(val?.bcp47 || val?.locale || val?.lang || '').trim();
    if (next && next !== activeLocale) {
      activeLocale = next;
      try {
        popover?.setTitle?.(t(activeLocale, 'popover.title', '用量统计与计费'));
      } catch {}
      void renderUnit();
      renderPanel();
    }
  };

  const stopSummaryStateSub = typeof ctx.state?.subscribe === 'function'
    ? ctx.state.subscribe('state:usage.summary@1', (val) => {
        if (!val || typeof val !== 'object') return;
        latestSummary = val;
        if (val.revision !== undefined && val.revision !== null) {
          knownSummaryRevision = val.revision;
        }
        void renderUnit();
        renderPanel();
      })
    : () => {};

  let lastContextSnapKey = '';
  const stopContextSnapSub = typeof ctx.state?.subscribe === 'function'
    ? ctx.state.subscribe('state:context.snapshot@1', (val) => {
        if (!val || typeof val !== 'object' || !val.hasSession) return;
        const key = `${val.cascadeId || ''}:${val.sessionUsage?.callsCount ?? ''}:${val.used ?? ''}`;
        if (key === lastContextSnapKey) return;
        lastContextSnapKey = key;
        void refresh({ includeHeatmap: popoverOpen });
      })
    : () => {};

  if (typeof ctx.state?.get === 'function') {
    try {
      Promise.resolve(ctx.state.get('state:host.locale@1')).then(updateLocaleFromState).catch(() => {});
    } catch {}
  }

  const stopHostLocaleSub = typeof ctx.state?.subscribe === 'function'
    ? ctx.state.subscribe('state:host.locale@1', updateLocaleFromState)
    : () => {};
  const stopZhLangSub = typeof ctx.state?.subscribe === 'function'
    ? ctx.state.subscribe('state:zh-cn.lang@1', updateLocaleFromState)
    : () => {};

  popover = ctx.topbar.registerPopover({
    id: 'usage-panel',
    anchorId: 'tokens',
    title: t(activeLocale, 'popover.title', '用量统计与计费'),
    render(bodyNode) {
      bodyNode.id = 'agy-usage-panel';
      panelNode = bodyNode;
      renderPanel();
    },
    onToggle(open) {
      popoverOpen = Boolean(open);
      if (popoverOpen) {
        renderPanel();
        clampPopoverWithinViewport();
        if (typeof globalThis.requestAnimationFrame === 'function') {
          globalThis.requestAnimationFrame(() => clampPopoverWithinViewport());
        }
        void refresh({ includeHeatmap: true });
      } else if (sharePreviewState) {
        closeSharePreview();
      }
    }
  });

  const stopUnit = ctx.topbar.registerUnit({
    id: 'tokens',
    order: 20,
    label: formatUnitText(null, activePeriod, activeLocale),
    iconSvg: buildUsageIconSvg(),
    render(node) {
      unitNode = node;
    },
    onClick() {
      popover?.toggle();
    }
  });

  const refreshKeys = new Set([
    'includeIdeUsage',
    'includeCliUsage',
    'includeSshUsage',
    'heatmapCustomLevels',
    'ultraSubTier',
    'subscriptionRegion',
    'subscriptionCurrency',
    'subscriptionPriceMode',
    'actualPricePaid',
    'billingCycle',
    'currency',
    'budgetEnabled',
    'budgetPeriod',
    'budgetMetric',
    'budgetLimit',
    'budgetThresholds',
    'forecastLookbackDays'
  ]);

  const stopSettingsSub = typeof ctx.settings?.onChange === 'function'
    ? ctx.settings.onChange((nextValues, changedKeys) => {
        const prevPeriod = activePeriod;
        const prevScheme = settings.colorScheme;
        const normalizedNext = normalizeUsageSettings(nextValues);
        if (heatmapPendingPersistCount > 0) {
          normalizedNext.heatmapCustomLevels = settings.heatmapCustomLevels;
          normalizedNext.heatmapCustomRange = settings.heatmapCustomRange;
        }
        settings = normalizedNext;
        activePeriod = settings.activePeriod;
        const keys = Array.isArray(changedKeys) ? changedKeys : [];
        if (activePeriod !== prevPeriod && (keys.length === 0 || keys.includes('activePeriod'))) {
          if (
            activePeriod === 'today' ||
            activePeriod === 'currentCycle' ||
            activePeriod === 'week' ||
            activePeriod === 'month' ||
            activePeriod === 'year'
          ) {
            activeHistoryDim = mapPeriodToHistoryDimension(activePeriod, activeHistoryDim);
            pinnedHistoryIdx = null;
          }
        }
        void renderUnit();
        renderPanel();
        if (sharePreviewState && (settings.colorScheme !== prevScheme || keys.includes('colorScheme'))) {
          void openSharePreview();
        }
        if (keys.length === 0 || keys.some((k) => refreshKeys.has(k))) {
          void refresh({ includeHeatmap: popoverOpen });
        }
      })
    : () => {};

  const onKeyDown = (ev) => {
    if (ev?.key === 'Escape' && sharePreviewState) {
      ev.stopPropagation?.();
      closeSharePreview();
    }
  };
  const winRef = globalThis.window;
  const hasKeyListener = typeof winRef?.addEventListener === 'function';
  if (hasKeyListener) {
    winRef.addEventListener('keydown', onKeyDown, true);
  }

  await refresh({ includeHeatmap: false });

  disposers.push(
    () => {
      shareRenderSeq++;
      sharePreviewState = null;
      applyColorSchemeToPanel(panelNode, 'default');
      if (hasKeyListener && typeof winRef?.removeEventListener === 'function') {
        winRef.removeEventListener('keydown', onKeyDown, true);
      }
    },
    stopSummaryStateSub,
    stopContextSnapSub,
    stopSettingsSub,
    stopHostLocaleSub,
    stopZhLangSub,
    stopUnit,
    () => popover?.dispose(),
    stopHeatmapStyles,
    stopHistoryChartStyles,
    stopShareCardStyles,
    stopBudgetCsvStyles
  );
}

function dispose() {
  for (const fn of disposers) {
    try { if (typeof fn === 'function') fn(); } catch {}
  }
  disposers = [];
}

module.exports = {
  VALID_PERIOD_KEYS,
  VALID_HISTORY_DIMENSIONS,
  VALID_COLOR_SCHEMES,
  normalizePeriodKey,
  normalizeHistoryDimension,
  normalizeColorScheme,
  mapPeriodToHistoryDimension,
  getLocalizedAutoLabel,
  formatTierChipLabel,
  formatNumberWithCommas,
  formatTokensCompact,
  formatCurrencyAmount,
  formatUnitText,
  mount,
  dispose
};
