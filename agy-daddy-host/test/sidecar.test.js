// @ts-check
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawnSync } = require('node:child_process');

const {
  SidecarCoordinator,
  startSidecarServer,
  installSidecarShell,
  getSidecarShellStatus,
  uninstallSidecarShell
} = require('../src/sidecar');

const REPO_ROOT = path.resolve(__dirname, '../..');
const HOST_ROOT = path.resolve(__dirname, '..');
const CLI_PATH = path.join(HOST_ROOT, 'bin', 'agy-daddy.js');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function httpRequest({ port, method = 'GET', pathName = '/', headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path: pathName,
        headers
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8')
          });
        });
      }
    );
    req.on('error', reject);
    if (body !== null) {
      req.write(typeof body === 'string' ? body : JSON.stringify(body));
    }
    req.end();
  });
}

test('root plugin.json and sidecars/host/sidecar.json follow Antigravity official schema', () => {
  const rootPkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
  const pluginJson = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'plugin.json'), 'utf8'));
  const sidecarJson = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'sidecars/host/sidecar.json'), 'utf8'));
  const mainMjsPath = path.join(REPO_ROOT, 'sidecars/host/main.mjs');

  assert.equal(pluginJson.name, 'agy-daddy');
  assert.equal(pluginJson.version, rootPkg.version);
  assert.ok(Array.isArray(pluginJson.suggestedPrompts) && pluginJson.suggestedPrompts.length > 0);

  assert.equal(sidecarJson.command, 'node');
  assert.deepEqual(sidecarJson.args, ['main.mjs']);
  assert.equal(sidecarJson.restart_policy, 'always');
  assert.equal(sidecarJson.has_web_ui, true);
  assert.equal(sidecarJson.agent_permissions?.allows_user_interactions, false);

  const views = sidecarJson.ui_config?.views || [];
  assert.ok(views.some((v) => v.path === '/' && v.entrypoint === 'SIDECAR_UI_ENTRYPOINT_AUX_PANE'));
  assert.ok(views.some((v) => v.path === '/full' && v.entrypoint === 'SIDECAR_UI_ENTRYPOINT_SIDEBAR'));
  assert.equal(fs.existsSync(mainMjsPath), true);
});

