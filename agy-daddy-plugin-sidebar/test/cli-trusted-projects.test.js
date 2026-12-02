'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const workspaceOrg = require('../../agy-daddy-host/src/core/workspace-org');
const {
  resolveCliSettingsPath,
  makeTrustedPathDedupKey,
  parseTrustedWorkspacesFromSettings,
  readCliTrustedProjects
} = require('../src/cli-trusted-projects');

test('resolveCliSettingsPath honors explicit settingsPath, env override, and homeDir default', () => {
  assert.equal(
    resolveCliSettingsPath({ settingsPath: '  /custom/settings.json  ' }),
    '/custom/settings.json'
  );
  assert.equal(
    resolveCliSettingsPath({
      env: { AGY_DADDY_CLI_SETTINGS_PATH: '/env/antigravity-cli/settings.json' },
      homeDir: '/home/tester'
    }),
    '/env/antigravity-cli/settings.json'
  );
  assert.equal(
    resolveCliSettingsPath({ env: {}, homeDir: '/home/tester' }),
    path.join('/home/tester', '.gemini', 'antigravity-cli', 'settings.json')
  );
});

test('makeTrustedPathDedupKey normalizes trailing slashes, separators, case, and Windows drive letters', () => {
  assert.equal(
    makeTrustedPathDedupKey('c:\\Projects\\Demo\\', { caseInsensitive: false }),
    'c:/projects/demo'
  );
  assert.equal(
    makeTrustedPathDedupKey('C:/Projects/Demo///', { caseInsensitive: false }),
    'c:/projects/demo'
  );
  assert.equal(
    makeTrustedPathDedupKey('C:\\', { caseInsensitive: false }),
    'c:/'
  );
  assert.equal(
    makeTrustedPathDedupKey('/Users/Alice/Repo///', { caseInsensitive: true }),
    '/users/alice/repo'
  );
  assert.equal(
    makeTrustedPathDedupKey('/home/Alice/Repo/', { caseInsensitive: false }),
    '/home/Alice/Repo'
  );
});

test('parseTrustedWorkspacesFromSettings handles missing, malformed, and mixed entries safely', () => {
  assert.deepEqual(parseTrustedWorkspacesFromSettings(''), []);
  assert.deepEqual(parseTrustedWorkspacesFromSettings('{broken json'), []);
  assert.deepEqual(parseTrustedWorkspacesFromSettings('[]'), []);
  assert.deepEqual(parseTrustedWorkspacesFromSettings('{"trustedWorkspaces": "not-an-array"}'), []);
  assert.deepEqual(
    parseTrustedWorkspacesFromSettings(JSON.stringify({
      trustedWorkspaces: ['  /tmp/a  ', '', 123, null, '/tmp/bad\0path', '/tmp/b']
    })),
    ['/tmp/a', '/tmp/b']
  );
});

