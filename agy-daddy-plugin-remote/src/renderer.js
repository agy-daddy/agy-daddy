'use strict';

let disposers = [];

const REMOTE_PANEL_CSS = [
  '.ag-remote-panel { container-type: inline-size; display: flex; flex-direction: column; gap: 10px; min-width: 0; }',
  '.ag-remote-entry-card { display: flex; flex-direction: column; gap: 10px; padding: 12px 14px; }',
  '.ag-remote-entry-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; }',
  '.ag-remote-entry-ident { display: flex; align-items: center; gap: 6px; min-width: 0; flex: 1 1 auto; }',
  '.ag-remote-status-dot { width: 7px; height: 7px; border-radius: 999px; flex-shrink: 0; background: var(--ag-text-primary); }',
  '.ag-remote-status-dot[data-state="loading"] { background: var(--ag-ring-warn, #f59e0b); animation: ag-remote-pulse 1.4s ease-in-out infinite; }',
  '.ag-remote-status-dot[data-state="offline"] { background: var(--ag-text-muted); opacity: 0.55; }',
  '.ag-remote-channel-title { font-size: 13px; font-weight: 600; letter-spacing: -0.01em; color: var(--ag-text-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
  '.ag-remote-channel-title[data-tone="muted"] { color: var(--ag-text-muted); }',
  '.ag-remote-subtag { font-size: 10.5px; font-weight: 500; color: var(--ag-text-muted); white-space: nowrap; flex-shrink: 0; }',
  '.ag-remote-channel-switch { display: flex; flex-wrap: wrap; align-items: center; gap: 3px; padding: 3px; border-radius: 10px; background: var(--ag-bg-segmented); }',
  '.ag-remote-channel-btn { height: 24px; padding: 0 9px; border-radius: 999px; border: none; background: transparent; color: var(--ag-text-secondary); font-family: inherit; font-size: 11px; font-weight: 500; line-height: 1; cursor: pointer; white-space: nowrap; transition: background-color 150ms var(--ag-ease-out), color 150ms var(--ag-ease-out), box-shadow 150ms var(--ag-ease-out); }',
  '.ag-remote-channel-btn:hover { color: var(--ag-text-primary); }',
  '.ag-remote-channel-btn[data-active="true"] { background: var(--ag-bg-segmented-active); color: var(--ag-text-primary); font-weight: 600; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.16); }',
  '.ag-remote-channel-btn:focus-visible { outline: 2px solid var(--ag-focus-ring); outline-offset: 1px; }',
  '.ag-remote-qr-stage { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 14px; padding-top: 2px; }',
  '.ag-qr-box { display: flex; align-items: center; justify-content: center; width: fit-content; padding: 8px; border-radius: 10px; background: #ffffff; border: 1px solid var(--ag-border-card); flex-shrink: 0; }',
  '.ag-qr-box svg { display: block; width: 120px; height: 120px; border-radius: 4px; }',
  '.ag-qr-placeholder { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; width: 138px; height: 138px; box-sizing: border-box; padding: 12px; border-radius: 10px; background: var(--ag-bg-subcard); border: 1px dashed var(--ag-border-card); color: var(--ag-text-muted); font-size: 11px; text-align: center; line-height: 1.45; flex-shrink: 0; }',
  '.ag-qr-placeholder[data-state="loading"] { animation: ag-remote-pulse 1.4s ease-in-out infinite; }',
  '.ag-remote-qr-side { display: flex; flex-direction: column; gap: 8px; min-width: 0; }',
  '.ag-remote-entry-summary { display: flex; flex-direction: column; gap: 4px; min-width: 0; }',
  '.ag-remote-entry-heading { font-size: 12px; font-weight: 600; color: var(--ag-text-primary); line-height: 1.35; }',
  '.ag-remote-host-preview { display: inline-flex; align-items: center; max-width: 100%; padding: 2px 7px; border-radius: 6px; background: var(--ag-bg-subcard); border: 1px solid var(--ag-border-subcard); font-size: 10.5px; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; color: var(--ag-text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; align-self: flex-start; box-sizing: border-box; }',
  '.ag-remote-entry-hint { font-size: 11px; line-height: 1.45; color: var(--ag-text-muted); }',
  '.ag-remote-actions { display: flex; flex-direction: column; gap: 6px; width: 100%; }',
  '.ag-remote-actions .ag-btn { width: 100%; height: 29px; padding: 0 10px; justify-content: center; box-sizing: border-box; }',
  '.ag-remote-btn-icon { display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; opacity: 0.9; }',
  '.ag-remote-callout { display: flex; flex-direction: column; gap: 7px; padding: 9px 11px; border-radius: 10px; background: var(--ag-bg-subcard); border: 1px solid var(--ag-border-subcard); font-size: 11px; line-height: 1.45; color: var(--ag-text-secondary); word-break: break-word; overflow-wrap: anywhere; }',
  '.ag-remote-callout[data-tone="warn"] { background: rgba(245, 158, 11, 0.10); border-color: rgba(245, 158, 11, 0.28); color: var(--ag-text-primary); }',
  '.ag-remote-callout[data-tone="danger"] { background: rgba(239, 68, 68, 0.10); border-color: rgba(239, 68, 68, 0.28); color: var(--ag-text-primary); }',
  '.ag-remote-callout-text { min-width: 0; }',
  '.ag-remote-callout-actions { display: flex; align-items: center; justify-content: flex-end; gap: 6px; flex-wrap: wrap; }',
  '.ag-remote-callout-actions .ag-btn { height: 25px; padding: 0 10px; font-size: 11px; }',
  '.ag-remote-perm-hint { margin-top: 6px; font-size: 11px; line-height: 1.4; color: var(--ag-text-muted); }',
  '.ag-remote-control-card { display: flex; flex-direction: column; gap: 0; padding: 10px 14px; }',
  '.ag-remote-control-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }',
  '.ag-remote-control-label { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }',
  '.ag-remote-section-label { font-size: 11.5px; font-weight: 500; color: var(--ag-text-secondary); white-space: nowrap; }',
  '.ag-remote-mode-switch { display: inline-flex; align-items: center; gap: 2px; padding: 2px; border-radius: 999px; background: var(--ag-bg-segmented); flex-shrink: 0; }',
  '.ag-remote-mode-btn { height: 24px; padding: 0 10px; border-radius: 999px; border: none; background: transparent; color: var(--ag-text-secondary); font-family: inherit; font-size: 11.5px; font-weight: 500; line-height: 1; cursor: pointer; transition: background-color 150ms var(--ag-ease-out), color 150ms var(--ag-ease-out), box-shadow 150ms var(--ag-ease-out); }',
  '.ag-remote-mode-btn:hover { color: var(--ag-text-primary); }',
  '.ag-remote-mode-btn[data-active="true"] { background: var(--ag-bg-segmented-active); color: var(--ag-text-primary); font-weight: 600; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.16); }',
  '.ag-remote-mode-btn:focus-visible { outline: 2px solid var(--ag-focus-ring); outline-offset: 1px; }',
  '.ag-remote-meta-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 9px; padding-top: 9px; border-top: 1px solid var(--ag-border-subcard); }',
  '.ag-remote-meta-pill { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; color: var(--ag-text-muted); white-space: nowrap; }',
  '.ag-remote-meta-right { margin-left: auto; display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; }',
  '.ag-remote-sessions-list { display: flex; flex-direction: column; gap: 5px; margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--ag-border-subcard); }',
  '.ag-remote-session-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 11px; color: var(--ag-text-secondary); }',
  '.ag-remote-session-info { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
  '.ag-remote-revoke-btn { height: 22px; padding: 0 8px; border-radius: 6px; border: 1px solid var(--ag-border-card); background: var(--ag-bg-subcard); color: var(--ag-text-primary); font-family: inherit; font-size: 10.5px; cursor: pointer; flex-shrink: 0; transition: background-color 150ms var(--ag-ease-out), border-color 150ms var(--ag-ease-out); }',
  '.ag-remote-revoke-btn:hover { background: var(--ag-bg-control-hover); border-color: var(--ag-accent-border); }',
  '.ag-remote-revoke-btn:focus-visible { outline: 2px solid var(--ag-focus-ring); outline-offset: 1px; }',
  '@container (max-width: 339px) { .ag-remote-qr-stage { grid-template-columns: minmax(0, 1fr); justify-items: center; gap: 10px; } .ag-qr-box svg { width: 132px; height: 132px; } .ag-remote-qr-side { width: 100%; align-items: center; text-align: center; } .ag-remote-host-preview { align-self: center; } .ag-remote-actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); } .ag-remote-meta-right { margin-left: 0; } }',
  '@container (max-width: 380px) { .ag-remote-qr-stage { grid-template-columns: minmax(0, 1fr); justify-items: center; gap: 10px; } .ag-qr-box svg { width: 132px; height: 132px; } .ag-remote-qr-side { width: 100%; align-items: center; text-align: center; } .ag-remote-host-preview { align-self: center; } .ag-remote-actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); } .ag-remote-meta-right { margin-left: 0; } }',
  '@container (max-width: 249px) { .ag-remote-actions { grid-template-columns: minmax(0, 1fr); } }',
  ':host([data-agy-compact-viewport="true"]) .ag-remote-channel-btn, :host([data-agy-short-viewport="true"]) .ag-remote-channel-btn, :host([data-agy-compact-viewport="true"]) .ag-remote-mode-btn, :host([data-agy-short-viewport="true"]) .ag-remote-mode-btn { min-height: 32px; height: auto; padding: 6px 10px; }',
  ':host([data-agy-compact-viewport="true"]) .ag-remote-actions .ag-btn, :host([data-agy-short-viewport="true"]) .ag-remote-actions .ag-btn, :host([data-agy-compact-viewport="true"]) .ag-remote-callout-actions .ag-btn, :host([data-agy-short-viewport="true"]) .ag-remote-callout-actions .ag-btn, :host([data-agy-compact-viewport="true"]) .ag-remote-revoke-btn, :host([data-agy-short-viewport="true"]) .ag-remote-revoke-btn { min-height: 32px; height: auto; }',
  '@keyframes ag-remote-pulse { 0%, 100% { opacity: 0.5; } 50% { opacity: 1; } }',
  '@media (prefers-reduced-motion: reduce) { .ag-remote-status-dot, .ag-qr-placeholder { animation: none; } .ag-remote-channel-btn, .ag-remote-mode-btn, .ag-remote-revoke-btn { transition: none; } }'
].join('\n');

