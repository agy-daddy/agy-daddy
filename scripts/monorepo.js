// @ts-check
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');
const { spawn, spawnSync, execFile } = require('node:child_process');

const DEFAULT_TEST_TIMEOUT_MS = 180_000;
const DEFAULT_KILL_GRACE_MS = 1_000;
const DEFAULT_TEST_MAX_OLD_SPACE_MB = 2048;
const DEFAULT_TEST_MAX_RSS_MB = 3072;
const DEFAULT_TEST_CONCURRENCY = 4;
const DEFAULT_RSS_POLL_INTERVAL_MS = 500;

const ROOT_DIR = path.resolve(__dirname, '..');
const HOST_DIR = path.join(ROOT_DIR, 'agy-daddy-host');
const REGISTRY_DIR = path.join(ROOT_DIR, 'agy-daddy-registry');

const FORBIDDEN_THEME_REGEXES = [
  /#10b981/i,
  /#34d399/i,
  /#059669/i,
  /#38bdf8/i,
  /#7dd3fc/i,
  /#0369a1/i,
  /#0c4a6e/i,
  /#fb923c/i,
  /#c2410c/i
];

function listPluginDirs() {
  return fs.readdirSync(ROOT_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name.startsWith('agy-daddy-plugin-'))
    .map((d) => d.name)
    .sort()
    .map((name) => path.join(ROOT_DIR, name));
}

