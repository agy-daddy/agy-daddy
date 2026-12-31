'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const PLUGIN_ROOT = path.resolve(__dirname, '..');
const HOST_ROOT = process.env.AGY_DADDY_HOST_DIR
  ? path.resolve(process.env.AGY_DADDY_HOST_DIR)
  : path.resolve(PLUGIN_ROOT, '..', 'agy-daddy-host');

const { evaluateTrustPolicy } = require(path.join(HOST_ROOT, 'src', 'contracts', 'manifest-validator'));
const { createScopedNetFetch } = require(path.join(HOST_ROOT, 'src', 'core', 'plugin-worker'));
const { NotificationManager } = require(path.join(HOST_ROOT, 'src', 'core', 'notification-manager'));
const { PluginDataStore } = require(path.join(HOST_ROOT, 'src', 'core', 'storage'));
const { createScopedRpcClient } = require(path.join(HOST_ROOT, 'src', 'core', 'rpc'));

const {
  TELEGRAM_API_ORIGIN,
  splitTelegramMessage,
  activate,
  deactivate,
  getActiveRunner
} = require('../src/node');
const { resolveSafeOutboxFile } = require('../src/security');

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

function makeTempDir(t, prefix = 'agy-tg-bot-e2e-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function waitUntil(fn, timeoutMs = 4000, intervalMs = 15) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return null;
}

function createMockTelegramServer(t, { botToken, draftSupported = true } = {}) {
  const updateQueue = [];
  const sentRequests = [];
  const files = new Map();
  let nextMsgId = 100;
  let multipartCount = 0;

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const buf = Buffer.concat(chunks);
      const urlPath = req.url || '';

      if (urlPath.startsWith(`/file/bot${botToken}/`)) {
        const fp = urlPath.slice(`/file/bot${botToken}/`.length);
        const fileBuf = files.get(fp);
        if (!fileBuf) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        res.writeHead(200, {
          'content-type': 'application/octet-stream',
          'content-length': String(fileBuf.length)
        });
        res.end(fileBuf);
        return;
      }

      const method = urlPath.split('/').pop()?.split('?')[0] || '';
      const contentType = String(req.headers['content-type'] || '');
      let json = null;
      if (contentType.includes('application/json')) {
        try { json = JSON.parse(buf.toString('utf8')); } catch {}
      }

      const record = {
        method,
        url: urlPath,
        contentType,
        json,
        rawText: contentType.includes('multipart/form-data') ? buf.toString('latin1') : buf.toString('utf8')
      };

      if (method === 'getUpdates') {
        const updates = updateQueue.splice(0, updateQueue.length);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, result: updates }));
        return;
      }

      sentRequests.push(record);

      if (method === 'sendMessageDraft' && !draftSupported) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error_code: 400, description: 'Bad Request: method not supported' }));
        return;
      }

      if (method === 'getFile') {
        const fid = json?.file_id;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, result: { file_id: fid, file_path: `files/${fid}` } }));
        return;
      }

      if (method === 'sendPhoto' || method === 'sendDocument') {
        multipartCount++;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, result: { message_id: ++nextMsgId } }));
        return;
      }

      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, result: { message_id: ++nextMsgId } }));
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      t.after(() => new Promise((done) => server.close(done)));
      resolve({
        origin: `http://127.0.0.1:${addr.port}`,
        sentRequests,
        pushUpdate(u) { updateQueue.push(u); },
        setFile(fileId, contentBuf) { files.set(`files/${fileId}`, contentBuf); },
        getMultipartCount: () => multipartCount,
        fetchRedirect: async (urlStr, init) => {
          const parsed = new URL(String(urlStr));
          assert.equal(parsed.origin, TELEGRAM_API_ORIGIN);
          return globalThis.fetch(`${`http://127.0.0.1:${addr.port}`}${parsed.pathname}${parsed.search}`, init);
        }
      });
    });
  });
}

