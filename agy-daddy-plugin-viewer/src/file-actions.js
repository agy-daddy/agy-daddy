// @ts-check
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { ERROR_CODES, safeErrorPayload } = require('./constants');
const {
  validatePathAccess,
  isInsideAnyRoot,
  isSensitiveSystemOrCredentialPath,
  resolveRealPath
} = require('./path-guard');

const BLOCKED_EXECUTABLE_EXTENSIONS = new Set([
  '.command', '.app', '.pkg', '.exe', '.bat', '.cmd', '.sh', '.dmg',
  '.msi', '.vbs', '.vbe', '.ps1', '.psm1', '.scr', '.com', '.pif',
  '.jar', '.deb', '.rpm', '.appimage', '.run', '.workflow', '.action',
  '.scpt', '.osascript', '.csh', '.zsh', '.fish', '.ksh', '.hta',
  '.cpl', '.msc', '.inf', '.reg'
]);

const EDITOR_CATALOG = Object.freeze([
  { id: 'vscode', name: 'VS Code', kind: 'editor', supportsLineCol: true },
  { id: 'cursor', name: 'Cursor', kind: 'editor', supportsLineCol: true },
  { id: 'windsurf', name: 'Windsurf', kind: 'editor', supportsLineCol: true },
  { id: 'trae', name: 'Trae', kind: 'editor', supportsLineCol: true },
  { id: 'zed', name: 'Zed', kind: 'editor', supportsLineCol: true },
  { id: 'sublime', name: 'Sublime Text', kind: 'editor', supportsLineCol: true },
  { id: 'xcode', name: 'Xcode', kind: 'editor', supportsLineCol: true },
  { id: 'jetbrains', name: 'JetBrains IDE', kind: 'editor', supportsLineCol: true },
  { id: 'iterm2', name: 'iTerm2', kind: 'terminal', supportsLineCol: false },
  { id: 'ghostty', name: 'Ghostty', kind: 'terminal', supportsLineCol: false },
  { id: 'warp', name: 'Warp', kind: 'terminal', supportsLineCol: false },
  { id: 'terminal', name: 'Terminal', kind: 'terminal', supportsLineCol: false }
]);

function defaultExecFileAsync(bin, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(bin, args, { shell: false, windowsHide: true, timeout: 10_000, ...opts }, (err, stdout, stderr) => {
      if (err) {
        resolve({ ok: false, error: err.message, code: err.code, stdout: String(stdout || ''), stderr: String(stderr || '') });
      } else {
        resolve({ ok: true, stdout: String(stdout || ''), stderr: String(stderr || '') });
      }
    });
  });
}

function parsePositiveInt(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 10_000_000) return null;
  return n;
}

/**
 * Parses a raw path/URI string that may include trailing :line, :line:col, #Lline, or #LlineCcol.
 */
function parsePathInput(rawInput, defaultLine = null, defaultCol = null) {
  let text = String(rawInput || '').trim();
  let line = parsePositiveInt(defaultLine);
  let col = parsePositiveInt(defaultCol);

  if (!text) {
    return { cleanPath: '', line, col };
  }

  // Strip surrounding quotes if present
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    text = text.slice(1, -1).trim();
  }

  // Match #L12C3, #L12-L20, #L12
  const hashMatch = text.match(/#L(\d+)(?:C(\d+)|-L\d+(?:C\d+)?)?$/i);
  if (hashMatch) {
    if (line === null) line = parsePositiveInt(hashMatch[1]);
    if (col === null && hashMatch[2]) col = parsePositiveInt(hashMatch[2]);
    text = text.slice(0, hashMatch.index);
  } else {
    // Match :line:col or :line at end (avoid stripping Windows drive letter like C:\)
    const colonMatch = text.match(/:(\d+)(?::(\d+))?$/);
    if (colonMatch) {
      const prefix = text.slice(0, colonMatch.index);
      if (prefix && !/^[A-Za-z]$/.test(prefix)) {
        if (line === null) line = parsePositiveInt(colonMatch[1]);
        if (col === null && colonMatch[2]) col = parsePositiveInt(colonMatch[2]);
        text = prefix;
      }
    }
  }

  return { cleanPath: text, line, col };
}

