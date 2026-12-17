// @ts-check
'use strict';

const DEFAULT_WARN_THRESHOLD = 20;
const DEFAULT_CRITICAL_THRESHOLD = 10;
const HYSTERESIS_RECOVERY_PERCENT = 3;
const MAX_STORED_KEYS = 500;

const DEFAULT_ALERT_SETTINGS = Object.freeze({
  enableQuotaAlerts: true,
  quotaAlertWarnThreshold: DEFAULT_WARN_THRESHOLD,
  quotaAlertCriticalThreshold: DEFAULT_CRITICAL_THRESHOLD,
  quotaAlertIncludeLocalShare: true,
  quotaAlertNotifyPwa: true,
  quotaAlertNotifyWeb: true,
  quotaAlertNotifyPet: true
});

/**
 * Clamp and normalize a percentage threshold to [1, 100].
 * @param {unknown} val
 * @param {number} fallback
 * @returns {number}
 */
function normalizeThreshold(val, fallback) {
  if (val === undefined || val === null || val === '' || typeof val === 'boolean') {
    return fallback;
  }
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(100, Math.max(1, Math.round(num)));
}

/**
 * Normalize alert-related settings, enforcing critical <= warn.
 * @param {Record<string, any>} [raw]
 */
function normalizeAlertSettings(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const warn = normalizeThreshold(src.quotaAlertWarnThreshold, DEFAULT_WARN_THRESHOLD);
  const rawCritical = normalizeThreshold(src.quotaAlertCriticalThreshold, DEFAULT_CRITICAL_THRESHOLD);
  const critical = Math.min(warn, rawCritical);
  return {
    enableQuotaAlerts: src.enableQuotaAlerts !== false,
    quotaAlertWarnThreshold: warn,
    quotaAlertCriticalThreshold: critical,
    quotaAlertIncludeLocalShare: src.quotaAlertIncludeLocalShare !== false,
    quotaAlertNotifyPwa: src.quotaAlertNotifyPwa !== false,
    quotaAlertNotifyWeb: src.quotaAlertNotifyWeb !== false,
    quotaAlertNotifyPet: src.quotaAlertNotifyPet !== false
  };
}

/**
 * Mask an email address for safe display (e.g. "hubo@gmail.com" -> "hu***@gmail.com").
 * @param {string} raw
 * @returns {string}
 */
function maskEmailForAlert(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const at = s.indexOf('@');
  if (at <= 0) return s;
  const local = s.slice(0, at);
  const domain = s.slice(at + 1);
  if (!domain) return s;
  const prefix = local.slice(0, Math.min(2, local.length));
  return `${prefix}***@${domain}`;
}

/**
 * Resolve a safe display label for an account in multi-account mode.
 * Single default account returns '' so callers can omit the prefix.
 * @param {Record<string, any> | null} acc
 * @param {boolean} isMultiAccount
 * @returns {string}
 */
function resolveAccountLabel(acc, isMultiAccount) {
  if (!isMultiAccount || !acc) return '';
  const label = typeof acc.label === 'string' ? acc.label.trim() : '';
  const email = typeof acc.email === 'string' ? acc.email.trim() : '';
  if (label && !label.includes('@')) return label;
  if (email) return maskEmailForAlert(email);
  if (label) return maskEmailForAlert(label);
  const id = typeof acc.accountKey === 'string' ? acc.accountKey.trim() : (typeof acc.id === 'string' ? acc.id.trim() : '');
  return id && id !== 'default' ? id : '';
}

/**
 * Derive a stable reset cycle key from a bucket's resetTime.
 * @param {Record<string, any> | null | undefined} bucket
 * @returns {string}
 */
function resolveCycleKey(bucket) {
  if (!bucket || typeof bucket !== 'object') return 'no-reset';
  const rt = bucket.resetTime;
  if (typeof rt === 'string' && rt.trim()) {
    const ms = Date.parse(rt);
    if (Number.isFinite(ms)) {
      // Bucket to nearest minute to avoid minor clock jitter in cycle keys
      return String(Math.round(ms / 60000) * 60000);
    }
    return rt.trim();
  }
  if (typeof rt === 'number' && Number.isFinite(rt) && rt > 0) {
    return String(Math.round(rt / 60000) * 60000);
  }
  return 'no-reset';
}

/**
 * Check whether a snapshot is in an unknown, error, or backoff state where alerts must NOT fire.
 * @param {Record<string, any> | null | undefined} snap
 * @returns {boolean}
 */
function isSnapshotAlertable(snap) {
  if (!snap || typeof snap !== 'object') return false;
  if (snap.ok !== true) return false;
  if (snap.backoff && snap.backoff.active === true) return false;
  if (snap.source === 'none') return false;
  const cliState = snap.cliStatus && typeof snap.cliStatus === 'object' ? snap.cliStatus.state : '';
  if (cliState === 'sign_in_required' || cliState === 'circuit-breaker') return false;
  return true;
}

