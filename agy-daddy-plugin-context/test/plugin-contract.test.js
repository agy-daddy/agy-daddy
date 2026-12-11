'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PLUGIN_ROOT = path.resolve(__dirname, '..');
const HOST_ROOT = process.env.AGY_DADDY_HOST_DIR
  ? path.resolve(process.env.AGY_DADDY_HOST_DIR)
  : path.resolve(PLUGIN_ROOT, '..', 'agy-daddy-host');

const { createMockHostHarness } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));

async function waitFor(predicate, { timeoutMs = 3000, intervalMs = 20, message = 'Condition not met within timeout' } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  assert.ok(predicate(), message);
}

test('插件契约：极简 icon+数字 互斥胶囊、就近向上弹窗、详情面板解释、流式 ~tok/s 方案 A 与零泄漏 dispose', async () => {
  // 1. 全 src 目录禁用色静态门禁
  const forbidden = [
    /#10b981/i,
    /16,\s*185,\s*129/,
    /#34d399/i,
    /#059669/i,
    /#38bdf8/i,
    /56,\s*189,\s*248/,
    /2,\s*132,\s*199/,
    /#7dd3fc/i,
    /#(?:0369a1|0c4a6e)/i,
    /#(?:fb923c|c2410c)|249,\s*115,\s*22|234,\s*88,\s*12/i
  ];
  for (const fileName of fs.readdirSync(path.join(PLUGIN_ROOT, 'src'))) {
    const full = path.join(PLUGIN_ROOT, 'src', fileName);
    const src = fs.readFileSync(full, 'utf8');
    for (const re of forbidden) {
      assert.equal(re.test(src), false, `${fileName} violated theme color gate: ${re}`);
    }
  }

  const telemetryEvents = [];
  const sampleRpcHandler = (method) => {
    if (method === 'GetAvailableModels') {
      return {
        models: {
          'claude-opus-5-5': { model: 'claude-opus-5-5', displayName: 'Claude Opus 5.5', maxTokens: 1000000 }
        }
      };
    }
    if (method === 'GetAllCascadeTrajectories') {
      return {
        trajectorySummaries: {
          '11111111-2222-3333-4444-555555555555': {
            lastModifiedTime: '2026-11-21T10:00:00Z',
            annotations: { title: '测试会话' }
          }
        }
      };
    }
    if (method === 'GetCascadeTrajectoryGeneratorMetadata') {
      return {
        generatorMetadata: [
          {
            stepIndices: [0],
            createdAt: '2026-11-21T09:59:00Z',
            chatModel: {
              model: 'claude-opus-5-5',
              modelDisplayName: 'Claude Opus 5.5',
              timeToFirstToken: '0.5s',
              streamingDuration: '1.5s',
              usage: { responseId: 'call-ctx-0', inputTokens: 8000, cacheReadTokens: 2000, outputTokens: 200 },
              chatStartMetadata: { contextWindowMetadata: { maxContextTokens: 1000000 } }
            }
          },
          {
            stepIndices: [1],
            createdAt: '2026-11-21T10:00:00Z',
            chatModel: {
              model: 'claude-opus-5-5',
              modelDisplayName: 'Claude Opus 5.5',
              timeToFirstToken: '0.5s',
              streamingDuration: '1.5s',
              usage: { responseId: 'call-ctx-1', inputTokens: 2000, cacheReadTokens: 18000, outputTokens: 400 },
              chatStartMetadata: { contextWindowMetadata: { maxContextTokens: 1000000 } }
            }
          }
        ]
      };
    }
    if (method === 'GetCascadeTrajectory') {
      return {
        steps: [
          { userInput: { userResponse: '测试提问' } },
          { plannerResponse: { response: '测试回答', thinking: '思考' } }
        ]
      };
    }
    return {};
  };

  const harness = createMockHostHarness({ onRpc: sampleRpcHandler });
  try {
    // 种子对话区与流式取消按钮以验证方案 A 实时测速
    const msgList = harness.mockDoc.createElement('div');
    msgList.setAttribute('data-testid', 'turn-cards-container');
    const agentResp = harness.mockDoc.createElement('div');
    agentResp.setAttribute('data-testid', 'agent-response');
    agentResp.textContent = '';
    msgList.appendChild(agentResp);
    harness.mockDoc.body.appendChild(msgList);

    const cancelBtn = harness.mockDoc.createElement('button');
    cancelBtn.setAttribute('data-testid', 'input-cancel-button');
    cancelBtn.disabled = true;

    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    harness.bus.onEvent('test', 'telemetry:generator-calls@1', (p) => telemetryEvents.push(p));

    const loaded = await harness.loadAndRunPlugin(PLUGIN_ROOT, {
      trustLevel: 'T0'
    });
    assert.equal(loaded.manifest.id, 'agy-daddy.context');
    assert.equal(loaded.manifest.world, 'isolated');
    assert.equal(loaded.trust.world, 'isolated');
    assert.equal((loaded.manifest.permissions || []).includes('page:main-world'), false);
    assert.equal('migrations' in (loaded.manifest.contributes || {}), false);

    // 验证私有 /settings 路由已彻底删除
    const deadSettingsResp = await fetch(`http://127.0.0.1:${port}/plugins/agy-daddy.context/settings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-AGY-Plugin-Token': loaded.pluginToken
      },
      body: JSON.stringify({ action: 'get' })
    });
    assert.equal(deadSettingsResp.status, 404);

    // 验证 Pulse 胶囊样式与 Shadow 面板样式均已注入并可清洁回收
    const injectedStyle = harness.mockDoc.querySelector('style[data-agy-style="agy-daddy.context"][data-agy-style-id="context-pulse-styles"]');
    assert.ok(injectedStyle, 'Expected context-pulse-styles injected into document');
    assert.match(injectedStyle.textContent, /#agy-pulse-context-capsule/);
    assert.match(injectedStyle.textContent, /#agy-pulse-context-wrap[\s\S]*display:\s*flex/);
    assert.match(injectedStyle.textContent, /#agy-pulse-context-wrap[\s\S]*justify-content:\s*flex-end/);
    assert.match(injectedStyle.textContent, /#agy-pulse-context-wrap[\s\S]*padding:\s*5px 2px 0 2px/);
    assert.match(injectedStyle.textContent, /#agy-pulse-context-wrap[\s\S]*margin:\s*4px 0 0 0/);

    const shadowRoot = harness.mockDoc.getElementById('agy-daddy-host').shadowRoot;
    const shadowPanelStyle = shadowRoot.querySelector('style[data-agy-style="agy-daddy.context"][data-agy-style-id="context-panel-styles"]');
    assert.ok(shadowPanelStyle, 'Expected context-panel-styles injected into shadowRoot');
    assert.match(shadowPanelStyle.textContent, /@container/);

    // 默认 displayLocation === 'composer'：仅输入框下方极简 icon+数字 胶囊挂载，顶栏不挂载
    const barChildren = shadowRoot.querySelector('#agy-topbar-slots').children;
    assert.equal(barChildren.find((c) => c.id === 'agy-unit-agy-daddy.context-ring'), undefined);

    const pulseWrap = harness.mockDoc.getElementById('agy-pulse-context-wrap');
    assert.ok(pulseWrap, 'Expected #agy-pulse-context-wrap to be mounted');
    assert.equal(pulseWrap.getAttribute('data-position'), 'below-composer');
    const composerRootInitial = harness.mockDoc.querySelector('.surface-composer');
    assert.equal(pulseWrap.parentElement, composerRootInitial.parentElement, 'Pulse wrap must mount outside .surface-composer');
    const initialParentChildren = Array.from(composerRootInitial.parentElement.children);
    assert.equal(
      initialParentChildren.indexOf(pulseWrap),
      initialParentChildren.indexOf(composerRootInitial) + 1,
      'Pulse wrap must be mounted immediately after .surface-composer'
    );

    const pulseBtn = harness.mockDoc.querySelector('[data-agy-context-capsule="1"]');
    assert.ok(pulseBtn);
    assert.equal(pulseBtn.querySelectorAll('.agy-pulse-seg').length, 3);
    assert.match(pulseBtn.textContent, /20\.4k\/1M/);
    assert.match(pulseBtn.textContent, /30\.6k/);
    assert.match(pulseBtn.textContent, /200\/s/);
    assert.doesNotMatch(pulseBtn.textContent, /窗口|本对话|5h:/);
    assert.match(pulseBtn.getAttribute('title') || '', /上下文窗口/);
    assert.match(pulseBtn.getAttribute('data-dual-svg') || '', /<svg[^>]*data-occ=/);

    // 点击底部胶囊应向上就近弹出（data-placement="top", top="auto", bottom 非空）
    pulseBtn.getBoundingClientRect = () => ({ top: 700, left: 820, right: 1180, bottom: 726, width: 360, height: 26 });
    pulseBtn.click();
    await new Promise((r) => setTimeout(r, 20));
    const outerPopover = shadowRoot.querySelector('[data-agy-popover="agy-daddy.context:context-panel"]');
    assert.ok(outerPopover);
    assert.equal(outerPopover.hidden, false);
    assert.equal(outerPopover.getAttribute('data-placement'), 'top');
    assert.equal(outerPopover.style.getPropertyValue('top'), 'auto');
    assert.ok(outerPopover.style.getPropertyValue('bottom'));
    assert.ok(outerPopover.querySelector('.ag-popover-settings-btn'));
    assert.ok(outerPopover.querySelector('.ag-popover-close-btn'));

    // 面板采用扁平分割线布局与渐进披露：无嵌套卡片、无原始英文 reported、含中文标签与折叠指标说明
    const panelEl = shadowRoot.querySelector('#agy-context-panel');
    assert.ok(panelEl);
    assert.equal(panelEl.querySelector('.ag-panel-head'), null, 'Plugin body must not duplicate .ag-panel-head');
    assert.equal(panelEl.querySelectorAll('.settings-card-box').length, 0, 'Panel must avoid nested cards');
    assert.ok(panelEl.querySelectorAll('.ag-ctx-section').length >= 4);
    assert.doesNotMatch(panelEl.textContent, /\breported\b/);
    assert.match(panelEl.textContent, /上下文窗口/);
    assert.match(panelEl.textContent, /本对话累计/);
    assert.match(panelEl.textContent, /30\.6k/);
    assert.match(panelEl.textContent, /2 次调用/);
    assert.match(panelEl.textContent, /生成速度/);
    assert.match(panelEl.textContent, /200\/s/);
    assert.match(panelEl.textContent, /上下文构成/);
    assert.match(panelEl.textContent, /回复|用户|思考/);
    assert.match(panelEl.textContent, /指标说明/);
    assert.match(panelEl.textContent, /刷新/);
    assert.equal(panelEl.textContent.includes('$'), false, 'Context panel should not display billing currency');

    // 验证方案 A 流式实时测速：出现 cancelBtn 且正文增长 -> ~tok/s，并实时同步 state:context.live@1，结束后恢复精确值
    const liveStates = [];
    const unsubLive = harness.bus.subscribeState('test', 'state:context.live@1', (val) => {
      if (val) liveStates.push(val);
    });
    const composerRoot = harness.mockDoc.querySelector('.surface-composer');
    composerRoot.appendChild(cancelBtn);
    cancelBtn.disabled = false;
    agentResp.textContent = '';
    await waitFor(
      () => pulseBtn.getAttribute('data-streaming') === 'true' && /…|~[\d.]+\/s/.test(pulseBtn.textContent),
      { message: 'Expected streaming state to activate on 400ms heartbeat' }
    );
    assert.match(pulseBtn.textContent, /…|~[\d.]+\/s/);
    assert.equal(pulseBtn.getAttribute('data-streaming'), 'true');
    agentResp.textContent = 'A'.repeat(480);
    await waitFor(
      () => /~[\d.]+\/s/.test(pulseBtn.textContent)
        && /流式估算/.test(panelEl.textContent)
        && liveStates.some((s) => s.busy === true && s.phase === 'streaming' && Number(s.tps) > 0),
      { message: 'Expected live streaming ~tok/s and live state update' }
    );
    assert.match(pulseBtn.textContent, /~[\d.]+\/s/);
    assert.match(panelEl.textContent, /流式估算/);
    assert.ok(liveStates.some((s) => s.busy === true && s.phase === 'streaming' && Number(s.tps) > 0), 'Expected live state tps > 0 during streaming');

    // 结束流式 -> 自动切回 RPC 精确 200/s，live 状态回落为 idle
    cancelBtn.disabled = true;
    cancelBtn.remove();
    await waitFor(
      () => {
        const tail = liveStates[liveStates.length - 1];
        return pulseBtn.getAttribute('data-streaming') === 'false'
          && /200\/s/.test(pulseBtn.textContent)
          && /实测/.test(panelEl.textContent)
          && tail?.busy === false
          && tail?.phase === 'idle';
      },
      { message: 'Expected streaming completion to restore measured speed and idle live state' }
    );
    assert.equal(pulseBtn.getAttribute('data-streaming'), 'false');
    assert.match(pulseBtn.textContent, /200\/s/);
    assert.match(panelEl.textContent, /实测/);
    const lastLive = liveStates[liveStates.length - 1];
    assert.equal(lastLive?.busy, false);
    assert.equal(lastLive?.phase, 'idle');
    assert.equal(lastLive?.tps, null);
    unsubLive();

    // 切换为顶栏模式：底部胶囊卸载，顶栏单元挂载多段 icon+数字，点击顶栏向下弹出；支持百分比阈值
    await harness.updatePluginSettings('agy-daddy.context', {
      displayLocation: 'topbar',
      warnThreshold: '50%'
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(harness.mockDoc.getElementById('agy-pulse-context-wrap'), null);
    assert.equal(harness.mockDoc.querySelector('[data-agy-context-capsule="1"]'), null);
    const ringBtn = shadowRoot.querySelector('#agy-topbar-slots').children.find((c) => c.id === 'agy-unit-agy-daddy.context-ring');
    assert.ok(ringBtn, 'Topbar ring unit should mount when displayLocation=topbar');
    assert.equal(ringBtn.querySelectorAll('.ag-unit-seg').length, 3);
    assert.match(ringBtn.textContent, /20\.4k\/1M/);
    assert.match(ringBtn.textContent, /30\.6k/);
    assert.match(ringBtn.textContent, /200\/s/);
    assert.doesNotMatch(ringBtn.textContent, /窗口|本对话/);
    assert.match(panelEl.textContent, /预警 50%/);

    ringBtn.click();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(outerPopover.getAttribute('data-placement'), 'bottom');

    // 关闭速度显示 -> 顶栏胶囊隐藏速度段
    await harness.updatePluginSettings('agy-daddy.context', { showSpeed: false });
    await new Promise((r) => setTimeout(r, 20));
    assert.doesNotMatch(ringBtn.textContent, /200\/s/);

    // 切回输入框下方 -> 顶栏单元卸载，底部胶囊恢复
    await harness.updatePluginSettings('agy-daddy.context', {
      displayLocation: 'composer',
      showSpeed: true,
      warnThreshold: '240K',
      cliffThreshold: '328K'
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(shadowRoot.querySelector('#agy-topbar-slots').children.find((c) => c.id === 'agy-unit-agy-daddy.context-ring'), undefined);
    const restoredWrap = harness.mockDoc.getElementById('agy-pulse-context-wrap');
    assert.ok(restoredWrap, 'Restored #agy-pulse-context-wrap should exist');
    assert.equal(restoredWrap.parentElement, composerRootInitial.parentElement);
    const restoredParentChildren = Array.from(composerRootInitial.parentElement.children);
    assert.equal(
      restoredParentChildren.indexOf(restoredWrap),
      restoredParentChildren.indexOf(composerRootInitial) + 1
    );
    const restoredPulse = harness.mockDoc.querySelector('[data-agy-context-capsule="1"]');
    assert.ok(restoredPulse);
    assert.match(restoredPulse.textContent, /200\/s/);

    // 验证压缩触发策略 (remind / idle_prompt / cliff_auto) 与 丢缓存独立强开 + 草稿保护
    const compactEvents = [];
    const editorEl = harness.mockDoc.querySelector('[contenteditable="true"]');
    const sendBtnEl = harness.mockDoc.querySelector('[data-testid="input-send-button"]');
    const sentTexts = [];
    sendBtnEl.addEventListener('click', () => sentTexts.push(editorEl.textContent));

    let contextUi = null;
    await harness.rendererHost.mountPlugin('test.consumer', {
      mount(ctx) {
        contextUi = ctx.services.get('context-ui');
        ctx.events.on('context:auto-compact-triggered@1', (p) => compactEvents.push(p));
      }
    });
    assert.ok(contextUi);

    // 1) 默认 remind 策略：超预警不出现外置快捷压缩按钮，超断崖也不自动发
    await contextUi.evaluateCompactState({ hasSession: true, used: 350000, budget: 1000000, cacheDropDetected: false });
    const quickCompactBtn = harness.mockDoc.querySelector('[data-agy-compact-quick="1"]');
    assert.ok(quickCompactBtn);
    assert.equal(quickCompactBtn.hidden, true);
    assert.equal(sentTexts.length, 0);

    // 2) idle_prompt（仅开 A）：达预警且空闲无草稿时出现快捷按钮；有草稿或忙碌时隐藏；超断崖也不自动发；点击发送 /compact
    await harness.updatePluginSettings('agy-daddy.context', { compactPolicy: 'idle_prompt' });
    editorEl.textContent = '';
    const onlyARes = await contextUi.evaluateCompactState({ hasSession: true, used: 340000, budget: 1000000, cacheDropDetected: false });
    assert.equal(quickCompactBtn.hidden, false);
    assert.equal(onlyARes.triggered, false);
    assert.equal(sentTexts.length, 0);

    editorEl.textContent = '正在输入的草稿';
    harness.mockDoc.dispatchEvent({ type: 'input', target: editorEl });
    assert.equal(quickCompactBtn.hidden, true);

    editorEl.textContent = '';
    composerRoot.appendChild(cancelBtn);
    cancelBtn.disabled = false;
    await contextUi.evaluateCompactState({ hasSession: true, used: 250000, budget: 1000000, cacheDropDetected: false });
    assert.equal(quickCompactBtn.hidden, true);

    cancelBtn.disabled = true;
    cancelBtn.remove();
    await contextUi.evaluateCompactState({ hasSession: true, used: 250000, budget: 1000000, cacheDropDetected: false });
    assert.equal(quickCompactBtn.hidden, false);
    quickCompactBtn.click();
    assert.deepEqual(sentTexts, ['/compact']);

    // 3) cliff_auto（仅开 B）：预警区不显示外置快捷按钮；达断崖时 AI 忙碌不强杀，回复结束转为闲时自动发 /compact 并保护恢复草稿
    sentTexts.length = 0;
    editorEl.textContent = '';
    await harness.updatePluginSettings('agy-daddy.context', { compactPolicy: 'cliff_auto' });
    await contextUi.evaluateCompactState({ hasSession: true, used: 250000, budget: 1000000, cacheDropDetected: false });
    assert.equal(quickCompactBtn.hidden, true);

    editorEl.textContent = '别丢掉这段草稿';
    composerRoot.appendChild(cancelBtn);
    cancelBtn.disabled = false;
    const busyRes = await contextUi.evaluateCompactState({ hasSession: true, used: 340000, budget: 1000000, cacheDropDetected: false });
    assert.equal(busyRes.triggered, false);
    assert.equal(busyRes.pending, true);
    assert.equal(sentTexts.length, 0);

    cancelBtn.disabled = true;
    cancelBtn.remove();
    const idleRes = await contextUi.evaluateCompactState({ hasSession: true, used: 340000, budget: 1000000, cacheDropDetected: false });
    assert.equal(idleRes.triggered, true);
    assert.deepEqual(sentTexts, ['/compact']);
    assert.equal(idleRes.preservedDraft, true);
    await waitFor(
      () => editorEl.textContent === '别丢掉这段草稿',
      { message: 'Expected draft text to be restored after compact' }
    );
    assert.equal(editorEl.textContent, '别丢掉这段草稿');

    // 4) idle_and_cliff（开 A+B）：预警区显示快捷按钮，且达断崖空闲后也能自动发送
    await harness.updatePluginSettings('agy-daddy.context', { compactPolicy: 'idle_and_cliff' });
    editorEl.textContent = '';
    await contextUi.evaluateCompactState({ hasSession: true, used: 250000, budget: 1000000, cacheDropDetected: false });
    assert.equal(quickCompactBtn.hidden, false);

    sentTexts.length = 0;
    const abCliffRes = await contextUi.evaluateCompactState(
      { hasSession: true, used: 340000, budget: 1000000, cacheDropDetected: false },
      { bypassCooldown: true }
    );
    assert.equal(abCliffRes.triggered, true);
    assert.equal(abCliffRes.reason, 'cliff');
    assert.deepEqual(sentTexts, ['/compact']);

    // 5) 丢缓存独立强行触发：即使 compactPolicy='remind' 且 used < warnThreshold，只要 cacheDropDetected=true 即触发
    await harness.updatePluginSettings('agy-daddy.context', {
      compactPolicy: 'remind',
      autoCompactOnCacheDrop: true
    });
    await new Promise((r) => setTimeout(r, 10));
    sentTexts.length = 0;
    editorEl.textContent = '';
    const dropRes = await contextUi.evaluateCompactState(
      { hasSession: true, used: 160000, budget: 1000000, cacheDropDetected: true },
      { bypassCooldown: true }
    );
    assert.equal(dropRes.triggered, true);
    assert.equal(dropRes.reason, 'cache_drop');
    assert.deepEqual(sentTexts, ['/compact']);
    assert.equal(compactEvents.some((e) => e?.reason === 'cliff'), true);
    assert.equal(compactEvents.some((e) => e?.reason === 'cache_drop'), true);
    await harness.rendererHost.disposePlugin('test.consumer');

    // 验证命令 context.rescan
    const cmdSnap = await harness.executeCommand('context.rescan', [{ cascadeId: '11111111-2222-3333-4444-555555555555' }]);
    assert.equal(cmdSnap.used, 20400);
    assert.equal(cmdSnap.sessionUsage.totalTokens, 30600);
    assert.equal(cmdSnap.sessionUsage.callsCount, 2);

    // 验证事件广播与 callId 幂等去重
    assert.equal(telemetryEvents.length, 1);
    assert.equal(telemetryEvents[0].calls.length, 2);

    const ctxSvc = harness.bus.getServiceProxy('context');
    const bufferedCalls = await ctxSvc.getRecentCalls(0);
    assert.equal(bufferedCalls.length, 2);

    const snapWithoutUsage = await ctxSvc.rescan({ cascadeId: '11111111-2222-3333-4444-555555555555' });
    assert.equal(telemetryEvents.length, 1);
    assert.equal(snapWithoutUsage.referenceCost, null);

    harness.bus.provideService('agy-daddy.usage', 'usage', {
      estimateCallsCost(calls) {
        return { callsCount: calls.length, totalUsd: 0.1234 };
      }
    }, { realm: 'node' });

    const snapWithUsage = await ctxSvc.rescan({ cascadeId: '11111111-2222-3333-4444-555555555555' });
    assert.deepEqual(snapWithUsage.referenceCost, { callsCount: 2, totalUsd: 0.1234 });

    const mobileSnap = await ctxSvc.getMobileSnapshot({ cascadeId: '11111111-2222-3333-4444-555555555555' });
    assert.equal(mobileSnap.used, 20400);

    // isolated: true 查询新会话时返回空快照且不覆盖桌面端全局 latestSnapshot 与 state:context.snapshot@1
    const isolatedNew = await ctxSvc.getSnapshot({ isNewChat: true, isolated: true });
    assert.equal(isolatedNew.hasSession, false);
    assert.equal(isolatedNew.cascadeId, null);
    assert.equal(isolatedNew.used, null);
    const desktopSnapAfter = await ctxSvc.getSnapshot({});
    assert.equal(desktopSnapAfter.cascadeId, '11111111-2222-3333-4444-555555555555');
    assert.equal(desktopSnapAfter.used, 20400);
    assert.equal(mobileSnap.budget, 1000000);
    assert.equal(mobileSnap.sessionUsage.totalTokens, 30600);
    assert.equal(mobileSnap.speed.tps, 200);
    assert.equal(mobileSnap.cacheCliffRisk, 'none');
    assert.ok(mobileSnap.groups && typeof mobileSnap.groups.user === 'number');
    assert.deepEqual(mobileSnap.referenceCost, { callsCount: 2, totalUsd: 0.1234 });

    // 卸载并严格断言零泄漏
    await harness.unloadPlugin('agy-daddy.context');
    assert.equal(harness.mockDoc.querySelector('[data-agy-context-capsule="1"]'), null);
    assert.equal(harness.mockDoc.querySelector('style[data-agy-style="agy-daddy.context"]'), null);
    assert.equal(shadowRoot.querySelector('style[data-agy-style="agy-daddy.context"]'), null);
    harness.assertCleanDispose('agy-daddy.context');
  } finally {
    await harness.cleanup();
  }
});

test('回归：Lexical beforeinput 返回 false 且同步触发 document input 事件时，autoCompact 仅发送一次 /compact 并安全恢复草稿', async () => {
  const harness = createMockHostHarness();
  class MockInputEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.bubbles = Boolean(init.bubbles);
      this.cancelable = Boolean(init.cancelable);
      this.inputType = init.inputType || '';
      this.data = init.data ?? null;
      this.defaultPrevented = false;
    }
    preventDefault() {
      if (this.cancelable) this.defaultPrevented = true;
    }
  }
  const prevInputEvent = globalThis.InputEvent;
  globalThis.InputEvent = MockInputEvent;
  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    const doc = harness.mockDoc;
    const editorEl = doc.querySelector('[contenteditable="true"]');
    const sendBtnEl = doc.querySelector('[data-testid="input-send-button"]');
    const sentTexts = [];
    const insertedTexts = [];
    let beforeInputCount = 0;
    let listboxEl = null;

    function clearSlashMenu() {
      if (listboxEl) {
        listboxEl.remove();
        listboxEl = null;
      }
    }

    function showCompactOption() {
      clearSlashMenu();
      listboxEl = doc.createElement('div');
      listboxEl.setAttribute('role', 'listbox');
      const opt = doc.createElement('div');
      opt.setAttribute('role', 'option');
      const inner = doc.createElement('div');
      inner.className = 'cursor-pointer';
      const label = doc.createElement('span');
      label.textContent = 'compact 压缩上下文';
      inner.appendChild(label);
      opt.appendChild(inner);
      inner.addEventListener('click', () => {
        editorEl.textContent = '[pill:compact]';
        clearSlashMenu();
      });
      listboxEl.appendChild(opt);
      doc.body.appendChild(listboxEl);
    }

    editorEl.addEventListener('beforeinput', (ev) => {
      beforeInputCount += 1;
      if (ev.inputType === 'insertText' && typeof ev.data === 'string') {
        ev.preventDefault();
        insertedTexts.push(ev.data);
        editorEl.textContent = `${editorEl.textContent || ''}${ev.data}`;
        doc.dispatchEvent({ type: 'input', target: editorEl });
      }
    });

    sendBtnEl.addEventListener('click', () => {
      sentTexts.push(editorEl.textContent);
      editorEl.textContent = '';
    });

    doc.execCommand = (cmd, _ui, val) => {
      if (cmd === 'selectAll') return true;
      if (cmd === 'delete') {
        editorEl.textContent = '';
        clearSlashMenu();
        doc.dispatchEvent({ type: 'input', target: editorEl });
        return true;
      }
      if (cmd === 'insertText') {
        const ev = new MockInputEvent('beforeinput', {
          bubbles: true,
          cancelable: true,
          inputType: 'insertText',
          data: String(val ?? '')
        });
        doc.dispatchEvent(ev);
        editorEl.dispatchEvent(ev);
        if (editorEl.textContent === '/compact') {
          showCompactOption();
        } else {
          clearSlashMenu();
        }
        return !ev.defaultPrevented;
      }
      return false;
    };

    const compactEvents = [];
    let contextUi = null;
    await harness.rendererHost.mountPlugin('test.lexical.compact', {
      mount(ctx) {
        contextUi = ctx.services.get('context-ui');
        ctx.events.on('context:auto-compact-triggered@1', (p) => compactEvents.push(p));
      }
    });

    await harness.updatePluginSettings('agy-daddy.context', {
      compactPolicy: 'cliff_auto',
      autoCompactOnCacheDrop: true
    });

    // 1. 无草稿丢缓存触发：只写入一次 '/compact' 并仅发送一次
    editorEl.textContent = '';
    const res1 = await contextUi.evaluateCompactState(
      { hasSession: true, used: 160000, budget: 1000000, cacheDropDetected: true },
      { bypassCooldown: true }
    );
    assert.equal(res1.triggered, true);
    await waitFor(
      () => sentTexts.length >= 1 && compactEvents.length >= 1,
      { message: 'Expected /compact to be sent once' }
    );
    assert.equal(beforeInputCount, 1);
    assert.deepEqual(insertedTexts, ['/compact']);
    assert.deepEqual(sentTexts, ['[pill:compact]']);
    assert.equal(compactEvents.length, 1);

    // 2. 有草稿断崖自动压缩：先发送 '[pill:compact]'，320ms 后安全恢复草稿且不重复触发
    sentTexts.length = 0;
    insertedTexts.length = 0;
    beforeInputCount = 0;
    editorEl.textContent = '保留这段草稿';
    const res2 = await contextUi.evaluateCompactState(
      { hasSession: true, used: 340000, budget: 1000000, cacheDropDetected: false },
      { bypassCooldown: true }
    );
    assert.equal(res2.triggered, true);
    assert.equal(res2.preservedDraft, true);
    await waitFor(
      () => editorEl.textContent === '保留这段草稿' && insertedTexts.length >= 2 && compactEvents.length >= 2,
      { message: 'Expected /compact send and draft restoration after 320ms' }
    );
    assert.deepEqual(sentTexts, ['[pill:compact]']);
    assert.deepEqual(insertedTexts, ['/compact', '保留这段草稿']);
    assert.equal(beforeInputCount, 2);
    assert.equal(editorEl.textContent, '保留这段草稿');
    assert.equal(compactEvents.length, 2);

    await harness.rendererHost.disposePlugin('test.lexical.compact');
    await harness.unloadPlugin('agy-daddy.context');
    harness.assertCleanDispose('agy-daddy.context');
  } finally {
    if (prevInputEvent === undefined) delete globalThis.InputEvent;
    else globalThis.InputEvent = prevInputEvent;
    await harness.cleanup();
  }
});

test('跨插件状态广播：emptySnap/snapshot 携带 displayLocation/showSpeed/compactPolicy，无会话设置变更即时发布，getSettings 与 deactivate 置空', async () => {
  let hasActiveSession = false;
  const harness = createMockHostHarness({
    onRpc(method) {
      if (method === 'GetAllCascadeTrajectories') {
        return hasActiveSession
          ? {
              trajectorySummaries: {
                'ctx-sync-1': { lastModifiedTime: '2026-11-25T10:00:00Z', annotations: { title: '同步测试' } }
              }
            }
          : { trajectorySummaries: {} };
      }
      if (method === 'GetCascadeTrajectoryGeneratorMetadata') {
        return {
          generatorMetadata: hasActiveSession
            ? [{
                stepIndices: [0],
                chatModel: {
                  model: 'claude-opus-5-5',
                  usage: { responseId: 'r-1', inputTokens: 1000, cacheReadTokens: 500, outputTokens: 100 },
                  chatStartMetadata: { contextWindowMetadata: { maxContextTokens: 200000 } }
                }
              }]
            : []
        };
      }
      if (method === 'GetCascadeTrajectory') {
        return { steps: hasActiveSession ? [{ userInput: { userResponse: 'hi' } }] : [] };
      }
      return {};
    }
  });

  try {
    const stateEvents = [];
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    harness.bus.subscribeState('test', 'state:context.snapshot@1', (val) => stateEvents.push(val));

    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });
    const ctxSvc = harness.bus.getServiceProxy('context');

    const initSettings = await ctxSvc.getSettings();
    assert.equal(initSettings.displayLocation, 'composer');
    assert.equal(initSettings.showSpeed, true);
    assert.equal(initSettings.compactPolicy, 'remind');

    // 无活跃会话时 emptySnap 携带 displayLocation/showSpeed/compactPolicy
    const emptySnap = await ctxSvc.rescan();
    assert.equal(emptySnap.hasSession, false);
    assert.equal(emptySnap.displayLocation, 'composer');
    assert.equal(emptySnap.showSpeed, true);
    assert.equal(emptySnap.compactPolicy, 'remind');

    // 无活跃会话时修改 displayLocation / showSpeed / compactPolicy 仍立即更新 latestSnapshot 并发布 state
    await harness.updatePluginSettings('agy-daddy.context', {
      displayLocation: 'topbar',
      showSpeed: false,
      compactPolicy: 'idle_prompt'
    });
    await new Promise((r) => setTimeout(r, 20));
    const latestAfterIdleChange = stateEvents[stateEvents.length - 1];
    assert.ok(latestAfterIdleChange);
    assert.equal(latestAfterIdleChange.hasSession, false);
    assert.equal(latestAfterIdleChange.displayLocation, 'topbar');
    assert.equal(latestAfterIdleChange.showSpeed, false);
    assert.equal(latestAfterIdleChange.compactPolicy, 'idle_prompt');

    const updatedSettings = await ctxSvc.getSettings();
    assert.equal(updatedSettings.displayLocation, 'topbar');
    assert.equal(updatedSettings.showSpeed, false);
    assert.equal(updatedSettings.compactPolicy, 'idle_prompt');

    // 有活跃会话时 snapshot 携带设置字段，且设置变更即时同步
    hasActiveSession = true;
    const activeSnap = await ctxSvc.rescan({ cascadeId: 'ctx-sync-1' });
    assert.equal(activeSnap.hasSession, true);
    assert.equal(activeSnap.displayLocation, 'topbar');
    assert.equal(activeSnap.showSpeed, false);
    assert.equal(activeSnap.compactPolicy, 'idle_prompt');

    await harness.updatePluginSettings('agy-daddy.context', { displayLocation: 'composer', showSpeed: true });
    await new Promise((r) => setTimeout(r, 20));
    const latestAfterActiveChange = stateEvents[stateEvents.length - 1];
    assert.equal(latestAfterActiveChange.hasSession, true);
    assert.equal(latestAfterActiveChange.displayLocation, 'composer');
    assert.equal(latestAfterActiveChange.showSpeed, true);

    // 停用插件后 state:context.snapshot@1 置为 null
    await harness.unloadPlugin('agy-daddy.context');
    assert.equal(stateEvents[stateEvents.length - 1], null);
    harness.assertCleanDispose('agy-daddy.context');
  } finally {
    await harness.cleanup();
  }
});

test('回归：全新会话未发起消息时不读取历史缓存上下文占用，首次发消息后刷新为当前会话真实占用', async () => {
  const { createMockDocument } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));
  const doc = createMockDocument();
  let currentPhase = 'new_empty';

  const harness = createMockHostHarness({
    document: doc,
    pageUrl: 'https://127.0.0.1:51410/',
    onRpc(method, body) {
      if (method === 'GetAvailableModels') {
        return {
          models: {
            'claude-opus-5-5': { model: 'claude-opus-5-5', displayName: 'Claude Opus 5.5', maxTokens: 1000000 }
          }
        };
      }
      if (method === 'GetAllCascadeTrajectories') {
        if (currentPhase === 'first_msg_sent') {
          return {
            trajectorySummaries: {
              '22222222-3333-4444-5555-666666666666': {
                lastModifiedTime: '2026-11-26T12:00:00Z',
                annotations: { title: '新会话' }
              },
              '11111111-2222-3333-4444-555555555555': {
                lastModifiedTime: '2026-11-25T10:00:00Z',
                annotations: { title: '历史会话' }
              }
            }
          };
        }
        return {
          trajectorySummaries: {
            '11111111-2222-3333-4444-555555555555': {
              lastModifiedTime: '2026-11-25T10:00:00Z',
              annotations: { title: '历史会话' }
            }
          }
        };
      }
      if (method === 'GetCascadeTrajectoryGeneratorMetadata') {
        if (body?.cascadeId === '22222222-3333-4444-5555-666666666666') {
          return {
            generatorMetadata: [
              {
                stepIndices: [0],
                createdAt: '2026-11-26T12:00:00Z',
                chatModel: {
                  model: 'claude-opus-5-5',
                  modelDisplayName: 'Claude Opus 5.5',
                  usage: { responseId: 'new-call-0', inputTokens: 1200, cacheReadTokens: 800, outputTokens: 150 },
                  chatStartMetadata: { contextWindowMetadata: { maxContextTokens: 1000000 } }
                }
              }
            ]
          };
        }
        return {
          generatorMetadata: [
            {
              stepIndices: [0],
              createdAt: '2026-11-25T10:00:00Z',
              chatModel: {
                model: 'claude-opus-5-5',
                modelDisplayName: 'Claude Opus 5.5',
                usage: { responseId: 'old-call-0', inputTokens: 20000, cacheReadTokens: 230000, outputTokens: 1000 },
                chatStartMetadata: { contextWindowMetadata: { maxContextTokens: 1000000 } }
              }
            }
          ]
        };
      }
      if (method === 'GetCascadeTrajectory') {
        if (body?.cascadeId === '22222222-3333-4444-5555-666666666666') {
          return {
            steps: [
              { userInput: { userResponse: '你好' } },
              { plannerResponse: { response: '你好！' } }
            ]
          };
        }
        return {
          steps: [
            { userInput: { userResponse: '历史问题' } },
            { plannerResponse: { response: '历史回答' } }
          ]
        };
      }
      return {};
    }
  });

  try {
    const msgList = doc.createElement('div');
    msgList.setAttribute('data-testid', 'turn-cards-container');
    doc.body.appendChild(msgList);

    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    const pulseBtn = doc.querySelector('[data-agy-context-capsule="1"]');
    assert.ok(pulseBtn);

    // 1. 新会话未发送消息前：不读取历史 251k 会话，显示初始 '--' 且 state.hasSession === false
    assert.equal(pulseBtn.textContent.trim(), '--');
    assert.doesNotMatch(pulseBtn.textContent, /251k/);
    const initState = harness.bus.getState('state:context.snapshot@1')?.value;
    assert.equal(initState?.hasSession, false);
    assert.equal(initState?.used, null);

    // 即使调用 context-ui.rescan()，空新会话仍不得落回历史会话
    let contextUi = null;
    await harness.rendererHost.mountPlugin('test.newchat.observer', {
      mount(ctx) {
        contextUi = ctx.services.get('context-ui');
      }
    });
    const rescanEmpty = await contextUi.rescan();
    assert.equal(rescanEmpty?.hasSession, false);
    assert.equal(pulseBtn.textContent.trim(), '--');

    // 2. 首次发送消息后：出现消息 DOM，同步刷新为新会话真实占用 (2.1k/1M)
    currentPhase = 'first_msg_sent';
    const userMsg = doc.createElement('div');
    userMsg.setAttribute('data-testid', 'user-message');
    userMsg.textContent = '你好';
    msgList.appendChild(userMsg);
    await waitFor(
      () => {
        const snap = harness.bus.getState('state:context.snapshot@1')?.value;
        return /2\.2k\/1M|2\.1k\/1M/.test(pulseBtn.textContent) && snap?.hasSession === true;
      },
      { message: 'Expected new session context usage to refresh after first message' }
    );

    assert.match(pulseBtn.textContent, /2\.2k\/1M|2\.1k\/1M/);
    const activeState = harness.bus.getState('state:context.snapshot@1')?.value;
    assert.equal(activeState?.hasSession, true);
    assert.equal(activeState?.cascadeId, '22222222-3333-4444-5555-666666666666');
    assert.equal(activeState?.used, 2150);

    // 3. 从活跃会话切回全新空白会话 -> 立即重置回 '--'，不再显示 2.2k
    msgList.textContent = '';
    await waitFor(
      () => {
        const snap = harness.bus.getState('state:context.snapshot@1')?.value;
        return pulseBtn.textContent.trim() === '--' && snap?.hasSession === false;
      },
      { message: 'Expected context capsule and state to reset when returning to empty session' }
    );
    assert.equal(pulseBtn.textContent.trim(), '--');
    const resetState = harness.bus.getState('state:context.snapshot@1')?.value;
    assert.equal(resetState?.hasSession, false);
    assert.equal(resetState?.used, null);

    await harness.rendererHost.disposePlugin('test.newchat.observer');
    await harness.unloadPlugin('agy-daddy.context');
    harness.assertCleanDispose('agy-daddy.context');
  } finally {
    await harness.cleanup();
  }
});

test('端到端联动：消费 usage 服务展示当前会话参考费用，支持 USD/CNY 币种切换、顶栏/底部胶囊、showCost 开关与优雅降级', async () => {
  const { createMockDocument } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));
  const doc = createMockDocument();
  let currentCurrency = 'USD';

  const harness = createMockHostHarness({
    document: doc,
    onRpc(method) {
      if (method === 'GetAvailableModels') {
        return {
          models: {
            'claude-opus-5-5': { model: 'claude-opus-5-5', displayName: 'Claude Opus 5.5', maxTokens: 1000000 }
          }
        };
      }
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            'cost-sess-1': { lastModifiedTime: '2026-11-29T08:00:00Z', annotations: { title: '费用测试会话' } }
          }
        };
      }
      if (method === 'GetCascadeTrajectoryGeneratorMetadata') {
        return {
          generatorMetadata: [
            {
              stepIndices: [0],
              createdAt: '2026-11-29T08:00:00Z',
              chatModel: {
                model: 'claude-opus-5-5',
                modelDisplayName: 'Claude Opus 5.5',
                timeToFirstToken: '0.5s',
                streamingDuration: '1.0s',
                usage: { responseId: 'cost-call-1', inputTokens: 10000, cacheReadTokens: 20000, outputTokens: 300 },
                chatStartMetadata: { contextWindowMetadata: { maxContextTokens: 1000000 } }
              }
            }
          ]
        };
      }
      if (method === 'GetCascadeTrajectory') {
        return {
          steps: [
            { userInput: { userResponse: '计算成本' } },
            { plannerResponse: { response: '完成' } }
          ]
        };
      }
      return {};
    }
  });

  try {
    const msgList = doc.createElement('div');
    msgList.setAttribute('data-testid', 'turn-cards-container');
    const uMsg = doc.createElement('div');
    uMsg.setAttribute('data-testid', 'user-message');
    uMsg.textContent = '计算成本';
    msgList.appendChild(uMsg);
    doc.body.appendChild(msgList);

    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });

    // 1. 无 usage 服务时：优雅降级，胶囊不展示费用，面板隐藏费用金额（无 $）且给出友好提示
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });
    const shadowRoot = doc.getElementById('agy-daddy-host').shadowRoot;
    const pulseBtn = doc.querySelector('[data-agy-context-capsule="1"]');
    assert.ok(pulseBtn);
    assert.equal(pulseBtn.querySelector('[data-kind="cost"]'), null);

    pulseBtn.click();
    await new Promise((r) => setTimeout(r, 30));
    const panelEl = shadowRoot.querySelector('#agy-context-panel');
    assert.ok(panelEl);
    assert.equal(panelEl.textContent.includes('$'), false);
    assert.ok(panelEl.querySelector('[data-ctx-cost="unavailable"]'));

    // 2. 启用 usage 服务后：联动展示当前会话费用 ($0.05)
    harness.bus.provideService('agy-daddy.usage', 'usage', {
      estimateCallsCost(calls) {
        const rate = currentCurrency === 'CNY' ? 7.25 : 1;
        const symbol = currentCurrency === 'CNY' ? '¥' : '$';
        const totalUsd = 0.05;
        return {
          callsCount: calls.length,
          pricedCount: calls.length,
          unpricedCount: 0,
          totalUsd,
          currency: currentCurrency,
          exchangeRate: rate,
          currencySymbol: symbol,
          totalDisplayCost: Number((totalUsd * rate).toFixed(4)),
          byModel: {
            'claude-opus-5-5': { calls: calls.length, tokens: 30300, costUSD: totalUsd, isPriced: true }
          }
        };
      }
    }, { realm: 'node' });

    const ctxSvc = harness.bus.getServiceProxy('context');
    await ctxSvc.rescan({ cascadeId: 'cost-sess-1' });
    let contextUi = null;
    await harness.rendererHost.mountPlugin('test.cost.observer', {
      mount(ctx) {
        contextUi = ctx.services.get('context-ui');
      }
    });
    await contextUi.rescan();
    await new Promise((r) => setTimeout(r, 20));

    const costSeg = pulseBtn.querySelector('[data-kind="cost"]');
    assert.ok(costSeg, 'Expected cost segment in composer capsule');
    assert.equal(costSeg.textContent, '$0.05');
    assert.match(panelEl.querySelector('[data-ctx-cost="1"]')?.textContent || '', /参考费用.*\$0\.05/);

    // 3. usage 切换币种为 CNY 后通过 state:usage.summary@1 同步刷新为 ¥0.36
    currentCurrency = 'CNY';
    harness.bus.setState('agy-daddy.usage', 'state:usage.summary@1', {
      currency: 'CNY',
      exchangeRate: 7.25,
      currencySymbol: '¥'
    });
    await new Promise((r) => setTimeout(r, 20));
    const snapAfterCny = await ctxSvc.getSnapshot({ cascadeId: 'cost-sess-1' });
    assert.equal(snapAfterCny.referenceCost.currency, 'CNY');
    assert.equal(snapAfterCny.referenceCost.currencySymbol, '¥');
    await contextUi.rescan();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(pulseBtn.querySelector('[data-kind="cost"]')?.textContent, '¥0.36');
    assert.match(panelEl.querySelector('[data-ctx-cost="1"]')?.textContent || '', /¥0\.36/);

    // 4. 切至顶栏模式时同步显示费用分段
    await harness.updatePluginSettings('agy-daddy.context', { displayLocation: 'topbar' });
    await new Promise((r) => setTimeout(r, 20));
    const ringBtn = shadowRoot.querySelector('#agy-topbar-slots').children.find((c) => c.id === 'agy-unit-agy-daddy.context-ring');
    assert.ok(ringBtn);
    assert.match(ringBtn.textContent, /¥0\.36/);

    // 5. 关闭 showCost 开关后胶囊与面板均立即隐藏费用；重新开启后恢复
    await harness.updatePluginSettings('agy-daddy.context', { showCost: false });
    await new Promise((r) => setTimeout(r, 20));
    assert.doesNotMatch(ringBtn.textContent, /¥0\.36/);
    assert.equal(panelEl.querySelector('[data-ctx-cost]'), null);

    await harness.updatePluginSettings('agy-daddy.context', { displayLocation: 'composer', showCost: true });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(doc.querySelector('[data-agy-context-capsule="1"] [data-kind="cost"]')?.textContent, '¥0.36');
    assert.match(panelEl.querySelector('[data-ctx-cost="1"]')?.textContent || '', /¥0\.36/);

    await harness.rendererHost.disposePlugin('test.cost.observer');
    await harness.unloadPlugin('agy-daddy.context');
    harness.assertCleanDispose('agy-daddy.context');
  } finally {
    await harness.cleanup();
  }
});

test('P0-2: 空闲态 400ms 心跳零重复 live-state 广播，且非空会话跳过全量 DOM 扫描', async () => {
  const harness = createMockHostHarness({
    pageUrl: 'https://127.0.0.1:51410/cascade/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    onRpc(method) {
      if (method === 'GetCascadeTrajectoryGeneratorMetadata') {
        return {
          generatorMetadata: [{
            stepIndices: [0],
            createdAt: '2026-11-25T10:00:00Z',
            chatModel: {
              model: 'claude-opus-5-5',
              usage: { responseId: 'idle-r1', inputTokens: 1000, cacheReadTokens: 2000, outputTokens: 100 },
              chatStartMetadata: { contextWindowMetadata: { maxContextTokens: 1000000 } }
            }
          }]
        };
      }
      if (method === 'GetCascadeTrajectory') {
        return { steps: [{ status: 'CORTEX_STEP_STATUS_DONE', userInput: { userResponse: 'hi' } }] };
      }
      if (method === 'GetCascadeTrajectorySteps') {
        return { steps: [{ status: 'CORTEX_STEP_STATUS_DONE', userInput: { userResponse: 'hi' } }], numTotalSteps: 1 };
      }
      return {};
    }
  });

  try {
    const liveUpdates = [];
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });

    const loaded = await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });
    assert.ok(loaded);

    let contextUi = null;
    await harness.rendererHost.mountPlugin('test.idle.observer', {
      mount(ctx) {
        contextUi = ctx.services.get('context-ui');
      }
    });
    assert.ok(contextUi);

    // 首次空闲 tick 确立初始 idle 状态（最多 1 次）
    contextUi.sampleLiveStreaming();
    await new Promise((r) => setTimeout(r, 30));

    // 之后开始计数：连续 5 次空闲 400ms 心跳应产生 0 次重复 live-state 广播
    const unsub = harness.bus.subscribeState('test.idle', 'state:context.live@1', (val) => {
      liveUpdates.push(val);
    });
    liveUpdates.length = 0;

    for (let i = 0; i < 5; i++) {
      contextUi.sampleLiveStreaming();
    }
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(liveUpdates.length, 0, `Expected 0 repeated idle live-state broadcasts, got ${liveUpdates.length}`);

    unsub();
    await harness.rendererHost.disposePlugin('test.idle.observer');
    await harness.unloadPlugin('agy-daddy.context');
    harness.assertCleanDispose('agy-daddy.context');
  } finally {
    await harness.cleanup();
  }
});

test('P0-1 & P2-4: scanCascade 增量 GetCascadeTrajectorySteps 命中静态缓存（0 次全量 GetCascadeTrajectory），支持 compaction 回退与 unchanged 跳过落盘', async () => {
  const { activate, deactivate } = require('../src/node');
  const rpcCalls = [];
  const gmRows = [
    {
      stepIndices: [0],
      createdAt: '2026-11-25T10:00:00Z',
      chatModel: {
        model: 'claude-opus-5-5',
        usage: { responseId: 'inc-0', inputTokens: 1000, cacheReadTokens: 2000, outputTokens: 100 },
        chatStartMetadata: { contextWindowMetadata: { maxContextTokens: 1000000 } }
      }
    }
  ];
  let steps = [
    { status: 'CORTEX_STEP_STATUS_DONE', userInput: { userResponse: 'step 0' } },
    { status: 'CORTEX_STEP_STATUS_DONE', plannerResponse: { response: 'reply 0' } }
  ];

  let asyncWriteCount = 0;
  let syncWriteCount = 0;
  const routes = new Map();
  let providedSvc = null;
  const mockHost = {
    settings: { get: () => ({}), onChange: () => () => {} },
    storage: {
      writeJson() { syncWriteCount += 1; return { ok: true }; },
      async writeJsonAsync() { asyncWriteCount += 1; return { ok: true }; }
    },
    state: { set() {} },
    events: { emit() {} },
    services: {
      provide(_name, methods) { providedSvc = methods; return () => {}; },
      async call() { return { ok: false }; }
    },
    bridge: {
      async registerRoute(route, handler) { routes.set(route, handler); return () => {}; }
    },
    commands: { async register() { return () => {}; } },
    rpc: {
      async call(method, body) {
        rpcCalls.push({ method, body });
        if (method === 'GetAvailableModels') return { models: {} };
        if (method === 'GetCascadeTrajectoryGeneratorMetadata') {
          const offset = Number(body?.generatorMetadataOffset || 0);
          return { generatorMetadata: gmRows.slice(offset) };
        }
        if (method === 'GetCascadeTrajectory') {
          return { steps: steps.slice() };
        }
        if (method === 'GetCascadeTrajectorySteps') {
          const offset = Number(body?.stepOffset || 0);
          return { steps: steps.slice(offset), numTotalSteps: steps.length };
        }
        return {};
      }
    }
  };

  await activate(mockHost);
  try {
    const cid = 'cascade-inc-1';
    // 1. 首次扫描走全量 GetCascadeTrajectory 并写入 1 次 latest-snapshot.json（优先 writeJsonAsync）
    const snap1 = await providedSvc.getSnapshot({ cascadeId: cid });
    assert.equal(snap1.hasSession, true);
    assert.equal(snap1.revision, 1);
    assert.equal(snap1.stepsCount, 2);
    assert.equal(rpcCalls.filter((c) => c.method === 'GetCascadeTrajectory').length, 1);
    assert.equal(asyncWriteCount, 1);
    assert.equal(syncWriteCount, 0);

    // 使 1000ms 短缓存过期，触发真实 scanCascade 增量探测
    snap1.updatedAt = Date.now() - 5000;
    rpcCalls.length = 0;

    // 2. 静态未变化：走 GetCascadeTrajectorySteps(stepOffset=1) + GM(offset=1)，0 次全量 GetCascadeTrajectory，0 次磁盘写入，返回 unchanged
    const snap2 = await providedSvc.getSnapshot({ cascadeId: cid, knownRevision: snap1.revision });
    assert.deepEqual(snap2, { ok: true, unchanged: true, revision: 1 });
    assert.equal(rpcCalls.filter((c) => c.method === 'GetCascadeTrajectory').length, 0);
    const tailCalls = rpcCalls.filter((c) => c.method === 'GetCascadeTrajectorySteps');
    assert.equal(tailCalls.length, 1);
    assert.equal(tailCalls[0].body.stepOffset, 1);
    const gmCalls = rpcCalls.filter((c) => c.method === 'GetCascadeTrajectoryGeneratorMetadata');
    assert.equal(gmCalls[0].body.generatorMetadataOffset, 1);
    assert.equal(asyncWriteCount, 1);

    // 3. 新增 1 条 step + 1 条 GM：仍只走增量 GetCascadeTrajectorySteps（0 次全量 GetCascadeTrajectory），revision 递增为 2
    gmRows.push({
      stepIndices: [2],
      createdAt: '2026-11-25T10:01:00Z',
      chatModel: {
        model: 'claude-opus-5-5',
        usage: { responseId: 'inc-1', inputTokens: 1500, cacheReadTokens: 3000, outputTokens: 200 },
        chatStartMetadata: { contextWindowMetadata: { maxContextTokens: 1000000 } }
      }
    });
    steps.push({ status: 'CORTEX_STEP_STATUS_DONE', plannerResponse: { response: 'reply 2' } });
    rpcCalls.length = 0;

    const snap3 = await providedSvc.getSnapshot({ cascadeId: cid, knownRevision: 1 });
    assert.equal(snap3.unchanged, undefined);
    assert.equal(snap3.revision, 2);
    assert.equal(snap3.stepsCount, 3);
    assert.equal(snap3.used, 4700);
    assert.equal(rpcCalls.filter((c) => c.method === 'GetCascadeTrajectory').length, 0);
    assert.equal(rpcCalls.filter((c) => c.method === 'GetCascadeTrajectorySteps').length, 1);
    assert.equal(asyncWriteCount, 2);

    // 4. 发生 compaction（numTotalSteps < stepOffset）：自动回退全量 GetCascadeTrajectory 重建缓存
    snap3.updatedAt = Date.now() - 5000;
    steps = [{ status: 'CORTEX_STEP_STATUS_DONE', checkpoint: { sessionSummary: 'compacted' } }];
    rpcCalls.length = 0;
    const snap4 = await providedSvc.getSnapshot({ cascadeId: cid, knownRevision: 2 });
    assert.equal(snap4.revision, 3);
    assert.equal(snap4.stepsCount, 1);
    assert.equal(rpcCalls.filter((c) => c.method === 'GetCascadeTrajectory').length, 1);
  } finally {
    await deactivate();
  }
});

test('回归：zh-cn 翻译斜杠菜单为「压缩上下文」时 hostDom.sendText(\'/compact\') 命中 data-agy-orig-text，菜单缺失时不误发纯文本', async () => {
  const { createMockDocument, createMockElement } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));
  const doc = createMockDocument();
  const editorEl = doc.querySelector('[contenteditable="true"]');
  const sendBtnEl = doc.querySelector('[data-testid="input-send-button"]');

  let editorBuffer = '';
  const sentTexts = [];
  let listboxEl = null;
  let allowSlashMenu = true;

  Object.defineProperty(editorEl, 'textContent', {
    configurable: true,
    get() { return editorBuffer; },
    set(v) { editorBuffer = String(v ?? ''); }
  });
  Object.defineProperty(editorEl, 'innerText', {
    configurable: true,
    get() { return editorBuffer ? `${editorBuffer}\n` : '\n'; }
  });

  function clearMenu() {
    if (listboxEl) {
      listboxEl.remove();
      listboxEl = null;
    }
  }

  function showTranslatedCompactMenu() {
    clearMenu();
    listboxEl = createMockElement('div', doc);
    listboxEl.setAttribute('role', 'listbox');
    const opt = createMockElement('div', doc);
    opt.setAttribute('role', 'option');
    const lbl = createMockElement('span', doc);
    lbl.textContent = '压缩上下文';
    lbl.setAttribute('data-agy-orig-text', 'compact');
    opt.appendChild(lbl);
    opt.addEventListener('click', () => {
      editorBuffer = '[pill:compact]';
      clearMenu();
    });
    listboxEl.appendChild(opt);
    doc.body.appendChild(listboxEl);
  }

  sendBtnEl.addEventListener('click', () => {
    sentTexts.push(editorBuffer);
    editorBuffer = '';
  });

  doc.execCommand = (cmd, _ui, val) => {
    if (cmd === 'selectAll') return true;
    if (cmd === 'delete') {
      editorBuffer = '';
      clearMenu();
      return true;
    }
    if (cmd === 'insertText') {
      editorBuffer = `${editorBuffer}${String(val ?? '')}`;
      if (editorBuffer === '/compact' && allowSlashMenu) {
        setTimeout(showTranslatedCompactMenu, 25);
      }
      return true;
    }
    return false;
  };

  const harness = createMockHostHarness({ document: doc });
  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });

    let hostDomRef = null;
    await harness.rendererHost.mountPlugin('test.zh.hostdom', {
      mount(ctx) { hostDomRef = ctx.hostDom; }
    });

    // 1. zh-cn 翻译菜单存在时，通过 data-agy-orig-text 命中并发送胶囊
    assert.equal(hostDomRef.sendText('/compact'), true);
    await waitFor(
      () => sentTexts.length >= 1,
      { message: 'Expected zh-cn translated /compact pill to be sent' }
    );
    assert.deepEqual(sentTexts, ['[pill:compact]']);

    // 2. 菜单缺失时，execCommand 环境下绝不将纯文本 /compact 误发给模型
    allowSlashMenu = false;
    sentTexts.length = 0;
    editorBuffer = '';
    assert.equal(hostDomRef.sendText('/compact'), true);
    await new Promise((r) => setTimeout(r, 740));
    assert.deepEqual(sentTexts, []);
    assert.equal(editorBuffer, '/compact');

    await harness.rendererHost.disposePlugin('test.zh.hostdom');
  } finally {
    await harness.cleanup();
  }
});

test('telemetry:mcp-tool-calls@1 增量采集 MCP 工具调用（支持 eager mcp_*、lazy call_mcp_tool、exec mcpTool 去重与晚启动回拉）', async () => {
  const { extractMcpToolCallsFromSteps } = require('../src/context-analyzer');

  // 1. Unit: extractMcpToolCallsFromSteps parses eager, lazy, and exec shapes & dedupes matching toolCallId
  const extracted = extractMcpToolCallsFromSteps([
    {
      stepIndex: 0,
      status: 'CORTEX_STEP_STATUS_DONE',
      plannerResponse: {
        toolCalls: [
          { id: 'tc-1', name: 'mcp_agy-fast_fast_batch_search', args: { queries: [] } },
          { id: 'tc-2', name: 'call_mcp_tool', argumentsJson: JSON.stringify({ ServerName: 'magpie', ToolName: 'github__list_issues' }) },
          { id: 'tc-3', name: 'read_file', args: { Path: '/tmp/a' } }
        ]
      }
    },
    {
      stepIndex: 1,
      type: 'CORTEX_STEP_TYPE_MCP_TOOL',
      status: 'CORTEX_STEP_STATUS_DONE',
      mcpTool: { toolCallId: 'tc-1', serverName: 'agy-fast', toolName: 'batch_search' }
    },
    {
      stepIndex: 2,
      type: 'CORTEX_STEP_TYPE_MCP_TOOL',
      status: 'CORTEX_STEP_STATUS_DONE',
      mcpTool: { toolCallId: 'tc-4', serverName: 'supabase', toolName: 'execute_sql' }
    }
  ], 'cid-mcp-unit');
  assert.equal(extracted.length, 3, 'Must extract eager + lazy + non-duplicate exec MCP calls, skipping non-MCP read_file and duplicate tc-1');
  assert.equal(extracted[0].rawToolName, 'mcp_agy-fast_fast_batch_search');
  assert.equal(extracted[1].serverName, 'magpie');
  assert.equal(extracted[1].toolName, 'github__list_issues');
  assert.equal(extracted[2].serverName, 'supabase');
  assert.equal(extracted[2].toolName, 'execute_sql');

  // 2. E2E: Incremental GetCascadeTrajectorySteps emits telemetry:mcp-tool-calls@1 without duplicate emissions & exposes getRecentMcpToolCalls
  let stepSet = [
    {
      stepIndex: 0,
      status: 'CORTEX_STEP_STATUS_DONE',
      plannerResponse: {
        toolCalls: [{ id: 'tc-10', name: 'mcp_agy-fast_fast_batch_search' }]
      }
    }
  ];
  const emittedBatches = [];

  const harness = createMockHostHarness({
    onRpc: (method, params) => {
      if (method === 'GetAvailableModels') return { models: {} };
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            'cid-mcp-inc': { status: 'CASCADE_RUN_STATUS_RUNNING', lastModifiedTime: '2026-12-02T09:10:00Z' }
          }
        };
      }
      if (method === 'GetCascadeTrajectoryGeneratorMetadata') return { generatorMetadata: [] };
      if (method === 'GetCascadeTrajectory') {
        return params?.cascadeId === 'cid-mcp-inc' ? { steps: stepSet.slice() } : { steps: [] };
      }
      if (method === 'GetCascadeTrajectorySteps') {
        if (params?.cascadeId !== 'cid-mcp-inc') return { numTotalSteps: 0, steps: [] };
        const offset = Number(params?.stepOffset) || 0;
        return { numTotalSteps: stepSet.length, steps: stepSet.slice(offset) };
      }
      return {};
    }
  });

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    harness.bus.onEvent('test', 'telemetry:mcp-tool-calls@1', (p) => emittedBatches.push(p));

    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    const firstSnap = await harness.bus.callService('context', 'getSnapshot', [{ cascadeId: 'cid-mcp-inc', force: true }]);
    assert.equal(firstSnap.ok, true);
    assert.equal(emittedBatches.length, 1);
    assert.equal(emittedBatches[0].calls.length, 1);
    assert.equal(emittedBatches[0].calls[0].rawToolName, 'mcp_agy-fast_fast_batch_search');

    // Append a new lazy MCP tool call step -> incremental scan emits ONLY the new call
    stepSet = [
      ...stepSet,
      {
        stepIndex: 1,
        status: 'CORTEX_STEP_STATUS_DONE',
        plannerResponse: {
          toolCalls: [{ id: 'tc-11', name: 'call_mcp_tool', args: { ServerName: 'magpie', ToolName: 'memory_search' } }]
        }
      }
    ];
    await harness.bus.callService('context', 'getSnapshot', [{ cascadeId: 'cid-mcp-inc', force: true }]);
    assert.equal(emittedBatches.length, 2);
    assert.equal(emittedBatches[1].calls.length, 1);
    assert.equal(emittedBatches[1].calls[0].serverName, 'magpie');
    assert.equal(emittedBatches[1].calls[0].toolName, 'memory_search');

    // Rescan with no new steps -> zero duplicate emissions
    await harness.bus.callService('context', 'getSnapshot', [{ cascadeId: 'cid-mcp-inc', force: true }]);
    assert.equal(emittedBatches.length, 2);

    // Late-start backfill via getRecentMcpToolCalls returns both calls
    const recent = await harness.bus.callService('context', 'getRecentMcpToolCalls', [0]);
    assert.equal(recent.ok, true);
    assert.equal(recent.value.length, 2);

    await harness.unloadPlugin('agy-daddy.context');
  } finally {
    await harness.cleanup();
  }
});

test('AGYD-59：showContextDisplay 开关可关闭上下文窗口胶囊与面板（适配官方上下文显示），同时保持后台采样与状态广播', async () => {
  const { createMockDocument, createMockElement } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));
  const doc = createMockDocument();
  const userMsg = createMockElement('div', doc);
  userMsg.setAttribute('data-testid', 'user-message');
  userMsg.textContent = 'hello';
  doc.body.appendChild(userMsg);
  const cid = '11111111-2222-3333-4444-555555555555';
  const stateUpdates = [];
  const harness = createMockHostHarness({
    document: doc,
    pageUrl: `https://127.0.0.1:51410/cascade/${cid}`,
    onRpc(method) {
      if (method === 'GetAvailableModels') {
        return { models: { 'claude-sonnet-4': { maxTokens: 200000 } } };
      }
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            [cid]: {
              summary: 'Hide display test',
              status: 'CASCADE_RUN_STATUS_IDLE',
              lastModifiedTime: '2026-12-04T06:00:00Z'
            }
          }
        };
      }
      if (method === 'GetCascadeTrajectoryGeneratorMetadata') {
        return {
          generatorMetadata: [
            {
              stepIndices: [0],
              createdAt: '2026-12-04T06:00:00Z',
              chatModel: {
                model: 'claude-sonnet-4',
                usage: { responseId: 'hide-r1', inputTokens: 24000, cacheReadTokens: 36000, outputTokens: 800 },
                chatStartMetadata: { contextWindowMetadata: { maxContextTokens: 200000 } }
              }
            }
          ]
        };
      }
      if (method === 'GetCascadeTrajectory') {
        return {
          steps: [
            { status: 'CORTEX_STEP_STATUS_DONE', userInput: { userResponse: 'hello' } },
            { status: 'CORTEX_STEP_STATUS_DONE', plannerResponse: { response: 'world' } }
          ]
        };
      }
      return {};
    }
  });

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    harness.bus.subscribeState('test-hide-ctx', 'state:context.snapshot@1', (val) => stateUpdates.push(val));

    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    let ctxUi = null;
    await harness.rendererHost.mountPlugin('test.ctx.ui.toggle', {
      mount(ctx) {
        ctxUi = ctx.services.get('context-ui');
      }
    });

    // 1. 默认开启：输入框下方胶囊已挂载，面板可打开
    const shadowRoot = doc.getElementById('agy-daddy-host').shadowRoot;
    const findTopbarRing = () => Array.from(shadowRoot.querySelector('#agy-topbar-slots').children)
      .find((c) => c.id === 'agy-unit-agy-daddy.context-ring') || null;
    assert.ok(doc.getElementById('agy-pulse-context-wrap'));
    const opened1 = await ctxUi.togglePanel(true);
    assert.ok(opened1);
    const outerPopover = shadowRoot.querySelector('[data-agy-popover="agy-daddy.context:context-panel"]');
    assert.ok(outerPopover);
    assert.equal(outerPopover.hidden, false);
    assert.ok(shadowRoot.querySelector('#agy-context-panel'));

    // 2. 关闭 showContextDisplay：输入框下方胶囊与顶栏单元均移除，面板关闭且禁止再次打开
    await harness.updatePluginSettings('agy-daddy.context', { showContextDisplay: false });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(doc.getElementById('agy-pulse-context-wrap'), null);
    assert.equal(findTopbarRing(), null);
    assert.equal(outerPopover.hidden, true);
    assert.equal(await ctxUi.togglePanel(true), false);
    assert.equal(outerPopover.hidden, true);

    // 切到 topbar 位置时仍保持隐藏（不会意外挂载顶栏胶囊）
    await harness.updatePluginSettings('agy-daddy.context', { displayLocation: 'topbar', showContextDisplay: false });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(doc.getElementById('agy-pulse-context-wrap'), null);
    assert.equal(findTopbarRing(), null);

    // 3. 后台采样与状态广播在关闭显示期间持续正常工作
    const rescanRes = await harness.bus.callService('context', 'rescan', [{ cascadeId: cid }]);
    assert.equal(rescanRes.ok, true);
    assert.equal(rescanRes.value.hasSession, true);
    assert.equal(rescanRes.value.used, 60800);
    assert.equal(rescanRes.value.showContextDisplay, false);
    const lastState = stateUpdates[stateUpdates.length - 1];
    assert.equal(lastState.showContextDisplay, false);
    assert.equal(lastState.used, 60800);

    // 4. 重新开启 showContextDisplay：立即按当前 displayLocation 恢复挂载且面板可打开
    await harness.updatePluginSettings('agy-daddy.context', { showContextDisplay: true, displayLocation: 'composer' });
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(doc.getElementById('agy-pulse-context-wrap'));
    assert.ok(await ctxUi.togglePanel(true));
    assert.equal(outerPopover.hidden, false);

    await harness.rendererHost.disposePlugin('test.ctx.ui.toggle');
    await harness.unloadPlugin('agy-daddy.context');
    harness.assertCleanDispose('agy-daddy.context');
  } finally {
    await harness.cleanup();
  }
});

