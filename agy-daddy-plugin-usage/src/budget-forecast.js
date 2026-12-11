// @ts-check
'use strict';

const {
  USD_TO_CNY_RATE,
  formatLocalDateStr,
  parseLocalDateStr,
  getLocalWeekMondayDate,
  resolveCallDateStr,
  calculateRequestApiCost,
  summarizeApiCost,
  getCallTotalTokens
} = require('./pricing-ledger');

const VALID_BUDGET_PERIODS = Object.freeze(['day', 'week', 'month']);
const VALID_BUDGET_METRICS = Object.freeze(['cost', 'tokens']);
const DEFAULT_BUDGET_THRESHOLDS = Object.freeze([50, 80, 100]);

function parseBudgetThresholds(raw) {
  let parts;
  if (Array.isArray(raw)) {
    parts = raw;
  } else if (typeof raw === 'string') {
    parts = raw.split(/[,，\s;]+/).filter(Boolean);
  } else if (typeof raw === 'number' && Number.isFinite(raw)) {
    parts = [raw];
  } else {
    parts = [];
  }

  const parsed = [];
  const seen = new Set();
  for (const item of parts) {
    const cleaned = typeof item === 'string' ? item.replace(/%/g, '').trim() : item;
    if (cleaned === '' || cleaned === null || cleaned === undefined) continue;
    const num = Number(cleaned);
    if (!Number.isFinite(num) || num <= 0 || num > 1000) continue;
    const rounded = Number(num.toFixed(2));
    if (!seen.has(rounded)) {
      seen.add(rounded);
      parsed.push(rounded);
    }
  }
  if (parsed.length === 0) return [...DEFAULT_BUDGET_THRESHOLDS];
  return parsed.sort((a, b) => a - b);
}

function normalizeBudgetSettings(raw = {}) {
  const src = /** @type {Record<string, any>} */ (raw && typeof raw === 'object' ? raw : {});
  const budgetEnabled = Boolean(src.budgetEnabled);
  const budgetPeriod = VALID_BUDGET_PERIODS.includes(src.budgetPeriod) ? src.budgetPeriod : 'month';
  const budgetMetric = VALID_BUDGET_METRICS.includes(src.budgetMetric) ? src.budgetMetric : 'cost';
  const rawLimit = Number(src.budgetLimit);
  const budgetLimit = Number.isFinite(rawLimit) ? Math.max(0, rawLimit) : 0;
  const thresholds = parseBudgetThresholds(src.budgetThresholds);
  const budgetThresholds = typeof src.budgetThresholds === 'string' && src.budgetThresholds.trim()
    ? src.budgetThresholds.trim()
    : thresholds.join(', ');
  const rawLookback = Number(src.forecastLookbackDays);
  const forecastLookbackDays = Number.isFinite(rawLookback)
    ? Math.max(1, Math.min(90, Math.round(rawLookback)))
    : 7;

  return {
    budgetEnabled,
    budgetPeriod,
    budgetMetric,
    budgetLimit,
    budgetThresholds,
    thresholds,
    forecastLookbackDays
  };
}

