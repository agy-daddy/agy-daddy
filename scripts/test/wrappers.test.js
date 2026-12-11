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

test('macOS signing & notarization config resolution and credential sanitization', () => {
  const {
    decodeApiKeyP8,
    resolveMacosNotaryConfig,
    resolveMacosSigningConfig,
    sanitizeToolArgs
  } = require('../build-wrappers');

  assert.deepEqual(resolveMacosSigningConfig({}), { signIdentity: '', mode: 'ad-hoc' });
  assert.deepEqual(resolveMacosSigningConfig({ MACOS_SIGN_IDENTITY: '  Developer ID Application: Test (TEAM123)  ' }), {
    signIdentity: 'Developer ID Application: Test (TEAM123)',
    mode: 'developer-id'
  });

  const noneCfg = resolveMacosNotaryConfig({});
  assert.equal(noneCfg.enabled, false);
  assert.equal(noneCfg.method, 'none');

  const partialCfg = resolveMacosNotaryConfig({ APPLE_API_KEY_ID: 'KEY123' });
  assert.equal(partialCfg.enabled, false);
  assert.match(partialCfg.reason, /incomplete-api-key-config/);
  assert.doesNotMatch(partialCfg.reason, /KEY123/);

  const rawPem = '-----BEGIN PRIVATE KEY-----\nTESTKEYDATA\n-----END PRIVATE KEY-----';
  const apiCfg = resolveMacosNotaryConfig({
    APPLE_API_KEY_P8: Buffer.from(rawPem, 'utf8').toString('base64'),
    APPLE_API_KEY_ID: 'KEY123',
    APPLE_API_ISSUER_ID: 'ISSUER456'
  });
  assert.equal(apiCfg.enabled, true);
  assert.equal(apiCfg.method, 'api-key');
  assert.equal(decodeApiKeyP8(apiCfg.apiKeyP8).toString('utf8'), rawPem);
  assert.equal(decodeApiKeyP8(rawPem).toString('utf8'), `${rawPem}\n`);

  const appleIdCfg = resolveMacosNotaryConfig({
    APPLE_ID: 'dev@example.com',
    APPLE_TEAM_ID: 'TEAM123456',
    APPLE_APP_PASSWORD: 'super-secret-app-password'
  });
  assert.equal(appleIdCfg.enabled, true);
  assert.equal(appleIdCfg.method, 'apple-id');

  const sanitized = sanitizeToolArgs([
    'notarytool', 'submit', '/tmp/app.dmg',
    '--apple-id', 'dev@example.com',
    '--team-id', 'TEAM123456',
    '--password', 'super-secret-app-password',
    '--wait'
  ]);
  assert.ok(!sanitized.includes('super-secret-app-password'));
  assert.equal(sanitized[sanitized.indexOf('--password') + 1], '***');
});

