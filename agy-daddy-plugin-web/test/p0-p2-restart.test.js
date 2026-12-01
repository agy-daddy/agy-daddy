'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createWorkspaceService } = require('../src/workspace-service');
const { createHostProxy } = require('../src/host-proxy');
const { createWebServer } = require('../src/web-server');
const webPlugin = require('../src/node');

test('workspace-service supports mkdir, renamePath, deletePath and blocks traversal', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-ws-crud-'));
  try {
    const ws = createWorkspaceService({ allowedRoots: [tmpRoot] });

    const mk = ws.mkdir({ root: tmpRoot, path: 'nested/sub' });
    assert.equal(mk.ok, true);
    assert.equal(mk.path, 'nested/sub');
    assert.equal(fs.existsSync(path.join(tmpRoot, 'nested/sub')), true);

    const wr = ws.writeFile({ root: tmpRoot, path: 'nested/sub/a.txt', content: 'hello' });
    assert.equal(wr.ok, true);

    const rn = ws.renamePath({ root: tmpRoot, fromPath: 'nested/sub/a.txt', toPath: 'nested/sub/b.txt' });
    assert.equal(rn.ok, true);
    assert.equal(rn.toPath, 'nested/sub/b.txt');
    assert.equal(fs.readFileSync(path.join(tmpRoot, 'nested/sub/b.txt'), 'utf8'), 'hello');

    const bad = ws.deletePath({ root: tmpRoot, path: '../escape.txt' });
    assert.equal(bad.ok, false);

    const del = ws.deletePath({ root: tmpRoot, path: 'nested', recursive: true });
    assert.equal(del.ok, true);
    assert.equal(fs.existsSync(path.join(tmpRoot, 'nested')), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('host-proxy exposes reloadPlugin, reloadAllPlugins, restartHost, customizations, and enriched topbar slots', async () => {
  const calls = [];
  const mockHost = {
    control: {
      invoke: async (route, body) => {
        calls.push({ route, body });
        if (route === '/host/settings' && body?.pluginId === 'agy-daddy.quota') {
          return {
            ok: true,
            values: {
              quotaDisplayMode: 'used',
              topbarCountdownMode: '5h',
              capsuleColorRules: ['any:used>=80:#ef4444']
            }
          };
        }
        if (route === '/host/settings' && body?.pluginId === 'agy-daddy.usage') {
          return { ok: true, values: { currency: 'CNY' } };
        }
        if (route === '/host/reload') return { ok: true, reloaded: body.pluginId };
        if (route === '/host/reload-all') return { ok: true, reloadedCount: 5 };
        if (route === '/host/daemon/restart') return { ok: true, scheduled: true, mode: 'test' };
        return { ok: true };
      }
    },
    services: {
      has: (name) => ['quota', 'usage', 'customizations-node'].includes(name),
      call: async (svc, method, args) => {
        if (svc === 'quota' && method === 'getSnapshot') {
          return { ok: true, value: { gemini: { remainingFraction: 0.4 }, claude: { remainingFraction: 0.8 } } };
        }
        if (svc === 'usage' && method === 'getSummary') {
          return { ok: true, value: { totalTokens: 12000, totalUsd: 1.5 } };
        }
        if (svc === 'usage' && method === 'getHeatmap') {
          return { ok: true, value: { weeks: 52, days: [{ date: '2026-12-01', level: 2, tokens: 5000, costUsd: 0.4, calls: 3 }] } };
        }
        if (svc === 'customizations-node' && method === 'scan') {
          return { ok: true, value: { items: [{ id: 'skill:demo', name: 'demo', kind: 'skill', scope: 'global', enabled: true }] } };
        }
        return { ok: false, unavailable: true, args };
      }
    }
  };

  const proxy = createHostProxy({ host: mockHost });

  const topbar = await proxy.getTopbar();
  assert.equal(topbar.panels.quota.settings.quotaDisplayMode, 'used');
  assert.equal(topbar.panels.quota.settings.topbarCountdownMode, '5h');
  assert.equal(topbar.panels.usage.data.heatmap.weeks, 52);
  assert.equal(topbar.panels.usage.data.heatmap.days.length, 1);

  const scan = await proxy.customizationsScan({});
  assert.equal(scan.ok, true);
  assert.equal(scan.items[0].id, 'skill:demo');

  const r1 = await proxy.reloadPlugin('agy-daddy.quota', { resetCircuit: true });
  assert.equal(r1.ok, true);
  assert.equal(r1.tokenPreserved, true);

  const r2 = await proxy.reloadAllPlugins();
  assert.equal(r2.ok, true);
  assert.equal(r2.tokenPreserved, true);

  const r3 = await proxy.restartHost({ reason: 'test' });
  assert.equal(r3.ok, true);
  assert.equal(r3.tokenPreserved, true);
  assert.ok(calls.some((c) => c.route === '/host/daemon/restart'));
});

test('web-server exposes /api/v1/host/restart, /plugins/:id/reload, and /customizations/scan with tokenPreserved', async () => {
  const srv = createWebServer({
    port: 0,
    pairingToken: 'fixed-token-123456',
    loopbackSessionSecret: 'fixed-loopback-secret-1234567890abcdef',
    hostProxy: {
      reloadPlugin: async (pluginId) => ({ ok: true, pluginId, tokenPreserved: true }),
      reloadAllPlugins: async () => ({ ok: true, tokenPreserved: true }),
      restartHost: async () => ({ ok: true, scheduled: true, tokenPreserved: true }),
      customizationsScan: async () => ({ ok: true, items: [{ id: 's1', name: 'demo', kind: 'skill', scope: 'global', enabled: true }] })
    }
  });
  const { port } = await srv.start();
  try {
    const headers = {
      Authorization: 'Bearer fixed-token-123456',
      'Content-Type': 'application/json'
    };
    const scanRes = await fetch(`http://127.0.0.1:${port}/api/v1/customizations/scan`, { headers });
    assert.equal(scanRes.status, 200);
    const scanJson = await scanRes.json();
    assert.equal(scanJson.items.length, 1);

    const reloadRes = await fetch(`http://127.0.0.1:${port}/api/v1/host/plugins/agy-daddy.quota/reload`, {
      method: 'POST',
      headers,
      body: JSON.stringify({})
    });
    assert.equal(reloadRes.status, 200);
    const reloadJson = await reloadRes.json();
    assert.equal(reloadJson.tokenPreserved, true);

    const restartRes = await fetch(`http://127.0.0.1:${port}/api/v1/host/restart`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ reason: 'test' })
    });
    assert.equal(restartRes.status, 200);
    const restartJson = await restartRes.json();
    assert.equal(restartJson.tokenPreserved, true);
  } finally {
    await srv.stop();
  }
});

