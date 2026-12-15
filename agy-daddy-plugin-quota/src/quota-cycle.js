// @ts-check
'use strict';

const { t } = require('./quota-i18n');
const { getLocalizedPoolTitle } = require('./quota-engine');

const DEFAULT_SHARE_ALERT_THRESHOLD = 50;
const MIN_SHARE_ALERT_THRESHOLD = 1;
const MAX_SHARE_ALERT_THRESHOLD = 100;
/** @type {any} */
const DEFAULT_SHARE_WEIGHTS = Object.freeze({ input: 1, output: 4, cacheRead: 0.1 });
const DEFAULT_SHARE_WEIGHTS_TEXT = '1:4:0.1';
const RESET_TIME_JUMP_THRESHOLD_MS = 10 * 60 * 1000;
const QUOTA_REBOUND_THRESHOLD_PERCENT = 10;
const LOCAL_ACTIVE_WINDOW_MS = 5 * 60 * 1000;

function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

function roundPercent(val) {
  if (!Number.isFinite(val)) return 0;
  return Math.round(val * 10) / 10;
}

function normalizeShareAlertThreshold(val) {
  if (val === undefined || val === null || val === '' || typeof val === 'boolean') {
    return DEFAULT_SHARE_ALERT_THRESHOLD;
  }
  const num = Number(val);
  if (!Number.isFinite(num)) return DEFAULT_SHARE_ALERT_THRESHOLD;
  return clamp(Math.round(num), MIN_SHARE_ALERT_THRESHOLD, MAX_SHARE_ALERT_THRESHOLD);
}

function parseShareWeights(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const input = Number(raw.input);
    const output = Number(raw.output);
    const cacheRead = Number(raw.cacheRead);
    if (
      Number.isFinite(input) && input >= 0 &&
      Number.isFinite(output) && output >= 0 &&
      Number.isFinite(cacheRead) && cacheRead >= 0 &&
      (input > 0 || output > 0 || cacheRead > 0)
    ) {
      return { input, output, cacheRead };
    }
    return { ...DEFAULT_SHARE_WEIGHTS };
  }
  const text = String(raw ?? '').trim();
  if (!text) return { ...DEFAULT_SHARE_WEIGHTS };
  const parts = text.split(/[:/,]+/).map((s) => Number(s.trim()));
  if (parts.length === 3 && parts.every((n) => Number.isFinite(n) && n >= 0) && parts.some((n) => n > 0)) {
    return {
      input: parts[0],
      output: parts[1],
      cacheRead: parts[2]
    };
  }
  return { ...DEFAULT_SHARE_WEIGHTS };
}

function formatShareWeights(weights) {
  const w = parseShareWeights(weights);
  return `${w.input}:${w.output}:${w.cacheRead}`;
}

function computeWeightedTokens(usage = {}, weights = DEFAULT_SHARE_WEIGHTS) {
  const w = parseShareWeights(weights);
  const inputTokens = Math.max(0, Number(usage.inputTokens ?? usage.input ?? 0) || 0);
  const outputTokens = Math.max(0, Number(usage.outputTokens ?? usage.output ?? 0) || 0);
  const cacheReadTokens = Math.max(0, Number(usage.cacheReadTokens ?? usage.cacheRead ?? 0) || 0);
  return inputTokens * w.input + outputTokens * w.output + cacheReadTokens * w.cacheRead;
}

function extractPrimaryNon5hBucket(pool) {
  if (!pool || typeof pool !== 'object') return null;
  if (pool.weeklyBucket && typeof pool.weeklyBucket === 'object') {
    return pool.weeklyBucket;
  }
  const buckets = Array.isArray(pool.buckets) ? pool.buckets : [];
  return buckets.find((b) => b && b.windowKey && b.windowKey !== '5h') || null;
}

function resolveAccountKey(snapshot, opts = {}) {
  const raw = opts.accountKey || snapshot?.accountKey || snapshot?.accountId || snapshot?.userEmail || 'default';
  const cleaned = String(raw).trim();
  return cleaned || 'default';
}

