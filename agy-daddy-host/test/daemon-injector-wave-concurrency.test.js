'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const {
  AgyDaddyDaemon,
  buildDependencyWaves
} = require('../src/core/daemon');
const {
  CdpInjector,
  runWithConcurrency
} = require('../src/core/injector');

const HOST_BUNDLE_PATH = path.resolve(__dirname, '../dist/host-renderer.js');

function createMockCdpWsClass({ rttMs = 2, onEvaluate = null } = {}) {
  let nextContextId = 100;
  return class MockCdpWebSocket extends EventEmitter {
    constructor(url) {
      super();
      this.url = url;
      this.readyState = 1;
      setTimeout(() => this.emit('open', {}), 1);
    }
    addEventListener(type, fn) {
      this.on(type, fn);
    }
    removeEventListener(type, fn) {
      this.off(type, fn);
    }
    send(raw) {
      const msg = JSON.parse(raw);
      const { id, method, params } = msg;
      setTimeout(() => {
        if (this.readyState !== 1) return;
        let result = {};
        if (method === 'Page.getFrameTree') {
          result = { frameTree: { frame: { id: 'main-frame-1' } } };
        } else if (method === 'Page.createIsolatedWorld') {
          result = { executionContextId: nextContextId++ };
        } else if (method === 'Runtime.evaluate') {
          const expr = String(params?.expression || '');
          if (onEvaluate) {
            const custom = onEvaluate(expr, params);
            if (custom !== undefined) {
              this.emit('message', { data: JSON.stringify({ id, result: custom }) });
              return;
            }
          }
          if (expr.includes('__AGYDaddyHost') && expr.includes('typeof')) {
            result = { result: { type: 'boolean', value: true } };
          } else {
            result = { result: { type: 'object', value: { ok: true } } };
          }
        }
        this.emit('message', { data: JSON.stringify({ id, result }) });
      }, rttMs);
    }
    close() {
      this.readyState = 3;
      this.emit('close', {});
    }
  };
}

function makeTempPlugin(rootDir, id, { provides = null, consumes = null, mainBody = null, rendererBody = null } = {}) {
  const dir = path.join(rootDir, id);
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  const manifest = {
    schemaVersion: 1,
    id,
    version: '1.0.0',
    world: 'isolated',
    main: './src/node.js',
    ...(rendererBody ? { renderer: './src/renderer.js' } : {}),
    ...(provides ? { provides: { services: provides } } : {}),
    ...(consumes ? { consumes } : {})
  };
  fs.writeFileSync(path.join(dir, 'agy-plugin.json'), JSON.stringify(manifest, null, 2), 'utf8');
  fs.writeFileSync(
    path.join(dir, 'src', 'node.js'),
    mainBody || 'module.exports = { activate() {}, deactivate() {} };\n',
    'utf8'
  );
  if (rendererBody) {
    fs.writeFileSync(path.join(dir, 'src', 'renderer.js'), rendererBody, 'utf8');
  }
  return {
    record: { id, trustLevel: 'T0', enabled: true, installPath: dir, grantedPermissions: [] },
    manifest
  };
}