function isExecutableOrInstallerPath(targetPath, stat = null) {
  if (!targetPath || typeof targetPath !== 'string') return false;
  const normalized = targetPath.replace(/[\\/]+$/, '');
  const ext = path.extname(normalized).toLowerCase();
  if (BLOCKED_EXECUTABLE_EXTENSIONS.has(ext)) {
    return true;
  }
  if (stat && typeof stat.isDirectory === 'function' && stat.isDirectory() && ext === '.app') {
    return true;
  }
  return false;
}

function isRemoteSshRequest(body = {}, host = null) {
  if (body?.isRemote === true) return true;
  if (host?.window?.isRemote === true) return true;
  const candidates = [
    body?.rawPath,
    body?.filePath,
    body?.workspaceUri,
    body?.remoteAuthority,
    host?.window?.remoteAuthority
  ];
  return candidates.some((v) => typeof v === 'string' && /vscode-remote:\/\/|ssh-remote/i.test(v));
}

function findNearestExistingDirectory(targetPath, allowedRealRoots, existsSyncFn = fs.existsSync) {
  let current = path.dirname(path.resolve(targetPath));
  let guard = 0;
  while (current && guard < 128) {
    guard += 1;
    if (existsSyncFn(current) && !isSensitiveSystemOrCredentialPath(current)) {
      try {
        const real = resolveRealPath(current);
        if (isInsideAnyRoot(real, allowedRealRoots) && !isSensitiveSystemOrCredentialPath(real)) {
          return real;
        }
      } catch {
        if (isInsideAnyRoot(current, allowedRealRoots)) {
          return current;
        }
      }
    }
    const parent = path.dirname(current);
    if (!parent || parent === current) break;
    current = parent;
  }
  return null;
}

function probeMacAppOrCli({ appNames = [], cliNames = [], bundledBins = [] }, deps) {
  const { existsSyncFn, whichCache, env, homeDir } = deps;
  for (const bin of bundledBins) {
    if (bin && existsSyncFn(bin)) {
      return { installed: true, bin, isMacApp: false };
    }
  }
  for (const cli of cliNames) {
    const found = whichCache.get(cli);
    if (found) {
      return { installed: true, bin: found, isMacApp: false };
    }
  }
  const appRoots = ['/Applications', path.join(homeDir, 'Applications'), '/System/Applications', '/System/Applications/Utilities'];
  for (const appName of appNames) {
    for (const root of appRoots) {
      const appPath = path.join(root, `${appName}.app`);
      if (existsSyncFn(appPath)) {
        return { installed: true, appPath, appName, isMacApp: true };
      }
    }
  }
  if (env?.AGY_DADDY_TEST_APPS) {
    const list = String(env.AGY_DADDY_TEST_APPS).split(',').map((s) => s.trim().toLowerCase());
    if (cliNames.some((c) => list.includes(c.toLowerCase()))) {
      return { installed: true, bin: cliNames[0], isMacApp: false };
    }
  }
  return { installed: false };
}

function buildPlatformProbeSpecs(platform, homeDir, env) {
  const localAppData = env?.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local');
  const programFiles = env?.ProgramFiles || 'C:\\Program Files';
  return {
    vscode: {
      appNames: ['Visual Studio Code', 'Visual Studio Code - Insiders'],
      cliNames: ['code', 'code-insiders'],
      bundledBins: platform === 'darwin'
        ? ['/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code']
        : (platform === 'win32'
          ? [path.join(localAppData, 'Programs', 'Microsoft VS Code', 'bin', 'code.cmd')]
          : [])
    },
    cursor: {
      appNames: ['Cursor'],
      cliNames: ['cursor'],
      bundledBins: platform === 'darwin'
        ? ['/Applications/Cursor.app/Contents/Resources/app/bin/cursor']
        : (platform === 'win32'
          ? [path.join(localAppData, 'Programs', 'cursor', 'resources', 'app', 'bin', 'cursor.cmd')]
          : [])
    },
    windsurf: {
      appNames: ['Windsurf'],
      cliNames: ['windsurf'],
      bundledBins: platform === 'darwin'
        ? ['/Applications/Windsurf.app/Contents/Resources/app/bin/windsurf']
        : []
    },
    trae: {
      appNames: ['Trae'],
      cliNames: ['trae'],
      bundledBins: platform === 'darwin'
        ? ['/Applications/Trae.app/Contents/Resources/app/bin/trae']
        : []
    },
    zed: {
      appNames: ['Zed'],
      cliNames: ['zed'],
      bundledBins: platform === 'darwin'
        ? ['/Applications/Zed.app/Contents/MacOS/cli']
        : []
    },
    sublime: {
      appNames: ['Sublime Text'],
      cliNames: ['subl'],
      bundledBins: platform === 'darwin'
        ? ['/Applications/Sublime Text.app/Contents/SharedSupport/bin/subl']
        : (platform === 'win32'
          ? [path.join(programFiles, 'Sublime Text', 'subl.exe')]
          : [])
    },
    xcode: {
      appNames: ['Xcode'],
      cliNames: ['xed'],
      bundledBins: platform === 'darwin' ? ['/usr/bin/xed'] : []
    },
    jetbrains: {
      appNames: ['WebStorm', 'IntelliJ IDEA', 'PyCharm', 'GoLand', 'CLion', 'RustRover', 'PhpStorm', 'Rider'],
      cliNames: ['webstorm', 'idea', 'pycharm', 'goland', 'clion', 'rustrover', 'phpstorm', 'rider'],
      bundledBins: []
    },
    iterm2: {
      appNames: ['iTerm'],
      cliNames: [],
      bundledBins: []
    },
    ghostty: {
      appNames: ['Ghostty'],
      cliNames: ['ghostty'],
      bundledBins: platform === 'darwin'
        ? ['/Applications/Ghostty.app/Contents/MacOS/ghostty']
        : []
    },
    warp: {
      appNames: ['Warp'],
      cliNames: ['warp-terminal'],
      bundledBins: []
    },
    terminal: {
      appNames: ['Terminal'],
      cliNames: platform === 'win32' ? ['wt', 'powershell.exe'] : (platform === 'linux' ? ['x-terminal-emulator', 'gnome-terminal', 'konsole', 'alacritty', 'kitty'] : []),
      bundledBins: []
    }
  };
}

