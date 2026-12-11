'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { createSseBroker } = require('../src/sse-broker');
const { createWebPushManager } = require('../src/web-push');
const { MobileRemoteServer } = require('../src/pwa-server');
const { createBuiltInNotificationChannels } = require('../../agy-daddy-host/src/core/notification-channels');
const renderer = require('../src/renderer');

function createFakeDom() {
  function makeEl(tag) {
    const el = {
      tagName: tag.toUpperCase(),
      className: '',
      _textContent: '',
      get textContent() { return this._textContent; },
      set textContent(v) { this._textContent = String(v); if (v === '') this.children = []; },
      title: '',
      type: '',
      disabled: false,
      children: [],
      attributes: new Map(),
      listeners: new Map(),
      setAttribute(k, v) { this.attributes.set(k, String(v)); },
      getAttribute(k) { return this.attributes.has(k) ? this.attributes.get(k) : null; },
      appendChild(child) { this.children.push(child); return child; },
      addEventListener(type, fn) {
        if (!this.listeners.has(type)) this.listeners.set(type, []);
        this.listeners.get(type).push(fn);
      },
      click() {
        for (const fn of this.listeners.get('click') || []) fn();
      },
      remove() {}
    };
    return el;
  }
  const body = makeEl('body');
  const doc = {
    body,
    createElement: (tag) => makeEl(tag),
    createElementNS: (_ns, tag) => makeEl(tag)
  };
  return { doc, makeEl };
}

function findByAttr(root, attr, val) {
  if (!root || typeof root !== 'object') return null;
  if (root.attributes && root.attributes.get(attr) === val) return root;
  for (const child of root.children || []) {
    const found = findByAttr(child, attr, val);
    if (found) return found;
  }
  return null;
}

test('AGYD-222: renderer shows 1-click LAN & Quick Tunnel onboarding when only loopback is enabled, and L0/L1 hint', async () => {
  const { doc, makeEl } = createFakeDom();
  const settingsUpdates = [];
  let currentSettings = { loopback: true, lan: false, cloudflare: false, tailscale: false, permissionLevel: 'L0', allowRemoteWrite: false };
  let popoverRender = null;
  const ctx = {
    document: doc,
    styles: { inject: () => () => {} },
    settings: {
      get: () => currentSettings,
      update: async (patch) => {
        settingsUpdates.push(patch);
        currentSettings = { ...currentSettings, ...patch };
        return currentSettings;
      },
      onChange: () => () => {}
    },
    state: { subscribe: () => () => {} },
    topbar: {
      registerPopover: (def) => { popoverRender = def.render; return { toggle() {}, dispose() {} }; },
      registerUnit: () => () => {},
      updateUnit: async () => {}
    },
    bridge: {
      post: async (route) => {
        if (route === '/status') {
          return {
            running: true,
            port: 3456,
            primaryChannel: currentSettings.lan ? 'lan' : 'loopback',
            primaryUrl: 'http://127.0.0.1:3456',
            channels: {
              loopback: true,
              lan: Boolean(currentSettings.lan),
              cloudflare: Boolean(currentSettings.cloudflare),
              tailscale: false
            },
            permissionLevel: currentSettings.permissionLevel,
            allowRemoteWrite: currentSettings.allowRemoteWrite
          };
        }
        if (route === '/pairing') {
          return {
            ok: true,
            primaryChannel: currentSettings.lan ? 'lan' : 'loopback',
            primaryUrl: currentSettings.lan ? 'http://192.168.1.10:3456/?t=agp_demo' : 'http://127.0.0.1:3456/?t=agp_demo',
            urls: {
              loopback: 'http://127.0.0.1:3456/?t=agp_demo',
              ...(currentSettings.lan ? { lan: 'http://192.168.1.10:3456/?t=agp_demo' } : {})
            }
          };
        }
        return { ok: true };
      }
    }
  };

  await renderer.mount(ctx);
  const bodyNode = makeEl('div');
  bodyNode.ownerDocument = doc;
  popoverRender(bodyNode);

  const callout = findByAttr(bodyNode, 'data-remote-callout', 'pairing-channel');
  assert.ok(callout, 'should render loopback-only pairing callout');
  const lanBtn = findByAttr(callout, 'data-remote-enable-lan', 'true');
  const tunnelBtn = findByAttr(callout, 'data-remote-enable-tunnel', 'true');
  assert.ok(lanBtn && tunnelBtn, 'should render 1-click LAN and Quick Tunnel buttons');

  const permHintL0 = findByAttr(bodyNode, 'data-remote-permission-hint', 'L0');
  assert.ok(permHintL0, 'should render L0 read-only hint');

  lanBtn.click();
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(settingsUpdates[0], { lan: true });

  // After LAN is enabled, loopback-only callout disappears
  const calloutAfter = findByAttr(bodyNode, 'data-remote-callout', 'pairing-channel');
  assert.equal(calloutAfter, null);

  // Test Quick Tunnel button path when reset to loopback-only
  currentSettings = { loopback: true, lan: false, cloudflare: false, tailscale: false, permissionLevel: 'L1', allowRemoteWrite: true };
  await renderer.dispose();
  await renderer.mount(ctx);
  const bodyNode2 = makeEl('div');
  bodyNode2.ownerDocument = doc;
  popoverRender(bodyNode2);
  const tunnelBtn2 = findByAttr(bodyNode2, 'data-remote-enable-tunnel', 'true');
  assert.ok(findByAttr(bodyNode2, 'data-remote-permission-hint', 'L1'));
  tunnelBtn2.click();
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(settingsUpdates[1], { cloudflare: true, tunnelMode: 'quick' });
  await renderer.dispose();
});