test('AGYD-59：attachOfficialContextIndicator 独立开关挂接官方 [data-testid="context-usage-indicator"]，支持热切换、防冲突与卸载零残留', async () => {
  const { createMockDocument, createMockElement } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));
  const doc = createMockDocument();

  // 增强 doc 事件分发以还原真实浏览器 capture → target → bubble 阶段，并追踪监听器注册/移除计数
  const docCapture = new Map();
  const docBubble = new Map();
  const origAdd = doc.addEventListener.bind(doc);
  const origRemove = doc.removeEventListener.bind(doc);
  doc.addEventListener = (type, fn, capture = false) => {
    const bucket = capture ? docCapture : docBubble;
    if (!bucket.has(type)) bucket.set(type, new Set());
    bucket.get(type).add(fn);
    return origAdd(type, fn, capture);
  };
  doc.removeEventListener = (type, fn, capture = false) => {
    const bucket = capture ? docCapture : docBubble;
    bucket.get(type)?.delete(fn);
    return origRemove(type, fn, capture);
  };

  function dispatchRealEvent(type, targetEl, ancestorChain = []) {
    let defaultPrevented = false;
    let propagationStopped = false;
    let immediateStopped = false;
    const ev = {
      type,
      target: targetEl,
      get defaultPrevented() { return defaultPrevented; },
      preventDefault() { defaultPrevented = true; },
      stopPropagation() { propagationStopped = true; },
      stopImmediatePropagation() { propagationStopped = true; immediateStopped = true; }
    };
    for (const fn of Array.from(docCapture.get(type) || [])) {
      fn(ev);
      if (immediateStopped) break;
    }
    if (!propagationStopped) {
      targetEl.dispatchEvent(ev);
      for (const anc of ancestorChain) {
        if (propagationStopped) break;
        anc.dispatchEvent(ev);
      }
    }
    if (!propagationStopped) {
      for (const fn of Array.from(docBubble.get(type) || [])) {
        fn(ev);
        if (immediateStopped) break;
      }
    }
    return ev;
  }

  const userMsg = createMockElement('div', doc);
  userMsg.setAttribute('data-testid', 'user-message');
  userMsg.textContent = 'hello';
  doc.body.appendChild(userMsg);

  // 模拟 Antigravity 2.38.0 实机探测到的官方上下文指示器 DOM 结构
  const officialBtn = createMockElement('button', doc);
  officialBtn.setAttribute('type', 'button');
  officialBtn.setAttribute('data-testid', 'context-usage-indicator');
  officialBtn.setAttribute('data-base-ui-click-trigger', '');
  officialBtn.setAttribute('aria-haspopup', 'dialog');
  officialBtn.setAttribute('aria-expanded', 'false');
  officialBtn.setAttribute('aria-label', 'Context window 30% full');
  officialBtn.getBoundingClientRect = () => ({ left: 688, top: 646, right: 716, bottom: 674, width: 28, height: 28 });
  const officialSvg = createMockElement('svg', doc);
  officialBtn.appendChild(officialSvg);
  doc.body.appendChild(officialBtn);

  let nativePopoverClicks = 0;
  officialBtn.addEventListener('click', () => {
    nativePopoverClicks += 1;
  });

  const cid = '22222222-3333-4444-5555-666666666666';
  let usedInputTokens = 24000;
  const harness = createMockHostHarness({
    document: doc,
    pageUrl: `https://127.0.0.1:51410/cascade/${cid}`,
    onRpc(method) {
      if (method === 'GetAvailableModels') {
        return { models: { 'claude-sonnet-4': { maxTokens: 200000 } } };
      }
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            [cid]: {
              summary: 'Official indicator hook test',
              status: 'CASCADE_RUN_STATUS_IDLE',
              lastModifiedTime: '2026-12-04T10:00:00Z'
            }
          }
        };
      }
      if (method === 'GetCascadeTrajectoryGeneratorMetadata') {
        return {
          generatorMetadata: [
            {
              stepIndices: [0],
              createdAt: '2026-12-04T10:00:00Z',
              chatModel: {
                model: 'claude-sonnet-4',
                usage: { responseId: `hook-${usedInputTokens}`, inputTokens: usedInputTokens, cacheReadTokens: 36000, outputTokens: 800 },
                chatStartMetadata: { contextWindowMetadata: { maxContextTokens: 200000 } }
              }
            }
          ]
        };
      }
      if (method === 'GetCascadeTrajectory') {
        return {
          steps: [
            { status: 'CORTEX_STEP_STATUS_DONE', userInput: { userResponse: 'hello' } },
            { status: 'CORTEX_STEP_STATUS_DONE', plannerResponse: { response: 'world' } }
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

    const shadowRoot = doc.getElementById('agy-daddy-host').shadowRoot;
    const outerPopover = shadowRoot.querySelector('[data-agy-popover="agy-daddy.context:context-panel"]');
    assert.ok(outerPopover);

    // 1. 默认态（showContextDisplay=true, attachOfficialContextIndicator=false）：
    //    不挂载官方指示器 capture 监听，点击官方按钮仅走原生行为、不弹 agy-daddy 面板
    const clickCaptureBaseline = (docCapture.get('click') || new Set()).size;
    const mousedownCaptureBaseline = (docCapture.get('mousedown') || new Set()).size;
    dispatchRealEvent('mousedown', officialSvg, [officialBtn]);
    const evDefault = dispatchRealEvent('click', officialSvg, [officialBtn]);
    assert.equal(nativePopoverClicks, 1);
    assert.equal(evDefault.defaultPrevented, false);
    assert.equal(outerPopover.hidden, true);

    // 2. 关闭自绘胶囊 + 开启 attachOfficialContextIndicator：
    //    自绘胶囊隐藏，点击官方指示器（含子 SVG + mousedown/click）打开 agy-daddy 面板且拦截原生弹窗
    await harness.updatePluginSettings('agy-daddy.context', {
      showContextDisplay: false,
      attachOfficialContextIndicator: true
    });
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(doc.getElementById('agy-pulse-context-wrap'), null);
    assert.equal((docCapture.get('click') || new Set()).size, clickCaptureBaseline + 1);
    assert.equal((docCapture.get('mousedown') || new Set()).size, mousedownCaptureBaseline + 1);

    dispatchRealEvent('mousedown', officialSvg, [officialBtn]);
    const evOpen = dispatchRealEvent('click', officialSvg, [officialBtn]);
    assert.equal(nativePopoverClicks, 1, '开启挂接后应拦截官方原生 click，避免双弹窗冲突');
    assert.equal(evOpen.defaultPrevented, true);
    assert.equal(outerPopover.hidden, false);
    assert.equal(outerPopover.getAttribute('data-placement'), 'top');
    const panelEl = shadowRoot.querySelector('#agy-context-panel');
    assert.ok(panelEl && panelEl.textContent.includes('60.8k'));

    // 数据刷新时即使 showContextDisplay=false，挂接模式下面板内容仍实时更新
    usedInputTokens = 54000;
    let ctxUi = null;
    await harness.rendererHost.mountPlugin('test.ctx.official.hook', {
      mount(ctx) { ctxUi = ctx.services.get('context-ui'); }
    });
    await ctxUi.rescan();
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(panelEl.textContent.includes('90.8k'), `期望面板刷新为 90.8k，实际: ${panelEl.textContent.slice(0, 120)}`);

    // 再次点击官方指示器（完整 mousedown → click）应平稳关闭面板，不被 outside-mousedown 误关后重开
    dispatchRealEvent('mousedown', officialSvg, [officialBtn]);
    const evClose = dispatchRealEvent('click', officialSvg, [officialBtn]);
    assert.equal(nativePopoverClicks, 1);
    assert.equal(evClose.defaultPrevented, true);
    assert.equal(outerPopover.hidden, true);

    // 3. 热关闭 attachOfficialContextIndicator：立即卸载 capture 监听并恢复原生点击行为
    dispatchRealEvent('mousedown', officialBtn, []);
    dispatchRealEvent('click', officialBtn, []);
    assert.equal(outerPopover.hidden, false);

    await harness.updatePluginSettings('agy-daddy.context', {
      showContextDisplay: false,
      attachOfficialContextIndicator: false
    });
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(outerPopover.hidden, true);
    assert.equal((docCapture.get('click') || new Set()).size, clickCaptureBaseline);
    assert.equal((docCapture.get('mousedown') || new Set()).size, mousedownCaptureBaseline);

    dispatchRealEvent('mousedown', officialBtn, []);
    const evRestored = dispatchRealEvent('click', officialBtn, []);
    assert.equal(nativePopoverClicks, 2, '关闭挂接开关后应恢复触发官方原生点击');
    assert.equal(evRestored.defaultPrevented, false);
    assert.equal(outerPopover.hidden, true);

    // 4. 两个开关同时开启后直接卸载插件：零监听器残留
    await harness.updatePluginSettings('agy-daddy.context', {
      showContextDisplay: true,
      attachOfficialContextIndicator: true
    });
    await new Promise((r) => setTimeout(r, 30));
    assert.ok(doc.getElementById('agy-pulse-context-wrap'));
    assert.equal((docCapture.get('click') || new Set()).size, clickCaptureBaseline + 1);

    await harness.rendererHost.disposePlugin('test.ctx.official.hook');
    await harness.unloadPlugin('agy-daddy.context');
    harness.assertCleanDispose('agy-daddy.context');
    assert.equal((docCapture.get('click') || new Set()).size, clickCaptureBaseline);
    assert.equal((docCapture.get('mousedown') || new Set()).size, mousedownCaptureBaseline);

    const evAfterDispose = dispatchRealEvent('click', officialBtn, []);
    assert.equal(nativePopoverClicks, 3);
    assert.equal(evAfterDispose.defaultPrevented, false);
  } finally {
    await harness.cleanup();
  }
});

