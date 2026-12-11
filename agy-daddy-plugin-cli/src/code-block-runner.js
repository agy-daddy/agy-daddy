'use strict';

const { t } = require('./i18n');

const SHELL_LANGUAGES = new Set(['bash', 'sh', 'zsh', 'shell', 'console', 'terminal']);

const CODE_CONTAINER_SELECTORS = [
  '[data-testid="autoscroll-viewport"] pre',
  '[data-testid="user-message"] pre',
  '[data-testid="agent-response"] pre',
  '.markdown-body pre',
  '.prose pre'
].join(', ');

const EXCLUDED_ANCESTOR_SELECTOR = [
  '#agy-daddy-host',
  '[role="dialog"]',
  '[role="alertdialog"]',
  'dialog',
  '.monaco-editor',
  '.cm-editor',
  '.CodeMirror',
  '[data-testid="settings-dialog"]',
  '[data-agy-cli-drawer="true"]',
  '[data-agy-cli-code-runner-ignore="true"]',
  '[data-testid*="terminal"]',
  '[data-testid*="tool-output"]',
  '[data-testid*="command-output"]',
  '.terminal-output'
].join(', ');

const CODE_BLOCK_RUNNER_CSS = `
.ag-cli-cb-bar {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
  flex-shrink: 0;
}
.ag-cli-cb-injected-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 10px;
  border-radius: 8px 8px 0 0;
  background: var(--ag-bg-subcard, rgba(128, 128, 128, 0.1));
  border: 1px solid var(--ag-border-subcard, rgba(128, 128, 128, 0.22));
  border-bottom: none;
  font-size: 11.5px;
  line-height: 1.3;
  color: var(--ag-text-secondary, inherit);
}
.ag-cli-cb-lang {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  font-weight: 600;
  text-transform: lowercase;
  opacity: 0.85;
}
.ag-cli-cb-run-btn,
.ag-cli-cb-ext-btn,
.ag-cli-cb-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid var(--ag-border-subcard, rgba(128, 128, 128, 0.28));
  background: var(--ag-bg-card, rgba(128, 128, 128, 0.12));
  color: var(--ag-text-primary, inherit);
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  white-space: nowrap;
  box-sizing: border-box;
}
.ag-cli-cb-btn[hidden] {
  display: none;
}
.ag-cli-cb-run-btn {
  background: var(--ag-accent-bg, rgba(37, 99, 235, 0.16));
  border-color: var(--ag-accent-border, rgba(37, 99, 235, 0.42));
  color: var(--ag-text-primary, inherit);
}
.ag-cli-cb-run-btn:hover:not(:disabled),
.ag-cli-cb-ext-btn:hover:not(:disabled),
.ag-cli-cb-btn:hover:not(:disabled) {
  filter: brightness(1.08);
}
.ag-cli-cb-run-btn:disabled,
.ag-cli-cb-ext-btn:disabled,
.ag-cli-cb-btn:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}
.ag-cli-cb-run-btn:focus-visible,
.ag-cli-cb-ext-btn:focus-visible,
.ag-cli-cb-btn:focus-visible {
  outline: 2px solid var(--ag-focus-ring, rgba(59, 130, 246, 0.7));
  outline-offset: 1px;
}
.ag-cli-cb-drawer {
  margin-top: 6px;
  margin-bottom: 8px;
  border-radius: 8px;
  border: 1px solid var(--ag-border-subcard, rgba(128, 128, 128, 0.28));
  background: var(--ag-bg-subcard, rgba(128, 128, 128, 0.08));
  color: var(--ag-text-primary, inherit);
  overflow: hidden;
  font-size: 12px;
  box-sizing: border-box;
  max-width: 100%;
}
.ag-cli-cb-drawer[hidden] {
  display: none;
}
.ag-cli-cb-drawer-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--ag-border-subcard, rgba(128, 128, 128, 0.2));
  background: rgba(128, 128, 128, 0.06);
  min-width: 0;
}
.ag-cli-cb-status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11.5px;
  font-weight: 600;
  padding: 2px 7px;
  border-radius: 999px;
  background: rgba(128, 128, 128, 0.16);
  white-space: nowrap;
}
.ag-cli-cb-status[data-status="running"] {
  background: rgba(59, 130, 246, 0.18);
  color: rgb(37, 99, 235);
}
.ag-cli-cb-status[data-status="completed"] {
  background: rgba(16, 185, 129, 0.18);
  color: rgb(5, 150, 105);
}
.ag-cli-cb-status[data-status="failed"],
.ag-cli-cb-status[data-status="error"],
.ag-cli-cb-status[data-status="confirm"] {
  background: rgba(239, 68, 68, 0.18);
  color: rgb(220, 38, 38);
}
.ag-cli-cb-status[data-status="stopped"],
.ag-cli-cb-status[data-status="timed_out"] {
  background: rgba(245, 158, 11, 0.18);
  color: rgb(217, 119, 6);
}
.ag-cli-cb-cwd {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  opacity: 0.78;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 280px;
}
.ag-cli-cb-elapsed {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  opacity: 0.72;
}
.ag-cli-cb-controls {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-left: auto;
  flex-wrap: wrap;
}
.ag-cli-cb-btn[data-variant="danger"] {
  background: rgba(239, 68, 68, 0.16);
  border-color: rgba(239, 68, 68, 0.42);
  color: rgb(220, 38, 38);
}
.ag-cli-cb-confirm {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 10px;
  background: rgba(239, 68, 68, 0.1);
  border-bottom: 1px solid rgba(239, 68, 68, 0.25);
  color: rgb(220, 38, 38);
  font-size: 12px;
}
.ag-cli-cb-confirm[hidden] {
  display: none;
}
.ag-cli-cb-confirm-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.ag-cli-cb-output {
  margin: 0;
  padding: 8px 10px;
  max-height: 260px;
  overflow: auto;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11.5px;
  line-height: 1.48;
  white-space: pre-wrap;
  word-break: break-word;
}
.ag-cli-cb-output[hidden] {
  display: none;
}
.ag-cli-cb-chunk[data-stream="stderr"] {
  color: rgb(220, 38, 38);
}
.ag-cli-cb-truncated {
  padding: 4px 10px;
  font-size: 11px;
  color: rgb(217, 119, 6);
  background: rgba(245, 158, 11, 0.1);
  border-top: 1px solid rgba(245, 158, 11, 0.22);
}
.ag-cli-cb-truncated[hidden] {
  display: none;
}
@media (prefers-reduced-motion: reduce) {
  .ag-cli-cb-run-btn,
  .ag-cli-cb-ext-btn,
  .ag-cli-cb-btn {
    transition: none;
  }
}
`;

