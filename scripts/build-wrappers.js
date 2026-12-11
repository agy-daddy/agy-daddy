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
    throw new Error(`${command} ${args.join(' ')} failed:\n${details}`);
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

function buildMacosDmg(outDir, { tag, version, macosTray }, tmpDir) {
  if (process.platform !== 'darwin') {
    throw new Error('Building macOS .dmg requires macOS (hdiutil)');
  }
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

  const signIdentity = (process.env.MACOS_SIGN_IDENTITY || '').trim();
  if (signIdentity) {
    runTool('codesign', ['--force', '--deep', '--options', 'runtime', '--timestamp', '--sign', signIdentity, appRoot]);
  } else {
    runTool('codesign', ['--force', '--deep', '--sign', '-', appRoot]);
  }
  runTool('codesign', ['--verify', '--deep', '--strict', appRoot]);

  fs.symlinkSync('/Applications', path.join(staging, 'Applications'));
  writeOutFile(path.join(staging, 'README.txt'), readTemplate('macos/README.txt'), 0o644);

  const dmgPath = path.join(outDir, 'agy-daddy-launcher-macos.dmg');
  fs.rmSync(dmgPath, { force: true });
  runTool('hdiutil', [
    'create',
    '-volname', 'Agy-Daddy Launcher',
    '-srcfolder', staging,
    '-ov',
    '-format', 'UDZO',
    dmgPath
  ]);

  if (signIdentity) {
    runTool('codesign', ['--force', '--sign', signIdentity, dmgPath]);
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

try {
  const defaultPlat = PLATFORM_MAP[process.platform];
  const { values } = parseArgs({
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
} catch (error) {
  console.error(`Wrapper build failed: ${error.message}`);
  process.exitCode = 1;
}