function buildOpenWithCommand(appId, targetPath, { line = null, col = null, isDirectory = false, platform = process.platform, probeResult = null } = {}) {
  const dirPath = isDirectory ? targetPath : path.dirname(targetPath);
  const safeLine = parsePositiveInt(line);
  const safeCol = parsePositiveInt(col);
  const targetWithPos = safeLine
    ? (safeCol ? `${targetPath}:${safeLine}:${safeCol}` : `${targetPath}:${safeLine}`)
    : targetPath;

  const bin = probeResult?.bin || null;
  const appPath = probeResult?.appPath || null;

  if (appId === 'vscode' || appId === 'cursor' || appId === 'windsurf' || appId === 'trae') {
    if (bin) {
      const args = safeLine ? ['--goto', targetWithPos] : [targetPath];
      return { bin, args };
    }
    if (platform === 'darwin' && appPath) {
      return { bin: 'open', args: ['-a', appPath, targetPath] };
    }
    return null;
  }

  if (appId === 'zed') {
    if (bin) {
      return { bin, args: [targetWithPos] };
    }
    if (platform === 'darwin' && appPath) {
      return { bin: 'open', args: ['-a', appPath, targetPath] };
    }
    return null;
  }

  if (appId === 'sublime') {
    if (bin) {
      return { bin, args: [targetWithPos] };
    }
    if (platform === 'darwin' && appPath) {
      return { bin: 'open', args: ['-a', appPath, targetPath] };
    }
    return null;
  }

  if (appId === 'xcode') {
    if (platform !== 'darwin') return null;
    if (bin) {
      const args = safeLine ? ['--line', String(safeLine), targetPath] : [targetPath];
      return { bin, args };
    }
    if (appPath) {
      return { bin: 'open', args: ['-a', appPath, targetPath] };
    }
    return null;
  }

  if (appId === 'jetbrains') {
    if (bin) {
      const args = [];
      if (safeLine) {
        args.push('--line', String(safeLine));
        if (safeCol) args.push('--column', String(safeCol));
      }
      args.push(targetPath);
      return { bin, args };
    }
    if (platform === 'darwin' && appPath) {
      return { bin: 'open', args: ['-a', appPath, targetPath] };
    }
    return null;
  }

  if (appId === 'iterm2' || appId === 'ghostty' || appId === 'warp' || appId === 'terminal') {
    if (platform === 'darwin') {
      if (appPath) return { bin: 'open', args: ['-a', appPath, dirPath] };
      if (appId === 'terminal') return { bin: 'open', args: ['-a', 'Terminal', dirPath] };
      if (bin) return { bin, args: [`--working-directory=${dirPath}`] };
      return null;
    }
    if (platform === 'win32') {
      if (bin && path.basename(bin).toLowerCase().startsWith('wt')) {
        return { bin, args: ['-d', dirPath] };
      }
      return { bin: bin || 'cmd.exe', args: ['/c', 'start', '', '/d', dirPath] };
    }
    if (bin) {
      const base = path.basename(bin);
      if (base === 'gnome-terminal' || base === 'ghostty') {
        return { bin, args: [`--working-directory=${dirPath}`] };
      }
      if (base === 'konsole') {
        return { bin, args: ['--workdir', dirPath] };
      }
      return { bin, args: [dirPath] };
    }
    return null;
  }

  return null;
}