test('Mock Telegram Bot API E2E：配对、鉴权、流式降级、分段、排队、/stop、会话切换、媒体双向与审批按钮', async (t) => {
  const stateDir = makeTempDir(t, 'agy-tg-full-');
  const pluginDataDir = path.join(stateDir, 'plugin-data');
  const workspaceDir = path.join(stateDir, 'workspace');
  fs.mkdirSync(pluginDataDir, { recursive: true });
  fs.mkdirSync(workspaceDir, { recursive: true });

  const botToken = '123456789:FULL_E2E_TOKEN_SECRET_XYZ';
  const mockTg = await createMockTelegramServer(t, { botToken, draftSupported: false });

  const manifest = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'agy-plugin.json'), 'utf8'));
  const trust = evaluateTrustPolicy(manifest, 'T1', ['rpc:write']);
  const mgr = new NotificationManager({ stateDir });
  const storage = new PluginDataStore(manifest.id, { dir: pluginDataDir });

  const rpcCalls = [];
  const rpcState = {
    nextCascadeSeq: 2,
    summaries: {
      'sess-001': {
        summary: '初始会话',
        status: 'CASCADE_RUN_STATUS_IDLE',
        stepCount: 1,
        lastModifiedTime: '2026-12-07T01:00:00Z'
      }
    },
    stepsBySession: {
      'sess-001': [{ type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'CORTEX_STEP_STATUS_DONE' }]
    },
    turnGenBySession: {}
  };

  // Create an allowed outbox image in workspaceDir
  const outImgPath = path.join(workspaceDir, 'chart.png');
  fs.writeFileSync(outImgPath, Buffer.from('PNG_FAKE_BYTES'));
  // Create a forbidden .env file and a symlink escaping workspace
  const envFile = path.join(workspaceDir, '.env');
  fs.writeFileSync(envFile, 'SECRET=123');
  const outsideFile = path.join(os.tmpdir(), `agy-outside-${Date.now()}.txt`);
  fs.writeFileSync(outsideFile, 'OUTSIDE_SECRET');
  t.after(() => { try { fs.unlinkSync(outsideFile); } catch {} });
  const escapeLink = path.join(workspaceDir, 'escape-link.txt');
  fs.symlinkSync(outsideFile, escapeLink);

  const rpcTransport = {
    async call(method, body = {}) {
      rpcCalls.push({ method, body });
      if (method === 'GetAllCascadeTrajectories') {
        return { trajectorySummaries: rpcState.summaries };
      }
      if (method === 'GetCascadeTrajectorySteps') {
        return { steps: rpcState.stepsBySession[body.cascadeId] || [] };
      }
      if (method === 'StartCascade') {
        const id = `sess-00${rpcState.nextCascadeSeq++}`;
        rpcState.summaries[id] = {
          summary: '新建会话',
          status: 'CASCADE_RUN_STATUS_IDLE',
          stepCount: 0,
          lastModifiedTime: new Date().toISOString()
        };
        rpcState.stepsBySession[id] = [];
        return { cascadeId: id };
      }
      if (method === 'SendUserCascadeMessage') {
        const cid = body.cascadeId;
        const steps = rpcState.stepsBySession[cid] || [];
        const turnGen = (rpcState.turnGenBySession[cid] = (rpcState.turnGenBySession[cid] || 0) + 1);
        steps.push({ type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'CORTEX_STEP_STATUS_DONE' });
        rpcState.summaries[cid].status = 'CASCADE_RUN_STATUS_RUNNING';
        rpcState.summaries[cid].stepCount = steps.length;
        const txt = body.items?.[0]?.text || '';

        if (txt.includes('long-reply')) {
          setTimeout(() => {
            if (rpcState.turnGenBySession[cid] !== turnGen) return;
            const longText = `${'段落内容A '.repeat(350)}\n\n${'段落内容B '.repeat(350)}`;
            steps.push({
              type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
              status: 'CORTEX_STEP_STATUS_DONE',
              plannerResponse: { response: longText }
            });
            rpcState.summaries[cid].status = 'CASCADE_RUN_STATUS_IDLE';
            rpcState.summaries[cid].stepCount = steps.length;
          }, 40);
        } else if (txt.includes('need-approval')) {
          setTimeout(() => {
            if (rpcState.turnGenBySession[cid] !== turnGen) return;
            steps.push({
              type: 'CORTEX_STEP_TYPE_RUN_COMMAND',
              status: 'CORTEX_STEP_STATUS_PENDING',
              stepIndex: steps.length,
              requestedInteraction: {
                runCommand: { proposedCommandLine: 'ls -la' }
              }
            });
            rpcState.summaries[cid].status = 'CASCADE_RUN_STATUS_WAITING';
            rpcState.summaries[cid].stepCount = steps.length;
          }, 30);
        } else if (txt.includes('slow-turn')) {
          // Stay running until /stop or manual completion
          setTimeout(() => {
            if (rpcState.turnGenBySession[cid] !== turnGen) return;
            if (rpcState.summaries[cid].status === 'CASCADE_RUN_STATUS_RUNNING') {
              steps.push({
                type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
                status: 'CORTEX_STEP_STATUS_DONE',
                plannerResponse: { response: '慢回合完成' }
              });
              rpcState.summaries[cid].status = 'CASCADE_RUN_STATUS_IDLE';
              rpcState.summaries[cid].stepCount = steps.length;
            }
          }, 180);
        } else {
          const respStep = {
            type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
            status: 'CORTEX_STEP_STATUS_DONE',
            plannerResponse: { response: '第一段流式' }
          };
          setTimeout(() => {
            if (rpcState.turnGenBySession[cid] !== turnGen) return;
            steps.push(respStep);
          }, 25);
          setTimeout(() => {
            if (rpcState.turnGenBySession[cid] !== turnGen) return;
            respStep.plannerResponse.response = `收到回复！\n[[telegram-attach: ${outImgPath}]]`;
            rpcState.summaries[cid].status = 'CASCADE_RUN_STATUS_IDLE';
            rpcState.summaries[cid].stepCount = steps.length;
          }, 80);
        }
        return {};
      }
      if (method === 'CancelCascadeInvocation') {
        const cid = body.cascadeId;
        rpcState.turnGenBySession[cid] = (rpcState.turnGenBySession[cid] || 0) + 1;
        if (rpcState.summaries[cid]) {
          rpcState.summaries[cid].status = 'CASCADE_RUN_STATUS_CANCELLED';
        }
        return {};
      }
      if (method === 'HandleCascadeUserInteraction') {
        const cid = body.cascadeId;
        const steps = rpcState.stepsBySession[cid] || [];
        const step = steps[body.interaction.stepIndex];
        if (step) {
          step.status = 'CORTEX_STEP_STATUS_DONE';
          step.completedInteractions = [body.interaction];
        }
        steps.push({
          type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
          status: 'CORTEX_STEP_STATUS_DONE',
          plannerResponse: { response: '审批后已执行完毕' }
        });
        rpcState.summaries[cid].status = 'CASCADE_RUN_STATUS_IDLE';
        rpcState.summaries[cid].stepCount = steps.length;
        return {};
      }
      return {};
    }
  };

  const scopedFetch = createScopedNetFetch(manifest.id, trust.granted, null, mockTg.fetchRedirect);
  const settingsApi = createInMemorySettingsApi({
    botToken: '',
    chatId: '',
    botEnabled: false,
    allowedChatId: '',
    allowedUserId: '',
    outboundFileAttachEnabled: true,
    allowedOutboxDirs: ''
  });
  const hostStub = {
    pluginId: manifest.id,
    manifest,
    permissions: trust.granted,
    settings: settingsApi,
    storage,
    rpc: createScopedRpcClient(manifest.id, trust.granted, rpcTransport),
    notifications: mgr.createScopedApi(manifest.id, { permissions: trust.granted }),
    net: { fetch: scopedFetch }
  };

  await activate(hostStub, {
    pollTimeoutSec: 0,
    streamThrottleMs: 30,
    mediaGroupDebounceMs: 40,
    backoffBaseMs: 20,
    skipStartupDrain: true
  });
  t.after(() => deactivate());

  // 1. 通过插件设置启用双向 Bot（实时触发 settings.onChange 启动长轮询），通知通道独立控制开关
  mgr.updateConfig({
    enabled: true,
    channels: {
      [`${manifest.id}:telegram`]: {
        enabled: true,
        config: { disableNotification: false }
      }
    }
  });
  await settingsApi.update({
    botToken,
    chatId: '999000111',
    botEnabled: true,
    allowPairing: true,
    allowedOutboxDirs: workspaceDir
  });

  // 注：配置里未填 allowedChatId，但填了 chatId 时会复用 chatId 作为白名单；
  // 为测试首次 /start 配对，我们先清空 chatId（或用未配置 allowedChatId 的方式）
  await settingsApi.update({ chatId: '' });

  await waitUntil(() => getActiveRunner()?.getStatus().running === true);

  // 2. 非白名单用户在未配对前发普通消息（非 /start）被静默忽略
  mockTg.pushUpdate({
    update_id: 1,
    message: { message_id: 1, chat: { id: 777777, type: 'private' }, from: { id: 777777 }, text: 'unauthorized hi' }
  });
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(rpcCalls.filter((c) => c.method === 'SendUserCascadeMessage').length, 0);

  // 3. 白名单用户首次私聊 /start 配对成功
  mockTg.pushUpdate({
    update_id: 2,
    message: { message_id: 2, chat: { id: 10001, type: 'private' }, from: { id: 10001 }, text: '/start' }
  });
  const pairedOk = await waitUntil(() => mockTg.sentRequests.some((r) => r.method === 'sendMessage' && /配对成功/.test(r.json?.text || '')));
  assert.ok(pairedOk);
  assert.equal(getActiveRunner().getStatus().pairedChatId, '10001');

  // 4. 非白名单用户在已配对后发消息或点回调均被忽略
  const rpcCountBefore = rpcCalls.length;
  mockTg.pushUpdate({
    update_id: 3,
    message: { message_id: 3, chat: { id: 88888, type: 'private' }, from: { id: 88888 }, text: '/sessions' }
  });
  mockTg.pushUpdate({
    update_id: 4,
    callback_query: { id: 'cq-unauth', from: { id: 88888 }, message: { chat: { id: 88888, type: 'private' } }, data: 'approve:ap_1' }
  });
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(rpcCalls.length, rpcCountBefore);

  // 5. 会话管理命令：/sessions, /new, /use, /status
  mockTg.pushUpdate({
    update_id: 5,
    message: { message_id: 5, chat: { id: 10001, type: 'private' }, from: { id: 10001 }, text: '/sessions' }
  });
  assert.ok(await waitUntil(() => mockTg.sentRequests.some((r) => /初始会话/.test(r.json?.text || ''))));

  mockTg.pushUpdate({
    update_id: 6,
    message: { message_id: 6, chat: { id: 10001, type: 'private' }, from: { id: 10001 }, text: '/new 测试新会话' }
  });
  assert.ok(await waitUntil(() => getActiveRunner().getStatus().boundSessionId === 'sess-002'));

  mockTg.pushUpdate({
    update_id: 7,
    message: { message_id: 7, chat: { id: 10001, type: 'private' }, from: { id: 10001 }, text: '/use sess-001' }
  });
  assert.ok(await waitUntil(() => getActiveRunner().getStatus().boundSessionId === 'sess-001'));

  mockTg.pushUpdate({
    update_id: 8,
    message: { message_id: 8, chat: { id: 10001, type: 'private' }, from: { id: 10001 }, text: '/status' }
  });
  assert.ok(await waitUntil(() => mockTg.sentRequests.some((r) => /当前绑定会话/.test(r.json?.text || ''))));

  // 6. 双向文本 + sendMessageDraft 降级 editMessageText + [[telegram-attach]] 出站图片
  mockTg.pushUpdate({
    update_id: 9,
    message: { message_id: 9, chat: { id: 10001, type: 'private' }, from: { id: 10001 }, text: 'hello agy' }
  });
  assert.ok(await waitUntil(() => mockTg.sentRequests.some((r) => r.method === 'sendMessageDraft')));
  assert.ok(await waitUntil(() => mockTg.sentRequests.some((r) => r.method === 'editMessageText' && /收到回复/.test(r.json?.text || ''))));
  assert.ok(await waitUntil(() => mockTg.sentRequests.some((r) => r.method === 'sendPhoto')));

  // 7. >4096 字符分段发送
  const reqCountBeforeLong = mockTg.sentRequests.length;
  mockTg.pushUpdate({
    update_id: 10,
    message: { message_id: 10, chat: { id: 10001, type: 'private' }, from: { id: 10001 }, text: 'long-reply' }
  });
  assert.ok(await waitUntil(() => {
    const after = mockTg.sentRequests.slice(reqCountBeforeLong);
    return after.filter((r) => r.method === 'sendMessage' && /段落内容B/.test(r.json?.text || '')).length >= 1;
  }));

  // 8. 入站图片 + media_group_id 合并下载至 pluginDataDir
  mockTg.setFile('photo_1', Buffer.from('FAKE_JPG_1'));
  mockTg.setFile('photo_2', Buffer.from('FAKE_JPG_2'));
  mockTg.pushUpdate({
    update_id: 11,
    message: {
      message_id: 11,
      chat: { id: 10001, type: 'private' },
      from: { id: 10001 },
      media_group_id: 'mg-1',
      caption: '两张图',
      photo: [{ file_id: 'photo_1', width: 100, height: 100 }]
    }
  });
  mockTg.pushUpdate({
    update_id: 12,
    message: {
      message_id: 12,
      chat: { id: 10001, type: 'private' },
      from: { id: 10001 },
      media_group_id: 'mg-1',
      photo: [{ file_id: 'photo_2', width: 100, height: 100 }]
    }
  });
  const mediaRpc = await waitUntil(() => rpcCalls.find((c) => c.method === 'SendUserCascadeMessage' && Array.isArray(c.body.images) && c.body.images.length === 2));
  assert.ok(mediaRpc);
  assert.equal(fs.existsSync(path.join(pluginDataDir, 'inbound')), true);
  assert.ok(await waitUntil(() => rpcState.summaries['sess-001'].status === 'CASCADE_RUN_STATUS_IDLE'));

  // 9. 运行中排队 + /stop 中断
  mockTg.pushUpdate({
    update_id: 13,
    message: { message_id: 13, chat: { id: 10001, type: 'private' }, from: { id: 10001 }, text: 'slow-turn' }
  });
  await waitUntil(() => rpcState.summaries['sess-001'].status === 'CASCADE_RUN_STATUS_RUNNING');
  mockTg.pushUpdate({
    update_id: 14,
    message: { message_id: 14, chat: { id: 10001, type: 'private' }, from: { id: 10001 }, text: 'queued-msg-1' }
  });
  assert.ok(await waitUntil(() => mockTg.sentRequests.some((r) => /已加入排队/.test(r.json?.text || ''))));
  mockTg.pushUpdate({
    update_id: 15,
    message: { message_id: 15, chat: { id: 10001, type: 'private' }, from: { id: 10001 }, text: '/stop' }
  });
  assert.ok(await waitUntil(() => rpcCalls.some((c) => c.method === 'CancelCascadeInvocation')));
  assert.ok(await waitUntil(() => mockTg.sentRequests.some((r) => /已中断会话/.test(r.json?.text || ''))));

  // 10. 工具审批内联按钮 + 回调 + 防重放
  mockTg.pushUpdate({
    update_id: 16,
    message: { message_id: 16, chat: { id: 10001, type: 'private' }, from: { id: 10001 }, text: 'need-approval' }
  });
  const approvalMsg = await waitUntil(() => mockTg.sentRequests.find((r) => r.method === 'sendMessage' && r.json?.reply_markup?.inline_keyboard));
  assert.ok(approvalMsg);
  const approveCbData = approvalMsg.json.reply_markup.inline_keyboard[0][0].callback_data;
  const approvalMsgId = 999;

  mockTg.pushUpdate({
    update_id: 17,
    callback_query: {
      id: 'cq-approve-1',
      from: { id: 10001 },
      message: { message_id: approvalMsgId, chat: { id: 10001, type: 'private' }, text: approvalMsg.json.text },
      data: approveCbData
    }
  });
  assert.ok(await waitUntil(() => rpcCalls.some((c) => c.method === 'HandleCascadeUserInteraction')));
  assert.ok(await waitUntil(() => mockTg.sentRequests.some((r) => r.method === 'answerCallbackQuery' && r.json?.callback_query_id === 'cq-approve-1')));
  assert.ok(await waitUntil(() => mockTg.sentRequests.some((r) => /审批后已执行完毕/.test(r.json?.text || ''))));

  // 重复点击被拒绝
  mockTg.pushUpdate({
    update_id: 18,
    callback_query: {
      id: 'cq-approve-dup',
      from: { id: 10001 },
      message: { message_id: approvalMsgId, chat: { id: 10001, type: 'private' }, text: approvalMsg.json.text },
      data: approveCbData
    }
  });
  assert.ok(await waitUntil(() => mockTg.sentRequests.some((r) => r.method === 'answerCallbackQuery' && r.json?.callback_query_id === 'cq-approve-dup' && /已处理或已失效/.test(r.json?.text || ''))));

  // 11. /get 越权路径拦截验证
  mockTg.pushUpdate({
    update_id: 19,
    message: { message_id: 19, chat: { id: 10001, type: 'private' }, from: { id: 10001 }, text: `/get ${envFile}` }
  });
  assert.ok(await waitUntil(() => mockTg.sentRequests.some((r) => /无法读取文件/.test(r.json?.text || ''))));

  const escapeRes = resolveSafeOutboxFile(escapeLink, { allowedRoots: [workspaceDir] });
  assert.equal(escapeRes.ok, false);
  const traversalRes = resolveSafeOutboxFile('../etc/passwd', { allowedRoots: [workspaceDir] });
  assert.equal(traversalRes.ok, false);
  const sshRes = resolveSafeOutboxFile(path.join(os.homedir(), '.ssh', 'id_rsa'), { allowedRoots: [workspaceDir] });
  assert.equal(sshRes.ok, false);

  // 插件目录内 settings.json 与状态文件禁止经 /get 或附件回传泄露
  const pluginSettingsFile = path.join(pluginDataDir, 'settings.json');
  fs.writeFileSync(pluginSettingsFile, JSON.stringify({ botToken }), 'utf8');
  const settingsLeakRes = resolveSafeOutboxFile(pluginSettingsFile, {
    allowedRoots: [pluginDataDir],
    forbiddenPaths: [pluginSettingsFile]
  });
  assert.equal(settingsLeakRes.ok, false);
  assert.equal(settingsLeakRes.errorCode, 'FORBIDDEN_PATH');

  // 12. allowAnyOutboxDir：默认拦截白名单外目录；开启后允许读取任意普通文件，但仍硬拦截敏感文件/系统路径/宿主配置
  const blockedOutsideRes = resolveSafeOutboxFile(outsideFile, { allowedRoots: [workspaceDir] });
  assert.equal(blockedOutsideRes.ok, false);
  assert.equal(blockedOutsideRes.errorCode, 'PATH_OUTSIDE_ALLOWED_ROOTS');

  const anyDirOkRes = resolveSafeOutboxFile(outsideFile, { allowedRoots: [], allowAnyDir: true });
  assert.equal(anyDirOkRes.ok, true);
  assert.equal(anyDirOkRes.filename, path.basename(outsideFile));

  const anyDirEnvRes = resolveSafeOutboxFile(envFile, { allowedRoots: [], allowAnyDir: true });
  assert.equal(anyDirEnvRes.ok, false);
  assert.equal(anyDirEnvRes.errorCode, 'FORBIDDEN_PATH');

  const anyDirSettingsRes = resolveSafeOutboxFile(pluginSettingsFile, {
    allowedRoots: [],
    allowAnyDir: true,
    forbiddenPaths: [pluginSettingsFile]
  });
  assert.equal(anyDirSettingsRes.ok, false);
  assert.equal(anyDirSettingsRes.errorCode, 'FORBIDDEN_PATH');

  const fakePluginsDataSettings = path.join(stateDir, 'plugins-data', 'agy-daddy.remote', 'settings.json');
  fs.mkdirSync(path.dirname(fakePluginsDataSettings), { recursive: true });
  fs.writeFileSync(fakePluginsDataSettings, '{"accessPin":"1234"}', 'utf8');
  const anyDirOtherPluginSettingsRes = resolveSafeOutboxFile(fakePluginsDataSettings, { allowedRoots: [], allowAnyDir: true });
  assert.equal(anyDirOtherPluginSettingsRes.ok, false);
  assert.equal(anyDirOtherPluginSettingsRes.errorCode, 'FORBIDDEN_PATH');

  const fakeHostSettings = path.join(stateDir, 'host-settings.json');
  fs.writeFileSync(fakeHostSettings, '{"githubToken":"ghp_secret"}', 'utf8');
  const anyDirHostSettingsRes = resolveSafeOutboxFile(fakeHostSettings, { allowedRoots: [], allowAnyDir: true });
  assert.equal(anyDirHostSettingsRes.ok, false);
  assert.equal(anyDirHostSettingsRes.errorCode, 'FORBIDDEN_PATH');

  // 运行时开启 allowAnyOutboxDir 后，/get 可直接回传工作区外的普通文件
  const docCountBefore = mockTg.sentRequests.filter((r) => r.method === 'sendDocument').length;
  await settingsApi.update({ allowAnyOutboxDir: true });
  mockTg.pushUpdate({
    update_id: 20,
    message: { message_id: 20, chat: { id: 10001, type: 'private' }, from: { id: 10001 }, text: `/get ${outsideFile}` }
  });
  assert.ok(await waitUntil(() => mockTg.sentRequests.filter((r) => r.method === 'sendDocument').length > docCountBefore));
});

