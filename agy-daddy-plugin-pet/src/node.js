// @ts-check
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { getBuiltinThemes, getBuiltinThemeById } = require('./shared/themes');
const { mapTpsToMotion, createSpeedSmoother } = require('./shared/pet-rig-evaluator');
const {
  isSessionLifecycleExcluded,
  normalizeModelName,
  isShadowOrImageModel,
  looksLikeRawModelId,
  lookupModelDisplayName,
  buildModelDisplayNameMap,
  resolveModelDisplayName,
  extractModelFromSteps,
  extractModelFromSummary,
  formatTpsValue,
  isSessionWatched,
  resolveSessionOrgInfo,
  classifyStepAttention,
  TailStepTpsEstimator
} = require('./session-watch-aggregator');
const {
  importThemePack,
  listCustomThemes,
  deleteCustomTheme
} = require('./theme-pack-sandbox');

let activeHost = null;
let activeDebugHooks = null;
let disposers = [];

const POLL_TRAJECTORIES_INTERVAL_MS = 2000;
const POLL_TAIL_ACTIVE_INTERVAL_MS = 500;
const POLL_TAIL_IDLE_INTERVAL_MS = 2000;
const MAX_TAIL_STEPS = 4;
const STEP_CACHE_MAX_SESSIONS = 64;
const MODEL_CATALOG_TTL_MS = 10 * 60 * 1000;
const MODEL_CATALOG_MISS_RETRY_MS = 30 * 1000;

function getCustomThemesDir(host) {
  if (host.storage?.dir) {
    return path.join(host.storage.dir, 'custom-themes');
  }
  const stateDir = process.env.AGY_DADDY_STATE_DIR || path.join(process.cwd(), '.agy-pet-data');
  return path.join(stateDir, 'plugin-data', host.pluginId, 'custom-themes');
}

function buildOrderedAttentionQueue(pendingApprovals = [], quotaAlerts = [], errors = [], unreadReplies = []) {
  const seen = new Set();
  const queue = [];
  const sortedQuotaAlerts = [...(Array.isArray(quotaAlerts) ? quotaAlerts : [])].sort((a, b) => {
    const rankA = a?.severity === 'critical' ? 0 : 1;
    const rankB = b?.severity === 'critical' ? 0 : 1;
    return rankA - rankB;
  });
  for (const item of [...pendingApprovals, ...sortedQuotaAlerts, ...errors, ...unreadReplies]) {
    if (!item || !item.id || seen.has(item.id)) continue;
    seen.add(item.id);
    queue.push(item);
  }
  return queue;
}

const PET_LOCALES_DIR = path.resolve(__dirname, '..', 'locales');
/** @type {Map<string, Record<string, string>>} */
const petLocaleCache = new Map();

/** @param {any} raw */
function normalizePetLocale(raw) {
  const val = typeof raw === 'string'
    ? raw
    : (raw && typeof raw === 'object' ? String(raw.bcp47 || raw.locale || raw.lang || '') : '');
  const clean = String(val || '').trim();
  if (!clean) return 'zh-CN';
  const lower = clean.toLowerCase();
  if (lower === 'zh-tw' || lower === 'zh-hk' || lower === 'zh-hant' || lower.startsWith('zh-hant-')) return 'zh-TW';
  if (lower === 'zh' || lower === 'zh-cn' || lower === 'zh-hans' || lower.startsWith('zh-')) return 'zh-CN';
  const base = lower.split('-')[0];
  return base || 'en';
}

/** @param {string} locale */
function loadPetLocaleDict(locale) {
  const norm = normalizePetLocale(locale);
  if (petLocaleCache.has(norm)) {
    return /** @type {Record<string, string>} */ (petLocaleCache.get(norm));
  }
  const candidates = Array.from(new Set([norm, 'en', 'zh-CN']));
  for (const code of candidates) {
    const filePath = path.join(PET_LOCALES_DIR, `${code}.json`);
    try {
      if (fs.existsSync(filePath)) {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        if (parsed && typeof parsed === 'object') {
          petLocaleCache.set(norm, parsed);
          return parsed;
        }
      }
    } catch {}
  }
  return {};
}

/**
 * @param {string} locale
 * @param {string} key
 * @param {Record<string, string | number>} [vars]
 * @param {string} [fallback]
 */
function tPet(locale, key, vars = {}, fallback = '') {
  const dict = loadPetLocaleDict(locale);
  let template = typeof dict[key] === 'string' && dict[key] ? dict[key] : fallback;
  for (const [k, v] of Object.entries(vars)) {
    template = template.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
  }
  return template;
}

function formatQuotaAlertTitle(alert, locale = 'zh-CN') {
  const pool = String(alert?.poolTitle || alert?.poolId || 'Quota').trim();
  const win = alert?.windowKey === 'weekly'
    ? tPet(locale, 'quotaAlert.windowWeekly', {}, 'Week')
    : tPet(locale, 'quotaAlert.window5h', {}, '5h');
  const account = String(alert?.accountLabel || '').trim();
  const base = `${pool} (${win})`;
  return account ? `[${account}] ${base}` : base;
}

function formatQuotaAlertSummary(alert, locale = 'zh-CN') {
  const countdown = alert?.countdownText ? ` · ${alert.countdownText}` : '';
  if (alert?.kind === 'local_share_high') {
    const text = tPet(
      locale,
      'quotaAlert.localShareSummary',
      { percent: alert.usedPercent ?? '--', threshold: alert.threshold ?? '--' },
      `Local share ${alert.usedPercent ?? '--'}% (≥${alert.threshold ?? '--'}%)`
    );
    return `${text}${countdown}`;
  }
  const text = tPet(
    locale,
    'quotaAlert.remainingSummary',
    { percent: alert?.remainingPercent ?? '--', threshold: alert?.threshold ?? '--' },
    `${alert?.remainingPercent ?? '--'}% remaining (≤${alert?.threshold ?? '--'}%)`
  );
  return `${text}${countdown}`;
}

function toPetQuotaAlertItem(alert, locale = 'zh-CN') {
  const isCritical = alert?.severity === 'critical';
  return {
    id: String(alert.id),
    kind: 'quota-alert',
    severity: isCritical ? 'critical' : 'warning',
    alertKind: alert.kind || 'quota_low',
    cascadeId: `quota:${alert.accountId || 'default'}:${alert.poolId || 'pool'}`,
    sessionTitle: formatQuotaAlertTitle(alert, locale),
    summary: formatQuotaAlertSummary(alert, locale),
    priority: isCritical ? 'high' : 'normal',
    requiresAction: isCritical,
    poolId: alert.poolId || '',
    poolTitle: alert.poolTitle || alert.poolId || '',
    windowKey: alert.windowKey || '5h',
    remainingPercent: alert.remainingPercent ?? null,
    usedPercent: alert.usedPercent ?? null,
    threshold: alert.threshold ?? null,
    accountId: alert.accountId || 'default',
    accountLabel: alert.accountLabel || '',
    countdownText: alert.countdownText || '',
    resetTimeText: alert.resetTimeText || '',
    timestamp: Number(alert.triggeredAt) || Date.now()
  };
}

const VALID_DISPLAY_MODES = ['both', 'desktop-only', 'web-only', 'none'];

function displayModeToFlags(mode) {
  if (mode === 'desktop-only') return { desktopVisible: true, webVisible: false };
  if (mode === 'web-only') return { desktopVisible: false, webVisible: true };
  if (mode === 'none') return { desktopVisible: false, webVisible: false };
  return { desktopVisible: true, webVisible: true };
}

