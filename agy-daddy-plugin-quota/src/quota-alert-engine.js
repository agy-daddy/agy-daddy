'use strict';

const DEFAULT_WARN_THRESHOLD = 20;
const DEFAULT_CRITICAL_THRESHOLD = 10;
const DEFAULT_HYSTERESIS_PERCENT = 3;
const DEFAULT_LOCAL_SHARE_THRESHOLD = 60;
const MAX_DEDUP_KEYS = 500;

function clampPercent(value, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(1, Math.min(100, Math.round(num)));
}

/** @param {Record<string, any>} [raw] */
function normalizeAlertSettings(raw = {}) {
  /** @type {Record<string, any>} */
  const src = raw && typeof raw === 'object' ? raw : {};
  const warn = clampPercent(src.quotaAlertWarnThreshold, DEFAULT_WARN_THRESHOLD);
  const rawCritical = clampPercent(src.quotaAlertCriticalThreshold, DEFAULT_CRITICAL_THRESHOLD);
  const critical = Math.min(warn, rawCritical);
  return {
    enableQuotaAlerts: src.enableQuotaAlerts !== false,
    quotaAlertWarnThreshold: warn,
    quotaAlertCriticalThreshold: critical,
    quotaAlertIncludeLocalShare: src.quotaAlertIncludeLocalShare !== false,
    quotaAlertNotifyPwa: src.quotaAlertNotifyPwa !== false,
    quotaAlertNotifyWeb: src.quotaAlertNotifyWeb !== false,
    quotaAlertNotifyPet: src.quotaAlertNotifyPet !== false,
    enableLocalQuotaShare: src.enableLocalQuotaShare === true,
    localShareAlertThreshold: clampPercent(src.localShareAlertThreshold, DEFAULT_LOCAL_SHARE_THRESHOLD)
  };
}

function maskEmail(email) {
  const str = String(email || '').trim();
  if (!str) return '';
  const atIdx = str.indexOf('@');
  if (atIdx <= 0) return str;
  const local = str.slice(0, atIdx);
  const domain = str.slice(atIdx + 1);
  if (local.length <= 2) return `${local[0]}***@${domain}`;
  return `${local.slice(0, 2)}***@${domain}`;
}

function normalizeCycleKey(resetTimeOrText) {
  if (resetTimeOrText === null || resetTimeOrText === undefined) return 'unknown-cycle';
  const raw = String(resetTimeOrText).trim();
  if (!raw) return 'unknown-cycle';
  const parsed = Date.parse(raw);
  if (Number.isFinite(parsed)) {
    // Bucket to minute precision to avoid jitter from minor timestamp rounding
    return String(Math.floor(parsed / 60000));
  }
  return raw;
}

function buildAlertId(slotKey, severity, cycleKey) {
  return `quota-alert:${slotKey}:${severity}:${cycleKey}`;
}

function extractAccountTargets(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return [];
  if (Array.isArray(snapshot.accounts) && snapshot.accounts.length > 0) {
    const isMulti = snapshot.accounts.length > 1;
    const targets = [];
    for (const acc of snapshot.accounts) {
      if (!acc || typeof acc !== 'object') continue;
      if (acc.backoff) continue;
      if (acc.source === 'none') continue;
      if (acc.stale === true && acc.resetPassed === true) continue;
      const accountId = String(acc.accountId || acc.id || acc.email || 'default').trim();
      const accountKey = accountId.toLowerCase();
      const accountLabel = isMulti
        ? String(acc.label || maskEmail(acc.email) || accountId || '').trim()
        : '';
      targets.push({
        accountId,
        accountKey,
        accountLabel,
        pools: Array.isArray(acc.pools) ? acc.pools : [],
        gemini: acc.gemini || null,
        claude: acc.claude || null,
        geminiWindows: acc.geminiWindows || null,
        claudeWindows: acc.claudeWindows || null
      });
    }
    return targets;
  }

  if (snapshot.backoff) return [];
  return [
    {
      accountId: 'default',
      accountKey: 'default',
      accountLabel: '',
      pools: Array.isArray(snapshot.pools) ? snapshot.pools : [],
      gemini: snapshot.gemini || null,
      claude: snapshot.claude || null,
      geminiWindows: snapshot.geminiWindows || null,
      claudeWindows: snapshot.claudeWindows || null
    }
  ];
}

