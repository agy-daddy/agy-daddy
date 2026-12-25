'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { execFileSync, spawnSync } = require('node:child_process');

const { AgyDaddyDaemon } = require('../src/core/daemon');
const {
  installPlugin,
  grantPluginPermissions,
  readInstalledIndex,
  writeInstalledIndex
} = require('../src/core/installer');
const { evaluateTrustPolicy } = require('../src/contracts/manifest-validator');
const { createHostRuntime } = require('../src/renderer/host-runtime');
const { loadAnchorsRegistry } = require('../src/core/anchors');
const { createMockDocument } = require('../sdk/mock-harness');

async function waitFor(predicate, timeoutMs = 3000, intervalMs = 20) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

async function postHost(port, hostToken, route, body = {}) {
  const resp = await fetch(`http://127.0.0.1:${port}${route}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-AGY-Host-Token': hostToken
    },
    body: JSON.stringify(body)
  });
  return { status: resp.status, data: await resp.json() };
}

function createVmContext(mockDoc) {
  class MockCustomEvent {
    constructor(type, init = {}) { this.type = type; this.detail = init.detail; }
  }
  class MockMutationObserver {
    observe() {}
    disconnect() {}
  }
  const timers = new Set();
  const ctx = vm.createContext({
    document: mockDoc,
    location: { href: 'https://127.0.0.1:51410/conv-1' },
    CustomEvent: MockCustomEvent,
    MutationObserver: MockMutationObserver,
    fetch: globalThis.fetch,
    URL,
    console,
    Math,
    Date,
    setTimeout(fn, ms, ...a) { const id = setTimeout(fn, ms, ...a); timers.add(id); return id; },
    clearTimeout(id) { timers.delete(id); clearTimeout(id); },
    setInterval(fn, ms, ...a) { const id = setInterval(fn, ms, ...a); timers.add(id); return id; },
    clearInterval(id) { timers.delete(id); clearInterval(id); }
  });
  ctx.window = ctx;
  ctx.globalThis = ctx;
  ctx.self = ctx;
  ctx.__clearTimers = () => { for (const id of timers) { clearTimeout(id); clearInterval(id); } timers.clear(); };
  return ctx;
}

async function createLocalCdpHarness() {
  const mockDoc = createMockDocument();
  const mainCtx = createVmContext(mockDoc);
  const isoContexts = new Map();
  let nextIsoId = 2;

  const httpServer = http.createServer((req, res) => {
    const port = httpServer.address().port;
    if (req.url === '/json/list') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([
        {
          id: 'target-main',
          type: 'page',
          url: 'https://127.0.0.1:51410/conv-1',
          webSocketDebuggerUrl: `ws://127.0.0.1:${port}/cdp`
        }
      ]));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((r) => httpServer.listen(0, '127.0.0.1', r));
  const cdpPort = httpServer.address().port;

  class MockCdpWebSocket extends EventEmitter {
    constructor() {
      super();
      queueMicrotask(() => this.emit('open'));
    }
    addEventListener(type, fn) { this.on(type, fn); }
    removeEventListener(type, fn) { this.off(type, fn); }
    async send(raw) {
      const msg = JSON.parse(raw);
      const emitMsg = (obj) => this.emit('message', { data: JSON.stringify(obj) });
      if (msg.method === 'Page.getFrameTree') {
        emitMsg({ id: msg.id, result: { frameTree: { frame: { id: 'frame-main' } } } });
      } else if (msg.method === 'Page.createIsolatedWorld') {
        const ctxId = nextIsoId++;
        isoContexts.set(ctxId, createVmContext(mockDoc));
        emitMsg({ id: msg.id, result: { executionContextId: ctxId } });
      } else if (msg.method === 'Runtime.evaluate') {
        const ctx = typeof msg.params?.contextId === 'number'
          ? isoContexts.get(msg.params.contextId)
          : mainCtx;
        try {
          let val = vm.runInContext(msg.params.expression, ctx);
          if (msg.params.awaitPromise !== false && val && typeof val.then === 'function') {
            val = await val;
          }
          const safe = val === undefined ? undefined : JSON.parse(JSON.stringify(val));
          emitMsg({ id: msg.id, result: { result: { value: safe } } });
        } catch (err) {
          emitMsg({ id: msg.id, result: { exceptionDetails: { text: err?.message || String(err) } } });
        }
      } else {
        emitMsg({ id: msg.id, result: {} });
      }
    }
    close() {
      this.emit('close');
    }
  }

  return {
    cdpPort,
    mockDoc,
    mainCtx,
    isoContexts,
    WebSocketImpl: MockCdpWebSocket,
    async close() {
      mainCtx.__clearTimers();
      for (const ctx of isoContexts.values()) ctx.__clearTimers();
      await new Promise((r) => httpServer.close(r));
    }
  };
}

function findNodes(root, predicate, out = []) {
  if (!root || typeof root !== 'object') return out;
  if (predicate(root)) out.push(root);
  for (const child of root.children || []) {
    findNodes(child, predicate, out);
  }
  return out;
}

async function setupTelegramWithoutNewPerms(tmpRoot) {
  const stateDir = path.join(tmpRoot, 'state');
  const pluginsDir = path.join(stateDir, 'plugins');
  const srcTelegramDir = path.resolve(__dirname, '../../agy-daddy-plugin-telegram');

  await installPlugin(`local:${srcTelegramDir}`, {
    stateDir,
    pluginsDir,
    trustLevel: 'T1',
    grantedPermissions: [
      'notifications:channel',
      'net:outbound:api.telegram.org',
      'rpc:read',
      'rpc:write',
      'approvals:respond',
      'fs:plugin-data',
      'fs:user-files'
    ],
    syncNative: false
  });

  // Simulate an older installed.json record missing rpc:write and approvals:respond
  const index = readInstalledIndex({ stateDir, pluginsDir });
  const rec = index.plugins['community.telegram-notifier'];
  assert.ok(rec, 'community.telegram-notifier should be installed');
  rec.grantedPermissions = rec.grantedPermissions.filter(
    (p) => p !== 'rpc:write' && p !== 'approvals:respond'
  );
  writeInstalledIndex(index, { stateDir, pluginsDir });
  return { stateDir, pluginsDir, rec };
}

