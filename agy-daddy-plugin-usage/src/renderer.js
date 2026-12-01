'use strict';

const {
  USD_TO_CNY_RATE,
  VALID_HISTORY_DIMENSIONS,
  normalizeHistoryDimension
} = require('./pricing-ledger');
const { HEATMAP_STYLES_CSS } = require('./heatmap-svg');
const { HISTORY_CHART_STYLES_CSS, renderHistoryComboChartSvg } = require('./history-chart-svg');
const LOCALE_ZH_CN = require('../locales/zh-CN.json');
const LOCALE_EN = require('../locales/en.json');

let disposers = [];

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
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    activePeriod: normalizePeriodKey(src.activePeriod),
    includeIdeUsage: src.includeIdeUsage !== false,
    includeCliUsage: src.includeCliUsage !== false,
    ultraSubTier: src.ultraSubTier || 'auto',
    subscriptionRegion: src.subscriptionRegion || 'US',
    subscriptionCurrency: src.subscriptionCurrency || 'AUTO',
    subscriptionPriceMode: src.subscriptionPriceMode === 'custom' ? 'custom' : 'preset',
    actualPricePaid: Number.isFinite(Number(src.actualPricePaid)) ? Math.max(0, Number(src.actualPricePaid)) : 0,
    billingCycle: ['monthly', 'yearly', 'free'].includes(src.billingCycle) ? src.billingCycle : 'monthly',
    currency: src.currency === 'CNY' ? 'CNY' : 'USD'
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

