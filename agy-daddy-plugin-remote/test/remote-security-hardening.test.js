'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const remoteSec = require('../src/tunnel-security');
const webChannel = require(path.resolve(__dirname, '../../agy-daddy-plugin-web/src/channel-config'));

test('S2: classifyRequestChannel blocks LAN/external header spoofing and matches web channel-config', () => {
  const onlyTailscale = { loopback: true, lan: false, tailscale: true, bonjour: false, cloudflare: false };
  const onlyCf = { loopback: true, lan: false, tailscale: false, bonjour: false, cloudflare: true };

  const lanReq = (headers, remoteAddress = '192.168.1.50') => ({
    headers,
    socket: { remoteAddress }
  });

  const spoofCases = [
    ['LAN normal', lanReq({}), 'lan', false],
    ['LAN spoof Host *.ts.net', lanReq({ host: 'evil.ts.net' }), 'lan', false],
    ['LAN spoof x-forwarded-host *.ts.net', lanReq({ 'x-forwarded-host': 'evil.ts.net' }), 'lan', false],
    ['LAN spoof tailscale-user-login', lanReq({ 'tailscale-user-login': 'a@b' }), 'lan', false],
    ['LAN Host *.local', lanReq({ host: 'mac.local' }), 'bonjour', false],
    ['LAN spoof cf-ray', lanReq({ 'cf-ray': '1' }), 'lan', false],
    ['LAN spoof cf-connecting-ip', lanReq({ 'cf-connecting-ip': '1.2.3.4' }), 'lan', false],
    ['LAN spoof cf-visitor', lanReq({ 'cf-visitor': '{"scheme":"https"}' }), 'lan', false],
    ['LAN spoof trycloudflare host', lanReq({ host: 'abc.trycloudflare.com' }), 'lan', false],
    ['External spoof Host *.ts.net', lanReq({ host: 'evil.ts.net' }, '8.8.8.8'), 'external', false],
    ['External spoof *.local', lanReq({ host: 'mac.local' }, '8.8.8.8'), 'external', false],
    ['External spoof cf-ray', lanReq({ 'cf-ray': '1' }, '8.8.8.8'), 'external', false]
  ];

  for (const [label, req, expectedChannel, expectedTailscaleAllowed] of spoofCases) {
    const r = remoteSec.classifyRequestChannel(req, { tunnelHostname: 'https://ag.example.com' });
    const w = webChannel.classifyRequestChannel(req, { tunnelHostname: 'https://ag.example.com' });
    assert.equal(r, expectedChannel, `${label}: remote channel mismatch`);
    assert.equal(w, expectedChannel, `${label}: web channel mismatch`);
    assert.equal(remoteSec.isChannelAllowed(r, onlyTailscale), expectedTailscaleAllowed, `${label}: allowed mismatch`);
    if (r === 'lan' || r === 'external') {
      assert.equal(remoteSec.isChannelAllowed(r, onlyCf), false, `${label}: cf-only must reject`);
    }
  }

  // Legitimate loopback tunnel & direct tailscale socket cases
  assert.equal(
    remoteSec.classifyRequestChannel({ headers: { 'cf-ray': 'ray-1' }, socket: { remoteAddress: '127.0.0.1' } }),
    'cloudflare'
  );
  assert.equal(
    remoteSec.classifyRequestChannel({ headers: { host: 'ag.example.com' }, socket: { remoteAddress: '127.0.0.1' } }, { tunnelHostname: 'https://ag.example.com' }),
    'cloudflare'
  );
  assert.equal(
    remoteSec.classifyRequestChannel({ headers: { 'x-forwarded-host': 'node.tail123.ts.net' }, socket: { remoteAddress: '::ffff:127.0.0.1' } }),
    'tailscale'
  );
  assert.equal(
    remoteSec.classifyRequestChannel({ headers: {}, socket: { remoteAddress: '100.64.10.2' } }),
    'tailscale'
  );
  assert.equal(
    remoteSec.classifyRequestChannel({ headers: {}, socket: { remoteAddress: 'fd7a:115c:a1e0::1' } }),
    'tailscale'
  );
});
