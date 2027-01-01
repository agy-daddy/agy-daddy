// @ts-check
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
let DatabaseSync = null;
try {
  ({ DatabaseSync } = require('node:sqlite'));
} catch {
  DatabaseSync = null;
}

const {
  isTestMode,
  isPlainObject,
  normalizeLocalPath,
  normalizeUriToPath,
  pathToFileUri,
  canonicalizePath,
  canonicalKey,
  getPathLookupKeys,
  isSameOrInside,
  isForbiddenSystemRoot,
  isTempBridgeWorkspace,
  makeWorktreeId,
  deriveWorkspaceProjectId,
  makeAppSyncedProjectId,
  makeImplicitProjectId,
  makeStableProjectId,
  matchWorktreeByLongestPrefix
} = require('./path-canonicalizer');
const {
  compilePathFilterRules,
  matchesPathFilterRules
} = require('./path-filter');
const { sortWorktreeSubgroups, normalizeForkedFrom } = require('./worktree-discovery');

const DEFAULT_SESSION_LIMIT = 50;
const MAX_SESSION_LIMIT = 500;
const DB_CACHE_TTL_MS = 2000;
const RUNNING_STATUS_RE = /RUNNING|GENERATING/i;
const SIDE_CHANNEL_TRAJECTORY_TYPE_RE = /SIDE_QUESTION|SIDE_CHANNEL|SIDE_CHAT/i;
const INTERNAL_SOURCE_RE = /SUBAGENT|INTERNAL|SWARM|SIDE_QUESTION|SIDE_CHANNEL|SIDE_CHAT/i;
const CLI_SOURCE_RE = /(?:^|_)CLI$/i;
const SIDE_CHANNEL_TAG_RE = /^(?:side[-_]?chat|side[-_]?question|side[-_]?channel|internal|subagent)$/i;
const NON_SWARM_BUILTIN_SUBAGENTS = new Set(['browser', 'research', 'image-generator']);

/**
 * Matches a session's candidate workspace paths against known worktrees,
 * preferring linked (non-main) worktrees over the main worktree so Swarm
 * workers that list `[mainRepo, linkedWorktree]` bind to their dedicated worktree.
 * @param {string[]} candidateWsList
 * @param {any[]} knownWorktrees
 */
function matchPreferredWorktreeForSession(candidateWsList, knownWorktrees) {
  if (!Array.isArray(candidateWsList) || candidateWsList.length === 0 || !Array.isArray(knownWorktrees) || knownWorktrees.length === 0) {
    return null;
  }
  let bestLinked = null;
  let bestLinkedLen = -1;
  let firstMain = null;
  for (const cand of candidateWsList) {
    if (!cand) continue;
    const matched = matchWorktreeByLongestPrefix(cand, knownWorktrees);
    if (!matched) continue;
    if (!matched.isMain) {
      const pathLen = String(matched.path || '').length;
      if (!bestLinked || pathLen > bestLinkedLen) {
        bestLinked = matched;
        bestLinkedLen = pathLen;
      }
    } else if (!firstMain) {
      firstMain = matched;
    }
  }
  return bestLinked || firstMain;
}

/**
 * Returns true when a session has native Antigravity `/swarm` worker traits
 * (excluding side questions, ghost placeholders, CLI sessions, built-in
 * utility subagents like browser/research, and killed idle workers).
 * @param {any} session
 */
function isSwarmWorkerCandidate(session) {
  if (!session || typeof session !== 'object') return false;
  if (session.isSideQuestion || session.isInternalGhost || session.isCli) return false;
  const parentId = String(session.parentConversationId || '').trim();
  const agentName = String(session.agentName || '').trim();
  const source = String(session.source || '').trim();
  const hasSwarmSignal = Boolean(
    (parentId && agentName)
    || (parentId && /SWARM/i.test(source))
    || (!parentId && /SWARM/i.test(source) && agentName)
  );
  if (!hasSwarmSignal) return false;
  if (agentName && NON_SWARM_BUILTIN_SUBAGENTS.has(agentName.toLowerCase())) return false;
  if (session.killed && !session.isRunning) return false;
  return true;
}

/**
 * Returns true only for native `/swarm` workers bound to a live, dedicated
 * (non-main) Git worktree.
 * @param {any} session
 * @param {any} matchedWt
 */
function isLinkedWorktreeSwarmWorker(session, matchedWt) {
  if (!isSwarmWorkerCandidate(session)) return false;
  if (!matchedWt || matchedWt.isMain || matchedWt.isTombstone || matchedWt.exists === false) return false;
  return true;
}

function isCliSessionSource(source, projectId = '') {
  const src = String(source || '').trim();
  if (src && CLI_SOURCE_RE.test(src)) return true;
  const pid = String(projectId || '').trim().toLowerCase();
  return pid === 'default-cli-project';
}

function createCliSessionPathMatcher({ cliAllowlist = [], cliBlocklist = [] } = {}) {
  const filterOpts = {
    workspaceOrg: { normalizeLocalPath, canonicalizePath }
  };
  const allowRules = compilePathFilterRules(cliAllowlist, filterOpts);
  const blockRules = compilePathFilterRules(cliBlocklist, filterOpts);
  const hasAllow = allowRules.length > 0;
  const hasBlock = blockRules.length > 0;

  return {
    hasAllow,
    hasBlock,
    isAllowed(rawInputs = []) {
      if (!hasAllow && !hasBlock) return true;
      const candidates = [];
      const seen = new Set();
      for (const raw of (Array.isArray(rawInputs) ? rawInputs : [rawInputs])) {
        if (typeof raw !== 'string' || !raw.trim() || raw.includes('\0')) continue;
        const trimmed = raw.trim();
        if (!seen.has(trimmed)) {
          seen.add(trimmed);
          candidates.push(trimmed);
        }
        const norm = normalizeUriToPath(trimmed);
        if (norm && !seen.has(norm)) {
          seen.add(norm);
          candidates.push(norm);
        }
      }
      if (candidates.length === 0) {
        // No workspace path: only blocklist -> keep; non-empty allowlist -> filter out
        return !hasAllow;
      }
      if (hasBlock && matchesPathFilterRules(blockRules, candidates, filterOpts)) {
        return false;
      }
      if (hasAllow) {
        return matchesPathFilterRules(allowRules, candidates, filterOpts);
      }
      return true;
    }
  };
}
const LOCK_STALE_MS = 2000;
const LOCK_RETRY_WAIT_MS = 10;
const LOCK_TIMEOUT_MS = 10_000;
const WATCH_DEBOUNCE_MS = 120;
const TRANSIENT_FS_ERROR_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);

const SLEEP_BUF = new Int32Array(new SharedArrayBuffer(4));

function sleepSync(ms) {
  try {
    Atomics.wait(SLEEP_BUF, 0, 0, Math.max(1, ms));
  } catch {
    const end = Date.now() + Math.max(1, ms);
    while (Date.now() < end) {
      // Fallback spin if Atomics.wait is unavailable
    }
  }
}

function dedupeStrings(arr) {
  return Array.from(new Set(
    (Array.isArray(arr) ? arr : [])
      .map((s) => String(s || '').trim())
      .filter(Boolean)
  ));
}

function sanitizeZoneOrder(raw) {
  return {
    pinned: dedupeStrings(raw?.pinned),
    normal: dedupeStrings(raw?.normal)
  };
}

const PRESET_ICON_RE = /^preset:[a-z0-9-]{1,24}$/;
const UNSAFE_ICON_RE = /[\u0000-\u001F\u007F<>]/;

function sanitizeEntityIcon(raw) {
  if (raw === undefined || raw === null) return { ok: true, value: null };
  if (typeof raw !== 'string') return { ok: false, error: 'INVALID_ICON' };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  if (UNSAFE_ICON_RE.test(trimmed) || trimmed.length > 24) {
    return { ok: false, error: 'INVALID_ICON' };
  }
  if (trimmed.startsWith('preset:')) {
    if (!PRESET_ICON_RE.test(trimmed)) {
      return { ok: false, error: 'INVALID_ICON' };
    }
    return { ok: true, value: trimmed };
  }
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const segs = Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(trimmed));
    if (segs.length === 0 || segs.length > 4) {
      return { ok: false, error: 'INVALID_ICON' };
    }
  } else if (Array.from(trimmed).length > 8) {
    return { ok: false, error: 'INVALID_ICON' };
  }
  return { ok: true, value: trimmed };
}

function sanitizeRemoteMeta(raw) {
  if (!isPlainObject(raw)) return null;
  const provider = typeof raw.provider === 'string' ? raw.provider.trim() : '';
  if (!provider) return null;
  const out = { provider };
  for (const k of ['ownerRepo', 'repoUrl', 'branch', 'driveMode', 'account', 'remoteName', 'remoteFolderId']) {
    if (typeof raw[k] === 'string' && raw[k].trim()) {
      out[k] = raw[k].trim();
    }
  }
  return out;
}

function sanitizePinTimestamps(raw) {
  const out = { sessions: {}, projects: {}, groups: {} };
  if (!isPlainObject(raw)) return out;
  for (const bucket of ['sessions', 'projects', 'groups']) {
    if (!isPlainObject(raw[bucket])) continue;
    for (const [k, v] of Object.entries(raw[bucket])) {
      const ck = String(k || '').trim();
      if (ck && typeof v === 'string' && v.trim()) {
        out[bucket][ck] = v.trim();
      }
    }
  }
  return out;
}

function sanitizeCollapsedNodes(raw) {
  const out = { projects: {}, worktrees: {} };
  if (!isPlainObject(raw)) return out;
  for (const bucket of ['projects', 'worktrees']) {
    if (!isPlainObject(raw[bucket])) continue;
    for (const [k, v] of Object.entries(raw[bucket])) {
      const ck = String(k || '').trim();
      if (ck && v === true) {
        out[bucket][ck] = true;
      }
    }
  }
  return out;
}

function sanitizeWorktreeTombstones(raw) {
  const out = {};
  if (!isPlainObject(raw)) return out;
  for (const [wtId, entry] of Object.entries(raw)) {
    const cleanId = String(wtId || '').trim();
    if (!cleanId || !isPlainObject(entry)) continue;
    const repoRootPath = normalizeLocalPath(entry.repoRootPath);
    const wtPath = normalizeLocalPath(entry.path);
    if (!repoRootPath || !wtPath) continue;
    out[cleanId] = {
      repoRootPath,
      path: wtPath,
      branch: typeof entry.branch === 'string' ? entry.branch.trim() : '',
      lastSeenAt: typeof entry.lastSeenAt === 'string' && entry.lastSeenAt.trim()
        ? entry.lastSeenAt.trim()
        : new Date().toISOString()
    };
  }
  return out;
}

function sanitizeSessionWorktreeBindings(raw) {
  const out = {};
  if (!isPlainObject(raw)) return out;
  for (const [cid, entry] of Object.entries(raw)) {
    const cleanCid = String(cid || '').trim();
    if (!cleanCid || !isPlainObject(entry)) continue;
    const cleanGroupId = typeof entry.groupId === 'string' && entry.groupId.trim() && entry.groupId.trim() !== '__ungrouped__'
      ? entry.groupId.trim()
      : null;
    const cleanScope = typeof entry.targetScope === 'string' && ['worktree', 'repo', 'group'].includes(entry.targetScope.trim().toLowerCase())
      ? entry.targetScope.trim().toLowerCase()
      : null;
    const workspaceUris = Array.isArray(entry.workspaceUris)
      ? dedupeStrings(entry.workspaceUris.map((u) => (typeof u === 'string' ? u.trim() : '')).filter(Boolean))
      : [];
    const workspacePath = normalizeLocalPath(entry.workspacePath || entry.workspaceUri);
    const workspaceUri = typeof entry.workspaceUri === 'string' && entry.workspaceUri.trim()
      ? entry.workspaceUri.trim()
      : (workspacePath ? pathToFileUri(workspacePath) : (workspaceUris[0] || ''));
    if (!workspacePath && !workspaceUri && workspaceUris.length === 0 && !cleanGroupId) continue;
    out[cleanCid] = {
      projectId: typeof entry.projectId === 'string' && entry.projectId.trim() ? entry.projectId.trim() : null,
      ...(cleanGroupId ? { groupId: cleanGroupId } : {}),
      ...(cleanScope ? { targetScope: cleanScope } : {}),
      worktreeId: typeof entry.worktreeId === 'string' && entry.worktreeId.trim()
        ? entry.worktreeId.trim()
        : (cleanScope === 'group' ? null : (workspacePath ? makeWorktreeId(workspacePath) : null)),
      workspacePath: workspacePath || '',
      workspaceUri: workspaceUri || '',
      ...(workspaceUris.length > 0 ? { workspaceUris } : {})
    };
  }
  return out;
}

function createEmptyPersistedOrg() {
  return {
    version: 2,
    revision: 0,
    updatedAt: null,
    updatedBy: null,
    defaultSessionPath: null,
    groups: [],
    projects: [],
    cliTrustedProjects: [],
    collapsedNodes: {
      projects: {},
      worktrees: {}
    },
    pins: {
      sessions: [],
      projects: [],
      groups: []
    },
    pinTimestamps: {
      sessions: {},
      projects: {},
      groups: {}
    },
    projectGroupMap: {},
    sessionGroupMap: {},
    sessionProjectOverrides: {},
    sessionWorktreeBindings: {},
    groupOrder: {
      pinned: [],
      normal: []
    },
    projectOrder: {},
    sessionOrder: {},
    worktreeTombstones: {},
    worktreeNames: {},
    archivedSessions: {},
    archivedProjects: {},
    archivedWorktrees: {},
    restoredProjects: {},
    deletedSessions: {},
    deletedProjects: {},
    migrations: {
      workspaceMetaV1At: null
    }
  };
}

function sanitizePersistedOrg(raw) {
  const base = createEmptyPersistedOrg();
  if (!isPlainObject(raw)) return base;

  const rev = Number(raw.revision);
  base.revision = Number.isInteger(rev) && rev >= 0 ? rev : 0;
  base.updatedAt = typeof raw.updatedAt === 'string' && raw.updatedAt.trim() ? raw.updatedAt.trim() : null;
  base.updatedBy = typeof raw.updatedBy === 'string' && raw.updatedBy.trim() ? raw.updatedBy.trim() : null;
  base.defaultSessionPath = typeof raw.defaultSessionPath === 'string' && raw.defaultSessionPath.trim()
    ? (normalizeLocalPath(raw.defaultSessionPath) || null)
    : null;

  base.pins = {
    sessions: dedupeStrings(raw.pins?.sessions),
    projects: dedupeStrings(raw.pins?.projects),
    groups: dedupeStrings(raw.pins?.groups)
  };
  base.pinTimestamps = sanitizePinTimestamps(raw.pinTimestamps);
  base.collapsedNodes = sanitizeCollapsedNodes(raw.collapsedNodes);
  base.worktreeTombstones = sanitizeWorktreeTombstones(raw.worktreeTombstones);
  base.sessionWorktreeBindings = sanitizeSessionWorktreeBindings(raw.sessionWorktreeBindings);

  const nowIso = base.updatedAt || new Date().toISOString();
  if (Array.isArray(raw.groups)) {
    const seen = new Set();
    base.groups = raw.groups
      .filter((g) => isPlainObject(g) && String(g.id || '').trim())
      .map((g, idx) => {
        const id = String(g.id).trim();
        if (seen.has(id)) return null;
        seen.add(id);
        const iconCheck = sanitizeEntityIcon(g.icon);
        const icon = iconCheck.ok ? iconCheck.value : null;
        return {
          id,
          name: String(g.name || id).trim() || id,
          ...(icon ? { icon } : {}),
          source: g.source === 'host' ? 'host' : 'user',
          collapsed: Boolean(g.collapsed),
          order: Number.isFinite(Number(g.order))
            ? Number(g.order)
            : (Number.isFinite(Number(g.sortOrder)) ? Number(g.sortOrder) : idx),
          projectIds: dedupeStrings(g.projectIds),
          workspaceUris: dedupeStrings(g.workspaceUris),
          sessionIds: dedupeStrings(g.sessionIds),
          createdAt: typeof g.createdAt === 'string' && g.createdAt.trim() ? g.createdAt.trim() : nowIso,
          updatedAt: typeof g.updatedAt === 'string' && g.updatedAt.trim() ? g.updatedAt.trim() : nowIso
        };
      })
      .filter(Boolean);
  }

  const groupIdSet = new Set(base.groups.map((g) => g.id));

  if (isPlainObject(raw.projectGroupMap)) {
    for (const [k, v] of Object.entries(raw.projectGroupMap)) {
      const ck = String(k || '').trim();
      const cv = String(v || '').trim();
      if (ck && cv) base.projectGroupMap[ck] = cv;
    }
  }

  const sanitizeProjectEntry = (p, seenIds, seenPaths, forcedSource = null) => {
    if (!isPlainObject(p) || !String(p.id || '').trim()) return null;
    const id = String(p.id).trim();
    if (seenIds.has(id)) return null;
    const rootPath = normalizeLocalPath(p.rootPath || p.path || p.uri);
    if (!rootPath) return null;
    const pKey = canonicalKey(rootPath);
    if (seenPaths.has(pKey)) return null;
    seenIds.add(id);
    seenPaths.add(pKey);

    const rawGid = base.projectGroupMap[id] || (typeof p.groupId === 'string' ? p.groupId.trim() : '');
    const gid = rawGid && groupIdSet.has(rawGid) ? rawGid : null;
    if (gid) base.projectGroupMap[id] = gid;
    else delete base.projectGroupMap[id];

    const aliases = dedupeStrings([...(Array.isArray(p.aliases) ? p.aliases : [])]).filter((a) => a !== id);
    const remote = sanitizeRemoteMeta(p.remote);
    const iconCheck = sanitizeEntityIcon(p.icon);
    const icon = iconCheck.ok ? iconCheck.value : null;
    const source = forcedSource || (typeof p.source === 'string' && p.source.trim() ? p.source.trim() : 'local');

    return {
      id,
      aliases,
      name: String(p.name || path.basename(rootPath) || id).trim() || id,
      ...(icon ? { icon } : {}),
      rootPath,
      uri: typeof p.uri === 'string' && p.uri.trim().startsWith('file://') ? p.uri.trim() : (pathToFileUri(rootPath) || ''),
      groupId: gid,
      source,
      syncedFromApp: Boolean(p.syncedFromApp),
      ...(remote ? { remote } : {}),
      createdAt: typeof p.createdAt === 'string' && p.createdAt.trim() ? p.createdAt.trim() : nowIso,
      updatedAt: typeof p.updatedAt === 'string' && p.updatedAt.trim() ? p.updatedAt.trim() : nowIso
    };
  };

  const seenProjectIds = new Set();
  const seenProjectPaths = new Set();
  const deferredLegacyCliProjects = [];
  if (Array.isArray(raw.projects)) {
    for (const p of raw.projects) {
      if (isPlainObject(p) && String(p.source || '').trim() === 'cli-trusted') {
        deferredLegacyCliProjects.push(p);
        continue;
      }
      const entry = sanitizeProjectEntry(p, seenProjectIds, seenProjectPaths);
      if (entry) base.projects.push(entry);
    }
  }
  const seenCliIds = new Set(seenProjectIds);
  const seenCliPaths = new Set(seenProjectPaths);
  const cliSources = [
    ...(Array.isArray(raw.cliTrustedProjects) ? raw.cliTrustedProjects : []),
    ...deferredLegacyCliProjects
  ];
  for (const p of cliSources) {
    const entry = sanitizeProjectEntry(p, seenCliIds, seenCliPaths, 'cli-trusted');
    if (entry) base.cliTrustedProjects.push(entry);
  }

  if (isPlainObject(raw.sessionGroupMap)) {
    for (const [k, v] of Object.entries(raw.sessionGroupMap)) {
      const ck = String(k || '').trim();
      const cv = String(v || '').trim();
      if (ck && cv) base.sessionGroupMap[ck] = cv;
    }
  }

  if (isPlainObject(raw.sessionProjectOverrides)) {
    for (const [k, v] of Object.entries(raw.sessionProjectOverrides)) {
      const ck = String(k || '').trim();
      if (!ck) continue;
      if (v === null) {
        base.sessionProjectOverrides[ck] = null;
      } else if (typeof v === 'string' && v.trim()) {
        base.sessionProjectOverrides[ck] = v.trim();
      }
    }
  }

  if (isPlainObject(raw.groupOrder)) {
    base.groupOrder = sanitizeZoneOrder(raw.groupOrder);
  }

  const pinnedProjectSet = new Set(base.pins.projects);
  if (isPlainObject(raw.projectOrder)) {
    for (const [k, v] of Object.entries(raw.projectOrder)) {
      const ck = String(k || '').trim();
      if (ck && isPlainObject(v)) {
        const sanitized = sanitizeZoneOrder(v);
        base.projectOrder[ck] = {
          pinned: sanitized.pinned.filter((pid) => pinnedProjectSet.has(pid)),
          normal: sanitized.normal.filter((pid) => !pinnedProjectSet.has(pid))
        };
      }
    }
  }

  if (isPlainObject(raw.sessionOrder)) {
    for (const [k, v] of Object.entries(raw.sessionOrder)) {
      const ck = String(k || '').trim();
      if (!ck) continue;
      if (ck === '__pinned__' && Array.isArray(v)) {
        base.sessionOrder.__pinned__ = dedupeStrings(v);
      } else if (isPlainObject(v)) {
        base.sessionOrder[ck] = sanitizeZoneOrder(v);
      }
    }
  }

  if (isPlainObject(raw.archivedSessions)) {
    for (const [cid, entry] of Object.entries(raw.archivedSessions)) {
      const cleanCid = String(cid || '').trim();
      if (!cleanCid || !isPlainObject(entry)) continue;
      base.archivedSessions[cleanCid] = {
        archivedAt: typeof entry.archivedAt === 'string' && entry.archivedAt.trim() ? entry.archivedAt.trim() : nowIso,
        archivedAtStepCount: Number.isFinite(Number(entry.archivedAtStepCount)) ? Math.max(0, Math.floor(Number(entry.archivedAtStepCount))) : 0,
        archivedWasRunning: Boolean(entry.archivedWasRunning),
        projectId: typeof entry.projectId === 'string' && entry.projectId.trim() ? entry.projectId.trim() : null,
        projectName: typeof entry.projectName === 'string' && entry.projectName.trim() ? entry.projectName.trim() : null,
        titleSnapshot: typeof entry.titleSnapshot === 'string' ? entry.titleSnapshot : ''
      };
    }
  }

  if (isPlainObject(raw.archivedProjects)) {
    for (const [pid, entry] of Object.entries(raw.archivedProjects)) {
      const cleanPid = String(pid || '').trim();
      if (!cleanPid || !isPlainObject(entry)) continue;
      const prevGid = typeof entry.previousGroupId === 'string' && entry.previousGroupId.trim()
        ? entry.previousGroupId.trim()
        : null;
      base.archivedProjects[cleanPid] = {
        archivedAt: typeof entry.archivedAt === 'string' && entry.archivedAt.trim() ? entry.archivedAt.trim() : nowIso,
        previousGroupId: prevGid
      };
    }
  }

  if (isPlainObject(raw.archivedWorktrees)) {
    for (const [wtId, entry] of Object.entries(raw.archivedWorktrees)) {
      const cleanWtId = String(wtId || '').trim();
      if (!cleanWtId || !isPlainObject(entry)) continue;
      base.archivedWorktrees[cleanWtId] = {
        archivedAt: typeof entry.archivedAt === 'string' && entry.archivedAt.trim() ? entry.archivedAt.trim() : nowIso,
        projectId: typeof entry.projectId === 'string' && entry.projectId.trim() ? entry.projectId.trim() : null,
        projectName: typeof entry.projectName === 'string' && entry.projectName.trim() ? entry.projectName.trim() : null,
        repoRootPath: typeof entry.repoRootPath === 'string' && entry.repoRootPath.trim()
          ? (normalizeLocalPath(entry.repoRootPath) || entry.repoRootPath.trim())
          : null,
        path: typeof entry.path === 'string' && entry.path.trim()
          ? (normalizeLocalPath(entry.path) || entry.path.trim())
          : null,
        branch: typeof entry.branch === 'string' ? entry.branch : '',
        displayLabel: typeof entry.displayLabel === 'string' ? entry.displayLabel : ''
      };
    }
  }

  if (isPlainObject(raw.worktreeNames)) {
    for (const [wtId, entry] of Object.entries(raw.worktreeNames)) {
      const cleanWtId = String(wtId || '').trim();
      if (!cleanWtId) continue;
      if (typeof entry === 'string') {
        const cleanName = entry.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 80);
        if (cleanName) {
          base.worktreeNames[cleanWtId] = {
            name: cleanName,
            source: 'manual',
            updatedAt: nowIso
          };
        }
      } else if (isPlainObject(entry)) {
        const cleanName = String(entry.name || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 80);
        if (!cleanName) continue;
        const src = entry.source === 'auto' ? 'auto' : 'manual';
        const sig = typeof entry.signature === 'string' && entry.signature.trim() ? entry.signature.trim() : '';
        base.worktreeNames[cleanWtId] = {
          name: cleanName,
          source: src,
          updatedAt: typeof entry.updatedAt === 'string' && entry.updatedAt.trim() ? entry.updatedAt.trim() : nowIso,
          ...(sig ? { signature: sig } : {})
        };
      }
    }
  }

  if (isPlainObject(raw.restoredProjects)) {
    for (const [pid, entry] of Object.entries(raw.restoredProjects)) {
      const cleanPid = String(pid || '').trim();
      if (!cleanPid) continue;
      const restoredAt = typeof entry === 'string'
        ? entry.trim()
        : (isPlainObject(entry) && typeof entry.restoredAt === 'string' ? entry.restoredAt.trim() : '');
      if (restoredAt && Number.isFinite(Date.parse(restoredAt))) {
        base.restoredProjects[cleanPid] = { restoredAt };
      }
    }
  }

  if (isPlainObject(raw.deletedSessions)) {
    for (const [cid, entry] of Object.entries(raw.deletedSessions)) {
      const cleanCid = String(cid || '').trim();
      if (!cleanCid || !isPlainObject(entry)) continue;
      base.deletedSessions[cleanCid] = {
        deletedAt: typeof entry.deletedAt === 'string' && entry.deletedAt.trim() ? entry.deletedAt.trim() : nowIso,
        mode: entry.mode === 'host_deleted' ? 'host_deleted' : 'local_tombstone'
      };
    }
  }

  if (isPlainObject(raw.deletedProjects)) {
    for (const [key, entry] of Object.entries(raw.deletedProjects)) {
      const cleanKey = String(key || '').trim();
      if (!cleanKey || !isPlainObject(entry)) continue;
      const cleanId = typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim() : cleanKey;
      const cleanRoot = normalizeLocalPath(entry.rootPath || entry.path || '');
      base.deletedProjects[cleanKey] = {
        id: cleanId,
        rootPath: cleanRoot || '',
        deletedAt: typeof entry.deletedAt === 'string' && entry.deletedAt.trim() ? entry.deletedAt.trim() : nowIso
      };
    }
  }

  if (isPlainObject(raw.migrations)) {
    base.migrations = {
      workspaceMetaV1At: typeof raw.migrations.workspaceMetaV1At === 'string' && raw.migrations.workspaceMetaV1At.trim()
        ? raw.migrations.workspaceMetaV1At.trim()
        : null
    };
  }

  return base;
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function isLockStale(lockPath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    const ts = Number(parsed?.ts || 0);
    const pid = Number(parsed?.pid || 0);
    if (Date.now() - ts > LOCK_STALE_MS) return true;
    if (pid > 0 && !isProcessAlive(pid)) return true;
    return false;
  } catch {
    try {
      const st = fs.statSync(lockPath);
      return (Date.now() - st.mtimeMs) > LOCK_STALE_MS;
    } catch {
      return false;
    }
  }
}

