'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { EventEmitter } = require('node:events');

const {
  compileSwiftBinaryAsync,
  _getInFlightCompileCount
} = require('../src/core/swift-compile');
const {
  NativeOverlayBackend,
  OverlayManager,
  ensureMacOverlayAppBundleAsync,
  OVERLAY_PERMISSION
} = require('../src/core/overlay-manager');
const {
  NativeTrayBackend,
  TrayManager,
  ensureMacTrayAppBundleAsync
} = require('../src/core/tray-manager');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createFakeChild() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdin = { destroyed: false, write() {}, end() {} };
  child.killed = false;
  child.killSignals = [];
  child.kill = (sig = 'SIGTERM') => {
    child.killed = true;
    child.killSignals.push(sig);
    queueMicrotask(() => child.emit('close', null, sig));
    return true;
  };
  child.unref = () => {};
  return child;
}

test('compileSwiftBinaryAsync: 并发触发去重、原子落盘与缓存命中', async () => {
  const dir = makeTempDir('agy-swift-dedup-');
  try {
    const swiftSrc = path.join(dir, 'test.swift');
    fs.writeFileSync(swiftSrc, '// swift\n', 'utf8');
    const stateDir = path.join(dir, 'state');

    let spawnCount = 0;
    let pendingChild = null;
    let pendingTmp = null;
    const spawnFn = (bin, args) => {
      spawnCount += 1;
      assert.match(String(bin), /swiftc/);
      const outIdx = args.indexOf('-o');
      pendingTmp = args[outIdx + 1];
      fs.writeFileSync(pendingTmp, 'fake-macho-binary', 'utf8');
      pendingChild = createFakeChild();
      return pendingChild;
    };

    const p1 = ensureMacOverlayAppBundleAsync({ stateDir, swiftSrc, spawnFn });
    const p2 = ensureMacOverlayAppBundleAsync({ stateDir, swiftSrc, spawnFn });

    assert.equal(spawnCount, 1, 'concurrent calls must share one swiftc spawn');
    assert.equal(_getInFlightCompileCount(), 1);

    pendingChild.emit('close', 0, null);
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(r1.ok, true);
    assert.equal(r1.compiled, true);
    assert.equal(r2.ok, true);
    assert.equal(fs.existsSync(r1.exePath), true);
    assert.equal(fs.existsSync(pendingTmp), false, 'temp binary must be atomically renamed');
    assert.equal(_getInFlightCompileCount(), 0);

    // Cache hit should not spawn swiftc again
    const r3 = await ensureMacOverlayAppBundleAsync({ stateDir, swiftSrc, spawnFn });
    assert.equal(r3.compiled, false);
    assert.equal(spawnCount, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ensureMacTrayAppBundleAsync: 并发去重与缓存命中', async () => {
  const dir = makeTempDir('agy-tray-async-');
  try {
    const swiftSrc = path.join(dir, 'tray.swift');
    fs.writeFileSync(swiftSrc, '// tray\n', 'utf8');
    const appPath = path.join(dir, 'Agy-Daddy Launcher.app');
    const stateDir = path.join(dir, 'state');

    let swiftcCount = 0;
    let pendingChild = null;
    const spawnFn = (bin, args) => {
      if (String(bin).includes('codesign') || String(bin).includes('lsregister')) {
        const tool = createFakeChild();
        queueMicrotask(() => tool.emit('close', 0, null));
        return tool;
      }
      swiftcCount += 1;
      const outIdx = args.indexOf('-o');
      fs.writeFileSync(args[outIdx + 1], 'fake-tray-binary', 'utf8');
      pendingChild = createFakeChild();
      return pendingChild;
    };

    const p1 = ensureMacTrayAppBundleAsync({ bundlePathOverride: appPath, stateDir, swiftSrc, skipRegister: true, spawnFn });
    const p2 = ensureMacTrayAppBundleAsync({ bundlePathOverride: appPath, stateDir, swiftSrc, skipRegister: true, spawnFn });
    assert.equal(swiftcCount, 1);

    pendingChild.emit('close', 0, null);
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.ok(fs.existsSync(r1.exePath));

    const r3 = await ensureMacTrayAppBundleAsync({ bundlePathOverride: appPath, stateDir, swiftSrc, skipRegister: true, spawnFn });
    assert.equal(r3.compiled, false);
    assert.equal(swiftcCount, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Unix domain socket (.sock) IPC is macOS/POSIX-only; Windows net.Server.listen requires \\.\pipe\ paths.
test('NativeOverlayBackend + OverlayManager: 编译期间不阻塞并在就绪后自动拉起与重放状态', { skip: process.platform === 'win32' }, async () => {
  const dir = makeTempDir('agy-ovl-replay-');
  let manager = null;
  try {
    const swiftSrc = path.join(dir, 'overlay.swift');
    fs.writeFileSync(swiftSrc, '// overlay\n', 'utf8');
    const stateDir = path.join(dir, 'state');

    let swiftcChild = null;
    const receivedCmds = [];
    let appLaunched = false;

    const spawnFn = (bin, args) => {
      if (String(bin).includes('codesign') || String(bin).includes('lsregister')) {
        const tool = createFakeChild();
        queueMicrotask(() => tool.emit('close', 0, null));
        return tool;
      }
      if (String(bin).includes('swiftc')) {
        const outIdx = args.indexOf('-o');
        fs.writeFileSync(args[outIdx + 1], 'fake-overlay-exe', 'utf8');
        swiftcChild = createFakeChild();
        return swiftcChild;
      }
      // Launching compiled AgyDaddyOverlay binary
      appLaunched = true;
      const sockIdx = args.indexOf('--socket');
      const socketPath = args[sockIdx + 1];
      const client = net.createConnection(socketPath, () => {
        client.write(`${JSON.stringify({ type: 'ready', pid: 42424, workArea: { x: 0, y: 0, width: 1440, height: 900 } })}\n`);
      });
      let buf = '';
      client.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        const lines = buf.split('\n');
        buf = lines.pop();
        for (const line of lines) {
          if (line.trim()) receivedCmds.push(JSON.parse(line));
        }
      });
      const proc = createFakeChild();
      proc.on('close', () => { try { client.destroy(); } catch {} });
      return proc;
    };

    const backend = new NativeOverlayBackend({
      platform: 'darwin',
      stateDir,
      swiftSrc,
      spawnFn
    });
    manager = new OverlayManager({ backend, stateDir, minUpdateIntervalMs: 1 });

    // Create visible window while swiftc is not yet finished
    const win = await manager.createWindow('agy-daddy.pet', { id: 'pet', bounds: { x: 10, y: 10, width: 120, height: 120 }, visible: true }, {
      permissions: [OVERLAY_PERMISSION]
    });
    await win.setScene({ sceneId: 'orb', viewBox: { width: 160, height: 160 }, hitBox: { x: 20, y: 20, width: 100, height: 100 } });
    await win.updateState({ animState: 'thinking', speedFactor: 1.5 });

    assert.equal(appLaunched, false, 'should not launch before swiftc completes');
    assert.ok(swiftcChild, 'swiftc should be running in background');

    // Finish swiftc compilation
    swiftcChild.emit('close', 0, null);

    // Wait briefly for socket ready + replay
    const deadline = Date.now() + 2000;
    while (receivedCmds.length < 3 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 20));
    }

    assert.equal(appLaunched, true);
    assert.ok(receivedCmds.some((c) => c.type === 'upsert-window' && c.windowId === 'agy-daddy.pet:pet'));
    assert.ok(receivedCmds.some((c) => c.type === 'set-scene' && c.scene?.sceneId === 'orb'));
    assert.ok(receivedCmds.some((c) => c.type === 'update-state' && c.state?.animState === 'thinking'));
  } finally {
    if (manager) await manager.dispose();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Unix domain socket (.sock) IPC is macOS/POSIX-only; Windows net.Server.listen requires \\.\pipe\ paths.
test('NativeTrayBackend + TrayManager: 编译期间不阻塞并在就绪后自动拉起与同步菜单', { skip: process.platform === 'win32' }, async () => {
  const dir = makeTempDir('agy-tray-replay-');
  let tray = null;
  try {
    const swiftSrc = path.join(dir, 'tray.swift');
    fs.writeFileSync(swiftSrc, '// tray\n', 'utf8');
    const stateDir = path.join(dir, 'state');
    const bundlePathOverride = path.join(dir, 'Agy-Daddy Launcher.app');

    let swiftcChild = null;
    let openCalled = false;
    const receivedMenus = [];

    const spawnFn = (bin, args) => {
      if (String(bin).includes('codesign') || String(bin).includes('lsregister')) {
        const tool = createFakeChild();
        queueMicrotask(() => tool.emit('close', 0, null));
        return tool;
      }
      if (String(bin).includes('swiftc')) {
        const outIdx = args.indexOf('-o');
        fs.writeFileSync(args[outIdx + 1], 'fake-tray-exe', 'utf8');
        swiftcChild = createFakeChild();
        return swiftcChild;
      }
      if (String(bin).includes('open')) {
        openCalled = true;
        const sockIdx = args.indexOf('--socket');
        const socketPath = args[sockIdx + 1];
        const client = net.createConnection(socketPath, () => {
          client.write(`${JSON.stringify({ type: 'ready', pid: 52525 })}\n`);
        });
        let buf = '';
        client.on('data', (chunk) => {
          buf += chunk.toString('utf8');
          const lines = buf.split('\n');
          buf = lines.pop();
          for (const line of lines) {
            if (line.trim()) receivedMenus.push(JSON.parse(line));
          }
        });
        const proc = createFakeChild();
        return proc;
      }
      return createFakeChild();
    };

    const backend = new NativeTrayBackend({
      platform: 'darwin',
      stateDir,
      swiftSrc,
      bundlePathOverride,
      spawnFn
    });
    tray = new TrayManager({ backend, stateDir });
    const startRes = await tray.start();
    assert.equal(startRes.ok, true);
    assert.equal(startRes.compiling, true);
    assert.equal(openCalled, false);
    assert.ok(swiftcChild);

    swiftcChild.emit('close', 0, null);
    const deadline = Date.now() + 2000;
    while (receivedMenus.length < 1 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 20));
    }

    assert.equal(openCalled, true);
    assert.ok(receivedMenus.some((m) => m.type === 'update-menu' && Array.isArray(m.items)));
  } finally {
    if (tray) await tray.dispose();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('编译失败降级与 stop()/dispose() 中止在途 swiftc 并清理临时文件', async () => {
  const dir = makeTempDir('agy-swift-fail-abort-');
  try {
    const swiftSrc = path.join(dir, 'fail.swift');
    fs.writeFileSync(swiftSrc, '// bad swift\n', 'utf8');
    const stateDir = path.join(dir, 'state');

    // 1. Compile failure emits error and cleans tmp file
    const errors = [];
    let failTmpPath = null;
    const failSpawn = (bin, args) => {
      const child = createFakeChild();
      const outIdx = args.indexOf('-o');
      failTmpPath = args[outIdx + 1];
      fs.writeFileSync(failTmpPath, 'partial', 'utf8');
      queueMicrotask(() => {
        child.stderr.emit('data', Buffer.from('error: syntax error'));
        child.emit('close', 1, null);
      });
      return child;
    };

    const failBackend = new NativeOverlayBackend({ platform: 'darwin', stateDir, swiftSrc, spawnFn: failSpawn });
    failBackend.onError((err) => errors.push(err));
    const startRes = await failBackend.start();
    assert.equal(startRes.compiling, true);

    const deadline = Date.now() + 1500;
    while (errors.length === 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.equal(errors.length, 1);
    assert.match(errors[0].message, /Failed to compile/);
    assert.equal(failBackend.started, false);
    assert.equal(fs.existsSync(failTmpPath), false, 'failed compile must clean up tmp binary');

    // 2. stop() aborts in-flight swiftc and cleans up tmp file
    let abortChild = null;
    let abortTmpPath = null;
    let launchedAfterStop = false;
    const abortSpawn = (bin, args) => {
      if (String(bin).includes('swiftc')) {
        const outIdx = args.indexOf('-o');
        abortTmpPath = args[outIdx + 1];
        fs.writeFileSync(abortTmpPath, 'in-progress', 'utf8');
        abortChild = createFakeChild();
        return abortChild;
      }
      launchedAfterStop = true;
      return createFakeChild();
    };

    const abortBackend = new NativeOverlayBackend({ platform: 'darwin', stateDir, swiftSrc, spawnFn: abortSpawn });
    await abortBackend.start();
    assert.ok(abortChild);
    assert.equal(fs.existsSync(abortTmpPath), true);

    await abortBackend.stop();
    assert.equal(abortChild.killed, true, 'stop() must kill in-flight swiftc child');
    assert.equal(fs.existsSync(abortTmpPath), false, 'stop() must remove tmp binary');
    assert.equal(launchedAfterStop, false);
    assert.equal(_getInFlightCompileCount(), 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('compileSwiftBinaryAsync: 多调用方共享编译时仅在全部中止后才杀死子进程', async () => {
  const dir = makeTempDir('agy-swift-multi-abort-');
  try {
    const swiftSrc = path.join(dir, 'shared.swift');
    fs.writeFileSync(swiftSrc, '// shared\n', 'utf8');
    const exePath = path.join(dir, 'SharedBin');

    let child = null;
    const spawnFn = (bin, args) => {
      const outIdx = args.indexOf('-o');
      fs.writeFileSync(args[outIdx + 1], 'ok', 'utf8');
      child = createFakeChild();
      return child;
    };

    const ac1 = new AbortController();
    const ac2 = new AbortController();
    const p1 = compileSwiftBinaryAsync({ swiftSrc, exePath, spawnFn, signal: ac1.signal });
    const p2 = compileSwiftBinaryAsync({ swiftSrc, exePath, spawnFn, signal: ac2.signal });

    ac1.abort();
    await assert.rejects(p1, { code: 'ABORT_ERR' });
    assert.equal(child.killed, false, 'should not kill swiftc while another waiter is active');

    child.emit('close', 0, null);
    const res2 = await p2;
    assert.equal(res2.compiled, true);
    assert.equal(fs.existsSync(exePath), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('NativeTrayBackend + TrayManager: 异步编译/拉起失败后同步重置 TrayManager.started 并可在下次 setVisible(true) 恢复重试', { skip: process.platform === 'win32' }, async () => {
  const dir = makeTempDir('agy-tray-recover-');
  let tray = null;
  try {
    const swiftSrc = path.join(dir, 'tray.swift');
    fs.writeFileSync(swiftSrc, '// tray\n', 'utf8');
    const stateDir = path.join(dir, 'state');
    const bundlePathOverride = path.join(dir, 'Agy-Daddy Launcher.app');

    let shouldFailOpen = true;
    let openCalls = 0;
    const receivedMenus = [];

    const spawnFn = (bin, args) => {
      if (String(bin).includes('codesign') || String(bin).includes('lsregister')) {
        const tool = createFakeChild();
        queueMicrotask(() => tool.emit('close', 0, null));
        return tool;
      }
      if (String(bin).includes('swiftc')) {
        const outIdx = args.indexOf('-o');
        fs.writeFileSync(args[outIdx + 1], 'fake-tray-exe', 'utf8');
        const tool = createFakeChild();
        queueMicrotask(() => tool.emit('close', 0, null));
        return tool;
      }
      if (String(bin).includes('open')) {
        openCalls++;
        const proc = createFakeChild();
        if (shouldFailOpen) {
          queueMicrotask(() => {
            proc.stderr.emit('data', Buffer.from('LSOpenURLsWithRole() failed with error -10810'));
            proc.emit('exit', 1, null);
          });
          return proc;
        }
        const sockIdx = args.indexOf('--socket');
        const socketPath = args[sockIdx + 1];
        const client = net.createConnection(socketPath, () => {
          client.write(`${JSON.stringify({ type: 'ready', pid: 62626 })}\n`);
        });
        let buf = '';
        client.on('data', (chunk) => {
          buf += chunk.toString('utf8');
          const lines = buf.split('\n');
          buf = lines.pop();
          for (const line of lines) {
            if (line.trim()) receivedMenus.push(JSON.parse(line));
          }
        });
        return proc;
      }
      return createFakeChild();
    };

    const backend = new NativeTrayBackend({
      platform: 'darwin',
      stateDir,
      swiftSrc,
      bundlePathOverride,
      spawnFn
    });
    tray = new TrayManager({ backend, stateDir });

    const firstRes = await tray.setVisible(true, { forceStart: true });
    assert.equal(firstRes.ok, true);

    const failDeadline = Date.now() + 2000;
    while (!tray.lastError && Date.now() < failDeadline) {
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.equal(openCalls, 1);
    assert.ok(tray.lastError);
    assert.match(tray.lastError.message, /LSOpenURLsWithRole/);
    assert.equal(backend.started, false);
    assert.equal(tray.started, false, 'TrayManager.started must reset to false when async launch fails');

    // Clear failure and retry via setVisible(true)
    shouldFailOpen = false;
    const retryRes = await tray.setVisible(true, { forceStart: true });
    assert.equal(retryRes.ok, true);

    const okDeadline = Date.now() + 2000;
    while (receivedMenus.length < 1 && Date.now() < okDeadline) {
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.equal(openCalls, 2);
    assert.equal(tray.started, true);
    assert.equal(backend.started, true);
    assert.equal(tray.lastError, null);
  } finally {
    if (tray) await tray.dispose();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
