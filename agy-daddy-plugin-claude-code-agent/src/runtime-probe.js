// @ts-check
'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function expandHomePath(rawPath, homeDir = os.homedir()) {
  const input = String(rawPath || '').trim();
  if (!input || !homeDir) return input;
  if (input === '~') return homeDir;
  if (input.startsWith('~/') || input.startsWith('~\\')) {
    return path.join(homeDir, input.slice(2));
  }
  return input;
}

function isWindowsBatchFile(filePath) {
  return /\.(?:cmd|bat)$/i.test(String(filePath || '').trim());
}

function inspectExecutablePath(candidatePath, platform = process.platform, fsImpl = fs) {
  try {
    const stat = fsImpl.statSync(candidatePath);
    if (!stat.isFile()) {
      return { ok: false, reason: 'not_a_file' };
    }
    if (platform !== 'win32') {
      fsImpl.accessSync(candidatePath, fs.constants.X_OK);
    }
    return { ok: true, reason: null };
  } catch (err) {
    if (err && (err.code === 'EACCES' || err.code === 'EPERM')) {
      return { ok: false, reason: 'not_executable' };
    }
    return { ok: false, reason: 'not_found' };
  }
}

function listVersionSubdirs(baseDir, fsImpl = fs) {
  try {
    const entries = fsImpl.readdirSync(baseDir, { withFileTypes: true });
    return entries
      .filter((e) => e && (e.isDirectory() || e.isSymbolicLink()))
      .map((e) => e.name)
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true, sensitivity: 'base' }));
  } catch {
    return [];
  }
}

function listVersionFiles(baseDir, fsImpl = fs) {
  try {
    const entries = fsImpl.readdirSync(baseDir, { withFileTypes: true });
    return entries
      .filter((e) => e && (e.isFile() || e.isSymbolicLink()))
      .map((e) => e.name)
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true, sensitivity: 'base' }));
  } catch {
    return [];
  }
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

function isWindowsNtfsPath(targetPath) {
  const raw = String(targetPath || '').trim();
  if (!raw) return false;
  return /^[a-zA-Z]:[\\/]/.test(raw) || /^\/mnt\/[a-zA-Z](?:\/|$)/.test(raw);
}

