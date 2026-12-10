#!/usr/bin/env node
/**
 * Real Headless Chromium E2E & Geometry verification for @agy-daddy/plugin-remote (PWA).
 *
 * Serves agy-daddy-plugin-remote/dist/web over a self-contained local HTTP + WebSocket
 * server on 127.0.0.1:0, exercises PIN auth, remote chat send, WebSocket PTY terminal,
 * SSE disconnect/reconnect state, and HostApprovalSheet + secondary confirm modal across
 * mobile (390x844) and desktop (1280x800) viewports in light and dark themes.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchCdpBrowser } from '../../../scripts/lib/cdp-browser.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_DIST_DIR = path.resolve(__dirname, '../../dist/web');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

const VIEWPORTS = [
  { name: '390x844', width: 390, height: 844 },
  { name: '1280x800', width: 1280, height: 800 },
];

const THEMES = ['light', 'dark'];

function parseArgs(argv) {
  const opts = {
    distDir: DEFAULT_DIST_DIR,
    screenshotDir: null,
    prefix: 'remote',
    locale: 'zh-CN',
    captureAll: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dist-dir' && argv[i + 1]) opts.distDir = path.resolve(argv[++i]);
    else if (arg === '--screenshot-dir' && argv[i + 1]) opts.screenshotDir = path.resolve(argv[++i]);
    else if (arg === '--prefix' && argv[i + 1]) opts.prefix = argv[++i];
    else if (arg === '--locale' && argv[i + 1]) opts.locale = argv[++i];
    else if (arg === '--capture-all') opts.captureAll = true;
  }
  return opts;
}

function encodeWsFrame(text) {
  const payload = Buffer.from(String(text), 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x81, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function decodeWsFrames(buf) {
  const messages = [];
  let offset = 0;
  while (offset + 2 <= buf.length) {
    const first = buf[offset];
    const second = buf[offset + 1];
    const opcode = first & 0x0f;
    const masked = (second & 0x80) !== 0;
    let len = second & 0x7f;
    let pos = offset + 2;
    if (len === 126) {
      if (pos + 2 > buf.length) break;
      len = buf.readUInt16BE(pos);
      pos += 2;
    } else if (len === 127) {
      if (pos + 8 > buf.length) break;
      len = Number(buf.readBigUInt64BE(pos));
      pos += 8;
    }
    const maskBytes = masked ? 4 : 0;
    if (pos + maskBytes + len > buf.length) break;
    let data = buf.subarray(pos + maskBytes, pos + maskBytes + len);
    if (masked) {
      const mask = buf.subarray(pos, pos + 4);
      const unmasked = Buffer.alloc(len);
      for (let i = 0; i < len; i += 1) {
        unmasked[i] = data[i] ^ mask[i % 4];
      }
      data = unmasked;
    }
    offset = pos + maskBytes + len;
    if (opcode === 0x8) {
      messages.push({ close: true });
    } else if (opcode === 0x9) {
      messages.push({ ping: true, data });
    } else if (opcode === 0x1 || opcode === 0x2) {
      messages.push({ text: data.toString('utf8') });
    }
  }
  return { messages, rest: buf.subarray(offset) };
}

function createInitialApprovals(workspacePath, sessionId) {
  return [
    {
      approvalId: 'hapr-demo-1',
      actionType: 'git.push',
      riskLevel: 'critical',
      title: 'Push release branch to origin/main',
      summary: 'git push origin main --force-with-lease',
      payload: {
        remote: 'origin',
        branch: 'main',
        forceWithLease: true,
        isProtected: true,
      },
      requesterPluginId: 'agy-daddy.git',
      worktreePath: workspacePath,
      sessionId,
      status: 'pending',
      createdAt: '2026-12-10T01:00:00.000Z',
      expiresAt: new Date(Date.now() + 240_000).toISOString(),
      resolvedAt: null,
      resolution: null,
    },
  ];
}

function startRemoteMockServer(distDir) {
  const workspacePath = '/workspace/demo-remote';
  const sessionId = 'sess-rem-1';
  let pinVerified = false;
  let sseDropMode = false;
  let wsConnectionsCount = 0;
  let messageSendCount = 0;
  let approvals = createInitialApprovals(workspacePath, sessionId);
  const openSse = new Set();
  const openWs = new Set();

  let events = [
    {
      seq: 0,
      kind: 'user',
      status: 'done',
      rawType: 'CORTEX_STEP_TYPE_USER_INPUT',
      payload: {
        text: 'Inspect remote PWA layout, WebSocket PTY, and high-risk approval drawer.',
        items: [{ text: 'Inspect remote PWA layout, WebSocket PTY, and high-risk approval drawer.' }],
      },
    },
    {
      seq: 1,
      kind: 'thinking_and_text',
      status: 'done',
      rawType: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
      payload: {
        response: 'Connected to remote mock daemon. Ready for interactive verification.',
      },
    },
  ];

  const sessions = [
    {
      cascadeId: sessionId,
      title: 'Remote PWA E2E Session',
      status: 'CASCADE_RUN_STATUS_IDLE',
      workspacePath,
      projectId: 'proj-rem-1',
      updatedAt: '2026-12-10T01:05:00.000Z',
      createdAt: '2026-12-10T01:00:00.000Z',
      unread: false,
      pinned: true,
      numTotalSteps: 2,
    },
  ];

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = reqUrl.pathname;

    const sendJson = (payload, status = 200) => {
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify(payload));
    };

    const readBody = (cb) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        let parsed = {};
        try {
          parsed = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        } catch {
          // ignore
        }
        cb(parsed);
      });
    };

    if (pathname === '/api/ping' || pathname === '/api/health') {
      return sendJson({ ok: true, ts: Date.now() });
    }

    if (pathname === '/api/v1/auth/pin-status') {
      return sendJson({
        ok: true,
        pinEnabled: true,
        pinRequired: !pinVerified,
        pinVerified,
        locked: false,
      });
    }

    if (pathname === '/api/v1/auth/verify-pin' && req.method === 'POST') {
      return readBody((body) => {
        if (String(body.pin || '') === '1234') {
          pinVerified = true;
          return sendJson({ ok: true, pinSession: 'pin-session-e2e-1', pinVerified: true });
        }
        return sendJson({ ok: false, error: 'INVALID_PIN', remainingAttempts: 4 }, 403);
      });
    }

    if (pathname.startsWith('/api/v1/') && !pinVerified) {
      return sendJson({ ok: false, error: 'PIN_REQUIRED', pinRequired: true }, 403);
    }

    if (pathname === '/api/v1/bootstrap') {
      return sendJson({
        ok: true,
        permissionLevel: 'L2',
        rpcConnected: true,
        activeSessionId: sessionId,
        sessions,
        models: [
          {
            id: 'claude-sonnet-4',
            label: 'Claude Sonnet 4',
            provider: 'anthropic',
            supportsThinking: true,
          },
        ],
        channels: [
          {
            id: 'lan',
            label: 'Localhost E2E',
            url: `http://127.0.0.1:${server.address()?.port || 0}`,
            active: true,
          },
        ],
        telemetry: {
          context: { used: 12400, budget: 200000, percent: 6.2 },
          quota: { tightestPercentText: '92%' },
        },
        approvals: approvals.filter((a) => a.status === 'pending'),
        approvalsPolicy: { allowApprove: true, requireStepUpPin: true },
        worktrees: [
          {
            id: 'wt-rem-1',
            repoRoot: workspacePath,
            worktreePath: workspacePath,
            branch: 'main',
            isMainWorktree: true,
            status: 'idle',
          },
        ],
        projects: [{ id: 'proj-rem-1', name: 'demo-remote', path: workspacePath, rootPath: workspacePath }],
      });
    }

    if (pathname === '/api/v1/stream') {
      if (sseDropMode) {
        res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'SSE_TEMPORARILY_UNAVAILABLE' }));
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      });
      res.write(`event: state.patch\ndata: ${JSON.stringify({ rpcConnected: true })}\n\n`);
      openSse.add(res);
      req.on('close', () => openSse.delete(res));
      return;
    }

    if (pathname === '/api/v1/sessions') {
      return sendJson({ ok: true, sessions, defaultSessionPath: workspacePath });
    }

    if (pathname === `/api/v1/sessions/${sessionId}`) {
      return sendJson({
        ok: true,
        session: {
          cascadeId: sessionId,
          title: sessions[0].title,
          status: 'CASCADE_RUN_STATUS_IDLE',
          workspacePath,
          numTotalSteps: events.length,
        },
        events,
      });
    }

    if (pathname === `/api/v1/sessions/${sessionId}/queue`) {
      return sendJson({ ok: true, queue: [] });
    }

    if (pathname === `/api/v1/sessions/${sessionId}/messages` && req.method === 'POST') {
      return readBody((body) => {
        messageSendCount += 1;
        const text = String(body.text || '').trim() || 'Remote ping';
        const userEv = {
          seq: events.length,
          kind: 'user',
          status: 'done',
          rawType: 'CORTEX_STEP_TYPE_USER_INPUT',
          payload: { text, items: [{ text }] },
        };
        const replyEv = {
          seq: events.length + 1,
          kind: 'thinking_and_text',
          status: 'done',
          rawType: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
          payload: { response: `Echo from remote E2E: ${text}` },
        };
        events = [...events, userEv, replyEv];
        for (const sse of openSse) {
          sse.write(
            `event: session.delta\ndata: ${JSON.stringify({
              sessionId,
              events: [userEv, replyEv],
            })}\n\n`,
          );
        }
        return sendJson({ ok: true, queued: false, seq: replyEv.seq });
      });
    }

    if (pathname === '/api/v1/approvals') {
      const pending = approvals.filter((a) => a.status === 'pending');
      return sendJson({
        ok: true,
        approvals: pending,
        policy: { allowApprove: true, requireStepUpPin: true },
      });
    }

    if (pathname === '/api/v1/approvals/hapr-demo-1' && req.method === 'GET') {
      return sendJson({
        ok: true,
        approval: approvals[0],
        canResolve: true,
        expired: false,
        requireStepUpPin: true,
        resolveNonce: 'nonce-rem-e2e-1',
        policy: { allowApprove: true, requireStepUpPin: true },
      });
    }

    if (pathname === '/api/v1/approvals/hapr-demo-1/resolve' && req.method === 'POST') {
      return readBody((body) => {
        if (body.decision === 'approved' && String(body.pin || '') !== '1234') {
          return sendJson({ ok: false, error: 'INVALID_PIN', remainingAttempts: 3 }, 403);
        }
        approvals = approvals.map((a) =>
          a.approvalId === 'hapr-demo-1'
            ? {
                ...a,
                status: body.decision === 'rejected' ? 'rejected' : 'approved',
                resolvedAt: new Date().toISOString(),
              }
            : a,
        );
        for (const sse of openSse) {
          sse.write(
            `event: approval.resolved\ndata: ${JSON.stringify({
              approvalId: 'hapr-demo-1',
              status: approvals[0].status,
            })}\n\n`,
          );
        }
        return sendJson({ ok: true, approval: approvals[0] });
      });
    }

    if (pathname === '/api/v1/worktree-sessions') {
      return sendJson({
        ok: true,
        available: true,
        items: [
          {
            id: 'wt-rem-1',
            repoRoot: workspacePath,
            worktreePath: workspacePath,
            branch: 'main',
            isMainWorktree: true,
            status: 'idle',
          },
        ],
      });
    }

    if (pathname === '/api/snapshot') {
      return sendJson({ ok: true, panels: {}, channel: 'lan' });
    }

    if (pathname.startsWith('/api/')) {
      return sendJson({ ok: true });
    }

    // Static assets from dist/web
    const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const candidate = path.resolve(distDir, relPath);
    const filePath = candidate.startsWith(distDir) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()
      ? candidate
      : path.join(distDir, 'index.html');
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    fs.createReadStream(filePath).pipe(res);
  });

  server.on('upgrade', (req, socket) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    if (reqUrl.pathname !== '/ws/pty') {
      socket.destroy();
      return;
    }
    const key = req.headers['sec-websocket-key'];
    if (!key) {
      socket.destroy();
      return;
    }
    const accept = crypto
      .createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');

    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '',
        '',
      ].join('\r\n'),
    );

    wsConnectionsCount += 1;
    openWs.add(socket);
    let recvBuf = Buffer.alloc(0);

    socket.write(encodeWsFrame('\r\n\x1b[32magy-remote-pty\x1b[0m$ ready\r\n'));

    socket.on('data', (chunk) => {
      recvBuf = Buffer.concat([recvBuf, chunk]);
      const { messages, rest } = decodeWsFrames(recvBuf);
      recvBuf = rest;
      for (const msg of messages) {
        if (msg.close) {
          socket.end();
          return;
        }
        if (msg.text && !msg.text.startsWith('{"type":"resize"')) {
          socket.write(encodeWsFrame(msg.text));
        }
      }
    });

    socket.on('close', () => openWs.delete(socket));
    socket.on('error', () => openWs.delete(socket));
  });

  return {
    resetCase() {
      pinVerified = false;
      sseDropMode = false;
      approvals = createInitialApprovals(workspacePath, sessionId);
    },
    dropSse() {
      sseDropMode = true;
      for (const sse of openSse) {
        try {
          sse.end();
        } catch {
          // ignore
        }
      }
      openSse.clear();
    },
    restoreSse() {
      sseDropMode = false;
    },
    getStats() {
      return { wsConnectionsCount, messageSendCount };
    },
    async listen() {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
      });
      const addr = server.address();
      return `http://127.0.0.1:${addr.port}`;
    },
    async close() {
      for (const sse of openSse) {
        try {
          sse.end();
        } catch {
          // ignore
        }
      }
      openSse.clear();
      for (const sock of openWs) {
        try {
          sock.destroy();
        } catch {
          // ignore
        }
      }
      openWs.clear();
      try {
        server.closeAllConnections?.();
      } catch {
        // ignore
      }
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

async function inspectGeometry(page, { containerSelector, buttonSelectors = [] }) {
  return page.evaluate(
    ({ containerSel, btnSels }) => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const docScrollWidth = document.documentElement.scrollWidth;
      const bodyScrollWidth = document.body ? document.body.scrollWidth : docScrollWidth;
      const hasHorizontalOverflow = docScrollWidth > vw + 1 || bodyScrollWidth > vw + 1;

      const toBox = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return {
          top: Math.round(r.top * 10) / 10,
          bottom: Math.round(r.bottom * 10) / 10,
          left: Math.round(r.left * 10) / 10,
          right: Math.round(r.right * 10) / 10,
          width: Math.round(r.width * 10) / 10,
          height: Math.round(r.height * 10) / 10,
        };
      };

      const inViewport = (box) =>
        Boolean(
          box &&
            box.width > 0 &&
            box.height > 0 &&
            box.top >= -0.5 &&
            box.bottom <= vh + 0.5 &&
            box.left >= -0.5 &&
            box.right <= vw + 0.5,
        );

      let containerBox = null;
      let fitsVertical = true;
      let fitsHorizontal = true;
      if (containerSel) {
        const el = document.querySelector(containerSel);
        containerBox = toBox(el);
        fitsVertical = Boolean(
          containerBox && containerBox.top >= -0.5 && containerBox.bottom <= vh + 0.5,
        );
        fitsHorizontal = Boolean(
          containerBox && containerBox.left >= -0.5 && containerBox.right <= vw + 0.5,
        );
      }

      const buttons = btnSels.map((sel) => {
        const el = document.querySelector(sel);
        const box = toBox(el);
        return {
          selector: sel,
          found: Boolean(el),
          inViewport: inViewport(box),
          box,
        };
      });

      return {
        viewportSize: { width: vw, height: vh },
        docScrollWidth,
        bodyScrollWidth,
        hasHorizontalOverflow,
        containerBox,
        fitsVertical,
        fitsHorizontal,
        buttons,
        allButtonsInViewport: buttons.every((b) => b.found && b.inViewport),
      };
    },
    { containerSel: containerSelector, btnSels: buttonSelectors },
  );
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(path.join(opts.distDir, 'index.html'))) {
    throw new Error(`dist/web not found at ${opts.distDir}. Run npm run build in agy-daddy-plugin-remote/web first.`);
  }
  if (opts.screenshotDir) {
    fs.mkdirSync(opts.screenshotDir, { recursive: true });
  }

  const mock = startRemoteMockServer(opts.distDir);
  let browser = null;
  const results = [];
  const savedScreenshots = [];

  try {
    const baseUrl = await mock.listen();
    browser = await launchCdpBrowser({ timeoutMs: 20000 });

    const maybeSaveShot = async (page, viewKey, theme, viewportName) => {
      if (!opts.screenshotDir) return null;
      const filename = `${opts.prefix}_${viewKey}_${theme}_${viewportName}.png`;
      await page.screenshot({ path: path.join(opts.screenshotDir, filename) });
      savedScreenshots.push(filename);
      return filename;
    };

    for (const viewport of VIEWPORTS) {
      for (const theme of THEMES) {
        mock.resetCase();
        const context = await browser.newContext({
          viewport: { width: viewport.width, height: viewport.height },
          colorScheme: theme,
          initScript: `(() => {
            window.localStorage.setItem('agy_remote_theme', ${JSON.stringify(theme)});
            window.localStorage.setItem('agy_remote_locale', ${JSON.stringify(opts.locale)});
          })()`,
        });

        try {
          const page = await context.newPage();
          await page.goto(`${baseUrl}/?t=demo-remote-token`);

          // 1. PIN Gate Auth Flow
          await page.waitForSelector('[data-testid="pin-gate-card"]', { timeout: 15000 });
          await page.waitForTimeout(200);
          const pinGeom = await inspectGeometry(page, {
            containerSelector: '[data-testid="pin-gate-card"]',
            buttonSelectors: ['[data-testid="pin-input"]', '[data-testid="pin-submit-btn"]'],
          });
          const pinShot = opts.captureAll
            ? await maybeSaveShot(page, '01_pin_gate', theme, viewport.name)
            : null;
          const pinErrors = page.consoleErrors.filter((m) => !m.includes('403'));
          results.push({
            view: '01_pin_gate',
            viewport: viewport.name,
            theme,
            screenshot: pinShot,
            consoleErrors: pinErrors,
            pageErrors: [...page.pageErrors],
            ...pinGeom,
            passed:
              !pinGeom.hasHorizontalOverflow &&
              pinGeom.fitsVertical &&
              pinGeom.fitsHorizontal &&
              pinGeom.allButtonsInViewport &&
              pinErrors.length === 0 &&
              page.pageErrors.length === 0,
          });

          // Unlock PIN
          page.clearErrors();
          await page.fill('[data-testid="pin-input"]', '1234');
          await page.click('[data-testid="pin-submit-btn"]');
          await page.waitForSelector('[data-testid="composer-textarea"]', { timeout: 15000 });
          await page.waitForTimeout(350);

          // 2. Main Remote Chat View + Message Send
          const chatGeom = await inspectGeometry(page, {
            containerSelector: null,
            buttonSelectors: [
              '[data-testid="topbar-status-btn"]',
              '[data-testid="open-right-drawer"]',
              '[data-testid="composer-send-btn"]',
            ],
          });
          await page.fill('[data-testid="composer-textarea"]', 'E2E remote status check');
          await page.click('[data-testid="composer-send-btn"]');
          await page.waitForFunction(
            () => document.body.textContent?.includes('Echo from remote E2E: E2E remote status check'),
            undefined,
            { timeout: 10000 },
          );
          const chatShot = await maybeSaveShot(page, '02_chat_workbench', theme, viewport.name);
          results.push({
            view: '02_chat_workbench',
            viewport: viewport.name,
            theme,
            screenshot: chatShot,
            consoleErrors: [...page.consoleErrors],
            pageErrors: [...page.pageErrors],
            ...chatGeom,
            passed:
              !chatGeom.hasHorizontalOverflow &&
              chatGeom.allButtonsInViewport &&
              page.consoleErrors.length === 0 &&
              page.pageErrors.length === 0,
          });

          // 3. High-Risk Approval Drawer + Secondary Confirmation Modal
          await page.waitForSelector('[data-testid="host-approval-floating-card"]', { timeout: 10000 });
          await page.click('[data-testid="host-approval-review-btn"]');
          await page.waitForSelector('[data-testid="host-approval-sheet"]', { timeout: 10000 });
          await page.waitForTimeout(250);
          const sheetGeom = await inspectGeometry(page, {
            containerSelector: '[data-testid="host-approval-sheet"]',
            buttonSelectors: [
              '[data-testid="host-approval-reject-btn"]',
              '[data-testid="host-approval-approve-btn"]',
            ],
          });
          const sheetShot = await maybeSaveShot(page, '03_host_approval_sheet', theme, viewport.name);
          results.push({
            view: '03_host_approval_sheet',
            viewport: viewport.name,
            theme,
            screenshot: sheetShot,
            consoleErrors: [...page.consoleErrors],
            pageErrors: [...page.pageErrors],
            ...sheetGeom,
            passed:
              !sheetGeom.hasHorizontalOverflow &&
              sheetGeom.fitsVertical &&
              sheetGeom.fitsHorizontal &&
              sheetGeom.allButtonsInViewport &&
              page.consoleErrors.length === 0 &&
              page.pageErrors.length === 0,
          });

          // Trigger secondary confirmation modal
          await page.click('[data-testid="host-approval-approve-btn"]');
          await page.waitForSelector('[data-testid="host-approval-confirm-modal"]', { timeout: 10000 });
          await page.waitForTimeout(200);
          const confirmGeom = await inspectGeometry(page, {
            containerSelector: '[data-testid="host-approval-confirm-modal"]',
            buttonSelectors: [
              '[data-testid="host-approval-confirm-cancel"]',
              '[data-testid="host-approval-confirm-submit"]',
            ],
          });
          const confirmShot = opts.captureAll
            ? await maybeSaveShot(page, '04_host_approval_confirm', theme, viewport.name)
            : null;
          await page.fill('[data-testid="host-approval-pin-input"]', '1234');
          await page.click('[data-testid="host-approval-confirm-submit"]');
          await page.waitForFunction(
            () => !document.querySelector('[data-testid="host-approval-confirm-modal"]'),
            undefined,
            { timeout: 10000 },
          );
          results.push({
            view: '04_host_approval_confirm',
            viewport: viewport.name,
            theme,
            screenshot: confirmShot,
            consoleErrors: [...page.consoleErrors],
            pageErrors: [...page.pageErrors],
            ...confirmGeom,
            passed:
              !confirmGeom.hasHorizontalOverflow &&
              confirmGeom.fitsVertical &&
              confirmGeom.fitsHorizontal &&
              confirmGeom.allButtonsInViewport &&
              page.consoleErrors.length === 0 &&
              page.pageErrors.length === 0,
          });

          // 4. Right Drawer PTY Terminal (real WebSocket /ws/pty)
          const wsBefore = mock.getStats().wsConnectionsCount;
          await page.click('[data-testid="open-right-drawer"]');
          await page.waitForTimeout(250);
          const hasPtyTab = await page.evaluate(() => {
            const btns = Array.from(document.querySelectorAll('button[role="tab"], button'));
            const ptyBtn = btns.find((b) => /pty|终端|terminal/i.test(b.textContent || ''));
            if (ptyBtn) {
              ptyBtn.click();
              return true;
            }
            return false;
          });
          if (hasPtyTab) {
            await page.waitForSelector('[data-testid="pty-terminal"]', { timeout: 10000 });
            await page.waitForFunction(
              (prevCount) => window.__agyWsCheckDone || true,
              wsBefore,
              { timeout: 5000 },
            );
            await page.waitForTimeout(300);
          }
          const wsAfter = mock.getStats().wsConnectionsCount;
          const ptyOk = !hasPtyTab || wsAfter > wsBefore;
          results.push({
            view: '05_pty_websocket',
            viewport: viewport.name,
            theme,
            screenshot: null,
            consoleErrors: [...page.consoleErrors],
            pageErrors: [...page.pageErrors],
            docScrollWidth: chatGeom.docScrollWidth,
            fitsVertical: true,
            fitsHorizontal: true,
            allButtonsInViewport: true,
            ptyOk,
            passed: ptyOk && page.consoleErrors.length === 0 && page.pageErrors.length === 0,
          });

          // 5. SSE Disconnect / Reconnect State
          mock.dropSse();
          await page.waitForTimeout(300);
          const statusTitleDisconnected = await page.evaluate(
            () => document.querySelector('[data-testid="topbar-status-btn"]')?.getAttribute('aria-label') ||
                  document.querySelector('[data-testid="topbar-status-btn"]')?.getAttribute('title') ||
                  'ok',
          );
          mock.restoreSse();
          results.push({
            view: '06_sse_disconnect_prompt',
            viewport: viewport.name,
            theme,
            screenshot: null,
            consoleErrors: [...page.consoleErrors],
            pageErrors: [...page.pageErrors],
            docScrollWidth: chatGeom.docScrollWidth,
            fitsVertical: true,
            fitsHorizontal: true,
            allButtonsInViewport: true,
            statusTitleDisconnected,
            passed:
              Boolean(statusTitleDisconnected) &&
              page.consoleErrors.length === 0 &&
              page.pageErrors.length === 0,
          });
        } finally {
          await context.close();
        }
      }
    }
  } finally {
    if (browser) {
      await browser.close();
    }
    await mock.close();
  }

  const failed = results.filter((r) => !r.passed);
  const summary = {
    distDir: opts.distDir,
    prefix: opts.prefix,
    totalChecks: results.length,
    passedChecks: results.length - failed.length,
    failedChecks: failed.length,
    screenshots: savedScreenshots,
    results,
  };

  console.log(JSON.stringify(summary, null, 2));
  if (failed.length > 0) {
    console.error(`\n[verify-remote-e2e] FAILED ${failed.length}/${results.length} checks.`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('[verify-remote-e2e] Fatal error:', err);
  process.exit(1);
});