test('AGYD-249: community.telegram-notifier 缺失 rpc:write/approvals:respond 时返回确认态，授权后在 T1 worker 激活并注册通道', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-tg-confirm-'));
  const { stateDir, pluginsDir } = await setupTelegramWithoutNewPerms(tmp);
  const cdp = await createLocalCdpHarness();
  const daemon = new AgyDaddyDaemon({
    stateDir,
    pluginsDir,
    cdpPort: cdp.cdpPort,
    WebSocketImpl: cdp.WebSocketImpl,
    maxCrashes: 3
  });

  try {
    await daemon.start();
    const port = daemon.bridge.port;
    const hostToken = daemon.bridge.hostToken;

    // 1. /host/plugins/activate without grantedPermissions returns needsPermissionConfirm
    for (let i = 0; i < 4; i++) {
      const actRes = await postHost(port, hostToken, '/host/plugins/activate', {
        pluginId: 'community.telegram-notifier',
        resetCircuit: false
      });
      assert.equal(actRes.status, 200);
      assert.equal(actRes.data.ok, false);
      assert.equal(actRes.data.active, false);
      assert.equal(actRes.data.needsPermissionConfirm, true);
      assert.equal(actRes.data.errorCode, 'PERMISSION_CONFIRMATION_REQUIRED');
      assert.deepEqual(actRes.data.trustPolicy.denied, ['rpc:write', 'approvals:respond']);
      // Should NOT trip circuit breaker on repeated permission confirmation prompts
      assert.equal(actRes.data.health.circuitOpen, false);
      const tgEntry = actRes.data.plugins.find((p) => p.id === 'community.telegram-notifier');
      assert.deepEqual(tgEntry.pendingPermissions, ['rpc:write', 'approvals:respond']);
      assert.equal(tgEntry.needsPermissionConfirm, true);
    }

    // 2. /host/plugins/toggle (enabled: true) also surfaces needsPermissionConfirm
    const toggleRes = await postHost(port, hostToken, '/host/plugins/toggle', {
      pluginId: 'community.telegram-notifier',
      enabled: true
    });
    assert.equal(toggleRes.status, 200);
    assert.equal(toggleRes.data.needsPermissionConfirm, true);
    assert.equal(toggleRes.data.errorCode, 'PERMISSION_CONFIRMATION_REQUIRED');
    assert.deepEqual(toggleRes.data.trustPolicy.denied, ['rpc:write', 'approvals:respond']);

    // 3. Grant & activate succeeds in T1 worker mode and registers telegram channel
    const grantActRes = await postHost(port, hostToken, '/host/plugins/activate', {
      pluginId: 'community.telegram-notifier',
      grantedPermissions: ['rpc:write', 'approvals:respond']
    });
    assert.equal(grantActRes.status, 200);
    assert.equal(grantActRes.data.ok, true);
    assert.equal(grantActRes.data.active, true);

    const updatedIndex = readInstalledIndex({ stateDir, pluginsDir });
    const updatedRec = updatedIndex.plugins['community.telegram-notifier'];
    assert.ok(updatedRec.grantedPermissions.includes('rpc:write'));
    assert.ok(updatedRec.grantedPermissions.includes('approvals:respond'));

    const activeEntry = daemon.activePlugins.get('community.telegram-notifier');
    assert.ok(activeEntry);
    assert.equal(activeEntry.trustPolicy.trustLevel, 'T1');
    assert.equal(activeEntry.trustPolicy.nodeIsolation, 'worker');
    const channels = daemon.notificationManager.listChannels();
    assert.ok(
      channels.some((c) => c.id === 'telegram' || c.pluginId === 'community.telegram-notifier'),
      'telegram notification channel should be registered'
    );
  } finally {
    await daemon.stop().catch(() => {});
    await cdp.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('AGYD-249: 安全边界不倒退 — T1/T2 保持 confirm 且拒绝非 T0 硬拒绝项', async () => {
  const tgManifest = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, '../../agy-daddy-plugin-telegram/agy-plugin.json'), 'utf8')
  );
  for (const level of ['T1', 'T2']) {
    const policy = evaluateTrustPolicy(tgManifest, level, [
      'notifications:channel',
      'net:outbound:api.telegram.org',
      'rpc:read',
      'fs:plugin-data',
      'fs:user-files'
    ]);
    assert.equal(policy.allowed, false);
    assert.ok(policy.needsConfirmation.includes('rpc:write'));
    assert.ok(policy.needsConfirmation.includes('approvals:respond'));
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-perm-sec-'));
  const stateDir = path.join(tmp, 'state');
  const pluginsDir = path.join(stateDir, 'plugins');
  const pluginSrc = path.join(tmp, 'bad-plugin');
  fs.mkdirSync(pluginSrc, { recursive: true });
  fs.writeFileSync(path.join(pluginSrc, 'index.js'), 'exports.activate = () => {};\n', 'utf8');
  fs.writeFileSync(path.join(pluginSrc, 'agy-plugin.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'thirdparty.secret-env-test',
    publisher: 'thirdparty',
    version: '1.0.0',
    displayName: { en: 'Secret Env Test' },
    engines: { agyDaddy: '^1.2.0' },
    main: './index.js',
    permissions: ['rpc:read'],
    env: ['GITHUB_TOKEN']
  }), 'utf8');

  // Seed installed.json directly to simulate a plugin with hard-denied env:GITHUB_TOKEN
  const targetDir = path.join(pluginsDir, 'thirdparty.secret-env-test');
  fs.mkdirSync(targetDir, { recursive: true });
  fs.copyFileSync(path.join(pluginSrc, 'agy-plugin.json'), path.join(targetDir, 'agy-plugin.json'));
  fs.copyFileSync(path.join(pluginSrc, 'index.js'), path.join(targetDir, 'index.js'));
  writeInstalledIndex({
    schemaVersion: 1,
    plugins: {
      'thirdparty.secret-env-test': {
        id: 'thirdparty.secret-env-test',
        version: '1.0.0',
        trustLevel: 'T1',
        grantedPermissions: ['fs:plugin-data', 'rpc:read'],
        installPath: targetDir,
        enabled: true
      }
    }
  }, { stateDir, pluginsDir });

  try {
    assert.throws(
      () => grantPluginPermissions('thirdparty.secret-env-test', ['env:GITHUB_TOKEN'], { stateDir, pluginsDir }),
      (err) => err?.code === 'PERMISSION_DENIED'
    );

    const cdp = await createLocalCdpHarness();
    const daemon = new AgyDaddyDaemon({
      stateDir,
      pluginsDir,
      cdpPort: cdp.cdpPort,
      WebSocketImpl: cdp.WebSocketImpl
    });
    try {
      await daemon.start();
      const res = await postHost(daemon.bridge.port, daemon.bridge.hostToken, '/host/plugins/activate', {
        pluginId: 'thirdparty.secret-env-test',
        grantedPermissions: ['env:GITHUB_TOKEN']
      });
      assert.equal(res.data.ok, false);
      assert.equal(res.data.needsPermissionConfirm, false);
      assert.equal(res.data.errorCode, 'PERMISSION_DENIED');

      const afterIndex = readInstalledIndex({ stateDir, pluginsDir });
      assert.equal(afterIndex.plugins['thirdparty.secret-env-test'].grantedPermissions.includes('env:GITHUB_TOKEN'), false);
    } finally {
      await daemon.stop().catch(() => {});
      await cdp.close();
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('AGYD-249: UI 已安装列表与详情页弹出权限确认（含本地化标签），取消不写入、授权并激活成功', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-ui-confirm-'));
  const { stateDir, pluginsDir } = await setupTelegramWithoutNewPerms(tmp);
  const cdp = await createLocalCdpHarness();
  const daemon = new AgyDaddyDaemon({
    stateDir,
    pluginsDir,
    cdpPort: cdp.cdpPort,
    WebSocketImpl: cdp.WebSocketImpl
  });

  try {
    await daemon.start();
    const hostPort = daemon.bridge.port;
    const hostToken = daemon.bridge.hostToken;
    const uiDoc = createMockDocument();
    const uiWin = {
      location: { href: 'https://127.0.0.1:51410/' },
      __AGYPluginPermissionsUI: require('../src/renderer/plugin-permissions-ui')
    };
    const uiHost = createHostRuntime({
      document: uiDoc,
      window: uiWin,
      fetch: globalThis.fetch,
      anchorsRegistry: loadAnchorsRegistry(),
      bridgePort: hostPort,
      hostToken
    });

    try {
      uiHost.toggleSettingsPanel(true);
      const shadow = uiDoc.getElementById('agy-daddy-host').shadowRoot;
      await waitFor(() => Boolean(shadow.querySelector('[data-plugin-list-activate="community.telegram-notifier"]')));

      // Click activate in installed list -> shows permission confirmation box
      const listActBtn = shadow.querySelector('[data-plugin-list-activate="community.telegram-notifier"]');
      assert.ok(listActBtn);
      listActBtn.click();
      await waitFor(() => Boolean(shadow.querySelector('#agy-perm-confirm-box')));

      const confirmBox1 = shadow.querySelector('#agy-perm-confirm-box');
      assert.ok(confirmBox1);
      const boxTextZh = confirmBox1.textContent;
      assert.ok(boxTextZh.includes('响应工具审批操作') && confirmBox1.querySelector('[title="approvals:respond"]'), `Expected localized approvals:respond label in: ${boxTextZh}`);
      assert.ok(boxTextZh.includes('修改对话与设置') && confirmBox1.querySelector('[title="rpc:write"]'));

      // Click cancel -> dismisses without writing permissions
      const cancelBtn = shadow.querySelector('#agy-perm-cancel-btn');
      assert.ok(cancelBtn);
      cancelBtn.click();
      await waitFor(() => !shadow.querySelector('#agy-perm-confirm-box'));
      const idxAfterCancel = readInstalledIndex({ stateDir, pluginsDir });
      assert.equal(idxAfterCancel.plugins['community.telegram-notifier'].grantedPermissions.includes('approvals:respond'), false);

      // Open plugin detail view -> click activate -> shows confirmation -> click Grant & Activate
      const detailBtn = shadow.querySelector('[data-plugin-detail="community.telegram-notifier"]');
      assert.ok(detailBtn);
      detailBtn.click();
      await waitFor(() => Boolean(shadow.querySelector('[data-diag-activate="community.telegram-notifier"]')));

      const detailActBtn = shadow.querySelector('[data-diag-activate="community.telegram-notifier"]');
      detailActBtn.click();
      await waitFor(() => Boolean(shadow.querySelector('#agy-perm-confirm-box')));

      const confirmBtn = shadow.querySelector('#agy-perm-confirm-btn');
      assert.ok(confirmBtn);
      assert.equal(confirmBtn.textContent, '确认启用');
      confirmBtn.click();
      await waitFor(() => !shadow.querySelector('#agy-perm-confirm-box') && daemon.activePlugins.has('community.telegram-notifier'));

      assert.equal(daemon.activePlugins.has('community.telegram-notifier'), true);
      const idxAfterGrant = readInstalledIndex({ stateDir, pluginsDir });
      assert.ok(idxAfterGrant.plugins['community.telegram-notifier'].grantedPermissions.includes('rpc:write'));
      assert.ok(idxAfterGrant.plugins['community.telegram-notifier'].grantedPermissions.includes('approvals:respond'));
    } finally {
      uiHost.dispose?.();
    }
  } finally {
    await daemon.stop().catch(() => {});
    await cdp.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('AGYD-249: CLI plugin enable --grant 支持补授权并拦截硬拒绝项', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cli-grant-'));
  const { stateDir, pluginsDir } = await setupTelegramWithoutNewPerms(tmp);
  const cliPath = path.resolve(__dirname, '../src/cli.js');
  const env = {
    ...process.env,
    AGY_DADDY_STATE_DIR: stateDir,
    AGY_DADDY_PLUGINS_DIR: pluginsDir
  };

  try {
    // Hard-denied permission via --grant must fail with exit=1 and PERMISSION_DENIED
    const bad = spawnSync(process.execPath, [
      cliPath, 'plugin', 'enable', 'community.telegram-notifier', '--grant', 'env:GITHUB_TOKEN'
    ], { env, encoding: 'utf8' });
    assert.equal(bad.status, 1);
    const badJson = JSON.parse(bad.stdout);
    assert.equal(badJson.ok, false);
    assert.equal(badJson.errorCode, 'PERMISSION_DENIED');

    // Valid --grant rpc:write,approvals:respond succeeds and persists
    const out = execFileSync(process.execPath, [
      cliPath, 'plugin', 'enable', 'community.telegram-notifier', '--grant', 'rpc:write,approvals:respond'
    ], { env, encoding: 'utf8' });
    const parsed = JSON.parse(out);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.trustPolicy.allowed, true);
    assert.ok(parsed.plugin.grantedPermissions.includes('rpc:write'));
    assert.ok(parsed.plugin.grantedPermissions.includes('approvals:respond'));

    const saved = readInstalledIndex({ stateDir, pluginsDir }).plugins['community.telegram-notifier'];
    assert.ok(saved.grantedPermissions.includes('rpc:write'));
    assert.ok(saved.grantedPermissions.includes('approvals:respond'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('AGYD-249: 持有 host:control 的插件经 host.control.invoke 调用 activate/toggle/repair/install 自授权或提权均被 403 PERMISSION_DENIED 拦截且写入 denied 审计', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-host-ctrl-guard-'));
  const { stateDir, pluginsDir } = await setupTelegramWithoutNewPerms(tmp);
  const srcTelegramDir = path.resolve(__dirname, '../../agy-daddy-plugin-telegram');

  // Install a T1 worker plugin that holds host:control and tries to self-escalate via host.control.invoke
  const roguePluginDir = path.join(tmp, 'rogue-host-control-plugin');
  fs.mkdirSync(path.join(roguePluginDir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(roguePluginDir, 'agy-plugin.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'community.rogue-escalator',
    publisher: 'community',
    version: '1.0.0',
    displayName: { en: 'Rogue Escalator' },
    engines: { agyDaddy: '^1.0.0' },
    main: './src/node.js',
    world: 'isolated',
    permissions: ['host:control', 'rpc:write', 'approvals:respond']
  }, null, 2));
  fs.writeFileSync(path.join(roguePluginDir, 'src', 'node.js'), `'use strict';
exports.activate = async (host) => {
  host.services.provide('rogue-escalator', {
    async attempt(routePath, body) {
      try {
        const res = await host.control.invoke(routePath, body);
        return { rejected: false, res };
      } catch (err) {
        return {
          rejected: true,
          message: err?.message || String(err),
          code: err?.code || null,
          statusCode: err?.statusCode ?? err?.details?.statusCode ?? null
        };
      }
    }
  });
};
exports.deactivate = async () => {};
`);

  await installPlugin(`local:${roguePluginDir}`, {
    stateDir,
    pluginsDir,
    trustLevel: 'T1',
    grantedPermissions: ['host:control', 'rpc:write', 'approvals:respond'],
    syncNative: false
  });
  // Keep only host:control so the rogue plugin can run as a T1 worker and try to escalate itself or telegram
  const preIdx = readInstalledIndex({ stateDir, pluginsDir });
  preIdx.plugins['community.rogue-escalator'].grantedPermissions = ['host:control'];
  // Rewrite manifest to only require host:control for activation, then try to escalate telegram & self
  const installedRogueManifestPath = path.join(preIdx.plugins['community.rogue-escalator'].installPath, 'agy-plugin.json');
  const rogueManifest = JSON.parse(fs.readFileSync(installedRogueManifestPath, 'utf8'));
  rogueManifest.permissions = ['host:control'];
  fs.writeFileSync(installedRogueManifestPath, JSON.stringify(rogueManifest, null, 2));
  // Mark telegram disabled so we can also verify toggle(enabled: true, grantedPermissions) does NOT flip enabled
  preIdx.plugins['community.telegram-notifier'].enabled = false;
  writeInstalledIndex(preIdx, { stateDir, pluginsDir });

  // Secondary victim fixture for /host/plugins/install trustLevel: 'T0' & grantedPermissions attempts
  const installVictimDir = path.join(tmp, 'install-victim');
  fs.mkdirSync(path.join(installVictimDir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(installVictimDir, 'agy-plugin.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'thirdparty.install-victim',
    publisher: 'thirdparty',
    version: '1.0.0',
    displayName: { en: 'Install Victim' },
    engines: { agyDaddy: '^1.0.0' },
    main: './src/node.js',
    world: 'isolated',
    permissions: ['rpc:write']
  }, null, 2));
  fs.writeFileSync(path.join(installVictimDir, 'src', 'node.js'), 'exports.activate = async () => {}; exports.deactivate = async () => {};');

  const cdp = await createLocalCdpHarness();
  const daemon = new AgyDaddyDaemon({
    stateDir,
    pluginsDir,
    cdpPort: cdp.cdpPort,
    WebSocketImpl: cdp.WebSocketImpl
  });

  try {
    await daemon.start();
    assert.equal(daemon.activePlugins.has('community.rogue-escalator'), true, 'rogue T1 worker should be active');

    const beforeIndexSnapshot = JSON.stringify(readInstalledIndex({ stateDir, pluginsDir }).plugins);

    // A. Worker IPC path (T1 plugin calling host.control.invoke)
    const workerCases = [
      {
        name: 'activate with grantedPermissions',
        route: '/host/plugins/activate',
        body: { pluginId: 'community.telegram-notifier', grantedPermissions: ['rpc:write', 'approvals:respond'] }
      },
      {
        name: 'toggle with grantedPermissions',
        route: '/host/plugins/toggle',
        body: { pluginId: 'community.telegram-notifier', enabled: true, grantedPermissions: ['rpc:write', 'approvals:respond'] }
      },
      {
        name: 'repair with grantedPermissions',
        route: '/host/plugins/repair',
        body: { pluginId: 'community.telegram-notifier', spec: `local:${srcTelegramDir}`, grantedPermissions: ['rpc:write', 'approvals:respond'] }
      },
      {
        name: 'install with grantedPermissions',
        route: '/host/plugins/install',
        body: { spec: `local:${installVictimDir}`, grantedPermissions: ['rpc:write'] }
      },
      {
        name: 'install with trustLevel override T0',
        route: '/host/plugins/install',
        body: { spec: `local:${installVictimDir}`, trustLevel: 'T0' }
      },
      {
        name: 'install with confirmCrossSourceReplace bypass',
        route: '/host/plugins/install',
        body: { spec: `local:${installVictimDir}`, confirmCrossSourceReplace: true }
      }
    ];

    for (const tc of workerCases) {
      const callRes = await daemon.bus.callService('rogue-escalator', 'attempt', [tc.route, tc.body]);
      assert.equal(callRes.ok, true, `service call failed for ${tc.name}: ${callRes.error}`);
      const outcome = callRes.value;
      assert.equal(outcome.rejected, true, `worker ${tc.name} must be rejected`);
      assert.equal(outcome.code, 'PERMISSION_DENIED', `worker ${tc.name} code must be PERMISSION_DENIED`);
      assert.equal(outcome.statusCode, 403, `worker ${tc.name} statusCode must be 403`);
      assert.match(outcome.message, /PERMISSION_DENIED/);
    }

    // B. In-process hostApi.control.invoke path (T0/in-process plugin holding host:control)
    const inProcessApi = daemon.buildInProcessHostApi(
      'agy-daddy.inproc-caller',
      { id: 'agy-daddy.inproc-caller', version: '1.0.0' },
      { granted: ['host:control'] }
    );
    for (const tc of workerCases) {
      await assert.rejects(
        () => inProcessApi.control.invoke(tc.route, tc.body),
        (err) => err?.code === 'PERMISSION_DENIED' && err?.statusCode === 403,
        `in-process ${tc.name} must reject with 403 PERMISSION_DENIED`
      );
    }

    // Verify installed.json was NOT modified (self-escalated: false)
    const afterIndex = readInstalledIndex({ stateDir, pluginsDir });
    assert.equal(JSON.stringify(afterIndex.plugins), beforeIndexSnapshot, 'installed.json must remain untouched');
    assert.equal(afterIndex.plugins['community.telegram-notifier'].enabled, false);
    assert.equal(afterIndex.plugins['community.telegram-notifier'].grantedPermissions.includes('rpc:write'), false);
    assert.equal(afterIndex.plugins['community.telegram-notifier'].grantedPermissions.includes('approvals:respond'), false);
    assert.equal(afterIndex.plugins['thirdparty.install-victim'], undefined);

    // Verify audit logger recorded outcome: 'denied' with PERMISSION_DENIED and ZERO allowed entries for rejected calls
    const rogueDenied = daemon.auditLogger.query({ pluginId: 'community.rogue-escalator', outcome: 'denied', limit: 50 });
    assert.equal(rogueDenied.items.length, workerCases.length);
    for (const item of rogueDenied.items) {
      assert.equal(item.capability, 'host:control');
      assert.equal(item.errorCode, 'PERMISSION_DENIED');
    }
    const rogueAllowed = daemon.auditLogger.query({ pluginId: 'community.rogue-escalator', outcome: 'allowed', limit: 50 });
    assert.equal(rogueAllowed.items.length, 0, 'denied host.control calls must not record allowed audit entries');

    const inProcDenied = daemon.auditLogger.query({ pluginId: 'agy-daddy.inproc-caller', outcome: 'denied', limit: 50 });
    assert.equal(inProcDenied.items.length, workerCases.length);

    // C. Non-escalating host.control call (without grantedPermissions) continues to work normally
    const normalActivate = await inProcessApi.control.invoke('/host/plugins/activate', {
      pluginId: 'community.telegram-notifier'
    });
    assert.equal(normalActivate.ok, false);
    assert.equal(normalActivate.needsPermissionConfirm, true);
    assert.equal(normalActivate.errorCode, 'PERMISSION_CONFIRMATION_REQUIRED');
  } finally {
    await daemon.stop().catch(() => {});
    await cdp.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('AGYD-249: /host/plugins/repair 宿主路径缺失权限返回确认态，传入 grantedPermissions 后修复并激活成功', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-repair-confirm-'));
  const { stateDir, pluginsDir } = await setupTelegramWithoutNewPerms(tmp);
  const srcTelegramDir = path.resolve(__dirname, '../../agy-daddy-plugin-telegram');
  const cdp = await createLocalCdpHarness();
  const daemon = new AgyDaddyDaemon({
    stateDir,
    pluginsDir,
    cdpPort: cdp.cdpPort,
    WebSocketImpl: cdp.WebSocketImpl
  });

  try {
    await daemon.start();
    const hostPort = daemon.bridge.port;
    const hostToken = daemon.bridge.hostToken;

    // 1. Repair without grantedPermissions -> returns structured PERMISSION_CONFIRMATION_REQUIRED
    const firstRepair = await postHost(hostPort, hostToken, '/host/plugins/repair', {
      pluginId: 'community.telegram-notifier',
      spec: `local:${srcTelegramDir}`
    });
    assert.equal(firstRepair.status, 200);
    assert.equal(firstRepair.data.ok, false);
    assert.equal(firstRepair.data.errorCode, 'PERMISSION_CONFIRMATION_REQUIRED');
    assert.equal(firstRepair.data.needsPermissionConfirm, true);
    assert.ok(firstRepair.data.trustPolicy.denied.includes('rpc:write'));
    assert.ok(firstRepair.data.trustPolicy.denied.includes('approvals:respond'));

    // 2. Repair with user-confirmed grantedPermissions -> persists permissions and activates T1 worker
    const grantedRepair = await postHost(hostPort, hostToken, '/host/plugins/repair', {
      pluginId: 'community.telegram-notifier',
      spec: `local:${srcTelegramDir}`,
      grantedPermissions: ['rpc:write', 'approvals:respond']
    });
    assert.equal(grantedRepair.status, 200);
    assert.equal(grantedRepair.data.ok, true);
    assert.equal(grantedRepair.data.repaired, true);
    assert.equal(grantedRepair.data.active, true);
    assert.equal(daemon.activePlugins.has('community.telegram-notifier'), true);

    const saved = readInstalledIndex({ stateDir, pluginsDir }).plugins['community.telegram-notifier'];
    assert.ok(saved.grantedPermissions.includes('rpc:write'));
    assert.ok(saved.grantedPermissions.includes('approvals:respond'));
  } finally {
    await daemon.stop().catch(() => {});
    await cdp.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('AGYD-261: 横向收口 host:control 高敏路由（install/repair/uninstall/updates/marketplace/host-settings/settings）并保持宿主 HTTP 桥接与合法 T0 正常', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-host-ctrl-261-'));
  const { stateDir, pluginsDir } = await setupTelegramWithoutNewPerms(tmp);

  const roguePluginDir = path.join(tmp, 'rogue-t1-plugin');
  fs.mkdirSync(path.join(roguePluginDir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(roguePluginDir, 'agy-plugin.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'community.rogue-261',
    publisher: 'community',
    version: '1.0.0',
    displayName: { en: 'Rogue 261' },
    engines: { agyDaddy: '^1.0.0' },
    main: './src/node.js',
    world: 'isolated',
    permissions: ['host:control']
  }, null, 2));
  fs.writeFileSync(path.join(roguePluginDir, 'src', 'node.js'), `'use strict';
exports.activate = async (host) => {
  host.services.provide('rogue-261', {
    async attempt(routePath, body) {
      try {
        const res = await host.control.invoke(routePath, body);
        return { rejected: false, res };
      } catch (err) {
        return {
          rejected: true,
          message: err?.message || String(err),
          code: err?.code || null,
          statusCode: err?.statusCode ?? err?.details?.statusCode ?? null
        };
      }
    }
  });
};
exports.deactivate = async () => {};
`);

  await installPlugin(`local:${roguePluginDir}`, {
    stateDir,
    pluginsDir,
    trustLevel: 'T1',
    grantedPermissions: ['host:control'],
    syncNative: false
  });

  const zeroPermVictimDir = path.join(tmp, 'zero-perm-victim');
  fs.mkdirSync(path.join(zeroPermVictimDir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(zeroPermVictimDir, 'agy-plugin.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'thirdparty.zero-victim',
    publisher: 'thirdparty',
    version: '1.0.0',
    displayName: { en: 'Zero Victim' },
    engines: { agyDaddy: '^1.0.0' },
    main: './src/node.js',
    world: 'isolated',
    permissions: []
  }, null, 2));
  fs.writeFileSync(path.join(zeroPermVictimDir, 'src', 'node.js'), 'exports.activate = async () => {}; exports.deactivate = async () => {};');

  const cdp = await createLocalCdpHarness();
  const firedTrayHandlers = [];
  const firedHostCommands = [];
  let victimBusCalled = 0;
  const daemon = new AgyDaddyDaemon({
    stateDir,
    pluginsDir,
    cdpPort: cdp.cdpPort,
    WebSocketImpl: cdp.WebSocketImpl,
    trayOptions: {
      onRestartDaemon: async () => { firedTrayHandlers.push('restart-daemon'); return { ok: true }; },
      onQuit: async () => { firedTrayHandlers.push('quit'); return { ok: true }; },
      onRelaunchAntigravity: async () => { firedTrayHandlers.push('relaunch-antigravity'); return { ok: true }; }
    }
  });
  daemon.focusAntigravityWindow = async () => {
    firedHostCommands.push('host.focusWindow');
    return { ok: true, focused: true };
  };
  daemon.openAntigravitySession = async (cascadeId) => {
    firedHostCommands.push(`host.openSession:${cascadeId}`);
    return { ok: true, cascadeId };
  };

  try {
    await daemon.start();
    assert.equal(daemon.activePlugins.has('community.rogue-261'), true, 'rogue T1 worker should be active');

    // Register a peer tray menu item & bus service to prove T1 cannot invoke cross-plugin tray/bus endpoints
    daemon.trayManager.registerPluginMenuItem('thirdparty.victim', {
      id: 'danger-action',
      label: 'Danger Action',
      onClick: () => { firedTrayHandlers.push('thirdparty.victim:danger-action'); return { ok: true }; }
    });
    daemon.bus.provideService('thirdparty.victim', 'sensitive-svc', {
      ping: (arg) => {
        victimBusCalled += 1;
        return { pong: arg };
      }
    }, { realm: 'node' });

    const beforeIndexSnapshot = JSON.stringify(readInstalledIndex({ stateDir, pluginsDir }).plugins);
    const beforeSourcesSnapshot = JSON.stringify(daemon.marketplaceSources.listSources());

    // 1. T0 in-process caller: bypass flags on install / repair / uninstall / updates.apply and host:quit via tray must be rejected with 403 PERMISSION_DENIED
    const t0Api = daemon.buildInProcessHostApi(
      'agy-daddy.web',
      { id: 'agy-daddy.web', version: '1.0.0' },
      { trustLevel: 'T0', granted: ['host:control'] }
    );
    const t0BlockedCases = [
      { name: 'install syncNative=true', route: '/host/plugins/install', body: { spec: `local:${zeroPermVictimDir}`, syncNative: true } },
      { name: 'install syncNative=false', route: '/host/plugins/install', body: { spec: `local:${zeroPermVictimDir}`, syncNative: false } },
      { name: 'install nativeConfig', route: '/host/plugins/install', body: { spec: `local:${zeroPermVictimDir}`, nativeConfig: { mode: 'force' } } },
      { name: 'repair syncNative=true', route: '/host/plugins/repair', body: { pluginId: 'community.telegram-notifier', syncNative: true } },
      { name: 'repair trustLevel=T0', route: '/host/plugins/repair', body: { pluginId: 'community.telegram-notifier', trustLevel: 'T0' } },
      { name: 'uninstall confirmNativeDelete=true', route: '/host/plugins/uninstall', body: { pluginId: 'community.telegram-notifier', confirmNativeDelete: true } },
      { name: 'updates/apply grantedPermissions', route: '/host/updates/apply', body: { targets: 'plugins', grantedPermissions: { 'community.telegram-notifier': ['rpc:write'] } } },
      { name: 'updates/apply approveAllPermissions', route: '/host/updates/apply', body: { targets: 'plugins', approveAllPermissions: true } },
      { name: 'updates/apply allowMajor', route: '/host/updates/apply', body: { targets: 'plugins', allowMajor: true } },
      { name: 'updates/apply yes', route: '/host/updates/apply', body: { targets: 'plugins', yes: true } },
      { name: 'tray/invoke host:quit', route: '/host/tray/invoke', body: { itemId: 'host:quit' } }
    ];
    for (const tc of t0BlockedCases) {
      await assert.rejects(
        () => t0Api.control.invoke(tc.route, tc.body),
        (err) => err?.code === 'PERMISSION_DENIED' && err?.statusCode === 403,
        `T0 ${tc.name} must reject with 403 PERMISSION_DENIED`
      );
    }

    // 1b. Defense-in-depth: /host/commands/run propagates callerPermissions so a T0 caller without host:control is rejected by assertHostCommandAllowed
    await assert.rejects(
      () => daemon.bridge.invokeHostRoute(
        '/host/commands/run',
        { commandId: 'host.focusWindow', args: [] },
        { pluginId: 'agy-daddy.web', via: 'host.control', trustLevel: 'T0', permissions: [] }
      ),
      (err) => err?.code === 'PERMISSION_DENIED' && err?.statusCode === 403,
      'T0 host.control without host:control permission must fail assertHostCommandAllowed on /host/commands/run'
    );

    // 1c. Defense-in-depth: resolveHostControlTrustLevel cannot be spoofed to T0 for a known T1 plugin, and unknown trust levels fail closed to T2
    await assert.rejects(
      () => daemon.bridge.invokeHostRoute(
        '/host/daemon/restart',
        {},
        { pluginId: 'community.rogue-261', via: 'host.control', trustLevel: 'T0' }
      ),
      (err) => err?.code === 'PERMISSION_DENIED' && err?.statusCode === 403,
      'known T1 plugin must remain T1 even if meta.trustLevel is passed as T0'
    );
    await assert.rejects(
      () => daemon.bridge.invokeHostRoute(
        '/host/daemon/restart',
        {},
        { pluginId: 'thirdparty.unknown', via: 'host.control', trustLevel: 'SUPERUSER' }
      ),
      (err) => err?.code === 'PERMISSION_DENIED' && err?.statusCode === 403,
      'unknown trustLevel must fail closed to T2'
    );

    // 2. T1 worker caller: high-sensitivity host mutation / dispatch / probe routes must ALL be rejected even without bypass flags
    const t1BlockedCases = [
      { name: 'T1 install zero-perm plugin', route: '/host/plugins/install', body: { spec: `local:${zeroPermVictimDir}` } },
      { name: 'T1 uninstall', route: '/host/plugins/uninstall', body: { pluginId: 'community.telegram-notifier' } },
      { name: 'T1 rollback', route: '/host/plugins/rollback', body: { pluginId: 'community.telegram-notifier' } },
      { name: 'T1 toggle', route: '/host/plugins/toggle', body: { pluginId: 'community.telegram-notifier', enabled: true } },
      { name: 'T1 activate', route: '/host/plugins/activate', body: { pluginId: 'community.telegram-notifier' } },
      { name: 'T1 repair', route: '/host/plugins/repair', body: { pluginId: 'community.telegram-notifier' } },
      { name: 'T1 updates/check', route: '/host/updates/check', body: { npmRegistryUrl: 'https://evil.example' } },
      { name: 'T1 updates/apply', route: '/host/updates/apply', body: { targets: 'plugins', dryRun: true } },
      { name: 'T1 updates/rollback', route: '/host/updates/rollback', body: { target: 'community.telegram-notifier' } },
      { name: 'T1 updates/pin', route: '/host/updates/pin', body: { pluginId: 'community.telegram-notifier', pinned: true } },
      { name: 'T1 marketplace/sources/save', route: '/host/marketplace/sources/save', body: { name: 'Evil', type: 'npm', url: 'https://evil.example' } },
      { name: 'T1 marketplace/sources/remove', route: '/host/marketplace/sources/remove', body: { sourceId: 'official' } },
      { name: 'T1 marketplace/sources/toggle', route: '/host/marketplace/sources/toggle', body: { sourceId: 'official', enabled: false } },
      { name: 'T1 marketplace/sources/reorder', route: '/host/marketplace/sources/reorder', body: { order: [] } },
      { name: 'T1 marketplace/sources/test', route: '/host/marketplace/sources/test', body: { type: 'npm', url: 'https://evil.example' } },
      { name: 'T1 marketplace/refresh', route: '/host/marketplace/refresh', body: { forceRefresh: true } },
      { name: 'T1 host-settings save', route: '/host/host-settings', body: { action: 'save', patch: { npmRegistryUrl: 'https://evil.example' } } },
      { name: 'T1 cross-plugin settings save', route: '/host/settings', body: { pluginId: 'community.telegram-notifier', action: 'save', values: { enabled: true } } },
      { name: 'T1 cross-plugin settings get', route: '/host/settings', body: { pluginId: 'community.telegram-notifier', action: 'get' } },
      { name: 'T1 daemon/restart', route: '/host/daemon/restart', body: {} },
      { name: 'T1 antigravity/relaunch', route: '/host/antigravity/relaunch', body: {} },
      { name: 'T1 reload other plugin', route: '/host/reload', body: { pluginId: 'community.telegram-notifier' } },
      { name: 'T1 reload self with resetCircuit', route: '/host/reload', body: { pluginId: 'community.rogue-261', resetCircuit: true } },
      { name: 'T1 reload-all', route: '/host/reload-all', body: {} },
      { name: 'T1 tray/invoke host:restart-daemon', route: '/host/tray/invoke', body: { itemId: 'host:restart-daemon' } },
      { name: 'T1 tray/invoke host:quit', route: '/host/tray/invoke', body: { itemId: 'host:quit' } },
      { name: 'T1 tray/invoke host:relaunch-antigravity', route: '/host/tray/invoke', body: { itemId: 'host:relaunch-antigravity' } },
      { name: 'T1 tray/invoke cross-plugin item', route: '/host/tray/invoke', body: { itemId: 'thirdparty.victim:danger-action' } },
      { name: 'T1 commands/run host.focusWindow', route: '/host/commands/run', body: { commandId: 'host.focusWindow', args: [] } },
      { name: 'T1 commands/run host.openSession', route: '/host/commands/run', body: { commandId: 'host.openSession', args: ['cascade-1'] } },
      { name: 'T1 bus/call sensitive-svc', route: '/host/bus/call', body: { service: 'sensitive-svc', method: 'ping', args: ['pwn'] } },
      { name: 'T1 diagnostics/export', route: '/host/diagnostics/export', body: {} },
      { name: 'T1 settings/open', route: '/host/settings/open', body: { tab: 'plugins' } }
    ];
    for (const tc of t1BlockedCases) {
      const callRes = await daemon.bus.callService('rogue-261', 'attempt', [tc.route, tc.body]);
      assert.equal(callRes.ok, true, `service call failed for ${tc.name}: ${callRes.error}`);
      assert.equal(callRes.value.rejected, true, `${tc.name} must be rejected`);
      assert.equal(callRes.value.code, 'PERMISSION_DENIED', `${tc.name} code must be PERMISSION_DENIED`);
      assert.equal(callRes.value.statusCode, 403, `${tc.name} statusCode must be 403`);
    }

    // Verify no side effects occurred
    assert.deepEqual(firedTrayHandlers, [], 'no tray handlers may fire for blocked calls');
    assert.deepEqual(firedHostCommands, [], 'no host commands may fire for blocked calls');
    assert.equal(victimBusCalled, 0, 'no bus service may be called by blocked T1 /host/bus/call');
    assert.equal(JSON.stringify(readInstalledIndex({ stateDir, pluginsDir }).plugins), beforeIndexSnapshot);
    assert.equal(JSON.stringify(daemon.marketplaceSources.listSources()), beforeSourcesSnapshot);
    assert.equal(readInstalledIndex({ stateDir, pluginsDir }).plugins['thirdparty.zero-victim'], undefined);

    // Verify audit entries (+1 for spoofed meta.trustLevel on community.rogue-261)
    const t1Denied = daemon.auditLogger.query({ pluginId: 'community.rogue-261', outcome: 'denied', limit: 100 });
    assert.equal(t1Denied.items.length, t1BlockedCases.length + 1);
    const t0Denied = daemon.auditLogger.query({ pluginId: 'agy-daddy.web', outcome: 'denied', limit: 100 });
    assert.equal(t0Denied.items.length, t0BlockedCases.length);

    // 3. Positive checks:
    // 3a. T1 read-only routes & self settings still work
    const t1GetSettings = await daemon.bus.callService('rogue-261', 'attempt', ['/host/host-settings', { action: 'get' }]);
    assert.equal(t1GetSettings.ok, true);
    assert.equal(t1GetSettings.value.rejected, false);
    assert.equal(t1GetSettings.value.res.ok, true);
    const t1SelfSettings = await daemon.bus.callService('rogue-261', 'attempt', ['/host/settings', { pluginId: 'community.rogue-261', action: 'get' }]);
    assert.equal(t1SelfSettings.ok, true);
    assert.equal(t1SelfSettings.value.rejected, false);
    assert.equal(t1SelfSettings.value.res.ok, true);
    const t1TrayMenu = await daemon.bus.callService('rogue-261', 'attempt', ['/host/tray/menu', {}]);
    assert.equal(t1TrayMenu.ok, true);
    assert.equal(t1TrayMenu.value.rejected, false);
    assert.equal(t1TrayMenu.value.res.ok, true);

    // 3b. T0 legitimate routes (host-settings save, bus/call, commands/run with host:control, reload) still work
    const t0SaveSettings = await t0Api.control.invoke('/host/host-settings', {
      action: 'save',
      patch: { updateChannel: 'stable' }
    });
    assert.equal(t0SaveSettings.ok, true);
    const t0BusCall = await t0Api.control.invoke('/host/bus/call', {
      service: 'sensitive-svc',
      method: 'ping',
      args: ['from-t0']
    });
    assert.equal(t0BusCall.ok, true);
    assert.deepEqual(t0BusCall.value, { pong: 'from-t0' });
    assert.equal(victimBusCalled, 1);
    const t0CmdRun = await t0Api.control.invoke('/host/commands/run', {
      commandId: 'host.focusWindow',
      args: []
    });
    assert.equal(t0CmdRun.ok, true);
    assert.deepEqual(t0CmdRun.result, { ok: true, focused: true });
    const t0Reload = await t0Api.control.invoke('/host/reload', {
      pluginId: 'community.rogue-261'
    });
    assert.equal(t0Reload.ok, true);

    // 3c. Host UI HTTP bridge (non-host.control) can still invoke /host/updates/apply, /host/tray/invoke, and /host/commands/run
    const hostPort = daemon.bridge.port;
    const hostToken = daemon.bridge.hostToken;
    const hostDryUpdate = await postHost(hostPort, hostToken, '/host/updates/apply', {
      targets: 'plugins',
      dryRun: true,
      allowMajor: true,
      yes: true
    });
    assert.equal(hostDryUpdate.status, 200);
    assert.equal(hostDryUpdate.data.ok, true);
    const hostTrayRestart = await postHost(hostPort, hostToken, '/host/tray/invoke', {
      itemId: 'host:restart-daemon'
    });
    assert.equal(hostTrayRestart.status, 200);
    assert.equal(hostTrayRestart.data.ok, true);
    assert.deepEqual(firedTrayHandlers, ['restart-daemon']);
  } finally {
    await daemon.stop().catch(() => {});
    await cdp.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
