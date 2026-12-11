// @ts-check
'use strict';

const {
  LEDGER_VERSION,
  USD_TO_CNY_RATE,
  ULTRA_SUB_TIER_PRESETS,
  SUBSCRIPTION_ACQUISITION_PRESETS,
  SUBSCRIPTION_REGIONS_PRESET,
  CURRENCY_SYMBOLS,
  findRegionPreset,
  resolveSubscriptionCost,
  normalizeSourceFilter,
  filterCallsBySource,
  normalizeUltraSubTier,
  normalizePeriodKey,
  normalizeHistoryDimension,
  detectSubscriptionFromUserStatus,
  resolveCycleWindow,
  summarizeApiCost,
  summarizeByPeriod,
  summarizeHistory,
  buildHeatmap52Weeks,
  LedgerManager
} = require('./pricing-ledger');
const { renderHeatmapSvg } = require('./heatmap-svg');
const {
  normalizeColorScheme,
  parseHeatmapCustomLevels,
  formatHeatmapCustomLevels,
  parseHeatmapCustomRange,
  formatHeatmapCustomRange
} = require('./color-schemes');
const {
  SshUsageStore,
  extractSshHostFromWindowLabel
} = require('./ssh-usage-store');
const {
  normalizeBudgetSettings,
  evaluateBudgetStatus,
  reconcileBudgetAlerts,
  computeDepletionForecast
} = require('./budget-forecast');
const { buildUsageCsv } = require('./csv-export');
const {
  resolveEarliestCallDate,
  runHistoryBackfill,
  repairLedgerFromTranscripts
} = require('./history-backfill');

let disposers = [];
let activeLedger = null;

