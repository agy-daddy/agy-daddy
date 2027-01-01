// @ts-check
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const {
  getStateDir,
  getPluginsDir,
  getMarketplaceCatalogCachePath,
  assertSafePluginId,
  redactUrl
} = require('./paths');
const { safeReadJsonSync, safeWriteJsonSync, withFileLockSync } = require('./storage');
const { validateManifest, evaluateTrustPolicy } = require('../contracts/manifest-validator');
const { satisfies, compareSemver, parseSemver } = require('../contracts/semver');
const { extractTarGzToDir } = require('./tar');
const {
  normalizeNativeConfig,
  inspectPluginNativeStatus,
  rollbackPluginRules,
  syncPluginNativeArtifacts,
  removePluginNativeArtifacts
} = require('./native-sync');

const DEFAULT_REGISTRY_PATH = path.resolve(__dirname, '..', '..', 'data', 'registry.json');
const HOST_ROOT_DIR = path.resolve(__dirname, '..', '..');
const DEFAULT_MAX_TARBALL_BYTES = 64 * 1024 * 1024; // 64MB

const VALID_REGISTRY_TRUST_LEVELS = new Set(['T0', 'T1', 'T2']);

function pickRegistryText(val, fallback = '') {
  if (typeof val === 'string' && val.trim()) return val.trim();
  if (val && typeof val === 'object') {
    const picked = val['zh-CN'] || val.en || Object.values(val)[0];
    if (typeof picked === 'string' && picked.trim()) return picked.trim();
  }
  return fallback;
}

function loadBundledRegistry(options = {}) {
  const regPath = options.registryPath ? path.resolve(options.registryPath) : DEFAULT_REGISTRY_PATH;
  const res = safeReadJsonSync(regPath, { schemaVersion: 1, plugins: [] }, { quarantineCorrupt: false });
  return res.data || { schemaVersion: 1, plugins: [] };
}

function mergeOfficialRegistry(remoteRegistry, bundledRegistry) {
  const bundled = bundledRegistry && typeof bundledRegistry === 'object'
    ? bundledRegistry
    : { schemaVersion: 1, plugins: [] };
  if (!remoteRegistry || typeof remoteRegistry !== 'object' || !Array.isArray(remoteRegistry.plugins)) {
    return bundled;
  }

  const bundledById = new Map();
  for (const item of Array.isArray(bundled.plugins) ? bundled.plugins : []) {
    if (item && typeof item.id === 'string' && item.id.trim()) {
      bundledById.set(item.id.trim(), item);
    }
  }

  const mergedPlugins = [];
  const seenIds = new Set();
  for (const rawEntry of remoteRegistry.plugins) {
    if (!rawEntry || typeof rawEntry !== 'object') continue;
    const id = typeof rawEntry.id === 'string' ? rawEntry.id.trim() : '';
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);

    const fallback = bundledById.get(id) || null;
    const rawTrust = typeof rawEntry.trustLevel === 'string' ? rawEntry.trustLevel.trim() : '';
    const fallbackTrust = typeof fallback?.trustLevel === 'string' ? fallback.trustLevel.trim() : '';
    const trustLevel = VALID_REGISTRY_TRUST_LEVELS.has(rawTrust)
      ? rawTrust
      : (VALID_REGISTRY_TRUST_LEVELS.has(fallbackTrust) ? fallbackTrust : (id.startsWith('agy-daddy.') ? 'T0' : 'T1'));

    const name = pickRegistryText(rawEntry.name, '')
      || pickRegistryText(rawEntry.displayName, '')
      || pickRegistryText(fallback?.name, '')
      || pickRegistryText(fallback?.displayName, '')
      || id;
    const description = pickRegistryText(rawEntry.description, '')
      || pickRegistryText(fallback?.description, '');

    const merged = {
      ...(fallback || {}),
      ...rawEntry,
      id,
      trustLevel,
      name,
      description
    };
    if (rawEntry.shortName === undefined && fallback?.shortName) {
      merged.shortName = fallback.shortName;
    }
    if (rawEntry.defaultEnabled === undefined && fallback?.defaultEnabled !== undefined) {
      merged.defaultEnabled = fallback.defaultEnabled;
    }
    if (rawEntry.bundledPath === undefined && fallback?.bundledPath !== undefined) {
      merged.bundledPath = fallback.bundledPath;
    }
    mergedPlugins.push(merged);
  }

  if (mergedPlugins.length === 0) {
    return bundled;
  }

  return {
    ...bundled,
    ...remoteRegistry,
    plugins: mergedPlugins
  };
}

function loadCachedOfficialRegistry(options = {}) {
  try {
    const cachePath = getMarketplaceCatalogCachePath(options);
    const res = safeReadJsonSync(cachePath, null, { quarantineCorrupt: false });
    const cachedReg = res?.data?.sources?.official?.registry;
    if (cachedReg && typeof cachedReg === 'object' && Array.isArray(cachedReg.plugins) && cachedReg.plugins.length > 0) {
      return cachedReg;
    }
  } catch {}
  return null;
}

function loadRegistry(options = {}) {
  const bundled = loadBundledRegistry(options);
  if (options.bundledOnly === true) return bundled;
  if (options.registryPath && options.useRemoteCache !== true) return bundled;
  const cachedRemote = loadCachedOfficialRegistry(options);
  if (cachedRemote) {
    return mergeOfficialRegistry(cachedRemote, bundled);
  }
  return bundled;
}

function getInstalledIndexPath(options = {}) {
  return path.join(getStateDir(options), 'installed-plugins.json');
}

function readInstalledIndex(options = {}) {
  const indexPath = getInstalledIndexPath(options);
  const res = safeReadJsonSync(indexPath, { schemaVersion: 1, plugins: {} }, { quarantineCorrupt: true });
  const data = res.data && typeof res.data === 'object' ? res.data : { schemaVersion: 1, plugins: {} };
  if (!data.plugins || typeof data.plugins !== 'object') data.plugins = {};
  return data;
}

function writeInstalledIndex(data, options = {}) {
  const indexPath = getInstalledIndexPath(options);
  return withFileLockSync(indexPath, () => safeWriteJsonSync(indexPath, data));
}

function parseNpmSpec(raw) {
  const body = raw.slice('npm:'.length).trim();
  if (!body) throw new Error('Invalid npm package spec');
  const atIdx = body.startsWith('@') ? body.indexOf('@', 1) : body.indexOf('@');
  if (atIdx > 0) {
    return {
      packageName: body.slice(0, atIdx),
      versionRange: body.slice(atIdx + 1) || '*'
    };
  }
  return { packageName: body, versionRange: '*' };
}

function assertSafeSubpath(subpath) {
  if (typeof subpath !== 'string') {
    throw new Error(`Invalid plugin subpath: ${String(subpath)}`);
  }
  const raw = subpath.trim();
  if (!raw || raw.startsWith('/') || raw.includes('\\') || raw.includes(':') || raw.includes('\0')) {
    throw new Error(`Invalid plugin subpath: ${subpath}`);
  }
  let cleaned = raw;
  while (cleaned.startsWith('./')) {
    cleaned = cleaned.slice(2);
  }
  cleaned = cleaned.replace(/\/+$/, '');
  if (!cleaned || cleaned === '.') {
    throw new Error(`Invalid plugin subpath: ${subpath}`);
  }
  const segments = cleaned.split('/');
  if (segments.some((seg) => !seg || seg === '.' || seg === '..')) {
    throw new Error(`Invalid plugin subpath: ${subpath}`);
  }
  return cleaned;
}

