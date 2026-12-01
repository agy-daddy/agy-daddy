'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const { DynamicBridgeServer } = require('../src/core/bridge');
const {
  safeWriteJsonSync,
  safeWriteJsonAsync,
  safeReadJsonSync,
  PluginDataStore
} = require('../src/core/storage');
const {
  loopbackRequest,
  createRpcTransport,
  destroyRpcAgents
} = require('../src/core/rpc');
const {
  resolveActiveCdpTarget,
  readAntigravityVersion,
  readAntigravityVersionAsync,
  clearAntigravityVersionCache,
  inspectAntigravityHostProcessAsync,
  fetchHttpJsonLoopback,
  destroyCdpAgents
} = require('../src/core/cdp');
const {
  DEFAULT_INTERVAL_MS,
  STEADY_INTERVAL_MS,
  createLiveWatchdog
} = require('../src/core/live-watchdog');
const { HostHealth } = require('../src/core/health-snapshot');
const { FourRealmBus } = require('../src/core/bus');
const {
  readConversationSummariesDb,
  clearConversationSummariesDbCache
} = require('../src/core/workspace-org/session-org-core');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function httpRequestRaw(port, options) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, ...options }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8')
        });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

test('P1-4 bridge.js OPTIONS preflight sets Access-Control-Max-Age: 86400', async () => {
  const bridge = new DynamicBridgeServer({ origin: '*' });
  const { port } = await bridge.start(0);
  try {
    const res = await httpRequestRaw(port, {
      method: 'OPTIONS',
      path: '/host/health',
      headers: { Origin: 'https://127.0.0.1:42000' }
    });
    assert.equal(res.statusCode, 204);
    assert.equal(res.headers['access-control-max-age'], '86400');
    assert.equal(res.headers['access-control-allow-methods'], 'POST');
    assert.match(res.headers['access-control-allow-headers'] || '', /X-AGY-Host-Token/);
  } finally {
    await bridge.stop();
  }
});

