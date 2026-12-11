// @ts-check
'use strict';

const { isShadowOrImageModel, normalizeModelId } = require('./context-analyzer');
const { t, normalizeLocale } = require('./i18n');

const SPEED_BENCHMARK_STORAGE_KEY = 'speed-benchmark.json';
const MAX_BENCHMARK_SAMPLES = 2000;
const MAX_BENCHMARK_AGE_MS = 90 * 24 * 60 * 60 * 1000;
const LOW_SAMPLE_THRESHOLD = 3;

const EFFORT_LABELS = Object.freeze({
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Max',
  max: 'Max',
  thinking: 'Thinking',
  default: '标准'
});

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function extractEffortTier(sample = {}) {
  const raw = String(
    sample.effort ||
    sample.reasoningEffort ||
    sample.thinkingLevel ||
    ''
  ).trim().toLowerCase();

  if (raw) {
    if (raw === 'xhigh' || raw === 'max' || raw === 'ultra') return 'max';
    if (raw === 'high' || raw === 'medium' || raw === 'low' || raw === 'minimal') return raw;
    if (raw === 'none' || raw === 'off' || raw === 'standard' || raw === 'default') return 'default';
    return raw;
  }

  const modelStr = String(sample.model || sample.modelKey || '').trim();
  const suffixMatch = modelStr.match(/(?:\(|[-_\s])(minimal|low|medium|high|xhigh|max)\)?$/i);
  if (suffixMatch) {
    const matched = suffixMatch[1].toLowerCase();
    return matched === 'xhigh' ? 'max' : matched;
  }

  if (Number(sample.thinkingTokens) > 0) {
    return 'thinking';
  }
  return 'default';
}

function formatEffortLabel(effort) {
  const key = String(effort || 'default').trim().toLowerCase() || 'default';
  return EFFORT_LABELS[key] || key.charAt(0).toUpperCase() + key.slice(1);
}

function cleanModelDisplayName(model = '', modelKey = '') {
  const raw = String(model || modelKey || 'Unknown').trim();
  return raw
    .replace(/\s*\((?:minimal|low|medium|high|xhigh|max)\)\s*$/i, '')
    .trim() || 'Unknown';
}

function normalizeBenchmarkSample(call) {
  if (!call || typeof call !== 'object') return null;
  if (call.status !== 'final' || call.isEstimated === true) return null;

  const modelRaw = String(call.modelKey || call.model || '').trim();
  if (!modelRaw || isShadowOrImageModel(modelRaw)) return null;

  const outputTokens = Number(call.outputTokens);
  const durationSec = Number(call.durationSec);
  const tps = Number(call.tps);
  const ttftSec = call.ttftSec !== null && call.ttftSec !== undefined ? Number(call.ttftSec) : null;
  const timestamp = Number(call.timestamp);

  if (!Number.isFinite(outputTokens) || outputTokens <= 0) return null;
  if (!Number.isFinite(durationSec) || durationSec <= 0) return null;
  if (!Number.isFinite(tps) || tps <= 0 || tps > 5000) return null;
  if (ttftSec !== null && (!Number.isFinite(ttftSec) || ttftSec < 0)) return null;
  if (!Number.isFinite(timestamp) || timestamp <= 0) return null;

  const callId = String(call.callId || '').trim();
  if (!callId) return null;

  const effort = extractEffortTier(call);
  const model = cleanModelDisplayName(call.model, call.modelKey);
  const modelKey = normalizeModelId(model) || model.toLowerCase();

  return {
    callId,
    model,
    modelKey,
    effort,
    effortLabel: formatEffortLabel(effort),
    outputTokens: Math.round(outputTokens),
    tps: Number(tps.toFixed(1)),
    ttftSec: ttftSec !== null ? Number(ttftSec.toFixed(2)) : null,
    durationSec: Number(durationSec.toFixed(2)),
    timestamp: Math.round(timestamp)
  };
}

function filterValidSpeedSamples(calls = []) {
  if (!Array.isArray(calls)) return [];
  const out = [];
  for (const c of calls) {
    const norm = normalizeBenchmarkSample(c);
    if (norm) out.push(norm);
  }
  return out;
}

function computeMedian(values = [], decimals = 1) {
  const nums = values
    .map((v) => Number(v))
    .filter((v) => Number.isFinite(v))
    .sort((a, b) => a - b);
  if (nums.length === 0) return null;
  const mid = Math.floor(nums.length / 2);
  const raw = nums.length % 2 === 1 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
  return Number(raw.toFixed(decimals));
}

