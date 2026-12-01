'use strict';

const { buildModelQuotaSnapshot, DEFAULT_CAPSULE_COLOR_RULES } = require('./quota-engine');

const MIN_POLL_INTERVAL_MS = 30000;
const DEFAULT_POLL_INTERVAL_MS = 60000;
const MAX_POLL_INTERVAL_MS = 3600000;
const MIN_POLL_JITTER_PERCENT = 0;
const DEFAULT_POLL_JITTER_PERCENT = 20;
const MAX_POLL_JITTER_PERCENT = 50;

const BASE_429_BACKOFF_MS = 120000;
const BASE_403_BACKOFF_MS = 300000;
const MAX_BACKOFF_MS = 900000;
const MAX_RETRY_AFTER_MS = 3600000;
const RPC_TIMEOUT_MS = 8000;
const STATE_KEY = 'state:quota.snapshot@1';
const STORAGE_SNAPSHOT_FILE = 'latest-snapshot.json';

let disposers = [];

function normalizePollIntervalMs(val) {
  if (val === undefined || val === null || val === '' || typeof val === 'boolean') {
    return DEFAULT_POLL_INTERVAL_MS;
  }
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return DEFAULT_POLL_INTERVAL_MS;
  return Math.min(MAX_POLL_INTERVAL_MS, Math.max(MIN_POLL_INTERVAL_MS, Math.round(num)));
}

function normalizePollJitterPercent(val) {
  if (val === undefined || val === null || val === '' || typeof val === 'boolean') {
    return DEFAULT_POLL_JITTER_PERCENT;
  }
  const num = Number(val);
  if (!Number.isFinite(num)) return DEFAULT_POLL_JITTER_PERCENT;
  return Math.min(MAX_POLL_JITTER_PERCENT, Math.max(MIN_POLL_JITTER_PERCENT, Math.round(num)));
}

function normalizeQuotaSettings(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const validModes = ['off', '5h', 'weekly', 'both'];
  let topbarCountdownMode = validModes.includes(src.topbarCountdownMode) ? src.topbarCountdownMode : null;
  if (!topbarCountdownMode) {
    topbarCountdownMode = src.showCountdownInTopbar === false ? 'off' : 'both';
  }
  const capsuleColorRules = Array.isArray(src.capsuleColorRules)
    ? src.capsuleColorRules.map((v) => String(v))
    : [...DEFAULT_CAPSULE_COLOR_RULES];
  return {
    pollIntervalMs: normalizePollIntervalMs(src.pollIntervalMs),
    pollJitterPercent: normalizePollJitterPercent(src.pollJitterPercent),
    topbarCountdownMode,
    quotaDisplayMode: src.quotaDisplayMode === 'used' ? 'used' : 'remaining',
    capsuleColorRules
  };
}

function getPassiveFreshWindowMs(pollIntervalMs, pollJitterPercent = 0) {
  const interval = normalizePollIntervalMs(pollIntervalMs);
  const jitterPct = pollJitterPercent === undefined ? 0 : normalizePollJitterPercent(pollJitterPercent);
  const minExpectedDelay = Math.max(MIN_POLL_INTERVAL_MS, Math.floor(interval * (1 - jitterPct / 100)));
  return Math.max(25000, Math.floor(minExpectedDelay * 0.9));
}

