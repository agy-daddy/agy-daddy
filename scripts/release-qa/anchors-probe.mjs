'use strict';

import fs from 'node:fs';
import path from 'node:path';

export const CORE_ANCHOR_KEYS = new Set([
  'topbar.rightCluster',
  'composer.root',
  'composer.editor',
  'composer.sendButton',
  'chat.scrollViewport',
  'chat.messageList',
  'sidebar.root',
  'sidebar.conversationRows',
  'settings.openTrigger'
]);

export const SESSION_ONLY_ANCHOR_KEYS = new Set([
  'chat.scrollViewport',
  'chat.messageList',
  'sidebar.conversationRows'
]);

export function parseSemverTuple(versionStr) {
  const m = String(versionStr || '').trim().match(/(\d+)\.(\d+)\.(\d+)/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

export function compareSemver(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

export function matchesVersionRange(versionStr, rangeStr) {
  const ver = parseSemverTuple(versionStr);
  if (!ver || !rangeStr) return false;
  const clauses = String(rangeStr).trim().split(/\s+/).filter(Boolean);
  if (clauses.length === 0) return false;
  for (const clause of clauses) {
    const m = clause.match(/^(>=|<=|>|<|=)?(\d+\.\d+\.\d+)$/);
    if (!m) return false;
    const op = m[1] || '=';
    const target = parseSemverTuple(m[2]);
    const cmp = compareSemver(ver, target);
    if (op === '>=' && cmp < 0) return false;
    if (op === '<=' && cmp > 0) return false;
    if (op === '>' && cmp <= 0) return false;
    if (op === '<' && cmp >= 0) return false;
    if (op === '=' && cmp !== 0) return false;
  }
  return true;
}

export function loadAnchorDefinitions(anchorsPath, antigravityVersion = null) {
  const raw = JSON.parse(fs.readFileSync(anchorsPath, 'utf8'));
  const anchors = raw && raw.anchors && typeof raw.anchors === 'object' ? raw.anchors : {};
  const defs = [];

  for (const [key, entry] of Object.entries(anchors)) {
    const versions = Array.isArray(entry?.versions) ? entry.versions : [];
    let selectedBlock = versions[0] || null;
    if (antigravityVersion) {
      const matched = versions.find((v) => matchesVersionRange(antigravityVersion, v.range));
      if (matched) selectedBlock = matched;
    }
    const selectors = Array.isArray(selectedBlock?.selectors) ? selectedBlock.selectors : [];
    defs.push({
      key,
      description: entry?.description || '',
      range: selectedBlock?.range || '*',
      core: CORE_ANCHOR_KEYS.has(key),
      selectors
    });
  }

  return {
    schemaVersion: raw?.schemaVersion ?? 1,
    updatedAt: raw?.updatedAt || null,
    definitions: defs
  };
}

export function buildBrowserProbeExpression(anchorDefs) {
  const payload = anchorDefs.map((d) => ({ key: d.key, selectors: d.selectors }));
  return `(() => {
    const defs = ${JSON.stringify(payload)};
    const isVisible = (el) => {
      if (!el || typeof el.getBoundingClientRect !== 'function') return false;
      const style = window.getComputedStyle ? window.getComputedStyle(el) : null;
      if (style && (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0)) {
        return false;
      }
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    const results = {};
    for (const def of defs) {
      const selectorResults = [];
      for (const sel of def.selectors) {
        try {
          const nodes = Array.from(document.querySelectorAll(sel));
          const visibleCount = nodes.filter(isVisible).length;
          selectorResults.push({
            selector: sel,
            matchCount: nodes.length,
            visibleCount
          });
        } catch (err) {
          selectorResults.push({
            selector: sel,
            matchCount: 0,
            visibleCount: 0,
            error: err && err.message ? err.message : String(err)
          });
        }
      }
      results[def.key] = selectorResults;
    }
    return {
      url: String(window.location && window.location.href ? window.location.href : ''),
      title: String(document && document.title ? document.title : ''),
      results
    };
  })()`;
}

export function evaluateAnchorProbeResults(anchorDefs, rawProbeMap = {}, opts = {}) {
  const strictContextual = Boolean(opts.strictContextual);
  const items = [];
  const driftErrors = [];
  const driftWarnings = [];
  const contextualUnmatched = [];

  for (const def of anchorDefs) {
    const selResults = Array.isArray(rawProbeMap[def.key]) ? rawProbeMap[def.key] : [];
    const firstVisible = selResults.find((r) => r.matchCount > 0 && r.visibleCount > 0);
    const firstMatch = selResults.find((r) => r.matchCount > 0);

    let status = 'missing';
    let matchedSelector = null;
    let matchCount = 0;
    let visibleCount = 0;

    if (firstVisible) {
      status = 'matched';
      matchedSelector = firstVisible.selector;
      matchCount = firstVisible.matchCount;
      visibleCount = firstVisible.visibleCount;
    } else if (firstMatch) {
      status = 'hidden';
      matchedSelector = firstMatch.selector;
      matchCount = firstMatch.matchCount;
      visibleCount = 0;
    }

    const item = {
      key: def.key,
      description: def.description,
      core: Boolean(def.core),
      range: def.range,
      status,
      matchedSelector,
      matchCount,
      visibleCount,
      selectorsChecked: def.selectors.length,
      selectors: selResults
    };
    items.push(item);

    if (status === 'missing') {
      if (def.core || strictContextual) {
        driftErrors.push({
          key: def.key,
          core: Boolean(def.core),
          reason: `0 匹配（已探测 ${def.selectors.length} 个候选选择器）`
        });
      } else {
        contextualUnmatched.push({
          key: def.key,
          reason: '当前视图未打开该上下文锚点（0 匹配）'
        });
      }
    } else if (status === 'hidden' && def.core) {
      driftWarnings.push({
        key: def.key,
        reason: `选择器 ${matchedSelector} 命中 ${matchCount} 个节点但均不可见`
      });
    }
  }

  const coreItems = items.filter((i) => i.core);
  const coreMatchedCount = coreItems.filter((i) => i.status === 'matched').length;
  const totalMatchedCount = items.filter((i) => i.status === 'matched').length;
  const hitRate = coreItems.length > 0
    ? Number((coreMatchedCount / coreItems.length).toFixed(4))
    : 0;

  return {
    ok: driftErrors.length === 0 && coreItems.length > 0,
    totalAnchors: items.length,
    coreAnchors: coreItems.length,
    matchedCount: totalMatchedCount,
    coreMatchedCount,
    missingCoreCount: driftErrors.length,
    hitRate,
    driftErrors,
    driftWarnings,
    contextualUnmatched,
    items
  };
}

async function withCdpSession(wsUrl, timeoutMs, fn) {
  if (typeof globalThis.WebSocket !== 'function') {
    throw new Error('当前 Node.js 运行时不支持 globalThis.WebSocket');
  }
  const ws = new globalThis.WebSocket(wsUrl);
  let nextId = 1;
  const pending = new Map();

  const cleanupWs = () => {
    for (const [, entry] of pending) {
      clearTimeout(entry.timer);
      entry.reject(new Error('CDP WebSocket closed'));
    }
    pending.clear();
    try {
      ws.close();
    } catch {
      // ignore
    }
  };

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`CDP WebSocket 连接超时 (${timeoutMs}ms)`)), timeoutMs);
    ws.addEventListener('open', () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
    ws.addEventListener('error', (ev) => {
      clearTimeout(timer);
      reject(new Error(`CDP WebSocket 错误: ${ev?.message || 'connection failed'}`));
    }, { once: true });
  });

  ws.addEventListener('message', (ev) => {
    let msg;
    try {
      msg = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data));
    } catch {
      return;
    }
    if (!msg || typeof msg.id !== 'number') return;
    const entry = pending.get(msg.id);
    if (!entry) return;
    pending.delete(msg.id);
    clearTimeout(entry.timer);
    if (msg.error) {
      entry.reject(new Error(`CDP ${entry.method} 失败: ${msg.error.message || JSON.stringify(msg.error)}`));
    } else {
      entry.resolve(msg.result || {});
    }
  });

  const sendCmd = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`CDP ${method} 超时 (${timeoutMs}ms)`));
    }, timeoutMs);
    pending.set(id, { method, resolve, reject, timer });
    ws.send(JSON.stringify({ id, method, params }));
  });

  try {
    return await fn(sendCmd);
  } finally {
    cleanupWs();
  }
}

