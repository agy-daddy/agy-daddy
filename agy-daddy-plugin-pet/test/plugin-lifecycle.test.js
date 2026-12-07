'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const PLUGIN_ROOT = path.resolve(__dirname, '..');
const HOST_ROOT = process.env.AGY_DADDY_HOST_DIR
  ? path.resolve(process.env.AGY_DADDY_HOST_DIR)
  : path.resolve(PLUGIN_ROOT, '..', 'agy-daddy-host');

const { createMockHostHarness } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));
const { normalizeSettings, displayModeToFlags, flagsToDisplayMode } = require(path.join(PLUGIN_ROOT, 'src', 'node'));

test('agy-daddy.pet 插件完整生命周期：桌面置顶懒启停、PC-Web 状态同步、气泡联动与零泄漏 dispose', async () => {
  const harness = createMockHostHarness({
    onRpc(method, body) {
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            'cid-bg': {
              status: 'CASCADE_RUN_STATUS_IDLE',
              stepCount: 2,
              workspaces: [{ workspaceFolderAbsoluteUri: 'file:///work/alpha' }],
              annotations: { title: '后台会话' }
            }
          }
        };
      }
      if (method === 'GetCascadeTrajectorySteps' && body?.cascadeId === 'cid-bg') {
        return {
          steps: [
            { type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'CORTEX_STEP_STATUS_DONE' },
            {
              type: 'CORTEX_STEP_TYPE_RUN_COMMAND',
              status: 'CORTEX_STEP_STATUS_PENDING',
              requestedInteraction: { runCommand: { commandLine: 'git status' } }
            }
          ]
        };
      }
      return {};
    }
  });

  try {
    const petStates = [];
    const focusEvents = [];
    const focusWindowEvents = [];
    const openSettingsEvents = [];
    harness.bus.subscribeState('test', 'state:pet.state@1', (val) => petStates.push(val));
    harness.bus.onEvent('test', 'pet:focus-session@1', (ev) => focusEvents.push(ev));
    harness.bus.onEvent('test', 'pet:focus-window@1', (ev) => focusWindowEvents.push(ev));
    harness.bus.onEvent('test', 'pet:open-settings@1', (ev) => openSettingsEvents.push(ev));

    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });

    const loaded = await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });
    assert.equal(loaded.manifest.id, 'agy-daddy.pet');
    assert.equal(loaded.manifest.world, 'isolated');
    assert.equal(loaded.manifest.contributes['topbar.units'], undefined);
    assert.equal(loaded.manifest.contributes['topbar.popovers'], undefined);
    assert.equal(loaded.manifest.requires, undefined);

    // 桌面置顶窗口应已懒启动
    assert.equal(harness.overlayManager.listPluginWindows('agy-daddy.pet').length, 1);
    assert.equal(harness.overlayManager.backend.started, true);

    const petSvc = harness.bus.getServiceProxy('pet');
    const snap0 = await petSvc.getSnapshot();
    assert.equal(snap0.ok, true);
    assert.equal(snap0.themes.length, 12);
    assert.equal(snap0.state.themeId, 'daddy-orb');

    // 推送 context.live@1 高流速 -> 桌宠状态加速
    harness.bus.setState('agy-daddy.context', 'state:context.live@1', {
      cascadeId: 'cid-fg',
      busy: true,
      phase: 'streaming',
      tps: 92,
      updatedAt: Date.now()
    });
    await new Promise((r) => setTimeout(r, 40));
    const snapFast = await petSvc.getSnapshot();
    assert.equal(snapFast.state.motion.animState, 'sprinting');
    assert.equal(snapFast.state.motion.tps, 92);

    // 关闭桌面置顶但保持 webVisible=true -> 原生浮窗立即释放，PC-Web 状态保持开启
    await harness.updatePluginSettings('agy-daddy.pet', { desktopVisible: false });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(harness.overlayManager.listPluginWindows('agy-daddy.pet').length, 0);
    assert.equal(harness.overlayManager.backend.started, false);
    const snapWebOnly = await petSvc.getSnapshot();
    assert.equal(snapWebOnly.state.desktopVisible, false);
    assert.equal(snapWebOnly.state.webVisible, true);
    assert.equal(snapWebOnly.state.displayMode, 'web-only');

    // 重新开启桌面置顶 + 点击气泡聚焦会话
    await harness.updatePluginSettings('agy-daddy.pet', { desktopVisible: true });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(harness.overlayManager.listPluginWindows('agy-daddy.pet').length, 1);
    const snapBoth = await petSvc.getSnapshot();
    assert.equal(snapBoth.state.displayMode, 'both');

    await petSvc.handleInteraction({ action: 'bubble-click', bubbleId: 'cid-bg:1:approval', cascadeId: 'cid-bg' });
    assert.equal(focusEvents.length, 1);
    assert.equal(focusEvents[0].cascadeId, 'cid-bg');
    assert.equal(harness.hostActions.openSession.length, 1);
    assert.equal(harness.hostActions.openSession[0].cascadeId, 'cid-bg');

    // 桌面端点击宠物主体 -> 激活 Antigravity 窗口
    harness.overlayManager.backend.simulateInteraction({
      type: 'pet-click',
      windowId: 'agy-daddy.pet:pet-companion'
    });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(focusWindowEvents.length, 1);
    assert.equal(focusWindowEvents[0].source, 'desktop');
    assert.equal(harness.hostActions.focusWindow.length, 1);

    // 桌面端点击通知卡片主体（经原生 overlay backend 触发）-> 打开对应会话窗口
    harness.overlayManager.backend.simulateInteraction({
      type: 'bubble-click',
      windowId: 'agy-daddy.pet:pet-companion',
      bubbleId: 'cid-bg-2:3:reply'
    });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(focusEvents.length, 2);
    assert.equal(focusEvents[1].cascadeId, 'cid-bg-2');
    assert.equal(harness.hostActions.openSession.length, 2);
    assert.equal(harness.hostActions.openSession[1].cascadeId, 'cid-bg-2');

    // PC-Web 端点击气泡 (source: 'web') -> 仅广播事件，不劫持本地桌面窗口
    await petSvc.handleInteraction({
      action: 'bubble-click',
      source: 'web',
      bubbleId: 'cid-web:5:approval',
      cascadeId: 'cid-web'
    });
    assert.equal(focusEvents.length, 3);
    assert.equal(focusEvents[2].cascadeId, 'cid-web');
    assert.equal(harness.hostActions.openSession.length, 2);
    assert.equal(harness.hostActions.focusWindow.length, 1);

    // 双击宠物或菜单打开设置 -> 触发 host.openPluginSettings
    harness.overlayManager.backend.simulateInteraction({
      type: 'pet-double-click',
      windowId: 'agy-daddy.pet:pet-companion'
    });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(openSettingsEvents.length, 1);
    assert.equal(harness.hostActions.openPluginSettings.length, 1);
    assert.equal(harness.hostActions.openPluginSettings[0].pluginId, 'agy-daddy.pet');

    // 卸载并严格断言零资源泄漏
    await harness.unloadPlugin('agy-daddy.pet');
    assert.equal(petStates[petStates.length - 1], null);
    harness.assertCleanDispose('agy-daddy.pet');
  } finally {
    await harness.cleanup();
  }
});

