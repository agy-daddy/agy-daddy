// @ts-check
'use strict';

const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseArgs } = require('node:util');

const ROOT = path.resolve(__dirname, '..');
const TEMPLATES = path.join(__dirname, 'wrappers');
const ICONS = path.join(ROOT, 'agy-daddy-host', 'assets', 'icons');
const CHECKSUM_FILE = 'agy-daddy-wrappers-sha256sums.txt';

const WRAPPER_ARTIFACTS = [
  'agy-daddy-launcher-macos.dmg',
  'agy-daddy-launcher-windows-setup.exe',
  'agy-daddy-launcher-linux.deb',
  'agy-daddy-launcher-linux.rpm',
  'agy-daddy-launcher-linux.AppImage'
];

const PLATFORM_MAP = {
  darwin: 'macos',
  win32: 'windows',
  linux: 'linux'
};

function defaultVersion() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  return pkg.version;
}

function sanitizeToolArgs(args) {
  const sanitized = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    sanitized.push(arg);
    if ((arg === '--password' || arg === '-P') && i + 1 < args.length) {
      sanitized.push('***');
      i += 1;
    }
  }
  return sanitized;
}

function runTool(command, args, options = {}) {
  try {
    return execFileSync(command, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 120000,
      windowsHide: true,
      ...options
    });
  } catch (error) {
    const details = [error.stderr, error.stdout, error.message].filter(Boolean).join('\n').trim();
    throw new Error(`${command} ${sanitizeToolArgs(args).join(' ')} failed:\n${details}`);
  }
}

/**
 * @param {string} source
 * @param {{ tag?: string, version?: string, windows?: boolean }} [options]
 */
function readTemplate(source, { tag, version, windows = false } = {}) {
  let text = fs.readFileSync(path.join(TEMPLATES, source), 'utf8').replace(/\r\n/g, '\n');
  if (tag) text = text.replace(/@@INSTALL_TAG@@/g, tag);
  if (version) text = text.replace(/@@VERSION@@/g, version);
  if (windows) text = text.replace(/\n/g, '\r\n');
  return Buffer.from(text, 'utf8');
}

function readInstaller(windows = false) {
  const text = fs.readFileSync(path.join(__dirname, windows ? 'install.ps1' : 'install.sh'), 'utf8')
    .replace(/\r\n/g, '\n');
  return Buffer.from(windows ? text.replace(/\n/g, '\r\n') : text, 'utf8');
}

function writeOutFile(filePath, data, mode = 0o644) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, data);
  if (process.platform !== 'win32') fs.chmodSync(filePath, mode);
}

function copyOutFile(src, dst, mode = 0o644) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  if (process.platform !== 'win32') fs.chmodSync(dst, mode);
}

/**
 * @param {NodeJS.ProcessEnv} [env]
 */
function resolveMacosSigningConfig(env = process.env) {
  const signIdentity = String(env.MACOS_SIGN_IDENTITY || '').trim();
  return {
    signIdentity,
    mode: signIdentity ? 'developer-id' : 'ad-hoc'
  };
}

/**
 * @param {NodeJS.ProcessEnv} [env]
 */
function resolveMacosNotaryConfig(env = process.env) {
  const apiKeyP8 = String(env.APPLE_API_KEY_P8 || '').trim();
  const apiKeyId = String(env.APPLE_API_KEY_ID || '').trim();
  const apiIssuerId = String(env.APPLE_API_ISSUER_ID || '').trim();
  if (apiKeyP8 && apiKeyId && apiIssuerId) {
    return {
      enabled: true,
      method: /** @type {'api-key'} */ ('api-key'),
      apiKeyP8,
      apiKeyId,
      apiIssuerId
    };
  }

  const appleId = String(env.APPLE_ID || '').trim();
  const teamId = String(env.APPLE_TEAM_ID || '').trim();
  const appPassword = String(env.APPLE_APP_PASSWORD || '').trim();
  if (appleId && teamId && appPassword) {
    return {
      enabled: true,
      method: /** @type {'apple-id'} */ ('apple-id'),
      appleId,
      teamId,
      appPassword
    };
  }

  const partialApi = [
    !apiKeyP8 && 'APPLE_API_KEY_P8',
    !apiKeyId && 'APPLE_API_KEY_ID',
    !apiIssuerId && 'APPLE_API_ISSUER_ID'
  ].filter(Boolean);
  const partialAppleId = [
    !appleId && 'APPLE_ID',
    !teamId && 'APPLE_TEAM_ID',
    !appPassword && 'APPLE_APP_PASSWORD'
  ].filter(Boolean);

  let reason = 'not-configured';
  if (partialApi.length > 0 && partialApi.length < 3) {
    reason = `incomplete-api-key-config (missing: ${partialApi.join(', ')})`;
  } else if (partialAppleId.length > 0 && partialAppleId.length < 3) {
    reason = `incomplete-apple-id-config (missing: ${partialAppleId.join(', ')})`;
  }

  return {
    enabled: false,
    method: /** @type {'none'} */ ('none'),
    reason
  };
}

