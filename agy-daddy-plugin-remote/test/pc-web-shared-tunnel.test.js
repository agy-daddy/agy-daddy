'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');

const PLUGIN_ROOT = path.resolve(__dirname, '..');
const HOST_ROOT = process.env.AGY_DADDY_HOST_DIR
  ? path.resolve(process.env.AGY_DADDY_HOST_DIR)
  : path.resolve(PLUGIN_ROOT, '..', 'agy-daddy-host');

const { createMockHostHarness } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));
const { CloudflaredManager } = require('../src/cloudflared');
const { MobileRemoteServer } = require('../src/pwa-server');

function httpRequest(url, options = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, {
      method: options.method || 'GET',
      agent: false,
      headers: {
        Connection: 'close',
        ...(options.headers || {})
      }
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch {}
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    if (options.body !== undefined) {
      req.write(typeof options.body === 'string' ? options.body : JSON.stringify(options.body));
    }
    req.end();
  });
}

async function waitUntil(pred, timeoutMs = 1500) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await pred()) return true;
    await new Promise((r) => setTimeout(r, 15));
  }
  return false;
}

test('CloudflaredManager.stop() clears residual publicUrl and error', async () => {
  const cf = new CloudflaredManager();
  await cf.startQuickTunnel(18765, { dryRun: true, mockUrl: 'https://stale-tunnel.trycloudflare.com' });
  assert.equal(cf.getState().active, true);
  assert.equal(cf.getState().publicUrl, 'https://stale-tunnel.trycloudflare.com');

  await cf.stop();
  const after = cf.getState();
  assert.equal(after.active, false);
  assert.equal(after.publicUrl, '');
  assert.equal(after.error, null);
});

