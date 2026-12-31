// @ts-check
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const CUSTOMIZATION_TYPES = Object.freeze(['plugin', 'skill', 'rule', 'hook', 'mcp', 'agent']);
const CUSTOMIZATION_SCOPES = Object.freeze(['global', 'workspace']);
const DEFAULT_TOKEN_BUDGET = 20000;
const DEFAULT_WARN_RATIO = 0.8;
const MAX_MCP_BACKUPS = 10;
const MAX_CONTENT_READ_BYTES = 512 * 1024;

const KNOWN_MCP_PLUGIN_TOOLS = Object.freeze({
  'agy-fast': Object.freeze({
    fast: Object.freeze(['batch_search', 'apply_edits', 'read_slices', 'quick_outline', 'run_checks'])
  })
});

function isPlainObj(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function createCodedError(code, message, statusCode = 400) {
  /** @type {Error & { code?: string; statusCode?: number }} */
  const err = new Error(message);
  err.code = code;
  err.statusCode = statusCode;
  return err;
}

function isTestMode() {
  return process.env.AGY_DADDY_TEST_MODE === '1' || process.env.NODE_ENV === 'test';
}

function resolveStateDir(options = {}) {
  if (options.stateDir) return path.resolve(options.stateDir);
  if (process.env.AGY_DADDY_STATE_DIR) return path.resolve(process.env.AGY_DADDY_STATE_DIR);
  if (isTestMode()) {
    return path.join(os.tmpdir(), 'agy-daddy-customizations-test-state');
  }
  return path.join(os.homedir(), '.agy-daddy');
}

function safeReadJsonSync(filePath, fallback = null) {
  if (!filePath) return { ok: true, exists: false, data: fallback };
  if (!fs.existsSync(filePath)) return { ok: true, exists: false, data: fallback };
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) return { ok: true, exists: true, data: fallback };
    return { ok: true, exists: true, data: JSON.parse(raw) };
  } catch (err) {
    return { ok: false, exists: true, corrupted: true, data: fallback, error: err?.message || String(err) };
  }
}

function safeWriteJsonSync(filePath, data) {
  const dir = path.dirname(filePath);
  const tmpFile = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2) + '\n', 'utf8');
    fs.renameSync(tmpFile, filePath);
    return { ok: true, filePath };
  } catch (err) {
    try { if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile); } catch {}
    return { ok: false, error: err?.message || String(err) };
  }
}

function withFileLockSync(targetPath, fn, opts = {}) {
  const lockPath = `${targetPath}.lock`;
  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 3000;
  const staleMs = Number(opts.staleMs) > 0 ? Number(opts.staleMs) : 15000;
  const dir = path.dirname(lockPath);
  fs.mkdirSync(dir, { recursive: true });

  const deadline = Date.now() + timeoutMs;
  let fd = null;
  while (fd === null) {
    try {
      fd = fs.openSync(lockPath, 'wx');
      fs.writeFileSync(fd, `${process.pid}:${Date.now()}`, 'utf8');
      break;
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
      try {
        const st = fs.statSync(lockPath);
        if (Date.now() - st.mtimeMs > staleMs) {
          fs.unlinkSync(lockPath);
          continue;
        }
      } catch {}
      if (Date.now() >= deadline) {
        throw createCodedError('LOCK_TIMEOUT', `Timed out waiting for lock: ${lockPath}`, 409);
      }
      const waitBuf = new Int32Array(new SharedArrayBuffer(4));
      Atomics.wait(waitBuf, 0, 0, 15);
    }
  }

  try {
    return fn();
  } finally {
    try { if (fd !== null) fs.closeSync(fd); } catch {}
    try { fs.unlinkSync(lockPath); } catch {}
  }
}

function assertSafeItemName(name, label = 'name') {
  const clean = String(name || '').trim();
  if (
    !clean
    || clean === '.'
    || clean === '..'
    || clean.includes('..')
    || clean.includes('/')
    || clean.includes('\\')
    || clean.includes('\0')
  ) {
    throw createCodedError('INVALID_NAME', `Invalid ${label}: ${String(name)}`);
  }
  return clean;
}

function assertInsideRoot(rootDir, targetPath) {
  const rootAbs = path.resolve(rootDir);
  const abs = path.resolve(rootDir, targetPath);
  const prefix = rootAbs.endsWith(path.sep) ? rootAbs : `${rootAbs}${path.sep}`;
  if (abs !== rootAbs && !abs.startsWith(prefix)) {
    throw createCodedError('UNSAFE_PATH', `Path escapes root directory: ${targetPath}`);
  }
  return abs;
}

function resolveGeminiConfigDir(options = {}) {
  if (options.geminiConfigDir) return path.resolve(options.geminiConfigDir);
  if (process.env.AGY_DADDY_GEMINI_CONFIG_DIR) {
    return path.resolve(process.env.AGY_DADDY_GEMINI_CONFIG_DIR);
  }
  if (options.homeDir) {
    return path.join(path.resolve(options.homeDir), '.gemini', 'config');
  }
  if (options.nativePluginsDir) {
    return path.dirname(path.resolve(options.nativePluginsDir));
  }
  if (isTestMode()) {
    return path.join(resolveStateDir(options), 'gemini-config');
  }
  return path.join(os.homedir(), '.gemini', 'config');
}

function fileUriToPath(rawUri, platform = process.platform) {
  const raw = String(rawUri || '').trim();
  if (!raw) return null;
  if (!raw.startsWith('file://')) {
    return path.resolve(raw);
  }
  try {
    const parsed = new URL(raw);
    let p = decodeURIComponent(parsed.pathname || '');
    if (platform === 'win32' && /^\/[A-Za-z]:/.test(p)) {
      p = p.slice(1);
    }
    return p ? path.resolve(p) : null;
  } catch {
    return null;
  }
}

function extractTrajectoryWorkspacePaths(entry, platform = process.platform) {
  if (!isPlainObj(entry)) return [];
  const rawList = [];
  const collect = (arr) => {
    if (!Array.isArray(arr)) return;
    for (const item of arr) {
      if (!isPlainObj(item)) continue;
      if (item.workspaceFolderAbsoluteUri) rawList.push(item.workspaceFolderAbsoluteUri);
      if (item.gitRootAbsoluteUri) rawList.push(item.gitRootAbsoluteUri);
      if (item.workspacePath) rawList.push(item.workspacePath);
      if (item.workspaceUri) rawList.push(item.workspaceUri);
    }
  };
  collect(entry.workspaces);
  collect(entry.trajectoryMetadata?.workspaces);
  if (Array.isArray(entry.trajectoryMetadata?.workspaceUris)) {
    rawList.push(...entry.trajectoryMetadata.workspaceUris);
  }
  collect(entry.trajectory?.metadata?.workspaces);
  if (Array.isArray(entry.trajectory?.metadata?.workspaceUris)) {
    rawList.push(...entry.trajectory.metadata.workspaceUris);
  }
  for (const key of ['workspacePath', 'workspaceUri', 'cwd', 'rootPath']) {
    if (entry[key]) rawList.push(entry[key]);
  }
  const out = [];
  const seen = new Set();
  for (const raw of rawList) {
    const converted = fileUriToPath(raw, platform);
    if (converted && !seen.has(converted)) {
      seen.add(converted);
      out.push(converted);
    }
  }
  return out;
}

async function detectActiveWorkspaceRoot(options = {}) {
  const explicit = options.workspaceRoot || options.workspacePath;
  if (typeof explicit === 'string' && explicit.trim()) {
    return { root: path.resolve(explicit.trim()), source: 'explicit' };
  }

  const rpcCaller = options.rpcTransport && typeof options.rpcTransport.call === 'function'
    ? options.rpcTransport
    : (options.rpc && typeof options.rpc.call === 'function' ? options.rpc : null);

  if (rpcCaller && options.skipRpc !== true) {
    try {
      const resp = await rpcCaller.call(
        'GetAllCascadeTrajectories',
        { metadata: { ideName: 'antigravity', extensionName: 'antigravity' } },
        {
          timeoutMs: Number(options.rpcTimeoutMs) > 0 ? Number(options.rpcTimeoutMs) : 6000,
          retryOnTimeout: options.retryOnTimeout !== undefined ? Boolean(options.retryOnTimeout) : true
        }
      );
      const rawSummaries = resp?.trajectorySummaries || resp?.trajectories || {};
      let entries = Array.isArray(rawSummaries)
        ? rawSummaries
        : (isPlainObj(rawSummaries) ? Object.values(rawSummaries) : []);
      if (entries.length === 0) {
        try {
          const listResp = await rpcCaller.call(
            'product.v1.ConversationService/ListConversations',
            { pageSize: 100, includeArchived: false },
            { timeoutMs: Number(options.rpcTimeoutMs) > 0 ? Number(options.rpcTimeoutMs) : 6000 }
          );
          if (Array.isArray(listResp?.conversations) && listResp.conversations.length > 0) {
            entries = listResp.conversations;
          }
        } catch {}
      }

      entries.sort((a, b) => {
        const runningA = String(a?.status || '').includes('RUNNING') ? 1 : 0;
        const runningB = String(b?.status || '').includes('RUNNING') ? 1 : 0;
        if (runningB !== runningA) return runningB - runningA;
        const tA = Date.parse(a?.lastModifiedTime || '') || 0;
        const tB = Date.parse(b?.lastModifiedTime || '') || 0;
        return tB - tA;
      });

      const fsImpl = options.fs || fs;
      for (const entry of entries) {
        const candidates = extractTrajectoryWorkspacePaths(entry, options.platform);
        for (const cand of candidates) {
          try {
            if (fsImpl.existsSync(cand) && fsImpl.statSync(cand).isDirectory()) {
              return { root: cand, source: 'rpc-trajectory' };
            }
          } catch {}
        }
      }
    } catch {}
  }

  if (typeof options.fallbackWorkspaceRoot === 'string' && options.fallbackWorkspaceRoot.trim()) {
    return { root: path.resolve(options.fallbackWorkspaceRoot.trim()), source: 'fallback' };
  }

  return { root: null, source: 'none' };
}

function resolveScopePaths(scope, options = {}) {
  if (scope === 'global') {
    const rootDir = resolveGeminiConfigDir(options);
    const pluginsDir = options.nativePluginsDir
      ? path.resolve(options.nativePluginsDir)
      : path.join(rootDir, 'plugins');
    return {
      scope: 'global',
      rootDir,
      baseDir: rootDir,
      pluginsDir,
      skillsDir: path.join(rootDir, 'skills'),
      rulesDir: path.join(rootDir, 'rules'),
      agentsDir: path.join(rootDir, 'agents'),
      hooksDir: path.join(rootDir, 'hooks'),
      hooksFile: path.join(rootDir, 'hooks.json'),
      mcpConfigPath: path.join(rootDir, 'mcp_config.json'),
      configJsonPath: path.join(rootDir, 'config.json'),
      skillsJsonPath: path.join(rootDir, 'skills.json'),
      pluginsJsonPath: path.join(rootDir, 'plugins.json'),
      rulesJsonPath: path.join(rootDir, 'rules.json')
    };
  }
  if (scope === 'workspace') {
    const rawRoot = options.workspaceRoot || options.workspacePath || options.fallbackWorkspaceRoot;
    const workspaceRoot = rawRoot ? path.resolve(String(rawRoot)) : null;
    const agentsDir = workspaceRoot ? path.join(workspaceRoot, '.agents') : null;
    return {
      scope: 'workspace',
      workspaceRoot,
      rootDir: agentsDir,
      baseDir: agentsDir,
      pluginsDir: agentsDir ? path.join(agentsDir, 'plugins') : null,
      skillsDir: agentsDir ? path.join(agentsDir, 'skills') : null,
      rulesDir: agentsDir ? path.join(agentsDir, 'rules') : null,
      agentsDir: agentsDir ? path.join(agentsDir, 'agents') : null,
      hooksDir: agentsDir ? path.join(agentsDir, 'hooks') : null,
      hooksFile: agentsDir ? path.join(agentsDir, 'hooks.json') : null,
      mcpConfigPath: agentsDir ? path.join(agentsDir, 'mcp_config.json') : null,
      configJsonPath: agentsDir ? path.join(agentsDir, 'config.json') : null,
      skillsJsonPath: agentsDir ? path.join(agentsDir, 'skills.json') : null,
      pluginsJsonPath: agentsDir ? path.join(agentsDir, 'plugins.json') : null,
      rulesJsonPath: agentsDir ? path.join(agentsDir, 'rules.json') : null
    };
  }
  throw createCodedError('INVALID_SCOPE', `Unsupported customization scope: ${String(scope)}`);
}

function estimateTokens(value) {
  const str = typeof value === 'string' ? value : JSON.stringify(value || '');
  return Math.ceil(Buffer.byteLength(str, 'utf8') / 4);
}

function unquoteYamlScalar(raw) {
  const s = String(raw || '').trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (/^-?\d+(?:\.\d+)?$/.test(s)) return Number(s);
  if (s.startsWith('[') && s.endsWith(']')) {
    return s
      .slice(1, -1)
      .split(',')
      .map((item) => unquoteYamlScalar(item))
      .filter((v) => v !== '');
  }
  return s;
}

function parseFrontmatter(markdownText) {
  const text = String(markdownText || '');
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) return { data: {}, body: text };

  const rawYaml = match[1];
  const body = text.slice(match[0].length);
  const lines = rawYaml.split(/\r?\n/);
  const data = {};

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const kv = line.match(/^([A-Za-z0-9_.-]+):\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1];
    const rest = kv[2].trim();
    if (rest === '>-' || rest === '>' || rest === '|' || rest === '|-') {
      const collected = [];
      let j = i + 1;
      while (j < lines.length) {
        const nextLine = lines[j];
        if (!nextLine.trim()) {
          collected.push('');
          j += 1;
          continue;
        }
        if (/^\s+/.test(nextLine)) {
          collected.push(nextLine.trim());
          j += 1;
          continue;
        }
        break;
      }
      i = j - 1;
      data[key] = rest.startsWith('|')
        ? collected.join('\n').trim()
        : collected.filter(Boolean).join(' ').trim();
    } else if (rest === '') {
      const arr = [];
      let j = i + 1;
      while (j < lines.length && /^\s*-\s+(.+)$/.test(lines[j])) {
        arr.push(unquoteYamlScalar(lines[j].replace(/^\s*-\s+/, '')));
        j += 1;
      }
      if (arr.length > 0) {
        i = j - 1;
        data[key] = arr;
      } else {
        data[key] = '';
      }
    } else {
      data[key] = unquoteYamlScalar(rest);
    }
  }

  return { data, body };
}

function matchesPatternList(name, patterns = []) {
  if (!Array.isArray(patterns) || patterns.length === 0) return false;
  for (const raw of patterns) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const pat = raw.trim();
    if (pat === name) return true;
    try {
      const re = new RegExp(`^(?:${pat})$`);
      if (re.test(name)) return true;
    } catch {}
  }
  return false;
}

function readJsonQuiet(filePath, fallback = null) {
  if (!filePath) return fallback;
  const res = safeReadJsonSync(filePath, fallback);
  return res.ok && res.exists ? res.data : fallback;
}

function inspectEntrySymlink(entryPath) {
  try {
    const lst = fs.lstatSync(entryPath);
    if (!lst.isSymbolicLink()) {
      return { isSymlink: false, symlinkTarget: null, brokenSymlink: false, isDirectory: lst.isDirectory() };
    }
    const symlinkTarget = fs.readlinkSync(entryPath);
    let brokenSymlink = false;
    let isDirectory = false;
    try {
      const st = fs.statSync(entryPath);
      isDirectory = st.isDirectory();
    } catch {
      brokenSymlink = true;
    }
    return { isSymlink: true, symlinkTarget, brokenSymlink, isDirectory };
  } catch {
    return { isSymlink: false, symlinkTarget: null, brokenSymlink: false, isDirectory: false };
  }
}

function readPluginManifestInfo(pluginDir) {
  const candidates = [
    path.join(pluginDir, 'plugin.json'),
    path.join(pluginDir, '.antigravity-plugin', 'plugin.json'),
    path.join(pluginDir, '.gemini-plugin', 'plugin.json'),
    path.join(pluginDir, 'agy-plugin.json')
  ];
  for (const cand of candidates) {
    if (fs.existsSync(cand)) {
      const parsed = readJsonQuiet(cand, null);
      if (isPlainObj(parsed)) {
        return { manifest: parsed, manifestPath: cand };
      }
    }
  }
  return { manifest: null, manifestPath: null };
}

function resolveAntigravityMcpCacheDir(options = {}) {
  if (options.mcpCacheDir) return path.resolve(options.mcpCacheDir);
  if (process.env.AGY_DADDY_MCP_CACHE_DIR) return path.resolve(process.env.AGY_DADDY_MCP_CACHE_DIR);
  if (options.geminiConfigDir || options.homeDir) {
    const cfgDir = resolveGeminiConfigDir(options);
    return path.join(path.dirname(cfgDir), 'antigravity', 'mcp');
  }
  if (isTestMode()) {
    return path.join(resolveStateDir(options), 'antigravity-mcp-cache');
  }
  return path.join(os.homedir(), '.gemini', 'antigravity', 'mcp');
}

function discoverCachedMcpTools(serverName, pluginName, options = {}) {
  const cacheRoot = resolveAntigravityMcpCacheDir(options);
  if (!cacheRoot || !fs.existsSync(cacheRoot)) return [];
  const candidateNames = [];
  if (pluginName) {
    candidateNames.push(`${pluginName}_${serverName}`);
    candidateNames.push(`${pluginName}-${serverName}`);
  }
  candidateNames.push(serverName);
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  let matchedDir = null;
  for (const name of candidateNames) {
    const p = path.join(cacheRoot, name);
    try {
      if (fs.existsSync(p) && fs.statSync(p).isDirectory()) {
        matchedDir = p;
        break;
      }
    } catch {}
  }
  if (!matchedDir) {
    try {
      const targetNorm = norm(pluginName ? `${pluginName}_${serverName}` : serverName);
      const srvNorm = norm(serverName);
      for (const ent of fs.readdirSync(cacheRoot, { withFileTypes: true })) {
        if (!ent.isDirectory()) continue;
        const dNorm = norm(ent.name);
        if (dNorm === targetNorm || dNorm === srvNorm || dNorm.endsWith(`_${srvNorm}`)) {
          matchedDir = path.join(cacheRoot, ent.name);
          break;
        }
      }
    } catch {}
  }
  if (!matchedDir) return [];

  const tools = [];
  try {
    const files = fs.readdirSync(matchedDir, { withFileTypes: true })
      .filter((ent) => ent.isFile() && ent.name.endsWith('.json'))
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of files) {
      const filePath = path.join(matchedDir, ent.name);
      const fallbackName = ent.name.slice(0, -5);
      const parsed = readJsonQuiet(filePath, null);
      if (isPlainObj(parsed)) {
        const name = typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : fallbackName;
        tools.push({
          name,
          description: typeof parsed.description === 'string' ? parsed.description : '',
          ...(isPlainObj(parsed.inputSchema) ? { inputSchema: parsed.inputSchema } : {})
        });
      } else {
        tools.push({ name: fallbackName });
      }
    }
  } catch {}
  return tools;
}