test('AGYD-222: SSE broker triggers onAttentionTransition (Web Push) on RUNNING -> IDLE completion', async () => {
  const transitions = [];
  let currentStatus = 'RUNNING';
  const broker = createSseBroker({
    listSessions: async () => ([{ cascadeId: 'cas_1', title: 'Build Feature', status: currentStatus }]),
    onAttentionTransition: async (payload) => {
      transitions.push(payload);
    }
  });
  broker.triggerPoll();
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(transitions.length, 0);

  currentStatus = 'IDLE';
  broker.triggerPoll();
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(transitions.length, 1);
  assert.equal(transitions[0].cascadeId, 'cas_1');
  assert.equal(transitions[0].status, 'DONE');
  assert.equal(transitions[0].needsAttention, true);
  broker.dispose();
});

test('AGYD-222: End-to-end agp_* ticket pairing -> Web Push subscribe & dispatch -> mobile approval resolve', async () => {
  const push = createWebPushManager({ isTestMode: true });
  let resolvedApproval = null;
  const approvals = new Map([
    ['apr_e2e_1', {
      approvalId: 'apr_e2e_1',
      status: 'pending',
      actionType: 'git.push',
      riskLevel: 'high',
      title: 'Push feature branch',
      summary: 'git push origin feat/remote-push',
      sessionId: 'cas_e2e_1',
      expiresAt: new Date(Date.now() + 300_000).toISOString()
    }]
  ]);

  const srv = new MobileRemoteServer({
    port: 0,
    staticDir: '',
    getToken: () => 'master-secret-token-for-test-only-123456',
    getPermissionLevel: () => 'L2',
    isWriteEnabled: () => true,
    getChannels: () => ({ loopback: true, lan: true }),
    webPush: push,
    approvalsService: {
      list: () => Array.from(approvals.values()),
      get: (id) => approvals.get(id) || null,
      resolve: (id, input) => {
        const rec = approvals.get(id);
        if (!rec) return null;
        rec.status = input.decision === 'approved' ? 'approved' : 'rejected';
        rec.resolution = input;
        resolvedApproval = rec;
        return rec;
      }
    }
  });
  await srv.start();
  try {
    const base = `http://127.0.0.1:${srv.port}`;
    const { ticket } = srv.issuePairingTicket();
    assert.ok(ticket.startsWith('agp_'));

    // 1. Exchange single-use agp_* ticket for device session
    const exRes = await fetch(`${base}/api/v1/auth/exchange`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: ticket })
    });
    assert.equal(exRes.status, 200);
    const exJson = await exRes.json();
    assert.equal(exJson.ok, true);
    assert.ok(exJson.sessionToken);

    // Ticket is single-use
    const exReplay = await fetch(`${base}/api/v1/auth/exchange`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: ticket })
    });
    assert.equal(exReplay.status, 401);

    const authHeaders = {
      Authorization: `Bearer ${exJson.sessionToken}`,
      'content-type': 'application/json'
    };

    // 2. Subscribe Web Push using VAPID public key
    const vapidRes = await fetch(`${base}/api/v1/push/vapid-key`, { headers: authHeaders });
    assert.equal(vapidRes.status, 200);
    const vapidJson = await vapidRes.json();
    assert.ok(vapidJson.publicKey);

    const { generateKeyPairSync } = require('node:crypto');
    const ecdh = require('node:crypto').createECDH('prime256v1');
    ecdh.generateKeys();
    const p256dh = ecdh.getPublicKey('base64url');
    const authKey = require('node:crypto').randomBytes(16).toString('base64url');

    const subRes = await fetch(`${base}/api/v1/push/subscribe`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        endpoint: 'https://fcm.googleapis.com/fcm/send/agyd-222-test',
        keys: { p256dh, auth: authKey }
      })
    });
    assert.equal(subRes.status, 200);

    // 3. Dispatch Web Push for waiting approval & task completion
    const pushRes = await push.sendNotification({
      type: 'host_approval',
      approvalId: 'apr_e2e_1',
      sessionId: 'cas_e2e_1',
      title: 'Push feature branch',
      body: 'git push origin feat/remote-push'
    });
    assert.equal(pushRes.ok, true);
    assert.equal(pushRes.sent, 1);

    // 4. Mobile PWA preflights & resolves approval one-tap
    const preflightRes = await fetch(`${base}/api/v1/approvals/apr_e2e_1?decision=approved`, {
      headers: authHeaders
    });
    assert.equal(preflightRes.status, 200);
    const preflightJson = await preflightRes.json();
    assert.ok(preflightJson.resolveNonce);

    const resolveRes = await fetch(`${base}/api/v1/approvals/apr_e2e_1/resolve`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ decision: 'approved', resolveNonce: preflightJson.resolveNonce })
    });
    assert.equal(resolveRes.status, 200);
    const resolveJson = await resolveRes.json();
    assert.equal(resolveJson.ok, true);
    assert.equal(resolvedApproval?.status, 'approved');
  } finally {
    await srv.stop();
  }
});

