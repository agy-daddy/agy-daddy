'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const EventEmitter = require('node:events');

const { createSseBroker } = require('../src/sse-broker');
const { createWorkspaceBrowser, discoverGoogleDriveMounts } = require('../src/workspace-browser');
const { createRemoteProjectProvisioner } = require('../src/remote-project-provisioner');

function createMockRes() {
  const chunks = [];
  const res = new EventEmitter();
  res.writableEnded = false;
  res.destroyed = false;
  res.statusCode = 200;
  res.headers = {};
  res.writeHead = (code, headers) => {
    res.statusCode = code;
    res.headers = headers || {};
  };
  res.write = (chunk) => {
    chunks.push(String(chunk));
    return true;
  };
  res.end = (chunk) => {
    if (chunk) chunks.push(String(chunk));
    res.writableEnded = true;
    res.emit('close');
  };
  res.getOutput = () => chunks.join('');
  return res;
}

test('#7: closeClientsByDeviceId emits auth.revoked event before closing SSE stream', () => {
  const broker = createSseBroker({ pollIntervalMs: 0, metaPollIntervalMs: 0, heartbeatIntervalMs: 0 });
  const req1 = new EventEmitter();
  req1.headers = {};
  const res1 = createMockRes();
  const req2 = new EventEmitter();
  req2.headers = {};
  const res2 = createMockRes();

  broker.handleStreamRequest(req1, res1, { deviceId: 'dev-1', permissionLevel: 'L2' });
  broker.handleStreamRequest(req2, res2, { deviceId: 'dev-2', permissionLevel: 'L2' });

  const closed = broker.closeClientsByDeviceId('dev-1');
  assert.equal(closed, 1);
  assert.equal(res1.writableEnded, true);
  assert.match(res1.getOutput(), /event: auth\.revoked\ndata: \{"reason":"DEVICE_REVOKED","deviceId":"dev-1"\}/);
  assert.equal(res2.writableEnded, false);
  assert.doesNotMatch(res2.getOutput(), /auth\.revoked/);

  broker.dispose();
});

test('#7 P1 regression: closeAllClients() silent by default (stop path), emits auth.revoked only when notify=true', () => {
  const broker = createSseBroker({ pollIntervalMs: 0, metaPollIntervalMs: 0, heartbeatIntervalMs: 0 });
  const req1 = new EventEmitter();
  req1.headers = {};
  const res1 = createMockRes();
  broker.handleStreamRequest(req1, res1, { deviceId: 'dev-silent', permissionLevel: 'L2' });

  const closedSilent = broker.closeAllClients();
  assert.equal(closedSilent, 1);
  assert.equal(res1.writableEnded, true);
  assert.doesNotMatch(res1.getOutput(), /auth\.revoked/);

  const req2 = new EventEmitter();
  req2.headers = {};
  const res2 = createMockRes();
  broker.handleStreamRequest(req2, res2, { deviceId: 'dev-notify', permissionLevel: 'L2' });

  const closedNotify = broker.closeAllClients({ notify: true });
  assert.equal(closedNotify, 1);
  assert.equal(res2.writableEnded, true);
  assert.match(res2.getOutput(), /event: auth\.revoked\ndata: \{"reason":"SESSIONS_CLEARED"\}/);

  broker.dispose();
});

test('#9: workspace-browser and remote-project-provisioner share consistent Google Drive mount detection', async () => {
  const tmpRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'agyd53-gdrive-'));
  try {
    const cloudStorage = path.join(tmpRoot, 'CloudStorage');
    const mountWithSpace = path.join(cloudStorage, 'Google Drive');
    const mountWithAccount = path.join(cloudStorage, 'GoogleDrive-alice@example.com');
    await fs.promises.mkdir(path.join(mountWithSpace, 'My Drive'), { recursive: true });
    await fs.promises.mkdir(path.join(mountWithAccount, 'My Drive'), { recursive: true });

    const discovered = await discoverGoogleDriveMounts({ gdriveScanRoots: [cloudStorage] });
    assert.equal(discovered.length, 2);

    const browser = createWorkspaceBrowser({
      gdriveScanRoots: [cloudStorage],
      getAllowedRoots: () => [tmpRoot]
    });
    const browseRes = await browser.browse({ path: tmpRoot });
    const gdriveShortcuts = (browseRes.shortcuts || []).filter((s) => s.kind === 'gdrive');
    assert.equal(gdriveShortcuts.length, 2);

    const provisioner = createRemoteProjectProvisioner({
      gdriveScanRoots: [cloudStorage],
      getAllowedRoots: () => [tmpRoot],
      spawnFn: () => {
        const child = new EventEmitter();
        child.stdout = new EventEmitter();
        child.stderr = new EventEmitter();
        process.nextTick(() => {
          const err = new Error('ENOENT');
          err.code = 'ENOENT';
          child.emit('error', err);
        });
        return child;
      }
    });
    const preflight = await provisioner.preflight({ provider: 'gdrive' });
    assert.equal(preflight.gdrive.tier, 'mount');
    assert.equal(preflight.gdrive.mounts.length, 2);
  } finally {
    await fs.promises.rm(tmpRoot, { recursive: true, force: true });
  }
});