function getPrevElementSibling(el) {
  if (!el) return null;
  if (el.previousElementSibling !== undefined) return el.previousElementSibling;
  const children = el.parentElement?.children;
  if (!Array.isArray(children)) return null;
  const idx = children.indexOf(el);
  return idx > 0 ? children[idx - 1] : null;
}

function isMessageRootElement(el) {
  if (!el) return false;
  const tid = el.getAttribute?.('data-testid');
  if (tid === 'user-message' || tid === 'agent-response' || tid === 'autoscroll-viewport' || tid === 'turn-cards-container') {
    return true;
  }
  const tag = String(el.tagName || '').toLowerCase();
  return tag === 'body' || tag === 'html' || tag === 'main' || tag === 'article';
}

function findNativeCodeHeader(preEl) {
  const parent = preEl?.parentElement;
  if (!parent || isMessageRootElement(parent)) return null;
  const prev = getPrevElementSibling(preEl);
  if (!prev || prev.getAttribute?.('data-agy-cli-injected') === '1') return null;
  const prevTag = String(prev.tagName || '').toLowerCase();
  if (prevTag === 'pre' || prevTag === 'p' || prevTag === 'ul' || prevTag === 'ol' || /^h[1-6]$/.test(prevTag)) {
    return null;
  }
  const hasCopyBtn = Boolean(
    prev.querySelector?.('button[aria-label*="copy" i], button[title*="copy" i], button[aria-label*="复制"], button[title*="复制"], [data-testid*="copy"]')
  );
  const nonInjectedSiblings = Array.from(parent.children || []).filter(
    (ch) => ch && ch.getAttribute?.('data-agy-cli-injected') !== '1' && ch.getAttribute?.('data-agy-cli-drawer') !== 'true'
  );
  const compactHeader = nonInjectedSiblings.length <= 3 && String(prev.textContent || '').trim().length <= 64;
  if (hasCopyBtn || compactHeader) {
    return prev;
  }
  return null;
}

