'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const BUILD = path.join(ROOT, 'scripts', 'build-wrappers.js');
const SUMS_FILE = 'agy-daddy-wrappers-sha256sums.txt';
const ALL_INSTALLERS = [
  'agy-daddy-launcher-macos.dmg',
  'agy-daddy-launcher-windows-setup.exe',
  'agy-daddy-launcher-linux.deb',
  'agy-daddy-launcher-linux.rpm',
  'agy-daddy-launcher-linux.AppImage'
];
const APP_CONTENTS = 'Agy-Daddy Launcher.app/Contents';

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    timeout: 120000,
    windowsHide: true,
    ...options
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, `${command} ${args.join(' ')} failed:\n${result.stderr || result.stdout}`);
  return result.stdout;
}

function assertFiles(dir, names) {
  for (const name of names) {
    assert.ok(fs.statSync(path.join(dir, name)).isFile(), `Expected file: ${name}`);
  }
}

function assertShellFiles(dir, names) {
  assertFiles(dir, names);
  for (const name of names) {
    const file = path.join(dir, name);
    assert.equal(fs.statSync(file).mode & 0o111, 0o111, `Expected executable: ${name}`);
    run('/bin/bash', ['-n', file]);
  }
}

function assertChecksumsMatch(outDir, expectedFiles) {
  const sums = fs.readFileSync(path.join(outDir, SUMS_FILE), 'utf8');
  const expected = expectedFiles.map((name) => {
    const hash = createHash('sha256').update(fs.readFileSync(path.join(outDir, name))).digest('hex');
    return `${hash}  ${name}\n`;
  }).join('');
  assert.equal(sums, expected);
}