const FORBIDDEN_ESCAPE_RULES = [
  { name: 'window.__APP_CONFIG__', re: /\b(?:window|globalThis|self)\.__APP_CONFIG__\b|\b__APP_CONFIG__\b/ },
  { name: '__reactFiber$', re: /__reactFiber\$/ },
  { name: '__reactProps$', re: /__reactProps\$/ },
  { name: 'electron import/require', re: /\brequire\s*\(\s*['"]electron['"]\s*\)|\bfrom\s+['"]electron['"]/ },
  {
    name: 'Electron ipcRenderer access',
    re: /\b(?:window|globalThis|self|electron)\s*\.\s*ipcRenderer\b|\bipcRenderer\s*\.\s*(?:send|sendSync|sendTo|sendToHost|invoke|on|once|postMessage|removeListener|removeAllListeners)\s*\(/
  }
];

const CREDENTIAL_FIELD_KEY_RE = /(?:token|secret|password|passphrase|api_?key|webhook_?secret|access_?pin|private_?key)/i;
const SOURCE_CODE_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx']);

function stripJsComments(source) {
  let out = '';
  let i = 0;
  const n = source.length;
  let state = 'code'; // code | sq | dq | tpl | line | block
  while (i < n) {
    const ch = source[i];
    const next = i + 1 < n ? source[i + 1] : '';
    if (state === 'code') {
      if (ch === '/' && next === '/') {
        state = 'line';
        i += 2;
        continue;
      }
      if (ch === '/' && next === '*') {
        state = 'block';
        i += 2;
        continue;
      }
      if (ch === "'") state = 'sq';
      else if (ch === '"') state = 'dq';
      else if (ch === '`') state = 'tpl';
      out += ch;
      i += 1;
    } else if (state === 'line') {
      if (ch === '\n') {
        out += '\n';
        state = 'code';
      }
      i += 1;
    } else if (state === 'block') {
      if (ch === '*' && next === '/') {
        state = 'code';
        i += 2;
      } else {
        if (ch === '\n') out += '\n';
        i += 1;
      }
    } else if (state === 'sq' || state === 'dq' || state === 'tpl') {
      out += ch;
      if (ch === '\\' && i + 1 < n) {
        out += next;
        i += 2;
        continue;
      }
      if ((state === 'sq' && ch === "'") || (state === 'dq' && ch === '"') || (state === 'tpl' && ch === '`')) {
        state = 'code';
      }
      i += 1;
    }
  }
  return out;
}

function findSandboxEscapeViolations(source) {
  const cleaned = stripJsComments(String(source || ''));
  const hits = [];
  for (const rule of FORBIDDEN_ESCAPE_RULES) {
    if (rule.re.test(cleaned)) {
      hits.push(rule.name);
    }
  }
  return hits;
}

function extractSchemaFields(schemaObj) {
  const fields = [];
  if (Array.isArray(schemaObj?.fields)) {
    for (const f of schemaObj.fields) {
      if (f && typeof f === 'object' && typeof f.key === 'string') {
        fields.push({
          key: f.key,
          type: f.type,
          secret: f.secret,
          writeOnly: f.writeOnly
        });
      }
    }
  }
  if (schemaObj?.properties && typeof schemaObj.properties === 'object' && !Array.isArray(schemaObj.properties)) {
    for (const [key, prop] of Object.entries(schemaObj.properties)) {
      if (prop && typeof prop === 'object') {
        fields.push({
          key,
          type: prop.type,
          secret: prop.secret,
          writeOnly: prop.writeOnly
        });
      }
    }
  }
  return fields;
}

function checkCredentialSchemaFields(schemaObj) {
  const checked = [];
  const violations = [];
  for (const field of extractSchemaFields(schemaObj)) {
    const looksSensitive = field.type === 'string' && CREDENTIAL_FIELD_KEY_RE.test(field.key);
    const explicitlyMarked = field.secret === true || field.writeOnly === true;
    if (!looksSensitive && !explicitlyMarked) continue;
    checked.push(field.key);
    if (field.secret !== true || field.writeOnly !== true) {
      violations.push(field.key);
    }
  }
  return { checked, violations };
}

function parseSemverTuple(raw) {
  const m = String(raw || '').trim().match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?$/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)];
}

function compareSemverTuple(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

function satisfiesMinNodeEngine(rangeSpec, minVersion = [22, 4, 0]) {
  if (typeof rangeSpec !== 'string') return false;
  const trimmed = rangeSpec.trim();
  if (!trimmed || trimmed === '*' || /\bx\b/i.test(trimmed)) return false;

  const branches = trimmed.split('||').map((b) => b.trim());
  if (branches.length === 0 || branches.some((b) => !b)) return false;

  for (const branch of branches) {
    const tokens = branch.split(/\s+/).filter(Boolean);
    let branchLower = null;

    for (const token of tokens) {
      const m = token.match(/^(>=|>|\^|~|=)?(\d+(?:\.\d+){0,2})$/);
      if (m) {
        const op = m[1] || '=';
        const ver = parseSemverTuple(m[2]);
        if (!ver) return false;
        const effective = op === '>' ? [ver[0], ver[1], ver[2] + 1] : ver;
        if (!branchLower || compareSemverTuple(effective, branchLower) > 0) {
          branchLower = effective;
        }
        continue;
      }
      // Allow valid upper-bound comparators like <25.0.0 or <=24.9.0 alongside a lower bound
      if (/^(<=|<)(\d+(?:\.\d+){0,2})$/.test(token)) {
        continue;
      }
      return false;
    }

    if (!branchLower || compareSemverTuple(branchLower, minVersion) < 0) {
      return false;
    }
  }
  return true;
}

function walkFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (ent.isFile()) {
      results.push(full);
    }
  }
  return results.sort();
}

function runBuild() {
  console.log('=== [build] Building host renderer ===');
  const scriptPath = path.join(HOST_DIR, 'scripts', 'build-renderer.js');
  const res = spawnSync(process.execPath, [scriptPath], {
    cwd: HOST_DIR,
    stdio: 'inherit'
  });
  if (res.status !== 0) {
    throw new Error(`Renderer build failed with exit code ${res.status}`);
  }

  const remoteDir = path.join(ROOT_DIR, 'agy-daddy-plugin-remote');
  const remoteWebDir = path.join(remoteDir, 'web');
  const remoteWebModules = path.join(remoteWebDir, 'node_modules');
  const remoteDistIndex = path.join(remoteDir, 'dist', 'web', 'index.html');
  if (fs.existsSync(remoteWebModules)) {
    console.log('=== [build] Building agy-daddy-plugin-remote/web ===');
    const webRes = spawnSync('npm', ['run', 'build'], {
      cwd: remoteWebDir,
      stdio: 'inherit',
      shell: process.platform === 'win32'
    });
    if (webRes.status !== 0) {
      throw new Error(`agy-daddy-plugin-remote/web build failed with exit code ${webRes.status}`);
    }
  } else if (!fs.existsSync(remoteDistIndex)) {
    throw new Error('Missing agy-daddy-plugin-remote/dist/web/index.html and web/node_modules');
  }

  const webPluginDir = path.join(ROOT_DIR, 'agy-daddy-plugin-web');
  const webUiDir = path.join(webPluginDir, 'web');
  const webUiModules = path.join(webUiDir, 'node_modules');
  const webDistIndex = path.join(webPluginDir, 'dist', 'web', 'index.html');
  if (fs.existsSync(webUiModules)) {
    console.log('=== [build] Building agy-daddy-plugin-web/web ===');
    const uiRes = spawnSync('npm', ['run', 'build'], {
      cwd: webUiDir,
      stdio: 'inherit',
      shell: process.platform === 'win32'
    });
    if (uiRes.status !== 0) {
      throw new Error(`agy-daddy-plugin-web/web build failed with exit code ${uiRes.status}`);
    }
  } else if (!fs.existsSync(webDistIndex)) {
    throw new Error('Missing agy-daddy-plugin-web/dist/web/index.html and web/node_modules');
  }
}

const FORBIDDEN_HOST_RENDERER_PATTERNS = [
  'FRIENDLY_SETTING_LABELS',
  'inferSchemaFromTab',
  'disposeLegacyGlobals',
  'registerSection',
  '#agy-pulse-context-capsule',
  '#agy-quick-capsule-bar',
  '#agy-prompt-opt-btn',
  '#agy-next-step-ghost',
  '#agy-chat-nav-float',
  '#agy-chat-search-slot',
  '#agy-chat-search-box',
  '#agy-community-chat-search',
  '#agy-file-editor-controls',
  '#agy-inline-file-editor-panel',
  '#agy-customization-center'
];

function runGates() {
  console.log('=== [gates] Running monorepo static & registry gates ===');

  const pluginDirs = listPluginDirs();
  const bundledTemplateDir = path.join(HOST_DIR, 'templates', 'plugin-template');
  const allPluginLikeDirs = fs.existsSync(bundledTemplateDir)
    ? [...pluginDirs, bundledTemplateDir]
    : [...pluginDirs];
  const packageDirs = [ROOT_DIR, HOST_DIR, REGISTRY_DIR, ...pluginDirs];

  // 1. Zero runtime dependencies across all packages
  for (const dir of packageDirs) {
    const pkgPath = path.join(dir, 'package.json');
    if (!fs.existsSync(pkgPath)) {
      throw new Error(`Missing package.json: ${pkgPath}`);
    }
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    const depKeys = Object.keys(pkg.dependencies || {});
    if (depKeys.length > 0) {
      throw new Error(`Zero runtime dependencies required in ${path.relative(ROOT_DIR, pkgPath) || 'package.json'}, found: ${depKeys.join(', ')}`);
    }
  }
  console.log(`✔ Zero runtime dependencies verified across ${packageDirs.length} packages`);

  // 2. Removed legacy artifacts must not exist
  for (const removedRel of [
    path.join('agy-daddy-host', 'plugins', 'legacy-suite'),
    path.join('agy-daddy-host', 'src', 'core', 'migration.js')
  ]) {
    if (fs.existsSync(path.join(ROOT_DIR, removedRel))) {
      throw new Error(`Legacy artifact must remain deleted: ${removedRel}`);
    }
  }
  console.log('✔ Legacy artifacts absence verified (no legacy-suite / no migration.js)');

  // 3. Validate every plugin manifest, isolated world enforcement, zero page:main-world / migrations & settings.schema.json
  const { validateManifest, validateSettingsSchema } = require(path.join(HOST_DIR, 'src', 'contracts', 'manifest-validator'));
  let schemasValidated = 0;
  for (const dir of allPluginLikeDirs) {
    const relDir = path.relative(ROOT_DIR, dir);
    const manPath = path.join(dir, 'agy-plugin.json');
    if (!fs.existsSync(manPath)) {
      throw new Error(`Missing agy-plugin.json in ${relDir}`);
    }
    const manifest = JSON.parse(fs.readFileSync(manPath, 'utf8'));
    const validation = validateManifest(manifest);
    if (!validation.ok) {
      throw new Error(`Manifest validation failed for ${relDir}: ${validation.errors.join('; ')}`);
    }
    if (manifest.world !== 'isolated') {
      throw new Error(`All plugins must declare world="isolated": ${relDir} has world=${String(manifest.world)}`);
    }
    if ((manifest.permissions || []).includes('page:main-world')) {
      throw new Error(`Forbidden permission "page:main-world" found in ${relDir}`);
    }
    if (manifest.contributes && Object.prototype.hasOwnProperty.call(manifest.contributes, 'migrations')) {
      throw new Error(`Forbidden legacy contribution "migrations" found in ${relDir}`);
    }

    const schemaRel = manifest.contributes?.settings?.schema;
    const defaultSchemaPath = path.join(dir, 'settings.schema.json');
    const schemaPath = schemaRel ? path.resolve(dir, schemaRel) : (fs.existsSync(defaultSchemaPath) ? defaultSchemaPath : null);
    if (schemaPath) {
      if (!fs.existsSync(schemaPath)) {
        throw new Error(`Declared settings schema missing in ${relDir}: ${schemaRel}`);
      }
      const schemaObj = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
      const schemaCheck = validateSettingsSchema(schemaObj);
      if (!schemaCheck.ok) {
        throw new Error(`Settings schema validation failed for ${relDir}: ${schemaCheck.errors.join('; ')}`);
      }
      schemasValidated++;
    }
  }
  console.log(`✔ Manifest, isolated-world & settings.schema.json (${schemasValidated}) validated for ${allPluginLikeDirs.length} plugins/templates`);

  // 4. Purple theme & zero-registerSection static gate on all plugin src/ files (+ plugin-remote/web/src)
  let scannedFiles = 0;
  for (const dir of allPluginLikeDirs) {
    const srcFiles = walkFiles(path.join(dir, 'src'));
    for (const file of srcFiles) {
      scannedFiles++;
      const content = fs.readFileSync(file, 'utf8');
      if (content.includes('registerSection')) {
        throw new Error(`Removed API "registerSection" referenced in ${path.relative(ROOT_DIR, file)}`);
      }
      for (const re of FORBIDDEN_THEME_REGEXES) {
        if (re.test(content)) {
          throw new Error(`Purple theme gate violation (${re}) in ${path.relative(ROOT_DIR, file)}`);
        }
      }
    }
  }
  const remoteWebSrcFiles = walkFiles(path.join(ROOT_DIR, 'agy-daddy-plugin-remote', 'web', 'src'));
  const webUiSrcFiles = walkFiles(path.join(ROOT_DIR, 'agy-daddy-plugin-web', 'web', 'src'));
  for (const file of [...remoteWebSrcFiles, ...webUiSrcFiles]) {
    scannedFiles++;
    const content = fs.readFileSync(file, 'utf8');
    for (const re of FORBIDDEN_THEME_REGEXES) {
      if (re.test(content)) {
        throw new Error(`Purple theme gate violation (${re}) in ${path.relative(ROOT_DIR, file)}`);
      }
    }
  }
  console.log(`✔ Purple theme & zero-registerSection gate passed across ${scannedFiles} plugin source files`);

  // 5. Thin host renderer decoupling & purple theme gate
  const hostRendererFiles = walkFiles(path.join(HOST_DIR, 'src', 'renderer'));
  for (const file of hostRendererFiles) {
    const content = fs.readFileSync(file, 'utf8');
    for (const forbidden of FORBIDDEN_HOST_RENDERER_PATTERNS) {
      if (content.includes(forbidden)) {
        throw new Error(`Host decoupling gate violation ("${forbidden}") in ${path.relative(ROOT_DIR, file)}`);
      }
    }
    for (const re of FORBIDDEN_THEME_REGEXES) {
      if (re.test(content)) {
        throw new Error(`Host purple theme gate violation (${re}) in ${path.relative(ROOT_DIR, file)}`);
      }
    }
  }
  console.log(`✔ Thin host renderer decoupling & theme gate passed across ${hostRendererFiles.length} host renderer files`);

  // 6. Anchors.json & registry.json byte-identical parity check
  const hostAnchors = fs.readFileSync(path.join(HOST_DIR, 'data', 'anchors.json'));
  const regAnchors = fs.readFileSync(path.join(REGISTRY_DIR, 'anchors.json'));
  if (Buffer.compare(hostAnchors, regAnchors) !== 0) {
    throw new Error('Drift detected: agy-daddy-host/data/anchors.json and agy-daddy-registry/anchors.json are not byte-identical');
  }
  const hostRegistry = fs.readFileSync(path.join(HOST_DIR, 'data', 'registry.json'));
  const regRegistry = fs.readFileSync(path.join(REGISTRY_DIR, 'registry.json'));
  if (Buffer.compare(hostRegistry, regRegistry) !== 0) {
    throw new Error('Drift detected: agy-daddy-host/data/registry.json and agy-daddy-registry/registry.json are not byte-identical');
  }
  console.log('✔ anchors.json & registry.json parity verified (host/data == registry)');

  // 7. Verify registry SHA-512 hashes & Antigravity fixture compatibility matrix
  const { verifyRegistryAndMatrix } = require(path.join(REGISTRY_DIR, 'scripts', 'verify-registry'));
  const regResult = verifyRegistryAndMatrix({ workspaceRoot: ROOT_DIR });
  if (!regResult.ok) {
    throw new Error('verifyRegistryAndMatrix() returned non-ok');
  }
  console.log(`✔ Registry SHA-512 (${regResult.pluginsVerified} plugins) & fixture matrix (${regResult.matrix.length} versions × ${regResult.anchorsCount} anchors) verified`);

  // 8. Release packaging compliance gate (public publishConfig, non-empty files whitelist without test/, host prepublishOnly)
  const publishableDirs = [HOST_DIR, ...pluginDirs, REGISTRY_DIR];
  for (const dir of publishableDirs) {
    const rel = path.relative(ROOT_DIR, dir);
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    if (pkg.publishConfig?.access !== 'public') {
      throw new Error(`Missing publishConfig.access="public" in ${rel}/package.json`);
    }
    if (!Array.isArray(pkg.files) || pkg.files.length === 0) {
      throw new Error(`Missing non-empty "files" whitelist in ${rel}/package.json`);
    }
    for (const entry of pkg.files) {
      const norm = String(entry).replace(/^\.\//, '');
      if (norm === 'test' || norm === 'test/' || norm.startsWith('test/') || norm.startsWith('web/src')) {
        throw new Error(`Forbidden dev/test entry "${entry}" in ${rel}/package.json "files"`);
      }
    }
    if (dir === HOST_DIR && !pkg.scripts?.prepublishOnly) {
      throw new Error('agy-daddy-host/package.json must define scripts.prepublishOnly');
    }
  }
  console.log(`✔ Release packaging compliance verified across ${publishableDirs.length} publishable packages`);

  // 9. Package LICENSE presence & license field consistency (REVIEW_CHECKLIST §7.1)
  for (const dir of publishableDirs) {
    const rel = path.relative(ROOT_DIR, dir);
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    const licPath = path.join(dir, 'LICENSE');
    if (!fs.existsSync(licPath) || !fs.readFileSync(licPath, 'utf8').trim()) {
      throw new Error(`Missing or empty LICENSE file in ${rel}`);
    }
    if (!pkg.license || typeof pkg.license !== 'string' || !pkg.license.trim()) {
      throw new Error(`Missing "license" field in ${rel}/package.json`);
    }
  }
  console.log(`✔ LICENSE file & package.json license verified across ${publishableDirs.length} publishable packages`);

  // 10. Isolated-world sandbox escape ban across isolated renderer & Web UI source files (REVIEW_CHECKLIST §3.2)
  let escapeScanned = 0;
  for (const dir of allPluginLikeDirs) {
    const man = JSON.parse(fs.readFileSync(path.join(dir, 'agy-plugin.json'), 'utf8'));
    if (!man.renderer) continue;
    const mainAbs = man.main ? path.resolve(dir, man.main) : null;
    for (const file of walkFiles(path.join(dir, 'src'))) {
      if (!SOURCE_CODE_EXTS.has(path.extname(file))) continue;
      if (mainAbs && path.resolve(file) === mainAbs) continue;
      escapeScanned++;
      const content = fs.readFileSync(file, 'utf8');
      const hits = findSandboxEscapeViolations(content);
      if (hits.length > 0) {
        throw new Error(`Sandbox escape pattern (${hits.join(', ')}) found in ${path.relative(ROOT_DIR, file)}`);
      }
    }
  }
  for (const file of [...remoteWebSrcFiles, ...webUiSrcFiles]) {
    if (!SOURCE_CODE_EXTS.has(path.extname(file))) continue;
    escapeScanned++;
    const content = fs.readFileSync(file, 'utf8');
    const hits = findSandboxEscapeViolations(content);
    if (hits.length > 0) {
      throw new Error(`Sandbox escape pattern (${hits.join(', ')}) found in ${path.relative(ROOT_DIR, file)}`);
    }
  }
  console.log(`✔ Isolated-world sandbox escape gate passed across ${escapeScanned} isolated renderer & Web UI source files`);

  // 11. Credential redaction contract in settings.schema.json (REVIEW_CHECKLIST §2.4)
  const credentialFieldsChecked = [];
  for (const dir of allPluginLikeDirs) {
    const relDir = path.relative(ROOT_DIR, dir);
    const man = JSON.parse(fs.readFileSync(path.join(dir, 'agy-plugin.json'), 'utf8'));
    const schemaRel = man.contributes?.settings?.schema;
    const defaultSchemaPath = path.join(dir, 'settings.schema.json');
    const schemaPath = schemaRel ? path.resolve(dir, schemaRel) : (fs.existsSync(defaultSchemaPath) ? defaultSchemaPath : null);
    if (!schemaPath || !fs.existsSync(schemaPath)) continue;
    const schemaObj = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
    const { checked, violations } = checkCredentialSchemaFields(schemaObj);
    for (const key of checked) {
      credentialFieldsChecked.push(`${relDir}:${key}`);
    }
    if (violations.length > 0) {
      throw new Error(`Credential field(s) "${violations.join(', ')}" in ${relDir}/settings.schema.json must set secret=true and writeOnly=true`);
    }
  }
  console.log(`✔ Credential redaction contract verified (${credentialFieldsChecked.length} credential fields checked: ${credentialFieldsChecked.join(', ') || 'none'})`);

  // 12. Web UI prebuilt bundle & engines.node semver gate
  for (const webPlugin of ['agy-daddy-plugin-remote', 'agy-daddy-plugin-web']) {
    const distHtml = path.join(ROOT_DIR, webPlugin, 'dist', 'web', 'index.html');
    if (!fs.existsSync(distHtml) || fs.statSync(distHtml).size === 0) {
      throw new Error(`Missing or empty prebuilt web bundle: ${webPlugin}/dist/web/index.html`);
    }
  }
  for (const dir of packageDirs) {
    const rel = path.relative(ROOT_DIR, dir) || 'package.json';
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    if (!satisfiesMinNodeEngine(pkg.engines?.node, [22, 4, 0])) {
      throw new Error(`Package ${rel} must declare semver engines.node >=22.4.0 (got: ${JSON.stringify(pkg.engines?.node)})`);
    }
  }
  console.log(`✔ Web UI prebuilt bundles & engines.node >=22.4.0 semver verified across ${packageDirs.length} packages`);

  // 13. Repo-wide i18n static gate (host 10 locales, plugin locales, bilingual settings.schema.json, plugin-web 10 locales, plugin-zh-cn 9 dicts)
  const i18nSummary = validateMonorepoI18nGate(ROOT_DIR);
  console.log(
    `✔ Repo-wide i18n gate passed (${i18nSummary.hostLocalesCount} host locales, ${i18nSummary.localesChecked} plugin locales, ${i18nSummary.schemasChecked} schemas, ${i18nSummary.webLocalesCount} web locales, ${i18nSummary.zhCnDictsCount} zh-cn dicts)`
  );
}

const WEB_I18N_LOCALES = ['en', 'zh-CN', 'zh-TW', 'ja', 'ko', 'es', 'pt', 'fr', 'ru', 'it'];
const ZH_CN_DICT_LOCALES = ['zh-CN', 'zh-TW', 'ja', 'ko', 'es', 'pt', 'fr', 'ru', 'it'];

function isNonEmptyBilingualObj(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val)
    && typeof val['zh-CN'] === 'string' && val['zh-CN'].trim().length > 0
    && typeof val.en === 'string' && val.en.trim().length > 0;
}

function validatePluginLocaleParity(pluginDir, relDir) {
  const localesDir = path.join(pluginDir, 'locales');
  if (!fs.existsSync(localesDir)) return false;
  const enPath = path.join(localesDir, 'en.json');
  const zhPath = path.join(localesDir, 'zh-CN.json');
  if (!fs.existsSync(enPath) || !fs.existsSync(zhPath)) {
    throw new Error(`i18n gate: ${relDir}/locales must contain both en.json and zh-CN.json`);
  }
  const enObj = JSON.parse(fs.readFileSync(enPath, 'utf8'));
  const zhObj = JSON.parse(fs.readFileSync(zhPath, 'utf8'));
  const enKeys = Object.keys(enObj);
  const zhKeys = Object.keys(zhObj);
  const missingInZh = enKeys.filter((k) => !Object.prototype.hasOwnProperty.call(zhObj, k));
  if (missingInZh.length > 0) {
    throw new Error(`i18n gate: ${relDir}/locales/zh-CN.json missing key(s): ${missingInZh.slice(0, 5).join(', ')}`);
  }
  const missingInEn = zhKeys.filter((k) => !Object.prototype.hasOwnProperty.call(enObj, k));
  if (missingInEn.length > 0) {
    throw new Error(`i18n gate: ${relDir}/locales/en.json missing key(s): ${missingInEn.slice(0, 5).join(', ')}`);
  }
  for (const k of enKeys) {
    if (typeof enObj[k] !== 'string' || !enObj[k].trim()) {
      throw new Error(`i18n gate: ${relDir}/locales/en.json has empty value for key "${k}"`);
    }
    if (typeof zhObj[k] !== 'string' || !zhObj[k].trim()) {
      throw new Error(`i18n gate: ${relDir}/locales/zh-CN.json has empty value for key "${k}"`);
    }
  }
  return true;
}

function validateSettingsSchemaBilingual(schemaObj, relDir) {
  if (schemaObj.title !== undefined && !isNonEmptyBilingualObj(schemaObj.title)) {
    throw new Error(`i18n gate: ${relDir}/settings.schema.json root title must define non-empty zh-CN and en`);
  }
  const rawFields = [];
  if (Array.isArray(schemaObj?.fields)) {
    for (const f of schemaObj.fields) {
      if (f && typeof f === 'object') rawFields.push({ key: f.key || '(unknown)', field: f });
    }
  }
  if (schemaObj?.properties && typeof schemaObj.properties === 'object' && !Array.isArray(schemaObj.properties)) {
    for (const [k, prop] of Object.entries(schemaObj.properties)) {
      if (prop && typeof prop === 'object') rawFields.push({ key: k, field: prop });
    }
  }
  for (const { key, field } of rawFields) {
    if (field.label !== undefined && !isNonEmptyBilingualObj(field.label)) {
      throw new Error(`i18n gate: ${relDir}/settings.schema.json field "${key}.label" must define non-empty zh-CN and en`);
    }
    if (field.description !== undefined && !isNonEmptyBilingualObj(field.description)) {
      throw new Error(`i18n gate: ${relDir}/settings.schema.json field "${key}.description" must define non-empty zh-CN and en`);
    }
  }
}

function loadWebLocaleTs(filePath) {
  let src = fs.readFileSync(filePath, 'utf8');
  src = src.replace(/^\s*import\s+type\s+[^;]+;\s*$/gm, '');
  src = src.replace(/^\s*export\s+const\s+[A-Za-z0-9_]+\s*(?::\s*[A-Za-z0-9_<>\[\]]+\s*)?=\s*/m, 'module.exports = ');
  const mod = { exports: {} };
  vm.runInNewContext(src, { module: mod, exports: mod.exports });
  if (!mod.exports || typeof mod.exports !== 'object' || Array.isArray(mod.exports)) {
    throw new Error(`i18n gate: failed to parse locale object in ${filePath}`);
  }
  return mod.exports;
}

function validateWebPluginLocales(webLocalesDir, relDir = 'agy-daddy-plugin-web/web/src/i18n/locales') {
  const enPath = path.join(webLocalesDir, 'en.ts');
  if (!fs.existsSync(enPath)) {
    throw new Error(`i18n gate: missing ${relDir}/en.ts`);
  }
  const enObj = loadWebLocaleTs(enPath);
  const enKeys = Object.keys(enObj);
  if (enKeys.length === 0) {
    throw new Error(`i18n gate: ${relDir}/en.ts must not be empty`);
  }
  for (const loc of WEB_I18N_LOCALES) {
    const locPath = path.join(webLocalesDir, `${loc}.ts`);
    if (!fs.existsSync(locPath)) {
      throw new Error(`i18n gate: missing ${relDir}/${loc}.ts`);
    }
    const locObj = loadWebLocaleTs(locPath);
    const missing = enKeys.filter((k) => !Object.prototype.hasOwnProperty.call(locObj, k));
    if (missing.length > 0) {
      throw new Error(`i18n gate: ${relDir}/${loc}.ts missing key(s): ${missing.slice(0, 5).join(', ')}`);
    }
    const extra = Object.keys(locObj).filter((k) => !Object.prototype.hasOwnProperty.call(enObj, k));
    if (extra.length > 0) {
      throw new Error(`i18n gate: ${relDir}/${loc}.ts has extra key(s): ${extra.slice(0, 5).join(', ')}`);
    }
    for (const k of enKeys) {
      if (typeof locObj[k] !== 'string' || !locObj[k].trim()) {
        throw new Error(`i18n gate: ${relDir}/${loc}.ts has empty value for key "${k}"`);
      }
    }
  }
  return WEB_I18N_LOCALES.length;
}

function validateZhCnDictionaries(zhCnDataDir, relDir = 'agy-daddy-plugin-zh-cn/data') {
  for (const loc of ZH_CN_DICT_LOCALES) {
    const dictPath = path.join(zhCnDataDir, `${loc}.json`);
    if (!fs.existsSync(dictPath)) {
      throw new Error(`i18n gate: missing ${relDir}/${loc}.json`);
    }
    const dict = JSON.parse(fs.readFileSync(dictPath, 'utf8'));
    if (!dict || typeof dict !== 'object' || !dict.exact || typeof dict.exact !== 'object' || Object.keys(dict.exact).length === 0) {
      throw new Error(`i18n gate: ${relDir}/${loc}.json must contain a non-empty "exact" dictionary`);
    }
    if (dict.patterns !== undefined && !Array.isArray(dict.patterns)) {
      throw new Error(`i18n gate: ${relDir}/${loc}.json "patterns" must be an array`);
    }
  }
  return ZH_CN_DICT_LOCALES.length;
}

function extractLocalePlaceholders(str) {
  return (String(str).match(/\{[a-zA-Z0-9_.-]+\}/g) || []).sort();
}

function validateHostLocales(hostLocalesDir, relDir = 'agy-daddy-host/locales') {
  const enPath = path.join(hostLocalesDir, 'en.json');
  if (!fs.existsSync(enPath)) {
    throw new Error(`i18n gate: missing ${relDir}/en.json`);
  }
  const enObj = JSON.parse(fs.readFileSync(enPath, 'utf8'));
  if (!enObj || typeof enObj !== 'object' || Array.isArray(enObj)) {
    throw new Error(`i18n gate: ${relDir}/en.json must be a JSON object`);
  }
  const enKeys = Object.keys(enObj);
  if (enKeys.length === 0) {
    throw new Error(`i18n gate: ${relDir}/en.json must not be empty`);
  }
  const enPlaceholders = new Map();
  for (const k of enKeys) {
    if (typeof enObj[k] !== 'string' || !enObj[k].trim()) {
      throw new Error(`i18n gate: ${relDir}/en.json has empty value for key "${k}"`);
    }
    enPlaceholders.set(k, extractLocalePlaceholders(enObj[k]));
  }

  for (const loc of WEB_I18N_LOCALES) {
    const locPath = path.join(hostLocalesDir, `${loc}.json`);
    if (!fs.existsSync(locPath)) {
      throw new Error(`i18n gate: missing ${relDir}/${loc}.json`);
    }
    const locObj = JSON.parse(fs.readFileSync(locPath, 'utf8'));
    if (!locObj || typeof locObj !== 'object' || Array.isArray(locObj)) {
      throw new Error(`i18n gate: ${relDir}/${loc}.json must be a JSON object`);
    }
    const missing = enKeys.filter((k) => !Object.prototype.hasOwnProperty.call(locObj, k));
    if (missing.length > 0) {
      throw new Error(`i18n gate: ${relDir}/${loc}.json missing key(s): ${missing.slice(0, 5).join(', ')}`);
    }
    const extra = Object.keys(locObj).filter((k) => !Object.prototype.hasOwnProperty.call(enObj, k));
    if (extra.length > 0) {
      throw new Error(`i18n gate: ${relDir}/${loc}.json has extra key(s): ${extra.slice(0, 5).join(', ')}`);
    }
    for (const k of enKeys) {
      if (typeof locObj[k] !== 'string' || !locObj[k].trim()) {
        throw new Error(`i18n gate: ${relDir}/${loc}.json has empty value for key "${k}"`);
      }
      const expectedPh = enPlaceholders.get(k);
      const actualPh = extractLocalePlaceholders(locObj[k]);
      if (expectedPh.length !== actualPh.length || expectedPh.some((p, idx) => p !== actualPh[idx])) {
        throw new Error(
          `i18n gate: ${relDir}/${loc}.json placeholder mismatch for key "${k}" (expected ${JSON.stringify(expectedPh)}, got ${JSON.stringify(actualPh)})`
        );
      }
    }
  }
  return WEB_I18N_LOCALES.length;
}

function validateMonorepoI18nGate(rootDir = ROOT_DIR) {
  const dirs = fs.readdirSync(rootDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name.startsWith('agy-daddy-plugin-'))
    .map((d) => path.join(rootDir, d.name))
    .sort();
  const tplDir = path.join(rootDir, 'agy-daddy-host', 'templates', 'plugin-template');
  if (fs.existsSync(tplDir)) dirs.push(tplDir);

  let localesChecked = 0;
  let schemasChecked = 0;
  for (const dir of dirs) {
    const relDir = path.relative(rootDir, dir);
    if (validatePluginLocaleParity(dir, relDir)) {
      localesChecked++;
    }
    const manPath = path.join(dir, 'agy-plugin.json');
    const man = fs.existsSync(manPath) ? JSON.parse(fs.readFileSync(manPath, 'utf8')) : {};
    const schemaRel = man.contributes?.settings?.schema;
    const defaultSchemaPath = path.join(dir, 'settings.schema.json');
    const schemaPath = schemaRel ? path.resolve(dir, schemaRel) : (fs.existsSync(defaultSchemaPath) ? defaultSchemaPath : null);
    if (schemaPath && fs.existsSync(schemaPath)) {
      const schemaObj = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
      validateSettingsSchemaBilingual(schemaObj, relDir);
      schemasChecked++;
    }
  }

  let hostLocalesCount = 0;
  const hostLocalesDir = path.join(rootDir, 'agy-daddy-host', 'locales');
  if (fs.existsSync(hostLocalesDir)) {
    hostLocalesCount = validateHostLocales(hostLocalesDir);
  }

  let webLocalesCount = 0;
  const webLocalesDir = path.join(rootDir, 'agy-daddy-plugin-web', 'web', 'src', 'i18n', 'locales');
  if (fs.existsSync(webLocalesDir)) {
    webLocalesCount = validateWebPluginLocales(webLocalesDir);
  }

  let zhCnDictsCount = 0;
  const zhCnDataDir = path.join(rootDir, 'agy-daddy-plugin-zh-cn', 'data');
  if (fs.existsSync(zhCnDataDir)) {
    zhCnDictsCount = validateZhCnDictionaries(zhCnDataDir);
  }

  return {
    ok: true,
    hostLocalesCount,
    localesChecked,
    schemasChecked,
    webLocalesCount,
    zhCnDictsCount
  };
}

function formatKb(bytes) {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function runAnalyze() {
  console.log('=== [analyze] Bundle & tarball size analysis ===');
  const JS_GZIP_WARN_BYTES = 250 * 1024;
  const warnings = [];

  const hostBundlePath = path.join(HOST_DIR, 'dist', 'host-renderer.js');
  if (fs.existsSync(hostBundlePath)) {
    const buf = fs.readFileSync(hostBundlePath);
    const gz = zlib.gzipSync(buf).byteLength;
    console.log(`\n[Host Renderer] dist/host-renderer.js: raw=${formatKb(buf.byteLength)}, gzip=${formatKb(gz)}`);
  } else {
    warnings.push('Missing agy-daddy-host/dist/host-renderer.js (run npm run build first)');
  }

  for (const webPluginName of ['agy-daddy-plugin-remote', 'agy-daddy-plugin-web']) {
    const distWebDir = path.join(ROOT_DIR, webPluginName, 'dist', 'web');
    if (!fs.existsSync(distWebDir)) {
      warnings.push(`Missing ${webPluginName}/dist/web`);
      continue;
    }
    const files = walkFiles(distWebDir).map((f) => {
      const buf = fs.readFileSync(f);
      const gz = zlib.gzipSync(buf).byteLength;
      return {
        rel: path.relative(distWebDir, f).split(path.sep).join('/'),
        raw: buf.byteLength,
        gz
      };
    }).sort((a, b) => b.raw - a.raw);

    const totalRaw = files.reduce((s, x) => s + x.raw, 0);
    const totalGz = files.reduce((s, x) => s + x.gz, 0);
    console.log(`\n[Web UI] ${webPluginName}/dist/web (${files.length} files, total raw=${formatKb(totalRaw)}, gzip=${formatKb(totalGz)})`);
    for (const f of files) {
      const flag = f.rel.endsWith('.js') && f.gz > JS_GZIP_WARN_BYTES ? ' [WARN > 250KB gzip]' : '';
      if (flag) warnings.push(`${webPluginName}/${f.rel} gzip (${formatKb(f.gz)}) exceeds 250 KB budget`);
      console.log(`  - ${f.rel.padEnd(44)} raw=${formatKb(f.raw).padStart(9)}  gzip=${formatKb(f.gz).padStart(8)}${flag}`);
    }
  }

  console.log('\n[npm Tarball Dry-Run Summary]');
  const publishableDirs = [HOST_DIR, ...listPluginDirs(), REGISTRY_DIR];
  for (const dir of publishableDirs) {
    const res = spawnSync('npm', ['pack', '--dry-run', '--json'], {
      cwd: dir,
      encoding: 'utf8',
      shell: process.platform === 'win32'
    });
    if (res.status !== 0) {
      throw new Error(`npm pack --dry-run failed in ${path.basename(dir)}: ${res.stderr || res.stdout}`);
    }
    const parsed = JSON.parse(res.stdout);
    const info = Array.isArray(parsed)
      ? parsed[0]
      : (parsed && typeof parsed.name === 'string' ? parsed : Object.values(parsed || {})[0]);
    if (!info) {
      throw new Error(`Unexpected npm pack --dry-run --json output in ${path.basename(dir)}`);
    }
    const leaked = (info.files || [])
      .map((f) => f.path)
      .filter((p) => p.startsWith('test/') || p.startsWith('web/src/'));
    if (leaked.length > 0) {
      throw new Error(`Tarball for ${info.name} leaked forbidden dev/test files: ${leaked.slice(0, 5).join(', ')}`);
    }
    const fileCount = info.entryCount ?? (Array.isArray(info.files) ? info.files.length : 0);
    console.log(
      `  - ${String(info.name).padEnd(28)} v${String(info.version).padEnd(7)} files=${String(fileCount).padStart(3)}  size=${formatKb(info.size).padStart(9)}  unpacked=${formatKb(info.unpackedSize).padStart(9)}`
    );
  }

  if (warnings.length > 0) {
    console.warn('\n[analyze] Warnings:');
    for (const w of warnings) console.warn(`  ! ${w}`);
  }
}

function resolvePositiveIntEnv(rawValue, envName, defaultValue) {
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === '') {
    return defaultValue;
  }
  const parsed = Number(rawValue);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`Invalid ${envName}: ${JSON.stringify(rawValue)} (expected positive number)`);
  }
  return Math.floor(parsed);
}

