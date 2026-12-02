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
        accessSync: () => {}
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
  const openDir = path.join(tempRoot, 'open-dir');
  try {
    fs.mkdirSync(lockedDir, { recursive: true });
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

    // Unreadable directory (skip chmod test if running as root)
    const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
    if (!isRoot && process.platform !== 'win32') {
      fs.chmodSync(lockedDir, 0o000);
      const settingsFile = path.join(tempRoot, 'perm-settings.json');
      fs.writeFileSync(settingsFile, JSON.stringify({
        trustedWorkspaces: [lockedDir, openDir]
      }), 'utf8');
      const result = readCliTrustedProjects({
        workspaceOrg,
        settingsPath: settingsFile
      });
      assert.deepEqual(result, [workspaceOrg.canonicalizePath(openDir)]);
    }
  } finally {
    try {
      fs.chmodSync(lockedDir, 0o755);
    } catch {}
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
