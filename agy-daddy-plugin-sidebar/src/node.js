// @ts-check
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createRemoteProjectProvisioner } = require('./remote-project');
const {
  parsePathFilterList,
  compilePathFilterRules,
  matchesPathFilterRules,
  readCliTrustedProjects
} = require('./cli-trusted-projects');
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

const DEFAULT_AUTO_NAME_FALLBACK_MODELS = Object.freeze([
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-4-argon'
]);
const AUTO_NAME_RPC_TIMEOUT_MS = 12_000;
const AUTO_NAME_FAILURE_COOLDOWN_MS = 5 * 60 * 1000;
const AUTO_NAME_MAX_CONCURRENT = 2;

function selectFastAutoNameModels(catalog) {
  const entries = Array.isArray(catalog?.entries) ? catalog.entries : [];
  const scored = [];
  const seen = new Set();
  for (const e of entries) {
    const modelId = String(e?.model || e?.modelId || '').trim();
    if (!modelId || e?.disabled || seen.has(modelId)) continue;
    seen.add(modelId);
    const lower = `${modelId} ${e?.label || ''} ${e?.displayName || ''}`.toLowerCase();
    let score = 10;
    if (/flash[-_ ]?lite|lite/i.test(lower)) score += 100;
    else if (/flash/i.test(lower)) score += 85;
    else if (/argon/i.test(lower)) score += 70;
    else if (/carbon/i.test(lower)) score += 60;
    else if (/mini|haiku/i.test(lower)) score += 50;
    else if (/hydrogen|pro/i.test(lower)) score += 30;
    scored.push({ model: modelId, score });
  }
  scored.sort((a, b) => b.score - a.score || a.model.localeCompare(b.model));
  if (scored.length > 0) {
    return scored.map((s) => s.model);
  }
  return [...DEFAULT_AUTO_NAME_FALLBACK_MODELS];
}

function buildWorktreeAutoNameSignature(wt, wtSessions = []) {
  const parts = [
    String(wt?.worktreeId || '').trim(),
    String(wt?.branch || '').trim(),
    ...(Array.isArray(wtSessions) ? wtSessions : [])
      .slice(0, 5)
      .map((s) => {
        const cid = String(s?.cascadeId || '').trim();
        const title = String(s?.title || s?.summary || '').trim().slice(0, 80);
        const agent = String(s?.agentName || '').trim().slice(0, 40);
        return `${cid}:${title}:${agent}`;
      })
  ];
  return parts.join('|');
}

/**
 * @param {{ wt?: any, wtSessions?: any[], locale?: string }} [opts]
 */
function buildWorktreeAutoNamePrompt({ wt, wtSessions = [], locale = 'zh-CN' } = {}) {
  const isEn = normalizeLocaleTag(locale) === 'en';
  const branchInfo = wt?.detached
    ? `detached @ ${wt?.headShort || 'HEAD'}`
    : (wt?.branch || path.basename(String(wt?.path || '')) || '');
  const lines = (Array.isArray(wtSessions) ? wtSessions : [])
    .slice(0, 5)
    .map((s, idx) => {
      const title = String(s?.title || '').trim();
      const summary = String(s?.summary || '').trim();
      const agent = String(s?.agentName || '').trim();
      const text = [title, summary && summary !== title ? summary : '', agent ? `(agent: ${agent})` : '']
        .filter(Boolean)
        .join(' — ')
        .slice(0, 140);
      return `${idx + 1}. ${text}`;
    })
    .filter(Boolean);

  if (isEn) {
    return [
      'Generate ONE concise sidebar display name (2 to 4 words, max 28 characters) summarizing the purpose of this Git worktree based on its conversations.',
      'Rules: output ONLY the plain name. No quotes, no markdown, no bullets, no prefixes like "Name:", no trailing punctuation.',
      branchInfo ? `Branch/Folder: ${branchInfo}` : '',
      'Conversations:',
      ...lines
    ].filter(Boolean).join('\n');
  }
  return [
    '请根据下面这个 Git 工作树中的对话内容，生成一个极简的中文侧边栏显示名称（4 到 10 个汉字，不超过 16 字），概括该工作树正在做的核心任务。',
    '要求：只输出名称本身，不要引号、不要 Markdown、不要项目符号、不要「名称：」等前缀、不要句末标点。',
    branchInfo ? `分支/目录：${branchInfo}` : '',
    '工作树内对话：',
    ...lines
  ].filter(Boolean).join('\n');
}

function cleanAutoWorktreeName(rawOutput) {
  let text = String(rawOutput || '');
  text = text.replace(/<think>[\s\S]*?<\/think>/gi, ' ');
  text = text.replace(/```[\s\S]*?```/g, (block) => block.replace(/```[a-zA-Z0-9_-]*\n?|```/g, ' '));
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  let candidate = lines[0] || '';
  candidate = candidate
    .replace(/^[-*•\d.)\s]+/, '')
    .replace(/^(?:工作树名称|名称|标题|建议名称|Name|Title|Worktree(?:\s+Name)?)\s*[:：]\s*/i, '')
    .replace(/[。！？!?.,;:：；]+$/g, '')
    .replace(/^[`"'"“”‘’「」『』《》【】\[\]()]+/, '')
    .replace(/[`"'"“”‘’「」『』《》【】\[\]()]+$/, '')
    .replace(/[。！？!?.,;:：；]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!candidate || candidate.length < 2) return '';
  if (/^(?:sorry|cannot|unable|i\s+cannot|抱歉|无法|不能|未知|null|undefined|none|n\/a)$/i.test(candidate)) {
    return '';
  }
  if (candidate.length > 32) {
    candidate = candidate.slice(0, 32).trim();
  }
  return candidate;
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
  const s = String(raw || '').trim().toLowerCase().replace(/_/g, '-');
  if (!s) return 'zh-CN';
  if (s === 'zh' || s.startsWith('zh-')) return 'zh-CN';
  return 'en';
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

function sanitizeGitProgressText(rawText) {
  const raw = String(rawText || '');
  const collapsedLines = raw
    .split('\n')
    .map((line) => {
      const segs = line.split('\r').map((s) => s.trim()).filter(Boolean);
      return segs.length > 0 ? segs[segs.length - 1] : '';
    })
    .filter(Boolean);
  const nonProgress = collapsedLines.filter(
    (line) => !/^(?:Updating files:|Preparing worktree\b|Checking out files:|Filtering content:)/i.test(line)
  );
  if (nonProgress.length > 0) return nonProgress.join('\n');
  return collapsedLines.slice(-1)[0] || raw.trim();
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

function resolveWorktreeBrowseOptions(payload = {}, host = null, workspaceOrg = null) {
  const locale = resolveNodeLocale(payload, host);
  const values = isPlainObject(payload?.values) ? payload.values : (host?.settings?.get?.() || {});
  const rawDefault = typeof payload?.defaultPath === 'string' && payload.defaultPath.trim()
    ? payload.defaultPath.trim()
    : (payload?.value !== undefined
      ? payload.value
      : (values.worktreeBasePath !== undefined ? values.worktreeBasePath : (host?.settings?.get?.()?.worktreeBasePath ?? '')));
  let defaultPath = '';
  if (typeof rawDefault === 'string' && rawDefault.trim() && isAbsoluteOrTildePath(rawDefault.trim())) {
    const check = validateWorktreeBasePath(rawDefault.trim(), workspaceOrg);
    if (check.ok && !check.isDefault && !check.isRelative) {
      defaultPath = check.normalized;
    }
  }
  const title = typeof payload?.title === 'string' && payload.title.trim()
    ? payload.title.trim()
    : tNode(locale, 'dialog.worktreeBasePickerPrompt');
  return { locale, defaultPath, title };
}

/**
 * @param {{ repoRoot?: string; branch?: string; customPath?: string; configuredBasePath?: string; useDefaultPath?: boolean; workspaceOrg?: any }} [opts]
 */
function resolveWorktreeTarget({
  repoRoot = '',
  branch = '',
  customPath = '',
  configuredBasePath = '',
  useDefaultPath = false,
  workspaceOrg = null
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

function isSessionRunningLike(session) {
  if (!session || typeof session !== 'object') return false;
  if (session.isRunning === true || session.notFullyIdle === true) return true;
  return RUNNING_STATUS_RE.test(String(session.status || ''));
}

function getSessionLatestReplyMs(session) {
  if (!session || typeof session !== 'object') return 0;
  const completedMs = toTimestampMs(session.lastCompletedTime || session.lastCompletedAt);
  if (completedMs > 0) return completedMs;
  if (isSessionRunningLike(session)) {
    return toTimestampMs(session.createdTime);
  }
  return toTimestampMs(session.lastModifiedTime) || toTimestampMs(session.createdTime);
}

function getProjectLatestReplyMs(project, projectSessions = []) {
  const list = Array.isArray(projectSessions) ? projectSessions : [];
  let maxMs = 0;
  for (const s of list) {
    const sms = getSessionLatestReplyMs(s);
    if (sms > maxMs) maxMs = sms;
  }
  if (maxMs === 0 && list.length === 0) {
    maxMs = toTimestampMs(project?.lastModifiedTime);
  }
  return maxMs;
}

function normalizeAutoArchiveSettings(rawSettings = {}) {
  const src = isPlainObject(rawSettings) ? rawSettings : {};
  const enabled = Boolean(src.autoArchiveEnabled);
  const rawDays = Number(src.autoArchiveIntervalDays);
  const intervalDays = Number.isFinite(rawDays)
    ? Math.min(365, Math.max(1, Math.round(rawDays)))
    : 14;
  const onlyCleanProjects = src.autoArchiveOnlyCleanProjects !== false;
  return {
    enabled,
    intervalDays,
    onlyCleanProjects
  };
}

function hasDotGitMarker(dirPath) {
  let cur = dirPath;
  for (let i = 0; i < 6; i += 1) {
    if (!cur) break;
    try {
      if (fs.existsSync(path.join(cur, '.git'))) return true;
    } catch {}
    const parent = path.dirname(cur);
    if (!parent || parent === cur) break;
    cur = parent;
  }
  return false;
}

async function resolveGitBaseRef(dirPath, { gitRunner = runGitAsync, timeoutMs = 4000 } = {}) {
  const sym = await gitRunner(dirPath, ['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD'], timeoutMs);
  if (sym?.ok && typeof sym.stdout === 'string' && sym.stdout.trim()) {
    return sym.stdout.trim();
  }
  const candidates = [
    'refs/remotes/origin/main',
    'refs/remotes/origin/master',
    'refs/heads/main',
    'refs/heads/master'
  ];
  for (const ref of candidates) {
    const chk = await gitRunner(dirPath, ['show-ref', '--verify', '--quiet', ref], timeoutMs);
    if (chk?.ok) return ref;
  }
  return null;
}

async function inspectGitDirCleanliness(dirPath, { gitRunner = runGitAsync, timeoutMs = 4000 } = {}) {
  if (typeof dirPath !== 'string' || !dirPath.trim()) {
    return { clean: true, isGitRepo: false, reason: 'DIR_MISSING' };
  }
  let stat = null;
  try {
    stat = fs.statSync(dirPath);
  } catch {
    return { clean: true, isGitRepo: false, reason: 'DIR_MISSING' };
  }
  if (!stat.isDirectory()) {
    return { clean: true, isGitRepo: false, reason: 'NOT_DIRECTORY' };
  }

  const inWt = await gitRunner(dirPath, ['rev-parse', '--is-inside-work-tree'], timeoutMs);
  if (!inWt?.ok) {
    const errStr = String(inWt?.stderr || '');
    if ((errStr === 'GIT_TIMEOUT' || /ENOENT/i.test(errStr)) && hasDotGitMarker(dirPath)) {
      return { clean: false, isGitRepo: true, reason: 'GIT_CHECK_FAILED' };
    }
    return { clean: true, isGitRepo: false };
  }
  if (String(inWt.stdout || '').trim() !== 'true') {
    return { clean: true, isGitRepo: false };
  }

  const statusRes = await gitRunner(dirPath, ['status', '--porcelain=v1'], timeoutMs);
  if (!statusRes?.ok) {
    return { clean: false, isGitRepo: true, reason: 'GIT_STATUS_FAILED' };
  }
  if (String(statusRes.stdout || '').trim().length > 0) {
    return { clean: false, isGitRepo: true, reason: 'UNCOMMITTED_CHANGES' };
  }

  const statePathsRes = await gitRunner(
    dirPath,
    ['rev-parse', '--git-path', 'MERGE_HEAD', '--git-path', 'REBASE_HEAD', '--git-path', 'CHERRY_PICK_HEAD', '--git-path', 'REVERT_HEAD'],
    timeoutMs
  );
  if (statePathsRes?.ok && typeof statePathsRes.stdout === 'string') {
    const lines = statePathsRes.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    for (const relOrAbs of lines) {
      const fullPath = path.isAbsolute(relOrAbs) ? relOrAbs : path.resolve(dirPath, relOrAbs);
      try {
        if (fs.existsSync(fullPath)) {
          return { clean: false, isGitRepo: true, reason: 'GIT_OPERATION_IN_PROGRESS' };
        }
      } catch {}
    }
  }

  const headRes = await gitRunner(dirPath, ['rev-parse', '--verify', '-q', 'HEAD'], timeoutMs);
  if (!headRes?.ok) {
    return { clean: true, isGitRepo: true };
  }

  const upstreamRes = await gitRunner(dirPath, ['rev-list', '--count', '@{u}..HEAD'], timeoutMs);
  if (upstreamRes?.ok) {
    const aheadUpstream = Number(String(upstreamRes.stdout || '').trim());
    if (Number.isFinite(aheadUpstream) && aheadUpstream > 0) {
      return { clean: false, isGitRepo: true, reason: 'UNPUSHED_COMMITS', ahead: aheadUpstream };
    }
  }

  const baseRef = await resolveGitBaseRef(dirPath, { gitRunner, timeoutMs });
  if (baseRef) {
    const aheadBaseRes = await gitRunner(dirPath, ['rev-list', '--count', `${baseRef}..HEAD`], timeoutMs);
    if (!aheadBaseRes?.ok) {
      return { clean: false, isGitRepo: true, reason: 'GIT_MERGE_CHECK_FAILED' };
    }
    const aheadBase = Number(String(aheadBaseRes.stdout || '').trim());
    if (Number.isFinite(aheadBase) && aheadBase > 0) {
      return { clean: false, isGitRepo: true, reason: 'UNMERGED_COMMITS', baseRef, ahead: aheadBase };
    }

    const noMergedRes = await gitRunner(dirPath, ['branch', '--no-merged', baseRef], timeoutMs);
    if (!noMergedRes?.ok) {
      return { clean: false, isGitRepo: true, reason: 'GIT_BRANCH_CHECK_FAILED' };
    }
    if (String(noMergedRes.stdout || '').trim().length > 0) {
      return { clean: false, isGitRepo: true, reason: 'UNMERGED_BRANCHES', baseRef };
    }
  }

  return { clean: true, isGitRepo: true };
}

async function inspectProjectGitCleanliness(project, { workspaceOrg = null, gitRunner = runGitAsync, timeoutMs = 4000 } = {}) {
  const dirs = [];
  const seen = new Set();
  const addDir = (raw) => {
    if (typeof raw !== 'string' || !raw.trim()) return;
    const norm = workspaceOrg?.canonicalizePath?.(raw) || workspaceOrg?.normalizeLocalPath?.(raw) || path.resolve(raw);
    if (!norm) return;
    const key = workspaceOrg?.canonicalKey?.(norm) || norm;
    if (seen.has(key)) return;
    seen.add(key);
    dirs.push(norm);
  };

  addDir(project?.rootPath);
  addDir(project?.repoRootPath);
  if (Array.isArray(project?.worktrees)) {
    for (const wt of project.worktrees) {
      if (!wt || wt.bare || wt.status === 'missing') continue;
      addDir(wt.path);
    }
  }

  if (dirs.length === 0) {
    return { clean: true, isGitRepo: false, checkedDirs: 0 };
  }

  // Discover any linked worktrees directly from git if project.worktrees was not populated yet
  if ((!Array.isArray(project?.worktrees) || project.worktrees.length === 0) && dirs.length > 0) {
    const wtListRes = await gitRunner(dirs[0], ['worktree', 'list', '--porcelain'], timeoutMs);
    if (wtListRes?.ok && typeof wtListRes.stdout === 'string') {
      for (const line of wtListRes.stdout.split(/\r?\n/)) {
        if (line.startsWith('worktree ')) {
          addDir(line.slice('worktree '.length).trim());
        }
      }
    }
  }

  let anyGitRepo = false;
  for (const dir of dirs) {
    const res = await inspectGitDirCleanliness(dir, { gitRunner, timeoutMs });
    if (res.isGitRepo) anyGitRepo = true;
    if (!res.clean) {
      return {
        clean: false,
        isGitRepo: true,
        dir,
        reason: res.reason || 'DIRTY_OR_UNMERGED'
      };
    }
  }

  return { clean: true, isGitRepo: anyGitRepo, checkedDirs: dirs.length };
}

const UUID_LIKE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SIDE_CHANNEL_TRAJECTORY_TYPE_RE = /SIDE_QUESTION|SIDE_CHANNEL|SIDE_CHAT/i;
const SIDE_CHANNEL_TAG_RE = /^(?:side[-_]?chat|side[-_]?question|side[-_]?channel|internal|subagent)$/i;
const MAX_SESSION_IMAGES = 12;

function isUuidLike(val) {
  return UUID_LIKE_RE.test(String(val || '').trim());
}

function normalizeImageAttachments(images) {
  if (!Array.isArray(images) || images.length === 0) return [];
  const out = [];
  for (const img of images) {
    if (out.length >= MAX_SESSION_IMAGES) break;
    if (!isPlainObject(img)) continue;
    if (typeof img.inlineData === 'string' && img.inlineData.trim()) {
      out.push({
        mimeType: String(img.mimeType || img.mime || 'image/png').trim() || 'image/png',
        inlineData: img.inlineData.trim()
      });
      continue;
    }
    if (typeof img.dataUrl === 'string' && img.dataUrl.startsWith('data:')) {
      const m = img.dataUrl.match(/^data:([^;]+);base64,(.+)$/s);
      if (m && m[2]) {
        out.push({
          mimeType: String(img.mimeType || img.mime || m[1] || 'image/png').trim() || 'image/png',
          inlineData: m[2].replace(/\s+/g, '')
        });
      }
    }
  }
  return out;
}

function isPlaceholderSessionTitle(raw, cascadeId) {
  const clean = String(raw || '').trim();
  if (!clean) return true;
  if (cascadeId && clean === cascadeId) return true;
  return UUID_LIKE_RE.test(clean);
}

function normalizeWorktreeExposureSettings(vals = {}) {
  const src = isPlainObject(vals) ? vals : {};
  const enabled = src.worktreeExposureEnabled !== undefined
    ? Boolean(src.worktreeExposureEnabled)
    : (src.enabled !== undefined ? Boolean(src.enabled) : true);
  const rawMode = String(src.worktreeExposureMode || src.mode || 'all').trim().toLowerCase();
  const mode = rawMode === 'whitelist' || rawMode === 'blacklist' ? rawMode : 'all';
  const includePaths = parsePathFilterList(
    src.worktreeExposureIncludePaths !== undefined ? src.worktreeExposureIncludePaths : src.includePaths
  );
  const excludePaths = parsePathFilterList(
    src.worktreeExposureExcludePaths !== undefined ? src.worktreeExposureExcludePaths : src.excludePaths
  );
  return { enabled, mode, includePaths, excludePaths };
}

function extractUtf8TextFromProtoPayload(buf) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) return [];
  const strings = [];
  const seen = new Set();
  const readVarint = (offset) => {
    let val = 0;
    let shift = 0;
    let pos = offset;
    while (pos < buf.length && shift < 35) {
      const b = buf[pos++];
      val |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) return { val: val >>> 0, next: pos };
      shift += 7;
    }
    return null;
  };
  const walk = (start, end, depth) => {
    if (depth > 4) return;
    let pos = start;
    while (pos < end) {
      const tagRes = readVarint(pos);
      if (!tagRes || tagRes.val === 0) break;
      const wireType = tagRes.val & 0x7;
      pos = tagRes.next;
      if (wireType === 0) {
        const v = readVarint(pos);
        if (!v) break;
        pos = v.next;
      } else if (wireType === 1) {
        pos += 8;
      } else if (wireType === 2) {
        const lenRes = readVarint(pos);
        if (!lenRes) break;
        const len = lenRes.val;
        pos = lenRes.next;
        if (pos + len > end) break;
        const slice = buf.subarray(pos, pos + len);
        const beforeCount = strings.length;
        if (depth < 3 && len > 8) {
          walk(pos, pos + len, depth + 1);
        }
        if (strings.length === beforeCount && len >= 2) {
          const text = slice.toString('utf8');
          if (
            text
            && !text.includes('\ufffd')
            && !/^[\x00-\x1f\s]*$/.test(text)
            && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text)
            && !/^call_[0-9]+$/.test(text)
            && !/^[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text)
          ) {
            const cleaned = text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').trim();
            if (cleaned.length >= 2 && !seen.has(cleaned)) {
              seen.add(cleaned);
              strings.push(cleaned);
            }
          }
        }
        pos += len;
      } else if (wireType === 5) {
        pos += 4;
      } else {
        break;
      }
    }
  };
  walk(0, buf.length, 0);
  return strings;
}