/**
 * Extract valid remaining percentage (0..100) from a bucket, or null if unknown/missing/resetPassed.
 * @param {Record<string, any> | null | undefined} bucket
 * @returns {number | null}
 */
function extractRemainingPercent(bucket) {
  if (!bucket || typeof bucket !== 'object') return null;
  if (bucket.hasQuota === false) return null;
  if (bucket.resetPassed === true) return null;
  if (bucket.remainingFraction === null || bucket.remainingFraction === undefined) {
    if (typeof bucket.remainingPercent === 'number' && Number.isFinite(bucket.remainingPercent)) {
      return Math.min(100, Math.max(0, Math.round(bucket.remainingPercent)));
    }
    return null;
  }
  const frac = Number(bucket.remainingFraction);
  if (!Number.isFinite(frac)) return null;
  return Math.min(100, Math.max(0, Math.round(frac * 100)));
}

/**
 * Build a deterministic dedup key.
 */
function buildAlertId(accountId, poolId, windowKey, kind, severity, cycleKey) {
  return `${accountId}::${poolId}::${windowKey}::${kind}::${severity}::${cycleKey}`;
}

/**
 * Build a base key (without severity/cycle) for tracking cycle transitions and hysteresis.
 */
function buildBaseKey(accountId, poolId, windowKey, kind) {
  return `${accountId}::${poolId}::${windowKey}::${kind}`;
}

/**
 * Create a stateful quota alert engine with cycle deduplication, escalation,
 * recovery hysteresis, dismissal, and JSON state persistence.
 *
 * @param {Record<string, any>} [initialState]
 */