function buildMcpServerSummary(serverName, srvDef, meta, options = {}) {
  const def = isPlainObj(srvDef) ? srvDef : {};
  let tools = {};
  if (isPlainObj(def.tools)) {
    tools = def.tools;
  } else if (Array.isArray(def.tools)) {
    for (const entry of def.tools) {
      if (typeof entry === 'string' && entry.trim()) {
        tools[entry.trim()] = { eager: true };
      } else if (isPlainObj(entry) && typeof entry.name === 'string' && entry.name.trim()) {
        tools[entry.name.trim()] = entry;
      }
    }
  }
  const toolNames = Object.keys(tools);
  const eagerTools = [];
  const lazyTools = [];
  const toolDetails = [];

  for (const tName of toolNames) {
    const tCfg = tools[tName];
    const isEager = isPlainObj(tCfg) && tCfg.eager === true;
    const estTok = Math.max(40, estimateTokens({ name: tName, ...(isPlainObj(tCfg) ? tCfg : {}) }));
    if (isEager) eagerTools.push(tName);
    else lazyTools.push(tName);
    toolDetails.push({
      name: tName,
      tokens: isEager ? estTok : Math.min(25, estTok),
      eager: isEager,
      excluded: false
    });
  }

  let cachedToolCount = 0;
  if (toolDetails.length === 0) {
    const cached = discoverCachedMcpTools(serverName, meta?.pluginName || null, options);
    cachedToolCount = cached.length;
  }

  let toolLoading = 'lazy';
  if (eagerTools.length > 0 && lazyTools.length === 0) toolLoading = 'eager';
  else if (eagerTools.length > 0 && lazyTools.length > 0) toolLoading = 'mixed';

  const transport = def.command ? 'stdio' : (def.url || def.serverUrl ? 'http' : 'unknown');
  const isWorkspaceOverrideStub = Boolean(
    meta?.scope === 'workspace'
    && def.workspaceOverride === true
    && !def.command
    && !def.url
    && !def.serverUrl
  );
  const serialized = JSON.stringify(def);
  const estimatedConfigBytes = Buffer.byteLength(serialized, 'utf8');
  const estimatedConfigTokens = estimateTokens(serialized);
  const estimatedEagerTokens = toolLoading === 'lazy'
    ? 0
    : Math.max(
        estimatedConfigTokens,
        toolDetails.reduce((acc, t) => acc + (t.eager ? t.tokens : 0), 0)
      );

  return {
    id: meta.pluginName
      ? `${meta.scope}:plugin:${meta.pluginName}:${serverName}`
      : `${meta.scope}:${serverName}`,
    type: 'mcp',
    scope: meta.scope,
    source: meta.pluginName ? `plugin:${meta.pluginName}` : 'standalone',
    pluginName: meta.pluginName || null,
    serverName,
    configPath: meta.configPath,
    transport,
    command: typeof def.command === 'string' ? def.command : null,
    args: Array.isArray(def.args) ? [...def.args] : [],
    url: typeof def.url === 'string' ? def.url : (typeof def.serverUrl === 'string' ? def.serverUrl : null),
    envKeys: isPlainObj(def.env) ? Object.keys(def.env) : [],
    headerKeys: isPlainObj(def.headers) ? Object.keys(def.headers) : [],
    disabled: Boolean(def.disabled),
    enabled: !def.disabled,
    workspaceOverride: isWorkspaceOverrideStub,
    cachedToolCount,
    tools,
    toolNames,
    toolDetails,
    eagerTools,
    lazyTools,
    toolLoading,
    estimatedConfigBytes,
    estimatedConfigTokens,
    estimatedEagerTokens
  };
}

function scanMcpConfigFile(configPath, meta, options = {}) {
  const data = readJsonQuiet(configPath, null);
  if (!isPlainObj(data) || !isPlainObj(data.mcpServers)) return [];
  return Object.entries(data.mcpServers)
    .filter(([, srvDef]) => isPlainObj(srvDef))
    .map(([serverName, srvDef]) => (
      buildMcpServerSummary(serverName, srvDef, { ...meta, configPath }, options)
    ));
}