function resolveBudgetPeriodWindow(budgetPeriod = 'month', nowMs = Date.now()) {
  const period = VALID_BUDGET_PERIODS.includes(budgetPeriod) ? budgetPeriod : 'month';
  const nowDt = new Date(nowMs);
  const y = nowDt.getFullYear();
  const m = nowDt.getMonth();
  const d = nowDt.getDate();

  let startDt;
  let endDt;
  let periodKey;
  if (period === 'day') {
    startDt = new Date(y, m, d, 0, 0, 0, 0);
    endDt = new Date(y, m, d + 1, 0, 0, 0, 0);
    const startDate = formatLocalDateStr(startDt);
    return {
      period,
      periodKey: `day:${startDate}`,
      startMs: startDt.getTime(),
      endMs: endDt.getTime(),
      startDate,
      endDate: startDate,
      rangeText: startDate,
      totalDays: 1
    };
  }

  if (period === 'week') {
    startDt = getLocalWeekMondayDate(nowDt);
    endDt = new Date(startDt.getFullYear(), startDt.getMonth(), startDt.getDate() + 7, 0, 0, 0, 0);
    const lastDayDt = new Date(endDt.getTime() - 86400000);
    const startDate = formatLocalDateStr(startDt);
    const endDate = formatLocalDateStr(lastDayDt);
    return {
      period,
      periodKey: `week:${startDate}`,
      startMs: startDt.getTime(),
      endMs: endDt.getTime(),
      startDate,
      endDate,
      rangeText: `${startDate} ~ ${endDate}`,
      totalDays: 7
    };
  }

  startDt = new Date(y, m, 1, 0, 0, 0, 0);
  endDt = new Date(y, m + 1, 1, 0, 0, 0, 0);
  const lastDayDt = new Date(endDt.getTime() - 86400000);
  const startDate = formatLocalDateStr(startDt);
  const endDate = formatLocalDateStr(lastDayDt);
  periodKey = `month:${startDate.slice(0, 7)}`;
  return {
    period,
    periodKey,
    startMs: startDt.getTime(),
    endMs: endDt.getTime(),
    startDate,
    endDate,
    rangeText: `${startDate} ~ ${endDate}`,
    totalDays: lastDayDt.getDate()
  };
}

function evaluateBudgetStatus(calls = [], settings = {}, opts = {}) {
  const nowMs = opts.nowMs ?? Date.now();
  const currency = opts.currency === 'CNY' ? 'CNY' : 'USD';
  const exchangeRate = Number(opts.exchangeRate) > 0
    ? Number(opts.exchangeRate)
    : (currency === 'CNY' ? USD_TO_CNY_RATE : 1);
  const currencySymbol = currency === 'CNY' ? '¥' : '$';
  const cfg = normalizeBudgetSettings(settings);
  const window = resolveBudgetPeriodWindow(cfg.budgetPeriod, nowMs);

  const list = Array.isArray(calls) ? calls : [];
  const periodCalls = [];
  for (const c of list) {
    const ds = resolveCallDateStr(c);
    if (ds && ds >= window.startDate && ds <= window.endDate) {
      periodCalls.push(c);
    }
  }

  const summary = summarizeApiCost(periodCalls);
  const currentTokens = summary.totalTokens;
  const currentUsd = summary.totalUsd;
  const currentDisplayCost = Number((currentUsd * exchangeRate).toFixed(4));
  const currentValue = cfg.budgetMetric === 'tokens' ? currentTokens : currentDisplayCost;
  const active = Boolean(cfg.budgetEnabled && cfg.budgetLimit > 0);
  const ratio = active ? (currentValue / cfg.budgetLimit) : 0;
  const percent = active ? Number((ratio * 100).toFixed(2)) : 0;
  const crossedThresholds = active ? cfg.thresholds.filter((t) => percent >= t) : [];
  const highestCrossedThreshold = crossedThresholds.length > 0
    ? crossedThresholds[crossedThresholds.length - 1]
    : null;

  let tone = '';
  if (active && highestCrossedThreshold !== null) {
    tone = (percent >= 100 || highestCrossedThreshold >= 100) ? 'danger' : 'warn';
  }

  return {
    enabled: cfg.budgetEnabled,
    active,
    period: cfg.budgetPeriod,
    periodKey: window.periodKey,
    window,
    metric: cfg.budgetMetric,
    limit: cfg.budgetLimit,
    thresholds: cfg.thresholds,
    currency,
    exchangeRate,
    currencySymbol,
    callsCount: periodCalls.length,
    currentTokens,
    currentUsd,
    currentDisplayCost,
    currentValue,
    remainingValue: active ? Number(Math.max(0, cfg.budgetLimit - currentValue).toFixed(4)) : 0,
    ratio,
    percent,
    crossedThresholds,
    highestCrossedThreshold,
    tone
  };
}