function parseGitRefAndSubpath(fragment) {
  if (fragment === undefined || fragment === null) {
    return { ref: null, subpath: null };
  }
  const raw = String(fragment);
  if (!raw) {
    return { ref: null, subpath: null };
  }
  const colonIdx = raw.indexOf(':');
  if (colonIdx === -1) {
    return { ref: raw.trim() || null, subpath: null };
  }
  const ref = raw.slice(0, colonIdx).trim() || null;
  const rawSubpath = raw.slice(colonIdx + 1);
  return {
    ref,
    subpath: assertSafeSubpath(rawSubpath)
  };
}

function parseGitHubTreeUrl(rawUrl) {
  let parsedUrl;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    return null;
  }
  const host = parsedUrl.hostname.toLowerCase();
  if (host !== 'github.com' && host !== 'www.github.com') {
    return null;
  }
  const segments = parsedUrl.pathname.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
  if (segments.length < 4 || segments[2] !== 'tree') {
    return null;
  }
  const owner = decodeURIComponent(segments[0]);
  const repo = decodeURIComponent(segments[1]).replace(/\.git$/, '');
  if (!owner || !repo) {
    return null;
  }
  const ref = decodeURIComponent(segments[3]) || null;
  const rawSubpath = segments.slice(4).map((seg) => decodeURIComponent(seg)).join('/');
  const subpath = rawSubpath ? assertSafeSubpath(rawSubpath) : null;
  return {
    url: `https://github.com/${owner}/${repo}.git`,
    ref,
    subpath
  };
}

function parsePluginSource(spec, options = {}) {
  const raw = String(spec || '').trim();
  if (!raw) throw new Error('Plugin source spec cannot be empty');
  const registry = options.registry || loadRegistry(options);

  if (raw.startsWith('local:')) {
    const targetPath = path.resolve(raw.slice('local:'.length).trim());
    return { kind: 'local', path: targetPath, trustLevel: options.trustLevel || 'T2', spec: raw };
  }

  if (raw.startsWith('git:')) {
    const rest = raw.slice('git:'.length).trim();
    const hashIdx = rest.indexOf('#');
    const url = hashIdx >= 0 ? rest.slice(0, hashIdx) : rest;
    const fragment = hashIdx >= 0 ? rest.slice(hashIdx + 1) : '';
    const { ref, subpath } = parseGitRefAndSubpath(fragment);
    return { kind: 'git', url, ref, subpath, trustLevel: options.trustLevel || 'T2', spec: raw };
  }

  if (raw.startsWith('github:')) {
    const rest = raw.slice('github:'.length).trim();
    const hashIdx = rest.indexOf('#');
    const slug = hashIdx >= 0 ? rest.slice(0, hashIdx) : rest;
    const fragment = hashIdx >= 0 ? rest.slice(hashIdx + 1) : '';
    const { ref, subpath } = parseGitRefAndSubpath(fragment);
    const url = `https://github.com/${slug.replace(/\.git$/, '')}.git`;
    const isOfficial = slug.startsWith(`${registry.organization || 'agy-daddy'}/`);
    return {
      kind: 'git',
      url,
      ref,
      subpath,
      trustLevel: options.trustLevel || (isOfficial ? 'T0' : 'T2'),
      spec: raw
    };
  }

  if (raw.startsWith('npm:')) {
    const { packageName, versionRange } = parseNpmSpec(raw);
    const isOfficial = packageName.startsWith('@agy-daddy/');
    return {
      kind: 'npm',
      packageName,
      versionRange,
      trustLevel: options.trustLevel || (isOfficial ? 'T0' : 'T2'),
      spec: raw
    };
  }

  if (raw.startsWith('https://') || raw.startsWith('http://') || raw.startsWith('git+')) {
    const clean = raw.replace(/^git\+/, '');
    const hashIdx = clean.indexOf('#');
    const rawUrl = hashIdx >= 0 ? clean.slice(0, hashIdx) : clean;
    const fragment = hashIdx >= 0 ? clean.slice(hashIdx + 1) : '';
    const treeInfo = parseGitHubTreeUrl(rawUrl);
    const { ref: fragRef, subpath: fragSubpath } = parseGitRefAndSubpath(fragment);
    const url = treeInfo ? treeInfo.url : rawUrl;
    const ref = fragRef || treeInfo?.ref || null;
    const subpath = fragSubpath || treeInfo?.subpath || null;
    return { kind: 'git', url, ref, subpath, trustLevel: options.trustLevel || 'T2', spec: raw };
  }

  // 直接传入本地目录路径
  if (
    raw.startsWith('/') ||
    raw.startsWith('./') ||
    raw.startsWith('../') ||
    raw.startsWith('.\\') ||
    raw.startsWith('..\\') ||
    /^[A-Za-z]:[\\/]/.test(raw)
  ) {
    return { kind: 'local', path: path.resolve(raw), trustLevel: options.trustLevel || 'T2', spec: `local:${path.resolve(raw)}` };
  }

  // 短名或完整 id 查官方注册表
  const regEntry = (registry.plugins || []).find((p) => p.shortName === raw || p.id === raw);
  if (regEntry) {
    if (regEntry.bundledPath) {
      const bundledDir = path.resolve(options.hostRoot || HOST_ROOT_DIR, regEntry.bundledPath);
      if (fs.existsSync(bundledDir)) {
        return {
          kind: 'local',
          path: bundledDir,
          trustLevel: options.trustLevel || regEntry.trustLevel || 'T0',
          registryEntry: regEntry,
          spec: `bundled:${regEntry.id}`
        };
      }
    }
    return {
      kind: 'git',
      url: regEntry.repo,
      ref: regEntry.ref || null,
      subpath: regEntry.subpath ? assertSafeSubpath(regEntry.subpath) : null,
      trustLevel: options.trustLevel || regEntry.trustLevel || 'T0',
      registryEntry: regEntry,
      spec: `registry:${regEntry.id}`
    };
  }

  throw new Error(`Unknown plugin source or shortName: ${raw}`);
}

function readManifestFromDir(pluginDir) {
  const manifestPath = path.join(pluginDir, 'agy-plugin.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Missing agy-plugin.json in ${pluginDir}`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const validation = validateManifest(manifest);
  if (!validation.ok) {
    throw new Error(`Invalid manifest in ${pluginDir}: ${validation.errors.join('; ')}`);
  }
  return manifest;
}

function copyDirSync(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    if (ent.name === '.git' || ent.name === 'node_modules') continue;
    const s = path.join(src, ent.name);
    const d = path.join(dst, ent.name);
    if (ent.isDirectory()) copyDirSync(s, d);
    else if (ent.isFile()) fs.copyFileSync(s, d);
  }
}

function moveDirSync(src, dst) {
  try {
    fs.renameSync(src, dst);
  } catch (err) {
    if (err && (err.code === 'EXDEV' || err.code === 'EPERM' || err.code === 'EACCES')) {
      copyDirSync(src, dst);
      fs.rmSync(src, { recursive: true, force: true });
      return;
    }
    throw err;
  }
}

const NO_EOL_CONVERSION_CLONE_ARGS = ['-c', 'core.autocrlf=false', '-c', 'core.eol=lf'];

function defaultGitRunner(args, cwd, env) {
  const baseEnv = env || process.env;
  return execFileSync('git', args, {
    cwd,
    env: {
      ...baseEnv,
      GIT_TERMINAL_PROMPT: '0',
      GCM_INTERACTIVE: 'never',
      GIT_SSH_COMMAND: baseEnv.GIT_SSH_COMMAND || 'ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10'
    },
    encoding: 'utf8',
    timeout: 30000,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  }).trim();
}

