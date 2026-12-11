// @ts-check
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { execFile } = require('child_process');
const {
  getStateDir,
  getMarketplaceSourcesPath,
  getMarketplaceSecretsPath,
  getMarketplaceCatalogCachePath,
  isTestMode,
  redactUrl,
  isLoopbackOrLocalUrl
} = require('./paths');
const { safeReadJsonSync, safeWriteJsonSync, withFileLockSync } = require('./storage');
const { validateManifest } = require('../contracts/manifest-validator');
const { parseSemver, compareSemver } = require('../contracts/semver');
const {
  loadBundledRegistry,
  mergeOfficialRegistry,
  loadRegistry,
  assertSafeSubpath,
  readManifestFromDir,
  encodeNpmPackagePath
} = require('./installer');
const { parseTarBuffer } = require('./tar');

const OFFICIAL_SOURCE_ID = 'official';
const DEFAULT_OFFICIAL_REGISTRY_URL = 'https://raw.githubusercontent.com/agy-daddy/agy-daddy/main/agy-daddy-registry/registry.json';
const DEFAULT_TTL_MS = 15 * 60 * 1000;
const JSON_TIMEOUT_MS = 10000;
const TARBALL_TIMEOUT_MS = 60000;
const GIT_LS_REMOTE_TIMEOUT_MS = 15000;
const GIT_CLONE_TIMEOUT_MS = 30000;
const NO_EOL_CONVERSION_CLONE_ARGS = ['-c', 'core.autocrlf=false', '-c', 'core.eol=lf'];
const MAX_JSON_BYTES = 8 * 1024 * 1024;
const MAX_TARBALL_BYTES = 64 * 1024 * 1024;
const MAX_GIT_BUFFER_BYTES = 8 * 1024 * 1024;
const MAX_ENTRIES_PER_SOURCE = 200;
const MAX_NPM_PACKAGES = 50;
const REFRESH_CONCURRENCY = 4;

const SOURCE_ID_RE = /^(?:official|src_[a-f0-9]{8,16}|[a-z0-9][a-z0-9_-]{1,31})$/;
const GITHUB_SLUG_PART_RE = /^[a-zA-Z0-9._-]+$/;
const NPM_PKG_RE = /^(?:@[a-z0-9~_-][a-z0-9._~-]*\/)?[a-z0-9~_-][a-z0-9._~-]*$/;
const NPM_SCOPE_RE = /^@[a-z0-9][a-z0-9._-]*$/;
const DIST_TAG_RE = /^[a-zA-Z0-9._-]{1,64}$/;
const SCP_GIT_RE = /^[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+:[a-zA-Z0-9._/-]+$/;
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const COMMIT_SHA_RE = /^[0-9a-f]{7,40}$/i;

const { redact } = require('./redactor');

function makeSourceError(code, message, extra = {}) {
  const err = /** @type {Error & Record<string, any>} */ (new Error(message || code));
  err.code = code;
  Object.assign(err, extra);
  return err;
}

function pickLocaleText(val, fallback = '') {
  if (typeof val === 'string') return val;
  if (val && typeof val === 'object') {
    return String(val['zh-CN'] || val.en || Object.values(val)[0] || fallback);
  }
  return fallback;
}

function redactSecretsFromText(text, tokens = []) {
  return redact(String(text || ''), {
    extraSecrets: Array.isArray(tokens) ? tokens : [],
    minExtraSecretLength: 4
  });
}

function makeDefaultOfficialSource(nowIso = new Date().toISOString()) {
  return {
    id: OFFICIAL_SOURCE_ID,
    type: 'official',
    name: 'Agy-Daddy 官方源',
    enabled: true,
    priority: 0,
    builtIn: true,
    config: {},
    createdAt: nowIso,
    updatedAt: nowIso
  };
}

function makeIdleSyncState() {
  return {
    status: 'idle',
    lastSyncedAt: null,
    pluginCount: 0,
    errorCode: null,
    errorMessage: null,
    warnings: []
  };
}

function normalizeHttpUrlStrict(raw, fieldName) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw makeSourceError('SOURCE_INVALID_CONFIG', `${fieldName} 必须是合法的 http:// 或 https:// 地址`, {
      fieldErrors: { [fieldName]: '请输入合法的 http:// 或 https:// 地址' }
    });
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw makeSourceError('SOURCE_INVALID_CONFIG', `${fieldName} 仅支持 http:// 或 https:// 协议`, {
      fieldErrors: { [fieldName]: '仅支持 http:// 或 https:// 协议' }
    });
  }
  if (parsed.username || parsed.password) {
    throw makeSourceError('SOURCE_UNSAFE_INPUT', '检测到 URL 中包含内嵌账号或密码，请改用 Token 字段配置凭据', {
      fieldErrors: { [fieldName]: '禁止在 URL 中内嵌账号密码，请使用 Token 字段' }
    });
  }
  return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
}

function validateGitRef(rawRef) {
  const ref = String(rawRef || '').trim();
  if (!ref) return '';
  if (ref.length > 128) {
    throw makeSourceError('SOURCE_INVALID_CONFIG', '分支/Tag/Commit (ref) 长度不能超过 128 个字符', {
      fieldErrors: { ref: '长度不能超过 128 个字符' }
    });
  }
  if (
    ref.startsWith('-') ||
    /\s/.test(ref) ||
    CONTROL_CHAR_RE.test(ref) ||
    ref.includes('..') ||
    ref.includes(':') ||
    ref.includes('\\') ||
    ref.includes('~') ||
    ref.includes('^') ||
    ref.includes('?') ||
    ref.includes('*') ||
    ref.includes('[') ||
    ref.includes('@{')
  ) {
    throw makeSourceError(
      ref.startsWith('-') || CONTROL_CHAR_RE.test(ref) ? 'SOURCE_UNSAFE_INPUT' : 'SOURCE_INVALID_CONFIG',
      '分支或引用（ref）包含非法字符或前导 "-"',
      { fieldErrors: { ref: '不能以 "-" 开头，且不能包含空格、控制字符、..、:、\\ 等非法字符' } }
    );
  }
  return ref;
}

function validateSubpathOptional(rawSubpath) {
  const sub = String(rawSubpath || '').trim();
  if (!sub) return '';
  try {
    return assertSafeSubpath(sub);
  } catch {
    throw makeSourceError('SOURCE_UNSAFE_INPUT', '子目录路径不合法（禁止包含 .. 或绝对路径）', {
      fieldErrors: { subpath: '子目录路径不合法（禁止包含 ..、反斜杠或绝对路径）' }
    });
  }
}

function normalizeGitHubRepoInput(rawRepo) {
  const raw = String(rawRepo || '').trim();
  if (!raw) {
    throw makeSourceError('SOURCE_INVALID_CONFIG', 'GitHub 仓库格式无效，请输入 owner/repo 或完整 https://github.com/owner/repo 地址', {
      fieldErrors: { repo: '请输入 GitHub 仓库（owner/repo 或 https://github.com/owner/repo）' }
    });
  }
  if (raw.startsWith('-') || /\s/.test(raw) || CONTROL_CHAR_RE.test(raw)) {
    throw makeSourceError('SOURCE_UNSAFE_INPUT', 'GitHub 仓库参数包含不安全字符', {
      fieldErrors: { repo: '仓库地址包含非法字符' }
    });
  }

  let slug = raw;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(raw)) {
    let parsed;
    try {
      parsed = new URL(raw);
    } catch {
      throw makeSourceError('SOURCE_INVALID_CONFIG', 'GitHub 仓库格式无效，请输入 owner/repo 或完整 https://github.com/owner/repo 地址', {
        fieldErrors: { repo: '请输入合法的 GitHub 仓库地址' }
      });
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw makeSourceError('SOURCE_INVALID_CONFIG', 'GitHub 仓库仅支持 https:// 地址或 owner/repo 格式', {
        fieldErrors: { repo: '仅支持 owner/repo 或 https://github.com/owner/repo' }
      });
    }
    if (parsed.username || parsed.password) {
      throw makeSourceError('SOURCE_UNSAFE_INPUT', '禁止在仓库 URL 中内嵌账号密码，请使用 Token 字段', {
        fieldErrors: { repo: '禁止在 URL 中内嵌账号密码' }
      });
    }
    const host = parsed.hostname.toLowerCase();
    if (host !== 'github.com' && host !== 'www.github.com') {
      throw makeSourceError('SOURCE_INVALID_CONFIG', '非 github.com 域名请改选「自定义 Git」来源', {
        fieldErrors: { repo: '非 github.com 域名请改选「自定义 Git」来源' }
      });
    }
    slug = parsed.pathname.replace(/^\/+/, '');
  }

  slug = slug.replace(/\/+$/, '').replace(/\.git$/i, '');
  const parts = slug.split('/').filter(Boolean);
  if (parts.length !== 2) {
    throw makeSourceError('SOURCE_INVALID_CONFIG', 'GitHub 仓库格式无效，请输入 owner/repo 或完整 https://github.com/owner/repo 地址', {
      fieldErrors: { repo: '请输入 owner/repo 或完整 https://github.com/owner/repo 地址' }
    });
  }
  const [owner, repo] = parts;
  if (
    !GITHUB_SLUG_PART_RE.test(owner) ||
    !GITHUB_SLUG_PART_RE.test(repo) ||
    owner === '.' ||
    owner === '..' ||
    repo === '.' ||
    repo === '..'
  ) {
    throw makeSourceError('SOURCE_INVALID_CONFIG', 'GitHub 仓库格式无效，请输入 owner/repo 或完整 https://github.com/owner/repo 地址', {
      fieldErrors: { repo: 'owner 与 repo 仅允许字母、数字、.、_、-' }
    });
  }
  return `${owner}/${repo}`;
}

function validateGitRepoUrl(rawUrl) {
  const url = String(rawUrl || '').trim();
  if (!url) {
    throw makeSourceError('SOURCE_INVALID_CONFIG', '请输入 Git 仓库地址', {
      fieldErrors: { repoUrl: '请输入 Git 仓库地址' }
    });
  }
  if (url.length > 512) {
    throw makeSourceError('SOURCE_INVALID_CONFIG', 'Git 仓库地址长度不能超过 512 个字符', {
      fieldErrors: { repoUrl: '仓库地址不能超过 512 个字符' }
    });
  }
  if (
    url.startsWith('-') ||
    /\s/.test(url) ||
    CONTROL_CHAR_RE.test(url) ||
    url.includes('::') ||
    /[`$;|&<>]/.test(url)
  ) {
    throw makeSourceError('SOURCE_UNSAFE_INPUT', '检测到不安全的 Git 仓库地址或协议参数，已拦截保存', {
      fieldErrors: { repoUrl: '禁止前导 "-"、空白字符、ext:: 或特殊 shell 元字符' }
    });
  }

  if (url.startsWith('http://') || url.startsWith('https://')) {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      throw makeSourceError('SOURCE_INVALID_CONFIG', 'Git HTTP(S) 仓库地址格式无效', {
        fieldErrors: { repoUrl: '请输入合法的 http(s):// Git 仓库地址' }
      });
    }
    if (parsed.username || parsed.password) {
      throw makeSourceError('SOURCE_UNSAFE_INPUT', '禁止在仓库 URL 中内嵌账号密码，请改用 username 与 token 字段', {
        fieldErrors: { repoUrl: '禁止在 URL 中内嵌账号密码，请使用 Token 字段' }
      });
    }
    if (!parsed.hostname || !parsed.pathname || parsed.pathname === '/') {
      throw makeSourceError('SOURCE_INVALID_CONFIG', 'Git 仓库地址缺少完整仓库路径', {
        fieldErrors: { repoUrl: '请输入包含仓库路径的完整地址' }
      });
    }
    return { repoUrl: url, protocol: parsed.protocol };
  }

  if (url.startsWith('ssh://')) {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      throw makeSourceError('SOURCE_INVALID_CONFIG', 'SSH 仓库地址格式无效', {
        fieldErrors: { repoUrl: '请输入合法的 ssh:// 仓库地址' }
      });
    }
    if (!parsed.hostname || !parsed.pathname || parsed.pathname === '/') {
      throw makeSourceError('SOURCE_INVALID_CONFIG', 'SSH 仓库地址缺少主机或路径', {
        fieldErrors: { repoUrl: '请输入完整 ssh://user@host/path 地址' }
      });
    }
    return { repoUrl: url, protocol: 'ssh:' };
  }

  if (url.startsWith('file://')) {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      throw makeSourceError('SOURCE_INVALID_CONFIG', 'file:// 仓库地址格式无效', {
        fieldErrors: { repoUrl: '请输入合法的 file:// 仓库地址' }
      });
    }
    if (parsed.protocol !== 'file:') {
      throw makeSourceError('SOURCE_INVALID_CONFIG', 'file:// 仓库地址格式无效', {
        fieldErrors: { repoUrl: '请输入合法的 file:// 仓库地址' }
      });
    }
    return { repoUrl: url, protocol: 'file:' };
  }

  if (SCP_GIT_RE.test(url)) {
    const colonIdx = url.indexOf(':');
    const pathPart = url.slice(colonIdx + 1);
    if (pathPart.startsWith('-') || pathPart.split('/').some((seg) => seg === '..')) {
      throw makeSourceError('SOURCE_UNSAFE_INPUT', '检测到不安全的 SCP Git 路径，已拦截保存', {
        fieldErrors: { repoUrl: '仓库路径不可包含 .. 或前导 -' }
      });
    }
    return { repoUrl: url, protocol: 'scp:' };
  }

  throw makeSourceError('SOURCE_INVALID_CONFIG', '仓库地址协议不受支持，仅允许 https、http、ssh、git@ 或 file', {
    fieldErrors: { repoUrl: '仓库地址协议不受支持，仅允许 https://、http://、ssh://、git@ 或 file://' }
  });
}

function extractRepoBasename(repoUrl) {
  const clean = String(repoUrl || '').replace(/\/+$/, '').replace(/\.git$/i, '');
  const parts = clean.split(/[/:]/).filter(Boolean);
  return parts[parts.length - 1] || 'repository';
}

function computeCanonicalKey(type, config) {
  if (type === 'official') return 'official';
  if (type === 'github') {
    return `github:${String(config.repo || '').toLowerCase()}#${config.ref || ''}#${config.subpath || ''}`;
  }
  if (type === 'npm') {
    const base = String(config.registryUrl || '').toLowerCase();
    const tag = config.distTag || 'latest';
    if (config.discoverMode === 'search') {
      return `npm:${base}:search:${String(config.scope || '').toLowerCase()}:${String(config.keyword || '').toLowerCase()}:${tag}`;
    }
    return `npm:${base}:pkg:${[...(config.packages || [])].sort().join(',')}:${tag}`;
  }
  if (type === 'git') {
    const normUrl = String(config.repoUrl || '').replace(/\/+$/, '').replace(/\.git$/i, '');
    return `git:${normUrl}#${config.ref || ''}#${config.subpath || ''}`;
  }
  return '';
}

function resolveOfficialRegistryUrl(options = {}) {
  const candidates = [
    options?.officialRegistryUrl,
    process.env.AGY_DADDY_OFFICIAL_REGISTRY_URL
  ];
  for (const raw of candidates) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    try {
      const u = new URL(raw.trim());
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        return u.toString();
      }
    } catch {}
  }
  return DEFAULT_OFFICIAL_REGISTRY_URL;
}

