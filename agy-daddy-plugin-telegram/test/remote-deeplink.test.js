'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { sendTelegramNotification } = require('../src/node');
const { createApprovalManager } = require('../src/approval-handler');

test('AGYD-222: sendTelegramNotification attaches sanitized PWA deep-link inline button when remoteBaseUrl is configured', async () => {
  const sent = [];
  const res = await sendTelegramNotification(
    {
      id: 'evt_tg_1',
      type: 'turn_completed',
      sessionId: 'cas_tg_99',
      title: 'Refactor Auth',
      timestamp: '2026-12-11T09:35:00Z'
    },
    {
      config: {
        botToken: '123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11',
        chatId: '987654321',
        remoteBaseUrl: 'https://remote.example.com/?t=secret_token_do_not_leak'
      }
    },
    {
      locale: 'zh-CN',
      fetch: async (url, init) => {
        sent.push({ url, body: JSON.parse(init.body) });
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ ok: true, result: { message_id: 101 } })
        };
      }
    }
  );

  assert.equal(res.ok, true);
  assert.equal(sent.length, 1);
  const markup = sent[0].body.reply_markup;
  assert.ok(markup && Array.isArray(markup.inline_keyboard));
  assert.equal(
    markup.inline_keyboard[0][0].url,
    'https://remote.example.com/?enter=1&session=cas_tg_99'
  );
  assert.equal(JSON.stringify(sent[0].body).includes('secret_token_do_not_leak'), false);
});

test('AGYD-222: approval-handler appends View in Mobile PWA URL button alongside Approve/Reject buttons', async () => {
  const sent = [];
  const manager = createApprovalManager({
    host: { runtime: { locale: 'zh-CN' } },
    getClient: () => ({
      sendMessage: async (args) => {
        sent.push(args);
        return { ok: true, result: { message_id: 202 } };
      }
    }),
    getConfig: () => ({
      botToken: '123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11',
      remoteBaseUrl: 'https://remote.example.com'
    }),
    getTargetChatId: () => '987654321'
  });

  const ok = await manager.handleHostApprovalRequested({
    approvalId: 'apr_tg_1',
    status: 'pending',
    actionType: 'git.push',
    riskLevel: 'high',
    title: 'Push branch',
    summary: 'git push origin feat/x',
    sessionId: 'cas_tg_1',
    expiresAt: new Date(Date.now() + 60_000).toISOString()
  });

  assert.equal(ok, true);
  assert.equal(sent.length, 1);
  const rows = sent[0].replyMarkup.inline_keyboard;
  assert.equal(rows.length, 2);
  assert.equal(rows[0][0].callback_data, 'hq:a:apr_tg_1');
  assert.equal(rows[0][1].callback_data, 'hq:r:apr_tg_1');
  assert.equal(
    rows[1][0].url,
    'https://remote.example.com/?enter=1&approvalId=apr_tg_1&session=cas_tg_1'
  );
  manager.clearAll();
});
