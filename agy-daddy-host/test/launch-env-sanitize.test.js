'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  sanitizeHostAppLaunchEnv,
  isolateResidentEnv,
  generateWindowsLauncherBat,
  planAntigravityRestart,
  focusAntigravityAppWindow,
  relaunchAntigravityWithCdp
} = require('../src/core/lifecycle');
const { createLauncherController } = require('../src/core/launcher');
const { MemoryTrayBackend } = require('../src/core/tray-manager');
const { AgyDaddyDaemon } = require('../src/core/daemon');

function assertNoElectronRunAsNode(envObj, contextLabel = 'env') {
  assert.ok(envObj && typeof envObj === 'object', `${contextLabel} must be an object`);
  for (const key of Object.keys(envObj)) {
    assert.notEqual(
      String(key).toUpperCase(),
      'ELECTRON_RUN_AS_NODE',
      `${contextLabel} must not contain ${key}`
    );
  }
}

test('sanitizeHostAppLaunchEnv: 剔除大小写变体 ELECTRON_RUN_AS_NODE，保留正常 env 与 proxyEnv，且不污染原对象', () => {
  const baseEnv = {
    PATH: '/usr/local/bin:/usr/bin',
    ELECTRON_RUN_AS_NODE: '1',
    Electron_Run_As_Node: '1',
    electron_run_as_node: 'true'
  };
  const extraEnv = {
    HTTP_PROXY: 'http://127.0.0.1:18766',
    HTTPS_PROXY: 'http://127.0.0.1:18766',
    ELECTRON_RUN_AS_NODE: '1',
    Electron_Run_As_Node: '1'
  };

  const sanitized = sanitizeHostAppLaunchEnv(baseEnv, extraEnv);
  assertNoElectronRunAsNode(sanitized, 'sanitized');
  assert.equal(sanitized.PATH, '/usr/local/bin:/usr/bin');
  assert.equal(sanitized.HTTP_PROXY, 'http://127.0.0.1:18766');
  assert.equal(sanitized.HTTPS_PROXY, 'http://127.0.0.1:18766');

  // Original baseEnv remains untouched so agy-daddy itself keeps Electron Node runtime env
  assert.equal(baseEnv.ELECTRON_RUN_AS_NODE, '1');
  assert.equal(baseEnv.Electron_Run_As_Node, '1');

  // isolateResidentEnv used for daemon/CLI self-restart must preserve ELECTRON_RUN_AS_NODE
  const daemonEnv = isolateResidentEnv({
    ELECTRON_RUN_AS_NODE: '1',
    ANTIGRAVITY_AGENT: '1'
  });
  assert.equal(daemonEnv.ELECTRON_RUN_AS_NODE, '1');
  assert.equal(daemonEnv.ANTIGRAVITY_AGENT, undefined);
});

