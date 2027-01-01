(function (root) {
  'use strict';

  const _i18n = (typeof require === 'function' ? require('./host-i18n') : null) || root.__AGY_HOST_I18N__;

  function tGlobal(key, vars, locOverride) {
    return _i18n ? _i18n.t(key, vars, locOverride) : key;
  }

  const HOST_VERSION = typeof __AGY_HOST_VERSION__ === 'string' && __AGY_HOST_VERSION__
    ? __AGY_HOST_VERSION__
    : '1.0.0';
  const HOST_ELEMENT_ID = 'agy-daddy-host';
  const SAFE_MODE_PILL_HOST_ID = 'agy-safe-mode-pill-host';
  const NATIVE_SETTINGS_MOUNT_ID = 'agy-native-settings-mount';
  const DEFAULT_ACCENT = '#18181b';
  const DEFAULT_RUNTIME_HEALTH_REPORT_INTERVAL_MS = 8000;
  const COMPACT_VIEWPORT_MAX_WIDTH_PX = 600;
  const SHORT_VIEWPORT_MAX_HEIGHT_PX = 560;
  const SAFE_BOTTOM_PX = 36;

  const DEFAULT_HOST_SETTINGS = {
    themeMode: 'auto',
    heatPreset: 'system',
    customColors: {},
    topbarPins: {},
    topbarOrder: [],
    maxVisibleUnits: 6,
    showTopbarEntry: true,
    injectNativeSettings: true,
    enableNativeI18n: true,
    autoSyncNativeOnInstall: true,
    hideTrayIcon: false,
    updateChannel: 'stable',
    autoUpdateMode: 'notify',
    updateCheckInterval: '6h',
    updateSourcePreference: 'auto',
    npmRegistryUrl: '',
    targetAppPath: '',
    targetAppPathEffective: '',
    targetAppPathSource: 'auto',
    githubTokenConfigured: false,
    githubTokenSource: 'none'
  };

  const VALID_UPDATE_CHANNELS = new Set(['stable', 'next']);
  const VALID_AUTO_UPDATE_MODES = new Set(['notify', 'auto-safe', 'manual']);
  const VALID_UPDATE_INTERVALS = new Set(['1h', '6h', '12h', '24h']);
  const VALID_UPDATE_SOURCES = new Set(['auto', 'npm', 'github']);

  const KNOWN_UPDATE_ERROR_CODES = new Set([
    'UPDATE_NETWORK_TIMEOUT',
    'UPDATE_NETWORK_ERROR',
    'UPDATE_RATE_LIMITED',
    'UPDATE_FS_PERMISSION_DENIED',
    'HOST_ADMIN_PERMISSION_DENIED',
    'PERMISSION_CONFIRMATION_REQUIRED',
    'UPDATE_INTEGRITY_MISMATCH',
    'MANIFEST_INVALID',
    'UNSAFE_PATH_TRAVERSAL',
    'UPDATE_DOWNGRADE_BLOCKED',
    'HOST_API_INCOMPATIBLE',
    'DIRTY_WORKTREE',
    'UPDATE_LOCK_BUSY',
    'UPDATE_ROLLBACK_TRIGGERED',
    'NO_ROLLBACK_SNAPSHOT'
  ]);

  const KNOWN_UPDATE_OUTCOMES = new Set([
    'succeeded', 'failed', 'blocked', 'rolled_back', 'dry_run',
    'up_to_date', 'available', 'attempting', 'deferred', 'done'
  ]);

  function formatUpdateOutcomeLabel(outcome, fallback) {
    const key = typeof outcome === 'string' ? outcome.trim() : '';
    if (!key) return fallback !== undefined ? fallback : tGlobal('host.outcome.done');
    if (KNOWN_UPDATE_OUTCOMES.has(key)) return tGlobal(`host.outcome.${key}`);
    return key;
  }

  function normalizeNpmRegistryUrlInput(raw) {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (!trimmed) return '';
    return trimmed.replace(/\/+$/, '');
  }

  function isValidHttpUrlOrEmpty(raw) {
    const trimmed = normalizeNpmRegistryUrlInput(raw);
    if (!trimmed) return true;
    try {
      const parsed = new URL(trimmed);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }

  const SETTINGS_SEGMENTS = [
    { id: 'plugins' },
    { id: 'settings' }
  ];

  const DISCOVER_CATEGORY_ORDER = Object.freeze([
    'productivity',
    'observability',
    'network',
    'remote',
    'design',
    'appearance',
    'agents',
    'security',
    'notifications',
    'localization'
  ]);

  const KNOWN_DISCOVER_CATEGORIES = new Set(['all', ...DISCOVER_CATEGORY_ORDER]);

  function getCategoryLabel(cat, locOverride) {
    const key = String(cat || '').trim();
    if (!key) return '';
    if (KNOWN_DISCOVER_CATEGORIES.has(key)) return tGlobal(`host.discover.category.${key}`, null, locOverride);
    return key;
  }

  function compareSemverLite(a, b) {
    const parse = (raw) => {
      const m = String(raw || '').trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/);
      if (!m) return null;
      return {
        major: Number(m[1]),
        minor: Number(m[2]),
        patch: Number(m[3]),
        pre: m[4] || ''
      };
    };
    const pa = parse(a);
    const pb = parse(b);
    if (!pa || !pb) return 0;
    if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
    if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
    if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;
    if (pa.pre === pb.pre) return 0;
    if (!pa.pre) return 1;
    if (!pb.pre) return -1;
    return pa.pre > pb.pre ? 1 : -1;
  }

  const SETTINGS_TAB_IDS = new Set(['plugins', 'settings']);

  const UI_SVG_ICONS = {
    search: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
    close: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>',
    refresh: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>',
    chevronRight: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>',
    chevronLeft: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>',
    pin: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>',
    pinFilled: '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5" fill="none"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>',
    arrowUp: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m18 15-6-6-6 6"/></svg>',
    arrowDown: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
    grip: '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>',
    folder: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/></svg>',
    pencil: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
    plus: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14"/><path d="M5 12h14"/></svg>',
    star: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>',
    download: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
    alertTriangle: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>',
    play: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="6 3 20 12 6 21 6 3"/></svg>',
    menu: '<svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
    nativeNav: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="14" y="3" width="7" height="7" rx="1.5"/><path d="M10 21V8a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5a1 1 0 0 0-1-1H3"/></svg>',
    settings: '<svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>'
  };

  function getThemeEngine() {
    if (root && root.__AGYThemeEngine) return root.__AGYThemeEngine;
    if (typeof require === 'function') {
      try { return require('./theme'); } catch {}
    }
    return null;
  }

  function getMarketplaceSourcesUi() {
    if (root && root.__AGYMarketplaceSourcesUI) return root.__AGYMarketplaceSourcesUI;
    if (typeof require === 'function') {
      try { return require('./marketplace-sources-ui'); } catch {}
    }
    return null;
  }

  function getNotificationsUi() {
    if (root && root.__AGYNotificationsUI) return root.__AGYNotificationsUI;
    if (typeof require === 'function') {
      try { return require('./notifications-ui'); } catch {}
    }
    return null;
  }

  function getExternalAgentsUi() {
    if (root && root.__AGYExternalAgentsUI) return root.__AGYExternalAgentsUI;
    if (typeof require === 'function') {
      try { return require('./external-agents-ui'); } catch {}
    }
    return null;
  }

  function getSvgSanitizer() {
    if (root && root.__AGYSvgSanitizer) return root.__AGYSvgSanitizer;
    if (typeof require === 'function') {
      try { return require('./svg-sanitizer'); } catch {}
    }
    return null;
  }

  function isPlainObject(val) {
    return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
  }

  function sanitizeSvgMarkup(raw) {
    const sanitizer = getSvgSanitizer();
    if (!sanitizer || typeof sanitizer.sanitizeSvgMarkup !== 'function') return '';
    return sanitizer.sanitizeSvgMarkup(raw, { doc: root?.document });
  }

  function mountSafeSvg(containerEl, rawSvg, targetDoc = null) {
    if (!containerEl) return false;
    const sanitizer = getSvgSanitizer();
    if (!sanitizer || typeof sanitizer.mountSafeSvg !== 'function') return false;
    return sanitizer.mountSafeSvg(containerEl, rawSvg, targetDoc || containerEl.ownerDocument || root?.document);
  }

  function normalizeHexColor(raw) {
    if (typeof raw !== 'string') return '';
    const s = raw.trim().toLowerCase();
    const m3 = s.match(/^#([0-9a-f]{3})$/);
    if (m3) {
      const c = m3[1];
      return `#${c[0]}${c[0]}${c[1]}${c[1]}${c[2]}${c[2]}`;
    }
    if (/^#[0-9a-f]{6}$/.test(s)) return s;
    return '';
  }

  function hexToRgbaSafe(hex, alpha) {
    const te = getThemeEngine();
    if (te && typeof te.hexToRgba === 'function') {
      return te.hexToRgba(hex, alpha);
    }
    const clean = normalizeHexColor(hex).slice(1);
    if (clean.length === 6) {
      const r = parseInt(clean.slice(0, 2), 16);
      const g = parseInt(clean.slice(2, 4), 16);
      const b = parseInt(clean.slice(4, 6), 16);
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
    return `rgba(113, 113, 122, ${alpha})`;
  }

  function setHidden(el, isHidden) {
    if (!el) return;
    el.hidden = Boolean(isHidden);
    if (el.hidden) {
      el.setAttribute?.('hidden', '');
    } else {
      el.removeAttribute?.('hidden');
    }
  }

  function getInlineDisplay(el) {
    if (!el?.style) return '';
    if (typeof el.style.getPropertyValue === 'function') {
      const pv = el.style.getPropertyValue('display');
      if (pv) return pv;
    }
    return typeof el.style.display === 'string' ? el.style.display : '';
  }

  function setInlineDisplay(el, val) {
    if (!el?.style) return;
    if (val) {
      if (typeof el.style.setProperty === 'function') el.style.setProperty('display', val);
      try { el.style.display = val; } catch {}
    } else {
      if (typeof el.style.removeProperty === 'function') el.style.removeProperty('display');
      try { el.style.display = ''; } catch {}
    }
  }

  function insertAfter(parent, node, refEl) {
    if (!parent || !node) return;
    if (refEl && refEl.parentElement === parent && typeof parent.insertBefore === 'function') {
      if (refEl.nextSibling) {
        parent.insertBefore(node, refEl.nextSibling);
        return;
      }
      if (Array.isArray(parent.children)) {
        const idx = parent.children.indexOf(refEl);
        if (idx >= 0 && idx + 1 < parent.children.length) {
          parent.insertBefore(node, parent.children[idx + 1]);
          return;
        }
      }
    }
    parent.appendChild?.(node);
  }

  function clearElement(el) {
    if (!el) return;
    el.innerHTML = '';
    if (Array.isArray(el.children)) el.children.length = 0;
  }

  function normalizeTabId(tab) {
    if (!tab) return 'plugins';
    const raw = String(tab).toLowerCase();
    if (raw === 'plugins' || raw === 'manage' || raw === 'general' || raw === 'marketplace' || raw === 'discover' || raw === 'marketplace-sources' || raw === 'sources') return 'plugins';
    if (raw === 'settings' || raw === 'appearance' || raw === 'theme' || raw === 'notifications' || raw === 'notify' || raw === 'diagnostics' || raw === 'health' || raw === 'updates' || raw === 'update') return 'settings';
    return 'plugins';
  }

  function escapeHtmlText(str) {
    const utils = globalThis.__AGY_FORMAT_UTILS__ || (typeof require === 'function' ? (() => {
      try { return require('../core/format-utils'); } catch { return null; }
    })() : null);
    if (utils && typeof utils.escapeHtml === 'function') {
      return utils.escapeHtml(str);
    }
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatMarkdownInline(rawLine) {
    const src = String(rawLine ?? '');
    const parts = [];
    let lastIdx = 0;
    const codeRe = /`([^`]+)`/g;
    let m;
    while ((m = codeRe.exec(src)) !== null) {
      if (m.index > lastIdx) {
        parts.push({ type: 'text', value: src.slice(lastIdx, m.index) });
      }
      parts.push({ type: 'code', value: m[1] });
      lastIdx = codeRe.lastIndex;
    }
    if (lastIdx < src.length) {
      parts.push({ type: 'text', value: src.slice(lastIdx) });
    }
    return parts.map((seg) => {
      if (seg.type === 'code') {
        return `<code class="ag-md-code">${escapeHtmlText(seg.value)}</code>`;
      }
      let out = escapeHtmlText(seg.value);
      out = out.replace(/\{\{([a-zA-Z0-9_.-]+)\}\}/g, '<span class="ag-md-var">{{$1}}</span>');
      out = out.replace(
        /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
        '<a class="ag-md-link" href="$2" target="_blank" rel="noopener noreferrer">$1</a>'
      );
      out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');
      out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>');
      return out;
    }).join('');
  }

  function isSafeExternalUrl(rawUrl) {
    return /^https?:\/\//i.test(String(rawUrl || '').trim());
  }

  function renderSimpleMarkdownToHtml(rawText) {
    const normalized = String(rawText ?? '').replace(/\r\n?/g, '\n');
    if (!normalized.trim()) return '';
    const lines = normalized.split('\n');
    const html = [];
    let inFence = false;
    let fenceLang = '';
    let fenceLines = [];
    let listType = null; // 'ul' | 'ol'
    let nestedUlOpen = false;
    let openLi = false;
    let inQuote = false;
    let quoteLines = [];
    let paraLines = [];

    const flushPara = () => {
      if (!paraLines.length) return;
      html.push(`<p class="ag-md-p">${paraLines.map((l) => formatMarkdownInline(l)).join('<br />')}</p>`);
      paraLines = [];
    };

    const closeList = () => {
      if (nestedUlOpen) {
        html.push('</ul>');
        nestedUlOpen = false;
      }
      if (openLi) {
        html.push('</li>');
        openLi = false;
      }
      if (listType) {
        html.push(`</${listType}>`);
        listType = null;
      }
    };

    const flushQuote = () => {
      if (!inQuote) return;
      const inner = quoteLines.map((l) => formatMarkdownInline(l)).join('<br />');
      html.push(`<blockquote class="ag-md-quote">${inner}</blockquote>`);
      inQuote = false;
      quoteLines = [];
    };

    for (const line of lines) {
      if (inFence) {
        if (/^```\s*$/.test(line.trim())) {
          const langAttr = fenceLang ? ` data-lang="${escapeHtmlText(fenceLang)}"` : '';
          html.push(`<pre class="ag-md-pre"><code${langAttr}>${escapeHtmlText(fenceLines.join('\n'))}</code></pre>`);
          inFence = false;
          fenceLang = '';
          fenceLines = [];
        } else {
          fenceLines.push(line);
        }
        continue;
      }

      const fenceMatch = line.match(/^```([a-zA-Z0-9_-]*)\s*$/);
      if (fenceMatch) {
        flushPara();
        closeList();
        flushQuote();
        inFence = true;
        fenceLang = fenceMatch[1] || '';
        fenceLines = [];
        continue;
      }

      const trimmed = line.trim();
      if (!trimmed) {
        flushPara();
        closeList();
        flushQuote();
        continue;
      }

      if (/^([-*_])\1{2,}\s*$/.test(trimmed)) {
        flushPara();
        closeList();
        flushQuote();
        html.push('<hr class="ag-md-hr" />');
        continue;
      }

      const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
      if (headingMatch) {
        flushPara();
        closeList();
        flushQuote();
        const level = headingMatch[1].length;
        html.push(`<h${level} class="ag-md-h${level}">${formatMarkdownInline(headingMatch[2])}</h${level}>`);
        continue;
      }

      const quoteMatch = line.match(/^>\s?(.*)$/);
      if (quoteMatch) {
        flushPara();
        closeList();
        inQuote = true;
        quoteLines.push(quoteMatch[1]);
        continue;
      }
      flushQuote();

      const olMatch = line.match(/^\s*\d+\.\s+(.+)$/);
      if (olMatch) {
        flushPara();
        if (listType !== 'ol') {
          closeList();
          html.push('<ol class="ag-md-ol">');
          listType = 'ol';
        } else {
          if (nestedUlOpen) {
            html.push('</ul>');
            nestedUlOpen = false;
          }
          if (openLi) {
            html.push('</li>');
            openLi = false;
          }
        }
        html.push(`<li>${formatMarkdownInline(olMatch[1])}`);
        openLi = true;
        continue;
      }

      const nestedUlMatch = listType === 'ol' && openLi ? line.match(/^\s{2,}[-*+]\s+(.+)$/) : null;
      if (nestedUlMatch) {
        if (!nestedUlOpen) {
          html.push('<ul class="ag-md-ul ag-md-ul-nested">');
          nestedUlOpen = true;
        }
        html.push(`<li>${formatMarkdownInline(nestedUlMatch[1])}</li>`);
        continue;
      }

      const ulMatch = line.match(/^\s*[-*+]\s+(.+)$/);
      if (ulMatch) {
        flushPara();
        if (listType !== 'ul') {
          closeList();
          html.push('<ul class="ag-md-ul">');
          listType = 'ul';
        } else if (openLi) {
          html.push('</li>');
          openLi = false;
        }
        html.push(`<li>${formatMarkdownInline(ulMatch[1])}`);
        openLi = true;
        continue;
      }

      closeList();
      paraLines.push(line);
    }

    if (inFence) {
      const langAttr = fenceLang ? ` data-lang="${escapeHtmlText(fenceLang)}"` : '';
      html.push(`<pre class="ag-md-pre"><code${langAttr}>${escapeHtmlText(fenceLines.join('\n'))}</code></pre>`);
    }
    flushPara();
    closeList();
    flushQuote();
    return html.join('');
  }

  const SHORTCUT_CODE_MAP = Object.freeze({
    Space: 'Space',
    Enter: 'Enter',
    NumpadEnter: 'Enter',
    Tab: 'Tab',
    Slash: '/',
    Backquote: '`',
    Minus: '-',
    Equal: '=',
    BracketLeft: '[',
    BracketRight: ']',
    Backslash: '\\',
    Semicolon: ';',
    Quote: "'",
    Comma: ',',
    Period: '.',
    ArrowUp: 'ArrowUp',
    ArrowDown: 'ArrowDown',
    ArrowLeft: 'ArrowLeft',
    ArrowRight: 'ArrowRight'
  });

  function extractShortcutBaseKey(e) {
    const rawKey = String(e?.key || '');
    if (
      rawKey === 'Meta'
      || rawKey === 'Control'
      || rawKey === 'Alt'
      || rawKey === 'Shift'
      || rawKey === 'Dead'
      || rawKey === 'Process'
      || rawKey === 'AltGraph'
      || rawKey === 'CapsLock'
    ) {
      return { modifierOnly: true, key: '' };
    }
    const code = String(e?.code || '');
    if (/^Key([A-Z])$/.test(code)) return { modifierOnly: false, key: code.slice(3) };
    if (/^Digit([0-9])$/.test(code)) return { modifierOnly: false, key: code.slice(5) };
    if (/^F([1-9]|1[0-2])$/.test(code)) return { modifierOnly: false, key: code };
    if (Object.prototype.hasOwnProperty.call(SHORTCUT_CODE_MAP, code)) {
      return { modifierOnly: false, key: SHORTCUT_CODE_MAP[code] };
    }
    if (/^F([1-9]|1[0-2])$/i.test(rawKey)) return { modifierOnly: false, key: rawKey.toUpperCase() };
    if (rawKey === ' ') return { modifierOnly: false, key: 'Space' };
    if (rawKey.length === 1) return { modifierOnly: false, key: rawKey.toUpperCase() };
    if (rawKey === 'Enter' || rawKey === 'Tab' || /^Arrow(?:Up|Down|Left|Right)$/.test(rawKey)) {
      return { modifierOnly: false, key: rawKey };
    }
    return { modifierOnly: false, key: '' };
  }

  function normalizeShortcutEvent(e) {
    const base = extractShortcutBaseKey(e);
    if (base.modifierOnly) return { ok: false, ignored: true };
    if (!base.key) {
      return { ok: false, error: tGlobal('host.shortcut.unrecognizedKey') };
    }
    const mods = [];
    if (e?.ctrlKey) mods.push('Ctrl');
    if (e?.metaKey) mods.push('Cmd');
    if (e?.altKey) mods.push('Alt');
    if (e?.shiftKey) mods.push('Shift');
    const isFunctionKey = /^F([1-9]|1[0-2])$/.test(base.key);
    if (!isFunctionKey && !e?.ctrlKey && !e?.metaKey && !e?.altKey) {
      return { ok: false, error: tGlobal('host.shortcut.needModifier') };
    }
    return { ok: true, value: [...mods, base.key].join('+') };
  }

  function formatShortcutDisplay(canonical) {
    return String(canonical || '').trim();
  }

  function computeReorderTargetIndex(length, fromIdx, targetIdx, position) {
    if (!Number.isInteger(length) || length <= 1) return -1;
    if (!Number.isInteger(fromIdx) || fromIdx < 0 || fromIdx >= length) return -1;
    if (!Number.isInteger(targetIdx) || targetIdx < 0 || targetIdx >= length) return -1;
    if (fromIdx === targetIdx) return -1;
    let insertIdx = position === 'before'
      ? (fromIdx < targetIdx ? targetIdx - 1 : targetIdx)
      : (fromIdx < targetIdx ? targetIdx : targetIdx + 1);
    insertIdx = Math.max(0, Math.min(length - 1, insertIdx));
    return insertIdx === fromIdx ? -1 : insertIdx;
  }

  function reorderArray(items, fromIdx, toIdx) {
    if (!Array.isArray(items) || items.length <= 1) return null;
    if (!Number.isInteger(fromIdx) || !Number.isInteger(toIdx)) return null;
    if (fromIdx < 0 || fromIdx >= items.length || toIdx < 0 || toIdx >= items.length) return null;
    if (fromIdx === toIdx) return null;
    const next = [...items];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    return next;
  }

  function createHostRuntime(envOptions = {}) {
    const win = envOptions.window || root;
    const bootOpts = (win && win.__AGY_DADDY_BOOT_OPTIONS__ && typeof win.__AGY_DADDY_BOOT_OPTIONS__ === 'object')
      ? win.__AGY_DADDY_BOOT_OPTIONS__
      : {};
    try {
      if (win && '__AGY_DADDY_BOOT_OPTIONS__' in win) {
        delete win.__AGY_DADDY_BOOT_OPTIONS__;
      }
    } catch {}

    const mergedOpts = { ...bootOpts, ...envOptions };
    const doc = mergedOpts.document || root.document;
    let hostToken = String(mergedOpts.hostToken || '');
    const fetchFn = mergedOpts.fetch || win.fetch || globalThis.fetch;
    const XWORLD_LIFECYCLE_EVENT = '__agy_xworld_lifecycle__';
    function dispatchLifecycleEvent(detail) {
      if (!doc || typeof doc.dispatchEvent !== 'function') return;
      const EventCtor = (win && typeof win.CustomEvent === 'function')
        ? win.CustomEvent
        : (typeof CustomEvent === 'function' ? CustomEvent : null);
      const ev = EventCtor
        ? new EventCtor(XWORLD_LIFECYCLE_EVENT, { detail })
        : { type: XWORLD_LIFECYCLE_EVENT, detail };
      try { doc.dispatchEvent(ev); } catch {}
    }

    // 防重复挂载：清理已有宿主实例
    if (win.__AGYDaddyHost && typeof win.__AGYDaddyHost.dispose === 'function') {
      try { win.__AGYDaddyHost.dispose(); } catch {}
    }

    const incomingHostSettings = isPlainObject(mergedOpts.hostSettings) ? mergedOpts.hostSettings : {};
    const resolvedThemeMode = mergedOpts.themeMode || incomingHostSettings.themeMode || DEFAULT_HOST_SETTINGS.themeMode;
    const resolvedHeatPreset = mergedOpts.heatPreset || incomingHostSettings.heatPreset || DEFAULT_HOST_SETTINGS.heatPreset;
    const resolvedCustomColors = isPlainObject(mergedOpts.customColors)
      ? { ...mergedOpts.customColors }
      : (isPlainObject(incomingHostSettings.customColors) ? { ...incomingHostSettings.customColors } : {});
    const resolvedMaxVisible = Number.isFinite(Number(incomingHostSettings.maxVisibleUnits)) && Number(incomingHostSettings.maxVisibleUnits) >= 1
      ? Math.floor(Number(incomingHostSettings.maxVisibleUnits))
      : DEFAULT_HOST_SETTINGS.maxVisibleUnits;
    const resolvedShowTopbarEntry = typeof incomingHostSettings.showTopbarEntry === 'boolean'
      ? incomingHostSettings.showTopbarEntry
      : DEFAULT_HOST_SETTINGS.showTopbarEntry;
    const resolvedInjectNativeSettings = typeof incomingHostSettings.injectNativeSettings === 'boolean'
      ? incomingHostSettings.injectNativeSettings
      : DEFAULT_HOST_SETTINGS.injectNativeSettings;
    const resolvedEnableNativeI18n = typeof incomingHostSettings.enableNativeI18n === 'boolean'
      ? incomingHostSettings.enableNativeI18n
      : DEFAULT_HOST_SETTINGS.enableNativeI18n;
    const resolvedAutoSyncNativeOnInstall = typeof incomingHostSettings.autoSyncNativeOnInstall === 'boolean'
      ? incomingHostSettings.autoSyncNativeOnInstall
      : DEFAULT_HOST_SETTINGS.autoSyncNativeOnInstall;
    const resolvedHideTrayIcon = typeof incomingHostSettings.hideTrayIcon === 'boolean'
      ? incomingHostSettings.hideTrayIcon
      : DEFAULT_HOST_SETTINGS.hideTrayIcon;
    const resolvedUpdateChannel = VALID_UPDATE_CHANNELS.has(incomingHostSettings.updateChannel)
      ? incomingHostSettings.updateChannel
      : DEFAULT_HOST_SETTINGS.updateChannel;
    const resolvedAutoUpdateMode = VALID_AUTO_UPDATE_MODES.has(incomingHostSettings.autoUpdateMode)
      ? incomingHostSettings.autoUpdateMode
      : DEFAULT_HOST_SETTINGS.autoUpdateMode;
    const resolvedUpdateCheckInterval = VALID_UPDATE_INTERVALS.has(incomingHostSettings.updateCheckInterval)
      ? incomingHostSettings.updateCheckInterval
      : DEFAULT_HOST_SETTINGS.updateCheckInterval;
    const resolvedUpdateSourcePreference = VALID_UPDATE_SOURCES.has(incomingHostSettings.updateSourcePreference)
      ? incomingHostSettings.updateSourcePreference
      : DEFAULT_HOST_SETTINGS.updateSourcePreference;
    const resolvedNpmRegistryUrl = isValidHttpUrlOrEmpty(incomingHostSettings.npmRegistryUrl)
      ? normalizeNpmRegistryUrlInput(incomingHostSettings.npmRegistryUrl)
      : DEFAULT_HOST_SETTINGS.npmRegistryUrl;
    const resolvedTargetAppPath = typeof incomingHostSettings.targetAppPath === 'string' && !incomingHostSettings.targetAppPath.includes('\0')
      ? incomingHostSettings.targetAppPath.trim()
      : DEFAULT_HOST_SETTINGS.targetAppPath;
    const resolvedTargetAppSource = ['cli', 'env', 'settings', 'auto'].includes(incomingHostSettings.targetAppPathSource)
      ? incomingHostSettings.targetAppPathSource
      : (resolvedTargetAppPath ? 'settings' : 'auto');
    const resolvedTargetAppEffective = typeof incomingHostSettings.targetAppPathEffective === 'string'
      ? incomingHostSettings.targetAppPathEffective.trim()
      : resolvedTargetAppPath;

    const explicitInitialLocale = String(mergedOpts.locale || incomingHostSettings.locale || '').trim();
    const resolvedLocaleInfo = _i18n?.resolveHostLocale
      ? _i18n.resolveHostLocale({
          explicitLocale: explicitInitialLocale,
          defaultLocale: 'zh-CN',
          env: {
            window: win,
            document: doc,
            performance: win?.performance
          }
        })
      : {
          locale: explicitInitialLocale || 'zh-CN',
          source: explicitInitialLocale ? 'explicit' : 'default',
          nativeI18n: null
        };

    const state = {
      disposed: false,
      themeMode: resolvedThemeMode,
      heatPreset: resolvedHeatPreset,
      customColors: resolvedCustomColors,
      hostSettings: {
        themeMode: resolvedThemeMode,
        heatPreset: resolvedHeatPreset,
        customColors: resolvedCustomColors,
        topbarPins: isPlainObject(incomingHostSettings.topbarPins) ? { ...incomingHostSettings.topbarPins } : {},
        topbarOrder: Array.isArray(incomingHostSettings.topbarOrder) ? [...incomingHostSettings.topbarOrder] : [],
        maxVisibleUnits: resolvedMaxVisible,
        showTopbarEntry: resolvedShowTopbarEntry,
        injectNativeSettings: resolvedInjectNativeSettings,
        enableNativeI18n: resolvedEnableNativeI18n,
        autoSyncNativeOnInstall: resolvedAutoSyncNativeOnInstall,
        hideTrayIcon: resolvedHideTrayIcon,
        updateChannel: resolvedUpdateChannel,
        autoUpdateMode: resolvedAutoUpdateMode,
        updateCheckInterval: resolvedUpdateCheckInterval,
        updateSourcePreference: resolvedUpdateSourcePreference,
        npmRegistryUrl: resolvedNpmRegistryUrl,
        targetAppPath: resolvedTargetAppPath,
        targetAppPathEffective: resolvedTargetAppEffective,
        targetAppPathSource: resolvedTargetAppSource,
        githubTokenConfigured: Boolean(incomingHostSettings.githubTokenConfigured),
        githubTokenSource: ['settings', 'env', 'none'].includes(incomingHostSettings.githubTokenSource)
          ? incomingHostSettings.githubTokenSource
          : (incomingHostSettings.githubTokenConfigured ? 'settings' : 'none')
      },
      locale: resolvedLocaleInfo.locale,
      localeSource: resolvedLocaleInfo.source,
      nativeI18n: resolvedLocaleInfo.nativeI18n || null,
      antigravityVersion: mergedOpts.antigravityVersion || '2.33.0',
      anchorsRegistry: mergedOpts.anchorsRegistry || { anchors: {} },
      healthTargetId: typeof mergedOpts.healthTargetId === 'string' ? mergedOpts.healthTargetId : '',
      healthReportId: typeof mergedOpts.healthReportId === 'string' ? mergedOpts.healthReportId : '',
      healthAnchors: isPlainObject(mergedOpts.healthAnchors) ? mergedOpts.healthAnchors : null,
      healthReportIntervalMs: Math.max(50, Number(mergedOpts.healthReportIntervalMs) || DEFAULT_RUNTIME_HEALTH_REPORT_INTERVAL_MS),
      bridgePort: Number(mergedOpts.bridgePort || 0),
      activeSettingsTab: 'plugins',
      selectedPluginId: null,
      focusPluginDiagnostics: null,
      marketplaceOpen: false,
      marketplaceSourcesOpen: false,
      marketplaceReturnView: 'plugins',
      marketplaceFilterSourceId: 'all',
      marketplaceFilterCategory: 'all',
      marketplaceFilterTrust: 'all',
      marketplaceSources: [],
      marketplaceEntriesBySource: new Map(),
      marketplacePartialErrors: [],
      marketplaceSourcesLoading: false,
      marketplaceSyncingAll: false,
      marketplaceSilentSyncInFlight: false,
      marketplaceRowBusy: new Map(),
      marketplaceConfirmDeleteId: null,
      marketplaceSourceModal: null,
      managePendingCrossSource: null,
      hostUpdateOpen: false,
      diagnosticsExpanded: false,
      localInstallOpen: false,
      detailMoreOpen: false,
      detailIntroOpen: false,
      detailNativeOpen: false,
      pluginAdvancedOpen: false,
      detailMenuOpen: false,
      advancedSettingsExpanded: false,
      notificationsExpandedChannelId: null,
      notificationsAvailableOpen: false,
      notificationsLogsOpen: false,
      notificationsState: null,
      notificationsLoading: false,
      notificationsLoaded: false,
      notificationsBusyChannelId: null,
      notificationsTestingChannelId: null,
      notificationsDrafts: new Map(),
      notificationsTestResults: new Map(),
      settingsSearchQuery: '',
      installDrawerOpen: false,
      settingsMode: 'closed', // 'closed' | 'native' | 'modal'
      updateInfo: { hasUpdate: false, currentVersion: HOST_VERSION, latestVersion: HOST_VERSION },
      updatesStatus: null,
      updatesSummary: null,
      updatesStatusLoading: false,
      manageLoading: false,
      manageBusyId: null,
      manageBusyAction: null,
      actionBusyId: null,
      actionResults: new Map(),        // `${pluginId}:${actId}` -> { ok, text }
      manageError: '',
      manageToast: null,
      manageToastAutoTimer: null,
      manageToastAutoSig: '',
      hostRestartNotice: null,
      hostRestartDismissed: false,
      dismissedNotificationToasts: new Set(),
      viewScrollPositions: new Map(),
      activeScrollViewKey: null,
      restoringScroll: false,
      pendingScrollRaf: null,
      proxyFallback: null,
      hubProxyMode: Boolean(mergedOpts.hubProxyMode),
      managePlugins: [],
      manageCatalog: [],
      marketStats: new Map(),          // pluginId -> { eligible, githubRepo, npmPackage, githubStars, downloads, githubDownloads, npmDownloads, fetchedAt }
      marketStatsLoading: false,
      manageInstallSpec: '',
      manageInstallBrowsing: false,
      manageCopyMode: false,
      npmRegistryDraft: null,
      targetAppPathDraft: null,
      targetAppPathError: '',
      targetAppPathBrowsing: false,
      targetAppResolutionFetched: false,
      githubTokenDraft: '',
      managePendingPerm: null,
      managePendingUpdateConfirm: null,
      manageConfirmUninstallId: null,
      managePendingNativeUninstall: null,
      repairPathDrafts: new Map(),     // pluginId -> custom local path input
      repairPathBrowsingId: null,
      knownWorkspaceRoots: [],
      fsGrantDrafts: new Map(),        // pluginId -> workspace path draft
      fsGrantErrors: new Map(),        // pluginId -> error text
      fsGrantBrowsingId: null,         // pluginId while native folder dialog is open
      fsGrantBusyKey: null,            // `${pluginId}:${action}` while grant mutation in flight
      fsGrantsAllViewPluginId: null,   // pluginId when viewing full workspaces grant list page
      diagnosticsExportInfo: null,
      pluginMeta: new Map(),           // pluginId -> normalized meta
      fieldErrors: new Map(),          // `${pluginId}:${fieldKey}` -> string
      listDrafts: new Map(),           // `${pluginId}:${fieldKey}` -> string
      ruleDrafts: new Map(),           // `${pluginId}:${fieldKey}` -> { target, metric, threshold, color }
      commandDrafts: new Map(),        // `${pluginId}:${fieldKey}` -> { name, command, pinToTopbar }
      commandEdits: new Map(),         // `${pluginId}:${fieldKey}` -> { idx, name, command }
      presetDrafts: new Map(),         // `${pluginId}:${fieldKey}` -> { label, text, autoSend }
      dragReorder: { listKey: null, fromIdx: -1, containerEl: null, autoScrollRaf: 0, autoScrollEl: null, autoScrollSpeed: 0 },
      pendingFlipReorder: null,        // { listKey, rectsByOldIdx: Map, fromIdx, toIdx, focusNewIdx, ts }
      fieldModal: null,                // null | { pluginId, field, mode: 'preview'|'edit', draft, savedValue, onCommit }
      recordingShortcutKey: null,      // `${pluginId}:${fieldKey}` | null
      comboboxOptions: new Map(),      // `${pluginId}:${fieldKey}` -> { loaded, loading, options }
      dynamicPresets: new Map(),       // `${pluginId}:${fieldKey}` -> { loaded, loading, presets, meta }
      catalogItems: new Map(),         // `${pluginId}:${fieldKey}` -> { loaded, loading, items, error }
      catalogUiState: new Map(),       // `${pluginId}:${fieldKey}` -> { query, dimension, sortMode }
      openComboboxKey: null,           // `${pluginId}:${fieldKey}` | null
      fieldProbeState: new Map(),      // `${pluginId}:${fieldKey}` -> { status, message, sig, seq }
      fieldComposerTouched: new Set(), // `${pluginId}:${fieldKey}` -> user manually edited in current view
      units: new Map(),                // `${pluginId}:${unitId}` -> unit record
      popovers: new Map(),             // `${pluginId}:${popId}` -> popover record
      rightSidebarEntries: new Map(),  // `${pluginId}:${entryId}` -> right sidebar entry record
      settingsPageInjections: new Map(), // `${pluginId}:${injectionId}` -> native settings page injection record
      pluginStyles: new Map(),         // `${pluginId}:${styleId}` -> { pluginId, styleId, scope, node }
      surfaces: new Map(),             // surfaceName -> { pluginId, surfaceName, el, selector }
      surfaceSubs: new Map(),          // surfaceName -> Set<{ pluginId, isIsolated, fn }>
      services: new Map(),             // svcName -> { pluginId, methods, isIsolated }
      pendingServiceInvokes: new Map(),// invokeId -> { pluginId, resolve, reject, timer }
      events: new Map(),               // topic -> Set<{ pluginId, isIsolated, fn }>
      stickyState: new Map(),          // key -> { value, version }
      stateSubs: new Map(),            // key -> Set<{ pluginId, isIsolated, fn }>
      settingsSubs: new Map(),         // pluginId -> Set<fn>
      localCommands: new Map(),        // commandId -> { pluginId, handler }
      timers: new Map(),               // pluginId -> Set<{ kind, id }>
      anchorSubs: new Map(),           // subId -> { pluginId, anchorName, fn, lastHit }
      pluginInstances: new Map(),      // pluginId -> { pluginObj, ctx }
      topbarSuppressedPlugins: new Set(), // 显式声明当前无可用顶栏单元的插件（如已切至底部输入框）
      auxSidebarExpanded: false,       // 右侧辅助边栏是否处于展开态
      crashCounts: new Map(),          // pluginId -> number[]
      rendererErrors: new Map(),       // pluginId -> { message, at }
      metrics: new Map(),              // pluginId -> { mountMs, observerMs, timersCount, crashes }
      isolatedPlugins: new Set(),      // isolated-world pluginIds observed via xworld
      isolatedAnchorPlugins: new Set(), // isolated-world pluginIds subscribed via ctx.anchors.observe
      safeModeViewOpen: false,
      settingsInjectionAttemptFailed: false,
      safeModePillPos: null,           // null | { left, top }
      safeMode: {
        active: false,
        reasons: [],
        missingAnchors: [],
        topbarMissing: false,
        settingsInjectionFailed: false,
        pluginIssues: []
      },
      hostHealth: null,
      hostHealthLoading: false,
      hostHealthError: '',
      lastRuntimeHealthSig: '',
      lastRuntimeHealthSentAt: 0,
      xworldNonce: mergedOpts.xworldNonce || (String(Math.random()).slice(2) + Date.now().toString(36))
    };

    dispatchLifecycleEvent({ type: 'host.reset', nextNonce: state.xworldNonce });

    function isEnLocale(loc = state.locale) {
      return _i18n ? _i18n.isEnLocale(loc) : false;
    }

    function t(key, vars) {
      return _i18n ? _i18n.t(key, vars, state.locale) : key;
    }

    function tHost(zh, en) {
      return isEnLocale() ? en : zh;
    }

    if (_i18n) {
      _i18n.setLocale(state.locale);
    }

    if (win && typeof win === 'object') {
      win.__AGYHostLocale = state.locale;
    }

    function pickLocaleText(val, fallback = '') {
      if (_i18n) return _i18n.pickLocaleText(val, fallback, state.locale);
      if (typeof val === 'string') return val;
      return fallback;
    }

    function mergeSchemaDefaults(schema, rawValues = {}) {
      const out = isPlainObject(rawValues) ? { ...rawValues } : {};
      if (schema && Array.isArray(schema.fields)) {
        for (const field of schema.fields) {
          if (field && field.key && out[field.key] === undefined && field.default !== undefined) {
            out[field.key] = Array.isArray(field.default) ? [...field.default] : field.default;
          }
        }
      }
      return out;
    }

    function sanitizeWriteOnlyForRenderer(schema, values = {}, prevSecretState = {}, incomingSecretState = null, clearedKeys = null) {
      const out = isPlainObject(values) ? { ...values } : {};
      const secretState = isPlainObject(prevSecretState) ? { ...prevSecretState } : {};
      if (schema && Array.isArray(schema.fields)) {
        for (const field of schema.fields) {
          if (!field || !field.key || field.writeOnly !== true) continue;
          const key = field.key;
          if (incomingSecretState && typeof incomingSecretState[key] === 'boolean') {
            secretState[key] = incomingSecretState[key];
          } else if (clearedKeys && clearedKeys.has(key)) {
            secretState[key] = false;
          } else if (typeof out[key] === 'string' && out[key].trim().length > 0) {
            secretState[key] = true;
          } else if (typeof secretState[key] !== 'boolean') {
            secretState[key] = false;
          }
          out[key] = '';
        }
      }
      return { values: out, secretState };
    }

    function upsertPluginMeta(rawMeta) {
      if (!rawMeta || !rawMeta.id) return null;
      const id = String(rawMeta.id);
      const prev = state.pluginMeta.get(id) || {};
      const nextSchema = rawMeta.settingsSchema !== undefined ? rawMeta.settingsSchema : (prev.settingsSchema || null);
      const rawValues = rawMeta.settingsValues !== undefined ? rawMeta.settingsValues : (prev.settingsValues || {});
      const sanitized = sanitizeWriteOnlyForRenderer(
        nextSchema,
        mergeSchemaDefaults(nextSchema, rawValues),
        prev.settingsSecretState,
        rawMeta.settingsSecretState || null,
        rawMeta._clearedSecretKeys || null
      );
      const merged = {
        id,
        displayName: rawMeta.displayName !== undefined ? pickLocaleText(rawMeta.displayName, id) : (prev.displayName || id),
        description: rawMeta.description !== undefined ? pickLocaleText(rawMeta.description, '') : (prev.description || ''),
        detailDescription: rawMeta.detailDescription !== undefined ? pickLocaleText(rawMeta.detailDescription, '') : (prev.detailDescription || ''),
        version: rawMeta.version || prev.version || '1.0.0',
        trustLevel: rawMeta.trustLevel || prev.trustLevel || (id.startsWith('agy-daddy.') ? 'T0' : (id.startsWith('community.') ? 'T1' : 'T2')),
        badge: rawMeta.badge || prev.badge || '',
        world: rawMeta.world || prev.world || 'isolated',
        enabled: rawMeta.enabled !== undefined ? rawMeta.enabled !== false : (prev.enabled !== false),
        active: rawMeta.active !== undefined ? Boolean(rawMeta.active) : (prev.active !== false),
        hasMain: rawMeta.hasMain !== undefined ? Boolean(rawMeta.hasMain) : prev.hasMain,
        hasRenderer: rawMeta.hasRenderer !== undefined ? Boolean(rawMeta.hasRenderer) : prev.hasRenderer,
        rendererMounted: rawMeta.rendererMounted !== undefined ? Boolean(rawMeta.rendererMounted) : Boolean(prev.rendererMounted),
        hasNative: rawMeta.hasNative !== undefined ? Boolean(rawMeta.hasNative) : Boolean(prev.hasNative),
        nativeInfo: isPlainObject(rawMeta.nativeInfo) ? { ...rawMeta.nativeInfo } : (prev.nativeInfo || null),
        hasRollback: rawMeta.hasRollback !== undefined ? Boolean(rawMeta.hasRollback) : Boolean(prev.hasRollback),
        permissions: Array.isArray(rawMeta.permissions) ? [...rawMeta.permissions] : (prev.permissions || []),
        approvedReadPaths: Array.isArray(rawMeta.approvedReadPaths) ? [...rawMeta.approvedReadPaths] : (prev.approvedReadPaths || []),
        approvedWritePaths: Array.isArray(rawMeta.approvedWritePaths) ? [...rawMeta.approvedWritePaths] : (prev.approvedWritePaths || []),
        autoGrantNewWorkspaces: rawMeta.autoGrantNewWorkspaces !== undefined ? Boolean(rawMeta.autoGrantNewWorkspaces) : Boolean(prev.autoGrantNewWorkspaces),
        settingsSchema: nextSchema,
        settingsValues: sanitized.values,
        settingsSecretState: sanitized.secretState,
        commands: Array.isArray(rawMeta.commands) ? [...rawMeta.commands] : (prev.commands || []),
        topbarUnits: Array.isArray(rawMeta.topbarUnits) ? [...rawMeta.topbarUnits] : (prev.topbarUnits || []),
        rightSidebarEntries: Array.isArray(rawMeta.rightSidebarEntries) ? [...rawMeta.rightSidebarEntries] : (prev.rightSidebarEntries || []),
        settingsPageInjections: Array.isArray(rawMeta.settingsPageInjections) ? [...rawMeta.settingsPageInjections] : (prev.settingsPageInjections || []),
        sourceKind: rawMeta.sourceKind || prev.sourceKind || 'installed',
        sourceSpec: rawMeta.sourceSpec !== undefined ? String(rawMeta.sourceSpec || '') : (prev.sourceSpec || ''),
        repo: rawMeta.repo !== undefined ? String(rawMeta.repo || '') : (prev.repo || ''),
        npmPackage: rawMeta.npmPackage !== undefined ? String(rawMeta.npmPackage || '') : (prev.npmPackage || ''),
        marketStats: isPlainObject(rawMeta.marketStats) ? { ...rawMeta.marketStats } : (prev.marketStats || null),
        hubSkipped: rawMeta.hubSkipped !== undefined ? Boolean(rawMeta.hubSkipped) : Boolean(prev.hubSkipped),
        hubSkipReason: rawMeta.hubSkipReason !== undefined ? String(rawMeta.hubSkipReason || '') : (prev.hubSkipReason || ''),
        health: rawMeta.health !== undefined ? rawMeta.health : (prev.health || null),
        installHealth: rawMeta.installHealth !== undefined
          ? (isPlainObject(rawMeta.installHealth) ? { ...rawMeta.installHealth } : null)
          : (prev.installHealth || null)
      };
      if (isPlainObject(rawMeta.marketStats)) {
        state.marketStats.set(id, { ...rawMeta.marketStats });
      }
      state.pluginMeta.set(id, merged);
      return merged;
    }

    function ingestPluginMetaMap(metaInput) {
      if (!metaInput) return;
      if (metaInput instanceof Map) {
        for (const [id, meta] of metaInput.entries()) {
          if (isPlainObject(meta)) upsertPluginMeta({ id, ...meta });
        }
      } else if (Array.isArray(metaInput)) {
        for (const meta of metaInput) {
          if (isPlainObject(meta) && meta.id) upsertPluginMeta(meta);
        }
      } else if (isPlainObject(metaInput)) {
        for (const [id, meta] of Object.entries(metaInput)) {
          if (isPlainObject(meta)) upsertPluginMeta({ id, ...meta });
        }
      }
    }

    ingestPluginMetaMap(mergedOpts.pluginMeta);

    function getMetric(pluginId) {
      if (!state.metrics.has(pluginId)) {
        state.metrics.set(pluginId, { mountMs: 0, observerMs: 0, timersCount: 0, crashes: 0 });
      }
      return state.metrics.get(pluginId);
    }

    // Shadow DOM 宿主壳、溢出菜单、独立模态窗与原生设置弹窗挂载状态
    let hostEl = null;
    let shadow = null;
    let barEl = null;
    let barTrackEl = null;
    let sheetBackdropEl = null;
    let overflowBtnEl = null;
    let overflowMenuEl = null;
    let overflowTitleEl = null;
    let overflowListEl = null;
    let settingsBtnEl = null;
    let pluginAlertBtnEl = null;
    let pluginAlertPopoverEl = null;
    let pluginAlertListEl = null;
    let modalBackdropEl = null;
    let modalDialogEl = null;
    let modalSettingsRootEl = null;
    let rightSidebarRailEl = null;
    let rightSidebarPanelEl = null;
    let rightSidebarPanelIconEl = null;
    let rightSidebarPanelTitleEl = null;
    let rightSidebarPanelSettingsBtnEl = null;
    let rightSidebarPanelBodyEl = null;
    let activeRightSidebarEntryKey = null;
    let rightSidebarSeq = 0;
    let settingsPageSeq = 0;
    let lightDomStyleEl = null;
    let browserOccluderEl = null;
    let portalOverlayClaimed = false;
    let occluderResizeObserver = null;
    let occluderObservedEl = null;
    let occluderWindowResizeHandler = null;
    let occluderRafPending = false;
    let auxSidebarObserver = null;
    let rightOverlayResizeObserver = null;
    let rightOverlayObservedEls = new Set();
    let lastTopbarChromeSignature = null;
    let themeObserver = null;
    let removeMediaListener = null;
    let activePopoverId = null;
    let styleSeq = 0;
    let serviceInvokeSeq = 0;
    const boundOverflowUnitNodes = new WeakSet();
    let safeModePillHostEl = null;
    let safeModePillShadow = null;
    let safeModePillBtnEl = null;
    let safeModePillDragState = null;
    let suppressNextSafeModePillClick = false;
    let suppressSafeModeClickTimer = null;
    let runtimeHealthTimer = null;
    let runtimeHealthDebounceTimer = null;
    let runtimeHealthInFlight = null;
    let hostHealthInFlight = null;

    const nativeState = {
      dialogEl: null,
      navEl: null,
      contentEl: null,
      navWrapEl: null,
      navBtnEl: null,
      mountHostEl: null,
      mountShadow: null,
      viewRootEl: null,
      savedContentDisplay: null,
      active: false,
      boundNavClick: null,
      boundSiblingBtns: new WeakSet()
    };

    function hasBridgeAvailable() {
      return Boolean(state.bridgePort && hostToken && typeof fetchFn === 'function');
    }

    function ensureLightDomStyles() {
      if (!doc?.createElement) return;
      if (typeof __AGY_LIGHTDOM_CSS__ !== 'string' || !__AGY_LIGHTDOM_CSS__) return;
      const existing = doc.getElementById ? doc.getElementById('agy-daddy-lightdom-styles') : null;
      if (existing && existing.remove) existing.remove();
      lightDomStyleEl = doc.createElement('style');
      lightDomStyleEl.id = 'agy-daddy-lightdom-styles';
      lightDomStyleEl.textContent = __AGY_LIGHTDOM_CSS__;
      const styleHost = doc.head || doc.documentElement || doc.body;
      styleHost?.appendChild?.(lightDomStyleEl);
    }

    function startThemeWatchers() {
      if (!themeObserver && typeof MutationObserver === 'function') {
        themeObserver = new MutationObserver(() => {
          if (state.themeMode === 'auto') applyThemeVars();
        });
        for (const el of [doc?.body, doc?.documentElement]) {
          if (el) {
            try { themeObserver.observe(el, { attributes: true, attributeFilter: ['class', 'data-theme'] }); } catch {}
          }
        }
      }
      if (!removeMediaListener && typeof win?.matchMedia === 'function') {
        try {
          const mql = win.matchMedia('(prefers-color-scheme: light)');
          const onMql = () => { if (state.themeMode === 'auto') applyThemeVars(); };
          if (typeof mql?.addEventListener === 'function') {
            mql.addEventListener('change', onMql);
            removeMediaListener = () => mql.removeEventListener('change', onMql);
          }
        } catch {}
      }
    }

    function insertComposerText(text) {
      const editor = queryAnchor('composer.editor');
      if (!editor) return false;
      const raw = String(text || '');
      if (!raw) return false;
      if (typeof editor.focus === 'function') {
        try { editor.focus(); } catch {}
      }
      if (!doc || typeof doc.execCommand !== 'function') {
        if ('textContent' in editor) {
          editor.textContent = editor.textContent ? `${editor.textContent}\n${raw}` : raw;
        }
        return true;
      }
      let inserted = false;
      try {
        inserted = Boolean(doc.execCommand('insertText', false, raw));
      } catch {}
      if (!inserted && typeof globalThis.InputEvent === 'function') {
        try {
          editor.dispatchEvent?.(new globalThis.InputEvent('beforeinput', {
            bubbles: true,
            cancelable: true,
            inputType: 'insertText',
            data: raw
          }));
          inserted = true;
        } catch {}
      }
      if (!inserted && 'textContent' in editor) {
        editor.textContent = editor.textContent ? `${editor.textContent}\n${raw}` : raw;
        inserted = true;
      }
      return inserted;
    }

    function ensureBuiltInExternalAgentsEntry() {
      const enabled = hasBridgeAvailable() || mergedOpts.enableExternalAgentsPanel === true;
      if (!enabled) return false;
      const key = '__host__:external-agents';
      if (state.rightSidebarEntries.has(key)) return true;
      const ui = getExternalAgentsUi();
      if (!ui || typeof ui.mountExternalAgentsPanel !== 'function') return false;
      registerRightSidebarEntryImpl('__host__', {
        id: 'external-agents',
        label: t('host.externalAgents.label'),
        title: t('host.externalAgents.panelTitle'),
        panelTitle: t('host.externalAgents.label'),
        panelWidth: 420,
        order: 90,
        iconSvg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="7" width="16" height="12" rx="3"/><path d="M12 3v4"/><circle cx="9" cy="13" r="1"/><circle cx="15" cy="13" r="1"/><path d="M9 16.5h6"/></svg>',
        render(panelBodyEl) {
          return ui.mountExternalAgentsPanel(panelBodyEl, {
            doc,
            locale: state.locale,
            subscribeLocale: (fn) => {
              if (typeof fn !== 'function') return () => {};
              const locKey = 'state:host.locale@1';
              if (!state.stateSubs.has(locKey)) state.stateSubs.set(locKey, new Set());
              const entry = { pluginId: '__host__', isIsolated: false, fn };
              state.stateSubs.get(locKey).add(entry);
              return () => state.stateSubs.get(locKey)?.delete(entry);
            },
            fetchState: () => hasBridgeAvailable() ? hostBridgePost('/host/agents/state', {}) : Promise.resolve({ ok: true, adapters: [], sessions: [] }),
            sendMessage: (payload) => hasBridgeAvailable() ? hostBridgePost('/host/agents/session/send', payload) : Promise.reject(new Error('Bridge unavailable')),
            pollSession: (sessionId, sinceSeq) => hasBridgeAvailable() ? hostBridgePost('/host/agents/session/poll', { sessionId, sinceSeq }) : Promise.resolve({ ok: false }),
            cancelSession: (sessionId) => hasBridgeAvailable() ? hostBridgePost('/host/agents/session/cancel', { sessionId }) : Promise.resolve({ ok: false }),
            stopSession: (sessionId) => hasBridgeAvailable() ? hostBridgePost('/host/agents/session/stop', { sessionId }) : Promise.resolve({ ok: false }),
            browseExecutable: (opts) => hasBridgeAvailable() ? hostBridgePost('/host/agents/browse', opts || {}) : Promise.resolve({ ok: false, error: 'Bridge unavailable' }),
            saveBinPath: (adapter, binPath) => {
              const pluginId = adapter?.pluginId;
              const key = adapter?.availability?.configBinPathKey || 'binPath';
              if (!pluginId) return Promise.resolve({ ok: false, errors: ['Missing pluginId'] });
              return updatePluginSettings(pluginId, { [key]: String(binPath ?? '') });
            },
            onBackfillComposer: (text) => insertComposerText(text)
          });
        }
      });
      return true;
    }

    function ensureDomShell() {
      if (!doc || typeof doc.createElement !== 'function') return null;
      if (hostEl && shadow) return shadow;
      const existing = doc.getElementById ? doc.getElementById(HOST_ELEMENT_ID) : null;
      if (existing && existing.remove) existing.remove();

      ensureLightDomStyles();

      hostEl = doc.createElement('div');
      hostEl.id = HOST_ELEMENT_ID;
      hostEl.setAttribute('data-agy-daddy', HOST_VERSION);
      hostEl.setAttribute('data-theme', state.themeMode === 'light' ? 'light' : 'dark');

      if (typeof hostEl.attachShadow === 'function') {
        shadow = hostEl.attachShadow({ mode: 'open' });
      } else {
        shadow = hostEl;
      }

      const styleEl = doc.createElement('style');
      styleEl.textContent = typeof __AGY_HOST_CSS__ === 'string' ? __AGY_HOST_CSS__ : '';
      shadow.appendChild(styleEl);

      barEl = doc.createElement('div');
      barEl.id = 'agy-topbar-slots';
      barEl.className = 'ag-bar';
      shadow.appendChild(barEl);

      barTrackEl = doc.createElement('div');
      barTrackEl.id = 'agy-topbar-track';
      barTrackEl.className = 'ag-bar-track';
      barTrackEl.setAttribute('data-fade', 'none');
      barTrackEl.addEventListener('scroll', () => {
        updateBarTrackFade();
      }, { passive: true });
      barTrackEl.addEventListener('wheel', (ev) => {
        if (!barTrackEl || ev?.ctrlKey) return;
        const maxScroll = Math.max(0, Number(barTrackEl.scrollWidth || 0) - Number(barTrackEl.clientWidth || 0));
        if (maxScroll <= 2) return;
        const dx = Number(ev.deltaX || 0);
        const dy = Number(ev.deltaY || 0);
        if (Math.abs(dy) > Math.abs(dx) && dy !== 0) {
          ev.preventDefault?.();
          barTrackEl.scrollLeft = Number(barTrackEl.scrollLeft || 0) + dy;
          updateBarTrackFade();
        }
      }, { passive: false });
      setHidden(barTrackEl, true);
      barEl.appendChild(barTrackEl);

      sheetBackdropEl = doc.createElement('div');
      sheetBackdropEl.id = 'agy-sheet-backdrop';
      sheetBackdropEl.className = 'ag-sheet-backdrop';
      setHidden(sheetBackdropEl, true);
      sheetBackdropEl.addEventListener('click', () => {
        closeAllPopovers(null);
      });
      shadow.appendChild(sheetBackdropEl);

      overflowBtnEl = doc.createElement('button');
      overflowBtnEl.id = 'agy-topbar-overflow-btn';
      overflowBtnEl.type = 'button';
      overflowBtnEl.className = 'ag-unit';
      overflowBtnEl.textContent = '⋯';
      overflowBtnEl.setAttribute('title', t('host.topbar.morePlugins'));
      overflowBtnEl.setAttribute('aria-label', t('host.topbar.morePlugins'));
      overflowBtnEl.setAttribute('aria-haspopup', 'menu');
      overflowBtnEl.setAttribute('aria-expanded', 'false');
      setHidden(overflowBtnEl, true);
      overflowBtnEl.addEventListener('click', () => toggleOverflowMenu());
      barEl.appendChild(overflowBtnEl);

      settingsBtnEl = doc.createElement('button');
      settingsBtnEl.id = 'agy-btn-settings';
      settingsBtnEl.type = 'button';
      settingsBtnEl.className = 'ag-unit';
      settingsBtnEl.setAttribute('title', state.updateInfo?.hasUpdate ? t('host.topbar.settingsUpdateAvailable') : t('host.topbar.settingsTitle'));
      settingsBtnEl.setAttribute('aria-label', t('host.topbar.settingsTitle'));
      settingsBtnEl.appendChild(createIconEl('settings', 'ag-unit-icon'));
      const settingsLabelEl = doc.createElement('span');
      settingsLabelEl.className = 'ag-unit-label';
      settingsLabelEl.textContent = t('host.topbar.settingsTitle');
      settingsBtnEl.appendChild(settingsLabelEl);
      const dot = doc.createElement('span');
      dot.id = 'agy-update-dot';
      dot.className = 'ag-update-dot';
      setHidden(dot, !state.updateInfo?.hasUpdate);
      settingsBtnEl.appendChild(dot);
      settingsBtnEl.addEventListener('click', () => {
        if (overflowMenuEl && !overflowMenuEl.hidden) {
          toggleOverflowMenu(false);
        }
        if (state.settingsMode === 'native' && !nativeState.dialogEl?.isConnected) {
          teardownNativeSettingsMount();
        }
        if (state.settingsMode === 'closed' || !isSettingsOnHostHome()) {
          void openSettings({ tab: 'plugins', pluginId: null, resetToHost: true });
          return;
        }
        closeSettings();
      });
      syncTopbarEntryVisibility();
      barEl.appendChild(settingsBtnEl);

      pluginAlertBtnEl = doc.createElement('button');
      pluginAlertBtnEl.id = 'agy-plugin-alert-btn';
      pluginAlertBtnEl.type = 'button';
      pluginAlertBtnEl.className = 'ag-unit ag-plugin-alert-btn';
      pluginAlertBtnEl.setAttribute('aria-haspopup', 'dialog');
      pluginAlertBtnEl.setAttribute('aria-expanded', 'false');
      setHidden(pluginAlertBtnEl, true);
      pluginAlertBtnEl.addEventListener('click', () => {
        if (overflowMenuEl && !overflowMenuEl.hidden) {
          toggleOverflowMenu(false);
        }
        const issues = getUnusablePlugins();
        if (issues.length === 0) {
          renderPluginAlertCapsule();
          return;
        }
        if (issues.length === 1) {
          closeAllPopovers('__settings__');
          void openSettings({ tab: 'plugins', pluginId: issues[0].id, focusDiagnostics: true });
          return;
        }
        togglePluginAlertPopover();
      });
      barEl.appendChild(pluginAlertBtnEl);

      pluginAlertPopoverEl = doc.createElement('section');
      pluginAlertPopoverEl.id = 'agy-plugin-alert-popover';
      pluginAlertPopoverEl.className = 'ag-panel ag-plugin-alert-popover';
      setHidden(pluginAlertPopoverEl, true);
      attachSheetChrome(pluginAlertPopoverEl, () => togglePluginAlertPopover(false));
      const alHead = doc.createElement('div');
      alHead.className = 'ag-panel-head';
      const alTitleWrap = doc.createElement('div');
      alTitleWrap.className = 'ag-panel-title-wrap';
      const alTitle = doc.createElement('span');
      alTitle.id = 'agy-plugin-alert-title';
      alTitle.className = 'ag-panel-title';
      alTitle.textContent = t('host.topbar.pluginAlerts');
      alTitleWrap.appendChild(alTitle);
      const alActions = doc.createElement('div');
      alActions.className = 'ag-panel-actions';
      const alClose = doc.createElement('button');
      alClose.type = 'button';
      alClose.id = 'agy-plugin-alert-close';
      alClose.className = 'ag-icon-btn ag-popover-close-btn';
      alClose.setAttribute('aria-label', t('host.common.close'));
      alClose.setAttribute('title', t('host.common.close'));
      alClose.appendChild(createIconEl('close'));
      alClose.addEventListener('click', () => togglePluginAlertPopover(false));
      alActions.appendChild(alClose);
      alHead.appendChild(alTitleWrap);
      alHead.appendChild(alActions);
      pluginAlertPopoverEl.appendChild(alHead);

      pluginAlertListEl = doc.createElement('div');
      pluginAlertListEl.id = 'agy-plugin-alert-list';
      pluginAlertListEl.className = 'ag-plugin-alert-list';
      pluginAlertPopoverEl.appendChild(pluginAlertListEl);

      const alFoot = doc.createElement('div');
      alFoot.className = 'ag-plugin-alert-footer';
      const alActivateAllBtn = doc.createElement('button');
      alActivateAllBtn.type = 'button';
      alActivateAllBtn.id = 'agy-alert-activate-all-btn';
      alActivateAllBtn.className = 'ag-btn ag-btn-primary';
      alActivateAllBtn.textContent = t('host.topbar.retryAll');
      alActivateAllBtn.addEventListener('click', () => {
        togglePluginAlertPopover(false);
        void activateAllInactiveFromUi();
      });
      const alOpenDiagBtn = doc.createElement('button');
      alOpenDiagBtn.type = 'button';
      alOpenDiagBtn.id = 'agy-alert-open-diag-btn';
      alOpenDiagBtn.className = 'ag-btn';
      alOpenDiagBtn.textContent = t('host.topbar.runDiagnostics');
      alOpenDiagBtn.addEventListener('click', () => {
        togglePluginAlertPopover(false);
        void openSettings({ tab: 'diagnostics' });
      });
      alFoot.appendChild(alActivateAllBtn);
      alFoot.appendChild(alOpenDiagBtn);
      pluginAlertPopoverEl.appendChild(alFoot);
      shadow.appendChild(pluginAlertPopoverEl);

      overflowMenuEl = doc.createElement('section');
      overflowMenuEl.id = 'agy-topbar-overflow-menu';
      overflowMenuEl.className = 'ag-panel ag-overflow-menu';
      setHidden(overflowMenuEl, true);
      attachSheetChrome(overflowMenuEl, () => toggleOverflowMenu(false));
      const ovHead = doc.createElement('div');
      ovHead.className = 'ag-panel-head';
      const ovTitleWrap = doc.createElement('div');
      ovTitleWrap.className = 'ag-panel-title-wrap';
      const ovTitle = doc.createElement('span');
      ovTitle.className = 'ag-panel-title';
      ovTitle.textContent = t('host.topbar.morePluginsTitle');
      overflowTitleEl = ovTitle;
      ovTitleWrap.appendChild(ovTitle);
      const ovActions = doc.createElement('div');
      ovActions.className = 'ag-panel-actions';
      const ovSettings = doc.createElement('button');
      ovSettings.type = 'button';
      ovSettings.className = 'ag-icon-btn ag-popover-settings-btn';
      ovSettings.setAttribute('data-popover-settings', 'host');
      ovSettings.setAttribute('title', t('host.common.settings'));
      ovSettings.setAttribute('aria-label', t('host.common.settings'));
      ovSettings.appendChild(createIconEl('settings'));
      ovSettings.addEventListener('click', () => {
        toggleOverflowMenu(false);
        void openSettings({ tab: 'appearance' });
      });
      const ovClose = doc.createElement('button');
      ovClose.type = 'button';
      ovClose.className = 'ag-icon-btn ag-popover-close-btn';
      ovClose.setAttribute('data-popover-close', '__overflow__');
      ovClose.setAttribute('aria-label', t('host.common.close'));
      ovClose.setAttribute('title', t('host.common.close'));
      ovClose.appendChild(createIconEl('close'));
      ovClose.addEventListener('click', () => toggleOverflowMenu(false));
      ovActions.appendChild(ovSettings);
      ovActions.appendChild(ovClose);
      ovHead.appendChild(ovTitleWrap);
      ovHead.appendChild(ovActions);
      overflowMenuEl.appendChild(ovHead);
      overflowListEl = doc.createElement('div');
      overflowListEl.id = 'agy-topbar-overflow-list';
      overflowListEl.className = 'ag-overflow-list';
      overflowMenuEl.appendChild(overflowListEl);
      shadow.appendChild(overflowMenuEl);

      // 独立居中模态窗降级壳 (760x560)
      modalBackdropEl = doc.createElement('div');
      modalBackdropEl.id = 'agy-settings-modal-backdrop';
      modalBackdropEl.className = 'ag-modal-backdrop';
      setHidden(modalBackdropEl, true);
      modalBackdropEl.addEventListener('click', (ev) => {
        if (!ev || ev.target === modalBackdropEl) {
          closeSettings();
        }
      });

      modalDialogEl = doc.createElement('div');
      modalDialogEl.id = 'agy-settings-modal';
      modalDialogEl.className = 'ag-modal-dialog';
      modalDialogEl.setAttribute('role', 'dialog');
      modalDialogEl.setAttribute('aria-label', 'Agy-Daddy Settings');

      modalSettingsRootEl = doc.createElement('div');
      modalSettingsRootEl.id = 'agy-modal-settings-root';
      modalSettingsRootEl.className = 'agy-settings-view';
      modalDialogEl.appendChild(modalSettingsRootEl);
      modalBackdropEl.appendChild(modalDialogEl);
      shadow.appendChild(modalBackdropEl);

      // 右侧边栏插件入口栏与抽屉面板壳（零入口时自动隐藏）
      rightSidebarRailEl = doc.createElement('nav');
      rightSidebarRailEl.id = 'agy-right-sidebar-rail';
      rightSidebarRailEl.className = 'ag-right-rail';
      rightSidebarRailEl.setAttribute('role', 'navigation');
      rightSidebarRailEl.setAttribute('aria-label', t('host.rightSidebar.railAria'));
      setHidden(rightSidebarRailEl, true);
      shadow.appendChild(rightSidebarRailEl);

      rightSidebarPanelEl = doc.createElement('aside');
      rightSidebarPanelEl.id = 'agy-right-sidebar-panel';
      rightSidebarPanelEl.className = 'ag-right-panel';
      rightSidebarPanelEl.setAttribute('role', 'complementary');
      rightSidebarPanelEl.setAttribute('aria-label', t('host.rightSidebar.panelAria'));
      setHidden(rightSidebarPanelEl, true);

      const rsHead = doc.createElement('div');
      rsHead.className = 'ag-panel-head';
      const rsTitleWrap = doc.createElement('div');
      rsTitleWrap.className = 'ag-panel-title-wrap';
      rightSidebarPanelIconEl = doc.createElement('span');
      rightSidebarPanelIconEl.id = 'agy-right-panel-icon';
      rightSidebarPanelIconEl.className = 'ag-right-panel-icon';
      setHidden(rightSidebarPanelIconEl, true);
      rightSidebarPanelTitleEl = doc.createElement('span');
      rightSidebarPanelTitleEl.id = 'agy-right-panel-title';
      rightSidebarPanelTitleEl.className = 'ag-panel-title';
      rsTitleWrap.appendChild(rightSidebarPanelIconEl);
      rsTitleWrap.appendChild(rightSidebarPanelTitleEl);

      const rsActions = doc.createElement('div');
      rsActions.className = 'ag-panel-actions';
      rightSidebarPanelSettingsBtnEl = doc.createElement('button');
      rightSidebarPanelSettingsBtnEl.type = 'button';
      rightSidebarPanelSettingsBtnEl.id = 'agy-right-panel-settings-btn';
      rightSidebarPanelSettingsBtnEl.className = 'ag-icon-btn ag-popover-settings-btn';
      rightSidebarPanelSettingsBtnEl.setAttribute('title', t('host.common.pluginSettings'));
      rightSidebarPanelSettingsBtnEl.setAttribute('aria-label', t('host.common.pluginSettings'));
      rightSidebarPanelSettingsBtnEl.appendChild(createIconEl('settings'));
      rightSidebarPanelSettingsBtnEl.addEventListener('click', () => {
        const activeRec = activeRightSidebarEntryKey ? state.rightSidebarEntries.get(activeRightSidebarEntryKey) : null;
        const targetPluginId = activeRec?.pluginId && activeRec.pluginId !== '__host__' ? activeRec.pluginId : null;
        closeRightSidebarPanel();
        closeAllPopovers(null);
        void openSettings({ tab: 'plugins', pluginId: targetPluginId });
      });

      const rsCloseBtn = doc.createElement('button');
      rsCloseBtn.type = 'button';
      rsCloseBtn.id = 'agy-right-panel-close-btn';
      rsCloseBtn.className = 'ag-icon-btn ag-popover-close-btn';
      rsCloseBtn.setAttribute('title', t('host.common.close'));
      rsCloseBtn.setAttribute('aria-label', t('host.common.close'));
      rsCloseBtn.appendChild(createIconEl('close'));
      rsCloseBtn.addEventListener('click', () => {
        closeRightSidebarPanel();
      });

      rsActions.appendChild(rightSidebarPanelSettingsBtnEl);
      rsActions.appendChild(rsCloseBtn);
      rsHead.appendChild(rsTitleWrap);
      rsHead.appendChild(rsActions);
      rightSidebarPanelEl.appendChild(rsHead);

      rightSidebarPanelBodyEl = doc.createElement('div');
      rightSidebarPanelBodyEl.id = 'agy-right-sidebar-panel-body';
      rightSidebarPanelBodyEl.className = 'ag-right-panel-body';
      rightSidebarPanelEl.appendChild(rightSidebarPanelBodyEl);
      shadow.appendChild(rightSidebarPanelEl);

      const dockFlow = hostEl.getAttribute?.('data-dock') === 'flow';
      const anchorEl = dockFlow ? queryAnchor('topbar.rightCluster') : null;
      const isInteractive = anchorEl && /^(BUTTON|INPUT|A|SELECT|TEXTAREA)$/i.test(String(anchorEl.tagName || anchorEl.nodeName || ''));
      const mountTarget = (anchorEl && !isInteractive) ? anchorEl : (doc.body || doc.documentElement);
      if (mountTarget && typeof mountTarget.appendChild === 'function') {
        mountTarget.appendChild(hostEl);
      }
      applyThemeVars();
      syncViewportContract();
      startThemeWatchers();
      startNativeLocaleObserver();
      ensureSharedObserver();
      startAuxSidebarWatcher();
      syncAuxSidebarState({ forceRender: false });
      syncNativeSettingsIntegration();
      syncExternalDialogLayering();
      return shadow;
    }

    function applyThemeVars(accent = null) {
      const themeEngine = getThemeEngine();
      const prefersLight = themeEngine?.detectHostPrefersLight ? themeEngine.detectHostPrefersLight(doc, win) : false;
      const effectiveModeFallback = state.themeMode === 'light' ? 'light' : (state.themeMode === 'dark' ? 'dark' : (prefersLight ? 'light' : 'dark'));
      const defaultAccent = effectiveModeFallback === 'light' ? '#18181b' : '#e4e4e7';
      let resolved = { accent: accent || defaultAccent, effectiveMode: effectiveModeFallback, heatPreset: 'system' };
      const applyOpts = {
        window: win,
        themeMode: state.themeMode || 'auto',
        heatPreset: 'system',
        customColors: {
          ...(state.customColors || {}),
          ...(accent && accent !== DEFAULT_ACCENT ? { tokenAccent: accent } : {})
        }
      };
      if (themeEngine && typeof themeEngine.applyThemeVariables === 'function') {
        resolved = themeEngine.applyThemeVariables(doc, hostEl, applyOpts);
        if (nativeState.mountHostEl) {
          themeEngine.applyThemeVariables(doc, nativeState.mountHostEl, applyOpts);
        }
        if (safeModePillHostEl) {
          themeEngine.applyThemeVariables(doc, safeModePillHostEl, applyOpts);
        }
        for (const spRec of state.settingsPageInjections.values()) {
          if (spRec?.hostEl) {
            themeEngine.applyThemeVariables(doc, spRec.hostEl, applyOpts);
          }
        }
      } else {
        if (doc?.documentElement?.style?.setProperty) {
          doc.documentElement.style.setProperty('--ag-effective-accent', resolved.accent);
        }
        const spHosts = Array.from(state.settingsPageInjections.values()).map((r) => r?.hostEl).filter(Boolean);
        for (const target of [hostEl, nativeState.mountHostEl, safeModePillHostEl, ...spHosts]) {
          if (target?.style?.setProperty) {
            target.style.setProperty('--ag-custom-token-accent', resolved.accent);
            target.setAttribute?.('data-theme', effectiveModeFallback);
          }
        }
      }
      const nextSticky = {
        value: {
          themeMode: state.themeMode,
          heatPreset: resolved.heatPreset,
          effectiveMode: resolved.effectiveMode,
          accent: resolved.accent
        },
        version: (state.stickyState.get('state:host.theme@1')?.version || 0) + 1
      };
      state.stickyState.set('state:host.theme@1', nextSticky);
      notifyStateSubscribers('state:host.theme@1', nextSticky.value, nextSticky.version, false);
      return resolved;
    }

    function applyThemeToHostElement(targetEl) {
      if (!targetEl) return;
      const themeEngine = getThemeEngine();
      const prefersLight = themeEngine?.detectHostPrefersLight ? themeEngine.detectHostPrefersLight(doc, win) : false;
      const effectiveModeFallback = state.themeMode === 'light' ? 'light' : (state.themeMode === 'dark' ? 'dark' : (prefersLight ? 'light' : 'dark'));
      const defaultAccent = effectiveModeFallback === 'light' ? '#18181b' : '#e4e4e7';
      const applyOpts = {
        window: win,
        themeMode: state.themeMode || 'auto',
        heatPreset: 'system',
        customColors: { ...(state.customColors || {}) }
      };
      if (themeEngine && typeof themeEngine.applyThemeVariables === 'function') {
        themeEngine.applyThemeVariables(doc, targetEl, applyOpts);
      } else if (targetEl.style?.setProperty) {
        targetEl.style.setProperty('--ag-custom-token-accent', defaultAccent);
        targetEl.setAttribute?.('data-theme', effectiveModeFallback);
      }
    }

    function syncTopbarEntryVisibility() {
      if (settingsBtnEl) {
        setHidden(settingsBtnEl, state.hostSettings.showTopbarEntry === false);
      }
    }

    // 宿主设置持久化（外观、5套色板、顶栏 Pin/顺序、maxVisibleUnits、入口显示与原生设置注入）
    async function persistHostSettings(patch = {}) {
      if (!isPlainObject(patch)) return { ok: false };
      if (patch.themeMode !== undefined) {
        state.themeMode = patch.themeMode;
        state.hostSettings.themeMode = patch.themeMode;
      }
      if (patch.heatPreset !== undefined) {
        state.heatPreset = patch.heatPreset;
        state.hostSettings.heatPreset = patch.heatPreset;
      }
      if (isPlainObject(patch.customColors)) {
        state.customColors = { ...patch.customColors };
        state.hostSettings.customColors = { ...patch.customColors };
      }
      if (isPlainObject(patch.topbarPins)) {
        const mergedPins = { ...(state.hostSettings.topbarPins || {}) };
        for (const [k, v] of Object.entries(patch.topbarPins)) {
          if (v === null || v === undefined) delete mergedPins[k];
          else mergedPins[k] = Boolean(v);
        }
        state.hostSettings.topbarPins = mergedPins;
      }
      if (Array.isArray(patch.topbarOrder)) {
        state.hostSettings.topbarOrder = [...patch.topbarOrder];
      }
      if (patch.maxVisibleUnits !== undefined) {
        const n = Math.max(1, Math.floor(Number(patch.maxVisibleUnits) || 6));
        state.hostSettings.maxVisibleUnits = n;
      }
      if (patch.showTopbarEntry !== undefined) {
        state.hostSettings.showTopbarEntry = Boolean(patch.showTopbarEntry);
      }
      if (patch.injectNativeSettings !== undefined) {
        state.hostSettings.injectNativeSettings = Boolean(patch.injectNativeSettings);
      }
      if (patch.enableNativeI18n !== undefined) {
        state.hostSettings.enableNativeI18n = Boolean(patch.enableNativeI18n);
      }
      if (patch.autoSyncNativeOnInstall !== undefined) {
        state.hostSettings.autoSyncNativeOnInstall = Boolean(patch.autoSyncNativeOnInstall);
      }
      if (patch.hideTrayIcon !== undefined) {
        state.hostSettings.hideTrayIcon = Boolean(patch.hideTrayIcon);
      }
      if (VALID_UPDATE_CHANNELS.has(patch.updateChannel)) {
        state.hostSettings.updateChannel = patch.updateChannel;
      }
      if (VALID_AUTO_UPDATE_MODES.has(patch.autoUpdateMode)) {
        state.hostSettings.autoUpdateMode = patch.autoUpdateMode;
      }
      if (VALID_UPDATE_INTERVALS.has(patch.updateCheckInterval)) {
        state.hostSettings.updateCheckInterval = patch.updateCheckInterval;
      }
      if (VALID_UPDATE_SOURCES.has(patch.updateSourcePreference)) {
        state.hostSettings.updateSourcePreference = patch.updateSourcePreference;
      }
      if (patch.npmRegistryUrl !== undefined && isValidHttpUrlOrEmpty(patch.npmRegistryUrl)) {
        state.hostSettings.npmRegistryUrl = normalizeNpmRegistryUrlInput(patch.npmRegistryUrl);
      }
      if (patch.targetAppPath !== undefined) {
        const rawTarget = patch.targetAppPath === null ? '' : String(patch.targetAppPath);
        if (rawTarget.includes('\0')) {
          return { ok: false, error: t('host.targetApp.nullByteError') };
        }
        const trimmedTarget = rawTarget.trim();
        if (!hasBridgeAvailable()) {
          state.hostSettings.targetAppPath = trimmedTarget;
          state.hostSettings.targetAppPathEffective = trimmedTarget;
          state.hostSettings.targetAppPathSource = trimmedTarget ? 'settings' : 'auto';
        }
      }
      if (typeof patch.githubToken === 'string') {
        const hasTok = Boolean(patch.githubToken.trim());
        if (hasTok) {
          state.hostSettings.githubTokenConfigured = true;
          state.hostSettings.githubTokenSource = 'settings';
        } else if (state.hostSettings.githubTokenSource === 'settings') {
          state.hostSettings.githubTokenConfigured = false;
          state.hostSettings.githubTokenSource = 'none';
        }
      }

      if (!hasBridgeAvailable()) {
        return { ok: true, localOnly: true, values: getHostSettingsSnapshot() };
      }
      try {
        const res = await hostBridgePost('/host/host-settings', {
          action: 'save',
          values: patch
        });
        if (isPlainObject(res?.values)) {
          if (res.values.githubTokenConfigured !== undefined) {
            state.hostSettings.githubTokenConfigured = Boolean(res.values.githubTokenConfigured);
          }
          if (typeof res.values.githubTokenSource === 'string') {
            state.hostSettings.githubTokenSource = res.values.githubTokenSource;
          }
          if (typeof res.values.targetAppPath === 'string') {
            state.hostSettings.targetAppPath = res.values.targetAppPath;
          }
        }
        if (isPlainObject(res?.targetAppResolution)) {
          if (['cli', 'env', 'settings', 'auto'].includes(res.targetAppResolution.source)) {
            state.hostSettings.targetAppPathSource = res.targetAppResolution.source;
          }
          if (typeof res.targetAppResolution.targetAppPath === 'string') {
            state.hostSettings.targetAppPathEffective = res.targetAppResolution.targetAppPath;
          } else if (typeof res.targetAppResolution.autoDetectedPath === 'string') {
            state.hostSettings.targetAppPathEffective = res.targetAppResolution.autoDetectedPath;
          }
        }
        return res;
      } catch (err) {
        return { ok: false, error: err?.message || String(err) };
      }
    }

    function getHostSettingsSnapshot() {
      return {
        themeMode: state.hostSettings.themeMode,
        heatPreset: state.hostSettings.heatPreset,
        customColors: { ...(state.hostSettings.customColors || {}) },
        topbarPins: { ...(state.hostSettings.topbarPins || {}) },
        topbarOrder: [...(state.hostSettings.topbarOrder || [])],
        maxVisibleUnits: state.hostSettings.maxVisibleUnits,
        showTopbarEntry: state.hostSettings.showTopbarEntry !== false,
        injectNativeSettings: state.hostSettings.injectNativeSettings !== false,
        enableNativeI18n: state.hostSettings.enableNativeI18n !== false,
        autoSyncNativeOnInstall: state.hostSettings.autoSyncNativeOnInstall !== false,
        hideTrayIcon: state.hostSettings.hideTrayIcon === true,
        updateChannel: state.hostSettings.updateChannel || DEFAULT_HOST_SETTINGS.updateChannel,
        autoUpdateMode: state.hostSettings.autoUpdateMode || DEFAULT_HOST_SETTINGS.autoUpdateMode,
        updateCheckInterval: state.hostSettings.updateCheckInterval || DEFAULT_HOST_SETTINGS.updateCheckInterval,
        updateSourcePreference: state.hostSettings.updateSourcePreference || DEFAULT_HOST_SETTINGS.updateSourcePreference,
        npmRegistryUrl: state.hostSettings.npmRegistryUrl || '',
        targetAppPath: state.hostSettings.targetAppPath || '',
        targetAppPathEffective: state.hostSettings.targetAppPathEffective || '',
        targetAppPathSource: state.hostSettings.targetAppPathSource || 'auto',
        githubTokenConfigured: Boolean(state.hostSettings.githubTokenConfigured),
        githubTokenSource: state.hostSettings.githubTokenSource || 'none'
      };
    }

    // 顶栏 Pin / 顺序 / 溢出治理
    function isUnitPinned(pluginId, unitId) {
      const pins = state.hostSettings.topbarPins || {};
      const key = `${pluginId}:${unitId}`;
      if (typeof pins[key] === 'boolean') return pins[key];
      if (typeof pins[pluginId] === 'boolean') return pins[pluginId];
      return true;
    }

    function isPluginPinned(pluginId) {
      const pins = state.hostSettings.topbarPins || {};
      if (typeof pins[pluginId] === 'boolean') return pins[pluginId];
      const unitEntries = Array.from(state.units.values()).filter((u) => u.pluginId === pluginId);
      if (unitEntries.length > 0) {
        return unitEntries.some((u) => isUnitPinned(u.pluginId, u.id));
      }
      return true;
    }

    function setPluginPinned(pluginId, pinned) {
      const prevPins = state.hostSettings.topbarPins || {};
      const nextPins = { ...prevPins };
      const pinPatch = { [pluginId]: Boolean(pinned) };
      nextPins[pluginId] = Boolean(pinned);
      for (const k of Object.keys(prevPins)) {
        if (k.startsWith(`${pluginId}:`)) {
          delete nextPins[k];
          pinPatch[k] = null;
        }
      }
      for (const u of state.units.values()) {
        if (u.pluginId === pluginId) {
          delete nextPins[u.key];
          pinPatch[u.key] = null;
        }
      }
      state.hostSettings.topbarPins = nextPins;
      renderUnits();
      void persistHostSettings({ topbarPins: pinPatch });
      renderSettingsBody();
    }

    function setUnitPinned(unitKey, pinned) {
      const nextPins = { ...(state.hostSettings.topbarPins || {}) };
      nextPins[unitKey] = Boolean(pinned);
      state.hostSettings.topbarPins = nextPins;
      renderUnits();
      void persistHostSettings({ topbarPins: { [unitKey]: Boolean(pinned) } });
      renderSettingsBody();
    }

    function getUnitSortRank(unit) {
      const orderList = state.hostSettings.topbarOrder || [];
      const exactIdx = orderList.indexOf(unit.key);
      if (exactIdx >= 0) return exactIdx;
      const pluginIdx = orderList.indexOf(unit.pluginId);
      if (pluginIdx >= 0) return pluginIdx + 0.5;
      return orderList.length + 1000 + (Number.isFinite(Number(unit.order)) ? Number(unit.order) : 50);
    }

    function getPluginDisplayName(pluginId, explicitDisplayName = '') {
      const id = String(pluginId || '').trim();
      const explicit = explicitDisplayName ? pickLocaleText(explicitDisplayName, '') : '';
      if (explicit && explicit !== id) return explicit;
      if (id) {
        const fromManage = state.managePlugins.find((p) => p && p.id === id);
        const fromManageName = fromManage?.displayName ? pickLocaleText(fromManage.displayName, '') : '';
        if (fromManageName && fromManageName !== id) return fromManageName;
        const meta = state.pluginMeta.get(id);
        const fromMeta = meta?.displayName ? pickLocaleText(meta.displayName, '') : '';
        if (fromMeta && fromMeta !== id) return fromMeta;
        const fromCatalog = (state.manageCatalog || []).find((p) => p && p.id === id);
        const fromCatalogName = fromCatalog?.displayName ? pickLocaleText(fromCatalog.displayName, '') : '';
        if (fromCatalogName && fromCatalogName !== id) return fromCatalogName;
        return fromManageName || fromMeta || fromCatalogName || explicit || id;
      }
      return explicit;
    }

    function getUnitPluginDisplayName(unit) {
      if (!unit) return '';
      return getPluginDisplayName(unit.pluginId) || String(unit.id || '');
    }

    function getOrderedUnits() {
      return Array.from(state.units.values()).sort((a, b) => {
        const ra = getUnitSortRank(a);
        const rb = getUnitSortRank(b);
        if (ra !== rb) return ra - rb;
        return a.key.localeCompare(b.key);
      });
    }

    function reorderTopbarUnits(fromIdx, toIdx) {
      const ordered = getOrderedUnits().map((u) => u.key);
      const nextOrder = reorderArray(ordered, fromIdx, toIdx);
      if (!nextOrder) return;
      state.hostSettings.topbarOrder = nextOrder;
      renderUnits();
      void persistHostSettings({ topbarOrder: nextOrder });
      renderSettingsBody();
    }

    function stopDragAutoScroll() {
      const drag = state.dragReorder;
      if (drag?.autoScrollRaf && typeof win?.cancelAnimationFrame === 'function') {
        try { win.cancelAnimationFrame(drag.autoScrollRaf); } catch {}
      }
      if (drag) {
        drag.autoScrollRaf = 0;
        drag.autoScrollEl = null;
        drag.autoScrollSpeed = 0;
      }
    }

    function clearContainerDropIndicators(containerEl, exceptEl = null) {
      if (!containerEl?.querySelectorAll) return;
      const items = containerEl.querySelectorAll('[data-drag-item="true"]');
      for (const el of items) {
        if (el !== exceptEl) {
          el.removeAttribute('data-drop-position');
        }
      }
    }

    function resetDragReorderState() {
      stopDragAutoScroll();
      const prevContainer = state.dragReorder?.containerEl;
      if (prevContainer) {
        prevContainer.removeAttribute?.('data-drag-active');
        if (typeof prevContainer.querySelectorAll === 'function') {
          for (const el of prevContainer.querySelectorAll('[data-drag-item="true"]')) {
            el.removeAttribute('data-dragging');
            el.removeAttribute('data-drop-position');
          }
        }
      }
      state.dragReorder = {
        listKey: null,
        fromIdx: -1,
        containerEl: null,
        autoScrollRaf: 0,
        autoScrollEl: null,
        autoScrollSpeed: 0
      };
    }

    function findScrollableAncestor(el) {
      let cur = el;
      while (cur) {
        if (typeof cur.className === 'string' && cur.className.split(/\s+/).includes('agy-settings-view')) {
          return cur;
        }
        const sh = Number(cur.scrollHeight);
        const ch = Number(cur.clientHeight);
        if (Number.isFinite(sh) && Number.isFinite(ch) && sh > ch + 2) {
          return cur;
        }
        cur = cur.parentElement || null;
      }
      return null;
    }

    function updateDragAutoScroll(itemEl, clientY) {
      if (typeof clientY !== 'number' || !Number.isFinite(clientY)) {
        stopDragAutoScroll();
        return;
      }
      const scrollEl = findScrollableAncestor(itemEl);
      if (!scrollEl || typeof scrollEl.getBoundingClientRect !== 'function') {
        stopDragAutoScroll();
        return;
      }
      const rect = scrollEl.getBoundingClientRect();
      if (!rect || !Number.isFinite(rect.top) || !Number.isFinite(rect.bottom) || rect.bottom <= rect.top) {
        stopDragAutoScroll();
        return;
      }
      const edgePx = 48;
      let speed = 0;
      if (clientY < rect.top + edgePx) {
        const ratio = Math.min(1, Math.max(0, (rect.top + edgePx - clientY) / edgePx));
        speed = -Math.round(4 + ratio * 10);
      } else if (clientY > rect.bottom - edgePx) {
        const ratio = Math.min(1, Math.max(0, (clientY - (rect.bottom - edgePx)) / edgePx));
        speed = Math.round(4 + ratio * 10);
      }
      if (!speed) {
        stopDragAutoScroll();
        return;
      }
      const drag = state.dragReorder;
      drag.autoScrollEl = scrollEl;
      drag.autoScrollSpeed = speed;
      if (!drag.autoScrollRaf && typeof win?.requestAnimationFrame === 'function') {
        const step = () => {
          const cur = state.dragReorder;
          if (!cur || cur.fromIdx < 0 || !cur.autoScrollEl || !cur.autoScrollSpeed) {
            stopDragAutoScroll();
            return;
          }
          cur.autoScrollEl.scrollTop = (Number(cur.autoScrollEl.scrollTop) || 0) + cur.autoScrollSpeed;
          cur.autoScrollRaf = win.requestAnimationFrame(step);
        };
        drag.autoScrollRaf = win.requestAnimationFrame(step);
      }
    }

    function resolveDropPosition(itemEl, e, fromIdx, targetIdx) {
      if (typeof e?.clientY === 'number' && typeof itemEl?.getBoundingClientRect === 'function') {
        const rect = itemEl.getBoundingClientRect();
        if (rect && Number.isFinite(rect.top) && Number.isFinite(rect.height) && rect.height > 0) {
          return e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
        }
      }
      return fromIdx > targetIdx ? 'before' : 'after';
    }

    function captureFlipSnapshot(containerEl, listKey, fromIdx, toIdx, focusNewIdx = null) {
      const rectsByOldIdx = new Map();
      if (containerEl?.querySelectorAll) {
        for (const el of containerEl.querySelectorAll('[data-drag-item="true"]')) {
          const idx = Number(el.getAttribute('data-drag-index'));
          if (Number.isInteger(idx) && typeof el.getBoundingClientRect === 'function') {
            const rect = el.getBoundingClientRect();
            if (rect && Number.isFinite(rect.top)) {
              rectsByOldIdx.set(idx, rect.top);
            }
          }
        }
      }
      state.pendingFlipReorder = {
        listKey,
        rectsByOldIdx,
        fromIdx,
        toIdx,
        focusNewIdx,
        ts: Date.now()
      };
    }

    function applyPendingFlipAndFocus(containerEl, listKey) {
      const pending = state.pendingFlipReorder;
      if (!pending || pending.listKey !== listKey) return;
      state.pendingFlipReorder = null;
      if (Date.now() - pending.ts > 800) return;

      const items = containerEl?.querySelectorAll ? containerEl.querySelectorAll('[data-drag-item="true"]') : [];
      if (pending.focusNewIdx !== null && Number.isInteger(pending.focusNewIdx)) {
        const focusTarget = Array.from(items).find((el) => Number(el.getAttribute('data-drag-index')) === pending.focusNewIdx);
        const handleEl = focusTarget?.querySelector?.('.ag-drag-handle');
        handleEl?.focus?.();
      }

      let reducedMotion = false;
      try {
        reducedMotion = Boolean(win?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
      } catch {}
      if (reducedMotion || typeof win?.requestAnimationFrame !== 'function' || pending.rectsByOldIdx.size === 0) {
        return;
      }

      const { fromIdx, toIdx, rectsByOldIdx } = pending;
      const movedEls = [];
      for (const el of items) {
        const newIdx = Number(el.getAttribute('data-drag-index'));
        if (!Number.isInteger(newIdx) || typeof el.getBoundingClientRect !== 'function') continue;
        let oldIdx = newIdx;
        if (newIdx === toIdx) {
          oldIdx = fromIdx;
        } else if (fromIdx < toIdx && newIdx >= fromIdx && newIdx < toIdx) {
          oldIdx = newIdx + 1;
        } else if (fromIdx > toIdx && newIdx > toIdx && newIdx <= fromIdx) {
          oldIdx = newIdx - 1;
        }
        const oldTop = rectsByOldIdx.get(oldIdx);
        const newRect = el.getBoundingClientRect();
        if (!Number.isFinite(oldTop) || !newRect || !Number.isFinite(newRect.top)) continue;
        const deltaY = oldTop - newRect.top;
        if (Math.abs(deltaY) < 1) continue;
        el.style?.setProperty?.('transition', 'none');
        el.style?.setProperty?.('transform', `translateY(${deltaY}px)`);
        movedEls.push(el);
      }

      if (movedEls.length === 0) return;
      win.requestAnimationFrame(() => {
        for (const el of movedEls) {
          try { void el.offsetHeight; } catch {}
          el.style?.setProperty?.('transition', 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)');
          el.style?.setProperty?.('transform', '');
        }
        const cleanup = () => {
          for (const el of movedEls) {
            el.style?.removeProperty?.('transition');
            el.style?.removeProperty?.('transform');
          }
        };
        if (typeof setTimeout === 'function') {
          const tid = setTimeout(() => {
            hostRetryTimers.delete(tid);
            cleanup();
          }, 230);
          hostRetryTimers.add(tid);
        } else {
          cleanup();
        }
      });
    }

    function attachSortableContainer(containerEl, opts = {}) {
      if (!containerEl) return;
      const { listKey, itemCount = 0, disabled = false, onReorder } = opts;
      const isDisabled = Boolean(disabled || itemCount <= 1);
      containerEl.setAttribute('data-drag-container', listKey);
      if (isDisabled) {
        containerEl.setAttribute('data-drag-disabled', 'true');
        return;
      }
      containerEl.removeAttribute('data-drag-disabled');

      const findClosestItemByClientY = (clientY) => {
        if (typeof clientY !== 'number' || !containerEl.querySelectorAll) return null;
        const items = Array.from(containerEl.querySelectorAll('[data-drag-item="true"]'));
        let best = null;
        let bestDist = Infinity;
        for (const el of items) {
          if (typeof el.getBoundingClientRect !== 'function') continue;
          const rect = el.getBoundingClientRect();
          if (!rect || !Number.isFinite(rect.top) || !Number.isFinite(rect.height)) continue;
          const mid = rect.top + rect.height / 2;
          const dist = Math.abs(clientY - mid);
          if (dist < bestDist) {
            bestDist = dist;
            best = el;
          }
        }
        return best;
      };

      containerEl.addEventListener('dragover', (e) => {
        const cur = state.dragReorder;
        if (!cur || cur.listKey !== listKey || cur.fromIdx < 0) return;
        e?.preventDefault?.();
        try {
          if (e?.dataTransfer) e.dataTransfer.dropEffect = 'move';
        } catch {}
        updateDragAutoScroll(containerEl, e?.clientY);
        if (e?.target === containerEl) {
          const nearest = findClosestItemByClientY(e?.clientY);
          if (nearest) {
            const targetIdx = Number(nearest.getAttribute('data-drag-index'));
            if (Number.isInteger(targetIdx) && targetIdx !== cur.fromIdx) {
              const pos = resolveDropPosition(nearest, e, cur.fromIdx, targetIdx);
              clearContainerDropIndicators(containerEl, nearest);
              nearest.setAttribute('data-drop-position', pos);
            } else {
              clearContainerDropIndicators(containerEl);
            }
          }
        }
      });

      containerEl.addEventListener('drop', (e) => {
        const cur = state.dragReorder;
        if (!cur || cur.listKey !== listKey || cur.fromIdx < 0) return;
        if (e?.target !== containerEl) return;
        e?.preventDefault?.();
        const nearest = findClosestItemByClientY(e?.clientY);
        const fromIdx = cur.fromIdx;
        if (!nearest) {
          resetDragReorderState();
          return;
        }
        const targetIdx = Number(nearest.getAttribute('data-drag-index'));
        const pos = nearest.getAttribute('data-drop-position') || resolveDropPosition(nearest, e, fromIdx, targetIdx);
        resetDragReorderState();
        const nextIdx = computeReorderTargetIndex(itemCount, fromIdx, targetIdx, pos);
        if (nextIdx >= 0 && typeof onReorder === 'function') {
          captureFlipSnapshot(containerEl, listKey, fromIdx, nextIdx, null);
          onReorder(fromIdx, nextIdx);
        }
      });
    }

    function attachSortableItem(opts = {}) {
      const {
        containerEl,
        itemEl,
        listKey,
        index,
        itemCount = 0,
        disabled = false,
        disabledReason = '',
        itemLabel = '',
        onReorder
      } = opts;
      if (!itemEl || !doc?.createElement) return;

      const isDisabled = Boolean(disabled || itemCount <= 1);
      const handle = doc.createElement('span');
      handle.className = 'ag-drag-handle';
      handle.setAttribute('data-drag-handle', `${listKey}:${index}`);
      handle.appendChild(createIconEl('grip'));

      if (itemEl.firstChild && typeof itemEl.insertBefore === 'function') {
        itemEl.insertBefore(handle, itemEl.firstChild);
      } else {
        itemEl.appendChild(handle);
      }

      if (isDisabled) {
        itemEl.draggable = false;
        itemEl.setAttribute('draggable', 'false');
        itemEl.setAttribute('data-drag-disabled', 'true');
        handle.setAttribute('aria-disabled', 'true');
        handle.setAttribute('tabindex', '-1');
        handle.setAttribute('title', disabledReason || t('host.drag.singleItem'));
        return;
      }

      const displayLbl = itemLabel ? String(itemLabel) : t('host.drag.itemFallback', { index: index + 1 });
      handle.setAttribute('role', 'button');
      handle.setAttribute('tabindex', '0');
      handle.setAttribute('aria-roledescription', t('host.drag.roleDesc'));
      handle.setAttribute('aria-label', t('host.drag.ariaLabel', { label: displayLbl, index: index + 1, total: itemCount }));
      handle.setAttribute('title', t('host.drag.title'));

      handle.addEventListener('keydown', (e) => {
        const key = e?.key;
        if (key !== 'ArrowUp' && key !== 'ArrowDown') return;
        e?.preventDefault?.();
        e?.stopPropagation?.();
        const delta = key === 'ArrowUp' ? -1 : 1;
        const nextIdx = index + delta;
        if (nextIdx < 0 || nextIdx >= itemCount) return;
        captureFlipSnapshot(containerEl, listKey, index, nextIdx, nextIdx);
        if (typeof onReorder === 'function') {
          onReorder(index, nextIdx);
        }
      });

      itemEl.draggable = true;
      itemEl.setAttribute('draggable', 'true');
      itemEl.setAttribute('data-drag-item', 'true');
      itemEl.setAttribute('data-drag-list', listKey);
      itemEl.setAttribute('data-drag-index', String(index));

      let blockNextDragFromInteractive = false;
      const markInteractivePointerDown = (e) => {
        const tgt = e?.target;
        if (!tgt || tgt === handle || (typeof handle.contains === 'function' && handle.contains(tgt))) {
          blockNextDragFromInteractive = false;
          return;
        }
        const hitInteractive = typeof tgt.closest === 'function'
          ? Boolean(tgt.closest('input, select, textarea, button, a, label'))
          : false;
        blockNextDragFromInteractive = hitInteractive;
      };
      const clearInteractivePointer = () => {
        blockNextDragFromInteractive = false;
      };
      itemEl.addEventListener('pointerdown', markInteractivePointerDown);
      itemEl.addEventListener('mousedown', markInteractivePointerDown);
      itemEl.addEventListener('pointerup', clearInteractivePointer);
      itemEl.addEventListener('mouseup', clearInteractivePointer);

      itemEl.addEventListener('dragstart', (e) => {
        if (blockNextDragFromInteractive) {
          blockNextDragFromInteractive = false;
          e?.preventDefault?.();
          return;
        }
        state.dragReorder = {
          listKey,
          fromIdx: index,
          containerEl,
          autoScrollRaf: 0,
          autoScrollEl: null,
          autoScrollSpeed: 0
        };
        containerEl?.setAttribute?.('data-drag-active', 'true');
        itemEl.setAttribute('data-dragging', 'true');
        try {
          if (e?.dataTransfer) {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData?.('text/plain', String(index));
          }
        } catch {}
      });

      itemEl.addEventListener('dragover', (e) => {
        const cur = state.dragReorder;
        if (!cur || cur.listKey !== listKey || cur.fromIdx < 0) return;
        updateDragAutoScroll(itemEl, e?.clientY);
        if (cur.fromIdx === index) {
          clearContainerDropIndicators(containerEl);
          return;
        }
        e?.preventDefault?.();
        try {
          if (e?.dataTransfer) e.dataTransfer.dropEffect = 'move';
        } catch {}
        const pos = resolveDropPosition(itemEl, e, cur.fromIdx, index);
        clearContainerDropIndicators(containerEl, itemEl);
        itemEl.setAttribute('data-drop-position', pos);
      });

      itemEl.addEventListener('dragleave', (e) => {
        const rel = e?.relatedTarget;
        if (rel && typeof itemEl.contains === 'function' && itemEl.contains(rel)) return;
        itemEl.removeAttribute('data-drop-position');
      });

      itemEl.addEventListener('drop', (e) => {
        e?.preventDefault?.();
        e?.stopPropagation?.();
        const cur = state.dragReorder;
        if (!cur || cur.listKey !== listKey) {
          return;
        }
        let fromIdx = cur.fromIdx;
        if (fromIdx < 0 && e?.dataTransfer?.getData) {
          const parsed = Number(e.dataTransfer.getData('text/plain'));
          if (Number.isInteger(parsed)) fromIdx = parsed;
        }
        const pos = itemEl.getAttribute('data-drop-position') || resolveDropPosition(itemEl, e, fromIdx, index);
        resetDragReorderState();

        const nextIdx = computeReorderTargetIndex(itemCount, fromIdx, index, pos);
        if (nextIdx >= 0 && typeof onReorder === 'function') {
          captureFlipSnapshot(containerEl, listKey, fromIdx, nextIdx, null);
          onReorder(fromIdx, nextIdx);
        }
      });

      itemEl.addEventListener('dragend', () => {
        blockNextDragFromInteractive = false;
        resetDragReorderState();
      });
    }

    function ensureBrowserOccluderEl() {
      if (!doc?.createElement) return null;
      if (browserOccluderEl && browserOccluderEl.parentElement) return browserOccluderEl;
      const existing = doc.getElementById ? doc.getElementById('agy-popover-browser-occluder') : null;
      if (existing && existing.remove) existing.remove();
      const el = doc.createElement('div');
      el.id = 'agy-popover-browser-occluder';
      el.setAttribute('data-browser-occluder', 'true');
      el.setAttribute('aria-hidden', 'true');
      setHidden(el, true);
      const mountTarget = doc.body || doc.documentElement;
      if (mountTarget?.appendChild) {
        mountTarget.appendChild(el);
      }
      browserOccluderEl = el;
      return el;
    }

    function getActiveElevatedPanelEl() {
      if (state.settingsMode === 'modal' && modalBackdropEl && !modalBackdropEl.hidden) {
        return { el: modalBackdropEl, fullViewport: true };
      }
      if (overflowMenuEl && !overflowMenuEl.hidden) {
        return { el: overflowMenuEl, fullViewport: false };
      }
      if (pluginAlertPopoverEl && !pluginAlertPopoverEl.hidden) {
        return { el: pluginAlertPopoverEl, fullViewport: false };
      }
      for (const p of state.popovers.values()) {
        if (p?.node && !p.node.hidden) {
          return { el: p.node, fullViewport: false };
        }
      }
      if (rightSidebarPanelEl && !rightSidebarPanelEl.hidden) {
        return { el: rightSidebarPanelEl, fullViewport: false };
      }
      return null;
    }

    function hasExternalDialogOpen() {
      if (!doc?.querySelectorAll) return false;
      let dialogs = [];
      try {
        dialogs = Array.from(doc.querySelectorAll('[role="dialog"], [role="alertdialog"]'));
      } catch {
        return false;
      }
      for (const d of dialogs) {
        if (!d || isHostOwnedElement(d)) continue;
        if (d.hidden || d.getAttribute?.('aria-hidden') === 'true') continue;
        if (d.closest?.('[hidden], [aria-hidden="true"]')) continue;
        if (typeof win?.getComputedStyle === 'function') {
          try {
            const cs = win.getComputedStyle(d);
            if (cs?.display === 'none' || cs?.visibility === 'hidden' || cs?.opacity === '0') continue;
          } catch {}
        }
        return true;
      }
      return false;
    }

    function applyBrowserOccluderRect(occluder, active) {
      if (!occluder?.style?.setProperty || !active) return;
      if (active.fullViewport) {
        occluder.style.setProperty('top', '0px');
        occluder.style.setProperty('left', '0px');
        occluder.style.setProperty('width', '100vw');
        occluder.style.setProperty('height', '100vh');
        return;
      }
      const panelEl = active.el;
      const rect = panelEl?.getBoundingClientRect ? panelEl.getBoundingClientRect() : null;
      if (rect && rect.width >= 2 && rect.height >= 2) {
        occluder.style.setProperty('top', `${Math.round(rect.top)}px`);
        occluder.style.setProperty('left', `${Math.round(rect.left)}px`);
        occluder.style.setProperty('width', `${Math.round(rect.width)}px`);
        occluder.style.setProperty('height', `${Math.round(rect.height)}px`);
        return;
      }
      const vw = Number(win?.innerWidth || doc?.documentElement?.clientWidth || 1280);
      if (vw > 0 && vw <= COMPACT_VIEWPORT_MAX_WIDTH_PX) {
        occluder.style.setProperty('top', `${Math.round(parseFloat(panelEl?.style?.getPropertyValue?.('top') || '') || 40)}px`);
        occluder.style.setProperty('left', '8px');
        occluder.style.setProperty('width', `${Math.max(120, Math.round(vw - 16))}px`);
        occluder.style.setProperty('height', `${Math.round(Number(panelEl?.offsetHeight) > 0 ? Number(panelEl.offsetHeight) : 420)}px`);
        return;
      }
      const rawTop = parseFloat(panelEl?.style?.getPropertyValue?.('top') || '');
      const rawRight = parseFloat(panelEl?.style?.getPropertyValue?.('right') || '');
      const width = Number(panelEl?.offsetWidth) > 0 ? Number(panelEl.offsetWidth) : Math.min(408, Math.max(240, vw - 24));
      const height = Number(panelEl?.offsetHeight) > 0 ? Number(panelEl.offsetHeight) : 420;
      const top = Number.isFinite(rawTop) ? rawTop : 40;
      const right = Number.isFinite(rawRight) ? rawRight : 16;
      const left = Math.max(8, Math.round(vw - right - width));
      occluder.style.setProperty('top', `${Math.round(top)}px`);
      occluder.style.setProperty('left', `${left}px`);
      occluder.style.setProperty('width', `${Math.round(width)}px`);
      occluder.style.setProperty('height', `${Math.round(height)}px`);
    }

    function syncBrowserOccluder(scheduleRaf = true) {
      const active = state.disposed ? null : getActiveElevatedPanelEl();
      const wcv = win?.electronNative?.wcvBrowser;
      if (!active) {
        if (browserOccluderEl) {
          setHidden(browserOccluderEl, true);
        }
        if (occluderResizeObserver) {
          try { occluderResizeObserver.disconnect(); } catch {}
          occluderObservedEl = null;
        }
        if (portalOverlayClaimed) {
          portalOverlayClaimed = false;
          if (!hasExternalDialogOpen() && typeof wcv?.setPortalOverlayOpen === 'function') {
            try {
              Promise.resolve(wcv.setPortalOverlayOpen(false)).catch(() => {});
            } catch {}
          }
        }
        return;
      }

      const occluder = ensureBrowserOccluderEl();
      if (occluder) {
        applyBrowserOccluderRect(occluder, active);
        setHidden(occluder, false);
      }

      if (!active.fullViewport && typeof ResizeObserver === 'function' && active.el) {
        if (!occluderResizeObserver) {
          occluderResizeObserver = new ResizeObserver(() => {
            if (!state.disposed) syncBrowserOccluder(false);
          });
        }
        if (occluderObservedEl !== active.el) {
          try { occluderResizeObserver.disconnect(); } catch {}
          occluderObservedEl = active.el;
          try { occluderResizeObserver.observe(active.el); } catch {}
        }
      }

      if (scheduleRaf && !occluderRafPending && typeof requestAnimationFrame === 'function') {
        occluderRafPending = true;
        requestAnimationFrame(() => {
          occluderRafPending = false;
          if (!state.disposed) syncBrowserOccluder(false);
        });
      }

      if (!portalOverlayClaimed && typeof wcv?.setPortalOverlayOpen === 'function') {
        portalOverlayClaimed = true;
        try {
          Promise.resolve(wcv.setPortalOverlayOpen(true)).catch(() => {});
        } catch {}
      }
    }

    function syncExternalDialogLayering() {
      const open = hasExternalDialogOpen();
      hostEl?.setAttribute?.('data-under-dialog', open ? 'true' : 'false');
      if (open && state.settingsMode !== 'modal') {
        const hasPopoverOpen = (overflowMenuEl && !overflowMenuEl.hidden)
          || (pluginAlertPopoverEl && !pluginAlertPopoverEl.hidden)
          || (rightSidebarPanelEl && !rightSidebarPanelEl.hidden)
          || Array.from(state.popovers.values()).some((p) => p?.node && !p.node.hidden);
        if (hasPopoverOpen) {
          closeAllPopovers('__settings__');
        }
      }
    }

    function updateBarTrackFade() {
      if (!barTrackEl) return;
      const scrollW = Number(barTrackEl.scrollWidth || 0);
      const clientW = Number(barTrackEl.clientWidth || 0);
      const maxScroll = Math.max(0, scrollW - clientW);
      if (maxScroll <= 4) {
        barTrackEl.setAttribute('data-fade', 'none');
        return;
      }
      const sl = Number(barTrackEl.scrollLeft || 0);
      const leftClip = sl > 4;
      const rightClip = sl < maxScroll - 4;
      const next = (leftClip && rightClip) ? 'both' : (leftClip ? 'left' : (rightClip ? 'right' : 'none'));
      barTrackEl.setAttribute('data-fade', next);
    }

    function syncSheetBackdrop() {
      if (!sheetBackdropEl) return;
      const compactViewport = getViewportContractState().compact;
      const anySheetOpen = compactViewport && (
        (overflowMenuEl && !overflowMenuEl.hidden)
        || (pluginAlertPopoverEl && !pluginAlertPopoverEl.hidden)
        || Array.from(state.popovers.values()).some((p) => p.node && !p.node.hidden)
      );
      setHidden(sheetBackdropEl, !anySheetOpen);
      if (!anySheetOpen) {
        sheetBackdropEl.style?.removeProperty?.('--ag-sheet-backdrop-progress');
      }
    }

    function attachSheetChrome(panelNode, onClose) {
      if (!panelNode || !doc?.createElement) return;
      const handleWrap = doc.createElement('div');
      handleWrap.className = 'ag-sheet-handle-wrap';
      handleWrap.setAttribute('aria-hidden', 'true');
      const handle = doc.createElement('div');
      handle.className = 'ag-sheet-handle';
      handleWrap.appendChild(handle);
      panelNode.appendChild(handleWrap);

      let dragStartY = 0;
      let dragStartTime = 0;
      let currentDy = 0;
      let dragging = false;

      handleWrap.addEventListener('pointerdown', (ev) => {
        if (!getViewportContractState().compact) return;
        if (ev?.button !== undefined && ev.button !== 0) return;
        dragging = true;
        dragStartY = Number(ev.clientY || 0);
        dragStartTime = Date.now();
        currentDy = 0;
        panelNode.setAttribute('data-dragging', '1');
        try { handleWrap.setPointerCapture?.(ev.pointerId); } catch {}
      });

      handleWrap.addEventListener('pointermove', (ev) => {
        if (!dragging) return;
        const dy = Math.max(0, Number(ev.clientY || 0) - dragStartY);
        currentDy = dy;
        panelNode.style?.setProperty?.('--ag-sheet-drag-y', `${Math.round(dy)}px`);
        if (sheetBackdropEl) {
          const progress = Math.max(0.15, Math.min(1, 1 - dy / 280));
          sheetBackdropEl.style?.setProperty?.('--ag-sheet-backdrop-progress', String(progress));
        }
      });

      const finishDrag = (ev) => {
        if (!dragging) return;
        dragging = false;
        panelNode.removeAttribute('data-dragging');
        const elapsed = Math.max(1, Date.now() - dragStartTime);
        const velocity = currentDy / elapsed;
        panelNode.style?.removeProperty?.('--ag-sheet-drag-y');
        if (sheetBackdropEl) {
          sheetBackdropEl.style?.removeProperty?.('--ag-sheet-backdrop-progress');
        }
        try { handleWrap.releasePointerCapture?.(ev?.pointerId); } catch {}
        if (currentDy >= 72 || (velocity > 0.45 && currentDy >= 24)) {
          onClose?.();
        }
        currentDy = 0;
      };

      handleWrap.addEventListener('pointerup', finishDrag);
      handleWrap.addEventListener('pointercancel', finishDrag);
    }

    function updateElevationAttr() {
      const anyOpen = state.settingsMode === 'modal'
        || (overflowMenuEl && !overflowMenuEl.hidden)
        || (pluginAlertPopoverEl && !pluginAlertPopoverEl.hidden)
        || (rightSidebarPanelEl && !rightSidebarPanelEl.hidden)
        || Array.from(state.popovers.values()).some((p) => p.node && !p.node.hidden);
      hostEl?.setAttribute?.('data-elevated', anyOpen ? 'true' : 'false');
      syncSheetBackdrop();
      syncBrowserOccluder(true);
    }

    function syncOverflowPopoverOpenAttr() {
      if (!overflowBtnEl?.setAttribute) return;
      const hasOverflowPopoverOpen = Array.from(state.popovers.values()).some((p) => {
        if (!p?.node || p.node.hidden || !p.anchorId) return false;
        const exactKey = `${p.pluginId}:${p.anchorId}`;
        const anchorUnit = state.units.get(exactKey)
          || Array.from(state.units.values()).find((u) => u.id === p.anchorId);
        return Boolean(anchorUnit?.inOverflow);
      });
      overflowBtnEl.setAttribute('data-popover-open', hasOverflowPopoverOpen ? 'true' : 'false');
    }

    function detectAuxSidebarExpanded() {
      if (!doc?.querySelectorAll) return false;
      try {
        const panelHosts = Array.from(doc.querySelectorAll('[data-side-panel-open], [data-aux-pane-open]'))
          .filter((el) => el && !isHostOwnedElement(el));
        if (panelHosts.length > 0) {
          return panelHosts.some((el) => (
            el.getAttribute?.('data-side-panel-open') === 'true'
            || el.getAttribute?.('data-aux-pane-open') === 'true'
          ));
        }

        const vw = Number(win?.innerWidth || doc?.documentElement?.clientWidth || 0);
        const stripCandidates = Array.from(
          doc.querySelectorAll('[data-side-panel-strip="true"], .agy-aux-tab, [data-testid="side-panel-new-tab-button"]')
        ).filter((el) => el && !isHostOwnedElement(el));
        for (const el of stripCandidates) {
          if (el.hidden || el.getAttribute?.('aria-hidden') === 'true') continue;
          if (el.closest?.('[hidden], [aria-hidden="true"]')) continue;
          if (typeof win?.getComputedStyle === 'function') {
            try {
              const cs = win.getComputedStyle(el);
              if (cs?.display === 'none' || cs?.visibility === 'hidden' || cs?.opacity === '0') continue;
            } catch {}
          }
          if (typeof el.getBoundingClientRect === 'function') {
            const rect = el.getBoundingClientRect();
            if (!rect || (rect.width <= 0 && rect.height <= 0)) continue;
            if (rect.top < -4 || rect.top > 64 || rect.right <= 0) continue;
            if (vw > 0 && rect.left >= vw - 10) continue;
          }
          return true;
        }
      } catch {}
      return false;
    }

    const TOPBAR_RIGHT_GAP_PX = 8;
    const DEFAULT_HOST_RIGHT_PX = 116;
    const TOPBAR_LEFT_SAFE_MARGIN_PX = 12;

    function isVisibleTopbarChromeEl(el) {
      if (!el || isHostOwnedElement(el)) return false;
      if (el.hidden || el.getAttribute?.('aria-hidden') === 'true') return false;
      if (el.closest?.('[hidden], [aria-hidden="true"]')) return false;
      if (typeof win?.getComputedStyle === 'function') {
        try {
          const cs = win.getComputedStyle(el);
          if (cs?.display === 'none' || cs?.visibility === 'hidden' || cs?.opacity === '0') return false;
        } catch {}
      }
      return true;
    }

    function readTopbarChromeRect(el) {
      if (!el || typeof el.getBoundingClientRect !== 'function') return null;
      try {
        const rect = el.getBoundingClientRect();
        if (!rect) return null;
        const left = Number(rect.left);
        const right = Number(rect.right);
        const top = Number(rect.top);
        const bottom = Number(rect.bottom);
        const width = Number(rect.width);
        const height = Number(rect.height);
        if (![left, right, top, bottom, width, height].every(Number.isFinite)) return null;
        if (width <= 0 || height <= 0) return null;
        if (top < -4 || top > 64 || bottom > 72) return null;
        return { left, right, top, bottom, width, height };
      } catch {}
      return null;
    }

    function findTopRightOverlayEl() {
      if (!doc?.querySelector) return null;
      try {
        const toggleBtn = doc.querySelector('[data-testid="toggle-aux-sidebar"]');
        if (toggleBtn && !isHostOwnedElement(toggleBtn)) {
          let cur = toggleBtn;
          for (let d = 0; cur && d < 4; d++) {
            const cls = String(cur.className || '');
            if (/\bright-0\b/.test(cls) && /\b(?:absolute|fixed)\b/.test(cls)) {
              return cur;
            }
            cur = cur.parentElement || null;
          }
        }
        const direct = doc.querySelector('div.absolute.right-0.z-50, div.absolute.right-0.top-0.z-50');
        if (direct && !isHostOwnedElement(direct)) return direct;
        if (toggleBtn?.parentElement && !isHostOwnedElement(toggleBtn.parentElement)) {
          return toggleBtn.parentElement;
        }
      } catch {}
      return null;
    }

    function collectTopbarChromeNodes() {
      const rightOverlayEl = findTopRightOverlayEl();
      const toolbarCandidates = [];
      const updateCandidates = [];
      const seenToolbars = new Set();
      if (doc?.querySelectorAll) {
        try {
          const explicitToolbars = doc.querySelectorAll('[data-testid="pane-titlebar-toolbar"]');
          for (const el of explicitToolbars) {
            if (!el || seenToolbars.has(el)) continue;
            if (el.getAttribute?.('data-side-panel-strip') === 'true') continue;
            if (!isVisibleTopbarChromeEl(el)) continue;
            seenToolbars.add(el);
            toolbarCandidates.push(el);
          }
        } catch {}
        try {
          const titlebars = doc.querySelectorAll('[class*="@container/titlebar"]');
          for (const bar of titlebars) {
            if (!bar || isHostOwnedElement(bar)) continue;
            const children = Array.from(bar.children || []);
            for (const child of children) {
              if (!child || seenToolbars.has(child)) continue;
              if (child.getAttribute?.('data-side-panel-strip') === 'true') continue;
              const cls = String(child.className || '');
              if (!/\bshrink-0\b/.test(cls)) continue;
              if (!isVisibleTopbarChromeEl(child)) continue;
              seenToolbars.add(child);
              toolbarCandidates.push(child);
            }
          }
        } catch {}
        try {
          const updateNodes = doc.querySelectorAll('[data-testid="app-update-button"]');
          for (const el of updateNodes) {
            if (!el || !isVisibleTopbarChromeEl(el)) continue;
            updateCandidates.push(el);
          }
        } catch {}
      }
      return { rightOverlayEl, toolbarCandidates, updateCandidates };
    }

    function buildTopbarChromeSignature(nodes) {
      const overlayRef = nodes.rightOverlayEl || null;
      const toolbarRefs = nodes.toolbarCandidates || [];
      const updateRefs = nodes.updateCandidates || [];
      return {
        overlayRef,
        toolbarRefs,
        toolbarChildCounts: toolbarRefs.map((el) => Number(el.children?.length ?? el.childElementCount ?? 0)),
        updateRefs
      };
    }

    function isSameTopbarChromeSignature(a, b) {
      if (!a || !b) return false;
      if (a.overlayRef !== b.overlayRef) return false;
      if (a.toolbarRefs.length !== b.toolbarRefs.length) return false;
      if (a.updateRefs.length !== b.updateRefs.length) return false;
      for (let i = 0; i < a.toolbarRefs.length; i++) {
        if (a.toolbarRefs[i] !== b.toolbarRefs[i]) return false;
        if (a.toolbarChildCounts[i] !== b.toolbarChildCounts[i]) return false;
      }
      for (let i = 0; i < a.updateRefs.length; i++) {
        if (a.updateRefs[i] !== b.updateRefs[i]) return false;
      }
      return true;
    }

    function syncTopbarChromeResizeObserver(targets) {
      const validTargets = (targets || []).filter(Boolean);
      if (validTargets.length === 0 || typeof ResizeObserver !== 'function') {
        if (rightOverlayResizeObserver) {
          try { rightOverlayResizeObserver.disconnect(); } catch {}
          rightOverlayObservedEls.clear();
        }
        return;
      }
      if (!rightOverlayResizeObserver) {
        rightOverlayResizeObserver = new ResizeObserver(() => {
          if (!state.disposed && hostEl) {
            syncAuxSidebarLayoutMetrics();
          }
        });
      }
      const nextSet = new Set(validTargets);
      let changed = nextSet.size !== rightOverlayObservedEls.size;
      if (!changed) {
        for (const el of nextSet) {
          if (!rightOverlayObservedEls.has(el)) {
            changed = true;
            break;
          }
        }
      }
      if (changed) {
        try { rightOverlayResizeObserver.disconnect(); } catch {}
        rightOverlayObservedEls = nextSet;
        for (const el of nextSet) {
          try { rightOverlayResizeObserver.observe(el); } catch {}
        }
      }
    }

    function measureRightChromeWidth(rightOverlayEl = null, preReadRect = null) {
      const target = rightOverlayEl || findTopRightOverlayEl();
      const vw = Number(win?.innerWidth || doc?.documentElement?.clientWidth || 0);
      const maxCap = Math.max(180, vw > 0 ? Math.min(420, Math.round(vw * 0.45)) : 420);
      const rect = preReadRect || readTopbarChromeRect(target);
      if (rect && Number.isFinite(rect.width) && rect.width > 0) {
        const occupied = (vw > 0 && Number.isFinite(rect.left))
          ? Math.max(rect.width, vw - rect.left)
          : rect.width;
        return Math.max(36, Math.min(maxCap, Math.round(occupied)));
      }
      return 36;
    }

    function syncAuxSidebarLayoutMetrics() {
      const rootEl = doc?.documentElement;
      if (!hostEl) {
        rootEl?.removeAttribute?.('data-agy-aux-compact');
        rootEl?.style?.removeProperty?.('--agy-aux-strip-pr');
        lastTopbarChromeSignature = null;
        syncTopbarChromeResizeObserver([]);
        return;
      }

      const compactActive = Boolean(state.auxSidebarExpanded && state.units.size > 0);
      const vw = Number(win?.innerWidth || doc?.documentElement?.clientWidth || 0);
      const chromeNodes = collectTopbarChromeNodes();
      lastTopbarChromeSignature = buildTopbarChromeSignature(chromeNodes);
      const { rightOverlayEl, toolbarCandidates, updateCandidates } = chromeNodes;

      if (compactActive) {
        // Batch all DOM reads before any DOM writes to avoid forced synchronous reflow
        const rightOverlayRect = readTopbarChromeRect(rightOverlayEl);
        const maxCap = Math.max(180, vw > 0 ? Math.min(420, Math.round(vw * 0.45)) : 420);
        let rightChromeW = measureRightChromeWidth(rightOverlayEl, rightOverlayRect);
        let compactUpdateEl = null;
        for (const updEl of updateCandidates) {
          if (rightOverlayEl && typeof rightOverlayEl.contains === 'function' && rightOverlayEl.contains(updEl)) continue;
          const updRect = readTopbarChromeRect(updEl);
          if (!updRect) continue;
          if (vw > 0 && updRect.right >= vw - rightChromeW - 24) {
            rightChromeW = Math.max(rightChromeW, Math.min(maxCap, Math.ceil(vw - updRect.left)));
            compactUpdateEl = updEl;
          }
        }
        let hostW = 56;
        if (typeof hostEl?.getBoundingClientRect === 'function') {
          try {
            const rect = hostEl.getBoundingClientRect();
            if (rect && Number.isFinite(rect.width) && rect.width > 0) {
              hostW = Math.max(32, Math.min(160, Math.round(rect.width)));
            }
          } catch {}
        }

        const compactRight = rightChromeW + TOPBAR_RIGHT_GAP_PX;
        const stripPr = Math.max(80, compactRight + hostW + 12);
        hostEl.style?.setProperty?.('--ag-host-right', `${compactRight}px`);
        hostEl.style?.removeProperty?.('--ag-host-max-width');
        rootEl?.setAttribute?.('data-agy-aux-compact', 'true');
        rootEl?.style?.setProperty?.('--agy-aux-strip-pr', `${stripPr}px`);
        syncTopbarChromeResizeObserver([rightOverlayEl, compactUpdateEl]);
        return;
      }

      // 常规态：批量读取顶栏右侧原生工具栏与升级提示几何位置，动态避让而不留多余空白
      const rightOverlayRect = readTopbarChromeRect(rightOverlayEl);
      let activeToolbarEl = null;
      let activeToolbarRect = null;
      for (const el of toolbarCandidates) {
        const rect = readTopbarChromeRect(el);
        if (!rect) continue;
        if (vw > 0 && rect.right < vw - 72) continue;
        if (!activeToolbarRect || rect.right > activeToolbarRect.right) {
          activeToolbarEl = el;
          activeToolbarRect = rect;
        }
      }

      let effectiveToolbarLeft = activeToolbarRect ? activeToolbarRect.left : Infinity;
      // 防御：若工具栏容器被拉宽占满顶栏，则退回按内部可见子项计算真实左边界
      if (activeToolbarEl && activeToolbarRect && vw > 0 && activeToolbarRect.width > vw * 0.55 && typeof activeToolbarEl.querySelectorAll === 'function') {
        let childMinLeft = Infinity;
        try {
          const items = activeToolbarEl.querySelectorAll('[data-testid], button, a, [role="button"]');
          for (const item of items) {
            if (!isVisibleTopbarChromeEl(item)) continue;
            const r = readTopbarChromeRect(item);
            if (r && r.left < childMinLeft) childMinLeft = r.left;
          }
        } catch {}
        if (Number.isFinite(childMinLeft)) {
          effectiveToolbarLeft = childMinLeft;
        }
      }

      let activeUpdateEl = null;
      let activeUpdateRect = null;
      for (const el of updateCandidates) {
        const rect = readTopbarChromeRect(el);
        if (!rect) continue;
        const nearRightEdge = vw <= 0
          || rect.right >= vw - 240
          || (Number.isFinite(effectiveToolbarLeft) && rect.right >= effectiveToolbarLeft - 24);
        if (!nearRightEdge) continue;
        if (!activeUpdateRect || rect.left < activeUpdateRect.left) {
          activeUpdateEl = el;
          activeUpdateRect = rect;
        }
      }

      const titlebarEl = activeToolbarEl?.closest?.('[class*="@container/titlebar"]')
        || (doc?.querySelector ? doc.querySelector('[class*="@container/titlebar"]') : null);
      const validTitlebarEl = titlebarEl && !isHostOwnedElement(titlebarEl) ? titlebarEl : null;
      const titlebarRect = readTopbarChromeRect(validTitlebarEl);

      let minRightEdgeLeft = Infinity;
      let hasPrimaryRightChrome = false;
      if (activeToolbarRect && Number.isFinite(effectiveToolbarLeft)) {
        minRightEdgeLeft = Math.min(minRightEdgeLeft, effectiveToolbarLeft);
        hasPrimaryRightChrome = true;
      }
      if (activeUpdateRect) {
        minRightEdgeLeft = Math.min(minRightEdgeLeft, activeUpdateRect.left);
        hasPrimaryRightChrome = true;
      }

      const maxNormalCap = Math.max(180, vw > 0 ? Math.min(480, Math.round(vw * 0.55)) : 480);
      let nextRightPx = null;
      if (hasPrimaryRightChrome && Number.isFinite(minRightEdgeLeft)) {
        if (rightOverlayRect) {
          minRightEdgeLeft = Math.min(minRightEdgeLeft, rightOverlayRect.left);
        }
        const occupied = vw > 0
          ? Math.ceil(vw - minRightEdgeLeft)
          : Math.ceil(Math.max(activeToolbarRect?.width || 0, activeUpdateRect?.width || 0, rightOverlayRect?.width || 0));
        if (Number.isFinite(occupied) && occupied > 0) {
          nextRightPx = Math.max(36, Math.min(maxNormalCap, occupied)) + TOPBAR_RIGHT_GAP_PX;
        }
      } else if (rightOverlayRect) {
        const overlayOccupied = vw > 0
          ? Math.max(rightOverlayRect.width, vw - rightOverlayRect.left)
          : rightOverlayRect.width;
        if (Number.isFinite(overlayOccupied) && (Math.ceil(overlayOccupied) + TOPBAR_RIGHT_GAP_PX) > DEFAULT_HOST_RIGHT_PX) {
          nextRightPx = Math.min(maxNormalCap, Math.ceil(overlayOccupied)) + TOPBAR_RIGHT_GAP_PX;
        }
      }

      let nextMaxWidthPx = null;
      const effectiveRight = nextRightPx ?? DEFAULT_HOST_RIGHT_PX;
      if (vw > 0 && titlebarRect && titlebarRect.left > TOPBAR_LEFT_SAFE_MARGIN_PX) {
        const leftBound = Math.round(titlebarRect.left) + TOPBAR_RIGHT_GAP_PX;
        const availW = Math.floor(vw - effectiveRight - leftBound);
        if (availW >= 120) {
          nextMaxWidthPx = availW;
        }
      }

      // DOM writes
      rootEl?.removeAttribute?.('data-agy-aux-compact');
      rootEl?.style?.removeProperty?.('--agy-aux-strip-pr');
      if (nextRightPx !== null) {
        hostEl.style?.setProperty?.('--ag-host-right', `${nextRightPx}px`);
      } else {
        hostEl.style?.removeProperty?.('--ag-host-right');
      }
      if (nextMaxWidthPx !== null) {
        hostEl.style?.setProperty?.('--ag-host-max-width', `${nextMaxWidthPx}px`);
      } else {
        hostEl.style?.removeProperty?.('--ag-host-max-width');
      }

      syncTopbarChromeResizeObserver([activeToolbarEl, activeUpdateEl, rightOverlayEl, validTitlebarEl]);
    }

    function computeHighestUnitRisk(units = []) {
      let hasWarn = false;
      for (const u of units) {
        if (!u) continue;
        if (u.tone === 'danger') return 'danger';
        if (u.tone === 'warn') hasWarn = true;
        if (Array.isArray(u.segments)) {
          for (const seg of u.segments) {
            if (seg?.tone === 'danger') return 'danger';
            if (seg?.tone === 'warn') hasWarn = true;
          }
        }
      }
      return hasWarn ? 'warn' : '';
    }

    function syncAuxSidebarState(opts = {}) {
      const prev = Boolean(state.auxSidebarExpanded);
      const next = detectAuxSidebarExpanded();
      state.auxSidebarExpanded = next;

      if (prev !== next || opts.forceRender) {
        if (overflowMenuEl && !overflowMenuEl.hidden) {
          toggleOverflowMenu(false);
        }
        renderUnits();
        if (activePopoverId) {
          const activePop = state.popovers.get(activePopoverId);
          if (activePop?.node && !activePop.node.hidden) {
            positionPopoverNearAnchor(activePop.node, activePop.pluginId, activePop.anchorId);
          }
        }
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => {
            if (!state.disposed) syncAuxSidebarLayoutMetrics();
          });
        }
      } else if (hostEl && !state.disposed) {
        const nextSig = buildTopbarChromeSignature(collectTopbarChromeNodes());
        if (!isSameTopbarChromeSignature(lastTopbarChromeSignature, nextSig)) {
          syncAuxSidebarLayoutMetrics();
        }
      }
      return next;
    }

    function startAuxSidebarWatcher() {
      if (auxSidebarObserver || typeof MutationObserver !== 'function' || !doc?.documentElement) return;
      auxSidebarObserver = new MutationObserver(() => {
        if (!state.disposed) syncAuxSidebarState();
      });
      try {
        auxSidebarObserver.observe(doc.documentElement, {
          attributes: true,
          subtree: true,
          attributeFilter: ['data-side-panel-open', 'data-aux-pane-open']
        });
      } catch {}
    }

    function toggleOverflowMenu(force) {
      if (!overflowMenuEl) return false;
      const open = typeof force === 'boolean' ? force : Boolean(overflowMenuEl.hidden);
      if (open) {
        closeAllPopovers('__overflow__');
        positionPopoverNearAnchor(overflowMenuEl, null, null, overflowBtnEl);
        setHidden(overflowMenuEl, false);
        overflowBtnEl?.setAttribute?.('data-active', 'true');
        overflowBtnEl?.setAttribute?.('aria-expanded', 'true');
      } else {
        setHidden(overflowMenuEl, true);
        overflowBtnEl?.setAttribute?.('data-active', 'false');
        overflowBtnEl?.setAttribute?.('aria-expanded', 'false');
      }
      updateElevationAttr();
      return open;
    }

    function togglePluginAlertPopover(force) {
      if (!pluginAlertPopoverEl) return false;
      const open = typeof force === 'boolean' ? force : Boolean(pluginAlertPopoverEl.hidden);
      if (open) {
        renderPluginAlertCapsule();
        closeAllPopovers('__plugin_alert__');
        positionPopoverNearAnchor(pluginAlertPopoverEl, null, null, pluginAlertBtnEl);
        setHidden(pluginAlertPopoverEl, false);
        pluginAlertBtnEl?.setAttribute?.('data-active', 'true');
        pluginAlertBtnEl?.setAttribute?.('aria-expanded', 'true');
      } else {
        setHidden(pluginAlertPopoverEl, true);
        pluginAlertBtnEl?.setAttribute?.('data-active', 'false');
        pluginAlertBtnEl?.setAttribute?.('aria-expanded', 'false');
      }
      updateElevationAttr();
      return open;
    }

    function renderUnits() {
      if (!barEl) return;
      const unusableIssues = renderPluginAlertCapsule();
      const ordered = getOrderedUnits();
      const viewportContract = syncViewportContract();
      const viewportCompact = Boolean(viewportContract.compact);
      const auxCompact = Boolean(!viewportCompact && state.auxSidebarExpanded && ordered.length > 0);
      hostEl?.setAttribute?.('data-aux-collapsed', auxCompact ? 'true' : 'false');
      barEl?.setAttribute?.('data-compact', (auxCompact || viewportCompact) ? 'true' : 'false');

      let visibleUnits = [];
      let overflowUnits = [];
      if (auxCompact) {
        overflowUnits = ordered;
      } else {
        const pinned = [];
        const unpinned = [];
        for (const u of ordered) {
          if (isUnitPinned(u.pluginId, u.id)) pinned.push(u);
          else unpinned.push(u);
        }
        const rawMaxVis = Math.max(1, Number(state.hostSettings.maxVisibleUnits) || DEFAULT_HOST_SETTINGS.maxVisibleUnits);
        const maxVis = viewportCompact ? pinned.length : rawMaxVis;
        visibleUnits = pinned.slice(0, maxVis);
        overflowUnits = [...pinned.slice(maxVis), ...unpinned];
      }

      const useCompactTrack = Boolean(viewportCompact && !auxCompact && barTrackEl);
      if (barTrackEl) {
        setHidden(barTrackEl, !useCompactTrack);
      }
      const trackTarget = useCompactTrack ? barTrackEl : barEl;
      const anchorRef = useCompactTrack ? null : (overflowBtnEl || settingsBtnEl || pluginAlertBtnEl);
      for (const u of visibleUnits) {
        u.inOverflow = false;
        if (!u.node) continue;
        if (anchorRef && typeof trackTarget.insertBefore === 'function') {
          trackTarget.insertBefore(u.node, anchorRef);
        } else {
          trackTarget.appendChild?.(u.node);
        }
      }

      if (overflowListEl) {
        if (auxCompact && pluginAlertBtnEl && unusableIssues.length > 0) {
          overflowListEl.appendChild?.(pluginAlertBtnEl);
        }
        for (const u of overflowUnits) {
          u.inOverflow = true;
          if (!u.node) continue;
          overflowListEl.appendChild?.(u.node);
        }
      }

      if (settingsBtnEl) {
        if (auxCompact && state.hostSettings.showTopbarEntry !== false && overflowListEl) {
          overflowListEl.appendChild?.(settingsBtnEl);
          setHidden(settingsBtnEl, false);
        } else {
          if (settingsBtnEl.parentElement !== barEl) {
            if (pluginAlertBtnEl && pluginAlertBtnEl.parentElement === barEl && typeof barEl.insertBefore === 'function') {
              barEl.insertBefore(settingsBtnEl, pluginAlertBtnEl);
            } else {
              barEl.appendChild?.(settingsBtnEl);
            }
          }
          syncTopbarEntryVisibility();
        }
      }

      if (pluginAlertBtnEl && (!auxCompact || unusableIssues.length === 0)) {
        if (pluginAlertBtnEl.parentElement !== barEl) {
          barEl.appendChild?.(pluginAlertBtnEl);
        }
      }

      if (overflowBtnEl) {
        if (auxCompact) {
          setHidden(overflowBtnEl, false);
          overflowBtnEl.setAttribute('data-compact-trigger', 'true');
          overflowBtnEl.setAttribute('data-overflow-count', String(overflowUnits.length));
          const compactTitle = t('host.topbar.compactMenuTitle');
          overflowBtnEl.setAttribute('title', compactTitle);
          overflowBtnEl.setAttribute('aria-label', compactTitle);
          overflowBtnEl.setAttribute('aria-expanded', overflowMenuEl && !overflowMenuEl.hidden ? 'true' : 'false');
          clearElement(overflowBtnEl);
          let riskLevel = computeHighestUnitRisk(overflowUnits);
          if (unusableIssues.some((i) => i.tone === 'danger')) {
            riskLevel = 'danger';
          } else if (unusableIssues.length > 0 && !riskLevel) {
            riskLevel = 'warn';
          }
          if (riskLevel && doc?.createElement) {
            const riskDot = doc.createElement('span');
            riskDot.className = 'ag-unit-dot';
            riskDot.setAttribute('data-level', riskLevel);
            overflowBtnEl.appendChild(riskDot);
          }
          if (doc?.createElement) {
            const iconWrap = doc.createElement('span');
            iconWrap.className = 'ag-unit-icon';
            iconWrap.appendChild(createIconEl('menu'));
            overflowBtnEl.appendChild(iconWrap);
            const countSpan = doc.createElement('span');
            countSpan.className = 'ag-compact-count';
            countSpan.textContent = String(overflowUnits.length);
            overflowBtnEl.appendChild(countSpan);
            if (state.updateInfo?.hasUpdate && state.hostSettings.showTopbarEntry !== false) {
              const updDot = doc.createElement('span');
              updDot.className = 'ag-update-dot';
              overflowBtnEl.appendChild(updDot);
            }
          }
          if (overflowTitleEl) {
            overflowTitleEl.textContent = t('host.topbar.pluginsTitle');
          }
        } else {
          overflowBtnEl.removeAttribute?.('data-compact-trigger');
          overflowBtnEl.setAttribute('title', t('host.topbar.morePlugins'));
          overflowBtnEl.setAttribute('aria-label', t('host.topbar.morePlugins'));
          if (overflowTitleEl) {
            overflowTitleEl.textContent = t('host.topbar.morePluginsTitle');
          }
          if (overflowUnits.length > 0) {
            setHidden(overflowBtnEl, false);
            overflowBtnEl.setAttribute('data-overflow-count', String(overflowUnits.length));
            overflowBtnEl.setAttribute('aria-expanded', overflowMenuEl && !overflowMenuEl.hidden ? 'true' : 'false');
            overflowBtnEl.textContent = `⋯ ${overflowUnits.length}`;
          } else {
            setHidden(overflowBtnEl, true);
            overflowBtnEl.removeAttribute?.('data-overflow-count');
            overflowBtnEl.setAttribute('aria-expanded', 'false');
            overflowBtnEl.textContent = '⋯';
            if (overflowMenuEl && !overflowMenuEl.hidden) {
              setHidden(overflowMenuEl, true);
              overflowBtnEl.setAttribute?.('data-active', 'false');
            }
          }
        }
      }

      const hasVisibleBarItem = visibleUnits.length > 0
        || Boolean(overflowBtnEl && !overflowBtnEl.hidden)
        || Boolean(!auxCompact && settingsBtnEl && !settingsBtnEl.hidden)
        || Boolean(!auxCompact && pluginAlertBtnEl && !pluginAlertBtnEl.hidden);
      setHidden(barEl, !hasVisibleBarItem);

      syncOverflowPopoverOpenAttr();
      syncAuxSidebarLayoutMetrics();
      updateBarTrackFade();
      updateElevationAttr();
    }

    function sanitizeUnitSegments(raw) {
      if (!Array.isArray(raw) || raw.length === 0) return null;
      const out = [];
      for (const seg of raw.slice(0, 6)) {
        if (!seg || typeof seg !== 'object') continue;
        const iconSvg = sanitizeSvgMarkup(seg.iconSvg);
        const text = seg.text !== undefined && seg.text !== null ? String(seg.text) : '';
        if (!iconSvg && !text) continue;
        out.push({
          iconSvg,
          text,
          tone: typeof seg.tone === 'string' ? seg.tone : '',
          muted: Boolean(seg.muted),
          title: typeof seg.title === 'string' ? seg.title : ''
        });
      }
      return out.length > 0 ? out : null;
    }

    function renderUnitNodeContent(node, def) {
      if (!node || !doc?.createElement) return;
      const cleanSvg = sanitizeSvgMarkup(def.iconSvg);
      const labelText = def.label !== undefined ? String(def.label) : String(def.id || '');
      const hasBadge = def.badge !== undefined && def.badge !== null && String(def.badge) !== '';
      const segments = sanitizeUnitSegments(def.segments);

      if (segments) {
        clearElement(node);
        for (const seg of segments) {
          const segSpan = doc.createElement('span');
          segSpan.className = 'ag-unit-seg';
          if (seg.tone) segSpan.setAttribute('data-tone', seg.tone);
          if (seg.muted) segSpan.setAttribute('data-muted', 'true');
          if (seg.title) segSpan.setAttribute('title', seg.title);
          if (seg.iconSvg) {
            const iconSpan = doc.createElement('span');
            iconSpan.className = 'ag-unit-icon';
            if (mountSafeSvg(iconSpan, seg.iconSvg)) {
              segSpan.appendChild(iconSpan);
            }
          }
          if (seg.text) {
            const lblSpan = doc.createElement('span');
            lblSpan.className = 'ag-unit-label';
            lblSpan.textContent = seg.text;
            segSpan.appendChild(lblSpan);
          }
          node.appendChild(segSpan);
        }
        if (hasBadge) {
          const badgeSpan = doc.createElement('span');
          badgeSpan.className = 'ag-unit-badge';
          badgeSpan.textContent = String(def.badge);
          node.appendChild(badgeSpan);
        }
      } else if (!cleanSvg && !hasBadge) {
        node.textContent = labelText;
      } else {
        clearElement(node);
        if (cleanSvg) {
          const iconSpan = doc.createElement('span');
          iconSpan.className = 'ag-unit-icon';
          if (mountSafeSvg(iconSpan, cleanSvg)) {
            node.appendChild(iconSpan);
          }
        }
        if (labelText) {
          const lblSpan = doc.createElement('span');
          lblSpan.className = 'ag-unit-label';
          lblSpan.textContent = labelText;
          node.appendChild(lblSpan);
        }
        if (hasBadge) {
          const badgeSpan = doc.createElement('span');
          badgeSpan.className = 'ag-unit-badge';
          badgeSpan.textContent = String(def.badge);
          node.appendChild(badgeSpan);
        }
      }

      if (typeof def.title === 'string' && def.title) {
        node.setAttribute('title', def.title);
      } else if (def.title === '') {
        node.removeAttribute?.('title');
      }

      if (def.tone) {
        node.setAttribute('data-tone', String(def.tone));
        if (def.tone === 'warn' || def.tone === 'danger') {
          node.setAttribute('data-risk', String(def.tone));
        } else {
          node.removeAttribute?.('data-risk');
        }
      } else {
        node.removeAttribute?.('data-tone');
        node.removeAttribute?.('data-risk');
      }

      const customColor = normalizeHexColor(def.accentColor);
      if (customColor) {
        node.setAttribute('data-custom-color', customColor);
        node.style?.setProperty?.('--ag-unit-custom-color', customColor);
        node.style?.setProperty?.('--ag-unit-custom-border', hexToRgbaSafe(customColor, 0.5));
        node.style?.setProperty?.('--ag-unit-custom-bg', hexToRgbaSafe(customColor, 0.14));
      } else {
        node.removeAttribute?.('data-custom-color');
        node.style?.removeProperty?.('--ag-unit-custom-color');
        node.style?.removeProperty?.('--ag-unit-custom-border');
        node.style?.removeProperty?.('--ag-unit-custom-bg');
      }

      if (typeof def.effect === 'string' && def.effect.trim()) {
        node.setAttribute('data-effect', def.effect.trim());
      } else {
        node.removeAttribute?.('data-effect');
      }
    }

    function setAnchorButtonActive(pluginId, anchorId, active) {
      if (!anchorId) return;
      const exactKey = `${pluginId}:${anchorId}`;
      const unit = state.units.get(exactKey)
        || Array.from(state.units.values()).find((u) => u.id === anchorId);
      if (unit?.node?.setAttribute) {
        unit.node.setAttribute('data-active', active ? 'true' : 'false');
      }
      syncOverflowPopoverOpenAttr();
    }

    function normalizeAnchorRect(raw) {
      if (!raw || typeof raw !== 'object') return null;
      const top = Number(raw.top);
      const left = Number(raw.left);
      const right = Number(raw.right);
      const bottom = Number(raw.bottom);
      const width = Number(raw.width);
      const height = Number(raw.height);
      if (![top, left, right, bottom, width, height].every(Number.isFinite)) return null;
      if (width <= 0 && height <= 0) return null;
      return { top, left, right, bottom, width, height };
    }

    function positionPopoverNearAnchor(panelNode, pluginId, anchorId, explicitAnchorEl = null, opts = {}) {
      if (!panelNode?.style?.setProperty) return;
      const anchorRect = normalizeAnchorRect(opts?.anchorRect);
      const placement = opts?.placement || (anchorRect ? 'auto' : 'bottom');

      let anchorEl = explicitAnchorEl;
      if (!anchorEl && !anchorRect && anchorId) {
        const exactKey = `${pluginId}:${anchorId}`;
        const unit = state.units.get(exactKey)
          || Array.from(state.units.values()).find((u) => u.id === anchorId);
        anchorEl = unit?.inOverflow ? overflowBtnEl : unit?.node;
      }
      const rect = anchorRect || (anchorEl?.getBoundingClientRect ? anchorEl.getBoundingClientRect() : null);
      const vw = Number(win?.innerWidth || doc?.documentElement?.clientWidth || 0);
      const vh = Number(win?.innerHeight || doc?.documentElement?.clientHeight || 0);
      const compactViewport = vw > 0 && vw <= COMPACT_VIEWPORT_MAX_WIDTH_PX;
      const shortViewport = vh > 0 && vh <= SHORT_VIEWPORT_MAX_HEIGHT_PX;
      const safeBottom = (compactViewport || shortViewport) ? SAFE_BOTTOM_PX : 0;
      const panelW = panelNode.offsetWidth > 0 ? panelNode.offsetWidth : Math.min(400, Math.max(240, vw - 24));
      const openUpward = placement === 'top' || (placement === 'auto' && rect && vh > 0 && rect.top > vh / 2);

      if (compactViewport) {
        panelNode.setAttribute?.('data-sheet', 'true');
        panelNode.removeAttribute?.('data-placement');
        panelNode.style.removeProperty?.('top');
        panelNode.style.removeProperty?.('left');
        panelNode.style.removeProperty?.('right');
        panelNode.style.removeProperty?.('bottom');
        panelNode.style.removeProperty?.('width');
        panelNode.style.removeProperty?.('max-width');
        panelNode.style.removeProperty?.('max-height');
        panelNode.style.removeProperty?.('--ag-sheet-drag-y');
        if (!panelNode.hidden) {
          syncBrowserOccluder(true);
        }
        return;
      }

      panelNode.removeAttribute?.('data-sheet');
      panelNode.style.removeProperty?.('--ag-sheet-drag-y');
      panelNode.style.removeProperty?.('width');
      panelNode.style.removeProperty?.('max-width');

      if (openUpward) {
        panelNode.setAttribute?.('data-placement', 'top');
        panelNode.style.setProperty('top', 'auto');
        if (rect && vw > 0) {
          const rightPx = Math.max(12, Math.min(Math.max(12, vw - panelW - 12), Math.round(vw - rect.right)));
          panelNode.style.setProperty('right', `${rightPx}px`);
          panelNode.style.setProperty('left', 'auto');
          const minBottom = Math.max(12, safeBottom);
          const bottomPx = vh > 0 ? Math.max(minBottom, Math.min(Math.max(minBottom, vh - 120), Math.round(vh - rect.top + 8))) : 64;
          panelNode.style.setProperty('bottom', `${bottomPx}px`);
          if (vh > 0 && rect.top > 120) {
            panelNode.style.setProperty('max-height', `${Math.max(220, Math.min(Math.round(rect.top - 24), Math.round(vh - 64)))}px`);
          } else {
            panelNode.style.removeProperty?.('max-height');
          }
        } else {
          panelNode.style.setProperty('bottom', `${Math.max(64, safeBottom)}px`);
          panelNode.style.setProperty('right', '16px');
          panelNode.style.setProperty('left', 'auto');
          panelNode.style.removeProperty?.('max-height');
        }
        return;
      }

      panelNode.setAttribute?.('data-placement', 'bottom');
      panelNode.style.removeProperty?.('bottom');
      if (shortViewport && vh > 0) {
        const topPx = rect && rect.width > 0 ? Math.max(36, Math.round(rect.bottom + 8)) : 40;
        panelNode.style.setProperty('max-height', `${Math.max(160, Math.round(vh - topPx - SAFE_BOTTOM_PX))}px`);
      } else {
        panelNode.style.removeProperty?.('max-height');
      }
      if (rect && rect.width > 0 && vw > 0) {
        const rightPx = Math.max(12, Math.min(Math.max(12, vw - panelW - 12), Math.round(vw - rect.right)));
        const topPx = Math.max(36, Math.round(rect.bottom + 8));
        panelNode.style.setProperty('right', `${rightPx}px`);
        panelNode.style.setProperty('left', 'auto');
        panelNode.style.setProperty('top', `${topPx}px`);
      } else {
        panelNode.style.removeProperty?.('top');
        panelNode.style.removeProperty?.('right');
        panelNode.style.removeProperty?.('left');
      }
      if (!panelNode.hidden) {
        syncBrowserOccluder(true);
      }
    }

    function closeAllPopovers(exceptKey = null) {
      if (exceptKey !== '__overflow__' && overflowMenuEl && !overflowMenuEl.hidden) {
        setHidden(overflowMenuEl, true);
        overflowBtnEl?.setAttribute?.('data-active', 'false');
        overflowBtnEl?.setAttribute?.('aria-expanded', 'false');
      }
      if (exceptKey !== '__plugin_alert__' && pluginAlertPopoverEl && !pluginAlertPopoverEl.hidden) {
        setHidden(pluginAlertPopoverEl, true);
        pluginAlertBtnEl?.setAttribute?.('data-active', 'false');
        pluginAlertBtnEl?.setAttribute?.('aria-expanded', 'false');
      }
      if (exceptKey !== '__settings__' && state.settingsMode === 'modal') {
        setHidden(modalBackdropEl, true);
        state.settingsMode = 'closed';
        settingsBtnEl?.setAttribute?.('data-active', 'false');
      }
      for (const [k, p] of state.popovers.entries()) {
        if (k === exceptKey) continue;
        if (p.node && !p.node.hidden) {
          setHidden(p.node, true);
          setAnchorButtonActive(p.pluginId, p.anchorId, false);
          if (typeof p.onToggle === 'function') {
            try { p.onToggle(false); } catch {}
          }
          if (p.isIsolated) {
            dispatchToIsolated({ event: 'popover.toggle', pluginId: p.pluginId, popoverId: p.id, open: false });
          }
        }
      }
      if (exceptKey !== '__right_sidebar__' && rightSidebarPanelEl && !rightSidebarPanelEl.hidden) {
        closeRightSidebarPanel();
      }
      if (!exceptKey || exceptKey === '__settings__' || exceptKey === '__overflow__') {
        activePopoverId = null;
      }
      updateElevationAttr();
    }

    function togglePopoverImpl(pluginId, popoverId, force, opts = {}) {
      const key = `${pluginId}:${popoverId}`;
      const p = state.popovers.get(key);
      if (!p || !p.node) return false;
      let resolvedForce = force;
      let resolvedOpts = opts && typeof opts === 'object' ? opts : {};
      if (force && typeof force === 'object') {
        resolvedOpts = force;
        resolvedForce = force.force;
      }
      const open = typeof resolvedForce === 'boolean' ? resolvedForce : Boolean(p.node.hidden);
      if (open) {
        closeAllPopovers(key);
        positionPopoverNearAnchor(p.node, pluginId, p.anchorId, null, resolvedOpts);
        if (p.bodyNode) p.bodyNode.scrollTop = 0;
        if (p.node) p.node.scrollTop = 0;
      }
      setHidden(p.node, !open);
      activePopoverId = open ? key : (activePopoverId === key ? null : activePopoverId);
      setAnchorButtonActive(pluginId, p.anchorId, open);
      updateElevationAttr();
      if (typeof p.onToggle === 'function') {
        try { p.onToggle(open); } catch {}
      }
      if (p.isIsolated) {
        dispatchToIsolated({ event: 'popover.toggle', pluginId, popoverId, open });
      }
      return open;
    }

    // 统一 Popover 包壳（左标题，右 ⚙ 直跳插件设置详情页 + ✕ 关闭，下为业务槽位）
    function registerPopoverImpl(pluginId, def = {}) {
      ensureDomShell();
      if (!def.id) throw new Error('registerPopover requires id');
      const key = `${pluginId}:${def.id}`;
      const prev = state.popovers.get(key);
      if (prev?.node?.remove) {
        prev.node.remove();
      }

      const panelNode = doc.createElement('section');
      panelNode.className = 'ag-panel';
      panelNode.setAttribute('data-agy-popover', key);
      panelNode.setAttribute('data-plugin-id', pluginId);
      panelNode.setAttribute('data-popover-id', def.id);
      setHidden(panelNode, true);
      attachSheetChrome(panelNode, () => togglePopoverImpl(pluginId, def.id, false));

      const meta = state.pluginMeta.get(pluginId);
      const titleText = pickLocaleText(def.title, meta?.displayName || def.id || pluginId);

      const head = doc.createElement('div');
      head.className = 'ag-panel-head';

      const titleWrap = doc.createElement('div');
      titleWrap.className = 'ag-panel-title-wrap';
      const titleEl = doc.createElement('span');
      titleEl.className = 'ag-panel-title';
      titleEl.textContent = titleText;
      titleWrap.appendChild(titleEl);

      const actions = doc.createElement('div');
      actions.className = 'ag-panel-actions';

      const gearBtn = doc.createElement('button');
      gearBtn.type = 'button';
      gearBtn.className = 'ag-icon-btn ag-popover-settings-btn';
      gearBtn.setAttribute('data-popover-settings', pluginId);
      gearBtn.setAttribute('title', t('host.common.pluginSettings'));
      gearBtn.setAttribute('aria-label', t('host.common.pluginSettings'));
      gearBtn.appendChild(createIconEl('settings'));
      gearBtn.addEventListener('click', () => {
        closeAllPopovers(null);
        void openSettings({ tab: 'plugins', pluginId });
      });

      const closeBtn = doc.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ag-icon-btn ag-popover-close-btn';
      closeBtn.setAttribute('data-popover-close', key);
      closeBtn.setAttribute('title', t('host.common.close'));
      closeBtn.setAttribute('aria-label', t('host.common.close'));
      closeBtn.appendChild(createIconEl('close'));
      closeBtn.addEventListener('click', () => {
        togglePopoverImpl(pluginId, def.id, false);
      });

      actions.appendChild(gearBtn);
      actions.appendChild(closeBtn);
      head.appendChild(titleWrap);
      head.appendChild(actions);
      panelNode.appendChild(head);

      const bodyNode = doc.createElement('div');
      bodyNode.className = 'ag-panel-body';
      bodyNode.setAttribute('data-agy-slot', `popover:${key}`);
      panelNode.appendChild(bodyNode);

      shadow?.appendChild?.(panelNode);

      if (typeof def.render === 'function') {
        def.render(bodyNode);
      }

      state.popovers.set(key, {
        key,
        pluginId,
        id: def.id,
        anchorId: def.anchorId || null,
        title: titleText,
        node: panelNode,
        bodyNode,
        onToggle: def.onToggle,
        isIsolated: Boolean(def.isIsolated)
      });

      return {
        key,
        slotSelector: `[data-agy-slot="popover:${key}"]`,
        panelSelector: `[data-agy-popover="${key}"]`,
        toggle(force, opts) {
          return togglePopoverImpl(pluginId, def.id, force, opts);
        },
        dispose() {
          disposePopoverImpl(pluginId, def.id);
        }
      };
    }

    function disposePopoverImpl(pluginId, popoverId) {
      const key = `${pluginId}:${popoverId}`;
      const existing = state.popovers.get(key);
      state.popovers.delete(key);
      if (existing) {
        setAnchorButtonActive(pluginId, existing.anchorId, false);
        if (activePopoverId === key) activePopoverId = null;
        if (existing.node?.remove) existing.node.remove();
      }
      updateElevationAttr();
    }

    function registerUnitImpl(pluginId, def = {}) {
      ensureDomShell();
      if (!def.id) throw new Error('registerUnit requires id');
      const key = `${pluginId}:${def.id}`;
      const prev = state.units.get(key);
      if (prev && prev.node && prev.node !== def.node && prev.node.remove) {
        prev.node.remove();
      }

      let node = def.node;
      if (!node && doc?.createElement) {
        node = doc.createElement('button');
        node.type = 'button';
        node.className = 'ag-unit';
        node.id = `agy-unit-${pluginId}-${def.id}`;
        node.setAttribute('data-agy-slot', `unit:${key}`);
        node.setAttribute('data-plugin-id', pluginId);
        node.setAttribute('data-unit-id', def.id);
        renderUnitNodeContent(node, def);
        if (typeof def.onClick === 'function') node.addEventListener('click', def.onClick);
        if (typeof def.render === 'function') def.render(node);
      } else if (node?.setAttribute) {
        node.setAttribute('data-agy-slot', `unit:${key}`);
      }

      if (node && typeof node.addEventListener === 'function' && !boundOverflowUnitNodes.has(node)) {
        boundOverflowUnitNodes.add(node);
        node.addEventListener('click', () => {
          const unitKey = node.getAttribute?.('data-plugin-id') && node.getAttribute?.('data-unit-id')
            ? `${node.getAttribute('data-plugin-id')}:${node.getAttribute('data-unit-id')}`
            : key;
          const rec = state.units.get(unitKey) || state.units.get(key);
          if (rec?.inOverflow && overflowMenuEl && !overflowMenuEl.hidden) {
            toggleOverflowMenu(false);
          }
        });
      }

      state.units.set(key, {
        key,
        pluginId,
        id: def.id,
        order: def.order ?? 50,
        label: def.label !== undefined ? def.label : def.id,
        iconSvg: def.iconSvg || '',
        segments: Array.isArray(def.segments) ? def.segments : null,
        title: typeof def.title === 'string' ? def.title : undefined,
        badge: def.badge,
        tone: def.tone || '',
        accentColor: def.accentColor || '',
        effect: typeof def.effect === 'string' ? def.effect.trim() : '',
        node,
        inOverflow: false,
        onClick: def.onClick
      });
      state.topbarSuppressedPlugins.delete(pluginId);
      renderUnits();
      if (state.settingsMode !== 'closed') renderSettingsBody();
      return {
        key,
        slotSelector: `[data-agy-slot="unit:${key}"]`,
        dispose() {
          disposeUnitImpl(pluginId, def.id);
        }
      };
    }

    function setTopbarAvailableImpl(pluginId, available) {
      if (!pluginId) return;
      if (available) state.topbarSuppressedPlugins.delete(pluginId);
      else state.topbarSuppressedPlugins.add(pluginId);
      if (state.settingsMode !== 'closed') renderSettingsBody();
    }

    function updateUnitImpl(pluginId, unitId, patch = {}) {
      const key = `${pluginId}:${unitId}`;
      const existing = state.units.get(key);
      if (!existing) return { ok: false, error: `UNIT_NOT_FOUND: ${key}` };
      const shouldRerenderContent = (
        patch.label !== undefined ||
        patch.iconSvg !== undefined ||
        patch.segments !== undefined ||
        patch.title !== undefined ||
        patch.badge !== undefined ||
        patch.tone !== undefined ||
        patch.accentColor !== undefined ||
        patch.effect !== undefined
      );
      if (patch.label !== undefined) existing.label = patch.label;
      if (patch.iconSvg !== undefined) existing.iconSvg = patch.iconSvg;
      if (patch.segments !== undefined) existing.segments = Array.isArray(patch.segments) ? patch.segments : null;
      if (patch.title !== undefined) existing.title = patch.title;
      if (patch.badge !== undefined) existing.badge = patch.badge;
      if (patch.tone !== undefined) existing.tone = patch.tone;
      if (patch.accentColor !== undefined) existing.accentColor = patch.accentColor || '';
      if (patch.effect !== undefined) existing.effect = typeof patch.effect === 'string' ? patch.effect.trim() : '';
      if (patch.order !== undefined) existing.order = patch.order;
      if (shouldRerenderContent && existing.node) {
        renderUnitNodeContent(existing.node, existing);
      }
      renderUnits();
      return { ok: true, slotSelector: `[data-agy-slot="unit:${key}"]` };
    }

    function disposeUnitImpl(pluginId, unitId) {
      const key = `${pluginId}:${unitId}`;
      const existing = state.units.get(key);
      state.units.delete(key);
      if (existing?.node?.remove) existing.node.remove();
      if (!Array.from(state.units.values()).some((u) => u.pluginId === pluginId)) {
        state.topbarSuppressedPlugins.add(pluginId);
      }
      renderUnits();
      if (state.settingsMode !== 'closed') renderSettingsBody();
    }

    // 右侧边栏插件入口注册与动态渲染
    const RIGHT_SIDEBAR_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
    const RIGHT_SIDEBAR_VALID_TONES = new Set(['', 'accent', 'warn', 'danger']);
    const RIGHT_SIDEBAR_MIN_PANEL_WIDTH = 260;
    const RIGHT_SIDEBAR_MAX_PANEL_WIDTH = 640;
    const RIGHT_SIDEBAR_DEFAULT_PANEL_WIDTH = 360;

    function isNonEmptyLocaleOrString(val) {
      if (typeof val === 'string') return val.trim().length > 0;
      if (isPlainObject(val)) {
        return Object.values(val).some((v) => typeof v === 'string' && v.trim().length > 0);
      }
      return false;
    }

    function isValidOptionalLocaleOrString(val) {
      if (typeof val === 'string') return true;
      if (isPlainObject(val)) {
        return Object.values(val).every((v) => v === undefined || typeof v === 'string');
      }
      return false;
    }

    function validateRightSidebarEntryInput(def, opts = {}) {
      const isPatch = Boolean(opts.isPatch);
      const allowWireFlags = Boolean(opts.allowWireFlags);
      if (!isPlainObject(def)) {
        throw new TypeError(
          isPatch
            ? 'RIGHT_SIDEBAR_INVALID_PATCH: patch must be a plain object'
            : 'RIGHT_SIDEBAR_INVALID_ENTRY: entry definition must be a plain object'
        );
      }

      const out = {};
      if (!isPatch) {
        if (typeof def.id !== 'string' || !RIGHT_SIDEBAR_ID_RE.test(def.id.trim())) {
          throw new TypeError('RIGHT_SIDEBAR_INVALID_ID: id must be a non-empty identifier matching /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/');
        }
        out.id = def.id.trim();

        if (!isNonEmptyLocaleOrString(def.label)) {
          throw new TypeError('RIGHT_SIDEBAR_INVALID_LABEL: label must be a non-empty string or locale map');
        }
        out.label = typeof def.label === 'string' ? def.label.trim() : { ...def.label };
      } else if ('label' in def) {
        if (!isNonEmptyLocaleOrString(def.label)) {
          throw new TypeError('RIGHT_SIDEBAR_INVALID_LABEL: label must be a non-empty string or locale map');
        }
        out.label = typeof def.label === 'string' ? def.label.trim() : { ...def.label };
      }

      if ('title' in def) {
        if (def.title === null || def.title === undefined) {
          out.title = null;
        } else if (!isValidOptionalLocaleOrString(def.title)) {
          throw new TypeError('RIGHT_SIDEBAR_INVALID_TITLE: title must be a string or locale map');
        } else {
          out.title = typeof def.title === 'string' ? def.title.trim() : { ...def.title };
        }
      }

      if ('panelTitle' in def) {
        if (def.panelTitle === null || def.panelTitle === undefined) {
          out.panelTitle = null;
        } else if (!isValidOptionalLocaleOrString(def.panelTitle)) {
          throw new TypeError('RIGHT_SIDEBAR_INVALID_TITLE: panelTitle must be a string or locale map');
        } else {
          out.panelTitle = typeof def.panelTitle === 'string' ? def.panelTitle.trim() : { ...def.panelTitle };
        }
      }

      if ('iconSvg' in def) {
        if (def.iconSvg === null || def.iconSvg === undefined || def.iconSvg === '') {
          out.iconSvg = '';
        } else if (typeof def.iconSvg !== 'string') {
          throw new TypeError('RIGHT_SIDEBAR_INVALID_ICON: iconSvg must be a string');
        } else {
          const cleaned = sanitizeSvgMarkup(def.iconSvg);
          if (!cleaned) {
            throw new TypeError('RIGHT_SIDEBAR_INVALID_ICON: iconSvg must be valid safe <svg> markup');
          }
          out.iconSvg = cleaned;
        }
      }

      if ('icon' in def) {
        if (def.icon === null || def.icon === undefined || def.icon === '') {
          out.icon = '';
        } else if (typeof def.icon !== 'string') {
          throw new TypeError('RIGHT_SIDEBAR_INVALID_ICON: icon must be a short plain text or emoji string');
        } else {
          const trimmedIcon = def.icon.trim();
          if (/[<>]/.test(trimmedIcon) || Array.from(trimmedIcon).length > 8) {
            throw new TypeError('RIGHT_SIDEBAR_INVALID_ICON: icon must be <= 8 chars without HTML markup (use iconSvg for SVG)');
          }
          out.icon = trimmedIcon;
        }
      }

      if ('badge' in def) {
        if (def.badge === null || def.badge === undefined || def.badge === '') {
          out.badge = null;
        } else if (typeof def.badge === 'string') {
          const trimmedBadge = def.badge.trim();
          out.badge = trimmedBadge ? trimmedBadge.slice(0, 12) : null;
        } else if (typeof def.badge === 'number' && Number.isFinite(def.badge)) {
          out.badge = String(def.badge).slice(0, 12);
        } else {
          throw new TypeError('RIGHT_SIDEBAR_INVALID_BADGE: badge must be a string or finite number');
        }
      }

      if ('tone' in def) {
        if (def.tone === null || def.tone === undefined || def.tone === '') {
          out.tone = '';
        } else if (typeof def.tone !== 'string' || !RIGHT_SIDEBAR_VALID_TONES.has(def.tone.trim())) {
          throw new TypeError('RIGHT_SIDEBAR_INVALID_TONE: tone must be one of "", "accent", "warn", "danger"');
        } else {
          out.tone = def.tone.trim();
        }
      }

      if ('accentColor' in def) {
        if (def.accentColor === null || def.accentColor === undefined || def.accentColor === '') {
          out.accentColor = '';
        } else if (typeof def.accentColor !== 'string') {
          throw new TypeError('RIGHT_SIDEBAR_INVALID_ACCENT_COLOR: accentColor must be a hex color string');
        } else {
          const hex = normalizeHexColor(def.accentColor);
          if (!hex) {
            throw new TypeError('RIGHT_SIDEBAR_INVALID_ACCENT_COLOR: accentColor must be a #RGB or #RRGGBB hex color');
          }
          out.accentColor = hex;
        }
      }

      if ('order' in def) {
        if (def.order === null || def.order === undefined) {
          if (!isPatch) out.order = 50;
        } else if (typeof def.order !== 'number' || !Number.isFinite(def.order)) {
          throw new TypeError('RIGHT_SIDEBAR_INVALID_ORDER: order must be a finite number');
        } else {
          out.order = def.order;
        }
      } else if (!isPatch) {
        out.order = 50;
      }

      if ('panelWidth' in def) {
        if (def.panelWidth === null || def.panelWidth === undefined) {
          out.panelWidth = RIGHT_SIDEBAR_DEFAULT_PANEL_WIDTH;
        } else if (typeof def.panelWidth !== 'number' || !Number.isFinite(def.panelWidth) || def.panelWidth <= 0) {
          throw new TypeError('RIGHT_SIDEBAR_INVALID_PANEL_WIDTH: panelWidth must be a positive finite number');
        } else {
          out.panelWidth = Math.max(RIGHT_SIDEBAR_MIN_PANEL_WIDTH, Math.min(RIGHT_SIDEBAR_MAX_PANEL_WIDTH, Math.round(def.panelWidth)));
        }
      } else if (!isPatch) {
        out.panelWidth = RIGHT_SIDEBAR_DEFAULT_PANEL_WIDTH;
      }

      if ('command' in def) {
        if (def.command === null || def.command === undefined || def.command === '') {
          out.command = '';
        } else if (typeof def.command !== 'string' || !def.command.trim()) {
          throw new TypeError('RIGHT_SIDEBAR_INVALID_COMMAND: command must be a non-empty string');
        } else {
          out.command = def.command.trim();
        }
      }

      if ('args' in def) {
        if (def.args === null || def.args === undefined) {
          out.args = [];
        } else if (!Array.isArray(def.args)) {
          throw new TypeError('RIGHT_SIDEBAR_INVALID_ARGS: args must be an array');
        } else {
          out.args = [...def.args];
        }
      }

      for (const cbName of ['onClick', 'render', 'onToggle']) {
        if (cbName in def) {
          if (def[cbName] === null || def[cbName] === undefined) {
            out[cbName] = null;
          } else if (typeof def[cbName] !== 'function') {
            throw new TypeError(`RIGHT_SIDEBAR_INVALID_CALLBACK: ${cbName} must be a function`);
          } else {
            out[cbName] = def[cbName];
          }
        }
      }

      if (allowWireFlags) {
        if ('hasPanel' in def) out.hasPanel = Boolean(def.hasPanel);
        if ('hasAction' in def) out.hasAction = Boolean(def.hasAction);
      }

      if (!isPatch) {
        const hasPanel = typeof out.render === 'function' || Boolean(out.hasPanel);
        const hasAction = typeof out.onClick === 'function' || Boolean(out.command) || Boolean(out.hasAction);
        if (!hasPanel && !hasAction) {
          throw new TypeError('RIGHT_SIDEBAR_MISSING_ACTION: entry must provide at least one of onClick, render, or command');
        }
        out.hasPanel = hasPanel;
        out.hasAction = hasAction;
      }

      return out;
    }

    function getRightSidebarEntryMonogram(labelText) {
      const chars = Array.from(String(labelText || '').trim());
      if (chars.length === 0) return '?';
      return chars[0].toUpperCase();
    }

    function renderRightSidebarEntryNodeContent(node, rec) {
      if (!node || !doc?.createElement) return;
      clearElement(node);
      const labelText = pickLocaleText(rec.label, rec.id);
      const titleText = rec.title ? pickLocaleText(rec.title, labelText) : labelText;

      if (rec.iconSvg) {
        const iconSpan = doc.createElement('span');
        iconSpan.className = 'ag-right-entry-icon';
        if (mountSafeSvg(iconSpan, rec.iconSvg)) {
          node.appendChild(iconSpan);
        } else {
          const txtSpan = doc.createElement('span');
          txtSpan.className = 'ag-right-entry-icon-text';
          txtSpan.textContent = rec.icon || getRightSidebarEntryMonogram(labelText);
          node.appendChild(txtSpan);
        }
      } else {
        const txtSpan = doc.createElement('span');
        txtSpan.className = 'ag-right-entry-icon-text';
        txtSpan.textContent = rec.icon || getRightSidebarEntryMonogram(labelText);
        node.appendChild(txtSpan);
      }

      if (rec.badge !== null && rec.badge !== undefined && String(rec.badge) !== '') {
        const badgeSpan = doc.createElement('span');
        badgeSpan.className = 'ag-right-entry-badge';
        badgeSpan.textContent = String(rec.badge);
        node.appendChild(badgeSpan);
      }

      node.setAttribute('title', titleText);
      node.setAttribute('aria-label', labelText);
      node.setAttribute('data-active', activeRightSidebarEntryKey === rec.key ? 'true' : 'false');
      if (rec.hasPanel) {
        node.setAttribute('aria-pressed', activeRightSidebarEntryKey === rec.key ? 'true' : 'false');
      } else {
        node.removeAttribute?.('aria-pressed');
      }

      if (rec.tone) {
        node.setAttribute('data-tone', rec.tone);
      } else {
        node.removeAttribute?.('data-tone');
      }

      if (rec.accentColor) {
        node.setAttribute('data-custom-color', rec.accentColor);
        node.style?.setProperty?.('--ag-right-entry-custom-color', rec.accentColor);
        node.style?.setProperty?.('--ag-right-entry-custom-border', hexToRgbaSafe(rec.accentColor, 0.45));
        node.style?.setProperty?.('--ag-right-entry-custom-bg', hexToRgbaSafe(rec.accentColor, 0.14));
      } else {
        node.removeAttribute?.('data-custom-color');
        node.style?.removeProperty?.('--ag-right-entry-custom-color');
        node.style?.removeProperty?.('--ag-right-entry-custom-border');
        node.style?.removeProperty?.('--ag-right-entry-custom-bg');
      }
    }

    function syncRightSidebarPanelHeader(rec) {
      if (!rightSidebarPanelEl || !rec) return;
      const labelText = pickLocaleText(rec.label, rec.id);
      const panelTitleText = rec.panelTitle ? pickLocaleText(rec.panelTitle, labelText) : labelText;
      if (rightSidebarPanelTitleEl) {
        rightSidebarPanelTitleEl.textContent = panelTitleText;
      }
      if (rightSidebarPanelIconEl) {
        clearElement(rightSidebarPanelIconEl);
        if (rec.iconSvg && mountSafeSvg(rightSidebarPanelIconEl, rec.iconSvg)) {
          setHidden(rightSidebarPanelIconEl, false);
        } else if (rec.icon) {
          rightSidebarPanelIconEl.textContent = rec.icon;
          setHidden(rightSidebarPanelIconEl, false);
        } else {
          setHidden(rightSidebarPanelIconEl, true);
        }
      }
      if (rightSidebarPanelSettingsBtnEl) {
        rightSidebarPanelSettingsBtnEl.setAttribute('data-right-panel-settings', rec.pluginId);
      }
      rightSidebarPanelEl.setAttribute('data-active-entry', rec.key);
      rightSidebarPanelEl.setAttribute('data-plugin-id', rec.pluginId);
      rightSidebarPanelEl.style?.setProperty?.('--ag-right-panel-width', `${rec.panelWidth || RIGHT_SIDEBAR_DEFAULT_PANEL_WIDTH}px`);
    }

    function renderRightSidebarEntries() {
      if (!rightSidebarRailEl) return;
      const ordered = Array.from(state.rightSidebarEntries.values()).sort((a, b) => {
        const diff = (a.order ?? 50) - (b.order ?? 50);
        return diff !== 0 ? diff : (a.seq - b.seq);
      });
      if (ordered.length === 0) {
        setHidden(rightSidebarRailEl, true);
        rightSidebarRailEl.setAttribute('data-entry-count', '0');
        return;
      }
      for (const rec of ordered) {
        if (rec.buttonNode) {
          renderRightSidebarEntryNodeContent(rec.buttonNode, rec);
          rightSidebarRailEl.appendChild?.(rec.buttonNode);
        }
      }
      rightSidebarRailEl.setAttribute('data-entry-count', String(ordered.length));
      setHidden(rightSidebarRailEl, false);
      if (activeRightSidebarEntryKey) {
        const activeRec = state.rightSidebarEntries.get(activeRightSidebarEntryKey);
        if (activeRec) syncRightSidebarPanelHeader(activeRec);
      }
    }

    function invokeRightSidebarRender(rec) {
      if (!rec || !rec.hasPanel || !rec.panelBodyNode || rec.isIsolated) return;
      if (typeof rec.render !== 'function' || rec.panelRendered) return;
      rec.panelRendered = true;
      const renderCtx = {
        id: rec.id,
        fullId: rec.key,
        pluginId: rec.pluginId,
        close: () => toggleRightSidebarEntryImpl(rec.pluginId, rec.id, false),
        update: (patch) => updateRightSidebarEntryImpl(rec.pluginId, rec.id, patch)
      };
      try {
        const cleanup = rec.render(rec.panelBodyNode, renderCtx);
        if (typeof cleanup === 'function') rec.renderCleanup = cleanup;
      } catch (err) {
        recordPluginRuntimeError(rec.pluginId, err);
      }
    }

    function runRightSidebarRenderCleanup(rec) {
      if (!rec) return;
      if (typeof rec.renderCleanup === 'function') {
        const fn = rec.renderCleanup;
        rec.renderCleanup = null;
        try { fn(); } catch (err) { recordPluginRuntimeError(rec.pluginId, err); }
      }
      rec.panelRendered = false;
      if (rec.panelBodyNode) {
        clearElement(rec.panelBodyNode);
      }
    }

    function closeRightSidebarPanel(opts = {}) {
      const prevKey = activeRightSidebarEntryKey;
      if (!prevKey) {
        if (rightSidebarPanelEl && !rightSidebarPanelEl.hidden) {
          setHidden(rightSidebarPanelEl, true);
          updateElevationAttr();
        }
        return false;
      }
      activeRightSidebarEntryKey = null;
      const prevRec = state.rightSidebarEntries.get(prevKey);
      if (prevRec) {
        if (prevRec.panelBodyNode) setHidden(prevRec.panelBodyNode, true);
        if (prevRec.buttonNode) {
          prevRec.buttonNode.setAttribute('data-active', 'false');
          if (prevRec.hasPanel) prevRec.buttonNode.setAttribute('aria-pressed', 'false');
        }
      }
      if (rightSidebarPanelEl) {
        setHidden(rightSidebarPanelEl, true);
        rightSidebarPanelEl.removeAttribute?.('data-active-entry');
        rightSidebarPanelEl.removeAttribute?.('data-plugin-id');
      }
      updateElevationAttr();
      if (prevRec && opts.silent !== true) {
        if (typeof prevRec.onToggle === 'function') {
          try { prevRec.onToggle(false); } catch (err) { recordPluginRuntimeError(prevRec.pluginId, err); }
        }
        if (prevRec.isIsolated) {
          dispatchToIsolated({
            event: 'rightSidebar.toggle',
            pluginId: prevRec.pluginId,
            entryId: prevRec.id,
            open: false,
            panelSlotSelector: prevRec.panelSlotSelector
          });
        }
      }
      return true;
    }

    function toggleRightSidebarEntryImpl(pluginId, entryId, force) {
      const key = `${pluginId}:${entryId}`;
      const rec = state.rightSidebarEntries.get(key);
      if (!rec || !rec.hasPanel) return false;
      ensureDomShell();
      const currentlyOpen = activeRightSidebarEntryKey === key && rightSidebarPanelEl && !rightSidebarPanelEl.hidden;
      const nextOpen = typeof force === 'boolean' ? force : !currentlyOpen;
      if (!nextOpen) {
        if (currentlyOpen) closeRightSidebarPanel();
        return false;
      }

      if (activeRightSidebarEntryKey && activeRightSidebarEntryKey !== key) {
        closeRightSidebarPanel();
      }
      closeAllPopovers('__right_sidebar__');

      activeRightSidebarEntryKey = key;
      for (const other of state.rightSidebarEntries.values()) {
        if (other.panelBodyNode) {
          setHidden(other.panelBodyNode, other.key !== key);
        }
        if (other.buttonNode) {
          const isAct = other.key === key;
          other.buttonNode.setAttribute('data-active', isAct ? 'true' : 'false');
          if (other.hasPanel) other.buttonNode.setAttribute('aria-pressed', isAct ? 'true' : 'false');
        }
      }
      syncRightSidebarPanelHeader(rec);
      if (rightSidebarPanelEl) {
        setHidden(rightSidebarPanelEl, false);
      }
      invokeRightSidebarRender(rec);
      updateElevationAttr();

      if (!currentlyOpen) {
        if (typeof rec.onToggle === 'function') {
          try { rec.onToggle(true); } catch (err) { recordPluginRuntimeError(rec.pluginId, err); }
        }
        if (rec.isIsolated) {
          dispatchToIsolated({
            event: 'rightSidebar.toggle',
            pluginId: rec.pluginId,
            entryId: rec.id,
            open: true,
            panelSlotSelector: rec.panelSlotSelector
          });
        }
      }
      return true;
    }

    function handleRightSidebarEntryClick(rec) {
      if (!rec) return;
      let open = false;
      if (rec.hasPanel) {
        open = toggleRightSidebarEntryImpl(rec.pluginId, rec.id);
      }
      if (typeof rec.onClick === 'function') {
        const clickCtx = {
          id: rec.id,
          fullId: rec.key,
          pluginId: rec.pluginId,
          open,
          toggle: (force) => toggleRightSidebarEntryImpl(rec.pluginId, rec.id, force),
          update: (patch) => updateRightSidebarEntryImpl(rec.pluginId, rec.id, patch)
        };
        try {
          const maybePromise = rec.onClick(clickCtx);
          if (maybePromise && typeof maybePromise.catch === 'function') {
            maybePromise.catch((err) => recordPluginRuntimeError(rec.pluginId, err));
          }
        } catch (err) {
          recordPluginRuntimeError(rec.pluginId, err);
        }
      }
      if (rec.isIsolated && rec.hasAction) {
        dispatchToIsolated({
          event: 'rightSidebar.click',
          pluginId: rec.pluginId,
          entryId: rec.id,
          open
        });
      }
      if (rec.command) {
        void Promise.resolve(executeCommand(rec.pluginId, rec.command, rec.args || []))
          .catch((err) => recordPluginRuntimeError(rec.pluginId, err));
      }
    }

    function createRightSidebarPanelSlot(rec) {
      if (!doc?.createElement || !rightSidebarPanelBodyEl) return null;
      const slot = doc.createElement('div');
      slot.className = 'ag-right-panel-slot';
      slot.setAttribute('data-agy-slot', `right-sidebar-panel:${rec.key}`);
      slot.setAttribute('data-plugin-id', rec.pluginId);
      slot.setAttribute('data-entry-id', rec.id);
      setHidden(slot, true);
      rightSidebarPanelBodyEl.appendChild(slot);
      return slot;
    }

    function registerRightSidebarEntryImpl(pluginId, def = {}, opts = {}) {
      if (!pluginId || typeof pluginId !== 'string') {
        throw new TypeError('RIGHT_SIDEBAR_INVALID_PLUGIN: pluginId is required');
      }
      const normalized = validateRightSidebarEntryInput(def, {
        isPatch: false,
        allowWireFlags: Boolean(opts.isIsolated)
      });
      const key = `${pluginId}:${normalized.id}`;
      if (state.rightSidebarEntries.has(key)) {
        throw new Error(`RIGHT_SIDEBAR_DUPLICATE_ENTRY: entry "${normalized.id}" is already registered for plugin "${pluginId}"`);
      }

      ensureDomShell();

      const slotSelector = `[data-agy-slot="right-sidebar-entry:${key}"]`;
      const panelSlotSelector = normalized.hasPanel ? `[data-agy-slot="right-sidebar-panel:${key}"]` : null;

      const rec = {
        key,
        pluginId,
        id: normalized.id,
        seq: ++rightSidebarSeq,
        label: normalized.label,
        title: normalized.title ?? null,
        panelTitle: normalized.panelTitle ?? null,
        iconSvg: normalized.iconSvg || '',
        icon: normalized.icon || '',
        badge: normalized.badge ?? null,
        tone: normalized.tone || '',
        accentColor: normalized.accentColor || '',
        order: normalized.order ?? 50,
        panelWidth: normalized.panelWidth ?? RIGHT_SIDEBAR_DEFAULT_PANEL_WIDTH,
        command: normalized.command || '',
        args: normalized.args || [],
        onClick: normalized.onClick || null,
        render: normalized.render || null,
        onToggle: normalized.onToggle || null,
        hasPanel: normalized.hasPanel,
        hasAction: normalized.hasAction,
        isIsolated: Boolean(opts.isIsolated),
        slotSelector,
        panelSlotSelector,
        buttonNode: null,
        panelBodyNode: null,
        panelRendered: false,
        renderCleanup: null
      };

      if (doc?.createElement) {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'ag-right-entry';
        btn.id = `agy-right-entry-${pluginId}-${normalized.id}`;
        btn.setAttribute('data-agy-slot', `right-sidebar-entry:${key}`);
        btn.setAttribute('data-plugin-id', pluginId);
        btn.setAttribute('data-entry-id', normalized.id);
        btn.addEventListener('click', () => handleRightSidebarEntryClick(rec));
        rec.buttonNode = btn;
      }

      if (rec.hasPanel) {
        rec.panelBodyNode = createRightSidebarPanelSlot(rec);
      }

      state.rightSidebarEntries.set(key, rec);
      renderRightSidebarEntries();

      return {
        id: rec.id,
        fullId: key,
        slotSelector,
        panelSlotSelector,
        update(patch) {
          return updateRightSidebarEntryImpl(pluginId, rec.id, patch);
        },
        toggle(force) {
          return toggleRightSidebarEntryImpl(pluginId, rec.id, force);
        },
        dispose() {
          return unregisterRightSidebarEntryImpl(pluginId, rec.id);
        }
      };
    }

    function updateRightSidebarEntryImpl(pluginId, entryId, patch = {}, opts = {}) {
      if (typeof entryId !== 'string' || !entryId.trim()) {
        throw new TypeError('RIGHT_SIDEBAR_INVALID_ID: entryId must be a non-empty string');
      }
      const normalizedPatch = validateRightSidebarEntryInput(patch, {
        isPatch: true,
        allowWireFlags: Boolean(opts.isIsolated)
      });
      const cleanId = entryId.trim();
      const key = `${pluginId}:${cleanId}`;
      const rec = state.rightSidebarEntries.get(key);
      if (!rec) {
        return { ok: false, error: `RIGHT_SIDEBAR_ENTRY_NOT_FOUND: ${key}` };
      }

      const nextRender = ('render' in normalizedPatch) ? normalizedPatch.render : rec.render;
      const nextOnClick = ('onClick' in normalizedPatch) ? normalizedPatch.onClick : rec.onClick;
      const nextCommand = ('command' in normalizedPatch) ? normalizedPatch.command : rec.command;
      const nextHasPanel = ('hasPanel' in normalizedPatch)
        ? normalizedPatch.hasPanel
        : (rec.isIsolated ? rec.hasPanel : typeof nextRender === 'function');
      const nextHasAction = ('hasAction' in normalizedPatch)
        ? normalizedPatch.hasAction
        : (rec.isIsolated ? (rec.hasAction || Boolean(nextCommand)) : (typeof nextOnClick === 'function' || Boolean(nextCommand)));

      if (!nextHasPanel && !nextHasAction) {
        throw new TypeError('RIGHT_SIDEBAR_MISSING_ACTION: cannot remove the only action/render from an entry');
      }

      if ('label' in normalizedPatch) rec.label = normalizedPatch.label;
      if ('title' in normalizedPatch) rec.title = normalizedPatch.title;
      if ('panelTitle' in normalizedPatch) rec.panelTitle = normalizedPatch.panelTitle;
      if ('iconSvg' in normalizedPatch) rec.iconSvg = normalizedPatch.iconSvg;
      if ('icon' in normalizedPatch) rec.icon = normalizedPatch.icon;
      if ('badge' in normalizedPatch) rec.badge = normalizedPatch.badge;
      if ('tone' in normalizedPatch) rec.tone = normalizedPatch.tone;
      if ('accentColor' in normalizedPatch) rec.accentColor = normalizedPatch.accentColor;
      if ('order' in normalizedPatch) rec.order = normalizedPatch.order;
      if ('panelWidth' in normalizedPatch) rec.panelWidth = normalizedPatch.panelWidth;
      if ('command' in normalizedPatch) rec.command = normalizedPatch.command;
      if ('args' in normalizedPatch) rec.args = normalizedPatch.args;
      if ('onClick' in normalizedPatch) rec.onClick = normalizedPatch.onClick;
      if ('onToggle' in normalizedPatch) rec.onToggle = normalizedPatch.onToggle;

      const renderChanged = ('render' in normalizedPatch) && normalizedPatch.render !== rec.render;
      if ('render' in normalizedPatch) rec.render = normalizedPatch.render;
      rec.hasPanel = nextHasPanel;
      rec.hasAction = nextHasAction;

      if (rec.hasPanel && !rec.panelBodyNode) {
        ensureDomShell();
        rec.panelBodyNode = createRightSidebarPanelSlot(rec);
        rec.panelSlotSelector = `[data-agy-slot="right-sidebar-panel:${key}"]`;
      } else if (!rec.hasPanel && rec.panelBodyNode) {
        if (activeRightSidebarEntryKey === key) {
          closeRightSidebarPanel();
        }
        runRightSidebarRenderCleanup(rec);
        rec.panelBodyNode.remove?.();
        rec.panelBodyNode = null;
        rec.panelSlotSelector = null;
      } else if (renderChanged && rec.hasPanel) {
        runRightSidebarRenderCleanup(rec);
        if (activeRightSidebarEntryKey === key && rightSidebarPanelEl && !rightSidebarPanelEl.hidden) {
          invokeRightSidebarRender(rec);
        }
      }

      renderRightSidebarEntries();
      return {
        ok: true,
        id: rec.id,
        fullId: key,
        slotSelector: rec.slotSelector,
        panelSlotSelector: rec.panelSlotSelector
      };
    }

    function unregisterRightSidebarEntryImpl(pluginId, entryId) {
      if (typeof entryId !== 'string' || !entryId.trim()) return false;
      const key = `${pluginId}:${entryId.trim()}`;
      const rec = state.rightSidebarEntries.get(key);
      if (!rec) return false;
      if (activeRightSidebarEntryKey === key) {
        closeRightSidebarPanel();
      }
      runRightSidebarRenderCleanup(rec);
      state.rightSidebarEntries.delete(key);
      rec.buttonNode?.remove?.();
      rec.panelBodyNode?.remove?.();
      renderRightSidebarEntries();
      updateElevationAttr();
      return true;
    }

    function listRightSidebarEntriesImpl(pluginId = null) {
      const list = [];
      for (const rec of state.rightSidebarEntries.values()) {
        if (pluginId && rec.pluginId !== pluginId) continue;
        const labelText = pickLocaleText(rec.label, rec.id);
        const titleText = rec.title ? pickLocaleText(rec.title, labelText) : labelText;
        list.push({
          id: rec.id,
          fullId: rec.key,
          pluginId: rec.pluginId,
          label: labelText,
          title: titleText,
          badge: rec.badge ?? null,
          tone: rec.tone || '',
          order: rec.order ?? 50,
          active: activeRightSidebarEntryKey === rec.key && Boolean(rightSidebarPanelEl && !rightSidebarPanelEl.hidden),
          hasPanel: Boolean(rec.hasPanel)
        });
      }
      list.sort((a, b) => (a.order - b.order) || a.fullId.localeCompare(b.fullId));
      return list;
    }

    // 原生设置页面内容与按钮注入扩展能力（ctx.settingsPage）
    const SETTINGS_PAGE_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
    const SETTINGS_PAGE_VALID_TONES = new Set(['', 'accent', 'warn', 'danger']);
    const SETTINGS_PAGE_VALID_VARIANTS = new Set(['primary', 'secondary', 'ghost']);
    const SETTINGS_PAGE_VALID_KINDS = new Set(['auto', 'card', 'button', 'custom']);
    const SETTINGS_PAGE_VALID_PLACEMENTS = new Set(['top', 'bottom', 'afterHeader', 'beforeAnchor', 'afterAnchor']);

    const PROJECT_SUBTITLE_RES = [
      /^manage project folders(?:,\s*agent settings,?)?\s*and (?:settings|permissions)\.?$/i,
      /^管理项目文件夹(?:与设置|、智能体设置与权限|、代理设置与权限|與設定)[。.]?$/,
      /^プロジェクトフォルダー(?:と設定|、エージェント設定)/,
      /^프로젝트 폴더(?: 및 설정|,\s*에이전트 설정)/,
      /^administra las carpetas(?: y la configuración| de proyectos)/i,
      /^g[ée]re[zr] les dossiers(?: et les param[èe]tres| du projet)/i,
      /^gestisci le cartelle(?: e le impostazioni| del progetto)/i,
      /^gerenci[ea]r? as pastas(?: e configura[çc][õo]es| do projeto)/i,
      /^управление папками проекта/i
    ];
    const PROJECT_FOLDERS_HEADING_RE = /^(?:project folders|项目文件夹|專案資料夾|プロジェクトフォルダー|프로젝트 폴더|carpetas del proyecto|dossiers du projet|cartelle del progetto|pastas do projeto|папки проекта)$/i;
    const ADD_PROJECT_FOLDER_BTN_RE = /^(?:\+\s*)?(?:add project folder|add folder|添加项目文件夹|添加文件夹|新增專案資料夾|プロジェクトフォルダーを追加|프로젝트 폴더 추가)$/i;
    const PROJECT_NAV_GROUP_HEADING_RE = /^(?:projects|workspaces|项目|專案|工作区|工作區|プロジェクト|프로젝트)$/i;
    const NON_PROJECT_NAV_GROUP_RE = /^(?:settings|not in project|设置|設定|未归属项目|未歸屬專案)$/i;
    const POSIX_FOLDER_PATH_RE = /^(?:~\/|\/(?!\/))[^\r\n<>:"|?*]{1,500}$/;
    const WIN_FOLDER_PATH_RE = /^[A-Za-z]:[\\/][^\r\n<>:"|?*]{1,500}$/;

    function normalizeStringListOpt(val, fieldName) {
      if (val === null || val === undefined) return [];
      if (typeof val === 'string') {
        const clean = val.trim();
        return clean ? [clean] : [];
      }
      if (Array.isArray(val)) {
        const out = [];
        for (const item of val) {
          if (typeof item !== 'string' || !item.trim()) {
            throw new TypeError(`SETTINGS_PAGE_INVALID_TARGET: ${fieldName} entries must be non-empty strings`);
          }
          out.push(item.trim());
        }
        return out;
      }
      throw new TypeError(`SETTINGS_PAGE_INVALID_TARGET: ${fieldName} must be a string or string[]`);
    }

    function validateSettingsPageTarget(target) {
      if (target === null || target === undefined) {
        return { page: 'any', selector: '', textMatch: [], navMatch: [], placement: 'afterHeader' };
      }
      if (!isPlainObject(target)) {
        throw new TypeError('SETTINGS_PAGE_INVALID_TARGET: target must be a plain object');
      }
      const out = {
        page: 'any',
        selector: '',
        textMatch: [],
        navMatch: [],
        placement: 'afterHeader'
      };
      if (target.page !== undefined && target.page !== null && target.page !== '') {
        if (typeof target.page !== 'string' || !target.page.trim()) {
          throw new TypeError('SETTINGS_PAGE_INVALID_TARGET: target.page must be a non-empty string');
        }
        out.page = target.page.trim();
      }
      if (target.selector !== undefined && target.selector !== null && target.selector !== '') {
        if (typeof target.selector !== 'string' || !target.selector.trim()) {
          throw new TypeError('SETTINGS_PAGE_INVALID_TARGET: target.selector must be a non-empty string');
        }
        out.selector = target.selector.trim();
      }
      if ('textMatch' in target) {
        out.textMatch = normalizeStringListOpt(target.textMatch, 'target.textMatch');
      }
      if ('navMatch' in target) {
        out.navMatch = normalizeStringListOpt(target.navMatch, 'target.navMatch');
      }
      if (target.placement !== undefined && target.placement !== null && target.placement !== '') {
        if (typeof target.placement !== 'string' || !SETTINGS_PAGE_VALID_PLACEMENTS.has(target.placement.trim())) {
          throw new TypeError('SETTINGS_PAGE_INVALID_TARGET: target.placement must be one of "top", "bottom", "afterHeader", "beforeAnchor", "afterAnchor"');
        }
        out.placement = target.placement.trim();
      }
      return out;
    }

    function validateSettingsPageButtonInput(btn, idx, allowWireFlags) {
      if (!isPlainObject(btn)) {
        throw new TypeError(`SETTINGS_PAGE_INVALID_BUTTON: buttons[${idx}] must be a plain object`);
      }
      const rawId = btn.id !== undefined ? btn.id : `btn-${idx + 1}`;
      if (typeof rawId !== 'string' || !SETTINGS_PAGE_ID_RE.test(rawId.trim())) {
        throw new TypeError(`SETTINGS_PAGE_INVALID_BUTTON: buttons[${idx}].id must be a valid identifier`);
      }
      if (!isNonEmptyLocaleOrString(btn.label)) {
        throw new TypeError(`SETTINGS_PAGE_INVALID_BUTTON: buttons[${idx}].label must be a non-empty string or locale map`);
      }
      const out = {
        id: rawId.trim(),
        label: typeof btn.label === 'string' ? btn.label.trim() : { ...btn.label },
        title: null,
        iconSvg: '',
        icon: '',
        variant: 'secondary',
        tone: '',
        disabled: Boolean(btn.disabled),
        command: '',
        args: [],
        onClick: null,
        hasAction: false
      };
      if (btn.title !== undefined && btn.title !== null) {
        if (!isValidOptionalLocaleOrString(btn.title)) {
          throw new TypeError(`SETTINGS_PAGE_INVALID_BUTTON: buttons[${idx}].title must be a string or locale map`);
        }
        out.title = typeof btn.title === 'string' ? btn.title.trim() : { ...btn.title };
      }
      if (btn.iconSvg !== undefined && btn.iconSvg !== null && btn.iconSvg !== '') {
        if (typeof btn.iconSvg !== 'string') {
          throw new TypeError(`SETTINGS_PAGE_INVALID_ICON: buttons[${idx}].iconSvg must be a string`);
        }
        const cleaned = sanitizeSvgMarkup(btn.iconSvg);
        if (!cleaned) {
          throw new TypeError(`SETTINGS_PAGE_INVALID_ICON: buttons[${idx}].iconSvg must be valid safe <svg> markup`);
        }
        out.iconSvg = cleaned;
      }
      if (btn.icon !== undefined && btn.icon !== null && btn.icon !== '') {
        if (typeof btn.icon !== 'string') {
          throw new TypeError(`SETTINGS_PAGE_INVALID_ICON: buttons[${idx}].icon must be a short plain text or emoji string`);
        }
        const trimmedIcon = btn.icon.trim();
        if (/[<>]/.test(trimmedIcon) || Array.from(trimmedIcon).length > 8) {
          throw new TypeError(`SETTINGS_PAGE_INVALID_ICON: buttons[${idx}].icon must be <= 8 chars without HTML markup`);
        }
        out.icon = trimmedIcon;
      }
      if (btn.variant !== undefined && btn.variant !== null && btn.variant !== '') {
        if (typeof btn.variant !== 'string' || !SETTINGS_PAGE_VALID_VARIANTS.has(btn.variant.trim())) {
          throw new TypeError(`SETTINGS_PAGE_INVALID_BUTTON: buttons[${idx}].variant must be one of "primary", "secondary", "ghost"`);
        }
        out.variant = btn.variant.trim();
      }
      if (btn.tone !== undefined && btn.tone !== null && btn.tone !== '') {
        if (typeof btn.tone !== 'string' || !SETTINGS_PAGE_VALID_TONES.has(btn.tone.trim())) {
          throw new TypeError(`SETTINGS_PAGE_INVALID_TONE: buttons[${idx}].tone must be one of "", "accent", "warn", "danger"`);
        }
        out.tone = btn.tone.trim();
      }
      if (btn.command !== undefined && btn.command !== null && btn.command !== '') {
        if (typeof btn.command !== 'string' || !btn.command.trim()) {
          throw new TypeError(`SETTINGS_PAGE_INVALID_COMMAND: buttons[${idx}].command must be a non-empty string`);
        }
        out.command = btn.command.trim();
      }
      if (btn.args !== undefined && btn.args !== null) {
        if (!Array.isArray(btn.args)) {
          throw new TypeError(`SETTINGS_PAGE_INVALID_ARGS: buttons[${idx}].args must be an array`);
        }
        out.args = [...btn.args];
      }
      if (btn.onClick !== undefined && btn.onClick !== null) {
        if (typeof btn.onClick !== 'function') {
          throw new TypeError(`SETTINGS_PAGE_INVALID_CALLBACK: buttons[${idx}].onClick must be a function`);
        }
        out.onClick = btn.onClick;
      }
      if (allowWireFlags && 'hasAction' in btn) {
        out.hasAction = Boolean(btn.hasAction);
      } else {
        out.hasAction = typeof out.onClick === 'function' || Boolean(out.command);
      }
      if (!out.hasAction && !out.command) {
        throw new TypeError(`SETTINGS_PAGE_MISSING_ACTION: buttons[${idx}] must provide onClick or command`);
      }
      return out;
    }

    function validateSettingsPageInjectionInput(def, opts = {}) {
      const isPatch = Boolean(opts.isPatch);
      const allowWireFlags = Boolean(opts.allowWireFlags);
      if (!isPlainObject(def)) {
        throw new TypeError(
          isPatch
            ? 'SETTINGS_PAGE_INVALID_PATCH: patch must be a plain object'
            : 'SETTINGS_PAGE_INVALID_ENTRY: injection definition must be a plain object'
        );
      }
      const out = {};
      if (!isPatch) {
        if (typeof def.id !== 'string' || !SETTINGS_PAGE_ID_RE.test(def.id.trim())) {
          throw new TypeError('SETTINGS_PAGE_INVALID_ID: id must be a non-empty identifier matching /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/');
        }
        out.id = def.id.trim();
        out.target = validateSettingsPageTarget(def.target);
        out.order = 50;
        out.kind = 'auto';
      } else if ('target' in def) {
        out.target = validateSettingsPageTarget(def.target);
      }

      if ('kind' in def) {
        if (def.kind === null || def.kind === undefined || def.kind === '') {
          out.kind = 'auto';
        } else if (typeof def.kind !== 'string' || !SETTINGS_PAGE_VALID_KINDS.has(def.kind.trim())) {
          throw new TypeError('SETTINGS_PAGE_INVALID_KIND: kind must be one of "auto", "card", "button", "custom"');
        } else {
          out.kind = def.kind.trim();
        }
      }

      if ('order' in def) {
        if (def.order === null || def.order === undefined) {
          if (!isPatch) out.order = 50;
        } else if (typeof def.order !== 'number' || !Number.isFinite(def.order)) {
          throw new TypeError('SETTINGS_PAGE_INVALID_ORDER: order must be a finite number');
        } else {
          out.order = def.order;
        }
      }

      for (const textField of ['title', 'description', 'content', 'label']) {
        if (textField in def) {
          if (def[textField] === null || def[textField] === undefined) {
            out[textField] = null;
          } else if (!isValidOptionalLocaleOrString(def[textField])) {
            throw new TypeError(`SETTINGS_PAGE_INVALID_TEXT: ${textField} must be a string or locale map`);
          } else {
            out[textField] = typeof def[textField] === 'string' ? def[textField].trim() : { ...def[textField] };
          }
        }
      }

      if ('badge' in def) {
        if (def.badge === null || def.badge === undefined || def.badge === '') {
          out.badge = null;
        } else if (typeof def.badge === 'string') {
          const trimmed = def.badge.trim();
          out.badge = trimmed ? trimmed.slice(0, 24) : null;
        } else if (typeof def.badge === 'number' && Number.isFinite(def.badge)) {
          out.badge = String(def.badge).slice(0, 24);
        } else {
          throw new TypeError('SETTINGS_PAGE_INVALID_BADGE: badge must be a string or finite number');
        }
      }

      if ('iconSvg' in def) {
        if (def.iconSvg === null || def.iconSvg === undefined || def.iconSvg === '') {
          out.iconSvg = '';
        } else if (typeof def.iconSvg !== 'string') {
          throw new TypeError('SETTINGS_PAGE_INVALID_ICON: iconSvg must be a string');
        } else {
          const cleaned = sanitizeSvgMarkup(def.iconSvg);
          if (!cleaned) {
            throw new TypeError('SETTINGS_PAGE_INVALID_ICON: iconSvg must be valid safe <svg> markup');
          }
          out.iconSvg = cleaned;
        }
      }

      if ('icon' in def) {
        if (def.icon === null || def.icon === undefined || def.icon === '') {
          out.icon = '';
        } else if (typeof def.icon !== 'string') {
          throw new TypeError('SETTINGS_PAGE_INVALID_ICON: icon must be a short plain text or emoji string');
        } else {
          const trimmed = def.icon.trim();
          if (/[<>]/.test(trimmed) || Array.from(trimmed).length > 8) {
            throw new TypeError('SETTINGS_PAGE_INVALID_ICON: icon must be <= 8 chars without HTML markup');
          }
          out.icon = trimmed;
        }
      }

      if ('tone' in def) {
        if (def.tone === null || def.tone === undefined || def.tone === '') {
          out.tone = '';
        } else if (typeof def.tone !== 'string' || !SETTINGS_PAGE_VALID_TONES.has(def.tone.trim())) {
          throw new TypeError('SETTINGS_PAGE_INVALID_TONE: tone must be one of "", "accent", "warn", "danger"');
        } else {
          out.tone = def.tone.trim();
        }
      }

      if ('accentColor' in def) {
        if (def.accentColor === null || def.accentColor === undefined || def.accentColor === '') {
          out.accentColor = '';
        } else if (typeof def.accentColor !== 'string') {
          throw new TypeError('SETTINGS_PAGE_INVALID_ACCENT_COLOR: accentColor must be a hex color string');
        } else {
          const hex = normalizeHexColor(def.accentColor);
          if (!hex) {
            throw new TypeError('SETTINGS_PAGE_INVALID_ACCENT_COLOR: accentColor must be a #RGB or #RRGGBB hex color');
          }
          out.accentColor = hex;
        }
      }

      if ('command' in def) {
        if (def.command === null || def.command === undefined || def.command === '') {
          out.command = '';
        } else if (typeof def.command !== 'string' || !def.command.trim()) {
          throw new TypeError('SETTINGS_PAGE_INVALID_COMMAND: command must be a non-empty string');
        } else {
          out.command = def.command.trim();
        }
      }

      if ('args' in def) {
        if (def.args === null || def.args === undefined) {
          out.args = [];
        } else if (!Array.isArray(def.args)) {
          throw new TypeError('SETTINGS_PAGE_INVALID_ARGS: args must be an array');
        } else {
          out.args = [...def.args];
        }
      }

      for (const cbName of ['onClick', 'render', 'onMount', 'onUnmount']) {
        if (cbName in def) {
          if (def[cbName] === null || def[cbName] === undefined) {
            out[cbName] = null;
          } else if (typeof def[cbName] !== 'function') {
            throw new TypeError(`SETTINGS_PAGE_INVALID_CALLBACK: ${cbName} must be a function`);
          } else {
            out[cbName] = def[cbName];
          }
        }
      }

      const hasButtonsInput = ('buttons' in def) || ('button' in def);
      if (hasButtonsInput) {
        let rawList = [];
        if ('buttons' in def && def.buttons !== null && def.buttons !== undefined) {
          if (!Array.isArray(def.buttons)) {
            throw new TypeError('SETTINGS_PAGE_INVALID_BUTTON: buttons must be an array');
          }
          rawList = def.buttons;
        } else if ('button' in def && def.button !== null && def.button !== undefined) {
          rawList = [def.button];
        }
        const seenBtnIds = new Set();
        out.buttons = rawList.map((b, i) => {
          const parsed = validateSettingsPageButtonInput(b, i, allowWireFlags);
          if (seenBtnIds.has(parsed.id)) {
            throw new TypeError(`SETTINGS_PAGE_INVALID_BUTTON: duplicate button id "${parsed.id}"`);
          }
          seenBtnIds.add(parsed.id);
          return parsed;
        });
      } else if (!isPatch && (out.label || out.onClick || out.command || (allowWireFlags && def.hasDirectAction))) {
        if (out.onClick || out.command || (allowWireFlags && def.hasDirectAction)) {
          const fallbackLabel = out.label || out.title || out.id;
          out.buttons = [
            validateSettingsPageButtonInput({
              id: 'primary',
              label: fallbackLabel,
              iconSvg: out.iconSvg || '',
              icon: out.icon || '',
              variant: 'primary',
              tone: out.tone || '',
              command: out.command || '',
              args: out.args || [],
              onClick: out.onClick || null,
              ...(allowWireFlags ? { hasAction: Boolean(def.hasDirectAction || out.command) } : {})
            }, 0, allowWireFlags)
          ];
        } else {
          out.buttons = [];
        }
      }

      if (allowWireFlags && 'hasRender' in def) {
        out.hasRender = Boolean(def.hasRender);
      }

      if (!isPatch) {
        const hasRender = typeof out.render === 'function' || Boolean(out.hasRender);
        const hasButtons = Array.isArray(out.buttons) && out.buttons.length > 0;
        const hasDeclarativeContent = Boolean(
          isNonEmptyLocaleOrString(out.title)
          || isNonEmptyLocaleOrString(out.description)
          || isNonEmptyLocaleOrString(out.content)
        );
        if (!hasRender && !hasButtons && !hasDeclarativeContent) {
          throw new TypeError('SETTINGS_PAGE_EMPTY_INJECTION: injection must provide content (title/description/content), buttons, or render');
        }
        out.hasRender = hasRender;
      }
      return out;
    }

    function isLikelyFolderPath(raw) {
      const s = String(raw || '').trim();
      if (!s || s.length < 2 || s.length > 512) return false;
      if (/^[a-z]+:\/\//i.test(s)) return false;
      if (WIN_FOLDER_PATH_RE.test(s)) return true;
      if (POSIX_FOLDER_PATH_RE.test(s)) {
        const parts = s.replace(/^~\/+/, '').replace(/^\/+/, '').split('/').filter(Boolean);
        return parts.length >= 1;
      }
      return false;
    }

    function extractProjectFoldersFromContent(contentEl) {
      if (!contentEl || typeof contentEl.querySelectorAll !== 'function') return [];
      const found = [];
      const seen = new Set();
      const pushPath = (val) => {
        const clean = String(val || '').trim();
        if (!isLikelyFolderPath(clean)) return;
        if (!seen.has(clean)) {
          seen.add(clean);
          found.push(clean);
        }
      };

      const nodes = Array.from(contentEl.querySelectorAll('*') || []);
      for (const el of nodes) {
        if (!el || isHostOwnedElement(el)) continue;
        const tag = String(el.tagName || '').toLowerCase();
        if (tag === 'script' || tag === 'style' || tag === 'svg' || tag === 'path') continue;
        const dataPath = el.getAttribute?.('data-path') || el.getAttribute?.('data-folder-path') || '';
        if (dataPath) pushPath(dataPath);
        const titleAttr = el.getAttribute?.('title') || '';
        if (titleAttr) pushPath(titleAttr);
        if (tag === 'input' && el.value) pushPath(el.value);
        const childEls = Array.from(el.children || []).filter((ch) => ch && !isHostOwnedElement(ch));
        if (childEls.length === 0 && tag !== 'button') {
          const origTxt = el.getAttribute?.('data-agy-orig-text') || '';
          if (origTxt) pushPath(origTxt);
          pushPath(el.textContent || '');
        }
      }
      return found;
    }

    function inspectActiveSettingsNav(navEl) {
      if (!navEl || typeof navEl.querySelectorAll !== 'function') {
        return { activeNavEl: null, activeNavLabel: '', activeNavTestId: '', underProjectsGroup: false };
      }
      const navButtons = Array.from(navEl.querySelectorAll('button, [role="tab"], [role="menuitem"], [role="option"], a') || [])
        .filter((el) => el && !isHostOwnedElement(el) && el.getAttribute?.('data-agy-native-nav') !== 'true');

      let activeNavEl = null;
      for (const el of navButtons) {
        const ariaCurrent = el.getAttribute?.('aria-current');
        const ariaSelected = el.getAttribute?.('aria-selected');
        const dataActive = el.getAttribute?.('data-active');
        const dataState = el.getAttribute?.('data-state');
        const cls = String(el.className || '');
        if (
          ariaCurrent === 'page'
          || ariaCurrent === 'true'
          || ariaSelected === 'true'
          || dataActive === 'true'
          || dataState === 'active'
          || /\bbg-sidebar-secondary\b|\bbg-accent\b/.test(cls)
        ) {
          activeNavEl = el;
          break;
        }
      }

      if (!activeNavEl) {
        return { activeNavEl: null, activeNavLabel: '', activeNavTestId: '', underProjectsGroup: false };
      }

      const activeNavTestId = String(activeNavEl.getAttribute?.('data-testid') || '').trim();
      const texts = collectElementMatchTexts(activeNavEl);
      const activeNavLabel = texts[0] || String(activeNavEl.textContent || '').replace(/\s+/g, ' ').trim();

      let underProjectsGroup = /project|workspace/i.test(activeNavTestId);
      if (!underProjectsGroup) {
        const scrollList = Array.from(navEl.children || []).find((ch) => /\boverflow-y-auto\b/.test(String(ch?.className || ''))) || navEl;
        const listKids = Array.from(scrollList.children || []);
        let inProjects = false;
        for (const kid of listKids) {
          if (!kid || isHostOwnedElement(kid)) continue;
          const kidTexts = collectElementMatchTexts(kid);
          const kidContainsActive = kid === activeNavEl || (typeof kid.contains === 'function' && kid.contains(activeNavEl));
          if (!kidContainsActive) {
            if (kidTexts.some((t) => PROJECT_NAV_GROUP_HEADING_RE.test(t))) {
              inProjects = true;
            } else if (kidTexts.some((t) => NON_PROJECT_NAV_GROUP_RE.test(t))) {
              inProjects = false;
            }
          } else {
            underProjectsGroup = inProjects;
            break;
          }
        }
      }

      return { activeNavEl, activeNavLabel, activeNavTestId, underProjectsGroup };
    }

    function detectSettingsPageInfo(resolved) {
      const contentEl = resolved?.contentEl || null;
      const navEl = resolved?.navEl || null;
      const navMeta = inspectActiveSettingsNav(navEl);

      let title = '';
      let subtitle = '';
      let subtitleEl = null;
      let headingEl = null;
      let projectFoldersEl = null;
      let hasAddFolderBtn = false;
      let hasProjectTestId = false;

      if (contentEl && typeof contentEl.querySelectorAll === 'function') {
        const allEls = Array.from(contentEl.querySelectorAll('*') || []);
        for (const el of allEls) {
          if (!el || isHostOwnedElement(el)) continue;
          const tag = String(el.tagName || '').toLowerCase();
          if (tag === 'script' || tag === 'style' || tag === 'svg' || tag === 'path') continue;
          const testId = String(el.getAttribute?.('data-testid') || '').trim();
          if (testId && /(?:project-folder|project-settings|workspace-settings)/i.test(testId)) {
            hasProjectTestId = true;
          }
          if (!headingEl && (tag === 'h1' || tag === 'h2')) {
            const hTxt = String(el.textContent || '').replace(/\s+/g, ' ').trim();
            if (hTxt) {
              headingEl = el;
              title = hTxt;
            }
          }
          const childEls = Array.from(el.children || []).filter((ch) => ch && !isHostOwnedElement(ch));
          if (childEls.length === 0) {
            const matchTexts = collectElementMatchTexts(el);
            if (!subtitleEl && matchTexts.some((t) => PROJECT_SUBTITLE_RES.some((re) => re.test(t)))) {
              subtitleEl = el;
              subtitle = String(el.textContent || '').replace(/\s+/g, ' ').trim();
            }
            if (!projectFoldersEl && matchTexts.some((t) => PROJECT_FOLDERS_HEADING_RE.test(t))) {
              projectFoldersEl = el;
            }
            if (!hasAddFolderBtn && (tag === 'button' || el.getAttribute?.('role') === 'button' || (typeof el.closest === 'function' && el.closest('button')))) {
              if (matchTexts.some((t) => ADD_PROJECT_FOLDER_BTN_RE.test(t))) {
                hasAddFolderBtn = true;
              }
            }
          }
        }
      }

      const isProjectPage = Boolean(
        subtitleEl
        || hasProjectTestId
        || (projectFoldersEl && hasAddFolderBtn)
        || (navMeta.underProjectsGroup && (projectFoldersEl || hasAddFolderBtn || title))
      );

      let headerBlockEl = null;
      const baseHeaderRef = subtitleEl || headingEl;
      if (baseHeaderRef && contentEl) {
        let candidate = baseHeaderRef;
        const parent = baseHeaderRef.parentElement;
        if (parent && parent !== contentEl && parent.parentElement && contentEl.contains(parent)) {
          const parentSiblings = Array.from(parent.parentElement.children || []).filter((ch) => ch && !isHostOwnedElement(ch));
          if (parentSiblings.length >= 2) {
            candidate = parent;
          }
        }
        headerBlockEl = candidate;
      }

      if (!title && subtitleEl?.parentElement) {
        const sibs = Array.from(subtitleEl.parentElement.children || []).filter((ch) => ch && ch !== subtitleEl && !isHostOwnedElement(ch));
        for (const s of sibs) {
          const sTxt = String(s.textContent || '').replace(/\s+/g, ' ').trim();
          if (sTxt) {
            title = sTxt;
            break;
          }
        }
      }

      const inferSectionFromLabel = (raw) => {
        const lower = String(raw || '').trim().toLowerCase();
        if (!lower) return '';
        if (lower.includes('general') || lower === '通用') return 'general';
        if (lower.includes('account') || lower === '账户' || lower === '账号') return 'account';
        if (lower.includes('model') || lower.includes('模型')) return 'models';
        if (lower.includes('agent') || lower.includes('智能体') || lower.includes('代理')) return 'agent';
        if (lower.includes('browser') || lower.includes('浏览器')) return 'browser';
        if (lower.includes('shortcut') || lower.includes('keybind') || lower.includes('快捷键')) return 'shortcuts';
        return lower.replace(/^settings-nav-item-/, '').replace(/\s+/g, '-');
      };

      const section = isProjectPage
        ? 'project'
        : (inferSectionFromLabel(navMeta.activeNavTestId) || inferSectionFromLabel(navMeta.activeNavLabel) || inferSectionFromLabel(title) || 'unknown');

      const projectFolders = isProjectPage ? extractProjectFoldersFromContent(contentEl) : [];
      const projectName = isProjectPage ? (title || navMeta.activeNavLabel || '') : '';

      return {
        section,
        title,
        subtitle,
        activeNav: navMeta.activeNavLabel || '',
        projectName,
        projectFolders,
        _activeNavTestId: navMeta.activeNavTestId,
        _headerBlockEl: headerBlockEl,
        _subtitleEl: subtitleEl,
        _projectFoldersEl: projectFoldersEl
      };
    }

    function toPublicSettingsPageInfo(info) {
      return {
        section: String(info?.section || 'unknown'),
        title: String(info?.title || ''),
        subtitle: String(info?.subtitle || ''),
        activeNav: String(info?.activeNav || ''),
        projectName: String(info?.projectName || ''),
        projectFolders: Array.isArray(info?.projectFolders) ? [...info.projectFolders] : []
      };
    }

    function findSettingsPageColumn(contentEl) {
      if (!contentEl) return null;
      let cur = contentEl;
      for (let depth = 0; depth < 4; depth++) {
        const kids = Array.from(cur.children || []).filter((ch) => ch && !isHostOwnedElement(ch));
        if (kids.length !== 1) break;
        const only = kids[0];
        const tag = String(only.tagName || '').toLowerCase();
        if (tag !== 'div' && tag !== 'section' && tag !== 'main' && tag !== 'article') break;
        const grandKids = Array.from(only.children || []).filter((ch) => ch && !isHostOwnedElement(ch));
        if (grandKids.length === 0) break;
        cur = only;
      }
      return cur;
    }

    function matchSettingsPageTarget(resolved, pageInfo, target) {
      if (!resolved?.contentEl) return null;
      const contentEl = resolved.contentEl;
      const wantedPage = String(target?.page || 'any').trim().toLowerCase();

      if (wantedPage && wantedPage !== 'any' && wantedPage !== '*') {
        const sec = String(pageInfo.section || '').toLowerCase();
        const activeNav = String(pageInfo.activeNav || '').toLowerCase();
        const activeTestId = String(pageInfo._activeNavTestId || '').toLowerCase();
        const titleLower = String(pageInfo.title || '').toLowerCase();
        const pageMatched = (
          sec === wantedPage
          || activeNav === wantedPage
          || activeTestId === wantedPage
          || activeTestId === `settings-nav-item-${wantedPage}`
          || titleLower === wantedPage
        );
        if (!pageMatched) return null;
      }

      if (Array.isArray(target?.navMatch) && target.navMatch.length > 0) {
        const hay = [pageInfo.activeNav, pageInfo._activeNavTestId, pageInfo.section]
          .filter(Boolean)
          .map((s) => String(s).toLowerCase());
        const hitNav = target.navMatch.some((needle) => {
          const n = needle.toLowerCase();
          return hay.some((h) => h.includes(n));
        });
        if (!hitNav) return null;
      }

      let anchorEl = null;
      if (target?.selector) {
        try {
          const list = typeof contentEl.querySelectorAll === 'function'
            ? Array.from(contentEl.querySelectorAll(target.selector) || [])
            : [];
          anchorEl = list.find((el) => el && !isHostOwnedElement(el)) || null;
        } catch {
          anchorEl = null;
        }
        if (!anchorEl) return null;
      }

      if (Array.isArray(target?.textMatch) && target.textMatch.length > 0) {
        let matchedTextEl = null;
        const nodes = typeof contentEl.querySelectorAll === 'function'
          ? Array.from(contentEl.querySelectorAll('*') || [])
          : [];
        for (const el of nodes) {
          if (!el || isHostOwnedElement(el)) continue;
          const childEls = Array.from(el.children || []).filter((ch) => ch && !isHostOwnedElement(ch));
          if (childEls.length > 0) continue;
          const texts = collectElementMatchTexts(el).map((s) => s.toLowerCase());
          const ok = target.textMatch.some((needle) => {
            const n = needle.toLowerCase();
            return texts.some((t) => t.includes(n));
          });
          if (ok) {
            matchedTextEl = el;
            break;
          }
        }
        if (!matchedTextEl) return null;
        if (!anchorEl) anchorEl = matchedTextEl;
      }

      return {
        anchorEl,
        headerBlockEl: pageInfo._headerBlockEl || null,
        columnEl: findSettingsPageColumn(contentEl) || contentEl
      };
    }

    function resolveSettingsPageInsertionPoint(contentEl, match, placement) {
      const mode = placement || 'afterHeader';
      if (mode === 'beforeAnchor' && match.anchorEl?.parentElement) {
        return {
          key: 'beforeAnchor',
          parentEl: match.anchorEl.parentElement,
          mode: 'before',
          refEl: match.anchorEl
        };
      }
      if (mode === 'afterAnchor' && match.anchorEl?.parentElement) {
        return {
          key: 'afterAnchor',
          parentEl: match.anchorEl.parentElement,
          mode: 'after',
          refEl: match.anchorEl
        };
      }
      if (mode === 'afterHeader' && match.headerBlockEl?.parentElement) {
        return {
          key: 'afterHeader',
          parentEl: match.headerBlockEl.parentElement,
          mode: 'after',
          refEl: match.headerBlockEl
        };
      }
      const col = match.columnEl || contentEl;
      if (mode === 'bottom') {
        return {
          key: 'bottom',
          parentEl: col,
          mode: 'append',
          refEl: null
        };
      }
      const firstNative = Array.from(col.children || []).find((ch) => ch && !isHostOwnedElement(ch)) || null;
      return {
        key: 'top',
        parentEl: col,
        mode: firstNative ? 'before' : 'append',
        refEl: firstNative
      };
    }

    async function closeNativeSettingsDialog() {
      if (state.settingsMode === 'modal') {
        try { closeSettings(); } catch {}
      }
      if (nativeState.active) {
        try { deactivateNativeSettingsView(); } catch {}
      }

      const resolved = resolveNativeSettingsNodes();
      if (!resolved) {
        return { ok: true, closed: true, method: 'already-closed' };
      }

      const closeTextRe = /^(?:close settings|close|back to home|back to app|关闭设置|关闭|關閉設定|關閉|返回首页|返回|閉じる|닫기|cerrar|fechar|fermer|закрыть|chiudi|schließen)$/i;
      const scopes = [resolved.dialogEl, resolved.navEl].filter(Boolean);
      let clickedCloseBtn = false;
      for (const scope of scopes) {
        if (typeof scope.querySelectorAll !== 'function') continue;
        const explicit = scope.querySelector?.(
          '[data-testid="close-settings-button"], [data-testid="settings-close-button"], [data-testid="close-settings"], button[aria-label="Close Settings"], button[aria-label="关闭设置"], button[aria-label="Back to home"], button[aria-label="返回首页"], button[aria-label="Close"], button[aria-label="关闭"]'
        );
        if (explicit && !isHostOwnedElement(explicit) && typeof explicit.click === 'function') {
          try { explicit.click(); clickedCloseBtn = true; break; } catch {}
        }
        const btns = Array.from(scope.querySelectorAll('button, [role="button"], a') || []);
        for (const btn of btns) {
          if (!btn || isHostOwnedElement(btn) || btn.getAttribute?.('data-agy-native-nav') === 'true') continue;
          const texts = collectElementMatchTexts(btn);
          if (texts.some((t) => closeTextRe.test(t))) {
            try { btn.click(); clickedCloseBtn = true; break; } catch {}
          }
        }
        if (clickedCloseBtn) break;
      }
      if (!clickedCloseBtn && resolved.dialogEl && typeof resolved.dialogEl.querySelectorAll === 'function') {
        const autofocusBtns = Array.from(resolved.dialogEl.querySelectorAll('button[data-autofocus="true"]') || []);
        for (const btn of autofocusBtns) {
          if (!btn || isHostOwnedElement(btn)) continue;
          if (typeof resolved.navEl?.contains === 'function' && resolved.navEl.contains(btn)) continue;
          if (typeof resolved.contentEl?.contains === 'function' && resolved.contentEl.contains(btn)) continue;
          if (typeof btn.click === 'function') {
            try { btn.click(); clickedCloseBtn = true; break; } catch {}
          }
        }
      }

      if (clickedCloseBtn) {
        await new Promise((r) => setTimeout(r, 20));
        if (!resolveNativeSettingsNodes()) {
          teardownNativeSettingsMount();
          return { ok: true, closed: true, method: 'close-button' };
        }
      }

      const dispatchEsc = (target) => {
        if (!target || typeof target.dispatchEvent !== 'function') return;
        try {
          const ev = typeof KeyboardEvent === 'function'
            ? new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true })
            : { type: 'keydown', key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true };
          target.dispatchEvent(ev);
        } catch {}
      };
      dispatchEsc(resolved.dialogEl);
      dispatchEsc(doc);

      await new Promise((r) => setTimeout(r, 20));
      const stillOpen = Boolean(resolveNativeSettingsNodes());
      if (!stillOpen) teardownNativeSettingsMount();
      return {
        ok: true,
        closed: !stillOpen,
        method: clickedCloseBtn ? 'close-button+escape' : 'escape'
      };
    }

    function runSettingsPageRenderCleanup(rec) {
      if (!rec) return;
      if (typeof rec.renderCleanup === 'function') {
        const fn = rec.renderCleanup;
        rec.renderCleanup = null;
        try { fn(); } catch (err) { recordPluginRuntimeError(rec.pluginId, err); }
      }
      rec.rendered = false;
      if (rec.customSlotEl) {
        clearElement(rec.customSlotEl);
      }
    }

    function handleSettingsPageButtonClick(rec, btn) {
      if (!rec || !btn || btn.disabled) return;
      const publicPage = toPublicSettingsPageInfo(rec.mountedPage);
      if (typeof btn.onClick === 'function') {
        const clickCtx = {
          id: rec.id,
          fullId: rec.key,
          pluginId: rec.pluginId,
          buttonId: btn.id,
          page: publicPage,
          closeSettings: () => closeNativeSettingsDialog(),
          update: (patch) => updateSettingsPageInjectionImpl(rec.pluginId, rec.id, patch)
        };
        try {
          const maybePromise = btn.onClick(clickCtx);
          if (maybePromise && typeof maybePromise.catch === 'function') {
            maybePromise.catch((err) => recordPluginRuntimeError(rec.pluginId, err));
          }
        } catch (err) {
          recordPluginRuntimeError(rec.pluginId, err);
        }
      }
      if (rec.isIsolated && btn.hasAction) {
        dispatchToIsolated({
          event: 'settingsPage.click',
          pluginId: rec.pluginId,
          injectionId: rec.id,
          buttonId: btn.id,
          page: publicPage
        });
      }
      if (btn.command) {
        void Promise.resolve(executeCommand(rec.pluginId, btn.command, btn.args || []))
          .catch((err) => recordPluginRuntimeError(rec.pluginId, err));
      }
    }

    function ensureSettingsPageHostShell(rec) {
      if (!doc?.createElement) return null;
      if (!rec.hostEl) {
        const hostNode = doc.createElement('div');
        hostNode.id = rec.hostId;
        hostNode.setAttribute('data-host-role', 'settings-page-injection');
        hostNode.setAttribute('data-agy-settings-page-host', 'true');
        hostNode.setAttribute('data-agy-slot', `settings-page:${rec.key}`);
        hostNode.setAttribute('data-plugin-id', rec.pluginId);
        hostNode.setAttribute('data-injection-id', rec.id);
        hostNode.setAttribute('data-theme', state.themeMode === 'light' ? 'light' : 'dark');

        const sr = typeof hostNode.attachShadow === 'function'
          ? hostNode.attachShadow({ mode: 'open' })
          : hostNode;

        const styleEl = doc.createElement('style');
        styleEl.id = 'agy-settings-page-style';
        styleEl.textContent = typeof __AGY_HOST_CSS__ === 'string' ? __AGY_HOST_CSS__ : '';
        sr.appendChild(styleEl);

        const wrapEl = doc.createElement('div');
        wrapEl.className = 'ag-sp-wrap';
        sr.appendChild(wrapEl);

        rec.hostEl = hostNode;
        rec.shadowRoot = sr;
        rec.wrapEl = wrapEl;
      }
      return rec.hostEl;
    }

    function renderSettingsPageHostContent(rec, pageInfo, opts = {}) {
      if (!rec?.wrapEl || !doc?.createElement) return;
      const preserveCustomSlot = Boolean(opts.preserveCustomSlot);
      if (!preserveCustomSlot) {
        runSettingsPageRenderCleanup(rec);
        rec.customSlotEl = null;
      }

      const prevCustomSlot = preserveCustomSlot ? rec.customSlotEl : null;
      clearElement(rec.wrapEl);

      const titleText = rec.title ? pickLocaleText(rec.title, '') : '';
      const descText = rec.description ? pickLocaleText(rec.description, '') : '';
      const contentText = rec.content ? pickLocaleText(rec.content, '') : '';
      const hasHeaderText = Boolean(titleText || descText || contentText || rec.badge || rec.iconSvg || rec.icon);
      const buttons = Array.isArray(rec.buttons) ? rec.buttons : [];
      const effectiveKind = rec.kind && rec.kind !== 'auto'
        ? rec.kind
        : (rec.hasRender && !hasHeaderText && buttons.length === 0
            ? 'custom'
            : (!hasHeaderText && !rec.hasRender && buttons.length > 0 ? 'button' : 'card'));

      const buildActionsEl = (standalone) => {
        if (buttons.length === 0) return null;
        const actionsEl = doc.createElement('div');
        actionsEl.className = 'ag-sp-actions';
        if (standalone) actionsEl.setAttribute('data-standalone', 'true');
        for (const btn of buttons) {
          const btnEl = doc.createElement('button');
          btnEl.type = 'button';
          btnEl.className = 'ag-sp-btn';
          btnEl.setAttribute('data-agy-settings-btn', btn.id);
          btnEl.setAttribute('data-variant', btn.variant || 'secondary');
          if (btn.tone) btnEl.setAttribute('data-tone', btn.tone);
          btnEl.disabled = Boolean(btn.disabled);
          const lbl = pickLocaleText(btn.label, btn.id);
          const tip = btn.title ? pickLocaleText(btn.title, lbl) : lbl;
          btnEl.setAttribute('title', tip);
          btnEl.setAttribute('aria-label', lbl);

          if (btn.iconSvg) {
            const ic = doc.createElement('span');
            ic.className = 'ag-sp-btn-icon';
            if (mountSafeSvg(ic, btn.iconSvg)) {
              btnEl.appendChild(ic);
            }
          } else if (btn.icon) {
            const ic = doc.createElement('span');
            ic.className = 'ag-sp-btn-icon';
            ic.textContent = btn.icon;
            btnEl.appendChild(ic);
          }
          const lblSpan = doc.createElement('span');
          lblSpan.className = 'ag-sp-btn-label';
          lblSpan.textContent = lbl;
          btnEl.appendChild(lblSpan);

          btnEl.addEventListener('click', (ev) => {
            ev?.stopPropagation?.();
            handleSettingsPageButtonClick(rec, btn);
          });
          actionsEl.appendChild(btnEl);
        }
        return actionsEl;
      };

      const ensureCustomSlotEl = () => {
        if (prevCustomSlot) return prevCustomSlot;
        const slot = doc.createElement('div');
        slot.className = 'ag-sp-custom-slot';
        slot.setAttribute('data-agy-slot', `settings-page-body:${rec.key}`);
        slot.setAttribute('data-plugin-id', rec.pluginId);
        slot.setAttribute('data-injection-id', rec.id);
        rec.customSlotEl = slot;
        return slot;
      };

      if (effectiveKind === 'custom') {
        if (rec.hasRender) {
          rec.wrapEl.appendChild(ensureCustomSlotEl());
        }
        const acts = buildActionsEl(true);
        if (acts) rec.wrapEl.appendChild(acts);
      } else if (effectiveKind === 'button') {
        const acts = buildActionsEl(true);
        if (acts) rec.wrapEl.appendChild(acts);
        if (rec.hasRender) {
          rec.wrapEl.appendChild(ensureCustomSlotEl());
        }
      } else {
        const card = doc.createElement('div');
        card.className = 'ag-sp-card';
        if (rec.tone) card.setAttribute('data-tone', rec.tone);
        if (rec.accentColor) {
          card.setAttribute('data-custom-color', rec.accentColor);
          card.style?.setProperty?.('--ag-sp-custom-color', rec.accentColor);
          card.style?.setProperty?.('--ag-sp-custom-border', hexToRgbaSafe(rec.accentColor, 0.45));
          card.style?.setProperty?.('--ag-sp-custom-bg', hexToRgbaSafe(rec.accentColor, 0.14));
        }

        const row = doc.createElement('div');
        row.className = 'ag-sp-row';

        if (hasHeaderText) {
          const mainEl = doc.createElement('div');
          mainEl.className = 'ag-sp-main';

          if (rec.iconSvg || rec.icon) {
            const iconBox = doc.createElement('span');
            iconBox.className = 'ag-sp-icon';
            if (!(rec.iconSvg && mountSafeSvg(iconBox, rec.iconSvg))) {
              if (rec.icon) iconBox.textContent = rec.icon;
            }
            mainEl.appendChild(iconBox);
          }

          const textCol = doc.createElement('div');
          textCol.className = 'ag-sp-text';

          if (titleText || (rec.badge !== null && rec.badge !== undefined && String(rec.badge) !== '')) {
            const titleRow = doc.createElement('div');
            titleRow.className = 'ag-sp-title-row';
            if (titleText) {
              const titleEl = doc.createElement('span');
              titleEl.className = 'ag-sp-title';
              titleEl.textContent = titleText;
              titleRow.appendChild(titleEl);
            }
            if (rec.badge !== null && rec.badge !== undefined && String(rec.badge) !== '') {
              const badgeEl = doc.createElement('span');
              badgeEl.className = 'ag-sp-badge';
              badgeEl.textContent = String(rec.badge);
              titleRow.appendChild(badgeEl);
            }
            textCol.appendChild(titleRow);
          }

          if (descText) {
            const descEl = doc.createElement('div');
            descEl.className = 'ag-sp-desc';
            descEl.textContent = descText;
            textCol.appendChild(descEl);
          }

          mainEl.appendChild(textCol);
          row.appendChild(mainEl);
        }

        const acts = buildActionsEl(false);
        if (acts) row.appendChild(acts);
        if (row.children.length > 0) card.appendChild(row);

        if (contentText) {
          const contentBox = doc.createElement('div');
          contentBox.className = 'ag-sp-content';
          contentBox.textContent = contentText;
          card.appendChild(contentBox);
        }

        if (rec.hasRender) {
          card.appendChild(ensureCustomSlotEl());
        }

        rec.wrapEl.appendChild(card);
      }

      if (rec.hasRender && !preserveCustomSlot && rec.customSlotEl) {
        const publicPage = toPublicSettingsPageInfo(pageInfo);
        if (!rec.isIsolated && typeof rec.render === 'function') {
          rec.rendered = true;
          const renderCtx = {
            id: rec.id,
            fullId: rec.key,
            pluginId: rec.pluginId,
            page: publicPage,
            closeSettings: () => closeNativeSettingsDialog(),
            update: (patch) => updateSettingsPageInjectionImpl(rec.pluginId, rec.id, patch)
          };
          try {
            const cleanup = rec.render(rec.customSlotEl, renderCtx);
            if (typeof cleanup === 'function') rec.renderCleanup = cleanup;
          } catch (err) {
            recordPluginRuntimeError(rec.pluginId, err);
          }
        }
      }
    }

    function unmountSettingsPageInjection(rec, opts = {}) {
      if (!rec) return;
      const wasMounted = Boolean(rec.mounted);
      runSettingsPageRenderCleanup(rec);
      rec.customSlotEl = null;
      if (rec.hostEl?.parentElement) {
        try { rec.hostEl.remove(); } catch {}
      }
      rec.mounted = false;
      rec.mountedPage = null;
      rec.mountedPageSig = '';
      if (wasMounted && opts.notify !== false) {
        if (typeof rec.onUnmount === 'function') {
          try { rec.onUnmount(); } catch (err) { recordPluginRuntimeError(rec.pluginId, err); }
        }
        if (rec.isIsolated) {
          dispatchToIsolated({
            event: 'settingsPage.unmount',
            pluginId: rec.pluginId,
            injectionId: rec.id
          });
        }
      }
    }

    function unmountAllSettingsPageInjections() {
      for (const rec of state.settingsPageInjections.values()) {
        if (rec.mounted || rec.hostEl?.parentElement) {
          unmountSettingsPageInjection(rec);
        }
      }
    }

    function syncSettingsPageInjections(resolvedOverride = null) {
      if (state.settingsPageInjections.size === 0) return 0;
      if (state.disposed || !doc?.createElement || nativeState.active) {
        unmountAllSettingsPageInjections();
        return 0;
      }
      const resolved = resolvedOverride || resolveNativeSettingsNodes();
      if (!resolved?.contentEl) {
        unmountAllSettingsPageInjections();
        return 0;
      }

      const pageInfo = detectSettingsPageInfo(resolved);
      const publicPage = toPublicSettingsPageInfo(pageInfo);
      const pageSig = JSON.stringify(publicPage);

      const ordered = Array.from(state.settingsPageInjections.values()).sort((a, b) => {
        const diff = (a.order ?? 50) - (b.order ?? 50);
        return diff !== 0 ? diff : (a.seq - b.seq);
      });

      const lastAfterRefByBucket = new Map();
      let mountedCount = 0;

      for (const rec of ordered) {
        const match = matchSettingsPageTarget(resolved, pageInfo, rec.target);
        if (!match) {
          if (rec.mounted || rec.hostEl?.parentElement) {
            unmountSettingsPageInjection(rec);
          }
          continue;
        }

        const insertion = resolveSettingsPageInsertionPoint(resolved.contentEl, match, rec.target?.placement);
        if (!insertion?.parentEl) {
          if (rec.mounted || rec.hostEl?.parentElement) {
            unmountSettingsPageInjection(rec);
          }
          continue;
        }

        const hostNode = ensureSettingsPageHostShell(rec);
        if (!hostNode) continue;

        const bucketKey = `${insertion.key}:${insertion.mode}`;
        const prevAnchor = lastAfterRefByBucket.get(bucketKey) || null;
        const alreadyInParent = hostNode.parentElement === insertion.parentEl;

        if (insertion.mode === 'after') {
          const refEl = (prevAnchor && prevAnchor.parentElement === insertion.parentEl) ? prevAnchor : insertion.refEl;
          if (!alreadyInParent || hostNode.parentElement !== insertion.parentEl) {
            insertAfter(insertion.parentEl, hostNode, refEl);
          } else {
            const kids = Array.from(insertion.parentEl.children || []);
            const refIdx = kids.indexOf(refEl);
            const curIdx = kids.indexOf(hostNode);
            if (refIdx >= 0 && curIdx !== refIdx + 1) {
              insertAfter(insertion.parentEl, hostNode, refEl);
            }
          }
          lastAfterRefByBucket.set(bucketKey, hostNode);
        } else if (insertion.mode === 'before') {
          if (!alreadyInParent || hostNode.parentElement !== insertion.parentEl) {
            insertion.parentEl.insertBefore(hostNode, insertion.refEl);
          } else {
            const kids = Array.from(insertion.parentEl.children || []);
            const refIdx = kids.indexOf(insertion.refEl);
            const curIdx = kids.indexOf(hostNode);
            if (refIdx >= 0 && curIdx > refIdx) {
              insertion.parentEl.insertBefore(hostNode, insertion.refEl);
            }
          }
        } else {
          if (!alreadyInParent) {
            insertion.parentEl.appendChild(hostNode);
          }
        }

        const needsFreshMount = !rec.mounted || rec.mountedPageSig !== pageSig || rec.dirty;
        rec.mounted = true;
        rec.mountedPage = publicPage;
        rec.mountedPageSig = pageSig;
        rec.dirty = false;

        if (needsFreshMount) {
          renderSettingsPageHostContent(rec, publicPage, { preserveCustomSlot: false });
          applyThemeToHostElement(rec.hostEl);
          if (typeof rec.onMount === 'function') {
            try { rec.onMount(publicPage); } catch (err) { recordPluginRuntimeError(rec.pluginId, err); }
          }
          if (rec.isIsolated) {
            dispatchToIsolated({
              event: 'settingsPage.mount',
              pluginId: rec.pluginId,
              injectionId: rec.id,
              hostId: rec.hostId,
              slotSelector: rec.slotSelector,
              hasRender: Boolean(rec.hasRender),
              page: publicPage
            });
          }
        }
        mountedCount += 1;
      }

      return mountedCount;
    }

    function registerSettingsPageInjectionImpl(pluginId, def = {}, opts = {}) {
      if (!pluginId || typeof pluginId !== 'string') {
        throw new TypeError('SETTINGS_PAGE_INVALID_PLUGIN: pluginId is required');
      }
      const normalized = validateSettingsPageInjectionInput(def, {
        isPatch: false,
        allowWireFlags: Boolean(opts.isIsolated)
      });
      const key = `${pluginId}:${normalized.id}`;
      if (state.settingsPageInjections.has(key)) {
        throw new Error(`SETTINGS_PAGE_DUPLICATE_ENTRY: injection "${normalized.id}" is already registered for plugin "${pluginId}"`);
      }

      ensureSharedObserver();
      const hostId = `agy-sp-host-${key.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
      const slotSelector = `[data-agy-slot="settings-page-body:${key}"]`;

      const rec = {
        key,
        pluginId,
        id: normalized.id,
        seq: ++settingsPageSeq,
        target: normalized.target,
        kind: normalized.kind || 'auto',
        order: normalized.order ?? 50,
        title: normalized.title ?? null,
        description: normalized.description ?? null,
        content: normalized.content ?? null,
        badge: normalized.badge ?? null,
        iconSvg: normalized.iconSvg || '',
        icon: normalized.icon || '',
        tone: normalized.tone || '',
        accentColor: normalized.accentColor || '',
        buttons: Array.isArray(normalized.buttons) ? normalized.buttons : [],
        render: normalized.render || null,
        onMount: normalized.onMount || null,
        onUnmount: normalized.onUnmount || null,
        hasRender: Boolean(normalized.hasRender),
        isIsolated: Boolean(opts.isIsolated),
        hostId,
        slotSelector,
        hostEl: null,
        shadowRoot: null,
        wrapEl: null,
        customSlotEl: null,
        mounted: false,
        mountedPage: null,
        mountedPageSig: '',
        rendered: false,
        renderCleanup: null,
        dirty: true
      };

      state.settingsPageInjections.set(key, rec);
      syncSettingsPageInjections();

      return {
        id: rec.id,
        fullId: key,
        hostId,
        slotSelector,
        update(patch) {
          return updateSettingsPageInjectionImpl(pluginId, rec.id, patch);
        },
        dispose() {
          return unregisterSettingsPageInjectionImpl(pluginId, rec.id);
        }
      };
    }

    function updateSettingsPageInjectionImpl(pluginId, injectionId, patch = {}, opts = {}) {
      if (typeof injectionId !== 'string' || !injectionId.trim()) {
        throw new TypeError('SETTINGS_PAGE_INVALID_ID: injectionId must be a non-empty string');
      }
      const normalizedPatch = validateSettingsPageInjectionInput(patch, {
        isPatch: true,
        allowWireFlags: Boolean(opts.isIsolated)
      });
      const cleanId = injectionId.trim();
      const key = `${pluginId}:${cleanId}`;
      const rec = state.settingsPageInjections.get(key);
      if (!rec) {
        return { ok: false, error: `SETTINGS_PAGE_ENTRY_NOT_FOUND: ${key}` };
      }

      if ('target' in normalizedPatch) rec.target = normalizedPatch.target;
      if ('kind' in normalizedPatch) rec.kind = normalizedPatch.kind;
      if ('order' in normalizedPatch) rec.order = normalizedPatch.order;
      if ('title' in normalizedPatch) rec.title = normalizedPatch.title;
      if ('description' in normalizedPatch) rec.description = normalizedPatch.description;
      if ('content' in normalizedPatch) rec.content = normalizedPatch.content;
      if ('badge' in normalizedPatch) rec.badge = normalizedPatch.badge;
      if ('iconSvg' in normalizedPatch) rec.iconSvg = normalizedPatch.iconSvg;
      if ('icon' in normalizedPatch) rec.icon = normalizedPatch.icon;
      if ('tone' in normalizedPatch) rec.tone = normalizedPatch.tone;
      if ('accentColor' in normalizedPatch) rec.accentColor = normalizedPatch.accentColor;
      if ('buttons' in normalizedPatch) rec.buttons = normalizedPatch.buttons;
      if ('onMount' in normalizedPatch) rec.onMount = normalizedPatch.onMount;
      if ('onUnmount' in normalizedPatch) rec.onUnmount = normalizedPatch.onUnmount;

      const renderChanged = ('render' in normalizedPatch) && normalizedPatch.render !== rec.render;
      if ('render' in normalizedPatch) rec.render = normalizedPatch.render;
      if ('hasRender' in normalizedPatch) {
        rec.hasRender = Boolean(normalizedPatch.hasRender);
      } else if (!rec.isIsolated && 'render' in normalizedPatch) {
        rec.hasRender = typeof rec.render === 'function';
      }

      const hasDeclarative = Boolean(
        isNonEmptyLocaleOrString(rec.title)
        || isNonEmptyLocaleOrString(rec.description)
        || isNonEmptyLocaleOrString(rec.content)
        || (Array.isArray(rec.buttons) && rec.buttons.length > 0)
      );
      if (!rec.hasRender && !hasDeclarative) {
        throw new TypeError('SETTINGS_PAGE_EMPTY_INJECTION: cannot remove all content, buttons, and render from an injection');
      }

      if (renderChanged) {
        runSettingsPageRenderCleanup(rec);
      }
      rec.dirty = true;
      syncSettingsPageInjections();

      return {
        ok: true,
        id: rec.id,
        fullId: key,
        hostId: rec.hostId,
        slotSelector: rec.slotSelector,
        mounted: Boolean(rec.mounted)
      };
    }

    function unregisterSettingsPageInjectionImpl(pluginId, injectionId) {
      if (typeof injectionId !== 'string' || !injectionId.trim()) return false;
      const key = `${pluginId}:${injectionId.trim()}`;
      const rec = state.settingsPageInjections.get(key);
      if (!rec) return false;
      unmountSettingsPageInjection(rec, { notify: true });
      state.settingsPageInjections.delete(key);
      rec.hostEl = null;
      rec.shadowRoot = null;
      rec.wrapEl = null;
      return true;
    }

    function listSettingsPageInjectionsImpl(pluginId = null) {
      const list = [];
      for (const rec of state.settingsPageInjections.values()) {
        if (pluginId && rec.pluginId !== pluginId) continue;
        list.push({
          id: rec.id,
          fullId: rec.key,
          pluginId: rec.pluginId,
          kind: rec.kind || 'auto',
          page: rec.target?.page || 'any',
          placement: rec.target?.placement || 'afterHeader',
          title: rec.title ? pickLocaleText(rec.title, '') : '',
          description: rec.description ? pickLocaleText(rec.description, '') : '',
          buttonCount: Array.isArray(rec.buttons) ? rec.buttons.length : 0,
          hasRender: Boolean(rec.hasRender),
          mounted: Boolean(rec.mounted),
          order: rec.order ?? 50
        });
      }
      list.sort((a, b) => (a.order - b.order) || a.fullId.localeCompare(b.fullId));
      return list;
    }

    // 托管插件样式注入与回收
    function injectPluginStyle(pluginId, cssText, opts = {}) {
      const scope = opts.scope === 'shadow' ? 'shadow' : 'document';
      const styleId = String(opts.id || opts.styleId || `style-${++styleSeq}`);
      const key = `${pluginId}:${styleId}`;
      let rec = state.pluginStyles.get(key);

      if (scope === 'shadow') ensureDomShell();
      const targetRoot = scope === 'shadow'
        ? shadow
        : (doc?.head || doc?.documentElement || doc?.body);

      if (!targetRoot || !doc?.createElement) {
        return { ok: false, styleId, scope, dispose() {} };
      }

      if (rec && rec.node) {
        rec.node.textContent = String(cssText || '');
        if (rec.scope !== scope) {
          rec.node.remove?.();
          rec.node.setAttribute('data-agy-style-scope', scope);
          targetRoot.appendChild?.(rec.node);
          rec.scope = scope;
        }
      } else {
        const styleEl = doc.createElement('style');
        styleEl.setAttribute('data-agy-style', pluginId);
        styleEl.setAttribute('data-agy-style-id', styleId);
        styleEl.setAttribute('data-agy-style-scope', scope);
        styleEl.textContent = String(cssText || '');
        targetRoot.appendChild?.(styleEl);
        rec = { pluginId, styleId, scope, node: styleEl };
        state.pluginStyles.set(key, rec);
      }

      return {
        ok: true,
        styleId,
        scope,
        dispose() {
          disposePluginStyle(pluginId, styleId);
        }
      };
    }

    function disposePluginStyle(pluginId, styleId = null) {
      if (styleId) {
        const key = `${pluginId}:${styleId}`;
        const rec = state.pluginStyles.get(key);
        if (rec) {
          state.pluginStyles.delete(key);
          rec.node?.remove?.();
        }
        return;
      }
      for (const [k, rec] of Array.from(state.pluginStyles.entries())) {
        if (rec.pluginId === pluginId) {
          state.pluginStyles.delete(k);
          rec.node?.remove?.();
        }
      }
    }

    // Surfaces 插槽注册表（解耦跨插件 DOM 挂载）
    function findSurfaceElement(surfaceName, selector = null) {
      const targetSel = selector || `[data-agy-surface="${surfaceName}"]`;
      if (doc?.querySelector) {
        try {
          const found = doc.querySelector(targetSel);
          if (found) return found;
        } catch {}
      }
      if (shadow?.querySelector) {
        try {
          const found = shadow.querySelector(targetSel);
          if (found) return found;
        } catch {}
      }
      return null;
    }

    function provideSurfaceImpl(pluginId, surfaceName, el = null, selector = null) {
      if (!surfaceName) throw new Error('surfaceName is required');
      const sel = selector || `[data-agy-surface="${surfaceName}"]`;
      let targetEl = el;
      if (targetEl && typeof targetEl.setAttribute === 'function') {
        targetEl.setAttribute('data-agy-surface', surfaceName);
        targetEl.setAttribute('data-agy-surface-owner', pluginId);
      } else if (!targetEl) {
        targetEl = findSurfaceElement(surfaceName, sel);
      }

      const rec = { pluginId, surfaceName, el: targetEl || null, selector: sel };
      state.surfaces.set(surfaceName, rec);

      const subs = state.surfaceSubs.get(surfaceName);
      if (subs) {
        for (const sub of Array.from(subs)) {
          if (sub.isIsolated) {
            dispatchToIsolated({
              event: 'surface.changed',
              pluginId: sub.pluginId,
              surfaceName,
              available: true,
              selector: sel
            });
          } else if (typeof sub.fn === 'function') {
            try { sub.fn(rec.el || findSurfaceElement(surfaceName, sel), { available: true, surfaceName, ownerPluginId: pluginId }); } catch {}
          }
        }
      }
      return { ok: true, surfaceName, available: true, selector: sel };
    }

    function revokeSurfaceImpl(pluginId, surfaceName) {
      const rec = state.surfaces.get(surfaceName);
      if (!rec) return { ok: true, surfaceName, available: false };
      if (pluginId && rec.pluginId !== pluginId) return { ok: false, error: 'NOT_SURFACE_OWNER' };
      state.surfaces.delete(surfaceName);
      if (rec.el && rec.el.getAttribute?.('data-agy-surface') === surfaceName) {
        rec.el.removeAttribute?.('data-agy-surface');
        rec.el.removeAttribute?.('data-agy-surface-owner');
      }
      const subs = state.surfaceSubs.get(surfaceName);
      if (subs) {
        for (const sub of Array.from(subs)) {
          if (sub.isIsolated) {
            dispatchToIsolated({
              event: 'surface.changed',
              pluginId: sub.pluginId,
              surfaceName,
              available: false
            });
          } else if (typeof sub.fn === 'function') {
            try { sub.fn(null, { available: false, surfaceName }); } catch {}
          }
        }
      }
      return { ok: true, surfaceName, available: false };
    }

    function formatUpdateErrorText(code, fallbackMsg = '') {
      const cleanCode = typeof code === 'string' ? code.trim() : '';
      if (cleanCode && KNOWN_UPDATE_ERROR_CODES.has(cleanCode)) {
        const msg = t(`host.updateErr.${cleanCode}`);
        return fallbackMsg && fallbackMsg !== cleanCode
          ? `${msg} (${cleanCode}: ${fallbackMsg})`
          : `${msg} (${cleanCode})`;
      }
      return fallbackMsg || cleanCode || t('host.common.unknownError');
    }

    // Host Bridge 请求工具
    async function hostBridgePost(routePath, payload = {}) {
      if (!hasBridgeAvailable()) {
        throw new Error('HOST_BRIDGE_UNAVAILABLE');
      }
      const cleanRoute = routePath.startsWith('/') ? routePath : `/${routePath}`;
      const resp = await fetchFn(`http://127.0.0.1:${state.bridgePort}${cleanRoute}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-AGY-Host-Token': hostToken
        },
        body: JSON.stringify(payload || {})
      });
      const data = await resp.json();
      if (!resp.ok && !data?.needsPermissionConfirm && !data?.needsMajorConfirm) {
        const errCode = data?.errorCode || data?.error;
        const msg = data?.message || formatUpdateErrorText(errCode, data?.error) || `HTTP ${resp.status}`;
        throw new Error(msg);
      }
      return data;
    }

    // 统一插件设置读写与双端广播
    function getPluginSettings(pluginId) {
      const meta = state.pluginMeta.get(pluginId);
      if (!meta) return {};
      return mergeSchemaDefaults(meta.settingsSchema, meta.settingsValues || {});
    }

    function validateFieldLocally(field, value) {
      if (!field) return { ok: true, value };
      if (field.type === 'boolean') {
        if (typeof value !== 'boolean') return { ok: false, error: t('host.schema.errBoolean', { key: field.key }) };
        return { ok: true, value };
      }
      if (field.type === 'number') {
        const num = typeof value === 'number' ? value : Number(value);
        if (!Number.isFinite(num)) return { ok: false, error: t('host.schema.errNumber') };
        if (typeof field.min === 'number' && num < field.min) {
          return { ok: false, error: t('host.schema.errMin', { min: field.min }) };
        }
        if (typeof field.max === 'number' && num > field.max) {
          return { ok: false, error: t('host.schema.errMax', { max: field.max }) };
        }
        return { ok: true, value: num };
      }
      if (field.type === 'enum') {
        const allowed = (field.options || []).map((o) => (isPlainObject(o) ? o.value : o));
        if (field.optionsCommand) {
          if (allowed.includes(value) || typeof value === 'string') {
            return { ok: true, value };
          }
          return { ok: false, error: t('host.schema.errOption', { value: String(value) }) };
        }
        if (allowed.length > 0 && !allowed.includes(value)) {
          return { ok: false, error: t('host.schema.errOption', { value: String(value) }) };
        }
        return { ok: true, value };
      }
      if (field.type === 'string') {
        if (typeof value !== 'string') return { ok: false, error: t('host.schema.errString', { key: field.key }) };
        return { ok: true, value };
      }
      if (field.type === 'list') {
        if (!Array.isArray(value)) return { ok: false, error: t('host.schema.errArray', { key: field.key }) };
        if (typeof field.maxItems === 'number' && value.length > field.maxItems) {
          return { ok: false, error: t('host.schema.errMaxItems', { max: field.maxItems }) };
        }
        return { ok: true, value: value.map((v) => String(v)) };
      }
      return { ok: true, value };
    }

    function notifyPluginSettingsChanged(pluginId, values = {}, changedKeys = null, secretState = null) {
      if (!pluginId) return { ok: false };
      const prevMeta = state.pluginMeta.get(pluginId);
      const schema = prevMeta?.settingsSchema || null;
      const keys = Array.isArray(changedKeys) ? [...changedKeys] : Object.keys(values || {});
      const clearedSecretKeys = new Set();
      if (!secretState && schema && Array.isArray(schema.fields)) {
        for (const f of schema.fields) {
          if (f?.writeOnly === true && keys.includes(f.key) && values[f.key] === '') {
            clearedSecretKeys.add(f.key);
          }
        }
      }

      const updatedMeta = upsertPluginMeta({
        ...(prevMeta || { id: pluginId }),
        id: pluginId,
        settingsValues: mergeSchemaDefaults(schema, values),
        ...(isPlainObject(secretState) ? { settingsSecretState: secretState } : {}),
        _clearedSecretKeys: clearedSecretKeys
      });
      const safeValues = updatedMeta?.settingsValues || mergeSchemaDefaults(schema, values);

      const localSubs = state.settingsSubs.get(pluginId);
      if (localSubs) {
        for (const fn of Array.from(localSubs)) {
          try { fn({ ...safeValues }, [...keys]); } catch {}
        }
      }

      dispatchToIsolated({
        event: 'settings.changed',
        pluginId,
        values: { ...safeValues },
        changedKeys: [...keys]
      });

      if (state.settingsMode !== 'closed' && state.activeSettingsTab === 'plugins' && state.selectedPluginId === pluginId) {
        renderSettingsBody();
      }
      return { ok: true, pluginId, values: { ...safeValues }, changedKeys: keys };
    }

    async function updatePluginSettings(pluginId, patch = {}) {
      if (!pluginId || !isPlainObject(patch)) {
        return { ok: false, errors: ['INVALID_SETTINGS_PATCH'] };
      }
      const meta = state.pluginMeta.get(pluginId);
      const schema = meta?.settingsSchema || null;
      const sanitizedPatch = {};
      const localErrors = [];

      if (schema && Array.isArray(schema.fields)) {
        const fieldMap = new Map(schema.fields.map((f) => [f.key, f]));
        for (const [k, v] of Object.entries(patch)) {
          const field = fieldMap.get(k);
          if (field) {
            const check = validateFieldLocally(field, v);
            if (!check.ok) {
              localErrors.push(check.error);
              continue;
            }
            sanitizedPatch[k] = check.value;
          } else {
            sanitizedPatch[k] = v;
          }
        }
      } else {
        Object.assign(sanitizedPatch, patch);
      }

      if (localErrors.length > 0) {
        return { ok: false, errors: localErrors };
      }

      const prevValues = getPluginSettings(pluginId);
      const candidateValues = { ...prevValues, ...sanitizedPatch };
      const changedKeys = Object.keys(sanitizedPatch);

      if (hasBridgeAvailable()) {
        try {
          const res = await hostBridgePost('/host/settings', {
            pluginId,
            action: 'update',
            values: sanitizedPatch
          });
          if (res?.ok === false) {
            return { ok: false, errors: res.errors || [res.error || 'SETTINGS_UPDATE_FAILED'] };
          }
          const finalValues = isPlainObject(res?.values) ? res.values : candidateValues;
          const finalKeys = Array.isArray(res?.changedKeys) ? res.changedKeys : changedKeys;
          const resSecretState = isPlainObject(res?.secretState) ? res.secretState : null;
          if (!(Number(res?.rendererNotified) > 0)) {
            notifyPluginSettingsChanged(pluginId, finalValues, finalKeys, resSecretState);
          } else {
            const prevMeta = state.pluginMeta.get(pluginId);
            upsertPluginMeta({
              ...(prevMeta || { id: pluginId }),
              id: pluginId,
              settingsValues: mergeSchemaDefaults(prevMeta?.settingsSchema || null, finalValues),
              ...(resSecretState ? { settingsSecretState: resSecretState } : {})
            });
          }
          return { ok: true, values: finalValues, secretState: resSecretState || undefined, changedKeys: finalKeys };
        } catch (err) {
          return { ok: false, errors: [err?.message || String(err)] };
        }
      }

      const nextSecretState = isPlainObject(meta?.settingsSecretState) ? { ...meta.settingsSecretState } : {};
      if (schema && Array.isArray(schema.fields)) {
        for (const f of schema.fields) {
          if (f?.writeOnly === true && Object.prototype.hasOwnProperty.call(sanitizedPatch, f.key)) {
            nextSecretState[f.key] = Boolean(String(sanitizedPatch[f.key] || '').trim());
          }
        }
      }
      const notified = notifyPluginSettingsChanged(pluginId, candidateValues, changedKeys, nextSecretState);
      return { ok: true, values: notified.values || candidateValues, secretState: nextSecretState, changedKeys };
    }

    async function executeCommand(pluginId, commandId, args = []) {
      const cmdId = String(commandId || '').trim();
      if (!cmdId) throw new Error('commandId is required');
      const cmdArgs = Array.isArray(args) ? args : [];
      if (hasBridgeAvailable()) {
        return await hostBridgePost('/host/commands/run', {
          pluginId: pluginId || undefined,
          commandId: cmdId,
          args: cmdArgs
        });
      }
      const local = state.localCommands.get(cmdId);
      if (local && typeof local.handler === 'function') {
        const result = await local.handler(...cmdArgs);
        return { ok: true, result };
      }
      throw new Error(`COMMAND_UNAVAILABLE: ${cmdId}`);
    }

    // 锚点解析与共享 MutationObserver 中心
    function resolveAnchorSelectors(anchorName, registryOverride = null) {
      const reg = registryOverride || state.anchorsRegistry;
      const def = reg?.anchors?.[anchorName];
      if (!def || !Array.isArray(def.versions) || !def.versions.length) return [];
      return def.versions[0].selectors || [];
    }

    function isHostOwnedElement(el) {
      if (!el) return false;
      let cur = el;
      while (cur) {
        if (
          cur === hostEl
          || cur === safeModePillHostEl
          || cur === browserOccluderEl
          || cur === modalDialogEl
          || cur === modalBackdropEl
          || cur === nativeState.mountHostEl
        ) return true;
        if (
          cur.id === HOST_ELEMENT_ID
          || cur.id === SAFE_MODE_PILL_HOST_ID
          || cur.id === 'agy-popover-browser-occluder'
          || cur.id === NATIVE_SETTINGS_MOUNT_ID
          || cur.id === 'agy-settings-modal'
          || cur.getAttribute?.('data-agy-settings-page-host') === 'true'
        ) return true;
        cur = cur.parentElement || null;
      }
      return false;
    }

    function getActiveHealthAnchorsRegistry() {
      if (state.healthAnchors?.anchors && Object.keys(state.healthAnchors.anchors).length > 0) {
        return state.healthAnchors;
      }
      return state.anchorsRegistry || { anchors: {} };
    }

    const SETTINGS_ON_DEMAND_ANCHORS = new Set(['settings.dialog', 'settings.nav', 'settings.content']);

    function getAnchorPresence(anchorName, registryOverride = null) {
      const reg = registryOverride || getActiveHealthAnchorsRegistry();
      const raw = reg?.anchors?.[anchorName]?.presence ?? state.anchorsRegistry?.anchors?.[anchorName]?.presence;
      return raw === 'on-demand' ? 'on-demand' : 'always';
    }

    function probeHealthAnchors(registryOverride = null, settingsExpectedOverride = undefined) {
      const reg = registryOverride || getActiveHealthAnchorsRegistry();
      const names = Object.keys(reg.anchors || {});
      const settingsExpected = settingsExpectedOverride !== undefined
        ? Boolean(settingsExpectedOverride)
        : isSettingsExpectedInDom();
      const items = names.map((name) => {
        const presence = getAnchorPresence(name, reg);
        const selectors = resolveAnchorSelectors(name, reg);
        let matchedSelector = null;
        if (doc && typeof doc.querySelectorAll === 'function') {
          for (const sel of selectors) {
            try {
              const list = Array.from(doc.querySelectorAll(sel));
              if (list.some((el) => el && !isHostOwnedElement(el))) {
                matchedSelector = sel;
                break;
              }
            } catch {}
          }
        } else if (doc && typeof doc.querySelector === 'function') {
          for (const sel of selectors) {
            try {
              const el = doc.querySelector(sel);
              if (el && !isHostOwnedElement(el)) {
                matchedSelector = sel;
                break;
              }
            } catch {}
          }
        }
        let status = 'missing';
        if (matchedSelector) {
          status = 'ok';
        } else if (presence === 'on-demand' && !(settingsExpected && SETTINGS_ON_DEMAND_ANCHORS.has(name))) {
          status = 'inactive';
        }
        return {
          name,
          presence,
          status,
          matchedSelector
        };
      });
      const healthyCount = items.filter((item) => item.status === 'ok').length;
      const missingCount = items.filter((item) => item.status === 'missing').length;
      const inactiveCount = items.filter((item) => item.status === 'inactive').length;
      const alwaysItems = items.filter((item) => item.presence === 'always');
      const onDemandItems = items.filter((item) => item.presence === 'on-demand');
      return {
        total: items.length,
        healthyCount,
        missingCount,
        inactiveCount,
        alwaysTotal: alwaysItems.length,
        alwaysHealthyCount: alwaysItems.filter((item) => item.status === 'ok').length,
        alwaysMissingCount: alwaysItems.filter((item) => item.status === 'missing').length,
        onDemandTotal: onDemandItems.length,
        onDemandActiveCount: onDemandItems.filter((item) => item.status === 'ok').length,
        onDemandInactiveCount: onDemandItems.filter((item) => item.status === 'inactive').length,
        onDemandMissingCount: onDemandItems.filter((item) => item.status === 'missing').length,
        items
      };
    }

    function hasNativeSettingsMarkerInDom() {
      if (!doc) return false;
      const markerSelector = '[data-testid="settings-dialog"],[data-testid="settings-sidebar"],[data-testid="settings-content"],[data-testid="settings-main-scroller"],[data-testid="settings-nav-item-Account"],[role="dialog"].settings-modal-container,[role="dialog"][aria-label*="Settings"],[role="dialog"][aria-label*="设置"]';
      if (typeof doc.querySelectorAll === 'function') {
        try {
          const list = Array.from(doc.querySelectorAll(markerSelector));
          if (list.some((el) => el && !isHostOwnedElement(el))) return true;
        } catch {}
      } else if (typeof doc.querySelector === 'function') {
        try {
          const marker = doc.querySelector(markerSelector);
          if (marker && !isHostOwnedElement(marker)) return true;
        } catch {}
      }
      return Boolean(queryAnchor('settings.nav') || queryAnchor('settings.content'));
    }

    function isSettingsExpectedInDom() {
      if (state.settingsMode === 'native') return true;
      if (state.settingsInjectionAttemptFailed && state.hostSettings.injectNativeSettings !== false) return true;
      return hasNativeSettingsMarkerInDom();
    }

    function collectRuntimePluginStates() {
      const ids = Array.from(new Set([
        ...state.pluginInstances.keys(),
        ...state.isolatedPlugins.keys(),
        ...state.rendererErrors.keys(),
        ...state.pluginMeta.keys()
      ])).sort();
      const list = [];
      for (const id of ids) {
        const meta = state.pluginMeta.get(id);
        const err = state.rendererErrors.get(id);
        if (state.pluginInstances.has(id)) {
          list.push({
            id,
            rendererMounted: true,
            lastError: err ? err.message : null,
            lastErrorStack: err ? (err.stack || null) : null
          });
        } else if (err) {
          list.push({
            id,
            rendererMounted: false,
            lastError: err.message,
            lastErrorStack: err.stack || null
          });
        } else if (state.isolatedPlugins.has(id)) {
          list.push({
            id,
            rendererMounted: true,
            lastError: null,
            lastErrorStack: null
          });
        } else if (meta && meta.enabled === false) {
          list.push({
            id,
            rendererMounted: false,
            lastError: null,
            lastErrorStack: null
          });
        } else if (meta && (meta.health?.lastErrorStage === 'renderer' || meta.health?.lastError)) {
          list.push({
            id,
            rendererMounted: false,
            lastError: meta.health.lastError || null,
            lastErrorStack: meta.health.lastErrorStack || null
          });
        } else if (meta && meta.world === 'main' && meta.enabled !== false) {
          list.push({
            id,
            rendererMounted: false,
            lastError: null,
            lastErrorStack: null
          });
        }
      }
      return list;
    }

    function buildRuntimeHealthReport() {
      const probe = probeHealthAnchors(getActiveHealthAnchorsRegistry());
      return {
        targetId: state.healthTargetId,
        reportId: state.healthReportId,
        settingsExpected: isSettingsExpectedInDom(),
        anchors: { items: probe.items },
        plugins: collectRuntimePluginStates()
      };
    }

    function canReportRuntimeHealth() {
      const reg = getActiveHealthAnchorsRegistry();
      return Boolean(
        !state.disposed
        && hasBridgeAvailable()
        && state.healthTargetId
        && state.healthReportId
        && reg?.anchors
        && Object.keys(reg.anchors).length > 0
      );
    }

    async function reportRuntimeHealth({ force = false } = {}) {
      if (!canReportRuntimeHealth()) {
        return { ok: false, skipped: true };
      }
      const payload = buildRuntimeHealthReport();
      const sig = JSON.stringify({
        settingsExpected: payload.settingsExpected,
        items: payload.anchors.items,
        plugins: payload.plugins
      });
      const now = Date.now();
      const refreshThreshold = Math.max(40, Math.floor(state.healthReportIntervalMs * 0.75));
      if (!force && sig === state.lastRuntimeHealthSig && (now - state.lastRuntimeHealthSentAt < refreshThreshold)) {
        return { ok: true, deduped: true };
      }
      if (runtimeHealthInFlight) {
        try { await runtimeHealthInFlight; } catch {}
      }
      const run = (async () => {
        try {
          const res = await hostBridgePost('/host/health/runtime-report', payload);
          state.lastRuntimeHealthSig = sig;
          state.lastRuntimeHealthSentAt = Date.now();
          return res;
        } catch (err) {
          return { ok: false, error: err?.message || String(err) };
        } finally {
          if (runtimeHealthInFlight === run) {
            runtimeHealthInFlight = null;
          }
        }
      })();
      runtimeHealthInFlight = run;
      return await run;
    }

    function scheduleRuntimeHealthReport({ immediate = false } = {}) {
      if (!canReportRuntimeHealth()) return;
      if (immediate) {
        if (runtimeHealthDebounceTimer) {
          clearTimeout(runtimeHealthDebounceTimer);
          runtimeHealthDebounceTimer = null;
        }
        void reportRuntimeHealth();
        return;
      }
      if (runtimeHealthDebounceTimer) return;
      runtimeHealthDebounceTimer = setTimeout(() => {
        runtimeHealthDebounceTimer = null;
        if (!state.disposed) {
          void reportRuntimeHealth();
        }
      }, 250);
      runtimeHealthDebounceTimer.unref?.();
    }

    function startRuntimeHealthReporting() {
      if (runtimeHealthTimer || !canReportRuntimeHealth()) return;
      const initialTid = setTimeout(() => {
        hostRetryTimers.delete(initialTid);
        if (!state.disposed) {
          void reportRuntimeHealth({ force: true });
        }
      }, 0);
      /** @type {any} */ (initialTid).unref?.();
      hostRetryTimers.add(initialTid);
      runtimeHealthTimer = setInterval(() => {
        if (!state.disposed) {
          void reportRuntimeHealth({ force: true });
        }
      }, state.healthReportIntervalMs);
      /** @type {any} */ (runtimeHealthTimer).unref?.();
    }

    async function fetchHostHealth({ reportFirst = true } = {}) {
      if (!hasBridgeAvailable()) {
        return state.hostHealth;
      }
      if (hostHealthInFlight) {
        return await hostHealthInFlight;
      }
      state.hostHealthLoading = true;
      state.hostHealthError = '';
      if (state.settingsMode !== 'closed' && (state.safeModeViewOpen || state.diagnosticsExpanded)) {
        renderSettingsBody();
      }
      const run = (async () => {
        try {
          if (reportFirst && canReportRuntimeHealth()) {
            await reportRuntimeHealth({ force: true });
          }
          const res = await hostBridgePost('/host/health', {});
          if (res && res.ok && res.daemon && res.antigravity && res.cdp && res.injection && res.fault) {
            state.hostHealth = res;
            state.hostHealthError = '';
          } else if (res?.hostHealth) {
            state.hostHealth = res.hostHealth;
            state.hostHealthError = '';
          } else {
            state.hostHealthError = res?.error || t('host.health.fetchFailed');
          }
          return state.hostHealth;
        } catch (err) {
          state.hostHealthError = err?.message || String(err);
          return state.hostHealth;
        } finally {
          state.hostHealthLoading = false;
          if (hostHealthInFlight === run) hostHealthInFlight = null;
          if (!state.disposed) {
            evaluateSafeMode();
            if (state.settingsMode !== 'closed' && (state.safeModeViewOpen || state.diagnosticsExpanded)) {
              renderSettingsBody();
            }
          }
        }
      })();
      hostHealthInFlight = run;
      return await run;
    }

    function queryAnchor(anchorName, opts = {}) {
      if (!doc || typeof doc.querySelector !== 'function') return null;
      const selectors = resolveAnchorSelectors(anchorName);
      const container = opts.within || null;
      for (const sel of selectors) {
        try {
          if (container && typeof doc.querySelectorAll === 'function') {
            const list = Array.from(doc.querySelectorAll(sel));
            const inside = list.find((el) => el && el !== container && !isHostOwnedElement(el) && (typeof container.contains === 'function' ? container.contains(el) : true));
            if (inside) return inside;
          } else {
            const list = typeof doc.querySelectorAll === 'function' ? Array.from(doc.querySelectorAll(sel)) : [doc.querySelector(sel)].filter(Boolean);
            const hit = list.find((el) => el && !isHostOwnedElement(el));
            if (hit) return hit;
          }
        } catch {}
      }
      return null;
    }

    function queryAnchorAll(anchorName) {
      if (!doc || typeof doc.querySelectorAll !== 'function') return [];
      const selectors = resolveAnchorSelectors(anchorName);
      for (const sel of selectors) {
        try {
          const list = Array.from(doc.querySelectorAll(sel)).filter((el) => el && !isHostOwnedElement(el));
          if (list.length > 0) return list;
        } catch {}
      }
      return [];
    }

    // Antigravity 原生设置弹窗融合挂载器
    function teardownNativeSettingsMount() {
      closeFieldModal(false);
      state.recordingShortcutKey = null;
      state.fsGrantsAllViewPluginId = null;
      state.openComboboxKey = null;
      unmountAllSettingsPageInjections();
      if (nativeState.active && nativeState.contentEl) {
        setInlineDisplay(nativeState.contentEl, nativeState.savedContentDisplay || '');
      }
      if (nativeState.navEl) {
        nativeState.navEl.removeAttribute?.('data-agy-nav-active');
        if (nativeState.boundNavClick && typeof nativeState.navEl.removeEventListener === 'function') {
          try { nativeState.navEl.removeEventListener('click', nativeState.boundNavClick, true); } catch {}
        }
      }
      if (nativeState.navWrapEl?.remove) {
        try { nativeState.navWrapEl.remove(); } catch {}
      }
      if (nativeState.navBtnEl?.remove) {
        try { nativeState.navBtnEl.remove(); } catch {}
      }
      if (nativeState.mountHostEl?.remove) {
        try { nativeState.mountHostEl.remove(); } catch {}
      }
      const wasNative = state.settingsMode === 'native';
      nativeState.dialogEl = null;
      nativeState.navEl = null;
      nativeState.contentEl = null;
      nativeState.navWrapEl = null;
      nativeState.navBtnEl = null;
      nativeState.mountHostEl = null;
      nativeState.mountShadow = null;
      nativeState.viewRootEl = null;
      nativeState.savedContentDisplay = null;
      nativeState.active = false;
      nativeState.boundNavClick = null;
      if (wasNative) {
        state.settingsMode = 'closed';
        settingsBtnEl?.setAttribute?.('data-active', 'false');
        updateElevationAttr();
      }
    }

    function deactivateNativeSettingsView() {
      closeFieldModal(false);
      state.recordingShortcutKey = null;
      state.fsGrantsAllViewPluginId = null;
      state.openComboboxKey = null;
      if (nativeState.active && nativeState.contentEl) {
        setInlineDisplay(nativeState.contentEl, nativeState.savedContentDisplay || '');
      }
      nativeState.savedContentDisplay = null;
      nativeState.active = false;
      if (nativeState.mountHostEl) {
        setHidden(nativeState.mountHostEl, true);
      }
      if (nativeState.navEl) {
        nativeState.navEl.removeAttribute?.('data-agy-nav-active');
      }
      if (nativeState.navBtnEl) {
        nativeState.navBtnEl.setAttribute('data-active', 'false');
      }
      if (state.settingsMode === 'native') {
        state.settingsMode = 'closed';
        settingsBtnEl?.setAttribute?.('data-active', 'false');
        updateElevationAttr();
      }
      syncSettingsPageInjections();
    }

    function activateNativeSettingsView() {
      if (!nativeState.dialogEl || !nativeState.navEl || !nativeState.contentEl || !nativeState.mountHostEl || !nativeState.viewRootEl) {
        return false;
      }
      unmountAllSettingsPageInjections();
      closeAllPopovers('__settings__');
      if (modalBackdropEl && !modalBackdropEl.hidden) {
        setHidden(modalBackdropEl, true);
      }
      if (!nativeState.active) {
        nativeState.savedContentDisplay = getInlineDisplay(nativeState.contentEl);
        setInlineDisplay(nativeState.contentEl, 'none');
        setHidden(nativeState.mountHostEl, false);
        nativeState.navEl.setAttribute?.('data-agy-nav-active', 'true');
        nativeState.navBtnEl?.setAttribute?.('data-active', 'true');
        nativeState.active = true;
      }
      state.settingsMode = 'native';
      settingsBtnEl?.setAttribute?.('data-active', 'true');
      applyThemeVars();
      renderSettingsView();
      if (state.activeSettingsTab === 'plugins' && hasBridgeAvailable() && !state.manageLoading) {
        void fetchManagePlugins();
      } else if (state.activeSettingsTab === 'settings' && hasBridgeAvailable()) {
        if (!state.notificationsLoading) void fetchNotificationsState();
        if (!state.updatesStatusLoading) void fetchUpdateStatus();
      }
      return true;
    }

    function bindNativeSiblingNavButtons(navEl, agyBtn) {
      if (!navEl || typeof navEl.querySelectorAll !== 'function') return;
      const candidates = Array.from(navEl.querySelectorAll('button, [role="tab"], [role="menuitem"], [role="option"], a'));
      for (const btn of candidates) {
        if (!btn || btn === agyBtn || btn.getAttribute?.('data-agy-native-nav') === 'true') continue;
        if (nativeState.boundSiblingBtns.has(btn)) continue;
        nativeState.boundSiblingBtns.add(btn);
        btn.addEventListener?.('click', () => {
          if (nativeState.active) {
            deactivateNativeSettingsView();
          }
        });
      }
    }

    function findSplitSiblingContent(navEl) {
      let cur = navEl;
      for (let depth = 0; cur && cur.parentElement && depth < 5; depth++) {
        const parent = cur.parentElement;
        const siblings = Array.from(parent.children || []).filter(
          (sib) => sib && sib !== cur && sib !== navEl && !isHostOwnedElement(sib)
        );
        for (const sib of siblings) {
          const scrollArea = sib.querySelector ? sib.querySelector('.overflow-auto') : null;
          if (scrollArea && scrollArea !== navEl && scrollArea.parentElement && !isHostOwnedElement(scrollArea)) {
            return { splitRoot: parent, contentEl: scrollArea };
          }
        }
        for (const sib of siblings) {
          const kids = Array.from(sib.children || []);
          const cls = String(sib.className || '');
          if (kids.length > 0 || /\boverflow-auto\b/.test(cls)) {
            return { splitRoot: parent, contentEl: sib };
          }
        }
        cur = parent;
      }
      return null;
    }

    function resolveNativeSettingsNodes() {
      let navEl = queryAnchor('settings.nav');
      let dialogEl = null;
      if (navEl) {
        dialogEl = (typeof navEl.closest === 'function' ? navEl.closest('[role="dialog"], [aria-modal="true"]') : null)
          || queryAnchor('settings.dialog');
      } else {
        dialogEl = queryAnchor('settings.dialog');
        if (dialogEl) {
          navEl = queryAnchor('settings.nav', { within: dialogEl });
        }
      }
      if (!navEl) return null;

      let contentEl = dialogEl ? queryAnchor('settings.content', { within: dialogEl }) : null;
      if (!contentEl) {
        const splitMatch = findSplitSiblingContent(navEl);
        if (splitMatch) {
          contentEl = splitMatch.contentEl;
          if (!dialogEl) dialogEl = splitMatch.splitRoot;
        }
      }
      if (!dialogEl || !contentEl || navEl === contentEl || !contentEl.parentElement) {
        return null;
      }
      return { dialogEl, navEl, contentEl };
    }

    function syncNativeSettingsIntegration() {
      if (state.disposed || !doc?.createElement) return false;
      if (state.hostSettings.injectNativeSettings === false) {
        state.settingsInjectionAttemptFailed = false;
        if (nativeState.dialogEl || nativeState.navBtnEl || nativeState.mountHostEl) {
          teardownNativeSettingsMount();
        }
        syncSettingsPageInjections();
        return false;
      }
      const resolved = resolveNativeSettingsNodes();
      if (!resolved) {
        if (nativeState.dialogEl) teardownNativeSettingsMount();
        return false;
      }
      const { dialogEl, navEl, contentEl } = resolved;

      if (nativeState.dialogEl && (nativeState.dialogEl !== dialogEl || nativeState.navEl !== navEl || nativeState.contentEl !== contentEl)) {
        teardownNativeSettingsMount();
      }

      nativeState.dialogEl = dialogEl;
      nativeState.navEl = navEl;
      nativeState.contentEl = contentEl;

      // 防重复注入左侧导航按钮
      let navBtn = navEl.querySelector ? navEl.querySelector('[data-agy-native-nav="true"]') : null;
      let navWrap = navBtn?.parentElement?.getAttribute?.('data-agy-native-nav-wrap') === 'true'
        ? navBtn.parentElement
        : null;
      if (!navBtn) {
        navBtn = doc.createElement('button');
        navBtn.type = 'button';
        navBtn.setAttribute('data-agy-native-nav', 'true');
        navBtn.setAttribute('data-active', 'false');
        const navIcon = createIconEl('nativeNav', 'ag-native-nav-icon');
        navIcon.setAttribute('data-agy-native-nav-icon', 'true');
        navBtn.appendChild(navIcon);
        const navLbl = doc.createElement('span');
        navLbl.textContent = 'Agy-Daddy';
        navBtn.appendChild(navLbl);
        navBtn.addEventListener('click', (ev) => {
          ev?.stopPropagation?.();
          activateNativeSettingsView();
        });

        const navKids = Array.from(navEl.children || []);
        const scrollListEl = navKids.find((ch) => /\boverflow-y-auto\b/.test(String(ch?.className || ''))) || null;
        const isSidebarTestId = navEl.getAttribute?.('data-testid') === 'settings-sidebar';
        const targetListEl = (isSidebarTestId || scrollListEl) ? (scrollListEl || navEl) : null;

        if (targetListEl) {
          navWrap = doc.createElement('div');
          navWrap.className = 'relative group/nav-item mx-2';
          navWrap.setAttribute('data-agy-native-nav-wrap', 'true');
          navWrap.appendChild(navBtn);

          const listKids = Array.from(targetListEl.children || []);
          const sectionRef = listKids.find((ch, idx) => {
            if (idx < 2) return false;
            const cls = String(ch?.className || '');
            const txt = String(ch?.textContent || '').trim();
            if (/\bmt-2\b/.test(cls)) return true;
            if (/^(Workspaces|Projects|Not in Project|工作区|项目|未在项目中)$/i.test(txt)) return true;
            return false;
          });
          const spacerRef = listKids.find(
            (ch) => /\bflex-1\b/.test(String(ch?.className || '')) && (!ch.children || ch.children.length === 0)
          );
          const insertRef = sectionRef || spacerRef || null;
          if (insertRef && typeof targetListEl.insertBefore === 'function') {
            targetListEl.insertBefore(navWrap, insertRef);
          } else {
            targetListEl.appendChild(navWrap);
          }
        } else {
          navEl.appendChild(navBtn);
        }
      } else if (navBtn.querySelector && !navBtn.querySelector('[data-agy-native-nav-icon="true"]')) {
        const navIcon = createIconEl('nativeNav', 'ag-native-nav-icon');
        navIcon.setAttribute('data-agy-native-nav-icon', 'true');
        if (navBtn.firstChild && typeof navBtn.insertBefore === 'function') {
          navBtn.insertBefore(navIcon, navBtn.firstChild);
        } else {
          navBtn.appendChild(navIcon);
        }
      }
      nativeState.navWrapEl = navWrap;
      nativeState.navBtnEl = navBtn;

      if (!nativeState.boundNavClick && typeof navEl.addEventListener === 'function') {
        nativeState.boundNavClick = (ev) => {
          const target = ev?.target;
          if (!target) return;
          if (target === nativeState.navBtnEl) return;
          if (typeof nativeState.navBtnEl?.contains === 'function' && nativeState.navBtnEl.contains(target)) return;
          const clickedBtn = typeof target.closest === 'function'
            ? target.closest('button, [role="tab"], [role="menuitem"], [role="option"], a')
            : target;
          if (!clickedBtn || clickedBtn === nativeState.navBtnEl) return;
          if (nativeState.active) {
            deactivateNativeSettingsView();
          }
        };
        navEl.addEventListener('click', nativeState.boundNavClick, true);
      }
      bindNativeSiblingNavButtons(navEl, navBtn);

      // 同级挂载 Shadow DOM 容器（绝不修改原生 settings.content 内部 React 子树）
      const parentEl = contentEl.parentElement;
      let mountHost = parentEl.querySelector ? parentEl.querySelector(`#${NATIVE_SETTINGS_MOUNT_ID}`) : null;
      if (!mountHost) {
        mountHost = doc.createElement('div');
        mountHost.id = NATIVE_SETTINGS_MOUNT_ID;
        mountHost.setAttribute('data-host-role', 'native-settings');
        mountHost.setAttribute('data-theme', state.themeMode === 'light' ? 'light' : 'dark');
        setHidden(mountHost, true);

        const mountShadow = typeof mountHost.attachShadow === 'function'
          ? mountHost.attachShadow({ mode: 'open' })
          : mountHost;

        const styleEl = doc.createElement('style');
        styleEl.id = 'agy-native-settings-style';
        styleEl.textContent = typeof __AGY_HOST_CSS__ === 'string' ? __AGY_HOST_CSS__ : '';
        mountShadow.appendChild(styleEl);

        const viewRoot = doc.createElement('div');
        viewRoot.id = 'agy-native-settings-root';
        viewRoot.className = 'agy-settings-view';
        mountShadow.appendChild(viewRoot);

        insertAfter(parentEl, mountHost, contentEl);
        nativeState.mountHostEl = mountHost;
        nativeState.mountShadow = mountShadow;
        nativeState.viewRootEl = viewRoot;
        applyThemeVars();
        syncViewportContract();
      } else {
        nativeState.mountHostEl = mountHost;
        nativeState.mountShadow = mountHost.shadowRoot || mountHost;
        const cssText = typeof __AGY_HOST_CSS__ === 'string' ? __AGY_HOST_CSS__ : '';
        let styleEl = nativeState.mountShadow.querySelector?.('#agy-native-settings-style')
          || nativeState.mountShadow.querySelector?.('style');
        if (!styleEl && doc?.createElement) {
          styleEl = doc.createElement('style');
          styleEl.id = 'agy-native-settings-style';
          if (nativeState.mountShadow.firstChild && typeof nativeState.mountShadow.insertBefore === 'function') {
            nativeState.mountShadow.insertBefore(styleEl, nativeState.mountShadow.firstChild);
          } else {
            nativeState.mountShadow.appendChild?.(styleEl);
          }
        }
        if (styleEl && styleEl.textContent !== cssText) {
          styleEl.textContent = cssText;
        }
        nativeState.viewRootEl = nativeState.mountShadow.querySelector?.('#agy-native-settings-root') || nativeState.viewRootEl;
      }

      state.settingsInjectionAttemptFailed = false;
      syncSettingsPageInjections(resolved);
      return true;
    }

    // 共享 MutationObserver（流式消息过滤 + 高频突发 150ms 节流，首帧立即响应）
    let sharedObserver = null;
    let observerRafPending = false;
    let observerThrottleTimer = null;
    let lastObserverFlushAt = 0;
    let observerPendingStructural = false;
    let observerPendingChat = false;
    let observerPendingAnchorCheck = false;
    let sharedDomMutationSeq = 0;
    const OBSERVER_BURST_THROTTLE_MS = 150;
    const MAX_SHARED_MUTATION_ROOTS = 16;
    const observerPendingRoots = new Map();
    let observerPendingRootsOverflowStructural = false;
    let observerPendingRootsOverflowChat = false;
    let observerPendingRootsOmittedCount = 0;
    let observerPendingOverflowStructuralAncestor = null;
    let observerPendingOverflowChatAncestor = null;

    function findCommonConnectedAncestor(a, b) {
      const fallback = doc?.body || doc?.documentElement || null;
      if (!a || !b) return a || b || fallback;
      if (a === b) return a;
      const seen = new Set();
      let cur = a;
      while (cur) {
        seen.add(cur);
        cur = cur.parentElement || cur.parentNode || null;
      }
      cur = b;
      while (cur) {
        if (seen.has(cur) && cur.isConnected !== false) return cur;
        cur = cur.parentElement || cur.parentNode || null;
      }
      return fallback;
    }

    function hasIsolatedDomSubscribers() {
      if (state.isolatedAnchorPlugins.size > 0) return true;
      const domMutSet = state.events.get('host:dom-mutated@1');
      if (!domMutSet || domMutSet.size === 0) return false;
      for (const item of domMutSet) {
        if (item && item.isIsolated) return true;
      }
      return false;
    }

    function hasSharedMutationSubscribers() {
      return state.anchorSubs.size > 0
        || state.isolatedAnchorPlugins.size > 0
        || (state.events.get('host:dom-mutated@1')?.size || 0) > 0;
    }

    function escapeCssIdent(value) {
      const raw = String(value ?? '');
      if (!raw) return '';
      const nativeEscape = win?.CSS?.escape || globalThis.CSS?.escape;
      if (typeof nativeEscape === 'function') {
        try { return nativeEscape(raw); } catch {}
      }
      let out = '';
      for (let i = 0; i < raw.length; i++) {
        const ch = raw[i];
        const code = raw.charCodeAt(i);
        if (code === 0x0000) {
          out += '\uFFFD';
        } else if (
          (code >= 0x0001 && code <= 0x001f) ||
          code === 0x007f ||
          (i === 0 && code >= 0x0030 && code <= 0x0039) ||
          (i === 1 && code >= 0x0030 && code <= 0x0039 && raw.charCodeAt(0) === 0x002d)
        ) {
          out += `\\${code.toString(16)} `;
        } else if (i === 0 && raw.length === 1 && ch === '-') {
          out += '\\-';
        } else if (
          code >= 0x0080 ||
          ch === '-' ||
          ch === '_' ||
          (code >= 0x0030 && code <= 0x0039) ||
          (code >= 0x0041 && code <= 0x005a) ||
          (code >= 0x0061 && code <= 0x007a)
        ) {
          out += ch;
        } else {
          out += `\\${ch}`;
        }
      }
      return out;
    }

    function escapeCssAttrValue(value) {
      return String(value ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    }

    function buildRootSelectorToken(el) {
      const tag = String(el?.tagName || el?.nodeName || 'div').toLowerCase();
      const id = el?.id ? String(el.id).trim() : '';
      const testId = typeof el?.getAttribute === 'function' ? String(el.getAttribute('data-testid') || '').trim() : '';
      const role = typeof el?.getAttribute === 'function' ? String(el.getAttribute('role') || '').trim() : '';
      if (id) return `#${escapeCssIdent(id)}`;
      if (testId) return `${tag}[data-testid="${escapeCssAttrValue(testId)}"]`;
      if (role) return `${tag}[role="${escapeCssAttrValue(role)}"]`;
      return tag;
    }

    function queryAllSafe(selector) {
      if (!doc || typeof doc.querySelectorAll !== 'function' || !selector) return null;
      try {
        return Array.from(doc.querySelectorAll(selector) || []);
      } catch {
        return null;
      }
    }

    function isUniqueRootSelector(selector, targetEl) {
      const matches = queryAllSafe(selector);
      return Array.isArray(matches) && matches.length === 1 && matches[0] === targetEl;
    }

    function buildDisambiguatedSelector(el) {
      if (!el || el.isConnected === false) return null;
      const segments = [];
      let cur = el;
      let depth = 0;
      while (cur && depth < 6) {
        const tag = String(cur.tagName || cur.nodeName || '').toLowerCase();
        if (!tag) break;
        if (tag === 'html' || tag === 'body') {
          segments.unshift(tag);
          break;
        }
        const curId = cur.id ? String(cur.id).trim() : '';
        if (curId) {
          const idSel = `#${escapeCssIdent(curId)}`;
          if (isUniqueRootSelector(idSel, cur)) {
            segments.unshift(idSel);
            break;
          }
        }
        if (cur !== el && typeof cur.getAttribute === 'function') {
          const curTid = String(cur.getAttribute('data-testid') || '').trim();
          if (curTid) {
            const tidSel = `${tag}[data-testid="${escapeCssAttrValue(curTid)}"]`;
            if (isUniqueRootSelector(tidSel, cur)) {
              segments.unshift(tidSel);
              break;
            }
          }
        }
        let seg = buildRootSelectorToken(cur);
        const parent = cur.parentElement;
        if (parent && parent.children) {
          const kids = Array.from(parent.children);
          const idx = kids.indexOf(cur);
          if (idx >= 0) {
            seg = `${seg}:nth-child(${idx + 1})`;
          }
        }
        segments.unshift(seg);
        cur = parent;
        depth++;
      }
      const finalCandidate = segments.join(' > ');
      if (finalCandidate && isUniqueRootSelector(finalCandidate, el)) {
        return finalCandidate;
      }
      return null;
    }

    function findFallbackAncestorEntry(el) {
      let cur = el?.parentElement || el?.parentNode || null;
      while (cur) {
        if (cur.nodeType === undefined || cur.nodeType === 1) {
          if (cur.isConnected !== false) {
            const curId = cur.id ? String(cur.id).trim() : '';
            const curTid = typeof cur.getAttribute === 'function' ? String(cur.getAttribute('data-testid') || '').trim() : '';
            const curRole = typeof cur.getAttribute === 'function' ? String(cur.getAttribute('role') || '').trim() : '';
            const isDocRoot = cur === doc?.body || cur === doc?.documentElement;
            if (curId || curTid || curRole || isDocRoot) {
              const sel = buildRootSelectorToken(cur);
              if (isDocRoot || isUniqueRootSelector(sel, cur)) {
                return { selector: sel, fallback: true };
              }
            }
          }
        }
        cur = cur.parentElement || cur.parentNode || null;
      }
      return { selector: 'html', fallback: true };
    }

    function describeSharedMutationRoot(target, kind) {
      let el = target;
      if (el && el.nodeType === 3) {
        el = el.parentElement || el.parentNode || null;
      }
      if (!el || (el.nodeType !== undefined && el.nodeType !== 1)) {
        return { kind, selector: 'html', tag: 'html' };
      }
      const tag = String(el.tagName || el.nodeName || 'div').toLowerCase();
      const id = el.id ? String(el.id).trim() : '';
      const testId = typeof el.getAttribute === 'function' ? String(el.getAttribute('data-testid') || '').trim() : '';
      const role = typeof el.getAttribute === 'function' ? String(el.getAttribute('role') || '').trim() : '';
      const hasIdent = Boolean(id || testId || role || tag === 'html' || tag === 'body');
      let selector = buildRootSelectorToken(el);
      let fallback = false;
      let locatorHint = '';
      if (el.isConnected === false || !hasIdent || !isUniqueRootSelector(selector, el)) {
        const disambiguated = buildDisambiguatedSelector(el);
        if (disambiguated) {
          selector = disambiguated;
        } else {
          const fb = findFallbackAncestorEntry(el);
          locatorHint = selector;
          selector = fb.selector;
          fallback = true;
        }
      }
      const entry = { kind, selector, tag };
      if (id) entry.id = id;
      if (testId) entry.testId = testId;
      if (role) entry.role = role;
      if (fallback) {
        entry.fallback = true;
        if (locatorHint) entry.targetSelector = locatorHint;
      }
      return entry;
    }

    function recordPendingMutationRoot(target, kind) {
      let el = target;
      if (el && el.nodeType === 3) {
        el = el.parentElement || el.parentNode || null;
      }
      if (!el || (el.nodeType !== undefined && el.nodeType !== 1)) {
        el = doc?.documentElement || null;
      }
      if (!el) return;
      const existing = observerPendingRoots.get(el);
      if (existing) {
        if (kind === 'structural' && existing !== 'structural') {
          observerPendingRoots.set(el, 'structural');
        }
        return;
      }
      if (observerPendingRoots.size >= MAX_SHARED_MUTATION_ROOTS) {
        observerPendingRootsOmittedCount++;
        if (kind === 'structural') {
          observerPendingRootsOverflowStructural = true;
          observerPendingOverflowStructuralAncestor = observerPendingOverflowStructuralAncestor
            ? findCommonConnectedAncestor(observerPendingOverflowStructuralAncestor, el)
            : el;
        } else {
          observerPendingRootsOverflowChat = true;
          observerPendingOverflowChatAncestor = observerPendingOverflowChatAncestor
            ? findCommonConnectedAncestor(observerPendingOverflowChatAncestor, el)
            : el;
        }
        return;
      }
      observerPendingRoots.set(el, kind);
    }

    function classifySharedMutationTarget(target) {
      let cur = target?.nodeType === 3 ? (target?.parentElement || target?.parentNode || null) : target;
      while (cur) {
        if (cur.id === 'agy-daddy-host') return 'host';
        if (typeof cur.getAttribute === 'function') {
          if (cur.getAttribute('data-agy-settings-page-host') === 'true') return 'host';
          const testId = cur.getAttribute('data-testid');
          if (testId === 'agent-response' || testId === 'user-message') return 'chat';
        }
        cur = cur.parentElement || cur.parentNode || null;
      }
      return 'structural';
    }

    function scheduleSharedObserverRaf() {
      if (state.disposed || observerRafPending) return;
      observerRafPending = true;
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(flushSharedAnchorObservers);
      } else {
        setTimeout(flushSharedAnchorObservers, 16);
      }
    }

    function flushSharedAnchorObservers() {
      observerRafPending = false;
      if (state.disposed) return;
      lastObserverFlushAt = Date.now();
      const runStructural = observerPendingStructural;
      const runChat = observerPendingChat;
      const runAnchors = observerPendingAnchorCheck || runStructural;
      const isolatedSubscribers = hasIsolatedDomSubscribers();
      const domMutSet = state.events.get('host:dom-mutated@1');
      let hasMainWorldDomSubscribers = false;
      if (domMutSet && domMutSet.size > 0) {
        for (const item of domMutSet) {
          if (item && !item.isIsolated && typeof item.fn === 'function') {
            hasMainWorldDomSubscribers = true;
            break;
          }
        }
      }
      const overflowStructural = observerPendingRootsOverflowStructural;
      const overflowChat = observerPendingRootsOverflowChat;
      const omittedRootsCount = observerPendingRootsOmittedCount;
      const overflowStructuralAncestor = observerPendingOverflowStructuralAncestor;
      const overflowChatAncestor = observerPendingOverflowChatAncestor;
      observerPendingRootsOverflowStructural = false;
      observerPendingRootsOverflowChat = false;
      observerPendingRootsOmittedCount = 0;
      observerPendingOverflowStructuralAncestor = null;
      observerPendingOverflowChatAncestor = null;
      const rootsTruncated = omittedRootsCount > 0 || overflowStructural || overflowChat;
      const roots = [];
      if ((runStructural || runChat || runAnchors) && (isolatedSubscribers || hasMainWorldDomSubscribers)) {
        const rootByKey = new Map();
        const addResolvedRoot = (el, kind, isOverflow) => {
          const entry = describeSharedMutationRoot(el, kind);
          if (isOverflow) {
            entry.overflow = true;
            entry.fallback = true;
          }
          const key = `${entry.kind}:${entry.selector}:${entry.targetSelector || ''}`;
          const prev = rootByKey.get(key);
          if (prev) {
            if (isOverflow) {
              prev.overflow = true;
              prev.fallback = true;
            }
          } else {
            rootByKey.set(key, entry);
            roots.push(entry);
          }
        };
        for (const [el, kind] of observerPendingRoots.entries()) {
          addResolvedRoot(el, kind, false);
        }
        if (overflowStructural) {
          addResolvedRoot(overflowStructuralAncestor || doc?.documentElement || null, 'structural', true);
        }
        if (overflowChat) {
          addResolvedRoot(overflowChatAncestor || doc?.documentElement || null, 'chat', true);
        }
      }
      observerPendingRoots.clear();
      observerPendingStructural = false;
      observerPendingChat = false;
      observerPendingAnchorCheck = false;
      if (runStructural) {
        syncNativeSettingsIntegration();
        syncExternalDialogLayering();
        syncAuxSidebarState();
      }
      if (runAnchors) {
        for (const sub of Array.from(state.anchorSubs.values())) {
          const el = queryAnchor(sub.anchorName);
          if (el !== sub.lastHit) {
            sub.lastHit = el;
            const t0 = Date.now();
            try {
              sub.fn(el);
            } catch (err) {
              recordPluginRuntimeError(sub.pluginId, err);
            } finally {
              getMetric(sub.pluginId).observerMs += (Date.now() - t0);
            }
          }
        }
      }
      if (runStructural || runChat || runAnchors) {
        const sigPayload = {
          structural: runStructural,
          chat: runChat,
          roots,
          rootsTruncated,
          seq: ++sharedDomMutationSeq,
          ts: lastObserverFlushAt
        };
        if (rootsTruncated) {
          sigPayload.omittedRootsCount = omittedRootsCount;
          const overflowKinds = [];
          if (overflowStructural) overflowKinds.push('structural');
          if (overflowChat) overflowKinds.push('chat');
          sigPayload.overflowKinds = overflowKinds;
        }
        if (isolatedSubscribers) {
          dispatchToIsolated({ event: 'dom.mutated', ...sigPayload });
        }
        if (hasMainWorldDomSubscribers) {
          for (const item of Array.from(domMutSet)) {
            if (!item.isIsolated && typeof item.fn === 'function') {
              try { item.fn(sigPayload); } catch {}
            }
          }
        }
      }
      if (runStructural) {
        evaluateSafeMode();
        scheduleRuntimeHealthReport();
      }
    }

    function ensureSharedObserver() {
      if (sharedObserver || typeof MutationObserver !== 'function' || !doc?.documentElement) return;
      sharedObserver = new MutationObserver((records) => {
        if (state.disposed) return;
        if (!Array.isArray(records) || records.length === 0) {
          observerPendingStructural = true;
          observerPendingAnchorCheck = true;
          recordPendingMutationRoot(doc?.documentElement || null, 'structural');
        } else {
          for (const rec of records) {
            if (!rec || !rec.target) {
              observerPendingStructural = true;
              observerPendingAnchorCheck = true;
              recordPendingMutationRoot(doc?.documentElement || null, 'structural');
              continue;
            }
            const kind = classifySharedMutationTarget(rec.target);
            if (kind === 'structural') {
              observerPendingStructural = true;
              observerPendingAnchorCheck = true;
              recordPendingMutationRoot(rec.target, 'structural');
              continue;
            }
            if (kind === 'chat') {
              observerPendingChat = true;
              recordPendingMutationRoot(rec.target, 'chat');
              if (state.anchorSubs.size > 0 || state.isolatedAnchorPlugins.size > 0) {
                observerPendingAnchorCheck = true;
              }
            }
          }
        }
        if (!observerPendingStructural && !((observerPendingAnchorCheck || observerPendingChat) && hasSharedMutationSubscribers())) {
          observerPendingChat = false;
          observerPendingAnchorCheck = false;
          return;
        }
        if (observerRafPending || observerThrottleTimer !== null) return;
        const elapsed = Date.now() - lastObserverFlushAt;
        if (elapsed >= OBSERVER_BURST_THROTTLE_MS) {
          scheduleSharedObserverRaf();
        } else {
          const waitMs = Math.max(16, OBSERVER_BURST_THROTTLE_MS - elapsed);
          observerThrottleTimer = setTimeout(() => {
            observerThrottleTimer = null;
            scheduleSharedObserverRaf();
          }, waitMs);
          observerThrottleTimer.unref?.();
        }
      });
      try {
        sharedObserver.observe(doc.documentElement, { childList: true, subtree: true });
      } catch {}
    }

    function recordPluginRuntimeError(pluginId, err) {
      const now = Date.now();
      const arr = (state.crashCounts.get(pluginId) || []).filter((t) => now - t <= 60000);
      arr.push(now);
      state.crashCounts.set(pluginId, arr);
      const errMsg = err?.message || String(err || t('host.renderer.unknownError'));
      const errStack = typeof err?.stack === 'string' && err.stack ? err.stack : null;
      state.rendererErrors.set(pluginId, { message: errMsg, stack: errStack, at: now });
      const metric = getMetric(pluginId);
      metric.crashes = arr.length;
      if (arr.length >= 3) {
        void disposePlugin(pluginId);
      }
      renderPluginAlertCapsule();
      renderUnits();
      evaluateSafeMode();
      scheduleRuntimeHealthReport({ immediate: true });
      return { crashes: arr.length, circuitOpen: arr.length >= 3, error: errMsg };
    }

    function formatCompactCount(val) {
      const n = Number(val);
      if (!Number.isFinite(n) || n < 0) return '--';
      if (n >= 1000000) {
        const m = n / 1000000;
        return m >= 10 ? `${Math.round(m)}M` : `${m.toFixed(1).replace(/\.0$/, '')}M`;
      }
      if (n >= 1000) {
        const k = n / 1000;
        return k >= 10 ? `${Math.round(k)}k` : `${k.toFixed(1).replace(/\.0$/, '')}k`;
      }
      return String(Math.floor(n));
    }

    function isGitHubSpec(raw) {
      if (typeof raw !== 'string') return false;
      const s = raw.trim();
      return s.startsWith('github:') || s.startsWith('git@github.com:') || /^((?:git\+)?https?:\/\/)github\.com\//i.test(s);
    }

    function isNpmSpec(raw) {
      return typeof raw === 'string' && raw.trim().startsWith('npm:');
    }

    function ingestMarketStatsMap(statsMap) {
      if (!isPlainObject(statsMap)) return;
      for (const [id, st] of Object.entries(statsMap)) {
        if (id && isPlainObject(st)) {
          state.marketStats.set(id, { ...st });
        }
      }
    }

    function syncUpdateSummaryState(summary, hostTarget = null) {
      if (isPlainObject(summary)) {
        state.updatesSummary = { ...summary };
      }
      const availCount = Number(state.updatesSummary?.availableCount || 0);
      const hostAvail = Boolean(
        state.updatesSummary?.hostAvailable
        || hostTarget?.status === 'available'
        || (hostTarget?.latestVersion && hostTarget?.currentVersion && hostTarget.latestVersion !== hostTarget.currentVersion && hostTarget.status !== 'up_to_date')
      );
      const hasUpdate = availCount > 0 || hostAvail;
      const currentVersion = hostTarget?.currentVersion || state.updatesStatus?.hostVersion || state.updateInfo?.currentVersion || HOST_VERSION;
      const latestVersion = hostTarget?.latestVersion || state.updateInfo?.latestVersion || currentVersion;
      state.updateInfo = {
        hasUpdate,
        currentVersion,
        latestVersion
      };
      const dot = shadow?.querySelector ? shadow.querySelector('#agy-update-dot') : null;
      if (dot) setHidden(dot, !state.updateInfo.hasUpdate);
      if (settingsBtnEl) {
        settingsBtnEl.setAttribute(
          'title',
          state.updateInfo.hasUpdate
            ? (availCount > 0 ? t('host.topbar.settingsUpdatesCount', { count: availCount }) : t('host.topbar.settingsUpdateAvailable'))
            : t('host.topbar.settingsTitle')
        );
      }
      if (state.auxSidebarExpanded) {
        renderUnits();
      }
    }

    function applyUpdateStatusPayload(data) {
      if (!isPlainObject(data)) return false;
      const hasShape = Boolean(data.targets || data.hostVersion || data.summary || data.scheduler);
      if (!hasShape) return false;
      state.updatesStatus = { ...data };
      if (isPlainObject(data.targets) && Array.isArray(state.managePlugins) && state.managePlugins.length > 0) {
        state.managePlugins = state.managePlugins.map((p) => {
          if (!p || !p.id) return p;
          const nextTarget = data.targets[p.id];
          if (!isPlainObject(nextTarget)) return p;
          return {
            ...p,
            pinned: nextTarget.pinned !== undefined ? Boolean(nextTarget.pinned) : p.pinned,
            updateInfo: { ...nextTarget }
          };
        });
      }
      if (isPlainObject(data.settings)) {
        const s = data.settings;
        if (VALID_UPDATE_CHANNELS.has(s.updateChannel)) state.hostSettings.updateChannel = s.updateChannel;
        if (VALID_AUTO_UPDATE_MODES.has(s.autoUpdateMode)) state.hostSettings.autoUpdateMode = s.autoUpdateMode;
        if (VALID_UPDATE_INTERVALS.has(s.updateCheckInterval)) state.hostSettings.updateCheckInterval = s.updateCheckInterval;
        if (VALID_UPDATE_SOURCES.has(s.updateSourcePreference)) state.hostSettings.updateSourcePreference = s.updateSourcePreference;
        if (s.npmRegistryUrl !== undefined && isValidHttpUrlOrEmpty(s.npmRegistryUrl)) {
          state.hostSettings.npmRegistryUrl = normalizeNpmRegistryUrlInput(s.npmRegistryUrl);
        }
        if (s.githubTokenConfigured !== undefined) {
          state.hostSettings.githubTokenConfigured = Boolean(s.githubTokenConfigured);
        }
        if (['settings', 'env', 'none'].includes(s.githubTokenSource)) {
          state.hostSettings.githubTokenSource = s.githubTokenSource;
        }
      }
      syncUpdateSummaryState(data.summary || null, data.targets?.host || null);
      return true;
    }

    // 插件管理与设置中心数据聚合
    function applyManagePayload(data) {
      if (isPlainObject(data?.marketStats)) {
        ingestMarketStatsMap(data.marketStats);
      }
      if (data && Object.prototype.hasOwnProperty.call(data, 'hostRestartNotice')) {
        const nextNotice = isPlainObject(data.hostRestartNotice) ? { ...data.hostRestartNotice } : null;
        const prevSig = state.hostRestartNotice ? `${state.hostRestartNotice.required}:${state.hostRestartNotice.reason || ''}:${state.hostRestartNotice.message || ''}` : '';
        const nextSig = nextNotice ? `${nextNotice.required}:${nextNotice.reason || ''}:${nextNotice.message || ''}` : '';
        state.hostRestartNotice = nextNotice;
        if (!nextNotice?.required || nextSig !== prevSig) {
          state.hostRestartDismissed = false;
        }
      }
      if (data && Object.prototype.hasOwnProperty.call(data, 'proxyFallback')) {
        state.proxyFallback = isPlainObject(data.proxyFallback) ? { ...data.proxyFallback } : null;
      }
      if (Array.isArray(data?.knownWorkspaceRoots)) {
        state.knownWorkspaceRoots = data.knownWorkspaceRoots.filter((r) => typeof r === 'string' && r.trim());
      }
      if (Array.isArray(data?.plugins)) {
        const nextManagedIds = new Set(data.plugins.map((p) => p?.id).filter(Boolean));
        if (typeof data?.uninstalled === 'string' && data.uninstalled && !nextManagedIds.has(data.uninstalled) && !state.pluginInstances.has(data.uninstalled)) {
          state.pluginMeta.delete(data.uninstalled);
        }
        state.managePlugins = data.plugins;
        if (isPlainObject(state.updatesStatus)) {
          const nextTargets = isPlainObject(state.updatesStatus.targets) ? { ...state.updatesStatus.targets } : {};
          for (const p of data.plugins) {
            if (p?.id && isPlainObject(p.updateInfo)) {
              nextTargets[p.id] = { ...p.updateInfo };
            }
          }
          state.updatesStatus = {
            ...state.updatesStatus,
            targets: nextTargets,
            ...(isPlainObject(data?.updatesSummary) ? { summary: { ...data.updatesSummary } } : {})
          };
        }
        for (const p of data.plugins) {
          if (isPlainObject(p?.marketStats) && p.id) {
            state.marketStats.set(p.id, { ...p.marketStats });
          }
          if (p?.id && p.active && !p.health?.lastError && !p.health?.circuitOpen) {
            state.rendererErrors.delete(p.id);
          }
          upsertPluginMeta(p);
        }
      }
      if (Array.isArray(data?.catalog)) {
        state.manageCatalog = data.catalog;
        for (const c of data.catalog) {
          if (isPlainObject(c?.marketStats) && c.id) {
            state.marketStats.set(c.id, { ...c.marketStats });
          }
        }
      }
      if (isPlainObject(data?.updatesSummary)) {
        syncUpdateSummaryState(data.updatesSummary, state.updatesStatus?.targets?.host || null);
      }
      if (isPlainObject(data?.marketplace)) {
        if (Array.isArray(data.marketplace.sources)) {
          state.marketplaceSources = data.marketplace.sources;
        }
        if (isPlainObject(data.marketplace.entriesBySource)) {
          const bySource = new Map();
          for (const [srcId, arr] of Object.entries(data.marketplace.entriesBySource)) {
            if (Array.isArray(arr)) bySource.set(srcId, arr);
          }
          state.marketplaceEntriesBySource = bySource;
        }
        if (Array.isArray(data.marketplace.partialErrors)) {
          state.marketplacePartialErrors = data.marketplace.partialErrors;
        }
        if (state.marketplaceFilterSourceId && state.marketplaceFilterSourceId !== 'all') {
          const activeExists = state.marketplaceSources.some(
            (s) => s.id === state.marketplaceFilterSourceId && s.enabled !== false
          );
          if (state.marketplaceSources.length > 0 && !activeExists) {
            state.marketplaceFilterSourceId = 'all';
          }
        }
      }
      renderPluginAlertCapsule();
      renderUnits();
    }

    function getCombinedPlugins() {
      const byId = new Map();
      const addOrMerge = (p) => {
        if (!p || !p.id) return;
        const prev = byId.get(p.id) || {};
        byId.set(p.id, { ...prev, ...p });
      };

      for (const p of state.managePlugins) {
        addOrMerge({
          ...p,
          displayName: pickLocaleText(p.displayName, p.id),
          description: pickLocaleText(p.description, '')
        });
      }
      for (const meta of state.pluginMeta.values()) {
        if (state.managePlugins.length > 0 && !byId.has(meta.id) && meta.sourceKind !== 'memory') {
          // 如果后端已返回权威安装列表，仅补充已运行或有本地 meta 的插件
          if (!state.pluginInstances.has(meta.id)) continue;
        }
        addOrMerge(meta);
      }
      for (const id of state.pluginInstances.keys()) {
        if (!byId.has(id)) {
          addOrMerge({
            id,
            displayName: id,
            description: '',
            version: '1.0.0',
            trustLevel: id.startsWith('agy-daddy.') ? 'T0' : (id.startsWith('community.') ? 'T1' : 'T2'),
            enabled: true,
            active: true,
            hasNative: false,
            hasRollback: false,
            permissions: [],
            settingsSchema: null,
            settingsValues: {},
            commands: [],
            topbarUnits: [],
            sourceKind: 'memory'
          });
        }
      }
      for (const u of state.units.values()) {
        if (!byId.has(u.pluginId)) {
          addOrMerge({
            id: u.pluginId,
            displayName: u.pluginId,
            description: '',
            version: '1.0.0',
            trustLevel: u.pluginId.startsWith('agy-daddy.') ? 'T0' : (u.pluginId.startsWith('community.') ? 'T1' : 'T2'),
            enabled: true,
            active: true,
            hasNative: false,
            hasRollback: false,
            permissions: [],
            settingsSchema: null,
            settingsValues: {},
            commands: [],
            topbarUnits: [{ id: u.id }],
            sourceKind: 'memory'
          });
        }
      }
      for (const id of state.rendererErrors.keys()) {
        if (!byId.has(id)) {
          addOrMerge({
            id,
            displayName: id,
            description: '',
            version: '1.0.0',
            trustLevel: id.startsWith('agy-daddy.') ? 'T0' : (id.startsWith('community.') ? 'T1' : 'T2'),
            enabled: true,
            active: false,
            hasNative: false,
            hasRollback: false,
            permissions: [],
            settingsSchema: null,
            settingsValues: {},
            commands: [],
            topbarUnits: [],
            sourceKind: 'memory'
          });
        }
      }

      const list = [];
      for (const item of byId.values()) {
        const meta = state.pluginMeta.get(item.id);
        const schema = item.settingsSchema || meta?.settingsSchema || null;
        const values = mergeSchemaDefaults(schema, meta?.settingsValues || item.settingsValues || {});
        const liveUnits = Array.from(state.units.values()).filter((u) => u.pluginId === item.id);
        const hasTopbarUnits = liveUnits.length > 0
          ? true
          : (!state.topbarSuppressedPlugins.has(item.id) && Array.isArray(item.topbarUnits) && item.topbarUnits.length > 0);
        list.push({
          ...item,
          displayName: pickLocaleText(item.displayName, item.id),
          description: pickLocaleText(item.description, ''),
          detailDescription: pickLocaleText(item.detailDescription ?? meta?.detailDescription, ''),
          settingsSchema: schema,
          settingsValues: values,
          approvedReadPaths: Array.isArray(item.approvedReadPaths) ? item.approvedReadPaths : (meta?.approvedReadPaths || []),
          approvedWritePaths: Array.isArray(item.approvedWritePaths) ? item.approvedWritePaths : (meta?.approvedWritePaths || []),
          autoGrantNewWorkspaces: item.autoGrantNewWorkspaces !== undefined ? Boolean(item.autoGrantNewWorkspaces) : Boolean(meta?.autoGrantNewWorkspaces),
          commands: Array.isArray(item.commands) ? item.commands : (meta?.commands || []),
          topbarUnits: Array.isArray(item.topbarUnits) ? item.topbarUnits : (meta?.topbarUnits || []),
          hasTopbarUnits
        });
      }
      return list.sort((a, b) => a.id.localeCompare(b.id));
    }

    function isLocalSourcePlugin(plugin) {
      if (!plugin || typeof plugin !== 'object') return false;
      const kind = String(plugin.sourceKind || '').trim().toLowerCase();
      const spec = String(plugin.sourceSpec || '').trim();
      return kind === 'local' && !spec.startsWith('bundled:');
    }

    function isPluginHubSkipped(p) {
      if (!p) return false;
      if (p.hubSkipped) return true;
      if (!state.hubProxyMode) return false;
      const lvl = String(p.trustLevel || (String(p.id || '').startsWith('agy-daddy.') ? 'T0' : 'T2')).toUpperCase();
      return lvl !== 'T0';
    }

    function createLocalSourceChip(plugin) {
      const chip = doc.createElement('span');
      chip.className = 'ag-chip';
      chip.setAttribute('data-tone', 'accent');
      chip.setAttribute('data-plugin-local-badge', plugin.id);
      const spec = String(plugin.sourceSpec || '').trim();
      const localPath = plugin.installHealth?.symlinkTarget
        || (spec.startsWith('local:') ? spec.slice('local:'.length).trim() : '');
      if (localPath) {
        chip.setAttribute('title', plugin.installHealth?.isSymlink ? t('host.localBadge.symlinkTitle', { path: localPath }) : t('host.localBadge.dirTitle', { path: localPath }));
      } else {
        chip.setAttribute('title', t('host.localBadge.defaultTitle'));
      }
      chip.textContent = t('host.localBadge.text');
      return chip;
    }

    function getPluginDiagnosticIssue(p) {
      if (!p || !p.id) return null;
      const installHealth = isPlainObject(p.installHealth) ? p.installHealth : null;
      const isMissingPath = Boolean(
        (installHealth && installHealth.status !== 'ok') ||
        p.health?.lastErrorCode === 'INSTALL_PATH_MISSING'
      );
      if (p.enabled === false && !isMissingPath) return null;
      if (isPluginHubSkipped(p) && !isMissingPath) return null;

      const metric = getMetric(p.id);
      const crashes = Math.max(metric.crashes, Number(p.health?.crashesInWindow || 0));
      const circuitOpen = crashes >= 3 || Boolean(p.health?.circuitOpen);
      const localRenderErr = state.rendererErrors.get(p.id);
      const remoteStage = p.health?.lastErrorStage || null;
      const isRendererErr = Boolean(localRenderErr || (remoteStage === 'renderer' && p.health?.lastError));
      const isInactive = p.active === false;

      if (!isMissingPath && !isInactive && !circuitOpen && !isRendererErr) {
        return null;
      }

      const displayName = pickLocaleText(p.displayName, p.id);
      const repairCandidates = Array.isArray(installHealth?.repairCandidates) ? installHealth.repairCandidates : [];
      const bestRepair = repairCandidates[0] || null;

      if (isMissingPath) {
        const isBrokenLink = installHealth?.status === 'broken_symlink';
        const rawError = isBrokenLink && installHealth?.symlinkTarget
          ? t('host.diag.brokenSymlinkError', { target: installHealth.symlinkTarget })
          : (p.health?.lastError || t('host.diag.dirMissingError'));
        const suggestion = bestRepair
          ? t('host.diag.repairSuggestionFound', { label: bestRepair.label, target: bestRepair.target })
          : t('host.diag.repairSuggestionMissing');
        return {
          id: p.id,
          displayName,
          statusKind: 'path_missing',
          statusLabel: isBrokenLink ? t('host.diag.statusPathMissing') : t('host.diag.statusFileMissing'),
          tone: 'danger',
          error: rawError,
          errorCode: 'INSTALL_PATH_MISSING',
          errorStage: 'load',
          suggestion,
          crashes,
          circuitOpen: false,
          isMissingPath: true,
          installHealth,
          repairCandidates,
          bestRepair,
          plugin: p
        };
      }

      const rawError = localRenderErr?.message
        || p.health?.lastError
        || (circuitOpen
          ? t('host.diag.circuitError', { crashes })
          : t('host.diag.inactiveError'));
      const errorCode = p.health?.lastErrorCode || (circuitOpen ? 'CIRCUIT_OPEN' : (isRendererErr ? 'RENDERER_MOUNT_FAILED' : 'NOT_ACTIVE'));
      const errorStage = localRenderErr ? 'renderer' : (remoteStage || 'activate');
      const suggestion = p.health?.lastErrorSuggestion || (
        circuitOpen
          ? t('host.diag.circuitSuggestion')
          : (isRendererErr
              ? t('host.diag.rendererSuggestion')
              : t('host.diag.activateSuggestion'))
      );

      let statusKind = 'inactive';
      let statusLabel = t('host.diag.statusInactive');
      let tone = 'warn';
      if (circuitOpen) {
        statusKind = 'circuit';
        statusLabel = t('host.diag.statusCircuit');
        tone = 'danger';
      } else if (isRendererErr) {
        statusKind = 'renderer_error';
        statusLabel = t('host.diag.statusInjectFailed');
        tone = isInactive ? 'danger' : 'warn';
      } else if (p.health?.lastError) {
        statusKind = 'activate_failed';
        statusLabel = t('host.diag.statusInactive');
        tone = 'danger';
      }

      return {
        id: p.id,
        displayName,
        statusKind,
        statusLabel,
        tone,
        error: rawError,
        errorCode,
        errorStage,
        suggestion,
        crashes,
        circuitOpen,
        isMissingPath: false,
        installHealth,
        repairCandidates: [],
        bestRepair: null,
        plugin: p
      };
    }

    function getUnusablePlugins() {
      const issues = [];
      for (const p of getCombinedPlugins()) {
        const issue = getPluginDiagnosticIssue(p);
        if (issue) issues.push(issue);
      }
      return issues;
    }

    function renderPluginAlertCapsule() {
      const issues = getUnusablePlugins();
      if (!pluginAlertBtnEl) {
        if (issues.length > 0 && doc && typeof doc.createElement === 'function' && !state.disposed) {
          ensureDomShell();
        } else {
          return issues;
        }
      }
      if (!pluginAlertBtnEl) return issues;

      if (issues.length === 0) {
        setHidden(pluginAlertBtnEl, true);
        pluginAlertBtnEl.removeAttribute?.('data-tone');
        pluginAlertBtnEl.removeAttribute?.('data-issue-count');
        pluginAlertBtnEl.removeAttribute?.('title');
        pluginAlertBtnEl.removeAttribute?.('aria-label');
        if (pluginAlertPopoverEl && !pluginAlertPopoverEl.hidden) {
          setHidden(pluginAlertPopoverEl, true);
          pluginAlertBtnEl.setAttribute?.('data-active', 'false');
          pluginAlertBtnEl.setAttribute?.('aria-expanded', 'false');
        }
        return issues;
      }

      const hasDanger = issues.some((i) => i.tone === 'danger');
      setHidden(pluginAlertBtnEl, false);
      pluginAlertBtnEl.setAttribute('data-tone', hasDanger ? 'danger' : 'warn');
      pluginAlertBtnEl.setAttribute('data-issue-count', String(issues.length));

      const namesSummary = issues.slice(0, 3).map((i) => `${i.displayName}(${i.statusLabel})`).join(t('host.common.listSep'));
      const morePart = issues.length > 3 ? t('host.diag.alertTipMore', { count: issues.length }) : '';
      const tipText = t('host.diag.alertTip', { summary: namesSummary, more: morePart });
      pluginAlertBtnEl.setAttribute('title', tipText);
      pluginAlertBtnEl.setAttribute('aria-label', tipText);

      clearElement(pluginAlertBtnEl);
      const iconWrap = doc.createElement('span');
      iconWrap.className = 'ag-unit-icon';
      iconWrap.appendChild(createIconEl('alertTriangle'));
      pluginAlertBtnEl.appendChild(iconWrap);
      const lbl = doc.createElement('span');
      lbl.className = 'ag-plugin-alert-text';
      lbl.textContent = issues.length === 1 ? t('host.diag.alertBtnSingle') : t('host.diag.alertBtnMulti', { count: issues.length });
      pluginAlertBtnEl.appendChild(lbl);

      if (pluginAlertListEl) {
        clearElement(pluginAlertListEl);
        for (const issue of issues) {
          const rowBtn = doc.createElement('button');
          rowBtn.type = 'button';
          rowBtn.className = 'ag-plugin-alert-item';
          rowBtn.setAttribute('data-alert-plugin-id', issue.id);

          const rowMain = doc.createElement('div');
          rowMain.className = 'ag-plugin-alert-item-main';
          const head = doc.createElement('div');
          head.className = 'ag-plugin-alert-item-head';
          const nameEl = doc.createElement('span');
          nameEl.className = 'ag-plugin-alert-item-name';
          nameEl.textContent = issue.displayName;
          const chip = doc.createElement('span');
          chip.className = 'ag-chip';
          chip.setAttribute('data-tone', issue.tone);
          chip.textContent = issue.statusLabel;
          head.appendChild(nameEl);
          head.appendChild(chip);
          const errEl = doc.createElement('div');
          errEl.className = 'ag-plugin-alert-item-err';
          errEl.textContent = issue.error;
          rowMain.appendChild(head);
          rowMain.appendChild(errEl);

          rowBtn.appendChild(rowMain);
          rowBtn.appendChild(createIconEl('chevronRight'));
          rowBtn.addEventListener('click', () => {
            togglePluginAlertPopover(false);
            void openSettings({ tab: 'plugins', pluginId: issue.id, focusDiagnostics: true });
          });
          pluginAlertListEl.appendChild(rowBtn);
        }
      }
      return issues;
    }

    function getViewportSize() {
      const vw = Number(win?.innerWidth || doc?.documentElement?.clientWidth || 1280);
      const vh = Number(win?.innerHeight || doc?.documentElement?.clientHeight || 800);
      return {
        vw: Number.isFinite(vw) && vw > 0 ? vw : 1280,
        vh: Number.isFinite(vh) && vh > 0 ? vh : 800
      };
    }

    function getViewportContractState() {
      const { vw, vh } = getViewportSize();
      const compact = vw > 0 && vw <= COMPACT_VIEWPORT_MAX_WIDTH_PX;
      const short = vh > 0 && vh <= SHORT_VIEWPORT_MAX_HEIGHT_PX;
      const safeBottomPx = (compact || short) ? SAFE_BOTTOM_PX : 0;
      return { vw, vh, compact, short, safeBottomPx };
    }

    function applyViewportAttrsToTarget(target, contract) {
      if (!target) return;
      if (contract.compact) target.setAttribute?.('data-agy-compact-viewport', 'true');
      else target.removeAttribute?.('data-agy-compact-viewport');
      if (contract.short) target.setAttribute?.('data-agy-short-viewport', 'true');
      else target.removeAttribute?.('data-agy-short-viewport');
      target.style?.setProperty?.('--ag-safe-bottom', `${contract.safeBottomPx}px`);
    }

    function syncViewportContract() {
      const contract = getViewportContractState();
      applyViewportAttrsToTarget(doc?.documentElement, contract);
      const collectSettingsPageHostElsFn = /** @type {any} */ (globalThis).collectSettingsPageHostEls;
      const spHosts = typeof collectSettingsPageHostElsFn === 'function' ? collectSettingsPageHostElsFn() : [];
      for (const target of [hostEl, nativeState.mountHostEl, safeModePillHostEl, ...spHosts]) {
        applyViewportAttrsToTarget(target, contract);
      }
      return contract;
    }

    function clampSafeModePillCoords(rawLeft, rawTop, width = 168, height = 32) {
      const { vw, vh, compact, short } = getViewportContractState();
      const margin = 8;
      const bottomMargin = (compact || short) ? SAFE_BOTTOM_PX : margin;
      const w = Number.isFinite(width) && width > 0 ? width : 168;
      const h = Number.isFinite(height) && height > 0 ? height : 32;
      const maxLeft = Math.max(margin, vw - w - margin);
      const maxTop = Math.max(margin, vh - h - bottomMargin);
      return {
        left: Math.min(maxLeft, Math.max(margin, Math.round(rawLeft))),
        top: Math.min(maxTop, Math.max(margin, Math.round(rawTop)))
      };
    }

    function applySafeModePillPosition(pos = null) {
      if (!safeModePillHostEl?.style) return;
      safeModePillHostEl.style.setProperty('position', 'fixed');
      safeModePillHostEl.style.setProperty('z-index', '2147483647');
      if (pos && Number.isFinite(pos.left) && Number.isFinite(pos.top)) {
        safeModePillHostEl.style.setProperty('left', `${Math.round(pos.left)}px`);
        safeModePillHostEl.style.setProperty('top', `${Math.round(pos.top)}px`);
        safeModePillHostEl.style.setProperty('right', 'auto');
        safeModePillHostEl.style.setProperty('bottom', 'auto');
      } else {
        const { compact, short } = getViewportContractState();
        safeModePillHostEl.style.setProperty('right', compact ? '8px' : '16px');
        safeModePillHostEl.style.setProperty('bottom', (compact || short) ? `${SAFE_BOTTOM_PX}px` : '16px');
        safeModePillHostEl.style.setProperty('left', 'auto');
        safeModePillHostEl.style.setProperty('top', 'auto');
      }
    }

    function clampSafeModePillPosition() {
      if (!safeModePillHostEl || !state.safeModePillPos) return;
      const rect = typeof safeModePillHostEl.getBoundingClientRect === 'function'
        ? safeModePillHostEl.getBoundingClientRect()
        : null;
      const w = (rect && Number.isFinite(rect.width) && rect.width > 0) ? rect.width : 168;
      const h = (rect && Number.isFinite(rect.height) && rect.height > 0) ? rect.height : 32;
      const clamped = clampSafeModePillCoords(state.safeModePillPos.left, state.safeModePillPos.top, w, h);
      state.safeModePillPos = clamped;
      applySafeModePillPosition(clamped);
    }

    function detachSafeModePillDragListeners() {
      if (!safeModePillDragState) return;
      const d = safeModePillDragState;
      safeModePillDragState = null;
      safeModePillBtnEl?.removeAttribute?.('data-dragging');
      if (doc?.removeEventListener) {
        if (d.onMove) {
          doc.removeEventListener('pointermove', d.onMove, true);
          doc.removeEventListener('mousemove', d.onMove, true);
        }
        if (d.onUp) {
          doc.removeEventListener('pointerup', d.onUp, true);
          doc.removeEventListener('pointercancel', d.onUp, true);
          doc.removeEventListener('mouseup', d.onUp, true);
        }
      }
      if (win?.removeEventListener) {
        if (d.onMove) {
          win.removeEventListener('pointermove', d.onMove, true);
          win.removeEventListener('mousemove', d.onMove, true);
        }
        if (d.onUp) {
          win.removeEventListener('pointerup', d.onUp, true);
          win.removeEventListener('pointercancel', d.onUp, true);
          win.removeEventListener('mouseup', d.onUp, true);
        }
      }
    }

    function startSafeModePillDrag(ev, source) {
      if (state.disposed || !safeModePillHostEl) return;
      if (ev && ev.button !== undefined && ev.button !== 0) return;
      if (safeModePillDragState) {
        if (safeModePillDragState.source === 'pointer' && source === 'mouse') return;
        detachSafeModePillDragListeners();
      }

      const { vw, vh } = getViewportSize();
      const rect = typeof safeModePillHostEl.getBoundingClientRect === 'function'
        ? safeModePillHostEl.getBoundingClientRect()
        : null;
      const width = (rect && Number.isFinite(rect.width) && rect.width > 0) ? rect.width : 168;
      const height = (rect && Number.isFinite(rect.height) && rect.height > 0) ? rect.height : 32;
      const hasRectOrigin = Boolean(rect && Number.isFinite(rect.left) && Number.isFinite(rect.top) && (rect.width > 0 || rect.height > 0));
      const startLeft = hasRectOrigin
        ? rect.left
        : (state.safeModePillPos ? state.safeModePillPos.left : Math.max(8, vw - width - 16));
      const startTop = hasRectOrigin
        ? rect.top
        : (state.safeModePillPos ? state.safeModePillPos.top : Math.max(8, vh - height - 16));
      const startClientX = Number(ev?.clientX ?? 0);
      const startClientY = Number(ev?.clientY ?? 0);

      let moved = false;
      const onMove = (moveEv) => {
        if (!safeModePillDragState || state.disposed) return;
        const cx = Number(moveEv?.clientX ?? startClientX);
        const cy = Number(moveEv?.clientY ?? startClientY);
        const dx = cx - startClientX;
        const dy = cy - startClientY;
        if (!moved && Math.hypot(dx, dy) < 5) return;
        if (!moved) {
          moved = true;
          suppressNextSafeModePillClick = true;
          safeModePillBtnEl?.setAttribute?.('data-dragging', 'true');
        }
        moveEv?.preventDefault?.();
        const clamped = clampSafeModePillCoords(startLeft + dx, startTop + dy, width, height);
        state.safeModePillPos = clamped;
        applySafeModePillPosition(clamped);
      };

      const onUp = () => {
        detachSafeModePillDragListeners();
        if (moved) {
          suppressNextSafeModePillClick = true;
          if (suppressSafeModeClickTimer) clearTimeout(suppressSafeModeClickTimer);
          suppressSafeModeClickTimer = setTimeout(() => {
            suppressSafeModeClickTimer = null;
            suppressNextSafeModePillClick = false;
          }, 120);
          suppressSafeModeClickTimer.unref?.();
        }
      };

      safeModePillDragState = { source, onMove, onUp };
      const target = doc?.addEventListener ? doc : (win?.addEventListener ? win : null);
      if (target) {
        if (source === 'pointer') {
          target.addEventListener('pointermove', onMove, true);
          target.addEventListener('pointerup', onUp, true);
          target.addEventListener('pointercancel', onUp, true);
        } else {
          target.addEventListener('mousemove', onMove, true);
          target.addEventListener('mouseup', onUp, true);
        }
      }
    }

    function ensureSafeModePillShell() {
      if (!doc || typeof doc.createElement !== 'function' || state.disposed) return null;
      if (safeModePillHostEl && safeModePillBtnEl) {
        const mountParent = doc.body || doc.documentElement;
        if (mountParent && safeModePillHostEl.parentElement !== mountParent && typeof mountParent.appendChild === 'function') {
          mountParent.appendChild(safeModePillHostEl);
        }
        return safeModePillShadow;
      }

      const stale = doc.getElementById ? doc.getElementById(SAFE_MODE_PILL_HOST_ID) : null;
      if (stale && stale.remove) stale.remove();
      ensureLightDomStyles();

      safeModePillHostEl = doc.createElement('div');
      safeModePillHostEl.id = SAFE_MODE_PILL_HOST_ID;
      safeModePillHostEl.setAttribute('data-agy-safe-mode', 'true');
      safeModePillHostEl.setAttribute('data-theme', state.themeMode === 'light' ? 'light' : 'dark');
      syncViewportContract();
      applySafeModePillPosition(state.safeModePillPos);
      setHidden(safeModePillHostEl, true);

      if (typeof safeModePillHostEl.attachShadow === 'function') {
        safeModePillShadow = safeModePillHostEl.attachShadow({ mode: 'open' });
      } else {
        safeModePillShadow = safeModePillHostEl;
      }

      const styleEl = doc.createElement('style');
      styleEl.textContent = typeof __AGY_HOST_CSS__ === 'string' ? __AGY_HOST_CSS__ : '';
      safeModePillShadow.appendChild(styleEl);

      safeModePillBtnEl = doc.createElement('button');
      safeModePillBtnEl.id = 'agy-safe-mode-pill';
      safeModePillBtnEl.type = 'button';
      safeModePillBtnEl.className = 'ag-safe-mode-pill';
      safeModePillBtnEl.setAttribute('aria-haspopup', 'dialog');
      safeModePillBtnEl.addEventListener('pointerdown', (ev) => startSafeModePillDrag(ev, 'pointer'));
      safeModePillBtnEl.addEventListener('mousedown', (ev) => startSafeModePillDrag(ev, 'mouse'));
      safeModePillBtnEl.addEventListener('click', (ev) => {
        if (suppressNextSafeModePillClick) {
          suppressNextSafeModePillClick = false;
          if (suppressSafeModeClickTimer) {
            clearTimeout(suppressSafeModeClickTimer);
            suppressSafeModeClickTimer = null;
          }
          ev?.preventDefault?.();
          ev?.stopPropagation?.();
          return;
        }
        void openSafeModeDiagnostics();
      });
      safeModePillShadow.appendChild(safeModePillBtnEl);

      const mountTarget = doc.body || doc.documentElement;
      if (mountTarget && typeof mountTarget.appendChild === 'function') {
        mountTarget.appendChild(safeModePillHostEl);
      }
      applyThemeVars();
      return safeModePillShadow;
    }

    function computeSafeModeStatus() {
      const reg = getActiveHealthAnchorsRegistry();
      const hasTopbarDef = Boolean(reg?.anchors?.['topbar.rightCluster']);
      const topbarMissing = hasTopbarDef && !queryAnchor('topbar.rightCluster');

      let liveSettingsBroken = false;
      const injectNativeEnabled = state.hostSettings.injectNativeSettings !== false;
      if (injectNativeEnabled && hasNativeSettingsMarkerInDom() && !nativeState.active && !resolveNativeSettingsNodes()) {
        liveSettingsBroken = true;
      }
      const settingsInjectionFailed = Boolean(
        injectNativeEnabled && (liveSettingsBroken || state.settingsInjectionAttemptFailed)
      );

      const pluginIssues = getUnusablePlugins();
      const probe = probeHealthAnchors(reg);
      const settingsExpected = settingsInjectionFailed || isSettingsExpectedInDom();
      const missingAnchors = probe.items
        .filter((item) => {
          if (item.status !== 'missing') return false;
          if (!settingsExpected && item.name.startsWith('settings.')) return false;
          return true;
        })
        .map((item) => item.name);
      if (topbarMissing && !missingAnchors.includes('topbar.rightCluster')) {
        missingAnchors.unshift('topbar.rightCluster');
      }
      if (settingsInjectionFailed) {
        if (!queryAnchor('settings.dialog') && !missingAnchors.includes('settings.dialog')) {
          missingAnchors.push('settings.dialog');
        }
        if (!queryAnchor('settings.nav') && !missingAnchors.includes('settings.nav')) {
          missingAnchors.push('settings.nav');
        }
      }

      const reasons = [];
      if (topbarMissing) reasons.push(t('host.safeMode.reasonTopbarMissing'));
      if (settingsInjectionFailed) reasons.push(t('host.safeMode.reasonSettingsFailed'));
      if (pluginIssues.length > 0) {
        const names = pluginIssues.slice(0, 2).map((p) => p.displayName || p.id).join(t('host.common.listSep'));
        const more = pluginIssues.length > 2 ? t('host.safeMode.reasonPluginsMore') : '';
        reasons.push(t('host.safeMode.reasonPlugins', { count: pluginIssues.length, names, more }));
      }

      const daemonFault = state.hostHealth?.fault?.active ? state.hostHealth.fault : null;
      const active = Boolean(topbarMissing || settingsInjectionFailed || pluginIssues.length > 0);
      return {
        active,
        reasons,
        missingAnchors,
        topbarMissing,
        settingsInjectionFailed,
        pluginIssues,
        daemonFault
      };
    }

    function evaluateSafeMode() {
      const next = computeSafeModeStatus();
      state.safeMode = next;
      if (state.disposed || !doc || typeof doc.createElement !== 'function') {
        return next;
      }

      if (!next.active) {
        if (safeModePillHostEl) {
          setHidden(safeModePillHostEl, true);
          safeModePillHostEl.removeAttribute?.('data-safe-mode-active');
        }
        syncTopbarEntryVisibility();
        return next;
      }

      ensureSafeModePillShell();
      if (!safeModePillHostEl || !safeModePillBtnEl) return next;

      setHidden(safeModePillHostEl, false);
      safeModePillHostEl.setAttribute('data-safe-mode-active', 'true');
      applySafeModePillPosition(state.safeModePillPos);

      const hasDanger = next.topbarMissing
        || next.settingsInjectionFailed
        || next.pluginIssues.some((i) => i.tone === 'danger')
        || Boolean(next.daemonFault);
      safeModePillBtnEl.setAttribute('data-tone', hasDanger ? 'danger' : 'warn');

      let labelText = t('host.safeMode.pillDefault');
      if (next.missingAnchors.length > 0 && next.pluginIssues.length > 0) {
        labelText = t('host.safeMode.pillAnchorsAndPlugins', { anchors: next.missingAnchors.length, plugins: next.pluginIssues.length });
      } else if (next.missingAnchors.length > 0) {
        labelText = t('host.safeMode.pillAnchors', { anchors: next.missingAnchors.length });
      } else if (next.settingsInjectionFailed) {
        labelText = t('host.safeMode.pillSettings');
      } else if (next.pluginIssues.length > 0) {
        labelText = t('host.safeMode.pillPlugins', { plugins: next.pluginIssues.length });
      }

      const tipText = t('host.safeMode.pillTip', { reasons: next.reasons.join(t('host.common.reasonSep')) });
      safeModePillBtnEl.setAttribute('title', tipText);
      safeModePillBtnEl.setAttribute('aria-label', tipText);

      clearElement(safeModePillBtnEl);
      const gripWrap = doc.createElement('span');
      gripWrap.className = 'ag-safe-mode-pill-grip';
      gripWrap.appendChild(createIconEl('grip'));
      const lbl = doc.createElement('span');
      lbl.className = 'ag-safe-mode-pill-text';
      lbl.textContent = labelText;
      safeModePillBtnEl.appendChild(gripWrap);
      safeModePillBtnEl.appendChild(lbl);

      return next;
    }

    function openSafeModeDiagnostics() {
      state.safeModeViewOpen = true;
      state.activeSettingsTab = 'plugins';
      state.selectedPluginId = null;
      state.marketplaceOpen = false;
      state.marketplaceSourcesOpen = false;
      state.hostUpdateOpen = false;
      state.diagnosticsExpanded = true;
      ensureDomShell();
      const opened = openFallbackModal();
      if (hasBridgeAvailable()) {
        void fetchHostHealth({ reportFirst: true });
      }
      return { ok: opened, mode: 'modal', safeMode: true };
    }

    function activatePluginFromUi(pluginId, opts = {}) {
      if (!pluginId) return;
      state.manageConfirmUninstallId = null;
      state.managePendingNativeUninstall = null;
      const initialLabel = getPluginDisplayName(pluginId);
      void runManageAction(pluginId, t('host.manage.activating', { id: initialLabel }), async () => {
        const res = await hostBridgePost('/host/plugins/activate', {
          pluginId,
          resetCircuit: opts.resetCircuit !== false,
          enableIfDisabled: opts.enableIfDisabled !== false,
          ...(Array.isArray(opts.grantedPermissions) ? { grantedPermissions: opts.grantedPermissions } : {})
        });
        if (state.disposed) return;
        if (res?.needsPermissionConfirm) {
          const confirmPerms = Array.from(new Set([
            ...(res.trustPolicy?.denied || []),
            ...(res.trustPolicy?.needsConfirmation || [])
          ]));
          state.managePendingPerm = {
            mode: 'activate',
            pluginId,
            spec: pluginId,
            trustLevel: res.trustPolicy?.trustLevel || 'T2',
            denied: confirmPerms,
            confirmPerms,
            granted: res.trustPolicy?.granted || [],
            warnings: res.trustPolicy?.warnings || []
          };
          applyManagePayload(res);
          const pluginLabel = getPluginDisplayName(pluginId, initialLabel);
          state.manageToast = { tone: 'warn', spinning: false, text: t('host.manage.permConfirmToast', { id: pluginLabel }) };
          return;
        }
        api.reEnablePlugin(pluginId);
        state.rendererErrors.delete(pluginId);
        if (res?.ok && res?.active) {
          state.managePendingPerm = null;
        }
        applyManagePayload(res);
        const pluginLabel = getPluginDisplayName(pluginId, initialLabel);
        if (res?.ok && res?.active) {
          state.manageToast = { tone: 'info', spinning: false, text: t('host.manage.activated', { id: pluginLabel }) };
        } else {
          state.manageToast = {
            tone: 'error',
            spinning: false,
            text: t('host.manage.activateFailed', { id: pluginLabel, error: res?.error || res?.health?.lastError || t('host.common.unknownError') })
          };
        }
      });
    }

    function activateAllInactiveFromUi() {
      state.manageConfirmUninstallId = null;
      state.managePendingNativeUninstall = null;
      const activatableIds = getCombinedPlugins()
        .filter((p) => {
          const issue = getPluginDiagnosticIssue(p);
          return Boolean(issue && !issue.isMissingPath);
        })
        .map((p) => p.id);
      void runManageAction('__activate_all__', t('host.manage.activatingAll'), async () => {
        const res = await hostBridgePost('/host/plugins/activate', {
          all: true,
          resetCircuit: true,
          includeRendererErrors: true,
          skipMissingPath: true,
          ...(activatableIds.length > 0 ? { pluginIds: activatableIds } : {})
        });
        if (state.disposed) return;
        if (Array.isArray(res?.activated)) {
          for (const id of res.activated) {
            api.reEnablePlugin(id);
            state.rendererErrors.delete(id);
          }
        }
        const okCount = Array.isArray(res?.activated) ? res.activated.length : 0;
        const failCount = Array.isArray(res?.failed) ? res.failed.length : 0;
        const pendingPermItem = Array.isArray(res?.pendingPermissions) && res.pendingPermissions.length > 0
          ? res.pendingPermissions[0]
          : (Array.isArray(res?.failed) ? res.failed.find((f) => f?.needsPermissionConfirm) : null);
        if (pendingPermItem?.id) {
          const confirmPerms = Array.from(new Set([
            ...(pendingPermItem.trustPolicy?.denied || []),
            ...(pendingPermItem.trustPolicy?.needsConfirmation || [])
          ]));
          state.managePendingPerm = {
            mode: 'activate',
            pluginId: pendingPermItem.id,
            spec: pendingPermItem.id,
            trustLevel: pendingPermItem.trustPolicy?.trustLevel || 'T2',
            denied: confirmPerms,
            confirmPerms,
            granted: pendingPermItem.trustPolicy?.granted || [],
            warnings: pendingPermItem.trustPolicy?.warnings || []
          };
          if (state.settingsMode === 'closed') {
            void openSettings({ tab: 'plugins' });
          }
        } else if (failCount === 0 && okCount > 0) {
          state.managePendingPerm = null;
        }
        applyManagePayload(res);
        if (failCount === 0 && okCount > 0) {
          state.manageToast = { tone: 'info', spinning: false, text: t('host.manage.activatedCount', { count: okCount }) };
        } else if (okCount === 0 && failCount === 1 && pendingPermItem?.id) {
          const pluginLabel = getPluginDisplayName(pendingPermItem.id);
          state.manageToast = { tone: 'warn', spinning: false, text: t('host.manage.permConfirmToast', { id: pluginLabel }) };
        } else if (failCount > 0) {
          state.manageToast = {
            tone: 'warn',
            spinning: false,
            text: t('host.manage.activatedPartial', { ok: okCount, fail: failCount })
          };
        } else {
          state.manageToast = { tone: 'info', spinning: false, text: t('host.manage.allAlreadyActive') };
        }
      });
    }

    function repairPluginFromUi(pluginId, repairOpts = {}) {
      if (!pluginId) return;
      state.manageConfirmUninstallId = null;
      state.managePendingNativeUninstall = null;
      const initialLabel = getPluginDisplayName(pluginId);
      void runManageAction(pluginId, t('host.manage.repairing', { id: initialLabel }), async () => {
        const res = await hostBridgePost('/host/plugins/repair', {
          pluginId,
          mode: repairOpts.mode || 'auto',
          ...(repairOpts.spec ? { spec: repairOpts.spec } : {}),
          ...(repairOpts.localPath ? { localPath: repairOpts.localPath } : {}),
          ...(Array.isArray(repairOpts.grantedPermissions) ? { grantedPermissions: repairOpts.grantedPermissions } : {}),
          copy: Boolean(repairOpts.copy)
        });
        if (state.disposed) return;
        if (res?.needsPermissionConfirm) {
          const confirmPerms = Array.from(new Set([
            ...(res.trustPolicy?.denied || []),
            ...(res.trustPolicy?.needsConfirmation || [])
          ]));
          state.managePendingPerm = {
            mode: 'repair',
            pluginId,
            spec: pluginId,
            trustLevel: res.trustPolicy?.trustLevel || 'T2',
            denied: confirmPerms,
            confirmPerms,
            granted: res.trustPolicy?.granted || [],
            warnings: res.trustPolicy?.warnings || [],
            repairOpts
          };
          applyManagePayload(res);
          const pluginLabel = getPluginDisplayName(pluginId, initialLabel);
          state.manageToast = { tone: 'warn', spinning: false, text: t('host.manage.permConfirmToast', { id: pluginLabel }) };
          return;
        }
        if (res?.ok && res?.active) {
          api.reEnablePlugin(pluginId);
          state.rendererErrors.delete(pluginId);
          state.repairPathDrafts.delete(pluginId);
          state.managePendingPerm = null;
        }
        applyManagePayload(res);
        const pluginLabel = getPluginDisplayName(pluginId, initialLabel);
        if (res?.ok && res?.active) {
          state.manageToast = { tone: 'info', spinning: false, text: t('host.manage.repairedAndActivated', { id: pluginLabel }) };
        } else if (res?.repaired) {
          state.manageToast = {
            tone: 'warn',
            spinning: false,
            text: t('host.manage.repairedActivateFailed', { id: pluginLabel, error: res?.error || t('host.manage.seeDiagBelow') })
          };
        } else {
          state.manageToast = {
            tone: 'error',
            spinning: false,
            text: t('host.manage.repairFailed', { id: pluginLabel, error: res?.error || t('host.manage.noAvailableDir') })
          };
        }
      });
    }

    function removeBrokenPluginFromUi(pluginId) {
      if (!pluginId) return;
      const pluginLabel = getPluginDisplayName(pluginId);
      if (state.manageConfirmUninstallId !== pluginId) {
        state.manageConfirmUninstallId = pluginId;
        state.manageToast = { tone: 'warn', spinning: false, text: t('host.manage.confirmRemoveMissing', { id: pluginLabel }) };
        renderSettingsBody();
        return;
      }
      state.manageConfirmUninstallId = null;
      state.managePendingNativeUninstall = null;
      void runManageAction(pluginId, t('host.manage.removingMissing', { id: pluginLabel }), async () => {
        const res = await hostBridgePost('/host/plugins/uninstall', {
          pluginId,
          confirmNativeDelete: true
        });
        if (state.disposed) return;
        if (res?.ok !== false && !state.pluginInstances.has(pluginId)) {
          state.pluginMeta.delete(pluginId);
        }
        state.rendererErrors.delete(pluginId);
        state.repairPathDrafts.delete(pluginId);
        applyManagePayload(res);
        if (state.selectedPluginId === pluginId) {
          state.selectedPluginId = null;
          state.focusPluginDiagnostics = null;
        }
        state.manageToast = { tone: 'info', spinning: false, text: t('host.manage.removedMissing', { id: pluginLabel }) };
      });
    }

    async function fetchMarketplaceStats(forceRefresh = false) {
      if (!hasBridgeAvailable() || state.disposed || state.marketStatsLoading) return;
      state.marketStatsLoading = true;
      try {
        const res = await hostBridgePost('/host/marketplace/stats', { forceRefresh: Boolean(forceRefresh) });
        if (state.disposed) return;
        if (res && isPlainObject(res.stats) && Object.keys(res.stats).length > 0) {
          ingestMarketStatsMap(res.stats);
          if (
            state.settingsMode !== 'closed' &&
            state.activeSettingsTab === 'plugins' &&
            !state.selectedPluginId &&
            !state.fieldModal
          ) {
            renderSettingsBody();
          }
        }
      } catch {
        // 统计接口为增强信息，失败时静默降级不污染管理页主提示
      } finally {
        state.marketStatsLoading = false;
      }
    }

    async function fetchUpdateStatus() {
      if (!hasBridgeAvailable() || state.disposed || state.updatesStatusLoading) return null;
      state.updatesStatusLoading = true;
      try {
        const res = await hostBridgePost('/host/updates/status', {});
        if (state.disposed) return null;
        if (applyUpdateStatusPayload(res)) {
          if (state.settingsMode !== 'closed' && state.activeSettingsTab === 'plugins' && !state.fieldModal) {
            renderSettingsBody();
          }
        }
        return res;
      } catch {
        // 旧版桥接或测试桩未实现 /host/updates/status 时静默忽略
        return null;
      } finally {
        state.updatesStatusLoading = false;
      }
    }

    async function fetchManagePlugins(opts = {}) {
      if (!hasBridgeAvailable()) return;
      state.manageLoading = true;
      state.manageError = '';
      if (state.settingsMode !== 'closed' && state.activeSettingsTab === 'plugins') {
        renderSettingsBody();
      }
      try {
        const res = await hostBridgePost('/host/plugins', {});
        applyManagePayload(res);
        void fetchMarketplaceStats(Boolean(opts?.forceRefreshStats));
        void fetchUpdateStatus();
        if (res?.marketplace?.cacheStale === true && !state.marketplaceSilentSyncInFlight && !state.marketplaceSyncingAll) {
          void silentSyncStaleMarketplace();
        }
      } catch (err) {
        state.manageError = err?.message || String(err);
      } finally {
        state.manageLoading = false;
        if (state.settingsMode !== 'closed' && state.activeSettingsTab === 'plugins') {
          renderSettingsBody();
        }
      }
    }

    async function runManageAction(busyId, pendingMsg, fn, actionName = null) {
      if (state.manageBusyId || state.disposed) return;
      state.manageBusyId = busyId;
      state.manageBusyAction = actionName;
      state.manageError = '';
      state.manageToast = { tone: 'info', spinning: true, text: pendingMsg };
      renderSettingsBody();
      try {
        await fn();
        if (state.disposed) return;
      } catch (err) {
        if (state.disposed) return;
        state.manageToast = { tone: 'error', spinning: false, text: t('host.manage.opFailed', { error: err?.message || String(err) }) };
      } finally {
        if (state.disposed) return;
        state.manageBusyId = null;
        state.manageBusyAction = null;
        if (state.settingsMode !== 'closed') {
          renderSettingsBody();
        }
      }
    }

    function getPluginUpdateInfo(plugin) {
      const t = state.updatesStatus?.targets?.[plugin?.id];
      if (isPlainObject(t)) return t;
      if (isPlainObject(plugin?.updateInfo)) return plugin.updateInfo;
      return null;
    }

    function formatUpdateTargetTransition(info) {
      if (!info) return '';
      if (info.currentCommit && info.latestCommit && info.currentCommit !== info.latestCommit) {
        return `${String(info.currentCommit).slice(0, 7)} → ${String(info.latestCommit).slice(0, 7)}`;
      }
      const cur = info.currentVersion || '?';
      const next = info.latestVersion || info.majorUpdateAvailable || '?';
      return `v${cur} → v${next}`;
    }

    function needsUpdateReview(info) {
      if (!info) return false;
      const addedPerms = Array.isArray(info.addedPermissions) ? info.addedPermissions : [];
      return Boolean(addedPerms.length > 0 || info.majorUpdateAvailable || info.status === 'blocked');
    }

    function isPluginBulkUpdatable(plugin, info) {
      if (!isPlainObject(info)) return false;
      const isPinned = Boolean(plugin?.pinned || info.pinned || info.blockReason === 'PLUGIN_PINNED');
      if (isPinned) return false;
      if (info.status === 'available') return true;
      if (info.status === 'blocked') {
        if (info.blockReason === 'HOST_API_INCOMPATIBLE') return false;
        return true;
      }
      return false;
    }

    /**
     * @param {string | string[]} [targets]
     * @param {string} [busyId]
     */
    function checkUpdatesFromUi(targets = 'all', busyId = '__check_updates__') {
      if (!hasBridgeAvailable()) return;
      const targetList = Array.isArray(targets) ? targets : [targets];
      const isHostOnlyCheck = targetList.length > 0 && targetList.every((t) => t === 'host' || t === 'registry');
      const isAllPluginsCheck = targets === 'plugins';
      const isSinglePluginCheck = Array.isArray(targets)
        && targetList.length === 1
        && !['all', 'plugins', 'host', 'registry'].includes(targetList[0]);
      const isPluginsOnlyCheck = isAllPluginsCheck
        || (Array.isArray(targets) && targetList.length > 0 && targetList.every((t) => t !== 'host' && t !== 'registry' && t !== 'all'));
      const pendingText = isHostOnlyCheck
        ? t('host.updates.checkingHost')
        : (isPluginsOnlyCheck ? t('host.updates.checkingPlugins') : t('host.updates.checkingAll'));
      const upToDateText = isHostOnlyCheck
        ? t('host.updates.hostUpToDate')
        : (isAllPluginsCheck
            ? t('host.updates.allPluginsUpToDate')
            : (isSinglePluginCheck ? t('host.updates.singlePluginUpToDate') : (isPluginsOnlyCheck ? t('host.updates.selectedPluginsUpToDate') : t('host.updates.allUpToDate'))));

      if (isHostOnlyCheck) {
        state.dismissedNotificationToasts.delete('host-update-error');
        state.dismissedNotificationToasts.delete('wrapper-update-notice');
      } else {
        state.dismissedNotificationToasts.delete('plugins-update-summary');
      }
      void runManageAction(busyId, pendingText, async () => {
        const res = await hostBridgePost('/host/updates/check', {
          targets,
          channel: state.hostSettings.updateChannel || 'stable',
          sourcePreference: state.hostSettings.updateSourcePreference || 'auto',
          npmRegistryUrl: state.hostSettings.npmRegistryUrl || '',
          forceRefresh: true,
          trigger: 'ui'
        });
        applyUpdateStatusPayload(res);
        const errs = Array.isArray(res?.errors) ? res.errors : [];
        const fallbacks = Array.isArray(res?.fallbacks) ? res.fallbacks : [];
        const fallbackSuffix = fallbacks.length > 0
          ? (fallbacks.some((f) => f?.reason === 'UPDATE_RATE_LIMITED')
              ? t('host.updates.fallbackRateLimited')
              : t('host.updates.fallbackUnavailable'))
          : '';
        const hasTargetsMap = isPlainObject(res?.targets);
        const pluginById = new Map();
        for (const p of getCombinedPlugins()) {
          if (p?.id) pluginById.set(p.id, p);
        }

        let availCount = 0;
        let blockedSkippedCount = 0;
        let singleTargetInfo = null;
        if (isHostOnlyCheck && hasTargetsMap) {
          availCount = targetList.filter((id) => {
            const t = res.targets[id];
            return t && (t.status === 'available' || t.status === 'blocked');
          }).length;
        } else if (isAllPluginsCheck) {
          if (hasTargetsMap) {
            for (const [id, t] of Object.entries(res.targets)) {
              if (!t || id === 'host' || id === 'registry') continue;
              if (t.kind && t.kind !== 'plugin') continue;
              const pObj = pluginById.get(id);
              if (isPluginBulkUpdatable(pObj, t)) {
                availCount++;
              } else if (t.status === 'blocked') {
                blockedSkippedCount++;
              }
            }
          } else {
            availCount = Number(res?.summary?.pluginAvailableCount ?? res?.summary?.availableCount ?? 0);
          }
        } else if (isSinglePluginCheck && hasTargetsMap) {
          singleTargetInfo = res.targets[targetList[0]] || null;
          if (singleTargetInfo && (singleTargetInfo.status === 'available' || singleTargetInfo.status === 'blocked')) {
            availCount = 1;
          }
        } else if (isPluginsOnlyCheck && hasTargetsMap) {
          for (const id of targetList) {
            const t = res.targets[id];
            if (!t) continue;
            const pObj = pluginById.get(id);
            if (isPluginBulkUpdatable(pObj, t)) {
              availCount++;
            } else if (t.status === 'blocked') {
              blockedSkippedCount++;
            }
          }
        } else {
          availCount = Number(res?.summary?.availableCount || 0);
        }

        if (errs.length > 0 && availCount === 0 && blockedSkippedCount === 0) {
          const first = errs[0];
          state.manageToast = {
            tone: 'warn',
            spinning: false,
            text: t('host.updates.checkPartialFailed', { error: formatUpdateErrorText(first?.errorCode || first?.code, first?.errorMessage || first?.message) })
          };
        } else if (res?.debounced) {
          const debouncedText = isAllPluginsCheck
            ? (availCount > 0
                ? t('host.updates.debouncedPluginsAvail', { count: availCount })
                : t('host.updates.debouncedPluginsLatest'))
            : (availCount > 0
                ? t('host.updates.debouncedItemsAvail', { count: availCount })
                : t('host.updates.debouncedItemsLatest'));
          state.manageToast = {
            tone: 'info',
            spinning: false,
            text: debouncedText
          };
        } else if (isSinglePluginCheck && singleTargetInfo && (singleTargetInfo.status === 'available' || singleTargetInfo.status === 'blocked')) {
          const transition = formatUpdateTargetTransition(singleTargetInfo);
          state.manageToast = {
            tone: singleTargetInfo.status === 'blocked' ? 'warn' : 'info',
            spinning: false,
            text: (singleTargetInfo.status === 'blocked'
              ? t('host.updates.singleBlocked', { transition, reason: formatUpdateErrorText(singleTargetInfo.blockReason || singleTargetInfo.errorCode, singleTargetInfo.errorMessage || '') })
              : t('host.updates.singleAvail', { transition })) + fallbackSuffix
          };
        } else if (isAllPluginsCheck) {
          if (availCount > 0) {
            state.manageToast = {
              tone: 'info',
              spinning: false,
              text: (errs.length > 0
                ? t('host.updates.pluginsAvailWithErrs', { count: availCount, errs: errs.length })
                : t('host.updates.pluginsAvail', { count: availCount, blocked: blockedSkippedCount > 0 ? t('host.updates.pluginsAvailBlockedPart', { count: blockedSkippedCount }) : '' })) + fallbackSuffix
            };
          } else if (blockedSkippedCount > 0) {
            state.manageToast = {
              tone: 'warn',
              spinning: false,
              text: `${t('host.updates.pluginsBlockedOnly', { count: blockedSkippedCount })}${fallbackSuffix}`
            };
          } else {
            state.manageToast = { tone: 'info', spinning: false, text: `${upToDateText}${fallbackSuffix}` };
          }
        } else if (availCount > 0) {
          state.manageToast = {
            tone: 'info',
            spinning: false,
            text: (errs.length > 0
              ? t('host.updates.itemsAvailWithErrs', { count: availCount, errs: errs.length })
              : t('host.updates.itemsAvail', { count: availCount })) + fallbackSuffix
          };
        } else {
          state.manageToast = { tone: 'info', spinning: false, text: `${upToDateText}${fallbackSuffix}` };
        }
      }, 'check');
    }

    function applyUpdatesFromUi(targets, extra = {}) {
      if (!hasBridgeAvailable()) return;
      const targetList = Array.isArray(targets) ? targets : [targets];
      const singleTarget = targetList.length === 1 ? targetList[0] : null;
      const busyId = extra.busyId || (singleTarget === 'host' ? '__host_update__' : (singleTarget && singleTarget !== 'all' ? singleTarget : '__apply_updates__'));
      const pendingText = singleTarget === 'host'
        ? t('host.updates.applyingHost')
        : (singleTarget ? t('host.updates.applyingTarget', { target: getPluginDisplayName(singleTarget) }) : t('host.updates.applyingBatch', { count: targetList.length }));

      void runManageAction(busyId, pendingText, async () => {
        const payload = {
          targets: targetList,
          channel: extra.channel || state.hostSettings.updateChannel || 'stable',
          sourcePreference: extra.sourcePreference || state.hostSettings.updateSourcePreference || 'auto',
          npmRegistryUrl: extra.npmRegistryUrl !== undefined ? extra.npmRegistryUrl : (state.hostSettings.npmRegistryUrl || ''),
          grantedPermissions: isPlainObject(extra.grantedPermissions) ? extra.grantedPermissions : {},
          allowMajor: Boolean(extra.allowMajor),
          dryRun: false,
          trigger: 'ui'
        };
        const res = await hostBridgePost('/host/updates/apply', payload);
        if (res?.needsPermissionConfirm || res?.needsMajorConfirm) {
          state.managePendingUpdateConfirm = {
            targets: targetList,
            channel: payload.channel,
            sourcePreference: payload.sourcePreference,
            npmRegistryUrl: payload.npmRegistryUrl,
            needsPermissionConfirm: Boolean(res.needsPermissionConfirm),
            needsMajorConfirm: Boolean(res.needsMajorConfirm),
            confirmations: Array.isArray(res.confirmations) ? res.confirmations : []
          };
          state.manageToast = {
            tone: 'warn',
            spinning: false,
            text: res.needsPermissionConfirm
              ? t('host.updates.needPermConfirm')
              : t('host.updates.needMajorConfirm')
          };
          return;
        }

        state.managePendingUpdateConfirm = null;
        applyManagePayload(res);
        if (res?.handoff) {
          const targetVer = res?.targetVersion || res?.results?.[0]?.toVersion || '';
          state.manageToast = {
            tone: 'info',
            spinning: false,
            text: t('host.updates.handoffUpgrading', { ver: targetVer ? t('host.updates.handoffVer', { ver: targetVer }) : '' })
          };
          return;
        }
        void fetchUpdateStatus();

        const results = Array.isArray(res?.results) ? res.results : [];
        const succeeded = results.filter((r) => r.outcome === 'succeeded');
        const rolledBack = results.filter((r) => r.outcome === 'rolled_back');
        const failed = results.filter((r) => r.outcome === 'failed' || r.outcome === 'blocked');

        if (res?.hostRestartRequired || res?.hostRestartNotice?.required) {
          state.manageToast = {
            tone: 'warn',
            spinning: false,
            text: res?.hostRestartNotice?.message || t('host.updates.restartRequired')
          };
        } else if (rolledBack.length > 0) {
          const first = rolledBack[0];
          state.manageToast = {
            tone: 'warn',
            spinning: false,
            text: t('host.updates.rolledBack', { id: getPluginDisplayName(first.targetId), error: formatUpdateErrorText(first.errorCode, first.errorMessage) })
          };
        } else if (failed.length > 0 && succeeded.length === 0) {
          const first = failed[0];
          state.manageToast = {
            tone: 'error',
            spinning: false,
            text: t('host.updates.applyFailed', { error: formatUpdateErrorText(first.errorCode, first.errorMessage) })
          };
        } else if (failed.length > 0) {
          state.manageToast = {
            tone: 'warn',
            spinning: false,
            text: t('host.updates.applyPartial', { ok: succeeded.length, fail: failed.length, error: formatUpdateErrorText(failed[0].errorCode, failed[0].errorMessage) })
          };
        } else if (succeeded.length > 0) {
          state.manageToast = {
            tone: 'info',
            spinning: false,
            text: singleTarget
              ? t('host.updates.updatedSingle', { id: getPluginDisplayName(succeeded[0].targetId), ver: succeeded[0].toVersion || '' })
              : t('host.updates.updatedBatch', { count: succeeded.length })
          };
        } else {
          state.manageToast = { tone: 'info', spinning: false, text: t('host.updates.nonePending') };
        }
      }, 'update');
    }

    function rollbackUpdateFromUi(target) {
      if (!hasBridgeAvailable() || !target) return;
      const busyId = target === 'host' ? '__host_rollback__' : target;
      const initialTargetLabel = target === 'host' ? target : getPluginDisplayName(target);
      const pendingText = target === 'host' ? t('host.updates.rollingBackHost') : t('host.updates.rollingBackTarget', { target: initialTargetLabel });
      void runManageAction(busyId, pendingText, async () => {
        const res = await hostBridgePost('/host/updates/rollback', { target, trigger: 'ui' });
        applyManagePayload(res);
        if (res?.handoff) {
          state.manageToast = {
            tone: 'info',
            spinning: false,
            text: t('host.updates.handoffRollback', { ver: res.restoredVersion || '' })
          };
          return;
        }
        void fetchUpdateStatus();
        const targetLabel = target === 'host' ? target : getPluginDisplayName(target, initialTargetLabel);
        state.manageToast = {
          tone: 'info',
          spinning: false,
          text: res?.restoredVersion
            ? t('host.updates.rolledBackTo', { target: targetLabel, ver: res.restoredVersion })
            : t('host.updates.rolledBackTarget', { target: targetLabel })
        };
      }, 'rollback');
    }

    function togglePluginPinFromUi(pluginId, pinned) {
      if (!hasBridgeAvailable() || !pluginId) return;
      const initialLabel = getPluginDisplayName(pluginId);
      void runManageAction(pluginId, pinned ? t('host.updates.pinning', { id: initialLabel }) : t('host.updates.unpinning', { id: initialLabel }), async () => {
        const res = await hostBridgePost('/host/updates/pin', { pluginId, pinned: Boolean(pinned) });
        applyManagePayload(res);
        void fetchUpdateStatus();
        const pluginLabel = getPluginDisplayName(pluginId, initialLabel);
        state.manageToast = {
          tone: 'info',
          spinning: false,
          text: pinned ? t('host.updates.pinned', { id: pluginLabel }) : t('host.updates.unpinned', { id: pluginLabel })
        };
      }, 'pin');
    }

    function closeMarketplaceSourceModal(rerenderSettings = false) {
      state.marketplaceSourceModal = null;
      for (const rootContainer of [shadow, nativeState.mountShadow]) {
        if (!rootContainer) continue;
        const stale = rootContainer.querySelector?.('#agy-marketplace-source-modal-backdrop');
        if (stale?.remove) stale.remove();
      }
      if (rerenderSettings && state.settingsMode !== 'closed') {
        renderSettingsBody();
      }
    }

    function createEmptySourceModalDraft(type = 'github') {
      if (type === 'npm') {
        return {
          registryUrl: 'https://registry.npmjs.org',
          discoverMode: 'packages',
          packages: '',
          scope: '',
          keyword: '',
          distTag: 'latest'
        };
      }
      if (type === 'git') {
        return {
          repoUrl: '',
          ref: '',
          subpath: '',
          authType: 'none',
          username: ''
        };
      }
      return {
        repo: '',
        ref: '',
        subpath: '',
        mirrorUrl: ''
      };
    }

    function openMarketplaceSourceModal(mode = 'create', source = null) {
      const srcType = mode === 'edit' && source?.type ? source.type : 'github';
      const baseCfg = createEmptySourceModalDraft(srcType);
      const rawCfg = isPlainObject(source?.config) ? source.config : {};
      const config = { ...baseCfg, ...rawCfg };
      if (srcType === 'npm' && Array.isArray(config.packages)) {
        config.packages = config.packages.join('\n');
      }
      state.marketplaceSourceModal = {
        mode: mode === 'edit' ? 'edit' : 'create',
        sourceId: mode === 'edit' && source?.id ? source.id : '',
        type: srcType,
        name: mode === 'edit' && source?.name ? source.name : '',
        enabled: mode === 'edit' ? source?.enabled !== false : true,
        config,
        token: '',
        clearToken: false,
        hasToken: Boolean(mode === 'edit' && source?.hasToken),
        fieldErrors: {},
        formError: '',
        testing: false,
        saving: false,
        testResult: null
      };
      renderMarketplaceSourceModalView();
    }

    function buildSourceDraftPayload(modal) {
      const msui = getMarketplaceSourcesUi();
      const validated = msui
        ? msui.validateSourceDraftLocally(modal.type, modal, modal.mode === 'edit', modal.hasToken, state.locale)
        : { ok: true, fieldErrors: {}, normalizedConfig: { ...modal.config }, name: String(modal.name || '').trim() };
      return {
        validated,
        payload: {
          ...(modal.mode === 'edit' && modal.sourceId ? { id: modal.sourceId, sourceId: modal.sourceId } : {}),
          type: modal.type,
          name: validated.name,
          enabled: modal.enabled !== false,
          config: validated.normalizedConfig,
          token: String(modal.token || ''),
          clearToken: Boolean(modal.clearToken)
        }
      };
    }

    async function testDraftMarketplaceSourceFromUi() {
      const modal = state.marketplaceSourceModal;
      if (!modal || modal.testing || modal.saving || !hasBridgeAvailable()) return;
      const { validated, payload } = buildSourceDraftPayload(modal);
      modal.fieldErrors = { ...validated.fieldErrors };
      modal.formError = '';
      if (!validated.ok) {
        modal.testResult = null;
        renderMarketplaceSourceModalView();
        return;
      }
      modal.testing = true;
      modal.testResult = null;
      renderMarketplaceSourceModalView();
      try {
        const res = await hostBridgePost('/host/marketplace/sources/test', payload);
        if (state.disposed || !state.marketplaceSourceModal) return;
        modal.testing = false;
        if (res?.fieldErrors && isPlainObject(res.fieldErrors)) {
          modal.fieldErrors = { ...res.fieldErrors };
        }
        modal.testResult = res || { ok: false, error: t('host.sources.testFailed') };
        renderMarketplaceSourceModalView();
      } catch (err) {
        if (state.disposed || !state.marketplaceSourceModal) return;
        modal.testing = false;
        modal.testResult = { ok: false, error: err?.message || String(err) };
        renderMarketplaceSourceModalView();
      }
    }

    async function saveDraftMarketplaceSourceFromUi() {
      const modal = state.marketplaceSourceModal;
      const msui = getMarketplaceSourcesUi();
      if (!modal || modal.testing || modal.saving || !hasBridgeAvailable()) return;
      const { validated, payload } = buildSourceDraftPayload(modal);
      modal.fieldErrors = { ...validated.fieldErrors };
      modal.formError = '';
      if (!validated.ok) {
        renderMarketplaceSourceModalView();
        return;
      }
      modal.saving = true;
      renderMarketplaceSourceModalView();
      try {
        const res = await hostBridgePost('/host/marketplace/sources/save', { ...payload, syncNow: true });
        if (state.disposed || !state.marketplaceSourceModal) return;
        if (!res || res.ok === false) {
          modal.saving = false;
          if (res?.fieldErrors && isPlainObject(res.fieldErrors)) {
            modal.fieldErrors = { ...res.fieldErrors };
          }
          modal.formError = msui
            ? msui.formatMarketplaceSourceError(res, t('host.sources.saveFailed'), state.locale)
            : (res?.error || t('host.sources.saveFailed'));
          renderMarketplaceSourceModalView();
          return;
        }
        closeMarketplaceSourceModal(false);
        applyManagePayload(res);
        if (Array.isArray(res?.sources)) {
          state.marketplaceSources = res.sources;
        }
        const savedName = res?.source?.name || payload.name || payload.type;
        if (res?.syncOk === false) {
          const syncErrText = msui
            ? msui.formatMarketplaceSourceError(res.syncError, t('host.sources.syncFailed'), state.locale)
            : (res.syncError?.errorMessage || t('host.sources.syncFailed'));
          state.manageToast = {
            tone: 'warn',
            spinning: false,
            text: t('host.sources.savedSyncFailed', { name: savedName, error: syncErrText })
          };
        } else {
          state.manageToast = {
            tone: 'info',
            spinning: false,
            text: t('host.sources.savedAndSynced', { name: savedName })
          };
        }
        if (state.settingsMode !== 'closed') {
          renderSettingsBody();
        }
      } catch (err) {
        if (state.disposed || !state.marketplaceSourceModal) return;
        modal.saving = false;
        modal.formError = err?.message || String(err);
        renderMarketplaceSourceModalView();
      }
    }

    function renderMarketplaceSourceModalView() {
      const msui = getMarketplaceSourcesUi();
      const container = getActiveModalContainerShadow();
      if (!msui || !container) return;
      msui.renderMarketplaceSourceModal({
        doc,
        container,
        modalState: state.marketplaceSourceModal,
        hasBridge: hasBridgeAvailable(),
        locale: state.locale,
        handlers: {
          onClose: () => closeMarketplaceSourceModal(false),
          onSwitchType(nextType) {
            const modal = state.marketplaceSourceModal;
            if (!modal || modal.mode === 'edit' || modal.testing || modal.saving) return;
            modal.type = nextType;
            modal.config = createEmptySourceModalDraft(nextType);
            modal.token = '';
            modal.clearToken = false;
            modal.fieldErrors = {};
            modal.formError = '';
            modal.testResult = null;
            renderMarketplaceSourceModalView();
          },
          onUpdateConfig(patch, rerender = false) {
            const modal = state.marketplaceSourceModal;
            if (!modal || !isPlainObject(patch)) return;
            Object.assign(modal.config, patch);
            if (rerender) renderMarketplaceSourceModalView();
          },
          onApplyNpmPreset(url) {
            const modal = state.marketplaceSourceModal;
            if (!modal || modal.type !== 'npm' || modal.testing || modal.saving) return;
            modal.config.registryUrl = url;
            delete modal.fieldErrors.registryUrl;
            renderMarketplaceSourceModalView();
          },
          onToggleClearToken() {
            const modal = state.marketplaceSourceModal;
            if (!modal || modal.testing || modal.saving) return;
            modal.clearToken = !modal.clearToken;
            if (modal.clearToken) modal.token = '';
            delete modal.fieldErrors.token;
            renderMarketplaceSourceModalView();
          },
          onValidateField(fieldKey) {
            const modal = state.marketplaceSourceModal;
            if (!modal || !msui) return;
            const res = msui.validateSourceDraftLocally(modal.type, modal, modal.mode === 'edit', modal.hasToken, state.locale);
            if (res.fieldErrors[fieldKey]) {
              modal.fieldErrors[fieldKey] = res.fieldErrors[fieldKey];
            } else {
              delete modal.fieldErrors[fieldKey];
            }
            renderMarketplaceSourceModalView();
          },
          onTestDraft: () => { void testDraftMarketplaceSourceFromUi(); },
          onSave: () => { void saveDraftMarketplaceSourceFromUi(); }
        }
      });
    }

    async function openMarketplaceSourcesView(returnView = 'plugins') {
      state.activeSettingsTab = 'plugins';
      state.marketplaceReturnView = returnView;
      state.marketplaceSourcesOpen = true;
      state.marketplaceOpen = false;
      state.hostUpdateOpen = false;
      state.selectedPluginId = null;
      state.marketplaceConfirmDeleteId = null;
      if (!hasBridgeAvailable()) {
        renderSettingsBody();
        return;
      }
      state.marketplaceSourcesLoading = true;
      renderSettingsBody();
      try {
        const res = await hostBridgePost('/host/marketplace/sources', {});
        if (state.disposed) return;
        if (Array.isArray(res?.sources)) {
          state.marketplaceSources = res.sources;
        }
      } catch (err) {
        if (state.disposed) return;
        state.manageToast = {
          tone: 'error',
          spinning: false,
          text: t('host.sources.loadFailed', { error: err?.message || String(err) })
        };
      } finally {
        if (!state.disposed) {
          state.marketplaceSourcesLoading = false;
          if (state.settingsMode !== 'closed') {
            renderSettingsBody();
          }
        }
      }
    }

    async function silentSyncStaleMarketplace() {
      if (!hasBridgeAvailable() || state.disposed || state.marketplaceSilentSyncInFlight || state.marketplaceSyncingAll) return;
      state.marketplaceSilentSyncInFlight = true;
      try {
        const res = await hostBridgePost('/host/marketplace/refresh', { forceRefresh: false });
        if (state.disposed) return;
        if (res && (Array.isArray(res.catalog) || Array.isArray(res.plugins) || isPlainObject(res.marketplace))) {
          applyManagePayload(res);
          if (state.settingsMode !== 'closed' && state.activeSettingsTab === 'plugins') {
            renderSettingsBody();
          }
        }
      } catch {
        // 后台静默增量同步失败不打断首屏
      } finally {
        state.marketplaceSilentSyncInFlight = false;
      }
    }

    async function refreshMarketplaceCatalogFromUi(sourceId = null) {
      if (!hasBridgeAvailable() || state.disposed || state.marketplaceSyncingAll) return;
      state.marketplaceSyncingAll = true;
      state.dismissedNotificationToasts.delete('marketplace-partial-error');
      state.manageToast = {
        tone: 'info',
        spinning: true,
        text: sourceId ? t('host.sources.syncingOne') : t('host.sources.refreshingAll')
      };
      renderSettingsBody();
      try {
        const payload = sourceId ? { sourceId, forceRefresh: true } : { forceRefresh: true };
        const res = await hostBridgePost('/host/marketplace/refresh', payload);
        if (state.disposed) return;
        const hasStructuredPayload = Boolean(
          res && (Array.isArray(res.catalog) || Array.isArray(res.plugins) || isPlainObject(res.marketplace))
        );
        if (hasStructuredPayload) {
          applyManagePayload(res);
          if (Array.isArray(res.sources)) {
            state.marketplaceSources = res.sources;
          }
          void fetchMarketplaceStats(true);
        } else {
          // 兼容尚未实现 /host/marketplace/refresh 完整返回体的桩或旧后端
          await fetchManagePlugins({ forceRefreshStats: true });
        }
        if (res?.ok === false) {
          const msui = getMarketplaceSourcesUi();
          state.manageToast = {
            tone: 'error',
            spinning: false,
            text: msui ? msui.formatMarketplaceSourceError(res, t('host.sources.refreshFailed'), state.locale) : (res.error || t('host.sources.refreshFailed'))
          };
        } else if (Array.isArray(res?.partialErrors) && res.partialErrors.length > 0) {
          const first = res.partialErrors[0];
          state.manageToast = {
            tone: 'warn',
            spinning: false,
            text: t('host.sources.partialSyncFailed', { count: res.partialErrors.length, name: first.sourceName || first.sourceId, error: first.errorMessage || t('host.sources.partialSyncError') })
          };
        } else {
          state.manageToast = {
            tone: 'info',
            spinning: false,
            text: t('host.sources.refreshed')
          };
        }
      } catch (err) {
        if (state.disposed) return;
        state.manageToast = {
          tone: 'error',
          spinning: false,
          text: t('host.sources.refreshError', { error: err?.message || String(err) })
        };
      } finally {
        if (!state.disposed) {
          state.marketplaceSyncingAll = false;
          if (state.settingsMode !== 'closed') {
            renderSettingsBody();
          }
        }
      }
    }

    async function runSourceRowAction(sourceId, actionType, pendingText, fn) {
      if (!sourceId || state.marketplaceRowBusy.has(sourceId) || state.disposed) return;
      state.marketplaceRowBusy.set(sourceId, actionType);
      state.manageToast = { tone: 'info', spinning: true, text: pendingText };
      renderSettingsBody();
      try {
        await fn();
      } catch (err) {
        if (state.disposed) return;
        state.manageToast = {
          tone: 'error',
          spinning: false,
          text: t('host.manage.opFailed', { error: err?.message || String(err) })
        };
      } finally {
        if (!state.disposed) {
          state.marketplaceRowBusy.delete(sourceId);
          if (state.settingsMode !== 'closed') {
            renderSettingsBody();
          }
        }
      }
    }

    function toggleMarketplaceSourceFromUi(src, enabled) {
      if (!src?.id || !hasBridgeAvailable()) return;
      const label = src.name || src.id;
      void runSourceRowAction(src.id, 'toggle', enabled ? t('host.sources.enabling', { name: label }) : t('host.sources.disabling', { name: label }), async () => {
        const res = await hostBridgePost('/host/marketplace/sources/toggle', { sourceId: src.id, enabled: Boolean(enabled) });
        if (state.disposed) return;
        const msui = getMarketplaceSourcesUi();
        if (!res || res.ok === false) {
          state.manageToast = {
            tone: 'error',
            spinning: false,
            text: msui ? msui.formatMarketplaceSourceError(res, t('host.sources.toggleFailed'), state.locale) : (res?.error || t('host.sources.toggleFailed'))
          };
          return;
        }
        applyManagePayload(res);
        if (Array.isArray(res.sources)) state.marketplaceSources = res.sources;
        state.manageToast = {
          tone: 'info',
          spinning: false,
          text: enabled ? t('host.sources.enabled', { name: label }) : t('host.sources.disabled', { name: label })
        };
      });
    }

    function reorderMarketplaceSourceFromUi(src, direction) {
      if (!src?.id || !hasBridgeAvailable()) return;
      const label = src.name || src.id;
      void runSourceRowAction(src.id, 'reorder', t('host.sources.reordering', { name: label }), async () => {
        const res = await hostBridgePost('/host/marketplace/sources/reorder', { sourceId: src.id, direction });
        if (state.disposed) return;
        const msui = getMarketplaceSourcesUi();
        if (!res || res.ok === false) {
          state.manageToast = {
            tone: 'error',
            spinning: false,
            text: msui ? msui.formatMarketplaceSourceError(res, t('host.sources.reorderFailed'), state.locale) : (res?.error || t('host.sources.reorderFailed'))
          };
          return;
        }
        applyManagePayload(res);
        if (Array.isArray(res.sources)) state.marketplaceSources = res.sources;
        state.manageToast = { tone: 'info', spinning: false, text: t('host.sources.reordered', { name: label }) };
      });
    }

    function testSavedMarketplaceSourceFromUi(src) {
      if (!src?.id || !hasBridgeAvailable()) return;
      const label = src.name || src.id;
      void runSourceRowAction(src.id, 'test', t('host.sources.testing', { name: label }), async () => {
        const res = await hostBridgePost('/host/marketplace/sources/test', { sourceId: src.id });
        if (state.disposed) return;
        const msui = getMarketplaceSourcesUi();
        if (res && res.ok !== false) {
          const latency = res.latencyMs !== undefined ? (isEnLocale() ? ` (${res.latencyMs}ms)` : `（${res.latencyMs}ms）`) : '';
          state.manageToast = {
            tone: 'info',
            spinning: false,
            text: t('host.sources.testSuccess', { name: label, latency, count: Number(res.pluginCount || 0) })
          };
        } else {
          state.manageToast = {
            tone: 'error',
            spinning: false,
            text: msui ? msui.formatMarketplaceSourceError(res, t('host.sources.testNamedFailed', { name: label }), state.locale) : (res?.error || t('host.sources.testFailed'))
          };
        }
      });
    }

    function removeMarketplaceSourceFromUi(src) {
      if (!src?.id || !hasBridgeAvailable()) return;
      const label = src.name || src.id;
      if (src.builtIn) {
        state.manageToast = {
          tone: 'warn',
          spinning: false,
          text: t('host.sources.officialImmutable')
        };
        renderSettingsBody();
        return;
      }
      if (state.marketplaceConfirmDeleteId !== src.id) {
        state.marketplaceConfirmDeleteId = src.id;
        state.manageToast = {
          tone: 'warn',
          spinning: false,
          text: t('host.sources.confirmDelete', { name: label })
        };
        renderSettingsBody();
        return;
      }
      state.marketplaceConfirmDeleteId = null;
      void runSourceRowAction(src.id, 'delete', t('host.sources.deleting', { name: label }), async () => {
        const res = await hostBridgePost('/host/marketplace/sources/remove', { sourceId: src.id });
        if (state.disposed) return;
        const msui = getMarketplaceSourcesUi();
        if (!res || res.ok === false) {
          state.manageToast = {
            tone: 'error',
            spinning: false,
            text: msui ? msui.formatMarketplaceSourceError(res, t('host.sources.deleteFailed'), state.locale) : (res?.error || t('host.sources.deleteFailed'))
          };
          return;
        }
        applyManagePayload(res);
        if (Array.isArray(res.sources)) state.marketplaceSources = res.sources;
        state.manageToast = {
          tone: 'info',
          spinning: false,
          text: t('host.sources.deleted', { name: label })
        };
      });
    }

    // <agy-settings-view> 渲染引擎
    function getActiveSettingsRootEl() {
      if (state.settingsMode === 'native') return nativeState.viewRootEl;
      if (state.settingsMode === 'modal') return modalSettingsRootEl;
      return null;
    }

    function getActiveModalContainerShadow() {
      if (state.settingsMode === 'native' && nativeState.mountShadow) {
        return nativeState.mountShadow;
      }
      return shadow || nativeState.mountShadow || null;
    }

    function closeFieldModal(rerenderSettings = false) {
      state.fieldModal = null;
      for (const rootContainer of [shadow, nativeState.mountShadow]) {
        if (!rootContainer) continue;
        const stale = rootContainer.querySelector?.('#agy-field-modal-backdrop');
        if (stale?.remove) stale.remove();
      }
      if (rerenderSettings && state.settingsMode !== 'closed') {
        renderSettingsBody();
      }
    }

    function renderFieldModal() {
      for (const rootContainer of [shadow, nativeState.mountShadow]) {
        if (!rootContainer) continue;
        const stale = rootContainer.querySelector?.('#agy-field-modal-backdrop');
        if (stale?.remove) stale.remove();
      }
      if (!state.fieldModal) return;
      const container = getActiveModalContainerShadow();
      if (!container || typeof doc?.createElement !== 'function') return;

      const modalState = state.fieldModal;
      const field = modalState.field || {};
      const modalTitle = pickLocaleText(field.modalTitle, pickLocaleText(field.label, field.key || t('host.fieldModal.defaultTitle')));
      const modalDesc = pickLocaleText(field.description, '');
      const draftStr = String(modalState.draft ?? '');
      const savedStr = String(modalState.savedValue ?? '');
      const canReset = field.resetToDefault === true || typeof field.default === 'string';
      const defaultStr = typeof field.default === 'string' ? field.default : '';

      const backdrop = doc.createElement('div');
      backdrop.id = 'agy-field-modal-backdrop';
      backdrop.className = 'ag-field-modal-backdrop';
      backdrop.addEventListener('click', (ev) => {
        if (!ev || ev.target === backdrop) {
          closeFieldModal(false);
        }
      });

      const dialog = doc.createElement('div');
      dialog.id = 'agy-field-modal';
      dialog.className = 'ag-field-modal-dialog';
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('aria-modal', 'true');
      dialog.setAttribute('aria-label', modalTitle);

      const header = doc.createElement('div');
      header.className = 'ag-field-modal-header';

      const titleWrap = doc.createElement('div');
      titleWrap.className = 'ag-field-modal-title-wrap';
      const titleEl = doc.createElement('h3');
      titleEl.className = 'ag-field-modal-title';
      titleEl.textContent = modalTitle;
      titleWrap.appendChild(titleEl);
      if (modalDesc) {
        const descEl = doc.createElement('p');
        descEl.className = 'ag-field-modal-desc';
        descEl.textContent = modalDesc;
        titleWrap.appendChild(descEl);
      }
      header.appendChild(titleWrap);

      const headerActions = doc.createElement('div');
      headerActions.className = 'ag-field-modal-header-actions';

      const tabs = doc.createElement('div');
      tabs.className = 'ag-segmented';
      const previewTab = doc.createElement('button');
      previewTab.type = 'button';
      previewTab.className = 'ag-seg-btn';
      previewTab.setAttribute('data-field-modal-tab', 'preview');
      previewTab.setAttribute('data-active', modalState.mode === 'preview' ? 'true' : 'false');
      previewTab.textContent = t('host.fieldModal.previewTab');
      previewTab.addEventListener('click', () => {
        if (!state.fieldModal || state.fieldModal.mode === 'preview') return;
        state.fieldModal.mode = 'preview';
        renderFieldModal();
      });

      const editTab = doc.createElement('button');
      editTab.type = 'button';
      editTab.className = 'ag-seg-btn';
      editTab.setAttribute('data-field-modal-tab', 'edit');
      editTab.setAttribute('data-active', modalState.mode === 'edit' ? 'true' : 'false');
      editTab.textContent = t('host.fieldModal.editTab');
      editTab.addEventListener('click', () => {
        if (!state.fieldModal || state.fieldModal.mode === 'edit') return;
        state.fieldModal.mode = 'edit';
        renderFieldModal();
      });

      tabs.appendChild(previewTab);
      tabs.appendChild(editTab);
      headerActions.appendChild(tabs);

      const closeBtn = doc.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ag-icon-btn';
      closeBtn.setAttribute('data-field-modal-close', 'true');
      closeBtn.setAttribute('aria-label', t('host.fieldModal.closeAria'));
      closeBtn.appendChild(createIconEl('close'));
      closeBtn.addEventListener('click', () => closeFieldModal(false));
      headerActions.appendChild(closeBtn);
      header.appendChild(headerActions);
      dialog.appendChild(header);

      const body = doc.createElement('div');
      body.className = 'ag-field-modal-body';

      const metaEl = doc.createElement('span');
      metaEl.className = 'ag-field-modal-meta';
      metaEl.setAttribute('data-field-modal-meta', field.key || '');
      const updateMetaText = (text) => {
        const s = String(text ?? '');
        const linesCount = s ? s.split(/\r\n?|\n/).length : 0;
        const dirtyLabel = s !== savedStr ? t('host.fieldModal.unsavedSuffix') : '';
        metaEl.textContent = t('host.fieldModal.meta', { chars: s.length, lines: linesCount, dirty: dirtyLabel });
      };
      updateMetaText(draftStr);

      let textareaEl = null;
      if (modalState.mode === 'edit') {
        textareaEl = doc.createElement('textarea');
        textareaEl.className = 'settings-input ag-field-modal-textarea';
        textareaEl.value = draftStr;
        const ph = pickLocaleText(field.placeholder, '');
        if (ph) textareaEl.placeholder = ph;
        textareaEl.setAttribute('data-field-modal-textarea', field.key || '');
        textareaEl.setAttribute('aria-label', modalTitle);
        textareaEl.addEventListener('input', () => {
          if (!state.fieldModal) return;
          state.fieldModal.draft = String(textareaEl.value || '');
          updateMetaText(state.fieldModal.draft);
        });
        body.appendChild(textareaEl);
      } else {
        const previewEl = doc.createElement('div');
        previewEl.className = 'ag-md-preview';
        previewEl.setAttribute('data-field-modal-preview', 'true');
        if (draftStr.trim()) {
          previewEl.innerHTML = renderSimpleMarkdownToHtml(draftStr);
        } else {
          const emptyEl = doc.createElement('p');
          emptyEl.className = 'ag-md-empty';
          emptyEl.textContent = pickLocaleText(field.placeholder, t('host.fieldModal.emptyPlaceholder'));
          previewEl.appendChild(emptyEl);
        }
        body.appendChild(previewEl);
      }
      dialog.appendChild(body);

      const footer = doc.createElement('div');
      footer.className = 'ag-field-modal-footer';

      const footerLeft = doc.createElement('div');
      footerLeft.className = 'ag-field-modal-footer-left';
      if (canReset) {
        const resetBtn = doc.createElement('button');
        resetBtn.type = 'button';
        resetBtn.className = 'ag-btn';
        resetBtn.setAttribute('data-field-modal-reset', field.key || '');
        resetBtn.textContent = t('host.fieldModal.reset');
        resetBtn.addEventListener('click', () => {
          if (!state.fieldModal) return;
          state.fieldModal.draft = defaultStr;
          renderFieldModal();
        });
        footerLeft.appendChild(resetBtn);
      }
      footerLeft.appendChild(metaEl);

      const footerRight = doc.createElement('div');
      footerRight.className = 'ag-field-modal-footer-right';
      const cancelBtn = doc.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'ag-btn';
      cancelBtn.setAttribute('data-field-modal-cancel', 'true');
      cancelBtn.textContent = t('host.fieldModal.cancel');
      cancelBtn.addEventListener('click', () => closeFieldModal(false));

      const saveBtn = doc.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'ag-btn ag-btn-primary';
      saveBtn.setAttribute('data-field-modal-save', field.key || '');
      saveBtn.textContent = t('host.fieldModal.save');
      saveBtn.addEventListener('click', async () => {
        if (!state.fieldModal) return;
        const nextVal = String(state.fieldModal.draft ?? '');
        const commitFn = state.fieldModal.onCommit;
        closeFieldModal(false);
        if (typeof commitFn === 'function') {
          await commitFn(nextVal);
        }
      });

      footerRight.appendChild(cancelBtn);
      footerRight.appendChild(saveBtn);
      footer.appendChild(footerLeft);
      footer.appendChild(footerRight);
      dialog.appendChild(footer);

      backdrop.appendChild(dialog);
      container.appendChild(backdrop);
      if (textareaEl && typeof textareaEl.focus === 'function') {
        try { textareaEl.focus(); } catch {}
      }
    }

    function createIconEl(name, extraClass = '') {
      const span = doc.createElement('span');
      span.className = extraClass ? `ag-svg-icon ${extraClass}` : 'ag-svg-icon';
      span.setAttribute('aria-hidden', 'true');
      mountSafeSvg(span, UI_SVG_ICONS[name] || '', doc);
      return span;
    }

    function createSectionBlock(title, desc = '', rightActionsEl = null) {
      const section = doc.createElement('section');
      section.className = 'ag-sv-section';
      const head = doc.createElement('div');
      head.className = 'ag-sv-section-head';
      const heading = doc.createElement('div');
      heading.className = 'ag-sv-section-heading';
      const h2 = doc.createElement('h2');
      h2.className = 'ag-sv-section-title';
      h2.textContent = title;
      heading.appendChild(h2);
      if (desc) {
        const p = doc.createElement('p');
        p.className = 'ag-sv-section-desc';
        p.textContent = desc;
        heading.appendChild(p);
      }
      head.appendChild(heading);
      if (rightActionsEl) {
        const actionsWrap = doc.createElement('div');
        actionsWrap.className = 'ag-sv-section-actions';
        actionsWrap.appendChild(rightActionsEl);
        head.appendChild(actionsWrap);
      }
      section.appendChild(head);
      return section;
    }

    function ensureSettingsViewSkeleton(rootEl) {
      if (!rootEl) return null;
      let stickyHeader = rootEl.querySelector ? rootEl.querySelector('#agy-settings-sticky-header') : null;
      let stickyCrumbSlot = rootEl.querySelector ? rootEl.querySelector('#agy-settings-sticky-inner') : null;
      let stickyCloseBtn = rootEl.querySelector ? rootEl.querySelector('#agy-settings-sticky-close-btn') : null;
      let scrollEl = rootEl.querySelector ? rootEl.querySelector('#agy-settings-scroll') : null;
      let topbar = rootEl.querySelector ? rootEl.querySelector('.ag-sv-topbar') : null;
      let body = rootEl.querySelector ? rootEl.querySelector('.ag-sv-body') : null;
      let toastLayer = rootEl.querySelector ? rootEl.querySelector('#agy-settings-toast-layer') : null;
      if (stickyHeader && stickyCrumbSlot && scrollEl && topbar && body && toastLayer) {
        return { stickyHeader, stickyCrumbSlot, stickyCloseBtn, scrollEl, topbar, body, toastLayer };
      }

      clearElement(rootEl);

      stickyHeader = doc.createElement('div');
      stickyHeader.id = 'agy-settings-sticky-header';
      stickyHeader.className = 'ag-sv-sticky-header';
      setHidden(stickyHeader, true);

      const stickyInner = doc.createElement('div');
      stickyInner.className = 'ag-sv-sticky-inner';

      stickyCrumbSlot = doc.createElement('div');
      stickyCrumbSlot.id = 'agy-settings-sticky-inner';
      stickyCrumbSlot.className = 'ag-sv-sticky-crumb-slot';
      stickyInner.appendChild(stickyCrumbSlot);

      stickyCloseBtn = doc.createElement('button');
      stickyCloseBtn.type = 'button';
      stickyCloseBtn.id = 'agy-settings-sticky-close-btn';
      stickyCloseBtn.className = 'ag-icon-btn';
      stickyCloseBtn.setAttribute('title', t('host.settings.close'));
      stickyCloseBtn.setAttribute('aria-label', t('host.settings.close'));
      stickyCloseBtn.appendChild(createIconEl('close'));
      const isNativeRootInitial = rootEl?.id === 'agy-native-settings-root' || state.settingsMode !== 'modal';
      setHidden(stickyCloseBtn, isNativeRootInitial);
      stickyCloseBtn.addEventListener('click', () => closeSettings());
      stickyInner.appendChild(stickyCloseBtn);

      stickyHeader.appendChild(stickyInner);
      rootEl.appendChild(stickyHeader);

      scrollEl = doc.createElement('div');
      scrollEl.id = 'agy-settings-scroll';
      scrollEl.className = 'ag-sv-scroll';
      scrollEl.addEventListener('scroll', () => {
        if (state.restoringScroll || !state.activeScrollViewKey) return;
        state.viewScrollPositions.set(state.activeScrollViewKey, Math.max(0, Number(scrollEl.scrollTop) || 0));
      });

      const shell = doc.createElement('div');
      shell.className = 'ag-sv-shell';

      const hero = doc.createElement('div');
      hero.id = 'agy-settings-hero';
      hero.className = 'ag-sv-hero';
      const pageTitle = doc.createElement('h1');
      pageTitle.id = 'agy-settings-page-title';
      pageTitle.className = 'ag-sv-page-title';
      pageTitle.textContent = 'Agy-Daddy';
      const pageSubtitle = doc.createElement('p');
      pageSubtitle.id = 'agy-settings-page-subtitle';
      pageSubtitle.className = 'ag-sv-page-subtitle';
      const activeTabId = SETTINGS_TAB_IDS.has(state.activeSettingsTab) ? state.activeSettingsTab : 'plugins';
      setHidden(pageSubtitle, true);
      hero.appendChild(pageTitle);
      hero.appendChild(pageSubtitle);
      shell.appendChild(hero);

      topbar = doc.createElement('div');
      topbar.id = 'agy-settings-topbar';
      topbar.className = 'ag-sv-topbar';

      const segWrap = doc.createElement('div');
      segWrap.id = 'agy-settings-tab-bar';
      segWrap.className = 'ag-segmented';
      segWrap.setAttribute('role', 'tablist');
      segWrap.setAttribute('aria-label', t('host.settings.sectionsAria'));
      for (const seg of SETTINGS_SEGMENTS) {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.id = `agy-tab-${seg.id}`;
        btn.className = seg.id === state.activeSettingsTab ? 'switch-pill-btn active' : 'switch-pill-btn';
        btn.setAttribute('role', 'tab');
        btn.setAttribute('aria-selected', seg.id === state.activeSettingsTab ? 'true' : 'false');
        btn.setAttribute('data-segment', seg.id);
        btn.setAttribute('data-active', seg.id === state.activeSettingsTab ? 'true' : 'false');
        btn.textContent = t(`host.tabs.${seg.id}`);
        btn.addEventListener('click', () => {
          state.safeModeViewOpen = false;
          state.activeSettingsTab = seg.id;
          if (seg.id === 'plugins') {
            state.selectedPluginId = null;
            state.marketplaceOpen = false;
            state.marketplaceSourcesOpen = false;
            state.hostUpdateOpen = false;
          }
          state.manageConfirmUninstallId = null;
          state.managePendingNativeUninstall = null;
          if (state.manageToast && !state.manageToast.spinning && state.manageToast.tone === 'info') {
            state.manageToast = null;
          }
          syncSettingsTopbarActiveState(rootEl);
          renderSettingsBody();
          if (seg.id === 'plugins' && hasBridgeAvailable()) {
            void fetchManagePlugins();
          } else if (seg.id === 'settings' && hasBridgeAvailable()) {
            void fetchNotificationsState();
            void fetchUpdateStatus();
          }
        });
        segWrap.appendChild(btn);
      }

      const rightWrap = doc.createElement('div');
      rightWrap.className = 'ag-sv-topbar-right';

      const searchWrap = doc.createElement('div');
      searchWrap.id = 'agy-settings-search-wrap';
      searchWrap.className = 'ag-sv-search-wrap';
      searchWrap.appendChild(createIconEl('search', 'ag-sv-search-icon'));

      const searchInput = doc.createElement('input');
      searchInput.type = 'text';
      searchInput.id = 'agy-settings-search';
      searchInput.className = 'settings-input ag-sv-search';
      searchInput.placeholder = t(`host.tabs.${activeTabId}.searchPlaceholder`);
      searchInput.setAttribute('aria-label', t('host.settings.searchAria'));
      searchInput.value = state.settingsSearchQuery;
      searchInput.addEventListener('input', () => {
        state.settingsSearchQuery = String(searchInput.value || '');
        renderSettingsBody();
      });
      searchInput.addEventListener('change', () => {
        state.settingsSearchQuery = String(searchInput.value || '');
        renderSettingsBody();
      });
      searchWrap.appendChild(searchInput);

      const clearSearchBtn = doc.createElement('button');
      clearSearchBtn.type = 'button';
      clearSearchBtn.id = 'agy-settings-search-clear';
      clearSearchBtn.className = 'ag-sv-search-clear';
      clearSearchBtn.setAttribute('title', t('host.settings.clearSearch'));
      clearSearchBtn.setAttribute('aria-label', t('host.settings.clearSearch'));
      clearSearchBtn.appendChild(createIconEl('close'));
      setHidden(clearSearchBtn, !state.settingsSearchQuery);
      clearSearchBtn.addEventListener('click', () => {
        state.settingsSearchQuery = '';
        searchInput.value = '';
        renderSettingsBody();
        searchInput.focus?.();
      });
      searchWrap.appendChild(clearSearchBtn);
      rightWrap.appendChild(searchWrap);

      const closeBtn = doc.createElement('button');
      closeBtn.type = 'button';
      closeBtn.id = 'agy-settings-close-btn';
      closeBtn.className = 'ag-icon-btn';
      closeBtn.setAttribute('title', t('host.settings.close'));
      closeBtn.setAttribute('aria-label', t('host.settings.close'));
      closeBtn.appendChild(createIconEl('close'));
      const isNativeRoot = rootEl?.id === 'agy-native-settings-root' || state.settingsMode !== 'modal';
      setHidden(closeBtn, isNativeRoot);
      closeBtn.addEventListener('click', () => closeSettings());
      rightWrap.appendChild(closeBtn);

      topbar.appendChild(segWrap);
      topbar.appendChild(rightWrap);
      shell.appendChild(topbar);

      body = doc.createElement('div');
      body.className = 'ag-sv-body';
      body.id = 'agy-settings-body';
      shell.appendChild(body);
      scrollEl.appendChild(shell);
      rootEl.appendChild(scrollEl);

      toastLayer = doc.createElement('div');
      toastLayer.id = 'agy-settings-toast-layer';
      toastLayer.className = 'ag-toast-layer';
      toastLayer.setAttribute('aria-live', 'polite');
      rootEl.appendChild(toastLayer);

      return { stickyHeader, stickyCrumbSlot, stickyCloseBtn, scrollEl, topbar, body, toastLayer };
    }

    function syncSettingsTopbarActiveState(rootEl) {
      if (!rootEl) return;
      for (const seg of SETTINGS_SEGMENTS) {
        const btn = rootEl.querySelector ? rootEl.querySelector(`#agy-tab-${seg.id}`) : null;
        if (!btn) continue;
        const active = seg.id === state.activeSettingsTab;
        btn.className = active ? 'switch-pill-btn active' : 'switch-pill-btn';
        btn.setAttribute('data-active', active ? 'true' : 'false');
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
        btn.textContent = t(`host.tabs.${seg.id}`);
      }
      const inPluginDetail = state.activeSettingsTab === 'plugins' && Boolean(state.selectedPluginId);
      const inHostUpdateDetail = state.activeSettingsTab === 'plugins' && Boolean(state.hostUpdateOpen);
      const inSourcesDetail = state.activeSettingsTab === 'plugins' && Boolean(state.marketplaceSourcesOpen);
      const inDetail = inPluginDetail || inHostUpdateDetail || inSourcesDetail || (state.activeSettingsTab === 'plugins' && Boolean(state.marketplaceOpen));
      const isNativeRoot = rootEl?.id === 'agy-native-settings-root' || state.settingsMode !== 'modal';
      const topbarEl = rootEl.querySelector ? rootEl.querySelector('#agy-settings-topbar') : null;
      if (topbarEl) {
        setHidden(topbarEl, inPluginDetail && isNativeRoot);
      }
      const inDiscoverDetail = state.activeSettingsTab === 'plugins'
        && Boolean(state.marketplaceOpen)
        && !inPluginDetail
        && !inHostUpdateDetail
        && !inSourcesDetail;
      if (rootEl.setAttribute) {
        rootEl.setAttribute('data-discover-view', inDiscoverDetail ? 'true' : 'false');
      }
      const tabBarEl = rootEl.querySelector ? rootEl.querySelector('#agy-settings-tab-bar') : null;
      if (tabBarEl) {
        setHidden(tabBarEl, inDetail);
      }
      const searchWrapEl = rootEl.querySelector ? rootEl.querySelector('#agy-settings-search-wrap') : null;
      if (searchWrapEl) {
        setHidden(searchWrapEl, inPluginDetail || inHostUpdateDetail || inSourcesDetail);
      }
      const heroEl = rootEl.querySelector ? rootEl.querySelector('#agy-settings-hero') : null;
      if (heroEl) {
        setHidden(heroEl, inDetail);
      }
      const activeTabId = SETTINGS_TAB_IDS.has(state.activeSettingsTab) ? state.activeSettingsTab : 'plugins';
      const subtitleEl = rootEl.querySelector ? rootEl.querySelector('#agy-settings-page-subtitle') : null;
      if (subtitleEl) {
        const showSafeSub = Boolean(state.safeModeViewOpen && state.activeSettingsTab === 'plugins');
        subtitleEl.textContent = showSafeSub ? t('host.settings.safeModeSubtitle') : '';
        setHidden(subtitleEl, !showSafeSub);
      }
      const searchEl = rootEl.querySelector ? rootEl.querySelector('#agy-settings-search') : null;
      if (searchEl) {
        if (searchEl.value !== state.settingsSearchQuery) {
          searchEl.value = state.settingsSearchQuery;
        }
        searchEl.placeholder = state.marketplaceOpen
          ? t('host.settings.marketplaceSearchPlaceholder')
          : t(`host.tabs.${activeTabId}.searchPlaceholder`);
      }
      const clearSearchEl = rootEl.querySelector ? rootEl.querySelector('#agy-settings-search-clear') : null;
      if (clearSearchEl) {
        setHidden(clearSearchEl, !state.settingsSearchQuery);
      }
      const closeBtn = rootEl.querySelector ? rootEl.querySelector('#agy-settings-close-btn') : null;
      if (closeBtn) {
        setHidden(closeBtn, isNativeRoot);
      }
    }

    function clearManageToastAutoTimer() {
      if (state.manageToastAutoTimer) {
        clearTimeout(state.manageToastAutoTimer);
        state.manageToastAutoTimer = null;
      }
      state.manageToastAutoSig = '';
    }

    function renderToastBanner(toastLayer) {
      if (!toastLayer) return;
      if (!state.manageToast && !state.manageError && !state.manageLoading) {
        clearManageToastAutoTimer();
        return;
      }
      const toast = doc.createElement('div');
      toast.id = 'agy-manage-toast';
      toast.className = 'ag-manage-toast';
      toast.setAttribute('role', 'status');
      const tone = state.manageError ? 'error' : (state.manageToast?.tone || 'info');
      toast.setAttribute('data-tone', tone);

      const main = doc.createElement('div');
      main.className = 'ag-toast-main';
      const isSpinning = Boolean(state.manageLoading || state.manageToast?.spinning);
      if (isSpinning) {
        const sp = doc.createElement('span');
        sp.className = 'ag-spinner';
        main.appendChild(sp);
      } else {
        const dot = doc.createElement('span');
        dot.className = 'ag-status-dot';
        dot.setAttribute('data-tone', tone === 'error' ? 'danger' : (tone === 'warn' ? 'warn' : 'ok'));
        main.appendChild(dot);
      }
      const textStr = state.manageError
        ? t('host.settings.loadFailed', { error: state.manageError })
        : (state.manageToast?.text || t('host.settings.loadingPlugins'));
      const txt = doc.createElement('span');
      txt.textContent = textStr;
      main.appendChild(txt);
      toast.appendChild(main);

      if (!isSpinning) {
        const dismissBtn = doc.createElement('button');
        dismissBtn.type = 'button';
        dismissBtn.id = 'agy-manage-toast-dismiss';
        dismissBtn.className = 'ag-icon-btn';
        dismissBtn.setAttribute('title', t('host.settings.dismissToast'));
        dismissBtn.setAttribute('aria-label', t('host.settings.dismissToast'));
        dismissBtn.appendChild(createIconEl('close'));
        dismissBtn.addEventListener('click', () => {
          clearManageToastAutoTimer();
          state.manageToast = null;
          state.manageError = '';
          renderSettingsBody();
        });
        toast.appendChild(dismissBtn);
      }
      toastLayer.appendChild(toast);

      if (!isSpinning && !state.manageError && tone === 'info') {
        const sig = `${tone}:${textStr}`;
        if (state.manageToastAutoSig !== sig) {
          clearManageToastAutoTimer();
          state.manageToastAutoSig = sig;
          state.manageToastAutoTimer = setTimeout(() => {
            state.manageToastAutoTimer = null;
            if (state.disposed) return;
            const curSig = state.manageToast && !state.manageToast.spinning
              ? `${state.manageToast.tone || 'info'}:${state.manageToast.text || ''}`
              : '';
            if (curSig === sig) {
              state.manageToast = null;
              state.manageToastAutoSig = '';
              if (state.settingsMode !== 'closed') {
                renderSettingsBody();
              }
            }
          }, 5000);
          state.manageToastAutoTimer.unref?.();
        }
      } else {
        clearManageToastAutoTimer();
      }
    }

    function appendNotificationToast(toastLayer, { id = '', tone = 'warn', title = '', text = '', actionEls = [], toastKey = '' } = {}) {
      if (!toastLayer) return null;
      if (toastKey && state.dismissedNotificationToasts.has(toastKey)) return null;
      const box = doc.createElement('div');
      if (id) box.id = id;
      box.className = 'ag-update-banner';
      box.setAttribute('data-tone', tone);
      box.setAttribute('role', 'status');

      const info = doc.createElement('div');
      info.className = 'ag-sv-row-info';
      if (title) {
        const tEl = doc.createElement('span');
        tEl.className = 'ag-sv-row-title';
        tEl.textContent = title;
        info.appendChild(tEl);
      }
      if (text) {
        const dEl = doc.createElement('span');
        dEl.className = 'ag-sv-row-desc';
        dEl.textContent = text;
        info.appendChild(dEl);
      }
      box.appendChild(info);

      const actions = doc.createElement('div');
      actions.className = 'ag-plugin-actions';
      for (const el of actionEls) {
        if (el) actions.appendChild(el);
      }
      if (toastKey) {
        const dismissBtn = doc.createElement('button');
        dismissBtn.type = 'button';
        dismissBtn.className = 'ag-icon-btn';
        dismissBtn.setAttribute('title', t('host.settings.dismissToast'));
        dismissBtn.setAttribute('aria-label', t('host.settings.dismissToast'));
        dismissBtn.appendChild(createIconEl('close'));
        dismissBtn.addEventListener('click', () => {
          state.dismissedNotificationToasts.add(toastKey);
          renderSettingsBody();
        });
        actions.appendChild(dismissBtn);
      }
      if (actions.children.length > 0) {
        box.appendChild(actions);
      }
      toastLayer.appendChild(box);
      return box;
    }

    function renderHostRestartBanner(toastLayer, hasBridge) {
      const notice = state.hostRestartNotice;
      if (!toastLayer || !notice || !notice.required || state.hostRestartDismissed) return;

      const box = doc.createElement('div');
      box.id = 'agy-host-restart-banner';
      box.className = 'ag-host-restart-box';
      box.setAttribute('role', 'alert');
      box.setAttribute('data-reason', notice.reason || 'launch_args');

      const info = doc.createElement('div');
      info.className = 'ag-host-restart-info';

      const title = doc.createElement('div');
      title.className = 'ag-host-restart-title';
      title.textContent = t('host.restart.title');
      info.appendChild(title);

      const desc = doc.createElement('div');
      desc.className = 'ag-host-restart-desc';
      desc.textContent = notice.message || t('host.restart.descFallback');
      info.appendChild(desc);

      box.appendChild(info);

      const actions = doc.createElement('div');
      actions.className = 'ag-host-restart-actions';
      const restartBtn = doc.createElement('button');
      restartBtn.type = 'button';
      restartBtn.id = 'agy-host-restart-btn';
      restartBtn.className = 'ag-btn ag-btn-danger';
      restartBtn.disabled = Boolean(state.manageBusyId) || !hasBridge;
      const isBusy = state.manageBusyId === '__host_restart__';
      if (isBusy) {
        const sp = doc.createElement('span');
        sp.className = 'ag-spinner';
        restartBtn.appendChild(sp);
      } else {
        restartBtn.appendChild(createIconEl('refresh'));
      }
      const lbl = doc.createElement('span');
      lbl.textContent = isBusy ? t('host.restart.restartingBtn') : t('host.restart.relaunchBtn');
      restartBtn.appendChild(lbl);
      restartBtn.addEventListener('click', () => {
        void runManageAction('__host_restart__', t('host.restart.relaunchingToast'), async () => {
          const res = await hostBridgePost('/host/antigravity/relaunch', {});
          if (state.disposed) return;
          applyManagePayload(res);
          if (res?.dryRun) {
            state.hostRestartNotice = null;
            state.manageToast = { tone: 'info', spinning: false, text: t('host.restart.dryRunToast') };
          } else if (res?.ok === false) {
            state.manageToast = {
              tone: 'warn',
              spinning: false,
              text: res?.message || res?.error || t('host.restart.manualFallback')
            };
          } else {
            state.hostRestartNotice = null;
            state.manageToast = { tone: 'info', spinning: false, text: t('host.restart.reconnectingToast') };
          }
        });
      });
      actions.appendChild(restartBtn);

      const dismissBtn = doc.createElement('button');
      dismissBtn.type = 'button';
      dismissBtn.id = 'agy-host-restart-dismiss';
      dismissBtn.className = 'ag-icon-btn';
      dismissBtn.setAttribute('title', t('host.settings.dismissToast'));
      dismissBtn.setAttribute('aria-label', t('host.settings.dismissToast'));
      dismissBtn.appendChild(createIconEl('close'));
      dismissBtn.addEventListener('click', () => {
        state.hostRestartDismissed = true;
        renderSettingsBody();
      });
      actions.appendChild(dismissBtn);

      box.appendChild(actions);
      toastLayer.appendChild(box);
    }

    function togglePluginFromUi(pluginId, want, opts = {}) {
      state.manageConfirmUninstallId = null;
      state.managePendingNativeUninstall = null;
      const initialLabel = getPluginDisplayName(pluginId);
      void runManageAction(pluginId, want ? t('host.toggle.enabling', { id: initialLabel }) : t('host.toggle.disabling', { id: initialLabel }), async () => {
        const res = await hostBridgePost('/host/plugins/toggle', {
          pluginId,
          enabled: want,
          ...(Array.isArray(opts?.grantedPermissions) ? { grantedPermissions: opts.grantedPermissions } : {})
        });
        if (want && res?.needsPermissionConfirm) {
          const confirmPerms = Array.from(new Set([
            ...(res.trustPolicy?.denied || []),
            ...(res.trustPolicy?.needsConfirmation || [])
          ]));
          state.managePendingPerm = {
            mode: 'toggle',
            pluginId,
            spec: pluginId,
            trustLevel: res.trustPolicy?.trustLevel || 'T2',
            denied: confirmPerms,
            confirmPerms,
            granted: res.trustPolicy?.granted || [],
            warnings: res.trustPolicy?.warnings || []
          };
          applyManagePayload(res);
          const pluginLabel = getPluginDisplayName(pluginId, initialLabel);
          state.manageToast = { tone: 'warn', spinning: false, text: t('host.manage.permConfirmToast', { id: pluginLabel }) };
          return;
        }
        if (want && res?.reload?.active !== false) {
          state.managePendingPerm = null;
        }
        applyManagePayload(res);
        const pluginLabel = getPluginDisplayName(pluginId, initialLabel);
        if (want && (res?.activationError || res?.reload?.active === false)) {
          state.manageToast = {
            tone: 'warn',
            spinning: false,
            text: t('host.toggle.enabledNotActive', { id: pluginLabel, error: res?.activationError || res?.reload?.error || t('host.manage.seeDiagBelow') })
          };
        } else if (!want && res?.proxyFallback?.active) {
          state.manageToast = {
            tone: 'info',
            spinning: false,
            text: t('host.toggle.proxyFallback', { id: pluginLabel, port: res.proxyFallback.port })
          };
        } else if (res?.hostRestartRequired || res?.hostRestartNotice?.required) {
          state.manageToast = {
            tone: 'warn',
            spinning: false,
            text: res?.hostRestartNotice?.message || (want ? t('host.toggle.enabledRestart', { id: pluginLabel }) : t('host.toggle.disabledRestart', { id: pluginLabel }))
          };
        } else {
          state.manageToast = { tone: 'info', spinning: false, text: want ? t('host.toggle.enabled', { id: pluginLabel }) : t('host.toggle.disabled', { id: pluginLabel }) };
        }
      });
    }

    function applyUninstallSuccessToast(pluginId, res, explicitDisplayName = '') {
      const pluginLabel = getPluginDisplayName(pluginId, explicitDisplayName);
      if (res?.hostRestartRequired || res?.hostRestartNotice?.required) {
        state.manageToast = {
          tone: 'warn',
          spinning: false,
          text: res?.hostRestartNotice?.message || t('host.uninstall.restartRequired', { id: pluginLabel })
        };
      } else {
        state.manageToast = {
          tone: 'info',
          spinning: false,
          text: t('host.uninstall.done', { id: pluginLabel, native: res?.nativeCleanup?.removed ? t('host.uninstall.nativeCleaned') : '' })
        };
      }
    }

    function filterPluginByQuery(plugin, queryLower) {
      if (!queryLower) return { matched: true, matchedFields: [] };
      const tagsText = Array.isArray(plugin.tags) ? plugin.tags.join(' ') : '';
      const hay = `${plugin.id} ${plugin.shortName || ''} ${plugin.displayName || ''} ${plugin.description || ''} ${plugin.category || ''} ${tagsText}`.toLowerCase();
      const matchedFields = [];
      for (const field of plugin.settingsSchema?.fields || []) {
        const fLabel = pickLocaleText(field.label, field.key);
        if (`${field.key} ${fLabel}`.toLowerCase().includes(queryLower)) {
          matchedFields.push(fLabel);
        }
      }
      for (const act of plugin.settingsSchema?.actions || []) {
        const aLabel = pickLocaleText(act.label, act.command || act.id || '');
        if (`${act.command || ''} ${aLabel}`.toLowerCase().includes(queryLower)) {
          matchedFields.push(aLabel);
        }
      }
      return {
        matched: hay.includes(queryLower) || matchedFields.length > 0,
        matchedFields
      };
    }

    function matchesMarketplaceEntryQuery(entry, queryLower) {
      if (!queryLower) return true;
      const tagsText = Array.isArray(entry?.tags) ? entry.tags.join(' ') : '';
      const permsText = Array.isArray(entry?.permissions) ? entry.permissions.join(' ') : '';
      const catLabel = getCategoryLabel(entry?.category);
      const hay = `${entry?.id || ''} ${entry?.shortName || ''} ${entry?.displayName || ''} ${entry?.description || ''} ${entry?.category || ''} ${catLabel} ${tagsText} ${permsText}`.toLowerCase();
      return hay.includes(queryLower);
    }

    function renderPermissionConfirmBox(containerEl, triggerInstall, opts = {}) {
      if (!state.managePendingPerm) return;
      const pInfo = state.managePendingPerm;
      const pMode = pInfo.mode || 'install';
      if (Array.isArray(opts.modes) && !opts.modes.includes(pMode)) return;
      if (opts.mode && pMode !== opts.mode) return;
      if (opts.pluginId && pInfo.pluginId !== opts.pluginId) return;
      const isActivateMode = pMode === 'activate' || pMode === 'toggle' || pMode === 'repair';
      const confirmPerms = Array.isArray(pInfo.confirmPerms) && pInfo.confirmPerms.length > 0
        ? pInfo.confirmPerms
        : (Array.isArray(pInfo.denied) ? pInfo.denied : []);
      const permBox = doc.createElement('div');
      permBox.id = 'agy-perm-confirm-box';
      permBox.className = 'ag-perm-confirm-box';
      permBox.setAttribute('role', 'alertdialog');
      const modalTitle = isActivateMode
        ? t('host.permModal.activateTitle', { level: pInfo.trustLevel, id: getPluginDisplayName(pInfo.pluginId, pInfo.displayName) || pInfo.spec })
        : t('host.permModal.title', { level: pInfo.trustLevel, spec: pInfo.spec });
      permBox.setAttribute('aria-label', modalTitle);
      const permTitle = doc.createElement('div');
      permTitle.className = 'ag-sv-row-title';
      permTitle.textContent = modalTitle;
      permBox.appendChild(permTitle);

      if (Array.isArray(pInfo.warnings) && pInfo.warnings.length > 0) {
        const warnDesc = doc.createElement('div');
        warnDesc.className = 'ag-sv-row-desc';
        warnDesc.textContent = pInfo.warnings.join(t('host.common.reasonSep'));
        permBox.appendChild(warnDesc);
      }

      const permTags = doc.createElement('div');
      permTags.className = 'ag-channels-row';
      for (const perm of confirmPerms) {
        const chip = doc.createElement('span');
        chip.className = 'ag-chip';
        chip.setAttribute('data-tone', 'warn');
        const label = win?.__AGYPluginPermissionsUI?.formatPermissionLabel?.(perm, state.locale)
          || (typeof require === 'function' ? (() => { try { return require('./plugin-permissions-ui').formatPermissionLabel(perm, state.locale); } catch { return null; } })() : null);
        chip.textContent = label || perm;
        chip.setAttribute('title', perm);
        permTags.appendChild(chip);
      }
      permBox.appendChild(permTags);

      const permActions = doc.createElement('div');
      permActions.className = 'ag-panel-actions';
      const confirmBtn = doc.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.id = 'agy-perm-confirm-btn';
      confirmBtn.className = 'ag-btn ag-btn-primary';
      confirmBtn.textContent = isActivateMode ? t('host.permModal.grantActivate') : t('host.permModal.grantInstall');
      confirmBtn.addEventListener('click', () => {
        if (pMode === 'toggle') {
          togglePluginFromUi(pInfo.pluginId, true, { grantedPermissions: confirmPerms });
        } else if (pMode === 'repair') {
          repairPluginFromUi(pInfo.pluginId, { ...(pInfo.repairOpts || {}), grantedPermissions: confirmPerms });
        } else if (pMode === 'activate') {
          activatePluginFromUi(pInfo.pluginId, { resetCircuit: true, grantedPermissions: confirmPerms });
        } else if (typeof triggerInstall === 'function') {
          triggerInstall(pInfo.spec, {
            trustLevel: pInfo.trustLevel,
            grantedPermissions: confirmPerms,
            copy: pInfo.copy,
            ...(pInfo.sourceId ? { sourceId: pInfo.sourceId } : {}),
            ...(pInfo.confirmCrossSourceReplace ? { confirmCrossSourceReplace: true } : {})
          });
        }
      });
      const cancelPermBtn = doc.createElement('button');
      cancelPermBtn.type = 'button';
      cancelPermBtn.id = 'agy-perm-cancel-btn';
      cancelPermBtn.className = 'ag-btn';
      cancelPermBtn.textContent = t('host.permModal.cancel');
      cancelPermBtn.addEventListener('click', () => {
        state.managePendingPerm = null;
        state.manageToast = null;
        renderSettingsBody();
      });
      permActions.appendChild(confirmBtn);
      permActions.appendChild(cancelPermBtn);
      permBox.appendChild(permActions);
      containerEl.appendChild(permBox);
    }

    function renderCrossSourceConfirmBox(containerEl, triggerInstall) {
      if (!state.managePendingCrossSource) return;
      const msui = getMarketplaceSourcesUi();
      if (!msui) return;
      msui.renderCrossSourceConfirmBox({
        doc,
        containerEl,
        pending: state.managePendingCrossSource,
        busy: Boolean(state.manageBusyId),
        locale: state.locale,
        onConfirm(pending) {
          state.managePendingCrossSource = null;
          triggerInstall(pending.spec, {
            busyId: pending.conflict?.pluginId || '__install__',
            trustLevel: pending.trustLevel,
            copy: pending.copy,
            sourceId: pending.sourceId || pending.conflict?.toSourceId,
            grantedPermissions: pending.grantedPermissions || [],
            confirmCrossSourceReplace: true
          });
        },
        onCancel() {
          state.managePendingCrossSource = null;
          state.manageToast = null;
          renderSettingsBody();
        }
      });
    }

    function renderInstallBar(body, hasBridge, triggerInstall) {
      const section = createSectionBlock(t('host.installBar.title'));
      const installCard = doc.createElement('div');
      installCard.className = 'settings-card-box';
      installCard.id = 'agy-plugin-install-box';

      const wrap = doc.createElement('div');
      wrap.className = 'ag-install-bar-wrap';

      const installRow = doc.createElement('div');
      installRow.className = 'ag-install-row';

      const installInput = doc.createElement('input');
      installInput.type = 'text';
      installInput.id = 'agy-plugin-install-input';
      installInput.className = 'settings-input';
      installInput.placeholder = t('host.installBar.placeholder');
      installInput.setAttribute('aria-label', t('host.installBar.aria'));
      installInput.value = state.manageInstallSpec;
      installInput.addEventListener('input', () => { state.manageInstallSpec = installInput.value; });
      installInput.addEventListener('change', () => { state.manageInstallSpec = installInput.value; });
      installInput.addEventListener('keydown', (e) => {
        if (e?.key === 'Enter') triggerInstall(installInput.value);
      });

      const browseBtn = doc.createElement('button');
      browseBtn.type = 'button';
      browseBtn.id = 'agy-plugin-install-browse-btn';
      browseBtn.className = 'ag-btn ag-install-browse-btn';
      browseBtn.setAttribute('title', t('host.installBar.browseTip'));
      browseBtn.setAttribute('aria-label', t('host.installBar.browseTip'));
      const isBrowsing = Boolean(state.manageInstallBrowsing);
      browseBtn.disabled = Boolean(state.manageBusyId) || isBrowsing || !hasBridge;
      if (isBrowsing) {
        const sp = doc.createElement('span');
        sp.className = 'ag-spinner';
        browseBtn.appendChild(sp);
      } else {
        browseBtn.appendChild(createIconEl('folder'));
      }
      const browseBtnLbl = doc.createElement('span');
      browseBtnLbl.textContent = isBrowsing ? t('host.installBar.browsing') : t('host.installBar.browse');
      browseBtn.appendChild(browseBtnLbl);
      browseBtn.addEventListener('click', () => {
        if (browseBtn.disabled || state.manageInstallBrowsing || !hasBridge) return;
        const currentInputVal = String(installInput.value || state.manageInstallSpec || '').trim();
        state.manageInstallSpec = installInput.value;
        state.manageInstallBrowsing = true;
        renderSettingsBody();
        void (async () => {
          try {
            const res = await hostBridgePost('/host/plugins/browse', {
              prompt: t('host.installBar.browsePrompt'),
              defaultPath: currentInputVal
            });
            if (state.disposed) return;
            if (res && res.ok === false) {
              state.manageToast = {
                tone: 'error',
                spinning: false,
                text: t('host.installBar.browseFailed', {
                  error: String(res.error || t('host.listField.browseDialogErr'))
                })
              };
              return;
            }
            if (res && !res.cancelled && typeof res.path === 'string' && res.path.trim()) {
              const pickedPath = res.path.trim();
              state.manageInstallSpec = pickedPath;
              installInput.value = pickedPath;
            }
          } catch (err) {
            if (state.disposed) return;
            state.manageToast = {
              tone: 'error',
              spinning: false,
              text: t('host.installBar.browseFailed', { error: err?.message || String(err) })
            };
          } finally {
            state.manageInstallBrowsing = false;
            if (!state.disposed) {
              renderSettingsBody();
            }
          }
        })();
      });

      const modeBtn = doc.createElement('button');
      modeBtn.type = 'button';
      modeBtn.id = 'agy-install-mode-btn';
      modeBtn.className = 'ag-btn ag-install-mode-btn';
      modeBtn.setAttribute('title', state.manageCopyMode
        ? t('host.installBar.copyModeTip')
        : t('host.installBar.linkModeTip'));
      modeBtn.textContent = state.manageCopyMode ? t('host.installBar.copyMode') : t('host.installBar.linkMode');
      modeBtn.addEventListener('click', () => {
        state.manageCopyMode = !state.manageCopyMode;
        renderSettingsBody();
      });

      const installBtn = doc.createElement('button');
      installBtn.type = 'button';
      installBtn.id = 'agy-plugin-install-btn';
      installBtn.className = 'ag-btn ag-btn-primary';
      const isInstalling = state.manageBusyId === '__install__';
      installBtn.disabled = Boolean(state.manageBusyId) || isBrowsing || !hasBridge;
      if (isInstalling) {
        const sp = doc.createElement('span');
        sp.className = 'ag-spinner';
        installBtn.appendChild(sp);
      }
      const installBtnLbl = doc.createElement('span');
      installBtnLbl.textContent = isInstalling ? t('host.installBar.installing') : t('host.installBar.install');
      installBtn.appendChild(installBtnLbl);
      installBtn.addEventListener('click', () => triggerInstall(installInput.value));

      installRow.appendChild(installInput);
      installRow.appendChild(browseBtn);
      installRow.appendChild(modeBtn);
      installRow.appendChild(installBtn);
      wrap.appendChild(installRow);

      renderPermissionConfirmBox(wrap, triggerInstall, { mode: 'install' });

      installCard.appendChild(wrap);
      section.appendChild(installCard);
      body.appendChild(section);
    }

    function renderNativeUninstallConfirmBox(containerEl, opts = {}) {
      const pending = state.managePendingNativeUninstall;
      if (!pending) return;
      if (opts.pluginId && pending.pluginId !== opts.pluginId) return;
      const nInfo = pending.nativeInfo || opts.fallbackNativeInfo || {};
      const confirmBox = doc.createElement('div');
      confirmBox.id = 'agy-native-uninstall-confirm-box';
      confirmBox.className = 'ag-native-uninstall-box';
      confirmBox.setAttribute('role', 'alertdialog');
      confirmBox.setAttribute('aria-label', t('host.nativeUninstall.aria', { name: pending.displayName }));

      const cTitle = doc.createElement('div');
      cTitle.className = 'ag-sv-row-title';
      cTitle.textContent = t('host.nativeUninstall.title', { name: pending.displayName });
      confirmBox.appendChild(cTitle);

      const cDesc = doc.createElement('div');
      cDesc.className = 'ag-sv-row-desc';
      cDesc.textContent = nInfo.targetDir
        ? t('host.nativeUninstall.descWithDir', { dir: nInfo.targetDir })
        : t('host.nativeUninstall.descDefault');
      confirmBox.appendChild(cDesc);

      const assetTags = doc.createElement('div');
      assetTags.className = 'ag-channels-row';
      const decl = nInfo.declared || {};
      const synced = nInfo.syncedAssets || {};
      const tagLabels = [];
      if ((decl.rules?.length || 0) > 0 || (synced.rules?.length || 0) > 0) {
        tagLabels.push(`Rules: ${(synced.rules?.length ? synced.rules : decl.rules).join(', ')}`);
      }
      if ((decl.skills?.length || 0) > 0 || (synced.skills?.length || 0) > 0) {
        tagLabels.push(`Skills: ${(synced.skills?.length ? synced.skills : decl.skills).join(', ')}`);
      }
      if ((decl.mcp?.length || 0) > 0 || synced.mcp) {
        tagLabels.push(`MCP Server: ${(decl.mcp?.length ? decl.mcp : ['mcp.json']).join(', ')}`);
      }
      if ((decl.hooks?.length || 0) > 0 || synced.hooks) {
        tagLabels.push(`Hooks: ${(decl.hooks?.length ? decl.hooks : ['hooks.json']).join(', ')}`);
      }
      for (const lbl of tagLabels) {
        const chip = doc.createElement('span');
        chip.className = 'ag-chip';
        chip.setAttribute('data-tone', 'danger');
        chip.textContent = lbl;
        assetTags.appendChild(chip);
      }
      if (tagLabels.length > 0) {
        confirmBox.appendChild(assetTags);
      }

      const cActions = doc.createElement('div');
      cActions.className = 'ag-panel-actions';
      const confirmDelBtn = doc.createElement('button');
      confirmDelBtn.type = 'button';
      confirmDelBtn.id = 'agy-native-uninstall-confirm-btn';
      confirmDelBtn.className = 'ag-btn ag-btn-danger';
      confirmDelBtn.textContent = t('host.nativeUninstall.confirmBtn');
      confirmDelBtn.disabled = Boolean(state.manageBusyId);
      confirmDelBtn.addEventListener('click', () => {
        state.managePendingNativeUninstall = null;
        const pluginLabel = getPluginDisplayName(pending.pluginId, pending.displayName);
        void runManageAction(pending.pluginId, t('host.nativeUninstall.uninstalling', { id: pluginLabel }), async () => {
          const res = await hostBridgePost('/host/plugins/uninstall', {
            pluginId: pending.pluginId,
            confirmNativeDelete: true
          });
          if (res?.ok !== false && !res?.needsNativeUninstallConfirm && !state.pluginInstances.has(pending.pluginId)) {
            state.pluginMeta.delete(pending.pluginId);
          }
          applyManagePayload(res);
          if (typeof opts.onAfterUninstall === 'function') {
            opts.onAfterUninstall(pending.pluginId, res);
          }
          applyUninstallSuccessToast(pending.pluginId, res, pluginLabel);
        });
      });

      const cancelDelBtn = doc.createElement('button');
      cancelDelBtn.type = 'button';
      cancelDelBtn.id = 'agy-native-uninstall-cancel-btn';
      cancelDelBtn.className = 'ag-btn';
      cancelDelBtn.textContent = t('host.permModal.cancel');
      cancelDelBtn.addEventListener('click', () => {
        state.managePendingNativeUninstall = null;
        state.manageToast = null;
        renderSettingsBody();
      });

      cActions.appendChild(confirmDelBtn);
      cActions.appendChild(cancelDelBtn);
      confirmBox.appendChild(cActions);
      containerEl.appendChild(confirmBox);
    }

    function getMarketplaceEntries(installedItems, filterSourceId = 'all') {
      const installedById = new Map();
      for (const p of installedItems || []) {
        if (p?.id && !installedById.has(p.id)) {
          installedById.set(p.id, p);
        }
      }

      const catalogMetaById = new Map();
      for (const src of state.marketplaceSources || []) {
        if (src?.enabled === false) continue;
        const list = state.marketplaceEntriesBySource.get(src.id) || [];
        for (const item of list) {
          if (item?.id && !catalogMetaById.has(item.id)) {
            catalogMetaById.set(item.id, item);
          }
        }
      }

      const enrichEntry = (base, inst, catMatch) => {
        const isInstalled = Boolean(base.installed);
        const installedVersion = isInstalled
          ? (inst?.version || base.installedVersion || base.version || '1.0.0')
          : null;
        const catalogVersion = catMatch?.version || base.catalogVersion || (!isInstalled ? base.version : null) || null;
        const updateInfo = isInstalled && inst ? getPluginUpdateInfo(inst) : null;
        const pinned = Boolean(
          inst?.pinned ||
          base.pinned ||
          updateInfo?.pinned ||
          updateInfo?.blockReason === 'PLUGIN_PINNED'
        );
        const semverUpdate = Boolean(
          isInstalled &&
          installedVersion &&
          catalogVersion &&
          compareSemverLite(catalogVersion, installedVersion) > 0
        );
        const infoUpdate = Boolean(
          isInstalled &&
          updateInfo &&
          isPluginBulkUpdatable(inst || base, updateInfo)
        );
        const hasAvailableUpdate = !pinned && (infoUpdate || semverUpdate);
        const latestVersion = hasAvailableUpdate
          ? (updateInfo?.latestVersion || updateInfo?.majorUpdateAvailable || catalogVersion || null)
          : null;
        const permissions = (Array.isArray(base.permissions) && base.permissions.length > 0)
          ? base.permissions
          : ((Array.isArray(catMatch?.permissions) && catMatch.permissions.length > 0)
              ? catMatch.permissions
              : (Array.isArray(inst?.permissions) ? inst.permissions : []));
        const tags = (Array.isArray(base.tags) && base.tags.length > 0)
          ? base.tags
          : ((Array.isArray(catMatch?.tags) && catMatch.tags.length > 0)
              ? catMatch.tags
              : (Array.isArray(inst?.tags) ? inst.tags : []));

        return {
          ...base,
          category: base.category || catMatch?.category || inst?.category || '',
          icon: base.icon || catMatch?.icon || inst?.icon || '',
          tags,
          permissions,
          installedVersion,
          catalogVersion,
          version: installedVersion || base.version || '1.0.0',
          enabled: isInstalled ? (inst ? inst.enabled !== false : (typeof base.enabled === 'boolean' ? base.enabled : true)) : true,
          hasNative: Boolean(inst?.hasNative || base.hasNative || catMatch?.hasNative),
          nativeInfo: inst?.nativeInfo || null,
          updateInfo,
          pinned,
          hasAvailableUpdate,
          latestVersion,
          installSpec: base.installSpec || catMatch?.installSpec || catMatch?.recommendedSpec || '',
          recommendedSpec: base.recommendedSpec || catMatch?.recommendedSpec || catMatch?.installSpec || ''
        };
      };

      if (filterSourceId && filterSourceId !== 'all' && state.marketplaceEntriesBySource.has(filterSourceId)) {
        const srcMeta = state.marketplaceSources.find((s) => s.id === filterSourceId);
        const list = state.marketplaceEntriesBySource.get(filterSourceId) || [];
        return list.filter((cat) => Boolean(cat?.id)).map((cat) => {
          const inst = installedById.get(cat.id) || null;
          const isInstalled = Boolean(cat.installed !== undefined ? cat.installed : inst);
          const installedFromSourceId = cat.installedFromSourceId || inst?.marketplaceSourceId || null;
          return enrichEntry({
            id: cat.id,
            shortName: cat.shortName || '',
            displayName: pickLocaleText(cat.displayName, cat.id),
            description: pickLocaleText(cat.description, cat.installSpec || cat.recommendedSpec || cat.id),
            version: cat.version || '1.0.0',
            catalogVersion: cat.version || null,
            installedVersion: cat.installedVersion || inst?.version || null,
            enabled: typeof cat.enabled === 'boolean' ? cat.enabled : (inst ? inst.enabled !== false : null),
            hasNative: Boolean(cat.hasNative || inst?.hasNative),
            category: cat.category || '',
            icon: cat.icon || '',
            tags: Array.isArray(cat.tags) ? cat.tags : [],
            permissions: Array.isArray(cat.permissions) ? cat.permissions : [],
            trustLevel: cat.trustLevel || (cat.id.startsWith('agy-daddy.') ? 'T0' : 'T2'),
            recommendedSpec: cat.recommendedSpec || cat.installSpec || '',
            installSpec: cat.installSpec || cat.recommendedSpec || '',
            repo: cat.repo || '',
            npmPackage: cat.npmPackage || '',
            sourceKind: cat.sourceKind || '',
            sourceSpec: cat.sourceSpec || '',
            sourceId: cat.sourceId || filterSourceId,
            sourceName: cat.sourceName || srcMeta?.name || '',
            sourceType: cat.sourceType || srcMeta?.type || '',
            privateSource: Boolean(cat.privateSource),
            shadowedCount: Number(cat.shadowedCount || 0),
            shadowedSources: Array.isArray(cat.shadowedSources) ? cat.shadowedSources : [],
            installedFromSourceId,
            installedFromSourceName: cat.installedFromSourceName || null,
            marketStats: state.marketStats.get(cat.id) || (isPlainObject(cat.marketStats) ? cat.marketStats : null),
            installed: isInstalled
          }, inst, cat);
        });
      }

      const seen = new Set();
      const entries = [];
      for (const cat of state.manageCatalog || []) {
        if (!cat?.id || seen.has(cat.id)) continue;
        seen.add(cat.id);
        entries.push(enrichEntry({
          id: cat.id,
          shortName: cat.shortName || '',
          displayName: pickLocaleText(cat.displayName, cat.id),
          description: pickLocaleText(cat.description, cat.installSpec || cat.recommendedSpec || cat.id),
          version: cat.version || '1.0.0',
          catalogVersion: cat.version || null,
          category: cat.category || '',
          icon: cat.icon || '',
          tags: Array.isArray(cat.tags) ? cat.tags : [],
          permissions: Array.isArray(cat.permissions) ? cat.permissions : [],
          trustLevel: cat.trustLevel || (cat.id.startsWith('agy-daddy.') ? 'T0' : 'T1'),
          recommendedSpec: cat.recommendedSpec || cat.installSpec || '',
          installSpec: cat.installSpec || cat.recommendedSpec || '',
          repo: cat.repo || '',
          npmPackage: cat.npmPackage || '',
          sourceKind: cat.sourceKind || '',
          sourceSpec: cat.sourceSpec || '',
          sourceId: cat.sourceId || '',
          sourceName: cat.sourceName || '',
          sourceType: cat.sourceType || '',
          privateSource: Boolean(cat.privateSource),
          shadowedCount: Number(cat.shadowedCount || 0),
          shadowedSources: Array.isArray(cat.shadowedSources) ? cat.shadowedSources : [],
          installedFromSourceId: cat.installedFromSourceId || null,
          installedFromSourceName: cat.installedFromSourceName || null,
          marketStats: state.marketStats.get(cat.id) || (isPlainObject(cat.marketStats) ? cat.marketStats : null),
          installed: false
        }, null, catalogMetaById.get(cat.id) || cat));
      }
      for (const p of installedItems || []) {
        if (!p?.id || seen.has(p.id)) continue;
        seen.add(p.id);
        const catMatch = catalogMetaById.get(p.id) || null;
        const inferredType = p.marketplaceSourceType
          || catMatch?.sourceType
          || (p.id.startsWith('agy-daddy.') || p.sourceKind === 'bundled' ? 'official' : '');
        entries.push(enrichEntry({
          id: p.id,
          shortName: p.shortName || catMatch?.shortName || '',
          displayName: p.displayName || catMatch?.displayName || p.id,
          description: p.description || catMatch?.description || p.id,
          version: p.version || '1.0.0',
          catalogVersion: catMatch?.version || null,
          category: p.category || catMatch?.category || '',
          icon: p.icon || catMatch?.icon || '',
          tags: Array.isArray(p.tags) ? p.tags : [],
          permissions: Array.isArray(p.permissions) ? p.permissions : [],
          trustLevel: p.trustLevel || catMatch?.trustLevel || (p.id.startsWith('agy-daddy.') ? 'T0' : 'T1'),
          recommendedSpec: catMatch?.recommendedSpec || catMatch?.installSpec || '',
          installSpec: catMatch?.installSpec || catMatch?.recommendedSpec || '',
          repo: p.repo || catMatch?.repo || '',
          npmPackage: p.npmPackage || catMatch?.npmPackage || '',
          sourceKind: p.sourceKind || '',
          sourceSpec: p.sourceSpec || '',
          sourceId: p.marketplaceSourceId || catMatch?.sourceId || (inferredType === 'official' ? 'official' : ''),
          sourceName: p.marketplaceSourceName || catMatch?.sourceName || '',
          sourceType: inferredType,
          privateSource: Boolean(p.privateSource || catMatch?.privateSource),
          shadowedCount: 0,
          shadowedSources: [],
          installedFromSourceId: p.marketplaceSourceId || null,
          installedFromSourceName: null,
          marketStats: state.marketStats.get(p.id) || (isPlainObject(p.marketStats) ? p.marketStats : null),
          installed: true
        }, p, catMatch));
      }
      return entries;
    }

    function renderMarketplaceCard(entry, hasBridge, triggerInstall, cardOpts = {}) {
      const msui = getMarketplaceSourcesUi();
      const compact = Boolean(cardOpts.compact);
      const card = doc.createElement('div');
      card.className = 'ag-market-card';
      card.setAttribute(entry.installed ? 'data-market-installed-id' : 'data-catalog-id', entry.id);

      const head = doc.createElement('div');
      head.className = 'ag-market-card-head';

      const titleRow = doc.createElement('div');
      titleRow.className = 'ag-market-card-title-row';
      const title = doc.createElement('h3');
      title.className = 'ag-market-card-title';
      title.textContent = entry.displayName || entry.id;
      title.setAttribute('title', entry.displayName || entry.id);
      titleRow.appendChild(title);
      head.appendChild(titleRow);

      const badgeWrap = doc.createElement('div');
      badgeWrap.className = 'ag-market-card-meta-row';
      const isOfficialSource = entry.sourceType === 'official' || (!entry.sourceType && entry.sourceName === '官方源');
      if (!isOfficialSource && (entry.sourceType || entry.sourceName)) {
        const srcChip = doc.createElement('span');
        srcChip.className = 'ag-chip ag-market-source-chip';
        srcChip.setAttribute('data-source-type', entry.sourceType || 'custom');
        srcChip.textContent = entry.sourceType
          ? (msui ? msui.getSourceTypeLabel(entry.sourceType, state.locale) : entry.sourceType)
          : entry.sourceName;
        if (entry.sourceName) {
          srcChip.setAttribute('title', t('host.market.sourceTip', { name: entry.sourceName }));
        }
        badgeWrap.appendChild(srcChip);
      }

      if ((entry.trustLevel || 'T0') === 'T2') {
        const badge = doc.createElement('span');
        badge.className = 'agy-trust-badge';
        badge.setAttribute('data-trust', 'T2');
        badge.textContent = t('host.market.trust.T2');
        if (entry.sourceName) {
          badge.setAttribute('title', t('host.market.sourceTip', { name: entry.sourceName }));
        }
        badgeWrap.appendChild(badge);
      }
      if (badgeWrap.children.length > 0) {
        head.appendChild(badgeWrap);
      }

      const desc = doc.createElement('div');
      desc.className = 'ag-market-card-desc';
      desc.textContent = entry.description || entry.id;
      head.appendChild(desc);

      if (state.marketplaceFilterSourceId === 'all' && Number(entry.shadowedCount) > 0) {
        const conflictHint = doc.createElement('div');
        conflictHint.className = 'ag-market-conflict-hint';
        const primaryName = entry.sourceName || (msui ? msui.getSourceTypeLabel(entry.sourceType, state.locale) : entry.sourceType) || t('host.market.highPrioritySource');
        conflictHint.textContent = t('host.market.conflictHint', { name: primaryName, count: entry.shadowedCount });
        head.appendChild(conflictHint);
      }
      card.appendChild(head);

      const foot = doc.createElement('div');
      foot.className = 'ag-market-card-foot';

      const verWrap = doc.createElement('div');
      verWrap.className = 'ag-market-card-ver-wrap';
      if (entry.installed && entry.hasAvailableUpdate && entry.latestVersion) {
        const updBadge = doc.createElement('span');
        updBadge.className = 'ag-chip ag-market-update-badge';
        updBadge.setAttribute('data-tone', 'warn');
        updBadge.setAttribute('data-market-update-badge', entry.id);
        updBadge.textContent = t('host.market.updatableBadge', { ver: entry.latestVersion });
        verWrap.appendChild(updBadge);
      }
      foot.appendChild(verWrap);

      const isCrossSourceCandidate = Boolean(
        entry.installed &&
        entry.sourceId &&
        entry.installedFromSourceId &&
        entry.installedFromSourceId !== entry.sourceId
      );

      const actionsWrap = doc.createElement('div');
      actionsWrap.className = 'ag-market-card-actions';

      if (entry.installed && !isCrossSourceCandidate) {
        if (entry.hasAvailableUpdate && !entry.pinned && hasBridge) {
          const isUpgrading = state.manageBusyId === entry.id;
          const upgBtn = doc.createElement('button');
          upgBtn.type = 'button';
          upgBtn.className = 'ag-btn ag-btn-primary';
          upgBtn.setAttribute('data-market-upgrade', entry.id);
          upgBtn.disabled = Boolean(state.manageBusyId) || !hasBridge;
          if (isUpgrading) {
            const sp = doc.createElement('span');
            sp.className = 'ag-spinner';
            upgBtn.appendChild(sp);
          } else {
            upgBtn.appendChild(createIconEl('download'));
          }
          const upgLbl = doc.createElement('span');
          upgLbl.textContent = isUpgrading ? t('host.market.updating') : t('host.market.upgrade');
          upgBtn.appendChild(upgLbl);
          upgBtn.addEventListener('click', () => {
            if (entry.updateInfo && isPluginBulkUpdatable(entry, entry.updateInfo)) {
              applyUpdatesFromUi([entry.id]);
            } else {
              triggerInstall(entry.installSpec || entry.recommendedSpec || entry.shortName || entry.id, {
                busyId: entry.id,
                trustLevel: entry.trustLevel,
                copy: state.manageCopyMode,
                ...(entry.sourceId ? { sourceId: entry.sourceId } : {})
              });
            }
          });
          actionsWrap.appendChild(upgBtn);
        }

        if (hasBridge && !compact) {
          const toggleLbl = doc.createElement('label');
          toggleLbl.className = 'ag-toggle-label';
          toggleLbl.setAttribute('title', entry.enabled !== false ? t('host.market.disableTitle') : t('host.market.enableTitle'));
          const toggleInput = doc.createElement('input');
          toggleInput.type = 'checkbox';
          toggleInput.setAttribute('data-market-toggle', entry.id);
          toggleInput.setAttribute('aria-label', entry.enabled !== false ? t('host.market.disableAria', { name: entry.displayName || entry.id }) : t('host.market.enableAria', { name: entry.displayName || entry.id }));
          toggleInput.checked = entry.enabled !== false;
          toggleInput.disabled = Boolean(state.manageBusyId);
          toggleInput.addEventListener('change', () => {
            togglePluginFromUi(entry.id, Boolean(toggleInput.checked));
          });
          toggleLbl.appendChild(toggleInput);
          actionsWrap.appendChild(toggleLbl);

          const confirmingUninstall = state.manageConfirmUninstallId === entry.id;
          const unBtn = doc.createElement('button');
          unBtn.type = 'button';
          unBtn.className = 'ag-btn ag-btn-danger';
          unBtn.setAttribute('data-market-uninstall', entry.id);
          unBtn.disabled = Boolean(state.manageBusyId);
          unBtn.textContent = confirmingUninstall ? t('host.market.confirmUninstall') : t('host.market.uninstall');
          unBtn.addEventListener('click', () => {
            if (entry.hasNative) {
              state.manageConfirmUninstallId = null;
              state.managePendingNativeUninstall = {
                pluginId: entry.id,
                displayName: entry.displayName || entry.id,
                nativeInfo: entry.nativeInfo || null
              };
              state.manageToast = {
                tone: 'warn',
                spinning: false,
                text: t('host.market.nativeUninstallToast', { name: entry.displayName || entry.id })
              };
              renderSettingsBody();
              return;
            }
            const entryLabel = getPluginDisplayName(entry.id, entry.displayName);
            if (!confirmingUninstall) {
              state.manageConfirmUninstallId = entry.id;
              state.manageToast = { tone: 'warn', spinning: false, text: t('host.market.confirmUninstallToast', { id: entryLabel }) };
              renderSettingsBody();
              return;
            }
            state.manageConfirmUninstallId = null;
            state.managePendingNativeUninstall = null;
            void runManageAction(entry.id, t('host.market.uninstalling', { id: entryLabel }), async () => {
              const res = await hostBridgePost('/host/plugins/uninstall', { pluginId: entry.id });
              if (res?.needsNativeUninstallConfirm) {
                state.managePendingNativeUninstall = {
                  pluginId: entry.id,
                  displayName: entry.displayName || entry.id,
                  nativeInfo: res.nativeInfo || entry.nativeInfo || null
                };
                state.manageToast = { tone: 'warn', spinning: false, text: res.error || t('host.market.confirmNativeDeleteToast') };
                return;
              }
              if (res?.ok !== false && !state.pluginInstances.has(entry.id)) {
                state.pluginMeta.delete(entry.id);
              }
              applyManagePayload(res);
              applyUninstallSuccessToast(entry.id, res, entryLabel);
            });
          });
          actionsWrap.appendChild(unBtn);
        }

        const openBtn = doc.createElement('button');
        openBtn.type = 'button';
        openBtn.className = 'ag-btn';
        openBtn.setAttribute('data-market-open', entry.id);
        openBtn.textContent = compact ? t('host.market.installedBtn') : t('host.market.detailsBtn');
        openBtn.addEventListener('click', () => {
          state.marketplaceOpen = false;
          state.marketplaceSourcesOpen = false;
          state.hostUpdateOpen = false;
          state.selectedPluginId = entry.id;
          state.manageConfirmUninstallId = null;
          state.managePendingNativeUninstall = null;
          renderSettingsBody();
        });
        actionsWrap.appendChild(openBtn);
      } else {
        const addBtn = doc.createElement('button');
        addBtn.type = 'button';
        addBtn.className = 'ag-btn ag-btn-primary';
        addBtn.setAttribute('data-catalog-install', entry.id);
        addBtn.disabled = Boolean(state.manageBusyId) || !hasBridge;
        if (state.manageBusyId === entry.id) {
          const sp = doc.createElement('span');
          sp.className = 'ag-spinner';
          addBtn.appendChild(sp);
        } else {
          addBtn.appendChild(createIconEl('plus'));
        }
        const addLbl = doc.createElement('span');
        addLbl.textContent = state.manageBusyId === entry.id
          ? t('host.market.installingBtn')
          : (isCrossSourceCandidate ? t('host.market.overwriteInstallBtn') : t('host.market.installBtn'));
        addBtn.appendChild(addLbl);
        addBtn.addEventListener('click', () => {
          triggerInstall(entry.installSpec || entry.recommendedSpec, {
            busyId: entry.id,
            trustLevel: entry.trustLevel,
            copy: state.manageCopyMode,
            ...(entry.sourceId ? { sourceId: entry.sourceId } : {})
          });
        });
        actionsWrap.appendChild(addBtn);
      }
      foot.appendChild(actionsWrap);
      card.appendChild(foot);
      return card;
    }

    function createInstallTrigger() {
      return (specVal, extraOpts = {}) => {
        const spec = String(specVal || '').trim();
        if (!spec) {
          state.manageToast = { tone: 'warn', spinning: false, text: t('host.market.enterSpecToast') };
          renderSettingsBody();
          return;
        }
        state.manageInstallSpec = spec;
        state.manageConfirmUninstallId = null;
        void runManageAction(extraOpts.busyId || '__install__', t('host.market.installingToast', { spec }), async () => {
          const res = await hostBridgePost('/host/plugins/install', {
            spec,
            copy: extraOpts.copy !== undefined ? extraOpts.copy : state.manageCopyMode,
            trustLevel: extraOpts.trustLevel,
            grantedPermissions: extraOpts.grantedPermissions || [],
            ...(extraOpts.sourceId ? { sourceId: extraOpts.sourceId } : {}),
            ...(extraOpts.confirmCrossSourceReplace ? { confirmCrossSourceReplace: true } : {})
          });
          if (res?.needsCrossSourceConfirm || res?.errorCode === 'CROSS_SOURCE_REPLACE_CONFIRM') {
            state.managePendingCrossSource = {
              conflict: isPlainObject(res.conflict) ? res.conflict : {},
              spec: res.conflict?.spec || spec,
              sourceId: extraOpts.sourceId || res.conflict?.toSourceId || '',
              trustLevel: extraOpts.trustLevel,
              copy: extraOpts.copy !== undefined ? extraOpts.copy : state.manageCopyMode,
              grantedPermissions: extraOpts.grantedPermissions || []
            };
            if (extraOpts.redirectOnConfirm) {
              state.activeSettingsTab = 'plugins';
              state.marketplaceOpen = true;
            }
            state.manageToast = {
              tone: 'warn',
              spinning: false,
              text: res.error || t('host.market.crossSourceToast')
            };
            return;
          }
          if (res?.needsPermissionConfirm) {
            const confirmPerms = Array.from(new Set([
              ...(res.trustPolicy?.denied || []),
              ...(res.trustPolicy?.needsConfirmation || [])
            ]));
            state.managePendingPerm = {
              spec: res.spec || spec,
              trustLevel: res.trustPolicy?.trustLevel || 'T2',
              denied: confirmPerms,
              confirmPerms,
              granted: res.trustPolicy?.granted || [],
              warnings: res.trustPolicy?.warnings || [],
              copy: extraOpts.copy !== undefined ? extraOpts.copy : state.manageCopyMode,
              sourceId: extraOpts.sourceId || '',
              confirmCrossSourceReplace: Boolean(extraOpts.confirmCrossSourceReplace)
            };
            if (extraOpts.redirectOnConfirm) {
              state.activeSettingsTab = 'plugins';
              state.marketplaceOpen = true;
            }
            state.manageToast = { tone: 'warn', spinning: false, text: t('host.market.permConfirmToast', { spec }) };
            return;
          }
          if (res?.ok === false) {
            const msui = getMarketplaceSourcesUi();
            state.manageToast = {
              tone: 'error',
              spinning: false,
              text: msui ? msui.formatMarketplaceSourceError(res, t('host.market.installFailed', { spec }), state.locale) : (res.error || t('host.market.installFailed', { spec }))
            };
            return;
          }
          state.managePendingCrossSource = null;
          state.managePendingPerm = null;
          state.manageInstallSpec = '';
          applyManagePayload(res);
          if (typeof extraOpts.onSuccess === 'function') {
            extraOpts.onSuccess(res);
          }
          const installedLabel = getPluginDisplayName(res.plugin?.id || '', res.plugin?.displayName) || spec;
          if (res?.hostRestartRequired || res?.hostRestartNotice?.required) {
            state.manageToast = {
              tone: 'warn',
              spinning: false,
              text: res?.hostRestartNotice?.message || t('host.market.installedRestart', { id: installedLabel })
            };
          } else {
            state.manageToast = { tone: 'info', spinning: false, text: t('host.market.installedAndEnabled', { id: installedLabel }) };
          }
        });
      };
    }

    function renderMarketplaceSourcesDetailView(body, opts = {}) {
      const msui = getMarketplaceSourcesUi();
      if (!msui) return;
      msui.renderMarketplaceSourcesView({
        doc,
        body,
        breadcrumbContainer: opts.breadcrumbContainer || null,
        sources: state.marketplaceSources,
        loading: state.marketplaceSourcesLoading,
        syncingAll: state.marketplaceSyncingAll,
        rowBusyMap: state.marketplaceRowBusy,
        confirmDeleteId: state.marketplaceConfirmDeleteId,
        returnView: state.marketplaceReturnView,
        hasBridge: hasBridgeAvailable(),
        locale: state.locale,
        handlers: {
          onBack() {
            state.marketplaceSourcesOpen = false;
            state.marketplaceConfirmDeleteId = null;
            if (state.marketplaceReturnView === 'marketplace') {
              state.marketplaceOpen = true;
            }
            renderSettingsBody();
          },
          onSyncAll: () => { void refreshMarketplaceCatalogFromUi(null); },
          onOpenAddModal: () => openMarketplaceSourceModal('create', null),
          onOpenEditModal: (src) => openMarketplaceSourceModal('edit', src),
          onToggle: (src, enabled) => toggleMarketplaceSourceFromUi(src, enabled),
          onReorder: (src, direction) => reorderMarketplaceSourceFromUi(src, direction),
          onTestSaved: (src) => testSavedMarketplaceSourceFromUi(src),
          onDelete: (src) => removeMarketplaceSourceFromUi(src)
        }
      });
    }

    function renderMarketplaceView(body, opts = {}) {
      const hasBridge = hasBridgeAvailable();
      const queryLower = state.settingsSearchQuery.trim().toLowerCase();
      const triggerInstall = createInstallTrigger();
      const allItems = getCombinedPlugins();
      const marketEntries = getMarketplaceEntries(allItems, state.marketplaceFilterSourceId);

      // 动态构建当前可用分类列表
      const catSet = new Set();
      for (const e of marketEntries) {
        if (e.category) catSet.add(e.category);
      }
      const categories = Array.from(catSet).sort((a, b) => {
        const ia = DISCOVER_CATEGORY_ORDER.indexOf(a);
        const ib = DISCOVER_CATEGORY_ORDER.indexOf(b);
        if (ia !== -1 && ib !== -1) return ia - ib;
        if (ia !== -1) return -1;
        if (ib !== -1) return 1;
        return a.localeCompare(b);
      });
      if (state.marketplaceFilterCategory !== 'all' && !catSet.has(state.marketplaceFilterCategory)) {
        state.marketplaceFilterCategory = 'all';
      }

      const activeCategory = state.marketplaceFilterCategory || 'all';
      const filtered = marketEntries.filter((e) => {
        if (activeCategory !== 'all' && e.category !== activeCategory) return false;
        if (queryLower && !matchesMarketplaceEntryQuery(e, queryLower)) return false;
        return true;
      });
      const allSourcesDisabled = state.marketplaceSources.length > 0
        && state.marketplaceSources.every((s) => s.enabled === false);

      const crumb = doc.createElement('div');
      crumb.className = 'ag-sv-breadcrumb';
      const backBtn = doc.createElement('button');
      backBtn.type = 'button';
      backBtn.id = 'agy-marketplace-back-btn';
      backBtn.className = 'ag-btn ag-btn-ghost';
      backBtn.appendChild(createIconEl('chevronLeft'));
      const backLbl = doc.createElement('span');
      backLbl.textContent = t('host.common.backGeneral');
      backBtn.appendChild(backLbl);
      backBtn.addEventListener('click', () => {
        state.marketplaceOpen = false;
        state.localInstallOpen = false;
        state.manageConfirmUninstallId = null;
        state.managePendingNativeUninstall = null;
        renderSettingsBody();
      });
      crumb.appendChild(backBtn);
      if (typeof opts.mountStickyBreadcrumb === 'function') {
        opts.mountStickyBreadcrumb(crumb);
      } else {
        body.appendChild(crumb);
      }

      const heroWrap = doc.createElement('div');
      heroWrap.className = 'ag-sv-detail-hero';
      heroWrap.id = 'agy-marketplace-header';

      const headRow = doc.createElement('div');
      headRow.className = 'ag-sv-detail-head-row';
      const identity = doc.createElement('div');
      identity.className = 'ag-sv-detail-identity';
      const titleEl = doc.createElement('h1');
      titleEl.className = 'ag-sv-detail-title';
      titleEl.textContent = t('host.discover.title');
      identity.appendChild(titleEl);
      headRow.appendChild(identity);

      const marketActions = doc.createElement('div');
      marketActions.className = 'ag-plugin-actions';

      if (hasBridge) {
        const localInstallBtn = doc.createElement('button');
        localInstallBtn.type = 'button';
        localInstallBtn.id = 'agy-marketplace-local-install-btn';
        localInstallBtn.className = state.localInstallOpen ? 'ag-btn ag-btn-primary' : 'ag-btn';
        localInstallBtn.setAttribute('aria-expanded', state.localInstallOpen ? 'true' : 'false');
        localInstallBtn.appendChild(createIconEl('plus'));
        const liLbl = doc.createElement('span');
        liLbl.textContent = t('host.discover.localInstallBtn');
        localInstallBtn.appendChild(liLbl);
        localInstallBtn.addEventListener('click', () => {
          state.localInstallOpen = !state.localInstallOpen;
          renderSettingsBody();
        });
        marketActions.appendChild(localInstallBtn);
      }

      const sourcesBtn = doc.createElement('button');
      sourcesBtn.type = 'button';
      sourcesBtn.id = 'agy-marketplace-sources-btn';
      sourcesBtn.className = 'ag-btn ag-btn-ghost';
      sourcesBtn.disabled = Boolean(state.marketplaceSyncingAll);
      sourcesBtn.appendChild(createIconEl('settings'));
      const srcLbl = doc.createElement('span');
      srcLbl.textContent = t('host.discover.sourcesSettings');
      sourcesBtn.appendChild(srcLbl);
      sourcesBtn.addEventListener('click', () => {
        void openMarketplaceSourcesView('marketplace');
      });
      marketActions.appendChild(sourcesBtn);

      if (hasBridge) {
        const isCheckingUpdates = state.manageBusyId === '__check_plugins__' && state.manageBusyAction === 'check';
        const chkUpdatesBtn = doc.createElement('button');
        chkUpdatesBtn.type = 'button';
        chkUpdatesBtn.id = 'agy-marketplace-check-updates-btn';
        chkUpdatesBtn.className = 'ag-btn';
        chkUpdatesBtn.disabled = Boolean(state.manageLoading || state.manageBusyId || state.marketplaceSyncingAll);
        if (isCheckingUpdates) {
          const sp = doc.createElement('span');
          sp.className = 'ag-spinner';
          chkUpdatesBtn.appendChild(sp);
        } else {
          chkUpdatesBtn.appendChild(createIconEl('download'));
        }
        const chkLbl = doc.createElement('span');
        chkLbl.textContent = isCheckingUpdates ? t('host.common.checking') : t('host.common.checkUpdates');
        chkUpdatesBtn.appendChild(chkLbl);
        chkUpdatesBtn.addEventListener('click', () => {
          checkUpdatesFromUi('plugins', '__check_plugins__');
        });
        marketActions.appendChild(chkUpdatesBtn);

        const refreshBtn = doc.createElement('button');
        refreshBtn.type = 'button';
        refreshBtn.id = 'agy-marketplace-refresh-btn';
        refreshBtn.className = 'ag-btn';
        const isRefreshing = Boolean(state.marketplaceSyncingAll || state.manageLoading);
        refreshBtn.disabled = Boolean(isRefreshing || state.manageBusyId);
        if (state.marketplaceSyncingAll) {
          const sp = doc.createElement('span');
          sp.className = 'ag-spinner';
          refreshBtn.appendChild(sp);
        } else {
          refreshBtn.appendChild(createIconEl('refresh'));
        }
        const rLbl = doc.createElement('span');
        rLbl.textContent = state.marketplaceSyncingAll ? t('host.discover.refreshingCatalog') : t('host.discover.refreshCatalog');
        refreshBtn.appendChild(rLbl);
        refreshBtn.addEventListener('click', () => {
          void refreshMarketplaceCatalogFromUi(
            state.marketplaceFilterSourceId && state.marketplaceFilterSourceId !== 'all'
              ? state.marketplaceFilterSourceId
              : null
          );
        });
        marketActions.appendChild(refreshBtn);
      }
      headRow.appendChild(marketActions);
      heroWrap.appendChild(headRow);
      body.appendChild(heroWrap);

      if (state.localInstallOpen) {
        renderInstallBar(body, hasBridge, triggerInstall);
      }

      const enabledSources = state.marketplaceSources.filter((s) => s.enabled !== false);
      if (enabledSources.length > 1 || categories.length > 0) {
        const filtersShell = doc.createElement('div');
        filtersShell.className = 'ag-discover-filters-shell';

        if (enabledSources.length > 1) {
          const filterBar = doc.createElement('div');
          filterBar.id = 'agy-marketplace-source-filter-bar';
          filterBar.className = 'ag-source-filter-bar';
          filterBar.setAttribute('role', 'group');
          filterBar.setAttribute('aria-label', t('host.discover.filterSourceAria'));
          const srcFilterLbl = doc.createElement('span');
          srcFilterLbl.className = 'ag-discover-filter-label';
          srcFilterLbl.textContent = t('host.discover.filterSourceLabel');
          filterBar.appendChild(srcFilterLbl);
          const seg = doc.createElement('div');
          seg.className = 'ag-segmented ag-discover-filter-pills';
          const pills = [{ id: 'all', label: t('host.discover.allSources') }, ...enabledSources.map((s) => ({
            id: s.id,
            label: s.name || (s.id === 'official' ? t('host.market.officialSourceName') : s.id)
          }))];
          for (const p of pills) {
            const pillBtn = doc.createElement('button');
            pillBtn.type = 'button';
            const active = state.marketplaceFilterSourceId === p.id;
            pillBtn.className = active ? 'switch-pill-btn active' : 'switch-pill-btn';
            pillBtn.setAttribute('data-source-filter', p.id);
            pillBtn.setAttribute('data-active', active ? 'true' : 'false');
            pillBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
            pillBtn.textContent = p.label;
            pillBtn.addEventListener('click', () => {
              state.marketplaceFilterSourceId = p.id;
              renderSettingsBody();
            });
            seg.appendChild(pillBtn);
          }
          filterBar.appendChild(seg);
          filtersShell.appendChild(filterBar);
        }

        if (categories.length > 0) {
          const catBar = doc.createElement('div');
          catBar.id = 'agy-marketplace-category-filter-bar';
          catBar.className = 'ag-discover-filter-bar';
          catBar.setAttribute('role', 'group');
          catBar.setAttribute('aria-label', t('host.discover.filterCatAria'));
          const catSeg = doc.createElement('div');
          catSeg.className = 'ag-segmented ag-discover-filter-pills';
          for (const catId of ['all', ...categories]) {
            const cBtn = doc.createElement('button');
            cBtn.type = 'button';
            const active = activeCategory === catId;
            cBtn.className = active ? 'switch-pill-btn active' : 'switch-pill-btn';
            cBtn.setAttribute('data-category-filter', catId);
            cBtn.setAttribute('data-active', active ? 'true' : 'false');
            cBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
            cBtn.textContent = getCategoryLabel(catId, state.locale);
            cBtn.addEventListener('click', () => {
              state.marketplaceFilterCategory = catId;
              renderSettingsBody();
            });
            catSeg.appendChild(cBtn);
          }
          catBar.appendChild(catSeg);
          filtersShell.appendChild(catBar);
        }
        body.appendChild(filtersShell);
      }

      // 部分来源同步失败降级提示（统一浮动 toast 展示）
      if (Array.isArray(state.marketplacePartialErrors) && state.marketplacePartialErrors.length > 0) {
        const summaryText = state.marketplacePartialErrors
          .map((e) => `${e.sourceName || e.sourceId} (${e.errorMessage || t('host.sources.partialSyncError')})`)
          .join(t('host.common.reasonSep'));
        const actionEls = [];
        if (hasBridge) {
          const retryBtn = doc.createElement('button');
          retryBtn.type = 'button';
          retryBtn.id = 'agy-marketplace-partial-retry-btn';
          retryBtn.className = 'ag-btn';
          retryBtn.disabled = Boolean(state.marketplaceSyncingAll);
          retryBtn.textContent = t('host.common.retry');
          retryBtn.addEventListener('click', () => { void refreshMarketplaceCatalogFromUi(null); });
          actionEls.push(retryBtn);
        }
        appendNotificationToast(opts.toastLayer || body, {
          id: 'agy-marketplace-partial-error-banner',
          tone: 'warn',
          text: t('host.discover.partialSyncBanner', { summary: summaryText }),
          actionEls,
          toastKey: 'marketplace-partial-error'
        });
      }

      renderCrossSourceConfirmBox(body, triggerInstall);
      if (!state.localInstallOpen) {
        renderPermissionConfirmBox(body, triggerInstall, { mode: 'install' });
      }
      renderUpdateConfirmBox(body);
      renderNativeUninstallConfirmBox(body);

      const hasActiveFilters = activeCategory !== 'all' || Boolean(queryLower);
      if (filtered.length === 0) {
        const emptyCard = doc.createElement('div');
        emptyCard.className = 'settings-card-box';
        const empty = doc.createElement('div');
        empty.className = 'ag-sv-empty';
        if (allSourcesDisabled && !hasActiveFilters) {
          empty.textContent = t('host.discover.noSourcesEnabled');
          emptyCard.appendChild(empty);
          const actWrap = doc.createElement('div');
          actWrap.className = 'ag-source-empty-actions';
          const manageBtn = doc.createElement('button');
          manageBtn.type = 'button';
          manageBtn.id = 'agy-marketplace-empty-manage-sources-btn';
          manageBtn.className = 'ag-btn ag-btn-primary';
          manageBtn.textContent = t('host.discover.manageSourcesBtn');
          manageBtn.addEventListener('click', () => { void openMarketplaceSourcesView('marketplace'); });
          actWrap.appendChild(manageBtn);
          emptyCard.appendChild(actWrap);
        } else if (hasActiveFilters) {
          empty.textContent = queryLower
            ? t('host.discover.noSearchResults', { query: state.settingsSearchQuery })
            : t('host.discover.noFilterResults');
          emptyCard.appendChild(empty);
          const actWrap = doc.createElement('div');
          actWrap.className = 'ag-source-empty-actions';
          const resetBtn = doc.createElement('button');
          resetBtn.type = 'button';
          resetBtn.id = 'agy-marketplace-reset-filters-btn';
          resetBtn.className = 'ag-btn ag-btn-primary';
          resetBtn.textContent = t('host.discover.resetFilters');
          resetBtn.addEventListener('click', () => {
            state.marketplaceFilterCategory = 'all';
            state.marketplaceFilterTrust = 'all';
            state.settingsSearchQuery = '';
            renderSettingsBody();
          });
          actWrap.appendChild(resetBtn);
          emptyCard.appendChild(actWrap);
        } else {
          empty.textContent = t('host.discover.emptyCatalog');
          emptyCard.appendChild(empty);
        }
        body.appendChild(emptyCard);
        return;
      }

      const grid = doc.createElement('div');
      grid.id = 'agy-marketplace-full-grid';
      grid.className = 'ag-market-grid';
      for (const entry of filtered) {
        grid.appendChild(renderMarketplaceCard(entry, hasBridge, triggerInstall, { compact: false }));
      }
      body.appendChild(grid);
    }

    function renderUpdateConfirmBox(containerEl) {
      const pending = state.managePendingUpdateConfirm;
      if (!pending) return;
      const box = doc.createElement('div');
      box.id = 'agy-update-confirm-box';
      box.className = 'ag-perm-confirm-box';
      box.setAttribute('role', 'alertdialog');

      const title = doc.createElement('div');
      title.className = 'ag-sv-row-title';
      title.textContent = pending.needsPermissionConfirm
        ? t('host.updateConfirm.permTitle')
        : t('host.updateConfirm.majorTitle');
      box.appendChild(title);

      const confirmations = Array.isArray(pending.confirmations) ? pending.confirmations : [];
      for (const item of confirmations) {
        const row = doc.createElement('div');
        row.className = 'ag-update-confirm-item';
        const head = doc.createElement('div');
        head.className = 'ag-plugin-info';
        const nameEl = doc.createElement('span');
        nameEl.className = 'ag-plugin-name';
        nameEl.textContent = item.displayName || item.pluginId;
        const verChip = doc.createElement('span');
        verChip.className = 'ag-chip';
        verChip.setAttribute('data-tone', 'warn');
        verChip.textContent = `v${item.fromVersion || '?'} → v${item.toVersion || '?'}`;
        const trustBadge = doc.createElement('span');
        trustBadge.className = 'agy-trust-badge';
        trustBadge.setAttribute('data-trust', item.trustLevel || 'T2');
        trustBadge.textContent = item.trustLevel || 'T2';
        head.appendChild(nameEl);
        head.appendChild(verChip);
        head.appendChild(trustBadge);
        if (item.isMajor || item.majorUpdate || (confirmations.length <= 1 && pending.needsMajorConfirm)) {
          const majChip = doc.createElement('span');
          majChip.className = 'ag-chip';
          majChip.setAttribute('data-tone', 'danger');
          majChip.textContent = t('host.updateConfirm.majorChip');
          head.appendChild(majChip);
        }
        row.appendChild(head);

        const curPerms = Array.isArray(item.currentPermissions) ? item.currentPermissions : [];
        const addedPerms = Array.isArray(item.addedPermissions) ? item.addedPermissions : [];
        const highRiskSet = new Set(Array.isArray(item.addedHighRiskPermissions) ? item.addedHighRiskPermissions : []);

        if (curPerms.length > 0) {
          const curDesc = doc.createElement('div');
          curDesc.className = 'ag-sv-row-desc';
          curDesc.textContent = t('host.updateConfirm.currentPerms', { perms: curPerms.join(', ') });
          row.appendChild(curDesc);
        }
        if (addedPerms.length > 0) {
          const addTags = doc.createElement('div');
          addTags.className = 'ag-channels-row';
          const addLbl = doc.createElement('span');
          addLbl.className = 'ag-sv-row-desc';
          addLbl.textContent = t('host.updateConfirm.addedPerms');
          addTags.appendChild(addLbl);
          for (const perm of addedPerms) {
            const chip = doc.createElement('span');
            chip.className = 'ag-chip';
            chip.setAttribute('data-tone', highRiskSet.has(perm) ? 'danger' : 'warn');
            chip.textContent = highRiskSet.has(perm) ? t('host.updateConfirm.highRiskSuffix', { perm }) : perm;
            addTags.appendChild(chip);
          }
          row.appendChild(addTags);
        }
        box.appendChild(row);
      }

      const actions = doc.createElement('div');
      actions.className = 'ag-panel-actions';
      const confirmBtn = doc.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.id = 'agy-update-confirm-btn';
      confirmBtn.className = 'ag-btn ag-btn-primary';
      confirmBtn.disabled = Boolean(state.manageBusyId);
      confirmBtn.textContent = pending.needsPermissionConfirm ? t('host.updateConfirm.grantAndUpdate') : t('host.updateConfirm.confirmUpdate');
      confirmBtn.addEventListener('click', () => {
        const grantedMap = {};
        for (const c of confirmations) {
          if (!c?.pluginId) continue;
          const merged = new Set([
            ...(Array.isArray(c.currentPermissions) ? c.currentPermissions : []),
            ...(Array.isArray(c.addedPermissions) ? c.addedPermissions : [])
          ]);
          grantedMap[c.pluginId] = Array.from(merged);
        }
        applyUpdatesFromUi(pending.targets, {
          channel: pending.channel,
          sourcePreference: pending.sourcePreference,
          npmRegistryUrl: pending.npmRegistryUrl,
          grantedPermissions: grantedMap,
          allowMajor: true
        });
      });

      const cancelBtn = doc.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.id = 'agy-update-cancel-btn';
      cancelBtn.className = 'ag-btn';
      cancelBtn.textContent = t('host.permModal.cancel');
      cancelBtn.addEventListener('click', () => {
        state.managePendingUpdateConfirm = null;
        state.manageToast = null;
        renderSettingsBody();
      });

      actions.appendChild(confirmBtn);
      actions.appendChild(cancelBtn);
      box.appendChild(actions);
      containerEl.appendChild(box);
    }

    function getHostUpdateViewModel() {
      const status = state.updatesStatus;
      const targets = isPlainObject(status?.targets) ? status.targets : {};
      const hostTarget = isPlainObject(targets.host) ? targets.host : null;
      const registryTarget = isPlainObject(targets.registry) ? targets.registry : null;

      const hostAvailable = hostTarget?.status === 'available';
      const hostBlocked = hostTarget?.status === 'blocked';
      const availableTargetIds = (hostAvailable || hostBlocked) ? ['host'] : [];
      const availableCount = availableTargetIds.length;
      const installMode = status?.installMode || hostTarget?.installMode || '';
      const installModeLabel = installMode === 'wrapper'
        ? t('host.updateCenter.installMode.wrapper')
        : (installMode === 'npm-global' ? t('host.updateCenter.installMode.npmGlobal') : (installMode === 'git' ? t('host.updateCenter.installMode.git') : ''));
      const hostVersion = status?.hostVersion || hostTarget?.currentVersion || state.updateInfo?.currentVersion || HOST_VERSION;
      const anchorsVersion = status?.anchorsVersion || registryTarget?.currentVersion || '';
      const lastCheckedAt = status?.scheduler?.lastCheckedAt || status?.lastCheckedAt || '';
      const latestPublishedAt = hostTarget?.latestPublishedAt || '';

      return {
        status,
        hostTarget,
        registryTarget,
        availableTargetIds,
        availableCount,
        installModeLabel,
        hostVersion,
        anchorsVersion,
        lastCheckedAt,
        latestPublishedAt
      };
    }

    function createHostUpdateStatusChip(vm) {
      const { hostTarget, hostVersion } = vm;
      const chip = doc.createElement('span');
      chip.className = 'ag-chip';
      const hasHostUpdateFromSummary = Boolean(state.updatesSummary?.hostAvailable);
      const hasHostUpdateFromInfo = !state.updatesStatus && !state.updatesSummary
        && Boolean(state.updateInfo?.hasUpdate && state.updateInfo.latestVersion && state.updateInfo.latestVersion !== hostVersion);
      if (hostTarget?.status === 'available' || (!hostTarget && (hasHostUpdateFromSummary || hasHostUpdateFromInfo))) {
        chip.id = 'agy-host-update-available-chip';
        chip.setAttribute('data-tone', 'warn');
        chip.textContent = t('host.updateCenter.newVersionChip', { ver: hostTarget?.latestVersion || state.updateInfo?.latestVersion || hostVersion });
      } else if (hostTarget?.status === 'blocked') {
        chip.setAttribute('data-tone', 'danger');
        chip.textContent = hostTarget.blockReason || t('host.updateCenter.blockedChip');
      } else {
        chip.setAttribute('data-tone', 'muted');
        chip.textContent = t('host.updateCenter.upToDateChip');
      }
      return chip;
    }

    function renderPluginsListView(body, opts = {}) {
      const hasBridge = hasBridgeAvailable();
      const queryLower = state.settingsSearchQuery.trim().toLowerCase();
      const allItems = getCombinedPlugins();

      // 已安装插件列表（极简首页）
      const filtered = [];
      for (const p of allItems) {
        const res = filterPluginByQuery(p, queryLower);
        if (res.matched) filtered.push({ plugin: p, matchedFields: res.matchedFields });
      }

      const unusableList = allItems.filter((p) => Boolean(getPluginDiagnosticIssue(p)));
      const activatableList = unusableList.filter((p) => !getPluginDiagnosticIssue(p)?.isMissingPath);
      const updatablePlugins = allItems.filter((p) => isPluginBulkUpdatable(p, getPluginUpdateInfo(p)));
      const isCheckingList = state.manageBusyId === '__check_plugins__' && state.manageBusyAction === 'check';
      const isApplyingList = state.manageBusyId === '__apply_plugins_all__' && state.manageBusyAction === 'update';
      const listHeaderActions = doc.createElement('div');
      listHeaderActions.className = 'ag-plugin-actions';

      const discoverBtn = doc.createElement('button');
      discoverBtn.type = 'button';
      discoverBtn.id = 'agy-open-discover-btn';
      discoverBtn.className = 'ag-btn ag-btn-primary';
      discoverBtn.appendChild(createIconEl('plus'));
      const dLbl = doc.createElement('span');
      dLbl.textContent = t('host.pluginsList.discoverBtn');
      discoverBtn.appendChild(dLbl);
      discoverBtn.addEventListener('click', () => {
        state.marketplaceOpen = true;
        renderSettingsBody();
      });
      listHeaderActions.appendChild(discoverBtn);

      if (hasBridge) {
        if (updatablePlugins.length > 0) {
          const updAllBtn = doc.createElement('button');
          updAllBtn.type = 'button';
          updAllBtn.id = 'agy-plugins-update-all-btn';
          updAllBtn.className = 'ag-btn ag-btn-primary';
          updAllBtn.disabled = Boolean(state.manageLoading || state.manageBusyId);
          if (isApplyingList) {
            const sp = doc.createElement('span');
            sp.className = 'ag-spinner';
            updAllBtn.appendChild(sp);
          } else {
            updAllBtn.appendChild(createIconEl('download'));
          }
          const uaLbl = doc.createElement('span');
          uaLbl.textContent = isApplyingList ? t('host.market.updating') : t('host.pluginsList.updateAllBtn', { count: updatablePlugins.length });
          updAllBtn.appendChild(uaLbl);
          updAllBtn.addEventListener('click', () => {
            applyUpdatesFromUi(updatablePlugins.map((p) => p.id), { busyId: '__apply_plugins_all__' });
          });
          listHeaderActions.appendChild(updAllBtn);
        }
        const chkPluginsBtn = doc.createElement('button');
        chkPluginsBtn.type = 'button';
        chkPluginsBtn.id = 'agy-plugins-check-updates-btn';
        chkPluginsBtn.className = 'ag-btn';
        chkPluginsBtn.disabled = Boolean(state.manageLoading || state.manageBusyId);
        if (isCheckingList) {
          const sp = doc.createElement('span');
          sp.className = 'ag-spinner';
          chkPluginsBtn.appendChild(sp);
        } else {
          chkPluginsBtn.appendChild(createIconEl('refresh'));
        }
        const cpLbl = doc.createElement('span');
        cpLbl.textContent = isCheckingList ? t('host.common.checking') : t('host.common.checkUpdates');
        chkPluginsBtn.appendChild(cpLbl);
        chkPluginsBtn.addEventListener('click', () => {
          checkUpdatesFromUi('plugins', '__check_plugins__');
        });
        listHeaderActions.appendChild(chkPluginsBtn);
        if (activatableList.length > 0) {
          const actAllBtn = doc.createElement('button');
          actAllBtn.type = 'button';
          actAllBtn.id = 'agy-manage-activate-all-btn';
          actAllBtn.className = 'ag-btn ag-btn-primary';
          actAllBtn.disabled = Boolean(state.manageLoading || state.manageBusyId);
          actAllBtn.appendChild(createIconEl('play'));
          const actAllLbl = doc.createElement('span');
          actAllLbl.textContent = t('host.pluginsList.activateAllBtn', { count: activatableList.length });
          actAllBtn.appendChild(actAllLbl);
          actAllBtn.addEventListener('click', () => { activateAllInactiveFromUi(); });
          listHeaderActions.appendChild(actAllBtn);
        }
      }

      const installedSection = createSectionBlock(
        queryLower ? t('host.pluginsList.matchedTitle') : t('host.pluginsList.installedWithCount', { count: allItems.length }),
        '',
        listHeaderActions
      );

      const card = doc.createElement('div');
      card.className = 'settings-card-box';
      card.id = 'agy-manage-settings-card';

      if (filtered.length === 0) {
        const empty = doc.createElement('div');
        empty.className = 'ag-sv-empty';
        empty.textContent = queryLower
          ? t('host.pluginsList.emptySearch', { query: state.settingsSearchQuery })
          : t('host.pluginsList.emptyInstalled');
        card.appendChild(empty);
      }

      for (const { plugin: p, matchedFields } of filtered) {
        const item = doc.createElement('div');
        item.className = 'ag-plugin-item';
        item.setAttribute('data-plugin-id', p.id);
        item.setAttribute('data-enabled', p.enabled !== false ? 'true' : 'false');

        const top = doc.createElement('div');
        top.className = 'ag-plugin-top';

        const openDetail = () => {
          state.selectedPluginId = p.id;
          state.detailMoreOpen = false;
          state.detailIntroOpen = false;
          state.detailNativeOpen = false;
          state.pluginAdvancedOpen = false;
          state.detailMenuOpen = false;
          state.focusPluginDiagnostics = null;
          state.manageConfirmUninstallId = null;
          state.managePendingNativeUninstall = null;
          renderSettingsBody();
        };

        const mainArea = doc.createElement('div');
        mainArea.className = 'ag-plugin-main';
        mainArea.setAttribute('tabindex', '0');
        mainArea.setAttribute('role', 'button');
        mainArea.setAttribute('data-plugin-open-detail', p.id);
        mainArea.addEventListener('click', openDetail);
        mainArea.addEventListener('keydown', (ev) => {
          if (ev?.key === 'Enter' || ev?.key === ' ') {
            ev?.preventDefault?.();
            openDetail();
          }
        });

        const info = doc.createElement('div');
        info.className = 'ag-plugin-info';
        const nameSpan = doc.createElement('span');
        nameSpan.className = 'ag-plugin-name';
        nameSpan.textContent = p.displayName || p.id;
        info.appendChild(nameSpan);

        const tLevel = p.trustLevel || (p.id.startsWith('agy-daddy.') ? 'T0' : (p.id.startsWith('community.') ? 'T1' : 'T2'));
        const pUpd = getPluginUpdateInfo(p);
        if (pUpd && (pUpd.status === 'available' || pUpd.status === 'blocked')) {
          const uChip = doc.createElement('span');
          uChip.className = 'ag-chip';
          uChip.setAttribute('data-tone', pUpd.status === 'blocked' ? 'danger' : 'warn');
          uChip.setAttribute('data-plugin-update-chip', p.id);
          uChip.textContent = pUpd.status === 'blocked' ? t('host.updateCenter.blockedChip') : t('host.pluginsList.updatableChip');
          info.appendChild(uChip);
        }
        const issue = getPluginDiagnosticIssue(p);
        if (issue?.isMissingPath) {
          const missChip = doc.createElement('span');
          missChip.className = 'ag-chip';
          missChip.setAttribute('data-tone', 'danger');
          missChip.textContent = issue.statusLabel;
          info.appendChild(missChip);
        } else if (p.enabled !== false && isPluginHubSkipped(p)) {
          const hubChip = doc.createElement('span');
          hubChip.className = 'ag-chip';
          hubChip.setAttribute('data-tone', 'warn');
          hubChip.setAttribute('data-hub-skipped', 'true');
          hubChip.textContent = t('host.pluginsList.hubSkippedChip');
          info.appendChild(hubChip);
        } else if (issue) {
          const warnChip = doc.createElement('span');
          warnChip.className = 'ag-chip';
          warnChip.setAttribute('data-tone', issue.tone);
          warnChip.textContent = issue.statusLabel;
          info.appendChild(warnChip);
        } else if (p.enabled === false && state.proxyFallback?.active && state.proxyFallback?.pluginId === p.id) {
          const fbChip = doc.createElement('span');
          fbChip.className = 'ag-chip';
          fbChip.setAttribute('data-tone', 'warn');
          fbChip.setAttribute('data-proxy-fallback', 'true');
          fbChip.textContent = t('host.pluginsList.proxyFallbackChip', { port: state.proxyFallback.port || 18766 });
          info.appendChild(fbChip);
        }
        mainArea.appendChild(info);

        const meta = doc.createElement('div');
        meta.className = issue?.isMissingPath ? 'ag-plugin-meta ag-plugin-meta-danger' : 'ag-plugin-meta';
        meta.textContent = issue?.isMissingPath
          ? issue.error
          : (isPluginHubSkipped(p)
              ? t('host.pluginsList.hubSkippedReason', { level: tLevel })
              : (p.description || p.id));
        mainArea.appendChild(meta);

        if (matchedFields.length > 0) {
          const matchRow = doc.createElement('div');
          matchRow.className = 'ag-channels-row';
          for (const fName of matchedFields.slice(0, 3)) {
            const chip = doc.createElement('span');
            chip.className = 'ag-chip';
            chip.textContent = t('host.pluginsList.matchedFieldChip', { field: fName });
            matchRow.appendChild(chip);
          }
          mainArea.appendChild(matchRow);
        }
        top.appendChild(mainArea);

        const actions = doc.createElement('div');
        actions.className = 'ag-plugin-actions';
        const isBusy = state.manageBusyId === p.id;
        if (isBusy) {
          const sp = doc.createElement('span');
          sp.className = 'ag-spinner';
          actions.appendChild(sp);
        }

        if (issue?.isMissingPath && hasBridge) {
          if (issue.bestRepair) {
            const repBtn = doc.createElement('button');
            repBtn.type = 'button';
            repBtn.className = 'ag-btn ag-btn-primary';
            repBtn.setAttribute('data-plugin-list-repair', p.id);
            repBtn.setAttribute('title', `${issue.bestRepair.label}: ${issue.bestRepair.target}`);
            repBtn.disabled = Boolean(state.manageBusyId);
            repBtn.textContent = t('host.pluginsList.oneClickRepair');
            repBtn.addEventListener('click', (ev) => {
              ev?.stopPropagation?.();
              repairPluginFromUi(p.id, { mode: 'auto' });
            });
            actions.appendChild(repBtn);
          } else {
            const inspRepBtn = doc.createElement('button');
            inspRepBtn.type = 'button';
            inspRepBtn.className = 'ag-btn';
            inspRepBtn.setAttribute('data-plugin-list-inspect-repair', p.id);
            inspRepBtn.disabled = Boolean(state.manageBusyId);
            inspRepBtn.textContent = t('host.pluginsList.repairPath');
            inspRepBtn.addEventListener('click', (ev) => {
              ev?.stopPropagation?.();
              state.selectedPluginId = p.id;
              state.focusPluginDiagnostics = p.id;
              state.manageConfirmUninstallId = null;
              state.managePendingNativeUninstall = null;
              renderSettingsBody();
            });
            actions.appendChild(inspRepBtn);
          }
          const rmConfirming = state.manageConfirmUninstallId === p.id;
          const rmBtn = doc.createElement('button');
          rmBtn.type = 'button';
          rmBtn.className = 'ag-btn ag-btn-danger';
          rmBtn.setAttribute('data-plugin-list-remove-broken', p.id);
          rmBtn.disabled = Boolean(state.manageBusyId);
          rmBtn.textContent = rmConfirming ? t('host.pluginsList.confirmRemove') : t('host.pluginsList.remove');
          rmBtn.addEventListener('click', (ev) => {
            ev?.stopPropagation?.();
            removeBrokenPluginFromUi(p.id);
          });
          actions.appendChild(rmBtn);
        } else if (issue && hasBridge) {
          const actBtn = doc.createElement('button');
          actBtn.type = 'button';
          actBtn.className = 'ag-btn ag-btn-primary';
          actBtn.setAttribute('data-plugin-list-activate', p.id);
          actBtn.disabled = Boolean(state.manageBusyId);
          actBtn.textContent = issue.circuitOpen ? t('host.pluginsList.resetAndActivate') : t('host.pluginsList.activate');
          actBtn.addEventListener('click', (ev) => {
            ev?.stopPropagation?.();
            activatePluginFromUi(p.id, { resetCircuit: true });
          });
          actions.appendChild(actBtn);
        }

        if (hasBridge && pUpd && (pUpd.status === 'available' || pUpd.status === 'blocked')) {
          const needReview = needsUpdateReview(pUpd) || !isPluginBulkUpdatable(p, pUpd);
          const isUpdatingPlugin = state.manageBusyId === p.id && state.manageBusyAction === 'update';
          const updBtn = doc.createElement('button');
          updBtn.type = 'button';
          updBtn.className = needReview ? 'ag-btn' : 'ag-btn ag-btn-primary';
          updBtn.setAttribute(needReview ? 'data-plugin-review-update' : 'data-plugin-update', p.id);
          updBtn.disabled = Boolean(state.manageBusyId);
          if (isUpdatingPlugin) {
            const sp = doc.createElement('span');
            sp.className = 'ag-spinner';
            updBtn.appendChild(sp);
          }
          const uLbl = doc.createElement('span');
          uLbl.textContent = isUpdatingPlugin ? t('host.market.updating') : (needReview ? t('host.pluginsList.reviewUpdate') : t('host.pluginsList.update'));
          updBtn.appendChild(uLbl);
          updBtn.addEventListener('click', (ev) => {
            ev?.stopPropagation?.();
            if (needReview) {
              openDetail();
              return;
            }
            applyUpdatesFromUi([p.id]);
          });
          actions.appendChild(updBtn);
        }

        const toggleWrap = doc.createElement('label');
        toggleWrap.className = 'ag-toggle-label';
        toggleWrap.setAttribute('title', p.enabled !== false ? t('host.market.disableTitle') : t('host.market.enableTitle'));
        const toggleInput = doc.createElement('input');
        toggleInput.type = 'checkbox';
        toggleInput.checked = p.enabled !== false;
        toggleInput.disabled = Boolean(state.manageBusyId) || !hasBridge;
        toggleInput.setAttribute('data-plugin-toggle', p.id);
        toggleInput.setAttribute('aria-label', t('host.pluginsList.toggleAria', { name: p.displayName || p.id }));
        toggleInput.addEventListener('change', () => {
          togglePluginFromUi(p.id, Boolean(toggleInput.checked));
        });
        toggleWrap.appendChild(toggleInput);
        actions.appendChild(toggleWrap);

        const chevronBtn = doc.createElement('button');
        chevronBtn.type = 'button';
        chevronBtn.className = 'ag-chevron-btn';
        chevronBtn.setAttribute('data-plugin-detail', p.id);
        chevronBtn.setAttribute('title', t('host.pluginsList.openDetailTitle'));
        chevronBtn.setAttribute('aria-label', t('host.pluginsList.openDetailAria', { name: p.displayName || p.id }));
        chevronBtn.appendChild(createIconEl('chevronRight'));
        chevronBtn.addEventListener('click', (ev) => {
          ev?.stopPropagation?.();
          openDetail();
        });
        actions.appendChild(chevronBtn);

        top.appendChild(actions);
        item.appendChild(top);
        card.appendChild(item);
      }
      renderPermissionConfirmBox(installedSection, null, { modes: ['activate', 'toggle', 'repair'] });
      installedSection.appendChild(card);
      body.appendChild(installedSection);
    }

    function renderPluginDetailView(body, pluginId, opts = {}) {
      const hasBridge = hasBridgeAvailable();
      const allItems = getCombinedPlugins();
      const p = allItems.find((x) => x.id === pluginId) || {
        id: pluginId,
        displayName: pluginId,
        description: '',
        version: '1.0.0',
        trustLevel: pluginId.startsWith('agy-daddy.') ? 'T0' : (pluginId.startsWith('community.') ? 'T1' : 'T2'),
        enabled: true,
        active: state.pluginInstances.has(pluginId),
        hasNative: false,
        hasRollback: false,
        permissions: [],
        settingsSchema: state.pluginMeta.get(pluginId)?.settingsSchema || null,
        settingsValues: getPluginSettings(pluginId),
        commands: state.pluginMeta.get(pluginId)?.commands || [],
        topbarUnits: state.pluginMeta.get(pluginId)?.topbarUnits || [],
        hasTopbarUnits: Array.from(state.units.values()).some((u) => u.pluginId === pluginId),
        sourceKind: 'memory'
      };

      const issue = getPluginDiagnosticIssue(p);
      const tLevel = p.trustLevel || 'T2';
      const pUpd = getPluginUpdateInfo(p);
      const metric = getMetric(p.id);
      const crashes = Math.max(metric.crashes, Number(p.health?.crashesInWindow || 0));

      const hasUserFilesPerm = Array.isArray(p.permissions) && p.permissions.includes('fs:user-files');
      const canManageFsGrants = Boolean(hasBridge && tLevel !== 'T0' && hasUserFilesPerm);

      const buildWorkspaceGrantEntries = () => {
        const approvedReadPaths = Array.isArray(p.approvedReadPaths) ? p.approvedReadPaths : [];
        const approvedWritePaths = Array.isArray(p.approvedWritePaths) ? p.approvedWritePaths : [];
        const knownRoots = Array.isArray(state.knownWorkspaceRoots) ? state.knownWorkspaceRoots : [];
        const normKey = (x) => String(x || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
        const extractProjectName = (rawPath) => {
          const clean = String(rawPath || '').replace(/[\\/]+$/, '');
          const parts = clean.split(/[\\/]/).filter(Boolean);
          return parts.length > 0 ? parts[parts.length - 1] : clean || rawPath;
        };
        const map = new Map();
        for (const wp of approvedWritePaths) {
          const k = normKey(wp);
          if (!k || map.has(k)) continue;
          map.set(k, { path: wp, name: extractProjectName(wp), level: 'read-write' });
        }
        for (const rp of approvedReadPaths) {
          const k = normKey(rp);
          if (!k || map.has(k)) continue;
          map.set(k, { path: rp, name: extractProjectName(rp), level: 'read-only' });
        }
        for (const kr of knownRoots) {
          const k = normKey(kr);
          if (!k || map.has(k)) continue;
          map.set(k, { path: kr, name: extractProjectName(kr), level: 'none' });
        }
        const rank = { 'read-write': 0, 'read-only': 1, none: 2 };
        return Array.from(map.values()).sort((a, b) => rank[a.level] - rank[b.level]);
      };

      const buildFsGrantHelpers = () => {
        const isGrantBusy = Boolean(state.manageBusyId) || Boolean(state.fsGrantBusyKey) || state.fsGrantBrowsingId === p.id;
        const updateLocalGrantPaths = (nextWritePaths, nextKnownRoots, nextReadPaths = null, nextAutoGrant = undefined) => {
          const cleanWritePaths = Array.isArray(nextWritePaths) ? [...nextWritePaths] : [];
          const cleanReadPaths = Array.isArray(nextReadPaths)
            ? [...nextReadPaths]
            : (Array.isArray(p.approvedReadPaths) ? [...p.approvedReadPaths] : []);
          const cleanAuto = nextAutoGrant !== undefined ? Boolean(nextAutoGrant) : Boolean(p.autoGrantNewWorkspaces);
          upsertPluginMeta({
            id: p.id,
            approvedReadPaths: cleanReadPaths,
            approvedWritePaths: cleanWritePaths,
            autoGrantNewWorkspaces: cleanAuto
          });
          if (Array.isArray(state.managePlugins)) {
            state.managePlugins = state.managePlugins.map((mp) => (
              mp?.id === p.id
                ? {
                    ...mp,
                    approvedReadPaths: cleanReadPaths,
                    approvedWritePaths: cleanWritePaths,
                    autoGrantNewWorkspaces: cleanAuto,
                    isolationReport: mp.isolationReport && typeof mp.isolationReport === 'object'
                      ? { ...mp.isolationReport, approvedReadPaths: cleanReadPaths, approvedWritePaths: cleanWritePaths, autoGrantNewWorkspaces: cleanAuto }
                      : mp.isolationReport
                  }
                : mp
            ));
          }
          if (Array.isArray(nextKnownRoots)) {
            state.knownWorkspaceRoots = nextKnownRoots.filter((r) => typeof r === 'string' && r.trim());
          }
          if (win?.__AGYPluginPermissionsCache instanceof Map) {
            const cached = win.__AGYPluginPermissionsCache.get(p.id);
            if (cached) {
              win.__AGYPluginPermissionsCache.set(p.id, {
                ...cached,
                approvedReadPaths: cleanReadPaths,
                approvedWritePaths: cleanWritePaths,
                autoGrantNewWorkspaces: cleanAuto,
                isolationReport: cached.isolationReport && typeof cached.isolationReport === 'object'
                  ? { ...cached.isolationReport, approvedReadPaths: cleanReadPaths, approvedWritePaths: cleanWritePaths, autoGrantNewWorkspaces: cleanAuto }
                  : cached.isolationReport
              });
              if (typeof win.__AGYPluginPermissionsOnUpdate === 'function') {
                win.__AGYPluginPermissionsOnUpdate();
              }
            }
          }
        };

        const submitFsGrantAdd = (rawTargetPath, access = 'write') => {
          const targetPath = String(rawTargetPath || '').trim();
          if (!targetPath) {
            state.fsGrantErrors.set(p.id, t('host.fsGrants.errEmpty'));
            renderSettingsBody();
            return;
          }
          state.fsGrantErrors.delete(p.id);
          state.fsGrantBusyKey = `${p.id}:add`;
          renderSettingsBody();
          void (async () => {
            try {
              const res = await hostBridgePost('/host/plugins/fs-grants', {
                pluginId: p.id,
                action: 'add',
                access,
                path: targetPath,
                confirm: true
              });
              if (res && res.ok) {
                state.fsGrantDrafts.set(p.id, '');
                updateLocalGrantPaths(res.writePaths ?? res.paths, res.knownWorkspaceRoots, res.readPaths ?? null, res.autoGrantNewWorkspaces);
                state.manageToast = {
                  tone: 'info',
                  spinning: false,
                  text: res.reloaded
                    ? t('host.fsGrants.addedReloadedToast', { path: targetPath })
                    : t('host.fsGrants.addedToast', { path: targetPath })
                };
              } else {
                const errMsg = res?.error === 'FORBIDDEN_WRITE_PATH'
                  ? t('host.fsGrants.errForbidden')
                  : t('host.fsGrants.errFailed', { error: res?.error || 'UNKNOWN_ERROR' });
                state.fsGrantErrors.set(p.id, errMsg);
              }
            } catch (err) {
              state.fsGrantErrors.set(p.id, t('host.fsGrants.errFailed', { error: err?.message || String(err) }));
            } finally {
              state.fsGrantBusyKey = null;
              if (!state.disposed) renderSettingsBody();
            }
          })();
        };

        const submitFsGrantSetLevel = (targetPath, nextLevel) => {
          state.fsGrantErrors.delete(p.id);
          state.fsGrantBusyKey = `${p.id}:level:${targetPath}`;
          renderSettingsBody();
          void (async () => {
            try {
              const res = await hostBridgePost('/host/plugins/fs-grants', {
                pluginId: p.id,
                action: 'set-level',
                path: targetPath,
                level: nextLevel,
                confirm: true
              });
              if (res && res.ok) {
                updateLocalGrantPaths(res.writePaths ?? res.paths, res.knownWorkspaceRoots, res.readPaths ?? null, res.autoGrantNewWorkspaces);
                const toastKey = nextLevel === 'none'
                  ? (res.reloaded ? 'host.fsGrants.removedReloadedToast' : 'host.fsGrants.removedToast')
                  : (nextLevel === 'read-only' ? 'host.fsGrants.levelReadOnlyToast' : (res.reloaded ? 'host.fsGrants.addedReloadedToast' : 'host.fsGrants.addedToast'));
                state.manageToast = {
                  tone: 'info',
                  spinning: false,
                  text: t(toastKey, { path: targetPath })
                };
              } else {
                const errMsg = res?.error === 'FORBIDDEN_WRITE_PATH'
                  ? t('host.fsGrants.errForbidden')
                  : t('host.fsGrants.errFailed', { error: res?.error || 'UNKNOWN_ERROR' });
                state.fsGrantErrors.set(p.id, errMsg);
              }
            } catch (err) {
              state.fsGrantErrors.set(p.id, t('host.fsGrants.errFailed', { error: err?.message || String(err) }));
            } finally {
              state.fsGrantBusyKey = null;
              if (!state.disposed) renderSettingsBody();
            }
          })();
        };

        const submitFsGrantAllKnown = () => {
          state.fsGrantErrors.delete(p.id);
          state.fsGrantBusyKey = `${p.id}:grant-all`;
          renderSettingsBody();
          void (async () => {
            try {
              const res = await hostBridgePost('/host/plugins/fs-grants', {
                pluginId: p.id,
                action: 'grant-all-known',
                confirm: true
              });
              if (res && res.ok) {
                updateLocalGrantPaths(res.writePaths ?? res.paths, res.knownWorkspaceRoots, res.readPaths ?? null, res.autoGrantNewWorkspaces);
                state.manageToast = {
                  tone: 'info',
                  spinning: false,
                  text: t('host.fsGrants.grantAllToast', { count: (res.writePaths || res.paths || []).length })
                };
              } else {
                state.fsGrantErrors.set(p.id, t('host.fsGrants.errFailed', { error: res?.error || 'UNKNOWN_ERROR' }));
              }
            } catch (err) {
              state.fsGrantErrors.set(p.id, t('host.fsGrants.errFailed', { error: err?.message || String(err) }));
            } finally {
              state.fsGrantBusyKey = null;
              if (!state.disposed) renderSettingsBody();
            }
          })();
        };

        const submitFsGrantAutoPolicy = (enabled) => {
          state.fsGrantErrors.delete(p.id);
          state.fsGrantBusyKey = `${p.id}:policy`;
          renderSettingsBody();
          void (async () => {
            try {
              const res = await hostBridgePost('/host/plugins/fs-grants', {
                pluginId: p.id,
                action: 'set-policy',
                autoGrantNewWorkspaces: Boolean(enabled),
                confirm: true
              });
              if (res && res.ok) {
                updateLocalGrantPaths(res.writePaths ?? res.paths, res.knownWorkspaceRoots, res.readPaths ?? null, res.autoGrantNewWorkspaces);
                state.manageToast = {
                  tone: 'info',
                  spinning: false,
                  text: res.autoGrantNewWorkspaces
                    ? t('host.fsGrants.autoGrantEnabledToast')
                    : t('host.fsGrants.autoGrantDisabledToast')
                };
              } else {
                state.fsGrantErrors.set(p.id, t('host.fsGrants.errFailed', { error: res?.error || 'UNKNOWN_ERROR' }));
              }
            } catch (err) {
              state.fsGrantErrors.set(p.id, t('host.fsGrants.errFailed', { error: err?.message || String(err) }));
            } finally {
              state.fsGrantBusyKey = null;
              if (!state.disposed) renderSettingsBody();
            }
          })();
        };

        const createAutoGrantRow = () => {
          const row = doc.createElement('div');
          row.className = 'settings-pref-row ag-fs-grants-policy-row';
          const info = doc.createElement('div');
          info.className = 'ag-sv-row-info';
          const titleEl = doc.createElement('span');
          titleEl.className = 'ag-sv-row-title';
          titleEl.textContent = t('host.fsGrants.autoGrantTitle');
          const descEl = doc.createElement('span');
          descEl.className = 'ag-sv-row-desc';
          descEl.textContent = t('host.fsGrants.autoGrantDesc');
          info.appendChild(titleEl);
          info.appendChild(descEl);

          const wrap = doc.createElement('label');
          wrap.className = 'ag-toggle-label';
          const chk = doc.createElement('input');
          chk.type = 'checkbox';
          chk.id = 'agy-fs-grant-auto-toggle';
          chk.checked = Boolean(p.autoGrantNewWorkspaces);
          chk.disabled = isGrantBusy;
          chk.setAttribute('aria-label', t('host.fsGrants.autoGrantTitle'));
          chk.addEventListener('change', () => {
            if (chk.disabled) return;
            submitFsGrantAutoPolicy(Boolean(chk.checked));
          });
          wrap.appendChild(chk);
          row.appendChild(info);
          row.appendChild(wrap);
          return row;
        };

        const createGrantAllButton = (allEntries) => {
          const ungrantedKnownCount = allEntries.filter((e) => e.level !== 'read-write').length;
          const isGrantingAll = state.fsGrantBusyKey === `${p.id}:grant-all`;
          const btn = doc.createElement('button');
          btn.type = 'button';
          btn.id = 'agy-fs-grant-all-btn';
          btn.className = 'ag-btn';
          btn.disabled = isGrantBusy || allEntries.length === 0 || ungrantedKnownCount === 0;
          if (isGrantingAll) {
            const sp = doc.createElement('span');
            sp.className = 'ag-spinner';
            btn.appendChild(sp);
          }
          const lbl = doc.createElement('span');
          lbl.textContent = isGrantingAll
            ? t('host.fsGrants.grantingAllBtn')
            : t('host.fsGrants.grantAllBtn');
          btn.appendChild(lbl);
          btn.addEventListener('click', () => {
            if (btn.disabled) return;
            submitFsGrantAllKnown();
          });
          return btn;
        };

        const createWorkspaceGrantRow = (entry) => {
          const grantPath = entry.path;
          const itemRow = doc.createElement('div');
          itemRow.className = 'ag-fs-grants-item ag-fs-ws-row';
          itemRow.setAttribute('data-fs-ws-row', grantPath);
          itemRow.setAttribute('data-fs-grant-level', entry.level);
          if (entry.level !== 'none') {
            itemRow.setAttribute('data-fs-grant-item', grantPath);
          }

          const metaCol = doc.createElement('div');
          metaCol.className = 'ag-fs-ws-meta';

          const nameLine = doc.createElement('div');
          nameLine.className = 'ag-fs-ws-name-line';
          const nameEl = doc.createElement('span');
          nameEl.className = 'ag-fs-ws-name';
          nameEl.textContent = entry.name;
          nameEl.setAttribute('title', entry.name);
          nameLine.appendChild(nameEl);

          const lvlBadge = doc.createElement('span');
          lvlBadge.className = `ag-fs-grant-badge ag-fs-grant-badge-${entry.level === 'read-write' ? 'rw' : (entry.level === 'read-only' ? 'ro' : 'none')}`;
          lvlBadge.setAttribute('data-fs-ws-badge', entry.level);
          lvlBadge.textContent = entry.level === 'read-write'
            ? t('host.fsGrants.badgeReadWrite')
            : (entry.level === 'read-only' ? t('host.fsGrants.badgeReadOnly') : t('host.fsGrants.badgeNone'));
          nameLine.appendChild(lvlBadge);
          metaCol.appendChild(nameLine);

          const pathText = doc.createElement('code');
          pathText.className = 'ag-fs-grants-path ag-fs-ws-path';
          pathText.textContent = grantPath;
          pathText.setAttribute('title', grantPath);
          metaCol.appendChild(pathText);
          itemRow.appendChild(metaCol);

          const rowBusy = state.fsGrantBusyKey === `${p.id}:level:${grantPath}` || state.fsGrantBusyKey === `${p.id}:remove:${grantPath}`;
          const seg = doc.createElement('div');
          seg.className = 'ag-fs-ws-seg';
          seg.setAttribute('role', 'radiogroup');
          seg.setAttribute('aria-label', `${entry.name} ${t('host.fsGrants.sectionTitle')}`);

          const levelSpecs = [
            { level: 'none', label: t('host.fsGrants.badgeNone') },
            { level: 'read-only', label: t('host.fsGrants.badgeReadOnly') },
            { level: 'read-write', label: t('host.fsGrants.badgeReadWrite') }
          ];
          for (const spec of levelSpecs) {
            const active = entry.level === spec.level;
            const segBtn = doc.createElement('button');
            segBtn.type = 'button';
            segBtn.className = `ag-fs-ws-seg-btn${active ? ' ag-fs-ws-seg-btn-active' : ''}`;
            segBtn.setAttribute('role', 'radio');
            segBtn.setAttribute('aria-checked', active ? 'true' : 'false');
            segBtn.setAttribute('data-fs-ws-set-level', spec.level);
            segBtn.setAttribute('data-fs-ws-target', grantPath);
            if (spec.level === 'none' && entry.level !== 'none') {
              segBtn.setAttribute('data-fs-grant-remove', grantPath);
            }
            if (spec.level === 'read-write' && entry.level === 'none') {
              segBtn.setAttribute('data-fs-grant-quick-add', grantPath);
            }
            segBtn.disabled = isGrantBusy || active;
            segBtn.textContent = rowBusy && !active ? '…' : spec.label;
            segBtn.addEventListener('click', () => {
              if (segBtn.disabled) return;
              submitFsGrantSetLevel(grantPath, spec.level);
            });
            seg.appendChild(segBtn);
          }
          itemRow.appendChild(seg);
          return itemRow;
        };

        const createAddPathRow = () => {
          const addRow = doc.createElement('div');
          addRow.className = 'settings-pref-row ag-fs-grants-add-row';

          const pathInput = doc.createElement('input');
          pathInput.type = 'text';
          pathInput.id = 'agy-fs-grant-path-input';
          pathInput.className = 'settings-input ag-fs-grants-input';
          pathInput.placeholder = t('host.fsGrants.placeholder');
          pathInput.value = state.fsGrantDrafts.get(p.id) || '';
          pathInput.disabled = isGrantBusy;
          pathInput.addEventListener('input', () => {
            state.fsGrantDrafts.set(p.id, pathInput.value);
            if (state.fsGrantErrors.has(p.id)) {
              state.fsGrantErrors.delete(p.id);
            }
          });
          pathInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !isGrantBusy) {
              e.preventDefault();
              submitFsGrantAdd(pathInput.value);
            }
          });
          addRow.appendChild(pathInput);

          const isBrowsingGrant = state.fsGrantBrowsingId === p.id;
          const browseGrantBtn = doc.createElement('button');
          browseGrantBtn.type = 'button';
          browseGrantBtn.id = 'agy-fs-grant-browse-btn';
          browseGrantBtn.className = 'ag-btn ag-install-browse-btn';
          browseGrantBtn.setAttribute('title', t('host.fsGrants.browseTip'));
          browseGrantBtn.setAttribute('aria-label', t('host.fsGrants.browseTip'));
          browseGrantBtn.disabled = isGrantBusy;
          if (isBrowsingGrant) {
            const sp = doc.createElement('span');
            sp.className = 'ag-spinner';
            browseGrantBtn.appendChild(sp);
          } else {
            browseGrantBtn.appendChild(createIconEl('folder'));
          }
          const browseGrantLbl = doc.createElement('span');
          browseGrantLbl.textContent = isBrowsingGrant ? t('host.installBar.browsing') : t('host.installBar.browse');
          browseGrantBtn.appendChild(browseGrantLbl);
          browseGrantBtn.addEventListener('click', () => {
            if (browseGrantBtn.disabled || state.fsGrantBrowsingId) return;
            const currentDraft = String(pathInput.value || state.fsGrantDrafts.get(p.id) || '').trim();
            state.fsGrantDrafts.set(p.id, pathInput.value);
            state.fsGrantBrowsingId = p.id;
            renderSettingsBody();
            void (async () => {
              try {
                const res = await hostBridgePost('/host/plugins/browse', {
                  prompt: t('host.fsGrants.browsePrompt'),
                  defaultPath: currentDraft
                });
                if (res && res.ok && !res.cancelled && typeof res.path === 'string' && res.path.trim()) {
                  state.fsGrantDrafts.set(p.id, res.path.trim());
                  state.fsGrantErrors.delete(p.id);
                } else if (res && res.ok === false && res.error) {
                  state.fsGrantErrors.set(p.id, t('host.installBar.browseFailed', { error: res.error }));
                }
              } catch (err) {
                state.fsGrantErrors.set(p.id, t('host.installBar.browseFailed', { error: err?.message || String(err) }));
              } finally {
                state.fsGrantBrowsingId = null;
                if (!state.disposed) renderSettingsBody();
              }
            })();
          });
          addRow.appendChild(browseGrantBtn);

          const isAddingGrant = state.fsGrantBusyKey === `${p.id}:add`;
          const addGrantBtn = doc.createElement('button');
          addGrantBtn.type = 'button';
          addGrantBtn.id = 'agy-fs-grant-add-btn';
          addGrantBtn.className = 'ag-btn ag-btn-primary';
          addGrantBtn.disabled = isGrantBusy;
          if (isAddingGrant) {
            const sp = doc.createElement('span');
            sp.className = 'ag-spinner';
            addGrantBtn.appendChild(sp);
          }
          const addGrantLbl = doc.createElement('span');
          addGrantLbl.textContent = isAddingGrant ? t('host.fsGrants.addingBtn') : t('host.fsGrants.addBtn');
          addGrantBtn.appendChild(addGrantLbl);
          addGrantBtn.addEventListener('click', () => {
            if (addGrantBtn.disabled) return;
            submitFsGrantAdd(pathInput.value);
          });
          addRow.appendChild(addGrantBtn);
          return addRow;
        };

        return {
          createAutoGrantRow,
          createGrantAllButton,
          createWorkspaceGrantRow,
          createAddPathRow
        };
      };

      // 子视图：全部工作区读写授权列表页
      if (canManageFsGrants && state.fsGrantsAllViewPluginId === p.id) {
        const allEntries = buildWorkspaceGrantEntries();
        const helpers = buildFsGrantHelpers();
        const allView = doc.createElement('div');
        allView.id = 'agy-fs-grants-all-view';
        allView.className = 'ag-fs-grants-all-view';

        const allCrumb = doc.createElement('div');
        allCrumb.className = 'ag-sv-breadcrumb';
        const backToDetailBtn = doc.createElement('button');
        backToDetailBtn.type = 'button';
        backToDetailBtn.id = 'agy-fs-grants-all-back-btn';
        backToDetailBtn.className = 'ag-btn ag-btn-ghost';
        backToDetailBtn.appendChild(createIconEl('chevronLeft'));
        const backToDetailLbl = doc.createElement('span');
        backToDetailLbl.textContent = t('host.fsGrants.backToPlugin', { name: p.displayName || p.id });
        backToDetailBtn.appendChild(backToDetailLbl);
        backToDetailBtn.addEventListener('click', () => {
          state.fsGrantsAllViewPluginId = null;
          renderSettingsBody();
        });
        allCrumb.appendChild(backToDetailBtn);

        const allCrumbRight = doc.createElement('div');
        allCrumbRight.className = 'ag-sv-detail-toolbar';
        allCrumbRight.appendChild(helpers.createGrantAllButton(allEntries));
        allCrumb.appendChild(allCrumbRight);
        allView.appendChild(allCrumb);

        if (state.manageToast) {
          const toastEl = doc.createElement('div');
          toastEl.className = `ag-inline-toast ag-inline-toast-${state.manageToast.tone || 'info'}`;
          toastEl.textContent = state.manageToast.text || '';
          allView.appendChild(toastEl);
        }

        const headerSection = createSectionBlock(t('host.fsGrants.allWorkspacesTitle', { count: allEntries.length }));
        const policyCard = doc.createElement('div');
        policyCard.className = 'settings-card-box ag-fs-grants-card';
        policyCard.appendChild(helpers.createAutoGrantRow());
        policyCard.appendChild(helpers.createAddPathRow());
        const grantErr = state.fsGrantErrors.get(p.id);
        if (grantErr) {
          const errEl = doc.createElement('div');
          errEl.className = 'ag-fs-grants-error';
          errEl.id = 'agy-fs-grant-error';
          errEl.setAttribute('role', 'alert');
          errEl.textContent = grantErr;
          policyCard.appendChild(errEl);
        }
        headerSection.appendChild(policyCard);
        allView.appendChild(headerSection);

        const allListCard = doc.createElement('div');
        allListCard.className = 'settings-card-box ag-fs-grants-card';
        const allListWrap = doc.createElement('div');
        allListWrap.className = 'ag-fs-grants-list ag-fs-grants-all-list';
        allListWrap.id = 'agy-fs-grants-all-list';
        if (allEntries.length === 0) {
          const emptyEl = doc.createElement('div');
          emptyEl.className = 'ag-sv-row-desc ag-fs-grants-empty';
          emptyEl.id = 'agy-fs-grant-empty';
          emptyEl.textContent = t('host.fsGrants.empty');
          allListWrap.appendChild(emptyEl);
        } else {
          for (const entry of allEntries) {
            allListWrap.appendChild(helpers.createWorkspaceGrantRow(entry));
          }
        }
        allListCard.appendChild(allListWrap);
        allView.appendChild(allListCard);

        body.appendChild(allView);
        return;
      }

      // 1. 详情页头部：吸顶返回栏 + 主开关 + ⋯ 更多菜单
      const crumb = doc.createElement('div');
      crumb.className = 'ag-sv-breadcrumb';
      const backBtn = doc.createElement('button');
      backBtn.type = 'button';
      backBtn.id = 'agy-detail-back-btn';
      backBtn.className = 'ag-btn ag-btn-ghost';
      backBtn.appendChild(createIconEl('chevronLeft'));
      const backLbl = doc.createElement('span');
      backLbl.textContent = t('host.common.backPlugins');
      backBtn.appendChild(backLbl);
      backBtn.addEventListener('click', () => {
        state.selectedPluginId = null;
        state.fsGrantsAllViewPluginId = null;
        state.detailMoreOpen = false;
        state.detailIntroOpen = false;
        state.detailNativeOpen = false;
        state.pluginAdvancedOpen = false;
        state.detailMenuOpen = false;
        state.focusPluginDiagnostics = null;
        state.manageConfirmUninstallId = null;
        state.managePendingNativeUninstall = null;
        state.openComboboxKey = null;
        state.commandEdits.clear();
        renderSettingsBody();
      });
      crumb.appendChild(backBtn);

      const crumbRight = doc.createElement('div');
      crumbRight.className = 'ag-sv-detail-toolbar ag-more-menu-wrap';

      const toggleWrap = doc.createElement('label');
      toggleWrap.className = 'ag-toggle-label';
      toggleWrap.setAttribute('title', p.enabled !== false ? t('host.market.disableTitle') : t('host.market.enableTitle'));
      const toggleInput = doc.createElement('input');
      toggleInput.type = 'checkbox';
      toggleInput.checked = p.enabled !== false;
      toggleInput.disabled = Boolean(state.manageBusyId) || !hasBridge;
      toggleInput.setAttribute('data-plugin-toggle', p.id);
      toggleInput.setAttribute('aria-label', t('host.pluginsList.toggleAria', { name: p.displayName || p.id }));
      toggleInput.addEventListener('change', () => {
        togglePluginFromUi(p.id, Boolean(toggleInput.checked));
      });
      toggleWrap.appendChild(toggleInput);
      crumbRight.appendChild(toggleWrap);

      if (hasBridge) {
        const moreBtn = doc.createElement('button');
        moreBtn.type = 'button';
        moreBtn.id = 'agy-detail-more-menu-btn';
        moreBtn.className = 'ag-btn';
        moreBtn.setAttribute('aria-expanded', state.detailMenuOpen ? 'true' : 'false');
        moreBtn.setAttribute('aria-label', t('host.common.more'));
        moreBtn.textContent = '⋯';
        moreBtn.addEventListener('click', (ev) => {
          ev?.stopPropagation?.();
          state.detailMenuOpen = !state.detailMenuOpen;
          renderSettingsBody();
        });
        crumbRight.appendChild(moreBtn);

        if (state.detailMenuOpen) {
          const menu = doc.createElement('div');
          menu.id = 'agy-detail-more-menu';
          menu.className = 'ag-more-menu';

          const reloadItem = doc.createElement('button');
          reloadItem.type = 'button';
          reloadItem.className = 'ag-more-menu-item';
          reloadItem.setAttribute('data-plugin-reload', p.id);
          reloadItem.disabled = Boolean(state.manageBusyId) || p.enabled === false;
          reloadItem.textContent = t('host.detail.reload');
          reloadItem.addEventListener('click', () => {
            state.detailMenuOpen = false;
            state.manageConfirmUninstallId = null;
            state.managePendingNativeUninstall = null;
            const initialLabel = getPluginDisplayName(p.id, p.displayName);
            void runManageAction(p.id, t('host.detail.reloading', { id: initialLabel }), async () => {
              const res = await hostBridgePost('/host/reload', { pluginId: p.id });
              applyManagePayload(res);
              const pluginLabel = getPluginDisplayName(p.id, initialLabel);
              state.manageToast = { tone: 'info', spinning: false, text: t('host.detail.reloaded', { id: pluginLabel }) };
            });
          });
          menu.appendChild(reloadItem);

          const chkItem = doc.createElement('button');
          chkItem.type = 'button';
          chkItem.className = 'ag-more-menu-item';
          chkItem.setAttribute('data-plugin-check-update', p.id);
          chkItem.disabled = Boolean(state.manageBusyId);
          chkItem.textContent = t('host.common.checkUpdates');
          chkItem.addEventListener('click', () => {
            state.detailMenuOpen = false;
            checkUpdatesFromUi([p.id], `__check_${p.id}__`);
          });
          menu.appendChild(chkItem);

          if (p.sourceKind !== 'memory') {
            const pinItem = doc.createElement('button');
            pinItem.type = 'button';
            pinItem.className = 'ag-more-menu-item';
            pinItem.textContent = p.pinned ? t('host.detail.unpinVersionShort') : t('host.detail.pinVersionShort');
            pinItem.addEventListener('click', () => {
              state.detailMenuOpen = false;
              togglePluginPinFromUi(p.id, !p.pinned);
            });
            menu.appendChild(pinItem);
          }

          if (p.hasRollback) {
            const rbItem = doc.createElement('button');
            rbItem.type = 'button';
            rbItem.className = 'ag-more-menu-item';
            rbItem.setAttribute('data-plugin-rollback', p.id);
            rbItem.disabled = Boolean(state.manageBusyId);
            rbItem.textContent = t('host.detail.rollback');
            rbItem.addEventListener('click', () => {
              state.detailMenuOpen = false;
              state.manageConfirmUninstallId = null;
              state.managePendingNativeUninstall = null;
              rollbackUpdateFromUi(p.id);
            });
            menu.appendChild(rbItem);
          }

          if (p.sourceKind !== 'memory') {
            const confirming = !p.hasNative && state.manageConfirmUninstallId === p.id;
            const unItem = doc.createElement('button');
            unItem.type = 'button';
            unItem.className = 'ag-more-menu-item ag-more-menu-danger';
            unItem.setAttribute('data-plugin-uninstall', p.id);
            unItem.disabled = Boolean(state.manageBusyId);
            unItem.textContent = confirming ? t('host.market.confirmUninstall') : t('host.market.uninstall');
            unItem.addEventListener('click', () => {
              if (p.hasNative) {
                state.detailMenuOpen = false;
                state.manageConfirmUninstallId = null;
                state.managePendingNativeUninstall = {
                  pluginId: p.id,
                  displayName: p.displayName || p.id,
                  nativeInfo: p.nativeInfo || null
                };
                state.manageToast = {
                  tone: 'warn',
                  spinning: false,
                  text: t('host.market.nativeUninstallToast', { name: p.displayName || p.id })
                };
                renderSettingsBody();
                return;
              }
              const pluginLabel = getPluginDisplayName(p.id, p.displayName);
              if (!confirming) {
                state.manageConfirmUninstallId = p.id;
                state.manageToast = { tone: 'warn', spinning: false, text: t('host.market.confirmUninstallToast', { id: pluginLabel }) };
                renderSettingsBody();
                return;
              }
              state.detailMenuOpen = false;
              state.manageConfirmUninstallId = null;
              state.managePendingNativeUninstall = null;
              void runManageAction(p.id, t('host.market.uninstalling', { id: pluginLabel }), async () => {
                const res = await hostBridgePost('/host/plugins/uninstall', { pluginId: p.id });
                if (res?.needsNativeUninstallConfirm) {
                  state.managePendingNativeUninstall = {
                    pluginId: p.id,
                    displayName: p.displayName || p.id,
                    nativeInfo: res.nativeInfo || p.nativeInfo || null
                  };
                  state.manageToast = { tone: 'warn', spinning: false, text: res.error || t('host.market.confirmNativeDeleteToast') };
                  return;
                }
                if (res?.ok !== false && !state.pluginInstances.has(p.id)) {
                  state.pluginMeta.delete(p.id);
                }
                applyManagePayload(res);
                state.selectedPluginId = null;
                applyUninstallSuccessToast(p.id, res, pluginLabel);
              });
            });
            menu.appendChild(unItem);
          }

          crumbRight.appendChild(menu);
        }
      }
      crumb.appendChild(crumbRight);
      if (typeof opts.mountStickyBreadcrumb === 'function') {
        opts.mountStickyBreadcrumb(crumb);
      } else {
        body.appendChild(crumb);
      }

      const heroWrap = doc.createElement('div');
      heroWrap.className = 'ag-sv-detail-hero';
      heroWrap.id = 'agy-plugin-detail-header';
      heroWrap.setAttribute('data-detail-plugin-id', p.id);

      const identity = doc.createElement('div');
      identity.className = 'ag-sv-detail-identity';
      const titleEl = doc.createElement('h1');
      titleEl.className = 'ag-sv-detail-title';
      titleEl.textContent = p.displayName || p.id;
      identity.appendChild(titleEl);

      const detailIntroText = String(p.detailDescription || '').trim();
      if (p.description || detailIntroText) {
        const subRow = doc.createElement('div');
        subRow.className = 'ag-sv-detail-subtitle-row';
        if (p.description) {
          const descEl = doc.createElement('span');
          descEl.className = 'ag-plugin-meta';
          descEl.textContent = p.description;
          subRow.appendChild(descEl);
        }
        if (detailIntroText && detailIntroText !== p.description) {
          const infoWrap = doc.createElement('span');
          infoWrap.className = 'ag-detail-info-wrap';

          const infoBtn = doc.createElement('button');
          infoBtn.type = 'button';
          infoBtn.id = 'agy-plugin-detail-info-btn';
          infoBtn.className = 'ag-detail-info-trigger';
          infoBtn.setAttribute('data-detail-info-toggle', p.id);
          infoBtn.setAttribute('aria-expanded', state.detailIntroOpen ? 'true' : 'false');
          infoBtn.setAttribute('title', detailIntroText);
          infoBtn.textContent = state.detailIntroOpen ? t('host.detail.introCollapse') : t('host.detail.introMore');
          infoBtn.addEventListener('click', () => {
            state.detailIntroOpen = !state.detailIntroOpen;
            renderSettingsBody();
          });
          infoWrap.appendChild(infoBtn);

          if (!state.detailIntroOpen) {
            const hoverTip = doc.createElement('div');
            hoverTip.className = 'ag-detail-info-tooltip';
            hoverTip.setAttribute('role', 'tooltip');
            hoverTip.textContent = detailIntroText;
            infoWrap.appendChild(hoverTip);
          }
          subRow.appendChild(infoWrap);
        }
        identity.appendChild(subRow);
        if (detailIntroText && detailIntroText !== p.description && state.detailIntroOpen) {
          const introCard = doc.createElement('div');
          introCard.id = 'agy-plugin-detail-intro-card';
          introCard.className = 'ag-detail-info-card';
          introCard.textContent = detailIntroText;
          identity.appendChild(introCard);
        }
      }
      if (isPluginHubSkipped(p)) {
        const skipNoticeEl = doc.createElement('div');
        skipNoticeEl.className = 'ag-sv-row-desc';
        skipNoticeEl.setAttribute('data-hub-skipped-reason', p.id);
        skipNoticeEl.textContent = t('host.pluginsList.hubSkippedReason', { level: tLevel });
        identity.appendChild(skipNoticeEl);
      }
      heroWrap.appendChild(identity);
      body.appendChild(heroWrap);

      renderPermissionConfirmBox(body, null, { pluginId: p.id, modes: ['activate', 'toggle', 'repair'] });
      renderNativeUninstallConfirmBox(body, {
        pluginId: p.id,
        fallbackNativeInfo: p.nativeInfo || null,
        onAfterUninstall: () => {
          state.selectedPluginId = null;
        }
      });

      // 2. 条件异常提示（仅异常或聚焦诊断时显示，正常态 0 像素）
      const diagFocused = state.focusPluginDiagnostics === p.id;
      if (issue || diagFocused) {
        const diagSection = createSectionBlock(t('host.detail.diagSectionTitle'));
        diagSection.id = 'agy-plugin-diagnostics-section';
        const diagCard = doc.createElement('div');
        diagCard.id = 'agy-plugin-diagnostics-card';
        diagCard.className = 'settings-card-box';
        diagCard.setAttribute('data-diag-status', issue ? issue.tone : 'ok');
        diagCard.setAttribute('data-diag-focused', diagFocused ? 'true' : 'false');

        const diagStatusRow = doc.createElement('div');
        diagStatusRow.className = 'settings-pref-row';
        const diagStatusInfo = doc.createElement('div');
        diagStatusInfo.className = 'ag-sv-row-info';
        const diagStatusTitle = doc.createElement('span');
        diagStatusTitle.className = 'ag-sv-row-title';
        diagStatusTitle.textContent = issue ? t('host.detail.diagStatusTitleErr') : t('host.detail.diagStatusTitleOk');
        const diagStatusDesc = doc.createElement('span');
        diagStatusDesc.className = 'ag-sv-row-desc';
        if (issue) {
          diagStatusDesc.id = 'agy-plugin-diag-error';
          diagStatusDesc.textContent = issue.error;
        } else {
          diagStatusDesc.textContent = t('host.detail.diagHealthyShort', { ms: metric.mountMs });
        }
        diagStatusInfo.appendChild(diagStatusTitle);
        diagStatusInfo.appendChild(diagStatusDesc);
        if (issue?.suggestion) {
          const diagSuggestion = doc.createElement('span');
          diagSuggestion.id = 'agy-plugin-diag-suggestion';
          diagSuggestion.className = 'ag-sv-row-desc';
          diagSuggestion.textContent = issue.suggestion;
          diagStatusInfo.appendChild(diagSuggestion);
        }
        diagStatusRow.appendChild(diagStatusInfo);

        if (issue && hasBridge) {
          const diagActBtns = doc.createElement('div');
          diagActBtns.className = 'ag-plugin-actions';
          if (issue.isMissingPath) {
            if (issue.bestRepair) {
              const bestBtn = doc.createElement('button');
              bestBtn.type = 'button';
              bestBtn.className = 'ag-btn ag-btn-primary';
              bestBtn.setAttribute('data-diag-repair', p.id);
              bestBtn.setAttribute('title', issue.bestRepair.target || '');
              bestBtn.disabled = Boolean(state.manageBusyId);
              bestBtn.textContent = t('host.pluginsList.oneClickRepair');
              bestBtn.addEventListener('click', () => {
                repairPluginFromUi(p.id, {
                  mode: issue.bestRepair.kind === 'rollback' ? 'rollback' : 'relink',
                  spec: issue.bestRepair.spec
                });
              });
              diagActBtns.appendChild(bestBtn);
            }
            const rmConfirming = state.manageConfirmUninstallId === p.id;
            const rmBrokenBtn = doc.createElement('button');
            rmBrokenBtn.type = 'button';
            rmBrokenBtn.className = 'ag-btn ag-btn-danger';
            rmBrokenBtn.setAttribute('data-diag-remove-broken', p.id);
            rmBrokenBtn.disabled = Boolean(state.manageBusyId);
            rmBrokenBtn.textContent = rmConfirming ? t('host.pluginsList.confirmRemove') : t('host.detail.diagRemoveBrokenBtn');
            rmBrokenBtn.addEventListener('click', () => {
              removeBrokenPluginFromUi(p.id);
            });
            diagActBtns.appendChild(rmBrokenBtn);
          } else {
            const fixActBtn = doc.createElement('button');
            fixActBtn.type = 'button';
            fixActBtn.className = 'ag-btn ag-btn-primary';
            fixActBtn.setAttribute('data-diag-activate', p.id);
            fixActBtn.disabled = Boolean(state.manageBusyId);
            fixActBtn.textContent = issue.circuitOpen ? t('host.detail.resetBreakerActivate') : t('host.detail.activateNow');
            fixActBtn.addEventListener('click', () => {
              activatePluginFromUi(p.id, { resetCircuit: true });
            });
            diagActBtns.appendChild(fixActBtn);
          }
          diagStatusRow.appendChild(diagActBtns);
        }
        diagCard.appendChild(diagStatusRow);

        if (issue?.isMissingPath && hasBridge) {
          const relinkRow = doc.createElement('div');
          relinkRow.className = 'ag-diag-repair-row';
          const pathInput = doc.createElement('input');
          pathInput.type = 'text';
          pathInput.id = 'agy-plugin-repair-path-input';
          pathInput.className = 'settings-input';
          pathInput.placeholder = issue.bestRepair?.target
            ? t('host.detail.diagRelinkPlaceholderWithTarget', { target: issue.bestRepair.target })
            : t('host.detail.diagRelinkPlaceholderDefault');
          pathInput.setAttribute('aria-label', t('host.detail.diagRelinkAria'));
          pathInput.value = state.repairPathDrafts.get(p.id) || '';
          pathInput.addEventListener('input', () => {
            state.repairPathDrafts.set(p.id, pathInput.value);
          });
          pathInput.addEventListener('change', () => {
            state.repairPathDrafts.set(p.id, pathInput.value);
          });
          const isRepairBrowsing = state.repairPathBrowsingId === p.id;
          const repairBrowseBtn = doc.createElement('button');
          repairBrowseBtn.type = 'button';
          repairBrowseBtn.id = 'agy-plugin-repair-path-browse-btn';
          repairBrowseBtn.className = 'ag-btn';
          repairBrowseBtn.setAttribute('data-diag-relink-browse', p.id);
          repairBrowseBtn.title = t('host.installBar.browseTip');
          repairBrowseBtn.setAttribute('aria-label', t('host.installBar.browseTip'));
          repairBrowseBtn.disabled = Boolean(state.manageBusyId) || isRepairBrowsing || !hasBridge;
          if (isRepairBrowsing) {
            const sp = doc.createElement('span');
            sp.className = 'ag-spinner';
            repairBrowseBtn.appendChild(sp);
          } else {
            repairBrowseBtn.appendChild(createIconEl('folder'));
          }
          const repairBrowseLbl = doc.createElement('span');
          repairBrowseLbl.textContent = isRepairBrowsing ? t('host.installBar.browsing') : t('host.installBar.browse');
          repairBrowseBtn.appendChild(repairBrowseLbl);
          repairBrowseBtn.addEventListener('click', () => {
            if (repairBrowseBtn.disabled || state.repairPathBrowsingId === p.id || !hasBridge) return;
            const currentVal = String(pathInput.value || state.repairPathDrafts.get(p.id) || issue.bestRepair?.target || '').trim();
            state.repairPathDrafts.set(p.id, pathInput.value);
            state.repairPathBrowsingId = p.id;
            renderSettingsBody();
            void (async () => {
              try {
                const res = await hostBridgePost('/host/plugins/browse', {
                  prompt: t('host.installBar.browsePrompt'),
                  defaultPath: currentVal
                });
                if (state.disposed) return;
                if (res && res.ok === false) {
                  state.manageToast = {
                    tone: 'error',
                    spinning: false,
                    text: t('host.installBar.browseFailed', {
                      error: String(res.error || t('host.listField.browseDialogErr'))
                    })
                  };
                  return;
                }
                if (res && !res.cancelled && typeof res.path === 'string' && res.path.trim()) {
                  const pickedPath = res.path.trim();
                  state.repairPathDrafts.set(p.id, pickedPath);
                  pathInput.value = pickedPath;
                }
              } catch (err) {
                if (state.disposed) return;
                state.manageToast = {
                  tone: 'error',
                  spinning: false,
                  text: t('host.installBar.browseFailed', { error: err?.message || String(err) })
                };
              } finally {
                if (state.repairPathBrowsingId === p.id) state.repairPathBrowsingId = null;
                if (!state.disposed) renderSettingsBody();
              }
            })();
          });
          const relinkBtn = doc.createElement('button');
          relinkBtn.type = 'button';
          relinkBtn.className = 'ag-btn';
          relinkBtn.setAttribute('data-diag-relink', p.id);
          relinkBtn.disabled = Boolean(state.manageBusyId) || isRepairBrowsing;
          relinkBtn.textContent = t('host.detail.diagRelinkBtn');
          relinkBtn.addEventListener('click', () => {
            const rawPath = String(pathInput.value || state.repairPathDrafts.get(p.id) || '').trim();
            if (!rawPath) {
              state.manageToast = { tone: 'warn', spinning: false, text: t('host.detail.diagRelinkEmptyToast') };
              renderSettingsBody();
              return;
            }
            repairPluginFromUi(p.id, { mode: 'relink', localPath: rawPath });
          });
          relinkRow.appendChild(pathInput);
          relinkRow.appendChild(repairBrowseBtn);
          relinkRow.appendChild(relinkBtn);
          diagCard.appendChild(relinkRow);
        }

        diagSection.appendChild(diagCard);
        body.appendChild(diagSection);
        if (diagFocused && typeof diagSection.scrollIntoView === 'function') {
          try { diagSection.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch {}
        }
      }

      // 3. 条件更新提示（仅在有可用/受阻更新或待确认更新时显示）
      const hasPendingUpdConfirm = Boolean(state.managePendingUpdateConfirm && (
        state.managePendingUpdateConfirm.targets.includes(p.id)
        || (state.managePendingUpdateConfirm.confirmations || []).some((c) => c.pluginId === p.id)
      ));
      if ((pUpd && (pUpd.status === 'available' || pUpd.status === 'blocked' || pUpd.majorUpdateAvailable)) || hasPendingUpdConfirm) {
        const updSection = createSectionBlock(t('host.detail.versionSectionTitle'));
        updSection.id = 'agy-plugin-update-section';
        const updCard = doc.createElement('div');
        updCard.className = 'settings-card-box';
        updCard.id = 'agy-plugin-update-card';
        if (pUpd && (pUpd.status === 'available' || pUpd.status === 'blocked' || pUpd.majorUpdateAvailable)) {
          const diffBanner = doc.createElement('div');
          diffBanner.className = 'ag-update-banner';
          diffBanner.setAttribute('data-tone', pUpd.status === 'blocked' ? 'danger' : 'warn');
          const diffInfo = doc.createElement('div');
          diffInfo.className = 'ag-sv-row-info';
          const diffTitle = doc.createElement('span');
          diffTitle.className = 'ag-sv-row-title';
          diffTitle.textContent = t('host.detail.availableUpdateBanner', { transition: formatUpdateTargetTransition(pUpd) });
          diffInfo.appendChild(diffTitle);
          if (pUpd.blockReason || pUpd.errorCode) {
            const blkDesc = doc.createElement('span');
            blkDesc.className = 'ag-sv-row-desc';
            blkDesc.textContent = formatUpdateErrorText(pUpd.errorCode || pUpd.blockReason, pUpd.errorMessage || '');
            diffInfo.appendChild(blkDesc);
          }
          if (Array.isArray(pUpd.addedPermissions) && pUpd.addedPermissions.length > 0) {
            const pRow = doc.createElement('div');
            pRow.className = 'ag-channels-row';
            const highSet = new Set(Array.isArray(pUpd.addedHighRiskPermissions) ? pUpd.addedHighRiskPermissions : []);
            for (const perm of pUpd.addedPermissions) {
              const chip = doc.createElement('span');
              chip.className = 'ag-chip';
              chip.setAttribute('data-tone', highSet.has(perm) ? 'danger' : 'warn');
              const permText = win?.__AGYPluginPermissionsUI?.formatPermissionLabel?.(perm, state.locale)
                || (typeof require === 'function' ? (() => { try { return require('./plugin-permissions-ui').formatPermissionLabel(perm, state.locale); } catch { return perm; } })() : perm);
              chip.textContent = highSet.has(perm) ? t('host.detail.addedPermHighRiskChip', { perm: permText }) : t('host.detail.addedPermChip', { perm: permText });
              pRow.appendChild(chip);
            }
            diffInfo.appendChild(pRow);
          }
          diffBanner.appendChild(diffInfo);

          const updBtnWrap = doc.createElement('div');
          updBtnWrap.className = 'ag-plugin-actions';
          if (hasBridge) {
            const isUpd = state.manageBusyId === p.id && state.manageBusyAction === 'update';
            const applyBtn = doc.createElement('button');
            applyBtn.type = 'button';
            applyBtn.className = 'ag-btn ag-btn-primary';
            applyBtn.setAttribute('data-plugin-apply-update', p.id);
            applyBtn.disabled = Boolean(state.manageBusyId);
            const aLbl = doc.createElement('span');
            aLbl.textContent = isUpd ? t('host.market.updating') : t('host.updateCenter.updateNow');
            applyBtn.appendChild(aLbl);
            applyBtn.addEventListener('click', () => applyUpdatesFromUi([p.id]));
            updBtnWrap.appendChild(applyBtn);
          }
          diffBanner.appendChild(updBtnWrap);
          updCard.appendChild(diffBanner);
        }
        if (hasPendingUpdConfirm) {
          renderUpdateConfirmBox(updCard);
        }
        updSection.appendChild(updCard);
        body.appendChild(updSection);
      }

      // 4. 第一屏核心：声明式配置表单区（如果有顶栏图标，先放「固定到顶栏」开关）
      if (p.hasTopbarUnits) {
        const pinCard = doc.createElement('div');
        pinCard.className = 'settings-card-box';
        const pinRow = doc.createElement('div');
        pinRow.className = 'settings-pref-row';
        const pinInfo = doc.createElement('div');
        pinInfo.className = 'ag-sv-row-info';
        const pinTitle = doc.createElement('span');
        pinTitle.className = 'ag-sv-row-title';
        pinTitle.textContent = t('host.detail.pinTopbarTitle');
        pinInfo.appendChild(pinTitle);
        const pinned = isPluginPinned(p.id);
        const pinBtn = doc.createElement('button');
        pinBtn.type = 'button';
        pinBtn.className = 'ag-btn';
        pinBtn.setAttribute('data-plugin-pin', p.id);
        pinBtn.setAttribute('data-pinned', pinned ? 'true' : 'false');
        pinBtn.setAttribute('aria-pressed', pinned ? 'true' : 'false');
        pinBtn.appendChild(createIconEl(pinned ? 'pinFilled' : 'pin'));
        const pinLbl = doc.createElement('span');
        pinLbl.textContent = pinned ? t('host.detail.pinnedLabel') : t('host.detail.inMenuLabel');
        pinBtn.appendChild(pinLbl);
        pinBtn.addEventListener('click', () => setPluginPinned(p.id, !pinned));
        pinRow.appendChild(pinInfo);
        pinRow.appendChild(pinBtn);
        pinCard.appendChild(pinRow);
        body.appendChild(pinCard);
      }

      const schema = p.settingsSchema;
      const formSection = doc.createElement('section');
      formSection.className = 'ag-sv-section';

      const fields = Array.isArray(schema?.fields) ? schema.fields : [];
      const currentValues = getPluginSettings(p.id);
      const currentRuntimePlatform = (() => {
        try {
          const proc = /** @type {any} */ (globalThis).process;
          if (proc && typeof proc.platform === 'string') return proc.platform;
        } catch {}
        const nav = /** @type {any} */ (globalThis.navigator);
        const plat = String(nav?.userAgentData?.platform || nav?.platform || nav?.userAgent || '').toLowerCase();
        if (plat.includes('win')) return 'win32';
        if (plat.includes('mac') || plat.includes('darwin')) return 'darwin';
        return 'linux';
      })();
      const isFieldForPlatform = (field) => {
        if (!Array.isArray(field?.platforms) || field.platforms.length === 0) return true;
        return field.platforms.includes(currentRuntimePlatform);
      };
      const hostContextValues = {
        nativeI18nManaged: state.nativeI18n?.managed === true,
        nativeI18nEnabled: state.hostSettings.enableNativeI18n !== false
      };
      const evalVisibleCondition = (cond, values = {}) => {
        if (!cond || !isPlainObject(cond)) return true;
        // `hostContext` lets a plugin hand a control over to a host-owned condition
        // without the host renderer knowing that plugin's id or field keys.
        const fromHost = typeof cond.hostContext === 'string' && cond.hostContext.trim();
        const sourceKey = fromHost ? cond.hostContext : cond.key;
        if (typeof sourceKey !== 'string' || !sourceKey.trim()) return true;
        const actual = fromHost ? hostContextValues[sourceKey] : values[sourceKey];
        if (Array.isArray(cond.in)) return cond.in.includes(actual);
        if (Object.prototype.hasOwnProperty.call(cond, 'equals')) return actual === cond.equals;
        if (Object.prototype.hasOwnProperty.call(cond, 'notEquals')) return actual !== cond.notEquals;
        return true;
      };
      const isFieldVisible = (field, values = {}) => {
        if (!isFieldForPlatform(field)) return false;
        const vw = field?.visibleWhen;
        if (!vw) return true;
        if (Array.isArray(vw)) {
          return vw.length === 0 || vw.some((cond) => evalVisibleCondition(cond, values));
        }
        if (isPlainObject(vw) && Array.isArray(vw.anyOf)) {
          return vw.anyOf.length === 0 || vw.anyOf.some((cond) => evalVisibleCondition(cond, values));
        }
        return evalVisibleCondition(vw, values);
      };
      const visibleFields = fields.filter((f) => isFieldVisible(f, currentValues));
      const invalidatePluginDynamicPresets = (targetPluginId) => {
        const prefix = `${targetPluginId}:`;
        for (const k of Array.from(state.dynamicPresets.keys())) {
          if (k.startsWith(prefix)) state.dynamicPresets.delete(k);
        }
        for (const k of Array.from(state.catalogItems.keys())) {
          if (k.startsWith(prefix)) state.catalogItems.delete(k);
        }
        for (const k of Array.from(state.comboboxOptions.keys())) {
          if (k.startsWith(prefix)) state.comboboxOptions.delete(k);
        }
      };

      if (fields.length === 0) {
        if (!p.hasNative && !p.nativeInfo?.hasNative) {
          const formCard = doc.createElement('div');
          formCard.className = 'settings-card-box';
          formCard.id = 'agy-plugin-detail-form';
          const emptyMsg = doc.createElement('div');
          emptyMsg.className = 'ag-sv-empty';
          emptyMsg.textContent = t('host.settings.noDeclaredFields');
          formCard.appendChild(emptyMsg);
          formSection.appendChild(formCard);
        }
      } else if (visibleFields.length === 0) {
        const formCard = doc.createElement('div');
        formCard.className = 'settings-card-box';
        formCard.id = 'agy-plugin-detail-form';
        const emptyMsg = doc.createElement('div');
        emptyMsg.className = 'ag-sv-empty';
        emptyMsg.textContent = state.settingsSearchQuery
          ? t('host.settings.noMatchingFields', { query: state.settingsSearchQuery })
          : t('host.settings.noModeFields');
        formCard.appendChild(emptyMsg);
        formSection.appendChild(formCard);
      } else {

        const secretState = state.pluginMeta.get(p.id)?.settingsSecretState || p.settingsSecretState || {};

        const normalizeStringOption = (opt) => {
          if (isPlainObject(opt)) {
            const val = opt.value !== undefined ? String(opt.value) : '';
            const lbl = opt.label !== undefined ? pickLocaleText(opt.label, val) : val;
            const desc = opt.description !== undefined ? pickLocaleText(opt.description, '') : '';
            return { value: val, label: lbl, description: desc };
          }
          const strVal = String(opt ?? '');
          return { value: strVal, label: strVal, description: '' };
        };

        const mergeComboboxOptions = (staticOpts = [], dynamicOpts = []) => {
          const out = [];
          const seen = new Set();
          for (const rawOpt of [...(Array.isArray(staticOpts) ? staticOpts : []), ...(Array.isArray(dynamicOpts) ? dynamicOpts : [])]) {
            const item = normalizeStringOption(rawOpt);
            if (seen.has(item.value)) continue;
            seen.add(item.value);
            out.push(item);
          }
          return out;
        };

        const loadDynamicOptions = async (field, valuesSnapshot) => {
          if (!field?.optionsCommand) return;
          const comboKey = `${p.id}:${field.key}`;
          const prevEntry = state.comboboxOptions.get(comboKey);
          if (prevEntry?.loading) return;
          state.comboboxOptions.set(comboKey, {
            loaded: Boolean(prevEntry?.loaded),
            loading: true,
            failed: false,
            fallback: false,
            emptyReason: '',
            options: prevEntry?.options || []
          });
          try {
            const res = await executeCommand(p.id, field.optionsCommand, [{ values: valuesSnapshot, fieldKey: field.key }]);
            const payload = (res && isPlainObject(res.result)) ? res.result : (isPlainObject(res) ? res : {});
            if (res?.ok === false || payload?.ok === false) {
              throw new Error(payload?.error || res?.error || 'OPTIONS_COMMAND_FAILED');
            }
            const rawList = payload.options ?? res?.options ?? (Array.isArray(res?.result) ? res.result : null);
            if (!Array.isArray(rawList)) {
              state.comboboxOptions.set(comboKey, {
                loaded: true,
                loading: false,
                failed: true,
                fallback: true,
                emptyReason: '',
                options: prevEntry?.options || []
              });
            } else {
              const normalized = rawList.map(normalizeStringOption);
              const emptyReasonText = payload.emptyReason !== undefined
                ? pickLocaleText(payload.emptyReason, '')
                : '';
              state.comboboxOptions.set(comboKey, {
                loaded: true,
                loading: false,
                failed: false,
                fallback: payload.fallback === true,
                emptyReason: emptyReasonText,
                options: normalized
              });
            }
          } catch {
            state.comboboxOptions.set(comboKey, {
              loaded: true,
              loading: false,
              failed: true,
              fallback: true,
              emptyReason: '',
              options: prevEntry?.options || []
            });
          }
          if (state.settingsMode !== 'closed' && state.selectedPluginId === p.id) {
            renderSettingsBody();
          }
        };

        const loadDynamicPresets = async (field, valuesSnapshot, { force = false } = {}) => {
          const cmd = field?.itemEditor?.dynamicPresetsCommand;
          if (!cmd) return;
          const dynKey = `${p.id}:${field.key}`;
          const prevEntry = state.dynamicPresets.get(dynKey);
          if (prevEntry?.loading) return;
          if (!force && prevEntry?.loaded) return;
          state.dynamicPresets.set(dynKey, {
            loaded: Boolean(prevEntry?.loaded),
            loading: true,
            presets: prevEntry?.presets || [],
            meta: prevEntry?.meta || null
          });
          try {
            const res = await executeCommand(p.id, cmd, [{ values: valuesSnapshot, fieldKey: field.key }]);
            const payload = (res && isPlainObject(res.result)) ? res.result : (isPlainObject(res) ? res : {});
            const rawList = Array.isArray(payload.presets)
              ? payload.presets
              : (Array.isArray(payload.items) ? payload.items : (Array.isArray(res?.result) ? res.result : []));
            const normalized = rawList
              .filter((it) => isPlainObject(it) && typeof it.id === 'string' && it.id.trim() && String(it.text || '').trim())
              .map((it) => ({
                id: String(it.id).trim(),
                label: it.label || it.id,
                text: String(it.text || '').trim(),
                tag: it.tag || '',
                description: it.description || '',
                source: it.source ? String(it.source) : 'dynamic',
                count: Number.isFinite(Number(it.count)) ? Number(it.count) : 0,
                autoSend: Boolean(it.autoSend)
              }));
            state.dynamicPresets.set(dynKey, {
              loaded: true,
              loading: false,
              presets: normalized,
              meta: isPlainObject(payload.meta) ? payload.meta : null
            });
          } catch {
            state.dynamicPresets.set(dynKey, {
              loaded: true,
              loading: false,
              presets: prevEntry?.presets || [],
              meta: prevEntry?.meta || null
            });
          }
          if (state.settingsMode !== 'closed' && state.selectedPluginId === p.id) {
            renderSettingsBody();
          }
        };

        const loadCatalogItems = async (field, valuesSnapshot, { force = false } = {}) => {
          const cmd = field?.itemEditor?.itemsCommand;
          if (!cmd) return;
          const catKey = `${p.id}:${field.key}`;
          const prevEntry = state.catalogItems.get(catKey);
          if (prevEntry?.loading) return;
          if (!force && prevEntry?.loaded) return;
          state.catalogItems.set(catKey, {
            loaded: Boolean(prevEntry?.loaded),
            loading: true,
            items: prevEntry?.items || [],
            error: ''
          });
          try {
            const res = await executeCommand(p.id, cmd, [{ values: valuesSnapshot, fieldKey: field.key }]);
            const payload = (res && isPlainObject(res.result)) ? res.result : (isPlainObject(res) ? res : {});
            const rawList = Array.isArray(payload.items)
              ? payload.items
              : (Array.isArray(payload.models) ? payload.models : (Array.isArray(res?.result) ? res.result : []));
            const normalized = rawList
              .filter((it) => isPlainObject(it) && typeof it.id === 'string' && it.id.trim())
              .map((it) => ({
                id: String(it.id).trim(),
                label: String(it.label || it.name || it.id).trim(),
                category: String(it.category || it.provider || 'other').trim().toLowerCase(),
                description: it.description ? String(it.description).trim() : '',
                frequency: Number.isFinite(Number(it.frequency)) ? Number(it.frequency) : 0
              }));
            state.catalogItems.set(catKey, {
              loaded: true,
              loading: false,
              items: normalized,
              error: ''
            });
          } catch (err) {
            state.catalogItems.set(catKey, {
              loaded: true,
              loading: false,
              items: prevEntry?.items || [],
              error: err?.message || String(err)
            });
          }
          if (state.settingsMode !== 'closed' && state.selectedPluginId === p.id) {
            renderSettingsBody();
          }
        };

        const buildProbeSignature = (field, valuesObj) => {
          const watchKeys = Array.isArray(field?.probe?.watchKeys) ? field.probe.watchKeys : [];
          return JSON.stringify([
            ...watchKeys.map((k) => valuesObj?.[k]),
            valuesObj?.[field.key] ?? ''
          ]);
        };

        const runFieldProbe = async (field, trigger, valuesSnapshot, changedKey = null) => {
          if (!field?.probe?.command) return;
          const probeKey = `${p.id}:${field.key}`;
          const prevProbe = state.fieldProbeState.get(probeKey);
          const nextSeq = (prevProbe?.seq || 0) + 1;
          const reqSig = buildProbeSignature(field, valuesSnapshot);
          state.fieldProbeState.set(probeKey, {
            status: 'loading',
            message: t('host.probe.detecting'),
            sig: reqSig,
            seq: nextSeq
          });
          if (state.settingsMode !== 'closed' && state.selectedPluginId === p.id && trigger !== 'open') {
            renderSettingsBody();
          }
          try {
            const res = await executeCommand(p.id, field.probe.command, [{
              trigger,
              changedKey,
              fieldKey: field.key,
              values: valuesSnapshot,
              locale: state.locale
            }]);
            const curState = state.fieldProbeState.get(probeKey);
            if (curState && curState.seq !== nextSeq) return;

            const payload = (res && isPlainObject(res.result)) ? res.result : (isPlainObject(res) ? res : {});
            const detectedVal = typeof payload.path === 'string'
              ? payload.path
              : (typeof payload.value === 'string' ? payload.value : '');
            let finalValues = { ...valuesSnapshot };

            if (payload.found === true) {
              const curVal = String(finalValues[field.key] ?? '');
              if (field.probe.autoFill && detectedVal && detectedVal !== curVal && (trigger === 'watch' || trigger === 'manual' || !curVal.trim())) {
                const upd = await updatePluginSettings(p.id, { [field.key]: detectedVal });
                if (upd?.ok && isPlainObject(upd.values)) {
                  finalValues = { ...finalValues, ...upd.values };
                } else {
                  finalValues[field.key] = detectedVal;
                }
              }
              const resolvedMsg = payload.message ? pickLocaleText(payload.message, '') : '';
              state.fieldProbeState.set(probeKey, {
                status: 'ok',
                title: payload.title ? pickLocaleText(payload.title, '') : '',
                message: resolvedMsg || (detectedVal ? t('host.schema.detectedPath', { path: detectedVal }) : t('host.schema.probePassed')),
                commands: Array.isArray(payload.commands) ? payload.commands : [],
                links: Array.isArray(payload.links) ? payload.links : [],
                sig: buildProbeSignature(field, finalValues),
                seq: nextSeq
              });
            } else {
              const curVal = String(finalValues[field.key] ?? '');
              if (field.probe.autoFill && trigger === 'watch' && curVal.trim() !== '') {
                const upd = await updatePluginSettings(p.id, { [field.key]: '' });
                if (upd?.ok && isPlainObject(upd.values)) {
                  finalValues = { ...finalValues, ...upd.values };
                } else {
                  finalValues[field.key] = '';
                }
              }
              const resolvedErrMsg = payload.message ? pickLocaleText(payload.message, '') : '';
              state.fieldProbeState.set(probeKey, {
                status: 'error',
                title: payload.title ? pickLocaleText(payload.title, '') : '',
                message: resolvedErrMsg || payload.error || t('host.schema.probeNotFound'),
                commands: Array.isArray(payload.commands) ? payload.commands : [],
                links: Array.isArray(payload.links) ? payload.links : [],
                sig: buildProbeSignature(field, finalValues),
                seq: nextSeq
              });
            }
          } catch (err) {
            const curState = state.fieldProbeState.get(probeKey);
            if (curState && curState.seq !== nextSeq) return;
            state.fieldProbeState.set(probeKey, {
              status: 'error',
              message: err?.message || t('host.schema.probeFailed'),
              sig: reqSig,
              seq: nextSeq
            });
          }
          if (state.settingsMode !== 'closed' && state.selectedPluginId === p.id) {
            renderSettingsBody();
          }
        };

        const runFieldComposer = async (field, trigger, valuesSnapshot, changedKey = null) => {
          if (!field?.composer?.command) return;
          const composerKey = `${p.id}:${field.key}`;
          const errKey = `${p.id}:${field.key}`;
          try {
            const res = await executeCommand(p.id, field.composer.command, [{
              trigger,
              changedKey,
              fieldKey: field.key,
              values: valuesSnapshot
            }]);
            const payload = (res && isPlainObject(res.result)) ? res.result : (isPlainObject(res) ? res : {});
            if (res?.ok === false || payload?.ok === false) {
              throw new Error(payload?.error || res?.error || t('host.schema.composeCmdFailed'));
            }
            const rawComposed = typeof payload.value === 'string'
              ? payload.value
              : (typeof payload.command === 'string'
                ? payload.command
                : (typeof res?.value === 'string'
                  ? res.value
                  : (typeof res?.command === 'string' ? res.command : null)));
            if (typeof rawComposed !== 'string') {
              throw new Error(t('host.schema.composeNonString'));
            }
            if (trigger === 'reset') {
              state.fieldComposerTouched.delete(composerKey);
            }
            state.fieldErrors.delete(errKey);
            const upd = await updatePluginSettings(p.id, { [field.key]: rawComposed });
            if (!upd?.ok) {
              throw new Error((upd?.errors && upd.errors[0]) || t('host.schema.saveCmdFailed'));
            }
            const lbl = pickLocaleText(field.label, field.key);
            if (trigger === 'reset') {
              state.manageToast = { tone: 'info', spinning: false, text: t('host.schema.resetFieldDone', { label: lbl }) };
            } else if (trigger === 'watch') {
              state.manageToast = { tone: 'info', spinning: false, text: t('host.schema.updatedFieldDone', { label: lbl }) };
            }
          } catch (err) {
            const msg = err?.message || String(err);
            state.fieldErrors.set(errKey, msg);
            if (trigger === 'reset' || trigger === 'watch') {
              state.manageToast = { tone: 'error', spinning: false, text: msg };
            }
          }
          if (state.settingsMode !== 'closed' && state.selectedPluginId === p.id) {
            renderSettingsBody();
          }
        };

        const parseCommandPresetItem = (rawItem) => {
          if (isPlainObject(rawItem)) {
            const command = String(rawItem.command || '').trim();
            const name = String(rawItem.name || '').trim() || (command.split(/\s+/)[0] || t('host.schema.defaultCmdName'));
            return { name, command, pinToTopbar: rawItem.pinToTopbar !== false };
          }
          const rawStr = String(rawItem ?? '').trim();
          if (rawStr.startsWith('{')) {
            try {
              const parsed = JSON.parse(rawStr);
              if (isPlainObject(parsed)) {
                const command = String(parsed.command || '').trim();
                const name = String(parsed.name || '').trim() || (command.split(/\s+/)[0] || t('host.schema.defaultCmdName'));
                return { name, command, pinToTopbar: parsed.pinToTopbar !== false };
              }
            } catch {}
          }
          const fallbackName = rawStr.split(/\s+/)[0] || t('host.schema.defaultCmdName');
          return { name: fallbackName, command: rawStr, pinToTopbar: true };
        };

        const commitFieldValue = async (field, nextValue, extraPatch = null) => {
          const errKey = `${p.id}:${field.key}`;
          const check = validateFieldLocally(field, nextValue);
          if (!check.ok) {
            state.fieldErrors.set(errKey, check.error);
            renderSettingsBody();
            return;
          }
          state.fieldErrors.delete(errKey);
          const payloadPatch = isPlainObject(extraPatch)
            ? { ...extraPatch, [field.key]: check.value }
            : { [field.key]: check.value };
          const res = await updatePluginSettings(p.id, payloadPatch);
          if (!res.ok) {
            state.fieldErrors.set(errKey, (res.errors && res.errors[0]) || t('host.schema.saveFailed'));
            state.manageToast = { tone: 'error', spinning: false, text: t('host.schema.saveSettingsFailed', { errors: (res.errors || []).join('; ') }) };
            renderSettingsBody();
            return;
          }
          const lbl = pickLocaleText(field.label, field.key);
          const okMsg = field.writeOnly === true
            ? (check.value === '' ? t('host.schema.clearedField', { label: lbl }) : t('host.schema.savedSecretField', { label: lbl }))
            : t('host.schema.savedField', { label: lbl });
          state.manageToast = { tone: 'info', spinning: false, text: okMsg };
          const updatedValues = isPlainObject(res.values)
            ? { ...currentValues, ...res.values }
            : { ...currentValues, ...payloadPatch };
          renderSettingsBody();

          for (const targetField of fields) {
            if (targetField.key === field.key) continue;
            const watchKeys = Array.isArray(targetField.probe?.watchKeys) ? targetField.probe.watchKeys : [];
            if (targetField.probe?.command && watchKeys.includes(field.key)) {
              void runFieldProbe(targetField, 'watch', updatedValues, field.key);
            }
            const composerWatchKeys = Array.isArray(targetField.composer?.watchKeys) ? targetField.composer.watchKeys : [];
            if (targetField.composer?.command && composerWatchKeys.includes(field.key)) {
              void runFieldComposer(targetField, 'watch', updatedValues, field.key);
            }
          }
          if (field.probe?.command) {
            if (field.probe.onlyWhenTruthy === true && !check.value) {
              state.fieldProbeState.delete(`${p.id}:${field.key}`);
              renderSettingsBody();
            } else {
              void runFieldProbe(field, 'edit', updatedValues, field.key);
            }
          }
        };

        for (const vf of visibleFields) {
          if ((vf.type === 'string' || vf.type === 'enum') && vf.optionsCommand) {
            const comboKey = `${p.id}:${vf.key}`;
            const cached = state.comboboxOptions.get(comboKey);
            if (!cached) {
              void loadDynamicOptions(vf, currentValues);
            }
          }
          if (vf.probe?.command && vf.probe.runOnOpen === true) {
            const probeKey = `${p.id}:${vf.key}`;
            if (vf.probe.onlyWhenTruthy === true && !currentValues[vf.key]) {
              state.fieldProbeState.delete(probeKey);
            } else {
              const sig = buildProbeSignature(vf, currentValues);
              const curProbe = state.fieldProbeState.get(probeKey);
              if ((!curProbe || curProbe.sig !== sig) && curProbe?.status !== 'loading') {
                void runFieldProbe(vf, 'open', currentValues);
              }
            }
          }
          if (vf.type === 'string' && vf.composer?.command && vf.composer.runOnOpen !== false) {
            const composerKey = `${p.id}:${vf.key}`;
            if (String(currentValues[vf.key] ?? '').trim() === '' && !state.fieldComposerTouched.has(composerKey)) {
              state.fieldComposerTouched.add(composerKey);
              void runFieldComposer(vf, 'open', currentValues, vf.key);
            }
          }
        }

        const copyTextToClipboard = (text) => {
          const str = String(text ?? '');
          if (!str) return;
          try {
            if (globalThis.navigator?.clipboard?.writeText) {
              void globalThis.navigator.clipboard.writeText(str);
              return;
            }
          } catch {}
          try {
            if (doc?.createElement && doc?.body?.appendChild) {
              const ta = doc.createElement('textarea');
              ta.value = str;
              ta.setAttribute('readonly', 'true');
              ta.style.position = 'fixed';
              ta.style.opacity = '0';
              doc.body.appendChild(ta);
              ta.select?.();
              doc.execCommand?.('copy');
              ta.remove?.();
            }
          } catch {}
        };

        const renderCalloutBox = (opts = {}) => {
          const box = doc.createElement('div');
          box.className = 'ag-callout-box';
          box.setAttribute('data-tone', opts.tone || 'info');
          box.setAttribute('data-callout-kind', opts.kind || 'guide');
          box.setAttribute('data-callout-key', opts.fieldKey || '');

          const titleText = String(opts.title || '').trim();
          if (titleText || typeof opts.onReprobe === 'function') {
            const head = doc.createElement('div');
            head.className = 'ag-callout-head';
            const titleEl = doc.createElement('span');
            titleEl.className = 'ag-callout-title';
            titleEl.textContent = titleText || t('host.callout.tip');
            head.appendChild(titleEl);
            if (typeof opts.onReprobe === 'function') {
              const actions = doc.createElement('div');
              actions.className = 'ag-callout-head-actions';
              const reprobeBtn = doc.createElement('button');
              reprobeBtn.type = 'button';
              reprobeBtn.className = 'ag-btn';
              reprobeBtn.setAttribute('data-field-probe', opts.fieldKey || '');
              reprobeBtn.textContent = opts.reprobeLabel || t('host.callout.reprobe');
              reprobeBtn.addEventListener('click', () => {
                opts.onReprobe();
              });
              actions.appendChild(reprobeBtn);
              head.appendChild(actions);
            }
            box.appendChild(head);
          }

          if (opts.message) {
            const desc = doc.createElement('div');
            desc.className = 'ag-callout-desc';
            desc.textContent = String(opts.message);
            box.appendChild(desc);
          }

          if (Array.isArray(opts.steps) && opts.steps.length > 0) {
            const ol = doc.createElement('ol');
            ol.className = 'ag-callout-steps';
            for (const stepItem of opts.steps) {
              const txt = pickLocaleText(stepItem, '');
              if (!txt) continue;
              const li = doc.createElement('li');
              li.textContent = txt;
              ol.appendChild(li);
            }
            if (ol.children.length > 0) box.appendChild(ol);
          }

          if (Array.isArray(opts.commands) && opts.commands.length > 0) {
            const cmdList = doc.createElement('div');
            cmdList.className = 'ag-callout-cmd-list';
            opts.commands.forEach((cmdObj, idx) => {
              const cmdStr = isPlainObject(cmdObj) ? String(cmdObj.command || '').trim() : String(cmdObj || '').trim();
              if (!cmdStr) return;
              const cmdLabel = isPlainObject(cmdObj) && cmdObj.label ? pickLocaleText(cmdObj.label, '') : '';
              const row = doc.createElement('div');
              row.className = 'ag-callout-cmd-row';
              if (cmdLabel) {
                const lblEl = doc.createElement('span');
                lblEl.className = 'ag-callout-cmd-label';
                lblEl.textContent = cmdLabel;
                row.appendChild(lblEl);
              }
              const codeRow = doc.createElement('div');
              codeRow.className = 'ag-callout-code-row';
              const codeEl = doc.createElement('code');
              codeEl.className = 'ag-callout-code';
              codeEl.setAttribute('data-selectable-code', 'true');
              codeEl.textContent = cmdStr;
              codeRow.appendChild(codeEl);

              const copyBtn = doc.createElement('button');
              copyBtn.type = 'button';
              copyBtn.className = 'ag-btn ag-callout-copy-btn';
              copyBtn.setAttribute('data-callout-copy', `${opts.fieldKey || ''}:${idx}`);
              copyBtn.textContent = t('host.callout.copy');
              let copyTimer = null;
              copyBtn.addEventListener('click', () => {
                copyTextToClipboard(cmdStr);
                copyBtn.textContent = t('host.callout.copied');
                clearTimeout(copyTimer);
                copyTimer = setTimeout(() => { copyBtn.textContent = t('host.callout.copy'); }, 1500);
              });
              codeRow.appendChild(copyBtn);
              row.appendChild(codeRow);
              cmdList.appendChild(row);
            });
            if (cmdList.children.length > 0) box.appendChild(cmdList);
          }

          if (Array.isArray(opts.links) && opts.links.length > 0) {
            const linksRow = doc.createElement('div');
            linksRow.className = 'ag-callout-links';
            opts.links.forEach((lnk, idx) => {
              const url = isPlainObject(lnk) ? String(lnk.url || '').trim() : '';
              if (!isSafeExternalUrl(url)) return;
              const lbl = pickLocaleText(lnk.label, url);
              const a = doc.createElement('a');
              a.className = 'ag-btn ag-callout-link';
              a.setAttribute('href', url);
              a.setAttribute('target', '_blank');
              a.setAttribute('rel', 'noopener noreferrer');
              a.setAttribute('data-callout-link', `${opts.fieldKey || ''}:${idx}`);
              a.textContent = `${lbl} ↗`;
              linksRow.appendChild(a);
            });
            if (linksRow.children.length > 0) box.appendChild(linksRow);
          }

          return box;
        };

        const renderFieldRow = (field) => {
          const fRow = doc.createElement('div');
          fRow.className = 'ag-field-row';
          fRow.setAttribute('data-field-key', field.key);

          const safeFieldDomId = `agy-field-${String(p.id || 'plugin').replace(/[^a-zA-Z0-9_-]/g, '-')}-${String(field.key || 'k').replace(/[^a-zA-Z0-9_-]/g, '-')}`;
          const fieldErrId = `${safeFieldDomId}-err`;
          const fieldErrText = state.fieldErrors.get(`${p.id}:${field.key}`);

          const fTop = doc.createElement('div');
          fTop.className = 'ag-field-top';

          const fInfo = doc.createElement('div');
          fInfo.className = 'ag-field-info';
          const labelText = pickLocaleText(field.label, field.key);
          const descText = field.description ? pickLocaleText(field.description, '') : '';
          const placeholderText = field.placeholder ? pickLocaleText(field.placeholder, '') : '';
          const unitText = field.unit ? pickLocaleText(field.unit, '') : '';
          const isWriteOnly = field.writeOnly === true;
          const isConfigured = isWriteOnly && Boolean(secretState?.[field.key]);
          const fLabel = doc.createElement('label');
          fLabel.className = 'ag-field-label';
          fLabel.setAttribute('for', safeFieldDomId);
          fLabel.textContent = labelText;
          if (isConfigured) {
            const labelRow = doc.createElement('div');
            labelRow.className = 'ag-field-label-row';
            labelRow.appendChild(fLabel);
            const badgeChip = doc.createElement('span');
            badgeChip.className = 'ag-chip';
            badgeChip.setAttribute('data-secret-configured', field.key);
            badgeChip.textContent = t('host.field.saved');
            labelRow.appendChild(badgeChip);
            fInfo.appendChild(labelRow);
          } else {
            fInfo.appendChild(fLabel);
          }
          if (descText) {
            const fDesc = doc.createElement('span');
            fDesc.className = 'ag-sv-row-desc';
            fDesc.textContent = descText;
            fInfo.appendChild(fDesc);
          }
          fTop.appendChild(fInfo);

          const val = currentValues[field.key] !== undefined ? currentValues[field.key] : field.default;

          if (field.type === 'boolean') {
            const tLabel = doc.createElement('label');
            tLabel.className = 'ag-toggle-label';
            const input = doc.createElement('input');
            input.id = safeFieldDomId;
            input.type = 'checkbox';
            input.setAttribute('role', 'switch');
            input.checked = Boolean(val);
            input.setAttribute('aria-checked', Boolean(val) ? 'true' : 'false');
            input.setAttribute('data-setting-key', field.key);
            input.setAttribute('aria-label', labelText);
            input.addEventListener('change', () => {
              const checked = Boolean(input.checked);
              input.setAttribute('aria-checked', checked ? 'true' : 'false');
              void commitFieldValue(field, checked);
            });
            tLabel.appendChild(input);
            fTop.appendChild(tLabel);
            fRow.appendChild(fTop);
            if (field.probe?.command) {
              const probeState = state.fieldProbeState.get(`${p.id}:${field.key}`);
              if (probeState?.status === 'error') {
                fRow.appendChild(renderCalloutBox({
                  fieldKey: field.key,
                  kind: 'probe',
                  tone: 'danger',
                  title: probeState.title || t('host.probe.notFoundTitle'),
                  message: probeState.message,
                  commands: probeState.commands,
                  links: probeState.links,
                  reprobeLabel: field.probe.buttonLabel ? pickLocaleText(field.probe.buttonLabel, t('host.callout.reprobe')) : t('host.callout.reprobe'),
                  onReprobe: () => { void runFieldProbe(field, 'manual', currentValues, field.key); }
                }));
              } else if (probeState?.status === 'loading') {
                const loadingHint = doc.createElement('div');
                loadingHint.className = 'ag-field-hint';
                loadingHint.setAttribute('data-field-probe-status', 'loading');
                loadingHint.setAttribute('data-field-probe-key', field.key);
                loadingHint.textContent = t('host.probe.detectingStatus');
                fRow.appendChild(loadingHint);
              } else if (probeState?.status === 'ok' && probeState.message) {
                const okHint = doc.createElement('div');
                okHint.className = 'ag-field-hint';
                okHint.setAttribute('data-field-probe-status', 'ok');
                okHint.setAttribute('data-field-probe-key', field.key);
                okHint.textContent = probeState.message;
                fRow.appendChild(okHint);
              }
            }
          } else if (field.type === 'enum') {
            const staticOptions = (field.options || []).map(normalizeStringOption);
            const currentValStr = val !== undefined && val !== null ? String(val) : '';

            if (field.control === 'switch' && !field.optionsCommand && staticOptions.length === 2) {
              const onOpt = staticOptions[0];
              const offOpt = staticOptions[1];
              const isOn = (currentValStr || String(field.default ?? onOpt.value)) === onOpt.value;

              const switchWrap = doc.createElement('div');
              switchWrap.className = 'ag-enum-switch';
              switchWrap.setAttribute('data-setting-control', 'switch');
              switchWrap.setAttribute('data-setting-key', field.key);

              const offLabelEl = doc.createElement('span');
              offLabelEl.className = 'ag-enum-switch-label';
              offLabelEl.setAttribute('data-option-value', offOpt.value);
              offLabelEl.setAttribute('data-active', !isOn ? 'true' : 'false');
              offLabelEl.textContent = offOpt.label;

              const tLabel = doc.createElement('label');
              tLabel.className = 'ag-toggle-label';
              const input = doc.createElement('input');
              input.type = 'checkbox';
              input.setAttribute('role', 'switch');
              input.checked = isOn;
              input.setAttribute('aria-checked', isOn ? 'true' : 'false');
              input.setAttribute('data-setting-key', field.key);
              input.setAttribute('data-on-value', onOpt.value);
              input.setAttribute('data-off-value', offOpt.value);
              input.setAttribute('aria-label', `${labelText} (${offOpt.label} / ${onOpt.label})`);

              const onLabelEl = doc.createElement('span');
              onLabelEl.className = 'ag-enum-switch-label';
              onLabelEl.setAttribute('data-option-value', onOpt.value);
              onLabelEl.setAttribute('data-active', isOn ? 'true' : 'false');
              onLabelEl.textContent = onOpt.label;

              const applySwitchUiAndCommit = (checkedVal) => {
                const nextChecked = Boolean(checkedVal);
                input.checked = nextChecked;
                input.setAttribute('aria-checked', nextChecked ? 'true' : 'false');
                onLabelEl.setAttribute('data-active', nextChecked ? 'true' : 'false');
                offLabelEl.setAttribute('data-active', !nextChecked ? 'true' : 'false');
                void commitFieldValue(field, nextChecked ? onOpt.value : offOpt.value);
              };

              input.addEventListener('change', () => {
                applySwitchUiAndCommit(input.checked);
              });
              offLabelEl.addEventListener('click', () => {
                if (input.disabled) return;
                applySwitchUiAndCommit(false);
              });
              onLabelEl.addEventListener('click', () => {
                if (input.disabled) return;
                applySwitchUiAndCommit(true);
              });

              tLabel.appendChild(input);
              switchWrap.appendChild(offLabelEl);
              switchWrap.appendChild(tLabel);
              switchWrap.appendChild(onLabelEl);
              fTop.appendChild(switchWrap);
              fRow.appendChild(fTop);
            } else {
            const sel = doc.createElement('select');
            sel.id = safeFieldDomId;
            sel.className = 'settings-input';
            sel.setAttribute('data-setting-key', field.key);
            sel.setAttribute('aria-label', labelText);
            if (fieldErrText) {
              sel.setAttribute('aria-invalid', 'true');
              sel.setAttribute('aria-describedby', fieldErrId);
            }

            const comboKey = `${p.id}:${field.key}`;
            const cached = field.optionsCommand ? state.comboboxOptions.get(comboKey) : null;

            let sourceKind = 'static';
            let resolvedOptions = staticOptions;
            let enumHintText = '';

            if (field.optionsCommand) {
              if (cached?.loaded && !cached.failed && !cached.fallback) {
                sourceKind = 'dynamic';
                resolvedOptions = Array.isArray(cached.options) ? [...cached.options] : [];
                if (resolvedOptions.length === 0) {
                  enumHintText = cached.emptyReason || t('host.field.noThinkingOptions');
                }
              } else {
                sourceKind = cached?.loading ? 'loading' : 'fallback';
                resolvedOptions = (cached?.loaded && !cached.failed && cached.fallback && Array.isArray(cached.options) && cached.options.length > 0)
                  ? [...cached.options]
                  : staticOptions;
                if (cached?.loaded && (cached.failed || cached.fallback)) {
                  enumHintText = t('host.field.catalogNotReady');
                }
              }
            }

            let hasPreservedValue = false;
            if (currentValStr !== '' && !resolvedOptions.some((o) => o.value === currentValStr)) {
              const staticMatch = staticOptions.find((o) => o.value === currentValStr);
              const baseLbl = staticMatch?.label || currentValStr;
              resolvedOptions = [
                {
                  value: currentValStr,
                  label: sourceKind === 'dynamic'
                    ? t('host.field.selectedNotReturned', { label: baseLbl })
                    : t('host.field.selectedCurrent', { label: baseLbl }),
                  description: ''
                },
                ...resolvedOptions
              ];
              hasPreservedValue = true;
            }

            if (resolvedOptions.length === 0) {
              resolvedOptions = [
                {
                  value: '',
                  label: enumHintText || t('host.field.noOptions'),
                  description: ''
                }
              ];
              sel.disabled = true;
            }

            sel.setAttribute('data-options-source', sourceKind);
            if (hasPreservedValue) {
              sel.setAttribute('data-preserved-value', currentValStr);
            }

            for (const opt of resolvedOptions) {
              const o = doc.createElement('option');
              o.value = opt.value;
              o.textContent = opt.label;
              if (opt.value === currentValStr) o.selected = true;
              sel.appendChild(o);
            }
            sel.value = currentValStr !== '' || resolvedOptions.some((o) => o.value === '')
              ? currentValStr
              : (resolvedOptions[0]?.value ?? '');
            sel.addEventListener('change', () => {
              void commitFieldValue(field, sel.value);
            });
            fTop.appendChild(sel);
            fRow.appendChild(fTop);
            if (enumHintText) {
              const hintEl = doc.createElement('div');
              hintEl.className = 'ag-field-hint';
              hintEl.setAttribute('data-enum-options-hint', field.key);
              hintEl.textContent = enumHintText;
              fRow.appendChild(hintEl);
            }
            }
          } else if (field.type === 'number') {
            const defaultNum = typeof field.default === 'number' && Number.isFinite(field.default) ? field.default : null;
            const initialNum = typeof val === 'number' && Number.isFinite(val)
              ? val
              : (defaultNum !== null ? defaultNum : (typeof field.min === 'number' ? field.min : 0));

            const buildTypographyPreview = (preview, initialPx, defaultPx, unitSuffix) => {
              if (!isPlainObject(preview) || preview.kind !== 'typography-list' || !Array.isArray(preview.items) || preview.items.length === 0) {
                return null;
              }
              const unitStr = unitSuffix || 'px';
              const formatBadge = (px) => {
                const suffix = (defaultPx !== null && px === defaultPx)
                  ? ` (${t('host.field.defaultTag')})`
                  : '';
                return `${px}${unitStr}${suffix}`;
              };
              const previewBox = doc.createElement('div');
              previewBox.className = 'ag-typography-preview';
              previewBox.setAttribute('data-field-preview', field.key);
              previewBox.style?.setProperty?.('--ag-preview-font-size', `${initialPx}px`);

              const head = doc.createElement('div');
              head.className = 'ag-typography-preview-head';
              const headTitle = doc.createElement('span');
              headTitle.className = 'ag-typography-preview-title';
              headTitle.textContent = preview.title
                ? pickLocaleText(preview.title, t('host.field.livePreview'))
                : t('host.field.livePreview');
              const sizeBadge = doc.createElement('span');
              sizeBadge.className = 'ag-typography-preview-badge';
              sizeBadge.setAttribute('data-preview-size-badge', field.key);
              sizeBadge.textContent = formatBadge(initialPx);
              head.appendChild(headTitle);
              head.appendChild(sizeBadge);
              previewBox.appendChild(head);

              const listEl = doc.createElement('div');
              listEl.className = 'ag-typography-preview-list';
              for (const item of preview.items) {
                if (!isPlainObject(item)) continue;
                const role = item.role || 'session';
                const rowEl = doc.createElement('div');
                rowEl.className = 'ag-typography-preview-row';
                rowEl.setAttribute('data-role', role);
                if (item.active === true) rowEl.setAttribute('data-active', 'true');

                const glyphEl = doc.createElement('span');
                glyphEl.className = 'ag-typography-preview-glyph';
                if (role === 'group') {
                  glyphEl.textContent = '▾';
                } else if (role === 'project') {
                  glyphEl.appendChild(createIconEl('folder'));
                } else if (role === 'worktree') {
                  glyphEl.textContent = '⎇';
                } else {
                  const dot = doc.createElement('span');
                  dot.className = 'ag-typography-preview-dot';
                  glyphEl.appendChild(dot);
                }
                rowEl.appendChild(glyphEl);

                const itemLabelEl = doc.createElement('span');
                itemLabelEl.className = 'ag-typography-preview-label';
                itemLabelEl.textContent = pickLocaleText(item.label, '');
                rowEl.appendChild(itemLabelEl);

                const metaStr = item.meta !== undefined ? pickLocaleText(item.meta, '') : '';
                if (metaStr) {
                  const metaEl = doc.createElement('span');
                  metaEl.className = role === 'project' ? 'ag-typography-preview-pill' : 'ag-typography-preview-meta';
                  metaEl.textContent = metaStr;
                  rowEl.appendChild(metaEl);
                }
                listEl.appendChild(rowEl);
              }
              previewBox.appendChild(listEl);

              return {
                el: previewBox,
                updateSize(nextPx) {
                  if (typeof nextPx !== 'number' || !Number.isFinite(nextPx)) return;
                  previewBox.style?.setProperty?.('--ag-preview-font-size', `${nextPx}px`);
                  sizeBadge.textContent = formatBadge(nextPx);
                }
              };
            };

            const previewCtrl = buildTypographyPreview(field.preview, initialNum, defaultNum, unitText);
            const isSlider = field.control === 'slider'
              && typeof field.min === 'number' && typeof field.max === 'number'
              && Number.isFinite(field.min) && Number.isFinite(field.max) && field.max > field.min;

            if (isSlider) {
              const sliderWrap = doc.createElement('div');
              sliderWrap.className = 'ag-slider-control';
              sliderWrap.setAttribute('data-setting-control', 'slider');
              sliderWrap.setAttribute('data-setting-key', field.key);

              const slider = doc.createElement('input');
              slider.type = 'range';
              slider.className = 'ag-range-slider';
              slider.setAttribute('min', String(field.min));
              slider.setAttribute('max', String(field.max));
              slider.setAttribute('step', String(typeof field.step === 'number' && field.step > 0 ? field.step : 1));
              slider.value = String(initialNum);
              slider.setAttribute('data-setting-key', field.key);
              slider.setAttribute('aria-label', labelText);

              const valueSpan = doc.createElement('span');
              valueSpan.className = 'ag-slider-value';
              valueSpan.setAttribute('data-setting-slider-value', field.key);
              valueSpan.textContent = `${initialNum}${unitText || ''}`;

              slider.addEventListener('input', () => {
                const parsed = Number(slider.value);
                if (!Number.isFinite(parsed)) return;
                valueSpan.textContent = `${parsed}${unitText || ''}`;
                previewCtrl?.updateSize(parsed);
              });
              slider.addEventListener('change', () => {
                const parsed = Number(slider.value);
                if (!Number.isFinite(parsed)) return;
                valueSpan.textContent = `${parsed}${unitText || ''}`;
                previewCtrl?.updateSize(parsed);
                void commitFieldValue(field, parsed);
              });

              sliderWrap.appendChild(slider);
              sliderWrap.appendChild(valueSpan);

              if (defaultNum !== null && initialNum !== defaultNum) {
                const resetBtn = doc.createElement('button');
                resetBtn.type = 'button';
                resetBtn.className = 'ag-btn ag-slider-reset';
                resetBtn.setAttribute('data-slider-reset', field.key);
                resetBtn.textContent = t('host.field.resetDefault');
                resetBtn.addEventListener('click', () => {
                  slider.value = String(defaultNum);
                  valueSpan.textContent = `${defaultNum}${unitText || ''}`;
                  previewCtrl?.updateSize(defaultNum);
                  void commitFieldValue(field, defaultNum);
                });
                sliderWrap.appendChild(resetBtn);
              }

              fTop.appendChild(sliderWrap);
              fRow.appendChild(fTop);
              if (previewCtrl) fRow.appendChild(previewCtrl.el);
            } else {
              const input = doc.createElement('input');
              input.type = 'number';
              input.className = 'settings-input';
              input.value = val !== undefined && val !== null ? String(val) : '';
              if (placeholderText) input.placeholder = placeholderText;
              if (typeof field.min === 'number') input.setAttribute('min', String(field.min));
              if (typeof field.max === 'number') input.setAttribute('max', String(field.max));
              input.setAttribute('data-setting-key', field.key);
              input.setAttribute('aria-label', labelText);
              input.addEventListener('input', () => {
                const raw = String(input.value).trim();
                const parsed = raw === '' ? NaN : Number(raw);
                if (Number.isFinite(parsed)) previewCtrl?.updateSize(parsed);
              });
              input.addEventListener('change', () => {
                const raw = String(input.value).trim();
                const parsed = raw === '' ? NaN : Number(raw);
                if (Number.isFinite(parsed)) previewCtrl?.updateSize(parsed);
                void commitFieldValue(field, parsed);
              });
              if (unitText) {
                const unitWrap = doc.createElement('div');
                unitWrap.className = 'ag-input-unit-wrap';
                unitWrap.appendChild(input);
                const unitSpan = doc.createElement('span');
                unitSpan.className = 'ag-input-unit';
                unitSpan.textContent = unitText;
                unitWrap.appendChild(unitSpan);
                fTop.appendChild(unitWrap);
              } else {
                fTop.appendChild(input);
              }
              fRow.appendChild(fTop);
              if (previewCtrl) fRow.appendChild(previewCtrl.el);
            }
          } else if (field.type === 'list') {
            const editor = isPlainObject(field.itemEditor) ? field.itemEditor : null;
            const editorKind = editor?.kind || '';
            const arr = Array.isArray(val) ? val : [];
            const draftKey = `${p.id}:${field.key}`;

            const commitListReorder = (fromIdx, toIdx, beforeCommit) => {
              const nextArr = reorderArray(arr, fromIdx, toIdx);
              if (!nextArr) return;
              if (typeof beforeCommit === 'function') beforeCommit();
              void commitFieldValue(field, nextArr);
            };

            if (editorKind === 'threshold-color-rule') {
              if (Array.isArray(field.default)) {
                const resetBtn = doc.createElement('button');
                resetBtn.type = 'button';
                resetBtn.className = 'ag-btn';
                resetBtn.setAttribute('data-rule-reset', field.key);
                resetBtn.textContent = t('host.field.resetDefault');
                resetBtn.addEventListener('click', () => {
                  void commitFieldValue(field, [...field.default]);
                });
                fTop.appendChild(resetBtn);
              }
              fRow.appendChild(fTop);

              const targets = Array.isArray(editor.targets) ? editor.targets : [];
              const metrics = Array.isArray(editor.metrics) ? editor.metrics : [];
              const colors = Array.isArray(editor.colors) ? editor.colors : [];
              const unitSuffix = typeof editor.unit === 'string' ? editor.unit : '%';

              const findTargetLabel = (tVal) => {
                const hit = targets.find((t) => (isPlainObject(t) ? t.value : t) === tVal);
                return hit ? (isPlainObject(hit) ? pickLocaleText(hit.label, String(tVal)) : String(hit)) : String(tVal);
              };
              const findMetricLabel = (mVal) => {
                const hit = metrics.find((m) => (isPlainObject(m) ? m.value : m) === mVal);
                return hit ? (isPlainObject(hit) ? pickLocaleText(hit.label, String(mVal)) : String(hit)) : String(mVal);
              };
              const parseRuleDisplay = (rawStr) => {
                const m = String(rawStr || '').trim().match(/^([^:]+):((?:remaining|used)(?:<=|>=|<|>))(\d+(?:\.\d+)?):(.+)$/i);
                if (!m) {
                  return {
                    valid: false,
                    target: '',
                    metric: '',
                    threshold: '',
                    color: '',
                    label: String(rawStr || '')
                  };
                }
                const tVal = m[1].trim();
                const mVal = m[2].toLowerCase();
                const thr = m[3];
                const colorHex = normalizeHexColor(m[4]);
                return {
                  valid: Boolean(colorHex),
                  target: tVal,
                  metric: mVal,
                  threshold: thr,
                  color: colorHex,
                  label: `${findTargetLabel(tVal)} ${findMetricLabel(mVal)} ${thr}${unitSuffix}`
                };
              };
              const commitRulePatch = (idx, parsed, patch) => {
                const nextTarget = patch.target !== undefined ? String(patch.target || '').trim() : parsed.target;
                const nextMetric = patch.metric !== undefined ? String(patch.metric || '').trim() : parsed.metric;
                const rawThreshold = patch.threshold !== undefined ? patch.threshold : parsed.threshold;
                const numThreshold = Number(rawThreshold);
                if (!Number.isFinite(numThreshold) || String(rawThreshold).trim() === '') return false;
                const clampedThreshold = Math.max(0, Math.min(100, numThreshold));
                const thresholdText = String(Math.round(clampedThreshold * 100) / 100);
                const nextColor = patch.color !== undefined ? normalizeHexColor(patch.color) : parsed.color;
                if (!nextTarget || !nextMetric || !nextColor) return false;
                const nextArr = arr.slice();
                nextArr[idx] = `${nextTarget}:${nextMetric}${thresholdText}:${nextColor}`;
                commitFieldValue(field, nextArr);
                return true;
              };

              const listWrap = doc.createElement('div');
              listWrap.className = 'ag-list-editor ag-rule-editor';
              listWrap.setAttribute('data-setting-list', field.key);
              listWrap.setAttribute('data-rule-editor', field.key);

              const rulesList = doc.createElement('div');
              rulesList.className = 'ag-rule-list';
              if (arr.length === 0) {
                const emptyNote = doc.createElement('div');
                emptyNote.className = 'ag-sv-row-desc';
                emptyNote.textContent = t('host.ruleEditor.empty');
                rulesList.appendChild(emptyNote);
              } else {
                arr.forEach((itemStr, idx) => {
                  const parsed = parseRuleDisplay(itemStr);
                  const li = doc.createElement('div');
                  li.className = 'ag-list-item ag-rule-item';
                  li.setAttribute('data-rule-item', `${field.key}:${idx}`);

                  const info = doc.createElement('div');
                  info.className = 'ag-rule-info';
                  if (parsed.valid) {
                    const colorPicker = doc.createElement('input');
                    colorPicker.type = 'color';
                    colorPicker.className = 'ag-rule-dot-picker';
                    colorPicker.value = parsed.color;
                    colorPicker.setAttribute('data-rule-item-color', `${field.key}:${idx}`);
                    colorPicker.setAttribute('title', t('host.ruleEditor.changeColor'));
                    colorPicker.setAttribute('aria-label', t('host.ruleEditor.changeColor'));
                    colorPicker.style?.setProperty?.('background', parsed.color);
                    colorPicker.addEventListener('change', () => {
                      const ok = commitRulePatch(idx, parsed, { color: colorPicker.value });
                      if (!ok) colorPicker.value = parsed.color;
                    });
                    info.appendChild(colorPicker);

                    const targetSelect = doc.createElement('select');
                    targetSelect.className = 'ag-rule-inline-select';
                    targetSelect.setAttribute('data-rule-item-target', `${field.key}:${idx}`);
                    targetSelect.setAttribute('aria-label', t('host.ruleEditor.selectTarget'));
                    let hasTargetOpt = false;
                    targets.forEach((t) => {
                      const val = isPlainObject(t) ? String(t.value) : String(t);
                      const lbl = isPlainObject(t) ? pickLocaleText(t.label, val) : val;
                      const opt = doc.createElement('option');
                      opt.value = val;
                      opt.textContent = lbl;
                      if (val === parsed.target) {
                        opt.selected = true;
                        hasTargetOpt = true;
                      }
                      targetSelect.appendChild(opt);
                    });
                    if (!hasTargetOpt) {
                      const extraOpt = doc.createElement('option');
                      extraOpt.value = parsed.target;
                      extraOpt.textContent = findTargetLabel(parsed.target);
                      extraOpt.selected = true;
                      targetSelect.appendChild(extraOpt);
                    }
                    targetSelect.value = parsed.target;
                    targetSelect.addEventListener('change', () => {
                      commitRulePatch(idx, parsed, { target: targetSelect.value });
                    });
                    info.appendChild(targetSelect);

                    const metricSelect = doc.createElement('select');
                    metricSelect.className = 'ag-rule-inline-select';
                    metricSelect.setAttribute('data-rule-item-metric', `${field.key}:${idx}`);
                    metricSelect.setAttribute('aria-label', t('host.ruleEditor.selectMetric'));
                    let hasMetricOpt = false;
                    metrics.forEach((mItem) => {
                      const val = isPlainObject(mItem) ? String(mItem.value) : String(mItem);
                      const lbl = isPlainObject(mItem) ? pickLocaleText(mItem.label, val) : val;
                      const opt = doc.createElement('option');
                      opt.value = val;
                      opt.textContent = lbl;
                      if (val === parsed.metric) {
                        opt.selected = true;
                        hasMetricOpt = true;
                      }
                      metricSelect.appendChild(opt);
                    });
                    if (!hasMetricOpt) {
                      const extraOpt = doc.createElement('option');
                      extraOpt.value = parsed.metric;
                      extraOpt.textContent = findMetricLabel(parsed.metric);
                      extraOpt.selected = true;
                      metricSelect.appendChild(extraOpt);
                    }
                    metricSelect.value = parsed.metric;
                    metricSelect.addEventListener('change', () => {
                      commitRulePatch(idx, parsed, { metric: metricSelect.value });
                    });
                    info.appendChild(metricSelect);

                    const numInput = doc.createElement('input');
                    numInput.type = 'number';
                    numInput.min = '0';
                    numInput.max = '100';
                    numInput.step = '1';
                    numInput.className = 'ag-rule-inline-num';
                    numInput.value = parsed.threshold;
                    numInput.setAttribute('data-rule-item-threshold', `${field.key}:${idx}`);
                    numInput.setAttribute('aria-label', t('host.ruleEditor.changeThreshold'));
                    numInput.addEventListener('change', () => {
                      const ok = commitRulePatch(idx, parsed, { threshold: numInput.value });
                      if (!ok) numInput.value = parsed.threshold;
                    });
                    info.appendChild(numInput);

                    if (unitSuffix) {
                      const unitSpan = doc.createElement('span');
                      unitSpan.className = 'ag-rule-text';
                      unitSpan.textContent = unitSuffix;
                      info.appendChild(unitSpan);
                    }
                  } else {
                    const dot = doc.createElement('span');
                    dot.className = 'ag-rule-dot';
                    if (parsed.color) dot.style?.setProperty?.('background', parsed.color);
                    info.appendChild(dot);

                    const span = doc.createElement('span');
                    span.className = 'ag-rule-text';
                    span.textContent = parsed.label;
                    info.appendChild(span);
                  }
                  li.appendChild(info);

                  const ops = doc.createElement('div');
                  ops.className = 'ag-rule-ops';
                  const rmBtn = doc.createElement('button');
                  rmBtn.type = 'button';
                  rmBtn.className = 'ag-icon-btn';
                  rmBtn.setAttribute('data-list-remove', `${field.key}:${idx}`);
                  rmBtn.setAttribute('aria-label', t('host.ruleEditor.removeAria', { label: parsed.label }));
                  rmBtn.appendChild(createIconEl('close'));
                  rmBtn.addEventListener('click', () => {
                    const nextArr = arr.filter((_, i) => i !== idx);
                    void commitFieldValue(field, nextArr);
                  });
                  ops.appendChild(rmBtn);
                  li.appendChild(ops);
                  attachSortableItem({
                    containerEl: rulesList,
                    itemEl: li,
                    listKey: draftKey,
                    index: idx,
                    itemCount: arr.length,
                    itemLabel: parsed.label,
                    onReorder: (fromIdx, toIdx) => commitListReorder(fromIdx, toIdx)
                  });
                  rulesList.appendChild(li);
                });
                attachSortableContainer(rulesList, {
                  listKey: draftKey,
                  itemCount: arr.length,
                  onReorder: (fromIdx, toIdx) => commitListReorder(fromIdx, toIdx)
                });
                applyPendingFlipAndFocus(rulesList, draftKey);
              }
              listWrap.appendChild(rulesList);

              const defRule = isPlainObject(editor.defaultRule) ? editor.defaultRule : {};
              const firstTarget = targets[0] ? (isPlainObject(targets[0]) ? targets[0].value : targets[0]) : 'any';
              const firstMetric = metrics[0] ? (isPlainObject(metrics[0]) ? metrics[0].value : metrics[0]) : 'remaining<=';
              const firstColor = colors[0] ? normalizeHexColor(isPlainObject(colors[0]) ? colors[0].value : colors[0]) : '#ef4444';
              const draft = state.ruleDrafts.get(draftKey) || {
                target: String(defRule.target || firstTarget),
                metric: String(defRule.metric || firstMetric),
                threshold: String(defRule.threshold ?? 20),
                color: normalizeHexColor(defRule.color || firstColor) || '#ef4444'
              };
              state.ruleDrafts.set(draftKey, draft);

              const builder = doc.createElement('div');
              builder.className = 'ag-rule-builder';

              const condRow = doc.createElement('div');
              condRow.className = 'ag-rule-builder-row';

              const targetSel = doc.createElement('select');
              targetSel.className = 'settings-input';
              targetSel.setAttribute('data-rule-target', field.key);
              targetSel.setAttribute('aria-label', t('host.ruleEditor.targetAria', { label: labelText }));
              for (const t of targets) {
                const opt = doc.createElement('option');
                const tVal = isPlainObject(t) ? String(t.value) : String(t);
                opt.value = tVal;
                opt.textContent = isPlainObject(t) ? pickLocaleText(t.label, tVal) : tVal;
                if (tVal === draft.target) opt.selected = true;
                targetSel.appendChild(opt);
              }
              targetSel.value = draft.target;
              targetSel.addEventListener('change', () => {
                draft.target = targetSel.value;
              });
              condRow.appendChild(targetSel);

              const metricSel = doc.createElement('select');
              metricSel.className = 'settings-input';
              metricSel.setAttribute('data-rule-metric', field.key);
              metricSel.setAttribute('aria-label', t('host.ruleEditor.metricAria', { label: labelText }));
              for (const m of metrics) {
                const opt = doc.createElement('option');
                const mVal = isPlainObject(m) ? String(m.value) : String(m);
                opt.value = mVal;
                opt.textContent = isPlainObject(m) ? pickLocaleText(m.label, mVal) : mVal;
                if (mVal === draft.metric) opt.selected = true;
                metricSel.appendChild(opt);
              }
              metricSel.value = draft.metric;
              metricSel.addEventListener('change', () => {
                draft.metric = metricSel.value;
              });
              condRow.appendChild(metricSel);

              const thrInput = doc.createElement('input');
              thrInput.type = 'number';
              thrInput.min = '0';
              thrInput.max = '100';
              thrInput.className = 'settings-input ag-rule-threshold';
              thrInput.value = String(draft.threshold);
              thrInput.setAttribute('data-rule-threshold', field.key);
              thrInput.setAttribute('aria-label', t('host.ruleEditor.thresholdAria', { label: labelText }));
              thrInput.addEventListener('input', () => {
                draft.threshold = thrInput.value;
              });
              thrInput.addEventListener('change', () => {
                draft.threshold = thrInput.value;
              });
              condRow.appendChild(thrInput);

              const unitEl = doc.createElement('span');
              unitEl.className = 'ag-sv-row-desc';
              unitEl.textContent = unitSuffix;
              condRow.appendChild(unitEl);
              builder.appendChild(condRow);

              const colorRow = doc.createElement('div');
              colorRow.className = 'ag-rule-builder-row';
              const swatchesWrap = doc.createElement('div');
              swatchesWrap.className = 'ag-rule-swatches';
              const swatchBtns = [];

              const colorInput = doc.createElement('input');
              colorInput.type = 'color';
              colorInput.className = 'ag-rule-color-picker';
              colorInput.value = normalizeHexColor(draft.color) || '#ef4444';
              colorInput.setAttribute('data-rule-color', field.key);
              colorInput.setAttribute('aria-label', t('host.ruleEditor.colorAria', { label: labelText }));

              const syncSwatchActive = (hex) => {
                const norm = normalizeHexColor(hex);
                for (const b of swatchBtns) {
                  const pHex = b.getAttribute('data-rule-color-hex');
                  b.setAttribute('data-active', pHex === norm ? 'true' : 'false');
                }
                if (norm) colorInput.value = norm;
              };

              for (const c of colors) {
                const rawHex = isPlainObject(c) ? c.value : c;
                const hex = normalizeHexColor(rawHex);
                if (!hex) continue;
                const cLabel = isPlainObject(c) ? pickLocaleText(c.label, hex) : hex;
                const sw = doc.createElement('button');
                sw.type = 'button';
                sw.className = 'ag-rule-swatch';
                sw.title = cLabel;
                sw.setAttribute('aria-label', cLabel);
                sw.setAttribute('data-rule-color-hex', hex);
                sw.setAttribute('data-rule-color-preset', `${field.key}:${hex}`);
                sw.setAttribute('data-active', normalizeHexColor(draft.color) === hex ? 'true' : 'false');
                sw.style?.setProperty?.('background', hex);
                sw.addEventListener('click', () => {
                  draft.color = hex;
                  syncSwatchActive(hex);
                });
                swatchBtns.push(sw);
                swatchesWrap.appendChild(sw);
              }
              colorRow.appendChild(swatchesWrap);

              colorInput.addEventListener('input', () => {
                const hex = normalizeHexColor(colorInput.value);
                if (hex) {
                  draft.color = hex;
                  syncSwatchActive(hex);
                }
              });
              colorInput.addEventListener('change', () => {
                const hex = normalizeHexColor(colorInput.value);
                if (hex) {
                  draft.color = hex;
                  syncSwatchActive(hex);
                }
              });
              colorRow.appendChild(colorInput);

              const addBtn = doc.createElement('button');
              addBtn.type = 'button';
              addBtn.className = 'ag-btn';
              addBtn.setAttribute('data-list-add', field.key);
              addBtn.appendChild(createIconEl('plus'));
              const addLbl = doc.createElement('span');
              addLbl.textContent = t('host.ruleEditor.addRule');
              addBtn.appendChild(addLbl);
              addBtn.addEventListener('click', () => {
                const tVal = String(targetSel.value || draft.target || firstTarget).trim();
                const mVal = String(metricSel.value || draft.metric || firstMetric).trim();
                const rawNum = Number(thrInput.value ?? draft.threshold);
                const cHex = normalizeHexColor(colorInput.value || draft.color);
                if (!tVal || !mVal || !Number.isFinite(rawNum) || !cHex) return;
                const clamped = Math.max(0, Math.min(100, Number(rawNum.toFixed(1))));
                const serialized = `${tVal}:${mVal}${clamped}:${cHex}`;
                void commitFieldValue(field, [...arr, serialized]);
              });
              colorRow.appendChild(addBtn);
              builder.appendChild(colorRow);

              listWrap.appendChild(builder);
              fRow.appendChild(listWrap);
            } else if (editorKind === 'command-preset') {
              fRow.appendChild(fTop);
              const listWrap = doc.createElement('div');
              listWrap.className = 'ag-list-editor ag-cmd-editor';
              listWrap.setAttribute('data-setting-list', field.key);
              listWrap.setAttribute('data-cmd-editor', field.key);

              const activeEdit = state.commandEdits.get(draftKey) || null;
              const cmdList = doc.createElement('div');
              cmdList.className = 'ag-cmd-list';
              if (arr.length === 0) {
                const emptyNote = doc.createElement('div');
                emptyNote.className = 'ag-cmd-empty';
                emptyNote.textContent = t('host.cmdEditor.empty');
                cmdList.appendChild(emptyNote);
              } else {
                arr.forEach((rawItem, idx) => {
                  const parsed = parseCommandPresetItem(rawItem);
                  const isEditingThis = Boolean(activeEdit && activeEdit.idx === idx);

                  if (isEditingThis) {
                    const editLi = doc.createElement('div');
                    editLi.className = 'ag-list-item ag-cmd-item ag-cmd-item-editing';
                    editLi.setAttribute('data-cmd-editing', `${field.key}:${idx}`);

                    const editGrid = doc.createElement('div');
                    editGrid.className = 'ag-cmd-builder-grid';

                    const editNameInput = doc.createElement('input');
                    editNameInput.type = 'text';
                    editNameInput.className = 'settings-input ag-cmd-name-input';
                    editNameInput.placeholder = editor?.namePlaceholder ? pickLocaleText(editor.namePlaceholder, t('host.cmdEditor.btnName')) : t('host.cmdEditor.btnName');
                    editNameInput.value = activeEdit.name ?? parsed.name;
                    editNameInput.setAttribute('data-cmd-edit-name', `${field.key}:${idx}`);
                    editNameInput.setAttribute('aria-label', t('host.cmdEditor.editNameAria', { name: parsed.name }));
                    editNameInput.addEventListener('input', () => { activeEdit.name = editNameInput.value; });

                    const editCmdInput = doc.createElement('input');
                    editCmdInput.type = 'text';
                    editCmdInput.className = 'settings-input ag-cmd-command-input';
                    editCmdInput.placeholder = editor?.commandPlaceholder ? pickLocaleText(editor.commandPlaceholder, t('host.cmdEditor.enterAnyCmd')) : t('host.cmdEditor.enterAnyCmd');
                    editCmdInput.value = activeEdit.command ?? parsed.command;
                    editCmdInput.setAttribute('data-cmd-edit-command', `${field.key}:${idx}`);
                    editCmdInput.setAttribute('aria-label', t('host.cmdEditor.editCmdAria', { name: parsed.name }));
                    editCmdInput.addEventListener('input', () => { activeEdit.command = editCmdInput.value; });

                    editGrid.appendChild(editNameInput);
                    editGrid.appendChild(editCmdInput);
                    editLi.appendChild(editGrid);

                    const editActions = doc.createElement('div');
                    editActions.className = 'ag-cmd-edit-actions';

                    const cancelBtn = doc.createElement('button');
                    cancelBtn.type = 'button';
                    cancelBtn.className = 'ag-btn';
                    cancelBtn.setAttribute('data-cmd-edit-cancel', `${field.key}:${idx}`);
                    cancelBtn.textContent = t('host.common.cancel');
                    cancelBtn.addEventListener('click', () => {
                      state.commandEdits.delete(draftKey);
                      state.fieldErrors.delete(`${p.id}:${field.key}`);
                      renderSettingsBody();
                    });

                    const saveEditBtn = doc.createElement('button');
                    saveEditBtn.type = 'button';
                    saveEditBtn.className = 'ag-btn ag-btn-primary';
                    saveEditBtn.setAttribute('data-cmd-edit-save', `${field.key}:${idx}`);
                    saveEditBtn.textContent = t('host.common.save');

                    const commitInlineEdit = () => {
                      const nextCmd = String(editCmdInput.value || activeEdit.command || '').trim();
                      if (!nextCmd) {
                        state.fieldErrors.set(`${p.id}:${field.key}`, t('host.cmdEditor.errEmptyCmd'));
                        renderSettingsBody();
                        return;
                      }
                      const rawName = String(editNameInput.value || activeEdit.name || '').trim();
                      const nextName = rawName || (nextCmd.split(/\s+/)[0] || parsed.name || t('host.cmdEditor.defaultCmdName'));
                      const nextArr = arr.map((item, i) => {
                        if (i !== idx) return item;
                        const cur = parseCommandPresetItem(item);
                        return JSON.stringify({
                          name: nextName,
                          command: nextCmd,
                          pinToTopbar: cur.pinToTopbar
                        });
                      });
                      state.commandEdits.delete(draftKey);
                      state.fieldErrors.delete(`${p.id}:${field.key}`);
                      void commitFieldValue(field, nextArr);
                    };

                    saveEditBtn.addEventListener('click', commitInlineEdit);
                    editNameInput.addEventListener('keydown', (e) => {
                      if (e?.key === 'Enter') commitInlineEdit();
                      else if (e?.key === 'Escape') {
                        state.commandEdits.delete(draftKey);
                        state.fieldErrors.delete(`${p.id}:${field.key}`);
                        renderSettingsBody();
                      }
                    });
                    editCmdInput.addEventListener('keydown', (e) => {
                      if (e?.key === 'Enter') commitInlineEdit();
                      else if (e?.key === 'Escape') {
                        state.commandEdits.delete(draftKey);
                        state.fieldErrors.delete(`${p.id}:${field.key}`);
                        renderSettingsBody();
                      }
                    });

                    editActions.appendChild(cancelBtn);
                    editActions.appendChild(saveEditBtn);
                    editLi.appendChild(editActions);
                    cmdList.appendChild(editLi);
                    return;
                  }

                  const li = doc.createElement('div');
                  li.className = 'ag-list-item ag-cmd-item';
                  li.setAttribute('data-cmd-item', `${field.key}:${idx}`);

                  const info = doc.createElement('div');
                  info.className = 'ag-cmd-info';
                  const nameEl = doc.createElement('span');
                  nameEl.className = 'ag-cmd-name';
                  nameEl.textContent = parsed.name;
                  const codeEl = doc.createElement('code');
                  codeEl.className = 'ag-cmd-code';
                  codeEl.textContent = parsed.command;
                  info.appendChild(nameEl);
                  info.appendChild(codeEl);
                  info.addEventListener('dblclick', () => {
                    state.commandEdits.set(draftKey, { idx, name: parsed.name, command: parsed.command });
                    renderSettingsBody();
                  });
                  li.appendChild(info);

                  const ops = doc.createElement('div');
                  ops.className = 'ag-rule-ops';

                  const editBtn = doc.createElement('button');
                  editBtn.type = 'button';
                  editBtn.className = 'ag-icon-btn';
                  editBtn.setAttribute('data-cmd-edit', `${field.key}:${idx}`);
                  editBtn.setAttribute('aria-label', t('host.cmdEditor.editAria', { name: parsed.name }));
                  editBtn.setAttribute('title', t('host.cmdEditor.editTitle'));
                  editBtn.appendChild(createIconEl('pencil'));
                  editBtn.addEventListener('click', () => {
                    state.commandEdits.set(draftKey, { idx, name: parsed.name, command: parsed.command });
                    renderSettingsBody();
                  });
                  ops.appendChild(editBtn);

                  if (editor?.allowPinToTopbar !== false) {
                    const pinBtn = doc.createElement('button');
                    pinBtn.type = 'button';
                    pinBtn.className = 'ag-pin-btn';
                    pinBtn.setAttribute('data-cmd-pin-toggle', `${field.key}:${idx}`);
                    pinBtn.setAttribute('data-pinned', parsed.pinToTopbar ? 'true' : 'false');
                    pinBtn.setAttribute('title', parsed.pinToTopbar ? t('host.cmdEditor.pinnedTip') : t('host.cmdEditor.menuTip'));
                    pinBtn.appendChild(createIconEl(parsed.pinToTopbar ? 'pinFilled' : 'pin'));
                    const pinLbl = doc.createElement('span');
                    pinLbl.textContent = parsed.pinToTopbar ? t('host.cmdEditor.topbarLabel') : t('host.cmdEditor.menuLabel');
                    pinBtn.appendChild(pinLbl);
                    pinBtn.addEventListener('click', () => {
                      const nextArr = arr.map((item, i) => {
                        if (i !== idx) return item;
                        const cur = parseCommandPresetItem(item);
                        return JSON.stringify({
                          name: cur.name,
                          command: cur.command,
                          pinToTopbar: !cur.pinToTopbar
                        });
                      });
                      void commitFieldValue(field, nextArr);
                    });
                    ops.appendChild(pinBtn);
                  }

                  const rmBtn = doc.createElement('button');
                  rmBtn.type = 'button';
                  rmBtn.className = 'ag-icon-btn';
                  rmBtn.setAttribute('data-list-remove', `${field.key}:${idx}`);
                  rmBtn.setAttribute('aria-label', t('host.ruleEditor.removeAria', { label: parsed.name }));
                  rmBtn.appendChild(createIconEl('close'));
                  rmBtn.addEventListener('click', () => {
                    state.commandEdits.delete(draftKey);
                    const nextArr = arr.filter((_, i) => i !== idx);
                    void commitFieldValue(field, nextArr);
                  });
                  ops.appendChild(rmBtn);
                  li.appendChild(ops);
                  attachSortableItem({
                    containerEl: cmdList,
                    itemEl: li,
                    listKey: draftKey,
                    index: idx,
                    itemCount: arr.length,
                    disabled: Boolean(activeEdit),
                    disabledReason: activeEdit ? t('host.cmdEditor.finishEditFirst') : '',
                    itemLabel: parsed.name,
                    onReorder: (fromIdx, toIdx) => commitListReorder(fromIdx, toIdx, () => {
                      state.commandEdits.delete(draftKey);
                    })
                  });
                  cmdList.appendChild(li);
                });
                attachSortableContainer(cmdList, {
                  listKey: draftKey,
                  itemCount: arr.length,
                  disabled: Boolean(activeEdit),
                  onReorder: (fromIdx, toIdx) => commitListReorder(fromIdx, toIdx, () => {
                    state.commandEdits.delete(draftKey);
                  })
                });
                applyPendingFlipAndFocus(cmdList, draftKey);
              }
              listWrap.appendChild(cmdList);

              const cmdDraft = state.commandDrafts.get(draftKey) || { name: '', command: '', pinToTopbar: true };
              state.commandDrafts.set(draftKey, cmdDraft);

              const builder = doc.createElement('div');
              builder.className = 'ag-rule-builder ag-cmd-builder';

              const row1 = doc.createElement('div');
              row1.className = 'ag-cmd-builder-grid';

              const nameInput = doc.createElement('input');
              nameInput.type = 'text';
              nameInput.className = 'settings-input ag-cmd-name-input';
              nameInput.placeholder = editor?.namePlaceholder ? pickLocaleText(editor.namePlaceholder, t('host.cmdEditor.btnName')) : t('host.cmdEditor.btnNameHint');
              nameInput.value = cmdDraft.name || '';
              nameInput.setAttribute('data-cmd-name', field.key);
              nameInput.setAttribute('aria-label', t('host.cmdEditor.nameAria', { label: labelText }));
              nameInput.addEventListener('input', () => { cmdDraft.name = nameInput.value; });
              nameInput.addEventListener('change', () => { cmdDraft.name = nameInput.value; });

              const cmdInput = doc.createElement('input');
              cmdInput.type = 'text';
              cmdInput.className = 'settings-input ag-cmd-command-input';
              cmdInput.placeholder = editor?.commandPlaceholder ? pickLocaleText(editor.commandPlaceholder, t('host.cmdEditor.enterAnyCmdDots')) : t('host.cmdEditor.enterAnyCmdHint');
              cmdInput.value = cmdDraft.command || '';
              cmdInput.setAttribute('data-cmd-command', field.key);
              cmdInput.setAttribute('aria-label', t('host.cmdEditor.cmdAria', { label: labelText }));
              cmdInput.addEventListener('input', () => { cmdDraft.command = cmdInput.value; });
              cmdInput.addEventListener('change', () => { cmdDraft.command = cmdInput.value; });

              row1.appendChild(nameInput);
              row1.appendChild(cmdInput);
              builder.appendChild(row1);

              const row2 = doc.createElement('div');
              row2.className = 'ag-cmd-builder-row ag-cmd-builder-actions';

              const pinCheckWrap = doc.createElement('label');
              pinCheckWrap.className = 'ag-cmd-pin-label';
              const pinToggle = doc.createElement('span');
              pinToggle.className = 'ag-toggle-label';
              const pinCheck = doc.createElement('input');
              pinCheck.type = 'checkbox';
              pinCheck.checked = cmdDraft.pinToTopbar !== false;
              pinCheck.setAttribute('data-cmd-pin', field.key);
              pinCheck.addEventListener('change', () => {
                cmdDraft.pinToTopbar = Boolean(pinCheck.checked);
              });
              pinToggle.appendChild(pinCheck);
              const pinText = doc.createElement('span');
              pinText.textContent = t('host.cmdEditor.showOnTopbar');
              pinCheckWrap.appendChild(pinToggle);
              pinCheckWrap.appendChild(pinText);
              if (editor?.allowPinToTopbar !== false) {
                row2.appendChild(pinCheckWrap);
              }

              const addBtn = doc.createElement('button');
              addBtn.type = 'button';
              addBtn.className = 'ag-btn';
              addBtn.setAttribute('data-list-add', field.key);
              addBtn.appendChild(createIconEl('plus'));
              const addLbl = doc.createElement('span');
              addLbl.textContent = t('host.cmdEditor.addCmd');
              addBtn.appendChild(addLbl);

              const handleAddCmd = () => {
                const rawCmd = String(cmdInput.value || cmdDraft.command || '').trim();
                if (!rawCmd) {
                  state.fieldErrors.set(`${p.id}:${field.key}`, t('host.cmdEditor.errEmptyCmd'));
                  renderSettingsBody();
                  return;
                }
                const rawName = String(nameInput.value || cmdDraft.name || '').trim();
                const finalName = rawName || (rawCmd.split(/\s+/)[0] || t('host.cmdEditor.defaultCmdName'));
                const pin = editor?.allowPinToTopbar === false ? true : Boolean(pinCheck.checked);
                const serialized = JSON.stringify({ name: finalName, command: rawCmd, pinToTopbar: pin });
                state.commandDrafts.set(draftKey, { name: '', command: '', pinToTopbar: true });
                state.fieldErrors.delete(`${p.id}:${field.key}`);
                void commitFieldValue(field, [...arr, serialized]);
              };
              addBtn.addEventListener('click', handleAddCmd);
              nameInput.addEventListener('keydown', (e) => { if (e?.key === 'Enter') handleAddCmd(); });
              cmdInput.addEventListener('keydown', (e) => { if (e?.key === 'Enter') handleAddCmd(); });
              row2.appendChild(addBtn);
              builder.appendChild(row2);

              listWrap.appendChild(builder);
              fRow.appendChild(listWrap);
            } else if (editorKind === 'ordered-preset-list') {
              const presets = Array.isArray(editor.presets) ? editor.presets : [];
              const presetById = new Map();
              for (const pr of presets) {
                if (pr && typeof pr.id === 'string' && pr.id.trim()) {
                  presetById.set(pr.id.trim(), pr);
                }
              }

              const parsePresetEntry = (rawEntry) => {
                const rawStr = String(rawEntry || '').trim();
                if (!rawStr) return null;
                if (rawStr.startsWith('{')) {
                  try {
                    const obj = JSON.parse(rawStr);
                    if (obj && typeof obj === 'object') {
                      const id = String(obj.id || '').trim() || `custom_${Math.random().toString(36).slice(2, 8)}`;
                      return {
                        id,
                        label: String(obj.label || id),
                        text: String(obj.text || ''),
                        tag: obj.tag ? String(obj.tag) : '',
                        description: obj.description ? String(obj.description) : '',
                        source: obj.source ? String(obj.source) : '',
                        autoSend: Boolean(obj.autoSend),
                        isCustom: !presetById.has(id)
                      };
                    }
                  } catch {}
                }
                const preset = presetById.get(rawStr);
                if (preset) {
                  return {
                    id: preset.id,
                    label: pickLocaleText(preset.label, preset.id),
                    tag: preset.tag ? pickLocaleText(preset.tag, '') : '',
                    description: preset.description ? pickLocaleText(preset.description, '') : '',
                    text: String(preset.text || ''),
                    autoSend: Boolean(preset.autoSend),
                    isCustom: false
                  };
                }
                return {
                  id: rawStr,
                  label: rawStr,
                  text: rawStr,
                  autoSend: false,
                  isCustom: true
                };
              };

              if (Array.isArray(field.default)) {
                const resetBtn = doc.createElement('button');
                resetBtn.type = 'button';
                resetBtn.className = 'ag-btn';
                resetBtn.setAttribute('data-preset-reset', field.key);
                resetBtn.textContent = t('host.field.resetDefault');
                resetBtn.addEventListener('click', () => {
                  void commitFieldValue(field, [...field.default]);
                });
                fTop.appendChild(resetBtn);
              }
              fRow.appendChild(fTop);

              const listWrap = doc.createElement('div');
              listWrap.className = 'ag-list-editor ag-preset-editor';
              listWrap.setAttribute('data-setting-list', field.key);
              listWrap.setAttribute('data-preset-editor', field.key);

              const activeList = doc.createElement('div');
              activeList.className = 'ag-preset-active-list';
              const activeIds = new Set();
              const activeTexts = new Set();

              if (arr.length === 0) {
                const emptyNote = doc.createElement('div');
                emptyNote.className = 'ag-sv-row-desc';
                emptyNote.textContent = t('host.promptEditor.empty');
                activeList.appendChild(emptyNote);
              } else {
                arr.forEach((rawEntry, idx) => {
                  const parsed = parsePresetEntry(rawEntry);
                  if (parsed?.id) activeIds.add(parsed.id);
                  if (parsed?.text && parsed.text.trim()) activeTexts.add(parsed.text.trim());
                  const li = doc.createElement('div');
                  li.className = 'ag-list-item ag-preset-item';
                  li.setAttribute('data-preset-item', `${field.key}:${idx}`);
                  li.setAttribute('data-preset-id', parsed?.id || '');

                  const info = doc.createElement('div');
                  info.className = 'ag-preset-info';
                  const lblSpan = doc.createElement('span');
                  lblSpan.className = 'ag-preset-label';
                  lblSpan.textContent = parsed ? parsed.label : String(rawEntry);
                  info.appendChild(lblSpan);

                  const metaText = parsed?.tag || (parsed?.isCustom ? (parsed.autoSend ? t('host.promptEditor.customAutoSend') : t('host.promptEditor.custom')) : '');
                  if (metaText) {
                    const chip = doc.createElement('span');
                    chip.className = 'ag-chip';
                    chip.textContent = metaText;
                    info.appendChild(chip);
                  }
                  if (parsed?.isCustom && parsed?.text) {
                    const preview = doc.createElement('span');
                    preview.className = 'ag-preset-preview';
                    preview.textContent = t('host.promptEditor.actualFill', { text: parsed.text });
                    preview.setAttribute('title', parsed.description ? `${parsed.description}\n${t('host.promptEditor.actualFill', { text: parsed.text })}` : t('host.promptEditor.actualFill', { text: parsed.text }));
                    info.appendChild(preview);
                  } else if (parsed?.description) {
                    const preview = doc.createElement('span');
                    preview.className = 'ag-preset-preview';
                    preview.textContent = parsed.description;
                    if (parsed.text) preview.setAttribute('title', t('host.promptEditor.actualFill', { text: parsed.text }));
                    info.appendChild(preview);
                  }
                  li.appendChild(info);

                  const ops = doc.createElement('div');
                  ops.className = 'ag-rule-ops';
                  const rmBtn = doc.createElement('button');
                  rmBtn.type = 'button';
                  rmBtn.className = 'ag-icon-btn';
                  rmBtn.setAttribute('data-list-remove', `${field.key}:${idx}`);
                  rmBtn.setAttribute('aria-label', t('host.promptEditor.removeAria', { name: parsed ? parsed.label : String(rawEntry) }));
                  rmBtn.appendChild(createIconEl('close'));
                  rmBtn.addEventListener('click', () => {
                    const nextArr = arr.filter((_, i) => i !== idx);
                    void commitFieldValue(field, nextArr);
                  });
                  ops.appendChild(rmBtn);
                  li.appendChild(ops);
                  attachSortableItem({
                    containerEl: activeList,
                    itemEl: li,
                    listKey: draftKey,
                    index: idx,
                    itemCount: arr.length,
                    itemLabel: parsed ? parsed.label : String(rawEntry),
                    onReorder: (fromIdx, toIdx) => commitListReorder(fromIdx, toIdx)
                  });
                  activeList.appendChild(li);
                });
                attachSortableContainer(activeList, {
                  listKey: draftKey,
                  itemCount: arr.length,
                  onReorder: (fromIdx, toIdx) => commitListReorder(fromIdx, toIdx)
                });
                applyPendingFlipAndFocus(activeList, draftKey);
              }
              listWrap.appendChild(activeList);

              const availablePresets = presets.filter((pr) => pr && pr.id && !activeIds.has(pr.id));
              if (availablePresets.length > 0) {
                const poolWrap = doc.createElement('div');
                poolWrap.className = 'ag-preset-pool';
                poolWrap.setAttribute('data-preset-pool', field.key);
                const poolTitle = doc.createElement('div');
                poolTitle.className = 'ag-sv-row-desc';
                poolTitle.textContent = t('host.promptEditor.presetPoolTitle');
                poolWrap.appendChild(poolTitle);
                const chipRow = doc.createElement('div');
                chipRow.className = 'ag-preset-pool-chips';
                for (const pr of availablePresets) {
                  const prLbl = pickLocaleText(pr.label, pr.id);
                  const addChip = doc.createElement('button');
                  addChip.type = 'button';
                  addChip.className = 'ag-btn ag-preset-pool-chip';
                  addChip.setAttribute('data-preset-add', `${field.key}:${pr.id}`);
                  const prDesc = pr.description ? pickLocaleText(pr.description, '') : '';
                  if (prDesc) addChip.setAttribute('title', prDesc);
                  addChip.textContent = `+ ${prLbl}`;
                  addChip.addEventListener('click', () => {
                    void commitFieldValue(field, [...arr, pr.id]);
                  });
                  chipRow.appendChild(addChip);
                }
                poolWrap.appendChild(chipRow);
                listWrap.appendChild(poolWrap);
              }

              if (editor.dynamicPresetsCommand) {
                const dynKey = `${p.id}:${field.key}`;
                const dynEntry = state.dynamicPresets.get(dynKey);
                if (!dynEntry?.loaded && !dynEntry?.loading) {
                  void loadDynamicPresets(field, currentValues);
                }

                const dynPoolWrap = doc.createElement('div');
                dynPoolWrap.className = 'ag-preset-pool ag-preset-dynamic-pool';
                dynPoolWrap.setAttribute('data-preset-dynamic-pool', field.key);

                const dynHead = doc.createElement('div');
                dynHead.className = 'ag-preset-pool-head';
                const dynTitle = doc.createElement('div');
                dynTitle.className = 'ag-sv-row-desc';
                dynTitle.textContent = editor.dynamicPoolTitle
                  ? pickLocaleText(editor.dynamicPoolTitle, t('host.promptEditor.dynamicPoolTitle'))
                  : t('host.promptEditor.dynamicPoolTitle');
                dynHead.appendChild(dynTitle);

                if (isPlainObject(editor.dynamicAction) && editor.dynamicAction.command) {
                  const dynAct = editor.dynamicAction;
                  const actId = dynAct.id || dynAct.command;
                  const busyKey = `${p.id}:${actId}`;
                  const actBtn = doc.createElement('button');
                  actBtn.type = 'button';
                  actBtn.className = 'ag-btn';
                  actBtn.setAttribute('data-preset-dynamic-action', field.key);
                  actBtn.setAttribute('data-command-id', dynAct.command);
                  const isRunning = state.actionBusyId === busyKey;
                  actBtn.disabled = Boolean(state.actionBusyId);
                  if (isRunning) {
                    const sp = doc.createElement('span');
                    sp.className = 'ag-spinner';
                    actBtn.appendChild(sp);
                  }
                  const actLblText = pickLocaleText(dynAct.label, dynAct.command);
                  const actLbl = doc.createElement('span');
                  actLbl.textContent = isRunning ? `${actLblText}...` : actLblText;
                  actBtn.appendChild(actLbl);
                  actBtn.addEventListener('click', () => {
                    if (state.actionBusyId) return;
                    state.actionBusyId = busyKey;
                    state.manageToast = { tone: 'info', spinning: true, text: t('host.promptEditor.runningAction', { label: actLblText }) };
                    renderSettingsBody();
                    void (async () => {
                      try {
                        const res = await executeCommand(p.id, dynAct.command, [{ values: currentValues, fieldKey: field.key }]);
                        const payload = (res && isPlainObject(res.result)) ? res.result : res;
                        if (res?.ok === false || payload?.ok === false) {
                          throw new Error(payload?.message || payload?.error || res?.error || 'COMMAND_FAILED');
                        }
                        await loadDynamicPresets(field, currentValues, { force: true });
                        const detailMsg = typeof payload?.message === 'string'
                          ? `: ${payload.message}`
                          : (typeof res?.message === 'string' ? `: ${res.message}` : '');
                        state.manageToast = { tone: 'info', spinning: false, text: t('host.promptEditor.actionDone', { label: actLblText, detail: detailMsg }) };
                      } catch (err) {
                        state.manageToast = { tone: 'error', spinning: false, text: t('host.promptEditor.actionFailed', { label: actLblText, error: err?.message || String(err) }) };
                      } finally {
                        state.actionBusyId = null;
                        if (state.settingsMode !== 'closed') renderSettingsBody();
                      }
                    })();
                  });
                  dynHead.appendChild(actBtn);
                }
                dynPoolWrap.appendChild(dynHead);

                const availableDynamic = (dynEntry?.presets || []).filter((pr) => (
                  pr && pr.id && !activeIds.has(pr.id) && !activeTexts.has(String(pr.text || '').trim())
                ));

                if (dynEntry?.loading && availableDynamic.length === 0) {
                  const loadingHint = doc.createElement('div');
                  loadingHint.className = 'ag-preset-pool-meta';
                  loadingHint.textContent = t('host.promptEditor.loadingDynamic');
                  dynPoolWrap.appendChild(loadingHint);
                } else if (availableDynamic.length > 0) {
                  const dynChipRow = doc.createElement('div');
                  dynChipRow.className = 'ag-preset-pool-chips';
                  for (const pr of availableDynamic) {
                    const prLbl = pickLocaleText(pr.label, pr.id);
                    const prTag = pr.tag ? pickLocaleText(pr.tag, '') : '';
                    const prDesc = pr.description ? pickLocaleText(pr.description, '') : '';
                    const addChip = doc.createElement('button');
                    addChip.type = 'button';
                    addChip.className = 'ag-btn ag-preset-pool-chip';
                    addChip.setAttribute('data-preset-add', `${field.key}:${pr.id}`);
                    addChip.setAttribute('data-preset-dynamic', 'true');
                    addChip.setAttribute('title', t('host.promptEditor.dynamicChipTip', { label: prLbl, text: pr.text, desc: prDesc ? `\n${prDesc}` : '' }));
                    const txtNode = doc.createElement('span');
                    txtNode.textContent = `+ ${prLbl}`;
                    addChip.appendChild(txtNode);
                    if (prTag) {
                      const tagEl = doc.createElement('span');
                      tagEl.className = 'ag-preset-chip-tag';
                      tagEl.textContent = prTag;
                      addChip.appendChild(tagEl);
                    }
                    addChip.addEventListener('click', () => {
                      const serialized = JSON.stringify({
                        id: pr.id,
                        label: prLbl,
                        text: String(pr.text || prLbl),
                        ...(prTag ? { tag: prTag } : {}),
                        ...(prDesc ? { description: prDesc } : {}),
                        source: pr.source || 'dynamic',
                        autoSend: Boolean(pr.autoSend)
                      });
                      void commitFieldValue(field, [...arr, serialized]);
                    });
                    dynChipRow.appendChild(addChip);
                  }
                  dynPoolWrap.appendChild(dynChipRow);
                } else {
                  const emptyHint = doc.createElement('div');
                  emptyHint.className = 'ag-preset-pool-meta';
                  emptyHint.textContent = editor.dynamicEmptyHint
                    ? pickLocaleText(editor.dynamicEmptyHint, t('host.promptEditor.dynamicEmpty'))
                    : t('host.promptEditor.dynamicEmpty');
                  dynPoolWrap.appendChild(emptyHint);
                }

                if (dynEntry?.meta?.sessionsScanned > 0) {
                  const metaHint = doc.createElement('div');
                  metaHint.className = 'ag-preset-pool-meta';
                  const updatedStr = dynEntry.meta.updatedAt
                    ? t('host.promptEditor.updatedAt', { time: String(dynEntry.meta.updatedAt).slice(0, 16).replace('T', ' ') })
                    : '';
                  metaHint.textContent = t('host.promptEditor.scannedMeta', { sessions: dynEntry.meta.sessionsScanned, messages: dynEntry.meta.messagesScanned || 0, updated: updatedStr });
                  dynPoolWrap.appendChild(metaHint);
                }

                listWrap.appendChild(dynPoolWrap);
              }

              if (editor.allowCustom !== false) {
                const pDraft = state.presetDrafts.get(draftKey) || { label: '', text: '', autoSend: false };
                state.presetDrafts.set(draftKey, pDraft);

                const builder = doc.createElement('div');
                builder.className = 'ag-rule-builder ag-preset-builder';

                const row1 = doc.createElement('div');
                row1.className = 'ag-cmd-builder-row';

                const lblInput = doc.createElement('input');
                lblInput.type = 'text';
                lblInput.className = 'settings-input ag-cmd-name-input';
                lblInput.placeholder = editor.labelPlaceholder ? pickLocaleText(editor.labelPlaceholder, t('host.cmdEditor.btnName')) : t('host.promptEditor.labelPlaceholderEx');
                lblInput.value = pDraft.label || '';
                lblInput.setAttribute('data-preset-custom-label', field.key);
                lblInput.setAttribute('aria-label', t('host.cmdEditor.nameAria', { label: labelText }));
                lblInput.addEventListener('input', () => { pDraft.label = lblInput.value; });
                lblInput.addEventListener('change', () => { pDraft.label = lblInput.value; });

                const txtInput = doc.createElement('input');
                txtInput.type = 'text';
                txtInput.className = 'settings-input ag-cmd-command-input';
                txtInput.placeholder = editor.textPlaceholder ? pickLocaleText(editor.textPlaceholder, t('host.promptEditor.textPlaceholder')) : t('host.promptEditor.textPlaceholderEx');
                txtInput.value = pDraft.text || '';
                txtInput.setAttribute('data-preset-custom-text', field.key);
                txtInput.setAttribute('aria-label', t('host.promptEditor.textAria', { label: labelText }));
                txtInput.addEventListener('input', () => { pDraft.text = txtInput.value; });
                txtInput.addEventListener('change', () => { pDraft.text = txtInput.value; });

                row1.appendChild(lblInput);
                row1.appendChild(txtInput);
                builder.appendChild(row1);

                const row2 = doc.createElement('div');
                row2.className = 'ag-cmd-builder-row ag-cmd-builder-actions';

                const autoWrap = doc.createElement('label');
                autoWrap.className = 'ag-cmd-pin-label';
                const autoCheck = doc.createElement('input');
                autoCheck.type = 'checkbox';
                autoCheck.checked = Boolean(pDraft.autoSend);
                autoCheck.setAttribute('data-preset-custom-autosend', field.key);
                autoCheck.addEventListener('change', () => {
                  pDraft.autoSend = Boolean(autoCheck.checked);
                });
                const autoText = doc.createElement('span');
                autoText.textContent = t('host.promptEditor.autoSend');
                autoWrap.appendChild(autoCheck);
                autoWrap.appendChild(autoText);
                row2.appendChild(autoWrap);

                const addCustomBtn = doc.createElement('button');
                addCustomBtn.type = 'button';
                addCustomBtn.className = 'ag-btn';
                addCustomBtn.setAttribute('data-list-add', field.key);
                addCustomBtn.appendChild(createIconEl('plus'));
                const addLbl = doc.createElement('span');
                addLbl.textContent = t('host.promptEditor.addCustom');
                addCustomBtn.appendChild(addLbl);

                const handleAddCustomPreset = () => {
                  const rawLabel = String(lblInput.value || pDraft.label || '').trim();
                  const rawText = String(txtInput.value || pDraft.text || '').trim();
                  if (!rawLabel || !rawText) {
                    state.fieldErrors.set(`${p.id}:${field.key}`, t('host.promptEditor.needBothErr'));
                    renderSettingsBody();
                    return;
                  }
                  const serialized = JSON.stringify({
                    id: `custom_${Date.now().toString(36)}`,
                    label: rawLabel,
                    text: rawText,
                    source: 'custom',
                    autoSend: Boolean(autoCheck.checked)
                  });
                  state.presetDrafts.set(draftKey, { label: '', text: '', autoSend: false });
                  state.fieldErrors.delete(`${p.id}:${field.key}`);
                  void commitFieldValue(field, [...arr, serialized]);
                };
                addCustomBtn.addEventListener('click', handleAddCustomPreset);
                lblInput.addEventListener('keydown', (e) => { if (e?.key === 'Enter') handleAddCustomPreset(); });
                txtInput.addEventListener('keydown', (e) => { if (e?.key === 'Enter') handleAddCustomPreset(); });
                row2.appendChild(addCustomBtn);
                builder.appendChild(row2);

                listWrap.appendChild(builder);
              }
              fRow.appendChild(listWrap);
            } else if (editorKind === 'catalog-filter-sort') {
              const catKey = `${p.id}:${field.key}`;
              const catEntry = state.catalogItems.get(catKey);
              if (!catEntry?.loaded && !catEntry?.loading) {
                void loadCatalogItems(field, currentValues);
              }
              const uiState = state.catalogUiState.get(catKey) || { query: '', dimension: 'all', sortMode: 'custom' };
              state.catalogUiState.set(catKey, uiState);

              const sortModeKey = typeof editor.sortModeKey === 'string' && editor.sortModeKey.trim()
                ? editor.sortModeKey.trim()
                : '';
              const sortModeField = sortModeKey ? fields.find((f) => f.key === sortModeKey) : null;
              const activeSortMode = sortModeKey && typeof currentValues[sortModeKey] === 'string'
                ? currentValues[sortModeKey]
                : (uiState.sortMode || 'custom');

              const headerBtns = doc.createElement('div');
              headerBtns.className = 'ag-catalog-head-actions';

              const refreshBtn = doc.createElement('button');
              refreshBtn.type = 'button';
              refreshBtn.className = 'ag-btn';
              refreshBtn.setAttribute('data-catalog-refresh', field.key);
              refreshBtn.appendChild(createIconEl('refresh'));
              const refLbl = doc.createElement('span');
              refLbl.textContent = catEntry?.loading ? t('host.modelOrder.loading') : t('host.common.refresh');
              refreshBtn.appendChild(refLbl);
              refreshBtn.disabled = Boolean(catEntry?.loading);
              refreshBtn.addEventListener('click', () => {
                void loadCatalogItems(field, currentValues, { force: true });
              });
              headerBtns.appendChild(refreshBtn);

              if (Array.isArray(field.default)) {
                const resetBtn = doc.createElement('button');
                resetBtn.type = 'button';
                resetBtn.className = 'ag-btn';
                resetBtn.setAttribute('data-catalog-reset', field.key);
                resetBtn.textContent = t('host.field.resetDefault');
                resetBtn.addEventListener('click', () => {
                  state.catalogUiState.set(catKey, { query: '', dimension: 'all', sortMode: 'custom' });
                  const extra = sortModeField
                    ? { [sortModeField.key]: typeof sortModeField.default === 'string' ? sortModeField.default : 'custom' }
                    : null;
                  void commitFieldValue(field, [...field.default], extra);
                });
                headerBtns.appendChild(resetBtn);
              }
              fTop.appendChild(headerBtns);
              fRow.appendChild(fTop);

              const listWrap = doc.createElement('div');
              listWrap.className = 'ag-list-editor ag-catalog-editor';
              listWrap.setAttribute('data-setting-list', field.key);
              listWrap.setAttribute('data-catalog-editor', field.key);

              const controlsBar = doc.createElement('div');
              controlsBar.className = 'ag-catalog-controls';

              const searchInput = doc.createElement('input');
              searchInput.type = 'text';
              searchInput.className = 'settings-input ag-catalog-search';
              searchInput.placeholder = t('host.modelOrder.filterPlaceholder');
              searchInput.value = uiState.query || '';
              searchInput.setAttribute('data-catalog-search', field.key);
              searchInput.setAttribute('aria-label', t('host.modelOrder.filterAria', { label: labelText }));
              controlsBar.appendChild(searchInput);

              const sortOptions = Array.isArray(editor.sortOptions) && editor.sortOptions.length > 0
                ? editor.sortOptions
                : [
                    { value: 'custom', label: t('host.modelOrder.sortCustom') },
                    { value: 'name_asc', label: t('host.modelOrder.sortNameAsc') },
                    { value: 'name_desc', label: t('host.modelOrder.sortNameDesc') },
                    { value: 'provider', label: t('host.modelOrder.sortProvider') },
                    { value: 'frequency', label: t('host.modelOrder.sortFrequency') }
                  ];
              const sortSelect = doc.createElement('select');
              sortSelect.className = 'settings-input ag-catalog-sort-select';
              sortSelect.setAttribute('data-catalog-sort', field.key);
              sortSelect.setAttribute('aria-label', t('host.modelOrder.sortAria', { label: labelText }));
              for (const sOpt of sortOptions) {
                const o = doc.createElement('option');
                o.value = String(sOpt.value);
                o.textContent = pickLocaleText(sOpt.label, String(sOpt.value));
                if (o.value === activeSortMode) o.selected = true;
                sortSelect.appendChild(o);
              }
              sortSelect.value = activeSortMode;
              controlsBar.appendChild(sortSelect);

              const resetFilterBtn = doc.createElement('button');
              resetFilterBtn.type = 'button';
              resetFilterBtn.className = 'ag-btn';
              resetFilterBtn.setAttribute('data-catalog-filter-reset', field.key);
              resetFilterBtn.textContent = t('host.discover.resetFilters');
              setHidden(resetFilterBtn, !uiState.query && uiState.dimension === 'all');
              controlsBar.appendChild(resetFilterBtn);

              listWrap.appendChild(controlsBar);

              const dimensions = Array.isArray(editor.filterDimensions) && editor.filterDimensions.length > 0
                ? editor.filterDimensions
                : [
                    { id: 'all', label: t('host.modelOrder.filterAll') },
                    { id: 'visible', label: t('host.modelOrder.filterVisible') },
                    { id: 'hidden', label: t('host.modelOrder.filterHidden') }
                  ];
              const dimBar = doc.createElement('div');
              dimBar.className = 'ag-catalog-dims';
              const dimButtons = new Map();
              for (const dim of dimensions) {
                const dBtn = doc.createElement('button');
                dBtn.type = 'button';
                dBtn.className = 'ag-btn ag-catalog-dim-btn';
                dBtn.setAttribute('data-catalog-dim', `${field.key}:${dim.id}`);
                dBtn.setAttribute('data-active', uiState.dimension === dim.id ? 'true' : 'false');
                dBtn.textContent = pickLocaleText(dim.label, dim.id);
                dimButtons.set(dim.id, dBtn);
                dimBar.appendChild(dBtn);
              }
              listWrap.appendChild(dimBar);

              const summaryLine = doc.createElement('div');
              summaryLine.className = 'ag-sv-row-desc ag-catalog-summary';
              summaryLine.setAttribute('data-catalog-summary', field.key);
              listWrap.appendChild(summaryLine);

              const rowsContainer = doc.createElement('div');
              rowsContainer.className = 'ag-catalog-rows';
              rowsContainer.setAttribute('data-catalog-rows', field.key);
              listWrap.appendChild(rowsContainer);

              const parseFilterOrderState = (rawList) => {
                const hiddenSet = new Set();
                const orderedIds = [];
                const seenIds = new Set();
                for (const entry of (Array.isArray(rawList) ? rawList : [])) {
                  const s = String(entry || '').trim();
                  if (!s) continue;
                  if (s.startsWith('!')) {
                    const hid = s.slice(1).trim();
                    if (hid) hiddenSet.add(hid);
                  } else if (!seenIds.has(s)) {
                    seenIds.add(s);
                    orderedIds.push(s);
                  }
                }
                return { hiddenSet, orderedIds };
              };

              const serializeFilterOrderState = (orderedIds, hiddenSet) => {
                const out = [];
                for (const id of orderedIds) {
                  if (id && !hiddenSet.has(id)) out.push(id);
                }
                for (const hid of hiddenSet) {
                  if (hid) out.push(`!${hid}`);
                }
                return out;
              };

              const buildMergedCatalog = () => {
                const { hiddenSet, orderedIds } = parseFilterOrderState(arr);
                const byId = new Map();
                const naturalOrder = [];
                for (const it of (catEntry?.items || [])) {
                  if (!byId.has(it.id)) {
                    byId.set(it.id, { ...it });
                    naturalOrder.push(it.id);
                  }
                }
                for (const id of [...orderedIds, ...Array.from(hiddenSet)]) {
                  if (!byId.has(id)) {
                    byId.set(id, { id, label: id, category: 'other', description: '', frequency: 0 });
                    naturalOrder.push(id);
                  }
                }
                const customRank = new Map();
                orderedIds.forEach((id, i) => customRank.set(id, i));
                const providerOrder = { gemini: 0, claude: 1, openai: 2, orchestrator: 3, other: 4 };

                const allItems = naturalOrder.map((id, natIdx) => ({
                  ...byId.get(id),
                  hidden: hiddenSet.has(id),
                  natIdx
                }));

                const mode = activeSortMode;
                allItems.sort((a, b) => {
                  if (mode === 'name_asc') return a.label.localeCompare(b.label, 'zh-CN');
                  if (mode === 'name_desc') return b.label.localeCompare(a.label, 'zh-CN');
                  if (mode === 'provider') {
                    const pa = providerOrder[a.category] ?? 99;
                    const pb = providerOrder[b.category] ?? 99;
                    if (pa !== pb) return pa - pb;
                    return a.label.localeCompare(b.label, 'zh-CN');
                  }
                  if (mode === 'frequency') {
                    const diff = (b.frequency || 0) - (a.frequency || 0);
                    if (diff !== 0) return diff;
                    return a.label.localeCompare(b.label, 'zh-CN');
                  }
                  const ra = customRank.has(a.id) ? customRank.get(a.id) : 1e6 + a.natIdx;
                  const rb = customRank.has(b.id) ? customRank.get(b.id) : 1e6 + b.natIdx;
                  return ra - rb;
                });

                return { allItems, hiddenSet, orderedIds };
              };

              const renderCatalogRows = () => {
                clearElement(rowsContainer);
                const curQuery = String(uiState.query || '').trim().toLowerCase();
                const curDim = uiState.dimension || 'all';
                setHidden(resetFilterBtn, !curQuery && curDim === 'all');
                for (const [dId, btn] of dimButtons.entries()) {
                  btn.setAttribute('data-active', curDim === dId ? 'true' : 'false');
                }

                if (catEntry?.loading && (!catEntry.items || catEntry.items.length === 0)) {
                  const loadingEl = doc.createElement('div');
                  loadingEl.className = 'ag-sv-row-desc';
                  loadingEl.textContent = t('host.modelOrder.loadingList');
                  rowsContainer.appendChild(loadingEl);
                  summaryLine.textContent = t('host.modelOrder.readingAvailable');
                  return;
                }

                const { allItems, hiddenSet } = buildMergedCatalog();
                const filtered = allItems.filter((item) => {
                  if (curDim === 'visible' && item.hidden) return false;
                  if (curDim === 'hidden' && !item.hidden) return false;
                  if (curDim !== 'all' && curDim !== 'visible' && curDim !== 'hidden' && item.category !== curDim) {
                    return false;
                  }
                  if (curQuery) {
                    const hay = `${item.label} ${item.id} ${item.description} ${item.category}`.toLowerCase();
                    if (!hay.includes(curQuery)) return false;
                  }
                  return true;
                });

                summaryLine.textContent = t('host.modelOrder.summary', { shown: filtered.length, total: allItems.length, hidden: hiddenSet.size });

                if (filtered.length === 0) {
                  const emptyEl = doc.createElement('div');
                  emptyEl.className = 'ag-sv-row-desc';
                  emptyEl.setAttribute('data-catalog-empty', field.key);
                  emptyEl.textContent = allItems.length === 0 ? t('host.modelOrder.emptyNoModels') : t('host.modelOrder.emptyNoMatch');
                  rowsContainer.appendChild(emptyEl);
                  return;
                }

                const visibleOrderIds = allItems.filter((it) => !it.hidden).map((it) => it.id);

                filtered.forEach((item, idx) => {
                  const li = doc.createElement('div');
                  li.className = 'ag-list-item ag-catalog-row';
                  li.setAttribute('data-catalog-item', `${field.key}:${item.id}`);
                  li.setAttribute('data-hidden', item.hidden ? 'true' : 'false');

                  const leftWrap = doc.createElement('label');
                  leftWrap.className = 'ag-catalog-row-main';

                  const chk = doc.createElement('input');
                  chk.type = 'checkbox';
                  chk.checked = !item.hidden;
                  chk.setAttribute('data-catalog-toggle', `${field.key}:${item.id}`);
                  chk.setAttribute('aria-label', item.hidden ? t('host.modelOrder.enableAria', { label: item.label }) : t('host.modelOrder.hideAria', { label: item.label }));
                  chk.addEventListener('change', () => {
                    const nextHidden = new Set(hiddenSet);
                    if (chk.checked) nextHidden.delete(item.id);
                    else nextHidden.add(item.id);
                    const baseIds = visibleOrderIds.includes(item.id)
                      ? visibleOrderIds
                      : (chk.checked ? [...visibleOrderIds, item.id] : visibleOrderIds);
                    void commitFieldValue(field, serializeFilterOrderState(baseIds, nextHidden));
                  });
                  leftWrap.appendChild(chk);

                  const metaBox = doc.createElement('div');
                  metaBox.className = 'ag-catalog-row-meta';
                  const titleSpan = doc.createElement('span');
                  titleSpan.className = 'ag-catalog-row-title';
                  titleSpan.textContent = item.label;
                  metaBox.appendChild(titleSpan);

                  const chipsBox = doc.createElement('span');
                  chipsBox.className = 'ag-catalog-row-chips';
                  const catChip = doc.createElement('span');
                  catChip.className = 'ag-chip';
                  catChip.textContent = item.category;
                  chipsBox.appendChild(catChip);
                  if (item.frequency > 0) {
                    const freqChip = doc.createElement('span');
                    freqChip.className = 'ag-chip';
                    freqChip.textContent = t('host.modelOrder.freqCount', { count: item.frequency });
                    chipsBox.appendChild(freqChip);
                  }
                  if (item.hidden) {
                    const hidChip = doc.createElement('span');
                    hidChip.className = 'ag-chip';
                    hidChip.setAttribute('data-tone', 'warn');
                    hidChip.textContent = t('host.modelOrder.hiddenChip');
                    chipsBox.appendChild(hidChip);
                  }
                  metaBox.appendChild(chipsBox);
                  leftWrap.appendChild(metaBox);
                  li.appendChild(leftWrap);

                  const ops = doc.createElement('div');
                  ops.className = 'ag-catalog-ops';

                  const moveItem = (dir) => {
                    const visIds = allItems.filter((it) => !it.hidden).map((it) => it.id);
                    const curIdx = visIds.indexOf(item.id);
                    if (curIdx < 0) return;
                    const targetIdx = curIdx + dir;
                    if (targetIdx < 0 || targetIdx >= visIds.length) return;
                    const nextOrder = visIds.slice();
                    const [moved] = nextOrder.splice(curIdx, 1);
                    nextOrder.splice(targetIdx, 0, moved);
                    const extra = (sortModeField && activeSortMode !== 'custom')
                      ? { [sortModeField.key]: 'custom' }
                      : null;
                    uiState.sortMode = 'custom';
                    void commitFieldValue(field, serializeFilterOrderState(nextOrder, hiddenSet), extra);
                  };

                  const upBtn = doc.createElement('button');
                  upBtn.type = 'button';
                  upBtn.className = 'ag-icon-btn';
                  upBtn.setAttribute('data-catalog-up', `${field.key}:${item.id}`);
                  upBtn.setAttribute('aria-label', t('host.modelOrder.moveUpAria', { label: item.label }));
                  upBtn.textContent = '↑';
                  upBtn.disabled = item.hidden || idx === 0;
                  upBtn.addEventListener('click', () => moveItem(-1));

                  const downBtn = doc.createElement('button');
                  downBtn.type = 'button';
                  downBtn.className = 'ag-icon-btn';
                  downBtn.setAttribute('data-catalog-down', `${field.key}:${item.id}`);
                  downBtn.setAttribute('aria-label', t('host.modelOrder.moveDownAria', { label: item.label }));
                  downBtn.textContent = '↓';
                  downBtn.disabled = item.hidden || idx === filtered.length - 1;
                  downBtn.addEventListener('click', () => moveItem(1));

                  ops.appendChild(upBtn);
                  ops.appendChild(downBtn);
                  li.appendChild(ops);
                  rowsContainer.appendChild(li);
                });
              };

              searchInput.addEventListener('input', () => {
                uiState.query = searchInput.value;
                renderCatalogRows();
              });
              resetFilterBtn.addEventListener('click', () => {
                uiState.query = '';
                uiState.dimension = 'all';
                searchInput.value = '';
                renderCatalogRows();
              });
              for (const [dId, dBtn] of dimButtons.entries()) {
                dBtn.addEventListener('click', () => {
                  uiState.dimension = dId;
                  renderCatalogRows();
                });
              }
              sortSelect.addEventListener('change', () => {
                const nextMode = String(sortSelect.value || 'custom');
                uiState.sortMode = nextMode;
                if (sortModeField) {
                  void commitFieldValue(sortModeField, nextMode);
                } else {
                  renderCatalogRows();
                }
              });

              renderCatalogRows();
              fRow.appendChild(listWrap);
            } else {
              fRow.appendChild(fTop);
              const listWrap = doc.createElement('div');
              listWrap.className = 'ag-list-editor';
              listWrap.setAttribute('data-setting-list', field.key);

              const plainList = doc.createElement('div');
              plainList.className = 'ag-plain-list';

              arr.forEach((itemStr, idx) => {
                const li = doc.createElement('div');
                li.className = 'ag-list-item';
                li.setAttribute('data-list-item', `${field.key}:${idx}`);
                const span = doc.createElement('span');
                span.className = 'ag-list-item-text';
                span.textContent = String(itemStr);
                const rmBtn = doc.createElement('button');
                rmBtn.type = 'button';
                rmBtn.className = 'ag-icon-btn';
                rmBtn.setAttribute('data-list-remove', `${field.key}:${idx}`);
                rmBtn.setAttribute('aria-label', t('host.ruleEditor.removeAria', { label: itemStr }));
                rmBtn.appendChild(createIconEl('close'));
                rmBtn.addEventListener('click', () => {
                  const nextArr = arr.filter((_, i) => i !== idx);
                  void commitFieldValue(field, nextArr);
                });
                li.appendChild(span);
                li.appendChild(rmBtn);
                attachSortableItem({
                  containerEl: plainList,
                  itemEl: li,
                  listKey: draftKey,
                  index: idx,
                  itemCount: arr.length,
                  itemLabel: String(itemStr),
                  onReorder: (fromIdx, toIdx) => commitListReorder(fromIdx, toIdx)
                });
                plainList.appendChild(li);
              });
              if (arr.length > 0) {
                attachSortableContainer(plainList, {
                  listKey: draftKey,
                  itemCount: arr.length,
                  onReorder: (fromIdx, toIdx) => commitListReorder(fromIdx, toIdx)
                });
                applyPendingFlipAndFocus(plainList, draftKey);
              }
              listWrap.appendChild(plainList);

              const addRow = doc.createElement('div');
              addRow.className = 'ag-list-add-row';
              const addInput = doc.createElement('input');
              addInput.type = 'text';
              addInput.className = 'settings-input';
              addInput.placeholder = placeholderText || t('host.listField.addPlaceholder');
              addInput.value = state.listDrafts.get(draftKey) || '';
              addInput.setAttribute('data-list-input', field.key);
              addInput.setAttribute('aria-label', t('host.listField.addAria', { label: labelText }));
              addInput.addEventListener('input', () => {
                state.listDrafts.set(draftKey, addInput.value);
              });
              addInput.addEventListener('change', () => {
                state.listDrafts.set(draftKey, addInput.value);
              });

              const addBtn = doc.createElement('button');
              addBtn.type = 'button';
              addBtn.className = 'ag-btn';
              addBtn.setAttribute('data-list-add', field.key);
              addBtn.appendChild(createIconEl('plus'));
              const addLbl = doc.createElement('span');
              addLbl.textContent = t('host.listField.addBtn');
              addBtn.appendChild(addLbl);
              const commitListEntries = (rawText, { isBatchPaste = false } = {}) => {
                const entries = String(rawText || '')
                  .split(/\r?\n/)
                  .map((s) => s.trim())
                  .filter(Boolean);
                if (entries.length === 0) return false;
                state.listDrafts.set(draftKey, '');
                addInput.value = '';
                const existingSet = new Set(arr);
                const added = [];
                let duplicateCount = 0;
                for (const entry of entries) {
                  if (existingSet.has(entry)) {
                    duplicateCount += 1;
                    continue;
                  }
                  existingSet.add(entry);
                  added.push(entry);
                }
                if (added.length === 0) {
                  state.manageToast = {
                    tone: 'info',
                    spinning: false,
                    text: isBatchPaste ? t('host.listField.dupBatch') : t('host.listField.dupSingle')
                  };
                  renderSettingsBody();
                  return true;
                }
                const nextArr = [...arr, ...added];
                void (async () => {
                  await commitFieldValue(field, nextArr);
                  if (isBatchPaste && !state.fieldErrors.get(`${p.id}:${field.key}`) && (added.length > 1 || duplicateCount > 0)) {
                    state.manageToast = {
                      tone: 'success',
                      spinning: false,
                      text: duplicateCount > 0
                        ? t('host.listField.batchAddedDup', { added: added.length, dup: duplicateCount })
                        : t('host.listField.batchAdded', { added: added.length })
                    };
                    renderSettingsBody();
                  }
                })();
                return true;
              };
              const handleAdd = () => {
                commitListEntries(addInput.value, { isBatchPaste: false });
              };
              addBtn.addEventListener('click', handleAdd);
              addInput.addEventListener('keydown', (e) => {
                if (e?.key === 'Enter') handleAdd();
              });
              addInput.addEventListener('paste', (e) => {
                const pasted = e?.clipboardData?.getData?.('text/plain')
                  ?? e?.clipboardData?.getData?.('text')
                  ?? '';
                if (!/[\r\n]/.test(pasted)) return;
                e.preventDefault?.();
                const curVal = String(addInput.value || '');
                const selStart = typeof addInput.selectionStart === 'number' ? addInput.selectionStart : curVal.length;
                const selEnd = typeof addInput.selectionEnd === 'number' ? addInput.selectionEnd : curVal.length;
                const combined = curVal.slice(0, selStart) + pasted + curVal.slice(selEnd);
                commitListEntries(combined, { isBatchPaste: true });
              });

              addRow.appendChild(addInput);
              if (field.browse?.command) {
                const browseBtn = doc.createElement('button');
                browseBtn.type = 'button';
                browseBtn.className = 'ag-btn';
                browseBtn.setAttribute('data-field-browse', field.key);
                browseBtn.setAttribute('data-list-browse', field.key);
                browseBtn.appendChild(createIconEl('folder'));
                const origBrowseLabel = field.browse.label ? pickLocaleText(field.browse.label, t('host.listField.browse')) : t('host.listField.browse');
                const bLbl = doc.createElement('span');
                bLbl.textContent = origBrowseLabel;
                browseBtn.appendChild(bLbl);
                browseBtn.addEventListener('click', () => {
                  if (browseBtn.disabled) return;
                  browseBtn.disabled = true;
                  bLbl.textContent = t('host.listField.opening');
                  void (async () => {
                    try {
                      const res = await executeCommand(p.id, field.browse.command, [{ values: currentValues, fieldKey: field.key }]);
                      const payload = (res && isPlainObject(res.result)) ? res.result : (isPlainObject(res) ? res : {});
                      if (payload && payload.ok === false) {
                        const errMsg = t('host.listField.browseDirFailed', { error: String(payload.error || t('host.listField.browseDialogErr')) });
                        state.fieldErrors.set(`${p.id}:${field.key}`, errMsg);
                        state.manageToast = { tone: 'error', spinning: false, text: errMsg };
                        renderSettingsBody();
                        return;
                      }
                      if (payload && !payload.cancelled) {
                        const rawPaths = Array.isArray(payload.paths)
                          ? payload.paths
                          : (typeof payload.path === 'string' && payload.path.trim() ? [payload.path] : []);
                        const normalizedPicked = rawPaths
                          .map((x) => (typeof x === 'string' ? x.trim() : ''))
                          .filter(Boolean);
                        if (normalizedPicked.length > 0) {
                          state.fieldErrors.delete(`${p.id}:${field.key}`);
                          const nextSet = new Set(arr);
                          const added = [];
                          for (const pickedPath of normalizedPicked) {
                            if (!nextSet.has(pickedPath)) {
                              nextSet.add(pickedPath);
                              added.push(pickedPath);
                            }
                          }
                          if (added.length > 0) {
                            await commitFieldValue(field, [...arr, ...added]);
                          } else {
                            state.manageToast = { tone: 'info', spinning: false, text: t('host.listField.dirExists') };
                            renderSettingsBody();
                          }
                        }
                      }
                    } catch (err) {
                      const errMsg = t('host.listField.browseDirFailed', { error: err?.message || String(err) });
                      state.fieldErrors.set(`${p.id}:${field.key}`, errMsg);
                      state.manageToast = { tone: 'error', spinning: false, text: errMsg };
                      renderSettingsBody();
                    } finally {
                      browseBtn.disabled = false;
                      bLbl.textContent = origBrowseLabel;
                    }
                  })();
                });
                addRow.appendChild(browseBtn);
              }
              addRow.appendChild(addBtn);
              listWrap.appendChild(addRow);
              fRow.appendChild(listWrap);
            }
          } else if (isWriteOnly) {
            const input = doc.createElement('input');
            input.id = safeFieldDomId;
            input.type = 'password';
            input.className = 'settings-input';
            input.value = '';
            input.placeholder = isConfigured
              ? t('host.secretField.savedPlaceholder')
              : (placeholderText || t('host.secretField.inputPlaceholder'));
            input.setAttribute('autocomplete', 'off');
            input.setAttribute('data-setting-key', field.key);
            input.setAttribute('data-write-only', 'true');
            input.setAttribute('aria-label', labelText);
            if (fieldErrText) {
              input.setAttribute('aria-invalid', 'true');
              input.setAttribute('data-invalid', 'true');
              input.setAttribute('aria-describedby', fieldErrId);
            }

            const secretWrap = doc.createElement('div');
            secretWrap.className = 'ag-secret-input-wrap';
            secretWrap.appendChild(input);

            const saveBtn = doc.createElement('button');
            saveBtn.type = 'button';
            saveBtn.className = 'ag-btn ag-btn-primary';
            saveBtn.setAttribute('data-secret-save', field.key);
            saveBtn.textContent = t('host.common.save');

            const handleSaveSecret = () => {
              const raw = String(input.value || '').trim();
              if (!raw) {
                state.fieldErrors.set(`${p.id}:${field.key}`, t('host.secretField.emptyErr'));
                renderSettingsBody();
                return;
              }
              input.value = '';
              void commitFieldValue(field, raw);
            };
            saveBtn.addEventListener('click', handleSaveSecret);
            input.addEventListener('keydown', (e) => {
              if (e?.key === 'Enter') handleSaveSecret();
            });
            secretWrap.appendChild(saveBtn);

            if (isConfigured) {
              const clearBtn = doc.createElement('button');
              clearBtn.type = 'button';
              clearBtn.className = 'ag-btn';
              clearBtn.setAttribute('data-secret-clear', field.key);
              clearBtn.textContent = t('host.common.clear');
              clearBtn.addEventListener('click', () => {
                input.value = '';
                void commitFieldValue(field, '');
              });
              secretWrap.appendChild(clearBtn);
            }

            fTop.appendChild(secretWrap);
            fRow.appendChild(fTop);
          } else if (field.type === 'string' && field.editorMode === 'markdown-modal' && field.secret !== true) {
            const curStr = val !== undefined && val !== null ? String(val) : '';
            const hasDefault = typeof field.default === 'string';
            const isDefault = hasDefault && curStr === field.default;
            let statusText = t('host.longText.unconfigured');
            if (curStr.trim()) {
              statusText = isDefault ? t('host.longText.statusDefault', { len: curStr.length }) : t('host.longText.statusCustom', { len: curStr.length });
            }

            const entryWrap = doc.createElement('div');
            entryWrap.className = 'ag-modal-entry-wrap';
            entryWrap.setAttribute('data-markdown-modal-entry', field.key);

            const metaSpan = doc.createElement('span');
            metaSpan.className = 'ag-modal-entry-meta';
            metaSpan.setAttribute('data-markdown-modal-meta', field.key);
            metaSpan.textContent = statusText;
            entryWrap.appendChild(metaSpan);

            const openBtn = doc.createElement('button');
            openBtn.type = 'button';
            openBtn.className = 'ag-btn';
            openBtn.setAttribute('data-markdown-modal-open', field.key);
            const openLbl = doc.createElement('span');
            openLbl.textContent = pickLocaleText(field.openButtonLabel, t('host.longText.viewEdit'));
            openBtn.appendChild(openLbl);
            openBtn.appendChild(createIconEl('chevronRight'));
            openBtn.addEventListener('click', () => {
              state.fieldModal = {
                pluginId: p.id,
                field,
                mode: 'preview',
                draft: curStr,
                savedValue: curStr,
                onCommit: (nextText) => commitFieldValue(field, String(nextText ?? ''))
              };
              renderFieldModal();
            });
            entryWrap.appendChild(openBtn);

            fTop.appendChild(entryWrap);
            fRow.appendChild(fTop);
          } else if (field.type === 'string' && field.editorMode === 'shortcut' && field.secret !== true) {
            const curShortcut = typeof val === 'string' ? val.trim() : '';
            const defaultShortcut = typeof field.default === 'string' ? field.default.trim() : '';
            const shortcutKey = `${p.id}:${field.key}`;
            const shortcutWrap = doc.createElement('div');
            shortcutWrap.className = 'ag-shortcut-editor';
            shortcutWrap.setAttribute('data-shortcut-editor', field.key);

            const scInput = doc.createElement('input');
            scInput.type = 'text';
            scInput.readOnly = true;
            scInput.className = 'settings-input ag-shortcut-input';
            scInput.value = curShortcut ? formatShortcutDisplay(curShortcut) : '';
            scInput.placeholder = t('host.shortcut.unsetPlaceholder');
            scInput.setAttribute('data-setting-key', field.key);
            scInput.setAttribute('data-shortcut-input', field.key);
            scInput.setAttribute('data-shortcut-value', curShortcut);
            scInput.setAttribute('aria-label', labelText);
            if (state.recordingShortcutKey === shortcutKey) {
              scInput.setAttribute('data-recording', 'true');
            }

            const startRecording = () => {
              state.recordingShortcutKey = shortcutKey;
              scInput.setAttribute('data-recording', 'true');
              scInput.placeholder = t('host.shortcut.pressKeysPlaceholder');
            };
            const stopRecording = () => {
              if (state.recordingShortcutKey === shortcutKey) {
                state.recordingShortcutKey = null;
              }
              scInput.removeAttribute('data-recording');
              scInput.placeholder = t('host.shortcut.unsetPlaceholder');
            };

            scInput.addEventListener('focus', startRecording);
            scInput.addEventListener('click', startRecording);
            scInput.addEventListener('blur', stopRecording);
            scInput.addEventListener('keydown', (e) => {
              e?.preventDefault?.();
              e?.stopPropagation?.();
              if (e?.key === 'Escape') {
                stopRecording();
                scInput.blur?.();
                return;
              }
              if ((e?.key === 'Backspace' || e?.key === 'Delete') && !e?.metaKey && !e?.ctrlKey && !e?.altKey && !e?.shiftKey) {
                stopRecording();
                state.fieldErrors.delete(shortcutKey);
                void commitFieldValue(field, '');
                return;
              }
              const parsed = normalizeShortcutEvent(e);
              if (parsed.ignored) return;
              if (!parsed.ok) {
                state.fieldErrors.set(shortcutKey, parsed.error || t('host.shortcut.invalid'));
                renderSettingsBody();
                return;
              }
              stopRecording();
              state.fieldErrors.delete(shortcutKey);
              void commitFieldValue(field, parsed.value);
            });
            shortcutWrap.appendChild(scInput);

            if (curShortcut) {
              const clearBtn = doc.createElement('button');
              clearBtn.type = 'button';
              clearBtn.className = 'ag-btn';
              clearBtn.setAttribute('data-shortcut-clear', field.key);
              clearBtn.textContent = t('host.common.clear');
              clearBtn.addEventListener('click', () => {
                stopRecording();
                state.fieldErrors.delete(shortcutKey);
                void commitFieldValue(field, '');
              });
              shortcutWrap.appendChild(clearBtn);
            }

            const canResetShortcut = (field.resetToDefault === true || typeof field.default === 'string')
              && curShortcut !== defaultShortcut;
            if (canResetShortcut) {
              const resetBtn = doc.createElement('button');
              resetBtn.type = 'button';
              resetBtn.className = 'ag-btn';
              resetBtn.setAttribute('data-shortcut-reset', field.key);
              resetBtn.textContent = t('host.field.resetDefault');
              resetBtn.addEventListener('click', () => {
                stopRecording();
                state.fieldErrors.delete(shortcutKey);
                void commitFieldValue(field, defaultShortcut);
              });
              shortcutWrap.appendChild(resetBtn);
            }

            fTop.appendChild(shortcutWrap);
            fRow.appendChild(fTop);
          } else if (field.type === 'string' && field.multiline === true && field.secret !== true) {
            const canReset = field.resetToDefault === true || typeof field.default === 'string';
            if (canReset) {
              const resetBtn = doc.createElement('button');
              resetBtn.type = 'button';
              resetBtn.className = 'ag-btn';
              resetBtn.setAttribute('data-string-reset', field.key);
              resetBtn.textContent = t('host.field.resetDefault');
              resetBtn.addEventListener('click', () => {
                void commitFieldValue(field, typeof field.default === 'string' ? field.default : '');
              });
              fTop.appendChild(resetBtn);
            }
            fRow.appendChild(fTop);

            const textarea = doc.createElement('textarea');
            textarea.id = safeFieldDomId;
            textarea.className = 'settings-input ag-settings-textarea';
            textarea.rows = Number.isInteger(field.rows) ? field.rows : 6;
            textarea.value = val !== undefined && val !== null ? String(val) : '';
            if (placeholderText) textarea.placeholder = placeholderText;
            textarea.setAttribute('data-setting-key', field.key);
            textarea.setAttribute('aria-label', labelText);
            if (fieldErrText) {
              textarea.setAttribute('aria-invalid', 'true');
              textarea.setAttribute('aria-describedby', fieldErrId);
            }
            textarea.addEventListener('change', () => {
              void commitFieldValue(field, String(textarea.value));
            });

            const actions = doc.createElement('div');
            actions.className = 'ag-textarea-actions';
            const saveBtn = doc.createElement('button');
            saveBtn.type = 'button';
            saveBtn.className = 'ag-btn ag-btn-primary';
            saveBtn.setAttribute('data-textarea-save', field.key);
            saveBtn.textContent = t('host.promptSave');
            saveBtn.addEventListener('click', () => {
              void commitFieldValue(field, String(textarea.value));
            });
            actions.appendChild(saveBtn);

            fRow.appendChild(textarea);
            fRow.appendChild(actions);
          } else {
            const hasCombobox = field.secret !== true && (Array.isArray(field.options) || Boolean(field.optionsCommand));
            const hasProbeOrBrowse = field.secret !== true && (Boolean(field.probe?.command) || Boolean(field.browse?.command));
            const hasComposer = field.secret !== true && Boolean(field.composer?.command);
            const probeKey = `${p.id}:${field.key}`;
            const probeState = state.fieldProbeState.get(probeKey) || null;
            const comboKey = `${p.id}:${field.key}`;

            const input = doc.createElement('input');
            input.id = safeFieldDomId;
            input.type = field.secret === true ? 'password' : 'text';
            input.className = hasCombobox ? 'settings-input ag-combobox-input' : 'settings-input';
            input.value = val !== undefined && val !== null ? String(val) : '';
            if (placeholderText) input.placeholder = placeholderText;
            if (field.secret === true) input.setAttribute('autocomplete', 'off');
            input.setAttribute('data-setting-key', field.key);
            input.setAttribute('aria-label', labelText);
            if (probeState?.status === 'error' || fieldErrText) {
              input.setAttribute('data-invalid', 'true');
              input.setAttribute('aria-invalid', 'true');
            }
            if (fieldErrText) {
              input.setAttribute('aria-describedby', fieldErrId);
            }

            if (hasCombobox) {
              input.setAttribute('data-combobox-input', field.key);
              const cached = state.comboboxOptions.get(comboKey);
              const allOptions = mergeComboboxOptions(field.options || [], cached?.options || []);
              const savedStr = val !== undefined && val !== null ? String(val) : '';
              const findOptionByValue = (v) => allOptions.find((o) => o.value === v) || null;
              const resolveDisplayText = (v) => {
                if (v === '') return '';
                const hit = findOptionByValue(v);
                return (hit && hit.label) ? hit.label : v;
              };
              const resolveCommitValue = (rawInputText) => {
                const text = String(rawInputText ?? '');
                if (text.trim() === '') return '';
                const curOpt = findOptionByValue(savedStr);
                if (curOpt && curOpt.label === text) return curOpt.value;
                const byVal = allOptions.find((o) => o.value === text);
                if (byVal) return byVal.value;
                const byLbl = allOptions.find((o) => o.label === text);
                if (byLbl) return byLbl.value;
                return text;
              };
              input.setAttribute('data-setting-value', savedStr);
              input.value = resolveDisplayText(savedStr);
              const matchedOpt = findOptionByValue(savedStr);
              if (matchedOpt && matchedOpt.label && matchedOpt.label !== matchedOpt.value) {
                input.setAttribute('title', `${matchedOpt.label} (${matchedOpt.value})`);
              } else if (savedStr) {
                input.setAttribute('title', savedStr);
              }
              const isOpen = state.openComboboxKey === comboKey;
              if (isOpen) fRow.setAttribute('data-combobox-open', 'true');
              const comboMenuId = `${safeFieldDomId}-menu`;
              input.setAttribute('role', 'combobox');
              input.setAttribute('aria-autocomplete', 'list');
              input.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
              input.setAttribute('aria-controls', comboMenuId);

              const comboWrap = doc.createElement('div');
              comboWrap.className = 'ag-combobox-wrap';
              comboWrap.setAttribute('data-combobox', field.key);
              comboWrap.setAttribute('data-open', isOpen ? 'true' : 'false');

              const inputShell = doc.createElement('div');
              inputShell.className = 'ag-combobox-input-shell';
              inputShell.appendChild(input);

              const toggleBtn = doc.createElement('button');
              toggleBtn.type = 'button';
              toggleBtn.className = 'ag-combobox-toggle';
              toggleBtn.setAttribute('data-combobox-toggle', field.key);
              toggleBtn.setAttribute('aria-label', t('host.combo.expandAria', { label: labelText }));
              toggleBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
              toggleBtn.appendChild(createIconEl('arrowDown'));
              inputShell.appendChild(toggleBtn);
              comboWrap.appendChild(inputShell);

              const menuEl = doc.createElement('div');
              menuEl.id = comboMenuId;
              menuEl.className = 'ag-combobox-menu';
              menuEl.setAttribute('role', 'listbox');
              menuEl.setAttribute('data-combobox-menu', field.key);
              setHidden(menuEl, !isOpen);

              let highlightedIdx = -1;
              let currentFiltered = [];
              let skipNextChange = false;
              let lastFilterText = '';

              const syncCardOpenAttr = (openFlag) => {
                if (openFlag) {
                  fRow.setAttribute('data-combobox-open', 'true');
                  fRow.parentElement?.setAttribute?.('data-combobox-open', 'true');
                } else {
                  fRow.removeAttribute('data-combobox-open');
                  const card = fRow.parentElement;
                  if (card && !card.querySelector?.('.ag-combobox-wrap[data-open="true"]')) {
                    card.removeAttribute?.('data-combobox-open');
                  }
                }
              };

              const setMenuOpen = (nextOpen, filterText = '') => {
                state.openComboboxKey = nextOpen ? comboKey : null;
                lastFilterText = String(filterText || '');
                if (nextOpen && field.optionsCommand && !cached?.loaded && !cached?.loading) {
                  void loadDynamicOptions(field, currentValues);
                }
                if (nextOpen) {
                  highlightedIdx = -1;
                  renderMenuItems(lastFilterText);
                }
                setHidden(menuEl, !nextOpen);
                comboWrap.setAttribute('data-open', nextOpen ? 'true' : 'false');
                input.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
                toggleBtn.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
                syncCardOpenAttr(nextOpen);
              };

              const renderMenuItems = (filterText = '') => {
                clearElement(menuEl);
                const q = String(filterText || '').trim().toLowerCase();
                const filtered = q
                  ? allOptions.filter((opt) => (
                    opt.value.toLowerCase().includes(q)
                    || opt.label.toLowerCase().includes(q)
                    || (opt.description && opt.description.toLowerCase().includes(q))
                  ))
                  : allOptions;
                currentFiltered = filtered;
                if (highlightedIdx >= filtered.length) highlightedIdx = filtered.length - 1;

                if (cached?.loading && filtered.length === 0) {
                  const loadingEl = doc.createElement('div');
                  loadingEl.className = 'ag-combobox-empty';
                  loadingEl.textContent = t('host.combo.loading');
                  menuEl.appendChild(loadingEl);
                  return;
                }
                if (filtered.length === 0) {
                  const emptyEl = doc.createElement('div');
                  emptyEl.className = 'ag-combobox-empty';
                  emptyEl.textContent = t('host.combo.empty');
                  menuEl.appendChild(emptyEl);
                  return;
                }
                filtered.forEach((opt, idx) => {
                  const optBtn = doc.createElement('button');
                  optBtn.type = 'button';
                  optBtn.className = 'ag-combobox-option';
                  optBtn.setAttribute('role', 'option');
                  optBtn.setAttribute('aria-selected', opt.value === savedStr ? 'true' : 'false');
                  optBtn.setAttribute('data-combobox-option', `${field.key}:${idx}`);
                  optBtn.setAttribute('data-option-value', opt.value);
                  if (opt.value === savedStr) {
                    optBtn.setAttribute('data-selected', 'true');
                  }
                  if (idx === highlightedIdx) {
                    optBtn.setAttribute('data-highlighted', 'true');
                  }
                  const lblSpan = doc.createElement('span');
                  lblSpan.className = 'ag-combobox-option-label';
                  lblSpan.textContent = opt.label || opt.value || t('host.combo.blankOpt');
                  optBtn.appendChild(lblSpan);
                  if (opt.description || (opt.value && opt.label !== opt.value)) {
                    const subSpan = doc.createElement('span');
                    subSpan.className = 'ag-combobox-option-sub';
                    subSpan.textContent = opt.description || opt.value;
                    optBtn.appendChild(subSpan);
                  }
                  optBtn.addEventListener('mousedown', (ev) => {
                    ev?.preventDefault?.();
                  });
                  optBtn.addEventListener('click', (ev) => {
                    ev?.stopPropagation?.();
                    skipNextChange = true;
                    input.value = opt.value === '' ? '' : (opt.label || opt.value);
                    input.setAttribute('data-setting-value', opt.value);
                    setMenuOpen(false);
                    void commitFieldValue(field, opt.value);
                  });
                  menuEl.appendChild(optBtn);
                });
              };

              renderMenuItems('');

              toggleBtn.addEventListener('mousedown', (ev) => {
                ev?.preventDefault?.();
              });
              toggleBtn.addEventListener('click', (ev) => {
                ev?.stopPropagation?.();
                const nextOpen = state.openComboboxKey !== comboKey;
                setMenuOpen(nextOpen, '');
              });

              input.addEventListener('focus', () => {
                if (state.openComboboxKey !== comboKey) {
                  setMenuOpen(true, '');
                }
              });
              input.addEventListener('click', (ev) => {
                ev?.stopPropagation?.();
                if (state.openComboboxKey !== comboKey) {
                  setMenuOpen(true, '');
                }
              });
              input.addEventListener('input', () => {
                lastFilterText = String(input.value || '');
                if (state.openComboboxKey !== comboKey) {
                  setMenuOpen(true, lastFilterText);
                } else {
                  highlightedIdx = -1;
                  renderMenuItems(lastFilterText);
                }
              });
              input.addEventListener('keydown', (e) => {
                if (e?.key === 'ArrowDown') {
                  e.preventDefault?.();
                  if (state.openComboboxKey !== comboKey) {
                    setMenuOpen(true, '');
                  }
                  if (currentFiltered.length > 0) {
                    highlightedIdx = (highlightedIdx + 1) % currentFiltered.length;
                    renderMenuItems(state.openComboboxKey === comboKey ? lastFilterText : '');
                  }
                } else if (e?.key === 'ArrowUp') {
                  e.preventDefault?.();
                  if (state.openComboboxKey === comboKey && currentFiltered.length > 0) {
                    highlightedIdx = highlightedIdx <= 0 ? currentFiltered.length - 1 : highlightedIdx - 1;
                    renderMenuItems(lastFilterText);
                  }
                } else if (e?.key === 'Enter') {
                  skipNextChange = true;
                  if (state.openComboboxKey === comboKey && highlightedIdx >= 0 && currentFiltered[highlightedIdx]) {
                    const chosen = currentFiltered[highlightedIdx];
                    input.value = chosen.value === '' ? '' : (chosen.label || chosen.value);
                    input.setAttribute('data-setting-value', chosen.value);
                    setMenuOpen(false);
                    void commitFieldValue(field, chosen.value);
                  } else {
                    const nextVal = resolveCommitValue(input.value);
                    setMenuOpen(false);
                    void commitFieldValue(field, nextVal);
                  }
                } else if (e?.key === 'Escape') {
                  setMenuOpen(false);
                }
              });
              input.addEventListener('change', () => {
                if (skipNextChange) {
                  skipNextChange = false;
                  return;
                }
                const nextVal = resolveCommitValue(input.value);
                setMenuOpen(false);
                if (nextVal !== savedStr) {
                  void commitFieldValue(field, nextVal);
                } else {
                  input.value = resolveDisplayText(savedStr);
                }
              });

              comboWrap.appendChild(menuEl);
              fTop.appendChild(comboWrap);
              fRow.appendChild(fTop);
            } else if (hasProbeOrBrowse) {
              input.className = 'settings-input ag-path-input';
              if (input.value) input.setAttribute('title', input.value);
              input.addEventListener('change', () => {
                void commitFieldValue(field, String(input.value));
              });
              input.addEventListener('keydown', (e) => {
                if (e?.key === 'Enter') {
                  void commitFieldValue(field, String(input.value));
                }
              });

              if (probeState?.status) {
                const chip = doc.createElement('span');
                chip.className = 'ag-chip';
                if (probeState.status === 'error') {
                  chip.setAttribute('data-tone', 'danger');
                  chip.textContent = t('host.probe.notFound');
                } else if (probeState.status === 'loading') {
                  chip.setAttribute('data-tone', 'muted');
                  chip.textContent = t('host.probe.checking');
                } else {
                  chip.setAttribute('data-tone', 'accent');
                  chip.textContent = t('host.probe.ready');
                }
                fTop.appendChild(chip);
              }
              fRow.appendChild(fTop);

              const pathWrap = doc.createElement('div');
              pathWrap.className = 'ag-path-control-row';
              pathWrap.appendChild(input);

              const pathActions = doc.createElement('div');
              pathActions.className = 'ag-path-actions';

              if (field.probe?.command) {
                const probeBtn = doc.createElement('button');
                probeBtn.type = 'button';
                probeBtn.className = 'ag-btn';
                probeBtn.setAttribute('data-field-probe', field.key);
                probeBtn.disabled = probeState?.status === 'loading';
                if (probeState?.status === 'loading') {
                  const sp = doc.createElement('span');
                  sp.className = 'ag-spinner';
                  probeBtn.appendChild(sp);
                } else {
                  probeBtn.appendChild(createIconEl('refresh'));
                }
                const pLbl = doc.createElement('span');
                pLbl.textContent = field.probe.buttonLabel ? pickLocaleText(field.probe.buttonLabel, t('host.callout.reprobe')) : t('host.callout.reprobe');
                probeBtn.appendChild(pLbl);
                probeBtn.addEventListener('click', () => {
                  void runFieldProbe(field, 'manual', currentValues, field.key);
                });
                pathActions.appendChild(probeBtn);
              }

              if (field.browse?.command) {
                const browseBtn = doc.createElement('button');
                browseBtn.type = 'button';
                browseBtn.className = 'ag-btn';
                browseBtn.setAttribute('data-field-browse', field.key);
                browseBtn.appendChild(createIconEl('folder'));
                const origBrowseLabel = field.browse.label ? pickLocaleText(field.browse.label, t('host.browse.select')) : t('host.browse.select');
                const bLbl = doc.createElement('span');
                bLbl.textContent = origBrowseLabel;
                browseBtn.appendChild(bLbl);
                browseBtn.addEventListener('click', () => {
                  if (browseBtn.disabled) return;
                  browseBtn.disabled = true;
                  bLbl.textContent = t('host.listField.opening');
                  void (async () => {
                    try {
                      const res = await executeCommand(p.id, field.browse.command, [{ values: currentValues, fieldKey: field.key }]);
                      const payload = (res && isPlainObject(res.result)) ? res.result : (isPlainObject(res) ? res : {});
                      if (payload && payload.ok === false) {
                        const errMsg = t('host.browse.failed', { error: String(payload.error || t('host.listField.browseDialogErr')) });
                        state.fieldErrors.set(`${p.id}:${field.key}`, errMsg);
                        state.manageToast = { tone: 'error', spinning: false, text: errMsg };
                        renderSettingsBody();
                        return;
                      }
                      if (payload && !payload.cancelled && typeof payload.path === 'string' && payload.path.trim()) {
                        state.fieldErrors.delete(`${p.id}:${field.key}`);
                        input.value = payload.path.trim();
                        await commitFieldValue(field, payload.path.trim());
                      }
                    } catch (err) {
                      const errMsg = t('host.browse.failed', { error: err?.message || String(err) });
                      state.fieldErrors.set(`${p.id}:${field.key}`, errMsg);
                      state.manageToast = { tone: 'error', spinning: false, text: errMsg };
                      renderSettingsBody();
                    } finally {
                      browseBtn.disabled = false;
                      bLbl.textContent = origBrowseLabel;
                    }
                  })();
                });
                pathActions.appendChild(browseBtn);
              }

              pathWrap.appendChild(pathActions);
              fRow.appendChild(pathWrap);

              if (probeState && probeState.message && !state.fieldErrors.get(`${p.id}:${field.key}`)) {
                const statusEl = doc.createElement('div');
                statusEl.className = probeState.status === 'error' ? 'ag-field-error' : 'ag-field-hint';
                statusEl.setAttribute('data-field-probe-status', probeState.status);
                statusEl.setAttribute('data-field-probe-key', field.key);
                statusEl.textContent = probeState.message;
                fRow.appendChild(statusEl);
              }
            } else if (hasComposer) {
              const composerKey = `${p.id}:${field.key}`;
              input.className = 'settings-input ag-composer-input';
              input.setAttribute('data-composer-input', field.key);
              if (input.value) input.setAttribute('title', input.value);
              const commitEditedCommand = () => {
                state.fieldComposerTouched.add(composerKey);
                void commitFieldValue(field, String(input.value));
              };
              input.addEventListener('change', commitEditedCommand);
              input.addEventListener('keydown', (e) => {
                if (e?.key === 'Enter') commitEditedCommand();
              });
              fRow.appendChild(fTop);

              const composerWrap = doc.createElement('div');
              composerWrap.className = 'ag-composer-control-row';
              composerWrap.setAttribute('data-composer-row', field.key);
              composerWrap.appendChild(input);

              const composerActions = doc.createElement('div');
              composerActions.className = 'ag-composer-actions';

              const resetBtn = doc.createElement('button');
              resetBtn.type = 'button';
              resetBtn.className = 'ag-btn';
              resetBtn.setAttribute('data-field-composer-reset', field.key);
              resetBtn.appendChild(createIconEl('refresh'));
              const resetLbl = doc.createElement('span');
              resetLbl.textContent = field.composer.resetLabel
                ? pickLocaleText(field.composer.resetLabel, t('host.field.resetDefault'))
                : t('host.field.resetDefault');
              resetBtn.appendChild(resetLbl);
              resetBtn.addEventListener('click', () => {
                void runFieldComposer(field, 'reset', currentValues, field.key);
              });
              composerActions.appendChild(resetBtn);

              composerWrap.appendChild(composerActions);
              fRow.appendChild(composerWrap);
            } else {
              input.addEventListener('change', () => {
                void commitFieldValue(field, String(input.value));
              });
              if (field.secret === true) {
                const secretWrap = doc.createElement('div');
                secretWrap.className = 'ag-secret-input-wrap';
                secretWrap.appendChild(input);
                const toggleBtn = doc.createElement('button');
                toggleBtn.type = 'button';
                toggleBtn.className = 'ag-btn';
                toggleBtn.setAttribute('data-secret-toggle', field.key);
                toggleBtn.setAttribute('aria-pressed', 'false');
                toggleBtn.setAttribute('aria-label', t('host.secret.showAria', { label: labelText }));
                toggleBtn.textContent = t('host.secret.show');
                toggleBtn.addEventListener('click', () => {
                  const nextReveal = input.type === 'password';
                  input.type = nextReveal ? 'text' : 'password';
                  toggleBtn.textContent = nextReveal ? t('host.secret.hide') : t('host.secret.show');
                  toggleBtn.setAttribute('aria-pressed', nextReveal ? 'true' : 'false');
                  toggleBtn.setAttribute('aria-label', nextReveal ? t('host.secret.hideAria', { label: labelText }) : t('host.secret.showAria', { label: labelText }));
                });
                secretWrap.appendChild(toggleBtn);
                fTop.appendChild(secretWrap);
              } else if (unitText) {
                const unitWrap = doc.createElement('div');
                unitWrap.className = 'ag-input-unit-wrap';
                unitWrap.appendChild(input);
                const unitSpan = doc.createElement('span');
                unitSpan.className = 'ag-input-unit';
                unitSpan.textContent = unitText;
                unitWrap.appendChild(unitSpan);
                fTop.appendChild(unitWrap);
              } else {
                fTop.appendChild(input);
              }
              fRow.appendChild(fTop);
            }
          }

          if (isPlainObject(field.guide) && (!field.guide.visibleWhen || isFieldVisible({ visibleWhen: field.guide.visibleWhen }, currentValues))) {
            fRow.appendChild(renderCalloutBox({
              fieldKey: field.key,
              kind: 'guide',
              tone: field.guide.tone || 'info',
              title: field.guide.title ? pickLocaleText(field.guide.title, '') : '',
              message: field.guide.description ? pickLocaleText(field.guide.description, '') : '',
              steps: field.guide.steps,
              commands: field.guide.commands,
              links: field.guide.links
            }));
          }

          const errText = state.fieldErrors.get(`${p.id}:${field.key}`);
          if (errText) {
            const errEl = doc.createElement('div');
            errEl.id = fieldErrId;
            errEl.className = 'ag-field-error';
            errEl.setAttribute('role', 'alert');
            errEl.setAttribute('aria-live', 'polite');
            errEl.setAttribute('data-field-error', field.key);
            errEl.textContent = errText;
            fRow.appendChild(errEl);
          }
          return fRow;
        };

        const primaryFields = visibleFields.filter((f) => f.advanced !== true);
        const advancedFields = visibleFields.filter((f) => f.advanced === true);

        const renderFieldsBucket = (targetFields, containerId) => {
          const hasGroups = targetFields.some((f) => Boolean(f.group));
          if (!hasGroups) {
            const formCard = doc.createElement('div');
            formCard.className = 'settings-card-box';
            if (containerId) formCard.id = containerId;
            for (const field of targetFields) {
              if (state.openComboboxKey === `${p.id}:${field.key}`) {
                formCard.setAttribute('data-combobox-open', 'true');
              }
              formCard.appendChild(renderFieldRow(field));
            }
            return formCard;
          }
          const formGroups = doc.createElement('div');
          formGroups.className = 'ag-sv-form-groups';
          if (containerId) formGroups.id = containerId;
          const buckets = new Map();
          for (const field of targetFields) {
            const groupLabel = field.group ? pickLocaleText(field.group, '') : '';
            const key = groupLabel || '__default__';
            if (!buckets.has(key)) buckets.set(key, { title: groupLabel, fields: [] });
            buckets.get(key).fields.push(field);
          }
          for (const bucket of buckets.values()) {
            const block = doc.createElement('div');
            block.className = 'ag-sv-group-block';
            if (bucket.title) {
              const gHead = doc.createElement('div');
              gHead.className = 'ag-sv-group-title';
              gHead.textContent = bucket.title;
              block.appendChild(gHead);
            }
            const gCard = doc.createElement('div');
            gCard.className = 'settings-card-box';
            for (const field of bucket.fields) {
              if (state.openComboboxKey === `${p.id}:${field.key}`) {
                gCard.setAttribute('data-combobox-open', 'true');
              }
              gCard.appendChild(renderFieldRow(field));
            }
            block.appendChild(gCard);
            formGroups.appendChild(block);
          }
          return formGroups;
        };

        if (primaryFields.length > 0) {
          formSection.appendChild(renderFieldsBucket(primaryFields, 'agy-plugin-detail-form'));
        }
        if (advancedFields.length > 0) {
          const q = String(state.settingsSearchQuery || '').trim().toLowerCase();
          const advSearchHit = Boolean(q && advancedFields.some((f) => {
            const lbl = pickLocaleText(f.label, f.key).toLowerCase();
            const dsc = pickLocaleText(f.description, '').toLowerCase();
            return lbl.includes(q) || dsc.includes(q) || String(f.key || '').toLowerCase().includes(q);
          }));
          const isAdvOpen = Boolean(state.pluginAdvancedOpen || advSearchHit || primaryFields.length === 0);
          const advCard = doc.createElement('div');
          advCard.className = 'settings-card-box ag-disclosure';
          advCard.id = primaryFields.length === 0 ? 'agy-plugin-detail-form' : 'agy-plugin-advanced-card';

          const advTrigger = doc.createElement('button');
          advTrigger.type = 'button';
          advTrigger.id = 'agy-plugin-advanced-toggle';
          advTrigger.className = 'ag-disclosure-trigger';
          advTrigger.setAttribute('aria-expanded', isAdvOpen ? 'true' : 'false');
          advTrigger.textContent = `${isAdvOpen ? '▾' : '▸'} ${t('host.detail.advancedTitle')} (${advancedFields.length})`;
          advTrigger.addEventListener('click', () => {
            state.pluginAdvancedOpen = !isAdvOpen;
            renderSettingsBody();
          });
          advCard.appendChild(advTrigger);

          if (isAdvOpen) {
            const advBody = doc.createElement('div');
            advBody.id = 'agy-plugin-advanced-body';
            advBody.className = 'ag-disclosure-body ag-plugin-advanced-body';
            for (const field of advancedFields) {
              if (state.openComboboxKey === `${p.id}:${field.key}`) {
                advCard.setAttribute('data-combobox-open', 'true');
              }
              advBody.appendChild(renderFieldRow(field));
            }
            advCard.appendChild(advBody);
          }
          formSection.appendChild(advCard);
        }
      }
      if (formSection.children.length > 0) {
        body.appendChild(formSection);
      }

      // 4. 声明式 Action 按钮区
      const schemaActions = (Array.isArray(schema?.actions) ? schema.actions : [])
        .filter((act) => isFieldVisible(act, currentValues));
      if (schemaActions.length > 0) {
        const actSection = createSectionBlock(t('host.actions.sectionTitle'));
        const actCard = doc.createElement('div');
        actCard.className = 'settings-card-box';
        actCard.id = 'agy-plugin-detail-actions';

        const actRow = doc.createElement('div');
        actRow.className = 'ag-actions-row';

        for (const act of schemaActions) {
          const actId = act.id || act.command;
          const busyKey = `${p.id}:${actId}`;
          const btn = doc.createElement('button');
          btn.type = 'button';
          btn.className = 'ag-btn';
          btn.setAttribute('data-schema-action', actId);
          btn.setAttribute('data-command-id', act.command || '');
          const isRunning = state.actionBusyId === busyKey;
          btn.disabled = Boolean(state.actionBusyId);
          if (isRunning) {
            const sp = doc.createElement('span');
            sp.className = 'ag-spinner';
            btn.appendChild(sp);
          }
          const lbl = doc.createElement('span');
          const actLabel = pickLocaleText(act.label, act.command || actId);
          lbl.textContent = isRunning ? `${actLabel}...` : actLabel;
          btn.appendChild(lbl);
          btn.addEventListener('click', () => {
            if (state.actionBusyId) return;
            state.actionBusyId = busyKey;
            state.manageToast = { tone: 'info', spinning: true, text: t('host.actions.running', { label: actLabel }) };
            renderSettingsBody();
            void (async () => {
              try {
                const res = await executeCommand(p.id, act.command, Array.isArray(act.args) ? act.args : []);
                if (res && res.ok === false) {
                  throw new Error(res.error || 'COMMAND_FAILED');
                }
                invalidatePluginDynamicPresets(p.id);
                const detailMsg = typeof res?.result?.message === 'string'
                  ? `: ${res.result.message}`
                  : (typeof res?.message === 'string' ? `: ${res.message}` : '');
                const okText = t('host.actions.ok', { label: actLabel, detail: detailMsg });
                state.actionResults.set(busyKey, { ok: true, text: okText });
                state.manageToast = { tone: 'info', spinning: false, text: okText };
              } catch (err) {
                const errText = t('host.actions.failed', { label: actLabel, error: err?.message || String(err) });
                state.actionResults.set(busyKey, { ok: false, text: errText });
                state.manageToast = { tone: 'error', spinning: false, text: errText };
              } finally {
                state.actionBusyId = null;
                if (state.settingsMode !== 'closed') renderSettingsBody();
              }
            })();
          });
          actRow.appendChild(btn);
        }

        actCard.appendChild(actRow);
        for (const act of schemaActions) {
          const actId = act.id || act.command;
          const resInfo = state.actionResults.get(`${p.id}:${actId}`);
          if (resInfo && resInfo.text) {
            const resBanner = doc.createElement('div');
            resBanner.className = 'ag-action-result-banner';
            resBanner.setAttribute('role', 'status');
            resBanner.setAttribute('aria-live', 'polite');
            resBanner.setAttribute('data-tone', resInfo.ok ? 'ok' : 'error');
            resBanner.setAttribute('data-action-result', actId);
            resBanner.textContent = resInfo.text;
            actCard.appendChild(resBanner);
          }
        }
        actSection.appendChild(actCard);
        body.appendChild(actSection);
      }

      // 5. 按需：原生能力默认折叠开关区
      if (p.hasNative || p.nativeInfo?.hasNative) {
        const nativeInfo = p.nativeInfo || {};
        const declared = nativeInfo.declared || {};
        const nativeCfg = nativeInfo.config || {};
        const rulesBackups = Array.isArray(nativeInfo.rulesBackups) ? nativeInfo.rulesBackups : [];
        const kindDefs = [
          { key: 'rules', title: t('host.native.rulesTitle') },
          { key: 'skills', title: t('host.native.skillsTitle') },
          { key: 'mcp', title: t('host.native.mcpTitle') },
          { key: 'hooks', title: t('host.native.hooksTitle') }
        ];
        const activeKinds = kindDefs.filter((def) => Array.isArray(declared[def.key]) && declared[def.key].length > 0);
        if (activeKinds.length > 0) {
          const nativeCard = doc.createElement('div');
          nativeCard.className = 'settings-card-box ag-disclosure';
          nativeCard.id = 'agy-native-injection-card';

          const nativeTrigger = doc.createElement('button');
          nativeTrigger.type = 'button';
          nativeTrigger.id = 'agy-native-injection-toggle';
          nativeTrigger.className = 'ag-disclosure-trigger';
          nativeTrigger.setAttribute('aria-expanded', state.detailNativeOpen ? 'true' : 'false');
          nativeTrigger.textContent = `${state.detailNativeOpen ? '▾' : '▸'} ${t('host.native.sectionTitle')} (${activeKinds.length})`;
          nativeTrigger.addEventListener('click', () => {
            state.detailNativeOpen = !state.detailNativeOpen;
            renderSettingsBody();
          });
          nativeCard.appendChild(nativeTrigger);

          if (state.detailNativeOpen) {
            const nativeBody = doc.createElement('div');
            nativeBody.id = 'agy-native-injection-body';
            nativeBody.className = 'ag-disclosure-body';
            for (const def of activeKinds) {
              const items = declared[def.key];
              const kRow = doc.createElement('div');
              kRow.className = 'settings-pref-row';
              const kInfo = doc.createElement('div');
              kInfo.className = 'ag-sv-row-info';
              const kTitle = doc.createElement('span');
              kTitle.className = 'ag-sv-row-title';
              kTitle.textContent = def.title;
              const kDesc = doc.createElement('span');
              kDesc.className = 'ag-sv-row-desc';
              kDesc.textContent = items.join(', ');
              kInfo.appendChild(kTitle);
              kInfo.appendChild(kDesc);

              const kActions = doc.createElement('div');
              kActions.className = 'ag-plugin-actions';
              if (def.key === 'rules' && rulesBackups.length > 0) {
                const rbBtn = doc.createElement('button');
                rbBtn.type = 'button';
                rbBtn.className = 'ag-btn';
                rbBtn.textContent = t('host.native.rollbackRulesBtn');
                rbBtn.setAttribute('data-native-rules-rollback', p.id);
                rbBtn.disabled = Boolean(state.manageBusyId) || !hasBridge;
                rbBtn.addEventListener('click', () => {
                  void runManageAction(p.id, t('host.native.rollingBackRules'), async () => {
                    const res = await hostBridgePost('/host/plugins/native/rules/rollback', { pluginId: p.id });
                    applyManagePayload(res);
                    state.manageToast = {
                      tone: res?.ok ? 'info' : 'warn',
                      spinning: false,
                      text: res?.ok
                        ? (res.existedBefore ? t('host.native.rulesRestored') : t('host.native.rulesRemoved'))
                        : (res?.error || t('host.native.noRulesBackup'))
                    };
                  });
                });
                kActions.appendChild(rbBtn);
              }

              const kToggleWrap = doc.createElement('label');
              kToggleWrap.className = 'ag-toggle-label';
              const kToggle = doc.createElement('input');
              kToggle.type = 'checkbox';
              kToggle.checked = Boolean(nativeCfg[def.key]);
              kToggle.disabled = Boolean(state.manageBusyId) || !hasBridge;
              kToggle.setAttribute('data-native-toggle', `${p.id}:${def.key}`);
              kToggle.setAttribute('aria-label', `${def.title} (${p.displayName || p.id})`);
              kToggle.addEventListener('change', () => {
                const want = Boolean(kToggle.checked);
                void runManageAction(p.id, want ? t('host.native.enablingKind', { title: def.title }) : t('host.native.disablingKind', { title: def.title }), async () => {
                  const res = await hostBridgePost('/host/plugins/native/config', {
                    pluginId: p.id,
                    config: { [def.key]: want }
                  });
                  applyManagePayload(res);
                  if (res?.ok === false) {
                    state.manageToast = {
                      tone: 'error',
                      spinning: false,
                      text: t('host.actions.failed', {
                        label: def.title,
                        error: res?.error || res?.nativeSync?.reason || 'Native sync failed'
                      })
                    };
                    return;
                  }
                  const backupTip = (def.key === 'rules' && want && res?.nativeSync?.rulesBackup?.created)
                    ? t('host.native.backupCreated')
                    : '';
                  state.manageToast = {
                    tone: 'info',
                    spinning: false,
                    text: want ? t('host.native.enabledKind', { title: def.title, backup: backupTip }) : t('host.native.disabledKind', { title: def.title })
                  };
                });
              });
              kToggleWrap.appendChild(kToggle);
              kActions.appendChild(kToggleWrap);
              kRow.appendChild(kInfo);
              kRow.appendChild(kActions);
              nativeBody.appendChild(kRow);
            }
            nativeCard.appendChild(nativeBody);
          }
          body.appendChild(nativeCard);
        }
      }

      // 5.5 非 T0 worker 且持有 fs:user-files 权限时：工作区动态读写授权入口（列表仅显示前 4 个，可进入全部工作区列表页）
      if (canManageFsGrants) {
        const FS_GRANTS_PREVIEW_LIMIT = 4;
        const allEntries = buildWorkspaceGrantEntries();
        const previewEntries = allEntries.slice(0, FS_GRANTS_PREVIEW_LIMIT);
        const grantedCount = allEntries.filter((e) => e.level !== 'none').length;
        const helpers = buildFsGrantHelpers();

        const fsGrantSection = createSectionBlock(t('host.fsGrants.sectionTitle'));
        fsGrantSection.id = 'agy-plugin-fs-write-grants-section';
        const fsGrantCard = doc.createElement('div');
        fsGrantCard.className = 'settings-card-box ag-fs-grants-card';
        fsGrantCard.id = 'agy-plugin-fs-write-grants-card';
        fsGrantCard.setAttribute('data-fs-grants-plugin', p.id);

        const descRow = doc.createElement('div');
        descRow.className = 'settings-pref-row ag-fs-grants-header-row';
        const descText = doc.createElement('span');
        descText.className = 'ag-sv-row-desc';
        descText.textContent = t('host.fsGrants.desc');
        descRow.appendChild(descText);
        fsGrantCard.appendChild(descRow);

        fsGrantCard.appendChild(helpers.createAutoGrantRow());

        const toolbarRow = doc.createElement('div');
        toolbarRow.className = 'ag-fs-grants-toolbar';
        const summarySpan = doc.createElement('span');
        summarySpan.className = 'ag-sv-row-desc';
        summarySpan.textContent = t('host.fsGrants.previewSummary', {
          shown: previewEntries.length,
          total: allEntries.length,
          granted: grantedCount
        });
        toolbarRow.appendChild(summarySpan);

        const toolbarActions = doc.createElement('div');
        toolbarActions.className = 'ag-fs-grants-toolbar-actions';
        toolbarActions.appendChild(helpers.createGrantAllButton(allEntries));

        const viewAllBtn = doc.createElement('button');
        viewAllBtn.type = 'button';
        viewAllBtn.id = 'agy-fs-grant-view-all-btn';
        viewAllBtn.className = 'ag-btn';
        viewAllBtn.textContent = t('host.fsGrants.viewAllBtn', { count: allEntries.length });
        viewAllBtn.addEventListener('click', () => {
          state.fsGrantsAllViewPluginId = p.id;
          renderSettingsBody();
        });
        toolbarActions.appendChild(viewAllBtn);
        toolbarRow.appendChild(toolbarActions);
        fsGrantCard.appendChild(toolbarRow);

        const listWrap = doc.createElement('div');
        listWrap.className = 'ag-fs-grants-list';
        listWrap.id = 'agy-fs-grant-list';
        if (grantedCount === 0) {
          const emptyEl = doc.createElement('div');
          emptyEl.className = 'ag-sv-row-desc ag-fs-grants-empty';
          emptyEl.id = 'agy-fs-grant-empty';
          emptyEl.textContent = t('host.fsGrants.empty');
          listWrap.appendChild(emptyEl);
        }
        for (const entry of previewEntries) {
          listWrap.appendChild(helpers.createWorkspaceGrantRow(entry));
        }
        fsGrantCard.appendChild(listWrap);

        fsGrantCard.appendChild(helpers.createAddPathRow());

        const grantErr = state.fsGrantErrors.get(p.id);
        if (grantErr) {
          const errEl = doc.createElement('div');
          errEl.className = 'ag-fs-grants-error';
          errEl.id = 'agy-fs-grant-error';
          errEl.setAttribute('role', 'alert');
          errEl.textContent = grantErr;
          fsGrantCard.appendChild(errEl);
        }

        fsGrantSection.appendChild(fsGrantCard);
        body.appendChild(fsGrantSection);
      }

      // 6. 底部默认折叠区：关于与权限
      const permCount = Array.isArray(p.permissions) ? p.permissions.length : 0;
      const metaCard = doc.createElement('div');
      metaCard.className = 'settings-card-box ag-disclosure';
      metaCard.id = 'agy-detail-meta-card';

      const metaTrigger = doc.createElement('button');
      metaTrigger.type = 'button';
      metaTrigger.id = 'agy-detail-meta-toggle';
      metaTrigger.className = 'ag-disclosure-trigger';
      metaTrigger.setAttribute('aria-expanded', state.detailMoreOpen ? 'true' : 'false');
      metaTrigger.textContent = `${state.detailMoreOpen ? '▾' : '▸'} ${t('host.detail.moreTitle')} · v${p.version || '1.0.0'}`;
      metaTrigger.addEventListener('click', () => {
        state.detailMoreOpen = !state.detailMoreOpen;
        renderSettingsBody();
      });
      metaCard.appendChild(metaTrigger);

      if (state.detailMoreOpen) {
        const metaBody = doc.createElement('div');
        metaBody.id = 'agy-detail-meta-body';
        metaBody.className = 'ag-disclosure-body';

        const sourceLabel = p.sourceKind === 'npm'
          ? 'npm'
          : (p.sourceKind === 'github' ? 'GitHub' : (p.sourceKind === 'git' ? 'Git' : (p.sourceKind === 'local' ? t('host.detail.sourceKindLocal') : (p.sourceKind === 'bundled' ? t('host.detail.sourceKindBundled') : (p.sourceKind || t('host.detail.sourceKindUnknown'))))));

        const srcRow = doc.createElement('div');
        srcRow.className = 'settings-pref-row';
        const srcTitle = doc.createElement('span');
        srcTitle.className = 'ag-sv-row-title';
        srcTitle.textContent = t('host.detail.sourceLabel');
        const srcVal = doc.createElement('span');
        srcVal.className = 'ag-sv-row-desc';
        srcVal.textContent = p.sourceSpec ? `${sourceLabel} (${p.sourceSpec})` : sourceLabel;
        srcRow.appendChild(srcTitle);
        srcRow.appendChild(srcVal);
        metaBody.appendChild(srcRow);

        const healthRow = doc.createElement('div');
        healthRow.className = 'settings-pref-row';
        const healthTitle = doc.createElement('span');
        healthTitle.className = 'ag-sv-row-title';
        healthTitle.textContent = t('host.detail.statusLabel');
        const healthVal = doc.createElement('span');
        healthVal.id = 'agy-detail-health-summary';
        healthVal.className = 'ag-sv-row-desc';
        healthVal.textContent = p.enabled === false
          ? t('host.detail.stateDisabled')
          : (issue ? issue.statusLabel : t('host.detail.diagHealthyShort', { ms: metric.mountMs }));
        healthRow.appendChild(healthTitle);
        healthRow.appendChild(healthVal);
        metaBody.appendChild(healthRow);

        if (hasBridge && p.sourceKind !== 'memory') {
          const pinUpdRow = doc.createElement('div');
          pinUpdRow.className = 'settings-pref-row';
          const pinUpdTitle = doc.createElement('span');
          pinUpdTitle.className = 'ag-sv-row-title';
          pinUpdTitle.textContent = t('host.detail.pinVersionShort');
          const pinToggleWrap = doc.createElement('label');
          pinToggleWrap.className = 'ag-toggle-label';
          const pinToggle = doc.createElement('input');
          pinToggle.type = 'checkbox';
          pinToggle.checked = Boolean(p.pinned);
          pinToggle.disabled = Boolean(state.manageBusyId);
          pinToggle.setAttribute('data-plugin-pin-update', p.id);
          pinToggle.setAttribute('aria-label', t('host.detail.pinVersionAria', { name: p.displayName || p.id }));
          pinToggle.addEventListener('change', () => {
            togglePluginPinFromUi(p.id, Boolean(pinToggle.checked));
          });
          pinToggleWrap.appendChild(pinToggle);
          pinUpdRow.appendChild(pinUpdTitle);
          pinUpdRow.appendChild(pinToggleWrap);
          metaBody.appendChild(pinUpdRow);
        }

        if (permCount > 0) {
          const permRow = doc.createElement('div');
          permRow.className = 'settings-pref-row';
          const permInfo = doc.createElement('div');
          permInfo.className = 'ag-sv-row-info';
          const permTitle = doc.createElement('span');
          permTitle.className = 'ag-sv-row-title';
          permTitle.textContent = t('host.detail.declaredPermsTitle');
          const permTags = doc.createElement('div');
          permTags.className = 'ag-channels-row';
          for (const perm of p.permissions) {
            const chip = doc.createElement('span');
            chip.className = 'ag-chip';
            chip.setAttribute('data-tone', 'muted');
            const humanPerm = win?.__AGYPluginPermissionsUI?.formatPermissionLabel?.(perm, state.locale)
              || (typeof require === 'function' ? (() => { try { return require('./plugin-permissions-ui').formatPermissionLabel(perm, state.locale); } catch { return perm; } })() : perm);
            chip.textContent = humanPerm || perm;
            chip.setAttribute('title', perm);
            permTags.appendChild(chip);
          }
          permInfo.appendChild(permTitle);
          permInfo.appendChild(permTags);
          permRow.appendChild(permInfo);
          metaBody.appendChild(permRow);
        }

        if (hasBridge) {
          const expRow = doc.createElement('div');
          expRow.className = 'settings-pref-row';
          const expTitle = doc.createElement('span');
          expTitle.className = 'ag-sv-row-title';
          expTitle.textContent = t('host.detail.diagSectionTitle');
          const diagExpBtn = doc.createElement('button');
          diagExpBtn.type = 'button';
          diagExpBtn.className = 'ag-btn';
          diagExpBtn.setAttribute('data-diag-export-plugin', p.id);
          diagExpBtn.disabled = Boolean(state.manageBusyId);
          diagExpBtn.textContent = t('host.detail.diagExportBtn');
          diagExpBtn.addEventListener('click', () => {
            void runManageAction('__diag_export__', t('host.detail.diagExportingToast'), async () => {
              const res = await hostBridgePost('/host/diagnostics/export', {});
              const outPath = res?.path || 'agy-daddy-diagnostic-bundle.json';
              state.diagnosticsExportInfo = { path: outPath, timestamp: Date.now() };
              state.manageToast = { tone: 'info', spinning: false, text: t('host.detail.diagExportedToast', { path: outPath }) };
            });
          });
          expRow.appendChild(expTitle);
          expRow.appendChild(diagExpBtn);
          metaBody.appendChild(expRow);
        }

        metaCard.appendChild(metaBody);
      }

      body.appendChild(metaCard);
    }

    async function fetchNotificationsState() {
      if (!hasBridgeAvailable()) return null;
      state.notificationsLoading = true;
      if (state.settingsMode !== 'closed' && state.activeSettingsTab === 'settings') {
        renderSettingsBody();
      }
      try {
        const res = await hostBridgePost('/host/notifications/state', {});
        if (res && res.ok && res.state) {
          state.notificationsState = res.state;
          state.notificationsLoaded = true;
          state.notificationsDrafts.clear();
        }
        return res;
      } catch (err) {
        state.manageToast = {
          tone: 'error',
          spinning: false,
          text: t('host.notifyTab.loadFailed', { error: err?.message || String(err) })
        };
        return null;
      } finally {
        state.notificationsLoading = false;
        if (state.settingsMode !== 'closed' && state.activeSettingsTab === 'settings') {
          renderSettingsBody();
        }
      }
    }

    async function saveNotificationsConfig(payload) {
      if (!hasBridgeAvailable()) return null;
      const cid = payload?.channelId || null;
      if (cid) state.notificationsBusyChannelId = cid;
      renderSettingsBody();
      try {
        const res = await hostBridgePost('/host/notifications/config', payload || {});
        if (res && res.ok && res.state) {
          state.notificationsState = res.state;
          state.notificationsLoaded = true;
          if (cid) state.notificationsDrafts.delete(cid);
          state.manageToast = { tone: 'info', spinning: false, text: t('host.notifyTab.saved') };
        } else {
          throw new Error(res?.error || 'SAVE_FAILED');
        }
        return res;
      } catch (err) {
        state.manageToast = {
          tone: 'error',
          spinning: false,
          text: t('host.notifyTab.saveFailed', { error: err?.message || String(err) })
        };
        return null;
      } finally {
        if (cid) state.notificationsBusyChannelId = null;
        if (state.settingsMode !== 'closed' && state.activeSettingsTab === 'settings') {
          renderSettingsBody();
        }
      }
    }

    async function testNotificationChannel(channelId, draft) {
      if (!hasBridgeAvailable()) return null;
      state.notificationsTestingChannelId = channelId;
      state.notificationsTestResults.delete(channelId);
      renderSettingsBody();
      try {
        if (draft) {
          const saveRes = await hostBridgePost('/host/notifications/config', {
            channelId,
            enabled: draft.enabled,
            subscribedEvents: draft.subscribedEvents,
            config: draft.config,
            clearSecrets: draft.clearSecrets ? Array.from(draft.clearSecrets) : []
          });
          if (saveRes && saveRes.ok && saveRes.state) {
            state.notificationsState = saveRes.state;
            state.notificationsDrafts.delete(channelId);
          }
        }
        const res = await hostBridgePost('/host/notifications/test', { channelId });
        const ok = Boolean(res && res.ok);
        const msg = ok
          ? t('host.notifyTab.testOk', { code: res.statusCode || 200, ms: res.durationMs || 0 })
          : t('host.notifyTab.testFailed', { error: res?.error || t('host.common.unknownError') });
        state.notificationsTestResults.set(channelId, { ok, message: msg, at: Date.now() });
        state.manageToast = { tone: ok ? 'info' : 'error', spinning: false, text: msg };
        await fetchNotificationsState();
        return res;
      } catch (err) {
        const msg = t('host.notifyTab.testFailed', { error: err?.message || String(err) });
        state.notificationsTestResults.set(channelId, { ok: false, message: msg, at: Date.now() });
        state.manageToast = { tone: 'error', spinning: false, text: msg };
        return null;
      } finally {
        state.notificationsTestingChannelId = null;
        if (state.settingsMode !== 'closed' && state.activeSettingsTab === 'settings') {
          renderSettingsBody();
        }
      }
    }

    function renderNotificationsTab(body) {
      const ui = getNotificationsUi();
      if (!ui || typeof ui.renderNotificationsTab !== 'function') {
        const card = doc.createElement('div');
        card.className = 'settings-card-box';
        card.textContent = t('host.notifyTab.moduleNotLoaded');
        body.appendChild(card);
        return;
      }
      ui.renderNotificationsTab({
        doc,
        body,
        notificationState: state.notificationsState,
        loading: state.notificationsLoading,
        hasBridge: hasBridgeAvailable(),
        busyChannelId: state.notificationsBusyChannelId,
        testingChannelId: state.notificationsTestingChannelId,
        testResults: state.notificationsTestResults,
        drafts: state.notificationsDrafts,
        expandedChannelId: state.notificationsExpandedChannelId,
        availableChannelsOpen: state.notificationsAvailableOpen,
        logsOpen: state.notificationsLogsOpen,
        searchQuery: state.settingsSearchQuery,
        locale: state.locale,
        handlers: {
          onRefresh: () => { void fetchNotificationsState(); },
          onRender: () => { renderSettingsBody(); },
          onToggleExpandChannel: (channelId) => {
            state.notificationsExpandedChannelId = state.notificationsExpandedChannelId === channelId ? null : channelId;
            renderSettingsBody();
          },
          onToggleAvailableChannels: () => {
            state.notificationsAvailableOpen = !state.notificationsAvailableOpen;
            renderSettingsBody();
          },
          onToggleLogs: () => {
            state.notificationsLogsOpen = !state.notificationsLogsOpen;
            renderSettingsBody();
          },
          onSaveGlobal: (patch) => { void saveNotificationsConfig(patch); },
          onSaveChannel: (channelId, draft) => {
            void saveNotificationsConfig({
              channelId,
              enabled: draft?.enabled,
              subscribedEvents: draft?.subscribedEvents,
              config: draft?.config,
              clearSecrets: draft?.clearSecrets ? Array.from(draft.clearSecrets) : []
            });
          },
          onTestChannel: (channelId, draft) => { void testNotificationChannel(channelId, draft); }
        }
      });
    }

    function renderSettingsTab(body, opts = {}) {
      const hasBridge = hasBridgeAvailable();
      const queryLower = state.settingsSearchQuery.trim().toLowerCase();

      const warnIfBothDisabled = () => {
        if (state.hostSettings.showTopbarEntry === false && state.hostSettings.injectNativeSettings === false) {
          state.manageToast = {
            tone: 'warn',
            spinning: false,
            text: t('host.appearance.bothHiddenWarn')
          };
        }
      };

      // 1. 界面卡片（顶栏图标数量与排序 + 常用入口开关）
      const uiSection = createSectionBlock(t('host.settingsPage.uiSectionTitle'));
      const uiCard = doc.createElement('div');
      uiCard.className = 'settings-card-box';
      uiCard.id = 'agy-entry-settings-card';

      const maxRow = doc.createElement('div');
      maxRow.className = 'settings-pref-row';
      maxRow.id = 'agy-topbar-layout-card';
      const maxInfo = doc.createElement('div');
      maxInfo.className = 'ag-sv-row-info';
      const maxLbl = doc.createElement('span');
      maxLbl.className = 'ag-sv-row-title';
      maxLbl.textContent = t('host.appearance.maxVisibleTitle');
      const maxDesc = doc.createElement('span');
      maxDesc.className = 'ag-sv-row-desc';
      maxDesc.textContent = t('host.appearance.maxVisibleDesc');
      maxInfo.appendChild(maxLbl);
      maxInfo.appendChild(maxDesc);

      const maxInput = doc.createElement('input');
      maxInput.type = 'number';
      maxInput.id = 'agy-max-visible-units';
      maxInput.className = 'settings-input';
      maxInput.setAttribute('min', '1');
      maxInput.setAttribute('max', '20');
      maxInput.setAttribute('aria-label', t('host.appearance.maxVisibleTitle'));
      maxInput.value = String(state.hostSettings.maxVisibleUnits);
      maxInput.addEventListener('change', () => {
        const parsed = Math.max(1, Math.min(20, Math.floor(Number(maxInput.value) || DEFAULT_HOST_SETTINGS.maxVisibleUnits)));
        state.hostSettings.maxVisibleUnits = parsed;
        renderUnits();
        void persistHostSettings({ maxVisibleUnits: parsed });
        renderSettingsBody();
      });
      maxRow.appendChild(maxInfo);
      maxRow.appendChild(maxInput);
      uiCard.appendChild(maxRow);

      const orderedUnits = getOrderedUnits();
      const visibleUnits = queryLower
        ? orderedUnits.filter((u) => `${getUnitPluginDisplayName(u)} ${u.id || ''} ${u.pluginId || ''}`.toLowerCase().includes(queryLower))
        : orderedUnits;

      const orderList = doc.createElement('div');
      orderList.id = 'agy-topbar-order-list';
      orderList.className = 'ag-order-list';
      if (orderedUnits.length === 0) {
        const empty = doc.createElement('div');
        empty.className = 'ag-sv-empty';
        empty.textContent = t('host.appearance.noTopbarUnits');
        orderList.appendChild(empty);
      } else if (visibleUnits.length === 0) {
        const empty = doc.createElement('div');
        empty.className = 'ag-sv-empty';
        empty.textContent = t('host.appearance.noMatchingTopbarUnits', { query: state.settingsSearchQuery });
        orderList.appendChild(empty);
      } else {
        const topbarListKey = '__host__:topbarOrder';
        const isFiltered = Boolean(queryLower);
        visibleUnits.forEach((u) => {
          const origIdx = orderedUnits.indexOf(u);
          const unitDisplayName = getUnitPluginDisplayName(u);
          const row = doc.createElement('div');
          row.className = 'ag-order-row';
          row.setAttribute('data-order-unit', u.key);

          const info = doc.createElement('div');
          info.className = 'ag-sv-row-info';
          const lbl = doc.createElement('span');
          lbl.className = 'ag-plugin-name';
          lbl.textContent = unitDisplayName;
          info.appendChild(lbl);
          row.appendChild(info);

          const ctrls = doc.createElement('div');
          ctrls.className = 'ag-plugin-actions';
          const pinned = isUnitPinned(u.pluginId, u.id);
          const pinBtn = doc.createElement('button');
          pinBtn.type = 'button';
          pinBtn.className = 'ag-pin-btn';
          pinBtn.setAttribute('data-order-pin', u.key);
          pinBtn.setAttribute('data-pinned', pinned ? 'true' : 'false');
          const pinTip = pinned ? t('host.appearance.unitUnpinTip') : t('host.appearance.unitPinTip');
          pinBtn.setAttribute('title', pinTip);
          pinBtn.setAttribute('aria-label', pinTip);
          pinBtn.setAttribute('aria-pressed', pinned ? 'true' : 'false');
          pinBtn.appendChild(createIconEl(pinned ? 'pinFilled' : 'pin'));
          pinBtn.addEventListener('click', () => setUnitPinned(u.key, !pinned));

          ctrls.appendChild(pinBtn);
          row.appendChild(ctrls);

          attachSortableItem({
            containerEl: orderList,
            itemEl: row,
            listKey: topbarListKey,
            index: origIdx,
            itemCount: orderedUnits.length,
            disabled: isFiltered,
            disabledReason: isFiltered ? t('host.appearance.clearFilterToReorder') : '',
            itemLabel: unitDisplayName,
            onReorder: reorderTopbarUnits
          });
          orderList.appendChild(row);
        });
        attachSortableContainer(orderList, {
          listKey: topbarListKey,
          itemCount: orderedUnits.length,
          disabled: isFiltered,
          onReorder: reorderTopbarUnits
        });
        applyPendingFlipAndFocus(orderList, topbarListKey);
      }
      uiCard.appendChild(orderList);

      // 右上角设置图标
      const topbarEntryRow = doc.createElement('div');
      topbarEntryRow.className = 'settings-pref-row';
      const topbarEntryInfo = doc.createElement('div');
      topbarEntryInfo.className = 'ag-sv-row-info';
      const topbarEntryLbl = doc.createElement('span');
      topbarEntryLbl.className = 'ag-sv-row-title';
      topbarEntryLbl.textContent = t('host.appearance.showTopbarTitle');
      topbarEntryInfo.appendChild(topbarEntryLbl);
      const topbarEntryToggleWrap = doc.createElement('label');
      topbarEntryToggleWrap.className = 'ag-toggle-label';
      const topbarEntryInput = doc.createElement('input');
      topbarEntryInput.type = 'checkbox';
      topbarEntryInput.id = 'agy-show-topbar-entry';
      topbarEntryInput.checked = state.hostSettings.showTopbarEntry !== false;
      topbarEntryInput.setAttribute('data-host-setting', 'showTopbarEntry');
      topbarEntryInput.setAttribute('aria-label', t('host.appearance.showTopbarTitle'));
      topbarEntryInput.addEventListener('change', () => {
        const nextVal = Boolean(topbarEntryInput.checked);
        state.hostSettings.showTopbarEntry = nextVal;
        syncTopbarEntryVisibility();
        warnIfBothDisabled();
        void persistHostSettings({ showTopbarEntry: nextVal });
        renderSettingsBody();
      });
      topbarEntryToggleWrap.appendChild(topbarEntryInput);
      topbarEntryRow.appendChild(topbarEntryInfo);
      topbarEntryRow.appendChild(topbarEntryToggleWrap);
      uiCard.appendChild(topbarEntryRow);

      // 菜单栏图标
      const showTrayRow = doc.createElement('div');
      showTrayRow.className = 'settings-pref-row';
      const showTrayInfo = doc.createElement('div');
      showTrayInfo.className = 'ag-sv-row-info';
      const showTrayLbl = doc.createElement('span');
      showTrayLbl.className = 'ag-sv-row-title';
      showTrayLbl.textContent = t('host.appearance.showTrayTitle');
      showTrayInfo.appendChild(showTrayLbl);
      const showTrayToggleWrap = doc.createElement('label');
      showTrayToggleWrap.className = 'ag-toggle-label';
      const showTrayInput = doc.createElement('input');
      showTrayInput.type = 'checkbox';
      showTrayInput.id = 'agy-show-tray-icon';
      showTrayInput.checked = state.hostSettings.hideTrayIcon !== true;
      showTrayInput.setAttribute('data-host-setting', 'showTrayIcon');
      showTrayInput.setAttribute('aria-label', t('host.appearance.showTrayTitle'));
      showTrayInput.addEventListener('change', () => {
        const nextShow = Boolean(showTrayInput.checked);
        const nextHide = !nextShow;
        state.hostSettings.hideTrayIcon = nextHide;
        void persistHostSettings({ hideTrayIcon: nextHide });
        renderSettingsBody();
      });
      showTrayToggleWrap.appendChild(showTrayInput);
      showTrayRow.appendChild(showTrayInfo);
      showTrayRow.appendChild(showTrayToggleWrap);
      uiCard.appendChild(showTrayRow);

      // 跟随客户端语言
      const nativeI18nRow = doc.createElement('div');
      nativeI18nRow.className = 'settings-pref-row';
      const nativeI18nInfo = doc.createElement('div');
      nativeI18nInfo.className = 'ag-sv-row-info';
      const nativeI18nLbl = doc.createElement('span');
      nativeI18nLbl.className = 'ag-sv-row-title';
      nativeI18nLbl.textContent = t('host.appearance.nativeI18nTitle');
      const nativeI18nDesc = doc.createElement('span');
      nativeI18nDesc.className = 'ag-sv-row-desc';
      nativeI18nDesc.textContent = t('host.appearance.nativeI18nDesc');
      nativeI18nInfo.appendChild(nativeI18nLbl);
      nativeI18nInfo.appendChild(nativeI18nDesc);
      const nativeI18nToggleWrap = doc.createElement('label');
      nativeI18nToggleWrap.className = 'ag-toggle-label';
      const nativeI18nInput = doc.createElement('input');
      nativeI18nInput.type = 'checkbox';
      nativeI18nInput.id = 'agy-enable-native-i18n';
      nativeI18nInput.checked = state.hostSettings.enableNativeI18n !== false;
      nativeI18nInput.setAttribute('data-host-setting', 'enableNativeI18n');
      nativeI18nInput.setAttribute('aria-label', t('host.appearance.nativeI18nTitle'));
      nativeI18nInput.addEventListener('change', () => {
        void api.updateHostSettings({ enableNativeI18n: Boolean(nativeI18nInput.checked) });
      });
      nativeI18nToggleWrap.appendChild(nativeI18nInput);
      nativeI18nRow.appendChild(nativeI18nInfo);
      nativeI18nRow.appendChild(nativeI18nToggleWrap);
      uiCard.appendChild(nativeI18nRow);

      uiSection.appendChild(uiCard);
      body.appendChild(uiSection);

      // 2. 通知卡片
      const notifySection = createSectionBlock(t('host.settingsPage.notifySectionTitle'));
      renderNotificationsTab(notifySection);
      body.appendChild(notifySection);

      // 3. 更新卡片（极简 2 行）
      const vm = getHostUpdateViewModel();
      const { status, hostTarget, hostVersion } = vm;
      const isChecking = state.manageBusyId === '__check_updates__' && state.manageBusyAction === 'check';
      const isHostUpdating = state.manageBusyId === '__host_update__' && state.manageBusyAction === 'update';
      const isHostRollingBack = state.manageBusyId === '__host_rollback__' && state.manageBusyAction === 'rollback';

      const updSection = createSectionBlock(t('host.settingsPage.updateSectionTitle'));
      const updCard = doc.createElement('div');
      updCard.className = 'settings-card-box';
      updCard.id = 'agy-host-update-card';

      const updStatusRow = doc.createElement('div');
      updStatusRow.className = 'settings-pref-row';
      const updStatusInfo = doc.createElement('div');
      updStatusInfo.className = 'ag-sv-row-info';
      const updTitleRow = doc.createElement('div');
      updTitleRow.className = 'ag-plugin-info';
      const updTitleSpan = doc.createElement('span');
      updTitleSpan.className = 'ag-sv-row-title';
      updTitleSpan.textContent = 'Agy-Daddy';
      updTitleRow.appendChild(updTitleSpan);
      const verChip = doc.createElement('span');
      verChip.className = 'ag-chip';
      verChip.setAttribute('data-tone', 'muted');
      verChip.textContent = `v${hostVersion}`;
      updTitleRow.appendChild(verChip);
      updTitleRow.appendChild(createHostUpdateStatusChip(vm));
      updStatusInfo.appendChild(updTitleRow);
      updStatusRow.appendChild(updStatusInfo);

      const hostActions = doc.createElement('div');
      hostActions.className = 'ag-plugin-actions';
      if (hasBridge) {
        const checkBtn = doc.createElement('button');
        checkBtn.type = 'button';
        checkBtn.id = 'agy-check-updates-btn';
        checkBtn.className = 'ag-btn';
        checkBtn.disabled = Boolean(state.manageBusyId);
        if (isChecking) {
          const sp = doc.createElement('span');
          sp.className = 'ag-spinner';
          checkBtn.appendChild(sp);
        } else {
          checkBtn.appendChild(createIconEl('refresh'));
        }
        const chkLbl = doc.createElement('span');
        chkLbl.textContent = isChecking ? t('host.common.checking') : t('host.common.checkUpdates');
        checkBtn.appendChild(chkLbl);
        checkBtn.addEventListener('click', () => {
          checkUpdatesFromUi(['host'], '__check_updates__');
        });
        hostActions.appendChild(checkBtn);
      }
      if (hasBridge && (hostTarget?.status === 'available' || hostTarget?.status === 'blocked')) {
        const updHostBtn = doc.createElement('button');
        updHostBtn.type = 'button';
        updHostBtn.id = 'agy-host-update-btn';
        updHostBtn.className = 'ag-btn ag-btn-primary';
        updHostBtn.disabled = Boolean(state.manageBusyId);
        if (isHostUpdating) {
          const sp = doc.createElement('span');
          sp.className = 'ag-spinner';
          updHostBtn.appendChild(sp);
        }
        const uhLbl = doc.createElement('span');
        uhLbl.textContent = isHostUpdating ? t('host.market.updating') : t('host.updateCenter.updateNow');
        updHostBtn.appendChild(uhLbl);
        updHostBtn.addEventListener('click', () => {
          applyUpdatesFromUi(['host'], { busyId: '__host_update__' });
        });
        hostActions.appendChild(updHostBtn);
      }
      if (hasBridge && hostTarget?.hasRollback) {
        const rbHostBtn = doc.createElement('button');
        rbHostBtn.type = 'button';
        rbHostBtn.id = 'agy-host-rollback-btn';
        rbHostBtn.className = 'ag-btn';
        rbHostBtn.disabled = Boolean(state.manageBusyId);
        if (isHostRollingBack) {
          const sp = doc.createElement('span');
          sp.className = 'ag-spinner';
          rbHostBtn.appendChild(sp);
        }
        const rbhLbl = doc.createElement('span');
        rbhLbl.textContent = isHostRollingBack ? t('host.updateCenter.rollingBack') : t('host.updateCenter.rollbackHost');
        rbHostBtn.appendChild(rbhLbl);
        rbHostBtn.addEventListener('click', () => {
          rollbackUpdateFromUi('host');
        });
        hostActions.appendChild(rbHostBtn);
      }
      if (isSafeExternalUrl(hostTarget?.releaseNotesUrl)) {
        const notesLink = doc.createElement('a');
        notesLink.className = 'ag-update-link';
        notesLink.href = hostTarget.releaseNotesUrl;
        notesLink.target = '_blank';
        notesLink.rel = 'noopener noreferrer';
        notesLink.textContent = t('host.updateCenter.releaseNotes');
        hostActions.appendChild(notesLink);
      }
      if (hostActions.children.length > 0) {
        updStatusRow.appendChild(hostActions);
      }
      updCard.appendChild(updStatusRow);

      if (hostTarget?.wrapperUpdateRecommended) {
        const actionEls = [];
        if (isSafeExternalUrl(hostTarget.releaseNotesUrl)) {
          const lnk = doc.createElement('a');
          lnk.className = 'ag-update-link';
          lnk.href = hostTarget.releaseNotesUrl;
          lnk.target = '_blank';
          lnk.rel = 'noopener noreferrer';
          lnk.textContent = t('host.updateCenter.downloadWrapper');
          actionEls.push(lnk);
        }
        appendNotificationToast(opts.toastLayer || body, {
          id: 'agy-wrapper-update-notice',
          tone: 'warn',
          text: t('host.updateCenter.wrapperNotice', { ver: hostTarget.wrapperMinVersion || '?' }),
          actionEls,
          toastKey: 'wrapper-update-notice'
        });
      }

      if (hostTarget?.blockReason || hostTarget?.errorCode) {
        appendNotificationToast(opts.toastLayer || body, {
          id: 'agy-host-update-error-banner',
          tone: 'danger',
          text: formatUpdateErrorText(hostTarget.errorCode || hostTarget.blockReason, hostTarget.errorMessage || ''),
          toastKey: 'host-update-error'
        });
      }

      const modeRow = doc.createElement('div');
      modeRow.className = 'settings-pref-row';
      const modeInfo = doc.createElement('div');
      modeInfo.className = 'ag-sv-row-info';
      const modeTitle = doc.createElement('span');
      modeTitle.className = 'ag-sv-row-title';
      modeTitle.textContent = t('host.updateCenter.modeTitle');
      modeInfo.appendChild(modeTitle);
      const modeSel = doc.createElement('select');
      modeSel.id = 'agy-auto-update-mode-select';
      modeSel.className = 'settings-input ag-update-select';
      modeSel.setAttribute('aria-label', t('host.updateCenter.modeTitle'));
      for (const opt of [
        { value: 'notify', label: t('host.updateCenter.modeNotify') },
        { value: 'auto-safe', label: t('host.updateCenter.modeAutoSafe') },
        { value: 'manual', label: t('host.updateCenter.modeManual') }
      ]) {
        const o = doc.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        modeSel.appendChild(o);
      }
      modeSel.value = state.hostSettings.autoUpdateMode || 'notify';
      modeSel.addEventListener('change', () => {
        const val = VALID_AUTO_UPDATE_MODES.has(modeSel.value) ? modeSel.value : 'notify';
        void persistHostSettings({ autoUpdateMode: val });
        renderSettingsBody();
      });
      modeRow.appendChild(modeInfo);
      modeRow.appendChild(modeSel);
      updCard.appendChild(modeRow);

      if (
        state.managePendingUpdateConfirm
        && !state.selectedPluginId
        && Array.isArray(state.managePendingUpdateConfirm.targets)
        && state.managePendingUpdateConfirm.targets.includes('host')
      ) {
        renderUpdateConfirmBox(updCard);
      }

      updSection.appendChild(updCard);
      body.appendChild(updSection);

      // 4. 底部默认折叠区：高级与维护
      const advSearchHit = Boolean(queryLower && '高级 维护 重载 重启 诊断 镜像 npm github token 路径 原生 预览'.toLowerCase().includes(queryLower));
      const isAdvancedOpen = Boolean(state.advancedSettingsExpanded || state.diagnosticsExpanded || advSearchHit);
      const advCard = doc.createElement('div');
      advCard.className = 'settings-card-box ag-disclosure';
      advCard.id = 'agy-advanced-settings-card';

      const advTrigger = doc.createElement('button');
      advTrigger.type = 'button';
      advTrigger.id = 'agy-advanced-settings-toggle';
      advTrigger.className = 'ag-disclosure-trigger';
      advTrigger.setAttribute('aria-expanded', isAdvancedOpen ? 'true' : 'false');
      advTrigger.textContent = `${isAdvancedOpen ? '▾' : '▸'} ${t('host.settingsPage.advancedTitle')}`;
      advTrigger.addEventListener('click', () => {
        state.advancedSettingsExpanded = !isAdvancedOpen;
        if (!state.advancedSettingsExpanded) {
          state.diagnosticsExpanded = false;
        }
        renderSettingsBody();
      });
      advCard.appendChild(advTrigger);

      if (isAdvancedOpen) {
        const advBody = doc.createElement('div');
        advBody.id = 'agy-advanced-settings-body';
        advBody.className = 'ag-disclosure-body';

        // 维护动作一行 3 按钮
        const maintRow = doc.createElement('div');
        maintRow.className = 'settings-pref-row';
        maintRow.id = 'agy-diagnostics-reload-row';
        const maintActions = doc.createElement('div');
        maintActions.className = 'ag-plugin-actions';

        const reloadAllBtn = doc.createElement('button');
        reloadAllBtn.type = 'button';
        reloadAllBtn.id = 'agy-reload-all-btn';
        reloadAllBtn.className = 'ag-btn';
        reloadAllBtn.disabled = Boolean(state.manageBusyId) || !hasBridge;
        if (state.manageBusyId === '__diag_reload_all__') {
          const sp = doc.createElement('span');
          sp.className = 'ag-spinner';
          reloadAllBtn.appendChild(sp);
        } else {
          reloadAllBtn.appendChild(createIconEl('refresh'));
        }
        const reloadAllLbl = doc.createElement('span');
        reloadAllLbl.textContent = state.manageBusyId === '__diag_reload_all__' ? t('host.diag.reloading') : t('host.diag.reloadAllBtn');
        reloadAllBtn.appendChild(reloadAllLbl);
        reloadAllBtn.addEventListener('click', () => {
          void runManageAction('__diag_reload_all__', t('host.diag.reloadingToast'), async () => {
            const res = await hostBridgePost('/host/reload-all', {
              rebuildRenderer: true,
              restoreView: {
                open: true,
                tab: state.activeSettingsTab || 'settings',
                diagnosticsExpanded: Boolean(state.diagnosticsExpanded)
              }
            });
            if (state.disposed) return;
            applyManagePayload(res);
            const errCount = Array.isArray(res?.activationErrors) ? res.activationErrors.length : 0;
            const reloadedCount = Number(res?.reloadedCount || 0);
            state.manageToast = errCount > 0
              ? { tone: 'warn', spinning: false, text: t('host.diag.reloadedPartial', { reloaded: reloadedCount, errors: errCount }) }
              : { tone: 'info', spinning: false, text: t('host.diag.reloadedOk', { reloaded: reloadedCount, rebuilt: res?.rendererRebuilt ? t('host.diag.rendererRebuiltTag') : '' }) };
          });
        });

        const restartDaemonBtn = doc.createElement('button');
        restartDaemonBtn.type = 'button';
        restartDaemonBtn.id = 'agy-restart-daemon-btn';
        restartDaemonBtn.className = 'ag-btn';
        restartDaemonBtn.disabled = Boolean(state.manageBusyId) || !hasBridge;
        if (state.manageBusyId === '__diag_restart_daemon__') {
          const sp = doc.createElement('span');
          sp.className = 'ag-spinner';
          restartDaemonBtn.appendChild(sp);
        } else {
          restartDaemonBtn.appendChild(createIconEl('refresh'));
        }
        const restartDaemonLbl = doc.createElement('span');
        restartDaemonLbl.textContent = state.manageBusyId === '__diag_restart_daemon__' ? t('host.diag.restarting') : t('host.diag.restartDaemonBtn');
        restartDaemonBtn.appendChild(restartDaemonLbl);
        restartDaemonBtn.addEventListener('click', () => {
          void runManageAction('__diag_restart_daemon__', t('host.diag.restartingToast'), async () => {
            const res = await hostBridgePost('/host/daemon/restart', { rebuildRenderer: true, reason: 'diagnostics-ui' });
            if (state.disposed) return;
            state.manageToast = res?.dryRun
              ? { tone: 'info', spinning: false, text: t('host.diag.restartDryRun') }
              : { tone: 'info', spinning: true, text: t('host.diag.restartingWait') };
          });
        });

        const expBtn = doc.createElement('button');
        expBtn.type = 'button';
        expBtn.id = 'agy-export-diagnostics-btn';
        expBtn.className = 'ag-btn';
        expBtn.disabled = Boolean(state.manageBusyId) || !hasBridge;
        if (state.manageBusyId === '__diag_export__') {
          const sp = doc.createElement('span');
          sp.className = 'ag-spinner';
          expBtn.appendChild(sp);
        } else {
          expBtn.appendChild(createIconEl('download'));
        }
        const expLbl = doc.createElement('span');
        expLbl.textContent = state.manageBusyId === '__diag_export__' ? t('host.diag.exporting') : t('host.diag.exportBundle');
        expBtn.appendChild(expLbl);
        expBtn.addEventListener('click', () => {
          void runManageAction('__diag_export__', t('host.diag.exportingToast'), async () => {
            const res = await hostBridgePost('/host/diagnostics/export', {});
            const outPath = res?.path || 'agy-daddy-diagnostic-bundle.json';
            state.diagnosticsExportInfo = { path: outPath, timestamp: Date.now() };
            state.manageToast = { tone: 'info', spinning: false, text: t('host.diag.exportedToast', { path: outPath }) };
          });
        });

        maintActions.appendChild(reloadAllBtn);
        maintActions.appendChild(restartDaemonBtn);
        maintActions.appendChild(expBtn);
        maintRow.appendChild(maintActions);
        advBody.appendChild(maintRow);

        // 开关：安装时自动启用原生能力
        const autoNativeRow = doc.createElement('div');
        autoNativeRow.className = 'settings-pref-row';
        const autoNativeLbl = doc.createElement('span');
        autoNativeLbl.className = 'ag-sv-row-title';
        autoNativeLbl.textContent = t('host.appearance.autoNativeTitle');
        const autoNativeToggleWrap = doc.createElement('label');
        autoNativeToggleWrap.className = 'ag-toggle-label';
        const autoNativeInput = doc.createElement('input');
        autoNativeInput.type = 'checkbox';
        autoNativeInput.id = 'agy-auto-sync-native';
        autoNativeInput.checked = state.hostSettings.autoSyncNativeOnInstall !== false;
        autoNativeInput.setAttribute('data-host-setting', 'autoSyncNativeOnInstall');
        autoNativeInput.setAttribute('aria-label', t('host.appearance.autoNativeTitle'));
        autoNativeInput.addEventListener('change', () => {
          const nextVal = Boolean(autoNativeInput.checked);
          state.hostSettings.autoSyncNativeOnInstall = nextVal;
          void persistHostSettings({ autoSyncNativeOnInstall: nextVal });
          renderSettingsBody();
        });
        autoNativeToggleWrap.appendChild(autoNativeInput);
        autoNativeRow.appendChild(autoNativeLbl);
        autoNativeRow.appendChild(autoNativeToggleWrap);
        advBody.appendChild(autoNativeRow);

        // 开关：嵌入原生设置
        const nativeRow = doc.createElement('div');
        nativeRow.className = 'settings-pref-row';
        const nativeLbl = doc.createElement('span');
        nativeLbl.className = 'ag-sv-row-title';
        nativeLbl.textContent = t('host.appearance.nativeSettingsTitle');
        const nativeToggleWrap = doc.createElement('label');
        nativeToggleWrap.className = 'ag-toggle-label';
        const nativeInput = doc.createElement('input');
        nativeInput.type = 'checkbox';
        nativeInput.id = 'agy-inject-native-settings';
        nativeInput.checked = state.hostSettings.injectNativeSettings !== false;
        nativeInput.setAttribute('data-host-setting', 'injectNativeSettings');
        nativeInput.setAttribute('aria-label', t('host.appearance.nativeSettingsTitle'));
        nativeInput.addEventListener('change', () => {
          const nextVal = Boolean(nativeInput.checked);
          const wasNative = state.settingsMode === 'native';
          state.hostSettings.injectNativeSettings = nextVal;
          if (!nextVal) {
            teardownNativeSettingsMount();
            if (wasNative) openFallbackModal();
          } else {
            syncNativeSettingsIntegration();
          }
          warnIfBothDisabled();
          void persistHostSettings({ injectNativeSettings: nextVal });
          renderSettingsBody();
        });
        nativeToggleWrap.appendChild(nativeInput);
        nativeRow.appendChild(nativeLbl);
        nativeRow.appendChild(nativeToggleWrap);
        advBody.appendChild(nativeRow);

        // 更新通道
        const channelRow = doc.createElement('div');
        channelRow.className = 'settings-pref-row';
        const channelTitle = doc.createElement('span');
        channelTitle.className = 'ag-sv-row-title';
        channelTitle.textContent = t('host.updateCenter.channelTitle');
        const channelSel = doc.createElement('select');
        channelSel.id = 'agy-update-channel-select';
        channelSel.className = 'settings-input ag-update-select';
        channelSel.setAttribute('aria-label', t('host.updateCenter.channelTitle'));
        for (const opt of [
          { value: 'stable', label: t('host.updateCenter.channelStable') },
          { value: 'next', label: t('host.updateCenter.channelNext') }
        ]) {
          const o = doc.createElement('option');
          o.value = opt.value;
          o.textContent = opt.label;
          channelSel.appendChild(o);
        }
        channelSel.value = state.hostSettings.updateChannel || 'stable';
        channelSel.addEventListener('change', () => {
          const val = VALID_UPDATE_CHANNELS.has(channelSel.value) ? channelSel.value : 'stable';
          void persistHostSettings({ updateChannel: val });
          renderSettingsBody();
        });
        channelRow.appendChild(channelTitle);
        channelRow.appendChild(channelSel);
        advBody.appendChild(channelRow);

        // npm 镜像 + 管理插件源
        const registryRow = doc.createElement('div');
        registryRow.className = 'settings-pref-row';
        const registryInfo = doc.createElement('div');
        registryInfo.className = 'ag-sv-row-info';
        const registryTitle = doc.createElement('span');
        registryTitle.className = 'ag-sv-row-title';
        registryTitle.textContent = t('host.updateCenter.registryTitle');
        const jumpSourcesBtn = doc.createElement('button');
        jumpSourcesBtn.type = 'button';
        jumpSourcesBtn.id = 'agy-jump-marketplace-sources-btn';
        jumpSourcesBtn.className = 'ag-btn ag-host-update-sources-link';
        jumpSourcesBtn.textContent = t('host.updateCenter.manageSourcesLink');
        jumpSourcesBtn.addEventListener('click', () => {
          void openMarketplaceSourcesView('plugins');
        });
        registryInfo.appendChild(registryTitle);
        registryInfo.appendChild(jumpSourcesBtn);

        const registryCtrl = doc.createElement('div');
        registryCtrl.className = 'ag-update-registry-row';
        const registryInput = doc.createElement('input');
        registryInput.type = 'text';
        registryInput.id = 'agy-npm-registry-input';
        registryInput.className = 'settings-input';
        registryInput.placeholder = 'https://registry.npmmirror.com';
        registryInput.setAttribute('aria-label', t('host.updateCenter.registryTitle'));
        registryInput.value = state.npmRegistryDraft !== null
          ? state.npmRegistryDraft
          : (state.hostSettings.npmRegistryUrl || '');
        registryInput.addEventListener('input', () => {
          state.npmRegistryDraft = registryInput.value;
        });
        const saveRegistryUrl = () => {
          const raw = registryInput.value;
          if (!isValidHttpUrlOrEmpty(raw)) {
            state.manageToast = { tone: 'warn', spinning: false, text: t('host.updateCenter.registryInvalidToast') };
            renderSettingsBody();
            return;
          }
          const normalized = normalizeNpmRegistryUrlInput(raw);
          state.npmRegistryDraft = null;
          void persistHostSettings({ npmRegistryUrl: normalized });
          state.manageToast = {
            tone: 'info',
            spinning: false,
            text: normalized ? t('host.updateCenter.registrySavedToast', { url: normalized }) : t('host.updateCenter.registryResetToast')
          };
          renderSettingsBody();
        };
        registryInput.addEventListener('keydown', (e) => {
          if (e?.key === 'Enter') saveRegistryUrl();
        });
        const saveRegBtn = doc.createElement('button');
        saveRegBtn.type = 'button';
        saveRegBtn.id = 'agy-npm-registry-save-btn';
        saveRegBtn.className = 'ag-btn';
        saveRegBtn.textContent = t('host.common.save');
        saveRegBtn.addEventListener('click', saveRegistryUrl);
        registryCtrl.appendChild(registryInput);
        registryCtrl.appendChild(saveRegBtn);
        registryRow.appendChild(registryInfo);
        registryRow.appendChild(registryCtrl);
        advBody.appendChild(registryRow);

        // GitHub 令牌
        const tokenRow = doc.createElement('div');
        tokenRow.className = 'settings-pref-row';
        const tokenInfo = doc.createElement('div');
        tokenInfo.className = 'ag-sv-row-info';
        const tokenTitleRow = doc.createElement('div');
        tokenTitleRow.className = 'ag-plugin-info';
        const tokenTitle = doc.createElement('span');
        tokenTitle.className = 'ag-sv-row-title';
        tokenTitle.textContent = t('host.updateCenter.githubTokenTitle');
        const tokenSource = state.hostSettings.githubTokenSource || (state.hostSettings.githubTokenConfigured ? 'settings' : 'none');
        const tokenConfigured = Boolean(state.hostSettings.githubTokenConfigured || tokenSource === 'settings' || tokenSource === 'env');
        const tokenChip = doc.createElement('span');
        tokenChip.id = 'agy-github-token-status-chip';
        tokenChip.className = 'ag-chip';
        tokenChip.setAttribute('data-tone', tokenConfigured ? 'ok' : 'muted');
        tokenChip.textContent = tokenSource === 'settings'
          ? t('host.updateCenter.tokenConfiguredLocal')
          : (tokenSource === 'env' ? t('host.updateCenter.tokenConfiguredEnv') : t('host.updateCenter.tokenUnconfigured'));
        const getTokenLink = doc.createElement('a');
        getTokenLink.id = 'agy-github-token-get-link';
        getTokenLink.className = 'ag-update-link';
        getTokenLink.href = 'https://github.com/settings/personal-access-tokens/new';
        getTokenLink.target = '_blank';
        getTokenLink.rel = 'noopener noreferrer';
        getTokenLink.textContent = t('host.updateCenter.getToken');
        tokenTitleRow.appendChild(tokenTitle);
        tokenTitleRow.appendChild(tokenChip);
        tokenTitleRow.appendChild(getTokenLink);
        const tokenDesc = doc.createElement('span');
        tokenDesc.className = 'ag-sv-row-desc';
        tokenDesc.textContent = t('host.updateCenter.githubTokenDesc');
        tokenInfo.appendChild(tokenTitleRow);
        tokenInfo.appendChild(tokenDesc);

        const tokenCtrl = doc.createElement('div');
        tokenCtrl.className = 'ag-update-registry-row';
        const tokenInput = doc.createElement('input');
        tokenInput.type = 'password';
        tokenInput.autocomplete = 'off';
        tokenInput.id = 'agy-github-token-input';
        tokenInput.className = 'settings-input';
        tokenInput.placeholder = tokenConfigured ? t('host.updateCenter.tokenSavedPlaceholder') : t('host.updateCenter.tokenInputPlaceholder');
        tokenInput.setAttribute('aria-label', t('host.updateCenter.githubTokenAria'));
        tokenInput.value = state.githubTokenDraft || '';
        tokenInput.addEventListener('input', () => {
          state.githubTokenDraft = tokenInput.value;
        });
        const saveGithubToken = async () => {
          const trimmed = String(tokenInput.value || '').trim();
          if (!trimmed || /\s/.test(trimmed)) {
            state.manageToast = { tone: 'warn', spinning: false, text: t('host.updateCenter.tokenInvalidToast') };
            renderSettingsBody();
            return;
          }
          const saveRes = await persistHostSettings({ githubToken: trimmed });
          if (saveRes?.ok === false) {
            state.manageToast = { tone: 'error', spinning: false, text: t('host.updateCenter.tokenSaveFailedToast', { error: saveRes.error || t('host.common.unknownError') }) };
            if (state.settingsMode !== 'closed') renderSettingsBody();
            return;
          }
          state.githubTokenDraft = '';
          state.manageToast = { tone: 'info', spinning: false, text: t('host.updateCenter.tokenSavedToast') };
          if (state.settingsMode !== 'closed') renderSettingsBody();
        };
        tokenInput.addEventListener('keydown', (e) => {
          if (e?.key === 'Enter') void saveGithubToken();
        });
        const saveTokenBtn = doc.createElement('button');
        saveTokenBtn.type = 'button';
        saveTokenBtn.id = 'agy-github-token-save-btn';
        saveTokenBtn.className = 'ag-btn';
        saveTokenBtn.textContent = t('host.common.save');
        saveTokenBtn.addEventListener('click', () => { void saveGithubToken(); });
        tokenCtrl.appendChild(tokenInput);
        tokenCtrl.appendChild(saveTokenBtn);
        if (tokenSource === 'settings') {
          const clearTokenBtn = doc.createElement('button');
          clearTokenBtn.type = 'button';
          clearTokenBtn.id = 'agy-github-token-clear-btn';
          clearTokenBtn.className = 'ag-btn';
          clearTokenBtn.textContent = t('host.common.clear');
          clearTokenBtn.addEventListener('click', async () => {
            const clrRes = await persistHostSettings({ githubToken: '' });
            if (clrRes?.ok === false) {
              state.manageToast = { tone: 'error', spinning: false, text: t('host.updateCenter.tokenClearFailedToast', { error: clrRes.error || t('host.common.unknownError') }) };
              if (state.settingsMode !== 'closed') renderSettingsBody();
              return;
            }
            state.githubTokenDraft = '';
            state.manageToast = { tone: 'info', spinning: false, text: t('host.updateCenter.tokenClearedToast') };
            if (state.settingsMode !== 'closed') renderSettingsBody();
          });
          tokenCtrl.appendChild(clearTokenBtn);
        }
        tokenRow.appendChild(tokenInfo);
        tokenRow.appendChild(tokenCtrl);
        advBody.appendChild(tokenRow);

        // Antigravity 安装路径
        const targetAppRow = doc.createElement('div');
        targetAppRow.className = 'settings-pref-row';
        targetAppRow.id = 'agy-target-app-path-row';
        targetAppRow.style.flexDirection = 'column';
        targetAppRow.style.alignItems = 'stretch';
        targetAppRow.style.justifyContent = 'flex-start';
        targetAppRow.style.gap = '8px';

        const targetAppInfo = doc.createElement('div');
        targetAppInfo.className = 'ag-sv-row-info';
        targetAppInfo.style.flex = '0 0 auto';
        const targetAppLbl = doc.createElement('span');
        targetAppLbl.className = 'ag-sv-row-title';
        targetAppLbl.textContent = t('host.appearance.targetAppTitle');
        const targetAppDesc = doc.createElement('span');
        targetAppDesc.className = 'ag-sv-row-desc';
        targetAppDesc.textContent = t('host.appearance.targetAppDesc');
        const targetAppSourceEl = doc.createElement('span');
        targetAppSourceEl.id = 'agy-target-app-path-source';
        targetAppSourceEl.className = 'ag-sv-row-desc';
        const TARGET_SOURCE_LABELS = {
          cli: 'CLI --app-path',
          env: t('host.appearance.targetSourceEnv'),
          settings: t('host.appearance.targetSourceSettings'),
          auto: t('host.appearance.targetSourceAuto')
        };
        const curSource = state.hostSettings.targetAppPathSource || (state.hostSettings.targetAppPath ? 'settings' : 'auto');
        const curEffective = state.hostSettings.targetAppPathEffective || state.hostSettings.targetAppPath || '';
        const formattedPath = curEffective ? (isEnLocale() ? ` (${curEffective})` : `（${curEffective}）`) : '';
        targetAppSourceEl.textContent = t('host.appearance.targetSourceActive', {
          source: TARGET_SOURCE_LABELS[curSource] || curSource,
          path: formattedPath
        });
        targetAppInfo.appendChild(targetAppLbl);
        targetAppInfo.appendChild(targetAppDesc);
        targetAppInfo.appendChild(targetAppSourceEl);

        const targetAppCtrl = doc.createElement('div');
        targetAppCtrl.className = 'ag-target-app-ctrl';
        targetAppCtrl.style.display = 'flex';
        targetAppCtrl.style.gap = '8px';
        targetAppCtrl.style.alignItems = 'center';
        targetAppCtrl.style.flexWrap = 'wrap';
        targetAppCtrl.style.flex = '0 0 auto';
        targetAppCtrl.style.width = '100%';

        const targetAppInput = doc.createElement('input');
        targetAppInput.type = 'text';
        targetAppInput.id = 'agy-target-app-path-input';
        targetAppInput.className = 'settings-input';
        targetAppInput.style.flex = '1 1 260px';
        targetAppInput.style.minWidth = '0';
        targetAppInput.placeholder = t('host.appearance.targetAppPlaceholder');
        targetAppInput.setAttribute('aria-label', t('host.appearance.targetAppTitle'));
        targetAppInput.setAttribute('data-host-setting', 'targetAppPath');
        targetAppInput.value = state.targetAppPathDraft !== null
          ? state.targetAppPathDraft
          : (state.hostSettings.targetAppPath || '');
        targetAppInput.addEventListener('input', () => {
          state.targetAppPathDraft = targetAppInput.value;
          if (state.targetAppPathError) state.targetAppPathError = '';
        });

        const validateTargetAppDraftClient = (raw) => {
          const s = String(raw || '');
          if (s.includes('\0')) return t('host.appearance.targetAppNullByteErr');
          const trimmed = s.trim();
          if (!trimmed) return '';
          if (!(trimmed.startsWith('/') || trimmed.startsWith('~/') || trimmed.startsWith('~\\') || /^[A-Za-z]:[\\/]/.test(trimmed))) {
            return t('host.appearance.targetAppAbsPathErr');
          }
          return '';
        };

        const saveTargetAppPath = async () => {
          const raw = targetAppInput.value;
          const clientErr = validateTargetAppDraftClient(raw);
          if (clientErr) {
            state.targetAppPathError = clientErr;
            renderSettingsBody();
            return;
          }
          const trimmed = String(raw || '').trim();
          const res = await persistHostSettings({ targetAppPath: trimmed });
          if (!res || res.ok === false) {
            state.targetAppPathError = res?.error || t('host.appearance.targetAppValidateErr');
            renderSettingsBody();
            return;
          }
          state.targetAppPathDraft = null;
          state.targetAppPathError = '';
          state.manageToast = {
            tone: 'info',
            spinning: false,
            text: trimmed ? t('host.appearance.targetAppSaved', { path: trimmed }) : t('host.appearance.targetAppReset')
          };
          renderSettingsBody();
        };

        targetAppInput.addEventListener('keydown', (e) => {
          if (e?.key === 'Enter') void saveTargetAppPath();
        });

        const isBrowsingTargetApp = Boolean(state.targetAppPathBrowsing);
        const browseTargetAppBtn = doc.createElement('button');
        browseTargetAppBtn.type = 'button';
        browseTargetAppBtn.id = 'agy-target-app-path-browse-btn';
        browseTargetAppBtn.className = 'ag-btn';
        browseTargetAppBtn.title = t('host.appearance.targetAppBrowseTip');
        browseTargetAppBtn.setAttribute('aria-label', t('host.appearance.targetAppBrowseTip'));
        browseTargetAppBtn.disabled = isBrowsingTargetApp || !hasBridge;
        if (isBrowsingTargetApp) {
          const sp = doc.createElement('span');
          sp.className = 'ag-spinner';
          browseTargetAppBtn.appendChild(sp);
        } else {
          browseTargetAppBtn.appendChild(createIconEl('folder'));
        }
        const browseTargetAppLbl = doc.createElement('span');
        browseTargetAppLbl.textContent = isBrowsingTargetApp ? t('host.installBar.browsing') : t('host.installBar.browse');
        browseTargetAppBtn.appendChild(browseTargetAppLbl);
        browseTargetAppBtn.addEventListener('click', () => {
          if (browseTargetAppBtn.disabled || state.targetAppPathBrowsing || !hasBridge) return;
          const currentDraft = String(targetAppInput.value || state.targetAppPathDraft || '').trim();
          state.targetAppPathDraft = targetAppInput.value;
          state.targetAppPathBrowsing = true;
          renderSettingsBody();
          void (async () => {
            try {
              const res = await hostBridgePost('/host/target-app/browse', {
                prompt: t('host.appearance.targetAppBrowsePrompt'),
                defaultPath: currentDraft || curEffective || ''
              });
              if (state.disposed) return;
              if (res && res.ok === false) {
                const errMsg = t('host.installBar.browseFailed', {
                  error: String(res.error || t('host.listField.browseDialogErr'))
                });
                state.targetAppPathError = errMsg;
                state.manageToast = { tone: 'error', spinning: false, text: errMsg };
                return;
              }
              if (res && !res.cancelled && typeof res.path === 'string' && res.path.trim()) {
                const pickedPath = res.path.trim();
                state.targetAppPathDraft = pickedPath;
                state.targetAppPathError = '';
                targetAppInput.value = pickedPath;
              }
            } catch (err) {
              if (state.disposed) return;
              const errMsg = t('host.installBar.browseFailed', { error: err?.message || String(err) });
              state.targetAppPathError = errMsg;
              state.manageToast = { tone: 'error', spinning: false, text: errMsg };
            } finally {
              state.targetAppPathBrowsing = false;
              if (!state.disposed) renderSettingsBody();
            }
          })();
        });

        const saveTargetAppBtn = doc.createElement('button');
        saveTargetAppBtn.type = 'button';
        saveTargetAppBtn.id = 'agy-target-app-path-save-btn';
        saveTargetAppBtn.className = 'ag-btn';
        saveTargetAppBtn.disabled = isBrowsingTargetApp;
        saveTargetAppBtn.textContent = t('host.common.save');
        saveTargetAppBtn.addEventListener('click', () => { void saveTargetAppPath(); });

        const resetTargetAppBtn = doc.createElement('button');
        resetTargetAppBtn.type = 'button';
        resetTargetAppBtn.id = 'agy-target-app-path-reset-btn';
        resetTargetAppBtn.className = 'ag-btn';
        resetTargetAppBtn.textContent = t('host.field.resetDefault');
        resetTargetAppBtn.disabled = isBrowsingTargetApp || (!state.hostSettings.targetAppPath && !state.targetAppPathDraft && !state.targetAppPathError);
        resetTargetAppBtn.addEventListener('click', async () => {
          state.targetAppPathDraft = '';
          state.targetAppPathError = '';
          const res = await persistHostSettings({ targetAppPath: '' });
          if (res && res.ok !== false) {
            state.targetAppPathDraft = null;
            state.manageToast = { tone: 'info', spinning: false, text: t('host.appearance.targetAppReset') };
          }
          renderSettingsBody();
        });

        targetAppCtrl.appendChild(targetAppInput);
        targetAppCtrl.appendChild(browseTargetAppBtn);
        targetAppCtrl.appendChild(saveTargetAppBtn);
        targetAppCtrl.appendChild(resetTargetAppBtn);
        targetAppRow.appendChild(targetAppInfo);
        targetAppRow.appendChild(targetAppCtrl);

        if (state.targetAppPathError) {
          const errEl = doc.createElement('div');
          errEl.id = 'agy-target-app-path-error';
          errEl.className = 'ag-sv-row-desc';
          errEl.style.color = 'var(--ag-danger, #dc2626)';
          errEl.textContent = state.targetAppPathError;
          targetAppRow.appendChild(errEl);
        }
        advBody.appendChild(targetAppRow);

        // 最近更新记录（如有）
        const recentHistory = Array.isArray(status?.recentHistory)
          ? status.recentHistory.filter((h) => h && h.targetId === 'host').slice(0, 5)
          : [];
        if (recentHistory.length > 0) {
          const histWrap = doc.createElement('div');
          histWrap.className = 'ag-update-history-list';
          histWrap.id = 'agy-update-history-list';
          const histTitle = doc.createElement('div');
          histTitle.className = 'ag-sv-row-title';
          histTitle.textContent = t('host.updateCenter.recentHistoryTitle');
          histWrap.appendChild(histTitle);
          for (const h of recentHistory) {
            const hRow = doc.createElement('div');
            hRow.className = 'ag-update-history-item';
            const left = doc.createElement('span');
            left.textContent = `${h.targetId || 'unknown'} · ${h.fromVersion || '?'} → ${h.toVersion || '?'}`;
            const right = doc.createElement('span');
            right.className = 'ag-chip';
            const tone = h.outcome === 'failed' || h.outcome === 'rolled_back'
              ? 'danger'
              : (h.outcome === 'blocked' ? 'warn' : 'muted');
            right.setAttribute('data-tone', tone);
            const outcomeText = formatUpdateOutcomeLabel(h.outcome, t('host.outcome.done'));
            right.textContent = h.errorCode ? `${outcomeText} (${h.errorCode})` : outcomeText;
            hRow.appendChild(left);
            hRow.appendChild(right);
            histWrap.appendChild(hRow);
          }
          advBody.appendChild(histWrap);
        }

        // 子折叠：查看运行详情（插件健康 + 锚点命中）
        renderDiagnosticsSection(advBody);
        advCard.appendChild(advBody);
      }

      body.appendChild(advCard);
    }

    function renderDiagnosticsSection(body) {
      const hasBridge = hasBridgeAvailable();
      const queryLower = state.settingsSearchQuery.trim().toLowerCase();

      const knownIds = Array.from(new Set([
        ...state.pluginInstances.keys(),
        ...state.isolatedPlugins.keys(),
        ...state.metrics.keys(),
        ...state.pluginMeta.keys()
      ])).sort();
      const isPluginMounted = (id) => {
        const metric = getMetric(id);
        const meta = state.pluginMeta.get(id);
        const crashes = Math.max(metric.crashes, Number(meta?.health?.crashesInWindow || 0));
        if (crashes >= 3 || Boolean(meta?.health?.circuitOpen)) return false;
        if (meta?.enabled === false) return false;
        if (meta?.installHealth && meta.installHealth.status !== 'ok') return false;
        if (meta?.health?.lastErrorCode === 'INSTALL_PATH_MISSING') return false;
        if (state.rendererErrors.has(id)) return false;
        if (meta?.health?.lastErrorStage === 'renderer' && meta?.health?.lastError) return false;
        // 无前端渲染入口的纯后端/声明式插件：后端激活且无错即视为正常挂载运转
        if (meta && meta.hasRenderer === false) {
          return meta.active !== false;
        }
        // 含后端入口的双端插件需同时保证后端处于激活状态
        if (meta && meta.hasMain === true && meta.active === false) {
          return false;
        }
        if (state.pluginInstances.has(id) || state.isolatedPlugins.has(id)) return true;
        return Boolean(meta?.rendererMounted);
      };
      const mountedCount = knownIds.filter((id) => isPluginMounted(id)).length;
      const visibleIds = queryLower
        ? knownIds.filter((id) => {
          const meta = state.pluginMeta.get(id);
          return `${id} ${pickLocaleText(meta?.displayName, '')}`.toLowerCase().includes(queryLower);
        })
        : knownIds;

      const anchorNames = Object.keys(state.anchorsRegistry?.anchors || {});
      const settingsExpected = isSettingsExpectedInDom();
      const results = anchorNames.map((name) => {
        const presence = getAnchorPresence(name, state.anchorsRegistry);
        const hit = Boolean(queryAnchor(name));
        let status = 'missing';
        if (hit) {
          status = 'ok';
        } else if (presence === 'on-demand' && !(settingsExpected && SETTINGS_ON_DEMAND_ANCHORS.has(name))) {
          status = 'inactive';
        }
        return { name, presence, hit, status };
      });
      const matchedCount = results.filter((r) => r.hit).length;
      const alwaysResults = results.filter((r) => r.presence === 'always');
      const onDemandResults = results.filter((r) => r.presence === 'on-demand');
      const alwaysMatchedCount = alwaysResults.filter((r) => r.hit).length;
      const onDemandActiveCount = onDemandResults.filter((r) => r.hit).length;
      const hasSplitAnchors = onDemandResults.length > 0;
      const visibleAnchors = queryLower
        ? results.filter((r) => r.name.toLowerCase().includes(queryLower))
        : results;

      let circuitOpenCount = 0;
      let inactiveEnabledCount = 0;
      for (const id of knownIds) {
        const metric = getMetric(id);
        const meta = state.pluginMeta.get(id);
        const crashes = Math.max(metric.crashes, Number(meta?.health?.crashesInWindow || 0));
        if (crashes >= 3 || Boolean(meta?.health?.circuitOpen)) circuitOpenCount++;
        if (meta && meta.enabled !== false && meta.active === false) inactiveEnabledCount++;
      }

      const diagCard = doc.createElement('div');
      diagCard.className = 'ag-diag-subcard';
      diagCard.id = 'agy-diagnostics-summary-card';

      const isExpanded = Boolean(
        state.diagnosticsExpanded
        || circuitOpenCount > 0
        || inactiveEnabledCount > 0
        || (queryLower && (visibleIds.length > 0 || visibleAnchors.length > 0))
      );

      // 摘要与折叠切换行
      const summaryRow = doc.createElement('div');
      summaryRow.className = 'settings-pref-row';
      const sInfo = doc.createElement('div');
      sInfo.className = 'ag-sv-row-info';
      const sTitle = doc.createElement('span');
      sTitle.className = 'ag-sv-row-title';
      sTitle.textContent = t('host.diag.summaryTitle');
      const sDesc = doc.createElement('span');
      sDesc.id = 'agy-diagnostics-export-status';
      sDesc.className = 'ag-sv-row-desc';
      if (state.diagnosticsExportInfo?.path) {
        sDesc.textContent = hasSplitAnchors
          ? t('host.diag.summaryWithExportSplit', {
              mounted: mountedCount,
              total: knownIds.length,
              alwaysMatched: alwaysMatchedCount,
              alwaysTotal: alwaysResults.length,
              onDemandActive: onDemandActiveCount,
              onDemandTotal: onDemandResults.length,
              path: state.diagnosticsExportInfo.path
            })
          : t('host.diag.summaryWithExport', { mounted: mountedCount, total: knownIds.length, matched: matchedCount, anchors: results.length, path: state.diagnosticsExportInfo.path });
      } else {
        const extraStatus = [
          inactiveEnabledCount > 0 ? t('host.diag.inactiveCount', { count: inactiveEnabledCount }) : '',
          circuitOpenCount > 0 ? t('host.diag.circuitOpenCount', { count: circuitOpenCount }) : ''
        ].filter(Boolean).join(' · ');
        sDesc.textContent = hasSplitAnchors
          ? t('host.diag.summaryStatusSplit', {
              mounted: mountedCount,
              total: knownIds.length,
              alwaysMatched: alwaysMatchedCount,
              alwaysTotal: alwaysResults.length,
              onDemandActive: onDemandActiveCount,
              onDemandTotal: onDemandResults.length,
              extra: extraStatus ? ` · ${extraStatus}` : ''
            })
          : t('host.diag.summaryStatus', { mounted: mountedCount, total: knownIds.length, matched: matchedCount, anchors: results.length, extra: extraStatus ? ` · ${extraStatus}` : '' });
      }
      sInfo.appendChild(sTitle);
      sInfo.appendChild(sDesc);

      const sActions = doc.createElement('div');
      sActions.className = 'ag-plugin-actions';
      const toggleDetailBtn = doc.createElement('button');
      toggleDetailBtn.type = 'button';
      toggleDetailBtn.id = 'agy-diagnostics-detail-toggle';
      toggleDetailBtn.className = 'ag-btn';
      toggleDetailBtn.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
      toggleDetailBtn.textContent = isExpanded ? t('host.diag.collapseDetails') : t('host.diag.expandDetails');
      toggleDetailBtn.addEventListener('click', () => {
        state.diagnosticsExpanded = !isExpanded;
        renderSettingsBody();
      });
      sActions.appendChild(toggleDetailBtn);
      summaryRow.appendChild(sInfo);
      summaryRow.appendChild(sActions);
      diagCard.appendChild(summaryRow);

      // 折叠明细体
      const detailBody = doc.createElement('div');
      detailBody.id = 'agy-diagnostics-detail-body';
      detailBody.className = 'ag-diag-detail-body';
      setHidden(detailBody, !isExpanded);

      const healthSub = doc.createElement('div');
      healthSub.className = 'ag-diag-subhead';
      healthSub.textContent = t('host.diag.healthSubhead', { mounted: mountedCount, total: knownIds.length });
      detailBody.appendChild(healthSub);

      const healthWrap = doc.createElement('div');
      healthWrap.id = 'agy-health-settings-card';
      if (knownIds.length === 0) {
        const empty = doc.createElement('div');
        empty.className = 'ag-sv-empty';
        empty.textContent = t('host.diag.noPluginMetrics');
        healthWrap.appendChild(empty);
      } else if (visibleIds.length === 0) {
        const empty = doc.createElement('div');
        empty.className = 'ag-sv-empty';
        empty.textContent = t('host.diag.noMatchingMetrics', { query: state.settingsSearchQuery });
        healthWrap.appendChild(empty);
      } else {
        for (const id of visibleIds) {
          const metric = getMetric(id);
          const meta = state.pluginMeta.get(id);
          const crashes = Math.max(metric.crashes, Number(meta?.health?.crashesInWindow || 0));
          const circuitOpen = crashes >= 3 || Boolean(meta?.health?.circuitOpen);
          const isMissingPath = Boolean(
            (meta?.installHealth && meta.installHealth.status !== 'ok') ||
            meta?.health?.lastErrorCode === 'INSTALL_PATH_MISSING'
          );
          const isDisabled = meta?.enabled === false;
          const isInactive = !isDisabled && meta?.active === false;
          const localRenderErr = state.rendererErrors.get(id);
          const errText = localRenderErr?.message || meta?.health?.lastError || '';
          const bestRepair = Array.isArray(meta?.installHealth?.repairCandidates)
            ? meta.installHealth.repairCandidates[0]
            : null;

          const row = doc.createElement('div');
          row.className = 'settings-pref-row';
          row.setAttribute('data-health-plugin', id);

          const info = doc.createElement('div');
          info.className = 'ag-sv-row-info';
          const nameLine = doc.createElement('span');
          nameLine.className = 'ag-sv-row-title';
          nameLine.textContent = pickLocaleText(meta?.displayName, id);
          const textSpan = doc.createElement('span');
          textSpan.className = 'ag-sv-row-desc';
          const isBackendOnly = meta?.hasRenderer === false;
          textSpan.textContent = isBackendOnly
            ? `${id} · ${t('host.diag.backendOnlyTag')} · crashes=${crashes}${errText ? ` · ${errText}` : ''}`
            : `${id} · mount=${metric.mountMs}ms · obs=${metric.observerMs || 0}ms · timers=${metric.timersCount} · crashes=${crashes}${errText ? ` · ${errText}` : ''}`;
          info.appendChild(nameLine);
          info.appendChild(textSpan);
          row.appendChild(info);

          const right = doc.createElement('div');
          right.className = 'ag-plugin-actions';
          if (isMissingPath) {
            const missChip = doc.createElement('span');
            missChip.className = 'ag-chip';
            missChip.setAttribute('data-tone', 'danger');
            missChip.textContent = meta?.installHealth?.status === 'broken_symlink' ? t('host.diag.brokenSymlink') : t('host.diag.fileMissing');
            right.appendChild(missChip);
          } else if (circuitOpen) {
            const chip = doc.createElement('span');
            chip.className = 'ag-chip';
            chip.setAttribute('data-tone', 'danger');
            chip.textContent = t('host.diag.circuitOpenChip');
            right.appendChild(chip);
          } else if (isDisabled) {
            const offChip = doc.createElement('span');
            offChip.className = 'ag-chip';
            offChip.textContent = t('host.diag.disabledChip');
            right.appendChild(offChip);
          } else if (isInactive) {
            const warnChip = doc.createElement('span');
            warnChip.className = 'ag-chip';
            warnChip.setAttribute('data-tone', errText ? 'danger' : 'warn');
            warnChip.textContent = t('host.diag.inactiveChip');
            right.appendChild(warnChip);
          } else if (localRenderErr || (meta?.health?.lastErrorStage === 'renderer' && errText)) {
            const renChip = doc.createElement('span');
            renChip.className = 'ag-chip';
            renChip.setAttribute('data-tone', 'warn');
            renChip.textContent = t('host.diag.injectFailedChip');
            right.appendChild(renChip);
          } else {
            const okChip = doc.createElement('span');
            okChip.className = 'ag-chip';
            const mountedNow = isPluginMounted(id);
            okChip.setAttribute('data-tone', mountedNow ? 'accent' : 'warn');
            okChip.textContent = mountedNow ? t('host.diag.healthyChip') : t('host.diag.unmountedChip');
            right.appendChild(okChip);
          }
          if (isMissingPath && bestRepair && hasBridge) {
            const repBtn = doc.createElement('button');
            repBtn.type = 'button';
            repBtn.className = 'ag-btn ag-btn-primary';
            repBtn.setAttribute('data-diag-row-repair', id);
            repBtn.disabled = Boolean(state.manageBusyId);
            repBtn.textContent = t('host.diag.repairBtn');
            repBtn.addEventListener('click', () => {
              repairPluginFromUi(id, { mode: 'auto' });
            });
            right.appendChild(repBtn);
          } else if ((isInactive || localRenderErr || (meta?.health?.lastErrorStage === 'renderer' && errText)) && !isMissingPath && hasBridge) {
            const actBtn = doc.createElement('button');
            actBtn.type = 'button';
            actBtn.className = 'ag-btn ag-btn-primary';
            actBtn.setAttribute('data-diag-row-activate', id);
            actBtn.disabled = Boolean(state.manageBusyId);
            actBtn.textContent = t('host.diag.activateBtn');
            actBtn.addEventListener('click', () => {
              activatePluginFromUi(id, { resetCircuit: true });
            });
            right.appendChild(actBtn);
          }
          if (isMissingPath || circuitOpen || isInactive || errText) {
            const inspBtn = doc.createElement('button');
            inspBtn.type = 'button';
            inspBtn.className = 'ag-btn';
            inspBtn.setAttribute('data-diag-row-inspect', id);
            inspBtn.textContent = t('host.diag.inspectBtn');
            inspBtn.addEventListener('click', () => {
              state.activeSettingsTab = 'plugins';
              state.marketplaceOpen = false;
              state.marketplaceSourcesOpen = false;
              state.hostUpdateOpen = false;
              state.selectedPluginId = id;
              state.focusPluginDiagnostics = id;
              renderSettingsBody();
            });
            right.appendChild(inspBtn);
          }
          if (crashes > 0 || circuitOpen) {
            const resetBtn = doc.createElement('button');
            resetBtn.type = 'button';
            resetBtn.className = 'ag-btn';
            resetBtn.setAttribute('data-reset-circuit', id);
            resetBtn.disabled = Boolean(state.manageBusyId);
            resetBtn.textContent = t('host.diag.resetCircuitBtn');
            resetBtn.addEventListener('click', () => {
              api.reEnablePlugin(id);
              const initialLabel = getPluginDisplayName(id);
              if (hasBridge) {
                void runManageAction(id, t('host.diag.resettingCircuit', { id: initialLabel }), async () => {
                  const res = await hostBridgePost('/host/reload', { pluginId: id, resetCircuit: true });
                  applyManagePayload(res);
                  if (meta?.health) {
                    meta.health = { ...meta.health, crashesInWindow: 0, circuitOpen: false };
                  }
                  const pluginLabel = getPluginDisplayName(id, initialLabel);
                  state.manageToast = { tone: 'info', spinning: false, text: t('host.diag.resetCircuitDone', { id: pluginLabel }) };
                });
                return;
              }
              if (meta?.health) {
                meta.health = { ...meta.health, crashesInWindow: 0, circuitOpen: false };
              }
              state.manageToast = { tone: 'info', spinning: false, text: t('host.diag.resetCircuitCountDone', { id: initialLabel }) };
              renderSettingsBody();
            });
            right.appendChild(resetBtn);
          }
          row.appendChild(right);
          healthWrap.appendChild(row);
        }
      }
      detailBody.appendChild(healthWrap);

      const anchorSub = doc.createElement('div');
      anchorSub.className = 'ag-diag-subhead';
      anchorSub.textContent = hasSplitAnchors
        ? t('host.diag.anchorSubheadSplit', {
            alwaysMatched: alwaysMatchedCount,
            alwaysTotal: alwaysResults.length,
            onDemandActive: onDemandActiveCount,
            onDemandTotal: onDemandResults.length
          })
        : t('host.diag.anchorSubhead', { matched: matchedCount, total: results.length });
      detailBody.appendChild(anchorSub);

      const anchorWrap = doc.createElement('div');
      anchorWrap.id = 'agy-anchor-health-card';
      if (visibleAnchors.length === 0) {
        const empty = doc.createElement('div');
        empty.className = 'ag-sv-empty';
        empty.textContent = t('host.diag.noMatchingAnchors', { query: state.settingsSearchQuery });
        anchorWrap.appendChild(empty);
      } else {
        const grid = doc.createElement('div');
        grid.className = 'ag-anchor-grid';
        for (const r of visibleAnchors) {
          const cell = doc.createElement('div');
          cell.className = 'ag-anchor-item';
          cell.setAttribute('data-anchor-name', r.name);
          cell.setAttribute('data-anchor-presence', r.presence);
          cell.setAttribute('data-anchor-status', r.status);
          cell.setAttribute('data-anchor-matched', r.hit ? 'true' : 'false');
          const nameWrap = doc.createElement('div');
          nameWrap.className = 'ag-anchor-meta';
          const nameEl = doc.createElement('span');
          nameEl.className = 'ag-anchor-name';
          nameEl.textContent = r.name;
          nameWrap.appendChild(nameEl);
          if (hasSplitAnchors) {
            const kindEl = doc.createElement('span');
            kindEl.className = 'ag-anchor-kind';
            kindEl.textContent = r.presence === 'on-demand'
              ? t('host.diag.anchorKindOnDemand')
              : t('host.diag.anchorKindAlways');
            nameWrap.appendChild(kindEl);
          }
          const statusChip = doc.createElement('span');
          statusChip.className = 'ag-chip';
          if (r.status === 'ok') {
            statusChip.setAttribute('data-tone', 'accent');
            statusChip.textContent = t('host.diag.anchorHit');
          } else if (r.status === 'inactive') {
            statusChip.setAttribute('data-tone', 'muted');
            statusChip.textContent = t('host.diag.anchorInactive');
          } else {
            statusChip.setAttribute('data-tone', 'warn');
            statusChip.textContent = t('host.diag.anchorMiss');
          }
          cell.appendChild(nameWrap);
          cell.appendChild(statusChip);
          grid.appendChild(cell);
        }
        anchorWrap.appendChild(grid);
      }
      detailBody.appendChild(anchorWrap);

      diagCard.appendChild(detailBody);
      body.appendChild(diagCard);
    }

    function formatHealthDuration(ms) {
      const val = Number(ms);
      if (!Number.isFinite(val) || val <= 0) return '0s';
      if (val < 1000) return `${Math.round(val)}ms`;
      if (val < 60000) return `${(val / 1000).toFixed(1)}s`;
      const mins = Math.floor(val / 60000);
      const secs = Math.floor((val % 60000) / 1000);
      return `${mins}m ${secs}s`;
    }

    function buildMergedAnchorRows(health, queryLower = '') {
      const liveProbe = probeHealthAnchors();
      const liveByName = new Map(liveProbe.items.map((item) => [item.name, item]));
      const remoteItems = Array.isArray(health?.injection?.anchors?.items) ? health.injection.anchors.items : [];
      const remoteByName = new Map(remoteItems.map((item) => [item.name, item]));
      const names = Array.from(new Set([
        ...remoteItems.map((item) => item.name),
        ...liveProbe.items.map((item) => item.name)
      ]));
      const rows = names.map((name) => {
        const live = liveByName.get(name) || null;
        const remote = remoteByName.get(name) || null;
        const presence = live?.presence || remote?.presence || getAnchorPresence(name);
        const status = live ? live.status : (remote?.status || (presence === 'on-demand' ? 'inactive' : 'missing'));
        const matchedSelector = live ? live.matchedSelector : (remote?.matchedSelector || null);
        const affectedPlugins = Array.isArray(remote?.affectedPlugins) ? remote.affectedPlugins : [];
        return { name, presence, status, matchedSelector, affectedPlugins };
      });
      if (!queryLower) return rows;
      return rows.filter((row) => `${row.name} ${row.matchedSelector || ''} ${row.affectedPlugins.join(' ')}`.toLowerCase().includes(queryLower));
    }

    function buildMergedPluginHealthRows(health, queryLower = '') {
      const remotePlugins = Array.isArray(health?.plugins) ? health.plugins : [];
      const remoteById = new Map(remotePlugins.map((p) => [p.id, p]));
      const allIds = Array.from(new Set([
        ...remotePlugins.map((p) => p.id),
        ...state.pluginInstances.keys(),
        ...state.isolatedPlugins.keys(),
        ...state.rendererErrors.keys(),
        ...state.pluginMeta.keys()
      ])).sort();
      const rows = allIds.map((id) => {
        const remote = remoteById.get(id) || null;
        const meta = state.pluginMeta.get(id) || null;
        const localErr = state.rendererErrors.get(id) || null;
        const enabled = remote ? Boolean(remote.enabled) : (meta?.enabled !== false);
        const nodeState = remote?.nodeState || (enabled ? (meta?.active === false ? 'inactive' : 'not_applicable') : 'disabled');
        const localMounted = state.pluginInstances.has(id) || state.isolatedPlugins.has(id);
        const hasRenderer = remote?.hasRenderer !== undefined ? Boolean(remote.hasRenderer) : meta?.hasRenderer;
        const rendererMounted = localErr
          ? false
          : (localMounted ? true : Boolean(remote?.rendererMounted));
        const lastError = localErr?.message || remote?.lastError || meta?.health?.lastError || null;
        const lastErrorStack = localErr?.stack || remote?.lastErrorStack || meta?.health?.lastErrorStack || null;
        const mounted = typeof remote?.mounted === 'boolean' && !localErr
          ? (localMounted ? true : remote.mounted)
          : (enabled && !lastError && nodeState !== 'error'
              ? (hasRenderer === false ? nodeState === 'active' : rendererMounted)
              : false);
        const affectedByMissingAnchors = Array.isArray(remote?.affectedByMissingAnchors)
          ? remote.affectedByMissingAnchors
          : [];
        return {
          id,
          name: remote?.name || pickLocaleText(meta?.displayName, id),
          enabled,
          nodeState,
          hasRenderer,
          mounted,
          rendererMounted,
          lastError,
          lastErrorStack,
          affectedByMissingAnchors
        };
      });
      if (!queryLower) return rows;
      return rows.filter((row) => `${row.id} ${row.name} ${row.lastError || ''}`.toLowerCase().includes(queryLower));
    }

    function appendKvCardItem(grid, label, value, mono = false) {
      const item = doc.createElement('div');
      item.className = 'ag-sm-kv-item';
      const lbl = doc.createElement('span');
      lbl.className = 'ag-sm-kv-label';
      lbl.textContent = label;
      const valEl = doc.createElement('span');
      valEl.className = mono ? 'ag-sm-kv-val ag-sm-mono' : 'ag-sm-kv-val';
      valEl.textContent = value;
      item.appendChild(lbl);
      item.appendChild(valEl);
      grid.appendChild(item);
    }

    function renderSafeModeDiagnosticsView(body) {
      const hasBridge = hasBridgeAvailable();
      const queryLower = state.settingsSearchQuery.trim().toLowerCase();
      const health = state.hostHealth;
      const safeStatus = state.safeMode || computeSafeModeStatus();

      // 1. 故障摘要与升级事件
      const summaryActions = doc.createElement('div');
      summaryActions.className = 'ag-plugin-actions';

      const refreshHealthBtn = doc.createElement('button');
      refreshHealthBtn.type = 'button';
      refreshHealthBtn.id = 'agy-safe-mode-refresh-btn';
      refreshHealthBtn.className = 'ag-btn';
      refreshHealthBtn.disabled = Boolean(state.hostHealthLoading) || !hasBridge;
      refreshHealthBtn.appendChild(createIconEl('refresh'));
      const refreshLbl = doc.createElement('span');
      refreshLbl.textContent = state.hostHealthLoading ? t('host.safeMode.refreshing') : t('host.safeMode.refreshBtn');
      refreshHealthBtn.appendChild(refreshLbl);
      refreshHealthBtn.addEventListener('click', () => {
        void fetchHostHealth({ reportFirst: true });
      });
      summaryActions.appendChild(refreshHealthBtn);

      const exitSafeViewBtn = doc.createElement('button');
      exitSafeViewBtn.type = 'button';
      exitSafeViewBtn.id = 'agy-safe-mode-manage-btn';
      exitSafeViewBtn.className = 'ag-btn';
      exitSafeViewBtn.textContent = t('host.safeMode.managePluginsBtn');
      exitSafeViewBtn.addEventListener('click', () => {
        state.safeModeViewOpen = false;
        renderSettingsBody();
      });
      summaryActions.appendChild(exitSafeViewBtn);

      const faultSection = createSectionBlock(
        t('host.safeMode.faultSectionTitle'),
        t('host.safeMode.faultSectionDesc'),
        summaryActions
      );
      faultSection.id = 'agy-safe-mode-diagnostics-view';

      const faultCard = doc.createElement('div');
      faultCard.className = 'settings-card-box';
      faultCard.id = 'agy-safe-mode-fault-card';

      const fault = health?.fault || null;
      const hasFault = Boolean(safeStatus.active || fault?.active);
      const banner = doc.createElement('div');
      banner.className = 'ag-sm-banner';
      banner.setAttribute('data-tone', hasFault ? (safeStatus.topbarMissing || safeStatus.settingsInjectionFailed || fault?.active ? 'danger' : 'warn') : 'ok');

      const bannerMain = doc.createElement('div');
      bannerMain.className = 'ag-sm-banner-main';
      const titleRow = doc.createElement('div');
      titleRow.className = 'ag-sm-banner-title-row';

      const bTitle = doc.createElement('span');
      bTitle.className = 'ag-sm-banner-title';
      bTitle.textContent = hasFault
        ? t('host.safeMode.currentFault', { code: fault?.code || (safeStatus.topbarMissing ? 'topbar_missing' : (safeStatus.settingsInjectionFailed ? 'settings_injection_failed' : 'plugin_error')) })
        : t('host.safeMode.noActiveFault');
      titleRow.appendChild(bTitle);

      if (fault?.exceeded5s) {
        const exChip = doc.createElement('span');
        exChip.className = 'ag-chip';
        exChip.setAttribute('data-tone', 'danger');
        exChip.textContent = t('host.safeMode.alertOver5s');
        titleRow.appendChild(exChip);
      }
      if (fault?.active) {
        const durChip = doc.createElement('span');
        durChip.className = 'ag-chip';
        durChip.setAttribute('data-tone', 'warn');
        durChip.textContent = t('host.safeMode.durationLabel', { duration: formatHealthDuration(fault.durationMs) });
        titleRow.appendChild(durChip);
      }
      bannerMain.appendChild(titleRow);

      const bDesc = doc.createElement('div');
      bDesc.className = 'ag-sm-banner-desc';
      const reasonParts = [];
      if (fault?.reason) reasonParts.push(t('host.safeMode.daemonReason', { reason: fault.reason }));
      if (safeStatus.reasons.length > 0) reasonParts.push(t('host.safeMode.uiReason', { reasons: safeStatus.reasons.join('; ') }));
      if (fault?.since) reasonParts.push(t('host.safeMode.sinceLabel', { since: fault.since }));
      if (state.hostHealthError) reasonParts.push(t('host.safeMode.statusFetchFailed', { error: state.hostHealthError }));
      bDesc.textContent = reasonParts.length > 0 ? reasonParts.join(' · ') : t('host.safeMode.allHealthyDesc');
      bannerMain.appendChild(bDesc);

      banner.appendChild(bannerMain);
      faultCard.appendChild(banner);

      const upgradeSub = doc.createElement('div');
      upgradeSub.className = 'ag-diag-subhead';
      const upgradeEvents = Array.isArray(health?.antigravity?.upgradeEvents) ? health.antigravity.upgradeEvents : [];
      upgradeSub.textContent = t('host.safeMode.upgradeSubhead', { count: upgradeEvents.length });
      faultCard.appendChild(upgradeSub);

      const upgradeList = doc.createElement('div');
      upgradeList.id = 'agy-safe-mode-upgrade-events';
      upgradeList.className = 'ag-sm-list';
      if (upgradeEvents.length === 0) {
        const emptyUp = doc.createElement('div');
        emptyUp.className = 'ag-sv-empty';
        emptyUp.textContent = t('host.safeMode.noUpgradeEvents');
        upgradeList.appendChild(emptyUp);
      } else {
        for (const ev of upgradeEvents) {
          const item = doc.createElement('div');
          item.className = 'ag-sm-list-item';
          const head = doc.createElement('div');
          head.className = 'ag-sm-list-head';
          const verSpan = doc.createElement('span');
          verSpan.className = 'ag-sv-row-title ag-sm-mono';
          verSpan.textContent = `${ev.fromVersion} -> ${ev.toVersion}`;
          const outChip = doc.createElement('span');
          outChip.className = 'ag-chip';
          outChip.setAttribute('data-tone', ev.outcome === 'succeeded' ? 'accent' : (ev.outcome === 'failed' || ev.outcome === 'blocked' ? 'danger' : 'warn'));
          outChip.textContent = formatUpdateOutcomeLabel(ev.outcome, '—');
          head.appendChild(verSpan);
          head.appendChild(outChip);
          const detail = doc.createElement('span');
          detail.className = 'ag-sv-row-desc';
          detail.textContent = `${ev.at}${ev.pid ? ` · PID ${ev.pid}` : ''}${ev.reason ? ` · ${ev.reason}` : ''}`;
          item.appendChild(head);
          item.appendChild(detail);
          upgradeList.appendChild(item);
        }
      }
      faultCard.appendChild(upgradeList);
      faultSection.appendChild(faultCard);
      body.appendChild(faultSection);

      // 2. 页面锚点检测表
      const anchorRows = buildMergedAnchorRows(health, queryLower);
      const healthyAnchors = anchorRows.filter((r) => r.status === 'ok').length;
      const missingAnchorsCount = anchorRows.filter((r) => r.status === 'missing').length;
      const probeSourceLabel = health?.injection?.probeSource === 'static' ? t('host.safeMode.probeStatic') : t('host.safeMode.probeLive');

      const anchorSection = createSectionBlock(
        t('host.safeMode.anchorSectionTitle', { healthy: healthyAnchors, total: anchorRows.length, missing: missingAnchorsCount }),
        t('host.safeMode.anchorSectionDesc', { source: probeSourceLabel })
      );
      const anchorCard = doc.createElement('div');
      anchorCard.className = 'settings-card-box';
      anchorCard.id = 'agy-safe-mode-anchors-card';

      const tableWrap = doc.createElement('div');
      tableWrap.className = 'ag-sm-table-wrap';
      const table = doc.createElement('table');
      table.id = 'agy-safe-mode-anchors-table';
      table.className = 'ag-sm-table';

      const thead = doc.createElement('thead');
      const headRow = doc.createElement('tr');
      for (const colTitle of [t('host.safeMode.colAnchor'), t('host.safeMode.colStatus'), t('host.safeMode.colSelector'), t('host.safeMode.colAffected')]) {
        const th = doc.createElement('th');
        th.textContent = colTitle;
        headRow.appendChild(th);
      }
      thead.appendChild(headRow);
      table.appendChild(thead);

      const tbody = doc.createElement('tbody');
      if (anchorRows.length === 0) {
        const tr = doc.createElement('tr');
        const td = doc.createElement('td');
        td.textContent = t('host.safeMode.noAnchorData');
        tr.appendChild(td);
        tbody.appendChild(tr);
      } else {
        for (const row of anchorRows) {
          const tr = doc.createElement('tr');
          tr.setAttribute('data-anchor-name', row.name);
          tr.setAttribute('data-anchor-presence', row.presence || 'always');
          tr.setAttribute('data-anchor-status', row.status);

          const tdName = doc.createElement('td');
          tdName.className = 'ag-sm-mono';
          tdName.textContent = row.name;

          const tdStatus = doc.createElement('td');
          const sChip = doc.createElement('span');
          sChip.className = 'ag-chip';
          if (row.status === 'ok') {
            sChip.setAttribute('data-tone', 'accent');
            sChip.textContent = t('host.safeMode.anchorOk');
          } else if (row.status === 'inactive') {
            sChip.setAttribute('data-tone', 'muted');
            sChip.textContent = t('host.diag.anchorInactive');
          } else {
            sChip.setAttribute('data-tone', 'danger');
            sChip.textContent = t('host.safeMode.anchorMissing');
          }
          tdStatus.appendChild(sChip);

          const tdSel = doc.createElement('td');
          tdSel.className = 'ag-sm-mono';
          tdSel.textContent = row.matchedSelector || (row.status === 'inactive' ? t('host.diag.anchorInactive') : t('host.safeMode.unmatched'));

          const tdAffected = doc.createElement('td');
          tdAffected.textContent = row.affectedPlugins.length > 0 ? row.affectedPlugins.join(', ') : '—';

          tr.appendChild(tdName);
          tr.appendChild(tdStatus);
          tr.appendChild(tdSel);
          tr.appendChild(tdAffected);
          tbody.appendChild(tr);
        }
      }
      table.appendChild(tbody);
      tableWrap.appendChild(table);
      anchorCard.appendChild(tableWrap);
      anchorSection.appendChild(anchorCard);
      body.appendChild(anchorSection);

      // 3. 插件健康列表
      const pluginRows = buildMergedPluginHealthRows(health, queryLower);
      const pluginSection = createSectionBlock(
        t('host.safeMode.pluginSectionTitle', { count: pluginRows.length }),
        t('host.safeMode.pluginSectionDesc')
      );
      const pluginCard = doc.createElement('div');
      pluginCard.className = 'settings-card-box';
      pluginCard.id = 'agy-safe-mode-plugins-card';

      const pluginList = doc.createElement('div');
      pluginList.className = 'ag-sm-list';
      if (pluginRows.length === 0) {
        const emptyPl = doc.createElement('div');
        emptyPl.className = 'ag-sv-empty';
        emptyPl.textContent = t('host.safeMode.noPlugins');
        pluginList.appendChild(emptyPl);
      } else {
        for (const p of pluginRows) {
          const item = doc.createElement('div');
          item.className = 'ag-sm-list-item';
          item.setAttribute('data-safe-mode-plugin', p.id);

          const head = doc.createElement('div');
          head.className = 'ag-sm-list-head';

          const titleWrap = doc.createElement('div');
          titleWrap.className = 'ag-sv-row-info';
          const nameEl = doc.createElement('span');
          nameEl.className = 'ag-sv-row-title';
          nameEl.textContent = `${p.name} (${p.id})`;
          titleWrap.appendChild(nameEl);

          const chips = doc.createElement('div');
          chips.className = 'ag-plugin-actions';
          const nodeStateLabels = {
            active: t('host.safeMode.nodeActive'),
            not_applicable: t('host.safeMode.nodeUiOnly'),
            inactive: t('host.safeMode.nodeInactive'),
            error: t('host.safeMode.nodeError'),
            starting: t('host.safeMode.nodeStarting'),
            stopped: t('host.safeMode.nodeStopped')
          };
          const nodeChip = doc.createElement('span');
          nodeChip.className = 'ag-chip';
          nodeChip.setAttribute('data-tone', p.nodeState === 'error' || p.nodeState === 'inactive' ? 'danger' : (p.nodeState === 'active' ? 'accent' : 'muted'));
          nodeChip.textContent = t('host.safeMode.backendStatus', { status: nodeStateLabels[p.nodeState] || p.nodeState });
          const renChip = doc.createElement('span');
          renChip.className = 'ag-chip';
          const isMountedRow = typeof p.mounted === 'boolean' ? p.mounted : Boolean(p.rendererMounted);
          renChip.setAttribute('data-tone', isMountedRow ? 'accent' : (p.enabled ? 'warn' : 'muted'));
          renChip.textContent = t('host.safeMode.uiStatus', {
            status: isMountedRow
              ? (p.hasRenderer === false ? t('host.diag.backendOnlyTag') : t('host.safeMode.uiMounted'))
              : t('host.safeMode.uiUnmounted')
          });
          chips.appendChild(nodeChip);
          chips.appendChild(renChip);

          head.appendChild(titleWrap);
          head.appendChild(chips);
          item.appendChild(head);

          if (p.affectedByMissingAnchors.length > 0) {
            const aff = doc.createElement('span');
            aff.className = 'ag-sv-row-desc';
            aff.textContent = t('host.safeMode.missingAnchors', { anchors: p.affectedByMissingAnchors.join(', ') });
            item.appendChild(aff);
          }

          if (p.lastError) {
            const errLine = doc.createElement('span');
            errLine.className = 'ag-sv-row-desc ag-plugin-meta-danger';
            errLine.textContent = t('host.safeMode.lastError', { error: p.lastError });
            item.appendChild(errLine);
          }

          if (p.lastErrorStack) {
            const stackPre = doc.createElement('pre');
            stackPre.className = 'ag-sm-stack';
            stackPre.textContent = p.lastErrorStack;
            item.appendChild(stackPre);
          }

          pluginList.appendChild(item);
        }
      }
      pluginCard.appendChild(pluginList);
      pluginSection.appendChild(pluginCard);
      body.appendChild(pluginSection);

      // 4. 后台服务 / Antigravity / 调试连接摘要
      const sysSection = createSectionBlock(
        t('host.safeMode.sysSectionTitle'),
        t('host.safeMode.sysSectionDesc')
      );
      const sysCard = doc.createElement('div');
      sysCard.className = 'settings-card-box';
      sysCard.id = 'agy-safe-mode-system-card';

      const kvGrid = doc.createElement('div');
      kvGrid.className = 'ag-sm-kv-grid';

      const dInfo = health?.daemon;
      const envIsolationText = dInfo
        ? (dInfo.hasSessionEnvPollution
          ? t('host.safeMode.envPolluted', { vars: (dInfo.inheritedSessionVars || []).join(', ') || t('host.common.unknownError') })
          : t('host.safeMode.envIsolated', { count: (dInfo.inheritedSessionVars || []).length }))
        : t('host.safeMode.envUnknown');
      appendKvCardItem(
        kvGrid,
        t('host.safeMode.daemonIsolationLabel'),
        dInfo
          ? t('host.safeMode.daemonIsolationVal', { pid: dInfo.pid ?? '—', port: dInfo.bridgePort ?? '—', env: envIsolationText })
          : t('host.safeMode.localPortVal', { port: state.bridgePort || '—', env: envIsolationText })
      );

      const aInfo = health?.antigravity;
      appendKvCardItem(
        kvGrid,
        t('host.safeMode.agProcessLabel'),
        aInfo
          ? t('host.safeMode.agProcessVal', {
              version: aInfo.version || state.antigravityVersion,
              pid: aInfo.pid ?? '—',
              debugSwitch: aInfo.hasDebugSwitch ? t('host.safeMode.debugOn') : t('host.safeMode.debugOff'),
              running: aInfo.running ? t('host.safeMode.running') : t('host.safeMode.notRunning')
            })
          : t('host.safeMode.agProcessNoSnap', { version: state.antigravityVersion })
      );

      const cInfo = health?.cdp;
      const matchedTargets = Array.isArray(cInfo?.targets?.matched) ? cInfo.targets.matched : [];
      const filteredTargets = Array.isArray(cInfo?.targets?.filtered) ? cInfo.targets.filtered : [];
      appendKvCardItem(
        kvGrid,
        t('host.safeMode.cdpLabel'),
        cInfo
          ? t('host.safeMode.cdpVal', {
              port: cInfo.port ?? '—',
              reach: cInfo.reachable ? t('host.safeMode.cdpReachable') : t('host.safeMode.cdpUnreachable'),
              matched: matchedTargets.length,
              filtered: filteredTargets.length
            })
          : t('host.safeMode.cdpNoSnap')
      );

      appendKvCardItem(
        kvGrid,
        t('host.safeMode.injectionLabel'),
        t('host.safeMode.injectionVal', {
          count: health?.injection?.injectedCount ?? 0,
          status: aInfo?.lastRelaunch?.status || '—',
          reason: aInfo?.lastRelaunch?.reason ? (isEnLocale() ? ` (${aInfo.lastRelaunch.reason})` : `（${aInfo.lastRelaunch.reason}）`) : ''
        })
      );

      sysCard.appendChild(kvGrid);

      if (matchedTargets.length > 0 || filteredTargets.length > 0) {
        const cdpSub = doc.createElement('div');
        cdpSub.className = 'ag-diag-subhead';
        cdpSub.textContent = t('host.safeMode.cdpSubhead', { matched: matchedTargets.length, filtered: filteredTargets.length });
        sysCard.appendChild(cdpSub);

        const cdpList = doc.createElement('div');
        cdpList.id = 'agy-safe-mode-cdp-targets';
        cdpList.className = 'ag-sm-list';

        for (const tTarget of matchedTargets) {
          const item = doc.createElement('div');
          item.className = 'ag-sm-list-item';
          item.setAttribute('data-cdp-target-kind', 'matched');
          const head = doc.createElement('div');
          head.className = 'ag-sm-list-head';
          const urlEl = doc.createElement('span');
          urlEl.className = 'ag-sm-mono';
          urlEl.textContent = tTarget.url || '(no url)';
          const chip = doc.createElement('span');
          chip.className = 'ag-chip';
          chip.setAttribute('data-tone', 'accent');
          chip.textContent = t('host.safeMode.cdpMatchedChip', { type: tTarget.type || 'page' });
          head.appendChild(urlEl);
          head.appendChild(chip);
          item.appendChild(head);
          cdpList.appendChild(item);
        }

        for (const f of filteredTargets) {
          const item = doc.createElement('div');
          item.className = 'ag-sm-list-item';
          item.setAttribute('data-cdp-target-kind', 'filtered');
          const head = doc.createElement('div');
          head.className = 'ag-sm-list-head';
          const urlEl = doc.createElement('span');
          urlEl.className = 'ag-sm-mono';
          urlEl.textContent = f.url || '(no url)';
          const chip = doc.createElement('span');
          chip.className = 'ag-chip';
          chip.setAttribute('data-tone', 'warn');
          chip.textContent = t('host.safeMode.cdpIgnoredChip', { reason: f.filterReason });
          head.appendChild(urlEl);
          head.appendChild(chip);
          item.appendChild(head);
          cdpList.appendChild(item);
        }
        sysCard.appendChild(cdpList);
      }

      sysSection.appendChild(sysCard);
      body.appendChild(sysSection);
    }

    function isSettingsOnHostHome() {
      return state.activeSettingsTab === 'plugins'
        && !state.selectedPluginId
        && !state.marketplaceOpen
        && !state.marketplaceSourcesOpen
        && !state.hostUpdateOpen
        && !state.safeModeViewOpen;
    }

    function getCurrentSettingsScrollKey() {
      if (state.activeSettingsTab === 'plugins') {
        if (state.selectedPluginId) return `plugin:${state.selectedPluginId}`;
        if (state.marketplaceSourcesOpen) return 'host:marketplace-sources';
        if (state.marketplaceOpen) return 'host:marketplace';
        if (state.hostUpdateOpen) return 'host:host-update';
        if (state.safeModeViewOpen) return 'host:safe-mode';
        return 'host:plugins';
      }
      return `host:${state.activeSettingsTab || 'plugins'}`;
    }

    function renderSettingsBody() {
      const rootEl = getActiveSettingsRootEl();
      if (!rootEl) return;
      const parts = ensureSettingsViewSkeleton(rootEl);
      if (!parts) return;
      syncSettingsTopbarActiveState(rootEl);
      const { stickyHeader, stickyCrumbSlot, stickyCloseBtn, scrollEl, body, toastLayer } = parts;

      const prevScrollKey = state.activeScrollViewKey;
      if (prevScrollKey && scrollEl) {
        state.viewScrollPositions.set(prevScrollKey, Math.max(0, Number(scrollEl.scrollTop) || 0));
      }
      const nextScrollKey = getCurrentSettingsScrollKey();
      const targetScrollTop = nextScrollKey === prevScrollKey
        ? Math.max(0, Number(scrollEl?.scrollTop) || 0)
        : (state.viewScrollPositions.get(nextScrollKey) || 0);

      clearElement(stickyCrumbSlot);
      clearElement(toastLayer);
      clearElement(body);
      setHidden(stickyHeader, true);
      if (rootEl.removeAttribute) {
        rootEl.removeAttribute('data-has-sticky-crumb');
      }
      const isNativeRoot = rootEl?.id === 'agy-native-settings-root' || state.settingsMode !== 'modal';
      if (stickyCloseBtn) {
        setHidden(stickyCloseBtn, isNativeRoot);
      }

      const mountStickyBreadcrumb = (crumbEl) => {
        if (!crumbEl) return;
        clearElement(stickyCrumbSlot);
        stickyCrumbSlot.appendChild(crumbEl);
        setHidden(stickyHeader, false);
        if (rootEl.setAttribute) {
          rootEl.setAttribute('data-has-sticky-crumb', 'true');
        }
      };

      renderToastBanner(toastLayer);
      renderHostRestartBanner(toastLayer, hasBridgeAvailable());

      const viewOpts = { toastLayer, mountStickyBreadcrumb, breadcrumbContainer: stickyCrumbSlot };
      if (state.activeSettingsTab === 'settings') {
        renderSettingsTab(body, viewOpts);
      } else if (state.selectedPluginId) {
        renderPluginDetailView(body, state.selectedPluginId, viewOpts);
      } else if (state.marketplaceSourcesOpen) {
        renderMarketplaceSourcesDetailView(body, viewOpts);
        if (stickyCrumbSlot.children.length > 0) {
          setHidden(stickyHeader, false);
          if (rootEl.setAttribute) {
            rootEl.setAttribute('data-has-sticky-crumb', 'true');
          }
        }
      } else if (state.marketplaceOpen) {
        renderMarketplaceView(body, viewOpts);
      } else if (state.safeModeViewOpen) {
        renderSafeModeDiagnosticsView(body);
      } else {
        renderPluginsListView(body, viewOpts);
      }

      state.activeScrollViewKey = nextScrollKey;
      if (scrollEl) {
        if (state.pendingScrollRaf && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(state.pendingScrollRaf);
          state.pendingScrollRaf = null;
        }
        state.restoringScroll = true;
        scrollEl.scrollTop = targetScrollTop;
        if (typeof requestAnimationFrame === 'function') {
          state.pendingScrollRaf = requestAnimationFrame(() => {
            state.pendingScrollRaf = null;
            if (!state.disposed && scrollEl) {
              scrollEl.scrollTop = targetScrollTop;
            }
            state.restoringScroll = false;
          });
        } else {
          state.restoringScroll = false;
        }
      }
    }

    function renderSettingsView() {
      const rootEl = getActiveSettingsRootEl();
      if (!rootEl) return;
      ensureSettingsViewSkeleton(rootEl);
      renderSettingsBody();
    }

    function openFallbackModal() {
      ensureDomShell();
      if (!modalBackdropEl || !modalSettingsRootEl) return false;
      closeAllPopovers('__settings__');
      setHidden(modalBackdropEl, false);
      state.settingsMode = 'modal';
      settingsBtnEl?.setAttribute?.('data-active', 'true');
      updateElevationAttr();
      renderSettingsView();
      if (state.activeSettingsTab === 'plugins' && hasBridgeAvailable() && !state.manageLoading) {
        void fetchManagePlugins();
      } else if (state.activeSettingsTab === 'settings' && hasBridgeAvailable()) {
        if (!state.notificationsLoading) void fetchNotificationsState();
        if (!state.updatesStatusLoading) void fetchUpdateStatus();
      }
      return true;
    }

    function closeSettings() {
      const activeRoot = getActiveSettingsRootEl();
      const scrollEl = activeRoot?.querySelector ? activeRoot.querySelector('#agy-settings-scroll') : null;
      if (state.activeScrollViewKey && scrollEl) {
        state.viewScrollPositions.set(state.activeScrollViewKey, Math.max(0, Number(scrollEl.scrollTop) || 0));
      }
      state.activeScrollViewKey = null;
      if (state.pendingScrollRaf && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(state.pendingScrollRaf);
        state.pendingScrollRaf = null;
      }
      state.restoringScroll = false;
      closeFieldModal(false);
      closeMarketplaceSourceModal(false);
      resetDragReorderState();
      state.pendingFlipReorder = null;
      state.recordingShortcutKey = null;
      state.fsGrantsAllViewPluginId = null;
      state.openComboboxKey = null;
      state.commandEdits.clear();
      state.safeModeViewOpen = false;
      if (state.settingsMode === 'native') {
        deactivateNativeSettingsView();
        scheduleRuntimeHealthReport();
        return false;
      }
      if (state.settingsMode === 'modal') {
        setHidden(modalBackdropEl, true);
        state.settingsMode = 'closed';
        settingsBtnEl?.setAttribute?.('data-active', 'false');
        updateElevationAttr();
        scheduleRuntimeHealthReport();
        return false;
      }
      return false;
    }

    let activeWsPermPromptCleanup = null;

    function computeWorkspaceLevelFromGrants(targetPath, readPaths = [], writePaths = []) {
      const norm = (p) => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
      const tNorm = norm(targetPath);
      if (!tNorm) return 'none';
      const matches = (list) => (Array.isArray(list) ? list : []).some((base) => {
        const bNorm = norm(base);
        if (!bNorm) return false;
        return tNorm === bNorm || tNorm.startsWith(`${bNorm}/`);
      });
      if (matches(writePaths)) return 'read-write';
      if (matches(readPaths)) return 'read-only';
      return 'none';
    }

    function openWorkspaceAccessPrompt(req = {}) {
      const pluginId = String(req.pluginId || '').trim();
      const targetPath = String(req.path || '').trim();
      const mode = req.mode === 'revoke' ? 'revoke' : 'grant';
      const access = req.access === 'read' ? 'read' : (req.access === 'all' && mode === 'revoke' ? 'all' : 'write');
      const reason = String(req.reason || '').trim().slice(0, 240);

      if (!pluginId) {
        return Promise.resolve({ ok: false, status: 'error', code: 'PLUGIN_ID_REQUIRED', error: 'pluginId is required' });
      }
      if (!targetPath || (!targetPath.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(targetPath))) {
        return Promise.resolve({ ok: false, status: 'error', code: 'INVALID_PATH', error: t('host.fsGrants.errEmpty') });
      }
      if (activeWsPermPromptCleanup) {
        return Promise.resolve({ ok: false, status: 'error', code: 'PROMPT_IN_PROGRESS', error: t('host.wsPermModal.busy') });
      }

      const meta = state.pluginMeta.get(pluginId)
        || (Array.isArray(state.managePlugins) ? state.managePlugins.find((mp) => mp?.id === pluginId) : null)
        || null;
      const perms = Array.isArray(meta?.permissions) ? meta.permissions : [];
      const trustLevel = String(meta?.trustLevel || (pluginId.startsWith('agy-daddy.') ? 'T0' : 'T1')).toUpperCase();
      const displayName = pickLocaleText(meta?.displayName, pluginId);

      if (trustLevel === 'T0' && mode === 'grant') {
        return Promise.resolve({
          ok: true,
          status: 'approved',
          access,
          level: 'read-write',
          reloaded: false,
          alreadyGranted: true
        });
      }
      if (meta && perms.length > 0 && !perms.includes('fs:user-files')) {
        return Promise.resolve({
          ok: false,
          status: 'error',
          code: 'PERMISSION_NOT_DECLARED',
          error: t('host.wsPermModal.notDeclared')
        });
      }
      if (!Number(state.bridgePort) || !hostToken) {
        return Promise.resolve({
          ok: false,
          status: 'error',
          code: 'HOST_BRIDGE_UNAVAILABLE',
          error: t('host.fsGrants.errFailed', { error: 'HOST_BRIDGE_UNAVAILABLE' })
        });
      }

      ensureDomShell();
      if (!shadow || !doc?.createElement) {
        return Promise.resolve({ ok: false, status: 'error', code: 'HOST_UI_UNAVAILABLE', error: 'Host UI unavailable' });
      }

      return new Promise((resolve) => {
        let settled = false;
        let submitting = false;

        const backdrop = doc.createElement('div');
        backdrop.id = 'agy-ws-perm-modal-backdrop';
        backdrop.className = 'ag-modal-backdrop ag-ws-perm-backdrop';
        backdrop.setAttribute('data-ws-perm-plugin', pluginId);
        backdrop.setAttribute('data-ws-perm-mode', mode);
        backdrop.setAttribute('data-ws-perm-access', access);

        const dialog = doc.createElement('div');
        dialog.id = 'agy-ws-perm-modal';
        dialog.className = 'ag-ws-perm-dialog';
        dialog.setAttribute('role', 'dialog');
        dialog.setAttribute('aria-modal', 'true');
        const titleKey = mode === 'revoke'
          ? (access === 'write' ? 'host.wsPermModal.titleRevokeWrite' : 'host.wsPermModal.titleRevokeAll')
          : (access === 'read' ? 'host.wsPermModal.titleRead' : 'host.wsPermModal.titleWrite');
        dialog.setAttribute('aria-label', t(titleKey));

        const head = doc.createElement('div');
        head.className = 'ag-ws-perm-head';
        const titleEl = doc.createElement('div');
        titleEl.className = 'ag-ws-perm-title';
        titleEl.textContent = t(titleKey);
        const closeBtn = doc.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'ag-icon-btn ag-ws-perm-close';
        closeBtn.setAttribute('data-ws-perm-action', 'cancel');
        closeBtn.setAttribute('aria-label', t('host.wsPermModal.cancelBtn'));
        closeBtn.textContent = '×';
        head.appendChild(titleEl);
        head.appendChild(closeBtn);

        const body = doc.createElement('div');
        body.className = 'ag-ws-perm-body';

        const pluginLine = doc.createElement('div');
        pluginLine.className = 'ag-ws-perm-meta';
        pluginLine.textContent = t('host.wsPermModal.pluginLine', { name: displayName, id: pluginId, trust: trustLevel });
        body.appendChild(pluginLine);

        const scopeDesc = doc.createElement('div');
        scopeDesc.className = 'ag-ws-perm-desc';
        const descKey = mode === 'revoke'
          ? (access === 'write' ? 'host.wsPermModal.descRevokeWrite' : 'host.wsPermModal.descRevokeAll')
          : (access === 'read' ? 'host.wsPermModal.descRead' : 'host.wsPermModal.descWrite');
        scopeDesc.textContent = t(descKey);
        body.appendChild(scopeDesc);

        const pathBox = doc.createElement('code');
        pathBox.className = 'ag-ws-perm-path';
        pathBox.textContent = targetPath;
        body.appendChild(pathBox);

        if (reason) {
          const reasonEl = doc.createElement('div');
          reasonEl.className = 'ag-ws-perm-reason';
          reasonEl.textContent = reason;
          body.appendChild(reasonEl);
        }

        const errEl = doc.createElement('div');
        errEl.className = 'ag-fs-grants-error';
        errEl.setAttribute('role', 'alert');
        errEl.style.display = 'none';
        body.appendChild(errEl);

        const actions = doc.createElement('div');
        actions.className = 'ag-ws-perm-actions';

        const cancelBtn = doc.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'ag-btn';
        cancelBtn.setAttribute('data-ws-perm-action', 'cancel');
        cancelBtn.textContent = t('host.wsPermModal.cancelBtn');

        const denyBtn = doc.createElement('button');
        denyBtn.type = 'button';
        denyBtn.className = 'ag-btn';
        denyBtn.setAttribute('data-ws-perm-action', 'deny');
        denyBtn.textContent = t('host.wsPermModal.denyBtn');

        const approveBtn = doc.createElement('button');
        approveBtn.type = 'button';
        approveBtn.className = 'ag-btn ag-btn-primary';
        approveBtn.setAttribute('data-ws-perm-action', 'approve');
        approveBtn.textContent = mode === 'revoke'
          ? t('host.wsPermModal.confirmRevokeBtn')
          : (access === 'read' ? t('host.wsPermModal.approveReadBtn') : t('host.wsPermModal.approveWriteBtn'));

        actions.appendChild(cancelBtn);
        if (mode === 'grant') {
          actions.appendChild(denyBtn);
        }
        actions.appendChild(approveBtn);

        dialog.appendChild(head);
        dialog.appendChild(body);
        dialog.appendChild(actions);
        backdrop.appendChild(dialog);

        const onKeyDown = (ev) => {
          if (ev?.key === 'Escape' && !submitting) {
            ev.preventDefault?.();
            finish({ ok: true, status: 'cancelled', access });
          }
        };

        const cleanup = () => {
          if (activeWsPermPromptCleanup === cleanup) {
            activeWsPermPromptCleanup = null;
          }
          try { doc.removeEventListener('keydown', onKeyDown, true); } catch {}
          try { backdrop.remove(); } catch {}
        };
        activeWsPermPromptCleanup = cleanup;

        const finish = (payload) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(payload);
        };

        const syncLocalAfterGrant = (readPaths, writePaths, knownRoots) => {
          const cleanR = Array.isArray(readPaths) ? [...readPaths] : [];
          const cleanW = Array.isArray(writePaths) ? [...writePaths] : [];
          upsertPluginMeta({ id: pluginId, approvedReadPaths: cleanR, approvedWritePaths: cleanW });
          if (Array.isArray(state.managePlugins)) {
            state.managePlugins = state.managePlugins.map((mp) => (
              mp?.id === pluginId
                ? {
                    ...mp,
                    approvedReadPaths: cleanR,
                    approvedWritePaths: cleanW,
                    isolationReport: mp.isolationReport && typeof mp.isolationReport === 'object'
                      ? { ...mp.isolationReport, approvedReadPaths: cleanR, approvedWritePaths: cleanW }
                      : mp.isolationReport
                  }
                : mp
            ));
          }
          if (Array.isArray(knownRoots)) {
            state.knownWorkspaceRoots = knownRoots.filter((r) => typeof r === 'string' && r.trim());
          }
        };

        backdrop.addEventListener('click', (ev) => {
          if (!submitting && ev?.target === backdrop) {
            finish({ ok: true, status: 'cancelled', access });
          }
        });
        closeBtn.addEventListener('click', () => {
          if (!submitting) finish({ ok: true, status: 'cancelled', access });
        });
        cancelBtn.addEventListener('click', () => {
          if (!submitting) finish({ ok: true, status: 'cancelled', access });
        });
        denyBtn.addEventListener('click', () => {
          if (!submitting) finish({ ok: true, status: 'denied', access });
        });
        approveBtn.addEventListener('click', () => {
          if (submitting) return;
          submitting = true;
          approveBtn.disabled = true;
          denyBtn.disabled = true;
          cancelBtn.disabled = true;
          closeBtn.disabled = true;
          approveBtn.textContent = mode === 'revoke'
            ? t('host.fsGrants.removingBtn')
            : t('host.fsGrants.addingBtn');
          errEl.style.display = 'none';
          void (async () => {
            try {
              const res = await hostBridgePost('/host/plugins/fs-grants', {
                pluginId,
                action: mode === 'revoke' ? 'remove' : 'add',
                access,
                path: targetPath,
                confirm: true
              });
              if (res && res.ok) {
                const readPaths = Array.isArray(res.readPaths) ? res.readPaths : [];
                const writePaths = Array.isArray(res.writePaths) ? res.writePaths : (Array.isArray(res.paths) ? res.paths : []);
                syncLocalAfterGrant(readPaths, writePaths, res.knownWorkspaceRoots);
                const level = computeWorkspaceLevelFromGrants(targetPath, readPaths, writePaths);
                finish({
                  ok: true,
                  status: 'approved',
                  mode,
                  access,
                  level,
                  readPaths,
                  writePaths,
                  reloaded: Boolean(res.reloaded)
                });
                return;
              }
              const errCode = res?.error || 'UNKNOWN_ERROR';
              const errText = errCode === 'FORBIDDEN_WRITE_PATH'
                ? t('host.fsGrants.errForbidden')
                : t('host.fsGrants.errFailed', { error: errCode });
              finish({
                ok: false,
                status: 'error',
                code: errCode,
                access,
                error: errText
              });
            } catch (err) {
              finish({
                ok: false,
                status: 'error',
                code: 'HOST_GRANT_REQUEST_FAILED',
                access,
                error: t('host.fsGrants.errFailed', { error: err?.message || String(err) })
              });
            }
          })();
        });

        try { doc.addEventListener('keydown', onKeyDown, true); } catch {}
        shadow.appendChild(backdrop);
        try { approveBtn.focus?.(); } catch {}
      });
    }

    async function openSettings(opts = {}) {
      ensureDomShell();
      if (state.settingsMode === 'closed') {
        state.comboboxOptions.clear();
      }
      if (opts?.safeMode === true) {
        return openSafeModeDiagnostics();
      }
      state.safeModeViewOpen = false;
      if (opts?.resetToHost === true) {
        state.activeSettingsTab = 'plugins';
        state.selectedPluginId = null;
        state.focusPluginDiagnostics = null;
        state.marketplaceOpen = false;
        state.marketplaceSourcesOpen = false;
        state.marketplaceFilterCategory = 'all';
        state.marketplaceFilterTrust = 'all';
        state.hostUpdateOpen = false;
        state.manageConfirmUninstallId = null;
        state.managePendingNativeUninstall = null;
        state.openComboboxKey = null;
        state.commandEdits.clear();
        state.viewScrollPositions.set('host:plugins', 0);
      }
      const rawTab = opts && opts.tab !== undefined ? String(opts.tab).toLowerCase() : '';
      const explicitTab = (opts && opts.tab !== undefined) ? normalizeTabId(opts.tab) : null;
      if (explicitTab) {
        state.activeSettingsTab = explicitTab;
      }
      if (rawTab === 'diagnostics' || rawTab === 'health') {
        state.activeSettingsTab = 'settings';
        state.advancedSettingsExpanded = true;
        state.diagnosticsExpanded = true;
        state.marketplaceOpen = false;
        state.marketplaceSourcesOpen = false;
        state.hostUpdateOpen = false;
      } else if (rawTab === 'updates' || rawTab === 'update') {
        state.activeSettingsTab = 'settings';
        state.marketplaceOpen = false;
        state.marketplaceSourcesOpen = false;
        state.hostUpdateOpen = false;
      } else if (rawTab === 'notifications' || rawTab === 'notify') {
        state.activeSettingsTab = 'settings';
        state.marketplaceOpen = false;
        state.marketplaceSourcesOpen = false;
        state.hostUpdateOpen = false;
      } else if (rawTab === 'marketplace' || rawTab === 'discover') {
        state.activeSettingsTab = 'plugins';
        state.marketplaceOpen = true;
        state.marketplaceSourcesOpen = false;
        state.hostUpdateOpen = false;
      } else if (rawTab === 'marketplace-sources' || rawTab === 'sources') {
        state.activeSettingsTab = 'plugins';
        state.marketplaceSourcesOpen = true;
        state.marketplaceOpen = false;
        state.hostUpdateOpen = false;
      } else if (explicitTab) {
        state.marketplaceOpen = false;
        state.marketplaceSourcesOpen = false;
        state.hostUpdateOpen = false;
      }
      if (opts && opts.pluginId !== undefined) {
        if (opts.pluginId && (!explicitTab || explicitTab === 'plugins')) {
          state.activeSettingsTab = 'plugins';
          state.selectedPluginId = String(opts.pluginId);
          state.detailMoreOpen = false;
          state.detailIntroOpen = false;
          state.detailNativeOpen = false;
          state.pluginAdvancedOpen = false;
          state.detailMenuOpen = false;
          state.focusPluginDiagnostics = opts.focusDiagnostics ? String(opts.pluginId) : null;
          state.marketplaceOpen = false;
          state.marketplaceSourcesOpen = false;
          state.hostUpdateOpen = false;
        } else if (!opts.pluginId) {
          state.selectedPluginId = null;
          state.detailMoreOpen = false;
          state.detailIntroOpen = false;
          state.detailNativeOpen = false;
          state.pluginAdvancedOpen = false;
          state.detailMenuOpen = false;
          state.focusPluginDiagnostics = null;
        }
      } else {
        state.focusPluginDiagnostics = null;
      }
      state.manageConfirmUninstallId = null;

      // 1. 若允许注入原生设置，优先切入原生设置弹窗
      if (state.hostSettings.injectNativeSettings !== false) {
        if (syncNativeSettingsIntegration()) {
          state.settingsInjectionAttemptFailed = false;
          activateNativeSettingsView();
          evaluateSafeMode();
          scheduleRuntimeHealthReport();
          return { ok: true, mode: 'native', tab: state.activeSettingsTab, pluginId: state.selectedPluginId };
        }

        // 2. 未打开但命中 settings.openTrigger -> 尝试点击触发并短等待弹窗出现
        const triggerEl = queryAnchor('settings.openTrigger');
        if (triggerEl && typeof triggerEl.click === 'function') {
          try { triggerEl.click(); } catch {}
          if (syncNativeSettingsIntegration()) {
            state.settingsInjectionAttemptFailed = false;
            activateNativeSettingsView();
            evaluateSafeMode();
            scheduleRuntimeHealthReport();
            return { ok: true, mode: 'native', tab: state.activeSettingsTab, pluginId: state.selectedPluginId };
          }
          const waitMs = Number(opts.triggerWaitMs) > 0 ? Number(opts.triggerWaitMs) : 150;
          const deadline = Date.now() + waitMs;
          while (Date.now() < deadline && !state.disposed) {
            await new Promise((r) => setTimeout(r, 25));
            if (syncNativeSettingsIntegration()) {
              state.settingsInjectionAttemptFailed = false;
              activateNativeSettingsView();
              evaluateSafeMode();
              scheduleRuntimeHealthReport();
              return { ok: true, mode: 'native', tab: state.activeSettingsTab, pluginId: state.selectedPluginId };
            }
          }
        }
        state.settingsInjectionAttemptFailed = true;
      }

      // 3. 关闭原生注入、锚点未命中或未弹出 -> 自动降级为居中独立模态窗
      openFallbackModal();
      evaluateSafeMode();
      scheduleRuntimeHealthReport();
      return { ok: true, mode: 'modal', tab: state.activeSettingsTab, pluginId: state.selectedPluginId };
    }

    function toggleSettingsPanel(force, opts = {}) {
      ensureDomShell();
      const isCurrentlyOpen = state.settingsMode !== 'closed';
      const wantOpen = typeof force === 'boolean' ? force : !isCurrentlyOpen;
      if (!wantOpen) {
        closeSettings();
        return false;
      }
      void openSettings(opts);
      return true;
    }

    // 跨世界私有通道（主世界与隔离世界经 nonce CustomEvent 通信）
    const xworldChannelName = `__agy_xworld_${state.xworldNonce}`;
    function dispatchToIsolated(payload) {
      if (!doc || typeof doc.dispatchEvent !== 'function') return;
      const detail = { direction: 'to-isolated', ...payload };
      const ev = typeof CustomEvent === 'function'
        ? new CustomEvent(xworldChannelName, { detail })
        : { type: xworldChannelName, detail };
      doc.dispatchEvent(ev);
    }

    function notifyStateSubscribers(key, value, version, replay = false) {
      const subs = state.stateSubs.get(key);
      if (!subs) return;
      for (const s of Array.from(subs)) {
        if (s.isIsolated) {
          dispatchToIsolated({
            event: 'bus.state',
            pluginId: s.pluginId,
            key,
            value,
            version,
            replay
          });
        } else if (typeof s.fn === 'function') {
          try { s.fn(value, { version, replay }); } catch {}
        }
      }
    }

    function emitEventImpl(topic, payload) {
      const set = state.events.get(topic);
      if (!set) return 0;
      let count = 0;
      for (const item of Array.from(set)) {
        if (item.isIsolated) {
          dispatchToIsolated({
            event: 'bus.event',
            pluginId: item.pluginId,
            topic,
            payload
          });
          count++;
        } else if (typeof item.fn === 'function') {
          try { item.fn(payload); count++; } catch {}
        }
      }
      return count;
    }

    function refreshAllHostLocaleViews() {
      if (typeof win?.__AGYPluginPermissionsOnUpdate === 'function') {
        try { win.__AGYPluginPermissionsOnUpdate(); } catch {}
      }
      if (settingsBtnEl) {
        settingsBtnEl.setAttribute('title', state.updateInfo?.hasUpdate ? t('host.topbar.settingsUpdateAvailable') : t('host.topbar.settingsTitle'));
        settingsBtnEl.setAttribute('aria-label', t('host.topbar.settingsTitle'));
        const lbl = settingsBtnEl.querySelector?.('.ag-unit-label');
        if (lbl) lbl.textContent = t('host.topbar.settingsTitle');
      }
      if (pluginAlertPopoverEl) {
        const alTitle = pluginAlertPopoverEl.querySelector?.('#agy-plugin-alert-title');
        if (alTitle) alTitle.textContent = t('host.alerts.title');
        const alAct = pluginAlertPopoverEl.querySelector?.('#agy-alert-activate-all-btn');
        if (alAct) alAct.textContent = t('host.alerts.retryAll');
        const alDiag = pluginAlertPopoverEl.querySelector?.('#agy-alert-open-diag-btn');
        if (alDiag) alDiag.textContent = t('host.alerts.runDiagnostics');
      }
      if (overflowMenuEl) {
        const ovSet = overflowMenuEl.querySelector?.('[data-popover-settings="host"]');
        if (ovSet) {
          ovSet.setAttribute('title', t('host.common.settings'));
          ovSet.setAttribute('aria-label', t('host.common.settings'));
        }
        const ovCls = overflowMenuEl.querySelector?.('[data-popover-close="__overflow__"]');
        if (ovCls) {
          ovCls.setAttribute('title', t('host.common.close'));
          ovCls.setAttribute('aria-label', t('host.common.close'));
        }
      }
      if (state.rightSidebarEntries.has('__host__:external-agents')) {
        updateRightSidebarEntryImpl('__host__', 'external-agents', {
          label: t('host.externalAgents.label'),
          title: t('host.externalAgents.panelTitle'),
          panelTitle: t('host.externalAgents.label')
        });
      }
      renderUnits();
      evaluateSafeMode();
      if (state.settingsMode !== 'closed') {
        renderSettingsView();
      }
      if (state.rightSidebarEntries.size > 0) {
        renderRightSidebarEntries();
      }
      if (state.settingsPageInjections.size > 0) {
        for (const spRec of state.settingsPageInjections.values()) {
          if (spRec.mounted) spRec.dirty = true;
        }
        syncSettingsPageInjections();
      }
    }

    function setStickyStateImpl(key, val) {
      const prev = state.stickyState.get(key);
      const next = { value: val, version: prev ? prev.version + 1 : 1 };
      state.stickyState.set(key, next);
      if (key === 'state:host.locale@1' && val && typeof val === 'object') {
        if (state.nativeI18n?.managed === true && val.source !== 'native-i18n') {
          state.stickyState.set(key, prev || { value: null, version: 0 });
          const current = state.stickyState.get(key);
          if (current?.value) notifyStateSubscribers(key, current.value, current.version, false);
          return current || null;
        }
        const rawLocale = String(val.bcp47 || val.locale || val.lang || '').trim();
        const nextLocale = _i18n?.normalizeLocale ? _i18n.normalizeLocale(rawLocale) : rawLocale;
        state.localeSource = 'explicit';
        if (nextLocale && nextLocale !== state.locale) {
          state.locale = nextLocale;
          _i18n?.setLocale?.(state.locale);
          if (win && typeof win === 'object') {
            win.__AGYHostLocale = state.locale;
          }
          if (_i18n && typeof _i18n.hasLocaleBundle === 'function' && !_i18n.hasLocaleBundle(nextLocale) && hasBridgeAvailable()) {
            void _i18n.ensureLocaleLoaded(nextLocale, (loc) => hostBridgePost('/host/i18n/bundle', { locale: loc }))
              .then((loaded) => {
                if (loaded && !state.disposed && state.locale === nextLocale) {
                  refreshAllHostLocaleViews();
                }
              })
              .catch(() => {});
          }
          refreshAllHostLocaleViews();
        }
      } else if (key === 'state:host.updates@1' && isPlainObject(val)) {
        syncUpdateSummaryState(val, state.updatesStatus?.targets?.host || null);
        if (state.settingsMode !== 'closed' && (state.activeSettingsTab === 'plugins' || state.activeSettingsTab === 'appearance')) {
          renderSettingsBody();
        }
      }
      notifyStateSubscribers(key, next.value, next.version, false);
      return next;
    }

    let nativeLocaleObserver = null;
    let nativeLocaleTimer = null;
    let nativeLocaleSyncing = false;
    function syncNativeLocale() {
      if (state.disposed || nativeLocaleSyncing) return;
      nativeLocaleSyncing = true;
      try {
      const previousNative = state.nativeI18n;
      const previousNativeLocale = state.stickyState.get('state:host.locale@1')?.value;
      const clearNativeOwnership = () => {
        state.nativeI18n = null;
        setStickyStateImpl('state:native-i18n.active@1', { active: false, locale: null });
        if (previousNativeLocale?.source === 'native-i18n') {
          setStickyStateImpl('state:host.locale@1', { locale: null, bcp47: null, source: 'native-i18n-inactive' });
          if (hasBridgeAvailable()) {
            void hostBridgePost('/host/native-i18n/state', { locale: null, previousLocale: previousNativeLocale }).catch(() => {});
          }
        }
        state.nativeI18n = null;
        win.__AGY_NATIVE_I18N_ACTIVE__ = false;
      };
      if (state.hostSettings.enableNativeI18n === false) {
        if (previousNative?.managed === true || previousNativeLocale?.source === 'native-i18n') clearNativeOwnership();
        return;
      }
      const detected = _i18n?.detectNativeClientI18n?.({
        window: win,
        document: doc,
        performance: win?.performance
      });
      if (state.hostSettings.enableNativeI18n !== false && !detected?.active) {
        state.nativeI18n = detected || null;
        if (previousNative?.managed === true || previousNativeLocale?.source === 'native-i18n') clearNativeOwnership();
      }
      if (!detected?.active || !detected.locale) return;
      state.nativeI18n = detected;
      const nativeEntryState = state.stickyState.get('state:native-i18n.active@1')?.value;
      if (nativeEntryState?.active !== true || nativeEntryState?.locale !== detected.locale) {
        setStickyStateImpl('state:native-i18n.active@1', { active: true, locale: detected.locale });
      }
      if (
        state.localeSource === 'native'
        && state.locale === detected.locale
        && previousNativeLocale?.source === 'native-i18n'
        && previousNativeLocale.locale === detected.locale
        && previousNativeLocale.catalogAvailable === detected.catalogAvailable
        && previousNativeLocale.catalogState === detected.catalogState
      ) return;
      const nextNativeLocale = {
        locale: detected.locale,
        bcp47: detected.locale,
        source: 'native-i18n',
        catalogAvailable: detected.catalogAvailable,
        catalogState: detected.catalogState || detected.reason
      };
      setStickyStateImpl('state:host.locale@1', nextNativeLocale);
      if (hasBridgeAvailable()) {
        void hostBridgePost('/host/native-i18n/state', {
          locale: nextNativeLocale,
          previousLocale: previousNativeLocale
        }).catch(() => {});
      }
      state.localeSource = 'native';
      if (win && typeof win === 'object') win.__AGY_NATIVE_I18N_ACTIVE__ = true;
      } finally {
        nativeLocaleSyncing = false;
      }
    }

    function startNativeLocaleObserver() {
      if (state.hostSettings.enableNativeI18n === false) return;
      const Observer = win?.MutationObserver || (typeof MutationObserver === 'function' ? MutationObserver : null);
      if (Observer && doc?.documentElement) {
        nativeLocaleObserver = new Observer(syncNativeLocale);
        nativeLocaleObserver.observe(doc.documentElement, { attributes: true, attributeFilter: ['lang'] });
      }
      nativeLocaleTimer = setInterval(syncNativeLocale, 500);
      nativeLocaleTimer?.unref?.();
    }

    function invokeIsolatedServiceMethod(providerPluginId, serviceName, methodName, args) {
      return new Promise((resolve, reject) => {
        const invokeId = `svcinv:${++serviceInvokeSeq}:${Math.random().toString(36).slice(2)}`;
        const timer = setTimeout(() => {
          state.pendingServiceInvokes.delete(invokeId);
          reject(new Error(`SERVICE_TIMEOUT: ${serviceName}.${methodName}`));
        }, 5000);
        state.pendingServiceInvokes.set(invokeId, { pluginId: providerPluginId, resolve, reject, timer });
        dispatchToIsolated({
          event: 'service.invoke',
          pluginId: providerPluginId,
          invokeId,
          service: serviceName,
          name: serviceName,
          method: methodName,
          args: Array.isArray(args) ? args : []
        });
      });
    }

    function handleCrossWorldRequest(ev) {
      const detail = ev?.detail;
      if (!detail || detail.direction !== 'to-main') return;
      void (async () => {
        let reply;
        try {
          const action = detail.action || (detail.service ? 'services.call' : '');
          const pid = detail.pluginId || 'isolated';
          if (detail.pluginId && action !== 'plugin.dispose') {
            state.isolatedPlugins.add(String(detail.pluginId));
          }
          let val = null;

          if (action === 'topbar.registerUnit') {
            if (!detail.pluginId || !detail.unit?.id) {
              throw new Error('Invalid unit payload');
            }
            const reg = registerUnitImpl(detail.pluginId, {
              id: detail.unit.id,
              order: detail.unit.order,
              label: detail.unit.label,
              iconSvg: detail.unit.iconSvg,
              segments: detail.unit.segments,
              title: detail.unit.title,
              badge: detail.unit.badge,
              tone: detail.unit.tone,
              accentColor: detail.unit.accentColor,
              effect: detail.unit.effect,
              onClick: () => dispatchToIsolated({
                event: 'unit.click',
                pluginId: detail.pluginId,
                unitId: detail.unit.id
              })
            });
            val = { ok: true, slotSelector: reg.slotSelector };
          } else if (action === 'topbar.updateUnit') {
            const uId = detail.unitId || detail.unit?.id || detail.id;
            const patch = isPlainObject(detail.patch) ? detail.patch : (isPlainObject(detail.unit) ? detail.unit : detail);
            if (!detail.pluginId || !uId) throw new Error('Invalid updateUnit payload');
            val = updateUnitImpl(detail.pluginId, uId, patch);
          } else if (action === 'topbar.disposeUnit') {
            const uId = detail.unitId || detail.id;
            if (detail.pluginId && uId) disposeUnitImpl(detail.pluginId, uId);
            val = { ok: true };
          } else if (action === 'topbar.setAvailable') {
            if (detail.pluginId) setTopbarAvailableImpl(detail.pluginId, detail.available !== false);
            val = { ok: true };
          } else if (action === 'topbar.registerPopover') {
            const pop = detail.popover || detail;
            if (!detail.pluginId || !pop?.id) throw new Error('Invalid popover payload');
            const reg = registerPopoverImpl(detail.pluginId, {
              id: pop.id,
              anchorId: pop.anchorId,
              title: pop.title,
              isIsolated: true
            });
            val = { ok: true, slotSelector: reg.slotSelector, panelSelector: reg.panelSelector };
          } else if (action === 'topbar.togglePopover') {
            const popId = detail.popoverId || detail.id;
            if (!detail.pluginId || !popId) throw new Error('Invalid togglePopover payload');
            const open = togglePopoverImpl(detail.pluginId, popId, detail.force, {
              anchorRect: detail.anchorRect,
              placement: detail.placement
            });
            val = { ok: true, open };
          } else if (action === 'topbar.disposePopover') {
            const popId = detail.popoverId || detail.id;
            if (detail.pluginId && popId) disposePopoverImpl(detail.pluginId, popId);
            val = { ok: true };
          } else if (action === 'rightSidebar.registerEntry') {
            const entry = detail.entry || detail;
            if (!detail.pluginId) throw new Error('RIGHT_SIDEBAR_INVALID_PLUGIN: pluginId is required');
            const reg = registerRightSidebarEntryImpl(detail.pluginId, entry, { isIsolated: true });
            val = { ok: true, id: reg.id, fullId: reg.fullId, slotSelector: reg.slotSelector, panelSlotSelector: reg.panelSlotSelector };
          } else if (action === 'rightSidebar.updateEntry') {
            const eId = detail.entryId || detail.entry?.id || detail.id;
            const patch = isPlainObject(detail.patch) ? detail.patch : {};
            val = updateRightSidebarEntryImpl(detail.pluginId, eId, patch, { isIsolated: true });
          } else if (action === 'rightSidebar.unregisterEntry') {
            const eId = detail.entryId || detail.id;
            val = { ok: true, removed: unregisterRightSidebarEntryImpl(detail.pluginId, eId) };
          } else if (action === 'rightSidebar.toggleEntry') {
            const eId = detail.entryId || detail.id;
            const open = toggleRightSidebarEntryImpl(detail.pluginId, eId, typeof detail.force === 'boolean' ? detail.force : undefined);
            val = { ok: true, open };
          } else if (action === 'rightSidebar.listEntries') {
            val = listRightSidebarEntriesImpl(detail.pluginId);
          } else if (action === 'settingsPage.register') {
            const entry = detail.entry || detail;
            if (!detail.pluginId) throw new Error('SETTINGS_PAGE_INVALID_PLUGIN: pluginId is required');
            const reg = registerSettingsPageInjectionImpl(detail.pluginId, entry, { isIsolated: true });
            val = { ok: true, id: reg.id, fullId: reg.fullId, hostId: reg.hostId, slotSelector: reg.slotSelector };
          } else if (action === 'settingsPage.update') {
            const eId = detail.injectionId || detail.entry?.id || detail.id;
            const patch = isPlainObject(detail.patch) ? detail.patch : {};
            val = updateSettingsPageInjectionImpl(detail.pluginId, eId, patch, { isIsolated: true });
          } else if (action === 'settingsPage.unregister') {
            const eId = detail.injectionId || detail.id;
            val = { ok: true, removed: unregisterSettingsPageInjectionImpl(detail.pluginId, eId) };
          } else if (action === 'settingsPage.list') {
            val = listSettingsPageInjectionsImpl(detail.pluginId);
          } else if (action === 'settingsPage.closeSettings' || action === 'hostDom.closeNativeSettings') {
            val = await closeNativeSettingsDialog();
          } else if (action === 'hostDom.navigatePath') {
            val = navigateHostPath(detail.path);
          } else if (action === 'hostDom.openNativeSettings') {
            val = await openNativeSettingsSection({
              section: detail.section,
              waitMs: detail.waitMs
            });
          } else if (action === 'styles.inject') {
            const res = injectPluginStyle(pid, detail.css || '', {
              scope: detail.scope || 'document',
              id: detail.styleId || detail.id
            });
            val = { ok: res.ok, styleId: res.styleId, scope: res.scope };
          } else if (action === 'styles.dispose') {
            disposePluginStyle(pid, detail.styleId || detail.id || null);
            val = { ok: true };
          } else if (action === 'surfaces.provide') {
            val = provideSurfaceImpl(pid, detail.surfaceName, null, detail.selector || null);
          } else if (action === 'surfaces.revoke') {
            val = revokeSurfaceImpl(pid, detail.surfaceName);
          } else if (action === 'surfaces.subscribe') {
            const sName = String(detail.surfaceName || '');
            if (!sName) throw new Error('surfaceName is required');
            if (!state.surfaceSubs.has(sName)) state.surfaceSubs.set(sName, new Set());
            const set = state.surfaceSubs.get(sName);
            let exists = false;
            for (const item of set) {
              if (item.isIsolated && item.pluginId === pid) { exists = true; break; }
            }
            if (!exists) set.add({ pluginId: pid, isIsolated: true, fn: null });
            const existingSurf = state.surfaces.get(sName);
            const domEl = existingSurf?.el || findSurfaceElement(sName);
            const available = Boolean(existingSurf || domEl);
            const selector = existingSurf?.selector || `[data-agy-surface="${sName}"]`;
            if (available) {
              dispatchToIsolated({
                event: 'surface.changed',
                pluginId: pid,
                surfaceName: sName,
                available: true,
                selector
              });
            }
            val = { ok: true, surfaceName: sName, available, selector };
          } else if (action === 'surfaces.unsubscribe') {
            const sName = String(detail.surfaceName || '');
            const set = state.surfaceSubs.get(sName);
            if (set) {
              for (const item of Array.from(set)) {
                if (item.isIsolated && item.pluginId === pid) set.delete(item);
              }
              if (set.size === 0) state.surfaceSubs.delete(sName);
            }
            val = { ok: true };
          } else if (action === 'settings.get') {
            val = getPluginSettings(pid);
          } else if (action === 'settings.update') {
            const patch = isPlainObject(detail.patch) ? detail.patch : (isPlainObject(detail.values) ? detail.values : {});
            val = await updatePluginSettings(pid, patch);
          } else if (action === 'settings.open') {
            const openOpts = isPlainObject(detail.options) ? detail.options : detail;
            const rawTab = typeof openOpts.tab === 'string' && openOpts.tab.trim() ? openOpts.tab.trim() : 'plugins';
            const hasExplicitTarget = ('targetPluginId' in detail) || (isPlainObject(detail.options) && ('pluginId' in detail.options));
            const targetPid = ('targetPluginId' in detail)
              ? detail.targetPluginId
              : (isPlainObject(detail.options) && ('pluginId' in detail.options)
                ? detail.options.pluginId
                : detail.pluginId);
            val = await openSettings({
              tab: rawTab,
              pluginId: hasExplicitTarget ? (targetPid || null) : (targetPid || undefined)
            });
          } else if (action === 'permissions.requestWorkspaceAccess') {
            val = await openWorkspaceAccessPrompt({
              pluginId: pid,
              path: typeof detail.path === 'string' ? detail.path : '',
              access: detail.access === 'read' ? 'read' : 'write',
              mode: 'grant',
              reason: typeof detail.reason === 'string' ? detail.reason : ''
            });
          } else if (action === 'permissions.revokeWorkspaceAccess') {
            const rawAcc = typeof detail.access === 'string' ? detail.access.trim().toLowerCase() : 'all';
            val = await openWorkspaceAccessPrompt({
              pluginId: pid,
              path: typeof detail.path === 'string' ? detail.path : '',
              access: rawAcc === 'read' || rawAcc === 'write' ? rawAcc : 'all',
              mode: 'revoke',
              reason: ''
            });
          } else if (action === 'dom.subscribe') {
            if (detail.pluginId) state.isolatedAnchorPlugins.add(String(detail.pluginId));
            ensureSharedObserver();
            val = { ok: true };
          } else if (action === 'dom.unsubscribe') {
            if (detail.pluginId) state.isolatedAnchorPlugins.delete(String(detail.pluginId));
            val = { ok: true };
          } else if (action === 'events.emit') {
            val = { delivered: emitEventImpl(detail.topic, detail.payload) };
          } else if (action === 'events.subscribe') {
            const topic = String(detail.topic || '');
            if (!topic) throw new Error('topic is required');
            if (!state.events.has(topic)) state.events.set(topic, new Set());
            const set = state.events.get(topic);
            let exists = false;
            for (const item of set) {
              if (item.isIsolated && item.pluginId === pid) { exists = true; break; }
            }
            if (!exists) set.add({ pluginId: pid, isIsolated: true, fn: null });
            if (topic === 'host:dom-mutated@1') ensureSharedObserver();
            val = { ok: true };
          } else if (action === 'events.unsubscribe') {
            const topic = String(detail.topic || '');
            const set = state.events.get(topic);
            if (set) {
              for (const item of Array.from(set)) {
                if (item.isIsolated && item.pluginId === pid) set.delete(item);
              }
              if (set.size === 0) state.events.delete(topic);
            }
            val = { ok: true };
          } else if (action === 'state.set') {
            val = setStickyStateImpl(detail.key, detail.value);
          } else if (action === 'state.get') {
            val = state.stickyState.get(detail.key) || null;
          } else if (action === 'state.subscribe') {
            const key = String(detail.key || '');
            if (!key) throw new Error('state key is required');
            if (!state.stateSubs.has(key)) state.stateSubs.set(key, new Set());
            const set = state.stateSubs.get(key);
            let exists = false;
            for (const item of set) {
              if (item.isIsolated && item.pluginId === pid) { exists = true; break; }
            }
            if (!exists) set.add({ pluginId: pid, isIsolated: true, fn: null });
            const cur = state.stickyState.get(key) || null;
            if (cur) {
              dispatchToIsolated({
                event: 'bus.state',
                pluginId: pid,
                key,
                value: cur.value,
                version: cur.version,
                replay: true
              });
            }
            val = cur;
          } else if (action === 'state.unsubscribe') {
            const key = String(detail.key || '');
            const set = state.stateSubs.get(key);
            if (set) {
              for (const item of Array.from(set)) {
                if (item.isIsolated && item.pluginId === pid) set.delete(item);
              }
              if (set.size === 0) state.stateSubs.delete(key);
            }
            val = { ok: true };
          } else if (action === 'services.provide') {
            const svcName = String(detail.name || detail.service || '');
            const methodNames = Array.isArray(detail.methods) ? detail.methods : [];
            if (!svcName) throw new Error('service name is required');
            const proxyMethods = {};
            for (const mName of methodNames) {
              proxyMethods[mName] = (...args) => invokeIsolatedServiceMethod(pid, svcName, mName, args);
            }
            state.services.set(svcName, { pluginId: pid, methods: proxyMethods, isIsolated: true });
            val = { ok: true, service: svcName };
          } else if (action === 'services.revoke') {
            const svcName = String(detail.name || detail.service || '');
            if (state.services.get(svcName)?.pluginId === pid) {
              state.services.delete(svcName);
            }
            val = { ok: true };
          } else if (action === 'service.reply') {
            const invId = detail.invokeId;
            const pending = state.pendingServiceInvokes.get(invId);
            if (pending) {
              state.pendingServiceInvokes.delete(invId);
              clearTimeout(pending.timer);
              const isOk = detail.reply ? Boolean(detail.reply.ok) : Boolean(detail.ok);
              const resVal = detail.reply ? detail.reply.value : detail.value;
              const errMsg = detail.reply ? detail.reply.error : detail.error;
              if (isOk) pending.resolve(resVal);
              else pending.reject(new Error(errMsg || 'Remote service call failed'));
            }
            val = { ok: true };
          } else if (action === 'services.call' || action === 'service.call') {
            const svcName = String(detail.service || detail.name || '');
            const svc = state.services.get(svcName);
            if (!svc || typeof svc.methods?.[detail.method] !== 'function') {
              throw new Error(`SERVICE_UNAVAILABLE: ${svcName}.${detail.method}`);
            }
            const raw = await svc.methods[detail.method](...(detail.args || []));
            val = raw === undefined ? null : JSON.parse(JSON.stringify(raw));
          } else if (action === 'commands.execute') {
            val = await executeCommand(pid, detail.commandId, detail.args || []);
          } else if (action === 'plugin.mounted') {
            if (detail.pluginId) {
              state.isolatedPlugins.add(String(detail.pluginId));
              state.rendererErrors.delete(String(detail.pluginId));
            }
            scheduleRuntimeHealthReport();
            val = { ok: true };
          } else if (action === 'plugin.dispose') {
            if (detail.pluginId) {
              state.isolatedPlugins.delete(String(detail.pluginId));
              state.isolatedAnchorPlugins.delete(String(detail.pluginId));
            }
            await disposePlugin(detail.pluginId);
            val = { ok: true };
          } else {
            throw new Error(`UNKNOWN_XWORLD_ACTION: ${action}`);
          }
          reply = { ok: true, value: val };
        } catch (err) {
          reply = { ok: false, error: err?.message || String(err) };
        }
        if (detail.reqId) {
          dispatchToIsolated({ reqId: detail.reqId, reply });
        }
      })();
    }

    if (doc?.addEventListener) {
      doc.addEventListener(xworldChannelName, handleCrossWorldRequest);
    }

    let sendTextSeq = 0;

    function navigateHostPath(rawPath) {
      if (typeof rawPath !== 'string') return { ok: false, error: 'INVALID_PATH' };
      const cleanPath = rawPath.trim();
      if (!cleanPath || !cleanPath.startsWith('/') || cleanPath.startsWith('//') || /[\r\n\0]/.test(cleanPath)) {
        return { ok: false, error: 'INVALID_PATH' };
      }
      try {
        if (win?.location?.href && win?.location?.origin && win.location.origin !== 'null') {
          const resolved = new URL(cleanPath, win.location.href);
          if (resolved.origin !== win.location.origin) {
            return { ok: false, error: 'CROSS_ORIGIN_FORBIDDEN' };
          }
        }
      } catch {
        return { ok: false, error: 'INVALID_PATH' };
      }
      if (typeof win?.history?.pushState !== 'function') {
        return { ok: false, error: 'HISTORY_UNAVAILABLE' };
      }
      let isNativePushState = false;
      try {
        isNativePushState = Function.prototype.toString.call(win.history.pushState).includes('[native code]');
      } catch {}
      win.history.pushState(null, '', cleanPath);
      if (isNativePushState && typeof win?.dispatchEvent === 'function') {
        try {
          const ev = typeof win.PopStateEvent === 'function'
            ? new win.PopStateEvent('popstate')
            : (typeof PopStateEvent === 'function' ? new PopStateEvent('popstate') : new Event('popstate'));
          win.dispatchEvent(ev);
        } catch {}
      }
      return { ok: true, path: cleanPath };
    }

    function openSession(rawCascadeId) {
      const cleanId = String(rawCascadeId || '').trim();
      if (!cleanId || !/^[a-zA-Z0-9._-]+$/.test(cleanId)) {
        return { ok: false, error: 'INVALID_CASCADE_ID' };
      }
      if (state.settingsMode !== 'closed') {
        try { closeSettings(); } catch {}
      }
      const targetPath = `/c/${encodeURIComponent(cleanId)}`;
      if (hostDom.getSessionId() === cleanId) {
        return { ok: true, cascadeId: cleanId, path: targetPath, method: 'already-active' };
      }
      const rows = hostDom.getSidebarRows();
      if (Array.isArray(rows)) {
        for (const row of rows) {
          if (!row) continue;
          const rowCid = typeof row.getAttribute === 'function' ? row.getAttribute('data-cascade-id') : null;
          const link = typeof row.querySelector === 'function' ? row.querySelector('a[href]') : null;
          const linkHref = link && typeof link.getAttribute === 'function' ? link.getAttribute('href') : null;
          if (rowCid === cleanId || linkHref === targetPath) {
            const clickTarget = link && typeof link.click === 'function' ? link : row;
            if (typeof clickTarget.click === 'function') {
              try { clickTarget.click(); } catch {}
            }
            if (hostDom.getSessionId() === cleanId || String(win?.location?.pathname || '') === targetPath) {
              return { ok: true, cascadeId: cleanId, path: targetPath, method: 'sidebar-link' };
            }
          }
        }
      }
      const nav = navigateHostPath(targetPath);
      if (nav?.ok) {
        return { ok: true, cascadeId: cleanId, path: nav.path || targetPath, method: 'history-push' };
      }
      return { ok: false, cascadeId: cleanId, error: nav?.error || 'NAVIGATION_FAILED' };
    }

    function collectElementMatchTexts(el) {
      const texts = [];
      if (!el) return texts;
      const origSelf = String(el.getAttribute?.('data-agy-orig-text') || '').replace(/\s+/g, ' ').trim();
      if (origSelf) texts.push(origSelf);
      if (typeof el.querySelectorAll === 'function') {
        try {
          const origKids = Array.from(el.querySelectorAll('[data-agy-orig-text]'));
          for (const kid of origKids) {
            const t = String(kid?.getAttribute?.('data-agy-orig-text') || '').replace(/\s+/g, ' ').trim();
            if (t) texts.push(t);
          }
        } catch {}
      }
      const aria = String(el.getAttribute?.('aria-label') || '').replace(/\s+/g, ' ').trim();
      if (aria) texts.push(aria);
      const txt = String(el.textContent || '').replace(/\s+/g, ' ').trim();
      if (txt) texts.push(txt);
      return texts;
    }

    function findNativeSettingsTrigger() {
      const byAnchor = queryAnchor('settings.openTrigger');
      if (byAnchor) return byAnchor;
      if (!doc || typeof doc.querySelectorAll !== 'function') return null;
      const settingsTextRe = /^(?:(?:open\s+)?settings?|设置|打开设置|設定|打開設定|設定を開く|설정|설정\s*열기|configuraci[oó]n|abrir\s+configuraci[oó]n|configura[çc][õo]es|abrir\s+configura[çc][õo]es|param[èe]tres|ouvrir\s+les\s+param[èe]tres|настройки|открыть\s+настройки|impostazioni|apri\s+impostazioni|einstellungen|einstellungen\s+öffnen)$/i;
      const btns = Array.from(doc.querySelectorAll('button, [role="button"]'));
      for (const el of btns) {
        const texts = collectElementMatchTexts(el);
        if (texts.some((t) => settingsTextRe.test(t))) return el;
      }
      return null;
    }

    function findNativeSettingsNavButton(navEl, dialogEl, section) {
      const cleanSection = String(section || '').trim();
      if (!cleanSection) return null;
      const lower = cleanSection.toLowerCase();
      const containers = [navEl, dialogEl].filter(Boolean);
      const isModelsTarget = lower === 'models' || lower === 'model' || lower === 'quota';
      const modelsTextRe = /^(?:models?|models?\s*(?:&|and)\s*usage|model\s*(?:settings?|config(?:uration)?)|模型(?:配置|设置|設定|組態|与用量|與用量)?|モデル(?:と使用量)?|모델(?:\s*및\s*사용량)?|modelos?(?:\s+(?:y|e)\s+uso)?|mod[èe]les?(?:\s+et\s+utilisation)?|модели(?:\s+и\s+использование)?|modelli(?:\s+e\s+utilizzo)?|modelle(?:\s*(?:&|und)\s*nutzung)?)$/i;

      const isAgyBtn = (el) => Boolean(
        el?.getAttribute?.('data-agy-native-nav') === 'true'
        || el?.closest?.('[data-agy-native-nav="true"]')
      );

      for (const root of containers) {
        if (isModelsTarget && typeof root.querySelector === 'function') {
          const direct = root.querySelector(
            '[data-testid="settings-nav-item-Models"], [data-testid="settings-nav-item-models"], [data-testid="settings-nav-item-Model"]'
          );
          if (direct && !isAgyBtn(direct)) return direct;
        }
        const candidates = typeof root.querySelectorAll === 'function'
          ? Array.from(root.querySelectorAll('button, [role="tab"], [role="menuitem"], [role="option"], a'))
          : [];
        for (const el of candidates) {
          if (!el || isAgyBtn(el)) continue;
          const testId = String(el.getAttribute?.('data-testid') || '').trim().toLowerCase();
          if (isModelsTarget) {
            if (testId && testId.includes('settings-nav-item') && testId.includes('model')) return el;
          } else if (testId === `settings-nav-item-${lower}` || testId === lower) {
            return el;
          }
        }
        for (const el of candidates) {
          if (!el || isAgyBtn(el)) continue;
          const texts = collectElementMatchTexts(el);
          if (!texts.length) continue;
          if (isModelsTarget) {
            if (texts.some((t) => modelsTextRe.test(t))) return el;
          } else if (texts.some((t) => t.toLowerCase() === lower)) {
            return el;
          }
        }
      }
      return null;
    }

    async function openNativeSettingsSection(opts = {}) {
      const section = typeof opts === 'string' ? opts : String(opts?.section || '').trim();
      const waitMs = Number(opts?.waitMs) > 0 ? Math.min(3000, Number(opts.waitMs)) : 600;

      if (state.settingsMode === 'modal') {
        try { closeSettings(); } catch {}
      }

      let resolved = resolveNativeSettingsNodes();
      if (!resolved) {
        const triggerEl = findNativeSettingsTrigger();
        if (triggerEl && typeof triggerEl.click === 'function') {
          try { triggerEl.click(); } catch {}
          resolved = resolveNativeSettingsNodes();
          const deadline = Date.now() + waitMs;
          while (!resolved && Date.now() < deadline && !state.disposed) {
            await new Promise((r) => setTimeout(r, 25));
            resolved = resolveNativeSettingsNodes();
          }
        }
      }

      if (!resolved) {
        return { ok: false, opened: false, section, matchedNav: false, error: 'NATIVE_SETTINGS_NOT_FOUND' };
      }

      if (nativeState.active) {
        try { deactivateNativeSettingsView(); } catch {}
      }

      let navBtn = null;
      if (section) {
        navBtn = findNativeSettingsNavButton(resolved.navEl, resolved.dialogEl, section);
        if (!navBtn) {
          const navDeadline = Date.now() + Math.min(300, waitMs);
          while (!navBtn && Date.now() < navDeadline && !state.disposed) {
            await new Promise((r) => setTimeout(r, 25));
            const nextResolved = resolveNativeSettingsNodes() || resolved;
            navBtn = findNativeSettingsNavButton(nextResolved.navEl, nextResolved.dialogEl, section);
          }
        }
        if (navBtn && typeof navBtn.click === 'function') {
          try { navBtn.click(); } catch {}
        }
      }

      return {
        ok: true,
        opened: true,
        section,
        matchedNav: Boolean(navBtn)
      };
    }

    const hostDom = {
      getSessionId() {
        const href = String(win?.location?.href || '');
        const m = href.match(/([0-9a-f]{8}-[0-9a-f-]{27,})/i);
        return m ? m[1] : null;
      },
      getComposer() {
        return queryAnchor('composer.editor') || queryAnchor('composer.root');
      },
      getScrollViewport() {
        return queryAnchor('chat.scrollViewport');
      },
      getSidebarRows() {
        return queryAnchorAll('sidebar.conversationRows');
      },
      navigatePath(path) {
        return navigateHostPath(path);
      },
      openNativeSettings(section, opts) {
        return openNativeSettingsSection(
          typeof section === 'object' && section !== null
            ? section
            : { ...(opts || {}), section }
        );
      },
      closeNativeSettings() {
        return closeNativeSettingsDialog();
      },
      isAssistantBusy() {
        const cancelBtn = doc?.querySelector?.('.surface-composer [data-testid="input-cancel-button"], [data-testid="input-cancel-button"]');
        if (cancelBtn && !cancelBtn.disabled) return true;
        return false;
      },
      sendText(text) {
        const editor = queryAnchor('composer.editor');
        if (!editor) return false;
        const raw = String(text || '');
        if (!doc || typeof doc.execCommand !== 'function') {
          if ('textContent' in editor) editor.textContent = raw;
          const sendBtn = queryAnchor('composer.sendButton');
          if (sendBtn && !sendBtn.disabled && typeof sendBtn.click === 'function') {
            sendBtn.click();
            return true;
          }
          return false;
        }

        const seq = ++sendTextSeq;
        const trimmed = raw.trim();
        const slashMatch = trimmed.match(/^\/([a-zA-Z0-9][a-zA-Z0-9_.:-]*)(?:\s+([\s\S]*))?$/);
        const restText = slashMatch ? String(slashMatch[2] || '').trim() : '';
        const insertStr = slashMatch ? `/${slashMatch[1]}` : raw;

        const readNormalizedEditorText = (ed) => {
          if (!ed) return '';
          const cur = String(
            (typeof ed.innerText === 'string' && ed.innerText.length > 0 ? ed.innerText : ed.textContent) || ''
          );
          return cur.replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\r?\n$/, '');
        };

        const insertTextSafely = (ed, str) => {
          const beforeText = readNormalizedEditorText(ed);
          let capturedBeforeInput = null;
          const onBeforeInput = (ev) => {
            if (!ev) return;
            if (!ev.inputType || ev.inputType === 'insertText') {
              capturedBeforeInput = ev;
            }
          };
          const canListenDoc = typeof doc.addEventListener === 'function' && typeof doc.removeEventListener === 'function';
          const canListenEd = ed && typeof ed.addEventListener === 'function' && typeof ed.removeEventListener === 'function';
          if (canListenDoc) doc.addEventListener('beforeinput', onBeforeInput, true);
          if (canListenEd) ed.addEventListener('beforeinput', onBeforeInput, true);
          let inserted = false;
          try {
            inserted = Boolean(doc.execCommand('insertText', false, str));
          } finally {
            if (canListenDoc) doc.removeEventListener('beforeinput', onBeforeInput, true);
            if (canListenEd) ed.removeEventListener('beforeinput', onBeforeInput, true);
          }
          const prevented = Boolean(capturedBeforeInput && capturedBeforeInput.defaultPrevented);
          const afterText = readNormalizedEditorText(ed);
          const textApplied = Boolean(str) && afterText !== beforeText && (afterText === str || afterText.endsWith(str));
          if (!inserted && !prevented && !textApplied && typeof globalThis.InputEvent === 'function') {
            ed.dispatchEvent?.(new globalThis.InputEvent('beforeinput', {
              bubbles: true,
              cancelable: true,
              inputType: 'insertText',
              data: str
            }));
          }
          return Boolean(inserted || prevented || textApplied);
        };

        const hasPendingContent = () => {
          const cur = readNormalizedEditorText(editor).trim();
          if (cur.length > 0) return true;
          return Boolean(editor.querySelector?.('[data-lexical-decorator], [data-uri]'));
        };

        const clickSendIfReady = () => {
          if (!hasPendingContent()) return false;
          const sendBtn = queryAnchor('composer.sendButton');
          if (sendBtn && !sendBtn.disabled && typeof sendBtn.click === 'function') {
            sendBtn.click();
            return true;
          }
          return false;
        };

        const isOptionVisible = (opt) => {
          let cur = opt;
          while (cur && cur !== doc.body && cur !== doc.documentElement) {
            if (cur.hidden === true) return false;
            if (cur.getAttribute?.('aria-hidden') === 'true') return false;
            if (cur.getAttribute?.('hidden') !== null && cur.getAttribute?.('hidden') !== undefined) return false;
            if (cur.style?.display === 'none' || cur.style?.visibility === 'hidden') return false;
            cur = cur.parentElement || cur.parentNode || null;
          }
          if (opt.closest?.('#agy-daddy-host, #agy-native-settings-mount, [data-agy-surface], [hidden], [aria-hidden="true"]')) {
            return false;
          }
          return true;
        };

        const extractNonSvgText = (el) => {
          if (!el) return '';
          const chNodes = Array.from(el.childNodes || []);
          const elKids = Array.from(el.children || []);
          const hasSvgChild = elKids.some((ch) => String(ch?.tagName || ch?.nodeName || '').toUpperCase() === 'SVG');
          if (!hasSvgChild && elKids.length === 0) {
            return String(el.textContent || '');
          }
          if (chNodes.length > 0) {
            let out = '';
            for (const ch of chNodes) {
              if (!ch) continue;
              if (ch.nodeType === 3) {
                out += String(ch.nodeValue || '');
              } else {
                const tag = String(ch.tagName || ch.nodeName || '').toUpperCase();
                if (tag === 'SVG') continue;
                out += extractNonSvgText(ch);
              }
            }
            if (out) return out;
          }
          return String(el.textContent || '');
        };

        const findSlashOption = (cmdName) => {
          const lower = String(cmdName || '').trim().replace(/^\/+/, '').toLowerCase();
          if (!lower || typeof doc.querySelectorAll !== 'function') return null;
          const withSlash = `/${lower}`;
          const escaped = lower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const prefixRe = new RegExp(`^(\\/?${escaped})`, 'i');
          const matchesExact = (rawVal) => {
            const norm = String(rawVal || '').trim().toLowerCase();
            return norm === lower || norm === withSlash;
          };
          const matchesBoundaryPrefix = (rawText) => {
            const full = String(rawText || '').replace(/\s+/g, ' ').trim();
            if (!full) return false;
            const m = full.match(prefixRe);
            if (!m) return false;
            const matchedSlice = m[1].replace(/^\//, '');
            const nextCh = full.slice(m[0].length, m[0].length + 1);
            if (!nextCh) return true;
            if (/[\s:\-—·(（/\u4e00-\u9fff]/.test(nextCh)) return true;
            if (/[A-Z]/.test(nextCh) && /[a-z]/.test(matchedSlice)) return true;
            return false;
          };

          const opts = Array.from(doc.querySelectorAll('[role="listbox"] [role="option"], [role="menu"] [role="menuitem"], [role="option"]') || []).filter((opt) => (
            opt && isOptionVisible(opt)
          ));

          for (const opt of opts) {
            const nodes = [opt, ...Array.from(opt.querySelectorAll?.('*') || [])];
            for (const node of nodes) {
              if (typeof node?.getAttribute !== 'function') continue;
              for (const attr of ['data-command', 'data-slash-command', 'data-value', 'data-agy-orig-text']) {
                if (matchesExact(node.getAttribute(attr))) return opt;
              }
            }
          }

          for (const opt of opts) {
            const candidates = [opt, ...Array.from(opt.querySelectorAll?.('span, div, code, strong, p, button, li, a') || [])];
            for (const el of candidates) {
              const elKids = Array.from(el.children || []);
              const nonSvgKids = elKids.filter((ch) => String(ch?.tagName || ch?.nodeName || '').toUpperCase() !== 'SVG');
              if (nonSvgKids.length === 0) {
                if (matchesExact(extractNonSvgText(el))) return opt;
              } else if (nonSvgKids.length <= 2 && nonSvgKids.every((ch) => !ch.children || ch.children.length === 0)) {
                if (extractNonSvgText(el).trim().toLowerCase() === withSlash) return opt;
              }
            }
          }

          for (const opt of opts) {
            if (matchesBoundaryPrefix(opt.textContent)) return opt;
            const origNodes = Array.from(opt.querySelectorAll?.('[data-agy-orig-text]') || []);
            for (const node of origNodes) {
              if (matchesBoundaryPrefix(node.getAttribute?.('data-agy-orig-text'))) return opt;
            }
            if (matchesBoundaryPrefix(opt.getAttribute?.('data-agy-orig-text'))) return opt;
          }
          return null;
        };

        const scheduleRetry = (fn, ms) => {
          const tid = setTimeout(() => {
            hostRetryTimers.delete(tid);
            if (!state.disposed && seq === sendTextSeq) fn();
          }, ms);
          hostRetryTimers.add(tid);
        };

        const runInsertAndSend = () => {
          if (state.disposed || seq !== sendTextSeq) return;
          try {
            editor.focus?.();
            const sel = typeof win?.getSelection === 'function'
              ? win.getSelection()
              : (typeof globalThis.getSelection === 'function' ? globalThis.getSelection() : null);
            if (sel && typeof doc.createRange === 'function') {
              const range = doc.createRange();
              range.selectNodeContents(editor);
              range.collapse(false);
              sel.removeAllRanges();
              sel.addRange(range);
            }
            insertTextSafely(editor, insertStr);
          } catch {
            if ('textContent' in editor) editor.textContent = insertStr;
          }

          if (slashMatch) {
            const cmd = slashMatch[1];
            let attempt = 0;
            const pollSlash = () => {
              if (seq !== sendTextSeq) return;
              const opt = findSlashOption(cmd);
              if (opt) {
                const target = opt.querySelector?.('div.cursor-pointer') || opt;
                try {
                  if (typeof globalThis.MouseEvent === 'function') {
                    target.dispatchEvent?.(new globalThis.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
                  }
                } catch {}
                target.click?.();
                scheduleRetry(() => {
                  if (restText) {
                    try {
                      editor.focus?.();
                      const sel = typeof win?.getSelection === 'function'
                        ? win.getSelection()
                        : (typeof globalThis.getSelection === 'function' ? globalThis.getSelection() : null);
                      if (sel && typeof doc.createRange === 'function') {
                        const r = doc.createRange();
                        r.selectNodeContents(editor);
                        r.collapse(false);
                        sel.removeAllRanges();
                        sel.addRange(r);
                      }
                      const curText = readNormalizedEditorText(editor);
                      const prefix = (curText && !/[ \t]$/.test(curText)) ? ' ' : '';
                      insertTextSafely(editor, `${prefix}${restText}`);
                    } catch {}
                  }
                  clickSendIfReady();
                }, 40);
                return;
              }
              if (attempt++ < 18) {
                scheduleRetry(pollSlash, 35);
              } else if (restText) {
                try {
                  const curText = readNormalizedEditorText(editor);
                  const prefix = (curText && !/[ \t]$/.test(curText)) ? ' ' : '';
                  insertTextSafely(editor, `${prefix}${restText}`);
                } catch {}
              }
            };
            pollSlash();
            return;
          }

          if (!clickSendIfReady()) {
            scheduleRetry(() => {
              clickSendIfReady();
            }, 35);
          }
        };

        if (hasPendingContent()) {
          try {
            editor.focus?.();
            doc.execCommand('selectAll', false, null);
            doc.execCommand('delete', false, null);
          } catch {}
          if (!hasPendingContent()) {
            runInsertAndSend();
          } else {
            scheduleRetry(runInsertAndSend, 20);
          }
        } else {
          runInsertAndSend();
        }
        return true;
      }
    };

    function createPluginContext(pluginId, pluginOptions = {}) {
      const privateToken = pluginOptions.pluginToken || '';
      const pluginFetchFn = pluginOptions.fetch || fetchFn;
      if (!state.timers.has(pluginId)) state.timers.set(pluginId, new Set());

      return {
        pluginId,
        hostVersion: HOST_VERSION,
        hostDom,
        anchors: {
          query: queryAnchor,
          queryAll: queryAnchorAll,
          observe(anchorName, fn) {
            ensureSharedObserver();
            const subId = `${pluginId}:${anchorName}:${Math.random().toString(36).slice(2)}`;
            state.anchorSubs.set(subId, { pluginId, anchorName, fn, lastHit: null });
            const initial = queryAnchor(anchorName);
            if (initial) {
              state.anchorSubs.get(subId).lastHit = initial;
              try { fn(initial); } catch {}
            }
            return () => state.anchorSubs.delete(subId);
          }
        },
        topbar: {
          registerUnit(def) {
            const reg = registerUnitImpl(pluginId, def);
            return reg.dispose;
          },
          updateUnit(unitId, patch) {
            return updateUnitImpl(pluginId, unitId, patch);
          },
          setAvailable(available) {
            setTopbarAvailableImpl(pluginId, available !== false);
          },
          registerPopover(def) {
            return registerPopoverImpl(pluginId, def);
          }
        },
        rightSidebar: {
          registerEntry(def) {
            return registerRightSidebarEntryImpl(pluginId, def);
          },
          updateEntry(entryId, patch) {
            return updateRightSidebarEntryImpl(pluginId, entryId, patch);
          },
          unregisterEntry(entryId) {
            return unregisterRightSidebarEntryImpl(pluginId, entryId);
          },
          toggleEntry(entryId, force) {
            return toggleRightSidebarEntryImpl(pluginId, entryId, force);
          },
          listEntries() {
            return listRightSidebarEntriesImpl(pluginId);
          }
        },
        settingsPage: {
          register(def) {
            return registerSettingsPageInjectionImpl(pluginId, def);
          },
          update(injectionId, patch) {
            return updateSettingsPageInjectionImpl(pluginId, injectionId, patch);
          },
          unregister(injectionId) {
            return unregisterSettingsPageInjectionImpl(pluginId, injectionId);
          },
          list() {
            return listSettingsPageInjectionsImpl(pluginId);
          },
          closeSettings() {
            return closeNativeSettingsDialog();
          }
        },
        styles: {
          inject(cssText, opts = {}) {
            const res = injectPluginStyle(pluginId, cssText, opts);
            return res.dispose;
          }
        },
        surfaces: {
          provide(surfaceName, el) {
            provideSurfaceImpl(pluginId, surfaceName, el);
            return () => revokeSurfaceImpl(pluginId, surfaceName);
          },
          get(surfaceName) {
            return state.surfaces.get(surfaceName)?.el || findSurfaceElement(surfaceName);
          },
          mount(surfaceName, mountFn, opts = {}) {
            if (!state.surfaceSubs.has(surfaceName)) state.surfaceSubs.set(surfaceName, new Set());
            let currentEl = null;
            let currentDispose = null;
            let disposedLocal = false;
            let stopFallback = null;

            const cleanupCurrent = () => {
              if (typeof currentDispose === 'function') {
                try { currentDispose(); } catch {}
              }
              currentDispose = null;
              currentEl = null;
            };

            const mountOn = (targetEl) => {
              if (disposedLocal) return;
              if (targetEl === currentEl) return;
              cleanupCurrent();
              if (targetEl && typeof mountFn === 'function') {
                currentEl = targetEl;
                try {
                  const res = mountFn(targetEl);
                  if (typeof res === 'function') currentDispose = res;
                } catch (err) {
                  recordPluginRuntimeError(pluginId, err);
                }
              }
            };

            const syncTarget = (surfEl) => {
              if (surfEl) {
                mountOn(surfEl);
              } else if (opts.fallbackAnchor) {
                mountOn(queryAnchor(opts.fallbackAnchor));
              } else {
                cleanupCurrent();
              }
            };

            const subEntry = {
              pluginId,
              isIsolated: false,
              fn: (surfEl) => syncTarget(surfEl)
            };
            state.surfaceSubs.get(surfaceName).add(subEntry);

            const initialSurf = state.surfaces.get(surfaceName)?.el || findSurfaceElement(surfaceName);
            syncTarget(initialSurf);

            if (opts.fallbackAnchor) {
              ensureSharedObserver();
              const subId = `${pluginId}:surface-fallback:${surfaceName}:${Math.random().toString(36).slice(2)}`;
              state.anchorSubs.set(subId, {
                pluginId,
                anchorName: opts.fallbackAnchor,
                lastHit: null,
                fn: (fallbackEl) => {
                  const liveSurf = state.surfaces.get(surfaceName)?.el || findSurfaceElement(surfaceName);
                  if (!liveSurf) mountOn(fallbackEl);
                }
              });
              stopFallback = () => state.anchorSubs.delete(subId);
            }

            return () => {
              disposedLocal = true;
              cleanupCurrent();
              state.surfaceSubs.get(surfaceName)?.delete(subEntry);
              if (typeof stopFallback === 'function') stopFallback();
            };
          }
        },
        settings: {
          get() {
            return getPluginSettings(pluginId);
          },
          update(patch) {
            return updatePluginSettings(pluginId, patch);
          },
          onChange(fn) {
            if (typeof fn !== 'function') return () => {};
            if (!state.settingsSubs.has(pluginId)) state.settingsSubs.set(pluginId, new Set());
            state.settingsSubs.get(pluginId).add(fn);
            return () => state.settingsSubs.get(pluginId)?.delete(fn);
          },
          /** @param {string | Record<string, any>} [tabOrOpts] */
          open(tabOrOpts = 'plugins') {
            let tab = 'plugins';
            let targetPluginId = pluginId;
            const isSubSection = (t) => {
              const s = String(t || '').toLowerCase();
              return normalizeTabId(s) !== 'plugins' || s === 'diagnostics' || s === 'health' || s === 'marketplace';
            };
            if (typeof tabOrOpts === 'string' && tabOrOpts.trim()) {
              tab = tabOrOpts.trim();
              if (isSubSection(tab)) targetPluginId = null;
            } else if (isPlainObject(tabOrOpts)) {
              const optsObj = /** @type {Record<string, any>} */ (tabOrOpts);
              if (typeof optsObj.tab === 'string' && optsObj.tab.trim()) {
                tab = optsObj.tab.trim();
              }
              if ('pluginId' in optsObj) {
                targetPluginId = (typeof optsObj.pluginId === 'string' && optsObj.pluginId.trim())
                  ? optsObj.pluginId.trim()
                  : null;
              } else if (isSubSection(tab)) {
                targetPluginId = null;
              }
            }
            return openSettings({ tab, pluginId: targetPluginId });
          }
        },
        commands: {
          register(commandId, handler) {
            if (!commandId || typeof handler !== 'function') throw new Error('Invalid command registration');
            state.localCommands.set(commandId, { pluginId, handler });
            return () => {
              if (state.localCommands.get(commandId)?.pluginId === pluginId) {
                state.localCommands.delete(commandId);
              }
            };
          },
          execute(commandId, args = []) {
            return executeCommand(pluginId, commandId, args);
          }
        },
        schedule: {
          every(ms, fn, opts = {}) {
            const intervalMs = Math.max(50, Number(ms) || 1000);
            const runInBackground = Boolean(opts && opts.runInBackground === true);
            let skippedWhileHidden = false;
            let active = true;
            const invoke = () => {
              if (!active || state.disposed) return;
              try { fn(); } catch (err) { recordPluginRuntimeError(pluginId, err); }
            };
            const id = setInterval(() => {
              if (!active || state.disposed) return;
              if (!runInBackground && doc?.hidden === true) {
                skippedWhileHidden = true;
                return;
              }
              skippedWhileHidden = false;
              invoke();
            }, intervalMs);
            const onVisibilityChange = () => {
              if (!active || state.disposed) return;
              if (skippedWhileHidden && doc?.hidden !== true) {
                skippedWhileHidden = false;
                invoke();
              }
            };
            if (!runInBackground && typeof doc?.addEventListener === 'function') {
              doc.addEventListener('visibilitychange', onVisibilityChange);
            }
            const cleanup = () => {
              if (!active) return;
              active = false;
              skippedWhileHidden = false;
              clearInterval(id);
              if (!runInBackground && typeof doc?.removeEventListener === 'function') {
                try { doc.removeEventListener('visibilitychange', onVisibilityChange); } catch {}
              }
            };
            const rec = { kind: 'interval', id, cleanup };
            state.timers.get(pluginId).add(rec);
            getMetric(pluginId).timersCount = state.timers.get(pluginId).size;
            return () => {
              cleanup();
              state.timers.get(pluginId)?.delete(rec);
              getMetric(pluginId).timersCount = state.timers.get(pluginId)?.size || 0;
            };
          },
          idle(fn) {
            const id = setTimeout(() => {
              state.timers.get(pluginId)?.delete(rec);
              getMetric(pluginId).timersCount = state.timers.get(pluginId)?.size || 0;
              try { fn(); } catch (err) { recordPluginRuntimeError(pluginId, err); }
            }, 50);
            const rec = { kind: 'timeout', id };
            state.timers.get(pluginId).add(rec);
            getMetric(pluginId).timersCount = state.timers.get(pluginId).size;
            return () => {
              clearTimeout(id);
              state.timers.get(pluginId)?.delete(rec);
              getMetric(pluginId).timersCount = state.timers.get(pluginId)?.size || 0;
            };
          }
        },
        services: {
          provide(name, methods) {
            state.services.set(name, { pluginId, methods, isIsolated: false });
            return () => {
              if (state.services.get(name)?.pluginId === pluginId) state.services.delete(name);
            };
          },
          get(name) {
            return state.services.get(name)?.methods || null;
          },
          async call(name, method, args = []) {
            const svc = state.services.get(name);
            if (!svc || typeof svc.methods?.[method] !== 'function') {
              throw new Error(`SERVICE_UNAVAILABLE: ${name}.${method}`);
            }
            return await svc.methods[method](...(Array.isArray(args) ? args : []));
          }
        },
        events: {
          emit(topic, payload) {
            return emitEventImpl(topic, payload);
          },
          on(topic, fn) {
            if (!state.events.has(topic)) state.events.set(topic, new Set());
            const entry = { pluginId, isIsolated: false, fn };
            state.events.get(topic).add(entry);
            return () => state.events.get(topic)?.delete(entry);
          }
        },
        state: {
          set(key, val) {
            return setStickyStateImpl(key, val);
          },
          get(key) {
            return state.stickyState.get(key) || null;
          },
          subscribe(key, fn) {
            if (!state.stateSubs.has(key)) state.stateSubs.set(key, new Set());
            const entry = { pluginId, isIsolated: false, fn };
            state.stateSubs.get(key).add(entry);
            const cur = state.stickyState.get(key);
            if (cur) try { fn(cur.value, { version: cur.version, replay: true }); } catch {}
            return () => state.stateSubs.get(key)?.delete(entry);
          }
        },
        bridge: {
          async post(subPath, payload = {}, opts = {}) {
            if (!state.bridgePort || typeof pluginFetchFn !== 'function') {
              throw new Error('Bridge unavailable in renderer');
            }
            const clean = subPath.startsWith('/') ? subPath : `/${subPath}`;
            const fetchInit = {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'X-AGY-Plugin-Token': privateToken
              },
              body: JSON.stringify(payload)
            };
            if (opts && opts.signal) fetchInit.signal = opts.signal;
            const resp = await pluginFetchFn.call(win || globalThis, `http://127.0.0.1:${state.bridgePort}/plugins/${pluginId}${clean}`, fetchInit);
            if (typeof resp.text === 'function') {
              const rawText = await resp.text();
              if (rawText) {
                try {
                  return JSON.parse(rawText);
                } catch {}
              }
              if (!resp.ok) {
                return {
                  ok: false,
                  status: resp.status,
                  error: `HTTP ${resp.status}${rawText ? `: ${rawText.slice(0, 200)}` : ''}`
                };
              }
              return { ok: true };
            }
            if (typeof resp.json === 'function') {
              return resp.json();
            }
            return { ok: Boolean(resp.ok), status: resp.status };
          }
        },
        redactor: (() => {
          let mod = globalThis.__AGY_REDACTOR__ || null;
          if (!mod && typeof require === 'function') {
            try { mod = require('../core/redactor'); } catch {}
          }
          if (mod && typeof mod.createRedactor === 'function') {
            return mod.createRedactor();
          }
          return {
            detect: () => [],
            redact: (text) => String(text ?? ''),
            redactObject: (val) => val,
            registerRule: () => () => {},
            unregisterRule: () => false,
            listRules: () => [],
            create: () => null
          };
        })()
      };
    }

    async function mountPlugin(pluginId, pluginObj, pluginOptions = {}) {
      ensureDomShell();
      state.rendererErrors.delete(pluginId);
      if (state.pluginInstances.has(pluginId)) {
        await disposePlugin(pluginId);
      }
      const ctx = createPluginContext(pluginId, pluginOptions);
      const t0 = Date.now();
      try {
        if (typeof pluginObj?.mount === 'function') {
          await pluginObj.mount(ctx, pluginOptions.mountOptions || {});
        }
        getMetric(pluginId).mountMs = Date.now() - t0;
        state.pluginInstances.set(pluginId, { pluginObj, ctx });
        renderPluginAlertCapsule();
        renderUnits();
        evaluateSafeMode();
        scheduleRuntimeHealthReport();
        return { ok: true };
      } catch (err) {
        const health = recordPluginRuntimeError(pluginId, err);
        await disposePlugin(pluginId);
        return { ok: false, error: err?.message || String(err), ...health };
      }
    }

    async function disposePlugin(pluginId) {
      dispatchLifecycleEvent({ type: 'plugin.dispose', pluginId });
      const inst = state.pluginInstances.get(pluginId);
      state.pluginInstances.delete(pluginId);
      state.isolatedPlugins.delete(pluginId);
      state.isolatedAnchorPlugins.delete(pluginId);
      state.topbarSuppressedPlugins.delete(pluginId);
      if (inst && typeof inst.pluginObj?.dispose === 'function') {
        try { await inst.pluginObj.dispose(); } catch {}
      }

      for (const [k, u] of Array.from(state.units.entries())) {
        if (u.pluginId === pluginId) {
          state.units.delete(k);
          if (u.node?.remove) u.node.remove();
        }
      }
      renderUnits();

      for (const [k, p] of Array.from(state.popovers.entries())) {
        if (p.pluginId === pluginId) {
          state.popovers.delete(k);
          if (activePopoverId === k) activePopoverId = null;
          if (p.node?.remove) p.node.remove();
        }
      }
      for (const rec of Array.from(state.rightSidebarEntries.values())) {
        if (rec.pluginId === pluginId) {
          unregisterRightSidebarEntryImpl(pluginId, rec.id);
        }
      }
      for (const rec of Array.from(state.settingsPageInjections.values())) {
        if (rec.pluginId === pluginId) {
          unregisterSettingsPageInjectionImpl(pluginId, rec.id);
        }
      }
      disposePluginStyle(pluginId, null);

      for (const [sName, surf] of Array.from(state.surfaces.entries())) {
        if (surf.pluginId === pluginId) {
          revokeSurfaceImpl(pluginId, sName);
        }
      }
      for (const [sName, set] of state.surfaceSubs.entries()) {
        for (const e of Array.from(set)) if (e.pluginId === pluginId) set.delete(e);
        if (set.size === 0) state.surfaceSubs.delete(sName);
      }
      for (const [k, svc] of Array.from(state.services.entries())) {
        if (svc.pluginId === pluginId) state.services.delete(k);
      }
      for (const [invId, inv] of Array.from(state.pendingServiceInvokes.entries())) {
        if (inv.pluginId === pluginId) {
          state.pendingServiceInvokes.delete(invId);
          clearTimeout(inv.timer);
          inv.reject(new Error(`PLUGIN_DISPOSED: ${pluginId}`));
        }
      }
      for (const [cmdId, cmd] of Array.from(state.localCommands.entries())) {
        if (cmd.pluginId === pluginId) state.localCommands.delete(cmdId);
      }
      state.settingsSubs.delete(pluginId);

      for (const [topic, set] of state.events.entries()) {
        for (const e of Array.from(set)) if (e.pluginId === pluginId) set.delete(e);
        if (set.size === 0) state.events.delete(topic);
      }
      for (const [key, set] of state.stateSubs.entries()) {
        for (const e of Array.from(set)) if (e.pluginId === pluginId) set.delete(e);
        if (set.size === 0) state.stateSubs.delete(key);
      }
      for (const [subId, sub] of Array.from(state.anchorSubs.entries())) {
        if (sub.pluginId === pluginId) state.anchorSubs.delete(subId);
      }
      const timerSet = state.timers.get(pluginId);
      if (timerSet) {
        for (const t of timerSet) {
          if (typeof t.cleanup === 'function') {
            try { t.cleanup(); } catch {}
          } else if (t.kind === 'interval') {
            clearInterval(t.id);
          } else {
            clearTimeout(t.id);
          }
        }
        timerSet.clear();
        state.timers.delete(pluginId);
      }
      if (state.metrics.has(pluginId)) {
        state.metrics.get(pluginId).timersCount = 0;
      }
      updateElevationAttr();
      evaluateSafeMode();
      scheduleRuntimeHealthReport();
    }

    function getPluginUsageStats(pluginId) {
      let domNodes = 0;
      for (const u of state.units.values()) if (u.pluginId === pluginId) domNodes++;
      for (const p of state.popovers.values()) if (p.pluginId === pluginId) domNodes++;
      for (const rs of state.rightSidebarEntries.values()) if (rs.pluginId === pluginId) domNodes++;
      for (const sp of state.settingsPageInjections.values()) if (sp.pluginId === pluginId) domNodes++;
      for (const s of state.pluginStyles.values()) if (s.pluginId === pluginId) domNodes++;
      for (const sf of state.surfaces.values()) if (sf.pluginId === pluginId) domNodes++;
      let observers = 0;
      for (const s of state.anchorSubs.values()) if (s.pluginId === pluginId) observers++;
      for (const set of state.surfaceSubs.values()) for (const e of set) if (e.pluginId === pluginId) observers++;
      let events = 0;
      for (const set of state.events.values()) for (const e of set) if (e.pluginId === pluginId) events++;
      for (const set of state.stateSubs.values()) for (const e of set) if (e.pluginId === pluginId) events++;
      const sSubs = state.settingsSubs.get(pluginId);
      if (sSubs) events += sSubs.size;
      let services = 0;
      for (const svc of state.services.values()) if (svc.pluginId === pluginId) services++;
      const timers = state.timers.get(pluginId)?.size || 0;
      return { domNodes, observers, timers, events, services };
    }

    const hostRetryTimers = new Set();
    function scheduleNativeSettingsSync() {
      if (state.disposed || state.hostSettings.injectNativeSettings === false) return;
      syncNativeSettingsIntegration();
      for (const delayMs of [30, 150, 400]) {
        const tid = setTimeout(() => {
          hostRetryTimers.delete(tid);
          if (!state.disposed) {
            syncNativeSettingsIntegration();
          }
        }, delayMs);
        hostRetryTimers.add(tid);
      }
    }

    function isSettingsOpenTriggerTarget(target) {
      if (!target) return false;
      const sels = resolveAnchorSelectors('settings.openTrigger');
      let cur = target;
      for (let d = 0; cur && d < 6; d++) {
        if (isHostOwnedElement(cur)) return false;
        for (const sel of sels) {
          try {
            if (typeof cur.matches === 'function' && cur.matches(sel)) return true;
          } catch {}
        }
        if (cur.getAttribute?.('data-testid') === 'settings-button') return true;
        cur = cur.parentElement || null;
      }
      return false;
    }

    const onCaptureClick = (ev) => {
      if (isSettingsOpenTriggerTarget(ev?.target)) {
        scheduleNativeSettingsSync();
      }
    };

    let lastHandledEscEvent = null;

    const onCaptureKeyDown = (e) => {
      if (e?.key !== 'Escape') return;
      if (state.recordingShortcutKey) {
        lastHandledEscEvent = e;
        state.recordingShortcutKey = null;
        for (const rootContainer of [shadow, nativeState.mountShadow]) {
          const activeInp = rootContainer?.querySelector?.('[data-shortcut-input][data-recording="true"]');
          if (activeInp) {
            activeInp.removeAttribute?.('data-recording');
            activeInp.placeholder = t('host.shortcut.unsetPlaceholder');
            activeInp.blur?.();
          }
        }
        e.preventDefault?.();
        e.stopPropagation?.();
        e.stopImmediatePropagation?.();
        return;
      }
      if (state.fieldModal) {
        lastHandledEscEvent = e;
        closeFieldModal(false);
        e.preventDefault?.();
        e.stopPropagation?.();
        e.stopImmediatePropagation?.();
        return;
      }
      if (state.marketplaceSourceModal) {
        lastHandledEscEvent = e;
        if (!state.marketplaceSourceModal.saving && !state.marketplaceSourceModal.testing) {
          closeMarketplaceSourceModal(false);
        }
        e.preventDefault?.();
        e.stopPropagation?.();
        e.stopImmediatePropagation?.();
      }
    };

    const onKeyDown = (e) => {
      if (e?.key === 'Escape') {
        if (e === lastHandledEscEvent) return;
        if (state.recordingShortcutKey) {
          state.recordingShortcutKey = null;
          return;
        }
        if (state.fieldModal) {
          closeFieldModal(false);
          return;
        }
        if (state.marketplaceSourceModal) {
          if (!state.marketplaceSourceModal.saving && !state.marketplaceSourceModal.testing) {
            closeMarketplaceSourceModal(false);
          }
          return;
        }
        if (state.openComboboxKey) {
          state.openComboboxKey = null;
          if (state.settingsMode !== 'closed') renderSettingsBody();
          return;
        }
        if (state.settingsMode === 'modal') {
          closeSettings();
        }
        closeAllPopovers(null);
        return;
      }
      if ((e?.metaKey || e?.ctrlKey) && e?.key === ',') {
        scheduleNativeSettingsSync();
      }
    };
    const onOutsideMouseDown = (ev) => {
      if (state.openComboboxKey) {
        const path = typeof ev?.composedPath === 'function' ? ev.composedPath() : null;
        const insideCombo = Array.isArray(path) && path.some((n) => n?.classList?.contains?.('ag-combobox-wrap') || (typeof n?.getAttribute === 'function' && n.getAttribute('data-combobox')));
        if (!insideCombo) {
          state.openComboboxKey = null;
          if (state.settingsMode !== 'closed') renderSettingsBody();
        }
      }
      const hasOpenPopover = (overflowMenuEl && !overflowMenuEl.hidden)
        || (pluginAlertPopoverEl && !pluginAlertPopoverEl.hidden)
        || Array.from(state.popovers.values()).some((p) => p.node && !p.node.hidden);
      if (!hasOpenPopover || !hostEl) return;
      const path = typeof ev?.composedPath === 'function' ? ev.composedPath() : null;
      if (path && path.includes(hostEl)) return;
      if (typeof hostEl.contains === 'function' && hostEl.contains(ev?.target)) return;
      if (browserOccluderEl && (ev?.target === browserOccluderEl || (path && path.includes(browserOccluderEl)))) return;
      closeAllPopovers('__settings__');
    };
    if (doc?.addEventListener) {
      doc.addEventListener('click', onCaptureClick, true);
      doc.addEventListener('keydown', onCaptureKeyDown, true);
      doc.addEventListener('keydown', onKeyDown);
      doc.addEventListener('mousedown', onOutsideMouseDown);
    }
    if (win?.addEventListener) {
      occluderWindowResizeHandler = () => {
        if (state.disposed) return;
        const prevCompact = state.viewportCompact;
        const contract = syncViewportContract();
        state.viewportCompact = contract.compact;
        if (hostEl) {
          if (prevCompact !== contract.compact || contract.compact) {
            renderUnits();
          } else {
            syncAuxSidebarLayoutMetrics();
          }
          if (overflowMenuEl && !overflowMenuEl.hidden) {
            positionPopoverNearAnchor(overflowMenuEl, null, null, overflowBtnEl);
          }
          if (pluginAlertPopoverEl && !pluginAlertPopoverEl.hidden) {
            positionPopoverNearAnchor(pluginAlertPopoverEl, null, null, pluginAlertBtnEl);
          }
          if (activePopoverId) {
            const activePop = state.popovers.get(activePopoverId);
            if (activePop?.node && !activePop.node.hidden) {
              positionPopoverNearAnchor(activePop.node, activePop.pluginId, activePop.anchorId);
            }
          }
        }
        if (getActiveElevatedPanelEl()) {
          syncBrowserOccluder(false);
        }
        if (state.safeModePillPos) {
          clampSafeModePillPosition();
        } else {
          applySafeModePillPosition(null);
        }
      };
      win.addEventListener('resize', occluderWindowResizeHandler);
    }

    const api = {
      version: HOST_VERSION,
      configure(nextOpts = {}) {
        if (nextOpts.anchorsRegistry) state.anchorsRegistry = nextOpts.anchorsRegistry;
        if (nextOpts.healthTargetId !== undefined) state.healthTargetId = String(nextOpts.healthTargetId || '');
        if (nextOpts.healthReportId !== undefined) state.healthReportId = String(nextOpts.healthReportId || '');
        if (isPlainObject(nextOpts.healthAnchors)) state.healthAnchors = nextOpts.healthAnchors;
        if (nextOpts.bridgePort !== undefined) state.bridgePort = Number(nextOpts.bridgePort || 0);
        if (nextOpts.hostToken !== undefined) hostToken = String(nextOpts.hostToken || '');
        if (nextOpts.antigravityVersion) state.antigravityVersion = nextOpts.antigravityVersion;
        if (nextOpts.locale) {
          state.locale = nextOpts.locale;
          if (win && typeof win === 'object') win.__AGYHostLocale = state.locale;
        }
        if (isPlainObject(nextOpts.hostSettings)) {
          const hs = nextOpts.hostSettings;
          if (hs.themeMode) { state.themeMode = hs.themeMode; state.hostSettings.themeMode = hs.themeMode; }
          if (hs.heatPreset) { state.heatPreset = hs.heatPreset; state.hostSettings.heatPreset = hs.heatPreset; }
          if (isPlainObject(hs.customColors)) { state.customColors = { ...hs.customColors }; state.hostSettings.customColors = { ...hs.customColors }; }
          if (isPlainObject(hs.topbarPins)) state.hostSettings.topbarPins = { ...hs.topbarPins };
          if (Array.isArray(hs.topbarOrder)) state.hostSettings.topbarOrder = [...hs.topbarOrder];
          if (Number(hs.maxVisibleUnits) >= 1) state.hostSettings.maxVisibleUnits = Math.floor(Number(hs.maxVisibleUnits));
          if (typeof hs.showTopbarEntry === 'boolean') state.hostSettings.showTopbarEntry = hs.showTopbarEntry;
          if (typeof hs.injectNativeSettings === 'boolean') state.hostSettings.injectNativeSettings = hs.injectNativeSettings;
          if (typeof hs.enableNativeI18n === 'boolean') state.hostSettings.enableNativeI18n = hs.enableNativeI18n;
          if (typeof hs.autoSyncNativeOnInstall === 'boolean') state.hostSettings.autoSyncNativeOnInstall = hs.autoSyncNativeOnInstall;
          if (typeof hs.hideTrayIcon === 'boolean') state.hostSettings.hideTrayIcon = hs.hideTrayIcon;
          if (VALID_UPDATE_CHANNELS.has(hs.updateChannel)) state.hostSettings.updateChannel = hs.updateChannel;
          if (VALID_AUTO_UPDATE_MODES.has(hs.autoUpdateMode)) state.hostSettings.autoUpdateMode = hs.autoUpdateMode;
          if (VALID_UPDATE_INTERVALS.has(hs.updateCheckInterval)) state.hostSettings.updateCheckInterval = hs.updateCheckInterval;
          if (VALID_UPDATE_SOURCES.has(hs.updateSourcePreference)) state.hostSettings.updateSourcePreference = hs.updateSourcePreference;
          if (hs.npmRegistryUrl !== undefined && isValidHttpUrlOrEmpty(hs.npmRegistryUrl)) {
            state.hostSettings.npmRegistryUrl = normalizeNpmRegistryUrlInput(hs.npmRegistryUrl);
          }
          if (typeof hs.targetAppPath === 'string' && !hs.targetAppPath.includes('\0')) {
            state.hostSettings.targetAppPath = hs.targetAppPath.trim();
          }
          if (typeof hs.targetAppPathEffective === 'string') {
            state.hostSettings.targetAppPathEffective = hs.targetAppPathEffective.trim();
          }
          if (['cli', 'env', 'settings', 'auto'].includes(hs.targetAppPathSource)) {
            state.hostSettings.targetAppPathSource = hs.targetAppPathSource;
          }
          syncTopbarEntryVisibility();
          syncNativeSettingsIntegration();
          renderUnits();
          applyThemeVars();
        }
        if (nextOpts.pluginMeta) {
          ingestPluginMetaMap(nextOpts.pluginMeta);
          renderPluginAlertCapsule();
          renderUnits();
        }
        if (nextOpts.themeMode || nextOpts.heatPreset) {
          if (nextOpts.themeMode) { state.themeMode = nextOpts.themeMode; state.hostSettings.themeMode = nextOpts.themeMode; }
          if (nextOpts.heatPreset) { state.heatPreset = nextOpts.heatPreset; state.hostSettings.heatPreset = nextOpts.heatPreset; }
          applyThemeVars(nextOpts.accent || DEFAULT_ACCENT);
        }
        evaluateSafeMode();
        startRuntimeHealthReporting();
        scheduleRuntimeHealthReport();
        if (state.settingsMode !== 'closed') {
          renderSettingsView();
        }
      },
      queryAnchor,
      queryAnchorAll,
      probeHealthAnchors: (reg) => probeHealthAnchors(reg),
      getSafeModeState: () => ({
        ...state.safeMode,
        pillVisible: Boolean(safeModePillHostEl && !safeModePillHostEl.hidden),
        pillPosition: state.safeModePillPos ? { ...state.safeModePillPos } : null
      }),
      openSafeModeDiagnostics,
      reportRuntimeHealth: (opts) => reportRuntimeHealth({ force: true, ...(opts || {}) }),
      fetchHostHealth: (opts) => fetchHostHealth(opts),
      mountPlugin,
      disposePlugin,
      openSettings,
      openSession,
      closeSettings,
      toggleSettingsPanel,
      syncNativeSettings: () => {
        const res = syncNativeSettingsIntegration();
        evaluateSafeMode();
        scheduleRuntimeHealthReport();
        return res;
      },
      syncNativeI18n: syncNativeLocale,
      syncAuxSidebar: () => syncAuxSidebarState(),
      isAuxSidebarExpanded: () => Boolean(state.auxSidebarExpanded),
      getRightSidebarEntries: (pluginId = null) => listRightSidebarEntriesImpl(pluginId),
      getActiveRightSidebarEntry: () => activeRightSidebarEntryKey,
      getSettingsMode: () => state.settingsMode,
      getHostSettings: getHostSettingsSnapshot,
      updateHostSettings(patch = {}) {
        const res = persistHostSettings(patch);
        if (Object.prototype.hasOwnProperty.call(patch, 'enableNativeI18n')) syncNativeLocale();
        syncTopbarEntryVisibility();
        syncNativeSettingsIntegration();
        applyThemeVars();
        renderUnits();
        evaluateSafeMode();
        if (state.settingsMode !== 'closed') renderSettingsBody();
        return res;
      },
      getPluginSettings,
      notifyPluginSettingsChanged,
      getPluginUsageStats,
      getMetrics: (id) => (id ? getMetric(id) : Object.fromEntries(state.metrics.entries())),
      setTheme(mode, accent = DEFAULT_ACCENT, heatPreset) {
        const patch = {};
        if (mode) { state.themeMode = mode; state.hostSettings.themeMode = mode; patch.themeMode = mode; }
        if (heatPreset) { state.heatPreset = heatPreset; state.hostSettings.heatPreset = heatPreset; patch.heatPreset = heatPreset; }
        if (Object.keys(patch).length > 0 && hasBridgeAvailable()) {
          void persistHostSettings(patch);
        }
        return applyThemeVars(accent);
      },
      setUpdateInfo(info = {}) {
        if (isPlainObject(info) && (info.availableCount !== undefined || info.hostAvailable !== undefined || isPlainObject(info.summary))) {
          const summary = isPlainObject(info.summary) ? info.summary : info;
          syncUpdateSummaryState(summary, isPlainObject(info.hostTarget) ? info.hostTarget : null);
          if (state.settingsMode !== 'closed' && (state.activeSettingsTab === 'plugins' || state.activeSettingsTab === 'appearance')) {
            renderSettingsBody();
          }
          return { ...state.updateInfo };
        }
        state.updateInfo = {
          hasUpdate: Boolean(info.hasUpdate),
          currentVersion: info.currentVersion || HOST_VERSION,
          latestVersion: info.latestVersion || HOST_VERSION
        };
        const dot = shadow?.querySelector ? shadow.querySelector('#agy-update-dot') : null;
        if (dot) setHidden(dot, !state.updateInfo.hasUpdate);
        if (settingsBtnEl) {
          settingsBtnEl.setAttribute(
            'title',
            state.updateInfo.hasUpdate ? t('host.topbar.settingsUpdateAvailable') : t('host.topbar.settingsTitle')
          );
        }
        if (state.auxSidebarExpanded) {
          renderUnits();
        }
        if (state.settingsMode !== 'closed' && state.activeSettingsTab === 'appearance') {
          renderSettingsBody();
        }
        return { ...state.updateInfo };
      },
      setStickyState(key, val) {
        return setStickyStateImpl(key, val);
      },
      getStickyState(key) {
        return state.stickyState.get(key) || null;
      },
      reEnablePlugin(pluginId) {
        state.crashCounts.delete(pluginId);
        state.rendererErrors.delete(pluginId);
        const m = getMetric(pluginId);
        m.crashes = 0;
        renderPluginAlertCapsule();
        renderUnits();
        evaluateSafeMode();
        scheduleRuntimeHealthReport();
        return { ok: true, pluginId };
      },
      syncPluginStates(metaInput) {
        if (metaInput) {
          ingestPluginMetaMap(metaInput);
        }
        if (isPlainObject(metaInput)) {
          for (const [id, meta] of Object.entries(metaInput)) {
            if (meta?.active && !meta?.health?.lastError && !meta?.health?.circuitOpen) {
              state.rendererErrors.delete(id);
            }
          }
          if (state.managePlugins.length > 0) {
            const byId = new Map(state.managePlugins.map((p) => [p.id, p]));
            for (const [id] of Object.entries(metaInput)) {
              const latest = state.pluginMeta.get(id);
              if (latest) {
                const prev = byId.get(id) || {};
                byId.set(id, { ...prev, ...latest });
              }
            }
            state.managePlugins = Array.from(byId.values());
          }
        }
        renderPluginAlertCapsule();
        renderUnits();
        evaluateSafeMode();
        scheduleRuntimeHealthReport();
        if (state.settingsMode !== 'closed') {
          renderSettingsBody();
        }
        return { ok: true, unusableCount: getUnusablePlugins().length };
      },
      async dispose() {
        if (state.disposed) return;
        state.disposed = true;
        clearManageToastAutoTimer();
        if (state.pendingScrollRaf && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(state.pendingScrollRaf);
          state.pendingScrollRaf = null;
        }
        dispatchLifecycleEvent({ type: 'host.dispose', nonce: state.xworldNonce });
        resetDragReorderState();
        detachSafeModePillDragListeners();
        if (suppressSafeModeClickTimer) {
          clearTimeout(suppressSafeModeClickTimer);
          suppressSafeModeClickTimer = null;
        }
        if (runtimeHealthTimer) {
          clearInterval(runtimeHealthTimer);
          runtimeHealthTimer = null;
        }
        state.pendingFlipReorder = null;
        if (nativeLocaleTimer) {
          clearInterval(nativeLocaleTimer);
          nativeLocaleTimer = null;
        }
        if (nativeLocaleObserver) {
          try { nativeLocaleObserver.disconnect(); } catch {}
          nativeLocaleObserver = null;
        }
        for (const tid of hostRetryTimers) clearTimeout(tid);
        hostRetryTimers.clear();
        state.rendererErrors.clear();
        state.isolatedPlugins.clear();
        state.isolatedAnchorPlugins.clear();
        teardownNativeSettingsMount();
        for (const id of Array.from(state.pluginInstances.keys())) {
          await disposePlugin(id);
        }
        stopHubEventStream();
        if (win?.__agyHubPluginDisposers instanceof Map) {
          for (const fn of Array.from(win.__agyHubPluginDisposers.values())) {
            try { await fn(); } catch {}
          }
          win.__agyHubPluginDisposers.clear();
        }
        for (const rec of Array.from(state.rightSidebarEntries.values())) {
          unregisterRightSidebarEntryImpl(rec.pluginId, rec.id);
        }
        for (const rec of Array.from(state.settingsPageInjections.values())) {
          unregisterSettingsPageInjectionImpl(rec.pluginId, rec.id);
        }
        closeRightSidebarPanel({ silent: true });
        for (const [k, rec] of Array.from(state.pluginStyles.entries())) {
          state.pluginStyles.delete(k);
          rec.node?.remove?.();
        }
        for (const [invId, inv] of Array.from(state.pendingServiceInvokes.entries())) {
          state.pendingServiceInvokes.delete(invId);
          clearTimeout(inv.timer);
          inv.reject(new Error('Host disposed'));
        }
        if (observerThrottleTimer !== null) {
          clearTimeout(observerThrottleTimer);
          observerThrottleTimer = null;
        }
        observerRafPending = false;
        observerPendingStructural = false;
        observerPendingChat = false;
        observerPendingAnchorCheck = false;
        observerPendingRoots.clear();
        observerPendingRootsOverflowStructural = false;
        observerPendingRootsOverflowChat = false;
        observerPendingRootsOmittedCount = 0;
        observerPendingOverflowStructuralAncestor = null;
        observerPendingOverflowChatAncestor = null;
        if (sharedObserver) {
          try { sharedObserver.disconnect(); } catch {}
          sharedObserver = null;
        }
        if (auxSidebarObserver) {
          try { auxSidebarObserver.disconnect(); } catch {}
          auxSidebarObserver = null;
        }
        if (rightOverlayResizeObserver) {
          try { rightOverlayResizeObserver.disconnect(); } catch {}
          rightOverlayResizeObserver = null;
          rightOverlayObservedEls.clear();
        }
        lastTopbarChromeSignature = null;
        doc?.documentElement?.removeAttribute?.('data-agy-aux-compact');
        doc?.documentElement?.removeAttribute?.('data-agy-shared-dom-signal');
        doc?.documentElement?.style?.removeProperty?.('--agy-aux-strip-pr');
        if (themeObserver) {
          try { themeObserver.disconnect(); } catch {}
          themeObserver = null;
        }
        if (typeof removeMediaListener === 'function') {
          try { removeMediaListener(); } catch {}
          removeMediaListener = null;
        }
        if (occluderResizeObserver) {
          try { occluderResizeObserver.disconnect(); } catch {}
          occluderResizeObserver = null;
          occluderObservedEl = null;
        }
        if (occluderWindowResizeHandler && win?.removeEventListener) {
          try { win.removeEventListener('resize', occluderWindowResizeHandler); } catch {}
          occluderWindowResizeHandler = null;
        }
        if (portalOverlayClaimed) {
          portalOverlayClaimed = false;
          if (!hasExternalDialogOpen() && typeof win?.electronNative?.wcvBrowser?.setPortalOverlayOpen === 'function') {
            try {
              Promise.resolve(win.electronNative.wcvBrowser.setPortalOverlayOpen(false)).catch(() => {});
            } catch {}
          }
        }
        if (browserOccluderEl?.remove) browserOccluderEl.remove();
        browserOccluderEl = null;
        if (doc?.removeEventListener) {
          doc.removeEventListener('click', onCaptureClick, true);
          doc.removeEventListener('keydown', onCaptureKeyDown, true);
          doc.removeEventListener('keydown', onKeyDown);
          doc.removeEventListener('mousedown', onOutsideMouseDown);
          doc.removeEventListener(xworldChannelName, handleCrossWorldRequest);
        }
        closeFieldModal(false);
        closeMarketplaceSourceModal(false);
        if (typeof activeWsPermPromptCleanup === 'function') {
          try { activeWsPermPromptCleanup(); } catch {}
        }
        state.recordingShortcutKey = null;
        if (lightDomStyleEl?.remove) lightDomStyleEl.remove();
        lightDomStyleEl = null;
        if (safeModePillHostEl?.remove) safeModePillHostEl.remove();
        safeModePillHostEl = null;
        safeModePillShadow = null;
        safeModePillBtnEl = null;
        if (hostEl?.remove) hostEl.remove();
        hostEl = null;
        shadow = null;
        rightSidebarRailEl = null;
        rightSidebarPanelEl = null;
        rightSidebarPanelIconEl = null;
        rightSidebarPanelTitleEl = null;
        rightSidebarPanelSettingsBtnEl = null;
        rightSidebarPanelBodyEl = null;
        activeRightSidebarEntryKey = null;
      }
    };

    let hubSseAbortController = null;
    let hubSseReconnectTimer = null;

    function stopHubEventStream() {
      if (hubSseReconnectTimer) {
        clearTimeout(hubSseReconnectTimer);
        hubSseReconnectTimer = null;
      }
      if (hubSseAbortController) {
        try { hubSseAbortController.abort(); } catch {}
        hubSseAbortController = null;
      }
    }

    async function handleHubSseEvent(eventName, payload) {
      if (state.disposed) return;
      if (eventName === 'host.notifyPluginSettingsChanged') {
        api.notifyPluginSettingsChanged(payload.pluginId, payload.values || {}, payload.changedKeys || [], payload.secretState || null);
      } else if (eventName === 'host.syncPluginMeta') {
        api.syncPluginStates(payload.pluginMeta || {});
      } else if (eventName === 'host.openSettingsPanel') {
        void api.openSettings(payload || {});
      } else if (eventName === 'host.openSession') {
        void api.openSession(payload.cascadeId);
      } else if (eventName === 'host.disposePlugin') {
        const pid = String(payload.pluginId || '');
        if (pid && win?.__agyHubPluginDisposers instanceof Map) {
          const disp = win.__agyHubPluginDisposers.get(pid);
          if (typeof disp === 'function') {
            try { await disp(); } catch {}
          }
          win.__agyHubPluginDisposers.delete(pid);
        }
        if (pid) await api.disposePlugin(pid);
      } else if (eventName === 'host.injectPlugin') {
        if (payload?.script) {
          try {
            const fn = new Function(String(payload.script));
            await Promise.resolve(fn());
          } catch {}
        }
      } else if (eventName === 'host.reloadAll') {
        if (win?.__agyHubPluginDisposers instanceof Map) {
          for (const fn of Array.from(win.__agyHubPluginDisposers.values())) {
            try { await fn(); } catch {}
          }
          win.__agyHubPluginDisposers.clear();
        }
        for (const id of Array.from(state.pluginInstances.keys())) {
          await api.disposePlugin(id);
        }
        if (payload?.pluginMeta) {
          api.syncPluginStates(payload.pluginMeta);
        }
        if (Array.isArray(payload?.plugins)) {
          for (const item of payload.plugins) {
            if (!item?.script) continue;
            try {
              const fn = new Function(String(item.script));
              await Promise.resolve(fn());
            } catch {}
          }
        }
      } else if (eventName === 'host.dispose') {
        await api.dispose();
      }
    }

    function startHubEventStream(attempt = 0) {
      if (state.disposed || !state.hubProxyMode || !hasBridgeAvailable() || typeof fetchFn !== 'function') return;
      stopHubEventStream();
      const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      hubSseAbortController = ctrl;
      const url = `http://127.0.0.1:${state.bridgePort}/host/events`;
      void (async () => {
        try {
          const res = await fetchFn(url, {
            method: 'GET',
            headers: {
              'X-AGY-Host-Token': hostToken,
              Accept: 'text/event-stream'
            },
            ...(ctrl ? { signal: ctrl.signal } : {})
          });
          if (!res.ok || !res.body || typeof res.body.getReader !== 'function') {
            throw new Error(`SSE status ${res.status}`);
          }
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          let curEvent = 'message';
          let dataLines = [];
          while (!state.disposed) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop() || '';
            for (const line of lines) {
              if (line === '') {
                if (dataLines.length > 0) {
                  const rawData = dataLines.join('\n');
                  let parsed = {};
                  try { parsed = JSON.parse(rawData); } catch {}
                  await handleHubSseEvent(curEvent, parsed);
                }
                curEvent = 'message';
                dataLines = [];
              } else if (line.startsWith(':')) {
                continue;
              } else if (line.startsWith('event:')) {
                curEvent = line.slice(6).trim() || 'message';
              } else if (line.startsWith('data:')) {
                dataLines.push(line.slice(5).trimStart());
              }
            }
          }
        } catch {
          // reconnect with backoff below
        }
        if (!state.disposed && state.hubProxyMode) {
          const delay = Math.min(10000, 500 * Math.pow(2, Math.min(attempt, 4)));
          hubSseReconnectTimer = setTimeout(() => startHubEventStream(attempt + 1), delay);
        }
      })();
    }

    if (win) {
      win.__AGYDaddyHost = api;
    }

    if (state.hubProxyMode) {
      startHubEventStream(0);
    }

    if (getUnusablePlugins().length > 0 && doc && typeof doc.createElement === 'function') {
      ensureDomShell();
      renderPluginAlertCapsule();
      renderUnits();
    }

    if (doc && typeof doc.createElement === 'function') {
      doc?.documentElement?.setAttribute?.('data-agy-shared-dom-signal', '1');
      ensureSharedObserver();
      evaluateSafeMode();
      if (hasBridgeAvailable() || mergedOpts.enableExternalAgentsPanel === true) {
        ensureDomShell();
        ensureBuiltInExternalAgentsEntry();
      }
    }
    startRuntimeHealthReporting();

    if (isPlainObject(mergedOpts.initialView) && mergedOpts.initialView.open) {
      const iv = mergedOpts.initialView;
      if (typeof iv.diagnosticsExpanded === 'boolean') {
        state.diagnosticsExpanded = iv.diagnosticsExpanded;
      }
      if (isPlainObject(iv.toast) && iv.toast.text) {
        state.manageToast = {
          tone: iv.toast.tone || 'info',
          spinning: false,
          text: String(iv.toast.text)
        };
      }
      const restoreTid = setTimeout(() => {
        hostRetryTimers.delete(restoreTid);
        if (!state.disposed) {
          void openSettings({ tab: iv.tab || 'plugins' });
        }
      }, 0);
      hostRetryTimers.add(restoreTid);
    }
    syncNativeLocale();

    return api;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { createHostRuntime };
  } else {
    createHostRuntime();
  }
})(globalThis);
