'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const zhCNLocale = require('../locales/zh-CN.json');
const enUSLocale = require('../locales/en.json');

const PLUGIN_ID = 'agy-daddy.sidebar';
const GIT_MUTATE_TIMEOUT_MS = 10_000;
const DEFAULT_METADATA = Object.freeze({
  ideName: 'antigravity',
  apiKey: '',
  locale: 'zh-CN',
  ideVersion: '2.33.0',
  extensionName: 'antigravity'
});
const RUNNING_STATUS_RE = /RUNNING|GENERATING/i;
const ATTENTION_STATUS_RE = /PENDING|WAITING|ERROR/i;
const MODEL_CATALOG_CACHE_TTL_MS = 60_000;
const INTERNAL_MODEL_ID_RE = /^(?:tab_|gemini-flash-worker|.*-sonar$|.*-tiered(?:-|$))/i;
const PLACEHOLDER_ENUM_RE = /^MODEL_PLACEHOLDER_M\d+$/i;

function isInternalAvailModel(enumId, modelId, item) {
  if (INTERNAL_MODEL_ID_RE.test(String(modelId || '')) || INTERNAL_MODEL_ID_RE.test(String(enumId || ''))) {
    return true;
  }
  const displayName = typeof item?.displayName === 'string' ? item.displayName.trim() : '';
  const label = typeof item?.label === 'string' ? item.label.trim() : '';
  const hasHumanName = Boolean(
    (displayName && !PLACEHOLDER_ENUM_RE.test(displayName))
    || (label && !PLACEHOLDER_ENUM_RE.test(label))
  );
  return !hasHumanName;
}

function normalizeModelMatchKey(raw) {
  return String(raw || '')
    .toLowerCase()
    .trim()
    .replace(/[()·•/_\-\s]+/g, ' ')
    .trim();
}

function extractModelCatalog(userStatusRes, availRes, modelConfigRes) {
  const userStatusRoot = isPlainObject(userStatusRes?.userStatus)
    ? userStatusRes.userStatus
    : (isPlainObject(userStatusRes) ? userStatusRes : {});
  const userCfgData = isPlainObject(userStatusRoot.cascadeModelConfigData)
    ? userStatusRoot.cascadeModelConfigData
    : null;
  const fallbackCfgData = isPlainObject(modelConfigRes) ? modelConfigRes : null;
  const clientConfigs = Array.isArray(userCfgData?.clientModelConfigs) && userCfgData.clientModelConfigs.length > 0
    ? userCfgData.clientModelConfigs
    : (Array.isArray(fallbackCfgData?.clientModelConfigs) ? fallbackCfgData.clientModelConfigs : []);

  const availRoot = isPlainObject(availRes?.response)
    ? availRes.response
    : (isPlainObject(availRes) ? availRes : {});
  const rawAvailModels = availRoot.models;
  const defaultAgentModelId = String(availRoot.defaultAgentModelId || '').trim();
  const defaultOverrideModel = String(
    userCfgData?.defaultOverrideModelConfig?.modelOrAlias?.model
    || fallbackCfgData?.defaultOverrideModelConfig?.modelOrAlias?.model
    || ''
  ).trim();

  const availByEnum = new Map();
  const availByModelId = new Map();
  const nonInternalAvailByModel = new Map();
  const availEntries = Array.isArray(rawAvailModels)
    ? rawAvailModels.map((m) => [m?.modelId || m?.model || m?.id || '', m])
    : (isPlainObject(rawAvailModels) ? Object.entries(rawAvailModels) : []);

  for (const [key, item] of availEntries) {
    if (!isPlainObject(item)) continue;
    const enumId = String(item.model || item.id || item.modelOrAlias?.model || key || '').trim();
    if (!enumId) continue;
    const stableModelId = String(item.modelId || (!Array.isArray(rawAvailModels) ? key : '') || '').trim();
    const rawDisplayName = typeof item.displayName === 'string' ? item.displayName.trim() : '';
    const rawLabel = typeof item.label === 'string' ? item.label.trim() : '';
    const rawShort = typeof item.shortName === 'string' ? item.shortName.trim() : '';
    const meta = {
      model: enumId,
      modelId: stableModelId,
      label: rawLabel || rawDisplayName || rawShort,
      displayName: rawDisplayName || rawLabel || rawShort,
      shortName: rawShort || rawLabel || rawDisplayName,
      disabled: Boolean(item.disabled || item.enabled === false),
      recommended: Boolean(item.recommended),
      fromClientConfig: false
    };
    if (!availByEnum.has(enumId)) availByEnum.set(enumId, meta);
    if (stableModelId && !availByModelId.has(stableModelId)) availByModelId.set(stableModelId, meta);
    if (!isInternalAvailModel(enumId, stableModelId, item) && !nonInternalAvailByModel.has(enumId)) {
      nonInternalAvailByModel.set(enumId, meta);
    }
  }

  const entries = [];
  const seenModels = new Set();
  for (const cfg of clientConfigs) {
    if (!isPlainObject(cfg)) continue;
    const model = String(cfg?.modelOrAlias?.model || cfg?.model || cfg?.modelId || '').trim();
    if (!model || seenModels.has(model)) continue;
    seenModels.add(model);
    const stableModelId = String(cfg?.modelId || '').trim();
    const availMeta = (stableModelId && availByModelId.get(stableModelId)) || availByEnum.get(model) || null;
    const cfgLabel = typeof cfg.label === 'string' ? cfg.label.trim() : '';
    const cfgDisplay = typeof cfg.displayName === 'string' ? cfg.displayName.trim() : '';
    const cfgShort = typeof cfg.shortName === 'string' ? cfg.shortName.trim() : '';
    const label = cfgLabel || availMeta?.label || availMeta?.displayName || '';
    const displayName = (availMeta?.displayName && !PLACEHOLDER_ENUM_RE.test(availMeta.displayName))
      ? availMeta.displayName
      : (cfgDisplay || label);
    entries.push({
      model,
      modelId: stableModelId || availMeta?.modelId || '',
      label,
      displayName,
      shortName: cfgShort || availMeta?.shortName || label || displayName,
      disabled: Boolean(cfg.disabled || cfg.enabled === false || availMeta?.disabled),
      recommended: Boolean(cfg.recommended || availMeta?.recommended),
      fromClientConfig: true
    });
  }

  for (const meta of nonInternalAvailByModel.values()) {
    if (seenModels.has(meta.model)) continue;
    seenModels.add(meta.model);
    entries.push(meta);
  }

  return {
    entries,
    defaultAgentModelId,
    defaultOverrideModel
  };
}

function matchModelInCatalog(catalog, query) {
  const q = String(query || '').trim();
  if (!q) return '';
  const entries = Array.isArray(catalog?.entries) ? catalog.entries : [];
  if (entries.length === 0) return '';

  const qLower = q.toLowerCase();
  const qNorm = normalizeModelMatchKey(q);
  const enabledEntries = entries.filter((e) => !e.disabled);

  const findStrict = (list) => {
    const byModel = list.find((e) => e.model === q);
    if (byModel) return byModel.model;

    const byModelId = list.find((e) => e.modelId && e.modelId.toLowerCase() === qLower);
    if (byModelId) return byModelId.model;

    const byName = list.find((e) => [e.label, e.displayName, e.shortName]
      .some((n) => n && n.trim().toLowerCase() === qLower));
    if (byName) return byName.model;

    return '';
  };

  const strictEnabled = findStrict(enabledEntries);
  if (strictEnabled) return strictEnabled;

  if (qNorm) {
    const byNormEnabled = enabledEntries.find((e) => [e.label, e.displayName, e.shortName, e.modelId]
      .some((n) => n && normalizeModelMatchKey(n) === qNorm));
    if (byNormEnabled) return byNormEnabled.model;
  }

  return findStrict(entries);
}

function resolveModelFromCatalog(catalog, { explicitModelId = '', modelLabel = '' } = {}) {
  const explicit = String(explicitModelId || '').trim();
  if (explicit) {
    return matchModelInCatalog(catalog, explicit) || explicit;
  }

  const label = String(modelLabel || '').trim();
  if (label) {
    const byLabel = matchModelInCatalog(catalog, label);
    if (byLabel) return byLabel;
  }

  for (const cand of [catalog?.defaultAgentModelId, catalog?.defaultOverrideModel]) {
    const cleanCand = String(cand || '').trim();
    if (!cleanCand) continue;
    return matchModelInCatalog(catalog, cleanCand) || cleanCand;
  }

  const entries = Array.isArray(catalog?.entries) ? catalog.entries : [];
  const enabled = entries.filter((e) => !e.disabled && e.model);
  const picked = enabled.find((e) => e.fromClientConfig && e.recommended)
    || enabled.find((e) => e.fromClientConfig)
    || enabled[0]
    || entries.find((e) => e.model);
  return picked?.model || '';
}

