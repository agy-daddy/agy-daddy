'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { AgyDaddyDaemon } = require('../src/core/daemon');
const { TaskEventMonitor } = require('../src/core/task-event-monitor');
const { UpdateScheduler } = require('../src/core/updater');
const { createSessionOrgCore } = require('../src/core/workspace-org/session-org-core');

function makeTempReloadablePlugin(rootDir, id) {
  const dir = path.join(rootDir, id);
  const watchTarget = path.join(dir, 'watched');
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.mkdirSync(watchTarget, { recursive: true });

  const manifest = {
    schemaVersion: 1,
    id,
    name: id,
    displayName: id,
    publisher: 'test',
    version: '1.0.0',
    engines: { agyDaddy: '>=0.1.0' },
    world: 'isolated',
    main: './src/node.js',
    permissions: ['bridge:route']
  };
  fs.writeFileSync(path.join(dir, 'agy-plugin.json'), JSON.stringify(manifest, null, 2));

  const nodeCode = `'use strict';
const fs = require('node:fs');
const path = require('node:path');

const allocated = Buffer.alloc(64 * 1024);
let timer = null;
let watcher = null;
let disposers = [];

async function activate(host) {
  timer = setInterval(() => {
    void allocated.length;
  }, 60000);
  watcher = fs.watch(${JSON.stringify(watchTarget)}, { persistent: false }, () => {});
  disposers.push(
    host.bridge.registerRoute('/ping', async () => ({ ok: true })),
    host.events.on('test:topic@1', () => {}),
    host.services.provide(${JSON.stringify(`leak-test-svc-${id}`)}, { ping: () => 'pong' }),
    host.commands.register(${JSON.stringify(`leakTest.${id}`)}, () => true),
    host.settings.onChange(() => {}),
    host.redactor.registerRule({ id: 'leak-test-secret', pattern: /secret/g, replacement: '[REDACTED]' })
  );
}

async function deactivate() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  if (watcher) {
    try { watcher.close(); } catch {}
    watcher = null;
  }
  for (const fn of disposers.splice(0)) {
    try { if (typeof fn === 'function') fn(); } catch {}
  }
}

module.exports = { activate, deactivate };
`;
  fs.writeFileSync(path.join(dir, 'src', 'node.js'), nodeCode);
  return {
    id,
    name: id,
    version: '1.0.0',
    trustLevel: 'T0',
    grantedPermissions: manifest.permissions,
    enabled: true,
    installPath: dir
  };
}

function makeFailingPlugin(rootDir, id) {
  const dir = path.join(rootDir, id);
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  const manifest = {
    schemaVersion: 1,
    id,
    name: id,
    displayName: id,
    publisher: 'test',
    version: '1.0.0',
    engines: { agyDaddy: '>=0.1.0' },
    world: 'isolated',
    main: './src/node.js',
    permissions: ['bridge:route']
  };
  fs.writeFileSync(path.join(dir, 'agy-plugin.json'), JSON.stringify(manifest, null, 2));
  fs.writeFileSync(path.join(dir, 'src', 'node.js'), `'use strict';
async function activate(host) {
  host.bridge.registerRoute('/fail', async () => ({ ok: false }));
  host.events.on('fail:topic@1', () => {});
  host.settings.onChange(() => {});
  host.redactor.registerRule({ id: 'fail-secret', pattern: /secret/g, replacement: '[REDACTED]' });
  throw new Error('INTENTIONAL_ACTIVATE_FAILURE');
}
module.exports = { activate };
`);
  return {
    id,
    name: id,
    version: '1.0.0',
    trustLevel: 'T0',
    grantedPermissions: manifest.permissions,
    enabled: true,
    installPath: dir
  };
}