test('buildDependencyWaves: 多层级拓扑波次分组与静态环兜底', () => {
  const entries = [
    { manifest: { id: 'p-e', consumes: { svcC: '*', svcD: '*' } } },
    { manifest: { id: 'p-c', provides: { services: { svcC: '1.0.0' } }, consumes: { svcA: '*' } } },
    { manifest: { id: 'p-d', provides: { services: { svcD: '1.0.0' } }, consumes: { svcB: '*' } } },
    { manifest: { id: 'p-a', provides: { services: { svcA: '1.0.0' } } } },
    { manifest: { id: 'p-b', provides: { services: { svcB: '1.0.0' } } } }
  ];

  const waves = buildDependencyWaves(entries);
  assert.equal(waves.length, 3);
  assert.deepEqual(waves[0].map((e) => e.manifest.id), ['p-a', 'p-b']);
  assert.deepEqual(waves[1].map((e) => e.manifest.id), ['p-c', 'p-d']);
  assert.deepEqual(waves[2].map((e) => e.manifest.id), ['p-e']);

  // 静态环不丢弃节点
  const cyclic = [
    { manifest: { id: 'cyc-1', provides: { services: { s1: '1.0' } }, consumes: { s2: '*' } } },
    { manifest: { id: 'cyc-2', provides: { services: { s2: '1.0' } }, consumes: { s1: '*' } } }
  ];
  const cycWaves = buildDependencyWaves(cyclic);
  assert.equal(cycWaves.length, 1);
  assert.deepEqual(cycWaves[0].map((e) => e.manifest.id), ['cyc-1', 'cyc-2']);
});

test('runWithConcurrency: 严格限制最大并发数并保持结果顺序', async () => {
  let active = 0;
  let maxActive = 0;
  const items = [0, 1, 2, 3, 4, 5, 6];
  const settled = await runWithConcurrency(items, 3, async (val) => {
    active++;
    maxActive = Math.max(maxActive, active);
    await new Promise((r) => setTimeout(r, 8));
    active--;
    if (val === 4) throw new Error('boom-4');
    return val * 10;
  });

  assert.ok(maxActive <= 3 && maxActive >= 2, `expected maxActive in [2,3], got ${maxActive}`);
  assert.equal(settled.length, items.length);
  assert.equal(settled[0].status, 'fulfilled');
  assert.equal(settled[0].value, 0);
  assert.equal(settled[4].status, 'rejected');
  assert.equal(settled[4].reason.message, 'boom-4');
  assert.equal(settled[6].value, 60);
});