function verifyPowerShell(dir, names) {
  const shell = process.platform === 'win32' ? 'powershell.exe' : 'pwsh';
  for (const name of names) {
    const file = path.join(dir, name).replace(/'/g, "''");
    run(shell, [
      '-NoProfile', '-Command',
      `$tokens = $null; $errorsFound = $null; [void][System.Management.Automation.Language.Parser]::ParseFile('${file}', [ref]$tokens, [ref]$errorsFound); if ($errorsFound) { throw ($errorsFound -join [Environment]::NewLine) }`
    ]);
  }
}

test('builds macOS .dmg, verifies mount contents, and tests first-launch & CLI reuse', { skip: process.platform !== 'darwin' }, (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy wrappers macos '));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const out = path.join(tmp, 'artifacts');
  run(process.execPath, [BUILD, '--platform', 'macos', '--tag', 'next', '--version', '1.2.0', '--out-dir', out]);

  const dmgName = 'agy-daddy-launcher-macos.dmg';
  const dmgPath = path.join(out, dmgName);
  assert.deepEqual(fs.readdirSync(out).sort(), [dmgName, SUMS_FILE].sort());
  assertChecksumsMatch(out, [dmgName]);

  run('hdiutil', ['verify', dmgPath]);

  const mountPoint = path.join(tmp, 'mnt');
  fs.mkdirSync(mountPoint);
  run('hdiutil', ['attach', '-nobrowse', '-readonly', '-mountpoint', mountPoint, dmgPath]);
  try {
    assert.equal(fs.readlinkSync(path.join(mountPoint, 'Applications')), '/Applications');
    assert.match(fs.readFileSync(path.join(mountPoint, 'README.txt'), 'utf8'), /xattr -cr/);

    const appDir = path.join(mountPoint, 'Agy-Daddy Launcher.app');
    assertFiles(mountPoint, [
      `${APP_CONTENTS}/Info.plist`,
      `${APP_CONTENTS}/Resources/AgyDaddyLauncher.icns`,
      'README.txt'
    ]);
    assertShellFiles(mountPoint, [
      `${APP_CONTENTS}/MacOS/agy-daddy-launcher`,
      `${APP_CONTENTS}/Resources/launch.sh`,
      `${APP_CONTENTS}/Resources/install.sh`
    ]);

    const plistPath = path.join(mountPoint, APP_CONTENTS, 'Info.plist');
    const plistText = fs.readFileSync(plistPath, 'utf8');
    assert.match(plistText, /<key>CFBundleExecutable<\/key><string>agy-daddy-launcher<\/string>/);
    assert.match(plistText, /<key>CFBundleShortVersionString<\/key><string>1\.2\.0<\/string>/);
    run('plutil', ['-lint', plistPath]);
    run('codesign', ['--verify', '--deep', '--strict', appDir]);

    // Copy .app to a spaced directory (simulating /Applications) and verify install + reuse
    const copiedBase = path.join(tmp, 'spaced apps');
    const copiedApp = path.join(copiedBase, 'Agy-Daddy Launcher.app');
    fs.mkdirSync(copiedBase, { recursive: true });
    run('cp', ['-R', appDir, copiedApp]);

    const installer = path.join(copiedApp, 'Contents', 'Resources', 'install.sh');
    const entry = path.join(copiedApp, 'Contents', 'MacOS', 'agy-daddy-launcher');
    const binOnPath = path.join(tmp, 'fixture path');
    fs.mkdirSync(binOnPath);
    fs.writeFileSync(path.join(binOnPath, 'agy-daddy'), '#!/bin/bash\nexit 1\n', { mode: 0o755 });

    const env = {
      ...process.env,
      PATH: `${binOnPath}:/usr/bin:/bin`,
      AGY_DADDY_TAG: '',
      AGY_DADDY_BIN_DIR: path.join(tmp, 'test bin'),
      WRAPPER_TEST_TRACE: path.join(tmp, 'test-trace')
    };
    fs.writeFileSync(installer, [
      'set -eu',
      'echo "install $*" >> "$WRAPPER_TEST_TRACE"',
      'mkdir -p "$AGY_DADDY_BIN_DIR"',
      'cat > "$AGY_DADDY_BIN_DIR/agy-daddy" <<\'CLI\'',
      '#!/bin/bash',
      'echo "cli $*" >> "$WRAPPER_TEST_TRACE"',
      'CLI',
      'chmod +x "$AGY_DADDY_BIN_DIR/agy-daddy"'
    ].join('\n') + '\n', { mode: 0o755 });

    run(entry, ['--terminal'], { env });
    run(entry, ['--terminal'], { env });
    assert.equal(
      fs.readFileSync(env.WRAPPER_TEST_TRACE, 'utf8'),
      'install --tag next --no-launcher --no-path\ncli launcher\ncli --help\ncli launcher\n'
    );
  } finally {
    spawnSync('hdiutil', ['detach', mountPoint, '-force'], { encoding: 'utf8' });
  }
});

test('builds Windows Inno Setup .exe, silently installs, tests launcher & uninstalls', { skip: process.platform !== 'win32' }, (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy wrappers win '));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const out = path.join(tmp, 'artifacts');
  run(process.execPath, [BUILD, '--platform', 'windows', '--tag', 'next', '--version', '1.2.0', '--out-dir', out]);

  const exeName = 'agy-daddy-launcher-windows-setup.exe';
  const exePath = path.join(out, exeName);
  assert.deepEqual(fs.readdirSync(out).sort(), [exeName, SUMS_FILE].sort());
  assertChecksumsMatch(out, [exeName]);

  const installDir = path.join(tmp, 'installed launcher');
  run(exePath, ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', `/DIR=${installDir}`]);

  const psScripts = ['install-and-launch.ps1', 'install.ps1'];
  assertFiles(installDir, [
    ...psScripts,
    'Agy-Daddy-Launcher.cmd',
    'Agy-Daddy-Launcher.vbs',
    'agy-daddy-launcher.ico',
    'README.txt',
    'unins000.exe'
  ]);
  verifyPowerShell(installDir, psScripts);
  assert.match(fs.readFileSync(path.join(installDir, 'README.txt'), 'utf8'), /SmartScreen/);

  const env = {
    ...process.env,
    LOCALAPPDATA: path.join(tmp, 'local data'),
    AGY_DADDY_TAG: '',
    AGY_DADDY_BIN_DIR: path.join(tmp, 'test bin'),
    WRAPPER_TEST_TRACE: path.join(tmp, 'test-trace')
  };
  const fixturePath = path.join(tmp, 'fixture path');
  fs.mkdirSync(fixturePath);
  fs.writeFileSync(path.join(fixturePath, 'agy-daddy.cmd'), '@exit /b 1\r\n');
  env.PATH = `${fixturePath};${process.env.PATH}`;

  fs.writeFileSync(path.join(installDir, 'install.ps1'), [
    'param($Tag, [switch]$NoLauncher, [switch]$NoPath)',
    'Add-Content -LiteralPath $env:WRAPPER_TEST_TRACE "install $Tag $NoLauncher $NoPath"',
    'New-Item -ItemType Directory -Path $env:AGY_DADDY_BIN_DIR -Force | Out-Null',
    '@\'',
    '@echo off',
    'echo cli %*>>"%WRAPPER_TEST_TRACE%"',
    'exit /b 0',
    "'@ | Set-Content -LiteralPath (Join-Path $env:AGY_DADDY_BIN_DIR 'agy-daddy.cmd') -Encoding ASCII"
  ].join('\r\n') + '\r\n');

  const psOptions = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(installDir, 'install-and-launch.ps1')];
  run('powershell.exe', psOptions, { env });
  run('powershell.exe', [...psOptions, '-Quiet'], { env });
  assertFiles(env.LOCALAPPDATA, ['AgyDaddy/logs/wrapper.log']);
  assert.equal(
    fs.readFileSync(env.WRAPPER_TEST_TRACE, 'utf8').replace(/\r\n/g, '\n'),
    'install next True True\ncli launcher\ncli --help\ncli launcher\n'
  );

  // Silent uninstall verification
  run(path.join(installDir, 'unins000.exe'), ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART']);
  assert.ok(!fs.existsSync(path.join(installDir, 'Agy-Daddy-Launcher.vbs')), 'Expected launcher files removed on uninstall');
});

test('builds Linux .deb, .rpm, and .AppImage, verifies contents & AppRun execution', { skip: process.platform !== 'linux' }, (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy wrappers linux '));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const out = path.join(tmp, 'artifacts');
  run(process.execPath, [BUILD, '--platform', 'linux', '--tag', 'next', '--version', '1.2.0', '--out-dir', out]);

  const debName = 'agy-daddy-launcher-linux.deb';
  const rpmName = 'agy-daddy-launcher-linux.rpm';
  const appImageName = 'agy-daddy-launcher-linux.AppImage';
  assert.deepEqual(fs.readdirSync(out).sort(), [debName, rpmName, appImageName, SUMS_FILE].sort());
  assertChecksumsMatch(out, [debName, rpmName, appImageName]);

  // Verify .deb
  const debPath = path.join(out, debName);
  const debInfo = run('dpkg-deb', ['-I', debPath]);
  assert.match(debInfo, /Package:\s*agy-daddy-launcher/);
  assert.match(debInfo, /Architecture:\s*all/);
  const debFiles = run('dpkg-deb', ['-c', debPath]);
  assert.match(debFiles, /\/usr\/lib\/agy-daddy-launcher\/launch\.sh/);
  assert.match(debFiles, /\/usr\/bin\/agy-daddy-launcher/);
  assert.match(debFiles, /\/usr\/share\/applications\/agy-daddy-launcher\.desktop/);
  assert.match(debFiles, /\/usr\/share\/icons\/hicolor\/256x256\/apps\/agy-daddy-launcher\.png/);

  const debExtract = path.join(tmp, 'deb-extract');
  fs.mkdirSync(debExtract);
  run('dpkg-deb', ['-x', debPath, debExtract]);
  assertShellFiles(debExtract, [
    'usr/lib/agy-daddy-launcher/launch.sh',
    'usr/lib/agy-daddy-launcher/install.sh',
    'usr/bin/agy-daddy-launcher'
  ]);
  assert.match(
    fs.readFileSync(path.join(debExtract, 'usr/share/applications/agy-daddy-launcher.desktop'), 'utf8'),
    /^Exec=\/usr\/bin\/agy-daddy-launcher$/m
  );

  // Verify .rpm
  const rpmPath = path.join(out, rpmName);
  const rpmInfo = run('rpm', ['-qip', rpmPath]);
  assert.match(rpmInfo, /Name\s*:\s*agy-daddy-launcher/);
  assert.match(rpmInfo, /Architecture\s*:\s*noarch/);
  const rpmFiles = run('rpm', ['-qlp', rpmPath]);
  assert.match(rpmFiles, /\/usr\/lib\/agy-daddy-launcher\/launch\.sh/);
  assert.match(rpmFiles, /\/usr\/bin\/agy-daddy-launcher/);
  assert.match(rpmFiles, /\/usr\/share\/applications\/agy-daddy-launcher\.desktop/);
  assert.match(rpmFiles, /\/usr\/share\/icons\/hicolor\/256x256\/apps\/agy-daddy-launcher\.png/);

  // Verify .AppImage
  const appImagePath = path.join(out, appImageName);
  assert.equal(fs.statSync(appImagePath).mode & 0o111, 0o111, 'AppImage must be executable');
  const appImageExtract = path.join(tmp, 'appimage-extract');
  fs.mkdirSync(appImageExtract);
  run(appImagePath, ['--appimage-extract'], {
    cwd: appImageExtract,
    env: { ...process.env, APPIMAGE_EXTRACT_AND_RUN: '1' }
  });
  const squashRoot = path.join(appImageExtract, 'squashfs-root');
  assertFiles(squashRoot, [
    'agy-daddy-launcher.desktop',
    'agy-daddy-launcher.png',
    '.DirIcon',
    'usr/lib/agy-daddy-launcher/README.txt'
  ]);
  assertShellFiles(squashRoot, [
    'AppRun',
    'usr/lib/agy-daddy-launcher/launch.sh',
    'usr/lib/agy-daddy-launcher/install.sh'
  ]);

  // Verify AppRun first-launch install & CLI reuse
  const installer = path.join(squashRoot, 'usr/lib/agy-daddy-launcher/install.sh');
  const binOnPath = path.join(tmp, 'fixture path');
  fs.mkdirSync(binOnPath);
  fs.writeFileSync(path.join(binOnPath, 'agy-daddy'), '#!/bin/bash\nexit 1\n', { mode: 0o755 });
  const env = {
    ...process.env,
    PATH: `${binOnPath}:/usr/bin:/bin`,
    AGY_DADDY_TAG: '',
    AGY_DADDY_BIN_DIR: path.join(tmp, 'test bin'),
    WRAPPER_TEST_TRACE: path.join(tmp, 'test-trace')
  };
  fs.writeFileSync(installer, [
    'set -eu',
    'echo "install $*" >> "$WRAPPER_TEST_TRACE"',
    'mkdir -p "$AGY_DADDY_BIN_DIR"',
    'cat > "$AGY_DADDY_BIN_DIR/agy-daddy" <<\'CLI\'',
    '#!/bin/bash',
    'echo "cli $*" >> "$WRAPPER_TEST_TRACE"',
    'CLI',
    'chmod +x "$AGY_DADDY_BIN_DIR/agy-daddy"'
  ].join('\n') + '\n', { mode: 0o755 });

  const appRun = path.join(squashRoot, 'AppRun');
  run(appRun, [], { env });
  run(appRun, [], { env });
  assert.equal(
    fs.readFileSync(env.WRAPPER_TEST_TRACE, 'utf8'),
    'install --tag next --no-launcher --no-path\ncli launcher\ncli --help\ncli launcher\n'
  );
});

test('--checksums-only generates unified SHA-256 manifest for all 5 installers and rejects incomplete sets', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy wrappers sums '));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  for (const name of ALL_INSTALLERS) {
    fs.writeFileSync(path.join(tmp, name), `fixture:${name}\n`);
  }
  run(process.execPath, [BUILD, '--checksums-only', '--out-dir', tmp]);
  assertChecksumsMatch(tmp, ALL_INSTALLERS);

  fs.unlinkSync(path.join(tmp, ALL_INSTALLERS[4]));
  const failResult = spawnSync(process.execPath, [BUILD, '--checksums-only', '--out-dir', tmp], {
    encoding: 'utf8',
    windowsHide: true
  });
  assert.notEqual(failResult.status, 0);
  assert.match(failResult.stderr, /Missing wrapper artifacts/);
});
