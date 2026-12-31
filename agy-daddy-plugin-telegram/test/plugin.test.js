'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { execFileSync } = require('node:child_process');

const PLUGIN_ROOT = path.resolve(__dirname, '..');
const HOST_ROOT = process.env.AGY_DADDY_HOST_DIR
  ? path.resolve(process.env.AGY_DADDY_HOST_DIR)
  : path.resolve(PLUGIN_ROOT, '..', 'agy-daddy-host');

const { validateManifest, validateSettingsSchema, evaluateTrustPolicy } = require(path.join(HOST_ROOT, 'src', 'contracts', 'manifest-validator'));
const { T1_RESTRICTED_PERMISSIONS } = require(path.join(HOST_ROOT, 'src', 'contracts', 'constants'));
const { createScopedNetFetch } = require(path.join(HOST_ROOT, 'src', 'core', 'plugin-worker'));
const { NotificationManager } = require(path.join(HOST_ROOT, 'src', 'core', 'notification-manager'));
const { TaskEventMonitor } = require(path.join(HOST_ROOT, 'src', 'core', 'task-event-monitor'));
const { AgyDaddyDaemon } = require(path.join(HOST_ROOT, 'src', 'core', 'daemon'));
const { CdpInjector } = require(path.join(HOST_ROOT, 'src', 'core', 'injector'));
const { runDoctor, exportDiagnosticBundle } = require(path.join(HOST_ROOT, 'src', 'core', 'doctor'));
const { installPlugin, listInstalledPlugins, enablePlugin, disablePlugin, parsePluginSource } = require(path.join(HOST_ROOT, 'src', 'core', 'installer'));
const { MarketplaceSourceService } = require(path.join(HOST_ROOT, 'src', 'core', 'marketplace-sources'));

const {
  TELEGRAM_API_ORIGIN,
  buildTelegramChannelSchema,
  formatTelegramMessage,
  sendTelegramNotification,
  activate,
  deactivate
} = require('../src/node');

function createInMemorySettingsApi(initial = {}) {
  let values = { ...initial };
  const listeners = new Set();
  return {
    get: () => ({ ...values }),
    async update(patch = {}) {
      values = { ...values, ...(patch && typeof patch === 'object' ? patch : {}) };
      for (const fn of Array.from(listeners)) fn({ ...values });
      return { ok: true, values: { ...values } };
    },
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    }
  };
}

function makeTempDir(t, prefix = 'agy-telegram-test-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function startMockTelegramServer(t, handler) {
  const requests = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      let json = null;
      try {
        json = rawBody ? JSON.parse(rawBody) : null;
      } catch {}
      const entry = {
        method: req.method,
        url: req.url,
        headers: { ...req.headers },
        rawBody,
        json
      };
      requests.push(entry);
      if (typeof handler === 'function') {
        handler(entry, res);
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, result: { message_id: requests.length } }));
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      t.after(() => new Promise((done) => server.close(done)));
      resolve({
        server,
        requests,
        port: addr.port,
        origin: `http://127.0.0.1:${addr.port}`
      });
    });
  });
}

function createLocalRedirectFetch(mockOrigin) {
  return async (urlStr, init) => {
    const parsed = new URL(String(urlStr));
    assert.equal(parsed.origin, TELEGRAM_API_ORIGIN);
    const localUrl = `${mockOrigin}${parsed.pathname}${parsed.search}`;
    return globalThis.fetch(localUrl, init);
  };
}