function resolveTestTimeoutMs(rawValue = process.env.MONOREPO_TEST_TIMEOUT_MS) {
  return resolvePositiveIntEnv(rawValue, 'MONOREPO_TEST_TIMEOUT_MS', DEFAULT_TEST_TIMEOUT_MS);
}

function resolveFileTestTimeoutMs(rawValue = process.env.TEST_FILE_TIMEOUT_MS ?? process.env.MONOREPO_TEST_TIMEOUT_MS) {
  const envName = process.env.TEST_FILE_TIMEOUT_MS !== undefined && String(process.env.TEST_FILE_TIMEOUT_MS).trim() !== ''
    ? 'TEST_FILE_TIMEOUT_MS'
    : 'MONOREPO_TEST_TIMEOUT_MS';
  return resolvePositiveIntEnv(rawValue, envName, DEFAULT_TEST_TIMEOUT_MS);
}

function resolveTestMaxOldSpaceMb(rawValue = process.env.MONOREPO_TEST_MAX_OLD_SPACE_MB) {
  return resolvePositiveIntEnv(rawValue, 'MONOREPO_TEST_MAX_OLD_SPACE_MB', DEFAULT_TEST_MAX_OLD_SPACE_MB);
}

function resolveTestMaxRssMb(rawValue = process.env.MONOREPO_TEST_MAX_RSS_MB) {
  return resolvePositiveIntEnv(rawValue, 'MONOREPO_TEST_MAX_RSS_MB', DEFAULT_TEST_MAX_RSS_MB);
}

