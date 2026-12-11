'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { sendTelegramNotification } = require('../src/node');
const { createBotRunner } = require('../src/bot-runner');
const {
  isCriticalApproval,
  formatShortWorktreePath,
  renderApprovalCard,
  createApprovalManager
} = require('../src/approval-handler');

function startMockTg(t) {
  const requests = [];
  let msgSeq = 100;
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks).toString('utf8');
    const url = new URL(req.url, 'http://127.0.0.1');
    const method = url.pathname.split('/').pop();
    let json = null;
    try { json = JSON.parse(body); } catch {}

    if (method === 'getUpdates') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, result: [] }));
      requests.push({ method, json });
      return;
    }
    if (method === 'sendMessage') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, result: { message_id: ++msgSeq } }));
      requests.push({ method, json });
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, result: true }));
    requests.push({ method, json });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const origin = `http://127.0.0.1:${addr.port}`;
      const fetchImpl = (inputUrl, init) => {
        const rewritten = String(inputUrl).replace('https://api.telegram.org', origin);
        return globalThis.fetch(rewritten, init);
      };
      t.after(() => server.close());
      resolve({ requests, fetchImpl });
    });
  });
}

async function waitUntil(fn, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const v = fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 15));
  }
  return null;
}

test('isCriticalApproval 判定口径覆盖极高危与普通高危动作', () => {
  // 普通高危（一键批准）
  assert.equal(isCriticalApproval({
    actionType: 'git.push',
    riskLevel: 'high',
    payload: { branch: 'feat/demo', force: false, forceWithLease: false }
  }), false);
  assert.equal(isCriticalApproval({
    actionType: 'git.merge',
    riskLevel: 'high',
    payload: { branch: 'feat/a' }
  }), false);
  assert.equal(isCriticalApproval({
    actionType: 'git.removeWorktree',
    riskLevel: 'high',
    payload: { force: false, dirty: false, uncommittedCount: 0, unpushedCount: 0 }
  }), false);
  assert.equal(isCriticalApproval({
    actionType: 'github.mergePull',
    riskLevel: 'critical',
    payload: { ciState: { overallState: 'success' } }
  }), false);

  // 极高危（强制二次确认）
  assert.equal(isCriticalApproval({
    actionType: 'git.push',
    riskLevel: 'critical',
    payload: { branch: 'feat/demo', force: true }
  }), true);
  assert.equal(isCriticalApproval({
    actionType: 'git.push',
    riskLevel: 'critical',
    payload: { branch: 'feat/demo', forceWithLease: true }
  }), true);
  assert.equal(isCriticalApproval({
    actionType: 'git.push',
    riskLevel: 'high',
    payload: { branch: 'main', force: false }
  }), true);
  assert.equal(isCriticalApproval({
    actionType: 'git.push',
    riskLevel: 'high',
    payload: { branch: 'master', force: false }
  }), true);
  assert.equal(isCriticalApproval({
    actionType: 'git.push.rollback',
    riskLevel: 'critical',
    payload: {}
  }), true);
  assert.equal(isCriticalApproval({
    actionType: 'git.removeWorktree',
    riskLevel: 'high',
    payload: { dirty: true, uncommittedCount: 2 }
  }), true);
  assert.equal(isCriticalApproval({
    actionType: 'worktree.remove',
    riskLevel: 'high',
    payload: { unpushedCount: 1 }
  }), true);
  assert.equal(isCriticalApproval({
    actionType: 'github.mergePull',
    riskLevel: 'critical',
    payload: { ciState: { overallState: 'failure' } }
  }), true);
  assert.equal(isCriticalApproval({
    actionType: 'github.mergePull',
    riskLevel: 'critical',
    payload: {}
  }), true);
});

