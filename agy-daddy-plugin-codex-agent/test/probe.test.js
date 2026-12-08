'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const {
  listCodexCommonBinDirs,
  resolveNativeCodex,
  listWslDistros,
  probeCodexRuntime,
  windowsToWslPath,
  wslToWindowsPath,
  isWindowsNtfsPath
} = require('../src/probe');

function makeMockFs(execPaths = [], options = {}) {
  const execSet = new Set(execPaths);
  const nonExecSet = new Set(options.nonExecPaths || []);
  const dirSet = new Set(options.dirPaths || []);
  const readdirMap = options.readdirMap || {};
  const procVersion = options.procVersion || '';

  return {
    existsSync(p) {
      return execSet.has(p) || nonExecSet.has(p) || dirSet.has(p) || Boolean(readdirMap[p]);
    },
    statSync(p) {
      if (dirSet.has(p)) return { isFile: () => false, isDirectory: () => true };
      if (execSet.has(p) || nonExecSet.has(p)) return { isFile: () => true, isDirectory: () => false };
      const err = new Error(`ENOENT: ${p}`);
      err.code = 'ENOENT';
      throw err;
    },
    accessSync(p) {
      if (nonExecSet.has(p)) {
        const err = new Error(`EACCES: ${p}`);
        err.code = 'EACCES';
        throw err;
      }
      if (!execSet.has(p)) {
        const err = new Error(`ENOENT: ${p}`);
        err.code = 'ENOENT';
        throw err;
      }
    },
    readdirSync(p) {
      return (readdirMap[p] || []).map((name) => ({ name, isDirectory: () => true }));
    },
    readFileSync(p) {
      if (p === '/proc/version' && procVersion) return procVersion;
      const err = new Error(`ENOENT: ${p}`);
      err.code = 'ENOENT';
      throw err;
    }
  };
}

test('listCodexCommonBinDirs covers all official and package-manager sources across platforms', () => {
  const macDirs = listCodexCommonBinDirs('darwin', '/Users/alice', {
    BUN_INSTALL: '/Users/alice/.bun-custom',
    PNPM_HOME: '/Users/alice/.pnpm-custom',
    npm_config_prefix: '/Users/alice/.npm-custom'
  }, makeMockFs([], {
    readdirMap: {
      '/Users/alice/.nvm/versions/node': ['v22.4.0', 'v24.1.0'],
      '/Users/alice/.fnm/node-versions': ['v22.10.0']
    }
  }));
  const macPaths = macDirs.map((d) => d.dir);
  for (const expected of [
    '/Users/alice/.local/bin',
    '/Users/alice/.codex/bin',
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/Users/alice/.nvm/versions/node/v24.1.0/bin',
    '/Users/alice/.fnm/node-versions/v22.10.0/installation/bin',
    '/Users/alice/.volta/bin',
    '/Users/alice/.local/share/mise/shims',
    '/Users/alice/.asdf/shims',
    '/Users/alice/.npm-global/bin',
    '/Users/alice/.pnpm-custom',
    '/Users/alice/.yarn/bin',
    '/Users/alice/.bun-custom/bin',
    '/Users/alice/.npm-custom/bin'
  ]) {
    assert.ok(macPaths.includes(expected), `macOS missing ${expected}`);
  }

  const linuxDirs = listCodexCommonBinDirs('linux', '/home/bob', {}, makeMockFs());
  assert.ok(linuxDirs.some((d) => d.dir === '/home/linuxbrew/.linuxbrew/bin' && d.source === 'linuxbrew'));
  assert.ok(linuxDirs.some((d) => d.dir === '/home/bob/.codex/bin' && d.source === 'official-script'));

  const winDirs = listCodexCommonBinDirs('win32', 'C:\\Users\\Alice', {
    USERPROFILE: 'C:\\Users\\Alice',
    APPDATA: 'C:\\Users\\Alice\\AppData\\Roaming',
    LOCALAPPDATA: 'C:\\Users\\Alice\\AppData\\Local',
    ProgramData: 'C:\\ProgramData',
    NVM_HOME: 'C:\\nvm4w',
    NVM_SYMLINK: 'C:\\Program Files\\nodejs'
  }, makeMockFs([], {
    readdirMap: {
      'C:\\nvm4w': ['v22.11.0'],
      'C:\\Users\\Alice\\AppData\\Local\\fnm\\node-versions': ['v22.5.0']
    }
  }));
  const winPaths = winDirs.map((d) => d.dir);
  for (const expected of [
    'C:\\Users\\Alice\\.local\\bin',
    'C:\\Users\\Alice\\AppData\\Local\\Programs\\codex',
    'C:\\Users\\Alice\\AppData\\Local\\Microsoft\\WinGet\\Links',
    'C:\\ProgramData\\chocolatey\\bin',
    'C:\\Users\\Alice\\scoop\\shims',
    'C:\\Users\\Alice\\AppData\\Roaming\\npm',
    'C:\\Users\\Alice\\AppData\\Local\\pnpm',
    'C:\\Users\\Alice\\AppData\\Local\\Yarn\\bin',
    'C:\\Program Files\\nodejs',
    'C:\\nvm4w\\v22.11.0',
    'C:\\Users\\Alice\\AppData\\Local\\fnm\\node-versions\\v22.5.0\\installation',
    'C:\\Users\\Alice\\AppData\\Local\\Volta\\bin',
    'C:\\Users\\Alice\\.bun\\bin'
  ]) {
    assert.ok(winPaths.includes(expected), `Windows missing ${expected}`);
  }
});