function extractCodeLanguage(preEl, nativeHeaderEl = null) {
  const codeEl = preEl?.querySelector?.('code');
  const candidates = [
    codeEl?.getAttribute?.('data-language'),
    codeEl?.getAttribute?.('data-lang'),
    preEl?.getAttribute?.('data-language'),
    preEl?.getAttribute?.('data-lang'),
    codeEl?.className,
    preEl?.className
  ];
  for (const cand of candidates) {
    if (!cand) continue;
    const str = String(cand);
    const match = /(?:^|\s)(?:language-|lang-)([a-zA-Z0-9_+#.-]+)/i.exec(str);
    if (match) return match[1].toLowerCase();
    if (!/\s/.test(str) && /^[a-zA-Z0-9_+#.-]{1,24}$/.test(str) && !/^(hljs|shiki|prose|not-prose)$/i.test(str)) {
      return str.toLowerCase();
    }
  }
  if (nativeHeaderEl) {
    const hdrText = String(nativeHeaderEl.textContent || '')
      .replace(/复制代码|复制|copy code|copy|折叠|展开|collapse|expand|运行|run|终端/gi, ' ')
      .trim();
    const firstToken = hdrText.split(/\s+/).find((t) => /^[a-zA-Z0-9_+#.-]{1,20}$/.test(t));
    if (firstToken) return firstToken.toLowerCase();
  }
  return '';
}

function isShellLanguage(lang) {
  return SHELL_LANGUAGES.has(String(lang || '').trim().toLowerCase());
}

function extractCommandText(preEl) {
  if (!preEl) return '';
  const codeEl = preEl.querySelector?.('code') || preEl;
  return String(codeEl?.textContent ?? preEl.textContent ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\n+$/, '');
}

function isEligibleCodeBlock(preEl) {
  if (!preEl) return false;
  if (preEl.getAttribute?.('data-agy-cli-output') === '1') return false;
  if (preEl.getAttribute?.('data-agy-cli-code-runner-ignore') === 'true') return false;
  if (typeof preEl.closest === 'function' && preEl.closest(EXCLUDED_ANCESTOR_SELECTOR)) {
    return false;
  }
  const nativeHeader = findNativeCodeHeader(preEl);
  const lang = extractCodeLanguage(preEl, nativeHeader);
  if (!isShellLanguage(lang)) return false;
  const cmd = extractCommandText(preEl).trim();
  return Boolean(cmd);
}

function isRemoteWindowContext(doc, win, clickCtx) {
  const url = String(win?.location?.href || doc?.URL || '');
  if (/vscode-remote:\/\/|ssh-remote/i.test(url)) return true;
  const title = String(doc?.title || '');
  if (/\[SSH[:\s]/i.test(title)) return true;
  if (typeof doc?.querySelector === 'function') {
    try {
      if (doc.querySelector('[data-workspace-uri^="vscode-remote://"], [data-remote-authority], [data-ssh-host]')) {
        return true;
      }
    } catch {}
  }
  const domPaths = clickCtx?.workspaceHints?.domPaths;
  if (Array.isArray(domPaths) && domPaths.some((p) => /^vscode-remote:\/\//i.test(String(p || '')))) {
    return true;
  }
  return false;
}

function formatDurationMs(ms) {
  const val = Math.max(0, Number(ms) || 0);
  if (val < 1000) return `${val}ms`;
  return `${(val / 1000).toFixed(1)}s`;
}

function createCodeBlockRunner(deps = {}) {
  const {
    doc,
    win,
    bridge,
    getSettings,
    collectWorkspaceContext,
    subscribeDomMutation,
    subscribeRunOutput,
    copyText,
    getLocale
  } = deps;

  const tr = (key, vars) => t(typeof getLocale === 'function' ? getLocale() : 'zh-CN', key, vars);

  const trackedBlocks = new Map(); // preEl -> record
  const runsById = new Map(); // runId -> record
  let domObserver = null;
  let stopDomMutationSub = null;
  let stopRunOutputSub = null;
  let refreshTimer = null;
  let disposed = false;

  function readSettings() {
    const raw = typeof getSettings === 'function' ? (getSettings() || {}) : {};
    return {
      enableCodeBlockRunner: raw.enableCodeBlockRunner !== false,
      codeBlockDefaultMode: raw.codeBlockDefaultMode === 'external-terminal' ? 'external-terminal' : 'inline',
      codeBlockMaxOutputBytes: Number(raw.codeBlockMaxOutputBytes) || 262144,
      codeBlockTimeoutSec: Number(raw.codeBlockTimeoutSec) || 120
    };
  }

  function queryTargetPres() {
    if (!doc || typeof doc.querySelectorAll !== 'function') return [];
    let list = [];
    try {
      list = Array.from(doc.querySelectorAll(CODE_CONTAINER_SELECTORS) || []);
    } catch {
      list = [];
    }
    return list.filter((preEl) => isEligibleCodeBlock(preEl));
  }

  function stopPolling(rec) {
    if (rec?.pollTimer) {
      clearInterval(rec.pollTimer);
      rec.pollTimer = null;
    }
    if (rec?.elapsedTimer) {
      clearInterval(rec.elapsedTimer);
      rec.elapsedTimer = null;
    }
  }

  function cleanupRecord(preEl) {
    const rec = trackedBlocks.get(preEl);
    if (!rec) return;
    stopPolling(rec);
    if (rec.runId) runsById.delete(rec.runId);
    trackedBlocks.delete(preEl);
    if (rec.barEl?.remove) rec.barEl.remove();
    if (!rec.isNativeHeader && rec.injectedHeaderEl?.remove) rec.injectedHeaderEl.remove();
    if (rec.drawerEl?.remove) rec.drawerEl.remove();
    preEl?.removeAttribute?.('data-agy-cli-cb-enhanced');
  }

  function getStatusLabel(rec) {
    switch (rec.status) {
      case 'running': return tr('cb.status.running');
      case 'completed': return tr('cb.status.completed', { code: rec.exitCode ?? 0 });
      case 'failed': return tr('cb.status.failed', { code: rec.exitCode ?? 1 });
      case 'stopped': return tr('cb.status.stopped');
      case 'timed_out': return tr('cb.status.timedOut');
      case 'error': return tr('cb.status.error');
      case 'confirm': return tr('cb.status.confirm');
      case 'external': return tr('cb.status.external');
      default: return tr('cb.status.idle');
    }
  }

  function updateDrawerUi(rec) {
    if (!rec?.drawerEl) return;
    const isRunning = rec.status === 'running';
    const isConfirm = rec.status === 'confirm';
    const hasRunState = rec.status !== 'idle';

    rec.drawerEl.hidden = !hasRunState;
    if (!hasRunState) {
      rec.drawerEl.setAttribute?.('hidden', 'true');
    } else {
      rec.drawerEl.removeAttribute?.('hidden');
    }

    if (rec.statusEl) {
      rec.statusEl.setAttribute?.('data-status', rec.status);
      rec.statusEl.textContent = getStatusLabel(rec);
    }
    if (rec.cwdEl) {
      rec.cwdEl.textContent = rec.cwd ? `cwd: ${rec.cwd}` : '';
      if (rec.cwd) rec.cwdEl.setAttribute?.('title', rec.cwd);
    }
    if (rec.elapsedEl) {
      const elapsed = rec.startedAt
        ? (rec.endedAt ? rec.endedAt - rec.startedAt : Date.now() - rec.startedAt)
        : 0;
      rec.elapsedEl.textContent = rec.startedAt ? formatDurationMs(elapsed) : '';
    }
    if (rec.stopBtn) {
      rec.stopBtn.hidden = !isRunning;
      if (isRunning) rec.stopBtn.removeAttribute?.('hidden');
      else rec.stopBtn.setAttribute?.('hidden', 'true');
    }
    if (rec.rerunBtn) {
      rec.rerunBtn.hidden = isRunning || isConfirm;
      if (isRunning || isConfirm) rec.rerunBtn.setAttribute?.('hidden', 'true');
      else rec.rerunBtn.removeAttribute?.('hidden');
    }
    if (rec.toggleBtn) {
      rec.toggleBtn.textContent = rec.collapsed ? tr('cb.btn.expand') : tr('cb.btn.collapse');
      rec.toggleBtn.setAttribute?.('aria-expanded', rec.collapsed ? 'false' : 'true');
    }
    if (rec.confirmEl) {
      rec.confirmEl.hidden = !isConfirm;
      if (isConfirm) rec.confirmEl.removeAttribute?.('hidden');
      else rec.confirmEl.setAttribute?.('hidden', 'true');
      if (rec.confirmTextEl) {
        rec.confirmTextEl.textContent = tr('cb.confirm.prompt', {
          reason: rec.confirmReason || tr('cb.confirm.defaultReason')
        });
      }
    }
    if (rec.outputEl) {
      const hideOutput = rec.collapsed || isConfirm;
      rec.outputEl.hidden = hideOutput;
      if (hideOutput) rec.outputEl.setAttribute?.('hidden', 'true');
      else rec.outputEl.removeAttribute?.('hidden');
    }
    if (rec.truncatedEl) {
      const showTrunc = Boolean(rec.truncated && !rec.collapsed && !isConfirm);
      rec.truncatedEl.hidden = !showTrunc;
      if (showTrunc) {
        rec.truncatedEl.removeAttribute?.('hidden');
        rec.truncatedEl.textContent = tr('cb.truncated', { bytes: rec.maxOutputBytes });
      } else {
        rec.truncatedEl.setAttribute?.('hidden', 'true');
      }
    }
  }

  function appendOutputChunks(rec, chunks) {
    if (!rec?.outputEl || !Array.isArray(chunks) || chunks.length === 0) return;
    for (const ch of chunks) {
      if (!ch || ch.seq <= rec.lastSeq) continue;
      rec.lastSeq = ch.seq;
      const text = String(ch.text || '');
      rec.outputText += text;
      const span = doc.createElement('span');
      span.className = 'ag-cli-cb-chunk';
      span.setAttribute?.('data-stream', ch.stream === 'stderr' ? 'stderr' : 'stdout');
      span.textContent = text;
      rec.outputEl.appendChild(span);
    }
    if (typeof rec.outputEl.scrollTop === 'number' && typeof rec.outputEl.scrollHeight === 'number') {
      rec.outputEl.scrollTop = rec.outputEl.scrollHeight;
    }
  }

  async function pollRunStatus(rec) {
    if (!rec?.runId || rec.status !== 'running' || disposed) return;
    if (typeof bridge?.post !== 'function') return;
    try {
      const res = await bridge.post('/run-status', { runId: rec.runId, afterSeq: rec.lastSeq });
      if (!res || res.ok === false) return;
      if (Array.isArray(res.chunks) && res.chunks.length > 0) {
        appendOutputChunks(rec, res.chunks);
      }
      if (res.truncated) rec.truncated = true;
      if (res.status && res.status !== 'running') {
        rec.status = res.status;
        rec.exitCode = res.exitCode;
        rec.endedAt = res.endedAt || Date.now();
        stopPolling(rec);
        runsById.delete(rec.runId);
      }
      updateDrawerUi(rec);
    } catch {}
  }

  function handleRunEvent(payload) {
    if (!payload || !payload.runId) return;
    const rec = runsById.get(payload.runId);
    if (!rec || disposed) return;
    if (payload.chunk) {
      appendOutputChunks(rec, [payload.chunk]);
    }
    if (payload.truncated || payload.newlyTruncated) {
      rec.truncated = true;
    }
    if (payload.done || (payload.status && payload.status !== 'running')) {
      rec.status = payload.status || rec.status;
      rec.exitCode = payload.exitCode ?? rec.exitCode;
      rec.endedAt = Date.now();
      stopPolling(rec);
      runsById.delete(rec.runId);
    }
    updateDrawerUi(rec);
  }

  async function executeCodeBlock(rec, opts = {}) {
    if (!rec || disposed || typeof bridge?.post !== 'function') return;
    const command = extractCommandText(rec.preEl);
    if (!command.trim()) return;

    const clickCtx = typeof collectWorkspaceContext === 'function' ? (collectWorkspaceContext() || {}) : {};
    if (isRemoteWindowContext(doc, win, clickCtx)) {
      refresh();
      return;
    }

    const cfg = readSettings();
    const mode = opts.mode || cfg.codeBlockDefaultMode;

    if (mode === 'external-terminal') {
      const res = await bridge.post('/launch', {
        rawCommand: command,
        commandName: 'Shell',
        ...clickCtx
      });
      stopPolling(rec);
      rec.status = res?.ok === false ? 'error' : 'external';
      rec.cwd = res?.cwd || rec.cwd;
      rec.startedAt = Date.now();
      rec.endedAt = Date.now();
      rec.collapsed = false;
      if (rec.outputEl) rec.outputEl.textContent = '';
      rec.outputText = res?.ok === false
        ? tr('cb.ext.launchFailed', { error: res?.error || tr('cb.ext.unknownError') })
        : tr('cb.ext.launched', { cwdSuffix: res?.cwd ? ` (${res.cwd})` : '' });
      if (rec.outputEl) {
        const span = doc.createElement('span');
        span.className = 'ag-cli-cb-chunk';
        span.setAttribute?.('data-stream', res?.ok === false ? 'stderr' : 'stdout');
        span.textContent = rec.outputText;
        rec.outputEl.appendChild(span);
      }
      updateDrawerUi(rec);
      return;
    }

    stopPolling(rec);
    if (rec.runId) {
      runsById.delete(rec.runId);
      rec.runId = null;
    }
    if (rec.outputEl) rec.outputEl.textContent = '';
    rec.outputText = '';
    rec.lastSeq = 0;
    rec.truncated = false;
    rec.collapsed = false;
    rec.exitCode = null;
    rec.endedAt = null;
    rec.maxOutputBytes = cfg.codeBlockMaxOutputBytes;
    rec.startedAt = Date.now();
    rec.status = 'running';
    updateDrawerUi(rec);

    try {
      const res = await bridge.post('/run-inline', {
        command,
        confirmDangerous: Boolean(opts.confirmDangerous),
        maxOutputBytes: cfg.codeBlockMaxOutputBytes,
        timeoutSec: cfg.codeBlockTimeoutSec,
        ...clickCtx
      });

      if (res?.routeToExternal) {
        rec.status = res.ok === false ? 'error' : 'external';
        rec.cwd = res.cwd || rec.cwd;
        rec.endedAt = Date.now();
        const msg = res.classification?.reason || tr('cb.inline.routedExternal');
        rec.outputText = msg;
        if (rec.outputEl) {
          const span = doc.createElement('span');
          span.className = 'ag-cli-cb-chunk';
          span.setAttribute?.('data-stream', 'stdout');
          span.textContent = msg;
          rec.outputEl.appendChild(span);
        }
        updateDrawerUi(rec);
        return;
      }

      if (res?.requiresConfirmation) {
        rec.status = 'confirm';
        rec.confirmReason = res.classification?.reason || res.error || tr('cb.confirm.defaultReason');
        rec.endedAt = Date.now();
        updateDrawerUi(rec);
        return;
      }

      if (!res || res.ok === false) {
        rec.status = 'error';
        rec.endedAt = Date.now();
        const errMsg = res?.error || tr('cb.inline.execFailed');
        rec.outputText = errMsg;
        if (rec.outputEl) {
          const span = doc.createElement('span');
          span.className = 'ag-cli-cb-chunk';
          span.setAttribute?.('data-stream', 'stderr');
          span.textContent = errMsg;
          rec.outputEl.appendChild(span);
        }
        updateDrawerUi(rec);
        return;
      }

      rec.runId = res.runId;
      rec.cwd = res.cwd || '';
      rec.startedAt = res.startedAt || rec.startedAt;
      runsById.set(rec.runId, rec);
      updateDrawerUi(rec);

      rec.pollTimer = setInterval(() => {
        void pollRunStatus(rec);
      }, 250);
      rec.elapsedTimer = setInterval(() => {
        if (rec.status === 'running') updateDrawerUi(rec);
      }, 250);
      void pollRunStatus(rec);
    } catch (err) {
      rec.status = 'error';
      rec.endedAt = Date.now();
      const errMsg = err?.message || String(err);
      rec.outputText = errMsg;
      if (rec.outputEl) {
        const span = doc.createElement('span');
        span.className = 'ag-cli-cb-chunk';
        span.setAttribute?.('data-stream', 'stderr');
        span.textContent = errMsg;
        rec.outputEl.appendChild(span);
      }
      updateDrawerUi(rec);
    }
  }

  function enhancePre(preEl, cfg, remoteFlag) {
    if (!preEl || !doc?.createElement) return;
    const existing = trackedBlocks.get(preEl);
    if (existing) {
      if (existing.runBtn) {
        existing.runBtn.textContent = tr('cb.btn.run');
        existing.runBtn.disabled = remoteFlag;
        existing.runBtn.setAttribute?.(
          'title',
          remoteFlag ? tr('cb.btn.runRemoteDisabledTitle') : tr('cb.btn.runTitle')
        );
        if (remoteFlag) existing.runBtn.setAttribute?.('data-agy-cli-remote-disabled', 'true');
        else existing.runBtn.removeAttribute?.('data-agy-cli-remote-disabled');
      }
      if (existing.extBtn) {
        existing.extBtn.textContent = tr('cb.btn.ext');
        existing.extBtn.setAttribute?.('title', tr('cb.btn.extTitle'));
        existing.extBtn.disabled = remoteFlag;
      }
      if (existing.stopBtn) existing.stopBtn.textContent = tr('cb.btn.stop');
      if (existing.rerunBtn) existing.rerunBtn.textContent = tr('cb.btn.rerun');
      if (existing.copyBtn) existing.copyBtn.textContent = tr('cb.btn.copy');
      if (existing.confirmRunBtn) existing.confirmRunBtn.textContent = tr('cb.btn.confirmRun');
      if (existing.cancelRunBtn) existing.cancelRunBtn.textContent = tr('cb.btn.cancel');
      updateDrawerUi(existing);
      return;
    }

    const parent = preEl.parentElement;
    if (!parent) return;

    const nativeHeader = findNativeCodeHeader(preEl);
    const lang = extractCodeLanguage(preEl, nativeHeader);
    let injectedHeaderEl = null;

    const barEl = doc.createElement('div');
    barEl.className = 'ag-cli-cb-bar';
    barEl.setAttribute?.('data-agy-cli-injected', '1');

    const runBtn = doc.createElement('button');
    runBtn.type = 'button';
    runBtn.className = 'ag-cli-cb-run-btn';
    runBtn.setAttribute?.('data-agy-cli-run', 'true');
    runBtn.textContent = tr('cb.btn.run');
    runBtn.disabled = remoteFlag;
    runBtn.setAttribute?.(
      'title',
      remoteFlag ? tr('cb.btn.runRemoteDisabledTitle') : tr('cb.btn.runTitle')
    );
    if (remoteFlag) runBtn.setAttribute?.('data-agy-cli-remote-disabled', 'true');

    const extBtn = doc.createElement('button');
    extBtn.type = 'button';
    extBtn.className = 'ag-cli-cb-ext-btn';
    extBtn.setAttribute?.('data-agy-cli-run-external', 'true');
    extBtn.textContent = tr('cb.btn.ext');
    extBtn.disabled = remoteFlag;
    extBtn.setAttribute?.('title', tr('cb.btn.extTitle'));

    barEl.appendChild(runBtn);
    barEl.appendChild(extBtn);

    if (nativeHeader) {
      nativeHeader.appendChild(barEl);
    } else {
      injectedHeaderEl = doc.createElement('div');
      injectedHeaderEl.className = 'ag-cli-cb-injected-header';
      injectedHeaderEl.setAttribute?.('data-agy-cli-injected', '1');
      const langSpan = doc.createElement('span');
      langSpan.className = 'ag-cli-cb-lang';
      langSpan.textContent = lang || 'shell';
      injectedHeaderEl.appendChild(langSpan);
      injectedHeaderEl.appendChild(barEl);
      parent.insertBefore(injectedHeaderEl, preEl);
    }

    const drawerEl = doc.createElement('div');
    drawerEl.className = 'ag-cli-cb-drawer';
    drawerEl.setAttribute?.('data-agy-cli-drawer', 'true');
    drawerEl.setAttribute?.('data-agy-cli-injected', '1');
    drawerEl.hidden = true;
    drawerEl.setAttribute?.('hidden', 'true');

    const headEl = doc.createElement('div');
    headEl.className = 'ag-cli-cb-drawer-head';

    const statusEl = doc.createElement('span');
    statusEl.className = 'ag-cli-cb-status';
    const cwdEl = doc.createElement('span');
    cwdEl.className = 'ag-cli-cb-cwd';
    const elapsedEl = doc.createElement('span');
    elapsedEl.className = 'ag-cli-cb-elapsed';

    const controlsEl = doc.createElement('div');
    controlsEl.className = 'ag-cli-cb-controls';

    const stopBtn = doc.createElement('button');
    stopBtn.type = 'button';
    stopBtn.className = 'ag-cli-cb-btn';
    stopBtn.setAttribute?.('data-variant', 'danger');
    stopBtn.setAttribute?.('data-agy-cli-stop', 'true');
    stopBtn.textContent = tr('cb.btn.stop');

    const rerunBtn = doc.createElement('button');
    rerunBtn.type = 'button';
    rerunBtn.className = 'ag-cli-cb-btn';
    rerunBtn.setAttribute?.('data-agy-cli-rerun', 'true');
    rerunBtn.textContent = tr('cb.btn.rerun');

    const copyBtn = doc.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'ag-cli-cb-btn';
    copyBtn.setAttribute?.('data-agy-cli-copy', 'true');
    copyBtn.textContent = tr('cb.btn.copy');

    const toggleBtn = doc.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'ag-cli-cb-btn';
    toggleBtn.setAttribute?.('data-agy-cli-toggle', 'true');
    toggleBtn.textContent = tr('cb.btn.collapse');

    controlsEl.appendChild(stopBtn);
    controlsEl.appendChild(rerunBtn);
    controlsEl.appendChild(copyBtn);
    controlsEl.appendChild(toggleBtn);

    headEl.appendChild(statusEl);
    headEl.appendChild(cwdEl);
    headEl.appendChild(elapsedEl);
    headEl.appendChild(controlsEl);
    drawerEl.appendChild(headEl);

    const confirmEl = doc.createElement('div');
    confirmEl.className = 'ag-cli-cb-confirm';
    confirmEl.setAttribute?.('data-agy-cli-confirm', 'true');
    confirmEl.hidden = true;
    confirmEl.setAttribute?.('hidden', 'true');

    const confirmTextEl = doc.createElement('span');
    const confirmActions = doc.createElement('div');
    confirmActions.className = 'ag-cli-cb-confirm-actions';

    const confirmRunBtn = doc.createElement('button');
    confirmRunBtn.type = 'button';
    confirmRunBtn.className = 'ag-cli-cb-btn';
    confirmRunBtn.setAttribute?.('data-variant', 'danger');
    confirmRunBtn.setAttribute?.('data-agy-cli-confirm-run', 'true');
    confirmRunBtn.textContent = tr('cb.btn.confirmRun');

    const cancelRunBtn = doc.createElement('button');
    cancelRunBtn.type = 'button';
    cancelRunBtn.className = 'ag-cli-cb-btn';
    cancelRunBtn.setAttribute?.('data-agy-cli-cancel-run', 'true');
    cancelRunBtn.textContent = tr('cb.btn.cancel');

    confirmActions.appendChild(confirmRunBtn);
    confirmActions.appendChild(cancelRunBtn);
    confirmEl.appendChild(confirmTextEl);
    confirmEl.appendChild(confirmActions);
    drawerEl.appendChild(confirmEl);

    const outputEl = doc.createElement('pre');
    outputEl.className = 'ag-cli-cb-output';
    outputEl.setAttribute?.('data-agy-cli-output', '1');

    const truncatedEl = doc.createElement('div');
    truncatedEl.className = 'ag-cli-cb-truncated';
    truncatedEl.hidden = true;
    truncatedEl.setAttribute?.('hidden', 'true');

    drawerEl.appendChild(outputEl);
    drawerEl.appendChild(truncatedEl);

    if (preEl.nextSibling) {
      parent.insertBefore(drawerEl, preEl.nextSibling);
    } else {
      parent.appendChild(drawerEl);
    }

    preEl.setAttribute?.('data-agy-cli-cb-enhanced', '1');

    const rec = {
      preEl,
      isNativeHeader: Boolean(nativeHeader),
      injectedHeaderEl,
      barEl,
      runBtn,
      extBtn,
      drawerEl,
      statusEl,
      cwdEl,
      elapsedEl,
      stopBtn,
      rerunBtn,
      copyBtn,
      toggleBtn,
      confirmEl,
      confirmTextEl,
      outputEl,
      truncatedEl,
      stopBtn,
      rerunBtn,
      copyBtn,
      confirmRunBtn,
      cancelRunBtn,
      status: 'idle',
      runId: null,
      cwd: '',
      startedAt: 0,
      endedAt: null,
      exitCode: null,
      collapsed: false,
      truncated: false,
      maxOutputBytes: cfg.codeBlockMaxOutputBytes,
      lastSeq: 0,
      outputText: '',
      confirmReason: '',
      pollTimer: null,
      elapsedTimer: null
    };

    runBtn.addEventListener('click', (ev) => {
      const curCfg = readSettings();
      const alternateMode = curCfg.codeBlockDefaultMode === 'inline' ? 'external-terminal' : 'inline';
      const targetMode = ev?.shiftKey ? alternateMode : curCfg.codeBlockDefaultMode;
      void executeCodeBlock(rec, { mode: targetMode });
    });

    extBtn.addEventListener('click', () => {
      void executeCodeBlock(rec, { mode: 'external-terminal' });
    });

    stopBtn.addEventListener('click', () => {
      if (!rec.runId || typeof bridge?.post !== 'function') return;
      void bridge.post('/run-stop', { runId: rec.runId }).then(() => pollRunStatus(rec)).catch(() => {});
    });

    rerunBtn.addEventListener('click', () => {
      void executeCodeBlock(rec, { mode: 'inline' });
    });

    copyBtn.addEventListener('click', () => {
      const text = rec.outputText || '';
      if (typeof copyText === 'function') {
        void Promise.resolve(copyText(text)).then(() => {
          copyBtn.textContent = tr('cb.btn.copied');
          setTimeout(() => {
            if (!disposed) copyBtn.textContent = tr('cb.btn.copy');
          }, 1200);
        }).catch(() => {});
      }
    });

    toggleBtn.addEventListener('click', () => {
      rec.collapsed = !rec.collapsed;
      updateDrawerUi(rec);
    });

    confirmRunBtn.addEventListener('click', () => {
      void executeCodeBlock(rec, { mode: 'inline', confirmDangerous: true });
    });

    cancelRunBtn.addEventListener('click', () => {
      rec.status = 'idle';
      updateDrawerUi(rec);
    });

    trackedBlocks.set(preEl, rec);
  }

  function refresh() {
    if (disposed) return 0;
    const cfg = readSettings();
    if (!cfg.enableCodeBlockRunner) {
      for (const preEl of Array.from(trackedBlocks.keys())) {
        cleanupRecord(preEl);
      }
      return 0;
    }

    const clickCtx = typeof collectWorkspaceContext === 'function' ? (collectWorkspaceContext() || {}) : {};
    const remoteFlag = isRemoteWindowContext(doc, win, clickCtx);
    const activePres = new Set(queryTargetPres());

    for (const preEl of Array.from(trackedBlocks.keys())) {
      if (!activePres.has(preEl) || !preEl.parentElement) {
        cleanupRecord(preEl);
      }
    }
    for (const preEl of activePres) {
      enhancePre(preEl, cfg, remoteFlag);
    }
    return trackedBlocks.size;
  }

  function scheduleRefresh() {
    if (disposed || refreshTimer !== null) return;
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      refresh();
    }, 60);
  }

  function isOwnInjectedNode(node) {
    if (!node || typeof node.getAttribute !== 'function') return false;
    return node.getAttribute('data-agy-cli-injected') === '1'
      || node.getAttribute('data-agy-cli-drawer') === 'true';
  }

  function startObserver() {
    if (typeof subscribeRunOutput === 'function') {
      stopRunOutputSub = subscribeRunOutput(handleRunEvent);
    }
    if (typeof subscribeDomMutation === 'function') {
      stopDomMutationSub = subscribeDomMutation(() => {
        scheduleRefresh();
      });
      return;
    }
    const MO = win?.MutationObserver || globalThis.MutationObserver;
    const root = doc?.body || doc?.documentElement;
    if (typeof MO !== 'function' || !root) return;
    domObserver = new MO((records) => {
      let relevant = false;
      for (const rec of records || []) {
        if (isOwnInjectedNode(rec.target)) continue;
        const nodes = [...Array.from(rec.addedNodes || []), ...Array.from(rec.removedNodes || [])];
        if (nodes.length === 0 || nodes.some((n) => !isOwnInjectedNode(n))) {
          relevant = true;
          break;
        }
      }
      if (relevant) scheduleRefresh();
    });
    try {
      domObserver.observe(root, { childList: true, subtree: true });
    } catch {
      domObserver = null;
    }
  }

  function dispose() {
    disposed = true;
    if (refreshTimer !== null) {
      clearTimeout(refreshTimer);
      refreshTimer = null;
    }
    if (domObserver) {
      try { domObserver.disconnect(); } catch {}
      domObserver = null;
    }
    if (typeof stopDomMutationSub === 'function') {
      try { stopDomMutationSub(); } catch {}
      stopDomMutationSub = null;
    }
    if (typeof stopRunOutputSub === 'function') {
      try { stopRunOutputSub(); } catch {}
      stopRunOutputSub = null;
    }
    for (const preEl of Array.from(trackedBlocks.keys())) {
      cleanupRecord(preEl);
    }
    trackedBlocks.clear();
    runsById.clear();
  }

  startObserver();
  refresh();

  return {
    refresh,
    scheduleRefresh,
    executeCodeBlock,
    getTrackedBlocks: () => Array.from(trackedBlocks.values()),
    dispose
  };
}

module.exports = {
  SHELL_LANGUAGES,
  CODE_BLOCK_RUNNER_CSS,
  extractCodeLanguage,
  isShellLanguage,
  extractCommandText,
  isEligibleCodeBlock,
  isRemoteWindowContext,
  findNativeCodeHeader,
  createCodeBlockRunner
};