test('web plugin preserves pairingToken and loopback session cookie across deactivate/reactivate', async () => {
  const store = new Map();
  const mockHost = {
    storage: {
      readJson: (k, def) => ({ ok: store.has(k), data: store.has(k) ? JSON.parse(store.get(k)) : def }),
      writeJson: (k, val) => { store.set(k, JSON.stringify(val)); return { ok: true }; }
    },
    settings: { get: () => ({ port: 0, loopback: true }) },
    state: { set: () => {}, get: () => null },
    events: { onAny: () => () => {} },
    services: { provide: async () => () => {}, call: async () => ({ ok: false }) },
    rpc: { getOrigin: async () => null, call: async () => ({}) }
  };

  const first = await webPlugin.activate(mockHost);
  const firstToken = first.pairingToken;
  const firstPort = first.port;
  assert.ok(firstToken && firstToken.length >= 24);

  let sidPair = '';
  try {
    // Obtain session cookie on first boot via real browser pairing redirect
    const authRes = await fetch(`http://127.0.0.1:${firstPort}/?token=${encodeURIComponent(firstToken)}`, {
      redirect: 'manual'
    });
    assert.equal(authRes.status, 302);
    const setCookie = authRes.headers.get('set-cookie') || '';
    sidPair = setCookie.split(';')[0];
    assert.ok(sidPair.startsWith('agy_web_sid='));
  } finally {
    await webPlugin.deactivate();
  }

  // Reactivate (simulates plugin reload or host restart)
  const second = await webPlugin.activate(mockHost);
  try {
    assert.equal(second.pairingToken, firstToken);
    // Existing cookie from before restart MUST still authenticate cleanly!
    const healthRes = await fetch(`http://127.0.0.1:${second.port}/api/v1/health`, {
      headers: { Cookie: sidPair }
    });
    assert.equal(healthRes.status, 200);
  } finally {
    await webPlugin.deactivate();
  }
});
