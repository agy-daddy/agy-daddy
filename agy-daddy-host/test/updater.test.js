'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const { createTarGzBuffer } = require('../src/core/tar');
const {
  installPlugin,
  linkPlugin,
  readInstalledIndex,
  writeInstalledIndex,
  encodeNpmPackagePath
} = require('../src/core/installer');
const {
  extractSemverFromTag,
  detectHostInstallMode,
  compactNpmMetaForCache,
  checkUpdates,
  getCachedUpdateStatus,
  readUpdateState,
  writeUpdateState
} = require('../src/core/update-checker');
const {
  acquireUpdateLock,
  releaseUpdateLock,
  appendUpdateHistory,
  readUpdateHistory,
  applyUpdates,
  rollbackUpdate,
  setPluginPinned,
  UpdateScheduler
} = require('../src/core/updater');
const { runUpdaterHelper } = require('../src/core/updater-helper');
const { AgyDaddyDaemon } = require('../src/core/daemon');
const { KNOWN_ANCHORS } = require('../src/contracts/constants');

const HOST_ROOT = path.resolve(__dirname, '..');

function makeTempDir(t, prefix = 'agy-upd-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  });
  return dir;
}

function sha512Integrity(buf) {
  return `sha512-${crypto.createHash('sha512').update(buf).digest('base64')}`;
}

function makePluginTgz(manifest, extraFiles = {}) {
  return createTarGzBuffer({
    'package.json': JSON.stringify({ name: `@third/${manifest.id}`, version: manifest.version }),
    'agy-plugin.json': JSON.stringify(manifest),
    'index.js': 'module.exports = { activate() {} };',
    ...extraFiles
  });
}

test('encodeNpmPackagePath 保留 @scope%2Fname 格式且 extractSemverFromTag 剥离多形态前缀', () => {
  assert.equal(encodeNpmPackagePath('@agy-daddy/host'), '@agy-daddy%2Fhost');
  assert.equal(encodeNpmPackagePath('@third/my-plugin'), '@third%2Fmy-plugin');
  assert.equal(encodeNpmPackagePath('unscoped-pkg'), 'unscoped-pkg');

  assert.equal(extractSemverFromTag('v1.2.3'), '1.2.3');
  assert.equal(extractSemverFromTag('host@1.2.3', 'host'), '1.2.3');
  assert.equal(extractSemverFromTag('plugin-quota@1.2.3', 'plugin-quota'), '1.2.3');
  assert.equal(extractSemverFromTag('plugin-cli@1.2.3', 'plugin-quota'), null);
  assert.equal(extractSemverFromTag('registry@2.0.0-rc.1', 'registry'), '2.0.0-rc.1');
});

test('AC-01 & AC-03: npm 源检查/升级保留用户数据、支持 stable/next 通道、T2 禁止静默、pin 与 local 豁免', async (t) => {
  const root = makeTempDir(t);
  const stateDir = path.join(root, 'state');
  const pluginsDir = path.join(root, 'plugins');
  const fakeHostRoot = path.join(root, 'host');
  fs.mkdirSync(fakeHostRoot, { recursive: true });
  fs.writeFileSync(path.join(fakeHostRoot, 'package.json'), JSON.stringify({ name: '@agy-daddy/host', version: '1.1.1' }));

  const t0ManV1 = {
    schemaVersion: 1,
    id: 'agy-daddy.samplet0',
    publisher: 'agy-daddy',
    version: '1.0.0',
    displayName: 'Sample T0',
    engines: { agyDaddy: '^1.0.0' },
    world: 'isolated',
    main: './index.js',
    permissions: ['dom:read']
  };
  const t0ManV11 = { ...t0ManV1, version: '1.1.0' };
  const t2ManV1 = {
    schemaVersion: 1,
    id: 'third.samplet2',
    publisher: 'third',
    version: '1.0.0',
    displayName: 'Sample T2',
    engines: { agyDaddy: '^1.0.0' },
    world: 'isolated',
    main: './index.js',
    permissions: ['dom:read']
  };
  const t2ManV12 = { ...t2ManV1, version: '1.2.0' };
  const t2ManV20Perm = { ...t2ManV1, version: '2.0.0', permissions: ['dom:read', 'process:spawn'] };

  const tgzT0V1 = makePluginTgz(t0ManV1);
  const tgzT0V11 = makePluginTgz(t0ManV11);
  const tgzT2V1 = makePluginTgz(t2ManV1);
  const tgzT2V12 = makePluginTgz(t2ManV12);
  const tgzT2V20 = makePluginTgz(t2ManV20Perm);

  let hostHits = 0;
  let etagMatches = 0;
  const requestedPaths = [];

  const server = http.createServer((req, res) => {
    const reqPath = req.url.split('?')[0];
    requestedPaths.push(reqPath);
    const port = server.address().port;

    if (reqPath === '/@agy-daddy%2Fhost') {
      hostHits++;
      if (req.headers['if-none-match'] === 'W/"host-1"') {
        etagMatches++;
        res.writeHead(304);
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json', ETag: 'W/"host-1"' });
      res.end(JSON.stringify({
        name: '@agy-daddy/host',
        'dist-tags': { latest: '1.1.1', next: '1.2.0-rc.1' },
        versions: {
          '1.1.1': { dist: { tarball: `http://127.0.0.1:${port}/host-1.1.1.tgz`, integrity: sha512Integrity(Buffer.from('h1')) } },
          '1.2.0-rc.1': { dist: { tarball: `http://127.0.0.1:${port}/host-1.2.0.tgz`, integrity: sha512Integrity(Buffer.from('h2')) } }
        }
      }));
      return;
    }
    if (reqPath === '/@agy-daddy%2Fregistry') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        name: '@agy-daddy/registry',
        'dist-tags': { latest: '1.1.1' },
        versions: { '1.1.1': { dist: { tarball: `http://127.0.0.1:${port}/reg.tgz`, integrity: sha512Integrity(Buffer.from('r1')) } } }
      }));
      return;
    }
    if (reqPath === '/@agy-daddy%2Fplugin-samplet0') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        name: '@agy-daddy/plugin-samplet0',
        'dist-tags': { latest: '1.1.0' },
        versions: {
          '1.0.0': { dist: { tarball: `http://127.0.0.1:${port}/t0-1.0.0.tgz`, integrity: sha512Integrity(tgzT0V1) } },
          '1.1.0': { dist: { tarball: `http://127.0.0.1:${port}/t0-1.1.0.tgz`, integrity: sha512Integrity(tgzT0V11) } }
        }
      }));
      return;
    }
    if (reqPath === '/@third%2Fsamplet2') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        name: '@third/samplet2',
        'dist-tags': { latest: '1.2.0', next: '2.0.0' },
        versions: {
          '1.0.0': { dist: { tarball: `http://127.0.0.1:${port}/t2-1.0.0.tgz`, integrity: sha512Integrity(tgzT2V1) } },
          '1.2.0': { dist: { tarball: `http://127.0.0.1:${port}/t2-1.2.0.tgz`, integrity: sha512Integrity(tgzT2V12) } },
          '2.0.0': { dist: { tarball: `http://127.0.0.1:${port}/t2-2.0.0.tgz`, integrity: sha512Integrity(tgzT2V20) } }
        }
      }));
      return;
    }
    if (reqPath === '/t0-1.0.0.tgz') return res.writeHead(200).end(tgzT0V1);
    if (reqPath === '/t0-1.1.0.tgz') return res.writeHead(200).end(tgzT0V11);
    if (reqPath === '/t2-1.0.0.tgz') return res.writeHead(200).end(tgzT2V1);
    if (reqPath === '/t2-1.2.0.tgz') return res.writeHead(200).end(tgzT2V12);
    if (reqPath === '/t2-2.0.0.tgz') return res.writeHead(200).end(tgzT2V20);
    res.writeHead(404).end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const npmRegistryUrl = `http://127.0.0.1:${server.address().port}`;

  // Install T0 1.0.0, T2 1.0.0, and local symlink plugin
  await installPlugin('npm:@agy-daddy/plugin-samplet0@1.0.0', {
    stateDir, pluginsDir, npmRegistryUrl, trustLevel: 'T0', grantedPermissions: ['dom:read']
  });
  await installPlugin('npm:@third/samplet2@1.0.0', {
    stateDir, pluginsDir, npmRegistryUrl, trustLevel: 'T2', grantedPermissions: ['dom:read']
  });
  await linkPlugin(path.join(HOST_ROOT, 'templates', 'plugin-template'), {
    stateDir, pluginsDir, grantedPermissions: ['dom:write', 'bridge:route']
  });

  // Persist user data that must survive upgrades
  const t0DataDir = path.join(stateDir, 'plugins-data', 'agy-daddy.samplet0');
  fs.mkdirSync(t0DataDir, { recursive: true });
  fs.writeFileSync(path.join(t0DataDir, 'settings.json'), JSON.stringify({ userPref: 'keep-me' }));

  const commonOpts = {
    stateDir,
    pluginsDir,
    hostRoot: fakeHostRoot,
    npmRegistryUrl,
    installMode: 'wrapper',
    writable: true
  };

  // 1. Check stable channel
  const chk1 = await checkUpdates({ ...commonOpts, channel: 'stable', forceRefresh: true });
  assert.equal(chk1.ok, true);
  assert.ok(requestedPaths.includes('/@agy-daddy%2Fhost'));
  assert.equal(chk1.targets.host.status, 'up_to_date');
  assert.equal(chk1.targets['agy-daddy.samplet0'].status, 'available');
  assert.equal(chk1.targets['agy-daddy.samplet0'].latestVersion, '1.1.0');
  assert.equal(chk1.targets['agy-daddy.samplet0'].autoSafeEligible, true);
  assert.equal(chk1.targets['third.samplet2'].status, 'available');
  assert.equal(chk1.targets['third.samplet2'].autoSafeEligible, false, 'T2 must never be autoSafeEligible');
  assert.equal(chk1.targets['example.hello'].status, 'local_exempt');

  // 2. Second check verifies ETag 304 and channel next
  const chkNext = await checkUpdates({ ...commonOpts, channel: 'next', forceRefresh: true, ignoreDebounce: true });
  assert.equal(etagMatches, 1);
  assert.equal(chkNext.targets.host.status, 'available');
  assert.equal(chkNext.targets.host.latestVersion, '1.2.0-rc.1');
  assert.equal(chkNext.targets['third.samplet2'].latestVersion, '2.0.0');

  // 3. Scheduler in auto-safe mode upgrades T0 only, never T2 or local
  const fakeDaemon = {
    stateDir,
    getHostSettings: () => ({ updateChannel: 'stable', autoUpdateMode: 'auto-safe', npmRegistryUrl }),
    reloadPlugin: async () => ({ ok: true }),
    getPluginHealth: () => ({ active: true, circuitOpen: false, lastError: null }),
    publishUpdatesState: () => {}
  };
  const scheduler = new UpdateScheduler({ ...commonOpts, daemon: fakeDaemon });
  await scheduler.runCycle('scheduled');

  const idxAfterAuto = readInstalledIndex({ stateDir });
  assert.equal(idxAfterAuto.plugins['agy-daddy.samplet0'].version, '1.1.0');
  assert.equal(idxAfterAuto.plugins['third.samplet2'].version, '1.0.0', 'T2 must NOT auto-update');
  assert.equal(JSON.parse(fs.readFileSync(path.join(t0DataDir, 'settings.json'), 'utf8')).userPref, 'keep-me');

  // 4. Pin blocks manual/batch update
  setPluginPinned('third.samplet2', true, { stateDir });
  const pinnedRes = await applyUpdates({ targets: ['third.samplet2'], channel: 'stable' }, commonOpts);
  assert.equal(pinnedRes.results[0].outcome, 'blocked');
  assert.equal(pinnedRes.results[0].errorCode, 'PLUGIN_PINNED');
  setPluginPinned('third.samplet2', false, { stateDir });

  // 5. Next channel major + new high-risk permission requires confirmation without mutating disk
  const permBlocked = await applyUpdates({ targets: ['third.samplet2'], channel: 'next' }, commonOpts);
  assert.equal(permBlocked.ok, false);
  assert.equal(permBlocked.needsPermissionConfirm, true);
  assert.equal(permBlocked.errorCode, 'PERMISSION_CONFIRMATION_REQUIRED');
  assert.deepEqual(permBlocked.confirmations[0].addedHighRiskPermissions, ['process:spawn']);
  assert.equal(readInstalledIndex({ stateDir }).plugins['third.samplet2'].version, '1.0.0');

  // 6. Explicitly granting permission + allowMajor succeeds
  const permApproved = await applyUpdates({
    targets: ['third.samplet2'],
    channel: 'next',
    grantedPermissions: { 'third.samplet2': ['process:spawn'] },
    allowMajor: true
  }, commonOpts);
  assert.equal(permApproved.ok, true);
  assert.equal(readInstalledIndex({ stateDir }).plugins['third.samplet2'].version, '2.0.0');
});