function isGitShaRef(ref) {
  return Boolean(ref && /^[0-9a-f]{7,40}$/i.test(ref));
}

function checkoutGitShaRef(gitRun, repoUrl, destDir, sha, env) {
  try { fs.rmSync(destDir, { recursive: true, force: true }); } catch {}
  fs.mkdirSync(destDir, { recursive: true });
  gitRun(['init'], destDir, env);
  gitRun(['config', 'core.autocrlf', 'false'], destDir, env);
  gitRun(['config', 'core.eol', 'lf'], destDir, env);
  gitRun(['remote', 'add', 'origin', '--', repoUrl], destDir, env);
  let shallowFetched = true;
  try {
    gitRun(['fetch', '--depth', '1', 'origin', '--', sha], destDir, env);
  } catch {
    shallowFetched = false;
  }
  if (shallowFetched) {
    gitRun(['checkout', '--detach', 'FETCH_HEAD'], destDir, env);
  } else {
    gitRun(['fetch', '--tags', 'origin'], destDir, env);
    let resolved;
    try {
      resolved = String(gitRun(['rev-parse', '--verify', '--quiet', `${sha}^{commit}`], destDir, env) || '').trim();
    } catch {}
    if (!resolved) throw new Error(`Pinned git ref ${sha} was not found in the remote repository`);
    gitRun(['checkout', '--detach', resolved], destDir, env);
  }
  const head = String(gitRun(['rev-parse', 'HEAD'], destDir, env) || '').trim();
  if (!head.toLowerCase().startsWith(String(sha).toLowerCase())) {
    throw new Error(`Pinned git ref ${sha} could not be checked out (HEAD is ${head || 'unknown'})`);
  }
  return head;
}

function encodeNpmPackagePath(packageName) {
  const pkg = String(packageName || '').trim();
  if (pkg.startsWith('@')) {
    const slashIdx = pkg.indexOf('/');
    if (slashIdx > 1) {
      const scope = pkg.slice(1, slashIdx);
      const name = pkg.slice(slashIdx + 1);
      return `@${encodeURIComponent(scope)}%2F${encodeURIComponent(name)}`;
    }
  }
  return encodeURIComponent(pkg);
}

async function readResponseBufferWithLimit(resp, maxBytes) {
  const rawLen = resp?.headers?.get?.('content-length');
  const declaredLen = rawLen !== null && rawLen !== undefined && rawLen !== '' ? Number(rawLen) : NaN;
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    if (resp?.body) {
      if (typeof resp.body.cancel === 'function') {
        try { await resp.body.cancel(); } catch {}
      } else if (typeof resp.body.getReader === 'function') {
        try { await resp.body.getReader().cancel(); } catch {}
      }
    }
    const err = Object.assign(new Error(`Tarball download size (${declaredLen} bytes) exceeds limit (${maxBytes} bytes)`), {
      code: 'TARBALL_TOO_LARGE'
    });
    throw err;
  }
  if (resp?.body && typeof resp.body.getReader === 'function') {
    const reader = resp.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value);
        total += chunk.length;
        if (total > maxBytes) {
          try { await reader.cancel(); } catch {}
          const err = Object.assign(new Error(`Tarball download size exceeds limit (${maxBytes} bytes)`), {
            code: 'TARBALL_TOO_LARGE'
          });
          throw err;
        }
        chunks.push(chunk);
      }
      return Buffer.concat(chunks, total);
    } catch (err) {
      if (err && err.code === 'TARBALL_TOO_LARGE') throw err;
      try { await reader.cancel(); } catch {}
      throw err;
    }
  }
  const buf = Buffer.from(await resp.arrayBuffer());
  if (buf.length > maxBytes) {
    const err = Object.assign(new Error(`Tarball download size (${buf.length} bytes) exceeds limit (${maxBytes} bytes)`), {
      code: 'TARBALL_TOO_LARGE'
    });
    throw err;
  }
  return buf;
}

async function fetchNpmTarballToDir(parsed, stagingDir, options = {}) {
  const fetchImpl = options.fetch || globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new Error('fetch is unavailable for npm installation');
  }
  const registryBase = String(
    options.npmRegistryUrl || process.env.AGY_DADDY_NPM_REGISTRY || 'https://registry.npmjs.org'
  ).replace(/\/+$/, '');
  let registryOrigin = '';
  try { registryOrigin = new URL(registryBase).origin; } catch {}
  const authToken = typeof options.npmAuthToken === 'string' && options.npmAuthToken ? options.npmAuthToken : '';
  const metaUrl = `${registryBase}/${encodeNpmPackagePath(parsed.packageName)}`;
  const metaHeaders = { Accept: 'application/json' };
  try {
    if (authToken && registryOrigin && new URL(metaUrl).origin === registryOrigin) {
      metaHeaders.Authorization = `Bearer ${authToken}`;
    }
  } catch {}
  const metaResp = await fetchImpl(metaUrl, { headers: metaHeaders });
  if (!metaResp.ok) {
    throw new Error(`Failed to fetch npm metadata (${metaResp.status}): ${metaUrl}`);
  }
  const meta = await metaResp.json();
  const distTags = meta['dist-tags'] && typeof meta['dist-tags'] === 'object' ? meta['dist-tags'] : {};
  const requestedRange = String(parsed.versionRange || '*').trim() || '*';
  let targetVer = null;
  if (requestedRange !== '*' && distTags[requestedRange] && meta.versions?.[distTags[requestedRange]]) {
    targetVer = distTags[requestedRange];
  } else if (requestedRange === '*' && distTags.latest && meta.versions?.[distTags.latest]) {
    targetVer = distTags.latest;
  } else {
    const versions = Object.keys(meta.versions || {}).filter((v) => parseSemver(v));
    const matching = versions
      .filter((v) => satisfies(v, requestedRange))
      .sort((a, b) => compareSemver(b, a));
    targetVer = matching[0] || null;
  }
  if (!targetVer) {
    throw new Error(`No matching npm version for ${parsed.packageName}@${parsed.versionRange}`);
  }
  const verObj = meta.versions[targetVer];
  const tarballUrl = verObj?.dist?.tarball;
  if (!tarballUrl) {
    throw new Error(`Missing tarball URL for ${parsed.packageName}@${targetVer}`);
  }
  const tarHeaders = {};
  try {
    if (authToken && registryOrigin && new URL(tarballUrl).origin === registryOrigin) {
      tarHeaders.Authorization = `Bearer ${authToken}`;
    }
  } catch {}
  const maxTarballBytes = Number.isInteger(options.maxTarballBytes) && options.maxTarballBytes > 0
    ? options.maxTarballBytes
    : DEFAULT_MAX_TARBALL_BYTES;
  const tarResp = await fetchImpl(tarballUrl, Object.keys(tarHeaders).length ? { headers: tarHeaders } : undefined);
  if (!tarResp.ok) {
    throw new Error(`Failed to download tarball (${tarResp.status}): ${tarballUrl}`);
  }
  const tgzBuffer = await readResponseBufferWithLimit(tarResp, maxTarballBytes);
  const integrity = verObj?.dist?.integrity;
  const requireIntegrity = options.requireIntegrity === true;
  const warnings = [];
  let integrityVerified = false;
  if (integrity && typeof integrity === 'string' && integrity.startsWith('sha512-')) {
    const expectedB64 = integrity.slice('sha512-'.length);
    const actualB64 = crypto.createHash('sha512').update(tgzBuffer).digest('base64');
    if (actualB64 !== expectedB64) {
      throw new Error(`npm integrity mismatch for ${parsed.packageName}@${targetVer}`);
    }
    integrityVerified = true;
  } else {
    const reason = !integrity
      ? 'missing dist.integrity'
      : `unsupported integrity algorithm (expected sha512, got ${String(integrity).split('-')[0] || 'unknown'})`;
    const warningMsg = `npm tarball integrity not verified for ${parsed.packageName}@${targetVer}: ${reason}`;
    if (requireIntegrity) {
      const err = Object.assign(new Error(warningMsg), { code: 'NPM_INTEGRITY_REQUIRED' });
      throw err;
    }
    warnings.push(warningMsg);
    if (typeof options.onWarning === 'function') {
      options.onWarning(warningMsg);
    } else {
      console.warn(`[agy-daddy-host] ${warningMsg}`);
    }
  }
  extractTarGzToDir(tgzBuffer, stagingDir, {
    strip: 1,
    ...(Number.isInteger(options.maxUncompressedBytes) && options.maxUncompressedBytes > 0
      ? { maxOutputLength: options.maxUncompressedBytes }
      : {})
  });
  return { version: targetVer, integrity: integrity || null, integrityVerified, warnings };
}

