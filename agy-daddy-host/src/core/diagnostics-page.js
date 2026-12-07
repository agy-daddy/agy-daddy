'use strict';

const { redactObject } = require('./redactor');

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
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

  const bootstrapConfig = serializeJsonForScript({
    healthEndpoint: '/diagnostics/health',
    relaunchEndpoint: '/diagnostics/relaunch',
    actionToken,
    canRelaunch,
    bridgePort
  });
  const initialJson = serializeJsonForScript(initialHealth);

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Agy-Daddy 独立健康诊断面板</title>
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
        <h1>Agy-Daddy 独立健康诊断面板</h1>
        <div class="subtitle">独立健康诊断服务 · 仅本机可访问 127.0.0.1${bridgePort ? `:${escapeHtml(bridgePort)}` : ''} · 不依赖 Antigravity 界面</div>
      </div>
      <div class="actions">
        <button id="refresh-btn" type="button">手动刷新</button>
        <button id="relaunch-btn" type="button" class="primary"${canRelaunch ? '' : ' disabled'}>一键补参重启 Antigravity</button>
        <label class="toggle-label">
          <input id="auto-refresh-toggle" type="checkbox" checked>
          <span>自动刷新 (5s)</span>
        </label>
      </div>
    </header>

    <div id="fault-banner" class="banner info" role="status">
      <div class="banner-title" id="fault-title">正在读取健康状态快照...</div>
      <div class="banner-meta" id="fault-meta"></div>
    </div>

    <div id="action-status" class="banner info hidden" role="status">
      <div class="banner-title" id="action-status-text"></div>
    </div>

    <div class="grid-2">
      <section class="card" id="section-daemon">
        <div class="card-header">
          <h2>1. 后台服务与启动器</h2>
          <span class="badge info" id="daemon-badge">—</span>
        </div>
        <div class="kv-list" id="daemon-kv"></div>
      </section>

      <section class="card" id="section-antigravity">
        <div class="card-header">
          <h2>2. Antigravity 进程与版本升级</h2>
          <span class="badge info" id="ag-badge">—</span>
        </div>
        <div class="kv-list" id="ag-kv"></div>
        <div class="subhead">近期版本升级记录</div>
        <div id="upgrade-events-wrap"></div>
      </section>
    </div>

    <section class="card" id="section-cdp">
      <div class="card-header">
        <h2>3. 调试端口（CDP）与窗口页面</h2>
        <span class="badge info" id="cdp-badge">—</span>
      </div>
      <div class="kv-list" id="cdp-kv"></div>
      <div class="subhead">已接入窗口</div>
      <div id="cdp-matched-wrap"></div>
      <div class="subhead">已忽略页面</div>
      <div id="cdp-filtered-wrap"></div>
    </section>

    <section class="card" id="section-injection">
      <div class="card-header">
        <h2>4. 界面注入与页面锚点检测</h2>
        <span class="badge info" id="injection-badge">—</span>
      </div>
      <div class="kv-list" id="injection-kv"></div>
      <div id="anchors-wrap"></div>
    </section>

    <section class="card" id="section-plugins">
      <div class="card-header">
        <h2>5. 插件健康（后台服务与界面挂载）</h2>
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
    let currentHealth = initEl && initEl.textContent ? JSON.parse(initEl.textContent) : null;
    let lastUpdatedAt = null;
    let refreshTimer = null;
    let fetchInFlight = false;
    let relaunchBusy = false;

    const TRUST_LABELS = {
      T0: 'T0 官方',
      T1: 'T1 社区',
      T2: 'T2 未审核'
    };

    const FAULT_CODE_LABELS = {
      missing_cdp_switch: '未开启调试端口',
      relaunch_blocked_or_timeout: '自动重启受阻或超时',
      cdp_zero_targets: '未发现可接入窗口',
      injection_error: '界面注入异常',
      core_anchor_missing: '核心页面锚点缺失'
    };

    const NODE_STATE_LABELS = {
      active: '运行中',
      not_applicable: '仅界面',
      inactive: '未启动',
      error: '异常',
      starting: '启动中',
      stopped: '已停止'
    };

    const PERMISSION_LABELS = {
      'dom:read': '读取页面内容',
      'dom:write': '修改页面界面',
      'page:main-world': '访问主页面环境',
      'rpc:read': '读取对话与状态',
      'rpc:write': '修改对话与设置',
      'bridge:route': '注册本地服务接口',
      'fs:plugin-data': '读写插件数据目录',
      'fs:brain-read': '只读会话记录目录',
      'fs:user-files': '读取工作区文件',
      'net:listen': '监听本地网络端口',
      'net:outbound:*': '访问外部网络',
      'process:spawn': '启动外部子进程',
      'host:launch-args': '配置启动参数',
      'host:control': '调用底座管理接口',
      'native:install': '同步原生扩展配置',
      'ui:desktop-overlay': '显示桌面悬浮窗口',
      'notifications:channel': '注册通知通道',
      'git:read': '读取 Git 状态',
      'git:write': '执行 Git 变更操作',
      'github:read': '读取 GitHub 信息',
      'github:write': '提交 GitHub 操作',
      'agents:adapter': '接入外部 Agent',
      'env:*': '读取环境变量'
    };

    function formatProbeSource(source) {
      if (source === 'runtime' || source === 'live') return '实时检测';
      if (source === 'static') return '静态配置';
      return source || '静态配置';
    }

    function formatPermissionLabel(perm) {
      const p = String(perm || '');
      if (PERMISSION_LABELS[p]) return PERMISSION_LABELS[p];
      if (p.startsWith('net:outbound:')) return '访问外网（' + p.slice('net:outbound:'.length) + '）';
      if (p.startsWith('env:')) return '读取环境变量（' + p.slice(4) + '）';
      if (p.startsWith('fs:path:')) return '读取目录（' + p.slice(8) + '）';
      return p;
    }

    function formatEnforcementLabel(cap) {
      const raw = String(cap?.enforcementLabel || '');
      if (raw && raw !== 'IPC 强制' && raw !== '主进程信任' && raw !== '仅 fetch 校验') {
        return raw;
      }
      if (cap?.enforcement === 'enforced') return '已隔离';
      if (cap?.enforcement === 'pending') return '未启动';
      if (cap?.enforcement === 'unsupported') return '未启用';
      if (cap?.enforcement === 'host-api-enforced') {
        return String(cap?.permission || '').indexOf('net:outbound:') === 0 ? '仅网络请求校验' : '底座校验';
      }
      if (cap?.enforcement === 'in-process-trusted') return '官方内置信任';
      return '仅声明';
    }

    function formatIsolationMode(isoReport) {
      if (isoReport?.nodeIsolation === 'in-process') return '底座内运行';
      const permModel = isoReport?.permissionModel;
      if (permModel === 'pending' || !permModel) return '独立进程（未启动）';
      if (permModel === 'unsupported') return '独立进程（未启用权限隔离）';
      return '独立进程（权限隔离已启用）';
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
        const faultLabel = FAULT_CODE_LABELS[fault.code] || fault.code || '未知异常';
        faultTitle.textContent = '检测到运行异常：' + faultLabel + (fault.exceeded5s ? '（已持续超过 5 秒，已显示状态栏提醒）' : '（持续未满 5 秒）');
        faultMeta.textContent = [
          fault.reason || '',
          fault.pid ? '进程 ' + fault.pid : '',
          '持续 ' + formatMs(fault.durationMs),
          lastUpdatedAt ? '更新于 ' + lastUpdatedAt : ''
        ].filter(Boolean).join(' · ');
      } else {
        faultTitle.textContent = '运行健康（无活跃故障）';
        faultMeta.textContent = [
          ag.running ? 'Antigravity ' + (ag.version || '') + '（进程 ' + (ag.pid || '—') + '）' : 'Antigravity 未运行',
          '锚点 ' + (inj.anchors?.healthyCount ?? 0) + '/' + (inj.anchors?.total ?? 15),
          lastUpdatedAt ? '更新于 ' + lastUpdatedAt : ''
        ].filter(Boolean).join(' · ');
      }

      // 1. 后台服务与启动器
      const daemonBadge = document.getElementById('daemon-badge');
      daemonBadge.className = 'badge ' + (d.hasSessionEnvPollution ? 'err' : 'ok');
      daemonBadge.textContent = d.hasSessionEnvPollution ? '环境变量异常' : '环境已隔离';
      renderKv(document.getElementById('daemon-kv'), [
        ['服务进程号', d.pid],
        ['本地通信端口', d.bridgePort],
        ['启动时间', d.startedAt],
        ['运行时长', formatMs(d.uptimeMs)],
        ['继承的环境变量', Array.isArray(d.inheritedSessionVars) && d.inheritedSessionVars.length ? d.inheritedSessionVars.join(', ') : '无'],
        ['环境变量状态', d.hasSessionEnvPollution ? '异常（检测到多余会话变量）' : '正常（已隔离）']
      ]);

      // 2. Antigravity
      const agBadge = document.getElementById('ag-badge');
      agBadge.className = 'badge ' + (!ag.running ? 'warn' : (ag.hasDebugSwitch ? 'ok' : 'err'));
      agBadge.textContent = !ag.running ? '未运行' : (ag.hasDebugSwitch ? '调试端口已开启' : '未开启调试端口');
      const relaunch = ag.lastRelaunch || {};
      const relaunchText = relaunch.status
        ? [relaunch.status, relaunch.reason, relaunch.blockedBy ? '拦截原因：' + relaunch.blockedBy : '', relaunch.at].filter(Boolean).join(' · ')
        : '—';
      renderKv(document.getElementById('ag-kv'), [
        ['运行状态', ag.running ? '运行中' : '未运行'],
        ['进程号', ag.pid],
        ['当前版本', ag.version],
        ['上次成功注入版本', ag.lastInjectedVersion],
        ['调试端口开关', ag.hasDebugSwitch ? '已开启' : '未开启'],
        ['最近重启结果', relaunchText]
      ]);
      const upWrap = document.getElementById('upgrade-events-wrap');
      clear(upWrap);
      const upEvents = Array.isArray(ag.upgradeEvents) ? ag.upgradeEvents : [];
      upWrap.appendChild(makeTable(
        ['时间', '版本变更', '进程号', '结果', '原因'],
        upEvents.map((ev) => [
          { className: 'mono', text: ev.at || '—' },
          { className: 'mono', text: (ev.fromVersion || '?') + ' → ' + (ev.toVersion || '?') },
          { className: 'mono', text: ev.pid ?? '—' },
          el('span', { className: 'badge ' + (ev.outcome === 'succeeded' ? 'ok' : (ev.outcome === 'attempting' || ev.outcome === 'deferred' ? 'warn' : 'err')), text: ({ succeeded: '成功', failed: '失败', blocked: '已阻断', rolled_back: '已回滚', attempting: '尝试中', deferred: '已延后' }[ev.outcome] || ev.outcome || '—') }),
          { className: 'mono', text: ev.reason || '—' }
        ]),
        '暂无版本升级记录'
      ));

      // 3. CDP
      const matched = Array.isArray(cdp.targets?.matched) ? cdp.targets.matched : [];
      const filtered = Array.isArray(cdp.targets?.filtered) ? cdp.targets.filtered : [];
      const cdpBadge = document.getElementById('cdp-badge');
      cdpBadge.className = 'badge ' + (cdp.reachable && matched.length > 0 ? 'ok' : 'err');
      cdpBadge.textContent = (cdp.reachable ? '端口已连通' : '无法连接') + ' · 已接入 ' + matched.length + ' / 已忽略 ' + filtered.length;
      renderKv(document.getElementById('cdp-kv'), [
        ['调试端口（CDP）', cdp.port],
        ['已检测端口', Array.isArray(cdp.portsTried) && cdp.portsTried.length ? cdp.portsTried.join(', ') : '无'],
        ['连接状态', cdp.reachable ? '已连通' : '无法连接'],
        ['发现页面总数', cdp.targets?.total ?? (matched.length + filtered.length)]
      ]);
      const matchedWrap = document.getElementById('cdp-matched-wrap');
      clear(matchedWrap);
      matchedWrap.appendChild(makeTable(
        ['标识', '类型', '标题', '地址'],
        matched.map((t) => [
          { className: 'mono', text: t.id || '—' },
          { className: 'mono', text: t.type || '—' },
          t.title || '—',
          { className: 'mono', text: t.url || '—' }
        ]),
        '暂无已接入的窗口页面'
      ));
      const filteredWrap = document.getElementById('cdp-filtered-wrap');
      clear(filteredWrap);
      filteredWrap.appendChild(makeTable(
        ['标识', '类型', '标题', '地址', '忽略原因'],
        filtered.map((t) => [
          { className: 'mono', text: t.id || '—' },
          { className: 'mono', text: t.type || '—' },
          t.title || '—',
          { className: 'mono', text: t.url || '—' },
          el('span', { className: 'badge warn', text: t.filterReason || '—' })
        ]),
        '暂无已忽略的页面'
      ));

      // 4. 界面注入与页面锚点检测
      const anchors = inj.anchors || { total: 15, healthyCount: 0, missingCount: 15, items: [] };
      const injBadge = document.getElementById('injection-badge');
      injBadge.className = 'badge ' + (inj.lastInjectError ? 'err' : (anchors.missingCount > 0 ? 'warn' : 'ok'));
      injBadge.textContent = '锚点 ' + (anchors.healthyCount ?? 0) + '/' + (anchors.total ?? 15) + ' · ' + formatProbeSource(inj.probeSource);
      renderKv(document.getElementById('injection-kv'), [
        ['已注入窗口数', inj.injectedCount],
        ['检测来源', formatProbeSource(inj.probeSource)],
        ['Antigravity 版本', inj.antigravityVersion],
        ['最近注入错误', inj.lastInjectError || '无']
      ]);
      const anchorsWrap = document.getElementById('anchors-wrap');
      clear(anchorsWrap);
      const anchorItems = Array.isArray(anchors.items) ? anchors.items : [];
      anchorsWrap.appendChild(makeTable(
        ['锚点名称', '状态', '匹配规则', '影响插件'],
        anchorItems.map((a) => [
          { className: 'mono', text: a.name },
          el('span', { className: 'badge ' + (a.status === 'ok' ? 'ok' : 'err'), text: a.status === 'ok' ? '正常' : '缺失' }),
          { className: 'mono', text: a.matchedSelector || '未匹配' },
          { className: 'mono', text: Array.isArray(a.affectedPlugins) && a.affectedPlugins.length ? a.affectedPlugins.join(', ') : '—' }
        ]),
        '暂无锚点检测数据'
      ));

      // 5. 插件健康
      const mountedCount = plugins.filter((p) => p.rendererMounted).length;
      const errCount = plugins.filter((p) => p.lastError || p.nodeState === 'error').length;
      const pluginsBadge = document.getElementById('plugins-badge');
      pluginsBadge.className = 'badge ' + (errCount > 0 ? 'err' : 'ok');
      pluginsBadge.textContent = plugins.length + ' 个插件 · 界面已挂载 ' + mountedCount + (errCount ? ' · 异常 ' + errCount : '');
      const pluginsWrap = document.getElementById('plugins-wrap');
      clear(pluginsWrap);
      pluginsWrap.appendChild(makeTable(
        ['插件', '启用', '后台服务', '权限与隔离', '界面挂载', '受缺失锚点影响', '最近错误'],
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
            const capText = caps.map((c) => formatPermissionLabel(c.permission) + '（' + formatEnforcementLabel(c) + '）').join('、');
            permNode.appendChild(el('div', { className: 'subtitle', text: capText }));
          }
          if (Array.isArray(isoReport?.grantedEnv) && isoReport.grantedEnv.length > 0) {
            permNode.appendChild(el('div', { className: 'subtitle', text: '放行环境变量：' + isoReport.grantedEnv.join(', ') }));
          }
          if (isoReport?.refusalReason) {
            permNode.appendChild(el('div', { className: 'subtitle', text: '拒绝启动：' + isoReport.refusalReason }));
          }
          if (trustLevel === 'T2') {
            permNode.appendChild(el('div', {
              className: 'subtitle',
              text: isoReport?.t2Warning || 'T2 未审核：按实际运行状态展示隔离情况，网络与页面读写权限仅作声明登记'
            }));
          }
          return [
            el('div', {}, [el('div', { text: p.name || p.id }), el('div', { className: 'subtitle mono', text: p.id })]),
            p.enabled ? '是' : '否',
            el('span', { className: 'badge ' + nodeBadgeClass, text: NODE_STATE_LABELS[p.nodeState] || p.nodeState || '—' }),
            permNode,
            el('span', { className: 'badge ' + (p.rendererMounted ? 'ok' : (p.enabled ? 'warn' : 'info')), text: p.rendererMounted ? '已挂载' : '未挂载' }),
            { className: 'mono', text: Array.isArray(p.affectedByMissingAnchors) && p.affectedByMissingAnchors.length ? p.affectedByMissingAnchors.join(', ') : '—' },
            errNode
          ];
        }),
        '暂无已安装插件'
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
          faultTitle.textContent = '刷新健康状态失败，当前显示上次快照';
          faultMeta.textContent = [
            lastUpdatedAt ? '上次更新 ' + lastUpdatedAt : '初始快照',
            '请确认后台服务正在运行（' + errMsg + '）'
          ].join(' · ');
        } else {
          faultBanner.className = 'banner fault';
          faultTitle.textContent = '无法连接后台健康诊断服务';
          faultMeta.textContent = '请确认 Agy-Daddy 后台服务正在运行（' + errMsg + '）';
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
      actionStatusText.textContent = '正在执行一键补参重启 Antigravity...';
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
          actionStatusText.textContent = '补参重启指令已执行 (' + (data.action || 'ok') + ')，正在刷新诊断快照...';
        } else {
          actionStatus.className = 'banner warn';
          actionStatusText.textContent = '补参重启未完成：' + (data?.relaunch?.reason || data?.reason || data?.error || ('HTTP ' + res.status));
        }
      } catch (err) {
        actionStatus.className = 'banner fault';
        actionStatusText.textContent = '请求补参重启失败：' + (err && err.message ? err.message : String(err));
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
  return async (ctx = {}) => {
    let initialHealth = null;
    if (getHealth) {
      try {
        initialHealth = await getHealth();
      } catch {}
    }
    return renderDiagnosticsPageHtml({
      port: ctx.port || options.port || null,
      token: ctx.token || options.token || '',
      canRelaunch: ctx.canRelaunch ?? (typeof options.onRelaunch === 'function'),
      initialHealth,
      nonce: ctx.nonce || options.nonce || ''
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
  const onRelaunch = typeof options.onRelaunch === 'function' ? options.onRelaunch : null;

  const unregisterPage = bridge.registerDiagnosticsPage(
    createDiagnosticsPageHandler({ getHealth, onRelaunch })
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