test('AC-02: GitHub Release (release-manifest.json)、分支 Commit 更新与 Git 脏工作区硬阻断', async (t) => {
  const root = makeTempDir(t);
  const stateDir = path.join(root, 'state');
  const pluginsDir = path.join(root, 'plugins');
  const dirtyRepo = path.join(root, 'dirty-host');
  const thirdGitRepo = path.join(root, 'third-git-plugin');

  // Setup dirty git repo for host
  fs.mkdirSync(dirtyRepo, { recursive: true });
  execFileSync('git', ['init', '-b', 'main'], { cwd: dirtyRepo });
  execFileSync('git', ['config', 'user.email', 'test@agy.local'], { cwd: dirtyRepo });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dirtyRepo });
  fs.writeFileSync(path.join(dirtyRepo, 'package.json'), JSON.stringify({ name: '@agy-daddy/host', version: '1.1.1' }));
  execFileSync('git', ['add', '.'], { cwd: dirtyRepo });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dirtyRepo });
  fs.writeFileSync(path.join(dirtyRepo, 'dirty.txt'), 'uncommitted');

  const dirtyInfo = detectHostInstallMode({ stateDir, hostRoot: dirtyRepo });
  assert.equal(dirtyInfo.installMode, 'git');
  assert.equal(dirtyInfo.dirtyWorktree, true);

  const dirtyApplyRes = await applyUpdates({
    targets: ['host'],
    checkResult: {
      targets: {
        host: { targetId: 'host', kind: 'host', status: 'available', currentVersion: '1.1.1', latestVersion: '1.2.0' }
      },
      summary: { availableCount: 1 }
    }
  }, {
    stateDir,
    pluginsDir,
    hostRoot: dirtyRepo
  });
  assert.equal(dirtyApplyRes.ok, false);
  assert.equal(dirtyApplyRes.results[0].errorCode, 'DIRTY_WORKTREE');
  assert.equal(fs.readFileSync(path.join(dirtyRepo, 'dirty.txt'), 'utf8'), 'uncommitted');

  // Setup 3rd-party local git repo for commit-SHA fallback check & upgrade
  fs.mkdirSync(thirdGitRepo, { recursive: true });
  execFileSync('git', ['init', '-b', 'main'], { cwd: thirdGitRepo });
  execFileSync('git', ['config', 'user.email', 'test@agy.local'], { cwd: thirdGitRepo });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: thirdGitRepo });
  const gitMan = {
    schemaVersion: 1,
    id: 'third.committest',
    publisher: 'third',
    version: '1.0.0',
    displayName: 'Commit Test',
    engines: { agyDaddy: '^1.0.0' },
    world: 'isolated',
    main: './index.js',
    permissions: []
  };
  fs.writeFileSync(path.join(thirdGitRepo, 'agy-plugin.json'), JSON.stringify(gitMan));
  fs.writeFileSync(path.join(thirdGitRepo, 'index.js'), 'module.exports = { v: 1 };');
  execFileSync('git', ['add', '.'], { cwd: thirdGitRepo });
  execFileSync('git', ['commit', '-m', 'c1'], { cwd: thirdGitRepo });

  await installPlugin(`git:file://${thirdGitRepo}#main`, { stateDir, pluginsDir, trustLevel: 'T2' });
  const sha1 = readInstalledIndex({ stateDir }).plugins['third.committest'].commitSha;

  fs.writeFileSync(path.join(thirdGitRepo, 'index.js'), 'module.exports = { v: 2 };');
  execFileSync('git', ['add', '.'], { cwd: thirdGitRepo });
  execFileSync('git', ['commit', '-m', 'c2'], { cwd: thirdGitRepo });
  const sha2 = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: thirdGitRepo, encoding: 'utf8' }).trim();
  assert.notEqual(sha1, sha2);

  // Mock GitHub release-manifest.json fetch for host
  const wrapperHost = path.join(root, 'wrapper-host');
  fs.mkdirSync(wrapperHost, { recursive: true });
  fs.writeFileSync(path.join(wrapperHost, 'package.json'), JSON.stringify({ name: '@agy-daddy/host', version: '1.1.1' }));
  fs.writeFileSync(path.join(wrapperHost, '.install-meta.json'), JSON.stringify({ installMode: 'wrapper', wrapperVersion: '1.0.0' }));

  const mockFetch = async (url) => {
    if (url.includes('/repos/agy-daddy/agy-daddy/releases')) {
      return {
        ok: true,
        status: 200,
        headers: new Map(),
        arrayBuffer: async () => Buffer.from(JSON.stringify([{
          tag_name: 'v1.2.0',
          draft: false,
          prerelease: false,
          html_url: 'https://github.com/agy-daddy/agy-daddy/releases/tag/v1.2.0',
          tarball_url: 'https://github.com/agy-daddy/agy-daddy/archive/v1.2.0.tar.gz',
          assets: [{ name: 'release-manifest.json', browser_download_url: 'https://mock.gh/release-manifest.json' }]
        }]))
      };
    }
    if (url === 'https://mock.gh/release-manifest.json') {
      return {
        ok: true,
        status: 200,
        headers: new Map(),
        arrayBuffer: async () => Buffer.from(JSON.stringify({
          wrapperMinVersion: '1.1.0',
          packages: [{ name: '@agy-daddy/host', dirName: 'agy-daddy-host', version: '1.2.0' }]
        }))
      };
    }
    return { ok: false, status: 404, headers: new Map(), arrayBuffer: async () => Buffer.alloc(0) };
  };

  const ghChk = await checkUpdates({
    stateDir,
    pluginsDir,
    hostRoot: wrapperHost,
    targets: ['host', 'third.committest'],
    sourcePreference: 'github',
    fetch: mockFetch,
    forceRefresh: true
  });
  assert.equal(ghChk.targets.host.latestVersion, '1.2.0');
  assert.equal(ghChk.targets.host.wrapperUpdateRecommended, true);
  assert.equal(ghChk.targets.host.wrapperMinVersion, '1.1.0');
  assert.equal(ghChk.targets['third.committest'].status, 'available');
  assert.equal(ghChk.targets['third.committest'].latestCommit, sha2);

  const gitUpd = await applyUpdates({
    targets: ['third.committest'],
    checkResult: ghChk
  }, { stateDir, pluginsDir, hostRoot: wrapperHost });
  assert.equal(gitUpd.ok, true);
  assert.equal(readInstalledIndex({ stateDir }).plugins['third.committest'].commitSha, sha2);
});