test('relaunchAntigravityWithCdp: macOS / Windows / Linux 默认 launchApp 均剔除 ELECTRON_RUN_AS_NODE 并保留代理 env', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-relaunch-env-'));
  try {
    const dirtyEnv = {
      PATH: '/usr/bin:/bin',
      ELECTRON_RUN_AS_NODE: '1',
      Electron_Run_As_Node: '1'
    };
    const proxyEnv = {
      HTTP_PROXY: 'http://127.0.0.1:18766',
      ELECTRON_RUN_AS_NODE: '1'
    };

    // darwin -> spawnSync('open', ...)
    const macPlan = planAntigravityRestart({ platform: 'darwin', env: dirtyEnv, proxyEnv });
    assert.equal(macPlan.args.some((a) => String(a).toUpperCase().includes('ELECTRON_RUN_AS_NODE')), false);
    assert.ok(macPlan.args.includes('HTTP_PROXY=http://127.0.0.1:18766'));

    const macCalls = [];
    const macRes = await relaunchAntigravityWithCdp({
      platform: 'darwin',
      env: dirtyEnv,
      appPath: '/Applications/Antigravity.app',
      stateDir: path.join(tmp, 'darwin'),
      proxyEnv,
      waitCdpTimeoutMs: 0,
      inspectHostProcess: () => ({ running: false, pid: null, hasDebugSwitch: false }),
      spawnSyncFn: (exe, args, opts) => {
        macCalls.push({ exe, args, opts });
        return { status: 0 };
      }
    });
    assert.equal(macRes.ok, true);
    assert.equal(macCalls.length, 1);
    assert.equal(macCalls[0].exe, 'open');
    assertNoElectronRunAsNode(macCalls[0].opts.env, 'darwin relaunch open env');
    assert.equal(macCalls[0].opts.env.PATH, '/usr/bin:/bin');
    assert.ok(macCalls[0].args.includes('HTTP_PROXY=http://127.0.0.1:18766'));

    // win32 -> spawn('Antigravity.exe', ...)
    const winCalls = [];
    const winRes = await relaunchAntigravityWithCdp({
      platform: 'win32',
      env: dirtyEnv,
      appPath: 'C:\\Antigravity\\Antigravity.exe',
      stateDir: path.join(tmp, 'win32'),
      proxyEnv,
      waitCdpTimeoutMs: 0,
      inspectHostProcess: () => ({ running: false, pid: null, hasDebugSwitch: false }),
      spawnFn: (exe, args, opts) => {
        winCalls.push({ exe, args, opts });
        return { unref() {} };
      }
    });
    assert.equal(winRes.ok, true);
    assert.equal(winCalls.length, 1);
    assert.equal(winCalls[0].exe, 'C:\\Antigravity\\Antigravity.exe');
    assertNoElectronRunAsNode(winCalls[0].opts.env, 'win32 relaunch spawn env');
    assert.equal(winCalls[0].opts.env.PATH, '/usr/bin:/bin');
    assert.equal(winCalls[0].opts.env.HTTP_PROXY, 'http://127.0.0.1:18766');

    // linux -> spawn('antigravity', ...)
    const linuxCalls = [];
    const linuxRes = await relaunchAntigravityWithCdp({
      platform: 'linux',
      env: dirtyEnv,
      appPath: '/opt/antigravity/antigravity',
      stateDir: path.join(tmp, 'linux'),
      proxyEnv,
      waitCdpTimeoutMs: 0,
      inspectHostProcess: () => ({ running: false, pid: null, hasDebugSwitch: false }),
      spawnFn: (exe, args, opts) => {
        linuxCalls.push({ exe, args, opts });
        return { unref() {} };
      }
    });
    assert.equal(linuxRes.ok, true);
    assert.equal(linuxCalls.length, 1);
    assert.equal(linuxCalls[0].exe, '/opt/antigravity/antigravity');
    assertNoElectronRunAsNode(linuxCalls[0].opts.env, 'linux relaunch spawn env');
    assert.equal(linuxCalls[0].opts.env.PATH, '/usr/bin:/bin');
    assert.equal(linuxCalls[0].opts.env.HTTP_PROXY, 'http://127.0.0.1:18766');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('focusAntigravityAppWindow: darwin open -a 与 fallback osascript 均剔除 ELECTRON_RUN_AS_NODE', async () => {
  const dirtyEnv = {
    PATH: '/usr/bin:/bin',
    ELECTRON_RUN_AS_NODE: '1',
    Electron_Run_As_Node: '1'
  };

  const openCalls = [];
  const resOpen = await focusAntigravityAppWindow({
    platform: 'darwin',
    env: dirtyEnv,
    appPath: '/Applications/Antigravity.app',
    execFileFn: (cmd, args, opts, cb) => {
      openCalls.push({ cmd, args, opts });
      cb(null);
    }
  });
  assert.equal(resOpen.ok, true);
  assert.equal(resOpen.via, 'open');
  assert.equal(openCalls[0].cmd, 'open');
  assertNoElectronRunAsNode(openCalls[0].opts.env, 'focus open env');
  assert.equal(openCalls[0].opts.env.PATH, '/usr/bin:/bin');

  const fallbackCalls = [];
  const resOsa = await focusAntigravityAppWindow({
    platform: 'darwin',
    env: dirtyEnv,
    appPath: '/Applications/Antigravity.app',
    execFileFn: (cmd, args, opts, cb) => {
      fallbackCalls.push({ cmd, args, opts });
      if (cmd === 'open') cb(new Error('open failed'));
      else cb(null);
    }
  });
  assert.equal(resOsa.ok, true);
  assert.equal(resOsa.via, 'osascript');
  assert.equal(fallbackCalls.length, 2);
  assertNoElectronRunAsNode(fallbackCalls[0].opts.env, 'focus fallback open env');
  assertNoElectronRunAsNode(fallbackCalls[1].opts.env, 'focus fallback osascript env');
});

test('generateWindowsLauncherBat: live 模式先清 ELECTRON_RUN_AS_NODE 再启 Antigravity.exe，随后才设置 daemon 的 ELECTRON_RUN_AS_NODE=1', () => {
  const liveBat = generateWindowsLauncherBat({
    mode: 'live',
    antigravityExe: 'C:\\Antigravity\\Antigravity.exe',
    binPath: 'C:\\agy-daddy\\bin\\agy-daddy.js',
    proxyUrl: 'http://127.0.0.1:18766'
  });

  const idxClear = liveBat.indexOf('set "ELECTRON_RUN_AS_NODE="');
  const idxProxy = liveBat.indexOf('set HTTP_PROXY=http://127.0.0.1:18766');
  const idxApp = liveBat.indexOf('start "" "C:\\Antigravity\\Antigravity.exe" --remote-debugging-port=0');
  const idxSetNode = liveBat.indexOf('set ELECTRON_RUN_AS_NODE=1');
  const idxDaemon = liveBat.indexOf('start "" /B "C:\\Antigravity\\Antigravity.exe" "C:\\agy-daddy\\bin\\agy-daddy.js" live');

  assert.ok(idxClear >= 0, 'live bat must clear ELECTRON_RUN_AS_NODE');
  assert.ok(idxProxy > idxClear);
  assert.ok(idxApp > idxProxy, 'Antigravity.exe --remote-debugging-port=0 must start after clearing ELECTRON_RUN_AS_NODE');
  assert.ok(idxSetNode > idxApp, 'set ELECTRON_RUN_AS_NODE=1 must come after starting Antigravity.exe');
  assert.ok(idxDaemon > idxSetNode, 'daemon start must come after set ELECTRON_RUN_AS_NODE=1');

  const launcherBat = generateWindowsLauncherBat({
    mode: 'launcher',
    launchApp: true,
    antigravityExe: 'C:\\Antigravity\\Antigravity.exe',
    binPath: 'C:\\agy-daddy\\bin\\agy-daddy.js'
  });
  assert.match(launcherBat, /set "ELECTRON_RUN_AS_NODE="/);
  assert.match(launcherBat, /rem Antigravity enhanced launch command: "C:\\Antigravity\\Antigravity\.exe" --remote-debugging-port=0/);
  assert.match(launcherBat, /set ELECTRON_RUN_AS_NODE=1/);
  assert.match(launcherBat, /start "" \/B "C:\\Antigravity\\Antigravity\.exe" "C:\\agy-daddy\\bin\\agy-daddy\.js" launcher --launch-app/);
});

test('launcher: launchAntigravityEnhanced (darwin/win32/linux + 已运行 focus) 与 openPluginSettings 均剔除 ELECTRON_RUN_AS_NODE', async () => {
  const dirtyEnv = {
    PATH: '/usr/bin:/bin',
    ELECTRON_RUN_AS_NODE: '1',
    Electron_Run_As_Node: '1'
  };

  for (const plat of ['darwin', 'win32', 'linux']) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `agy-launcher-${plat}-`));
    const spawnCalls = [];
    const spawnSyncCalls = [];
    let hostProc = { running: false, pid: null, hasDebugSwitch: false };

    const controller = createLauncherController({
      stateDir: tmp,
      platform: plat,
      env: dirtyEnv,
      appPath: plat === 'darwin'
        ? '/Applications/Antigravity.app'
        : (plat === 'win32' ? 'C:\\Antigravity\\Antigravity.exe' : '/opt/antigravity/antigravity'),
      plugins: [],
      trayBackend: new MemoryTrayBackend(),
      skipInject: true,
      disableWatchdog: true,
      inspectHostProcess: () => hostProc,
      spawnFn: (bin, args, opts) => {
        spawnCalls.push({ bin, args, opts });
        return { unref() {} };
      },
      spawnSyncFn: (bin, args, opts) => {
        spawnSyncCalls.push({ bin, args, opts });
        return { status: 0 };
      }
    });

    try {
      await controller.start();
      const daemon = controller.getDaemon();
      daemon.bus.registerHook('test.proxy', 'hostLaunchEnv', () => ({
        HTTP_PROXY: 'http://127.0.0.1:18766',
        ELECTRON_RUN_AS_NODE: '1'
      }));

      // 1. Not running -> launch
      const launchRes = await controller.launchAntigravityEnhanced();
      assert.equal(launchRes.ok, true);
      assert.equal(launchRes.action, 'launched');
      assert.equal(spawnCalls.length, 1);
      assertNoElectronRunAsNode(spawnCalls[0].opts.env, `${plat} launcher spawn env`);
      assert.equal(spawnCalls[0].opts.env.PATH, '/usr/bin:/bin');
      assert.equal(spawnCalls[0].opts.env.HTTP_PROXY, 'http://127.0.0.1:18766');

      if (plat === 'darwin') {
        // 2. Already running with debug switch -> open -a focus
        hostProc = { running: true, pid: 1234, hasDebugSwitch: true };
        const focusRes = await controller.launchAntigravityEnhanced();
        assert.equal(focusRes.ok, true);
        assert.equal(focusRes.action, 'focused-and-injected');
        assert.equal(spawnSyncCalls.length, 1);
        assert.equal(spawnSyncCalls[0].bin, 'open');
        assertNoElectronRunAsNode(spawnSyncCalls[0].opts.env, 'darwin launcher focus open env');

        // 3. openPluginSettings -> open -a focus
        daemon.injector.openSettingsPanel = async () => ({ ok: true, openedCount: 1 });
        const settingsRes = await controller.openPluginSettings();
        assert.equal(settingsRes.ok, true);
        assert.equal(settingsRes.via, 'cdp');
        assert.equal(spawnSyncCalls.length, 2);
        assert.equal(spawnSyncCalls[1].bin, 'open');
        assertNoElectronRunAsNode(spawnSyncCalls[1].opts.env, 'darwin openPluginSettings open env');
      }
    } finally {
      await controller.stop();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
});

test('AgyDaddyDaemon.collectHostLaunchSpec 过滤 hook 中的 ELECTRON_RUN_AS_NODE', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-spec-sanitize-'));
  const daemon = new AgyDaddyDaemon({
    stateDir: tmp,
    plugins: []
  });
  try {
    await daemon.start();
    daemon.bus.registerHook('test.hook', 'hostLaunchEnv', () => ({
      HTTP_PROXY: 'http://127.0.0.1:18766',
      ELECTRON_RUN_AS_NODE: '1',
      Electron_Run_As_Node: '1'
    }));
    const spec = await daemon.collectHostLaunchSpec('/Applications/Antigravity.app');
    assertNoElectronRunAsNode(spec.env, 'collectHostLaunchSpec spec.env');
    assert.equal(spec.env.HTTP_PROXY, 'http://127.0.0.1:18766');
    assert.equal(
      spec.macOpenArgs.some((arg) => String(arg).toUpperCase().includes('ELECTRON_RUN_AS_NODE')),
      false
    );
    assert.ok(spec.macOpenArgs.includes('HTTP_PROXY=http://127.0.0.1:18766'));
  } finally {
    await daemon.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