test('P0-4 storage.js safeWriteJsonAsync + safeWriteJsonSync(skipVerify) + PluginDataStore.writeJsonAsync', async () => {
  const tmpDir = makeTempDir('agy-storage-test-');
  try {
    // 1. safeWriteJsonAsync default indent and compact indent:0 without readFile roundtrips
    const targetPath = path.join(tmpDir, 'nested', 'data.json');
    let readCount = 0;
    const spiedFsp = {
      mkdir: (...args) => fs.promises.mkdir(...args),
      stat: (...args) => fs.promises.stat(...args),
      writeFile: (...args) => fs.promises.writeFile(...args),
      rename: (...args) => fs.promises.rename(...args),
      unlink: (...args) => fs.promises.unlink(...args),
      readFile: (...args) => {
        readCount += 1;
        return fs.promises.readFile(...args);
      }
    };

    const res = await safeWriteJsonAsync(targetPath, { a: 1, b: [2, 3] }, {
      fsPromises: spiedFsp,
      indent: 0,
      validate: (d) => d && d.a === 1
    });
    assert.equal(res.ok, true);
    assert.equal(readCount, 0, 'safeWriteJsonAsync must not perform redundant readFile roundtrips');
    const raw = fs.readFileSync(targetPath, 'utf8');
    assert.equal(raw, '{"a":1,"b":[2,3]}\n');

    // Validation failure should fail in pre_verify without mutating target
    const badRes = await safeWriteJsonAsync(targetPath, { a: 999 }, {
      validate: (d) => d && d.a === 1
    });
    assert.equal(badRes.ok, false);
    assert.equal(badRes.phase, 'pre_verify');
    assert.deepEqual(safeReadJsonSync(targetPath).data, { a: 1, b: [2, 3] });

    // 2. safeWriteJsonSync with skipVerify: true skips readFileSync roundtrips
    const syncPath = path.join(tmpDir, 'sync.json');
    let syncReadCount = 0;
    const spiedFs = {
      mkdirSync: (...args) => fs.mkdirSync(...args),
      existsSync: (...args) => fs.existsSync(...args),
      statSync: (...args) => fs.statSync(...args),
      writeFileSync: (...args) => fs.writeFileSync(...args),
      renameSync: (...args) => fs.renameSync(...args),
      unlinkSync: (...args) => fs.unlinkSync(...args),
      readFileSync: (...args) => {
        syncReadCount += 1;
        return fs.readFileSync(...args);
      }
    };
    const syncRes = safeWriteJsonSync(syncPath, { ok: true }, {
      fs: spiedFs,
      indent: 0,
      skipVerify: true
    });
    assert.equal(syncRes.ok, true);
    assert.equal(syncReadCount, 0, 'safeWriteJsonSync(skipVerify:true) should skip readFileSync');
    assert.equal(fs.readFileSync(syncPath, 'utf8'), '{"ok":true}\n');

    // 3. PluginDataStore.writeJsonAsync serializes concurrent writes per file cleanly
    const store = new PluginDataStore('test.plugin', { dir: path.join(tmpDir, 'plugin-data') });
    const writes = [];
    for (let i = 1; i <= 12; i++) {
      writes.push(store.writeJsonAsync('ledger.json', { seq: i, items: Array.from({ length: i }, (_, k) => k) }, { indent: 0 }));
    }
    const results = await Promise.all(writes);
    assert.equal(results.every((r) => r.ok), true);
    const finalDoc = store.readJson('ledger.json', null);
    assert.equal(finalDoc.ok, true);
    assert.equal(finalDoc.data.seq, 12);

    // Ensure a failing write does not poison subsequent queued writes
    const [failedWrite, recoveredWrite] = await Promise.all([
      store.writeJsonAsync('ledger.json', { bad: true }, { validate: () => false }),
      store.writeJsonAsync('ledger.json', { seq: 13 }, { indent: 0 })
    ]);
    assert.equal(failedWrite.ok, false);
    assert.equal(recoveredWrite.ok, true);
    assert.equal(store.readJson('ledger.json').data.seq, 13);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('P1-1 rpc.js Buffer.concat multi-byte UTF-8, Keep-Alive reuse, and ensureCreds deduplication', async () => {
  // 1. Multi-byte UTF-8 split across chunks + Keep-Alive socket reuse
  let connectionCount = 0;
  const server = http.createServer((req, res) => {
    const payload = Buffer.from(JSON.stringify({ greeting: '你好世界🚀Antigravity' }), 'utf8');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    // Split right in the middle of a multi-byte UTF-8 sequence
    res.write(payload.subarray(0, 14));
    setTimeout(() => {
      res.end(payload.subarray(14));
    }, 5);
  });
  server.on('connection', () => { connectionCount += 1; });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try {
    const r1 = await loopbackRequest(`http://127.0.0.1:${port}/test`, { ping: 1 }, 'tok', 5000);
    const r2 = await loopbackRequest(`http://127.0.0.1:${port}/test`, { ping: 2 }, 'tok', 5000);
    assert.deepEqual(JSON.parse(r1), { greeting: '你好世界🚀Antigravity' });
    assert.deepEqual(JSON.parse(r2), { greeting: '你好世界🚀Antigravity' });
    assert.equal(connectionCount, 1, 'Keep-Alive agent should reuse a single TCP connection');
  } finally {
    destroyRpcAgents();
    await new Promise((resolve) => server.close(resolve));
  }

  // 2. Deduplicate concurrent ensureCreds calls on cold start and on concurrent 401 refresh
  let resolveCount = 0;
  let currentToken = 'tok-1';
  let firstCallFailedCount = 0;

  const transport = createRpcTransport({
    async resolveCredentials() {
      resolveCount += 1;
      const callNum = resolveCount;
      await new Promise((r) => setTimeout(r, 25));
      currentToken = `tok-${callNum}`;
      return { origin: 'http://127.0.0.1:9999', csrfToken: currentToken, source: 'mock' };
    },
    async request(_url, body, token) {
      if (body?.triggerAuthFail && token === 'tok-1') {
        firstCallFailedCount += 1;
        throw new Error('HTTP 401: expired');
      }
      return JSON.stringify({ ok: true, token, id: body?.id });
    }
  });

  // Cold-start stampede: 8 concurrent calls -> 1 resolveCredentials call
  const coldResults = await Promise.all(
    Array.from({ length: 8 }, (_, idx) => transport.call('Ping', { id: idx }))
  );
  assert.equal(resolveCount, 1, 'Concurrent cold-start calls should share one inflightCredsPromise');
  assert.equal(coldResults.every((r) => r.token === 'tok-1'), true);

  // Concurrent 401 refresh stampede: 6 concurrent failures -> only 1 refresh call
  const refreshResults = await Promise.all(
    Array.from({ length: 6 }, (_, idx) => transport.call('Ping', { id: idx, triggerAuthFail: true }))
  );
  assert.equal(firstCallFailedCount, 6);
  assert.equal(resolveCount, 2, 'Concurrent 401 retries should deduplicate credential refresh to 1 call');
  assert.equal(refreshResults.every((r) => r.token === 'tok-2'), true);

  transport.destroy();
});

test('P0-3 cdp.js DevToolsActivePort skips lsof, falls back to async lsof when unreachable, caches plutil, and async ps', async () => {
  const tmpDir = makeTempDir('agy-cdp-test-');
  try {
    // 1. resolveActiveCdpTarget skips lsof when DevToolsActivePort port is reachable
    const portDir = path.join(tmpDir, 'Antigravity');
    fs.mkdirSync(portDir, { recursive: true });
    fs.writeFileSync(path.join(portDir, 'DevToolsActivePort'), '9222\n/devtools/browser/abc\n', 'utf8');

    let lsofCalls = 0;
    const mockExecFile = (cmd, _args, _opts, cb) => {
      if (cmd === 'lsof') {
        lsofCalls += 1;
        cb(null, 'Antigravity 123 user 10u IPv4 0x0 0t0 TCP 127.0.0.1:9333 (LISTEN)\n');
        return;
      }
      cb(new Error('unexpected command'));
    };

    const page = { id: 'p1', type: 'page', url: 'https://127.0.0.1:42000/index.html', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/page/1' };
    const hitRes = await resolveActiveCdpTarget({
      platform: 'darwin',
      env: { APPDATA: tmpDir },
      execFile: mockExecFile,
      fetchJson: async (port) => (port === 9222 ? [page] : Promise.reject(new Error('nope')))
    });
    assert.equal(hitRes.port, 9222);
    assert.equal(hitRes.targets.length, 1);
    assert.equal(lsofCalls, 0, 'lsof must NOT be spawned when DevToolsActivePort responds');

    // 2. Falls back to async lsof when DevToolsActivePort port is unreachable
    const page2 = { id: 'p2', type: 'page', url: 'https://127.0.0.1:42000/index.html', webSocketDebuggerUrl: 'ws://127.0.0.1:9333/page/2' };
    const fallbackRes = await resolveActiveCdpTarget({
      platform: 'darwin',
      env: { APPDATA: tmpDir },
      execFile: mockExecFile,
      fetchJson: async (port) => (port === 9333 ? [page2] : Promise.reject(new Error('ECONNREFUSED')))
    });
    assert.equal(fallbackRes.port, 9333);
    assert.equal(fallbackRes.targets.length, 1);
    assert.equal(lsofCalls, 1, 'lsof should be invoked once when DevToolsActivePort fails');

    // 3. readAntigravityVersion caches by (plistPath, mtimeMs, size)
    clearAntigravityVersionCache();
    const appDir = path.join(tmpDir, 'Antigravity.app');
    const plistPath = path.join(appDir, 'Contents', 'Info.plist');
    fs.mkdirSync(path.dirname(plistPath), { recursive: true });
    fs.writeFileSync(plistPath, '<plist>v1</plist>', 'utf8');

    let plutilCalls = 0;
    let fakeVersion = '2.35.0';
    const fakePlutilSync = () => {
      plutilCalls += 1;
      return `${fakeVersion}\n`;
    };
    const v1 = readAntigravityVersion({ platform: 'darwin', appPath: appDir, execFileSync: fakePlutilSync });
    const v2 = readAntigravityVersion({ platform: 'darwin', appPath: appDir, execFileSync: fakePlutilSync });
    const v3 = await readAntigravityVersionAsync({ platform: 'darwin', appPath: appDir, execFileSync: fakePlutilSync });
    assert.equal(v1, '2.35.0');
    assert.equal(v2, '2.35.0');
    assert.equal(v3, '2.35.0');
    assert.equal(plutilCalls, 1, 'plutil should only be called once while Info.plist is unchanged');

    // Touch / rewrite plist with different size -> cache invalidated
    fakeVersion = '2.36.0';
    fs.writeFileSync(plistPath, '<plist>v2-updated-content</plist>', 'utf8');
    const v4 = readAntigravityVersion({ platform: 'darwin', appPath: appDir, execFileSync: fakePlutilSync });
    assert.equal(v4, '2.36.0');
    assert.equal(plutilCalls, 2);

    // 4. inspectAntigravityHostProcessAsync uses execFile asynchronously
    const proc = await inspectAntigravityHostProcessAsync({
      platform: 'darwin',
      appPath: appDir,
      execFile: (cmd, _args, _opts, cb) => {
        if (cmd === 'ps') {
          cb(null, ` 4242 01:23 "${appDir}/Contents/MacOS/Antigravity" --remote-debugging-port=0\n`);
          return;
        }
        cb(null, '2.36.0\n');
      }
    });
    assert.equal(proc.running, true);
    assert.equal(proc.pid, 4242);
    assert.equal(proc.hasDebugSwitch, true);
    assert.equal(proc.version, '2.36.0');

    // 5. fetchHttpJsonLoopback uses shared Keep-Alive agent cleanly
    let cdpConns = 0;
    const cdpServer = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([page]));
    });
    cdpServer.on('connection', () => { cdpConns += 1; });
    await new Promise((resolve) => cdpServer.listen(0, '127.0.0.1', resolve));
    const cdpPort = cdpServer.address().port;
    try {
      const list1 = await fetchHttpJsonLoopback(cdpPort, '/json/list', 2000);
      const list2 = await fetchHttpJsonLoopback(cdpPort, '/json/list', 2000);
      assert.equal(list1.length, 1);
      assert.equal(list2.length, 1);
      assert.equal(cdpConns, 1, 'fetchHttpJsonLoopback should reuse Keep-Alive connection');
    } finally {
      destroyCdpAgents();
      await new Promise((resolve) => cdpServer.close(resolve));
    }
  } finally {
    clearAntigravityVersionCache();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('P0-3 live-watchdog.js steady state skips inspect, probes only known port, consolidates snapshot, and adapts cadence', async () => {
  const sessions = new Map();
  let inspectCalls = 0;
  let snapshotCalls = 0;
  let refreshProbeCalls = 0;
  const resolveCalls = [];
  let hostAlive = true;
  let portReachable = true;

  const target = {
    id: 'target-1',
    type: 'page',
    url: 'https://127.0.0.1:42000/app',
    webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/target-1'
  };

  const health = {
    host: { version: '2.35.0' },
    history: { lastInjectedVersion: '2.35.0', upgradeEvents: [] },
    fault: { active: false, code: null },
    observe(h) { this.host = h; },
    recordInjection() {},
    recordInjectedVersion() {},
    sessions: () => Array.from(sessions.values()),
    snapshot() {
      snapshotCalls += 1;
      return { ok: true };
    }
  };

  const daemon = {
    running: true,
    health,
    activePlugins: new Map(),
    injector: {
      sessions,
      lastCdpPort: null,
      async attachTarget(t) {
        sessions.set(t.id, { target: t, closed: false });
        return { pluginsInjected: 1, errors: [] };
      },
      async refreshHealthProbes(targets) {
        refreshProbeCalls += 1;
        assert.equal(targets.length, 1);
      },
      async disposeAll() {
        sessions.clear();
      }
    }
  };

  const watchdog = createLiveWatchdog(daemon, {
    silent: true,
    platform: 'darwin',
    isPidAlive: (pid) => pid === 7777 && hostAlive,
    inspectHostProcess: () => {
      inspectCalls += 1;
      if (!hostAlive) {
        return { running: false, pid: null, version: '2.35.0', hasDebugSwitch: false, elapsedSec: null };
      }
      return { running: true, pid: 7777, version: '2.35.0', hasDebugSwitch: true, elapsedSec: 120 };
    },
    resolveCdpTarget: async (opts) => {
      resolveCalls.push(opts);
      if (!portReachable) {
        return { port: null, reachable: false, targets: [] };
      }
      return { port: 9222, reachable: true, targets: [target] };
    }
  });

  // Init runs 1 inspect
  watchdog.init();
  assert.equal(inspectCalls, 1);

  // Tick 1 (cold start, no sessions yet): full inspect + full discovery, attaches session, 1 snapshot
  snapshotCalls = 0;
  const t1 = await watchdog.tick();
  assert.equal(t1.action, 'synced');
  assert.equal(t1.injectedCount, 1);
  assert.equal(inspectCalls, 2);
  assert.equal(snapshotCalls, 1, 'tick() must call health.snapshot() once per tick');
  assert.equal(refreshProbeCalls, 1);
  assert.equal(watchdog.getState().currentIntervalMs, STEADY_INTERVAL_MS, 'healthy synced tick should back off to 8000ms');

  // Tick 2 (steady state): MUST skip inspectHostProcess and probe ONLY known port with allowLsof: false
  snapshotCalls = 0;
  const t2 = await watchdog.tick();
  assert.equal(t2.action, 'synced');
  assert.equal(t2.injectedCount, 0);
  assert.equal(inspectCalls, 2, 'Steady-state tick must NOT spawn ps/plutil (inspectHostProcess)');
  assert.deepEqual(resolveCalls[1].ports, [9222]);
  assert.equal(resolveCalls[1].allowLsof, false);
  assert.equal(snapshotCalls, 1, 'Steady-state tick must call health.snapshot() only once');
  assert.equal(refreshProbeCalls, 2, 'Steady-state tick must still invoke refreshHealthProbes');
  assert.equal(watchdog.getState().currentIntervalMs, STEADY_INTERVAL_MS);

  // Tick 3 (known port becomes unreachable): falls back to full inspect + discovery and returns to 2000ms cadence
  portReachable = false;
  snapshotCalls = 0;
  const t3 = await watchdog.tick();
  assert.equal(t3.action, 'waiting-cdp');
  assert.equal(inspectCalls, 3, 'Unreachable steady port must fall back to full inspect');
  assert.equal(snapshotCalls, 1);
  assert.equal(watchdog.getState().currentIntervalMs, DEFAULT_INTERVAL_MS, 'Non-synced tick must immediately return to 2000ms cadence');

  // Explicit intervalMs option must NOT back off
  const fixedWatchdog = createLiveWatchdog(daemon, {
    silent: true,
    intervalMs: 123,
    platform: 'darwin',
    isPidAlive: () => true,
    inspectHostProcess: () => ({ running: true, pid: 7777, version: '2.35.0', hasDebugSwitch: true, elapsedSec: 120 }),
    resolveCdpTarget: async () => ({ port: 9222, reachable: true, targets: [target] })
  });
  portReachable = true;
  await fixedWatchdog.tick();
  assert.equal(fixedWatchdog.getState().currentIntervalMs, 123);
});

test('P0-3 health-snapshot.js caches readHostRelaunch by mtimeMs + size', () => {
  const tmpDir = makeTempDir('agy-health-test-');
  try {
    const relaunchPath = path.join(tmpDir, 'last-host-relaunch.json');
    const rec1 = { at: '2026-11-30T10:00:00.000Z', status: 'succeeded', reason: null, blockedBy: null };
    fs.writeFileSync(relaunchPath, JSON.stringify(rec1), 'utf8');

    let readCalls = 0;
    const health = new HostHealth({
      stateDir: tmpDir,
      readHostRelaunch: (dir) => {
        readCalls += 1;
        return JSON.parse(fs.readFileSync(path.join(dir, 'last-host-relaunch.json'), 'utf8'));
      }
    });

    const s1 = health.snapshot();
    const s2 = health.snapshot();
    const s3 = health.snapshot();
    assert.equal(s1.antigravity.lastRelaunch.at, rec1.at);
    assert.equal(s2.antigravity.lastRelaunch.at, rec1.at);
    assert.equal(s3.antigravity.lastRelaunch.at, rec1.at);
    assert.equal(readCalls, 1, 'Unchanged last-host-relaunch.json should only be read once');

    // Update file (different size/mtime) -> cache invalidates and re-reads
    const rec2 = { at: '2026-11-30T10:05:00.000Z', status: 'failed', reason: 'TIMEOUT_ERROR', blockedBy: null };
    fs.writeFileSync(relaunchPath, JSON.stringify(rec2, null, 2), 'utf8');
    const s4 = health.snapshot();
    assert.equal(s4.antigravity.lastRelaunch.at, rec2.at);
    assert.equal(s4.antigravity.lastRelaunch.status, 'failed');
    assert.equal(readCalls, 2);

    // Delete file -> cache detects ENOENT and stops reading
    fs.unlinkSync(relaunchPath);
    const s5 = health.snapshot();
    assert.equal(s5.antigravity.lastRelaunch.at, null);
    assert.equal(readCalls, 2);

    health.dispose();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('P1-2 bus.js trustedClone skips redundant JSON clone while preserving default safety and version semantics', async () => {
  const bus = new FourRealmBus();

  // Default emitEvent / setState / callService still deep-clone and reject circular payloads
  const circular = {};
  circular.self = circular;
  assert.throws(() => bus.emitEvent('p1', 'topic:a', circular), /serialization failed/);
  assert.throws(() => bus.setState('p1', 'state:a', circular), /serialization failed/);

  // trustedClone: true skips JSON roundtrip (passes object reference directly)
  const trustedPayload = { nested: { x: 42 } };
  let receivedEvent = null;
  bus.onEvent('p2', 'topic:trusted', (p) => { receivedEvent = p; });
  bus.emitEvent('p1', 'topic:trusted', trustedPayload, { trustedClone: true });
  assert.equal(receivedEvent, trustedPayload, 'trustedClone emitEvent should skip JSON clone');

  const trustedState = { status: 'ready' };
  const st1 = bus.setState('p1', 'state:trusted', trustedState, { trustedClone: true });
  assert.equal(st1.value, trustedState, 'trustedClone setState should skip JSON clone');
  assert.equal(st1.version, 1);

  // Default setState always increments version even with identical value
  const st2 = bus.setState('p1', 'state:trusted', { status: 'ready' }, { trustedClone: true });
  assert.equal(st2.version, 2);

  // Optional dedupe: true skips version increment when value is unchanged
  const st3 = bus.setState('p1', 'state:trusted', { status: 'ready' }, { trustedClone: true, dedupe: true });
  assert.equal(st3.version, 2);

  // callService with trustedClone skips JSON clone for args and result
  const trustedArg = { k: 'v' };
  const trustedRes = { done: true };
  let receivedArg = null;
  bus.provideService('p1', 'svc:fast', {
    run(arg) {
      receivedArg = arg;
      return trustedRes;
    }
  });
  const callRes = await bus.callService('svc:fast', 'run', [trustedArg], { trustedClone: true });
  assert.equal(receivedArg, trustedArg);
  assert.equal(callRes.value, trustedRes);

  // Default callService still deep-clones args and result
  const copyArg = { k: 'v' };
  const defaultRes = await bus.callService('svc:fast', 'run', [copyArg]);
  assert.notEqual(receivedArg, copyArg);
  assert.notEqual(defaultRes.value, trustedRes);
});

test('P2-2 session-org-core.js readConversationSummariesDb caches by db + wal mtimeMs & size', () => {
  const tmpDir = makeTempDir('agy-sqlite-cache-test-');
  try {
    clearConversationSummariesDbCache();
    const dbPath = path.join(tmpDir, 'conversations.sqlite');
    const walPath = `${dbPath}-wal`;
    fs.writeFileSync(dbPath, 'sqlite-dummy-v1', 'utf8');

    let openCount = 0;
    let fakeRows = [{ conversation_id: 'c1', title: 'First' }];

    class MockDatabaseSync {
      constructor() {
        openCount += 1;
      }
      prepare() {
        return { all: () => fakeRows };
      }
      close() {}
    }

    // 1st read: cache miss -> opens DB
    const r1 = readConversationSummariesDb(dbPath, { DatabaseSync: MockDatabaseSync });
    assert.deepEqual(r1, fakeRows);
    assert.equal(openCount, 1);

    // 2nd & 3rd reads with unchanged db + no wal: cache hit -> 0 DB opens
    const r2 = readConversationSummariesDb(dbPath, { DatabaseSync: MockDatabaseSync });
    const r3 = readConversationSummariesDb(dbPath, { DatabaseSync: MockDatabaseSync });
    assert.equal(r2, r1);
    assert.equal(r3, r1);
    assert.equal(openCount, 1, 'Unchanged SQLite file must hit cache without reopening DatabaseSync');

    // WAL file created/modified -> cache invalidated -> re-queries
    fakeRows = [{ conversation_id: 'c1', title: 'Updated via WAL' }];
    fs.writeFileSync(walPath, 'wal-frame-1', 'utf8');
    const r4 = readConversationSummariesDb(dbPath, { DatabaseSync: MockDatabaseSync });
    assert.deepEqual(r4, fakeRows);
    assert.equal(openCount, 2, 'WAL modification must invalidate SQLite summary cache');

    // Unchanged with WAL present -> cache hit again
    const r5 = readConversationSummariesDb(dbPath, { DatabaseSync: MockDatabaseSync });
    assert.equal(r5, r4);
    assert.equal(openCount, 2);

    // Main DB file modified -> cache invalidated
    fakeRows = [{ conversation_id: 'c2', title: 'Checkpointed' }];
    fs.writeFileSync(dbPath, 'sqlite-dummy-v2-longer', 'utf8');
    const r6 = readConversationSummariesDb(dbPath, { DatabaseSync: MockDatabaseSync });
    assert.deepEqual(r6, fakeRows);
    assert.equal(openCount, 3);
  } finally {
    clearConversationSummariesDbCache();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