test('Telegram 插件清单、T1 最小权限策略、零依赖与紫色主题门禁合规', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'package.json'), 'utf8'));
  assert.equal(Object.keys(pkg.dependencies || {}).length, 0);
  assert.equal(pkg.publishConfig?.access, 'public');

  const manifest = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'agy-plugin.json'), 'utf8'));
  const mRes = validateManifest(manifest);
  assert.equal(mRes.ok, true, mRes.errors.join('; '));
  assert.equal(manifest.world, 'isolated');
  assert.equal(manifest.contributes?.settings?.schema, './settings.schema.json');

  // Bot 关联与权限声明在插件 settings.schema.json，通知通道仅保留推送选项
  const pluginSchema = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'settings.schema.json'), 'utf8'));
  const sRes = validateSettingsSchema(pluginSchema);
  assert.equal(sRes.ok, true, sRes.errors.join('; '));
  const pluginFieldKeys = pluginSchema.fields.map((f) => f.key);
  assert.deepEqual(pluginFieldKeys, [
    'botToken',
    'chatId',
    'botEnabled',
    'allowedChatId',
    'allowedUserId',
    'outboundFileAttachEnabled',
    'allowAnyOutboxDir',
    'allowedOutboxDirs'
  ]);
  const tokenField = pluginSchema.fields.find((f) => f.key === 'botToken');
  assert.equal(tokenField.secret, true);
  assert.equal(tokenField.writeOnly, true);

  const channelSchema = buildTelegramChannelSchema('zh-CN');
  assert.deepEqual(channelSchema.fields.map((f) => f.key), ['disableNotification']);
  assert.deepEqual(manifest.permissions, [
    'notifications:channel',
    'net:outbound:api.telegram.org',
    'rpc:read',
    'rpc:write',
    'approvals:respond',
    'fs:plugin-data',
    'fs:user-files'
  ]);

  // T1 默认不自动授予 rpc:write，且 approvals:respond 需用户确认后才授予
  const t1Default = evaluateTrustPolicy(manifest, 'T1', []);
  assert.equal(t1Default.allowed, false);
  assert.equal(t1Default.nodeIsolation, 'worker');
  assert.ok(t1Default.granted.includes('notifications:channel'));
  assert.ok(t1Default.granted.includes('net:outbound:api.telegram.org'));
  assert.ok(t1Default.granted.includes('rpc:read'));
  assert.ok(t1Default.granted.includes('fs:plugin-data'));
  assert.ok(t1Default.granted.includes('fs:user-files'));
  assert.equal(t1Default.granted.includes('rpc:write'), false);
  assert.ok(t1Default.needsConfirmation.includes('rpc:write'));
  assert.ok(t1Default.needsConfirmation.includes('approvals:respond'));

  const t1Approved = evaluateTrustPolicy(manifest, 'T1', ['rpc:write', 'approvals:respond']);
  assert.equal(t1Approved.allowed, true);
  assert.ok(t1Approved.granted.includes('rpc:write'));
  assert.ok(t1Approved.granted.includes('approvals:respond'));

  const forbidden = [/#10b981/i, /#34d399/i, /#059669/i, /#38bdf8/i, /#7dd3fc/i, /#0369a1/i, /#0c4a6e/i, /#fb923c/i, /#c2410c/i];
  const srcText = fs.readFileSync(path.join(PLUGIN_ROOT, 'src', 'node.js'), 'utf8');
  assert.equal(srcText.includes('registerSection'), false);
  for (const re of forbidden) {
    assert.equal(re.test(srcText), false);
  }
});

