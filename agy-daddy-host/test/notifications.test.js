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
  const tabBtn = shadow.querySelector('#agy-tab-notifications');
  assert.ok(tabBtn, 'Missing #agy-tab-notifications');
  assert.equal(tabBtn.textContent, '通知');
  assert.equal(tabBtn.getAttribute('aria-selected'), 'true');

  assert.ok(shadow.querySelector('#agy-notify-global-toggle'));
  assert.ok(shadow.querySelector('#agy-notify-event-turn_completed'));
  assert.ok(shadow.querySelector('#agy-notify-event-waiting_approval'));
  assert.ok(shadow.querySelector('#agy-notify-card-bark'));
  assert.ok(shadow.querySelector('#agy-notify-card-webhook'));

  const barkSecretInp = shadow.querySelector('#agy-notify-field-bark-deviceKey');
  assert.equal(barkSecretInp.type, 'password');
  barkSecretInp.value = 'my-bark-key-1234';
  barkSecretInp.dispatchEvent({ type: 'input' });

  const barkEnableCb = shadow.querySelector('#agy-notify-enable-bark');
  barkEnableCb.checked = true;
  barkEnableCb.dispatchEvent({ type: 'change' });

  shadow.querySelector('#agy-notify-test-bark').click();
  await new Promise((r) => setTimeout(r, 40));

  assert.ok(savedConfigs.some((c) => c.channelId === 'bark' && c.enabled === true && c.config?.deviceKey === 'my-bark-key-1234'));
  assert.deepEqual(testedChannels, ['bark']);
  assert.match(shadow.querySelector('#agy-notify-card-bark').textContent, /测试通知发送成功/);

  host.dispose();
});