function acquireFileLockSync(lockPath) {
  const dir = path.dirname(lockPath);
  fs.mkdirSync(dir, { recursive: true });
  const deadline = Date.now() + LOCK_TIMEOUT_MS;
  const lockToken = `${process.pid}:${Date.now()}:${crypto.randomBytes(6).toString('hex')}`;
  while (true) {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      try {
        fs.writeSync(fd, JSON.stringify({ pid: process.pid, ts: Date.now(), token: lockToken }), 0, 'utf8');
      } finally {
        fs.closeSync(fd);
      }
      return lockToken;
    } catch (err) {
      const code = err?.code;
      if (code !== 'EEXIST' && !TRANSIENT_FS_ERROR_CODES.has(code)) throw err;
      if (code === 'EEXIST' && isLockStale(lockPath)) {
        try {
          fs.unlinkSync(lockPath);
          continue;
        } catch {}
      }
      if (Date.now() >= deadline) {
        if (isLockStale(lockPath)) {
          try { fs.unlinkSync(lockPath); } catch {}
          continue;
        }
        throw new Error(`Timed out acquiring file lock: ${lockPath}`);
      }
      sleepSync(LOCK_RETRY_WAIT_MS + Math.floor(Math.random() * 10));
    }
  }
}

function releaseFileLockSync(lockPath, lockToken) {
  if (!lockPath) return;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      if (lockToken) {
        const raw = fs.readFileSync(lockPath, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed?.token && parsed.token !== lockToken) {
          return;
        }
      }
      fs.unlinkSync(lockPath);
      return;
    } catch (err) {
      if (err?.code === 'ENOENT') return;
      if (TRANSIENT_FS_ERROR_CODES.has(err?.code) && attempt < 5) {
        sleepSync(10);
        continue;
      }
      try { fs.unlinkSync(lockPath); } catch {}
      return;
    }
  }
}

function writeJsonAtomicSync(targetPath, data) {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${targetPath}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeSync(fd, JSON.stringify(data, null, 2), 0, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      fs.renameSync(tmp, targetPath);
      return;
    } catch (err) {
      if (TRANSIENT_FS_ERROR_CODES.has(err?.code) && attempt < 11) {
        sleepSync(10 + attempt * 5);
        continue;
      }
      try { fs.unlinkSync(tmp); } catch {}
      throw err;
    }
  }
}

function buildOrgBusSummary(org, updatedBy, lastMutation = null) {
  const projectGroupMap = isPlainObject(org.projectGroupMap) ? { ...org.projectGroupMap } : {};
  const projects = Array.isArray(org.projects)
    ? org.projects.map((p) => ({
        id: p.id,
        aliases: Array.isArray(p.aliases) ? [...p.aliases] : [],
        name: p.name,
        ...(p.icon ? { icon: p.icon } : {}),
        rootPath: p.rootPath,
        uri: p.uri,
        groupId: p.groupId || projectGroupMap[p.id] || null
      }))
    : [];
  return {
    revision: org.revision,
    updatedAt: org.updatedAt,
    updatedBy: updatedBy || org.updatedBy || null,
    pins: org.pins,
    groups: org.groups,
    projects,
    collapsedNodes: org.collapsedNodes || { projects: {}, worktrees: {} },
    projectGroupMap,
    sessionGroupMap: isPlainObject(org.sessionGroupMap) ? { ...org.sessionGroupMap } : {},
    sessionProjectOverrides: isPlainObject(org.sessionProjectOverrides) ? { ...org.sessionProjectOverrides } : {},
    archivedSessionIds: Object.keys(org.archivedSessions || {}),
    deletedSessionIds: Object.keys(org.deletedSessions || {}),
    groupOrder: org.groupOrder,
    projectOrder: org.projectOrder,
    sessionOrder: org.sessionOrder,
    archivedCount: Object.keys(org.archivedSessions || {}).length,
    ...(isPlainObject(lastMutation) ? { lastMutation } : {})
  };
}

function remapProjectIdReferences(org, oldId, canonicalId) {
  if (!oldId || !canonicalId || oldId === canonicalId) return;
  if (org.pins.projects.includes(oldId)) {
    org.pins.projects = dedupeStrings(org.pins.projects.map((id) => (id === oldId ? canonicalId : id)));
    if (org.pinTimestamps.projects[oldId] && !org.pinTimestamps.projects[canonicalId]) {
      org.pinTimestamps.projects[canonicalId] = org.pinTimestamps.projects[oldId];
    }
    delete org.pinTimestamps.projects[oldId];
  }
  if (org.projectGroupMap[oldId]) {
    if (!org.projectGroupMap[canonicalId]) {
      org.projectGroupMap[canonicalId] = org.projectGroupMap[oldId];
    }
    delete org.projectGroupMap[oldId];
  }
  for (const g of org.groups) {
    if (g.projectIds.includes(oldId)) {
      g.projectIds = dedupeStrings(g.projectIds.map((id) => (id === oldId ? canonicalId : id)));
    }
  }
  for (const container of Object.values(org.projectOrder)) {
    if (!isPlainObject(container)) continue;
    for (const zone of ['pinned', 'normal']) {
      if (Array.isArray(container[zone]) && container[zone].includes(oldId)) {
        container[zone] = dedupeStrings(container[zone].map((id) => (id === oldId ? canonicalId : id)));
      }
    }
  }
  for (const [cid, pid] of Object.entries(org.sessionProjectOverrides)) {
    if (pid === oldId) org.sessionProjectOverrides[cid] = canonicalId;
  }
  if (org.sessionOrder[oldId] && !org.sessionOrder[canonicalId]) {
    org.sessionOrder[canonicalId] = org.sessionOrder[oldId];
    delete org.sessionOrder[oldId];
  }
  if (org.collapsedNodes?.projects?.[oldId]) {
    org.collapsedNodes.projects[canonicalId] = true;
    delete org.collapsedNodes.projects[oldId];
  }
  if (isPlainObject(org.archivedProjects) && org.archivedProjects[oldId]) {
    if (!org.archivedProjects[canonicalId]) {
      org.archivedProjects[canonicalId] = org.archivedProjects[oldId];
    }
    delete org.archivedProjects[oldId];
  }
}

/** @param {any} org @param {{ id?: string, rootPath?: string, workspaceUri?: string }} [query] @param {{ includeCliTrusted?: boolean }} [opts] */
function findPersistedProject(org, { id, rootPath, workspaceUri } = {}, { includeCliTrusted = true } = {}) {
  const buckets = includeCliTrusted && Array.isArray(org.cliTrustedProjects) && org.cliTrustedProjects.length > 0
    ? [org.projects, org.cliTrustedProjects]
    : [org.projects];
  const normPath = normalizeLocalPath(rootPath || workspaceUri);
  if (normPath) {
    const keys = getPathLookupKeys(normPath);
    for (const bucket of buckets) {
      for (const proj of bucket) {
        const projKeys = getPathLookupKeys(proj.rootPath);
        if (projKeys.some((k) => keys.includes(k))) {
          return proj;
        }
      }
    }
  }
  const cleanId = typeof id === 'string' ? id.trim() : '';
  if (cleanId) {
    for (const bucket of buckets) {
      const direct = bucket.find((p) => p.id === cleanId);
      if (direct) return direct;
      const byAlias = bucket.find((p) => Array.isArray(p.aliases) && p.aliases.includes(cleanId));
      if (byAlias) return byAlias;
    }
  }
  return null;
}

function computeKnownAliasesForPath(normPath, extraIds = []) {
  const aliases = [...extraIds];
  if (normPath) {
    const wsId = deriveWorkspaceProjectId(normPath);
    const appId = makeAppSyncedProjectId(normPath);
    const impId = makeImplicitProjectId(normPath);
    if (wsId) aliases.push(wsId);
    if (appId) aliases.push(appId);
    if (impId) aliases.push(impId);
  }
  return dedupeStrings(aliases);
}

function removeFromOrderArray(arr, id) {
  if (!Array.isArray(arr)) return arr;
  return arr.filter((x) => x !== id);
}

function parseWorkspaceUrisField(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.filter((u) => typeof u === 'string' && u.trim());
  const str = String(raw).trim();
  if (!str) return [];
  if (str.startsWith('[')) {
    try {
      const parsed = JSON.parse(str);
      if (Array.isArray(parsed)) return parsed.filter((u) => typeof u === 'string' && u.trim());
    } catch {}
  }
  return str.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);
}

function pickPrimaryWorkspaceUri(uris) {
  const list = Array.isArray(uris) ? uris : [];
  const real = list.find((u) => u && !isTempBridgeWorkspace(u));
  return real || list[0] || null;
}

const NATIVE_PROJECT_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isNativeProjectUuid(id) {
  return NATIVE_PROJECT_UUID_RE.test(String(id || '').trim());
}

function isGenericDbProjectId(id) {
  const s = String(id || '').trim().toLowerCase();
  return !s
    || s === 'default'
    || s === 'default-cli-project'
    || s === 'outside-of-project'
    || s === 'unknown'
    || s === 'none'
    || s === 'null';
}

function extractWorkspaceDisplayName(uriOrPath) {
  const norm = normalizeUriToPath(uriOrPath);
  if (!norm) return '';
  const parts = norm.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || norm;
}

const CONVERSATION_DB_CACHE_MAX = 16;
const conversationDbCache = new Map(); // dbPath -> { dbMtimeMs, dbSize, walMtimeMs, walSize, rows }
const conversationParentsCache = new Map(); // dbPath -> { dbMtimeMs, dbSize, walMtimeMs, walSize, byId }

function clearConversationSummariesDbCache() {
  conversationDbCache.clear();
  conversationParentsCache.clear();
}

function getSqliteFileSignature(dbPath) {
  try {
    const dbStat = fs.statSync(dbPath, { throwIfNoEntry: false });
    if (!dbStat) return null;
    const walStat = fs.statSync(`${dbPath}-wal`, { throwIfNoEntry: false });
    return {
      dbMtimeMs: dbStat.mtimeMs,
      dbSize: dbStat.size,
      walMtimeMs: walStat ? walStat.mtimeMs : -1,
      walSize: walStat ? walStat.size : -1
    };
  } catch {
    return null;
  }
}