function detectCycleReset(prevRecord, currentBucket, nowMs) {
  if (!prevRecord || !currentBucket) return { reset: false, reason: null };
  const curRemainingPct = typeof currentBucket.remainingFraction === 'number' && Number.isFinite(currentBucket.remainingFraction)
    ? roundPercent(clamp(currentBucket.remainingFraction, 0, 1) * 100)
    : null;
  const curResetAtMs = Number.isFinite(Number(currentBucket.resetAtMs)) && Number(currentBucket.resetAtMs) > 0
    ? Number(currentBucket.resetAtMs)
    : 0;

  if (prevRecord.lastResetAtMs > 0 && nowMs >= prevRecord.lastResetAtMs) {
    return { reset: true, reason: 'expired' };
  }

  if (
    prevRecord.lastResetAtMs > 0 &&
    curResetAtMs > 0 &&
    Math.abs(curResetAtMs - prevRecord.lastResetAtMs) > RESET_TIME_JUMP_THRESHOLD_MS
  ) {
    return { reset: true, reason: 'reset_time_jump' };
  }

  if (
    curRemainingPct !== null &&
    typeof prevRecord.lastRemainingPercent === 'number' &&
    curRemainingPct - prevRecord.lastRemainingPercent >= QUOTA_REBOUND_THRESHOLD_PERCENT
  ) {
    return { reset: true, reason: 'quota_rebound' };
  }

  return { reset: false, reason: null };
}

function formatShareCopyText(record, locale = 'zh-CN') {
  if (!record || typeof record !== 'object') return '';
  const localPct = roundPercent(Number(record.localUsedPercent) || 0);
  const totalPct = roundPercent(Number(record.lastTotalUsedPercent) || 0);
  const title = getLocalizedPoolTitle({ id: record.poolId, title: record.poolTitle, sharedGroupKey: record.sharedGroupKey }, locale) || record.poolId || 'Quota';
  return t(locale, 'share.copyText', { title, localPct, totalPct });
}

