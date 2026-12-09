'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  listClaudeBinDirs,
  listWslDistros,
  probeAcpBridge,
  probeClaudeRuntime,
  resolveNativeCommand,
  windowsToWslPath,
  wslToWindowsPath
} = require('../src/runtime-probe');

function makeMockFs(files = [], dirs = [], options = {}) {
  const fileSet = new Set(files.map((p) => p.replace(/\\/g, '/')));
  const dirMap = new Map();
  for (const [d, entries] of Object.entries(dirs)) {
    dirMap.set(d.replace(/\\/g, '/'), entries);
  }
  const nonExecSet = new Set((options.nonExecutable || []).map((p) => p.replace(/\\/g, '/')));
  const dirOnlySet = new Set((options.directories || []).map((p) => p.replace(/\\/g, '/')));

  return {
    constants: fs.constants,
    statSync(p) {
      const norm = String(p).replace(/\\/g, '/');
      if (dirOnlySet.has(norm)) {
        return { isFile: () => false, isDirectory: () => true };
      }
      if (fileSet.has(norm)) {
        return { isFile: () => true, isDirectory: () => false };
      }
      const err = new Error(`ENOENT: ${p}`);
      err.code = 'ENOENT';
      throw err;
    },
    accessSync(p) {
      const norm = String(p).replace(/\\/g, '/');
      if (nonExecSet.has(norm)) {
        const err = new Error(`EACCES: ${p}`);
        err.code = 'EACCES';
        throw err;
      }
      if (!fileSet.has(norm)) {
        const err = new Error(`ENOENT: ${p}`);
        err.code = 'ENOENT';
        throw err;
      }
    },
    readdirSync(p) {
      const norm = String(p).replace(/\\/g, '/');
      const entries = dirMap.get(norm);
      if (!entries) {
        const err = new Error(`ENOENT: ${p}`);
        err.code = 'ENOENT';
        throw err;
      }
      return entries.map((e) => ({
        name: e.name,
        isDirectory: () => e.type === 'dir',
        isFile: () => e.type === 'file',
        isSymbolicLink: () => e.type === 'symlink'
      }));
    },
    readFileSync(p) {
      if (options.procVersion && String(p) === '/proc/version') {
        return options.procVersion;
      }
      throw new Error(`ENOENT: ${p}`);
    }
  };
}