/**
 * @param {string} rawP8
 */
function decodeApiKeyP8(rawP8) {
  const trimmed = String(rawP8 || '').trim();
  if (trimmed.includes('-----BEGIN')) {
    return Buffer.from(`${trimmed}\n`, 'utf8');
  }
  return Buffer.from(trimmed.replace(/\s+/g, ''), 'base64');
}

/**
 * @param {string} appRoot
 * @param {{ signIdentity: string }} config
 * @param {(command: string, args: string[], options?: Record<string, unknown>) => string} [execTool]
 */
function signMacosBundles(appRoot, { signIdentity }, execTool = runTool) {
  const trayApp = path.join(appRoot, 'Contents', 'Resources', 'Agy-Daddy Tray.app');
  if (signIdentity) {
    if (fs.existsSync(trayApp)) {
      execTool('codesign', ['--force', '--options', 'runtime', '--timestamp', '--sign', signIdentity, trayApp]);
    }
    execTool('codesign', ['--force', '--deep', '--options', 'runtime', '--timestamp', '--sign', signIdentity, appRoot]);
  } else {
    execTool('codesign', ['--force', '--deep', '--sign', '-', appRoot]);
  }
  execTool('codesign', ['--verify', '--deep', '--strict', appRoot]);
}

/**
 * @param {string} dmgPath
 * @param {ReturnType<typeof resolveMacosNotaryConfig>} notaryConfig
 * @param {string} tmpDir
 * @param {(command: string, args: string[], options?: Record<string, unknown>) => string} [execTool]
 * @param {{ log: (...args: unknown[]) => void }} [logger]
 */
function notarizeMacosDmg(dmgPath, notaryConfig, tmpDir, execTool = runTool, logger = console) {
  if (!notaryConfig || !notaryConfig.enabled) {
    const detail = notaryConfig && notaryConfig.reason && notaryConfig.reason !== 'not-configured'
      ? ` (${notaryConfig.reason})`
      : '';
    logger.log(`[macos-notarize] Apple notary credentials not configured${detail}; notarization skipped.`);
    return { notarized: false, reason: (notaryConfig && notaryConfig.reason) || 'not-configured' };
  }

  const submitArgs = ['notarytool', 'submit', dmgPath];
  let tempKeyPath = null;
  try {
    if (notaryConfig.method === 'api-key') {
      tempKeyPath = path.join(tmpDir, `AuthKey_${notaryConfig.apiKeyId}.p8`);
      fs.mkdirSync(tmpDir, { recursive: true });
      fs.writeFileSync(tempKeyPath, decodeApiKeyP8(notaryConfig.apiKeyP8), { mode: 0o600 });
      submitArgs.push('--key', tempKeyPath, '--key-id', notaryConfig.apiKeyId, '--issuer', notaryConfig.apiIssuerId);
    } else {
      submitArgs.push('--apple-id', notaryConfig.appleId, '--team-id', notaryConfig.teamId, '--password', notaryConfig.appPassword);
    }
    submitArgs.push('--wait');

    execTool('xcrun', submitArgs, { timeout: 900000 });
    execTool('xcrun', ['stapler', 'staple', dmgPath]);
    execTool('xcrun', ['stapler', 'validate', dmgPath]);
    execTool('spctl', ['-a', '-t', 'open', '--context', 'context:primary-signature', '-v', dmgPath]);
    logger.log(`[macos-notarize] Notarized, stapled, and verified ${path.basename(dmgPath)} (${notaryConfig.method}).`);
    return { notarized: true, method: notaryConfig.method };
  } finally {
    if (tempKeyPath) {
      fs.rmSync(tempKeyPath, { force: true });
    }
  }
}