const REMOTE_CONFIRM_OVERLAY_CSS = [
  '.ag-remote-confirm-overlay { position: fixed; right: 18px; bottom: 18px; z-index: 2147483000; display: flex; flex-direction: column; gap: 8px; width: 320px; max-width: calc(100vw - 32px); max-height: calc(100vh - 36px); overflow-y: auto; box-sizing: border-box; pointer-events: auto; }',
  '.ag-remote-confirm-card { flex-shrink: 0; box-sizing: border-box; pointer-events: auto; display: flex; flex-direction: column; gap: 8px; padding: 12px 14px; border-radius: 12px; background: var(--ag-bg-card, #18181b); border: 1px solid rgba(167, 139, 250, 0.45); box-shadow: 0 12px 32px rgba(0, 0, 0, 0.42); color: var(--ag-text-primary, #f4f4f5); font-family: inherit; }',
  '.ag-remote-confirm-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }',
  '.ag-remote-confirm-title { font-size: 12.5px; font-weight: 600; color: var(--ag-custom-token-accent, #a78bfa); }',
  '.ag-remote-confirm-ttl { font-size: 11px; color: var(--ag-text-muted, #a1a1aa); font-variant-numeric: tabular-nums; }',
  '.ag-remote-confirm-meta { font-size: 11px; color: var(--ag-text-secondary, #d4d4d8); word-break: break-all; }',
  '.ag-remote-confirm-target { font-size: 11px; line-height: 1.35; padding: 5px 8px; border-radius: 6px; background: var(--ag-bg-subcard, rgba(255, 255, 255, 0.04)); border: 1px solid var(--ag-border-card, rgba(255, 255, 255, 0.08)); color: var(--ag-text-primary, #f4f4f5); word-break: break-all; }',
  '.ag-remote-confirm-code-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 7px 10px; border-radius: 8px; background: rgba(167, 139, 250, 0.12); border: 1px solid rgba(167, 139, 250, 0.28); }',
  '.ag-remote-confirm-code-label { font-size: 11px; color: var(--ag-text-secondary, #d4d4d8); }',
  '.ag-remote-confirm-code { font-size: 18px; font-weight: 700; letter-spacing: 0.18em; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; color: var(--ag-custom-token-accent, #a78bfa); }',
  '.ag-remote-confirm-actions { display: flex; align-items: center; justify-content: flex-end; gap: 6px; }',
  '.ag-remote-confirm-btn { height: 28px; padding: 0 11px; border-radius: 7px; border: 1px solid var(--ag-border-card, rgba(255, 255, 255, 0.12)); background: var(--ag-bg-subcard, rgba(255, 255, 255, 0.06)); color: var(--ag-text-primary, #f4f4f5); font-family: inherit; font-size: 11.5px; font-weight: 500; cursor: pointer; transition: background-color 140ms var(--ag-ease-out), border-color 140ms var(--ag-ease-out), opacity 140ms var(--ag-ease-out); }',
  '.ag-remote-confirm-btn:hover:not(:disabled) { background: var(--ag-bg-control-hover, rgba(255, 255, 255, 0.13)); }',
  '.ag-remote-confirm-btn:focus-visible { outline: 2px solid var(--ag-focus-ring, rgba(228, 228, 231, 0.45)); outline-offset: 1px; }',
  '.ag-remote-confirm-btn-primary { background: var(--ag-custom-token-accent, #a78bfa); border-color: var(--ag-custom-token-accent, #a78bfa); color: #111115; font-weight: 600; }',
  '.ag-remote-confirm-btn-primary:hover:not(:disabled) { opacity: 0.92; background: var(--ag-custom-token-accent, #a78bfa); }',
  ':host([data-agy-compact-viewport="true"]) .ag-remote-confirm-overlay { left: 8px; right: 8px; width: auto; max-width: calc(100vw - 16px); bottom: var(--ag-safe-bottom, 36px); max-height: calc(100vh - 16px - var(--ag-safe-bottom, 36px)); }',
  ':host([data-agy-short-viewport="true"]) .ag-remote-confirm-overlay { bottom: var(--ag-safe-bottom, 36px); max-height: calc(100vh - 16px - var(--ag-safe-bottom, 36px)); }',
  ':host([data-agy-compact-viewport="true"]) .ag-remote-confirm-btn, :host([data-agy-short-viewport="true"]) .ag-remote-confirm-btn { min-height: 32px; height: auto; }',
  '@media (prefers-reduced-motion: reduce) { .ag-remote-confirm-btn { transition: none; } }'
].join('\n');

const CHANNEL_PRIORITY = ['cloudflare', 'tailscale', 'lan', 'bonjour', 'loopback'];

const CHANNEL_LABELS = Object.freeze({
  loopback: '本地',
  lan: '局域网',
  bonjour: '局域网',
  tailscale: 'Tailscale',
  cloudflare: 'Cloudflare',
  offline: '离线'
});