test('MobileRemoteServer /pc reverse proxy: 302 slash canonicalization, header sanitization, SSE streaming & client abort', async () => {
  const receivedHeaders = [];
  let sseUpstreamClosed = false;
  let sseResponse = null;

  const upstream = http.createServer((req, res) => {
    receivedHeaders.push({ url: req.url, method: req.method, headers: req.headers });
    if (req.url === '/api/v1/stream') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store'
      });
      res.write('event: hello\ndata: {"ok":true}\n\n');
      sseResponse = res;
      res.on('close', () => {
        sseUpstreamClosed = true;
      });
      return;
    }
    if (req.url.startsWith('/api/v1/echo') && req.method === 'POST') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({
          ok: true,
          url: req.url,
          body: Buffer.concat(chunks).toString('utf8'),
          proxySource: req.headers['x-agy-proxy-source'],
          proxyChannel: req.headers['x-agy-proxy-channel'],
          proxyPrefix: req.headers['x-agy-proxy-prefix'],
          proxySecret: req.headers['x-agy-proxy-secret'],
          spoofed: req.headers['x-agy-proxy-evil'] || null
        }));
      });
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<html><body>PC-WEB-OK</body></html>');
  });

  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  const upstreamPort = upstream.address().port;

  let proxyTarget = {
    proxyRunning: true,
    port: upstreamPort,
    channels: { loopback: true, cloudflare: true }
  };

  const remoteServer = new MobileRemoteServer({
    host: '127.0.0.1',
    port: 0,
    getToken: () => 'tok_shared',
    getChannels: () => ({ loopback: true, lan: true, tailscale: false, bonjour: false, cloudflare: true }),
    getTunnelHostname: () => 'https://ag.example.com',
    getProxySecret: () => 'sec_proxy_123',
    getPcWebProxyTarget: () => proxyTarget
  });

  try {
    await remoteServer.start();
    const base = remoteServer.getLocalUrl();

    // 1. Forged x-agy-proxy-* headers over loopback without valid proxySecret are rejected as external (403)
    const spoofedProxy = await httpRequest(`${base}/pc/api/v1/echo?lb=1`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-agy-proxy-evil': 'forged',
        'x-agy-proxy-secret': 'wrong'
      },
      body: { msg: 'loopback' }
    });
    assert.equal(spoofedProxy.status, 403);
    assert.equal(spoofedProxy.json.error, 'CHANNEL_DISABLED');
    assert.equal(spoofedProxy.json.channel, 'external');

    // Trusted proxy headers on loopback strip x-agy-proxy-evil and inject canonical proxySecret
    const loopbackPc = await httpRequest(`${base}/pc/api/v1/echo?lb=1`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-agy-proxy-channel': 'loopback',
        'x-agy-proxy-secret': 'sec_proxy_123',
        'x-agy-proxy-evil': 'forged'
      },
      body: { msg: 'loopback' }
    });
    assert.equal(loopbackPc.status, 200);
    assert.equal(loopbackPc.json.proxyChannel, 'loopback');
    assert.equal(loopbackPc.json.proxyPrefix, '/pc');
    assert.equal(loopbackPc.json.proxySecret, 'sec_proxy_123');
    assert.equal(loopbackPc.json.spoofed, null);

    // Disabled channel (e.g. bonjour disabled on remote) trying to access /pc is rejected with 403
    const disabledCh = await httpRequest(`${base}/pc/`, {
      headers: { Host: 'myhost.local' }
    });
    assert.equal(disabledCh.status, 403);
    assert.equal(disabledCh.json.error, 'CHANNEL_DISABLED');

    // 1b. Unified entry UA-based dispatch: Desktop UA -> 302 /pc/, Mobile UA -> Mobile PWA / landing, explicit ?view= overrides
    const desktopUa = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
    const iphoneUa = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
    const androidUa = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';

    const desktopTicket1 = remoteServer.issuePairingTicket().ticket;
    const desktopLoopback = await httpRequest(`${base}/?t=${desktopTicket1}&session=s42`, {
      headers: { 'User-Agent': desktopUa }
    });
    assert.equal(desktopLoopback.status, 302);
    assert.equal(desktopLoopback.headers.location, '/pc/?session=s42');
    assert.match(String(desktopLoopback.headers.vary || ''), /User-Agent/i);
    const desktopLoopbackCookie = String(desktopLoopback.headers['set-cookie']?.[0] || '').split(';')[0];
    assert.ok(desktopLoopbackCookie.startsWith('agy_remote_session='), 'desktop ticket redemption must issue agy_remote_sid cookie');

    // Following /pc/?session=s42 with the redeemed device cookie must forward x-agy-proxy-remote-auth: 1
    const desktopLoopbackFollow = await httpRequest(`${base}${desktopLoopback.headers.location}`, {
      headers: { 'User-Agent': desktopUa, Cookie: desktopLoopbackCookie }
    });
    assert.equal(desktopLoopbackFollow.status, 200);
    assert.equal(receivedHeaders.at(-1).headers['x-agy-proxy-remote-auth'], '1');

    const desktopTicket2 = remoteServer.issuePairingTicket().ticket;
    const desktopCf = await httpRequest(`${base}/?t=${desktopTicket2}&session=s99`, {
      headers: { 'cf-ray': 'cf-ua-1', Host: 'ag.example.com', 'User-Agent': desktopUa }
    });
    assert.equal(desktopCf.status, 302);
    assert.equal(desktopCf.headers.location, '/pc/?session=s99');
    const desktopCfCookie = String(desktopCf.headers['set-cookie']?.[0] || '').split(';')[0];
    assert.ok(desktopCfCookie.startsWith('agy_remote_session='));

    const desktopNoToken = await httpRequest(`${base}/`, {
      headers: { 'User-Agent': desktopUa }
    });
    assert.equal(desktopNoToken.status, 302);
    assert.equal(desktopNoToken.headers.location, '/pc/');
    const desktopNoTokenFollow = await httpRequest(`${base}/pc/`, {
      headers: { 'User-Agent': desktopUa }
    });
    assert.equal(desktopNoTokenFollow.status, 200);
    assert.equal(receivedHeaders.at(-1).headers['x-agy-proxy-remote-auth'], undefined);

    const desktopBadToken = await httpRequest(`${base}/?t=wrong_tok`, {
      headers: { 'User-Agent': desktopUa }
    });
    assert.equal(desktopBadToken.status, 302);
    assert.equal(desktopBadToken.headers.location, '/pc/');

    // Direct /pc/?t=<pairingTicket> also redeems ticket, sets cookie, and strips ?t=
    const directPcTicket = remoteServer.issuePairingTicket().ticket;
    const directPcRedeem = await httpRequest(`${base}/pc/?t=${directPcTicket}&session=s77`, {
      headers: { 'cf-ray': 'cf-ua-pc', Host: 'ag.example.com', 'User-Agent': desktopUa }
    });
    assert.equal(directPcRedeem.status, 302);
    assert.equal(directPcRedeem.headers.location, '/pc/?session=s77');
    assert.ok(String(directPcRedeem.headers['set-cookie']?.[0] || '').startsWith('agy_remote_session='));

    const mobileTicket1 = remoteServer.issuePairingTicket().ticket;
    const mobileIphoneRedir = await httpRequest(`${base}/?t=${mobileTicket1}`, {
      headers: { 'User-Agent': iphoneUa }
    });
    assert.equal(mobileIphoneRedir.status, 302);
    assert.equal(mobileIphoneRedir.headers.location, '/');
    const mobileIphone = await httpRequest(`${base}${mobileIphoneRedir.headers.location}`, {
      headers: { 'User-Agent': iphoneUa, Cookie: String(mobileIphoneRedir.headers['set-cookie']?.[0] || '').split(';')[0] }
    });
    assert.equal(mobileIphone.status, 200);
    assert.match(String(mobileIphone.headers.vary || ''), /User-Agent/i);

    const mobileTicket2 = remoteServer.issuePairingTicket().ticket;
    const mobileAndroidCfRedir = await httpRequest(`${base}/?t=${mobileTicket2}`, {
      headers: { 'cf-ray': 'cf-ua-2', Host: 'ag.example.com', 'User-Agent': androidUa }
    });
    assert.equal(mobileAndroidCfRedir.status, 302);
    assert.equal(mobileAndroidCfRedir.headers.location, '/');
    const mobileAndroidCf = await httpRequest(`${base}${mobileAndroidCfRedir.headers.location}`, {
      headers: { 'cf-ray': 'cf-ua-2', Host: 'ag.example.com', 'User-Agent': androidUa, Cookie: String(mobileAndroidCfRedir.headers['set-cookie']?.[0] || '').split(';')[0] }
    });
    assert.equal(mobileAndroidCf.status, 200);
    assert.match(mobileAndroidCf.text, /id="agy-tunnel-landing"/);
    assert.equal(mobileAndroidCf.text.includes('ag.example.com'), false, 'Landing page must hide host/link address');

    const mobileTicket3 = remoteServer.issuePairingTicket().ticket;
    const desktopForceMobileRedir = await httpRequest(`${base}/?t=${mobileTicket3}&view=mobile`, {
      headers: { 'User-Agent': desktopUa }
    });
    assert.equal(desktopForceMobileRedir.status, 302);
    assert.equal(desktopForceMobileRedir.headers.location, '/?view=mobile');
    const desktopForceMobile = await httpRequest(`${base}${desktopForceMobileRedir.headers.location}`, {
      headers: { 'User-Agent': desktopUa, Cookie: String(desktopForceMobileRedir.headers['set-cookie']?.[0] || '').split(';')[0] }
    });
    assert.equal(desktopForceMobile.status, 200);

    const mobileForcePcTicket = remoteServer.issuePairingTicket().ticket;
    const mobileForcePc = await httpRequest(`${base}/?t=${mobileForcePcTicket}&view=pc`, {
      headers: { 'User-Agent': iphoneUa }
    });
    assert.equal(mobileForcePc.status, 302);
    assert.equal(mobileForcePc.headers.location, '/pc/');
    assert.ok(String(mobileForcePc.headers['set-cookie']?.[0] || '').startsWith('agy_remote_session='));

    // 2. /pc without trailing slash redirects to /pc/ preserving query string without hitting upstream
    const beforeCount = receivedHeaders.length;
    const redirectRes = await httpRequest(`${base}/pc?token=tok_shared&session=s1`, {
      headers: { 'cf-ray': 'cf-1', Host: 'ag.example.com' }
    });
    assert.equal(redirectRes.status, 302);
    assert.equal(redirectRes.headers.location, '/pc/?token=tok_shared&session=s1');
    assert.equal(receivedHeaders.length, beforeCount);

    // 3. Spoofed x-agy-proxy-* headers over Cloudflare/loopback are rejected 403; trusted proxy / clean Cloudflare headers proxy and strip extra x-agy-proxy-* headers
    const spoofedHtml = await httpRequest(`${base}/pc/`, {
      headers: {
        'cf-ray': 'cf-2',
        Host: 'ag.example.com',
        'x-agy-proxy-evil': 'forged',
        'x-agy-proxy-channel': 'loopback'
      }
    });
    assert.equal(spoofedHtml.status, 403);
    assert.equal(spoofedHtml.json.channel, 'external');

    const htmlRes = await httpRequest(`${base}/pc/`, {
      headers: {
        'cf-ray': 'cf-2',
        Host: 'ag.example.com'
      }
    });
    assert.equal(htmlRes.status, 200);
    assert.equal(htmlRes.text, '<html><body>PC-WEB-OK</body></html>');

    const spoofedPost = await httpRequest(`${base}/pc/api/v1/echo?x=1`, {
      method: 'POST',
      headers: {
        'cf-ray': 'cf-3',
        Host: 'ag.example.com',
        'Content-Type': 'application/json',
        'x-agy-proxy-evil': 'forged',
        'x-agy-proxy-secret': 'wrong'
      },
      body: { msg: 'hello' }
    });
    assert.equal(spoofedPost.status, 403);
    assert.equal(spoofedPost.json.channel, 'external');

    const postRes = await httpRequest(`${base}/pc/api/v1/echo?x=1`, {
      method: 'POST',
      headers: {
        'cf-ray': 'cf-3',
        Host: 'ag.example.com',
        'Content-Type': 'application/json',
        'x-agy-proxy-evil': 'forged',
        'x-agy-proxy-channel': 'cloudflare',
        'x-agy-proxy-secret': 'sec_proxy_123'
      },
      body: { msg: 'hello' }
    });
    assert.equal(postRes.status, 200);
    assert.equal(postRes.json.url, '/api/v1/echo?x=1');
    assert.equal(postRes.json.proxySource, 'agy-daddy-remote');
    assert.equal(postRes.json.proxyChannel, 'cloudflare');
    assert.equal(postRes.json.proxyPrefix, '/pc');
    assert.equal(postRes.json.proxySecret, 'sec_proxy_123');
    assert.equal(postRes.json.spoofed, null);

    // 4. Streaming SSE through /pc/api/v1/stream flushes immediately and destroys upstream on client abort
    await new Promise((resolve, reject) => {
      const sseReq = http.get(`${base}/pc/api/v1/stream`, {
        agent: false,
        headers: { 'cf-ray': 'cf-4', Host: 'ag.example.com' }
      }, (sseRes) => {
        assert.equal(sseRes.statusCode, 200);
        sseRes.once('data', (chunk) => {
          assert.match(chunk.toString('utf8'), /event: hello/);
          sseReq.destroy();
          resolve();
        });
      });
      sseReq.on('error', reject);
    });
    assert.ok(await waitUntil(() => sseUpstreamClosed === true));
    if (sseResponse && !sseResponse.writableEnded) sseResponse.end();

    // 5. Web cloudflare disabled -> 403 CHANNEL_DISABLED
    proxyTarget = { proxyRunning: true, port: upstreamPort, channels: { loopback: true, cloudflare: false } };
    const webDisabledRes = await httpRequest(`${base}/pc/`, {
      headers: { 'cf-ray': 'cf-5', Host: 'ag.example.com' }
    });
    assert.equal(webDisabledRes.status, 403);
    assert.equal(webDisabledRes.json.error, 'CHANNEL_DISABLED');

    // 6. Web not running -> 503 PC_WEB_UNAVAILABLE on /pc/, while unified / gracefully falls back to Mobile PWA (200)
    proxyTarget = { proxyRunning: false, port: null, channels: {} };
    const unavailableRes = await httpRequest(`${base}/pc/`, {
      headers: { 'cf-ray': 'cf-6', Host: 'ag.example.com' }
    });
    assert.equal(unavailableRes.status, 503);
    assert.equal(unavailableRes.json.error, 'PC_WEB_UNAVAILABLE');

    const fallbackTicket = remoteServer.issuePairingTicket().ticket;
    const desktopFallbackRedir = await httpRequest(`${base}/?t=${fallbackTicket}`, {
      headers: { 'User-Agent': desktopUa }
    });
    assert.equal(desktopFallbackRedir.status, 302);
    assert.equal(desktopFallbackRedir.headers.location, '/');
    const desktopFallback = await httpRequest(`${base}${desktopFallbackRedir.headers.location}`, {
      headers: {
        'User-Agent': desktopUa,
        Cookie: String(desktopFallbackRedir.headers['set-cookie']?.[0] || '').split(';')[0]
      }
    });
    assert.equal(desktopFallback.status, 200);
  } finally {
    await remoteServer.stop();
    await new Promise((resolve) => upstream.close(resolve));
  }
});