function reconcileBudgetAlerts(evaluation, prevState = null, nowMs = Date.now()) {
  if (!evaluation || !evaluation.active) {
    return {
      nextState: prevState || null,
      newlyTriggered: [],
      alertEvent: null,
      stateChanged: false,
      reset: false
    };
  }

  const hasPrev = Boolean(prevState && typeof prevState === 'object');
  const isReset = Boolean(
    hasPrev && (
      prevState.periodKey !== evaluation.periodKey ||
      prevState.metric !== evaluation.metric
    )
  );
  const baseNotified = (!hasPrev || isReset)
    ? []
    : (Array.isArray(prevState.notifiedThresholds)
      ? prevState.notifiedThresholds.map(Number).filter(Number.isFinite)
      : []);

  const notifiedSet = new Set(baseNotified);
  const newlyTriggered = evaluation.crossedThresholds.filter((t) => !notifiedSet.has(t));
  const nextNotified = Array.from(new Set([...baseNotified, ...newlyTriggered])).sort((a, b) => a - b);
  const stateChanged = !hasPrev || isReset || newlyTriggered.length > 0;

  const nextState = stateChanged
    ? {
        periodKey: evaluation.periodKey,
        period: evaluation.period,
        metric: evaluation.metric,
        notifiedThresholds: nextNotified,
        updatedAt: nowMs
      }
    : prevState;

  let alertEvent = null;
  if (newlyTriggered.length > 0) {
    const maxThreshold = newlyTriggered[newlyTriggered.length - 1];
    alertEvent = {
      id: `${evaluation.periodKey}:${evaluation.metric}:${maxThreshold}`,
      period: evaluation.period,
      periodKey: evaluation.periodKey,
      metric: evaluation.metric,
      threshold: maxThreshold,
      newlyTriggered,
      percent: evaluation.percent,
      currentValue: evaluation.currentValue,
      limit: evaluation.limit,
      currency: evaluation.currency,
      currencySymbol: evaluation.currencySymbol,
      tone: maxThreshold >= 100 || evaluation.percent >= 100 ? 'danger' : 'warn',
      triggeredAt: nowMs
    };
  }

  return {
    nextState,
    newlyTriggered,
    alertEvent,
    stateChanged,
    reset: isReset
  };
}