function buildTargetSummary(source, options = {}) {
  if (!source) return '';
  if (source.type === 'official') {
    const url = resolveOfficialRegistryUrl(options);
    if (url === DEFAULT_OFFICIAL_REGISTRY_URL) {
      return 'agy-daddy/agy-daddy (agy-daddy-registry/registry.json · 离线兜底内置清单)';
    }
    return `${redactUrl(url)} · 离线兜底内置清单`;
  }
  const cfg = source.config || {};
  if (source.type === 'github') {
    const refPart = cfg.ref ? `#${cfg.ref}` : '';
    const subPart = cfg.subpath ? `:${cfg.subpath}` : '';
    return `${cfg.repo || ''}${refPart}${subPart}`;
  }
  if (source.type === 'npm') {
    if (cfg.discoverMode === 'search') {
      const q = [cfg.scope, cfg.keyword].filter(Boolean).join(' ');
      return `${cfg.registryUrl || ''} (${q})`;
    }
    const pkgs = Array.isArray(cfg.packages) ? cfg.packages : [];
    const preview = pkgs.length <= 2 ? pkgs.join(', ') : `${pkgs.slice(0, 2).join(', ')} 等 ${pkgs.length} 个包`;
    return `${cfg.registryUrl || ''} (${preview})`;
  }
  if (source.type === 'git') {
    const refPart = cfg.ref ? `#${cfg.ref}` : '';
    const subPart = cfg.subpath ? `:${cfg.subpath}` : '';
    return `${redactUrl(cfg.repoUrl || '')}${refPart}${subPart}`;
  }
  return '';
}

function normalizePackagesInput(rawPackages) {
  let list = [];
  if (Array.isArray(rawPackages)) {
    list = rawPackages.map((p) => String(p || '').trim());
  } else if (typeof rawPackages === 'string') {
    list = rawPackages.split(/[\r\n,]+/).map((p) => p.trim());
  }
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (!item || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

function validateAndNormalizeSourceInput(input, options = {}) {
  const existing = options.existing || null;
  const existingHasToken = Boolean(options.existingHasToken);
  const raw = input && typeof input === 'object' ? input : {};
  const isEdit = Boolean(existing);

  if (existing && existing.id === OFFICIAL_SOURCE_ID) {
    if (raw.type !== undefined && raw.type !== 'official') {
      throw makeSourceError('SOURCE_BUILTIN_IMMUTABLE', '系统内置官方源不可删除或修改核心配置，仅支持启用或停用');
    }
    if (raw.config && typeof raw.config === 'object' && Object.keys(raw.config).length > 0) {
      throw makeSourceError('SOURCE_BUILTIN_IMMUTABLE', '系统内置官方源不可删除或修改核心配置，仅支持启用或停用');
    }
    if (raw.priority !== undefined && Number(raw.priority) !== 0) {
      throw makeSourceError('SOURCE_BUILTIN_IMMUTABLE', '系统内置官方源不可删除或修改核心配置，仅支持启用或停用');
    }
    const enabled = raw.enabled !== undefined ? Boolean(raw.enabled) : existing.enabled !== false;
    return {
      source: {
        ...existing,
        enabled,
        priority: 0,
        builtIn: true,
        config: {},
        updatedAt: new Date().toISOString()
      },
      tokenAction: 'keep',
      tokenValue: '',
      canonicalKey: 'official'
    };
  }

  const type = String(raw.type || existing?.type || '').trim();
  if (!['github', 'npm', 'git'].includes(type)) {
    throw makeSourceError('SOURCE_INVALID_CONFIG', '来源类型必须为 github、npm 或 git', {
      fieldErrors: { type: '请选择有效的来源类型（GitHub / npm / 自定义 Git）' }
    });
  }
  if (isEdit && raw.type !== undefined && raw.type !== existing.type) {
    throw makeSourceError('SOURCE_INVALID_CONFIG', '来源创建后不可变更类型', {
      fieldErrors: { type: '来源创建后不可变更类型' }
    });
  }

  const rawCfg = raw.config && typeof raw.config === 'object' && !Array.isArray(raw.config) ? raw.config : {};
  const clearToken = raw.clearToken === true;
  const hasNewToken = typeof raw.token === 'string' && raw.token.trim().length > 0;
  const newTokenVal = hasNewToken ? raw.token.trim() : '';
  const effectiveHasToken = hasNewToken || (!clearToken && existingHasToken);

  let normalizedConfig = {};
  let defaultName = '';

  if (type === 'github') {
    const repo = normalizeGitHubRepoInput(rawCfg.repo !== undefined ? rawCfg.repo : existing?.config?.repo);
    const ref = validateGitRef(rawCfg.ref !== undefined ? rawCfg.ref : existing?.config?.ref);
    const subpath = validateSubpathOptional(rawCfg.subpath !== undefined ? rawCfg.subpath : existing?.config?.subpath);
    const mirrorRaw = rawCfg.mirrorUrl !== undefined ? rawCfg.mirrorUrl : existing?.config?.mirrorUrl;
    const mirrorUrl = mirrorRaw ? normalizeHttpUrlStrict(mirrorRaw, 'mirrorUrl') : '';
    normalizedConfig = { repo, ref, subpath, mirrorUrl };
    defaultName = `GitHub: ${repo}`;
  } else if (type === 'npm') {
    const regInput = rawCfg.registryUrl !== undefined
      ? rawCfg.registryUrl
      : (existing?.config?.registryUrl !== undefined ? existing.config.registryUrl : 'https://registry.npmjs.org');
    if (typeof regInput !== 'string' || !regInput.trim()) {
      throw makeSourceError('SOURCE_INVALID_CONFIG', '请输入合法的 http:// 或 https:// Registry 地址', {
        fieldErrors: { registryUrl: 'Registry URL 不能为空' }
      });
    }
    const registryUrl = normalizeHttpUrlStrict(regInput, 'registryUrl');
    const discoverMode = String(
      rawCfg.discoverMode !== undefined ? rawCfg.discoverMode : (existing?.config?.discoverMode || 'packages')
    ).trim();
    if (discoverMode !== 'packages' && discoverMode !== 'search') {
      throw makeSourceError('SOURCE_INVALID_CONFIG', 'npm 发现模式必须为 packages 或 search', {
        fieldErrors: { discoverMode: '请选择指定包名或按 Scope/关键词搜索' }
      });
    }

    const packages = normalizePackagesInput(
      rawCfg.packages !== undefined ? rawCfg.packages : existing?.config?.packages
    );
    const scope = String(rawCfg.scope !== undefined ? rawCfg.scope : (existing?.config?.scope || '')).trim();
    const keyword = String(rawCfg.keyword !== undefined ? rawCfg.keyword : (existing?.config?.keyword || '')).trim();
    const distTagRaw = String(
      rawCfg.distTag !== undefined ? rawCfg.distTag : (existing?.config?.distTag || 'latest')
    ).trim();
    const distTag = distTagRaw || 'latest';

    if (!DIST_TAG_RE.test(distTag)) {
      throw makeSourceError('SOURCE_INVALID_CONFIG', 'distTag 格式无效，仅允许字母、数字、.、_、-', {
        fieldErrors: { distTag: 'distTag 仅允许字母、数字、.、_、-，长度 1–64' }
      });
    }

    if (discoverMode === 'packages') {
      if (packages.length === 0) {
        throw makeSourceError('SOURCE_INVALID_CONFIG', '请至少填写 1 个 npm 包名', {
          fieldErrors: { packages: '指定包名模式下至少填写 1 个包名' }
        });
      }
      if (packages.length > MAX_NPM_PACKAGES) {
        throw makeSourceError('SOURCE_INVALID_CONFIG', `单来源最多指定 ${MAX_NPM_PACKAGES} 个 npm 包`, {
          fieldErrors: { packages: `最多支持 ${MAX_NPM_PACKAGES} 个包名` }
        });
      }
      for (const pkg of packages) {
        if (pkg.length > 214 || pkg.includes('..') || !NPM_PKG_RE.test(pkg)) {
          throw makeSourceError('SOURCE_INVALID_CONFIG', `npm 包名格式无效: ${pkg}`, {
            fieldErrors: { packages: `包名 "${pkg}" 不符合 npm 命名规范` }
          });
        }
      }
    } else {
      if (!scope && !keyword) {
        throw makeSourceError('SOURCE_INVALID_CONFIG', '按 Scope/关键词搜索时，请至少填写 Scope 或关键词之一', {
          fieldErrors: {
            scope: '请填写 @scope 或关键词中的至少一项',
            keyword: '请填写 @scope 或关键词中的至少一项'
          }
        });
      }
      if (scope && !NPM_SCOPE_RE.test(scope)) {
        throw makeSourceError('SOURCE_INVALID_CONFIG', 'Scope 必须以 @ 开头且符合 npm scope 规范（如 @my-team）', {
          fieldErrors: { scope: 'Scope 格式无效，示例：@my-team' }
        });
      }
      if (keyword && (keyword.length > 64 || CONTROL_CHAR_RE.test(keyword))) {
        throw makeSourceError('SOURCE_INVALID_CONFIG', '搜索关键词长度不能超过 64 且不可含控制字符', {
          fieldErrors: { keyword: '关键词长度需在 1–64 之间且不能含控制字符' }
        });
      }
    }

    normalizedConfig = {
      registryUrl,
      discoverMode,
      packages: discoverMode === 'packages' ? packages : [],
      scope: discoverMode === 'search' ? scope : '',
      keyword: discoverMode === 'search' ? keyword : '',
      distTag
    };
    defaultName = scope ? `npm: ${scope}` : `npm: ${new URL(registryUrl).host}`;
  } else if (type === 'git') {
    const rawRepoUrl = rawCfg.repoUrl !== undefined ? rawCfg.repoUrl : existing?.config?.repoUrl;
    const { repoUrl, protocol } = validateGitRepoUrl(rawRepoUrl);
    const ref = validateGitRef(rawCfg.ref !== undefined ? rawCfg.ref : existing?.config?.ref);
    const subpath = validateSubpathOptional(rawCfg.subpath !== undefined ? rawCfg.subpath : existing?.config?.subpath);

    let authType = rawCfg.authType !== undefined
      ? String(rawCfg.authType || '').trim()
      : (existing?.config?.authType || '');
    if (!authType) {
      if (protocol === 'ssh:' || protocol === 'scp:') authType = 'ssh';
      else if (effectiveHasToken) authType = 'token';
      else authType = 'none';
    }
    if (!['none', 'token', 'ssh'].includes(authType)) {
      throw makeSourceError('SOURCE_INVALID_CONFIG', 'Git 认证方式必须为 none、token 或 ssh', {
        fieldErrors: { authType: '请选择有效的认证方式' }
      });
    }
    if (authType === 'token' && protocol !== 'http:' && protocol !== 'https:') {
      throw makeSourceError('SOURCE_INVALID_CONFIG', 'Token 认证仅适用于 http:// 或 https:// 仓库地址', {
        fieldErrors: { authType: 'SSH/file 仓库不支持 HTTP Token 认证，请改用 ssh 或 none' }
      });
    }
    if (authType === 'token' && !effectiveHasToken) {
      throw makeSourceError('SOURCE_INVALID_CONFIG', '选择 Token 认证时必须填写访问令牌', {
        fieldErrors: { token: '选择 Token 认证时必须填写访问令牌' }
      });
    }

    const username = String(
      rawCfg.username !== undefined ? rawCfg.username : (existing?.config?.username || '')
    ).trim();
    if (username.length > 128 || username.includes(':') || CONTROL_CHAR_RE.test(username)) {
      throw makeSourceError('SOURCE_INVALID_CONFIG', '用户名长度不能超过 128 且不可包含 ":" 或控制字符', {
        fieldErrors: { username: '用户名格式无效' }
      });
    }

    normalizedConfig = {
      repoUrl,
      ref,
      subpath,
      authType,
      username: authType === 'token' ? username : ''
    };
    defaultName = `Git: ${extractRepoBasename(repoUrl)}`;
  }

  let name = '';
  if (raw.name !== undefined && String(raw.name).trim()) {
    name = String(raw.name).trim();
    if (name.length > 64) {
      throw makeSourceError('SOURCE_INVALID_CONFIG', '来源名称长度不能超过 64 个字符', {
        fieldErrors: { name: '来源名称最多 64 个字符' }
      });
    }
  } else if (existing?.name && raw.name === undefined) {
    name = existing.name;
  } else {
    name = defaultName.slice(0, 64);
  }

  const nowIso = new Date().toISOString();
  const enabled = raw.enabled !== undefined ? Boolean(raw.enabled) : (existing ? existing.enabled !== false : true);
  const tokenAction = clearToken ? 'clear' : (hasNewToken ? 'set' : 'keep');

  return {
    source: {
      id: existing?.id || null,
      type,
      name,
      enabled,
      priority: existing?.priority ?? null,
      builtIn: false,
      config: normalizedConfig,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso
    },
    tokenAction,
    tokenValue: newTokenVal,
    canonicalKey: computeCanonicalKey(type, normalizedConfig)
  };
}

function writeSecretsAtomicSync(secretsPath, data) {
  const resolved = path.resolve(secretsPath);
  const dir = path.dirname(resolved);
  fs.mkdirSync(dir, { recursive: true });
  const serialized = JSON.stringify(data, null, 2) + '\n';
  const rand = crypto.randomBytes(4).toString('hex');
  const tmpPath = path.join(dir, `.${path.basename(resolved)}.${process.pid}.${Date.now()}.${rand}.tmp`);
  try {
    fs.writeFileSync(tmpPath, serialized, { encoding: 'utf8', mode: 0o600 });
    JSON.parse(fs.readFileSync(tmpPath, 'utf8'));
    fs.renameSync(tmpPath, resolved);
    try {
      if (process.platform !== 'win32') fs.chmodSync(resolved, 0o600);
    } catch {}
    return { ok: true, path: resolved };
  } catch (err) {
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
    return { ok: false, error: err?.message || String(err) };
  }
}

function assertRequestAllowed(rawUrl, ctx = {}) {
  if (typeof ctx.fetch === 'function') return;
  if (ctx.allowNetworkInTest === true) return;
  if (isTestMode() && !isLoopbackOrLocalUrl(rawUrl)) {
    throw makeSourceError(
      'SOURCE_NETWORK_ERROR',
      `测试模式已拦截外部请求: ${redactUrl(rawUrl)}`,
      { url: redactUrl(rawUrl), blockedInTest: true }
    );
  }
}

function assertGitRemoteAllowed(repoUrl, ctx = {}) {
  if (typeof ctx.gitRunner === 'function') return;
  if (ctx.allowNetworkInTest === true) return;
  if (isTestMode() && !isLoopbackOrLocalUrl(repoUrl)) {
    throw makeSourceError(
      'SOURCE_NETWORK_ERROR',
      `测试模式已拦截外部 Git 请求: ${redactUrl(repoUrl)}`,
      { url: redactUrl(repoUrl), blockedInTest: true }
    );
  }
}

async function fetchWithConstraints(url, opts = {}, ctx = {}) {
  const fetchImpl = ctx.fetch || globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw makeSourceError('SOURCE_NETWORK_ERROR', '当前运行时不支持 fetch');
  }
  assertRequestAllowed(url, ctx);

  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : JSON_TIMEOUT_MS;
  const maxBytes = Number(opts.maxBytes) > 0 ? Number(opts.maxBytes) : MAX_JSON_BYTES;
  const sourceName = opts.sourceName || '来源';

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => { try { controller.abort(); } catch {} }, timeoutMs) : null;
  try {
    const resp = await fetchImpl(url, {
      method: opts.method || 'GET',
      headers: opts.headers || {},
      ...(controller ? { signal: controller.signal } : {})
    });
    if (timer) clearTimeout(timer);

    const status = Number(resp?.status || 0);
    if (status === 304) {
      return { notModified: true, status: 304, headers: resp.headers, buffer: Buffer.alloc(0) };
    }
    if (status === 401) {
      throw makeSourceError(
        'SOURCE_AUTH_FAILED',
        `连接「${sourceName}」鉴权失败（HTTP 401），请检查 Token 是否过期或权限是否包含读取权限`,
        { statusCode: 401 }
      );
    }
    if (status === 403 || status === 429) {
      let host = '';
      try { host = new URL(url).hostname.toLowerCase(); } catch {}
      const remaining = resp.headers?.get?.('x-ratelimit-remaining');
      let bodyText = '';
      try { bodyText = await resp.text(); } catch {}
      const isRateLimit = status === 429 || remaining === '0' || (host.includes('github') && /rate limit/i.test(bodyText));
      if (isRateLimit) {
        throw makeSourceError(
          'SOURCE_RATE_LIMITED',
          'GitHub API 请求达到限流上限，建议配置 GitHub Token 或镜像地址后重试',
          { statusCode: status }
        );
      }
      throw makeSourceError(
        'SOURCE_AUTH_FAILED',
        `连接「${sourceName}」鉴权失败（HTTP ${status}），请检查 Token 是否过期或权限是否包含读取权限`,
        { statusCode: status }
      );
    }
    if (status === 404) {
      throw makeSourceError(
        'SOURCE_TARGET_NOT_FOUND',
        '未找到目标仓库、分支（ref）或 npm 包，请核对地址与名称拼写',
        { statusCode: 404 }
      );
    }
    if (status === 501) {
      throw makeSourceError(
        'SOURCE_TARGET_NOT_FOUND',
        `目标接口不受支持（HTTP 501）`,
        { statusCode: 501 }
      );
    }
    if (!resp.ok) {
      throw makeSourceError(
        'SOURCE_NETWORK_ERROR',
        `连接「${sourceName}」网络异常：HTTP ${status}`,
        { statusCode: status }
      );
    }

    const contentLen = Number(resp.headers?.get?.('content-length'));
    if (Number.isFinite(contentLen) && contentLen > maxBytes) {
      throw makeSourceError('SOURCE_NETWORK_ERROR', `响应体积超出限制 (${contentLen} > ${maxBytes})`);
    }
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length > maxBytes) {
      throw makeSourceError('SOURCE_NETWORK_ERROR', `响应体积超出限制 (${buf.length} > ${maxBytes})`);
    }
    return { notModified: false, status, headers: resp.headers, buffer: buf };
  } catch (err) {
    if (timer) clearTimeout(timer);
    if (err?.code && String(err.code).startsWith('SOURCE_')) throw err;
    if (err?.name === 'AbortError') {
      throw makeSourceError(
        'SOURCE_NETWORK_TIMEOUT',
        `连接「${sourceName}」超时，请检查网络连接、代理设置或镜像地址后重试`
      );
    }
    throw makeSourceError(
      'SOURCE_NETWORK_ERROR',
      `连接「${sourceName}」网络异常：${redactSecretsFromText(err?.message || String(err), opts.secrets || [])}`
    );
  }
}

