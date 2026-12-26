// @ts-check
'use strict';

const fs = require('fs');
const path = require('path');
const { redactObject } = require('./redactor');
const { escapeHtml } = require('./format-utils');
/** @type {{ normalizeLocale: (locale: unknown, fallback?: string) => string, formatTemplate: (template: string, vars?: Record<string, unknown>) => string }} */
const hostI18n = require(path.join(__dirname, '..', 'renderer', 'host-i18n'));

const LOCALES_DIR = path.join(__dirname, '..', '..', 'locales');
const _loadedLocaleCache = new Map();

function loadLocaleJsonFromDisk(locale) {
  const norm = hostI18n.normalizeLocale(locale);
  if (_loadedLocaleCache.has(norm)) return _loadedLocaleCache.get(norm);
  let parsed = null;
  try {
    const filePath = path.join(LOCALES_DIR, `${norm}.json`);
    if (fs.existsSync(filePath)) {
      parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }
  } catch {
    parsed = null;
  }
  _loadedLocaleCache.set(norm, parsed && typeof parsed === 'object' ? parsed : null);
  return _loadedLocaleCache.get(norm);
}

function buildDiagnosticsI18nDict(locale) {
  const norm = hostI18n.normalizeLocale(locale);
  const zhBundle = loadLocaleJsonFromDisk('zh-CN') || {};
  const enBundle = loadLocaleJsonFromDisk('en') || {};
  const targetBundle = norm === 'zh-CN' ? zhBundle : (norm === 'en' ? enBundle : (loadLocaleJsonFromDisk(norm) || {}));
  const out = {};
  for (const key of Object.keys(zhBundle)) {
    if (!key.startsWith('diag.') && !key.startsWith('perm.cap.')) continue;
    if (typeof targetBundle[key] === 'string' && targetBundle[key]) {
      out[key] = targetBundle[key];
    } else if (typeof enBundle[key] === 'string' && enBundle[key]) {
      out[key] = enBundle[key];
    } else {
      out[key] = zhBundle[key];
    }
  }
  return { locale: norm, dict: out };
}

function formatDiagString(dict, key, params) {
  const template = (dict && typeof dict[key] === 'string') ? dict[key] : key;
  return hostI18n.formatTemplate(template, params);
}