let activeRuntime = null;

function isTestMode() {
  return (
    process.env.AGY_DADDY_TEST_MODE === '1'
    || process.env.NODE_ENV === 'test'
    || Boolean(process.env.NODE_TEST_CONTEXT)
  );
}

function isPlainObject(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function normalizeLocaleTag(raw) {
  const s = String(raw || '').trim().toLowerCase();
  return s.startsWith('en') ? 'en' : 'zh-CN';
}

function resolveNodeLocale(payload, host) {
  const extract = (val) => {
    if (!val) return '';
    if (typeof val === 'string') return val.trim();
    const inner = isPlainObject(val.value) ? val.value : val;
    if (!isPlainObject(inner)) return '';
    return String(inner.bcp47 || inner.locale || inner.lang || '').trim();
  };
  const candidate = extract(payload?.locale)
    || extract(host?.state?.get?.('state:host.locale@1'))
    || extract(host?.state?.get?.('state:zh-cn.lang@1'))
    || 'zh-CN';
  return normalizeLocaleTag(candidate);
}

function tNode(locale, key, vars = {}) {
  const dict = normalizeLocaleTag(locale) === 'en' ? enUSLocale : zhCNLocale;
  let tpl = dict[key] ?? enUSLocale[key] ?? zhCNLocale[key] ?? key;
  for (const [k, v] of Object.entries(vars)) {
    tpl = String(tpl).replace(new RegExp(`\\{${k}\\}`, 'g'), String(v ?? ''));
  }
  return tpl;
}

/**
 * Resolves the shared workspace-org core from host injection, AGY_DADDY_HOST_DIR, or monorepo root.
 */
function resolveWorkspaceOrg(host) {
  if (host && host.workspaceOrg) {
    return host.workspaceOrg;
  }
  if (process.env.AGY_DADDY_HOST_DIR) {
    try {
      return require(path.join(process.env.AGY_DADDY_HOST_DIR, 'src', 'core', 'workspace-org'));
    } catch {
      // Fallback to monorepo path
    }
  }
  return require(path.resolve(__dirname, '..', '..', 'agy-daddy-host', 'src', 'core', 'workspace-org'));
}

function validateSafeGitArg(raw, errorCode = 'INVALID_GIT_ARG') {
  if (typeof raw !== 'string') {
    return { ok: false, statusCode: 400, error: errorCode };
  }
  const value = raw.trim();
  if (!value || value.startsWith('-') || value.includes('\0') || /[\r\n]/.test(value)) {
    return { ok: false, statusCode: 400, error: errorCode };
  }
  return { ok: true, value };
}

const WINDOWS_DRIVE_RE = /^[A-Za-z]:[\\/]/;
const INVALID_PATH_CHARS_RE = /[*?"<>|]/;

function sanitizeBranchSlug(branch) {
  return String(branch || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function isAbsoluteOrTildePath(raw) {
  const s = String(raw || '').trim();
  return s === '~' || s.startsWith('~/') || s.startsWith('~\\') || path.isAbsolute(s) || WINDOWS_DRIVE_RE.test(s);
}

function validateWorktreeBasePath(rawPath, workspaceOrg) {
  if (rawPath === undefined || rawPath === null) {
    return { ok: true, isDefault: true, isRelative: false, normalized: '' };
  }
  if (typeof rawPath !== 'string') {
    return { ok: false, statusCode: 400, error: 'INVALID_WORKTREE_BASE_PATH' };
  }
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return { ok: true, isDefault: true, isRelative: false, normalized: '' };
  }
  if (trimmed.includes('\0') || /[\x00-\x1f\x7f]/.test(trimmed) || trimmed.startsWith('-')) {
    return { ok: false, statusCode: 400, error: 'INVALID_WORKTREE_BASE_PATH' };
  }
  if (INVALID_PATH_CHARS_RE.test(trimmed.replace(/^[A-Za-z]:/, ''))) {
    return { ok: false, statusCode: 400, error: 'INVALID_WORKTREE_BASE_PATH' };
  }

  if (isAbsoluteOrTildePath(trimmed)) {
    const expanded = trimmed === '~'
      ? os.homedir()
      : ((trimmed.startsWith('~/') || trimmed.startsWith('~\\')) ? path.join(os.homedir(), trimmed.slice(2)) : trimmed);
    const resolved = path.resolve(expanded);
    if (workspaceOrg?.isForbiddenSystemRoot?.(resolved)) {
      return { ok: false, statusCode: 403, error: 'FORBIDDEN_SYSTEM_ROOT' };
    }
    try {
      if (fs.existsSync(resolved) && !fs.statSync(resolved).isDirectory()) {
        return { ok: false, statusCode: 400, error: 'WORKTREE_BASE_NOT_DIRECTORY' };
      }
    } catch {}
    return { ok: true, isDefault: false, isRelative: false, normalized: resolved };
  }

  const normalizedRel = trimmed.replace(/\\/g, '/').replace(/\/{2,}/g, '/').replace(/\/+$/, '');
  if (!normalizedRel) {
    return { ok: false, statusCode: 400, error: 'INVALID_WORKTREE_BASE_PATH' };
  }
  if (normalizedRel === '.git' || normalizedRel.startsWith('.git/') || normalizedRel.includes('/.git/') || normalizedRel.endsWith('/.git')) {
    return { ok: false, statusCode: 400, error: 'INVALID_WORKTREE_BASE_PATH' };
  }
  return { ok: true, isDefault: false, isRelative: true, normalized: normalizedRel };
}

function resolveWorktreeTarget({
  repoRoot,
  branch = '',
  customPath = '',
  configuredBasePath = '',
  useDefaultPath = false,
  workspaceOrg
} = {}) {
  const cleanRepo = workspaceOrg.canonicalizePath(repoRoot) || workspaceOrg.normalizeLocalPath(repoRoot);
  if (!cleanRepo) {
    return { ok: false, statusCode: 400, error: 'INVALID_WORKSPACE_PATH' };
  }
  const repoBase = path.basename(cleanRepo) || 'repo';
  const branchSlug = sanitizeBranchSlug(branch) || 'wt';

  let candidate = '';
  let resolvedConfiguredBase = '';
  const rawCustom = typeof customPath === 'string' ? customPath.trim() : '';
  if (rawCustom) {
    const pathArg = validateSafeGitArg(rawCustom, 'INVALID_WORKTREE_PATH');
    if (!pathArg.ok) return pathArg;
    if (INVALID_PATH_CHARS_RE.test(pathArg.value.replace(/^[A-Za-z]:/, '')) || /[\x00-\x1f\x7f]/.test(pathArg.value)) {
      return { ok: false, statusCode: 400, error: 'INVALID_WORKTREE_PATH' };
    }
    const expanded = pathArg.value === '~'
      ? os.homedir()
      : ((pathArg.value.startsWith('~/') || pathArg.value.startsWith('~\\')) ? path.join(os.homedir(), pathArg.value.slice(2)) : pathArg.value);
    candidate = path.resolve(cleanRepo, expanded);
  } else {
    const effectiveBase = useDefaultPath ? '' : String(configuredBasePath || '').trim();
    if (effectiveBase) {
      const baseCheck = validateWorktreeBasePath(effectiveBase, workspaceOrg);
      if (!baseCheck.ok) return baseCheck;
      resolvedConfiguredBase = baseCheck.isRelative
        ? path.resolve(cleanRepo, baseCheck.normalized)
        : baseCheck.normalized;
      resolvedConfiguredBase = workspaceOrg.canonicalizePath(resolvedConfiguredBase) || resolvedConfiguredBase;
      if (workspaceOrg.isForbiddenSystemRoot(resolvedConfiguredBase)) {
        return { ok: false, statusCode: 403, error: 'FORBIDDEN_SYSTEM_ROOT' };
      }
      candidate = path.join(resolvedConfiguredBase, `${repoBase}-${branchSlug}`);
    } else {
      candidate = path.join(path.dirname(cleanRepo), `${repoBase}-${branchSlug}`);
    }
  }

  if (!rawCustom && configuredBasePath && !useDefaultPath && !resolvedConfiguredBase) {
    const baseCheck = validateWorktreeBasePath(configuredBasePath, workspaceOrg);
    if (baseCheck.ok && !baseCheck.isDefault) {
      const baseRaw = baseCheck.isRelative ? path.resolve(cleanRepo, baseCheck.normalized) : baseCheck.normalized;
      resolvedConfiguredBase = workspaceOrg.canonicalizePath(baseRaw) || baseRaw;
    }
  } else if (rawCustom && configuredBasePath && !useDefaultPath) {
    const baseCheck = validateWorktreeBasePath(configuredBasePath, workspaceOrg);
    if (baseCheck.ok && !baseCheck.isDefault) {
      const baseRaw = baseCheck.isRelative ? path.resolve(cleanRepo, baseCheck.normalized) : baseCheck.normalized;
      resolvedConfiguredBase = workspaceOrg.canonicalizePath(baseRaw) || baseRaw;
    }
  }

  if (workspaceOrg.isForbiddenSystemRoot(candidate)) {
    return { ok: false, statusCode: 403, error: 'FORBIDDEN_SYSTEM_ROOT' };
  }
  const targetPath = workspaceOrg.canonicalizePath(candidate) || candidate;
  if (workspaceOrg.isForbiddenSystemRoot(targetPath)) {
    return { ok: false, statusCode: 403, error: 'FORBIDDEN_SYSTEM_ROOT' };
  }
  if (workspaceOrg.canonicalKey(targetPath) === workspaceOrg.canonicalKey(cleanRepo)) {
    return { ok: false, statusCode: 400, error: 'INVALID_WORKTREE_PATH' };
  }
  const gitDir = path.join(cleanRepo, '.git');
  if (workspaceOrg.isSameOrInside(targetPath, gitDir)) {
    return { ok: false, statusCode: 400, error: 'INVALID_WORKTREE_PATH' };
  }

  return {
    ok: true,
    targetPath,
    resolvedConfiguredBase: resolvedConfiguredBase || null
  };
}

function validateSafeRefToken(raw, errorCode = 'INVALID_GIT_BRANCH') {
  const base = validateSafeGitArg(raw, errorCode);
  if (!base.ok) return base;
  const v = base.value;
  if (
    v.startsWith('/')
    || v.endsWith('/')
    || v.endsWith('.')
    || v.includes('..')
    || v.includes('@{')
    || v.includes('//')
    || v.endsWith('.lock')
    || /[\s~^:?*\[\\]/.test(v)
  ) {
    return { ok: false, statusCode: 400, error: errorCode };
  }
  return { ok: true, value: v };
}

function runGitAsync(cwd, args, timeoutMs = GIT_MUTATE_TIMEOUT_MS) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timer = null;
    let child = null;

    const finish = (res) => {
      if (settled) return;
      settled = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      resolve(res);
    };

    try {
      child = spawn('git', ['-C', cwd, ...args], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: '0',
          GIT_OPTIONAL_LOCKS: '0'
        }
      });
    } catch (err) {
      finish({ ok: false, stdout: '', stderr: err?.message || String(err) });
      return;
    }

    timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {}
      finish({ ok: false, stdout, stderr: 'GIT_TIMEOUT' });
    }, timeoutMs);
    timer.unref?.();

    child.stdout?.on('data', (c) => { stdout += String(c); });
    child.stderr?.on('data', (c) => { stderr += String(c); });
    child.on('error', (err) => finish({ ok: false, stdout, stderr: err?.message || String(err) }));
    child.on('close', (code) => finish({ ok: code === 0, code, stdout, stderr }));
  });
}

