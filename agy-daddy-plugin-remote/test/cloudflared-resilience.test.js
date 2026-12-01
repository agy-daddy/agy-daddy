'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

const { parseMetricsBaseUrl, CloudflaredManager } = require('../src/cloudflared');

function createFakeChild(pid) {
  const child = new EventEmitter();
  child.pid = pid;
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.exitCode = null;
  child.signalCode = null;
  child.killedSignals = [];
  child.kill = (sig = 'SIGTERM') => {
    child.killedSignals.push(sig);
    child.signalCode = sig;
    return true;
  };
  return child;
}

async function waitUntil(pred, timeoutMs = 1000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (pred()) return true;
    await new Promise((r) => setTimeout(r, 10));
  }
  return false;
}

test('parseMetricsBaseUrl extracts loopback metrics address and ignores non-loopback lines', () => {
  assert.equal(
    parseMetricsBaseUrl('2026-12-01T14:50:00Z INF Starting metrics server on 127.0.0.1:54321/metrics'),
    'http://127.0.0.1:54321'
  );
  assert.equal(
    parseMetricsBaseUrl('INF Starting metrics server on [::1]:20241/metrics'),
    'http://[::1]:20241'
  );
  assert.equal(
    parseMetricsBaseUrl('INF Starting metrics server on 10.0.0.5:20241/metrics'),
    ''
  );
});

test('startNamedTunnel uses http2 + ephemeral metrics, drains stdout/stderr, and marks healthy from /ready', async () => {
  const spawned = [];
  const probedUrls = [];
  const cf = new CloudflaredManager({
    detect: () => ({ found: true, path: '/opt/homebrew/bin/cloudflared' }),
    spawn: (bin, args) => {
      const child = createFakeChild(1000 + spawned.length);
      spawned.push({ bin, args, child });
      return child;
    },
    probeReady: async (baseUrl) => {
      probedUrls.push(baseUrl);
      return { ok: true, statusCode: 200, readyConnections: 4 };
    },
    healthIntervalMs: 5000,
    startupGraceMs: 50
  });

  try {
    const res = await cf.startNamedTunnel('fake-token', 'https://ag.example.com');
    assert.equal(res.ok, true);
    assert.equal(spawned.length, 1);
    assert.deepEqual(spawned[0].args, [
      'tunnel',
      '--no-autoupdate',
      '--protocol',
      'http2',
      '--metrics',
      '127.0.0.1:0',
      '--retries',
      '15',
      'run',
      '--token',
      'fake-token'
    ]);
    assert.ok(spawned[0].child.stdout.listenerCount('data') > 0, 'stdout must be drained');
    assert.ok(spawned[0].child.stderr.listenerCount('data') > 0, 'stderr must be drained');

    spawned[0].child.stderr.emit('data', Buffer.from('INF Starting metrics server on 127.0.0.1:43210/metrics\n'));
    const becameHealthy = await waitUntil(() => cf.getState().healthy === true);
    assert.equal(becameHealthy, true);
    assert.deepEqual(probedUrls, ['http://127.0.0.1:43210']);
    assert.equal(cf.getState().readyConnections, 4);
    assert.equal(cf.getState().error, null);
  } finally {
    await cf.stop();
  }
});

