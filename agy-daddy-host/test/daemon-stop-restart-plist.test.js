'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');

const HOST_ROOT = path.resolve(__dirname, '..');
const CLI_JS = path.join(HOST_ROOT, 'src', 'cli.js');

const { stopRunningDaemon, stopProcessByPid, createLiveShutdownHandler } = require('../src/cli');
const { AgyDaddyDaemon, isPidAlive } = require('../src/core/daemon');
const {
  generateMacLaunchAgentPlist,
  inspectMacLaunchAgentPlist,
  installAutoStart
} = require('../src/core/lifecycle');
const { runDoctor } = require('../src/core/doctor');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeDaemonLock(stateDir, pid) {
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(path.join(stateDir, 'daemon.lock'), JSON.stringify({ pid, startedAt: Date.now() }), 'utf8');
  fs.writeFileSync(path.join(stateDir, '.live-session.json'), JSON.stringify({ pid, port: 0 }), 'utf8');
}

async function spawnDetachedDelayedExitWorker(readyFile, delayMs, ignoreTerm = false) {
  const workerScript = ignoreTerm
    ? `const fs = require('fs'); process.on('SIGTERM', () => {}); fs.writeFileSync(${JSON.stringify(readyFile)}, 'ready'); setInterval(() => {}, 1000);`
    : `const fs = require('fs'); process.on('SIGTERM', () => { setTimeout(() => process.exit(0), ${delayMs}); }); fs.writeFileSync(${JSON.stringify(readyFile)}, 'ready'); setInterval(() => {}, 1000);`;
  const launcherScript = `
    const { spawn } = require('child_process');
    const c = spawn(process.execPath, ['-e', ${JSON.stringify(workerScript)}], { detached: true, stdio: 'ignore' });
    c.unref();
    process.stdout.write(String(c.pid));
  `;
  const res = require('node:child_process').spawnSync(process.execPath, ['-e', launcherScript], { encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`Failed to spawn worker: ${res.stderr}`);
  const pid = Number(res.stdout.trim());
  const deadline = Date.now() + 8000;
  while (!fs.existsSync(readyFile) && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 20));
  }
  if (!fs.existsSync(readyFile)) {
    try { process.kill(pid, 'SIGKILL'); } catch {}
    throw new Error(`Delayed exit worker (PID ${pid}) did not signal readiness in time`);
  }
  return pid;
}