function normalizeRepoName(raw) {
  if (!raw || typeof raw !== 'string') return null;
  let s = raw.trim();
  if (!s) return null;
  s = s.replace(/^git\+/i, '').replace(/^github:/i, '').replace(/^gitlab:/i, '');
  const sshMatch = s.match(/^git@[^:\s]+:(.+?)(?:\.git)?$/i);
  if (sshMatch) s = sshMatch[1];
  const urlMatch = s.match(/^https?:\/\/(?:www\.)?(?:github\.com|gitlab\.com|bitbucket\.org|gitee\.com|codeberg\.org)\/([^/\s#?]+\/[^/\s#?]+)/i);
  if (urlMatch) s = urlMatch[1];
  s = s.replace(/\.git$/i, '').replace(/^\/+|\/+$/g, '');
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(s)) return s;
  return null;
}

function readRepoFromJsonObject(obj) {
  if (!isPlainObj(obj)) return null;
  const candidates = [
    obj.repo,
    obj.source,
    obj.sourceUrl,
    typeof obj.repository === 'string' ? obj.repository : obj.repository?.url,
    obj.homepage,
    obj.url,
    isPlainObj(obj.metadata) ? obj.metadata.repo : null,
    isPlainObj(obj.metadata) ? obj.metadata.repository : null,
    isPlainObj(obj.metadata) ? obj.metadata.source : null
  ];
  for (const cand of candidates) {
    const norm = normalizeRepoName(cand);
    if (norm) return norm;
  }
  return null;
}

function readRepoDescriptionFromDir(repoRoot, cache = null) {
  if (!repoRoot || typeof repoRoot !== 'string') return null;
  if (cache && cache.has(repoRoot)) return cache.get(repoRoot);
  let desc = null;
  const pkgPath = path.join(repoRoot, 'package.json');
  if (fs.existsSync(pkgPath)) {
    const pkg = readJsonQuiet(pkgPath, null);
    if (typeof pkg?.description === 'string' && pkg.description.trim()) {
      desc = pkg.description.trim();
    }
  }
  if (!desc) {
    for (const manifestName of ['plugin.json', 'agy-plugin.json']) {
      const mp = path.join(repoRoot, manifestName);
      if (!fs.existsSync(mp)) continue;
      const m = readJsonQuiet(mp, null);
      const raw = typeof m?.description === 'string'
        ? m.description
        : (isPlainObj(m?.description) ? (m.description['zh-CN'] || m.description.en || '') : '');
      if (typeof raw === 'string' && raw.trim()) {
        desc = raw.trim();
        break;
      }
    }
  }
  if (cache) cache.set(repoRoot, desc);
  return desc;
}

function resolveGitRemoteInfo(startDir, opts = {}) {
  if (!startDir || typeof startDir !== 'string') return null;
  const cache = opts.gitCache instanceof Map ? opts.gitCache : null;
  const descCache = opts.descCache instanceof Map ? opts.descCache : null;
  let cur = null;
  try {
    cur = fs.existsSync(startDir) ? fs.realpathSync(startDir) : path.resolve(startDir);
  } catch {
    cur = path.resolve(startDir);
  }
  const stopDirs = new Set();
  for (const d of (opts.stopDirs || [])) {
    if (!d) continue;
    try { stopDirs.add(path.resolve(d)); } catch {}
  }
  const visited = [];
  let found = null;
  for (let depth = 0; depth < 5 && cur; depth++) {
    if (cache && cache.has(cur)) {
      found = cache.get(cur);
      break;
    }
    visited.push(cur);
    if (stopDirs.has(cur)) break;
    const gitEntry = path.join(cur, '.git');
    let gitConfigPath = null;
    try {
      if (fs.existsSync(gitEntry)) {
        const st = fs.statSync(gitEntry);
        if (st.isDirectory()) {
          gitConfigPath = path.join(gitEntry, 'config');
        } else if (st.isFile()) {
          const ptr = fs.readFileSync(gitEntry, 'utf8').match(/^gitdir:\s*(.+)$/im);
          if (ptr && ptr[1]) {
            const resolvedGitDir = path.resolve(cur, ptr[1].trim());
            const candCfg = path.join(resolvedGitDir, 'config');
            if (fs.existsSync(candCfg)) gitConfigPath = candCfg;
            else {
              const commondirFile = path.join(resolvedGitDir, 'commondir');
              if (fs.existsSync(commondirFile)) {
                const commonDir = path.resolve(resolvedGitDir, fs.readFileSync(commondirFile, 'utf8').trim());
                const commonCfg = path.join(commonDir, 'config');
                if (fs.existsSync(commonCfg)) gitConfigPath = commonCfg;
              }
            }
          }
        }
      }
    } catch {}
    if (gitConfigPath && fs.existsSync(gitConfigPath)) {
      try {
        const cfg = fs.readFileSync(gitConfigPath, 'utf8');
        const originSection = cfg.match(/\[remote\s+"origin"\]([\s\S]*?)(?:\n\[|$)/i);
        const urlMatch = (originSection ? originSection[1] : cfg).match(/^\s*url\s*=\s*(.+)$/m);
        if (urlMatch && urlMatch[1]) {
          const repo = normalizeRepoName(urlMatch[1].trim());
          if (repo) {
            found = {
              repo,
              repoDescription: readRepoDescriptionFromDir(cur, descCache)
            };
          }
        }
      } catch {}
      break;
    }
    const parent = path.dirname(cur);
    if (!parent || parent === cur) break;
    cur = parent;
  }
  if (cache) {
    for (const dir of visited) cache.set(dir, found);
  }
  return found;
}

function resolveGitRemoteRepo(startDir, opts = {}) {
  return resolveGitRemoteInfo(startDir, opts)?.repo || null;
}

function loadSkillLockFileIntoMap(filePath, targetMap) {
  if (!filePath || !fs.existsSync(filePath)) return;
  const data = readJsonQuiet(filePath, null);
  const skillsObj = isPlainObj(data?.skills) ? data.skills : null;
  if (!skillsObj) return;
  for (const [skillName, entry] of Object.entries(skillsObj)) {
    const key = String(skillName || '').trim().toLowerCase();
    if (!key || targetMap.has(key)) continue;
    const repo = readRepoFromJsonObject(entry);
    if (repo) targetMap.set(key, repo);
  }
}

function loadMagpieLibraryIntoMap(filePath, targetMap, opts = {}) {
  if (!filePath || !fs.existsSync(filePath)) return;
  const data = readJsonQuiet(filePath, null);
  const list = Array.isArray(data?.skills) ? data.skills : [];
  for (const entry of list) {
    const key = String(entry?.name || '').trim().toLowerCase();
    if (!key || targetMap.has(key)) continue;
    const src = isPlainObj(entry?.source) ? entry.source : null;
    let repo = src ? readRepoFromJsonObject(src) : null;
    if (!repo && src && src.kind === 'folder' && typeof src.dir === 'string' && src.dir.trim()) {
      repo = resolveGitRemoteRepo(src.dir.trim(), opts);
    }
    if (repo) targetMap.set(key, repo);
  }
}

function buildSkillRepoLookup(options = {}, globalPaths = null, workspacePaths = null) {
  const gitCache = new Map();
  const descCache = new Map();
  const homeDir = options.homeDir ? path.resolve(options.homeDir) : os.homedir();
  const workspaceMap = new Map();
  const globalMap = new Map();

  if (workspacePaths?.workspaceRoot) {
    const wsRoot = path.resolve(workspacePaths.workspaceRoot);
    loadSkillLockFileIntoMap(path.join(wsRoot, 'skills-lock.json'), workspaceMap);
    loadSkillLockFileIntoMap(path.join(wsRoot, '.agents', '.skill-lock.json'), workspaceMap);
    loadSkillLockFileIntoMap(path.join(wsRoot, '.agents', 'skills-lock.json'), workspaceMap);
  }

  const globalRoot = globalPaths?.rootDir ? path.resolve(globalPaths.rootDir) : '';
  const globalInsideHome = Boolean(globalRoot && (globalRoot === homeDir || globalRoot.startsWith(`${homeDir}${path.sep}`)));
  const allowGlobalExternal = options.includeExternalRepoMetadata !== false && (Boolean(options.homeDir) || globalInsideHome);
  if (allowGlobalExternal) {
    loadSkillLockFileIntoMap(path.join(homeDir, '.agents', '.skill-lock.json'), globalMap);
    loadSkillLockFileIntoMap(path.join(homeDir, '.agents', 'skills-lock.json'), globalMap);
    loadMagpieLibraryIntoMap(path.join(homeDir, '.config', 'magpie', 'library.json'), globalMap, {
      gitCache,
      descCache,
      stopDirs: [homeDir]
    });
  }

  return { workspace: workspaceMap, global: globalMap, gitCache, descCache, homeDir };
}

function resolveSkillRepoInfo({
  name,
  scope,
  skillPath,
  frontmatter,
  pluginManifest = null,
  pluginDescription = null,
  pluginPath = null,
  repoLookup = null,
  stopDirs = []
}) {
  const fmRepo = readRepoFromJsonObject(frontmatter);
  if (fmRepo) return { repo: fmRepo, repoDescription: null };

  if (skillPath && fs.existsSync(skillPath)) {
    for (const metaName of ['_meta.json', '_skillhub_meta.json', 'package.json']) {
      const metaPath = path.join(skillPath, metaName);
      if (!fs.existsSync(metaPath)) continue;
      const metaObj = readJsonQuiet(metaPath, null);
      const metaRepo = readRepoFromJsonObject(metaObj);
      if (metaRepo) {
        const metaDesc = typeof metaObj?.repoDescription === 'string' && metaObj.repoDescription.trim()
          ? metaObj.repoDescription.trim()
          : null;
        return { repo: metaRepo, repoDescription: metaDesc };
      }
    }
  }

  const nameKey = String(name || '').trim().toLowerCase();
  if (nameKey && repoLookup) {
    if (scope === 'workspace' && repoLookup.workspace?.has(nameKey)) {
      return { repo: repoLookup.workspace.get(nameKey), repoDescription: null };
    }
    if (repoLookup.global?.has(nameKey)) {
      return { repo: repoLookup.global.get(nameKey), repoDescription: null };
    }
  }

  const cleanPluginDesc = typeof pluginDescription === 'string' && pluginDescription.trim()
    ? pluginDescription.trim()
    : null;

  if (pluginManifest) {
    const plugRepo = readRepoFromJsonObject(pluginManifest);
    if (plugRepo) return { repo: plugRepo, repoDescription: cleanPluginDesc };
  }

  const effectiveStops = [...stopDirs];
  if (repoLookup?.homeDir) effectiveStops.push(repoLookup.homeDir);

  if (skillPath) {
    const gitInfo = resolveGitRemoteInfo(skillPath, {
      gitCache: repoLookup?.gitCache,
      descCache: repoLookup?.descCache,
      stopDirs: effectiveStops
    });
    if (gitInfo?.repo) return gitInfo;
  }
  if (pluginPath) {
    const plugGitInfo = resolveGitRemoteInfo(pluginPath, {
      gitCache: repoLookup?.gitCache,
      descCache: repoLookup?.descCache,
      stopDirs: effectiveStops
    });
    if (plugGitInfo?.repo) {
      return {
        repo: plugGitInfo.repo,
        repoDescription: cleanPluginDesc || plugGitInfo.repoDescription || null
      };
    }
  }
  return { repo: null, repoDescription: null };
}

function scanPluginsInScope(scope, paths, configData, pluginsManifest, repoLookup = null) {
  const items = [];
  const mcpServers = [];
  const pluginSkills = [];
  if (!paths.pluginsDir || !fs.existsSync(paths.pluginsDir)) {
    return { plugins: items, mcpServers, skills: pluginSkills };
  }

  const excludePatterns = Array.isArray(pluginsManifest?.exclude) ? pluginsManifest.exclude : [];
  const entries = fs.readdirSync(paths.pluginsDir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name));

  for (const ent of entries) {
    if (ent.name.startsWith('.')) continue;
    const pluginPath = path.join(paths.pluginsDir, ent.name);
    const linkInfo = inspectEntrySymlink(pluginPath);
    if (!linkInfo.isDirectory && !linkInfo.brokenSymlink) continue;

    const { manifest, manifestPath } = linkInfo.brokenSymlink
      ? { manifest: null, manifestPath: null }
      : readPluginManifestInfo(pluginPath);

    const cfgEntry = isPlainObj(configData?.plugins?.[ent.name]) ? configData.plugins[ent.name] : null;
    let enabled = manifest?.disabled !== true;
    if (matchesPatternList(ent.name, excludePatterns)) enabled = false;
    if (cfgEntry && typeof cfgEntry.enabled === 'boolean') enabled = cfgEntry.enabled;

    const displayName = typeof manifest?.displayName === 'string'
      ? manifest.displayName
      : (isPlainObj(manifest?.displayName)
        ? (manifest.displayName['zh-CN'] || manifest.displayName.en || ent.name)
        : (manifest?.name || ent.name));
    const description = typeof manifest?.description === 'string'
      ? manifest.description
      : (isPlainObj(manifest?.description)
        ? (manifest.description['zh-CN'] || manifest.description.en || '')
        : '');

    const skillsSubDir = path.join(pluginPath, 'skills');
    const rulesSubDir = path.join(pluginPath, 'rules');
    const hooksSubFile = path.join(pluginPath, 'hooks.json');
    const mcpSubFile = fs.existsSync(path.join(pluginPath, 'mcp_config.json'))
      ? path.join(pluginPath, 'mcp_config.json')
      : (fs.existsSync(path.join(pluginPath, 'mcp.json')) ? path.join(pluginPath, 'mcp.json') : null);

    const bundledSkills = [];
    if (!linkInfo.brokenSymlink && fs.existsSync(skillsSubDir)) {
      const rootSkillMdPath = path.join(skillsSubDir, 'SKILL.md');
      if (fs.existsSync(rootSkillMdPath) && fs.statSync(rootSkillMdPath).isFile()) {
        let frontmatter = {};
        try {
          frontmatter = parseFrontmatter(fs.readFileSync(rootSkillMdPath, 'utf8')).data;
        } catch {}
        const rootSkillName = typeof frontmatter.name === 'string' && frontmatter.name.trim()
          ? frontmatter.name.trim()
          : ent.name;
        const rootSkillDesc = typeof frontmatter.description === 'string' ? frontmatter.description : '';
        bundledSkills.push(rootSkillName);
        const rootSkillRepoInfo = resolveSkillRepoInfo({
          name: rootSkillName,
          scope,
          skillPath: skillsSubDir,
          frontmatter,
          pluginManifest: manifest,
          pluginDescription: description,
          pluginPath,
          repoLookup,
          stopDirs: [paths.pluginsDir, paths.rootDir]
        });
        pluginSkills.push({
          id: `${scope}:plugin:${ent.name}:skill:${rootSkillName}`,
          type: 'skill',
          name: rootSkillName,
          displayName: rootSkillName,
          description: rootSkillDesc,
          scope,
          source: `plugin:${ent.name}`,
          pluginName: ent.name,
          pluginDisplayName: displayName,
          pluginId: `${scope}:plugin:${ent.name}`,
          repo: rootSkillRepoInfo.repo,
          repoDescription: rootSkillRepoInfo.repoDescription,
          path: skillsSubDir,
          skillMdPath: rootSkillMdPath,
          hasSkillMd: true,
          hasScripts: fs.existsSync(path.join(skillsSubDir, 'scripts')),
          hasReferences: fs.existsSync(path.join(skillsSubDir, 'references')),
          enabled: enabled && frontmatter.disabled !== true,
          estimatedTokens: estimateTokens(`${rootSkillName}: ${rootSkillDesc}`),
          isSymlink: false,
          symlinkTarget: null,
          brokenSymlink: false
        });
      }

      const skillEntries = fs.readdirSync(skillsSubDir, { withFileTypes: true })
        .sort((a, b) => a.name.localeCompare(b.name));
      for (const sEnt of skillEntries) {
        if (sEnt.name.startsWith('.')) continue;
        const skillPath = path.join(skillsSubDir, sEnt.name);
        const sLinkInfo = inspectEntrySymlink(skillPath);
        if (!sLinkInfo.isDirectory && !sLinkInfo.brokenSymlink) continue;

        const skillMdPath = path.join(skillPath, 'SKILL.md');
        const hasSkillMd = !sLinkInfo.brokenSymlink && fs.existsSync(skillMdPath);
        if (!hasSkillMd && !sLinkInfo.brokenSymlink) continue;
        bundledSkills.push(sEnt.name);

        let frontmatter = {};
        if (hasSkillMd) {
          try {
            frontmatter = parseFrontmatter(fs.readFileSync(skillMdPath, 'utf8')).data;
          } catch {}
        }
        const sDisplayName = typeof frontmatter.name === 'string' && frontmatter.name ? frontmatter.name : sEnt.name;
        const sDescription = typeof frontmatter.description === 'string' ? frontmatter.description : '';
        const sRepoInfo = resolveSkillRepoInfo({
          name: sEnt.name,
          scope,
          skillPath,
          frontmatter,
          pluginManifest: manifest,
          pluginDescription: description,
          pluginPath,
          repoLookup,
          stopDirs: [paths.pluginsDir, paths.rootDir]
        });
        pluginSkills.push({
          id: `${scope}:plugin:${ent.name}:skill:${sEnt.name}`,
          type: 'skill',
          name: sEnt.name,
          displayName: sDisplayName,
          description: sDescription,
          scope,
          source: `plugin:${ent.name}`,
          pluginName: ent.name,
          pluginDisplayName: displayName,
          pluginId: `${scope}:plugin:${ent.name}`,
          repo: sRepoInfo.repo,
          repoDescription: sRepoInfo.repoDescription,
          path: skillPath,
          skillMdPath: hasSkillMd ? skillMdPath : null,
          hasSkillMd,
          hasScripts: !sLinkInfo.brokenSymlink && fs.existsSync(path.join(skillPath, 'scripts')),
          hasReferences: !sLinkInfo.brokenSymlink && fs.existsSync(path.join(skillPath, 'references')),
          enabled: enabled && frontmatter.disabled !== true,
          estimatedTokens: estimateTokens(`${sDisplayName}: ${sDescription}`),
          isSymlink: sLinkInfo.isSymlink,
          symlinkTarget: sLinkInfo.symlinkTarget,
          brokenSymlink: sLinkInfo.brokenSymlink
        });
      }
    }
    const bundledRules = (!linkInfo.brokenSymlink && fs.existsSync(rulesSubDir))
      ? fs.readdirSync(rulesSubDir, { withFileTypes: true }).filter((d) => d.isFile() && d.name.endsWith('.md')).map((d) => d.name).sort()
      : [];
    const hasHooks = !linkInfo.brokenSymlink && fs.existsSync(hooksSubFile);
    const pluginMcpServers = (!linkInfo.brokenSymlink && mcpSubFile)
      ? scanMcpConfigFile(mcpSubFile, { scope, pluginName: ent.name })
      : [];
    mcpServers.push(...pluginMcpServers);

    items.push({
      id: `${scope}:plugin:${ent.name}`,
      type: 'plugin',
      name: ent.name,
      displayName,
      version: manifest?.version || null,
      description,
      managedBy: manifest?.managedBy || null,
      scope,
      path: pluginPath,
      manifestPath,
      enabled,
      estimatedTokens: estimateTokens(`${displayName} ${description}`),
      isSymlink: linkInfo.isSymlink,
      symlinkTarget: linkInfo.symlinkTarget,
      brokenSymlink: linkInfo.brokenSymlink,
      assets: {
        skills: bundledSkills,
        rules: bundledRules,
        hasHooks,
        mcpConfigPath: mcpSubFile,
        mcpServers: pluginMcpServers.map((s) => s.serverName)
      }
    });
  }

  return { plugins: items, mcpServers, skills: pluginSkills };
}

function scanSkillsInScope(scope, paths, configData, skillsManifest, repoLookup = null) {
  const items = [];
  if (!paths.skillsDir || !fs.existsSync(paths.skillsDir)) return items;

  const excludePatterns = Array.isArray(skillsManifest?.exclude) ? skillsManifest.exclude : [];
  const entries = fs.readdirSync(paths.skillsDir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name));

  for (const ent of entries) {
    if (ent.name.startsWith('.')) continue;
    const skillPath = path.join(paths.skillsDir, ent.name);
    const linkInfo = inspectEntrySymlink(skillPath);
    if (!linkInfo.isDirectory && !linkInfo.brokenSymlink) continue;

    const skillMdPath = path.join(skillPath, 'SKILL.md');
    let frontmatter = {};
    const hasSkillMd = !linkInfo.brokenSymlink && fs.existsSync(skillMdPath);
    if (hasSkillMd) {
      try {
        frontmatter = parseFrontmatter(fs.readFileSync(skillMdPath, 'utf8')).data;
      } catch {}
    }

    const cfgEntry = isPlainObj(configData?.skills?.[ent.name]) ? configData.skills[ent.name] : null;
    let enabled = frontmatter.disabled !== true;
    if (matchesPatternList(ent.name, excludePatterns)) enabled = false;
    if (cfgEntry && typeof cfgEntry.enabled === 'boolean') enabled = cfgEntry.enabled;

    const displayName = typeof frontmatter.name === 'string' && frontmatter.name ? frontmatter.name : ent.name;
    const description = typeof frontmatter.description === 'string' ? frontmatter.description : '';
    const repoInfo = resolveSkillRepoInfo({
      name: ent.name,
      scope,
      skillPath,
      frontmatter,
      repoLookup,
      stopDirs: scope === 'global' ? [paths.skillsDir, paths.rootDir] : []
    });

    items.push({
      id: `${scope}:skill:${ent.name}`,
      type: 'skill',
      name: ent.name,
      displayName,
      description,
      scope,
      repo: repoInfo.repo,
      repoDescription: repoInfo.repoDescription,
      path: skillPath,
      skillMdPath: hasSkillMd ? skillMdPath : null,
      hasSkillMd,
      hasScripts: !linkInfo.brokenSymlink && fs.existsSync(path.join(skillPath, 'scripts')),
      hasReferences: !linkInfo.brokenSymlink && fs.existsSync(path.join(skillPath, 'references')),
      enabled,
      estimatedTokens: estimateTokens(`${displayName}: ${description}`),
      isSymlink: linkInfo.isSymlink,
      symlinkTarget: linkInfo.symlinkTarget,
      brokenSymlink: linkInfo.brokenSymlink
    });
  }

  return items;
}

function scanRulesInScope(scope, paths, configData, rulesManifest) {
  const items = [];
  const excludePatterns = Array.isArray(rulesManifest?.exclude) ? rulesManifest.exclude : [];

  const addRuleFile = (filePath, name, sourceKind) => {
    const linkInfo = inspectEntrySymlink(filePath);
    if (linkInfo.brokenSymlink) {
      items.push({
        id: `${scope}:rule:${name}`,
        type: 'rule',
        name,
        scope,
        source: sourceKind,
        path: filePath,
        trigger: 'unknown',
        description: '',
        bytes: 0,
        estimatedTokens: 0,
        enabled: false,
        isSymlink: linkInfo.isSymlink,
        symlinkTarget: linkInfo.symlinkTarget,
        brokenSymlink: true
      });
      return;
    }
    let content = '';
    try { content = fs.readFileSync(filePath, 'utf8'); } catch { return; }
    const { data: fm } = parseFrontmatter(content);
    const bytes = Buffer.byteLength(content, 'utf8');
    const cfgEntry = isPlainObj(configData?.rules?.[name]) ? configData.rules[name] : null;
    let enabled = fm.disabled !== true;
    if (matchesPatternList(name, excludePatterns)) enabled = false;
    if (cfgEntry && typeof cfgEntry.enabled === 'boolean') enabled = cfgEntry.enabled;

    items.push({
      id: `${scope}:rule:${name}`,
      type: 'rule',
      name,
      scope,
      source: sourceKind,
      path: filePath,
      trigger: typeof fm.trigger === 'string' ? fm.trigger : (fm.alwaysApply === false ? 'manual' : 'always_on'),
      description: typeof fm.description === 'string' ? fm.description : '',
      globs: fm.globs || null,
      bytes,
      estimatedTokens: estimateTokens(content),
      enabled,
      isSymlink: linkInfo.isSymlink,
      symlinkTarget: linkInfo.symlinkTarget,
      brokenSymlink: false
    });
  };

  if (paths.rulesDir && fs.existsSync(paths.rulesDir)) {
    for (const ent of fs.readdirSync(paths.rulesDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (ent.name.startsWith('.')) continue;
      if (!ent.name.toLowerCase().endsWith('.md')) continue;
      addRuleFile(path.join(paths.rulesDir, ent.name), ent.name, 'rules-dir');
    }
  }

  const rootDocBase = scope === 'workspace' ? paths.workspaceRoot : paths.rootDir;
  if (rootDocBase && fs.existsSync(rootDocBase)) {
    for (const docName of ['AGENTS.md', 'GEMINI.md']) {
      const candidate = path.join(rootDocBase, docName);
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        addRuleFile(candidate, docName, 'root-doc');
      }
    }
  }

  return items;
}

function scanAgentsInScope(scope, paths, configData) {
  const items = [];
  if (!paths.agentsDir || !fs.existsSync(paths.agentsDir)) return items;

  for (const ent of fs.readdirSync(paths.agentsDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (ent.name.startsWith('.')) continue;
    if (!ent.name.toLowerCase().endsWith('.md')) continue;
    const filePath = path.join(paths.agentsDir, ent.name);
    const linkInfo = inspectEntrySymlink(filePath);
    if (linkInfo.brokenSymlink) {
      items.push({
        id: `${scope}:agent:${ent.name}`,
        type: 'agent',
        name: ent.name,
        displayName: ent.name.replace(/\.md$/i, ''),
        scope,
        path: filePath,
        description: '',
        tools: [],
        color: null,
        model: null,
        bytes: 0,
        estimatedTokens: 0,
        enabled: false,
        isSymlink: linkInfo.isSymlink,
        symlinkTarget: linkInfo.symlinkTarget,
        brokenSymlink: true
      });
      continue;
    }
    let content = '';
    try { content = fs.readFileSync(filePath, 'utf8'); } catch { continue; }
    const { data: fm } = parseFrontmatter(content);
    const bytes = Buffer.byteLength(content, 'utf8');
    const cfgEntry = isPlainObj(configData?.agents?.[ent.name]) ? configData.agents[ent.name] : null;
    let enabled = fm.disabled !== true;
    if (cfgEntry && typeof cfgEntry.enabled === 'boolean') enabled = cfgEntry.enabled;

    let tools = [];
    if (Array.isArray(fm.tools)) {
      tools = fm.tools.map((x) => String(x || '').trim()).filter(Boolean);
    } else if (typeof fm.tools === 'string' && fm.tools.trim()) {
      tools = fm.tools.split(',').map((x) => x.trim()).filter(Boolean);
    }

    items.push({
      id: `${scope}:agent:${ent.name}`,
      type: 'agent',
      name: ent.name,
      displayName: typeof fm.name === 'string' && fm.name.trim() ? fm.name.trim() : ent.name.replace(/\.md$/i, ''),
      scope,
      path: filePath,
      description: typeof fm.description === 'string' ? fm.description : '',
      tools,
      color: typeof fm.color === 'string' ? fm.color.trim() : null,
      model: typeof fm.model === 'string' ? fm.model.trim() : null,
      bytes,
      estimatedTokens: estimateTokens(content),
      enabled,
      isSymlink: linkInfo.isSymlink,
      symlinkTarget: linkInfo.symlinkTarget,
      brokenSymlink: false
    });
  }

  return items;
}

function scanHooksInScope(scope, paths) {
  const items = [];
  if (paths.hooksFile && fs.existsSync(paths.hooksFile)) {
    const parsed = readJsonQuiet(paths.hooksFile, null);
    if (isPlainObj(parsed)) {
      const hookMap = isPlainObj(parsed.hooks) && !('enabled' in parsed) ? parsed.hooks : parsed;
      for (const [hookName, def] of Object.entries(hookMap)) {
        if (!isPlainObj(def) && !Array.isArray(def)) continue;
        const events = isPlainObj(def)
          ? Object.keys(def).filter((k) => k !== 'enabled' && Array.isArray(def[k]))
          : [];
        items.push({
          id: `${scope}:hook:${hookName}`,
          type: 'hook',
          name: hookName,
          scope,
          path: paths.hooksFile,
          events,
          estimatedTokens: estimateTokens(def),
          enabled: isPlainObj(def) && typeof def.enabled === 'boolean' ? def.enabled : true
        });
      }
    }
  }
  if (paths.hooksDir && fs.existsSync(paths.hooksDir)) {
    for (const ent of fs.readdirSync(paths.hooksDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (ent.name.startsWith('.')) continue;
      items.push({
        id: `${scope}:hook-file:${ent.name}`,
        type: 'hook',
        name: ent.name,
        scope,
        path: path.join(paths.hooksDir, ent.name),
        events: [],
        estimatedTokens: 0,
        enabled: true,
        isFile: true
      });
    }
  }
  return items;
}

async function scanCustomizations(options = {}) {
  const wsInfo = await detectActiveWorkspaceRoot(options);
  const globalPaths = resolveScopePaths('global', options);
  const globalConfig = readJsonQuiet(globalPaths.configJsonPath, {}) || {};
  const globalSkillsManifest = readJsonQuiet(globalPaths.skillsJsonPath, {}) || {};
  const globalPluginsManifest = readJsonQuiet(globalPaths.pluginsJsonPath, {}) || {};
  const globalRulesManifest = readJsonQuiet(globalPaths.rulesJsonPath, {}) || {};

  const workspacePathsForRepo = wsInfo.root
    ? resolveScopePaths('workspace', { ...options, workspaceRoot: wsInfo.root })
    : null;
  const repoLookup = buildSkillRepoLookup(options, globalPaths, workspacePathsForRepo);

  const globalPluginScan = scanPluginsInScope('global', globalPaths, globalConfig, globalPluginsManifest, repoLookup);
  const globalSkills = scanSkillsInScope('global', globalPaths, globalConfig, globalSkillsManifest, repoLookup);
  const globalRules = scanRulesInScope('global', globalPaths, globalConfig, globalRulesManifest);
  const globalAgents = scanAgentsInScope('global', globalPaths, globalConfig);
  const globalHooks = scanHooksInScope('global', globalPaths);
  const globalStandaloneMcp = scanMcpConfigFile(globalPaths.mcpConfigPath, { scope: 'global', pluginName: null }, options);

  let workspacePaths = null;
  let workspaceExists = false;
  let agentsExists = false;
  let wsPluginScan = { plugins: [], mcpServers: [], skills: [] };
  let wsSkills = [];
  let wsRules = [];
  let wsAgents = [];
  let wsHooks = [];
  let wsStandaloneMcp = [];
  const workspaceDisabledPlugins = new Set();
  const workspaceDisabledSkills = new Set();
  const workspaceDisabledMcps = new Set();

  if (wsInfo.root) {
    workspacePaths = resolveScopePaths('workspace', { ...options, workspaceRoot: wsInfo.root });
    workspaceExists = fs.existsSync(wsInfo.root);
    agentsExists = Boolean(workspacePaths.rootDir && fs.existsSync(workspacePaths.rootDir));
    const wsConfig = readJsonQuiet(workspacePaths.configJsonPath, {}) || {};
    const wsSkillsManifest = readJsonQuiet(workspacePaths.skillsJsonPath, {}) || {};
    const wsPluginsManifest = readJsonQuiet(workspacePaths.pluginsJsonPath, {}) || {};
    const wsRulesManifest = readJsonQuiet(workspacePaths.rulesJsonPath, {}) || {};

    if (Array.isArray(wsPluginsManifest?.exclude)) {
      for (const pat of wsPluginsManifest.exclude) {
        if (typeof pat === 'string' && pat.trim()) workspaceDisabledPlugins.add(pat.trim());
      }
    }
    if (isPlainObj(wsConfig?.plugins)) {
      for (const [pName, pCfg] of Object.entries(wsConfig.plugins)) {
        if (isPlainObj(pCfg) && pCfg.enabled === false) workspaceDisabledPlugins.add(pName);
      }
    }
    if (Array.isArray(wsSkillsManifest?.exclude)) {
      for (const pat of wsSkillsManifest.exclude) {
        if (typeof pat === 'string' && pat.trim()) workspaceDisabledSkills.add(pat.trim());
      }
    }
    if (isPlainObj(wsConfig?.skills)) {
      for (const [sName, sCfg] of Object.entries(wsConfig.skills)) {
        if (isPlainObj(sCfg) && sCfg.enabled === false) workspaceDisabledSkills.add(sName);
      }
    }
    if (isPlainObj(wsConfig?.workspaceOverrides?.mcp)) {
      for (const [mName, mCfg] of Object.entries(wsConfig.workspaceOverrides.mcp)) {
        if (isPlainObj(mCfg) && mCfg.disabled === true) workspaceDisabledMcps.add(mName);
      }
    }

    wsPluginScan = scanPluginsInScope('workspace', workspacePaths, wsConfig, wsPluginsManifest, repoLookup);
    wsSkills = scanSkillsInScope('workspace', workspacePaths, wsConfig, wsSkillsManifest, repoLookup);
    wsRules = scanRulesInScope('workspace', workspacePaths, wsConfig, wsRulesManifest);
    wsAgents = scanAgentsInScope('workspace', workspacePaths, wsConfig);
    wsHooks = scanHooksInScope('workspace', workspacePaths);
    const rawWsMcp = scanMcpConfigFile(workspacePaths.mcpConfigPath, { scope: 'workspace', pluginName: null }, options);
    for (const m of rawWsMcp) {
      if (m.workspaceOverride && m.disabled) {
        workspaceDisabledMcps.add(m.serverName);
      } else {
        wsStandaloneMcp.push(m);
      }
    }
  }

  const plugins = [...globalPluginScan.plugins, ...wsPluginScan.plugins];
  const skills = [...globalSkills, ...globalPluginScan.skills, ...wsSkills, ...wsPluginScan.skills];
  const rules = [...globalRules, ...wsRules];
  const agents = [...globalAgents, ...wsAgents];
  const hooks = [...globalHooks, ...wsHooks];
  const mcpServers = [
    ...globalStandaloneMcp,
    ...globalPluginScan.mcpServers,
    ...wsStandaloneMcp,
    ...wsPluginScan.mcpServers
  ];

  const sumRuleTokens = (arr) => arr.reduce((acc, r) => acc + (r.enabled ? (r.estimatedTokens || 0) : 0), 0);
  const sumRuleBytes = (arr) => arr.reduce((acc, r) => acc + (r.enabled ? (r.bytes || 0) : 0), 0);
  const tokenLimit = Math.max(1000, Math.round(Number(options.tokenBudget) || DEFAULT_TOKEN_BUDGET));

  const globalCount = globalPluginScan.plugins.length
    + globalSkills.length
    + globalPluginScan.skills.length
    + globalRules.length
    + globalAgents.length
    + globalHooks.length
    + globalStandaloneMcp.length
    + globalPluginScan.mcpServers.length;
  const workspaceCount = wsPluginScan.plugins.length
    + wsSkills.length
    + wsPluginScan.skills.length
    + wsRules.length
    + wsAgents.length
    + wsHooks.length
    + wsStandaloneMcp.length
    + wsPluginScan.mcpServers.length;

  return {
    ok: true,
    scannedAt: new Date().toISOString(),
    workspace: {
      root: wsInfo.root,
      source: wsInfo.source,
      exists: workspaceExists,
      agentsDir: workspacePaths?.rootDir || null,
      agentsExists
    },
    workspaceOverrides: {
      disabledPlugins: Array.from(workspaceDisabledPlugins),
      disabledSkills: Array.from(workspaceDisabledSkills),
      disabledMcps: Array.from(workspaceDisabledMcps)
    },
    paths: {
      global: globalPaths,
      workspace: workspacePaths
    },
    summary: {
      total: globalCount + workspaceCount,
      byScope: {
        global: globalCount,
        workspace: workspaceCount
      },
      byType: {
        plugins: plugins.length,
        skills: skills.length,
        rules: rules.length,
        agents: agents.length,
        hooks: hooks.length,
        mcpServers: mcpServers.length
      },
      rulesBudget: {
        limitTokens: tokenLimit,
        globalBytes: sumRuleBytes(globalRules),
        globalEstimatedTokens: sumRuleTokens(globalRules),
        workspaceBytes: sumRuleBytes(wsRules),
        workspaceEstimatedTokens: sumRuleTokens(wsRules)
      }
    },
    items: {
      plugins,
      skills,
      rules,
      agents,
      hooks,
      mcpServers
    }
  };
}

function buildUiPayload(scanResult, options = {}) {
  const tokenLimit = Math.max(1000, Math.round(Number(options.tokenBudget) || scanResult?.summary?.rulesBudget?.limitTokens || DEFAULT_TOKEN_BUDGET));
  const warnThreshold = Math.round(tokenLimit * DEFAULT_WARN_RATIO);
  const grouped = scanResult?.items || { plugins: [], skills: [], rules: [], agents: [], hooks: [], mcpServers: [] };
  const wsDisabledPlugins = new Set(scanResult?.workspaceOverrides?.disabledPlugins || []);
  const wsDisabledSkills = new Set(scanResult?.workspaceOverrides?.disabledSkills || []);
  const wsDisabledMcps = new Set(scanResult?.workspaceOverrides?.disabledMcps || []);

  const wsNameSets = {
    plugin: new Set((grouped.plugins || []).filter((p) => p.scope === 'workspace').map((p) => p.name)),
    skill: new Set((grouped.skills || []).filter((s) => s.scope === 'workspace' && !s.pluginName).map((s) => s.name)),
    rule: new Set((grouped.rules || []).filter((r) => r.scope === 'workspace').map((r) => r.name)),
    agent: new Set((grouped.agents || []).filter((a) => a.scope === 'workspace').map((a) => a.name)),
    mcp: new Set((grouped.mcpServers || []).filter((m) => m.scope === 'workspace' && !m.workspaceOverride).map((m) => m.serverName))
  };

  const clampPct = (val) => {
    const n = Number(val);
    if (!Number.isFinite(n) || n <= 0) return 0;
    if (n >= 100) return 100;
    return Math.round(n * 10) / 10;
  };

  const flat = [];

  for (const p of (grouped.plugins || [])) {
    const tokens = Math.max(0, Math.round(Number(p.estimatedTokens) || 0));
    flat.push({
      id: p.id,
      rawType: 'plugin',
      kind: 'plugins',
      name: p.name,
      displayName: p.displayName || p.name,
      scope: p.scope,
      version: p.version || '1.0.0',
      description: p.description || '',
      sourcePath: p.path || '',
      enabled: p.enabled !== false,
      tokens,
      tokenShare: clampPct((tokens / tokenLimit) * 100),
      excluded: false,
      excludedReason: '',
      isSymlink: Boolean(p.isSymlink),
      brokenSymlink: Boolean(p.brokenSymlink),
      promotedToWorkspace: p.scope === 'global' && wsNameSets.plugin.has(p.name),
      workspaceDisabled: p.scope === 'global' && matchesPatternList(p.name, Array.from(wsDisabledPlugins)),
      canWorkspaceOverride: p.scope === 'global',
      canToggle: true,
      canUninstall: true,
      canPromote: p.scope === 'global',
      canMigrateToGlobal: p.scope === 'workspace',
      assets: p.assets || null,
      mcp: null
    });
  }

  for (const s of (grouped.skills || [])) {
    const tokens = Math.max(0, Math.round(Number(s.estimatedTokens) || 0));
    const isPluginSkill = Boolean(s.pluginName);
    const skillWsDisabled = s.scope === 'global' && (
      isPluginSkill
        ? matchesPatternList(s.pluginName, Array.from(wsDisabledPlugins))
        : matchesPatternList(s.name, Array.from(wsDisabledSkills))
    );
    flat.push({
      id: s.id,
      rawType: 'skill',
      kind: 'skills',
      name: s.name,
      displayName: s.displayName || s.name,
      scope: s.scope,
      version: '1.0.0',
      description: s.description || '',
      sourcePath: s.path || '',
      repo: s.repo || null,
      repoDescription: s.repoDescription || null,
      pluginName: s.pluginName || null,
      pluginDisplayName: s.pluginDisplayName || s.pluginName || null,
      pluginId: s.pluginId || null,
      enabled: s.enabled !== false,
      tokens,
      tokenShare: clampPct((tokens / tokenLimit) * 100),
      excluded: false,
      excludedReason: '',
      isSymlink: Boolean(s.isSymlink),
      brokenSymlink: Boolean(s.brokenSymlink),
      promotedToWorkspace: !isPluginSkill && s.scope === 'global' && wsNameSets.skill.has(s.name),
      workspaceDisabled: skillWsDisabled,
      canWorkspaceOverride: !isPluginSkill && s.scope === 'global',
      canView: true,
      canReveal: true,
      canToggle: !isPluginSkill,
      canUninstall: !isPluginSkill,
      canPromote: !isPluginSkill && s.scope === 'global',
      canMigrateToGlobal: !isPluginSkill && s.scope === 'workspace',
      mcp: null
    });
  }

  for (const r of (grouped.rules || [])) {
    const tokens = Math.max(0, Math.round(Number(r.estimatedTokens) || 0));
    const isRootDoc = r.source === 'root-doc';
    flat.push({
      id: r.id,
      rawType: 'rule',
      kind: 'rules',
      name: r.name,
      displayName: r.name,
      scope: r.scope,
      version: r.trigger || 'always_on',
      description: r.description || (isRootDoc ? `根目录规则 (${r.name})` : `触发方式：${r.trigger || 'always_on'}`),
      sourcePath: r.path || '',
      enabled: r.enabled !== false,
      tokens,
      tokenShare: clampPct((tokens / tokenLimit) * 100),
      excluded: false,
      excludedReason: '',
      isSymlink: Boolean(r.isSymlink),
      brokenSymlink: Boolean(r.brokenSymlink),
      promotedToWorkspace: r.scope === 'global' && !isRootDoc && wsNameSets.rule.has(r.name),
      canView: true,
      canReveal: true,
      canToggle: true,
      canUninstall: !isRootDoc,
      canPromote: r.scope === 'global' && !isRootDoc,
      canMigrateToGlobal: r.scope === 'workspace' && !isRootDoc,
      mcp: null
    });
  }

  for (const a of (grouped.agents || [])) {
    flat.push({
      id: a.id,
      rawType: 'agent',
      kind: 'agents',
      name: a.name,
      displayName: a.displayName || a.name,
      scope: a.scope,
      version: a.model || 'agent',
      description: a.description || '',
      sourcePath: a.path || '',
      enabled: a.enabled !== false,
      tokens: 0,
      tokenShare: 0,
      excluded: false,
      excludedReason: '',
      isSymlink: Boolean(a.isSymlink),
      brokenSymlink: Boolean(a.brokenSymlink),
      promotedToWorkspace: a.scope === 'global' && wsNameSets.agent.has(a.name),
      canView: true,
      canReveal: true,
      canToggle: true,
      canUninstall: true,
      canPromote: a.scope === 'global',
      canMigrateToGlobal: a.scope === 'workspace',
      agent: {
        tools: Array.isArray(a.tools) ? a.tools : [],
        color: a.color || null,
        model: a.model || null
      },
      mcp: null
    });
  }

  for (const h of (grouped.hooks || [])) {
    flat.push({
      id: h.id,
      rawType: 'hook',
      kind: 'hooks',
      name: h.name,
      displayName: h.name,
      scope: h.scope,
      version: h.isFile ? 'file' : 'hook',
      description: Array.isArray(h.events) && h.events.length > 0 ? `监听事件：${h.events.join(', ')}` : '自定义生命周期钩子',
      sourcePath: h.path || '',
      enabled: h.enabled !== false,
      tokens: 0,
      tokenShare: 0,
      excluded: false,
      excludedReason: '',
      isSymlink: false,
      brokenSymlink: false,
      promotedToWorkspace: false,
      canToggle: !h.isFile,
      canUninstall: false,
      canPromote: false,
      canMigrateToGlobal: false,
      mcp: null
    });
  }

  for (const m of (grouped.mcpServers || [])) {
    const tokens = Math.max(0, Math.round(Number(m.estimatedEagerTokens ?? m.estimatedConfigTokens) || 0));
    let backupCount = 0;
    try {
      backupCount = listMcpConfigBackups({
        mcpConfigPath: m.configPath,
        pluginName: m.pluginName,
        scope: m.scope
      }, options).length;
    } catch {}

    const toolsList = Array.isArray(m.toolDetails) ? m.toolDetails.map((t) => ({ ...t })) : [];
    const totalTools = toolsList.length;
    const eagerTools = (m.eagerTools || []).length;
    const lazyTools = Math.max(0, totalTools - eagerTools);
    const displayName = m.pluginName ? `${m.pluginName} · ${m.serverName}` : m.serverName;

    flat.push({
      id: m.id,
      rawType: 'mcp',
      kind: 'mcp',
      name: m.serverName,
      displayName,
      scope: m.scope,
      version: m.transport || 'stdio',
      description: m.command
        ? `${m.command}${m.args?.length ? ` ${m.args.join(' ')}` : ''}`
        : (m.url || (m.pluginName ? `来自插件 ${m.pluginName} 的 MCP Server` : 'MCP Server')),
      sourcePath: m.configPath || '',
      pluginName: m.pluginName || null,
      enabled: m.enabled !== false,
      tokens,
      tokenShare: clampPct((tokens / tokenLimit) * 100),
      excluded: false,
      excludedReason: '',
      isSymlink: false,
      brokenSymlink: false,
      promotedToWorkspace: m.scope === 'global' && wsNameSets.mcp.has(m.serverName),
      workspaceDisabled: m.scope === 'global' && (
        wsDisabledMcps.has(m.serverName)
        || Boolean(m.pluginName && matchesPatternList(m.pluginName, Array.from(wsDisabledPlugins)))
      ),
      canWorkspaceOverride: m.scope === 'global',
      canEdit: true,
      canToggle: true,
      canUninstall: false,
      canPromote: m.scope === 'global',
      canMigrateToGlobal: m.scope === 'workspace' && !m.workspaceOverride,
      mcp: {
        serverName: m.serverName,
        pluginName: m.pluginName || null,
        configPath: m.configPath || '',
        transport: m.transport || 'unknown',
        policy: m.toolLoading || 'lazy',
        totalTools,
        cachedToolCount: Math.max(0, Number(m.cachedToolCount) || 0),
        eagerTools,
        lazyTools,
        excludedTools: [],
        tools: toolsList,
        backupCount,
        estimatedTokens: tokens
      }
    });
  }

  // Compute budget usage & mark excess items/tools when exceeding tokenLimit
  let customUsed = 0;
  let customExcluded = 0;
  let rulesUsed = 0;
  let rulesExcluded = 0;

  for (const item of flat) {
    if (!item.enabled || item.workspaceDisabled) continue;
    if (item.kind === 'agents' || item.kind === 'hooks') continue;
    if (item.kind === 'rules') {
      if (rulesUsed + item.tokens > tokenLimit && item.tokens > 0) {
        item.excluded = true;
        item.excludedReason = `超出 ${tokenLimit.toLocaleString()} Token Rules 预算上限`;
        rulesExcluded += 1;
      }
      rulesUsed += item.tokens;
    } else if (item.kind === 'mcp' && item.mcp) {
      if (item.mcp.policy !== 'lazy') {
        let running = customUsed;
        for (const t of item.mcp.tools) {
          if (!t.eager) continue;
          if (running + t.tokens > tokenLimit) {
            t.excluded = true;
            item.mcp.excludedTools.push(t.name);
          }
          running += t.tokens;
        }
        if (item.mcp.excludedTools.length > 0 || (customUsed + item.tokens > tokenLimit && item.tokens > 0)) {
          item.excluded = true;
          item.excludedReason = `超出 ${tokenLimit.toLocaleString()} Token 上下文上限`;
          customExcluded += Math.max(1, item.mcp.excludedTools.length);
        }
      }
      customUsed += item.tokens;
    } else {
      if (customUsed + item.tokens > tokenLimit && item.tokens > 0) {
        item.excluded = true;
        item.excludedReason = `超出 ${tokenLimit.toLocaleString()} Token 上下文上限`;
        customExcluded += 1;
      }
      customUsed += item.tokens;
    }
  }

  const wsPath = scanResult?.workspace?.root || '';
  const wsName = wsPath ? path.basename(wsPath) : '';

  return {
    ok: true,
    scannedAt: scanResult?.scannedAt || new Date().toISOString(),
    workspace: scanResult?.workspace || { root: null, source: 'none', exists: false, agentsDir: null, agentsExists: false },
    workspacePath: wsPath,
    workspaceName: wsName,
    paths: scanResult?.paths || {},
    summary: scanResult?.summary || {},
    grouped,
    items: flat,
    budgets: {
      customizations: {
        limit: tokenLimit,
        used: customUsed,
        warnThreshold,
        excludedCount: customExcluded
      },
      rules: {
        limit: tokenLimit,
        used: rulesUsed,
        warnThreshold,
        excludedCount: rulesExcluded
      }
    }
  };
}

function writeJsonPreservingMode(targetPath, data, defaultMode = null) {
  let mode = defaultMode;
  try {
    if (fs.existsSync(targetPath)) {
      mode = fs.statSync(targetPath).mode & 0o777;
    }
  } catch {}
  const res = safeWriteJsonSync(targetPath, data);
  if (res.ok && typeof mode === 'number') {
    try { fs.chmodSync(targetPath, mode); } catch {}
  }
  return res;
}

function updateExcludeInManifest(manifestPath, itemName, enabled) {
  return withFileLockSync(manifestPath, () => {
    const existing = readJsonQuiet(manifestPath, {});
    const next = isPlainObj(existing) ? { ...existing } : {};
    const exclude = Array.isArray(next.exclude) ? next.exclude.filter((x) => typeof x === 'string') : [];
    const filtered = exclude.filter((pat) => pat !== itemName);
    if (!enabled) {
      filtered.push(itemName);
    }
    if (filtered.length > 0) {
      next.exclude = filtered;
    } else {
      delete next.exclude;
    }
    const writeRes = safeWriteJsonSync(manifestPath, next);
    if (!writeRes.ok) throw createCodedError('WRITE_FAILED', writeRes.error);
    return { manifestPath, exclude: next.exclude || [] };
  });
}

function resolveMcpTargetPath(params, options = {}) {
  if (typeof params.mcpConfigPath === 'string' && params.mcpConfigPath.trim()) {
    const resolved = path.resolve(params.mcpConfigPath.trim());
    return {
      mcpConfigPath: resolved,
      pluginDir: path.dirname(resolved),
      pluginName: params.pluginName ? assertSafeItemName(params.pluginName, 'pluginName') : null,
      scope: params.scope || 'custom'
    };
  }
  const scope = params.scope || 'global';
  const scopePaths = resolveScopePaths(scope, options);
  if (scope === 'workspace' && !scopePaths.rootDir) {
    throw createCodedError('WORKSPACE_REQUIRED', 'workspaceRoot is required for workspace scope');
  }
  if (params.pluginName) {
    const pluginName = assertSafeItemName(params.pluginName, 'pluginName');
    const pluginDir = assertInsideRoot(scopePaths.pluginsDir, pluginName);
    const preferred = path.join(pluginDir, 'mcp_config.json');
    const fallback = path.join(pluginDir, 'mcp.json');
    const mcpConfigPath = fs.existsSync(preferred) || !fs.existsSync(fallback) ? preferred : fallback;
    return { mcpConfigPath, pluginDir, pluginName, scope };
  }
  return {
    mcpConfigPath: scopePaths.mcpConfigPath,
    pluginDir: null,
    pluginName: null,
    scope
  };
}

function normalizeSingularType(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'plugins' || s === 'plugin') return 'plugin';
  if (s === 'skills' || s === 'skill') return 'skill';
  if (s === 'rules' || s === 'rule') return 'rule';
  if (s === 'agents' || s === 'agent') return 'agent';
  if (s === 'hooks' || s === 'hook') return 'hook';
  if (s === 'mcp' || s === 'mcp_server' || s === 'mcp-server') return 'mcp';
  return s;
}

function detectInstallTypeFromPath(sourcePath) {
  try {
    const st = fs.statSync(sourcePath);
    if (st.isFile()) {
      if (sourcePath.toLowerCase().endsWith('.md')) return 'rule';
      return 'rule';
    }
    if (st.isDirectory()) {
      if (fs.existsSync(path.join(sourcePath, 'SKILL.md'))) return 'skill';
      if (
        fs.existsSync(path.join(sourcePath, 'plugin.json'))
        || fs.existsSync(path.join(sourcePath, 'agy-plugin.json'))
        || fs.existsSync(path.join(sourcePath, '.antigravity-plugin', 'plugin.json'))
        || fs.existsSync(path.join(sourcePath, '.gemini-plugin', 'plugin.json'))
      ) {
        return 'plugin';
      }
      return 'skill';
    }
  } catch {}
  return 'skill';
}

function setCustomizationEnabled(params = {}, options = {}) {
  const type = normalizeSingularType(params.type || params.kind);
  if (!CUSTOMIZATION_TYPES.includes(type)) {
    throw createCodedError('INVALID_TYPE', `Unsupported customization type: ${String(params.type || params.kind)}`);
  }
  const scope = String(params.scope || 'global').trim().toLowerCase();
  if (!CUSTOMIZATION_SCOPES.includes(scope)) {
    throw createCodedError('INVALID_SCOPE', `Unsupported customization scope: ${String(params.scope)}`);
  }
  if (typeof params.enabled !== 'boolean') {
    throw createCodedError('INVALID_ENABLED', 'enabled must be a boolean');
  }
  const enabled = params.enabled;
  const scopePaths = resolveScopePaths(scope, { ...options, workspaceRoot: params.workspaceRoot || params.workspacePath || options.workspaceRoot });
  if (scope === 'workspace' && !scopePaths.workspaceRoot) {
    throw createCodedError('WORKSPACE_REQUIRED', 'workspaceRoot is required for workspace scope');
  }

  if (type === 'mcp') {
    const serverName = assertSafeItemName(params.serverName || params.name, 'serverName');
    const target = resolveMcpTargetPath({ ...params, scope }, { ...options, workspaceRoot: scopePaths.workspaceRoot });
    if (!fs.existsSync(target.mcpConfigPath)) {
      return { ok: false, code: 'NOT_FOUND', error: `mcp_config.json not found: ${target.mcpConfigPath}` };
    }
    return withFileLockSync(target.mcpConfigPath, () => {
      const cfg = readJsonQuiet(target.mcpConfigPath, null);
      if (!isPlainObj(cfg) || !isPlainObj(cfg.mcpServers) || !isPlainObj(cfg.mcpServers[serverName])) {
        return { ok: false, code: 'NOT_FOUND', error: `MCP server not found: ${serverName}` };
      }
      cfg.mcpServers[serverName] = {
        ...cfg.mcpServers[serverName],
        disabled: !enabled
      };
      const wr = writeJsonPreservingMode(target.mcpConfigPath, cfg);
      if (!wr.ok) throw createCodedError('WRITE_FAILED', wr.error);
      return {
        ok: true,
        type,
        scope,
        name: serverName,
        pluginName: target.pluginName,
        enabled,
        configPath: target.mcpConfigPath,
        updatedAt: new Date().toISOString()
      };
    });
  }

  const safeName = assertSafeItemName(params.name, `${type} name`);

  if (type === 'hook') {
    if (!fs.existsSync(scopePaths.hooksFile)) {
      return { ok: false, code: 'NOT_FOUND', error: `hooks.json not found: ${scopePaths.hooksFile}` };
    }
    return withFileLockSync(scopePaths.hooksFile, () => {
      const hooksCfg = readJsonQuiet(scopePaths.hooksFile, null);
      if (!isPlainObj(hooksCfg)) {
        return { ok: false, code: 'INVALID_CONFIG', error: `Invalid hooks.json: ${scopePaths.hooksFile}` };
      }
      const container = isPlainObj(hooksCfg.hooks) && !('enabled' in hooksCfg) ? hooksCfg.hooks : hooksCfg;
      if (!isPlainObj(container[safeName])) {
        return { ok: false, code: 'NOT_FOUND', error: `Hook not found: ${safeName}` };
      }
      container[safeName] = { ...container[safeName], enabled };
      const wr = writeJsonPreservingMode(scopePaths.hooksFile, hooksCfg);
      if (!wr.ok) throw createCodedError('WRITE_FAILED', wr.error);
      return {
        ok: true,
        type,
        scope,
        name: safeName,
        enabled,
        configPath: scopePaths.hooksFile,
        updatedAt: new Date().toISOString()
      };
    });
  }

  const bucketMap = { plugin: 'plugins', skill: 'skills', rule: 'rules', agent: 'agents' };
  const manifestMap = {
    plugin: scopePaths.pluginsJsonPath,
    skill: scopePaths.skillsJsonPath,
    rule: scopePaths.rulesJsonPath,
    agent: null
  };
  const bucket = bucketMap[type];
  const manifestPath = manifestMap[type];

  const writeToManifestOnly = params.targetManifest === 'skills.json'
    || params.targetManifest === 'plugins.json'
    || params.targetManifest === 'rules.json';

  let manifestSync = null;
  if (manifestPath && (writeToManifestOnly || fs.existsSync(manifestPath))) {
    manifestSync = updateExcludeInManifest(manifestPath, safeName, enabled);
  }

  if (writeToManifestOnly) {
    return {
      ok: true,
      type,
      scope,
      name: safeName,
      enabled,
      configPath: manifestPath,
      manifestSync,
      updatedAt: new Date().toISOString()
    };
  }

  return withFileLockSync(scopePaths.configJsonPath, () => {
    const cfg = readJsonQuiet(scopePaths.configJsonPath, {}) || {};
    const nextCfg = isPlainObj(cfg) ? { ...cfg } : {};
    const currentBucket = isPlainObj(nextCfg[bucket]) ? { ...nextCfg[bucket] } : {};
    const existingEntry = isPlainObj(currentBucket[safeName]) ? { ...currentBucket[safeName] } : {};
    currentBucket[safeName] = { ...existingEntry, enabled };
    nextCfg[bucket] = currentBucket;

    const wr = writeJsonPreservingMode(
      scopePaths.configJsonPath,
      nextCfg,
      scope === 'global' ? 0o600 : null
    );
    if (!wr.ok) throw createCodedError('WRITE_FAILED', wr.error);
    return {
      ok: true,
      type,
      scope,
      name: safeName,
      enabled,
      configPath: scopePaths.configJsonPath,
      manifestSync,
      updatedAt: new Date().toISOString()
    };
  });
}

function removeTargetPathSafe(targetPath) {
  const lst = fs.lstatSync(targetPath);
  if (lst.isSymbolicLink() || lst.isFile()) {
    fs.unlinkSync(targetPath);
    return { wasSymlink: lst.isSymbolicLink() };
  }
  fs.rmSync(targetPath, { recursive: true, force: true });
  return { wasSymlink: false };
}

function getTypeDir(scopePaths, type) {
  if (type === 'plugin') return scopePaths.pluginsDir;
  if (type === 'skill') return scopePaths.skillsDir;
  if (type === 'rule') return scopePaths.rulesDir;
  if (type === 'agent') return scopePaths.agentsDir;
  throw createCodedError('INVALID_TYPE', `Install/uninstall/migrate does not support type: ${type}`);
}

function copyOrLinkAsset({ sourcePath, targetPath, mode, isDir }) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  if (mode === 'symlink') {
    const linkType = isDir ? (process.platform === 'win32' ? 'junction' : 'dir') : 'file';
    fs.symlinkSync(sourcePath, targetPath, linkType);
    return;
  }
  if (isDir) {
    fs.cpSync(sourcePath, targetPath, { recursive: true, dereference: true });
  } else {
    fs.copyFileSync(sourcePath, targetPath);
  }
}

function installCustomization(params = {}, options = {}) {
  const rawSource = String(params.sourcePath || params.source || '').trim();
  if (!rawSource) {
    throw createCodedError('SOURCE_REQUIRED', 'sourcePath is required');
  }
  const sourcePath = path.resolve(rawSource.replace(/^local:/i, ''));
  if (!fs.existsSync(sourcePath)) {
    return { ok: false, code: 'SOURCE_NOT_FOUND', error: `Source path does not exist: ${sourcePath}` };
  }

  const rawType = String(params.type || params.kind || 'auto').trim().toLowerCase();
  const type = rawType === 'auto' ? detectInstallTypeFromPath(sourcePath) : normalizeSingularType(rawType);
  if (!['plugin', 'skill', 'rule'].includes(type)) {
    throw createCodedError('INVALID_TYPE', `Unsupported install type: ${String(params.type || params.kind)}`);
  }

  const scope = String(params.scope || 'global').trim().toLowerCase();
  if (!CUSTOMIZATION_SCOPES.includes(scope)) {
    throw createCodedError('INVALID_SCOPE', `Unsupported customization scope: ${String(params.scope)}`);
  }

  let mode = String(params.mode || '').trim().toLowerCase();
  if (!mode || mode === 'local') {
    mode = params.copy === false ? 'symlink' : 'copy';
  }
  if (!['copy', 'symlink'].includes(mode)) {
    throw createCodedError('INVALID_MODE', `Unsupported install mode: ${mode}`);
  }

  const srcStat = fs.statSync(sourcePath);
  const isDir = srcStat.isDirectory();
  if ((type === 'plugin' || type === 'skill') && !isDir) {
    throw createCodedError('INVALID_SOURCE', `${type} sourcePath must be a directory: ${sourcePath}`);
  }

  const scopePaths = resolveScopePaths(scope, { ...options, workspaceRoot: params.workspaceRoot || params.workspacePath || options.workspaceRoot });
  if (scope === 'workspace' && !scopePaths.workspaceRoot) {
    throw createCodedError('WORKSPACE_REQUIRED', 'workspaceRoot is required for workspace scope');
  }
  const typeDir = getTypeDir(scopePaths, type);
  const safeName = assertSafeItemName(params.name || path.basename(sourcePath), `${type} name`);
  const targetPath = assertInsideRoot(typeDir, safeName);

  let exists = false;
  try {
    fs.lstatSync(targetPath);
    exists = true;
  } catch {}

  if (exists) {
    if (!params.overwrite) {
      return { ok: false, code: 'ALREADY_EXISTS', error: `${type} already exists at ${targetPath}`, targetPath };
    }
    removeTargetPathSafe(targetPath);
  }

  const effectiveSource = mode === 'copy' ? fs.realpathSync(sourcePath) : sourcePath;
  copyOrLinkAsset({ sourcePath: effectiveSource, targetPath, mode, isDir });

  let enabledResult = null;
  if (typeof params.enabled === 'boolean') {
    enabledResult = setCustomizationEnabled(
      { type, name: safeName, scope, enabled: params.enabled, workspaceRoot: scopePaths.workspaceRoot },
      options
    );
  }

  return {
    ok: true,
    type,
    name: safeName,
    scope,
    mode,
    sourcePath: effectiveSource,
    targetPath,
    ...(enabledResult ? { configUpdate: enabledResult } : {})
  };
}

function cleanupConfigForRemovedItem(scopePaths, type, safeName) {
  const bucketMap = { plugin: 'plugins', skill: 'skills', rule: 'rules', agent: 'agents' };
  const bucket = bucketMap[type];
  if (bucket && scopePaths.configJsonPath && fs.existsSync(scopePaths.configJsonPath)) {
    withFileLockSync(scopePaths.configJsonPath, () => {
      const cfg = readJsonQuiet(scopePaths.configJsonPath, null);
      if (isPlainObj(cfg) && isPlainObj(cfg[bucket]) && Object.prototype.hasOwnProperty.call(cfg[bucket], safeName)) {
        delete cfg[bucket][safeName];
        writeJsonPreservingMode(scopePaths.configJsonPath, cfg, scopePaths.scope === 'global' ? 0o600 : null);
      }
    });
  }
  const manifestPath = type === 'plugin'
    ? scopePaths.pluginsJsonPath
    : (type === 'skill' ? scopePaths.skillsJsonPath : scopePaths.rulesJsonPath);
  if (manifestPath && fs.existsSync(manifestPath)) {
    updateExcludeInManifest(manifestPath, safeName, true);
  }
}

function uninstallCustomization(params = {}, options = {}) {
  const type = normalizeSingularType(params.type || params.kind);
  if (!['plugin', 'skill', 'rule', 'agent'].includes(type)) {
    throw createCodedError('INVALID_TYPE', `Unsupported uninstall type: ${String(params.type || params.kind)}`);
  }
  const scope = String(params.scope || 'global').trim().toLowerCase();
  if (!CUSTOMIZATION_SCOPES.includes(scope)) {
    throw createCodedError('INVALID_SCOPE', `Unsupported customization scope: ${String(params.scope)}`);
  }
  const safeName = assertSafeItemName(params.name, `${type} name`);
  const scopePaths = resolveScopePaths(scope, { ...options, workspaceRoot: params.workspaceRoot || params.workspacePath || options.workspaceRoot });
  if (scope === 'workspace' && !scopePaths.workspaceRoot) {
    throw createCodedError('WORKSPACE_REQUIRED', 'workspaceRoot is required for workspace scope');
  }
  const typeDir = getTypeDir(scopePaths, type);
  const targetPath = assertInsideRoot(typeDir, safeName);

  let exists = false;
  try {
    fs.lstatSync(targetPath);
    exists = true;
  } catch {}
  if (!exists) {
    return { ok: false, code: 'NOT_FOUND', error: `${type} not found: ${targetPath}` };
  }

  const { wasSymlink } = removeTargetPathSafe(targetPath);
  if (params.cleanConfig !== false) {
    cleanupConfigForRemovedItem(scopePaths, type, safeName);
  }

  return {
    ok: true,
    type,
    name: safeName,
    scope,
    removedPath: targetPath,
    wasSymlink
  };
}

function migrateCustomizationToWorkspace(params = {}, options = {}) {
  const type = normalizeSingularType(params.type || params.kind);
  if (!['plugin', 'skill', 'rule', 'agent', 'mcp'].includes(type)) {
    throw createCodedError('INVALID_TYPE', `Unsupported migration type: ${String(params.type || params.kind)}`);
  }
  const direction = (params.direction === 'to-global' || params.toScope === 'global') ? 'to-global' : 'to-workspace';
  const fromScope = direction === 'to-workspace' ? 'global' : 'workspace';
  const toScope = direction === 'to-workspace' ? 'workspace' : 'global';

  const wsRoot = params.workspaceRoot || params.workspacePath || options.workspaceRoot || options.fallbackWorkspaceRoot;
  if (!wsRoot) {
    throw createCodedError('WORKSPACE_REQUIRED', 'workspaceRoot is required for migration');
  }
  const resolvedWsRoot = path.resolve(String(wsRoot));
  if (!fs.existsSync(resolvedWsRoot) || !fs.statSync(resolvedWsRoot).isDirectory()) {
    return { ok: false, code: 'WORKSPACE_NOT_FOUND', error: `Workspace directory does not exist: ${resolvedWsRoot}` };
  }

  if (type === 'mcp') {
    const serverName = assertSafeItemName(params.serverName || params.name, 'serverName');
    const srcTarget = resolveMcpTargetPath(
      { ...params, scope: fromScope, serverName },
      { ...options, workspaceRoot: resolvedWsRoot }
    );
    if (!fs.existsSync(srcTarget.mcpConfigPath)) {
      return { ok: false, code: 'SOURCE_NOT_FOUND', error: `Source mcp_config.json not found: ${srcTarget.mcpConfigPath}` };
    }
    const srcCfg = readJsonQuiet(srcTarget.mcpConfigPath, null);
    if (!isPlainObj(srcCfg) || !isPlainObj(srcCfg.mcpServers) || !isPlainObj(srcCfg.mcpServers[serverName])) {
      return { ok: false, code: 'SOURCE_NOT_FOUND', error: `Source MCP server not found: ${serverName}` };
    }
    const clonedServer = JSON.parse(JSON.stringify(srcCfg.mcpServers[serverName]));
    delete clonedServer.workspaceOverride;

    const dstPaths = resolveScopePaths(toScope, { ...options, workspaceRoot: resolvedWsRoot });
    const dstConfigPath = dstPaths.mcpConfigPath;
    const dstTarget = { mcpConfigPath: dstConfigPath, pluginDir: null, pluginName: null, scope: toScope };
    if (fs.existsSync(dstConfigPath)) {
      backupMcpConfig(dstTarget, `migrate:${direction}`, options);
    }

    return withFileLockSync(dstConfigPath, () => {
      const existingCfg = readJsonQuiet(dstConfigPath, {}) || {};
      const nextCfg = isPlainObj(existingCfg) ? { ...existingCfg } : {};
      const servers = isPlainObj(nextCfg.mcpServers) ? { ...nextCfg.mcpServers } : {};
      const existingTargetSrv = servers[serverName];
      const isStubOnly = isPlainObj(existingTargetSrv) && existingTargetSrv.workspaceOverride === true && !existingTargetSrv.command && !existingTargetSrv.url && !existingTargetSrv.serverUrl;
      if (isPlainObj(existingTargetSrv) && !isStubOnly && !params.overwrite) {
        return { ok: false, code: 'ALREADY_EXISTS', error: `MCP server already exists in ${toScope}: ${serverName}` };
      }
      servers[serverName] = clonedServer;
      nextCfg.mcpServers = servers;
      const wr = writeJsonPreservingMode(dstConfigPath, nextCfg);
      if (!wr.ok) throw createCodedError('WRITE_FAILED', wr.error);

      let disabledGlobal = false;
      if (direction === 'to-workspace' && params.disableGlobal === true) {
        setCustomizationEnabled({ ...params, type: 'mcp', serverName, scope: 'global', enabled: false }, options);
        disabledGlobal = true;
      }
      return {
        ok: true,
        type: 'mcp',
        name: serverName,
        direction,
        fromScope,
        toScope,
        mode: 'copy',
        sourcePath: srcTarget.mcpConfigPath,
        targetPath: dstConfigPath,
        disabledGlobal
      };
    });
  }

  const safeName = assertSafeItemName(params.name, `${type} name`);
  const mode = String(params.mode || 'copy').trim().toLowerCase();
  if (!['copy', 'symlink'].includes(mode)) {
    throw createCodedError('INVALID_MODE', `Unsupported migration mode: ${mode}`);
  }

  const srcPaths = resolveScopePaths(fromScope, { ...options, workspaceRoot: resolvedWsRoot });
  const srcTypeDir = getTypeDir(srcPaths, type);
  const srcPath = assertInsideRoot(srcTypeDir, safeName);
  if (!fs.existsSync(srcPath)) {
    return { ok: false, code: 'SOURCE_NOT_FOUND', error: `Source ${type} not found in ${fromScope}: ${srcPath}` };
  }

  const installRes = installCustomization({
    type,
    name: safeName,
    sourcePath: srcPath,
    scope: toScope,
    mode,
    overwrite: Boolean(params.overwrite),
    workspaceRoot: resolvedWsRoot
  }, options);

  if (!installRes.ok) return installRes;

  let disabledGlobal = false;
  if (direction === 'to-workspace' && params.disableGlobal === true) {
    setCustomizationEnabled({ type, name: safeName, scope: 'global', enabled: false }, options);
    disabledGlobal = true;
  }

  return {
    ok: true,
    type,
    name: safeName,
    direction,
    fromScope,
    toScope,
    mode,
    sourcePath: /** @type {any} */ (installRes).sourcePath,
    targetPath: installRes.targetPath,
    disabledGlobal
  };
}

function setWorkspaceOverride(params = {}, options = {}) {
  const type = normalizeSingularType(params.type || params.kind);
  if (!['plugin', 'skill', 'mcp'].includes(type)) {
    throw createCodedError('INVALID_TYPE', `Workspace override only supports plugin, skill and mcp, got: ${String(params.type || params.kind)}`);
  }
  const disabled = Boolean(params.disabled);
  const wsRoot = params.workspaceRoot || params.workspacePath || options.workspaceRoot || options.fallbackWorkspaceRoot;
  if (!wsRoot) {
    throw createCodedError('WORKSPACE_REQUIRED', 'workspaceRoot is required for workspace override');
  }
  const resolvedWsRoot = path.resolve(String(wsRoot));
  if (!fs.existsSync(resolvedWsRoot) || !fs.statSync(resolvedWsRoot).isDirectory()) {
    return { ok: false, code: 'WORKSPACE_NOT_FOUND', error: `Workspace directory does not exist: ${resolvedWsRoot}` };
  }
  const wsPaths = resolveScopePaths('workspace', { ...options, workspaceRoot: resolvedWsRoot });

  if (type === 'plugin' || type === 'skill') {
    const isPlugin = type === 'plugin';
    const safeName = assertSafeItemName(params.name, `${type} name`);
    const manifestPath = isPlugin ? wsPaths.pluginsJsonPath : wsPaths.skillsJsonPath;
    const bucketKey = isPlugin ? 'plugins' : 'skills';
    const manifestSync = updateExcludeInManifest(manifestPath, safeName, !disabled);
    withFileLockSync(wsPaths.configJsonPath, () => {
      const cfg = readJsonQuiet(wsPaths.configJsonPath, {}) || {};
      const nextCfg = isPlainObj(cfg) ? { ...cfg } : {};
      const bucket = isPlainObj(nextCfg[bucketKey]) ? { ...nextCfg[bucketKey] } : {};
      if (disabled) {
        bucket[safeName] = { ...(isPlainObj(bucket[safeName]) ? bucket[safeName] : {}), enabled: false };
      } else {
        delete bucket[safeName];
      }
      if (Object.keys(bucket).length > 0) nextCfg[bucketKey] = bucket;
      else delete nextCfg[bucketKey];
      const wr = writeJsonPreservingMode(wsPaths.configJsonPath, nextCfg);
      if (!wr.ok) throw createCodedError('WRITE_FAILED', wr.error);
    });
    return {
      ok: true,
      type,
      name: safeName,
      workspaceDisabled: disabled,
      manifestPath,
      configPath: wsPaths.configJsonPath,
      manifestSync
    };
  }

  const serverName = assertSafeItemName(params.serverName || params.name, 'serverName');
  const mcpPath = wsPaths.mcpConfigPath;
  if (fs.existsSync(mcpPath)) {
    backupMcpConfig({ mcpConfigPath: mcpPath, pluginDir: null, pluginName: null, scope: 'workspace' }, `ws-override:${disabled ? 'disable' : 'enable'}`, options);
  }
  withFileLockSync(mcpPath, () => {
    const cfg = readJsonQuiet(mcpPath, {}) || {};
    const nextCfg = isPlainObj(cfg) ? { ...cfg } : {};
    const servers = isPlainObj(nextCfg.mcpServers) ? { ...nextCfg.mcpServers } : {};
    const cur = isPlainObj(servers[serverName]) ? { ...servers[serverName] } : null;
    if (disabled) {
      if (cur && (cur.command || cur.url || cur.serverUrl)) {
        servers[serverName] = { ...cur, disabled: true };
      } else {
        servers[serverName] = { disabled: true, workspaceOverride: true };
      }
    } else if (cur) {
      const isStubOnly = cur.workspaceOverride === true && !cur.command && !cur.url && !cur.serverUrl;
      if (isStubOnly) {
        delete servers[serverName];
      } else {
        servers[serverName] = { ...cur, disabled: false };
      }
    }
    nextCfg.mcpServers = servers;
    const wr = writeJsonPreservingMode(mcpPath, nextCfg);
    if (!wr.ok) throw createCodedError('WRITE_FAILED', wr.error);
  });

  withFileLockSync(wsPaths.configJsonPath, () => {
    const cfg = readJsonQuiet(wsPaths.configJsonPath, {}) || {};
    const nextCfg = isPlainObj(cfg) ? { ...cfg } : {};
    const overrides = isPlainObj(nextCfg.workspaceOverrides) ? { ...nextCfg.workspaceOverrides } : {};
    const mcpOv = isPlainObj(overrides.mcp) ? { ...overrides.mcp } : {};
    if (disabled) {
      mcpOv[serverName] = { disabled: true, updatedAt: new Date().toISOString() };
    } else {
      delete mcpOv[serverName];
    }
    if (Object.keys(mcpOv).length > 0) overrides.mcp = mcpOv;
    else delete overrides.mcp;
    if (Object.keys(overrides).length > 0) nextCfg.workspaceOverrides = overrides;
    else delete nextCfg.workspaceOverrides;
    const wr = writeJsonPreservingMode(wsPaths.configJsonPath, nextCfg);
    if (!wr.ok) throw createCodedError('WRITE_FAILED', wr.error);
  });

  return {
    ok: true,
    type: 'mcp',
    name: serverName,
    workspaceDisabled: disabled,
    mcpConfigPath: mcpPath,
    configPath: wsPaths.configJsonPath
  };
}

function readMcpServerConfig(params = {}, options = {}) {
  const serverName = assertSafeItemName(params.serverName || params.name, 'serverName');
  const target = resolveMcpTargetPath(params, options);
  if (!fs.existsSync(target.mcpConfigPath)) {
    return { ok: false, code: 'NOT_FOUND', error: `mcp_config.json not found: ${target.mcpConfigPath}` };
  }
  const cfg = readJsonQuiet(target.mcpConfigPath, null);
  if (!isPlainObj(cfg) || !isPlainObj(cfg.mcpServers) || !isPlainObj(cfg.mcpServers[serverName])) {
    return { ok: false, code: 'NOT_FOUND', error: `MCP server not found: ${serverName}` };
  }
  const cachedTools = discoverCachedMcpTools(serverName, target.pluginName, options).map((t) => t.name);
  return {
    ok: true,
    serverName,
    scope: target.scope,
    pluginName: target.pluginName,
    mcpConfigPath: target.mcpConfigPath,
    config: JSON.parse(JSON.stringify(cfg.mcpServers[serverName])),
    cachedTools
  };
}

function saveMcpServerConfig(params = {}, options = {}) {
  const serverName = assertSafeItemName(params.serverName || params.name, 'serverName');
  const nextServerName = params.nextServerName
    ? assertSafeItemName(params.nextServerName, 'nextServerName')
    : serverName;
  const rawConfig = params.config;
  if (!isPlainObj(rawConfig)) {
    return { ok: false, code: 'INVALID_CONFIG', error: 'MCP server config must be a JSON object' };
  }
  const hasTransport = Boolean(
    (typeof rawConfig.command === 'string' && rawConfig.command.trim())
    || (typeof rawConfig.url === 'string' && rawConfig.url.trim())
    || (typeof rawConfig.serverUrl === 'string' && rawConfig.serverUrl.trim())
  );
  if (!hasTransport && rawConfig.disabled !== true) {
    return { ok: false, code: 'INVALID_CONFIG', error: 'MCP config must specify either command (stdio) or url/serverUrl (HTTP)' };
  }

  const target = resolveMcpTargetPath(params, options);
  const backup = params.skipBackup === true || !fs.existsSync(target.mcpConfigPath)
    ? null
    : backupMcpConfig(target, 'mcp-edit', options);

  return withFileLockSync(target.mcpConfigPath, () => {
    const existingCfg = fs.existsSync(target.mcpConfigPath) ? readJsonQuiet(target.mcpConfigPath, null) : { mcpServers: {} };
    if (!isPlainObj(existingCfg)) {
      return { ok: false, code: 'INVALID_CONFIG', error: `Invalid mcp_config.json: ${target.mcpConfigPath}` };
    }
    const nextCfg = { ...existingCfg };
    const servers = isPlainObj(nextCfg.mcpServers) ? { ...nextCfg.mcpServers } : {};
    if (nextServerName !== serverName && isPlainObj(servers[nextServerName])) {
      return { ok: false, code: 'ALREADY_EXISTS', error: `MCP server already exists: ${nextServerName}` };
    }
    if (nextServerName !== serverName) {
      delete servers[serverName];
    }
    servers[nextServerName] = JSON.parse(JSON.stringify(rawConfig));
    nextCfg.mcpServers = servers;

    const wr = writeJsonPreservingMode(target.mcpConfigPath, nextCfg);
    if (!wr.ok) throw createCodedError('WRITE_FAILED', wr.error);

    return {
      ok: true,
      serverName: nextServerName,
      previousServerName: serverName !== nextServerName ? serverName : null,
      scope: target.scope,
      pluginName: target.pluginName,
      mcpConfigPath: target.mcpConfigPath,
      backup,
      config: servers[nextServerName],
      updatedAt: new Date().toISOString()
    };
  });
}

function collectAllowedAssetRoots(options = {}) {
  const roots = [];
  const globalPaths = resolveScopePaths('global', options);
  for (const r of [globalPaths.rootDir, globalPaths.pluginsDir]) {
    if (r) roots.push(path.resolve(r));
  }
  const wsRoot = options.workspaceRoot || options.workspacePath || options.fallbackWorkspaceRoot;
  if (wsRoot) {
    roots.push(path.resolve(String(wsRoot)));
  }
  return Array.from(new Set(roots));
}

function assertAllowedAssetPath(rawPath, options = {}) {
  const target = path.resolve(String(rawPath || '').trim());
  const roots = collectAllowedAssetRoots(options);
  const inside = roots.some((rootAbs) => {
    const prefix = rootAbs.endsWith(path.sep) ? rootAbs : `${rootAbs}${path.sep}`;
    return target === rootAbs || target.startsWith(prefix);
  });
  if (!inside) {
    throw createCodedError('UNSAFE_PATH', `Path is outside allowed customization roots: ${target}`, 403);
  }
  return target;
}

function readCustomizationContent(params = {}, options = {}) {
  const rawPath = String(params.sourcePath || params.path || '').trim();
  if (!rawPath) {
    return { ok: false, code: 'PATH_REQUIRED', error: 'sourcePath is required' };
  }
  const safePath = assertAllowedAssetPath(rawPath, options);
  if (!fs.existsSync(safePath)) {
    return { ok: false, code: 'NOT_FOUND', error: `Path does not exist: ${safePath}` };
  }
  const st = fs.statSync(safePath);
  let filePath = safePath;
  let dirPath = st.isDirectory() ? safePath : path.dirname(safePath);
  const files = [];

  if (st.isDirectory()) {
    const skillMd = path.join(safePath, 'SKILL.md');
    const pluginJson = path.join(safePath, 'plugin.json');
    const readmeMd = path.join(safePath, 'README.md');
    if (fs.existsSync(skillMd) && fs.statSync(skillMd).isFile()) {
      filePath = skillMd;
    } else if (fs.existsSync(pluginJson) && fs.statSync(pluginJson).isFile()) {
      filePath = pluginJson;
    } else if (fs.existsSync(readmeMd) && fs.statSync(readmeMd).isFile()) {
      filePath = readmeMd;
    } else {
      filePath = null;
    }

    const walkList = (curDir, relPrefix, depth) => {
      if (files.length >= 50 || depth > 2) return;
      let ents = [];
      try { ents = fs.readdirSync(curDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)); } catch { return; }
      for (const ent of ents) {
        if (files.length >= 50) break;
        if (ent.name.startsWith('.') || ent.name === 'node_modules') continue;
        const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
        files.push({ path: rel, isDir: ent.isDirectory() });
        if (ent.isDirectory()) walkList(path.join(curDir, ent.name), rel, depth + 1);
      }
    };
    walkList(safePath, '', 0);
  }

  let content = '';
  let truncated = false;
  let bytes = 0;
  let frontmatter = {};
  if (filePath && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    const fStat = fs.statSync(filePath);
    bytes = fStat.size;
    if (bytes > MAX_CONTENT_READ_BYTES) {
      const fd = fs.openSync(filePath, 'r');
      try {
        const buf = Buffer.alloc(MAX_CONTENT_READ_BYTES);
        const readLen = fs.readSync(fd, buf, 0, MAX_CONTENT_READ_BYTES, 0);
        content = buf.toString('utf8', 0, readLen);
      } finally {
        fs.closeSync(fd);
      }
      truncated = true;
    } else {
      content = fs.readFileSync(filePath, 'utf8');
    }
    if (filePath.toLowerCase().endsWith('.md')) {
      frontmatter = parseFrontmatter(content).data || {};
    }
  }

  return {
    ok: true,
    sourcePath: safePath,
    filePath,
    dirPath,
    isDirectory: st.isDirectory(),
    bytes,
    lines: content ? content.split(/\r?\n/).length : 0,
    truncated,
    frontmatter,
    files,
    content
  };
}