function backupForRollback(targetDir, rollbackDir, prevRecord) {
  if (!fs.existsSync(targetDir)) {
    return prevRecord?.previousRecord || null;
  }
  fs.rmSync(rollbackDir, { recursive: true, force: true });
  const stat = fs.lstatSync(targetDir);
  if (stat.isSymbolicLink()) {
    const linkTarget = fs.readlinkSync(targetDir);
    fs.mkdirSync(rollbackDir, { recursive: true });
    safeWriteJsonSync(path.join(rollbackDir, '.symlink-backup.json'), { linkTarget, prevRecord });
  } else {
    copyDirSync(targetDir, rollbackDir);
  }
  return prevRecord || null;
}

async function installPlugin(spec, options = {}) {
  const pluginsDir = getPluginsDir(options);
  fs.mkdirSync(pluginsDir, { recursive: true });

  const parsed = parsePluginSource(spec, options);
  const stagingParent = path.join(pluginsDir, '.staging');
  fs.mkdirSync(stagingParent, { recursive: true });
  const stagingDir = path.join(stagingParent, `stage-${process.pid}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`);

  let commitSha = null;
  let npmMeta = null;
  let gitSourceDir = stagingDir;
  let manifest;
  const effectiveRef = parsed.ref || options.gitRef || null;
  const effectiveSubpath = parsed.subpath || options.subpath || null;
  const effectiveMirrorUrl = typeof options.gitMirrorUrl === 'string' ? options.gitMirrorUrl.trim().replace(/\/+$/, '') : '';

  try {
    if (parsed.kind === 'local') {
      if (!fs.existsSync(parsed.path)) {
        throw new Error(`Local plugin path does not exist: ${parsed.path}`);
      }
      manifest = readManifestFromDir(parsed.path);
    } else if (parsed.kind === 'git') {
      const gitRun = options.gitRunner || defaultGitRunner;
      let cloneUrl = parsed.url;
      let fallbackCloneUrl = null;
      if (effectiveMirrorUrl && /^https?:\/\/(?:www\.)?github\.com\//i.test(parsed.url)) {
        cloneUrl = `${effectiveMirrorUrl}/${parsed.url}`;
        try {
          if (new URL(effectiveMirrorUrl).pathname === '/') {
            const slug = parsed.url.replace(/^https?:\/\/(?:www\.)?github\.com\//i, '').replace(/\/+$/, '');
            fallbackCloneUrl = `${effectiveMirrorUrl}/${slug}`;
          }
        } catch {}
      }
      const isShaRef = isGitShaRef(effectiveRef);
      const doClone = (targetUrl) => {
        if (isShaRef) {
          commitSha = checkoutGitShaRef(gitRun, targetUrl, stagingDir, effectiveRef, options.gitEnv);
          return;
        }
        const cloneArgs = ['clone', '--depth', '1'];
        if (effectiveRef) cloneArgs.push('--branch', effectiveRef);
        cloneArgs.push(...NO_EOL_CONVERSION_CLONE_ARGS, '--', targetUrl, stagingDir);
        try {
          gitRun(cloneArgs, undefined, options.gitEnv);
        } catch (cloneErr) {
          if (effectiveRef && parsed.registryEntry) {
            try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch {}
            gitRun(['clone', '--depth', '1', ...NO_EOL_CONVERSION_CLONE_ARGS, '--', targetUrl, stagingDir], undefined, options.gitEnv);
          } else {
            throw cloneErr;
          }
        }
      };
      try {
        doClone(cloneUrl);
      } catch (err) {
        if (fallbackCloneUrl) {
          try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch {}
          doClone(fallbackCloneUrl);
        } else {
          throw err;
        }
      }
      if (!isShaRef) commitSha = gitRun(['rev-parse', 'HEAD'], stagingDir, options.gitEnv);
      if (effectiveSubpath) {
        const safeSubpath = assertSafeSubpath(effectiveSubpath);
        const resolvedSubdir = path.resolve(stagingDir, safeSubpath);
        const rel = path.relative(stagingDir, resolvedSubdir);
        if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
          throw new Error(`Invalid plugin subpath: ${effectiveSubpath}`);
        }
        if (!fs.existsSync(resolvedSubdir) || !fs.statSync(resolvedSubdir).isDirectory()) {
          throw new Error(`Plugin subpath does not exist in repository: ${safeSubpath}`);
        }
        const realStage = fs.realpathSync(stagingDir);
        const realSub = fs.realpathSync(resolvedSubdir);
        if (realSub !== realStage && !realSub.startsWith(realStage + path.sep)) {
          const escErr = Object.assign(new Error(`Unsafe symlink escape in subpath: ${effectiveSubpath}`), {
            code: 'SOURCE_UNSAFE_INPUT'
          });
          throw escErr;
        }
        gitSourceDir = resolvedSubdir;
      }
      manifest = readManifestFromDir(gitSourceDir);
    } else if (parsed.kind === 'npm') {
      npmMeta = await fetchNpmTarballToDir(parsed, stagingDir, options);
      manifest = readManifestFromDir(stagingDir);
    }

    const pluginId = assertSafePluginId(manifest.id);
    const isNonOfficialMarketplace = Boolean(options.marketplaceSourceId && options.marketplaceSourceId !== 'official');
    const isUntrustedRemote = parsed.kind !== 'local' && !parsed.registryEntry && parsed.trustLevel === 'T2';
    if (isNonOfficialMarketplace || isUntrustedRemote) {
      const reg = options.registry || loadRegistry(options);
      const t0Ids = new Set(
        (Array.isArray(reg?.plugins) ? reg.plugins : [])
          .filter((p) => p?.trustLevel === 'T0')
          .map((p) => p.id)
      );
      if (pluginId.startsWith('agy-daddy.') || t0Ids.has(pluginId)) {
        const err = Object.assign(new Error(`来源包含官方保留插件 ID（${pluginId}），已按安全策略拦截`), {
          code: 'SOURCE_RESERVED_ID_CONFLICT',
          pluginId
        });
        throw err;
      }
    }

    const index = readInstalledIndex(options);
    const prevRecord = index.plugins[pluginId] || null;
    const effectivePrevSourceId = prevRecord
      ? (prevRecord.marketplaceSourceId || (
          (String(prevRecord.sourceSpec || '').startsWith('registry:') ||
           String(prevRecord.sourceSpec || '').startsWith('bundled:') ||
           pluginId.startsWith('agy-daddy.'))
            ? 'official'
            : null
        ))
      : null;
    if (
      prevRecord &&
      options.marketplaceSourceId &&
      effectivePrevSourceId &&
      effectivePrevSourceId !== options.marketplaceSourceId &&
      options.confirmCrossSourceReplace !== true
    ) {
      const displayName = (typeof manifest.displayName === 'string'
        ? manifest.displayName
        : manifest.displayName?.['zh-CN'] || manifest.displayName?.en) || pluginId;
      const fromSourceName = options.fromSourceName || prevRecord.marketplaceSourceName || effectivePrevSourceId;
      const toSourceName = options.toSourceName || options.marketplaceSourceId;
      const err = Object.assign(new Error(
        `插件「${displayName} (${pluginId})」已从「${fromSourceName}」(v${prevRecord.version || '0.0.0'}) 安装，确认从「${toSourceName}」(v${manifest.version}) 覆盖安装并切换后续更新来源吗？`
      ), {
        code: 'CROSS_SOURCE_REPLACE_CONFIRM',
        conflict: {
          pluginId,
          displayName,
          fromSourceId: effectivePrevSourceId,
          fromSourceName,
          fromVersion: prevRecord.version || '0.0.0',
          toSourceId: options.marketplaceSourceId,
          toSourceName,
          toVersion: manifest.version,
          spec: redactUrl(parsed.spec) || parsed.spec
        }
      });
      throw err;
    }

    const effectiveTrustLevel = isNonOfficialMarketplace ? 'T2' : parsed.trustLevel;
    const trustPolicy = evaluateTrustPolicy(manifest, effectiveTrustLevel, options.grantedPermissions || []);
    if (!trustPolicy.allowed) {
      const err = Object.assign(new Error(
        `Trust policy blocked permissions for ${pluginId} (${trustPolicy.trustLevel}): ${trustPolicy.denied.join(', ')}`
      ), {
        code: 'PERMISSION_CONFIRMATION_REQUIRED',
        trustPolicy
      });
      throw err;
    }

    const targetDir = path.join(pluginsDir, pluginId);
    const rollbackRoot = path.join(pluginsDir, '.rollback');
    const rollbackDir = path.join(rollbackRoot, `${pluginId}.prev`);
    const backedUpPrev = backupForRollback(targetDir, rollbackDir, prevRecord);

    let targetLstatExists = false;
    try {
      fs.lstatSync(targetDir);
      targetLstatExists = true;
    } catch {}
    if (targetLstatExists) {
      fs.rmSync(targetDir, { recursive: true, force: true });
    }

    const symlinkType = process.platform === 'win32' ? 'junction' : 'dir';
    if (parsed.kind === 'local' && !options.copy) {
      fs.symlinkSync(parsed.path, targetDir, symlinkType);
    } else if (parsed.kind === 'local') {
      copyDirSync(parsed.path, targetDir);
    } else if (parsed.kind === 'git' && effectiveSubpath) {
      copyDirSync(gitSourceDir, targetDir);
    } else {
      moveDirSync(stagingDir, targetDir);
    }

    let initialNativeConfig = null;
    if (manifest?.contributes?.native && typeof manifest.contributes.native === 'object') {
      if (options.nativeConfig && typeof options.nativeConfig === 'object' && !Array.isArray(options.nativeConfig)) {
        initialNativeConfig = normalizeNativeConfig(manifest.contributes.native, options.nativeConfig, true);
      } else if (options.syncNative === false) {
        initialNativeConfig = normalizeNativeConfig(manifest.contributes.native, {}, false);
      } else if (prevRecord?.nativeConfig && typeof prevRecord.nativeConfig === 'object') {
        initialNativeConfig = normalizeNativeConfig(manifest.contributes.native, prevRecord.nativeConfig, true);
      } else {
        initialNativeConfig = normalizeNativeConfig(
          manifest.contributes.native,
          {},
          options.defaultNativeEnabled !== false
        );
      }
    }

    const safeSourceSpec = parsed.spec.startsWith('git:http')
      ? `git:${redactUrl(parsed.spec.slice(4))}`
      : (parsed.spec.startsWith('http://') || parsed.spec.startsWith('https://') ? redactUrl(parsed.spec) : parsed.spec);

    const record = {
      id: pluginId,
      version: manifest.version,
      trustLevel: trustPolicy.trustLevel,
      badge: trustPolicy.badge,
      world: trustPolicy.world,
      nodeIsolation: trustPolicy.nodeIsolation,
      autoUpdateAllowed: trustPolicy.autoUpdateAllowed,
      grantedPermissions: trustPolicy.granted,
      nativeConfig: initialNativeConfig,
      sourceKind: parsed.kind,
      sourceSpec: safeSourceSpec,
      subpath: effectiveSubpath || null,
      marketplaceSourceId: options.marketplaceSourceId || null,
      marketplaceSourceType: options.marketplaceSourceType || null,
      npmRegistryUrl: parsed.kind === 'npm' ? (options.npmRegistryUrl || null) : null,
      gitRef: parsed.kind === 'git' ? (effectiveRef || null) : null,
      gitMirrorUrl: parsed.kind === 'git' ? effectiveMirrorUrl : '',
      installPath: targetDir,
      commitSha: commitSha || null,
      npmIntegrity: npmMeta?.integrity || null,
      ...(parsed.kind === 'npm' ? { integrityVerified: Boolean(npmMeta?.integrityVerified) } : {}),
      pinned: options.pinned !== undefined ? Boolean(options.pinned) : Boolean(prevRecord?.pinned),
      installedChannel: options.channel || prevRecord?.installedChannel || null,
      enabled: options.enabled !== undefined
        ? Boolean(options.enabled)
        : (options.defaultEnabled === false
            ? (prevRecord ? prevRecord.enabled !== false : false)
            : true),
      previousRecord: backedUpPrev,
      installedAt: new Date().toISOString()
    };

    const nativeSync = options.syncNative === false
      ? { ok: true, synced: false, skipped: true }
      : syncPluginNativeArtifacts(targetDir, manifest, {
          ...options,
          grantedPermissions: trustPolicy.granted,
          nativeConfig: initialNativeConfig
        });

    index.plugins[pluginId] = record;
    writeInstalledIndex(index, options);
    return {
      ok: true,
      plugin: record,
      manifest,
      trustPolicy,
      nativeSync,
      isFirstInstall: !prevRecord,
      ...(parsed.kind === 'npm'
        ? {
            integrityVerified: Boolean(npmMeta?.integrityVerified),
            warnings: Array.isArray(npmMeta?.warnings) ? npmMeta.warnings : []
          }
        : {})
    };
  } finally {
    try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch {}
  }
}