test('listClaudeBinDirs covers macOS/Linux/Windows official, package managers, and JS version managers', () => {
  const macDirs = listClaudeBinDirs('darwin', '/Users/alice', {
    BUN_INSTALL: '/Users/alice/.custom-bun',
    PNPM_HOME: '/Users/alice/.pnpm-home',
    npm_config_prefix: '/Users/alice/.npm-prefix'
  }, makeMockFs([], {
    '/Users/alice/.nvm/versions/node': [{ name: 'v22.4.0', type: 'dir' }, { name: 'v20.11.0', type: 'dir' }],
    '/Users/alice/.fnm/node-versions': [{ name: 'v22.5.0', type: 'dir' }]
  })).map((d) => `${d.source}:${d.dir}`);

  assert.ok(macDirs.includes('official-native:/Users/alice/.local/bin'));
  assert.ok(macDirs.includes('official-native:/Users/alice/.claude/local'));
  assert.ok(macDirs.includes('homebrew:/opt/homebrew/bin'));
  assert.ok(macDirs.includes('homebrew:/usr/local/bin'));
  assert.ok(macDirs.includes('macports:/opt/local/bin'));
  assert.ok(macDirs.includes('bun:/Users/alice/.custom-bun/bin'));
  assert.ok(macDirs.includes('bun:/Users/alice/.bun/bin'));
  assert.ok(macDirs.includes('pnpm:/Users/alice/.pnpm-home'));
  assert.ok(macDirs.includes('yarn:/Users/alice/.yarn/bin'));
  assert.ok(macDirs.includes('nvm:/Users/alice/.nvm/versions/node/v22.4.0/bin'));
  assert.ok(macDirs.includes('fnm:/Users/alice/.fnm/node-versions/v22.5.0/installation/bin'));
  assert.ok(macDirs.includes('volta:/Users/alice/.volta/bin'));
  assert.ok(macDirs.includes('mise:/Users/alice/.local/share/mise/shims'));
  assert.ok(macDirs.includes('asdf:/Users/alice/.asdf/shims'));

  const linuxDirs = listClaudeBinDirs('linux', '/home/bob', {}, makeMockFs([], {})).map((d) => `${d.source}:${d.dir}`);
  assert.ok(linuxDirs.includes('official-native:/home/bob/.local/bin'));
  assert.ok(linuxDirs.includes('linuxbrew:/home/linuxbrew/.linuxbrew/bin'));

  const winDirs = listClaudeBinDirs('win32', 'C:\\Users\\bob', {
    USERPROFILE: 'C:\\Users\\bob',
    LOCALAPPDATA: 'C:\\Users\\bob\\AppData\\Local',
    APPDATA: 'C:\\Users\\bob\\AppData\\Roaming',
    ProgramData: 'C:\\ProgramData',
    NVM_SYMLINK: 'C:\\Program Files\\nodejs',
    NVM_HOME: 'C:\\Users\\bob\\AppData\\Roaming\\nvm'
  }, makeMockFs([], {
    'C:/Users/bob/AppData/Roaming/nvm': [{ name: 'v22.4.0', type: 'dir' }]
  })).map((d) => `${d.source}:${d.dir}`);

  assert.ok(winDirs.includes('official-native:C:\\Users\\bob\\.local\\bin'));
  assert.ok(winDirs.includes('official-native:C:\\Users\\bob\\AppData\\Local\\Programs\\claude-code'));
  assert.ok(winDirs.includes('official-native:C:\\Users\\bob\\.claude\\local'));
  assert.ok(winDirs.includes('winget:C:\\Users\\bob\\AppData\\Local\\Microsoft\\WinGet\\Links'));
  assert.ok(winDirs.includes('scoop:C:\\Users\\bob\\scoop\\shims'));
  assert.ok(winDirs.includes('chocolatey:C:\\ProgramData\\chocolatey\\bin'));
  assert.ok(winDirs.includes('nvm-windows:C:\\Program Files\\nodejs'));
  assert.ok(winDirs.includes('nvm-windows:C:\\Users\\bob\\AppData\\Roaming\\nvm\\v22.4.0'));
});

test('resolveNativeCommand detects official versioned binary and validates manual binPath errors', () => {
  const fsImpl = makeMockFs(
    ['/home/bob/.local/share/claude/versions/2.1.0', '/tmp/not-exec'],
    { '/home/bob/.local/share/claude/versions': [{ name: '2.1.0', type: 'file' }] },
    { nonExecutable: ['/tmp/not-exec'], directories: ['/tmp/some-dir'] }
  );

  const versioned = resolveNativeCommand('claude', {
    platform: 'linux',
    homeDir: '/home/bob',
    env: { PATH: '' },
    fsImpl
  });
  assert.equal(versioned.found, true);
  assert.equal(versioned.source, 'official-native-versions');
  assert.equal(versioned.resolvedPath, '/home/bob/.local/share/claude/versions/2.1.0');

  assert.equal(resolveNativeCommand('/tmp/missing', { platform: 'linux', fsImpl }).reason, 'not_found');
  assert.equal(resolveNativeCommand('/tmp/some-dir', { platform: 'linux', fsImpl }).reason, 'not_a_file');
  assert.equal(resolveNativeCommand('/tmp/not-exec', { platform: 'linux', fsImpl }).reason, 'not_executable');
});

