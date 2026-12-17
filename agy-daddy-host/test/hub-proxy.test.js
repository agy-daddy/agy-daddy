'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const { DynamicBridgeServer } = require('../src/core/bridge');
const { HubProxyServer } = require('../src/core/hub-proxy');
const { HubProxyInjector, HUB_SKIP_REASON } = require('../src/core/hub-injector');
const { AgyDaddyDaemon } = require('../src/core/daemon');
const { runHubCommand, extractBootstrapToken } = require('../src/core/hub-cli');

function makeTempDir(prefix = 'agy-hub-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createMockUpstreamHub() {
  const receivedRequests = [];
  const openSockets = new Set();
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      receivedRequests.push({
        method: req.method,
        url: req.url,
        headers: { ...req.headers },
        body
      });

      const urlPath = String(req.url || '/').split('?')[0];
      if (urlPath === '/' || urlPath.startsWith('/c/')) {
        const html = '<!doctype html><html><head><title>Hub</title></head><body><div id="root"></div></body></html>';
        const gz = zlib.gzipSync(Buffer.from(html, 'utf8'));
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Encoding': 'gzip',
          'Content-Length': String(gz.length)
        });
        res.end(gz);
        return;
      }

      if (urlPath === '/auth') {
        const port = server.address().port;
        const allowedOrigins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`]);
        if (!req.headers.origin || !allowedOrigins.has(req.headers.origin)) {
          res.writeHead(403, { 'Content-Type': 'text/plain' }).end('Forbidden Origin');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, sessionToken: 'sess-mock-123' }));
        return;
      }

      if (urlPath === '/rpc/stream') {
        res.writeHead(200, {
          'Content-Type': 'application/connect+json',
          'Cache-Control': 'no-cache'
        });
        res.write('{"chunk":1}\n');
        setTimeout(() => {
          res.write('{"chunk":2}\n');
          res.end();
        }, 25);
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, url: urlPath, host: req.headers.host, origin: req.headers.origin || null }));
    });
  });

  server.on('connection', (sock) => {
    openSockets.add(sock);
    sock.once('close', () => openSockets.delete(sock));
  });

  server.on('upgrade', (req, socket) => {
    openSockets.add(socket);
    socket.once('close', () => openSockets.delete(socket));
    const port = server.address().port;
    const expectedOrigin = `http://127.0.0.1:${port}`;
    if (req.headers.origin && req.headers.origin !== expectedOrigin) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    const key = String(req.headers['sec-websocket-key'] || '');
    const accept = crypto
      .createHash('sha1')
      .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
      .digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n'
      + 'Upgrade: websocket\r\n'
      + 'Connection: Upgrade\r\n'
      + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );
    socket.on('data', (buf) => {
      socket.write(buf);
    });
  });

  return {
    server,
    receivedRequests,
    async start() {
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      return server.address().port;
    },
    async stop() {
      for (const sock of Array.from(openSockets)) {
        try { sock.destroy(); } catch {}
      }
      openSockets.clear();
      await new Promise((resolve) => {
        server.close(() => resolve(undefined));
        server.closeAllConnections?.();
      });
    }
  };
}

function rawHttpRequest({ port, method = 'GET', path: reqPath = '/', headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      method,
      path: reqPath,
      agent: false,
      headers: { host: `127.0.0.1:${port}`, ...headers }
    }, (res) => {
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
    if (body) req.write(body);
    req.end();
  });
}

