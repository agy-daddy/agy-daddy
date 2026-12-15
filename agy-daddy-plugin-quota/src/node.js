// @ts-check
'use strict';

const {
  buildModelQuotaSnapshot,
  localizeQuotaSnapshot,
  DEFAULT_CAPSULE_COLOR_RULES
} = require('./quota-engine');
const { extractLocaleFromState, normalizeQuotaLocale } = require('./quota-i18n');
const { fetchAgyUsage, clearCliCaches } = require('./cli-usage-source');
const { normalizeHiddenModels } = require('./model-visibility');
const { serializeModelShortcuts } = require('./model-switcher');
const {
  normalizeShareAlertThreshold,
  formatShareWeights,
  createQuotaCycleTracker
} = require('./quota-cycle');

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
const LOCALE_STATE_KEY = 'state:host.locale@1';
const STORAGE_SNAPSHOT_FILE = 'latest-snapshot.json';
const STORAGE_CONSENT_FILE = 'cli-consent.json';
const STORAGE_CYCLE_FILE = 'quota-cycle-state.json';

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

/** @param {Record<string, any>} [raw] */
function normalizeQuotaSettings(raw = {}) {
  /** @type {Record<string, any>} */
  const src = raw && typeof raw === 'object' ? raw : {};
  const validModes = ['off', '5h', 'weekly', 'both'];
  let topbarCountdownMode = validModes.includes(src.topbarCountdownMode) ? src.topbarCountdownMode : null;
  if (!topbarCountdownMode) {
    topbarCountdownMode = src.showCountdownInTopbar === false ? 'off' : 'both';
  }
  const capsuleColorRules = Array.isArray(src.capsuleColorRules)
    ? src.capsuleColorRules.map((v) => String(v))
    : [...DEFAULT_CAPSULE_COLOR_RULES];
  const validLocations = ['topbar', 'sidebar-bottom', 'both'];
  const quotaDisplayLocation = validLocations.includes(src.quotaDisplayLocation) ? src.quotaDisplayLocation : 'topbar';
  return {
    pollIntervalMs: normalizePollIntervalMs(src.pollIntervalMs),
    pollJitterPercent: normalizePollJitterPercent(src.pollJitterPercent),
    topbarCountdownMode,
    quotaDisplayMode: src.quotaDisplayMode === 'used' ? 'used' : 'remaining',
    quotaDisplayLocation,
    capsuleColorRules,
    quotaUsageEnabled: src.quotaUsageEnabled === true,
    enableModelVisibilityManager: src.enableModelVisibilityManager !== false,
    enableEffortQuickSwitch: src.enableEffortQuickSwitch !== false,
    hiddenModels: normalizeHiddenModels(src.hiddenModels),
    modelShortcuts: serializeModelShortcuts(src.modelShortcuts),
    enableLocalQuotaShare: src.enableLocalQuotaShare === true,
    localShareAlertThreshold: normalizeShareAlertThreshold(src.localShareAlertThreshold),
    localShareWeights: formatShareWeights(src.localShareWeights)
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

/** @param {import('../../agy-daddy-host/sdk/index.d.ts').AgyHostApi} host */
async function activate(host, options = {}) {
  await deactivate();

  let disposed = false;
  let latestSnapshot = null;
  let backoffState = null;
  let inflightRefresh = null;
  let inflightSource = null;
  let lastPersistedSnapshotSig = '';
  let cliConsentAt = null;
  let cliSignInHold = false;
  let cliSignInHoldMessage = '';
  let activeCliAbortController = null;
  let cachedHostLocale = '';
  const cycleTracker = createQuotaCycleTracker();

  /** @param {string} [explicitLocale] */
  function resolveNodeLocale(explicitLocale) {
    const explicit = normalizeQuotaLocale(explicitLocale, '');
    if (explicit) return explicit;
    if (cachedHostLocale) return cachedHostLocale;
    try {
      const raw = host.state?.get?.(LOCALE_STATE_KEY);
      if (raw && typeof /** @type {any} */ (raw).then !== 'function') {
        const fromState = extractLocaleFromState(raw);
        if (fromState) {
          cachedHostLocale = fromState;
          return fromState;
        }
      }
    } catch {}
    return 'zh-CN';
  }

  const cliFetcher = typeof options.cliUsageFetcher === 'function' ? options.cliUsageFetcher : fetchAgyUsage;

  async function readCycleState() {
    if (typeof host.storage?.readJson !== 'function') return null;
    try {
      const res = await Promise.resolve(host.storage.readJson(STORAGE_CYCLE_FILE, null));
      const payload = res && typeof res === 'object' && 'data' in res ? res.data : res;
      return payload && typeof payload === 'object' ? payload : null;
    } catch {
      return null;
    }
  }

  async function writeCycleState() {
    if (disposed) return;
    const payload = cycleTracker.exportState();
    try {
      const storageAny = /** @type {any} */ (host.storage);
      if (typeof storageAny?.writeJsonAsync === 'function') {
        await storageAny.writeJsonAsync(STORAGE_CYCLE_FILE, payload);
      } else if (typeof host.storage?.writeJson === 'function') {
        host.storage.writeJson(STORAGE_CYCLE_FILE, payload);
      }
    } catch {}
  }

  function applyLocalShareToSnapshot(snapshot, nowMs, opts = {}) {
    if (!snapshot || !currentSettings.enableLocalQuotaShare) return snapshot;
    const summary = cycleTracker.updateFromSnapshot(snapshot, {
      nowMs,
      locale: resolveNodeLocale(opts.locale),
      enabled: true,
      alertThreshold: currentSettings.localShareAlertThreshold,
      weights: currentSettings.localShareWeights,
      isLocalActive: opts.isLocalActive,
      isRemoteSsh: opts.isRemoteSsh
    });
    snapshot.localShare = summary;
    void writeCycleState();
    return snapshot;
  }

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
    const storageAny = /** @type {any} */ (host.storage);
    if (typeof storageAny?.writeJsonAsync === 'function') {
      await storageAny.writeJsonAsync(STORAGE_SNAPSHOT_FILE, snapshot);
    } else if (typeof host.storage?.writeJson === 'function') {
      host.storage.writeJson(STORAGE_SNAPSHOT_FILE, snapshot);
    }
    return true;
  }

  async function readConsentState() {
    if (typeof host.storage?.readJson !== 'function') return null;
    try {
      const res = await Promise.resolve(host.storage.readJson(STORAGE_CONSENT_FILE, null));
      const payload = res && typeof res === 'object' && 'data' in res ? res.data : res;
      if (!payload || typeof payload !== 'object') return null;
      if (!Object.prototype.hasOwnProperty.call(payload, 'quotaUsageConsentAt')) return null;
      const ts = Number(payload.quotaUsageConsentAt);
      return Number.isFinite(ts) && ts > 0 ? ts : null;
    } catch {
      return null;
    }
  }

  async function writeConsentState(consentedAt) {
    if (disposed) return;
    const payload = { quotaUsageConsentAt: consentedAt };
    try {
      const storageAny = /** @type {any} */ (host.storage);
      if (typeof storageAny?.writeJsonAsync === 'function') {
        await storageAny.writeJsonAsync(STORAGE_CONSENT_FILE, payload);
      } else if (typeof host.storage?.writeJson === 'function') {
        host.storage.writeJson(STORAGE_CONSENT_FILE, payload);
      }
    } catch {}
  }

  function loadSettings() {
    const saved = (typeof host.settings?.get === 'function' ? host.settings.get() : null) || {};
    return normalizeQuotaSettings(saved);
  }

  let currentSettings = loadSettings();

  function getConsentMeta() {
    if (!currentSettings.quotaUsageEnabled) {
      return null;
    }
    return {
      enabled: true,
      consented: Boolean(cliConsentAt),
      pending: !cliConsentAt,
      consentedAt: cliConsentAt || null
    };
  }

  function isCliActive() {
    return Boolean(currentSettings.quotaUsageEnabled && cliConsentAt);
  }

  function persistSnapshot(snapshot) {
    if (disposed) return Promise.resolve(false);
    try { host.state?.set?.(STATE_KEY, snapshot); } catch {}
    return persistSnapshotIfChanged(snapshot).catch(() => false);
  }

  function buildBackoffSnapshot(nowMs, sourceOverride, localeOverride) {
    const targetLocale = resolveNodeLocale(localeOverride);
    const base = isValidQuotaSnapshot(latestSnapshot)
      ? (latestSnapshot.locale === targetLocale ? latestSnapshot : localizeQuotaSnapshot(latestSnapshot, targetLocale, nowMs))
      : buildModelQuotaSnapshot({ nowMs, locale: targetLocale });
    const next = {
      ...base,
      source: sourceOverride || base.source || (isCliActive() ? 'cli' : 'rpc'),
      backoff: formatBackoffPayload(backoffState, nowMs)
    };
    const consentMeta = getConsentMeta();
    if (consentMeta) next.cliConsent = consentMeta;
    return next;
  }

  function enterBackoff(errInfo, nowMs, sourceOverride) {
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

    const nextSnapshot = buildBackoffSnapshot(nowMs, sourceOverride);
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
  if (typeof host.state?.get === 'function') {
    try {
      const rawLoc = await Promise.resolve(host.state.get(LOCALE_STATE_KEY));
      const initLoc = extractLocaleFromState(rawLoc);
      if (initLoc) cachedHostLocale = initLoc;
    } catch {}
  }
  const storedCycleState = await readCycleState();
  if (storedCycleState) {
    cycleTracker.importState(storedCycleState);
  }
  const storedConsentAt = await readConsentState();
  if (storedConsentAt) {
    if (currentSettings.quotaUsageEnabled) {
      cliConsentAt = storedConsentAt;
    } else {
      await writeConsentState(null);
    }
  }

  const initialPassive = (await readStateSnapshot()) || (await readStorageSnapshot());
  if (initialPassive) {
    latestSnapshot = cachedHostLocale && initialPassive.locale !== cachedHostLocale
      ? localizeQuotaSnapshot(initialPassive, cachedHostLocale, initNowMs)
      : initialPassive;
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

  const stopLocaleSub = typeof host.state?.subscribe === 'function'
    ? await Promise.resolve(host.state.subscribe(LOCALE_STATE_KEY, (raw) => {
        if (disposed) return;
        const nextLocale = extractLocaleFromState(raw);
        if (!nextLocale || nextLocale === cachedHostLocale) return;
        cachedHostLocale = nextLocale;
        if (isValidQuotaSnapshot(latestSnapshot) && latestSnapshot.locale !== nextLocale) {
          latestSnapshot = localizeQuotaSnapshot(latestSnapshot, nextLocale, Date.now());
          try { host.state?.set?.(STATE_KEY, latestSnapshot); } catch {}
        }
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

  function abortInflightCli() {
    if (activeCliAbortController) {
      try { activeCliAbortController.abort(); } catch {}
      activeCliAbortController = null;
    }
    if (inflightSource === 'cli') {
      inflightRefresh = null;
      inflightSource = null;
    }
  }

  function clearCliRuntimeState({ clearConsent = false } = {}) {
    abortInflightCli();
    cliSignInHold = false;
    cliSignInHoldMessage = '';
    clearCliCaches();
    if (clearConsent && cliConsentAt !== null) {
      cliConsentAt = null;
      void writeConsentState(null);
    }
    if (latestSnapshot?.source === 'cli') {
      latestSnapshot = null;
      backoffState = null;
      lastPersistedSnapshotSig = '';
    }
  }

  async function readUltraSubTier() {
    try {
      const subRes = await host.services.call('subscription', 'getUltraSubTier', [], { optional: true });
      if (subRes?.ok && subRes.value) {
        return subRes.value;
      }
    } catch {}
    return null;
  }

  async function refreshViaCli(nowMs, opts = {}) {
    const activeLocale = resolveNodeLocale(opts.locale);
    if (cliSignInHold && !opts.force) {
      const held = buildModelQuotaSnapshot({ nowMs, locale: activeLocale });
      held.backoff = null;
      held.source = 'cli';
      held.cliConsent = getConsentMeta();
      held.cliStatus = {
        state: 'sign_in_required',
        holdPolling: true,
        failureKind: 'missing-credentials',
        message: cliSignInHoldMessage || 'Authentication required. Sign in with `agy` and refresh manually.'
      };
      return held;
    }
    if (opts.force) {
      cliSignInHold = false;
      cliSignInHoldMessage = '';
    }

    const controller = new AbortController();
    activeCliAbortController = controller;

    let cliRes;
    try {
      cliRes = await cliFetcher({
        signal: controller.signal,
        nowMs,
        spawnFn: options.spawnFn,
        env: options.cliEnv,
        proxyEnv: options.proxyEnv,
        platform: options.platform,
        command: options.cliCommand,
        runCommand: options.runCommand,
        resolveCommand: options.resolveCommand,
        resolveLoginShellPath: options.resolveLoginShellPath,
        runShellCommand: options.runShellCommand,
        statFn: options.statFn,
        accessFn: options.accessFn,
        timeoutMs: options.cliTimeoutMs,
        maxOutputBytes: options.cliMaxOutputBytes,
        unsupportedRuntimes: options.unsupportedRuntimes,
        versionCache: options.versionCache
      });
    } finally {
      if (activeCliAbortController === controller) {
        activeCliAbortController = null;
      }
    }

    if (disposed || controller.signal.aborted || !isCliActive()) {
      return isValidQuotaSnapshot(latestSnapshot)
        ? latestSnapshot
        : buildModelQuotaSnapshot({ nowMs, locale: activeLocale });
    }

    const ultraSubTier = await readUltraSubTier();
    const snapLocale = resolveNodeLocale(opts.locale);

    if (cliRes && cliRes.ok) {
      cliSignInHold = false;
      cliSignInHoldMessage = '';
      const snapshot = buildModelQuotaSnapshot({
        quotaSummaryRes: cliRes.quotaSummaryRes,
        ultraSubTier,
        nowMs,
        locale: snapLocale
      });
      snapshot.backoff = null;
      snapshot.source = 'cli';
      snapshot.cliConsent = getConsentMeta();
      snapshot.cliStatus = {
        state: 'ok',
        version: cliRes.version || null
      };
      applyLocalShareToSnapshot(snapshot, nowMs, { locale: snapLocale });
      backoffState = null;
      latestSnapshot = snapshot;
      await persistSnapshot(snapshot);
      return snapshot;
    }

    if (cliRes?.statusCode === 403 || cliRes?.statusCode === 429) {
      return enterBackoff({
        statusCode: cliRes.statusCode,
        reason: cliRes.statusCode === 429 ? 'RATE_LIMITED' : 'FORBIDDEN',
        retryAfterMs: null,
        message: String(cliRes.error || '').slice(0, 200)
      }, nowMs, 'cli');
    }

    if (cliRes?.signInHold) {
      cliSignInHold = true;
      cliSignInHoldMessage = String(cliRes.error || '');
      const snapshot = buildModelQuotaSnapshot({ ultraSubTier, nowMs, locale: snapLocale });
      snapshot.backoff = null;
      snapshot.source = 'cli';
      snapshot.cliConsent = getConsentMeta();
      snapshot.cliStatus = {
        state: 'sign_in_required',
        holdPolling: true,
        failureKind: cliRes.failureKind || 'missing-credentials',
        message: cliSignInHoldMessage
      };
      backoffState = null;
      latestSnapshot = snapshot;
      await persistSnapshot(snapshot);
      return snapshot;
    }

    const failureState = String(cliRes?.failureKind || 'error');
    const snapshot = buildModelQuotaSnapshot({ ultraSubTier, nowMs, locale: snapLocale });
    snapshot.backoff = null;
    snapshot.source = 'cli';
    snapshot.cliConsent = getConsentMeta();
    snapshot.cliStatus = {
      state: failureState,
      holdPolling: failureState === 'circuit-breaker',
      failureKind: failureState,
      version: cliRes?.version || null,
      message: String(cliRes?.error || 'Antigravity CLI /usage failed.')
    };
    backoffState = null;
    latestSnapshot = snapshot;
    await persistSnapshot(snapshot);
    return snapshot;
  }

  async function refreshViaRpc(nowMs, opts = {}) {
    let quotaSummaryRes = null;
    let userStatusRes = null;
    const rpcOpts = { timeoutMs: RPC_TIMEOUT_MS, retryOnTimeout: false };

    try {
      quotaSummaryRes = await /** @type {any} */ (host.rpc).call('RetrieveUserQuotaSummary', {}, rpcOpts);
    } catch (err) {
      const backoffErr = classifyRpcBackoffError(err);
      if (backoffErr) {
        return enterBackoff(backoffErr, nowMs, 'rpc');
      }
    }

    const hasGroups = Array.isArray(quotaSummaryRes?.groups) && quotaSummaryRes.groups.length > 0;
    if (!hasGroups) {
      try {
        userStatusRes = await /** @type {any} */ (host.rpc).call(
          'GetUserStatus',
          { metadata: { ideName: 'antigravity', extensionName: 'antigravity' } },
          rpcOpts
        );
      } catch (err) {
        const backoffErr = classifyRpcBackoffError(err);
        if (backoffErr) {
          return enterBackoff(backoffErr, nowMs, 'rpc');
        }
      }
    }

    // 软消费可选 subscription 服务补齐 Ultra 子档（缺失时安全降级）
    const ultraSubTier = await readUltraSubTier();
    const snapLocale = resolveNodeLocale(opts.locale);

    const snapshot = buildModelQuotaSnapshot({
      userStatusRes,
      quotaSummaryRes,
      ultraSubTier,
      nowMs,
      locale: snapLocale
    });
    snapshot.backoff = null;
    snapshot.source = 'rpc';
    const consentMeta = getConsentMeta();
    if (consentMeta) {
      snapshot.cliConsent = consentMeta;
    }
    applyLocalShareToSnapshot(snapshot, nowMs, { locale: snapLocale });
    backoffState = null;
    latestSnapshot = snapshot;
    await persistSnapshot(snapshot);
    return snapshot;
  }

  async function refreshQuota(opts = {}) {
    const nowMs = getNowMs(opts);
    if (ensureActiveBackoff(nowMs)) {
      return buildBackoffSnapshot(nowMs, undefined, opts.locale);
    }
    const useCli = !opts.forceRpc && isCliActive();
    const targetSource = useCli ? 'cli' : 'rpc';
    if (inflightRefresh && inflightSource === targetSource) {
      return inflightRefresh;
    }

    const run = (async () => {
      return useCli ? await refreshViaCli(nowMs, opts) : await refreshViaRpc(nowMs, opts);
    })();
    inflightRefresh = run;
    inflightSource = targetSource;

    try {
      return await run;
    } finally {
      if (inflightRefresh === run) {
        inflightRefresh = null;
        inflightSource = null;
      }
    }
  }

  const serviceMethods = {
    async getSnapshot(opts = {}) {
      const nowMs = getNowMs(opts);
      const targetLocale = resolveNodeLocale(opts.locale);
      if (ensureActiveBackoff(nowMs)) {
        return buildBackoffSnapshot(nowMs, undefined, targetLocale);
      }

      if (!opts.force) {
        const stateSnap = await readStateSnapshot();
        if (stateSnap) {
          applyPassiveSnapshot(stateSnap, nowMs);
          if (ensureActiveBackoff(nowMs)) {
            return buildBackoffSnapshot(nowMs, undefined, targetLocale);
          }
        }

        const expectedSource = isCliActive() ? 'cli' : 'rpc';
        const cacheWindowMs = getPassiveFreshWindowMs(currentSettings.pollIntervalMs, currentSettings.pollJitterPercent);
        if (
          isValidQuotaSnapshot(latestSnapshot) &&
          !latestSnapshot.backoff?.active &&
          (!latestSnapshot.source || latestSnapshot.source === expectedSource) &&
          nowMs >= Number(latestSnapshot.updatedAt) &&
          nowMs - Number(latestSnapshot.updatedAt) < cacheWindowMs
        ) {
          if (latestSnapshot.locale !== targetLocale) {
            const localized = localizeQuotaSnapshot(latestSnapshot, targetLocale, nowMs);
            if (!opts.locale) {
              latestSnapshot = localized;
            }
            return localized;
          }
          return latestSnapshot;
        }
      }

      const snap = await refreshQuota(opts);
      if (isValidQuotaSnapshot(snap) && snap.locale !== targetLocale) {
        return localizeQuotaSnapshot(snap, targetLocale, nowMs);
      }
      return snap;
    },
    async refresh(opts = {}) {
      const nowMs = getNowMs(opts);
      const targetLocale = resolveNodeLocale(opts.locale);
      if (ensureActiveBackoff(nowMs)) {
        return buildBackoffSnapshot(nowMs, undefined, targetLocale);
      }
      const snap = await refreshQuota(opts);
      if (isValidQuotaSnapshot(snap) && snap.locale !== targetLocale) {
        return localizeQuotaSnapshot(snap, targetLocale, nowMs);
      }
      return snap;
    },
    async getMobileSnapshot(opts = {}) {
      const nowMs = getNowMs(opts);
      const targetLocale = resolveNodeLocale(opts.locale);
      const rawSnap = await serviceMethods.getSnapshot(opts);
      const snap = isValidQuotaSnapshot(rawSnap) && rawSnap.locale !== targetLocale
        ? localizeQuotaSnapshot(rawSnap, targetLocale, nowMs)
        : rawSnap;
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
    },
    async getCliStatus() {
      return {
        ok: true,
        enabled: currentSettings.quotaUsageEnabled,
        consented: Boolean(cliConsentAt),
        pending: Boolean(currentSettings.quotaUsageEnabled && !cliConsentAt),
        consentedAt: cliConsentAt || null,
        signInHold: cliSignInHold,
        inflight: Boolean(inflightRefresh),
        inflightSource,
        source: latestSnapshot?.source || (isCliActive() ? 'cli' : 'rpc'),
        cliStatus: latestSnapshot?.cliStatus || null
      };
    }
  };

  async function handleCliConsentRoute(body = {}) {
    const action = String(body?.action || 'status').toLowerCase();
    const nowMs = getNowMs(body);

    if (action === 'accept') {
      cliConsentAt = nowMs;
      cliSignInHold = false;
      cliSignInHoldMessage = '';
      await writeConsentState(cliConsentAt);
      const snapshot = isCliActive()
        ? await refreshQuota({ nowMs, force: true })
        : null;
      return {
        ok: true,
        enabled: currentSettings.quotaUsageEnabled,
        consented: true,
        pending: false,
        consentedAt: cliConsentAt,
        ...(snapshot ? { snapshot } : {})
      };
    }

    if (action === 'decline') {
      clearCliRuntimeState({ clearConsent: true });
      const snapshot = await refreshQuota({ nowMs, force: true, forceRpc: true });
      return {
        ok: true,
        enabled: currentSettings.quotaUsageEnabled,
        consented: false,
        pending: false,
        consentedAt: null,
        snapshot
      };
    }

    return {
      ok: true,
      enabled: currentSettings.quotaUsageEnabled,
      consented: Boolean(cliConsentAt),
      pending: Boolean(currentSettings.quotaUsageEnabled && !cliConsentAt),
      consentedAt: cliConsentAt || null,
      signInHold: cliSignInHold
    };
  }

  const stopSettingsSub = typeof host.settings?.onChange === 'function'
    ? host.settings.onChange((nextValues) => {
        const prevEnabled = currentSettings.quotaUsageEnabled;
        currentSettings = normalizeQuotaSettings(nextValues);

        if (!currentSettings.quotaUsageEnabled) {
          if (prevEnabled || cliConsentAt !== null || activeCliAbortController || cliSignInHold || latestSnapshot?.source === 'cli') {
            clearCliRuntimeState({ clearConsent: true });
          }
          return;
        }

        if (!prevEnabled && currentSettings.quotaUsageEnabled && !cliConsentAt && isValidQuotaSnapshot(latestSnapshot)) {
          latestSnapshot = {
            ...latestSnapshot,
            cliConsent: getConsentMeta()
          };
          try { host.state?.set?.(STATE_KEY, latestSnapshot); } catch {}
        }
      })
    : () => {};

  async function handleCycleCalibrateRoute(body = {}) {
    const nowMs = getNowMs(body);
    const poolId = String(body?.poolId || '').trim();
    if (!poolId) {
      return { ok: false, error: 'poolId is required' };
    }
    const mode = body?.mode === 'solo' ? 'solo' : 'manual';
    const updated = cycleTracker.calibrate(poolId, body?.targetPercent, {
      accountKey: body?.accountKey || 'default',
      mode,
      nowMs
    });
    if (!updated) {
      return { ok: false, error: 'Cycle record not found for poolId' };
    }
    await writeCycleState();
    const summary = cycleTracker.getSummary({
      accountKey: body?.accountKey || 'default',
      alertThreshold: currentSettings.localShareAlertThreshold,
      weights: currentSettings.localShareWeights
    });
    if (isValidQuotaSnapshot(latestSnapshot) && currentSettings.enableLocalQuotaShare) {
      latestSnapshot = { ...latestSnapshot, localShare: summary };
      await persistSnapshot(latestSnapshot);
    }
    return { ok: true, localShare: summary };
  }

  async function handleCycleResetRoute(body = {}) {
    const nowMs = getNowMs(body);
    const poolId = String(body?.poolId || '').trim();
    if (!poolId) {
      return { ok: false, error: 'poolId is required' };
    }
    const reset = cycleTracker.resetCycle(poolId, {
      accountKey: body?.accountKey || 'default',
      nowMs
    });
    if (!reset) {
      return { ok: false, error: 'Cycle record not found for poolId' };
    }
    await writeCycleState();
    const summary = cycleTracker.getSummary({
      accountKey: body?.accountKey || 'default',
      alertThreshold: currentSettings.localShareAlertThreshold,
      weights: currentSettings.localShareWeights
    });
    if (isValidQuotaSnapshot(latestSnapshot) && currentSettings.enableLocalQuotaShare) {
      latestSnapshot = { ...latestSnapshot, localShare: summary };
      await persistSnapshot(latestSnapshot);
    }
    return { ok: true, localShare: summary };
  }

  async function handleCycleActivityRoute(body = {}) {
    const nowMs = getNowMs(body);
    if (body?.isRemoteSsh === true || !currentSettings.enableLocalQuotaShare) {
      return { ok: true, ignored: true };
    }
    const ts = cycleTracker.recordLocalActivity({
      nowMs,
      tokens: body?.tokens || null,
      weights: currentSettings.localShareWeights
    });
    await writeCycleState();
    return { ok: true, lastLocalActivityAt: ts };
  }

  const stopSvc = host.services.provide('quota', serviceMethods, { realm: 'node', version: '1.0.0' });
  const stopSnapRoute = await host.bridge.registerRoute('/snapshot', async (body) => await serviceMethods.getSnapshot(body || {}));
  const stopRefreshRoute = await host.bridge.registerRoute('/refresh', async (body) => await serviceMethods.refresh(body || {}));
  const stopConsentRoute = await host.bridge.registerRoute('/cli-consent', async (body) => await handleCliConsentRoute(body || {}));
  const stopCycleStatusRoute = await host.bridge.registerRoute('/cycle-status', async (/** @type {any} */ body) => ({
    ok: true,
    localShare: cycleTracker.getSummary({
      accountKey: body?.accountKey || 'default',
      alertThreshold: currentSettings.localShareAlertThreshold,
      weights: currentSettings.localShareWeights
    })
  }));
  const stopCycleCalibrateRoute = await host.bridge.registerRoute('/cycle-calibrate', async (body) => await handleCycleCalibrateRoute(body || {}));
  const stopCycleResetRoute = await host.bridge.registerRoute('/cycle-reset', async (body) => await handleCycleResetRoute(body || {}));
  const stopCycleActivityRoute = await host.bridge.registerRoute('/cycle-activity', async (body) => await handleCycleActivityRoute(body || {}));

  disposers.push(
    () => {
      disposed = true;
      abortInflightCli();
    },
    stopStateSub,
    stopLocaleSub,
    stopSettingsSub,
    stopSvc,
    stopSnapRoute,
    stopRefreshRoute,
    stopConsentRoute,
    stopCycleStatusRoute,
    stopCycleCalibrateRoute,
    stopCycleResetRoute,
    stopCycleActivityRoute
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