test('AC-04: sha512 校验失败、路径穿越拦截、更新锁互斥、以及插件热重载异常自动回滚', async (t) => {
  const root = makeTempDir(t);
  const stateDir = path.join(root, 'state');
  const pluginsDir = path.join(root, 'plugins');

  // 1. Update lock busy + stale recovery
  const lock = acquireUpdateLock(stateDir, { runId: 'r1', trigger: 'test', targets: ['all'] });
  assert.throws(() => acquireUpdateLock(stateDir, { runId: 'r2' }), (e) => e.code === 'UPDATE_LOCK_BUSY');
  releaseUpdateLock(stateDir, 'r1');
  fs.writeFileSync(path.join(stateDir, 'update.lock'), JSON.stringify({ pid: 99999999, runId: 'dead', startedAtMs: Date.now() }));
  const recovered = acquireUpdateLock(stateDir, { runId: 'r3' });
  assert.equal(recovered.runId, 'r3');
  releaseUpdateLock(stateDir, 'r3');

  // 2. Tampered tarball -> UPDATE_INTEGRITY_MISMATCH + staging cleaned
  const validV1 = makePluginTgz({
    schemaVersion: 1, id: 'third.crasher', publisher: 'third', version: '1.0.0',
    displayName: 'Crasher', engines: { agyDaddy: '^1.0.0' }, world: 'isolated', main: './index.js', permissions: []
  });
  const tamperedV2 = makePluginTgz({
    schemaVersion: 1, id: 'third.crasher', publisher: 'third', version: '1.1.0',
    displayName: 'Crasher', engines: { agyDaddy: '^1.0.0' }, world: 'isolated', main: './index.js', permissions: []
  }, { 'index.js': 'module.exports = { activate() { throw new Error("BOOM_ON_ACTIVATE"); } };' });

  const evilTraversalTgz = createTarGzBuffer({
    'package.json': '{"name":"evil","version":"1.1.0"}',
    '../../evil.txt': 'pwn'
  });

  let serveTamperedMismatch = true;
  let serveTraversal = false;
  const server = http.createServer((req, res) => {
    const p = req.url.split('?')[0];
    const port = server.address().port;
    if (p === '/@third%2Fcrasher') {
      const targetBuf = serveTraversal ? evilTraversalTgz : tamperedV2;
      const reportedIntegrity = serveTamperedMismatch ? sha512Integrity(Buffer.from('wrong-bytes')) : sha512Integrity(targetBuf);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        name: '@third/crasher',
        'dist-tags': { latest: '1.1.0' },
        versions: {
          '1.0.0': { dist: { tarball: `http://127.0.0.1:${port}/v1.tgz`, integrity: sha512Integrity(validV1) } },
          '1.1.0': { dist: { tarball: `http://127.0.0.1:${port}/v2.tgz`, integrity: reportedIntegrity } }
        }
      }));
      return;
    }
    if (p === '/v1.tgz') return res.writeHead(200).end(validV1);
    if (p === '/v2.tgz') return res.writeHead(200).end(serveTraversal ? evilTraversalTgz : tamperedV2);
    res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const npmRegistryUrl = `http://127.0.0.1:${server.address().port}`;

  await installPlugin('npm:@third/crasher@1.0.0', { stateDir, pluginsDir, npmRegistryUrl, trustLevel: 'T2' });

  // Mismatch check
  const failMismatch = await applyUpdates({ targets: ['third.crasher'] }, { stateDir, pluginsDir, npmRegistryUrl });
  assert.equal(failMismatch.ok, false);
  assert.equal(failMismatch.results[0].errorCode, 'UPDATE_INTEGRITY_MISMATCH');
  assert.equal(readInstalledIndex({ stateDir }).plugins['third.crasher'].version, '1.0.0');
  assert.equal(fs.readdirSync(path.join(pluginsDir, '.staging')).length, 0);

  // Path traversal check
  serveTamperedMismatch = false;
  serveTraversal = true;
  const failTraversal = await applyUpdates({ targets: ['third.crasher'] }, { stateDir, pluginsDir, npmRegistryUrl });
  assert.equal(failTraversal.ok, false);
  assert.equal(failTraversal.results[0].errorCode, 'UNSAFE_PATH_TRAVERSAL');
  assert.equal(fs.readdirSync(path.join(pluginsDir, '.staging')).length, 0);

  // Valid v1.1.0 that crashes on daemon reload -> auto-rollback within 5s & record lastFailedVersion
  serveTraversal = false;
  const daemon = new AgyDaddyDaemon({ stateDir, pluginsDir, skipInject: true });
  await daemon.start();
  t.after(async () => { await daemon.stop().catch(() => {}); });

  const rbRes = await applyUpdates({ targets: ['third.crasher'] }, {
    stateDir,
    pluginsDir,
    npmRegistryUrl,
    daemon,
    initialProbeMs: 30
  });
  assert.equal(rbRes.ok, false);
  assert.equal(rbRes.results[0].outcome, 'rolled_back');
  assert.equal(rbRes.results[0].errorCode, 'UPDATE_ROLLBACK_TRIGGERED');
  assert.equal(readInstalledIndex({ stateDir }).plugins['third.crasher'].version, '1.0.0');
  assert.equal(daemon.activePlugins.get('third.crasher')?.manifest?.version, '1.0.0');
  assert.equal(readUpdateState({ stateDir }).targets['third.crasher'].lastFailedVersion, '1.1.0');
});

