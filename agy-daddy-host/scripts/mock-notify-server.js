#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

function parseArgs(argv) {
  const args = { port: 18999, host: '127.0.0.1', logFile: null };
  for (let i = 0; i < argv.length; i++) {
    const cur = argv[i];
    if (cur === '--port' && argv[i + 1]) {
      args.port = Number(argv[++i]) || 18999;
    } else if (cur === '--host' && argv[i + 1]) {
      args.host = String(argv[++i]);
    } else if (cur === '--log-file' && argv[i + 1]) {
      args.logFile = path.resolve(argv[++i]);
    }
  }
  return args;
}

function redactPayload(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  const copy = Array.isArray(obj) ? [...obj] : { ...obj };
  for (const k of Object.keys(copy)) {
    if (/^(?:device_key|token|secret|password|authorization|x-gotify-key)$/i.test(k)) {
      copy[k] = '<REDACTED>';
    } else if (copy[k] && typeof copy[k] === 'object') {
      copy[k] = redactPayload(copy[k]);
    }
  }
  return copy;
}

function createMockNotifyServer(opts = {}) {
  const received = [];
  const logFile = opts.logFile || null;

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      let parsedBody = rawBody;
      try {
        parsedBody = rawBody ? JSON.parse(rawBody) : null;
      } catch {}

      const reqPath = (req.url || '/').split('?')[0];
      let channelKind = 'unknown';
      if (reqPath === '/push') channelKind = 'bark';
      else if (reqPath === '/message') channelKind = 'gotify';
      else if (reqPath.startsWith('/webhook')) channelKind = 'webhook';

      const record = {
        at: new Date().toISOString(),
        method: req.method,
        path: reqPath,
        channelKind,
        hasGotifyHeader: Boolean(req.headers['x-gotify-key']),
        hasSignatureHeader: Boolean(req.headers['x-agy-signature']),
        body: typeof parsedBody === 'object' ? redactPayload(parsedBody) : rawBody
      };
      received.push(record);

      const line = JSON.stringify(record);
      if (!opts.quiet) {
        console.log(`[mock-notify] ${line}`);
      }
      if (logFile) {
        try {
          fs.mkdirSync(path.dirname(logFile), { recursive: true });
          fs.appendFileSync(logFile, line + '\n', 'utf8');
        } catch {}
      }

      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, code: 200, receivedAt: record.at }));
    });
  });

  return { server, received };
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  const { server } = createMockNotifyServer({ logFile: args.logFile });
  server.listen(args.port, args.host, () => {
    const addr = server.address();
    console.log(`[mock-notify] listening on http://${args.host}:${addr.port}`);
    console.log(`[mock-notify] endpoints: POST /push (bark), POST /message (gotify), POST /webhook (webhook)`);
  });
}

module.exports = { createMockNotifyServer };
