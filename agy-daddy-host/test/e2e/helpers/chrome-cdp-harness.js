'use strict';

const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const { CdpClient } = require('../../../src/core/cdp');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate, timeoutMs = 5000, intervalMs = 25) {
  const deadline = Date.now() + timeoutMs;
  let lastVal = null;
  while (Date.now() < deadline) {
    lastVal = await predicate();
    if (lastVal) return lastVal;
    await sleep(intervalMs);
  }
  return await predicate();
}

function findChromeBinary() {
  const candidates = [
    process.env.AGY_CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ].filter(Boolean);

  for (const cand of candidates) {
    if (fs.existsSync(cand)) return cand;
  }
  for (const mod of ['playwright', 'playwright-core']) {
    try {
      const pw = require(mod);
      const pwPath = pw?.chromium?.executablePath?.();
      if (pwPath && fs.existsSync(pwPath)) return pwPath;
    } catch {}
  }
  throw new Error('Chrome/Chromium binary not found. Set AGY_CHROME_PATH to a Chromium-based executable.');
}

function buildSimulatedAntigravityHtml(theme = 'dark') {
  const isLight = theme === 'light';
  const themeVars = isLight
    ? {
        bg: '#f5f5f7',
        fg: '#18181b',
        card: '#ffffff',
        secondary: 'rgba(0,0,0,0.06)',
        sidebarSecondary: 'rgba(0,0,0,0.09)',
        muted: 'rgba(0,0,0,0.04)',
        mutedFg: '#6b7280',
        secondaryFg: '#52525b',
        border: 'rgba(0,0,0,0.1)',
        titleBg: '#ececef',
        sidebarBg: '#f0f0f3',
        panelBg: '#ffffff',
        chipBg: 'rgba(0,0,0,0.05)',
        sendBg: '#18181b',
        sendFg: '#ffffff'
      }
    : {
        bg: '#101012',
        fg: '#e4e4e7',
        card: '#18181b',
        secondary: 'rgba(255,255,255,0.075)',
        sidebarSecondary: 'rgba(255,255,255,0.12)',
        muted: 'rgba(255,255,255,0.045)',
        mutedFg: '#8e8e98',
        secondaryFg: '#a1a1aa',
        border: 'rgba(255,255,255,0.09)',
        titleBg: '#141417',
        sidebarBg: '#131316',
        panelBg: '#16161a',
        chipBg: 'rgba(255,255,255,0.06)',
        sendBg: '#e4e4e7',
        sendFg: '#101012'
      };
  return `<!doctype html>
<html lang="zh-CN" class="${isLight ? 'light' : 'dark'}" data-theme="${isLight ? 'light' : 'dark'}">
<head>
<meta charset="utf-8" />
<title>Antigravity — e2e-workspace</title>
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0; width: 100%; height: 100%;
    background: ${themeVars.bg}; color: ${themeVars.fg};
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", sans-serif;
    font-size: 13px; overflow: hidden;
    --background: ${themeVars.bg};
    --foreground: ${themeVars.fg};
    --card: ${themeVars.card};
    --secondary: ${themeVars.secondary};
    --sidebar-secondary: ${themeVars.sidebarSecondary};
    --muted: ${themeVars.muted};
    --muted-foreground: ${themeVars.mutedFg};
    --secondary-foreground: ${themeVars.secondaryFg};
    --border: ${themeVars.border};
  }
  .app-frame { display: flex; flex-direction: column; width: 100vw; height: 100vh; }
  .titlebar {
    height: 40px; padding: 0 14px;
    display: flex; align-items: center; justify-content: space-between;
    background: ${themeVars.titleBg}; border-bottom: 1px solid ${themeVars.border};
    flex-shrink: 0;
  }
  .tb-left { display: flex; align-items: center; gap: 12px; }
  .tb-title { font-weight: 600; font-size: 12.5px; color: ${themeVars.fg}; }
  .tb-right { display: flex; align-items: center; gap: 6px; }
  .native-aux-btn {
    height: 26px; padding: 0 9px; border-radius: 7px; border: 1px solid ${themeVars.border};
    background: ${themeVars.muted}; color: ${themeVars.secondaryFg}; font-size: 11.5px;
    display: inline-flex; align-items: center; gap: 5px;
  }
  .workspace-body { display: grid; grid-template-columns: 256px 1fr; flex: 1; min-height: 0; }
  .sidebar {
    background: ${themeVars.sidebarBg}; border-right: 1px solid ${themeVars.border};
    padding: 12px 10px; display: flex; flex-direction: column; gap: 6px;
  }
  .sb-row {
    padding: 8px 10px; border-radius: 8px; display: flex; flex-direction: column; gap: 2px;
    color: ${themeVars.secondaryFg}; font-size: 12px;
  }
  .sb-row.active { background: ${themeVars.secondary}; color: ${themeVars.fg}; }
  .main-chat { display: flex; flex-direction: column; min-height: 0; background: ${themeVars.bg}; }
  .chat-scroll { flex: 1; padding: 20px 32px; overflow: hidden; display: flex; flex-direction: column; gap: 16px; max-width: 760px; }
  .msg-user {
    align-self: flex-end; max-width: 82%; padding: 10px 14px; border-radius: 12px;
    background: ${themeVars.secondary}; border: 1px solid ${themeVars.border}; color: ${themeVars.fg};
  }
  .msg-agent {
    padding: 14px 16px; border-radius: 12px;
    background: ${themeVars.panelBg}; border: 1px solid ${themeVars.border};
    display: flex; flex-direction: column; gap: 10px;
  }
  .composer-wrap { padding: 12px 24px 18px; border-top: 1px solid ${themeVars.border}; }
  .surface-composer {
    max-width: 720px; border-radius: 12px; padding: 10px 12px;
    background: ${themeVars.card}; border: 1px solid ${themeVars.border};
    display: flex; flex-direction: column; gap: 8px;
  }
  .composer-editor { min-height: 22px; color: ${themeVars.mutedFg}; outline: none; }
  .composer-foot { display: flex; align-items: center; justify-content: space-between; font-size: 11.5px; color: ${themeVars.mutedFg}; }
  .send-btn {
    padding: 4px 12px; border-radius: 7px; border: none;
    background: ${themeVars.sendBg}; color: ${themeVars.sendFg}; font-weight: 600; font-size: 11.5px;
  }
</style>
</head>
<body data-theme="${isLight ? 'light' : 'dark'}">
<div class="app-frame">
  <header class="titlebar @container/titlebar">
    <div class="tb-left">
      <span class="tb-title">Antigravity</span>
    </div>
    <div class="tb-right shrink-0">
      <button type="button" class="native-aux-btn" data-testid="toggle-aux-sidebar" aria-expanded="false">文件</button>
    </div>
  </header>
  <div class="workspace-body">
    <aside class="sidebar bg-sidebar" data-testid="sidebar-panel">
      <div data-testid="conversation-list-sidebar">
        <div class="sb-row active" data-testid="conversation-row-sidebar" aria-selected="true" data-cascade-id="sess-e2e-1">
          <span>E2E 联调会话</span>
        </div>
        <div class="sb-row" data-testid="conversation-row-sidebar" data-cascade-id="sess-e2e-2">
          <span>回归检查会话</span>
        </div>
      </div>
    </aside>
    <main class="main-chat">
      <div class="chat-scroll" data-testid="autoscroll-viewport">
        <div data-testid="turn-cards-container" style="display:flex;flex-direction:column;gap:14px;">
          <div class="msg-user" data-testid="user-message">检查宿主 CDP 注入状态</div>
          <div class="msg-agent" data-testid="agent-response">
            <div>已就绪，等待插件挂载与交互验证。</div>
          </div>
        </div>
      </div>
      <div class="composer-wrap">
        <div class="surface-composer" data-testid="agent-input-box">
          <div class="composer-editor" data-lexical-editor="true" contenteditable="true">向 Antigravity 发送指令...</div>
          <div class="composer-foot">
            <span>Claude · 代码模式</span>
            <button type="button" class="send-btn" data-testid="input-send-button">发送</button>
          </div>
        </div>
      </div>
    </main>
  </div>
</div>
</body>
</html>`;
}