function resolveTestConcurrency(rawValue = process.env.MONOREPO_TEST_CONCURRENCY) {
  return resolvePositiveIntEnv(rawValue, 'MONOREPO_TEST_CONCURRENCY', DEFAULT_TEST_CONCURRENCY);
}

function buildTestEnv(baseEnv = process.env, { maxOldSpaceMb = resolveTestMaxOldSpaceMb(baseEnv?.MONOREPO_TEST_MAX_OLD_SPACE_MB) } = {}) {
  const existingNodeOpts = typeof baseEnv?.NODE_OPTIONS === 'string' ? baseEnv.NODE_OPTIONS.trim() : '';
  const hasHeapFlag = /(?:^|\s)--max-old-space-size(?:=|\s|$)/.test(existingNodeOpts);
  const nextNodeOpts = hasHeapFlag
    ? existingNodeOpts
    : [existingNodeOpts, `--max-old-space-size=${maxOldSpaceMb}`].filter(Boolean).join(' ');
  /** @type {NodeJS.ProcessEnv} */
  const nextEnv = {
    ...baseEnv,
    AGY_DADDY_TEST_MODE: '1',
    NODE_OPTIONS: nextNodeOpts
  };
  delete nextEnv.NODE_TEST_CONTEXT;
  return nextEnv;
}

