// @ts-check
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

function resolvePathModule(platform, samplePath = '') {
  if (platform === 'win32') return path.win32;
  if (platform && platform !== 'win32') return path.posix;
  if (/^[a-zA-Z]:[\\/]/.test(String(samplePath || ''))) return path.win32;
  if (String(samplePath || '').startsWith('/')) return path.posix;
  return process.platform === 'win32' ? path.win32 : path.posix;
}

function expandHomePath(p, homeDir = os.homedir(), platform) {
  const raw = String(p || '').trim();
  if (!raw) return raw;
  if (raw === '~') return homeDir || raw;
  if (raw.startsWith('~/') || raw.startsWith('~\\')) {
    if (!homeDir) return raw;
    const pathMod = resolvePathModule(platform, homeDir);
    const sub = raw.slice(2);
    return pathMod.join(homeDir, pathMod === path.win32 ? sub.replace(/\//g, '\\') : sub.replace(/\\/g, '/'));
  }
  return raw;
}

function isRunningInWsl(env = process.env, fsImpl = fs) {
  if (env && (env.WSL_DISTRO_NAME || env.WSL_INTEROP)) return true;
  try {
    const procVersion = fsImpl.readFileSync('/proc/version', 'utf8');
    return /microsoft/i.test(procVersion);
  } catch {
    return false;
  }
}

function isWindowsMountExecutableInWsl(filePath) {
  return /^\/mnt\/[a-zA-Z]\/.*\.exe$/i.test(String(filePath || '').trim());
}

function isWindowsNtfsPath(filePath) {
  const raw = String(filePath || '').trim();
  if (!raw) return false;
  return /^[a-zA-Z]:[\\/]/.test(raw) || /^\/mnt\/[a-zA-Z](?:\/|$)/.test(raw);
}

function windowsToWslPath(winPath) {
  const raw = String(winPath || '').trim();
  if (!raw) return '';
  const uncMatch = raw.match(/^\\\\(?:wsl\$|wsl\.localhost)\\[^\\]+(.*)$/i);
  if (uncMatch) {
    const rest = (uncMatch[1] || '/').replace(/\\/g, '/');
    return rest.startsWith('/') ? rest : `/${rest}`;
  }
  const driveMatch = raw.match(/^([a-zA-Z]):[\\/](.*)$/);
  if (driveMatch) {
    const drive = driveMatch[1].toLowerCase();
    const rest = driveMatch[2].replace(/\\/g, '/').replace(/^\/+/, '');
    return rest ? `/mnt/${drive}/${rest}` : `/mnt/${drive}`;
  }
  return raw.replace(/\\/g, '/');
}

function wslToWindowsPath(wslPath, distro = 'Ubuntu', options = {}) {
  const raw = String(wslPath || '').trim();
  if (!raw) return '';
  const mntMatch = raw.match(/^\/mnt\/([a-zA-Z])(?:\/(.*))?$/);
  if (mntMatch) {
    const drive = mntMatch[1].toUpperCase();
    const rest = (mntMatch[2] || '').replace(/\//g, '\\');
    return rest ? `${drive}:\\${rest}` : `${drive}:\\`;
  }
  if (raw.startsWith('/')) {
    const prefix = options.uncPrefix || '\\\\wsl.localhost';
    const cleanDistro = String(distro || 'Ubuntu').trim() || 'Ubuntu';
    const rest = raw.replace(/\//g, '\\');
    return `${prefix}\\${cleanDistro}${rest}`;
  }
  return raw;
}

function listSemverSubdirs(baseDir, fsImpl = fs) {
  try {
    if (!baseDir || !fsImpl.existsSync(baseDir)) return [];
    const entries = fsImpl.readdirSync(baseDir, { withFileTypes: true });
    return entries
      .filter((e) => e && (typeof e.isDirectory === 'function' ? e.isDirectory() : true))
      .map((e) => String(e.name || e))
      .filter((name) => /^v?\d+\.\d+/.test(name))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  } catch {
    return [];
  }
}

function listCodexCommonBinDirs(platform = process.platform, homeDir = os.homedir(), env = process.env, fsImpl = fs) {
  const pathMod = platform === 'win32' ? path.win32 : path.posix;
  const entries = [];
  const seen = new Set();
  const pushDir = (dir, source) => {
    const clean = String(dir || '').trim();
    if (!clean) return;
    const key = platform === 'win32' ? clean.toLowerCase() : clean;
    if (seen.has(key)) return;
    seen.add(key);
    entries.push({ dir: clean, source });
  };

  if (platform === 'win32') {
    const userProfile = env.USERPROFILE || homeDir || '';
    const appData = env.APPDATA || (homeDir ? pathMod.join(homeDir, 'AppData', 'Roaming') : '');
    const localAppData = env.LOCALAPPDATA || (homeDir ? pathMod.join(homeDir, 'AppData', 'Local') : '');
    const programData = env.ProgramData || env.PROGRAMDATA || 'C:\\ProgramData';
    if (userProfile) pushDir(pathMod.join(userProfile, '.local', 'bin'), 'official-script');
    if (localAppData) pushDir(pathMod.join(localAppData, 'Programs', 'codex'), 'official-script');
    if (localAppData) pushDir(pathMod.join(localAppData, 'Microsoft', 'WinGet', 'Links'), 'winget');
    if (programData) pushDir(pathMod.join(programData, 'chocolatey', 'bin'), 'chocolatey');
    if (homeDir) pushDir(pathMod.join(homeDir, 'scoop', 'shims'), 'scoop');
    if (appData) pushDir(pathMod.join(appData, 'npm'), 'npm');
    if (localAppData) pushDir(pathMod.join(localAppData, 'pnpm'), 'pnpm');
    if (env.PNPM_HOME) pushDir(env.PNPM_HOME, 'pnpm');
    if (localAppData) pushDir(pathMod.join(localAppData, 'Yarn', 'bin'), 'yarn');
    if (env.BUN_INSTALL) pushDir(pathMod.join(env.BUN_INSTALL, 'bin'), 'bun');
    if (homeDir) pushDir(pathMod.join(homeDir, '.bun', 'bin'), 'bun');
    if (env.NVM_SYMLINK) pushDir(env.NVM_SYMLINK, 'nvm-windows');
    const nvmHome = env.NVM_HOME || (appData ? pathMod.join(appData, 'nvm') : '');
    for (const verDir of listSemverSubdirs(nvmHome, fsImpl)) {
      pushDir(pathMod.join(nvmHome, verDir), 'nvm-windows');
    }
    for (const fnmBase of [appData, localAppData]) {
      if (!fnmBase) continue;
      const fnmDir = pathMod.join(fnmBase, 'fnm', 'node-versions');
      for (const verDir of listSemverSubdirs(fnmDir, fsImpl)) {
        pushDir(pathMod.join(fnmDir, verDir, 'installation'), 'fnm');
      }
    }
    if (localAppData) pushDir(pathMod.join(localAppData, 'Volta', 'bin'), 'volta');
    if (homeDir) {
      pushDir(pathMod.join(homeDir, '.volta', 'bin'), 'volta');
      pushDir(pathMod.join(homeDir, '.local', 'share', 'mise', 'shims'), 'mise');
      pushDir(pathMod.join(homeDir, '.asdf', 'shims'), 'asdf');
    }
    if (env.npm_config_prefix) pushDir(env.npm_config_prefix, 'npm-prefix');
    return entries;
  }

  if (homeDir) {
    pushDir(pathMod.join(homeDir, '.local', 'bin'), 'official-script');
    pushDir(pathMod.join(homeDir, '.codex', 'bin'), 'official-script');
  }
  if (platform === 'darwin') {
    pushDir('/opt/homebrew/bin', 'homebrew');
    pushDir('/usr/local/bin', 'homebrew');
    pushDir('/opt/local/bin', 'macports');
  } else {
    pushDir('/home/linuxbrew/.linuxbrew/bin', 'linuxbrew');
    pushDir('/usr/local/bin', 'usr-local');
  }
  if (env.BUN_INSTALL) pushDir(pathMod.join(env.BUN_INSTALL, 'bin'), 'bun');
  if (env.PNPM_HOME) pushDir(env.PNPM_HOME, 'pnpm');
  if (homeDir) {
    const nvmBase = pathMod.join(homeDir, '.nvm', 'versions', 'node');
    for (const verDir of listSemverSubdirs(nvmBase, fsImpl)) {
      pushDir(pathMod.join(nvmBase, verDir, 'bin'), 'nvm');
    }
    const fnmBase = pathMod.join(homeDir, '.fnm', 'node-versions');
    for (const verDir of listSemverSubdirs(fnmBase, fsImpl)) {
      pushDir(pathMod.join(fnmBase, verDir, 'installation', 'bin'), 'fnm');
    }
    pushDir(pathMod.join(homeDir, '.volta', 'bin'), 'volta');
    pushDir(pathMod.join(homeDir, '.local', 'share', 'mise', 'shims'), 'mise');
    pushDir(pathMod.join(homeDir, '.asdf', 'shims'), 'asdf');
    pushDir(pathMod.join(homeDir, '.npm-global', 'bin'), 'npm');
    if (platform === 'darwin') {
      pushDir(pathMod.join(homeDir, 'Library', 'pnpm'), 'pnpm');
    }
    pushDir(pathMod.join(homeDir, '.local', 'share', 'pnpm'), 'pnpm');
    pushDir(pathMod.join(homeDir, '.yarn', 'bin'), 'yarn');
    pushDir(pathMod.join(homeDir, '.config', 'yarn', 'global', 'node_modules', '.bin'), 'yarn');
    pushDir(pathMod.join(homeDir, '.bun', 'bin'), 'bun');
  }
  if (env.npm_config_prefix) {
    pushDir(pathMod.join(env.npm_config_prefix, 'bin'), 'npm-prefix');
  }
  return entries;
}

function inspectExecutable(filePath, platform = process.platform, fsImpl = fs) {
  try {
    const stat = fsImpl.statSync(filePath);
    if (!stat.isFile()) return { ok: false, reason: 'not_a_file' };
    if (platform !== 'win32') {
      fsImpl.accessSync(filePath, fs.constants.X_OK);
    }
    return { ok: true, reason: null };
  } catch (err) {
    if (err && (err.code === 'EACCES' || err.code === 'EPERM')) {
      return { ok: false, reason: 'not_executable' };
    }
    return { ok: false, reason: 'not_found' };
  }
}

function resolveNativeCodex(command, options = {}) {
  const cleanCmd = String(command || 'codex').trim() || 'codex';
  const platform = options.platform || process.platform;
  const env = options.env || process.env;
  const fsImpl = options.fsImpl || fs;
  const homeDir = options.homeDir !== undefined ? options.homeDir : (env.HOME || env.USERPROFILE || os.homedir());
  const cwd = options.cwd || process.cwd();
  const pathMod = platform === 'win32' ? path.win32 : path.posix;
  const pathExts = platform === 'win32'
    ? String(env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').map((e) => e.trim()).filter(Boolean)
    : [''];

  const buildCandidates = (base) => {
    if (platform !== 'win32' || path.win32.extname(base).length > 0) return [base];
    return [base, ...pathExts.map((ext) => `${base}${ext.toLowerCase()}`), ...pathExts.map((ext) => `${base}${ext}`)];
  };

  const expanded = expandHomePath(cleanCmd, homeDir, platform);
  const isExplicitPath = cleanCmd === '~' || cleanCmd.startsWith('~/') || cleanCmd.startsWith('~\\')
    || expanded.includes('/') || expanded.includes('\\') || pathMod.isAbsolute(expanded);

  if (isExplicitPath) {
    const abs = pathMod.isAbsolute(expanded) ? expanded : pathMod.resolve(cwd, expanded);
    let failureReason = 'not_found';
    for (const candidate of buildCandidates(abs)) {
      const check = inspectExecutable(candidate, platform, fsImpl);
      if (check.ok) {
        return { found: true, path: candidate, resolvedPath: candidate, source: 'configured', reason: null };
      }
      if (check.reason === 'not_executable') failureReason = 'not_executable';
      else if (check.reason === 'not_a_file' && failureReason === 'not_found') failureReason = 'not_a_file';
    }
    return { found: false, path: '', resolvedPath: null, source: null, reason: failureReason };
  }

  const rawPath = String(env.PATH || env.Path || '');
  const sep = platform === 'win32' ? ';' : ':';
  const pathDirs = rawPath
    .split(sep)
    .map((d) => d.trim().replace(/^"+|"+$/g, ''))
    .filter(Boolean)
    .map((dir) => ({ dir, source: 'path' }));

  const commonDirs = listCodexCommonBinDirs(platform, homeDir, env, fsImpl);
  const seen = new Set();
  const searchDirs = [];
  for (const entry of [...pathDirs, ...commonDirs]) {
    const key = platform === 'win32' ? entry.dir.toLowerCase() : entry.dir;
    if (seen.has(key)) continue;
    seen.add(key);
    searchDirs.push(entry);
  }

  const inWsl = platform === 'linux' && (options.isWsl ?? isRunningInWsl(env, fsImpl));

  for (const entry of searchDirs) {
    const base = pathMod.join(entry.dir, cleanCmd);
    for (const candidate of buildCandidates(base)) {
      if (inWsl && options.filterWslWindowsExe !== false && isWindowsMountExecutableInWsl(candidate)) {
        continue;
      }
      const check = inspectExecutable(candidate, platform, fsImpl);
      if (check.ok) {
        return { found: true, path: candidate, resolvedPath: candidate, source: entry.source, reason: null };
      }
    }
  }
  return { found: false, path: '', resolvedPath: null, source: null, reason: 'command_not_found' };
}

function listWslDistros(options = {}) {
  const execImpl = options.execFileSync || execFileSync;
  try {
    const buf = execImpl('wsl.exe', ['-l', '-q'], {
      timeout: Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 2000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    const rawStr = Buffer.isBuffer(buf)
      ? (buf.includes(0) ? buf.toString('utf16le') : buf.toString('utf8'))
      : String(buf || '');
    const distros = rawStr
      .replace(/\0/g, '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    return { ok: true, distros };
  } catch (err) {
    return {
      ok: false,
      distros: [],
      reason: err?.code === 'ENOENT' ? 'wsl_not_found' : 'wsl_probe_failed'
    };
  }
}

function probeBinaryVersion(resolvedPath, options = {}) {
  const execImpl = options.execFileSync || execFileSync;
  const env = options.env || process.env;
  const platform = options.platform || process.platform;
  if (!resolvedPath) return null;
  try {
    const pathMod = resolvePathModule(platform, resolvedPath);
    const binDir = pathMod.dirname(resolvedPath);
    const sep = platform === 'win32' ? ';' : ':';
    const curPath = String(env.PATH || env.Path || '');
    const nextPath = curPath ? `${binDir}${sep}${curPath}` : binDir;
    const out = execImpl(resolvedPath, ['--version'], {
      timeout: 2000,
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...env, PATH: nextPath }
    });
    const firstLine = String(out || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';
    return firstLine ? firstLine.slice(0, 80) : null;
  } catch {
    return null;
  }
}

function probeWslCodex(options = {}) {
  const execImpl = options.execFileSync || execFileSync;
  const distro = String(options.wslDistro || '').trim();
  const explicitBin = String(options.binPath || '').trim();
  const distroArgs = distro ? ['-d', distro] : [];

  const shellProbe = explicitBin
    ? `BIN=${JSON.stringify(explicitBin)}; if [ -x "$BIN" ]; then printf '%s\\n' "$BIN"; "$BIN" --version 2>/dev/null | head -n1; exit 0; else exit 2; fi`
    : [
        'CAND=""',
        'if command -v codex >/dev/null 2>&1; then',
        '  P=$(command -v codex)',
        '  case "$P" in /mnt/[a-zA-Z]/*.exe|/mnt/[a-zA-Z]/*/*.exe) ;; *) CAND="$P" ;; esac',
        'fi',
        'if [ -z "$CAND" ]; then',
        '  for P in "$HOME/.local/bin/codex" "$HOME/.codex/bin/codex" "/home/linuxbrew/.linuxbrew/bin/codex" "/usr/local/bin/codex" "$HOME/.volta/bin/codex" "$HOME/.local/share/mise/shims/codex" "$HOME/.asdf/shims/codex" "$HOME/.npm-global/bin/codex" "$HOME/.local/share/pnpm/codex" "$HOME/.yarn/bin/codex" "$HOME/.bun/bin/codex"; do',
        '    if [ -x "$P" ]; then CAND="$P"; break; fi',
        '  done',
        'fi',
        'if [ -z "$CAND" ] && [ -d "$HOME/.nvm/versions/node" ]; then',
        '  for P in "$HOME"/.nvm/versions/node/*/bin/codex; do',
        '    if [ -x "$P" ]; then CAND="$P"; break; fi',
        '  done',
        'fi',
        'if [ -n "$CAND" ]; then printf "%s\\n" "$CAND"; "$CAND" --version 2>/dev/null | head -n1; exit 0; fi',
        'exit 1'
      ].join('\n');

  try {
    const out = execImpl('wsl.exe', [...distroArgs, '--', 'sh', '-lc', shellProbe], {
      timeout: Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 4000,
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    const lines = String(out || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) {
      return { found: false, target: 'wsl', wsl: true, wslDistro: distro || null, path: '', resolvedPath: null, version: null, reason: 'command_not_found' };
    }
    const resolvedPath = lines[0];
    const version = lines[1] ? lines[1].slice(0, 80) : null;
    return {
      found: true,
      target: 'wsl',
      wsl: true,
      wslDistro: distro || null,
      path: resolvedPath,
      resolvedPath,
      source: explicitBin ? 'configured' : 'wsl',
      version,
      reason: null
    };
  } catch (err) {
    return {
      found: false,
      target: 'wsl',
      wsl: true,
      wslDistro: distro || null,
      path: '',
      resolvedPath: null,
      version: null,
      reason: err?.status === 2 ? 'not_found' : 'command_not_found'
    };
  }
}

function probeCodexRuntime(options = {}) {
  const platform = options.platform || process.platform;
  const env = options.env || process.env;
  const fsImpl = options.fsImpl || fs;
  const homeDir = options.homeDir !== undefined ? options.homeDir : (env.HOME || env.USERPROFILE || os.homedir());
  const binPath = typeof options.binPath === 'string' ? options.binPath.trim() : '';
  const runtimeTarget = ['auto', 'native', 'wsl'].includes(options.runtimeTarget) ? options.runtimeTarget : 'auto';
  const wslDistro = typeof options.wslDistro === 'string' ? options.wslDistro.trim() : '';

  if (platform === 'win32') {
    if (runtimeTarget === 'wsl') {
      const distrosRes = options.listWslDistros ? options.listWslDistros() : listWslDistros(options);
      const effectiveDistro = wslDistro || (distrosRes.distros && distrosRes.distros[0]) || '';
      if (!distrosRes.ok && !effectiveDistro) {
        return {
          ok: true,
          found: false,
          target: 'wsl',
          wsl: true,
          wslDistro: null,
          path: '',
          resolvedPath: null,
          version: null,
          reason: distrosRes.reason || 'wsl_not_found'
        };
      }
      const wslRes = probeWslCodex({ ...options, wslDistro: effectiveDistro, binPath });
      return { ok: true, ...wslRes, distros: distrosRes.distros || [] };
    }

    const nativeRes = resolveNativeCodex(binPath || 'codex', {
      platform,
      env,
      fsImpl,
      homeDir,
      cwd: options.cwd
    });
    if (nativeRes.found) {
      const version = options.includeVersion === false
        ? null
        : probeBinaryVersion(nativeRes.resolvedPath, { execFileSync: options.execFileSync, env, platform });
      return {
        ok: true,
        ...nativeRes,
        target: 'native',
        wsl: false,
        wslDistro: null,
        version
      };
    }

    if (runtimeTarget === 'native' || binPath) {
      return {
        ok: true,
        ...nativeRes,
        target: 'native',
        wsl: false,
        wslDistro: null,
        version: null
      };
    }

    // runtimeTarget === 'auto' fallback to WSL when native Windows codex.exe is unavailable
    const distrosRes = options.listWslDistros ? options.listWslDistros() : listWslDistros(options);
    const effectiveDistro = wslDistro || (distrosRes.distros && distrosRes.distros[0]) || '';
    if (distrosRes.ok || effectiveDistro) {
      const wslRes = probeWslCodex({ ...options, wslDistro: effectiveDistro, binPath: '' });
      if (wslRes.found) {
        return { ok: true, ...wslRes, distros: distrosRes.distros || [] };
      }
    }
    return {
      ok: true,
      ...nativeRes,
      target: 'native',
      wsl: false,
      wslDistro: null,
      version: null,
      distros: distrosRes.distros || []
    };
  }

  // macOS / Linux (including Host running inside WSL)
  const nativeRes = resolveNativeCodex(binPath || 'codex', {
    platform,
    env,
    fsImpl,
    homeDir,
    cwd: options.cwd,
    isWsl: options.isWsl,
    filterWslWindowsExe: true
  });
  const version = nativeRes.found && options.includeVersion !== false
    ? probeBinaryVersion(nativeRes.resolvedPath, { execFileSync: options.execFileSync, env, platform })
    : null;
  return {
    ok: true,
    ...nativeRes,
    target: 'native',
    wsl: false,
    wslDistro: null,
    version
  };
}

module.exports = {
  resolvePathModule,
  expandHomePath,
  isRunningInWsl,
  isWindowsMountExecutableInWsl,
  isWindowsNtfsPath,
  windowsToWslPath,
  wslToWindowsPath,
  listCodexCommonBinDirs,
  resolveNativeCodex,
  listWslDistros,
  probeWslCodex,
  probeCodexRuntime,
  probeBinaryVersion
};