function stripUrlToken(rawUrl) {
  const text = String(rawUrl || '').trim();
  if (!text) return '';
  const hashIdx = text.indexOf('#');
  const beforeHash = hashIdx >= 0 ? text.slice(0, hashIdx) : text;
  const hashPart = hashIdx >= 0 ? text.slice(hashIdx) : '';
  const qIdx = beforeHash.indexOf('?');
  const baseRaw = (qIdx < 0 ? beforeHash : beforeHash.slice(0, qIdx)).replace(/\/+$/, '');
  const base = baseRaw.replace(/^[a-z]+:\/\/[^/?#]+/i, (m) => m.toLowerCase());
  if (qIdx < 0) return base + hashPart;
  const kept = beforeHash
    .slice(qIdx + 1)
    .split('&')
    .filter((pair) => pair && !/^(?:t|token)=/i.test(pair));
  return kept.length > 0 ? `${base}?${kept.join('&')}${hashPart}` : `${base}${hashPart}`;
}

function resolvePrimaryChannelKey(status, pairing) {
  const explicit = pairing?.primaryChannel || status?.primaryChannel;
  if (explicit && Object.prototype.hasOwnProperty.call(CHANNEL_LABELS, explicit)) {
    return explicit;
  }
  const channels = status?.channels || {};
  for (const key of CHANNEL_PRIORITY) {
    if (channels[key]) return key;
  }
  return 'offline';
}

function formatPrimaryChannelLabel(status, pairing) {
  const key = resolvePrimaryChannelKey(status, pairing);
  return CHANNEL_LABELS[key] || '本地';
}

function collectAvailableChannels(urlMap) {
  if (!urlMap || typeof urlMap !== 'object') return [];
  return CHANNEL_PRIORITY.filter((key) => typeof urlMap[key] === 'string' && urlMap[key].trim().length > 0);
}

function resolveSelectedChannel(preferred, availableKeys = [], fallbackKey = 'offline') {
  if (preferred && availableKeys.includes(preferred)) return preferred;
  if (fallbackKey && availableKeys.includes(fallbackKey)) return fallbackKey;
  if (availableKeys.length > 0) return availableKeys[0];
  return fallbackKey || 'offline';
}

function formatChannelOptionLabel(channelKey, availableKeys = []) {
  if (channelKey === 'bonjour') {
    return availableKeys.includes('lan') ? 'Bonjour' : '局域网';
  }
  if (channelKey === 'lan') {
    return availableKeys.includes('bonjour') ? '局域网 IP' : '局域网';
  }
  return CHANNEL_LABELS[channelKey] || '本地';
}

function formatCleanChannelPreview(rawUrl) {
  const str = String(rawUrl || '').trim();
  if (!str) return '';
  try {
    const u = new URL(str);
    const pathname = u.pathname === '/' ? '' : u.pathname;
    return `${u.origin}${pathname}`;
  } catch {
    return str.split(/[?#]/)[0].replace(/\/+$/, '');
  }
}

function formatCompactHostLabel(rawUrl) {
  const clean = formatCleanChannelPreview(rawUrl);
  if (!clean) return '';
  return clean.replace(/^https?:\/\//i, '');
}

function mountSafeQrSvg(containerEl, rawSvg, docRef) {
  if (!containerEl || typeof rawSvg !== 'string') return;
  const trimmed = rawSvg.trim();
  if (!trimmed || !/^<svg\b[\s\S]*<\/svg>$/i.test(trimmed)) return;
  const allowedTags = new Set(['svg', 'g', 'rect', 'path', 'circle', 'title']);
  const allowedAttrs = new Set([
    'xmlns', 'viewbox', 'width', 'height', 'shape-rendering', 'role', 'aria-label', 'aria-hidden',
    'fill', 'stroke', 'stroke-width', 'x', 'y', 'rx', 'ry', 'd', 'cx', 'cy', 'r', 'transform', 'class', 'id'
  ]);
  const ParserCtor = docRef?.defaultView?.DOMParser || (typeof globalThis.DOMParser === 'function' ? globalThis.DOMParser : null);
  if (typeof ParserCtor === 'function') {
    let parsed;
    try {
      parsed = new ParserCtor().parseFromString(trimmed, 'image/svg+xml');
    } catch {
      return;
    }
    if (!parsed || !parsed.documentElement || parsed.getElementsByTagName('parsererror').length > 0) return;
    if (String(parsed.documentElement.localName || '').toLowerCase() !== 'svg') return;
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const buildNode = (srcNode) => {
      const tag = String(srcNode.localName || srcNode.tagName || '').toLowerCase();
      if (!allowedTags.has(tag)) return null;
      const out = typeof docRef?.createElementNS === 'function'
        ? docRef.createElementNS(SVG_NS, tag)
        : docRef.createElement(tag);
      for (const attr of Array.from(srcNode.attributes || [])) {
        const nameLower = String(attr.name || '').toLowerCase();
        if (nameLower.startsWith('on') || nameLower === 'style' || nameLower.endsWith('href')) return null;
        if (!allowedAttrs.has(nameLower)) continue;
        if (nameLower === 'xmlns' && typeof docRef?.createElementNS === 'function') continue;
        out.setAttribute(attr.name, attr.value);
      }
      for (const ch of Array.from(srcNode.childNodes || [])) {
        if (ch.nodeType === 1) {
          const built = buildNode(ch);
          if (!built) return null;
          out.appendChild(built);
        }
      }
      return out;
    };
    const svgEl = buildNode(parsed.documentElement);
    if (!svgEl) return;
    containerEl.textContent = '';
    containerEl.appendChild(svgEl);
    return;
  }
  // 无 DOMParser 的 Node 单测兜底：严格校验为纯 QR SVG 后再写入
  if (/<(?:script|foreignObject|iframe|object|embed|link|style|a|animate|set)\b/i.test(trimmed)) return;
  if (/\bon[a-z]+\s*=|javascript\s*:|href\s*=|style\s*=/i.test(trimmed)) return;
  containerEl.innerHTML = trimmed;
}

function buildExternalLinkIconSvg() {
  return '<svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    + '<path d="M5.5 2.5H3a1.2 1.2 0 0 0-1.2 1.2V11A1.2 1.2 0 0 0 3 12.2h7.3a1.2 1.2 0 0 0 1.2-1.2V8.5"/>'
    + '<path d="M8.5 1.8h3.7v3.7"/>'
    + '<path d="M6.2 7.8 12.2 1.8"/>'
    + '</svg>';
}

function buildCopyIconSvg() {
  return '<svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    + '<rect x="4.8" y="4.8" width="7" height="7.4" rx="1.4"/>'
    + '<path d="M9.2 4.8V3.2A1.4 1.4 0 0 0 7.8 1.8H3.2A1.4 1.4 0 0 0 1.8 3.2v4.6a1.4 1.4 0 0 0 1.4 1.4h1.6"/>'
    + '</svg>';
}

function resolveRemoteCallout(pcWebRunning, pcWeb, status) {
  const cfState = pcWebRunning ? pcWeb?.cloudflareState : null;
  if (cfState && typeof cfState === 'object') {
    if (cfState.mode === 'web_disabled') {
      return {
        tone: 'warn',
        text: '远程 Cloudflare 隧道已在线；如需桌面端公网访问 PC Web，请同步远程通道或开启 PC Web 的 Cloudflare 开关。',
        fromPcWeb: true,
        kind: 'cloudflare'
      };
    }
    if (cfState.mode === 'remote_pending') {
      return {
        tone: 'warn',
        text: 'Cloudflare 隧道连接中...',
        fromPcWeb: true,
        kind: 'cloudflare'
      };
    }
    if (cfState.mode === 'remote_error') {
      const codeSuffix = cfState.reasonCode && cfState.reasonCode !== 'CLOUDFLARED_NOT_INSTALLED'
        ? `（${cfState.reasonCode}）`
        : '';
      return {
        tone: 'danger',
        text: `请检查远程访问中的 cloudflared 安装状态或隧道配置${codeSuffix}`,
        fromPcWeb: true,
        kind: 'cloudflare'
      };
    }
    if (cfState.mode === 'remote_tunnel_off') {
      return {
        tone: 'muted',
        text: '远程访问尚未开启 Cloudflare 隧道，请前往设置开启 Cloudflare Tunnel 后即可自动共用。',
        fromPcWeb: true,
        kind: 'cloudflare'
      };
    }
  }
  if (status?.channels?.cloudflare && (status?.tunnelConfigError || status?.tunnelState?.error)) {
    const errText = String(status.tunnelConfigError || status.tunnelState?.error || '').trim();
    if (errText) {
      return {
        tone: 'danger',
        text: `Cloudflare 隧道异常：${errText}`,
        fromPcWeb: false,
        kind: 'tunnel-error'
      };
    }
  }
  return null;
}

function channelKeysSignature(urlMap) {
  return collectAvailableChannels(urlMap).join(',');
}

function enabledChannelsSignature(channels) {
  if (!channels || typeof channels !== 'object') return '';
  return CHANNEL_PRIORITY.filter((key) => Boolean(channels[key])).join(',');
}

function buildChannelSwitchEl(docRef, opts) {
  const {
    availableKeys,
    activeKey,
    urlMap,
    switchAttr,
    extraSwitchAttr,
    optionAttr,
    extraOptionAttr,
    ariaLabel,
    onSelect
  } = opts;
  const wrap = buildEl(docRef, 'div', 'ag-remote-channel-switch');
  wrap.setAttribute('role', 'radiogroup');
  wrap.setAttribute('aria-label', ariaLabel);
  wrap.setAttribute(switchAttr, 'true');
  if (extraSwitchAttr) wrap.setAttribute(extraSwitchAttr, 'true');
  for (const chKey of availableKeys) {
    const isActive = chKey === activeKey;
    const btn = buildEl(
      docRef,
      'button',
      'ag-remote-channel-btn',
      formatChannelOptionLabel(chKey, availableKeys)
    );
    btn.type = 'button';
    btn.setAttribute('role', 'radio');
    btn.setAttribute(optionAttr, chKey);
    if (extraOptionAttr) btn.setAttribute(extraOptionAttr, chKey);
    btn.setAttribute('data-active', isActive ? 'true' : 'false');
    btn.setAttribute('aria-checked', isActive ? 'true' : 'false');
    btn.addEventListener('click', () => onSelect(chKey));
    wrap.appendChild(btn);
  }
  return wrap;
}

function formatChannelSummary(status) {
  if (!status || !status.channels) return '本地';
  const active = [];
  if (status.channels.loopback) active.push('本地');
  if (status.channels.lan || status.channels.bonjour) active.push('局域网');
  if (status.channels.tailscale) active.push('Tailscale');
  if (status.channels.cloudflare) active.push('Cloudflare');
  const writeTag = status.allowRemoteWrite ? '可写' : '只读';
  const portTag = status.port ? `:${status.port}` : '';
  return `${active.join('+') || '离线'}${portTag} (${writeTag})`;
}

function buildRemoteIconSvg() {
  return '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">'
    + '<rect x="3.5" y="1.5" width="7" height="11" rx="1.6" fill="none" stroke="var(--ag-custom-token-accent, currentColor)" stroke-width="1.4"/>'
    + '<circle cx="7" cy="10.2" r="0.8" fill="var(--ag-custom-token-accent, currentColor)"/>'
    + '</svg>';
}

function buildEl(docRef, tag, cls, text) {
  const el = docRef.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}

function resolvePermissionLevel(status) {
  const raw = String(status?.permissionLevel || '').trim().toUpperCase();
  if (raw === 'L0' || raw === 'L1' || raw === 'L2') return raw;
  return status?.allowRemoteWrite ? 'L1' : 'L0';
}

const PERMISSION_BADGE_LABELS = Object.freeze({
  L0: 'L0 只读',
  L1: 'L1 对话',
  L2: 'L2 工作区'
});

function mergeSettingsIntoStatus(values = {}, prev = null) {
  const base = prev && typeof prev === 'object' ? prev : {
    running: false,
    port: null,
    url: '',
    permissionLevel: 'L0',
    allowRemoteWrite: false,
    channels: { loopback: true, lan: false, tailscale: false, bonjour: false, cloudflare: false },
    tunnelMode: 'quick',
    tunnelHostname: ''
  };
  const nextChannels = { ...(base.channels || {}) };
  for (const chKey of ['loopback', 'lan', 'tailscale', 'bonjour', 'cloudflare']) {
    if (typeof values[chKey] === 'boolean') nextChannels[chKey] = values[chKey];
  }
  const hasPerm = typeof values.permissionLevel === 'string' && ['L0', 'L1', 'L2'].includes(values.permissionLevel.trim().toUpperCase());
  const nextPerm = hasPerm
    ? values.permissionLevel.trim().toUpperCase()
    : (typeof values.allowRemoteWrite === 'boolean'
      ? (values.allowRemoteWrite ? (base.permissionLevel === 'L2' ? 'L2' : 'L1') : 'L0')
      : resolvePermissionLevel(base));
  const nextWrite = nextPerm !== 'L0';
  return {
    ...base,
    primaryChannel: undefined,
    permissionLevel: nextPerm,
    allowRemoteWrite: nextWrite,
    channels: nextChannels,
    tunnelMode: values.tunnelMode === 'named' || values.tunnelMode === 'quick' ? values.tunnelMode : (base.tunnelMode || 'quick'),
    tunnelHostname: typeof values.tunnelHostname === 'string' ? values.tunnelHostname : (base.tunnelHostname || '')
  };
}

async function mount(ctx) {
  let latestStatus = mergeSettingsIntoStatus(ctx.settings.get() || {}, null);
  let latestPairing = null;
  let initialLoading = true;
  let panelNode = null;
  let confirmOverlayNode = null;
  let popover = null;
  let copyHintTimer = null;
  let entryOpenHintTimer = null;
  let selectedChannel = '';
  let refreshSeq = 0;
  let syncingPcWeb = false;
  let enablingChannel = '';

  const stopStyles = ctx.styles.inject(REMOTE_PANEL_CSS, {
    scope: 'shadow',
    id: 'remote-panel-styles'
  });
  const stopOverlayStyles = ctx.styles.inject(REMOTE_CONFIRM_OVERLAY_CSS, {
    scope: 'document',
    id: 'remote-confirm-overlay-styles'
  });

  function buildConfirmCard(docRef, item) {
    const card = buildEl(docRef, 'div', 'ag-remote-confirm-card');
    card.setAttribute('data-remote-confirm-id', String(item.id || ''));

    const head = buildEl(docRef, 'div', 'ag-remote-confirm-head');
    head.appendChild(buildEl(docRef, 'span', 'ag-remote-confirm-title', '公网写操作确认'));
    const remainSec = Math.max(0, Math.ceil((Number(item.expiresAt || 0) - Date.now()) / 1000));
    head.appendChild(buildEl(docRef, 'span', 'ag-remote-confirm-ttl', `${remainSec}s`));
    card.appendChild(head);

    card.appendChild(buildEl(docRef, 'div', 'ag-remote-confirm-meta', `${item.action || ''} · ${item.channel || 'cloudflare'}`));
    if (item.targetSummary) {
      const targetEl = buildEl(docRef, 'div', 'ag-remote-confirm-target', String(item.targetSummary));
      targetEl.setAttribute('data-remote-confirm-target', String(item.targetSummary));
      card.appendChild(targetEl);
    }

    const codeRow = buildEl(docRef, 'div', 'ag-remote-confirm-code-row');
    codeRow.appendChild(buildEl(docRef, 'span', 'ag-remote-confirm-code-label', '一次性确认码'));
    const codeEl = buildEl(docRef, 'span', 'ag-remote-confirm-code', String(item.code || '------'));
    codeEl.setAttribute('data-remote-confirm-code', String(item.code || ''));
    codeRow.appendChild(codeEl);
    card.appendChild(codeRow);

    const actions = buildEl(docRef, 'div', 'ag-remote-confirm-actions');
    const denyBtn = buildEl(docRef, 'button', 'ag-remote-confirm-btn', '拒绝');
    denyBtn.type = 'button';
    denyBtn.setAttribute('data-remote-confirm-deny', String(item.id || ''));
    denyBtn.addEventListener('click', () => {
      denyBtn.disabled = true;
      allowBtn.disabled = true;
      void ctx.bridge.post('/confirm-decision', { id: item.id, decision: 'deny' })
        .then(() => refreshStatus(false))
        .catch(() => {});
    });

    const allowBtn = buildEl(docRef, 'button', 'ag-remote-confirm-btn ag-remote-confirm-btn-primary', '允许');
    allowBtn.type = 'button';
    allowBtn.setAttribute('data-remote-confirm-allow', String(item.id || ''));
    allowBtn.addEventListener('click', () => {
      denyBtn.disabled = true;
      allowBtn.disabled = true;
      void ctx.bridge.post('/confirm-decision', { id: item.id, decision: 'approve' })
        .then(() => refreshStatus(false))
        .catch(() => {});
    });

    actions.appendChild(denyBtn);
    actions.appendChild(allowBtn);
    card.appendChild(actions);
    return card;
  }

  function renderConfirmOverlay() {
    const docRef = ctx.document || globalThis.document;
    const bodyRef = docRef?.body;
    const pending = Array.isArray(latestStatus?.pendingConfirmations)
      ? latestStatus.pendingConfirmations.filter((item) => item && item.status === 'pending' && Number(item.expiresAt || 0) > Date.now())
      : [];
    if (!docRef?.createElement || !bodyRef?.appendChild) return;

    if (pending.length === 0) {
      if (confirmOverlayNode) {
        try { confirmOverlayNode.remove?.(); } catch {}
        try { bodyRef.removeChild?.(confirmOverlayNode); } catch {}
        confirmOverlayNode = null;
      }
      return;
    }

    if (!confirmOverlayNode) {
      confirmOverlayNode = buildEl(docRef, 'div', 'ag-remote-confirm-overlay');
      confirmOverlayNode.setAttribute('data-remote-confirm-overlay', 'true');
      bodyRef.appendChild(confirmOverlayNode);
    }
    confirmOverlayNode.textContent = '';
    for (const item of pending) {
      confirmOverlayNode.appendChild(buildConfirmCard(docRef, item));
    }
  }

  async function refreshStatus(withPairing = false) {
    const seq = ++refreshSeq;
    try {
      const [st, pair] = await Promise.all([
        ctx.bridge.post('/status', {}),
        withPairing ? ctx.bridge.post('/pairing', {}).catch(() => null) : Promise.resolve(latestPairing)
      ]);
      if (seq !== refreshSeq) return st || latestStatus;
      initialLoading = false;
      if (st) latestStatus = st;
      if (pair) latestPairing = pair;
      renderUnit();
      renderPanel();
      renderConfirmOverlay();
      return st;
    } catch {
      if (seq === refreshSeq) initialLoading = false;
      return null;
    }
  }

  function setRemoteWrite(nextWrite) {
    const wantWrite = Boolean(nextWrite);
    const curPerm = resolvePermissionLevel(latestStatus);
    if (Boolean(latestStatus?.allowRemoteWrite) === wantWrite) return;
    const nextPerm = wantWrite ? (curPerm === 'L2' ? 'L2' : 'L1') : 'L0';
    void ctx.settings.update({ allowRemoteWrite: wantWrite, permissionLevel: nextPerm })
      .then(() => refreshStatus(true))
      .catch(() => {});
  }

  function renderPanel() {
    if (!panelNode) return;
    const docRef = panelNode.ownerDocument || globalThis.document;
    const primaryKey = resolvePrimaryChannelKey(latestStatus, latestPairing);
    const primaryLabel = formatPrimaryChannelLabel(latestStatus, latestPairing);
    const permLevel = resolvePermissionLevel(latestStatus);
    const isWritable = permLevel !== 'L0' || Boolean(latestStatus?.allowRemoteWrite);
    const statusPcWeb = latestStatus?.pcWeb || null;
    const pairingPcWeb = latestPairing?.pcWeb || null;
    const hasStatusPcWebUrls = Boolean(statusPcWeb?.urls && typeof statusPcWeb.urls === 'object' && Object.keys(statusPcWeb.urls).length > 0);
    const isPairingPcWebFresh = Boolean(
      pairingPcWeb &&
      (!statusPcWeb || (
        Boolean(pairingPcWeb.running) === Boolean(statusPcWeb.running) &&
        String(pairingPcWeb.primaryChannel || '') === String(statusPcWeb.primaryChannel || '') &&
        String(pairingPcWeb.url || '') === String(statusPcWeb.url || '') &&
        (!hasStatusPcWebUrls || channelKeysSignature(pairingPcWeb.urls) === channelKeysSignature(statusPcWeb.urls))
      ))
    );
    const pcWeb = isPairingPcWebFresh ? pairingPcWeb : (statusPcWeb || pairingPcWeb);
    const pcWebRunning = Boolean(pcWeb?.running);
    const pcWebFallbackUrl = pcWebRunning ? String(pcWeb.pairingUrl || pcWeb.url || '') : '';
    const pcWebPrimaryChannel = pcWeb?.primaryChannel && Object.prototype.hasOwnProperty.call(CHANNEL_LABELS, pcWeb.primaryChannel)
      ? pcWeb.primaryChannel
      : (pcWebRunning && pcWebFallbackUrl ? 'loopback' : 'offline');

    // 统一入口可用通道与当前选中通道（桌面端自动跳转 PC Web，手机端自动展示移动 PWA）
    const statusOriginChanged = Boolean(
      latestStatus?.primaryUrl &&
      latestPairing?.primaryUrl &&
      stripUrlToken(latestStatus.primaryUrl) !== stripUrlToken(latestPairing.primaryUrl)
    );
    const fallbackEntryUrl = statusOriginChanged
      ? latestStatus.primaryUrl
      : (latestPairing?.primaryUrl || latestStatus?.primaryUrl || (primaryKey !== 'offline' ? latestStatus?.url : '') || '');
    const entryUrlMap = {};
    if (latestPairing?.urls && typeof latestPairing.urls === 'object') {
      for (const chKey of CHANNEL_PRIORITY) {
        if (typeof latestPairing.urls[chKey] === 'string' && latestPairing.urls[chKey].trim()) {
          entryUrlMap[chKey] = latestPairing.urls[chKey].trim();
        }
      }
    }
    if (primaryKey !== 'offline' && fallbackEntryUrl && (!entryUrlMap[primaryKey] || statusOriginChanged)) {
      entryUrlMap[primaryKey] = fallbackEntryUrl;
    }
    const availableChannels = collectAvailableChannels(entryUrlMap);
    if (selectedChannel && !availableChannels.includes(selectedChannel)) {
      selectedChannel = '';
    }
    const activeChannel = resolveSelectedChannel(selectedChannel, availableChannels, primaryKey);
    const activeEntryUrl = activeChannel === 'offline' ? '' : (entryUrlMap[activeChannel] || fallbackEntryUrl);
    const activeQrSvg = latestPairing?.qrSvgs?.[activeChannel]
      || (activeChannel === primaryKey ? (latestPairing?.qrSvg || '') : '');

    const activeChannelDisplayLabel = activeChannel && activeChannel !== 'offline'
      ? formatChannelOptionLabel(activeChannel, availableChannels)
      : primaryLabel;
    const hasExplicitPcWebChannels = Boolean(
      pcWeb?.channels && typeof pcWeb.channels === 'object' && Object.keys(pcWeb.channels).length > 0
    );
    const activeNonLoopbackChannel = activeChannel && activeChannel !== 'loopback' && activeChannel !== 'offline'
      ? activeChannel
      : '';
    const pcWebSupportsActiveChannel = !activeNonLoopbackChannel
      ? pcWebRunning
      : (hasExplicitPcWebChannels
        ? pcWeb.channels[activeNonLoopbackChannel] === true
        : Boolean(pcWeb?.urls?.[activeNonLoopbackChannel] || pcWeb?.authUrls?.[activeNonLoopbackChannel]));
    const needsChannelSync = Boolean(
      pcWebRunning &&
      activeNonLoopbackChannel &&
      !pcWebSupportsActiveChannel
    );

    if (!docRef?.createElement) {
      if (!latestStatus) {
        panelNode.textContent = '正在等待远程访问状态...';
        return;
      }
      const pinEnabled = Boolean(latestStatus?.pinEnabled);
      panelNode.textContent = [
        `通道: ${primaryLabel}`,
        `权限: ${PERMISSION_BADGE_LABELS[permLevel] || permLevel}`,
        `PIN 验证: ${pinEnabled ? '已启用' : '未启用'}`,
        `PC Web: ${pcWebRunning ? '就绪' : '未启动'}`
      ].join('\n');
      return;
    }

    panelNode.textContent = '';

    const root = buildEl(docRef, 'div', 'ag-remote-panel');

    if (!latestStatus) {
      const emptyCard = buildEl(docRef, 'div', 'settings-card-box ag-remote-entry-card');
      const emptyHead = buildEl(docRef, 'div', 'ag-remote-entry-head');
      const emptyIdent = buildEl(docRef, 'div', 'ag-remote-entry-ident');
      const emptyDot = buildEl(docRef, 'span', 'ag-remote-status-dot');
      emptyDot.setAttribute('data-state', 'loading');
      emptyIdent.appendChild(emptyDot);
      const emptyCh = buildEl(docRef, 'span', 'ag-remote-channel-title', '离线');
      emptyCh.setAttribute('data-remote-primary-channel', 'offline');
      emptyCh.setAttribute('data-tone', 'muted');
      emptyIdent.appendChild(emptyCh);
      emptyHead.appendChild(emptyIdent);
      emptyCard.appendChild(emptyHead);
      emptyCard.appendChild(buildEl(docRef, 'div', 'ag-muted', '正在等待远程访问状态...'));
      root.appendChild(emptyCard);
      panelNode.appendChild(root);
      return;
    }

    // Zone 1 & 2: 统一访问入口主卡片（单通道徽章 + 通道切换 + 扫码/快捷操作 + 条件化提醒）
    const entryCard = buildEl(docRef, 'div', 'settings-card-box ag-remote-entry-card');
    entryCard.setAttribute('data-remote-entry-card', 'true');
    entryCard.setAttribute('data-remote-mobile-card', 'true');

    const entryHead = buildEl(docRef, 'div', 'ag-remote-entry-head');
    const entryIdent = buildEl(docRef, 'div', 'ag-remote-entry-ident');

    const isOnlineChannel = Boolean(latestStatus.running) && (activeChannel || primaryKey) !== 'offline';
    const dotState = initialLoading && !latestStatus.running
      ? 'loading'
      : (isOnlineChannel ? 'online' : 'offline');
    const statusDot = buildEl(docRef, 'span', 'ag-remote-status-dot');
    statusDot.setAttribute('data-state', dotState);
    entryIdent.appendChild(statusDot);

    const channelTitle = buildEl(docRef, 'span', 'ag-remote-channel-title', activeChannelDisplayLabel);
    channelTitle.setAttribute('data-remote-primary-channel', activeChannel || primaryKey);
    if (activeChannel && activeChannel !== 'offline') {
      channelTitle.setAttribute('data-remote-entry-channel', activeChannel);
      channelTitle.setAttribute('data-remote-mobile-channel', activeChannel);
    } else {
      channelTitle.setAttribute('data-tone', 'muted');
    }
    entryIdent.appendChild(channelTitle);

    const subtagText = activeChannel === 'cloudflare'
      ? (latestStatus.tunnelMode === 'named' ? '固定域名' : '临时隧道')
      : (latestStatus.running && latestStatus.port ? `:${latestStatus.port}` : '');
    if (subtagText) {
      entryIdent.appendChild(buildEl(docRef, 'span', 'ag-remote-subtag', subtagText));
    }
    entryHead.appendChild(entryIdent);

    const pcWebStatusChip = buildEl(docRef, 'span', 'ag-chip', pcWebRunning ? 'PC + 手机' : '仅手机端');
    pcWebStatusChip.setAttribute('data-remote-pcweb-status', pcWebRunning ? 'running' : 'offline');
    if (!pcWebRunning) {
      pcWebStatusChip.setAttribute('data-tone', 'muted');
    }
    entryHead.appendChild(pcWebStatusChip);
    entryCard.appendChild(entryHead);

    if (availableChannels.length > 1) {
      entryCard.appendChild(buildChannelSwitchEl(docRef, {
        availableKeys: availableChannels,
        activeKey: activeChannel,
        urlMap: entryUrlMap,
        switchAttr: 'data-remote-channel-switch',
        extraSwitchAttr: 'data-remote-mobile-channel-switch',
        optionAttr: 'data-remote-channel-option',
        extraOptionAttr: 'data-remote-mobile-channel-option',
        ariaLabel: '统一入口通道切换',
        onSelect(chKey) {
          selectedChannel = chKey;
          renderPanel();
        }
      }));
    }

    const qrStage = buildEl(docRef, 'div', 'ag-remote-qr-stage');

    if (activeQrSvg) {
      const qrBox = buildEl(docRef, 'div', 'ag-qr-box');
      qrBox.setAttribute('data-remote-entry-qr', 'true');
      qrBox.setAttribute('data-remote-mobile-qr', 'true');
      mountSafeQrSvg(qrBox, activeQrSvg, docRef);
      qrStage.appendChild(qrBox);
    } else {
      const qrPlaceholderText = initialLoading
        ? '正在生成二维码...'
        : (latestStatus.running ? '当前通道暂无二维码' : '远程服务未启动');
      const qrPlaceholder = buildEl(docRef, 'div', 'ag-qr-placeholder', qrPlaceholderText);
      qrPlaceholder.setAttribute('data-remote-qr-state', initialLoading ? 'loading' : 'empty');
      qrPlaceholder.setAttribute('data-state', initialLoading ? 'loading' : 'offline');
      qrStage.appendChild(qrPlaceholder);
    }

    const qrSide = buildEl(docRef, 'div', 'ag-remote-qr-side');
    const summaryBox = buildEl(docRef, 'div', 'ag-remote-entry-summary');
    const headingText = activeEntryUrl
      ? '扫码或一键打开'
      : (initialLoading ? '正在同步入口...' : '入口暂不可用');
    summaryBox.appendChild(buildEl(docRef, 'div', 'ag-remote-entry-heading', headingText));

    const cleanOrigin = formatCleanChannelPreview(activeEntryUrl);
    const compactHost = formatCompactHostLabel(activeEntryUrl);
    if (compactHost) {
      const hostPreview = buildEl(docRef, 'div', 'ag-remote-host-preview', compactHost);
      hostPreview.setAttribute('data-remote-host-preview', 'true');
      hostPreview.title = cleanOrigin;
      summaryBox.appendChild(hostPreview);
    }

    const entryHintText = pcWebRunning
      ? '桌面端自动进 PC Web，手机端自动进移动端'
      : 'PC Web 未启动，当前仅手机端可用';
    const entryHintEl = buildEl(docRef, 'div', 'ag-remote-entry-hint', entryHintText);
    entryHintEl.setAttribute('data-remote-entry-hint', 'true');
    if (!pcWebRunning) {
      entryHintEl.setAttribute('data-remote-pcweb-hint', 'true');
    }
    summaryBox.appendChild(entryHintEl);
    qrSide.appendChild(summaryBox);

    const entryActions = buildEl(docRef, 'div', 'ag-remote-actions');

    const openEntryBtn = buildEl(docRef, 'button', 'ag-btn ag-btn-primary');
    openEntryBtn.type = 'button';
    openEntryBtn.setAttribute('data-remote-entry-open', 'true');
    openEntryBtn.setAttribute('data-remote-mobile-open', 'true');
    const openIcon = buildEl(docRef, 'span', 'ag-remote-btn-icon');
    openIcon.setAttribute('aria-hidden', 'true');
    openIcon.innerHTML = buildExternalLinkIconSvg();
    const openLabel = buildEl(docRef, 'span', '', '浏览器打开');
    openEntryBtn.appendChild(openIcon);
    openEntryBtn.appendChild(openLabel);
    if (!activeEntryUrl) openEntryBtn.disabled = true;
    openEntryBtn.addEventListener('click', () => {
      const targetUrl = activeEntryUrl;
      if (!targetUrl) return;
      const payload = activeChannel && activeChannel !== 'offline'
        ? { channel: activeChannel }
        : {};
      void ctx.bridge.post('/open-remote', payload)
        .then((res) => {
          if (!res?.ok) {
            globalThis.open?.(targetUrl, '_blank', 'noopener,noreferrer');
          }
          openLabel.textContent = '已打开';
          clearTimeout(entryOpenHintTimer);
          entryOpenHintTimer = setTimeout(() => { openLabel.textContent = '浏览器打开'; }, 1500);
        })
        .catch(() => {
          try { globalThis.open?.(targetUrl, '_blank', 'noopener,noreferrer'); } catch {}
          openLabel.textContent = '已打开';
          clearTimeout(entryOpenHintTimer);
          entryOpenHintTimer = setTimeout(() => { openLabel.textContent = '浏览器打开'; }, 1500);
        });
    });

    const copyBtn = buildEl(docRef, 'button', 'ag-btn');
    copyBtn.type = 'button';
    copyBtn.setAttribute('data-remote-copy-url', 'true');
    copyBtn.setAttribute('data-remote-entry-copy', 'true');
    const copyIcon = buildEl(docRef, 'span', 'ag-remote-btn-icon');
    copyIcon.setAttribute('aria-hidden', 'true');
    copyIcon.innerHTML = buildCopyIconSvg();
    const copyLabel = buildEl(docRef, 'span', '', '复制链接');
    copyBtn.appendChild(copyIcon);
    copyBtn.appendChild(copyLabel);
    if (!activeEntryUrl) copyBtn.disabled = true;
    copyBtn.addEventListener('click', () => {
      const nav = globalThis.navigator || docRef?.defaultView?.navigator;
      try { nav?.clipboard?.writeText?.(activeEntryUrl); } catch {}
      copyLabel.textContent = '已复制';
      clearTimeout(copyHintTimer);
      copyHintTimer = setTimeout(() => { copyLabel.textContent = '复制链接'; }, 1500);
    });

    entryActions.appendChild(openEntryBtn);
    entryActions.appendChild(copyBtn);
    qrSide.appendChild(entryActions);
    qrStage.appendChild(qrSide);
    entryCard.appendChild(qrStage);

    // Zone 2: 通道同步或隧道状态横幅（不挤压主按钮行）
    const onlyLoopbackActive = Boolean(
      latestStatus.running &&
      !latestStatus.channels?.lan &&
      !latestStatus.channels?.cloudflare &&
      !latestStatus.channels?.tailscale
    );
    const calloutInfo = !needsChannelSync ? resolveRemoteCallout(pcWebRunning, pcWeb, latestStatus) : null;
    if (onlyLoopbackActive) {
      const pairCallout = buildEl(docRef, 'div', 'ag-remote-callout');
      pairCallout.setAttribute('data-tone', 'warn');
      pairCallout.setAttribute('data-remote-callout', 'pairing-channel');
      pairCallout.appendChild(buildEl(
        docRef,
        'div',
        'ag-remote-callout-text',
        '当前仅开启本机回环 (127.0.0.1)，手机无法直接扫码。可一键开启局域网扫码或 Cloudflare 临时隧道：'
      ));
      const pairActions = buildEl(docRef, 'div', 'ag-remote-callout-actions');
      const lanBtn = buildEl(
        docRef,
        'button',
        'ag-btn ag-btn-primary',
        enablingChannel === 'lan' ? '开启中...' : '开启局域网扫码'
      );
      lanBtn.type = 'button';
      lanBtn.disabled = Boolean(enablingChannel);
      lanBtn.setAttribute('data-remote-enable-lan', 'true');
      lanBtn.addEventListener('click', () => {
        if (enablingChannel) return;
        enablingChannel = 'lan';
        renderPanel();
        void ctx.settings.update({ lan: true })
          .then(() => refreshStatus(true))
          .catch(() => {})
          .finally(() => {
            enablingChannel = '';
            renderPanel();
          });
      });
      const tunnelBtn = buildEl(
        docRef,
        'button',
        'ag-btn',
        enablingChannel === 'cloudflare' ? '启动隧道中...' : '开启 Quick Tunnel'
      );
      tunnelBtn.type = 'button';
      tunnelBtn.disabled = Boolean(enablingChannel);
      tunnelBtn.setAttribute('data-remote-enable-tunnel', 'true');
      tunnelBtn.addEventListener('click', () => {
        if (enablingChannel) return;
        enablingChannel = 'cloudflare';
        renderPanel();
        void ctx.settings.update({ cloudflare: true, tunnelMode: 'quick' })
          .then(() => refreshStatus(true))
          .catch(() => {})
          .finally(() => {
            enablingChannel = '';
            renderPanel();
          });
      });
      pairActions.appendChild(lanBtn);
      pairActions.appendChild(tunnelBtn);
      pairCallout.appendChild(pairActions);
      entryCard.appendChild(pairCallout);
    }
    if (needsChannelSync) {
      const callout = buildEl(docRef, 'div', 'ag-remote-callout');
      callout.setAttribute('data-tone', 'warn');
      callout.setAttribute('data-remote-callout', 'sync');

      const syncHintEl = buildEl(
        docRef,
        'div',
        'ag-remote-callout-text',
        `「${activeChannelDisplayLabel}」尚未同步到 PC Web，同步后桌面端即可通过统一入口访问。`
      );
      syncHintEl.setAttribute('data-remote-pcweb-sync-hint', 'true');
      callout.appendChild(syncHintEl);

      const calloutActions = buildEl(docRef, 'div', 'ag-remote-callout-actions');
      const syncChannelsBtn = buildEl(
        docRef,
        'button',
        'ag-btn',
        syncingPcWeb ? '同步中...' : '同步远程通道'
      );
      syncChannelsBtn.type = 'button';
      syncChannelsBtn.disabled = syncingPcWeb;
      syncChannelsBtn.setAttribute('data-remote-pcweb-sync', 'true');
      syncChannelsBtn.addEventListener('click', () => {
        if (syncingPcWeb) return;
        syncingPcWeb = true;
        syncChannelsBtn.disabled = true;
        syncChannelsBtn.textContent = '同步中...';
        void ctx.bridge.post('/sync-pc-web-channels', {})
          .then((res) => {
            syncingPcWeb = false;
            if (res?.ok) {
              selectedChannel = '';
              if (res.status) latestStatus = res.status;
              if (res.pairing) latestPairing = res.pairing;
              renderUnit();
              renderPanel();
              if (!res.pairing) {
                return refreshStatus(true);
              }
              return null;
            }
            syncChannelsBtn.disabled = false;
            syncChannelsBtn.textContent = '同步远程通道';
            return refreshStatus(true);
          })
          .catch(() => {
            syncingPcWeb = false;
            syncChannelsBtn.disabled = false;
            syncChannelsBtn.textContent = '同步远程通道';
          });
      });
      calloutActions.appendChild(syncChannelsBtn);
      callout.appendChild(calloutActions);
      entryCard.appendChild(callout);
    } else if (calloutInfo) {
      const callout = buildEl(docRef, 'div', 'ag-remote-callout');
      callout.setAttribute('data-tone', calloutInfo.tone);
      callout.setAttribute('data-remote-callout', calloutInfo.kind);
      const textEl = buildEl(docRef, 'div', 'ag-remote-callout-text', calloutInfo.text);
      if (calloutInfo.fromPcWeb) {
        textEl.setAttribute('data-remote-pcweb-hint', 'true');
      }
      callout.appendChild(textEl);
      entryCard.appendChild(callout);
    }

    root.appendChild(entryCard);

    // Zone 3: 访问控制与安全元信息卡片
    const controlCard = buildEl(docRef, 'div', 'settings-card-box ag-remote-control-card');
    controlCard.setAttribute('data-remote-control-card', 'true');

    const controlRow = buildEl(docRef, 'div', 'ag-remote-control-row');
    const controlLabelWrap = buildEl(docRef, 'div', 'ag-remote-control-label');
    controlLabelWrap.appendChild(buildEl(docRef, 'span', 'ag-remote-section-label', '权限级别'));
    const permChip = buildEl(docRef, 'span', 'ag-chip', PERMISSION_BADGE_LABELS[permLevel] || permLevel);
    permChip.setAttribute('data-remote-permission-badge', permLevel);
    if (permLevel === 'L0') permChip.setAttribute('data-tone', 'muted');
    controlLabelWrap.appendChild(permChip);
    controlRow.appendChild(controlLabelWrap);

    const modeSwitch = buildEl(docRef, 'div', 'ag-segmented ag-remote-mode-switch');
    modeSwitch.setAttribute('role', 'radiogroup');
    modeSwitch.setAttribute('aria-label', '访问权限');
    modeSwitch.setAttribute('data-remote-write-switch', 'true');

    const readBtn = buildEl(docRef, 'button', 'ag-remote-mode-btn', '只读');
    readBtn.type = 'button';
    readBtn.setAttribute('role', 'radio');
    readBtn.setAttribute('data-remote-mode', 'readonly');
    readBtn.setAttribute('data-active', !isWritable ? 'true' : 'false');
    readBtn.setAttribute('aria-checked', !isWritable ? 'true' : 'false');
    readBtn.addEventListener('click', () => setRemoteWrite(false));

    const writeBtn = buildEl(docRef, 'button', 'ag-remote-mode-btn', '可写');
    writeBtn.type = 'button';
    writeBtn.setAttribute('role', 'radio');
    writeBtn.setAttribute('data-remote-mode', 'writable');
    writeBtn.setAttribute('data-active', isWritable ? 'true' : 'false');
    writeBtn.setAttribute('aria-checked', isWritable ? 'true' : 'false');
    writeBtn.addEventListener('click', () => setRemoteWrite(true));

    modeSwitch.appendChild(readBtn);
    modeSwitch.appendChild(writeBtn);
    controlRow.appendChild(modeSwitch);
    controlCard.appendChild(controlRow);

    const permHintText = permLevel === 'L0'
      ? 'L0 只读：手机端仅可查看；如需发消息或一键批准，请切换为「可写」'
      : '已允许手机端对话与一键批准（L1+）';
    const permHintEl = buildEl(docRef, 'div', 'ag-remote-perm-hint', permHintText);
    permHintEl.setAttribute('data-remote-permission-hint', permLevel);
    controlCard.appendChild(permHintEl);

    const metaRow = buildEl(docRef, 'div', 'ag-remote-meta-row');
    metaRow.setAttribute('data-remote-meta-row', 'true');

    const pinEnabled = Boolean(latestStatus.pinEnabled);
    const pinChip = buildEl(docRef, 'span', 'ag-chip', pinEnabled ? 'PIN 已启用' : 'PIN 未启用');
    pinChip.setAttribute('data-remote-pin-badge', pinEnabled ? 'enabled' : 'disabled');
    if (!pinEnabled) pinChip.setAttribute('data-tone', 'muted');
    metaRow.appendChild(pinChip);

    const metaRight = buildEl(docRef, 'div', 'ag-remote-meta-right');
    if (typeof latestStatus.devicesCount === 'number') {
      const devPill = buildEl(docRef, 'span', 'ag-remote-meta-pill', `已连 ${latestStatus.devicesCount} 台`);
      devPill.setAttribute('data-remote-devices-count', String(latestStatus.devicesCount));
      metaRight.appendChild(devPill);
    }

    if (latestStatus.running) {
      const portText = latestStatus.port ? `监听 :${latestStatus.port}` : '运行中';
      const srvPill = buildEl(docRef, 'span', 'ag-remote-meta-pill', portText);
      srvPill.setAttribute('data-remote-service-state', 'running');
      metaRight.appendChild(srvPill);
    } else if (initialLoading) {
      const srvPill = buildEl(docRef, 'span', 'ag-remote-meta-pill', '状态同步中...');
      srvPill.setAttribute('data-remote-service-state', 'loading');
      metaRight.appendChild(srvPill);
    } else {
      const srvChip = buildEl(docRef, 'span', 'ag-chip', '服务未启动');
      srvChip.setAttribute('data-tone', 'warn');
      srvChip.setAttribute('data-remote-service-state', 'stopped');
      metaRight.appendChild(srvChip);
    }

    metaRow.appendChild(metaRight);
    controlCard.appendChild(metaRow);

    const sessions = Array.isArray(latestStatus.deviceSessions) ? latestStatus.deviceSessions : [];
    if (sessions.length > 0) {
      const sessList = buildEl(docRef, 'div', 'ag-remote-sessions-list');
      sessList.setAttribute('data-remote-sessions-list', 'true');
      for (const sess of sessions) {
        const row = buildEl(docRef, 'div', 'ag-remote-session-row');
        row.setAttribute('data-remote-device-session', String(sess.id || ''));
        const info = buildEl(
          docRef,
          'span',
          'ag-remote-session-info',
          `${sess.deviceHint || sess.id} · ${CHANNEL_LABELS[sess.channel] || sess.channel || ''}`
        );
        const revokeBtn = buildEl(docRef, 'button', 'ag-remote-revoke-btn', '断开');
        revokeBtn.type = 'button';
        revokeBtn.setAttribute('data-remote-revoke-device', String(sess.id || ''));
        revokeBtn.addEventListener('click', () => {
          revokeBtn.disabled = true;
          void ctx.bridge.post('/devices', { action: 'revoke', deviceId: sess.id })
            .then(() => refreshStatus(false))
            .catch(() => { revokeBtn.disabled = false; });
        });
        row.appendChild(info);
        row.appendChild(revokeBtn);
        sessList.appendChild(row);
      }
      controlCard.appendChild(sessList);
    }

    root.appendChild(controlCard);

    const pendingConfirms = Array.isArray(latestStatus.pendingConfirmations)
      ? latestStatus.pendingConfirmations.filter((item) => item && item.status === 'pending' && Number(item.expiresAt || 0) > Date.now())
      : [];
    if (pendingConfirms.length > 0) {
      const confirmWrap = buildEl(docRef, 'div', 'ag-remote-confirm-list');
      confirmWrap.setAttribute('data-remote-confirm-panel-list', 'true');
      for (const item of pendingConfirms) {
        confirmWrap.appendChild(buildConfirmCard(docRef, item));
      }
      root.appendChild(confirmWrap);
    }

    panelNode.appendChild(root);
  }

  function formatUnitText() {
    return formatPrimaryChannelLabel(latestStatus, latestPairing);
  }

  function renderUnit() {
    const pendingCount = Array.isArray(latestStatus?.pendingConfirmations)
      ? latestStatus.pendingConfirmations.filter((item) => item && item.status === 'pending' && Number(item.expiresAt || 0) > Date.now()).length
      : 0;
    void ctx.topbar.updateUnit('remote', {
      label: formatUnitText(),
      iconSvg: buildRemoteIconSvg(),
      badge: pendingCount > 0 ? String(pendingCount) : null,
      tone: pendingCount > 0 ? 'warn' : null
    }).catch(() => {});
  }

  popover = ctx.topbar.registerPopover({
    id: 'remote-panel',
    anchorId: 'remote',
    title: '远程访问',
    render(bodyNode) {
      bodyNode.setAttribute('data-remote-body', 'true');
      panelNode = bodyNode;
      renderPanel();
    },
    onToggle(open) {
      if (open) void refreshStatus(true);
    }
  });

  const stopUnit = ctx.topbar.registerUnit({
    id: 'remote',
    order: 60,
    iconSvg: buildRemoteIconSvg(),
    label: formatUnitText(),
    onClick() {
      popover?.toggle();
    }
  });

  const stopSettingsSub = ctx.settings.onChange((nextValues) => {
    latestStatus = mergeSettingsIntoStatus(nextValues, latestStatus);
    renderUnit();
    renderPanel();
    void refreshStatus(true);
  });

  const stopStateSub = ctx.state.subscribe('state:remote.status@1', (st) => {
    if (!st) return;
    initialLoading = false;
    const prevPrimaryUrl = latestStatus?.primaryUrl || latestPairing?.primaryUrl || '';
    const nextPrimaryUrl = st.primaryUrl || '';
    const prevPcWeb = latestStatus?.pcWeb || latestPairing?.pcWeb || null;
    const nextPcWeb = st.pcWeb || null;
    const pcWebChanged = Boolean(prevPcWeb?.running) !== Boolean(nextPcWeb?.running)
      || String(prevPcWeb?.primaryChannel || '') !== String(nextPcWeb?.primaryChannel || '')
      || String(prevPcWeb?.url || '') !== String(nextPcWeb?.url || '')
      || channelKeysSignature(prevPcWeb?.urls) !== channelKeysSignature(nextPcWeb?.urls);
    const primaryChanged = stripUrlToken(nextPrimaryUrl) !== stripUrlToken(prevPrimaryUrl)
      || String(latestStatus?.primaryChannel || '') !== String(st.primaryChannel || '')
      || enabledChannelsSignature(latestStatus?.channels) !== enabledChannelsSignature(st.channels);
    latestStatus = st;
    if (primaryChanged && latestPairing && stripUrlToken(latestPairing.primaryUrl) !== stripUrlToken(nextPrimaryUrl)) {
      latestPairing = {
        ...latestPairing,
        primaryChannel: st.primaryChannel,
        primaryUrl: nextPrimaryUrl
      };
    }
    if (pcWebChanged && latestPairing?.pcWeb) {
      latestPairing = {
        ...latestPairing,
        pcWeb: null
      };
    }
    renderUnit();
    renderPanel();
    renderConfirmOverlay();
    if (primaryChanged || pcWebChanged) {
      void refreshStatus(true);
    }
  });

  const stopWebStateSub = ctx.state.subscribe('state:web.status@1', () => {
    void refreshStatus(true);
  });

  await refreshStatus(true);

  disposers.push(
    stopStyles,
    stopOverlayStyles,
    stopUnit,
    stopSettingsSub,
    stopStateSub,
    stopWebStateSub,
    () => { clearTimeout(copyHintTimer); copyHintTimer = null; },
    () => { clearTimeout(entryOpenHintTimer); entryOpenHintTimer = null; },
    () => {
      if (confirmOverlayNode) {
        try { confirmOverlayNode.remove?.(); } catch {}
        confirmOverlayNode = null;
      }
    },
    () => { panelNode = null; },
    () => popover?.dispose?.()
  );
}

async function dispose() {
  for (const fn of disposers) {
    try { if (typeof fn === 'function') fn(); } catch {}
  }
  disposers = [];
}

module.exports = {
  REMOTE_PANEL_CSS,
  formatPrimaryChannelLabel,
  formatChannelSummary,
  mount,
  dispose
};