test('Mock Telegram API 端到端：回合结束事件触发 sendMessage，载荷含类型/标题/时间且不含对话正文', async (t) => {
  const stateDir = makeTempDir(t, 'agy-tg-e2e-');
  const mockTg = await startMockTelegramServer(t);
  const botToken = '123456789:SECRET_TELEGRAM_TOKEN_ABC987';
  const chatId = '-1001234567890';

  const manifest = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'agy-plugin.json'), 'utf8'));
  const trust = evaluateTrustPolicy(manifest, 'T1', []);

  const mgr = new NotificationManager({ stateDir });
  const scopedFetch = createScopedNetFetch(
    manifest.id,
    trust.granted,
    null,
    createLocalRedirectFetch(mockTg.origin)
  );
  const settingsApi = createInMemorySettingsApi({ botToken, chatId });
  const hostStub = {
    pluginId: manifest.id,
    manifest,
    permissions: trust.granted,
    settings: settingsApi,
    notifications: mgr.createScopedApi(manifest.id, { permissions: trust.granted }),
    net: { fetch: scopedFetch }
  };

  await activate(hostStub, { retryDelayMs: 5 });
  t.after(() => deactivate());

  assert.ok(mgr.listChannels().some((c) => c.id === `${manifest.id}:telegram`));

  mgr.updateConfig({
    enabled: true,
    subscribedEvents: ['turn_completed', 'waiting_approval', 'waiting_user_reply', 'error'],
    channels: {
      [`${manifest.id}:telegram`]: {
        enabled: true,
        config: {
          disableNotification: true
        }
      }
    }
  });

  // 模拟 TaskEventMonitor 轮询：先建基线，再从 RUNNING 转 IDLE 完成回合
  const rpcState = {
    summaries: {
      'sess-tg-01': {
        summary: '实现 Telegram 通知插件',
        status: 'CASCADE_RUN_STATUS_RUNNING',
        stepCount: 1,
        lastModifiedTime: '2026-12-04T01:00:00Z'
      }
    },
    steps: [
      { type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'CORTEX_STEP_STATUS_DONE' }
    ]
  };

  const monitor = new TaskEventMonitor({
    rpcTransport: {
      async call(method) {
        if (method === 'GetAllCascadeTrajectories') {
          return { trajectorySummaries: rpcState.summaries };
        }
        if (method === 'GetCascadeTrajectorySteps') {
          return { steps: rpcState.steps };
        }
        return {};
      }
    },
    notificationManager: mgr
  });

  assert.equal((await monitor.pollOnce()).length, 0);

  rpcState.summaries['sess-tg-01'].status = 'CASCADE_RUN_STATUS_IDLE';
  rpcState.summaries['sess-tg-01'].stepCount = 2;
  rpcState.summaries['sess-tg-01'].lastModifiedTime = '2026-12-04T01:05:00Z';
  rpcState.steps.push({
    type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
    status: 'CORTEX_STEP_STATUS_DONE',
    plannerResponse: { response: 'PRIVATE_CHAT_BODY_NEVER_SEND_TO_TELEGRAM' }
  });

  const events = await monitor.pollOnce();
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'turn_completed');

  // TaskEventMonitor 异步派发通知，等待 mock 服务收到请求
  for (let i = 0; i < 40 && mockTg.requests.length === 0; i++) {
    await new Promise((r) => setTimeout(r, 15));
  }
  assert.equal(mockTg.requests.length, 1);

  const req = mockTg.requests[0];
  assert.equal(req.method, 'POST');
  assert.equal(req.url, `/bot${botToken}/sendMessage`);
  assert.equal(req.json.chat_id, chatId);
  assert.equal(req.json.disable_notification, true);
  assert.match(req.json.text, /回合结束 \(turn_completed\)/);
  assert.match(req.json.text, /会话: 实现 Telegram 通知插件/);
  assert.match(req.json.text, /时间: \d{4}-\d{2}-\d{2}T/);
  assert.equal(req.json.text.includes('PRIVATE_CHAT_BODY_NEVER_SEND_TO_TELEGRAM'), false);

  // 发送测试通知走底座统一测试入口
  const testRes = await mgr.sendTest(`${manifest.id}:telegram`);
  assert.equal(testRes.ok, true);
  assert.equal(testRes.statusCode, 200);
  assert.equal(mockTg.requests.length, 2);
  assert.match(mockTg.requests[1].json.text, /测试通知 \(test\)/);

  // 确认 Bot Token 不出现在通知配置文件与脱敏状态中
  const cfgRaw = fs.readFileSync(path.join(stateDir, 'notifications.json'), 'utf8');
  assert.equal(cfgRaw.includes(botToken), false);

  const stateJson = JSON.stringify(mgr.getSanitizedState());
  assert.equal(stateJson.includes(botToken), false);

  // deactivate 注销通道
  await deactivate();
  assert.equal(mgr.listChannels().some((c) => c.id === `${manifest.id}:telegram`), false);
});

