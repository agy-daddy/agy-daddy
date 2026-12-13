'use strict';

const {
  TOPBAR_UNIT_ID,
  COMMAND_OPEN_CENTER,
  TOPIC_APPROVAL_REQUESTED,
  TOPIC_APPROVAL_RESOLVED,
  STATE_HOST_APPROVALS,
  DEFAULT_SETTINGS,
  sortPendingQueue,
  shouldAutoPopup
} = require('./constants');
const { createTranslator, formatChannelLabel, extractLocaleFromState, normalizeLocale } = require('./i18n');
const { buildTopbarBellSvg } = require('./ui/dom-helpers');
const { createApprovalModalController } = require('./ui/approval-modal');
const { createApprovalDrawerController } = require('./ui/approval-drawer');
const { createToastManager } = require('./ui/toast-manager');

let activeInstance = null;

function unwrapStateValue(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return 'value' in raw ? raw.value : raw;
}

function getActiveWorktreePath(doc, ctx) {
  if (typeof ctx?.workspace?.getActiveRoot === 'function') {
    try {
      const r = ctx.workspace.getActiveRoot();
      if (r) return String(r);
    } catch {}
  }
  const attr = doc?.body?.getAttribute?.('data-active-worktree') || doc?.documentElement?.getAttribute?.('data-active-worktree');
  return attr ? String(attr) : '';
}