function readCliConversationTranscript(cascadeId, { homeDir = os.homedir(), limit = 60 } = {}) {
  const cleanId = String(cascadeId || '').trim();
  if (!cleanId || !/^[a-zA-Z0-9_-]+$/.test(cleanId)) {
    return { found: false, isRunning: false, messages: [] };
  }
  const dbPath = path.join(homeDir, '.gemini', 'antigravity-cli', 'conversations', `${cleanId}.db`);
  if (!fs.existsSync(dbPath)) {
    return { found: false, isRunning: false, messages: [] };
  }
  try {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const rows = db.prepare(
        'SELECT idx, step_type, status, step_payload FROM steps ORDER BY idx DESC LIMIT ?'
      ).all(Math.max(10, Math.min(200, Number(limit) || 60)));
      const ordered = rows.reverse();
      let isRunning = false;
      const messages = [];
      for (const row of ordered) {
        if (row.status === 1 || row.status === 2) isRunning = true;
        const stepType = Number(row.step_type) || 0;
        const payloadBuf = Buffer.isBuffer(row.step_payload)
          ? row.step_payload
          : (row.step_payload instanceof Uint8Array ? Buffer.from(row.step_payload) : null);
        const extracted = extractUtf8TextFromProtoPayload(payloadBuf);
        if (extracted.length === 0) continue;
        if (stepType === 132) continue;
        const role = stepType === 14 ? 'user' : 'assistant';
        const text = extracted
          .filter((s) => !s.startsWith('{') && !s.startsWith('sessionID') && s.length > 1)
          .slice(0, 4)
          .join('\n')
          .slice(0, 2000);
        if (text) {
          messages.push({ idx: row.idx, role, text });
        }
      }
      return { found: true, isRunning, messages };
    } finally {
      db.close();
    }
  } catch {
    return { found: false, isRunning: false, messages: [] };
  }
}

function extractForkedFromSummary(raw) {
  if (!isPlainObject(raw)) return null;
  if (isPlainObject(raw.forkedFrom)) {
    const cid = typeof raw.forkedFrom.conversationId === 'string' ? raw.forkedFrom.conversationId.trim() : '';
    if (cid) {
      const rawStep = raw.forkedFrom.stepIndex;
      const stepIndex = rawStep !== null && rawStep !== undefined && Number.isFinite(Number(rawStep))
        ? Math.trunc(Number(rawStep))
        : null;
      const stepType = typeof raw.forkedFrom.stepType === 'string' && raw.forkedFrom.stepType.trim()
        ? raw.forkedFrom.stepType.trim()
        : null;
      return { conversationId: cid, stepIndex, stepType };
    }
  }
  const refs = Array.isArray(raw?.trajectory?.parentReferences)
    ? raw.trajectory.parentReferences
    : (Array.isArray(raw?.parentReferences) ? raw.parentReferences : null);
  if (Array.isArray(refs)) {
    for (const ref of refs) {
      if (!isPlainObject(ref)) continue;
      const cid = typeof ref.conversationId === 'string' ? ref.conversationId.trim() : '';
      if (!cid) continue;
      const rawStep = ref.stepIndex;
      const stepIndex = rawStep !== null && rawStep !== undefined && Number.isFinite(Number(rawStep))
        ? Math.trunc(Number(rawStep))
        : null;
      const stepType = typeof ref.stepType === 'string' && ref.stepType.trim()
        ? ref.stepType.trim()
        : null;
      return { conversationId: cid, stepIndex, stepType };
    }
  }
  return null;
}

function normalizeSessionSummary(cascadeId, raw) {
  const item = isPlainObject(raw) ? raw : {};
  const cleanId = String(cascadeId || item.cascadeId || item.id || '').trim();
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

  const annTitle = typeof item.annotations?.title === 'string' ? item.annotations.title.trim() : '';
  const rawTitle = typeof item.title === 'string' ? item.title.trim() : '';
  const rawSummary = typeof item.summary === 'string' ? item.summary.trim() : '';
  const resolvedTitle = [annTitle, rawTitle, rawSummary].find((cand) => !isPlaceholderSessionTitle(cand, cleanId)) || '';
  const resolvedSummary = !isPlaceholderSessionTitle(rawSummary, cleanId) ? rawSummary : resolvedTitle;

  const trajectoryType = typeof item.trajectoryType === 'string' && item.trajectoryType.trim()
    ? item.trajectoryType.trim()
    : null;
  const source = typeof item.source === 'string' && item.source.trim()
    ? item.source.trim()
    : null;
  const rootConversationId = typeof item.rootConversationId === 'string' && item.rootConversationId.trim()
    ? item.rootConversationId.trim()
    : null;
  const parentConversationId = (typeof item.parentConversationId === 'string' && item.parentConversationId.trim())
    ? item.parentConversationId.trim()
    : (rootConversationId && rootConversationId !== cleanId ? rootConversationId : null);
  const tags = Array.isArray(item.tags)
    ? item.tags.map((tag) => String(tag || '').trim()).filter(Boolean)
    : [];
  const isSideQuestion = Boolean(
    item.isSideQuestion
    || (trajectoryType && SIDE_CHANNEL_TRAJECTORY_TYPE_RE.test(trajectoryType))
    || tags.some((tag) => SIDE_CHANNEL_TAG_RE.test(tag))
  );
  const lastUserInputTime = item.lastUserInputTime || item.last_user_input_time || null;
  const forkedFrom = extractForkedFromSummary(item);

  return {
    cascadeId: cleanId,
    title: resolvedTitle,
    summary: resolvedSummary,
    hasTitle: Boolean(resolvedTitle),
    status,
    notFullyIdle,
    isRunning,
    needsAttention,
    stepCount: Number.isFinite(Number(item.stepCount)) ? Number(item.stepCount) : 0,
    createdTime: item.createdTime || null,
    lastModifiedTime,
    lastCompletedTime,
    ...(lastUserInputTime ? { lastUserInputTime } : {}),
    ...(forkedFrom ? { forkedFrom } : {}),
    hasExplicitUnread: Boolean(item.unread || item.hasUnread),
    workspaceUri: workspaceUri || null,
    workspaces,
    repoName: item.repoName || firstWs?.repository?.computedName || null,
    branchName: item.branchName || firstWs?.branchName || null,
    parentConversationId,
    rootConversationId,
    nestingDepth: Number.isFinite(Number(item.nestingDepth)) ? Number(item.nestingDepth) : (parentConversationId ? 1 : 0),
    agentName: item.agentName || null,
    trajectoryType,
    source,
    isCli: Boolean(item.isCli || /(?:^|_)CLI$/i.test(String(source || '')) || String(item.nativeProjectId || item.projectId || '').trim().toLowerCase() === 'default-cli-project'),
    killed: Boolean(item.killed),
    tags,
    isSideQuestion,
    isSubagent: Boolean(item.isSubagent || parentConversationId || isSideQuestion)
  };
}