/** @param {{ targetUrl?: string, token?: string, username?: string, baseEnv?: NodeJS.ProcessEnv }} [opts] */
function buildGitCredEnv({ targetUrl, token, username, baseEnv = process.env } = {}) {
  /** @type {Record<string, any>} */
  const env = {
    ...baseEnv,
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'never',
    GIT_SSH_COMMAND: baseEnv.GIT_SSH_COMMAND || 'ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10'
  };
  if (token && targetUrl && /^https?:\/\//i.test(targetUrl)) {
    try {
      const origin = new URL(targetUrl).origin;
      const b64 = Buffer.from(`${username || 'x-access-token'}:${token}`, 'utf8').toString('base64');
      env.GIT_CONFIG_COUNT = '1';
      env.GIT_CONFIG_KEY_0 = `http.${origin}/.extraheader`;
      env.GIT_CONFIG_VALUE_0 = `Authorization: Basic ${b64}`;
    } catch {}
  }
  return env;
}

function runGitAsync(args, opts = {}) {
  if (typeof opts.gitRunner === 'function') {
    return Promise.resolve(opts.gitRunner(args, opts.cwd, opts.env));
  }
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      {
        cwd: opts.cwd,
        env: opts.env,
        timeout: opts.timeoutMs || GIT_CLONE_TIMEOUT_MS,
        maxBuffer: MAX_GIT_BUFFER_BYTES,
        encoding: 'utf8',
        windowsHide: true
      },
      (err, stdout, stderr) => {
        if (err) {
          const rawMsg = [stderr, err.message].filter(Boolean).join('\n');
          const safeMsg = redactSecretsFromText(rawMsg, opts.secrets || []);
          const e = Object.assign(new Error(safeMsg), {
            errnoCode: err.code,
            killed: err.killed,
            signal: err.signal,
            stderr: safeMsg
          });
          reject(e);
          return;
        }
        resolve(String(stdout || '').trim());
      }
    );
  });
}

function classifyGitError(err, sourceName, secrets = []) {
  if (err?.code && String(err.code).startsWith('SOURCE_')) return err;
  const msg = redactSecretsFromText(err?.message || err?.stderr || String(err), secrets);
  if (err?.killed || /timed out|ETIMEDOUT/i.test(msg)) {
    return makeSourceError('SOURCE_NETWORK_TIMEOUT', `连接「${sourceName}」超时，请检查网络连接、代理设置或镜像地址后重试`);
  }
  if (err?.errnoCode === 'ENOENT' || /Permission denied \(publickey\)|Host key verification failed|Could not read from remote repository/i.test(msg)) {
    return makeSourceError('SOURCE_GIT_EXEC_FAILED', 'Git 或 SSH 执行失败，请确认本机已安装 git 且 SSH 密钥可用，或改用 HTTPS + Token');
  }
  if (/Authentication failed|401|403|Invalid username or password|could not read Username/i.test(msg)) {
    return makeSourceError('SOURCE_AUTH_FAILED', `连接「${sourceName}」鉴权失败，请检查 Token 是否有效且具备仓库读取权限`);
  }
  if (/Repository not found|Remote branch .* not found|couldn't find remote ref|does not appear to be a git repository|not found/i.test(msg)) {
    return makeSourceError('SOURCE_TARGET_NOT_FOUND', '未找到目标仓库或分支（ref），请核对仓库地址与分支名是否正确');
  }
  return makeSourceError('SOURCE_NETWORK_ERROR', `连接「${sourceName}」网络异常：${msg}`);
}

