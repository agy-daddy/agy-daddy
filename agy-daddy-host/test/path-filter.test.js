'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const workspaceOrg = require('../src/core/workspace-org');
const {
  compilePathFilterRules,
  matchesPathFilterRules,
  evaluatePathFilter
} = workspaceOrg;

test('path-filter matches symlinks bidirectionally, nested/ancestor symlinks, wildcard-hitting-symlink, and safely handles broken/cyclic symlinks', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-path-filter-sym-'));
  try {
    const realRoot = path.join(tempRoot, 'real-root');
    const realProject = path.join(realRoot, 'project-a');
    const realSubdir = path.join(realProject, 'nested', 'sub');
    const linkProject = path.join(tempRoot, 'link-project');
    const linkParent = path.join(tempRoot, 'link-parent');
    const multicaWs = path.join(tempRoot, 'multica_ws');
    const externalTarget = path.join(tempRoot, 'external-storage', 'ws-repo');
    const brokenLink = path.join(tempRoot, 'broken-link');
    const loopA = path.join(tempRoot, 'loop-a');
    const loopB = path.join(tempRoot, 'loop-b');

    fs.mkdirSync(realSubdir, { recursive: true });
    fs.mkdirSync(externalTarget, { recursive: true });
    fs.symlinkSync(realProject, linkProject);
    fs.symlinkSync(realRoot, linkParent);
    fs.symlinkSync(externalTarget, multicaWs);
    fs.symlinkSync(path.join(tempRoot, 'does-not-exist'), brokenLink);
    fs.symlinkSync(loopB, loopA);
    fs.symlinkSync(loopA, loopB);

    const canonProject = workspaceOrg.canonicalizePath(realProject);
    const canonExternal = workspaceOrg.canonicalizePath(externalTarget);

    // 1. Rule uses symlink -> matches real path and its subdirectories
    const linkRule = compilePathFilterRules(linkProject, { workspaceOrg });
    assert.equal(matchesPathFilterRules(linkRule, [realProject], { workspaceOrg }), true);
    assert.equal(matchesPathFilterRules(linkRule, [realSubdir], { workspaceOrg }), true);
    assert.equal(matchesPathFilterRules(linkRule, [canonProject], { workspaceOrg }), true);

    // 2. Rule uses real path -> matches symlink and subdirectories through ancestor symlink
    const realRule = compilePathFilterRules(canonProject, { workspaceOrg });
    assert.equal(matchesPathFilterRules(realRule, [linkProject], { workspaceOrg }), true);
    assert.equal(matchesPathFilterRules(realRule, [path.join(linkProject, 'nested', 'sub')], { workspaceOrg }), true);
    assert.equal(matchesPathFilterRules(realRule, [path.join(linkParent, 'project-a', 'nested')], { workspaceOrg }), true);

    // 3. Wildcard first segment hits symlink (e.g. ~/multica_* -> externalTarget)
    const wildcardRule = compilePathFilterRules(`${tempRoot}/multica_*`, { workspaceOrg });
    assert.equal(matchesPathFilterRules(wildcardRule, [externalTarget], { workspaceOrg }), true);
    assert.equal(matchesPathFilterRules(wildcardRule, [canonExternal], { workspaceOrg }), true);
    assert.equal(matchesPathFilterRules(wildcardRule, [path.join(canonExternal, 'worktree-1')], { workspaceOrg }), true);

    // 4. Broken & cyclic symlinks never throw or hang
    const brokenAndLoopRules = compilePathFilterRules(`${brokenLink}; ${loopA}; ${tempRoot}/loop-*`, { workspaceOrg });
    assert.equal(matchesPathFilterRules(brokenAndLoopRules, [brokenLink], { workspaceOrg }), true);
    assert.equal(matchesPathFilterRules(brokenAndLoopRules, [realProject], { workspaceOrg }), false);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('path-filter matches real file hardlinks via (dev, ino) and directory (dev, ino) aliases without cross-dev false positives', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-path-filter-hard-'));
  try {
    // 1. Real file hardlink using fs.linkSync
    const dirA = path.join(tempRoot, 'dir-a');
    const dirB = path.join(tempRoot, 'dir-b');
    fs.mkdirSync(dirA, { recursive: true });
    fs.mkdirSync(dirB, { recursive: true });
    const fileA = path.join(dirA, 'workspace-marker.txt');
    const fileB = path.join(dirB, 'workspace-marker-hardlink.txt');
    fs.writeFileSync(fileA, 'hardlink-content', 'utf8');
    fs.linkSync(fileA, fileB);

    const fileRule = compilePathFilterRules(fileA, { workspaceOrg });
    assert.equal(matchesPathFilterRules(fileRule, [fileB], { workspaceOrg }), true);

    const reverseFileRule = compilePathFilterRules(fileB, { workspaceOrg });
    assert.equal(matchesPathFilterRules(reverseFileRule, [fileA], { workspaceOrg }), true);

    // 2. Directory same (dev, ino) alias (APFS firmlink / bind mount / directory hardlink)
    const inodeByPath = new Map([
      ['/mnt/bind-ws', { dev: 77n, ino: 9001n, isDirectory: () => true }],
      ['/System/Volumes/Data/ws', { dev: 77n, ino: 9001n, isDirectory: () => true }],
      ['/System/Volumes/Data/ws/repo/sub', { dev: 77n, ino: 9002n, isDirectory: () => true }],
      ['/other-disk/ws', { dev: 88n, ino: 9001n, isDirectory: () => true }],
      ['/zero-ino/ws', { dev: 77n, ino: 0n, isDirectory: () => true }]
    ]);
    const mockFs = {
      statSync: (p) => {
        const key = String(p).replace(/\\/g, '/');
        if (!inodeByPath.has(key)) {
          const err = new Error(`ENOENT: ${key}`);
          err.code = 'ENOENT';
          throw err;
        }
        return inodeByPath.get(key);
      },
      lstatSync: () => null,
      realpathSync: Object.assign((p) => p, { native: (p) => p })
    };
    const mockOrg = {
      normalizeLocalPath: (p) => String(p || '').trim(),
      canonicalizePath: (p) => String(p || '').trim()
    };

    const firmlinkRules = compilePathFilterRules('/mnt/bind-ws', {
      workspaceOrg: mockOrg,
      fsImpl: mockFs,
      caseInsensitive: false,
      platform: 'darwin'
    });
    assert.equal(
      matchesPathFilterRules(firmlinkRules, ['/System/Volumes/Data/ws'], { workspaceOrg: mockOrg, fsImpl: mockFs, caseInsensitive: false, platform: 'darwin' }),
      true,
      'alias directory with identical (dev, ino) must match'
    );
    assert.equal(
      matchesPathFilterRules(firmlinkRules, ['/System/Volumes/Data/ws/repo/sub'], { workspaceOrg: mockOrg, fsImpl: mockFs, caseInsensitive: false, platform: 'darwin' }),
      true,
      'subpath under alias directory must match via ancestor (dev, ino) walk'
    );
    assert.equal(
      matchesPathFilterRules(firmlinkRules, ['/other-disk/ws'], { workspaceOrg: mockOrg, fsImpl: mockFs, caseInsensitive: false, platform: 'darwin' }),
      false,
      'different dev with identical ino must never false-positive'
    );
    assert.equal(
      matchesPathFilterRules(firmlinkRules, ['/zero-ino/ws'], { workspaceOrg: mockOrg, fsImpl: mockFs, caseInsensitive: false, platform: 'darwin' }),
      false,
      'ino === 0n must be ignored'
    );

    // 3. evaluatePathFilter: blocklist always wins over allowlist
    assert.equal(
      evaluatePathFilter(['/System/Volumes/Data/ws/repo/sub'], {
        allowlist: '/System/Volumes/Data/ws',
        blocklist: '/mnt/bind-ws',
        workspaceOrg: mockOrg,
        fsImpl: mockFs,
        caseInsensitive: false,
        platform: 'darwin'
      }),
      false
    );
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('matchesPathFilterRules does not invoke workspaceOrg.normalizeLocalPath or leak foreign-OS probes across platforms', () => {
  const seenNormalize = [];
  const seenCanonicalize = [];
  const probeOrg = {
    normalizeLocalPath: (p) => {
      seenNormalize.push(p);
      if (/^\//.test(p) && !/^\/\//.test(p)) return `D:${p.replace(/\//g, '\\')}`;
      return p.replace(/\//g, '\\');
    },
    canonicalizePath: (p) => {
      seenCanonicalize.push(p);
      return p;
    }
  };

  // Foreign POSIX rules compiled for win32 must not call probeOrg during compile OR match
  const posixOnWin = compilePathFilterRules('/work/team; ~/Projects/demo', {
    homeDir: '/home/tester',
    caseInsensitive: false,
    platform: 'win32',
    workspaceOrg: probeOrg
  });
  assert.deepEqual(seenNormalize, []);
  assert.deepEqual(seenCanonicalize, []);

  // Even when matching native Windows candidates (both inheriting platform from meta and explicit platform/workspaceOrg)
  assert.equal(matchesPathFilterRules(posixOnWin, ['d:/work/team'], { caseInsensitive: false }), false);
  assert.equal(
    matchesPathFilterRules(posixOnWin, ['d:/work/team', 'file:///D:/work/team'], {
      caseInsensitive: false,
      platform: 'win32',
      workspaceOrg: probeOrg
    }),
    false
  );
  assert.deepEqual(seenNormalize, [], 'matchesPathFilterRules must never call workspaceOrg.normalizeLocalPath');
  assert.deepEqual(seenCanonicalize, [], 'matchesPathFilterRules must never call workspaceOrg.canonicalizePath');

  // Native win32 drive roots still resolve C:/ exactly once per rule during compile and match file:// & native paths
  const driveRootRules = compilePathFilterRules('C:\\; C:\\repo-*', {
    homeDir: 'C:\\Users\\tester',
    caseInsensitive: true,
    platform: 'win32',
    workspaceOrg: probeOrg
  });
  assert.deepEqual(seenNormalize, ['C:/', 'C:/']);
  assert.equal(matchesPathFilterRules(driveRootRules, ['C:\\anything\\here'], { caseInsensitive: true }), true);
  assert.equal(matchesPathFilterRules(driveRootRules, ['file:///C:/repo-demo/sub'], { caseInsensitive: true }), true);
  assert.equal(matchesPathFilterRules(driveRootRules, ['D:\\anything\\here'], { caseInsensitive: true }), false);
  assert.deepEqual(seenNormalize, ['C:/', 'C:/'], 'matching must not append candidates to compile-time normalize probes');
});
