'use strict';

const { LIFECYCLE_UI_STYLES } = require('./styles');
const { createTranslator, extractLocaleFromState, normalizeLocale } = require('./i18n');
const { renderKanbanBoard } = require('./ui/kanban-board');
const { renderTaskPipeline, resolvePipelineTask } = require('./ui/task-pipeline');
const { renderGanttView } = require('./ui/gantt-view');

const NARROW_PANEL_WIDTH = 420;
const EXPANDED_PANEL_WIDTH = 820;
const COMPACT_VIEWPORT_MAX_WIDTH = 600;
const SHORT_VIEWPORT_MAX_HEIGHT = 560;

let activeInstance = null;

/**
 * @param {any} win
 * @param {any} doc
 * @param {any} [_panelBodyEl]
 */
function isCompactViewport(win, doc, _panelBodyEl) {
  try {
    if (doc?.documentElement?.getAttribute?.('data-agy-compact-viewport') === 'true') {
      return true;
    }
    const vw = Number(win?.innerWidth || doc?.documentElement?.clientWidth || 0);
    return vw > 0 && vw <= COMPACT_VIEWPORT_MAX_WIDTH;
  } catch {
    return false;
  }
}

function isShortViewport(win, doc) {
  try {
    if (doc?.documentElement?.getAttribute?.('data-agy-short-viewport') === 'true') {
      return true;
    }
    const vh = Number(win?.innerHeight || doc?.documentElement?.clientHeight || 0);
    return vh > 0 && vh <= SHORT_VIEWPORT_MAX_HEIGHT;
  } catch {
    return false;
  }
}

function computeExpandedWidth(win) {
  const vw = Number(win?.innerWidth) || 1280;
  return Math.max(420, Math.min(EXPANDED_PANEL_WIDTH, vw - 88));
}

function formatRepoOptionLabel(repoPath, allPaths = []) {
  const clean = String(repoPath || '').replace(/[\\/]+$/, '');
  if (!clean) return '';
  const parts = clean.split(/[\\/]/).filter(Boolean);
  const base = parts[parts.length - 1] || clean;
  const dupes = (Array.isArray(allPaths) ? allPaths : []).filter((p) => {
    const pParts = String(p || '').replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean);
    return (pParts[pParts.length - 1] || p) === base;
  });
  if (dupes.length > 1 && parts.length >= 2) {
    return `${parts[parts.length - 2]}/${base}`;
  }
  return base;
}

function formatTasksError(tasksError, t) {
  if (!tasksError) return '';
  if (tasksError.code === 'GITHUB_SERVICE_UNAVAILABLE') {
    return t('error.githubUnavailable');
  }
  if (tasksError.code === 'TASKS_FILE_CONFLICT') {
    return t('error.tasksConflict');
  }
  return String(tasksError.message || tasksError.code || '');
}