test('旧版通知配置迁移：已保存在 notifications.json/secrets 的 Bot 凭据自动迁入插件设置，清空后不回滚', async (t) => {
  const stateDir = makeTempDir(t, 'agy-tg-migrate-');
  const legacyToken = '555666777:LEGACY_MIGRATION_TOKEN_ABC123';
  const legacyChat = '987654321';

  fs.writeFileSync(path.join(stateDir, 'notifications.json'), JSON.stringify({
    enabled: true,
    subscribedEvents: ['turn_completed'],
    channels: {
      'community.telegram-notifier:telegram': {
        enabled: true,
        config: {
          chatId: legacyChat,
          disableNotification: true,
          allowedUserId: '10001'
        }
      }
    }
  }), 'utf8');
  fs.writeFileSync(path.join(stateDir, 'notifications-secrets.json'), JSON.stringify({
    channels: {
      'community.telegram-notifier:telegram': {
        botToken: legacyToken
      }
    }
  }), 'utf8');

  const manifest = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'agy-plugin.json'), 'utf8'));
  const trust = evaluateTrustPolicy(manifest, 'T1', []);
  const mgr = new NotificationManager({ stateDir });
  const settingsApi = createInMemorySettingsApi({ botToken: '', chatId: '', botEnabled: false, allowedUserId: '' });
  const storageMap = new Map();
  const storageStub = {
    readJson(name, fallback) {
      return { ok: true, data: storageMap.has(name) ? storageMap.get(name) : fallback };
    },
    writeJson(name, val) {
      storageMap.set(name, val);
      return { ok: true };
    }
  };

  const mockTg = await startMockTelegramServer(t);
  await activate({
    pluginId: manifest.id,
    manifest,
    permissions: trust.granted,
    settings: settingsApi,
    storage: storageStub,
    notifications: mgr.createScopedApi(manifest.id, { permissions: trust.granted }),
    net: { fetch: createScopedNetFetch(manifest.id, trust.granted, null, createLocalRedirectFetch(mockTg.origin)) }
  }, { retryDelayMs: 5 });
  t.after(() => deactivate());

  // 启动后自动迁入插件设置
  assert.equal(settingsApi.get().botToken, legacyToken);
  assert.equal(settingsApi.get().chatId, legacyChat);
  assert.equal(settingsApi.get().allowedUserId, '10001');

  const okRes = await mgr.sendTest(`${manifest.id}:telegram`);
  assert.equal(okRes.ok, true);

  // 用户在插件设置中主动清空 botToken 后，重启不会从旧版通知凭据中复活
  await settingsApi.update({ botToken: '' });
  await deactivate();

  await activate({
    pluginId: manifest.id,
    manifest,
    permissions: trust.granted,
    settings: settingsApi,
    storage: storageStub,
    notifications: mgr.createScopedApi(manifest.id, { permissions: trust.granted }),
    net: { fetch: createScopedNetFetch(manifest.id, trust.granted, null, createLocalRedirectFetch(mockTg.origin)) }
  }, { retryDelayMs: 5 });

  assert.equal(settingsApi.get().botToken, '');
  const failRes = await mgr.sendTest(`${manifest.id}:telegram`);
  assert.equal(failRes.ok, false);
  assert.match(failRes.error, /MISSING_CONFIG/);
});