function tryGenerateSelfSignedCert(workDir) {
  const keyPath = path.join(workDir, 'e2e-key.pem');
  const certPath = path.join(workDir, 'e2e-cert.pem');
  const res = spawnSync(
    'openssl',
    [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
      '-keyout', keyPath,
      '-out', certPath,
      '-days', '1',
      '-subj', '/CN=127.0.0.1',
      '-addext', 'subjectAltName=IP:127.0.0.1'
    ],
    { stdio: 'ignore', timeout: 5000 }
  );
  if (res.status === 0 && fs.existsSync(keyPath) && fs.existsSync(certPath)) {
    return {
      key: fs.readFileSync(keyPath),
      cert: fs.readFileSync(certPath)
    };
  }
  return null;
}

async function startSimulatedPageServer(options = {}) {
  const workDir = options.workDir || fs.mkdtempSync(path.join(os.tmpdir(), 'agy-e2e-cert-'));
  const ownWorkDir = !options.workDir;
  const creds = options.preferHttps !== false ? tryGenerateSelfSignedCert(workDir) : null;
  const handler = (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const theme = url.searchParams.get('theme') === 'light' ? 'light' : 'dark';
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(buildSimulatedAntigravityHtml(theme));
  };
  const server = creds
    ? https.createServer({ key: creds.key, cert: creds.cert }, handler)
    : http.createServer(handler);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const protocol = creds ? 'https' : 'http';
  return {
    port,
    protocol,
    baseUrl: `${protocol}://127.0.0.1:${port}`,
    async close() {
      try { server.closeAllConnections?.(); } catch {}
      await new Promise((resolve) => server.close(() => resolve()));
      if (ownWorkDir) {
        try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
      }
    }
  };
}

