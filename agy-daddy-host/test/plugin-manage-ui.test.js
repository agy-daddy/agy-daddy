'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('os');
const path = require('path');
const http = require('http');
const vm = require('vm');
const { EventEmitter } = require('events');
const { execFileSync } = require('child_process');

const { AgyDaddyDaemon } = require('../src/core/daemon');
const { createHostRuntime } = require('../src/renderer/host-runtime');
const { createMockDocument } = require('../sdk/mock-harness');
const { loadAnchorsRegistry } = require('../src/core/anchors');
const { readInstalledIndex } = require('../src/core/installer');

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
    close() { this.emit('close'); }
  }

  return {
    cdpPort,
    mockDoc,
    mainCtx,
    MockCdpWebSocket,
    async cleanup() {
      mainCtx.__clearTimers();
      for (const ctx of isoContexts.values()) ctx.__clearTimers();
      httpServer.closeAllConnections?.();
      await new Promise((r) => httpServer.close(r));
    }
  };
}

test('页面管理后端路由 + UI 可视化装卸/启停/权限确认 + hostToken 绝不泄露到 window', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-manage-ui-'));
  const stateDir = path.join(root, 'state');
  const pluginsDir = path.join(root, 'plugins');
  const wsDir = path.join(root, 'workspace');
  const demoDir = path.join(wsDir, 'agy-daddy-plugin-demo');
  fs.mkdirSync(path.join(demoDir, 'src'), { recursive: true });

  fs.writeFileSync(path.join(demoDir, 'package.json'), JSON.stringify({
    name: '@third/demo',
    version: '1.0.0'
  }, null, 2));
  fs.writeFileSync(path.join(demoDir, 'agy-plugin.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'third.demo',
    publisher: 'third',
    version: '1.0.0',
    displayName: { 'zh-CN': '演示可装卸插件', en: 'Demo Manage Plugin' },
    engines: { agyDaddy: '^1.0.0' },
    main: './src/node.js',
    renderer: './src/renderer.js',
    world: 'isolated',
    permissions: ['dom:write', 'bridge:route', 'process:spawn'],
    contributes: { 'topbar.units': [{ id: 'demo-unit', order: 65 }] }
  }, null, 2));
  fs.writeFileSync(path.join(demoDir, 'src', 'node.js'), `
'use strict';
let stopRoute = null;
async function activate(host) {
  stopRoute = await host.bridge.registerRoute('/ping', async () => ({ pong: true }));
}
async function deactivate() {
  if (typeof stopRoute === 'function') stopRoute();
  stopRoute = null;
}
module.exports = { activate, deactivate };
`);
  fs.writeFileSync(path.join(demoDir, 'src', 'renderer.js'), `
'use strict';
let stop = null;
function mount(ctx) {
  stop = ctx.topbar.registerUnit({ id: 'demo-unit', order: 65, label: 'DemoOK' });
}
function dispose() {
  if (typeof stop === 'function') stop();
  stop = null;
}
module.exports = { mount, dispose };
`);

  const cdpHarness = await createLocalCdpHarness();
  const daemon = new AgyDaddyDaemon({
    stateDir,
    pluginsDir,
    workspaceRoot: wsDir,
    origin: '*',
    WebSocket: cdpHarness.MockCdpWebSocket,
    cdpOptions: { ports: [cdpHarness.cdpPort], allowLsof: false }
  });

  try {
    const started = await daemon.start();
    const inj = await daemon.injectActiveTargets();
    assert.equal(inj.targetsInjected, 1);

    // 1. 严禁泄露 hostToken / bootOptions 到 window 或 __AGYDaddyHost
    assert.ok(cdpHarness.mainCtx.__AGYDaddyHost);
    assert.equal(cdpHarness.mainCtx.__AGYDaddyHost.hostToken, undefined);
    assert.equal(cdpHarness.mainCtx.__AGY_DADDY_BOOT_OPTIONS__, undefined);

    // 2. 通过主机路由测试 catalog、权限拦截、授权安装、停用、启用、卸载
    const list1 = await postHost(started.port, daemon.bridge.hostToken, '/host/plugins', {});
    assert.equal(list1.status, 200);
    assert.equal(list1.data.plugins.length, 0);
    assert.ok(list1.data.catalog.some((c) => c.id === 'third.demo'));

    // T2 声明了 process:spawn 高危权限，首次安装必须返回 needsPermissionConfirm
    const needPerm = await postHost(started.port, daemon.bridge.hostToken, '/host/plugins/install', {
      spec: `local:${demoDir}`
    });
    assert.equal(needPerm.status, 200);
    assert.equal(needPerm.data.ok, false);
    assert.equal(needPerm.data.needsPermissionConfirm, true);
    assert.ok(needPerm.data.trustPolicy.denied.includes('process:spawn'));

    // 确认授权并安装 -> 自动热激活与热注入 CDP 页面
    const instOk = await postHost(started.port, daemon.bridge.hostToken, '/host/plugins/install', {
      spec: `local:${demoDir}`,
      trustLevel: 'T2',
      grantedPermissions: needPerm.data.trustPolicy.denied
    });
    assert.equal(instOk.data.ok, true);
    assert.equal(instOk.data.plugin.id, 'third.demo');
    assert.equal(daemon.activePlugins.has('third.demo'), true);

    const getBarTexts = () => cdpHarness.mockDoc.getElementById('agy-daddy-host')
      .shadowRoot.querySelector('#agy-topbar-slots').children.map((c) => c.textContent);
    assert.ok(getBarTexts().includes('DemoOK'));

    // 停用 -> 立即从 activePlugins 与 DOM 卸下
    const disRes = await postHost(started.port, daemon.bridge.hostToken, '/host/plugins/toggle', {
      pluginId: 'third.demo',
      enabled: false
    });
    assert.equal(disRes.data.ok, true);
    assert.equal(daemon.activePlugins.has('third.demo'), false);
    assert.equal(getBarTexts().includes('DemoOK'), false);
    assert.equal(readInstalledIndex({ stateDir }).plugins['third.demo'].enabled, false);

    // 启用 -> 立即热恢复
    const enRes = await postHost(started.port, daemon.bridge.hostToken, '/host/plugins/toggle', {
      pluginId: 'third.demo',
      enabled: true
    });
    assert.equal(enRes.data.ok, true);
    assert.equal(daemon.activePlugins.has('third.demo'), true);
    assert.ok(getBarTexts().includes('DemoOK'));

    // 3. 在渲染器 UI 中端到端操作「插件管理」页面（触发安装确认 + 卸载）
    const uiDoc = createMockDocument();
    const uiWin = { location: { href: 'https://127.0.0.1:51410/' } };
    const uiHost = createHostRuntime({
      document: uiDoc,
      window: uiWin,
      fetch: globalThis.fetch,
      anchorsRegistry: loadAnchorsRegistry(),
      bridgePort: started.port,
      hostToken: daemon.bridge.hostToken
    });
    try {
      assert.equal(uiWin.__AGYDaddyHost.hostToken, undefined);
      uiHost.toggleSettingsPanel(true);
      const shadow = uiDoc.getElementById('agy-daddy-host').shadowRoot;
      assert.ok(shadow.querySelector('#agy-tab-plugins'));
      await waitFor(() => Boolean(shadow.querySelector('[data-plugin-toggle="third.demo"]')));

      const card = shadow.querySelector('#agy-manage-settings-card');
      assert.ok(card);
      assert.ok(shadow.querySelector('[data-plugin-toggle="third.demo"]'));

      // 下钻进入 third.demo 二级详情页并从 ⋯ 菜单测试二次确认卸载
      const detailBtn = shadow.querySelector('[data-plugin-detail="third.demo"]');
      assert.ok(detailBtn);
      detailBtn.click();
      assert.ok(shadow.querySelector('#agy-detail-back-btn'));

      shadow.querySelector('#agy-detail-more-menu-btn').click();
      const unBtn = shadow.querySelector('[data-plugin-uninstall="third.demo"]');
      assert.equal(unBtn.textContent, '卸载');
      unBtn.click();
      assert.equal(shadow.querySelector('[data-plugin-uninstall="third.demo"]').textContent, '确认卸载?');
      shadow.querySelector('[data-plugin-uninstall="third.demo"]').click();
      await waitFor(() => !daemon.activePlugins.has('third.demo') && Boolean(shadow.querySelector('#agy-open-discover-btn')));

      assert.equal(daemon.activePlugins.has('third.demo'), false);
      assert.equal(readInstalledIndex({ stateDir }).plugins['third.demo'], undefined);

      // 进入发现市场 -> 展开本地安装栏输入路径触发权限确认卡 -> 点授权并安装装回
      shadow.querySelector('#agy-open-discover-btn').click();
      await waitFor(() => Boolean(shadow.querySelector('[data-catalog-install="third.demo"]')));
      shadow.querySelector('#agy-marketplace-local-install-btn').click();
      const inp = shadow.querySelector('#agy-plugin-install-input');
      inp.value = `local:${demoDir}`;
      shadow.querySelector('#agy-plugin-install-btn').click();
      await waitFor(() => Boolean(shadow.querySelector('#agy-perm-confirm-btn')));

      const permConfirmBtn = shadow.querySelector('#agy-perm-confirm-btn');
      assert.ok(permConfirmBtn, 'Expected permission confirmation UI');
      permConfirmBtn.click();
      await waitFor(() => daemon.activePlugins.has('third.demo'));
      shadow.querySelector('#agy-marketplace-back-btn').click();
      await waitFor(() => Boolean(shadow.querySelector('[data-plugin-toggle="third.demo"]')));

      assert.equal(daemon.activePlugins.has('third.demo'), true);
      assert.ok(shadow.querySelector('[data-plugin-toggle="third.demo"]'));
    } finally {
      await uiHost.dispose();
    }
  } finally {
    await daemon.stop();
    await cdpHarness.cleanup();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('原生扩展插件详情页：可配置注入开关、Rules 备份撤回与卸载提示弹窗确认', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-native-ui-'));
  const stateDir = path.join(root, 'state');
  const pluginsDir = path.join(root, 'plugins');
  const nativeDir = path.join(root, 'native-plugins');
  const nativePluginDir = path.join(root, 'native-demo-plugin');
  fs.mkdirSync(stateDir, { recursive: true });
  fs.mkdirSync(pluginsDir, { recursive: true });
  fs.mkdirSync(nativeDir, { recursive: true });
  fs.mkdirSync(path.join(nativePluginDir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(nativePluginDir, 'native', 'skills', 'demo-skill'), { recursive: true });

  fs.writeFileSync(path.join(nativePluginDir, 'agy-plugin.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'agy-daddy.nativedemo',
    publisher: 'agy-daddy',
    version: '1.0.0',
    license: 'MIT',
    displayName: { 'zh-CN': '原生测试插件', en: 'Native Demo' },
    description: { 'zh-CN': '测试原生注入配置与卸载确认', en: 'Test native config' },
    engines: { agyDaddy: '^1.0.0', antigravity: '>=2.32.0' },
    main: './src/node.js',
    renderer: './src/renderer.js',
    world: 'isolated',
    activationEvents: ['onStartup'],
    permissions: ['dom:write', 'native:install'],
    contributes: {
      native: {
        rules: ['./native/demo-rule.md'],
        skills: ['./native/skills']
      }
    }
  }, null, 2));
  fs.writeFileSync(path.join(nativePluginDir, 'src', 'node.js'), 'exports.activate = () => {};');
  fs.writeFileSync(path.join(nativePluginDir, 'src', 'renderer.js'), 'exports.mount = () => {};');
  fs.writeFileSync(path.join(nativePluginDir, 'native', 'demo-rule.md'), '# Plugin Rule v1\n', 'utf8');
  fs.writeFileSync(path.join(nativePluginDir, 'native', 'skills', 'demo-skill', 'SKILL.md'), '# Demo Skill\n', 'utf8');

  // 预置用户原有规则文件，验证注入前备份 + UI 撤回恢复
  const targetNativeDir = path.join(nativeDir, 'agy-daddy-nativedemo');
  const existingRulePath = path.join(targetNativeDir, 'rules', 'demo-rule.md');
  fs.mkdirSync(path.dirname(existingRulePath), { recursive: true });
  fs.writeFileSync(existingRulePath, '# User Original Rule\n', 'utf8');

  const cdpHarness = await createLocalCdpHarness();
  const daemon = new AgyDaddyDaemon({
    stateDir,
    pluginsDir,
    nativePluginsDir: nativeDir,
    workspaceRoot: path.join(root, 'empty-ws'),
    cdpPort: cdpHarness.cdpPort,
    WebSocketImpl: cdpHarness.MockCdpWebSocket,
    skipSingleInstanceLock: true,
    skipHeartbeat: true,
    pluginList: []
  });

  try {
    const started = await daemon.start();
    const instRes = await postHost(started.port, daemon.bridge.hostToken, '/host/plugins/install', {
      spec: `local:${nativePluginDir}`,
      trustLevel: 'T0'
    });
    assert.equal(instRes.data.ok, true);
    assert.equal(fs.readFileSync(existingRulePath, 'utf8'), '# Plugin Rule v1\n');

    // 未确认 confirmNativeDelete 时，后端卸载必须拦截且不删除文件
    const blockedRes = await postHost(started.port, daemon.bridge.hostToken, '/host/plugins/uninstall', {
      pluginId: 'agy-daddy.nativedemo'
    });
    assert.equal(blockedRes.data.ok, false);
    assert.equal(blockedRes.data.needsNativeUninstallConfirm, true);
    assert.equal(fs.existsSync(existingRulePath), true);

    const uiDoc = createMockDocument();
    const uiWin = { location: { href: 'https://127.0.0.1:51410/' } };
    const uiHost = createHostRuntime({
      document: uiDoc,
      window: uiWin,
      fetch: globalThis.fetch,
      anchorsRegistry: loadAnchorsRegistry(),
      bridgePort: started.port,
      hostToken: daemon.bridge.hostToken
    });

    try {
      uiHost.toggleSettingsPanel(true);
      const shadow = uiDoc.getElementById('agy-daddy-host').shadowRoot;
      await waitFor(() => Boolean(shadow.querySelector('[data-plugin-detail="agy-daddy.nativedemo"]')));

      const detailBtn = shadow.querySelector('[data-plugin-detail="agy-daddy.nativedemo"]');
      assert.ok(detailBtn);
      detailBtn.click();

      // 1. 详情页默认折叠原生扩展注入开关，展开后可操作开关与 Rules 撤回按钮
      assert.ok(shadow.querySelector('#agy-native-injection-card'));
      assert.equal(shadow.querySelector('[data-native-toggle="agy-daddy.nativedemo:skills"]'), null);
      const nativeToggleBtn = shadow.querySelector('#agy-native-injection-toggle');
      assert.ok(nativeToggleBtn);
      nativeToggleBtn.click();
      const skillsToggle = shadow.querySelector('[data-native-toggle="agy-daddy.nativedemo:skills"]');
      assert.ok(skillsToggle);
      assert.equal(skillsToggle.checked, true);

      // 关闭 skills 注入开关
      skillsToggle.checked = false;
      skillsToggle.dispatchEvent({ type: 'change' });
      await waitFor(() => !fs.existsSync(path.join(targetNativeDir, 'skills')) && shadow.querySelector('[data-native-toggle="agy-daddy.nativedemo:skills"]')?.checked === false);
      assert.equal(fs.existsSync(path.join(targetNativeDir, 'skills')), false);
      assert.equal(shadow.querySelector('[data-native-toggle="agy-daddy.nativedemo:skills"]').checked, false);

      // 当后端因缺少 native:install 权限拒绝注入时，路由必须保留 ok:false 且 UI 显示错误提示（禁止假报成功）
      const { readInstalledIndex, writeInstalledIndex } = require('../src/core/installer');
      const idxBefore = readInstalledIndex({ stateDir });
      idxBefore.plugins['agy-daddy.nativedemo'].trustLevel = 'T2';
      idxBefore.plugins['agy-daddy.nativedemo'].grantedPermissions = [];
      writeInstalledIndex(idxBefore, { stateDir });

      const retryToggle = shadow.querySelector('[data-native-toggle="agy-daddy.nativedemo:skills"]');
      retryToggle.checked = true;
      retryToggle.dispatchEvent({ type: 'change' });
      await waitFor(() => {
        const toast = shadow.querySelector('.ag-toast[data-tone="error"], [data-tone="error"]');
        return Boolean(toast && /MISSING_NATIVE_INSTALL_PERMISSION/.test(toast.textContent || ''));
      });
      assert.equal(shadow.querySelector('[data-native-toggle="agy-daddy.nativedemo:skills"]').checked, false);

      // 恢复 T0 信任级别后再次开启 skills，即使历史 grantedPermissions 缺失 native:install 也自动补齐并保持开启状态
      const idxRestore = readInstalledIndex({ stateDir });
      idxRestore.plugins['agy-daddy.nativedemo'].trustLevel = 'T0';
      idxRestore.plugins['agy-daddy.nativedemo'].grantedPermissions = [];
      writeInstalledIndex(idxRestore, { stateDir });

      const enableToggle = shadow.querySelector('[data-native-toggle="agy-daddy.nativedemo:skills"]');
      enableToggle.checked = true;
      enableToggle.dispatchEvent({ type: 'change' });
      await waitFor(() => fs.existsSync(path.join(targetNativeDir, 'skills', 'demo-skill', 'SKILL.md')) && shadow.querySelector('[data-native-toggle="agy-daddy.nativedemo:skills"]')?.checked === true);
      assert.equal(shadow.querySelector('[data-native-toggle="agy-daddy.nativedemo:skills"]').checked, true);

      // 2. 点击「撤回 Rules」恢复用户原始规则文件内容
      const rbRulesBtn = shadow.querySelector('[data-native-rules-rollback="agy-daddy.nativedemo"]');
      assert.ok(rbRulesBtn);
      assert.equal(rbRulesBtn.disabled, false);
      rbRulesBtn.click();
      await waitFor(() => fs.readFileSync(existingRulePath, 'utf8') === '# User Original Rule\n');
      assert.equal(fs.readFileSync(existingRulePath, 'utf8'), '# User Original Rule\n');

      // 3. 点击卸载必须弹出原生扩展删除确认框，取消不删除，确认后才卸载并删除原生目录
      shadow.querySelector('#agy-detail-more-menu-btn').click();
      const unBtn = shadow.querySelector('[data-plugin-uninstall="agy-daddy.nativedemo"]');
      unBtn.click();
      assert.ok(shadow.querySelector('#agy-native-uninstall-confirm-box'));
      assert.equal(fs.existsSync(targetNativeDir), true);

      shadow.querySelector('#agy-native-uninstall-cancel-btn').click();
      assert.equal(shadow.querySelector('#agy-native-uninstall-confirm-box'), null);
      assert.equal(fs.existsSync(targetNativeDir), true);

      shadow.querySelector('#agy-detail-more-menu-btn').click();
      shadow.querySelector('[data-plugin-uninstall="agy-daddy.nativedemo"]').click();
      await waitFor(() => shadow.querySelector('#agy-native-uninstall-confirm-btn')?.disabled === false);
      const confirmUninstall = shadow.querySelector('#agy-native-uninstall-confirm-btn');
      assert.equal(confirmUninstall?.disabled, false);
      confirmUninstall.click();
      await waitFor(() => readInstalledIndex({ stateDir }).plugins['agy-daddy.nativedemo'] === undefined && !fs.existsSync(targetNativeDir));

      assert.equal(readInstalledIndex({ stateDir }).plugins['agy-daddy.nativedemo'], undefined);
      assert.equal(fs.existsSync(targetNativeDir), false);
    } finally {
      await uiHost.dispose();
    }
  } finally {
    await daemon.stop();
    await cdpHarness.cleanup();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('全屏插件市场搜索 T1 插件、三项高危权限确认弹窗与免重启热加载挂载', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-market-t1-'));
  const stateDir = path.join(root, 'state');
  const pluginsDir = path.join(root, 'plugins');
  const emptyWs = path.join(root, 'empty-ws');
  const originDir = path.join(root, 'origin-design-plugin');
  const registryPath = path.join(root, 'registry.json');
  fs.mkdirSync(emptyWs, { recursive: true });
  fs.mkdirSync(path.join(originDir, 'src'), { recursive: true });

  fs.writeFileSync(path.join(originDir, 'package.json'), JSON.stringify({
    name: 'agy-plugin-design',
    version: '0.1.0'
  }, null, 2));
  fs.writeFileSync(path.join(originDir, 'agy-plugin.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'hubo1989.design',
    publisher: 'hubo1989',
    version: '0.1.0',
    displayName: { 'zh-CN': 'Agy Design Studio', en: 'Agy Design Studio' },
    description: '本地优先的 Antigravity 可视化设计工作台',
    category: 'design',
    tags: ['design', 'slides', 'canvas'],
    engines: { agyDaddy: '^1.0.0', antigravity: '>=2.32.0' },
    main: './src/node.js',
    renderer: './src/renderer.js',
    world: 'isolated',
    permissions: ['dom:read', 'dom:write', 'rpc:read', 'fs:user-files', 'net:listen', 'process:spawn'],
    contributes: { 'topbar.units': [{ id: 'design', order: 48 }] }
  }, null, 2));
  fs.writeFileSync(path.join(originDir, 'src', 'node.js'), `
'use strict';
async function activate() {}
async function deactivate() {}
module.exports = { activate, deactivate };
`);
  fs.writeFileSync(path.join(originDir, 'src', 'renderer.js'), `
'use strict';
let stop = null;
function mount(ctx) {
  stop = ctx.topbar.registerUnit({ id: 'design', order: 48, label: 'Design' });
}
function dispose() {
  if (typeof stop === 'function') stop();
  stop = null;
}
module.exports = { mount, dispose };
`);

  execFileSync('git', ['init', '-b', 'main'], { cwd: originDir });
  execFileSync('git', ['config', 'user.email', 'test@agy-daddy.local'], { cwd: originDir });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: originDir });
  execFileSync('git', ['add', '.'], { cwd: originDir });
  execFileSync('git', ['commit', '-m', 'init v0.1.0'], { cwd: originDir });

  fs.writeFileSync(registryPath, JSON.stringify({
    schemaVersion: 1,
    organization: 'agy-daddy',
    plugins: [
      {
        shortName: 'design',
        id: 'hubo1989.design',
        publisher: 'hubo1989',
        name: 'Agy Design Studio',
        version: '0.1.0',
        layer: 4,
        category: 'design',
        tags: ['design', 'slides', 'canvas'],
        trustLevel: 'T1',
        defaultEnabled: false,
        external: true,
        repo: `file://${originDir}`,
        ref: 'v0.1.0',
        permissions: ['dom:read', 'dom:write', 'rpc:read', 'fs:user-files', 'net:listen', 'process:spawn'],
        description: '本地优先的 Antigravity 可视化设计工作台'
      }
    ]
  }, null, 2));

  const cdpHarness = await createLocalCdpHarness();
  const daemon = new AgyDaddyDaemon({
    stateDir,
    pluginsDir,
    registryPath,
    workspaceRoot: emptyWs,
    origin: '*',
    WebSocket: cdpHarness.MockCdpWebSocket,
    cdpOptions: { ports: [cdpHarness.cdpPort], allowLsof: false }
  });

  try {
    const started = await daemon.start();
    const inj = await daemon.injectActiveTargets();
    assert.equal(inj.targetsInjected, 1);

    const listRes = await postHost(started.port, daemon.bridge.hostToken, '/host/plugins', {});
    const catItem = listRes.data.catalog.find((c) => c.id === 'hubo1989.design');
    assert.ok(catItem);
    assert.equal(catItem.version, '0.1.0');
    assert.equal(catItem.category, 'design');
    assert.deepEqual(catItem.tags, ['design', 'slides', 'canvas']);
    assert.equal(catItem.permissions.length, 6);

    const uiDoc = createMockDocument();
    const uiWin = { location: { href: 'https://127.0.0.1:51410/' } };
    const uiHost = createHostRuntime({
      document: uiDoc,
      window: uiWin,
      fetch: globalThis.fetch,
      anchorsRegistry: loadAnchorsRegistry(),
      bridgePort: started.port,
      hostToken: daemon.bridge.hostToken
    });

    try {
      uiHost.toggleSettingsPanel(true);
      const shadow = uiDoc.getElementById('agy-daddy-host').shadowRoot;
      await waitFor(() => Boolean(shadow.querySelector('#agy-open-discover-btn')));

      // 进入全屏插件市场页
      shadow.querySelector('#agy-open-discover-btn').click();
      await waitFor(() => Boolean(shadow.querySelector('#agy-marketplace-full-grid')));

      // 通过 tag/shortName 检索命中 Agy Design Studio
      const searchInp = shadow.querySelector('#agy-settings-search');
      searchInp.value = 'slides';
      searchInp.dispatchEvent({ type: 'input' });
      assert.ok(shadow.querySelector('[data-catalog-id="hubo1989.design"]'));

      searchInp.value = 'design';
      searchInp.dispatchEvent({ type: 'input' });
      const installBtn = shadow.querySelector('[data-catalog-install="hubo1989.design"]');
      assert.ok(installBtn);

      // 点击安装应在全屏市场页原地弹出 #agy-perm-confirm-box 并完整显示 3 项高危权限（中文标签）
      installBtn.click();
      await waitFor(() => Boolean(shadow.querySelector('#agy-perm-confirm-box')));

      const permBox = shadow.querySelector('#agy-perm-confirm-box');
      assert.ok(permBox, 'Expected #agy-perm-confirm-box in full marketplace view');
      const chipTexts = permBox.querySelectorAll('.ag-chip').map((el) => el.textContent);
      assert.ok(chipTexts.includes('启动外部子进程'), `Missing 启动外部子进程 in ${JSON.stringify(chipTexts)}`);
      assert.ok(chipTexts.includes('读取工作区文件'), `Missing 读取工作区文件 in ${JSON.stringify(chipTexts)}`);
      assert.ok(chipTexts.includes('监听本地网络端口'), `Missing 监听本地网络端口 in ${JSON.stringify(chipTexts)}`);

      // 点击「授权并安装」完成安装（含 ref tag 未创建回退默认分支）并热加载挂载顶栏
      shadow.querySelector('#agy-perm-confirm-btn').click();
      await waitFor(() => daemon.activePlugins.has('hubo1989.design'));

      assert.equal(daemon.activePlugins.has('hubo1989.design'), true);
      const getBarTexts = () => cdpHarness.mockDoc.getElementById('agy-daddy-host')
        .shadowRoot.querySelector('#agy-topbar-slots').children.map((c) => c.textContent);
      assert.ok(getBarTexts().includes('Design'), 'Expected Design topbar unit mounted via hot reload');
    } finally {
      await uiHost.dispose();
    }
  } finally {
    await daemon.stop();
    await cdpHarness.cleanup();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('本地插件安装入口「浏览」按钮：打开系统文件管理器回填路径、处理取消/错误并校验 T0 权限边界', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-install-browse-'));
  const stateDir = path.join(root, 'state');
  const pluginsDir = path.join(root, 'plugins');
  const localPluginDir = path.join(root, 'my-local-plugin');
  fs.mkdirSync(stateDir, { recursive: true });
  fs.mkdirSync(pluginsDir, { recursive: true });
  fs.mkdirSync(path.join(localPluginDir, 'src'), { recursive: true });

  fs.writeFileSync(path.join(localPluginDir, 'agy-plugin.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'third.localbrowse',
    publisher: 'third',
    version: '1.0.0',
    license: 'MIT',
    displayName: { 'zh-CN': '本地浏览插件', en: 'Local Browse Plugin' },
    description: { 'zh-CN': '测试本地浏览安装', en: 'Test local browse install' },
    engines: { agyDaddy: '^1.0.0', antigravity: '>=2.32.0' },
    main: './src/node.js',
    renderer: './src/renderer.js',
    permissions: ['dom:read']
  }));
  fs.writeFileSync(path.join(localPluginDir, 'src', 'node.js'), 'module.exports = { activate() {}, deactivate() {} };\n');
  fs.writeFileSync(path.join(localPluginDir, 'src', 'renderer.js'), 'module.exports = { mount() { return () => {}; } };\n');

  const browseCalls = [];
  let nextBrowseResult = { ok: true, cancelled: false, path: localPluginDir };

  const daemon = new AgyDaddyDaemon({
    stateDir,
    pluginsDir,
    workspaceRoot: root,
    plugins: [],
    browseLocalPluginFn: async (opts) => {
      browseCalls.push(opts);
      return nextBrowseResult;
    }
  });

  try {
    const started = await daemon.start();

    // 权限边界：非 T0 插件通过 host.control 调用 /host/plugins/browse 必须被拒绝
    const t2ControlApi = daemon.buildInProcessHostApi(
      'third.untrusted',
      { id: 'third.untrusted', version: '1.0.0', trustLevel: 'T2' },
      { granted: ['host:control'] }
    );
    await assert.rejects(
      () => t2ControlApi.control.invoke('/host/plugins/browse', {}),
      (err) => /HOST_CONTROL_PERMISSION_DENIED|HOST_CONTROL_ROUTE_BLOCKED/.test(String(err?.code || err?.message || ''))
    );

    const uiDoc = createMockDocument();
    const uiWin = { location: { href: 'https://127.0.0.1:51410/' } };
    const uiHost = createHostRuntime({
      document: uiDoc,
      window: uiWin,
      fetch: globalThis.fetch,
      anchorsRegistry: loadAnchorsRegistry(),
      bridgePort: started.port,
      hostToken: daemon.bridge.hostToken
    });

    try {
      uiHost.toggleSettingsPanel(true);
      const shadow = uiDoc.getElementById('agy-daddy-host').shadowRoot;
      await waitFor(() => Boolean(shadow.querySelector('#agy-open-discover-btn')));
      shadow.querySelector('#agy-open-discover-btn').click();
      await waitFor(() => Boolean(shadow.querySelector('#agy-marketplace-local-install-btn')));
      shadow.querySelector('#agy-marketplace-local-install-btn').click();
      await waitFor(() => Boolean(shadow.querySelector('#agy-plugin-install-browse-btn')));

      const browseBtn = shadow.querySelector('#agy-plugin-install-browse-btn');
      const installInput = shadow.querySelector('#agy-plugin-install-input');
      const modeBtn = shadow.querySelector('#agy-install-mode-btn');
      const installRow = browseBtn.parentElement;
      assert.ok(browseBtn.querySelector('svg'), 'Browse button should render a folder SVG icon');
      assert.equal(browseBtn.textContent, '浏览');
      // 位置位于输入框右侧、模式切换按钮左侧
      assert.equal(installRow.children.indexOf(browseBtn), installRow.children.indexOf(installInput) + 1);
      assert.equal(installRow.children.indexOf(modeBtn), installRow.children.indexOf(browseBtn) + 1);

      // 1. 点击浏览 -> 选中目录后自动回填到输入框
      browseBtn.click();
      await waitFor(() => shadow.querySelector('#agy-plugin-install-input')?.value === localPluginDir);
      assert.equal(browseCalls.length, 1);
      assert.equal(browseCalls[0].prompt, '选择本地插件目录');
      assert.equal(shadow.querySelector('#agy-plugin-install-browse-btn').disabled, false);

      // 2. 再次浏览并取消 -> 保留输入框现有路径，并把当前路径作为 defaultPath 传给后端
      nextBrowseResult = { ok: true, cancelled: true, path: '' };
      shadow.querySelector('#agy-plugin-install-browse-btn').click();
      await waitFor(() => browseCalls.length === 2 && shadow.querySelector('#agy-plugin-install-browse-btn').disabled === false);
      assert.equal(browseCalls[1].defaultPath, localPluginDir);
      assert.equal(shadow.querySelector('#agy-plugin-install-input').value, localPluginDir);

      // 3. 浏览失败 -> 显示错误提示且按钮恢复可用
      nextBrowseResult = { ok: false, cancelled: false, path: '', error: 'picker unavailable' };
      shadow.querySelector('#agy-plugin-install-browse-btn').click();
      await waitFor(() => Boolean(shadow.querySelector('.ag-manage-toast[data-tone="error"]')));
      assert.match(shadow.querySelector('.ag-manage-toast[data-tone="error"]').textContent, /picker unavailable/);
      assert.equal(shadow.querySelector('#agy-plugin-install-browse-btn').disabled, false);

      // 4. 直接使用已回填的本地路径触发安装（会进入权限确认或直接完成）
      shadow.querySelector('#agy-plugin-install-btn').click();
      await waitFor(() => Boolean(shadow.querySelector('#agy-perm-confirm-btn')) || daemon.activePlugins.has('third.localbrowse'));
    } finally {
      await uiHost.dispose();
    }

    // 5. 测试默认 browseLocalPluginDirectory 在 AGY_DADDY_TEST_DIR_DIALOG_RESULT 下的行为
    const plainDaemon = new AgyDaddyDaemon({
      stateDir,
      pluginsDir,
      workspaceRoot: root,
      plugins: []
    });
    const prevEnv = process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT;
    try {
      process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT = `${localPluginDir}/`;
      const picked = await plainDaemon.browseLocalPluginDirectory({ prompt: 'Select' });
      assert.deepEqual(picked, { ok: true, cancelled: false, path: localPluginDir });

      process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT = '__CANCEL__';
      const cancelled = await plainDaemon.browseLocalPluginDirectory({ prompt: 'Select' });
      assert.deepEqual(cancelled, { ok: true, cancelled: true, path: '' });
    } finally {
      if (prevEnv === undefined) delete process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT;
      else process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT = prevEnv;
    }
  } finally {
    await daemon.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('底座 Antigravity 路径配置项：高度样式防拉伸 + 浏览选择应用 + 插件修复路径浏览', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-target-app-browse-'));
  const stateDir = path.join(root, 'state');
  const pluginsDir = path.join(root, 'plugins');
  const fakeAppPath = path.join(root, 'Antigravity.app');
  fs.mkdirSync(fakeAppPath, { recursive: true });
  const relinkDir = path.join(root, 'relinked-plugin');
  fs.mkdirSync(relinkDir, { recursive: true });

  const appBrowseCalls = [];
  let nextAppBrowseResult = { ok: true, cancelled: false, path: fakeAppPath };
  const dirBrowseCalls = [];
  let nextDirBrowseResult = { ok: true, cancelled: false, path: relinkDir };

  const daemon = new AgyDaddyDaemon({
    stateDir,
    pluginsDir,
    workspaceRoot: root,
    plugins: [],
    browseTargetAppFn: async (opts) => {
      appBrowseCalls.push(opts);
      return nextAppBrowseResult;
    },
    browseLocalPluginFn: async (opts) => {
      dirBrowseCalls.push(opts);
      return nextDirBrowseResult;
    }
  });

  try {
    const started = await daemon.start();

    // 权限边界：非 T0 插件调用 /host/target-app/browse 必须被拒绝
    const t2ControlApi = daemon.buildInProcessHostApi(
      'third.untrusted',
      { id: 'third.untrusted', version: '1.0.0', trustLevel: 'T2' },
      { granted: ['host:control'] }
    );
    await assert.rejects(
      () => t2ControlApi.control.invoke('/host/target-app/browse', {}),
      (err) => /HOST_CONTROL_PERMISSION_DENIED|HOST_CONTROL_ROUTE_BLOCKED/.test(String(err?.code || err?.message || ''))
    );

    const uiDoc = createMockDocument();
    const uiWin = { location: { href: 'https://127.0.0.1:51410/' } };
    const uiHost = createHostRuntime({
      document: uiDoc,
      window: uiWin,
      fetch: globalThis.fetch,
      anchorsRegistry: loadAnchorsRegistry(),
      bridgePort: started.port,
      hostToken: daemon.bridge.hostToken,
      pluginMeta: {
        'broken.local': {
          id: 'broken.local',
          displayName: 'Broken Local Plugin',
          enabled: true,
          active: false,
          installHealth: { status: 'missing', repairCandidates: [] }
        }
      }
    });

    try {
      // 1. 打开底座高级配置，验证 Antigravity 路径行样式与浏览按钮
      await uiHost.openSettings({ tab: 'appearance' });
      const shadow = uiDoc.getElementById('agy-daddy-host').shadowRoot;
      await waitFor(() => Boolean(shadow.querySelector('#agy-advanced-settings-toggle')));
      shadow.querySelector('#agy-advanced-settings-toggle').click();
      await waitFor(() => Boolean(shadow.querySelector('#agy-target-app-path-row')));

      const targetRow = shadow.querySelector('#agy-target-app-path-row');
      const targetInput = shadow.querySelector('#agy-target-app-path-input');
      const browseBtn = shadow.querySelector('#agy-target-app-path-browse-btn');
      const saveBtn = shadow.querySelector('#agy-target-app-path-save-btn');
      const targetCtrl = browseBtn.parentElement;

      assert.equal(targetRow.style.flexDirection, 'column');
      assert.equal(targetCtrl.className, 'ag-target-app-ctrl', 'Should use dedicated class without column flex-basis: 240px');
      assert.equal(targetCtrl.style.flex, '0 0 auto');
      assert.ok(browseBtn.querySelector('svg'), 'Browse button should render a folder SVG icon');
      assert.equal(browseBtn.textContent, '浏览');
      assert.equal(targetCtrl.children.indexOf(browseBtn), targetCtrl.children.indexOf(targetInput) + 1);
      assert.equal(targetCtrl.children.indexOf(saveBtn), targetCtrl.children.indexOf(browseBtn) + 1);

      // 点击浏览 -> 回填 .app 路径
      browseBtn.click();
      await waitFor(() => shadow.querySelector('#agy-target-app-path-input')?.value === fakeAppPath);
      assert.equal(appBrowseCalls.length, 1);
      assert.equal(appBrowseCalls[0].prompt, '选择 Antigravity 应用或可执行文件');
      assert.equal(shadow.querySelector('#agy-target-app-path-browse-btn').disabled, false);

      // 再次点击浏览并取消 -> 保留当前输入框内容
      nextAppBrowseResult = { ok: true, cancelled: true, path: '' };
      shadow.querySelector('#agy-target-app-path-browse-btn').click();
      await waitFor(() => appBrowseCalls.length === 2 && shadow.querySelector('#agy-target-app-path-browse-btn').disabled === false);
      assert.equal(appBrowseCalls[1].defaultPath, fakeAppPath);
      assert.equal(shadow.querySelector('#agy-target-app-path-input').value, fakeAppPath);

      // 浏览失败 -> 展示错误提示且恢复按钮可用
      nextAppBrowseResult = { ok: false, cancelled: false, path: '', error: 'app picker failed' };
      shadow.querySelector('#agy-target-app-path-browse-btn').click();
      await waitFor(() => Boolean(shadow.querySelector('#agy-target-app-path-error')));
      assert.match(shadow.querySelector('#agy-target-app-path-error').textContent, /app picker failed/);
      assert.equal(shadow.querySelector('#agy-target-app-path-browse-btn').disabled, false);

      // 2. 插件详情页：缺失路径修复行提供「浏览」按钮并回填路径
      await uiHost.openSettings({ tab: 'plugins', pluginId: 'broken.local' });
      await waitFor(() => Boolean(shadow.querySelector('#agy-plugin-repair-path-browse-btn')));
      const repairInput = shadow.querySelector('#agy-plugin-repair-path-input');
      const repairBrowseBtn = shadow.querySelector('#agy-plugin-repair-path-browse-btn');
      const relinkBtn = shadow.querySelector('[data-diag-relink="broken.local"]');
      assert.ok(repairBrowseBtn.querySelector('svg'));
      assert.equal(repairBrowseBtn.parentElement.children.indexOf(repairBrowseBtn), repairBrowseBtn.parentElement.children.indexOf(repairInput) + 1);
      assert.equal(repairBrowseBtn.parentElement.children.indexOf(relinkBtn), repairBrowseBtn.parentElement.children.indexOf(repairBrowseBtn) + 1);

      repairBrowseBtn.click();
      await waitFor(() => shadow.querySelector('#agy-plugin-repair-path-input')?.value === relinkDir);
      assert.equal(dirBrowseCalls.length, 1);
    } finally {
      await uiHost.dispose();
    }

    // 3. 测试默认 browseTargetAppPath 在 AGY_DADDY_TEST_APP_DIALOG_RESULT 下的行为
    const plainDaemon = new AgyDaddyDaemon({
      stateDir,
      pluginsDir,
      workspaceRoot: root,
      plugins: []
    });
    const prevAppEnv = process.env.AGY_DADDY_TEST_APP_DIALOG_RESULT;
    try {
      process.env.AGY_DADDY_TEST_APP_DIALOG_RESULT = `${fakeAppPath}/`;
      const picked = await plainDaemon.browseTargetAppPath({ prompt: 'Select App' });
      assert.deepEqual(picked, { ok: true, cancelled: false, path: fakeAppPath });

      process.env.AGY_DADDY_TEST_APP_DIALOG_RESULT = '__CANCEL__';
      const cancelled = await plainDaemon.browseTargetAppPath({ prompt: 'Select App' });
      assert.deepEqual(cancelled, { ok: true, cancelled: true, path: '' });
    } finally {
      if (prevAppEnv === undefined) delete process.env.AGY_DADDY_TEST_APP_DIALOG_RESULT;
      else process.env.AGY_DADDY_TEST_APP_DIALOG_RESULT = prevAppEnv;
    }
  } finally {
    await daemon.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Plugin Detail UI: T1 fs:user-files 插件提供工作区动态读写授权卡片、浏览选择、一键授权与移除', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-fs-grants-ui-')));
  const stateDir = path.join(root, 'state');
  const pluginsDir = path.join(root, 'plugins');
  const wsOne = path.join(root, 'Workspace One');
  const wsTwo = path.join(root, 'Workspace Two');
  const t1Dir = path.join(pluginsDir, 'community.ws-ui-demo');
  const t0Dir = path.join(pluginsDir, 'agy-daddy.t0-demo');
  for (const d of [stateDir, pluginsDir, wsOne, wsTwo, path.join(t1Dir, 'src'), path.join(t0Dir, 'src')]) {
    fs.mkdirSync(d, { recursive: true });
  }

  fs.writeFileSync(path.join(t1Dir, 'agy-plugin.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'community.ws-ui-demo',
    publisher: 'community',
    version: '1.0.0',
    displayName: 'WS UI Demo',
    engines: { agyDaddy: '^1.0.0' },
    activationEvents: ['onStartup'],
    main: './src/node.js',
    permissions: ['fs:plugin-data', 'fs:user-files']
  }, null, 2));
  fs.writeFileSync(path.join(t1Dir, 'src', 'node.js'), `'use strict';\nexports.activate = async () => {};\n`);

  fs.writeFileSync(path.join(t0Dir, 'agy-plugin.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'agy-daddy.t0-demo',
    publisher: 'agy-daddy',
    version: '1.0.0',
    displayName: 'T0 Demo',
    engines: { agyDaddy: '^1.0.0' },
    activationEvents: ['onStartup'],
    main: './src/node.js',
    permissions: ['fs:plugin-data', 'fs:user-files']
  }, null, 2));
  fs.writeFileSync(path.join(t0Dir, 'src', 'node.js'), `'use strict';\nexports.activate = async () => {};\n`);

  const browseCalls = [];
  const daemon = new AgyDaddyDaemon({
    stateDir,
    pluginsDir,
    homeDir: root,
    workspaceRoots: [wsOne, wsTwo],
    retryTransientOnStart: false,
    browseLocalPluginFn: async (opts) => {
      browseCalls.push(opts);
      return { ok: true, cancelled: false, path: wsTwo };
    },
    plugins: [
      {
        id: 'community.ws-ui-demo',
        installPath: t1Dir,
        enabled: true,
        trustLevel: 'T1',
        grantedPermissions: ['fs:plugin-data', 'fs:user-files']
      },
      {
        id: 'agy-daddy.t0-demo',
        installPath: t0Dir,
        enabled: true,
        trustLevel: 'T0',
        grantedPermissions: ['fs:plugin-data', 'fs:user-files']
      }
    ]
  });

  try {
    const started = await daemon.start();
    const uiDoc = createMockDocument();
    const uiWin = { location: { href: 'https://127.0.0.1:51410/' } };
    const uiHost = createHostRuntime({
      document: uiDoc,
      window: uiWin,
      fetch: globalThis.fetch,
      anchorsRegistry: loadAnchorsRegistry(),
      bridgePort: started.port,
      hostToken: daemon.bridge.hostToken,
      xworldNonce: 'test-ws-perm',
      locale: 'zh-CN'
    });

    try {
      uiHost.toggleSettingsPanel(true);
      const shadow = uiDoc.getElementById('agy-daddy-host').shadowRoot;
      await waitFor(() => Boolean(shadow.querySelector('[data-plugin-detail="community.ws-ui-demo"]')));
      shadow.querySelector('[data-plugin-detail="community.ws-ui-demo"]').click();
      await waitFor(() => Boolean(shadow.querySelector('#agy-plugin-fs-write-grants-card')));

      // 1. 初始为空，且展示已知工作区一键授权按钮
      assert.ok(shadow.querySelector('#agy-fs-grant-empty'));
      const quickBtnOne = shadow.querySelector(`[data-fs-grant-quick-add="${wsOne}"]`);
      assert.ok(quickBtnOne, 'known workspace quick-add button should be rendered');

      // 2. 点击已知工作区一键授权 -> 落盘并热重载
      quickBtnOne.click();
      await waitFor(() => Boolean(shadow.querySelector(`[data-fs-grant-item="${wsOne}"]`)));
      assert.deepEqual(daemon.getPluginApprovedWritePaths('community.ws-ui-demo'), [wsOne]);

      // 3. 点击浏览按钮 -> 回填 wsTwo，再点「授权读写」添加
      shadow.querySelector('#agy-fs-grant-browse-btn').click();
      await waitFor(() => shadow.querySelector('#agy-fs-grant-path-input').value === wsTwo);
      assert.equal(browseCalls.length, 1);

      shadow.querySelector('#agy-fs-grant-add-btn').click();
      await waitFor(() => Boolean(shadow.querySelector(`[data-fs-grant-item="${wsTwo}"]`)));
      assert.deepEqual(daemon.getPluginApprovedWritePaths('community.ws-ui-demo'), [wsOne, wsTwo]);

      // 4. 提交受保护目录 -> 展示明确错误提示
      const inputEl = shadow.querySelector('#agy-fs-grant-path-input');
      inputEl.value = path.join(root, '.config');
      inputEl.dispatchEvent({ type: 'input', target: inputEl });
      shadow.querySelector('#agy-fs-grant-add-btn').click();
      await waitFor(() => Boolean(shadow.querySelector('#agy-fs-grant-error')));

      // 5. 移除 wsOne -> 从列表与持久化文件中撤销
      shadow.querySelector(`[data-fs-grant-remove="${wsOne}"]`).click();
      await waitFor(() => !shadow.querySelector(`[data-fs-grant-item="${wsOne}"]`));
      assert.deepEqual(daemon.getPluginApprovedWritePaths('community.ws-ui-demo'), [wsTwo]);

      // 6. T0 插件不显示工作区动态写授权卡片
      shadow.querySelector('#agy-detail-back-btn').click();
      await waitFor(() => Boolean(shadow.querySelector('[data-plugin-detail="agy-daddy.t0-demo"]')));
      shadow.querySelector('[data-plugin-detail="agy-daddy.t0-demo"]').click();
      await waitFor(() => Boolean(shadow.querySelector('#agy-detail-meta-card')));
      assert.equal(shadow.querySelector('#agy-plugin-fs-write-grants-card'), null);

      // 7. 跨世界 permissions.requestWorkspaceAccess 弹窗：覆盖拒绝、取消、同意只读、同意读写与撤销
      const xworldCh = '__agy_xworld_test-ws-perm';
      const sendXworldPerm = (action, payload) => new Promise((resolve, reject) => {
        const reqId = `req-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const timer = setTimeout(() => {
          uiDoc.removeEventListener(xworldCh, onReply);
          reject(new Error(`xworld timeout: ${action}`));
        }, 5000);
        const onReply = (ev) => {
          const d = ev?.detail;
          if (!d || d.direction !== 'to-isolated' || d.reqId !== reqId || !d.reply) return;
          clearTimeout(timer);
          uiDoc.removeEventListener(xworldCh, onReply);
          if (d.reply.ok) resolve(d.reply.value);
          else reject(new Error(d.reply.error || 'xworld error'));
        };
        uiDoc.addEventListener(xworldCh, onReply);
        uiDoc.dispatchEvent({
          type: xworldCh,
          detail: {
            direction: 'to-main',
            reqId,
            pluginId: 'community.ws-ui-demo',
            action,
            ...payload
          }
        });
      });

      // 7a. 拒绝只读授权
      const pDeny = sendXworldPerm('permissions.requestWorkspaceAccess', { path: wsOne, access: 'read', reason: 'Read workspace designs' });
      await waitFor(() => Boolean(shadow.querySelector('#agy-ws-perm-modal')));
      shadow.querySelector('[data-ws-perm-action="deny"]').click();
      const resDeny = await pDeny;
      assert.equal(resDeny.ok, true);
      assert.equal(resDeny.status, 'denied');
      assert.deepEqual(daemon.getPluginApprovedReadPaths('community.ws-ui-demo'), []);

      // 7b. 取消只读授权
      const pCancel = sendXworldPerm('permissions.requestWorkspaceAccess', { path: wsOne, access: 'read' });
      await waitFor(() => Boolean(shadow.querySelector('#agy-ws-perm-modal')));
      shadow.querySelector('[data-ws-perm-action="cancel"]').click();
      const resCancel = await pCancel;
      assert.equal(resCancel.ok, true);
      assert.equal(resCancel.status, 'cancelled');

      // 7c. 同意只读授权 -> level = read-only
      const pRead = sendXworldPerm('permissions.requestWorkspaceAccess', { path: wsOne, access: 'read' });
      await waitFor(() => Boolean(shadow.querySelector('#agy-ws-perm-modal')));
      shadow.querySelector('[data-ws-perm-action="approve"]').click();
      const resRead = await pRead;
      assert.equal(resRead.ok, true);
      assert.equal(resRead.status, 'approved');
      assert.equal(resRead.level, 'read-only');
      assert.deepEqual(daemon.getPluginApprovedReadPaths('community.ws-ui-demo'), [wsOne]);
      assert.equal(daemon.getPluginApprovedWritePaths('community.ws-ui-demo').includes(wsOne), false);

      // 7d. 同意写入授权 -> level = read-write
      const pWrite = sendXworldPerm('permissions.requestWorkspaceAccess', { path: wsOne, access: 'write' });
      await waitFor(() => Boolean(shadow.querySelector('#agy-ws-perm-modal')));
      shadow.querySelector('[data-ws-perm-action="approve"]').click();
      const resWrite = await pWrite;
      assert.equal(resWrite.ok, true);
      assert.equal(resWrite.status, 'approved');
      assert.equal(resWrite.level, 'read-write');
      assert.equal(daemon.getPluginApprovedWritePaths('community.ws-ui-demo').includes(wsOne), true);

      // 7e. 撤销写入权限 -> 回落 read-only
      const pRevokeW = sendXworldPerm('permissions.revokeWorkspaceAccess', { path: wsOne, access: 'write' });
      await waitFor(() => Boolean(shadow.querySelector('#agy-ws-perm-modal')));
      shadow.querySelector('[data-ws-perm-action="approve"]').click();
      const resRevokeW = await pRevokeW;
      assert.equal(resRevokeW.ok, true);
      assert.equal(resRevokeW.status, 'approved');
      assert.equal(resRevokeW.level, 'read-only');
      assert.equal(daemon.getPluginApprovedWritePaths('community.ws-ui-demo').includes(wsOne), false);
      assert.deepEqual(daemon.getPluginApprovedReadPaths('community.ws-ui-demo'), [wsOne]);
    } finally {
      await uiHost.dispose();
    }
  } finally {
    await daemon.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Plugin Detail UI: 读写授权预览仅显示4个工作区、支持一键授权全部/自动授权选项与全量工作区列表页切换', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-ws-all-ui-'));
  const stateDir = path.join(root, 'state');
  const pluginsDir = path.join(root, 'plugins');
  const pluginDir = path.join(pluginsDir, 'community.ws-list-demo');
  fs.mkdirSync(path.join(pluginDir, 'src'), { recursive: true });

  const workspaces = [];
  for (let i = 1; i <= 6; i++) {
    const dir = path.join(root, `project-item-${i}`);
    fs.mkdirSync(dir, { recursive: true });
    workspaces.push(path.resolve(dir));
  }

  fs.writeFileSync(path.join(pluginDir, 'agy-plugin.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'community.ws-list-demo',
    publisher: 'community',
    displayName: 'WS List Demo',
    version: '1.0.0',
    engines: { agyDaddy: '^1.0.0' },
    world: 'isolated',
    main: './src/node.js',
    permissions: ['fs:user-files']
  }));
  fs.writeFileSync(path.join(pluginDir, 'src', 'node.js'), 'exports.activate = async () => {};\n');

  const daemon = new AgyDaddyDaemon({
    stateDir,
    pluginsDir,
    homeDir: root,
    workspaceRoots: workspaces,
    retryTransientOnStart: false,
    plugins: [{
      id: 'community.ws-list-demo',
      installPath: pluginDir,
      enabled: true,
      trustLevel: 'T1',
      grantedPermissions: ['fs:plugin-data', 'fs:user-files']
    }]
  });

  try {
    const started = await daemon.start();
    const uiDoc = createMockDocument();
    const uiWin = { location: { href: 'https://127.0.0.1:51410/' } };
    const uiHost = createHostRuntime({
      document: uiDoc,
      window: uiWin,
      fetch: globalThis.fetch,
      anchorsRegistry: loadAnchorsRegistry(),
      bridgePort: started.port,
      hostToken: daemon.bridge.hostToken,
      locale: 'zh-CN'
    });

    try {
      uiHost.toggleSettingsPanel(true);
      const shadow = uiDoc.getElementById('agy-daddy-host').shadowRoot;
      await waitFor(() => Boolean(shadow.querySelector('[data-plugin-detail="community.ws-list-demo"]')));
      shadow.querySelector('[data-plugin-detail="community.ws-list-demo"]').click();
      await waitFor(() => Boolean(shadow.querySelector('#agy-plugin-fs-write-grants-card')));

      // 1. 详情页列表区仅展示 4 个工作区，且展示「查看全部工作区」按钮
      const previewRows = shadow.querySelectorAll('#agy-fs-grant-list [data-fs-ws-row]');
      assert.equal(previewRows.length, 4);
      const viewAllBtn = shadow.querySelector('#agy-fs-grant-view-all-btn');
      assert.ok(viewAllBtn, 'View all workspaces button must be rendered');
      assert.match(viewAllBtn.textContent, /6/);

      // 2. 点击「查看全部工作区」进入全部工作区列表页，逐行展示全部 6 个工作区（项目名 + 路径 + 状态 + 切换控件）
      viewAllBtn.click();
      await waitFor(() => Boolean(shadow.querySelector('#agy-fs-grants-all-view')));
      const allRows = shadow.querySelectorAll('#agy-fs-grants-all-list [data-fs-ws-row]');
      assert.equal(allRows.length, 6);
      const row1 = shadow.querySelector(`[data-fs-ws-row="${workspaces[0]}"]`);
      assert.ok(row1);
      assert.equal(row1.querySelector('.ag-fs-ws-name').textContent, 'project-item-1');
      assert.equal(row1.querySelector('.ag-fs-ws-path').textContent, workspaces[0]);
      assert.equal(row1.querySelector('[data-fs-ws-badge]').textContent, '未授权');

      // 3. 单行切换为「仅可读」与「可读写」
      const row2RoBtn = shadow.querySelector(`[data-fs-ws-row="${workspaces[1]}"] [data-fs-ws-set-level="read-only"]`);
      row2RoBtn.click();
      await waitFor(() => shadow.querySelector(`[data-fs-ws-row="${workspaces[1]}"]`)?.getAttribute('data-fs-grant-level') === 'read-only');
      assert.deepEqual(daemon.getPluginApprovedReadPaths('community.ws-list-demo'), [workspaces[1]]);
      assert.deepEqual(daemon.getPluginApprovedWritePaths('community.ws-list-demo'), []);

      // 4. 开启「新增工作区默认授予读写权限」开关
      const autoToggle = shadow.querySelector('#agy-fs-grant-auto-toggle');
      assert.ok(autoToggle);
      autoToggle.checked = true;
      autoToggle.dispatchEvent({ type: 'change', target: autoToggle });
      await waitFor(() => (
        daemon.getPluginFsGrantPolicy('community.ws-list-demo').autoGrantNewWorkspaces === true
        && shadow.querySelector('#agy-fs-grant-all-btn')?.disabled === false
      ));

      // 5. 点击「一键授权所有已知工作区」-> 全部 6 个工作区变为 read-write
      shadow.querySelector('#agy-fs-grant-all-btn').click();
      await waitFor(() => (
        daemon.getPluginApprovedWritePaths('community.ws-list-demo').length === 6
        && Array.from(shadow.querySelectorAll('#agy-fs-grants-all-list [data-fs-ws-row]')).every(
          (r) => r.getAttribute('data-fs-grant-level') === 'read-write'
        )
      ));
      const updatedAllRows = shadow.querySelectorAll('#agy-fs-grants-all-list [data-fs-ws-row]');
      assert.equal(updatedAllRows.length, 6);
      for (const r of updatedAllRows) {
        assert.equal(r.getAttribute('data-fs-grant-level'), 'read-write');
      }

      // 6. 点击返回按钮回到插件详情页，仍仅显示 4 个工作区
      shadow.querySelector('#agy-fs-grants-all-back-btn').click();
      await waitFor(() => Boolean(shadow.querySelector('#agy-plugin-fs-write-grants-card')));
      assert.equal(shadow.querySelectorAll('#agy-fs-grant-list [data-fs-ws-row]').length, 4);
      assert.equal(shadow.querySelector('#agy-fs-grant-auto-toggle').checked, true);
    } finally {
      await uiHost.dispose();
    }
  } finally {
    await daemon.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