test('renderApprovalCard 仅展示短路径并强制脱敏 Bot Token', () => {
  const token = '999999:SECRET_TOKEN_XYZ';
  assert.equal(formatShortWorktreePath('/Users/alice/projects/agy-daddy/.worktrees/feat-1'), '.worktrees/feat-1');
  const card = renderApprovalCard({
    kind: 'host',
    title: `Push with ${token}`,
    actionType: 'git.push',
    riskLevel: 'high',
    summary: 'Push feat/demo to origin',
    worktreePath: '/Users/alice/projects/agy-daddy',
    expiresAt: new Date(Date.now() + 120_000).toISOString(),
    critical: false,
    botToken: token
  });
  assert.equal(card.includes(token), false);
  assert.ok(card.includes('<REDACTED>'));
  assert.ok(card.includes('projects/agy-daddy'));
  assert.equal(card.includes('/Users/alice'), false);
});

test('sendTelegramNotification 防重：botEnabled=true 且含 meta.approvalId 时跳过纯文本推送，botEnabled=false 保持最小纯文本', async () => {
  const calls = [];
  const mockFetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { status: 200 });
  };
  const event = {
    type: 'waiting_approval',
    sessionId: 'sess-123456',
    title: 'Push feat/x to origin',
    summary: 'SENSITIVE_SUMMARY_SHOULD_NOT_LEAK',
    timestamp: '2026-12-08T10:00:00.000Z',
    meta: { approvalId: 'apr_1700000000000_abcd1234', actionType: 'git.push', riskLevel: 'high' }
  };

  // botEnabled: true -> 跳过
  const resSkipped = await sendTelegramNotification(event, {
    config: { botToken: '123456:ABC_DEF_1234567890', chatId: '10001', botEnabled: true }
  }, { fetch: mockFetch });
  assert.equal(resSkipped.ok, true);
  assert.equal(resSkipped.skipped, true);
  assert.equal(calls.length, 0);

  // botEnabled: false -> 发送最小纯文本，不泄露 summary 或 approvalId
  const resSent = await sendTelegramNotification(event, {
    config: { botToken: '123456:ABC_DEF_1234567890', chatId: '10001', botEnabled: false }
  }, { fetch: mockFetch });
  assert.equal(resSent.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.text.includes('SENSITIVE_SUMMARY_SHOULD_NOT_LEAK'), false);
  assert.equal(calls[0].body.text.includes('apr_1700000000000_abcd1234'), false);
  assert.match(calls[0].body.text, /等待审批 \(waiting_approval\)/);
});