test('Wrapper 底座交接 updater-helper：成功替换与 10s 探活失败自动还原 .prev', async (t) => {
  const root = makeTempDir(t);
  const stateDir = path.join(root, 'state');
  const installDir = path.join(root, 'host-install');
  const stagingDir = `${installDir}.staging.1`;
  const backupDir = `${installDir}.prev`;
  fs.mkdirSync(path.join(installDir, 'bin'), { recursive: true });
  fs.mkdirSync(path.join(installDir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(installDir, 'dist'), { recursive: true });
  fs.writeFileSync(path.join(installDir, 'package.json'), JSON.stringify({ name: '@agy-daddy/host', version: '1.1.1' }));

  fs.mkdirSync(path.join(stagingDir, 'bin'), { recursive: true });
  fs.mkdirSync(path.join(stagingDir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(stagingDir, 'dist'), { recursive: true });
  fs.mkdirSync(path.join(stagingDir, 'data'), { recursive: true });
  fs.writeFileSync(path.join(stagingDir, 'package.json'), JSON.stringify({ name: '@agy-daddy/host', version: '1.2.0' }));
  fs.writeFileSync(path.join(stagingDir, 'bin', 'agy-daddy.js'), '#!/usr/bin/env node\n');
  fs.writeFileSync(path.join(stagingDir, 'src', 'cli.js'), '// cli\n');
  fs.writeFileSync(path.join(stagingDir, 'dist', 'host-renderer.js'), '// renderer\n');
  const validAnchors = { schemaVersion: 1, anchors: Object.fromEntries(KNOWN_ANCHORS.map((a) => [a, { versions: [] }])) };
  fs.writeFileSync(path.join(stagingDir, 'data', 'anchors.json'), JSON.stringify(validAnchors));

  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(path.join(stateDir, '.live-session.json'), JSON.stringify({ port: 19999, pid: 12345 }));

  // 1. Failing health probe rolls back to 1.1.1
  let launches = 0;
  const failPlan = {
    mode: 'apply',
    runId: 'h-fail',
    stateDir,
    installDir,
    stagingDir,
    backupDir,
    fromVersion: '1.1.1',
    targetVersion: '1.2.0',
    supervisorMode: 'live',
    launchCommand: { bin: process.execPath, args: ['-v'] },
    healthTimeoutMs: 150,
    lockPath: path.join(stateDir, 'update.lock'),
    historyPath: path.join(stateDir, 'logs', 'update-history.jsonl'),
    stateFilePath: path.join(stateDir, 'update-state.json'),
    cleanupRunDir: false
  };
  const failRes = await runUpdaterHelper(failPlan, {
    spawnLaunch: () => { launches++; return { pid: 12345, once() {} }; },
    fetchHealth: async () => null,
    isPidAlive: () => false,
    sleep: async () => new Promise((r) => setTimeout(r, 20))
  });
  assert.equal(failRes.ok, false);
  assert.equal(failRes.rolledBack, true);
  assert.equal(failRes.errorCode, 'UPDATE_ROLLBACK_TRIGGERED');
  assert.equal(launches, 2, 'Should launch new daemon once, then relaunch old daemon after rollback');
  assert.equal(JSON.parse(fs.readFileSync(path.join(installDir, 'package.json'), 'utf8')).version, '1.1.1');
  assert.equal(readUpdateState({ stateDir }).targets.host.lastFailedVersion, '1.2.0');

  // 2. Healthy probe commits 1.2.0 and syncs stateDir/anchors.json
  fs.mkdirSync(path.join(stagingDir, 'bin'), { recursive: true });
  fs.mkdirSync(path.join(stagingDir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(stagingDir, 'dist'), { recursive: true });
  fs.mkdirSync(path.join(stagingDir, 'data'), { recursive: true });
  fs.writeFileSync(path.join(stagingDir, 'package.json'), JSON.stringify({ name: '@agy-daddy/host', version: '1.2.0' }));
  fs.writeFileSync(path.join(stagingDir, 'data', 'anchors.json'), JSON.stringify(validAnchors));
  const okRes = await runUpdaterHelper({ ...failPlan, runId: 'h-ok', healthTimeoutMs: 500 }, {
    spawnLaunch: () => ({ pid: 22222, once() {} }),
    fetchHealth: async () => ({ daemon: { pid: 22222 } }),
    isPidAlive: () => false,
    sleep: async () => new Promise((r) => setTimeout(r, 10))
  });
  assert.equal(okRes.ok, true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(installDir, 'package.json'), 'utf8')).version, '1.2.0');
  assert.equal(fs.existsSync(path.join(stateDir, 'anchors.json')), true);

  // 3. Rollback host manually via rollbackUpdate inline
  const rbHost = await rollbackUpdate({ target: 'host' }, {
    stateDir,
    hostRoot: installDir,
    handoffMode: 'inline',
    supervisorMode: 'none'
  });
  assert.equal(rbHost.ok, true);
  assert.equal(rbHost.restoredVersion, '1.1.1');
});

test('AC-05: 瞬态退避重试、403/429 限流零重试与冷却、@agy-daddy/registry 锚点更新、脱敏日志', async (t) => {
  const root = makeTempDir(t);
  const stateDir = path.join(root, 'state');
  const pluginsDir = path.join(root, 'plugins');
  const fakeHostRoot = path.join(root, 'host');
  fs.mkdirSync(fakeHostRoot, { recursive: true });
  fs.writeFileSync(path.join(fakeHostRoot, 'package.json'), JSON.stringify({ name: '@agy-daddy/host', version: '1.1.1' }));

  const validAnchors = { schemaVersion: 1, anchors: Object.fromEntries(KNOWN_ANCHORS.map((a) => [a, { versions: [] }])) };
  const regTgz = createTarGzBuffer({
    'package.json': JSON.stringify({ name: '@agy-daddy/registry', version: '1.2.0' }),
    'anchors.json': JSON.stringify(validAnchors)
  });

  let regAttempts = 0;
  let ghHits = 0;
  const mockFetch = async (url) => {
    if (url.includes('/@agy-daddy%2Fregistry')) {
      regAttempts++;
      if (regAttempts <= 2) {
        return { ok: false, status: 503, headers: new Map(), arrayBuffer: async () => Buffer.alloc(0) };
      }
      return {
        ok: true,
        status: 200,
        headers: new Map(),
        arrayBuffer: async () => Buffer.from(JSON.stringify({
          name: '@agy-daddy/registry',
          'dist-tags': { latest: '1.2.0' },
          versions: {
            '1.2.0': { dist: { tarball: 'http://127.0.0.1:9999/reg-1.2.0.tgz', integrity: sha512Integrity(regTgz) } }
          }
        }))
      };
    }
    if (url === 'http://127.0.0.1:9999/reg-1.2.0.tgz') {
      return { ok: true, status: 200, headers: new Map(), arrayBuffer: async () => regTgz };
    }
    if (url.includes('api.github.com')) {
      ghHits++;
      return {
        ok: false,
        status: 403,
        headers: new Map([['x-ratelimit-remaining', '0'], ['x-ratelimit-reset', String(Math.floor((Date.now() + 60000) / 1000))]]),
        text: async () => 'API rate limit exceeded'
      };
    }
    return { ok: false, status: 404, headers: new Map(), arrayBuffer: async () => Buffer.alloc(0) };
  };

  // Registry succeeds on 3rd attempt (after 2 retries on 503)
  const chkReg = await checkUpdates({
    stateDir, pluginsDir, hostRoot: fakeHostRoot, targets: ['registry'],
    fetch: mockFetch, retryDelaysMs: [5, 5], forceRefresh: true
  });
  assert.equal(regAttempts, 3);
  assert.equal(chkReg.targets.registry.status, 'available');
  assert.equal(chkReg.targets.registry.latestVersion, '1.2.0');

  const regApply = await applyUpdates({ targets: ['registry'], checkResult: chkReg }, {
    stateDir, pluginsDir, hostRoot: fakeHostRoot, fetch: mockFetch, retryDelaysMs: [5, 5]
  });
  assert.equal(regApply.ok, true);
  assert.equal(fs.existsSync(path.join(stateDir, 'anchors.json')), true);
  assert.equal(getCachedUpdateStatus({ stateDir, pluginsDir, hostRoot: fakeHostRoot }).anchorsVersion, '1.2.0');

  // GitHub 403 rate limit -> 0 retries, cooldown skips subsequent hit
  const chkGh1 = await checkUpdates({
    stateDir, pluginsDir, hostRoot: fakeHostRoot, targets: ['host'],
    sourcePreference: 'github', fetch: mockFetch, retryDelaysMs: [5, 5], forceRefresh: true, ignoreDebounce: true
  });
  assert.equal(ghHits, 1, 'Rate limit must have 0 retries');
  assert.equal(chkGh1.errors[0].errorCode, 'UPDATE_RATE_LIMITED');

  await checkUpdates({
    stateDir, pluginsDir, hostRoot: fakeHostRoot, targets: ['host'],
    sourcePreference: 'github', fetch: mockFetch, retryDelaysMs: [5, 5], forceRefresh: true, ignoreDebounce: true
  });
  assert.equal(ghHits, 1, 'Active cooldown must skip remote call');

  // Log sanitization
  appendUpdateHistory({
    trigger: 'cli',
    targetId: 'host',
    sourceUrl: 'https://user:supersecret@registry.example.com/pkg?token=abc123&t=xyz',
    errorMessage: 'Auth failed Bearer topsecret_jwt ghp_1234567890abcdef npm_9876543210'
  }, { stateDir });
  const hist = readUpdateHistory({ stateDir, limit: 5 });
  const last = hist[0];
  assert.equal(last.sourceUrl.includes('supersecret'), false);
  assert.equal(last.sourceUrl.includes('abc123'), false);
  assert.equal(last.errorMessage.includes('topsecret_jwt'), false);
  assert.equal(last.errorMessage.includes('ghp_1234567890abcdef'), false);
  assert.equal(last.errorMessage.includes('npm_9876543210'), false);
});

test('latestPublishedAt: npm meta.time、GitHub Release published_at/created_at、git 模式与缓存视图', async (t) => {
  const root = makeTempDir(t);
  const stateDir = path.join(root, 'state');
  const pluginsDir = path.join(root, 'plugins');
  const wrapperHost = path.join(root, 'wrapper-host');
  fs.mkdirSync(wrapperHost, { recursive: true });
  fs.writeFileSync(path.join(wrapperHost, 'package.json'), JSON.stringify({ name: '@agy-daddy/host', version: '1.1.0' }));
  fs.writeFileSync(path.join(wrapperHost, '.install-meta.json'), JSON.stringify({ installMode: 'wrapper', wrapperVersion: '1.0.0' }));

  // 1. compactNpmMetaForCache keeps time for dist-tags and candidate versions, drops invalid/unkept entries
  const compacted = compactNpmMetaForCache({
    name: '@agy-daddy/host',
    'dist-tags': { latest: '1.2.0', next: '1.3.0-rc.1' },
    versions: {
      '1.2.0': { dist: { tarball: 'https://example.test/1.2.0.tgz' } },
      '1.3.0-rc.1': { dist: { tarball: 'https://example.test/1.3.0-rc.1.tgz' } }
    },
    time: {
      created: '2026-01-01T00:00:00Z',
      modified: '2026-11-29T00:00:00Z',
      '1.2.0': '2026-11-20T08:30:00Z',
      '1.3.0-rc.1': '2026-11-28T15:45:00+08:00',
      '0.0.1-ancient': '2020-01-01T00:00:00Z',
      '1.1.0': 'invalid-date'
    }
  });
  assert.deepEqual(compacted.time, {
    '1.2.0': '2026-11-20T08:30:00.000Z',
    '1.3.0-rc.1': '2026-11-28T07:45:00.000Z'
  });

  // 2. Cold cache exposes latestPublishedAt: null
  const coldStatus = getCachedUpdateStatus({ stateDir, pluginsDir, hostRoot: wrapperHost });
  assert.equal(coldStatus.targets.host.latestPublishedAt, null);
  assert.equal(coldStatus.targets.registry.latestPublishedAt, null);

  // 3. npm check extracts latestPublishedAt across host, registry, plugin (including ETag 304 cache hit)
  const pManV1 = {
    schemaVersion: 1, id: 'third.pubtime', publisher: 'third', version: '1.0.0',
    displayName: 'PubTime', engines: { agyDaddy: '^1.0.0' }, world: 'isolated', main: './index.js', permissions: []
  };
  const tgzV1 = makePluginTgz(pManV1);
  let npmHostHits = 0;
  const jsonMockResp = (payload, extraHeaders = []) => ({
    ok: true,
    status: 200,
    headers: new Map(extraHeaders),
    json: async () => payload,
    arrayBuffer: async () => Buffer.from(JSON.stringify(payload))
  });
  const npmFetch = async (url, init = {}) => {
    if (url.endsWith('/@agy-daddy%2Fhost')) {
      npmHostHits++;
      if (init.headers?.['If-None-Match'] === '"h-etag"') {
        return { ok: false, status: 304, headers: new Map(), arrayBuffer: async () => Buffer.alloc(0) };
      }
      return jsonMockResp({
        name: '@agy-daddy/host',
        'dist-tags': { latest: '1.2.0', next: '1.3.0-rc.1' },
        versions: {
          '1.2.0': { dist: { tarball: 'https://mock.npm/host-1.2.0.tgz' } },
          '1.3.0-rc.1': { dist: { tarball: 'https://mock.npm/host-1.3.0-rc.1.tgz' } }
        },
        time: {
          '1.2.0': '2026-11-20T08:30:00Z',
          '1.3.0-rc.1': '2026-11-28T07:45:00.000Z'
        }
      }, [['etag', '"h-etag"']]);
    }
    if (url.endsWith('/@agy-daddy%2Fregistry')) {
      return jsonMockResp({
        name: '@agy-daddy/registry',
        'dist-tags': { latest: '1.2.0' },
        versions: { '1.2.0': { dist: { tarball: 'https://mock.npm/reg-1.2.0.tgz' } } }
      });
    }
    if (url.endsWith('/@third%2Fpubtime')) {
      return jsonMockResp({
        name: '@third/pubtime',
        'dist-tags': { latest: '1.1.0' },
        versions: {
          '1.0.0': { dist: { tarball: 'https://mock.npm/p-1.0.0.tgz', integrity: sha512Integrity(tgzV1) } },
          '1.1.0': { dist: { tarball: 'https://mock.npm/p-1.1.0.tgz' } }
        },
        time: {
          '1.0.0': '2026-10-01T00:00:00Z',
          '1.1.0': '2026-11-25T12:00:00Z'
        }
      });
    }
    if (url === 'https://mock.npm/p-1.0.0.tgz') {
      return { ok: true, status: 200, headers: new Map(), arrayBuffer: async () => tgzV1 };
    }
    return { ok: false, status: 404, headers: new Map(), arrayBuffer: async () => Buffer.alloc(0) };
  };

  await installPlugin('npm:@third/pubtime@1.0.0', {
    stateDir, pluginsDir, npmRegistryUrl: 'https://mock.npm', fetch: npmFetch, trustLevel: 'T2'
  });

  const npmStable = await checkUpdates({
    stateDir, pluginsDir, hostRoot: wrapperHost,
    npmRegistryUrl: 'https://mock.npm', channel: 'stable', sourcePreference: 'npm',
    fetch: npmFetch, forceRefresh: true
  });
  assert.equal(npmStable.targets.host.latestPublishedAt, '2026-11-20T08:30:00.000Z');
  assert.equal(npmStable.targets.registry.latestPublishedAt, null);
  assert.equal(npmStable.targets['third.pubtime'].latestPublishedAt, '2026-11-25T12:00:00.000Z');

  const cachedAfterNpm = getCachedUpdateStatus({ stateDir, pluginsDir, hostRoot: wrapperHost });
  assert.equal(cachedAfterNpm.targets.host.latestPublishedAt, '2026-11-20T08:30:00.000Z');
  assert.equal(cachedAfterNpm.targets.registry.latestPublishedAt, null);
  assert.equal(cachedAfterNpm.targets['third.pubtime'].latestPublishedAt, '2026-11-25T12:00:00.000Z');

  // ETag 304 on next channel still resolves next version's publishedAt from cached time map
  const npmNext = await checkUpdates({
    stateDir, pluginsDir, hostRoot: wrapperHost,
    npmRegistryUrl: 'https://mock.npm', channel: 'next', sourcePreference: 'npm',
    fetch: npmFetch, forceRefresh: true, ignoreDebounce: true
  });
  assert.equal(npmHostHits, 2);
  assert.equal(npmNext.targets.host.latestVersion, '1.3.0-rc.1');
  assert.equal(npmNext.targets.host.latestPublishedAt, '2026-11-28T07:45:00.000Z');

  // 4. GitHub Release extracts published_at and falls back to created_at (including ETag 304 cache hit)
  let useCreatedFallback = false;
  const ghFetch = async (url, init = {}) => {
    if (url.includes('/repos/agy-daddy/agy-daddy/releases')) {
      if (!useCreatedFallback && init.headers?.['If-None-Match'] === '"gh-rel-etag"') {
        return { ok: false, status: 304, headers: new Map(), arrayBuffer: async () => Buffer.alloc(0) };
      }
      const rel = useCreatedFallback
        ? {
            tag_name: 'v1.4.0',
            draft: false,
            prerelease: false,
            created_at: '2026-11-27T09:15:00Z',
            html_url: 'https://github.com/agy-daddy/agy-daddy/releases/tag/v1.4.0',
            tarball_url: 'https://mock.gh/v1.4.0.tar.gz',
            assets: []
          }
        : {
            tag_name: 'v1.3.0',
            draft: false,
            prerelease: false,
            published_at: '2026-11-26T18:00:00Z',
            created_at: '2026-11-26T17:00:00Z',
            html_url: 'https://github.com/agy-daddy/agy-daddy/releases/tag/v1.3.0',
            tarball_url: 'https://mock.gh/v1.3.0.tar.gz',
            assets: []
          };
      return {
        ok: true,
        status: 200,
        headers: new Map(useCreatedFallback ? [] : [['etag', '"gh-rel-etag"']]),
        arrayBuffer: async () => Buffer.from(JSON.stringify([rel]))
      };
    }
    return { ok: false, status: 404, headers: new Map(), arrayBuffer: async () => Buffer.alloc(0) };
  };

  const ghPub = await checkUpdates({
    stateDir, pluginsDir, hostRoot: wrapperHost,
    targets: ['host', 'registry'], sourcePreference: 'github',
    fetch: ghFetch, forceRefresh: true, ignoreDebounce: true
  });
  assert.equal(ghPub.targets.host.latestPublishedAt, '2026-11-26T18:00:00.000Z');
  assert.equal(ghPub.targets.registry.latestPublishedAt, '2026-11-26T18:00:00.000Z');

  // 304 cache hit retains published_at from compact release cache
  const ghCached = await checkUpdates({
    stateDir, pluginsDir, hostRoot: wrapperHost,
    targets: ['host'], sourcePreference: 'github',
    fetch: ghFetch, forceRefresh: true, ignoreDebounce: true
  });
  assert.equal(ghCached.targets.host.latestPublishedAt, '2026-11-26T18:00:00.000Z');

  // created_at fallback when published_at is absent
  useCreatedFallback = true;
  const ghCreated = await checkUpdates({
    stateDir, pluginsDir, hostRoot: wrapperHost,
    targets: ['host'], sourcePreference: 'github',
    fetch: ghFetch, forceRefresh: true, ignoreDebounce: true
  });
  assert.equal(ghCreated.targets.host.latestPublishedAt, '2026-11-27T09:15:00.000Z');

  // 5. Git host check extracts latestPublishedAt from git log or falls back to null
  const gitHostDir = path.join(root, 'git-host');
  fs.mkdirSync(path.join(gitHostDir, '.git'), { recursive: true });
  fs.writeFileSync(path.join(gitHostDir, 'package.json'), JSON.stringify({ name: '@agy-daddy/host', version: '1.1.0' }));

  const gitResWithDate = await checkUpdates({
    stateDir, pluginsDir, hostRoot: gitHostDir,
    targets: ['host'], installMode: 'git', sourcePreference: 'auto',
    forceRefresh: true, ignoreDebounce: true,
    gitRunner: (args) => {
      if (args[0] === 'status') return '';
      if (args[0] === 'rev-parse') return 'abc123';
      if (args[0] === 'remote') return 'https://github.com/agy-daddy/agy-daddy.git';
      if (args[0] === 'fetch') return '';
      if (args[0] === 'rev-list') return '2';
      if (args[0] === 'log') return '2026-11-29T10:20:30+08:00';
      return '';
    }
  });
  assert.equal(gitResWithDate.targets.host.status, 'available');
  assert.equal(gitResWithDate.targets.host.commitsBehind, 2);
  assert.equal(gitResWithDate.targets.host.latestPublishedAt, '2026-11-29T02:20:30.000Z');

  const gitResNoDate = await checkUpdates({
    stateDir, pluginsDir, hostRoot: gitHostDir,
    targets: ['host'], installMode: 'git', sourcePreference: 'auto',
    forceRefresh: true, ignoreDebounce: true,
    gitRunner: (args) => {
      if (args[0] === 'status') return '';
      if (args[0] === 'rev-parse') return 'abc123';
      if (args[0] === 'remote') return 'https://github.com/agy-daddy/agy-daddy.git';
      if (args[0] === 'fetch') return '';
      if (args[0] === 'rev-list') return '0';
      if (args[0] === 'log') throw new Error('no commits');
      return '';
    }
  });
  assert.equal(gitResNoDate.targets.host.status, 'up_to_date');
  assert.equal(gitResNoDate.targets.host.latestPublishedAt, null);
});

test('Regression: Git/GitHub 旧 tag 或旧 Release 不误判更新，annotated tag 与 manifestSha512 SRI 校验正确', async (t) => {
  const root = makeTempDir(t, 'agy-upd-design-');
  const stateDir = path.join(root, 'state');
  const pluginsDir = path.join(root, 'plugins');
  const wrapperHost = path.join(root, 'wrapper-host');
  fs.mkdirSync(wrapperHost, { recursive: true });
  fs.writeFileSync(path.join(wrapperHost, 'package.json'), JSON.stringify({ name: '@agy-daddy/host', version: '1.1.8' }));
  fs.writeFileSync(path.join(wrapperHost, '.install-meta.json'), JSON.stringify({ installMode: 'wrapper', wrapperVersion: '1.0.0' }));

  const repoDir = path.join(root, 'design-repo');
  fs.mkdirSync(repoDir, { recursive: true });
  execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir });
  execFileSync('git', ['config', 'user.email', 'test@agy.local'], { cwd: repoDir });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repoDir });

  const baseManifest = {
    schemaVersion: 1,
    id: 'third.designfix',
    publisher: 'third',
    version: '0.1.0',
    displayName: 'Design Fix',
    engines: { agyDaddy: '^1.0.0' },
    world: 'isolated',
    main: './index.js',
    permissions: []
  };
  fs.writeFileSync(path.join(repoDir, 'agy-plugin.json'), JSON.stringify(baseManifest, null, 2));
  fs.writeFileSync(path.join(repoDir, 'index.js'), 'module.exports = { v: "0.1.0" };');
  execFileSync('git', ['add', '.'], { cwd: repoDir });
  execFileSync('git', ['commit', '-m', 'release 0.1.0'], { cwd: repoDir });
  execFileSync('git', ['tag', '-a', 'v0.1.0', '-m', 'v0.1.0'], { cwd: repoDir });
  const v010TagObjSha = execFileSync('git', ['rev-parse', 'refs/tags/v0.1.0'], { cwd: repoDir, encoding: 'utf8' }).trim();

  // Advance main to 0.2.0 without creating a v0.2.0 tag
  const manV020 = { ...baseManifest, version: '0.2.0' };
  fs.writeFileSync(path.join(repoDir, 'agy-plugin.json'), JSON.stringify(manV020, null, 2));
  fs.writeFileSync(path.join(repoDir, 'index.js'), 'module.exports = { v: "0.2.0" };');
  execFileSync('git', ['add', '.'], { cwd: repoDir });
  execFileSync('git', ['commit', '-m', 'bump 0.2.0'], { cwd: repoDir });
  const sha020 = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoDir, encoding: 'utf8' }).trim();

  // Install without #ref (simulates installing main at 0.2.0 while remote only has old v0.1.0 tag)
  await installPlugin(`git:file://${repoDir}`, { stateDir, pluginsDir, trustLevel: 'T2' });
  assert.equal(readInstalledIndex({ stateDir }).plugins['third.designfix'].version, '0.2.0');
  assert.equal(readInstalledIndex({ stateDir }).plugins['third.designfix'].commitSha, sha020);

  // 1. Old v0.1.0 tag + installed 0.2.0 via git ls-remote -> up_to_date
  const chkOldTag = await checkUpdates({
    stateDir, pluginsDir, hostRoot: wrapperHost,
    targets: ['third.designfix'], forceRefresh: true, ignoreDebounce: true
  });
  const tOld = chkOldTag.targets['third.designfix'];
  assert.equal(tOld.status, 'up_to_date');
  assert.equal(tOld.latestVersion, '0.2.0');
  assert.equal(tOld.latestCommit, sha020);
  assert.equal(tOld.candidateRef, null);

  // 2. Dirty cached state (0.2.0 -> 0.1.0) self-heals in getCachedUpdateStatus
  const dirtyState = readUpdateState({ stateDir });
  dirtyState.targets['third.designfix'] = {
    ...tOld,
    latestVersion: '0.1.0',
    latestCommit: v010TagObjSha,
    candidateRef: 'v0.1.0',
    status: 'available'
  };
  writeUpdateState(dirtyState, { stateDir });
  const healed = getCachedUpdateStatus({ stateDir, pluginsDir, hostRoot: wrapperHost });
  assert.equal(healed.targets['third.designfix'].status, 'up_to_date');
  assert.equal(healed.targets['third.designfix'].latestVersion, '0.2.0');

  // 3. Same-version annotated tag v0.2.0 (tag object SHA != commit SHA) -> up_to_date
  execFileSync('git', ['tag', '-a', 'v0.2.0', '-m', 'v0.2.0'], { cwd: repoDir });
  const v020TagObjSha = execFileSync('git', ['rev-parse', 'refs/tags/v0.2.0'], { cwd: repoDir, encoding: 'utf8' }).trim();
  assert.notEqual(v020TagObjSha, sha020);
  const chkAnnotatedSame = await checkUpdates({
    stateDir, pluginsDir, hostRoot: wrapperHost,
    targets: ['third.designfix'], forceRefresh: true, ignoreDebounce: true
  });
  assert.equal(chkAnnotatedSame.targets['third.designfix'].status, 'up_to_date');
  assert.equal(chkAnnotatedSame.targets['third.designfix'].latestVersion, '0.2.0');
  assert.equal(chkAnnotatedSame.targets['third.designfix'].latestCommit, sha020);

  // 4. Delete v0.2.0 tag so only v0.1.0 remains, advance main commit -> commit-only update succeeds
  execFileSync('git', ['tag', '-d', 'v0.2.0'], { cwd: repoDir });
  fs.writeFileSync(path.join(repoDir, 'index.js'), 'module.exports = { v: "0.2.0-hotfix" };');
  execFileSync('git', ['add', '.'], { cwd: repoDir });
  execFileSync('git', ['commit', '-m', 'hotfix on 0.2.0'], { cwd: repoDir });
  const sha020Hotfix = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoDir, encoding: 'utf8' }).trim();

  const chkCommitOnly = await checkUpdates({
    stateDir, pluginsDir, hostRoot: wrapperHost,
    targets: ['third.designfix'], forceRefresh: true, ignoreDebounce: true
  });
  assert.equal(chkCommitOnly.targets['third.designfix'].status, 'available');
  assert.equal(chkCommitOnly.targets['third.designfix'].latestVersion, '0.2.0');
  assert.equal(chkCommitOnly.targets['third.designfix'].latestCommit, sha020Hotfix);
  assert.notEqual(chkCommitOnly.targets['third.designfix'].candidateRef, 'v0.1.0');

  const updCommitOnly = await applyUpdates({
    targets: ['third.designfix'],
    checkResult: chkCommitOnly
  }, { stateDir, pluginsDir, hostRoot: wrapperHost });
  assert.equal(updCommitOnly.ok, true);
  assert.equal(readInstalledIndex({ stateDir }).plugins['third.designfix'].commitSha, sha020Hotfix);

  // 5. GitHub API path: old v0.1.0 release or old v0.1.0 tag + HEAD commit == installed commit -> up_to_date
  const idx = readInstalledIndex({ stateDir });
  idx.plugins['third.designgh'] = {
    ...idx.plugins['third.designfix'],
    id: 'third.designgh',
    sourceSpec: 'https://github.com/third/design-gh',
    commitSha: sha020Hotfix
  };
  writeInstalledIndex(idx, { stateDir });

  let ghMode = 'old-release';
  const mockGhFetch = async (url) => {
    if (url.includes('/repos/third/design-gh/releases')) {
      const data = ghMode === 'old-release'
        ? [{
            tag_name: 'v0.1.0',
            draft: false,
            prerelease: false,
            published_at: '2026-11-28T09:36:20Z',
            html_url: 'https://github.com/third/design-gh/releases/tag/v0.1.0',
            tarball_url: 'https://api.github.com/repos/third/design-gh/tarball/v0.1.0',
            assets: []
          }]
        : [];
      return { ok: true, status: 200, headers: new Map(), arrayBuffer: async () => Buffer.from(JSON.stringify(data)) };
    }
    if (url.includes('/repos/third/design-gh/tags')) {
      return {
        ok: true,
        status: 200,
        headers: new Map(),
        arrayBuffer: async () => Buffer.from(JSON.stringify([{ name: 'v0.1.0', commit: { sha: v010TagObjSha } }]))
      };
    }
    if (url.includes('/repos/third/design-gh/commits/HEAD')) {
      return {
        ok: true,
        status: 200,
        headers: new Map(),
        arrayBuffer: async () => Buffer.from(JSON.stringify({
          sha: sha020Hotfix,
          commit: { committer: { date: '2026-11-30T10:00:00Z' } }
        }))
      };
    }
    return { ok: false, status: 404, headers: new Map(), arrayBuffer: async () => Buffer.alloc(0) };
  };

  const ghOldRel = await checkUpdates({
    stateDir, pluginsDir, hostRoot: wrapperHost,
    targets: ['third.designgh'], fetch: mockGhFetch, forceRefresh: true, ignoreDebounce: true
  });
  assert.equal(ghOldRel.targets['third.designgh'].status, 'up_to_date');
  assert.equal(ghOldRel.targets['third.designgh'].latestVersion, '0.2.0');
  assert.equal(ghOldRel.targets['third.designgh'].latestCommit, sha020Hotfix);
  assert.equal(ghOldRel.targets['third.designgh'].candidateRef, null);

  ghMode = 'old-tag';
  const ghOldTag = await checkUpdates({
    stateDir, pluginsDir, hostRoot: wrapperHost,
    targets: ['third.designgh'], fetch: mockGhFetch, forceRefresh: true, ignoreDebounce: true
  });
  assert.equal(ghOldTag.targets['third.designgh'].status, 'up_to_date');
  assert.equal(ghOldTag.targets['third.designgh'].latestVersion, '0.2.0');
  assert.equal(ghOldTag.targets['third.designgh'].latestCommit, sha020Hotfix);
  assert.equal(ghOldTag.targets['third.designgh'].candidateRef, null);

  // 6. manifestSha512 SRI (sha512-<base64>) succeeds on match and fails closed on mismatch or invalid format
  const manV030 = { ...baseManifest, version: '0.3.0' };
  const manV030Buf = Buffer.from(JSON.stringify(manV030, null, 2));
  fs.writeFileSync(path.join(repoDir, 'agy-plugin.json'), manV030Buf);
  fs.writeFileSync(path.join(repoDir, 'index.js'), 'module.exports = { v: "0.3.0" };');
  execFileSync('git', ['add', '.'], { cwd: repoDir });
  execFileSync('git', ['commit', '-m', 'release 0.3.0'], { cwd: repoDir });
  execFileSync('git', ['tag', '-a', 'v0.3.0', '-m', 'v0.3.0'], { cwd: repoDir });
  const sriSha512 = sha512Integrity(manV030Buf);

  const registryPath = path.join(root, 'custom-registry.json');
  fs.writeFileSync(registryPath, JSON.stringify({
    schemaVersion: 1,
    plugins: [{
      id: 'third.designfix',
      version: '0.3.0',
      trustLevel: 'T1',
      manifestSha512: sriSha512
    }]
  }));

  const chkV030 = await checkUpdates({
    stateDir, pluginsDir, hostRoot: wrapperHost, registryPath,
    targets: ['third.designfix'], forceRefresh: true, ignoreDebounce: true
  });
  assert.equal(chkV030.targets['third.designfix'].status, 'available');
  assert.equal(chkV030.targets['third.designfix'].latestVersion, '0.3.0');

  // Invalid format / mismatch fails closed with UPDATE_INTEGRITY_MISMATCH
  const badCheck = structuredClone(chkV030);
  badCheck.targets['third.designfix'].manifestSha512 = 'sha512-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==';
  const badSriRes = await applyUpdates({
    targets: ['third.designfix'],
    checkResult: badCheck
  }, { stateDir, pluginsDir, hostRoot: wrapperHost, registryPath });
  assert.equal(badSriRes.ok, false);
  assert.equal(badSriRes.results[0].errorCode, 'UPDATE_INTEGRITY_MISMATCH');

  const malformedCheck = structuredClone(chkV030);
  malformedCheck.targets['third.designfix'].manifestSha512 = 'not-a-valid-sha512';
  const malformedRes = await applyUpdates({
    targets: ['third.designfix'],
    checkResult: malformedCheck
  }, { stateDir, pluginsDir, hostRoot: wrapperHost, registryPath });
  assert.equal(malformedRes.ok, false);
  assert.equal(malformedRes.results[0].errorCode, 'UPDATE_INTEGRITY_MISMATCH');

  // Matching SRI on both registry and release succeeds
  const goodCheck = structuredClone(chkV030);
  goodCheck.targets['third.designfix'].manifestSha512 = sriSha512;
  const goodSriRes = await applyUpdates({
    targets: ['third.designfix'],
    checkResult: goodCheck
  }, { stateDir, pluginsDir, hostRoot: wrapperHost, registryPath });
  assert.equal(goodSriRes.ok, true);
  assert.equal(readInstalledIndex({ stateDir }).plugins['third.designfix'].version, '0.3.0');

  // 7. Windows CRLF checkout tolerance: CRLF manifest still matches LF-computed manifestSha512
  const manV031 = { ...baseManifest, version: '0.3.1' };
  const lfBufV031 = Buffer.from(JSON.stringify(manV031, null, 2), 'utf8');
  const crlfBufV031 = Buffer.from(lfBufV031.toString('utf8').replace(/\n/g, '\r\n'), 'utf8');
  const sriLfV031 = sha512Integrity(lfBufV031);
  fs.writeFileSync(path.join(repoDir, 'agy-plugin.json'), crlfBufV031);
  fs.writeFileSync(path.join(repoDir, 'index.js'), 'module.exports = { v: "0.3.1" };');
  execFileSync('git', ['add', '.'], { cwd: repoDir });
  execFileSync('git', ['commit', '-m', 'release 0.3.1'], { cwd: repoDir });
  execFileSync('git', ['tag', '-a', 'v0.3.1', '-m', 'v0.3.1'], { cwd: repoDir });

  fs.writeFileSync(registryPath, JSON.stringify({
    schemaVersion: 1,
    plugins: [{
      id: 'third.designfix',
      version: '0.3.1',
      trustLevel: 'T1',
      manifestSha512: sriLfV031
    }]
  }));

  const chkV031 = await checkUpdates({
    stateDir, pluginsDir, hostRoot: wrapperHost, registryPath,
    targets: ['third.designfix'], forceRefresh: true, ignoreDebounce: true
  });
  chkV031.targets['third.designfix'].manifestSha512 = sriLfV031;
  const crlfRes = await applyUpdates({
    targets: ['third.designfix'],
    checkResult: chkV031
  }, { stateDir, pluginsDir, hostRoot: wrapperHost, registryPath });
  assert.equal(crlfRes.ok, true);
  assert.equal(readInstalledIndex({ stateDir }).plugins['third.designfix'].version, '0.3.1');
});