test('readCliTrustedProjects deduplicates symlinks, trailing slashes, and case variants without modifying settings', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cli-trusted-unit-'));
  try {
    const repoA = path.join(tempRoot, 'RepoAlpha');
    const repoB = path.join(tempRoot, 'RepoBeta');
    const regularFile = path.join(tempRoot, 'not-a-dir.txt');
    const missingDir = path.join(tempRoot, 'does-not-exist');
    const symlinkToA = path.join(tempRoot, 'RepoAlphaLink');
    const brokenSymlink = path.join(tempRoot, 'BrokenLink');

    fs.mkdirSync(repoA, { recursive: true });
    fs.mkdirSync(repoB, { recursive: true });
    fs.writeFileSync(regularFile, 'hello', 'utf8');
    fs.symlinkSync(repoA, symlinkToA);
    fs.symlinkSync(missingDir, brokenSymlink);

    const realA = workspaceOrg.canonicalizePath(repoA);
    const realB = workspaceOrg.canonicalizePath(repoB);

    const settingsFile = path.join(tempRoot, 'settings.json');
    const rawSettings = JSON.stringify({
      agentMode: 'accept-edits',
      trustedWorkspaces: [
        `${repoA}/`,
        symlinkToA,
        `${realA}///`,
        repoB,
        missingDir,
        regularFile,
        brokenSymlink,
        '/',
        '/etc',
        path.join(os.homedir(), '.ssh')
      ]
    }, null, 2);
    fs.writeFileSync(settingsFile, rawSettings, 'utf8');

    const result = readCliTrustedProjects({
      workspaceOrg,
      settingsPath: settingsFile
    });

    assert.deepEqual(result, [realA, realB]);
    assert.equal(fs.readFileSync(settingsFile, 'utf8'), rawSettings, 'CLI settings file must never be modified');

    // Case-insensitive deduplication with explicit caseInsensitive: true
    const caseSettingsFile = path.join(tempRoot, 'case-settings.json');
    fs.writeFileSync(caseSettingsFile, JSON.stringify({
      trustedWorkspaces: [realA, realA.toUpperCase()]
    }), 'utf8');
    const caseRes = readCliTrustedProjects({
      workspaceOrg: {
        normalizeLocalPath: (p) => String(p).trim(),
        canonicalizePath: (p) => String(p).trim(),
        isForbiddenSystemRoot: () => false,
        isTempBridgeWorkspace: () => false
      },
      settingsPath: caseSettingsFile,
      caseInsensitive: true,
      fsImpl: {
        readFileSync: (p, enc) => fs.readFileSync(p, enc),
        statSync: () => ({ isDirectory: () => true }),
        opendirSync: () => ({ readSync: () => null, closeSync: () => {} })
      }
    });
    assert.deepEqual(caseRes, [realA]);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('readCliTrustedProjects silently skips missing config, invalid JSON, and unreadable directories', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cli-trusted-err-'));
  const lockedDir = path.join(tempRoot, 'locked-dir');
  const noSearchDir = path.join(tempRoot, 'no-search-dir');
  const openDir = path.join(tempRoot, 'open-dir');
  try {
    fs.mkdirSync(lockedDir, { recursive: true });
    fs.mkdirSync(noSearchDir, { recursive: true });
    fs.writeFileSync(path.join(noSearchDir, 'project.txt'), 'ok', 'utf8');
    fs.mkdirSync(openDir, { recursive: true });

    // Missing config file
    assert.deepEqual(
      readCliTrustedProjects({
        workspaceOrg,
        settingsPath: path.join(tempRoot, 'missing-settings.json')
      }),
      []
    );

    // Corrupt config file
    const corruptFile = path.join(tempRoot, 'corrupt.json');
    fs.writeFileSync(corruptFile, '{not valid json', 'utf8');
    assert.deepEqual(
      readCliTrustedProjects({
        workspaceOrg,
        settingsPath: corruptFile
      }),
      []
    );

    // Unreadable / non-searchable directories (skip chmod test if running as root)
    const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
    if (!isRoot && process.platform !== 'win32') {
      fs.chmodSync(lockedDir, 0o000);
      fs.chmodSync(noSearchDir, 0o444);
      const settingsFile = path.join(tempRoot, 'perm-settings.json');
      fs.writeFileSync(settingsFile, JSON.stringify({
        trustedWorkspaces: [lockedDir, noSearchDir, openDir]
      }), 'utf8');
      const result = readCliTrustedProjects({
        workspaceOrg,
        settingsPath: settingsFile
      });
      assert.deepEqual(result, [workspaceOrg.canonicalizePath(openDir)]);
    }

    // Cross-platform ACL / directory-listing denial check (runs on Windows too without relying on accessSync)
    const aclSettingsFile = path.join(tempRoot, 'acl-settings.json');
    const deniedDir = path.join(tempRoot, 'acl-denied-dir');
    fs.mkdirSync(deniedDir, { recursive: true });
    fs.writeFileSync(aclSettingsFile, JSON.stringify({
      trustedWorkspaces: [deniedDir, openDir]
    }), 'utf8');
    let closedOpenDirCount = 0;
    const realDenied = workspaceOrg.canonicalizePath(deniedDir);
    const realOpen = workspaceOrg.canonicalizePath(openDir);
    const aclResult = readCliTrustedProjects({
      workspaceOrg,
      settingsPath: aclSettingsFile,
      fsImpl: {
        readFileSync: (p, enc) => fs.readFileSync(p, enc),
        statSync: (p) => fs.statSync(p),
        opendirSync: (p) => {
          const norm = workspaceOrg.canonicalizePath(p);
          if (norm === realDenied) {
            const err = new Error('EPERM: operation not permitted, opendir');
            err.code = 'EPERM';
            throw err;
          }
          return {
            readSync: () => null,
            closeSync: () => { closedOpenDirCount += 1; }
          };
        }
      }
    });
    assert.deepEqual(aclResult, [realOpen]);
    assert.equal(closedOpenDirCount, 1, 'Accessible directory handle must be closed after probe');

    // readSync failure (e.g. ACL denies listing after opendir) must still close handle and reject directory
    let closedDeniedReadCount = 0;
    const aclReadResult = readCliTrustedProjects({
      workspaceOrg,
      settingsPath: aclSettingsFile,
      fsImpl: {
        readFileSync: (p, enc) => fs.readFileSync(p, enc),
        statSync: (p) => fs.statSync(p),
        opendirSync: (p) => {
          const norm = workspaceOrg.canonicalizePath(p);
          return {
            readSync: () => {
              if (norm === realDenied) {
                const err = new Error('EACCES: permission denied, readdir');
                err.code = 'EACCES';
                throw err;
              }
              return null;
            },
            closeSync: () => {
              if (norm === realDenied) closedDeniedReadCount += 1;
            }
          };
        }
      }
    });
    assert.deepEqual(aclReadResult, [realOpen]);
    assert.equal(closedDeniedReadCount, 1, 'Denied directory handle must still be closed in finally');
  } finally {
    try {
      fs.chmodSync(lockedDir, 0o755);
    } catch {}
    try {
      fs.chmodSync(noSearchDir, 0o755);
    } catch {}
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