test('安全性与失败重试：Bot Token 永不泄露到报错/日志/诊断页，4xx 不重试而 5xx 有限重试', async (t) => {
  const stateDir = makeTempDir(t, 'agy-tg-sec-');
  const botToken = '99887766:SECRET_ERR_TOKEN_LEAK_GUARD';
  const chatId = '55667788';

  // 1. 401 Unauthorized 不重试且不泄露 Token
  let attempts401 = 0;
  const mock401 = await startMockTelegramServer(t, (_entry, res) => {
    attempts401++;
    res.writeHead(401, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error_code: 401, description: `Unauthorized for bot${botToken}` }));
  });
  const res401 = await sendTelegramNotification(
    { type: 'turn_completed', title: '测试会话', timestamp: '2026-12-04T01:00:00Z' },
    { config: { botToken, chatId } },
    { fetch: createLocalRedirectFetch(mock401.origin), maxRetries: 2, retryDelayMs: 5 }
  );
  assert.equal(res401.ok, false);
  assert.equal(res401.statusCode, 401);
  assert.equal(attempts401, 1);
  assert.equal(res401.error.includes(botToken), false);
  assert.match(res401.error, /<REDACTED>/);

  // 2. 502 Bad Gateway 重试后成功
  let attempts502 = 0;
  const mock502 = await startMockTelegramServer(t, (_entry, res) => {
    attempts502++;
    if (attempts502 === 1) {
      res.writeHead(502, { 'content-type': 'text/plain' });
      res.end('bad gateway');
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  });
  const res502 = await sendTelegramNotification(
    { type: 'error', title: '构建失败', timestamp: '2026-12-04T01:00:00Z' },
    { config: { botToken, chatId } },
    { fetch: createLocalRedirectFetch(mock502.origin), maxRetries: 1, retryDelayMs: 5 }
  );
  assert.equal(res502.ok, true);
  assert.equal(attempts502, 2);

  // 3. 网络异常（message 中故意带入完整 URL + token，且 code 在 cause 上）不泄露 Token 且保留诊断码
  const resNetErr = await sendTelegramNotification(
    { type: 'turn_completed', title: '网络异常', timestamp: '2026-12-04T01:00:00Z' },
    { config: { botToken, chatId } },
    {
      maxRetries: 0,
      fetch: async (url) => {
        const err = new Error(`connect failed to ${url}`);
        err.cause = Object.assign(new Error('denied'), { code: 'ERR_ACCESS_DENIED' });
        throw err;
      }
    }
  );
  assert.equal(resNetErr.ok, false);
  assert.equal(resNetErr.error.includes(botToken), false);
  assert.match(resNetErr.error, /TELEGRAM_NETWORK_ERROR \(ERR_ACCESS_DENIED\)/);

  // 4. 权限拒绝：未授予 net:outbound:api.telegram.org 时 host.net.fetch 拦截且不重试
  let deniedAttempts = 0;
  const rawDeniedFetch = createScopedNetFetch('community.telegram-notifier', ['notifications:channel'], null, async () => ({ ok: true }));
  const resDenied = await sendTelegramNotification(
    { type: 'turn_completed', title: '无外网权限', timestamp: '2026-12-04T01:00:00Z' },
    { config: { botToken, chatId } },
    {
      maxRetries: 2,
      retryDelayMs: 5,
      fetch: (...args) => {
        deniedAttempts++;
        return rawDeniedFetch(...args);
      }
    }
  );
  assert.equal(resDenied.ok, false);
  assert.equal(deniedAttempts, 1);
  assert.match(resDenied.error, /NET_PERMISSION_DENIED/);
  assert.equal(resDenied.error.includes(botToken), false);

  // 5. 在真实 AgyDaddyDaemon + 诊断页 / doctor / 导出包中验证 Token 零明文
  const daemon = new AgyDaddyDaemon({
    stateDir,
    plugins: [
      {
        id: 'community.telegram-notifier',
        trustLevel: 'T1',
        enabled: true,
        installPath: PLUGIN_ROOT,
        grantedPermissions: ['notifications:channel', 'net:outbound:api.telegram.org', 'rpc:write', 'approvals:respond']
      }
    ],
    injector: new CdpInjector({ stateDir, discoverTargets: async () => [] })
  });

  try {
    const started = await daemon.start();
    assert.ok(started.port > 0);
    assert.ok(daemon.notificationManager.listChannels().some((c) => c.id === 'community.telegram-notifier:telegram'));

    const updRes = await daemon.updatePluginSettings('community.telegram-notifier', {
      botToken,
      chatId
    });
    assert.equal(updRes.ok, true);
    if (process.platform !== 'win32') {
      const settingsPath = path.join(stateDir, 'plugins-data', 'community.telegram-notifier', 'settings.json');
      const mode = fs.statSync(settingsPath).mode & 0o777;
      assert.equal(mode, 0o600);
    }

    await daemon.bridge.invokeHostRoute('/host/notifications/config', {
      enabled: true,
      channels: {
        'community.telegram-notifier:telegram': {
          enabled: true,
          config: { disableNotification: false }
        }
      }
    });

    // 记录一条包含敏感文本的故障日志，验证脱敏输出
    daemon.notificationManager._recordLog({
      at: new Date().toISOString(),
      channelId: 'community.telegram-notifier:telegram',
      displayName: 'Telegram Bot',
      eventType: 'test',
      sessionId: 'sess-diag',
      summary: `token=${botToken}`,
      ok: false,
      statusCode: 401,
      error: `https://api.telegram.org/bot${botToken}/sendMessage failed`,
      durationMs: 5,
      isTest: true
    });

    const diagHtml = await (await fetch(`http://127.0.0.1:${daemon.bridge.port}/diagnostics`)).text();
    const diagHealth = await (await fetch(`http://127.0.0.1:${daemon.bridge.port}/diagnostics/health`)).text();
    const doctorJson = JSON.stringify(await runDoctor({ stateDir, skipCdp: true, skipAntigravity: true }));
    const bundlePath = path.join(stateDir, 'diag-bundle.json');
    await exportDiagnosticBundle(bundlePath, { stateDir, skipCdp: true, skipAntigravity: true });
    const bundleText = fs.readFileSync(bundlePath, 'utf8');

    for (const [label, text] of [
      ['/diagnostics', diagHtml],
      ['/diagnostics/health', diagHealth],
      ['doctor', doctorJson],
      ['bundle', bundleText]
    ]) {
      assert.equal(text.includes(botToken), false, `${label} must not leak Bot Token`);
    }
  } finally {
    await daemon.stop();
  }
});