test('WSL host filters /mnt/*/claude.exe from PATH and prefers native Linux claude', () => {
  const fsImpl = makeMockFs(
    ['/mnt/c/Users/bob/.local/bin/claude.exe', '/home/bob/.local/bin/claude'],
    {},
    { procVersion: 'Linux version 5.15.0-microsoft-standard-WSL2' }
  );
  const res = resolveNativeCommand('claude', {
    platform: 'linux',
    homeDir: '/home/bob',
    env: { PATH: '/mnt/c/Users/bob/.local/bin:/usr/bin', WSL_DISTRO_NAME: 'Ubuntu' },
    fsImpl
  });
  assert.equal(res.found, true);
  assert.equal(res.resolvedPath, '/home/bob/.local/bin/claude');

  const onlyExeFs = makeMockFs(
    ['/mnt/c/Users/bob/.local/bin/claude.exe'],
    {},
    { procVersion: 'Linux version 5.15.0-microsoft-standard-WSL2' }
  );
  const filteredOut = resolveNativeCommand('claude', {
    platform: 'linux',
    homeDir: '/home/bob',
    env: { PATH: '/mnt/c/Users/bob/.local/bin', WSL_DISTRO_NAME: 'Ubuntu' },
    fsImpl: onlyExeFs
  });
  assert.equal(filteredOut.found, false);
});

test('Windows <-> WSL path conversion and listWslDistros UTF-16LE parsing + NTFS hint', () => {
  assert.equal(windowsToWslPath('C:\\Users\\alice\\repo'), '/mnt/c/Users/alice/repo');
  assert.equal(windowsToWslPath('\\\\wsl.localhost\\Ubuntu\\home\\alice\\repo'), '/home/alice/repo');
  assert.equal(wslToWindowsPath('/mnt/d/work/repo'), 'D:\\work\\repo');
  assert.equal(wslToWindowsPath('/home/alice/repo', 'Ubuntu-22.04'), '\\\\wsl.localhost\\Ubuntu-22.04\\home\\alice\\repo');

  const utf16 = Buffer.from('Ubuntu-22.04\r\nDebian\r\n', 'utf16le');
  const distros = listWslDistros({ execFileSync: () => utf16 });
  assert.equal(distros.ok, true);
  assert.deepEqual(distros.distros, ['Ubuntu-22.04', 'Debian']);

  const wslProbe = probeClaudeRuntime({
    platform: 'win32',
    runtimeTarget: 'wsl',
    wslDistro: 'Ubuntu-22.04',
    worktreePath: 'C:\\Users\\alice\\repo',
    execFileSync(cmd) {
      assert.equal(cmd, 'wsl.exe');
      if (arguments[1]?.[0] === '-l') return utf16;
      return '/home/alice/.local/bin/claude\n2.1.5 (Claude Code)\n';
    }
  });
  assert.equal(wslProbe.found, true);
  assert.equal(wslProbe.target, 'wsl');
  assert.equal(wslProbe.wslDistro, 'Ubuntu-22.04');
  assert.equal(wslProbe.path, '/home/alice/.local/bin/claude');
  assert.ok(wslProbe.hints.some((h) => h.code === 'WSL_NTFS_WORKTREE'));
});

test('probeAcpBridge detects local binary or npx fallback', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-bridge-probe-'));
  const platform = process.platform;
  const isWin = platform === 'win32';
  const ext = isWin ? '.cmd' : '';
  try {
    const fakeBridge = path.join(tmpDir, `claude-agent-acp${ext}`);
    const fakeNpx = path.join(tmpDir, `npx${ext}`);
    fs.writeFileSync(fakeBridge, isWin ? '@echo off\r\necho 0.115.1\r\n' : '#!/bin/sh\necho "0.115.1"\n', { mode: 0o755 });
    fs.writeFileSync(fakeNpx, isWin ? '@echo off\r\necho 10.0.0\r\n' : '#!/bin/sh\necho "10.0.0"\n', { mode: 0o755 });

    const localRes = probeAcpBridge({
      platform,
      env: { PATH: tmpDir },
      includeVersion: false
    });
    assert.equal(localRes.found, true);
    assert.equal(localRes.resolvedPath, fakeBridge);

    fs.unlinkSync(fakeBridge);
    const npxRes = probeAcpBridge({
      platform,
      env: { PATH: tmpDir },
      allowNpxBridge: true,
      includeVersion: false
    });
    assert.equal(npxRes.found, false);
    assert.equal(npxRes.canUseNpx, true);
    assert.equal(npxRes.npxPath, fakeNpx);

    const disabledRes = probeAcpBridge({
      platform,
      env: { PATH: tmpDir },
      allowNpxBridge: false,
      includeVersion: false
    });
    assert.equal(disabledRes.found, false);
    assert.equal(disabledRes.canUseNpx, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