/** @param {import('../../agy-daddy-host/sdk/index.d.ts').AgyRendererContext} ctx */
async function mount(ctx) {
  dispose();

  const doc = globalThis.document;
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
  const ctxAny = /** @type {any} */ (ctx);
  const nowFn = typeof ctxAny?.nowFn === 'function' ? ctxAny.nowFn : () => Date.now();
  let disposed = false;
  const disposers = [];

  /** @type {Record<string, any>} */
  let settings = {
    ...DEFAULT_SETTINGS,
    ...(ctx?.settings?.get?.() || {})
  };

  const recordsById = new Map();
  const seenEventKeys = new Set();
  let lastSyncSeq = 0;
  let syncTimer = null;

  const toastManager = createToastManager({ doc });
  disposers.push(() => toastManager.dispose());

  function getSortedPending() {
    return sortPendingQueue(Array.from(recordsById.values()), nowFn());
  }

  function getHistoryRecords() {
    return Array.from(recordsById.values())
      .filter((r) => r && r.status !== 'pending')
      .sort((a, b) => String(b.resolvedAt || b.createdAt || '').localeCompare(String(a.resolvedAt || a.createdAt || '')));
  }

  function updateTopbarBadge() {
    if (disposed || typeof ctx?.topbar?.updateUnit !== 'function') return;
    const count = getSortedPending().length;
    const label = count > 0 ? `${t('topbar.label.pending')} ${count}` : t('topbar.label.idle');
    const title = count > 0
      ? t('topbar.title.pending', { count })
      : t('topbar.title.idle');
    try {
      void ctx.topbar.updateUnit(TOPBAR_UNIT_ID, {
        label,
        title,
        iconSvg: buildTopbarBellSvg(count > 0),
        badge: count > 0 ? String(count) : null,
        tone: count > 0 ? 'danger' : ''
      });
    } catch {}
  }

  function formatResolvedToastTitle(record) {
    const channelText = formatChannelLabel(t, record.resolution?.channel);
    if (record.status === 'approved') return t('resolved.approved', { channel: channelText });
    if (record.status === 'rejected') return t('resolved.rejected', { channel: channelText });
    if (record.status === 'expired') return t('resolved.expired');
    return t('resolved.cancelled');
  }

  function advanceOrCloseModal() {
    if (disposed) return;
    const queue = getSortedPending();
    if (settings.autoCollapseOnResolve !== false && queue.length > 0) {
      modal.open(queue[0], queue);
    } else {
      modal.close();
    }
  }

  async function handleResolve(approvalId, input) {
    if (disposed || !approvalId) return;
    let res = null;
    if (typeof ctx?.bridge?.post === 'function') {
      res = await ctx.bridge.post('/approvals/resolve', { approvalId, input }).catch((err) => ({
        ok: false,
        errorCode: err?.code || 'APPROVAL_RESOLVE_FAILED',
        message: err?.message || String(err)
      }));
    } else if (typeof ctxAny?.approvals?.resolve === 'function') {
      try {
        const record = await ctxAny.approvals.resolve(approvalId, { ...input, channel: 'desktop' });
        res = { ok: true, record };
      } catch (err) {
        res = { ok: false, errorCode: err?.code || 'APPROVAL_RESOLVE_FAILED', message: err?.message || String(err) };
      }
    }

    if (res?.ok && res.record) {
      recordsById.set(res.record.approvalId, res.record);
      updateTopbarBadge();
      drawer.refresh();
      modal.showResolvedBanner(res.record, {
        collision: false,
        onComplete: advanceOrCloseModal
      });
      return;
    }

    if (res?.errorCode === 'APPROVAL_ALREADY_RESOLVED') {
      let latest = res.currentRecord || null;
      if (!latest && typeof ctx?.bridge?.post === 'function') {
        /** @type {any} */
        const fetched = await ctx.bridge.post('/approvals/get', { approvalId }).catch(() => null);
        latest = fetched?.record || null;
      }
      if (latest) {
        recordsById.set(latest.approvalId, latest);
      }
      updateTopbarBadge();
      drawer.refresh();
      modal.showResolvedBanner(
        latest || { approvalId, status: 'approved', resolution: { channel: 'host' } },
        { collision: true, onComplete: advanceOrCloseModal }
      );
    }
  }

  async function handleOpenDiff(repoHint) {
    if (!repoHint) return false;
    try {
      if (typeof ctx?.services?.call === 'function') {
        const hasViewer = typeof /** @type {any} */ (ctx.services).has === 'function'
          ? await /** @type {any} */ (ctx.services).has('viewer')
          : true;
        if (hasViewer) {
          await ctx.services.call('viewer', 'openDiffDrawer', [{ rootHint: repoHint }]);
          return true;
        }
      }
    } catch {}
    try {
      const viewerSvc = typeof ctx?.services?.get === 'function' ? ctx.services.get('viewer') : null;
      if (viewerSvc && typeof viewerSvc.openDiffDrawer === 'function') {
        await viewerSvc.openDiffDrawer({ rootHint: repoHint });
        return true;
      }
    } catch {}
    return false;
  }

  async function handleFetchInlineDiff(repoPath) {
    if (typeof ctx?.bridge?.post === 'function') {
      /** @type {any} */
      const changesRes = await ctx.bridge.post('/git/changes', { repoPath, scope: 'head' }).catch(() => null);
      if (changesRes && changesRes.ok !== false) return changesRes;
      return await ctx.bridge.post('/git/status', { repoPath }).catch(() => ({ ok: false }));
    }
    return { ok: false };
  }

  const modal = createApprovalModalController({
    doc,
    t,
    nowFn,
    onResolve: handleResolve,
    onOpenDiff: handleOpenDiff,
    onFetchInlineDiff: handleFetchInlineDiff,
    onDismissed: () => {
      updateTopbarBadge();
    },
    onNavigateQueue: (delta) => {
      const queue = getSortedPending();
      if (queue.length <= 1) return;
      const curId = modal.getCurrentApprovalId();
      const idx = queue.findIndex((r) => r.approvalId === curId);
      const nextIdx = Math.max(0, Math.min(queue.length - 1, (idx >= 0 ? idx : 0) + delta));
      modal.open(queue[nextIdx], queue);
    }
  });
  disposers.push(() => modal.dispose());

  const drawer = createApprovalDrawerController({
    doc,
    t,
    nowFn,
    getPendingQueue: getSortedPending,
    getHistoryRecords,
    onSelectPending: (rec) => {
      modal.open(rec, getSortedPending());
    },
    onRefreshHistory: async () => {
      await syncFromNode();
    },
    onFetchRecoveryPoints: async (repoPath) => {
      if (typeof ctx?.bridge?.post === 'function') {
        return await ctx.bridge.post('/git/recovery-points', { repoPath });
      }
      return { ok: false, recoveryPoints: [] };
    },
    onRestoreRecoveryPoint: async (params) => {
      if (typeof ctx?.bridge?.post === 'function') {
        return await ctx.bridge.post('/git/restore-recovery-point', params);
      }
      return { ok: false, errorCode: 'BRIDGE_UNAVAILABLE', message: 'Bridge unavailable' };
    },
    onFetchNativeGuardStatus: async () => {
      if (typeof ctx?.bridge?.post === 'function') {
        return await ctx.bridge.post('/approvals/native-guard-status', {});
      }
      return null;
    },
    onResetNativeGuard: async () => {
      if (typeof ctx?.bridge?.post === 'function') {
        return await ctx.bridge.post('/approvals/native-guard-reset', {});
      }
      return { ok: false };
    },
    onFetchPermissionDrift: async () => {
      if (typeof ctx?.bridge?.post === 'function') {
        return await ctx.bridge.post('/approvals/permission-drift', {});
      }
      return { supported: false, status: 'unavailable', drifted: false, items: [] };
    },
    onFixPermissionDrift: async () => {
      if (typeof ctx?.bridge?.post === 'function') {
        return await ctx.bridge.post('/approvals/permission-drift-fix', {});
      }
      return { ok: false, errorCode: 'BRIDGE_UNAVAILABLE', message: 'Bridge unavailable' };
    }
  });
  disposers.push(() => drawer.dispose());

  function ingestRequested(record) {
    if (!record || !record.approvalId || disposed || !settings.enabled) return;
    const dedupKey = `req:${record.approvalId}`;
    const isNew = !seenEventKeys.has(dedupKey);
    seenEventKeys.add(dedupKey);
    recordsById.set(record.approvalId, record);
    updateTopbarBadge();
    drawer.refresh();

    if (!isNew || record.status !== 'pending') return;

    const queue = getSortedPending();
    if (modal.isOpen()) {
      modal.updateQueue(queue);
      return;
    }

    const activeWt = getActiveWorktreePath(doc, ctx);
    if (shouldAutoPopup(record, { activeWorktreePath: activeWt, hasOpenModal: false, nowMs: nowFn() })) {
      modal.open(queue[0] || record, queue);
    } else if (settings.backgroundToastEnabled !== false) {
      toastManager.show({
        title: t('toast.background.title'),
        subtitle: record.title || record.actionType,
        cta: t('toast.background.cta'),
        testId: `approval-toast-${record.approvalId}`,
        onClick: () => {
          modal.open(record, getSortedPending());
        }
      });
    }
  }

  function ingestResolved(record) {
    if (!record || !record.approvalId || disposed) return;
    const dedupKey = `res:${record.approvalId}:${record.status}`;
    const isNew = !seenEventKeys.has(dedupKey);
    seenEventKeys.add(dedupKey);
    recordsById.set(record.approvalId, record);
    updateTopbarBadge();
    drawer.refresh();

    if (!isNew) return;

    if (modal.isOpen() && modal.getCurrentApprovalId() === record.approvalId) {
      modal.showResolvedBanner(record, {
        collision: false,
        onComplete: advanceOrCloseModal
      });
    } else {
      modal.updateQueue(getSortedPending());
      toastManager.show({
        title: formatResolvedToastTitle(record),
        subtitle: record.title || record.actionType,
        testId: `approval-resolved-toast-${record.approvalId}`
      });
    }
  }

  function ingestSnapshot(records = []) {
    if (!Array.isArray(records) || disposed) return;
    for (const r of records) {
      if (!r || !r.approvalId) continue;
      const prev = recordsById.get(r.approvalId);
      recordsById.set(r.approvalId, r);
      if (!prev && r.status === 'pending') {
        ingestRequested(r);
      } else if (prev && prev.status === 'pending' && r.status !== 'pending') {
        ingestResolved(r);
      }
    }
    updateTopbarBadge();
    if (modal.isOpen()) {
      modal.updateQueue(getSortedPending());
    }
    drawer.refresh();
  }

  async function syncFromNode() {
    if (disposed || typeof ctx?.bridge?.post !== 'function') return;
    try {
      /** @type {any} */
      const res = await ctx.bridge.post('/approvals/sync', { sinceSeq: lastSyncSeq });
      if (!res || res.ok === false || disposed) return;
      if (Number.isFinite(Number(res.seq)) && Number(res.seq) > lastSyncSeq) {
        lastSyncSeq = Number(res.seq);
      }
      if (Array.isArray(res.records)) {
        for (const r of res.records) {
          if (r && r.approvalId && !recordsById.has(r.approvalId)) {
            recordsById.set(r.approvalId, r);
          } else if (r && r.approvalId) {
            recordsById.set(r.approvalId, r);
          }
        }
      }
      if (Array.isArray(res.events)) {
        for (const ev of res.events) {
          if (ev.type === 'requested') ingestRequested(ev.record);
          else if (ev.type === 'resolved') ingestResolved(ev.record);
        }
      }
      updateTopbarBadge();
      if (modal.isOpen()) modal.updateQueue(getSortedPending());
      drawer.refresh();
    } catch {}
  }

  function scheduleSync() {
    if (disposed || typeof ctx?.bridge?.post !== 'function') return;
    if (syncTimer) clearTimeout(syncTimer);
    const delayMs = (getSortedPending().length > 0 || drawer.isOpen() || modal.isOpen()) ? 1500 : 4000;
    syncTimer = setTimeout(async () => {
      await syncFromNode();
      scheduleSync();
    }, delayMs);
  }
  disposers.push(() => {
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = null;
  });

  if (ctx?.topbar?.registerUnit) {
    const stopUnit = ctx.topbar.registerUnit({
      id: TOPBAR_UNIT_ID,
      order: 25,
      label: t('topbar.label.idle'),
      title: t('topbar.title.idle'),
      iconSvg: buildTopbarBellSvg(false),
      onClick() {
        drawer.toggle();
      }
    });
    if (typeof stopUnit === 'function') disposers.push(stopUnit);
  }

  if (ctxAny?.commands?.register) {
    const stopCmd = ctxAny.commands.register(COMMAND_OPEN_CENTER, () => {
      drawer.open('pending');
      return { ok: true };
    });
    if (typeof stopCmd === 'function') disposers.push(stopCmd);
  }

  if (ctx?.events?.on) {
    const unsubReq = await ctx.events.on(TOPIC_APPROVAL_REQUESTED, (payload) => ingestRequested(payload));
    if (typeof unsubReq === 'function') disposers.push(unsubReq);

    const unsubRes = await ctx.events.on(TOPIC_APPROVAL_RESOLVED, (payload) => ingestResolved(payload));
    if (typeof unsubRes === 'function') disposers.push(unsubRes);
  }

  if (ctx?.state?.subscribe) {
    const unsubState = await ctx.state.subscribe(STATE_HOST_APPROVALS, (raw) => {
      const val = unwrapStateValue(raw);
      if (val && Array.isArray(val.pending)) {
        ingestSnapshot(val.pending);
      }
    });
    if (typeof unsubState === 'function') disposers.push(unsubState);

    const applyLocaleValue = (val) => {
      if (disposed) return;
      const extracted = extractLocaleFromState(val);
      if (!extracted) return;
      const next = normalizeLocale(extracted);
      if (next === cachedHostLocale) return;
      cachedHostLocale = next;
      updateTopbarBadge();
      drawer.refresh();
      modal.refresh();
    };
    if (typeof ctx?.state?.get === 'function') {
      try {
        Promise.resolve(ctx.state.get('state:host.locale@1')).then(applyLocaleValue).catch(() => {});
      } catch {}
    }
    const unsubLocale = await ctx.state.subscribe('state:host.locale@1', applyLocaleValue);
    if (typeof unsubLocale === 'function') disposers.push(unsubLocale);
  }

  if (ctx?.settings?.onChange) {
    const unsubSettings = ctx.settings.onChange((next) => {
      if (disposed) return;
      settings = { ...DEFAULT_SETTINGS, ...(next || {}) };
      if (!settings.enabled) {
        modal.close();
        drawer.close();
      }
      updateTopbarBadge();
    });
    if (typeof unsubSettings === 'function') disposers.push(unsubSettings);
  }

  updateTopbarBadge();
  await syncFromNode();
  scheduleSync();

  activeInstance = {
    openCenter: (tab) => drawer.open(tab),
    openModalFor: (record) => modal.open(record, getSortedPending()),
    getPendingQueue: getSortedPending,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const fn of disposers) {
        try { if (typeof fn === 'function') fn(); } catch {}
      }
      disposers.length = 0;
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

function isMounted() {
  return Boolean(activeInstance);
}

module.exports = {
  mount,
  dispose,
  isMounted
};