test('daemon reloadPlugin and reloadAll do not leak activeResources or retain old module.children', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agyd-reload-leak-'));
  const pluginA = makeTempReloadablePlugin(tmpDir, 'test.reload-a');
  const pluginB = makeTempReloadablePlugin(tmpDir, 'test.reload-b');
  const daemonMod = require.cache[require.resolve('../src/core/daemon')];

  const beforeStartResources = process.getActiveResourcesInfo().length;
  const daemon = new AgyDaddyDaemon({
    stateDir: tmpDir,
    skipInject: true,
    plugins: [pluginA, pluginB],
    port: 0,
    cdpPort: 0
  });

  try {
    await daemon.start();
    const baselineResources = process.getActiveResourcesInfo().length;
    const baselineChildren = daemonMod ? daemonMod.children.length : 0;

    await daemon.reloadPlugin(pluginA.id);
    assert.equal(process.getActiveResourcesInfo().length, baselineResources, 'activeResources should not grow after reloadPlugin');
    if (daemonMod) {
      assert.equal(daemonMod.children.length, baselineChildren, 'daemon module.children should not grow after reloadPlugin');
    }

    for (let round = 1; round <= 5; round++) {
      const res = await daemon.reloadAll({ rebuildRenderer: false });
      assert.equal(res.ok, true);
      assert.equal(
        process.getActiveResourcesInfo().length,
        baselineResources,
        `activeResources should remain constant after reloadAll round ${round}`
      );
      if (daemonMod) {
        assert.equal(
          daemonMod.children.length,
          baselineChildren,
          `daemon module.children should not grow after reloadAll round ${round}`
        );
      }
      assert.equal(daemon.bus.countRegistrations(pluginA.id), 2);
      assert.equal(daemon.bridge.countPluginRoutes(pluginA.id), 1);
      assert.equal(daemon.pluginRedactorDisposers.get(pluginA.id)?.size || 0, 1);
      assert.equal(daemon.settingsListeners.has(pluginA.id), true);
    }
  } finally {
    await daemon.stop();
    await new Promise((r) => setTimeout(r, 30));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  assert.equal(daemon.activePlugins.size, 0);
  assert.equal(daemon.pluginRedactorDisposers.size, 0);
  assert.equal(daemon.settingsListeners.size, 0);
  assert.equal(daemon.injector.lastActivePlugins.length, 0);
  assert.equal(
    process.getActiveResourcesInfo().length,
    beforeStartResources,
    'all daemon and plugin activeResources should be released after stop()'
  );
});

test('activatePlugin failure rolls back pluginRedactorDisposers and all registrations', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agyd-activate-rollback-'));
  const failPlugin = makeFailingPlugin(tmpDir, 'test.fail-activate');
  const daemon = new AgyDaddyDaemon({
    stateDir: tmpDir,
    skipInject: true,
    plugins: [],
    port: 0,
    cdpPort: 0
  });

  try {
    await daemon.start();
    await assert.rejects(
      () => daemon.activatePlugin(failPlugin),
      /INTENTIONAL_ACTIVATE_FAILURE/
    );
    assert.equal(daemon.pluginRedactorDisposers.has(failPlugin.id), false);
    assert.equal(daemon.bus.countRegistrations(failPlugin.id), 0);
    assert.equal(daemon.bridge.countPluginRoutes(failPlugin.id), 0);
    assert.equal(daemon.settingsListeners.has(failPlugin.id), false);
  } finally {
    await daemon.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('TaskEventMonitor, UpdateScheduler, and SessionOrgCore release all handles on stop/dispose', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agyd-core-handles-'));
  const baselineResources = process.getActiveResourcesInfo().length;

  const monitor = new TaskEventMonitor({
    pollIntervalMs: 5000,
    pollFn: async () => []
  });
  const scheduler = new UpdateScheduler(
    { running: true, stateDir: tmpDir, getHostSettings: () => ({ autoUpdateMode: 'auto', updateCheckInterval: '6h' }) },
    { initialDelayMs: 60000, jitterMs: 0 }
  );
  const orgCore = createSessionOrgCore({
    orgPath: path.join(tmpDir, 'session-org.json'),
    dbPath: null,
    watchDisk: true
  });

  try {
    monitor.start();
    scheduler.start();
    assert.ok(process.getActiveResourcesInfo().length >= baselineResources);
  } finally {
    monitor.stop();
    scheduler.stop();
    orgCore.dispose();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  assert.equal(
    process.getActiveResourcesInfo().length,
    baselineResources,
    'monitor, scheduler, and sessionOrgCore should leave zero activeResources after stop/dispose'
  );
});