function flagsToDisplayMode(desktopVisible, webVisible) {
  if (desktopVisible && webVisible) return 'both';
  if (desktopVisible && !webVisible) return 'desktop-only';
  if (!desktopVisible && webVisible) return 'web-only';
  return 'none';
}
function normalizeSettings(raw = {}) {
  const hasExplicitMode = VALID_DISPLAY_MODES.includes(raw.displayMode);
  let desktopVisible;
  let webVisible;
  if (hasExplicitMode && raw.desktopVisible === undefined && raw.webVisible === undefined) {
    ({ desktopVisible, webVisible } = displayModeToFlags(raw.displayMode));
  } else if (
    hasExplicitMode &&
    raw.displayMode !== 'both' &&
    raw.desktopVisible === true &&
    raw.webVisible === true
  ) {
    ({ desktopVisible, webVisible } = displayModeToFlags(raw.displayMode));
  } else {
    desktopVisible = raw.desktopVisible !== false;
    webVisible = raw.webVisible !== false;
  }
  const displayMode = flagsToDisplayMode(desktopVisible, webVisible);

  return {
    enabled: raw.enabled !== false,
    displayMode,
    desktopVisible,
    webVisible,
    themeId: String(raw.themeId || 'daddy-orb').trim() || 'daddy-orb',
    petScale: Math.min(2.0, Math.max(0.6, Number(raw.petScale || 1.0))),
    roamMode: ['none', 'bottom-edge', 'screen-edges', 'free-workarea'].includes(raw.roamMode)
      ? raw.roamMode
      : 'bottom-edge',
    followCurrentSession: raw.followCurrentSession !== false,
    excludeCurrentSession: raw.excludeCurrentSession === true,
    projectWhitelist: Array.isArray(raw.projectWhitelist) ? raw.projectWhitelist.map(String).filter(Boolean) : [],
    groupWhitelist: Array.isArray(raw.groupWhitelist) ? raw.groupWhitelist.map(String).filter(Boolean) : []
  };
}

