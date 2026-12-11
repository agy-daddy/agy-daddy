// @ts-check
'use strict';

const SSH_USAGE_VERSION = 1;
const DEFAULT_SSH_FILENAME = 'ssh-daily-usage.json';

function clampNonNeg(val) {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function sanitizeHostId(rawHost, fallback = 'ssh-remote') {
  const s = String(rawHost || '').trim();
  if (!s) return fallback;
  return s.replace(/[^\w.:@-]+/g, '-').replace(/^-+|-+$/g, '') || fallback;
}

function extractSshHostFromWindowLabel(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  // Match VS Code / Antigravity title suffix or indicator: [SSH: my-host] or SSH: my-host
  const titleMatch = text.match(/\[SSH:\s*([^\]]+)\]/i);
  if (titleMatch && titleMatch[1]) {
    return titleMatch[1].trim();
  }
  const authorityMatch = text.match(/ssh-remote\+([^\s/\\]+)/i);
  if (authorityMatch && authorityMatch[1]) {
    return authorityMatch[1].trim();
  }
  const labelMatch = text.match(/^SSH:\s*(.+)$/i);
  if (labelMatch && labelMatch[1]) {
    return labelMatch[1].trim();
  }
  return null;
}

function normalizeDateKey(rawDate, fallbackTs = null) {
  if (typeof rawDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(rawDate.trim())) {
    const d = rawDate.trim().slice(0, 10);
    const [y, m, day] = d.split('-').map(Number);
    const dt = new Date(y, m - 1, day);
    if (dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === day) {
      return d;
    }
  }
  if (Number.isFinite(Number(fallbackTs)) && Number(fallbackTs) > 0) {
    const dt = new Date(Number(fallbackTs));
    if (Number.isFinite(dt.getTime())) {
      const y = dt.getFullYear();
      const m = String(dt.getMonth() + 1).padStart(2, '0');
      const day = String(dt.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    }
  }
  return null;
}

function dateKeyToMiddayTs(dateStr) {
  const parts = String(dateStr || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return 0;
  return new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0, 0).getTime();
}

function normalizeByModelMap(rawByModel) {
  const out = {};
  if (!rawByModel || typeof rawByModel !== 'object') return out;
  for (const [modelKey, stat] of Object.entries(rawByModel)) {
    const mk = String(modelKey || '').trim() || 'unknown';
    if (!stat || typeof stat !== 'object') continue;
    const inputTokens = clampNonNeg(stat.inputTokens ?? stat.input);
    const cacheReadTokens = clampNonNeg(stat.cacheReadTokens ?? stat.cacheTokens);
    const outputTokens = clampNonNeg(stat.outputTokens ?? stat.output);
    const explicitTotal = clampNonNeg(stat.tokens ?? stat.totalTokens);
    const sumParts = inputTokens + cacheReadTokens + outputTokens;
    const totalTokens = sumParts > 0 ? sumParts : explicitTotal;
    if (totalTokens <= 0 && clampNonNeg(stat.calls) <= 0) continue;
    out[mk] = {
      inputTokens: sumParts > 0 ? inputTokens : totalTokens,
      cacheReadTokens,
      outputTokens,
      tokens: totalTokens,
      calls: Math.max(1, Math.round(clampNonNeg(stat.calls || 1))),
      costUSD: Number(clampNonNeg(stat.costUSD).toFixed(6)),
      isPriced: stat.isPriced !== false && clampNonNeg(stat.costUSD) > 0
    };
  }
  return out;
}

/**
 * @param {Record<string, any>} [raw]
 * @param {Record<string, any>} [fallbackHostMeta]
 */
function normalizeDailySnapshot(raw = {}, fallbackHostMeta = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const date = normalizeDateKey(raw.date, raw.timestamp || raw.updatedAt);
  if (!date) return null;

  const rawHost = raw.hostId || raw.host || raw.remoteHost || fallbackHostMeta.hostId || fallbackHostMeta.hostLabel || 'ssh-remote';
  const hostId = sanitizeHostId(rawHost);
  const hostLabel = String(raw.hostLabel || raw.host || fallbackHostMeta.hostLabel || hostId).trim() || hostId;

  const inputTokens = clampNonNeg(raw.inputTokens ?? raw.input);
  const cacheReadTokens = clampNonNeg(raw.cacheReadTokens ?? raw.cacheTokens);
  const outputTokens = clampNonNeg(raw.outputTokens ?? raw.output);
  const sumParts = inputTokens + cacheReadTokens + outputTokens;
  const explicitTotal = clampNonNeg(raw.totalTokens ?? raw.tokens);
  const totalTokens = sumParts > 0 ? sumParts : explicitTotal;
  const callsCount = Math.max(0, Math.round(clampNonNeg(raw.callsCount ?? raw.calls)));
  const costUSD = Number(clampNonNeg(raw.costUSD).toFixed(6));
  const byModel = normalizeByModelMap(raw.byModel);

  if (totalTokens <= 0 && callsCount <= 0 && Object.keys(byModel).length === 0) {
    return null;
  }

  return {
    date,
    hostId,
    hostLabel,
    inputTokens: sumParts > 0 ? inputTokens : totalTokens,
    cacheReadTokens,
    outputTokens,
    totalTokens,
    callsCount: callsCount > 0 ? callsCount : 1,
    costUSD,
    byModel,
    updatedAt: Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : Date.now()
  };
}

function dailySnapshotsEqual(a, b) {
  if (!a || !b) return false;
  return (
    a.date === b.date &&
    a.hostId === b.hostId &&
    a.hostLabel === b.hostLabel &&
    a.inputTokens === b.inputTokens &&
    a.cacheReadTokens === b.cacheReadTokens &&
    a.outputTokens === b.outputTokens &&
    a.totalTokens === b.totalTokens &&
    a.callsCount === b.callsCount &&
    a.costUSD === b.costUSD &&
    JSON.stringify(a.byModel || {}) === JSON.stringify(b.byModel || {})
  );
}

class SshUsageStore {
  constructor(storage, filename = DEFAULT_SSH_FILENAME) {
    this.storage = storage;
    this.filename = filename;
    this.state = {
      version: SSH_USAGE_VERSION,
      updatedAt: null,
      hosts: {}
    };
    this.corrupted = false;
    this.revision = 0;
  }

  load() {
    const res = this.storage.readJson(this.filename, null);
    if (!res.ok) {
      this.corrupted = true;
      this.state = { version: SSH_USAGE_VERSION, updatedAt: null, hosts: {} };
      return { ok: false, corrupted: true };
    }
    if (!res.data || typeof res.data !== 'object') {
      this.corrupted = false;
      this.state = { version: SSH_USAGE_VERSION, updatedAt: null, hosts: {} };
      return { ok: true, corrupted: false };
    }
    const hosts = {};
    const rawHosts = res.data.hosts && typeof res.data.hosts === 'object' ? res.data.hosts : {};
    for (const [hostKey, hostEntry] of Object.entries(rawHosts)) {
      if (!hostEntry || typeof hostEntry !== 'object') continue;
      const hostId = sanitizeHostId(hostEntry.hostId || hostKey);
      const hostLabel = String(hostEntry.hostLabel || hostId).trim() || hostId;
      const days = {};
      const rawDays = hostEntry.days && typeof hostEntry.days === 'object' ? hostEntry.days : {};
      for (const [dKey, dayObj] of Object.entries(rawDays)) {
        const norm = normalizeDailySnapshot({ ...dayObj, date: dayObj?.date || dKey, hostId, hostLabel });
        if (norm) days[norm.date] = norm;
      }
      if (Object.keys(days).length > 0) {
        hosts[hostId] = {
          hostId,
          hostLabel,
          lastSyncedAt: Number.isFinite(Number(hostEntry.lastSyncedAt)) ? Number(hostEntry.lastSyncedAt) : null,
          days
        };
      }
    }
    this.corrupted = false;
    this.state = {
      version: SSH_USAGE_VERSION,
      updatedAt: Number.isFinite(Number(res.data.updatedAt)) ? Number(res.data.updatedAt) : null,
      hosts
    };
    return { ok: true, corrupted: false };
  }

  flush() {
    this.storage.writeJson(this.filename, this.state);
  }

  upsertDailySnapshots(snapshots = [], meta = {}) {
    const list = Array.isArray(snapshots) ? snapshots : (snapshots ? [snapshots] : []);
    const nowMs = Number.isFinite(Number(meta.syncedAt)) ? Number(meta.syncedAt) : Date.now();
    let changed = false;
    let updatedCount = 0;

    for (const raw of list) {
      const norm = normalizeDailySnapshot(raw, meta);
      if (!norm) continue;
      if (!this.state.hosts[norm.hostId]) {
        this.state.hosts[norm.hostId] = {
          hostId: norm.hostId,
          hostLabel: norm.hostLabel,
          lastSyncedAt: nowMs,
          days: {}
        };
        changed = true;
      }
      const hostBucket = this.state.hosts[norm.hostId];
      if (norm.hostLabel && hostBucket.hostLabel !== norm.hostLabel) {
        hostBucket.hostLabel = norm.hostLabel;
        changed = true;
      }
      const prev = hostBucket.days[norm.date];
      if (!dailySnapshotsEqual(prev, norm)) {
        hostBucket.days[norm.date] = norm;
        changed = true;
        updatedCount += 1;
      }
      hostBucket.lastSyncedAt = nowMs;
    }

    if (changed) {
      this.state.updatedAt = nowMs;
      this.revision += 1;
      this.flush();
    } else if (list.length > 0 && meta.touchSyncTimestamp) {
      this.state.updatedAt = nowMs;
      this.flush();
    }

    return { ok: true, changed, updatedCount, revision: this.revision };
  }

  ingestSshCalls(calls = [], meta = {}) {
    const list = Array.isArray(calls) ? calls : [];
    const grouped = new Map();

    for (const c of list) {
      if (!c || typeof c !== 'object') continue;
      const date = normalizeDateKey(c.date, c.timestamp);
      if (!date) continue;
      const hostId = sanitizeHostId(c.hostId || c.remoteHost || meta.hostId || meta.hostLabel || 'ssh-remote');
      const hostLabel = String(c.hostLabel || c.remoteHost || meta.hostLabel || hostId).trim() || hostId;
      const key = `${hostId}#${date}`;
      const inTok = clampNonNeg(c.inputTokens ?? c.input);
      const cacheTok = clampNonNeg(c.cacheReadTokens ?? c.cacheTokens);
      const outTok = clampNonNeg(c.outputTokens ?? c.output);
      const sumParts = inTok + cacheTok + outTok;
      const totTok = sumParts > 0 ? sumParts : clampNonNeg(c.totalTokens);
      if (totTok <= 0) continue;

      if (!grouped.has(key)) {
        grouped.set(key, {
          date,
          hostId,
          hostLabel,
          inputTokens: 0,
          cacheReadTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
          callsCount: 0,
          byModel: {}
        });
      }
      const g = grouped.get(key);
      g.inputTokens += (sumParts > 0 ? inTok : totTok);
      g.cacheReadTokens += cacheTok;
      g.outputTokens += outTok;
      g.totalTokens += totTok;
      g.callsCount += 1;

      const mk = String(c.model || c.modelId || c.modelKey || 'unknown').trim() || 'unknown';
      if (!g.byModel[mk]) {
        g.byModel[mk] = { inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, tokens: 0, calls: 0 };
      }
      g.byModel[mk].inputTokens += (sumParts > 0 ? inTok : totTok);
      g.byModel[mk].cacheReadTokens += cacheTok;
      g.byModel[mk].outputTokens += outTok;
      g.byModel[mk].tokens += totTok;
      g.byModel[mk].calls += 1;
    }

    if (grouped.size === 0) {
      return { ok: true, changed: false, updatedCount: 0, revision: this.revision };
    }

    // Merge with any existing day totals for the same (hostId, date) only if additive mode is requested,
    // otherwise upsertDailySnapshots replaces the day's read-only snapshot idempotently.
    const snapshots = [];
    for (const g of grouped.values()) {
      if (meta.mergeExisting) {
        const existing = this.state.hosts[g.hostId]?.days?.[g.date];
        if (existing) {
          g.inputTokens += existing.inputTokens;
          g.cacheReadTokens += existing.cacheReadTokens;
          g.outputTokens += existing.outputTokens;
          g.totalTokens += existing.totalTokens;
          g.callsCount += existing.callsCount;
          for (const [mk, mStat] of Object.entries(existing.byModel || {})) {
            if (!g.byModel[mk]) {
              g.byModel[mk] = { ...mStat };
            } else {
              g.byModel[mk].inputTokens += mStat.inputTokens || 0;
              g.byModel[mk].cacheReadTokens += mStat.cacheReadTokens || 0;
              g.byModel[mk].outputTokens += mStat.outputTokens || 0;
              g.byModel[mk].tokens += mStat.tokens || 0;
              g.byModel[mk].calls += mStat.calls || 0;
            }
          }
        }
      }
      snapshots.push(g);
    }

    return this.upsertDailySnapshots(snapshots, meta);
  }

  toVirtualCalls() {
    const out = [];
    for (const hostEntry of Object.values(this.state.hosts || {})) {
      if (!hostEntry || typeof hostEntry !== 'object') continue;
      for (const day of Object.values(hostEntry.days || {})) {
        if (!day || typeof day !== 'object') continue;
        const ts = dateKeyToMiddayTs(day.date);
        const modelEntries = Object.entries(day.byModel || {});
        if (modelEntries.length > 0) {
          for (const [model, stat] of modelEntries) {
            out.push({
              id: `ssh:${day.hostId}:${day.date}:${model}`,
              source: 'ssh',
              aggregated: true,
              hostId: day.hostId,
              hostLabel: day.hostLabel,
              date: day.date,
              timestamp: ts,
              model,
              inputTokens: clampNonNeg(stat.inputTokens),
              cacheReadTokens: clampNonNeg(stat.cacheReadTokens),
              outputTokens: clampNonNeg(stat.outputTokens),
              totalTokens: clampNonNeg(stat.tokens),
              callsCount: Math.max(1, Math.round(clampNonNeg(stat.calls || 1)))
            });
          }
        } else {
          out.push({
            id: `ssh:${day.hostId}:${day.date}`,
            source: 'ssh',
            aggregated: true,
            hostId: day.hostId,
            hostLabel: day.hostLabel,
            date: day.date,
            timestamp: ts,
            model: 'unknown',
            inputTokens: clampNonNeg(day.inputTokens),
            cacheReadTokens: clampNonNeg(day.cacheReadTokens),
            outputTokens: clampNonNeg(day.outputTokens),
            totalTokens: clampNonNeg(day.totalTokens),
            callsCount: Math.max(1, Math.round(clampNonNeg(day.callsCount || 1)))
          });
        }
      }
    }
    return out;
  }

  getStatus() {
    const hosts = [];
    let totalTokens = 0;
    let totalDays = 0;
    for (const hostEntry of Object.values(this.state.hosts || {})) {
      if (!hostEntry || typeof hostEntry !== 'object') continue;
      const dayList = Object.values(hostEntry.days || {});
      if (dayList.length === 0) continue;
      let hostTokens = 0;
      for (const d of dayList) {
        hostTokens += clampNonNeg(d.totalTokens);
      }
      totalTokens += hostTokens;
      totalDays += dayList.length;
      hosts.push({
        hostId: hostEntry.hostId,
        hostLabel: hostEntry.hostLabel,
        lastSyncedAt: hostEntry.lastSyncedAt || this.state.updatedAt || null,
        daysCount: dayList.length,
        totalTokens: hostTokens
      });
    }
    return {
      hasRecords: totalDays > 0,
      corrupted: this.corrupted,
      totalTokens,
      totalDays,
      hostsCount: hosts.length,
      hosts,
      lastSyncedAt: this.state.updatedAt || null
    };
  }
}

module.exports = {
  SSH_USAGE_VERSION,
  DEFAULT_SSH_FILENAME,
  sanitizeHostId,
  extractSshHostFromWindowLabel,
  normalizeDateKey,
  normalizeDailySnapshot,
  SshUsageStore
};