function buildMacosDmg(outDir, { tag, version, macosTray }, tmpDir, options = {}) {
  if (process.platform !== 'darwin' && !options.execTool) {
    throw new Error('Building macOS .dmg requires macOS (hdiutil)');
  }
  const env = options.env || process.env;
  const execTool = options.execTool || runTool;
  const logger = options.logger || console;
  const { signIdentity } = resolveMacosSigningConfig(env);
  const notaryConfig = resolveMacosNotaryConfig(env);

  const staging = path.join(tmpDir, 'macos-dmg');
  const appRoot = path.join(staging, 'Agy-Daddy Launcher.app');
  const contents = path.join(appRoot, 'Contents');

  writeOutFile(path.join(contents, 'Info.plist'), readTemplate('macos/Info.plist', { version }), 0o644);
  writeOutFile(path.join(contents, 'MacOS', 'agy-daddy-launcher'), readTemplate('macos/agy-daddy-launcher'), 0o755);
  writeOutFile(path.join(contents, 'Resources', 'launch.sh'), readTemplate('launch.sh', { tag }), 0o755);
  writeOutFile(path.join(contents, 'Resources', 'install.sh'), readInstaller(false), 0o755);
  copyOutFile(path.join(ICONS, 'AgyDaddyLauncher.icns'), path.join(contents, 'Resources', 'AgyDaddyLauncher.icns'), 0o644);

  if (macosTray) {
    const resolvedTray = path.resolve(macosTray);
    if (!fs.existsSync(resolvedTray)) {
      throw new Error(`--macos-tray path does not exist: ${resolvedTray}`);
    }
    fs.cpSync(resolvedTray, path.join(contents, 'Resources', 'Agy-Daddy Tray.app'), {
      recursive: true,
      verbatimSymlinks: true
    });
  }

  if (!signIdentity) {
    logger.log('[macos-sign] MACOS_SIGN_IDENTITY not set; using ad-hoc signature (notarization skipped).');
  }
  signMacosBundles(appRoot, { signIdentity }, execTool);

  fs.symlinkSync('/Applications', path.join(staging, 'Applications'));
  writeOutFile(path.join(staging, 'README.txt'), readTemplate('macos/README.txt'), 0o644);

  const dmgPath = path.join(outDir, 'agy-daddy-launcher-macos.dmg');
  fs.rmSync(dmgPath, { force: true });
  execTool('hdiutil', [
    'create',
    '-volname', 'Agy-Daddy Launcher',
    '-srcfolder', staging,
    '-ov',
    '-format', 'UDZO',
    dmgPath
  ]);

  if (signIdentity) {
    execTool('codesign', ['--force', '--timestamp', '--sign', signIdentity, dmgPath]);
    notarizeMacosDmg(dmgPath, notaryConfig, tmpDir, execTool, logger);
  } else if (notaryConfig.enabled) {
    logger.log('[macos-notarize] MACOS_SIGN_IDENTITY not set; skipping notarization for ad-hoc .dmg.');
  }
  return dmgPath;
}