test('回归：T0 隔离插件在途异步请求与空会话切换期间立即 dispose 不触发 unhandledRejection (AGYD-225)', async () => {
  const { createMockDocument } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));
  const { resolveLocale } = require('../src/i18n');
  const renderer = require('../src/renderer');

  // 1. resolveLocale 收到异步 Promise（如隔离态 state.get）且在销毁时 reject，不应泄漏 unhandledRejection
  let rejectLocalePromise;
  const rejectedLocale = new Promise((_, reject) => {
    rejectLocalePromise = reject;
  });
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);

  try {
    const resolved = resolveLocale({ state: { get: () => rejectedLocale } }, '', null);
    assert.equal(resolved, 'zh-CN');
    rejectLocalePromise(new Error('Isolated plugin disposed'));
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(unhandled.length, 0, `resolveLocale leaked unhandledRejection: ${unhandled.map((e) => e?.message).join('; ')}`);

    // 2. 模拟 renderer 在途 bridge.post / state.set / events.emit 于 dispose 后 reject('Isolated plugin disposed')
    const doc = createMockDocument();
    const prevDoc = globalThis.document;
    globalThis.document = doc;
    try {
      let rejectBridge;
      let rejectStateSet;
      let rejectEventEmit;
      let stateSetCalls = 0;
      const mockCtx = {
        pluginId: 'agy-daddy.context',
        settings: {
          get: () => ({ showContextDisplay: true, displayLocation: 'composer', pollIntervalMs: 500 }),
          onChange: () => () => {}
        },
        anchors: {
          query: () => null,
          watch: () => () => {}
        },
        styles: { inject: () => () => {} },
        topbar: {
          registerUnit: () => () => {},
          updateUnit: () => Promise.resolve(),
          registerPopover: () => ({ toggle: () => false, setTitle: () => {}, dispose: () => {} }),
          setAvailable: () => {}
        },
        schedule: {
          every: () => () => {},
          idle: () => () => {}
        },
        services: {
          provide: () => () => {},
          call: () => Promise.resolve(null)
        },
        state: {
          get: () => Promise.resolve(null),
          set: () => {
            stateSetCalls += 1;
            if (stateSetCalls === 1) {
              return new Promise((_, reject) => { rejectStateSet = reject; });
            }
            return Promise.reject(new Error('Isolated plugin disposed'));
          },
          subscribe: () => () => {}
        },
        events: {
          emit: () => new Promise((_, reject) => { rejectEventEmit = reject; })
        },
        bridge: {
          post: (ep) => {
            if (ep === '/snapshot') {
              return new Promise((_, reject) => { rejectBridge = reject; });
            }
            return Promise.resolve({});
          }
        },
        hostDom: {
          getSessionId: () => 'cas-dispose-race',
          isAssistantBusy: () => false,
          sendText: () => true
        }
      };

      const mountPromise = renderer.mount(mockCtx);
      await new Promise((r) => setTimeout(r, 15));
      renderer.dispose();
      rejectBridge?.(new Error('Isolated plugin disposed'));
      rejectStateSet?.(new Error('Isolated plugin disposed'));
      rejectEventEmit?.(new Error('Isolated plugin disposed'));
      await mountPromise;
      await new Promise((r) => setTimeout(r, 30));
      assert.equal(unhandled.length, 0, `renderer dispose leaked unhandledRejection: ${unhandled.map((e) => e?.message).join('; ')}`);
    } finally {
      globalThis.document = prevDoc;
    }

    // 3. 真实 T0 隔离宿主下：空会话切换与 rescan 在途期间立即 unloadPlugin，零 unhandledRejection
    const docIso = createMockDocument();
    const msgList = docIso.createElement('div');
    msgList.setAttribute('data-testid', 'turn-cards-container');
    const userMsg = docIso.createElement('div');
    userMsg.setAttribute('data-testid', 'user-message');
    userMsg.textContent = 'hi';
    msgList.appendChild(userMsg);
    docIso.body.appendChild(msgList);

    const harness = createMockHostHarness({
      document: docIso,
      pageUrl: 'https://127.0.0.1:51410/',
      onRpc(method) {
        if (method === 'GetAvailableModels') {
          return { models: { 'claude-opus-5-5': { model: 'claude-opus-5-5', displayName: 'Claude Opus 5.5', maxTokens: 1000000 } } };
        }
        if (method === 'GetAllCascadeTrajectories') {
          return { trajectorySummaries: {} };
        }
        return {};
      }
    });
    try {
      const { port } = await harness.bridge.start(0);
      harness.rendererHost.configure({ bridgePort: port });
      await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

      let contextUi = null;
      await harness.rendererHost.mountPlugin('test.dispose.race.observer', {
        mount(ctx) {
          contextUi = ctx.services.get('context-ui');
        }
      });

      // 触发空会话切换 + 并发 rescan 后立即卸载隔离插件
      msgList.textContent = '';
      const pendingRescan = contextUi.rescan().catch(() => null);
      await harness.rendererHost.disposePlugin('test.dispose.race.observer');
      await harness.unloadPlugin('agy-daddy.context');
      await pendingRescan;
      harness.assertCleanDispose('agy-daddy.context');
      await new Promise((r) => setTimeout(r, 30));
      assert.equal(unhandled.length, 0, `T0 isolated unload leaked unhandledRejection: ${unhandled.map((e) => e?.message).join('; ')}`);
    } finally {
      await harness.cleanup();
    }
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});