async function linkPlugin(localPath, options = {}) {
  return installPlugin(`local:${path.resolve(localPath)}`, {
    ...options,
    trustLevel: options.trustLevel || 'T2'
  });
}

function setPluginEnabled(pluginId, enabled, options = {}) {
  const safeId = assertSafePluginId(pluginId);
  const index = readInstalledIndex(options);
  if (!index.plugins[safeId]) {
    throw new Error(`Plugin not installed: ${safeId}`);
  }
  index.plugins[safeId].enabled = Boolean(enabled);
  index.plugins[safeId].updatedAt = new Date().toISOString();
  writeInstalledIndex(index, options);
  return index.plugins[safeId];
}

function grantPluginPermissions(pluginId, permissions = [], options = {}) {
  const safeId = assertSafePluginId(pluginId);
  const index = readInstalledIndex(options);
  const record = index.plugins[safeId];
  if (!record) {
    throw new Error(`Plugin not installed: ${safeId}`);
  }
  if (!record.installPath || !fs.existsSync(record.installPath)) {
    throw new Error(`Plugin install path missing for ${safeId}`);
  }
  const manifest = readManifestFromDir(record.installPath);
  const trustLevel = record.trustLevel || 'T2';
  const existingGranted = Array.isArray(record.grantedPermissions) ? record.grantedPermissions : [];
  const currentPolicy = evaluateTrustPolicy(manifest, trustLevel, existingGranted);
  const requested = Array.isArray(permissions)
    ? Array.from(new Set(permissions.map((p) => String(p || '').trim()).filter(Boolean)))
    : [];

  const ungrantable = requested.filter(
    (perm) => !currentPolicy.needsConfirmation.includes(perm) && !currentPolicy.granted.includes(perm)
  );
  if (ungrantable.length > 0) {
    throw Object.assign(
      new Error(`Permission grant denied for ${safeId} (${trustLevel}): ${ungrantable.join(', ')}`),
      {
        code: 'PERMISSION_DENIED',
        trustPolicy: currentPolicy
      }
    );
  }

  const mergedGranted = Array.from(new Set([...existingGranted, ...requested]));
  const nextPolicy = evaluateTrustPolicy(manifest, trustLevel, mergedGranted);
  const hardDenied = nextPolicy.denied.filter((perm) => !nextPolicy.needsConfirmation.includes(perm));
  if (hardDenied.length > 0) {
    throw Object.assign(
      new Error(`Trust policy blocked permissions for ${safeId} (${nextPolicy.trustLevel}): ${hardDenied.join(', ')}`),
      {
        code: 'PERMISSION_DENIED',
        trustPolicy: nextPolicy
      }
    );
  }

  const updated = {
    ...record,
    trustLevel: nextPolicy.trustLevel,
    badge: nextPolicy.badge,
    world: nextPolicy.world,
    nodeIsolation: nextPolicy.nodeIsolation,
    autoUpdateAllowed: nextPolicy.autoUpdateAllowed,
    grantedPermissions: nextPolicy.granted,
    updatedAt: new Date().toISOString()
  };
  index.plugins[safeId] = updated;
  writeInstalledIndex(index, options);
  return {
    ok: true,
    plugin: updated,
    manifest,
    trustPolicy: nextPolicy
  };
}

