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
  parsePathFilterList,
  compilePathFilterRules,
  matchesPathFilterRules,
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

test('parsePathFilterList splits on semicolons/newlines, trims, dedups, and accepts arrays', () => {
  assert.deepEqual(parsePathFilterList(''), []);
  assert.deepEqual(parsePathFilterList(undefined), []);
  assert.deepEqual(
    parsePathFilterList(' /a ; ;/b\n/a\r\n ~/c ;bad\0entry'),
    ['/a', '/b', '~/c']
  );
  assert.deepEqual(parsePathFilterList(['/x', ' /y ', 1, '', '/x']), ['/x', '/y']);
});

test('compilePathFilterRules matches path prefixes by segment, ~ expansion, wildcards, and ignores relative entries', () => {
  const opts = { homeDir: '/home/tester', caseInsensitive: false };
  const rules = compilePathFilterRules('/work/team; ~/Projects/demo; relative/dir; /src/**/repo-*; **/node_modules; /opt/a?c', opts);
  const hit = (p) => matchesPathFilterRules(rules, [p], { caseInsensitive: false });
  assert.equal(rules.length, 5, 'relative entry must be ignored');
  assert.equal(hit('/work/team'), true);
  assert.equal(hit('/work/team/'), true);
  assert.equal(hit('/work/team/app'), true);
  assert.equal(hit('/work/teammate'), false, 'prefix must match whole path segments');
  assert.equal(hit('/home/tester/Projects/demo/sub'), true);
  assert.equal(hit('/home/tester/Projects/demo2'), false);
  assert.equal(hit('/x/relative/dir'), false);
  assert.equal(hit('/src/a/b/repo-one'), true);
  assert.equal(hit('/src/repo-two/inner'), false, '** requires the separating slash before repo-*');
  assert.equal(hit('/srcx/a/repo-one'), false);
  assert.equal(hit('/any/where/node_modules/pkg'), true);
  assert.equal(hit('/opt/abc'), true);
  assert.equal(hit('/opt/abbc'), false);
  assert.equal(hit('/elsewhere'), false);

  const ciRules = compilePathFilterRules('/Users/Alice/Work', { homeDir: '/home/tester', caseInsensitive: true });
  assert.equal(matchesPathFilterRules(ciRules, ['/users/alice/work/Repo'], { caseInsensitive: true }), true);
  const csRules = compilePathFilterRules('/Users/Alice/Work', { homeDir: '/home/tester', caseInsensitive: false });
  assert.equal(matchesPathFilterRules(csRules, ['/users/alice/work/Repo'], { caseInsensitive: false }), false);

  const rootRules = compilePathFilterRules('/', opts);
  assert.equal(matchesPathFilterRules(rootRules, ['/anything/here'], { caseInsensitive: false }), true);
  const winRules = compilePathFilterRules('C:\\Work\\', opts);
  assert.equal(winRules.length, 1, 'Windows drive rule must not gain a bogus POSIX cwd-resolved duplicate');
  assert.equal(matchesPathFilterRules(winRules, ['c:/work/repo'], { caseInsensitive: false }), true);
  assert.equal(matchesPathFilterRules(winRules, ['c:/workshop'], { caseInsensitive: false }), false);
  assert.deepEqual(compilePathFilterRules('', opts), []);
  assert.equal(matchesPathFilterRules([], ['/a'], opts), false);
});