function formatLocalDateKey(nowMs = Date.now()) {
  const d = new Date(nowMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function buildPlanCacheHash(plan = {}) {
  return [
    plan.mode || '',
    plan.tier || '',
    plan.ultraSubTier || '',
    plan.detectedTier || '',
    plan.detectedSubTier || '',
    plan.detectedLabel || '',
    plan.subscriptionRegion || '',
    plan.subscriptionCurrency || '',
    plan.priceMode || '',
    plan.billingCycle || '',
    plan.currency || '',
    Number(plan.actualPricePaid || 0)
  ].join('|');
}

function buildCycleWindowCacheKey(cw) {
  if (!cw || typeof cw !== 'object') return 'none';
  return `${cw.windowKey || ''}|${cw.startAtMs || 0}|${cw.endAtMs || 0}|${cw.isFallback ? 1 : 0}|${cw.source || ''}`;
}

function buildBackfillCacheKey(bf = {}) {
  return `${bf.running ? 1 : 0}|${bf.totalConversations || 0}|${bf.scannedConversations || 0}|${bf.importedCalls || 0}|${bf.earliestDate || ''}`;
}

function buildBudgetCacheKey(settings = {}) {
  const b = normalizeBudgetSettings(settings);
  return [
    b.budgetEnabled ? 1 : 0,
    b.budgetPeriod,
    b.budgetMetric,
    b.budgetLimit,
    b.thresholds.join(','),
    b.forecastLookbackDays
  ].join('|');
}

function normalizePlanConfig(raw = {}) {
  const manualSubTier = normalizeUltraSubTier(raw.ultraSubTier);
  const isManualPro = raw.ultraSubTier === 'pro' || (raw.mode === 'manual' && raw.tier === 'pro');
  const mode = raw.mode === 'manual'
    ? 'manual'
    : (raw.mode === 'auto' ? 'auto' : ((manualSubTier || isManualPro) ? 'manual' : 'auto'));

  const detectedSubTier = normalizeUltraSubTier(raw.detectedSubTier);
  const detectedTier = raw.detectedTier || null;
  const detectedLabel = raw.detectedLabel || null;

  let tier;
  let ultraSubTier;
  if (mode === 'auto') {
    tier = 'auto';
    ultraSubTier = detectedSubTier;
  } else if (isManualPro && !manualSubTier) {
    tier = 'pro';
    ultraSubTier = null;
  } else {
    tier = manualSubTier ? 'ultra' : (raw.tier || 'auto');
    ultraSubTier = manualSubTier;
  }

  const rawPaid = (raw.actualPricePaid !== undefined && raw.actualPricePaid !== null)
    ? raw.actualPricePaid
    : ((raw.actualPaidUsd !== undefined && raw.actualPaidUsd !== null) ? raw.actualPaidUsd : 0);
  const parsedPaid = Number.isFinite(Number(rawPaid)) ? Math.max(0, Number(rawPaid)) : 0;

  const regionPreset = findRegionPreset(raw.subscriptionRegion || raw.region || 'US') || findRegionPreset('US');
  const subscriptionRegion = regionPreset.id;
  const rawSubCur = String(raw.subscriptionCurrency || 'AUTO').trim().toUpperCase();
  const subscriptionCurrency = (rawSubCur === 'AUTO' || CURRENCY_SYMBOLS[rawSubCur]) ? rawSubCur : 'AUTO';
  const priceMode = (raw.priceMode === 'custom' || raw.subscriptionPriceMode === 'custom') ? 'custom' : 'preset';
  const billingCycle = ['monthly', 'yearly', 'free'].includes(raw.billingCycle) ? raw.billingCycle : 'monthly';

  const basePlan = {
    mode,
    tier,
    ultraSubTier,
    detectedTier,
    detectedSubTier,
    detectedLabel,
    country: raw.country || '',
    subscriptionRegion,
    subscriptionCurrency,
    priceMode,
    billingCycle,
    currency: raw.currency === 'CNY' ? 'CNY' : 'USD',
    actualPricePaid: parsedPaid,
    actualPaidUsd: parsedPaid,
    preset: ultraSubTier ? ULTRA_SUB_TIER_PRESETS[ultraSubTier] : null
  };
  const costInfo = resolveSubscriptionCost(basePlan);
  return {
    ...basePlan,
    costInfo
  };
}

function getCurrencyMeta(currency) {
  const isCny = currency === 'CNY';
  return {
    currency: isCny ? 'CNY' : 'USD',
    exchangeRate: isCny ? USD_TO_CNY_RATE : 1,
    currencySymbol: isCny ? '¥' : '$'
  };
}

async function activate(host) {
  let deactivated = false;
  const ledger = new LedgerManager(host.storage, 'token-pricing-ledger.json');
  activeLedger = ledger;
  ledger.load();
  const sshStore = new SshUsageStore(host.storage, 'ssh-daily-usage.json');
  sshStore.load();
  let currentWindowSshHost = null;

  let summaryRevisionCounter = 0;
  let summaryCache = { key: '', revision: 0, value: null };
  let heatmapRevisionCounter = 0;
  let heatmapSvgCache = { key: '', revision: 0, value: null };

  function runRepairIfNeeded(opts = {}) {
    const hasExplicitDirs = Boolean(opts.ideBrainDirs || opts.cliBrainDirs);
    const skipDiskScan = opts.skipDiskScan !== undefined
      ? Boolean(opts.skipDiskScan)
      : (!hasExplicitDirs && (process.env.AGY_DADDY_TEST_MODE === '1' || Boolean(process.env.NODE_TEST_CONTEXT)));
    return repairLedgerFromTranscripts({
      ledger,
      storage: host.storage,
      ideBrainDirs: opts.ideBrainDirs || null,
      cliBrainDirs: opts.cliBrainDirs || null,
      skipDiskScan
    });
  }

  if (!ledger.corrupted && ledger.state.version !== LEDGER_VERSION && ledger.getAllCalls().length > 0) {
    try {
      runRepairIfNeeded();
    } catch {}
  }

  function loadSettings(src = null) {
    const saved = (src && typeof src === 'object' ? src : (typeof host.settings?.get === 'function' ? host.settings.get() : null)) || {};
    const budgetCfg = normalizeBudgetSettings(saved);
    return {
      activePeriod: normalizePeriodKey(saved.activePeriod),
      includeIdeUsage: saved.includeIdeUsage !== false,
      includeCliUsage: saved.includeCliUsage !== false,
      includeSshUsage: saved.includeSshUsage !== false,
      ultraSubTier: saved.ultraSubTier || 'auto',
      subscriptionRegion: saved.subscriptionRegion || 'US',
      subscriptionCurrency: saved.subscriptionCurrency || 'AUTO',
      subscriptionPriceMode: saved.subscriptionPriceMode === 'custom' ? 'custom' : 'preset',
      actualPricePaid: Number.isFinite(Number(saved.actualPricePaid)) ? Math.max(0, Number(saved.actualPricePaid)) : 0,
      billingCycle: ['monthly', 'yearly', 'free'].includes(saved.billingCycle) ? saved.billingCycle : 'monthly',
      currency: saved.currency === 'CNY' ? 'CNY' : 'USD',
      colorScheme: normalizeColorScheme(saved.colorScheme),
      heatmapCustomLevels: formatHeatmapCustomLevels(parseHeatmapCustomLevels(saved.heatmapCustomLevels)),
      heatmapCustomRange: formatHeatmapCustomRange(parseHeatmapCustomRange(saved.heatmapCustomRange)),
      ...budgetCfg
    };
  }

  let currentSettings = loadSettings();
  let budgetAlertState = host.storage.readJson('budget-alert-state.json', null).data;
  if (!budgetAlertState || typeof budgetAlertState !== 'object') {
    budgetAlertState = null;
  }
  let latestBudgetAlert = null;
  const savedPlan = host.storage.readJson('custom-plan.json', {}).data || {};
  let detectedSub = {
    detectedTier: savedPlan.detectedTier || null,
    detectedSubTier: normalizeUltraSubTier(savedPlan.detectedSubTier),
    detectedLabel: savedPlan.detectedLabel || null,
    checkedAt: 0
  };

  function buildPlanFromSettings(base = savedPlan) {
    const sel = currentSettings.ultraSubTier || 'auto';
    const common = {
      ...base,
      detectedTier: detectedSub.detectedTier,
      detectedSubTier: detectedSub.detectedSubTier,
      detectedLabel: detectedSub.detectedLabel,
      subscriptionRegion: currentSettings.subscriptionRegion,
      subscriptionCurrency: currentSettings.subscriptionCurrency,
      priceMode: currentSettings.subscriptionPriceMode,
      actualPricePaid: currentSettings.actualPricePaid,
      billingCycle: currentSettings.billingCycle,
      currency: currentSettings.currency || base.currency || 'USD'
    };
    if (sel === 'pro') {
      return normalizePlanConfig({ ...common, mode: 'manual', tier: 'pro', ultraSubTier: 'pro' });
    }
    if (sel === '5x' || sel === '20x') {
      return normalizePlanConfig({ ...common, mode: 'manual', tier: 'ultra', ultraSubTier: sel });
    }
    return normalizePlanConfig({ ...common, mode: 'auto', tier: 'auto', ultraSubTier: null });
  }

  let planData = buildPlanFromSettings(savedPlan);
  let backfillStatus = {
    running: false,
    totalConversations: 0,
    scannedConversations: 0,
    skippedConversations: 0,
    scannedTranscripts: 0,
    importedCalls: 0,
    earliestDate: resolveEarliestCallDate(ledger.getAllCalls()),
    updatedAt: null
  };

  function getScopedCalls(sourceFilter = 'all') {
    const sf = normalizeSourceFilter(sourceFilter);
    const localCalls = ledger.getAllCalls();
    const sshCalls = sshStore.toVirtualCalls();
    const combined = sshCalls.length > 0 ? [...localCalls, ...sshCalls] : localCalls;
    return filterCallsBySource(combined, {
      ...currentSettings,
      sourceFilter: sf
    });
  }

  function decorateSummary(baseSummary) {
    const cm = getCurrencyMeta(planData.currency);
    return {
      ...baseSummary,
      currency: cm.currency,
      exchangeRate: cm.exchangeRate,
      currencySymbol: cm.currencySymbol,
      totalDisplayCost: Number(((Number(baseSummary.totalUsd) || 0) * cm.exchangeRate).toFixed(4))
    };
  }

  let liveQuotaSnapshot = null;
  let cachedCycleWindow = null;
  const savedCycle = host.storage.readJson('cycle-window.json', null).data;
  if (savedCycle && typeof savedCycle === 'object' && !savedCycle.isFallback && Number.isFinite(Number(savedCycle.endAtMs))) {
    cachedCycleWindow = resolveCycleWindow({
      endAtMs: savedCycle.endAtMs,
      durationMs: savedCycle.durationMs,
      windowKey: savedCycle.windowKey,
      source: 'cached_window'
    }, Date.now());
  }

  let latestUserStatusRes = null;
  let lastQuotaRpcCheckedAt = 0;
  let inflightCycleResolve = null;

  function applyQuotaSnapshot(snapshot, source = 'quota_state', nowMs = Date.now()) {
    if (!snapshot || typeof snapshot !== 'object') return null;
    const resolved = resolveCycleWindow({ ...snapshot, source }, nowMs);
    if (resolved.isFallback) return null;
    liveQuotaSnapshot = snapshot;
    cachedCycleWindow = resolved;
    host.storage.writeJson('cycle-window.json', resolved);
    return resolved;
  }

  function getEffectiveCycleWindow(nowMs = Date.now()) {
    if (liveQuotaSnapshot) {
      const cw = resolveCycleWindow({ ...liveQuotaSnapshot, source: 'quota_state' }, nowMs);
      if (!cw.isFallback) return cw;
    }
    if (cachedCycleWindow && !cachedCycleWindow.isFallback) {
      if (nowMs >= cachedCycleWindow.startAtMs && nowMs < cachedCycleWindow.endAtMs) {
        return cachedCycleWindow;
      }
      return resolveCycleWindow({
        endAtMs: cachedCycleWindow.endAtMs,
        durationMs: cachedCycleWindow.durationMs,
        windowKey: cachedCycleWindow.windowKey,
        source: cachedCycleWindow.source || 'cached_window'
      }, nowMs);
    }
    return resolveCycleWindow(null, nowMs);
  }

  async function ensureCycleWindow(nowMs = Date.now(), opts = {}) {
    if (
      !opts.force &&
      cachedCycleWindow &&
      !cachedCycleWindow.isFallback &&
      cachedCycleWindow.source !== 'cached_window' &&
      nowMs >= cachedCycleWindow.startAtMs &&
      nowMs < cachedCycleWindow.endAtMs
    ) {
      return cachedCycleWindow;
    }
    if (inflightCycleResolve) return inflightCycleResolve;
    inflightCycleResolve = (async () => {
      try {
        // L1: host.state.get('state:quota.snapshot@1')
        if (typeof host.state?.get === 'function') {
          try {
            const rawState = await Promise.resolve(host.state.get('state:quota.snapshot@1'));
            const snapVal = (rawState && typeof rawState === 'object' && 'value' in rawState) ? rawState.value : rawState;
            if (snapVal && typeof snapVal === 'object') {
              const isStaleExpired = Boolean(
                cachedCycleWindow &&
                nowMs >= cachedCycleWindow.endAtMs &&
                Number(snapVal.updatedAt || 0) <= Number(liveQuotaSnapshot?.updatedAt || 0)
              );
              if (!isStaleExpired) {
                const cw = applyQuotaSnapshot(snapVal, 'quota_state', nowMs);
                if (cw && !cw.isFallback) return cw;
              }
            }
          } catch {}
        }

        // L2: services.call('quota', 'getSnapshot')
        if (typeof host.services?.call === 'function') {
          try {
            const res = await host.services.call('quota', 'getSnapshot', [], { optional: true, timeoutMs: 2000 });
            if (res?.ok && res.value) {
              const cw = applyQuotaSnapshot(res.value, 'quota_service', nowMs);
              if (cw && !cw.isFallback) return cw;
            }
          } catch {}
        }

        // L3a: rpc_direct (60s throttle)
        if (typeof host.rpc?.call === 'function' && (opts.force || !lastQuotaRpcCheckedAt || nowMs - lastQuotaRpcCheckedAt >= 60000)) {
          lastQuotaRpcCheckedAt = nowMs;
          let quotaSummaryRes = null;
          try {
            quotaSummaryRes = await host.rpc.call('RetrieveUserQuotaSummary', {});
          } catch {}
          let userStatusRes = latestUserStatusRes;
          let rpcCw = quotaSummaryRes
            ? resolveCycleWindow({ quotaSummaryRes, source: 'rpc_direct' }, nowMs)
            : null;
          if (!rpcCw || rpcCw.isFallback) {
            if (!userStatusRes) {
              try {
                userStatusRes = await host.rpc.call('GetUserStatus', {
                  metadata: { ideName: 'antigravity', extensionName: 'antigravity' }
                });
                if (userStatusRes && typeof userStatusRes === 'object') {
                  latestUserStatusRes = userStatusRes;
                }
              } catch {}
            }
            if (userStatusRes) {
              rpcCw = resolveCycleWindow({ quotaSummaryRes, userStatusRes, source: 'rpc_direct' }, nowMs);
            }
          }
          if (rpcCw && !rpcCw.isFallback) {
            cachedCycleWindow = rpcCw;
            host.storage.writeJson('cycle-window.json', rpcCw);
            return rpcCw;
          }
        }
      } finally {
        inflightCycleResolve = null;
      }
      return getEffectiveCycleWindow(nowMs);
    })();
    return inflightCycleResolve;
  }

  function evaluateAndSyncBudget(calls, nowMs) {
    const cm = getCurrencyMeta(planData.currency);
    const evaluation = evaluateBudgetStatus(calls, currentSettings, {
      nowMs,
      currency: cm.currency,
      exchangeRate: cm.exchangeRate
    });
    const rec = reconcileBudgetAlerts(evaluation, budgetAlertState, nowMs);
    if (!evaluation.active || evaluation.highestCrossedThreshold === null) {
      latestBudgetAlert = null;
    } else if (
      rec.reset ||
      (latestBudgetAlert && (
        latestBudgetAlert.periodKey !== evaluation.periodKey ||
        latestBudgetAlert.metric !== evaluation.metric ||
        Number(latestBudgetAlert.threshold) > evaluation.highestCrossedThreshold ||
        evaluation.percent < Number(latestBudgetAlert.threshold) ||
        Number(latestBudgetAlert.limit) !== Number(evaluation.limit)
      ))
    ) {
      latestBudgetAlert = null;
    }
    if (rec.stateChanged) {
      budgetAlertState = rec.nextState;
      try {
        host.storage.writeJson('budget-alert-state.json', budgetAlertState);
      } catch {}
    }
    if (rec.alertEvent) {
      latestBudgetAlert = rec.alertEvent;
      if (typeof host.events?.emit === 'function') {
        try {
          Promise.resolve(host.events.emit('usage:budget-alert@1', rec.alertEvent)).catch(() => {});
        } catch {}
      }
    }
    const forecast = computeDepletionForecast(calls, evaluation, currentSettings, {
      nowMs,
      currency: cm.currency,
      exchangeRate: cm.exchangeRate
    });
    return {
      ...evaluation,
      notifiedThresholds: Array.isArray(budgetAlertState?.notifiedThresholds) && budgetAlertState?.periodKey === evaluation.periodKey && budgetAlertState?.metric === evaluation.metric
        ? [...budgetAlertState.notifiedThresholds]
        : [],
      newlyTriggered: rec.newlyTriggered,
      activeAlert: latestBudgetAlert ? { ...latestBudgetAlert } : null,
      forecast
    };
  }

  function computeCachedSummary(nowMs, cycleWindow, opts = {}) {
    const localDateStr = formatLocalDateKey(nowMs);
    const sourceFilter = normalizeSourceFilter(opts.sourceFilter);
    const cacheKey = [
      ledger.revision,
      ledger.corrupted ? 1 : 0,
      sshStore.revision,
      currentWindowSshHost || '',
      currentSettings.activePeriod,
      currentSettings.includeIdeUsage ? 1 : 0,
      currentSettings.includeCliUsage ? 1 : 0,
      currentSettings.includeSshUsage ? 1 : 0,
      sourceFilter,
      buildPlanCacheHash(planData),
      buildCycleWindowCacheKey(cycleWindow),
      buildBackfillCacheKey(backfillStatus),
      buildBudgetCacheKey(currentSettings),
      localDateStr
    ].join('#');

    if (summaryCache.value && summaryCache.key === cacheKey) {
      if (opts.knownRevision !== undefined && opts.knownRevision !== null && Number(opts.knownRevision) === summaryCache.revision) {
        return { ok: true, unchanged: true, revision: summaryCache.revision };
      }
      return summaryCache.value;
    }

    const calls = getScopedCalls(sourceFilter);
    const base = decorateSummary(summarizeApiCost(calls));
    const periods = summarizeByPeriod(calls, nowMs, planData, { cycleWindow });
    const history = summarizeHistory(calls, nowMs, { cycleWindow: periods.cycleWindow });
    const budget = evaluateAndSyncBudget(calls, nowMs);
    const earliestDate = resolveEarliestCallDate(calls) || backfillStatus.earliestDate;
    const sshStatus = {
      ...sshStore.getStatus(),
      currentWindowSshHost
    };
    summaryRevisionCounter += 1;
    const summaryObj = {
      ...base,
      revision: summaryRevisionCounter,
      periods,
      history,
      budget,
      cycleWindow: periods.cycleWindow,
      corrupted: ledger.corrupted,
      ultraSubTier: planData.ultraSubTier,
      activePeriod: currentSettings.activePeriod,
      sourceFilter,
      scope: {
        includeIdeUsage: currentSettings.includeIdeUsage,
        includeCliUsage: currentSettings.includeCliUsage,
        includeSshUsage: currentSettings.includeSshUsage
      },
      sshStatus,
      plan: { ...planData },
      regions: SUBSCRIPTION_REGIONS_PRESET,
      backfillStatus: { ...backfillStatus, earliestDate },
      presets: SUBSCRIPTION_ACQUISITION_PRESETS,
      updatedAt: nowMs
    };
    summaryCache = { key: cacheKey, revision: summaryRevisionCounter, value: summaryObj };
    return summaryObj;
  }

  function publishSummary() {
    const nowMs = Date.now();
    const cycleWindow = getEffectiveCycleWindow(nowMs);
    const out = computeCachedSummary(nowMs, cycleWindow);
    host.state.set('state:usage.summary@1', out);
    return out;
  }

  let inflightDetect = null;
  async function refreshDetectedSubscription(force = false) {
    if (!force && detectedSub.checkedAt && Date.now() - detectedSub.checkedAt < 60000) {
      return detectedSub;
    }
    if (inflightDetect) return inflightDetect;
    inflightDetect = (async () => {
      try {
        if (typeof host.rpc?.call !== 'function') return detectedSub;
        const res = await host.rpc.call('GetUserStatus', {
          metadata: { ideName: 'antigravity', extensionName: 'antigravity' }
        });
        if (res && typeof res === 'object') {
          latestUserStatusRes = res;
        }
        const detected = detectSubscriptionFromUserStatus(res);
        const changed = (
          detected.detectedTier !== detectedSub.detectedTier ||
          detected.detectedSubTier !== detectedSub.detectedSubTier ||
          detected.detectedLabel !== detectedSub.detectedLabel
        );
        detectedSub = {
          detectedTier: detected.detectedTier,
          detectedSubTier: detected.detectedSubTier,
          detectedLabel: detected.detectedLabel,
          checkedAt: Date.now()
        };
        if (changed && !deactivated) {
          planData = buildPlanFromSettings(planData);
          host.storage.writeJson('custom-plan.json', planData);
          publishSummary();
        }
      } catch {
        detectedSub = { ...detectedSub, checkedAt: Date.now() };
      } finally {
        inflightDetect = null;
      }
      return detectedSub;
    })();
    return inflightDetect;
  }

  let inflightBackfill = null;
  async function triggerBackfill(opts = {}) {
    if (deactivated) return { ok: false, aborted: true };
    const explicitDir = opts.conversationsDir || process.env.AGY_DADDY_CONVERSATIONS_DIR || '';
    const conversationsDirs = Array.isArray(opts.conversationsDirs)
      ? opts.conversationsDirs
      : (explicitDir ? [explicitDir] : null);
    const hasExplicitDirs = Boolean(
      conversationsDirs ||
      opts.cliConversationsDirs ||
      opts.ideBrainDirs ||
      opts.cliBrainDirs
    );
    if (inflightBackfill) {
      if (!hasExplicitDirs) return inflightBackfill;
      try { await inflightBackfill; } catch {}
      if (deactivated) return { ok: false, aborted: true };
    }
    const skipDiskScan = opts.skipDiskScan !== undefined
      ? Boolean(opts.skipDiskScan)
      : (!hasExplicitDirs && (process.env.AGY_DADDY_TEST_MODE === '1' || Boolean(process.env.NODE_TEST_CONTEXT)));

    backfillStatus = { ...backfillStatus, running: true };
    inflightBackfill = (async () => {
      try {
        const res = await runHistoryBackfill({
          rpc: host.rpc,
          ledger,
          storage: host.storage,
          conversationsDirs,
          cliConversationsDirs: opts.cliConversationsDirs || null,
          ideBrainDirs: opts.ideBrainDirs || null,
          cliBrainDirs: opts.cliBrainDirs || null,
          skipDiskScan,
          concurrency: opts.concurrency || 4,
          shouldAbort: () => deactivated
        });
        backfillStatus = {
          running: false,
          totalConversations: res.totalConversations || 0,
          scannedConversations: res.scannedConversations || 0,
          skippedConversations: res.skippedConversations || 0,
          scannedTranscripts: res.scannedTranscripts || 0,
          importedCalls: res.importedCalls || 0,
          earliestDate: res.earliestDate || resolveEarliestCallDate(ledger.getAllCalls()),
          updatedAt: res.updatedAt || Date.now()
        };
        if (!deactivated && res.importedCalls > 0) {
          publishSummary();
        }
        return res;
      } catch (err) {
        backfillStatus = { ...backfillStatus, running: false, updatedAt: Date.now() };
        return { ok: false, error: err?.message || String(err) };
      } finally {
        inflightBackfill = null;
      }
    })();
    return inflightBackfill;
  }

  // L1: 订阅 Quota 插件实时快照 state:quota.snapshot@1
  const stopQuotaSub = typeof host.state?.subscribe === 'function'
    ? await Promise.resolve(host.state.subscribe('state:quota.snapshot@1', (val) => {
        if (deactivated) return;
        const prevKey = cachedCycleWindow
          ? `${cachedCycleWindow.windowKey}:${cachedCycleWindow.startAtMs}:${cachedCycleWindow.endAtMs}:${cachedCycleWindow.isFallback}`
          : '';
        const next = applyQuotaSnapshot(val, 'quota_state', Date.now());
        if (next) {
          const nextKey = `${next.windowKey}:${next.startAtMs}:${next.endAtMs}:${next.isFallback}`;
          if (nextKey !== prevKey) {
            publishSummary();
          }
        }
      }))
    : () => {};

  const stopSshEventSub = await host.events.on('telemetry:ssh-daily-usage@1', (payload) => {
    const snapshots = Array.isArray(payload?.snapshots) ? payload.snapshots : (payload ? [payload] : []);
    const res = sshStore.upsertDailySnapshots(snapshots, {
      hostId: payload?.hostId,
      hostLabel: payload?.hostLabel,
      syncedAt: payload?.syncedAt
    });
    if (res.changed) publishSummary();
  });

  // 订阅实时调用事件并防抖落盘（SSH 来源隔离写入 sshStore，不污染本地 ledger）
  const stopEventSub = await host.events.on('telemetry:generator-calls@1', (payload) => {
    if (Array.isArray(payload?.calls) && payload.calls.length > 0) {
      const localCalls = [];
      const sshCalls = [];
      for (const c of payload.calls) {
        const src = String(c?.source || payload?.source || '').trim().toLowerCase();
        if (src === 'ssh') sshCalls.push(c);
        else localCalls.push(c);
      }
      let changed = false;
      if (localCalls.length > 0) {
        const res = ledger.recordCalls(localCalls, { deferPersist: true, debounceMs: 1500 });
        if (res.changed) changed = true;
      }
      if (sshCalls.length > 0) {
        const sshRes = sshStore.ingestSshCalls(sshCalls, {
          hostId: payload?.hostId || payload?.remoteHost,
          hostLabel: payload?.hostLabel || payload?.remoteHost,
          mergeExisting: true
        });
        if (sshRes.changed) changed = true;
      }
      if (changed) publishSummary();
    }
  });

  // 晚启动回拉：软消费可选 context.getRecentCalls(0)
  try {
    const backfillRes = await host.services.call('context', 'getRecentCalls', [0], { optional: true });
    if (backfillRes?.ok && Array.isArray(backfillRes.value) && backfillRes.value.length > 0) {
      ledger.recordCalls(backfillRes.value, { deferPersist: true, debounceMs: 1500 });
    }
  } catch {}

  let syncingFromSetCustomPlan = false;

  const usageService = {
    estimateCallsCost(calls = []) {
      return decorateSummary(summarizeApiCost(calls));
    },
    recordCalls(calls = []) {
      const res = ledger.recordCalls(calls);
      if (res.changed) publishSummary();
      return res;
    },
    async backfillHistory(opts = {}) {
      return await triggerBackfill(opts);
    },
    repairLedger(opts = {}) {
      const res = runRepairIfNeeded(opts);
      if (res?.changed) publishSummary();
      return res;
    },
    async getSummary(opts = {}) {
      if (currentSettings.ultraSubTier === 'auto' && !detectedSub.checkedAt) {
        await refreshDetectedSubscription(false);
      }
      const nowMs = Date.now();
      const cycleWindow = await ensureCycleWindow(nowMs);
      return computeCachedSummary(nowMs, cycleWindow, opts || {});
    },
    getPeriodSummary(opts = {}) {
      const nowMs = opts.nowMs || Date.now();
      const cycleWindow = opts.cycleWindow || getEffectiveCycleWindow(nowMs);
      const calls = getScopedCalls(opts.sourceFilter);
      const cm = getCurrencyMeta(planData.currency);
      const periods = summarizeByPeriod(calls, nowMs, planData, { cycleWindow });
      return {
        ...periods,
        history: summarizeHistory(calls, nowMs, { cycleWindow: periods.cycleWindow }),
        currency: cm.currency,
        exchangeRate: cm.exchangeRate,
        currencySymbol: cm.currencySymbol
      };
    },
    /** @param {Record<string, any>} [opts] */
    getHistory(opts = {}) {
      const safeOpts = /** @type {Record<string, any>} */ (opts && typeof opts === 'object' ? opts : {});
      const nowMs = safeOpts.nowMs || Date.now();
      const cycleWindow = safeOpts.cycleWindow || getEffectiveCycleWindow(nowMs);
      const cm = getCurrencyMeta(planData.currency);
      const history = summarizeHistory(getScopedCalls(safeOpts.sourceFilter), nowMs, { cycleWindow });
      if (safeOpts.dimension) {
        const dim = normalizeHistoryDimension(safeOpts.dimension);
        return {
          ...history[dim],
          cycleWindow: history.cycleWindow,
          generatedAtMs: history.generatedAtMs,
          todayDate: history.todayDate,
          currency: cm.currency,
          exchangeRate: cm.exchangeRate,
          currencySymbol: cm.currencySymbol
        };
      }
      return {
        ...history,
        currency: cm.currency,
        exchangeRate: cm.exchangeRate,
        currencySymbol: cm.currencySymbol
      };
    },
    /** @param {Record<string, any>} [opts] */
    getHeatmap(opts = {}) {
      return buildHeatmap52Weeks(getScopedCalls(opts.sourceFilter), opts.nowMs || Date.now());
    },
    /** @param {Record<string, any>} [opts] */
    exportCsv(opts = {}) {
      const safeOpts = /** @type {Record<string, any>} */ (opts && typeof opts === 'object' ? opts : {});
      const nowMs = safeOpts.nowMs || Date.now();
      const cycleWindow = safeOpts.cycleWindow || getEffectiveCycleWindow(nowMs);
      const periodKey = normalizePeriodKey(safeOpts.period || safeOpts.periodKey || currentSettings.activePeriod);
      const currency = safeOpts.currency === 'CNY' ? 'CNY' : (safeOpts.currency === 'USD' ? 'USD' : planData.currency);
      const cm = getCurrencyMeta(currency);
      return buildUsageCsv(getScopedCalls(safeOpts.sourceFilter), {
        nowMs,
        periodKey,
        cycleWindow,
        currency: cm.currency,
        exchangeRate: cm.exchangeRate,
        locale: safeOpts.locale || 'zh-CN',
        includeBom: safeOpts.includeBom !== false
      });
    },
    /** @param {Record<string, any>} [opts] */
    getHeatmapSvg(opts = {}) {
      const safeOpts = /** @type {Record<string, any>} */ (opts && typeof opts === 'object' ? opts : {});
      const nowMs = safeOpts.nowMs || Date.now();
      const localDateStr = formatLocalDateKey(nowMs);
      const sourceFilter = normalizeSourceFilter(safeOpts.sourceFilter);
      const customHeatLevels = safeOpts.customHeatLevels !== undefined
        ? formatHeatmapCustomLevels(parseHeatmapCustomLevels(safeOpts.customHeatLevels))
        : currentSettings.heatmapCustomLevels;
      const hmKey = [
        ledger.revision,
        sshStore.revision,
        currentSettings.includeIdeUsage ? 1 : 0,
        currentSettings.includeCliUsage ? 1 : 0,
        currentSettings.includeSshUsage ? 1 : 0,
        sourceFilter,
        customHeatLevels,
        localDateStr,
        safeOpts.nowMs ? String(safeOpts.nowMs) : '',
        safeOpts.theme || '',
        safeOpts.cellSize || '',
        safeOpts.gap || ''
      ].join('#');
      if (heatmapSvgCache.value && heatmapSvgCache.key === hmKey) {
        if (safeOpts.knownRevision !== undefined && safeOpts.knownRevision !== null && Number(safeOpts.knownRevision) === heatmapSvgCache.revision) {
          return { ok: true, unchanged: true, revision: heatmapSvgCache.revision };
        }
        return heatmapSvgCache.value;
      }
      const hm = buildHeatmap52Weeks(getScopedCalls(sourceFilter), nowMs);
      heatmapRevisionCounter += 1;
      const value = {
        ...hm,
        revision: heatmapRevisionCounter,
        svg: renderHeatmapSvg(hm, { ...safeOpts, customHeatLevels })
      };
      heatmapSvgCache = { key: hmKey, revision: heatmapRevisionCounter, value };
      return value;
    },
    ingestSshSnapshots(snapshots = [], meta = {}) {
      const res = sshStore.upsertDailySnapshots(snapshots, meta);
      if (res.changed) publishSummary();
      return { ...res, sshStatus: { ...sshStore.getStatus(), currentWindowSshHost } };
    },
    getSshStatus() {
      return { ...sshStore.getStatus(), currentWindowSshHost };
    },
    /** @param {Record<string, any>} [payload] */
    syncSshWindow(payload = {}) {
      const safe = /** @type {Record<string, any>} */ (payload && typeof payload === 'object' ? payload : {});
      const detectedHost = extractSshHostFromWindowLabel(safe.windowTitle || safe.remoteAuthority || safe.hostLabel || safe.hostId);
      let changed = false;
      if (detectedHost && detectedHost !== currentWindowSshHost) {
        currentWindowSshHost = detectedHost;
        changed = true;
      }
      if (Array.isArray(safe.snapshots) && safe.snapshots.length > 0) {
        const res = sshStore.upsertDailySnapshots(safe.snapshots, {
          hostId: safe.hostId || detectedHost || currentWindowSshHost,
          hostLabel: safe.hostLabel || detectedHost || currentWindowSshHost,
          syncedAt: safe.syncedAt
        });
        if (res.changed) changed = true;
      } else if (Array.isArray(safe.calls) && safe.calls.length > 0) {
        const res = sshStore.ingestSshCalls(safe.calls, {
          hostId: safe.hostId || detectedHost || currentWindowSshHost,
          hostLabel: safe.hostLabel || detectedHost || currentWindowSshHost,
          syncedAt: safe.syncedAt,
          mergeExisting: Boolean(safe.mergeExisting)
        });
        if (res.changed) changed = true;
      }
      if (changed) publishSummary();
      return { ok: true, changed, sshStatus: { ...sshStore.getStatus(), currentWindowSshHost } };
    },
    getMobileSnapshot() {
      const nowMs = Date.now();
      const calls = getScopedCalls();
      const sum = decorateSummary(summarizeApiCost(calls));
      const cycleWindow = getEffectiveCycleWindow(nowMs);
      const periods = summarizeByPeriod(calls, nowMs, planData, { cycleWindow });
      const history = summarizeHistory(calls, nowMs, { cycleWindow: periods.cycleWindow });
      return {
        totalTokens: sum.totalTokens,
        geminiTokens: sum.geminiTokens,
        otherTokens: sum.otherTokens,
        totalUsd: sum.totalUsd,
        currency: sum.currency,
        currencySymbol: sum.currencySymbol,
        totalDisplayCost: sum.totalDisplayCost,
        callsCount: sum.callsCount,
        byModel: sum.byModel,
        periods,
        history,
        cycleWindow: periods.cycleWindow,
        ultraSubTier: planData.ultraSubTier,
        activePeriod: currentSettings.activePeriod,
        scope: {
          includeIdeUsage: currentSettings.includeIdeUsage,
          includeCliUsage: currentSettings.includeCliUsage
        },
        plan: { ...planData },
        updatedAt: nowMs
      };
    }
  };

  const subscriptionService = {
    async getPlan() {
      if (currentSettings.ultraSubTier === 'auto' && !detectedSub.checkedAt) {
        await refreshDetectedSubscription(false);
      }
      return { ...planData };
    },
    async setCustomPlan(next = {}) {
      const hasExplicitSub = 'ultraSubTier' in next;
      const nextMode = next.mode || (hasExplicitSub ? (next.ultraSubTier && next.ultraSubTier !== 'auto' ? 'manual' : 'auto') : planData.mode);
      planData = normalizePlanConfig({
        ...planData,
        ...next,
        mode: nextMode,
        detectedTier: detectedSub.detectedTier,
        detectedSubTier: detectedSub.detectedSubTier,
        detectedLabel: detectedSub.detectedLabel
      });
      host.storage.writeJson('custom-plan.json', planData);
      const settingsPatch = {};
      if (hasExplicitSub) {
        if (planData.mode === 'auto') settingsPatch.ultraSubTier = 'auto';
        else if (planData.tier === 'pro') settingsPatch.ultraSubTier = 'pro';
        else settingsPatch.ultraSubTier = planData.ultraSubTier || 'auto';
      }
      if ('currency' in next) settingsPatch.currency = planData.currency;
      if ('subscriptionRegion' in next || 'region' in next) settingsPatch.subscriptionRegion = planData.subscriptionRegion;
      if ('subscriptionCurrency' in next) settingsPatch.subscriptionCurrency = planData.subscriptionCurrency;
      if ('priceMode' in next || 'subscriptionPriceMode' in next) settingsPatch.subscriptionPriceMode = planData.priceMode;
      if ('actualPricePaid' in next || 'actualPaidUsd' in next) settingsPatch.actualPricePaid = planData.actualPricePaid;
      if ('billingCycle' in next) settingsPatch.billingCycle = planData.billingCycle;

      if (Object.keys(settingsPatch).length > 0 && typeof host.settings?.update === 'function') {
        syncingFromSetCustomPlan = true;
        try {
          await host.settings.update(settingsPatch);
        } catch {} finally {
          syncingFromSetCustomPlan = false;
        }
      }
      currentSettings = loadSettings({ ...currentSettings, ...settingsPatch });
      publishSummary();
      return { ...planData };
    },
    getUltraSubTier() {
      const s = loadSettings();
      if (s.ultraSubTier === 'pro') return null;
      const fromSettings = normalizeUltraSubTier(s.ultraSubTier);
      if (fromSettings) return fromSettings;
      return normalizeUltraSubTier(planData.detectedSubTier || planData.ultraSubTier);
    }
  };

  const stopSettingsSub = typeof host.settings?.onChange === 'function'
    ? host.settings.onChange((nextValues, changedKeys) => {
        currentSettings = loadSettings(nextValues);
        if (syncingFromSetCustomPlan) return;
        const keys = Array.isArray(changedKeys) ? changedKeys : [];
        const planKeys = [
          'ultraSubTier',
          'subscriptionRegion',
          'subscriptionCurrency',
          'subscriptionPriceMode',
          'actualPricePaid',
          'billingCycle',
          'currency'
        ];
        if (keys.length === 0 || keys.some((k) => planKeys.includes(k))) {
          planData = buildPlanFromSettings(planData);
          host.storage.writeJson('custom-plan.json', planData);
          if (currentSettings.ultraSubTier === 'auto') {
            void refreshDetectedSubscription(false);
          }
        }
        publishSummary();
      })
    : () => {};

  const stopUsageSvc = host.services.provide('usage', usageService, { realm: 'node', version: '1.0.0' });
  const stopSubSvc = host.services.provide('subscription', subscriptionService, { realm: 'node', version: '1.0.0' });
  const stopSumRoute = await host.bridge.registerRoute('/summary', async (body) => await usageService.getSummary(body || {}));
  const stopPeriodRoute = await host.bridge.registerRoute('/period-summary', async (body) => usageService.getPeriodSummary(body || {}));
  const stopHistoryRoute = await host.bridge.registerRoute('/history', async (body) => usageService.getHistory(body || {}));
  const stopHeatRoute = await host.bridge.registerRoute('/heatmap', async (body) => usageService.getHeatmap(body || {}));
  const stopHeatSvgRoute = await host.bridge.registerRoute('/heatmap-svg', async (body) => usageService.getHeatmapSvg(body || {}));
  const stopPlanRoute = await host.bridge.registerRoute('/plan', async () => await subscriptionService.getPlan());
  const stopExportCsvRoute = await host.bridge.registerRoute('/export-csv', async (body) => usageService.exportCsv(body || {}));
  const stopBackfillRoute = await host.bridge.registerRoute('/backfill', async (body) => await usageService.backfillHistory(body || {}));
  const stopRepairRoute = await host.bridge.registerRoute('/repair', async (body) => usageService.repairLedger(body || {}));
  const stopSshSyncRoute = await host.bridge.registerRoute('/ssh-sync', async (body) => usageService.syncSshWindow(body || {}));
  const stopSshStatusRoute = await host.bridge.registerRoute('/ssh-status', async () => ({ ok: true, ...usageService.getSshStatus() }));

  try {
    if (!liveQuotaSnapshot && typeof host.state?.get === 'function') {
      const rawState = await Promise.resolve(host.state.get('state:quota.snapshot@1'));
      const snapVal = (rawState && typeof rawState === 'object' && 'value' in rawState) ? rawState.value : rawState;
      if (snapVal && typeof snapVal === 'object') {
        applyQuotaSnapshot(snapVal, 'quota_state', Date.now());
      }
    }
  } catch {}

  publishSummary();
  void refreshDetectedSubscription(false);
  void ensureCycleWindow(Date.now()).then((cw) => {
    if (!deactivated && cw && !cw.isFallback) {
      publishSummary();
    }
  }).catch(() => {});
  void triggerBackfill().catch(() => {});

  disposers.push(
    () => { deactivated = true; },
    stopQuotaSub,
    stopEventSub,
    stopSshEventSub,
    stopSettingsSub,
    stopUsageSvc,
    stopSubSvc,
    stopSumRoute,
    stopPeriodRoute,
    stopHistoryRoute,
    stopHeatRoute,
    stopHeatSvgRoute,
    stopPlanRoute,
    stopExportCsvRoute,
    stopBackfillRoute,
    stopRepairRoute,
    stopSshSyncRoute,
    stopSshStatusRoute
  );
}

async function deactivate() {
  for (const fn of disposers) {
    try { if (typeof fn === 'function') fn(); } catch {}
  }
  disposers = [];
  const ledgerToFlush = activeLedger;
  activeLedger = null;
  if (ledgerToFlush) {
    try {
      ledgerToFlush.clearPendingFlush?.();
      if (ledgerToFlush.dirty) {
        if (typeof ledgerToFlush.flushAsync === 'function') {
          await ledgerToFlush.flushAsync();
        } else if (typeof ledgerToFlush.flush === 'function') {
          ledgerToFlush.flush();
        }
      }
    } catch {}
  }
}

module.exports = {
  normalizePeriodKey,
  normalizePlanConfig,
  activate,
  deactivate
};