function revealCustomizationPath(params = {}, options = {}) {
  const rawPath = String(params.sourcePath || params.path || '').trim();
  if (!rawPath) {
    return { ok: false, code: 'PATH_REQUIRED', error: 'sourcePath is required' };
  }
  const safePath = assertAllowedAssetPath(rawPath, options);
  if (!fs.existsSync(safePath)) {
    return { ok: false, code: 'NOT_FOUND', error: `Path does not exist: ${safePath}` };
  }
  const st = fs.statSync(safePath);
  const platform = options.platform || process.platform;
  let cmd;
  let args;
  if (platform === 'darwin') {
    cmd = 'open';
    args = st.isDirectory() ? [safePath] : ['-R', safePath];
  } else if (platform === 'win32') {
    cmd = 'explorer.exe';
    args = st.isDirectory() ? [safePath] : [`/select,${safePath}`];
  } else {
    cmd = 'xdg-open';
    args = [st.isDirectory() ? safePath : path.dirname(safePath)];
  }

  if (options.dryRun === true || (isTestMode() && typeof options.spawnFn !== 'function')) {
    return { ok: true, revealed: true, dryRun: true, path: safePath, command: cmd, args };
  }

  try {
    const spawner = typeof options.spawnFn === 'function' ? options.spawnFn : spawn;
    const child = spawner(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true });
    if (typeof child?.unref === 'function') child.unref();
    return { ok: true, revealed: true, path: safePath, command: cmd, args };
  } catch (err) {
    return { ok: false, code: 'REVEAL_FAILED', error: err?.message || String(err) };
  }
}

