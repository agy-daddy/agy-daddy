'use strict';

const { CODE_BLOCK_RUNNER_CSS, createCodeBlockRunner } = require('./code-block-runner');
const { extractLocaleFromState, resolveLocale, t } = require('./i18n');

let disposers = [];

const TERMINAL_ICON_SVG = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">'
  + '<rect x="1.5" y="2.5" width="13" height="11" rx="2" stroke="currentColor" stroke-width="1.4"/>'
  + '<path d="M4.5 6.2L6.8 8.2L4.5 10.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>'
  + '<line x1="8.2" y1="10.2" x2="11.5" y2="10.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>'
  + '</svg>';

const CLI_POPOVER_CSS = [
  '.ag-cli-popover { display: flex; flex-direction: column; gap: 10px; min-width: 0; }',
  '.ag-cli-card { display: flex; flex-direction: column; gap: 8px; padding: 12px 14px; min-width: 0; }',
  '.ag-cli-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; min-width: 0; }',
  '.ag-cli-meta { font-size: 11.5px; line-height: 1.45; color: var(--ag-text-secondary); word-break: break-word; overflow-wrap: anywhere; }',
  '.ag-cli-cwd { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 11px; line-height: 1.4; padding: 4px 8px; border-radius: 6px; background: var(--ag-bg-subcard); border: 1px solid var(--ag-border-subcard); color: var(--ag-text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; box-sizing: border-box; }',
  '.ag-cli-launch-btn { width: 100%; min-height: 28px; justify-content: center; box-sizing: border-box; }',
  '.ag-cli-cmd-list { display: flex; flex-direction: column; gap: 6px; min-width: 0; }',
  '.ag-cli-cmd-btn { width: 100%; min-height: 28px; justify-content: flex-start; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; box-sizing: border-box; }',
  '.ag-cli-launch-btn:focus-visible, .ag-cli-cmd-btn:focus-visible { outline: 2px solid var(--ag-focus-ring); outline-offset: 1px; }',
  ':host([data-agy-compact-viewport="true"]) .ag-cli-launch-btn, :host([data-agy-short-viewport="true"]) .ag-cli-launch-btn, :host([data-agy-compact-viewport="true"]) .ag-cli-cmd-btn, :host([data-agy-short-viewport="true"]) .ag-cli-cmd-btn { min-height: 32px; height: auto; }',
  '@media (prefers-reduced-motion: reduce) { .ag-cli-launch-btn, .ag-cli-cmd-btn { transition: none; } }'
].join('\n');

function parseQuickCommands(rawList, locale = 'zh-CN') {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  rawList.forEach((rawItem, idx) => {
    let name = '';
    let command = '';
    let pinToTopbar = true;
    let id = `quick-${idx}`;
    if (rawItem && typeof rawItem === 'object' && !Array.isArray(rawItem)) {
      command = String(rawItem.command || '').trim();
      name = String(rawItem.name || '').trim();
      pinToTopbar = rawItem.pinToTopbar !== false;
      if (rawItem.id) id = String(rawItem.id);
    } else {
      const rawStr = String(rawItem ?? '').trim();
      if (!rawStr) return;
      if (rawStr.startsWith('{')) {
        try {
          const parsed = JSON.parse(rawStr);
          if (parsed && typeof parsed === 'object') {
            command = String(parsed.command || '').trim();
            name = String(parsed.name || '').trim();
            pinToTopbar = parsed.pinToTopbar !== false;
            if (parsed.id) id = String(parsed.id);
          }
        } catch {}
      }
      if (!command) command = rawStr;
    }
    if (!command) return;
    if (!name) name = command.split(/\s+/)[0] || t(locale, 'popover.quickCommandFallback', { index: idx + 1 });
    out.push({ id, name, command, pinToTopbar });
  });
  return out;
}

function getPermissionLabel(mode, locale = 'zh-CN') {
  switch (mode) {
    case 'plan': return t(locale, 'perm.plan');
    case 'accept-edits': return t(locale, 'perm.acceptEdits');
    case 'auto': return t(locale, 'perm.auto');
    case 'skip-permissions': return t(locale, 'perm.skipPermissions');
    default: return t(locale, 'perm.default');
  }
}