function extractPoolWindows(target) {
  const items = [];
  if (Array.isArray(target.pools) && target.pools.length > 0) {
    for (const pool of target.pools) {
      if (!pool || typeof pool !== 'object') continue;
      const poolId = String(pool.id || pool.poolId || 'pool').trim();
      const poolTitle = String(pool.title || pool.name || poolId).trim();
      if (pool.fiveHourBucket) {
        items.push({ poolId, poolTitle, windowKey: '5h', bucket: pool.fiveHourBucket });
      }
      if (pool.weeklyBucket) {
        items.push({ poolId, poolTitle, windowKey: 'weekly', bucket: pool.weeklyBucket });
      }
      if (!pool.fiveHourBucket && !pool.weeklyBucket && pool.remainingFraction !== undefined) {
        items.push({ poolId, poolTitle, windowKey: pool.windowKey || '5h', bucket: pool });
      }
    }
    return items;
  }

  const models = [
    { id: 'gemini', title: 'Gemini', primary: target.gemini, windows: target.geminiWindows },
    { id: 'claude', title: 'Claude', primary: target.claude, windows: target.claudeWindows }
  ];
  for (const m of models) {
    const fiveHour = m.windows?.fiveHour || (m.primary?.windowKey === '5h' ? m.primary : null);
    const weekly = m.windows?.weekly || (m.primary?.windowKey === 'weekly' ? m.primary : null);
    if (fiveHour) items.push({ poolId: m.id, poolTitle: m.title, windowKey: '5h', bucket: fiveHour });
    if (weekly) items.push({ poolId: m.id, poolTitle: m.title, windowKey: 'weekly', bucket: weekly });
    if (!fiveHour && !weekly && m.primary) {
      items.push({ poolId: m.id, poolTitle: m.title, windowKey: m.primary.windowKey || '5h', bucket: m.primary });
    }
  }
  return items;
}