function buildChromeLaunchArgs(userDataDir, options = {}) {
  const platform = options.platform || process.platform;
  const isLinux = platform === 'linux';
  return [
    '--headless=new',
    ...(isLinux ? ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'] : []),
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--hide-scrollbars',
    '--ignore-certificate-errors',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-default-apps',
    '--disable-extensions',
    '--disable-sync',
    '--metrics-recording-only',
    '--mute-audio',
    '--password-store=basic',
    '--use-mock-keychain',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    'about:blank'
  ];
}

function formatChromeStderr(rawStderr) {
  const lines = String(rawStderr || '').split(/\r?\n/);
  const kept = [];
  let suppressedDbus = 0;
  for (const line of lines) {
    if (/ERROR:dbus\/bus\.cc/.test(line)) {
      suppressedDbus += 1;
      continue;
    }
    if (line.trim()) {
      kept.push(line);
    }
  }
  if (suppressedDbus > 0) {
    kept.push(`[suppressed ${suppressedDbus} dbus/bus.cc stderr line(s)]`);
  }
  return kept.join('\n');
}

function readDevToolsActivePortUrl(userDataDir) {
  const activePortPath = path.join(userDataDir, 'DevToolsActivePort');
  try {
    if (!fs.existsSync(activePortPath)) return null;
    const lines = fs.readFileSync(activePortPath, 'utf8')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const portNum = Number(lines[0]);
    const wsPath = lines[1];
    if (Number.isInteger(portNum) && portNum > 0 && wsPath && wsPath.startsWith('/')) {
      return `ws://127.0.0.1:${portNum}${wsPath}`;
    }
  } catch {}
  return null;
}

async function launchHeadlessChrome(options = {}) {
  const chromeBin = findChromeBinary();
  const requestedTimeout = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 30000;
  const timeoutMs = process.env.CI ? Math.max(requestedTimeout, 30000) : requestedTimeout;
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-e2e-chrome-'));
  const proc = spawn(
    chromeBin,
    buildChromeLaunchArgs(userDataDir),
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  let exited = false;
  const exitPromise = new Promise((resolve) => {
    proc.once('exit', (code, signal) => {
      exited = true;
      resolve({ code, signal });
    });
  });

  let wsUrl;
  try {
    wsUrl = await new Promise((resolve, reject) => {
      let stderrBuf = '';
      let settled = false;
      const cleanup = () => {
        clearTimeout(timer);
        clearInterval(pollTimer);
        proc.stderr.off('data', onData);
        proc.off('exit', onExit);
      };
      const finish = (err, value) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (err) reject(err);
        else resolve(value);
      };
      const timer = setTimeout(() => {
        const activeUrl = readDevToolsActivePortUrl(userDataDir);
        if (activeUrl) {
          finish(null, activeUrl);
          return;
        }
        finish(new Error(`Chrome launch timeout (${timeoutMs}ms, bin=${chromeBin}):\n${formatChromeStderr(stderrBuf)}`));
      }, timeoutMs);
      const pollTimer = setInterval(() => {
        const activeUrl = readDevToolsActivePortUrl(userDataDir);
        if (activeUrl) {
          finish(null, activeUrl);
        }
      }, 100);
      pollTimer.unref?.();
      const onData = (chunk) => {
        stderrBuf += chunk.toString('utf8');
        const m = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (m) {
          finish(null, m[1]);
        }
      };
      const onExit = (code) => {
        finish(new Error(`Chrome exited prematurely (${code}, bin=${chromeBin}):\n${formatChromeStderr(stderrBuf)}`));
      };
      proc.stderr.on('data', onData);
      proc.once('exit', onExit);
    });
  } catch (err) {
    if (!exited) {
      try { proc.kill('SIGKILL'); } catch {}
      await Promise.race([exitPromise, sleep(1000)]);
    }
    fs.rmSync(userDataDir, { recursive: true, force: true });
    throw err;
  }

  const parsedUrl = new URL(wsUrl);
  const port = Number(parsedUrl.port);
  const browserWs = new CdpClient(wsUrl, { timeoutMs: 8000 });
  await browserWs.connect();

  return {
    pid: proc.pid,
    port,
    wsUrl,
    browserWs,
    async close() {
      try {
        await Promise.race([
          browserWs.send('Browser.close', {}, { timeoutMs: 2000 }).catch(() => {}),
          sleep(2000)
        ]);
      } catch {}
      try { browserWs.close(); } catch {}
      if (!exited) {
        try { proc.kill('SIGTERM'); } catch {}
        await Promise.race([exitPromise, sleep(2000)]);
      }
      if (!exited) {
        try { proc.kill('SIGKILL'); } catch {}
        await Promise.race([exitPromise, sleep(1000)]);
      }
      try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
    }
  };
}

function attachCdpErrorCollector(cdpClient) {
  const pageerrors = [];
  const consoleErrors = [];
  const ws = cdpClient?.ws;
  if (!ws) {
    return { pageerrors, consoleErrors, clear() {}, detach() {} };
  }
  const onMessage = (ev) => {
    let msg;
    try {
      msg = JSON.parse(String(ev.data));
    } catch {
      return;
    }
    if (msg.method === 'Runtime.exceptionThrown' && msg.params?.exceptionDetails) {
      const d = msg.params.exceptionDetails;
      pageerrors.push(d.exception?.description || d.text || 'Runtime.exceptionThrown');
    } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
      const args = Array.isArray(msg.params.args)
        ? msg.params.args.map((a) => a.value ?? a.description ?? a.type).join(' ')
        : '';
      consoleErrors.push(args || 'console.error');
    }
  };
  ws.addEventListener('message', onMessage);
  return {
    pageerrors,
    consoleErrors,
    clear() {
      pageerrors.length = 0;
      consoleErrors.length = 0;
    },
    detach() {
      try { ws.removeEventListener('message', onMessage); } catch {}
    }
  };
}

module.exports = {
  sleep,
  waitFor,
  findChromeBinary,
  buildChromeLaunchArgs,
  formatChromeStderr,
  buildSimulatedAntigravityHtml,
  startSimulatedPageServer,
  launchHeadlessChrome,
  attachCdpErrorCollector
};