test('Regression: 插件更新的 candidateRef 为 SHA 时检出该提交而非默认分支 HEAD', async (t) => {
  const root = makeTempDir(t, 'agy-upd-sha-');
  const stateDir = path.join(root, 'state');
  const pluginsDir = path.join(root, 'plugins');
  const wrapperHost = path.join(root, 'wrapper-host');
  fs.mkdirSync(wrapperHost, { recursive: true });
  fs.writeFileSync(path.join(wrapperHost, 'package.json'), JSON.stringify({ name: '@agy-daddy/host', version: '1.1.8' }));
  fs.writeFileSync(path.join(wrapperHost, '.install-meta.json'), JSON.stringify({ installMode: 'wrapper', wrapperVersion: '1.0.0' }));

  const repoDir = path.join(root, 'sha-repo');
  fs.mkdirSync(repoDir, { recursive: true });
  execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir });
  execFileSync('git', ['config', 'user.email', 'test@agy.local'], { cwd: repoDir });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repoDir });
  const commitVersion = (version) => {
    fs.writeFileSync(path.join(repoDir, 'agy-plugin.json'), JSON.stringify({
      schemaVersion: 1,
      id: 'third.updsha',
      publisher: 'third',
      version,
      displayName: 'Update SHA',
      engines: { agyDaddy: '^1.0.0' },
      world: 'isolated',
      main: './index.js',
      permissions: []
    }, null, 2));
    fs.writeFileSync(path.join(repoDir, 'index.js'), `module.exports = { v: ${JSON.stringify(version)} };`);
    execFileSync('git', ['add', '.'], { cwd: repoDir });
    execFileSync('git', ['commit', '-m', `release ${version}`], { cwd: repoDir });
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoDir, encoding: 'utf8' }).trim();
  };

  const shaV1 = commitVersion('1.0.0');
  await installPlugin(`git:file://${repoDir}#main`, { stateDir, pluginsDir, trustLevel: 'T2' });
  assert.equal(readInstalledIndex({ stateDir }).plugins['third.updsha'].commitSha, shaV1);
  const shaV2 = commitVersion('1.1.0');
  commitVersion('1.2.0');

  const upd = await applyUpdates({
    targets: ['third.updsha'],
    checkResult: {
      targets: {
        'third.updsha': {
          sourceKind: 'git',
          sourceUrl: `file://${repoDir}`,
          latestVersion: '1.1.0',
          latestCommit: shaV2,
          candidateRef: shaV2,
          status: 'available'
        }
      }
    }
  }, { stateDir, pluginsDir, hostRoot: wrapperHost });
  assert.equal(upd.ok, true, JSON.stringify(upd));
  const rec = readInstalledIndex({ stateDir }).plugins['third.updsha'];
  assert.equal(rec.commitSha, shaV2);
  assert.equal(rec.version, '1.1.0');
  assert.match(fs.readFileSync(path.join(rec.installPath, 'index.js'), 'utf8'), /"1\.1\.0"/);
});