export async function runCdpAnchorProbeSession(wsUrl, anchorDefs, opts = {}) {
  const timeoutMs = Number.isFinite(opts.timeoutMs) ? opts.timeoutMs : 15_000;
  return withCdpSession(wsUrl, timeoutMs, async (sendCmd) => {
    const evalRes = await sendCmd('Runtime.evaluate', {
      expression: buildBrowserProbeExpression(anchorDefs),
      returnByValue: true,
      awaitPromise: false
    });
    if (evalRes.exceptionDetails) {
      throw new Error(`页面锚点探针脚本异常: ${evalRes.exceptionDetails.text || 'unknown'}`);
    }
    const probePayload = evalRes.result?.value || {};

    let screenshotBuffer = null;
    if (opts.captureScreenshot !== false) {
      const shot = await sendCmd('Page.captureScreenshot', {
        format: 'png',
        fromSurface: true
      });
      if (shot?.data) {
        screenshotBuffer = Buffer.from(shot.data, 'base64');
      }
    }

    return {
      url: probePayload.url || null,
      title: probePayload.title || null,
      rawResults: probePayload.results || {},
      screenshotBuffer
    };
  });
}

export async function openFirstConversationOverCdp(wsUrl, conversationSelectors = [], opts = {}) {
  if (!Array.isArray(conversationSelectors) || conversationSelectors.length === 0) {
    return { opened: false, reason: '无可用侧边栏会话选择器' };
  }
  const timeoutMs = Number.isFinite(opts.timeoutMs) ? opts.timeoutMs : 15_000;
  const settleMs = Number.isFinite(opts.settleMs) ? opts.settleMs : 1000;
  const expr = `(() => {
    const selectors = ${JSON.stringify(conversationSelectors)};
    const isVisible = (el) => {
      if (!el || typeof el.getBoundingClientRect !== 'function') return false;
      const style = window.getComputedStyle ? window.getComputedStyle(el) : null;
      if (style && (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0)) {
        return false;
      }
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    for (const sel of selectors) {
      try {
        const nodes = Array.from(document.querySelectorAll(sel));
        const target = nodes.find(isVisible);
        if (target && typeof target.click === 'function') {
          if (typeof target.scrollIntoView === 'function') {
            target.scrollIntoView({ block: 'nearest' });
          }
          target.click();
          return { opened: true, selector: sel };
        }
      } catch {
        // ignore invalid selector
      }
    }
    return { opened: false };
  })()`;

  const result = await withCdpSession(wsUrl, timeoutMs, async (sendCmd) => {
    const evalRes = await sendCmd('Runtime.evaluate', {
      expression: expr,
      returnByValue: true,
      awaitPromise: false
    });
    return evalRes.result?.value || { opened: false };
  });

  if (result?.opened && settleMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, settleMs));
  }
  return result || { opened: false };
}

function isHttpUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isLocalhostUrl(url) {
  try {
    const parsed = new URL(String(url || '').trim());
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:')
      && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost');
  } catch {
    return false;
  }
}

function isSessionUrl(url) {
  const raw = String(url || '');
  return raw.includes('/c/') || raw.includes('project=');
}

/**
 * 从 CDP /json/list 返回的 target 列表中选择最适合探测的 Antigravity Workbench/会话页面目标。
 * 仅保留 HTTP(S) page target（过滤 data:/about:/chrome:/chrome-extension: 等非 HTTP(S) scheme），
 * 优先选择 127.0.0.1 / localhost 页面；多候选时优先含 /c/ 或 project= 的会话页，其次标题含 Antigravity，
 * 均不匹配时回退首个 HTTP(S) page；无可用候选返回 null。
 */
export function selectWorkbenchCdpTarget(targets) {
  if (!Array.isArray(targets)) return null;
  const candidates = targets.filter((t) => (
    t
    && t.webSocketDebuggerUrl
    && (!t.type || t.type === 'page')
    && isHttpUrl(t.url)
  ));
  if (candidates.length === 0) return null;

  const scoreTarget = (t) => {
    let score = 0;
    if (isLocalhostUrl(t.url)) score += 4;
    if (isSessionUrl(t.url)) score += 2;
    if (/antigravity/i.test(String(t.title || ''))) score += 1;
    return score;
  };

  let best = candidates[0];
  let bestScore = scoreTarget(best);
  for (let i = 1; i < candidates.length; i++) {
    const candidate = candidates[i];
    const score = scoreTarget(candidate);
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  return best;
}

export function isBlankHomepageState(evaluation, targetUrl = '') {
  if (!evaluation || evaluation.ok) return false;
  if (isSessionUrl(targetUrl)) return false;
  const missingKeys = Array.isArray(evaluation.driftErrors)
    ? evaluation.driftErrors.map((e) => e.key).filter(Boolean)
    : [];
  if (missingKeys.length === 0) return false;
  const missingChatContainer = missingKeys.includes('chat.scrollViewport') || missingKeys.includes('chat.messageList');
  if (!missingChatContainer) return false;
  return missingKeys.every((k) => SESSION_ONLY_ANCHOR_KEYS.has(k));
}

export async function discoverGuestCdpPort({ vmUi, vm, timeoutMs = 15_000 }) {
  if (!vmUi || typeof vmUi.sshExec !== 'function') {
    return {
      ok: false,
      code: 'CDP_UNAVAILABLE',
      reason: 'vmUi.sshExec 不可用，无法自动发现客户机 CDP 端口'
    };
  }
  const probeScript = [
    'AGY_RUNNING=0',
    'if pgrep -xi Antigravity >/dev/null 2>&1 || ps -axo comm 2>/dev/null | grep -qiE "(^|/)Antigravity$"; then AGY_RUNNING=1; fi',
    'AGY_DEBUG_FLAG=0',
    'if ps -axo args 2>/dev/null | grep -i "[A]ntigravity" | grep -q -- "--remote-debugging-port"; then AGY_DEBUG_FLAG=1; fi',
    'CANDIDATES=""',
    'SOURCES=""',
    'add_candidate() {',
    '  local p="$1" src="$2"',
    '  if [[ "$p" =~ ^[0-9]+$ ]] && [ "$p" -ge 1 ] && [ "$p" -le 65535 ]; then',
    '    case ",$CANDIDATES," in *",$p,"*) ;; *) CANDIDATES="${CANDIDATES:+$CANDIDATES,}$p"; SOURCES="${SOURCES:+$SOURCES,}$p:$src" ;; esac',
    '  fi',
    '}',
    'for f in "$HOME/Library/Application Support/Antigravity/DevToolsActivePort" "$HOME/Library/Application Support/antigravity-ide/DevToolsActivePort"; do',
    '  if [ -f "$f" ]; then',
    '    p=$(head -n 1 "$f" 2>/dev/null | tr -d "[:space:]")',
    '    add_candidate "$p" "DevToolsActivePort"',
    '  fi',
    'done',
    'if command -v lsof >/dev/null 2>&1; then',
    '  while IFS= read -r p; do',
    '    add_candidate "$p" "lsof"',
    '  done < <(lsof -nP -a -c Antigravity -iTCP -sTCP:LISTEN 2>/dev/null | sed -nE "s/.*(127\\.0\\.0\\.1|localhost|\\[::1\\]|\\*):([0-9]+)[[:space:]]+\\(LISTEN\\).*/\\2/p")',
    'fi',
    'ACTIVE_PORT=""',
    'ACTIVE_SOURCE=""',
    'IFS="," read -ra PORT_LIST <<< "$CANDIDATES"',
    'for p in "${PORT_LIST[@]}"; do',
    '  [ -z "$p" ] && continue',
    '  if curl -sf --max-time 2 "http://127.0.0.1:${p}/json/version" >/dev/null 2>&1 || curl -sf --max-time 2 "http://127.0.0.1:${p}/json/list" >/dev/null 2>&1; then',
    '    ACTIVE_PORT="$p"',
    '    for entry in ${SOURCES//,/ }; do',
    '      if [ "${entry%%:*}" = "$p" ]; then ACTIVE_SOURCE="${entry#*:}"; break; fi',
    '    done',
    '    break',
    '  fi',
    'done',
    'printf "AGY_RUNNING=%s\\n" "$AGY_RUNNING"',
    'printf "AGY_DEBUG_FLAG=%s\\n" "$AGY_DEBUG_FLAG"',
    'printf "CANDIDATE_PORTS=%s\\n" "$CANDIDATES"',
    'printf "ACTIVE_PORT=%s\\n" "$ACTIVE_PORT"',
    'printf "ACTIVE_SOURCE=%s\\n" "$ACTIVE_SOURCE"'
  ].join('\n');

  const execRes = await vmUi.sshExec({
    vm,
    cmdArgv: ['bash', '-lc', probeScript],
    timeoutMs
  });

  if (!execRes || !execRes.ok) {
    return {
      ok: false,
      code: execRes?.code || 'CDP_UNAVAILABLE',
      reason: execRes?.reason || '通过 SSH 探测客户机 CDP 端口失败',
      details: { source: 'auto', execRes }
    };
  }

  const parsed = {};
  for (const line of String(execRes.stdout || '').split(/\r?\n/)) {
    const eq = line.indexOf('=');
    if (eq > 0) {
      parsed[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
    }
  }

  const activePort = Number(parsed.ACTIVE_PORT);
  const candidatePorts = String(parsed.CANDIDATE_PORTS || '')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0 && n <= 65535);
  const guestRunning = parsed.AGY_RUNNING === '1';
  const guestHasDebugFlag = parsed.AGY_DEBUG_FLAG === '1';

  if (Number.isInteger(activePort) && activePort > 0 && activePort <= 65535) {
    return {
      ok: true,
      port: activePort,
      source: 'auto',
      discoverySource: parsed.ACTIVE_SOURCE || 'unknown',
      candidatePorts,
      guestRunning,
      guestHasDebugFlag
    };
  }

  let reason;
  if (!guestRunning) {
    reason = '客户机 Antigravity 当前未运行，无法自动发现可用 CDP 端口；请在客户机内通过 agy-daddy 或执行 open -a Antigravity --args --remote-debugging-port=0 启动。';
  } else if (!guestHasDebugFlag) {
    reason = '客户机 Antigravity 正在运行，但未带 --remote-debugging-port 启动（无可用 CDP 端口）；请通过 agy-daddy restart 或以 open -a Antigravity --args --remote-debugging-port=0 重启后重试。';
  } else {
    reason = '客户机 Antigravity 已运行，但未探测到响应 /json/version 或 /json/list 的本机 CDP 端口（可能尚在启动或 DevToolsActivePort 未就绪）。';
  }

  return {
    ok: false,
    code: 'CDP_UNAVAILABLE',
    reason,
    details: {
      source: 'auto',
      guestRunning,
      guestHasDebugFlag,
      candidatePorts
    }
  };
}

export async function probeAnchorsOverSshCdp({
  vmUi,
  vm,
  cdpPort = 'auto',
  cdpPortSource = null,
  timeoutMs = 15_000,
  anchorsPath,
  antigravityVersion = null,
  screenshotPath = null,
  fetchJsonFn = null,
  probeSessionFn = runCdpAnchorProbeSession,
  openConversationFn = null,
  autoOpenConversation = true
}) {
  const loaded = loadAnchorDefinitions(anchorsPath, antigravityVersion);

  let resolvedPort = cdpPort;
  let resolvedSource = cdpPortSource || (cdpPort === 'auto' || cdpPort === undefined || cdpPort === null ? 'auto' : 'explicit');
  if (resolvedPort === 'auto' || resolvedPort === undefined || resolvedPort === null) {
    const discovered = await discoverGuestCdpPort({ vmUi, vm, timeoutMs: Math.min(15_000, timeoutMs) });
    if (!discovered.ok) {
      return discovered;
    }
    resolvedPort = discovered.port;
    resolvedSource = 'auto';
  }

  const tunnel = await vmUi.startSshTunnel({ vm, cdpPort: resolvedPort, timeoutMs });
  try {
    const listUrl = `http://127.0.0.1:${tunnel.localPort}/json/list`;
    let targets;
    try {
      targets = fetchJsonFn
        ? await fetchJsonFn(listUrl, timeoutMs)
        : await fetchJson(listUrl, timeoutMs);
    } catch (err) {
      return {
        ok: false,
        code: 'CDP_UNAVAILABLE',
        cdpPort: resolvedPort,
        cdpPortSource: resolvedSource,
        reason: `Antigravity CDP 端口 (${resolvedPort}, 来源: ${resolvedSource === 'explicit' ? '显式指定' : '自动发现'}) 不可达（请确认客户机 Antigravity 已通过 agy-daddy 或 --remote-debugging-port=0 启动）: ${err?.message || err}`
      };
    }

    const target = selectWorkbenchCdpTarget(targets);
    if (!target) {
      return {
        ok: false,
        code: 'CDP_NO_TARGET',
        cdpPort: resolvedPort,
        cdpPortSource: resolvedSource,
        reason: '未在 CDP /json/list 中找到可探测的 Antigravity Workbench 页面目标（可能尚在启动闪屏）'
      };
    }

    let wsUrl = target.webSocketDebuggerUrl;
    try {
      const parsed = new URL(wsUrl);
      if ((parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') && Number(parsed.port) !== tunnel.localPort) {
        parsed.hostname = '127.0.0.1';
        parsed.port = String(tunnel.localPort);
        wsUrl = parsed.toString();
      }
    } catch {
      // keep raw wsUrl
    }

    let sessionRes = await probeSessionFn(wsUrl, loaded.definitions, {
      timeoutMs,
      captureScreenshot: Boolean(screenshotPath)
    });
    let evaluation = evaluateAnchorProbeResults(loaded.definitions, sessionRes.rawResults);
    let activeUrl = sessionRes.url || target.url || null;
    let activeTitle = sessionRes.title || target.title || null;
    let autoOpenedSession = false;

    if (autoOpenConversation && isBlankHomepageState(evaluation, activeUrl)) {
      const sidebarRowItem = evaluation.items.find((i) => i.key === 'sidebar.conversationRows');
      const hasVisibleConversation = Boolean(sidebarRowItem && sidebarRowItem.visibleCount > 0);
      const convDef = loaded.definitions.find((d) => d.key === 'sidebar.conversationRows');
      const canUseRealOpen = !openConversationFn && probeSessionFn === runCdpAnchorProbeSession && hasVisibleConversation;
      const opener = openConversationFn || (canUseRealOpen ? openFirstConversationOverCdp : null);

      if (opener) {
        try {
          const openRes = await opener(wsUrl, convDef?.selectors || [], { timeoutMs });
          if (openRes && openRes.opened) {
            autoOpenedSession = true;
            sessionRes = await probeSessionFn(wsUrl, loaded.definitions, {
              timeoutMs,
              captureScreenshot: Boolean(screenshotPath)
            });
            evaluation = evaluateAnchorProbeResults(loaded.definitions, sessionRes.rawResults);
            activeUrl = sessionRes.url || target.url || null;
            activeTitle = sessionRes.title || target.title || null;
          }
        } catch {
          // Best-effort auto-open; fall through to blank homepage BLOCKED classification
        }
      }
    }

    let savedScreenshot = null;
    if (screenshotPath && sessionRes.screenshotBuffer) {
      fs.mkdirSync(path.dirname(screenshotPath), { recursive: true });
      fs.writeFileSync(screenshotPath, sessionRes.screenshotBuffer);
      savedScreenshot = {
        path: screenshotPath,
        bytes: sessionRes.screenshotBuffer.length,
        requiresManualPiiReview: true
      };
    }

    if (isBlankHomepageState(evaluation, activeUrl)) {
      return {
        ok: false,
        code: 'CDP_NO_SESSION_VIEW',
        reason: '客户机 Antigravity 当前停留在空白首页（New Conversation），未打开任何会话导致 chat.scrollViewport / chat.messageList 不存在（非上游 DOM 漂移）',
        schemaVersion: loaded.schemaVersion,
        updatedAt: loaded.updatedAt,
        cdpPort: resolvedPort,
        cdpPortSource: resolvedSource,
        autoOpenedSession,
        targetTitle: activeTitle,
        targetUrl: activeUrl,
        screenshot: savedScreenshot,
        evaluation
      };
    }

    return {
      ok: evaluation.ok,
      code: evaluation.ok ? 'OK' : 'ANCHOR_DRIFT_DETECTED',
      schemaVersion: loaded.schemaVersion,
      updatedAt: loaded.updatedAt,
      cdpPort: resolvedPort,
      cdpPortSource: resolvedSource,
      autoOpenedSession,
      targetTitle: activeTitle,
      targetUrl: activeUrl,
      screenshot: savedScreenshot,
      evaluation
    };
  } finally {
    if (tunnel && typeof tunnel.close === 'function') {
      await tunnel.close();
    }
  }
}

async function fetchJson(url, timeoutMs = 10_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${url}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}