function createQuotaAlertEngine(initialState = null) {
  /** @type {Set<string>} */
  const triggeredIds = new Set();
  /** @type {Set<string>} */
  const dismissedIds = new Set();
  /** @type {Map<string, string>} */
  const lastCycleByBase = new Map();
  /** @type {Map<string, Record<string, any>>} */
  let activeAlertsMap = new Map();

  function trimSet(set) {
    while (set.size > MAX_STORED_KEYS) {
      const oldest = set.values().next().value;
      if (oldest === undefined) break;
      set.delete(oldest);
    }
  }

  function importState(raw) {
    if (!raw || typeof raw !== 'object') return;
    triggeredIds.clear();
    dismissedIds.clear();
    lastCycleByBase.clear();
    activeAlertsMap.clear();

    if (Array.isArray(raw.triggeredIds)) {
      for (const id of raw.triggeredIds) {
        if (typeof id === 'string' && id) triggeredIds.add(id);
      }
      trimSet(triggeredIds);
    }
    if (Array.isArray(raw.dismissedIds)) {
      for (const id of raw.dismissedIds) {
        if (typeof id === 'string' && id) dismissedIds.add(id);
      }
      trimSet(dismissedIds);
    }
    if (raw.lastCycleByBase && typeof raw.lastCycleByBase === 'object') {
      for (const [k, v] of Object.entries(raw.lastCycleByBase)) {
        if (typeof k === 'string' && typeof v === 'string') {
          lastCycleByBase.set(k, v);
        }
      }
    }
    if (Array.isArray(raw.activeAlerts)) {
      for (const item of raw.activeAlerts) {
        if (item && typeof item === 'object' && typeof item.id === 'string' && item.id) {
          activeAlertsMap.set(item.id, item);
        }
      }
    }
  }

  function exportState() {
    return {
      version: 1,
      triggeredIds: Array.from(triggeredIds),
      dismissedIds: Array.from(dismissedIds),
      lastCycleByBase: Object.fromEntries(lastCycleByBase.entries()),
      activeAlerts: Array.from(activeAlertsMap.values())
    };
  }

  if (initialState) {
    importState(initialState);
  }

  function clearBaseRecords(baseKey, severities = ['warning', 'critical']) {
    const prefix = `${baseKey}::`;
    for (const sev of severities) {
      const marker = `::${sev}::`;
      for (const id of Array.from(triggeredIds)) {
        if (id.startsWith(prefix) && id.includes(marker)) {
          triggeredIds.delete(id);
        }
      }
      for (const id of Array.from(dismissedIds)) {
        if (id.startsWith(prefix) && id.includes(marker)) {
          dismissedIds.delete(id);
        }
      }
    }
  }

  function handleCycleTransition(baseKey, cycleKey) {
    const prevCycle = lastCycleByBase.get(baseKey);
    if (prevCycle !== undefined && prevCycle !== cycleKey) {
      clearBaseRecords(baseKey, ['warning', 'critical']);
    }
    lastCycleByBase.set(baseKey, cycleKey);
  }

  /**
   * Evaluate a quota snapshot against normalized alert settings.
   * @param {Record<string, any> | null | undefined} snapshot
   * @param {Record<string, any>} [rawSettings]
   * @param {{ nowMs?: number }} [opts]
   */
  function evaluate(snapshot, rawSettings = {}, opts = {}) {
    const settings = normalizeAlertSettings(rawSettings);
    const nowMs = Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now();
    const prevActiveSig = JSON.stringify(Array.from(activeAlertsMap.keys()).sort());

    if (!settings.enableQuotaAlerts) {
      const hadActive = activeAlertsMap.size > 0;
      activeAlertsMap.clear();
      return {
        emitted: [],
        activeAlerts: [],
        stateChanged: hadActive
      };
    }

    if (!isSnapshotAlertable(snapshot)) {
      return {
        emitted: [],
        activeAlerts: Array.from(activeAlertsMap.values()),
        stateChanged: false
      };
    }

    const channels = {
      pwa: settings.quotaAlertNotifyPwa,
      web: settings.quotaAlertNotifyWeb,
      pet: settings.quotaAlertNotifyPet
    };

    /** @type {Array<{ accountId: string, accountLabel: string, pools: any[] }>} */
    const targets = [];
    const seenAccountIds = new Set();

    const rawAccounts = Array.isArray(snapshot.accounts) ? snapshot.accounts : [];
    const isMultiAccount = rawAccounts.length > 1;

    const activeAccountKey = String(snapshot.activeAccountKey || '').trim() || 'default';
    const activeAccountObj = rawAccounts.find((a) => a && a.isActive === true) || null;
    if (Array.isArray(snapshot.pools) && snapshot.pools.length > 0) {
      seenAccountIds.add(activeAccountKey);
      targets.push({
        accountId: activeAccountKey,
        accountLabel: resolveAccountLabel(activeAccountObj || { accountKey: activeAccountKey }, isMultiAccount),
        pools: snapshot.pools
      });
    }

    for (const acc of rawAccounts) {
      if (!acc || typeof acc !== 'object') continue;
      if (acc.snapshotMissing === true) continue;
      if (acc.backoff && acc.backoff.active === true) continue;
      if (!Array.isArray(acc.pools) || acc.pools.length === 0) continue;
      const accId = String(acc.accountKey || acc.email || acc.id || '').trim() || 'default';
      if (seenAccountIds.has(accId)) continue;
      seenAccountIds.add(accId);
      targets.push({
        accountId: accId,
        accountLabel: resolveAccountLabel(acc, isMultiAccount),
        pools: acc.pools
      });
    }

    /** @type {Map<string, Record<string, any>>} */
    const nextActiveMap = new Map();
    /** @type {Array<Record<string, any>>} */
    const emitted = [];

    for (const target of targets) {
      for (const pool of target.pools) {
        if (!pool || typeof pool !== 'object') continue;
        const poolId = String(pool.id || pool.title || 'pool').trim();
        const poolTitle = String(pool.title || pool.name || poolId).trim();

        const windows = [
          { windowKey: '5h', bucket: pool.fiveHourBucket },
          { windowKey: 'weekly', bucket: pool.weeklyBucket }
        ];

        for (const { windowKey, bucket } of windows) {
          const remainingPercent = extractRemainingPercent(bucket);
          if (remainingPercent === null) continue;

          const cycleKey = resolveCycleKey(bucket);
          const baseKey = buildBaseKey(target.accountId, poolId, windowKey, 'quota_low');
          handleCycleTransition(baseKey, cycleKey);

          let severity = null;
          let threshold = settings.quotaAlertWarnThreshold;
          if (remainingPercent <= settings.quotaAlertCriticalThreshold) {
            severity = 'critical';
            threshold = settings.quotaAlertCriticalThreshold;
          } else if (remainingPercent <= settings.quotaAlertWarnThreshold) {
            severity = 'warning';
            threshold = settings.quotaAlertWarnThreshold;
            if (remainingPercent > settings.quotaAlertCriticalThreshold + HYSTERESIS_RECOVERY_PERCENT) {
              clearBaseRecords(baseKey, ['critical']);
            }
          } else {
            if (remainingPercent > settings.quotaAlertWarnThreshold + HYSTERESIS_RECOVERY_PERCENT) {
              clearBaseRecords(baseKey, ['warning', 'critical']);
            }
            continue;
          }

          const alertId = buildAlertId(target.accountId, poolId, windowKey, 'quota_low', severity, cycleKey);
          if (dismissedIds.has(alertId)) {
            continue;
          }

          const existing = activeAlertsMap.get(alertId);
          const payload = {
            id: alertId,
            kind: 'quota_low',
            severity,
            accountId: target.accountId,
            accountLabel: target.accountLabel,
            poolId,
            poolTitle,
            windowKey,
            remainingPercent,
            usedPercent: 100 - remainingPercent,
            threshold,
            resetTimeText: String(bucket?.resetTimeText || ''),
            countdownText: String(bucket?.countdownText || ''),
            channels,
            triggeredAt: existing?.triggeredAt ?? nowMs,
            cycleKey
          };

          nextActiveMap.set(alertId, payload);

          if (!triggeredIds.has(alertId)) {
            triggeredIds.add(alertId);
            trimSet(triggeredIds);
            emitted.push(payload);
          }
        }
      }
    }

    // Evaluate local quota share alert if enabled
    const localShare = snapshot.localShare;
    if (
      settings.quotaAlertIncludeLocalShare &&
      settings.enableLocalQuotaShare !== false &&
      localShare &&
      typeof localShare === 'object' &&
      localShare.enabled === true &&
      localShare.isRemoteSsh !== true &&
      Array.isArray(localShare.pools)
    ) {
      const shareAccountId = String(localShare.accountKey || snapshot.activeAccountKey || 'default').trim() || 'default';
      const shareAccountLabel = resolveAccountLabel(activeAccountObj || { accountKey: shareAccountId }, isMultiAccount);
      const alertThreshold = Number(localShare.alertThreshold) || 70;

      for (const sp of localShare.pools) {
        if (!sp || typeof sp !== 'object') continue;
        const poolId = String(sp.poolId || sp.title || 'pool').trim();
        const poolTitle = String(sp.title || poolId).trim();
        const localPct = Number(sp.localSharePercent);
        if (!Number.isFinite(localPct)) continue;

        const cycleKey = String(sp.resetTime || sp.cycleStartedAt || 'local-share');
        const baseKey = buildBaseKey(shareAccountId, poolId, 'weekly', 'local_share_high');
        handleCycleTransition(baseKey, cycleKey);

        if (sp.alert === true || localPct >= alertThreshold) {
          const alertId = buildAlertId(shareAccountId, poolId, 'weekly', 'local_share_high', 'warning', cycleKey);
          if (dismissedIds.has(alertId)) continue;

          const existing = activeAlertsMap.get(alertId);
          const totalUsed = Number.isFinite(Number(sp.totalUsedPercent)) ? Math.round(Number(sp.totalUsedPercent)) : 0;
          const payload = {
            id: alertId,
            kind: 'local_share_high',
            severity: 'warning',
            accountId: shareAccountId,
            accountLabel: shareAccountLabel,
            poolId,
            poolTitle,
            windowKey: 'weekly',
            remainingPercent: Math.max(0, 100 - totalUsed),
            usedPercent: Math.round(localPct),
            threshold: alertThreshold,
            resetTimeText: String(sp.resetTimeText || ''),
            countdownText: String(sp.countdownText || ''),
            channels,
            triggeredAt: existing?.triggeredAt ?? nowMs,
            cycleKey
          };

          nextActiveMap.set(alertId, payload);
          if (!triggeredIds.has(alertId)) {
            triggeredIds.add(alertId);
            trimSet(triggeredIds);
            emitted.push(payload);
          }
        } else if (localPct < alertThreshold - HYSTERESIS_RECOVERY_PERCENT) {
          clearBaseRecords(baseKey, ['warning']);
        }
      }
    }

    activeAlertsMap = nextActiveMap;
    const nextActiveSig = JSON.stringify(Array.from(activeAlertsMap.keys()).sort());
    const stateChanged = emitted.length > 0 || prevActiveSig !== nextActiveSig;

    return {
      emitted,
      activeAlerts: Array.from(activeAlertsMap.values()),
      stateChanged
    };
  }

  /**
   * Dismiss an alert for its current cycle.
   * @param {string} alertId
   */
  function dismissAlert(alertId) {
    const id = String(alertId || '').trim();
    if (!id) {
      return { ok: false, error: 'alertId is required', activeAlerts: Array.from(activeAlertsMap.values()) };
    }
    dismissedIds.add(id);
    trimSet(dismissedIds);
    const removed = activeAlertsMap.delete(id);
    return {
      ok: true,
      removed,
      activeAlerts: Array.from(activeAlertsMap.values())
    };
  }

  function getActiveAlerts() {
    return Array.from(activeAlertsMap.values());
  }

  return {
    evaluate,
    dismissAlert,
    getActiveAlerts,
    exportState,
    importState
  };
}

module.exports = {
  DEFAULT_ALERT_SETTINGS,
  HYSTERESIS_RECOVERY_PERCENT,
  normalizeAlertSettings,
  maskEmailForAlert,
  resolveAccountLabel,
  resolveCycleKey,
  isSnapshotAlertable,
  extractRemainingPercent,
  createQuotaAlertEngine
};
