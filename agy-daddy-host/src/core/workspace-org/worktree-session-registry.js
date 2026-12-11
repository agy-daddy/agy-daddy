// @ts-check
'use strict';

const os = require('node:os');
const path = require('node:path');
const {
  isPlainObject,
  normalizeLocalPath,
  canonicalizePath,
  canonicalKey,
  matchWorktreeByLongestPrefix
} = require('./path-canonicalizer');
const { normalizeForkedFrom } = require('./worktree-discovery');

const WORKTREE_SESSION_BUS_TOPICS = Object.freeze({
  STATE: 'state:host.worktree-sessions@1',
  CHANGED: 'host:worktree-sessions-changed@1'
});

const WORKTREE_EXPOSURE_MODES = Object.freeze(['all', 'whitelist', 'blacklist']);
const VALID_EXPOSURE_MODES = new Set(WORKTREE_EXPOSURE_MODES);

const WORKTREE_SESSION_STATUS_PRIORITY = Object.freeze({
  needs_approval: 5,
  running: 4,
  error: 3,
  done: 2,
  idle: 1
});

const DEFAULT_WORKTREE_EXPOSURE_CONFIG = Object.freeze({
  enabled: true,
  mode: 'all',
  includePaths: Object.freeze([]),
  excludePaths: Object.freeze([])
});

const HOST_BUS_SOURCE_ID = 'agy-daddy.host';
const WINDOWS_DRIVE_PREFIX_RE = /^[A-Za-z]:\//;
const DEFAULT_REFRESH_DEBOUNCE_MS = 50;
const DEFAULT_MIN_PROBE_INTERVAL_MS = 1000;

function cloneJson(value) {
  if (value === null || value === undefined) return value;
  if (typeof structuredClone === 'function') {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value));
}