function rollbackPlugin(pluginId, options = {}) {
  const safeId = assertSafePluginId(pluginId);
  const pluginsDir = getPluginsDir(options);
  const targetDir = path.join(pluginsDir, safeId);
  const rollbackDir = path.join(pluginsDir, '.rollback', `${safeId}.prev`);
  const index = readInstalledIndex(options);
  const current = index.plugins[safeId];
  if (!current || !fs.existsSync(rollbackDir)) {
    throw new Error(`No rollback snapshot available for ${safeId}`);
  }

  fs.rmSync(targetDir, { recursive: true, force: true });
  const symlinkBakPath = path.join(rollbackDir, '.symlink-backup.json');
  let restoredRecord = current.previousRecord || null;
  const symlinkType = process.platform === 'win32' ? 'junction' : 'dir';
  if (fs.existsSync(symlinkBakPath)) {
    const bak = JSON.parse(fs.readFileSync(symlinkBakPath, 'utf8'));
    fs.symlinkSync(bak.linkTarget, targetDir, symlinkType);
    if (bak.prevRecord) restoredRecord = bak.prevRecord;
    fs.rmSync(rollbackDir, { recursive: true, force: true });
  } else {
    moveDirSync(rollbackDir, targetDir);
  }

  if (restoredRecord) {
    index.plugins[safeId] = {
      ...restoredRecord,
      rolledBackAt: new Date().toISOString()
    };
  } else {
    const manifest = readManifestFromDir(targetDir);
    index.plugins[safeId] = {
      ...current,
      version: manifest.version,
      previousRecord: null,
      rolledBackAt: new Date().toISOString()
    };
  }
  writeInstalledIndex(index, options);
  /** @type {Record<string, any>} */
  let nativeSync = { ok: true, synced: false, skipped: true };
  if (options.syncNative !== false) {
    let manifest = null;
    try { manifest = readManifestFromDir(targetDir); } catch {}
    if (manifest?.contributes?.native && typeof manifest.contributes.native === 'object') {
      nativeSync = syncPluginNativeArtifacts(targetDir, manifest, {
        ...options,
        grantedPermissions: Array.isArray(index.plugins[safeId].grantedPermissions)
          ? index.plugins[safeId].grantedPermissions
          : [],
        nativeConfig: index.plugins[safeId].nativeConfig
      });
    } else {
      nativeSync = removePluginNativeArtifacts(safeId, options);
    }
  }
  return { ok: true, plugin: index.plugins[safeId], nativeSync };
}

function updatePluginNativeConfig(pluginId, configPatch = {}, options = {}) {
  const safeId = assertSafePluginId(pluginId);
  const index = readInstalledIndex(options);
  const record = index.plugins[safeId];
  if (!record) {
    return { ok: false, error: `Plugin not installed: ${safeId}` };
  }
  if (!record.installPath || !fs.existsSync(record.installPath)) {
    return { ok: false, error: `Plugin install path missing for ${safeId}` };
  }
  const manifest = readManifestFromDir(record.installPath);
  if (!manifest?.contributes?.native || typeof manifest.contributes.native !== 'object') {
    return { ok: false, error: `Plugin does not declare native extensions: ${safeId}` };
  }

  const nextConfig = normalizeNativeConfig(
    manifest.contributes.native,
    { ...(record.nativeConfig || {}), ...(configPatch && typeof configPatch === 'object' ? configPatch : {}) },
    true
  );
  const existingGranted = Array.isArray(record.grantedPermissions) ? record.grantedPermissions : [];
  const trustPolicy = evaluateTrustPolicy(manifest, record.trustLevel || 'T2', existingGranted);
  const effectiveGranted = Array.isArray(trustPolicy?.granted) ? trustPolicy.granted : existingGranted;
  const nativeSync = syncPluginNativeArtifacts(record.installPath, manifest, {
    ...options,
    grantedPermissions: effectiveGranted,
    nativeConfig: nextConfig
  });
  if (!nativeSync.ok) {
    return { ok: false, error: nativeSync.reason || 'Native sync failed', nativeSync };
  }

  record.grantedPermissions = effectiveGranted;
  record.nativeConfig = nextConfig;
  record.updatedAt = new Date().toISOString();
  index.plugins[safeId] = record;
  writeInstalledIndex(index, options);

  return {
    ok: true,
    id: safeId,
    nativeConfig: nextConfig,
    nativeSync,
    nativeStatus: inspectPluginNativeStatus(safeId, manifest, {
      ...options,
      pluginDir: record.installPath,
      nativeConfig: nextConfig
    })
  };
}

