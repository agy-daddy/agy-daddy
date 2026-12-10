'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createMockDocument } = require('../../agy-daddy-host/sdk/mock-harness');
const nodePlugin = require('../src/node');
const rendererPlugin = require('../src/renderer');
const quotaCycle = require('../src/quota-cycle');
const sidebarCard = require('../src/sidebar-quota-card');

test('quota-cycle and sidebar-quota-card pass theme gate with zero forbidden colors', () => {
  const forbidden = [/#10b981/i, /#34d399/i, /#059669/i, /#38bdf8/i, /#7dd3fc/i, /#fb923c/i, /#c2410c/i];
  for (const rel of ['src/quota-cycle.js', 'src/sidebar-quota-card.js', 'src/renderer.js']) {
    const src = fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8');
    for (const re of forbidden) {
      assert.equal(re.test(src), false, `${rel} violated theme gate: ${re}`);
    }
  }
});

test('quota-cycle auto-reset triggers on expiration, resetTime jump >10m, and rebound >=10%', () => {
  const baseNow = 1700000000000;
  const makeSnap = (remFrac, resetAtMs) => ({
    ok: true,
    pools: [
      {
        id: 'shared_gemini_main',
        title: 'Gemini 主配额池',
        weeklyBucket: {
          windowKey: 'weekly',
          windowLabel: '7天周期配额',
          remainingFraction: remFrac,
          resetAtMs
        },
        fiveHourBucket: {
          windowKey: '5h',
          remainingFraction: 0.9,
          resetAtMs: baseNow + 3600000
        }
      }
    ]
  });

  // 1. 周期自然到期 (nowMs >= lastResetAtMs)
  const t1 = quotaCycle.createQuotaCycleTracker();
  t1.updateFromSnapshot(makeSnap(0.8, baseNow + 10000), { nowMs: baseNow, enabled: true });
  t1.updateFromSnapshot(makeSnap(0.5, baseNow + 10000), { nowMs: baseNow + 2000, enabled: true, isLocalActive: true });
  assert.equal(t1.getSummary().pools[0].localUsedPercent, 30);

  const expiredSummary = t1.updateFromSnapshot(makeSnap(1.0, baseNow + 700000), {
    nowMs: baseNow + 10001,
    enabled: true,
    isLocalActive: true
  });
  assert.equal(expiredSummary.pools[0].localUsedPercent, 0);
  assert.equal(expiredSummary.pools[0].lastResetReason, 'expired');

  // 2. resetTime 跳变超过 10 分钟
  const t2 = quotaCycle.createQuotaCycleTracker();
  t2.updateFromSnapshot(makeSnap(0.8, baseNow + 3600000), { nowMs: baseNow, enabled: true });
  t2.updateFromSnapshot(makeSnap(0.6, baseNow + 3600000), { nowMs: baseNow + 1000, enabled: true, isLocalActive: true });
  assert.equal(t2.getSummary().pools[0].localUsedPercent, 20);

  const jumpSummary = t2.updateFromSnapshot(makeSnap(0.6, baseNow + 3600000 + 11 * 60 * 1000), {
    nowMs: baseNow + 2000,
    enabled: true
  });
  assert.equal(jumpSummary.pools[0].localUsedPercent, 0);
  assert.equal(jumpSummary.pools[0].lastResetReason, 'reset_time_jump');

  // 3. 残量突发回弹 >= 10%
  const t3 = quotaCycle.createQuotaCycleTracker();
  t3.updateFromSnapshot(makeSnap(0.5, baseNow + 3600000), { nowMs: baseNow, enabled: true });
  t3.updateFromSnapshot(makeSnap(0.3, baseNow + 3600000), { nowMs: baseNow + 1000, enabled: true, isLocalActive: true });
  assert.equal(t3.getSummary().pools[0].localUsedPercent, 20);

  const reboundSummary = t3.updateFromSnapshot(makeSnap(0.42, baseNow + 3600000), {
    nowMs: baseNow + 2000,
    enabled: true
  });
  assert.equal(reboundSummary.pools[0].localUsedPercent, 0);
  assert.equal(reboundSummary.pools[0].lastResetReason, 'quota_rebound');
});

test('quota-cycle isolates multi-device consumption, supports weights, calibration, solo mode, alert & copy', () => {
  const baseNow = 1700000000000;
  const tracker = quotaCycle.createQuotaCycleTracker();
  const makeSnap = (remFrac) => ({
    ok: true,
    pools: [
      {
        id: 'shared_3p_pool',
        title: 'Claude / 3P 共享池',
        weeklyBucket: {
          windowKey: 'weekly',
          remainingFraction: remFrac,
          resetAtMs: baseNow + 86400000
        }
      }
    ]
  });

  // 初始 90% 剩余 (10% 已用)
  tracker.updateFromSnapshot(makeSnap(0.9), { nowMs: baseNow, enabled: true });
  // 其他设备消耗 20% (本机非活跃) -> 剩余 70% (总已用 30%)
  let s = tracker.updateFromSnapshot(makeSnap(0.7), { nowMs: baseNow + 60000, enabled: true, isLocalActive: false });
  assert.equal(s.pools[0].localUsedPercent, 0);
  assert.equal(s.pools[0].otherUsedPercent, 30);

  // 本机活跃消耗 15% -> 剩余 55% (总已用 45%)
  tracker.recordLocalActivity({
    nowMs: baseNow + 90000,
    tokens: { inputTokens: 1000, outputTokens: 500, cacheReadTokens: 2000 },
    weights: '1:4:0.1'
  });
  s = tracker.updateFromSnapshot(makeSnap(0.55), { nowMs: baseNow + 120000, enabled: true, alertThreshold: 50 });
  assert.equal(s.pools[0].localUsedPercent, 15);
  assert.equal(s.pools[0].otherUsedPercent, 30);
  assert.equal(s.pools[0].localWeightedScore, 3200);
  assert.equal(s.pools[0].isAlert, false);

  // 手动直填校准至 40%
  tracker.calibrate('shared_3p_pool', 40, { mode: 'manual', nowMs: baseNow + 130000 });
  s = tracker.getSummary({ alertThreshold: 35 });
  assert.equal(s.pools[0].localUsedPercent, 40);
  assert.equal(s.pools[0].otherUsedPercent, 5);
  assert.equal(s.pools[0].isAlert, true);
  assert.match(quotaCycle.formatShareCopyText(s.pools[0], 'zh-CN'), /本机占比 40%/);

  // 单人一键校准
  tracker.calibrate('shared_3p_pool', null, { mode: 'solo', nowMs: baseNow + 140000 });
  s = tracker.getSummary();
  assert.equal(s.pools[0].localUsedPercent, 45);
  assert.equal(s.pools[0].otherUsedPercent, 0);

  // 重新计时
  tracker.resetCycle('shared_3p_pool', { nowMs: baseNow + 150000 });
  s = tracker.getSummary();
  assert.equal(s.pools[0].localUsedPercent, 0);
  assert.equal(s.pools[0].lastResetReason, 'manual_reset');
});

test('node.js normalizes new settings and handles cycle bridge routes while preserving defaults', async () => {
  const defaults = nodePlugin.normalizeQuotaSettings();
  assert.equal(defaults.quotaDisplayLocation, 'topbar');
  assert.equal(defaults.enableLocalQuotaShare, false);
  assert.equal(defaults.localShareAlertThreshold, 50);
  assert.equal(defaults.localShareWeights, '1:4:0.1');

  const routes = new Map();
  const storage = new Map();
  const host = {
    settings: {
      get: () => ({ enableLocalQuotaShare: true, localShareAlertThreshold: 25, localShareWeights: '1:5:0.2' }),
      onChange: () => () => {}
    },
    storage: {
      readJson: (k, fb) => (storage.has(k) ? storage.get(k) : fb),
      writeJsonAsync: async (k, v) => { storage.set(k, v); }
    },
    state: { get: async () => null, set: async () => {}, subscribe: () => () => {} },
    services: { call: async () => null, provide: () => () => {} },
    bridge: {
      registerRoute: async (ep, handler) => {
        routes.set(ep, handler);
        return () => routes.delete(ep);
      }
    },
    rpc: {
      call: async (method) => {
        if (method === 'RetrieveUserQuotaSummary') {
          return {
            groups: [
              {
                groupId: 'gemini_main',
                displayName: 'Gemini 主配额池',
                buckets: [
                  { bucketId: 'b-5h', window: '5h', remainingFraction: 0.9, resetTime: new Date(Date.now() + 3600000).toISOString() },
                  { bucketId: 'b-wk', window: 'weekly', remainingFraction: 0.6, resetTime: new Date(Date.now() + 86400000).toISOString() }
                ]
              }
            ]
          };
        }
        return {};
      }
    }
  };

  await nodePlugin.activate(host);
  const snap = await routes.get('/refresh')({});
  assert.ok(snap.localShare, 'localShare should be attached when enableLocalQuotaShare=true');
  assert.equal(snap.localShare.pools.length, 1);

  const calRes = await routes.get('/cycle-calibrate')({ poolId: 'gemini_main', mode: 'solo' });
  assert.equal(calRes.ok, true);
  assert.equal(calRes.localShare.pools[0].localUsedPercent, 40);
  assert.equal(calRes.localShare.anyAlert, true);

  const resetRes = await routes.get('/cycle-reset')({ poolId: 'gemini_main' });
  assert.equal(resetRes.ok, true);
  assert.equal(resetRes.localShare.pools[0].localUsedPercent, 0);

  await nodePlugin.deactivate();
});

test('sidebar-quota-card docks above settings, collapses to concentric rings, and falls back when anchor missing', () => {
  // 1. 锚点缺失时静默回退
  const emptyDoc = createMockDocument([]);
  let fallbackReason = '';
  const missingCard = sidebarCard.createSidebarQuotaCard({
    document: emptyDoc,
    onFallback: (r) => { fallbackReason = r; }
  });
  const missingRes = missingCard.render({
    location: 'sidebar-bottom',
    snapshot: { pools: [] }
  });
  assert.equal(missingRes.mounted, false);
  assert.equal(missingRes.fallback, true);
  assert.equal(fallbackReason, 'sidebar_root_missing');

  // 2. 正常左侧栏锚点挂载 + 5h 折叠 + 同心圆环收起
  const doc = createMockDocument([]);
  const aside = doc.createElement('aside');
  aside.setAttribute('data-testid', 'sidebar-panel');
  const footer = doc.createElement('div');
  const settingsBtn = doc.createElement('button');
  settingsBtn.setAttribute('data-testid', 'settings-button');
  settingsBtn.textContent = '设置';
  footer.appendChild(settingsBtn);
  aside.appendChild(footer);
  doc.body.appendChild(aside);

  const card = sidebarCard.createSidebarQuotaCard({
    document: doc,
    onFallback: () => { throw new Error('should not fallback'); }
  });
  const snap = {
    pools: [
      {
        id: 'gemini_main',
        title: 'Gemini 主配额池',
        weeklyBucket: { windowKey: 'weekly', remainingFraction: 0.72, countdownText: '3d 2h' },
        fiveHourBucket: { windowKey: '5h', remainingFraction: 0.85, countdownText: '2h 10m' }
      }
    ],
    localShare: {
      pools: [{ poolId: 'gemini_main', localUsedPercent: 18, isAlert: false }]
    }
  };

  const resExpanded = card.render({
    location: 'sidebar-bottom',
    snapshot: snap,
    quotaDisplayMode: 'remaining',
    enableLocalQuotaShare: true,
    isRemoteSsh: false
  });
  assert.equal(resExpanded.mounted, true);
  assert.equal(resExpanded.mode, 'card');

  const dock = doc.querySelector(`#${sidebarCard.SIDEBAR_DOCK_ID}`);
  assert.ok(dock, 'dock element should exist inside sidebar');
  assert.equal(aside.children[0], dock, 'dock should be inserted above settings footer');
  const dockRoot = dock.shadowRoot || dock;
  assert.ok(dockRoot.querySelector('[data-sidebar-local-share="true"]'), 'local share row should render inside sidebar card');

  // 切换 5h 折叠展开
  const toggle5h = dockRoot.querySelector('[data-sidebar-toggle-5h="true"]');
  assert.ok(toggle5h);
  toggle5h.click();
  assert.ok(dockRoot.querySelector('[data-sidebar-5h-details="true"]'), '5h details should expand on click');

  // 手动收起为双同心圆环
  const minBtn = dockRoot.querySelector('[data-sidebar-minimize="true"]');
  minBtn.click();
  assert.equal(dock.getAttribute('data-sidebar-dock-mode'), 'rings');
  const ringsBtn = dockRoot.querySelector('[data-sidebar-rings-btn="true"]');
  assert.ok(ringsBtn);
  assert.match(ringsBtn.innerHTML, /<circle[^>]*r="11"/);
  assert.match(ringsBtn.innerHTML, /<circle[^>]*r="6\.2"/);

  // 侧栏收起属性触发自动同心圆环
  ringsBtn.click();
  assert.equal(dock.getAttribute('data-sidebar-dock-mode'), 'card');
  aside.setAttribute('data-collapsed', 'true');
  const collapsedRes = card.render({ location: 'sidebar-bottom', snapshot: snap });
  assert.equal(collapsedRes.mode, 'rings');
  assert.equal(collapsedRes.ringCount, 2);

  card.dispose();
  assert.equal(doc.querySelector(`#${sidebarCard.SIDEBAR_DOCK_ID}`), null);
});

test('renderer hides local share UI in Remote SSH windows and renders calibration drawer in local windows', async () => {
  const makeCtx = (doc, posted = []) => ({
    settings: {
      get: () => ({ enableLocalQuotaShare: true, localShareAlertThreshold: 30, quotaDisplayLocation: 'topbar' }),
      onChange: () => () => {}
    },
    styles: { inject: () => () => {} },
    state: { get: async () => null, set: async () => {}, subscribe: () => () => {} },
    schedule: { every: () => () => {}, after: () => () => {} },
    hostDom: {},
    topbar: {
      registerUnit: () => () => {},
      updateUnit: async () => {},
      registerPopover: (def) => ({ render: def.render, toggle: () => {}, dispose: () => {} })
    },
    bridge: {
      post: async (ep, body) => {
        posted.push({ ep, body });
        return {
          ok: true,
          pools: [
            {
              id: 'gemini_main',
              title: 'Gemini 主配额池',
              tightestFraction: 0.6,
              weeklyBucket: { windowKey: 'weekly', remainingFraction: 0.6, countdownText: '4d' }
            }
          ],
          tightestFraction: 0.6,
          localShare: {
            alertThreshold: 30,
            anyAlert: true,
            pools: [
              {
                accountKey: 'default',
                poolId: 'gemini_main',
                poolTitle: 'Gemini 主配额池',
                localUsedPercent: 35,
                otherUsedPercent: 5,
                lastTotalUsedPercent: 40,
                isAlert: true
              }
            ]
          }
        };
      }
    }
  });

  // 1. Remote SSH 窗口自动隐藏
  const sshDoc = createMockDocument([]);
  let sshPanel = sshDoc.createElement('div');
  let sshRender = null;
  const sshCtx = makeCtx(sshDoc);
  sshCtx.topbar.registerPopover = (def) => {
    sshRender = def.render;
    return { toggle: () => {}, dispose: () => {} };
  };
  await rendererPlugin.mount(sshCtx, { document: sshDoc, isRemoteSsh: true });
  sshRender(sshPanel);
  assert.ok(sshPanel.querySelector('[data-quota-share-remote-hidden="true"]'));
  assert.equal(sshPanel.querySelector('[data-quota-share-card="true"]'), null);
  rendererPlugin.dispose();

  // 2. 本机窗口渲染预警态与校准/权重抽屉
  const localDoc = createMockDocument([]);
  let localPanel = localDoc.createElement('div');
  let localRender = null;
  const posted = [];
  const localCtx = makeCtx(localDoc, posted);
  localCtx.topbar.registerPopover = (def) => {
    localRender = def.render;
    return { toggle: () => {}, dispose: () => {} };
  };
  await rendererPlugin.mount(localCtx, { document: localDoc, isRemoteSsh: false });
  localRender(localPanel);
  assert.ok(localPanel.querySelector('[data-quota-share-card="true"]'));
  assert.ok(localPanel.querySelector('[data-quota-share-alert="true"]'));
  const drawerBtn = localPanel.querySelector('[data-quota-share-toggle-drawer="true"]');
  drawerBtn.click();
  assert.ok(localPanel.querySelector('[data-quota-share-drawer="true"]'));
  assert.ok(localPanel.querySelector('[data-quota-share-solo-btn="true"]'));
  assert.ok(localPanel.querySelector('[data-quota-share-weights-input="true"]'));
  rendererPlugin.dispose();
});
