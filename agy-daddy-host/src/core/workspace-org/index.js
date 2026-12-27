// @ts-check
'use strict';

const fs = require('node:fs');
const pathCanonicalizer = require('./path-canonicalizer');
const pathFilterMod = require('./path-filter');
const worktreeDiscoveryMod = require('./worktree-discovery');
const sessionOrgCoreMod = require('./session-org-core');
const worktreeSessionRegistryMod = require('./worktree-session-registry');

/**
 * Validates and resolves a target workspace/worktree for session creation (`StartCascade`),
 * rejecting missing worktree paths, bare repos, forbidden system roots, and outside paths
 * without ever silently falling back to another directory.
 */
async function resolveAndValidateSessionTarget(body = {}, {
  getAllowedRoots = null,
  worktreeDiscovery = null,
  resolveProjectById = null,
  resolveGroupById = null,
  defaultSessionPath = ''
} = {}) {
  const b = pathCanonicalizer.isPlainObject(body) ? body : {};
  const cleanProjectId = typeof b.projectId === 'string' && b.projectId.trim() ? b.projectId.trim() : null;
  const cleanGroupId = typeof b.groupId === 'string' && b.groupId.trim() && b.groupId.trim() !== '__ungrouped__'
    ? b.groupId.trim()
    : null;
  const rawScope = typeof b.targetScope === 'string' ? b.targetScope.trim().toLowerCase() : '';
  const requestedScope = ['worktree', 'repo', 'group'].includes(rawScope) ? rawScope : '';
  const rawWorktreePath = typeof b.worktreePath === 'string' && b.worktreePath.trim() ? b.worktreePath.trim() : '';
  const rawWorkspaceUri = typeof b.workspaceUri === 'string' && b.workspaceUri.trim() ? b.workspaceUri.trim() : '';
  const standalone = b.standalone === true;

  // Group (multi-workspace) target resolution
  if (cleanGroupId && (requestedScope === 'group' || (!rawWorktreePath && !cleanProjectId && !rawWorkspaceUri))) {
    if (typeof resolveGroupById !== 'function') {
      return { ok: false, statusCode: 404, error: 'GROUP_NOT_FOUND' };
    }
    const group = resolveGroupById(cleanGroupId);
    if (!group || typeof group !== 'object') {
      return { ok: false, statusCode: 404, error: 'GROUP_NOT_FOUND' };
    }

    const rawCandidates = [];
    if (Array.isArray(group.projects)) {
      for (const p of group.projects) {
        if (typeof p?.rootPath === 'string' && p.rootPath.trim()) rawCandidates.push(p.rootPath.trim());
        else if (typeof p?.uri === 'string' && p.uri.trim()) rawCandidates.push(p.uri.trim());
      }
    }
    if (Array.isArray(group.projectIds) && typeof resolveProjectById === 'function') {
      for (const pid of group.projectIds) {
        if (typeof pid !== 'string' || !pid.trim()) continue;
        const p = resolveProjectById(pid.trim(), {});
        if (typeof p?.rootPath === 'string' && p.rootPath.trim()) rawCandidates.push(p.rootPath.trim());
        else if (typeof p?.uri === 'string' && p.uri.trim()) rawCandidates.push(p.uri.trim());
      }
    }
    if (Array.isArray(group.workspaceUris)) {
      for (const u of group.workspaceUris) {
        if (typeof u === 'string' && u.trim()) rawCandidates.push(u.trim());
      }
    }

    const rawAllowed = typeof getAllowedRoots === 'function' ? getAllowedRoots() : null;
    const hasAllowedRoots = Array.isArray(rawAllowed) && rawAllowed.length > 0;
    const expandedAllowed = hasAllowedRoots
      ? (() => {
          const allowedCanonRoots = rawAllowed
            .map((r) => pathCanonicalizer.canonicalizePath(r) || pathCanonicalizer.normalizeLocalPath(r))
            .filter(Boolean);
          return worktreeDiscovery
            ? worktreeDiscovery.getAuthorizedWorktreeRoots(allowedCanonRoots)
            : allowedCanonRoots;
        })()
      : [];

    const seenKeys = new Set();
    const validPaths = [];
    const validUris = [];
    const candidateEntries = [];
    for (const raw of rawCandidates) {
      const norm = pathCanonicalizer.normalizeLocalPath(raw);
      if (!norm || pathCanonicalizer.isForbiddenSystemRoot(norm)) continue;
      const canon = pathCanonicalizer.canonicalizePath(norm) || norm;
      if (pathCanonicalizer.isForbiddenSystemRoot(canon)) continue;
      const key = pathCanonicalizer.canonicalKey(canon) || canon;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      candidateEntries.push({ canon, key });
    }

    if (worktreeDiscovery && candidateEntries.length > 0) {
      await worktreeDiscovery.warmRoots(
        candidateEntries.map((c) => c.canon),
        { refresh: false, softTimeoutMs: 150 }
      );
    }
    const knownWts = worktreeDiscovery ? worktreeDiscovery.getAllKnownWorktrees() : [];

    for (const { canon } of candidateEntries) {
      const wt = pathCanonicalizer.matchWorktreeByLongestPrefix(canon, knownWts);
      if (wt && (wt.bare || wt.status === 'bare' || wt.prunable || wt.status === 'missing')) continue;
      try {
        if (!fs.existsSync(canon) || !fs.statSync(canon).isDirectory()) continue;
      } catch {
        continue;
      }
      if (hasAllowedRoots && !expandedAllowed.some((allowed) => pathCanonicalizer.isSameOrInside(canon, allowed))) {
        continue;
      }
      const uri = pathCanonicalizer.pathToFileUri(canon);
      if (!uri) continue;
      validPaths.push(canon);
      validUris.push(uri);
    }

    if (validPaths.length === 0) {
      return { ok: false, statusCode: 400, error: 'GROUP_HAS_NO_VALID_WORKSPACES' };
    }

    return {
      ok: true,
      targetScope: 'group',
      groupId: String(group.id || cleanGroupId),
      groupName: typeof group.name === 'string' && group.name.trim() ? group.name.trim() : null,
      projectId: null,
      projectName: null,
      resolvedProject: null,
      workspacePath: validPaths[0],
      workspaceUri: validUris[0],
      workspacePaths: validPaths,
      workspaceUris: validUris,
      worktreeId: null
    };
  }

  let resolvedProject = null;
  if (cleanProjectId && typeof resolveProjectById === 'function') {
    resolvedProject = resolveProjectById(cleanProjectId, { workspaceUri: rawWorkspaceUri || rawWorktreePath });
    if (!resolvedProject && !rawWorkspaceUri && !rawWorktreePath) {
      return { ok: false, statusCode: 404, error: 'PROJECT_NOT_FOUND' };
    }
  }

  let targetRaw = rawWorktreePath || rawWorkspaceUri || resolvedProject?.rootPath || '';
  const explicitTargetProvided = Boolean(rawWorktreePath || rawWorkspaceUri);

  if (!targetRaw && !standalone && defaultSessionPath) {
    if (!pathCanonicalizer.isForbiddenSystemRoot(defaultSessionPath)) {
      if (b.standalone !== false) {
        try {
          fs.mkdirSync(defaultSessionPath, { recursive: true });
        } catch {}
      }
      try {
        if (fs.existsSync(defaultSessionPath)) {
          targetRaw = defaultSessionPath;
        }
      } catch {}
    }
  }

  if (!targetRaw) {
    return {
      ok: true,
      targetScope: requestedScope === 'worktree' ? 'worktree' : 'repo',
      groupId: null,
      groupName: null,
      projectId: resolvedProject?.id || cleanProjectId || null,
      projectName: resolvedProject?.name || null,
      resolvedProject,
      workspacePath: '',
      workspaceUri: '',
      workspacePaths: [],
      workspaceUris: [],
      worktreeId: null
    };
  }

  const normTarget = pathCanonicalizer.normalizeLocalPath(targetRaw);
  if (!normTarget) {
    return { ok: false, statusCode: 400, error: 'INVALID_WORKSPACE_PATH' };
  }
  if (pathCanonicalizer.isForbiddenSystemRoot(normTarget)) {
    return { ok: false, statusCode: 403, error: 'FORBIDDEN_SYSTEM_ROOT' };
  }

  const canonTarget = pathCanonicalizer.canonicalizePath(normTarget) || normTarget;
  if (pathCanonicalizer.isForbiddenSystemRoot(canonTarget)) {
    return { ok: false, statusCode: 403, error: 'FORBIDDEN_SYSTEM_ROOT' };
  }

  // Check worktree metadata & allowed roots if explicit worktreePath or allowedRoots provided
  const rawAllowed = typeof getAllowedRoots === 'function' ? getAllowedRoots() : null;
  const hasAllowedRoots = Array.isArray(rawAllowed) && rawAllowed.length > 0;
  if (worktreeDiscovery && (rawWorktreePath || rawWorkspaceUri)) {
    await worktreeDiscovery.warmRoots([canonTarget], { refresh: false, softTimeoutMs: 150 });
  }

  const knownWts = worktreeDiscovery ? worktreeDiscovery.getAllKnownWorktrees() : [];
  const matchedWt = pathCanonicalizer.matchWorktreeByLongestPrefix(canonTarget, knownWts);

  if (matchedWt) {
    if (matchedWt.bare || matchedWt.status === 'bare') {
      return { ok: false, statusCode: 400, error: 'WORKTREE_IS_BARE' };
    }
    if (matchedWt.prunable || matchedWt.status === 'missing' || !fs.existsSync(canonTarget)) {
      return { ok: false, statusCode: 404, error: 'WORKTREE_PATH_MISSING' };
    }
  } else if (rawWorktreePath) {
    if (!fs.existsSync(canonTarget)) {
      return { ok: false, statusCode: 404, error: 'WORKTREE_PATH_MISSING' };
    }
    try {
      if (!fs.statSync(canonTarget).isDirectory()) {
        return { ok: false, statusCode: 400, error: 'ROOT_NOT_DIRECTORY' };
      }
    } catch {
      return { ok: false, statusCode: 404, error: 'WORKTREE_PATH_MISSING' };
    }
  }

  if (explicitTargetProvided && hasAllowedRoots) {
    const allowedCanonRoots = rawAllowed
      .map((r) => pathCanonicalizer.canonicalizePath(r) || pathCanonicalizer.normalizeLocalPath(r))
      .filter(Boolean);
    const expandedAllowed = worktreeDiscovery
      ? worktreeDiscovery.getAuthorizedWorktreeRoots(allowedCanonRoots)
      : allowedCanonRoots;
    const isAuthorized = expandedAllowed.some((allowed) => pathCanonicalizer.isSameOrInside(canonTarget, allowed));
    const matchesProjectRoot = resolvedProject?.rootPath && pathCanonicalizer.isSameOrInside(
      canonTarget,
      pathCanonicalizer.canonicalizePath(resolvedProject.rootPath) || resolvedProject.rootPath
    );
    if (!isAuthorized && !matchesProjectRoot) {
      return { ok: false, statusCode: 403, error: 'PATH_OUTSIDE_WORKSPACE' };
    }
  }

  const effectivePath = (rawWorktreePath || matchedWt) ? canonTarget : normTarget;
  const workspaceUri = rawWorkspaceUri && !rawWorktreePath && !matchedWt
    ? rawWorkspaceUri
    : (pathCanonicalizer.pathToFileUri(effectivePath) || '');
  const worktreeId = pathCanonicalizer.makeWorktreeId(effectivePath);
  const targetScope = requestedScope === 'worktree'
    ? 'worktree'
    : (rawWorktreePath
        ? 'worktree'
        : (requestedScope === 'repo' ? 'repo' : (matchedWt && !matchedWt.isMain ? 'worktree' : 'repo')));

  return {
    ok: true,
    targetScope,
    groupId: null,
    groupName: null,
    projectId: resolvedProject?.id || cleanProjectId || null,
    projectName: resolvedProject?.name || null,
    resolvedProject,
    workspacePath: effectivePath,
    workspaceUri,
    workspacePaths: effectivePath ? [effectivePath] : [],
    workspaceUris: workspaceUri ? [workspaceUri] : [],
    worktreeId
  };
}

/**
 * Creates a process-level shared workspace-org runtime injected into T0/worker plugins.
 */
function createWorkspaceOrgRuntime(options = {}) {
  const worktreeDiscovery = worktreeDiscoveryMod.createWorktreeDiscoveryService(options.worktreeOptions);
  return {
    ...pathCanonicalizer,
    ...pathFilterMod,
    ...worktreeDiscoveryMod,
    ...sessionOrgCoreMod,
    ...worktreeSessionRegistryMod,
    worktreeDiscovery,
    resolveAndValidateSessionTarget
  };
}

module.exports = {
  ...pathCanonicalizer,
  ...pathFilterMod,
  ...worktreeDiscoveryMod,
  ...sessionOrgCoreMod,
  ...worktreeSessionRegistryMod,
  resolveAndValidateSessionTarget,
  createWorkspaceOrgRuntime
};