test('CLI / 安装器全链路：可通过注册表或本地路径安装、启用并运行在 T1 隔离 Worker', async (t) => {
  const root = makeTempDir(t, 'agy-tg-cli-');
  const stateDir = path.join(root, 'state');
  const pluginsDir = path.join(root, 'plugins');
  const regPath = path.resolve(PLUGIN_ROOT, '..', 'agy-daddy-registry', 'registry.json');

  // 验证通过短名 'telegram' 从内置注册表解析为 T1 与正确 subpath
  const parsedSource = parsePluginSource('telegram');
  assert.equal(parsedSource.trustLevel, 'T1');
  assert.equal(parsedSource.subpath, 'agy-daddy-plugin-telegram');

  // 验证官方市场目录（Discover 离线兜底）包含 community.telegram-notifier (T1)
  const marketSvc = new MarketplaceSourceService({ stateDir, workspaceRoot: root });
  const snap = marketSvc.getCatalogSnapshot();
  const catEntry = snap.catalog.find((p) => p.id === 'community.telegram-notifier');
  assert.ok(catEntry, 'community.telegram-notifier should appear in marketplace catalog');
  assert.equal(catEntry.trustLevel, 'T1');
  assert.equal(catEntry.shortName, 'telegram');

  // 未确认 rpc:write 时安装被 T1 策略要求确认，确认后可正常安装
  await assert.rejects(
    () => installPlugin(`local:${PLUGIN_ROOT}`, { stateDir, pluginsDir, registryPath: regPath, trustLevel: 'T1' }),
    (err) => err?.code === 'PERMISSION_CONFIRMATION_REQUIRED'
  );
  const installRes = await installPlugin(`local:${PLUGIN_ROOT}`, {
    stateDir,
    pluginsDir,
    registryPath: regPath,
    trustLevel: 'T1',
    grantedPermissions: ['rpc:write', 'approvals:respond']
  });
  assert.equal(installRes.ok, true);
  assert.equal(installRes.plugin.id, 'community.telegram-notifier');
  assert.equal(installRes.plugin.trustLevel, 'T1');
  assert.equal(installRes.plugin.nodeIsolation, 'worker');
  assert.equal(installRes.plugin.enabled, true);

  disablePlugin('community.telegram-notifier', { stateDir });
  assert.equal(listInstalledPlugins({ stateDir }).find((p) => p.id === 'community.telegram-notifier').enabled, false);

  enablePlugin('community.telegram-notifier', { stateDir });
  assert.equal(listInstalledPlugins({ stateDir }).find((p) => p.id === 'community.telegram-notifier').enabled, true);

  // 通过 host CLI 子进程验证 plugin list 输出
  const cliBin = path.join(HOST_ROOT, 'bin', 'agy-daddy.js');
  const cliOut = execFileSync(process.execPath, [cliBin, 'plugin', 'list'], {
    env: {
      ...process.env,
      AGY_DADDY_STATE_DIR: stateDir,
      AGY_DADDY_TEST_MODE: '1'
    },
    encoding: 'utf8'
  });
  const parsed = JSON.parse(cliOut);
  assert.equal(parsed.ok, true);
  assert.ok(parsed.plugins.some((p) => p.id === 'community.telegram-notifier' && p.trustLevel === 'T1' && p.enabled === true));

  // 验证 formatTelegramMessage 对缺失字段的兜底格式
  const formatted = formatTelegramMessage({ type: 'waiting_approval', sessionId: 'abcdef123456' });
  assert.match(formatted, /等待审批 \(waiting_approval\)/);
  assert.match(formatted, /会话: 会话 abcdef12/);
});