function rollbackPluginNativeRules(pluginId, options = {}) {
  const safeId = assertSafePluginId(pluginId);
  const index = readInstalledIndex(options);
  const record = index.plugins[safeId];
  if (!record) {
    return { ok: false, rolledBack: false, error: `Plugin not installed: ${safeId}` };
  }

  let manifest = null;
  if (record.installPath && fs.existsSync(record.installPath)) {
    try { manifest = readManifestFromDir(record.installPath); } catch {}
  }

  const res = rollbackPluginRules(safeId, options);
  if (!res.ok) {
    return {
      ...res,
      nativeConfig: record.nativeConfig || null,
      nativeStatus: inspectPluginNativeStatus(safeId, manifest, {
        ...options,
        pluginDir: record.installPath,
        nativeConfig: record.nativeConfig
      })
    };
  }

  const nextConfig = manifest?.contributes?.native
    ? normalizeNativeConfig(
        manifest.contributes.native,
        { ...(record.nativeConfig || {}), rules: Boolean(res.rulesEnabledAfterRollback) },
        true
      )
    : { ...(record.nativeConfig || {}), rules: Boolean(res.rulesEnabledAfterRollback) };

  record.nativeConfig = nextConfig;
  record.updatedAt = new Date().toISOString();
  index.plugins[safeId] = record;
  writeInstalledIndex(index, options);

  return {
    ...res,
    nativeConfig: nextConfig,
    nativeStatus: inspectPluginNativeStatus(safeId, manifest, {
      ...options,
      pluginDir: record.installPath,
      nativeConfig: nextConfig
    })
  };
}

function uninstallPlugin(pluginId, options = {}) {
  const safeId = assertSafePluginId(pluginId);
  const pluginsDir = getPluginsDir(options);
  const index = readInstalledIndex(options);
  const record = index.plugins[safeId];
  if (!record) {
    return { ok: false, error: `Plugin not installed: ${safeId}` };
  }

  let manifest = null;
  if (record.installPath && fs.existsSync(record.installPath)) {
    try { manifest = readManifestFromDir(record.installPath); } catch {}
  }
  const nativeStatus = inspectPluginNativeStatus(safeId, manifest, {
    ...options,
    pluginDir: record.installPath,
    nativeConfig: record.nativeConfig
  });
  const hasNative = Boolean(nativeStatus.hasNative || nativeStatus.synced);

  if (options.requireNativeConfirm === true && !options.confirmNativeDelete && hasNative) {
    return {
      ok: false,
      needsNativeUninstallConfirm: true,
      id: safeId,
      nativeInfo: nativeStatus,
      error: '该插件包含原生扩展，请确认提示后再执行卸载删除'
    };
  }

  const targetDir = path.join(pluginsDir, safeId);
  const rollbackDir = path.join(pluginsDir, '.rollback', `${safeId}.prev`);
  try { fs.rmSync(targetDir, { recursive: true, force: true }); } catch {}
  try { fs.rmSync(rollbackDir, { recursive: true, force: true }); } catch {}
  const nativeCleanup = removePluginNativeArtifacts(safeId, options);
  delete index.plugins[safeId];
  writeInstalledIndex(index, options);
  return { ok: true, id: safeId, nativeCleanup, hadNative: hasNative };
}

function listInstalledPlugins(options = {}) {
  const index = readInstalledIndex(options);
  return Object.values(index.plugins || {});
}

function inspectPluginInstallHealth(record, options = {}) {
  if (!record || !record.id) {
    return { status: 'missing_dir', exists: false, isSymlink: false, symlinkTarget: null, repairCandidates: [] };
  }
  const safeId = assertSafePluginId(record.id);
  const installPath = record.installPath || '';
  let lstat = null;
  if (installPath) {
    try {
      lstat = fs.lstatSync(installPath);
    } catch {}
  }
  const isSymlink = Boolean(lstat && lstat.isSymbolicLink());
  let symlinkTarget = null;
  if (isSymlink) {
    try {
      const rawTarget = fs.readlinkSync(installPath);
      symlinkTarget = path.isAbsolute(rawTarget) ? rawTarget : path.resolve(path.dirname(installPath), rawTarget);
    } catch {}
  }
  const exists = Boolean(installPath && fs.existsSync(installPath));
  if (exists) {
    return {
      status: 'ok',
      exists: true,
      isSymlink,
      symlinkTarget,
      repairCandidates: []
    };
  }

  const status = isSymlink ? 'broken_symlink' : 'missing_dir';
  const repairCandidates = [];
  const seenTargets = new Set();

  const addCandidate = (candidate) => {
    if (!candidate || !candidate.spec) return;
    const dedupKey = `${candidate.kind === 'registry' ? 'reg' : 'fs'}:${candidate.target || candidate.spec}`;
    if (seenTargets.has(dedupKey)) return;
    seenTargets.add(dedupKey);
    repairCandidates.push(candidate);
  };

  const pluginsDir = getPluginsDir(options);
  const rollbackDir = path.join(pluginsDir, '.rollback', `${safeId}.prev`);
  if (fs.existsSync(rollbackDir)) {
    const symlinkBakPath = path.join(rollbackDir, '.symlink-backup.json');
    if (fs.existsSync(symlinkBakPath)) {
      try {
        const bak = JSON.parse(fs.readFileSync(symlinkBakPath, 'utf8'));
        const bakTarget = bak?.linkTarget ? path.resolve(bak.linkTarget) : '';
        if (bakTarget && fs.existsSync(bakTarget)) {
          const man = readManifestFromDir(bakTarget);
          if (man.id === safeId) {
            addCandidate({
              kind: 'rollback',
              label: '恢复上次路径',
              target: bakTarget,
              spec: 'rollback'
            });
          }
        }
      } catch {}
    } else {
      try {
        const man = readManifestFromDir(rollbackDir);
        if (man.id === safeId) {
          addCandidate({
            kind: 'rollback',
            label: '回滚到上一版本',
            target: rollbackDir,
            spec: 'rollback'
          });
        }
      } catch {}
    }
  }

  const prevSpec = String(record.previousRecord?.sourceSpec || '').trim();
  if (prevSpec.startsWith('local:')) {
    const prevPath = path.resolve(prevSpec.slice('local:'.length).trim());
    if (prevPath && fs.existsSync(prevPath)) {
      try {
        const man = readManifestFromDir(prevPath);
        if (man.id === safeId) {
          addCandidate({
            kind: 'local',
            label: '切回历史本地目录',
            target: prevPath,
            spec: `local:${prevPath}`
          });
        }
      } catch {}
    }
  }

  const workspaceRoot = options.workspaceRoot
    ? path.resolve(options.workspaceRoot)
    : path.resolve(HOST_ROOT_DIR, '..');
  if (fs.existsSync(workspaceRoot)) {
    try {
      const dirs = fs.readdirSync(workspaceRoot, { withFileTypes: true })
        .filter((d) => d.isDirectory() && d.name.startsWith('agy-daddy-plugin-') && d.name !== 'agy-daddy-plugin-template');
      for (const d of dirs) {
        const candDir = path.join(workspaceRoot, d.name);
        try {
          const man = readManifestFromDir(candDir);
          if (man.id === safeId) {
            addCandidate({
              kind: 'workspace',
              label: '指向当前工作区目录',
              target: candDir,
              spec: `local:${candDir}`
            });
          }
        } catch {}
      }
    } catch {}
  }

  try {
    const reg = loadRegistry(options);
    const regEntry = (Array.isArray(reg?.plugins) ? reg.plugins : []).find((p) => p && p.id === safeId);
    if (regEntry) {
      const regSpec = regEntry.shortName || regEntry.repo || regEntry.npmPackage || regEntry.id;
      if (regSpec) {
        addCandidate({
          kind: 'registry',
          label: '从官方/市场源重装',
          target: regEntry.repo || regEntry.npmPackage || regSpec,
          spec: regSpec
        });
      }
    }
  } catch {}

  return {
    status,
    exists: false,
    isSymlink,
    symlinkTarget,
    repairCandidates
  };
}