test('Remote plugin: getSharedAuthBundle, authEpoch rotation, Cloudflare-priority pcWeb card & deactivate offline state', async () => {
  const harness = createMockHostHarness();
  try {
    const { port: bridgePort } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort, hostToken: harness.bridge.hostToken });

    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });
    const remoteSvc = harness.bus.getServiceProxy('remote');

    // Service must be provided cleanly on startup
    const bundle1 = await remoteSvc.getSharedAuthBundle();
    assert.equal(bundle1.ok, true);
    assert.equal(bundle1.authEpoch, 1);
    assert.ok(typeof bundle1.token === 'string' && bundle1.token.length >= 16);
    assert.ok(typeof bundle1.confirmSecret === 'string' && bundle1.confirmSecret.length >= 16);
    assert.ok(typeof bundle1.proxySecret === 'string' && bundle1.proxySecret.length >= 32);
    assert.equal(bundle1.cloudflareEnabled, false);
    assert.equal(bundle1.tunnelPublicOrigin, '');

    // Enable cloudflare and start dryRun quick tunnel
    await harness.updatePluginSettings('agy-daddy.remote', { cloudflare: true });
    const tun = await remoteSvc.startTunnel({ dryRun: true });
    assert.equal(tun.ok, true);
    const tunOrigin = new URL(tun.publicUrl).origin;

    const bundle2 = await remoteSvc.getSharedAuthBundle();
    assert.equal(bundle2.cloudflareEnabled, true);
    assert.equal(bundle2.tunnelPublicOrigin, tunOrigin);

    // Register mock web-harness service with cloudflare + loopback URLs -> Cloudflare prioritized
    const mockWebStatus = {
      ok: true,
      running: true,
      host: '127.0.0.1',
      port: 18767,
      url: 'http://127.0.0.1:18767',
      pairingUrl: `http://127.0.0.1:18767/?token=${bundle2.token}`,
      primaryChannel: 'cloudflare',
      primaryUrl: `${tunOrigin}/pc/`,
      channels: { loopback: true, cloudflare: true },
      urls: {
        loopback: 'http://127.0.0.1:18767',
        cloudflare: `${tunOrigin}/pc/`
      },
      authUrls: {
        loopback: `http://127.0.0.1:18767/?token=${bundle2.token}`,
        cloudflare: `${tunOrigin}/pc/?token=${bundle2.token}`
      },
      cloudflareState: { mode: 'shared_ready', tunnelMode: 'quick' }
    };
    harness.bus.provideService('agy-daddy.web', 'web-harness', {
      getStatus: () => mockWebStatus
    }, { realm: 'node' });
    harness.bus.setState('agy-daddy.web', 'state:web.status@1', {
      ok: true,
      running: true,
      port: 18767,
      primaryChannel: 'cloudflare',
      primaryUrl: `${tunOrigin}/pc/`
    });

    const shadow = harness.mockDoc.getElementById('agy-daddy-host').shadowRoot;
    const bodyEl = shadow.querySelector('[data-agy-slot="popover:agy-daddy.remote:remote-panel"]');
    const unitBtn = shadow.querySelector('[data-unit-id="remote"]');
    unitBtn.click();

    assert.ok(await waitUntil(() => bodyEl.querySelector('[data-remote-entry-channel="cloudflare"]')?.textContent === 'Cloudflare'));
    assert.equal(bodyEl.querySelector('[data-remote-pcweb-card="true"]'), null, 'PC Web and Mobile must be merged into one unified entry card');
    assert.equal(bodyEl.querySelector('[data-remote-url-input="true"]'), null, 'Entry URL input must be hidden');
    assert.equal(bodyEl.querySelector('[data-remote-pcweb-url-input="true"]'), null, 'PC Web URL input must be hidden');
    assert.equal(bodyEl.querySelector('[data-remote-pcweb-status]')?.getAttribute('data-remote-pcweb-status'), 'running');
    assert.equal(bodyEl.querySelector('[data-remote-pcweb-sync="true"]'), null);

    // getStatus().pcWeb must scrub token while getPairingBundle().pcWeb keeps pairingUrl
    const st = await remoteSvc.getStatus();
    assert.equal(st.pcWeb.primaryChannel, 'cloudflare');
    assert.equal(st.pcWeb.url, `${tunOrigin}/pc/`);
    assert.equal('pairingUrl' in st.pcWeb, false);

    const pair = await remoteSvc.getPairingBundle();
    assert.equal(pair.pcWeb.primaryChannel, 'cloudflare');
    assert.equal(pair.pcWeb.pairingUrl, `${tunOrigin}/pc/?token=${bundle2.token}`);

    // rotateToken increments authEpoch
    const rotated = await remoteSvc.rotateToken();
    assert.equal(rotated.ok, true);
    assert.equal(rotated.authEpoch, 2);
    const bundle3 = await remoteSvc.getSharedAuthBundle();
    assert.equal(bundle3.authEpoch, 2);
    assert.notEqual(bundle3.token, bundle2.token);

    // Subscribe to state:remote.status@1 to verify deactivate publishes offline state
    let lastRemoteState = null;
    harness.bus.subscribeState('test.watcher', 'state:remote.status@1', (val) => {
      lastRemoteState = val;
    });
    await harness.unloadPlugin('agy-daddy.remote');
    assert.equal(lastRemoteState?.running, false);
    assert.equal(lastRemoteState?.deactivated, true);
    harness.assertCleanDispose('agy-daddy.remote');
  } finally {
    await harness.cleanup();
  }
});