test('sidecar_sdk adapter registers routes and stops cleanly', async () => {
  const stateDir = makeTempDir('agy-sidecar-sdk-');
  const registered = { get: new Map(), post: new Map(), listened: false, closed: false };

  class MockSidecarApp {
    get(routePath, handler) { registered.get.set(routePath, handler); }
    post(routePath, handler) { registered.post.set(routePath, handler); }
    async listen() { registered.listened = true; }
    async close() { registered.closed = true; }
  }
  class MockResponse {
    constructor(body, init = {}) {
      this.body = body;
      this.status = init.status || 200;
      this.headers = init.headers || {};
    }
  }

  const handle = await startSidecarServer({
    stateDir,
    skipCdp: true,
    token: 'sdk-test-token',
    env: {
      ANTIGRAVITY_SIDECAR_WEB_PORT: '43123',
      ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:5387',
      ANTIGRAVITY_CSRF_TOKEN: 'sdk-test-token'
    },
    sidecarSdk: { SidecarApp: MockSidecarApp, Response: MockResponse }
  });

  try {
    assert.equal(handle.adapter, 'sidecar_sdk');
    assert.equal(registered.listened, true);
    assert.ok(registered.get.has('/'));
    assert.ok(registered.get.has('/full'));
    assert.ok(registered.get.has('/api/status'));
    assert.ok(registered.post.has('/api/mode'));

    const auxRes = await registered.get.get('/')({ url: '/', headers: {} });
    assert.equal(auxRes.status, 200);
    assert.match(auxRes.body, /Agy-Daddy/);

    const statusRes = await registered.get.get('/api/status')({ url: '/api/status', headers: {} });
    assert.equal(statusRes.status, 200);
    const parsedStatus = JSON.parse(statusRes.body);
    assert.equal(parsedStatus.ok, true);
    assert.equal(parsedStatus.mode, 'sidecar-only');

    const forbiddenPost = await registered.post.get('/api/mode')({
      url: '/api/mode',
      headers: {},
      body: { mode: 'dual' }
    });
    assert.equal(forbiddenPost.status, 403);
  } finally {
    await handle.stop();
    assert.equal(registered.closed, true);
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
});

test('standalone loopback server enforces Host, Origin, CSRF token, and security headers', async () => {
  const stateDir = makeTempDir('agy-sidecar-sec-');
  const handle = await startSidecarServer({
    standalone: true,
    port: 0,
    stateDir,
    skipCdp: true,
    token: 'secret-csrf-token'
  });

  try {
    assert.equal(handle.adapter, 'standalone');
    assert.ok(handle.port > 0);

    const okGet = await httpRequest({ port: handle.port, pathName: '/' });
    assert.equal(okGet.status, 200);
    assert.equal(okGet.headers['cache-control'], 'no-store');
    assert.equal(okGet.headers['x-content-type-options'], 'nosniff');
    assert.equal(okGet.headers['x-frame-options'], 'DENY');
    assert.match(String(okGet.headers['content-security-policy']), /frame-ancestors 'none'/);

    const badHost = await httpRequest({
      port: handle.port,
      pathName: '/api/status',
      headers: { Host: 'evil.example.com:80' }
    });
    assert.equal(badHost.status, 403);

    const badOrigin = await httpRequest({
      port: handle.port,
      pathName: '/api/status',
      headers: { Origin: 'https://evil.example.com' }
    });
    assert.equal(badOrigin.status, 403);

    const missingTokenPost = await httpRequest({
      port: handle.port,
      method: 'POST',
      pathName: '/api/preferences',
      headers: { 'Content-Type': 'application/json' },
      body: { locale: 'en' }
    });
    assert.equal(missingTokenPost.status, 403);

    const validPost = await httpRequest({
      port: handle.port,
      method: 'POST',
      pathName: '/api/preferences',
      headers: {
        'Content-Type': 'application/json',
        'x-agy-sidecar-token': 'secret-csrf-token'
      },
      body: { locale: 'en', theme: 'dark' }
    });
    assert.equal(validPost.status, 200);
    const parsed = JSON.parse(validPost.body);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.config.locale, 'en');
    assert.equal(parsed.config.theme, 'dark');
  } finally {
    await handle.stop();
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
});

test('dual mode reuses external daemon without killing it, and manages own daemon when absent', async () => {
  const stateDir = makeTempDir('agy-sidecar-dual-');
  let managedStarts = 0;
  let managedStops = 0;

  class FakeDaemon {
    constructor() {
      this.running = false;
      this.bridge = { port: 49999 };
      this.activePlugins = new Map([['agy-daddy.zh-cn', {}]]);
      this.health = { safeMode: false };
    }
    async start() {
      managedStarts += 1;
      this.running = true;
      return { port: this.bridge.port };
    }
    async stop() {
      managedStops += 1;
      this.running = false;
    }
  }

  try {
    // 1. No external daemon -> starts managed daemon, stops on sidecar-only
    const coord1 = new SidecarCoordinator({
      stateDir,
      skipCdp: true,
      DaemonClass: FakeDaemon,
      enableWatchdog: false
    });
    const dualRes = await coord1.setMode('dual');
    assert.equal(dualRes.daemonOwnership, 'managed');
    assert.equal(dualRes.reusedExternalDaemon, false);
    assert.equal(managedStarts, 1);

    const backRes = await coord1.setMode('sidecar-only');
    assert.equal(backRes.daemonOwnership, 'none');
    assert.equal(managedStops, 1);
    await coord1.dispose();

    // 2. External daemon alive (using a dummy child PID or alive PID? Use a spawned sleep process)
    const { spawn } = require('node:child_process');
    const dummy = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    try {
      fs.writeFileSync(path.join(stateDir, 'daemon.lock'), JSON.stringify({ pid: dummy.pid, startedAt: Date.now() }));
      fs.writeFileSync(path.join(stateDir, '.live-session.json'), JSON.stringify({ pid: dummy.pid, port: 48888, activePlugins: ['agy-daddy.quota'] }));

      const coord2 = new SidecarCoordinator({
        stateDir,
        skipCdp: true,
        DaemonClass: FakeDaemon,
        enableWatchdog: false
      });
      const reuseRes = await coord2.setMode('dual');
      assert.equal(reuseRes.daemonOwnership, 'external');
      assert.equal(reuseRes.reusedExternalDaemon, true);
      assert.equal(reuseRes.daemonPid, dummy.pid);
      assert.equal(managedStarts, 1); // did NOT start a second daemon

      await coord2.setMode('sidecar-only');
      await coord2.dispose();
      // External process must still be alive
      assert.doesNotThrow(() => process.kill(dummy.pid, 0));
    } finally {
      dummy.kill('SIGKILL');
    }
  } finally {
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
});

test('CLI agy-daddy sidecar install, status, uninstall works in isolated dir', () => {
  const tmpRoot = makeTempDir('agy-sidecar-cli-');
  const pluginsRoot = path.join(tmpRoot, 'native-plugins');
  const siblingDir = path.join(pluginsRoot, 'other-plugin');
  fs.mkdirSync(siblingDir, { recursive: true });
  fs.writeFileSync(path.join(siblingDir, 'keep.txt'), 'ok', 'utf8');

  const env = {
    ...process.env,
    AGY_DADDY_TEST_MODE: '1',
    AGY_DADDY_STATE_DIR: path.join(tmpRoot, 'state'),
    AGY_DADDY_NATIVE_PLUGINS_DIR: pluginsRoot
  };

  try {
    const installOut = spawnSync(process.execPath, [CLI_PATH, 'sidecar', 'install', '--json'], { env, encoding: 'utf8' });
    assert.equal(installOut.status, 0, installOut.stderr);
    const installJson = JSON.parse(installOut.stdout);
    assert.equal(installJson.ok, true);
    assert.equal(installJson.action, 'installed');
    assert.equal(fs.existsSync(path.join(installJson.dir, 'plugin.json')), true);
    assert.equal(fs.existsSync(path.join(installJson.dir, 'sidecars/host/sidecar.json')), true);
    assert.equal(fs.existsSync(path.join(installJson.dir, 'sidecars/host/main.mjs')), true);

    const statusOut = spawnSync(process.execPath, [CLI_PATH, 'sidecar', 'status', '--json'], { env, encoding: 'utf8' });
    assert.equal(statusOut.status, 0, statusOut.stderr);
    const statusJson = JSON.parse(statusOut.stdout);
    assert.equal(statusJson.ok, true);
    assert.equal(statusJson.installed, true);

    const uninstallOut = spawnSync(process.execPath, [CLI_PATH, 'sidecar', 'uninstall', '--json'], { env, encoding: 'utf8' });
    assert.equal(uninstallOut.status, 0, uninstallOut.stderr);
    const uninstallJson = JSON.parse(uninstallOut.stdout);
    assert.equal(uninstallJson.ok, true);
    assert.equal(uninstallJson.removed, true);
    assert.equal(fs.existsSync(installJson.dir), false);
    assert.equal(fs.existsSync(path.join(siblingDir, 'keep.txt')), true);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
