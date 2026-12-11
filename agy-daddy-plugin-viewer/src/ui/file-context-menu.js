'use strict';

const { VIEWER_CONTEXT_MENU_STYLES } = require('../styles');

const CHAT_AREA_SELECTOR = [
  '[data-testid="autoscroll-viewport"]',
  '[data-testid="turn-cards-container"]',
  '[data-testid="user-message"]',
  '[data-testid="agent-response"]',
  '.markdown-body',
  '.prose'
].join(', ');

const EXCLUDED_ANCESTOR_SELECTOR = [
  '#agy-daddy-host',
  '[data-agy-viewer-context-menu="true"]',
  '[role="dialog"]',
  '[role="alertdialog"]',
  'dialog',
  'pre',
  'input',
  'textarea',
  'select',
  '[contenteditable="true"]',
  '.monaco-editor',
  '.cm-editor',
  '.CodeMirror',
  'img',
  'svg',
  'canvas',
  'video',
  'audio'
].join(', ');

const FILE_CHIP_SELECTOR = [
  '[data-file-path]',
  '[data-path]',
  '[data-uri]',
  '.file-chip',
  '[data-testid*="file-chip"]',
  '[data-testid*="file-pill"]'
].join(', ');

const KNOWN_FILE_EXT_RE = /\.(?:[cm]?[jt]sx?|jsonc?|md|mdx|txt|py|go|rs|java|kt|swift|rb|php|c|cpp|cc|h|hpp|cs|css|scss|less|html?|vue|svelte|astro|ya?ml|toml|ini|conf|cfg|env|sh|zsh|bash|fish|ps1|bat|cmd|sql|graphql|proto|svg|png|jpe?g|gif|webp|mp4|webm|mov|mp3|wav|ogg|csv|tsv|ttf|otf|woff2?|lock|log|gitignore|dockerignore)$/i;

const KNOWN_BASENAME_RE = /^(?:README|LICENSE|Makefile|Dockerfile|Jenkinsfile|Procfile|Vagrantfile|Gemfile|Rakefile)(?:\.[A-Za-z0-9_-]+)?$/i;

function isRemoteWindowContext(doc, win) {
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
  return false;
}