test('T1 权限门禁与分段器：未授予 rpc:write 时宿主拦截并提示，>4096 代码块分段平衡闭合', async (t) => {
  const stateDir = makeTempDir(t, 'agy-tg-perm-');
  const botToken = '123456789:PERM_CHECK_TOKEN_ABC';
  const mockTg = await createMockTelegramServer(t, { botToken });
  const manifest = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'agy-plugin.json'), 'utf8'));

  // 不授予 rpc:write（模拟 T1 默认未确认）
  const trustDefault = evaluateTrustPolicy(manifest, 'T1', []);
  assert.equal(trustDefault.granted.includes('rpc:write'), false);

  const mgr = new NotificationManager({ stateDir });
  const settingsApi = createInMemorySettingsApi({ botToken: '', chatId: '', botEnabled: false });
  const hostStub = {
    pluginId: manifest.id,
    manifest,
    permissions: trustDefault.granted,
    settings: settingsApi,
    storage: new PluginDataStore(manifest.id, { dir: path.join(stateDir, 'pdata') }),
    rpc: createScopedRpcClient(manifest.id, trustDefault.granted, { call: async () => ({}) }),
    notifications: mgr.createScopedApi(manifest.id, { permissions: trustDefault.granted }),
    net: { fetch: createScopedNetFetch(manifest.id, trustDefault.granted, null, mockTg.fetchRedirect) }
  };

  await activate(hostStub, { pollTimeoutSec: 0, skipStartupDrain: true });
  t.after(() => deactivate());

  await settingsApi.update({ botToken, chatId: '10001', botEnabled: true });

  await waitUntil(() => getActiveRunner()?.getStatus().running === true);
  mockTg.pushUpdate({
    update_id: 1,
    message: { message_id: 1, chat: { id: 10001, type: 'private' }, from: { id: 10001 }, text: '/new' }
  });
  const permMsg = await waitUntil(() => mockTg.sentRequests.find((r) => r.method === 'sendMessage' && /rpc:write/.test(r.json?.text || '')));
  assert.ok(permMsg);

  // 验证代码块分段平衡
  const codeBlock = `\`\`\`js\n${'const x = 1;\n'.repeat(450)}\`\`\``;
  const parts = splitTelegramMessage(codeBlock, 4096);
  assert.ok(parts.length >= 2);
  for (const p of parts) {
    assert.ok(p.length <= 4096);
    const fenceCount = (p.match(/```/g) || []).length;
    assert.equal(fenceCount % 2, 0);
  }
});