/** @param {import('../../agy-daddy-host/sdk/index.d.ts').AgyRendererContext} ctx */
async function mount(ctx) {
  dispose();

  const doc = globalThis.document;
  const win = globalThis.window;
  let cachedHostLocale = '';
  const initialLocaleVal = (() => {
    try {
      const raw = /** @type {any} */ (ctx?.state?.get?.('state:host.locale@1'));
      if (raw && typeof raw.then !== 'function') return extractLocaleFromState(raw);
    } catch {}
    return '';
  })();
  if (initialLocaleVal) cachedHostLocale = normalizeLocale(initialLocaleVal);

  const t = createTranslator(doc, { getLocale: () => cachedHostLocale });
  let disposed = false;
  const disposers = [];

  let settings = {
    drawerDefaultExpanded: false,
    maxConcurrency: 2,
    watchEnabled: false,
    ...(ctx?.settings?.get?.() || {})
  };

  let snapshot = {
    ok: true,
    repoPath: null,
    repoPaths: [],
    tasks: [],
    sessions: [],
    externalSessions: [],
    maxConcurrency: settings.maxConcurrency || 2,
    watcher: { enabled: Boolean(settings.watchEnabled) },
    recoveryPoints: []
  };

  let selectedRepoPath = '';
  let lastSessionId = '';
  let refreshDebounceTimer = null;
  let sessionWatchTimer = null;
  let isExpanded = Boolean(settings.drawerDefaultExpanded);
  let activeTab = isExpanded ? 'board' : 'pipeline';
  let activeLane = 'Plan';
  let openMoveMenuTaskId = '';
  let ganttScale = 'day';
  let ganttFilter = 'all';
  let selectedTaskId = '';
  let revertedTaskId = '';
  let busyTaskId = '';
  let busyAction = false;
  let noticeText = '';
  let noticeIsError = false;
  let justMergedTaskId = '';
  let pullChecksCache = new Map();

  let panelBodyEl = null;
  let rootEl = null;
  let rsHandle = null;

  const setNotice = (msg, isError = false) => {
    noticeText = String(msg || '');
    noticeIsError = Boolean(isError);
  };

  const getCurrentSessionId = () => {
    try {
      const hostDomAny = /** @type {any} */ (ctx?.hostDom);
      if (typeof hostDomAny?.getSessionId === 'function') {
        return String(hostDomAny.getSessionId() || '').trim();
      }
    } catch {}
    return '';
  };

  lastSessionId = getCurrentSessionId();

  const syncActiveSession = ({ forceRefresh = false } = {}) => {
    if (disposed) return false;
    const currentSid = getCurrentSessionId();
    const sessionChanged = Boolean(currentSid && currentSid !== lastSessionId);
    if (sessionChanged) {
      lastSessionId = currentSid;
      selectedRepoPath = '';
      selectedTaskId = '';
      openMoveMenuTaskId = '';
      justMergedTaskId = '';
      pullChecksCache = new Map();
      setNotice('');
      void refreshSnapshot({ repoPath: '', sessionId: currentSid });
      return true;
    }
    if (forceRefresh) {
      void refreshSnapshot();
    }
    return false;
  };

  async function refreshSnapshot(opts = {}) {
    if (disposed || !ctx?.bridge?.post) return;
    const sessionId = typeof opts.sessionId === 'string'
      ? opts.sessionId.trim()
      : getCurrentSessionId();
    if (sessionId && sessionId !== lastSessionId && typeof opts.repoPath !== 'string') {
      lastSessionId = sessionId;
      selectedRepoPath = '';
      selectedTaskId = '';
      openMoveMenuTaskId = '';
      justMergedTaskId = '';
      pullChecksCache = new Map();
    } else if (sessionId && !lastSessionId) {
      lastSessionId = sessionId;
    }
    const requestedRepoPath = typeof opts.repoPath === 'string'
      ? opts.repoPath.trim()
      : selectedRepoPath;
    const payload = {
      ...(requestedRepoPath ? { repoPath: requestedRepoPath } : {}),
      ...(sessionId ? { sessionId } : {})
    };
    try {
      /** @type {any} */
      const res = await ctx.bridge.post('/snapshot', payload);
      if (res && res.ok) {
        snapshot = res;
        const currentTask = resolvePipelineTask(snapshot.tasks, selectedTaskId);
        if (currentTask) {
          selectedTaskId = currentTask.id;
          if (currentTask.pull?.number && snapshot.repoPath) {
            void fetchPullChecks(snapshot.repoPath, currentTask.pull.number);
          }
        }
        renderPanel();
      }
    } catch {}
  }

  function scheduleRefreshSnapshot() {
    if (disposed) return;
    if (refreshDebounceTimer) clearTimeout(refreshDebounceTimer);
    refreshDebounceTimer = setTimeout(() => {
      refreshDebounceTimer = null;
      void refreshSnapshot();
    }, 150);
  }

  async function fetchPullChecks(repoPath, number) {
    if (disposed || !ctx?.bridge?.post || !repoPath || !number) return;
    try {
      /** @type {any} */
      const res = await ctx.bridge.post('/pull-checks', { repoPath, number, includeFailedLogs: true });
      if (res && res.ok) {
        pullChecksCache.set(Number(number), res);
        renderPanel();
      }
    } catch {}
  }

  async function runTransition(task, fromStage, toStage, explicitAction = '') {
    if (!ctx?.bridge?.post || !snapshot.repoPath) return;
    busyTaskId = task.id;
    busyAction = true;
    revertedTaskId = '';
    setNotice(t('board.transitioning'), false);
    renderPanel();

    try {
      /** @type {any} */
      const res = await ctx.bridge.post('/transition', {
        repoPath: snapshot.repoPath,
        taskId: task.id,
        fromStage,
        toStage,
        action: explicitAction || undefined,
        worktreePath: task.worktreePath || undefined,
        branch: task.branch || undefined,
        number: task.pull?.number || undefined
      });
      if (!res || !res.ok) {
        revertedTaskId = task.id;
        const reason = formatTasksError(
          res?.errorCode ? { code: res.errorCode, message: res.message } : null,
          t
        ) || res?.message || t('board.approvalRejected');
        setNotice(reason, true);
      } else {
        setNotice('');
        if (res.action === 'merge_pull' || res.action === 'merge_local') {
          justMergedTaskId = task.id;
        }
        await refreshSnapshot();
      }
    } catch (err) {
      revertedTaskId = task.id;
      setNotice(err?.message || t('board.approvalRejected'), true);
    } finally {
      busyTaskId = '';
      busyAction = false;
      renderPanel();
    }
  }

  async function handleOpenGuiSession(task) {
    const cascadeId = task?.hostSession?.cascadeId || task?.hostSession?.sessionId;
    if (cascadeId && ctx?.commands?.execute) {
      try {
        await ctx.commands.execute('host.openSession', cascadeId);
        return;
      } catch {}
    }
    const hostDomAny = /** @type {any} */ (ctx?.hostDom);
    if (cascadeId && hostDomAny?.openSessionSplit) {
      try {
        await hostDomAny.openSessionSplit(cascadeId);
        return;
      } catch {}
    }
    setNotice(t('pipeline.notice.noGuiSession'), true);
    renderPanel();
  }

  async function handleOpenViewerDiff(task) {
    const rootHint = task?.worktreePath || snapshot.repoPath || '';
    if (ctx?.services?.call) {
      try {
        await ctx.services.call('viewer', 'openDiffDrawer', [{ rootHint }]);
        return;
      } catch {}
    }
    if (ctx?.events?.emit) {
      void ctx.events.emit('viewer:diff-opened@1', { rootHint, source: 'lifecycle' });
    }
  }

  async function handleOpenApprovals() {
    if (ctx?.commands?.execute) {
      try {
        await ctx.commands.execute('approvals.openCenter');
      } catch {}
    }
  }

  async function handleFixCiInSession(task, checksRes) {
    const failedText = typeof checksRes?.failedLogs === 'string'
      ? checksRes.failedLogs
      : JSON.stringify(checksRes?.failedLogs || checksRes?.checks || {}, null, 2);
    const summary = `Fix CI failures for PR #${task.pull?.number || ''} (${task.branch || ''}):\n${failedText.slice(0, 1500)}`;
    const hostDomAny = /** @type {any} */ (ctx?.hostDom);
    if (hostDomAny?.insertComposerText) {
      try {
        await hostDomAny.insertComposerText(summary);
      } catch {}
    }
    if (task?.hostSession?.cascadeId && ctx?.commands?.execute) {
      try {
        await ctx.commands.execute('host.openSession', task.hostSession.cascadeId);
      } catch {}
    }
    setNotice(t('pipeline.notice.ciSummaryPrepared'), false);
    renderPanel();
  }

  async function handleRestoreRecoveryPoint(recoveryId) {
    if (!ctx?.bridge?.post || !snapshot.repoPath || !recoveryId) return;
    busyAction = true;
    renderPanel();
    try {
      /** @type {any} */
      const res = await ctx.bridge.post('/restore-recovery-point', {
        repoPath: snapshot.repoPath,
        recoveryId
      });
      if (!res || !res.ok) {
        setNotice(res?.message || t('pipeline.notice.rollbackFailed'), true);
      } else {
        setNotice(t('pipeline.notice.rollbackSuccess'), false);
        await refreshSnapshot();
      }
    } catch (err) {
      setNotice(err?.message || t('pipeline.notice.rollbackFailed'), true);
    } finally {
      busyAction = false;
      renderPanel();
    }
  }

  function applyDrawerWidth() {
    if (isCompactViewport(win, doc, panelBodyEl)) {
      if (rsHandle && typeof rsHandle.update === 'function') {
        void rsHandle.update({ panelWidth: undefined });
      } else if (ctx?.rightSidebar && typeof ctx.rightSidebar.updateEntry === 'function') {
        void ctx.rightSidebar.updateEntry('console', { panelWidth: undefined });
      }
      return;
    }
    const width = isExpanded ? computeExpandedWidth(win) : NARROW_PANEL_WIDTH;
    if (rsHandle && typeof rsHandle.update === 'function') {
      void rsHandle.update({ panelWidth: width });
    } else if (ctx?.rightSidebar && typeof ctx.rightSidebar.updateEntry === 'function') {
      void ctx.rightSidebar.updateEntry('console', { panelWidth: width });
    }
  }

  function syncViewportAttrs() {
    if (!rootEl) return;
    if (isCompactViewport(win, doc, panelBodyEl)) rootEl.setAttribute('data-compact', 'true');
    else rootEl.removeAttribute('data-compact');
    if (isShortViewport(win, doc)) rootEl.setAttribute('data-short', 'true');
    else rootEl.removeAttribute('data-short');
  }

  function renderPanel() {
    if (disposed || !panelBodyEl || !doc) return;
    if (!rootEl) {
      panelBodyEl.textContent = '';
      const styleEl = doc.createElement('style');
      styleEl.textContent = LIFECYCLE_UI_STYLES;
      panelBodyEl.appendChild(styleEl);

      rootEl = doc.createElement('div');
      rootEl.className = 'agy-lc-root';
      rootEl.setAttribute('data-expanded', isExpanded ? 'true' : 'false');
      panelBodyEl.appendChild(rootEl);
    }

    rootEl.textContent = '';
    rootEl.setAttribute('data-expanded', isExpanded ? 'true' : 'false');
    syncViewportAttrs();

    // Header bar
    const header = doc.createElement('div');
    header.className = 'agy-lc-header';

    const tabs = doc.createElement('div');
    tabs.className = 'agy-lc-tabs';
    tabs.setAttribute('role', 'tablist');

    const makeTab = (id, label, { disabled = false, title = '' } = {}) => {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'agy-lc-tab';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('data-tab', id);
      btn.setAttribute('aria-selected', activeTab === id ? 'true' : 'false');
      btn.textContent = label;
      if (title) btn.setAttribute('title', title);
      btn.disabled = disabled;
      if (!disabled) {
        btn.addEventListener('click', () => {
          activeTab = id;
          renderPanel();
        });
      }
      return btn;
    };

    tabs.appendChild(makeTab('board', t('drawer.tab.board')));
    tabs.appendChild(makeTab('gantt', t('drawer.tab.gantt')));
    tabs.appendChild(makeTab('pipeline', t('drawer.tab.pipeline')));

    const headerActions = doc.createElement('div');
    headerActions.className = 'agy-lc-header-actions';

    const expandBtn = doc.createElement('button');
    expandBtn.type = 'button';
    expandBtn.className = 'agy-lc-btn';
    expandBtn.setAttribute('data-action', 'toggle-expand');
    expandBtn.textContent = isExpanded ? t('drawer.collapse') : t('drawer.expand');
    expandBtn.addEventListener('click', () => {
      isExpanded = !isExpanded;
      activeTab = isExpanded ? 'board' : 'pipeline';
      applyDrawerWidth();
      renderPanel();
    });

    const refreshBtn = doc.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = 'agy-lc-btn';
    refreshBtn.setAttribute('data-action', 'refresh');
    refreshBtn.textContent = t('drawer.refresh');
    refreshBtn.addEventListener('click', () => {
      setNotice('');
      void refreshSnapshot();
    });

    headerActions.appendChild(expandBtn);
    headerActions.appendChild(refreshBtn);
    header.appendChild(tabs);
    header.appendChild(headerActions);
    rootEl.appendChild(header);

    const repoList = Array.isArray(snapshot?.repoPaths) && snapshot.repoPaths.length > 0
      ? snapshot.repoPaths
      : (snapshot?.repoPath ? [snapshot.repoPath] : []);
    if (repoList.length > 0) {
      const repoBar = doc.createElement('div');
      repoBar.className = 'agy-lc-repobar';

      const repoSelect = doc.createElement('select');
      repoSelect.className = 'agy-lc-select agy-lc-repo-select';
      repoSelect.setAttribute('data-action', 'select-repo');
      repoSelect.setAttribute('aria-label', t('drawer.repoSelect'));
      const currentRepo = snapshot.repoPath || repoList[0] || '';
      if (currentRepo) repoSelect.setAttribute('title', currentRepo);
      for (const rp of repoList) {
        const opt = doc.createElement('option');
        opt.value = rp;
        opt.textContent = formatRepoOptionLabel(rp, repoList);
        opt.title = rp;
        if (rp === currentRepo) opt.selected = true;
        repoSelect.appendChild(opt);
      }
      repoSelect.addEventListener('change', () => {
        const nextRepo = String(repoSelect.value || '').trim();
        if (!nextRepo || nextRepo === snapshot.repoPath) return;
        selectedRepoPath = nextRepo;
        selectedTaskId = '';
        openMoveMenuTaskId = '';
        justMergedTaskId = '';
        pullChecksCache = new Map();
        setNotice('');
        void refreshSnapshot({ repoPath: nextRepo });
      });
      repoBar.appendChild(repoSelect);

      if (repoList.length > 1) {
        const countPill = doc.createElement('span');
        countPill.className = 'agy-lc-pill';
        countPill.textContent = t('drawer.repoCount', { count: repoList.length });
        repoBar.appendChild(countPill);
      }
      rootEl.appendChild(repoBar);
    }

    const effectiveNotice = noticeText || formatTasksError(snapshot?.tasksError, t);
    const effectiveIsError = noticeText ? noticeIsError : Boolean(snapshot?.tasksError);

    if (effectiveNotice) {
      const banner = doc.createElement('div');
      banner.className = `agy-lc-banner ${effectiveIsError ? 'agy-lc-banner-error' : 'agy-lc-banner-info'}`;
      banner.setAttribute('role', effectiveIsError ? 'alert' : 'status');
      const msgSpan = doc.createElement('span');
      msgSpan.textContent = effectiveNotice;
      const closeBanner = doc.createElement('button');
      closeBanner.type = 'button';
      closeBanner.className = 'agy-lc-btn agy-lc-btn-icon';
      closeBanner.setAttribute('aria-label', t('drawer.dismissNotice'));
      closeBanner.textContent = '×';
      closeBanner.addEventListener('click', () => {
        setNotice('');
        if (snapshot?.tasksError) {
          snapshot = { ...snapshot, tasksError: null };
        }
        renderPanel();
      });
      banner.appendChild(msgSpan);
      banner.appendChild(closeBanner);
      rootEl.appendChild(banner);
    }

    const contentHost = doc.createElement('div');
    contentHost.style.display = 'flex';
    contentHost.style.flexDirection = 'column';
    contentHost.style.flex = '1 1 auto';
    contentHost.style.minHeight = '0';
    contentHost.style.minWidth = '0';
    rootEl.appendChild(contentHost);

    if (activeTab === 'board') {
      renderKanbanBoard({
        doc,
        container: contentHost,
        t,
        snapshot,
        selectedTaskId,
        revertedTaskId,
        busyTaskId,
        activeLane,
        openMoveMenuTaskId,
        onChangeLane: (lane) => {
          activeLane = lane;
          openMoveMenuTaskId = '';
          renderPanel();
        },
        onToggleMoveMenu: (taskId) => {
          openMoveMenuTaskId = taskId || '';
          renderPanel();
        },
        onSelectTask: (taskId, opts = {}) => {
          selectedTaskId = taskId;
          if (opts.openPipeline) activeTab = 'pipeline';
          const task = resolvePipelineTask(snapshot.tasks, taskId);
          if (task?.pull?.number && snapshot.repoPath) {
            void fetchPullChecks(snapshot.repoPath, task.pull.number);
          }
          renderPanel();
        },
        onTransition: (task, fromStage, toStage) => {
          void runTransition(task, fromStage, toStage);
        },
        onToggleWatcher: (nextVal) => {
          if (ctx?.settings?.update) {
            void ctx.settings.update({ watchEnabled: Boolean(nextVal) });
          }
        },
        onChangeMaxConcurrency: (nextVal) => {
          if (ctx?.settings?.update) {
            void ctx.settings.update({ maxConcurrency: nextVal });
          }
        }
      });
    } else if (activeTab === 'gantt') {
      renderGanttView({
        doc,
        container: contentHost,
        t,
        snapshot,
        selectedTaskId,
        scale: ganttScale,
        stageFilter: ganttFilter,
        pullChecksCache,
        onChangeScale: (nextScale) => {
          ganttScale = nextScale;
          renderPanel();
        },
        onChangeFilter: (nextFilter) => {
          ganttFilter = nextFilter;
          renderPanel();
        },
        onSelectTask: (taskId, opts = {}) => {
          selectedTaskId = taskId;
          if (opts.openPipeline) activeTab = 'pipeline';
          const task = resolvePipelineTask(snapshot.tasks, taskId);
          if (task?.pull?.number && snapshot.repoPath) {
            void fetchPullChecks(snapshot.repoPath, task.pull.number);
          }
          renderPanel();
        }
      });
    } else {
      const currentTask = resolvePipelineTask(snapshot.tasks, selectedTaskId);
      const prNum = currentTask?.pull?.number ? Number(currentTask.pull.number) : 0;
      renderTaskPipeline({
        doc,
        container: contentHost,
        t,
        snapshot,
        selectedTaskId,
        pullChecks: prNum ? pullChecksCache.get(prNum) : null,
        busyAction,
        showWrapup: Boolean(currentTask && justMergedTaskId === currentTask.id),
        onSelectTask: (taskId) => {
          selectedTaskId = taskId;
          const task = resolvePipelineTask(snapshot.tasks, taskId);
          if (task?.pull?.number && snapshot.repoPath) {
            void fetchPullChecks(snapshot.repoPath, task.pull.number);
          }
          renderPanel();
        },
        onAction: (task, actionName) => {
          void runTransition(task, task.stage || 'Plan', '', actionName);
        },
        onOpenGuiSession: (task) => {
          void handleOpenGuiSession(task);
        },
        onOpenViewerDiff: (task) => {
          void handleOpenViewerDiff(task);
        },
        onOpenApprovals: () => {
          void handleOpenApprovals();
        },
        onFixCiInSession: (task, checksRes) => {
          void handleFixCiInSession(task, checksRes);
        },
        onRestoreRecoveryPoint: (recoveryId) => {
          void handleRestoreRecoveryPoint(recoveryId);
        },
        onDismissWrapup: () => {
          justMergedTaskId = '';
          renderPanel();
        }
      });
    }
  }

  if (ctx?.rightSidebar?.registerEntry) {
    rsHandle = ctx.rightSidebar.registerEntry({
      id: 'console',
      label: { 'zh-CN': '项目工作流', 'zh-TW': '專案工作流', en: 'Project Workflow' },
      title: { 'zh-CN': '打开项目工作流', 'zh-TW': '開啟專案工作流', en: 'Open Project Workflow' },
      icon: '◈',
      order: 35,
      panelTitle: { 'zh-CN': '项目工作流', 'zh-TW': '專案工作流', en: 'Project Workflow' },
      panelWidth: isCompactViewport(win, doc) ? undefined : (isExpanded ? computeExpandedWidth(win) : NARROW_PANEL_WIDTH),
      render: (bodyEl, entryCtx) => {
        if (entryCtx) {
          rsHandle = {
            ...rsHandle,
            update: entryCtx.update,
            close: entryCtx.close
          };
        }
        panelBodyEl = bodyEl;
        rootEl = null;
        renderPanel();
        syncActiveSession({ forceRefresh: true });
        if (sessionWatchTimer) {
          clearInterval(sessionWatchTimer);
          sessionWatchTimer = null;
        }
        sessionWatchTimer = setInterval(() => {
          syncActiveSession();
        }, 800);
        return () => {
          if (sessionWatchTimer) {
            clearInterval(sessionWatchTimer);
            sessionWatchTimer = null;
          }
          panelBodyEl = null;
          rootEl = null;
        };
      }
    });
    if (rsHandle?.dispose) {
      disposers.push(() => rsHandle.dispose());
    }
  }

  if (ctx?.settings?.onChange) {
    disposers.push(ctx.settings.onChange((nextSettings) => {
      if (disposed) return;
      const prevExpanded = settings.drawerDefaultExpanded;
      settings = { ...settings, ...(nextSettings || {}) };
      if (nextSettings && 'drawerDefaultExpanded' in nextSettings && nextSettings.drawerDefaultExpanded !== prevExpanded) {
        isExpanded = Boolean(nextSettings.drawerDefaultExpanded);
        activeTab = isExpanded ? 'board' : 'pipeline';
        applyDrawerWidth();
      }
      void refreshSnapshot();
    }));
  }

  if (ctx?.events?.on) {
    for (const topic of [
      'lifecycle:tasks-changed@1',
      'lifecycle:session-changed@1',
      'lifecycle:pr-ci-changed@1',
      'host:worktree-sessions-changed@1',
      'host:approval-requested@1',
      'host:approval-resolved@1'
    ]) {
      disposers.push(ctx.events.on(topic, () => {
        if (!disposed) scheduleRefreshSnapshot();
      }));
    }
  }

  if (win?.addEventListener) {
    const onResize = () => {
      if (disposed) return;
      applyDrawerWidth();
      syncViewportAttrs();
    };
    const onLocationOrFocus = () => {
      if (disposed) return;
      syncActiveSession();
    };
    win.addEventListener('resize', onResize);
    win.addEventListener('popstate', onLocationOrFocus);
    win.addEventListener('hashchange', onLocationOrFocus);
    win.addEventListener('focus', onLocationOrFocus);
    disposers.push(() => {
      win.removeEventListener('resize', onResize);
      win.removeEventListener('popstate', onLocationOrFocus);
      win.removeEventListener('hashchange', onLocationOrFocus);
      win.removeEventListener('focus', onLocationOrFocus);
    });
  }

  if (ctx?.state?.subscribe) {
    const applyLocaleValue = (val) => {
      if (disposed) return;
      const extracted = extractLocaleFromState(val);
      if (!extracted) return;
      const next = normalizeLocale(extracted);
      if (next === cachedHostLocale) return;
      cachedHostLocale = next;
      renderPanel();
    };
    if (typeof ctx?.state?.get === 'function') {
      try {
        Promise.resolve(ctx.state.get('state:host.locale@1')).then(applyLocaleValue).catch(() => {});
      } catch {}
    }
    const unsubLocale = ctx.state.subscribe('state:host.locale@1', applyLocaleValue);
    if (typeof unsubLocale === 'function') disposers.push(unsubLocale);
  }

  void refreshSnapshot();

  activeInstance = {
    getState: () => ({
      isExpanded,
      activeTab,
      activeLane,
      selectedTaskId,
      selectedRepoPath,
      snapshot
    }),
    dispose() {
      if (disposed) return;
      disposed = true;
      if (refreshDebounceTimer) {
        clearTimeout(refreshDebounceTimer);
        refreshDebounceTimer = null;
      }
      if (sessionWatchTimer) {
        clearInterval(sessionWatchTimer);
        sessionWatchTimer = null;
      }
      for (const fn of disposers) {
        try { if (typeof fn === 'function') fn(); } catch {}
      }
      disposers.length = 0;
      panelBodyEl = null;
      rootEl = null;
    }
  };

  return activeInstance;
}

function dispose() {
  if (activeInstance) {
    const inst = activeInstance;
    activeInstance = null;
    inst.dispose();
  }
}

module.exports = {
  mount,
  dispose,
  NARROW_PANEL_WIDTH,
  EXPANDED_PANEL_WIDTH,
  computeExpandedWidth
};