function classifyRpcBackoffError(err) {
  if (!err) return null;
  const explicitCode = Number(err.statusCode ?? err.status ?? err.httpStatus ?? NaN);
  const msg = String(err.message || err || '');
  let statusCode = null;
  if (explicitCode === 403 || explicitCode === 429) {
    statusCode = explicitCode;
  } else {
    const m = msg.match(/\bHTTP\s+(403|429)\b/i) || msg.match(/\bstatus(?:\s*code)?\s*[:=]?\s*(403|429)\b/i);
    if (m) statusCode = Number(m[1]);
  }
  if (statusCode !== 403 && statusCode !== 429) return null;

  let retryAfterMs = null;
  const hasNumericRetryAfter = err.retryAfter !== undefined && err.retryAfter !== null && err.retryAfter !== '' && Number.isFinite(Number(err.retryAfter));
  const rawRetryMs = Number(
    err.retryAfterMs ?? (hasNumericRetryAfter ? Number(err.retryAfter) * 1000 : NaN)
  );
  if (Number.isFinite(rawRetryMs) && rawRetryMs > 0) {
    retryAfterMs = Math.min(MAX_RETRY_AFTER_MS, Math.round(rawRetryMs));
  } else {
    const secMatch = msg.match(/retry[-_\s]?after["'\s:=]+(\d+(?:\.\d+)?)/i);
    if (secMatch) {
      const parsedSec = Number(secMatch[1]);
      if (Number.isFinite(parsedSec) && parsedSec > 0) {
        retryAfterMs = Math.min(MAX_RETRY_AFTER_MS, Math.round(parsedSec * 1000));
      }
    }
  }

  return {
    statusCode,
    reason: statusCode === 429 ? 'RATE_LIMITED' : 'FORBIDDEN',
    retryAfterMs,
    message: msg.slice(0, 200)
  };
}

function getNowMs(options) {
  const raw = options?.nowMs;
  if (raw !== undefined && raw !== null && raw !== '' && typeof raw !== 'boolean') {
    const n = Number(raw);
    if (Number.isFinite(n)) return n;
  }
  return Date.now();
}

function isValidQuotaSnapshot(snap) {
  return Boolean(
    snap &&
    typeof snap === 'object' &&
    snap.ok === true &&
    Array.isArray(snap.pools) &&
    Number.isFinite(Number(snap.updatedAt))
  );
}

function unwrapStateValue(raw) {
  if (!raw || typeof raw !== 'object') return raw || null;
  return 'value' in raw ? raw.value : raw;
}

function toBackoffState(backoff, fallbackNowMs) {
  if (!backoff || typeof backoff !== 'object' || !backoff.active) return null;
  const backoffUntilMs = Number(backoff.backoffUntilMs);
  if (!Number.isFinite(backoffUntilMs)) return null;
  const statusCode = Number(backoff.statusCode) === 403 ? 403 : 429;
  return {
    statusCode,
    reason: String(backoff.reason || (statusCode === 403 ? 'FORBIDDEN' : 'RATE_LIMITED')),
    consecutiveHits: Math.max(1, Number(backoff.consecutiveHits) || 1),
    triggeredAt: Number.isFinite(Number(backoff.triggeredAt)) ? Number(backoff.triggeredAt) : fallbackNowMs,
    backoffUntilMs,
    message: String(backoff.message || '')
  };
}

function formatBackoffPayload(backoffState, nowMs) {
  return {
    active: true,
    statusCode: backoffState.statusCode,
    reason: backoffState.reason,
    consecutiveHits: backoffState.consecutiveHits,
    triggeredAt: backoffState.triggeredAt,
    backoffUntilMs: backoffState.backoffUntilMs,
    retryAfterMs: Math.max(0, backoffState.backoffUntilMs - nowMs),
    message: backoffState.message
  };
}

async function activate(host, options = {}) {
  await deactivate();

  let disposed = false;
  let latestSnapshot = null;
  let backoffState = null;
  let inflightRefresh = null;
  let lastPersistedSnapshotSig = '';

  function buildQuotaPersistSignature(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return '';
    try {
      return JSON.stringify(snapshot, (key, value) => (
        key === 'updatedAt' || key === 'countdownMs' || key === 'countdownText'
          ? undefined
          : value
      ));
    } catch {
      return '';
    }
  }

  async function persistSnapshotIfChanged(snapshot) {
    if (disposed) return false;
    const sig = buildQuotaPersistSignature(snapshot);
    if (sig && sig === lastPersistedSnapshotSig) return false;
    lastPersistedSnapshotSig = sig;
    if (typeof host.storage?.writeJsonAsync === 'function') {
      await host.storage.writeJsonAsync(STORAGE_SNAPSHOT_FILE, snapshot);
    } else if (typeof host.storage?.writeJson === 'function') {
      host.storage.writeJson(STORAGE_SNAPSHOT_FILE, snapshot);
    }
    return true;
  }

  function loadSettings() {
    const saved = (typeof host.settings?.get === 'function' ? host.settings.get() : null) || {};
    return normalizeQuotaSettings(saved);
  }

  let currentSettings = loadSettings();

  function persistSnapshot(snapshot) {
    if (disposed) return Promise.resolve(false);
    try { host.state?.set?.(STATE_KEY, snapshot); } catch {}
    return persistSnapshotIfChanged(snapshot).catch(() => false);
  }

  function buildBackoffSnapshot(nowMs) {
    const base = isValidQuotaSnapshot(latestSnapshot)
      ? latestSnapshot
      : buildModelQuotaSnapshot({ nowMs });
    return {
      ...base,
      backoff: formatBackoffPayload(backoffState, nowMs)
    };
  }

  function enterBackoff(errInfo, nowMs) {
    const consecutiveHits = (backoffState ? backoffState.consecutiveHits : 0) + 1;
    const baseMs = errInfo.statusCode === 403 ? BASE_403_BACKOFF_MS : BASE_429_BACKOFF_MS;
    const computedBackoffMs = Math.min(MAX_BACKOFF_MS, baseMs * Math.pow(2, consecutiveHits - 1));
    const backoffMs = errInfo.retryAfterMs
      ? Math.min(MAX_RETRY_AFTER_MS, Math.max(computedBackoffMs, errInfo.retryAfterMs, currentSettings.pollIntervalMs))
      : computedBackoffMs;

    backoffState = {
      statusCode: errInfo.statusCode,
      reason: errInfo.reason,
      consecutiveHits,
      triggeredAt: nowMs,
      backoffUntilMs: nowMs + backoffMs,
      message: errInfo.message
    };

    const nextSnapshot = buildBackoffSnapshot(nowMs);
    latestSnapshot = nextSnapshot;
    persistSnapshot(nextSnapshot);
    return nextSnapshot;
  }

  async function readStateSnapshot() {
    if (typeof host.state?.get !== 'function') return null;
    try {
      const raw = await Promise.resolve(host.state.get(STATE_KEY));
      const snap = unwrapStateValue(raw);
      return isValidQuotaSnapshot(snap) ? snap : null;
    } catch {
      return null;
    }
  }

  async function readStorageSnapshot() {
    if (typeof host.storage?.readJson !== 'function') return null;
    try {
      const res = await Promise.resolve(host.storage.readJson(STORAGE_SNAPSHOT_FILE, null));
      const snap = res && typeof res === 'object' && 'data' in res ? res.data : res;
      return isValidQuotaSnapshot(snap) ? snap : null;
    } catch {
      return null;
    }
  }

  function applyPassiveSnapshot(incoming, nowMs) {
    if (!isValidQuotaSnapshot(incoming) || incoming === latestSnapshot) return false;
    const incomingUpdatedAt = Number(incoming.updatedAt);
    const currentUpdatedAt = Number(latestSnapshot?.updatedAt ?? -Infinity);
    const incomingBackoffUntil = incoming.backoff?.active ? Number(incoming.backoff.backoffUntilMs || 0) : 0;
    const currentBackoffUntil = latestSnapshot?.backoff?.active ? Number(latestSnapshot.backoff.backoffUntilMs || 0) : 0;

    if (incomingUpdatedAt < currentUpdatedAt) return false;
    if (incomingUpdatedAt === currentUpdatedAt && incomingBackoffUntil === currentBackoffUntil) return false;

    latestSnapshot = incoming;
    if (incoming.backoff?.active && incomingBackoffUntil > nowMs) {
      backoffState = toBackoffState(incoming.backoff, nowMs);
    } else if (incoming.backoff === null || incoming.backoff?.active === false) {
      backoffState = null;
    }
    return true;
  }

  // 冷启动被动水合（零主动 RPC）
  const initNowMs = getNowMs(options);
  const initialPassive = (await readStateSnapshot()) || (await readStorageSnapshot());
  if (initialPassive) {
    latestSnapshot = initialPassive;
    const restored = toBackoffState(initialPassive.backoff, initNowMs);
    if (restored && restored.backoffUntilMs > initNowMs) {
      backoffState = restored;
    }
  }

  const stopStateSub = typeof host.state?.subscribe === 'function'
    ? await Promise.resolve(host.state.subscribe(STATE_KEY, (raw) => {
        if (disposed) return;
        const incoming = unwrapStateValue(raw);
        applyPassiveSnapshot(incoming, Date.now());
      }))
    : () => {};

  function ensureActiveBackoff(nowMs) {
    if (!backoffState && latestSnapshot?.backoff?.active) {
      const restored = toBackoffState(latestSnapshot.backoff, nowMs);
      if (restored && nowMs < restored.backoffUntilMs) {
        backoffState = restored;
      }
    }
    return Boolean(backoffState && nowMs < backoffState.backoffUntilMs);
  }

  async function refreshQuota(opts = {}) {
    const nowMs = getNowMs(opts);
    if (ensureActiveBackoff(nowMs)) {
      return buildBackoffSnapshot(nowMs);
    }
    if (inflightRefresh) {
      return inflightRefresh;
    }

    inflightRefresh = (async () => {
      let quotaSummaryRes = null;
      let userStatusRes = null;
      const rpcOpts = { timeoutMs: RPC_TIMEOUT_MS, retryOnTimeout: false };

      try {
        quotaSummaryRes = await host.rpc.call('RetrieveUserQuotaSummary', {}, rpcOpts);
      } catch (err) {
        const backoffErr = classifyRpcBackoffError(err);
        if (backoffErr) {
          return enterBackoff(backoffErr, nowMs);
        }
      }

      const hasGroups = Array.isArray(quotaSummaryRes?.groups) && quotaSummaryRes.groups.length > 0;
      if (!hasGroups) {
        try {
          userStatusRes = await host.rpc.call(
            'GetUserStatus',
            { metadata: { ideName: 'antigravity', extensionName: 'antigravity' } },
            rpcOpts
          );
        } catch (err) {
          const backoffErr = classifyRpcBackoffError(err);
          if (backoffErr) {
            return enterBackoff(backoffErr, nowMs);
          }
        }
      }

      // 软消费可选 subscription 服务补齐 Ultra 子档（缺失时安全降级）
      let ultraSubTier = null;
      try {
        const subRes = await host.services.call('subscription', 'getUltraSubTier', [], { optional: true });
        if (subRes?.ok && subRes.value) {
          ultraSubTier = subRes.value;
        }
      } catch {}

      const snapshot = buildModelQuotaSnapshot({
        userStatusRes,
        quotaSummaryRes,
        ultraSubTier,
        nowMs
      });
      snapshot.backoff = null;
      backoffState = null;
      latestSnapshot = snapshot;
      await persistSnapshot(snapshot);
      return snapshot;
    })();

    try {
      return await inflightRefresh;
    } finally {
      inflightRefresh = null;
    }
  }

  const serviceMethods = {
    async getSnapshot(opts = {}) {
      const nowMs = getNowMs(opts);
      if (ensureActiveBackoff(nowMs)) {
        return buildBackoffSnapshot(nowMs);
      }

      if (!opts.force) {
        const stateSnap = await readStateSnapshot();
        if (stateSnap) {
          applyPassiveSnapshot(stateSnap, nowMs);
          if (ensureActiveBackoff(nowMs)) {
            return buildBackoffSnapshot(nowMs);
          }
        }

        const cacheWindowMs = getPassiveFreshWindowMs(currentSettings.pollIntervalMs, currentSettings.pollJitterPercent);
        if (
          isValidQuotaSnapshot(latestSnapshot) &&
          !latestSnapshot.backoff?.active &&
          nowMs >= Number(latestSnapshot.updatedAt) &&
          nowMs - Number(latestSnapshot.updatedAt) < cacheWindowMs
        ) {
          return latestSnapshot;
        }
      }

      return await refreshQuota(opts);
    },
    async refresh(opts = {}) {
      const nowMs = getNowMs(opts);
      if (ensureActiveBackoff(nowMs)) {
        return buildBackoffSnapshot(nowMs);
      }
      return await refreshQuota(opts);
    },
    async getMobileSnapshot(opts = {}) {
      const snap = await serviceMethods.getSnapshot(opts);
      const serializeBucket = (b) => {
        if (!b) return null;
        const frac = typeof b.remainingFraction === 'number' && Number.isFinite(b.remainingFraction)
          ? b.remainingFraction
          : null;
        return {
          remainingFraction: frac,
          remainingPercent: frac !== null ? Math.round(frac * 100) : null,
          percentText: b.percentText || '--',
          usedPercentText: b.usedPercentText || '--',
          countdownText: b.countdownText || '',
          resetTimeText: b.resetTimeText || ''
        };
      };
      const serializeModelQuota = (primary, windows) => {
        const fiveHour = serializeBucket(windows?.fiveHour || (primary?.windowKey === '5h' ? primary : null));
        const weekly = serializeBucket(windows?.weekly || (primary?.windowKey === 'weekly' ? primary : null));
        if (!primary && !fiveHour && !weekly) return null;
        const base = serializeBucket(primary || fiveHour || weekly);
        return {
          ...base,
          fiveHour,
          weekly
        };
      };
      return {
        ultraSubTier: snap.ultraSubTier,
        quotaMultiplier: snap.quotaMultiplier,
        gemini: serializeModelQuota(snap.gemini, snap.geminiWindows),
        claude: serializeModelQuota(snap.claude, snap.claudeWindows),
        poolsCount: Array.isArray(snap.pools) ? snap.pools.length : 0,
        updatedAt: snap.updatedAt,
        backoff: snap.backoff || null
      };
    }
  };

  const stopSettingsSub = typeof host.settings?.onChange === 'function'
    ? host.settings.onChange((nextValues) => {
        currentSettings = normalizeQuotaSettings(nextValues);
      })
    : () => {};

  const stopSvc = host.services.provide('quota', serviceMethods, { realm: 'node', version: '1.0.0' });
  const stopSnapRoute = await host.bridge.registerRoute('/snapshot', async (body) => await serviceMethods.getSnapshot(body || {}));
  const stopRefreshRoute = await host.bridge.registerRoute('/refresh', async (body) => await serviceMethods.refresh(body || {}));

  disposers.push(
    () => { disposed = true; },
    stopStateSub,
    stopSettingsSub,
    stopSvc,
    stopSnapRoute,
    stopRefreshRoute
  );
}

async function deactivate() {
  for (const fn of disposers) {
    try { if (typeof fn === 'function') fn(); } catch {}
  }
  disposers = [];
}

module.exports = {
  MIN_POLL_INTERVAL_MS,
  DEFAULT_POLL_INTERVAL_MS,
  MAX_POLL_INTERVAL_MS,
  MIN_POLL_JITTER_PERCENT,
  DEFAULT_POLL_JITTER_PERCENT,
  MAX_POLL_JITTER_PERCENT,
  normalizePollJitterPercent,
  normalizeQuotaSettings,
  classifyRpcBackoffError,
  getPassiveFreshWindowMs,
  activate,
  deactivate
};