test('CloudflaredManager kills and auto-restarts zombie tunnel stuck at readyConnections=0 (Error 1033 recovery)', async () => {
  const spawned = [];
  let probeReturn = { ok: false, statusCode: 503, readyConnections: 0 };

  const cf = new CloudflaredManager({
    detect: () => ({ found: true, path: '/opt/homebrew/bin/cloudflared' }),
    spawn: (bin, args) => {
      const child = createFakeChild(2000 + spawned.length);
      spawned.push({ bin, args, child });
      return child;
    },
    probeReady: async () => probeReturn,
    healthIntervalMs: 25,
    startupGraceMs: 0,
    unhealthyThreshold: 2,
    restartBaseDelayMs: 25,
    restartMaxDelayMs: 100
  });

  try {
    await cf.startNamedTunnel('fake-token', 'https://ag.example.com');
    assert.equal(spawned.length, 1);
    spawned[0].child.stderr.emit('data', Buffer.from('INF Starting metrics server on 127.0.0.1:20241/metrics\n'));

    // After 2 unhealthy probes, the zombie child must be killed and replaced.
    probeReturn = { ok: false, statusCode: 503, readyConnections: 0 };
    const restarted = await waitUntil(() => spawned.length === 2, 1000);
    assert.equal(restarted, true, 'expected zombie cloudflared to be auto-restarted');
    assert.deepEqual(spawned[0].child.killedSignals, ['SIGTERM']);

    // Second instance becomes healthy.
    probeReturn = { ok: true, statusCode: 200, readyConnections: 4 };
    spawned[1].child.stderr.emit('data', Buffer.from('INF Starting metrics server on 127.0.0.1:20242/metrics\n'));
    const recovered = await waitUntil(() => cf.getState().healthy === true && cf.getState().readyConnections === 4, 1000);
    assert.equal(recovered, true);
    assert.equal(cf.getState().pid, 2001);
    assert.equal(cf.getState().restartCount, 1);
    assert.equal(cf.getState().error, null);
  } finally {
    await cf.stop();
  }
});

test('CloudflaredManager auto-restarts on unexpected exit and cancels restart cleanly on stop()', async () => {
  const spawned = [];
  const cf = new CloudflaredManager({
    detect: () => ({ found: true, path: '/opt/homebrew/bin/cloudflared' }),
    spawn: () => {
      const child = createFakeChild(3000 + spawned.length);
      spawned.push(child);
      return child;
    },
    probeReady: async () => ({ ok: true, statusCode: 200, readyConnections: 2 }),
    healthIntervalMs: 5000,
    restartBaseDelayMs: 25,
    restartMaxDelayMs: 100
  });

  try {
    await cf.startNamedTunnel('fake-token', 'https://ag.example.com');
    assert.equal(spawned.length, 1);

    // Unexpected crash -> auto-restart.
    spawned[0].exitCode = 1;
    spawned[0].emit('exit', 1, null);
    const respawned = await waitUntil(() => spawned.length === 2, 1000);
    assert.equal(respawned, true);
    assert.equal(cf.getState().active, true);
    assert.equal(cf.getState().restartCount, 1);

    // Late exit from stale child 0 must not affect child 1.
    spawned[0].emit('exit', 1, null);
    assert.equal(cf.getState().pid, 3001);

    // Explicit stop cancels all future restarts even if child 1 exits afterward.
    await cf.stop();
    spawned[1].exitCode = 0;
    spawned[1].emit('exit', 0, 'SIGTERM');
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(spawned.length, 2);
    assert.equal(cf.getState().active, false);
  } finally {
    await cf.stop();
  }
});

test('CloudflaredManager.stop() escalates to SIGKILL when a stuck child ignores SIGTERM', async () => {
  const stubbornChild = createFakeChild(4001);
  stubbornChild.kill = (sig = 'SIGTERM') => {
    stubbornChild.killedSignals.push(sig);
    if (sig === 'SIGKILL') {
      stubbornChild.signalCode = 'SIGKILL';
      stubbornChild.emit('exit', null, 'SIGKILL');
    }
    return true;
  };
  const cf = new CloudflaredManager({
    detect: () => ({ found: true, path: '/opt/homebrew/bin/cloudflared' }),
    spawn: () => stubbornChild,
    healthIntervalMs: 5000,
    killGraceMs: 25
  });

  await cf.startNamedTunnel('fake-token', 'https://ag.example.com');
  await cf.stop();
  const escalated = await waitUntil(() => stubbornChild.killedSignals.includes('SIGKILL'), 500);
  assert.equal(escalated, true);
  assert.deepEqual(stubbornChild.killedSignals, ['SIGTERM', 'SIGKILL']);
});