function parseTrailingPosition(raw) {
  let text = String(raw || '').trim();
  let line = null;
  let col = null;

  const hashMatch = text.match(/#L(\d+)(?:C(\d+)|-L\d+(?:C\d+)?)?$/i);
  if (hashMatch) {
    line = Number(hashMatch[1]);
    if (hashMatch[2]) col = Number(hashMatch[2]);
    text = text.slice(0, hashMatch.index);
    return { cleanPath: text, line, col };
  }

  const colonMatch = text.match(/:(\d+)(?::(\d+))?$/);
  if (colonMatch) {
    const prefix = text.slice(0, colonMatch.index);
    if (prefix && !/^[A-Za-z]$/.test(prefix)) {
      line = Number(colonMatch[1]);
      if (colonMatch[2]) col = Number(colonMatch[2]);
      text = prefix;
    }
  }
  return { cleanPath: text, line, col };
}

function looksLikeLocalFilePath(candidate) {
  if (!candidate || typeof candidate !== 'string') return false;
  const trimmed = candidate.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  if (/^(?:https?|mailto|javascript|data|tel|about|vscode-remote):/i.test(trimmed)) return false;
  if (/:\/\//.test(trimmed) && !/^file:\/\//i.test(trimmed)) return false;
  if (/^\d+(?:\.\d+)*$/.test(trimmed)) return false;

  if (/^file:\/\//i.test(trimmed)) {
    return !/^file:\/\/[^/]/i.test(trimmed) || /^file:\/\/localhost\//i.test(trimmed) || /^file:\/\/\//i.test(trimmed);
  }
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) return true;
  if (/^\/[^\s/]/.test(trimmed)) return true;
  if (/^[A-Za-z]:[\\/]/.test(trimmed)) return true;
  if (/^\.{1,2}[\\/]/.test(trimmed)) return true;

  // Workspace-relative path with directory separator or known file extension/basename
  const { cleanPath } = parseTrailingPosition(trimmed);
  if (!cleanPath) return false;
  if (/[\\/]/.test(cleanPath) && !/\s{2,}/.test(cleanPath)) {
    const lastSeg = cleanPath.split(/[\\/]/).filter(Boolean).pop() || '';
    if (KNOWN_FILE_EXT_RE.test(lastSeg) || KNOWN_BASENAME_RE.test(lastSeg) || cleanPath.endsWith('/')) {
      return true;
    }
    // Allow typical relative paths like src/foo/bar
    if (/^[A-Za-z0-9._\-\u4e00-\u9fff]+(?:[\\/][A-Za-z0-9._\-\u4e00-\u9fff ]+)+$/.test(cleanPath)) {
      return true;
    }
  }
  if (KNOWN_FILE_EXT_RE.test(cleanPath) || KNOWN_BASENAME_RE.test(cleanPath)) {
    return !/\s/.test(cleanPath);
  }
  return false;
}

const PATH_TOKEN_RE = /(?:"([^"\n]+)"|'([^'\n]+)'|`([^`\n]+)`|(file:\/\/[^\s<>)"'`]+|(?:~\/|\.{1,2}\/|\/|[A-Za-z]:[\\/])[^\s<>)"'`]+|[A-Za-z0-9._\-\u4e00-\u9fff]+(?:\/[A-Za-z0-9._\-\u4e00-\u9fff]+)+(?::\d+(?::\d+)?|#L\d+(?:C\d+|-L\d+(?:C\d+)?)?)?|[A-Za-z0-9._\-\u4e00-\u9fff]+\.[A-Za-z0-9]{1,10}(?::\d+(?::\d+)?|#L\d+(?:C\d+|-L\d+(?:C\d+)?)?)))/g;

function trimTrailingPunctuation(token) {
  return String(token || '').replace(/[),.;:!?]+$/, (m) => {
    // Keep :line or :line:col intact
    return '';
  });
}

function parseInlinePathText(text, caretOffset = null) {
  if (!text || typeof text !== 'string') return null;
  const rawStr = String(text);
  const candidates = [];

  PATH_TOKEN_RE.lastIndex = 0;
  let match;
  while ((match = PATH_TOKEN_RE.exec(rawStr)) !== null) {
    const before = rawStr.slice(Math.max(0, match.index - 16), match.index);
    if (/(?:https?|mailto|javascript|data|vscode-remote):\/?\/?[A-Za-z0-9._-]*$/i.test(before)) {
      continue;
    }
    const inner = match[1] ?? match[2] ?? match[3] ?? match[4] ?? '';
    let token = inner.trim();
    if (!match[1] && !match[2] && !match[3]) {
      // Only strip trailing sentence punctuation if not part of :line:col or #L...
      if (!/(?::\d+|#L\d+(?:C\d+)?)$/i.test(token)) {
        token = trimTrailingPunctuation(token);
      }
    }
    if (!looksLikeLocalFilePath(token)) continue;
    const start = match.index;
    const end = match.index + match[0].length;
    const parsed = parseTrailingPosition(token);
    candidates.push({
      rawPath: token,
      cleanPath: parsed.cleanPath,
      line: parsed.line,
      col: parsed.col,
      start,
      end
    });
  }

  if (candidates.length === 0) return null;
  if (typeof caretOffset === 'number' && caretOffset >= 0) {
    const hit = candidates.find((c) => caretOffset >= c.start && caretOffset <= c.end);
    if (hit) return hit;
    return null;
  }

  // If no caretOffset, only match if text is concise (e.g. inline <code> or single path chip)
  if (rawStr.trim().length <= 320 && candidates.length === 1) {
    return candidates[0];
  }
  return null;
}

function getCaretOffsetAtPoint(doc, x, y, targetEl) {
  try {
    if (typeof doc?.caretPositionFromPoint === 'function') {
      const pos = doc.caretPositionFromPoint(x, y);
      if (pos && pos.offsetNode) {
        return { node: pos.offsetNode, offset: pos.offset };
      }
    }
    if (typeof doc?.caretRangeFromPoint === 'function') {
      const range = doc.caretRangeFromPoint(x, y);
      if (range && range.startContainer) {
        return { node: range.startContainer, offset: range.startOffset };
      }
    }
  } catch {}
  if (targetEl?.nodeType === 3) {
    return { node: targetEl, offset: null };
  }
  return { node: null, offset: null };
}

function isInsideChatArea(el) {
  if (!el || typeof el.closest !== 'function') return false;
  if (el.closest(EXCLUDED_ANCESTOR_SELECTOR)) return false;
  return Boolean(el.closest(CHAT_AREA_SELECTOR));
}

function extractPathFromEventTarget(event, doc) {
  const rawTarget = event?.target;
  const el = rawTarget?.nodeType === 3 ? rawTarget.parentElement : rawTarget;
  if (!el || !isInsideChatArea(el)) return null;

  // 1. Anchor <a href="...">
  const anchor = el.closest?.('a[href]');
  if (anchor) {
    const href = String(anchor.getAttribute('href') || '').trim();
    if (!href || /^(?:https?|mailto|javascript|data|tel|about):/i.test(href)) {
      return null;
    }
    if (/^file:\/\//i.test(href) && looksLikeLocalFilePath(href)) {
      const parsed = parseTrailingPosition(href);
      return { rawPath: href, ...parsed, sourceType: 'file-link' };
    }
  }

  // 2. File chip / mention
  const chip = el.closest?.(FILE_CHIP_SELECTOR);
  if (chip) {
    const attrPath = String(
      chip.getAttribute('data-file-path')
      || chip.getAttribute('data-path')
      || chip.getAttribute('data-uri')
      || ''
    ).trim();
    if (attrPath && looksLikeLocalFilePath(attrPath)) {
      const parsed = parseTrailingPosition(attrPath);
      const dataLine = Number(chip.getAttribute('data-line'));
      const dataCol = Number(chip.getAttribute('data-col'));
      return {
        rawPath: attrPath,
        cleanPath: parsed.cleanPath,
        line: Number.isInteger(dataLine) && dataLine > 0 ? dataLine : parsed.line,
        col: Number.isInteger(dataCol) && dataCol > 0 ? dataCol : parsed.col,
        sourceType: 'file-chip'
      };
    }
  }

  // 3. Inline <code> (not inside <pre>)
  const inlineCode = el.closest?.('code');
  if (inlineCode && !inlineCode.closest('pre')) {
    const codeText = String(inlineCode.textContent || '').trim();
    const parsed = parseInlinePathText(codeText, null);
    if (parsed) {
      return { ...parsed, sourceType: 'inline-code' };
    }
    return null;
  }

  // 4. Plain text at caret point
  const caret = getCaretOffsetAtPoint(doc, Number(event?.clientX || 0), Number(event?.clientY || 0), rawTarget);
  if (caret.node && caret.node.nodeType === 3) {
    const textVal = String(caret.node.nodeValue || '');
    const parsed = parseInlinePathText(textVal, caret.offset);
    if (parsed) {
      return { ...parsed, sourceType: 'inline-text' };
    }
  }

  // Fallback for synthetic tests without caretRangeFromPoint
  if (el.textContent && el.children?.length === 0) {
    const parsed = parseInlinePathText(el.textContent, null);
    if (parsed) {
      return { ...parsed, sourceType: 'inline-text' };
    }
  }

  return null;
}

function createChatPathContextMenu(deps = {}) {
  const { ctx, doc, win = globalThis.window, t, getSettings } = deps;
  let disposed = false;
  let hostEl = null;
  let shadow = null;
  let activeMenu = null;
  let toastTimer = null;

  function ensureHost() {
    if (hostEl && shadow) return shadow;
    if (!doc?.body) return null;
    hostEl = doc.createElement('div');
    hostEl.setAttribute('data-agy-viewer-context-menu', 'true');
    shadow = hostEl.attachShadow({ mode: 'open' });
    const styleEl = doc.createElement('style');
    styleEl.textContent = VIEWER_CONTEXT_MENU_STYLES;
    shadow.appendChild(styleEl);
    doc.body.appendChild(hostEl);
    return shadow;
  }

  function closeMenu() {
    if (!shadow) return;
    const existing = shadow.querySelectorAll('.agy-cm-backdrop, .agy-cm-menu, .agy-cm-submenu');
    for (const node of existing) node.remove();
    activeMenu = null;
  }

  function showToast(message, tone = 'info') {
    const root = ensureHost();
    if (!root || !message) return;
    const oldToast = root.querySelector('.agy-cm-toast');
    if (oldToast) oldToast.remove();
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    const toast = doc.createElement('div');
    toast.className = 'agy-cm-toast';
    toast.setAttribute('role', tone === 'danger' ? 'alert' : 'status');
    toast.setAttribute('data-tone', tone);
    toast.textContent = message;
    root.appendChild(toast);
    toastTimer = setTimeout(() => {
      try { toast.remove(); } catch {}
      toastTimer = null;
    }, 3400);
  }

  async function copyText(text) {
    const val = String(text || '');
    if (!val) return false;
    try {
      if (win?.navigator?.clipboard?.writeText) {
        await win.navigator.clipboard.writeText(val);
        return true;
      }
    } catch {}
    try {
      const ta = doc.createElement('textarea');
      ta.value = val;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      doc.body.appendChild(ta);
      ta.select();
      const ok = doc.execCommand?.('copy');
      ta.remove();
      return Boolean(ok);
    } catch {
      return false;
    }
  }

  function getBasename(p) {
    const parts = String(p || '').split(/[\\/]/).filter(Boolean);
    return parts[parts.length - 1] || String(p || '');
  }

  function clampPosition(el, x, y) {
    const vw = Number(win?.innerWidth || doc?.documentElement?.clientWidth || 1280);
    const vh = Number(win?.innerHeight || doc?.documentElement?.clientHeight || 800);
    const rect = el.getBoundingClientRect();
    const w = rect.width || 240;
    const h = rect.height || 200;
    const left = Math.max(8, Math.min(x, vw - w - 8));
    const top = Math.max(8, Math.min(y, vh - h - 8));
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
    return { left, top, width: w, height: h, vw, vh };
  }

  /** @param {Record<string, any>} [opts] */
  function openMenuForTarget({ x = 100, y = 100, targetInfo = {}, inspectResult = {}, openSubmenuInitially = false } = {}) {
    if (disposed) return null;
    const root = ensureHost();
    if (!root) return null;
    closeMenu();

    const settings = getSettings?.() || {};
    const preferredEditor = String(settings.preferredExternalEditor || 'auto').toLowerCase();
    const resolvedPath = inspectResult.resolvedPath || targetInfo.cleanPath || targetInfo.rawPath || '';
    const line = inspectResult.line || targetInfo.line || null;
    const col = inspectResult.col || targetInfo.col || null;
    const deleted = Boolean(inspectResult.deleted);
    const fallbackDir = inspectResult.fallbackDir || '';
    const executableBlocked = Boolean(inspectResult.executableBlocked);
    const supportsCopyFile = inspectResult.supportsCopyFile !== false && !deleted && !inspectResult.isDirectory;
    const availableApps = Array.isArray(inspectResult.availableApps) ? inspectResult.availableApps : [];
    const platform = inspectResult.platform || (String(win?.navigator?.platform || '').toLowerCase().includes('win') ? 'win32' : 'darwin');

    const backdrop = doc.createElement('div');
    backdrop.className = 'agy-cm-backdrop';
    backdrop.addEventListener('mousedown', () => closeMenu());
    backdrop.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      closeMenu();
    });

    const menuEl = doc.createElement('div');
    menuEl.className = 'agy-cm-menu';
    menuEl.setAttribute('role', 'menu');
    menuEl.setAttribute('aria-label', 'File path actions');

    // Header strip
    const header = doc.createElement('div');
    header.className = 'agy-cm-header';
    const fileLabel = doc.createElement('span');
    fileLabel.className = 'agy-cm-filename';
    fileLabel.textContent = getBasename(resolvedPath);
    fileLabel.title = resolvedPath;
    header.appendChild(fileLabel);

    if (line) {
      const posPill = doc.createElement('span');
      posPill.className = 'agy-cm-pos-pill';
      posPill.textContent = col ? `:${line}:${col}` : `:${line}`;
      header.appendChild(posPill);
    }
    menuEl.appendChild(header);

    if (deleted) {
      const banner = doc.createElement('div');
      banner.className = 'agy-cm-deleted-banner';
      banner.setAttribute('role', 'status');
      banner.textContent = t('contextMenu.deletedFallbackToast', { dir: fallbackDir || getBasename(resolvedPath) });
      menuEl.appendChild(banner);
    }

    let submenuEl = null;
    const removeSubmenu = () => {
      if (submenuEl) {
        submenuEl.remove();
        submenuEl = null;
      }
    };

    /** @param {Record<string, any>} opts */
    const createItem = ({ id, icon, label, meta, disabled = false, hasSubmenu = false, badge = '', title = '', onClick }) => {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'agy-cm-item';
      btn.setAttribute('role', 'menuitem');
      btn.setAttribute('data-action-id', id);
      if (hasSubmenu) btn.setAttribute('aria-haspopup', 'menu');
      if (disabled) btn.disabled = true;
      if (title) btn.title = title;

      const main = doc.createElement('span');
      main.className = 'agy-cm-item-main';
      if (icon) {
        const iconEl = doc.createElement('span');
        iconEl.className = 'agy-cm-item-icon';
        iconEl.setAttribute('aria-hidden', 'true');
        iconEl.textContent = icon;
        main.appendChild(iconEl);
      }
      const labelEl = doc.createElement('span');
      labelEl.className = 'agy-cm-item-label';
      labelEl.textContent = label;
      main.appendChild(labelEl);
      btn.appendChild(main);

      if (badge) {
        const badgeEl = doc.createElement('span');
        badgeEl.className = 'agy-cm-badge';
        badgeEl.textContent = badge;
        btn.appendChild(badgeEl);
      }
      if (meta) {
        const metaEl = doc.createElement('span');
        metaEl.className = 'agy-cm-item-meta';
        metaEl.textContent = meta;
        btn.appendChild(metaEl);
      }
      if (onClick && !disabled) {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          void onClick();
        });
      }
      return btn;
    };

    // 1. Reveal in Finder / Explorer
    const revealLabel = platform === 'darwin' ? t('contextMenu.revealFinder') : t('contextMenu.revealExplorer');
    const revealBtn = createItem({
      id: 'reveal',
      icon: '📁',
      label: revealLabel,
      meta: deleted ? t('contextMenu.revealDeletedHint') : '',
      onClick: async () => {
        closeMenu();
        const res = await ctx?.bridge?.call?.('/file/context-actions/reveal', {
          rawPath: targetInfo.rawPath || resolvedPath,
          line,
          col
        });
        if (res?.ok && res.deleted) {
          showToast(t('contextMenu.deletedFallbackToast', { dir: res.fallbackDir }), 'warn');
        } else if (res && res.ok === false) {
          showToast(t('contextMenu.actionFailed', { message: res.message || '' }), 'danger');
        }
      }
    });
    revealBtn.addEventListener('mouseenter', removeSubmenu);
    menuEl.appendChild(revealBtn);

    // 2. Open With ▸
    const posStr = line ? (col ? `:${line}:${col}` : `:${line}`) : '';
    const openWithBtn = createItem({
      id: 'open-with',
      icon: '↗',
      label: t('contextMenu.openWith'),
      meta: '▸',
      hasSubmenu: true
    });

    const showSubmenu = () => {
      if (submenuEl) return;
      submenuEl = doc.createElement('div');
      submenuEl.className = 'agy-cm-submenu';
      submenuEl.setAttribute('role', 'menu');
      submenuEl.setAttribute('aria-label', t('contextMenu.openWith'));

      if (availableApps.length === 0) {
        submenuEl.appendChild(createItem({
          id: 'no-apps',
          icon: '—',
          label: t('contextMenu.noAppsDetected'),
          disabled: true
        }));
      } else {
        for (const app of availableApps) {
          const isPreferred = preferredEditor !== 'auto' && app.id === preferredEditor;
          const jumpHint = !deleted && app.supportsLineCol && posStr ? posStr : '';
          submenuEl.appendChild(createItem({
            id: `app-${app.id}`,
            icon: app.kind === 'terminal' ? '⌘' : '✎',
            label: app.name,
            badge: isPreferred ? t('contextMenu.preferredBadge') : '',
            meta: jumpHint,
            onClick: async () => {
              closeMenu();
              const res = await ctx?.bridge?.call?.('/file/context-actions/open-with', {
                rawPath: targetInfo.rawPath || resolvedPath,
                appId: app.id,
                line,
                col
              });
              if (res && res.ok === false) {
                showToast(t('contextMenu.actionFailed', { message: res.message || '' }), 'danger');
              }
            }
          }));
        }
      }

      root.appendChild(submenuEl);
      const menuRect = menuEl.getBoundingClientRect();
      const triggerRect = openWithBtn.getBoundingClientRect();
      const subRect = submenuEl.getBoundingClientRect();
      const vw = Number(win?.innerWidth || doc?.documentElement?.clientWidth || 1280);
      const vh = Number(win?.innerHeight || doc?.documentElement?.clientHeight || 800);
      const subW = subRect.width || 220;
      const subH = subRect.height || 180;

      let subLeft = menuRect.right + 4;
      if (subLeft + subW > vw - 8) {
        subLeft = Math.max(8, menuRect.left - subW - 4);
      }
      const subTop = Math.max(8, Math.min(triggerRect.top - 4, vh - subH - 8));
      submenuEl.style.left = `${Math.round(subLeft)}px`;
      submenuEl.style.top = `${Math.round(subTop)}px`;
    };

    openWithBtn.addEventListener('mouseenter', showSubmenu);
    openWithBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (submenuEl) removeSubmenu();
      else showSubmenu();
    });
    menuEl.appendChild(openWithBtn);

    // 3. System Default Open
    const defaultBtn = createItem({
      id: 'open-default',
      icon: '📄',
      label: t('contextMenu.openDefault'),
      disabled: executableBlocked || deleted,
      title: executableBlocked ? t('contextMenu.openDefaultBlocked') : '',
      meta: executableBlocked ? '🛡' : '',
      onClick: async () => {
        closeMenu();
        const res = await ctx?.bridge?.call?.('/file/context-actions/open-default', {
          rawPath: targetInfo.rawPath || resolvedPath,
          line,
          col
        });
        if (res && res.ok === false) {
          showToast(t('contextMenu.actionFailed', { message: res.message || '' }), 'danger');
        }
      }
    });
    defaultBtn.addEventListener('mouseenter', removeSubmenu);
    menuEl.appendChild(defaultBtn);

    const sep = doc.createElement('div');
    sep.className = 'agy-cm-sep';
    sep.setAttribute('role', 'separator');
    menuEl.appendChild(sep);

    // 4. Copy Path
    const copyPathBtn = createItem({
      id: 'copy-path',
      icon: '📋',
      label: t('contextMenu.copyPath'),
      onClick: async () => {
        closeMenu();
        const ok = await copyText(resolvedPath);
        if (ok) {
          showToast(t('contextMenu.copiedPath', { path: getBasename(resolvedPath) }), 'info');
        }
      }
    });
    copyPathBtn.addEventListener('mouseenter', removeSubmenu);
    menuEl.appendChild(copyPathBtn);

    // 5. Copy File (hidden when unsupported or deleted)
    if (supportsCopyFile) {
      const copyFileBtn = createItem({
        id: 'copy-file',
        icon: '📑',
        label: t('contextMenu.copyFile'),
        onClick: async () => {
          closeMenu();
          const res = await ctx?.bridge?.call?.('/file/context-actions/copy-file', {
            rawPath: targetInfo.rawPath || resolvedPath
          });
          if (res?.ok) {
            showToast(t('contextMenu.copiedFile'), 'info');
          } else if (res && res.ok === false) {
            showToast(t('contextMenu.actionFailed', { message: res.message || '' }), 'danger');
          }
        }
      });
      copyFileBtn.addEventListener('mouseenter', removeSubmenu);
      menuEl.appendChild(copyFileBtn);
    }

    root.appendChild(backdrop);
    root.appendChild(menuEl);
    clampPosition(menuEl, x, y);

    if (openSubmenuInitially) {
      showSubmenu();
    }

    activeMenu = { menuEl, openWithBtn, showSubmenu, closeMenu };
    return activeMenu;
  }

  async function handleContextMenu(event) {
    if (disposed) return;
    const settings = getSettings?.() || {};
    if (!settings.enabled || settings.enableChatPathContextMenu === false) return;
    if (isRemoteWindowContext(doc, win)) return;

    const targetInfo = extractPathFromEventTarget(event, doc);
    if (!targetInfo) return;

    event.preventDefault();
    event.stopPropagation();

    const x = Number(event.clientX || 0);
    const y = Number(event.clientY || 0);

    try {
      const inspectResult = await ctx?.bridge?.call?.('/file/context-actions/inspect', {
        rawPath: targetInfo.rawPath || targetInfo.cleanPath,
        line: targetInfo.line,
        col: targetInfo.col
      });
      if (!inspectResult || inspectResult.ok === false) {
        if (inspectResult?.errorCode === 'REMOTE_SSH_DISABLED') return;
        showToast(t('contextMenu.actionFailed', { message: inspectResult?.message || '' }), 'danger');
        return;
      }
      openMenuForTarget({ x, y, targetInfo, inspectResult });
    } catch (err) {
      showToast(t('contextMenu.actionFailed', { message: err?.message || String(err) }), 'danger');
    }
  }

  function handleKeyDown(event) {
    if (event?.key === 'Escape' && activeMenu) {
      closeMenu();
    }
  }

  function handleScrollOrBlur() {
    if (activeMenu) closeMenu();
  }

  doc?.addEventListener?.('contextmenu', handleContextMenu, true);
  doc?.addEventListener?.('keydown', handleKeyDown, true);
  win?.addEventListener?.('blur', handleScrollOrBlur);
  win?.addEventListener?.('resize', handleScrollOrBlur);

  return {
    openMenuForTarget,
    closeMenu,
    isOpen: () => Boolean(activeMenu),
    dispose() {
      if (disposed) return;
      disposed = true;
      closeMenu();
      if (toastTimer) {
        clearTimeout(toastTimer);
        toastTimer = null;
      }
      doc?.removeEventListener?.('contextmenu', handleContextMenu, true);
      doc?.removeEventListener?.('keydown', handleKeyDown, true);
      win?.removeEventListener?.('blur', handleScrollOrBlur);
      win?.removeEventListener?.('resize', handleScrollOrBlur);
      try { hostEl?.remove(); } catch {}
      hostEl = null;
      shadow = null;
    }
  };
}

module.exports = {
  isRemoteWindowContext,
  parseTrailingPosition,
  looksLikeLocalFilePath,
  parseInlinePathText,
  extractPathFromEventTarget,
  createChatPathContextMenu
};