function getMcpBackupsDir(targetKey, options = {}) {
  const safeKey = String(targetKey || 'default').replace(/[^a-zA-Z0-9._-]/g, '_');
  return path.join(resolveStateDir(options), 'mcp-backups', safeKey);
}

function computeMcpBackupTargetKey(target) {
  const hash = crypto.createHash('sha1').update(path.resolve(target.mcpConfigPath)).digest('hex').slice(0, 10);
  const label = target.pluginName ? `plugin-${target.pluginName}` : `${target.scope}-root`;
  return `${label}-${hash}`;
}

function pruneMcpBackups(backupRoot, maxKeep = MAX_MCP_BACKUPS) {
  if (!fs.existsSync(backupRoot)) return;
  const entries = [];
  for (const ent of fs.readdirSync(backupRoot, { withFileTypes: true })) {
    if (!ent.isDirectory()) continue;
    const dirPath = path.join(backupRoot, ent.name);
    let createdAtMs = 0;
    try {
      const meta = readJsonQuiet(path.join(dirPath, 'meta.json'), null);
      createdAtMs = Date.parse(meta?.createdAt || '') || fs.statSync(dirPath).mtimeMs || 0;
    } catch {}
    entries.push({ name: ent.name, dirPath, createdAtMs });
  }
  entries.sort((a, b) => (b.createdAtMs !== a.createdAtMs ? b.createdAtMs - a.createdAtMs : b.name.localeCompare(a.name)));
  for (let i = maxKeep; i < entries.length; i += 1) {
    try { fs.rmSync(entries[i].dirPath, { recursive: true, force: true }); } catch {}
  }
}