test('buildMacosDmg gracefully degrades to ad-hoc signing and constructs full Developer ID + notarization commands', (t) => {
  const { buildMacosDmg } = require('../build-wrappers');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-macos-sign-test-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const trayFixture = path.join(tmp, 'tray-fixture', 'Agy-Daddy Tray.app');
  fs.mkdirSync(path.join(trayFixture, 'Contents', 'MacOS'), { recursive: true });
  fs.writeFileSync(path.join(trayFixture, 'Contents', 'MacOS', 'AgyDaddyTray'), 'binary');

  // 1. Ad-hoc fallback when MACOS_SIGN_IDENTITY and notary vars are absent
  {
    const outDir = path.join(tmp, 'out-adhoc');
    const workTmp = path.join(tmp, 'work-adhoc');
    fs.mkdirSync(outDir, { recursive: true });
    fs.mkdirSync(workTmp, { recursive: true });
    const calls = [];
    const logs = [];
    buildMacosDmg(outDir, { tag: 'latest', version: '1.2.1', macosTray: trayFixture }, workTmp, {
      env: {},
      logger: { log: (...args) => logs.push(args.join(' ')) },
      execTool: (cmd, args) => {
        calls.push({ cmd, args });
        if (cmd === 'hdiutil') fs.writeFileSync(args[args.length - 1], 'dmg-bytes');
        return '';
      }
    });
    assert.deepEqual(calls.map((c) => `${c.cmd} ${c.args[0]}`), [
      'codesign --force',
      'codesign --verify',
      'hdiutil create'
    ]);
    assert.ok(calls[0].args.includes('-'));
    assert.ok(logs.some((line) => /ad-hoc/i.test(line) && /notarization skipped/i.test(line)));
  }

  // 2. Developer ID + App Store Connect API Key notarization
  {
    const outDir = path.join(tmp, 'out-apikey');
    const workTmp = path.join(tmp, 'work-apikey');
    fs.mkdirSync(outDir, { recursive: true });
    fs.mkdirSync(workTmp, { recursive: true });
    const calls = [];
    const logs = [];
    const secretPem = '-----BEGIN PRIVATE KEY-----\nSECRET_PRIVATE_KEY_MATERIAL\n-----END PRIVATE KEY-----';
    let capturedKeyContent = null;
    let capturedKeyPath = null;

    const dmgPath = buildMacosDmg(outDir, { tag: 'latest', version: '1.2.1', macosTray: trayFixture }, workTmp, {
      env: {
        MACOS_SIGN_IDENTITY: 'Developer ID Application: Agy-Daddy (TEAM999999)',
        APPLE_API_KEY_P8: secretPem,
        APPLE_API_KEY_ID: 'APIKEY01',
        APPLE_API_ISSUER_ID: 'ISSUER-UUID-01'
      },
      logger: { log: (...args) => logs.push(args.join(' ')) },
      execTool: (cmd, args) => {
        calls.push({ cmd, args });
        if (cmd === 'hdiutil') fs.writeFileSync(args[args.length - 1], 'dmg-bytes');
        if (cmd === 'xcrun' && args[0] === 'notarytool') {
          capturedKeyPath = args[args.indexOf('--key') + 1];
          capturedKeyContent = fs.readFileSync(capturedKeyPath, 'utf8');
        }
        return '';
      }
    });

    assert.equal(capturedKeyContent, `${secretPem}\n`);
    assert.equal(fs.existsSync(capturedKeyPath), false, 'Temporary .p8 key file must be deleted after notarization');
    assert.equal(calls.length, 9);
    assert.equal(calls[0].cmd, 'codesign');
    assert.ok(calls[0].args.includes('runtime'));
    assert.ok(calls[0].args.includes('--timestamp'));
    assert.match(calls[0].args[calls[0].args.length - 1], /Agy-Daddy Tray\.app$/);

    assert.equal(calls[1].cmd, 'codesign');
    assert.ok(calls[1].args.includes('--deep'));
    assert.ok(calls[1].args.includes('runtime'));
    assert.match(calls[1].args[calls[1].args.length - 1], /Agy-Daddy Launcher\.app$/);

    assert.deepEqual(calls[2].args.slice(0, 3), ['--verify', '--deep', '--strict']);
    assert.equal(calls[3].cmd, 'hdiutil');
    assert.deepEqual(calls[4].args, ['--force', '--timestamp', '--sign', 'Developer ID Application: Agy-Daddy (TEAM999999)', dmgPath]);
    assert.equal(calls[5].cmd, 'xcrun');
    assert.equal(calls[5].args[0], 'notarytool');
    assert.equal(calls[5].args[1], 'submit');
    assert.equal(calls[5].args[2], dmgPath);
    assert.ok(calls[5].args.includes('--wait'));
    assert.deepEqual(calls[6].args, ['stapler', 'staple', dmgPath]);
    assert.deepEqual(calls[7].args, ['stapler', 'validate', dmgPath]);
    assert.deepEqual(calls[8].args, ['-a', '-t', 'open', '--context', 'context:primary-signature', '-v', dmgPath]);
    assert.ok(!logs.join('\n').includes('SECRET_PRIVATE_KEY_MATERIAL'));
  }

  // 3. Developer ID + Apple ID notarization
  {
    const outDir = path.join(tmp, 'out-appleid');
    const workTmp = path.join(tmp, 'work-appleid');
    fs.mkdirSync(outDir, { recursive: true });
    fs.mkdirSync(workTmp, { recursive: true });
    const calls = [];
    const logs = [];
    const appPassword = 'abcd-efgh-ijkl-mnop-secret';

    buildMacosDmg(outDir, { tag: 'latest', version: '1.2.1' }, workTmp, {
      env: {
        MACOS_SIGN_IDENTITY: 'Developer ID Application: Agy-Daddy (TEAM999999)',
        APPLE_ID: 'release@agy-daddy.dev',
        APPLE_TEAM_ID: 'TEAM999999',
        APPLE_APP_PASSWORD: appPassword
      },
      logger: { log: (...args) => logs.push(args.join(' ')) },
      execTool: (cmd, args) => {
        calls.push({ cmd, args });
        if (cmd === 'hdiutil') fs.writeFileSync(args[args.length - 1], 'dmg-bytes');
        return '';
      }
    });

    const notaryCall = calls.find((c) => c.cmd === 'xcrun' && c.args[0] === 'notarytool');
    assert.ok(notaryCall);
    assert.ok(notaryCall.args.includes('--apple-id'));
    assert.ok(notaryCall.args.includes('--team-id'));
    assert.ok(notaryCall.args.includes('--password'));
    assert.ok(notaryCall.args.includes('--wait'));
    assert.ok(!logs.join('\n').includes(appPassword));
  }
});
