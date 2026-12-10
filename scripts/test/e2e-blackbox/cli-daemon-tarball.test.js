'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const {
  createIsolatedEnv,
  computeSha512Integrity,
  isProcessAlive,
  terminateChildProcess,
  runNpm,
  runCli,
  packPackage,
  startLocalRegistryServer,
  spawnDaemon,
  waitForChildExit,
  snapshotHostConfigPaths
} = require('./helpers');

const ROOT_DIR = path.resolve(__dirname, '..', '..', '..');
const HOST_DIR = path.join(ROOT_DIR, 'agy-daddy-host');
const ZH_CN_DIR = path.join(ROOT_DIR, 'agy-daddy-plugin-zh-cn');
const USAGE_DIR = path.join(ROOT_DIR, 'agy-daddy-plugin-usage');

function parseJsonStdout(stdout, label) {
  const trimmed = String(stdout || '').trim();
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  assert.ok(firstBrace !== -1 && lastBrace > firstBrace, `${label}: expected JSON in stdout, got:\n${trimmed}`);
  return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
}

function createBumpedPluginCopy(srcDir, destDir, newVersion, mutateManifest) {
  fs.cpSync(srcDir, destDir, {
    recursive: true,
    filter: (src) => {
      const base = path.basename(src);
      return base !== 'node_modules' && base !== 'test' && base !== '.git';
    }
  });

  const pkgPath = path.join(destDir, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  pkg.version = newVersion;
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');

  const manPath = path.join(destDir, 'agy-plugin.json');
  const manifest = JSON.parse(fs.readFileSync(manPath, 'utf8'));
  manifest.version = newVersion;
  if (typeof mutateManifest === 'function') {
    mutateManifest(manifest);
  }
  const manifestRaw = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  fs.writeFileSync(manPath, manifestRaw);

  return {
    manifest,
    manifestSha512: computeSha512Integrity(manifestRaw)
  };
}

describe('Blackbox E2E: npm pack tarball, CLI lifecycle, and Daemon recovery', () => {
  let tmpRoot;
  let packDir;
  let installDir;
  let isolatedEnv;
  let installedBin;
  let registryServer;
  let hostSnapshotBefore;

  let hostPack;
  let zhCnPack;
  let usagePack;
  let zhCnV991Pack;
  let zhCnV991ManifestSha512;
  let zhCnV992TamperedPack;
  let zhCnV992ExpectedManifestSha512;

  const trackedPids = new Set();

  before(async () => {
    hostSnapshotBefore = snapshotHostConfigPaths();
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-daddy-blackbox-'));
    packDir = path.join(tmpRoot, 'packs');
    installDir = path.join(tmpRoot, 'installed-host');
    fs.mkdirSync(packDir, { recursive: true });
    fs.mkdirSync(installDir, { recursive: true });

    isolatedEnv = createIsolatedEnv(path.join(tmpRoot, 'isolated'));

    // 1. Build host renderer bundle (npm pack does not run prepublishOnly) and run real `npm pack`
    const buildRes = await runNpm(['run', 'build:renderer'], {
      cwd: HOST_DIR,
      env: isolatedEnv,
      timeoutMs: 60_000
    });
    assert.equal(
      buildRes.status,
      0,
      `build:renderer failed:\n${buildRes.stderr}\n${buildRes.stdout}`
    );

    hostPack = await packPackage(HOST_DIR, packDir, isolatedEnv);
    zhCnPack = await packPackage(ZH_CN_DIR, packDir, isolatedEnv);
    usagePack = await packPackage(USAGE_DIR, packDir, isolatedEnv);

    // 2. Prepare a valid bumped version (99.0.1) and a manifest-tampered version (99.0.2) of zh-cn
    const bumpValidDir = path.join(tmpRoot, 'zh-cn-99.0.1');
    const validBump = createBumpedPluginCopy(ZH_CN_DIR, bumpValidDir, '99.0.1');
    zhCnV991ManifestSha512 = validBump.manifestSha512;
    zhCnV991Pack = await packPackage(bumpValidDir, packDir, isolatedEnv);

    const bumpExpectedDir = path.join(tmpRoot, 'zh-cn-99.0.2-expected');
    const expected992 = createBumpedPluginCopy(ZH_CN_DIR, bumpExpectedDir, '99.0.2');
    zhCnV992ExpectedManifestSha512 = expected992.manifestSha512;

    const bumpTamperedDir = path.join(tmpRoot, 'zh-cn-99.0.2-tampered');
    createBumpedPluginCopy(ZH_CN_DIR, bumpTamperedDir, '99.0.2', (m) => {
      m.description = 'TAMPERED_MANIFEST_DESCRIPTION';
    });
    zhCnV992TamperedPack = await packPackage(bumpTamperedDir, packDir, isolatedEnv);

    // 3. Install @agy-daddy/host tarball into isolated prefix
    const installRes = await runNpm(
      ['install', '--prefix', installDir, '--no-audit', '--no-fund', '--offline', hostPack.tarballPath],
      { cwd: tmpRoot, env: isolatedEnv, timeoutMs: 60_000 }
    );
    assert.equal(
      installRes.status,
      0,
      `Isolated npm install of @agy-daddy/host failed:\n${installRes.stderr}\n${installRes.stdout}`
    );

    installedBin = path.join(installDir, 'node_modules', '@agy-daddy', 'host', 'bin', 'agy-daddy.js');
    assert.ok(fs.existsSync(installedBin), `Installed CLI bin missing at ${installedBin}`);

    // 4. Start isolated local HTTP registry serving official registry.json + npm packages
    const baseRegistry = JSON.parse(
      fs.readFileSync(path.join(HOST_DIR, 'data', 'registry.json'), 'utf8')
    );
    const zhCnManifestBuf = fs.readFileSync(path.join(ZH_CN_DIR, 'agy-plugin.json'));
    const usageManifestBuf = fs.readFileSync(path.join(USAGE_DIR, 'agy-plugin.json'));

    const patchedOfficialRegistry = {
      ...baseRegistry,
      plugins: baseRegistry.plugins.map((entry) => {
        if (entry.id === 'agy-daddy.zh-cn') {
          return {
            ...entry,
            version: JSON.parse(zhCnManifestBuf.toString('utf8')).version,
            manifestSha512: computeSha512Integrity(zhCnManifestBuf)
          };
        }
        if (entry.id === 'agy-daddy.usage') {
          return {
            ...entry,
            version: JSON.parse(usageManifestBuf.toString('utf8')).version,
            manifestSha512: computeSha512Integrity(usageManifestBuf)
          };
        }
        return entry;
      })
    };

    const zhCnManifest = JSON.parse(zhCnManifestBuf.toString('utf8'));
    const usageManifest = JSON.parse(usageManifestBuf.toString('utf8'));
    const corruptedTarballBuf = Buffer.from('corrupted-tarball-payload');
    const wrongIntegrity = computeSha512Integrity(Buffer.from('expected-but-different-payload'));

    registryServer = await startLocalRegistryServer({
      officialRegistry: patchedOfficialRegistry,
      tarballs: {
        'zh-cn-initial.tgz': zhCnPack.buffer,
        'zh-cn-99.0.1.tgz': zhCnV991Pack.buffer,
        'zh-cn-99.0.2-tampered.tgz': zhCnV992TamperedPack.buffer,
        'usage-initial.tgz': usagePack.buffer,
        'tampered-integrity.tgz': corruptedTarballBuf
      },
      npmPackages: {
        '@agy-daddy/plugin-zh-cn': {
          distTags: { latest: zhCnManifest.version },
          versions: {
            [zhCnManifest.version]: {
              tarballFile: 'zh-cn-initial.tgz',
              integrity: zhCnPack.integrity,
              agyDaddy: {
                permissions: zhCnManifest.permissions || [],
                engines: zhCnManifest.engines || {}
              }
            }
          }
        },
        '@agy-daddy/plugin-usage': {
          distTags: { latest: usageManifest.version },
          versions: {
            [usageManifest.version]: {
              tarballFile: 'usage-initial.tgz',
              integrity: usagePack.integrity,
              agyDaddy: {
                permissions: usageManifest.permissions || [],
                engines: usageManifest.engines || {}
              }
            }
          }
        },
        '@agy-daddy/plugin-tampered': {
          distTags: { latest: '1.0.0' },
          versions: {
            '1.0.0': {
              tarballFile: 'tampered-integrity.tgz',
              integrity: wrongIntegrity,
              agyDaddy: {}
            }
          }
        }
      }
    });

    isolatedEnv.AGY_DADDY_OFFICIAL_REGISTRY_URL = `${registryServer.baseUrl}/registry.json`;
    isolatedEnv.AGY_DADDY_NPM_REGISTRY = registryServer.baseUrl;
  });

  after(async () => {
    for (const pid of trackedPids) {
      if (isProcessAlive(pid)) {
        try {
          process.kill(pid, 'SIGKILL');
        } catch {}
      }
    }
    if (registryServer) {
      await registryServer.close();
    }
    if (tmpRoot && fs.existsSync(tmpRoot)) {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('1. npm pack tarballs contain all required runtime files and unpack cleanly', () => {
    const requiredHostEntries = [
      'package.json',
      'bin/agy-daddy.js',
      'dist/host-renderer.js',
      'data/anchors.json',
      'data/registry.json',
      'data/upstreams.json',
      'src/cli.js',
      'src/core/daemon.js',
      'sdk/index.js'
    ];
    for (const entry of requiredHostEntries) {
      assert.ok(
        hostPack.entries.includes(entry),
        `@agy-daddy/host tarball missing required entry: ${entry}`
      );
    }

    const installedPkgRoot = path.join(installDir, 'node_modules', '@agy-daddy', 'host');
    for (const entry of requiredHostEntries) {
      const fullPath = path.join(installedPkgRoot, entry);
      assert.ok(fs.existsSync(fullPath), `Unpacked host missing ${entry} at ${fullPath}`);
      if (entry === 'dist/host-renderer.js') {
        assert.ok(fs.statSync(fullPath).size > 1024, 'dist/host-renderer.js should be non-empty');
      }
    }

    const linkBin = path.join(installDir, 'node_modules', '.bin', process.platform === 'win32' ? 'agy-daddy.cmd' : 'agy-daddy');
    assert.ok(fs.existsSync(linkBin), `Expected npm-installed bin shim at ${linkBin}`);
    if (process.platform !== 'win32') {
      const mode = fs.statSync(installedBin).mode;
      assert.ok((mode & 0o111) !== 0, 'bin/agy-daddy.js should have executable permission bits');
    }

    for (const [name, pack] of [
      ['@agy-daddy/plugin-zh-cn', zhCnPack],
      ['@agy-daddy/plugin-usage', usagePack]
    ]) {
      assert.ok(pack.entries.includes('agy-plugin.json'), `${name} tarball missing agy-plugin.json`);
      assert.ok(pack.entries.includes('package.json'), `${name} tarball missing package.json`);
      assert.ok(pack.entries.includes('src/node.js'), `${name} tarball missing src/node.js`);
      assert.ok(
        pack.entries.some((e) => e.startsWith('locales/') && e.endsWith('.json')),
        `${name} tarball missing locales/*.json`
      );
    }
  });

  it('2. CLI doctor, status, install, list, enable/disable, and manifestSha512 verification work end-to-end', async () => {
    // doctor & status
    const doctorRes = await runCli(installedBin, ['doctor', '--skip-cdp', '--json'], { env: isolatedEnv });
    assert.equal(doctorRes.status, 0, `doctor failed: ${doctorRes.stderr}\n${doctorRes.stdout}`);
    const doctorJson = parseJsonStdout(doctorRes.stdout, 'doctor');
    assert.ok(doctorJson.daemon && doctorJson.cdp && Array.isArray(doctorJson.plugins));

    const statusRes = await runCli(installedBin, ['status', '--skip-cdp'], { env: isolatedEnv });
    assert.equal(statusRes.status, 0, `status failed: ${statusRes.stderr}\n${statusRes.stdout}`);
    const statusJson = parseJsonStdout(statusRes.stdout, 'status');
    assert.equal(statusJson.ok, true);

    // Refresh official catalog cache from local HTTP registry
    const refreshRes = await runCli(installedBin, ['marketplace', 'refresh', '--source', 'official'], {
      env: isolatedEnv
    });
    assert.equal(refreshRes.status, 0, `marketplace refresh failed: ${refreshRes.stderr}\n${refreshRes.stdout}`);

    // Install two official plugins from local npm HTTP registry
    const installZh = await runCli(
      installedBin,
      ['plugin', 'install', 'npm:@agy-daddy/plugin-zh-cn', '--registry', registryServer.baseUrl, '--yes'],
      { env: isolatedEnv }
    );
    assert.equal(installZh.status, 0, `install zh-cn failed: ${installZh.stderr}\n${installZh.stdout}`);
    const installZhJson = parseJsonStdout(installZh.stdout, 'install zh-cn');
    assert.equal(installZhJson.plugin?.id, 'agy-daddy.zh-cn');
    assert.equal(installZhJson.integrityVerified, true);

    const installUsage = await runCli(
      installedBin,
      ['plugin', 'install', 'npm:@agy-daddy/plugin-usage', '--registry', registryServer.baseUrl, '--yes'],
      { env: isolatedEnv }
    );
    assert.equal(installUsage.status, 0, `install usage failed: ${installUsage.stderr}\n${installUsage.stdout}`);
    const installUsageJson = parseJsonStdout(installUsage.stdout, 'install usage');
    assert.equal(installUsageJson.plugin?.id, 'agy-daddy.usage');
    assert.equal(installUsageJson.integrityVerified, true);

    // list, disable, enable
    const list1 = parseJsonStdout(
      (await runCli(installedBin, ['plugin', 'list'], { env: isolatedEnv })).stdout,
      'plugin list 1'
    );
    assert.equal(list1.ok, true);
    assert.ok(list1.plugins.some((p) => p.id === 'agy-daddy.zh-cn' && p.enabled !== false));
    assert.ok(list1.plugins.some((p) => p.id === 'agy-daddy.usage' && p.enabled !== false));

    const disRes = await runCli(installedBin, ['plugin', 'disable', 'agy-daddy.usage'], { env: isolatedEnv });
    assert.equal(disRes.status, 0, `disable failed: ${disRes.stderr}`);
    const listAfterDisable = parseJsonStdout(
      (await runCli(installedBin, ['plugin', 'list'], { env: isolatedEnv })).stdout,
      'plugin list after disable'
    );
    const disabledUsage = listAfterDisable.plugins.find((p) => p.id === 'agy-daddy.usage');
    assert.equal(disabledUsage.enabled, false);

    const enRes = await runCli(installedBin, ['plugin', 'enable', 'agy-daddy.usage'], { env: isolatedEnv });
    assert.equal(enRes.status, 0, `enable failed: ${enRes.stderr}`);
    const listAfterEnable = parseJsonStdout(
      (await runCli(installedBin, ['plugin', 'list'], { env: isolatedEnv })).stdout,
      'plugin list after enable'
    );
    assert.equal(listAfterEnable.plugins.find((p) => p.id === 'agy-daddy.usage').enabled, true);

    // Tampered tarball dist.integrity must be rejected
    const tamperedTarRes = await runCli(
      installedBin,
      ['plugin', 'install', 'npm:@agy-daddy/plugin-tampered', '--registry', registryServer.baseUrl, '--yes'],
      { env: isolatedEnv }
    );
    assert.notEqual(tamperedTarRes.status, 0, 'Tampered tarball integrity must fail with non-zero exit');
    assert.match(
      `${tamperedTarRes.stderr}\n${tamperedTarRes.stdout}`,
      /integrity mismatch/i,
      'Expected npm integrity mismatch error'
    );

    // Valid update (99.0.1) with matching manifestSha512 in local official registry
    const currentReg = registryServer.state.officialRegistry;
    registryServer.setOfficialRegistry({
      ...currentReg,
      plugins: currentReg.plugins.map((p) =>
        p.id === 'agy-daddy.zh-cn'
          ? { ...p, version: '99.0.1', manifestSha512: zhCnV991ManifestSha512 }
          : p
      )
    });
    const zhMeta = registryServer.state.npmPackages.get('@agy-daddy/plugin-zh-cn');
    registryServer.setNpmPackage('@agy-daddy/plugin-zh-cn', {
      distTags: { latest: '99.0.1' },
      versions: {
        ...zhMeta.versions,
        '99.0.1': {
          tarballFile: 'zh-cn-99.0.1.tgz',
          integrity: zhCnV991Pack.integrity,
          agyDaddy: {
            permissions: zhCnV991Pack ? ['storage:local'] : [],
            engines: { agyDaddy: '^1.0.0' }
          }
        }
      }
    });
    assert.equal(
      (await runCli(installedBin, ['marketplace', 'refresh', '--source', 'official'], { env: isolatedEnv })).status,
      0
    );

    const validUpdateRes = await runCli(
      installedBin,
      ['plugin', 'update', 'agy-daddy.zh-cn', '--source', 'npm', '--registry', registryServer.baseUrl, '--yes'],
      { env: isolatedEnv }
    );
    assert.equal(
      validUpdateRes.status,
      0,
      `Valid plugin update failed: ${validUpdateRes.stderr}\n${validUpdateRes.stdout}`
    );
    const listAfterValidUpdate = parseJsonStdout(
      (await runCli(installedBin, ['plugin', 'list'], { env: isolatedEnv })).stdout,
      'plugin list after valid update'
    );
    assert.equal(listAfterValidUpdate.plugins.find((p) => p.id === 'agy-daddy.zh-cn').version, '99.0.1');

    // Tampered agy-plugin.json (99.0.2): tarball integrity matches, but manifestSha512 mismatches registry
    registryServer.setOfficialRegistry({
      ...currentReg,
      plugins: currentReg.plugins.map((p) =>
        p.id === 'agy-daddy.zh-cn'
          ? { ...p, version: '99.0.2', manifestSha512: zhCnV992ExpectedManifestSha512 }
          : p
      )
    });
    const zhMeta2 = registryServer.state.npmPackages.get('@agy-daddy/plugin-zh-cn');
    registryServer.setNpmPackage('@agy-daddy/plugin-zh-cn', {
      distTags: { latest: '99.0.2' },
      versions: {
        ...zhMeta2.versions,
        '99.0.2': {
          tarballFile: 'zh-cn-99.0.2-tampered.tgz',
          integrity: zhCnV992TamperedPack.integrity,
          agyDaddy: {
            permissions: ['storage:local'],
            engines: { agyDaddy: '^1.0.0' }
          }
        }
      }
    });
    assert.equal(
      (await runCli(installedBin, ['marketplace', 'refresh', '--source', 'official'], { env: isolatedEnv })).status,
      0
    );

    const tamperedUpdateRes = await runCli(
      installedBin,
      ['plugin', 'update', 'agy-daddy.zh-cn', '--source', 'npm', '--registry', registryServer.baseUrl, '--yes'],
      { env: isolatedEnv }
    );
    assert.notEqual(tamperedUpdateRes.status, 0, 'Tampered manifestSha512 update must fail with non-zero exit');
    assert.match(
      `${tamperedUpdateRes.stderr}\n${tamperedUpdateRes.stdout}`,
      /manifestSha512|UPDATE_INTEGRITY_MISMATCH/i,
      'Expected manifestSha512 mismatch error'
    );

    // Must not silently overwrite existing 99.0.1 installation
    const listAfterTampered = parseJsonStdout(
      (await runCli(installedBin, ['plugin', 'list'], { env: isolatedEnv })).stdout,
      'plugin list after tampered update'
    );
    assert.equal(listAfterTampered.plugins.find((p) => p.id === 'agy-daddy.zh-cn').version, '99.0.1');

    // Confirm local HTTP registry was actually queried
    assert.ok(
      registryServer.state.requests.some((r) => r.pathname === '/registry.json'),
      'Expected local /registry.json to be requested'
    );
  });

  it('3. Daemon starts, serves authenticated /host/health, enforces single-instance lock, and recovers after SIGKILL', async () => {
    const stateDir = isolatedEnv.AGY_DADDY_STATE_DIR;
    const lockPath = path.join(stateDir, 'daemon.lock');
    let d1 = null;
    let d2 = null;

    try {
      // Start first daemon instance
      d1 = await spawnDaemon(installedBin, isolatedEnv, trackedPids);
      const pid1 = d1.child.pid;
      const port1 = d1.ready.port;
      const token1 = d1.ready.hostToken;
      assert.ok(Number.isInteger(port1) && port1 > 0);
      assert.ok(typeof token1 === 'string' && token1.length > 0);
      assert.ok(fs.existsSync(lockPath), 'daemon.lock must exist while running');

      // Health endpoint rejects unauthenticated request and accepts valid hostToken
      const unauthResp = await fetch(`http://127.0.0.1:${port1}/host/health`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}'
      });
      assert.equal(unauthResp.status, 403);

      const healthResp = await fetch(`http://127.0.0.1:${port1}/host/health`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-AGY-Host-Token': token1
        },
        body: '{}'
      });
      assert.equal(healthResp.status, 200);
      const healthJson = await healthResp.json();
      assert.equal(healthJson.daemon?.pid, pid1);

      // CLI daemon status reports running
      const statusRunning = parseJsonStdout(
        (await runCli(installedBin, ['daemon', 'status'], { env: isolatedEnv })).stdout,
        'daemon status running'
      );
      assert.equal(statusRunning.running, true);
      assert.equal(statusRunning.lock.pid, pid1);

      // Second daemon start must fail due to single-instance lock
      const dupRes = await runCli(installedBin, ['daemon', 'start'], {
        env: isolatedEnv,
        timeoutMs: 10_000
      });
      assert.notEqual(dupRes.status, 0, 'Duplicate daemon start must fail');
      assert.match(`${dupRes.stderr}\n${dupRes.stdout}`, /DAEMON_ALREADY_RUNNING/);

      // Simulate crash with SIGKILL (leaving stale daemon.lock on disk)
      terminateChildProcess(d1.child, 'SIGKILL');
      await waitForChildExit(d1.child, 5_000);
      assert.equal(isProcessAlive(pid1), false, 'Killed daemon PID must not be alive');
      assert.ok(fs.existsSync(lockPath), 'Stale daemon.lock remains on disk after SIGKILL');

      const statusAfterCrash = parseJsonStdout(
        (await runCli(installedBin, ['daemon', 'status'], { env: isolatedEnv })).stdout,
        'daemon status after SIGKILL'
      );
      assert.equal(statusAfterCrash.running, false);

      // Restart daemon: must clean stale lock and recover cleanly
      d2 = await spawnDaemon(installedBin, isolatedEnv, trackedPids);
      const pid2 = d2.child.pid;
      assert.notEqual(pid2, pid1);

      const healthResp2 = await fetch(`http://127.0.0.1:${d2.ready.port}/host/health`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-AGY-Host-Token': d2.ready.hostToken
        },
        body: '{}'
      });
      assert.equal(healthResp2.status, 200);
      assert.equal((await healthResp2.json()).daemon?.pid, pid2);

      // Clean stop via CLI removes lock and shuts down port
      const stopRes = await runCli(installedBin, ['daemon', 'stop'], { env: isolatedEnv });
      assert.equal(stopRes.status, 0, `daemon stop failed: ${stopRes.stderr}`);
      const stopJson = parseJsonStdout(stopRes.stdout, 'daemon stop');
      assert.equal(stopJson.stopped, true);
      await waitForChildExit(d2.child, 5_000);

      assert.equal(isProcessAlive(pid2), false, 'Stopped daemon PID must not be alive');
      assert.equal(fs.existsSync(lockPath), false, 'daemon.lock must be removed after clean stop');

      const statusAfterStop = parseJsonStdout(
        (await runCli(installedBin, ['daemon', 'status'], { env: isolatedEnv })).stdout,
        'daemon status after stop'
      );
      assert.equal(statusAfterStop.running, false);
    } finally {
      if (d1?.child && isProcessAlive(d1.child.pid)) {
        terminateChildProcess(d1.child, 'SIGKILL');
        await waitForChildExit(d1.child, 3_000);
      }
      if (d2?.child && isProcessAlive(d2.child.pid)) {
        terminateChildProcess(d2.child, 'SIGKILL');
        await waitForChildExit(d2.child, 3_000);
      }
    }
  });

  it('4. No orphan processes remain and host real config directories are untouched', () => {
    for (const pid of trackedPids) {
      assert.equal(isProcessAlive(pid), false, `Orphan child process still alive: PID ${pid}`);
    }
    const hostSnapshotAfter = snapshotHostConfigPaths();
    assert.deepEqual(
      hostSnapshotAfter,
      hostSnapshotBefore,
      'Host real configuration directories must not be created or modified by isolated tests'
    );
  });
});