function findAntigravityExecutable(env = process.env, platform = process.platform) {
  if (platform === 'darwin') {
    const candidates = [
      env.AGY_DADDY_ANTIGRAVITY_APP,
      '/Applications/Antigravity.app',
      path.join(os.homedir(), 'Applications', 'Antigravity.app')
    ].filter(Boolean);
    for (const cand of candidates) {
      try {
        if (fs.existsSync(cand)) return cand;
      } catch {}
    }
    return '/Applications/Antigravity.app';
  }
  if (platform === 'win32') {
    if (env.AGY_DADDY_ANTIGRAVITY_EXE) return env.AGY_DADDY_ANTIGRAVITY_EXE;
    const localAppData = env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const candidates = [
      path.join(localAppData, 'Programs', 'Antigravity', 'Antigravity.exe'),
      'C:\\Program Files\\Antigravity\\Antigravity.exe'
    ];
    for (const cand of candidates) {
      try {
        if (fs.existsSync(cand)) return cand;
      } catch {}
    }
    return candidates[0];
  }
  return env.AGY_DADDY_ANTIGRAVITY_BIN || 'antigravity';
}

function toTimestampMs(val) {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim()) {
    const ms = Date.parse(val.trim());
    if (Number.isFinite(ms)) return ms;
  }
  return 0;
}

function normalizeSessionSummary(cascadeId, raw) {
  const item = isPlainObject(raw) ? raw : {};
  const workspaces = Array.isArray(item.workspaces) ? item.workspaces : [];
  const firstWs = workspaces.find((w) => isPlainObject(w) && (w.workspaceFolderAbsoluteUri || w.workspaceUri)) || null;
  const workspaceUri = (typeof item.workspaceUri === 'string' && item.workspaceUri.trim())
    ? item.workspaceUri.trim()
    : (firstWs?.workspaceFolderAbsoluteUri || firstWs?.workspaceUri || '');
  const status = String(item.status || 'CASCADE_RUN_STATUS_IDLE');
  const notFullyIdle = Boolean(item.notFullyIdle);
  const isRunning = Boolean(item.isRunning || RUNNING_STATUS_RE.test(status) || notFullyIdle);
  const needsAttention = Boolean(item.needsAttention || ATTENTION_STATUS_RE.test(status));
  const rawCompleted = item.lastCompletedTime
    || item.last_completed_time
    || item.metadata?.lastCompletedTime
    || item.metadata?.last_completed_time
    || null;
  const lastCompletedTime = (typeof rawCompleted === 'string' && rawCompleted.trim())
    ? rawCompleted.trim()
    : null;
  const lastModifiedTime = item.lastModifiedTime
    || item.last_modified_time
    || item.createdTime
    || null;

  return {
    cascadeId: String(cascadeId || item.cascadeId || item.id || '').trim(),
    title: String(item.title || item.summary || '').trim(),
    summary: String(item.summary || item.title || '').trim(),
    status,
    notFullyIdle,
    isRunning,
    needsAttention,
    stepCount: Number.isFinite(Number(item.stepCount)) ? Number(item.stepCount) : 0,
    createdTime: item.createdTime || null,
    lastModifiedTime,
    lastCompletedTime,
    hasExplicitUnread: Boolean(item.unread || item.hasUnread),
    workspaceUri: workspaceUri || null,
    workspaces,
    repoName: item.repoName || firstWs?.repository?.computedName || null,
    branchName: item.branchName || firstWs?.branchName || null,
    parentConversationId: item.parentConversationId || null,
    nestingDepth: Number.isFinite(Number(item.nestingDepth)) ? Number(item.nestingDepth) : 0,
    agentName: item.agentName || null,
    isSubagent: Boolean(item.isSubagent)
  };
}

