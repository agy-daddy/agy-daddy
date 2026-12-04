'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { MobileRemoteServer, SECURITY_HEADERS } = require('../src/pwa-server');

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
        resolve({ status: res.statusCode, headers: res.headers, text });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

test('Remote CSP tightens static defaults and issues per-request nonce + narrowed connect-src across PWA, static index, and landing pages', async (t) => {
  const staticCsp = SECURITY_HEADERS['Content-Security-Policy'];
  assert.doesNotMatch(staticCsp, /script-src[^;]*'unsafe-inline'/);
  assert.doesNotMatch(staticCsp, /connect-src[^;]*\shttps?:(?:\s|;|$)/);
  assert.doesNotMatch(staticCsp, /127\.0\.0\.1:\*/);
  assert.match(staticCsp, /object-src 'none'/);
  assert.match(staticCsp, /base-uri 'none'/);
  assert.match(staticCsp, /form-action 'self'/);
  assert.match(staticCsp, /frame-ancestors 'none'/);

  const token = 'remote-csp-token-12345';
  const staticDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-remote-csp-'));
  t.after(() => fs.rmSync(staticDir, { recursive: true, force: true }));
  fs.writeFileSync(
    path.join(staticDir, 'index.html'),
    '<!doctype html><html><head><script>window.__boot=1;</script></head><body><div id="root"></div><script>window.__boot2=2;</script></body></html>'
  );

  const srv = new MobileRemoteServer({
    port: 0,
    host: '127.0.0.1',
    staticDir,
    token,
    getToken: () => token,
    getChannels: () => ({ loopback: true, lan: true, cloudflare: true }),
    getTunnelHostname: () => 'https://demo.trycloudflare.com',
    getChannelEntries: (_tok, ctx) => {
      if (ctx?.unauthenticated) {
        return { tunnelMode: 'quick', writeEnabled: false, entries: [] };
      }
      return {
        tunnelMode: 'quick',
        writeEnabled: false,
        entries: [
          {
            key: 'lan',
            origin: 'http://192.168.1.50:18765',
            probeUrl: 'http://192.168.1.50:18765/api/ping',
            fallbackProbeUrl: 'http://192.168.1.50:18765/api/ping-gif'
          },
          {
            key: 'cloudflare',
            origin: 'https://demo.trycloudflare.com',
            probeUrl: 'https://demo.trycloudflare.com/api/ping'
          }
        ]
      };
    },
    getSnapshot: async () => ({ ok: true, panels: {} })
  });

  const info = await srv.start();
  t.after(async () => { await srv.stop(); });
  const base = `http://127.0.0.1:${info.port}`;

  // 1. Static dist/web index.html gets unique per-request nonce on all inline <script> tags and narrowed connect-src
  const pwa1 = await httpRequest(`${base}/?enter=1`);
  const pwa2 = await httpRequest(`${base}/?enter=1`);
  assert.equal(pwa1.status, 200);
  const pwaCsp1 = String(pwa1.headers['content-security-policy'] || '');
  const pwaCsp2 = String(pwa2.headers['content-security-policy'] || '');
  assert.doesNotMatch(pwaCsp1, /script-src[^;]*'unsafe-inline'/);
  assert.doesNotMatch(pwaCsp1, /connect-src[^;]*\shttps?:(?:\s|;|$)/);
  assert.doesNotMatch(pwaCsp1, /connect-src[^;]*\swss?:(?:\s|;|$)/);
  const pwaNonce1 = pwaCsp1.match(/script-src 'self' 'nonce-([^']+)'/)?.[1];
  const pwaNonce2 = pwaCsp2.match(/script-src 'self' 'nonce-([^']+)'/)?.[1];
  assert.ok(pwaNonce1 && pwaNonce2 && pwaNonce1 !== pwaNonce2, 'PWA index.html must issue fresh nonce per request');
  const scriptMatches = Array.from(pwa1.text.matchAll(/<script\b([^>]*)>/gi));
  assert.equal(scriptMatches.length, 2);
  for (const m of scriptMatches) {
    assert.ok(m[1].includes(`nonce="${pwaNonce1}"`), 'Every script tag in served index.html must carry the response nonce');
  }
  assert.match(pwaCsp1, /http:\/\/192\.168\.1\.50:18765/);
  assert.match(pwaCsp1, /https:\/\/demo\.trycloudflare\.com/);
  assert.match(pwaCsp1, new RegExp(`ws://127\\.0\\.0\\.1:${info.port}`));
  assert.match(pwaCsp1, /object-src 'none'/);
  assert.match(pwaCsp1, /base-uri 'none'/);
  assert.match(pwaCsp1, /form-action 'self'/);
  assert.match(pwaCsp1, /frame-ancestors 'none'/);

  // 2. Fallback generatePwaHtml (when staticDir is disabled) also emits matching script nonce and strict CSP
  srv.staticDir = '';
  const fbRes = await httpRequest(`${base}/?enter=1`);
  assert.equal(fbRes.status, 200);
  const fbCsp = String(fbRes.headers['content-security-policy'] || '');
  const fbNonce = fbCsp.match(/script-src 'self' 'nonce-([^']+)'/)?.[1];
  assert.ok(fbNonce);
  assert.ok(fbRes.text.includes(`<script nonce="${fbNonce}">`));
  assert.doesNotMatch(fbRes.text, /\son[a-z]+=/i);

  // 3. Landing page (/entry): unauthenticated leaks zero LAN origins in CSP; authenticated includes channel origins for probes
  const unauthLanding = await httpRequest(`${base}/entry`);
  assert.equal(unauthLanding.status, 200);
  const unauthCsp = String(unauthLanding.headers['content-security-policy'] || '');
  assert.doesNotMatch(unauthCsp, /script-src[^;]*'unsafe-inline'/);
  assert.doesNotMatch(unauthCsp, /192\.168\.1\.50/);
  const unauthNonce = unauthCsp.match(/script-src 'self' 'nonce-([^']+)'/)?.[1];
  assert.ok(unauthNonce && unauthLanding.text.includes(`<script nonce="${unauthNonce}">`));

  const { ticket } = srv.issuePairingTicket();
  const redirRes = await httpRequest(`${base}/entry?t=${encodeURIComponent(ticket)}`);
  assert.equal(redirRes.status, 302);
  const sessionCookie = String(redirRes.headers['set-cookie']?.[0] || '').split(';')[0];
  assert.ok(sessionCookie.startsWith('agy_remote_session='));

  const authLanding = await httpRequest(`${base}/entry`, {
    headers: { Cookie: sessionCookie }
  });
  assert.equal(authLanding.status, 200);
  const authCsp = String(authLanding.headers['content-security-policy'] || '');
  assert.doesNotMatch(authCsp, /script-src[^;]*'unsafe-inline'/);
  assert.doesNotMatch(authCsp, /img-src[^;]*\shttps?:(?:\s|;|$)/);
  assert.doesNotMatch(authCsp, /connect-src[^;]*\shttps?:(?:\s|;|$)/);
  assert.match(authCsp, /img-src [^;]*http:\/\/192\.168\.1\.50:18765/);
  assert.match(authCsp, /connect-src [^;]*http:\/\/192\.168\.1\.50:18765/);
  assert.match(authCsp, /connect-src [^;]*https:\/\/demo\.trycloudflare\.com/);
  const authNonce = authCsp.match(/script-src 'self' 'nonce-([^']+)'/)?.[1];
  assert.ok(authNonce && authLanding.text.includes(`<script nonce="${authNonce}">`));
  assert.match(authCsp, /object-src 'none'/);
  assert.match(authCsp, /base-uri 'none'/);
  assert.match(authCsp, /form-action 'self'/);
  assert.match(authCsp, /frame-ancestors 'none'/);
});