function resolveRangeCutoffMs(range = '7d', nowMs = Date.now()) {
  if (range === '7d') return nowMs - 7 * 24 * 60 * 60 * 1000;
  if (range === '30d') return nowMs - 30 * 24 * 60 * 60 * 1000;
  return 0;
}

function aggregateBenchmarkGroups(samples = [], options = {}) {
  const range = ['7d', '30d', 'all'].includes(options.range) ? options.range : '7d';
  const nowMs = Number.isFinite(Number(options.nowMs)) ? Number(options.nowMs) : Date.now();
  const cutoffMs = resolveRangeCutoffMs(range, nowMs);
  const metric = ['tps', 'ttft', 'duration'].includes(options.metric) ? options.metric : 'tps';

  const list = Array.isArray(samples) ? samples : [];
  const filtered = list.filter((s) => s && Number(s.timestamp) >= cutoffMs);
  const byGroup = new Map();

  for (const s of filtered) {
    const effort = s.effort || 'default';
    const effortLabel = s.effortLabel || formatEffortLabel(effort);
    const model = s.model || s.modelKey || 'Unknown';
    const key = `${model} · ${effortLabel}`;
    if (!byGroup.has(key)) {
      byGroup.set(key, {
        key,
        model,
        modelKey: s.modelKey || normalizeModelId(model),
        effort,
        effortLabel,
        items: []
      });
    }
    byGroup.get(key).items.push(s);
  }

  const groups = [];
  const seriesByGroup = {};

  for (const g of byGroup.values()) {
    const items = g.items.slice().sort((a, b) => a.timestamp - b.timestamp);
    const tpsVals = items.map((i) => i.tps).filter((v) => Number.isFinite(v) && v > 0);
    const ttftVals = items.map((i) => i.ttftSec).filter((v) => v !== null && Number.isFinite(v) && v >= 0);
    const durVals = items.map((i) => i.durationSec).filter((v) => Number.isFinite(v) && v > 0);

    groups.push({
      key: g.key,
      model: g.model,
      modelKey: g.modelKey,
      effort: g.effort,
      effortLabel: g.effortLabel,
      count: items.length,
      lowSample: items.length < LOW_SAMPLE_THRESHOLD,
      medianTps: computeMedian(tpsVals, 1),
      medianTtft: computeMedian(ttftVals, 2),
      medianDuration: computeMedian(durVals, 2)
    });

    seriesByGroup[g.key] = items.slice(-60).map((i) => ({
      timestamp: i.timestamp,
      tps: i.tps,
      ttftSec: i.ttftSec,
      durationSec: i.durationSec,
      outputTokens: i.outputTokens
    }));
  }

  groups.sort((a, b) => {
    if (metric === 'ttft') {
      return (a.medianTtft ?? Infinity) - (b.medianTtft ?? Infinity);
    }
    if (metric === 'duration') {
      return (a.medianDuration ?? Infinity) - (b.medianDuration ?? Infinity);
    }
    return (b.medianTps ?? -1) - (a.medianTps ?? -1);
  });

  return {
    range,
    metric,
    totalSamples: filtered.length,
    groups,
    seriesByGroup
  };
}