function findInnoSetupCompiler() {
  const candidates = [
    process.env.INNO_SETUP_COMPILER,
    'ISCC.exe',
    'C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe',
    'C:\\Program Files\\Inno Setup 6\\ISCC.exe'
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (candidate === 'ISCC.exe') {
      try {
        const found = runTool('where.exe', ['ISCC.exe']).trim().split(/\r?\n/)[0];
        if (found) return found;
      } catch {
        continue;
      }
    } else if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error('Inno Setup compiler (ISCC.exe) not found. Set INNO_SETUP_COMPILER or install Inno Setup 6.');
}

function buildWindowsSetup(outDir, { tag, version }, tmpDir) {
  if (process.platform !== 'win32') {
    throw new Error('Building Windows setup .exe requires Windows with Inno Setup (ISCC.exe)');
  }
  const iscc = findInnoSetupCompiler();
  const staging = path.join(tmpDir, 'windows-setup');
  fs.mkdirSync(staging, { recursive: true });

  for (const name of ['Agy-Daddy-Launcher.cmd', 'Agy-Daddy-Launcher.vbs', 'install-and-launch.ps1', 'README.txt']) {
    writeOutFile(path.join(staging, name), readTemplate(`windows/${name}`, { tag, windows: true }), 0o644);
  }
  writeOutFile(path.join(staging, 'install.ps1'), readInstaller(true), 0o644);
  copyOutFile(path.join(ICONS, 'agy-daddy-launcher.ico'), path.join(staging, 'agy-daddy-launcher.ico'), 0o644);

  const exePath = path.join(outDir, 'agy-daddy-launcher-windows-setup.exe');
  fs.rmSync(exePath, { force: true });
  runTool(iscc, [
    `/DAppVersion=${version}`,
    `/DSourceDir=${staging}`,
    `/DOutDir=${outDir}`,
    path.join(TEMPLATES, 'windows', 'installer.iss')
  ]);

  if (!fs.existsSync(exePath)) {
    throw new Error(`Expected Inno Setup output missing: ${exePath}`);
  }

  const signCmd = (process.env.WINDOWS_SIGN_COMMAND || '').trim();
  if (signCmd) {
    const fullCmd = signCmd.includes('{file}') ? signCmd.replace(/\{file\}/g, `"${exePath}"`) : `${signCmd} "${exePath}"`;
    runTool('cmd.exe', ['/d', '/s', '/c', fullCmd]);
  }
  return exePath;
}

function findCommand(candidates) {
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (path.isAbsolute(candidate)) {
      if (fs.existsSync(candidate)) return candidate;
      continue;
    }
    try {
      const resolved = runTool('which', [candidate]).trim().split('\n')[0];
      if (resolved) return resolved;
    } catch {
      continue;
    }
  }
  return null;
}

function toRpmVersionRelease(version) {
  const dash = version.indexOf('-');
  if (dash === -1) return { rpmVersion: version, rpmRelease: '1' };
  const rpmVersion = version.slice(0, dash);
  const pre = version.slice(dash + 1).replace(/[^A-Za-z0-9_.]/g, '.');
  return { rpmVersion, rpmRelease: `0.1.${pre}` };
}