test('rpc-bridge: GetAllCascadeTrajectories 返回空对象时回退到 ListConversations', async () => {
  const { createRpcBridge } = require('../src/rpc-bridge');
  const calls = [];
  const bridge = createRpcBridge({
    call: async (method) => {
      calls.push(method);
      if (method === 'GetAllCascadeTrajectories') {
        return {};
      }
      if (method === 'product.v1.ConversationService/ListConversations') {
        return {
          conversations: [
            {
              id: 'conv-hub-1',
              annotations: { title: 'Hub Telegram Test' },
              state: { runState: 'RUN_STATE_RUNNING', stepCount: 3, updateTime: '2026-12-17T03:00:00Z' }
            }
          ]
        };
      }
      if (method === 'GetCascadeTrajectorySteps') {
        return { steps: [{ type: 'CORTEX_STEP_TYPE_USER_INPUT' }] };
      }
      return {};
    }
  });

  const sessions = await bridge.listSessions(5);
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].id, 'conv-hub-1');
  assert.equal(sessions[0].title, 'Hub Telegram Test');
  assert.equal(sessions[0].status, 'running');

  const state = await bridge.getSessionState('conv-hub-1');
  assert.equal(state.exists, true);
  assert.equal(state.title, 'Hub Telegram Test');
  assert.equal(state.status, 'running');
  assert.equal(state.stepCount, 3);
  assert.ok(calls.includes('product.v1.ConversationService/ListConversations'));
});

