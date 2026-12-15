// @ts-check
'use strict';

const { buildModelQuotaSnapshot, localizeQuotaSnapshot } = require('./quota-engine');

const VAULT_STATE_KEY = 'state:accounts.vault@1';
const STORAGE_ACCOUNT_SNAPSHOTS_FILE = 'account-snapshots.json';
const DEFAULT_CLI_PROFILE_ROOTS = '~/.agy-profiles';
const MAX_PROFILE_FETCH_CONCURRENCY = 2;
const INACTIVE_PROFILE_STALE_MS = 10 * 60 * 1000;

/** @param {unknown} raw */
function unwrapStateEntry(raw) {
  if (!raw || typeof raw !== 'object') return raw || null;
  return 'value' in raw ? /** @type {any} */ (raw).value : raw;
}

/** @param {unknown} raw */
function normalizeEmail(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase();
}

/** @param {unknown} raw */
function normalizeVaultState(raw) {
  const val = unwrapStateEntry(raw);
  if (!val || typeof val !== 'object') {
    return { accounts: [], activeSession: null };
  }
  const obj = /** @type {Record<string, any>} */ (val);
  const rawAccounts = Array.isArray(obj.accounts) ? obj.accounts : [];
  const accounts = [];
  for (const item of rawAccounts) {
    if (!item || typeof item !== 'object') continue;
    const email = normalizeEmail(item.email);
    const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : (email || null);
    if (!id && !email) continue;
    accounts.push({
      id: id || email,
      accountId: id || email,
      slotId: typeof item.slotId === 'string' ? item.slotId : null,
      email: email || null,
      label: typeof item.label === 'string' && item.label.trim() ? item.label.trim() : (email || id),
      tier: typeof item.tier === 'string' && item.tier.trim() ? item.tier.trim() : null,
      savedAt: typeof item.savedAt === 'number' && Number.isFinite(item.savedAt) ? item.savedAt : null,
      lastSwitchedAt: typeof item.lastSwitchedAt === 'number' && Number.isFinite(item.lastSwitchedAt) ? item.lastSwitchedAt : null,
      vaultExists: item.vaultExists !== false,
      isActive: item.isActive === true
    });
  }
  const activeRaw = obj.activeSession && typeof obj.activeSession === 'object' ? obj.activeSession : null;
  const activeSession = activeRaw
    ? {
        authenticated: activeRaw.authenticated === true,
        email: normalizeEmail(activeRaw.email) || null,
        tier: typeof activeRaw.tier === 'string' && activeRaw.tier.trim() ? activeRaw.tier.trim() : null
      }
    : null;
  return { accounts, activeSession };
}

/** @param {Record<string, any> | null | undefined} account */
function resolveAccountKey(account) {
  if (!account || typeof account !== 'object') return '';
  const email = normalizeEmail(account.email);
  if (email) return email;
  if (typeof account.accountId === 'string' && account.accountId.trim()) return account.accountId.trim();
  if (typeof account.id === 'string' && account.id.trim()) return account.id.trim();
  return '';
}

/** @param {unknown} raw */
function normalizeAccountBindings(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    const key = String(k || '').trim().toLowerCase();
    const val = typeof v === 'string' ? v.trim() : '';
    if (key && val) out[key] = val;
  }
  return out;
}

/** @param {unknown} raw */
function normalizeStoredAccountSnapshots(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { snapshots: {}, bindings: {} };
  }
  const obj = /** @type {Record<string, any>} */ (raw);
  const rawSnaps = obj.snapshots && typeof obj.snapshots === 'object' && !Array.isArray(obj.snapshots)
    ? obj.snapshots
    : {};
  const snapshots = {};
  for (const [k, snap] of Object.entries(rawSnaps)) {
    const key = String(k || '').trim().toLowerCase();
    if (!key || !snap || typeof snap !== 'object') continue;
    snapshots[key] = snap;
  }
  const bindings = normalizeAccountBindings(obj.bindings);
  return { snapshots, bindings };
}