function backupMcpConfig(target, reason, options = {}) {
  const targetKey = computeMcpBackupTargetKey(target);
  const backupRoot = getMcpBackupsDir(targetKey, options);
  const existed = fs.existsSync(target.mcpConfigPath);
  const now = new Date();
  const backupId = `${now.toISOString().replace(/[:.]/g, '-')}-${crypto.randomBytes(3).toString('hex')}`;
  const backupDir = path.join(backupRoot, backupId);
  fs.mkdirSync(backupDir, { recursive: true });
  if (existed) {
    fs.copyFileSync(target.mcpConfigPath, path.join(backupDir, 'mcp_config.json'));
  }
  const meta = {
    schemaVersion: 1,
    backupId,
    targetKey,
    mcpConfigPath: target.mcpConfigPath,
    pluginName: target.pluginName || null,
    scope: target.scope,
    existedBefore: existed,
    reason: String(reason || 'mcp-policy'),
    createdAt: now.toISOString()
  };
  safeWriteJsonSync(path.join(backupDir, 'meta.json'), meta);
  pruneMcpBackups(backupRoot);
  return meta;
}

function listMcpConfigBackups(params = {}, options = {}) {
  const target = resolveMcpTargetPath(params, options);
  const targetKey = computeMcpBackupTargetKey(target);
  const backupRoot = getMcpBackupsDir(targetKey, options);
  if (!fs.existsSync(backupRoot)) return [];
  const list = [];
  for (const ent of fs.readdirSync(backupRoot, { withFileTypes: true })) {
    if (!ent.isDirectory()) continue;
    const meta = readJsonQuiet(path.join(backupRoot, ent.name, 'meta.json'), null);
    if (isPlainObj(meta)) list.push(meta);
  }
  list.sort((a, b) => (Date.parse(b.createdAt || '') || 0) - (Date.parse(a.createdAt || '') || 0));
  return list;
}