function serializeJsonForScript(value) {
  return JSON.stringify(value ?? null)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

function renderDiagnosticsPageHtml(options = {}) {
  const bridgePort = options.port || options.bridgePort || null;
  const actionToken = typeof options.token === 'string' ? options.token : '';
  const canRelaunch = options.canRelaunch !== false;
  const initialHealth = options.initialHealth ? redactObject(options.initialHealth) : null;
  const nonce = typeof options.nonce === 'string' ? options.nonce.trim() : '';
  const scriptNonceAttr = nonce ? ` nonce="${escapeHtml(nonce)}"` : '';
  const { locale, dict } = buildDiagnosticsI18nDict(options.locale || 'zh-CN');
  const t = (key, params) => formatDiagString(dict, key, params);

  const bootstrapConfig = serializeJsonForScript({
    healthEndpoint: '/diagnostics/health',
    relaunchEndpoint: '/diagnostics/relaunch',
    actionToken,
    canRelaunch,
    bridgePort,
    locale,
    i18n: dict
  });
  const initialJson = serializeJsonForScript(initialHealth);

  return `<!DOCTYPE html>
<html lang="${escapeHtml(locale)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(t('diag.title'))}</title>
<style>
  :root {
    --bg: #f6f7f9;
    --surface: #ffffff;
    --surface-muted: #f0f2f5;
    --border: #dfe3ea;
    --text: #161b22;
    --muted: #59636e;
    --ok-bg: #e8f5ee;
    --ok-fg: #146c3a;
    --warn-bg: #fff4e5;
    --warn-fg: #9a5400;
    --err-bg: #fdebec;
    --err-fg: #b42318;
    --info-bg: #eef4ff;
    --info-fg: #1d4ed8;
    --btn-bg: #1f2328;
    --btn-fg: #ffffff;
    --btn-sec-bg: #ffffff;
    --btn-sec-fg: #1f2328;
    --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Hiragino Sans GB", sans-serif;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #0f1318;
      --surface: #161b22;
      --surface-muted: #1e242d;
      --border: #2c3440;
      --text: #e6edf3;
      --muted: #9aa4b2;
      --ok-bg: #12281c;
      --ok-fg: #6ee7a0;
      --warn-bg: #2b200d;
      --warn-fg: #fbbf24;
      --err-bg: #2d1417;
      --err-fg: #f87171;
      --info-bg: #152238;
      --info-fg: #93c5fd;
      --btn-bg: #e6edf3;
      --btn-fg: #0f1318;
      --btn-sec-bg: #1e242d;
      --btn-sec-fg: #e6edf3;
    }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 20px;
    background: var(--bg);
    color: var(--text);
    font-family: var(--sans);
    font-size: 13px;
    line-height: 1.5;
  }
  .container { max-width: 1120px; margin: 0 auto; display: flex; flex-direction: column; gap: 14px; }
  .header {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 16px 18px;
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
  }
  .header h1 { margin: 0; font-size: 17px; font-weight: 600; }
  .subtitle { color: var(--muted); font-size: 12px; margin-top: 2px; }
  .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  button {
    appearance: none;
    border: 1px solid var(--border);
    background: var(--btn-sec-bg);
    color: var(--btn-sec-fg);
    border-radius: 999px;
    padding: 7px 14px;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    transition: background-color 140ms ease, border-color 140ms ease, opacity 140ms ease;
  }
  button:hover:not(:disabled) {
    background: var(--surface-muted);
  }
  button.primary {
    background: var(--btn-bg);
    color: var(--btn-fg);
    border-color: transparent;
  }
  button.primary:hover:not(:disabled) {
    opacity: 0.88;
  }
  button:focus-visible,
  input:focus-visible {
    outline: 2px solid var(--info-fg);
    outline-offset: 2px;
  }
  button:disabled { opacity: 0.55; cursor: not-allowed; }
  .toggle-label {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--muted);
    font-size: 12px;
    margin-left: 4px;
    user-select: none;
  }
  .banner {
    border-radius: 10px;
    padding: 12px 16px;
    border: 1px solid var(--border);
    background: var(--surface);
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
  }
  .banner.fault { background: var(--err-bg); color: var(--err-fg); border-color: transparent; }
  .banner.healthy { background: var(--ok-bg); color: var(--ok-fg); border-color: transparent; }
  .banner.info { background: var(--info-bg); color: var(--info-fg); border-color: transparent; }
  .banner.warn { background: var(--warn-bg); color: var(--warn-fg); border-color: transparent; }
  .banner-title { font-weight: 600; font-size: 13px; }
  .banner-meta { font-family: var(--mono); font-size: 11px; opacity: 0.9; }
  .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 14px; }
  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .card-header { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
  .card h2 { margin: 0; font-size: 14px; font-weight: 600; }
  .kv-list { display: grid; grid-template-columns: 140px 1fr; gap: 6px 12px; font-size: 12px; }
  .kv-key { color: var(--muted); }
  .kv-val { font-family: var(--mono); word-break: break-word; }
  .badge {
    display: inline-block;
    padding: 2px 7px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
    font-family: var(--mono);
  }
  .badge.ok { background: var(--ok-bg); color: var(--ok-fg); }
  .badge.warn { background: var(--warn-bg); color: var(--warn-fg); }
  .badge.err { background: var(--err-bg); color: var(--err-fg); }
  .badge.info { background: var(--info-bg); color: var(--info-fg); }
  .table-wrap { width: 100%; overflow-x: auto; -webkit-overflow-scrolling: touch; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td {
    text-align: left;
    padding: 7px 8px;
    border-bottom: 1px solid var(--border);
    vertical-align: top;
  }
  th { color: var(--muted); font-weight: 600; background: var(--surface-muted); }
  td.mono, th.mono { font-family: var(--mono); font-size: 11px; word-break: break-word; }
  .subhead { font-size: 12px; font-weight: 600; color: var(--muted); margin-top: 4px; }
  .empty { color: var(--muted); font-size: 12px; padding: 6px 0; }
  @media (max-width: 640px) {
    body { padding: 12px; }
    .kv-list { grid-template-columns: 1fr; gap: 2px 0; }
    .kv-key { margin-top: 4px; }
  }
  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after { transition-duration: 0.01ms !important; animation-duration: 0.01ms !important; }
  }
  pre.stack {
    margin: 4px 0 0;
    padding: 8px;
    background: var(--surface-muted);
    border-radius: 6px;
    font-family: var(--mono);
    font-size: 11px;
    white-space: pre-wrap;
    word-break: break-word;
    max-height: 180px;
    overflow: auto;
  }
  .hidden { display: none !important; }
</style>
</head>
<body>
  <div class="container">
    <header class="header">
      <div>
        <h1>${escapeHtml(t('diag.title'))}</h1>
        <div class="subtitle">${escapeHtml(t('diag.subtitle', { port: bridgePort ? `:${bridgePort}` : '' }))}</div>
      </div>
      <div class="actions">
        <button id="refresh-btn" type="button">${escapeHtml(t('diag.refreshBtn'))}</button>
        <button id="relaunch-btn" type="button" class="primary"${canRelaunch ? '' : ' disabled'}>${escapeHtml(t('diag.relaunchBtn'))}</button>
        <label class="toggle-label">
          <input id="auto-refresh-toggle" type="checkbox" checked>
          <span>${escapeHtml(t('diag.autoRefresh'))}</span>
        </label>
      </div>
    </header>

    <div id="fault-banner" class="banner info" role="status">
      <div class="banner-title" id="fault-title">${escapeHtml(t('diag.loadingSnapshot'))}</div>
      <div class="banner-meta" id="fault-meta"></div>
    </div>

    <div id="action-status" class="banner info hidden" role="status">
      <div class="banner-title" id="action-status-text"></div>
    </div>

    <div class="grid-2">
      <section class="card" id="section-daemon">
        <div class="card-header">
          <h2>${escapeHtml(t('diag.sec1.title'))}</h2>
          <span class="badge info" id="daemon-badge">—</span>
        </div>
        <div class="kv-list" id="daemon-kv"></div>
      </section>

      <section class="card" id="section-antigravity">
        <div class="card-header">
          <h2>${escapeHtml(t('diag.sec2.title'))}</h2>
          <span class="badge info" id="ag-badge">—</span>
        </div>
        <div class="kv-list" id="ag-kv"></div>
        <div class="subhead">${escapeHtml(t('diag.sec2.upgradesSubhead'))}</div>
        <div id="upgrade-events-wrap"></div>
      </section>
    </div>

    <section class="card" id="section-cdp">
      <div class="card-header">
        <h2>${escapeHtml(t('diag.sec3.title'))}</h2>
        <span class="badge info" id="cdp-badge">—</span>
      </div>
      <div class="kv-list" id="cdp-kv"></div>
      <div class="subhead">${escapeHtml(t('diag.sec3.matchedSubhead'))}</div>
      <div id="cdp-matched-wrap"></div>
      <div class="subhead">${escapeHtml(t('diag.sec3.filteredSubhead'))}</div>
      <div id="cdp-filtered-wrap"></div>
    </section>

    <section class="card" id="section-injection">
      <div class="card-header">
        <h2>${escapeHtml(t('diag.sec4.title'))}</h2>
        <span class="badge info" id="injection-badge">—</span>
      </div>
      <div class="kv-list" id="injection-kv"></div>
      <div id="anchors-wrap"></div>
    </section>

    <section class="card" id="section-plugins">
      <div class="card-header">
        <h2>${escapeHtml(t('diag.sec5.title'))}</h2>
        <span class="badge info" id="plugins-badge">—</span>
      </div>
      <div id="plugins-wrap"></div>
    </section>
  </div>

  <script id="agy-diag-config" type="application/json">${bootstrapConfig}</script>
  <script id="agy-initial-health" type="application/json">${initialJson}</script>
  <script${scriptNonceAttr}>
  (() => {
    const cfgEl = document.getElementById('agy-diag-config');
    const initEl = document.getElementById('agy-initial-health');
    const cfg = cfgEl ? JSON.parse(cfgEl.textContent || '{}') : {};
    const i18nDict = (cfg && cfg.i18n && typeof cfg.i18n === 'object') ? cfg.i18n : {};
    function t(key, params) {
      let str = typeof i18nDict[key] === 'string' ? i18nDict[key] : String(key);
      if (params && typeof params === 'object') {
        str = str.replace(/\\{(\\w+)\\}/g, (_, k) => (params[k] !== undefined && params[k] !== null ? String(params[k]) : ''));
      }
      return str;
    }
    let currentHealth = initEl && initEl.textContent ? JSON.parse(initEl.textContent) : null;
    let lastUpdatedAt = null;
    let refreshTimer = null;
    let fetchInFlight = false;
    let relaunchBusy = false;

    const TRUST_LABELS = {
      T0: t('diag.trust.T0'),
      T1: t('diag.trust.T1'),
      T2: t('diag.trust.T2')
    };

    const FAULT_CODE_LABELS = {
      missing_cdp_switch: t('diag.fault.missing_cdp_switch'),
      relaunch_blocked_or_timeout: t('diag.fault.relaunch_blocked_or_timeout'),
      cdp_zero_targets: t('diag.fault.cdp_zero_targets'),
      injection_error: t('diag.fault.injection_error'),
      core_anchor_missing: t('diag.fault.core_anchor_missing')
    };

    const NODE_STATE_LABELS = {
      active: t('diag.node.active'),
      not_applicable: t('diag.node.not_applicable'),
      inactive: t('diag.node.inactive'),
      error: t('diag.node.error'),
      starting: t('diag.node.starting'),
      stopped: t('diag.node.stopped')
    };

    function formatProbeSource(source) {
      if (source === 'runtime' || source === 'live') return t('diag.probe.runtime');
      if (source === 'static') return t('diag.probe.static');
      return source || t('diag.probe.static');
    }

    function formatPermissionLabel(perm) {
      const p = String(perm || '');
      const capKey = 'perm.cap.' + p;
      if (typeof i18nDict[capKey] === 'string') return i18nDict[capKey];
      if (p.startsWith('net:outbound:')) return t('diag.perm.netOutbound', { host: p.slice('net:outbound:'.length) });
      if (p.startsWith('env:')) return t('diag.perm.envVar', { name: p.slice(4) });
      if (p.startsWith('fs:path:')) return t('diag.perm.fsPath', { path: p.slice(8) });
      return p;
    }

    function formatEnforcementLabel(cap) {
      const raw = String(cap?.enforcementLabel || '');
      if (raw && raw !== 'IPC 强制' && raw !== '主进程信任' && raw !== '仅 fetch 校验') {
        return raw;
      }
      if (cap?.enforcement === 'enforced') return t('diag.enforce.enforced');
      if (cap?.enforcement === 'pending') return t('diag.enforce.pending');
      if (cap?.enforcement === 'unsupported') return t('diag.enforce.unsupported');
      if (cap?.enforcement === 'host-api-enforced') {
        return String(cap?.permission || '').indexOf('net:outbound:') === 0 ? t('diag.enforce.netOnly') : t('diag.enforce.hostApi');
      }
      if (cap?.enforcement === 'in-process-trusted') return t('diag.enforce.trusted');
      return t('diag.enforce.declaredOnly');
    }

    function formatIsolationMode(isoReport) {
      if (isoReport?.nodeIsolation === 'in-process') return t('diag.iso.inProcess');
      const permModel = isoReport?.permissionModel;
      if (permModel === 'pending' || !permModel) return t('diag.iso.pending');
      if (permModel === 'unsupported') return t('diag.iso.unsupported');
      return t('diag.iso.enabled');
    }

    const faultBanner = document.getElementById('fault-banner');
    const faultTitle = document.getElementById('fault-title');
    const faultMeta = document.getElementById('fault-meta');
    const actionStatus = document.getElementById('action-status');
    const actionStatusText = document.getElementById('action-status-text');
    const refreshBtn = document.getElementById('refresh-btn');
    const relaunchBtn = document.getElementById('relaunch-btn');
    const autoToggle = document.getElementById('auto-refresh-toggle');

    function el(tag, attrs = {}, children = []) {
      const node = document.createElement(tag);
      for (const [k, v] of Object.entries(attrs)) {
        if (k === 'className') node.className = v;
        else if (k === 'text') node.textContent = v;
        else node.setAttribute(k, v);
      }
      for (const child of children) {
        if (typeof child === 'string') node.appendChild(document.createTextNode(child));
        else if (child) node.appendChild(child);
      }
      return node;
    }

    function clear(node) {
      while (node.firstChild) node.removeChild(node.firstChild);
    }

    function renderKv(container, rows) {
      clear(container);
      for (const [key, val] of rows) {
        container.appendChild(el('div', { className: 'kv-key', text: key }));
        const valNode = el('div', { className: 'kv-val' });
        if (val instanceof Node) valNode.appendChild(val);
        else valNode.textContent = val === null || val === undefined || val === '' ? '—' : String(val);
        container.appendChild(valNode);
      }
    }

    function makeTable(headers, rows, emptyText) {
      if (!rows.length) return el('div', { className: 'empty', text: emptyText });
      const thead = el('thead', {}, [el('tr', {}, headers.map((h) => el('th', { text: h })))]);
      const tbody = el('tbody', {}, rows.map((cols) => el('tr', {}, cols.map((c) => {
        if (c instanceof Node) return el('td', {}, [c]);
        if (c && typeof c === 'object' && c.node) return el('td', { className: c.className || '' }, [c.node]);
        if (c && typeof c === 'object') return el('td', { className: c.className || '', text: c.text ?? '—' });
        return el('td', { text: c === null || c === undefined || c === '' ? '—' : String(c) });
      }))));
      return el('div', { className: 'table-wrap' }, [el('table', {}, [thead, tbody])]);
    }

    function formatMs(ms) {
      const n = Number(ms);
      if (!Number.isFinite(n) || n < 0) return '—';
      if (n < 1000) return n + ' ms';
      const sec = Math.floor(n / 1000);
      if (sec < 60) return sec + ' s';
      const min = Math.floor(sec / 60);
      return min + ' m ' + (sec % 60) + ' s';
    }

    function renderSnapshot(health) {
      if (!health || typeof health !== 'object') return;
      const d = health.daemon || {};
      const ag = health.antigravity || {};
      const cdp = health.cdp || {};
      const inj = health.injection || {};
      const plugins = Array.isArray(health.plugins) ? health.plugins : [];
      const fault = health.fault || {};

      // Fault Banner
      faultBanner.className = 'banner ' + (fault.active ? 'fault' : 'healthy');
      if (fault.active) {
        const faultLabel = FAULT_CODE_LABELS[fault.code] || fault.code || t('diag.fault.unknown');
        faultTitle.textContent = t('diag.fault.detectedTitle', {
          label: faultLabel,
          durationHint: fault.exceeded5s ? t('diag.fault.over5s') : t('diag.fault.under5s')
        });
        faultMeta.textContent = [
          fault.reason || '',
          fault.pid ? t('diag.fault.pidLabel', { pid: fault.pid }) : '',
          t('diag.fault.durationLabel', { duration: formatMs(fault.durationMs) }),
          lastUpdatedAt ? t('diag.fault.updatedAt', { time: lastUpdatedAt }) : ''
        ].filter(Boolean).join(' · ');
      } else {
        faultTitle.textContent = t('diag.healthy.title');
        faultMeta.textContent = [
          ag.running ? t('diag.healthy.agRunning', { version: ag.version || '', pid: ag.pid || '—' }) : t('diag.healthy.agNotRunning'),
          t('diag.healthy.anchorsCount', { healthy: inj.anchors?.healthyCount ?? 0, total: inj.anchors?.total ?? 15 }),
          lastUpdatedAt ? t('diag.fault.updatedAt', { time: lastUpdatedAt }) : ''
        ].filter(Boolean).join(' · ');
      }

      // Daemon & Launcher
      const daemonBadge = document.getElementById('daemon-badge');
      daemonBadge.className = 'badge ' + (d.hasSessionEnvPollution ? 'err' : 'ok');
      daemonBadge.textContent = d.hasSessionEnvPollution ? t('diag.daemon.envPolluted') : t('diag.daemon.envIsolated');
      renderKv(document.getElementById('daemon-kv'), [
        [t('diag.daemon.kvPid'), d.pid],
        [t('diag.daemon.kvPort'), d.bridgePort],
        [t('diag.daemon.kvStartedAt'), d.startedAt],
        [t('diag.daemon.kvUptime'), formatMs(d.uptimeMs)],
        [t('diag.daemon.kvInheritedVars'), Array.isArray(d.inheritedSessionVars) && d.inheritedSessionVars.length ? d.inheritedSessionVars.join(', ') : t('diag.common.none')],
        [t('diag.daemon.kvEnvStatus'), d.hasSessionEnvPollution ? t('diag.daemon.envPollutedDetail') : t('diag.daemon.envIsolatedDetail')]
      ]);

      // Antigravity
      const agBadge = document.getElementById('ag-badge');
      agBadge.className = 'badge ' + (!ag.running ? 'warn' : (ag.hasDebugSwitch ? 'ok' : 'err'));
      agBadge.textContent = !ag.running ? t('diag.ag.badgeNotRunning') : (ag.hasDebugSwitch ? t('diag.ag.badgeDebugOn') : t('diag.ag.badgeDebugOff'));
      const relaunch = ag.lastRelaunch || {};
      const relaunchText = relaunch.status
        ? [relaunch.status, relaunch.reason, relaunch.blockedBy ? t('diag.ag.blockedBy', { reason: relaunch.blockedBy }) : '', relaunch.at].filter(Boolean).join(' · ')
        : '—';
      renderKv(document.getElementById('ag-kv'), [
        [t('diag.ag.kvStatus'), ag.running ? t('diag.ag.running') : t('diag.ag.badgeNotRunning')],
        [t('diag.ag.kvPid'), ag.pid],
        [t('diag.ag.kvVersion'), ag.version],
        [t('diag.ag.kvLastInjected'), ag.lastInjectedVersion],
        [t('diag.ag.kvDebugSwitch'), ag.hasDebugSwitch ? t('diag.ag.on') : t('diag.ag.off')],
        [t('diag.ag.kvLastRelaunch'), relaunchText]
      ]);
      const upWrap = document.getElementById('upgrade-events-wrap');
      clear(upWrap);
      const upEvents = Array.isArray(ag.upgradeEvents) ? ag.upgradeEvents : [];
      const outcomeLabels = {
        succeeded: t('diag.ag.outcome.succeeded'),
        failed: t('diag.ag.outcome.failed'),
        blocked: t('diag.ag.outcome.blocked'),
        rolled_back: t('diag.ag.outcome.rolled_back'),
        attempting: t('diag.ag.outcome.attempting'),
        deferred: t('diag.ag.outcome.deferred')
      };
      upWrap.appendChild(makeTable(
        [t('diag.ag.colTime'), t('diag.ag.colVersionChange'), t('diag.ag.colPid'), t('diag.ag.colOutcome'), t('diag.ag.colReason')],
        upEvents.map((ev) => [
          { className: 'mono', text: ev.at || '—' },
          { className: 'mono', text: (ev.fromVersion || '?') + ' → ' + (ev.toVersion || '?') },
          { className: 'mono', text: ev.pid ?? '—' },
          el('span', { className: 'badge ' + (ev.outcome === 'succeeded' ? 'ok' : (ev.outcome === 'attempting' || ev.outcome === 'deferred' ? 'warn' : 'err')), text: outcomeLabels[ev.outcome] || ev.outcome || '—' }),
          { className: 'mono', text: ev.reason || '—' }
        ]),
        t('diag.ag.noUpgrades')
      ));

      // CDP
      const matched = Array.isArray(cdp.targets?.matched) ? cdp.targets.matched : [];
      const filtered = Array.isArray(cdp.targets?.filtered) ? cdp.targets.filtered : [];
      const cdpBadge = document.getElementById('cdp-badge');
      cdpBadge.className = 'badge ' + (cdp.reachable && matched.length > 0 ? 'ok' : 'err');
      cdpBadge.textContent = t('diag.cdp.badgeSummary', {
        reach: cdp.reachable ? t('diag.cdp.reachable') : t('diag.cdp.unreachable'),
        matched: matched.length,
        filtered: filtered.length
      });
      renderKv(document.getElementById('cdp-kv'), [
        [t('diag.cdp.kvPort'), cdp.port],
        [t('diag.cdp.kvPortsTried'), Array.isArray(cdp.portsTried) && cdp.portsTried.length ? cdp.portsTried.join(', ') : t('diag.common.none')],
        [t('diag.cdp.kvStatus'), cdp.reachable ? t('diag.cdp.reachable') : t('diag.cdp.unreachable')],
        [t('diag.cdp.kvTotal'), cdp.targets?.total ?? (matched.length + filtered.length)]
      ]);
      const matchedWrap = document.getElementById('cdp-matched-wrap');
      clear(matchedWrap);
      matchedWrap.appendChild(makeTable(
        [t('diag.cdp.colId'), t('diag.cdp.colType'), t('diag.cdp.colTitle'), t('diag.cdp.colUrl')],
        matched.map((tRow) => [
          { className: 'mono', text: tRow.id || '—' },
          { className: 'mono', text: tRow.type || '—' },
          tRow.title || '—',
          { className: 'mono', text: tRow.url || '—' }
        ]),
        t('diag.cdp.noMatched')
      ));
      const filteredWrap = document.getElementById('cdp-filtered-wrap');
      clear(filteredWrap);
      filteredWrap.appendChild(makeTable(
        [t('diag.cdp.colId'), t('diag.cdp.colType'), t('diag.cdp.colTitle'), t('diag.cdp.colUrl'), t('diag.cdp.colFilterReason')],
        filtered.map((tRow) => [
          { className: 'mono', text: tRow.id || '—' },
          { className: 'mono', text: tRow.type || '—' },
          tRow.title || '—',
          { className: 'mono', text: tRow.url || '—' },
          el('span', { className: 'badge warn', text: tRow.filterReason || '—' })
        ]),
        t('diag.cdp.noFiltered')
      ));

      // UI Injection & Anchor Probes
      const anchors = inj.anchors || { total: 15, healthyCount: 0, missingCount: 15, items: [] };
      const injBadge = document.getElementById('injection-badge');
      const alwaysHealthy = Number.isFinite(anchors.alwaysHealthyCount) ? anchors.alwaysHealthyCount : (anchors.healthyCount ?? 0);
      const alwaysTotal = Number.isFinite(anchors.alwaysTotal) ? anchors.alwaysTotal : (anchors.total ?? 15);
      const onDemandActive = Number.isFinite(anchors.onDemandActiveCount) ? anchors.onDemandActiveCount : 0;
      const onDemandTotal = Number.isFinite(anchors.onDemandTotal) ? anchors.onDemandTotal : 0;
      const hasSplitCounts = Number.isFinite(anchors.alwaysTotal) && anchors.alwaysTotal > 0;
      injBadge.className = 'badge ' + (inj.lastInjectError ? 'err' : (anchors.missingCount > 0 ? 'warn' : 'ok'));
      injBadge.textContent = hasSplitCounts
        ? t('diag.inj.badgeSummarySplit', {
            alwaysHealthy,
            alwaysTotal,
            onDemandActive,
            onDemandTotal,
            source: formatProbeSource(inj.probeSource)
          })
        : t('diag.inj.badgeSummary', {
            healthy: anchors.healthyCount ?? 0,
            total: anchors.total ?? 15,
            source: formatProbeSource(inj.probeSource)
          });
      renderKv(document.getElementById('injection-kv'), [
        [t('diag.inj.kvCount'), inj.injectedCount],
        [t('diag.inj.kvSource'), formatProbeSource(inj.probeSource)],
        [t('diag.inj.kvAgVer'), inj.antigravityVersion],
        [t('diag.inj.kvLastErr'), inj.lastInjectError || t('diag.common.none')]
      ]);
      const anchorsWrap = document.getElementById('anchors-wrap');
      clear(anchorsWrap);
      const anchorItems = Array.isArray(anchors.items) ? anchors.items : [];
      anchorsWrap.appendChild(makeTable(
        [t('diag.inj.colAnchor'), t('diag.inj.colKind'), t('diag.inj.colStatus'), t('diag.inj.colSelector'), t('diag.inj.colAffected')],
        anchorItems.map((a) => {
          const isOnDemand = a.presence === 'on-demand';
          const statusClass = a.status === 'ok' ? 'ok' : (a.status === 'inactive' ? 'info' : 'err');
          const statusLabel = a.status === 'ok'
            ? t('diag.inj.statusOk')
            : (a.status === 'inactive' ? t('diag.inj.statusInactive') : t('diag.inj.statusMissing'));
          return [
            { className: 'mono', text: a.name },
            el('span', { className: 'badge ' + (isOnDemand ? 'info' : 'ok'), text: isOnDemand ? t('diag.inj.kindOnDemand') : t('diag.inj.kindAlways') }),
            el('span', { className: 'badge ' + statusClass, text: statusLabel }),
            { className: 'mono', text: a.matchedSelector || (a.status === 'inactive' ? t('diag.inj.unopened') : t('diag.inj.unmatched')) },
            { className: 'mono', text: Array.isArray(a.affectedPlugins) && a.affectedPlugins.length ? a.affectedPlugins.join(', ') : '—' }
          ];
        }),
        t('diag.inj.noAnchors')
      ));

      // Plugins Health
      const isPluginMounted = (p) => (typeof p?.mounted === 'boolean' ? p.mounted : Boolean(p?.rendererMounted));
      const mountedCount = plugins.filter((p) => isPluginMounted(p)).length;
      const errCount = plugins.filter((p) => p.lastError || p.nodeState === 'error').length;
      const pluginsBadge = document.getElementById('plugins-badge');
      pluginsBadge.className = 'badge ' + (errCount > 0 ? 'err' : 'ok');
      pluginsBadge.textContent = t('diag.plugins.badgeSummary', {
        total: plugins.length,
        mounted: mountedCount,
        errPart: errCount ? t('diag.plugins.badgeErrPart', { count: errCount }) : ''
      });
      const pluginsWrap = document.getElementById('plugins-wrap');
      clear(pluginsWrap);
      pluginsWrap.appendChild(makeTable(
        [
          t('diag.plugins.colPlugin'),
          t('diag.plugins.colEnabled'),
          t('diag.plugins.colDaemon'),
          t('diag.plugins.colPerms'),
          t('diag.plugins.colUiMount'),
          t('diag.plugins.colMissingAnchors'),
          t('diag.plugins.colLastErr')
        ],
        plugins.map((p) => {
          const errNode = el('div');
          if (p.lastError) errNode.appendChild(el('div', { className: 'kv-val', text: p.lastError }));
          if (p.lastErrorStack) errNode.appendChild(el('pre', { className: 'stack', text: p.lastErrorStack }));
          if (!p.lastError && !p.lastErrorStack) errNode.textContent = '—';
          const nodeBadgeClass = p.nodeState === 'active' || p.nodeState === 'not_applicable'
            ? 'ok'
            : (p.nodeState === 'error' ? 'err' : 'warn');
          const isoReport = p.isolationReport || null;
          const trustLevel = isoReport?.trustLevel || p.trustLevel || 'T2';
          const trustText = TRUST_LABELS[trustLevel] || trustLevel;
          const permNode = el('div');
          permNode.appendChild(el('div', {}, [
            el('span', { className: 'badge ' + (trustLevel === 'T2' ? 'warn' : 'info'), text: trustText + ' · ' + formatIsolationMode(isoReport) })
          ]));
          const caps = Array.isArray(isoReport?.grantedCapabilities) ? isoReport.grantedCapabilities : [];
          if (caps.length > 0) {
            const capSep = cfg.locale === 'en' ? ', ' : '、';
            const capText = caps.map((c) => formatPermissionLabel(c.permission) + ' (' + formatEnforcementLabel(c) + ')').join(capSep);
            permNode.appendChild(el('div', { className: 'subtitle', text: capText }));
          }
          if (Array.isArray(isoReport?.grantedEnv) && isoReport.grantedEnv.length > 0) {
            permNode.appendChild(el('div', { className: 'subtitle', text: t('diag.plugins.grantedEnv', { vars: isoReport.grantedEnv.join(', ') }) }));
          }
          if (isoReport?.refusalReason) {
            permNode.appendChild(el('div', { className: 'subtitle', text: t('diag.plugins.refused', { reason: isoReport.refusalReason }) }));
          }
          if (trustLevel === 'T2') {
            permNode.appendChild(el('div', {
              className: 'subtitle',
              text: isoReport?.t2Warning || t('diag.plugins.t2Warning')
            }));
          }
          return [
            el('div', {}, [el('div', { text: p.name || p.id }), el('div', { className: 'subtitle mono', text: p.id })]),
            p.enabled ? t('diag.plugins.yes') : t('diag.plugins.no'),
            el('span', { className: 'badge ' + nodeBadgeClass, text: NODE_STATE_LABELS[p.nodeState] || p.nodeState || '—' }),
            permNode,
            el('span', {
              className: 'badge ' + (isPluginMounted(p) ? 'ok' : (p.enabled ? 'warn' : 'info')),
              text: isPluginMounted(p)
                ? (p.hasRenderer === false ? t('diag.plugins.mountedBackendOnly') : t('diag.plugins.mounted'))
                : t('diag.plugins.unmounted')
            }),
            { className: 'mono', text: Array.isArray(p.affectedByMissingAnchors) && p.affectedByMissingAnchors.length ? p.affectedByMissingAnchors.join(', ') : '—' },
            errNode
          ];
        }),
        t('diag.plugins.noPlugins')
      ));
    }

    async function fetchHealth() {
      if (fetchInFlight) return;
      fetchInFlight = true;
      refreshBtn.disabled = true;
      try {
        const res = await fetch(cfg.healthEndpoint || '/diagnostics/health', { cache: 'no-store' });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        currentHealth = await res.json();
        lastUpdatedAt = new Date().toLocaleTimeString();
        renderSnapshot(currentHealth);
      } catch (err) {
        const errMsg = err && err.message ? err.message : String(err);
        if (currentHealth) {
          faultBanner.className = 'banner warn';
          faultTitle.textContent = t('diag.fetch.failWithSnapshot');
          faultMeta.textContent = [
            lastUpdatedAt ? t('diag.fetch.lastUpdated', { time: lastUpdatedAt }) : t('diag.fetch.initialSnapshot'),
            t('diag.fetch.confirmDaemon', { err: errMsg })
          ].join(' · ');
        } else {
          faultBanner.className = 'banner fault';
          faultTitle.textContent = t('diag.fetch.cannotConnectTitle');
          faultMeta.textContent = t('diag.fetch.cannotConnectMeta', { err: errMsg });
        }
      } finally {
        fetchInFlight = false;
        refreshBtn.disabled = false;
      }
    }

    async function triggerRelaunch() {
      if (relaunchBusy || !cfg.canRelaunch) return;
      relaunchBusy = true;
      relaunchBtn.disabled = true;
      actionStatus.className = 'banner info';
      actionStatusText.textContent = t('diag.relaunch.running');
      try {
        const res = await fetch(cfg.relaunchEndpoint || '/diagnostics/relaunch', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-AGY-Diagnostics-Token': cfg.actionToken || ''
          },
          body: '{}'
        });
        const data = await res.json().catch(() => ({ ok: false, error: 'HTTP ' + res.status }));
        if (res.ok && data && data.ok) {
          actionStatus.className = 'banner healthy';
          actionStatusText.textContent = t('diag.relaunch.done', { action: data.action || 'ok' });
        } else {
          actionStatus.className = 'banner warn';
          actionStatusText.textContent = t('diag.relaunch.incomplete', { reason: data?.relaunch?.reason || data?.reason || data?.error || ('HTTP ' + res.status) });
        }
      } catch (err) {
        actionStatus.className = 'banner fault';
        actionStatusText.textContent = t('diag.relaunch.failed', { err: err && err.message ? err.message : String(err) });
      } finally {
        relaunchBusy = false;
        relaunchBtn.disabled = !cfg.canRelaunch;
        await fetchHealth();
      }
    }

    function syncAutoRefresh() {
      if (refreshTimer) {
        clearInterval(refreshTimer);
        refreshTimer = null;
      }
      if (autoToggle.checked) {
        refreshTimer = setInterval(() => { void fetchHealth(); }, 5000);
      }
    }

    refreshBtn.addEventListener('click', () => { void fetchHealth(); });
    relaunchBtn.addEventListener('click', () => { void triggerRelaunch(); });
    autoToggle.addEventListener('change', syncAutoRefresh);

    if (currentHealth) renderSnapshot(currentHealth);
    syncAutoRefresh();
    void fetchHealth();
  })();
  </script>
</body>
</html>
`;
}

function createDiagnosticsPageHandler(options = {}) {
  const getHealth = typeof options.getHealth === 'function' ? options.getHealth : null;
  const getLocale = typeof options.getLocale === 'function' ? options.getLocale : null;
  return async (ctx = {}) => {
    let initialHealth = null;
    if (getHealth) {
      try {
        initialHealth = await getHealth();
      } catch {}
    }
    const resolvedLocale = ctx.locale || (getLocale ? getLocale() : '') || options.locale || 'zh-CN';
    return renderDiagnosticsPageHtml({
      port: ctx.port || options.port || null,
      token: ctx.token || options.token || '',
      canRelaunch: ctx.canRelaunch ?? (typeof options.onRelaunch === 'function'),
      initialHealth,
      nonce: ctx.nonce || options.nonce || '',
      locale: resolvedLocale
    });
  };
}

function registerStandaloneDiagnostics(daemon, options = {}) {
  const bridge = daemon?.bridge;
  if (!bridge || typeof bridge.registerDiagnosticsPage !== 'function') {
    return () => {};
  }
  const getHealth = options.getHealth || (typeof daemon.getDiagnosticHealth === 'function'
    ? () => daemon.getDiagnosticHealth()
    : null);
  const getLocale = typeof options.getLocale === 'function'
    ? options.getLocale
    : (() => {
        if (typeof daemon?.getHostLocale === 'function') {
          const direct = daemon.getHostLocale();
          if (direct) return direct;
        }
        if (daemon?.hostLocale) return daemon.hostLocale;
        const sticky = typeof daemon?.bus?.getState === 'function'
          ? daemon.bus.getState('state:host.locale@1')
          : null;
        const val = sticky && typeof sticky === 'object'
          ? (sticky.value && typeof sticky.value === 'object' ? sticky.value : sticky)
          : null;
        return String(val?.bcp47 || val?.locale || val?.lang || '').trim();
      });
  const onRelaunch = typeof options.onRelaunch === 'function' ? options.onRelaunch : null;

  const unregisterPage = bridge.registerDiagnosticsPage(
    createDiagnosticsPageHandler({ getHealth, onRelaunch, getLocale })
  );
  const unregisterRelaunch = onRelaunch && typeof bridge.registerDiagnosticsRelaunch === 'function'
    ? bridge.registerDiagnosticsRelaunch(onRelaunch)
    : () => {};

  return () => {
    try { unregisterPage(); } catch {}
    try { unregisterRelaunch(); } catch {}
  };
}

module.exports = {
  renderDiagnosticsPageHtml,
  createDiagnosticsPageHandler,
  registerStandaloneDiagnostics
};