function formatSourceScopeLabel(settings = {}) {
  const ide = settings.includeIdeUsage !== false;
  const cli = settings.includeCliUsage !== false;
  if (ide && cli) return 'IDE + CLI';
  if (ide) return '仅 IDE';
  if (cli) return '仅 CLI';
  return '未选来源';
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
  let activePeriod = settings.activePeriod || 'allTime';
  let activeHistoryDim = mapPeriodToHistoryDimension(activePeriod, 'daily');
  let pinnedHistoryIdx = null;
  let unitNode = null;
  let panelNode = null;
  let popover = null;

  const stopHeatmapStyles = typeof ctx.styles?.inject === 'function'
    ? ctx.styles.inject(HEATMAP_STYLES_CSS, { scope: 'shadow', id: 'usage-heatmap-styles' })
    : () => {};
  const stopHistoryChartStyles = typeof ctx.styles?.inject === 'function'
    ? ctx.styles.inject(HISTORY_CHART_STYLES_CSS, { scope: 'shadow', id: 'usage-history-chart-styles' })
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

    // 标题 + 回溯窗口说明
    const head = buildEl(docRef, 'div', 'ag-usage-history-head');
    head.appendChild(buildEl(docRef, 'div', 'ag-card-title', t(activeLocale, 'history.title', '历史趋势与回溯')));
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
    head.appendChild(buildEl(docRef, 'span', 'ag-usage-history-sub', rangeSub));
    card.appendChild(head);

    // 4 维度切换器：按日 / 按周期 / 按周 / 按月
    const dimTabs = buildEl(docRef, 'div', 'ag-segmented ag-usage-history-tabs');
    for (const dId of VALID_HISTORY_DIMENSIONS) {
      const btn = buildEl(
        docRef,
        'button',
        `switch-pill-btn${dimKey === dId ? ' active' : ''}`,
        getHistoryDimensionLabel(dId, activeLocale)
      );
      btn.type = 'button';
      btn.setAttribute('data-usage-history-dim', dId);
      btn.addEventListener('click', () => {
        selectHistoryDimension(dId);
      });
      dimTabs.appendChild(btn);
    }
    card.appendChild(dimTabs);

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
    chartStage.innerHTML = chartSvg;
    chartWrap.appendChild(chartStage);
    card.appendChild(chartWrap);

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
    card.appendChild(listWrap);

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
        panelNode.textContent = '暂无累计用量记录。';
        return;
      }
      const periods = latestSummary.periods;
      const lines = [
        `套餐: ${resolveTierLabel()}`,
        `范围: ${formatSourceScopeLabel(settings)} · ${getPeriodFullLabel(activePeriod, activeLocale)}`,
        `累计 Tokens: ${formatTokensCompact(latestSummary.totalTokens)} (${formatNumberWithCommas(Math.max(0, Math.round(Number(latestSummary.callsCount) || 0)), { decimals: 0 })} 次调用)`,
        `参考 API 费用: ${formatCurrencyAmount(latestSummary.totalUsd || 0, currency, rate, 4)}`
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
        lines.push(`统计范围: ${latestSummary.backfillStatus.earliestDate} 起`);
      }
      if (periods) {
        lines.push(
          `分期统计 · ${t(activeLocale, 'period.today', '今日')} ${formatTokensCompact(periods.today?.totalTokens)}`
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
      panelNode.textContent = lines.join('\n');
      return;
    }

    panelNode.textContent = '';

    // 宿主已统一包壳（标题 + ⚙ + ✕），内容区仅渲染档位/币种/区域/来源操作栏与业务卡片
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

    const scopeChip = buildEl(docRef, 'span', 'ag-chip', formatSourceScopeLabel(settings));
    scopeChip.setAttribute('data-tone', (!settings.includeIdeUsage && !settings.includeCliUsage) ? 'warn' : 'muted');
    chipsWrap.appendChild(scopeChip);

    if (latestSummary?.backfillStatus?.earliestDate) {
      const rangeChip = buildEl(docRef, 'span', 'ag-chip', `${latestSummary.backfillStatus.earliestDate} 起`);
      rangeChip.setAttribute('data-tone', 'muted');
      chipsWrap.appendChild(rangeChip);
    }
    toolbar.appendChild(chipsWrap);

    const refreshBtn = buildEl(docRef, 'button', 'ag-btn ag-btn-primary');
    refreshBtn.type = 'button';
    const refreshIcon = buildEl(docRef, 'span', 'ag-svg-icon');
    refreshIcon.setAttribute('aria-hidden', 'true');
    refreshIcon.innerHTML = '<svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>';
    refreshBtn.appendChild(refreshIcon);
    refreshBtn.appendChild(buildEl(docRef, 'span', '', '刷新'));
    refreshBtn.addEventListener('click', () => { void refresh({ includeHeatmap: true }); });
    toolbar.appendChild(refreshBtn);
    panelNode.appendChild(toolbar);

    if (!latestSummary) {
      const empty = buildEl(docRef, 'div', 'settings-card-box');
      empty.appendChild(buildEl(docRef, 'div', 'ag-muted', '暂无累计用量记录。'));
      panelNode.appendChild(empty);
      return;
    }

    const periods = latestSummary.periods || {};
    const tabRow = buildEl(docRef, 'div', 'ag-segmented ag-usage-tabs');
    for (const pId of ['today', 'currentCycle', 'week', 'month', 'year', 'allTime']) {
      const btn = buildEl(
        docRef,
        'button',
        `switch-pill-btn${activePeriod === pId ? ' active' : ''}`,
        getPeriodCompactLabel(pId, activeLocale, false)
      );
      btn.type = 'button';
      btn.setAttribute('data-usage-period', pId);
      btn.addEventListener('click', () => {
        selectPeriod(pId);
      });
      tabRow.appendChild(btn);
    }
    panelNode.appendChild(tabRow);

    if (activePeriod === 'currentCycle') {
      const cw = latestSummary.cycleWindow || periods.cycleWindow || null;
      panelNode.appendChild(renderCycleMetaBar(docRef, cw));
    } else if (activePeriod === 'week') {
      panelNode.appendChild(renderWeekMetaBar(docRef, periods.weekRange || null));
    }

    const bucket = resolvePeriodBucket(latestSummary, activePeriod);

    const kpiGrid = buildEl(docRef, 'div', 'ag-kpi-grid');
    for (const k of [
      { label: 'Tokens', value: formatTokensCompact(bucket.totalTokens) },
      { label: '参考 API 费用', value: formatCurrencyAmount(bucket.totalUsd || 0, currency, rate, 2) },
      { label: '调用次数', value: `${formatNumberWithCommas(Math.max(0, Math.round(Number(bucket.callsCount) || 0)), { decimals: 0 })} 次` },
      { label: '缓存命中量', value: formatTokensCompact(bucket.cacheReadTokens || 0) }
    ]) {
      const cell = buildEl(docRef, 'div', 'ag-kpi-cell');
      cell.appendChild(buildEl(docRef, 'span', 'ag-kpi-label', k.label));
      cell.appendChild(buildEl(docRef, 'span', 'ag-kpi-value', k.value));
      kpiGrid.appendChild(cell);
    }
    panelNode.appendChild(kpiGrid);

    if (periods.today || periods.currentCycle || periods.week || periods.month || periods.year || periods.roi) {
      const sumCard = buildEl(docRef, 'div', 'settings-card-box');
      sumCard.appendChild(buildEl(docRef, 'div', 'ag-card-title', '分期统计'));
      const pGrid = buildEl(docRef, 'div', 'ag-panel-mini-grid ag-usage-period-grid');
      for (const item of [
        { label: t(activeLocale, 'period.today', '今日'), data: periods.today },
        { label: t(activeLocale, 'period.currentCycleShort', '本周期'), data: periods.currentCycle },
        { label: t(activeLocale, 'period.week', '本周'), data: periods.week },
        { label: t(activeLocale, 'period.month', '本月'), data: periods.month },
        { label: t(activeLocale, 'period.year', '今年'), data: periods.year },
        { label: t(activeLocale, 'period.allTime', '累计'), data: periods.allTime || latestSummary }
      ]) {
        const cell = buildEl(docRef, 'div', 'ag-panel-mini-cell');
        cell.appendChild(buildEl(docRef, 'span', 'ag-panel-mini-label', item.label));
        cell.appendChild(buildEl(docRef, 'span', 'ag-panel-mini-value', formatTokensCompact(item.data?.totalTokens)));
        cell.appendChild(buildEl(docRef, 'span', 'ag-muted', formatCurrencyAmount(item.data?.totalUsd || 0, currency, rate, 2)));
        pGrid.appendChild(cell);
      }
      sumCard.appendChild(pGrid);
      const roiParts = formatRoiParts(periods, currency, rate);
      if (roiParts) {
        const roiBox = buildEl(docRef, 'div', 'ag-chip ag-usage-roi-banner');
        roiBox.appendChild(buildEl(docRef, 'span', 'ag-usage-roi-main', roiParts.mainText));
        if (roiParts.noteText) {
          roiBox.appendChild(buildEl(docRef, 'span', 'ag-usage-roi-note', roiParts.noteText));
        }
        sumCard.appendChild(roiBox);
      }
      panelNode.appendChild(sumCard);
    }

    const historyCard = renderHistoryCard(docRef, latestSummary.history, currency, rate);
    if (historyCard) {
      panelNode.appendChild(historyCard);
    }

    if (latestHeatmapSvg) {
      const hmCard = buildEl(docRef, 'div', 'settings-card-box');
      hmCard.appendChild(buildEl(docRef, 'div', 'ag-card-title', '52 周用量热力图'));
      const hmBox = buildEl(docRef, 'div', 'ag-heatmap-box');
      hmBox.innerHTML = latestHeatmapSvg;
      hmCard.appendChild(hmBox);
      panelNode.appendChild(hmCard);
    }

    const byModelEntries = Object.entries(bucket.byModel || {}).sort((a, b) => (b[1]?.tokens || 0) - (a[1]?.tokens || 0));
    if (byModelEntries.length) {
      const modCard = buildEl(docRef, 'div', 'settings-card-box');
      modCard.appendChild(buildEl(docRef, 'div', 'ag-card-title', '分模型用量分布'));
      const totalTok = Number(bucket.totalTokens) || 1;
      const formatModelDisplayName = (name) => (name === 'unknown' ? '未标注模型' : name);
      const formatModelCostText = (mStat) => (
        mStat?.isPriced === false && !(Number(mStat?.costUSD) > 0)
          ? '未定价'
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
        const fill = buildEl(docRef, 'div', 'ag-progress-fill');
        fill.style?.setProperty?.('width', `${pct}%`);
        track.appendChild(fill);
        row.appendChild(track);
        modCard.appendChild(row);
      }
      panelNode.appendChild(modCard);
    }
  }

  async function renderUnit() {
    const text = formatUnitText(latestSummary, activePeriod, activeLocale);
    const iconSvg = buildUsageIconSvg();
    const title = `用量统计 (${getPeriodFullLabel(activePeriod, activeLocale)} · ${formatSourceScopeLabel(settings)})`;
    if (typeof ctx.topbar?.updateUnit === 'function') {
      try {
        await ctx.topbar.updateUnit('tokens', { label: text, iconSvg, title });
        return;
      } catch {}
    }
    if (!unitNode) return;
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

  async function refresh({ includeHeatmap = false } = {}) {
    try {
      const sumReq = knownSummaryRevision !== null ? { knownRevision: knownSummaryRevision } : {};
      const requests = [ctx.bridge.post('/summary', sumReq)];
      if (includeHeatmap) {
        const hmReq = knownHeatmapRevision !== null ? { knownRevision: knownHeatmapRevision } : {};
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
    } catch {}
  }

  const updateLocaleFromState = (val) => {
    const next = String(val?.bcp47 || val?.locale || val?.lang || '').trim();
    if (next && next !== activeLocale) {
      activeLocale = next;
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
        void refresh({ includeHeatmap: true });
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
    'ultraSubTier',
    'subscriptionRegion',
    'subscriptionCurrency',
    'subscriptionPriceMode',
    'actualPricePaid',
    'billingCycle',
    'currency'
  ]);

  const stopSettingsSub = typeof ctx.settings?.onChange === 'function'
    ? ctx.settings.onChange((nextValues, changedKeys) => {
        const prevPeriod = activePeriod;
        settings = normalizeUsageSettings(nextValues);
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
        if (keys.length === 0 || keys.some((k) => refreshKeys.has(k))) {
          void refresh({ includeHeatmap: popoverOpen });
        }
      })
    : () => {};

  await refresh({ includeHeatmap: false });

  disposers.push(
    stopSummaryStateSub,
    stopContextSnapSub,
    stopSettingsSub,
    stopHostLocaleSub,
    stopZhLangSub,
    stopUnit,
    () => popover?.dispose(),
    stopHeatmapStyles,
    stopHistoryChartStyles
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
  normalizePeriodKey,
  normalizeHistoryDimension,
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