function rollbackMcpConfig(params = {}, options = {}) {
  const target = resolveMcpTargetPath(params, options);
  const targetKey = computeMcpBackupTargetKey(target);
  const backupRoot = getMcpBackupsDir(targetKey, options);
  const backups = listMcpConfigBackups(params, options);
  const chosen = params.backupId
    ? backups.find((b) => b.backupId === params.backupId)
    : backups[0];
  if (!chosen) {
    return { ok: false, code: 'NO_BACKUP', error: 'No MCP config backup available for rollback' };
  }

  return withFileLockSync(target.mcpConfigPath, () => {
    const backupFile = path.join(backupRoot, chosen.backupId, 'mcp_config.json');
    if (chosen.existedBefore && fs.existsSync(backupFile)) {
      const content = JSON.parse(fs.readFileSync(backupFile, 'utf8'));
      const wr = writeJsonPreservingMode(target.mcpConfigPath, content);
      if (!wr.ok) throw createCodedError('WRITE_FAILED', wr.error);
    } else if (!chosen.existedBefore && fs.existsSync(target.mcpConfigPath)) {
      fs.unlinkSync(target.mcpConfigPath);
    }
    try { fs.rmSync(path.join(backupRoot, chosen.backupId), { recursive: true, force: true }); } catch {}
    return {
      ok: true,
      rolledBack: true,
      backupId: chosen.backupId,
      mcpConfigPath: target.mcpConfigPath,
      existedBefore: Boolean(chosen.existedBefore)
    };
  });
}

function expandPluginRootInValue(value, pluginDir) {
  if (!pluginDir || typeof value !== 'string') return value;
  return value.replace(/\$\{PLUGIN_ROOT\}|\$PLUGIN_ROOT/g, pluginDir);
}

async function probeHttpMcpServerTools(serverDef, options = {}) {
  const endpoint = String(serverDef?.url || serverDef?.serverUrl || '').trim();
  if (!endpoint || typeof fetch !== 'function') {
    return { ok: false, error: 'HTTP MCP probe unavailable', tools: [] };
  }
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 4000;
  const baseHeaders = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    ...(isPlainObj(serverDef.headers) ? serverDef.headers : {})
  };

  const postRpc = async (payload, sessionId) => {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    if (typeof timer?.unref === 'function') timer.unref();
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: sessionId ? { ...baseHeaders, 'mcp-session-id': sessionId } : baseHeaders,
        body: JSON.stringify(payload),
        ...(controller ? { signal: controller.signal } : {})
      });
      const text = await res.text();
      const sid = res.headers?.get?.('mcp-session-id') || sessionId || null;
      let parsed = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        const lines = text.split(/\r?\n/);
        for (const line of lines) {
          if (line.startsWith('data:')) {
            try {
              const candidate = JSON.parse(line.slice(5).trim());
              if (candidate && (candidate.result || candidate.error)) parsed = candidate;
            } catch {}
          }
        }
      }
      return { ok: res.ok, status: res.status, sessionId: sid, parsed };
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  try {
    const initRes = await postRpc({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'agy-daddy', version: '1.0.0' } }
    }, null);
    const listRes = await postRpc({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
      params: {}
    }, initRes.sessionId);
    const tools = Array.isArray(listRes.parsed?.result?.tools) ? listRes.parsed.result.tools : [];
    if (tools.length > 0) return { ok: true, tools };
    return { ok: false, error: listRes.parsed?.error?.message || `HTTP MCP tools/list returned empty (HTTP ${listRes.status})`, tools: [] };
  } catch (err) {
    return { ok: false, error: err?.message || String(err), tools: [] };
  }
}

function probeMcpServerTools(serverDef, options = {}) {
  if (!isPlainObj(serverDef)) {
    return Promise.resolve({ ok: false, error: 'Invalid MCP server definition', tools: [] });
  }
  if (!serverDef.command && (serverDef.url || serverDef.serverUrl)) {
    return probeHttpMcpServerTools(serverDef, options);
  }
  if (!serverDef.command) {
    return Promise.resolve({ ok: false, error: 'MCP server has neither command nor url/serverUrl', tools: [] });
  }
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 5000;
  const pluginDir = options.pluginDir || null;
  const cmd = expandPluginRootInValue(serverDef.command, pluginDir);
  const args = (Array.isArray(serverDef.args) ? serverDef.args : []).map((a) => expandPluginRootInValue(a, pluginDir));
  const env = { ...process.env, ...(isPlainObj(serverDef.env) ? serverDef.env : {}) };

  return new Promise((resolve) => {
    let settled = false;
    let outBuf = '';
    let errBuf = '';
    let child;
    try {
      child = spawn(cmd, args, { env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    } catch (err) {
      resolve({ ok: false, error: err?.message || String(err), tools: [] });
      return;
    }

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { child.stdin?.destroy?.(); } catch {}
      try { child.stdout?.destroy?.(); } catch {}
      try { child.stderr?.destroy?.(); } catch {}
      try { child.kill(); } catch {}
      if (typeof child.unref === 'function') {
        try { child.unref(); } catch {}
      }
      const killTimer = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch {}
      }, 200);
      if (typeof killTimer?.unref === 'function') killTimer.unref();
      resolve(result);
    };

    const timer = setTimeout(() => {
      finish({ ok: false, error: `MCP probe timeout (${timeoutMs}ms)`, tools: [] });
    }, timeoutMs);
    if (typeof timer?.unref === 'function') timer.unref();

    const handleFrame = (msg) => {
      if (!isPlainObj(msg)) return;
      if (msg.id === 2) {
        const tools = Array.isArray(msg.result?.tools) ? msg.result.tools : [];
        finish({ ok: true, tools });
      }
    };

    child.stdout.on('data', (chunk) => {
      outBuf += chunk.toString('utf8');
      while (outBuf.length > 0) {
        const clMatch = outBuf.match(/^Content-Length:\s*(\d+)\r?\n\r?\n/i);
        if (clMatch) {
          const len = Number(clMatch[1]);
          const hdrLen = clMatch[0].length;
          if (outBuf.length < hdrLen + len) break;
          const body = outBuf.slice(hdrLen, hdrLen + len);
          outBuf = outBuf.slice(hdrLen + len);
          try { handleFrame(JSON.parse(body)); } catch {}
          continue;
        }
        const nlIdx = outBuf.indexOf('\n');
        if (nlIdx === -1) break;
        const line = outBuf.slice(0, nlIdx).trim();
        outBuf = outBuf.slice(nlIdx + 1);
        if (!line) continue;
        try { handleFrame(JSON.parse(line)); } catch {}
      }
    });
    child.stderr.on('data', (c) => { errBuf += c.toString('utf8'); });
    child.on('error', (err) => finish({ ok: false, error: err?.message || String(err), tools: [] }));
    child.on('close', () => {
      if (!settled) {
        finish({ ok: false, error: errBuf.trim() || 'MCP probe closed before tools/list', tools: [] });
      }
    });

    const requests = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'agy-daddy', version: '1.0.0' } } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }
    ];
    for (const req of requests) {
      child.stdin.write(`${JSON.stringify(req)}\n`);
    }
  });
}

function normalizeToolSchemasInput(serverName, srvDef, rawSchemas, explicitToolNames, pluginName) {
  const byName = new Map();

  if (Array.isArray(rawSchemas)) {
    for (const item of rawSchemas) {
      if (isPlainObj(item) && typeof item.name === 'string' && item.name.trim()) {
        byName.set(item.name.trim(), item);
      }
    }
  } else if (isPlainObj(rawSchemas)) {
    for (const [name, schemaObj] of Object.entries(rawSchemas)) {
      if (isPlainObj(schemaObj)) {
        byName.set(name, { name, ...schemaObj });
      }
    }
  }

  if (isPlainObj(srvDef?.tools)) {
    for (const [name, toolCfg] of Object.entries(srvDef.tools)) {
      if (!byName.has(name)) {
        byName.set(name, { name, ...(isPlainObj(toolCfg) ? toolCfg : {}) });
      }
    }
  }

  if (Array.isArray(explicitToolNames)) {
    for (const name of explicitToolNames) {
      if (typeof name === 'string' && name.trim() && !byName.has(name.trim())) {
        byName.set(name.trim(), { name: name.trim() });
      }
    }
  }

  if (byName.size === 0 && pluginName && KNOWN_MCP_PLUGIN_TOOLS[pluginName]?.[serverName]) {
    for (const name of KNOWN_MCP_PLUGIN_TOOLS[pluginName][serverName]) {
      byName.set(name, { name });
    }
  }

  return Array.from(byName.values());
}