function listWslDistros(options = {}) {
  const execImpl = options.execFileSync || execFileSync;
  try {
    const buf = execImpl('wsl.exe', ['-l', '-q'], {
      timeout: Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 2500,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    const rawStr = Buffer.isBuffer(buf)
      ? (buf.includes(0) ? buf.toString('utf16le') : buf.toString('utf8'))
      : String(buf || '');
    const distros = rawStr
      .replace(/\0/g, '')
      .split(/\r?\n/)
      .map((line) => line.trim())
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

function listClaudeBinDirs(platform = process.platform, homeDir = os.homedir(), env = process.env, fsImpl = fs) {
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

    // Official Native Installer (Windows)
    if (userProfile) pushDir(pathMod.join(userProfile, '.local', 'bin'), 'official-native');
    if (localAppData) pushDir(pathMod.join(localAppData, 'Programs', 'claude-code'), 'official-native');
    if (userProfile) pushDir(pathMod.join(userProfile, '.claude', 'local'), 'official-native');

    // Package managers (WinGet, Scoop, Chocolatey)
    if (localAppData) pushDir(pathMod.join(localAppData, 'Microsoft', 'WinGet', 'Links'), 'winget');
    if (homeDir) pushDir(pathMod.join(homeDir, 'scoop', 'shims'), 'scoop');
    if (programData) pushDir(pathMod.join(programData, 'chocolatey', 'bin'), 'chocolatey');

    // JS runtimes & version managers
    if (env.BUN_INSTALL) pushDir(pathMod.join(env.BUN_INSTALL, 'bin'), 'bun');
    if (homeDir) pushDir(pathMod.join(homeDir, '.bun', 'bin'), 'bun');
    if (appData) pushDir(pathMod.join(appData, 'npm'), 'npm');
    if (env.npm_config_prefix) pushDir(env.npm_config_prefix, 'npm-prefix');
    if (env.PNPM_HOME) pushDir(env.PNPM_HOME, 'pnpm');
    if (localAppData) pushDir(pathMod.join(localAppData, 'pnpm'), 'pnpm');
    if (localAppData) pushDir(pathMod.join(localAppData, 'Yarn', 'bin'), 'yarn');
    if (env.NVM_SYMLINK) pushDir(env.NVM_SYMLINK, 'nvm-windows');
    const nvmHome = env.NVM_HOME || (appData ? pathMod.join(appData, 'nvm') : '');
    for (const verDir of listVersionSubdirs(nvmHome, fsImpl)) {
      pushDir(pathMod.join(nvmHome, verDir), 'nvm-windows');
    }
    for (const fnmBase of [appData, localAppData]) {
      if (!fnmBase) continue;
      const fnmDir = pathMod.join(fnmBase, 'fnm', 'node-versions');
      for (const verDir of listVersionSubdirs(fnmDir, fsImpl)) {
        pushDir(pathMod.join(fnmDir, verDir, 'installation'), 'fnm');
      }
    }
    if (localAppData) pushDir(pathMod.join(localAppData, 'Volta', 'bin'), 'volta');
    if (homeDir) {
      pushDir(pathMod.join(homeDir, '.volta', 'bin'), 'volta');
      pushDir(pathMod.join(homeDir, '.local', 'share', 'mise', 'shims'), 'mise');
      pushDir(pathMod.join(homeDir, '.asdf', 'shims'), 'asdf');
    }
    return entries;
  }

  // POSIX (macOS, Linux, WSL)
  // Official Native Installer
  if (homeDir) {
    pushDir(pathMod.join(homeDir, '.local', 'bin'), 'official-native');
    pushDir(pathMod.join(homeDir, '.claude', 'local'), 'official-native');
  }

  // Package managers
  if (platform === 'darwin') {
    pushDir('/opt/homebrew/bin', 'homebrew');
    pushDir('/usr/local/bin', 'homebrew');
    pushDir('/opt/local/bin', 'macports');
  } else {
    pushDir('/home/linuxbrew/.linuxbrew/bin', 'linuxbrew');
    pushDir('/usr/local/bin', 'usr-local');
  }

  // JS runtimes & version managers
  if (env.BUN_INSTALL) pushDir(pathMod.join(env.BUN_INSTALL, 'bin'), 'bun');
  if (homeDir) pushDir(pathMod.join(homeDir, '.bun', 'bin'), 'bun');
  if (env.npm_config_prefix) pushDir(pathMod.join(env.npm_config_prefix, 'bin'), 'npm-prefix');
  if (env.PNPM_HOME) pushDir(env.PNPM_HOME, 'pnpm');

  if (homeDir) {
    pushDir(pathMod.join(homeDir, '.npm-global', 'bin'), 'npm');
    if (platform === 'darwin') {
      pushDir(pathMod.join(homeDir, 'Library', 'pnpm'), 'pnpm');
    }
    pushDir(pathMod.join(homeDir, '.local', 'share', 'pnpm'), 'pnpm');
    pushDir(pathMod.join(homeDir, '.yarn', 'bin'), 'yarn');
    pushDir(pathMod.join(homeDir, '.config', 'yarn', 'global', 'node_modules', '.bin'), 'yarn');

    const nvmBase = pathMod.join(homeDir, '.nvm', 'versions', 'node');
    for (const verDir of listVersionSubdirs(nvmBase, fsImpl)) {
      pushDir(pathMod.join(nvmBase, verDir, 'bin'), 'nvm');
    }
    const fnmBase = pathMod.join(homeDir, '.fnm', 'node-versions');
    for (const verDir of listVersionSubdirs(fnmBase, fsImpl)) {
      pushDir(pathMod.join(fnmBase, verDir, 'installation', 'bin'), 'fnm');
    }
    pushDir(pathMod.join(homeDir, '.volta', 'bin'), 'volta');
    pushDir(pathMod.join(homeDir, '.local', 'share', 'mise', 'shims'), 'mise');
    pushDir(pathMod.join(homeDir, '.asdf', 'shims'), 'asdf');
  }
  return entries;
}

function resolveNativeCommand(command, options = {}) {
  const cleanCmd = String(command || '').trim();
  if (!cleanCmd || cleanCmd.includes('\0')) {
    return { found: false, command: cleanCmd, resolvedPath: null, source: null, reason: 'invalid_command' };
  }
  const platform = options.platform || process.platform;
  const env = options.env && typeof options.env === 'object' ? options.env : process.env;
  const fsImpl = options.fsImpl || fs;
  const homeDir = options.homeDir !== undefined
    ? options.homeDir
    : (env.HOME || env.USERPROFILE || os.homedir());
  const cwd = typeof options.cwd === 'string' && options.cwd.trim() ? options.cwd.trim() : process.cwd();
  const pathMod = platform === 'win32' ? path.win32 : path.posix;
  const pathExts = platform === 'win32'
    ? String(env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').map((e) => e.trim()).filter(Boolean)
    : [''];

  const buildCandidates = (basePath) => {
    if (platform !== 'win32') return [basePath];
    if (path.win32.extname(basePath).length > 0) return [basePath];
    return [basePath, ...pathExts.map((ext) => `${basePath}${ext.toLowerCase()}`), ...pathExts.map((ext) => `${basePath}${ext}`)];
  };

  const expandedCmd = expandHomePath(cleanCmd, homeDir);
  const isExplicit = cleanCmd === '~' || cleanCmd.startsWith('~/') || cleanCmd.startsWith('~\\')
    || expandedCmd.includes('/') || expandedCmd.includes('\\') || pathMod.isAbsolute(expandedCmd);

  if (isExplicit) {
    const abs = pathMod.isAbsolute(expandedCmd) ? expandedCmd : pathMod.resolve(cwd, expandedCmd);
    let failureReason = 'not_found';
    for (const candidate of buildCandidates(abs)) {
      const check = inspectExecutablePath(candidate, platform, fsImpl);
      if (check.ok) {
        return { found: true, command: cleanCmd, resolvedPath: candidate, source: 'configured', reason: null };
      }
      if (check.reason === 'not_executable') failureReason = 'not_executable';
      else if (check.reason === 'not_a_file' && failureReason === 'not_found') failureReason = 'not_a_file';
    }
    return { found: false, command: cleanCmd, resolvedPath: null, source: null, reason: failureReason };
  }

  const rawPath = String(env.PATH || env.Path || '');
  const sep = platform === 'win32' ? ';' : ':';
  const pathDirs = rawPath
    .split(sep)
    .map((d) => d.trim().replace(/^"+|"+$/g, ''))
    .filter(Boolean)
    .map((dir) => ({ dir, source: 'path' }));

  const commonDirs = listClaudeBinDirs(platform, homeDir, env, fsImpl);
  const seen = new Set();
  const searchDirs = [];
  for (const entry of [...pathDirs, ...commonDirs]) {
    const dir = String(entry?.dir || '').trim();
    if (!dir) continue;
    const key = platform === 'win32' ? dir.toLowerCase() : dir;
    if (seen.has(key)) continue;
    seen.add(key);
    searchDirs.push({ dir, source: entry.source || 'path' });
  }

  const inWsl = platform === 'linux' && (options.isWsl ?? isRunningInWsl(env, fsImpl));
  for (const entry of searchDirs) {
    const base = pathMod.join(entry.dir, cleanCmd);
    for (const candidate of buildCandidates(base)) {
      if (inWsl && options.filterWslWindowsExe !== false && isWindowsMountExecutableInWsl(candidate)) {
        continue;
      }
      const check = inspectExecutablePath(candidate, platform, fsImpl);
      if (check.ok) {
        return { found: true, command: cleanCmd, resolvedPath: candidate, source: entry.source, reason: null };
      }
    }
  }

  // Official native installer versioned binaries: ~/.local/share/claude/versions/*
  if (platform !== 'win32' && homeDir && cleanCmd === 'claude') {
    const versionsDir = pathMod.join(homeDir, '.local', 'share', 'claude', 'versions');
    for (const verName of listVersionFiles(versionsDir, fsImpl)) {
      const candidate = pathMod.join(versionsDir, verName);
      const check = inspectExecutablePath(candidate, platform, fsImpl);
      if (check.ok) {
        return { found: true, command: cleanCmd, resolvedPath: candidate, source: 'official-native-versions', reason: null };
      }
    }
  }

  return { found: false, command: cleanCmd, resolvedPath: null, source: null, reason: 'command_not_found' };
}

function probeBinaryVersion(resolvedPath, options = {}) {
  if (!resolvedPath) return null;
  const execImpl = options.execFileSync || execFileSync;
  const env = options.env || process.env;
  const platform = options.platform || process.platform;
  try {
    const binDir = path.dirname(resolvedPath);
    const sep = platform === 'win32' ? ';' : ':';
    const curPath = String(env.PATH || env.Path || '');
    const nextPath = curPath ? `${binDir}${sep}${curPath}` : binDir;
    const isWinBatch = platform === 'win32' && isWindowsBatchFile(resolvedPath);
    const execCmd = isWinBatch ? (env.ComSpec || 'cmd.exe') : resolvedPath;
    const execArgs = isWinBatch ? ['/d', '/c', resolvedPath, '--version'] : ['--version'];
    const out = execImpl(execCmd, execArgs, {
      timeout: 3000,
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

function probeCommandInWsl(commandName, options = {}) {
  const execImpl = options.execFileSync || execFileSync;
  const distro = typeof options.wslDistro === 'string' ? options.wslDistro.trim() : '';
  const explicitPath = typeof options.explicitPath === 'string' ? options.explicitPath.trim() : '';
  const targetCmd = explicitPath || commandName;
  const escaped = targetCmd.replace(/'/g, "'\\''");
  const script = explicitPath
    ? `if [ -x '${escaped}' ]; then echo '${escaped}'; '${escaped}' --version 2>/dev/null | head -n1; exit 0; else exit 1; fi`
    : `found=$(command -v '${escaped}' 2>/dev/null || true); if [ -n "$found" ] && [ -x "$found" ]; then case "$found" in /mnt/[a-zA-Z]/*.exe) found="";; esac; fi; if [ -z "$found" ]; then for p in "$HOME/.local/bin/${escaped}" "$HOME/.claude/local/${escaped}" "$HOME/.bun/bin/${escaped}" "$HOME/.nvm/versions/node"/*/bin/"${escaped}" "$HOME/.fnm/node-versions"/*/installation/bin/"${escaped}" "$HOME/.volta/bin/${escaped}" "$HOME/.local/share/mise/shims/${escaped}" "$HOME/.asdf/shims/${escaped}" "$HOME/.npm-global/bin/${escaped}" "/home/linuxbrew/.linuxbrew/bin/${escaped}" "/usr/local/bin/${escaped}"; do if [ -x "$p" ]; then found="$p"; break; fi; done; fi; if [ -n "$found" ]; then echo "$found"; "$found" --version 2>/dev/null | head -n1; exit 0; fi; exit 1`;

  const wslArgs = [];
  if (distro) wslArgs.push('-d', distro);
  wslArgs.push('sh', '-lc', script);

  try {
    const out = execImpl('wsl.exe', wslArgs, {
      timeout: Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 4000,
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    const lines = String(out || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (!lines[0]) {
      return { found: false, resolvedPath: null, version: null, reason: 'command_not_found' };
    }
    return {
      found: true,
      resolvedPath: lines[0],
      version: lines[1] ? lines[1].slice(0, 80) : null,
      source: 'wsl',
      reason: null
    };
  } catch (err) {
    return {
      found: false,
      resolvedPath: null,
      version: null,
      source: 'wsl',
      reason: err?.code === 'ENOENT' ? 'wsl_not_found' : 'command_not_found'
    };
  }
}

function buildWslNtfsHint(worktreePath) {
  if (!isWindowsNtfsPath(worktreePath)) return null;
  return {
    code: 'WSL_NTFS_WORKTREE',
    'zh-CN': '提示：当前 Worktree 位于 Windows NTFS 分区（/mnt/<drive>），WSL 跨文件系统 I/O 较慢且可能受行尾/权限位差异影响；建议将仓库放在 WSL Linux 文件系统（如 ~/projects）以获得最佳性能。',
    en: 'Hint: Worktree is on a Windows NTFS mount (/mnt/<drive>). Cross-filesystem I/O in WSL is slower and may hit line-ending/permission differences; consider placing repos inside the WSL filesystem (e.g. ~/projects).'
  };
}

function probeClaudeRuntime(options = {}) {
  const platform = options.platform || process.platform;
  const runtimeTarget = ['auto', 'native', 'wsl'].includes(options.runtimeTarget) ? options.runtimeTarget : 'auto';
  const wslDistro = typeof options.wslDistro === 'string' ? options.wslDistro.trim() : '';
  const binPath = typeof options.binPath === 'string' ? options.binPath.trim() : '';
  const worktreePath = typeof options.worktreePath === 'string' ? options.worktreePath.trim() : '';

  const hints = [];
  const inWsl = platform === 'linux' && (options.isWsl ?? isRunningInWsl(options.env, options.fsImpl));
  if (inWsl) {
    const ntfsHint = buildWslNtfsHint(worktreePath);
    if (ntfsHint) hints.push(ntfsHint);
  }

  if (runtimeTarget !== 'wsl') {
    const nativeRes = resolveNativeCommand(binPath || 'claude', {
      platform,
      env: options.env,
      fsImpl: options.fsImpl,
      homeDir: options.homeDir,
      cwd: options.cwd,
      isWsl: inWsl,
      filterWslWindowsExe: true
    });
    if (nativeRes.found || runtimeTarget === 'native' || platform !== 'win32') {
      const version = nativeRes.found && options.includeVersion !== false
        ? probeBinaryVersion(nativeRes.resolvedPath, options)
        : null;
      return {
        ok: true,
        found: nativeRes.found,
        target: 'native',
        inWsl,
        wslDistro: null,
        command: nativeRes.command,
        path: nativeRes.resolvedPath || '',
        resolvedPath: nativeRes.resolvedPath,
        source: nativeRes.source,
        reason: nativeRes.reason,
        version,
        hints
      };
    }
  }

  // Windows WSL mode (explicit runtimeTarget='wsl' or auto fallback)
  const distrosRes = listWslDistros({ execFileSync: options.execFileSync });
  const targetDistro = wslDistro || distrosRes.distros[0] || '';
  if (!distrosRes.ok && distrosRes.reason === 'wsl_not_found') {
    return {
      ok: true,
      found: false,
      target: 'wsl',
      inWsl: false,
      wslDistro: targetDistro || null,
      command: binPath || 'claude',
      path: '',
      resolvedPath: null,
      source: 'wsl',
      reason: 'wsl_not_found',
      version: null,
      distros: [],
      hints
    };
  }

  const wslProbe = probeCommandInWsl('claude', {
    wslDistro: targetDistro,
    explicitPath: binPath && !/^[a-zA-Z]:[\\/]/.test(binPath) ? binPath : '',
    execFileSync: options.execFileSync
  });
  const ntfsHint = buildWslNtfsHint(worktreePath);
  if (ntfsHint) hints.push(ntfsHint);

  return {
    ok: true,
    found: wslProbe.found,
    target: 'wsl',
    inWsl: false,
    wslDistro: targetDistro || null,
    distros: distrosRes.distros,
    command: binPath || 'claude',
    path: wslProbe.resolvedPath || '',
    resolvedPath: wslProbe.resolvedPath,
    source: wslProbe.source,
    reason: wslProbe.reason,
    version: wslProbe.version,
    hints
  };
}

function probeAcpBridge(options = {}) {
  const platform = options.platform || process.platform;
  const runtimeTarget = ['auto', 'native', 'wsl'].includes(options.runtimeTarget) ? options.runtimeTarget : 'auto';
  const wslDistro = typeof options.wslDistro === 'string' ? options.wslDistro.trim() : '';
  const acpBridgePath = typeof options.acpBridgePath === 'string' ? options.acpBridgePath.trim() : '';
  const allowNpxBridge = options.allowNpxBridge !== false;

  if (runtimeTarget === 'wsl' && platform === 'win32') {
    const wslRes = probeCommandInWsl('claude-agent-acp', {
      wslDistro,
      explicitPath: acpBridgePath,
      execFileSync: options.execFileSync
    });
    const npxRes = !wslRes.found && allowNpxBridge
      ? probeCommandInWsl('npx', { wslDistro, execFileSync: options.execFileSync })
      : { found: false };
    return {
      ok: true,
      found: wslRes.found,
      target: 'wsl',
      wslDistro: wslDistro || null,
      path: wslRes.resolvedPath || '',
      resolvedPath: wslRes.resolvedPath,
      version: wslRes.version,
      source: wslRes.source,
      reason: wslRes.reason,
      npxAvailable: Boolean(npxRes.found),
      npxPath: npxRes.resolvedPath || '',
      canUseNpx: Boolean(!wslRes.found && allowNpxBridge && npxRes.found)
    };
  }

  const nativeRes = resolveNativeCommand(acpBridgePath || 'claude-agent-acp', {
    platform,
    env: options.env,
    fsImpl: options.fsImpl,
    homeDir: options.homeDir,
    cwd: options.cwd
  });
  const version = nativeRes.found && options.includeVersion !== false
    ? probeBinaryVersion(nativeRes.resolvedPath, options)
    : null;
  const npxRes = !nativeRes.found && allowNpxBridge
    ? resolveNativeCommand('npx', {
        platform,
        env: options.env,
        fsImpl: options.fsImpl,
        homeDir: options.homeDir,
        cwd: options.cwd
      })
    : { found: false };

  return {
    ok: true,
    found: nativeRes.found,
    target: 'native',
    wslDistro: null,
    path: nativeRes.resolvedPath || '',
    resolvedPath: nativeRes.resolvedPath,
    version,
    source: nativeRes.source,
    reason: nativeRes.reason,
    npxAvailable: Boolean(npxRes.found),
    npxPath: npxRes.resolvedPath || '',
    canUseNpx: Boolean(!nativeRes.found && allowNpxBridge && npxRes.found)
  };
}

module.exports = {
  expandHomePath,
  isWindowsBatchFile,
  inspectExecutablePath,
  isRunningInWsl,
  isWindowsMountExecutableInWsl,
  isWindowsNtfsPath,
  windowsToWslPath,
  wslToWindowsPath,
  listWslDistros,
  listClaudeBinDirs,
  resolveNativeCommand,
  probeCommandInWsl,
  probeClaudeRuntime,
  probeAcpBridge
};