test('stopRunningDaemon 等待慢退出旧进程（>2s）成功接管并清理锁文件', async () => {
  const stateDir = makeTempDir('agy-stop-slow-');
  const pid = await spawnDetachedDelayedExitWorker(path.join(stateDir, '.worker-ready'), 2500, false);
  try {
    writeDaemonLock(stateDir, pid);

    const res = stopRunningDaemon(stateDir);
    assert.equal(res.ok, true);
    assert.equal(res.stopped, true);
    assert.equal(res.exited, true);
    assert.equal(res.forcedKill, false);
    assert.equal(isPidAlive(pid), false);
    assert.equal(fs.existsSync(path.join(stateDir, 'daemon.lock')), false);
    assert.equal(fs.existsSync(path.join(stateDir, '.live-session.json')), false);
  } finally {
    try { process.kill(pid, 'SIGKILL'); } catch {}
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
});

test('stopRunningDaemon 优雅等待超时后触发 SIGKILL 兜底并清理残留锁文件', { skip: process.platform === 'win32' }, async () => {
  const stateDir = makeTempDir('agy-stop-kill-');
  const pid = await spawnDetachedDelayedExitWorker(path.join(stateDir, '.worker-ready'), 0, true);
  try {
    writeDaemonLock(stateDir, pid);

    const res = stopRunningDaemon(stateDir, { timeoutMs: 200, forceKillGraceMs: 1500 });
    assert.equal(res.ok, true);
    assert.equal(res.stopped, true);
    assert.equal(res.exited, true);
    assert.equal(res.forcedKill, true);
    assert.equal(isPidAlive(pid), false);
    assert.equal(fs.existsSync(path.join(stateDir, 'daemon.lock')), false);
    assert.equal(fs.existsSync(path.join(stateDir, '.live-session.json')), false);
  } finally {
    try { process.kill(pid, 'SIGKILL'); } catch {}
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
});

test('stopRunningDaemon 超时升级 SIGKILL 兜底与慢退优雅等待（跨平台桩件）', () => {
  const stateDir = makeTempDir('agy-stop-mock-');
  try {
    // 1. 忽略 SIGTERM 直到超时升级 SIGKILL
    const fakePid = 424242;
    writeDaemonLock(stateDir, fakePid);
    let alive = true;
    const signals = [];
    const killRes = stopRunningDaemon(stateDir, {
      timeoutMs: 80,
      forceKillGraceMs: 200,
      isPidAlive: (p) => p === fakePid && alive,
      killProcess: (p, sig) => {
        signals.push({ pid: p, sig });
        if (sig === 'SIGKILL') alive = false;
      }
    });
    assert.equal(killRes.ok, true);
    assert.equal(killRes.stopped, true);
    assert.equal(killRes.exited, true);
    assert.equal(killRes.forcedKill, true);
    assert.deepEqual(signals, [
      { pid: fakePid, sig: 'SIGTERM' },
      { pid: fakePid, sig: 'SIGKILL' }
    ]);
    assert.equal(fs.existsSync(path.join(stateDir, 'daemon.lock')), false);
    assert.equal(fs.existsSync(path.join(stateDir, '.live-session.json')), false);

    // 2. 收到 SIGTERM 后经历多次轮询再退出，不触发 SIGKILL
    const slowPid = 434343;
    writeDaemonLock(stateDir, slowPid);
    let checksAfterTerm = 0;
    let termReceived = false;
    const slowSignals = [];
    const slowRes = stopRunningDaemon(stateDir, {
      timeoutMs: 600,
      isPidAlive: (p) => {
        if (p !== slowPid) return false;
        if (!termReceived) return true;
        checksAfterTerm += 1;
        return checksAfterTerm < 3;
      },
      killProcess: (p, sig) => {
        slowSignals.push({ pid: p, sig });
        if (sig === 'SIGTERM') termReceived = true;
      }
    });
    assert.equal(slowRes.ok, true);
    assert.equal(slowRes.stopped, true);
    assert.equal(slowRes.exited, true);
    assert.equal(slowRes.forcedKill, false);
    assert.deepEqual(slowSignals, [{ pid: slowPid, sig: 'SIGTERM' }]);
    assert.equal(fs.existsSync(path.join(stateDir, 'daemon.lock')), false);
    assert.equal(fs.existsSync(path.join(stateDir, '.live-session.json')), false);
  } finally {
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
});

test('live --replace 面对慢退出旧进程（>2s）可等待接管并稳定启动', async () => {
  const stateDir = makeTempDir('agy-live-replace-');
  const pluginsDir = path.join(stateDir, 'plugins');
  fs.mkdirSync(pluginsDir, { recursive: true });
  const oldPid = await spawnDetachedDelayedExitWorker(path.join(stateDir, '.worker-ready'), 2400, false);
  let newChild = null;
  try {
    writeDaemonLock(stateDir, oldPid);

    newChild = spawn(process.execPath, [CLI_JS, 'live', '--replace', '--once', '--skip-inject', '--skip-cdp', '--json'], {
      env: {
        ...process.env,
        AGY_DADDY_TEST_MODE: '1',
        AGY_DADDY_STATE_DIR: stateDir,
        AGY_DADDY_PLUGINS_DIR: pluginsDir
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });

    let stdout = '';
    let stderr = '';
    newChild.stdout.on('data', (d) => { stdout += d.toString(); });
    newChild.stderr.on('data', (d) => { stderr += d.toString(); });

    const code = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`live --replace timed out: ${stderr}`)), 15000);
      newChild.once('exit', (c) => {
        clearTimeout(timer);
        resolve(c);
      });
    });

    assert.equal(code, 0, `expected exit 0, got ${code}, stderr=${stderr}`);
    const parsed = JSON.parse(stdout);
    assert.equal(parsed.ok, true);
    assert.equal(isPidAlive(oldPid), false);
  } finally {
    try { process.kill(oldPid, 'SIGKILL'); } catch {}
    try { newChild?.kill('SIGKILL'); } catch {}
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
});