test('Daemon _activateSortedLoadables: 跨波次严格串行等待、同波次并发且单插件失败隔离', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agyd-wave-daemon-'));
  const daemon = new AgyDaddyDaemon({
    stateDir: path.join(tmpRoot, 'state'),
    dataDir: path.join(tmpRoot, 'data'),
    pluginActivationConcurrency: 2,
    skipEnsureHost: true,
    skipAutoInject: true,
    enableTaskMonitor: false
  });

  try {
    const pA = makeTempPlugin(tmpRoot, 'wave.a', { provides: { svcA: '1.0.0' } });
    const pB = makeTempPlugin(tmpRoot, 'wave.b', { provides: { svcB: '1.0.0' } });
    const pC = makeTempPlugin(tmpRoot, 'wave.c', { provides: { svcC: '1.0.0' } });
    const pD = makeTempPlugin(tmpRoot, 'wave.d', { consumes: { svcA: '*' } });
    const pE = makeTempPlugin(tmpRoot, 'wave.e', { consumes: { svcB: '*' } });
    const sorted = [pA, pB, pC, pD, pE];

    const timeline = [];
    let activeNow = 0;
    let maxActive = 0;

    daemon.activatePlugin = async (record) => {
      activeNow++;
      maxActive = Math.max(maxActive, activeNow);
      timeline.push(`start:${record.id}`);
      await new Promise((r) => setTimeout(r, 15));
      activeNow--;
      if (record.id === 'wave.b') {
        const err = new Error('Permission denied for wave.b');
        err.code = 'PERMISSION_DENIED';
        throw err;
      }
      timeline.push(`done:${record.id}`);
      const entry = {
        id: record.id,
        record,
        manifest: sorted.find((s) => s.record.id === record.id).manifest
      };
      daemon.activePlugins.set(record.id, entry);
      return entry;
    };

    const res = await daemon._activateSortedLoadables(sorted, { retryTransient: false });
    assert.deepEqual(res.activated.sort(), ['wave.a', 'wave.c', 'wave.d', 'wave.e']);
    assert.equal(res.failed.length, 1);
    assert.equal(res.failed[0].id, 'wave.b');
    assert.ok(maxActive <= 2, `concurrency limit 2 exceeded: ${maxActive}`);

    // 跨波次先后顺序：wave 1 (d, e) 必须在 wave 0 (a, c) 全部完成后才开始
    const wave0DoneIdx = Math.max(timeline.indexOf('done:wave.a'), timeline.indexOf('done:wave.c'));
    const wave1StartIdx = Math.min(timeline.indexOf('start:wave.d'), timeline.indexOf('start:wave.e'));
    assert.ok(wave0DoneIdx >= 0 && wave1StartIdx > wave0DoneIdx, `timeline violated wave barrier: ${timeline.join(', ')}`);
  } finally {
    await daemon.stop().catch(() => {});
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('CdpInjector: 16 插件并发注入/重载隔离与并发 reinjectSession 连续触发稳定性压测', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agyd-wave-inj-'));
  try {
    const activePlugins = [];
    for (let i = 0; i < 16; i++) {
      const pDir = path.join(tmpRoot, `iso-${i}`);
      fs.mkdirSync(path.join(pDir, 'src'), { recursive: true });
      fs.writeFileSync(
        path.join(pDir, 'src', 'renderer.js'),
        i === 7
          ? 'module.exports = { mount() { throw new Error("mock-mount-fail"); } };\n'
          : 'module.exports = { mount() { return () => {}; } };\n',
        'utf8'
      );
      activePlugins.push({
        id: `test.iso-${i}`,
        record: { installPath: pDir },
        manifest: { id: `test.iso-${i}`, version: '1.0.0', renderer: './src/renderer.js' },
        trustPolicy: { world: 'isolated' },
        pluginToken: `tok-${i}`
      });
    }

    const WsCtor = createMockCdpWsClass({
      rttMs: 2,
      onEvaluate: (expr) => {
        if (expr.includes('mock-mount-fail')) {
          return { result: { type: 'object', value: { ok: false, error: 'mock-mount-fail' } } };
        }
        return undefined;
      }
    });

    const injector = new CdpInjector({
      WebSocket: WsCtor,
      hostBundlePath: HOST_BUNDLE_PATH,
      bridgePort: 0,
      injectConcurrency: 6
    });

    const target = {
      id: 'target-stress-1',
      url: 'https://127.0.0.1:51410/app',
      webSocketDebuggerUrl: 'ws://127.0.0.1:51410/devtools/page/1'
    };

    const attRes = await injector.attachTarget(target, activePlugins);
    assert.equal(attRes.pluginsInjected, 15);
    assert.equal(attRes.errors.length, 1);
    assert.equal(attRes.errors[0].pluginId, 'test.iso-7');

    const session = injector.sessions.get(target.id);
    assert.equal(session.mountedPlugins.size, 15);
    assert.equal(session.mountErrors.size, 1);

    // 连续并发触发多次 reinjectSession，验证重入锁与最终一致性
    let reinjectCount = 0;
    injector.on('reinjected', () => {
      reinjectCount++;
    });

    await Promise.all([
      injector.reinjectSession(session),
      injector.reinjectSession(session),
      injector.reinjectSession(session)
    ]);
    assert.equal(reinjectCount, 1);
    assert.equal(session.reinjectInFlight, false);
    assert.equal(session.mountedPlugins.size, 15);

    // 连续串行压测 5 轮 reinjectSession
    for (let round = 0; round < 5; round++) {
      await injector.reinjectSession(session);
      assert.equal(session.mountedPlugins.size, 15);
      assert.equal(session.mountErrors.size, 1);
    }
    assert.equal(reinjectCount, 6);

    // 模拟 CDP 在 reinjectSession 进行中断连，应安全退出且不抛未捕获异常
    const inflight = injector.reinjectSession(session);
    session.closed = true;
    await inflight;
    assert.equal(session.reinjectInFlight, false);

    await injector.detachSession(target.id);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