/**
 * Check whether any quota bucket's resetTime in the snapshot has already passed.
 * @param {Record<string, any> | null | undefined} snapshot
 * @param {number} [nowMs]
 */
function hasSnapshotResetPassed(snapshot, nowMs = Date.now()) {
  if (!snapshot || typeof snapshot !== 'object') return false;
  const checkBucket = (b) => {
    if (!b || typeof b !== 'object') return false;
    const atMs = Number(b.resetAtMs);
    if (Number.isFinite(atMs) && atMs > 0) {
      return atMs <= nowMs;
    }
    const raw = b.resetTimeIso || b.resetTime || b.reset_time;
    if (typeof raw !== 'string' || !raw.trim()) return false;
    const ts = Date.parse(raw);
    return Number.isFinite(ts) && ts <= nowMs;
  };
  if (checkBucket(snapshot.gemini) || checkBucket(snapshot.claude)) return true;
  if (checkBucket(snapshot.geminiWindows?.fiveHour) || checkBucket(snapshot.geminiWindows?.weekly)) return true;
  if (checkBucket(snapshot.claudeWindows?.fiveHour) || checkBucket(snapshot.claudeWindows?.weekly)) return true;
  if (Array.isArray(snapshot.pools)) {
    for (const pool of snapshot.pools) {
      if (checkBucket(pool?.fiveHourBucket) || checkBucket(pool?.weeklyBucket)) return true;
      if (Array.isArray(pool?.buckets) && pool.buckets.some(checkBucket)) return true;
    }
  }
  return false;
}

/**
 * Strip non-serializable or sensitive fields before archiving an account snapshot.
 * @param {Record<string, any>} snapshot
 */
function sanitizeArchiveSnapshot(snapshot) {
  return {
    ok: snapshot.ok === true,
    locale: snapshot.locale || 'zh-CN',
    updatedAt: Number(snapshot.updatedAt) || Date.now(),
    source: snapshot.source || 'rpc',
    ultraSubTier: snapshot.ultraSubTier ?? null,
    quotaMultiplier: snapshot.quotaMultiplier ?? null,
    tightestFraction: snapshot.tightestFraction ?? null,
    tightestPercentText: snapshot.tightestPercentText ?? null,
    highestUsedPercentText: snapshot.highestUsedPercentText ?? null,
    gemini: snapshot.gemini ?? null,
    claude: snapshot.claude ?? null,
    geminiWindows: snapshot.geminiWindows ?? null,
    claudeWindows: snapshot.claudeWindows ?? null,
    pools: Array.isArray(snapshot.pools) ? snapshot.pools : []
  };
}

/**
 * @param {Record<string, any>} account
 * @param {Array<Record<string, any>>} discoveredProfiles
 * @param {Record<string, string>} bindings
 */
function matchProfileForAccount(account, discoveredProfiles = [], bindings = {}) {
  const key = resolveAccountKey(account);
  const idKey = typeof account.id === 'string' ? account.id.trim().toLowerCase() : '';
  const boundName = bindings[key] || (idKey ? bindings[idKey] : '') || '';
  if (boundName) {
    const bound = discoveredProfiles.find(
      (p) => p.name === boundName || p.path === boundName || p.name.toLowerCase() === boundName.toLowerCase()
    );
    if (bound) return bound;
  }
  const email = normalizeEmail(account.email);
  if (email) {
    const byEmail = discoveredProfiles.find(
      (p) => p.inferredEmail === email || p.name.toLowerCase() === email
    );
    if (byEmail) return byEmail;
  }
  return null;
}

/**
 * @param {Record<string, any>} entry
 * @param {string} targetLocale
 * @param {number} nowMs
 */