async function runWithConcurrency(items, concurrency, workerFn) {
  const results = new Array(items.length);
  let cursor = 0;
  const limit = Math.max(1, Math.min(concurrency, items.length || 1));
  const workers = Array.from({ length: limit }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await workerFn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return results;
}

class MarketplaceSourceService {
  constructor(options = {}) {
    this.options = options;
    this.stateDir = getStateDir(options);
    this.hostRoot = options.hostRoot ? path.resolve(options.hostRoot) : path.resolve(__dirname, '..', '..');
    this.workspaceRoot = options.workspaceRoot
      ? path.resolve(options.workspaceRoot)
      : path.resolve(this.hostRoot, '..');
    this.fetch = typeof options.fetch === 'function' ? options.fetch : null;
    this.gitRunner = typeof options.gitRunner === 'function' ? options.gitRunner : null;
    this.allowNetworkInTest = Boolean(options.allowNetworkInTest);
    this.ttlMs = Number.isFinite(Number(options.ttlMs)) && Number(options.ttlMs) > 0
      ? Number(options.ttlMs)
      : DEFAULT_TTL_MS;
    this.officialRegistryUrl = resolveOfficialRegistryUrl(options);
  }

  _pathOpts() {
    return { ...this.options, stateDir: this.stateDir };
  }

  _getSourcesPath() {
    return getMarketplaceSourcesPath(this._pathOpts());
  }

  _getSecretsPath() {
    return getMarketplaceSecretsPath(this._pathOpts());
  }

  _getCachePath() {
    return getMarketplaceCatalogCachePath(this._pathOpts());
  }

  _normalizeSourcesList(rawList) {
    const list = Array.isArray(rawList) ? rawList.filter((s) => s && typeof s === 'object') : [];
    const existingOfficial = list.find((s) => s.id === OFFICIAL_SOURCE_ID || s.type === 'official');
    const official = existingOfficial
      ? {
          ...makeDefaultOfficialSource(existingOfficial.createdAt),
          ...existingOfficial,
          id: OFFICIAL_SOURCE_ID,
          type: 'official',
          name: existingOfficial.name || 'Agy-Daddy 官方源',
          enabled: existingOfficial.enabled !== false,
          priority: 0,
          builtIn: true,
          config: {}
        }
      : makeDefaultOfficialSource();

    const customs = list
      .filter((s) => s.id !== OFFICIAL_SOURCE_ID && s.type !== 'official' && SOURCE_ID_RE.test(String(s.id || '')))
      .sort((a, b) => (Number(a.priority) || 999999) - (Number(b.priority) || 999999))
      .map((s, idx) => ({
        ...s,
        priority: idx + 1,
        builtIn: false
      }));

    return [official, ...customs];
  }

  _readSourcesDoc() {
    const res = safeReadJsonSync(this._getSourcesPath(), null, { quarantineCorrupt: true });
    const rawSources = Array.isArray(res?.data?.sources) ? res.data.sources : [];
    return {
      schemaVersion: 1,
      updatedAt: res?.data?.updatedAt || new Date().toISOString(),
      sources: this._normalizeSourcesList(rawSources)
    };
  }

  _writeSourcesDoc(sources) {
    const sourcesPath = this._getSourcesPath();
    const doc = {
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      sources: this._normalizeSourcesList(sources)
    };
    const writeRes = withFileLockSync(sourcesPath, () => safeWriteJsonSync(sourcesPath, doc));
    if (!writeRes.ok) {
      throw makeSourceError('SOURCE_NETWORK_ERROR', writeRes.error || '保存来源配置失败');
    }
    return doc;
  }

  _readSecretsDoc() {
    const res = safeReadJsonSync(this._getSecretsPath(), { schemaVersion: 1, secrets: {} }, { quarantineCorrupt: false });
    const data = res?.data && typeof res.data === 'object' ? res.data : { schemaVersion: 1, secrets: {} };
    if (!data.secrets || typeof data.secrets !== 'object' || Array.isArray(data.secrets)) {
      data.secrets = {};
    }
    return data;
  }

  _writeSecretForSource(sourceId, tokenAction, tokenValue) {
    if (tokenAction === 'keep') return;
    const secretsPath = this._getSecretsPath();
    withFileLockSync(secretsPath, () => {
      const doc = this._readSecretsDoc();
      if (tokenAction === 'clear') {
        delete doc.secrets[sourceId];
      } else if (tokenAction === 'set' && tokenValue) {
        doc.secrets[sourceId] = {
          token: tokenValue,
          updatedAt: new Date().toISOString()
        };
      }
      writeSecretsAtomicSync(secretsPath, { schemaVersion: 1, secrets: doc.secrets });
    });
  }

  _getSecretToken(sourceId) {
    const doc = this._readSecretsDoc();
    const tok = doc.secrets?.[sourceId]?.token;
    return typeof tok === 'string' && tok.length > 0 ? tok : '';
  }

  getAllSecretTokens() {
    const doc = this._readSecretsDoc();
    return Object.values(doc.secrets || {})
      .map((item) => item?.token)
      .filter((t) => typeof t === 'string' && t.length > 0);
  }

  _readCacheDoc() {
    const res = safeReadJsonSync(this._getCachePath(), { schemaVersion: 1, sources: {} }, { quarantineCorrupt: false });
    const data = res?.data && typeof res.data === 'object' ? res.data : { schemaVersion: 1, sources: {} };
    if (!data.sources || typeof data.sources !== 'object' || Array.isArray(data.sources)) {
      data.sources = {};
    }
    return data;
  }

  _writeCacheDoc(mutatorFn) {
    const cachePath = this._getCachePath();
    return withFileLockSync(cachePath, () => {
      const doc = this._readCacheDoc();
      const next = mutatorFn(doc) || doc;
      safeWriteJsonSync(cachePath, { schemaVersion: 1, sources: next.sources || {} });
      return next;
    });
  }

  _getOfficialReservedIds() {
    const reserved = new Set();
    try {
      const reg = loadRegistry(this._pathOpts());
      for (const entry of Array.isArray(reg?.plugins) ? reg.plugins : []) {
        if (entry?.id && (entry.trustLevel === 'T0' || String(entry.id).startsWith('agy-daddy.'))) {
          reserved.add(entry.id);
        }
      }
    } catch {}
    return reserved;
  }

  _toSourceView(source, secretsDoc, cacheDoc) {
    const hasToken = Boolean(secretsDoc?.secrets?.[source.id]?.token);
    const cacheEntry = cacheDoc?.sources?.[source.id] || null;
    const syncState = cacheEntry?.syncState
      ? { ...makeIdleSyncState(), ...cacheEntry.syncState }
      : (source.id === OFFICIAL_SOURCE_ID
          ? {
              status: source.enabled !== false ? 'ok' : 'idle',
              lastSyncedAt: null,
              pluginCount: source.enabled !== false ? this._readOfficialEntries().length : 0,
              errorCode: null,
              errorMessage: null,
              sourceMode: 'bundled',
              usingCachedFallback: false,
              usingBundledFallback: source.enabled !== false,
              warnings: []
            }
          : makeIdleSyncState());

    return {
      id: source.id,
      type: source.type,
      name: source.name,
      enabled: source.enabled !== false,
      priority: source.priority,
      builtIn: Boolean(source.builtIn),
      config: { ...(source.config || {}) },
      hasToken,
      targetSummary: buildTargetSummary(source, { officialRegistryUrl: this.officialRegistryUrl }),
      syncState
    };
  }

  listSources() {
    const doc = this._readSourcesDoc();
    const secretsDoc = this._readSecretsDoc();
    const cacheDoc = this._readCacheDoc();
    return doc.sources.map((s) => this._toSourceView(s, secretsDoc, cacheDoc));
  }

  getSource(sourceId) {
    const id = String(sourceId || '').trim();
    if (!id) return null;
    const doc = this._readSourcesDoc();
    const found = doc.sources.find((s) => s.id === id);
    if (!found) return null;
    return this._toSourceView(found, this._readSecretsDoc(), this._readCacheDoc());
  }

  async saveSource(input, opts = { syncNow: true }) {
    const doc = this._readSourcesDoc();
    const secretsDoc = this._readSecretsDoc();
    const editingId = input?.id ? String(input.id).trim() : null;
    const existing = editingId ? doc.sources.find((s) => s.id === editingId) : null;
    if (editingId && !existing) {
      throw makeSourceError('SOURCE_NOT_FOUND', `未找到指定的插件来源（${editingId}）`);
    }

    const existingHasToken = Boolean(existing && secretsDoc.secrets?.[existing.id]?.token);
    const validated = validateAndNormalizeSourceInput(input, { existing, existingHasToken });

    if (validated.source.id !== OFFICIAL_SOURCE_ID) {
      for (const other of doc.sources) {
        if (other.id === OFFICIAL_SOURCE_ID || other.id === existing?.id) continue;
        if (computeCanonicalKey(other.type, other.config) === validated.canonicalKey) {
          throw makeSourceError(
            'SOURCE_DUPLICATE_TARGET',
            `已存在相同配置的来源：「${other.name}」`,
            { existingSourceId: other.id, existingName: other.name }
          );
        }
      }
    }

    let sourceId = existing?.id || null;
    if (!sourceId) {
      const existingIds = new Set(doc.sources.map((s) => s.id));
      do {
        sourceId = `src_${crypto.randomBytes(4).toString('hex')}`;
      } while (existingIds.has(sourceId));
      validated.source.id = sourceId;
    }

    let nextSources;
    if (existing) {
      nextSources = doc.sources.map((s) => (s.id === sourceId ? validated.source : s));
    } else {
      const maxPrio = doc.sources.reduce((m, s) => Math.max(m, Number(s.priority) || 0), 0);
      validated.source.priority = maxPrio + 1;
      nextSources = [...doc.sources, validated.source];
    }

    const savedDoc = this._writeSourcesDoc(nextSources);
    this._writeSecretForSource(sourceId, validated.tokenAction, validated.tokenValue);

    const configChanged = existing && computeCanonicalKey(existing.type, existing.config) !== validated.canonicalKey;
    const authChanged = validated.tokenAction !== 'keep' ||
      (existing?.config?.mirrorUrl || '') !== (validated.source.config?.mirrorUrl || '') ||
      (existing?.config?.username || '') !== (validated.source.config?.username || '');
    if (configChanged || authChanged) {
      this._writeCacheDoc((cache) => {
        delete cache.sources[sourceId];
        return cache;
      });
    }

    const savedSource = savedDoc.sources.find((s) => s.id === sourceId);
    let syncOk = true;
    let syncError = null;
    const shouldSync = opts?.syncNow !== false && savedSource.enabled !== false && savedSource.id !== OFFICIAL_SOURCE_ID;
    if (shouldSync) {
      try {
        await this.refreshCatalog({ sourceId, forceRefresh: true });
      } catch (err) {
        syncOk = false;
        syncError = {
          errorCode: err?.code || 'SOURCE_NETWORK_ERROR',
          errorMessage: err?.message || String(err)
        };
      }
      const latestCache = this._readCacheDoc();
      const st = latestCache.sources?.[sourceId]?.syncState;
      if (st?.status === 'error') {
        syncOk = false;
        syncError = {
          errorCode: st.errorCode || 'SOURCE_NETWORK_ERROR',
          errorMessage: st.errorMessage || '同步失败'
        };
      }
    }

    return {
      ok: true,
      saved: true,
      source: this.getSource(sourceId),
      sources: this.listSources(),
      syncOk,
      ...(syncError ? { syncError } : {})
    };
  }

  removeSource(sourceId) {
    const id = String(sourceId || '').trim();
    if (!id) {
      throw makeSourceError('SOURCE_NOT_FOUND', '未指定来源 ID');
    }
    if (id === OFFICIAL_SOURCE_ID) {
      throw makeSourceError('SOURCE_BUILTIN_IMMUTABLE', '系统内置官方源不可删除，如需隐藏其未安装插件可将其设为停用');
    }
    const doc = this._readSourcesDoc();
    const exists = doc.sources.some((s) => s.id === id);
    if (!exists) {
      throw makeSourceError('SOURCE_NOT_FOUND', `未找到指定的插件来源（${id}）`);
    }

    const nextSources = doc.sources.filter((s) => s.id !== id);
    this._writeSourcesDoc(nextSources);
    this._writeSecretForSource(id, 'clear', '');
    this._writeCacheDoc((cache) => {
      delete cache.sources[id];
      return cache;
    });

    return {
      ok: true,
      removedId: id,
      sources: this.listSources()
    };
  }

  async toggleSource(sourceId, enabled, opts = { syncIfStale: true }) {
    const id = String(sourceId || '').trim();
    const doc = this._readSourcesDoc();
    const target = doc.sources.find((s) => s.id === id);
    if (!target) {
      throw makeSourceError('SOURCE_NOT_FOUND', `未找到指定的插件来源（${id}）`);
    }
    const nextEnabled = Boolean(enabled);
    const nextSources = doc.sources.map((s) => (
      s.id === id ? { ...s, enabled: nextEnabled, updatedAt: new Date().toISOString() } : s
    ));
    this._writeSourcesDoc(nextSources);

    if (nextEnabled && opts?.syncIfStale !== false) {
      const cache = this._readCacheDoc();
      const entry = cache.sources?.[id];
      const stale = !entry || !Number.isFinite(Number(entry.fetchedAt)) || (Date.now() - Number(entry.fetchedAt)) >= this.ttlMs;
      if (stale) {
        await this.refreshCatalog({ sourceId: id, forceRefresh: false }).catch(() => {});
      }
    }

    return {
      ok: true,
      source: this.getSource(id),
      sources: this.listSources()
    };
  }

  /** @param {{ sourceId?: string, direction?: string, order?: number, orderedIds?: string[] }} [opts] */
  reorderSource({ sourceId, direction, order, orderedIds } = {}) {
    const doc = this._readSourcesDoc();
    const official = doc.sources.find((s) => s.id === OFFICIAL_SOURCE_ID);
    const customs = doc.sources.filter((s) => s.id !== OFFICIAL_SOURCE_ID);

    if (Array.isArray(orderedIds)) {
      if (orderedIds.includes(OFFICIAL_SOURCE_ID) && orderedIds[0] !== OFFICIAL_SOURCE_ID) {
        throw makeSourceError('SOURCE_PRIORITY_INVALID', '内置官方源固定保持最高优先级，自定义来源仅可在第 1 位及之后排序');
      }
      const cleanIds = orderedIds.filter((id) => id !== OFFICIAL_SOURCE_ID);
      const byId = new Map(customs.map((s) => [s.id, s]));
      const nextCustoms = [];
      for (const id of cleanIds) {
        if (byId.has(id)) {
          nextCustoms.push(byId.get(id));
          byId.delete(id);
        }
      }
      for (const rest of byId.values()) nextCustoms.push(rest);
      this._writeSourcesDoc([official, ...nextCustoms.map((s, idx) => ({ ...s, priority: idx + 1 }))]);
      return { ok: true, sources: this.listSources() };
    }

    const id = String(sourceId || '').trim();
    if (!id) throw makeSourceError('SOURCE_NOT_FOUND', '未指定来源 ID');
    if (id === OFFICIAL_SOURCE_ID) {
      throw makeSourceError('SOURCE_PRIORITY_INVALID', '内置官方源固定保持最高优先级，自定义来源仅可在第 1 位及之后排序');
    }

    const idx = customs.findIndex((s) => s.id === id);
    if (idx === -1) {
      throw makeSourceError('SOURCE_NOT_FOUND', `未找到指定的插件来源（${id}）`);
    }

    const nextCustoms = [...customs];
    if (direction === 'up') {
      if (idx === 0) {
        throw makeSourceError('SOURCE_PRIORITY_INVALID', '内置官方源固定保持最高优先级，自定义来源仅可在第 1 位及之后排序');
      }
      [nextCustoms[idx - 1], nextCustoms[idx]] = [nextCustoms[idx], nextCustoms[idx - 1]];
    } else if (direction === 'down') {
      if (idx < nextCustoms.length - 1) {
        [nextCustoms[idx], nextCustoms[idx + 1]] = [nextCustoms[idx + 1], nextCustoms[idx]];
      }
    } else if (order !== undefined) {
      const targetIdx = Number(order) - 1;
      if (!Number.isInteger(targetIdx) || targetIdx < 0 || targetIdx >= nextCustoms.length) {
        throw makeSourceError('SOURCE_PRIORITY_INVALID', '目标优先级序号无效（应为 1 到自定义来源总数之间）');
      }
      const [item] = nextCustoms.splice(idx, 1);
      nextCustoms.splice(targetIdx, 0, item);
    } else {
      throw makeSourceError('SOURCE_INVALID_CONFIG', '请指定 direction（up/down）、order 或 orderedIds');
    }

    this._writeSourcesDoc([official, ...nextCustoms.map((s, idx) => ({ ...s, priority: idx + 1 }))]);
    return { ok: true, sources: this.listSources() };
  }

  _buildTestCandidate(input) {
    const raw = input && typeof input === 'object' ? input : {};
    const doc = this._readSourcesDoc();
    const secretsDoc = this._readSecretsDoc();
    const sourceId = raw.sourceId || raw.id || null;
    const existing = sourceId ? doc.sources.find((s) => s.id === String(sourceId).trim()) : null;

    if (sourceId && !existing) {
      throw makeSourceError('SOURCE_NOT_FOUND', `未找到指定的插件来源（${sourceId}）`);
    }

    const hasDraftFields = Boolean(raw.type || raw.config || raw.name !== undefined || raw.token !== undefined || raw.clearToken);
    if (existing && !hasDraftFields) {
      const token = secretsDoc.secrets?.[existing.id]?.token || '';
      return { source: existing, token };
    }

    if (existing && existing.id === OFFICIAL_SOURCE_ID) {
      return { source: existing, token: '' };
    }

    const existingHasToken = Boolean(existing && secretsDoc.secrets?.[existing.id]?.token);
    const validated = validateAndNormalizeSourceInput(
      { ...raw, ...(existing ? { id: existing.id } : {}) },
      { existing, existingHasToken }
    );
    let token = '';
    if (validated.tokenAction === 'set') token = validated.tokenValue;
    else if (validated.tokenAction === 'keep' && existing) token = secretsDoc.secrets?.[existing.id]?.token || '';

    return {
      source: { ...validated.source, id: existing?.id || 'draft' },
      token
    };
  }

  async testSourceConnection(input) {
    const startMs = Date.now();
    const { source, token } = this._buildTestCandidate(input);
    const ctx = {
      fetch: this.fetch,
      gitRunner: this.gitRunner,
      allowNetworkInTest: this.allowNetworkInTest,
      forceRebuild: true,
      secrets: token ? [token] : []
    };

    if (source.type === 'official') {
      try {
        const fetched = await this._fetchOfficialRemoteRegistry(source, null, { ...ctx, ignoreEtag: true });
        const merged = mergeOfficialRegistry(fetched.registry, loadBundledRegistry(this._pathOpts()));
        const entries = this._readOfficialEntries({ registry: merged });
        return {
          ok: true,
          latencyMs: Date.now() - startMs,
          pluginCount: entries.length,
          samplePlugins: entries.slice(0, 5).map((e) => ({ id: e.id, displayName: e.displayName, version: e.version })),
          sourceMode: 'remote',
          usingBundledFallback: false,
          warnings: fetched.warnings || []
        };
      } catch (err) {
        if (err?.blockedInTest) {
          const entries = this._readOfficialEntries();
          return {
            ok: true,
            latencyMs: Date.now() - startMs,
            pluginCount: entries.length,
            samplePlugins: entries.slice(0, 5).map((e) => ({ id: e.id, displayName: e.displayName, version: e.version })),
            sourceMode: 'bundled',
            usingBundledFallback: true,
            warnings: []
          };
        }
        throw err;
      }
    }

    const fetched = await this._fetchAdapterCatalog(source, token, null, ctx, { isTest: true });
    const filtered = this._filterAndNormalizeEntries(source, Boolean(token), fetched.rawEntries, fetched.warnings);
    return {
      ok: true,
      latencyMs: Date.now() - startMs,
      pluginCount: filtered.entries.length,
      samplePlugins: filtered.entries.slice(0, 5).map((e) => ({
        id: e.id,
        displayName: e.displayName,
        version: e.version
      })),
      warnings: filtered.warnings
    };
  }

  async _fetchOfficialRemoteRegistry(source, prevCache, ctx = {}) {
    const url = this.officialRegistryUrl || DEFAULT_OFFICIAL_REGISTRY_URL;
    const headers = {
      Accept: 'application/json',
      'User-Agent': 'agy-daddy-host'
    };
    const hasPrevRemote = Boolean(
      prevCache?.registry &&
      Array.isArray(prevCache.registry.plugins) &&
      prevCache.registry.plugins.length > 0
    );
    if (!ctx.ignoreEtag && prevCache?.etag && hasPrevRemote) {
      headers['If-None-Match'] = prevCache.etag;
    }

    const res = await fetchWithConstraints(url, {
      headers,
      timeoutMs: JSON_TIMEOUT_MS,
      maxBytes: MAX_JSON_BYTES,
      sourceName: source?.name || 'Agy-Daddy 官方源',
      secrets: ctx.secrets || []
    }, ctx);

    if (res.notModified && hasPrevRemote) {
      return {
        notModified: true,
        etag: res.headers?.get?.('etag') || prevCache.etag || null,
        registry: prevCache.registry,
        warnings: []
      };
    }

    let parsed;
    try {
      parsed = JSON.parse(res.buffer.toString('utf8'));
    } catch {
      throw makeSourceError('SOURCE_INDEX_NOT_FOUND', '远端官方 registry.json 不是有效的 JSON 格式');
    }

    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.plugins) || parsed.plugins.length === 0) {
      throw makeSourceError('SOURCE_INDEX_NOT_FOUND', '远端官方 registry.json 缺少有效的 plugins 数组');
    }

    const validPlugins = parsed.plugins.filter((p) => p && typeof p === 'object' && typeof p.id === 'string' && p.id.trim().length > 0);
    if (validPlugins.length === 0) {
      throw makeSourceError('SOURCE_INDEX_NOT_FOUND', '远端官方 registry.json 未包含有效的插件条目');
    }

    return {
      notModified: false,
      etag: res.headers?.get?.('etag') || null,
      registry: { ...parsed, plugins: validPlugins },
      warnings: []
    };
  }

  _readOfficialEntries(opts = {}) {
    const items = [];
    const seenIds = new Set();
    const regMap = new Map();
    let reg = opts?.registry || null;
    try {
      if (!reg) {
        reg = loadRegistry(this._pathOpts());
      }
      for (const entry of Array.isArray(reg?.plugins) ? reg.plugins : []) {
        if (entry?.id) regMap.set(entry.id, entry);
      }
    } catch {}

    if (fs.existsSync(this.workspaceRoot)) {
      let dirs = [];
      try {
        dirs = fs.readdirSync(this.workspaceRoot, { withFileTypes: true })
          .filter((d) => d.isDirectory() && d.name.startsWith('agy-daddy-plugin-') && d.name !== 'agy-daddy-plugin-template');
      } catch {}
      for (const d of dirs) {
        const pluginDir = path.join(this.workspaceRoot, d.name);
        try {
          const manifest = readManifestFromDir(pluginDir);
          if (seenIds.has(manifest.id)) continue;
          seenIds.add(manifest.id);
          const regEntry = regMap.get(manifest.id);
          const installSpec = `local:${pluginDir}`;
          items.push({
            id: manifest.id,
            publisher: manifest.publisher || regEntry?.publisher || '',
            displayName: pickLocaleText(manifest.displayName, manifest.id),
            description: pickLocaleText(manifest.description, ''),
            version: manifest.version,
            category: manifest.category || regEntry?.category || '',
            tags: Array.isArray(manifest.tags)
              ? manifest.tags
              : (Array.isArray(regEntry?.tags) ? regEntry.tags : []),
            icon: manifest.icon || regEntry?.icon || '',
            screenshots: Array.isArray(manifest.screenshots)
              ? manifest.screenshots
              : (Array.isArray(regEntry?.screenshots) ? regEntry.screenshots : []),
            engines: manifest.engines || regEntry?.engines || null,
            trustLevel: manifest.id.startsWith('agy-daddy.') ? 'T0' : 'T1',
            hasNative: Boolean(manifest.contributes?.native),
            permissions: Array.isArray(manifest.permissions) ? manifest.permissions : [],
            recommendedSpec: installSpec,
            installSpec,
            sourceId: OFFICIAL_SOURCE_ID,
            sourceName: 'Agy-Daddy 官方源',
            sourceType: 'official',
            privateSource: false,
            repo: regEntry?.repo || '',
            npmPackage: regEntry?.npmPackage || '',
            subpath: regEntry?.subpath || '',
            shortName: regEntry?.shortName || '',
            shadowedCount: 0,
            shadowedSources: []
          });
        } catch {}
      }
    }

    try {
      for (const entry of Array.isArray(reg?.plugins) ? reg.plugins : []) {
        if (!entry?.id || seenIds.has(entry.id)) continue;
        seenIds.add(entry.id);
        const installSpec = entry.shortName || entry.id || entry.repo;
        items.push({
          id: entry.id,
          publisher: entry.publisher || '',
          displayName: pickLocaleText(entry.displayName, entry.name || entry.id),
          description: pickLocaleText(entry.description, ''),
          version: entry.version || '1.0.0',
          category: entry.category || '',
          tags: Array.isArray(entry.tags) ? entry.tags : [],
          icon: entry.icon || '',
          screenshots: Array.isArray(entry.screenshots) ? entry.screenshots : [],
          engines: entry.engines || null,
          trustLevel: entry.trustLevel || 'T0',
          hasNative: Boolean(entry.hasNative),
          permissions: Array.isArray(entry.permissions) ? entry.permissions : [],
          recommendedSpec: installSpec,
          installSpec,
          sourceId: OFFICIAL_SOURCE_ID,
          sourceName: 'Agy-Daddy 官方源',
          sourceType: 'official',
          privateSource: false,
          repo: entry.repo || '',
          npmPackage: entry.npmPackage || '',
          subpath: entry.subpath || '',
          shortName: entry.shortName || '',
          shadowedCount: 0,
          shadowedSources: []
        });
      }
    } catch {}

    return items;
  }

  _buildCandidateFromRegistryItem(raw, defaults = {}) {
    if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string') return null;
    const id = raw.id.trim();
    if (!id) return null;
    const publisher = raw.publisher || (id.includes('.') ? id.split('.')[0] : '');
    const candidateManifest = {
      schemaVersion: raw.schemaVersion ?? 1,
      id,
      publisher,
      version: raw.version || '1.0.0',
      displayName: raw.displayName || raw.name || id,
      engines: raw.engines || { agyDaddy: '^1.0.0' },
      ...(raw.main ? { main: raw.main } : {}),
      ...(raw.renderer ? { renderer: raw.renderer } : {}),
      ...(raw.remote ? { remote: raw.remote } : {}),
      ...(!raw.main && !raw.renderer && !raw.remote && !raw.contributes?.native && !raw.contributes?.settings ? { main: './index.js' } : {}),
      ...(raw.contributes ? { contributes: raw.contributes } : {}),
      ...(raw.world ? { world: raw.world } : {}),
      ...(raw.permissions ? { permissions: raw.permissions } : {})
    };
    const check = validateManifest(candidateManifest, { checkHostCompatibility: false });
    if (!check.ok) return null;

    let subpath = '';
    if (raw.subpath) {
      try {
        subpath = assertSafeSubpath(String(raw.subpath));
      } catch {
        return null;
      }
    }

    const repo = raw.repo || defaults.repo || '';
    const ref = raw.ref !== undefined ? String(raw.ref || '') : String(defaults.ref || '');
    const npmPackage = raw.npmPackage || '';
    let installSpec = raw.recommendedSpec || raw.installSpec || '';
    if (!installSpec) {
      if (repo && /^https?:\/\/(?:www\.)?github\.com\//i.test(repo)) {
        const slug = repo.replace(/^https?:\/\/(?:www\.)?github\.com\//i, '').replace(/\/+$/, '').replace(/\.git$/i, '');
        const frag = ref || subpath ? `#${ref}${subpath ? `:${subpath}` : ''}` : '';
        installSpec = `github:${slug}${frag}`;
      } else if (repo) {
        const frag = ref || subpath ? `#${ref}${subpath ? `:${subpath}` : ''}` : '';
        installSpec = `git:${repo}${frag}`;
      } else if (npmPackage) {
        installSpec = `npm:${npmPackage}`;
      }
    }

    return {
      ...raw,
      id,
      publisher,
      displayName: pickLocaleText(raw.displayName || raw.name, id),
      description: pickLocaleText(raw.description, ''),
      version: raw.version || '1.0.0',
      category: raw.category || '',
      tags: Array.isArray(raw.tags) ? raw.tags : [],
      icon: raw.icon || '',
      screenshots: Array.isArray(raw.screenshots) ? raw.screenshots : [],
      engines: raw.engines || null,
      hasNative: Boolean(raw.hasNative || raw.contributes?.native),
      permissions: Array.isArray(raw.permissions) ? raw.permissions : [],
      installSpec,
      repo,
      npmPackage,
      subpath,
      shortName: raw.shortName || ''
    };
  }

  _buildCandidateFromManifest(manifest, extra = {}) {
    return {
      id: manifest.id,
      publisher: manifest.publisher || '',
      displayName: pickLocaleText(manifest.displayName, manifest.id),
      description: pickLocaleText(manifest.description, ''),
      version: manifest.version,
      category: manifest.category || '',
      tags: Array.isArray(manifest.tags) ? manifest.tags : [],
      icon: manifest.icon || '',
      screenshots: Array.isArray(manifest.screenshots) ? manifest.screenshots : [],
      engines: manifest.engines || null,
      hasNative: Boolean(manifest.contributes?.native),
      permissions: Array.isArray(manifest.permissions) ? manifest.permissions : [],
      installSpec: extra.installSpec || '',
      repo: extra.repo || '',
      npmPackage: extra.npmPackage || '',
      subpath: extra.subpath || '',
      shortName: manifest.shortName || extra.shortName || ''
    };
  }

  _filterAndNormalizeEntries(source, hasToken, rawEntries, initialWarnings = []) {
    const reservedIds = this._getOfficialReservedIds();
    const warnings = [...initialWarnings];
    const entries = [];
    const seen = new Set();

    for (const raw of rawEntries) {
      if (!raw || !raw.id) continue;
      if (source.type !== 'official' && (String(raw.id).startsWith('agy-daddy.') || reservedIds.has(raw.id))) {
        warnings.push({
          code: 'SOURCE_RESERVED_ID_CONFLICT',
          pluginId: raw.id,
          message: `来源「${source.name}」包含官方保留插件 ID（${raw.id}），已按安全策略拦截`
        });
        continue;
      }
      if (seen.has(raw.id)) continue;
      seen.add(raw.id);

      const isPrivate = source.type === 'git'
        ? true
        : (source.type === 'npm'
            ? (hasToken || (source.config?.registryUrl || '').toLowerCase() !== 'https://registry.npmjs.org')
            : Boolean(hasToken));

      entries.push({
        id: raw.id,
        publisher: raw.publisher || '',
        displayName: raw.displayName || raw.id,
        description: raw.description || '',
        version: raw.version || '1.0.0',
        category: raw.category || '',
        tags: Array.isArray(raw.tags) ? raw.tags : [],
        icon: raw.icon || '',
        screenshots: Array.isArray(raw.screenshots) ? raw.screenshots : [],
        engines: raw.engines || null,
        trustLevel: source.type === 'official' ? (raw.trustLevel || 'T0') : 'T2',
        hasNative: Boolean(raw.hasNative),
        permissions: Array.isArray(raw.permissions) ? raw.permissions : [],
        recommendedSpec: raw.installSpec || raw.recommendedSpec || '',
        installSpec: raw.installSpec || raw.recommendedSpec || '',
        sourceId: source.id,
        sourceName: source.name,
        sourceType: source.type,
        privateSource: isPrivate,
        repo: raw.repo || '',
        npmPackage: raw.npmPackage || '',
        subpath: raw.subpath || '',
        shortName: raw.shortName || '',
        shadowedCount: 0,
        shadowedSources: []
      });

      if (entries.length >= MAX_ENTRIES_PER_SOURCE) break;
    }

    return { entries, warnings };
  }

  async _fetchGitHubCatalog(source, token, prevCache, ctx) {
    const cfg = source.config || {};
    const effectiveRef = cfg.ref || 'HEAD';
    const mirror = cfg.mirrorUrl || '';
    const secrets = token ? [token] : [];

    const buildRawUrl = (relPath) => {
      const baseRaw = `https://raw.githubusercontent.com/${cfg.repo}/${encodeURIComponent(effectiveRef)}/${relPath}`;
      return mirror ? `${mirror}/${baseRaw}` : baseRaw;
    };

    const headersForRaw = (url) => {
      const h = { Accept: 'application/json', 'User-Agent': 'agy-daddy-host' };
      if (token) {
        try {
          const origin = new URL(url).origin;
          const expectedOrigin = mirror ? new URL(mirror).origin : 'https://raw.githubusercontent.com';
          if (origin === expectedOrigin) {
            h.Authorization = `Bearer ${token}`;
          }
        } catch {}
      }
      return h;
    };

    const tryFetchRawJson = async (relPath) => {
      const url = buildRawUrl(relPath);
      const res = await fetchWithConstraints(url, {
        headers: headersForRaw(url),
        timeoutMs: JSON_TIMEOUT_MS,
        maxBytes: MAX_JSON_BYTES,
        sourceName: source.name,
        secrets
      }, ctx);
      try {
        return JSON.parse(res.buffer.toString('utf8'));
      } catch {
        throw makeSourceError('SOURCE_INDEX_NOT_FOUND', '目标清单不是有效的 JSON 格式', { maybeHtmlMirror: true });
      }
    };

    const singleInstallSpec = `github:${cfg.repo}${cfg.ref || cfg.subpath ? `#${cfg.ref || ''}${cfg.subpath ? `:${cfg.subpath}` : ''}` : ''}`;
    const repoUrlFull = `https://github.com/${cfg.repo}.git`;

    const parseDirEntries = (pluginJson, registryJson) => {
      if (pluginJson) {
        const chk = validateManifest(pluginJson, { checkHostCompatibility: false });
        if (!chk.ok) {
          throw makeSourceError('SOURCE_INDEX_NOT_FOUND', `agy-plugin.json 校验失败：${chk.errors.join('; ')}`);
        }
        return [this._buildCandidateFromManifest(pluginJson, {
          installSpec: singleInstallSpec,
          repo: repoUrlFull,
          subpath: cfg.subpath || ''
        })];
      }
      if (registryJson) {
        if (!Array.isArray(registryJson.plugins)) {
          throw makeSourceError('SOURCE_INDEX_NOT_FOUND', 'registry.json 缺少有效的 plugins 数组');
        }
        const out = [];
        for (const item of registryJson.plugins.slice(0, MAX_ENTRIES_PER_SOURCE)) {
          const built = this._buildCandidateFromRegistryItem(item, { repo: repoUrlFull, ref: cfg.ref || '' });
          if (built) out.push(built);
        }
        return out;
      }
      throw makeSourceError('SOURCE_INDEX_NOT_FOUND', '目标中未发现有效的 agy-plugin.json 或 registry.json，请确认结构或子目录（subpath）');
    };

    const cloneFallback = async () => {
      const directClone = `https://github.com/${cfg.repo}.git`;
      const primaryClone = mirror ? `${mirror}/${directClone}` : directClone;
      let fallbackClone = null;
      if (mirror) {
        try {
          if (new URL(mirror).pathname === '/') {
            fallbackClone = `${mirror}/${cfg.repo}.git`;
          }
        } catch {}
      }

      const tryGitClone = async (cloneUrl) => {
        return await this._cloneAndReadDir({
          repoUrl: cloneUrl,
          ref: cfg.ref || '',
          subpath: cfg.subpath || '',
          sourceName: source.name,
          token,
          username: 'x-access-token',
          defaultRepoForEntries: repoUrlFull,
          defaultInstallSpec: singleInstallSpec,
          prevCache,
          ctx
        });
      };

      try {
        return await tryGitClone(primaryClone);
      } catch (err) {
        if (fallbackClone && err?.code === 'SOURCE_TARGET_NOT_FOUND') {
          return await tryGitClone(fallbackClone);
        }
        throw err;
      }
    };

    try {
      if (cfg.subpath) {
        const man = await tryFetchRawJson(`${cfg.subpath}/agy-plugin.json`);
        return { notModified: false, headSha: null, etag: null, rawEntries: parseDirEntries(man, null), warnings: [] };
      }

      let man = null;
      try {
        man = await tryFetchRawJson('agy-plugin.json');
      } catch (err) {
        if (err?.code !== 'SOURCE_TARGET_NOT_FOUND') throw err;
      }
      if (man) {
        return { notModified: false, headSha: null, etag: null, rawEntries: parseDirEntries(man, null), warnings: [] };
      }

      let reg = null;
      try {
        reg = await tryFetchRawJson('registry.json');
      } catch (err) {
        if (err?.code !== 'SOURCE_TARGET_NOT_FOUND') throw err;
      }
      if (reg) {
        return { notModified: false, headSha: null, etag: null, rawEntries: parseDirEntries(null, reg), warnings: [] };
      }

      throw makeSourceError('SOURCE_INDEX_NOT_FOUND', '目标中未发现有效的 agy-plugin.json 或 registry.json，请确认结构或子目录（subpath）');
    } catch (err) {
      const shouldFallbackClone =
        err?.code === 'SOURCE_RATE_LIMITED' ||
        err?.maybeHtmlMirror === true ||
        (mirror && (err?.code === 'SOURCE_NETWORK_ERROR' || err?.code === 'SOURCE_TARGET_NOT_FOUND'));
      if (shouldFallbackClone) {
        try {
          return await cloneFallback();
        } catch (cloneErr) {
          throw cloneErr;
        }
      }
      throw err;
    }
  }

  async _fetchNpmCatalog(source, token, _prevCache, ctx, opts = {}) {
    const cfg = source.config || {};
    const registryUrl = cfg.registryUrl || 'https://registry.npmjs.org';
    const registryOrigin = new URL(registryUrl).origin;
    const secrets = token ? [token] : [];
    const warnings = [];

    const makeHeaders = (targetUrl) => {
      const h = { Accept: 'application/json', 'User-Agent': 'agy-daddy-host' };
      if (token) {
        try {
          if (new URL(targetUrl).origin === registryOrigin) {
            h.Authorization = `Bearer ${token}`;
          }
        } catch {}
      }
      return h;
    };

    let candidateNames = [];
    if (cfg.discoverMode === 'search') {
      const queryText = [cfg.scope, cfg.keyword].filter(Boolean).join(' ');
      const searchUrl = `${registryUrl}/-/v1/search?text=${encodeURIComponent(queryText)}&size=50`;
      let searchResp;
      try {
        searchResp = await fetchWithConstraints(searchUrl, {
          headers: makeHeaders(searchUrl),
          timeoutMs: JSON_TIMEOUT_MS,
          maxBytes: MAX_JSON_BYTES,
          sourceName: source.name,
          secrets
        }, ctx);
      } catch (err) {
        if (err?.statusCode === 404 || err?.statusCode === 501 || err?.code === 'SOURCE_TARGET_NOT_FOUND') {
          throw makeSourceError(
            'SOURCE_NPM_SEARCH_UNSUPPORTED',
            '当前 npm 源不支持搜索接口（/-/v1/search），请切换为「指定包名」模式'
          );
        }
        throw err;
      }
      let searchJson;
      try {
        searchJson = JSON.parse(searchResp.buffer.toString('utf8'));
      } catch {
        throw makeSourceError('SOURCE_NPM_SEARCH_UNSUPPORTED', '当前 npm 源搜索返回非 JSON 数据，请切换为「指定包名」模式');
      }
      const objs = Array.isArray(searchJson?.objects) ? searchJson.objects : [];
      candidateNames = objs
        .map((o) => o?.package?.name)
        .filter((name) => typeof name === 'string' && name.trim())
        .filter((name) => (!cfg.scope || name.startsWith(`${cfg.scope}/`)));
      candidateNames = Array.from(new Set(candidateNames)).slice(0, MAX_NPM_PACKAGES);
    } else {
      candidateNames = Array.isArray(cfg.packages) ? cfg.packages.slice(0, MAX_NPM_PACKAGES) : [];
    }

    const rawEntries = [];
    let notFoundCount = 0;
    let notPluginCount = 0;

    await runWithConcurrency(candidateNames, REFRESH_CONCURRENCY, async (pkgName) => {
      const metaUrl = `${registryUrl}/${encodeNpmPackagePath(pkgName)}`;
      let metaResp;
      try {
        metaResp = await fetchWithConstraints(metaUrl, {
          headers: makeHeaders(metaUrl),
          timeoutMs: JSON_TIMEOUT_MS,
          maxBytes: MAX_JSON_BYTES,
          sourceName: source.name,
          secrets
        }, ctx);
      } catch (err) {
        if (err?.code === 'SOURCE_TARGET_NOT_FOUND') {
          notFoundCount++;
          if (cfg.discoverMode === 'packages') {
            warnings.push({ code: 'SOURCE_TARGET_NOT_FOUND', message: `未找到 npm 包 ${pkgName}` });
          }
          return;
        }
        throw err;
      }

      let meta;
      try {
        meta = JSON.parse(metaResp.buffer.toString('utf8'));
      } catch {
        warnings.push({ code: 'SOURCE_PACKAGE_NOT_PLUGIN', message: `npm 包 ${pkgName} 元数据解析失败` });
        return;
      }

      const distTags = meta?.['dist-tags'] && typeof meta['dist-tags'] === 'object' ? meta['dist-tags'] : {};
      const versions = meta?.versions && typeof meta.versions === 'object' ? meta.versions : {};
      const distTag = cfg.distTag || 'latest';

      let targetVer = distTags[distTag] && versions[distTags[distTag]] ? distTags[distTag] : null;
      if (!targetVer && distTag === 'latest') {
        const valid = Object.keys(versions).filter((v) => parseSemver(v)).sort((a, b) => compareSemver(b, a));
        targetVer = valid[0] || null;
      }
      if (!targetVer) {
        warnings.push({ code: 'SOURCE_DIST_TAG_MISSING', message: `npm 包 ${pkgName} 不包含标签 ${distTag}` });
        return;
      }

      const verObj = versions[targetVer];
      let manifest = null;

      if (verObj?.agyDaddy && typeof verObj.agyDaddy === 'object') {
        const candidate = {
          schemaVersion: 1,
          version: verObj.version || targetVer,
          ...verObj.agyDaddy
        };
        const chk = validateManifest(candidate, { checkHostCompatibility: false });
        if (chk.ok) {
          manifest = candidate;
        }
      }

      if (!manifest) {
        const tarballUrl = verObj?.dist?.tarball;
        if (!tarballUrl) {
          notPluginCount++;
          if (cfg.discoverMode === 'packages') {
            warnings.push({ code: 'SOURCE_PACKAGE_NOT_PLUGIN', message: `npm 包 ${pkgName} 缺少 agy-plugin.json` });
          }
          return;
        }
        const tarHeaders = { 'User-Agent': 'agy-daddy-host' };
        if (token) {
          try {
            if (new URL(tarballUrl).origin === registryOrigin) {
              tarHeaders.Authorization = `Bearer ${token}`;
            }
          } catch {}
        }
        const tarResp = await fetchWithConstraints(tarballUrl, {
          headers: tarHeaders,
          timeoutMs: TARBALL_TIMEOUT_MS,
          maxBytes: MAX_TARBALL_BYTES,
          sourceName: source.name,
          secrets
        }, ctx);
        const integrity = verObj?.dist?.integrity;
        if (integrity && typeof integrity === 'string' && integrity.startsWith('sha512-')) {
          const expectedB64 = integrity.slice('sha512-'.length);
          const actualB64 = crypto.createHash('sha512').update(tarResp.buffer).digest('base64');
          if (actualB64 !== expectedB64) {
            throw makeSourceError('SOURCE_NETWORK_ERROR', `npm 包 ${pkgName}@${targetVer} 校验和 (sha512) 不匹配`);
          }
        }
        try {
          const gunzipped = zlib.gunzipSync(tarResp.buffer);
          const tarEntries = parseTarBuffer(gunzipped);
          const manEntry = tarEntries.find((ent) => {
            if (ent.type !== '0' && ent.type !== '\0') return false;
            const parts = String(ent.name || '').split('/').filter((p) => p && p !== '.');
            const stripped = parts.slice(1).join('/');
            return stripped === 'agy-plugin.json' || ent.name === 'agy-plugin.json';
          });
          if (manEntry) {
            const parsedMan = JSON.parse(manEntry.data.toString('utf8'));
            const chk = validateManifest(parsedMan, { checkHostCompatibility: false });
            if (chk.ok) {
              manifest = parsedMan;
            }
          }
        } catch {}
      }

      if (!manifest) {
        notPluginCount++;
        if (cfg.discoverMode === 'packages') {
          warnings.push({ code: 'SOURCE_PACKAGE_NOT_PLUGIN', message: `npm 包 ${pkgName} 不是有效的 Agy-Daddy 插件` });
        }
        return;
      }

      rawEntries.push(this._buildCandidateFromManifest(manifest, {
        installSpec: `npm:${pkgName}@${targetVer}`,
        npmPackage: pkgName
      }));
    });

    if (cfg.discoverMode === 'packages' && candidateNames.length > 0 && rawEntries.length === 0) {
      if (notFoundCount === candidateNames.length) {
        throw makeSourceError('SOURCE_TARGET_NOT_FOUND', '未找到目标 npm 包，请核对包名拼写与 Registry 地址');
      }
      if (opts.isTest && notPluginCount > 0) {
        throw makeSourceError('SOURCE_INDEX_NOT_FOUND', '指定的 npm 包中未发现有效的 agy-plugin.json');
      }
    }

    return { notModified: false, headSha: null, etag: null, rawEntries, warnings };
  }

  async _cloneAndReadDir({
    repoUrl,
    ref,
    subpath,
    sourceName,
    token,
    username,
    defaultRepoForEntries,
    defaultInstallSpec,
    prevCache,
    ctx
  }) {
    assertGitRemoteAllowed(repoUrl, ctx);
    const secrets = token ? [token] : [];
    const env = buildGitCredEnv({ targetUrl: repoUrl, token, username });

    let headSha = null;
    try {
      const lsOut = await runGitAsync(['ls-remote', '--', repoUrl, ref || 'HEAD'], {
        env,
        timeoutMs: GIT_LS_REMOTE_TIMEOUT_MS,
        gitRunner: ctx.gitRunner,
        secrets
      });
      const firstLine = String(lsOut || '').split(/\r?\n/).find((l) => l.trim());
      if (firstLine) {
        headSha = firstLine.trim().split(/\s+/)[0] || null;
      }
    } catch (err) {
      if (!ref || !COMMIT_SHA_RE.test(ref)) {
        throw classifyGitError(err, sourceName, secrets);
      }
      headSha = ref;
    }

    if (!ctx.forceRebuild && headSha && prevCache?.headSha === headSha && Array.isArray(prevCache?.entries)) {
      return {
        notModified: true,
        headSha,
        etag: null,
        rawEntries: prevCache.entries,
        warnings: prevCache.syncState?.warnings || []
      };
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-src-git-'));
    try {
      const git = (args, extra = {}) => runGitAsync(args, { env, gitRunner: ctx.gitRunner, secrets, ...extra });
      const isShaRef = Boolean(ref) && COMMIT_SHA_RE.test(ref);

      try {
        if (isShaRef) {
          let fetched = false;
          if (ref.length === 40) {
            try {
              await git(['init'], { cwd: tmpDir });
              await git(['config', 'core.autocrlf', 'false'], { cwd: tmpDir });
              await git(['config', 'core.eol', 'lf'], { cwd: tmpDir });
              await git(['remote', 'add', 'origin', '--', repoUrl], { cwd: tmpDir });
              await git(['fetch', '--depth', '1', 'origin', '--', ref], { cwd: tmpDir, timeoutMs: GIT_CLONE_TIMEOUT_MS });
              await git(['checkout', 'FETCH_HEAD'], { cwd: tmpDir });
              fetched = true;
            } catch {}
          }
          if (!fetched) {
            fs.rmSync(tmpDir, { recursive: true, force: true });
            fs.mkdirSync(tmpDir, { recursive: true });
            await git(['clone', '--no-checkout', ...NO_EOL_CONVERSION_CLONE_ARGS, '--', repoUrl, tmpDir], { timeoutMs: GIT_CLONE_TIMEOUT_MS });
            await git(['checkout', '--detach', ref, '--'], { cwd: tmpDir });
          }
          const checkedOut = String(await git(['rev-parse', 'HEAD'], { cwd: tmpDir })).trim().toLowerCase();
          if (!checkedOut.startsWith(ref.toLowerCase())) {
            throw makeSourceError('SOURCE_TARGET_NOT_FOUND', `检出的提交 ${checkedOut.slice(0, 12)} 与指定的 ref ${ref} 不一致`);
          }
          headSha = checkedOut;
        } else {
          const cloneArgs = ['clone', '--depth', '1'];
          if (ref) cloneArgs.push('--branch', ref);
          cloneArgs.push(...NO_EOL_CONVERSION_CLONE_ARGS, '--', repoUrl, tmpDir);
          await git(cloneArgs, { timeoutMs: GIT_CLONE_TIMEOUT_MS });
        }
      } catch (gitErr) {
        throw classifyGitError(gitErr, sourceName, secrets);
      }

      if (!headSha) {
        try {
          headSha = await runGitAsync(['rev-parse', 'HEAD'], { cwd: tmpDir, env, gitRunner: ctx.gitRunner, secrets });
        } catch {}
      }

      let targetDir = tmpDir;
      if (subpath) {
        const safeSub = assertSafeSubpath(subpath);
        const resolvedSubdir = path.resolve(tmpDir, safeSub);
        const rel = path.relative(tmpDir, resolvedSubdir);
        if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
          throw makeSourceError('SOURCE_UNSAFE_INPUT', `不安全的子目录路径: ${subpath}`);
        }
        if (!fs.existsSync(resolvedSubdir) || !fs.statSync(resolvedSubdir).isDirectory()) {
          throw makeSourceError('SOURCE_INDEX_NOT_FOUND', `仓库中未找到子目录 ${safeSub}`);
        }
        const realStage = fs.realpathSync(tmpDir);
        const realSub = fs.realpathSync(resolvedSubdir);
        if (realSub !== realStage && !realSub.startsWith(realStage + path.sep)) {
          throw makeSourceError('SOURCE_UNSAFE_INPUT', `检测到子目录软链逃逸: ${subpath}`);
        }
        targetDir = realSub;
      }

      const manifestPath = path.join(targetDir, 'agy-plugin.json');
      const registryPath = path.join(targetDir, 'registry.json');

      if (fs.existsSync(manifestPath)) {
        let parsedMan;
        try {
          parsedMan = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        } catch {
          throw makeSourceError('SOURCE_INDEX_NOT_FOUND', 'agy-plugin.json 不是有效的 JSON 文件');
        }
        const chk = validateManifest(parsedMan, { checkHostCompatibility: false });
        if (!chk.ok) {
          throw makeSourceError('SOURCE_INDEX_NOT_FOUND', `agy-plugin.json 校验失败：${chk.errors.join('; ')}`);
        }
        return {
          notModified: false,
          headSha,
          etag: null,
          rawEntries: [this._buildCandidateFromManifest(parsedMan, {
            installSpec: defaultInstallSpec,
            repo: defaultRepoForEntries || repoUrl,
            subpath: subpath || ''
          })],
          warnings: []
        };
      }

      if (!subpath && fs.existsSync(registryPath)) {
        let regJson;
        try {
          regJson = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
        } catch {
          throw makeSourceError('SOURCE_INDEX_NOT_FOUND', 'registry.json 不是有效的 JSON 文件');
        }
        if (!Array.isArray(regJson?.plugins)) {
          throw makeSourceError('SOURCE_INDEX_NOT_FOUND', 'registry.json 缺少有效的 plugins 数组');
        }
        const rawEntries = [];
        for (const item of regJson.plugins.slice(0, MAX_ENTRIES_PER_SOURCE)) {
          const built = this._buildCandidateFromRegistryItem(item, {
            repo: defaultRepoForEntries || repoUrl,
            ref: ref || ''
          });
          if (built) rawEntries.push(built);
        }
        return { notModified: false, headSha, etag: null, rawEntries, warnings: [] };
      }

      throw makeSourceError('SOURCE_INDEX_NOT_FOUND', '目标中未发现有效的 agy-plugin.json 或 registry.json，请确认结构或子目录（subpath）');
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    }
  }

  async _fetchGitCatalog(source, token, prevCache, ctx) {
    const cfg = source.config || {};
    const frag = cfg.ref || cfg.subpath ? `#${cfg.ref || ''}${cfg.subpath ? `:${cfg.subpath}` : ''}` : '';
    const defaultInstallSpec = `git:${cfg.repoUrl}${frag}`;
    return await this._cloneAndReadDir({
      repoUrl: cfg.repoUrl,
      ref: cfg.ref || '',
      subpath: cfg.subpath || '',
      sourceName: source.name,
      token: cfg.authType === 'token' ? token : '',
      username: cfg.username || '',
      defaultRepoForEntries: cfg.repoUrl,
      defaultInstallSpec,
      prevCache,
      ctx
    });
  }

  async _fetchAdapterCatalog(source, token, prevCache, ctx, opts = {}) {
    if (source.type === 'github') {
      return await this._fetchGitHubCatalog(source, token, prevCache, ctx);
    }
    if (source.type === 'npm') {
      return await this._fetchNpmCatalog(source, token, prevCache, ctx, opts);
    }
    if (source.type === 'git') {
      return await this._fetchGitCatalog(source, token, prevCache, ctx);
    }
    return { notModified: false, headSha: null, etag: null, rawEntries: this._readOfficialEntries(), warnings: [] };
  }

  isAnyEnabledSourceStale(now = Date.now()) {
    const doc = this._readSourcesDoc();
    const cache = this._readCacheDoc();
    for (const s of doc.sources) {
      if (s.enabled === false) continue;
      const c = cache.sources?.[s.id];
      if (!c || !Number.isFinite(Number(c.fetchedAt)) || (now - Number(c.fetchedAt)) >= this.ttlMs) {
        return true;
      }
    }
    return false;
  }

  async refreshCatalog({ sourceId = null, forceRefresh = true } = {}) {
    const doc = this._readSourcesDoc();
    const secretsDoc = this._readSecretsDoc();
    const cacheBefore = this._readCacheDoc();
    const now = Date.now();
    const nowIso = new Date(now).toISOString();

    let targets;
    if (sourceId) {
      const found = doc.sources.find((s) => s.id === String(sourceId).trim());
      if (!found) {
        throw makeSourceError('SOURCE_NOT_FOUND', `未找到指定的插件来源（${sourceId}）`);
      }
      targets = [found];
    } else {
      targets = doc.sources.filter((s) => s.enabled !== false);
    }

    const partialErrors = [];
    const resultsBySourceId = new Map();

    await runWithConcurrency(targets, REFRESH_CONCURRENCY, async (source) => {
      const prev = cacheBefore.sources?.[source.id] || null;
      if (!forceRefresh && prev && Number.isFinite(Number(prev.fetchedAt)) && (now - Number(prev.fetchedAt)) < this.ttlMs) {
        return;
      }

      if (source.id === OFFICIAL_SOURCE_ID) {
        if (source.enabled === false) {
          resultsBySourceId.set(source.id, {
            fetchedAt: prev?.fetchedAt || 0,
            etag: prev?.etag || null,
            headSha: null,
            sourceMode: prev?.sourceMode || 'bundled',
            registryUrl: this.officialRegistryUrl,
            registry: prev?.registry || null,
            syncState: {
              status: 'idle',
              lastSyncedAt: prev?.syncState?.lastSyncedAt || null,
              pluginCount: 0,
              errorCode: null,
              errorMessage: null,
              sourceMode: prev?.sourceMode || 'bundled',
              usingCachedFallback: false,
              usingBundledFallback: false,
              warnings: []
            },
            entries: []
          });
          return;
        }

        const officialCtx = {
          fetch: this.fetch,
          gitRunner: this.gitRunner,
          allowNetworkInTest: this.allowNetworkInTest,
          forceRebuild: Boolean(forceRefresh),
          secrets: []
        };

        try {
          const fetched = await this._fetchOfficialRemoteRegistry(source, prev, officialCtx);
          const mergedReg = mergeOfficialRegistry(fetched.registry, loadBundledRegistry(this._pathOpts()));
          const officialEntries = this._readOfficialEntries({ registry: mergedReg });
          resultsBySourceId.set(source.id, {
            fetchedAt: now,
            etag: fetched.etag || prev?.etag || null,
            headSha: null,
            sourceMode: 'remote',
            registryUrl: this.officialRegistryUrl,
            registry: fetched.registry,
            syncState: {
              status: 'ok',
              lastSyncedAt: nowIso,
              pluginCount: officialEntries.length,
              errorCode: null,
              errorMessage: null,
              sourceMode: 'remote',
              usingCachedFallback: false,
              usingBundledFallback: false,
              warnings: fetched.warnings || []
            },
            entries: officialEntries
          });
        } catch (err) {
          const hasPrevRemote = Boolean(
            prev?.registry &&
            Array.isArray(prev.registry.plugins) &&
            prev.registry.plugins.length > 0
          );
          const bundledReg = loadBundledRegistry(this._pathOpts());
          const fallbackReg = hasPrevRemote
            ? mergeOfficialRegistry(prev.registry, bundledReg)
            : bundledReg;
          const fallbackEntries = this._readOfficialEntries({ registry: fallbackReg });
          const fallbackMode = hasPrevRemote ? 'cache' : 'bundled';

          if (err?.blockedInTest) {
            resultsBySourceId.set(source.id, {
              fetchedAt: prev?.fetchedAt || 0,
              etag: prev?.etag || null,
              headSha: null,
              sourceMode: fallbackMode,
              registryUrl: this.officialRegistryUrl,
              registry: hasPrevRemote ? prev.registry : null,
              syncState: {
                status: 'ok',
                lastSyncedAt: prev?.syncState?.lastSyncedAt || null,
                pluginCount: fallbackEntries.length,
                errorCode: null,
                errorMessage: null,
                sourceMode: fallbackMode,
                usingCachedFallback: hasPrevRemote,
                usingBundledFallback: !hasPrevRemote,
                warnings: []
              },
              entries: fallbackEntries
            });
            return;
          }

          const errorCode = err?.code || 'SOURCE_NETWORK_ERROR';
          const errorMessage = redactSecretsFromText(err?.message || String(err), []);
          const fallbackWarning = {
            code: hasPrevRemote ? 'OFFICIAL_CACHE_FALLBACK' : 'OFFICIAL_BUNDLED_FALLBACK',
            message: hasPrevRemote
              ? '远端官方清单拉取失败，已降级使用上次缓存的官方清单'
              : '远端官方清单拉取失败，已降级使用内置离线 data/registry.json'
          };
          resultsBySourceId.set(source.id, {
            fetchedAt: prev?.fetchedAt || 0,
            etag: prev?.etag || null,
            headSha: null,
            sourceMode: fallbackMode,
            registryUrl: this.officialRegistryUrl,
            registry: hasPrevRemote ? prev.registry : null,
            syncState: {
              status: 'error',
              lastSyncedAt: prev?.syncState?.lastSyncedAt || null,
              lastAttemptAt: nowIso,
              pluginCount: fallbackEntries.length,
              errorCode,
              errorMessage,
              sourceMode: fallbackMode,
              usingCachedFallback: hasPrevRemote,
              usingBundledFallback: !hasPrevRemote,
              warnings: [fallbackWarning]
            },
            entries: fallbackEntries
          });
          partialErrors.push({
            sourceId: source.id,
            sourceName: source.name,
            errorCode,
            errorMessage,
            usingCachedFallback: true,
            usingBundledFallback: !hasPrevRemote,
            fallbackMode
          });
        }
        return;
      }

      const token = secretsDoc.secrets?.[source.id]?.token || '';
      const ctx = {
        fetch: this.fetch,
        gitRunner: this.gitRunner,
        allowNetworkInTest: this.allowNetworkInTest,
        forceRebuild: Boolean(forceRefresh),
        secrets: token ? [token] : []
      };

      try {
        const fetched = await this._fetchAdapterCatalog(source, token, prev, ctx);
        const filtered = fetched.notModified && Array.isArray(prev?.entries)
          ? { entries: prev.entries, warnings: fetched.warnings || prev.syncState?.warnings || [] }
          : this._filterAndNormalizeEntries(source, Boolean(token), fetched.rawEntries, fetched.warnings);

        resultsBySourceId.set(source.id, {
          fetchedAt: now,
          etag: fetched.etag || prev?.etag || null,
          headSha: fetched.headSha || prev?.headSha || null,
          syncState: {
            status: 'ok',
            lastSyncedAt: nowIso,
            pluginCount: filtered.entries.length,
            errorCode: null,
            errorMessage: null,
            warnings: filtered.warnings
          },
          entries: filtered.entries
        });
      } catch (err) {
        const errorCode = err?.code || 'SOURCE_NETWORK_ERROR';
        const errorMessage = redactSecretsFromText(err?.message || String(err), token ? [token] : []);
        const hasPrevEntries = Array.isArray(prev?.entries) && prev.entries.length > 0;
        const syncState = {
          status: 'error',
          lastSyncedAt: prev?.syncState?.lastSyncedAt || null,
          lastAttemptAt: nowIso,
          pluginCount: prev?.entries?.length || 0,
          errorCode,
          errorMessage,
          usingCachedFallback: hasPrevEntries,
          warnings: prev?.syncState?.warnings || []
        };
        resultsBySourceId.set(source.id, {
          fetchedAt: prev?.fetchedAt || 0,
          etag: prev?.etag || null,
          headSha: prev?.headSha || null,
          syncState,
          entries: Array.isArray(prev?.entries) ? prev.entries : []
        });
        partialErrors.push({
          sourceId: source.id,
          sourceName: source.name,
          errorCode,
          errorMessage,
          usingCachedFallback: hasPrevEntries
        });
      }
    });

    if (resultsBySourceId.size > 0) {
      this._writeCacheDoc((cacheDoc) => {
        for (const [sid, val] of resultsBySourceId.entries()) {
          cacheDoc.sources[sid] = val;
        }
        return cacheDoc;
      });
    }

    return {
      ok: true,
      refreshedAt: nowIso,
      sources: this.listSources(),
      partialErrors
    };
  }

  getCatalogSnapshot({ installedIds = new Set(), installedRecordsById = new Map() } = {}) {
    const doc = this._readSourcesDoc();
    const secretsDoc = this._readSecretsDoc();
    const cacheDoc = this._readCacheDoc();
    const sourcesView = doc.sources.map((s) => this._toSourceView(s, secretsDoc, cacheDoc));
    const sourceNameById = new Map(doc.sources.map((s) => [s.id, s.name]));

    const entriesBySource = {};
    const primaryById = new Map();
    const catalog = [];
    const partialErrors = [];
    let cacheStale = false;
    const now = Date.now();

    for (const source of doc.sources) {
      if (source.enabled === false) {
        entriesBySource[source.id] = [];
        continue;
      }

      let rawSourceEntries = [];
      const cached = cacheDoc.sources?.[source.id] || null;
      if (source.id === OFFICIAL_SOURCE_ID) {
        if (!cached || !Number.isFinite(Number(cached.fetchedAt)) || (now - Number(cached.fetchedAt)) >= this.ttlMs) {
          cacheStale = true;
        }
        rawSourceEntries = this._readOfficialEntries();
        if (cached?.syncState?.status === 'error') {
          partialErrors.push({
            sourceId: source.id,
            sourceName: source.name,
            errorCode: cached.syncState.errorCode || 'SOURCE_NETWORK_ERROR',
            errorMessage: cached.syncState.errorMessage || '同步失败',
            usingCachedFallback: rawSourceEntries.length > 0,
            usingBundledFallback: Boolean(cached.syncState.usingBundledFallback),
            fallbackMode: cached.syncState.sourceMode || 'bundled'
          });
        }
      } else {
        if (!cached || !Number.isFinite(Number(cached.fetchedAt)) || (now - Number(cached.fetchedAt)) >= this.ttlMs) {
          cacheStale = true;
        }
        rawSourceEntries = Array.isArray(cached?.entries) ? cached.entries : [];
        if (cached?.syncState?.status === 'error') {
          partialErrors.push({
            sourceId: source.id,
            sourceName: source.name,
            errorCode: cached.syncState.errorCode || 'SOURCE_NETWORK_ERROR',
            errorMessage: cached.syncState.errorMessage || '同步失败',
            usingCachedFallback: rawSourceEntries.length > 0
          });
        }
      }

      const sourceList = [];
      for (const item of rawSourceEntries) {
        const instRec = installedRecordsById instanceof Map ? installedRecordsById.get(item.id) : null;
        const isInstalled = installedIds.has(item.id);
        const instSrcId = instRec?.marketplaceSourceId ||
          (instRec && (String(instRec.sourceSpec || '').startsWith('registry:') || String(instRec.sourceSpec || '').startsWith('bundled:') || String(instRec.id || '').startsWith('agy-daddy.'))
            ? OFFICIAL_SOURCE_ID
            : null);

        const viewItem = {
          ...item,
          recommendedSpec: item.installSpec || item.recommendedSpec || '',
          installSpec: item.installSpec || item.recommendedSpec || '',
          sourceId: source.id,
          sourceName: source.name,
          sourceType: source.type,
          shadowedCount: 0,
          shadowedSources: [],
          installed: isInstalled,
          installedVersion: instRec?.version || null,
          enabled: instRec ? instRec.enabled !== false : null,
          installedFromSourceId: instSrcId,
          installedFromSourceName: instSrcId ? (sourceNameById.get(instSrcId) || instSrcId) : null
        };
        sourceList.push(viewItem);

        if (!isInstalled) {
          const existingPrimary = primaryById.get(item.id);
          if (!existingPrimary) {
            const primaryCopy = { ...viewItem, shadowedCount: 0, shadowedSources: [] };
            primaryById.set(item.id, primaryCopy);
            catalog.push(primaryCopy);
          } else {
            existingPrimary.shadowedCount += 1;
            existingPrimary.shadowedSources.push({
              sourceId: source.id,
              sourceName: source.name,
              sourceType: source.type,
              version: viewItem.version
            });
          }
        }
      }

      entriesBySource[source.id] = sourceList;
    }

    return {
      catalog,
      marketplace: {
        sources: sourcesView,
        entriesBySource,
        partialErrors,
        cacheStale
      }
    };
  }

  resolveInstallContext(sourceId, specOrPluginId = '') {
    const id = String(sourceId || '').trim();
    if (!id) return null;
    const doc = this._readSourcesDoc();
    const source = doc.sources.find((s) => s.id === id);
    if (!source) {
      throw makeSourceError('SOURCE_NOT_FOUND', `未找到指定的插件来源（${id}）`);
    }

    const token = this._getSecretToken(id);
    const cache = this._readCacheDoc();
    const sourceEntries = id === OFFICIAL_SOURCE_ID
      ? this._readOfficialEntries()
      : (Array.isArray(cache.sources?.[id]?.entries) ? cache.sources[id].entries : []);

    const rawInput = String(specOrPluginId || '').trim();
    const matchedEntry = sourceEntries.find((e) => e.id === rawInput || e.shortName === rawInput || e.installSpec === rawInput) || null;
    const isDirectSpec = /^(?:local:|git:|github:|npm:|https?:\/\/|\/|\.\.?\/|[A-Za-z]:[\\/])/.test(rawInput);
    const resolvedSpec = matchedEntry?.installSpec || (isDirectSpec ? rawInput : '');

    if (!resolvedSpec) {
      throw makeSourceError('SOURCE_TARGET_NOT_FOUND', `在来源「${source.name}」中未找到插件「${rawInput}」`);
    }

    const gitEnv = (source.type === 'github' || source.type === 'git') && token
      ? buildGitCredEnv({
          targetUrl: source.type === 'github'
            ? (source.config?.mirrorUrl || `https://github.com/${source.config?.repo}.git`)
            : source.config?.repoUrl,
          token,
          username: source.type === 'git' ? (source.config?.username || '') : 'x-access-token'
        })
      : ((source.type === 'github' || source.type === 'git') ? buildGitCredEnv({}) : undefined);

    return {
      source: this._toSourceView(source, this._readSecretsDoc(), cache),
      spec: resolvedSpec,
      trustLevel: source.type === 'official' ? undefined : 'T2',
      npmRegistryUrl: source.type === 'npm' ? source.config?.registryUrl : undefined,
      npmAuthToken: source.type === 'npm' ? token : undefined,
      gitRef: (source.type === 'github' || source.type === 'git') ? (source.config?.ref || null) : null,
      gitMirrorUrl: source.type === 'github' ? (source.config?.mirrorUrl || '') : '',
      gitToken: (source.type === 'github' || source.type === 'git') ? token : undefined,
      gitUsername: source.type === 'git' ? (source.config?.username || '') : '',
      gitEnv,
      subpath: (source.type === 'github' || source.type === 'git') ? (source.config?.subpath || null) : null,
      marketplaceSourceId: source.id,
      marketplaceSourceType: source.type
    };
  }

  resolveUpdateContextForRecord(installedRecord) {
    const sourceId = installedRecord?.marketplaceSourceId ? String(installedRecord.marketplaceSourceId).trim() : '';
    if (!sourceId) return { bound: false };

    const doc = this._readSourcesDoc();
    const source = doc.sources.find((s) => s.id === sourceId);
    if (!source) {
      return {
        bound: true,
        status: 'source_missing',
        blockReason: 'SOURCE_MISSING',
        errorMessage: '所属来源已移除，无法自动检查更新'
      };
    }
    if (source.enabled === false) {
      return {
        bound: true,
        status: 'source_disabled',
        blockReason: 'SOURCE_DISABLED',
        errorMessage: '所属来源已禁用'
      };
    }

    const token = this._getSecretToken(sourceId);
    const gitEnv = (source.type === 'github' || source.type === 'git')
      ? buildGitCredEnv({
          targetUrl: source.type === 'github'
            ? (source.config?.mirrorUrl || `https://github.com/${source.config?.repo}.git`)
            : source.config?.repoUrl,
          token,
          username: source.type === 'git' ? (source.config?.username || '') : 'x-access-token'
        })
      : undefined;

    return {
      bound: true,
      status: 'ok',
      source: this._toSourceView(source, this._readSecretsDoc(), this._readCacheDoc()),
      npmRegistryUrl: source.type === 'npm' ? source.config?.registryUrl : undefined,
      distTag: source.type === 'npm' ? (source.config?.distTag || 'latest') : undefined,
      npmAuthToken: source.type === 'npm' ? token : undefined,
      gitMirrorUrl: source.type === 'github' ? (source.config?.mirrorUrl || '') : '',
      gitRef: (source.type === 'github' || source.type === 'git') ? (source.config?.ref || null) : null,
      gitToken: (source.type === 'github' || source.type === 'git') ? token : undefined,
      gitUsername: source.type === 'git' ? (source.config?.username || '') : '',
      gitEnv,
      subpath: (source.type === 'github' || source.type === 'git') ? (source.config?.subpath || null) : null,
      forceT2: source.type !== 'official'
    };
  }
}

module.exports = {
  OFFICIAL_SOURCE_ID,
  DEFAULT_OFFICIAL_REGISTRY_URL,
  DEFAULT_TTL_MS,
  MAX_ENTRIES_PER_SOURCE,
  MAX_NPM_PACKAGES,
  makeSourceError,
  resolveOfficialRegistryUrl,
  buildTargetSummary,
  computeCanonicalKey,
  normalizeGitHubRepoInput,
  validateAndNormalizeSourceInput,
  buildGitCredEnv,
  MarketplaceSourceService
};