function computeDepletionForecast(calls = [], evaluation, settings = {}, opts = {}) {
  const nowMs = opts.nowMs ?? Date.now();
  const cfg = normalizeBudgetSettings(settings);
  const lookbackDays = cfg.forecastLookbackDays;
  const minRequiredDays = Math.min(2, lookbackDays);
  const currency = evaluation?.currency || (opts.currency === 'CNY' ? 'CNY' : 'USD');
  const exchangeRate = Number(evaluation?.exchangeRate || opts.exchangeRate) > 0
    ? Number(evaluation?.exchangeRate || opts.exchangeRate)
    : (currency === 'CNY' ? USD_TO_CNY_RATE : 1);

  const nowDt = new Date(nowMs);
  const todayDt = new Date(nowDt.getFullYear(), nowDt.getMonth(), nowDt.getDate(), 0, 0, 0, 0);
  const windowStartDt = new Date(todayDt.getFullYear(), todayDt.getMonth(), todayDt.getDate() - (lookbackDays - 1), 0, 0, 0, 0);
  const windowStartStr = formatLocalDateStr(windowStartDt);
  const todayStr = formatLocalDateStr(todayDt);

  const dailyTotals = new Map();
  let windowTotal = 0;
  for (const c of Array.isArray(calls) ? calls : []) {
    const ds = resolveCallDateStr(c);
    if (!ds || ds < windowStartStr || ds > todayStr) continue;
    let val = 0;
    if (cfg.budgetMetric === 'tokens') {
      val = getCallTotalTokens(c);
    } else {
      const costRes = calculateRequestApiCost(c);
      const usd = costRes.isPriced ? costRes.costUSD : Math.max(0, Number(c?.costUSD) || 0);
      val = usd * exchangeRate;
    }
    if (val > 0) {
      dailyTotals.set(ds, (dailyTotals.get(ds) || 0) + val);
      windowTotal += val;
    }
  }

  const activeDays = dailyTotals.size;
  let earliestActiveDate = null;
  for (const ds of dailyTotals.keys()) {
    if (!earliestActiveDate || ds < earliestActiveDate) earliestActiveDate = ds;
  }

  let sampleSpanDays = 0;
  if (earliestActiveDate) {
    const earliestDt = parseLocalDateStr(earliestActiveDate);
    const daysSinceEarliest = earliestDt
      ? Math.max(1, Math.round((todayDt.getTime() - earliestDt.getTime()) / 86400000) + 1)
      : activeDays;
    sampleSpanDays = Math.min(lookbackDays, Math.max(activeDays, daysSinceEarliest));
  }

  const dailyRate = sampleSpanDays > 0 ? (windowTotal / sampleSpanDays) : 0;
  const baseMethod = {
    lookbackDays,
    minRequiredDays,
    activeDays,
    sampleSpanDays,
    windowStartDate: windowStartStr,
    windowEndDate: todayStr,
    windowTotal: Number(windowTotal.toFixed(6)),
    dailyRate: Number(dailyRate.toFixed(6)),
    metric: cfg.budgetMetric,
    currency
  };

  if (!evaluation || !evaluation.active) {
    return {
      status: 'disabled',
      daysRemaining: null,
      predictedExhaustAtMs: null,
      predictedExhaustDate: null,
      willExhaustInPeriod: false,
      method: baseMethod
    };
  }

  if (evaluation.currentValue >= evaluation.limit) {
    return {
      status: 'exhausted',
      daysRemaining: 0,
      predictedExhaustAtMs: nowMs,
      predictedExhaustDate: todayStr,
      willExhaustInPeriod: true,
      method: baseMethod
    };
  }

  if (windowTotal <= 0 || activeDays === 0 || dailyRate <= 0) {
    return {
      status: 'zero_usage',
      daysRemaining: null,
      predictedExhaustAtMs: null,
      predictedExhaustDate: null,
      willExhaustInPeriod: false,
      method: baseMethod
    };
  }

  if (activeDays < minRequiredDays) {
    return {
      status: 'insufficient_data',
      daysRemaining: null,
      predictedExhaustAtMs: null,
      predictedExhaustDate: null,
      willExhaustInPeriod: false,
      method: baseMethod
    };
  }

  const remaining = Math.max(0, evaluation.limit - evaluation.currentValue);
  const rawDays = remaining / dailyRate;
  const daysRemaining = Number(rawDays.toFixed(2));
  const predictedExhaustAtMs = Math.round(nowMs + rawDays * 86400000);
  const predictedExhaustDate = formatLocalDateStr(new Date(predictedExhaustAtMs));
  const willExhaustInPeriod = predictedExhaustAtMs <= evaluation.window.endMs;

  return {
    status: willExhaustInPeriod ? 'will_exhaust' : 'within_budget',
    daysRemaining,
    predictedExhaustAtMs,
    predictedExhaustDate,
    willExhaustInPeriod,
    method: baseMethod
  };
}

module.exports = {
  VALID_BUDGET_PERIODS,
  VALID_BUDGET_METRICS,
  DEFAULT_BUDGET_THRESHOLDS,
  parseBudgetThresholds,
  normalizeBudgetSettings,
  resolveBudgetPeriodWindow,
  evaluateBudgetStatus,
  reconcileBudgetAlerts,
  computeDepletionForecast
};