function buildLinuxPackages(outDir, { tag, version }, tmpDir) {
  if (process.platform !== 'linux') {
    throw new Error('Building Linux packages (.deb, .rpm, .AppImage) requires Linux');
  }

  const launchBuf = readTemplate('launch.sh', { tag });
  const installBuf = readInstaller(false);
  const readmeBuf = readTemplate('linux/README.txt');
  const desktopBuf = readTemplate('linux/agy-daddy-launcher.desktop');
  const binWrapperBuf = Buffer.from('#!/bin/bash\nexec /usr/lib/agy-daddy-launcher/launch.sh "$@"\n', 'utf8');
  const iconSrc = path.join(ICONS, 'icon-256.png');

  // 1. .deb
  const debRoot = path.join(tmpDir, 'linux-deb');
  const control = [
    'Package: agy-daddy-launcher',
    `Version: ${version}`,
    'Section: utils',
    'Priority: optional',
    'Architecture: all',
    'Maintainer: Agy-Daddy <noreply@agy-daddy.dev>',
    'Homepage: https://github.com/agy-daddy/agy-daddy',
    'Description: Agy-Daddy Launcher for Google Antigravity',
    ' Lightweight launcher that installs and starts Agy-Daddy using',
    " Google Antigravity's built-in Electron runtime.",
    ''
  ].join('\n');
  writeOutFile(path.join(debRoot, 'DEBIAN', 'control'), Buffer.from(control, 'utf8'), 0o644);
  writeOutFile(path.join(debRoot, 'usr/lib/agy-daddy-launcher/launch.sh'), launchBuf, 0o755);
  writeOutFile(path.join(debRoot, 'usr/lib/agy-daddy-launcher/install.sh'), installBuf, 0o755);
  writeOutFile(path.join(debRoot, 'usr/lib/agy-daddy-launcher/README.txt'), readmeBuf, 0o644);
  writeOutFile(path.join(debRoot, 'usr/bin/agy-daddy-launcher'), binWrapperBuf, 0o755);
  writeOutFile(path.join(debRoot, 'usr/share/applications/agy-daddy-launcher.desktop'), desktopBuf, 0o644);
  copyOutFile(iconSrc, path.join(debRoot, 'usr/share/icons/hicolor/256x256/apps/agy-daddy-launcher.png'), 0o644);

  const debPath = path.join(outDir, 'agy-daddy-launcher-linux.deb');
  fs.rmSync(debPath, { force: true });
  runTool('dpkg-deb', ['--build', '--root-owner-group', debRoot, debPath]);

  // 2. .rpm
  const rpmTop = path.join(tmpDir, 'linux-rpm');
  const rpmSrc = path.join(rpmTop, 'SOURCES');
  for (const sub of ['BUILD', 'RPMS', 'SOURCES', 'SPECS', 'SRPMS']) {
    fs.mkdirSync(path.join(rpmTop, sub), { recursive: true });
  }
  writeOutFile(path.join(rpmSrc, 'launch.sh'), launchBuf, 0o755);
  writeOutFile(path.join(rpmSrc, 'install.sh'), installBuf, 0o755);
  writeOutFile(path.join(rpmSrc, 'README.txt'), readmeBuf, 0o644);
  writeOutFile(path.join(rpmSrc, 'agy-daddy-launcher'), binWrapperBuf, 0o755);
  writeOutFile(path.join(rpmSrc, 'agy-daddy-launcher.desktop'), desktopBuf, 0o644);
  copyOutFile(iconSrc, path.join(rpmSrc, 'agy-daddy-launcher.png'), 0o644);

  const { rpmVersion, rpmRelease } = toRpmVersionRelease(version);
  const specPath = path.join(TEMPLATES, 'linux', 'agy-daddy-launcher.rpm.spec');
  runTool('rpmbuild', [
    '-bb',
    '--define', `_topdir ${rpmTop}`,
    '--define', `_sourcedir ${rpmSrc}`,
    '--define', `_version ${rpmVersion}`,
    '--define', `_release ${rpmRelease}`,
    specPath
  ]);

  const noarchDir = path.join(rpmTop, 'RPMS', 'noarch');
  const builtRpms = fs.existsSync(noarchDir) ? fs.readdirSync(noarchDir).filter((f) => f.endsWith('.rpm')) : [];
  if (builtRpms.length === 0) {
    throw new Error('rpmbuild did not produce a noarch .rpm artifact');
  }
  const rpmPath = path.join(outDir, 'agy-daddy-launcher-linux.rpm');
  copyOutFile(path.join(noarchDir, builtRpms[0]), rpmPath, 0o644);

  // 3. .AppImage
  const appImageTool = findCommand([
    process.env.APPIMAGETOOL,
    'appimagetool',
    'appimagetool-x86_64.AppImage'
  ]);
  if (!appImageTool) {
    throw new Error('appimagetool not found. Set APPIMAGETOOL or add appimagetool to PATH.');
  }

  const appDir = path.join(tmpDir, 'AgyDaddyLauncher.AppDir');
  const appRun = [
    '#!/bin/bash',
    'set -euo pipefail',
    'HERE="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"',
    'exec "$HERE/usr/lib/agy-daddy-launcher/launch.sh" "$@"',
    ''
  ].join('\n');
  const appImageDesktop = desktopBuf.toString('utf8').replace('Exec=/usr/bin/agy-daddy-launcher', 'Exec=AppRun');
  writeOutFile(path.join(appDir, 'AppRun'), Buffer.from(appRun, 'utf8'), 0o755);
  writeOutFile(path.join(appDir, 'usr/lib/agy-daddy-launcher/launch.sh'), launchBuf, 0o755);
  writeOutFile(path.join(appDir, 'usr/lib/agy-daddy-launcher/install.sh'), installBuf, 0o755);
  writeOutFile(path.join(appDir, 'usr/lib/agy-daddy-launcher/README.txt'), readmeBuf, 0o644);
  writeOutFile(path.join(appDir, 'agy-daddy-launcher.desktop'), Buffer.from(appImageDesktop, 'utf8'), 0o644);
  copyOutFile(iconSrc, path.join(appDir, 'agy-daddy-launcher.png'), 0o644);
  copyOutFile(iconSrc, path.join(appDir, '.DirIcon'), 0o644);

  const appImagePath = path.join(outDir, 'agy-daddy-launcher-linux.AppImage');
  fs.rmSync(appImagePath, { force: true });
  runTool(appImageTool, ['--no-appstream', appDir, appImagePath], {
    env: {
      ...process.env,
      ARCH: 'x86_64',
      APPIMAGE_EXTRACT_AND_RUN: '1'
    }
  });
  fs.chmodSync(appImagePath, 0o755);

  return [debPath, rpmPath, appImagePath];
}