test('Host 写门禁全闭环：启动同步、普通一键批/拒、极高危二次确认/返回/超时、跨端消警、并发撞车与非白名单拦截', async (t) => {
  const tg = await startMockTg(t);
  const listeners = new Map();
  const resolveCalls = [];
  let pendingRecords = [
    {
      approvalId: 'apr_1700000000001_00000001',
      actionType: 'git.push',
      riskLevel: 'high',
      title: 'Push feat/ok to origin',
      summary: 'Push branch feat/ok',
      payload: { branch: 'feat/ok', force: false },
      worktreePath: '/tmp/repo/feat-ok',
      status: 'pending',
      expiresAt: new Date(Date.now() + 300_000).toISOString()
    }
  ];
  const recordMap = new Map(pendingRecords.map((r) => [r.approvalId, r]));

  let failAlreadyResolved = false;
  const host = {
    events: {
      on: async (topic, fn) => {
        if (!listeners.has(topic)) listeners.set(topic, new Set());
        listeners.get(topic).add(fn);
        return () => listeners.get(topic)?.delete(fn);
      }
    },
    approvals: {
      list: async () => [...pendingRecords],
      get: async (id) => recordMap.get(id) || null,
      resolve: async (id, input) => {
        resolveCalls.push({ id, input });
        if (failAlreadyResolved) {
          const err = new Error(`Approval ${id} is already approved`);
          err.code = 'APPROVAL_ALREADY_RESOLVED';
          throw err;
        }
        const rec = recordMap.get(id);
        const resolved = {
          ...rec,
          status: input.decision,
          resolution: { decision: input.decision, actor: input.actor, channel: input.channel }
        };
        recordMap.set(id, resolved);
        return resolved;
      }
    }
  };

  function emitHost(topic, payload) {
    for (const fn of listeners.get(topic) || []) fn(payload);
  }

  const runner = createBotRunner({
    host,
    fetchImpl: tg.fetchImpl,
    pollTimeoutSec: 0,
    skipStartupDrain: true
  });
  t.after(() => runner.stop());

  await runner.start({
    botToken: '123456:TEST_TOKEN_SECRET_XYZ',
    chatId: '10001',
    allowedChatId: '10001',
    allowedUserId: '10001',
    botEnabled: true
  });

  // 1. 启动同步推送了 apr_1，且重复 host:approval-requested@1 不重复发消息
  const firstMsg = await waitUntil(() => tg.requests.find((r) => r.method === 'sendMessage' && r.json?.text?.includes('feat/ok')));
  assert.ok(firstMsg);
  const cbApprove1 = firstMsg.json.reply_markup.inline_keyboard[0][0].callback_data;
  assert.equal(cbApprove1, 'hq:a:apr_1700000000001_00000001');
  assert.ok(Buffer.byteLength(cbApprove1, 'utf8') < 64);

  emitHost('host:approval-requested@1', pendingRecords[0]);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(tg.requests.filter((r) => r.method === 'sendMessage').length, 1);

  // 非白名单用户点击回调 -> 静默忽略且不调用 resolve
  await runner.handleUpdate({
    update_id: 1,
    callback_query: {
      id: 'cq-unauth',
      from: { id: 99999 },
      message: { message_id: 101, chat: { id: 99999, type: 'private' } },
      data: cbApprove1
    }
  });
  assert.equal(resolveCalls.length, 0);
  assert.equal(tg.requests.some((r) => r.method === 'answerCallbackQuery' && r.json?.callback_query_id === 'cq-unauth'), false);

  // 普通高危一键批准
  await runner.handleUpdate({
    update_id: 2,
    callback_query: {
      id: 'cq-ok-1',
      from: { id: 10001 },
      message: { message_id: 101, chat: { id: 10001, type: 'private' } },
      data: cbApprove1
    }
  });
  assert.equal(resolveCalls.length, 1);
  assert.deepEqual(resolveCalls[0], {
    id: 'apr_1700000000001_00000001',
    input: { decision: 'approved', actor: 'telegram:10001', channel: 'telegram' }
  });
  assert.ok(tg.requests.some((r) => r.method === 'editMessageText' && r.json?.message_id === 101 && /✅ 已批准（来源: telegram）/.test(r.json?.text) && r.json?.reply_markup?.inline_keyboard?.length === 0));

  // 2. 极高危强制二次确认：force push -> 点首屏批准不调 resolve -> 返回取消 -> 再点批准 -> 点确认执行
  const critId = 'apr_1700000000002_00000002';
  const critRec = {
    approvalId: critId,
    actionType: 'git.push',
    riskLevel: 'critical',
    title: 'Force push feat/x to origin',
    summary: 'Force push branch',
    payload: { branch: 'feat/x', force: true },
    status: 'pending',
    expiresAt: new Date(Date.now() + 300_000).toISOString()
  };
  recordMap.set(critId, critRec);
  emitHost('host:approval-requested@1', critRec);

  const critMsg = await waitUntil(() => tg.requests.find((r) => r.method === 'sendMessage' && r.json?.text?.includes('Force push feat/x')));
  assert.ok(critMsg);
  assert.match(critMsg.json.reply_markup.inline_keyboard[0][0].text, /需二次确认/);

  // 首屏点 hq:a -> 不调 resolve，进入二次确认态
  await runner.handleUpdate({
    update_id: 3,
    callback_query: { id: 'cq-crit-a1', from: { id: 10001 }, message: { message_id: 102, chat: { id: 10001, type: 'private' } }, data: `hq:a:${critId}` }
  });
  assert.equal(resolveCalls.length, 1);
  const confirmEdit = tg.requests.find((r) => r.method === 'editMessageText' && r.json?.message_id === 102 && /确认执行/.test(JSON.stringify(r.json?.reply_markup)));
  assert.ok(confirmEdit);

  // 点 hq:b 返回取消 -> 回到首屏
  await runner.handleUpdate({
    update_id: 4,
    callback_query: { id: 'cq-crit-b', from: { id: 10001 }, message: { message_id: 102, chat: { id: 10001, type: 'private' } }, data: `hq:b:${critId}` }
  });
  const backEdit = [...tg.requests].reverse().find((r) => r.method === 'editMessageText' && r.json?.message_id === 102);
  assert.match(backEdit.json.reply_markup.inline_keyboard[0][0].text, /需二次确认/);

  // 再次点 hq:a 后点 hq:c 确认执行 -> 调用 resolve
  await runner.handleUpdate({
    update_id: 5,
    callback_query: { id: 'cq-crit-a2', from: { id: 10001 }, message: { message_id: 102, chat: { id: 10001, type: 'private' } }, data: `hq:a:${critId}` }
  });
  await runner.handleUpdate({
    update_id: 6,
    callback_query: { id: 'cq-crit-c', from: { id: 10001 }, message: { message_id: 102, chat: { id: 10001, type: 'private' } }, data: `hq:c:${critId}` }
  });
  assert.equal(resolveCalls.length, 2);
  assert.equal(resolveCalls[1].id, critId);
  assert.equal(resolveCalls[1].input.decision, 'approved');

  // 3. 跨端自动消警：二次确认态中被 desktop 抢批，以及 expired / cancelled
  const raceId = 'apr_1700000000003_00000003';
  const raceRec = {
    approvalId: raceId,
    actionType: 'git.push.rollback',
    riskLevel: 'critical',
    title: 'Rollback origin/feat',
    payload: {},
    status: 'pending',
    expiresAt: new Date(Date.now() + 300_000).toISOString()
  };
  recordMap.set(raceId, raceRec);
  emitHost('host:approval-requested@1', raceRec);
  await waitUntil(() => tg.requests.find((r) => r.method === 'sendMessage' && r.json?.text?.includes('Rollback')));
  await runner.handleUpdate({
    update_id: 7,
    callback_query: { id: 'cq-race-a', from: { id: 10001 }, message: { message_id: 103, chat: { id: 10001, type: 'private' } }, data: `hq:a:${raceId}` }
  });
  // 他端（desktop）批准
  emitHost('host:approval-resolved@1', { ...raceRec, status: 'approved', resolution: { decision: 'approved', channel: 'desktop' } });
  assert.ok(await waitUntil(() => tg.requests.some((r) => r.method === 'editMessageText' && r.json?.message_id === 103 && /✅ 已批准（来源: desktop）/.test(r.json?.text) && r.json?.reply_markup?.inline_keyboard?.length === 0)));

  // 4. 并发撞车 APPROVAL_ALREADY_RESOLVED 友好处理
  const collideId = 'apr_1700000000004_00000004';
  const collideRec = {
    approvalId: collideId,
    actionType: 'git.merge',
    riskLevel: 'high',
    title: 'Merge feat/y',
    payload: {},
    status: 'pending',
    expiresAt: new Date(Date.now() + 300_000).toISOString()
  };
  recordMap.set(collideId, { ...collideRec, status: 'rejected', resolution: { decision: 'rejected', channel: 'remote' } });
  emitHost('host:approval-requested@1', collideRec);
  await waitUntil(() => tg.requests.find((r) => r.method === 'sendMessage' && r.json?.text?.includes('Merge feat/y')));
  failAlreadyResolved = true;
  const sendCountBefore = tg.requests.filter((r) => r.method === 'sendMessage').length;
  await runner.handleUpdate({
    update_id: 8,
    callback_query: { id: 'cq-collide', from: { id: 10001 }, message: { message_id: 104, chat: { id: 10001, type: 'private' } }, data: `hq:a:${collideId}` }
  });
  assert.ok(tg.requests.some((r) => r.method === 'answerCallbackQuery' && r.json?.callback_query_id === 'cq-collide' && /已在其他端处理/.test(r.json?.text)));
  assert.ok(tg.requests.some((r) => r.method === 'editMessageText' && r.json?.message_id === 104 && /❌ 已拒绝（来源: remote）/.test(r.json?.text) && r.json?.reply_markup?.inline_keyboard?.length === 0));
  assert.equal(tg.requests.filter((r) => r.method === 'sendMessage').length, sendCountBefore);

  // 5. 旧版/未知回调友好 toast 不报错
  await runner.handleUpdate({
    update_id: 9,
    callback_query: { id: 'cq-legacy', from: { id: 10001 }, message: { message_id: 104, chat: { id: 10001, type: 'private' } }, data: 'approve:ap_999' }
  });
  assert.ok(tg.requests.some((r) => r.method === 'answerCallbackQuery' && r.json?.callback_query_id === 'cq-legacy' && /该审批已处理或已失效/.test(r.json?.text)));
});