test('agy-daddy.pet 多通知队列翻页、重要标识与忽略顺位联动', async () => {
  const harness = createMockHostHarness({
    onRpc(method, body) {
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            'cid-bg': {
              status: 'CASCADE_RUN_STATUS_IDLE',
              stepCount: 2,
              workspaces: [{ workspaceFolderAbsoluteUri: 'file:///work/alpha' }],
              annotations: { title: '审批会话' }
            },
            'cid-reply': {
              status: 'CASCADE_RUN_STATUS_IDLE',
              stepCount: 2,
              workspaces: [{ workspaceFolderAbsoluteUri: 'file:///work/beta' }],
              annotations: { title: '回复会话' }
            }
          }
        };
      }
      if (method === 'GetCascadeTrajectorySteps' && body?.cascadeId === 'cid-bg') {
        return {
          steps: [
            { type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'CORTEX_STEP_STATUS_DONE' },
            {
              type: 'CORTEX_STEP_TYPE_RUN_COMMAND',
              status: 'CORTEX_STEP_STATUS_PENDING',
              requestedInteraction: { runCommand: { commandLine: 'npm test' } }
            }
          ]
        };
      }
      if (method === 'GetCascadeTrajectorySteps' && body?.cascadeId === 'cid-reply') {
        return {
          steps: [
            { type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'CORTEX_STEP_STATUS_DONE' },
            {
              type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
              status: 'CORTEX_STEP_STATUS_DONE',
              plannerResponse: { response: '已完成重构与测试验证。' }
            }
          ]
        };
      }
      return {};
    }
  });

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    const petSvc = harness.bus.getServiceProxy('pet');
    // 等待 pollTrajectories (2s) 与 pollTailSteps (500ms) 拉取两路会话步骤
    const deadline = Date.now() + 4500;
    let snap = await petSvc.getSnapshot();
    while ((snap.state.attention.totalCount || 0) < 2 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 150));
      snap = await petSvc.getSnapshot();
    }

    assert.equal(snap.state.attention.totalCount, 2);
    assert.equal(snap.state.attention.activeIndex, 0);
    assert.equal(snap.state.attention.activeBubble?.id, 'cid-bg:1:approval');
    assert.equal(snap.state.attention.activeBubble?.priority, 'high');

    let overlayState = Array.from(harness.overlayManager.backend.states.values())[0];
    assert.equal(overlayState?.bubble?.important, true);
    assert.equal(overlayState?.bubble?.index, 0);
    assert.equal(overlayState?.bubble?.total, 2);

    // 下一条
    await petSvc.handleInteraction({ action: 'bubble-next', bubbleId: 'cid-bg:1:approval' });
    snap = await petSvc.getSnapshot();
    assert.equal(snap.state.attention.activeIndex, 1);
    assert.equal(snap.state.attention.activeBubble?.id, 'cid-reply:1:reply');
    overlayState = Array.from(harness.overlayManager.backend.states.values())[0];
    assert.equal(overlayState?.bubble?.important, false);
    assert.equal(overlayState?.bubble?.index, 1);

    // 上一条
    await petSvc.handleInteraction({ action: 'bubble-prev', bubbleId: 'cid-reply:1:reply' });
    snap = await petSvc.getSnapshot();
    assert.equal(snap.state.attention.activeIndex, 0);
    assert.equal(snap.state.attention.activeBubble?.id, 'cid-bg:1:approval');

    // 忽略当前条目后自动顺位到下一条
    await petSvc.handleInteraction({ action: 'bubble-dismiss', bubbleId: 'cid-bg:1:approval' });
    snap = await petSvc.getSnapshot();
    assert.equal(snap.state.attention.totalCount, 1);
    assert.equal(snap.state.attention.activeIndex, 0);
    assert.equal(snap.state.attention.activeBubble?.id, 'cid-reply:1:reply');

    await harness.unloadPlugin('agy-daddy.pet');
    harness.assertCleanDispose('agy-daddy.pet');
  } finally {
    await harness.cleanup();
  }
});