test('HUB-296: Named Tunnel fallback, Bonjour/LAN/legacy_standalone pcWeb selection, /sync-pc-web-channels, and renderer live refresh/copy', async () => {
  const os = require('node:os');
  const { isLanIp } = require('../src/tunnel-security');
  const harness = createMockHostHarness();
  const copiedTexts = [];
  harness.mockDoc.defaultView = {
    navigator: {
      clipboard: {
        writeText(text) {
          copiedTexts.push(String(text));
          return Promise.resolve();
        }
      }
    }
  };

  try {
    const { port: bridgePort } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort, hostToken: harness.bridge.hostToken });

    // Load real web + remote plugins
    const webPluginDir = path.resolve(PLUGIN_ROOT, '..', 'agy-daddy-plugin-web');
    const loadedWeb = await harness.loadAndRunPlugin(webPluginDir, { trustLevel: 'T0' });
    const loadedRemote = await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });
    const remoteSvc = harness.bus.getServiceProxy('remote');
    const webSvc = harness.bus.getServiceProxy('web-harness');

    const shadow = harness.mockDoc.getElementById('agy-daddy-host').shadowRoot;
    const bodyEl = shadow.querySelector('[data-agy-slot="popover:agy-daddy.remote:remote-panel"]');
    shadow.querySelector('[data-unit-id="remote"]').click();

    // Initially both remote & web are loopback-only -> no sync button yet, single unified entry card with hidden URL
    assert.ok(await waitUntil(() => bodyEl.querySelector('[data-remote-pcweb-status]')?.getAttribute('data-remote-pcweb-status') === 'running'));
    assert.equal(bodyEl.querySelector('[data-remote-entry-channel]')?.getAttribute('data-remote-entry-channel'), 'loopback');
    assert.equal(bodyEl.querySelector('[data-remote-pcweb-sync="true"]'), null);
    assert.equal(bodyEl.querySelector('[data-remote-url-input="true"]'), null);
    assert.equal(bodyEl.querySelector('[data-remote-pcweb-url-input="true"]'), null);
    assert.equal(bodyEl.querySelector('[data-remote-pcweb-card="true"]'), null);
    bodyEl.querySelector('[data-remote-copy-url="true"]').click();
    assert.match(copiedTexts[copiedTexts.length - 1], /^http:\/\/127\.0\.0\.1:\d+\/\?t=/);

    // Enable bonjour on remote ONLY while web remains loopback-only
    await harness.updatePluginSettings('agy-daddy.remote', { bonjour: true });
    assert.ok(await waitUntil(() => bodyEl.querySelector('[data-remote-pcweb-sync="true"]') !== null));
    assert.ok(bodyEl.querySelector('[data-remote-pcweb-sync-hint="true"]'));

    // Remote HTTP server must NOT expose /sync-pc-web-channels
    const remoteSt1 = await remoteSvc.getStatus();
    const remoteToken = await remoteSvc.getPairingToken();
    const remoteSyncAttempt = await httpRequest(`${remoteSt1.url}/sync-pc-web-channels`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${remoteToken}` },
      body: {}
    });
    assert.equal(remoteSyncAttempt.status, 404);

    // Click "同步远程通道" button in renderer -> invokes bridge /sync-pc-web-channels and clears sync button
    bodyEl.querySelector('[data-remote-pcweb-sync="true"]').click();
    const expectedBonjourPrefix = `http://${os.hostname().replace(/\.local$/i, '')}.local:`;
    assert.ok(await waitUntil(() => bodyEl.querySelector('[data-remote-pcweb-sync="true"]') === null));
    assert.equal(bodyEl.querySelector('[data-remote-entry-channel]')?.getAttribute('data-remote-entry-channel'), 'bonjour');

    bodyEl.querySelector('[data-remote-copy-url="true"]').click();
    const syncedCopied = copiedTexts[copiedTexts.length - 1];
    assert.ok(syncedCopied.startsWith(expectedBonjourPrefix));
    assert.equal(syncedCopied.includes('127.0.0.1'), false);

    // Also verify web-harness status reflects non-loopback pairingUrl
    const webStAfterSync = await webSvc.getStatus();
    assert.equal(webStAfterSync.primaryChannel, 'bonjour');
    assert.ok(webStAfterSync.pairingUrl.startsWith(expectedBonjourPrefix));

    // Verify Named Tunnel mode: when cfState.publicUrl is empty in named mode, getTunnelPublicOrigin falls back to tunnelHostname
    const validNamedPayload = Buffer.from(JSON.stringify({ a: 'acc1', t: 'tun1', s: 'sec1' })).toString('base64');
    await harness.updatePluginSettings('agy-daddy.remote', {
      cloudflare: true,
      tunnelMode: 'named',
      tunnelToken: validNamedPayload,
      tunnelHostname: 'https://named-ag.example.com'
    });
    const namedStart = await remoteSvc.startTunnel({ mode: 'named', dryRun: true });
    assert.equal(namedStart.ok, true);
    const namedBundle = await remoteSvc.getSharedAuthBundle();
    assert.equal(namedBundle.tunnelPublicOrigin, 'https://named-ag.example.com');

    // Verify state:remote.status@1 update triggers refresh and copies updated Cloudflare unified entry URL
    await harness.updatePluginSettings('agy-daddy.web', { cloudflare: true });
    assert.ok(await waitUntil(() =>
      bodyEl.querySelector('[data-remote-entry-channel]')?.getAttribute('data-remote-entry-channel') === 'cloudflare' &&
      bodyEl.querySelector('[data-remote-pcweb-sync="true"]') === null
    ));
    bodyEl.querySelector('[data-remote-copy-url="true"]').click();
    assert.match(copiedTexts[copiedTexts.length - 1], /^https:\/\/named-ag\.example\.com\/\?t=/);

    // Unload web and verify legacy_standalone + LAN selection in remote normalizePcWebInfo via mock web-harness
    await harness.unloadPlugin('agy-daddy.web');
    assert.ok(loadedWeb);
    assert.ok(loadedRemote);

    let mockCustomWeb = {
      ok: true,
      running: true,
      host: '127.0.0.1',
      port: 18767,
      tunnelHostname: 'https://legacy-pc.example.com',
      cloudflareState: { mode: 'legacy_standalone', publicOrigin: 'https://legacy-pc.example.com' },
      channels: { loopback: true, cloudflare: true },
      urls: {
        loopback: 'http://127.0.0.1:18767',
        cloudflare: 'https://legacy-pc.example.com'
      },
      authUrls: {
        loopback: 'http://127.0.0.1:18767/?token=tok_leg',
        cloudflare: 'https://legacy-pc.example.com/?token=tok_leg'
      }
    };
    harness.bus.provideService('agy-daddy.web', 'web-harness', {
      getStatus: () => mockCustomWeb
    }, { realm: 'node' });

    const legacySt = await remoteSvc.getPcWebStatus();
    assert.equal(legacySt.running, true);
    assert.equal(legacySt.primaryChannel, 'cloudflare');
    assert.equal(legacySt.pairingUrl, 'https://legacy-pc.example.com/?token=tok_leg');
    const legacyOpen = await remoteSvc.openPcWeb();
    assert.equal(legacyOpen.ok, true);
    assert.equal(legacyOpen.url, 'https://legacy-pc.example.com/?token=tok_leg');

    // If a local LAN IP exists on this host, verify LAN pcWeb selection works cleanly
    const lanIp = Object.values(os.networkInterfaces())
      .flat()
      .find((i) => i && !i.internal && i.family === 'IPv4' && isLanIp(i.address))?.address;
    if (lanIp) {
      mockCustomWeb = {
        ok: true,
        running: true,
        host: '0.0.0.0',
        port: 18767,
        channels: { loopback: true, lan: true },
        urls: { loopback: 'http://127.0.0.1:18767', lan: `http://${lanIp}:18767` },
        authUrls: { loopback: 'http://127.0.0.1:18767/?token=tok_lan', lan: `http://${lanIp}:18767/?token=tok_lan` }
      };
      const lanSt = await remoteSvc.getPcWebStatus();
      assert.equal(lanSt.primaryChannel, 'lan');
      assert.equal(lanSt.pairingUrl, `http://${lanIp}:18767/?token=tok_lan`);
    }

    await harness.unloadPlugin('agy-daddy.remote');
    harness.assertCleanDispose('agy-daddy.remote');

    // Verify Tailscale IPv6 & *.ts.net normalization in isAllowedPcWebUrl / normalizePcWebInfo
    const { isAllowedPcWebUrl, normalizePcWebInfo, normalizeIpOrHost } = require('../src/node');
    assert.equal(normalizeIpOrHost('FD7A:115C:A1E0:0:0:0:0:1%utun4'), 'fd7a:115c:a1e0::1');
    const tsAllowCtx = {
      localTailscaleIps: new Set([normalizeIpOrHost('fd7a:115c:a1e0:0:0:0:0:1%utun4')]),
      tailscaleHttpsOrigin: 'https://MY-MAC.TAIL1234.TS.NET'
    };
    assert.equal(
      isAllowedPcWebUrl('http://[fd7a:115c:a1e0::1]:18767/?token=t', tsAllowCtx),
      true
    );
    assert.equal(
      isAllowedPcWebUrl('https://my-mac.tail1234.ts.net:18767/?token=t', tsAllowCtx),
      true
    );
    assert.equal(
      isAllowedPcWebUrl('https://attacker.ts.net/?token=t', tsAllowCtx),
      false
    );
    const tsV6Info = normalizePcWebInfo({
      ok: true,
      running: true,
      host: '0.0.0.0',
      port: 18767,
      channels: { loopback: true, tailscale: true },
      urls: { loopback: 'http://127.0.0.1:18767', tailscale: 'http://[fd7a:115c:a1e0:0:0:0:0:1]:18767' },
      authUrls: { loopback: 'http://127.0.0.1:18767/?token=tok_ts', tailscale: 'http://[fd7a:115c:a1e0:0:0:0:0:1]:18767/?token=tok_ts' }
    }, tsAllowCtx);
    assert.equal(tsV6Info.primaryChannel, 'tailscale');
    assert.equal(tsV6Info.pairingUrl, 'http://[fd7a:115c:a1e0:0:0:0:0:1]:18767/?token=tok_ts');
    assert.equal(tsV6Info.urls.loopback, 'http://127.0.0.1:18767');
    assert.equal(tsV6Info.urls.tailscale, 'http://[fd7a:115c:a1e0:0:0:0:0:1]:18767');
    assert.equal(tsV6Info.authUrls.loopback, 'http://127.0.0.1:18767/?token=tok_ts');
    assert.equal(tsV6Info.authUrls.tailscale, 'http://[fd7a:115c:a1e0:0:0:0:0:1]:18767/?token=tok_ts');
  } finally {
    await harness.cleanup();
  }
});