/** @param {import('../../agy-daddy-host/sdk/index.d.ts').AgyHostApi} host */
async function activate(host, options = {}) {
  activeHost = host;
  const trajectoriesIntervalMs = Number.isFinite(Number(options?.trajectoriesIntervalMs)) && Number(options.trajectoriesIntervalMs) > 0
    ? Number(options.trajectoriesIntervalMs)
    : POLL_TRAJECTORIES_INTERVAL_MS;
  const tailActiveIntervalMs = Number.isFinite(Number(options?.tailActiveIntervalMs)) && Number(options.tailActiveIntervalMs) > 0
    ? Number(options.tailActiveIntervalMs)
    : POLL_TAIL_ACTIVE_INTERVAL_MS;
  const tailIdleIntervalMs = Number.isFinite(Number(options?.tailIdleIntervalMs)) && Number(options.tailIdleIntervalMs) > 0
    ? Number(options.tailIdleIntervalMs)
    : POLL_TAIL_IDLE_INTERVAL_MS;
  const maxCachedSessions = Number.isInteger(options?.maxCachedSessions) && options.maxCachedSessions > 0
    ? options.maxCachedSessions
    : STEP_CACHE_MAX_SESSIONS;

  const customThemesDir = getCustomThemesDir(host);
  const smoother = createSpeedSmoother(0.35);
  const tpsEstimator = new TailStepTpsEstimator(3000);
  const ackedBubbleIds = new Set();
  const lastAckedStepBySession = new Map();
  const stepCacheBySession = new Map();
  const lastErrorBySession = new Map();

  let overlayHandle = null;
  let trayHandle = null;
  let syncingDisplayMode = false;
  let overlaySupported = { supported: false, backend: 'none' };
  let liveContextState = null;
  let contextSnapshotState = null;
  let sessionOrgState = null;
  let readStateSnapshot = {};
  let activeSessionState = {
    desktopSessionId: null,
    desktopBusy: false,
    webSessionId: null,
    activeSurface: 'desktop',
    updatedAt: 0
  };
  let desktopViewport = {
    compact: false,
    short: false,
    width: 1280,
    height: 800,
    safeBottomPx: 0
  };
  let lastAppliedCompactKey = '';
  let trajectorySummaries = {};
  let lastActiveAt = Date.now();
  let lastBroadcastJson = '';
  let selectedDesktopBubbleId = null;
  let pollTimer = null;
  let tailTimer = null;
  let tailTimerDelayMs = tailActiveIntervalMs;
  let disposed = false;
  let pollTrajectoriesInFlight = false;
  let pollTailStepsInFlight = false;
  let syncOutputsCount = 0;
  let modelDisplayNameMap = new Map();
  let modelCatalogFetchedAt = 0;
  let modelCatalogInFlight = false;
  let lastCatalogMissRefreshAt = 0;
  /** @type {any[]} */
  let rawQuotaAlerts = [];
  let currentHostLocale = 'zh-CN';

  function syncQuotaAlertsFromState(val) {
    const list = Array.isArray(val?.alerts) ? val.alerts : Array.isArray(val) ? val : [];
    rawQuotaAlerts = list.filter((item) => item && typeof item === 'object' && item.id && item.channels?.pet !== false);
  }

  try {
    const initLocale = host.state?.get?.('state:host.locale@1');
    if (initLocale && typeof /** @type {any} */ (initLocale).then !== 'function') {
      currentHostLocale = normalizePetLocale(initLocale);
    }
  } catch {}

  try {
    const initQuotaAlerts = host.state?.get?.('state:quota.alerts@1');
    if (initQuotaAlerts && typeof /** @type {any} */ (initQuotaAlerts).then !== 'function') {
      syncQuotaAlertsFromState(initQuotaAlerts);
    }
  } catch {}

  async function refreshModelCatalog(force = false) {
    if (disposed || modelCatalogInFlight) return;
    const now = Date.now();
    if (!force && modelCatalogFetchedAt > 0 && now - modelCatalogFetchedAt < MODEL_CATALOG_TTL_MS) {
      return;
    }
    modelCatalogInFlight = true;
    try {
      const [userStatusRes, availRes] = await Promise.all([
        host.rpc.call('GetUserStatus', {}).catch(() => null),
        host.rpc.call('GetAvailableModels', { forceRefresh: false }).catch(() => null)
      ]);
      if (disposed) return;
      const nextMap = buildModelDisplayNameMap(userStatusRes, availRes);
      modelCatalogFetchedAt = Date.now();
      if (nextMap.size > 0) {
        let changed = nextMap.size !== modelDisplayNameMap.size;
        if (!changed) {
          for (const [k, v] of nextMap) {
            if (modelDisplayNameMap.get(k) !== v) {
              changed = true;
              break;
            }
          }
        }
        modelDisplayNameMap = nextMap;
        if (changed) {
          await syncOutputs(false);
        }
      }
    } catch {} finally {
      modelCatalogInFlight = false;
    }
  }

  function maybeScheduleCatalogRefreshForMiss(rawCandidate) {
    if (disposed || !rawCandidate) return;
    if (!looksLikeRawModelId(rawCandidate)) return;
    if (lookupModelDisplayName(rawCandidate, modelDisplayNameMap)) return;
    const now = Date.now();
    if (now - lastCatalogMissRefreshAt < MODEL_CATALOG_MISS_RETRY_MS) return;
    lastCatalogMissRefreshAt = now;
    void refreshModelCatalog(true);
  }

  function getStepCacheEntry(cid) {
    const entry = stepCacheBySession.get(cid);
    if (!entry) return undefined;
    stepCacheBySession.delete(cid);
    stepCacheBySession.set(cid, entry);
    return entry;
  }

  function setStepCacheEntry(cid, entry) {
    if (stepCacheBySession.has(cid)) {
      stepCacheBySession.delete(cid);
    }
    stepCacheBySession.set(cid, entry);
    while (stepCacheBySession.size > maxCachedSessions) {
      const oldestKey = stepCacheBySession.keys().next().value;
      if (oldestKey === undefined) break;
      stepCacheBySession.delete(oldestKey);
      tpsEstimator.clear(oldestKey);
    }
  }

  function pruneSessionCaches(activeSummaries) {
    if (!activeSummaries || typeof activeSummaries !== 'object') return;
    const activeIds = new Set(Object.keys(activeSummaries));
    for (const cid of stepCacheBySession.keys()) {
      if (!activeIds.has(cid)) {
        stepCacheBySession.delete(cid);
        tpsEstimator.clear(cid);
      }
    }
    for (const cid of lastAckedStepBySession.keys()) {
      if (!activeIds.has(cid)) {
        lastAckedStepBySession.delete(cid);
      }
    }
    for (const cid of lastErrorBySession.keys()) {
      if (!activeIds.has(cid)) {
        lastErrorBySession.delete(cid);
      }
    }
    const activeQuotaAlertIds = new Set(rawQuotaAlerts.map((a) => String(a.id)));
    for (const bid of ackedBubbleIds) {
      if (bid.startsWith('quota-alert:')) {
        if (!activeQuotaAlertIds.has(bid)) {
          ackedBubbleIds.delete(bid);
        }
        continue;
      }
      const sep = bid.indexOf(':');
      if (sep > 0) {
        const cid = bid.slice(0, sep);
        if (!activeIds.has(cid)) {
          ackedBubbleIds.delete(bid);
        }
      }
    }
    while (stepCacheBySession.size > maxCachedSessions) {
      const oldestKey = stepCacheBySession.keys().next().value;
      if (oldestKey === undefined) break;
      stepCacheBySession.delete(oldestKey);
      tpsEstimator.clear(oldestKey);
    }
  }

  /** @type {Record<string, any>} */
  const savedPersisted = host.storage?.readJson?.('pet-ui.json', {})?.data || {};
  /** @type {Set<string>} */
  const ackedQuotaAlertIds = new Set(
    Array.isArray(savedPersisted.ackedQuotaAlertIds)
      ? savedPersisted.ackedQuotaAlertIds.map((id) => String(id || '').trim()).filter(Boolean)
      : []
  );
  for (const id of ackedQuotaAlertIds) {
    ackedBubbleIds.add(id);
  }
  let webAnchor = savedPersisted.webAnchor && typeof savedPersisted.webAnchor === 'object'
    ? {
        xRatio: Math.min(0.95, Math.max(0.02, Number(savedPersisted.webAnchor.xRatio ?? 0.88))),
        yRatio: Math.min(0.95, Math.max(0.05, Number(savedPersisted.webAnchor.yRatio ?? 0.82)))
      }
    : { xRatio: 0.88, yRatio: 0.82 };
  let desktopBounds = savedPersisted.desktopBounds && typeof savedPersisted.desktopBounds === 'object'
    ? {
        ...savedPersisted.desktopBounds,
        width: Math.max(248, Number(savedPersisted.desktopBounds.width) || 248),
        height: Math.max(264, Number(savedPersisted.desktopBounds.height) || 264)
      }
    : { width: 248, height: 264, anchor: 'bottom-right' };

  function persistUiPrefs() {
    try {
      host.storage?.writeJson?.('pet-ui.json', {
        webAnchor,
        desktopBounds,
        ackedQuotaAlertIds: Array.from(ackedQuotaAlertIds).slice(-200)
      });
    } catch {}
  }

  function listAllThemes() {
    const builtins = getBuiltinThemes();
    const customs = listCustomThemes(customThemesDir);
    return [...builtins, ...customs];
  }

  function resolveTheme(themeId) {
    const customs = listCustomThemes(customThemesDir);
    const customMatch = customs.find((t) => t.id === themeId);
    if (customMatch) return customMatch;
    return getBuiltinThemeById(themeId);
  }

  function getCurrentFocusSessionId() {
    if (activeSessionState.activeSurface === 'pc-web' && activeSessionState.webSessionId) {
      return activeSessionState.webSessionId;
    }
    return activeSessionState.desktopSessionId || contextSnapshotState?.cascadeId || null;
  }

  function buildPetState() {
    const settings = normalizeSettings(host.settings?.get?.() || {});
    const focusSessionId = getCurrentFocusSessionId();
    const pendingApprovals = [];
    const unreadReplies = [];
    const watchedSessions = [];

    for (const [cid, summary] of Object.entries(trajectorySummaries)) {
      const wsUri = summary?.workspaces?.[0]?.workspaceFolderAbsoluteUri || summary?.workspaceUri || '';
      const sessionObj = {
        cascadeId: cid,
        sessionTitle: summary?.annotations?.title || summary?.summary || cid.slice(0, 8),
        workspaceUri: wsUri,
        isSubagent: Boolean(summary?.isSubagent)
      };
      if (!isSessionWatched(sessionObj, settings, sessionOrgState, focusSessionId)) {
        continue;
      }
      const orgInfo = resolveSessionOrgInfo(sessionObj, sessionOrgState);
      const statusStr = String(summary?.status || '');
      const isRunning = /RUNNING/i.test(statusStr);
      const cached = getStepCacheEntry(cid);
      const readRec = readStateSnapshot?.[cid];
      const readStepCount = Number(readRec?.readStepCount || 0);

      watchedSessions.push({
        cascadeId: cid,
        sessionTitle: sessionObj.sessionTitle,
        isRunning,
        isFocus: cid === focusSessionId,
        stepCount: Number(summary?.stepCount || 0),
        orgInfo
      });

      if (cached && Array.isArray(cached.steps) && cached.steps.length > 0) {
        const tailOffset = Number.isInteger(cached.tailOffset) ? cached.tailOffset : 0;
        const startIdx = Math.max(0, cached.steps.length - MAX_TAIL_STEPS);
        for (let i = cached.steps.length - 1; i >= startIdx; i--) {
          const stepObj = cached.steps[i];
          const absStepIdx = Number.isInteger(stepObj?.stepIndex) ? stepObj.stepIndex : (tailOffset + i);
          const item = classifyStepAttention(stepObj, absStepIdx, {
            cascadeId: cid,
            sessionTitle: sessionObj.sessionTitle,
            ...orgInfo
          });
          if (!item) continue;
          if (item.kind === 'approval') {
            if (!ackedBubbleIds.has(item.id)) {
              pendingApprovals.push(item);
            }
          } else if (item.kind === 'reply') {
            const totalSteps = Number(summary?.stepCount || cached.stepCount || (tailOffset + cached.steps.length));
            const lastAckStep = lastAckedStepBySession.get(cid) || 0;
            if (!isRunning && totalSteps > readStepCount && absStepIdx > lastAckStep && !ackedBubbleIds.has(item.id)) {
              unreadReplies.push(item);
            }
            break;
          } else if (item.kind === 'error') {
            if (!ackedBubbleIds.has(item.id)) {
              lastErrorBySession.set(cid, item);
            }
            break;
          }
        }
      }
    }

    // Determine primary TPS & busy source
    const liveValid = liveContextState && (Date.now() - Number(liveContextState.updatedAt || 0) < 15000);
    let activeTps = null;
    let activeBusy = false;
    let primarySessionId = focusSessionId;
    let primarySessionTitle = '';

    const focusWatched = watchedSessions.find((s) => s.isFocus);
    const runningWatched = watchedSessions.filter((s) => s.isRunning);

    if (
      settings.followCurrentSession &&
      !settings.excludeCurrentSession &&
      liveValid &&
      liveContextState.busy &&
      (!focusWatched || focusWatched.isRunning || liveContextState.tps !== null)
    ) {
      activeBusy = true;
      activeTps = liveContextState.tps ?? null;
      primarySessionId = liveContextState.cascadeId || focusSessionId;
    } else if (runningWatched.length > 0) {
      let best = runningWatched[0];
      let bestTps = (liveValid && liveContextState.cascadeId === best.cascadeId && liveContextState.tps !== null)
        ? liveContextState.tps
        : (stepCacheBySession.get(best.cascadeId)?.liveTps ?? null);
      for (const s of runningWatched) {
        const candTps = (liveValid && liveContextState.cascadeId === s.cascadeId && liveContextState.tps !== null)
          ? liveContextState.tps
          : (stepCacheBySession.get(s.cascadeId)?.liveTps ?? null);
        if (candTps !== null && (bestTps === null || candTps > bestTps)) {
          best = s;
          bestTps = candTps;
        }
      }
      activeBusy = true;
      activeTps = bestTps;
      primarySessionId = best.cascadeId;
      primarySessionTitle = best.sessionTitle;
    }

    // Aggregate working session count & total tokens/s across all active non-excluded sessions
    const workingSessionIds = new Set();
    const runningNonExcludedIds = [];
    for (const [cid, summary] of Object.entries(trajectorySummaries)) {
      const wsUri = summary?.workspaces?.[0]?.workspaceFolderAbsoluteUri || summary?.workspaceUri || '';
      const sessionObj = {
        cascadeId: cid,
        workspaceUri: wsUri,
        isSubagent: Boolean(summary?.isSubagent)
      };
      if (isSessionLifecycleExcluded(sessionObj, sessionOrgState)) {
        continue;
      }
      if (/RUNNING/i.test(String(summary?.status || ''))) {
        workingSessionIds.add(cid);
        runningNonExcludedIds.push(cid);
      }
    }
    if (liveValid && liveContextState.busy) {
      const liveCid = liveContextState.cascadeId ? String(liveContextState.cascadeId).trim() : '__live__';
      const liveSummary = liveCid !== '__live__' ? trajectorySummaries[liveCid] : null;
      const liveExcluded = liveCid !== '__live__' && isSessionLifecycleExcluded(
        { cascadeId: liveCid, isSubagent: Boolean(liveSummary?.isSubagent) },
        sessionOrgState
      );
      if (!liveExcluded) {
        workingSessionIds.add(liveCid);
      }
    }

    let rawTotalTps = 0;
    for (const cid of workingSessionIds) {
      const liveMatch = liveValid && (cid === '__live__' || liveContextState.cascadeId === cid);
      const liveVal = liveMatch && liveContextState.tps !== null && liveContextState.tps !== undefined
        ? Number(liveContextState.tps)
        : NaN;
      const cachedVal = cid !== '__live__'
        ? Number(stepCacheBySession.get(cid)?.liveTps ?? NaN)
        : NaN;
      const tpsVal = Number.isFinite(liveVal) && liveVal > 0
        ? liveVal
        : (Number.isFinite(cachedVal) && cachedVal > 0 ? cachedVal : 0);
      rawTotalTps += tpsVal;
    }
    const workingSessionCount = workingSessionIds.size;
    const totalTps = workingSessionCount > 0 && rawTotalTps > 0 ? Number(rawTotalTps.toFixed(1)) : 0;

    const snapCid = contextSnapshotState?.cascadeId ? String(contextSnapshotState.cascadeId).trim() : null;
    const snapPrimary = normalizeModelName(contextSnapshotState?.model);
    const snapRaw = normalizeModelName(contextSnapshotState?.modelRaw);
    const snapResolved = resolveModelDisplayName(snapPrimary, snapRaw, modelDisplayNameMap);
    const snapNonShadow = snapResolved && !isShadowOrImageModel(snapResolved) && !isShadowOrImageModel(snapRaw)
      ? snapResolved
      : null;

    function resolveSessionModelCandidate(cid) {
      if (!cid) return null;
      if (snapCid && cid === snapCid && snapNonShadow) {
        return snapNonShadow;
      }
      const cached = stepCacheBySession.get(cid);
      const fromSteps = cached ? extractModelFromSteps(cached.steps) : null;
      if (fromSteps) {
        maybeScheduleCatalogRefreshForMiss(fromSteps);
        const resolved = resolveModelDisplayName(fromSteps, null, modelDisplayNameMap);
        if (resolved && !isShadowOrImageModel(resolved)) return resolved;
      }
      const fromSummary = extractModelFromSummary(trajectorySummaries[cid]);
      if (fromSummary) {
        maybeScheduleCatalogRefreshForMiss(fromSummary);
        const resolved = resolveModelDisplayName(fromSummary, null, modelDisplayNameMap);
        if (resolved && !isShadowOrImageModel(resolved)) return resolved;
      }
      return null;
    }

    function resolveCurrentModelName() {
      if (liveValid) {
        const liveModel = normalizeModelName(liveContextState?.model);
        if (liveModel && !isShadowOrImageModel(liveModel)) {
          maybeScheduleCatalogRefreshForMiss(liveModel);
          const resolved = resolveModelDisplayName(liveModel, null, modelDisplayNameMap);
          if (resolved && !isShadowOrImageModel(resolved)) return resolved;
        }
      }
      if (snapPrimary || snapRaw) {
        maybeScheduleCatalogRefreshForMiss(snapRaw || snapPrimary);
      }
      if (
        snapNonShadow &&
        (!focusSessionId || !snapCid || snapCid === focusSessionId || snapCid === primarySessionId)
      ) {
        return snapNonShadow;
      }
      const probeIds = [];
      for (const cid of [primarySessionId, focusSessionId, ...runningNonExcludedIds]) {
        if (cid && !probeIds.includes(cid)) probeIds.push(cid);
      }
      for (const cid of probeIds) {
        const m = resolveSessionModelCandidate(cid);
        if (m) return m;
      }
      if (snapNonShadow) return snapNonShadow;
      if (snapCid) {
        const m = resolveSessionModelCandidate(snapCid);
        if (m) return m;
      }
      return null;
    }
    const modelName = resolveCurrentModelName();

    if (!primarySessionTitle && primarySessionId) {
      primarySessionTitle = trajectorySummaries[primarySessionId]?.annotations?.title
        || trajectorySummaries[primarySessionId]?.summary
        || '';
    }

    if (activeBusy || pendingApprovals.length > 0 || unreadReplies.length > 0) {
      lastActiveAt = Date.now();
    }
    const idleMs = Math.max(0, Date.now() - lastActiveAt);
    const hasApproval = pendingApprovals.length > 0;
    const errors = Array.from(lastErrorBySession.values());
    const activeError = errors[0] || null;
    const motionRaw = mapTpsToMotion({
      tps: activeTps,
      busy: activeBusy,
      idleMs,
      hasApproval,
      hasError: !hasApproval && Boolean(activeError)
    });
    const speedFactor = smoother.push(motionRaw.rawSpeedFactor);

    const quotaAlerts = rawQuotaAlerts
      .filter((alert) => alert && alert.id && !ackedBubbleIds.has(String(alert.id)) && !ackedQuotaAlertIds.has(String(alert.id)))
      .map((alert) => toPetQuotaAlertItem(alert, currentHostLocale));

    const queue = buildOrderedAttentionQueue(pendingApprovals, quotaAlerts, errors, unreadReplies);
    let activeIndex = -1;
    if (queue.length === 0) {
      selectedDesktopBubbleId = null;
    } else if (selectedDesktopBubbleId) {
      activeIndex = queue.findIndex((item) => item.id === selectedDesktopBubbleId);
      if (activeIndex < 0) {
        activeIndex = 0;
        selectedDesktopBubbleId = queue[0].id;
      }
    } else {
      activeIndex = 0;
      selectedDesktopBubbleId = queue[0].id;
    }
    const activeBubble = activeIndex >= 0 ? queue[activeIndex] : null;
    const theme = resolveTheme(settings.themeId);
    const projects = Array.isArray(sessionOrgState?.projects)
      ? sessionOrgState.projects.map((p) => ({ id: p.id, name: p.name }))
      : [];
    const groups = Array.isArray(sessionOrgState?.groups)
      ? sessionOrgState.groups.map((g) => ({ id: g.id, name: g.name }))
      : [];

    return {
      state: {
        enabled: settings.enabled,
        displayMode: settings.displayMode,
        desktopVisible: settings.desktopVisible,
        webVisible: settings.webVisible,
        themeId: theme.id,
        petScale: settings.petScale,
        roamMode: settings.roamMode,
        webAnchor,
        motion: {
          animState: motionRaw.animState,
          tps: activeTps,
          speedFactor,
          roamSpeedPxPerSec: motionRaw.roamSpeedPxPerSec,
          primarySessionId,
          primarySessionTitle,
          watchedRunningCount: runningWatched.length
        },
        metrics: {
          modelName,
          workingSessionCount,
          totalTps
        },
        attention: {
          pendingApprovals,
          quotaAlerts,
          unreadReplies,
          errors,
          activeBubble,
          activeIndex: activeIndex >= 0 ? activeIndex : 0,
          totalCount: queue.length
        },
        orgCatalog: { projects, groups },
        updatedAt: Date.now()
      },
      theme
    };
  }

  function computeOverlayLayout(petState) {
    const isCompactOrShort = Boolean(desktopViewport.compact || desktopViewport.short);
    if (!isCompactOrShort) {
      return {
        isCompact: false,
        scale: petState.petScale,
        roam: {
          enabled: petState.roamMode !== 'none',
          mode: petState.roamMode,
          baseSpeedPxPerSec: petState.motion.roamSpeedPxPerSec
        },
        bounds: desktopBounds
      };
    }
    const baseW = Number(desktopBounds.width) || 248;
    const baseH = Number(desktopBounds.height) || 264;
    const compactWidth = Math.max(150, Math.round(baseW * 0.72));
    const compactHeight = Math.max(160, Math.round(baseH * 0.72));
    const safeBottom = Math.max(36, Number(desktopViewport.safeBottomPx) || 36);
    const bottomClearance = safeBottom + 72;
    const vw = Number(desktopViewport.width) || 390;
    const vh = Number(desktopViewport.height) || 844;
    const safeX = Math.max(12, vw - compactWidth - 12);
    const safeY = Math.max(24, vh - compactHeight - bottomClearance);
    return {
      isCompact: true,
      scale: Math.min(petState.petScale, 0.72),
      roam: {
        enabled: false,
        mode: 'none',
        baseSpeedPxPerSec: 0
      },
      bounds: {
        ...desktopBounds,
        x: safeX,
        y: safeY,
        width: compactWidth,
        height: compactHeight
      }
    };
  }

  async function syncOutputs(force = false) {
    syncOutputsCount += 1;
    const { state: petState, theme } = buildPetState();
    const signature = JSON.stringify({
      ...petState,
      updatedAt: 0
    });
    if (force || signature !== lastBroadcastJson) {
      lastBroadcastJson = signature;
      host.state?.set?.('state:pet.state@1', petState);
    }

    if (trayHandle && typeof trayHandle.update === 'function') {
      try { await trayHandle.update({ checked: Boolean(petState.desktopVisible) }); } catch {}
    }

    const wantDesktop = Boolean(petState.enabled && petState.desktopVisible && overlaySupported.supported);
    if (!wantDesktop) {
      if (overlayHandle) {
        try { await overlayHandle.dispose(); } catch {}
        overlayHandle = null;
      }
      return petState;
    }

    const layout = computeOverlayLayout(petState);
    if (!overlayHandle && typeof host.overlay?.createWindow === 'function') {
      try {
        overlayHandle = await host.overlay.createWindow({
          id: 'pet-companion',
          bounds: layout.bounds,
          visible: true
        });
        lastAppliedCompactKey = layout.isCompact
          ? `1:${layout.bounds.x}:${layout.bounds.y}:${layout.bounds.width}:${layout.bounds.height}`
          : '0';
        overlayHandle.onInteraction((ev) => {
          void handleInteractionEvent({
            action: ev.type,
            source: 'desktop',
            bubbleId: ev.bubbleId,
            itemId: ev.itemId,
            bounds: ev.bounds
          });
        });
        await overlayHandle.setScene(theme.scene);
      } catch {
        overlayHandle = null;
        return petState;
      }
    }

    if (overlayHandle) {
      const nextCompactKey = layout.isCompact
        ? `1:${layout.bounds.x}:${layout.bounds.y}:${layout.bounds.width}:${layout.bounds.height}`
        : '0';
      if (nextCompactKey !== lastAppliedCompactKey && typeof overlayHandle.setBounds === 'function') {
        lastAppliedCompactKey = nextCompactKey;
        await overlayHandle.setBounds(layout.bounds).catch(() => {});
      }
      const bubble = petState.attention.activeBubble;
      const isImportant = Boolean(
        bubble &&
        (bubble.priority === 'high' ||
          bubble.requiresAction ||
          bubble.kind === 'approval' ||
          (bubble.kind === 'quota-alert' && bubble.severity === 'critical'))
      );
      const badge = bubble
        ? bubble.kind === 'approval'
          ? (bubble.interactionType === 'askQuestion' ? '需要回复' : '需要审批')
          : bubble.kind === 'quota-alert'
            ? (bubble.severity === 'critical'
              ? tPet(currentHostLocale, 'quotaAlert.criticalBadge', {}, 'Quota Critical')
              : tPet(currentHostLocale, 'quotaAlert.warnBadge', {}, 'Quota Warning'))
            : bubble.kind === 'error'
              ? '异常'
              : '新回复'
        : undefined;
      await overlayHandle.updateState({
        animState: petState.motion.animState,
        speedFactor: petState.motion.speedFactor,
        tps: petState.motion.tps,
        scale: layout.scale,
        roam: layout.roam,
        bubble: bubble
          ? {
              id: bubble.id,
              kind: bubble.kind === 'quota-alert' ? 'info' : bubble.kind,
              title: bubble.kind === 'quota-alert'
                ? (bubble.sessionTitle || tPet(currentHostLocale, 'quotaAlert.defaultTitle', {}, 'Quota Alert'))
                : (bubble.sessionTitle ? `[${bubble.sessionTitle}]` : '会话动态'),
              subtitle: bubble.summary,
              badge,
              important: isImportant,
              index: petState.attention.activeIndex,
              total: petState.attention.totalCount,
              accentHex: theme.accentHex,
              dismissible: true
            }
          : null,
        footer: {
          primary: petState.metrics.modelName || '未知模型',
          secondary: `运行中 ${petState.metrics.workingSessionCount} · ${formatTpsValue(petState.metrics.totalTps)} tok/s`,
          tone: petState.metrics.workingSessionCount > 0 ? 'active' : 'neutral'
        },
        contextMenu: [
          { id: 'open-settings', type: 'normal', label: '打开桌宠设置' },
          { id: 'hide-desktop', type: 'normal', label: '隐藏桌面置顶宠' }
        ]
      }).catch(() => {});
    }
    return petState;
  }

  async function handleInteractionEvent(payload = {}) {
    const action = String(payload.action || '');
    const source = String(payload.source || 'desktop');
    if (action === 'position-changed' && payload.bounds) {
      desktopBounds = { ...desktopBounds, ...payload.bounds };
      persistUiPrefs();
      return { ok: true };
    }
    if (action === 'pet-click') {
      host.events?.emit?.('pet:focus-window@1', { source });
      if (source !== 'web') {
        await host.commands?.execute?.('host.focusWindow', []).catch(() => null);
      }
      return { ok: true, action: 'pet-click', focused: source !== 'web' };
    }
    if (action === 'update-web-anchor' && payload.webAnchor) {
      webAnchor = {
        xRatio: Math.min(0.95, Math.max(0.02, Number(payload.webAnchor.xRatio ?? webAnchor.xRatio))),
        yRatio: Math.min(0.95, Math.max(0.05, Number(payload.webAnchor.yRatio ?? webAnchor.yRatio)))
      };
      persistUiPrefs();
      return await syncOutputs(true);
    }
    if (action === 'bubble-prev' || action === 'bubble-next') {
      const { state: curState } = buildPetState();
      const attn = curState.attention;
      const queue = buildOrderedAttentionQueue(
        attn.pendingApprovals,
        attn.quotaAlerts,
        attn.errors,
        attn.unreadReplies
      );
      if (queue.length > 1) {
        const refId = String(payload.bubbleId || selectedDesktopBubbleId || '');
        const foundIdx = refId ? queue.findIndex((item) => item.id === refId) : -1;
        const curIdx = foundIdx >= 0 ? foundIdx : 0;
        const delta = action === 'bubble-prev' ? -1 : 1;
        const nextIdx = (curIdx + delta + queue.length) % queue.length;
        selectedDesktopBubbleId = queue[nextIdx].id;
        await syncOutputs(true);
      }
      return { ok: true };
    }
    if (action === 'ack-bubble' || action === 'bubble-dismiss' || action === 'bubble-click') {
      const bid = String(payload.bubbleId || '');
      let matchedBubble = null;
      if (bid) {
        const { state: curState } = buildPetState();
        const attn = curState.attention;
        const queue = buildOrderedAttentionQueue(
          attn.pendingApprovals,
          attn.quotaAlerts,
          attn.errors,
          attn.unreadReplies
        );
        const curIdx = queue.findIndex((item) => item.id === bid);
        matchedBubble = curIdx >= 0 ? queue[curIdx] : null;
        const remaining = queue.filter((item) => item.id !== bid);
        if (remaining.length > 0) {
          const nextIdx = curIdx >= 0 ? Math.min(curIdx, remaining.length - 1) : 0;
          selectedDesktopBubbleId = remaining[nextIdx].id;
        } else {
          selectedDesktopBubbleId = null;
        }
        ackedBubbleIds.add(bid);
        const isQuotaAlert =
          matchedBubble?.kind === 'quota-alert' ||
          rawQuotaAlerts.some((item) => String(item?.id || '') === bid);
        if (isQuotaAlert) {
          ackedQuotaAlertIds.add(bid);
          rawQuotaAlerts = rawQuotaAlerts.filter((item) => String(item?.id || '') !== bid);
          persistUiPrefs();
          if (typeof host.services?.call === 'function') {
            await host.services.call('quota', 'dismissAlert', [{ id: bid }], { optional: true }).catch(() => null);
          }
        }
        const parts = bid.split(':');
        if (parts.length >= 3) {
          const cid = parts[0];
          const stepIdx = Number(parts[1]);
          if (Number.isFinite(stepIdx)) {
            lastAckedStepBySession.set(cid, Math.max(lastAckedStepBySession.get(cid) || 0, stepIdx));
          }
          if (parts[2] === 'error' || lastErrorBySession.get(cid)?.id === bid) {
            lastErrorBySession.delete(cid);
          }
        }
      }
      if (action === 'bubble-click') {
        if (matchedBubble?.kind === 'quota-alert') {
          host.events?.emit?.('pet:open-quota@1', { alertId: bid, poolId: matchedBubble.poolId || '' });
          if (source !== 'web') {
            await host.commands?.execute?.('host.focusWindow', []).catch(() => null);
          }
        } else {
          const targetCascadeId = String(
            payload.cascadeId || matchedBubble?.cascadeId || (bid.includes(':') ? bid.split(':')[0] : '')
          ).trim();
          if (targetCascadeId) {
            host.events?.emit?.('pet:focus-session@1', { cascadeId: targetCascadeId, bubbleId: bid });
          }
          if (source !== 'web') {
            if (targetCascadeId) {
              await host.commands?.execute?.('host.openSession', [targetCascadeId]).catch(() => null);
            } else {
              await host.commands?.execute?.('host.focusWindow', []).catch(() => null);
            }
          }
        }
      }
      await syncOutputs(true);
      return { ok: true };
    }
    if (action === 'pet-double-click' || (action === 'menu-click' && payload.itemId === 'open-settings')) {
      host.events?.emit?.('pet:open-settings@1', { pluginId: host.pluginId });
      if (source !== 'web') {
        await host.commands?.execute?.('host.openPluginSettings', [{ tab: 'plugins', pluginId: host.pluginId }]).catch(() => null);
      }
      return { ok: true };
    }
    if (action === 'menu-click' && payload.itemId === 'hide-desktop') {
      const cur = normalizeSettings(host.settings?.get?.() || {});
      await host.settings?.update?.({
        desktopVisible: false,
        displayMode: flagsToDisplayMode(false, cur.webVisible)
      });
      return { ok: true };
    }
    return { ok: true };
  }

  function computeTailPollInterval() {
    const settings = normalizeSettings(host.settings?.get?.() || {});
    if (!settings.enabled || (!settings.desktopVisible && !settings.webVisible)) {
      return tailIdleIntervalMs;
    }
    const focusId = getCurrentFocusSessionId();
    for (const [cid, summary] of Object.entries(trajectorySummaries)) {
      const isRunning = /RUNNING/i.test(String(summary?.status || ''));
      if (!isRunning) continue;
      const sessionObj = {
        cascadeId: cid,
        workspaceUri: summary?.workspaces?.[0]?.workspaceFolderAbsoluteUri || summary?.workspaceUri || '',
        isSubagent: Boolean(summary?.isSubagent)
      };
      if (isSessionLifecycleExcluded(sessionObj, sessionOrgState)) continue;
      const watched = isSessionWatched(sessionObj, settings, sessionOrgState, focusId);
      if (watched || isRunning) return tailActiveIntervalMs;
    }
    return tailIdleIntervalMs;
  }

  function hasWatchedSessionNeedingTailPoll() {
    const settings = normalizeSettings(host.settings?.get?.() || {});
    if (!settings.enabled || (!settings.desktopVisible && !settings.webVisible)) return false;
    const focusId = getCurrentFocusSessionId();
    for (const [cid, summary] of Object.entries(trajectorySummaries)) {
      const sessionObj = {
        cascadeId: cid,
        workspaceUri: summary?.workspaces?.[0]?.workspaceFolderAbsoluteUri || summary?.workspaceUri || '',
        isSubagent: Boolean(summary?.isSubagent)
      };
      if (isSessionLifecycleExcluded(sessionObj, sessionOrgState)) continue;
      const watched = isSessionWatched(sessionObj, settings, sessionOrgState, focusId);
      const isRunning = /RUNNING/i.test(String(summary?.status || ''));
      if (!watched && !isRunning) continue;
      const totalSteps = Number(summary?.stepCount || 0);
      const cached = stepCacheBySession.get(cid);
      if (isRunning || !cached || cached.stepCount !== totalSteps) {
        return true;
      }
    }
    return false;
  }

  function scheduleTrajectoryPoll(delayMs = trajectoriesIntervalMs) {
    if (disposed) return;
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    pollTimer = setTimeout(async () => {
      pollTimer = null;
      await pollTrajectories();
      scheduleTrajectoryPoll(trajectoriesIntervalMs);
    }, delayMs);
    if (typeof pollTimer.unref === 'function') pollTimer.unref();
  }

  function scheduleTailPoll(delayMs, expedite = false) {
    if (disposed || pollTailStepsInFlight) return;
    if (tailTimer) {
      if (!expedite || delayMs >= tailTimerDelayMs) return;
      clearTimeout(tailTimer);
      tailTimer = null;
    }
    tailTimerDelayMs = delayMs;
    tailTimer = setTimeout(async () => {
      tailTimer = null;
      const nextDelay = await pollTailSteps();
      scheduleTailPoll(nextDelay ?? computeTailPollInterval());
    }, delayMs);
    if (typeof tailTimer.unref === 'function') tailTimer.unref();
  }

  async function pollTrajectories() {
    if (disposed || pollTrajectoriesInFlight) return;
    const settings = normalizeSettings(host.settings?.get?.() || {});
    if (!settings.enabled || (!settings.desktopVisible && !settings.webVisible)) return;
    pollTrajectoriesInFlight = true;
    void refreshModelCatalog(false);
    try {
      /** @type {any} */
      const resp = await host.rpc.call('GetAllCascadeTrajectories', {
        metadata: { ideName: 'antigravity', extensionName: 'antigravity' }
      });
      if (disposed) return;
      if (resp && typeof resp.trajectorySummaries === 'object' && Object.keys(resp.trajectorySummaries).length > 0) {
        trajectorySummaries = resp.trajectorySummaries;
        pruneSessionCaches(trajectorySummaries);
      } else {
        try {
          /** @type {any} */
          const listResp = await host.rpc.call('product.v1.ConversationService/ListConversations', {
            pageSize: 100,
            includeArchived: false
          });
          const convs = Array.isArray(listResp?.conversations) ? listResp.conversations : [];
          if (convs.length > 0) {
            trajectorySummaries = Object.fromEntries(
              convs
                .map((c) => [String(c?.conversationId || c?.cascadeId || c?.id || '').trim(), c])
                .filter(([id]) => Boolean(id))
            );
            pruneSessionCaches(trajectorySummaries);
          } else if (resp && typeof resp.trajectorySummaries === 'object') {
            trajectorySummaries = resp.trajectorySummaries;
            pruneSessionCaches(trajectorySummaries);
          }
        } catch {}
      }
      await syncOutputs(false);
      if (!disposed && hasWatchedSessionNeedingTailPoll()) {
        scheduleTailPoll(tailActiveIntervalMs, true);
      }
    } catch {}
    finally {
      pollTrajectoriesInFlight = false;
    }
  }

  async function pollTailSteps() {
    if (disposed || pollTailStepsInFlight) return computeTailPollInterval();
    const settings = normalizeSettings(host.settings?.get?.() || {});
    if (!settings.enabled || (!settings.desktopVisible && !settings.webVisible)) {
      return tailIdleIntervalMs;
    }
    pollTailStepsInFlight = true;
    let anyRefreshed = false;
    let anyWatchedRunning = false;
    try {
      const focusId = getCurrentFocusSessionId();
      for (const [cid, summary] of Object.entries(trajectorySummaries)) {
        if (disposed) break;
        const isRunning = /RUNNING/i.test(String(summary?.status || ''));
        const sessionObj = {
          cascadeId: cid,
          workspaceUri: summary?.workspaces?.[0]?.workspaceFolderAbsoluteUri || summary?.workspaceUri || '',
          isSubagent: Boolean(summary?.isSubagent)
        };
        if (isSessionLifecycleExcluded(sessionObj, sessionOrgState)) continue;
        const watched = isSessionWatched(sessionObj, settings, sessionOrgState, focusId);
        if (!watched && !isRunning) continue;
        if (isRunning) anyWatchedRunning = true;

        const totalSteps = Number(summary?.stepCount || 0);
        const cached = stepCacheBySession.get(cid);
        const needsRefresh = isRunning || !cached || cached.stepCount !== totalSteps;
        if (!needsRefresh) continue;

        try {
          const startOffset = Math.max(0, totalSteps - 2);
          /** @type {any} */
          const res = await host.rpc.call('GetCascadeTrajectorySteps', {
            cascadeId: cid,
            stepOffset: startOffset
          });
          if (disposed) break;
          const steps = Array.isArray(res?.steps) ? res.steps : [];
          const tailText = steps.map((s) => `${s?.plannerResponse?.thinking || ''}\n${s?.plannerResponse?.response || ''}`).join('\n');
          const liveTps = tpsEstimator.sample(cid, isRunning, tailText);
          const trimStart = Math.max(0, steps.length - MAX_TAIL_STEPS);
          const tailSteps = trimStart > 0 ? steps.slice(trimStart) : steps;
          const tailOffset = startOffset + trimStart;
          setStepCacheEntry(cid, { stepCount: totalSteps, tailOffset, steps: tailSteps, liveTps });
          anyRefreshed = true;
        } catch {}
      }
      if (!disposed && anyRefreshed) {
        await syncOutputs(false);
      }
    } finally {
      pollTailStepsInFlight = false;
    }
    return anyWatchedRunning ? tailActiveIntervalMs : tailIdleIntervalMs;
  }

  try {
    if (typeof host.overlay?.isSupported === 'function') {
      overlaySupported = await host.overlay.isSupported();
    }
  } catch {}

  const serviceMethods = {
    getSnapshot() {
      const { state: petState, theme } = buildPetState();
      return {
        ok: true,
        available: true,
        overlaySupported,
        state: petState,
        scene: theme.scene,
        themes: listAllThemes().map((t) => ({
          id: t.id,
          name: t.name,
          description: t.description,
          accentHex: t.accentHex,
          builtin: Boolean(t.builtin)
        }))
      };
    },
    getThemeRig(themeId) {
      return resolveTheme(themeId);
    },
    listThemes() {
      return listAllThemes();
    },
    setActiveWebSession(cascadeId) {
      activeSessionState = {
        ...activeSessionState,
        webSessionId: cascadeId ? String(cascadeId) : null,
        activeSurface: cascadeId ? 'pc-web' : 'desktop',
        updatedAt: Date.now()
      };
      host.state?.set?.('state:session.active@1', activeSessionState);
      void syncOutputs(false);
      return activeSessionState;
    },
    async handleInteraction(payload) {
      return await handleInteractionEvent(payload || {});
    },
    async importThemePack(payload = {}) {
      const imported = importThemePack({
        customThemesDir,
        archiveBase64: payload.archiveBase64,
        jsonText: payload.jsonText,
        svgText: payload.svgText,
        fileName: payload.fileName
      });
      await host.settings?.update?.({ themeId: imported.id });
      await syncOutputs(true);
      return { ok: true, theme: imported };
    },
    async deleteCustomTheme(themeId) {
      const res = deleteCustomTheme(customThemesDir, themeId);
      if (res.ok && host.settings?.get?.()?.themeId === res.id) {
        await host.settings.update({ themeId: 'daddy-orb' });
      }
      await syncOutputs(true);
      return res;
    }
  };

  disposers.push(
    host.services.provide('pet', serviceMethods, { realm: 'node', version: '1.0.0' }),
    await host.bridge.registerRoute('/state', async () => serviceMethods.getSnapshot()),
    await host.bridge.registerRoute('/interact', async (/** @type {any} */ body) => serviceMethods.handleInteraction(body || {})),
    await host.bridge.registerRoute('/import-theme', async (/** @type {any} */ body) => serviceMethods.importThemePack(body || {})),
    await host.bridge.registerRoute('/active-session', async (/** @type {any} */ body) => {
      activeSessionState = {
        ...activeSessionState,
        desktopSessionId: body?.cascadeId ? String(body.cascadeId) : null,
        desktopBusy: Boolean(body?.busy),
        activeSurface: 'desktop',
        updatedAt: Date.now()
      };
      if (body?.viewport && typeof body.viewport === 'object') {
        desktopViewport = {
          compact: Boolean(body.viewport.compact),
          short: Boolean(body.viewport.short),
          width: Number(body.viewport.width) || desktopViewport.width,
          height: Number(body.viewport.height) || desktopViewport.height,
          safeBottomPx: Number(body.viewport.safeBottomPx) || 0
        };
      }
      host.state?.set?.('state:session.active@1', activeSessionState);
      void syncOutputs(false);
      return { ok: true };
    }),
    host.state.subscribe('state:context.live@1', (/** @type {any} */ val) => {
      liveContextState = val || null;
      void syncOutputs(false);
    }),
    host.state.subscribe('state:context.snapshot@1', (val) => {
      contextSnapshotState = val || null;
      void syncOutputs(false);
    }),
    host.state.subscribe('state:session.org@1', (val) => {
      sessionOrgState = val || null;
      void syncOutputs(true);
    }),
    host.state.subscribe('state:session.readState@1', (val) => {
      readStateSnapshot = val && typeof val === 'object' ? val : {};
      void syncOutputs(false);
    }),
    host.state.subscribe('state:host.locale@1', (val) => {
      currentHostLocale = normalizePetLocale(val);
      void syncOutputs(true);
    }),
    host.state.subscribe('state:quota.alerts@1', (val) => {
      syncQuotaAlertsFromState(val);
      void syncOutputs(true);
    }),
    typeof host.events?.on === 'function'
      ? host.events.on('quota:alert@1', (/** @type {any} */ payload) => {
          if (!payload || typeof payload !== 'object' || !payload.id) return;
          if (payload.channels?.pet === false) return;
          const idx = rawQuotaAlerts.findIndex((a) => a.id === payload.id);
          if (idx >= 0) {
            rawQuotaAlerts[idx] = payload;
          } else {
            rawQuotaAlerts = [...rawQuotaAlerts, payload];
          }
          void syncOutputs(true);
        })
      : () => {},
    host.settings.onChange(async (nextValues, changedKeys) => {
      if (!syncingDisplayMode && Array.isArray(changedKeys) && nextValues && typeof nextValues === 'object') {
        if (changedKeys.includes('displayMode')) {
          const targetFlags = displayModeToFlags(nextValues.displayMode);
          if (
            nextValues.desktopVisible !== targetFlags.desktopVisible ||
            nextValues.webVisible !== targetFlags.webVisible
          ) {
            syncingDisplayMode = true;
            try {
              await host.settings.update(targetFlags);
            } finally {
              syncingDisplayMode = false;
            }
          }
        } else if (changedKeys.includes('desktopVisible') || changedKeys.includes('webVisible')) {
          const targetMode = flagsToDisplayMode(
            nextValues.desktopVisible !== false,
            nextValues.webVisible !== false
          );
          if (nextValues.displayMode !== targetMode) {
            syncingDisplayMode = true;
            try {
              await host.settings.update({ displayMode: targetMode });
            } finally {
              syncingDisplayMode = false;
            }
          }
        }
      }
      if (Array.isArray(changedKeys) && changedKeys.includes('themeId')) {
        const theme = resolveTheme(nextValues.themeId);
        if (overlayHandle) {
          await overlayHandle.setScene(theme.scene).catch(() => {});
        }
        host.events?.emit?.('pet:theme-changed@1', { themeId: theme.id });
      }
      await syncOutputs(true);
    }),
    await host.commands.register('pet.toggleDesktop', async () => {
      const cur = normalizeSettings(host.settings?.get?.() || {});
      const nextDesktop = !cur.desktopVisible;
      return await host.settings.update({
        desktopVisible: nextDesktop,
        displayMode: flagsToDisplayMode(nextDesktop, cur.webVisible)
      });
    }),
    await host.commands.register('pet.toggleWeb', async () => {
      const cur = normalizeSettings(host.settings?.get?.() || {});
      const nextWeb = !cur.webVisible;
      return await host.settings.update({
        webVisible: nextWeb,
        displayMode: flagsToDisplayMode(cur.desktopVisible, nextWeb)
      });
    }),
    await host.commands.register('pet.listThemes', async () => listAllThemes().map((t) => ({
      value: t.id,
      label: t.name
    }))),
    await host.commands.register('pet.listProjectOptions', async () => {
      const projects = Array.isArray(sessionOrgState?.projects) ? sessionOrgState.projects : [];
      return projects.map((p) => ({ id: p.id, label: p.name || p.id }));
    }),
    await host.commands.register('pet.listGroupOptions', async () => {
      const groups = Array.isArray(sessionOrgState?.groups) ? sessionOrgState.groups : [];
      return groups.map((g) => ({ id: g.id, label: g.name || g.id }));
    })
  );

  try {
    trayHandle = await host.tray?.registerMenuItem?.({
      id: 'pet-toggle',
      label: '桌面伴侣宠物',
      type: 'checkbox',
      checked: normalizeSettings(host.settings?.get?.() || {}).desktopVisible,
      position: 'plugins',
      onClick: async (tCtx) => {
        const cur = normalizeSettings(host.settings?.get?.() || {});
        const next = !cur.desktopVisible;
        await host.settings.update({
          desktopVisible: next,
          displayMode: flagsToDisplayMode(next, cur.webVisible)
        });
        await tCtx.update({ checked: next });
      }
    });
    if (trayHandle) disposers.push(() => trayHandle.dispose());
  } catch {}

  try {
    const rawInit = host.settings?.get?.() || {};
    const derivedInitMode = flagsToDisplayMode(rawInit.desktopVisible !== false, rawInit.webVisible !== false);
    if (rawInit.displayMode !== derivedInitMode) {
      if (rawInit.displayMode === 'both') {
        syncingDisplayMode = true;
        try { await host.settings?.update?.({ displayMode: derivedInitMode }); } finally { syncingDisplayMode = false; }
      } else if (VALID_DISPLAY_MODES.includes(/** @type {string} */ (rawInit.displayMode))) {
        syncingDisplayMode = true;
        try { await host.settings?.update?.(displayModeToFlags(rawInit.displayMode)); } finally { syncingDisplayMode = false; }
      }
    }
  } catch {}

  activeDebugHooks = {
    pollTrajectories,
    pollTailSteps,
    stepCacheBySession,
    lastAckedStepBySession,
    lastErrorBySession,
    ackedBubbleIds,
    getTailTimerDelayMs: () => tailTimerDelayMs,
    getSyncOutputsCount: () => syncOutputsCount,
    isPollTrajectoriesInFlight: () => pollTrajectoriesInFlight,
    isPollTailStepsInFlight: () => pollTailStepsInFlight
  };

  void refreshModelCatalog(false);
  scheduleTrajectoryPoll(trajectoriesIntervalMs);
  scheduleTailPoll(tailActiveIntervalMs);
  disposers.push(
    () => {
      disposed = true;
      if (pollTimer) clearTimeout(pollTimer);
      pollTimer = null;
    },
    () => {
      disposed = true;
      if (tailTimer) clearTimeout(tailTimer);
      tailTimer = null;
    }
  );

  await syncOutputs(true);
}

async function deactivate() {
  activeDebugHooks = null;
  for (const fn of disposers.splice(0).reverse()) {
    try {
      if (typeof fn === 'function') await fn();
    } catch {}
  }
  const host = activeHost;
  activeHost = null;
  try {
    await host?.overlay?.disposeAll?.();
    host?.state?.set?.('state:pet.state@1', null);
    host?.state?.set?.('state:session.active@1', null);
  } catch {}
}

module.exports = {
  activate,
  deactivate,
  normalizeSettings,
  displayModeToFlags,
  flagsToDisplayMode,
  _getTestHooks: () => activeDebugHooks
};