function isAbsoluteWorkspaceHint(raw) {
  const s = String(raw || '').trim();
  if (!s || s.length > 512) return false;
  if (/^file:\/\//i.test(s)) return true;
  if (/^[A-Za-z]:[\\/]/.test(s)) return true;
  if (s.startsWith('/') && !s.startsWith('//') && s.length > 1) return true;
  return false;
}

function collectClickWorkspaceContext(ctx, docRef, contextCascadeId = '') {
  const doc = docRef || globalThis.document;
  const cascadeId = String(ctx?.hostDom?.getSessionId?.() || '').trim();
  const ctxCid = String(contextCascadeId || '').trim();
  const pageUrl = String((globalThis.location && globalThis.location.href) || doc?.URL || '').trim();
  const pageTitle = String(doc?.title || '').trim();

  let activeConversationTitle = '';
  const sidebarRows = [];
  try {
    const fromHostDom = ctx?.hostDom?.getSidebarRows?.();
    if (Array.isArray(fromHostDom)) sidebarRows.push(...fromHostDom);
  } catch {}
  if (sidebarRows.length === 0 && typeof doc?.querySelectorAll === 'function') {
    try {
      const queried = doc.querySelectorAll('[data-testid="conversation-row-sidebar"]');
      if (queried) sidebarRows.push(...Array.from(queried));
    } catch {}
  }
  for (const row of sidebarRows) {
    if (!row || typeof row.getAttribute !== 'function') continue;
    const isActive = row.getAttribute('aria-selected') === 'true'
      || row.getAttribute('aria-current') === 'true'
      || row.getAttribute('data-active') === 'true'
      || row.getAttribute('data-selected') === 'true'
      || row.getAttribute('data-state') === 'active';
    if (!isActive) continue;
    const txt = String(row.textContent || '').trim().split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';
    if (txt) {
      activeConversationTitle = txt.slice(0, 200);
      break;
    }
  }

  const domPaths = [];
  const pushDomPath = (raw) => {
    const s = String(raw || '').trim();
    if (!isAbsoluteWorkspaceHint(s) || domPaths.includes(s)) return;
    if (domPaths.length < 8) domPaths.push(s);
  };

  if (typeof doc?.querySelectorAll === 'function') {
    try {
      const wsNodes = doc.querySelectorAll('[data-workspace-path], [data-workspace-uri], [data-project-path], [data-cwd]');
      for (const el of Array.from(wsNodes || [])) {
        for (const attr of ['data-workspace-path', 'data-workspace-uri', 'data-project-path', 'data-cwd']) {
          pushDomPath(el?.getAttribute?.(attr));
        }
      }
    } catch {}
    try {
      const titlebarEls = doc.querySelectorAll('[class*="@container/titlebar"] [title], [class*="@container/titlebar"] [aria-label]');
      for (const el of Array.from(titlebarEls || [])) {
        if (typeof el?.closest === 'function' && el.closest('#agy-daddy-host')) continue;
        pushDomPath(el?.getAttribute?.('title'));
        pushDomPath(el?.getAttribute?.('aria-label'));
      }
    } catch {}
  }

  const titlebarTexts = [];
  const pushTitlebarText = (raw) => {
    const s = String(raw || '').trim();
    if (!s || s.length > 120 || titlebarTexts.includes(s)) return;
    if (titlebarTexts.length < 12) titlebarTexts.push(s);
  };

  if (typeof doc?.querySelectorAll === 'function') {
    try {
      const bars = doc.querySelectorAll('[class*="@container/titlebar"]');
      for (const bar of Array.from(bars || [])) {
        if (typeof bar?.closest === 'function' && bar.closest('#agy-daddy-host')) continue;
        const leafCandidates = typeof bar.querySelectorAll === 'function'
          ? Array.from(bar.querySelectorAll('span, div, button, a, h1, h2'))
          : [];
        for (const node of leafCandidates) {
          if (typeof node?.closest === 'function' && node.closest('#agy-daddy-host')) continue;
          if (Array.isArray(node.children) && node.children.length > 0) continue;
          const txt = String(node.textContent || '').trim();
          if (txt && txt.length >= 2) pushTitlebarText(txt);
        }
        if (leafCandidates.length === 0) {
          const barText = String(bar.textContent || '').trim();
          if (barText) {
            for (const line of barText.split(/\r?\n/)) {
              if (line.trim().length >= 2) pushTitlebarText(line.trim());
            }
          }
        }
      }
    } catch {}
  }

  const workspaceNameHints = [];
  const pushWsName = (raw) => {
    const s = String(raw || '').trim();
    if (!s || s.length < 2 || s.length > 120 || workspaceNameHints.includes(s)) return;
    if (workspaceNameHints.length < 12) workspaceNameHints.push(s);
  };
  for (const t of titlebarTexts) pushWsName(t);
  if (pageTitle) {
    for (const seg of pageTitle.split(/\s+[—–\-|·]\s+|\s+-\s+/)) {
      pushWsName(seg);
    }
  }

  return {
    cascadeId: cascadeId || undefined,
    contextCascadeId: ctxCid || undefined,
    workspaceHints: {
      pageUrl,
      pageTitle,
      activeConversationTitle,
      domPaths,
      titlebarTexts,
      workspaceNameHints
    }
  };
}

/** @param {import('../../agy-daddy-host/sdk/index.d.ts').AgyRendererContext} ctx */
async function mount(ctx) {
  let settings = {
    terminalApp: 'auto',
    customTerminalPath: '',
    cliMuxHost: '',
    cliLabel: 'CLI',
    cliDefaultModel: '',
    cliPermissionMode: 'default',
    cliDefaultCommand: '',
    quickCommands: [],
    enableCodeBlockRunner: true,
    codeBlockDefaultMode: 'inline',
    codeBlockMaxOutputBytes: 262144,
    codeBlockTimeoutSec: 120,
    ...(ctx.settings.get() || {})
  };
  const quickUnits = new Map();
  const feedbackTimers = new Map();
  let contextCascadeId = '';
  let cachedHostLocale = '';
  let popoverNode = null;
  let popover = null;
  let disposedFlag = false;
  const getLocale = () => resolveLocale(ctx, cachedHostLocale, globalThis.document);
  const tr = (key, vars) => t(getLocale(), key, vars);

  const stopRunnerStyles = typeof ctx.styles?.inject === 'function'
    ? ctx.styles.inject(CODE_BLOCK_RUNNER_CSS, { scope: 'document', id: 'cli-code-block-runner-styles' })
    : () => {};
  const stopStyles = typeof ctx.styles?.inject === 'function'
    ? ctx.styles.inject(CLI_POPOVER_CSS, { scope: 'shadow', id: 'cli-popover-styles' })
    : () => {};

  const stopContextSub = typeof ctx.state?.subscribe === 'function'
    ? ctx.state.subscribe('state:context.snapshot@1', (/** @type {any} */ snap) => {
      const cid = typeof snap?.cascadeId === 'string' ? snap.cascadeId.trim() : '';
      if (cid) contextCascadeId = cid;
    })
    : () => {};

  const getCliLabel = () => String(settings.cliLabel || '').trim() || 'CLI';
  const getDefaultCommandPreview = () => String(settings.cliDefaultCommand || '').trim() || 'agy';

  const getUnitNormalTitle = (unitId) => {
    if (unitId === 'cli') return getDefaultCommandPreview();
    const rec = quickUnits.get(unitId);
    return rec ? rec.command : '';
  };

  const setUnitFeedbackTimer = (unitId, ms) => {
    const prev = feedbackTimers.get(unitId);
    if (prev) clearTimeout(prev);
    const tid = setTimeout(() => {
      feedbackTimers.delete(unitId);
      void ctx.topbar.updateUnit(unitId, { tone: '', title: getUnitNormalTitle(unitId) }).catch?.(() => {});
    }, ms);
    feedbackTimers.set(unitId, tid);
  };

  const launchCli = async (payload = {}, unitId = 'cli') => {
    const targetUnitId = unitId || 'cli';
    const prevTimer = feedbackTimers.get(targetUnitId);
    if (prevTimer) {
      clearTimeout(prevTimer);
      feedbackTimers.delete(targetUnitId);
    }
    try {
      void ctx.topbar.updateUnit(targetUnitId, { tone: 'accent' }).catch?.(() => {});
    } catch {}
    const docRef = popoverNode?.ownerDocument || globalThis.document;
    const clickCtx = collectClickWorkspaceContext(ctx, docRef, contextCascadeId);
    const body = {
      ...payload,
      ...(clickCtx.cascadeId ? { cascadeId: clickCtx.cascadeId } : {}),
      ...(clickCtx.contextCascadeId ? { contextCascadeId: clickCtx.contextCascadeId } : {}),
      workspaceHints: clickCtx.workspaceHints
    };
    try {
      /** @type {any} */
      const res = await ctx.bridge.post('/launch', body);
      if (!res || res.ok === false) {
        const errMsg = res?.error || tr('launch.failedDefault');
        console.warn('[agy-daddy.cli] launch failed:', errMsg);
        void ctx.topbar.updateUnit(targetUnitId, { tone: 'danger', title: tr('launch.failedTitle', { error: errMsg }) }).catch?.(() => {});
        setUnitFeedbackTimer(targetUnitId, 4000);
        return;
      }
      setUnitFeedbackTimer(targetUnitId, 400);
    } catch (err) {
      const errMsg = err?.message || String(err);
      console.warn('[agy-daddy.cli] launch error:', errMsg);
      void ctx.topbar.updateUnit(targetUnitId, { tone: 'danger', title: tr('launch.failedTitle', { error: errMsg }) }).catch?.(() => {});
      setUnitFeedbackTimer(targetUnitId, 4000);
    }
  };

  const renderPopover = () => {
    if (!popoverNode) return;
    const docRef = popoverNode.ownerDocument || globalThis.document;
    const locale = getLocale();
    const commands = parseQuickCommands(settings.quickCommands, locale);
    const cliLabel = getCliLabel();
    const defaultCmd = getDefaultCommandPreview();
    if (!docRef?.createElement) {
      popoverNode.textContent = [cliLabel, defaultCmd, ...commands.map((c) => `${c.name}: ${c.command}`)].join('\n');
      return;
    }
    popoverNode.textContent = '';

    const rootWrap = docRef.createElement('div');
    rootWrap.className = 'ag-cli-popover';

    const defaultCard = docRef.createElement('div');
    defaultCard.className = 'settings-card-box ag-cli-card';
    const metaRow = docRef.createElement('div');
    metaRow.className = 'ag-card-title ag-cli-head';
    const titleSpan = docRef.createElement('span');
    titleSpan.textContent = cliLabel;
    const permChip = docRef.createElement('span');
    permChip.className = 'ag-chip';
    permChip.textContent = getPermissionLabel(settings.cliPermissionMode, locale);
    metaRow.appendChild(titleSpan);
    metaRow.appendChild(permChip);
    defaultCard.appendChild(metaRow);

    const infoLine = docRef.createElement('div');
    infoLine.className = 'ag-muted ag-cli-meta';
    const parts = [t(locale, 'popover.terminal', { value: settings.terminalApp || 'auto' })];
    if (settings.cliDefaultModel) parts.push(t(locale, 'popover.model', { value: settings.cliDefaultModel }));
    if (settings.cliMuxHost) parts.push(t(locale, 'popover.ssh', { value: settings.cliMuxHost }));
    parts.push(t(locale, 'popover.command', { value: defaultCmd }));
    infoLine.textContent = parts.join(' · ');
    defaultCard.appendChild(infoLine);

    const cwdLine = docRef.createElement('div');
    cwdLine.className = 'ag-muted ag-cli-cwd';
    cwdLine.setAttribute('data-cli-workspace-preview', 'true');
    cwdLine.textContent = t(locale, 'popover.workspaceProbing');
    defaultCard.appendChild(cwdLine);
    if (typeof ctx.bridge?.post === 'function') {
      const clickCtx = collectClickWorkspaceContext(ctx, docRef, contextCascadeId);
      void ctx.bridge.post('/workspace', clickCtx).then((/** @type {any} */ wsRes) => {
        if (wsRes?.ok && wsRes.cwd) {
          cwdLine.textContent = t(locale, 'popover.workspaceDetected', { cwd: wsRes.cwd });
          cwdLine.setAttribute?.('title', wsRes.cwd);
        } else {
          cwdLine.textContent = t(locale, 'popover.workspaceFallback');
        }
      }).catch(() => {
        cwdLine.textContent = t(locale, 'popover.workspaceFallback');
      });
    }

    const launchBtn = docRef.createElement('button');
    launchBtn.type = 'button';
    launchBtn.className = 'ag-btn ag-btn-primary ag-cli-launch-btn';
    launchBtn.setAttribute('data-cli-launch-default', 'true');
    launchBtn.textContent = t(locale, 'popover.launchBtn', { label: cliLabel });
    launchBtn.addEventListener('click', () => {
      popover?.toggle?.(false);
      void launchCli({ commandName: cliLabel }, 'cli');
    });
    defaultCard.appendChild(launchBtn);
    rootWrap.appendChild(defaultCard);

    if (commands.length > 0) {
      const cmdCard = docRef.createElement('div');
      cmdCard.className = 'settings-card-box ag-cli-card';
      const cmdHead = docRef.createElement('div');
      cmdHead.className = 'ag-card-title ag-cli-head';
      const cmdTitle = docRef.createElement('span');
      cmdTitle.textContent = t(locale, 'popover.quickCommandsTitle');
      cmdHead.appendChild(cmdTitle);
      cmdCard.appendChild(cmdHead);

      const cmdList = docRef.createElement('div');
      cmdList.className = 'ag-cli-cmd-list';
      for (const cmd of commands) {
        const itemBtn = docRef.createElement('button');
        itemBtn.type = 'button';
        itemBtn.className = 'ag-btn ag-cli-cmd-btn';
        itemBtn.setAttribute('data-cli-quick-launch', cmd.id);
        itemBtn.setAttribute('title', cmd.command);
        itemBtn.textContent = `${cmd.name} (${cmd.command})`;
        itemBtn.addEventListener('click', () => {
          popover?.toggle?.(false);
          void launchCli({ rawCommand: cmd.command, commandName: cmd.name }, cmd.id);
        });
        cmdList.appendChild(itemBtn);
      }
      cmdCard.appendChild(cmdList);
      rootWrap.appendChild(cmdCard);
    }
    popoverNode.appendChild(rootWrap);
  };

  const syncQuickUnits = () => {
    const commands = parseQuickCommands(settings.quickCommands, getLocale());
    const desired = new Map();
    commands.forEach((cmd, idx) => {
      if (cmd.pinToTopbar === false) return;
      desired.set(cmd.id, {
        id: cmd.id,
        order: 41 + idx,
        label: cmd.name,
        command: cmd.command
      });
    });

    for (const [id, rec] of Array.from(quickUnits.entries())) {
      if (!desired.has(id)) {
        try { if (typeof rec.dispose === 'function') rec.dispose(); } catch {}
        quickUnits.delete(id);
      }
    }

    for (const [id, spec] of desired.entries()) {
      const existing = quickUnits.get(id);
      const clickHandler = () => {
        void launchCli({ rawCommand: spec.command, commandName: spec.label }, id);
      };
      if (existing) {
        existing.label = spec.label;
        existing.command = spec.command;
        existing.order = spec.order;
        void ctx.topbar.updateUnit(id, {
          label: spec.label,
          title: spec.command,
          order: spec.order,
          onClick: clickHandler
        });
      } else {
        const stopQuick = ctx.topbar.registerUnit({
          id,
          order: spec.order,
          label: spec.label,
          iconSvg: TERMINAL_ICON_SVG,
          title: spec.command,
          onClick: clickHandler
        });
        quickUnits.set(id, {
          dispose: stopQuick,
          label: spec.label,
          command: spec.command,
          order: spec.order
        });
      }
    }
  };

  const stopUnit = ctx.topbar.registerUnit({
    id: 'cli',
    order: 40,
    label: getCliLabel(),
    title: getDefaultCommandPreview(),
    iconSvg: TERMINAL_ICON_SVG,
    onClick() {
      const commands = parseQuickCommands(settings.quickCommands, getLocale());
      const hasMenuItems = commands.some((c) => c.pinToTopbar === false);
      if (hasMenuItems && popover) {
        popover.toggle();
      } else {
        void launchCli({ commandName: getCliLabel() }, 'cli');
      }
    }
  });

  if (typeof ctx.topbar.registerPopover === 'function') {
    popover = ctx.topbar.registerPopover({
      id: 'cli-launcher',
      anchorId: 'cli',
      title: tr('popover.title'),
      render(bodyEl) {
        popoverNode = bodyEl;
        renderPopover();
      }
    });
  }

  syncQuickUnits();

  const docRef = globalThis.document;
  const winRef = globalThis.window || globalThis;
  const useHostSharedDom = Boolean(
    typeof ctx?.events?.on === 'function'
    && docRef?.documentElement?.getAttribute?.('data-agy-shared-dom-signal') === '1'
  );
  const copyRunnerText = async (text) => {
    const ctxAny = /** @type {any} */ (ctx);
    if (typeof ctxAny.clipboard?.writeText === 'function') {
      return ctxAny.clipboard.writeText(text);
    }
    if (typeof globalThis.navigator?.clipboard?.writeText === 'function') {
      return globalThis.navigator.clipboard.writeText(text);
    }
  };
  const codeBlockRunner = docRef
    ? createCodeBlockRunner({
      doc: docRef,
      win: winRef,
      bridge: ctx.bridge,
      getSettings: () => settings,
      collectWorkspaceContext: () => collectClickWorkspaceContext(ctx, docRef, contextCascadeId),
      subscribeDomMutation: useHostSharedDom ? (cb) => ctx.events.on('host:dom-mutated@1', cb) : null,
      subscribeRunOutput: typeof ctx?.events?.on === 'function' ? (cb) => ctx.events.on('cli:run-output@1', cb) : null,
      copyText: copyRunnerText,
      getLocale
    })
    : null;

  const applyLocaleValue = (val) => {
    if (disposedFlag) return;
    const next = extractLocaleFromState(val);
    if (!next || next === cachedHostLocale) return;
    cachedHostLocale = next;
    try {
      popover?.setTitle?.(tr('popover.title'));
    } catch {}
    renderPopover();
    codeBlockRunner?.refresh?.();
  };
  if (typeof ctx?.state?.get === 'function') {
    try {
      Promise.resolve(ctx.state.get('state:host.locale@1')).then(applyLocaleValue).catch(() => {});
    } catch {}
  }
  const stopLocaleSub = typeof ctx?.state?.subscribe === 'function'
    ? ctx.state.subscribe('state:host.locale@1', applyLocaleValue)
    : () => {};

  const stopSettingsSub = ctx.settings.onChange((nextValues) => {
    if (nextValues && typeof nextValues === 'object') {
      settings = { ...settings, ...nextValues };
      void ctx.topbar.updateUnit('cli', {
        label: getCliLabel(),
        title: getDefaultCommandPreview()
      });
      syncQuickUnits();
      renderPopover();
      codeBlockRunner?.refresh?.();
    }
  });

  disposers.push(
    () => {
      disposedFlag = true;
      try { codeBlockRunner?.dispose?.(); } catch {}
    },
    () => {
      for (const tid of feedbackTimers.values()) {
        clearTimeout(tid);
      }
      feedbackTimers.clear();
    },
    () => {
      for (const rec of quickUnits.values()) {
        try { if (typeof rec.dispose === 'function') rec.dispose(); } catch {}
      }
      quickUnits.clear();
    },
    () => {
      try { popover?.dispose?.(); } catch {}
      popover = null;
      popoverNode = null;
    },
    stopUnit,
    stopSettingsSub,
    stopContextSub,
    stopLocaleSub,
    stopRunnerStyles,
    stopStyles
  );
}

function dispose() {
  for (const fn of disposers) {
    try { if (typeof fn === 'function') fn(); } catch {}
  }
  disposers = [];
}

module.exports = {
  TERMINAL_ICON_SVG,
  parseQuickCommands,
  collectClickWorkspaceContext,
  mount,
  dispose
};