function normalizePathFilterList(raw) {
  const items = Array.isArray(raw)
    ? raw
    : (typeof raw === 'string' ? raw.split(/[;\r\n]+/) : []);
  const out = [];
  const seen = new Set();
  for (const item of items) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || trimmed.includes('\0') || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function normalizeWorktreeExposureConfig(raw = {}, base = DEFAULT_WORKTREE_EXPOSURE_CONFIG) {
  const srcBase = isPlainObject(base) ? base : DEFAULT_WORKTREE_EXPOSURE_CONFIG;
  const srcRaw = isPlainObject(raw) ? raw : {};

  const enabled = srcRaw.enabled !== undefined
    ? Boolean(srcRaw.enabled)
    : (srcBase.enabled !== undefined ? Boolean(srcBase.enabled) : true);

  const candidateMode = typeof srcRaw.mode === 'string' ? srcRaw.mode.trim().toLowerCase() : '';
  const baseMode = typeof srcBase.mode === 'string' ? srcBase.mode.trim().toLowerCase() : '';
  const mode = VALID_EXPOSURE_MODES.has(candidateMode)
    ? candidateMode
    : (VALID_EXPOSURE_MODES.has(baseMode) ? baseMode : 'all');

  const includePaths = srcRaw.includePaths !== undefined
    ? normalizePathFilterList(srcRaw.includePaths)
    : normalizePathFilterList(srcBase.includePaths);

  const excludePaths = srcRaw.excludePaths !== undefined
    ? normalizePathFilterList(srcRaw.excludePaths)
    : normalizePathFilterList(srcBase.excludePaths);

  return {
    enabled,
    mode,
    includePaths,
    excludePaths
  };
}

function makePathFilterKey(rawPath, { caseInsensitive = (process.platform === 'darwin' || process.platform === 'win32') } = {}) {
  const slashed = String(rawPath || '').trim().replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  if (!slashed) return '';
  let trimmed = slashed;
  if (trimmed.length > 1 && !/^[A-Za-z]:\/$/.test(trimmed)) {
    trimmed = trimmed.replace(/\/+$/, '');
  }
  if (WINDOWS_DRIVE_PREFIX_RE.test(trimmed)) {
    trimmed = trimmed[0].toLowerCase() + trimmed.slice(1);
    return trimmed.toLowerCase();
  }
  return caseInsensitive ? trimmed.toLowerCase() : trimmed;
}

function globKeyToRegExp(key) {
  const body = key.length > 1 && key.endsWith('/') ? key.slice(0, -1) : (key === '/' ? '' : key);
  let src = '';
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (ch === '*') {
      if (body[i + 1] === '*') {
        src += '.*';
        i += 1;
      } else {
        src += '[^/]*';
      }
    } else if (ch === '?') {
      src += '[^/]';
    } else {
      src += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${src}(?:/.*)?$`);
}

function compileExposureFilterRules(raw, {
  homeDir = '',
  caseInsensitive = (process.platform === 'darwin' || process.platform === 'win32'),
  platform = process.platform
} = {}) {
  const resolvedHome = (typeof homeDir === 'string' && homeDir.trim()) ? homeDir.trim() : os.homedir();
  const rules = [];
  const seenKeys = new Set();

  const addKey = (key) => {
    if (!key || seenKeys.has(key)) return;
    seenKeys.add(key);
    rules.push(globKeyToRegExp(key));
  };

  for (const entry of normalizePathFilterList(raw)) {
    let expanded = entry;
    if (expanded === '~' || /^~[\\/]/.test(expanded)) {
      expanded = resolvedHome + expanded.slice(1);
    }
    const slashed = expanded.replace(/\\/g, '/');
    const isWindowsDrive = WINDOWS_DRIVE_PREFIX_RE.test(slashed);
    const isUncPath = /^\/\/[^/]+\/[^/]+/.test(slashed);
    const isPosixAbsolute = slashed.startsWith('/');
    const isAbsoluteLike = isPosixAbsolute || isWindowsDrive || isUncPath;
    if (!isAbsoluteLike && !slashed.startsWith('*')) continue;

    addKey(makePathFilterKey(slashed, { caseInsensitive }));
    if (!isAbsoluteLike) continue;

    const isNativeAbsolute = platform === 'win32'
      ? (isWindowsDrive || isUncPath)
      : (isPosixAbsolute && !isWindowsDrive);
    if (!isNativeAbsolute) continue;

    const segments = slashed.split('/');
    const wildcardIdx = segments.findIndex((seg) => /[*?]/.test(seg));
    let literalPrefix = wildcardIdx < 0 ? slashed : segments.slice(0, wildcardIdx).join('/');
    if (/^[A-Za-z]:$/.test(literalPrefix)) {
      literalPrefix += '/';
    }
    if (!literalPrefix) continue;

    const norm = normalizeLocalPath(literalPrefix);
    const realPrefix = norm ? (canonicalizePath(norm) || norm) : '';
    if (!realPrefix) continue;

    const suffix = wildcardIdx < 0 ? '' : `/${segments.slice(wildcardIdx).join('/')}`;
    const realSlashed = realPrefix.replace(/\\/g, '/');
    const trimmedReal = (realSlashed.length > 1 && !/^[A-Za-z]:\/$/.test(realSlashed))
      ? realSlashed.replace(/\/+$/, '')
      : realSlashed;
    const combined = suffix
      ? (trimmedReal.endsWith('/') ? `${trimmedReal}${suffix.slice(1)}` : `${trimmedReal}${suffix}`)
      : trimmedReal;
    addKey(makePathFilterKey(combined, { caseInsensitive }));
  }

  return rules;
}

function matchesExposureFilterRules(rules, candidatePaths, {
  caseInsensitive = (process.platform === 'darwin' || process.platform === 'win32')
} = {}) {
  if (!Array.isArray(rules) || rules.length === 0) return false;
  for (const candidate of candidatePaths) {
    if (!candidate) continue;
    const key = makePathFilterKey(candidate, { caseInsensitive });
    if (key && rules.some((re) => re.test(key))) return true;
    const canon = canonicalizePath(candidate);
    if (canon && canon !== candidate) {
      const canonKey = makePathFilterKey(canon, { caseInsensitive });
      if (canonKey && rules.some((re) => re.test(canonKey))) return true;
    }
  }
  return false;
}

function isWorktreeExposed(worktreePath, exposureConfig, {
  homeDir = '',
  caseInsensitive = (process.platform === 'darwin' || process.platform === 'win32'),
  platform = process.platform,
  compiledRules = null
} = {}) {
  const cfg = normalizeWorktreeExposureConfig(exposureConfig);
  if (!cfg.enabled) return false;
  if (cfg.mode === 'all') return true;

  const candidates = [worktreePath];
  if (cfg.mode === 'whitelist') {
    const rules = compiledRules?.includeRules || compileExposureFilterRules(cfg.includePaths, { homeDir, caseInsensitive, platform });
    return matchesExposureFilterRules(rules, candidates, { caseInsensitive });
  }
  if (cfg.mode === 'blacklist') {
    const rules = compiledRules?.excludeRules || compileExposureFilterRules(cfg.excludePaths, { homeDir, caseInsensitive, platform });
    if (rules.length === 0) return true;
    return !matchesExposureFilterRules(rules, candidates, { caseInsensitive });
  }
  return true;
}

function mapAntigravitySessionStatus(session = {}) {
  if (session.approvalKey) return 'needs_approval';
  const raw = String(session.rawStatus || session.status || '').toUpperCase();
  if (raw.includes('PENDING') || raw.includes('WAITING')) return 'needs_approval';
  if (raw.includes('RUNNING') || raw.includes('GENERATING')) return 'running';
  if (raw.includes('ERROR') || raw.includes('FAILED') || session.errorKey) return 'error';
  if (raw.includes('IDLE') || raw.includes('DONE') || raw.includes('COMPLETED')) {
    if (typeof session.lastPlannerDoneIdx === 'number' && session.lastPlannerDoneIdx >= 0) {
      return 'done';
    }
    if (Number(session.stepCount || 0) > 0) {
      return 'done';
    }
    return 'idle';
  }
  return 'idle';
}

function mapExternalSessionStatus(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'running') return 'running';
  if (s === 'error' || s === 'timed_out') return 'error';
  if (s === 'completed') return 'done';
  return 'idle';
}

function buildRecordDigest(record) {
  return JSON.stringify({
    id: record.id,
    repoRoot: record.repoRoot,
    worktreePath: record.worktreePath,
    branch: record.branch,
    isMainWorktree: record.isMainWorktree,
    origin: record.origin || 'external',
    sessionId: record.sessionId,
    agentSource: record.agentSource,
    adapterId: record.adapterId || null,
    forkedFrom: record.forkedFrom || null,
    status: record.status,
    pendingApprovalIds: record.pendingApprovalIds,
    recoveryPointId: record.recoveryPointId || null
  });
}

class WorktreeSessionRegistry {
  constructor(options = {}) {
    this.worktreeDiscovery = options.worktreeDiscovery || null;
    this.taskEventMonitor = options.taskEventMonitor || null;
    this.externalAgentManager = options.externalAgentManager || null;
    this.approvalQueue = options.approvalQueue || null;
    this.gitService = options.gitService || null;
    this.bus = options.bus || null;
    this.homeDir = options.homeDir || '';
    this.platform = options.platform || process.platform;
    this.caseInsensitive = options.caseInsensitive !== undefined
      ? Boolean(options.caseInsensitive)
      : (this.platform === 'darwin' || this.platform === 'win32');
    this.debounceMs = Number.isFinite(Number(options.debounceMs)) && Number(options.debounceMs) >= 0
      ? Math.floor(Number(options.debounceMs))
      : DEFAULT_REFRESH_DEBOUNCE_MS;
    this.minProbeIntervalMs = Number.isFinite(Number(options.minProbeIntervalMs)) && Number(options.minProbeIntervalMs) >= 0
      ? Math.floor(Number(options.minProbeIntervalMs))
      : DEFAULT_MIN_PROBE_INTERVAL_MS;
    this.now = typeof options.now === 'function' ? options.now : () => Date.now();

    this._exposureConfig = normalizeWorktreeExposureConfig(options.exposureConfig || DEFAULT_WORKTREE_EXPOSURE_CONFIG);
    this._compiledRules = this._compileExposureRules(this._exposureConfig);
    this._trackedRoots = new Set();
    this._recoveryPointsByWorktreeKey = new Map();
    this._records = [];
    this._recordDigests = new Map();
    this._exposureDigest = JSON.stringify(this._exposureConfig);
    this._lastPublishedAt = null;
    this._lastProbeAt = 0;
    this._refreshTimer = null;
    this._pendingForceProbe = false;
    this._refreshInFlight = null;
    this._disposed = false;
    this._unsubscribers = [];

    if (Array.isArray(options.initialRoots)) {
      for (const root of options.initialRoots) {
        this.registerRoot(root, { schedule: false });
      }
    }

    this._bindSources();
  }

  _compileExposureRules(cfg) {
    const opts = {
      homeDir: this.homeDir,
      caseInsensitive: this.caseInsensitive,
      platform: this.platform
    };
    return {
      includeRules: compileExposureFilterRules(cfg.includePaths, opts),
      excludeRules: compileExposureFilterRules(cfg.excludePaths, opts)
    };
  }

  _bindSources() {
    if (this.worktreeDiscovery && typeof this.worktreeDiscovery.onWorktreeUpdated === 'function') {
      this._unsubscribers.push(this.worktreeDiscovery.onWorktreeUpdated((evt) => {
        if (evt?.repoRootPath) {
          this.registerRoot(evt.repoRootPath, { schedule: false });
        }
        this.scheduleRefresh({ forceProbe: false });
      }));
    }

    if (this.taskEventMonitor && typeof this.taskEventMonitor.onSessionsUpdated === 'function') {
      this._unsubscribers.push(this.taskEventMonitor.onSessionsUpdated(() => {
        this.scheduleRefresh({ forceProbe: false });
      }));
    }

    if (this.externalAgentManager && typeof this.externalAgentManager.onSessionChanged === 'function') {
      this._unsubscribers.push(this.externalAgentManager.onSessionChanged((evt) => {
        if (evt?.session?.cwd) {
          this.registerRoot(evt.session.cwd, { schedule: false });
        }
        this.scheduleRefresh({ forceProbe: false });
      }));
    }

    if (this.gitService && typeof this.gitService.onWorktreeChanged === 'function') {
      this._unsubscribers.push(this.gitService.onWorktreeChanged((evt) => {
        const wtPath = evt?.worktreePath ? (canonicalizePath(evt.worktreePath) || normalizeLocalPath(evt.worktreePath)) : '';
        const wtKey = wtPath ? canonicalKey(wtPath) : '';
        if (evt?.action === 'create' && wtKey && evt.recoveryPointId) {
          this._recoveryPointsByWorktreeKey.set(wtKey, String(evt.recoveryPointId));
        } else if (evt?.action === 'remove' && wtKey) {
          this._recoveryPointsByWorktreeKey.delete(wtKey);
        }
        if (evt?.repoRoot) {
          this.registerRoot(evt.repoRoot, { schedule: false });
        }
        this.scheduleRefresh({ forceProbe: true });
      }));
    }

    if (this.bus && typeof this.bus.onEvent === 'function') {
      this._unsubscribers.push(this.bus.onEvent(HOST_BUS_SOURCE_ID, 'host:approval-requested@1', (rec) => {
        if (rec?.worktreePath) {
          this.registerRoot(rec.worktreePath, { schedule: false });
        }
        this.scheduleRefresh({ forceProbe: false });
      }));
      this._unsubscribers.push(this.bus.onEvent(HOST_BUS_SOURCE_ID, 'host:approval-resolved@1', () => {
        this.scheduleRefresh({ forceProbe: false });
      }));
    }
  }

  registerRoot(rawRoot, { schedule = true } = {}) {
    if (this._disposed || typeof rawRoot !== 'string' || !rawRoot.trim()) return false;
    const canon = canonicalizePath(rawRoot) || normalizeLocalPath(rawRoot);
    if (!canon) return false;
    const sizeBefore = this._trackedRoots.size;
    this._trackedRoots.add(canon);
    if (schedule && this._trackedRoots.size > sizeBefore) {
      this.scheduleRefresh({ forceProbe: false });
    }
    return true;
  }

  getExposureConfig() {
    return cloneJson(this._exposureConfig);
  }

  setExposureConfig(rawConfig = {}, { refresh = true } = {}) {
    this._exposureConfig = normalizeWorktreeExposureConfig(rawConfig, DEFAULT_WORKTREE_EXPOSURE_CONFIG);
    this._compiledRules = this._compileExposureRules(this._exposureConfig);
    if (refresh && !this._disposed) {
      this.scheduleRefresh({ forceProbe: false, delayMs: 0 });
    }
    return this.getExposureConfig();
  }

  scheduleRefresh({ forceProbe = false, delayMs = this.debounceMs } = {}) {
    if (this._disposed) return;
    if (forceProbe) {
      this._pendingForceProbe = true;
    }
    if (this._refreshTimer) return;
    const wait = Math.max(0, Number(delayMs) || 0);
    this._refreshTimer = setTimeout(() => {
      this._refreshTimer = null;
      const shouldForce = this._pendingForceProbe;
      this._pendingForceProbe = false;
      void this.refreshNow({ forceProbe: shouldForce }).catch(() => {});
    }, wait);
    this._refreshTimer.unref?.();
  }

  _collectDiscoveryRoots() {
    const roots = new Set(this._trackedRoots);
    if (this.externalAgentManager && typeof this.externalAgentManager.listSessions === 'function') {
      for (const s of this.externalAgentManager.listSessions()) {
        if (s?.cwd) {
          const canon = canonicalizePath(s.cwd) || normalizeLocalPath(s.cwd);
          if (canon) roots.add(canon);
        }
      }
    }
    if (this.taskEventMonitor && typeof this.taskEventMonitor.getSessionStates === 'function') {
      for (const s of this.taskEventMonitor.getSessionStates()) {
        for (const uri of (Array.isArray(s?.workspaceUris) ? s.workspaceUris : [])) {
          const canon = canonicalizePath(uri) || normalizeLocalPath(uri);
          if (canon) roots.add(canon);
        }
      }
    }
    if (this.approvalQueue && typeof this.approvalQueue.list === 'function') {
      for (const rec of this.approvalQueue.list({ status: 'pending' })) {
        if (rec?.worktreePath) {
          const canon = canonicalizePath(rec.worktreePath) || normalizeLocalPath(rec.worktreePath);
          if (canon) roots.add(canon);
        }
      }
    }
    return Array.from(roots);
  }

  _collectKnownWorktrees() {
    if (!this.worktreeDiscovery || typeof this.worktreeDiscovery.getAllKnownWorktrees !== 'function') {
      return [];
    }
    const all = this.worktreeDiscovery.getAllKnownWorktrees();
    return all.filter((wt) => wt && !wt.bare && wt.exists && !wt.prunable);
  }

  _resolveRepoRootForWorktree(wt) {
    if (this.worktreeDiscovery && typeof this.worktreeDiscovery.getCachedSnapshot === 'function') {
      const snap = this.worktreeDiscovery.getCachedSnapshot(wt.path);
      if (snap?.repoRoot) return snap.repoRoot;
    }
    return wt.path;
  }

  _aggregateRecords(worktrees) {
    const nowIso = new Date(this.now()).toISOString();
    const sessionsByWorktreeId = new Map();
    const worktreeIdBySessionId = new Map();

    const attachSession = (wt, entry) => {
      if (!wt || !wt.worktreeId) return;
      if (!sessionsByWorktreeId.has(wt.worktreeId)) {
        sessionsByWorktreeId.set(wt.worktreeId, []);
      }
      sessionsByWorktreeId.get(wt.worktreeId).push(entry);
      if (entry.sessionId) {
        worktreeIdBySessionId.set(entry.sessionId, wt.worktreeId);
      }
    };

    if (this.taskEventMonitor && typeof this.taskEventMonitor.getSessionStates === 'function') {
      for (const s of this.taskEventMonitor.getSessionStates()) {
        const uris = Array.isArray(s?.workspaceUris) ? s.workspaceUris : [];
        let matchedWt = null;
        for (const uri of uris) {
          const canon = canonicalizePath(uri) || normalizeLocalPath(uri);
          if (!canon) continue;
          matchedWt = matchWorktreeByLongestPrefix(canon, worktrees);
          if (matchedWt) break;
        }
        if (!matchedWt) continue;
        attachSession(matchedWt, {
          sessionId: String(s.sessionId || ''),
          agentSource: 'antigravity',
          adapterId: null,
          forkedFrom: normalizeForkedFrom(s),
          status: mapAntigravitySessionStatus(s),
          updatedAt: s.lastModifiedTime || nowIso
        });
      }
    }

    if (this.externalAgentManager && typeof this.externalAgentManager.listSessions === 'function') {
      for (const s of this.externalAgentManager.listSessions()) {
        const canonCwd = canonicalizePath(s?.cwd) || normalizeLocalPath(s?.cwd);
        if (!canonCwd) continue;
        const matchedWt = matchWorktreeByLongestPrefix(canonCwd, worktrees);
        if (!matchedWt) continue;
        attachSession(matchedWt, {
          sessionId: String(s.sessionId || ''),
          agentSource: 'external',
          adapterId: s.adapterId || null,
          status: mapExternalSessionStatus(s.status),
          updatedAt: s.updatedAt || s.createdAt || nowIso
        });
      }
    }

    const pendingApprovalsByWorktreeId = new Map();
    if (this.approvalQueue && typeof this.approvalQueue.list === 'function') {
      for (const rec of this.approvalQueue.list({ status: 'pending' })) {
        let wtId = null;
        if (rec?.worktreePath) {
          const canonWt = canonicalizePath(rec.worktreePath) || normalizeLocalPath(rec.worktreePath);
          const matchedWt = canonWt ? matchWorktreeByLongestPrefix(canonWt, worktrees) : null;
          if (matchedWt) wtId = matchedWt.worktreeId;
        }
        if (!wtId && rec?.sessionId) {
          wtId = worktreeIdBySessionId.get(String(rec.sessionId)) || null;
        }
        if (!wtId) continue;
        if (!pendingApprovalsByWorktreeId.has(wtId)) {
          pendingApprovalsByWorktreeId.set(wtId, []);
        }
        pendingApprovalsByWorktreeId.get(wtId).push(rec.approvalId);
      }
    }

    const exposureOpts = {
      homeDir: this.homeDir,
      caseInsensitive: this.caseInsensitive,
      platform: this.platform,
      compiledRules: this._compiledRules
    };

    const records = [];
    for (const wt of worktrees) {
      if (!isWorktreeExposed(wt.path, this._exposureConfig, exposureOpts)) {
        continue;
      }
      const sessions = sessionsByWorktreeId.get(wt.worktreeId) || [];
      sessions.sort((a, b) => {
        const pa = WORKTREE_SESSION_STATUS_PRIORITY[a.status] || 0;
        const pb = WORKTREE_SESSION_STATUS_PRIORITY[b.status] || 0;
        if (pa !== pb) return pb - pa;
        return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
      });
      const winner = sessions[0] || null;
      const pendingApprovalIds = pendingApprovalsByWorktreeId.get(wt.worktreeId) || [];
      const status = pendingApprovalIds.length > 0
        ? 'needs_approval'
        : (winner ? winner.status : 'idle');
      const wtKey = wt.canonicalKey || canonicalKey(wt.path);
      const recoveryPointId = this._recoveryPointsByWorktreeKey.get(wtKey) || null;
      const prevDigest = this._recordDigests.get(wt.worktreeId);
      const prevRecord = this._records.find((r) => r.id === wt.worktreeId) || null;

      const candidate = {
        id: wt.worktreeId,
        repoRoot: this._resolveRepoRootForWorktree(wt),
        worktreePath: wt.path,
        branch: wt.branch || '',
        isMainWorktree: Boolean(wt.isMain),
        origin: wt.origin || 'external',
        sessionId: winner ? winner.sessionId : null,
        agentSource: winner ? winner.agentSource : 'none',
        ...(winner?.adapterId ? { adapterId: winner.adapterId } : {}),
        ...(winner?.forkedFrom ? { forkedFrom: winner.forkedFrom } : {}),
        status,
        pendingApprovalIds,
        ...(recoveryPointId ? { recoveryPointId } : {}),
        updatedAt: nowIso
      };
      if (prevRecord && prevDigest === buildRecordDigest(candidate)) {
        candidate.updatedAt = prevRecord.updatedAt;
      }
      records.push(candidate);
    }

    records.sort((a, b) => {
      const pa = WORKTREE_SESSION_STATUS_PRIORITY[a.status] || 0;
      const pb = WORKTREE_SESSION_STATUS_PRIORITY[b.status] || 0;
      if (pa !== pb) return pb - pa;
      if (a.repoRoot !== b.repoRoot) return a.repoRoot.localeCompare(b.repoRoot);
      if (a.isMainWorktree !== b.isMainWorktree) return a.isMainWorktree ? -1 : 1;
      return a.worktreePath.localeCompare(b.worktreePath);
    });

    return records;
  }

  _publishIfChanged(nextRecords, { forcePublish = false } = {}) {
    const nextDigests = new Map();
    const added = [];
    const updated = [];
    const removed = [];

    for (const rec of nextRecords) {
      const d = buildRecordDigest(rec);
      nextDigests.set(rec.id, d);
      if (!this._recordDigests.has(rec.id)) {
        added.push(rec);
      } else if (this._recordDigests.get(rec.id) !== d) {
        updated.push(rec);
      }
    }
    for (const prevRec of this._records) {
      if (!nextDigests.has(prevRec.id)) {
        removed.push(prevRec);
      }
    }

    const nextExposureDigest = JSON.stringify(this._exposureConfig);
    const exposureChanged = nextExposureDigest !== this._exposureDigest;
    const hasChanges = forcePublish
      || exposureChanged
      || added.length > 0
      || updated.length > 0
      || removed.length > 0
      || this._lastPublishedAt === null;

    this._records = nextRecords;
    this._recordDigests = nextDigests;
    this._exposureDigest = nextExposureDigest;

    if (!hasChanges) {
      return { changed: false, snapshot: this.getStateSnapshot() };
    }

    this._lastPublishedAt = new Date(this.now()).toISOString();
    const snapshot = this.getStateSnapshot();

    if (this.bus && typeof this.bus.setState === 'function') {
      try {
        this.bus.setState(HOST_BUS_SOURCE_ID, WORKTREE_SESSION_BUS_TOPICS.STATE, snapshot, { trustedClone: true });
      } catch {}
    }
    if (
      this.bus
      && typeof this.bus.emitEvent === 'function'
      && (added.length > 0 || updated.length > 0 || removed.length > 0 || exposureChanged)
    ) {
      try {
        this.bus.emitEvent(HOST_BUS_SOURCE_ID, WORKTREE_SESSION_BUS_TOPICS.CHANGED, {
          items: snapshot.items,
          added: cloneJson(added),
          updated: cloneJson(updated),
          removed: cloneJson(removed),
          exposure: snapshot.exposure,
          updatedAt: snapshot.updatedAt
        }, { trustedClone: true });
      } catch {}
    }

    return { changed: true, snapshot };
  }

  getStateSnapshot() {
    return {
      exposure: this.getExposureConfig(),
      items: cloneJson(this._records),
      count: this._records.length,
      updatedAt: this._lastPublishedAt || new Date(this.now()).toISOString()
    };
  }

  async refreshNow({ forceProbe = false, forcePublish = false } = {}) {
    if (this._disposed) return this.getStateSnapshot();
    if (this._refreshInFlight) {
      await this._refreshInFlight;
      if (!forceProbe && !forcePublish) {
        return this.getStateSnapshot();
      }
    }

    const run = async () => {
      if (this.worktreeDiscovery && typeof this.worktreeDiscovery.warmRoots === 'function') {
        const roots = this._collectDiscoveryRoots();
        const elapsed = this.now() - this._lastProbeAt;
        const shouldProbe = forceProbe || elapsed >= this.minProbeIntervalMs;
        if (roots.length > 0) {
          if (shouldProbe) {
            this._lastProbeAt = this.now();
            await this.worktreeDiscovery.warmRoots(roots, {
              refresh: forceProbe,
              softTimeoutMs: forceProbe ? 0 : 1000
            });
          } else {
            await this.worktreeDiscovery.warmRoots(roots, {
              refresh: false,
              softTimeoutMs: 250
            });
          }
        }
      }
      if (this._disposed) return this.getStateSnapshot();
      const worktrees = this._collectKnownWorktrees();
      const nextRecords = this._aggregateRecords(worktrees);
      const res = this._publishIfChanged(nextRecords, { forcePublish });
      return res.snapshot;
    };

    const promise = run();
    this._refreshInFlight = promise;
    try {
      return await promise;
    } finally {
      if (this._refreshInFlight === promise) {
        this._refreshInFlight = null;
      }
    }
  }

  async listWorktreeSessions(filters = {}) {
    const f = isPlainObject(filters) ? filters : {};
    if (f.repoRoot) {
      this.registerRoot(f.repoRoot, { schedule: false });
    }
    if (f.worktreePath) {
      this.registerRoot(f.worktreePath, { schedule: false });
    }
    if (f.refresh === true || this._lastPublishedAt === null) {
      await this.refreshNow({ forceProbe: f.refresh === true });
    }
    let items = cloneJson(this._records);
    if (typeof f.repoRoot === 'string' && f.repoRoot.trim()) {
      const targetRepoKey = canonicalKey(canonicalizePath(f.repoRoot) || normalizeLocalPath(f.repoRoot));
      items = items.filter((item) => canonicalKey(item.repoRoot) === targetRepoKey);
    }
    if (typeof f.worktreePath === 'string' && f.worktreePath.trim()) {
      const targetWtKey = canonicalKey(canonicalizePath(f.worktreePath) || normalizeLocalPath(f.worktreePath));
      items = items.filter((item) => canonicalKey(item.worktreePath) === targetWtKey);
    }
    if (typeof f.status === 'string' && f.status.trim()) {
      items = items.filter((item) => item.status === f.status.trim());
    }
    return {
      exposure: this.getExposureConfig(),
      items,
      count: items.length,
      updatedAt: this._lastPublishedAt || new Date(this.now()).toISOString()
    };
  }

  async dispose() {
    this._disposed = true;
    if (this._refreshTimer) {
      clearTimeout(this._refreshTimer);
      this._refreshTimer = null;
    }
    for (const unsub of this._unsubscribers) {
      try {
        if (typeof unsub === 'function') unsub();
      } catch {}
    }
    this._unsubscribers = [];
    this._trackedRoots.clear();
    this._recoveryPointsByWorktreeKey.clear();
    this._records = [];
    this._recordDigests.clear();
    try {
      await this.worktreeDiscovery?.dispose?.();
    } catch {}
    if (this._refreshInFlight) {
      try { await this._refreshInFlight; } catch {}
    }
  }
}

function createWorktreeSessionRegistry(options = {}) {
  return new WorktreeSessionRegistry(options);
}

module.exports = {
  WORKTREE_SESSION_BUS_TOPICS,
  WORKTREE_EXPOSURE_MODES,
  WORKTREE_SESSION_STATUS_PRIORITY,
  DEFAULT_WORKTREE_EXPOSURE_CONFIG,
  normalizeWorktreeExposureConfig,
  compileExposureFilterRules,
  matchesExposureFilterRules,
  isWorktreeExposed,
  WorktreeSessionRegistry,
  createWorktreeSessionRegistry
};