function getProcessTreeRssMb(rootPid) {
  if (!rootPid || rootPid <= 0 || process.platform === 'win32') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    execFile('ps', ['-eo', 'pid=,ppid=,pgid=,rss='], { timeout: 1000, maxBuffer: 1024 * 1024 }, (err, stdout) => {
      if (err || !stdout) {
        resolve(null);
        return;
      }
      const rows = [];
      for (const line of stdout.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const parts = trimmed.split(/\s+/);
        if (parts.length < 4) continue;
        const pid = Number(parts[0]);
        const ppid = Number(parts[1]);
        const pgid = Number(parts[2]);
        const rssKb = Number(parts[3]);
        if (!Number.isFinite(pid) || !Number.isFinite(ppid) || !Number.isFinite(pgid) || !Number.isFinite(rssKb)) continue;
        rows.push({ pid, ppid, pgid, rssKb });
      }
      const treePids = new Set([rootPid]);
      let changed = true;
      while (changed) {
        changed = false;
        for (const r of rows) {
          if (!treePids.has(r.pid) && (r.pgid === rootPid || treePids.has(r.ppid))) {
            treePids.add(r.pid);
            changed = true;
          }
        }
      }
      let totalKb = 0;
      let matched = false;
      for (const r of rows) {
        if (treePids.has(r.pid)) {
          totalKb += r.rssKb;
          matched = true;
        }
      }
      resolve(matched ? totalKb / 1024 : null);
    });
  });
}