test('Remote popover: mobile & PC Web independent channel switcher updates QR, URL, copy, and /open-remote /open-pc-web', async () => {
  const os = require('node:os');
  const harness = createMockHostHarness();
  const copiedTexts = [];
  harness.mockDoc.defaultView = {
    navigator: {
      clipboard: {
        writeText(text) {
          copiedTexts.push(String(text));
          return Promise.resolve();
        }
      }
    }
  };

  try {
    const { port: bridgePort } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort, hostToken: harness.bridge.hostToken });

    const loaded = await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });
    const remoteSvc = harness.bus.getServiceProxy('remote');

    const shadow = harness.mockDoc.getElementById('agy-daddy-host').shadowRoot;
    const bodyEl = shadow.querySelector('[data-agy-slot="popover:agy-daddy.remote:remote-panel"]');
    shadow.querySelector('[data-unit-id="remote"]').click();

    // Initially only loopback is available -> no mobile channel switcher bar yet, mobile QR & open button present
    assert.ok(await waitUntil(() => bodyEl.querySelector('[data-remote-mobile-qr="true"]')?.innerHTML.includes('<svg')));
    assert.equal(bodyEl.querySelector('[data-remote-pin-badge]')?.getAttribute('data-remote-pin-badge'), 'disabled');
    assert.equal(bodyEl.querySelector('[data-remote-mobile-channel-switch="true"]'), null);
    assert.ok(bodyEl.querySelector('[data-remote-mobile-open="true"]'));

    // Enable PIN -> remote panel badge updates to enabled and getSharedAuthBundle exposes pinConfig
    await harness.updatePluginSettings('agy-daddy.remote', { pinEnabled: true, accessPin: '4321' });
    assert.ok(await waitUntil(() => bodyEl.querySelector('[data-remote-pin-badge]')?.getAttribute('data-remote-pin-badge') === 'enabled'));
    const pinBundle = await remoteSvc.getSharedAuthBundle();
    assert.equal(pinBundle.pinConfig?.enabled, true);
    assert.ok(pinBundle.pinConfig?.pinHash && pinBundle.pinConfig?.pinSalt);
    await harness.updatePluginSettings('agy-daddy.remote', { pinEnabled: false });
    assert.ok(await waitUntil(() => bodyEl.querySelector('[data-remote-pin-badge]')?.getAttribute('data-remote-pin-badge') === 'disabled'));

    // Enable bonjour + cloudflare (Named Tunnel) so Mobile has cloudflare + bonjour + loopback
    const validNamedPayload = Buffer.from(JSON.stringify({ a: 'acc_sw', t: 'tun_sw', s: 'sec_sw' })).toString('base64');
    await harness.updatePluginSettings('agy-daddy.remote', {
      bonjour: true,
      cloudflare: true,
      tunnelMode: 'named',
      tunnelToken: validNamedPayload,
      tunnelHostname: 'https://switch-ag.example.com'
    });
    const started = await remoteSvc.startTunnel({ mode: 'named', dryRun: true });
    assert.equal(started.ok, true);

    const bonjourHost = `${os.hostname().replace(/\.local$/i, '')}.local`;
    const bundle = await remoteSvc.getSharedAuthBundle();
    const mockWebStatus = {
      ok: true,
      running: true,
      host: '0.0.0.0',
      port: 18767,
      url: 'http://127.0.0.1:18767',
      pairingUrl: `https://switch-ag.example.com/pc/?token=${bundle.token}`,
      primaryChannel: 'cloudflare',
      primaryUrl: 'https://switch-ag.example.com/pc/',
      channels: { loopback: true, bonjour: true, cloudflare: true },
      urls: {
        loopback: 'http://127.0.0.1:18767',
        bonjour: `http://${bonjourHost}:18767`,
        cloudflare: 'https://switch-ag.example.com/pc/'
      },
      authUrls: {
        loopback: `http://127.0.0.1:18767/?token=${bundle.token}`,
        bonjour: `http://${bonjourHost}:18767/?token=${bundle.token}`,
        cloudflare: `https://switch-ag.example.com/pc/?token=${bundle.token}`
      },
      cloudflareState: { mode: 'shared_ready', tunnelMode: 'named' }
    };
    harness.bus.provideService('agy-daddy.web', 'web-harness', {
      getStatus: () => mockWebStatus
    }, { realm: 'node' });
    harness.bus.setState('agy-daddy.web', 'state:web.status@1', {
      ok: true,
      running: true,
      port: 18767,
      primaryChannel: 'cloudflare',
      primaryUrl: 'https://switch-ag.example.com/pc/'
    });

    // Wait for unified channel switcher to render; PC Web must NOT render a duplicate switcher or QR
    assert.ok(await waitUntil(() =>
      bodyEl.querySelector('[data-remote-channel-switch="true"]') !== null &&
      bodyEl.querySelector('[data-remote-mobile-channel-switch="true"]') !== null &&
      bodyEl.querySelector('[data-remote-mobile-qr="true"]')?.innerHTML.includes('<svg')
    ));
    assert.equal(bodyEl.querySelector('[data-remote-pcweb-channel-switch="true"]'), null);
    assert.equal(bodyEl.querySelector('[data-remote-pcweb-qr="true"]'), null);

    // Security check: getStatus().pcWeb exposes clean urls only, never pairingUrl or authUrls
    const st = await remoteSvc.getStatus();
    assert.equal('pairingUrl' in st.pcWeb, false);
    assert.equal('authUrls' in st.pcWeb, false);
    assert.equal(st.pcWeb.urls.loopback, 'http://127.0.0.1:18767');
    assert.equal(st.pcWeb.urls.cloudflare, 'https://switch-ag.example.com/pc/');
    assert.equal(st.pcWeb.urls.bonjour, `http://${bonjourHost}:18767`);

    // Pairing bundle includes per-channel qrSvgs for mobile only (PC Web QR removed)
    const pair = await remoteSvc.getPairingBundle();
    assert.match(pair.qrSvgs.cloudflare, /<svg/);
    assert.match(pair.qrSvgs.bonjour, /<svg/);
    assert.match(pair.qrSvgs.loopback, /<svg/);
    assert.notEqual(pair.qrSvgs.cloudflare, pair.qrSvgs.loopback);
    assert.equal('qrSvg' in pair.pcWeb, false);
    assert.equal('qrSvgs' in pair.pcWeb, false);

    // Default active channel is cloudflare on the unified entry card (no separate PC Web card or visible URL input)
    assert.equal(bodyEl.querySelector('[data-remote-entry-card="true"]') !== null, true);
    assert.equal(bodyEl.querySelector('[data-remote-pcweb-card="true"]'), null);
    assert.equal(bodyEl.querySelector('[data-remote-url-input="true"]'), null);
    assert.equal(bodyEl.querySelector('[data-remote-pcweb-url-input="true"]'), null);
    assert.equal(bodyEl.querySelector('[data-remote-entry-channel]')?.getAttribute('data-remote-entry-channel'), 'cloudflare');
    assert.equal(bodyEl.querySelector('[data-remote-mobile-channel]')?.getAttribute('data-remote-mobile-channel'), 'cloudflare');
    assert.equal(bodyEl.querySelector('[data-remote-mobile-qr="true"]').innerHTML, pair.qrSvgs.cloudflare);
    assert.equal(bodyEl.querySelector('[data-remote-pcweb-qr="true"]'), null);

    // 1. Switch unified channel to loopback -> QR & copied unified URL update together
    bodyEl.querySelector('[data-remote-channel-option="loopback"]').click();
    assert.equal(bodyEl.querySelector('[data-remote-primary-channel]')?.getAttribute('data-remote-primary-channel'), 'loopback');
    assert.equal(bodyEl.querySelector('[data-remote-entry-channel]')?.getAttribute('data-remote-entry-channel'), 'loopback');
    assert.equal(bodyEl.querySelector('[data-remote-mobile-channel]')?.getAttribute('data-remote-mobile-channel'), 'loopback');
    assert.equal(bodyEl.querySelector('[data-remote-channel-option="loopback"]')?.getAttribute('data-active'), 'true');
    assert.equal(bodyEl.querySelector('[data-remote-mobile-qr="true"]').innerHTML, pair.qrSvgs.loopback);
    assert.equal(bodyEl.querySelector('[data-remote-pcweb-sync="true"]'), null, 'Switching channel to loopback must not trigger sync-channels warning');

    bodyEl.querySelector('[data-remote-copy-url="true"]').click();
    assert.equal(copiedTexts[copiedTexts.length - 1], pair.urls.loopback);

    // Clicking open button opens the selected channel via /open-remote
    const openMobileLoopback = await fetch(`http://127.0.0.1:${bridgePort}/plugins/agy-daddy.remote/open-remote`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-AGY-Plugin-Token': loaded.pluginToken
      },
      body: JSON.stringify({ channel: 'loopback' })
    }).then((r) => r.json());
    assert.equal(openMobileLoopback.ok, true);
    assert.equal(openMobileLoopback.channel, 'loopback');
    assert.equal(openMobileLoopback.url, pair.urls.loopback);

    const openMobileBonjour = await remoteSvc.openRemote({ channel: 'bonjour' });
    assert.equal(openMobileBonjour.ok, true);
    assert.equal(openMobileBonjour.channel, 'bonjour');
    assert.equal(openMobileBonjour.url, pair.urls.bonjour);

    const openMobileDisabled = await remoteSvc.openRemote({ channel: 'tailscale' });
    assert.equal(openMobileDisabled.ok, false);
    assert.equal(openMobileDisabled.error, 'REMOTE_CHANNEL_UNAVAILABLE');

    // 2. Switch unified channel to bonjour -> unified entry channel & copy update
    bodyEl.querySelector('[data-remote-channel-option="bonjour"]').click();
    assert.equal(bodyEl.querySelector('[data-remote-entry-channel]')?.getAttribute('data-remote-entry-channel'), 'bonjour');
    assert.equal(bodyEl.querySelector('[data-remote-mobile-channel]')?.getAttribute('data-remote-mobile-channel'), 'bonjour');
    bodyEl.querySelector('[data-remote-copy-url="true"]').click();
    assert.equal(copiedTexts[copiedTexts.length - 1], pair.urls.bonjour);

    const openPcLoopback = await fetch(`http://127.0.0.1:${bridgePort}/plugins/agy-daddy.remote/open-pc-web`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-AGY-Plugin-Token': loaded.pluginToken
      },
      body: JSON.stringify({ channel: 'loopback' })
    }).then((r) => r.json());
    assert.equal(openPcLoopback.ok, true);
    assert.equal(openPcLoopback.channel, 'loopback');
    assert.equal(openPcLoopback.url, pair.pcWeb.authUrls.loopback);

    const openPcBonjour = await remoteSvc.openPcWeb({ channel: 'bonjour' });
    assert.equal(openPcBonjour.ok, true);
    assert.equal(openPcBonjour.channel, 'bonjour');
    assert.equal(openPcBonjour.url, pair.pcWeb.authUrls.bonjour);

    const openPcDisabled = await remoteSvc.openPcWeb({ channel: 'tailscale' });
    assert.equal(openPcDisabled.ok, false);
    assert.equal(openPcDisabled.error, 'PC_WEB_CHANNEL_UNAVAILABLE');

    // 3. Switch to bonjour, then disable bonjour in settings -> gracefully falls back to cloudflare
    bodyEl.querySelector('[data-remote-mobile-channel-option="bonjour"]').click();
    assert.equal(bodyEl.querySelector('[data-remote-mobile-channel]')?.getAttribute('data-remote-mobile-channel'), 'bonjour');
    await harness.updatePluginSettings('agy-daddy.remote', { bonjour: false });
    assert.ok(await waitUntil(() =>
      bodyEl.querySelector('[data-remote-mobile-channel]')?.getAttribute('data-remote-mobile-channel') === 'cloudflare' &&
      bodyEl.querySelector('[data-remote-mobile-channel-option="bonjour"]') === null
    ));

    // Verify DOM click handler on unified open button triggers feedback without throwing
    bodyEl.querySelector('[data-remote-entry-open="true"]').click();
    assert.ok(await waitUntil(() =>
      bodyEl.querySelector('[data-remote-entry-open="true"]')?.textContent === '已打开'
    ));

    // Ensure reserved negative contract still holds: no [data-remote-channel] toggle attributes in popover
    assert.equal(bodyEl.querySelector('[data-remote-channel]'), null);

    await harness.unloadPlugin('agy-daddy.remote');
    harness.assertCleanDispose('agy-daddy.remote');
  } finally {
    await harness.cleanup();
  }
});