test('极高危二次确认窗口超时后点击确认拒绝放行，且原生审批离开等待态自动清按钮', async () => {
  let fakeNow = 1_700_000_000_000;
  let seq = 200;
  const sent = [];
  const edited = [];
  const answered = [];
  const resolveCalls = [];

  const mockClient = {
    sendMessage: async (p) => { sent.push(p); return { ok: true, result: { message_id: ++seq } }; },
    editMessageText: async (p) => { edited.push(p); return { ok: true }; },
    answerCallbackQuery: async (p) => { answered.push(p); return { ok: true }; }
  };

  const mgr = createApprovalManager({
    host: {
      approvals: {
        resolve: async (id, input) => {
          resolveCalls.push({ id, input });
          return { approvalId: id, status: input.decision, resolution: input };
        }
      }
    },
    getClient: () => mockClient,
    getConfig: () => ({}),
    getTargetChatId: () => '10001',
    confirmWindowMs: 5000,
    nowFn: () => fakeNow
  });

  const critId = 'apr_1700000000005_00000005';
  await mgr.handleHostApprovalRequested({
    approvalId: critId,
    actionType: 'git.push.rollback',
    riskLevel: 'critical',
    title: 'Rollback',
    status: 'pending',
    expiresAt: new Date(fakeNow + 60_000).toISOString()
  });

  // 进入二次确认
  await mgr.handleCallbackQuery({ id: 'cq-1', from: { id: 10001 }, message: { message_id: 201, chat: { id: 10001 } }, data: `hq:a:${critId}` });
  // 推进时间超过 5000ms 二次确认窗口
  fakeNow += 6000;
  await mgr.handleCallbackQuery({ id: 'cq-2', from: { id: 10001 }, message: { message_id: 201, chat: { id: 10001 } }, data: `hq:c:${critId}` });
  assert.equal(resolveCalls.length, 0);
  assert.ok(answered.some((a) => a.callbackQueryId === 'cq-2' && /二次确认已过期/.test(a.text)));

  // 原生工具审批离开等待态时自动清按钮
  await mgr.handleNativeApprovalRequested('10001', { cascadeId: 'cas-123456', stepIndex: 2, summary: '执行命令: ls' });
  await mgr.reconcileNativeApprovals('cas-123456', null);
  assert.ok(edited.some((e) => e.messageId === 202 && /已在其他端处理/.test(e.text) && e.replyMarkup?.inline_keyboard?.length === 0));
});