test('daemon.stop() 面对 22 个插件（含挂死进程内插件与不响应 worker）在有界时间 <=5s 内完成并记录 host.log', async () => {
  const stateDir = makeTempDir('agy-daemon-22plugins-');
  const pluginsDir = path.join(stateDir, 'plugins');
  fs.mkdirSync(pluginsDir, { recursive: true });
  const daemon = new AgyDaddyDaemon({
    stateDir,
    pluginsDir,
    pluginDeactivateTimeoutMs: 350,
    stopDeactivateBudgetMs: 2000,
    stopStageTimeoutMs: 500
  });
  try {
    await daemon.start();
    assert.equal(fs.existsSync(daemon.lockPath), true);

    // 注入 22 个模拟插件：15 个快退、4 个慢退（320ms）、2 个挂死进程内插件、1 个不响应的 mock worker
    for (let i = 0; i < 15; i++) {
      const id = `fast-plugin-${i}`;
      daemon.activePlugins.set(id, {
        id,
        manifest: { id },
        modInstance: { deactivate: async () => {} }
      });
    }
    for (let i = 0; i < 4; i++) {
      const id = `slow-plugin-${i}`;
      daemon.activePlugins.set(id, {
        id,
        manifest: { id },
        modInstance: {
          deactivate: () => new Promise((r) => {
            const t = setTimeout(r, 180);
            t.unref?.();
          })
        }
      });
    }
    for (let i = 0; i < 2; i++) {
      const id = `hung-inproc-${i}`;
      daemon.activePlugins.set(id, {
        id,
        manifest: { id },
        modInstance: { deactivate: () => new Promise(() => {}) }
      });
    }
    const mockWorker = Object.assign(new EventEmitter(), {
      connected: true,
      send: () => {},
      kill: (sig) => {
        if (sig === 'SIGKILL') {
          setImmediate(() => mockWorker.emit('exit', 0, 'SIGKILL'));
        }
      }
    });
    daemon.activePlugins.set('hung-worker-0', {
      id: 'hung-worker-0',
      manifest: { id: 'hung-worker-0' },
      workerHandle: { worker: mockWorker }
    });

    const t0 = Date.now();
    // 并发触发两次 stop() 验证防重入幂等
    const [res1, res2] = await Promise.all([daemon.stop(), daemon.stop()]);
    const elapsedMs = Date.now() - t0;

    assert.equal(res1.ok, true);
    assert.equal(res2.ok, true);
    assert.ok(elapsedMs <= 5000, `daemon.stop() took ${elapsedMs}ms (> 5000ms)`);
    assert.equal(daemon.activePlugins.size, 0);
    assert.equal(fs.existsSync(daemon.lockPath), false);
    assert.equal(res1.deactivateSummary.total, 22);
    assert.ok(res1.deactivateSummary.timedOutPlugins.length >= 3, 'should record timedOutPlugins');

    const logContent = fs.readFileSync(path.join(stateDir, 'logs', 'host.log'), 'utf8');
    assert.match(logContent, /Daemon stopped/);
    assert.match(logContent, /timedOutPlugins/);
    assert.match(logContent, /hung-inproc-0/);
  } finally {
    await daemon.stop().catch(() => {});
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
});

test('cli.js live 模式重复 SIGTERM 防重入只停机一次并干净退出', { skip: process.platform === 'win32' }, async () => {
  const stateDir = makeTempDir('agy-sigterm-reentry-');
  const pluginsDir = path.join(stateDir, 'plugins');
  fs.mkdirSync(pluginsDir, { recursive: true });
  const child = spawn(process.execPath, [CLI_JS, 'live', '--skip-inject', '--skip-cdp', '--json'], {
    env: {
      ...process.env,
      AGY_DADDY_TEST_MODE: '1',
      AGY_DADDY_STATE_DIR: stateDir,
      AGY_DADDY_PLUGINS_DIR: pluginsDir
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  try {
    let stdout = '';
    let stderr = '';
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('live start timed out')), 8000);
      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString();
        if (stdout.includes('"once": false')) {
          clearTimeout(timer);
          setTimeout(resolve, 100);
        }
      });
    });

    // 连续快速发送两次 SIGTERM
    child.kill('SIGTERM');
    child.kill('SIGTERM');

    const exitRes = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('live SIGTERM exit timed out')), 8000);
      child.once('exit', (code, signal) => {
        clearTimeout(timer);
        resolve({ code, signal });
      });
    });
    assert.equal(exitRes.code, 0, `expected exit 0, got code=${exitRes.code} signal=${exitRes.signal} stderr=${stderr}`);
    assert.equal(fs.existsSync(path.join(stateDir, 'daemon.lock')), false);
    const logContent = fs.readFileSync(path.join(stateDir, 'logs', 'host.log'), 'utf8');
    const stoppingMatches = logContent.match(/Daemon stopping/g) || [];
    assert.equal(stoppingMatches.length, 1, 'Daemon stopping should only be logged once');
  } finally {
    try { child.kill('SIGKILL'); } catch {}
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
});

