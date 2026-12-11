// @ts-check
'use strict';

function escapeHtmlAttr(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function safeJsonForInlineScript(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * @param {{
 *   view?: 'aux' | 'full',
 *   token?: string,
 *   locale?: string,
 *   theme?: string,
 *   nonce?: string
 * }} [options]
 */
function renderSidecarHtml(options = {}) {
  const view = options.view === 'full' ? 'full' : 'aux';
  const token = String(options.token || '');
  const initialLocale = options.locale === 'en' ? 'en' : 'zh-CN';
  const initialTheme = options.theme === 'dark' || options.theme === 'light' ? options.theme : 'auto';
  const nonce = escapeHtmlAttr(options.nonce || '');

  const bootstrap = safeJsonForInlineScript({
    view,
    token,
    locale: initialLocale,
    theme: initialTheme
  });

  const title = view === 'full' ? 'Agy-Daddy Console' : 'Agy-Daddy';

  return `<!DOCTYPE html>
<html lang="${initialLocale}" data-theme="${initialTheme}" data-view="${view}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtmlAttr(title)}</title>
  <style nonce="${nonce}">
    :root {
      --ag-custom-token-accent: #a78bfa;
      --ag-accent-strong: #8b5cf6;
      --ag-accent-soft: rgba(167, 139, 250, 0.16);
      --bg-page: #f6f7fb;
      --bg-card: #ffffff;
      --bg-subtle: #eef0f6;
      --border-color: #e2e4ec;
      --text-primary: #18181b;
      --text-secondary: #52525b;
      --text-muted: #71717a;
      --badge-ok-bg: rgba(139, 92, 246, 0.14);
      --badge-ok-fg: #6d28d9;
      --badge-warn-bg: rgba(234, 179, 8, 0.16);
      --badge-warn-fg: #a16207;
      --badge-off-bg: rgba(113, 113, 122, 0.14);
      --badge-off-fg: #52525b;
      --shadow-sm: 0 1px 2px rgba(15, 23, 42, 0.06);
      --radius: 10px;
    }
    html[data-resolved-theme="dark"] {
      --bg-page: #111116;
      --bg-card: #1a1a22;
      --bg-subtle: #242430;
      --border-color: #2e2e3d;
      --text-primary: #f4f4f5;
      --text-secondary: #a1a1aa;
      --text-muted: #71717a;
      --badge-ok-bg: rgba(167, 139, 250, 0.2);
      --badge-ok-fg: #c4b5fd;
      --badge-warn-bg: rgba(250, 204, 21, 0.18);
      --badge-warn-fg: #fde047;
      --badge-off-bg: rgba(161, 161, 170, 0.14);
      --badge-off-fg: #a1a1aa;
      --shadow-sm: 0 1px 3px rgba(0, 0, 0, 0.35);
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      max-width: 100%;
      overflow-x: hidden;
      background: var(--bg-page);
      color: var(--text-primary);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
      font-size: 13px;
      line-height: 1.45;
    }
    .app-shell {
      width: 100%;
      max-width: ${view === 'full' ? '1040px' : '100%'};
      margin: 0 auto;
      padding: ${view === 'full' ? '20px 24px 32px' : '12px 12px 24px'};
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
      background: var(--bg-card);
      border: 1px solid var(--border-color);
      border-radius: var(--radius);
      padding: 10px 12px;
      box-shadow: var(--shadow-sm);
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }
    .brand-dot {
      width: 10px;
      height: 10px;
      border-radius: 999px;
      background: var(--ag-custom-token-accent);
      flex-shrink: 0;
    }
    .brand-title {
      font-size: 14px;
      font-weight: 650;
      letter-spacing: -0.01em;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .brand-ver {
      font-size: 11px;
      color: var(--text-muted);
      background: var(--bg-subtle);
      padding: 1px 6px;
      border-radius: 999px;
    }
    .controls {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }
    button, .btn {
      appearance: none;
      border: 1px solid var(--border-color);
      background: var(--bg-subtle);
      color: var(--text-primary);
      border-radius: 7px;
      padding: 5px 9px;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      transition: background 0.15s ease, border-color 0.15s ease;
      white-space: nowrap;
    }
    button:hover:not(:disabled) {
      border-color: var(--ag-custom-token-accent);
    }
    button:disabled {
      opacity: 0.55;
      cursor: not-allowed;
    }
    .btn-primary {
      background: var(--ag-accent-strong);
      border-color: var(--ag-accent-strong);
      color: #ffffff;
    }
    .btn-primary:hover:not(:disabled) {
      background: var(--ag-custom-token-accent);
      border-color: var(--ag-custom-token-accent);
    }
    .tabs {
      display: flex;
      gap: 6px;
      background: var(--bg-card);
      border: 1px solid var(--border-color);
      border-radius: var(--radius);
      padding: 5px;
    }
    .tab-btn {
      flex: 1;
      text-align: center;
      border: none;
      background: transparent;
      color: var(--text-secondary);
      padding: 6px 10px;
      border-radius: 7px;
    }
    .tab-btn[aria-selected="true"] {
      background: var(--ag-accent-soft);
      color: var(--badge-ok-fg);
      font-weight: 600;
    }
    .grid {
      display: grid;
      grid-template-columns: ${view === 'full' ? 'repeat(auto-fit, minmax(220px, 1fr))' : '1fr'};
      gap: 10px;
    }
    .card {
      background: var(--bg-card);
      border: 1px solid var(--border-color);
      border-radius: var(--radius);
      padding: 12px;
      box-shadow: var(--shadow-sm);
      display: flex;
      flex-direction: column;
      gap: 8px;
      min-width: 0;
    }
    .card-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
    }
    .card-title {
      font-size: 12px;
      font-weight: 600;
      color: var(--text-secondary);
      text-transform: uppercase;
      letter-spacing: 0.03em;
    }
    .metric-val {
      font-size: 18px;
      font-weight: 700;
      word-break: break-word;
    }
    .muted {
      color: var(--text-muted);
      font-size: 12px;
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-size: 11px;
      font-weight: 600;
      padding: 2px 7px;
      border-radius: 999px;
      background: var(--badge-off-bg);
      color: var(--badge-off-fg);
      white-space: nowrap;
    }
    .badge-ok { background: var(--badge-ok-bg); color: var(--badge-ok-fg); }
    .badge-warn { background: var(--badge-warn-bg); color: var(--badge-warn-fg); }
    .mode-switch {
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
      align-items: center;
    }
    .list {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .item-row {
      background: var(--bg-card);
      border: 1px solid var(--border-color);
      border-radius: var(--radius);
      padding: 10px 12px;
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
      min-width: 0;
    }
    .item-main {
      flex: 1 1 200px;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .item-title-line {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }
    .item-name {
      font-weight: 650;
      font-size: 13px;
      word-break: break-word;
    }
    .item-desc {
      color: var(--text-secondary);
      font-size: 12px;
      word-break: break-word;
    }
    .search-bar {
      display: flex;
      gap: 8px;
      align-items: center;
    }
    .search-input {
      flex: 1;
      min-width: 0;
      border: 1px solid var(--border-color);
      background: var(--bg-card);
      color: var(--text-primary);
      border-radius: 7px;
      padding: 6px 10px;
      font-size: 12px;
      outline: none;
    }
    .search-input:focus {
      border-color: var(--ag-custom-token-accent);
    }
    .code-box {
      background: var(--bg-subtle);
      border: 1px solid var(--border-color);
      border-radius: 7px;
      padding: 8px 10px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      overflow-x: auto;
      white-space: pre-wrap;
      word-break: break-all;
    }
    .banner {
      padding: 8px 10px;
      border-radius: 8px;
      border: 1px solid var(--border-color);
      background: var(--ag-accent-soft);
      color: var(--text-primary);
      font-size: 12px;
      display: none;
    }
    .banner.visible { display: block; }
    .hidden { display: none !important; }
  </style>
</head>
<body>
  <div class="app-shell">
    <header class="topbar">
      <div class="brand">
        <span class="brand-dot" aria-hidden="true"></span>
        <span class="brand-title" id="brand-title">Agy-Daddy Sidecar</span>
        <span class="brand-ver" id="brand-ver">v--</span>
      </div>
      <div class="controls">
        <button type="button" id="btn-refresh" title="Refresh">↻</button>
        <button type="button" id="btn-theme">Theme</button>
        <button type="button" id="btn-lang">中 / EN</button>
      </div>
    </header>

    <div class="banner" id="toast-banner" role="status"></div>

    <nav class="tabs" role="tablist">
      <button type="button" class="tab-btn" role="tab" data-tab="status" aria-selected="true" id="tab-status">Status</button>
      <button type="button" class="tab-btn" role="tab" data-tab="installed" aria-selected="false" id="tab-installed">Installed</button>
      <button type="button" class="tab-btn" role="tab" data-tab="discover" aria-selected="false" id="tab-discover">Discover</button>
    </nav>

    <section id="panel-status" class="list">
      <div class="grid">
        <div class="card">
          <div class="card-head">
            <span class="card-title" id="lbl-mode-title">Runtime Mode</span>
            <span class="badge badge-ok" id="badge-mode">--</span>
          </div>
          <div class="mode-switch">
            <button type="button" class="btn-primary" id="btn-toggle-mode">Switch Mode</button>
          </div>
          <div class="muted" id="lbl-mode-desc">--</div>
        </div>

        <div class="card">
          <div class="card-head">
            <span class="card-title" id="lbl-cdp-title">CDP Connection</span>
            <span class="badge" id="badge-cdp">--</span>
          </div>
          <div class="metric-val" id="val-cdp">--</div>
          <div class="muted" id="lbl-cdp-desc">--</div>
        </div>

        <div class="card">
          <div class="card-head">
            <span class="card-title" id="lbl-daemon-title">Host Daemon</span>
            <span class="badge" id="badge-daemon">--</span>
          </div>
          <div class="metric-val" id="val-daemon">--</div>
          <div class="muted" id="lbl-daemon-desc">--</div>
        </div>

        <div class="card">
          <div class="card-head">
            <span class="card-title" id="lbl-plugins-title">Plugins</span>
            <span class="badge" id="badge-safemode">Safe Mode: OFF</span>
          </div>
          <div class="metric-val" id="val-plugins">0 / 0</div>
          <div class="muted" id="lbl-plugins-desc">--</div>
        </div>
      </div>

      <div class="card" id="card-cdp-guide">
        <div class="card-head">
          <span class="card-title" id="lbl-guide-title">CDP Dual-Mode Guide</span>
        </div>
        <div class="muted" id="lbl-guide-desc">--</div>
        <div class="code-box" id="code-cdp-cmd">agy-daddy live</div>
      </div>
    </section>

    <section id="panel-installed" class="list hidden">
      <div class="search-bar">
        <input type="search" class="search-input" id="search-installed" placeholder="Filter installed plugins..." />
      </div>
      <div class="list" id="installed-list"></div>
    </section>

    <section id="panel-discover" class="list hidden">
      <div class="search-bar">
        <input type="search" class="search-input" id="search-discover" placeholder="Search Discover marketplace..." />
        <button type="button" id="btn-discover-refresh">Sync</button>
      </div>
      <div class="list" id="discover-list"></div>
    </section>
  </div>

  <script nonce="${nonce}">
    (function() {
      const BOOT = ${bootstrap};
      const I18N = {
        'zh-CN': {
          titleAux: 'Agy-Daddy 面板',
          titleFull: 'Agy-Daddy 控制台',
          tabStatus: '运行状态',
          tabInstalled: '已装插件',
          tabDiscover: 'Discover 市场',
          modeTitle: '运行模式',
          modeSidecarOnly: '仅 Sidecar（免 CDP）',
          modeDual: '双模（含 CDP 宿主）',
          modeDescSidecar: '当前以原生 Sidecar 面板运行，无需开启 --remote-debugging-port。',
          modeDescDual: '当前已启用 CDP 宿主协同，支撑顶栏胶囊、设置注入、全局翻译与脱敏。',
          switchToDual: '切换至 Dual（含 CDP）',
          switchToSidecar: '切回 Sidecar-Only',
          cdpTitle: 'CDP 探测',
          cdpOnline: '在线',
          cdpOffline: '未连接',
          cdpDescOnline: '已检测到 Antigravity CDP 调试端口。',
          cdpDescOffline: '未检测到 CDP 端口，可先使用侧栏与市场，或通过 agy-daddy live 启动。',
          daemonTitle: '宿主 Daemon',
          daemonManaged: 'Sidecar 托管',
          daemonExternal: '外部复用',
          daemonStopped: '未运行',
          pluginsTitle: '插件概览',
          pluginsDesc: '已启用 / 已安装（含需 CDP 插件数）',
          guideTitle: '开启完整 CDP 增强引导',
          guideDesc: '顶栏胶囊、设置页注入、全局 DOM 翻译与 Composer 脱敏需通过 CDP 宿主运行：',
          searchInstalled: '筛选已安装插件...',
          searchDiscover: '搜索 Discover 市场插件...',
          syncBtn: '同步市场',
          enable: '启用',
          disable: '禁用',
          install: '安装',
          installedBadge: '已安装',
          needsCdp: '需 CDP',
          sidecarReady: '免 CDP 可用',
          emptyInstalled: '暂无已安装插件，可前往 Discover 市场安装。',
          emptyDiscover: '暂无匹配的插件条目。',
          themeAuto: '自动主题',
          themeLight: '亮色',
          themeDark: '暗色',
          safeOn: '安全模式: 开',
          safeOff: '安全模式: 关',
          opSuccess: '操作已完成',
          opFailed: '操作失败: '
        },
        'en': {
          titleAux: 'Agy-Daddy Panel',
          titleFull: 'Agy-Daddy Console',
          tabStatus: 'Status',
          tabInstalled: 'Installed',
          tabDiscover: 'Discover',
          modeTitle: 'Runtime Mode',
          modeSidecarOnly: 'Sidecar-Only (No CDP)',
          modeDual: 'Dual (With CDP Host)',
          modeDescSidecar: 'Running as native Sidecar panel without --remote-debugging-port.',
          modeDescDual: 'CDP host coordination active for topbar, settings, translation & redaction.',
          switchToDual: 'Switch to Dual (CDP)',
          switchToSidecar: 'Switch to Sidecar-Only',
          cdpTitle: 'CDP Probe',
          cdpOnline: 'Online',
          cdpOffline: 'Offline',
          cdpDescOnline: 'Antigravity CDP debugging target detected.',
          cdpDescOffline: 'No CDP port detected. Use sidecar features now or launch via agy-daddy live.',
          daemonTitle: 'Host Daemon',
          daemonManaged: 'Managed',
          daemonExternal: 'External (Reused)',
          daemonStopped: 'Stopped',
          pluginsTitle: 'Plugins',
          pluginsDesc: 'Enabled / Installed (CDP-dependent count)',
          guideTitle: 'Enable Full CDP Enhancement',
          guideDesc: 'Topbar units, settings injection, full translation & redaction require CDP host:',
          searchInstalled: 'Filter installed plugins...',
          searchDiscover: 'Search Discover marketplace...',
          syncBtn: 'Sync',
          enable: 'Enable',
          disable: 'Disable',
          install: 'Install',
          installedBadge: 'Installed',
          needsCdp: 'Needs CDP',
          sidecarReady: 'Sidecar Ready',
          emptyInstalled: 'No installed plugins yet. Browse Discover to install.',
          emptyDiscover: 'No matching marketplace plugins found.',
          themeAuto: 'Auto',
          themeLight: 'Light',
          themeDark: 'Dark',
          safeOn: 'Safe Mode: ON',
          safeOff: 'Safe Mode: OFF',
          opSuccess: 'Completed',
          opFailed: 'Action failed: '
        }
      };

      const state = {
        locale: BOOT.locale === 'en' ? 'en' : 'zh-CN',
        theme: BOOT.theme || 'auto',
        tab: 'status',
        status: null,
        installed: [],
        discover: []
      };

      function t(key) {
        return (I18N[state.locale] || I18N['zh-CN'])[key] || key;
      }

      function applyTheme() {
        let resolved = state.theme;
        if (resolved === 'auto') {
          resolved = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
        }
        document.documentElement.setAttribute('data-theme', state.theme);
        document.documentElement.setAttribute('data-resolved-theme', resolved);
        const btnTheme = document.getElementById('btn-theme');
        if (btnTheme) {
          btnTheme.textContent = state.theme === 'dark' ? t('themeDark') : (state.theme === 'light' ? t('themeLight') : t('themeAuto'));
        }
      }

      function showToast(msg) {
        const el = document.getElementById('toast-banner');
        if (!el) return;
        el.textContent = String(msg || '');
        el.classList.add('visible');
        setTimeout(() => { el.classList.remove('visible'); }, 2800);
      }

      async function apiGet(url) {
        const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
        const data = await res.json();
        if (!res.ok || data.ok === false) throw new Error(data.error || ('HTTP ' + res.status));
        return data;
      }

      async function apiPost(url, body) {
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-agy-sidecar-token': BOOT.token
          },
          body: JSON.stringify(body || {})
        });
        const data = await res.json();
        if (!res.ok || data.ok === false) throw new Error(data.error || ('HTTP ' + res.status));
        return data;
      }

      function renderStaticCopy() {
        document.documentElement.lang = state.locale;
        document.getElementById('brand-title').textContent = BOOT.view === 'full' ? t('titleFull') : t('titleAux');
        document.getElementById('tab-status').textContent = t('tabStatus');
        document.getElementById('tab-installed').textContent = t('tabInstalled');
        document.getElementById('tab-discover').textContent = t('tabDiscover');
        document.getElementById('lbl-mode-title').textContent = t('modeTitle');
        document.getElementById('lbl-cdp-title').textContent = t('cdpTitle');
        document.getElementById('lbl-daemon-title').textContent = t('daemonTitle');
        document.getElementById('lbl-plugins-title').textContent = t('pluginsTitle');
        document.getElementById('lbl-guide-title').textContent = t('guideTitle');
        document.getElementById('lbl-guide-desc').textContent = t('guideDesc');
        document.getElementById('search-installed').placeholder = t('searchInstalled');
        document.getElementById('search-discover').placeholder = t('searchDiscover');
        document.getElementById('btn-discover-refresh').textContent = t('syncBtn');
        applyTheme();
      }

      function renderStatus() {
        const s = state.status;
        if (!s) return;
        document.getElementById('brand-ver').textContent = 'v' + (s.version || '--');
        const isDual = s.mode === 'dual';
        const badgeMode = document.getElementById('badge-mode');
        badgeMode.textContent = isDual ? t('modeDual') : t('modeSidecarOnly');
        badgeMode.className = 'badge ' + (isDual ? 'badge-ok' : 'badge-warn');
        document.getElementById('btn-toggle-mode').textContent = isDual ? t('switchToSidecar') : t('switchToDual');
        document.getElementById('lbl-mode-desc').textContent = isDual ? t('modeDescDual') : t('modeDescSidecar');

        const cdpOnline = Boolean(s.cdp && s.cdp.online);
        const badgeCdp = document.getElementById('badge-cdp');
        badgeCdp.textContent = cdpOnline ? t('cdpOnline') : t('cdpOffline');
        badgeCdp.className = 'badge ' + (cdpOnline ? 'badge-ok' : 'badge-off');
        document.getElementById('val-cdp').textContent = cdpOnline ? (':' + (s.cdp.port || 'CDP')) : '--';
        document.getElementById('lbl-cdp-desc').textContent = cdpOnline ? t('cdpDescOnline') : t('cdpDescOffline');

        const dRunning = Boolean(s.daemon && s.daemon.running);
        const badgeDaemon = document.getElementById('badge-daemon');
        if (!dRunning) {
          badgeDaemon.textContent = t('daemonStopped');
          badgeDaemon.className = 'badge';
        } else if (s.daemon.ownership === 'external') {
          badgeDaemon.textContent = t('daemonExternal');
          badgeDaemon.className = 'badge badge-ok';
        } else {
          badgeDaemon.textContent = t('daemonManaged');
          badgeDaemon.className = 'badge badge-ok';
        }
        document.getElementById('val-daemon').textContent = dRunning ? ('PID ' + s.daemon.pid) : '--';
        document.getElementById('lbl-daemon-desc').textContent = dRunning && s.daemon.port ? ('Bridge :' + s.daemon.port) : '—';

        const sum = s.pluginsSummary || { enabled: 0, total: 0, cdpDependent: 0 };
        document.getElementById('val-plugins').textContent = sum.enabled + ' / ' + sum.total;
        document.getElementById('lbl-plugins-desc').textContent = t('pluginsDesc') + ' (' + sum.cdpDependent + ')';
        const safeBadge = document.getElementById('badge-safemode');
        safeBadge.textContent = s.safeMode ? t('safeOn') : t('safeOff');
        safeBadge.className = 'badge ' + (s.safeMode ? 'badge-warn' : 'badge-ok');
      }

      function renderInstalled() {
        const container = document.getElementById('installed-list');
        const q = String(document.getElementById('search-installed').value || '').trim().toLowerCase();
        container.textContent = '';
        const list = state.installed.filter((p) => !q || (p.name + ' ' + p.id + ' ' + p.description).toLowerCase().includes(q));
        if (list.length === 0) {
          const empty = document.createElement('div');
          empty.className = 'card muted';
          empty.textContent = t('emptyInstalled');
          container.appendChild(empty);
          return;
        }
        for (const p of list) {
          const row = document.createElement('div');
          row.className = 'item-row';

          const main = document.createElement('div');
          main.className = 'item-main';

          const titleLine = document.createElement('div');
          titleLine.className = 'item-title-line';
          const nameEl = document.createElement('span');
          nameEl.className = 'item-name';
          nameEl.textContent = p.name || p.id;
          titleLine.appendChild(nameEl);

          const verEl = document.createElement('span');
          verEl.className = 'badge';
          verEl.textContent = 'v' + (p.version || '0.0.0');
          titleLine.appendChild(verEl);

          const cdpEl = document.createElement('span');
          cdpEl.className = 'badge ' + (p.requiresCdp ? 'badge-warn' : 'badge-ok');
          cdpEl.textContent = p.requiresCdp ? t('needsCdp') : t('sidecarReady');
          titleLine.appendChild(cdpEl);

          const descEl = document.createElement('div');
          descEl.className = 'item-desc';
          descEl.textContent = p.description || p.id;

          main.appendChild(titleLine);
          main.appendChild(descEl);

          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = p.enabled ? '' : 'btn-primary';
          btn.textContent = p.enabled ? t('disable') : t('enable');
          btn.addEventListener('click', async () => {
            btn.disabled = true;
            try {
              await apiPost('/api/plugins/toggle', { pluginId: p.id, enabled: !p.enabled });
              await refreshAll();
              showToast(t('opSuccess'));
            } catch (err) {
              showToast(t('opFailed') + (err && err.message ? err.message : err));
            } finally {
              btn.disabled = false;
            }
          });

          row.appendChild(main);
          row.appendChild(btn);
          container.appendChild(row);
        }
      }

      function renderDiscover() {
        const container = document.getElementById('discover-list');
        const q = String(document.getElementById('search-discover').value || '').trim().toLowerCase();
        container.textContent = '';
        const list = state.discover.filter((p) => !q || (p.name + ' ' + p.id + ' ' + p.description).toLowerCase().includes(q));
        if (list.length === 0) {
          const empty = document.createElement('div');
          empty.className = 'card muted';
          empty.textContent = t('emptyDiscover');
          container.appendChild(empty);
          return;
        }
        for (const item of list) {
          const row = document.createElement('div');
          row.className = 'item-row';

          const main = document.createElement('div');
          main.className = 'item-main';

          const titleLine = document.createElement('div');
          titleLine.className = 'item-title-line';
          const nameEl = document.createElement('span');
          nameEl.className = 'item-name';
          nameEl.textContent = item.name || item.id;
          titleLine.appendChild(nameEl);

          const verEl = document.createElement('span');
          verEl.className = 'badge';
          verEl.textContent = 'v' + (item.version || '0.0.0');
          titleLine.appendChild(verEl);

          const descEl = document.createElement('div');
          descEl.className = 'item-desc';
          descEl.textContent = item.description || item.id;

          main.appendChild(titleLine);
          main.appendChild(descEl);

          if (item.installed) {
            const badge = document.createElement('span');
            badge.className = 'badge badge-ok';
            badge.textContent = t('installedBadge');
            row.appendChild(main);
            row.appendChild(badge);
          } else {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'btn-primary';
            btn.textContent = t('install');
            btn.addEventListener('click', async () => {
              btn.disabled = true;
              try {
                await apiPost('/api/plugins/install', { specOrId: item.installSpec || item.id });
                await refreshAll();
                showToast(t('opSuccess'));
              } catch (err) {
                showToast(t('opFailed') + (err && err.message ? err.message : err));
              } finally {
                btn.disabled = false;
              }
            });
            row.appendChild(main);
            row.appendChild(btn);
          }
          container.appendChild(row);
        }
      }

      async function refreshAll(refreshDiscover = false) {
        const [st, pl, disc] = await Promise.all([
          apiGet('/api/status'),
          apiGet('/api/plugins'),
          apiGet('/api/discover' + (refreshDiscover ? '?refresh=1' : ''))
        ]);
        state.status = st;
        state.installed = Array.isArray(pl.plugins) ? pl.plugins : [];
        state.discover = Array.isArray(disc.items) ? disc.items : [];
        renderStatus();
        renderInstalled();
        renderDiscover();
      }

      function switchTab(nextTab) {
        state.tab = nextTab;
        for (const btn of document.querySelectorAll('.tab-btn')) {
          const active = btn.getAttribute('data-tab') === nextTab;
          btn.setAttribute('aria-selected', active ? 'true' : 'false');
        }
        document.getElementById('panel-status').classList.toggle('hidden', nextTab !== 'status');
        document.getElementById('panel-installed').classList.toggle('hidden', nextTab !== 'installed');
        document.getElementById('panel-discover').classList.toggle('hidden', nextTab !== 'discover');
      }

      for (const btn of document.querySelectorAll('.tab-btn')) {
        btn.addEventListener('click', () => switchTab(btn.getAttribute('data-tab')));
      }

      document.getElementById('btn-refresh').addEventListener('click', () => {
        refreshAll(false).catch((err) => showToast(t('opFailed') + err.message));
      });

      document.getElementById('btn-discover-refresh').addEventListener('click', () => {
        refreshAll(true).catch((err) => showToast(t('opFailed') + err.message));
      });

      document.getElementById('btn-lang').addEventListener('click', async () => {
        state.locale = state.locale === 'zh-CN' ? 'en' : 'zh-CN';
        renderStaticCopy();
        renderStatus();
        renderInstalled();
        renderDiscover();
        try { await apiPost('/api/preferences', { locale: state.locale }); } catch {}
      });

      document.getElementById('btn-theme').addEventListener('click', async () => {
        const order = ['auto', 'light', 'dark'];
        state.theme = order[(order.indexOf(state.theme) + 1) % order.length];
        applyTheme();
        try { await apiPost('/api/preferences', { theme: state.theme }); } catch {}
      });

      document.getElementById('btn-toggle-mode').addEventListener('click', async () => {
        const btn = document.getElementById('btn-toggle-mode');
        const nextMode = state.status && state.status.mode === 'dual' ? 'sidecar-only' : 'dual';
        btn.disabled = true;
        try {
          await apiPost('/api/mode', { mode: nextMode });
          await refreshAll();
          showToast(t('opSuccess'));
        } catch (err) {
          showToast(t('opFailed') + (err && err.message ? err.message : err));
        } finally {
          btn.disabled = false;
        }
      });

      document.getElementById('search-installed').addEventListener('input', renderInstalled);
      document.getElementById('search-discover').addEventListener('input', renderDiscover);

      renderStaticCopy();
      refreshAll(false).catch((err) => showToast(t('opFailed') + err.message));
    })();
  </script>
</body>
</html>`;
}

module.exports = {
  renderSidecarHtml
};
