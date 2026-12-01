'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMockDocument } = require('../sdk/mock-harness');
const { createHostRuntime } = require('../src/renderer/host-runtime');

function buildTestAnchors() {
  return {
    schemaVersion: 1,
    anchors: {
      'topbar.rightCluster': { versions: [{ range: '>=2.0.0', selectors: ['[data-testid="toggle-aux-sidebar"]'] }] },
      'composer.root': { versions: [{ range: '>=2.0.0', selectors: ['.surface-composer'] }] }
    }
  };
}

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushAsync(turns = 6) {
  for (let i = 0; i < turns; i++) {
    await new Promise((r) => setTimeout(r, 5));
  }
}

function createMockBridge(handlers = {}) {
  const calls = [];
  const fetchFn = async (url, init = {}) => {
    const parsed = new URL(url);
    const body = init.body ? JSON.parse(init.body) : {};
    calls.push({ path: parsed.pathname, body });
    const handler = handlers[parsed.pathname];
    const result = typeof handler === 'function' ? await handler(body, init) : { ok: true };
    const status = result && Number.isInteger(result.statusCode) ? result.statusCode : 200;
    const payload = result && typeof result === 'object' ? { ...result } : { ok: true };
    delete payload.statusCode;
    return {
      ok: status >= 200 && status < 300,
      status,
      async json() {
        return payload;
      }
    };
  };
  return { calls, fetchFn };
}