function createQuotaAlertEngine({ initialState = null, hysteresisPercent = DEFAULT_HYSTERESIS_PERCENT } = {}) {
  /** @type {Map<string, { cycleKey: string, severity: string, threshold: number, dedupKey: string }>} */
  const slotStates = new Map();
  /** @type {Set<string>} */
  const triggeredDedupKeys = new Set();
  /** @type {Set<string>} */
  const dismissedDedupKeys = new Set();
  /** @type {Map<string, any>} */
  const activeAlertsBySlot = new Map();

  function trimSet(set) {
    while (set.size > MAX_DEDUP_KEYS) {
      const oldest = set.values().next().value;
      if (oldest === undefined) break;
      set.delete(oldest);
    }
  }

  function hydrate(saved) {
    if (!saved || typeof saved !== 'object') return;
    slotStates.clear();
    triggeredDedupKeys.clear();
    dismissedDedupKeys.clear();
    activeAlertsBySlot.clear();
    if (Array.isArray(saved.triggeredDedupKeys)) {
      for (const k of saved.triggeredDedupKeys) {
        if (typeof k === 'string' && k) triggeredDedupKeys.add(k);
      }
    }
    if (Array.isArray(saved.dismissedDedupKeys)) {
      for (const k of saved.dismissedDedupKeys) {
        if (typeof k === 'string' && k) dismissedDedupKeys.add(k);
      }
    }
    if (saved.slotStates && typeof saved.slotStates === 'object') {
      for (const [k, v] of Object.entries(saved.slotStates)) {
        if (v && typeof v === 'object' && typeof v.dedupKey === 'string') {
          slotStates.set(k, { ...v });
        }
      }
    }
    if (Array.isArray(saved.activeAlerts)) {
      for (const item of saved.activeAlerts) {
        if (item && typeof item === 'object' && typeof item.slotKey === 'string') {
          activeAlertsBySlot.set(item.slotKey, { ...item });
        }
      }
    }
  }

  function serialize() {
    return {
      triggeredDedupKeys: Array.from(triggeredDedupKeys),
      dismissedDedupKeys: Array.from(dismissedDedupKeys),
      slotStates: Object.fromEntries(slotStates.entries()),
      activeAlerts: Array.from(activeAlertsBySlot.values())
    };
  }

  function getActiveAlerts() {
    return Array.from(activeAlertsBySlot.values()).map(({ slotKey: _slotKey, dedupKey: _dedupKey, ...rest }) => rest);
  }

  function clearSlot(slotKey) {
    const prev = slotStates.get(slotKey);
    if (prev) {
      const prefix = `${slotKey}|`;
      for (const k of triggeredDedupKeys) {
        if (k.startsWith(prefix)) triggeredDedupKeys.delete(k);
      }
      for (const k of dismissedDedupKeys) {
        if (k.startsWith(prefix)) dismissedDedupKeys.delete(k);
      }
      slotStates.delete(slotKey);
    }
    return activeAlertsBySlot.delete(slotKey);
  }

  if (initialState) {
    hydrate(initialState);
  }

  function evaluate(snapshot, rawSettings = {}, nowMs = Date.now()) {
    const settings = normalizeAlertSettings(rawSettings);
    if (!settings.enableQuotaAlerts) {
      const hadActive = activeAlertsBySlot.size > 0;
      activeAlertsBySlot.clear();
      return {
        emittedAlerts: [],
        activeAlerts: [],
        stateChanged: hadActive
      };
    }

    if (!snapshot || typeof snapshot !== 'object') {
      return {
        emittedAlerts: [],
        activeAlerts: getActiveAlerts(),
        stateChanged: false
      };
    }

    const channels = {
      pwa: settings.quotaAlertNotifyPwa,
      web: settings.quotaAlertNotifyWeb,
      pet: settings.quotaAlertNotifyPet
    };

    const emittedAlerts = [];
    let stateChanged = false;

    const targets = extractAccountTargets(snapshot);
    for (const target of targets) {
      const poolWindows = extractPoolWindows(target);
      for (const pw of poolWindows) {
        const { poolId, poolTitle, windowKey, bucket } = pw;
        if (!bucket || bucket.remainingFraction === null || bucket.remainingFraction === undefined) {
          continue;
        }
        const frac = Number(bucket.remainingFraction);
        if (!Number.isFinite(frac)) continue;

        const remainingPercent = Math.max(0, Math.min(100, Math.round(frac * 100)));
        const usedPercent = 100 - remainingPercent;
        const cycleKey = normalizeCycleKey(bucket.resetTime || bucket.resetTimeText);
        const slotKey = `${target.accountKey}|${poolId}|${windowKey}|quota_low`;

        const prevSlot = slotStates.get(slotKey);
        if (prevSlot && prevSlot.cycleKey !== cycleKey) {
          if (clearSlot(slotKey)) stateChanged = true;
        }

        const curSlot = slotStates.get(slotKey);
        if (curSlot && remainingPercent > settings.quotaAlertWarnThreshold + hysteresisPercent) {
          if (clearSlot(slotKey)) stateChanged = true;
        }

        let severity = null;
        let threshold = 0;
        if (remainingPercent <= settings.quotaAlertCriticalThreshold) {
          severity = 'critical';
          threshold = settings.quotaAlertCriticalThreshold;
        } else if (remainingPercent <= settings.quotaAlertWarnThreshold) {
          severity = 'warning';
          threshold = settings.quotaAlertWarnThreshold;
        }

        if (!severity) {
          continue;
        }

        const dedupKey = `${slotKey}|${severity}|${cycleKey}`;
        const alertPayload = {
          id: buildAlertId(slotKey, severity, cycleKey),
          kind: 'quota_low',
          severity,
          accountId: target.accountId,
          accountLabel: target.accountLabel,
          poolId,
          poolTitle,
          windowKey: windowKey === 'weekly' ? 'weekly' : '5h',
          remainingPercent,
          usedPercent,
          threshold,
          resetTimeText: String(bucket.resetTimeText || ''),
          countdownText: String(bucket.countdownText || ''),
          channels,
          triggeredAt: nowMs,
          cycleKey
        };

        if (!triggeredDedupKeys.has(dedupKey)) {
          triggeredDedupKeys.add(dedupKey);
          trimSet(triggeredDedupKeys);
          slotStates.set(slotKey, { cycleKey, severity, threshold, dedupKey });
          if (!dismissedDedupKeys.has(dedupKey)) {
            emittedAlerts.push(alertPayload);
            activeAlertsBySlot.set(slotKey, { ...alertPayload, slotKey, dedupKey });
            stateChanged = true;
          }
        } else if (!dismissedDedupKeys.has(dedupKey) && activeAlertsBySlot.has(slotKey)) {
          const existing = activeAlertsBySlot.get(slotKey);
          if (
            existing.remainingPercent !== remainingPercent ||
            existing.countdownText !== alertPayload.countdownText ||
            existing.severity !== severity
          ) {
            activeAlertsBySlot.set(slotKey, {
              ...alertPayload,
              triggeredAt: existing.triggeredAt,
              slotKey,
              dedupKey
            });
            stateChanged = true;
          }
        }
      }
    }

    // Evaluate local share alerts if enabled
    if (
      settings.enableLocalQuotaShare &&
      settings.quotaAlertIncludeLocalShare &&
      snapshot.localShare &&
      Array.isArray(snapshot.localShare.pools)
    ) {
      for (const rec of snapshot.localShare.pools) {
        if (!rec || typeof rec !== 'object') continue;
        const localUsed = Number(rec.localUsedPercent);
        if (!Number.isFinite(localUsed)) continue;
        const threshold = Number.isFinite(Number(rec.alertThreshold))
          ? clampPercent(rec.alertThreshold, settings.localShareAlertThreshold)
          : settings.localShareAlertThreshold;
        const poolId = String(rec.poolId || rec.id || 'pool').trim();
        const poolTitle = String(rec.poolTitle || rec.title || poolId).trim();
        const accKey = String(rec.accountKey || 'default').trim().toLowerCase();
        const windowKey = rec.windowKey === 'weekly' ? 'weekly' : '5h';
        const cycleKey = normalizeCycleKey(rec.resetTime || rec.cycleKey || 'local-share');
        const slotKey = `${accKey}|${poolId}|${windowKey}|local_share_high`;

        const prevSlot = slotStates.get(slotKey);
        if (prevSlot && prevSlot.cycleKey !== cycleKey) {
          if (clearSlot(slotKey)) stateChanged = true;
        }
        if (slotStates.has(slotKey) && localUsed < threshold - hysteresisPercent) {
          if (clearSlot(slotKey)) stateChanged = true;
        }

        if (localUsed < threshold) {
          continue;
        }

        const severity = 'warning';
        const dedupKey = `${slotKey}|${severity}|${cycleKey}`;
        const totalUsed = Number.isFinite(Number(rec.lastTotalUsedPercent))
          ? Math.max(0, Math.min(100, Math.round(Number(rec.lastTotalUsedPercent))))
          : Math.round(localUsed);
        const alertPayload = {
          id: buildAlertId(slotKey, severity, cycleKey),
          kind: 'local_share_high',
          severity,
          accountId: String(rec.accountKey || 'default'),
          accountLabel: '',
          poolId,
          poolTitle,
          windowKey,
          remainingPercent: Math.max(0, 100 - totalUsed),
          usedPercent: Math.round(localUsed),
          threshold,
          resetTimeText: String(rec.resetTimeText || ''),
          countdownText: String(rec.countdownText || ''),
          channels,
          triggeredAt: nowMs,
          cycleKey
        };

        if (!triggeredDedupKeys.has(dedupKey)) {
          triggeredDedupKeys.add(dedupKey);
          trimSet(triggeredDedupKeys);
          slotStates.set(slotKey, { cycleKey, severity, threshold, dedupKey });
          if (!dismissedDedupKeys.has(dedupKey)) {
            emittedAlerts.push(alertPayload);
            activeAlertsBySlot.set(slotKey, { ...alertPayload, slotKey, dedupKey });
            stateChanged = true;
          }
        }
      }
    }

    return {
      emittedAlerts,
      activeAlerts: getActiveAlerts(),
      stateChanged
    };
  }

  function dismissAlert(alertId) {
    const id = String(alertId || '').trim();
    if (!id) return { dismissed: false, activeAlerts: getActiveAlerts() };
    let removed = false;
    for (const [slotKey, entry] of activeAlertsBySlot.entries()) {
      if (entry.id === id) {
        if (entry.dedupKey) {
          dismissedDedupKeys.add(entry.dedupKey);
          trimSet(dismissedDedupKeys);
        }
        activeAlertsBySlot.delete(slotKey);
        removed = true;
      }
    }
    return {
      dismissed: removed,
      activeAlerts: getActiveAlerts()
    };
  }

  return {
    evaluate,
    dismissAlert,
    getActiveAlerts,
    serialize,
    hydrate
  };
}

module.exports = {
  DEFAULT_WARN_THRESHOLD,
  DEFAULT_CRITICAL_THRESHOLD,
  DEFAULT_HYSTERESIS_PERCENT,
  normalizeAlertSettings,
  maskEmail,
  normalizeCycleKey,
  createQuotaAlertEngine
};