async function repairPluginInstall(pluginId, repairOpts = {}, options = {}) {
  const safeId = assertSafePluginId(pluginId);
  const index = readInstalledIndex(options);
  const record = index.plugins[safeId];
  if (!record) {
    throw new Error(`Plugin not installed: ${safeId}`);
  }

  const mode = repairOpts.mode ? String(repairOpts.mode) : 'auto';
  const rawInput = repairOpts.localPath !== undefined
    ? String(repairOpts.localPath || '').trim()
    : (repairOpts.spec !== undefined ? String(repairOpts.spec || '').trim() : '');

  if (mode === 'rollback' || rawInput === 'rollback') {
    const rb = rollbackPlugin(safeId, options);
    return { ok: true, mode: 'rollback', spec: 'rollback', plugin: rb.plugin };
  }

  let resolvedSpec = '';
  if (rawInput) {
    if (
      rawInput.startsWith('local:') ||
      rawInput.startsWith('git:') ||
      rawInput.startsWith('github:') ||
      rawInput.startsWith('npm:') ||
      rawInput.startsWith('https://') ||
      rawInput.startsWith('http://') ||
      rawInput.startsWith('git+')
    ) {
      resolvedSpec = rawInput;
    } else if (rawInput.startsWith('/') || rawInput.startsWith('./') || rawInput.startsWith('../') || /^[a-zA-Z]:[\\/]/.test(rawInput)) {
      resolvedSpec = `local:${path.resolve(rawInput)}`;
    } else {
      resolvedSpec = rawInput;
    }
  } else {
    const health = inspectPluginInstallHealth(record, options);
    const best = Array.isArray(health.repairCandidates) ? health.repairCandidates[0] : null;
    if (!best) {
      return {
        ok: false,
        error: 'NO_REPAIR_CANDIDATE: 未自动找到可用恢复目录，请手动指定本地目录或移除失效记录'
      };
    }
    if (best.kind === 'rollback') {
      const rb = rollbackPlugin(safeId, options);
      return { ok: true, mode: 'rollback', spec: 'rollback', target: best.target, plugin: rb.plugin };
    }
    resolvedSpec = best.spec;
  }

  const inst = await installPlugin(resolvedSpec, {
    ...options,
    copy: Boolean(repairOpts.copy),
    trustLevel: record.trustLevel,
    grantedPermissions: Array.from(new Set([
      ...(Array.isArray(record.grantedPermissions) ? record.grantedPermissions : []),
      ...(Array.isArray(repairOpts.grantedPermissions) ? repairOpts.grantedPermissions : [])
    ])),
    enabled: record.enabled !== false
  });
  return {
    ok: true,
    mode: mode === 'auto' ? 'relink' : mode,
    spec: resolvedSpec,
    plugin: inst.plugin
  };
}

function sortPluginsByDependency(entries) {
  const byId = new Map();
  const providers = new Map();
  for (const item of entries) {
    byId.set(item.manifest.id, item);
    for (const svc of Object.keys(item.manifest.provides?.services || {})) {
      providers.set(svc, item.manifest.id);
    }
  }
  const visited = new Set();
  const visiting = new Set();
  const ordered = [];

  function visit(id) {
    if (visited.has(id)) return;
    if (visiting.has(id)) return; // 避免静态环导致无限递归
    visiting.add(id);
    const item = byId.get(id);
    if (item) {
      for (const depSvc of Object.keys(item.manifest.consumes || {})) {
        const providerId = providers.get(depSvc);
        if (providerId && providerId !== id) {
          visit(providerId);
        }
      }
      visiting.delete(id);
      visited.add(id);
      ordered.push(item);
    }
  }

  for (const item of entries) visit(item.manifest.id);
  return ordered;
}

const CORE_OFFICIAL_PLUGIN_IDS = Object.freeze([
  'agy-daddy.zh-cn',
  'agy-daddy.quota',
  'agy-daddy.context',
  'agy-daddy.remote'
]);
const CORE_OFFICIAL_PLUGIN_ID_SET = new Set(CORE_OFFICIAL_PLUGIN_IDS);

async function installOfficialPlugins(options = {}) {
  const registry = options.registry || loadRegistry(options);
  const rawList = Array.isArray(registry.plugins)
    ? registry.plugins
    : Object.values(registry.plugins || {});
  const allOfficial = rawList.filter(
    (entry) => entry && entry.id && (entry.trustLevel || 'T0') === 'T0' && entry.npmPackage
  );
  const installAll = Boolean(options.all);
  const useCoreAllowlist = !options.registry || allOfficial.some((entry) => CORE_OFFICIAL_PLUGIN_ID_SET.has(entry.id));
  const official = installAll
    ? allOfficial
    : (useCoreAllowlist
        ? allOfficial.filter((entry) => CORE_OFFICIAL_PLUGIN_ID_SET.has(entry.id) && entry.defaultEnabled !== false)
        : allOfficial.filter((entry) => entry.defaultEnabled !== false));
  const tag = String(options.tag || 'latest').trim() || 'latest';
  const sourceMode = options.source === 'registry' ? 'registry' : 'npm';
  const installed = [];
  const failed = [];

  for (const entry of official) {
    const spec = sourceMode === 'registry'
      ? entry.id
      : `npm:${entry.npmPackage}@${tag}`;
    try {
      const res = await installPlugin(spec, {
        ...options,
        trustLevel: entry.trustLevel || 'T0',
        ...(options.defaultEnabled === undefined && entry.defaultEnabled !== undefined
          ? { defaultEnabled: entry.defaultEnabled }
          : {})
      });
      installed.push({
        id: res.plugin?.id || entry.id,
        version: res.plugin?.version || null,
        npmPackage: entry.npmPackage,
        spec
      });
    } catch (err) {
      failed.push({
        id: entry.id,
        npmPackage: entry.npmPackage,
        spec,
        error: err?.message || String(err)
      });
    }
  }

  const skippedCount = Math.max(0, allOfficial.length - official.length);
  const hint = !installAll && skippedCount > 0
    ? `其余 ${skippedCount} 个官方插件可在 Antigravity 设置 → Discover 按需安装，或执行 agy-daddy plugin install --official --all 一键安装全部官方 T0 插件。`
    : undefined;

  return {
    ok: failed.length === 0,
    tag,
    all: installAll,
    coreOnly: !installAll,
    total: official.length,
    availableOfficialCount: allOfficial.length,
    installedCount: installed.length,
    failedCount: failed.length,
    installed,
    failed,
    ...(hint ? { hint } : {})
  };
}

module.exports = {
  DEFAULT_REGISTRY_PATH,
  DEFAULT_MAX_TARBALL_BYTES,
  loadBundledRegistry,
  mergeOfficialRegistry,
  loadRegistry,
  getInstalledIndexPath,
  readInstalledIndex,
  writeInstalledIndex,
  encodeNpmPackagePath,
  parseNpmSpec,
  assertSafeSubpath,
  parseGitRefAndSubpath,
  parsePluginSource,
  readManifestFromDir,
  copyDirSync,
  moveDirSync,
  defaultGitRunner,
  isGitShaRef,
  checkoutGitShaRef,
  fetchNpmTarballToDir,
  backupForRollback,
  installPlugin,
  CORE_OFFICIAL_PLUGIN_IDS,
  installOfficialPlugins,
  linkPlugin,
  enablePlugin: (id, opts) => setPluginEnabled(id, true, opts),
  disablePlugin: (id, opts) => setPluginEnabled(id, false, opts),
  grantPluginPermissions,
  rollbackPlugin,
  inspectPluginInstallHealth,
  repairPluginInstall,
  updatePluginNativeConfig,
  rollbackPluginNativeRules,
  inspectPluginNativeStatus,
  uninstallPlugin,
  listInstalledPlugins,
  sortPluginsByDependency
};
