'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { AgyDaddyDaemon } = require('../src/core/daemon');

const HOST_ROOT = path.resolve(__dirname, '..');
const USAGE_PLUGIN_DIR = path.resolve(HOST_ROOT, '..', 'agy-daddy-plugin-usage');
const CONTEXT_PLUGIN_DIR = path.resolve(HOST_ROOT, '..', 'agy-daddy-plugin-context');

test('Phase 2 跨仓联调：AgyDaddyDaemon 全员 Isolated World 挂载 usage + context，全托管配置热切换与命令联动', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-phase2-int-'));
  const stateDir = path.join(root, 'state');
  fs.mkdirSync(stateDir, { recursive: true });

  const mockRpcTransport = {
    async getOrigin() { return 'https://127.0.0.1:51410'; },
    async call(method) {
      if (method === 'GetAvailableModels') {
        return { models: { 'gemini-4-hydrogen': { model: 'gemini-4-hydrogen', maxTokens: 1048576 } } };
      }
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            'sess-phase2': { lastModifiedTime: '2026-11-21T12:00:00Z', annotations: { title: 'Phase 2 联调会话' } }
          }
        };
      }
      if (method === 'GetCascadeTrajectoryGeneratorMetadata') {
        return {
          generatorMetadata: [
            {
              stepIndices: [0],
              createdAt: '2026-11-21T12:00:00Z',
              chatModel: {
                model: 'gemini-4-hydrogen',
                modelDisplayName: 'Gemini 4 Hydrogen',
                timeToFirstToken: '0.2s',
                streamingDuration: '0.8s',
                usage: { responseId: 'call-p2-1', inputTokens: 1200, cacheReadTokens: 8800, outputTokens: 250 },
                chatStartMetadata: { contextWindowMetadata: { maxContextTokens: 1048576 } }
              }
            }
          ]
        };
      }
      if (method === 'GetCascadeTrajectory') {
        return { steps: [{ userInput: { userResponse: '联调测试输入' } }] };
      }
      return {};
    }
  };

  const daemon = new AgyDaddyDaemon({
    stateDir,
    origin: '*',
    rpcTransport: mockRpcTransport,
    plugins: [
      { id: 'agy-daddy.usage', trustLevel: 'T0', installPath: USAGE_PLUGIN_DIR, enabled: true },
      { id: 'agy-daddy.context', trustLevel: 'T0', installPath: CONTEXT_PLUGIN_DIR, enabled: true }
    ]
  });

  try {
    const started = await daemon.start();
    assert.deepEqual(started.activationErrors, []);
    assert.equal(daemon.activePlugins.size, 2);

    // 0. 验证两个插件均为 isolated 世界且零 page:main-world 权限
    for (const entry of daemon.activePlugins.values()) {
      assert.equal(entry.manifest.world, 'isolated');
      assert.equal(entry.trustPolicy.world, 'isolated');
      assert.equal((entry.manifest.permissions || []).includes('page:main-world'), false);
    }

    // 1. 验证 context 服务采样、命令触发、托管配置更新、telemetry 事件广播与移动端快照
    const callsEvents = [];
    daemon.bus.onEvent('test', 'telemetry:generator-calls@1', (p) => callsEvents.push(p));

    const ctxSvc = daemon.bus.getServiceProxy('context');
    const snap = await daemon.executeCommand('context.rescan', [{ cascadeId: 'sess-phase2' }]);
    assert.equal(snap.used, 10250);
    assert.equal(snap.budget, 1048576);
    assert.equal(callsEvents.length, 1);
    assert.equal(callsEvents[0].calls[0].callId, 'call-p2-1');
    assert.equal(daemon.bus.getState('state:context.snapshot@1').value.cascadeId, 'sess-phase2');

    // 2. 验证 usage 消费 telemetry:generator-calls@1 并支持全托管配置免重启热切换
    const usageSvc = daemon.bus.getServiceProxy('usage');
    const usageSum = await usageSvc.getSummary();
    assert.ok(usageSum.callsCount >= 1);
    assert.equal(usageSum.totalTokens, 10250);

    const updUsage = await daemon.updatePluginSettings('agy-daddy.usage', { ultraSubTier: '5x' });
    assert.equal(updUsage.ok, true);
    assert.equal(updUsage.values.ultraSubTier, '5x');
    assert.equal(daemon.getPluginSettings('agy-daddy.usage').ultraSubTier, '5x');

    const updCtx = await daemon.updatePluginSettings('agy-daddy.context', { warnThreshold: '180K' });
    assert.equal(updCtx.ok, true);
    assert.equal(updCtx.values.warnThreshold, '180K');

    const mobileSnap = await ctxSvc.getMobileSnapshot({ cascadeId: 'sess-phase2' });
    assert.equal(mobileSnap.cascadeId, 'sess-phase2');
    assert.equal(mobileSnap.tokPerSec, 250);
  } finally {
    await daemon.stop();
    assert.equal(fs.existsSync(path.join(stateDir, 'daemon.lock')), false);
    fs.rmSync(root, { recursive: true, force: true });
  }
});