function killProcessTree(pid, signal = 'SIGTERM') {
  if (!pid || pid <= 0) return;
  if (process.platform === 'win32') {
    const res = spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
    if (res.status !== 0) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {}
    }
    return;
  }
  try {
    process.kill(-pid, signal);
  } catch {
    try {
      process.kill(pid, signal);
    } catch {}
  }
}

/**
 * @param {string} command
 * @param {string[]} args
 * @param {{ cwd?: string, env?: NodeJS.ProcessEnv, shell?: boolean, stdio?: import('node:child_process').StdioOptions, timeoutMs?: number, killGraceMs?: number, maxRssMb?: number | null, rssPollIntervalMs?: number }} [options]
 */
function runCommandWithTimeout(command, args, {
  cwd = ROOT_DIR,
  env = process.env,
  shell = false,
  stdio = 'inherit',
  timeoutMs = DEFAULT_TEST_TIMEOUT_MS,
  killGraceMs = DEFAULT_KILL_GRACE_MS,
  maxRssMb = null,
  rssPollIntervalMs = DEFAULT_RSS_POLL_INTERVAL_MS
} = {}) {
  return new Promise((resolve) => {
    const startMs = Date.now();
    const child = spawn(command, args, {
      cwd,
      env,
      shell,
      stdio,
      detached: process.platform !== 'win32'
    });

    let settled = false;
    let timedOut = false;
    let memoryExceeded = false;
    let peakRssMb = 0;
    let pollingRss = false;
    let timeoutTimer = null;
    let graceTimer = null;
    let rssTimer = null;
    const effectiveMaxRssMb = Number.isFinite(maxRssMb) && maxRssMb > 0 ? maxRssMb : null;

    const cleanupTimers = () => {
      if (timeoutTimer) {
        clearTimeout(timeoutTimer);
        timeoutTimer = null;
      }
      if (graceTimer) {
        clearTimeout(graceTimer);
        graceTimer = null;
      }
      if (rssTimer) {
        clearInterval(rssTimer);
        rssTimer = null;
      }
    };

    const triggerKill = () => {
      killProcessTree(child.pid, 'SIGTERM');
      graceTimer = setTimeout(() => {
        killProcessTree(child.pid, 'SIGKILL');
      }, killGraceMs);
      if (typeof graceTimer.unref === 'function') graceTimer.unref();
    };

    const finish = (result) => {
      if (settled) return;
      settled = true;
      cleanupTimers();
      resolve({
        ...result,
        memoryExceeded,
        peakRssMb: Math.round(peakRssMb * 10) / 10,
        maxRssMb: effectiveMaxRssMb,
        durationMs: Date.now() - startMs
      });
    };

    timeoutTimer = setTimeout(() => {
      timedOut = true;
      triggerKill();
    }, timeoutMs);
    if (typeof timeoutTimer.unref === 'function') timeoutTimer.unref();

    if (effectiveMaxRssMb !== null) {
      const intervalMs = Math.max(25, Number(rssPollIntervalMs) || DEFAULT_RSS_POLL_INTERVAL_MS);
      rssTimer = setInterval(async () => {
        if (pollingRss || settled || timedOut || memoryExceeded) return;
        pollingRss = true;
        try {
          const rssMb = await getProcessTreeRssMb(child.pid);
          if (rssMb !== null) {
            if (rssMb > peakRssMb) peakRssMb = rssMb;
            if (rssMb > effectiveMaxRssMb && !settled && !timedOut && !memoryExceeded) {
              memoryExceeded = true;
              triggerKill();
            }
          }
        } finally {
          pollingRss = false;
        }
      }, intervalMs);
      if (typeof rssTimer.unref === 'function') rssTimer.unref();
    }

    child.on('error', (err) => {
      finish({ status: null, signal: null, timedOut, error: err });
    });

    child.on('close', (code, signal) => {
      finish({ status: code, signal, timedOut, error: null });
    });
  });
}

