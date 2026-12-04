'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { applyManagedSettingsToConfig } = require('../src/node');
const { createWorkspaceBrowser } = require('../src/workspace-browser');

test('AGYD-52 #1: applyManagedSettingsToConfig preserves PIN hash and pinChanged=false when unrelated settings change', () => {
  const config = {
    allowedRoots: [],
    pinEnabled: false,
    pinSalt: '',
    pinHash: '',
    permissionLevel: 'L1',
    enableAppBadge: true,
    orchestratorThinking: {},
    channels: { lan: true, tailscale: false, cloudflare: false }
  };

  const first = applyManagedSettingsToConfig(config, {
    pinEnabled: true,
    accessPin: '246810',
    permissionLevel: 'L1',
    enableAppBadge: true
  }, { isInit: true });

  assert.equal(first.pinChanged, true);
  assert.equal(config.pinEnabled, true);
  assert.ok(config.pinSalt);
  assert.ok(config.pinHash);

  const savedSalt = config.pinSalt;
  const savedHash = config.pinHash;

  // Unrelated setting change with the same persisted accessPin must NOT invalidate PIN sessions
  const second = applyManagedSettingsToConfig(config, {
    pinEnabled: true,
    accessPin: '246810',
    permissionLevel: 'L2',
    enableAppBadge: false
  }, { isInit: false });

  assert.equal(second.pinChanged, false);
  assert.equal(config.pinSalt, savedSalt);
  assert.equal(config.pinHash, savedHash);
  assert.equal(config.enableAppBadge, false);

  // Changing accessPin to a new value MUST rotate salt/hash and set pinChanged=true
  const third = applyManagedSettingsToConfig(config, {
    pinEnabled: true,
    accessPin: '135790',
    permissionLevel: 'L2'
  }, { isInit: false });

  assert.equal(third.pinChanged, true);
  assert.notEqual(config.pinSalt, savedSalt);
  assert.notEqual(config.pinHash, savedHash);

  // Disabling pinEnabled MUST set pinChanged=true
  const fourth = applyManagedSettingsToConfig(config, {
    pinEnabled: false,
    accessPin: '135790'
  }, { isInit: false });

  assert.equal(fourth.pinChanged, true);
  assert.equal(config.pinEnabled, false);
});

test('AGYD-52 #2: workspaceBrowser enforces allowedRoots for browse, mkdir, symlinks, and shortcuts', async () => {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'agyd52-ws-'));
  const allowedDir = path.join(tmpBase, 'allowed-workspace');
  const outsideDir = path.join(tmpBase, 'outside-secret');
  const nestedDir = path.join(allowedDir, 'sub');
  fs.mkdirSync(nestedDir, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });

  const escapeLink = path.join(allowedDir, 'escape-link');
  fs.symlinkSync(outsideDir, escapeLink);

  try {
    const browser = createWorkspaceBrowser({
      getDefaultSessionPath: () => outsideDir,
      getProjectRootPaths: () => [outsideDir, allowedDir],
      getAllowedRoots: () => [allowedDir]
    });

    // Empty path falls back to allowedRoots[0] instead of outside defaultSessionPath or os.homedir()
    const defaultRes = await browser.browse({});
    assert.equal(defaultRes.ok, true);
    assert.equal(defaultRes.resolvedPath, await fs.promises.realpath(allowedDir));
    assert.equal(defaultRes.parentPath, null);
    // Symlink pointing outside allowedRoots must be hidden
    assert.equal(defaultRes.entries.some((e) => e.name === 'escape-link'), false);
    assert.equal(defaultRes.entries.some((e) => e.name === 'sub'), true);
    // Shortcuts must not leak outsideDir or home/Desktop
    for (const sc of defaultRes.shortcuts) {
      assert.equal(sc.path.includes('outside-secret'), false);
    }

    // Direct browse outside allowedRoots -> 403
    const outsideBrowse = await browser.browse({ path: outsideDir });
    assert.equal(outsideBrowse.ok, false);
    assert.equal(outsideBrowse.statusCode, 403);
    assert.equal(outsideBrowse.error, 'PATH_OUTSIDE_ALLOWED_ROOTS');

    // Symlink escape browse -> 403
    const symlinkBrowse = await browser.browse({ path: escapeLink });
    assert.equal(symlinkBrowse.ok, false);
    assert.equal(symlinkBrowse.statusCode, 403);
    assert.equal(symlinkBrowse.error, 'PATH_OUTSIDE_ALLOWED_ROOTS');

    // mkdir outside allowedRoots -> 403
    const outsideMkdir = await browser.mkdir({ parentDir: outsideDir, name: 'hack' });
    assert.equal(outsideMkdir.ok, false);
    assert.equal(outsideMkdir.statusCode, 403);
    assert.equal(outsideMkdir.error, 'PATH_OUTSIDE_ALLOWED_ROOTS');

    // mkdir via symlink escape -> 403
    const symlinkMkdir = await browser.mkdir({ parentDir: escapeLink, name: 'hack2' });
    assert.equal(symlinkMkdir.ok, false);
    assert.equal(symlinkMkdir.statusCode, 403);
    assert.equal(symlinkMkdir.error, 'PATH_OUTSIDE_ALLOWED_ROOTS');

    // mkdir inside allowedRoots -> ok
    const allowedMkdir = await browser.mkdir({ parentDir: allowedDir, name: 'new-proj' });
    assert.equal(allowedMkdir.ok, true);
    assert.equal(fs.existsSync(path.join(allowedDir, 'new-proj')), true);
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
});