function createSpeedBenchmarkStore(options = {}) {
  const storage = options.storage || null;
  const maxSamples = Number(options.maxSamples) > 0 ? Number(options.maxSamples) : MAX_BENCHMARK_SAMPLES;
  const maxAgeMs = Number(options.maxAgeMs) > 0 ? Number(options.maxAgeMs) : MAX_BENCHMARK_AGE_MS;
  const byCallId = new Map();
  let loaded = false;

  function prune(nowMs = Date.now()) {
    const cutoff = nowMs - maxAgeMs;
    for (const [id, item] of byCallId.entries()) {
      if (!item || item.timestamp < cutoff) {
        byCallId.delete(id);
      }
    }
    if (byCallId.size > maxSamples) {
      const sorted = Array.from(byCallId.values()).sort((a, b) => a.timestamp - b.timestamp);
      const dropCount = sorted.length - maxSamples;
      for (let i = 0; i < dropCount; i++) {
        byCallId.delete(sorted[i].callId);
      }
    }
  }

  async function ensureLoaded() {
    if (loaded) return;
    loaded = true;
    if (!storage) return;
    try {
      let data = null;
      if (typeof storage.readJsonAsync === 'function') {
        data = await storage.readJsonAsync(SPEED_BENCHMARK_STORAGE_KEY);
      } else if (typeof storage.readJson === 'function') {
        data = storage.readJson(SPEED_BENCHMARK_STORAGE_KEY);
      }
      const rows = Array.isArray(data?.samples) ? data.samples : [];
      for (const r of rows) {
        if (r && r.callId && Number.isFinite(Number(r.tps)) && Number.isFinite(Number(r.timestamp))) {
          byCallId.set(String(r.callId), r);
        }
      }
      prune();
    } catch {}
  }

  async function persist() {
    if (!storage) return;
    const payload = {
      version: 1,
      updatedAt: Date.now(),
      samples: Array.from(byCallId.values()).sort((a, b) => a.timestamp - b.timestamp)
    };
    try {
      if (typeof storage.writeJsonAsync === 'function') {
        await storage.writeJsonAsync(SPEED_BENCHMARK_STORAGE_KEY, payload);
      } else if (typeof storage.writeJson === 'function') {
        storage.writeJson(SPEED_BENCHMARK_STORAGE_KEY, payload);
      }
    } catch {}
  }

  async function recordCalls(calls = [], opts = {}) {
    if (opts.enabled === false) return 0;
    await ensureLoaded();
    const valid = filterValidSpeedSamples(calls);
    let added = 0;
    for (const s of valid) {
      if (!byCallId.has(s.callId)) {
        byCallId.set(s.callId, s);
        added += 1;
      }
    }
    if (added > 0) {
      prune();
      await persist();
    }
    return added;
  }

  async function query(opts = {}) {
    await ensureLoaded();
    prune(opts.nowMs);
    return aggregateBenchmarkGroups(Array.from(byCallId.values()), opts);
  }

  return {
    ensureLoaded,
    recordCalls,
    query,
    size() {
      return byCallId.size;
    }
  };
}

function getMetricValue(group, metric) {
  if (metric === 'ttft') return group.medianTtft;
  if (metric === 'duration') return group.medianDuration;
  return group.medianTps;
}

function formatMetricValue(val, metric) {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return '--';
  const n = Number(val);
  if (metric === 'ttft' || metric === 'duration') return `${n.toFixed(2)}s`;
  return `${n.toFixed(1)} tok/s`;
}

function renderBenchmarkBarChartSvg(groups = [], metric = 'tps', options = {}) {
  const list = Array.isArray(groups)
    ? groups.filter((g) => getMetricValue(g, metric) !== null)
    : [];

  if (list.length === 0) {
    return '';
  }

  const locale = normalizeLocale(options.locale) || 'zh-CN';
  const width = Number(options.width) || 336;
  const rowH = 34;
  const padTop = 6;
  const padBottom = 6;
  const height = padTop + list.length * rowH + padBottom;
  const maxVal = Math.max(...list.map((g) => Number(getMetricValue(g, metric)) || 0), 0.01);
  const barMaxW = Math.max(80, width - 90);

  const rowsSvg = list.map((g, idx) => {
    const y = padTop + idx * rowH;
    const val = Number(getMetricValue(g, metric));
    const ratio = Math.max(0.06, Math.min(1, val / maxVal));
    const barW = Number((ratio * barMaxW).toFixed(1));
    const valText = formatMetricValue(val, metric);
    const lowTag = g.lowSample ? t(locale, 'bench.lowSampleTag') : '';
    const titleText = t(locale, 'bench.barTip', {
      key: g.key,
      count: g.count,
      lowDetail: g.lowSample ? t(locale, 'bench.lowSampleDetail') : '',
      val: valText
    });
    const barFill = g.lowSample
      ? 'var(--ag-ring-warn, #f59e0b)'
      : 'var(--ag-text-primary, #18181b)';
    const barOpacity = g.lowSample ? '0.68' : '0.88';

    return `<g class="ag-bench-bar-row" data-group-key="${escapeHtml(g.key)}">`
      + `<title>${escapeHtml(titleText)}</title>`
      + `<text x="0" y="${y + 11}" font-size="11" font-weight="500" fill="var(--ag-text-primary, #18181b)">${escapeHtml(g.key)}${lowTag ? `<tspan fill="var(--ag-text-warn, #9a5400)" font-size="10">${escapeHtml(lowTag)}</tspan>` : ''}</text>`
      + `<rect x="0" y="${y + 16}" width="${barMaxW}" height="8" rx="4" fill="var(--ag-bg-control, rgba(113,113,122,0.14))"/>`
      + `<rect x="0" y="${y + 16}" width="${barW}" height="8" rx="4" fill="${barFill}" fill-opacity="${barOpacity}"/>`
      + `<text x="${width}" y="${y + 23}" text-anchor="end" font-size="11" font-weight="600" style="font-variant-numeric:tabular-nums" fill="var(--ag-text-secondary, #52525b)">${escapeHtml(valText)}</text>`
      + `</g>`;
  }).join('');

  return `<svg class="ag-bench-svg" viewBox="0 0 ${width} ${height}" width="100%" height="${height}" role="img" aria-label="${escapeHtml(t(locale, 'bench.barAria'))}">${rowsSvg}</svg>`;
}