async function runTests(options = {}) {
  console.log('=== [test] Running package/target test suites ===');
  const timeoutMs = options.timeoutMs !== undefined ? options.timeoutMs : resolveTestTimeoutMs();
  const fileTimeoutMs = options.timeoutMs !== undefined ? options.timeoutMs : resolveFileTestTimeoutMs();
  const killGraceMs = options.killGraceMs !== undefined ? options.killGraceMs : DEFAULT_KILL_GRACE_MS;
  const maxOldSpaceMb = options.maxOldSpaceMb !== undefined ? options.maxOldSpaceMb : resolveTestMaxOldSpaceMb();
  const maxRssMb = options.maxRssMb !== undefined ? options.maxRssMb : resolveTestMaxRssMb();
  const concurrency = options.concurrency !== undefined ? options.concurrency : resolveTestConcurrency();
  const rssPollIntervalMs = options.rssPollIntervalMs !== undefined ? options.rssPollIntervalMs : DEFAULT_RSS_POLL_INTERVAL_MS;
  const testEnv = buildTestEnv(process.env, { maxOldSpaceMb });
  const results = [];

  const recordResult = (label, res, effectiveTimeoutMs) => {
    const ok = !res.timedOut && !res.memoryExceeded && res.status === 0;
    results.push({
      label,
      ok,
      status: res.status,
      timedOut: res.timedOut,
      memoryExceeded: res.memoryExceeded,
      peakRssMb: res.peakRssMb,
      maxRssMb: res.maxRssMb,
      timeoutMs: effectiveTimeoutMs
    });
    if (res.timedOut) {
      console.error(`✖ ${label} timed out after ${effectiveTimeoutMs}ms`);
    } else if (res.memoryExceeded) {
      console.error(`✖ ${label} exceeded RSS memory limit (${res.peakRssMb}MB > ${res.maxRssMb}MB)`);
    } else if (!ok) {
      console.error(`✖ ${label} failed with exit code ${res.status}`);
    }
  };

  const targets = Array.isArray(options.targets) ? options.targets.filter(Boolean) : [];
  if (targets.length > 0) {
    const fileTargets = [];
    const dirTargets = [];
    for (const rawTarget of targets) {
      const absTarget = path.isAbsolute(rawTarget) ? rawTarget : path.resolve(ROOT_DIR, rawTarget);
      if (!fs.existsSync(absTarget)) {
        throw new Error(`Test target not found: ${rawTarget}`);
      }
      const stat = fs.statSync(absTarget);
      if (stat.isDirectory()) {
        dirTargets.push(absTarget);
      } else {
        fileTargets.push(absTarget);
      }
    }

    for (const dir of dirTargets) {
      const label = path.relative(ROOT_DIR, dir) || path.basename(dir);
      console.log(`\n--- Testing ${label} (timeout=${timeoutMs}ms, maxOldSpace=${maxOldSpaceMb}MB, maxRss=${maxRssMb}MB) ---`);
      const res = await runCommandWithTimeout('npm', ['test'], {
        cwd: dir,
        stdio: 'inherit',
        shell: process.platform === 'win32',
        env: testEnv,
        timeoutMs,
        killGraceMs,
        maxRssMb,
        rssPollIntervalMs
      });
      recordResult(label, res, timeoutMs);
    }

    for (const filePath of fileTargets) {
      const label = path.relative(ROOT_DIR, filePath);
      const extraArgs = Array.isArray(options.nodeTestArgs) ? options.nodeTestArgs : [];
      console.log(`\n--- Testing ${label} (timeout=${fileTimeoutMs}ms, concurrency=${concurrency}, maxOldSpace=${maxOldSpaceMb}MB, maxRss=${maxRssMb}MB) ---`);
      const res = await runCommandWithTimeout(
        process.execPath,
        ['--test', `--test-concurrency=${concurrency}`, ...extraArgs, filePath],
        {
          cwd: ROOT_DIR,
          stdio: 'inherit',
          env: testEnv,
          timeoutMs: fileTimeoutMs,
          killGraceMs,
          maxRssMb,
          rssPollIntervalMs
        }
      );
      recordResult(label, res, fileTimeoutMs);
    }
  } else {
    const testDirs = Array.isArray(options.testDirs)
      ? options.testDirs
      : [HOST_DIR, REGISTRY_DIR, ...listPluginDirs()];
    const scriptsTestDir = options.scriptsTestDir === undefined
      ? path.join(ROOT_DIR, 'scripts', 'test')
      : options.scriptsTestDir;

    for (const dir of testDirs) {
      const label = path.basename(dir);
      console.log(`\n--- Testing ${label} (timeout=${timeoutMs}ms, maxOldSpace=${maxOldSpaceMb}MB, maxRss=${maxRssMb}MB) ---`);
      const res = await runCommandWithTimeout('npm', ['test'], {
        cwd: dir,
        stdio: 'inherit',
        shell: process.platform === 'win32',
        env: testEnv,
        timeoutMs,
        killGraceMs,
        maxRssMb,
        rssPollIntervalMs
      });
      recordResult(label, res, timeoutMs);
    }

    if (scriptsTestDir && fs.existsSync(scriptsTestDir)) {
      const scriptTests = fs.readdirSync(scriptsTestDir).filter((f) => f.endsWith('.test.js')).sort();
      if (scriptTests.length > 0) {
        console.log(`\n--- Testing scripts/test (timeout=${timeoutMs}ms, concurrency=${concurrency}, maxOldSpace=${maxOldSpaceMb}MB, maxRss=${maxRssMb}MB) ---`);
        const res = await runCommandWithTimeout(
          process.execPath,
          ['--test', `--test-concurrency=${concurrency}`, ...scriptTests.map((f) => path.join(scriptsTestDir, f))],
          {
            cwd: ROOT_DIR,
            stdio: 'inherit',
            env: testEnv,
            timeoutMs,
            killGraceMs,
            maxRssMb,
            rssPollIntervalMs
          }
        );
        recordResult('scripts/test', res, timeoutMs);
      }
    }
  }

  console.log('\n=== [test] Summary ===');
  for (const r of results) {
    let detail = `exit=${r.status}`;
    if (r.timedOut) detail = `timed out after ${r.timeoutMs}ms`;
    else if (r.memoryExceeded) detail = `exceeded RSS ${r.peakRssMb}MB > ${r.maxRssMb}MB`;
    console.log(`${r.ok ? '✔' : '✖'} ${r.label} (${detail})`);
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`Total: ${results.length}, Passed: ${results.length - failed.length}, Failed: ${failed.length}`);
  if (failed.length > 0) {
    process.exitCode = 1;
  }
}