test('HubProxyServer: gzip HTML 注入、SPA 路由、流式 RPC、Origin 校验与无 token 泄露', async () => {
  const upstream = createMockUpstreamHub();
  const hubPort = await upstream.start();
  const bridge = new DynamicBridgeServer();
  await bridge.start(0);

  const secretCsrf = 'csrf-secret-should-never-leak';
  const secretPluginToken = 'plugin-token-should-never-leak';
  const tmpDir = makeTempDir();
  const bundlePath = path.join(tmpDir, 'host-renderer.js');
  fs.writeFileSync(bundlePath, 'globalThis.__TEST_HOST_RENDERER__ = true;', 'utf8');

  const proxy = new HubProxyServer({
    hubPort,
    bridge,
    hostBundlePath: bundlePath,
    getBootstrapPayload: () => ({
      hubProxyMode: true,
      bridgePort: bridge.port,
      hostToken: bridge.hostToken,
      plugins: [{ id: 'agy-daddy.demo', script: 'globalThis.__DEMO_MOUNTED__ = true;' }]
    })
  });

  const info = await proxy.start(0);
  try {
    assert.ok(info.port > 0);
    assert.ok(bridge.allowedOrigins.has(`http://127.0.0.1:${info.port}`));
    assert.ok(bridge.allowedOrigins.has(`http://localhost:${info.port}`));

    // 1. GET / 与 /c/conv-1 gzip HTML 注入，且不含任何 token
    for (const route of ['/', '/c/conv-1']) {
      const htmlRes = await rawHttpRequest({
        port: info.port,
        path: route,
        headers: { 'accept-encoding': 'gzip, deflate', accept: 'text/html' }
      });
      assert.equal(htmlRes.statusCode, 200);
      assert.equal(htmlRes.headers['content-encoding'], undefined);
      assert.match(htmlRes.body, /data-agy-daddy-hub-bootstrap="1"/);
      assert.match(htmlRes.body, /\/__agy_daddy\/bootstrap/);
      assert.ok(!htmlRes.body.includes(bridge.hostToken), 'GET / must not contain hostToken');
      assert.ok(!htmlRes.body.includes(secretCsrf), 'GET / must not contain csrfToken');
      assert.ok(!htmlRes.body.includes(secretPluginToken), 'GET / must not contain pluginToken');
      const headerStr = JSON.stringify(htmlRes.headers);
      assert.ok(!headerStr.includes(bridge.hostToken));
      assert.ok(!headerStr.includes(secretCsrf));
    }

    // 2. 非法跨站 Origin 在 /auth 与 RPC 被直接拒绝 403
    const evilAuth = await rawHttpRequest({
      port: info.port,
      method: 'POST',
      path: '/auth',
      headers: { origin: 'https://evil.com', 'content-type': 'application/json' },
      body: JSON.stringify({ bootstrapToken: 'abc' })
    });
    assert.equal(evilAuth.statusCode, 403);
    assert.equal(upstream.receivedRequests.some((r) => r.url === '/auth'), false);

    // 3. 合法反代 Origin 在 /auth 改写 Host/Origin 后通过
    const okAuth = await rawHttpRequest({
      port: info.port,
      method: 'POST',
      path: '/auth',
      headers: { origin: `http://127.0.0.1:${info.port}`, 'content-type': 'application/json' },
      body: JSON.stringify({ bootstrapToken: 'abc' })
    });
    assert.equal(okAuth.statusCode, 200);
    assert.equal(JSON.parse(okAuth.body).ok, true);

    // 4. 流式 RPC 不缓冲透传
    const streamRes = await rawHttpRequest({
      port: info.port,
      method: 'POST',
      path: '/rpc/stream',
      headers: { origin: `http://localhost:${info.port}`, 'content-type': 'application/connect+json' },
      body: '{}'
    });
    assert.equal(streamRes.statusCode, 200);
    assert.match(streamRes.body, /"chunk":1/);
    assert.match(streamRes.body, /"chunk":2/);

    // 5. 同源 host-renderer.js 与一次性 bootNonce 校验
    const rendererRes = await rawHttpRequest({ port: info.port, path: '/__agy_daddy/host-renderer.js' });
    assert.equal(rendererRes.statusCode, 200);
    assert.match(rendererRes.body, /__TEST_HOST_RENDERER__/);

    const htmlForNonce = await rawHttpRequest({ port: info.port, path: '/' });
    const nonceMatch = htmlForNonce.body.match(/var bootNonce = "([a-f0-9]+)"/);
    assert.ok(nonceMatch, 'bootstrap script should include bootNonce');
    const bootNonce = nonceMatch[1];

    const evilBoot = await rawHttpRequest({
      port: info.port,
      method: 'POST',
      path: '/__agy_daddy/bootstrap',
      headers: { origin: 'https://evil.com', 'content-type': 'application/json' },
      body: JSON.stringify({ bootNonce })
    });
    assert.equal(evilBoot.statusCode, 403);

    const okBoot = await rawHttpRequest({
      port: info.port,
      method: 'POST',
      path: '/__agy_daddy/bootstrap',
      headers: { origin: `http://127.0.0.1:${info.port}`, 'content-type': 'application/json' },
      body: JSON.stringify({ bootNonce })
    });
    assert.equal(okBoot.statusCode, 200);
    const bootJson = JSON.parse(okBoot.body);
    assert.equal(bootJson.bridgePort, bridge.port);
    assert.equal(bootJson.hostToken, bridge.hostToken);

    // 一次性 bootNonce 不可重放
    const replayBoot = await rawHttpRequest({
      port: info.port,
      method: 'POST',
      path: '/__agy_daddy/bootstrap',
      headers: { origin: `http://127.0.0.1:${info.port}`, 'content-type': 'application/json' },
      body: JSON.stringify({ bootNonce })
    });
    assert.equal(replayBoot.statusCode, 403);

    // 6. WebSocket Upgrade 合法 Origin 透传 + 恶意 Origin 拒绝
    const wsKey = crypto.randomBytes(16).toString('base64');
    const evilWs = await new Promise((resolve) => {
      const sock = net.connect(info.port, '127.0.0.1', () => {
        sock.write(
          `GET /ws HTTP/1.1\r\nHost: 127.0.0.1:${info.port}\r\nOrigin: https://evil.com\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${wsKey}\r\nSec-WebSocket-Version: 13\r\n\r\n`
        );
      });
      let out = '';
      sock.on('data', (d) => { out += d.toString('utf8'); });
      sock.on('close', () => resolve(out));
    });
    assert.match(evilWs, /403 Forbidden/);

    const okWs = await new Promise((resolve, reject) => {
      const sock = net.connect(info.port, '127.0.0.1', () => {
        sock.write(
          `GET /ws HTTP/1.1\r\nHost: 127.0.0.1:${info.port}\r\nOrigin: http://127.0.0.1:${info.port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${wsKey}\r\nSec-WebSocket-Version: 13\r\n\r\n`
        );
      });
      let headerDone = false;
      let buf = '';
      sock.on('data', (d) => {
        buf += d.toString('utf8');
        if (!headerDone && buf.includes('\r\n\r\n')) {
          headerDone = true;
          if (!/101 Switching Protocols/.test(buf)) {
            sock.destroy();
            reject(new Error(`Expected 101, got: ${buf}`));
            return;
          }
          sock.write('ping-ws');
        } else if (headerDone && buf.includes('ping-ws')) {
          sock.destroy();
          resolve(buf);
        }
      });
      sock.on('close', () => {
        reject(new Error(`WS closed before ping-ws; buf=${JSON.stringify(buf)}`));
      });
      sock.on('error', reject);
    });
    assert.match(okWs, /ping-ws/);
  } finally {
    await proxy.stop();
    assert.equal(bridge.allowedOrigins.size, 0, 'proxy stop should clean registered origins');
    await bridge.stop();
    await upstream.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('DynamicBridgeServer SSE /host/events 鉴权与下行事件广播', async () => {
  const bridge = new DynamicBridgeServer({ origin: 'http://127.0.0.1:18080' });
  await bridge.start(0);

  try {
    // 无 token 或 query token 被拒绝
    const noTokenRes = await rawHttpRequest({
      port: bridge.port,
      path: `/host/events?token=${bridge.hostToken}`,
      headers: { origin: 'http://127.0.0.1:18080' }
    });
    assert.equal(noTokenRes.statusCode, 403);

    // 合法 X-AGY-Host-Token 建立 SSE 流
    const events = [];
    await new Promise((resolve, reject) => {
      const req = http.request({
        host: '127.0.0.1',
        port: bridge.port,
        method: 'GET',
        path: '/host/events',
        headers: {
          host: `127.0.0.1:${bridge.port}`,
          origin: 'http://127.0.0.1:18080',
          'x-agy-host-token': bridge.hostToken
        }
      }, (res) => {
        assert.equal(res.statusCode, 200);
        assert.match(String(res.headers['content-type']), /text\/event-stream/);
        let text = '';
        res.on('data', (chunk) => {
          text += chunk.toString('utf8');
          if (text.includes(': connected') && events.length === 0) {
            bridge.broadcastHostEvent('host.notifyPluginSettingsChanged', { pluginId: 'agy-daddy.a', values: { k: 1 } });
            bridge.broadcastHostEvent('host.syncPluginMeta', { pluginMeta: { 'agy-daddy.a': { active: true } } });
            bridge.broadcastHostEvent('host.injectPlugin', { pluginId: 'agy-daddy.a', script: 'void 0;' });
          }
          if (text.includes('host.injectPlugin')) {
            events.push(text);
            req.destroy();
            resolve(undefined);
          }
        });
      });
      req.on('error', (err) => {
        if (events.length > 0) resolve(undefined);
        else reject(err);
      });
      req.end();
    });
    assert.match(events[0], /event: host\.notifyPluginSettingsChanged/);
    assert.match(events[0], /event: host\.syncPluginMeta/);
    assert.match(events[0], /event: host\.injectPlugin/);
  } finally {
    await bridge.stop();
  }
});

test('HubProxyInjector & AgyDaddyDaemon(mode=hub): 仅注入 T0，跳过 T1/T2 并标注原因', async () => {
  const tmpDir = makeTempDir('agy-hub-daemon-');
  const stateDir = path.join(tmpDir, 'state');
  const upstream = createMockUpstreamHub();
  const hubPort = await upstream.start();

  const t0Dir = path.join(tmpDir, 'plugin-t0');
  const t1Dir = path.join(tmpDir, 'plugin-t1');
  fs.mkdirSync(t0Dir, { recursive: true });
  fs.mkdirSync(t1Dir, { recursive: true });
  fs.writeFileSync(path.join(t0Dir, 'renderer.js'), 'module.exports = { mount() {}, dispose() {} };', 'utf8');
  fs.writeFileSync(path.join(t1Dir, 'renderer.js'), 'module.exports = { mount() {}, dispose() {} };', 'utf8');
  fs.writeFileSync(path.join(t0Dir, 'agy-plugin.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'agy-daddy.t0-demo',
    publisher: 'agy-daddy',
    name: 'T0 Demo',
    displayName: 'T0 Demo',
    version: '1.0.0',
    engines: { agyDaddy: '^1.0.0' },
    renderer: 'renderer.js'
  }), 'utf8');
  fs.writeFileSync(path.join(t1Dir, 'agy-plugin.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'agy-daddy.design',
    publisher: 'agy-daddy',
    name: 'T1 Design',
    displayName: 'T1 Design',
    version: '1.0.0',
    engines: { agyDaddy: '^1.0.0' },
    renderer: 'renderer.js'
  }), 'utf8');

  const daemon = new AgyDaddyDaemon({
    mode: 'hub',
    stateDir,
    hubProxy: { enabled: true, hubPort, proxyPort: 0 },
    plugins: [
      { id: 'agy-daddy.t0-demo', installPath: t0Dir, trustLevel: 'T0', enabled: true },
      { id: 'agy-daddy.design', installPath: t1Dir, trustLevel: 'T1', enabled: true }
    ]
  });

  try {
    const started = await daemon.start();
    assert.ok(daemon.injector instanceof HubProxyInjector);
    assert.ok(started.hubProxy?.port > 0);
    const snap = daemon.injector.getActiveCdpSnapshot();
    assert.equal(snap.transport, 'hub-proxy');
    assert.equal(snap.port, started.hubProxy.port);

    const payload = daemon.injector.getBootstrapPayload();
    assert.equal(payload.hubProxyMode, true);
    assert.equal(payload.plugins.length, 1);
    assert.equal(payload.plugins[0].id, 'agy-daddy.t0-demo');
    assert.match(payload.plugins[0].script, /__agyHubPluginDisposers/);
    assert.equal(payload.skippedPlugins.length, 1);
    assert.equal(payload.skippedPlugins[0].id, 'agy-daddy.design');
    assert.equal(payload.skippedPlugins[0].reason, HUB_SKIP_REASON);
    assert.equal(payload.pluginMeta['agy-daddy.design'].hubSkipped, true);
    assert.equal(payload.pluginMeta['agy-daddy.design'].hubSkipReason, HUB_SKIP_REASON);
    assert.equal(payload.pluginMeta['agy-daddy.t0-demo'].hubSkipped, false);

    // 缺省 trustLevel（含 agy-daddy.* 前缀）统一按 T2 拒绝，与 buildPluginScript 口径一致
    const annotatedMissing = daemon.injector.annotatePluginMetaMap({
      'agy-daddy.missing-trust': { id: 'agy-daddy.missing-trust' },
      'community.missing-trust': { id: 'community.missing-trust' }
    });
    assert.equal(annotatedMissing['agy-daddy.missing-trust'].hubSkipped, true);
    assert.equal(annotatedMissing['agy-daddy.missing-trust'].hubSkipReason, HUB_SKIP_REASON);
    assert.equal(annotatedMissing['community.missing-trust'].hubSkipped, true);

    // 100% 保证 openSettingsPanel / reloadPlugin / notifyPluginSettingsChanged 可执行无报错
    const sRes = await daemon.injector.openSettingsPanel({ tab: 'plugins' });
    assert.equal(sRes.ok, true);
    const nRes = await daemon.injector.notifyPluginSettingsChanged('agy-daddy.t0-demo', { a: 1 }, ['a']);
    assert.equal(nRes.ok, true);
    const rRes = await daemon.injector.reloadPlugin('agy-daddy.t0-demo', daemon.activePlugins.get('agy-daddy.t0-demo'));
    assert.equal(rRes.ok, true);
  } finally {
    await daemon.stop();
    await upstream.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('hub-cli: --help、--attach 与托管模式（mock agy --hub）且不泄露 token', async () => {
  const upstream = createMockUpstreamHub();
  const hubPort = await upstream.start();
  const tmpDir = makeTempDir('agy-hub-cli-');
  const mockScript = path.join(tmpDir, 'mock-agy.js');
  const fakeBootstrapToken = 'boot-tok-xyz-12345';
  fs.writeFileSync(mockScript, `
console.log('Antigravity Hub listening at http://127.0.0.1:' + (process.argv[process.argv.indexOf('--hub-port') + 1] || '4400') + '/#t=${fakeBootstrapToken}');
setInterval(() => {}, 1000);
`, 'utf8');

  assert.equal(extractBootstrapToken(`http://127.0.0.1:4400/#t=${fakeBootstrapToken}`), fakeBootstrapToken);

  const logs = [];
  const origLog = console.log;
  console.log = (...args) => logs.push(args.join(' '));
  let spawnedChild = null;
  try {
    // 1. --help
    const helpRes = await runHubCommand({ help: true });
    assert.equal(helpRes.help, true);

    // 2. --attach --no-open
    const attachRes = await runHubCommand(
      { 'hub-port': String(hubPort), attach: true, 'no-open': true, json: true },
      { stateDir: path.join(tmpDir, 'state-attach'), plugins: [], once: true }
    );
    assert.equal(attachRes.ok, true);
    assert.equal(attachRes.mode, 'attach');
    assert.equal(attachRes.hubPort, hubPort);
    assert.ok(attachRes.proxyPort > 0);

    // 3. 托管模式（未运行端口，通过 process.execPath 拉起 mock-agy.js 并捕获 #t=...，跨平台覆盖 Windows）
    let openedUrl = '';
    let spawnedBin = '';
    let spawnedArgs = [];
    const managedRes = await runHubCommand(
      { 'hub-port': '44999', 'no-open': false, json: true },
      {
        stateDir: path.join(tmpDir, 'state-managed'),
        plugins: [],
        once: true,
        checkPortFn: async () => false,
        agyBin: 'agy',
        spawnFn: (bin, args, opts) => {
          spawnedBin = bin;
          spawnedArgs = args;
          spawnedChild = spawn(process.execPath, [mockScript, ...args], opts);
          return spawnedChild;
        },
        openBrowserUrl: (u) => { openedUrl = u; return true; }
      }
    );
    assert.equal(managedRes.ok, true);
    assert.equal(managedRes.mode, 'managed');
    assert.equal(managedRes.tokenCaptured, true);
    assert.equal(spawnedBin, 'agy');
    assert.deepEqual(spawnedArgs, ['--hub', '--hub-port', '44999']);
    assert.ok(spawnedChild, 'managed mode should spawn child process');
    assert.match(openedUrl, new RegExp(`#t=${fakeBootstrapToken}$`));

    const allStdout = logs.join('\n');
    assert.ok(!allStdout.includes(fakeBootstrapToken), 'CLI stdout must never leak bootstrapToken');
  } finally {
    console.log = origLog;
    if (spawnedChild && spawnedChild.exitCode === null && spawnedChild.signalCode === null) {
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          try { spawnedChild.kill('SIGKILL'); } catch {}
          resolve(undefined);
        }, 2000);
        timer.unref?.();
        spawnedChild.once('exit', () => {
          clearTimeout(timer);
          resolve(undefined);
        });
      });
    }
    await upstream.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

test('host-runtime (hubProxyMode): 设置页显示 T1/T2 跳过原因并接收 SSE 下行事件', async () => {
  const { createHostRuntime } = require('../src/renderer/host-runtime');
  const { createMockDocument, createMockElement } = require('../sdk/mock-harness');

  const bridge = new DynamicBridgeServer({ origin: 'http://127.0.0.1:19090' });
  await bridge.start(0);
  bridge.registerHostRoute('/host/plugins/manage', async () => ({
    ok: true,
    plugins: [
      {
        id: 'agy-daddy.t0-demo',
        displayName: 'T0 Demo',
        description: 'Allowed plugin',
        version: '1.0.0',
        trustLevel: 'T0',
        enabled: true,
        active: true,
        hubSkipped: false
      },
      {
        id: 'agy-daddy.design',
        displayName: 'Design Studio',
        description: 'Requires isolated world',
        version: '1.0.0',
        trustLevel: 'T1',
        enabled: true,
        active: false,
        hubSkipped: true,
        hubSkipReason: HUB_SKIP_REASON
      }
    ]
  }));

  const doc = createMockDocument([]);
  const topbar = createMockElement('div', doc);
  topbar.className = 'topbar-right';
  doc.body.appendChild(topbar);

  const fetchWithOrigin = (url, init = {}) => {
    const headers = { ...(init.headers || {}), Origin: 'http://127.0.0.1:19090' };
    return fetch(url, { ...init, headers });
  };

  const host = createHostRuntime({
    document: doc,
    window: { location: { href: 'http://127.0.0.1:19090/' } },
    locale: 'zh-CN',
    hubProxyMode: true,
    bridgePort: bridge.port,
    hostToken: bridge.hostToken,
    fetch: fetchWithOrigin,
    pluginMeta: {
      'agy-daddy.t0-demo': {
        id: 'agy-daddy.t0-demo',
        displayName: 'T0 Demo',
        version: '1.0.0',
        trustLevel: 'T0',
        enabled: true,
        active: true,
        hubSkipped: false
      },
      'agy-daddy.design': {
        id: 'agy-daddy.design',
        displayName: 'Design Studio',
        version: '1.0.0',
        trustLevel: 'T1',
        enabled: true,
        active: false,
        hubSkipped: true,
        hubSkipReason: HUB_SKIP_REASON
      }
    }
  });

  try {
    // 等待 SSE 客户端建连
    const deadline = Date.now() + 2000;
    while (bridge.hostEventClients.size === 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.ok(bridge.hostEventClients.size >= 1, 'host-runtime should connect to /host/events SSE');

    // 通过 SSE 推送 openSettingsPanel 并验证设置页渲染 T1 跳过提示
    bridge.broadcastHostEvent('host.openSettingsPanel', { tab: 'plugins' });
    await new Promise((r) => setTimeout(r, 80));

    const collectSummary = (node, out = { texts: [], attrs: [] }) => {
      if (!node || typeof node !== 'object') return out;
      if (node.textContent) out.texts.push(String(node.textContent));
      if (typeof node.getAttribute === 'function') {
        const skipped = node.getAttribute('data-hub-skipped');
        if (skipped !== null) out.attrs.push(`data-hub-skipped=${skipped}`);
        const reason = node.getAttribute('data-hub-skipped-reason');
        if (reason !== null) out.attrs.push(`data-hub-skipped-reason=${reason}`);
      }
      if (Array.isArray(node.children)) {
        for (const c of node.children) collectSummary(c, out);
      }
      return out;
    };

    await host.openSettings({ tab: 'plugins' });
    const hostEl = doc.getElementById('agy-daddy-host');
    const listSummary = collectSummary(hostEl?.shadowRoot);
    assert.ok(listSummary.attrs.includes('data-hub-skipped=true'));
    assert.ok(listSummary.texts.some((t) => t.includes('Hub 模式已跳过')));
    assert.ok(listSummary.texts.some((t) => t.includes('Hub 模式需 V8 隔离环境，已跳过（T1）')));

    // 打开 T1 插件详情页验证详情提示
    await host.openSettings({ tab: 'plugins', pluginId: 'agy-daddy.design' });
    const detailSummary = collectSummary(hostEl?.shadowRoot);
    assert.ok(detailSummary.attrs.includes('data-hub-skipped-reason=agy-daddy.design'));
    assert.ok(detailSummary.texts.some((t) => t.includes('Hub 模式需 V8 隔离环境，已跳过（T1）')));
    // 被 Hub 模式安全跳过的 T1/T2 不应误报为“异常/不可用插件”
    const syncRes = host.syncPluginStates({});
    assert.equal(syncRes.unusableCount, 0);
  } finally {
    await host.dispose();
    await bridge.stop();
  }
});
