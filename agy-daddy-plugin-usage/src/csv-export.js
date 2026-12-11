// @ts-check
'use strict';

const {
  USD_TO_CNY_RATE,
  normalizePeriodKey,
  formatLocalDateStr,
  getLocalWeekMondayDate,
  resolveCallTimestampMs,
  resolveCallDateStr,
  resolveCycleWindow,
  calculateRequestApiCost,
  getCallTotalTokens
} = require('./pricing-ledger');

function sanitizeCsvFormulaCell(str) {
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

function escapeCsvCell(value) {
  const raw = value === undefined || value === null ? '' : String(value);
  const str = typeof value === 'number' ? raw : sanitizeCsvFormulaCell(raw);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildCsvFilename(periodKey = 'allTime', nowDate = new Date()) {
  const period = normalizePeriodKey(periodKey);
  const dt = nowDate instanceof Date && !Number.isNaN(nowDate.getTime()) ? nowDate : new Date();
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  return `agy-usage-${period}-${y}${m}${d}-${hh}${mm}.csv`;
}

function filterCallsByPeriod(calls = [], periodKey = 'allTime', nowMs = Date.now(), cycleWindow = null) {
  const list = Array.isArray(calls) ? calls : [];
  const period = normalizePeriodKey(periodKey);
  if (period === 'allTime') return [...list];

  const nowDt = new Date(nowMs);
  const todayStr = formatLocalDateStr(nowDt);
  const monthPrefix = todayStr.slice(0, 7);
  const yearPrefix = todayStr.slice(0, 4);

  if (period === 'currentCycle') {
    const cw = resolveCycleWindow(cycleWindow, nowMs);
    return list.filter((c) => {
      const ts = resolveCallTimestampMs(c);
      return ts >= cw.startAtMs && ts < cw.endAtMs;
    });
  }

  if (period === 'today') {
    return list.filter((c) => resolveCallDateStr(c) === todayStr);
  }

  if (period === 'week') {
    const monday = getLocalWeekMondayDate(nowDt);
    const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6, 0, 0, 0, 0);
    const weekStart = formatLocalDateStr(monday);
    const weekEnd = formatLocalDateStr(sunday);
    return list.filter((c) => {
      const ds = resolveCallDateStr(c);
      return Boolean(ds && ds >= weekStart && ds <= weekEnd);
    });
  }

  if (period === 'month') {
    return list.filter((c) => resolveCallDateStr(c).startsWith(monthPrefix));
  }

  if (period === 'year') {
    return list.filter((c) => resolveCallDateStr(c).startsWith(yearPrefix));
  }

  return [...list];
}

function formatCallDateTime(call) {
  const ts = resolveCallTimestampMs(call);
  if (ts > 0) {
    const dt = new Date(ts);
    if (!Number.isNaN(dt.getTime())) {
      const datePart = formatLocalDateStr(dt);
      const hh = String(dt.getHours()).padStart(2, '0');
      const mm = String(dt.getMinutes()).padStart(2, '0');
      const ss = String(dt.getSeconds()).padStart(2, '0');
      return `${datePart} ${hh}:${mm}:${ss}`;
    }
  }
  return resolveCallDateStr(call) || '';
}

function buildUsageCsv(calls = [], options = {}) {
  const nowMs = options.nowMs ?? Date.now();
  const periodKey = normalizePeriodKey(options.period || options.periodKey || 'allTime');
  const currency = options.currency === 'CNY' ? 'CNY' : 'USD';
  const exchangeRate = Number(options.exchangeRate) > 0
    ? Number(options.exchangeRate)
    : (currency === 'CNY' ? USD_TO_CNY_RATE : 1);
  const locale = String(options.locale || 'zh-CN').trim().toLowerCase();
  const isZh = !locale || locale.startsWith('zh');
  const includeBom = options.includeBom !== false;

  const filtered = filterCallsByPeriod(calls, periodKey, nowMs, options.cycleWindow || null);
  filtered.sort((a, b) => {
    const diff = resolveCallTimestampMs(b) - resolveCallTimestampMs(a);
    if (diff !== 0) return diff;
    return String(b?.callId || '').localeCompare(String(a?.callId || ''));
  });

  const headers = isZh
    ? [
        '日期',
        '会话 / 模型',
        '会话',
        '模型',
        '输入',
        '输出',
        '缓存读取',
        '合计',
        `估算成本 (${currency})`
      ]
    : [
        'Date',
        'Session / Model',
        'Session',
        'Model',
        'Input',
        'Output',
        'Cache Read',
        'Total',
        `Estimated Cost (${currency})`
      ];

  const lines = [headers.map(escapeCsvCell).join(',')];

  for (const call of filtered) {
    const inTok = Math.max(0, Number(call?.inputTokens ?? call?.input ?? 0) || 0);
    const cacheTok = Math.max(0, Number(call?.cacheReadTokens ?? call?.cacheTokens ?? 0) || 0);
    const outTok = Math.max(0, Number(call?.outputTokens ?? 0) || 0);
    const totalTok = getCallTotalTokens(call);

    const costRes = calculateRequestApiCost(call);
    const usd = costRes.isPriced ? costRes.costUSD : Math.max(0, Number(call?.costUSD) || 0);
    const displayCost = (usd * exchangeRate).toFixed(6);

    const session = String(call?.cascadeId || call?.sessionId || call?.conversationId || '').trim();
    const model = String(call?.model || call?.modelKey || call?.modelId || call?.modelExactId || 'unknown').trim() || 'unknown';
    const sessionModel = session ? `${session} / ${model}` : model;
    const dateText = formatCallDateTime(call);

    lines.push([
      dateText,
      sessionModel,
      session,
      model,
      inTok,
      outTok,
      cacheTok,
      totalTok,
      displayCost
    ].map(escapeCsvCell).join(','));
  }

  const body = lines.join('\r\n');
  const csv = includeBom ? `\uFEFF${body}` : body;

  return {
    csv,
    rowCount: filtered.length,
    filename: buildCsvFilename(periodKey, new Date(nowMs)),
    mimeType: 'text/csv;charset=utf-8',
    periodKey,
    currency
  };
}

module.exports = {
  escapeCsvCell,
  buildCsvFilename,
  filterCallsByPeriod,
  buildUsageCsv
};