test('agy-daddy.pet displayMode 仅桌面/仅Web/双端配置双向同步', async () => {
  assert.deepEqual(displayModeToFlags('desktop-only'), { desktopVisible: true, webVisible: false });
  assert.deepEqual(displayModeToFlags('web-only'), { desktopVisible: false, webVisible: true });
  assert.deepEqual(displayModeToFlags('none'), { desktopVisible: false, webVisible: false });
  assert.deepEqual(displayModeToFlags('both'), { desktopVisible: true, webVisible: true });
  assert.equal(flagsToDisplayMode(true, false), 'desktop-only');
  assert.equal(flagsToDisplayMode(false, true), 'web-only');

  assert.equal(normalizeSettings({ displayMode: 'desktop-only' }).webVisible, false);
  assert.equal(normalizeSettings({ displayMode: 'desktop-only' }).desktopVisible, true);
  assert.equal(normalizeSettings({ displayMode: 'web-only', desktopVisible: true, webVisible: true }).desktopVisible, false);
  assert.equal(normalizeSettings({ desktopVisible: false, webVisible: true }).displayMode, 'web-only');

  const harness = createMockHostHarness({});
  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    const petSvc = harness.bus.getServiceProxy('pet');

    // 切换为仅桌面显示：保留桌面浮窗，关闭 webVisible
    await harness.updatePluginSettings('agy-daddy.pet', { displayMode: 'desktop-only' });
    await new Promise((r) => setTimeout(r, 40));
    let snap = await petSvc.getSnapshot();
    assert.equal(snap.state.displayMode, 'desktop-only');
    assert.equal(snap.state.desktopVisible, true);
    assert.equal(snap.state.webVisible, false);
    assert.equal(harness.overlayManager.listPluginWindows('agy-daddy.pet').length, 1);

    // 切换为仅 Web 显示：销毁桌面浮窗，开启 webVisible
    await harness.updatePluginSettings('agy-daddy.pet', { displayMode: 'web-only' });
    await new Promise((r) => setTimeout(r, 40));
    snap = await petSvc.getSnapshot();
    assert.equal(snap.state.displayMode, 'web-only');
    assert.equal(snap.state.desktopVisible, false);
    assert.equal(snap.state.webVisible, true);
    assert.equal(harness.overlayManager.listPluginWindows('agy-daddy.pet').length, 0);

    // 切回双端显示：恢复桌面浮窗与 webVisible
    await harness.updatePluginSettings('agy-daddy.pet', { displayMode: 'both' });
    await new Promise((r) => setTimeout(r, 40));
    snap = await petSvc.getSnapshot();
    assert.equal(snap.state.displayMode, 'both');
    assert.equal(snap.state.desktopVisible, true);
    assert.equal(snap.state.webVisible, true);
    assert.equal(harness.overlayManager.listPluginWindows('agy-daddy.pet').length, 1);

    await harness.unloadPlugin('agy-daddy.pet');
    harness.assertCleanDispose('agy-daddy.pet');
  } finally {
    await harness.cleanup();
  }
});