function buildRevealCommand(targetPath, { deleted = false, fallbackDir = null, platform = process.platform } = {}) {
  const effectiveDir = fallbackDir || path.dirname(targetPath);
  if (platform === 'darwin') {
    return deleted
      ? { bin: 'open', args: [effectiveDir] }
      : { bin: 'open', args: ['-R', targetPath] };
  }
  if (platform === 'win32') {
    return deleted
      ? { bin: 'explorer.exe', args: [effectiveDir] }
      : { bin: 'explorer.exe', args: [`/select,${targetPath}`] };
  }
  return { bin: 'xdg-open', args: [effectiveDir] };
}

function buildDefaultOpenCommand(targetPath, { platform = process.platform } = {}) {
  if (platform === 'darwin') {
    return { bin: 'open', args: [targetPath] };
  }
  if (platform === 'win32') {
    return { bin: 'rundll32.exe', args: ['url.dll,FileProtocolHandler', targetPath] };
  }
  return { bin: 'xdg-open', args: [targetPath] };
}

function createFileActionsService(options = {}) {
  const resolveAllowedRoots = options.resolveAllowedRoots;
  const execFileFn = options.execFileFn || defaultExecFileAsync;
  const existsSyncFn = options.existsSyncFn || fs.existsSync;
  const platform = options.platform || process.platform;
  const homeDir = options.homeDir || os.homedir();
  const env = options.env || process.env;
  const cacheTtlMs = Number(options.cacheTtlMs) >= 0 ? Number(options.cacheTtlMs) : 30_000;

  let cachedApps = null;
  let cachedAppsAt = 0;

  async function detectAvailableApps(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && cachedApps && (now - cachedAppsAt) < cacheTtlMs) {
      return cachedApps;
    }

    const specs = buildPlatformProbeSpecs(platform, homeDir, env);
    const allCliNames = Array.from(new Set(
      Object.values(specs).flatMap((s) => s.cliNames || [])
    ));
    const whichCache = new Map();
    const whichCmd = platform === 'win32' ? 'where.exe' : 'which';

    await Promise.all(allCliNames.map(async (cli) => {
      const res = await execFileFn(whichCmd, [cli], { timeout: 2500 });
      if (res.ok && res.stdout.trim()) {
        whichCache.set(cli, res.stdout.trim().split(/\r?\n/)[0].trim());
      }
    }));

    const probeDeps = { existsSyncFn, whichCache, env, homeDir };
    const results = [];
    for (const entry of EDITOR_CATALOG) {
      const spec = specs[entry.id];
      if (!spec) continue;
      const probe = probeMacAppOrCli(spec, probeDeps);
      if (probe.installed) {
        results.push({
          id: entry.id,
          name: entry.name,
          kind: entry.kind,
          supportsLineCol: entry.supportsLineCol,
          probe
        });
      }
    }

    cachedApps = results;
    cachedAppsAt = now;
    return results;
  }

  async function resolveSafeTarget(body = {}, { settings = {}, host = null } = {}) {
    if (isRemoteSshRequest(body, host)) {
      return {
        ok: false,
        statusCode: 403,
        ...safeErrorPayload(ERROR_CODES.REMOTE_SSH_DISABLED)
      };
    }

    const rawInput = body?.rawPath || body?.filePath || '';
    const parsed = parsePathInput(rawInput, body?.line, body?.col);
    if (!parsed.cleanPath) {
      return { ok: false, statusCode: 400, ...safeErrorPayload(ERROR_CODES.INVALID_PATH) };
    }

    const allowedRealRoots = typeof resolveAllowedRoots === 'function'
      ? await resolveAllowedRoots({ settings, host })
      : [];

    let baseRoot = '';
    if (typeof body?.baseRoot === 'string' && body.baseRoot.trim()) {
      baseRoot = body.baseRoot.trim();
    } else if (allowedRealRoots.length > 0) {
      baseRoot = allowedRealRoots[0];
    }

    const guard = validatePathAccess(parsed.cleanPath, {
      allowedRealRoots,
      baseRoot,
      mustExist: false,
      requireRegularFile: false,
      homeDir
    });

    if (!guard.ok) {
      return guard;
    }

    const isDirectory = Boolean(guard.exists && guard.stat?.isDirectory?.());
    let deleted = false;
    let fallbackDir = isDirectory ? guard.realPath : path.dirname(guard.realPath);

    if (!guard.exists) {
      deleted = true;
      fallbackDir = findNearestExistingDirectory(guard.realPath, allowedRealRoots, existsSyncFn);
      if (!fallbackDir) {
        return { ok: false, statusCode: 403, ...safeErrorPayload(ERROR_CODES.PATH_OUT_OF_BOUNDS) };
      }
    }

    const executableBlocked = isExecutableOrInstallerPath(guard.realPath, guard.stat);

    return {
      ok: true,
      rawInput: String(rawInput),
      cleanPath: parsed.cleanPath,
      resolvedPath: guard.realPath,
      exists: Boolean(guard.exists),
      deleted,
      isDirectory,
      fallbackDir,
      line: parsed.line,
      col: parsed.col,
      executableBlocked
    };
  }

  async function inspectContextTarget(body = {}, context = {}) {
    const resolved = await resolveSafeTarget(body, context);
    if (!resolved.ok) return resolved;

    const apps = await detectAvailableApps(Boolean(body?.forceRefreshApps));
    const supportsCopyFile = !resolved.deleted && !resolved.isDirectory && (
      platform === 'darwin'
      || platform === 'win32'
      || Boolean(options.linuxCopyFileSupported)
    );

    return {
      ...resolved,
      platform,
      supportsCopyFile,
      availableApps: apps.map(({ id, name, kind, supportsLineCol }) => ({
        id,
        name,
        kind,
        supportsLineCol
      }))
    };
  }

  async function revealInFileManager(body = {}, context = {}) {
    const resolved = await resolveSafeTarget(body, context);
    if (!resolved.ok) return resolved;

    const cmd = buildRevealCommand(resolved.resolvedPath, {
      deleted: resolved.deleted,
      fallbackDir: resolved.fallbackDir,
      platform
    });
    const execRes = await execFileFn(cmd.bin, cmd.args);
    if (!execRes.ok) {
      return {
        ok: false,
        errorCode: 'REVEAL_FAILED',
        message: execRes.stderr || execRes.error || '无法在文件管理器中显示'
      };
    }

    return {
      ok: true,
      action: 'reveal',
      resolvedPath: resolved.resolvedPath,
      deleted: resolved.deleted,
      fallbackDir: resolved.fallbackDir
    };
  }

  async function openWithApp(body = {}, context = {}) {
    const resolved = await resolveSafeTarget(body, context);
    if (!resolved.ok) return resolved;

    const requestedApp = String(body?.appId || 'auto').trim().toLowerCase();
    const apps = await detectAvailableApps();
    const preferred = String(context?.settings?.preferredExternalEditor || 'auto').trim().toLowerCase();

    let selected = null;
    if (requestedApp === 'auto') {
      if (preferred && preferred !== 'auto') {
        selected = apps.find((a) => a.id === preferred) || null;
      }
      if (!selected) {
        selected = apps.find((a) => a.kind === 'editor') || apps[0] || null;
      }
    } else {
      selected = apps.find((a) => a.id === requestedApp) || null;
    }

    if (!selected) {
      return {
        ok: false,
        errorCode: ERROR_CODES.UNSUPPORTED_FORMAT,
        message: '未检测到可用的外部编辑器或终端'
      };
    }

    const effectiveTarget = resolved.deleted ? resolved.fallbackDir : resolved.resolvedPath;
    const cmd = buildOpenWithCommand(selected.id, effectiveTarget, {
      line: resolved.deleted ? null : resolved.line,
      col: resolved.deleted ? null : resolved.col,
      isDirectory: resolved.deleted || resolved.isDirectory,
      platform,
      probeResult: selected.probe
    });
    if (!cmd) {
      return {
        ok: false,
        errorCode: 'OPEN_WITH_FAILED',
        message: `无法构造 ${selected.name} 打开命令`
      };
    }

    const execRes = await execFileFn(cmd.bin, cmd.args);
    if (!execRes.ok) {
      return {
        ok: false,
        errorCode: 'OPEN_WITH_FAILED',
        message: execRes.stderr || execRes.error || `使用 ${selected.name} 打开失败`
      };
    }

    return {
      ok: true,
      action: 'open-with',
      appId: selected.id,
      appName: selected.name,
      resolvedPath: resolved.resolvedPath,
      deleted: resolved.deleted,
      fallbackDir: resolved.fallbackDir,
      line: resolved.line,
      col: resolved.col
    };
  }

  async function openDefault(body = {}, context = {}) {
    const resolved = await resolveSafeTarget(body, context);
    if (!resolved.ok) return resolved;

    if (resolved.executableBlocked) {
      return {
        ok: false,
        statusCode: 403,
        ...safeErrorPayload(ERROR_CODES.EXECUTABLE_OPEN_BLOCKED)
      };
    }
    if (resolved.deleted) {
      return {
        ok: false,
        statusCode: 404,
        ...safeErrorPayload(ERROR_CODES.NOT_FOUND, '目标文件已不存在，请使用「在文件管理器中显示」定位到父目录')
      };
    }

    const cmd = buildDefaultOpenCommand(resolved.resolvedPath, { platform });
    const execRes = await execFileFn(cmd.bin, cmd.args);
    if (!execRes.ok) {
      return {
        ok: false,
        errorCode: 'OPEN_DEFAULT_FAILED',
        message: execRes.stderr || execRes.error || '系统默认打开失败'
      };
    }

    return {
      ok: true,
      action: 'open-default',
      resolvedPath: resolved.resolvedPath
    };
  }

  async function copyFileToClipboard(body = {}, context = {}) {
    const resolved = await resolveSafeTarget(body, context);
    if (!resolved.ok) return resolved;

    if (resolved.deleted || resolved.isDirectory) {
      return {
        ok: false,
        errorCode: ERROR_CODES.NOT_A_REGULAR_FILE,
        message: '仅支持对存在的普通文件执行复制文件操作'
      };
    }

    if (platform === 'darwin') {
      const script = [
        'on run argv',
        '  set the clipboard to (POSIX file (item 1 of argv))',
        'end run'
      ].join('\n');
      const res = await execFileFn('osascript', ['-e', script, '--', resolved.resolvedPath]);
      if (!res.ok) {
        return { ok: false, errorCode: 'COPY_FILE_FAILED', message: res.stderr || res.error || '复制文件到剪贴板失败' };
      }
      return { ok: true, action: 'copy-file', resolvedPath: resolved.resolvedPath };
    }

    if (platform === 'win32') {
      const res = await execFileFn(
        'powershell.exe',
        ['-NoProfile', '-Command', 'Set-Clipboard -LiteralPath $env:AGY_CLIP_FILE'],
        { env: { ...env, AGY_CLIP_FILE: resolved.resolvedPath } }
      );
      if (!res.ok) {
        return { ok: false, errorCode: 'COPY_FILE_FAILED', message: res.stderr || res.error || '复制文件到剪贴板失败' };
      }
      return { ok: true, action: 'copy-file', resolvedPath: resolved.resolvedPath };
    }

    if (platform === 'linux') {
      const uriList = `file://${encodeURI(resolved.resolvedPath)}\n`;
      const wl = await execFileFn('which', ['wl-copy'], { timeout: 2000 });
      if (wl.ok && wl.stdout.trim()) {
        const res = await execFileFn(wl.stdout.trim(), ['--type', 'text/uri-list'], { input: uriList });
        if (res.ok) return { ok: true, action: 'copy-file', resolvedPath: resolved.resolvedPath };
      }
      return { ok: false, supported: false, errorCode: 'UNSUPPORTED_PLATFORM', message: '当前平台暂不支持剪贴板文件引用' };
    }

    return { ok: false, supported: false, errorCode: 'UNSUPPORTED_PLATFORM', message: '当前平台暂不支持剪贴板文件引用' };
  }

  return {
    detectAvailableApps,
    resolveSafeTarget,
    inspectContextTarget,
    revealInFileManager,
    openWithApp,
    openDefault,
    copyFileToClipboard
  };
}

module.exports = {
  BLOCKED_EXECUTABLE_EXTENSIONS,
  EDITOR_CATALOG,
  parsePathInput,
  isExecutableOrInstallerPath,
  isRemoteSshRequest,
  buildOpenWithCommand,
  buildRevealCommand,
  buildDefaultOpenCommand,
  createFileActionsService
};