function localizeAccountEntry(entry, targetLocale, nowMs = Date.now()) {
  if (!entry || typeof entry !== 'object') return entry;
  if (!Array.isArray(entry.pools) || entry.pools.length === 0) {
    return entry;
  }
  const localized = localizeQuotaSnapshot(
    {
      ok: true,
      locale: entry.locale || 'zh-CN',
      updatedAt: entry.updatedAt || nowMs,
      ultraSubTier: entry.ultraSubTier ?? null,
      quotaMultiplier: entry.quotaMultiplier ?? null,
      tightestFraction: entry.tightestFraction ?? null,
      gemini: entry.gemini ?? null,
      claude: entry.claude ?? null,
      geminiWindows: entry.geminiWindows ?? null,
      claudeWindows: entry.claudeWindows ?? null,
      pools: entry.pools
    },
    targetLocale,
    nowMs
  );
  return {
    ...entry,
    locale: localized.locale,
    tightestFraction: localized.tightestFraction,
    tightestPercentText: localized.tightestPercentText,
    highestUsedPercentText: localized.highestUsedPercentText,
    gemini: localized.gemini,
    claude: localized.claude,
    geminiWindows: localized.geminiWindows,
    claudeWindows: localized.claudeWindows,
    pools: localized.pools
  };
}

/**
 * Build normalized multi-account entries for state:quota.snapshot@1.accounts.
 * @param {Record<string, any>} params
 */