function renderBenchmarkTrendSvg(points = [], metric = 'tps', options = {}) {
  const list = (Array.isArray(points) ? points : []).filter((p) => {
    const v = metric === 'ttft' ? p.ttftSec : (metric === 'duration' ? p.durationSec : p.tps);
    return v !== null && v !== undefined && Number.isFinite(Number(v));
  });

  if (list.length === 0) {
    return '';
  }

  const locale = normalizeLocale(options.locale) || 'zh-CN';
  const width = Number(options.width) || 336;
  const height = Number(options.height) || 110;
  const padL = 8;
  const padR = 8;
  const padT = 14;
  const padB = 18;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const vals = list.map((p) => Number(metric === 'ttft' ? p.ttftSec : (metric === 'duration' ? p.durationSec : p.tps)));
  const minVal = Math.min(...vals);
  const maxVal = Math.max(...vals);
  const span = maxVal - minVal > 0.001 ? (maxVal - minVal) : Math.max(1, maxVal * 0.2);

  const coords = list.map((p, idx) => {
    const x = list.length === 1
      ? padL + plotW / 2
      : padL + (idx / (list.length - 1)) * plotW;
    const val = vals[idx];
    const normY = (val - minVal) / span;
    const y = padT + plotH - normY * plotH;
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)), val, point: p };
  });

  const polyPoints = coords.map((c) => `${c.x},${c.y}`).join(' ');
  const dotsSvg = coords.map((c) => {
    const d = new Date(c.point.timestamp);
    const dateStr = Number.isFinite(d.getTime()) ? `${d.getMonth() + 1}/${d.getDate()}` : '';
    const valLabel = formatMetricValue(c.val, metric);
    const tip = `${dateStr ? `${dateStr} · ` : ''}${valLabel} · ${c.point.outputTokens || 0} tok`;
    return `<circle cx="${c.x}" cy="${c.y}" r="3" fill="var(--ag-text-primary, #18181b)" stroke="var(--ag-bg-card, #ffffff)" stroke-width="1.2"><title>${escapeHtml(tip)}</title></circle>`;
  }).join('');

  const minLabel = formatMetricValue(minVal, metric);
  const maxLabel = formatMetricValue(maxVal, metric);

  return `<svg class="ag-bench-trend-svg" viewBox="0 0 ${width} ${height}" width="100%" height="${height}" role="img" aria-label="${escapeHtml(t(locale, 'bench.trendAria'))}">`
    + `<line x1="${padL}" y1="${padT}" x2="${width - padR}" y2="${padT}" stroke="var(--ag-border-subcard, rgba(113,113,122,0.16))" stroke-dasharray="2 2"/>`
    + `<line x1="${padL}" y1="${padT + plotH}" x2="${width - padR}" y2="${padT + plotH}" stroke="var(--ag-border-subcard, rgba(113,113,122,0.16))"/>`
    + `<text x="${padL}" y="${padT - 3}" font-size="9.5" fill="var(--ag-text-muted, #71717a)">${escapeHtml(t(locale, 'bench.peak', { val: maxLabel }))}</text>`
    + `<text x="${width - padR}" y="${height - 4}" text-anchor="end" font-size="9.5" fill="var(--ag-text-muted, #71717a)">${escapeHtml(t(locale, 'bench.min', { val: minLabel }))}</text>`
    + (coords.length > 1 ? `<polyline fill="none" stroke="var(--ag-text-primary, #18181b)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" points="${polyPoints}"/>` : '')
    + dotsSvg
    + `</svg>`;
}

module.exports = {
  SPEED_BENCHMARK_STORAGE_KEY,
  MAX_BENCHMARK_SAMPLES,
  MAX_BENCHMARK_AGE_MS,
  LOW_SAMPLE_THRESHOLD,
  extractEffortTier,
  formatEffortLabel,
  filterValidSpeedSamples,
  computeMedian,
  aggregateBenchmarkGroups,
  createSpeedBenchmarkStore,
  renderBenchmarkBarChartSvg,
  renderBenchmarkTrendSvg
};