/** @param {import('../../agy-daddy-host/sdk/index.d.ts').AgyHostApi} host */
async function activate(host) {
  if (activeRuntime) {
    await deactivate();
  }

  const workspaceOrg = resolveWorkspaceOrg(host);
  const hostAny = /** @type {any} */ (host);
  const worktreeDiscovery = hostAny?.workspaceOrg?.worktreeDiscovery
    || workspaceOrg.createWorktreeDiscoveryService();

  let latestSessions = [];
  let latestSideQuestions = [];
  let latestEnrichedSessions = [];
  let latestEnrichedProjects = [];
  let hasLoadedRpcSessions = false;
  let lastRpcIncludeArchived = false;
  let lastRpcIncludeCli = null;
  let lastRpcIncludeWorktreeSwarm = null;
  let lastSettingIncludeCli = Boolean(host?.settings?.get?.()?.includeCliSessions);
  let lastSettingShowWorktreeSwarm = host?.settings?.get?.()?.showWorktreeSwarmWorkers !== false;
  let lastSettingAutoNameWorktrees = Boolean(host?.settings?.get?.()?.autoNameWorktrees);
  let lastEffectiveAutoNameWorktrees = lastSettingAutoNameWorktrees;
  const autoNameInFlight = new Set();
  const autoNameQueue = new Map(); // worktreeId -> { wt, wtSessions, sig }
  const autoNameCooldownUntil = new Map();
  let autoNameActiveCount = 0;
  let autoNameDisposed = false;
  let lastBootstrapCliTrustedSignature = null;
  const readCliTrustedFilterLists = (vals) => ({
    allowlist: parsePathFilterList(vals?.cliTrustedProjectsAllowlist),
    blocklist: parsePathFilterList(vals?.cliTrustedProjectsBlocklist)
  });
  const makeCliTrustedSignature = (include, lists) => JSON.stringify([Boolean(include), lists.allowlist, lists.blocklist]);
  let lastSettingCliTrustedSignature = (() => {
    const vals = host?.settings?.get?.() || {};
    return makeCliTrustedSignature(vals.includeCliTrustedProjects, readCliTrustedFilterLists(vals));
  })();
  let cachedPcWebUrl = null;
  let hasLoadedPcWebUrl = false;
  let cachedHostWindowWorkspace = null;
  let conversationServiceSupported = null; // null=unknown, true/false
  let autoArchiveTimer = null;
  let autoArchiveInFlight = null;
  let lastAutoArchiveRunAt = 0;
  const AUTO_ARCHIVE_INTERVAL_MS = 5 * 60 * 1000;
  const AUTO_ARCHIVE_BOOTSTRAP_THROTTLE_MS = 60 * 1000;
  const BG_UNKNOWN_WORKTREE_RETRY_MS = 10_000;
  const bgWorktreeProbeAt = new Map();
  const recentlyCreatedSessions = new Map(); // cascadeId -> { createdAtMs, session }
  const disposers = [];
  disposers.push(() => bgWorktreeProbeAt.clear());
  disposers.push(() => {
    autoNameDisposed = true;
    autoNameInFlight.clear();
    autoNameQueue.clear();
    autoNameCooldownUntil.clear();
  });
  let latestWorktreeSessionsSnapshot = null;
  let syncingExposureFromHost = false;
  let syncingExposureToHost = false;
  let lastSyncedExposureSig = JSON.stringify(normalizeWorktreeExposureSettings(host?.settings?.get?.() || {}));
  let worktreeSessionsEmitTimer = null;
  disposers.push(() => {
    if (worktreeSessionsEmitTimer) {
      clearTimeout(worktreeSessionsEmitTimer);
      worktreeSessionsEmitTimer = null;
    }
  });
  const ACTIVITY_STORAGE_KEY = 'sidebar.sessionActivity@1';
  const sessionCompletionMap = new Map();
  const sessionReadMap = new Map();
  const bootstrappedAtMs = Date.now();

  try {
    const storageAny = /** @type {any} */ (host?.storage);
    const savedActivity = await Promise.resolve(storageAny?.get?.(ACTIVITY_STORAGE_KEY));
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
    const storageAny = /** @type {any} */ (host?.storage);
    if (typeof storageAny?.set !== 'function') return;
    try {
      void Promise.resolve(storageAny.set(ACTIVITY_STORAGE_KEY, {
        completion: Object.fromEntries(sessionCompletionMap),
        read: Object.fromEntries(sessionReadMap)
      })).catch(() => {});
    } catch {}
  }

  let externalOrgDirty = false;

  function syncLatestSessionsWithOrg(org, summary = null) {
    if (!isPlainObject(org)) return;
    const archivedMap = isPlainObject(org.archivedSessions) ? org.archivedSessions : {};
    const deletedMap = isPlainObject(org.deletedSessions) ? org.deletedSessions : {};
    const lastMut = isPlainObject(summary?.lastMutation) ? summary.lastMutation : null;
    const deletedIdSet = new Set(Object.keys(deletedMap));
    if (lastMut?.type === 'session.deleted' && typeof lastMut.cascadeId === 'string' && lastMut.cascadeId.trim()) {
      deletedIdSet.add(lastMut.cascadeId.trim());
    }
    if (deletedIdSet.size > 0) {
      for (const cid of deletedIdSet) {
        recentlyCreatedSessions.delete(cid);
      }
      latestSessions = latestSessions.filter((s) => !s?.cascadeId || !deletedIdSet.has(s.cascadeId));
      latestEnrichedSessions = latestEnrichedSessions.filter((s) => !s?.cascadeId || !deletedIdSet.has(s.cascadeId));
    }
    if (lastMut?.type === 'session.archived' && typeof lastMut.cascadeId === 'string' && lastMut.cascadeId.trim()) {
      recentlyCreatedSessions.delete(lastMut.cascadeId.trim());
    }
    for (const s of latestSessions) {
      if (!s?.cascadeId) continue;
      if (archivedMap[s.cascadeId]) {
        s.nativeArchived = true;
        s.nativePinned = false;
      } else if (s.nativeArchived) {
        s.nativeArchived = false;
      }
    }
    for (const s of latestEnrichedSessions) {
      if (!s?.cascadeId) continue;
      if (archivedMap[s.cascadeId]) {
        s.archived = true;
        s.pinned = false;
      } else if (s.archived) {
        s.archived = false;
      }
    }
  }

  function publishReadStateToHost() {
    if (typeof host?.state?.set !== 'function') return;
    const sessions = {};
    for (const [cid, entry] of sessionReadMap.entries()) {
      if (!isPlainObject(entry)) continue;
      sessions[cid] = {
        ...(entry.lastReadAt ? { lastReadAt: entry.lastReadAt } : {}),
        lastReadStepCount: Number.isFinite(Number(entry.lastReadStepCount)) ? Number(entry.lastReadStepCount) : 0,
        ...(entry.forceUnread !== undefined ? { forceUnread: Boolean(entry.forceUnread) } : {}),
        ...(entry.updatedAt ? { updatedAt: entry.updatedAt } : {})
      };
    }
    host.state.set('state:session.readState@1', {
      ok: true,
      sessions
    });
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
    onExternalOrgChanged: (org, summary) => {
      externalOrgDirty = true;
      syncLatestSessionsWithOrg(org, summary);
      if (typeof host?.events?.emit === 'function') {
        host.events.emit('sidebar:org-updated@1', {
          ...summary,
          external: true,
          ...(isPlainObject(summary?.lastMutation) ? { forceSessionSync: true } : {})
        });
      }
    }
  });

  function resolveDefaultWorktreeRoot() {
    const rawWtBase = String(host?.settings?.get?.()?.worktreeBasePath || '').trim();
    if (rawWtBase) {
      const check = validateWorktreeBasePath(rawWtBase, workspaceOrg);
      if (check.ok && !check.isDefault && !check.isRelative && check.normalized) {
        return check.normalized;
      }
    }
    const persisted = sessionOrgCore.loadPersistedOrg();
    return persisted.defaultSessionPath || path.join(os.homedir(), 'antigravity-workspace');
  }

  const remoteOpts = isPlainObject(hostAny?.remoteProjectOptions) ? hostAny.remoteProjectOptions : {};
  const remoteProvisioner = createRemoteProjectProvisioner({
    workspaceOrg,
    getDefaultWorktreeRoot: () => resolveDefaultWorktreeRoot(),
    spawnFn: remoteOpts.spawnFn,
    gdriveScanRoots: remoteOpts.gdriveScanRoots,
    execTimeoutMs: remoteOpts.execTimeoutMs,
    preflightTimeoutMs: remoteOpts.preflightTimeoutMs,
    checkDuplicateProjectFn: (targetDir) => {
      const targetKey = workspaceOrg.canonicalKey(targetDir);
      if (!targetKey) return null;
      const orgNow = sessionOrgCore.loadPersistedOrg();
      return (orgNow.projects || []).find(
        (p) => p?.rootPath && workspaceOrg.canonicalKey(p.rootPath) === targetKey
      ) || null;
    },
    createProjectFn: async (payload) => {
      const res = sessionOrgCore.mutateProject({
        action: 'create',
        name: payload.name,
        rootPath: payload.rootPath,
        workspaceUri: workspaceOrg.pathToFileUri(payload.rootPath) || '',
        groupId: payload.groupId || null,
        ...(payload.source ? { source: payload.source } : {}),
        ...(payload.remote ? { remote: payload.remote } : {})
      });
      if (res?.ok && worktreeDiscovery?.warmRoots) {
        try {
          await worktreeDiscovery.warmRoots([payload.rootPath], { refresh: true, softTimeoutMs: 400 });
        } catch {}
      }
      return res;
    },
    onJobUpdated: (job) => {
      if (typeof host?.events?.emit === 'function') {
        host.events.emit('sidebar:remote-project-job@1', job);
      }
    }
  });
  disposers.push(() => remoteProvisioner.dispose());

  if (typeof host?.state?.subscribe === 'function') {
    const stopStateSub = host.state.subscribe('state:session.org@1', (val, /** @type {any} */ meta) => {
      if (meta?.publisher === PLUGIN_ID) return;
      sessionOrgCore.syncFromExternalSignal(val);
    });
    if (typeof stopStateSub === 'function') disposers.push(stopStateSub);

    const stopReadSub = host.state.subscribe('state:session.readState@1', (/** @type {any} */ val, /** @type {any} */ meta) => {
      if (meta?.publisher === PLUGIN_ID) return;
      const incomingMap = isPlainObject(val?.sessions)
        ? val.sessions
        : (isPlainObject(val?.sessionReadState) ? val.sessionReadState : (isPlainObject(val) ? val : null));
      if (!incomingMap) return;
      let changed = false;
      for (const [cid, rawEntry] of Object.entries(incomingMap)) {
        if (!cid || !isPlainObject(rawEntry)) continue;
        const prev = sessionReadMap.get(cid) || null;
        const prevUpdatedMs = toTimestampMs(prev?.updatedAt || prev?.lastReadAt);
        const incUpdatedMs = toTimestampMs(rawEntry.updatedAt || rawEntry.lastReadAt);
        const nextForceUnread = typeof rawEntry.forceUnread === 'boolean'
          ? (incUpdatedMs >= prevUpdatedMs ? rawEntry.forceUnread : Boolean(prev?.forceUnread))
          : (incUpdatedMs > prevUpdatedMs ? false : Boolean(prev?.forceUnread));
        const nextReadAt = toTimestampMs(rawEntry.lastReadAt) >= toTimestampMs(prev?.lastReadAt)
          ? (rawEntry.lastReadAt || prev?.lastReadAt || null)
          : (prev?.lastReadAt || null);
        const nextStep = Math.max(
          Number.isFinite(Number(prev?.lastReadStepCount)) ? Number(prev.lastReadStepCount) : 0,
          Number.isFinite(Number(rawEntry.lastReadStepCount)) ? Number(rawEntry.lastReadStepCount) : 0
        );
        const nextUpdatedAt = incUpdatedMs >= prevUpdatedMs
          ? (rawEntry.updatedAt || rawEntry.lastReadAt || prev?.updatedAt || new Date().toISOString())
          : (prev?.updatedAt || null);
        if (
          !prev
          || prev.lastReadAt !== nextReadAt
          || prev.lastReadStepCount !== nextStep
          || Boolean(prev.forceUnread) !== Boolean(nextForceUnread)
        ) {
          sessionReadMap.set(cid, {
            lastReadAt: nextReadAt,
            lastReadStepCount: nextStep,
            forceUnread: nextForceUnread,
            ...(nextUpdatedAt ? { updatedAt: nextUpdatedAt } : {})
          });
          const matched = latestSessions.find((s) => s.cascadeId === cid);
          if (matched && !matched.isRunning) {
            matched.unread = nextForceUnread;
          }
          changed = true;
        }
      }
      if (changed) {
        persistActivityState();
        if (typeof host?.events?.emit === 'function') {
          host.events.emit('sidebar:org-updated@1', {
            revision: sessionOrgCore.loadPersistedOrg().revision,
            forceSessionSync: true
          });
        }
      }
    });
    if (typeof stopReadSub === 'function') disposers.push(stopReadSub);
  }

  if (typeof host?.events?.on === 'function') {
    const stopRenameSub = host.events.on('session:renamed@1', (/** @type {any} */ payload) => {
      if (!isPlainObject(payload) || payload.publisher === PLUGIN_ID) return;
      const cid = String(payload.cascadeId || '').trim();
      const title = String(payload.title || '').trim();
      if (!cid || !title) return;
      const matched = latestSessions.find((s) => s.cascadeId === cid);
      if (matched) {
        matched.title = title;
        matched.hasTitle = true;
      }
      externalOrgDirty = true;
      if (typeof host?.events?.emit === 'function') {
        host.events.emit('sidebar:org-updated@1', {
          revision: sessionOrgCore.loadPersistedOrg().revision,
          forceSessionSync: true
        });
      }
    });
    if (typeof stopRenameSub === 'function') disposers.push(stopRenameSub);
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

  /** @param {string} [sessionLocale] */
  async function getCachedModelCatalog(sessionLocale = DEFAULT_METADATA.locale) {
    if (!host?.rpc || typeof host.rpc.call !== 'function') {
      return { entries: [], defaultAgentModelId: '', defaultOverrideModel: '' };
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
    return catalog || { entries: [], defaultAgentModelId: '', defaultOverrideModel: '' };
  }

  /** @param {{ explicitModelId?: string; modelLabel?: string; sessionLocale?: string }} [opts] */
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

    const catalog = await getCachedModelCatalog(sessionLocale);
    return resolveModelFromCatalog(catalog, {
      explicitModelId: explicit,
      modelLabel: label
    });
  }

  async function runWorktreeAutoNameJob(wt, wtSessions, sig) {
    if (autoNameDisposed || !host?.rpc || typeof host.rpc.call !== 'function') return;
    const wtId = wt.worktreeId;
    if (autoNameInFlight.has(wtId)) return;
    autoNameInFlight.add(wtId);
    autoNameActiveCount += 1;
    try {
      const locale = resolveNodeLocale({}, host);
      const catalog = await getCachedModelCatalog(locale);
      const candidateModels = selectFastAutoNameModels(catalog).slice(0, 2);
      const prompt = buildWorktreeAutoNamePrompt({ wt, wtSessions, locale });
      let generated = '';
      for (const modelEnum of candidateModels) {
        if (autoNameDisposed) return;
        try {
          /** @type {any} */
          const resp = await host.rpc.call(
            'GetModelResponse',
            { prompt, model: modelEnum },
            { timeoutMs: AUTO_NAME_RPC_TIMEOUT_MS, retryOnTimeout: false }
          );
          const rawText = resp?.response ?? resp?.text ?? '';
          const cleaned = cleanAutoWorktreeName(rawText);
          if (cleaned) {
            generated = cleaned;
            break;
          }
        } catch {
          // Try next candidate model
        }
      }
      if (autoNameDisposed) return;
      if (!generated) {
        autoNameCooldownUntil.set(wtId, Date.now() + AUTO_NAME_FAILURE_COOLDOWN_MS);
        return;
      }
      const res = sessionOrgCore.renameWorktree(wtId, {
        name: generated,
        source: 'auto',
        signature: sig
      });
      if (res?.ok && !res.skipped) {
        autoNameCooldownUntil.delete(wtId);
        try {
          host?.events?.emit?.('sidebar:org-updated@1', {
            revision: res.revision,
            reason: 'worktree-auto-named',
            worktreeId: wtId
          });
        } catch {}
      }
    } finally {
      autoNameInFlight.delete(wtId);
      autoNameActiveCount = Math.max(0, autoNameActiveCount - 1);
      drainWorktreeAutoNameQueue();
    }
  }

  function drainWorktreeAutoNameQueue() {
    if (autoNameDisposed || !lastEffectiveAutoNameWorktrees) {
      autoNameQueue.clear();
      return;
    }
    while (autoNameActiveCount < AUTO_NAME_MAX_CONCURRENT && autoNameQueue.size > 0) {
      const nextEntry = autoNameQueue.entries().next().value;
      if (!nextEntry) break;
      const [wtId, job] = nextEntry;
      autoNameQueue.delete(wtId);
      if (autoNameInFlight.has(wtId)) continue;
      void runWorktreeAutoNameJob(job.wt, job.wtSessions, job.sig).catch(() => {});
    }
  }

  function maybeScheduleWorktreeAutoNaming(enriched, { force = false, enabled = null } = {}) {
    if (autoNameDisposed) return;
    const isEnabled = typeof enabled === 'boolean' ? enabled : lastEffectiveAutoNameWorktrees;
    lastEffectiveAutoNameWorktrees = Boolean(isEnabled);
    if (!isEnabled) {
      autoNameQueue.clear();
      return;
    }
    if (!host?.rpc || typeof host.rpc.call !== 'function') return;
    const projects = Array.isArray(enriched?.projects) ? enriched.projects : [];
    const sessions = Array.isArray(enriched?.sessions) ? enriched.sessions : [];
    if (projects.length === 0 || sessions.length === 0) return;

    const nowMs = Date.now();
    const sessionsByWtId = new Map();
    for (const s of sessions) {
      if (!s || s.archived || !s.worktreeId) continue;
      const title = String(s.title || s.summary || '').trim();
      const agent = String(s.agentName || '').trim();
      const hasMeaningful = Boolean((title && !isPlaceholderSessionTitle(title, s.cascadeId)) || agent);
      if (!hasMeaningful) continue;
      if (!sessionsByWtId.has(s.worktreeId)) sessionsByWtId.set(s.worktreeId, []);
      sessionsByWtId.get(s.worktreeId).push(s);
    }

    for (const proj of projects) {
      if (!proj || proj.archived || !Array.isArray(proj.worktrees)) continue;
      for (const wt of proj.worktrees) {
        if (!wt || !wt.worktreeId || wt.isMain || wt.bare || wt.archived || wt.exists === false || wt.status === 'missing') {
          continue;
        }
        if (wt.customNameSource === 'manual') continue;
        const wtSessions = sessionsByWtId.get(wt.worktreeId);
        if (!wtSessions || wtSessions.length === 0) continue;
        const sig = buildWorktreeAutoNameSignature(wt, wtSessions);
        if (!force && wt.customName && wt.customNameSource === 'auto' && wt.customNameSignature === sig) {
          continue;
        }
        if (autoNameInFlight.has(wt.worktreeId)) continue;
        if (!force && (autoNameCooldownUntil.get(wt.worktreeId) || 0) > nowMs) continue;
        autoNameQueue.set(wt.worktreeId, { wt, wtSessions, sig });
      }
    }
    drainWorktreeAutoNameQueue();
  }

  function isConversationNotFoundError(msg) {
    return /"code"\s*:\s*"not_found"|\bnot_found\b|(?:conversation|trajectory)\b[^\n]*\bnot found\b/i.test(String(msg || ''));
  }

  function isConversationServiceUnsupportedError(msg) {
    const s = String(msg || '');
    if (isConversationNotFoundError(s)) return false;
    return /RPC_METHOD_BLOCKED|Unknown RPC|"code"\s*:\s*"unimplemented"|\bunimplemented\b|404 page not found|HTTP 404(?:\s*:\s*404 page not found)?$/i.test(s);
  }

  async function callConversationServiceDetailed(method, payload = {}, opts = {}) {
    if (!host?.rpc || typeof host.rpc.call !== 'function') {
      return { ok: false, data: null, unsupported: true, notFound: false, errorMessage: 'RPC_UNAVAILABLE' };
    }
    if (conversationServiceSupported === false) {
      return { ok: false, data: null, unsupported: true, notFound: false, errorMessage: 'CONVERSATION_SERVICE_UNSUPPORTED' };
    }
    try {
      const res = await /** @type {any} */ (host.rpc).call(`product.v1.ConversationService/${method}`, payload, opts);
      if (res && typeof res === 'object') {
        conversationServiceSupported = true;
        return { ok: true, data: res, unsupported: false, notFound: false, errorMessage: '' };
      }
      return { ok: false, data: null, unsupported: false, notFound: false, errorMessage: 'INVALID_RPC_RESPONSE' };
    } catch (err) {
      const msg = String(err?.message || '');
      const notFound = isConversationNotFoundError(msg);
      const unsupported = isConversationServiceUnsupportedError(msg);
      if (unsupported) {
        conversationServiceSupported = false;
      } else if (notFound) {
        conversationServiceSupported = true;
      }
      return { ok: false, data: null, unsupported, notFound, errorMessage: msg };
    }
  }

  async function callConversationService(method, payload = {}, opts = {}) {
    const res = await callConversationServiceDetailed(method, payload, opts);
    return res.ok ? res.data : null;
  }

  async function listNativeConversations({ includeArchived = false } = {}) {
    if (!host?.rpc || typeof host.rpc.call !== 'function') return null;
    if (conversationServiceSupported === false) return null;
    const all = [];
    const seen = new Set();
    let pageToken = '';
    const maxPages = 5;
    for (let page = 0; page < maxPages; page += 1) {
      /** @type {any} */
      const resp = await callConversationService('ListConversations', {
        pageSize: 100,
        includeArchived: Boolean(includeArchived),
        ...(pageToken ? { pageToken } : {})
      }, { timeoutMs: 8000 });
      if (!resp || !Array.isArray(resp.conversations)) {
        return page === 0 ? null : all;
      }
      for (const conv of resp.conversations) {
        const id = String(conv?.id || '').trim();
        if (!id || seen.has(id)) continue;
        seen.add(id);
        all.push(conv);
      }
      if (!resp.nextPageToken || resp.conversations.length === 0) break;
      pageToken = String(resp.nextPageToken);
    }
    return all;
  }

  function mergeNativeConversationWithTrajectory(conv, traj) {
    const cid = String(conv?.id || traj?.cascadeId || '').trim();
    const runState = String(conv?.state?.runState || '').trim();
    const nativeRunning = runState === 'RUN_STATE_RUNNING' || runState === 'RUN_STATE_CANCELLING';
    const isRunning = Boolean(nativeRunning || traj?.isRunning);
    const status = nativeRunning
      ? 'CASCADE_RUN_STATUS_RUNNING'
      : (traj?.status || 'CASCADE_RUN_STATUS_IDLE');
    const annTitle = typeof conv?.annotations?.title === 'string' ? conv.annotations.title.trim() : '';
    const stateSummary = typeof conv?.state?.summary === 'string' ? conv.state.summary.trim() : '';
    const resolvedTitle = [annTitle, traj?.title, traj?.summary, stateSummary]
      .find((cand) => !isPlaceholderSessionTitle(cand, cid)) || '';
    const resolvedSummary = [stateSummary, traj?.summary, resolvedTitle]
      .find((cand) => !isPlaceholderSessionTitle(cand, cid)) || resolvedTitle;
    const nativeProjectId = typeof conv?.metadata?.projectId === 'string' && conv.metadata.projectId.trim()
      ? conv.metadata.projectId.trim()
      : null;
    const nativeGroupId = typeof conv?.annotations?.conversationGroupId === 'string' && conv.annotations.conversationGroupId.trim()
      ? conv.annotations.conversationGroupId.trim()
      : null;
    const rootConversationId = (typeof conv?.metadata?.rootConversationId === 'string' && conv.metadata.rootConversationId.trim())
      ? conv.metadata.rootConversationId.trim()
      : (traj?.rootConversationId || null);
    const parentConversationId = (typeof conv?.metadata?.parentConversationId === 'string' && conv.metadata.parentConversationId.trim())
      ? conv.metadata.parentConversationId.trim()
      : (traj?.parentConversationId || (rootConversationId && rootConversationId !== cid ? rootConversationId : null));
    const createdTime = conv?.metadata?.createTime || traj?.createdTime || null;
    // Prefer actual Cascade trajectory modification time over ConversationService metadata updateTime
    // so non-reply actions (pin/rename/view/annotation sync) do not reset the session timestamp to "just now".
    const lastModifiedTime = traj?.lastModifiedTime || conv?.state?.updateTime || createdTime || null;

    const trajectoryType = traj?.trajectoryType || null;
    const source = traj?.source || null;
    const tags = Array.from(new Set([
      ...(Array.isArray(conv?.metadata?.tags) ? conv.metadata.tags : []),
      ...(Array.isArray(traj?.tags) ? traj.tags : [])
    ].map((tag) => String(tag || '').trim()).filter(Boolean)));
    const isSideQuestion = Boolean(
      traj?.isSideQuestion
      || (trajectoryType && SIDE_CHANNEL_TRAJECTORY_TYPE_RE.test(trajectoryType))
      || tags.some((tag) => SIDE_CHANNEL_TAG_RE.test(tag))
    );

    return {
      cascadeId: cid,
      title: resolvedTitle,
      summary: resolvedSummary,
      hasTitle: Boolean(resolvedTitle),
      status,
      notFullyIdle: Boolean(traj?.notFullyIdle || nativeRunning),
      isRunning,
      needsAttention: Boolean(traj?.needsAttention),
      stepCount: Number.isFinite(Number(traj?.stepCount)) ? Number(traj.stepCount) : 0,
      createdTime,
      lastModifiedTime,
      lastCompletedTime: traj?.lastCompletedTime || null,
      ...(traj?.lastUserInputTime ? { lastUserInputTime: traj.lastUserInputTime } : {}),
      ...(extractForkedFromSummary(traj) || extractForkedFromSummary(conv)
        ? { forkedFrom: extractForkedFromSummary(traj) || extractForkedFromSummary(conv) }
        : {}),
      hasExplicitUnread: Boolean(traj?.hasExplicitUnread),
      workspaceUri: traj?.workspaceUri || null,
      workspaces: Array.isArray(traj?.workspaces) ? traj.workspaces : [],
      repoName: traj?.repoName || null,
      branchName: traj?.branchName || null,
      parentConversationId,
      rootConversationId,
      nestingDepth: Number.isFinite(Number(traj?.nestingDepth)) ? Number(traj.nestingDepth) : (parentConversationId ? 1 : 0),
      agentName: traj?.agentName || null,
      trajectoryType,
      source,
      isCli: Boolean(traj?.isCli || /(?:^|_)CLI$/i.test(String(source || '')) || String(nativeProjectId || '').trim().toLowerCase() === 'default-cli-project'),
      killed: Boolean(traj?.killed),
      tags,
      isSideQuestion,
      isSubagent: Boolean(traj?.isSubagent || parentConversationId || isSideQuestion),
      nativeProjectId,
      environmentId: conv?.metadata?.environmentId || null,
      nativeGroupId,
      nativePinned: Boolean(conv?.annotations?.pinned),
      nativeArchived: Boolean(conv?.annotations?.archived),
      nativeStarred: Boolean(conv?.annotations?.starred),
      fromConversationService: true
    };
  }

  async function fetchRpcSessions({
    includeArchived = false,
    includeCliSessions = false,
    includeWorktreeSwarmWorkers = false
  } = {}) {
    if (!host?.rpc || typeof host.rpc.call !== 'function') {
      return { rpcAvailable: false, sessions: [] };
    }
    try {
      const [trajOutcome, nativeConvs] = await Promise.all([
        host.rpc.call('GetAllCascadeTrajectories', {}).then(
          (value) => ({ ok: true, value }),
          () => ({ ok: false, value: null })
        ),
        listNativeConversations({ includeArchived }).catch(() => null)
      ]);
      const trajResp = trajOutcome.ok ? trajOutcome.value : null;
      const summaries = isPlainObject(trajResp?.trajectorySummaries) ? trajResp.trajectorySummaries : {};
      const trajSessions = Object.entries(summaries)
        .map(([cid, item]) => normalizeSessionSummary(cid, item))
        .filter((s) => Boolean(s.cascadeId));

      if (!trajOutcome.ok && !Array.isArray(nativeConvs)) {
        return { rpcAvailable: false, sessions: [] };
      }

      const nowMs = Date.now();
      for (const [rcid, entry] of recentlyCreatedSessions.entries()) {
        if (!entry || (nowMs - entry.createdAtMs) > 30_000) {
          recentlyCreatedSessions.delete(rcid);
        }
      }

      let baseSessions;
      if (Array.isArray(nativeConvs)) {
        const trajById = new Map(trajSessions.map((t) => [t.cascadeId, t]));
        const seenIds = new Set();
        baseSessions = [];
        for (const conv of nativeConvs) {
          const cid = String(conv?.id || '').trim();
          if (!cid || seenIds.has(cid)) continue;
          seenIds.add(cid);
          baseSessions.push(mergeNativeConversationWithTrajectory(conv, trajById.get(cid) || null));
        }
        // Keep brand-new sessions created in this sidebar for up to 30s until indexed in ListConversations
        for (const [rcid, entry] of recentlyCreatedSessions.entries()) {
          if (seenIds.has(rcid)) continue;
          seenIds.add(rcid);
          const traj = trajById.get(rcid) || null;
          baseSessions.push(traj
            ? { ...entry.session, ...traj, nativeProjectId: entry.session.nativeProjectId || null, recentlyCreated: true }
            : { ...entry.session, recentlyCreated: true });
        }
        if (includeCliSessions) {
          for (const traj of trajSessions) {
            if (!traj?.cascadeId || seenIds.has(traj.cascadeId)) continue;
            if (!traj.isCli || traj.isSubagent || traj.isSideQuestion) continue;
            seenIds.add(traj.cascadeId);
            baseSessions.push(traj);
          }
        }
        if (includeWorktreeSwarmWorkers) {
          const isCandidate = typeof workspaceOrg.isSwarmWorkerCandidate === 'function'
            ? workspaceOrg.isSwarmWorkerCandidate
            : (t) => Boolean(t && !t.isSideQuestion && !t.isCli && t.parentConversationId && t.agentName && !(t.killed && !t.isRunning));
          for (const traj of trajSessions) {
            if (!traj?.cascadeId || seenIds.has(traj.cascadeId)) continue;
            if (!isCandidate(traj)) continue;
            seenIds.add(traj.cascadeId);
            baseSessions.push(traj);
          }
        }
      } else {
        baseSessions = trajSessions;
      }

      let activityDirty = false;
      const isSwarmCandidate = typeof workspaceOrg.isSwarmWorkerCandidate === 'function'
        ? workspaceOrg.isSwarmWorkerCandidate
        : (t) => Boolean(t && !t.isSideQuestion && !t.isCli && t.parentConversationId && t.agentName && !(t.killed && !t.isRunning));
      const sessions = baseSessions
        .filter((s) => Boolean(s.cascadeId))
        .map((s) => {
          if (s.isSideQuestion || (s.isSubagent && !(includeWorktreeSwarmWorkers && isSwarmCandidate(s)))) {
            return {
              ...s,
              unread: false
            };
          }
          const prev = sessionCompletionMap.get(s.cascadeId) || null;
          let justFinished = false;
          let nextEntry = prev;
          const prevCompletedMs = toTimestampMs(prev?.lastCompletedAt);
          const rpcCompletedMs = toTimestampMs(s.lastCompletedTime);

          if (prev?.wasRunning && !s.isRunning) {
            const completedAt = (rpcCompletedMs > 0 && rpcCompletedMs > prevCompletedMs)
              ? s.lastCompletedTime
              : (s.lastModifiedTime || s.lastCompletedTime || new Date().toISOString());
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
                lastCompletedAt: prev?.lastCompletedAt || null,
                lastCompletedStepCount: prev?.lastCompletedStepCount ?? s.stepCount,
                wasRunning: true
              };
              sessionCompletionMap.set(s.cascadeId, nextEntry);
              activityDirty = true;
            }
          } else if (rpcCompletedMs > 0 && rpcCompletedMs > prevCompletedMs) {
            nextEntry = {
              lastCompletedAt: s.lastCompletedTime,
              lastCompletedStepCount: Math.max(prev?.lastCompletedStepCount || 0, s.stepCount),
              wasRunning: false
            };
            sessionCompletionMap.set(s.cascadeId, nextEntry);
            activityDirty = true;
          } else if (!prev) {
            const baselineCompletedAt = s.lastCompletedTime || (s.stepCount > 0 ? s.lastModifiedTime : null) || null;
            if (baselineCompletedAt) {
              nextEntry = {
                lastCompletedAt: baselineCompletedAt,
                lastCompletedStepCount: s.stepCount,
                wasRunning: false
              };
              sessionCompletionMap.set(s.cascadeId, nextEntry);
              activityDirty = true;
            }
          } else if (s.stepCount > (prev.lastCompletedStepCount || 0)) {
            const completedAt = (rpcCompletedMs > 0 && rpcCompletedMs > prevCompletedMs)
              ? s.lastCompletedTime
              : (s.lastModifiedTime || prev.lastCompletedAt || new Date().toISOString());
            nextEntry = {
              lastCompletedAt: completedAt,
              lastCompletedStepCount: s.stepCount,
              wasRunning: false
            };
            sessionCompletionMap.set(s.cascadeId, nextEntry);
            activityDirty = true;
          }

          const lastCompletedTime = s.isRunning
            ? (nextEntry?.lastCompletedAt || null)
            : (nextEntry?.lastCompletedAt || s.lastCompletedTime || null);
          const effectiveCompletedMs = Math.max(toTimestampMs(lastCompletedTime), toTimestampMs(s.lastModifiedTime));
          const readEntry = sessionReadMap.get(s.cascadeId);
          let unread = false;
          if (!s.isRunning) {
            if (readEntry?.forceUnread) {
              unread = true;
            } else if (readEntry) {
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
      const sideQuestions = baseSessions
        .filter((s) => Boolean(s?.cascadeId && s.isSideQuestion && s.parentConversationId))
        .map((s) => ({
          cascadeId: s.cascadeId,
          parentConversationId: s.parentConversationId,
          title: s.title || s.summary || '',
          status: s.status || 'CASCADE_RUN_STATUS_IDLE',
          isRunning: Boolean(s.isRunning),
          isCancelled: /CANCELLED|ABORTED/i.test(String(s.status || '')),
          stepCount: Number.isFinite(Number(s.stepCount)) ? Number(s.stepCount) : 0,
          lastCompletedTime: s.lastCompletedTime || null,
          lastModifiedTime: s.lastModifiedTime || null,
          createdTime: s.createdTime || null,
          hasExplicitUnread: Boolean(s.hasExplicitUnread)
        }));
      latestSessions = sessions;
      latestSideQuestions = sideQuestions;
      hasLoadedRpcSessions = true;
      lastRpcIncludeArchived = Boolean(includeArchived);
      lastRpcIncludeCli = Boolean(includeCliSessions);
      lastRpcIncludeWorktreeSwarm = Boolean(includeWorktreeSwarmWorkers);
      return { rpcAvailable: true, sessions, sideQuestions };
    } catch {
      return { rpcAvailable: false, sessions: [], sideQuestions: [] };
    }
  }

  function isCliSessionAllowed(session, filterRules) {
    if (!session?.isCli) return true;
    const allowRules = filterRules?.allowRules || [];
    const blockRules = filterRules?.blockRules || [];
    if (allowRules.length === 0 && blockRules.length === 0) return true;
    const candidates = [];
    const pushCand = (raw) => {
      if (typeof raw !== 'string' || !raw.trim() || raw.includes('\0')) return;
      candidates.push(raw.trim());
      const norm = workspaceOrg.normalizeUriToPath?.(raw) || workspaceOrg.normalizeLocalPath?.(raw);
      if (norm) candidates.push(norm);
    };
    if (session.workspaceUri) pushCand(session.workspaceUri);
    if (Array.isArray(session.workspaces)) {
      for (const ws of session.workspaces) {
        pushCand(ws?.workspaceFolderAbsoluteUri || ws?.workspaceUri);
      }
    }
    if (candidates.length === 0) return allowRules.length === 0;
    const matchOpts = { workspaceOrg };
    if (blockRules.length > 0 && matchesPathFilterRules(blockRules, candidates, matchOpts)) {
      return false;
    }
    if (allowRules.length > 0) {
      return matchesPathFilterRules(allowRules, candidates, matchOpts);
    }
    return true;
  }

  function collectAllowedRoots(persistedOrg, rpcSessions = [], { includeCliTrustedProjects = false, cliFilterRules = null } = {}) {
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
      if (!includeCliTrustedProjects && proj?.source === 'cli-trusted') continue;
      pushSeed(proj.rootPath || proj.uri);
    }
    if (includeCliTrustedProjects) {
      for (const proj of (persistedOrg?.cliTrustedProjects || [])) {
        pushSeed(proj.rootPath || proj.uri);
      }
    }
    for (const s of (Array.isArray(rpcSessions) ? rpcSessions : [])) {
      if (cliFilterRules && !isCliSessionAllowed(s, cliFilterRules)) continue;
      if (s?.workspaceUri) pushSeed(s.workspaceUri);
      if (Array.isArray(s?.workspaces)) {
        for (const ws of s.workspaces) {
          pushSeed(ws?.workspaceFolderAbsoluteUri || ws?.workspaceUri);
        }
      }
    }
    return worktreeDiscovery.getAuthorizedWorktreeRoots(seeds);
  }

  function inferProjectSource(candidate = {}) {
    if (!isPlainObject(candidate)) return '';
    if (typeof candidate.source === 'string' && candidate.source.trim()) {
      return candidate.source.trim();
    }
    const cleanId = String(candidate.id || candidate.projectId || '').trim();
    const rawPath = String(candidate.rootPath || candidate.path || candidate.workspaceUri || '').trim();
    const normKey = rawPath ? workspaceOrg.canonicalKey(workspaceOrg.canonicalizePath(rawPath) || workspaceOrg.normalizeLocalPath(rawPath)) : '';
    const match = latestEnrichedProjects.find((p) => {
      if (cleanId && (p.id === cleanId || (Array.isArray(p.aliases) && p.aliases.includes(cleanId)))) {
        return true;
      }
      if (normKey && (p.rootPath || p.path || p.uri)) {
        const pKey = workspaceOrg.canonicalKey(workspaceOrg.canonicalizePath(p.rootPath || p.path || p.uri) || workspaceOrg.normalizeLocalPath(p.rootPath || p.path || p.uri));
        return Boolean(pKey && pKey === normKey);
      }
      return false;
    });
    return match?.source === 'cli-trusted' ? 'cli-trusted' : '';
  }

  async function getPcWebUrl() {
    const servicesAny = /** @type {any} */ (host?.services);
    if (!servicesAny?.has?.('web-harness')) return null;
    try {
      /** @type {any} */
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
    const includeCliSessions = typeof body.includeCliSessions === 'boolean'
      ? body.includeCliSessions
      : Boolean(host?.settings?.get?.()?.includeCliSessions);
    const showWorktreeSwarmWorkers = typeof body.showWorktreeSwarmWorkers === 'boolean'
      ? body.showWorktreeSwarmWorkers
      : (host?.settings?.get?.()?.showWorktreeSwarmWorkers !== false);
    const autoNameWorktrees = typeof body.autoNameWorktrees === 'boolean'
      ? body.autoNameWorktrees
      : Boolean(host?.settings?.get?.()?.autoNameWorktrees);
    const includeCliTrustedProjects = typeof body.includeCliTrustedProjects === 'boolean'
      ? body.includeCliTrustedProjects
      : Boolean(host?.settings?.get?.()?.includeCliTrustedProjects);
    const settingsCliFilterLists = readCliTrustedFilterLists(host?.settings?.get?.() || {});
    const cliTrustedFilterLists = {
      allowlist: (Array.isArray(body.cliTrustedProjectsAllowlist) || typeof body.cliTrustedProjectsAllowlist === 'string')
        ? parsePathFilterList(body.cliTrustedProjectsAllowlist)
        : settingsCliFilterLists.allowlist,
      blocklist: (Array.isArray(body.cliTrustedProjectsBlocklist) || typeof body.cliTrustedProjectsBlocklist === 'string')
        ? parsePathFilterList(body.cliTrustedProjectsBlocklist)
        : settingsCliFilterLists.blocklist
    };
    const cliTrustedSignature = makeCliTrustedSignature(includeCliTrustedProjects, cliTrustedFilterLists);
    const compiledCliFilterRules = {
      allowRules: compilePathFilterRules(cliTrustedFilterLists.allowlist, { workspaceOrg }),
      blockRules: compilePathFilterRules(cliTrustedFilterLists.blocklist, { workspaceOrg })
    };
    const refreshWorktrees = Boolean(body.refreshWorktrees);
    const orgOnlyRequested = Boolean(body.orgOnly);
    const skipWorktrees = (Boolean(body.skipWorktrees) || (orgOnlyRequested && externalOrgDirty)) && !refreshWorktrees;
    const orgOnly = orgOnlyRequested
      && !externalOrgDirty
      && !refreshWorktrees
      && hasLoadedRpcSessions
      && (!includeArchived || lastRpcIncludeArchived)
      && (lastRpcIncludeCli === includeCliSessions)
      && (lastRpcIncludeWorktreeSwarm === showWorktreeSwarmWorkers)
      && (lastBootstrapCliTrustedSignature === cliTrustedSignature);

    if (orgOnly) {
      syncLatestSessionsWithOrg(sessionOrgCore.loadPersistedOrg());
    }

    const rpcRes = orgOnly
      ? { rpcAvailable: true, sessions: latestSessions }
      : await fetchRpcSessions({
          includeArchived,
          includeCliSessions,
          includeWorktreeSwarmWorkers: showWorktreeSwarmWorkers
        });
    if (!orgOnly) {
      externalOrgDirty = false;
    }
    const persisted = sessionOrgCore.loadPersistedOrg();
    const cliTrustedRoots = includeCliTrustedProjects
      ? readCliTrustedProjects({ workspaceOrg, ...cliTrustedFilterLists })
      : [];
    if (!orgOnly && !skipWorktrees) {
      if (rpcRes.rpcAvailable) {
        try {
          await refreshNativeProjectCatalogFromRpc();
        } catch {}
      }
      const seedRoots = [];
      for (const p of (persisted.projects || [])) {
        if (p.rootPath) seedRoots.push(p.rootPath);
      }
      for (const entry of nativeProjectByPathKey.values()) {
        if (entry?.folderUri) seedRoots.push(entry.folderUri);
      }
      for (const entry of nativeEnvironmentByPathKey.values()) {
        if (entry?.folderUri) seedRoots.push(entry.folderUri);
      }
      for (const cliRoot of cliTrustedRoots) {
        if (cliRoot) seedRoots.push(cliRoot);
      }
      for (const s of rpcRes.sessions) {
        if (!isCliSessionAllowed(s, compiledCliFilterRules)) continue;
        if (s.workspaceUri) seedRoots.push(s.workspaceUri);
        if (Array.isArray(s.workspaces)) {
          for (const ws of s.workspaces) {
            const u = ws?.workspaceFolderAbsoluteUri || ws?.workspaceUri;
            if (u) seedRoots.push(u);
          }
        }
      }
      if (typeof sessionOrgCore.getKnownDbWorkspaceRoots === 'function') {
        for (const dbRoot of sessionOrgCore.getKnownDbWorkspaceRoots({
          includeCliSessions,
          includeWorktreeSwarmWorkers: showWorktreeSwarmWorkers,
          cliAllowlist: cliTrustedFilterLists.allowlist,
          cliBlocklist: cliTrustedFilterLists.blocklist
        })) {
          if (dbRoot) seedRoots.push(dbRoot);
        }
      }

      await worktreeDiscovery.warmRoots(seedRoots, {
        refresh: refreshWorktrees,
        softTimeoutMs: refreshWorktrees ? 1500 : 800
      }).catch(() => {});
      if (!refreshWorktrees && typeof worktreeDiscovery.refreshChangedRepos === 'function') {
        await worktreeDiscovery.refreshChangedRepos({ softTimeoutMs: 400 }).catch(() => {});
      }
    } else if (!orgOnly && skipWorktrees && typeof worktreeDiscovery?.getCachedSnapshot === 'function') {
      // Non-blocking on-demand probe for brand-new/externally-created worktree paths not yet in cache
      const nowMs = Date.now();
      const unknownRoots = [];
      const seenUnknown = new Set();
      const maybeQueueUnknown = (raw) => {
        if (!raw) return;
        const norm = workspaceOrg.normalizeLocalPath(raw);
        if (!norm || seenUnknown.has(norm) || workspaceOrg.isForbiddenSystemRoot(norm)) return;
        seenUnknown.add(norm);
        if (worktreeDiscovery.getCachedSnapshot(norm)) return;
        const lastAttempt = bgWorktreeProbeAt.get(norm) || 0;
        if ((nowMs - lastAttempt) < BG_UNKNOWN_WORKTREE_RETRY_MS) return;
        bgWorktreeProbeAt.set(norm, nowMs);
        unknownRoots.push(norm);
      };
      for (const p of (persisted.projects || [])) {
        if (p.rootPath) maybeQueueUnknown(p.rootPath);
      }
      for (const s of rpcRes.sessions) {
        if (!isCliSessionAllowed(s, compiledCliFilterRules)) continue;
        if (s.workspaceUri) maybeQueueUnknown(s.workspaceUri);
        if (Array.isArray(s.workspaces)) {
          for (const ws of s.workspaces) {
            const u = ws?.workspaceFolderAbsoluteUri || ws?.workspaceUri;
            if (u) maybeQueueUnknown(u);
          }
        }
      }
      if (unknownRoots.length > 0) {
        void worktreeDiscovery.warmRoots(unknownRoots, {
          refresh: false,
          softTimeoutMs: 600
        }).catch(() => {});
      }
      // Zero-cost fs topology drift check on all cached repos: auto-detects externally added/removed/switched worktrees
      if (typeof worktreeDiscovery.refreshChangedRepos === 'function') {
        await worktreeDiscovery.refreshChangedRepos({ softTimeoutMs: 400 }).catch(() => {});
      }
    }

    const allowedRoots = collectAllowedRoots(persisted, rpcRes.sessions, {
      cliFilterRules: compiledCliFilterRules
    });
    lastBootstrapCliTrustedSignature = cliTrustedSignature;
    let enriched = sessionOrgCore.enrichSessionsAndOrg({
      rpcSessions: rpcRes.sessions,
      allowedRoots,
      includeArchived,
      includeCliSessions,
      includeWorktreeSwarmWorkers: showWorktreeSwarmWorkers,
      includeCliTrustedProjects,
      cliTrustedRoots,
      cliAllowlist: cliTrustedFilterLists.allowlist,
      cliBlocklist: cliTrustedFilterLists.blocklist,
      limit: 500
    });

    // Bidirectional annotations.pinned sync: when native ConversationService is authoritative,
    // reconcile local pinned state if unpinned/pinned in native view.
    if (Array.isArray(enriched.sessions) && enriched.sessions.length > 0) {
      let pinReconciled = false;
      for (const s of enriched.sessions) {
        if (s.fromConversationService === true && Boolean(s.nativePinned) !== Boolean(s.pinned)) {
          try {
            sessionOrgCore.togglePin({ type: 'session', id: s.cascadeId, pinned: Boolean(s.nativePinned) });
            s.pinned = Boolean(s.nativePinned);
            pinReconciled = true;
          } catch {}
        }
      }
      if (pinReconciled) {
        enriched = sessionOrgCore.enrichSessionsAndOrg({
          rpcSessions: rpcRes.sessions,
          allowedRoots,
          includeArchived,
          includeCliSessions,
          includeWorktreeSwarmWorkers: showWorktreeSwarmWorkers,
          includeCliTrustedProjects,
          cliTrustedRoots,
          cliAllowlist: cliTrustedFilterLists.allowlist,
          cliBlocklist: cliTrustedFilterLists.blocklist,
          limit: 500
        });
      }
    }

    // Sync worktree topology for multi-worktree projects (preserves sessionOrder across upgrade/downgrade)
    if (!orgOnly && !skipWorktrees) {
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
          includeCliSessions,
          includeWorktreeSwarmWorkers: showWorktreeSwarmWorkers,
          includeCliTrustedProjects,
          cliTrustedRoots,
          cliAllowlist: cliTrustedFilterLists.allowlist,
          cliBlocklist: cliTrustedFilterLists.blocklist,
          limit: 500
        });
      }
    }

    const pcWebUrl = ((orgOnly || skipWorktrees) && hasLoadedPcWebUrl)
      ? cachedPcWebUrl
      : await getPcWebUrl();
    if (!(orgOnly || skipWorktrees) || !hasLoadedPcWebUrl) {
      cachedPcWebUrl = pcWebUrl;
      hasLoadedPcWebUrl = true;
    }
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
    if (rpcRes.rpcAvailable && !orgOnly && !skipWorktrees) {
      try {
        await refreshNativeProjectCatalogFromRpc();
      } catch {}
    }
    enrichProjectsWithNativeCatalog(enriched.projects);

    latestEnrichedSessions = Array.isArray(enriched.sessions) ? enriched.sessions : [];
    latestEnrichedProjects = Array.isArray(enriched.projects) ? enriched.projects : [];

    if (!orgOnly && rpcRes.rpcAvailable) {
      maybeScheduleWorktreeAutoNaming(enriched, { enabled: autoNameWorktrees });
    }

    if (!body.skipAutoArchive && !orgOnly && !skipWorktrees && !isTestMode()) {
      const aaCfg = normalizeAutoArchiveSettings(host?.settings?.get?.());
      if (aaCfg.enabled && (Date.now() - lastAutoArchiveRunAt) >= AUTO_ARCHIVE_BOOTSTRAP_THROTTLE_MS) {
        void runAutoArchiveSweep().catch(() => {});
      }
    }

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
      worktreeNames: enriched.worktreeNames || {},
      archivedCount: enriched.archivedCount,
      archivedProjects: enriched.archivedProjects || {},
      archivedProjectCount: enriched.archivedProjectCount || 0,
      archivedWorktrees: enriched.archivedWorktrees || {},
      archivedWorktreeCount: enriched.archivedWorktreeCount || 0,
      ...(includeArchived ? { archivedSessions: enriched.archivedSessions || {} } : {}),
      defaultSessionPath: enriched.defaultSessionPath,
      defaultWorktreeRoot: resolveDefaultWorktreeRoot(),
      includeCliSessions,
      showWorktreeSwarmWorkers,
      autoNameWorktrees,
      autoNamePending: autoNameInFlight.size > 0 || autoNameQueue.size > 0,
      worktreeDiscoveryPending: Boolean(typeof worktreeDiscovery?.hasPendingProbes === 'function' && worktreeDiscovery.hasPendingProbes()),
      includeCliTrustedProjects,
      worktreeSessions: Array.isArray(latestWorktreeSessionsSnapshot?.items) ? latestWorktreeSessionsSnapshot.items : [],
      worktreeExposure: latestWorktreeSessionsSnapshot?.exposure || normalizeWorktreeExposureSettings(host?.settings?.get?.() || {}),
      pcWebUrl,
      hostWindowWorkspace,
      sideQuestions: latestSideQuestions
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
        const candidates = [
          s?.workspaceUri,
          ...(Array.isArray(s?.workspaces) ? s.workspaces.map((w) => w?.workspaceFolderAbsoluteUri || w?.workspaceUri) : [])
        ].filter(Boolean);
        if (candidates.length > 0 && knownWts.length > 0) {
          const hit = typeof workspaceOrg.matchPreferredWorktreeForSession === 'function'
            ? workspaceOrg.matchPreferredWorktreeForSession(candidates, knownWts)
            : workspaceOrg.matchWorktreeByLongestPrefix(candidates[0], knownWts);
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

  const NATIVE_PROJECT_CACHE_TTL_MS = 30000;
  let nativeProjectCacheUpdatedAt = 0;
  /** @type {Map<string, { projectId: string, projectName: string, folderUri?: string }>} */
  const nativeProjectByPathKey = new Map();
  /** @type {Map<string, { projectId: string, projectName: string, environmentId: string, environmentName: string, folderUri?: string }>} */
  const nativeEnvironmentByPathKey = new Map();

  function extractResourceFolderUris(rawResources) {
    const list = Array.isArray(rawResources) ? rawResources : [];
    const uris = [];
    for (const res of list) {
      if (!res || typeof res !== 'object') continue;
      const direct = res.folderUri || res.uri || res.workspaceUri || res.gitFolder?.folderUri || '';
      if (typeof direct === 'string' && direct.trim()) {
        uris.push(direct.trim());
        continue;
      }
      const typed = res.type;
      if (typed && typeof typed === 'object') {
        if (typed.case === 'folderUri' && typeof typed.value === 'string' && typed.value.trim()) {
          uris.push(typed.value.trim());
        } else if (typed.case === 'gitFolder' && typeof typed.value?.folderUri === 'string' && typed.value.folderUri.trim()) {
          uris.push(typed.value.folderUri.trim());
        }
      }
    }
    return uris;
  }

  function toCanonicalPathKey(rawPathOrUri) {
    if (typeof rawPathOrUri !== 'string' || !rawPathOrUri.trim()) return '';
    const norm = workspaceOrg.canonicalizePath(rawPathOrUri) || workspaceOrg.normalizeLocalPath(rawPathOrUri);
    return norm ? workspaceOrg.canonicalKey(norm) : '';
  }

  async function refreshNativeProjectCatalogFromRpc({ forceRefresh = false } = {}) {
    if (!host?.rpc || typeof host.rpc.call !== 'function') return false;
    const now = Date.now();
    const cacheFresh = nativeProjectCacheUpdatedAt > 0 && (now - nativeProjectCacheUpdatedAt) < NATIVE_PROJECT_CACHE_TTL_MS;
    if (!forceRefresh && cacheFresh) {
      return nativeProjectByPathKey.size > 0 || nativeEnvironmentByPathKey.size > 0;
    }

    const extractFlatResources = (resp) => {
      if (Array.isArray(resp?.projectResources?.resources)) return resp.projectResources.resources;
      if (Array.isArray(resp?.resources)) return resp.resources;
      return [];
    };

    /** @type {Array<{ projectId: string, projectName: string, folderUris: string[], environments: Array<{ id: string, name: string, folderUris: string[] }> }>} */
    const parsedProjects = [];
    let flatResources = [];

    try {
      const listResp = await /** @type {any} */ (host.rpc).call('ListProjects', {}, { timeoutMs: 5000 });
      const flat = extractFlatResources(listResp);
      if (flat.length > 0) {
        flatResources = flat;
      } else if (Array.isArray(listResp?.projects) && listResp.projects.length > 0) {
        for (const p of listResp.projects) {
          const pid = String(p?.id || p?.projectId || '').trim();
          if (!isUuidLike(pid)) continue;
          const rawEnvs = Array.isArray(p?.environments?.environments)
            ? p.environments.environments
            : (Array.isArray(p?.environments) ? p.environments : []);
          parsedProjects.push({
            projectId: pid,
            projectName: String(p?.name || '').trim(),
            folderUris: extractResourceFolderUris(p?.projectResources?.resources || p?.resources),
            environments: rawEnvs
              .filter((e) => e && typeof e === 'object' && typeof e.id === 'string' && e.id.trim())
              .map((e) => ({
                id: String(e.id).trim(),
                name: String(e.name || '').trim(),
                folderUris: extractResourceFolderUris(e?.resources?.resources || e?.resources)
              }))
          });
        }
      } else if (Array.isArray(listResp?.projectIds) && listResp.projectIds.length > 0) {
        const ids = listResp.projectIds
          .filter((id) => typeof id === 'string' && id.trim())
          .map((id) => id.trim());
        if (ids.length > 0) {
          try {
            const readResp = await /** @type {any} */ (host.rpc).call('ReadProjects', { ids }, { timeoutMs: 5000 });
            const projs = Array.isArray(readResp?.projects) ? readResp.projects : [];
            for (const p of projs) {
              const pid = String(p?.id || p?.projectId || '').trim();
              if (!isUuidLike(pid)) continue;
              const rawEnvs = Array.isArray(p?.environments?.environments)
                ? p.environments.environments
                : (Array.isArray(p?.environments) ? p.environments : []);
              parsedProjects.push({
                projectId: pid,
                projectName: String(p?.name || '').trim(),
                folderUris: extractResourceFolderUris(p?.projectResources?.resources || p?.resources),
                environments: rawEnvs
                  .filter((e) => e && typeof e === 'object' && typeof e.id === 'string' && e.id.trim())
                  .map((e) => ({
                    id: String(e.id).trim(),
                    name: String(e.name || '').trim(),
                    folderUris: extractResourceFolderUris(e?.resources?.resources || e?.resources)
                  }))
              });
            }
          } catch {
            // Best-effort ReadProjects fallback
          }
        }
      }
    } catch {
      // Fallback to ReadProjects if ListProjects is unavailable
      try {
        const readResp = await /** @type {any} */ (host.rpc).call('ReadProjects', {}, { timeoutMs: 5000 });
        flatResources = extractFlatResources(readResp);
      } catch {
        // Ignore when neither RPC is available
      }
    }

    if (flatResources.length > 0 || parsedProjects.length > 0) {
      nativeProjectByPathKey.clear();
      nativeEnvironmentByPathKey.clear();
      for (const item of flatResources) {
        const pid = String(item?.id || item?.projectId || '').trim();
        const folderUri = String(item?.folderUri || item?.uri || item?.workspaceUri || '').trim();
        if (!isUuidLike(pid) || !folderUri) continue;
        const key = toCanonicalPathKey(folderUri);
        if (key && !nativeProjectByPathKey.has(key)) {
          nativeProjectByPathKey.set(key, {
            projectId: pid,
            projectName: String(item?.name || '').trim(),
            folderUri
          });
        }
      }
      for (const p of parsedProjects) {
        for (const uri of p.folderUris) {
          const key = toCanonicalPathKey(uri);
          if (key && !nativeProjectByPathKey.has(key)) {
            nativeProjectByPathKey.set(key, {
              projectId: p.projectId,
              projectName: p.projectName,
              folderUri: uri
            });
          }
        }
        for (const env of p.environments) {
          for (const uri of env.folderUris) {
            const key = toCanonicalPathKey(uri);
            if (key && !nativeEnvironmentByPathKey.has(key)) {
              nativeEnvironmentByPathKey.set(key, {
                projectId: p.projectId,
                projectName: p.projectName,
                environmentId: env.id,
                environmentName: env.name,
                folderUri: uri
              });
            }
          }
        }
      }
      nativeProjectCacheUpdatedAt = Date.now();
      return true;
    }

    return false;
  }

  function enrichProjectsWithNativeCatalog(projects) {
    if (!Array.isArray(projects) || projects.length === 0) return;
    if (nativeProjectByPathKey.size === 0 && nativeEnvironmentByPathKey.size === 0) return;
    for (const p of projects) {
      if (!p || typeof p !== 'object') continue;
      const projKey = toCanonicalPathKey(p.rootPath || p.path || p.uri || '');
      const projHit = projKey ? nativeProjectByPathKey.get(projKey) : null;
      if (projHit) {
        if (!isUuidLike(p.nativeProjectId)) {
          p.nativeProjectId = projHit.projectId;
        }
        if (projHit.projectName && !p.nativeProjectName) {
          p.nativeProjectName = projHit.projectName;
        }
      }
      if (Array.isArray(p.worktrees)) {
        for (const wt of p.worktrees) {
          if (!wt || typeof wt !== 'object') continue;
          const wtKey = toCanonicalPathKey(wt.path || wt.uri || '');
          if (!wtKey) continue;
          const wtProjHit = nativeProjectByPathKey.get(wtKey);
          if (wtProjHit && !isUuidLike(wt.nativeProjectId)) {
            wt.nativeProjectId = wtProjHit.projectId;
          }
          const envHit = nativeEnvironmentByPathKey.get(wtKey);
          if (envHit) {
            wt.nativeEnvironmentId = envHit.environmentId;
            wt.nativeEnvironmentName = envHit.environmentName;
            wt.nativeParentProjectId = envHit.projectId;
            if (!isUuidLike(p.nativeProjectId)) {
              p.nativeProjectId = envHit.projectId;
            }
          }
        }
      }
    }
  }

  async function resolveNativeProjectIdFromRpc(workspacePath = '', { forceRefresh = false } = {}) {
    const targetKey = toCanonicalPathKey(workspacePath);
    if (!targetKey) return null;
    await refreshNativeProjectCatalogFromRpc({ forceRefresh });
    return nativeProjectByPathKey.get(targetKey)?.projectId || null;
  }

  async function resolveNativeEnvironmentFromRpc(workspacePath = '', { forceRefresh = false } = {}) {
    const targetKey = toCanonicalPathKey(workspacePath);
    if (!targetKey) return null;
    await refreshNativeProjectCatalogFromRpc({ forceRefresh });
    return nativeEnvironmentByPathKey.get(targetKey) || null;
  }

  function findNativeProjectIdForTarget(body = {}, target = {}) {
    const targetPathKey = target.workspacePath ? workspaceOrg.canonicalKey(target.workspacePath) : '';
    const matchedProj = latestEnrichedProjects.find(
      (p) => (target.projectId && (p.id === target.projectId || (Array.isArray(p.aliases) && p.aliases.includes(target.projectId)) || (Array.isArray(p.mergedProjectIds) && p.mergedProjectIds.includes(target.projectId))))
        || (targetPathKey && p.rootPath && workspaceOrg.canonicalKey(p.rootPath) === targetPathKey)
    ) || null;
    if (matchedProj) {
      if (Array.isArray(matchedProj.worktrees) && targetPathKey) {
        const matchedWt = matchedProj.worktrees.find(
          (w) => (target.worktreeId && w.worktreeId === target.worktreeId)
            || (w.path && workspaceOrg.canonicalKey(w.path) === targetPathKey)
        );
        if (matchedWt) {
          if (isUuidLike(matchedWt.nativeProjectId)) {
            return { nativeProjectId: matchedWt.nativeProjectId, exactWorkspaceMatch: true };
          }
          if (!matchedWt.isMain && matchedProj.repoRootPath && workspaceOrg.canonicalKey(matchedProj.repoRootPath) !== targetPathKey) {
            if (isUuidLike(body.nativeProjectId) && body.nativeProjectId !== matchedProj.nativeProjectId) {
              return { nativeProjectId: String(body.nativeProjectId).trim(), exactWorkspaceMatch: true };
            }
            return { nativeProjectId: null, exactWorkspaceMatch: false };
          }
        }
      }
      if (isUuidLike(body.nativeProjectId)) {
        const projRootKey = matchedProj.repoRootPath ? workspaceOrg.canonicalKey(matchedProj.repoRootPath) : (matchedProj.rootPath ? workspaceOrg.canonicalKey(matchedProj.rootPath) : '');
        const exactMatch = !targetPathKey || !projRootKey || targetPathKey === projRootKey || body.nativeProjectId !== matchedProj.nativeProjectId;
        return { nativeProjectId: String(body.nativeProjectId).trim(), exactWorkspaceMatch: exactMatch };
      }
      if (isUuidLike(matchedProj.nativeProjectId)) {
        const projRootKey = matchedProj.repoRootPath ? workspaceOrg.canonicalKey(matchedProj.repoRootPath) : (matchedProj.rootPath ? workspaceOrg.canonicalKey(matchedProj.rootPath) : '');
        const exactMatch = !targetPathKey || !projRootKey || targetPathKey === projRootKey;
        return { nativeProjectId: matchedProj.nativeProjectId, exactWorkspaceMatch: exactMatch };
      }
    } else if (isUuidLike(body.nativeProjectId)) {
      return { nativeProjectId: String(body.nativeProjectId).trim(), exactWorkspaceMatch: true };
    }
    if (typeof sessionOrgCore.resolveNativeProjectId === 'function') {
      const resolved = sessionOrgCore.resolveNativeProjectId({
        projectId: target.projectId || '',
        workspacePath: target.workspacePath || ''
      });
      if (isUuidLike(resolved)) {
        return { nativeProjectId: resolved, exactWorkspaceMatch: true };
      }
    }
    return { nativeProjectId: null, exactWorkspaceMatch: false };
  }

  async function handleSessionCreate(body = {}) {
    const persisted = sessionOrgCore.loadPersistedOrg();
    const defaultSessionPath = persisted.defaultSessionPath || '';
    const includeCliTrustedProjects = Boolean(host?.settings?.get?.()?.includeCliTrustedProjects);
    const target = await workspaceOrg.resolveAndValidateSessionTarget(body, {
      getAllowedRoots: () => collectAllowedRoots(sessionOrgCore.loadPersistedOrg(), latestSessions, { includeCliTrustedProjects }),
      worktreeDiscovery,
      resolveProjectById: (pid, opts) => {
        const orgNow = sessionOrgCore.loadPersistedOrg();
        const found = orgNow.projects.find((p) => p.id === pid || (Array.isArray(p.aliases) && p.aliases.includes(pid)));
        if (found) return found;
        if (includeCliTrustedProjects && Array.isArray(orgNow.cliTrustedProjects)) {
          const foundCli = orgNow.cliTrustedProjects.find((p) => p.id === pid || (Array.isArray(p.aliases) && p.aliases.includes(pid)));
          if (foundCli) return foundCli;
        }
        const enrichedProj = latestEnrichedProjects.find(
          (p) => p.id === pid || (Array.isArray(p.aliases) && p.aliases.includes(pid)) || (Array.isArray(p.mergedProjectIds) && p.mergedProjectIds.includes(pid))
        );
        if (enrichedProj && enrichedProj.rootPath) return enrichedProj;
        if (opts?.workspaceUri) {
          const norm = workspaceOrg.normalizeLocalPath(opts.workspaceUri);
          if (norm) return { id: pid, rootPath: norm, name: path.basename(norm) };
        }
        return null;
      },
      resolveGroupById: (gid) => {
        const orgNow = sessionOrgCore.loadPersistedOrg();
        const grp = Array.isArray(orgNow.groups) ? orgNow.groups.find((g) => g.id === gid) : null;
        if (!grp) return null;
        const memberProjects = Array.isArray(orgNow.projects)
          ? orgNow.projects.filter((p) => p.groupId === gid || (Array.isArray(grp.projectIds) && grp.projectIds.includes(p.id)))
          : [];
        return {
          ...grp,
          projects: memberProjects
        };
      },
      defaultSessionPath
    });

    if (!target.ok) {
      return { ok: false, statusCode: target.statusCode || 400, error: target.error };
    }

    const cleanTitle = typeof body.title === 'string' ? body.title.trim() : '';
    const cleanBranch = typeof body.branch === 'string' ? body.branch.trim() : '';
    const initialMessage = typeof body.initialMessage === 'string' ? body.initialMessage.trim() : '';
    const normalizedImages = normalizeImageAttachments(body.images);
    if (body.requireInitialMessage === true && !initialMessage && normalizedImages.length === 0) {
      return { ok: false, statusCode: 400, error: 'EMPTY_INITIAL_MESSAGE' };
    }
    const hostLocaleRaw = host?.state?.get?.('state:host.locale@1');
    /** @type {Record<string, any>} */
    const hostLocaleVal = hostLocaleRaw?.value && typeof hostLocaleRaw.value === 'object'
      ? hostLocaleRaw.value
      : hostLocaleRaw;
    const sessionLocale = String(
      hostLocaleVal?.bcp47
      || hostLocaleVal?.locale
      || hostLocaleVal?.lang
      || DEFAULT_METADATA.locale
    ).trim() || DEFAULT_METADATA.locale;

    const nativeResolution = findNativeProjectIdForTarget(body, target);
    let resolvedNativeProjectId = typeof nativeResolution === 'string'
      ? nativeResolution
      : nativeResolution?.nativeProjectId || null;
    let exactWorkspaceMatch = typeof nativeResolution === 'string'
      ? true
      : Boolean(nativeResolution?.exactWorkspaceMatch);

    let resolvedNativeEnvironmentId = typeof body.nativeEnvironmentId === 'string' && body.nativeEnvironmentId.trim()
      ? body.nativeEnvironmentId.trim()
      : null;
    let resolvedEnvParentProjectId = isUuidLike(body.parentNativeProjectId)
      ? String(body.parentNativeProjectId).trim()
      : null;

    if ((!resolvedNativeProjectId || !exactWorkspaceMatch) && target.workspacePath) {
      const rpcNativeId = await resolveNativeProjectIdFromRpc(target.workspacePath);
      if (isUuidLike(rpcNativeId)) {
        resolvedNativeProjectId = rpcNativeId;
        exactWorkspaceMatch = true;
      }
    }

    const targetUris = Array.isArray(target.workspaceUris) && target.workspaceUris.length > 0
      ? target.workspaceUris
      : (target.workspaceUri ? [target.workspaceUri] : []);
    const isGroupScope = target.targetScope === 'group' || targetUris.length > 1;

    if (!isGroupScope && (!resolvedNativeEnvironmentId || !resolvedEnvParentProjectId) && target.workspacePath) {
      const rpcEnv = await resolveNativeEnvironmentFromRpc(target.workspacePath);
      if (rpcEnv?.environmentId && isUuidLike(rpcEnv.projectId)) {
        if (!resolvedNativeEnvironmentId) resolvedNativeEnvironmentId = rpcEnv.environmentId;
        if (!resolvedEnvParentProjectId) resolvedEnvParentProjectId = rpcEnv.projectId;
      }
    }

    const useNativeEnvironment = Boolean(!isGroupScope && resolvedNativeEnvironmentId && resolvedEnvParentProjectId);

    let createdCascadeId = '';
    let createdViaNative = false;
    if (!isGroupScope && !useNativeEnvironment && resolvedNativeProjectId && exactWorkspaceMatch) {
      /** @type {any} */
      const nativeResp = await callConversationService('CreateConversation', {
        projectId: resolvedNativeProjectId,
        ...(cleanTitle ? { title: cleanTitle } : {})
      });
      if (nativeResp?.conversation?.id) {
        createdCascadeId = String(nativeResp.conversation.id).trim();
        createdViaNative = true;
      }
    }

    if (!createdCascadeId) {
      const rpcParams = {
        source: 'CORTEX_TRAJECTORY_SOURCE_CASCADE_CLIENT',
        metadata: { ...DEFAULT_METADATA, locale: sessionLocale },
        ...(targetUris.length > 0 ? { workspaceUris: targetUris } : {}),
        ...(targetUris.length > 0 && (isGroupScope || (!useNativeEnvironment && (!resolvedNativeProjectId || !exactWorkspaceMatch)))
          ? { overrideWorkspaceUris: targetUris }
          : {}),
        ...(useNativeEnvironment
          ? {
              projectEnvConfig: {
                projectId: resolvedEnvParentProjectId,
                environmentId: resolvedNativeEnvironmentId
              }
            }
          : (!isGroupScope && resolvedNativeProjectId && exactWorkspaceMatch
              ? {
                  projectEnvConfig: {
                    projectId: resolvedNativeProjectId,
                    defaultProjectEnvironment: {}
                  }
                }
              : {}))
      };
      /** @type {any} */
      const resp = await host.rpc.call('StartCascade', rpcParams);
      if (!resp?.cascadeId) {
        return { ok: false, statusCode: 502, error: 'RPC_INVALID_RESPONSE' };
      }
      createdCascadeId = String(resp.cascadeId).trim();
    }

    if (target.workspacePath || targetUris.length > 0 || target.projectId || target.groupId) {
      sessionOrgCore.bindSessionWorkspace(createdCascadeId, {
        projectId: target.projectId,
        groupId: target.groupId || null,
        targetScope: target.targetScope || null,
        worktreeId: target.worktreeId,
        workspacePath: target.workspacePath,
        workspaceUri: target.workspaceUri,
        workspaceUris: targetUris
      });
    }

    let sentInitialMessage = false;
    let resolvedModel = '';
    if ((initialMessage || normalizedImages.length > 0) && body.sendInitialMessage !== false) {
      try {
        resolvedModel = await resolveRequestedModel({
          explicitModelId: body.modelId || body.requestedModel || '',
          modelLabel: body.modelLabel || '',
          sessionLocale
        });
        /** @type {Record<string, any>} */
        const sendParams = {
          cascadeId: createdCascadeId,
          items: initialMessage ? [{ text: initialMessage }] : [],
          metadata: { ...DEFAULT_METADATA, locale: sessionLocale }
        };
        if (normalizedImages.length > 0) {
          sendParams.images = normalizedImages;
        }
        if (resolvedModel) {
          sendParams.cascadeConfig = {
            plannerConfig: {
              requestedModel: {
                model: resolvedModel
              }
            }
          };
        }
        try {
          await host.rpc.call('SendUserCascadeMessage', sendParams);
        } catch (sendErr) {
          if (normalizedImages.length > 0 && /unknown field|unmarshal|images/i.test(String(sendErr?.message || ''))) {
            /** @type {Record<string, any>} */
            const mediaParams = { ...sendParams, media: normalizedImages };
            delete mediaParams.images;
            await host.rpc.call('SendUserCascadeMessage', mediaParams);
          } else {
            throw sendErr;
          }
        }
        sentInitialMessage = true;
      } catch (err) {
        return {
          ok: false,
          statusCode: 502,
          error: 'SEND_INITIAL_MESSAGE_FAILED',
          cascadeId: createdCascadeId,
          message: err?.message || String(err)
        };
      }
    }

    const nowIso = new Date().toISOString();
    const resolvedTitle = cleanTitle || (initialMessage ? initialMessage.slice(0, 60) : '');
    recentlyCreatedSessions.set(createdCascadeId, {
      createdAtMs: Date.now(),
      session: {
        cascadeId: createdCascadeId,
        title: resolvedTitle,
        summary: resolvedTitle,
        hasTitle: Boolean(resolvedTitle),
        status: sentInitialMessage ? 'CASCADE_RUN_STATUS_RUNNING' : 'CASCADE_RUN_STATUS_IDLE',
        notFullyIdle: sentInitialMessage,
        isRunning: sentInitialMessage,
        needsAttention: false,
        stepCount: sentInitialMessage ? 1 : 0,
        createdTime: nowIso,
        lastModifiedTime: nowIso,
        lastCompletedTime: null,
        hasExplicitUnread: false,
        workspaceUri: target.workspaceUri || null,
        workspaces: targetUris.map((u) => ({ workspaceFolderAbsoluteUri: u })),
        groupId: target.groupId || null,
        targetScope: target.targetScope || null,
        repoName: null,
        branchName: cleanBranch || null,
        parentConversationId: null,
        nestingDepth: 0,
        agentName: null,
        isSubagent: false,
        nativeProjectId: (useNativeEnvironment ? resolvedEnvParentProjectId : resolvedNativeProjectId) || null
      }
    });

    return {
      ok: true,
      cascadeId: createdCascadeId,
      createdViaNative,
      nativeProjectId: (useNativeEnvironment ? resolvedEnvParentProjectId : resolvedNativeProjectId) || null,
      nativeEnvironmentId: useNativeEnvironment ? resolvedNativeEnvironmentId : null,
      branch: cleanBranch || '',
      title: resolvedTitle,
      sentInitialMessage,
      imageCount: normalizedImages.length,
      ...(resolvedModel ? { model: resolvedModel } : {}),
      workspaceUri: target.workspaceUri || '',
      workspaceUris: targetUris,
      targetScope: target.targetScope || 'repo',
      groupId: target.groupId || null,
      groupName: target.groupName || null,
      worktreeId: target.worktreeId || null,
      worktreePath: target.workspacePath || '',
      projectId: target.projectId || null
    };
  }

  async function handleSessionRename(body = {}) {
    const cascadeId = String(body.cascadeId || '').trim();
    const title = String(body.title || '').trim();
    if (!cascadeId) {
      return { ok: false, statusCode: 400, error: 'INVALID_CASCADE_ID' };
    }
    if (!title || title.length > 200) {
      return { ok: false, statusCode: 400, error: 'INVALID_SESSION_TITLE' };
    }
    let updated = false;
    const convRes = await callConversationService('UpdateConversation', {
      conversationId: cascadeId,
      annotations: { title }
    });
    if (convRes) {
      updated = true;
    } else if (host?.rpc && typeof host.rpc.call === 'function') {
      try {
        await host.rpc.call('UpdateConversationAnnotations', {
          cascadeId,
          annotations: { title }
        });
        updated = true;
      } catch {
        // Fallback when host RPC does not support annotations update
      }
    }
    if (!updated) {
      return { ok: false, statusCode: 503, error: 'RENAME_SESSION_UNAVAILABLE' };
    }
    const matched = latestSessions.find((s) => s.cascadeId === cascadeId);
    if (matched) {
      matched.title = title;
      matched.hasTitle = true;
    }
    const recent = recentlyCreatedSessions.get(cascadeId);
    if (recent?.session) {
      recent.session.title = title;
      recent.session.hasTitle = true;
    }
    if (typeof host?.events?.emit === 'function') {
      host.events.emit('session:renamed@1', {
        cascadeId,
        title,
        publisher: PLUGIN_ID,
        updatedAt: new Date().toISOString()
      });
    }
    return { ok: true, cascadeId, title };
  }

  function buildPreservedAnnotationsForFallback(cascadeId, patch = {}) {
    const matched = latestSessions.find((s) => s.cascadeId === cascadeId)
      || recentlyCreatedSessions.get(cascadeId)?.session
      || null;
    const base = {};
    if (matched) {
      const title = typeof matched.title === 'string' ? matched.title.trim() : '';
      if (title && !isPlaceholderSessionTitle(title, cascadeId)) base.title = title;
      if (matched.nativePinned) base.pinned = true;
      if (matched.nativeArchived) base.archived = true;
      if (matched.nativeStarred) base.starred = true;
      if (matched.nativeGroupId) base.conversationGroupId = matched.nativeGroupId;
    }
    return { ...base, ...patch };
  }

  async function handleSessionArchive(body = {}) {
    const cascadeId = String(body?.cascadeId || '').trim();
    if (!cascadeId) {
      return { ok: false, statusCode: 400, error: 'INVALID_CASCADE_ID' };
    }
    if (typeof body?.archived !== 'boolean') {
      return { ok: false, statusCode: 400, error: 'INVALID_ARCHIVE_FLAG' };
    }
    const archived = body.archived;
    let nativeSynced = false;

    const convRes = await callConversationServiceDetailed('UpdateConversation', {
      conversationId: cascadeId,
      annotations: { archived }
    });
    if (convRes.ok) {
      nativeSynced = true;
    } else if (convRes.notFound) {
      recentlyCreatedSessions.delete(cascadeId);
      latestSessions = latestSessions.filter((s) => s.cascadeId !== cascadeId);
      latestEnrichedSessions = latestEnrichedSessions.filter((s) => s.cascadeId !== cascadeId);
      const delRes = sessionOrgCore.deleteSessionOrgRecord(cascadeId, { mode: 'host_deleted' });
      if (!archived) {
        return { ok: false, statusCode: 404, error: 'SESSION_NOT_FOUND' };
      }
      return {
        ok: true,
        cascadeId,
        archived: true,
        alreadyRemovedOnHost: true,
        nativeSynced: true,
        ...(Number.isFinite(Number(delRes?.revision)) ? { revision: Number(delRes.revision) } : {}),
        ...(Number.isFinite(Number(delRes?.archivedCount)) ? { archivedCount: Number(delRes.archivedCount) } : {})
      };
    } else if (convRes.unsupported) {
      // Legacy host without ConversationService: try UpdateConversationAnnotations preserving known annotations
      if (host?.rpc && typeof host.rpc.call === 'function') {
        try {
          await host.rpc.call('UpdateConversationAnnotations', {
            cascadeId,
            annotations: buildPreservedAnnotationsForFallback(cascadeId, { archived })
          });
          nativeSynced = true;
        } catch (fallbackErr) {
          const fallbackMsg = String(fallbackErr?.message || '');
          if (isConversationNotFoundError(fallbackMsg)) {
            recentlyCreatedSessions.delete(cascadeId);
            latestSessions = latestSessions.filter((s) => s.cascadeId !== cascadeId);
            latestEnrichedSessions = latestEnrichedSessions.filter((s) => s.cascadeId !== cascadeId);
            const delRes = sessionOrgCore.deleteSessionOrgRecord(cascadeId, { mode: 'host_deleted' });
            if (!archived) {
              return { ok: false, statusCode: 404, error: 'SESSION_NOT_FOUND' };
            }
            return {
              ok: true,
              cascadeId,
              archived: true,
              alreadyRemovedOnHost: true,
              nativeSynced: true,
              ...(Number.isFinite(Number(delRes?.revision)) ? { revision: Number(delRes.revision) } : {}),
              ...(Number.isFinite(Number(delRes?.archivedCount)) ? { archivedCount: Number(delRes.archivedCount) } : {})
            };
          }
          // Legacy host also lacks UpdateConversationAnnotations -> fall through to local-only archive
        }
      }
    } else {
      return {
        ok: false,
        statusCode: 503,
        error: 'HOST_ARCHIVE_SYNC_FAILED',
        message: convRes.errorMessage || 'HOST_ARCHIVE_SYNC_FAILED'
      };
    }

    if (archived) {
      recentlyCreatedSessions.delete(cascadeId);
    }
    const matched = latestSessions.find((s) => s.cascadeId === cascadeId);
    if (matched) {
      matched.nativeArchived = archived;
      if (archived) matched.nativePinned = false;
    }
    const matchedEnriched = latestEnrichedSessions.find((s) => s.cascadeId === cascadeId);
    if (matchedEnriched) {
      matchedEnriched.archived = archived;
      if (archived) matchedEnriched.pinned = false;
    }
    const orgRes = sessionOrgCore.archiveSession(cascadeId, { ...body, archived });
    if (!orgRes || orgRes.ok === false) return orgRes;
    return { ...orgRes, nativeSynced };
  }

  async function handleWorktreeArchive(body = {}) {
    if (!isPlainObject(body)) {
      return { ok: false, statusCode: 400, error: 'INVALID_WORKTREE_BODY' };
    }
    const worktreeId = String(body.worktreeId || body.id || '').trim();
    if (!worktreeId) {
      return { ok: false, statusCode: 400, error: 'INVALID_WORKTREE_ID' };
    }
    const archived = typeof body.archived === 'boolean' ? body.archived : null;
    if (typeof archived !== 'boolean') {
      return { ok: false, statusCode: 400, error: 'INVALID_ARCHIVE_FLAG' };
    }
    const known = worktreeDiscovery.getAllKnownWorktrees();
    const matchedWt = known.find((w) => w && w.worktreeId === worktreeId) || null;
    if (archived && (body.isMain === true || matchedWt?.isMain === true)) {
      return { ok: false, statusCode: 400, error: 'CANNOT_ARCHIVE_MAIN_WORKTREE' };
    }
    return sessionOrgCore.archiveWorktree(worktreeId, {
      archived,
      isMain: Boolean(matchedWt?.isMain || body.isMain === true),
      projectId: typeof body.projectId === 'string' ? body.projectId : null,
      projectName: typeof body.projectName === 'string' ? body.projectName : null,
      repoRootPath: (typeof body.repoRootPath === 'string' && body.repoRootPath) ? body.repoRootPath : (matchedWt?.repoRootPath || null),
      path: (typeof body.path === 'string' && body.path) ? body.path : (matchedWt?.path || null),
      branch: (typeof body.branch === 'string' && body.branch) ? body.branch : (matchedWt?.branch || ''),
      displayLabel: (typeof body.displayLabel === 'string' && body.displayLabel) ? body.displayLabel : (matchedWt?.displayLabel || '')
    });
  }

  function handleWorktreeRename(body = {}) {
    if (!isPlainObject(body)) {
      return { ok: false, statusCode: 400, error: 'INVALID_WORKTREE_BODY' };
    }
    const worktreeId = String(body.worktreeId || body.id || '').trim();
    if (!worktreeId) {
      return { ok: false, statusCode: 400, error: 'INVALID_WORKTREE_ID' };
    }
    const name = body.name === undefined || body.name === null ? '' : String(body.name);
    const res = sessionOrgCore.renameWorktree(worktreeId, { name, source: 'manual' });
    if (res?.ok) {
      try {
        host?.events?.emit?.('sidebar:org-updated@1', {
          revision: res.revision,
          reason: res.name ? 'worktree-renamed' : 'worktree-name-reset',
          worktreeId
        });
      } catch {}
    }
    return res;
  }

  async function handleTogglePin(body = {}) {
    if (body?.type === 'session' && body?.id) {
      const cid = String(body.id).trim();
      const pinned = Boolean(body.pinned);
      const convRes = await callConversationService('UpdateConversation', {
        conversationId: cid,
        annotations: { pinned }
      }).catch(() => null);
      if (!convRes && typeof host?.rpc?.call === 'function') {
        await host.rpc.call('UpdateConversationAnnotations', {
          cascadeId: cid,
          annotations: { pinned }
        }).catch(() => null);
      }
      const matched = latestSessions.find((s) => s.cascadeId === cid);
      if (matched) matched.nativePinned = pinned;
      const matchedEnriched = latestEnrichedSessions.find((s) => s.cascadeId === cid);
      if (matchedEnriched) matchedEnriched.pinned = pinned;
    }
    if (isPlainObject(body) && String(body.type || '').trim().toLowerCase().startsWith('project')) {
      const inferredSource = inferProjectSource(body);
      if (inferredSource) {
        return sessionOrgCore.togglePin({ ...body, source: inferredSource });
      }
    }
    return sessionOrgCore.togglePin(body);
  }

  async function handleSessionFork(body = {}) {
    const sourceCascadeId = String(body.cascadeId || body.sourceCascadeId || '').trim();
    if (!sourceCascadeId) {
      return { ok: false, statusCode: 400, error: 'INVALID_CASCADE_ID' };
    }
    const targetRaw = String(body.target || 'FORK_TARGET_CURRENT_WORKSPACE').trim();
    const validTargets = new Set([
      'FORK_TARGET_CURRENT_WORKSPACE',
      'FORK_TARGET_NEW_WORKTREE',
      'FORK_TARGET_NEW_WORKSPACE',
      'FORK_TARGET_UNSPECIFIED'
    ]);
    const target = validTargets.has(targetRaw) ? targetRaw : 'FORK_TARGET_CURRENT_WORKSPACE';
    if (!host?.rpc || typeof host.rpc.call !== 'function' || host.rpc.capabilities?.nativeForkRpc === false) {
      return { ok: false, statusCode: 503, error: 'FORK_UNAVAILABLE' };
    }

    let forkAtStepIndex = Number.isInteger(body.forkAtStepIndex) && body.forkAtStepIndex >= 0
      ? body.forkAtStepIndex
      : null;
    let stepType = typeof body.stepType === 'string' && body.stepType.trim() ? body.stepType.trim() : '';

    if (forkAtStepIndex === null) {
      let steps = [];
      try {
        /** @type {any} */
        const trajRes = await host.rpc.call('GetCascadeTrajectory', { cascadeId: sourceCascadeId });
        if (Array.isArray(trajRes?.trajectory?.steps)) {
          steps = trajRes.trajectory.steps;
        } else if (Array.isArray(trajRes?.steps)) {
          steps = trajRes.steps;
        }
      } catch {}
      if (steps.length === 0) {
        try {
          /** @type {any} */
          const stepsRes = await host.rpc.call('GetCascadeTrajectorySteps', { cascadeId: sourceCascadeId });
          if (Array.isArray(stepsRes?.steps)) {
            steps = stepsRes.steps;
          }
        } catch {}
      }
      for (let i = steps.length - 1; i >= 0; i -= 1) {
        const st = steps[i];
        const stType = String(st?.type || st?.stepType || '').trim();
        if (!/USER_INPUT|USER_MESSAGE/i.test(stType)) {
          forkAtStepIndex = Number.isInteger(st?.stepIndex) ? st.stepIndex : i;
          stepType = stType;
          break;
        }
      }
    }

    if (forkAtStepIndex === null || forkAtStepIndex < 0 || /USER_INPUT|USER_MESSAGE/i.test(stepType)) {
      return { ok: false, statusCode: 400, error: 'FORK_NO_ELIGIBLE_STEP' };
    }

    try {
      /** @type {any} */
      const forkRes = await host.rpc.call('ForkConversation', {
        sourceCascadeId,
        target,
        forkAtStepIndex,
        ...(stepType ? { stepType } : {})
      });
      const newCascadeId = String(forkRes?.cascadeId || forkRes?.conversationId || '').trim();
      if (!newCascadeId) {
        return { ok: false, statusCode: 502, error: 'FORK_FAILED' };
      }
      if (target === 'FORK_TARGET_NEW_WORKTREE') {
        worktreeDiscovery.invalidateAll?.();
        if (typeof host?.workspace?.listWorktreeSessions === 'function') {
          try {
            latestWorktreeSessionsSnapshot = await host.workspace.listWorktreeSessions({ refresh: true });
          } catch {}
        }
      }
      return {
        ok: true,
        cascadeId: newCascadeId,
        sourceCascadeId,
        target,
        forkAtStepIndex
      };
    } catch (err) {
      return {
        ok: false,
        statusCode: 500,
        error: String(err?.code || 'FORK_FAILED'),
        detail: String(err?.message || '')
      };
    }
  }

  async function handleSessionMoveProject(body = {}) {
    const cascadeId = String(body.cascadeId || '').trim();
    if (!cascadeId) {
      return { ok: false, statusCode: 400, error: 'INVALID_CASCADE_ID' };
    }
    const rawProjectId = typeof body.projectId === 'string' ? body.projectId.trim() : '';
    const projectId = rawProjectId || 'outside-of-project';
    if (!host?.rpc || typeof host.rpc.call !== 'function') {
      return { ok: false, statusCode: 503, error: 'MOVE_PROJECT_UNAVAILABLE' };
    }
    let updated = false;
    try {
      await host.rpc.call('UpdateConversationAnnotations', {
        cascadeId,
        annotations: { projectId }
      });
      updated = true;
    } catch {
      const convRes = await callConversationService('UpdateConversation', {
        conversationId: cascadeId,
        annotations: { projectId }
      }).catch(() => null);
      if (convRes) updated = true;
    }
    if (!updated) {
      return { ok: false, statusCode: 503, error: 'MOVE_PROJECT_UNAVAILABLE' };
    }
    const matched = latestSessions.find((s) => s.cascadeId === cascadeId);
    if (matched) {
      matched.nativeProjectId = projectId === 'outside-of-project' ? null : projectId;
    }
    return {
      ok: true,
      cascadeId,
      projectId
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
    const matched = latestSessions.find((s) => s.cascadeId === cascadeId) || null;
    if (matched?.isRunning && host?.rpc && typeof host.rpc.call === 'function') {
      await host.rpc.call('CancelCascadeInvocation', { cascadeId }).catch(() => {});
    }
    let deletedOnHost = false;
    let alreadyDeletedOnHost = false;
    let lastErr = null;
    const convDel = await callConversationServiceDetailed('DeleteConversation', { conversationId: cascadeId });
    if (convDel.ok) {
      deletedOnHost = true;
    } else if (convDel.notFound) {
      deletedOnHost = true;
      alreadyDeletedOnHost = true;
    } else {
      if (convDel.errorMessage) {
        lastErr = new Error(convDel.errorMessage);
      }
      if (host?.rpc && typeof host.rpc.call === 'function') {
        try {
          await host.rpc.call('DeleteCascadeTrajectory', { cascadeId });
          deletedOnHost = true;
        } catch (err) {
          if (isConversationNotFoundError(err?.message)) {
            deletedOnHost = true;
            alreadyDeletedOnHost = true;
          } else {
            lastErr = err;
          }
        }
      }
    }
    if (!deletedOnHost) {
      return {
        ok: false,
        statusCode: 503,
        error: 'HOST_DELETE_UNAVAILABLE',
        canFallbackLocalHide: true,
        message: lastErr?.message || 'HOST_DELETE_UNAVAILABLE'
      };
    }
    recentlyCreatedSessions.delete(cascadeId);
    latestSessions = latestSessions.filter((s) => s.cascadeId !== cascadeId);
    latestEnrichedSessions = latestEnrichedSessions.filter((s) => s.cascadeId !== cascadeId);
    if (sessionReadMap.delete(cascadeId) || sessionCompletionMap.delete(cascadeId)) {
      persistActivityState();
    }
    const orgRes = sessionOrgCore.deleteSessionOrgRecord(cascadeId, { mode: 'host_deleted' });
    if (!orgRes || orgRes.ok === false) return orgRes;
    return alreadyDeletedOnHost ? { ...orgRes, alreadyDeletedOnHost: true } : orgRes;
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
        const detail = (res.stderr || res.stdout || '').trim();
        return { ok: false, statusCode: 400, error: 'GIT_WORKTREE_PRUNE_FAILED', ...(detail ? { detail } : {}) };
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
    const wantsNativeWorktree = action === 'add'
      && body.useNativeWorktree === true
      && !String(body.basePath || '').trim()
      && !configuredBasePath.trim()
      && !body.customPathProvided
      && !body.startPoint
      && body.createBranch !== false
      && !useDefaultPath
      && typeof host?.rpc?.call === 'function'
      && host?.rpc?.capabilities?.nativeWorktreeRpc !== false;

    if (wantsNativeWorktree) {
      try {
        const repoUri = typeof workspaceOrg.pathToFileUri === 'function'
          ? workspaceOrg.pathToFileUri(repoRoot)
          : `file://${repoRoot}`;
        /** @type {any} */
        const nativeRes = await host.rpc.call('CreateWorktree', {
          repoUri,
          ...(cleanBranch ? { branch: cleanBranch } : {})
        });
        const listed = await worktreeDiscovery.listWorktrees({ root: repoRoot, refresh: true });
        worktreeDiscovery.invalidate(repoRoot, { action: 'add', worktrees: listed.worktrees || [] });
        if (typeof host?.workspace?.listWorktreeSessions === 'function') {
          try {
            latestWorktreeSessionsSnapshot = await host.workspace.listWorktreeSessions({ refresh: true });
          } catch {}
        }
        return {
          ...listed,
          action: 'add',
          origin: 'native',
          targetPath: nativeRes?.worktreePath || nativeRes?.path || '',
          branch: nativeRes?.branch || cleanBranch
        };
      } catch (err) {
        const code = String(err?.code || '');
        const msg = sanitizeGitProgressText(err?.message || '');
        const isUnsupported = code === 'RPC_METHOD_NOT_ALLOWED'
          || /not allowed|unimplemented|not found|unsupported/i.test(msg);
        if (!isUnsupported && !String(body.path || '').trim()) {
          return {
            ok: false,
            statusCode: 400,
            error: code || 'GIT_WORKTREE_ADD_FAILED',
            ...(msg ? { detail: msg } : {})
          };
        }
        // Fall back to host.git.createWorktree when CreateWorktree is unsupported
      }
    }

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
      const createBranchFlag = Boolean(body.createBranch);
      if (createBranchFlag && !cleanBranch) {
        return { ok: false, statusCode: 400, error: 'MISSING_BRANCH_NAME' };
      }
      if (typeof host?.git?.createWorktree === 'function') {
        try {
          const wtRes = await host.git.createWorktree({
            repoPath: repoRoot,
            worktreePath: targetPath,
            ...(cleanBranch ? { branch: cleanBranch } : {}),
            createBranch: createBranchFlag,
            asyncCheckout: body.asyncCheckout !== false,
            ...(body.startPoint ? { startPoint: String(body.startPoint).trim() } : {}),
            ...(body.detach ? { detach: true } : {})
          });
          const listed = await worktreeDiscovery.listWorktrees({ root: repoRoot, refresh: true });
          worktreeDiscovery.invalidate(repoRoot, { action: 'add', worktrees: listed.worktrees || [] });
          if (typeof host?.workspace?.listWorktreeSessions === 'function') {
            try {
              latestWorktreeSessionsSnapshot = await host.workspace.listWorktreeSessions({ refresh: true });
            } catch {}
          }
          return {
            ...listed,
            action: 'add',
            preparing: Boolean(wtRes?.preparing),
            targetPath: wtRes?.worktreePath || targetPath,
            branch: wtRes?.branch || cleanBranch,
            recoveryPointId: wtRes?.recoveryPointId || null
          };
        } catch (err) {
          const detail = sanitizeGitProgressText(err?.message || '');
          const alreadyExists = /already exists/i.test(detail);
          return {
            ok: false,
            statusCode: alreadyExists ? 409 : 400,
            error: alreadyExists ? 'GIT_BRANCH_ALREADY_EXISTS' : (err?.code || 'GIT_WORKTREE_ADD_FAILED'),
            ...(detail ? { detail } : {}),
            ...(err?.details ? { details: err.details } : {})
          };
        }
      }
      if (!isTestMode()) {
        return { ok: false, statusCode: 503, error: 'HOST_GIT_UNAVAILABLE' };
      }
      gitArgs = ['worktree', 'add'];
      if (createBranchFlag) {
        gitArgs.push('-b', cleanBranch);
      }
      gitArgs.push(targetPath);
      if (!createBranchFlag && cleanBranch) {
        gitArgs.push(cleanBranch);
      }
    } else {
      const existingWt = (probe.worktrees || []).find(
        (w) => workspaceOrg.canonicalKey(w.path) === workspaceOrg.canonicalKey(targetPath)
      );
      const repoAllowed = allowedRoots.some((r) => workspaceOrg.isSameOrInside(repoRoot, r));
      if (!insideAllowed && !(repoAllowed && existingWt)) {
        return { ok: false, statusCode: 403, error: 'PATH_OUTSIDE_WORKSPACE' };
      }
      if (workspaceOrg.canonicalKey(targetPath) === workspaceOrg.canonicalKey(repoRoot)) {
        return { ok: false, statusCode: 400, error: 'CANNOT_REMOVE_MAIN_WORKTREE' };
      }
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
      if (typeof host?.git?.removeWorktree === 'function') {
        try {
          const rmRes = await host.git.removeWorktree({
            repoPath: repoRoot,
            worktreePath: targetPath,
            force: Boolean(body.force),
            ...(body.sessionId ? { sessionId: String(body.sessionId) } : {}),
            approvalTimeoutMs: Number(body.approvalTimeoutMs) > 0 ? Number(body.approvalTimeoutMs) : 300000
          });
          const listed = await worktreeDiscovery.listWorktrees({ root: repoRoot, refresh: true });
          worktreeDiscovery.invalidate(repoRoot, { action: 'remove', worktrees: listed.worktrees || [] });
          if (typeof host?.workspace?.listWorktreeSessions === 'function') {
            try {
              latestWorktreeSessionsSnapshot = await host.workspace.listWorktreeSessions({ refresh: true });
            } catch {}
          }
          return {
            ...listed,
            action: 'remove',
            targetPath: rmRes?.worktreePath || targetPath,
            recoveryPointId: rmRes?.recoveryPointId || null,
            recoveryPoint: rmRes?.recoveryPoint || null
          };
        } catch (err) {
          const detail = String(err?.message || '').trim();
          const code = String(err?.code || 'GIT_WORKTREE_REMOVE_FAILED');
          return {
            ok: false,
            statusCode: code === 'GIT_WORKTREE_DIRTY' || code === 'GIT_APPROVAL_STALE' ? 409 : 400,
            error: code,
            ...(detail ? { detail } : {}),
            ...(err?.details ? { details: err.details } : {})
          };
        }
      }
      if (!isTestMode()) {
        return { ok: false, statusCode: 503, error: 'HOST_GIT_UNAVAILABLE' };
      }
      gitArgs = ['worktree', 'remove', targetPath];
    }

    const mutRes = await runGitAsync(repoRoot, gitArgs, action === 'add' ? 60_000 : GIT_MUTATE_TIMEOUT_MS);
    if (!mutRes.ok) {
      const fallbackCode = mutRes.stderr === 'GIT_TIMEOUT'
        ? 'GIT_TIMEOUT'
        : (action === 'remove' ? 'GIT_WORKTREE_REMOVE_FAILED' : 'GIT_WORKTREE_ADD_FAILED');
      const detail = sanitizeGitProgressText(mutRes.stderr || mutRes.stdout || '');
      return { ok: false, statusCode: 400, error: fallbackCode, ...(detail ? { detail } : {}) };
    }
    const listed = await worktreeDiscovery.listWorktrees({ root: repoRoot, refresh: true });
    worktreeDiscovery.invalidate(repoRoot, { action, worktrees: listed.worktrees || [] });
    return { ...listed, action, targetPath };
  }

  async function handleBackgroundInspect(body = {}) {
    const agentSource = String(body.agentSource || '').trim().toLowerCase();
    const sessionId = String(body.sessionId || '').trim();
    const worktreePath = String(body.worktreePath || '').trim();
    if (!sessionId) {
      return { ok: false, statusCode: 400, error: 'MISSING_SESSION_ID' };
    }
    if (agentSource === 'external') {
      let session = null;
      let handoff = null;
      try {
        if (typeof host?.agents?.getSession === 'function') {
          session = await host.agents.getSession(sessionId);
        }
      } catch {}
      try {
        if (typeof host?.agents?.getSessionHandoff === 'function') {
          handoff = await host.agents.getSessionHandoff(sessionId);
        }
      } catch {}
      if (!handoff && session?.lastHandoff) {
        handoff = session.lastHandoff;
      }
      const messages = [];
      if (Array.isArray(session?.events)) {
        for (const ev of session.events) {
          const text = String(ev?.text || ev?.content || ev?.message || '').trim();
          if (!text) continue;
          messages.push({
            seq: ev.seq || 0,
            role: ev.type === 'user_message' || ev.role === 'user' ? 'user' : 'assistant',
            text,
            ts: ev.ts || ev.createdAt || null
          });
        }
      }
      if (messages.length === 0 && session?.outputText) {
        messages.push({ seq: 1, role: 'assistant', text: String(session.outputText), ts: session.updatedAt || null });
      }
      return {
        ok: true,
        agentSource: 'external',
        sessionId,
        worktreePath,
        adapterId: session?.adapterId || null,
        title: session?.title || null,
        status: session?.status || 'idle',
        handoff: handoff || null,
        messages
      };
    }

    // Antigravity CLI / Desktop LS probe
    let lsIndexed = false;
    if (typeof host?.rpc?.call === 'function') {
      try {
        /** @type {any} */
        const traj = await host.rpc.call('GetAllCascadeTrajectories', {});
        if (isPlainObject(traj?.trajectorySummaries) && traj.trajectorySummaries[sessionId]) {
          lsIndexed = true;
        }
      } catch {}
      if (!lsIndexed) {
        try {
          /** @type {any} */
          const conv = await host.rpc.call('product.v1.ConversationService/GetConversation', {
            conversationId: sessionId
          });
          if (conv && (conv.id === sessionId || conv.conversation?.id === sessionId)) {
            lsIndexed = true;
          }
        } catch {}
      }
    }
    if (lsIndexed) {
      return {
        ok: true,
        agentSource: 'antigravity',
        lsIndexed: true,
        cascadeId: sessionId,
        worktreePath
      };
    }
    const transcript = readCliConversationTranscript(sessionId);
    return {
      ok: true,
      agentSource: 'antigravity',
      lsIndexed: false,
      cascadeId: sessionId,
      worktreePath,
      transcriptFound: transcript.found,
      isRunning: transcript.isRunning,
      messages: transcript.messages
    };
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
      const inferredSource = inferProjectSource(body);
      return sessionOrgCore.mutateProject(inferredSource ? { ...body, source: inferredSource } : body);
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

  async function runAutoArchiveSweep(opts = {}) {
    if (autoArchiveInFlight && !opts.force) {
      return autoArchiveInFlight;
    }
    const task = (async () => {
      const cfg = normalizeAutoArchiveSettings(
        isPlainObject(opts.settings) ? opts.settings : host?.settings?.get?.()
      );
      if (!cfg.enabled) {
        return {
          ok: true,
          skipped: true,
          reason: 'DISABLED',
          archivedProjectIds: [],
          skippedProjects: [],
          checkedCount: 0,
          settings: cfg
        };
      }

      const nowMs = (typeof opts.nowMs === 'number' && Number.isFinite(opts.nowMs))
        ? opts.nowMs
        : Date.now();
      const intervalMs = cfg.intervalDays * 24 * 60 * 60 * 1000;
      const gitRunner = typeof opts.gitRunner === 'function' ? opts.gitRunner : runGitAsync;

      const snap = await buildBootstrapPayload({
        includeArchived: false,
        orgOnly: Boolean(opts.useCachedRpc) && hasLoadedRpcSessions,
        skipAutoArchive: true
      });
      if (!snap || snap.ok === false) {
        return {
          ok: false,
          error: 'BOOTSTRAP_UNAVAILABLE',
          archivedProjectIds: [],
          skippedProjects: [],
          checkedCount: 0,
          settings: cfg
        };
      }

      const sessionsByProj = new Map();
      for (const s of (Array.isArray(snap.sessions) ? snap.sessions : [])) {
        if (!s || s.archived || !s.projectId) continue;
        if (!sessionsByProj.has(s.projectId)) sessionsByProj.set(s.projectId, []);
        sessionsByProj.get(s.projectId).push(s);
      }

      const archivedProjectIds = [];
      const skippedProjects = [];
      let checkedCount = 0;

      for (const proj of (Array.isArray(snap.projects) ? snap.projects : [])) {
        if (!proj || proj.archived) continue;
        checkedCount += 1;
        const projSessions = sessionsByProj.get(proj.id) || [];
        if (projSessions.some((s) => isSessionRunningLike(s))) {
          skippedProjects.push({ id: proj.id, reason: 'HAS_RUNNING_SESSION' });
          continue;
        }
        const restoredMs = proj.restoredAt ? Date.parse(proj.restoredAt) : NaN;
        if (Number.isFinite(restoredMs) && restoredMs > 0 && (nowMs - restoredMs) < intervalMs) {
          skippedProjects.push({ id: proj.id, reason: 'RECENTLY_RESTORED', restoredAt: proj.restoredAt });
          continue;
        }
        const latestReplyMs = getProjectLatestReplyMs(proj, projSessions);
        if (latestReplyMs <= 0) {
          skippedProjects.push({ id: proj.id, reason: 'NO_REPLY_TIMESTAMP' });
          continue;
        }
        if ((nowMs - latestReplyMs) < intervalMs) {
          skippedProjects.push({ id: proj.id, reason: 'WITHIN_INTERVAL', latestReplyMs });
          continue;
        }
        if (cfg.onlyCleanProjects) {
          const gitCheck = await inspectProjectGitCleanliness(proj, {
            workspaceOrg,
            gitRunner
          });
          if (!gitCheck.clean) {
            skippedProjects.push({ id: proj.id, reason: gitCheck.reason || 'DIRTY_OR_UNMERGED', dir: gitCheck.dir || null });
            continue;
          }
        }
        const latestOrg = sessionOrgCore.loadPersistedOrg();
        const latestRestoredMap = latestOrg?.restoredProjects || {};
        const checkKeys = [
          proj.id,
          ...(Array.isArray(proj.aliases) ? proj.aliases : []),
          ...(Array.isArray(proj.mergedProjectIds) ? proj.mergedProjectIds : [])
        ];
        const liveRestoredAt = checkKeys.map((k) => latestRestoredMap[k]?.restoredAt).find(Boolean) || null;
        const liveRestoredMs = liveRestoredAt ? Date.parse(liveRestoredAt) : NaN;
        if (Number.isFinite(liveRestoredMs) && liveRestoredMs > 0 && (nowMs - liveRestoredMs) < intervalMs) {
          skippedProjects.push({ id: proj.id, reason: 'RECENTLY_RESTORED', restoredAt: liveRestoredAt });
          continue;
        }
        const archRes = sessionOrgCore.mutateProject({
          action: 'archive',
          id: proj.id,
          archived: true,
          rootPath: proj.rootPath || '',
          workspaceUri: proj.uri || '',
          projectName: proj.name || ''
        });
        if (archRes?.ok) {
          archivedProjectIds.push(proj.id);
        } else {
          skippedProjects.push({ id: proj.id, reason: archRes?.error || 'ARCHIVE_FAILED' });
        }
      }

      lastAutoArchiveRunAt = Date.now();
      return {
        ok: true,
        skipped: false,
        archivedProjectIds,
        skippedProjects,
        checkedCount,
        settings: cfg
      };
    })();
    autoArchiveInFlight = task;
    try {
      return await task;
    } finally {
      if (autoArchiveInFlight === task) {
        autoArchiveInFlight = null;
      }
    }
  }

  function reconcileAutoArchiveTimer() {
    if (autoArchiveTimer) {
      clearInterval(autoArchiveTimer);
      autoArchiveTimer = null;
    }
    const cfg = normalizeAutoArchiveSettings(host?.settings?.get?.());
    if (!cfg.enabled || isTestMode()) return;
    autoArchiveTimer = setInterval(() => {
      void runAutoArchiveSweep().catch(() => {});
    }, AUTO_ARCHIVE_INTERVAL_MS);
    autoArchiveTimer.unref?.();
  }

  reconcileAutoArchiveTimer();
  disposers.push(() => {
    if (autoArchiveTimer) {
      clearInterval(autoArchiveTimer);
      autoArchiveTimer = null;
    }
  });

  if (typeof host?.settings?.onChange === 'function') {
    const stopSettingsSub = host.settings.onChange((nextVals) => {
      const effectiveSettings = isPlainObject(nextVals) ? nextVals : (host?.settings?.get?.() || {});
      const nextIncludeCli = Boolean(effectiveSettings.includeCliSessions);
      if (nextIncludeCli !== lastSettingIncludeCli) {
        lastSettingIncludeCli = nextIncludeCli;
        hasLoadedRpcSessions = false;
        lastRpcIncludeCli = null;
        try {
          host?.events?.emit?.('sidebar:org-updated@1', {
            revision: Date.now(),
            forceSessionSync: true,
            reason: 'include-cli-sessions-changed'
          });
        } catch {}
      }
      const nextShowWorktreeSwarm = effectiveSettings.showWorktreeSwarmWorkers !== false;
      if (nextShowWorktreeSwarm !== lastSettingShowWorktreeSwarm) {
        lastSettingShowWorktreeSwarm = nextShowWorktreeSwarm;
        hasLoadedRpcSessions = false;
        lastRpcIncludeWorktreeSwarm = null;
        try {
          host?.events?.emit?.('sidebar:org-updated@1', {
            revision: Date.now(),
            forceSessionSync: true,
            reason: 'show-worktree-swarm-workers-changed'
          });
        } catch {}
      }
      const nextAutoNameWorktrees = Boolean(effectiveSettings.autoNameWorktrees);
      if (nextAutoNameWorktrees !== lastSettingAutoNameWorktrees) {
        lastSettingAutoNameWorktrees = nextAutoNameWorktrees;
        lastEffectiveAutoNameWorktrees = nextAutoNameWorktrees;
        if (nextAutoNameWorktrees) {
          autoNameCooldownUntil.clear();
          maybeScheduleWorktreeAutoNaming(
            { projects: latestEnrichedProjects, sessions: latestEnrichedSessions },
            { force: true, enabled: true }
          );
        } else {
          autoNameQueue.clear();
        }
      }
      const nextCliTrustedSignature = makeCliTrustedSignature(
        effectiveSettings.includeCliTrustedProjects,
        readCliTrustedFilterLists(effectiveSettings)
      );
      if (nextCliTrustedSignature !== lastSettingCliTrustedSignature) {
        lastSettingCliTrustedSignature = nextCliTrustedSignature;
        lastBootstrapCliTrustedSignature = null;
        try {
          host?.events?.emit?.('sidebar:org-updated@1', {
            revision: Date.now(),
            forceSessionSync: true,
            reason: 'include-cli-trusted-projects-changed'
          });
        } catch {}
      }
      reconcileAutoArchiveTimer();
      const cfg = normalizeAutoArchiveSettings(nextVals || host?.settings?.get?.());
      if (cfg.enabled) {
        void runAutoArchiveSweep({ settings: nextVals }).catch(() => {});
      }
      if (!syncingExposureFromHost && typeof host?.workspace?.setWorktreeExposureConfig === 'function') {
        const nextExp = normalizeWorktreeExposureSettings(effectiveSettings);
        const nextExpSig = JSON.stringify(nextExp);
        if (nextExpSig !== lastSyncedExposureSig) {
          lastSyncedExposureSig = nextExpSig;
          syncingExposureToHost = true;
          Promise.resolve(host.workspace.setWorktreeExposureConfig(/** @type {any} */ (nextExp)))
            .then(async () => {
              if (typeof host?.workspace?.listWorktreeSessions === 'function') {
                latestWorktreeSessionsSnapshot = await host.workspace.listWorktreeSessions({ refresh: false });
              }
              host?.events?.emit?.('sidebar:org-updated@1', {
                revision: Date.now(),
                reason: 'worktree-exposure-changed'
              });
            })
            .catch(() => {})
            .finally(() => {
              syncingExposureToHost = false;
            });
        }
      }
    });
    if (typeof stopSettingsSub === 'function') disposers.push(stopSettingsSub);
  }

  const syncExposureFromHostSnapshot = async (exposure) => {
    if (!isPlainObject(exposure) || syncingExposureToHost) return;
    const normalized = normalizeWorktreeExposureSettings(exposure);
    const sig = JSON.stringify(normalized);
    if (sig === lastSyncedExposureSig) return;
    lastSyncedExposureSig = sig;
    if (typeof host?.settings?.update === 'function') {
      syncingExposureFromHost = true;
      try {
        await host.settings.update({
          worktreeExposureEnabled: normalized.enabled,
          worktreeExposureMode: normalized.mode,
          worktreeExposureIncludePaths: normalized.includePaths,
          worktreeExposureExcludePaths: normalized.excludePaths
        });
      } catch {} finally {
        syncingExposureFromHost = false;
      }
    }
  };

  if (typeof host?.state?.subscribe === 'function') {
    const stopWtSub = host.state.subscribe('state:host.worktree-sessions@1', (/** @type {any} */ snap) => {
      if (isPlainObject(snap)) {
        latestWorktreeSessionsSnapshot = snap;
        void syncExposureFromHostSnapshot(snap.exposure);
      }
    });
    if (typeof stopWtSub === 'function') disposers.push(stopWtSub);
  }

  if (typeof host?.events?.on === 'function') {
    const stopWtEvt = host.events.on('host:worktree-sessions-changed@1', (/** @type {any} */ evt) => {
      if (isPlainObject(evt)) {
        latestWorktreeSessionsSnapshot = {
          exposure: evt.exposure || latestWorktreeSessionsSnapshot?.exposure || null,
          items: Array.isArray(evt.items) ? evt.items : (latestWorktreeSessionsSnapshot?.items || []),
          count: Array.isArray(evt.items) ? evt.items.length : (latestWorktreeSessionsSnapshot?.count || 0),
          updatedAt: evt.updatedAt || new Date().toISOString()
        };
        if (evt.exposure) void syncExposureFromHostSnapshot(evt.exposure);
        if (worktreeSessionsEmitTimer) clearTimeout(worktreeSessionsEmitTimer);
        worktreeSessionsEmitTimer = setTimeout(() => {
          worktreeSessionsEmitTimer = null;
          try {
            host?.events?.emit?.('sidebar:org-updated@1', {
              revision: Date.now(),
              reason: 'worktree-sessions-changed'
            });
          } catch {}
        }, 60);
      }
    });
    if (typeof stopWtEvt === 'function') disposers.push(stopWtEvt);
  }

  if (typeof host?.workspace?.listWorktreeSessions === 'function') {
    void host.workspace.listWorktreeSessions({ refresh: false })
      .then((snap) => {
        if (isPlainObject(snap)) {
          latestWorktreeSessionsSnapshot = snap;
          void syncExposureFromHostSnapshot(snap.exposure);
        }
      })
      .catch(() => {});
  }

  // Register §6.2 Bridge routes
  if (host?.bridge?.registerRoute) {
    const bridgeAny = /** @type {any} */ (host.bridge);
    disposers.push(bridgeAny.registerRoute('/bootstrap', (/** @type {any} */ body) => buildBootstrapPayload(body)));
    disposers.push(bridgeAny.registerRoute('/org/group', (/** @type {any} */ body) => {
      if (isPlainObject(body) && String(body.action || '').trim().toLowerCase() === 'assign') {
        const inferredSource = inferProjectSource(body);
        if (inferredSource) return sessionOrgCore.mutateGroup({ ...body, source: inferredSource });
      }
      return sessionOrgCore.mutateGroup(body);
    }));
    disposers.push(bridgeAny.registerRoute('/org/project', (/** @type {any} */ body) => handleProjectMutate(body)));
    disposers.push(bridgeAny.registerRoute('/org/worktree/archive', (/** @type {any} */ body) => handleWorktreeArchive(body)));
    disposers.push(bridgeAny.registerRoute('/org/worktree/rename', (/** @type {any} */ body) => handleWorktreeRename(body)));
    disposers.push(bridgeAny.registerRoute('/org/auto-archive/run', (/** @type {any} */ body) => runAutoArchiveSweep(isPlainObject(body) ? body : {})));
    disposers.push(bridgeAny.registerRoute('/project/remote/preflight', (/** @type {any} */ body) => remoteProvisioner.preflight(body || {})));
    disposers.push(bridgeAny.registerRoute('/project/remote/github-repos', (/** @type {any} */ body) => remoteProvisioner.listGithubRepos(body || {})));
    disposers.push(bridgeAny.registerRoute('/project/remote/browse', (/** @type {any} */ body) => remoteProvisioner.browseDirectory(body || {})));
    disposers.push(bridgeAny.registerRoute('/project/local/browse', (/** @type {any} */ body) => remoteProvisioner.browseDirectory(body || {})));
    disposers.push(bridgeAny.registerRoute('/project/local/pick-dir', (/** @type {any} */ body) => remoteProvisioner.pickLocalDirectory(body || {})));
    disposers.push(bridgeAny.registerRoute('/project/remote/start', (/** @type {any} */ body) => remoteProvisioner.startJob(body || {})));
    disposers.push(bridgeAny.registerRoute('/project/remote/job', (/** @type {any} */ body) => remoteProvisioner.getJob(body?.jobId)));
    disposers.push(bridgeAny.registerRoute('/project/remote/cancel', (/** @type {any} */ body) => remoteProvisioner.cancelJob(body?.jobId)));
    disposers.push(bridgeAny.registerRoute('/org/collapse', (/** @type {any} */ body) => sessionOrgCore.setNodeCollapsed(body)));
    disposers.push(bridgeAny.registerRoute('/org/pin', (/** @type {any} */ body) => handleTogglePin(body)));
    disposers.push(bridgeAny.registerRoute('/org/reorder', (/** @type {any} */ body) => {
      const payload = isPlainObject(body) ? { ...body } : {};
      if (payload.targetType === 'session' && payload.containerId !== '__pinned__' && !payload.sessionContainers) {
        payload.sessionContainers = buildSessionContainersMap(payload.orderedIds || [], payload.containerId || '');
      }
      if (isPlainObject(payload.movedProject)) {
        const inferredSource = inferProjectSource(payload.movedProject);
        if (inferredSource) {
          payload.movedProject = { ...payload.movedProject, source: inferredSource };
        }
      }
      return sessionOrgCore.reorderOrg(payload);
    }));
    disposers.push(bridgeAny.registerRoute('/session/create', (/** @type {any} */ body) => handleSessionCreate(body)));
    disposers.push(bridgeAny.registerRoute('/session/fork', (/** @type {any} */ body) => handleSessionFork(body)));
    disposers.push(bridgeAny.registerRoute('/session/move-project', (/** @type {any} */ body) => handleSessionMoveProject(body)));
    disposers.push(bridgeAny.registerRoute('/session/rename', (/** @type {any} */ body) => handleSessionRename(body)));
    disposers.push(bridgeAny.registerRoute('/session/archive', (/** @type {any} */ body) => handleSessionArchive(body)));
    disposers.push(bridgeAny.registerRoute('/session/delete', (/** @type {any} */ body) => handleSessionDelete(body)));
    disposers.push(bridgeAny.registerRoute('/session/mark-read', (/** @type {any} */ body) => {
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
        lastReadStepCount: stepCount,
        forceUnread: false,
        updatedAt: new Date().toISOString()
      });
      if (matched) matched.unread = false;
      persistActivityState();
      publishReadStateToHost();
      return { ok: true, cascadeId, unread: false };
    }));
    disposers.push(bridgeAny.registerRoute('/session/mark-unread', (/** @type {any} */ body) => {
      const cascadeId = String(body?.cascadeId || '').trim();
      if (!cascadeId) {
        return { ok: false, statusCode: 400, error: 'INVALID_CASCADE_ID' };
      }
      const matched = latestSessions.find((s) => s.cascadeId === cascadeId) || null;
      const prev = sessionReadMap.get(cascadeId) || {};
      sessionReadMap.set(cascadeId, {
        lastReadAt: prev.lastReadAt || null,
        lastReadStepCount: prev.lastReadStepCount || 0,
        forceUnread: true,
        updatedAt: new Date().toISOString()
      });
      if (matched) matched.unread = true;
      persistActivityState();
      publishReadStateToHost();
      return { ok: true, cascadeId, unread: true };
    }));
    disposers.push(bridgeAny.registerRoute('/worktree/list', (/** @type {any} */ body) => handleWorktreeList(body)));
    disposers.push(bridgeAny.registerRoute('/worktree/mutate', (/** @type {any} */ body) => handleWorktreeMutate(body), { timeoutMs: 300000 }));
    disposers.push(bridgeAny.registerRoute('/worktree/background-inspect', (/** @type {any} */ body) => handleBackgroundInspect(body)));
    disposers.push(bridgeAny.registerRoute('/workspace/open-window', (/** @type {any} */ body) => handleOpenWindow(body)));
    disposers.push(bridgeAny.registerRoute('/workspace/reveal', (/** @type {any} */ body) => handleRevealInFinder(body)));
    disposers.push(bridgeAny.registerRoute('/health', (/** @type {any} */ body) => {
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

    disposers.push(host.commands.register('sidebar.validate-worktree-path', async (/** @type {any} */ payload = {}) => {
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

    disposers.push(host.commands.register('sidebar.browse-worktree-path', async (/** @type {any} */ payload = {}) => {
      const { defaultPath, title } = resolveWorktreeBrowseOptions(payload, host, workspaceOrg);
      return remoteProvisioner.pickLocalDirectory({ defaultPath, title });
    }));

    disposers.push(host.commands.register('sidebar.browse-cli-project-path', async (/** @type {any} */ payload = {}) => {
      const locale = resolveNodeLocale(payload, host);
      const fieldKey = payload?.fieldKey === 'cliTrustedProjectsBlocklist'
        ? 'cliTrustedProjectsBlocklist'
        : 'cliTrustedProjectsAllowlist';
      const values = isPlainObject(payload?.values) ? payload.values : (host?.settings?.get?.() || {});
      let defaultPath = typeof payload?.defaultPath === 'string' ? payload.defaultPath.trim() : '';
      if (!defaultPath) {
        const entries = parsePathFilterList(values[fieldKey]);
        for (let i = entries.length - 1; i >= 0; i -= 1) {
          const entry = entries[i];
          if (!/[*?]/.test(entry)) {
            defaultPath = entry;
            break;
          }
        }
      }
      const isEn = String(locale || '').toLowerCase().startsWith('en');
      const title = typeof payload?.title === 'string' && payload.title.trim()
        ? payload.title.trim()
        : (fieldKey === 'cliTrustedProjectsBlocklist'
          ? (isEn ? 'Select CLI Blocklist Folder' : '选择 CLI 黑名单目录')
          : (isEn ? 'Select CLI Allowlist Folder' : '选择 CLI 白名单目录'));
      return remoteProvisioner.pickLocalDirectory({ defaultPath, title });
    }));

    disposers.push(host.commands.register('sidebar.browse-worktree-exposure-path', async (/** @type {any} */ payload = {}) => {
      const locale = resolveNodeLocale(host, payload?.locale);
      const fieldKey = String(payload?.fieldKey || '') === 'worktreeExposureExcludePaths'
        ? 'worktreeExposureExcludePaths'
        : 'worktreeExposureIncludePaths';
      const values = isPlainObject(payload?.values) ? payload.values : (host?.settings?.get?.() || {});
      let defaultPath = typeof payload?.defaultPath === 'string' ? payload.defaultPath.trim() : '';
      if (!defaultPath) {
        const entries = parsePathFilterList(values[fieldKey]);
        for (let i = entries.length - 1; i >= 0; i -= 1) {
          const entry = entries[i];
          if (!/[*?]/.test(entry)) {
            defaultPath = entry;
            break;
          }
        }
      }
      const isEn = String(locale || '').toLowerCase().startsWith('en');
      const title = typeof payload?.title === 'string' && payload.title.trim()
        ? payload.title.trim()
        : (fieldKey === 'worktreeExposureExcludePaths'
          ? (isEn ? 'Select Worktree Blocklist Folder' : '选择工作树黑名单目录')
          : (isEn ? 'Select Worktree Allowlist Folder' : '选择工作树白名单目录'));
      return remoteProvisioner.pickLocalDirectory({ defaultPath, title });
    }));
  }

  if (host?.services?.provide) {
    const stopSvc = await host.services.provide('sidebar-node', {
      bootstrap: (opts) => buildBootstrapPayload(opts),
      refreshWorktrees: () => buildBootstrapPayload({ refreshWorktrees: true }),
      toggleViewMode: (mode) => host.commands?.execute?.('sidebar.toggle-view', [mode]),
      runAutoArchive: (opts) => runAutoArchiveSweep(isPlainObject(opts) ? opts : {})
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
  resolveWorktreeBrowseOptions,
  resolveWorktreeTarget,
  extractModelCatalog,
  resolveModelFromCatalog,
  selectFastAutoNameModels,
  buildWorktreeAutoNameSignature,
  buildWorktreeAutoNamePrompt,
  cleanAutoWorktreeName,
  normalizeLocaleTag,
  tNode,
  getSessionLatestReplyMs,
  getProjectLatestReplyMs,
  normalizeAutoArchiveSettings,
  normalizeWorktreeExposureSettings,
  extractUtf8TextFromProtoPayload,
  readCliConversationTranscript,
  inspectGitDirCleanliness,
  inspectProjectGitCleanliness
};