function writeChecksums(outDir, { requireAll = false } = {}) {
  const missing = [];
  const lines = [];
  for (const name of WRAPPER_ARTIFACTS) {
    const filePath = path.join(outDir, name);
    if (!fs.existsSync(filePath)) {
      missing.push(name);
      continue;
    }
    const hash = createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
    lines.push(`${hash}  ${name}`);
  }
  if (requireAll && missing.length > 0) {
    throw new Error(`Missing wrapper artifacts for checksums: ${missing.join(', ')}`);
  }
  if (lines.length === 0) {
    throw new Error(`No wrapper artifacts found in ${outDir}`);
  }
  const sumsPath = path.join(outDir, CHECKSUM_FILE);
  fs.writeFileSync(sumsPath, lines.join('\n') + '\n');
  return sumsPath;
}

function buildWrappers(outDir, { platform, tag, version, macosTray, checksumsOnly }) {
  fs.mkdirSync(outDir, { recursive: true });
  if (checksumsOnly) {
    writeChecksums(outDir, { requireAll: true });
    return;
  }

  const targets = platform === 'all' ? ['macos', 'windows', 'linux'] : [platform];
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-wrapper-build-'));
  try {
    for (const target of targets) {
      if (target === 'macos') buildMacosDmg(outDir, { tag, version, macosTray }, tmpDir);
      else if (target === 'windows') buildWindowsSetup(outDir, { tag, version }, tmpDir);
      else if (target === 'linux') buildLinuxPackages(outDir, { tag, version }, tmpDir);
    }
    writeChecksums(outDir, { requireAll: platform === 'all' });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function main(argv = process.argv.slice(2)) {
  const defaultPlat = PLATFORM_MAP[process.platform];
  const { values } = parseArgs({
    args: argv,
    options: {
      'out-dir': { type: 'string', default: path.join(ROOT, '.release-artifacts', 'wrappers') },
      'macos-tray': { type: 'string' },
      platform: { type: 'string', default: defaultPlat },
      tag: { type: 'string', default: 'latest' },
      version: { type: 'string' },
      'checksums-only': { type: 'boolean', default: false }
    }
  });
  if (!['latest', 'next'].includes(values.tag)) throw new Error('--tag must be latest or next');
  if (!['macos', 'windows', 'linux', 'all'].includes(values.platform)) {
    throw new Error('--platform must be macos, windows, linux, or all');
  }
  const version = values.version || defaultVersion();
  const outDir = path.resolve(values['out-dir']);
  buildWrappers(outDir, {
    platform: values.platform,
    tag: values.tag,
    version,
    macosTray: values['macos-tray'],
    checksumsOnly: values['checksums-only']
  });
  console.log(`Built Agy-Daddy wrappers in ${outDir}`);
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(`Wrapper build failed: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = {
  buildMacosDmg,
  buildWrappers,
  decodeApiKeyP8,
  notarizeMacosDmg,
  resolveMacosNotaryConfig,
  resolveMacosSigningConfig,
  runTool,
  sanitizeToolArgs,
  signMacosBundles
};