test('resolveNativeCodex filters /mnt/<drive>/.../codex.exe when running inside WSL', () => {
  const fsImpl = makeMockFs(
    ['/mnt/c/Users/Alice/AppData/Roaming/npm/codex.exe', '/home/bob/.local/bin/codex'],
    { procVersion: 'Linux version 5.15.146.1-microsoft-standard-WSL2' }
  );
  const res = resolveNativeCodex('codex', {
    platform: 'linux',
    homeDir: '/home/bob',
    env: {
      PATH: '/mnt/c/Users/Alice/AppData/Roaming/npm:/usr/bin',
      WSL_DISTRO_NAME: 'Ubuntu'
    },
    fsImpl
  });
  assert.equal(res.found, true);
  assert.equal(res.resolvedPath, '/home/bob/.local/bin/codex');
});

test('Windows runtimeTarget=auto prefers native codex.exe over WSL and falls back to WSL when native missing', () => {
  const fsWithNative = makeMockFs(['C:\\Users\\Alice\\.local\\bin\\codex.exe']);
  let wslCalled = false;
  const nativeFirst = probeCodexRuntime({
    platform: 'win32',
    runtimeTarget: 'auto',
    homeDir: 'C:\\Users\\Alice',
    env: { USERPROFILE: 'C:\\Users\\Alice', PATH: '' },
    fsImpl: fsWithNative,
    listWslDistros: () => {
      wslCalled = true;
      return { ok: true, distros: ['Ubuntu'] };
    },
    execFileSync: (cmd) => {
      if (cmd.endsWith('codex.exe')) return 'codex-cli 0.174.0\n';
      return '';
    }
  });
  assert.equal(nativeFirst.found, true);
  assert.equal(nativeFirst.target, 'native');
  assert.equal(nativeFirst.wsl, false);
  assert.equal(wslCalled, false);

  // When native is missing, auto falls back to WSL
  const fsWithoutNative = makeMockFs([]);
  const wslFallback = probeCodexRuntime({
    platform: 'win32',
    runtimeTarget: 'auto',
    homeDir: 'C:\\Users\\Alice',
    env: { USERPROFILE: 'C:\\Users\\Alice', PATH: '' },
    fsImpl: fsWithoutNative,
    execFileSync: (cmd, args) => {
      if (cmd === 'wsl.exe' && args[0] === '-l') {
        return Buffer.from('Ubuntu\r\nDebian\r\n', 'utf16le');
      }
      if (cmd === 'wsl.exe' && args.includes('-d')) {
        assert.equal(args[1], 'Ubuntu');
        return '/home/alice/.local/bin/codex\ncodex-cli 0.174.0\n';
      }
      throw new Error(`unexpected exec: ${cmd}`);
    }
  });
  assert.equal(wslFallback.found, true);
  assert.equal(wslFallback.target, 'wsl');
  assert.equal(wslFallback.wsl, true);
  assert.equal(wslFallback.wslDistro, 'Ubuntu');
  assert.equal(wslFallback.path, '/home/alice/.local/bin/codex');
  assert.equal(wslFallback.version, 'codex-cli 0.174.0');
});

test('WSL distro parsing, path conversion, NTFS warning, and manual binPath errors', () => {
  const distros = listWslDistros({
    execFileSync: () => Buffer.from('Ubuntu-24.04\r\nDebian\r\n', 'utf16le')
  });
  assert.deepEqual(distros, { ok: true, distros: ['Ubuntu-24.04', 'Debian'] });

  assert.equal(windowsToWslPath('C:\\Users\\Alice\\repo'), '/mnt/c/Users/Alice/repo');
  assert.equal(windowsToWslPath('\\\\wsl.localhost\\Ubuntu\\home\\alice\\repo'), '/home/alice/repo');
  assert.equal(wslToWindowsPath('/mnt/d/work/repo'), 'D:\\work\\repo');
  assert.equal(wslToWindowsPath('/home/alice/repo', 'Ubuntu-24.04'), '\\\\wsl.localhost\\Ubuntu-24.04\\home\\alice\\repo');
  assert.equal(isWindowsNtfsPath('C:\\work\\wt'), true);
  assert.equal(isWindowsNtfsPath('/mnt/c/work/wt'), true);
  assert.equal(isWindowsNtfsPath('/home/alice/wt'), false);

  const fsImpl = makeMockFs(['/Users/alice/bin/codex', 'C:\\Users\\Alice\\bin\\codex.exe'], {
    nonExecPaths: ['/Users/alice/bin/noexec'],
    dirPaths: ['/Users/alice/bin']
  });
  assert.equal(
    probeCodexRuntime({ platform: 'darwin', binPath: '~/bin/codex', homeDir: '/Users/alice', fsImpl, includeVersion: false }).resolvedPath,
    path.posix.join('/Users/alice', 'bin/codex')
  );
  assert.equal(
    probeCodexRuntime({ platform: 'win32', binPath: '~/bin/codex.exe', homeDir: 'C:\\Users\\Alice', fsImpl, includeVersion: false }).resolvedPath,
    'C:\\Users\\Alice\\bin\\codex.exe'
  );
  assert.equal(
    probeCodexRuntime({ platform: 'darwin', binPath: '/Users/alice/bin/missing', fsImpl, includeVersion: false }).reason,
    'not_found'
  );
  assert.equal(
    probeCodexRuntime({ platform: 'darwin', binPath: '/Users/alice/bin', fsImpl, includeVersion: false }).reason,
    'not_a_file'
  );
  assert.equal(
    probeCodexRuntime({ platform: 'darwin', binPath: '/Users/alice/bin/noexec', fsImpl, includeVersion: false }).reason,
    'not_executable'
  );
});