test('desktop update UI loads status, enforces immediate loading state, and handles check/apply/handoff', async () => {
  const doc = createMockDocument();
  const checkDeferred = createDeferred();
  const hostUpdateDeferred = createDeferred();

  const { calls, fetchFn } = createMockBridge({
    '/host/plugins': () => ({
      ok: true,
      updatesSummary: {
        availableCount: 2,
        pluginAvailableCount: 1,
        hostAvailable: true,
        registryAvailable: false,
        blockedCount: 0
      },
      plugins: [
        {
          id: 'agy-daddy.quota',
          displayName: 'Quota Monitor',
          description: 'Quota stats',
          version: '1.1.1',
          trustLevel: 'T0',
          enabled: true,
          active: true,
          hasNative: false,
          hasRollback: true,
          pinned: false,
          permissions: ['rpc:read'],
          sourceKind: 'npm',
          sourceSpec: 'npm:@agy-daddy/plugin-quota@latest',
          updateInfo: {
            targetId: 'agy-daddy.quota',
            currentVersion: '1.1.1',
            latestVersion: '1.2.0',
            status: 'available',
            addedPermissions: [],
            addedHighRiskPermissions: [],
            releaseNotesUrl: 'https://github.com/agy-daddy/agy-daddy/releases/tag/v1.2.0'
          }
        },
        {
          id: 'community.pinned',
          displayName: 'Pinned Helper',
          description: 'Community plugin',
          version: '1.0.0',
          trustLevel: 'T1',
          enabled: true,
          active: true,
          hasNative: false,
          hasRollback: false,
          pinned: true,
          permissions: [],
          sourceKind: 'github',
          sourceSpec: 'github:user/repo#v1.0.0'
        }
      ],
      catalog: []
    }),
    '/host/updates/status': () => ({
      ok: true,
      hostVersion: '1.1.1',
      hostApiVersion: '1.2.0',
      anchorsVersion: '1.1.1',
      installMode: 'wrapper',
      writable: true,
      dirtyWorktree: false,
      settings: {
        updateChannel: 'stable',
        autoUpdateMode: 'notify',
        updateCheckInterval: '6h',
        updateSourcePreference: 'auto',
        npmRegistryUrl: ''
      },
      scheduler: {
        enabled: true,
        runningCheck: false,
        applyingUpdate: false,
        lastCheckedAt: '2026-11-28T08:30:00.000Z',
        nextCheckAt: '2026-11-28T14:30:00.000Z'
      },
      summary: {
        availableCount: 2,
        pluginAvailableCount: 1,
        hostAvailable: true,
        registryAvailable: false,
        blockedCount: 0
      },
      targets: {
        host: {
          targetId: 'host',
          kind: 'host',
          installMode: 'wrapper',
          currentVersion: '1.1.1',
          latestVersion: '1.2.0',
          latestPublishedAt: '2026-11-28T06:15:00.000Z',
          status: 'available',
          hasRollback: true,
          wrapperUpdateRecommended: true,
          wrapperMinVersion: '1.2.0',
          releaseNotesUrl: 'https://github.com/agy-daddy/agy-daddy/releases/tag/v1.2.0'
        },
        'agy-daddy.quota': {
          targetId: 'agy-daddy.quota',
          kind: 'plugin',
          currentVersion: '1.1.1',
          latestVersion: '1.2.0',
          status: 'available',
          addedPermissions: [],
          addedHighRiskPermissions: []
        }
      },
      recentHistory: [
        {
          targetId: 'host',
          fromVersion: '1.1.0',
          toVersion: '1.1.1',
          outcome: 'succeeded',
          errorCode: null
        },
        {
          targetId: 'agy-daddy.quota',
          fromVersion: '1.1.0',
          toVersion: '1.1.1',
          outcome: 'succeeded',
          errorCode: null
        }
      ]
    }),
    '/host/updates/check': async () => checkDeferred.promise,
    '/host/updates/apply': async (body) => {
      if (Array.isArray(body.targets) && body.targets[0] === 'host') {
        return hostUpdateDeferred.promise;
      }
      return {
        ok: true,
        runId: 'upd_1',
        handoff: false,
        results: [{ targetId: 'agy-daddy.quota', outcome: 'succeeded', fromVersion: '1.1.1', toVersion: '1.2.0' }],
        plugins: []
      };
    }
  });

  const runtime = createHostRuntime({
    document: doc,
    fetch: fetchFn,
    bridgePort: 39111,
    hostToken: 'secret-tok',
    anchorsRegistry: buildTestAnchors(),
    hostSettings: { injectNativeSettings: false }
  });

  try {
    await runtime.openSettings({ tab: 'plugins' });
    await flushAsync();

    const shadow = doc.getElementById('agy-daddy-host').shadowRoot;
    assert.equal(shadow.querySelector('#agy-update-dot').hidden, false);
    const entryCard = shadow.querySelector('#agy-host-update-entry-card');
    assert.ok(entryCard);
    assert.equal(shadow.querySelector('#agy-host-update-card'), null);
    assert.match(entryCard.textContent, /自动更新/);
    assert.doesNotMatch(entryCard.textContent, /底座与自动更新/);
    assert.match(entryCard.textContent, /上次检查: 2026-11-28T08:30:00\.000Z/);
    assert.match(entryCard.textContent, /最新版本发布时间: 2026-11-28T06:15:00\.000Z/);
    assert.match(shadow.querySelector('#agy-host-update-available-chip').textContent, /v1\.2\.0/);
    assert.equal(shadow.querySelector('[data-plugin-update-chip="agy-daddy.quota"]').textContent, 'v1.1.1 → v1.2.0');
    assert.equal(shadow.querySelector('[data-plugin-pinned-badge="community.pinned"]').textContent, '已锁定');

    // Entry card must be positioned between installed plugins and diagnostics sections
    const settingsBody = shadow.querySelector('#agy-settings-body');
    const bodyChildren = Array.from(settingsBody.children);
    const installedCard = shadow.querySelector('#agy-manage-settings-card');
    const diagCard = shadow.querySelector('#agy-diagnostics-summary-card');
    const installedIdx = bodyChildren.findIndex((el) => el === installedCard || el.contains(installedCard));
    const entryIdx = bodyChildren.indexOf(entryCard);
    const diagIdx = bodyChildren.findIndex((el) => el === diagCard || el.contains(diagCard));
    assert.ok(installedIdx >= 0 && entryIdx > installedIdx && diagIdx > entryIdx, `Expected installed(${installedIdx}) < entry(${entryIdx}) < diag(${diagIdx})`);

    // Enter secondary page for auto-update configuration
    shadow.querySelector('#agy-host-update-entry-btn').click();
    assert.ok(shadow.querySelector('#agy-host-update-detail-header'));
    assert.match(shadow.querySelector('#agy-host-update-detail-header').textContent, /自动更新/);
    assert.doesNotMatch(shadow.querySelector('#agy-host-update-detail-header').textContent, /底座与自动更新/);
    assert.ok(shadow.querySelector('#agy-host-update-back-btn'));
    assert.ok(shadow.querySelector('#agy-host-update-card'));
    assert.equal(shadow.querySelector('#agy-host-install-mode-chip').textContent, '包装器');
    assert.match(shadow.querySelector('#agy-host-update-available-chip').textContent, /v1\.2\.0/);
    assert.match(shadow.querySelector('#agy-host-update-summary-desc').textContent, /上次检查: 2026-11-28T08:30:00\.000Z/);
    assert.match(shadow.querySelector('#agy-host-update-summary-desc').textContent, /最新版本发布时间: 2026-11-28T06:15:00\.000Z/);
    assert.ok(shadow.querySelector('#agy-wrapper-update-notice'));
    const historyList = shadow.querySelector('#agy-update-history-list');
    assert.ok(historyList);
    assert.match(historyList.textContent, /host/);
    assert.doesNotMatch(historyList.textContent, /agy-daddy\.quota/);
    assert.match(historyList.textContent, /成功/);
    assert.doesNotMatch(historyList.textContent, /\bsucceeded\b/);

    // Immediate loading state & anti-double-submit on check updates (host-only targets)
    const checkBtn = shadow.querySelector('#agy-check-updates-btn');
    checkBtn.click();
    assert.match(shadow.querySelector('#agy-manage-toast').textContent, /正在检查底座更新/);
    const checkBtnWhileBusy = shadow.querySelector('#agy-check-updates-btn');
    assert.equal(checkBtnWhileBusy.disabled, true);
    assert.match(checkBtnWhileBusy.textContent, /检查中/);
    assert.ok(checkBtnWhileBusy.querySelector('.ag-spinner'));

    // Second click while busy should not issue a second request
    checkBtnWhileBusy.click();
    const checkCalls = calls.filter((c) => c.path === '/host/updates/check');
    assert.equal(checkCalls.length, 1);
    assert.deepEqual(checkCalls[0].body.targets, ['host']);

    checkDeferred.resolve({
      ok: true,
      debounced: true,
      hostVersion: '1.1.1',
      summary: { availableCount: 2, hostAvailable: true, pluginAvailableCount: 1 },
      targets: {
        host: { targetId: 'host', currentVersion: '1.1.1', latestVersion: '1.2.0', status: 'available', hasRollback: true },
        'agy-daddy.quota': { targetId: 'agy-daddy.quota', currentVersion: '1.1.1', latestVersion: '1.2.0', status: 'available' }
      },
      errors: []
    });
    await flushAsync();
    assert.match(shadow.querySelector('#agy-manage-toast').textContent, /防抖缓存/);

    // Trigger host update and verify loading state + handoff message
    const hostUpdBtn = shadow.querySelector('#agy-host-update-btn');
    hostUpdBtn.click();
    const hostUpdBusy = shadow.querySelector('#agy-host-update-btn');
    assert.equal(hostUpdBusy.disabled, true);
    assert.match(hostUpdBusy.textContent, /更新中/);
    assert.ok(hostUpdBusy.querySelector('.ag-spinner'));

    hostUpdateDeferred.resolve({
      ok: true,
      handoff: true,
      targetVersion: '1.2.0'
    });
    await flushAsync();
    assert.match(shadow.querySelector('#agy-manage-toast').textContent, /独立更新器升级底座至 v1\.2\.0/);
  } finally {
    await runtime.dispose();
  }
});