async function activate(host) {
  if (activeRuntime) {
    await deactivate();
  }

  const workspaceOrg = resolveWorkspaceOrg(host);
  const worktreeDiscovery = host?.workspaceOrg?.worktreeDiscovery
    || workspaceOrg.createWorktreeDiscoveryService();

  let latestSessions = [];
  let latestEnrichedSessions = [];
  let cachedHostWindowWorkspace = null;
  const disposers = [];
  const ACTIVITY_STORAGE_KEY = 'sidebar.sessionActivity@1';
  const sessionCompletionMap = new Map();
  const sessionReadMap = new Map();
  const bootstrappedAtMs = Date.now();

  try {
    const savedActivity = await Promise.resolve(host?.storage?.get?.(ACTIVITY_STORAGE_KEY));
    if (isPlainObject(savedActivity?.completion)) {
      for (const [cid, entry] of Object.entries(savedActivity.completion)) {
        if (isPlainObject(entry)) sessionCompletionMap.set(cid, { ...entry });
      }
    }
    if (isPlainObject(savedActivity?.read)) {
      for (const [cid, entry] of Object.entries(savedActivity.read)) {
        if (isPlainObject(entry)) sessionReadMap.set(cid, { ...entry });
      }
    }
  } catch {}

  function persistActivityState() {
    if (typeof host?.storage?.set !== 'function') return;
    try {
      void Promise.resolve(host.storage.set(ACTIVITY_STORAGE_KEY, {
        completion: Object.fromEntries(sessionCompletionMap),
        read: Object.fromEntries(sessionReadMap)
      })).catch(() => {});
    } catch {}
  }

  function emitOrgState(summary) {
    if (typeof host?.state?.set === 'function') {
      host.state.set('state:session.org@1', summary);
    }
    if (typeof host?.events?.emit === 'function') {
      host.events.emit('sidebar:org-updated@1', summary);
    }
  }

  const sessionOrgCore = workspaceOrg.createSessionOrgCore({
    pluginId: PLUGIN_ID,
    worktreeDiscovery,
    onOrgChanged: (_org, summary) => emitOrgState(summary),
    onExternalOrgChanged: (_org, summary) => {
      if (typeof host?.events?.emit === 'function') {
        host.events.emit('sidebar:org-updated@1', summary);
      }
    }
  });

  if (typeof host?.state?.subscribe === 'function') {
    const stopStateSub = host.state.subscribe('state:session.org@1', (val, meta) => {
      if (meta?.publisher === PLUGIN_ID) return;
      sessionOrgCore.syncFromExternalSignal(val);
    });
    if (typeof stopStateSub === 'function') disposers.push(stopStateSub);
  }

  if (typeof worktreeDiscovery?.onWorktreeUpdated === 'function') {
    const stopWtSub = worktreeDiscovery.onWorktreeUpdated((payload) => {
      if (typeof host?.events?.emit === 'function') {
        host.events.emit('sidebar:worktree-updated@1', payload);
      }
    });
    if (typeof stopWtSub === 'function') disposers.push(stopWtSub);
  }

  let modelCatalogCache = { fetchedAt: 0, catalog: null };

  async function resolveRequestedModel({
    explicitModelId = '',
    modelLabel = '',
    sessionLocale = DEFAULT_METADATA.locale
  } = {}) {
    const explicit = String(explicitModelId || '').trim();
    const label = String(modelLabel || '').trim();
    if (!host?.rpc || typeof host.rpc.call !== 'function') {
      return explicit;
    }

    let catalog = (
      modelCatalogCache.catalog
      && (Date.now() - modelCatalogCache.fetchedAt) < MODEL_CATALOG_CACHE_TTL_MS
    ) ? modelCatalogCache.catalog : null;

    if (!catalog) {
      const [userStatusOutcome, availOutcome] = await Promise.allSettled([
        host.rpc.call('GetUserStatus', { metadata: { ...DEFAULT_METADATA, locale: sessionLocale } }),
        host.rpc.call('GetAvailableModels', { forceRefresh: false })
      ]);
      const userStatusVal = userStatusOutcome.status === 'fulfilled' ? userStatusOutcome.value : null;
      const availVal = availOutcome.status === 'fulfilled' ? availOutcome.value : null;
      catalog = extractModelCatalog(userStatusVal, availVal, null);
      if (catalog.entries.length === 0 && !catalog.defaultAgentModelId && !catalog.defaultOverrideModel) {
        let cfgRes = null;
        try {
          cfgRes = await host.rpc.call('GetCascadeModelConfigData', {});
        } catch {}
        if (cfgRes) {
          catalog = extractModelCatalog(userStatusVal, availVal, cfgRes);
        }
      }
      if (catalog.entries.length > 0 || catalog.defaultAgentModelId || catalog.defaultOverrideModel) {
        modelCatalogCache = { fetchedAt: Date.now(), catalog };
      }
    }

    return resolveModelFromCatalog(catalog, {
      explicitModelId: explicit,
      modelLabel: label
    });
  }

  async function fetchRpcSessions() {
    if (!host?.rpc || typeof host.rpc.call !== 'function') {
      return { rpcAvailable: false, sessions: [] };
    }
    try {
      const resp = await host.rpc.call('GetAllCascadeTrajectories', {});
      const summaries = isPlainObject(resp?.trajectorySummaries) ? resp.trajectorySummaries : {};
      let activityDirty = false;
      const sessions = Object.entries(summaries)
        .map(([cid, item]) => normalizeSessionSummary(cid, item))
        .filter((s) => Boolean(s.cascadeId))
        .map((s) => {
          const prev = sessionCompletionMap.get(s.cascadeId) || null;
          let justFinished = false;
          let nextEntry = prev;

          if (prev?.wasRunning && !s.isRunning) {
            const completedAt = s.lastCompletedTime || s.lastModifiedTime || new Date().toISOString();
            nextEntry = {
              lastCompletedAt: completedAt,
              lastCompletedStepCount: s.stepCount,
              wasRunning: false
            };
            sessionCompletionMap.set(s.cascadeId, nextEntry);
            activityDirty = true;
            justFinished = true;
          } else if (s.isRunning) {
            if (!prev || !prev.wasRunning) {
              nextEntry = {
                lastCompletedAt: prev?.lastCompletedAt || s.lastCompletedTime || null,
                lastCompletedStepCount: prev?.lastCompletedStepCount ?? s.stepCount,
                wasRunning: true
              };
              sessionCompletionMap.set(s.cascadeId, nextEntry);
              activityDirty = true;
            }
          } else if (s.lastCompletedTime && toTimestampMs(s.lastCompletedTime) > toTimestampMs(prev?.lastCompletedAt)) {
            nextEntry = {
              lastCompletedAt: s.lastCompletedTime,
              lastCompletedStepCount: Math.max(prev?.lastCompletedStepCount || 0, s.stepCount),
              wasRunning: false
            };
            sessionCompletionMap.set(s.cascadeId, nextEntry);
            activityDirty = true;
          }

          const lastCompletedTime = nextEntry?.lastCompletedAt || s.lastCompletedTime || null;
          const effectiveCompletedMs = Math.max(toTimestampMs(lastCompletedTime), toTimestampMs(s.lastModifiedTime));
          const readEntry = sessionReadMap.get(s.cascadeId);
          let unread = false;
          if (!s.isRunning) {
            if (readEntry) {
              const readMs = toTimestampMs(readEntry.lastReadAt);
              unread = (effectiveCompletedMs > readMs + 500) || (s.stepCount > (readEntry.lastReadStepCount || 0));
            } else {
              unread = Boolean(
                s.hasExplicitUnread
                || justFinished
                || (s.stepCount > 0 && effectiveCompletedMs > bootstrappedAtMs + 500)
              );
            }
          }

          return {
            ...s,
            lastCompletedTime,
            unread
          };
        });
      if (activityDirty) persistActivityState();
      latestSessions = sessions;
      return { rpcAvailable: true, sessions };
    } catch {
      return { rpcAvailable: false, sessions: [] };
    }
  }

  function collectAllowedRoots(persistedOrg, rpcSessions = []) {
    const seeds = [];
    const seen = new Set();
    const pushSeed = (raw) => {
      const norm = workspaceOrg.normalizeLocalPath(raw);
      if (!norm || workspaceOrg.isForbiddenSystemRoot(norm)) return;
      const key = workspaceOrg.canonicalKey(norm);
      if (!key || seen.has(key)) return;
      seen.add(key);
      seeds.push(norm);
    };

    if (persistedOrg?.defaultSessionPath) pushSeed(persistedOrg.defaultSessionPath);
    for (const proj of (persistedOrg?.projects || [])) {
      pushSeed(proj.rootPath || proj.uri);
    }
    for (const s of (Array.isArray(rpcSessions) ? rpcSessions : [])) {
      if (s?.workspaceUri) pushSeed(s.workspaceUri);
      if (Array.isArray(s?.workspaces)) {
        for (const ws of s.workspaces) {
          pushSeed(ws?.workspaceFolderAbsoluteUri || ws?.workspaceUri);
        }
      }
    }
    return worktreeDiscovery.getAuthorizedWorktreeRoots(seeds);
  }

  async function getPcWebUrl() {
    if (!host?.services?.has?.('web-harness')) return null;
    try {
      const status = await host.services.call('web-harness', 'getStatus', []);
      if (status?.running) {
        return status.primaryUrl || status.url || null;
      }
    } catch {
      // Optional service unavailable
    }
    return null;
  }

  async function buildBootstrapPayload(body = {}) {
    const includeArchived = Boolean(body.includeArchived);
    const refreshWorktrees = Boolean(body.refreshWorktrees);
    const rpcRes = await fetchRpcSessions();
    const persisted = sessionOrgCore.loadPersistedOrg();
    const seedRoots = [];
    for (const p of (persisted.projects || [])) {
      if (p.rootPath) seedRoots.push(p.rootPath);
    }
    for (const s of rpcRes.sessions) {
      if (s.workspaceUri) seedRoots.push(s.workspaceUri);
    }

    await worktreeDiscovery.warmRoots(seedRoots, {
      refresh: refreshWorktrees,
      softTimeoutMs: refreshWorktrees ? 1200 : 150
    }).catch(() => {});

    const allowedRoots = collectAllowedRoots(persisted, rpcRes.sessions);
    let enriched = sessionOrgCore.enrichSessionsAndOrg({
      rpcSessions: rpcRes.sessions,
      allowedRoots,
      includeArchived,
      limit: 500
    });

    // Sync worktree topology for multi-worktree projects (preserves sessionOrder across upgrade/downgrade)
    let topologyChanged = false;
    for (const proj of (enriched.projects || [])) {
      const mainWt = Array.isArray(proj.worktrees) ? (proj.worktrees.find((w) => w.isMain) || proj.worktrees[0]) : null;
      const missingWts = Array.isArray(proj.worktrees)
        ? proj.worktrees
            .filter((w) => w.status === 'missing' || w.prunable)
            .map((w) => ({
              worktreeId: w.worktreeId,
              repoRootPath: proj.repoRootPath || proj.rootPath || '',
              path: w.path,
              branch: w.branch || ''
            }))
        : [];
      if (mainWt || missingWts.length > 0) {
        const syncRes = sessionOrgCore.syncWorktreeTopology({
          repoProjectId: proj.id,
          mainWorktreeId: mainWt?.worktreeId || '',
          isMultiWorktree: Boolean(proj.isMultiWorktree),
          missingWorktrees: missingWts
        });
        if (syncRes?.changed) topologyChanged = true;
      }
    }
    if (topologyChanged) {
      enriched = sessionOrgCore.enrichSessionsAndOrg({
        rpcSessions: rpcRes.sessions,
        allowedRoots,
        includeArchived,
        limit: 500
      });
    }

    const pcWebUrl = await getPcWebUrl();
    if (typeof body.hostWindowWorkspace === 'string' && body.hostWindowWorkspace.trim()) {
      cachedHostWindowWorkspace = workspaceOrg.canonicalizePath(body.hostWindowWorkspace)
        || workspaceOrg.normalizeLocalPath(body.hostWindowWorkspace);
    }
    const hostWindowWorkspace = cachedHostWindowWorkspace;

    if (typeof host?.state?.set === 'function') {
      host.state.set('state:sidebar.visible-sessions@1', {
        count: enriched.sessions.length,
        revision: enriched.revision,
        updatedAt: new Date().toISOString()
      });
    }
    latestEnrichedSessions = Array.isArray(enriched.sessions) ? enriched.sessions : [];

    return {
      ok: true,
      rpcAvailable: rpcRes.rpcAvailable,
      version: 2,
      revision: enriched.revision,
      sessions: enriched.sessions,
      org: enriched,
      groups: enriched.groups,
      projects: enriched.projects,
      collapsedNodes: enriched.collapsedNodes,
      pins: enriched.pins,
      groupOrder: enriched.groupOrder,
      projectOrder: enriched.projectOrder,
      sessionOrder: enriched.sessionOrder,
      worktreeTombstones: enriched.worktreeTombstones,
      archivedCount: enriched.archivedCount,
      archivedProjects: enriched.archivedProjects || {},
      archivedProjectCount: enriched.archivedProjectCount || 0,
      ...(includeArchived ? { archivedSessions: enriched.archivedSessions || {} } : {}),
      defaultSessionPath: enriched.defaultSessionPath,
      pcWebUrl,
      hostWindowWorkspace
    };
  }

  function buildSessionContainersMap(orderedIds = [], targetContainerId = '') {
    const out = {};
    const knownWts = worktreeDiscovery.getAllKnownWorktrees();
    const persisted = sessionOrgCore.loadPersistedOrg();
    const bindings = persisted.sessionWorktreeBindings || {};
    const projOverrides = persisted.sessionProjectOverrides || {};
    const byId = new Map(latestSessions.map((s) => [s.cascadeId, s]));
    const enrichedById = new Map(latestEnrichedSessions.map((s) => [s.cascadeId, s]));
    const targetCid = String(targetContainerId || '').trim();

    if (!targetCid || targetCid.startsWith('wt_')) {
      for (const sid of orderedIds) {
        const b = bindings[sid];
        if (b?.worktreeId) {
          out[sid] = b.worktreeId;
          continue;
        }
        const s = byId.get(sid);
        const rawWs = s?.workspaceUri || s?.workspaces?.[0]?.workspaceFolderAbsoluteUri || '';
        if (rawWs && knownWts.length > 0) {
          const hit = workspaceOrg.matchWorktreeByLongestPrefix(rawWs, knownWts);
          if (hit?.worktreeId) {
            out[sid] = hit.worktreeId;
          }
        }
      }
      return out;
    }

    const resolveSessionOwner = (sid) => {
      const es = enrichedById.get(sid);
      const rs = byId.get(sid);
      const rawWs = es?.workspaceUri || rs?.workspaceUri || rs?.workspaces?.[0]?.workspaceFolderAbsoluteUri || '';
      const rawProjectId = es?.projectId || projOverrides[sid] || null;
      let canonicalProjId = null;
      if (rawProjectId) {
        const foundProj = (persisted.projects || []).find(
          (p) => p.id === rawProjectId || (Array.isArray(p.aliases) && p.aliases.includes(rawProjectId))
        );
        canonicalProjId = foundProj ? foundProj.id : rawProjectId;
      } else if (rawWs) {
        const key = workspaceOrg.canonicalKey(rawWs);
        const foundProj = (persisted.projects || []).find(
          (p) => p.rootPath && workspaceOrg.canonicalKey(p.rootPath) === key
        );
        if (foundProj) canonicalProjId = foundProj.id;
      }
      let wtId = bindings[sid]?.worktreeId || es?.worktreeId || '';
      if (!wtId && rawWs && knownWts.length > 0) {
        const hit = workspaceOrg.matchWorktreeByLongestPrefix(rawWs, knownWts);
        if (hit?.worktreeId) wtId = hit.worktreeId;
      }
      return {
        projectId: canonicalProjId || '__standalone__',
        worktreeId: wtId || ''
      };
    };

    if (targetCid === '__standalone__') {
      for (const sid of orderedIds) {
        const owner = resolveSessionOwner(sid);
        out[sid] = owner.projectId || '__standalone__';
      }
      return out;
    }

    const targetProj = (persisted.projects || []).find(
      (p) => p.id === targetCid || (Array.isArray(p.aliases) && p.aliases.includes(targetCid))
    );
    const resolvedTargetProjId = targetProj ? targetProj.id : targetCid;
    const owners = orderedIds.map((sid) => ({ sid, ...resolveSessionOwner(sid) }));
    const distinctTargetWts = new Set(
      owners
        .filter((o) => o.projectId === resolvedTargetProjId && o.worktreeId)
        .map((o) => o.worktreeId)
    );
    const hasMixedWorktrees = distinctTargetWts.size > 1;

    for (const { sid, projectId, worktreeId } of owners) {
      if (projectId !== resolvedTargetProjId) {
        out[sid] = projectId;
      } else if (hasMixedWorktrees && worktreeId) {
        out[sid] = worktreeId;
      } else {
        out[sid] = resolvedTargetProjId;
      }
    }
    return out;
  }

  async function handleSessionCreate(body = {}) {
    const persisted = sessionOrgCore.loadPersistedOrg();
    const defaultSessionPath = persisted.defaultSessionPath || '';
    const target = await workspaceOrg.resolveAndValidateSessionTarget(body, {
      getAllowedRoots: () => collectAllowedRoots(sessionOrgCore.loadPersistedOrg(), latestSessions),
      worktreeDiscovery,
      resolveProjectById: (pid, opts) => {
        const orgNow = sessionOrgCore.loadPersistedOrg();
        const found = orgNow.projects.find((p) => p.id === pid || (Array.isArray(p.aliases) && p.aliases.includes(pid)));
        if (found) return found;
        if (opts?.workspaceUri) {
          const norm = workspaceOrg.normalizeLocalPath(opts.workspaceUri);
          if (norm) return { id: pid, rootPath: norm, name: path.basename(norm) };
        }
        return null;
      },
      defaultSessionPath
    });

    if (!target.ok) {
      return { ok: false, statusCode: target.statusCode || 400, error: target.error };
    }

    const cleanTitle = typeof body.title === 'string' ? body.title.trim() : '';
    const initialMessage = typeof body.initialMessage === 'string' ? body.initialMessage.trim() : '';
    if (body.requireInitialMessage === true && !initialMessage) {
      return { ok: false, statusCode: 400, error: 'EMPTY_INITIAL_MESSAGE' };
    }
    const hostLocaleRaw = host?.state?.get?.('state:host.locale@1');
    const hostLocaleVal = hostLocaleRaw?.value && typeof hostLocaleRaw.value === 'object'
      ? hostLocaleRaw.value
      : hostLocaleRaw;
    const sessionLocale = String(
      hostLocaleVal?.bcp47
      || hostLocaleVal?.locale
      || hostLocaleVal?.lang
      || DEFAULT_METADATA.locale
    ).trim() || DEFAULT_METADATA.locale;
    const rpcParams = {
      source: 'CORTEX_TRAJECTORY_SOURCE_CASCADE_CLIENT',
      metadata: { ...DEFAULT_METADATA, locale: sessionLocale },
      ...(target.workspaceUri ? { workspaceUris: [target.workspaceUri] } : {})
    };
    const resp = await host.rpc.call('StartCascade', rpcParams);
    if (!resp?.cascadeId) {
      return { ok: false, statusCode: 502, error: 'RPC_INVALID_RESPONSE' };
    }

    if (target.workspacePath || target.workspaceUri || target.projectId) {
      sessionOrgCore.bindSessionWorkspace(resp.cascadeId, {
        projectId: target.projectId,
        worktreeId: target.worktreeId,
        workspacePath: target.workspacePath,
        workspaceUri: target.workspaceUri
      });
    }

    let sentInitialMessage = false;
    let resolvedModel = '';
    if (initialMessage && body.sendInitialMessage !== false) {
      try {
        resolvedModel = await resolveRequestedModel({
          explicitModelId: body.modelId || body.requestedModel || '',
          modelLabel: body.modelLabel || '',
          sessionLocale
        });
        const sendParams = {
          cascadeId: resp.cascadeId,
          items: [{ text: initialMessage }],
          metadata: { ...DEFAULT_METADATA, locale: sessionLocale }
        };
        if (resolvedModel) {
          sendParams.cascadeConfig = {
            plannerConfig: {
              requestedModel: {
                model: resolvedModel
              }
            }
          };
        }
        await host.rpc.call('SendUserCascadeMessage', sendParams);
        sentInitialMessage = true;
      } catch (err) {
        return {
          ok: false,
          statusCode: 502,
          error: 'SEND_INITIAL_MESSAGE_FAILED',
          cascadeId: resp.cascadeId,
          message: err?.message || String(err)
        };
      }
    }

    return {
      ok: true,
      cascadeId: resp.cascadeId,
      title: cleanTitle || (initialMessage ? initialMessage.slice(0, 60) : ''),
      sentInitialMessage,
      ...(resolvedModel ? { model: resolvedModel } : {}),
      workspaceUri: target.workspaceUri || '',
      worktreeId: target.worktreeId || null,
      worktreePath: target.workspacePath || '',
      projectId: target.projectId || null
    };
  }

  async function handleSessionDelete(body = {}) {
    const cascadeId = String(body.cascadeId || '').trim();
    if (!cascadeId) {
      return { ok: false, statusCode: 400, error: 'INVALID_CASCADE_ID' };
    }
    const mode = String(body.mode || 'auto').trim().toLowerCase();
    if (mode === 'local_hide') {
      return sessionOrgCore.deleteSessionOrgRecord(cascadeId, { mode: 'local_tombstone' });
    }
    try {
      await host.rpc.call('DeleteCascadeTrajectory', { cascadeId });
    } catch (err) {
      return {
        ok: false,
        statusCode: 503,
        error: 'HOST_DELETE_UNAVAILABLE',
        canFallbackLocalHide: true,
        message: err?.message || String(err)
      };
    }
    return sessionOrgCore.deleteSessionOrgRecord(cascadeId, { mode: 'host_deleted' });
  }

  async function handleWorktreeList(body = {}) {
    const rawRoot = String(body.root || '').trim();
    if (!rawRoot) {
      return { ok: false, statusCode: 400, error: 'INVALID_WORKSPACE_PATH' };
    }
    if (workspaceOrg.isForbiddenSystemRoot(rawRoot)) {
      return { ok: false, statusCode: 403, error: 'FORBIDDEN_SYSTEM_ROOT' };
    }
    const org = sessionOrgCore.loadPersistedOrg();
    return await worktreeDiscovery.listWorktrees({
      root: rawRoot,
      refresh: Boolean(body.refresh),
      collapsedWorktrees: org.collapsedNodes?.worktrees || {}
    });
  }

  async function handleWorktreeMutate(body = {}) {
    const rawRoot = String(body.root || '').trim();
    const action = String(body.action || '').trim().toLowerCase();
    if (!rawRoot) {
      return { ok: false, statusCode: 400, error: 'INVALID_WORKSPACE_PATH' };
    }
    if (workspaceOrg.isForbiddenSystemRoot(rawRoot)) {
      return { ok: false, statusCode: 403, error: 'FORBIDDEN_SYSTEM_ROOT' };
    }
    const canonRoot = workspaceOrg.canonicalizePath(rawRoot) || workspaceOrg.normalizeLocalPath(rawRoot);
    if (!canonRoot || !fs.existsSync(canonRoot)) {
      return { ok: false, statusCode: 404, error: 'ROOT_NOT_FOUND' };
    }

    const probe = await worktreeDiscovery.probeRepository(canonRoot, { refresh: true });
    if (!probe.isGitRepo) {
      return { ok: false, statusCode: 400, error: 'NOT_A_GIT_REPOSITORY' };
    }
    const repoRoot = probe.repoRoot || canonRoot;

    if (action === 'prune') {
      const res = await runGitAsync(repoRoot, ['worktree', 'prune']);
      if (!res.ok) {
        return { ok: false, statusCode: 400, error: (res.stderr || res.stdout || 'GIT_WORKTREE_PRUNE_FAILED').trim() };
      }
      const listed = await worktreeDiscovery.listWorktrees({ root: repoRoot, refresh: true });
      worktreeDiscovery.invalidate(repoRoot, { action: 'prune', worktrees: listed.worktrees || [] });
      return { ...listed, action: 'prune' };
    }

    if (action !== 'add' && action !== 'remove') {
      return { ok: false, statusCode: 400, error: 'INVALID_WORKTREE_ACTION' };
    }

    let cleanBranch = '';
    if (body.branch !== undefined && body.branch !== null && String(body.branch).trim() !== '') {
      const brCheck = validateSafeRefToken(body.branch, 'INVALID_GIT_BRANCH');
      if (!brCheck.ok) return brCheck;
      cleanBranch = brCheck.value;
    }

    const configuredBasePath = typeof body.basePath === 'string'
      ? body.basePath
      : String(host?.settings?.get?.()?.worktreeBasePath || '');
    const useDefaultPath = Boolean(body.useDefaultPath);

    let targetPath = '';
    let resolvedConfiguredBase = null;
    if (action === 'add') {
      const resolved = resolveWorktreeTarget({
        repoRoot,
        branch: cleanBranch,
        customPath: typeof body.path === 'string' ? body.path : '',
        configuredBasePath,
        useDefaultPath,
        workspaceOrg
      });
      if (!resolved.ok) return resolved;
      targetPath = resolved.targetPath;
      resolvedConfiguredBase = resolved.resolvedConfiguredBase;
      try {
        if (fs.existsSync(targetPath)) {
          const st = fs.statSync(targetPath);
          if (!st.isDirectory()) {
            return { ok: false, statusCode: 400, error: 'INVALID_WORKTREE_PATH' };
          }
          if (fs.readdirSync(targetPath).length > 0) {
            return { ok: false, statusCode: 409, error: 'WORKTREE_TARGET_NOT_EMPTY' };
          }
        }
      } catch {}
    } else {
      const pathArg = validateSafeGitArg(body.path, 'INVALID_WORKTREE_PATH');
      if (!pathArg.ok) return pathArg;

      const expanded = pathArg.value.startsWith('~/') ? path.join(os.homedir(), pathArg.value.slice(2)) : pathArg.value;
      const candidate = path.resolve(repoRoot, expanded);
      if (workspaceOrg.isForbiddenSystemRoot(candidate)) {
        return { ok: false, statusCode: 403, error: 'FORBIDDEN_SYSTEM_ROOT' };
      }
      targetPath = workspaceOrg.canonicalizePath(candidate) || candidate;
      if (workspaceOrg.isForbiddenSystemRoot(targetPath)) {
        return { ok: false, statusCode: 403, error: 'FORBIDDEN_SYSTEM_ROOT' };
      }
    }

    const allowedRoots = collectAllowedRoots(sessionOrgCore.loadPersistedOrg(), latestSessions);
    const insideAllowed = allowedRoots.some((r) => workspaceOrg.isSameOrInside(targetPath, r));
    const insideConfiguredBase = Boolean(
      resolvedConfiguredBase
      && workspaceOrg.isSameOrInside(targetPath, resolvedConfiguredBase)
      && workspaceOrg.canonicalKey(targetPath) !== workspaceOrg.canonicalKey(resolvedConfiguredBase)
    );

    let gitArgs;
    if (action === 'add') {
      const safeSibling = workspaceOrg.isSafeSiblingWorktreeTarget(repoRoot, targetPath, { branch: cleanBranch });
      if (!insideAllowed && !safeSibling && !insideConfiguredBase) {
        return { ok: false, statusCode: 403, error: 'PATH_OUTSIDE_WORKSPACE' };
      }
      if (insideConfiguredBase) {
        try {
          fs.mkdirSync(path.dirname(targetPath), { recursive: true });
        } catch (err) {
          return {
            ok: false,
            statusCode: 400,
            error: 'INVALID_WORKTREE_PATH',
            message: err?.message || String(err)
          };
        }
      }
      gitArgs = ['worktree', 'add'];
      if (body.createBranch) {
        if (!cleanBranch) return { ok: false, statusCode: 400, error: 'MISSING_BRANCH_NAME' };
        gitArgs.push('-b', cleanBranch);
      }
      gitArgs.push(targetPath);
      if (!body.createBranch && cleanBranch) {
        gitArgs.push(cleanBranch);
      }
    } else {
      if (!insideAllowed) {
        return { ok: false, statusCode: 403, error: 'PATH_OUTSIDE_WORKSPACE' };
      }
      if (workspaceOrg.canonicalKey(targetPath) === workspaceOrg.canonicalKey(repoRoot)) {
        return { ok: false, statusCode: 400, error: 'CANNOT_REMOVE_MAIN_WORKTREE' };
      }
      const existingWt = (probe.worktrees || []).find(
        (w) => workspaceOrg.canonicalKey(w.path) === workspaceOrg.canonicalKey(targetPath)
      );
      if (existingWt?.locked) {
        return { ok: false, statusCode: 409, error: 'WORKTREE_LOCKED' };
      }
      const rpcRes = await fetchRpcSessions();
      const hasRunning = rpcRes.sessions.some((s) => {
        if (!s.isRunning) return false;
        const sPath = workspaceOrg.canonicalizePath(s.workspaceUri) || workspaceOrg.normalizeLocalPath(s.workspaceUri);
        return Boolean(sPath && workspaceOrg.isSameOrInside(sPath, targetPath));
      });
      if (hasRunning) {
        return { ok: false, statusCode: 409, error: 'WORKTREE_HAS_RUNNING_SESSION' };
      }
      gitArgs = ['worktree', 'remove', targetPath];
    }

    const mutRes = await runGitAsync(repoRoot, gitArgs);
    if (!mutRes.ok) {
      return { ok: false, statusCode: 400, error: (mutRes.stderr || mutRes.stdout || 'GIT_WORKTREE_FAILED').trim() };
    }
    const listed = await worktreeDiscovery.listWorktrees({ root: repoRoot, refresh: true });
    worktreeDiscovery.invalidate(repoRoot, { action, worktrees: listed.worktrees || [] });
    return { ...listed, action, targetPath };
  }

  async function handleOpenWindow(body = {}) {
    const rawTarget = String(body.path || body.worktreePath || '').trim();
    if (!rawTarget) {
      return { ok: false, statusCode: 400, error: 'INVALID_WORKSPACE_PATH' };
    }
    if (workspaceOrg.isForbiddenSystemRoot(rawTarget)) {
      return { ok: false, statusCode: 403, error: 'FORBIDDEN_SYSTEM_ROOT' };
    }
    const canon = workspaceOrg.canonicalizePath(rawTarget) || workspaceOrg.normalizeLocalPath(rawTarget);
    if (!canon || workspaceOrg.isForbiddenSystemRoot(canon)) {
      return { ok: false, statusCode: 403, error: 'FORBIDDEN_SYSTEM_ROOT' };
    }
    if (!fs.existsSync(canon) || !fs.statSync(canon).isDirectory()) {
      return { ok: false, statusCode: 404, error: 'WORKTREE_PATH_MISSING' };
    }
    const allowedRoots = collectAllowedRoots(sessionOrgCore.loadPersistedOrg(), latestSessions);
    const isAuthorized = allowedRoots.some((r) => workspaceOrg.isSameOrInside(canon, r));
    if (!isAuthorized) {
      return { ok: false, statusCode: 403, error: 'PATH_OUTSIDE_WORKSPACE' };
    }

    if (isTestMode()) {
      return { ok: true, opened: true, path: canon, simulated: true };
    }

    const executable = findAntigravityExecutable();
    if (process.platform === 'darwin') {
      const child = spawn('open', ['-na', executable, '--args', canon], {
        detached: true,
        stdio: 'ignore'
      });
      child.unref();
    } else {
      const child = spawn(executable, [canon], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true
      });
      child.unref();
    }
    return { ok: true, opened: true, path: canon };
  }

  async function handleRevealInFinder(body = {}) {
    const rawTarget = String(body.path || body.rootPath || body.worktreePath || '').trim();
    if (!rawTarget) {
      return { ok: false, statusCode: 400, error: 'INVALID_WORKSPACE_PATH' };
    }
    if (workspaceOrg.isForbiddenSystemRoot(rawTarget)) {
      return { ok: false, statusCode: 403, error: 'FORBIDDEN_SYSTEM_ROOT' };
    }
    const canon = workspaceOrg.canonicalizePath(rawTarget) || workspaceOrg.normalizeLocalPath(rawTarget);
    if (!canon || workspaceOrg.isForbiddenSystemRoot(canon)) {
      return { ok: false, statusCode: 403, error: 'FORBIDDEN_SYSTEM_ROOT' };
    }
    if (!fs.existsSync(canon)) {
      return { ok: false, statusCode: 404, error: 'WORKTREE_PATH_MISSING' };
    }
    const allowedRoots = collectAllowedRoots(sessionOrgCore.loadPersistedOrg(), latestSessions);
    const isAuthorized = allowedRoots.some((r) => workspaceOrg.isSameOrInside(canon, r));
    if (!isAuthorized) {
      return { ok: false, statusCode: 403, error: 'PATH_OUTSIDE_WORKSPACE' };
    }

    if (isTestMode()) {
      return { ok: true, revealed: true, path: canon, simulated: true };
    }

    if (process.platform === 'darwin') {
      const child = spawn('open', ['-R', canon], {
        detached: true,
        stdio: 'ignore'
      });
      child.unref();
    } else if (process.platform === 'win32') {
      const child = spawn('explorer.exe', [`/select,${canon}`], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true
      });
      child.unref();
    } else {
      const targetDir = fs.statSync(canon).isDirectory() ? canon : path.dirname(canon);
      const child = spawn('xdg-open', [targetDir], {
        detached: true,
        stdio: 'ignore'
      });
      child.unref();
    }
    return { ok: true, revealed: true, path: canon };
  }

  async function handleProjectMutate(body = {}) {
    if (!isPlainObject(body)) {
      return { ok: false, statusCode: 400, error: 'INVALID_PROJECT_BODY' };
    }
    const action = String(body.action || 'update').trim().toLowerCase();
    if (action !== 'create') {
      return sessionOrgCore.mutateProject(body);
    }

    const rawRoot = typeof body.rootPath === 'string' ? body.rootPath.trim() : '';
    if (!rawRoot || rawRoot.includes('\0') || /[\x00-\x1f\x7f]/.test(rawRoot)) {
      return { ok: false, statusCode: 400, error: 'INVALID_PATH' };
    }
    if (!isAbsoluteOrTildePath(rawRoot)) {
      return { ok: false, statusCode: 400, error: 'INVALID_PATH' };
    }
    const normRoot = workspaceOrg.normalizeLocalPath(rawRoot);
    if (!normRoot) {
      return { ok: false, statusCode: 400, error: 'INVALID_PATH' };
    }
    if (workspaceOrg.isForbiddenSystemRoot(normRoot)) {
      return { ok: false, statusCode: 403, error: 'FORBIDDEN_SYSTEM_ROOT' };
    }

    if (body.createDir === true) {
      const ancestor = workspaceOrg.findDeepestExistingAncestor(normRoot);
      const realAncestor = workspaceOrg.safeRealpath(ancestor);
      if (!realAncestor || workspaceOrg.isForbiddenSystemRoot(realAncestor)) {
        return { ok: false, statusCode: 403, error: 'FORBIDDEN_SYSTEM_ROOT' };
      }
      try {
        fs.mkdirSync(normRoot, { recursive: true });
      } catch (err) {
        return {
          ok: false,
          statusCode: 400,
          error: 'CREATE_DIR_FAILED',
          message: err?.message || 'CREATE_DIR_FAILED'
        };
      }
    }

    const realRoot = workspaceOrg.safeRealpath(normRoot);
    if (!realRoot) {
      return { ok: false, statusCode: 404, error: 'ROOT_NOT_FOUND' };
    }
    if (workspaceOrg.isForbiddenSystemRoot(realRoot)) {
      return { ok: false, statusCode: 403, error: 'FORBIDDEN_SYSTEM_ROOT' };
    }
    let st;
    try {
      st = fs.statSync(realRoot);
    } catch {
      return { ok: false, statusCode: 404, error: 'ROOT_NOT_FOUND' };
    }
    if (!st.isDirectory()) {
      return { ok: false, statusCode: 400, error: 'ROOT_NOT_DIRECTORY' };
    }

    const res = sessionOrgCore.mutateProject({
      ...body,
      action: 'create',
      rootPath: realRoot,
      workspaceUri: workspaceOrg.pathToFileUri(realRoot) || ''
    });
    if (res?.ok && worktreeDiscovery?.warmRoots) {
      try {
        await worktreeDiscovery.warmRoots([realRoot], { refresh: true, softTimeoutMs: 400 });
      } catch {}
    }
    return res;
  }

  // Register §6.2 Bridge routes
  if (host?.bridge?.registerRoute) {
    disposers.push(host.bridge.registerRoute('/bootstrap', (body) => buildBootstrapPayload(body)));
    disposers.push(host.bridge.registerRoute('/org/group', (body) => sessionOrgCore.mutateGroup(body)));
    disposers.push(host.bridge.registerRoute('/org/project', (body) => handleProjectMutate(body)));
    disposers.push(host.bridge.registerRoute('/org/collapse', (body) => sessionOrgCore.setNodeCollapsed(body)));
    disposers.push(host.bridge.registerRoute('/org/pin', (body) => sessionOrgCore.togglePin(body)));
    disposers.push(host.bridge.registerRoute('/org/reorder', (body) => {
      const payload = isPlainObject(body) ? { ...body } : {};
      if (payload.targetType === 'session' && payload.containerId !== '__pinned__' && !payload.sessionContainers) {
        payload.sessionContainers = buildSessionContainersMap(payload.orderedIds || [], payload.containerId || '');
      }
      return sessionOrgCore.reorderOrg(payload);
    }));
    disposers.push(host.bridge.registerRoute('/session/create', (body) => handleSessionCreate(body)));
    disposers.push(host.bridge.registerRoute('/session/archive', (body) => sessionOrgCore.archiveSession(body?.cascadeId, body)));
    disposers.push(host.bridge.registerRoute('/session/delete', (body) => handleSessionDelete(body)));
    disposers.push(host.bridge.registerRoute('/session/mark-read', (body) => {
      const cascadeId = String(body?.cascadeId || '').trim();
      if (!cascadeId) {
        return { ok: false, statusCode: 400, error: 'INVALID_CASCADE_ID' };
      }
      const matched = latestSessions.find((s) => s.cascadeId === cascadeId) || null;
      const readMs = Math.max(
        Date.now(),
        toTimestampMs(body?.readAt),
        toTimestampMs(matched?.lastCompletedTime),
        toTimestampMs(matched?.lastModifiedTime)
      );
      const stepCount = Math.max(Number(body?.stepCount) || 0, matched?.stepCount || 0);
      sessionReadMap.set(cascadeId, {
        lastReadAt: new Date(readMs).toISOString(),
        lastReadStepCount: stepCount
      });
      if (matched) matched.unread = false;
      persistActivityState();
      return { ok: true, cascadeId };
    }));
    disposers.push(host.bridge.registerRoute('/worktree/list', (body) => handleWorktreeList(body)));
    disposers.push(host.bridge.registerRoute('/worktree/mutate', (body) => handleWorktreeMutate(body)));
    disposers.push(host.bridge.registerRoute('/workspace/open-window', (body) => handleOpenWindow(body)));
    disposers.push(host.bridge.registerRoute('/workspace/reveal', (body) => handleRevealInFinder(body)));
    disposers.push(host.bridge.registerRoute('/health', (body) => {
      if (isPlainObject(body) && typeof host?.state?.set === 'function') {
        host.state.set('state:sidebar.health@1', body);
      }
      return { ok: true };
    }));
  }

  // Register manifest commands
  if (host?.commands?.register) {
    disposers.push(host.commands.register('sidebar.toggle-view', async (nextMode) => {
      const cur = host.settings?.get?.()?.viewMode || 'enhanced';
      const targetMode = nextMode === 'enhanced' || nextMode === 'native'
        ? nextMode
        : (cur === 'enhanced' ? 'native' : 'enhanced');
      if (typeof host.settings?.update === 'function') {
        await host.settings.update({ viewMode: targetMode });
      }
      host.events?.emit?.('sidebar:view-mode-changed@1', { viewMode: targetMode });
      return { ok: true, viewMode: targetMode };
    }));

    disposers.push(host.commands.register('sidebar.refresh-worktrees', async () => {
      const snap = await buildBootstrapPayload({ refreshWorktrees: true });
      return { ok: true, revision: snap.revision, projectCount: snap.projects.length };
    }));

    disposers.push(host.commands.register('sidebar.create-group', async (name) => {
      if (typeof name === 'string' && name.trim()) {
        return sessionOrgCore.mutateGroup({ action: 'upsert', name: name.trim() });
      }
      host.events?.emit?.('sidebar:open-create-group@1', {});
      return { ok: true, prompted: true };
    }));

    disposers.push(host.commands.register('sidebar.validate-worktree-path', async (payload = {}) => {
      const locale = resolveNodeLocale(payload, host);
      const values = isPlainObject(payload?.values) ? payload.values : {};
      const rawVal = payload?.value !== undefined
        ? payload.value
        : (values.worktreeBasePath !== undefined ? values.worktreeBasePath : (host?.settings?.get?.()?.worktreeBasePath ?? ''));
      const res = validateWorktreeBasePath(rawVal, workspaceOrg);
      if (!res.ok) {
        const keyMap = {
          FORBIDDEN_SYSTEM_ROOT: 'probe.worktreePathForbiddenRoot',
          WORKTREE_BASE_NOT_DIRECTORY: 'probe.worktreePathNotDirectory',
          INVALID_WORKTREE_BASE_PATH: 'probe.worktreePathInvalidFormat'
        };
        return {
          found: false,
          error: res.error,
          title: tNode(locale, 'probe.worktreePathInvalidTitle'),
          message: tNode(locale, keyMap[res.error] || 'probe.worktreePathValidateFailed')
        };
      }
      if (res.isDefault) {
        return {
          found: true,
          path: '',
          message: tNode(locale, 'probe.worktreePathDefault')
        };
      }
      return {
        found: true,
        path: res.normalized,
        message: res.isRelative
          ? tNode(locale, 'probe.worktreePathRelativeOk', { path: res.normalized })
          : tNode(locale, 'probe.worktreePathAbsoluteOk', { path: res.normalized })
      };
    }));
  }

  if (host?.services?.provide) {
    const stopSvc = await host.services.provide('sidebar-node', {
      bootstrap: (opts) => buildBootstrapPayload(opts),
      refreshWorktrees: () => buildBootstrapPayload({ refreshWorktrees: true }),
      toggleViewMode: (mode) => host.commands?.execute?.('sidebar.toggle-view', [mode])
    }, { realm: 'node', version: '1.0.0' });
    if (typeof stopSvc === 'function') disposers.push(stopSvc);
  }

  activeRuntime = {
    disposers,
    sessionOrgCore
  };
  return { ok: true, pluginId: PLUGIN_ID };
}

async function deactivate() {
  const rt = activeRuntime;
  if (!rt) return;
  activeRuntime = null;
  for (const fn of rt.disposers.splice(0).reverse()) {
    try {
      if (typeof fn === 'function') fn();
    } catch {}
  }
  try {
    rt.sessionOrgCore?.dispose?.();
  } catch {}
}

module.exports = {
  activate,
  deactivate,
  resolveWorkspaceOrg,
  normalizeSessionSummary,
  validateSafeGitArg,
  validateSafeRefToken,
  validateWorktreeBasePath,
  resolveWorktreeTarget,
  extractModelCatalog,
  resolveModelFromCatalog
};
