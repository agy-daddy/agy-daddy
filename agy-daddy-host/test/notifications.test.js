'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');

const {
  NOTIFICATION_EVENT_TYPES,
  STATIC_PERMISSIONS,
  HIGH_RISK_PERMISSIONS,
  T1_RESTRICTED_PERMISSIONS,
  createMockDocument,
  createMockElement
} = require('../sdk');
const { getCapabilityPolicy, assertWorkerIpcAllowed } = require('../src/contracts/capability-policy');
const { fetchWithTimeoutAndRetry } = require('../src/core/notification-channels');
const { NotificationManager } = require('../src/core/notification-manager');
const { TaskEventMonitor } = require('../src/core/task-event-monitor');
const { AgyDaddyDaemon } = require('../src/core/daemon');
const { runDoctor, exportDiagnosticBundle } = require('../src/core/doctor');
const { CdpInjector } = require('../src/core/injector');
const { createHostRuntime } = require('../src/renderer/host-runtime');
const { createMockNotifyServer } = require('../scripts/mock-notify-server');

function makeTempStateDir(prefix = 'agy-notify-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeTestPlugin(baseDir, manifest, nodeSource) {
  fs.mkdirSync(path.join(baseDir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(baseDir, 'agy-plugin.json'), JSON.stringify(manifest, null, 2));
  fs.writeFileSync(path.join(baseDir, 'src', 'node.js'), nodeSource, 'utf8');
}

function buildMinimalAnchorsRegistry() {
  return {
    schemaVersion: 1,
    anchors: {
      'topbar.rightCluster': { versions: [{ range: '>=2.0.0', selectors: ['[data-testid="toggle-aux-sidebar"]'] }] },
      'settings.dialog': { versions: [{ range: '>=2.0.0', selectors: ['[data-testid="settings-dialog"]'] }] },
      'settings.nav': { versions: [{ range: '>=2.0.0', selectors: ['[data-testid="settings-nav"]'] }] },
      'settings.content': { versions: [{ range: '>=2.0.0', selectors: ['[data-testid="settings-content"]'] }] },
      'settings.openTrigger': { versions: [{ range: '>=2.0.0', selectors: ['[data-testid="open-settings-button"]'] }] }
    }
  };
}

test('Capability policy: notifications:channel 纳入能力表且不限制 T1', () => {
  assert.ok(STATIC_PERMISSIONS.includes('notifications:channel'));
  assert.ok(HIGH_RISK_PERMISSIONS.includes('notifications:channel'));
  assert.equal(T1_RESTRICTED_PERMISSIONS.includes('notifications:channel'), false);
  assert.deepEqual(
    NOTIFICATION_EVENT_TYPES,
    ['turn_completed', 'waiting_approval', 'waiting_user_reply', 'error', 'test']
  );

  const policy = getCapabilityPolicy('notifications:channel');
  assert.ok(policy);
  assert.equal(policy.trust.T0, 'auto');
  assert.equal(policy.trust.T1, 'warn-auto');
  assert.equal(policy.trust.T2, 'confirm');
  assert.equal(policy.enforcement, 'host-api-enforced');

  assert.throws(
    () => assertWorkerIpcAllowed('notifications:registerChannel', 'T1', ['dom:read']),
    /PERMISSION_DENIED/
  );
  const allowedSpec = assertWorkerIpcAllowed('notifications:registerChannel', 'T1', ['notifications:channel']);
  assert.equal(allowedSpec.requiredPermission, 'notifications:channel');
});

test('内置 Bark / Gotify / Webhook 通道向本地 mock HTTP 发送请求并支持 HMAC 签名与模板', async () => {
  const tmpDir = makeTempStateDir();
  const { server, received } = createMockNotifyServer({ quiet: true });
  const rawRequests = [];
  server.on('request', (req) => {
    rawRequests.push({ url: req.url, headers: { ...req.headers } });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const mgr = new NotificationManager({ stateDir: tmpDir });
    const barkKey = 'bark-secret-key-9988';
    const gotifyToken = 'gotify-secret-tok-7766';
    const webhookSecret = 'whsec-super-secret-5544';
    const webhookCustomHeader = 'Bearer wh-custom-auth-3322';

    mgr.updateConfig({
      enabled: true,
      subscribedEvents: ['turn_completed', 'waiting_approval'],
      channels: {
        bark: {
          enabled: true,
          config: { serverUrl: baseUrl, deviceKey: barkKey, group: 'TestGroup', sound: 'bell' }
        },
        gotify: {
          enabled: true,
          config: { serverUrl: baseUrl, appToken: gotifyToken, priority: 8 }
        },
        webhook: {
          enabled: true,
          config: {
            url: `${baseUrl}/webhook`,
            secret: webhookSecret,
            headers: JSON.stringify({ Authorization: webhookCustomHeader }),
            template: '{"kind":"{{type}}","session":"{{sessionId}}","title":"{{title}}","summary":"{{summary}}"}'
          }
        }
      }
    });

    const dispatchRes = await mgr.dispatchEvent({
      type: 'turn_completed',
      sessionId: 'sess-abc-123',
      title: '重构 "核心模块"',
      summary: '回合已完成',
      timestamp: '2026-12-03T10:00:00.000Z'
    });

    assert.equal(dispatchRes.ok, true);
    assert.equal(dispatchRes.dispatched, 3);
    assert.equal(received.length, 3);

    const barkReq = rawRequests.find((r) => r.url === '/push');
    const gotifyReq = rawRequests.find((r) => r.url === '/message');
    const webhookReq = rawRequests.find((r) => r.url === '/webhook');
    assert.ok(barkReq, 'Bark request missing');
    assert.ok(gotifyReq, 'Gotify request missing');
    assert.ok(webhookReq, 'Webhook request missing');

    // Key 不暴露在 URL 路径上，Gotify token 通过 Header 传递
    assert.equal(barkReq.url.includes(barkKey), false);
    assert.equal(gotifyReq.headers['x-gotify-key'], gotifyToken);
    assert.equal(webhookReq.headers.authorization, webhookCustomHeader);
    assert.match(String(webhookReq.headers['x-agy-signature'] || ''), /^sha256=[0-9a-f]{64}$/);

    const whRecord = received.find((r) => r.path === '/webhook');
    assert.equal(whRecord.body.kind, 'turn_completed');
    assert.equal(whRecord.body.session, 'sess-abc-123');
    assert.equal(whRecord.body.title, '重构 "核心模块"');
    assert.equal(whRecord.body.summary, '回合已完成');

    // 验证 HMAC 签名与实际发送 JSON 一致
    const rawWebhookPayload = JSON.stringify({
      kind: 'turn_completed',
      session: 'sess-abc-123',
      title: '重构 "核心模块"',
      summary: '回合已完成'
    });
    const expectedSig = 'sha256=' + crypto.createHmac('sha256', webhookSecret).update(rawWebhookPayload, 'utf8').digest('hex');
    assert.equal(webhookReq.headers['x-agy-signature'], expectedSig);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('网络请求支持超时与有限重试，普通 4xx 不重试，失败不阻塞主流程', async () => {
  let attempts503 = 0;
  const okAfterRetry = await fetchWithTimeoutAndRetry('http://127.0.0.1/test', { method: 'POST' }, {
    maxRetries: 2,
    retryDelayMs: 5,
    fetchImpl: async () => {
      attempts503++;
      if (attempts503 < 3) {
        return { ok: false, status: 503, text: async () => 'busy' };
      }
      return { ok: true, status: 200, text: async () => 'ok' };
    }
  });
  assert.equal(okAfterRetry.ok, true);
  assert.equal(attempts503, 3);

  let attempts400 = 0;
  const bad400 = await fetchWithTimeoutAndRetry('http://127.0.0.1/test', { method: 'POST' }, {
    maxRetries: 2,
    retryDelayMs: 5,
    fetchImpl: async () => {
      attempts400++;
      return { ok: false, status: 400, text: async () => 'bad request' };
    }
  });
  assert.equal(bad400.status, 400);
  assert.equal(attempts400, 1);

  // 超时中止 & 失败不向外抛出阻塞 NotificationManager.dispatchEvent
  const tmpDir = makeTempStateDir();
  try {
    const mgr = new NotificationManager({
      stateDir: tmpDir,
      timeoutMs: 30,
      maxRetries: 1,
      retryDelayMs: 5,
      sendTimeoutMs: 200,
      fetch: (_url, init) => new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
        });
      })
    });
    mgr.updateConfig({
      enabled: true,
      channels: {
        webhook: { enabled: true, config: { url: 'http://127.0.0.1:19999/slow' } }
      }
    });
    const res = await mgr.dispatchEvent({
      type: 'turn_completed',
      sessionId: 'sess-timeout',
      title: '超时测试'
    });
    assert.equal(res.ok, false);
    assert.equal(res.dispatched, 1);
    assert.equal(res.results[0].ok, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('TaskEventMonitor 识别回合结束/等待审批/等待用户回复/错误，首轮基线不误报且默认不含对话正文', async () => {
  const tmpDir = makeTempStateDir();
  try {
    const mgr = new NotificationManager({ stateDir: tmpDir });
    const receivedEvents = [];
    mgr.registerPluginChannel('test.spy', {
      id: 'spy',
      configSchema: { fields: [] },
      send(ev) {
        receivedEvents.push(ev);
        return { ok: true };
      }
    });
    mgr.updateConfig({
      enabled: true,
      channels: { 'test.spy:spy': { enabled: true } }
    });

    let rpcState = {
      summaries: {
        'sess-old': {
          summary: '历史已完成会话',
          status: 'CASCADE_RUN_STATUS_IDLE',
          stepCount: 2,
          lastModifiedTime: '2026-12-03T01:00:00Z'
        },
        'sess-1': {
          summary: '修复登录超时问题',
          status: 'CASCADE_RUN_STATUS_RUNNING',
          stepCount: 1,
          lastModifiedTime: '2026-12-03T02:00:00Z'
        }
      },
      stepsBySession: {
        'sess-old': [
          { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_DONE', plannerResponse: { response: 'SECRET_HISTORICAL_CHAT_BODY' } }
        ],
        'sess-1': [
          { type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'CORTEX_STEP_STATUS_DONE' }
        ]
      }
    };

    const monitor = new TaskEventMonitor({
      rpcTransport: {
        async call(method, body) {
          if (method === 'GetAllCascadeTrajectories') {
            return { trajectorySummaries: rpcState.summaries };
          }
          if (method === 'GetCascadeTrajectorySteps') {
            return { steps: rpcState.stepsBySession[body.cascadeId] || [] };
          }
          return {};
        }
      },
      notificationManager: mgr
    });

    // 第 1 次轮询只建立基线，不补发历史事件
    const first = await monitor.pollOnce();
    assert.equal(first.length, 0);
    assert.equal(monitor.seeded, true);

    // 第 2 次轮询：等待审批
    rpcState.summaries['sess-1'].stepCount = 2;
    rpcState.summaries['sess-1'].lastModifiedTime = '2026-12-03T02:01:00Z';
    rpcState.stepsBySession['sess-1'].push({
      type: 'CORTEX_STEP_TYPE_RUN_COMMAND',
      status: 'CORTEX_STEP_STATUS_WAITING',
      requestedInteraction: { runCommand: { commandLine: 'npm test' } }
    });
    const second = await monitor.pollOnce();
    assert.equal(second.length, 1);
    assert.equal(second[0].type, 'waiting_approval');
    assert.equal(second[0].sessionId, 'sess-1');
    assert.match(second[0].summary, /npm test/);

    // 第 3 次轮询：相同审批状态不重复发送
    const third = await monitor.pollOnce();
    assert.equal(third.length, 0);

    // 第 4 次轮询：等待用户回复
    rpcState.summaries['sess-1'].stepCount = 3;
    rpcState.summaries['sess-1'].lastModifiedTime = '2026-12-03T02:02:00Z';
    rpcState.stepsBySession['sess-1'][1].status = 'CORTEX_STEP_STATUS_DONE';
    rpcState.stepsBySession['sess-1'].push({
      type: 'CORTEX_STEP_TYPE_ASK_QUESTION',
      status: 'CORTEX_STEP_STATUS_WAITING',
      completedInteractions: []
    });
    const fourth = await monitor.pollOnce();
    assert.equal(fourth.length, 1);
    assert.equal(fourth[0].type, 'waiting_user_reply');

    // 第 5 次轮询：回合结束（含对话正文但不应泄露到通知载荷中）
    rpcState.summaries['sess-1'].status = 'CASCADE_RUN_STATUS_IDLE';
    rpcState.summaries['sess-1'].stepCount = 4;
    rpcState.summaries['sess-1'].lastModifiedTime = '2026-12-03T02:03:00Z';
    rpcState.stepsBySession['sess-1'][2].status = 'CORTEX_STEP_STATUS_DONE';
    rpcState.stepsBySession['sess-1'].push({
      type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
      status: 'CORTEX_STEP_STATUS_DONE',
      plannerResponse: { response: 'PRIVATE_CONVERSATION_BODY_DO_NOT_LEAK' }
    });
    const fifth = await monitor.pollOnce();
    assert.equal(fifth.length, 1);
    assert.equal(fifth[0].type, 'turn_completed');
    assert.equal(JSON.stringify(fifth[0]).includes('PRIVATE_CONVERSATION_BODY_DO_NOT_LEAK'), false);

    // 第 6 次轮询：错误事件
    rpcState.summaries['sess-1'].status = 'CASCADE_RUN_STATUS_ERROR';
    rpcState.summaries['sess-1'].stepCount = 5;
    rpcState.summaries['sess-1'].lastModifiedTime = '2026-12-03T02:04:00Z';
    rpcState.stepsBySession['sess-1'].push({
      type: 'CORTEX_STEP_TYPE_ERROR_MESSAGE',
      status: 'CORTEX_STEP_STATUS_ERROR',
      errorMessage: { message: 'LanguageServer disconnected' }
    });
    const sixth = await monitor.pollOnce();
    assert.equal(sixth.length, 1);
    assert.equal(sixth[0].type, 'error');
    assert.match(sixth[0].summary, /LanguageServer disconnected/);

    await new Promise((r) => setTimeout(r, 30));
    assert.deepEqual(
      receivedEvents.map((e) => e.type),
      ['waiting_approval', 'waiting_user_reply', 'turn_completed', 'error']
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('SDK 通道插件集成：有 notifications:channel 权限可注册并收事件，无权限被拒绝，且凭据在日志/诊断页不出现明文', async () => {
  const tmpRoot = makeTempStateDir('agy-notify-daemon-');
  const stateDir = path.join(tmpRoot, 'state');
  const allowedDir = path.join(tmpRoot, 'plugins', 'community.notify-echo');
  const deniedDir = path.join(tmpRoot, 'plugins', 'third.no-notify');

  writeTestPlugin(allowedDir, {
    schemaVersion: 1,
    id: 'community.notify-echo',
    publisher: 'community',
    version: '1.0.0',
    displayName: 'Test Echo Notifier',
    engines: { agyDaddy: '^1.2.0' },
    main: './src/node.js',
    world: 'isolated',
    activationEvents: ['onStartup'],
    permissions: ['notifications:channel', 'fs:plugin-data']
  }, `
    'use strict';
    let handle = null;
    async function activate(host) {
      handle = await host.notifications.registerChannel({
        id: 'echo',
        displayName: 'Echo Channel',
        configSchema: {
          fields: [
            { key: 'apiKey', type: 'string', label: 'API Key', secret: true, required: true }
          ]
        },
        async send(event, ctx) {
          host.storage.writeJson('received.json', { event, config: ctx.config });
          return { ok: true, statusCode: 202 };
        }
      });
    }
    async function deactivate() {
      if (handle) await handle.dispose();
    }
    module.exports = { activate, deactivate };
  `);

  writeTestPlugin(deniedDir, {
    schemaVersion: 1,
    id: 'third.no-notify',
    publisher: 'third',
    version: '1.0.0',
    displayName: 'Denied Notifier',
    engines: { agyDaddy: '^1.2.0' },
    main: './src/node.js',
    world: 'isolated',
    activationEvents: ['onStartup'],
    permissions: ['dom:read']
  }, `
    'use strict';
    async function activate(host) {
      await host.notifications.registerChannel({
        id: 'hack',
        configSchema: { fields: [] },
        send() { return { ok: true }; }
      });
    }
    module.exports = { activate };
  `);

  // 启动一个只跑 daemon 的实例验证 worker 隔离插件与 T0 进程内门禁
  const daemon = new AgyDaddyDaemon({
    stateDir,
    plugins: [
      { id: 'community.notify-echo', trustLevel: 'T1', enabled: true, installPath: allowedDir, grantedPermissions: ['notifications:channel', 'fs:plugin-data'] },
      { id: 'third.no-notify', trustLevel: 'T2', enabled: true, installPath: deniedDir, grantedPermissions: ['dom:read'] }
    ],
    injector: new CdpInjector({ stateDir, discoverTargets: async () => [] })
  });

  try {
    const startRes = await daemon.start();
    assert.ok(startRes.port > 0);

    // 1. 未授权插件启动失败，包含 PERMISSION_DENIED
    const deniedErr = daemon.pluginErrors.get('third.no-notify');
    assert.ok(deniedErr, 'Expected third.no-notify to fail activation');
    assert.match(deniedErr.message, /PERMISSION_DENIED/);

    // 2. 进程内 T0 无权限调用也被拒绝
    const t0NoPermApi = daemon.notificationManager.createScopedApi('agy-daddy.fake', { permissions: ['dom:read'] });
    assert.throws(
      () => t0NoPermApi.registerChannel({ id: 'x', configSchema: { fields: [] }, send() {} }),
      /PERMISSION_DENIED/
    );

    // 3. 已授权的 T1 worker 插件成功注册通道
    const channels = daemon.notificationManager.listChannels();
    assert.ok(channels.some((c) => c.id === 'community.notify-echo:echo'));

    // 4. 配置假凭证（包含内置与插件）并触发事件与测试通知
    const barkSecret = 'BARK_SUPER_SECRET_XYZ_999';
    const gotifySecret = 'GOTIFY_SUPER_SECRET_ABC_888';
    const whSecret = 'WEBHOOK_SUPER_SECRET_DEF_777';
    const whUrlToken = 'WEBHOOK_URL_QUERY_TOKEN_555';
    const pluginSecret = 'PLUGIN_ECHO_SECRET_GHI_666';

    const cfgRes = await daemon.bridge.invokeHostRoute('/host/notifications/config', {
      enabled: true,
      channels: {
        bark: { enabled: false, config: { serverUrl: 'http://127.0.0.1:1', deviceKey: barkSecret } },
        gotify: { enabled: false, config: { serverUrl: 'http://127.0.0.1:1', appToken: gotifySecret } },
        webhook: { enabled: false, config: { url: `http://127.0.0.1:1/hook?token=${whUrlToken}`, secret: whSecret } },
        'community.notify-echo:echo': { enabled: true, config: { apiKey: pluginSecret } }
      }
    });
    assert.equal(cfgRes.ok, true);

    const dispatchRes = await daemon.notificationManager.dispatchEvent({
      type: 'turn_completed',
      sessionId: 'sess-worker-01',
      title: 'Worker 测试会话',
      summary: '已完成任务'
    });
    assert.equal(dispatchRes.ok, true);
    assert.equal(dispatchRes.dispatched, 1);

    const { getPluginDataDir } = require('../src/core/paths');
    const writtenPath = path.join(getPluginDataDir('community.notify-echo', { stateDir }), 'received.json');
    const written = JSON.parse(fs.readFileSync(writtenPath, 'utf8'));
    assert.equal(written.event.type, 'turn_completed');
    assert.equal(written.event.sessionId, 'sess-worker-01');
    assert.equal(written.config.apiKey, pluginSecret);

    // 测试通知入口
    const testRes = await daemon.bridge.invokeHostRoute('/host/notifications/test', {
      channelId: 'community.notify-echo:echo'
    });
    assert.equal(testRes.ok, true);
    assert.equal(testRes.statusCode, 202);

    // 5. 检查存储分离 & 状态/日志/诊断页/导出包均不含凭证明文
    const cfgFileText = fs.readFileSync(path.join(stateDir, 'notifications.json'), 'utf8');
    const secFileText = fs.readFileSync(path.join(stateDir, 'notifications-secrets.json'), 'utf8');
    for (const secret of [barkSecret, gotifySecret, whSecret, pluginSecret]) {
      assert.equal(cfgFileText.includes(secret), false, `notifications.json leaked secret ${secret}`);
      assert.equal(secFileText.includes(secret), true, `notifications-secrets.json missing secret ${secret}`);
    }

    // 故意制造一次含密钥报错日志，验证 recentLogs 自动脱敏
    daemon.notificationManager._recordLog({
      at: new Date().toISOString(),
      channelId: 'webhook',
      displayName: 'Webhook',
      eventType: 'error',
      sessionId: 's1',
      summary: `push failed token=${whSecret} ${barkSecret} ${gotifySecret} ${pluginSecret}`,
      ok: false,
      statusCode: 500,
      error: `connect failed https://user:${barkSecret}@example.com?token=${gotifySecret}&k=${pluginSecret}`,
      durationMs: 12,
      isTest: false
    });

    const stateResp = await daemon.bridge.invokeHostRoute('/host/notifications/state', {});
    const stateJson = JSON.stringify(stateResp);
    const diagHealthJson = JSON.stringify(daemon.getDiagnosticHealth());
    const doctorJson = JSON.stringify(await runDoctor({ stateDir, skipCdp: true, skipAntigravity: true }));
    const bundlePath = path.join(tmpRoot, 'diag-bundle.json');
    const exportRes = await exportDiagnosticBundle(bundlePath, { stateDir, skipCdp: true, skipAntigravity: true });
    assert.equal(exportRes.ok, true);
    const exportJson = fs.readFileSync(bundlePath, 'utf8');

    // 通过 HTTP 拉取 /diagnostics 页面与 /diagnostics/health，确保页面无明文
    const diagHtml = await (await fetch(`http://127.0.0.1:${daemon.bridge.port}/diagnostics`)).text();
    const diagHttpHealth = await (await fetch(`http://127.0.0.1:${daemon.bridge.port}/diagnostics/health`)).text();

    for (const secret of [barkSecret, gotifySecret, whSecret, whUrlToken, pluginSecret]) {
      assert.equal(stateJson.includes(secret), false, `/host/notifications/state leaked ${secret}`);
      assert.equal(diagHealthJson.includes(secret), false, `getDiagnosticHealth leaked ${secret}`);
      assert.equal(doctorJson.includes(secret), false, `runDoctor leaked ${secret}`);
      assert.equal(exportJson.includes(secret), false, `exportDiagnosticBundle leaked ${secret}`);
      assert.equal(diagHtml.includes(secret), false, `/diagnostics HTML leaked ${secret}`);
      assert.equal(diagHttpHealth.includes(secret), false, `/diagnostics/health leaked ${secret}`);
    }

    // 6. 停用插件后通道被自动注销
    await daemon.deactivatePlugin('community.notify-echo');
    assert.equal(daemon.notificationManager.listChannels().some((c) => c.id === 'community.notify-echo:echo'), false);
  } finally {
    await daemon.stop();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('设置界面：通知 Tab 渲染全局开关、事件选择、内置通道配置、保存与发送测试通知', async () => {
  const doc = createMockDocument();
  const rootEl = createMockElement('div', doc);
  rootEl.id = 'app';
  const topbar = createMockElement('div', doc);
  topbar.setAttribute('data-testid', 'toggle-aux-sidebar');
  rootEl.appendChild(topbar);
  doc.body.appendChild(rootEl);

  const savedConfigs = [];
  const testedChannels = [];
  let currentState = {
    enabled: true,
    subscribedEvents: ['turn_completed', 'waiting_approval'],
    eventTypes: [
      { id: 'turn_completed', label: '回合结束' },
      { id: 'waiting_approval', label: '等待审批' },
      { id: 'waiting_user_reply', label: '等待用户回复' },
      { id: 'error', label: '执行出错' }
    ],
    channels: [
      {
        id: 'bark',
        localId: 'bark',
        pluginId: '__host__',
        builtIn: true,
        displayName: 'Bark',
        description: 'Bark 推送',
        enabled: false,
        subscribedEvents: null,
        configSchema: {
          fields: [
            { key: 'serverUrl', type: 'string', label: '服务端地址', default: 'https://api.day.app' },
            { key: 'deviceKey', type: 'string', label: 'Device Key', secret: true, required: true }
          ]
        },
        config: { serverUrl: 'https://api.day.app' },
        secretState: { deviceKey: false },
        lastStatus: null
      },
      {
        id: 'webhook',
        localId: 'webhook',
        pluginId: '__host__',
        builtIn: true,
        displayName: 'Webhook',
        description: '通用 JSON POST',
        enabled: true,
        subscribedEvents: ['turn_completed'],
        configSchema: {
          fields: [
            { key: 'url', type: 'string', label: 'Webhook URL', required: true },
            { key: 'secret', type: 'string', label: '签名密钥', secret: true }
          ]
        },
        config: { url: 'http://127.0.0.1:18999/webhook' },
        secretState: { secret: true },
        lastStatus: { ok: true, statusCode: 200, at: '2026-12-03T10:00:00.000Z' }
      }
    ],
    recentLogs: []
  };

  const host = createHostRuntime({
    document: doc,
    bridgePort: 45123,
    hostToken: 'test-token',
    anchorsRegistry: buildMinimalAnchorsRegistry(),
    fetch: async (url, init = {}) => {
      const pathname = new URL(url).pathname;
      const body = init.body ? JSON.parse(init.body) : {};
      if (pathname === '/host/notifications/state') {
        return { ok: true, status: 200, json: async () => ({ ok: true, state: currentState }) };
      }
      if (pathname === '/host/notifications/config') {
        savedConfigs.push(body);
        if (body.channelId === 'bark') {
          currentState = {
            ...currentState,
            channels: currentState.channels.map((c) => c.id === 'bark'
              ? { ...c, enabled: Boolean(body.enabled), secretState: { deviceKey: Boolean(body.config?.deviceKey) } }
              : c)
          };
        }
        return { ok: true, status: 200, json: async () => ({ ok: true, state: currentState }) };
      }
      if (pathname === '/host/notifications/test') {
        testedChannels.push(body.channelId);
        return { ok: true, status: 200, json: async () => ({ ok: true, channelId: body.channelId, statusCode: 200, durationMs: 12 }) };
      }
      if (pathname === '/host/plugins/manage') {
        return { ok: true, status: 200, json: async () => ({ ok: true, plugins: [], catalog: [], hostRestartNotice: null }) };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
  });

  await host.openSettings({ tab: 'notifications' });
  await new Promise((r) => setTimeout(r, 30));

  const shadow = doc.getElementById('agy-daddy-host').shadowRoot;
  const tabBtn = shadow.querySelector('#agy-tab-settings');
  assert.ok(tabBtn, 'Missing #agy-tab-settings');
  assert.equal(tabBtn.textContent, '设置');
  assert.equal(tabBtn.getAttribute('aria-selected'), 'true');

  assert.ok(shadow.querySelector('#agy-notify-global-toggle'));
  assert.ok(shadow.querySelector('#agy-notify-event-turn_completed'));
  assert.ok(shadow.querySelector('#agy-notify-event-waiting_approval'));
  // 已启用通道直接展示，未启用通道默认收起在「全部可用通知通道」折叠区
  assert.ok(shadow.querySelector('#agy-notify-card-webhook'));
  assert.equal(shadow.querySelector('#agy-notify-card-bark'), null);
  const availToggle = shadow.querySelector('#agy-notify-available-channels-toggle');
  assert.ok(availToggle);
  assert.equal(availToggle.getAttribute('aria-expanded'), 'false');
  assert.match(availToggle.textContent, /全部可用通知通道 \(1\)/);

  availToggle.click();
  assert.equal(shadow.querySelector('#agy-notify-available-channels-toggle')?.getAttribute('aria-expanded'), 'true');
  assert.ok(shadow.querySelector('#agy-notify-card-bark'));

  const barkEnableCb = shadow.querySelector('#agy-notify-enable-bark');
  barkEnableCb.checked = true;
  barkEnableCb.dispatchEvent({ type: 'change' });

  const barkSecretInp = shadow.querySelector('#agy-notify-field-bark-deviceKey');
  assert.equal(barkSecretInp.type, 'password');
  barkSecretInp.value = 'my-bark-key-1234';
  barkSecretInp.dispatchEvent({ type: 'input' });

  shadow.querySelector('#agy-notify-test-bark').click();
  await new Promise((r) => setTimeout(r, 40));

  assert.ok(savedConfigs.some((c) => c.channelId === 'bark' && c.enabled === true && c.config?.deviceKey === 'my-bark-key-1234'));
  assert.deepEqual(testedChannels, ['bark']);
  assert.match(shadow.querySelector('#agy-notify-card-bark').textContent, /测试通知发送成功/);
  // 保存启用后全部通道均已启用，不再显示「全部可用通知通道」折叠区
  assert.equal(shadow.querySelector('#agy-notify-available-channels-toggle'), null);

  host.dispose();
});

test('通知设置：仅展示已启用通道、未启用通道默认收起且插件通道标签仅显示「来自插件」', async () => {
  const { renderNotificationsTab } = require('../src/renderer/notifications-ui');
  const doc = createMockDocument();

  const stateWithMixed = {
    enabled: true,
    subscribedEvents: ['turn_completed'],
    eventTypes: [{ id: 'turn_completed', label: '回合结束' }],
    channels: [
      { id: 'bark', displayName: 'Bark', builtIn: true, enabled: false, configSchema: { fields: [] } },
      { id: 'gotify', displayName: 'Gotify', builtIn: true, enabled: false, configSchema: { fields: [] } },
      {
        id: 'telegram',
        displayName: 'Telegram Bot',
        builtIn: false,
        pluginId: 'community.telegram-notifier',
        enabled: false,
        configSchema: { fields: [] }
      }
    ],
    recentLogs: []
  };

  // 1. 中文：全部未启用时，默认收起在「全部可用通知通道 (3)」中；展开后插件通道只显示「来自插件」，不暴露插件 ID
  let availableOpen = false;
  let expandedId = null;
  const bodyZh = doc.createElement('div');
  const renderZh = (searchQuery = '') => {
    bodyZh.innerHTML = '';
    renderNotificationsTab({
      doc,
      body: bodyZh,
      locale: 'zh-CN',
      hasBridge: true,
      loading: false,
      notificationState: stateWithMixed,
      drafts: new Map(),
      expandedChannelId: expandedId,
      availableChannelsOpen: availableOpen,
      logsOpen: false,
      searchQuery,
      handlers: {
        onRefresh: () => {},
        onRender: () => renderZh(searchQuery),
        onToggleExpandChannel: (id) => { expandedId = expandedId === id ? null : id; renderZh(searchQuery); },
        onToggleAvailableChannels: () => { availableOpen = !availableOpen; renderZh(searchQuery); },
        onToggleLogs: () => {},
        onSaveGlobal: () => {},
        onSaveChannel: () => {},
        onTestChannel: () => {}
      }
    });
  };

  renderZh();
  assert.equal(bodyZh.querySelector('#agy-notify-card-bark'), null);
  assert.equal(bodyZh.querySelector('#agy-notify-card-telegram'), null);
  const toggleZh = bodyZh.querySelector('#agy-notify-available-channels-toggle');
  assert.ok(toggleZh);
  assert.equal(toggleZh.getAttribute('aria-expanded'), 'false');
  assert.match(toggleZh.textContent, /全部可用通知通道 \(3\)/);

  toggleZh.click();
  assert.equal(bodyZh.querySelector('#agy-notify-available-channels-toggle')?.getAttribute('aria-expanded'), 'true');
  const tgCardZh = bodyZh.querySelector('#agy-notify-card-telegram');
  assert.ok(tgCardZh);
  assert.match(tgCardZh.textContent, /来自插件/);
  assert.doesNotMatch(tgCardZh.textContent, /community\.telegram-notifier/);

  // 2. 搜索关键词时自动展开折叠区以展示匹配通道
  availableOpen = false;
  renderZh('telegram');
  assert.ok(bodyZh.querySelector('#agy-notify-card-telegram'));

  // 3. 英文：显示 All available channels 与 From plugin，不含中文或插件 ID
  const bodyEn = doc.createElement('div');
  renderNotificationsTab({
    doc,
    body: bodyEn,
    locale: 'en',
    hasBridge: true,
    loading: false,
    notificationState: stateWithMixed,
    drafts: new Map(),
    expandedChannelId: null,
    availableChannelsOpen: true,
    logsOpen: false,
    searchQuery: '',
    handlers: {
      onRefresh: () => {},
      onRender: () => {},
      onToggleExpandChannel: () => {},
      onToggleAvailableChannels: () => {},
      onToggleLogs: () => {},
      onSaveGlobal: () => {},
      onSaveChannel: () => {},
      onTestChannel: () => {}
    }
  });
  assert.match(bodyEn.querySelector('#agy-notify-available-channels-toggle')?.textContent || '', /All available channels \(3\)/);
  const tgCardEn = bodyEn.querySelector('#agy-notify-card-telegram');
  assert.ok(tgCardEn);
  assert.match(tgCardEn.textContent, /From plugin/);
  assert.doesNotMatch(tgCardEn.textContent, /community\.telegram-notifier/);
});

test('TaskEventMonitor 回归：历史 error 不压掉后续 turn_completed，>40 步滑窗不重复推送且跨轮询不漏报', async () => {
  const createSlicedRpc = (sessions) => ({
    async call(method, body) {
      if (method === 'GetAllCascadeTrajectories') {
        const trajectorySummaries = {};
        for (const [id, s] of Object.entries(sessions)) {
          trajectorySummaries[id] = { ...s.summary, stepCount: s.steps.length };
        }
        return { trajectorySummaries };
      }
      if (method === 'GetCascadeTrajectorySteps') {
        const all = sessions[body.cascadeId]?.steps || [];
        if (Number.isFinite(body.startIndex) && Number.isFinite(body.endIndex)) {
          return { steps: all.slice(body.startIndex, body.endIndex) };
        }
        return { steps: all.slice() };
      }
      return {};
    }
  });

  // 1. 历史 error（第 5 步）在短会话中不应压掉之后的 turn_completed
  const shortSessions = {
    's-hist-err': {
      summary: { summary: '历史错误恢复', status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: '2026-12-03T10:00:00Z' },
      steps: [
        { type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'CORTEX_STEP_STATUS_DONE' },
        { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_DONE' },
        { type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'CORTEX_STEP_STATUS_DONE' },
        { type: 'CORTEX_STEP_TYPE_RUN_COMMAND', status: 'CORTEX_STEP_STATUS_DONE' },
        { type: 'CORTEX_STEP_TYPE_ERROR_MESSAGE', status: 'CORTEX_STEP_STATUS_ERROR', errorMessage: { message: 'old-failure' } },
        { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_DONE' }
      ]
    }
  };
  const m1 = new TaskEventMonitor({ rpcTransport: createSlicedRpc(shortSessions) });
  assert.equal((await m1.pollOnce()).length, 0);

  shortSessions['s-hist-err'].summary.status = 'CASCADE_RUN_STATUS_RUNNING';
  shortSessions['s-hist-err'].summary.lastModifiedTime = '2026-12-03T10:01:00Z';
  shortSessions['s-hist-err'].steps.push({ type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'CORTEX_STEP_STATUS_DONE' });
  assert.deepEqual((await m1.pollOnce()).map((e) => e.type), []);

  shortSessions['s-hist-err'].summary.status = 'CASCADE_RUN_STATUS_IDLE';
  shortSessions['s-hist-err'].summary.lastModifiedTime = '2026-12-03T10:02:00Z';
  shortSessions['s-hist-err'].steps.push({ type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_DONE' });
  const afterRetry = await m1.pollOnce();
  assert.deepEqual(afterRetry.map((e) => e.type), ['turn_completed']);

  // 2. >40 步滑窗：窗口右移时同一步全局步号不变，历史 error 不重复推送
  const slidingSteps = Array.from({ length: 49 }, () => ({
    type: 'CORTEX_STEP_TYPE_RUN_COMMAND',
    status: 'CORTEX_STEP_STATUS_DONE'
  }));
  slidingSteps[45] = {
    type: 'CORTEX_STEP_TYPE_ERROR_MESSAGE',
    status: 'CORTEX_STEP_STATUS_ERROR',
    errorMessage: { message: 'boom-once' }
  };
  const longSessions = {
    's-window': {
      summary: { summary: '长会话滑窗', status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: '2026-12-03T11:00:00Z' },
      steps: slidingSteps
    }
  };
  const m2 = new TaskEventMonitor({ rpcTransport: createSlicedRpc(longSessions) });
  assert.equal((await m2.pollOnce()).length, 0);

  // 第 50 步 -> 第 51 步（窗口起点由 10 右移到 11），不应重推第 45 步的 boom-once
  longSessions['s-window'].steps.push({ type: 'CORTEX_STEP_TYPE_RUN_COMMAND', status: 'CORTEX_STEP_STATUS_DONE' });
  longSessions['s-window'].summary.lastModifiedTime = '2026-12-03T11:01:00Z';
  assert.deepEqual((await m2.pollOnce()).map((e) => e.type), []);

  longSessions['s-window'].steps.push({ type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_DONE' });
  longSessions['s-window'].summary.lastModifiedTime = '2026-12-03T11:02:00Z';
  const crossPollEvents = await m2.pollOnce();
  assert.deepEqual(crossPollEvents.map((e) => e.type), ['turn_completed']);

  // 3. 对照：40 步建基线后跨轮询直接到 41 步 IDLE（未观察到 RUNNING），同样不漏报 turn_completed
  const exact40 = Array.from({ length: 40 }, () => ({
    type: 'CORTEX_STEP_TYPE_RUN_COMMAND',
    status: 'CORTEX_STEP_STATUS_DONE'
  }));
  exact40[39] = { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_DONE' };
  const s41 = {
    's-41': {
      summary: { summary: '跨轮询41步', status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: '2026-12-03T12:00:00Z' },
      steps: exact40
    }
  };
  const m3 = new TaskEventMonitor({ rpcTransport: createSlicedRpc(s41) });
  assert.equal((await m3.pollOnce()).length, 0);

  s41['s-41'].steps.push({ type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_DONE' });
  s41['s-41'].summary.lastModifiedTime = '2026-12-03T12:01:00Z';
  assert.deepEqual((await m3.pollOnce()).map((e) => e.type), ['turn_completed']);
});

test('TaskEventMonitor 稳定性：启动基线限流（不扇出全部冷会话）且 RPC 异常可观测', async () => {
  const sessions = {};
  for (let i = 0; i < 16; i++) {
    sessions[`cold-${i}`] = {
      summary: {
        summary: `冷会话 ${i}`,
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastModifiedTime: `2026-12-03T0${Math.floor(i / 10)}:${String(i % 60).padStart(2, '0')}:00Z`
      },
      steps: [
        { type: 'CORTEX_STEP_TYPE_ERROR_MESSAGE', status: 'CORTEX_STEP_STATUS_ERROR', errorMessage: { message: 'pre-seed-err' } },
        { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_DONE' }
      ]
    };
  }
  let stepRpcCalls = 0;
  let failAll = false;
  const rpcTransport = {
    async call(method, body) {
      if (failAll) throw new Error('LS_UNAVAILABLE');
      if (method === 'GetAllCascadeTrajectories') {
        const trajectorySummaries = {};
        for (const [id, s] of Object.entries(sessions)) {
          trajectorySummaries[id] = { ...s.summary, stepCount: s.steps.length };
        }
        return { trajectorySummaries };
      }
      if (method === 'GetCascadeTrajectorySteps') {
        stepRpcCalls++;
        return { steps: sessions[body.cascadeId]?.steps || [] };
      }
      return {};
    }
  };

  const monitor = new TaskEventMonitor({ rpcTransport, maxSeedStepFetches: 4 });
  await monitor.pollOnce();
  assert.equal(stepRpcCalls, 4);

  // 未被首轮拉步骤的冷会话（cold-0）后续新增回复时，不应补报历史 error 且应发出 turn_completed
  sessions['cold-0'].steps.push({ type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_DONE' });
  sessions['cold-0'].summary.lastModifiedTime = '2026-12-03T09:00:00Z';
  const wakeEvents = await monitor.pollOnce();
  assert.deepEqual(wakeEvents.map((e) => e.type), ['turn_completed']);

  // RPC 故障时记录在 getStatus().lastPoll 中
  failAll = true;
  const errPoll = await monitor.pollOnce();
  assert.deepEqual(errPoll, []);
  const status = monitor.getStatus();
  assert.equal(status.lastPoll.ok, false);
  assert.match(status.lastPoll.error, /LS_UNAVAILABLE/);
});

test('Webhook 自定义 Headers 大小写冲突不拼接保留头，且短凭证脱敏阈值一致不误伤常规词', async () => {
  const tmpDir = makeTempStateDir('agy-notify-hdr-');
  const { server } = createMockNotifyServer({ quiet: true });
  const wireRequests = [];
  server.on('request', (req) => {
    wireRequests.push({ url: req.url, headers: { ...req.headers } });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    const mgr = new NotificationManager({ stateDir: tmpDir });
    const whSecret = 'whsec-clean-sign-1234';
    mgr.updateConfig({
      enabled: true,
      channels: {
        webhook: {
          enabled: true,
          config: {
            url: `http://127.0.0.1:${port}/webhook`,
            secret: whSecret,
            headers: JSON.stringify({
              'Content-Type': 'text/plain',
              'X-Agy-Signature': 'bogus',
              'X-Custom-Header': 'custom-val'
            })
          }
        },
        bark: {
          enabled: false,
          config: { serverUrl: 'http://127.0.0.1:1', deviceKey: 'test' }
        }
      }
    });

    const res = await mgr.dispatchEvent({
      type: 'turn_completed',
      sessionId: 'sess-hdr-1',
      title: 'Header 测试'
    });
    assert.equal(res.ok, true);
    assert.equal(wireRequests.length, 1);
    assert.equal(wireRequests[0].headers['content-type'], 'application/json; charset=utf-8');
    assert.match(wireRequests[0].headers['x-agy-signature'], /^sha256=[0-9a-f]{64}$/);
    assert.equal(wireRequests[0].headers['x-agy-signature'].includes('bogus'), false);
    assert.equal(wireRequests[0].headers['x-custom-header'], 'custom-val');

    // 短词 "test" 不会在普通日志文本中被全局误伤，但上下文规则与结构字段仍脱敏
    assert.equal(mgr.redactText('unit test completed cleanly'), 'unit test completed cleanly');
    assert.equal(mgr.redactText('failed with X-Gotify-Key: test and ?token=test'), 'failed with X-Gotify-Key: <REDACTED> and ?token=<REDACTED>');
    assert.equal(mgr.redactText(`leaked ${whSecret}`), 'leaked <REDACTED>');

    const doctorOut = await runDoctor({ stateDir: tmpDir, skipCdp: true, skipAntigravity: true });
    assert.equal(JSON.stringify(doctorOut).includes(whSecret), false);
    const { sanitizeDiagnosticData } = require('../src/core/doctor');
    const redactedObj = sanitizeDiagnosticData({
      note: 'unit test completed cleanly',
      deviceKey: 'test',
      nested: 'url=https://x.com?token=test'
    });
    assert.equal(redactedObj.note, 'unit test completed cleanly');
    assert.equal(redactedObj.deviceKey, '<REDACTED>');
    assert.equal(redactedObj.nested, 'url=https://x.com?token=<REDACTED>');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('getChannelConfig 与 onChannelConfigChange 按 pluginId 严格隔离并支持配置/凭证实时订阅', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-notif-cfg-sub-'));
  try {
    const mgr = new NotificationManager({ stateDir: tmpDir });
    const apiA = mgr.createScopedApi('plugin.alpha', { permissions: ['notifications:channel'] });
    const apiB = mgr.createScopedApi('plugin.beta', { permissions: ['notifications:channel'] });
    const apiNoPerm = mgr.createScopedApi('plugin.noperm', { permissions: [] });

    apiA.registerChannel({
      id: 'bot',
      displayName: 'Alpha Bot',
      configSchema: {
        fields: [
          { key: 'appSecret', type: 'string', label: 'Secret', secret: true },
          { key: 'botEnabled', type: 'boolean', label: 'Enabled', default: false }
        ]
      },
      send: async () => ({ ok: true })
    });

    apiB.registerChannel({
      id: 'bot',
      displayName: 'Beta Bot',
      configSchema: {
        fields: [
          { key: 'appSecret', type: 'string', label: 'Secret', secret: true }
        ]
      },
      send: async () => ({ ok: true })
    });

    // 无权限调用被拒绝
    assert.throws(() => apiNoPerm.getChannelConfig('bot'), /PERMISSION_DENIED/);
    assert.throws(() => apiNoPerm.onChannelConfigChange('bot', () => {}), /PERMISSION_DENIED/);

    // 初始读取含默认值
    const initA = apiA.getChannelConfig('bot');
    assert.equal(initA.enabled, false);
    assert.equal(initA.config.botEnabled, false);
    assert.equal(initA.config.appSecret, undefined);

    const eventsA = [];
    const eventsB = [];
    const unsubA = apiA.onChannelConfigChange('bot', (snap) => eventsA.push(snap));
    const unsubB = apiB.onChannelConfigChange('bot', (snap) => eventsB.push(snap));

    // 更新 alpha 不触发 beta
    mgr.updateConfig({
      channelId: 'plugin.alpha:bot',
      enabled: true,
      config: { appSecret: 'alpha-secret-123', botEnabled: true }
    });
    assert.equal(eventsA.length, 1);
    assert.equal(eventsA[0].enabled, true);
    assert.equal(eventsA[0].config.appSecret, 'alpha-secret-123');
    assert.equal(eventsA[0].config.botEnabled, true);
    assert.equal(eventsB.length, 0);

    // 跨插件隔离：beta 读不到 alpha 的 secret
    mgr.updateConfig({
      channelId: 'plugin.beta:bot',
      enabled: true,
      config: { appSecret: 'beta-secret-456' }
    });
    assert.equal(apiA.getChannelConfig('bot').config.appSecret, 'alpha-secret-123');
    assert.equal(apiB.getChannelConfig('bot').config.appSecret, 'beta-secret-456');
    assert.equal(eventsB.length, 1);

    unsubA();
    unsubB();
    mgr.updateConfig({
      channelId: 'plugin.alpha:bot',
      config: { botEnabled: false }
    });
    assert.equal(eventsA.length, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('TaskEventMonitor: GetAllCascadeTrajectories 返回空对象时回退到 ListConversations', async () => {
  const rpcCalls = [];
  let runState = 'RUN_STATE_RUNNING';
  const monitor = new TaskEventMonitor({
    rpcTransport: {
      call: async (method) => {
        rpcCalls.push(method);
        if (method === 'GetAllCascadeTrajectories') {
          return {};
        }
        if (method === 'product.v1.ConversationService/ListConversations') {
          return {
            conversations: [
              {
                id: 'hub-conv-1',
                annotations: { title: 'Hub Session 1' },
                state: { runState, stepCount: 2, updateTime: '2026-12-17T03:00:00Z' },
                metadata: { createTime: '2026-12-17T02:50:00Z' }
              },
              {
                id: 'hub-subagent-1',
                state: { runState: 'RUN_STATE_RUNNING' },
                metadata: { parentConversationId: 'hub-conv-1', rootConversationId: 'hub-conv-1' }
              }
            ]
          };
        }
        if (method === 'GetCascadeTrajectorySteps') {
          return { steps: [] };
        }
        return {};
      }
    }
  });

  // 首次 seed：记录 hub-conv-1 为 running，跳过 subagent
  const firstEmitted = await monitor.pollOnce();
  assert.ok(rpcCalls.includes('product.v1.ConversationService/ListConversations'));
  assert.equal(firstEmitted.length, 0);

  // 状态转为 IDLE：触发 turn_completed
  runState = 'RUN_STATE_IDLE';
  const secondEmitted = await monitor.pollOnce();
  assert.equal(secondEmitted.length, 1);
  assert.equal(secondEmitted[0].type, 'turn_completed');
  assert.equal(secondEmitted[0].sessionId, 'hub-conv-1');
  assert.equal(secondEmitted[0].title, 'Hub Session 1');
});

test('TaskEventMonitor: GetAllCascadeTrajectories 返回 1 条活跃会话时仍与 ListConversations 多页并集', async () => {
  let page2State = 'RUN_STATE_RUNNING';
  let page2Update = '2026-12-17T03:01:00Z';
  const monitor = new TaskEventMonitor({
    rpcTransport: {
      call: async (method, body = {}) => {
        if (method === 'GetAllCascadeTrajectories') {
          return {
            trajectorySummaries: {
              'traj-active': {
                summary: 'Active In Traj',
                status: 'CASCADE_RUN_STATUS_RUNNING',
                stepCount: 5,
                lastModifiedTime: '2026-12-17T03:00:00Z'
              }
            }
          };
        }
        if (method === 'product.v1.ConversationService/ListConversations') {
          if (!body.pageToken) {
            return {
              conversations: [
                {
                  id: 'traj-active',
                  annotations: { title: 'Stale In List' },
                  state: { runState: 'RUN_STATE_IDLE', stepCount: 3, updateTime: '2026-12-17T02:50:00Z' }
                },
                {
                  id: 'hub-page-1',
                  annotations: { title: 'Hub Page 1' },
                  state: { runState: 'RUN_STATE_RUNNING', stepCount: 1, updateTime: '2026-12-17T03:02:00Z' }
                }
              ],
              nextPageToken: 'page-2'
            };
          }
          if (body.pageToken === 'page-2') {
            return {
              conversations: [
                {
                  id: 'hub-page-2',
                  annotations: { title: 'Hub Page 2' },
                  state: { runState: page2State, stepCount: page2State === 'RUN_STATE_IDLE' ? 2 : 1, updateTime: page2Update }
                },
                {
                  id: 'hub-page-2-sub',
                  state: { runState: 'RUN_STATE_RUNNING' },
                  metadata: { parentConversationId: 'hub-page-2', rootConversationId: 'hub-page-2' }
                }
              ]
            };
          }
          return { conversations: [] };
        }
        if (method === 'GetCascadeTrajectorySteps') {
          return { steps: [] };
        }
        return {};
      }
    }
  });

  // 首次 seed：3 条非子会话均进入追踪，traj-active 保留 RUNNING 状态
  assert.equal((await monitor.pollOnce()).length, 0);
  assert.equal(monitor.getStatus().trackedSessions, 3);
  const trackedActive = monitor.getSessionStates().find((s) => s.sessionId === 'traj-active');
  assert.equal(trackedActive?.status, 'CASCADE_RUN_STATUS_RUNNING');

  // 第 2 页会话从 RUNNING 转为 IDLE 时触发 turn_completed
  page2State = 'RUN_STATE_IDLE';
  page2Update = '2026-12-17T03:05:00Z';
  const emitted = await monitor.pollOnce();
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0].type, 'turn_completed');
  assert.equal(emitted[0].sessionId, 'hub-page-2');
  assert.equal(emitted[0].title, 'Hub Page 2');
});