function createQuotaCycleTracker(initialState = null) {
  const state = {
    version: 1,
    lastLocalActivityAt: 0,
    cycles: {}
  };

  function importState(raw) {
    if (!raw || typeof raw !== 'object') return;
    if (Number.isFinite(Number(raw.lastLocalActivityAt))) {
      state.lastLocalActivityAt = Math.max(0, Number(raw.lastLocalActivityAt));
    }
    if (raw.cycles && typeof raw.cycles === 'object') {
      const nextCycles = {};
      for (const [k, rec] of Object.entries(raw.cycles)) {
        if (!rec || typeof rec !== 'object' || !rec.poolId) continue;
        nextCycles[k] = {
          accountKey: String(rec.accountKey || 'default'),
          poolId: String(rec.poolId),
          poolTitle: String(rec.poolTitle || rec.poolId),
          sharedGroupKey: String(rec.sharedGroupKey || ''),
          windowKey: String(rec.windowKey || 'weekly'),
          windowLabel: String(rec.windowLabel || t('zh-CN', 'quota.window.weeklyLabel', '7-day cycle quota')),
          cycleStartedAt: Number(rec.cycleStartedAt) || 0,
          lastUpdatedAt: Number(rec.lastUpdatedAt) || 0,
          lastResetAtMs: Number(rec.lastResetAtMs) || 0,
          lastRemainingPercent: Number.isFinite(Number(rec.lastRemainingPercent)) ? Number(rec.lastRemainingPercent) : 100,
          lastTotalUsedPercent: Number.isFinite(Number(rec.lastTotalUsedPercent)) ? Number(rec.lastTotalUsedPercent) : 0,
          localUsedPercent: Number.isFinite(Number(rec.localUsedPercent)) ? Number(rec.localUsedPercent) : 0,
          otherUsedPercent: Number.isFinite(Number(rec.otherUsedPercent)) ? Number(rec.otherUsedPercent) : 0,
          localWeightedScore: Number.isFinite(Number(rec.localWeightedScore)) ? Number(rec.localWeightedScore) : 0,
          lastResetReason: rec.lastResetReason || null,
          calibrated: Boolean(rec.calibrated)
        };
      }
      state.cycles = nextCycles;
    }
  }

  if (initialState) {
    importState(initialState);
  }

  function exportState() {
    return JSON.parse(JSON.stringify(state));
  }

  function recordLocalActivity({ nowMs = Date.now(), tokens = null, weights = DEFAULT_SHARE_WEIGHTS } = {}) {
    const ts = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
    if (ts > state.lastLocalActivityAt) {
      state.lastLocalActivityAt = ts;
    }
    if (tokens && typeof tokens === 'object') {
      const score = computeWeightedTokens(tokens, weights);
      if (score > 0) {
        for (const rec of Object.values(state.cycles)) {
          rec.localWeightedScore = Math.round((rec.localWeightedScore + score) * 100) / 100;
        }
      }
    }
    return state.lastLocalActivityAt;
  }

  function buildSummary({ accountKey = 'default', alertThreshold = DEFAULT_SHARE_ALERT_THRESHOLD, weights = DEFAULT_SHARE_WEIGHTS } = {}) {
    const threshold = normalizeShareAlertThreshold(alertThreshold);
    const parsedWeights = parseShareWeights(weights);
    const prefix = `${accountKey}::`;
    const items = Object.entries(state.cycles)
      .filter(([key]) => key.startsWith(prefix))
      .map(([, rec]) => {
        const localPct = roundPercent(clamp(rec.localUsedPercent, 0, 100));
        const totalPct = roundPercent(clamp(rec.lastTotalUsedPercent, 0, 100));
        const otherPct = roundPercent(clamp(totalPct - localPct, 0, 100));
        return {
          ...rec,
          localUsedPercent: localPct,
          otherUsedPercent: otherPct,
          lastTotalUsedPercent: totalPct,
          alertThreshold: threshold,
          isAlert: localPct >= threshold,
          weights: parsedWeights,
          weightsText: formatShareWeights(parsedWeights)
        };
      });

    const maxLocalUsedPercent = items.length ? Math.max(...items.map((i) => i.localUsedPercent)) : 0;
    const anyAlert = items.some((i) => i.isAlert);

    return {
      accountKey,
      alertThreshold: threshold,
      weights: parsedWeights,
      weightsText: formatShareWeights(parsedWeights),
      lastLocalActivityAt: state.lastLocalActivityAt,
      maxLocalUsedPercent,
      anyAlert,
      pools: items
    };
  }

  function updateFromSnapshot(snapshot, opts = {}) {
    const nowMs = Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now();
    const accountKey = resolveAccountKey(snapshot, opts);
    const alertThreshold = normalizeShareAlertThreshold(opts.alertThreshold);
    const weights = parseShareWeights(opts.weights);

    if (opts.enabled === false || opts.isRemoteSsh === true) {
      return buildSummary({ accountKey, alertThreshold, weights });
    }

    const pools = Array.isArray(snapshot?.pools) ? snapshot.pools : [];
    const activeWindowMs = Number(opts.localActiveWindowMs) > 0 ? Number(opts.localActiveWindowMs) : LOCAL_ACTIVE_WINDOW_MS;

    for (const pool of pools) {
      const bucket = extractPrimaryNon5hBucket(pool);
      if (!bucket) continue;
      if (typeof bucket.remainingFraction !== 'number' || !Number.isFinite(bucket.remainingFraction)) continue;

      const poolId = String(pool.id || pool.sharedGroupKey || pool.title || 'default-pool');
      const poolTitle = String(pool.title || poolId);
      const key = `${accountKey}::${poolId}`;
      const curRemPct = roundPercent(clamp(bucket.remainingFraction, 0, 1) * 100);
      const curUsedPct = roundPercent(clamp(100 - curRemPct, 0, 100));
      const curResetAtMs = Number.isFinite(Number(bucket.resetAtMs)) && Number(bucket.resetAtMs) > 0
        ? Number(bucket.resetAtMs)
        : 0;

      const prev = state.cycles[key];
      if (!prev) {
        state.cycles[key] = {
          accountKey,
          poolId,
          poolTitle,
          sharedGroupKey: String(pool.sharedGroupKey || ''),
          windowKey: String(bucket.windowKey || 'weekly'),
          windowLabel: String(bucket.windowLabel || t(opts.locale || 'zh-CN', 'quota.window.weeklyLabel', '7-day cycle quota')),
          cycleStartedAt: nowMs,
          lastUpdatedAt: nowMs,
          lastResetAtMs: curResetAtMs,
          lastRemainingPercent: curRemPct,
          lastTotalUsedPercent: curUsedPct,
          localUsedPercent: 0,
          otherUsedPercent: curUsedPct,
          localWeightedScore: 0,
          lastResetReason: 'initial',
          calibrated: false
        };
        continue;
      }

      const resetCheck = detectCycleReset(prev, bucket, nowMs);
      if (resetCheck.reset) {
        state.cycles[key] = {
          ...prev,
          poolTitle,
          windowKey: String(bucket.windowKey || prev.windowKey),
          windowLabel: String(bucket.windowLabel || prev.windowLabel),
          cycleStartedAt: nowMs,
          lastUpdatedAt: nowMs,
          lastResetAtMs: curResetAtMs,
          lastRemainingPercent: curRemPct,
          lastTotalUsedPercent: curUsedPct,
          localUsedPercent: 0,
          otherUsedPercent: curUsedPct,
          localWeightedScore: 0,
          lastResetReason: resetCheck.reason,
          calibrated: false
        };
        continue;
      }

      const deltaUsed = roundPercent(curUsedPct - prev.lastTotalUsedPercent);
      let nextLocalUsed = prev.localUsedPercent;

      if (deltaUsed > 0) {
        const isExplicitActive = opts.isLocalActive === true;
        const isExplicitInactive = opts.isLocalActive === false;
        const activeSincePrev = !isExplicitInactive && (
          isExplicitActive ||
          (state.lastLocalActivityAt > prev.lastUpdatedAt) ||
          (state.lastLocalActivityAt > 0 && nowMs - state.lastLocalActivityAt <= activeWindowMs)
        );
        if (activeSincePrev) {
          nextLocalUsed = roundPercent(clamp(prev.localUsedPercent + deltaUsed, 0, curUsedPct));
        }
      } else {
        nextLocalUsed = roundPercent(clamp(prev.localUsedPercent, 0, curUsedPct));
      }

      state.cycles[key] = {
        ...prev,
        poolTitle,
        windowKey: String(bucket.windowKey || prev.windowKey),
        windowLabel: String(bucket.windowLabel || prev.windowLabel),
        lastUpdatedAt: nowMs,
        lastResetAtMs: curResetAtMs || prev.lastResetAtMs,
        lastRemainingPercent: curRemPct,
        lastTotalUsedPercent: curUsedPct,
        localUsedPercent: nextLocalUsed,
        otherUsedPercent: roundPercent(clamp(curUsedPct - nextLocalUsed, 0, 100))
      };
    }

    return buildSummary({ accountKey, alertThreshold, weights });
  }

  function calibrate(poolId, targetPercent, opts = {}) {
    const nowMs = Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now();
    const accountKey = String(opts.accountKey || 'default');
    const key = `${accountKey}::${poolId}`;
    const rec = state.cycles[key];
    if (!rec) return null;

    const totalUsed = clamp(rec.lastTotalUsedPercent, 0, 100);
    let nextLocal = rec.localUsedPercent;
    if (opts.mode === 'solo') {
      nextLocal = roundPercent(totalUsed);
    } else {
      const parsed = Number(targetPercent);
      if (!Number.isFinite(parsed)) return null;
      nextLocal = roundPercent(clamp(parsed, 0, totalUsed));
    }

    state.cycles[key] = {
      ...rec,
      lastUpdatedAt: nowMs,
      localUsedPercent: nextLocal,
      otherUsedPercent: roundPercent(clamp(totalUsed - nextLocal, 0, 100)),
      calibrated: true
    };
    return state.cycles[key];
  }

  function resetCycle(poolId, opts = {}) {
    const nowMs = Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now();
    const accountKey = String(opts.accountKey || 'default');
    const key = `${accountKey}::${poolId}`;
    const rec = state.cycles[key];
    if (!rec) return null;

    state.cycles[key] = {
      ...rec,
      cycleStartedAt: nowMs,
      lastUpdatedAt: nowMs,
      localUsedPercent: 0,
      otherUsedPercent: roundPercent(clamp(rec.lastTotalUsedPercent, 0, 100)),
      localWeightedScore: 0,
      lastResetReason: 'manual_reset',
      calibrated: false
    };
    return state.cycles[key];
  }

  return {
    recordLocalActivity,
    updateFromSnapshot,
    calibrate,
    resetCycle,
    getSummary: buildSummary,
    exportState,
    importState
  };
}

module.exports = {
  DEFAULT_SHARE_ALERT_THRESHOLD,
  MIN_SHARE_ALERT_THRESHOLD,
  MAX_SHARE_ALERT_THRESHOLD,
  DEFAULT_SHARE_WEIGHTS,
  DEFAULT_SHARE_WEIGHTS_TEXT,
  RESET_TIME_JUMP_THRESHOLD_MS,
  QUOTA_REBOUND_THRESHOLD_PERCENT,
  LOCAL_ACTIVE_WINDOW_MS,
  normalizeShareAlertThreshold,
  parseShareWeights,
  formatShareWeights,
  computeWeightedTokens,
  extractPrimaryNon5hBucket,
  detectCycleReset,
  formatShareCopyText,
  createQuotaCycleTracker
};