function readConversationSummariesDb(dbPath, options = {}) {
  if (!dbPath) return [];
  const sig = getSqliteFileSignature(dbPath);
  if (!sig) {
    conversationDbCache.delete(dbPath);
    return [];
  }

  const cached = conversationDbCache.get(dbPath);
  if (
    !options.bypassCache &&
    cached &&
    cached.dbMtimeMs === sig.dbMtimeMs &&
    cached.dbSize === sig.dbSize &&
    cached.walMtimeMs === sig.walMtimeMs &&
    cached.walSize === sig.walSize
  ) {
    return cached.rows;
  }

  const sqlWithKilled = `
    SELECT conversation_id, title, preview, step_count, last_modified_time,
           workspace_uris, status, source, project_id, agent_name,
           parent_conversation_id, nesting_depth, group_id,
           last_user_input_step_index, last_user_input_time, killed
    FROM conversation_summaries
    ORDER BY last_modified_time DESC
    LIMIT 2000
  `;
  const sqlWithUserInput = `
    SELECT conversation_id, title, preview, step_count, last_modified_time,
           workspace_uris, status, source, project_id, agent_name,
           parent_conversation_id, nesting_depth, group_id,
           last_user_input_step_index, last_user_input_time
    FROM conversation_summaries
    ORDER BY last_modified_time DESC
    LIMIT 2000
  `;
  const sqlLegacy = `
    SELECT conversation_id, title, preview, step_count, last_modified_time,
           workspace_uris, status, source, project_id, agent_name,
           parent_conversation_id, nesting_depth, group_id
    FROM conversation_summaries
    ORDER BY last_modified_time DESC
    LIMIT 2000
  `;
  const DbCtor = options.DatabaseSync !== undefined ? options.DatabaseSync : DatabaseSync;
  const execFn = options.execFileSync || execFileSync;

  let rows = null;
  if (DbCtor) {
    let db = null;
    try {
      db = new DbCtor(dbPath, { readOnly: true });
      let queried;
      try {
        queried = db.prepare(sqlWithKilled).all();
      } catch {
        try {
          queried = db.prepare(sqlWithUserInput).all();
        } catch {
          queried = db.prepare(sqlLegacy).all();
        }
      }
      rows = Array.isArray(queried) ? queried : [];
    } catch {
      // Fallback to sqlite3 CLI
    } finally {
      try { db?.close(); } catch {}
    }
  }
  if (rows === null) {
    try {
      let out;
      try {
        out = execFn('sqlite3', ['-readonly', '-json', dbPath, sqlWithKilled], {
          encoding: 'utf8',
          timeout: 3000,
          maxBuffer: 8 * 1024 * 1024
        });
      } catch {
        try {
          out = execFn('sqlite3', ['-readonly', '-json', dbPath, sqlWithUserInput], {
            encoding: 'utf8',
            timeout: 3000,
            maxBuffer: 8 * 1024 * 1024
          });
        } catch {
          out = execFn('sqlite3', ['-readonly', '-json', dbPath, sqlLegacy], {
            encoding: 'utf8',
            timeout: 3000,
            maxBuffer: 8 * 1024 * 1024
          });
        }
      }
      const parsed = JSON.parse(out || '[]');
      rows = Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  if (conversationDbCache.size >= CONVERSATION_DB_CACHE_MAX && !conversationDbCache.has(dbPath)) {
    const oldestKey = conversationDbCache.keys().next().value;
    if (oldestKey !== undefined) conversationDbCache.delete(oldestKey);
  }
  conversationDbCache.set(dbPath, { ...sig, rows });
  return rows;
}

function readConversationParentsDb(dbPath, options = {}) {
  if (!dbPath) return new Map();
  const sig = getSqliteFileSignature(dbPath);
  if (!sig) {
    conversationParentsCache.delete(dbPath);
    return new Map();
  }

  const cached = conversationParentsCache.get(dbPath);
  if (
    !options.bypassCache &&
    cached &&
    cached.dbMtimeMs === sig.dbMtimeMs &&
    cached.dbSize === sig.dbSize &&
    cached.walMtimeMs === sig.walMtimeMs &&
    cached.walSize === sig.walSize
  ) {
    return cached.byId;
  }

  const sql = `
    SELECT conversation_id, parent_id
    FROM conversation_parents
  `;
  const DbCtor = options.DatabaseSync !== undefined ? options.DatabaseSync : DatabaseSync;
  const execFn = options.execFileSync || execFileSync;

  let rows = null;
  if (DbCtor) {
    let db = null;
    try {
      db = new DbCtor(dbPath, { readOnly: true });
      const queried = db.prepare(sql).all();
      rows = Array.isArray(queried) ? queried : [];
    } catch {
      // Table may not exist in older DBs or test fixtures; fall back cleanly
    } finally {
      try { db?.close(); } catch {}
    }
  }
  if (rows === null && !DbCtor) {
    try {
      const out = execFn('sqlite3', ['-readonly', '-json', dbPath, sql], {
        encoding: 'utf8',
        timeout: 3000,
        maxBuffer: 4 * 1024 * 1024
      });
      const parsed = JSON.parse(out || '[]');
      rows = Array.isArray(parsed) ? parsed : [];
    } catch {
      rows = [];
    }
  }

  const byId = new Map();
  for (const row of (Array.isArray(rows) ? rows : [])) {
    const cid = String(row?.conversation_id || '').trim();
    const pid = String(row?.parent_id || '').trim();
    if (cid && pid) byId.set(cid, pid);
  }

  if (conversationParentsCache.size >= CONVERSATION_DB_CACHE_MAX && !conversationParentsCache.has(dbPath)) {
    const oldestKey = conversationParentsCache.keys().next().value;
    if (oldestKey !== undefined) conversationParentsCache.delete(oldestKey);
  }
  conversationParentsCache.set(dbPath, { ...sig, byId });
  return byId;
}

/**
 * Aggregates flat project entries belonging to the same Git repository into one parent
 * project node with deterministic Worktree subgroups, while keeping single-workspace
 * repositories and plain folders completely flat (`isMultiWorktree: false`).
 */
function aggregateWorktreeProjects({
  projects = [],
  sessions = [],
  persistedOrg = null,
  worktreeDiscovery = null,
  includeSubagents = false,
  includeCliSessions = false,
  includeWorktreeSwarmWorkers = false
} = {}) {
  const org = persistedOrg || createEmptyPersistedOrg();
  const collapsedProjects = org.collapsedNodes?.projects || {};
  const collapsedWorktrees = org.collapsedNodes?.worktrees || {};
  const tombstones = org.worktreeTombstones || {};
  const archivedWorktreesMap = isPlainObject(org.archivedWorktrees) ? org.archivedWorktrees : {};
  const worktreeNamesMap = isPlainObject(org.worktreeNames) ? org.worktreeNames : {};

  // Pre-collect session raw paths to match worktrees and tombstones
  const allKnownWorktrees = [];
  const repoCacheByKey = new Map();

  for (const proj of projects) {
    const rawRoot = proj?.rootPath || proj?.path || '';
    if (!rawRoot || !worktreeDiscovery) continue;
    const snap = worktreeDiscovery.getCachedSnapshot(rawRoot);
    if (snap && snap.isGitRepo && Array.isArray(snap.worktrees) && snap.worktrees.length > 0) {
      const repoKey = canonicalKey(snap.repoRoot);
      if (!repoCacheByKey.has(repoKey)) {
        repoCacheByKey.set(repoKey, snap);
        for (const wt of snap.worktrees) {
          allKnownWorktrees.push({ ...wt, repoRootPath: snap.repoRoot, repoKey });
        }
      }
    }
  }

  // Include tombstones whose path is not currently in live worktrees
  const liveWtKeys = new Set(allKnownWorktrees.map((w) => w.canonicalKey));
  for (const [wtId, tb] of Object.entries(tombstones)) {
    const tbCanon = canonicalizePath(tb.path) || normalizeLocalPath(tb.path);
    const tbKey = canonicalKey(tbCanon);
    if (!tbKey || liveWtKeys.has(tbKey)) continue;
    const repoCanon = canonicalizePath(tb.repoRootPath) || normalizeLocalPath(tb.repoRootPath);
    const repoKey = canonicalKey(repoCanon);
    allKnownWorktrees.push({
      worktreeId: wtId,
      path: tbCanon,
      canonicalKey: tbKey,
      uri: pathToFileUri(tbCanon) || '',
      displaySubpath: `../${path.basename(tbCanon)}`,
      head: '',
      headShort: '',
      branch: tb.branch || '',
      displayLabel: tb.branch || path.basename(tbCanon),
      isMain: false,
      bare: false,
      detached: false,
      locked: false,
      prunable: true,
      exists: false,
      status: 'missing',
      collapsed: Boolean(collapsedWorktrees[wtId]),
      allowed: false,
      isCurrent: false,
      repoRootPath: repoCanon,
      repoKey,
      isTombstone: true
    });
  }

  // Group projects by repoKey if multi-worktree, else keep standalone
  const groupsByRepoKey = new Map();
  const ungroupedByProj = [];
  const mergedIdToPrimaryId = new Map();

  for (const proj of projects) {
    const rawRoot = proj?.rootPath || proj?.path || '';
    const canonRoot = canonicalizePath(rawRoot) || normalizeLocalPath(rawRoot);
    const matchedWt = matchWorktreeByLongestPrefix(canonRoot, allKnownWorktrees);
    if (matchedWt && repoCacheByKey.has(matchedWt.repoKey)) {
      const snap = repoCacheByKey.get(matchedWt.repoKey);
      const repoKey = matchedWt.repoKey;
      const tbForRepo = allKnownWorktrees.filter((w) => w.repoKey === repoKey && w.isTombstone);
      // Only check if tombstones have sessions later; build candidate bucket first
      if (!groupsByRepoKey.has(repoKey)) {
        groupsByRepoKey.set(repoKey, {
          repoKey,
          repoRootPath: snap.repoRoot,
          snap,
          tombstones: tbForRepo,
          memberProjects: []
        });
      }
      groupsByRepoKey.get(repoKey).memberProjects.push(proj);
    } else {
      ungroupedByProj.push(proj);
    }
  }

  // Map sessions to worktrees first (using longest-prefix) to count sessions & check tombstones
  const sessionWtMatch = new Map();
  const wtRuntimeStats = new Map(); // worktreeId -> { sessionCount, runningCount, needsAttentionCount, latestModifiedMs, latestModifiedTime }
  for (const s of (Array.isArray(sessions) ? sessions : [])) {
    if (!s || typeof s !== 'object') continue;
    if (s.isSideQuestion || s.isInternalGhost) continue;
    if (!includeCliSessions && s.isCli) continue;
    const cid = String(s.cascadeId || s.id || '').trim();
    const binding = cid ? org.sessionWorktreeBindings?.[cid] : null;
    const candidateWsList = [
      s.workspacePath,
      s.workspaceUri,
      ...(Array.isArray(s.workspaces) ? s.workspaces.map((w) => w?.workspaceFolderAbsoluteUri || w?.workspaceUri || '') : []),
      ...(Array.isArray(s.dbWorkspaceUris) ? s.dbWorkspaceUris : []),
      binding?.workspacePath,
      binding?.workspaceUri
    ].filter(Boolean);
    const matchedWt = matchPreferredWorktreeForSession(candidateWsList, allKnownWorktrees);
    if (!matchedWt) continue;
    const allowAsSwarmWorker = Boolean(includeWorktreeSwarmWorkers && isLinkedWorktreeSwarmWorker(s, matchedWt));
    if (!includeSubagents && s.isSubagent && !allowAsSwarmWorker) continue;
    if (cid) sessionWtMatch.set(cid, matchedWt);
    const archived = Boolean(s.archived || s.nativeArchived || (cid && org.archivedSessions?.[cid]));
    if (archived) continue;
    let stat = wtRuntimeStats.get(matchedWt.worktreeId);
    if (!stat) {
      stat = { sessionCount: 0, runningCount: 0, needsAttentionCount: 0, latestModifiedMs: 0, latestModifiedTime: null };
      wtRuntimeStats.set(matchedWt.worktreeId, stat);
    }
    stat.sessionCount += 1;
    const stStr = String(s.status || '');
    const isRunning = Boolean(s.isRunning || RUNNING_STATUS_RE.test(stStr) || s.notFullyIdle);
    const modTime = isRunning
      ? (s.lastCompletedTime || s.lastCompletedAt || s.createdTime || null)
      : (s.lastCompletedTime || s.lastCompletedAt || s.lastModifiedTime || s.createdTime || null);
    const modMs = modTime ? Date.parse(modTime) : NaN;
    if (Number.isFinite(modMs) && modMs > stat.latestModifiedMs) {
      stat.latestModifiedMs = modMs;
      stat.latestModifiedTime = modTime;
    }
    if (isRunning) {
      stat.runningCount += 1;
    }
    if (s.needsAttention || /PENDING|WAITING|ERROR/i.test(stStr)) {
      stat.needsAttentionCount += 1;
    }
  }

  const aggregatedProjects = [];
  const repoKeyToPrimaryProject = new Map();

  for (const bucket of groupsByRepoKey.values()) {
    const mainKey = canonicalKey(bucket.repoRootPath);
    const primary = bucket.memberProjects.find((p) => {
      const pk = canonicalKey(canonicalizePath(p.rootPath || p.path || '') || '');
      return pk === mainKey;
    }) || bucket.memberProjects[0];

    const primaryIsMain = canonicalKey(canonicalizePath(primary.rootPath || primary.path || '') || '') === mainKey;
    const hasCustomPersistedName = [...(org.projects || []), ...(org.cliTrustedProjects || [])].some((pp) => pp.id === primary.id && Boolean(pp.name));
    const unifiedName = (!primaryIsMain && !hasCustomPersistedName && bucket.repoRootPath)
      ? (extractWorkspaceDisplayName(bucket.repoRootPath) || primary.name)
      : primary.name;

    const mergedIds = bucket.memberProjects.map((p) => p.id).filter(Boolean);
    for (const mid of mergedIds) {
      mergedIdToPrimaryId.set(mid, primary.id);
    }

    // Inherit groupId / pinned / icon / archived / nativeProjectId across merged worktree projects
    let groupId = primary.groupId || null;
    let pinned = Boolean(primary.pinned);
    let icon = primary.icon || null;
    let archived = Boolean(primary.archived);
    let archivedAt = primary.archivedAt || null;
    let previousGroupId = primary.previousGroupId || null;
    let restoredAt = !archived ? (primary.restoredAt || null) : null;
    let aggSource = primary.source || 'local';
    let nativeProjectId = primary.nativeProjectId || (isNativeProjectUuid(primary.id) ? primary.id : null);
    let totalSessions = 0;
    let latestMod = primary.lastModifiedTime || null;
    const wtNativeIdByPathKey = new Map();
    for (const mp of bucket.memberProjects) {
      const mpNativeId = mp.nativeProjectId || (isNativeProjectUuid(mp.id) ? mp.id : null);
      if (mpNativeId) {
        if (!nativeProjectId) nativeProjectId = mpNativeId;
        const mpCanon = canonicalizePath(mp.rootPath || mp.path || '') || normalizeLocalPath(mp.rootPath || mp.path || '');
        const mpKey = canonicalKey(mpCanon);
        if (mpKey && !wtNativeIdByPathKey.has(mpKey)) {
          wtNativeIdByPathKey.set(mpKey, mpNativeId);
        }
      }
      if (!groupId && mp.groupId) groupId = mp.groupId;
      if (!pinned && mp.pinned) pinned = true;
      if (!icon && mp.icon) icon = mp.icon;
      if (!archived && mp.archived) {
        archived = true;
        archivedAt = mp.archivedAt || archivedAt;
        previousGroupId = mp.previousGroupId || previousGroupId;
      }
      if (mp.restoredAt && (!restoredAt || Date.parse(mp.restoredAt) > Date.parse(restoredAt))) {
        restoredAt = mp.restoredAt;
      }
      if (aggSource === 'cli-trusted' && mp.source && mp.source !== 'cli-trusted') {
        aggSource = mp.source;
      }
      totalSessions += Number(mp.sessionCount || 0);
      if (mp.lastModifiedTime && (!latestMod || Date.parse(mp.lastModifiedTime) > Date.parse(latestMod))) {
        latestMod = mp.lastModifiedTime;
      }
    }
    if (archived) {
      groupId = null;
      pinned = false;
    }

    // Keep tombstones only if they still have visible sessions
    const activeTombstones = bucket.tombstones.filter((tb) => {
      const st = wtRuntimeStats.get(tb.worktreeId);
      return st && st.sessionCount > 0;
    });

    // Keep all truly existing worktrees, plus missing/prunable worktrees only when they still hold visible sessions
    const liveOrSessionWorktrees = bucket.snap.worktrees.filter((wt) => {
      if (wt.isMain || wt.bare) return true;
      if (wt.exists !== false && !wt.prunable) return true;
      const st = wtRuntimeStats.get(wt.worktreeId);
      return Boolean(st && st.sessionCount > 0);
    });

    const combinedRawWts = [...liveOrSessionWorktrees, ...activeTombstones];
    const nonBareOrExtra = combinedRawWts.filter((wt) => !wt.bare || combinedRawWts.length > 1);
    const isMultiWorktree = nonBareOrExtra.length >= 2 || (liveOrSessionWorktrees.length === 1 && liveOrSessionWorktrees[0].bare === true);

    const enrichedWts = sortWorktreeSubgroups(combinedRawWts, wtRuntimeStats).map((wt) => {
      const st = wtRuntimeStats.get(wt.worktreeId) || { sessionCount: 0, runningCount: 0, needsAttentionCount: 0, latestModifiedTime: null };
      const wtNativeId = wtNativeIdByPathKey.get(wt.canonicalKey) || (wt.isMain ? nativeProjectId : null) || null;
      const archWtEntry = !wt.isMain ? (archivedWorktreesMap[wt.worktreeId] || null) : null;
      const wtArchived = Boolean(archWtEntry);
      const nameEntry = worktreeNamesMap[wt.worktreeId] || null;
      const customName = nameEntry && typeof nameEntry.name === 'string' && nameEntry.name.trim()
        ? nameEntry.name.trim()
        : null;
      const customNameSource = customName ? (nameEntry.source === 'auto' ? 'auto' : 'manual') : null;
      return {
        ...wt,
        ...(customName ? { customName, customNameSource } : {}),
        ...(customName && nameEntry?.signature ? { customNameSignature: nameEntry.signature } : {}),
        collapsed: Boolean(collapsedWorktrees[wt.worktreeId]),
        archived: wtArchived,
        ...(wtArchived ? { archivedAt: archWtEntry.archivedAt } : {}),
        sessionCount: st.sessionCount,
        runningCount: st.runningCount,
        needsAttentionCount: st.needsAttentionCount,
        ...(st.latestModifiedTime ? { latestSessionTime: st.latestModifiedTime } : {}),
        ...(wtNativeId ? { nativeProjectId: wtNativeId } : {})
      };
    });

    const aggCollapsed = Boolean(
      collapsedProjects[primary.id]
      || mergedIds.some((mid) => Boolean(collapsedProjects[mid]))
      || bucket.memberProjects.some((mp) => Array.isArray(mp.aliases) && mp.aliases.some((a) => Boolean(collapsedProjects[a])))
    );

    const aggProj = {
      ...primary,
      name: unifiedName,
      rootPath: bucket.repoRootPath || primary.rootPath,
      path: bucket.repoRootPath || primary.path,
      uri: (bucket.repoRootPath ? pathToFileUri(bucket.repoRootPath) : primary.uri) || primary.uri,
      groupId,
      pinned,
      archived,
      source: aggSource,
      ...(archived ? { archivedAt, previousGroupId } : {}),
      ...(!archived && restoredAt ? { restoredAt } : {}),
      ...(icon ? { icon } : {}),
      ...(nativeProjectId ? { nativeProjectId } : {}),
      sessionCount: totalSessions,
      ...(latestMod ? { lastModifiedTime: latestMod } : {}),
      collapsed: aggCollapsed,
      repoRootPath: bucket.repoRootPath,
      isGitRepo: true,
      isMultiWorktree,
      worktrees: isMultiWorktree ? enrichedWts : [],
      ...(mergedIds.length > 1 ? { mergedProjectIds: mergedIds } : {})
    };
    aggregatedProjects.push(aggProj);
    repoKeyToPrimaryProject.set(bucket.repoKey, aggProj);
  }

  for (const proj of ungroupedByProj) {
    const nativeProjectId = proj.nativeProjectId || (isNativeProjectUuid(proj.id) ? proj.id : null);
    const projCollapsed = Boolean(
      collapsedProjects[proj.id]
      || (Array.isArray(proj.aliases) && proj.aliases.some((a) => Boolean(collapsedProjects[a])))
    );
    aggregatedProjects.push({
      ...proj,
      ...(nativeProjectId ? { nativeProjectId } : {}),
      collapsed: projCollapsed,
      repoRootPath: proj.rootPath || proj.path || null,
      isGitRepo: false,
      isMultiWorktree: false,
      worktrees: []
    });
  }

  return {
    projects: aggregatedProjects,
    allKnownWorktrees,
    sessionWtMatch,
    mergedIdToPrimaryId,
    repoKeyToPrimaryProject
  };
}

/**
 * Shared session organization core backed by `~/.agy-daddy/session-org.json` (Schema v2).
 */
function createSessionOrgCore(options = {}) {
  const explicitOrgPath = options.orgPath !== undefined
    ? options.orgPath
    : (process.env.AGY_DADDY_SESSION_ORG_PATH || '');
  const orgPath = explicitOrgPath
    ? path.resolve(explicitOrgPath)
    : (explicitOrgPath === null || isTestMode() ? null : path.join(os.homedir(), '.agy-daddy', 'session-org.json'));

  const explicitDbPath = options.dbPath !== undefined
    ? options.dbPath
    : (process.env.AGY_DADDY_CONVERSATION_DB_PATH || undefined);
  const dbPath = explicitDbPath !== undefined
    ? (explicitDbPath ? path.resolve(explicitDbPath) : null)
    : (isTestMode() ? null : path.join(os.homedir(), '.gemini', 'antigravity', 'conversation_summaries.db'));

  const getAllowedRoots = typeof options.getAllowedRoots === 'function' ? options.getAllowedRoots : () => [];
  const worktreeDiscovery = options.worktreeDiscovery || null;
  const resolveSessionContainer = typeof options.resolveSessionContainer === 'function' ? options.resolveSessionContainer : null;
  const pluginId = typeof options.pluginId === 'string' && options.pluginId.trim()
    ? options.pluginId.trim()
    : 'agy-daddy.host';
  const onOrgChanged = typeof options.onOrgChanged === 'function' ? options.onOrgChanged : null;
  const onExternalOrgChanged = typeof options.onExternalOrgChanged === 'function' ? options.onExternalOrgChanged : null;

  let memoryOrg = createEmptyPersistedOrg();
  let dbCache = { loadedAt: 0, rows: [] };
  let localLoadedRevision = 0;
  let lastNotifiedRevision = 0;
  let fsWatcher = null;
  let watchDebounceTimer = null;
  const containerRevisions = new Map();

  function readDiskOrgRaw() {
    if (!orgPath || !fs.existsSync(orgPath)) return null;
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        return JSON.parse(fs.readFileSync(orgPath, 'utf8'));
      } catch (err) {
        if (TRANSIENT_FS_ERROR_CODES.has(err?.code) && attempt < 5) {
          sleepSync(10);
          continue;
        }
        return null;
      }
    }
    return null;
  }

  function loadPersistedOrg() {
    if (!orgPath) {
      return sanitizePersistedOrg(memoryOrg);
    }
    const raw = readDiskOrgRaw();
    const org = raw ? sanitizePersistedOrg(raw) : createEmptyPersistedOrg();
    if (org.revision > localLoadedRevision) {
      localLoadedRevision = org.revision;
    }
    return org;
  }

  function mutateOrgAtomically(mutatorFn, opts = {}) {
    const updatedBy = opts.updatedBy || pluginId;
    const lockPath = orgPath ? `${orgPath}.lock` : null;
    let lockToken = null;
    if (lockPath) {
      lockToken = acquireFileLockSync(lockPath);
    }
    try {
      const latest = loadPersistedOrg();
      const outcome = mutatorFn(latest);
      if (outcome && outcome.abort) {
        return outcome.result;
      }
      latest.revision = (Number.isInteger(latest.revision) ? latest.revision : 0) + 1;
      latest.updatedAt = new Date().toISOString();
      latest.updatedBy = updatedBy;
      const clean = sanitizePersistedOrg(latest);
      if (orgPath) {
        writeJsonAtomicSync(orgPath, clean);
      } else {
        memoryOrg = clean;
      }
      localLoadedRevision = clean.revision;
      lastNotifiedRevision = Math.max(lastNotifiedRevision, clean.revision);
      if (opts.emitChange !== false && onOrgChanged) {
        try {
          const lastMutation = outcome && isPlainObject(outcome.lastMutation) ? outcome.lastMutation : null;
          onOrgChanged(clean, buildOrgBusSummary(clean, updatedBy, lastMutation));
        } catch {
          // Listener failure must not break storage mutation
        }
      }
      if (outcome && Object.prototype.hasOwnProperty.call(outcome, 'buildResult')) {
        return outcome.buildResult(clean);
      }
      return { ok: true, org: clean, revision: clean.revision };
    } finally {
      if (lockPath) {
        releaseFileLockSync(lockPath, lockToken);
      }
    }
  }

  function syncFromExternalSignal(payload = {}) {
    const incomingRev = Number(payload?.revision || 0);
    const incomingMutation = isPlainObject(payload?.lastMutation) ? payload.lastMutation : null;
    if (!orgPath) {
      if (incomingRev > lastNotifiedRevision || incomingMutation) {
        localLoadedRevision = Math.max(localLoadedRevision, incomingRev);
        lastNotifiedRevision = Math.max(lastNotifiedRevision, incomingRev);
        if (onExternalOrgChanged) {
          try {
            onExternalOrgChanged(loadPersistedOrg(), payload);
          } catch {}
        }
        return true;
      }
      return false;
    }
    const prevNotifiedRev = lastNotifiedRevision;
    const disk = loadPersistedOrg();
    if (disk.revision > prevNotifiedRev || incomingRev > prevNotifiedRev || incomingMutation) {
      localLoadedRevision = Math.max(localLoadedRevision, disk.revision, incomingRev);
      lastNotifiedRevision = Math.max(prevNotifiedRev, disk.revision, incomingRev);
      if (onExternalOrgChanged) {
        try {
          onExternalOrgChanged(disk, buildOrgBusSummary(disk, disk.updatedBy, incomingMutation));
        } catch {}
      }
      return true;
    }
    return false;
  }

  function startWatching() {
    if (!orgPath || fsWatcher) return;
    if (isTestMode() && options.watchDisk !== true) return;
    try {
      const dir = path.dirname(orgPath);
      const base = path.basename(orgPath);
      fs.mkdirSync(dir, { recursive: true });
      fsWatcher = fs.watch(dir, { persistent: false }, (_eventType, filename) => {
        if (filename && String(filename) !== base) return;
        if (watchDebounceTimer) clearTimeout(watchDebounceTimer);
        watchDebounceTimer = setTimeout(() => {
          watchDebounceTimer = null;
          const prevNotifiedRev = lastNotifiedRevision;
          const disk = loadPersistedOrg();
          if (disk.revision > prevNotifiedRev && onExternalOrgChanged) {
            lastNotifiedRevision = Math.max(prevNotifiedRev, disk.revision);
            try {
              onExternalOrgChanged(disk, buildOrgBusSummary(disk, disk.updatedBy));
            } catch {}
          }
        }, WATCH_DEBOUNCE_MS);
        watchDebounceTimer.unref?.();
      });
      fsWatcher.unref?.();
    } catch {
      fsWatcher = null;
    }
  }

  function dispose() {
    if (watchDebounceTimer) {
      clearTimeout(watchDebounceTimer);
      watchDebounceTimer = null;
    }
    if (fsWatcher) {
      try { fsWatcher.close(); } catch {}
      fsWatcher = null;
    }
  }

  if (options.watchDisk === true || (!isTestMode() && orgPath)) {
    startWatching();
  }

  function materializeProjectInOrg(org, candidate = {}) {
    if (!Array.isArray(org.cliTrustedProjects)) org.cliTrustedProjects = [];
    const normPath = normalizeLocalPath(candidate.rootPath || candidate.path || candidate.workspaceUri);
    const resolvedSource = typeof candidate.source === 'string' && candidate.source.trim()
      ? candidate.source.trim()
      : (candidate.syncedFromApp ? 'app' : 'local');
    const existing = findPersistedProject(org, {
      id: candidate.id,
      rootPath: normPath,
      workspaceUri: candidate.workspaceUri
    }, { includeCliTrusted: false });

    if (existing) {
      const extraAliases = [];
      if (candidate.id && candidate.id !== existing.id) extraAliases.push(candidate.id);
      if (Array.isArray(candidate.aliases)) extraAliases.push(...candidate.aliases);
      const mergedAliases = computeKnownAliasesForPath(existing.rootPath, [...(existing.aliases || []), ...extraAliases])
        .filter((a) => a !== existing.id);
      existing.aliases = mergedAliases;
      for (const alias of mergedAliases) {
        remapProjectIdReferences(org, alias, existing.id);
      }
      return existing;
    }

    const existingCli = findPersistedProject(org, {
      id: candidate.id,
      rootPath: normPath,
      workspaceUri: candidate.workspaceUri
    }, { includeCliTrusted: true });

    if (existingCli) {
      const extraAliases = [];
      if (candidate.id && candidate.id !== existingCli.id) extraAliases.push(candidate.id);
      if (Array.isArray(candidate.aliases)) extraAliases.push(...candidate.aliases);
      const mergedAliases = computeKnownAliasesForPath(existingCli.rootPath, [...(existingCli.aliases || []), ...extraAliases])
        .filter((a) => a !== existingCli.id);
      existingCli.aliases = mergedAliases;
      for (const alias of mergedAliases) {
        remapProjectIdReferences(org, alias, existingCli.id);
      }
      if (resolvedSource !== 'cli-trusted') {
        if (typeof candidate.name === 'string' && candidate.name.trim()) {
          existingCli.name = candidate.name.trim();
        }
        if (Object.prototype.hasOwnProperty.call(candidate, 'icon') && candidate.icon !== undefined) {
          const iconCheck = sanitizeEntityIcon(candidate.icon);
          if (iconCheck.ok && iconCheck.value) {
            existingCli.icon = iconCheck.value;
          } else if (candidate.icon === null || candidate.icon === '') {
            delete existingCli.icon;
          }
        }
        if (Object.prototype.hasOwnProperty.call(candidate, 'remote')) {
          const nextRemote = sanitizeRemoteMeta(candidate.remote);
          if (nextRemote) {
            existingCli.remote = nextRemote;
          }
        }
        if (Object.prototype.hasOwnProperty.call(candidate, 'groupId') && candidate.groupId !== undefined) {
          const prevGid = existingCli.groupId || org.projectGroupMap[existingCli.id] || null;
          const nextGid = typeof candidate.groupId === 'string' && candidate.groupId.trim() && org.groups.some((g) => g.id === candidate.groupId.trim())
            ? candidate.groupId.trim()
            : null;
          existingCli.groupId = nextGid;
          if (nextGid) {
            org.projectGroupMap[existingCli.id] = nextGid;
          } else {
            delete org.projectGroupMap[existingCli.id];
          }
          for (const grp of org.groups) {
            if (!Array.isArray(grp.projectIds)) grp.projectIds = [];
            grp.projectIds = grp.projectIds.filter((pid) => pid !== existingCli.id);
            if (nextGid && grp.id === nextGid) {
              grp.projectIds.push(existingCli.id);
            }
          }
          if (isPlainObject(org.projectOrder)) {
            if (prevGid !== nextGid) {
              const prevKey = prevGid || '__ungrouped__';
              const prevBucket = org.projectOrder[prevKey];
              if (prevBucket && isPlainObject(prevBucket)) {
                if (Array.isArray(prevBucket.pinned)) {
                  prevBucket.pinned = removeFromOrderArray(prevBucket.pinned, existingCli.id);
                }
                if (Array.isArray(prevBucket.normal)) {
                  prevBucket.normal = removeFromOrderArray(prevBucket.normal, existingCli.id);
                }
              }
            }
            const nextKey = nextGid || '__ungrouped__';
            const nextBucket = org.projectOrder[nextKey];
            if (nextBucket && isPlainObject(nextBucket)) {
              if (!Array.isArray(nextBucket.pinned)) nextBucket.pinned = [];
              if (!Array.isArray(nextBucket.normal)) nextBucket.normal = [];
              const isPinned = Array.isArray(org.pins?.projects) && org.pins.projects.includes(existingCli.id);
              if (isPinned) {
                nextBucket.normal = removeFromOrderArray(nextBucket.normal, existingCli.id);
                if (!nextBucket.pinned.includes(existingCli.id)) {
                  nextBucket.pinned.push(existingCli.id);
                }
              } else if (prevGid !== nextGid) {
                nextBucket.pinned = removeFromOrderArray(nextBucket.pinned, existingCli.id);
                nextBucket.normal = [
                  existingCli.id,
                  ...removeFromOrderArray(nextBucket.normal, existingCli.id)
                ];
              }
            }
          }
        }
        if (isPlainObject(org.archivedProjects)) {
          delete org.archivedProjects[existingCli.id];
          for (const al of existingCli.aliases) {
            delete org.archivedProjects[al];
          }
        }
        if (isPlainObject(org.deletedProjects) && existingCli.rootPath) {
          const pathKeys = new Set(getPathLookupKeys(existingCli.rootPath));
          for (const [dk, dv] of Object.entries(org.deletedProjects)) {
            const dId = dv?.id || dk;
            const dKeys = dv?.rootPath ? getPathLookupKeys(dv.rootPath) : [];
            if (
              dk === existingCli.id
              || dId === existingCli.id
              || existingCli.aliases.includes(dId)
              || dKeys.some((k) => pathKeys.has(k))
            ) {
              delete org.deletedProjects[dk];
            }
          }
        }
        org.cliTrustedProjects = org.cliTrustedProjects.filter((p) => p !== existingCli);
        existingCli.source = resolvedSource;
        existingCli.syncedFromApp = Boolean(candidate.syncedFromApp || existingCli.syncedFromApp);
        existingCli.updatedAt = new Date().toISOString();
        org.projects.push(existingCli);
      }
      return existingCli;
    }

    if (!normPath) return null;

    const rawId = typeof candidate.id === 'string' ? candidate.id.trim() : '';
    const stableId = rawId || makeStableProjectId(normPath);
    const aliases = computeKnownAliasesForPath(normPath, Array.isArray(candidate.aliases) ? candidate.aliases : [])
      .filter((a) => a !== stableId);

    const nowIso = new Date().toISOString();
    const gid = typeof candidate.groupId === 'string' && org.groups.some((g) => g.id === candidate.groupId.trim())
      ? candidate.groupId.trim()
      : null;

    const iconCheck = sanitizeEntityIcon(candidate.icon);
    const entryIcon = iconCheck.ok ? iconCheck.value : null;

    const entry = {
      id: stableId,
      aliases,
      name: String(candidate.name || path.basename(normPath) || stableId).trim() || stableId,
      ...(entryIcon ? { icon: entryIcon } : {}),
      rootPath: normPath,
      uri: pathToFileUri(normPath) || '',
      groupId: gid,
      source: resolvedSource,
      syncedFromApp: Boolean(candidate.syncedFromApp),
      ...(sanitizeRemoteMeta(candidate.remote) ? { remote: sanitizeRemoteMeta(candidate.remote) } : {}),
      createdAt: typeof candidate.createdAt === 'string' && candidate.createdAt.trim() ? candidate.createdAt.trim() : nowIso,
      updatedAt: nowIso
    };
    if (entry.source === 'cli-trusted') {
      org.cliTrustedProjects.push(entry);
    } else {
      org.projects.push(entry);
    }
    if (isPlainObject(org.deletedProjects)) {
      const pathKeys = new Set(getPathLookupKeys(normPath));
      for (const [dk, dv] of Object.entries(org.deletedProjects)) {
        const dId = dv?.id || dk;
        const dKeys = dv?.rootPath ? getPathLookupKeys(dv.rootPath) : [];
        if (
          dk === entry.id
          || dId === entry.id
          || aliases.includes(dId)
          || dKeys.some((k) => pathKeys.has(k))
        ) {
          delete org.deletedProjects[dk];
        }
      }
    }

    for (const alias of aliases) {
      remapProjectIdReferences(org, alias, entry.id);
    }
    if (org.projectGroupMap[entry.id] && !entry.groupId) {
      const mappedGid = org.projectGroupMap[entry.id];
      if (org.groups.some((g) => g.id === mappedGid)) entry.groupId = mappedGid;
      else delete org.projectGroupMap[entry.id];
    } else if (entry.groupId) {
      org.projectGroupMap[entry.id] = entry.groupId;
    }
    if (entry.groupId) {
      const grp = org.groups.find((g) => g.id === entry.groupId);
      if (grp && !grp.projectIds.includes(entry.id)) {
        grp.projectIds.push(entry.id);
      }
    }
    return entry;
  }

  function migrateWorkspaceMetaV1(legacyMeta) {
    if (!isPlainObject(legacyMeta)) {
      return { ok: true, migrated: false };
    }
    const hasLegacyContent = (
      (Array.isArray(legacyMeta.projects) && legacyMeta.projects.length > 0)
      || (Array.isArray(legacyMeta.groups) && legacyMeta.groups.length > 0)
      || (isPlainObject(legacyMeta.pinnedSessions) && Object.keys(legacyMeta.pinnedSessions).length > 0)
      || (isPlainObject(legacyMeta.sessionProjectOverrides) && Object.keys(legacyMeta.sessionProjectOverrides).length > 0)
      || (typeof legacyMeta.defaultSessionPath === 'string' && legacyMeta.defaultSessionPath.trim().length > 0)
    );
    if (!hasLegacyContent) {
      return { ok: true, migrated: false };
    }

    const current = loadPersistedOrg();
    if (current.migrations?.workspaceMetaV1At) {
      return { ok: true, migrated: false, alreadyMigratedAt: current.migrations.workspaceMetaV1At };
    }

    if (orgPath && fs.existsSync(orgPath)) {
      const rawDisk = readDiskOrgRaw();
      const bakPath = orgPath.replace(/\.json$/i, '.v1.bak.json');
      if (rawDisk && (rawDisk.version === 1 || rawDisk.version === undefined) && !fs.existsSync(bakPath)) {
        try {
          writeJsonAtomicSync(bakPath, rawDisk);
        } catch {}
      }
    }

    return mutateOrgAtomically((org) => {
      if (org.migrations?.workspaceMetaV1At) {
        return { abort: true, result: { ok: true, migrated: false, alreadyMigratedAt: org.migrations.workspaceMetaV1At } };
      }

      const nowIso = new Date().toISOString();
      if (!org.defaultSessionPath && typeof legacyMeta.defaultSessionPath === 'string' && legacyMeta.defaultSessionPath.trim()) {
        const normDef = normalizeLocalPath(legacyMeta.defaultSessionPath);
        if (normDef) org.defaultSessionPath = normDef;
      }

      if (Array.isArray(legacyMeta.groups)) {
        const orderedLegacyGroups = [...legacyMeta.groups].sort(
          (a, b) => (Number(a?.sortOrder ?? a?.order ?? 0) - Number(b?.sortOrder ?? b?.order ?? 0))
        );
        for (const lg of orderedLegacyGroups) {
          if (!isPlainObject(lg) || !String(lg.id || '').trim()) continue;
          const gid = String(lg.id).trim();
          const existingIdx = org.groups.findIndex((g) => g.id === gid);
          if (existingIdx >= 0) {
            org.groups[existingIdx] = {
              ...org.groups[existingIdx],
              collapsed: Boolean(lg.collapsed ?? org.groups[existingIdx].collapsed),
              name: String(lg.name || org.groups[existingIdx].name).trim() || org.groups[existingIdx].name
            };
          } else {
            org.groups.push({
              id: gid,
              name: String(lg.name || gid).trim() || gid,
              source: 'user',
              collapsed: Boolean(lg.collapsed),
              order: Number.isFinite(Number(lg.sortOrder ?? lg.order)) ? Number(lg.sortOrder ?? lg.order) : org.groups.length,
              projectIds: [],
              workspaceUris: [],
              sessionIds: [],
              createdAt: lg.createdAt || nowIso,
              updatedAt: lg.updatedAt || nowIso
            });
          }
          if (org.pins.groups.includes(gid)) {
            if (!org.groupOrder.pinned.includes(gid)) org.groupOrder.pinned.push(gid);
          } else if (!org.groupOrder.normal.includes(gid)) {
            org.groupOrder.normal.push(gid);
          }
        }
      }

      const legacyProjectIdMap = new Map();
      if (Array.isArray(legacyMeta.projects)) {
        for (const lp of legacyMeta.projects) {
          if (!isPlainObject(lp) || !String(lp.id || '').trim()) continue;
          const normRoot = normalizeLocalPath(lp.rootPath);
          if (!normRoot) continue;
          const existing = findPersistedProject(org, { id: lp.id, rootPath: normRoot });
          if (existing) {
            legacyProjectIdMap.set(lp.id, existing.id);
            existing.name = String(lp.name || existing.name).trim() || existing.name;
            if (lp.groupId && org.groups.some((g) => g.id === lp.groupId)) {
              existing.groupId = lp.groupId;
              org.projectGroupMap[existing.id] = lp.groupId;
            }
            const extraAliases = computeKnownAliasesForPath(normRoot, [lp.id, ...(existing.aliases || [])])
              .filter((a) => a !== existing.id);
            existing.aliases = extraAliases;
            for (const alias of extraAliases) {
              remapProjectIdReferences(org, alias, existing.id);
            }
          } else {
            const materialized = materializeProjectInOrg(org, {
              id: lp.id,
              name: lp.name,
              rootPath: normRoot,
              groupId: lp.groupId || null,
              source: lp.source || (lp.syncedFromApp ? 'app' : 'local'),
              syncedFromApp: Boolean(lp.syncedFromApp),
              createdAt: lp.createdAt,
              updatedAt: lp.updatedAt
            });
            if (materialized) {
              legacyProjectIdMap.set(lp.id, materialized.id);
            }
          }
        }
      }

      if (isPlainObject(legacyMeta.pinnedSessions)) {
        for (const [cid, entry] of Object.entries(legacyMeta.pinnedSessions)) {
          const cleanCid = String(cid || '').trim();
          if (!cleanCid || !isPlainObject(entry)) continue;
          if (!org.pins.sessions.includes(cleanCid)) {
            org.pins.sessions.push(cleanCid);
          }
          if (typeof entry.pinnedAt === 'string' && entry.pinnedAt.trim()) {
            org.pinTimestamps.sessions[cleanCid] = entry.pinnedAt.trim();
          }
        }
      }

      if (isPlainObject(legacyMeta.sessionProjectOverrides)) {
        for (const [cid, pid] of Object.entries(legacyMeta.sessionProjectOverrides)) {
          const cleanCid = String(cid || '').trim();
          if (!cleanCid) continue;
          if (Object.prototype.hasOwnProperty.call(org.sessionProjectOverrides, cleanCid)) continue;
          if (pid === null) {
            org.sessionProjectOverrides[cleanCid] = null;
          } else if (typeof pid === 'string' && pid.trim()) {
            const cleanPid = pid.trim();
            org.sessionProjectOverrides[cleanCid] = legacyProjectIdMap.get(cleanPid) || cleanPid;
          }
        }
      }

      org.migrations = {
        ...org.migrations,
        workspaceMetaV1At: nowIso
      };

      return {
        buildResult: (saved) => ({ ok: true, migrated: true, revision: saved.revision, org: saved })
      };
    });
  }

  function buildOrgSnapshot(org, { includeArchived = false } = {}) {
    const pinnedGroupsSet = new Set(org.pins.groups);
    const pinnedProjectsSet = new Set(org.pins.projects);
    const collapsedProjects = org.collapsedNodes?.projects || {};
    const archivedProjectsMap = isPlainObject(org.archivedProjects) ? org.archivedProjects : {};
    const restoredProjectsMap = isPlainObject(org.restoredProjects) ? org.restoredProjects : {};
    const enrichedGroups = org.groups.map((g) => ({
      ...g,
      pinned: pinnedGroupsSet.has(g.id)
    }));
    const rawProjects = org.projects.map((p) => {
      const archEntry = archivedProjectsMap[p.id]
        || (Array.isArray(p.aliases) ? p.aliases.map((a) => archivedProjectsMap[a]).find(Boolean) : null)
        || null;
      const isArchived = Boolean(archEntry);
      const restoredEntry = !isArchived
        ? (restoredProjectsMap[p.id]
          || (Array.isArray(p.aliases) ? p.aliases.map((a) => restoredProjectsMap[a]).find(Boolean) : null)
          || null)
        : null;
      return {
        ...p,
        groupId: isArchived ? null : (org.projectGroupMap[p.id] ?? p.groupId ?? null),
        pinned: isArchived ? false : pinnedProjectsSet.has(p.id),
        archived: isArchived,
        ...(isArchived ? { archivedAt: archEntry.archivedAt, previousGroupId: archEntry.previousGroupId || null } : {}),
        ...(restoredEntry?.restoredAt ? { restoredAt: restoredEntry.restoredAt } : {}),
        collapsed: Boolean(collapsedProjects[p.id])
      };
    });
    const agg = worktreeDiscovery
      ? aggregateWorktreeProjects({ projects: rawProjects, persistedOrg: org, worktreeDiscovery })
      : {
          projects: rawProjects.map((p) => ({
            ...p,
            repoRootPath: p.rootPath || null,
            isMultiWorktree: false,
            worktrees: []
          }))
        };
    const out = {
      ok: true,
      version: 2,
      revision: org.revision,
      updatedAt: org.updatedAt,
      defaultSessionPath: org.defaultSessionPath || path.join(os.homedir(), 'antigravity-workspace'),
      groups: enrichedGroups,
      projects: agg.projects,
      collapsedNodes: org.collapsedNodes || { projects: {}, worktrees: {} },
      pins: org.pins,
      pinTimestamps: org.pinTimestamps,
      projectGroupMap: org.projectGroupMap,
      sessionGroupMap: org.sessionGroupMap,
      sessionProjectOverrides: org.sessionProjectOverrides,
      groupOrder: org.groupOrder,
      projectOrder: org.projectOrder,
      sessionOrder: org.sessionOrder,
      worktreeTombstones: org.worktreeTombstones || {},
      worktreeNames: isPlainObject(org.worktreeNames) ? org.worktreeNames : {},
      archivedCount: Object.keys(org.archivedSessions || {}).length,
      archivedProjects: archivedProjectsMap,
      archivedProjectCount: Object.keys(archivedProjectsMap).length,
      archivedWorktrees: isPlainObject(org.archivedWorktrees) ? org.archivedWorktrees : {},
      archivedWorktreeCount: Object.keys(isPlainObject(org.archivedWorktrees) ? org.archivedWorktrees : {}).length,
      restoredProjects: restoredProjectsMap
    };
    if (includeArchived) {
      out.archivedSessions = org.archivedSessions;
    }
    return out;
  }

  /** @param {{ type?: string, id?: string, pinned?: boolean, workspaceUri?: string, rootPath?: string, projectName?: string, source?: string }} [opts] */
  function togglePin({ type, id, pinned, workspaceUri, rootPath, projectName, source } = {}) {
    const cleanType = String(type || '').trim().toLowerCase();
    const cleanId = String(id || '').trim();
    const bucketMap = {
      session: 'sessions',
      sessions: 'sessions',
      project: 'projects',
      projects: 'projects',
      group: 'groups',
      groups: 'groups'
    };
    const bucketKey = bucketMap[cleanType];
    if (!bucketKey || !cleanId) {
      return { ok: false, statusCode: 400, error: 'INVALID_PIN_PARAMS' };
    }

    return mutateOrgAtomically((org) => {
      if (bucketKey === 'sessions') {
        if (org.deletedSessions[cleanId]) {
          return { abort: true, result: { ok: false, statusCode: 404, error: 'SESSION_NOT_FOUND' } };
        }
        const willPin = typeof pinned === 'boolean' ? pinned : !org.pins.sessions.includes(cleanId);
        if (willPin && org.archivedSessions[cleanId]) {
          return { abort: true, result: { ok: false, statusCode: 409, error: 'SESSION_ARCHIVED' } };
        }
      }

      let resolvedId = cleanId;
      if (bucketKey === 'projects') {
        const explicitSource = typeof source === 'string' && source.trim() ? source.trim() : '';
        let proj = findPersistedProject(org, { id: cleanId, rootPath, workspaceUri });
        if (!proj && (rootPath || workspaceUri)) {
          proj = materializeProjectInOrg(org, {
            id: cleanId,
            rootPath,
            workspaceUri,
            name: projectName,
            syncedFromApp: cleanId.startsWith('app:'),
            source: explicitSource || (cleanId.startsWith('app:') ? 'app' : (cleanId.startsWith('implicit:') ? 'implicit' : 'local'))
          });
        }
        if (proj) {
          resolvedId = proj.id;
        }
      }

      const list = org.pins[bucketKey] || [];
      const exists = list.includes(resolvedId);
      const nextPinned = typeof pinned === 'boolean' ? pinned : !exists;
      const nowIso = new Date().toISOString();

      if (nextPinned && !exists) {
        list.push(resolvedId);
        org.pinTimestamps[bucketKey][resolvedId] = nowIso;
      } else if (!nextPinned && exists) {
        org.pins[bucketKey] = list.filter((x) => x !== resolvedId);
        delete org.pinTimestamps[bucketKey][resolvedId];
      } else {
        org.pins[bucketKey] = list;
        if (nextPinned && !org.pinTimestamps[bucketKey][resolvedId]) {
          org.pinTimestamps[bucketKey][resolvedId] = nowIso;
        }
      }

      if (bucketKey === 'groups') {
        org.groupOrder.pinned = removeFromOrderArray(org.groupOrder.pinned, resolvedId);
        org.groupOrder.normal = removeFromOrderArray(org.groupOrder.normal, resolvedId);
        if (nextPinned && org.groupOrder.pinned.length > 0) org.groupOrder.pinned.push(resolvedId);
        if (!nextPinned && org.groupOrder.normal.length > 0) org.groupOrder.normal.unshift(resolvedId);
      } else if (bucketKey === 'projects') {
        const gid = org.projectGroupMap[resolvedId] || '__ungrouped__';
        const ord = org.projectOrder[gid];
        if (ord) {
          ord.pinned = removeFromOrderArray(ord.pinned, resolvedId);
          ord.normal = removeFromOrderArray(ord.normal, resolvedId);
          if (nextPinned && ord.pinned.length > 0) ord.pinned.push(resolvedId);
          if (!nextPinned && ord.normal.length > 0) ord.normal.unshift(resolvedId);
        }
      } else if (bucketKey === 'sessions') {
        if (Array.isArray(org.sessionOrder.__pinned__)) {
          org.sessionOrder.__pinned__ = removeFromOrderArray(org.sessionOrder.__pinned__, resolvedId);
          if (nextPinned) org.sessionOrder.__pinned__.unshift(resolvedId);
        }
        for (const [ck, ord] of Object.entries(org.sessionOrder)) {
          if (ck === '__pinned__' || !isPlainObject(ord)) continue;
          const had = (ord.pinned || []).includes(resolvedId) || (ord.normal || []).includes(resolvedId);
          if (!had) continue;
          ord.pinned = removeFromOrderArray(ord.pinned, resolvedId);
          ord.normal = removeFromOrderArray(ord.normal, resolvedId);
          if (nextPinned) ord.pinned.push(resolvedId);
          else ord.normal.unshift(resolvedId);
        }
      }

      return {
        buildResult: (saved) => ({
          ok: true,
          type: bucketKey.slice(0, -1),
          id: resolvedId,
          pinned: nextPinned,
          pinnedAt: saved.pinTimestamps[bucketKey][resolvedId] || null,
          pins: saved.pins,
          pinTimestamps: saved.pinTimestamps,
          revision: saved.revision
        })
      };
    });
  }

  function mutateGroup(body = {}) {
    if (!isPlainObject(body)) {
      return { ok: false, statusCode: 400, error: 'INVALID_GROUP_BODY' };
    }
    const action = String(body.action || 'upsert').trim().toLowerCase();

    return mutateOrgAtomically((org) => {
      if (action === 'delete') {
        const id = String(body.id || '').trim();
        if (!id) return { abort: true, result: { ok: false, statusCode: 400, error: 'MISSING_GROUP_ID' } };

        const targetGroup = org.groups.find((g) => g.id === id) || null;
        const prevOrd = org.projectOrder[id] || { pinned: [], normal: [] };
        const orderedIds = [...(prevOrd.pinned || []), ...(prevOrd.normal || [])];
        const memberSet = new Set(orderedIds);
        for (const [pid, gid] of Object.entries(org.projectGroupMap)) {
          if (gid === id) memberSet.add(pid);
        }
        for (const p of [...org.projects, ...(org.cliTrustedProjects || [])]) {
          if (p.groupId === id) memberSet.add(p.id);
        }
        for (const pid of (targetGroup?.projectIds || [])) {
          memberSet.add(pid);
        }

        const movedProjectIds = dedupeStrings([
          ...orderedIds.filter((pid) => memberSet.has(pid)),
          ...Array.from(memberSet)
        ]);
        const pinnedProjectsSet = new Set(org.pins.projects);
        const movedPinned = movedProjectIds.filter((pid) => pinnedProjectsSet.has(pid));
        const movedNormal = movedProjectIds.filter((pid) => !pinnedProjectsSet.has(pid));

        if (!org.projectOrder.__ungrouped__) {
          org.projectOrder.__ungrouped__ = { pinned: [], normal: [] };
        }
        org.projectOrder.__ungrouped__.pinned = dedupeStrings([...org.projectOrder.__ungrouped__.pinned, ...movedPinned]);
        org.projectOrder.__ungrouped__.normal = dedupeStrings([...org.projectOrder.__ungrouped__.normal, ...movedNormal]);
        delete org.projectOrder[id];

        org.groups = org.groups.filter((g) => g.id !== id);
        org.pins.groups = org.pins.groups.filter((gid) => gid !== id);
        delete org.pinTimestamps.groups[id];
        org.groupOrder.pinned = removeFromOrderArray(org.groupOrder.pinned, id);
        org.groupOrder.normal = removeFromOrderArray(org.groupOrder.normal, id);

        for (const [k, v] of Object.entries(org.projectGroupMap)) {
          if (v === id) delete org.projectGroupMap[k];
        }
        for (const p of [...org.projects, ...(org.cliTrustedProjects || [])]) {
          if (p.groupId === id) p.groupId = null;
        }
        for (const [k, v] of Object.entries(org.sessionGroupMap)) {
          if (v === id) delete org.sessionGroupMap[k];
        }

        return {
          buildResult: (saved) => ({
            ok: true,
            action: 'delete',
            id,
            movedProjectCount: movedProjectIds.length,
            movedProjectIds,
            groups: saved.groups,
            projectOrder: saved.projectOrder,
            pins: saved.pins,
            revision: saved.revision
          })
        };
      }

      if (action === 'assign') {
        const groupId = body.groupId ? String(body.groupId).trim() : null;
        let projectId = body.projectId ? String(body.projectId).trim() : '';
        const sessionId = body.sessionId ? String(body.sessionId).trim() : '';
        const workspaceUri = body.workspaceUri ? String(body.workspaceUri).trim() : '';
        const rootPath = body.rootPath ? String(body.rootPath).trim() : '';
        const explicitSource = typeof body.source === 'string' && body.source.trim() ? body.source.trim() : '';
        if (!projectId && !sessionId && !workspaceUri && !rootPath) {
          return { abort: true, result: { ok: false, statusCode: 400, error: 'MISSING_ASSIGN_TARGET' } };
        }
        if (groupId && !org.groups.some((g) => g.id === groupId)) {
          return { abort: true, result: { ok: false, statusCode: 404, error: 'GROUP_NOT_FOUND' } };
        }
        if (projectId || rootPath || workspaceUri) {
          let proj = findPersistedProject(org, { id: projectId, rootPath, workspaceUri });
          if (!proj && (rootPath || workspaceUri)) {
            proj = materializeProjectInOrg(org, {
              id: projectId,
              rootPath,
              workspaceUri,
              ...(explicitSource ? { source: explicitSource } : {})
            });
          }
          if (proj) projectId = proj.id;
        }
        if (projectId) {
          if (isPlainObject(org.archivedProjects)) {
            delete org.archivedProjects[projectId];
            const foundProj = findPersistedProject(org, { id: projectId });
            if (foundProj && Array.isArray(foundProj.aliases)) {
              for (const al of foundProj.aliases) delete org.archivedProjects[al];
            }
          }
          const prevGid = org.projectGroupMap[projectId] || '__ungrouped__';
          if (groupId) org.projectGroupMap[projectId] = groupId;
          else delete org.projectGroupMap[projectId];
          for (const p of [...org.projects, ...(org.cliTrustedProjects || [])]) {
            if (p.id === projectId) {
              p.groupId = groupId;
              p.updatedAt = new Date().toISOString();
            }
          }
          for (const g of org.groups) {
            g.projectIds = g.projectIds.filter((p) => p !== projectId);
            if (groupId && g.id === groupId) g.projectIds.push(projectId);
          }
          const nextGid = groupId || '__ungrouped__';
          if (prevGid !== nextGid) {
            const isPinned = org.pins.projects.includes(projectId);
            if (org.projectOrder[prevGid]) {
              org.projectOrder[prevGid].pinned = removeFromOrderArray(org.projectOrder[prevGid].pinned, projectId);
              org.projectOrder[prevGid].normal = removeFromOrderArray(org.projectOrder[prevGid].normal, projectId);
            }
            if (org.projectOrder[nextGid]) {
              if (isPinned) org.projectOrder[nextGid].pinned.push(projectId);
              else org.projectOrder[nextGid].normal.unshift(projectId);
            }
          }
        }
        if (sessionId) {
          if (groupId) org.sessionGroupMap[sessionId] = groupId;
          else delete org.sessionGroupMap[sessionId];
          for (const g of org.groups) {
            g.sessionIds = g.sessionIds.filter((s) => s !== sessionId);
            if (groupId && g.id === groupId) g.sessionIds.push(sessionId);
          }
        }
        if (workspaceUri) {
          const normPath = normalizeUriToPath(workspaceUri);
          for (const g of org.groups) {
            g.workspaceUris = g.workspaceUris.filter((u) => normalizeUriToPath(u) !== normPath);
            if (groupId && g.id === groupId) g.workspaceUris.push(workspaceUri);
          }
        }
        return {
          buildResult: (saved) => ({
            ok: true,
            action: 'assign',
            groupId,
            projectId: projectId || undefined,
            groups: saved.groups,
            pins: saved.pins,
            revision: saved.revision
          })
        };
      }

      const hasName = Object.prototype.hasOwnProperty.call(body, 'name');
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const id = String(body.id || '').trim() || `grp_${crypto.randomBytes(4).toString('hex')}`;
      const existingIdx = org.groups.findIndex((g) => g.id === id);
      if ((existingIdx < 0 || hasName) && (name.length < 1 || name.length > 64)) {
        return { abort: true, result: { ok: false, statusCode: 400, error: 'INVALID_GROUP_NAME' } };
      }
      const prev = existingIdx >= 0 ? org.groups[existingIdx] : null;
      let nextIcon = prev?.icon || null;
      if (Object.prototype.hasOwnProperty.call(body, 'icon')) {
        const iconCheck = sanitizeEntityIcon(body.icon);
        if (!iconCheck.ok) {
          return { abort: true, result: { ok: false, statusCode: 400, error: iconCheck.error } };
        }
        nextIcon = iconCheck.value;
      }
      const nowIso = new Date().toISOString();
      const nextGroup = {
        id,
        name: name || prev?.name || id,
        ...(nextIcon ? { icon: nextIcon } : {}),
        source: prev?.source || (body.source === 'host' ? 'host' : 'user'),
        collapsed: typeof body.collapsed === 'boolean' ? body.collapsed : Boolean(prev?.collapsed),
        order: Number.isFinite(Number(body.order)) ? Number(body.order) : (prev ? prev.order : org.groups.length),
        projectIds: Array.isArray(body.projectIds) ? dedupeStrings(body.projectIds) : (prev?.projectIds || []),
        workspaceUris: Array.isArray(body.workspaceUris) ? dedupeStrings(body.workspaceUris) : (prev?.workspaceUris || []),
        sessionIds: Array.isArray(body.sessionIds) ? dedupeStrings(body.sessionIds) : (prev?.sessionIds || []),
        createdAt: prev?.createdAt || nowIso,
        updatedAt: nowIso
      };
      if (existingIdx >= 0) {
        org.groups[existingIdx] = nextGroup;
      } else {
        org.groups.push(nextGroup);
        if (org.groupOrder.normal.length > 0 && !org.groupOrder.normal.includes(id)) {
          org.groupOrder.normal.push(id);
        }
      }
      for (const pid of nextGroup.projectIds) {
        org.projectGroupMap[pid] = id;
        const pObj = org.projects.find((p) => p.id === pid);
        if (pObj) pObj.groupId = id;
      }
      for (const sid of nextGroup.sessionIds) org.sessionGroupMap[sid] = id;
      return {
        buildResult: (saved) => ({
          ok: true,
          action: 'upsert',
          group: nextGroup,
          groups: saved.groups,
          pins: saved.pins,
          revision: saved.revision
        })
      };
    });
  }

  function mutateProject(body = {}) {
    if (!isPlainObject(body)) {
      return { ok: false, statusCode: 400, error: 'INVALID_PROJECT_BODY' };
    }
    const action = String(body.action || 'update').trim().toLowerCase();

    if (action === 'create') {
      const rawRoot = typeof body.rootPath === 'string' ? body.rootPath.trim() : '';
      const rawUri = typeof body.workspaceUri === 'string' ? body.workspaceUri.trim() : '';
      const normRoot = normalizeLocalPath(rawRoot || rawUri);
      if (!normRoot) {
        return { ok: false, statusCode: 400, error: 'INVALID_PATH' };
      }
      if (isForbiddenSystemRoot(normRoot)) {
        return { ok: false, statusCode: 403, error: 'FORBIDDEN_SYSTEM_ROOT' };
      }
      let nextName = '';
      if (Object.prototype.hasOwnProperty.call(body, 'name') && body.name !== undefined && body.name !== null) {
        nextName = typeof body.name === 'string' ? body.name.trim() : '';
        if (nextName.length > 128) {
          return { ok: false, statusCode: 400, error: 'INVALID_PROJECT_NAME' };
        }
      }
      const iconCheck = sanitizeEntityIcon(body.icon);
      if (!iconCheck.ok) {
        return { ok: false, statusCode: 400, error: iconCheck.error };
      }
      const requestedGroupId = body.groupId && String(body.groupId).trim() && String(body.groupId).trim() !== '__ungrouped__'
        ? String(body.groupId).trim()
        : null;

      return mutateOrgAtomically((org) => {
        if (requestedGroupId && !org.groups.some((g) => g.id === requestedGroupId)) {
          return { abort: true, result: { ok: false, statusCode: 404, error: 'GROUP_NOT_FOUND' } };
        }
        const existing = findPersistedProject(org, {
          id: typeof body.id === 'string' ? body.id.trim() : '',
          rootPath: normRoot,
          workspaceUri: rawUri
        });
        if (existing && existing.source !== 'cli-trusted') {
          return {
            abort: true,
            result: {
              ok: false,
              statusCode: 409,
              error: 'PROJECT_ALREADY_EXISTS',
              project: { ...existing }
            }
          };
        }
        const created = materializeProjectInOrg(org, {
          ...(typeof body.id === 'string' && body.id.trim() ? { id: body.id.trim() } : {}),
          rootPath: normRoot,
          workspaceUri: rawUri || pathToFileUri(normRoot) || '',
          ...(nextName ? { name: nextName } : (existing ? {} : { name: path.basename(normRoot) || normRoot })),
          ...(iconCheck.value ? { icon: iconCheck.value } : {}),
          groupId: requestedGroupId,
          source: typeof body.source === 'string' && body.source.trim() ? body.source.trim() : 'local'
        });
        if (!created) {
          return { abort: true, result: { ok: false, statusCode: 400, error: 'INVALID_PATH' } };
        }
        if (isPlainObject(org.archivedProjects)) {
          delete org.archivedProjects[created.id];
          for (const al of (created.aliases || [])) {
            delete org.archivedProjects[al];
          }
        }
        const containerKey = created.groupId || '__ungrouped__';
        if (!org.projectOrder[containerKey]) {
          org.projectOrder[containerKey] = { pinned: [], normal: [] };
        }
        const isPinnedCreated = Array.isArray(org.pins?.projects) && org.pins.projects.includes(created.id);
        if (isPinnedCreated) {
          org.projectOrder[containerKey].normal = removeFromOrderArray(org.projectOrder[containerKey].normal, created.id);
          if (!org.projectOrder[containerKey].pinned.includes(created.id)) {
            org.projectOrder[containerKey].pinned.push(created.id);
          }
        } else {
          org.projectOrder[containerKey].normal = [
            created.id,
            ...removeFromOrderArray(org.projectOrder[containerKey].normal, created.id)
          ];
        }
        return {
          buildResult: (saved) => ({
            ok: true,
            action: 'create',
            project: { ...created },
            projects: saved.projects,
            revision: saved.revision
          })
        };
      });
    }

    if (action === 'archive' || action === 'unarchive') {
      const wantArchived = action === 'unarchive' ? false : body.archived;
      if (typeof wantArchived !== 'boolean') {
        return { ok: false, statusCode: 400, error: 'INVALID_ARCHIVE_FLAG' };
      }
      const cleanId = typeof body.id === 'string' ? body.id.trim() : '';
      const rawRoot = typeof body.rootPath === 'string' ? body.rootPath.trim() : '';
      const rawUri = typeof body.workspaceUri === 'string' ? body.workspaceUri.trim() : '';
      if (!cleanId && !rawRoot && !rawUri) {
        return { ok: false, statusCode: 400, error: 'MISSING_PROJECT_ID' };
      }
      const hasExplicitGroup = Object.prototype.hasOwnProperty.call(body, 'groupId');
      const requestedGroupId = hasExplicitGroup
        ? (body.groupId && String(body.groupId).trim() && String(body.groupId).trim() !== '__ungrouped__'
          ? String(body.groupId).trim()
          : null)
        : undefined;

      return mutateOrgAtomically((org) => {
        if (hasExplicitGroup && requestedGroupId && !org.groups.some((g) => g.id === requestedGroupId)) {
          return { abort: true, result: { ok: false, statusCode: 404, error: 'GROUP_NOT_FOUND' } };
        }
        const explicitSource = typeof body.source === 'string' && body.source.trim() ? body.source.trim() : '';
        let targetProj = findPersistedProject(org, {
          id: cleanId,
          rootPath: rawRoot,
          workspaceUri: rawUri
        });
        if (!targetProj && (rawRoot || rawUri)) {
          targetProj = materializeProjectInOrg(org, {
            id: cleanId,
            rootPath: rawRoot,
            workspaceUri: rawUri,
            ...(explicitSource ? { source: explicitSource } : {})
          });
        }
        if (!targetProj) {
          return { abort: true, result: { ok: false, statusCode: 404, error: 'PROJECT_NOT_FOUND' } };
        }

        const allKeys = new Set([
          targetProj.id,
          ...(Array.isArray(targetProj.aliases) ? targetProj.aliases : []),
          ...(targetProj.nativeProjectId ? [targetProj.nativeProjectId] : []),
          ...(cleanId ? [cleanId] : []),
          ...(typeof body.nativeProjectId === 'string' && body.nativeProjectId.trim() ? [body.nativeProjectId.trim()] : []),
          ...(Array.isArray(body.mergedProjectIds) ? body.mergedProjectIds.map((id) => String(id || '').trim()).filter(Boolean) : [])
        ]);
        const targetNormPath = normalizeLocalPath(targetProj.rootPath || targetProj.uri || rawRoot || rawUri || '');
        if (targetNormPath) {
          for (const al of computeKnownAliasesForPath(targetNormPath)) allKeys.add(al);
          const derived = deriveWorkspaceProjectId(targetNormPath);
          if (derived) allKeys.add(derived);
          if (worktreeDiscovery && typeof worktreeDiscovery.getCachedSnapshot === 'function') {
            const snap = worktreeDiscovery.getCachedSnapshot(targetNormPath);
            if (snap && snap.isGitRepo && Array.isArray(snap.worktrees)) {
              const wtKeys = new Set(
                snap.worktrees
                  .map((w) => canonicalKey(canonicalizePath(w.path) || normalizeLocalPath(w.path)))
                  .filter(Boolean)
              );
              const repoKey = canonicalKey(canonicalizePath(snap.repoRoot) || normalizeLocalPath(snap.repoRoot));
              if (repoKey) wtKeys.add(repoKey);
              for (const p of [...(org.projects || []), ...(org.cliTrustedProjects || [])]) {
                const pKey = canonicalKey(canonicalizePath(p.rootPath || p.uri) || normalizeLocalPath(p.rootPath || p.uri));
                if (!pKey || !wtKeys.has(pKey)) continue;
                if (p.id) allKeys.add(p.id);
                if (p.nativeProjectId) allKeys.add(p.nativeProjectId);
                if (Array.isArray(p.aliases)) {
                  for (const al of p.aliases) if (al) allKeys.add(al);
                }
                const pNorm = normalizeLocalPath(p.rootPath || p.uri || '');
                if (pNorm) {
                  for (const al of computeKnownAliasesForPath(pNorm)) allKeys.add(al);
                  const pDerived = deriveWorkspaceProjectId(pNorm);
                  if (pDerived) allKeys.add(pDerived);
                }
              }
            }
          }
        }
        if (!isPlainObject(org.archivedProjects)) org.archivedProjects = {};
        if (!isPlainObject(org.restoredProjects)) org.restoredProjects = {};

        const nowIso = new Date().toISOString();
        if (wantArchived) {
          const prevGid = targetProj.groupId || org.projectGroupMap[targetProj.id] || null;
          const prevEntry = org.archivedProjects[targetProj.id]
            || Array.from(allKeys).map((k) => org.archivedProjects[k]).find(Boolean)
            || null;
          for (const k of allKeys) {
            delete org.archivedProjects[k];
            delete org.restoredProjects[k];
          }
          org.archivedProjects[targetProj.id] = {
            archivedAt: prevEntry?.archivedAt || nowIso,
            previousGroupId: prevGid ?? prevEntry?.previousGroupId ?? null
          };
          org.pins.projects = org.pins.projects.filter((pid) => !allKeys.has(pid));
          for (const k of allKeys) {
            delete org.pinTimestamps.projects[k];
            delete org.projectGroupMap[k];
          }
          targetProj.groupId = null;
          for (const g of org.groups) {
            g.projectIds = g.projectIds.filter((pid) => !allKeys.has(pid));
          }
          for (const ord of Object.values(org.projectOrder)) {
            if (!isPlainObject(ord)) continue;
            ord.pinned = (ord.pinned || []).filter((pid) => !allKeys.has(pid));
            ord.normal = (ord.normal || []).filter((pid) => !allKeys.has(pid));
          }
        } else {
          const prevEntry = org.archivedProjects[targetProj.id]
            || Array.from(allKeys).map((k) => org.archivedProjects[k]).find(Boolean)
            || null;
          for (const k of allKeys) {
            delete org.archivedProjects[k];
            delete org.restoredProjects[k];
          }
          org.restoredProjects[targetProj.id] = { restoredAt: nowIso };

          let nextGroupId = null;
          if (hasExplicitGroup) {
            nextGroupId = requestedGroupId;
          } else if (prevEntry?.previousGroupId && org.groups.some((g) => g.id === prevEntry.previousGroupId)) {
            nextGroupId = prevEntry.previousGroupId;
          }
          targetProj.groupId = nextGroupId;
          if (nextGroupId) org.projectGroupMap[targetProj.id] = nextGroupId;
          else delete org.projectGroupMap[targetProj.id];
          for (const g of org.groups) {
            g.projectIds = g.projectIds.filter((pid) => !allKeys.has(pid));
            if (nextGroupId && g.id === nextGroupId) g.projectIds.push(targetProj.id);
          }
          const destKey = nextGroupId || '__ungrouped__';
          if (!org.projectOrder[destKey]) {
            org.projectOrder[destKey] = { pinned: [], normal: [] };
          }
          org.projectOrder[destKey].normal = [
            targetProj.id,
            ...removeFromOrderArray(org.projectOrder[destKey].normal, targetProj.id)
          ];
        }
        targetProj.updatedAt = new Date().toISOString();

        return {
          buildResult: (saved) => ({
            ok: true,
            action: wantArchived ? 'archive' : 'unarchive',
            id: targetProj.id,
            archived: wantArchived,
            groupId: targetProj.groupId || null,
            project: {
              ...targetProj,
              archived: wantArchived,
              ...(!wantArchived ? { restoredAt: saved.restoredProjects?.[targetProj.id]?.restoredAt || nowIso } : {})
            },
            archivedProjects: saved.archivedProjects || {},
            archivedProjectCount: Object.keys(saved.archivedProjects || {}).length,
            restoredProjects: saved.restoredProjects || {},
            revision: saved.revision
          })
        };
      });
    }

    if (action === 'delete') {
      const cleanId = typeof body.id === 'string' ? body.id.trim() : '';
      const rawRoot = typeof body.rootPath === 'string' ? body.rootPath.trim() : '';
      const rawUri = typeof body.workspaceUri === 'string' ? body.workspaceUri.trim() : '';
      if (!cleanId && !rawRoot && !rawUri) {
        return { ok: false, statusCode: 400, error: 'MISSING_PROJECT_ID' };
      }

      return mutateOrgAtomically((org) => {
        const existing = findPersistedProject(org, {
          id: cleanId,
          rootPath: rawRoot,
          workspaceUri: rawUri
        });
        const normPath = normalizeLocalPath(rawRoot || rawUri || existing?.rootPath || '');
        const targetId = existing?.id || cleanId || (normPath ? deriveWorkspaceProjectId(normPath) : '');
        if (!targetId && !normPath) {
          return { abort: true, result: { ok: false, statusCode: 404, error: 'PROJECT_NOT_FOUND' } };
        }
        const removeIds = new Set([
          cleanId,
          targetId,
          ...(Array.isArray(existing?.aliases) ? existing.aliases : []),
          ...(normPath ? computeKnownAliasesForPath(normPath) : [])
        ].filter(Boolean));

        org.projects = org.projects.filter((p) => !removeIds.has(p.id));
        if (Array.isArray(org.cliTrustedProjects)) {
          org.cliTrustedProjects = org.cliTrustedProjects.filter((p) => !removeIds.has(p.id));
        }
        org.pins.projects = org.pins.projects.filter((pid) => !removeIds.has(pid));
        for (const rid of removeIds) {
          delete org.pinTimestamps.projects[rid];
          delete org.projectGroupMap[rid];
          delete org.sessionOrder[rid];
          delete org.collapsedNodes.projects[rid];
          if (isPlainObject(org.archivedProjects)) {
            delete org.archivedProjects[rid];
          }
          if (isPlainObject(org.restoredProjects)) {
            delete org.restoredProjects[rid];
          }
        }
        for (const g of org.groups) {
          g.projectIds = g.projectIds.filter((pid) => !removeIds.has(pid));
        }
        for (const ord of Object.values(org.projectOrder)) {
          if (!isPlainObject(ord)) continue;
          ord.pinned = (ord.pinned || []).filter((pid) => !removeIds.has(pid));
          ord.normal = (ord.normal || []).filter((pid) => !removeIds.has(pid));
        }
        for (const [cid, pid] of Object.entries(org.sessionProjectOverrides)) {
          if (removeIds.has(pid)) {
            delete org.sessionProjectOverrides[cid];
          }
        }
        if (!isPlainObject(org.deletedProjects)) org.deletedProjects = {};
        const tombstoneKey = (normPath ? canonicalKey(normPath) : '') || targetId;
        org.deletedProjects[tombstoneKey] = {
          id: targetId,
          rootPath: normPath || '',
          deletedAt: new Date().toISOString()
        };

        return {
          buildResult: (saved) => ({
            ok: true,
            action: 'delete',
            id: targetId,
            deleted: true,
            revision: saved.revision
          })
        };
      });
    }

    if (action !== 'update') {
      return { ok: false, statusCode: 400, error: 'INVALID_PROJECT_ACTION' };
    }

    const cleanId = typeof body.id === 'string' ? body.id.trim() : '';
    const rawRoot = typeof body.rootPath === 'string' ? body.rootPath.trim() : '';
    const rawUri = typeof body.workspaceUri === 'string' ? body.workspaceUri.trim() : '';
    if (!cleanId && !rawRoot && !rawUri) {
      return { ok: false, statusCode: 400, error: 'MISSING_PROJECT_ID' };
    }

    let hasName = false;
    let nextName = '';
    if (Object.prototype.hasOwnProperty.call(body, 'name')) {
      hasName = true;
      nextName = typeof body.name === 'string' ? body.name.trim() : '';
      if (!nextName || nextName.length > 128) {
        return { ok: false, statusCode: 400, error: 'INVALID_PROJECT_NAME' };
      }
    }

    let hasIcon = false;
    let nextIcon = null;
    if (Object.prototype.hasOwnProperty.call(body, 'icon')) {
      const iconCheck = sanitizeEntityIcon(body.icon);
      if (!iconCheck.ok) {
        return { ok: false, statusCode: 400, error: iconCheck.error };
      }
      hasIcon = true;
      nextIcon = iconCheck.value;
    }

    const hasGroup = Object.prototype.hasOwnProperty.call(body, 'groupId');
    const requestedGroupId = hasGroup
      ? (body.groupId && String(body.groupId).trim() && String(body.groupId).trim() !== '__ungrouped__'
        ? String(body.groupId).trim()
        : null)
      : undefined;

    return mutateOrgAtomically((org) => {
      if (hasGroup && requestedGroupId && !org.groups.some((g) => g.id === requestedGroupId)) {
        return { abort: true, result: { ok: false, statusCode: 404, error: 'GROUP_NOT_FOUND' } };
      }

      const explicitSource = typeof body.source === 'string' && body.source.trim() ? body.source.trim() : '';
      let targetProj = findPersistedProject(org, {
        id: cleanId,
        rootPath: rawRoot,
        workspaceUri: rawUri
      });
      if (!targetProj && (rawRoot || rawUri)) {
        targetProj = materializeProjectInOrg(org, {
          id: cleanId,
          rootPath: rawRoot,
          workspaceUri: rawUri,
          ...(hasName ? { name: nextName } : {}),
          ...(explicitSource ? { source: explicitSource } : {})
        });
      }
      if (!targetProj) {
        return { abort: true, result: { ok: false, statusCode: 404, error: 'PROJECT_NOT_FOUND' } };
      }

      if (hasName) {
        targetProj.name = nextName;
      }
      if (hasIcon) {
        if (nextIcon) targetProj.icon = nextIcon;
        else delete targetProj.icon;
      }
      if (hasGroup) {
        const prevGid = org.projectGroupMap[targetProj.id] || '__ungrouped__';
        targetProj.groupId = requestedGroupId;
        if (requestedGroupId) org.projectGroupMap[targetProj.id] = requestedGroupId;
        else delete org.projectGroupMap[targetProj.id];
        for (const g of org.groups) {
          g.projectIds = g.projectIds.filter((pid) => pid !== targetProj.id);
          if (requestedGroupId && g.id === requestedGroupId) g.projectIds.push(targetProj.id);
        }
        const nextGidKey = requestedGroupId || '__ungrouped__';
        if (prevGid !== nextGidKey) {
          const isPinned = org.pins.projects.includes(targetProj.id);
          if (org.projectOrder[prevGid]) {
            org.projectOrder[prevGid].pinned = removeFromOrderArray(org.projectOrder[prevGid].pinned, targetProj.id);
            org.projectOrder[prevGid].normal = removeFromOrderArray(org.projectOrder[prevGid].normal, targetProj.id);
          }
          if (org.projectOrder[nextGidKey]) {
            if (isPinned) org.projectOrder[nextGidKey].pinned.push(targetProj.id);
            else org.projectOrder[nextGidKey].normal.unshift(targetProj.id);
          }
        }
      }
      targetProj.updatedAt = new Date().toISOString();

      return {
        buildResult: (saved) => ({
          ok: true,
          action: 'update',
          project: { ...targetProj },
          projects: saved.projects,
          revision: saved.revision
        })
      };
    });
  }

  function setNodeCollapsed(body = {}) {
    if (!isPlainObject(body)) {
      return { ok: false, statusCode: 400, error: 'INVALID_COLLAPSE_BODY' };
    }
    const nodeType = String(body.nodeType || '').trim().toLowerCase();
    const cleanId = String(body.id ?? body.nodeId ?? '').trim();
    if (!['group', 'project', 'worktree'].includes(nodeType)) {
      return { ok: false, statusCode: 400, error: 'INVALID_NODE_TYPE' };
    }
    if (!cleanId) {
      return { ok: false, statusCode: 400, error: 'MISSING_NODE_ID' };
    }
    if (typeof body.collapsed !== 'boolean') {
      return { ok: false, statusCode: 400, error: 'INVALID_COLLAPSED_FLAG' };
    }
    const collapsed = body.collapsed;

    return mutateOrgAtomically((org) => {
      if (nodeType === 'group') {
        const idx = org.groups.findIndex((g) => g.id === cleanId);
        if (idx < 0) {
          return { abort: true, result: { ok: false, statusCode: 404, error: 'GROUP_NOT_FOUND' } };
        }
        org.groups[idx] = {
          ...org.groups[idx],
          collapsed,
          updatedAt: new Date().toISOString()
        };
      } else {
        const bucket = nodeType === 'project' ? 'projects' : 'worktrees';
        if (!org.collapsedNodes) org.collapsedNodes = { projects: {}, worktrees: {} };
        if (!org.collapsedNodes[bucket]) org.collapsedNodes[bucket] = {};
        let resolvedId = cleanId;
        const relatedKeys = new Set([cleanId]);
        if (nodeType === 'project') {
          const rawRoot = typeof body.rootPath === 'string' ? body.rootPath.trim() : '';
          const rawUri = typeof body.workspaceUri === 'string' ? body.workspaceUri.trim() : '';
          if (Array.isArray(body.aliasIds)) {
            for (const aid of body.aliasIds) {
              const cleanAid = String(aid || '').trim();
              if (cleanAid) relatedKeys.add(cleanAid);
            }
          }
          const found = findPersistedProject(org, {
            id: cleanId,
            rootPath: rawRoot,
            workspaceUri: rawUri
          });
          if (found) {
            resolvedId = found.id;
            relatedKeys.add(found.id);
            if (Array.isArray(found.aliases)) {
              for (const al of found.aliases) {
                const cleanAl = String(al || '').trim();
                if (cleanAl) relatedKeys.add(cleanAl);
              }
            }
          }
        }
        if (collapsed) {
          org.collapsedNodes[bucket][resolvedId] = true;
          if (nodeType === 'project' && cleanId !== resolvedId) {
            org.collapsedNodes[bucket][cleanId] = true;
          }
        } else {
          for (const rk of relatedKeys) {
            delete org.collapsedNodes[bucket][rk];
          }
        }
      }

      return {
        buildResult: (saved) => ({
          ok: true,
          nodeType,
          id: cleanId,
          collapsed,
          collapsedNodes: saved.collapsedNodes,
          groups: saved.groups,
          revision: saved.revision
        })
      };
    });
  }

  function bindSessionWorkspace(cascadeId, {
    projectId = null,
    groupId = null,
    targetScope = null,
    worktreeId = null,
    workspacePath = '',
    workspaceUri = '',
    workspaceUris = null
  } = {}) {
    const cleanCid = String(cascadeId || '').trim();
    if (!cleanCid) {
      return { ok: false, statusCode: 400, error: 'INVALID_CASCADE_ID' };
    }
    const cleanGroupId = typeof groupId === 'string' && groupId.trim() && groupId.trim() !== '__ungrouped__'
      ? groupId.trim()
      : null;
    const cleanScope = typeof targetScope === 'string' && ['worktree', 'repo', 'group'].includes(targetScope.trim().toLowerCase())
      ? targetScope.trim().toLowerCase()
      : null;
    const normalizedUris = Array.isArray(workspaceUris)
      ? dedupeStrings(workspaceUris.map((u) => (typeof u === 'string' ? u.trim() : '')).filter(Boolean))
      : [];
    const normPath = normalizeLocalPath(workspacePath || workspaceUri);
    const cleanUri = typeof workspaceUri === 'string' && workspaceUri.trim()
      ? workspaceUri.trim()
      : (normPath ? pathToFileUri(normPath) : (normalizedUris[0] || ''));
    if (cleanUri && !normalizedUris.includes(cleanUri)) {
      normalizedUris.unshift(cleanUri);
    }
    const resolvedWtId = (typeof worktreeId === 'string' && worktreeId.trim())
      ? worktreeId.trim()
      : (cleanScope === 'group' ? null : (normPath ? makeWorktreeId(normPath) : null));

    return mutateOrgAtomically((org) => {
      if (cleanGroupId && (!Array.isArray(org.groups) || !org.groups.some((g) => g.id === cleanGroupId))) {
        return {
          skipWrite: true,
          result: { ok: false, statusCode: 404, error: 'GROUP_NOT_FOUND' }
        };
      }
      if (!org.sessionWorktreeBindings) org.sessionWorktreeBindings = {};
      if (normPath || cleanUri || normalizedUris.length > 0 || cleanGroupId) {
        org.sessionWorktreeBindings[cleanCid] = {
          projectId: projectId ? String(projectId).trim() : null,
          ...(cleanGroupId ? { groupId: cleanGroupId } : {}),
          ...(cleanScope ? { targetScope: cleanScope } : {}),
          worktreeId: resolvedWtId,
          workspacePath: normPath || '',
          workspaceUri: cleanUri || '',
          ...(normalizedUris.length > 0 ? { workspaceUris: normalizedUris } : {})
        };
      }
      if (projectId) {
        org.sessionProjectOverrides[cleanCid] = String(projectId).trim();
      }
      if (cleanGroupId && Array.isArray(org.groups)) {
        for (const g of org.groups) {
          if (Array.isArray(g.sessionIds)) {
            g.sessionIds = g.sessionIds.filter((sid) => sid !== cleanCid);
          }
        }
        const targetGroup = org.groups.find((g) => g.id === cleanGroupId);
        if (targetGroup) {
          org.sessionGroupMap[cleanCid] = cleanGroupId;
          if (!Array.isArray(targetGroup.sessionIds)) targetGroup.sessionIds = [];
          targetGroup.sessionIds.push(cleanCid);
        }
      }
      return {
        buildResult: (saved) => ({
          ok: true,
          cascadeId: cleanCid,
          binding: saved.sessionWorktreeBindings[cleanCid] || null,
          revision: saved.revision
        })
      };
    });
  }

  /** @param {{ repoProjectId?: string, mainWorktreeId?: string, isMultiWorktree?: boolean, missingWorktrees?: any[] }} [opts] */
  function syncWorktreeTopology({ repoProjectId, mainWorktreeId, isMultiWorktree, missingWorktrees = [] } = {}) {
    const cleanProjId = String(repoProjectId || '').trim();
    const cleanMainWtId = String(mainWorktreeId || '').trim();
    const current = loadPersistedOrg();

    let needsMutation = false;
    if (isMultiWorktree && cleanProjId && cleanMainWtId) {
      if (!current.sessionOrder[cleanMainWtId] && current.sessionOrder[cleanProjId]) {
        needsMutation = true;
      }
    } else if (!isMultiWorktree && cleanProjId && cleanMainWtId) {
      if (current.sessionOrder[cleanMainWtId] && !current.sessionOrder[cleanProjId]) {
        needsMutation = true;
      }
    }
    for (const tb of missingWorktrees) {
      if (tb?.worktreeId && tb?.repoRootPath && tb?.path && !current.worktreeTombstones[tb.worktreeId]) {
        needsMutation = true;
      }
    }
    if (!needsMutation) return { ok: true, changed: false };

    return mutateOrgAtomically((org) => {
      if (isMultiWorktree && cleanProjId && cleanMainWtId && !org.sessionOrder[cleanMainWtId] && org.sessionOrder[cleanProjId]) {
        org.sessionOrder[cleanMainWtId] = sanitizeZoneOrder(org.sessionOrder[cleanProjId]);
      } else if (!isMultiWorktree && cleanProjId && cleanMainWtId && org.sessionOrder[cleanMainWtId]) {
        const wtOrd = org.sessionOrder[cleanMainWtId];
        const projOrd = org.sessionOrder[cleanProjId] || { pinned: [], normal: [] };
        org.sessionOrder[cleanProjId] = {
          pinned: dedupeStrings([...wtOrd.pinned, ...projOrd.pinned]),
          normal: dedupeStrings([...wtOrd.normal, ...projOrd.normal])
        };
      }
      for (const tb of missingWorktrees) {
        if (tb?.worktreeId && tb?.repoRootPath && tb?.path && !org.worktreeTombstones[tb.worktreeId]) {
          org.worktreeTombstones[tb.worktreeId] = {
            repoRootPath: tb.repoRootPath,
            path: tb.path,
            branch: tb.branch || '',
            lastSeenAt: new Date().toISOString()
          };
        }
      }
      return { buildResult: (saved) => ({ ok: true, changed: true, revision: saved.revision }) };
    }, { emitChange: false });
  }

  function reorderOrg(body = {}) {
    if (!isPlainObject(body)) {
      return { ok: false, statusCode: 400, error: 'INVALID_REORDER_BODY' };
    }
    const targetType = String(body.targetType || '').trim();
    const zone = String(body.zone || '').trim();
    const containerId = body.containerId !== undefined && body.containerId !== null
      ? String(body.containerId).trim()
      : (targetType === 'project' ? '__ungrouped__' : (targetType === 'session' ? '__standalone__' : '__groups__'));
    const rawOrderedIds = Array.isArray(body.orderedIds) ? dedupeStrings(body.orderedIds) : null;
    const expectedRevision = Number.isInteger(Number(body.expectedRevision)) ? Number(body.expectedRevision) : null;
    const movedProject = isPlainObject(body.movedProject) ? body.movedProject : null;
    const sessionContainers = isPlainObject(body.sessionContainers) ? body.sessionContainers : null;

    if (!['group', 'project', 'session'].includes(targetType)) {
      return { ok: false, statusCode: 400, error: 'INVALID_TARGET_TYPE' };
    }
    if (!['pinned', 'normal'].includes(zone)) {
      return { ok: false, statusCode: 400, error: 'INVALID_ZONE' };
    }
    if (!rawOrderedIds) {
      return { ok: false, statusCode: 400, error: 'INVALID_ORDERED_IDS' };
    }

    const containerKey = `${targetType}:${containerId}:${zone}`;

    return mutateOrgAtomically((org) => {
      if (expectedRevision !== null && expectedRevision < org.revision) {
        const lastContRev = containerRevisions.get(containerKey) || 0;
        if (lastContRev > expectedRevision) {
          return {
            abort: true,
            result: {
              ok: false,
              statusCode: 409,
              error: 'REVISION_CONFLICT',
              revision: org.revision,
              org: buildOrgSnapshot(org)
            }
          };
        }
      }

      if (targetType === 'group') {
        const pinnedSet = new Set(org.pins.groups);
        for (const id of rawOrderedIds) {
          if (pinnedSet.has(id) !== (zone === 'pinned')) {
            return {
              abort: true,
              result: {
                ok: false,
                statusCode: 409,
                error: 'ZONE_PIN_MISMATCH',
                id,
                zone,
                revision: org.revision,
                org: buildOrgSnapshot(org)
              }
            };
          }
        }
        org.groupOrder[zone] = rawOrderedIds;
        const fullSeq = [...org.groupOrder.pinned, ...org.groupOrder.normal];
        for (const g of org.groups) {
          const pos = fullSeq.indexOf(g.id);
          if (pos >= 0) g.order = pos;
        }
        return {
          buildResult: (saved) => {
            containerRevisions.set(containerKey, saved.revision);
            return { ok: true, revision: saved.revision, org: buildOrgSnapshot(saved) };
          }
        };
      }

      if (targetType === 'project') {
        if (containerId === '__pinned_projects__' && zone === 'pinned') {
          const normalizedPinned = rawOrderedIds.map((id) => {
            const found = findPersistedProject(org, { id });
            return found ? found.id : id;
          });
          const pinnedSet = new Set(org.pins.projects);
          for (const id of normalizedPinned) {
            if (!pinnedSet.has(id)) {
              return {
                abort: true,
                result: {
                  ok: false,
                  statusCode: 409,
                  error: 'ZONE_PIN_MISMATCH',
                  id,
                  zone,
                  revision: org.revision,
                  org: buildOrgSnapshot(org)
                }
              };
            }
          }
          if (!org.projectOrder.__pinned_projects__) {
            org.projectOrder.__pinned_projects__ = { pinned: [], normal: [] };
          }
          const dedupedPinned = dedupeStrings(normalizedPinned);
          org.projectOrder.__pinned_projects__.pinned = dedupedPinned;
          const remainingPinned = org.pins.projects.filter((id) => !dedupedPinned.includes(id));
          org.pins.projects = [...dedupedPinned, ...remainingPinned];
          return {
            buildResult: (saved) => {
              containerRevisions.set(containerKey, saved.revision);
              return { ok: true, revision: saved.revision, org: buildOrgSnapshot(saved) };
            }
          };
        }

        let movedCanonicalId = '';
        let toGroupId = containerId === '__ungrouped__' ? null : containerId;
        if (movedProject) {
          const rawToGid = movedProject.toGroupId === undefined ? toGroupId : movedProject.toGroupId;
          toGroupId = rawToGid && String(rawToGid).trim() && String(rawToGid).trim() !== '__ungrouped__'
            ? String(rawToGid).trim()
            : null;
          if (toGroupId && !org.groups.some((g) => g.id === toGroupId)) {
            return { abort: true, result: { ok: false, statusCode: 404, error: 'GROUP_NOT_FOUND' } };
          }
          const rawPid = String(movedProject.projectId || '').trim();
          const wsUri = movedProject.workspaceUri ? String(movedProject.workspaceUri).trim() : '';
          const explicitSource = typeof movedProject.source === 'string' && movedProject.source.trim() ? movedProject.source.trim() : '';
          let proj = findPersistedProject(org, { id: rawPid, workspaceUri: wsUri });
          if (!proj && wsUri) {
            proj = materializeProjectInOrg(org, {
              id: rawPid,
              workspaceUri: wsUri,
              syncedFromApp: rawPid.startsWith('app:'),
              source: explicitSource || (rawPid.startsWith('app:') ? 'app' : (rawPid.startsWith('implicit:') ? 'implicit' : 'local'))
            });
          }
          movedCanonicalId = proj ? proj.id : rawPid;
          if (!movedCanonicalId) {
            return { abort: true, result: { ok: false, statusCode: 400, error: 'MISSING_MOVED_PROJECT' } };
          }
          const fromGroupId = movedProject.fromGroupId ? String(movedProject.fromGroupId).trim() : (org.projectGroupMap[movedCanonicalId] || null);
          const fromKey = fromGroupId || '__ungrouped__';
          if (org.projectOrder[fromKey]) {
            org.projectOrder[fromKey].pinned = removeFromOrderArray(org.projectOrder[fromKey].pinned, movedCanonicalId);
            org.projectOrder[fromKey].normal = removeFromOrderArray(org.projectOrder[fromKey].normal, movedCanonicalId);
          }
          if (toGroupId) org.projectGroupMap[movedCanonicalId] = toGroupId;
          else delete org.projectGroupMap[movedCanonicalId];
          for (const p of [...org.projects, ...(org.cliTrustedProjects || [])]) {
            if (p.id === movedCanonicalId) {
              p.groupId = toGroupId;
              p.updatedAt = new Date().toISOString();
            }
          }
          for (const g of org.groups) {
            g.projectIds = g.projectIds.filter((p) => p !== movedCanonicalId);
            if (toGroupId && g.id === toGroupId) g.projectIds.push(movedCanonicalId);
          }
        }

        const targetContainer = toGroupId || '__ungrouped__';
        if (targetContainer !== '__ungrouped__' && !org.groups.some((g) => g.id === targetContainer)) {
          return { abort: true, result: { ok: false, statusCode: 404, error: 'GROUP_NOT_FOUND' } };
        }

        const normalizedIds = rawOrderedIds.map((id) => {
          const found = findPersistedProject(org, { id });
          return found ? found.id : id;
        });
        if (movedCanonicalId && !normalizedIds.includes(movedCanonicalId)) {
          normalizedIds.push(movedCanonicalId);
        }

        const pinnedSet = new Set(org.pins.projects);
        for (const id of normalizedIds) {
          if (pinnedSet.has(id) !== (zone === 'pinned')) {
            return {
              abort: true,
              result: {
                ok: false,
                statusCode: 409,
                error: 'ZONE_PIN_MISMATCH',
                id,
                zone,
                revision: org.revision,
                org: buildOrgSnapshot(org)
              }
            };
          }
        }

        if (!org.projectOrder[targetContainer]) {
          org.projectOrder[targetContainer] = { pinned: [], normal: [] };
        }
        org.projectOrder[targetContainer][zone] = dedupeStrings(normalizedIds);

        return {
          buildResult: (saved) => {
            containerRevisions.set(containerKey, saved.revision);
            return { ok: true, revision: saved.revision, org: buildOrgSnapshot(saved) };
          }
        };
      }

      // targetType === 'session'
      const pinnedSet = new Set(org.pins.sessions);
      if (containerId === '__pinned__' && zone !== 'pinned') {
        return {
          abort: true,
          result: {
            ok: false,
            statusCode: 409,
            error: 'ZONE_PIN_MISMATCH',
            zone,
            revision: org.revision,
            org: buildOrgSnapshot(org)
          }
        };
      }
      for (const id of rawOrderedIds) {
        if (pinnedSet.has(id) !== (zone === 'pinned')) {
          return {
            abort: true,
            result: {
              ok: false,
              statusCode: 409,
              error: 'ZONE_PIN_MISMATCH',
              id,
              zone,
              revision: org.revision,
              org: buildOrgSnapshot(org)
            }
          };
        }
      }

      if (containerId === '__pinned__') {
        org.sessionOrder.__pinned__ = rawOrderedIds;
      } else {
        const resolvedCid = (() => {
          if (containerId === '__standalone__') return '__standalone__';
          if (containerId.startsWith('wt_')) return containerId;
          const found = findPersistedProject(org, { id: containerId });
          return found ? found.id : containerId;
        })();

        // Prevent cross-worktree / cross-project session drag-reorder
        for (const sid of rawOrderedIds) {
          let ownerContainer = null;
          if (sessionContainers && typeof sessionContainers[sid] === 'string' && sessionContainers[sid].trim()) {
            ownerContainer = sessionContainers[sid].trim();
          } else if (org.sessionWorktreeBindings?.[sid]?.worktreeId && resolvedCid.startsWith('wt_')) {
            ownerContainer = org.sessionWorktreeBindings[sid].worktreeId;
          } else if (resolveSessionContainer) {
            ownerContainer = resolveSessionContainer(sid, resolvedCid, org);
          }
          if (ownerContainer && ownerContainer !== resolvedCid) {
            return {
              abort: true,
              result: {
                ok: false,
                statusCode: 409,
                error: 'CROSS_CONTAINER_SESSION_MOVE_FORBIDDEN',
                sessionId: sid,
                ownerContainer,
                targetContainer: resolvedCid,
                revision: org.revision,
                org: buildOrgSnapshot(org)
              }
            };
          }
        }

        if (!isPlainObject(org.sessionOrder[resolvedCid])) {
          org.sessionOrder[resolvedCid] = { pinned: [], normal: [] };
        }
        org.sessionOrder[resolvedCid][zone] = rawOrderedIds;
      }

      return {
        buildResult: (saved) => {
          containerRevisions.set(containerKey, saved.revision);
          return { ok: true, revision: saved.revision, org: buildOrgSnapshot(saved) };
        }
      };
    });
  }

  /** @param {string} cascadeId @param {{ archived?: boolean, stepCount?: number, isRunning?: boolean, projectId?: string | null, projectName?: string | null, titleSnapshot?: string }} [opts] */
  function archiveSession(cascadeId, { archived, stepCount = 0, isRunning = false, projectId = null, projectName = null, titleSnapshot = '' } = {}) {
    const cleanId = String(cascadeId || '').trim();
    if (!cleanId) {
      return { ok: false, statusCode: 400, error: 'INVALID_CASCADE_ID' };
    }
    if (typeof archived !== 'boolean') {
      return { ok: false, statusCode: 400, error: 'INVALID_ARCHIVE_FLAG' };
    }

    return mutateOrgAtomically((org) => {
      if (org.deletedSessions[cleanId]) {
        return { abort: true, result: { ok: false, statusCode: 404, error: 'SESSION_NOT_FOUND' } };
      }

      let unpinned = false;
      if (archived) {
        const wasPinned = org.pins.sessions.includes(cleanId);
        if (wasPinned) {
          unpinned = true;
          org.pins.sessions = org.pins.sessions.filter((id) => id !== cleanId);
          delete org.pinTimestamps.sessions[cleanId];
          if (Array.isArray(org.sessionOrder.__pinned__)) {
            org.sessionOrder.__pinned__ = removeFromOrderArray(org.sessionOrder.__pinned__, cleanId);
          }
          for (const [ck, ord] of Object.entries(org.sessionOrder)) {
            if (ck === '__pinned__' || !isPlainObject(ord)) continue;
            ord.pinned = removeFromOrderArray(ord.pinned, cleanId);
          }
        }
        const prevArch = org.archivedSessions[cleanId];
        org.archivedSessions[cleanId] = {
          archivedAt: prevArch?.archivedAt || new Date().toISOString(),
          archivedAtStepCount: Number.isFinite(Number(stepCount)) ? Math.max(0, Math.floor(Number(stepCount))) : (prevArch?.archivedAtStepCount ?? 0),
          archivedWasRunning: Boolean(isRunning),
          projectId: projectId || prevArch?.projectId || null,
          projectName: projectName || prevArch?.projectName || null,
          titleSnapshot: typeof titleSnapshot === 'string' && titleSnapshot ? titleSnapshot : (prevArch?.titleSnapshot || '')
        };
      } else {
        delete org.archivedSessions[cleanId];
      }

      return {
        lastMutation: {
          type: archived ? 'session.archived' : 'session.unarchived',
          cascadeId: cleanId,
          archived
        },
        buildResult: (saved) => ({
          ok: true,
          cascadeId: cleanId,
          archived,
          unpinned,
          revision: saved.revision,
          archivedCount: Object.keys(saved.archivedSessions || {}).length
        })
      };
    });
  }

  /** @param {string} worktreeId @param {{ archived?: boolean, isMain?: boolean, projectId?: string | null, projectName?: string | null, repoRootPath?: string | null, path?: string | null, branch?: string, displayLabel?: string }} [opts] */
  function archiveWorktree(worktreeId, {
    archived,
    isMain = false,
    projectId = null,
    projectName = null,
    repoRootPath = null,
    path: wtPath = null,
    branch = '',
    displayLabel = ''
  } = {}) {
    const cleanId = String(worktreeId || '').trim();
    if (!cleanId) {
      return { ok: false, statusCode: 400, error: 'INVALID_WORKTREE_ID' };
    }
    if (typeof archived !== 'boolean') {
      return { ok: false, statusCode: 400, error: 'INVALID_ARCHIVE_FLAG' };
    }
    if (archived) {
      if (isMain === true) {
        return { ok: false, statusCode: 400, error: 'CANNOT_ARCHIVE_MAIN_WORKTREE' };
      }
      if (worktreeDiscovery && typeof worktreeDiscovery.getAllKnownWorktrees === 'function') {
        const known = worktreeDiscovery.getAllKnownWorktrees();
        const matched = known.find((w) => w && w.worktreeId === cleanId);
        if (matched?.isMain) {
          return { ok: false, statusCode: 400, error: 'CANNOT_ARCHIVE_MAIN_WORKTREE' };
        }
      }
    }

    return mutateOrgAtomically((org) => {
      if (!isPlainObject(org.archivedWorktrees)) org.archivedWorktrees = {};
      if (archived) {
        const prevArch = org.archivedWorktrees[cleanId];
        const normRepo = typeof repoRootPath === 'string' && repoRootPath.trim()
          ? (normalizeLocalPath(repoRootPath) || repoRootPath.trim())
          : (prevArch?.repoRootPath || null);
        const normPath = typeof wtPath === 'string' && wtPath.trim()
          ? (normalizeLocalPath(wtPath) || wtPath.trim())
          : (prevArch?.path || null);
        org.archivedWorktrees[cleanId] = {
          archivedAt: prevArch?.archivedAt || new Date().toISOString(),
          projectId: (typeof projectId === 'string' && projectId.trim() ? projectId.trim() : null) || prevArch?.projectId || null,
          projectName: (typeof projectName === 'string' && projectName.trim() ? projectName.trim() : null) || prevArch?.projectName || null,
          repoRootPath: normRepo,
          path: normPath,
          branch: typeof branch === 'string' && branch ? branch : (prevArch?.branch || ''),
          displayLabel: typeof displayLabel === 'string' && displayLabel ? displayLabel : (prevArch?.displayLabel || '')
        };
      } else {
        delete org.archivedWorktrees[cleanId];
      }

      return {
        lastMutation: {
          type: archived ? 'worktree.archived' : 'worktree.unarchived',
          worktreeId: cleanId,
          archived
        },
        buildResult: (saved) => ({
          ok: true,
          worktreeId: cleanId,
          archived,
          revision: saved.revision,
          archivedWorktrees: saved.archivedWorktrees || {},
          archivedWorktreeCount: Object.keys(saved.archivedWorktrees || {}).length
        })
      };
    });
  }

  /** @param {string} worktreeId @param {{ name?: string | null, source?: 'manual' | 'auto', signature?: string | null }} [opts] */
  function renameWorktree(worktreeId, { name = '', source = 'manual', signature = null } = {}) {
    const cleanId = String(worktreeId || '').trim();
    if (!cleanId) {
      return { ok: false, statusCode: 400, error: 'INVALID_WORKTREE_ID' };
    }
    const cleanName = String(name ?? '').replace(/[\r\n\t]+/g, ' ').trim();
    if (cleanName.length > 80) {
      return { ok: false, statusCode: 400, error: 'INVALID_WORKTREE_NAME' };
    }
    const cleanSource = source === 'auto' ? 'auto' : 'manual';
    const cleanSig = typeof signature === 'string' && signature.trim() ? signature.trim() : '';

    return mutateOrgAtomically((org) => {
      if (!isPlainObject(org.worktreeNames)) org.worktreeNames = {};
      const existing = org.worktreeNames[cleanId] || null;
      if (cleanSource === 'auto' && existing && existing.source === 'manual' && existing.name) {
        return {
          abort: true,
          result: {
            ok: true,
            skipped: true,
            reason: 'MANUAL_NAME_LOCKED',
            worktreeId: cleanId,
            name: existing.name,
            source: 'manual',
            revision: org.revision,
            worktreeNames: org.worktreeNames
          }
        };
      }
      if (!cleanName) {
        delete org.worktreeNames[cleanId];
      } else {
        org.worktreeNames[cleanId] = {
          name: cleanName,
          source: cleanSource,
          updatedAt: new Date().toISOString(),
          ...(cleanSig ? { signature: cleanSig } : {})
        };
      }
      return {
        lastMutation: {
          type: cleanName ? 'worktree.renamed' : 'worktree.name_reset',
          worktreeId: cleanId,
          source: cleanSource
        },
        buildResult: (saved) => ({
          ok: true,
          worktreeId: cleanId,
          name: cleanName || null,
          source: cleanName ? cleanSource : null,
          revision: saved.revision,
          worktreeNames: saved.worktreeNames || {}
        })
      };
    });
  }

  function deleteSessionOrgRecord(cascadeId, { mode = 'host_deleted' } = {}) {
    const cleanId = String(cascadeId || '').trim();
    if (!cleanId) {
      return { ok: false, statusCode: 400, error: 'INVALID_CASCADE_ID' };
    }
    return mutateOrgAtomically((org) => {
      org.pins.sessions = org.pins.sessions.filter((id) => id !== cleanId);
      delete org.pinTimestamps.sessions[cleanId];
      delete org.archivedSessions[cleanId];
      delete org.sessionGroupMap[cleanId];
      delete org.sessionProjectOverrides[cleanId];
      delete org.sessionWorktreeBindings[cleanId];
      if (Array.isArray(org.sessionOrder.__pinned__)) {
        org.sessionOrder.__pinned__ = removeFromOrderArray(org.sessionOrder.__pinned__, cleanId);
      }
      for (const [ck, ord] of Object.entries(org.sessionOrder)) {
        if (ck === '__pinned__' || !isPlainObject(ord)) continue;
        ord.pinned = removeFromOrderArray(ord.pinned, cleanId);
        ord.normal = removeFromOrderArray(ord.normal, cleanId);
      }
      if (mode === 'local_tombstone') {
        org.deletedSessions[cleanId] = {
          deletedAt: new Date().toISOString(),
          mode: 'local_tombstone'
        };
      }
      return {
        lastMutation: {
          type: 'session.deleted',
          cascadeId: cleanId,
          mode
        },
        buildResult: (saved) => ({
          ok: true,
          cascadeId: cleanId,
          deletionMode: mode,
          hostCleaned: mode === 'host_deleted',
          revision: saved.revision,
          archivedCount: Object.keys(saved.archivedSessions || {}).length
        })
      };
    });
  }

  function reconcileSessionsLifecycle(sessions = [], { forceUnarchiveIds = [] } = {}) {
    const current = loadPersistedOrg();
    const archivedEntries = current.archivedSessions || {};
    const archivedIds = Object.keys(archivedEntries);
    if (archivedIds.length === 0) {
      return { changed: false, unarchivedIds: [], org: current };
    }

    const sessionById = new Map();
    for (const s of (Array.isArray(sessions) ? sessions : [])) {
      const cid = String(s?.cascadeId || s?.id || '').trim();
      if (cid) sessionById.set(cid, s);
    }

    const forceSet = new Set((Array.isArray(forceUnarchiveIds) ? forceUnarchiveIds : []).map((x) => String(x || '').trim()).filter(Boolean));
    const toUnarchive = [];
    const toClearWasRunning = [];

    for (const cid of archivedIds) {
      if (forceSet.has(cid)) {
        toUnarchive.push(cid);
        continue;
      }
      const s = sessionById.get(cid);
      if (!s) continue;
      if (s.fromConversationService === true && s.nativeArchived === false) {
        toUnarchive.push(cid);
        continue;
      }
      const arch = archivedEntries[cid];
      const status = String(s.status || '');
      const isRunningNow = Boolean(s.isRunning || RUNNING_STATUS_RE.test(status) || s.notFullyIdle);
      const needsAttentionNow = Boolean(s.needsAttention || /PENDING|WAITING|ERROR/i.test(status));

      if (needsAttentionNow) {
        toUnarchive.push(cid);
      } else if (arch.archivedWasRunning && !isRunningNow) {
        toClearWasRunning.push(cid);
      } else if (!arch.archivedWasRunning && isRunningNow) {
        toUnarchive.push(cid);
      }
    }

    if (toUnarchive.length === 0 && toClearWasRunning.length === 0) {
      return { changed: false, unarchivedIds: [], org: current };
    }

    const unarchivedSet = new Set(toUnarchive);
    const clearSet = new Set(toClearWasRunning);
    return mutateOrgAtomically((org) => {
      let modified = false;
      for (const cid of unarchivedSet) {
        if (org.archivedSessions[cid]) {
          delete org.archivedSessions[cid];
          modified = true;
        }
      }
      for (const cid of clearSet) {
        if (org.archivedSessions[cid] && org.archivedSessions[cid].archivedWasRunning) {
          org.archivedSessions[cid].archivedWasRunning = false;
          modified = true;
        }
      }
      if (!modified) {
        return { abort: true, result: { changed: false, unarchivedIds: [], org } };
      }
      return {
        buildResult: (saved) => ({
          changed: true,
          unarchivedIds: Array.from(unarchivedSet),
          org: saved
        })
      };
    });
  }

  let dbParentsCache = { loadedAt: 0, byId: new Map() };

  function loadDbRows(forceRefresh = false) {
    if (!dbPath) return [];
    const now = Date.now();
    if (!forceRefresh && now - dbCache.loadedAt < DB_CACHE_TTL_MS) {
      return dbCache.rows;
    }
    const rows = readConversationSummariesDb(dbPath, { bypassCache: forceRefresh });
    dbCache = { loadedAt: now, rows };
    return rows;
  }

  function loadDbParents(forceRefresh = false) {
    if (!dbPath) return new Map();
    const now = Date.now();
    if (!forceRefresh && now - dbParentsCache.loadedAt < DB_CACHE_TTL_MS) {
      return dbParentsCache.byId;
    }
    const byId = readConversationParentsDb(dbPath, { bypassCache: forceRefresh });
    dbParentsCache = { loadedAt: now, byId };
    return byId;
  }

  function enrichSessionsAndOrg({
    rpcSessions = [],
    allowedRoots = null,
    includeSubagents = false,
    includeWorktreeSwarmWorkers = false,
    includeArchived = false,
    includeCliSessions = false,
    includeCliTrustedProjects = false,
    cliTrustedRoots = [],
    cliAllowlist = [],
    cliBlocklist = [],
    limit = DEFAULT_SESSION_LIMIT
  } = {}) {
    const cliPathMatcher = createCliSessionPathMatcher({ cliAllowlist, cliBlocklist });
    const reconciled = reconcileSessionsLifecycle(rpcSessions);
    const persisted = reconciled.org || loadPersistedOrg();
    const dbRows = loadDbRows();
    const dbParentsById = loadDbParents();
    const roots = Array.isArray(allowedRoots) ? allowedRoots : getAllowedRoots();

    const dbById = new Map();
    for (const row of dbRows) {
      const cid = String(row?.conversation_id || '').trim();
      if (cid) dbById.set(cid, row);
    }

    const pinnedSessions = new Set(persisted.pins.sessions);
    const pinnedProjects = new Set(persisted.pins.projects);
    const pinnedGroups = new Set(persisted.pins.groups);
    const archivedMap = persisted.archivedSessions || {};
    const archivedProjectsMap = isPlainObject(persisted.archivedProjects) ? persisted.archivedProjects : {};
    const deletedMap = persisted.deletedSessions || {};
    const deletedProjectsMap = persisted.deletedProjects || {};
    const deletedProjectKeys = new Set();
    for (const [dk, dv] of Object.entries(deletedProjectsMap)) {
      if (dk) deletedProjectKeys.add(dk);
      if (dv?.id) deletedProjectKeys.add(dv.id);
      if (dv?.rootPath) {
        for (const pk of getPathLookupKeys(dv.rootPath)) {
          deletedProjectKeys.add(pk);
        }
        const derivedId = deriveWorkspaceProjectId(dv.rootPath);
        if (derivedId) deletedProjectKeys.add(derivedId);
      }
    }
    const isDeletedProjectMatch = ({ id = '', rootPath = '', uri = '' } = {}) => {
      if (deletedProjectKeys.size === 0) return false;
      const cleanId = typeof id === 'string' ? id.trim() : '';
      if (cleanId && deletedProjectKeys.has(cleanId)) return true;
      const norm = normalizeUriToPath(rootPath || uri);
      if (norm) {
        for (const pk of getPathLookupKeys(norm)) {
          if (deletedProjectKeys.has(pk)) return true;
        }
        const derived = deriveWorkspaceProjectId(norm);
        if (derived && deletedProjectKeys.has(derived)) return true;
      }
      return false;
    };
    const overridesMap = persisted.sessionProjectOverrides || {};
    const bindingsMap = persisted.sessionWorktreeBindings || {};

    const groupBySession = new Map(Object.entries(persisted.sessionGroupMap));
    const groupByProject = new Map(Object.entries(persisted.projectGroupMap));
    const groupByWorkspace = new Map();
    for (const g of persisted.groups) {
      for (const sid of g.sessionIds) {
        if (!groupBySession.has(sid)) groupBySession.set(sid, g.id);
      }
      for (const pid of g.projectIds) {
        if (!groupByProject.has(pid)) groupByProject.set(pid, g.id);
      }
      for (const ws of g.workspaceUris) {
        const normPath = normalizeUriToPath(ws);
        if (normPath && !groupByWorkspace.has(normPath)) groupByWorkspace.set(normPath, g.id);
      }
    }

    const projectsById = new Map();
    const projectByPathKey = new Map();
    const projectIdByAlias = new Map();
    const deferredCliProjectsById = new Map();
    const deferredCliProjectByPathKey = new Map();
    const deferredCliProjectIdByAlias = new Map();

    const activateProjectEntry = (entry) => {
      if (!entry || projectsById.has(entry.id)) return;
      projectsById.set(entry.id, entry);
      if (entry.rootPath) {
        for (const k of getPathLookupKeys(entry.rootPath)) {
          if (!projectByPathKey.has(k)) projectByPathKey.set(k, entry);
        }
      }
      for (const alias of (entry.aliases || [])) {
        if (!projectIdByAlias.has(alias)) projectIdByAlias.set(alias, entry.id);
      }
    };

    const buildPersistedProjectEntry = (pp, forcedSource = null) => {
      const normPath = normalizeUriToPath(pp.rootPath || pp.uri);
      const archEntry = archivedProjectsMap[pp.id]
        || (Array.isArray(pp.aliases) ? pp.aliases.map((a) => archivedProjectsMap[a]).find(Boolean) : null)
        || null;
      const isArchived = Boolean(archEntry);
      const restoredProjectsMap = isPlainObject(persisted.restoredProjects) ? persisted.restoredProjects : {};
      const restoredEntry = !isArchived
        ? (restoredProjectsMap[pp.id]
          || (Array.isArray(pp.aliases) ? pp.aliases.map((a) => restoredProjectsMap[a]).find(Boolean) : null)
          || null)
        : null;
      const gid = isArchived ? null : (groupByProject.get(pp.id) || pp.groupId || null);
      return {
        id: pp.id,
        aliases: Array.isArray(pp.aliases) ? [...pp.aliases] : [],
        name: pp.name,
        ...(pp.icon ? { icon: pp.icon } : {}),
        uri: pp.uri || (normPath ? pathToFileUri(normPath) : null),
        path: normPath || null,
        rootPath: normPath || null,
        groupId: gid,
        pinned: isArchived ? false : pinnedProjects.has(pp.id),
        archived: isArchived,
        ...(isArchived ? { archivedAt: archEntry.archivedAt, previousGroupId: archEntry.previousGroupId || null } : {}),
        ...(restoredEntry?.restoredAt ? { restoredAt: restoredEntry.restoredAt } : {}),
        source: forcedSource || pp.source || 'local',
        syncedFromApp: Boolean(pp.syncedFromApp),
        ...(pp.remote ? { remote: pp.remote } : {}),
        branchName: null,
        sessionCount: 0,
        lastModifiedTime: null
      };
    };

    const deferCliProjectEntry = (entry) => {
      if (!entry || deferredCliProjectsById.has(entry.id)) return;
      deferredCliProjectsById.set(entry.id, entry);
      if (entry.rootPath) {
        for (const k of getPathLookupKeys(entry.rootPath)) {
          if (!deferredCliProjectByPathKey.has(k)) deferredCliProjectByPathKey.set(k, entry);
        }
      }
      for (const alias of (entry.aliases || [])) {
        if (!deferredCliProjectIdByAlias.has(alias)) deferredCliProjectIdByAlias.set(alias, entry.id);
      }
    };

    for (const pp of (persisted.projects || [])) {
      const entry = buildPersistedProjectEntry(pp);
      if (entry.source === 'cli-trusted') {
        deferCliProjectEntry(entry);
      } else {
        activateProjectEntry(entry);
      }
    }

    for (const pp of (persisted.cliTrustedProjects || [])) {
      const entry = buildPersistedProjectEntry(pp, 'cli-trusted');
      deferCliProjectEntry(entry);
    }

    /** @param {{ id?: string, uri?: string, fsPath?: string, name?: string, branchName?: string | null, lastModifiedTime?: any, groupId?: string | null, allowTemp?: boolean, source?: string | null }} opts */
    function registerProject({ id, uri, fsPath, name, branchName = null, lastModifiedTime = null, groupId = null, allowTemp = false, source = null }) {
      if (!allowTemp && (((fsPath || uri) && isTempBridgeWorkspace(fsPath || uri)) || (name && isTempBridgeWorkspace(name)))) {
        return null;
      }
      const normPath = normalizeUriToPath(fsPath || uri);
      const normUri = uri && String(uri).startsWith('file://') ? String(uri).trim() : (normPath ? pathToFileUri(normPath) : null);
      if (isDeletedProjectMatch({ id, rootPath: normPath, uri: normUri })) {
        return null;
      }

      const candidateNativeId = isNativeProjectUuid(id) ? String(id).trim() : null;

      if (normPath) {
        for (const k of getPathLookupKeys(normPath)) {
          let pathHit = projectByPathKey.get(k);
          if (!pathHit) {
            const deferredHit = deferredCliProjectByPathKey.get(k);
            if (deferredHit) {
              activateProjectEntry(deferredHit);
              pathHit = deferredHit;
            }
          }
          if (pathHit) {
            if (!pathHit.uri && normUri) pathHit.uri = normUri;
            if (!pathHit.branchName && branchName) pathHit.branchName = branchName;
            if (!pathHit.groupId && groupId) pathHit.groupId = groupId;
            if (candidateNativeId && !pathHit.nativeProjectId) {
              pathHit.nativeProjectId = candidateNativeId;
              if (!projectIdByAlias.has(candidateNativeId)) {
                projectIdByAlias.set(candidateNativeId, pathHit.id);
              }
            }
            if (lastModifiedTime && (!pathHit.lastModifiedTime || Date.parse(lastModifiedTime) > Date.parse(pathHit.lastModifiedTime))) {
              pathHit.lastModifiedTime = lastModifiedTime;
            }
            return pathHit;
          }
        }
      }

      let resolvedId = !isGenericDbProjectId(id) ? String(id).trim() : '';
      if (!resolvedId && normPath) {
        resolvedId = deriveWorkspaceProjectId(normPath);
      }
      if (resolvedId && projectIdByAlias.has(resolvedId)) {
        resolvedId = projectIdByAlias.get(resolvedId);
      } else if (resolvedId && deferredCliProjectIdByAlias.has(resolvedId)) {
        resolvedId = deferredCliProjectIdByAlias.get(resolvedId);
      }
      if (resolvedId && !projectsById.has(resolvedId) && deferredCliProjectsById.has(resolvedId)) {
        activateProjectEntry(deferredCliProjectsById.get(resolvedId));
      }
      if (resolvedId && projectsById.has(resolvedId)) {
        const hit = projectsById.get(resolvedId);
        if (!hit.uri && normUri) hit.uri = normUri;
        if (!hit.branchName && branchName) hit.branchName = branchName;
        if (!hit.groupId && groupId) hit.groupId = groupId;
        if (candidateNativeId && !hit.nativeProjectId) hit.nativeProjectId = candidateNativeId;
        if (lastModifiedTime && (!hit.lastModifiedTime || Date.parse(lastModifiedTime) > Date.parse(hit.lastModifiedTime))) {
          hit.lastModifiedTime = lastModifiedTime;
        }
        if (normPath) {
          for (const k of getPathLookupKeys(normPath)) {
            if (!projectByPathKey.has(k)) projectByPathKey.set(k, hit);
          }
        }
        return hit;
      }

      if (!resolvedId) return null;

      const archEntry = archivedProjectsMap[resolvedId] || null;
      const isArchived = Boolean(archEntry);
      const resolvedGroupId = isArchived
        ? null
        : (groupByProject.get(resolvedId)
          || (normPath ? groupByWorkspace.get(normPath) : null)
          || groupId
          || null);

      const entry = {
        id: resolvedId,
        ...(candidateNativeId ? { nativeProjectId: candidateNativeId } : (isNativeProjectUuid(resolvedId) ? { nativeProjectId: resolvedId } : {})),
        name: String(name || extractWorkspaceDisplayName(normPath || normUri) || resolvedId),
        uri: normUri,
        path: normPath || null,
        rootPath: normPath || null,
        groupId: resolvedGroupId,
        pinned: isArchived ? false : pinnedProjects.has(resolvedId),
        archived: isArchived,
        ...(isArchived ? { archivedAt: archEntry.archivedAt, previousGroupId: archEntry.previousGroupId || null } : {}),
        source: typeof source === 'string' && source.trim() ? source.trim() : 'local',
        branchName: branchName || null,
        sessionCount: 0,
        lastModifiedTime: lastModifiedTime || null
      };
      projectsById.set(resolvedId, entry);
      if (normPath) {
        for (const k of getPathLookupKeys(normPath)) {
          if (!projectByPathKey.has(k)) projectByPathKey.set(k, entry);
        }
      }
      return entry;
    }

    const hostGroupIds = new Set();
    for (const row of dbRows) {
      const dbSource = String(row?.source || '').trim();
      const dbAgent = String(row?.agent_name || '').trim();
      const dbParent = String(row?.parent_conversation_id || '').trim();
      const dbDepth = Number(row?.nesting_depth) || 0;
      const dbProjectId = String(row?.project_id || '').trim();
      const isDbCli = isCliSessionSource(dbSource, dbProjectId);
      if ((!includeCliSessions && isDbCli) || dbAgent || dbParent || dbDepth > 0) {
        continue;
      }
      const dbGroup = String(row?.group_id || '').trim();
      if (dbGroup) hostGroupIds.add(dbGroup);
      const uris = parseWorkspaceUrisField(row?.workspace_uris);
      if (isDbCli && !cliPathMatcher.isAllowed(uris)) {
        continue;
      }
      const primaryUri = pickPrimaryWorkspaceUri(uris);
      if (primaryUri && !isTempBridgeWorkspace(primaryUri)) {
        registerProject({
          id: dbProjectId,
          uri: primaryUri,
          lastModifiedTime: row?.last_modified_time || null,
          groupId: dbGroup || null
        });
      } else if (!isGenericDbProjectId(dbProjectId)) {
        registerProject({
          id: dbProjectId,
          uri: primaryUri,
          lastModifiedTime: row?.last_modified_time || null,
          groupId: dbGroup || null
        });
      }
    }

    for (const root of (Array.isArray(roots) ? roots : [])) {
      const normPath = normalizeUriToPath(root);
      if (normPath) {
        registerProject({ fsPath: normPath, uri: pathToFileUri(normPath) });
      }
    }

    if (includeCliTrustedProjects && Array.isArray(cliTrustedRoots)) {
      for (const cliRoot of cliTrustedRoots) {
        const normPath = normalizeUriToPath(cliRoot);
        if (normPath) {
          registerProject({ fsPath: normPath, uri: pathToFileUri(normPath), source: 'cli-trusted' });
        }
      }
    }

    // Build initial longest-prefix matcher for registered projects + worktrees
    const baseRpcSessions = Array.isArray(rpcSessions) ? [...rpcSessions] : [];
    if (includeCliSessions && dbRows.length > 0) {
      const seenInputIds = new Set(
        baseRpcSessions
          .map((item) => (isPlainObject(item) ? String(item.cascadeId || item.id || '').trim() : ''))
          .filter(Boolean)
      );
      for (const row of dbRows) {
        const cid = String(row?.conversation_id || '').trim();
        if (!cid || seenInputIds.has(cid) || deletedMap[cid]) continue;
        const dbSource = String(row?.source || '').trim();
        const dbProjectId = String(row?.project_id || '').trim();
        if (!isCliSessionSource(dbSource, dbProjectId)) continue;
        const dbAgent = String(row?.agent_name || '').trim();
        const dbParent = String(row?.parent_conversation_id || '').trim();
        const dbDepth = Number(row?.nesting_depth) || 0;
        if (dbAgent || dbParent || dbDepth > 0) continue;
        const dbUris = parseWorkspaceUrisField(row?.workspace_uris);
        if (!cliPathMatcher.isAllowed(dbUris)) continue;
        const primaryUri = pickPrimaryWorkspaceUri(dbUris);
        const dbTitle = String(row?.title || '').trim();
        const dbPreview = String(row?.preview || '').replace(/\s+/g, ' ').trim();
        const effectiveTitle = dbTitle || (dbPreview ? dbPreview.slice(0, 120) : '');
        const dbStepCount = Number.isFinite(Number(row?.step_count)) ? Number(row.step_count) : 0;
        if (!effectiveTitle && dbStepCount <= 0) continue;
        seenInputIds.add(cid);
        baseRpcSessions.push({
          cascadeId: cid,
          title: effectiveTitle,
          summary: dbPreview || effectiveTitle,
          hasTitle: Boolean(effectiveTitle),
          status: String(row?.status || 'CASCADE_RUN_STATUS_IDLE'),
          isRunning: RUNNING_STATUS_RE.test(String(row?.status || '')),
          stepCount: dbStepCount,
          createdTime: row?.last_modified_time || null,
          lastModifiedTime: row?.last_modified_time || null,
          ...(row?.last_user_input_time ? { lastUserInputTime: row.last_user_input_time } : {}),
          workspaceUri: primaryUri || null,
          workspaces: dbUris.map((u) => ({ workspaceFolderAbsoluteUri: u })),
          nativeProjectId: isNativeProjectUuid(dbProjectId) ? dbProjectId : null,
          source: dbSource || 'CORTEX_TRAJECTORY_SOURCE_CLI',
          isCli: true,
          fromCliDb: true
        });
      }
    }

    if (includeWorktreeSwarmWorkers) {
      const seenSwarmIds = new Set(
        baseRpcSessions.map((s) => String(s?.cascadeId || s?.id || '').trim()).filter(Boolean)
      );
      for (const row of dbRows) {
        const cid = String(row?.conversation_id || '').trim();
        if (!cid || seenSwarmIds.has(cid) || deletedMap[cid]) continue;
        const dbSource = String(row?.source || '').trim();
        const dbProjectId = String(row?.project_id || '').trim();
        if (isCliSessionSource(dbSource, dbProjectId)) continue;
        const dbAgent = String(row?.agent_name || '').trim();
        const dbParent = String(row?.parent_conversation_id || '').trim();
        if (!dbAgent || !dbParent) continue;
        if (NON_SWARM_BUILTIN_SUBAGENTS.has(dbAgent.toLowerCase())) continue;
        const dbRunning = RUNNING_STATUS_RE.test(String(row?.status || ''));
        const dbKilled = Number(row?.killed) === 1;
        if (dbKilled && !dbRunning) continue;
        const dbUris = parseWorkspaceUrisField(row?.workspace_uris);
        if (dbUris.length === 0) continue;
        const primaryUri = pickPrimaryWorkspaceUri(dbUris);
        const dbTitle = String(row?.title || '').trim();
        const dbPreview = String(row?.preview || '').replace(/\s+/g, ' ').trim();
        const effectiveTitle = dbTitle || (dbPreview ? dbPreview.slice(0, 120) : '');
        const dbStepCount = Number.isFinite(Number(row?.step_count)) ? Number(row.step_count) : 0;
        seenSwarmIds.add(cid);
        baseRpcSessions.push({
          cascadeId: cid,
          title: effectiveTitle || dbAgent,
          summary: dbPreview || effectiveTitle || dbAgent,
          hasTitle: Boolean(effectiveTitle || dbAgent),
          status: String(row?.status || 'CASCADE_RUN_STATUS_IDLE'),
          isRunning: dbRunning,
          stepCount: dbStepCount,
          createdTime: row?.last_modified_time || null,
          lastModifiedTime: row?.last_modified_time || null,
          ...(row?.last_user_input_time ? { lastUserInputTime: row.last_user_input_time } : {}),
          workspaceUri: primaryUri || null,
          workspaces: dbUris.map((u) => ({ workspaceFolderAbsoluteUri: u })),
          nativeProjectId: isNativeProjectUuid(dbProjectId) ? dbProjectId : null,
          parentConversationId: dbParent,
          nestingDepth: Number.isFinite(Number(row?.nesting_depth)) ? Number(row.nesting_depth) : 1,
          agentName: dbAgent,
          source: dbSource || null,
          killed: dbKilled,
          isSubagent: true,
          fromSwarmDb: true
        });
      }
    }

    const enrichedAll = [];
    for (const s of baseRpcSessions) {
      if (!isPlainObject(s)) continue;
      const cid = String(s.cascadeId || s.id || '').trim();
      if (!cid || deletedMap[cid]) continue;

      const dbRow = dbById.get(cid) || null;
      const dbUris = dbRow ? parseWorkspaceUrisField(dbRow.workspace_uris) : [];
      const rpcUris = Array.isArray(s.workspaces)
        ? s.workspaces.map((ws) => (isPlainObject(ws) ? (ws.workspaceFolderAbsoluteUri || ws.workspaceUri || '') : '')).filter(Boolean)
        : [];
      const binding = bindingsMap[cid] || null;
      const allWsUris = [s.workspaceUri, ...rpcUris, ...dbUris, binding?.workspaceUri].filter(Boolean);
      const isInternalTempOnlySession = allWsUris.length > 0 && allWsUris.every((u) => isTempBridgeWorkspace(u));
      if (isInternalTempOnlySession && !pinnedSessions.has(cid)) continue;

      const rawWsUri = s.workspaceUri && !isTempBridgeWorkspace(s.workspaceUri) ? s.workspaceUri : null;
      const primaryWsUri = rawWsUri || pickPrimaryWorkspaceUri(rpcUris) || pickPrimaryWorkspaceUri(dbUris) || binding?.workspaceUri || null;
      const normWsPath = normalizeUriToPath(primaryWsUri);
      const dbProjectId = String(s.nativeProjectId || dbRow?.project_id || '').trim();
      if (!pinnedSessions.has(cid) && isDeletedProjectMatch({ id: dbProjectId, rootPath: normWsPath, uri: primaryWsUri })) {
        continue;
      }
      const dbGroupId = String(s.nativeGroupId || dbRow?.group_id || '').trim();
      if (dbGroupId) hostGroupIds.add(dbGroupId);

      const rootConversationId = String(
        s.rootConversationId || dbRow?.root_conversation_id || ''
      ).trim() || null;
      const parentConversationId = String(
        dbRow?.parent_conversation_id
        || s.parentConversationId
        || dbParentsById.get(cid)
        || (rootConversationId && rootConversationId !== cid ? rootConversationId : '')
        || ''
      ).trim() || null;
      const nestingDepth = Number.isFinite(Number(dbRow?.nesting_depth))
        ? Number(dbRow.nesting_depth)
        : (Number.isFinite(Number(s.nestingDepth)) ? Number(s.nestingDepth) : (parentConversationId ? 1 : 0));
      const agentName = String(dbRow?.agent_name || s.agentName || '').trim() || null;
      const trajectoryType = String(s.trajectoryType || '').trim() || null;
      const sessionSource = String(s.source || dbRow?.source || '').trim() || null;
      const isCli = Boolean(s.isCli || isCliSessionSource(sessionSource, dbProjectId));
      const cliCandidatePaths = isCli ? [s.workspaceUri, ...rpcUris, ...dbUris, binding?.workspaceUri, normWsPath].filter(Boolean) : [];
      const isBlockedCli = Boolean(isCli && !cliPathMatcher.isAllowed(cliCandidatePaths));
      const isHiddenCli = Boolean((!includeCliSessions && isCli) || isBlockedCli);
      const sessionTags = Array.isArray(s.tags)
        ? s.tags.map((tag) => String(tag || '').trim()).filter(Boolean)
        : [];
      const hasSideChannelTag = sessionTags.some((tag) => SIDE_CHANNEL_TAG_RE.test(tag));
      const isSideQuestion = Boolean(
        s.isSideQuestion
        || (trajectoryType && SIDE_CHANNEL_TRAJECTORY_TYPE_RE.test(trajectoryType))
        || hasSideChannelTag
      );
      const dbLastUserInputIdx = dbRow && dbRow.last_user_input_step_index !== undefined && dbRow.last_user_input_step_index !== null
        ? Number(dbRow.last_user_input_step_index)
        : null;
      const effectiveStepCount = Number.isFinite(Number(s.stepCount))
        ? Number(s.stepCount)
        : (dbRow && Number.isFinite(Number(dbRow.step_count)) ? Number(dbRow.step_count) : 0);
      const hasDisplayTitle = Boolean(
        String(s.title || '').trim()
        || String(s.summary || '').trim()
        || String(dbRow?.title || '').trim()
        || String(dbRow?.preview || '').trim()
      );
      const isRunningSession = Boolean(s.isRunning || RUNNING_STATUS_RE.test(String(s.status || '')) || s.notFullyIdle);
      const isKilled = Boolean(s.killed || Number(dbRow?.killed) === 1);
      const isInternalGhost = Boolean(
        !isRunningSession
        && !pinnedSessions.has(cid)
        && !s.nativePinned
        && !s.recentlyCreated
        && !(agentName && !isKilled)
        && dbLastUserInputIdx !== null
        && Number.isFinite(dbLastUserInputIdx)
        && dbLastUserInputIdx < 0
        && effectiveStepCount <= 0
        && !hasDisplayTitle
      );
      const isSubagent = Boolean(
        s.isSubagent
        || isSideQuestion
        || parentConversationId
        || nestingDepth > 0
        || agentName
        || (sessionSource && INTERNAL_SOURCE_RE.test(sessionSource))
      );

      let proj = null;
      if (Object.prototype.hasOwnProperty.call(overridesMap, cid)) {
        const overridePid = overridesMap[cid];
        if (overridePid) {
          const mappedPid = projectIdByAlias.get(overridePid) || overridePid;
          proj = projectsById.get(mappedPid) || null;
          if (!proj) {
            const deferredPid = deferredCliProjectIdByAlias.get(overridePid) || overridePid;
            const deferredHit = deferredCliProjectsById.get(deferredPid) || null;
            if (deferredHit) {
              activateProjectEntry(deferredHit);
              proj = deferredHit;
            }
          }
        }
      } else if (!isSideQuestion && !isInternalGhost && !isHiddenCli && ((primaryWsUri && !isTempBridgeWorkspace(primaryWsUri)) || !isGenericDbProjectId(dbProjectId))) {
        const isRunningForProj = Boolean(s.isRunning || RUNNING_STATUS_RE.test(String(s.status || '')) || s.notFullyIdle);
        const projCompletedTime = isRunningForProj
          ? (s.lastCompletedTime || s.lastCompletedAt || s.createdTime || null)
          : (s.lastCompletedTime || s.lastCompletedAt || s.lastModifiedTime || s.createdTime || dbRow?.last_modified_time || null);
        proj = registerProject({
          id: dbProjectId,
          uri: primaryWsUri,
          name: s.repoName || extractWorkspaceDisplayName(primaryWsUri),
          branchName: s.branchName || null,
          lastModifiedTime: projCompletedTime,
          groupId: dbGroupId || null
        });
      }

      const projectId = proj?.id || (Object.prototype.hasOwnProperty.call(overridesMap, cid) ? overridesMap[cid] : (!isGenericDbProjectId(dbProjectId) ? dbProjectId : null));
      const projectName = proj?.name || (projectId === null ? null : (s.repoName || extractWorkspaceDisplayName(primaryWsUri) || null));
      const archEntry = archivedMap[cid] || null;
      const archived = s.fromConversationService === true
        ? Boolean(s.nativeArchived)
        : Boolean(archEntry || s.nativeArchived);

      const groupId = groupBySession.get(cid)
        || (projectId ? groupByProject.get(projectId) : null)
        || (normWsPath ? groupByWorkspace.get(normWsPath) : null)
        || (dbGroupId || null)
        || (proj?.groupId || null);

      const pinned = Boolean(pinnedSessions.has(cid) || s.nativePinned);
      const pinnedAt = pinned ? (persisted.pinTimestamps?.sessions?.[cid] || null) : null;
      const forkedFrom = normalizeForkedFrom(s);
      const lastUserInputTime = s.lastUserInputTime || dbRow?.last_user_input_time || null;
      const dbPreviewText = isCli && !String(s.title || '').trim() && !String(s.summary || '').trim()
        ? String(dbRow?.preview || '').replace(/\s+/g, ' ').trim()
        : '';
      const enriched = {
        ...s,
        ...(dbPreviewText ? { title: dbPreviewText.slice(0, 120), summary: dbPreviewText, hasTitle: true } : {}),
        cascadeId: cid,
        workspaceUri: primaryWsUri,
        dbWorkspaceUris: dbUris.filter((u) => u && !isTempBridgeWorkspace(u)),
        nativeProjectId: isNativeProjectUuid(dbProjectId) ? dbProjectId : (proj?.nativeProjectId || null),
        groupId: groupId || null,
        projectId: projectId || null,
        projectName,
        pinned,
        pinnedAt,
        archived,
        ...(archived ? { archivedAt: archEntry?.archivedAt || s.lastModifiedTime || s.createdTime || null } : {}),
        ...(lastUserInputTime ? { lastUserInputTime } : {}),
        ...(forkedFrom ? { forkedFrom } : {}),
        parentConversationId,
        nestingDepth,
        agentName,
        trajectoryType,
        source: sessionSource,
        killed: isKilled,
        isCli,
        ...(isBlockedCli ? { isBlockedCli: true } : {}),
        isSideQuestion,
        isInternalGhost,
        isSubagent,
        isSwarmWorker: false
      };
      enrichedAll.push(enriched);

      if (proj && !archived && !isSideQuestion && !isInternalGhost && !isHiddenCli && (!isSubagent || includeSubagents)) {
        proj.sessionCount += 1;
      }
    }

    // Aggregate multi-worktree projects and attach worktree metadata to sessions
    const agg = aggregateWorktreeProjects({
      projects: Array.from(projectsById.values()),
      sessions: enrichedAll,
      persistedOrg: persisted,
      worktreeDiscovery,
      includeSubagents,
      includeCliSessions,
      includeWorktreeSwarmWorkers
    });

    const knownWts = agg.allKnownWorktrees || [];
    for (const es of enrichedAll) {
      if (es.projectId && agg.mergedIdToPrimaryId?.has(es.projectId)) {
        es.projectId = agg.mergedIdToPrimaryId.get(es.projectId);
        const primaryProj = agg.projects.find((p) => p.id === es.projectId);
        if (primaryProj) {
          es.projectName = primaryProj.name;
          if (!es.groupId && primaryProj.groupId) es.groupId = primaryProj.groupId;
        }
      }
      const binding = bindingsMap[es.cascadeId] || null;
      const rawWsCandidates = [
        es.workspacePath,
        es.workspaceUri,
        ...(Array.isArray(es.workspaces) ? es.workspaces.map((w) => w?.workspaceFolderAbsoluteUri || w?.workspaceUri || '') : []),
        ...(Array.isArray(es.dbWorkspaceUris) ? es.dbWorkspaceUris : []),
        binding?.workspacePath,
        binding?.workspaceUri
      ].filter(Boolean);
      const matchedWt = matchPreferredWorktreeForSession(rawWsCandidates, knownWts);
      if (matchedWt) {
        es.worktreeId = matchedWt.worktreeId;
        es.worktreePath = matchedWt.path;
        es.worktreeBranch = matchedWt.branch || matchedWt.displayLabel;
        es.worktreeStatus = matchedWt.status;
        if (matchedWt.repoKey && agg.repoKeyToPrimaryProject?.has(matchedWt.repoKey)) {
          const unifiedProj = agg.repoKeyToPrimaryProject.get(matchedWt.repoKey);
          if (unifiedProj && !Object.prototype.hasOwnProperty.call(overridesMap, es.cascadeId)) {
            es.projectId = unifiedProj.id;
            es.projectName = unifiedProj.name;
            if (!es.groupId && unifiedProj.groupId) es.groupId = unifiedProj.groupId;
          }
        }
        if (includeWorktreeSwarmWorkers && isLinkedWorktreeSwarmWorker(es, matchedWt)) {
          es.isSwarmWorker = true;
          if (!String(es.title || '').trim() && es.agentName) {
            es.title = es.agentName;
            es.hasTitle = true;
          }
          if (!es.archived && !includeSubagents && es.isSubagent && es.projectId) {
            const ownerProj = agg.projects.find((p) => p.id === es.projectId);
            if (ownerProj) ownerProj.sessionCount = Number(ownerProj.sessionCount || 0) + 1;
          }
        }
      } else if (binding?.worktreeId) {
        es.worktreeId = binding.worktreeId;
        es.worktreePath = binding.workspacePath || null;
      }
      delete es.dbWorkspaceUris;
    }

    const visibleSessions = enrichedAll.filter((s) => {
      if (s.isSideQuestion || s.isInternalGhost) return false;
      if (!includeSubagents && s.isSubagent && !s.isSwarmWorker) return false;
      if ((!includeCliSessions || s.isBlockedCli) && s.isCli) return false;
      if (!includeArchived && s.archived) return false;
      return true;
    });

    const pinnedGlobalOrder = Array.isArray(persisted.sessionOrder?.__pinned__) ? persisted.sessionOrder.__pinned__ : [];
    const pinnedGlobalIdx = new Map(pinnedGlobalOrder.map((id, idx) => [id, idx]));

    const getSessionCompletedSortMs = (s) => {
      const completedMs = Date.parse(s.lastCompletedTime || s.lastCompletedAt || '') || 0;
      if (completedMs > 0) return completedMs;
      const running = Boolean(s.isRunning || RUNNING_STATUS_RE.test(String(s.status || '')) || s.notFullyIdle);
      if (running) return Date.parse(s.createdTime || '') || 0;
      return Date.parse(s.lastModifiedTime || s.createdTime || '') || 0;
    };

    visibleSessions.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (a.pinned && b.pinned) {
        if (pinnedGlobalIdx.has(a.cascadeId) && pinnedGlobalIdx.has(b.cascadeId)) {
          return pinnedGlobalIdx.get(a.cascadeId) - pinnedGlobalIdx.get(b.cascadeId);
        }
      }
      const tb = getSessionCompletedSortMs(b);
      const ta = getSessionCompletedSortMs(a);
      return tb - ta;
    });

    const parsedLimit = Number(limit);
    const effectiveLimit = Number.isFinite(parsedLimit) && parsedLimit > 0
      ? Math.min(Math.floor(parsedLimit), MAX_SESSION_LIMIT)
      : DEFAULT_SESSION_LIMIT;
    const boundedSessions = visibleSessions.slice(0, effectiveLimit);

    const groupsById = new Map();
    for (const g of persisted.groups) {
      groupsById.set(g.id, {
        id: g.id,
        name: g.name,
        ...(g.icon ? { icon: g.icon } : {}),
        source: g.source || 'user',
        collapsed: Boolean(g.collapsed),
        pinned: pinnedGroups.has(g.id),
        order: g.order,
        projectIds: [...g.projectIds],
        workspaceUris: [...g.workspaceUris],
        sessionIds: [...g.sessionIds]
      });
    }
    let hostOrder = persisted.groups.length;
    for (const hgid of hostGroupIds) {
      if (!groupsById.has(hgid)) {
        groupsById.set(hgid, {
          id: hgid,
          name: hgid,
          source: 'host',
          collapsed: false,
          pinned: pinnedGroups.has(hgid),
          order: hostOrder++,
          projectIds: [],
          workspaceUris: [],
          sessionIds: []
        });
      }
    }

    for (const proj of agg.projects) {
      if (!proj.archived && proj.groupId && groupsById.has(proj.groupId)) {
        const g = groupsById.get(proj.groupId);
        if (!g.projectIds.includes(proj.id)) g.projectIds.push(proj.id);
        if (proj.uri && !g.workspaceUris.includes(proj.uri)) g.workspaceUris.push(proj.uri);
      }
    }
    for (const s of visibleSessions) {
      if (s.groupId && groupsById.has(s.groupId)) {
        const g = groupsById.get(s.groupId);
        if (!g.sessionIds.includes(s.cascadeId)) g.sessionIds.push(s.cascadeId);
      }
    }

    const projectOrderMap = persisted.projectOrder || {};
    const projects = agg.projects.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      const ga = a.groupId || '__ungrouped__';
      const gb = b.groupId || '__ungrouped__';
      if (ga === gb && projectOrderMap[ga]) {
        const zoneArr = a.pinned ? projectOrderMap[ga].pinned : projectOrderMap[ga].normal;
        if (Array.isArray(zoneArr) && zoneArr.length > 0) {
          const ia = zoneArr.indexOf(a.id);
          const ib = zoneArr.indexOf(b.id);
          if (ia >= 0 && ib >= 0) return ia - ib;
          if (ia >= 0) return 1;
          if (ib >= 0) return -1;
        }
      }
      const tb = Date.parse(b.lastModifiedTime || '') || 0;
      const ta = Date.parse(a.lastModifiedTime || '') || 0;
      if (tb !== ta) return tb - ta;
      return a.name.localeCompare(b.name);
    });

    const grpPinnedIdx = new Map((persisted.groupOrder?.pinned || []).map((id, idx) => [id, idx]));
    const grpNormalIdx = new Map((persisted.groupOrder?.normal || []).map((id, idx) => [id, idx]));

    const groups = Array.from(groupsById.values()).sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (a.pinned) {
        const ia = grpPinnedIdx.has(a.id) ? grpPinnedIdx.get(a.id) : Number.MAX_SAFE_INTEGER;
        const ib = grpPinnedIdx.has(b.id) ? grpPinnedIdx.get(b.id) : Number.MAX_SAFE_INTEGER;
        if (ia !== ib) return ia - ib;
      } else {
        const ia = grpNormalIdx.has(a.id) ? grpNormalIdx.get(a.id) : Number.MAX_SAFE_INTEGER;
        const ib = grpNormalIdx.has(b.id) ? grpNormalIdx.get(b.id) : Number.MAX_SAFE_INTEGER;
        if (ia !== ib) return ia - ib;
      }
      if (a.order !== b.order) return a.order - b.order;
      return a.name.localeCompare(b.name);
    });

    const archivedIdsUnion = new Set(Object.keys(archivedMap));
    for (const es of enrichedAll) {
      if (es.isSideQuestion || es.isInternalGhost) continue;
      if (!includeSubagents && es.isSubagent && !es.isSwarmWorker) continue;
      if ((!includeCliSessions || es.isBlockedCli) && es.isCli) continue;
      if (es.archived) {
        archivedIdsUnion.add(es.cascadeId);
      } else if (es.fromConversationService === true) {
        archivedIdsUnion.delete(es.cascadeId);
      }
    }

    const effectiveCollapsedNodes = {
      projects: { ...(persisted.collapsedNodes?.projects || {}) },
      worktrees: { ...(persisted.collapsedNodes?.worktrees || {}) }
    };
    for (const p of projects) {
      if (p.collapsed) {
        effectiveCollapsedNodes.projects[p.id] = true;
      }
      if (Array.isArray(p.worktrees)) {
        for (const wt of p.worktrees) {
          if (wt?.collapsed && wt.worktreeId) {
            effectiveCollapsedNodes.worktrees[wt.worktreeId] = true;
          }
        }
      }
    }

    return {
      version: 2,
      revision: persisted.revision,
      sessions: boundedSessions,
      totalVisibleSessions: visibleSessions.length,
      groups,
      projects,
      collapsedNodes: effectiveCollapsedNodes,
      pins: {
        sessions: [...persisted.pins.sessions],
        projects: [...persisted.pins.projects],
        groups: [...persisted.pins.groups]
      },
      pinTimestamps: persisted.pinTimestamps,
      projectGroupMap: persisted.projectGroupMap,
      sessionGroupMap: persisted.sessionGroupMap,
      sessionProjectOverrides: persisted.sessionProjectOverrides,
      groupOrder: persisted.groupOrder,
      projectOrder: persisted.projectOrder,
      sessionOrder: persisted.sessionOrder,
      worktreeTombstones: persisted.worktreeTombstones || {},
      worktreeNames: isPlainObject(persisted.worktreeNames) ? persisted.worktreeNames : {},
      archivedCount: archivedIdsUnion.size,
      archivedProjects: archivedProjectsMap,
      archivedProjectCount: Object.keys(archivedProjectsMap).length,
      archivedWorktrees: isPlainObject(persisted.archivedWorktrees) ? persisted.archivedWorktrees : {},
      archivedWorktreeCount: Object.keys(isPlainObject(persisted.archivedWorktrees) ? persisted.archivedWorktrees : {}).length,
      restoredProjects: isPlainObject(persisted.restoredProjects) ? persisted.restoredProjects : {},
      ...(includeArchived ? { archivedSessions: archivedMap } : {}),
      defaultSessionPath: persisted.defaultSessionPath || path.join(os.homedir(), 'antigravity-workspace')
    };
  }

  function getOrg(opts = {}) {
    if (typeof options.dbPath !== 'undefined' || options.useEnrichInGetOrg) {
      const res = enrichSessionsAndOrg({ ...opts, limit: MAX_SESSION_LIMIT });
      return {
        ok: true,
        version: 2,
        revision: res.revision,
        groups: res.groups,
        projects: res.projects,
        collapsedNodes: res.collapsedNodes,
        pins: res.pins,
        pinTimestamps: res.pinTimestamps,
        projectGroupMap: res.projectGroupMap,
        sessionGroupMap: res.sessionGroupMap,
        sessionProjectOverrides: res.sessionProjectOverrides,
        groupOrder: res.groupOrder,
        projectOrder: res.projectOrder,
        sessionOrder: res.sessionOrder,
        worktreeTombstones: res.worktreeTombstones,
        worktreeNames: res.worktreeNames || {},
        archivedCount: res.archivedCount,
        archivedProjects: res.archivedProjects || {},
        archivedProjectCount: res.archivedProjectCount || 0,
        archivedWorktrees: res.archivedWorktrees || {},
        archivedWorktreeCount: res.archivedWorktreeCount || 0,
        restoredProjects: res.restoredProjects || {},
        ...(opts?.includeArchived ? { archivedSessions: res.archivedSessions || {} } : {}),
        defaultSessionPath: res.defaultSessionPath
      };
    }
    const org = loadPersistedOrg();
    return buildOrgSnapshot(org, opts);
  }

  function getKnownDbWorkspaceRoots({
    includeCliSessions = false,
    includeWorktreeSwarmWorkers = false,
    cliAllowlist = [],
    cliBlocklist = []
  } = {}) {
    const cliPathMatcher = createCliSessionPathMatcher({ cliAllowlist, cliBlocklist });
    const rows = loadDbRows();
    const out = [];
    const seen = new Set();
    for (const row of rows) {
      const dbSource = String(row?.source || '').trim();
      const dbAgent = String(row?.agent_name || '').trim();
      const isDbCli = isCliSessionSource(dbSource, row?.project_id);
      const isDbSwarmWorker = Boolean(
        includeWorktreeSwarmWorkers
        && !isDbCli
        && !row?.killed
        && dbAgent
        && String(row?.parent_conversation_id || '').trim()
        && !NON_SWARM_BUILTIN_SUBAGENTS.has(dbAgent.toLowerCase())
      );
      if ((!includeCliSessions && isDbCli) || (dbAgent && !isDbSwarmWorker)) continue;
      const uris = parseWorkspaceUrisField(row?.workspace_uris);
      if (isDbCli && !cliPathMatcher.isAllowed(uris)) continue;
      for (const uri of uris) {
        if (!uri || isTempBridgeWorkspace(uri)) continue;
        const norm = normalizeUriToPath(uri);
        if (!norm || isForbiddenSystemRoot(norm)) continue;
        const key = canonicalKey(norm);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        out.push(norm);
      }
    }
    return out;
  }

  function resolveNativeProjectId({ projectId = '', workspacePath = '' } = {}) {
    const cleanPid = String(projectId || '').trim();
    if (isNativeProjectUuid(cleanPid)) return cleanPid;
    const normTarget = normalizeUriToPath(workspacePath);
    const targetKeys = normTarget ? new Set(getPathLookupKeys(normTarget)) : null;
    const rows = loadDbRows();
    for (const row of rows) {
      const dbPid = String(row?.project_id || '').trim();
      if (!isNativeProjectUuid(dbPid)) continue;
      if (targetKeys) {
        const uris = parseWorkspaceUrisField(row?.workspace_uris);
        for (const u of uris) {
          const np = normalizeUriToPath(u);
          if (np && getPathLookupKeys(np).some((k) => targetKeys.has(k))) {
            return dbPid;
          }
        }
      }
    }
    return null;
  }

  return {
    orgPath,
    loadPersistedOrg,
    mutateOrgAtomically,
    migrateWorkspaceMetaV1,
    materializeProjectInOrg,
    syncFromExternalSignal,
    startWatching,
    dispose,
    getOrg,
    buildOrgSnapshot,
    enrichSessionsAndOrg,
    getKnownDbWorkspaceRoots,
    resolveNativeProjectId,
    togglePin,
    mutateGroup,
    mutateProject,
    setNodeCollapsed,
    bindSessionWorkspace,
    syncWorktreeTopology,
    reorderOrg,
    archiveSession,
    archiveWorktree,
    renameWorktree,
    deleteSessionOrgRecord,
    reconcileSessionsLifecycle
  };
}

module.exports = {
  DEFAULT_SESSION_LIMIT,
  MAX_SESSION_LIMIT,
  createEmptyPersistedOrg,
  sanitizePersistedOrg,
  buildOrgBusSummary,
  aggregateWorktreeProjects,
  matchPreferredWorktreeForSession,
  isSwarmWorkerCandidate,
  isLinkedWorktreeSwarmWorker,
  sanitizeEntityIcon,
  readConversationSummariesDb,
  readConversationParentsDb,
  clearConversationSummariesDbCache,
  createSessionOrgCore
};