function buildMultiAccountEntries({
  vaultState = { accounts: [], activeSession: null },
  discoveredProfiles = [],
  bindings = {},
  storedSnapshots = {},
  profileResults = new Map(),
  profileBackoffs = new Map(),
  activeSnapshot = null,
  locale = 'zh-CN',
  nowMs = Date.now(),
  showAllVaultAccounts = true
} = {}) {
  const vaultAccounts = Array.isArray(vaultState?.accounts) ? vaultState.accounts : [];
  const activeEmail = normalizeEmail(vaultState?.activeSession?.email);
  const matchedProfileNames = new Set();
  const entries = [];

  const activeSnapValid = Boolean(activeSnapshot && activeSnapshot.ok === true && Array.isArray(activeSnapshot.pools));
  const localizedActive = activeSnapValid
    ? (activeSnapshot.locale === locale ? activeSnapshot : localizeQuotaSnapshot(activeSnapshot, locale, nowMs))
    : null;

  const accountsToProcess = showAllVaultAccounts
    ? vaultAccounts
    : vaultAccounts.filter((acc) => acc.isActive || (activeEmail && normalizeEmail(acc.email) === activeEmail));

  for (const acc of accountsToProcess) {
    const key = resolveAccountKey(acc);
    const email = normalizeEmail(acc.email);
    const isActive = Boolean(acc.isActive || (activeEmail && email && email === activeEmail));
    const matchedProfile = matchProfileForAccount(acc, discoveredProfiles, bindings);
    if (matchedProfile) {
      matchedProfileNames.add(matchedProfile.name);
    }

    if (isActive) {
      const snap = localizedActive || (storedSnapshots[key] ? localizeAccountEntry(storedSnapshots[key], locale, nowMs) : null);
      entries.push({
        accountId: acc.accountId || acc.id,
        email: acc.email || activeEmail || null,
        label: acc.label || acc.email || acc.id,
        tier: acc.tier || vaultState?.activeSession?.tier || null,
        isActive: true,
        source: localizedActive ? 'rpc' : (snap ? 'cached' : 'none'),
        ...(matchedProfile ? { profileName: matchedProfile.name } : {}),
        updatedAt: snap?.updatedAt ?? null,
        stale: !localizedActive && Boolean(snap),
        resetPassed: snap ? hasSnapshotResetPassed(snap, nowMs) : false,
        backoff: activeSnapshot?.backoff || null,
        pools: Array.isArray(snap?.pools) ? snap.pools : [],
        gemini: snap?.gemini ?? null,
        claude: snap?.claude ?? null,
        geminiWindows: snap?.geminiWindows ?? null,
        claudeWindows: snap?.claudeWindows ?? null,
        ultraSubTier: snap?.ultraSubTier ?? null,
        quotaMultiplier: snap?.quotaMultiplier ?? null,
        tightestFraction: snap?.tightestFraction ?? null,
        locale
      });
      continue;
    }

    const profileName = matchedProfile?.name || null;
    const liveRes = profileName ? profileResults.get(profileName) : null;
    const profBackoff = profileName ? profileBackoffs.get(profileName) : null;
    const activeBackoff = profBackoff && nowMs < Number(profBackoff.backoffUntilMs)
      ? {
          active: true,
          statusCode: profBackoff.statusCode,
          reason: profBackoff.reason,
          backoffUntilMs: profBackoff.backoffUntilMs,
          retryAfterMs: Math.max(0, Number(profBackoff.backoffUntilMs) - nowMs),
          message: profBackoff.message || ''
        }
      : null;

    if (liveRes && liveRes.ok && liveRes.quotaSummaryRes) {
      const built = buildModelQuotaSnapshot({
        quotaSummaryRes: liveRes.quotaSummaryRes,
        nowMs: liveRes.updatedAt || nowMs,
        locale
      });
      entries.push({
        accountId: acc.accountId || acc.id,
        email: acc.email || null,
        label: acc.label || acc.email || acc.id,
        tier: acc.tier || null,
        isActive: false,
        source: 'cli-profile',
        profileName,
        updatedAt: liveRes.updatedAt || nowMs,
        stale: false,
        resetPassed: hasSnapshotResetPassed(built, nowMs),
        backoff: activeBackoff,
        pools: built.pools,
        gemini: built.gemini,
        claude: built.claude,
        geminiWindows: built.geminiWindows,
        claudeWindows: built.claudeWindows,
        ultraSubTier: built.ultraSubTier ?? null,
        quotaMultiplier: built.quotaMultiplier ?? null,
        tightestFraction: built.tightestFraction ?? null,
        locale
      });
      continue;
    }

    const cached = storedSnapshots[key] || (profileName ? storedSnapshots[`profile:${profileName.toLowerCase()}`] : null);
    if (cached && Array.isArray(cached.pools) && cached.pools.length > 0) {
      const locCached = localizeAccountEntry(cached, locale, nowMs);
      const updatedAt = Number(locCached.updatedAt) || null;
      const stale = updatedAt !== null ? (nowMs - updatedAt > INACTIVE_PROFILE_STALE_MS) : true;
      entries.push({
        accountId: acc.accountId || acc.id,
        email: acc.email || null,
        label: acc.label || acc.email || acc.id,
        tier: acc.tier || null,
        isActive: false,
        source: 'cached',
        ...(profileName ? { profileName } : {}),
        updatedAt,
        stale,
        resetPassed: hasSnapshotResetPassed(locCached, nowMs),
        backoff: activeBackoff,
        pools: locCached.pools,
        gemini: locCached.gemini ?? null,
        claude: locCached.claude ?? null,
        geminiWindows: locCached.geminiWindows ?? null,
        claudeWindows: locCached.claudeWindows ?? null,
        ultraSubTier: locCached.ultraSubTier ?? null,
        quotaMultiplier: locCached.quotaMultiplier ?? null,
        tightestFraction: locCached.tightestFraction ?? null,
        locale
      });
      continue;
    }

    entries.push({
      accountId: acc.accountId || acc.id,
      email: acc.email || null,
      label: acc.label || acc.email || acc.id,
      tier: acc.tier || null,
      isActive: false,
      source: 'none',
      ...(profileName ? { profileName } : {}),
      updatedAt: null,
      stale: false,
      resetPassed: false,
      backoff: activeBackoff,
      pools: [],
      gemini: null,
      claude: null,
      geminiWindows: null,
      claudeWindows: null,
      ultraSubTier: null,
      quotaMultiplier: null,
      tightestFraction: null,
      locale
    });
  }

  // Include unlinked CLI profiles with credentials so users can inspect them even without Vault entries
  for (const prof of discoveredProfiles) {
    if (!prof.hasCredentials) continue;
    if (matchedProfileNames.has(prof.name)) continue;
    const profKey = `profile:${prof.name.toLowerCase()}`;
    const liveRes = profileResults.get(prof.name);
    const profBackoff = profileBackoffs.get(prof.name);
    const activeBackoff = profBackoff && nowMs < Number(profBackoff.backoffUntilMs)
      ? {
          active: true,
          statusCode: profBackoff.statusCode,
          reason: profBackoff.reason,
          backoffUntilMs: profBackoff.backoffUntilMs,
          retryAfterMs: Math.max(0, Number(profBackoff.backoffUntilMs) - nowMs),
          message: profBackoff.message || ''
        }
      : null;

    if (liveRes && liveRes.ok && liveRes.quotaSummaryRes) {
      const built = buildModelQuotaSnapshot({
        quotaSummaryRes: liveRes.quotaSummaryRes,
        nowMs: liveRes.updatedAt || nowMs,
        locale
      });
      entries.push({
        accountId: profKey,
        email: prof.inferredEmail || null,
        label: prof.name,
        tier: null,
        isActive: false,
        source: 'cli-profile',
        profileName: prof.name,
        unlinkedProfile: true,
        updatedAt: liveRes.updatedAt || nowMs,
        stale: false,
        resetPassed: hasSnapshotResetPassed(built, nowMs),
        backoff: activeBackoff,
        pools: built.pools,
        gemini: built.gemini,
        claude: built.claude,
        geminiWindows: built.geminiWindows,
        claudeWindows: built.claudeWindows,
        ultraSubTier: built.ultraSubTier ?? null,
        quotaMultiplier: built.quotaMultiplier ?? null,
        tightestFraction: built.tightestFraction ?? null,
        locale
      });
    } else {
      const cached = storedSnapshots[profKey] || (prof.inferredEmail ? storedSnapshots[prof.inferredEmail] : null);
      const locCached = cached ? localizeAccountEntry(cached, locale, nowMs) : null;
      entries.push({
        accountId: profKey,
        email: prof.inferredEmail || null,
        label: prof.name,
        tier: null,
        isActive: false,
        source: locCached && locCached.pools?.length ? 'cached' : 'none',
        profileName: prof.name,
        unlinkedProfile: true,
        updatedAt: locCached?.updatedAt ?? null,
        stale: Boolean(locCached?.updatedAt),
        resetPassed: locCached ? hasSnapshotResetPassed(locCached, nowMs) : false,
        backoff: activeBackoff,
        pools: Array.isArray(locCached?.pools) ? locCached.pools : [],
        gemini: locCached?.gemini ?? null,
        claude: locCached?.claude ?? null,
        geminiWindows: locCached?.geminiWindows ?? null,
        claudeWindows: locCached?.claudeWindows ?? null,
        ultraSubTier: locCached?.ultraSubTier ?? null,
        quotaMultiplier: locCached?.quotaMultiplier ?? null,
        tightestFraction: locCached?.tightestFraction ?? null,
        locale
      });
    }
  }

  return entries;
}

