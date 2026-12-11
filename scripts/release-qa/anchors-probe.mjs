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

export async function runCdpAnchorProbeSession(wsUrl, anchorDefs, opts = {}) {
  if (typeof globalThis.WebSocket !== 'function') {
    throw new Error('当前 Node.js 运行时不支持 globalThis.WebSocket');
  }
  const timeoutMs = Number.isFinite(opts.timeoutMs) ? opts.timeoutMs : 15_000;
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
  } finally {
    cleanupWs();
  }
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

export async function probeAnchorsOverSshCdp({
  vmUi,
  vm,
  cdpPort = 9222,
  timeoutMs = 15_000,
  anchorsPath,
  antigravityVersion = null,
  screenshotPath = null,
  fetchJsonFn = null,
  probeSessionFn = runCdpAnchorProbeSession
}) {
  const loaded = loadAnchorDefinitions(anchorsPath, antigravityVersion);
  const tunnel = await vmUi.startSshTunnel({ vm, cdpPort, timeoutMs });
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
        reason: `Antigravity CDP 端口 (${cdpPort}) 不可达（请确认客户机 Antigravity 已开启 --remote-debugging-port=${cdpPort}）: ${err?.message || err}`
      };
    }

    const target = selectWorkbenchCdpTarget(targets);
    if (!target) {
      return {
        ok: false,
        code: 'CDP_NO_TARGET',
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

    const sessionRes = await probeSessionFn(wsUrl, loaded.definitions, {
      timeoutMs,
      captureScreenshot: Boolean(screenshotPath)
    });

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

    const evaluation = evaluateAnchorProbeResults(loaded.definitions, sessionRes.rawResults);
    return {
      ok: evaluation.ok,
      code: evaluation.ok ? 'OK' : 'ANCHOR_DRIFT_DETECTED',
      schemaVersion: loaded.schemaVersion,
      updatedAt: loaded.updatedAt,
      targetTitle: target.title || sessionRes.title || null,
      targetUrl: target.url || sessionRes.url || null,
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