test('compilePathFilterRules skips foreign-OS realpath resolution and preserves Windows drive roots', () => {
  const seenResolved = [];
  const winStyleOrg = {
    normalizeLocalPath: (p) => {
      seenResolved.push(p);
      // Simulate Windows path.resolve prepending D: to leading-slash POSIX paths
      if (/^\//.test(p) && !/^\/\//.test(p)) return `D:${p.replace(/\//g, '\\')}`;
      return p.replace(/\//g, '\\');
    },
    canonicalizePath: (p) => p
  };

  // POSIX rules compiled on Windows must not call resolveRealPath and fabricate D:\... duplicates
  const posixOnWin = compilePathFilterRules('/work/team; ~/Projects/demo; relative/dir; /src/**/repo-*; **/node_modules; /opt/a?c', {
    homeDir: '/home/tester',
    caseInsensitive: false,
    platform: 'win32',
    workspaceOrg: winStyleOrg
  });
  assert.equal(posixOnWin.length, 5, 'POSIX rules on win32 must not add synthetic drive-prefixed duplicates');
  assert.deepEqual(seenResolved, [], 'foreign POSIX paths must not be passed to Windows realpath resolution');
  assert.equal(matchesPathFilterRules(posixOnWin, ['d:/work/team'], { caseInsensitive: false }), false);

  // Native Windows drive root and root-level wildcard must resolve C:/ (never drive-relative C:) without duplicates
  const driveRootRules = compilePathFilterRules('C:\\; C:\\repo-*', {
    homeDir: 'C:\\Users\\tester',
    caseInsensitive: true,
    platform: 'win32',
    workspaceOrg: winStyleOrg
  });
  assert.equal(driveRootRules.length, 2);
  assert.deepEqual(seenResolved, ['C:/', 'C:/']);
  assert.equal(matchesPathFilterRules(driveRootRules, ['C:\\anything\\here'], { caseInsensitive: true }), true);
  assert.equal(matchesPathFilterRules(driveRootRules, ['D:\\anything\\here'], { caseInsensitive: true }), false);

  // Windows rule compiled on POSIX must not call POSIX path.resolve into cwd
  const posixSeen = [];
  const winOnPosix = compilePathFilterRules('C:\\Work\\', {
    homeDir: '/home/tester',
    caseInsensitive: false,
    platform: 'darwin',
    workspaceOrg: {
      normalizeLocalPath: (p) => {
        posixSeen.push(p);
        return `/cwd/${p}`;
      },
      canonicalizePath: (p) => p
    }
  });
  assert.equal(winOnPosix.length, 1);
  assert.deepEqual(posixSeen, []);
});

test('readCliTrustedProjects applies allowlist/blocklist (blocklist wins, symlinks resolved) without touching settings', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cli-trusted-filter-'));
  try {
    const allowedParent = path.join(tempRoot, 'allowed');
    const repoA = path.join(allowedParent, 'repo-a');
    const repoSecret = path.join(allowedParent, 'secret');
    const repoOther = path.join(tempRoot, 'other', 'repo-o');
    const linkToSecret = path.join(tempRoot, 'secret-link');
    for (const d of [repoA, repoSecret, repoOther]) fs.mkdirSync(d, { recursive: true });
    fs.symlinkSync(repoSecret, linkToSecret);
    const realA = workspaceOrg.canonicalizePath(repoA);
    const realSecret = workspaceOrg.canonicalizePath(repoSecret);
    const realOther = workspaceOrg.canonicalizePath(repoOther);

    const settingsFile = path.join(tempRoot, 'settings.json');
    const rawSettings = JSON.stringify({ trustedWorkspaces: [repoA, linkToSecret, repoOther] });
    fs.writeFileSync(settingsFile, rawSettings, 'utf8');
    const read = (extra) => readCliTrustedProjects({ workspaceOrg, settingsPath: settingsFile, ...extra });

    assert.deepEqual(read({}), [realA, realSecret, realOther]);
    assert.deepEqual(read({ allowlist: '', blocklist: '  ' }), [realA, realSecret, realOther]);
    assert.deepEqual(read({ allowlist: allowedParent }), [realA, realSecret]);
    assert.deepEqual(read({ blocklist: repoSecret }), [realA, realOther], 'blocklist must match symlinked CLI entry by its real path');
    assert.deepEqual(read({ blocklist: linkToSecret }), [realA, realOther], 'blocklist given as symlink must match the resolved project');
    assert.deepEqual(read({ allowlist: allowedParent, blocklist: `${allowedParent}/sec*` }), [realA]);
    assert.deepEqual(read({ allowlist: `${tempRoot}/nothing-here` }), []);
    assert.deepEqual(read({ allowlist: 'relative/only' }), [realA, realSecret, realOther], 'only-invalid allowlist entries impose no restriction');
    assert.deepEqual(read({ blocklist: '**/repo-*' }), [realSecret]);
    assert.equal(fs.readFileSync(settingsFile, 'utf8'), rawSettings, 'CLI settings file must never be modified');
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('compilePathFilterRules and matchesPathFilterRules support wildcard-hitting-symlink, hardlinks, and cyclic symlinks', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cli-links-'));
  try {
    const extRepo = path.join(tempRoot, 'ext', 'repo-1');
    const wildcardLink = path.join(tempRoot, 'multica_repo1');
    const hardSrc = path.join(tempRoot, 'marker-a.txt');
    const hardDst = path.join(tempRoot, 'marker-b.txt');
    const loopA = path.join(tempRoot, 'loop-a');
    const loopB = path.join(tempRoot, 'loop-b');

    fs.mkdirSync(extRepo, { recursive: true });
    fs.symlinkSync(extRepo, wildcardLink);
    fs.writeFileSync(hardSrc, 'ok', 'utf8');
    fs.linkSync(hardSrc, hardDst);
    fs.symlinkSync(loopB, loopA);
    fs.symlinkSync(loopA, loopB);

    const realExtRepo = workspaceOrg.canonicalizePath(extRepo);
    const wildcardRules = compilePathFilterRules(`${tempRoot}/multica_*`, { workspaceOrg });
    assert.equal(matchesPathFilterRules(wildcardRules, [realExtRepo], { workspaceOrg }), true);
    assert.equal(matchesPathFilterRules(wildcardRules, [path.join(realExtRepo, 'sub')], { workspaceOrg }), true);

    const hardRules = compilePathFilterRules(hardSrc, { workspaceOrg });
    assert.equal(matchesPathFilterRules(hardRules, [hardDst], { workspaceOrg }), true);

    const loopRules = compilePathFilterRules(loopA, { workspaceOrg });
    assert.equal(matchesPathFilterRules(loopRules, [realExtRepo], { workspaceOrg }), false);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