function buildProxySchema(serverName, toolSchemas = []) {
  const compactTools = toolSchemas.map((t) => {
    const props = isPlainObj(t.inputSchema?.properties) ? t.inputSchema.properties : {};
    const requiredSet = new Set(Array.isArray(t.inputSchema?.required) ? t.inputSchema.required : []);
    const params = Object.entries(props).map(([pName, pSchema]) => ({
      name: pName,
      type: pSchema?.type || (Array.isArray(pSchema?.enum) ? 'enum' : 'any'),
      required: requiredSet.has(pName)
    }));
    const summary = String(t.description || t.summary || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    return {
      name: t.name,
      summary,
      params
    };
  });

  const json = {
    schemaVersion: 1,
    server: serverName,
    dispatch: 'call_mcp_tool',
    tools: compactTools
  };

  const mdLines = [
    `### MCP Proxy Schema: \`${serverName}\` (lazy via \`call_mcp_tool\`)`,
    ''
  ];
  for (const ct of compactTools) {
    const sig = ct.params
      .map((p) => `${p.name}${p.required ? '' : '?'}:${p.type}`)
      .join(', ');
    mdLines.push(`- \`${ct.name}({ ${sig} })\`${ct.summary ? ` — ${ct.summary}` : ''}`);
  }
  const markdown = mdLines.join('\n') + '\n';

  const rawJsonStr = JSON.stringify(toolSchemas);
  const proxyJsonStr = JSON.stringify(json);
  const rawBytes = Buffer.byteLength(rawJsonStr, 'utf8');
  const proxyBytes = Buffer.byteLength(proxyJsonStr, 'utf8');
  const rawTokens = estimateTokens(rawJsonStr);
  const proxyTokens = estimateTokens(proxyJsonStr);

  return {
    json,
    markdown,
    stats: {
      toolCount: compactTools.length,
      rawBytes,
      rawTokens,
      proxyBytes,
      proxyTokens,
      markdownTokens: estimateTokens(markdown),
      savedTokens: Math.max(0, rawTokens - proxyTokens)
    }
  };
}

function normalizeMcpPolicyMode(rawMode) {
  const m = String(rawMode || '').trim().toLowerCase();
  if (['eager', 'force-eager', 'force_eager'].includes(m)) return 'force-eager';
  if (['lazy', 'force-lazy', 'force_lazy'].includes(m)) return 'force-lazy';
  if (['smart-lazy', 'smart_lazy', 'smart'].includes(m)) return 'smart-lazy';
  if (['proxy', 'proxy-schema', 'proxy_schema'].includes(m)) return 'proxy-schema';
  throw createCodedError('INVALID_MODE', `Unsupported MCP policy mode: ${String(rawMode)}`);
}

async function applyMcpPolicy(params = {}, options = {}) {
  const mode = normalizeMcpPolicyMode(params.mode || params.policy);
  const target = resolveMcpTargetPath(params, options);
  if (!fs.existsSync(target.mcpConfigPath)) {
    return { ok: false, code: 'NOT_FOUND', error: `mcp_config.json not found: ${target.mcpConfigPath}` };
  }

  const initialCfg = readJsonQuiet(target.mcpConfigPath, null);
  if (!isPlainObj(initialCfg) || !isPlainObj(initialCfg.mcpServers)) {
    return { ok: false, code: 'INVALID_CONFIG', error: `Invalid mcp_config.json: ${target.mcpConfigPath}` };
  }

  const allServers = Object.keys(initialCfg.mcpServers);
  const requestedServer = params.serverName ? String(params.serverName).trim() : null;
  const targetServers = requestedServer ? [requestedServer] : allServers;
  for (const sName of targetServers) {
    if (!isPlainObj(initialCfg.mcpServers[sName])) {
      return { ok: false, code: 'NOT_FOUND', error: `MCP server not found: ${sName}` };
    }
  }

  const probedByServer = {};
  const probeErrorsByServer = {};
  for (const sName of targetServers) {
    const srvCfg = initialCfg.mcpServers[sName];
    const hasConfiguredTools = isPlainObj(srvCfg.tools)
      ? Object.keys(srvCfg.tools).length > 0
      : (Array.isArray(srvCfg.tools) && srvCfg.tools.length > 0);
    const cachedTools = (!hasConfiguredTools || mode === 'force-eager')
      ? discoverCachedMcpTools(sName, target.pluginName, options)
      : [];
    if (cachedTools.length > 0) {
      probedByServer[sName] = cachedTools;
    }
    const needLiveProbe = params.probeTools === true
      || (mode === 'force-eager' && !hasConfiguredTools && cachedTools.length === 0 && params.skipAutoProbe !== true);
    if (needLiveProbe) {
      const res = await probeMcpServerTools(srvCfg, {
        pluginDir: target.pluginDir,
        timeoutMs: params.probeTimeoutMs
      });
      if (res.ok && res.tools.length > 0) {
        probedByServer[sName] = res.tools;
      } else if (res.error) {
        probeErrorsByServer[sName] = res.error;
      }
    }
  }

  if (mode === 'force-eager') {
    for (const sName of targetServers) {
      const srvCfg = initialCfg.mcpServers[sName];
      const providedSchemas = isPlainObj(params.toolSchemasByServer)
        ? params.toolSchemasByServer[sName]
        : params.toolSchemas;
      const rawSchemas = probedByServer[sName] || providedSchemas;
      const candidateTools = normalizeToolSchemasInput(sName, srvCfg, rawSchemas, params.tools, target.pluginName);
      if (candidateTools.length === 0) {
        const probeHint = probeErrorsByServer[sName] ? `（探测反馈：${probeErrorsByServer[sName]}）` : '';
        return {
          ok: false,
          code: 'NO_TOOLS_DISCOVERED',
          serverName: sName,
          error: `无法将「${sName}」切为常驻加载：当前配置未声明 tools（或 tools 为空），且未获取到工具列表${probeHint}。请点击「编辑」手动补充工具名，或在对话中调用一次该 MCP 后再试。`
        };
      }
    }
  }

  const tokenBudget = Number(params.tokenBudget || options.tokenBudget) > 0
    ? Number(params.tokenBudget || options.tokenBudget)
    : DEFAULT_TOKEN_BUDGET;
  const lazyStyle = params.lazyStyle === 'explicit-false' || params.preserveToolKeys === true
    ? 'explicit-false'
    : 'strip-tools';

  const backup = params.skipBackup === true ? null : backupMcpConfig(target, `policy:${mode}`, options);

  return withFileLockSync(target.mcpConfigPath, () => {
    const cfg = readJsonQuiet(target.mcpConfigPath, null);
    if (!isPlainObj(cfg) || !isPlainObj(cfg.mcpServers)) {
      throw createCodedError('INVALID_CONFIG', `Invalid mcp_config.json: ${target.mcpConfigPath}`);
    }

    const serverResults = {};
    const writtenFiles = [];
    let totalRawTokens = 0;
    let totalEagerTokensAfter = 0;

    for (const sName of targetServers) {
      const srv = { ...cfg.mcpServers[sName] };
      const providedSchemas = isPlainObj(params.toolSchemasByServer)
        ? params.toolSchemasByServer[sName]
        : params.toolSchemas;
      const rawSchemas = probedByServer[sName] || providedSchemas;
      const toolList = normalizeToolSchemasInput(sName, srv, rawSchemas, params.tools, target.pluginName);

      const perToolTokens = new Map();
      let serverRawTokens = 0;
      for (const t of toolList) {
        const tok = estimateTokens(t);
        perToolTokens.set(t.name, tok);
        serverRawTokens += tok;
      }
      totalRawTokens += serverRawTokens;

      const existingTools = isPlainObj(srv.tools) ? { ...srv.tools } : {};
      let eagerAfterNames = [];
      let lazyAfterNames = [];

      if (mode === 'force-eager') {
        const nextTools = {};
        for (const t of toolList) {
          nextTools[t.name] = { ...(isPlainObj(existingTools[t.name]) ? existingTools[t.name] : {}), eager: true };
          eagerAfterNames.push(t.name);
        }
        srv.tools = nextTools;
        if (params.enableServer !== false && srv.disabled === true) {
          srv.disabled = false;
        }
      } else if (mode === 'force-lazy' || (mode === 'proxy-schema' && params.setLazy !== false)) {
        if (lazyStyle === 'explicit-false' && toolList.length > 0) {
          const nextTools = {};
          for (const t of toolList) {
            nextTools[t.name] = { ...(isPlainObj(existingTools[t.name]) ? existingTools[t.name] : {}), eager: false };
            lazyAfterNames.push(t.name);
          }
          srv.tools = nextTools;
        } else {
          delete srv.tools;
          lazyAfterNames = toolList.map((t) => t.name);
        }
      } else if (mode === 'smart-lazy') {
        const exceedsBudget = serverRawTokens > tokenBudget;
        if (params.keepEagerUnderBudget === true && toolList.length > 0 && params.force !== true) {
          const priority = new Set(Array.isArray(params.priorityTools) ? params.priorityTools : []);
          const sorted = [...toolList].sort((a, b) => {
            const pA = priority.has(a.name) ? 0 : 1;
            const pB = priority.has(b.name) ? 0 : 1;
            if (pA !== pB) return pA - pB;
            return (perToolTokens.get(a.name) || 0) - (perToolTokens.get(b.name) || 0);
          });
          let used = 0;
          const nextTools = {};
          for (const t of sorted) {
            const cost = perToolTokens.get(t.name) || 0;
            if (used + cost <= tokenBudget) {
              used += cost;
              nextTools[t.name] = { ...(isPlainObj(existingTools[t.name]) ? existingTools[t.name] : {}), eager: true };
              eagerAfterNames.push(t.name);
            } else {
              lazyAfterNames.push(t.name);
              if (lazyStyle === 'explicit-false') {
                nextTools[t.name] = { ...(isPlainObj(existingTools[t.name]) ? existingTools[t.name] : {}), eager: false };
              }
            }
          }
          if (Object.keys(nextTools).length > 0) {
            srv.tools = nextTools;
          } else {
            delete srv.tools;
          }
        } else if (exceedsBudget || params.force !== false) {
          if (lazyStyle === 'explicit-false' && toolList.length > 0) {
            const nextTools = {};
            for (const t of toolList) {
              nextTools[t.name] = { ...(isPlainObj(existingTools[t.name]) ? existingTools[t.name] : {}), eager: false };
              lazyAfterNames.push(t.name);
            }
            srv.tools = nextTools;
          } else {
            delete srv.tools;
            lazyAfterNames = toolList.map((t) => t.name);
          }
        } else {
          for (const t of toolList) {
            if (isPlainObj(existingTools[t.name]) && existingTools[t.name].eager === true) {
              eagerAfterNames.push(t.name);
            } else {
              lazyAfterNames.push(t.name);
            }
          }
        }
      } else if (mode === 'proxy-schema' && params.setLazy === false) {
        for (const t of toolList) {
          if (isPlainObj(existingTools[t.name]) && existingTools[t.name].eager === true) {
            eagerAfterNames.push(t.name);
          } else {
            lazyAfterNames.push(t.name);
          }
        }
      }

      const eagerTokensAfter = eagerAfterNames.reduce((acc, n) => acc + (perToolTokens.get(n) || 0), 0);
      totalEagerTokensAfter += eagerTokensAfter;

      const shouldGenerateProxy = mode === 'proxy-schema' || mode === 'smart-lazy' || params.generateProxySchema === true;
      let proxySchema = null;
      if (shouldGenerateProxy) {
        const lazyToolSchemas = toolList.filter((t) => !eagerAfterNames.includes(t.name));
        proxySchema = buildProxySchema(sName, lazyToolSchemas.length > 0 ? lazyToolSchemas : toolList);

        const baseDir = target.pluginDir || path.dirname(target.mcpConfigPath);
        if (params.writeProxySchemaFile === true) {
          const schemaFilePath = path.join(baseDir, `proxy-schema.${assertSafeItemName(sName, 'serverName')}.json`);
          const wr = safeWriteJsonSync(schemaFilePath, proxySchema.json);
          if (!wr.ok) throw createCodedError('WRITE_FAILED', wr.error);
          writtenFiles.push(schemaFilePath);
        }
        if (params.writeProxyRule === true) {
          const rulesDir = path.join(baseDir, 'rules');
          fs.mkdirSync(rulesDir, { recursive: true });
          const ruleFilePath = path.join(rulesDir, `mcp-proxy-${assertSafeItemName(sName, 'serverName')}.md`);
          fs.writeFileSync(ruleFilePath, proxySchema.markdown, 'utf8');
          writtenFiles.push(ruleFilePath);
        }
      }

      cfg.mcpServers[sName] = srv;
      serverResults[sName] = {
        serverName: sName,
        summary: buildMcpServerSummary(sName, srv, target),
        eagerToolsAfter: eagerAfterNames,
        lazyToolsAfter: lazyAfterNames,
        rawTokens: serverRawTokens,
        eagerTokensAfter,
        proxySchema
      };
    }

    const wr = writeJsonPreservingMode(target.mcpConfigPath, cfg);
    if (!wr.ok) throw createCodedError('WRITE_FAILED', wr.error);

    return {
      ok: true,
      mode,
      lazyStyle,
      scope: target.scope,
      pluginName: target.pluginName,
      mcpConfigPath: target.mcpConfigPath,
      serverNames: targetServers,
      backup,
      tokenAnalysis: {
        tokenBudget,
        rawTokens: totalRawTokens,
        eagerTokensAfter: totalEagerTokensAfter,
        exceedsBudgetBefore: totalRawTokens > tokenBudget,
        exceedsBudgetAfter: totalEagerTokensAfter > tokenBudget
      },
      writtenFiles,
      servers: serverResults,
      updatedAt: new Date().toISOString()
    };
  });
}

const MCP_CALL_LEDGER_VERSION = 1;
const MCP_CALL_LEDGER_FILE = 'mcp-tool-calls-ledger.json';
const MCP_CALL_SEEN_LIMIT = 5000;

function normalizeMcpCallRecord(raw) {
  if (!isPlainObj(raw)) return null;
  const callId = String(raw.callId || raw.id || '').trim();
  const rawToolName = String(raw.rawToolName || '').trim();
  let serverName = String(raw.serverName || raw.mcpServerName || '').trim();
  let toolName = String(raw.toolName || raw.mcpToolName || raw.name || '').trim();
  if (!toolName && rawToolName) {
    if (rawToolName.startsWith('mcp_')) {
      const body = rawToolName.slice(4);
      const idx = body.indexOf('_');
      if (idx > 0 && idx < body.length - 1) {
        if (!serverName) serverName = body.slice(0, idx);
        toolName = body.slice(idx + 1);
      } else {
        toolName = body;
      }
    } else {
      toolName = rawToolName;
    }
  }
  if (!toolName && !serverName) return null;
  if (!toolName) toolName = serverName;
  const resolvedRaw = rawToolName || (serverName ? `mcp_${serverName}_${toolName}` : toolName);
  const key = serverName ? `${serverName}::${toolName}` : resolvedRaw;
  const ts = Number(raw.timestamp);
  const timestamp = Number.isFinite(ts) && ts > 0 ? Math.round(ts) : Date.now();
  return {
    callId: callId || `${key}#${timestamp}`,
    key,
    serverName,
    toolName,
    rawToolName: resolvedRaw,
    timestamp
  };
}

function buildKnownMcpToolMatcher(knownMcpItems = []) {
  const exactRawMap = new Map();
  const serverEntries = [];
  for (const item of (Array.isArray(knownMcpItems) ? knownMcpItems : [])) {
    const mcp = item?.mcp || item;
    if (!isPlainObj(mcp)) continue;
    const serverName = String(mcp.serverName || item?.name || '').trim();
    const pluginName = String(mcp.pluginName || item?.pluginName || '').trim();
    if (!serverName) continue;
    const displayServer = pluginName ? `${pluginName}/${serverName}` : serverName;
    const prefixes = new Set([`mcp_${serverName}_`]);
    if (pluginName) {
      prefixes.add(`mcp_${pluginName}_${serverName}_`);
      prefixes.add(`mcp_${pluginName}-${serverName}_`);
    }
    const tools = Array.isArray(mcp.tools) ? mcp.tools : [];
    for (const t of tools) {
      const tName = typeof t === 'string' ? t.trim() : String(t?.name || '').trim();
      if (!tName) continue;
      for (const prefix of prefixes) {
        exactRawMap.set(`${prefix}${tName}`, { serverName: displayServer, toolName: tName });
      }
    }
    for (const prefix of prefixes) {
      serverEntries.push({ prefix, serverName: displayServer });
    }
  }
  serverEntries.sort((a, b) => b.prefix.length - a.prefix.length);
  return { exactRawMap, serverEntries };
}

class McpToolCallLedger {
  constructor(storage = null, fileName = MCP_CALL_LEDGER_FILE) {
    this.storage = storage;
    this.fileName = fileName;
    this.state = {
      version: MCP_CALL_LEDGER_VERSION,
      updatedAt: 0,
      totalCalls: 0,
      seenCallIds: [],
      byTool: {}
    };
    this.seenSet = new Set();
    this._flushTimer = null;
    this._dirty = false;
  }

  load() {
    if (!this.storage || typeof this.storage.readJson !== 'function') {
      return { ok: true, totalCalls: this.state.totalCalls };
    }
    try {
      const raw = this.storage.readJson(this.fileName, null);
      const data = isPlainObj(raw) && 'data' in raw ? raw.data : raw;
      if (isPlainObj(data) && isPlainObj(data.byTool)) {
        const seenList = Array.isArray(data.seenCallIds)
          ? data.seenCallIds.map((x) => String(x || '').trim()).filter(Boolean).slice(-MCP_CALL_SEEN_LIMIT)
          : [];
        const byTool = {};
        let recomputedTotal = 0;
        for (const [k, v] of Object.entries(data.byTool)) {
          if (!isPlainObj(v)) continue;
          const count = Math.max(0, Math.round(Number(v.count) || 0));
          if (count <= 0) continue;
          byTool[k] = {
            key: String(v.key || k),
            serverName: String(v.serverName || ''),
            toolName: String(v.toolName || k),
            rawToolName: String(v.rawToolName || k),
            count,
            lastCalledAt: Math.max(0, Math.round(Number(v.lastCalledAt) || 0))
          };
          recomputedTotal += count;
        }
        this.state = {
          version: MCP_CALL_LEDGER_VERSION,
          updatedAt: Math.max(0, Math.round(Number(data.updatedAt) || 0)),
          totalCalls: Math.max(recomputedTotal, Math.round(Number(data.totalCalls) || 0)),
          seenCallIds: seenList,
          byTool
        };
        this.seenSet = new Set(seenList);
      }
    } catch {}
    return { ok: true, totalCalls: this.state.totalCalls };
  }

  clearPendingFlush() {
    if (this._flushTimer !== null) {
      clearTimeout(this._flushTimer);
      this._flushTimer = null;
    }
  }

  flush() {
    this.clearPendingFlush();
    if (!this._dirty) return true;
    this._dirty = false;
    if (!this.storage) return true;
    try {
      if (typeof this.storage.writeJson === 'function') {
        this.storage.writeJson(this.fileName, this.state);
        return true;
      }
      if (typeof this.storage.writeJsonAsync === 'function') {
        void this.storage.writeJsonAsync(this.fileName, this.state).catch(() => {});
        return true;
      }
    } catch {}
    return false;
  }

  scheduleFlush(debounceMs = 1200) {
    this.clearPendingFlush();
    const wait = Math.max(50, Math.min(10000, Number(debounceMs) || 1200));
    this._flushTimer = setTimeout(() => {
      this._flushTimer = null;
      this.flush();
    }, wait);
    if (typeof this._flushTimer?.unref === 'function') {
      this._flushTimer.unref();
    }
  }

  recordCalls(calls = [], opts = {}) {
    const list = Array.isArray(calls) ? calls : [];
    let addedCount = 0;
    for (const raw of list) {
      const rec = normalizeMcpCallRecord(raw);
      if (!rec) continue;
      if (this.seenSet.has(rec.callId)) continue;
      this.seenSet.add(rec.callId);
      this.state.seenCallIds.push(rec.callId);
      while (this.state.seenCallIds.length > MCP_CALL_SEEN_LIMIT) {
        const dropped = this.state.seenCallIds.shift();
        if (dropped) this.seenSet.delete(dropped);
      }

      const existing = this.state.byTool[rec.key];
      if (existing) {
        existing.count += 1;
        existing.lastCalledAt = Math.max(existing.lastCalledAt || 0, rec.timestamp);
        if (!existing.serverName && rec.serverName) existing.serverName = rec.serverName;
        if (!existing.rawToolName && rec.rawToolName) existing.rawToolName = rec.rawToolName;
      } else {
        this.state.byTool[rec.key] = {
          key: rec.key,
          serverName: rec.serverName,
          toolName: rec.toolName,
          rawToolName: rec.rawToolName,
          count: 1,
          lastCalledAt: rec.timestamp
        };
      }
      this.state.totalCalls += 1;
      this.state.updatedAt = Math.max(this.state.updatedAt || 0, rec.timestamp, Date.now());
      addedCount += 1;
    }

    if (addedCount > 0) {
      this._dirty = true;
      if (opts.deferPersist) {
        this.scheduleFlush(opts.debounceMs);
      } else {
        this.flush();
      }
    }

    return {
      changed: addedCount > 0,
      addedCount,
      totalCalls: this.state.totalCalls
    };
  }

  getSummary({ knownMcpItems = [], limit = 5 } = {}) {
    const matcher = buildKnownMcpToolMatcher(knownMcpItems);
    const mergedMap = new Map();

    for (const entry of Object.values(this.state.byTool)) {
      if (!entry || entry.count <= 0) continue;
      let serverName = entry.serverName || '';
      let toolName = entry.toolName || entry.key;
      const rawName = entry.rawToolName || '';

      if (rawName && matcher.exactRawMap.has(rawName)) {
        const hit = matcher.exactRawMap.get(rawName);
        serverName = hit.serverName;
        toolName = hit.toolName;
      } else if (rawName) {
        for (const cand of matcher.serverEntries) {
          if (rawName.startsWith(cand.prefix) && rawName.length > cand.prefix.length) {
            serverName = cand.serverName;
            toolName = rawName.slice(cand.prefix.length);
            break;
          }
        }
      }

      const normKey = serverName ? `${serverName}::${toolName}` : toolName;
      const prev = mergedMap.get(normKey);
      if (prev) {
        prev.count += entry.count;
        prev.lastCalledAt = Math.max(prev.lastCalledAt, entry.lastCalledAt || 0);
      } else {
        mergedMap.set(normKey, {
          key: normKey,
          serverName,
          toolName,
          rawToolName: rawName || normKey,
          count: entry.count,
          lastCalledAt: entry.lastCalledAt || 0
        });
      }
    }

    const sorted = Array.from(mergedMap.values()).sort((a, b) => (
      (b.count - a.count)
      || (b.lastCalledAt - a.lastCalledAt)
      || String(a.toolName).localeCompare(String(b.toolName))
    ));
    const maxItems = Math.max(1, Math.min(20, Number(limit) || 5));

    return {
      totalCalls: this.state.totalCalls,
      uniqueTools: sorted.length,
      updatedAt: this.state.updatedAt || 0,
      topTools: sorted.slice(0, maxItems)
    };
  }
}

module.exports = {
  CUSTOMIZATION_TYPES,
  CUSTOMIZATION_SCOPES,
  DEFAULT_TOKEN_BUDGET,
  DEFAULT_WARN_RATIO,
  KNOWN_MCP_PLUGIN_TOOLS,
  McpToolCallLedger,
  resolveStateDir,
  assertSafeItemName,
  assertInsideRoot,
  resolveGeminiConfigDir,
  fileUriToPath,
  extractTrajectoryWorkspacePaths,
  detectActiveWorkspaceRoot,
  resolveScopePaths,
  estimateTokens,
  parseFrontmatter,
  normalizeRepoName,
  detectInstallTypeFromPath,
  normalizeSingularType,
  scanCustomizations,
  buildUiPayload,
  setCustomizationEnabled,
  installCustomization,
  uninstallCustomization,
  migrateCustomizationToWorkspace,
  setWorkspaceOverride,
  readMcpServerConfig,
  saveMcpServerConfig,
  readCustomizationContent,
  revealCustomizationPath,
  discoverCachedMcpTools,
  listMcpConfigBackups,
  rollbackMcpConfig,
  probeMcpServerTools,
  buildProxySchema,
  applyMcpPolicy
};