test('desktop update UI handles permission/major confirmation, rollback loading, pin toggle, settings persistence, and bus state sync', async () => {
  const doc = createMockDocument();
  const rollbackDeferred = createDeferred();
  let applyAttempt = 0;

  const { calls, fetchFn } = createMockBridge({
    '/host/plugins': () => ({
      ok: true,
      updatesSummary: { availableCount: 1, pluginAvailableCount: 1, hostAvailable: false },
      plugins: [
        {
          id: 'third.sample',
          displayName: 'Sample Plugin',
          description: 'Third-party plugin',
          version: '1.0.0',
          trustLevel: 'T2',
          enabled: true,
          active: true,
          hasNative: false,
          hasRollback: true,
          pinned: false,
          permissions: ['dom:read'],
          sourceKind: 'github',
          sourceSpec: 'github:third/sample',
          updateInfo: {
            targetId: 'third.sample',
            currentVersion: '1.0.0',
            latestVersion: '2.0.0',
            majorUpdateAvailable: '2.0.0',
            status: 'available',
            addedPermissions: ['process:spawn'],
            addedHighRiskPermissions: ['process:spawn']
          }
        }
      ],
      catalog: []
    }),
    '/host/updates/status': () => ({
      ok: true,
      hostVersion: '1.1.1',
      anchorsVersion: '1.1.1',
      installMode: 'git',
      settings: {
        updateChannel: 'stable',
        autoUpdateMode: 'notify',
        updateCheckInterval: '6h',
        updateSourcePreference: 'auto',
        npmRegistryUrl: ''
      },
      summary: { availableCount: 1, pluginAvailableCount: 1, hostAvailable: false },
      targets: {
        host: { targetId: 'host', currentVersion: '1.1.1', latestVersion: '1.1.1', status: 'up_to_date' },
        'third.sample': {
          targetId: 'third.sample',
          currentVersion: '1.0.0',
          latestVersion: '2.0.0',
          majorUpdateAvailable: '2.0.0',
          status: 'available',
          addedPermissions: ['process:spawn'],
          addedHighRiskPermissions: ['process:spawn']
        }
      }
    }),
    '/host/updates/apply': (body) => {
      applyAttempt++;
      if (applyAttempt === 1) {
        return {
          ok: false,
          errorCode: 'PERMISSION_CONFIRMATION_REQUIRED',
          needsPermissionConfirm: true,
          needsMajorConfirm: true,
          confirmations: [
            {
              pluginId: 'third.sample',
              displayName: 'Sample Plugin',
              trustLevel: 'T2',
              fromVersion: '1.0.0',
              toVersion: '2.0.0',
              majorUpdate: true,
              currentPermissions: ['dom:read'],
              addedPermissions: ['process:spawn'],
              addedHighRiskPermissions: ['process:spawn']
            }
          ]
        };
      }
      return {
        ok: true,
        hostRestartRequired: true,
        hostRestartNotice: { required: true, reason: 'launch_args', message: '需要重启 Antigravity 生效' },
        results: [{ targetId: 'third.sample', outcome: 'succeeded', fromVersion: '1.0.0', toVersion: '2.0.0' }],
        plugins: []
      };
    },
    '/host/updates/rollback': async () => rollbackDeferred.promise,
    '/host/updates/pin': (body) => ({
      ok: true,
      pluginId: body.pluginId,
      pinned: body.pinned,
      plugins: []
    }),
    '/host/host-settings': (body) => ({ ok: true, values: body.values })
  });

  const runtime = createHostRuntime({
    document: doc,
    fetch: fetchFn,
    bridgePort: 39112,
    hostToken: 'tok-2',
    anchorsRegistry: buildTestAnchors(),
    hostSettings: { injectNativeSettings: false }
  });

  try {
    await runtime.openSettings({ tab: 'plugins' });
    await flushAsync();
    const shadow = doc.getElementById('agy-daddy-host').shadowRoot;

    // 1. Enter host update secondary page and verify settings controls persistence
    assert.ok(shadow.querySelector('#agy-host-update-entry-btn'));
    assert.equal(shadow.querySelector('#agy-update-channel-select'), null);
    shadow.querySelector('#agy-host-update-entry-btn').click();

    const channelSel = shadow.querySelector('#agy-update-channel-select');
    channelSel.value = 'next';
    channelSel.dispatchEvent({ type: 'change' });
    await flushAsync();

    const modeSel = shadow.querySelector('#agy-auto-update-mode-select');
    modeSel.value = 'manual';
    modeSel.dispatchEvent({ type: 'change' });
    await flushAsync();
    assert.equal(shadow.querySelector('#agy-update-interval-select').disabled, true);

    const regInput = shadow.querySelector('#agy-npm-registry-input');
    regInput.value = 'ftp://invalid.example.com';
    regInput.dispatchEvent({ type: 'input' });
    shadow.querySelector('#agy-npm-registry-save-btn').click();
    assert.match(shadow.querySelector('#agy-manage-toast').textContent, /http:\/\/ 或 https:\/\//);

    const regInput2 = shadow.querySelector('#agy-npm-registry-input');
    regInput2.value = 'https://registry.npmmirror.com/';
    regInput2.dispatchEvent({ type: 'input' });
    shadow.querySelector('#agy-npm-registry-save-btn').click();
    await flushAsync();

    const hostSettingCalls = calls.filter((c) => c.path === '/host/host-settings');
    assert.ok(hostSettingCalls.some((c) => c.body.values.updateChannel === 'next'));
    assert.ok(hostSettingCalls.some((c) => c.body.values.autoUpdateMode === 'manual'));
    assert.ok(hostSettingCalls.some((c) => c.body.values.npmRegistryUrl === 'https://registry.npmmirror.com'));

    // Return to general settings page, then review update opens plugin detail view
    shadow.querySelector('#agy-host-update-back-btn').click();
    assert.ok(shadow.querySelector('#agy-host-update-entry-card'));
    assert.equal(shadow.querySelector('#agy-host-update-card'), null);

    // 2. Review update opens detail view, shows permission/major confirmation flow
    const reviewBtn = shadow.querySelector('[data-plugin-review-update="third.sample"]');
    assert.ok(reviewBtn);
    reviewBtn.click();
    assert.ok(shadow.querySelector('#agy-plugin-update-card'));
    assert.match(shadow.querySelector('#agy-plugin-update-card').textContent, /T2 第三方插件禁止静默自动更新/);

    // Pin toggle
    const pinInput = shadow.querySelector('[data-plugin-pin-update="third.sample"]');
    pinInput.checked = true;
    pinInput.dispatchEvent({ type: 'change' });
    await flushAsync();
    assert.ok(calls.some((c) => c.path === '/host/updates/pin' && c.body.pinned === true));

    // Apply update -> triggers permission & major confirmation box
    shadow.querySelector('[data-plugin-apply-update="third.sample"]').click();
    await flushAsync();
    const confirmBox = shadow.querySelector('#agy-update-confirm-box');
    assert.ok(confirmBox);
    assert.match(confirmBox.textContent, /process:spawn \(高危\)/);
    assert.match(confirmBox.textContent, /跨大版本升级/);

    // Approve confirmation -> retries with allowMajor and merged permissions + triggers restart banner
    shadow.querySelector('#agy-update-confirm-btn').click();
    await flushAsync();
    const applyCalls = calls.filter((c) => c.path === '/host/updates/apply');
    assert.equal(applyCalls.length, 2);
    assert.equal(applyCalls[1].body.allowMajor, true);
    assert.deepEqual(applyCalls[1].body.grantedPermissions['third.sample'], ['dom:read', 'process:spawn']);
    assert.ok(shadow.querySelector('#agy-host-restart-banner'));

    // Rollback button shows immediate loading spinner
    const rbBtn = shadow.querySelector('[data-plugin-rollback="third.sample"]');
    rbBtn.click();
    const rbBtnBusy = shadow.querySelector('[data-plugin-rollback="third.sample"]');
    assert.equal(rbBtnBusy.disabled, true);
    assert.match(rbBtnBusy.textContent, /回滚中/);
    assert.ok(rbBtnBusy.querySelector('.ag-spinner'));
    rollbackDeferred.resolve({ ok: true, target: 'third.sample', restoredVersion: '0.9.0', plugins: [] });
    await flushAsync();
    assert.match(shadow.querySelector('#agy-manage-toast').textContent, /0\.9\.0/);

    // 3. Bus state:host.updates@1 clears dot when availableCount reaches 0
    runtime.setStickyState('state:host.updates@1', { availableCount: 0, hostAvailable: false });
    assert.equal(shadow.querySelector('#agy-update-dot').hidden, true);
  } finally {
    await runtime.dispose();
  }
});

test('desktop host update check ignores plugin updates in toast and renders time fallbacks when null', async () => {
  const doc = createMockDocument();
  const checkDeferred = createDeferred();

  const { calls, fetchFn } = createMockBridge({
    '/host/plugins': () => ({
      ok: true,
      updatesSummary: { availableCount: 1, pluginAvailableCount: 1, hostAvailable: false },
      plugins: [],
      catalog: []
    }),
    '/host/updates/status': () => ({
      ok: true,
      hostVersion: '1.1.3',
      anchorsVersion: '1.1.3',
      installMode: 'npm-global',
      settings: {
        updateChannel: 'stable',
        autoUpdateMode: 'notify',
        updateCheckInterval: '6h',
        updateSourcePreference: 'auto',
        npmRegistryUrl: ''
      },
      scheduler: { enabled: true, runningCheck: false, applyingUpdate: false, lastCheckedAt: null, nextCheckAt: null },
      summary: { availableCount: 1, pluginAvailableCount: 1, hostAvailable: false, registryAvailable: false },
      targets: {
        host: { targetId: 'host', kind: 'host', currentVersion: '1.1.3', latestVersion: '1.1.3', latestPublishedAt: null, status: 'up_to_date' },
        registry: { targetId: 'registry', kind: 'registry', currentVersion: '1.1.3', latestVersion: '1.1.3', latestPublishedAt: null, status: 'up_to_date' },
        'agy-daddy.quota': { targetId: 'agy-daddy.quota', kind: 'plugin', currentVersion: '1.1.1', latestVersion: '1.2.0', status: 'available' }
      }
    }),
    '/host/updates/check': async () => checkDeferred.promise
  });

  const runtime = createHostRuntime({
    document: doc,
    fetch: fetchFn,
    bridgePort: 39113,
    hostToken: 'tok-3',
    anchorsRegistry: buildTestAnchors(),
    hostSettings: { injectNativeSettings: false }
  });

  try {
    await runtime.openSettings({ tab: 'plugins' });
    await flushAsync();
    const shadow = doc.getElementById('agy-daddy-host').shadowRoot;
    const entryCard = shadow.querySelector('#agy-host-update-entry-card');
    assert.match(entryCard.textContent, /上次检查: 尚未检查/);
    assert.match(entryCard.textContent, /最新版本发布时间: 暂无/);

    shadow.querySelector('#agy-host-update-entry-btn').click();
    const summaryDesc = shadow.querySelector('#agy-host-update-summary-desc');
    assert.match(summaryDesc.textContent, /尚未执行远端检查/);
    assert.match(summaryDesc.textContent, /最新版本发布时间: 暂无/);

    shadow.querySelector('#agy-check-updates-btn').click();
    assert.match(shadow.querySelector('#agy-manage-toast').textContent, /正在检查底座更新/);
    const checkCalls = calls.filter((c) => c.path === '/host/updates/check');
    assert.equal(checkCalls.length, 1);
    assert.deepEqual(checkCalls[0].body.targets, ['host']);

    checkDeferred.resolve({
      ok: true,
      checkedNow: true,
      debounced: false,
      hostVersion: '1.1.3',
      scheduler: { lastCheckedAt: '2026-11-29T10:00:00.000Z' },
      summary: { availableCount: 1, pluginAvailableCount: 1, hostAvailable: false, registryAvailable: false },
      targets: {
        host: { targetId: 'host', currentVersion: '1.1.3', latestVersion: '1.1.3', latestPublishedAt: '2026-11-29T09:00:00.000Z', status: 'up_to_date' },
        registry: { targetId: 'registry', currentVersion: '1.1.3', latestVersion: '1.1.3', status: 'up_to_date' },
        'agy-daddy.quota': { targetId: 'agy-daddy.quota', currentVersion: '1.1.1', latestVersion: '1.2.0', status: 'available' }
      },
      errors: []
    });
    await flushAsync();
    assert.match(shadow.querySelector('#agy-manage-toast').textContent, /检查完成：底座已是最新版本/);
    assert.match(shadow.querySelector('#agy-host-update-summary-desc').textContent, /上次检查: 2026-11-29T10:00:00\.000Z/);
    assert.match(shadow.querySelector('#agy-host-update-summary-desc').textContent, /最新版本发布时间: 2026-11-29T09:00:00\.000Z/);
  } finally {
    await runtime.dispose();
  }
});

test('已安装插件页与详情页仅为本地安装来源插件显示「本地」标识', async () => {
  const doc = createMockDocument();
  const { fetchFn } = createMockBridge({
    '/host/plugins': () => ({
      ok: true,
      updatesSummary: { availableCount: 0, pluginAvailableCount: 0, hostAvailable: false },
      plugins: [
        {
          id: 'agy-daddy.local-symlink',
          displayName: 'Local Symlink Plugin',
          description: 'Local dev plugin',
          version: '1.1.8',
          trustLevel: 'T0',
          enabled: true,
          active: true,
          hasNative: false,
          hasRollback: false,
          pinned: false,
          permissions: [],
          sourceKind: 'local',
          sourceSpec: 'local:/dev/agy-daddy-plugin-pet',
          installHealth: {
            status: 'ok',
            exists: true,
            isSymlink: true,
            symlinkTarget: '/dev/agy-daddy-plugin-pet'
          }
        },
        {
          id: 'agy-daddy.npm-pkg',
          displayName: 'NPM Plugin',
          description: 'NPM plugin',
          version: '1.1.8',
          trustLevel: 'T0',
          enabled: true,
          active: true,
          hasNative: false,
          hasRollback: false,
          pinned: false,
          permissions: [],
          sourceKind: 'npm',
          sourceSpec: 'npm:@agy-daddy/plugin-cli@latest'
        },
        {
          id: 'hubo1989.design',
          displayName: 'Git Design Plugin',
          description: 'Git plugin',
          version: '0.2.0',
          trustLevel: 'T2',
          enabled: true,
          active: true,
          hasNative: false,
          hasRollback: false,
          pinned: false,
          permissions: [],
          sourceKind: 'git',
          sourceSpec: 'https://github.com/hubo1989/agy-plugin-design'
        },
        {
          id: 'agy-daddy.bundled',
          displayName: 'Bundled Core Plugin',
          description: 'Bundled plugin',
          version: '1.0.0',
          trustLevel: 'T0',
          enabled: true,
          active: true,
          hasNative: false,
          hasRollback: false,
          pinned: false,
          permissions: [],
          sourceKind: 'local',
          sourceSpec: 'bundled:core'
        }
      ],
      catalog: []
    })
  });

  const runtime = createHostRuntime({
    document: doc,
    fetch: fetchFn,
    bridgePort: 39114,
    hostToken: 'tok-local-badge',
    anchorsRegistry: buildTestAnchors(),
    hostSettings: { injectNativeSettings: false }
  });

  try {
    await runtime.openSettings({ tab: 'plugins' });
    await flushAsync();
    const shadow = doc.getElementById('agy-daddy-host').shadowRoot;

    const localBadge = shadow.querySelector('[data-plugin-local-badge="agy-daddy.local-symlink"]');
    assert.ok(localBadge);
    assert.equal(localBadge.textContent, '本地');
    assert.equal(localBadge.getAttribute('data-tone'), 'accent');
    assert.equal(localBadge.getAttribute('title'), '本地软链：/dev/agy-daddy-plugin-pet');

    assert.equal(shadow.querySelector('[data-plugin-local-badge="agy-daddy.npm-pkg"]'), null);
    assert.equal(shadow.querySelector('[data-plugin-local-badge="hubo1989.design"]'), null);
    assert.equal(shadow.querySelector('[data-plugin-local-badge="agy-daddy.bundled"]'), null);

    shadow.querySelector('[data-plugin-open-detail="agy-daddy.local-symlink"]').click();
    const detailHeader = shadow.querySelector('#agy-plugin-detail-header');
    assert.ok(detailHeader);
    const detailLocalBadge = detailHeader.querySelector('[data-plugin-local-badge="agy-daddy.local-symlink"]');
    assert.ok(detailLocalBadge);
    assert.equal(detailLocalBadge.textContent, '本地');
  } finally {
    await runtime.dispose();
  }
});