/**
 * Run async worker over items with bounded concurrency (default <= 2).
 * @template T, R
 * @param {T[]} items
 * @param {number} concurrency
 * @param {(item: T, index: number) => Promise<R>} worker
 * @returns {Promise<R[]>}
 */
async function runWithConcurrency(items, concurrency, worker) {
  const limit = Math.max(1, Math.min(MAX_PROFILE_FETCH_CONCURRENCY, Number(concurrency) || MAX_PROFILE_FETCH_CONCURRENCY));
  const results = new Array(items.length);
  let cursor = 0;

  async function next() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => next());
  await Promise.all(workers);
  return results;
}

module.exports = {
  VAULT_STATE_KEY,
  STORAGE_ACCOUNT_SNAPSHOTS_FILE,
  DEFAULT_CLI_PROFILE_ROOTS,
  MAX_PROFILE_FETCH_CONCURRENCY,
  INACTIVE_PROFILE_STALE_MS,
  unwrapStateEntry,
  normalizeEmail,
  normalizeVaultState,
  resolveAccountKey,
  normalizeAccountBindings,
  normalizeStoredAccountSnapshots,
  hasSnapshotResetPassed,
  sanitizeArchiveSnapshot,
  matchProfileForAccount,
  localizeAccountEntry,
  buildMultiAccountEntries,
  runWithConcurrency
};