test('agy-daddy.pet 底部指标：模型名回退解析、多工作中会话汇总及归零边界', async () => {
  let summaryMode = 'idle-empty';
  let cid2Calls = 0;

  async function waitForSnapshot(petSvc, predicate, timeoutMs = 5000) {
    const deadline = Date.now() + timeoutMs;
    let snap = await petSvc.getSnapshot();
    while (!predicate(snap) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 100));
      snap = await petSvc.getSnapshot();
    }
    return snap;
  }

  const harness = createMockHostHarness({
    onRpc(method, body) {
      if (method === 'GetUserStatus') {
        return {
          userStatus: {
            cascadeModelConfigData: {
              clientModelConfigs: [
                {
                  label: 'Orchestrator (Neon)',
                  modelOrAlias: { model: 'MODEL_PLACEHOLDER_M537' },
                  modelId: 'gemini-pro-orchestrator-neon'
                }
              ]
            }
          }
        };
      }
      if (method === 'GetAvailableModels') {
        return {
          response: {
            models: {
              'gemini-4-neon-high': {
                model: 'MODEL_PLACEHOLDER_M532',
                displayName: 'Gemini 4 Neon (High)'
              }
            }
          }
        };
      }
      if (method === 'GetAllCascadeTrajectories') {
        if (summaryMode === 'idle-empty') {
          return { trajectorySummaries: {} };
        }
        if (summaryMode === 'idle-with-steps') {
          return {
            trajectorySummaries: {
              'cid-1': {
                status: 'CASCADE_RUN_STATUS_IDLE',
                stepCount: 2,
                workspaces: [{ workspaceFolderAbsoluteUri: 'file:///work/alpha' }],
                annotations: { title: 'Idle Model Probe' }
              }
            }
          };
        }
        if (summaryMode === 'multi-running') {
          return {
            trajectorySummaries: {
              'cid-1': {
                status: 'CASCADE_RUN_STATUS_RUNNING',
                stepCount: 2,
                workspaces: [{ workspaceFolderAbsoluteUri: 'file:///work/alpha' }],
                annotations: { title: 'Run 1' }
              },
              'cid-2': {
                status: 'CASCADE_RUN_STATUS_RUNNING',
                stepCount: 2,
                workspaces: [{ workspaceFolderAbsoluteUri: 'file:///work/beta' }],
                annotations: { title: 'Run 2' }
              },
              'cid-sub': {
                status: 'CASCADE_RUN_STATUS_RUNNING',
                isSubagent: true,
                stepCount: 1,
                workspaces: [{ workspaceFolderAbsoluteUri: 'file:///work/alpha' }],
                annotations: { title: 'Subagent' }
              }
            }
          };
        }
        return {
          trajectorySummaries: {
            'cid-1': {
              status: 'CASCADE_RUN_STATUS_IDLE',
              stepCount: 3,
              workspaces: [{ workspaceFolderAbsoluteUri: 'file:///work/alpha' }],
              annotations: { title: 'Done 1' }
            },
            'cid-2': {
              status: 'CASCADE_RUN_STATUS_IDLE',
              stepCount: 3,
              workspaces: [{ workspaceFolderAbsoluteUri: 'file:///work/beta' }],
              annotations: { title: 'Done 2' }
            }
          }
        };
      }
      if (method === 'GetCascadeTrajectorySteps') {
        if (body?.cascadeId === 'cid-1') {
          return {
            steps: [
              {
                type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
                status: 'CORTEX_STEP_STATUS_RUNNING',
                metadata: {
                  chatModel: { model: 'MODEL_M532', modelDisplayName: 'Gemini 4 Neon (High)' }
                },
                plannerResponse: {
                  response: 'alpha'
                }
              },
              {
                type: 'CORTEX_STEP_TYPE_GENERATE_IMAGE',
                status: 'CORTEX_STEP_STATUS_DONE',
                metadata: {
                  chatModel: { model: 'MODEL_M50_IMAGE', modelDisplayName: 'Shadow Image' }
                }
              }
            ]
          };
        }
        if (body?.cascadeId === 'cid-2') {
          cid2Calls += 1;
          return {
            steps: [
              {
                type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
                status: 'CORTEX_STEP_STATUS_RUNNING',
                plannerResponse: {
                  response: 'chunk '.repeat(cid2Calls * 18)
                }
              }
            ]
          };
        }
      }
      return {};
    }
  });

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    const petSvc = harness.bus.getServiceProxy('pet');

    // 1. 初始无会话、无模型 -> modelName=null, workingSessionCount=0, totalTps=0
    const snapIdle = await petSvc.getSnapshot();
    assert.deepEqual(snapIdle.state.metrics, {
      modelName: null,
      workingSessionCount: 0,
      totalTps: 0
    });
    let overlayState = Array.from(harness.overlayManager.backend.states.values())[0];
    assert.deepEqual(overlayState?.footer, {
      primary: '未知模型',
      secondary: '运行中 0 · 0 tok/s',
      tone: 'neutral'
    });

    // 2. snapshot 为 Unknown 占位时，跳过影子模型并从步骤提取有效模型名
    summaryMode = 'idle-with-steps';
    harness.bus.setState('agy-daddy.context', 'state:context.snapshot@1', {
      cascadeId: 'cid-1',
      model: 'Unknown',
      modelRaw: ''
    });
    const snapFromSteps = await waitForSnapshot(
      petSvc,
      (s) => s.state.metrics?.modelName === 'Gemini 4 Neon (High)',
      5000
    );
    assert.equal(snapFromSteps.state.metrics.modelName, 'Gemini 4 Neon (High)');

    // 3. snapshot 提供原始规划模型 ID 时映射为对外显示名称
    harness.bus.setState('agy-daddy.context', 'state:context.snapshot@1', {
      cascadeId: 'cid-1',
      model: 'gemini-pro-orchestrator-neon',
      modelRaw: 'MODEL_PLACEHOLDER_M537'
    });
    const snapFromOrchId = await waitForSnapshot(
      petSvc,
      (s) => s.state.metrics?.modelName === 'Orchestrator (Neon)',
      1000
    );
    assert.equal(snapFromOrchId.state.metrics.modelName, 'Orchestrator (Neon)');

    // 4. snapshot 提供真实对外模型名时优先复用
    harness.bus.setState('agy-daddy.context', 'state:context.snapshot@1', {
      cascadeId: 'cid-1',
      model: 'Claude Opus 5.5 (High)',
      modelRaw: 'claude-opus-5-5'
    });
    const snapFromCtx = await waitForSnapshot(
      petSvc,
      (s) => s.state.metrics?.modelName === 'Claude Opus 5.5 (High)',
      1000
    );
    assert.equal(snapFromCtx.state.metrics.modelName, 'Claude Opus 5.5 (High)');

    // 4. 多工作中会话并行：2 个顶层 RUNNING 会话（排除 isSubagent），live 覆盖焦点会话 TPS 且不重复计数
    summaryMode = 'multi-running';
    const snapRunning = await waitForSnapshot(
      petSvc,
      (s) => s.state.metrics?.workingSessionCount === 2 && s.state.metrics?.totalTps > 0,
      5000
    );
    assert.equal(snapRunning.state.metrics.workingSessionCount, 2);
    const bgTpsOnly = snapRunning.state.metrics.totalTps;
    assert.ok(bgTpsOnly > 0, `expected positive step-estimated TPS, got ${bgTpsOnly}`);

    harness.bus.setState('agy-daddy.context', 'state:context.live@1', {
      cascadeId: 'cid-1',
      busy: true,
      phase: 'streaming',
      tps: 50.5,
      updatedAt: Date.now()
    });
    const snapMulti = await waitForSnapshot(
      petSvc,
      (s) => s.state.metrics?.totalTps > 50.5,
      2000
    );
    assert.equal(snapMulti.state.metrics.workingSessionCount, 2);
    assert.ok(snapMulti.state.metrics.totalTps >= Number((50.5 + bgTpsOnly).toFixed(1)));
    await new Promise((r) => setTimeout(r, 250));
    overlayState = Array.from(harness.overlayManager.backend.states.values())[0];
    assert.equal(overlayState?.footer?.primary, 'Claude Opus 5.5 (High)');
    assert.equal(overlayState?.footer?.tone, 'active');
    assert.match(overlayState?.footer?.secondary || '', /^运行中 2 · \d+(\.\d+)? tok\/s$/);

    // 5. 所有会话恢复 IDLE 且 live busy=false -> 计数与速率归零
    summaryMode = 'all-idle';
    harness.bus.setState('agy-daddy.context', 'state:context.live@1', {
      cascadeId: 'cid-1',
      busy: false,
      phase: 'idle',
      tps: null,
      updatedAt: Date.now()
    });
    const snapAfterIdle = await waitForSnapshot(
      petSvc,
      (s) => s.state.metrics?.workingSessionCount === 0,
      5000
    );
    assert.equal(snapAfterIdle.state.metrics.workingSessionCount, 0);
    assert.equal(snapAfterIdle.state.metrics.totalTps, 0);
    await new Promise((r) => setTimeout(r, 250));
    overlayState = Array.from(harness.overlayManager.backend.states.values())[0];
    assert.deepEqual(overlayState?.footer, {
      primary: 'Claude Opus 5.5 (High)',
      secondary: '运行中 0 · 0 tok/s',
      tone: 'neutral'
    });

    await harness.unloadPlugin('agy-daddy.pet');
    harness.assertCleanDispose('agy-daddy.pet');
  } finally {
    await harness.cleanup();
  }
});