test('rpc-bridge: GetAllCascadeTrajectories 返回 1 条活跃会话 + ListConversations 多页并集，getSessionState 优先 GetConversation', async () => {
  const { createRpcBridge } = require('../src/rpc-bridge');
  const calls = [];
  let directHitEnabled = true;

  const bridge = createRpcBridge({
    call: async (method, body = {}) => {
      calls.push({ method, body });
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            'conv-active': {
              summary: 'Active Trajectory',
              status: 'CASCADE_RUN_STATUS_RUNNING',
              stepCount: 7,
              lastModifiedTime: '2026-12-17T01:00:00Z'
            }
          }
        };
      }
      if (method === 'product.v1.ConversationService/ListConversations') {
        if (!body.pageToken) {
          return {
            conversations: [
              {
                id: 'conv-p1',
                annotations: { title: 'Page 1 Newest' },
                state: { runState: 'RUN_STATE_IDLE', stepCount: 2, updateTime: '2026-12-17T03:00:00Z' }
              },
              {
                id: 'conv-active',
                annotations: { title: 'Stale Active Title' },
                state: { runState: 'RUN_STATE_IDLE', stepCount: 4, updateTime: '2026-12-16T23:00:00Z' }
              }
            ],
            nextPageToken: 'tok-p2'
          };
        }
        if (body.pageToken === 'tok-p2') {
          return {
            conversations: [
              {
                id: 'conv-p2',
                annotations: { title: 'Page 2 Middle' },
                state: { runState: 'RUN_STATE_IDLE', stepCount: 5, updateTime: '2026-12-17T02:00:00Z' }
              },
              {
                id: 'conv-p1',
                annotations: { title: 'Duplicate Page 1' },
                state: { runState: 'RUN_STATE_IDLE', stepCount: 2, updateTime: '2026-12-17T03:00:00Z' }
              }
            ]
          };
        }
        return { conversations: [] };
      }
      if (method === 'product.v1.ConversationService/GetConversation') {
        if (directHitEnabled && body.conversationId === 'conv-ancient-999') {
          return {
            id: 'conv-ancient-999',
            annotations: { title: 'Ancient Session' },
            state: { runState: 'RUN_STATE_IDLE', stepCount: 12, updateTime: '2026-10-01T00:00:00Z' }
          };
        }
        return {};
      }
      if (method === 'GetCascadeTrajectorySteps') {
        return { steps: [] };
      }
      return {};
    }
  });

  // 1. GetAllCascadeTrajectories 非空（1 条）时仍分页拉取 ListConversations 并取并集
  const sessions = await bridge.listSessions(10);
  assert.deepEqual(sessions.map((s) => s.id), ['conv-p1', 'conv-p2', 'conv-active']);
  const active = sessions.find((s) => s.id === 'conv-active');
  assert.equal(active.status, 'running');
  assert.equal(active.stepCount, 7);
  assert.equal(active.title, 'Active Trajectory');

  // 2. getSessionState 优先用 GetConversation 精确命中深页旧会话，不触发 ListConversations
  calls.length = 0;
  const ancient = await bridge.getSessionState('conv-ancient-999');
  assert.equal(ancient.exists, true);
  assert.equal(ancient.title, 'Ancient Session');
  assert.equal(ancient.stepCount, 12);
  assert.ok(calls.some((c) => c.method === 'product.v1.ConversationService/GetConversation' && c.body.conversationId === 'conv-ancient-999'));
  assert.equal(calls.some((c) => c.method === 'product.v1.ConversationService/ListConversations'), false);

  // 3. GetConversation 未命中时回退分页 ListConversations 定位第 2 页会话
  calls.length = 0;
  directHitEnabled = false;
  const page2State = await bridge.getSessionState('conv-p2');
  assert.equal(page2State.exists, true);
  assert.equal(page2State.title, 'Page 2 Middle');
  assert.equal(page2State.stepCount, 5);
  assert.equal(
    calls.filter((c) => c.method === 'product.v1.ConversationService/ListConversations').length,
    2
  );
});