async function main() {
  const cmd = (process.argv[2] || '').trim();
  const extraArgs = process.argv.slice(3);
  try {
    if (cmd === 'build') {
      runBuild();
    } else if (cmd === 'gates') {
      runGates();
    } else if (cmd === 'test' || cmd === 'test-target') {
      const targets = [];
      const nodeTestArgs = [];
      for (const arg of extraArgs) {
        if (arg.startsWith('--test-name-pattern=')) nodeTestArgs.push(arg);
        else if (arg !== '--') targets.push(arg);
      }
      await runTests({ targets, nodeTestArgs });
    } else if (cmd === 'analyze') {
      runAnalyze();
    } else if (cmd === 'verify') {
      runBuild();
      runGates();
      await runTests();
    } else {
      console.error('Usage: node scripts/monorepo.js <build|gates|test|test-target|analyze|verify> [target...]');
      process.exitCode = 1;
    }
  } catch (err) {
    console.error(`[monorepo] ERROR: ${err.message}`);
    process.exitCode = 1;
  }
}

module.exports = {
  DEFAULT_TEST_TIMEOUT_MS,
  DEFAULT_TEST_MAX_OLD_SPACE_MB,
  DEFAULT_TEST_MAX_RSS_MB,
  DEFAULT_TEST_CONCURRENCY,
  stripJsComments,
  findSandboxEscapeViolations,
  extractSchemaFields,
  checkCredentialSchemaFields,
  satisfiesMinNodeEngine,
  validatePluginLocaleParity,
  validateSettingsSchemaBilingual,
  validateWebPluginLocales,
  validateZhCnDictionaries,
  validateHostLocales,
  validateMonorepoI18nGate,
  resolveTestTimeoutMs,
  resolveFileTestTimeoutMs,
  resolveTestMaxOldSpaceMb,
  resolveTestMaxRssMb,
  resolveTestConcurrency,
  buildTestEnv,
  getProcessTreeRssMb,
  killProcessTree,
  runCommandWithTimeout,
  runTests
};

if (require.main === module) {
  void main();
}