test('AGYD-222: Gotify channel attaches sanitized deep link without tokens when remoteBaseUrl is configured', async () => {
  const sentRequests = [];
  const channels = createBuiltInNotificationChannels({
    fetchImpl: async (url, init) => {
      sentRequests.push({ url, body: JSON.parse(init.body) });
      return { ok: true, status: 200 };
    },
    maxRetries: 0
  });
  const gotify = channels.find((c) => c.id === 'gotify');
  assert.ok(gotify);

  const res = await gotify.send(
    {
      id: 'evt_1',
      type: 'waiting_approval',
      sessionId: 'cas_gotify_1',
      title: 'Deploy Check',
      summary: '等待审批: git push',
      timestamp: '2026-12-11T09:30:00Z',
      meta: { approvalId: 'apr_g_1' }
    },
    {
      config: {
        serverUrl: 'https://gotify.example.com',
        appToken: 'secret-gotify-app-token',
        priority: 8,
        remoteBaseUrl: 'https://user:pass@remote.example.com/?t=leak_me#frag'
      }
    }
  );
  assert.equal(res.ok, true);
  assert.equal(sentRequests.length, 1);
  const body = sentRequests[0].body;
  const expectedUrl = 'https://remote.example.com/?enter=1&approvalId=apr_g_1&session=cas_gotify_1';
  assert.equal(body.extras['client::notification'].click.url, expectedUrl);
  assert.equal(body.extras['agy-daddy'].deepLink, expectedUrl);
  assert.ok(body.message.includes(expectedUrl));
  assert.equal(JSON.stringify(body).includes('leak_me'), false);
  assert.equal(JSON.stringify(body).includes('secret-gotify-app-token'), false);
});