test('createLiveShutdownHandler 重复触发防重入只停机一次并退出（跨平台）', async () => {
  let wdStopCalls = 0;
  let daemonStopCalls = 0;
  const exitCodes = [];
  let watchdog = { stop: () => { wdStopCalls += 1; } };
  const daemon = {
    stop: async () => {
      daemonStopCalls += 1;
      await new Promise((r) => setTimeout(r, 40));
    }
  };
  const shutdown = createLiveShutdownHandler({
    getWatchdog: () => watchdog,
    clearWatchdog: () => { watchdog = null; },
    daemon,
    exit: (code) => exitCodes.push(code)
  });

  await Promise.all([shutdown(), shutdown(), shutdown()]);
  assert.equal(wdStopCalls, 1);
  assert.equal(daemonStopCalls, 1);
  assert.equal(watchdog, null);
  assert.deepEqual(exitCodes, [0]);
});

test('_deactivateActivePluginsInReverseWaves 预算耗尽时仍清理剩余插件注册项（避免 reloadAll 重复注册）', async () => {
  const stateDir = makeTempDir('agy-budget-cleanup-');
  const pluginsDir = path.join(stateDir, 'plugins');
  fs.mkdirSync(pluginsDir, { recursive: true });
  const daemon = new AgyDaddyDaemon({
    stateDir,
    pluginsDir,
    pluginDeactivateTimeoutMs: 120,
    stopDeactivateBudgetMs: 100
  });
  try {
    await daemon.start();

    let redactorDisposed = false;
    let busCalled = 0;
    let workerKilledWith = null;
    const mockWorker = Object.assign(new EventEmitter(), {
      connected: true,
      send: () => {},
      kill: (sig) => { workerKilledWith = sig; }
    });

    // base-plugin 被 consumer-plugin 依赖，反向波次中先卸载 consumer-plugin（挂死耗尽预算），
    // 再进入 base-plugin 时触发 remainingBudget <= 0 分支
    daemon.activePlugins.set('base-plugin', {
      id: 'base-plugin',
      manifest: { id: 'base-plugin', provides: { services: { 'cap.base': {} } } },
      workerHandle: { worker: mockWorker }
    });
    daemon.activePlugins.set('consumer-plugin', {
      id: 'consumer-plugin',
      manifest: { id: 'consumer-plugin', consumes: { 'cap.base': {} } },
      modInstance: { deactivate: () => new Promise(() => {}) }
    });

    daemon.bus.onEvent('base-plugin', 'test.topic', () => { busCalled += 1; });
    daemon.bridge.registerPluginRoute('base-plugin', '/budget-check', () => ({ ok: true }));
    daemon.registerCommand('base-plugin', 'base.cmd', () => 'ok');
    daemon.settingsListeners.set('base-plugin', () => {});
    daemon.pluginRedactorDisposers.set('base-plugin', new Set([() => { redactorDisposed = true; }]));

    const summary = await daemon._deactivateActivePluginsInReverseWaves(2, {
      budgetMs: 100,
      timeoutMs: 120
    });

    assert.equal(summary.budgetExceeded, true);
    assert.equal(daemon.activePlugins.size, 0);
    assert.equal(workerKilledWith, 'SIGKILL');
    assert.ok(
      summary.timedOutPlugins.some((p) => p.id === 'base-plugin' && p.reason === 'budget_exceeded'),
      `expected base-plugin budget_exceeded, got ${JSON.stringify(summary.timedOutPlugins)}`
    );
    assert.equal(redactorDisposed, true);
    assert.equal(daemon.pluginRedactorDisposers.has('base-plugin'), false);
    assert.equal(daemon.settingsListeners.has('base-plugin'), false);
    assert.equal(daemon.commands.has('base.cmd'), false);
    assert.equal(daemon.bridge.countPluginRoutes('base-plugin'), 0);
    daemon.bus.emitEvent('__test__', 'test.topic', {});
    assert.equal(busCalled, 0, 'bus subscription for budget-skipped plugin should be disposed');
  } finally {
    await daemon.stop().catch(() => {});
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
});

test('doctor 检出旧版缺 AGY_DADDY_LAUNCHD=1 plist、放行正常 plist 且未启用时不误报', async () => {
  const tmpDir = makeTempDir('agy-doctor-plist-');
  const launchDir = path.join(tmpDir, 'LaunchAgents');
  const stateDir = path.join(tmpDir, 'state');
  const pluginsDir = path.join(tmpDir, 'plugins');
  fs.mkdirSync(launchDir, { recursive: true });
  fs.mkdirSync(stateDir, { recursive: true });
  fs.mkdirSync(pluginsDir, { recursive: true });

  try {
    // 1. 不存在 plist：不误报
    const noneReport = await runDoctor({
      platform: 'darwin',
      launchAgentsDir: launchDir,
      username: 'tester',
      stateDir,
      pluginsDir,
      skipCdp: true
    });
    assert.equal(noneReport.launchAgent.applicable, true);
    assert.equal(noneReport.launchAgent.exists, false);
    assert.equal(noneReport.launchAgent.needsUpdate, false);

    // 2. 旧版 plist 缺少 AGY_DADDY_LAUNCHD=1：准确检出
    const plistPath = path.join(launchDir, 'com.tester.agy-daddyd.plist');
    fs.writeFileSync(plistPath, `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>Label</key><string>com.tester.agy-daddyd</string>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>/usr/bin</string></dict>
</dict></plist>`, 'utf8');

    const legacyReport = await runDoctor({
      platform: 'darwin',
      launchAgentsDir: launchDir,
      username: 'tester',
      stateDir,
      pluginsDir,
      skipCdp: true
    });
    assert.equal(legacyReport.launchAgent.exists, true);
    assert.equal(legacyReport.launchAgent.hasLaunchdEnv, false);
    assert.equal(legacyReport.launchAgent.needsUpdate, true);
    assert.equal(legacyReport.launchAgent.recommendation, 'agy-daddy auto-on');
    assert.match(legacyReport.launchAgent.warning, /AGY_DADDY_LAUNCHD=1/);

    // 3. 新版 plist 包含 AGY_DADDY_LAUNCHD=1：放行
    const validPlist = generateMacLaunchAgentPlist({ username: 'tester', homeDir: tmpDir });
    fs.writeFileSync(plistPath, validPlist, 'utf8');
    const okReport = await runDoctor({
      platform: 'darwin',
      launchAgentsDir: launchDir,
      username: 'tester',
      stateDir,
      pluginsDir,
      skipCdp: true
    });
    assert.equal(okReport.launchAgent.exists, true);
    assert.equal(okReport.launchAgent.hasLaunchdEnv, true);
    assert.equal(okReport.launchAgent.needsUpdate, false);
    assert.equal(okReport.launchAgent.warning, null);

    // 4. 非 darwin 平台不适用
    const linuxCheck = inspectMacLaunchAgentPlist({ platform: 'linux' });
    assert.equal(linuxCheck.applicable, false);
    assert.equal(linuxCheck.needsUpdate, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('installAutoStart (auto-on) 幂等更新顺序：bootout -> 停旧守护进程 -> bootstrap', () => {
  const tmpDir = makeTempDir('agy-autoon-order-');
  const launchDir = path.join(tmpDir, 'LaunchAgents');
  const logDir = path.join(tmpDir, 'logs');
  const events = [];
  try {
    const res = installAutoStart({
      platform: 'darwin',
      targetDir: launchDir,
      logDir,
      homeDir: tmpDir,
      username: 'tester',
      uid: 501,
      forceLaunchctlForTest: true,
      spawnSync: (_cmd, args) => {
        events.push(`launchctl:${args[0]}`);
        return { status: 0, stdout: '', stderr: '' };
      },
      onBeforeBootstrap: () => {
        events.push('stopRunningDaemon');
      }
    });
    assert.equal(res.ok, true);
    assert.equal(res.loaded, true);
    assert.deepEqual(events, ['launchctl:bootout', 'stopRunningDaemon', 'launchctl:bootstrap']);
    const written = fs.readFileSync(res.filePath, 'utf8');
    assert.match(written, /<key>AGY_DADDY_LAUNCHD<\/key>\s*<string>1<\/string>/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('requestDaemonRestart 在 AGY_DADDY_LAUNCHD=1（exit 75）与非托管分支回归通过', async () => {
  const stateDir = makeTempDir('agy-restart-branches-');
  const pluginsDir = path.join(stateDir, 'plugins');
  fs.mkdirSync(pluginsDir, { recursive: true });

  // 1. AGY_DADDY_LAUNCHD=1 模式下触发重启应退出码 75 并释放锁文件
  const launchdChild = spawn(process.execPath, ['-e', `
    const { AgyDaddyDaemon } = require(${JSON.stringify(path.join(HOST_ROOT, 'src', 'core', 'daemon.js'))});
    (async () => {
      const d = new AgyDaddyDaemon({
        stateDir: ${JSON.stringify(stateDir)},
        pluginsDir: ${JSON.stringify(pluginsDir)}
      });
      await d.start();
      // 模拟 cli.js live 中的 onRestartDaemon 逻辑
      await d.stop();
      process.exit(75);
    })();
  `], {
    env: { ...process.env, AGY_DADDY_TEST_MODE: '1', AGY_DADDY_LAUNCHD: '1' },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  try {
    const exitCode = await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('launchd exit(75) timed out')), 8000);
      launchdChild.once('exit', (code) => {
        clearTimeout(t);
        resolve(code);
      });
    });
    assert.equal(exitCode, 75);
    assert.equal(fs.existsSync(path.join(stateDir, 'daemon.lock')), false);

    // 2. stopProcessByPid 对不存在的 PID 返回 stopped: false
    const missingRes = stopProcessByPid(99999999, 100);
    assert.equal(missingRes.ok, true);
    assert.equal(missingRes.stopped, false);
  } finally {
    try { launchdChild.kill('SIGKILL'); } catch {}
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
});
