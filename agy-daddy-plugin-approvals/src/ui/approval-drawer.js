'use strict';

const {
  getEffectiveRiskLevel,
  getRemainingMs,
  formatCountdown
} = require('../constants');
const { formatChannelLabel } = require('../i18n');
const { DRAWER_STYLES } = require('../styles');
const { clearNode, createEl, createShadowHost } = require('./dom-helpers');
const { getRiskLabel } = require('./approval-card');

const DRAWER_HOST_ID = 'agy-approvals-drawer-host';

function createApprovalDrawerController({
  doc,
  t,
  nowFn = () => Date.now(),
  getPendingQueue,
  getHistoryRecords,
  onSelectPending,
  onRefreshHistory,
  onFetchRecoveryPoints,
  onRestoreRecoveryPoint,
  onFetchNativeGuardStatus,
  onResetNativeGuard,
  onFetchPermissionDrift,
  onFixPermissionDrift
}) {
  let host = null;
  let container = null;
  let openState = false;
  let activeTab = 'pending'; // 'pending' | 'history'
  let recoveryPoints = [];
  let recoveryFeedback = null; // { tone: 'success' | 'error', text: string }
  let confirmingRecoveryId = null;
  let restoringRecoveryId = null;
  let guardStatus = null;
  let driftStatus = null;
  let guardFeedback = null;
  let fixingDrift = false;
  let keydownHandler = null;

  function detachKeydown() {
    if (keydownHandler && typeof doc?.removeEventListener === 'function') {
      doc.removeEventListener('keydown', keydownHandler);
    }
    keydownHandler = null;
  }

  function attachKeydown() {
    if (keydownHandler || typeof doc?.addEventListener !== 'function') return;
    keydownHandler = (ev) => {
      if (ev?.key === 'Escape' && openState) {
        ev.preventDefault?.();
        close();
      }
    };
    doc.addEventListener('keydown', keydownHandler);
  }

  function removeHost() {
    if (host && host.parentNode) host.parentNode.removeChild(host);
    host = null;
    container = null;
  }

  function close() {
    openState = false;
    confirmingRecoveryId = null;
    restoringRecoveryId = null;
    recoveryFeedback = null;
    detachKeydown();
    removeHost();
  }

  async function loadRecoveryData() {
    const history = getHistoryRecords();
    const pending = getPendingQueue();
    const repoPaths = new Set();
    for (const r of [...history, ...pending]) {
      const p = r?.worktreePath || r?.payload?.repoRoot;
      if (p) repoPaths.add(p);
    }
    const allPoints = [];
    for (const repoPath of repoPaths) {
      try {
        const res = await onFetchRecoveryPoints(repoPath);
        const list = Array.isArray(res?.recoveryPoints) ? res.recoveryPoints : [];
        for (const pt of list) {
          allPoints.push({ ...pt, repoPath: res.repoRoot || repoPath });
        }
      } catch {}
    }
    allPoints.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    recoveryPoints = allPoints;
  }

  async function handleRestore(pt) {
    if (!pt || restoringRecoveryId) return;
    restoringRecoveryId = pt.id;
    recoveryFeedback = null;
    render();
    try {
      const res = await onRestoreRecoveryPoint({
        repoPath: pt.repoPath,
        recoveryId: pt.id
      });
      if (res && res.ok !== false) {
        recoveryFeedback = {
          tone: 'success',
          text: t('history.recovery.success', { id: pt.id })
        };
        confirmingRecoveryId = null;
        await loadRecoveryData();
      } else {
        const isConflict = res?.errorCode === 'GIT_RECOVERY_CONFLICT';
        recoveryFeedback = {
          tone: 'error',
          text: isConflict
            ? t('history.recovery.conflict', { message: res?.message || 'GIT_RECOVERY_CONFLICT' })
            : t('history.recovery.error', { message: res?.message || res?.errorCode || 'Unknown error' })
        };
      }
    } catch (err) {
      recoveryFeedback = {
        tone: 'error',
        text: t('history.recovery.error', { message: err?.message || String(err) })
      };
    } finally {
      restoringRecoveryId = null;
      render();
    }
  }

  function formatStatusText(status) {
    if (status === 'approved') return t('history.status.approved');
    if (status === 'rejected') return t('history.status.rejected');
    if (status === 'expired') return t('history.status.expired');
    return t('history.status.cancelled');
  }

  function renderProtectionCards(body) {
    if (!onFetchNativeGuardStatus && !onFetchPermissionDrift) return;

    if (guardFeedback) {
      body.appendChild(createEl(doc, 'div', {
        className: guardFeedback.tone === 'error' ? 'agy-a-error-box' : 'agy-a-success-box',
        text: guardFeedback.text,
        attrs: {
          role: guardFeedback.tone === 'error' ? 'alert' : 'status',
          'data-testid': 'guard-feedback'
        }
      }));
    }

    if (onFetchNativeGuardStatus) {
      const g = guardStatus?.guard || { circuitOpen: false, totalAutoApproved: 0, totalBlocked: 0, maxConsecutiveRepeats: 3 };
      const s = guardStatus?.settings || { nativeAutoApproveEnabled: false, nativeAllowInteractionTypes: ['approvalInteraction'] };
      const card = createEl(doc, 'div', {
        className: 'agy-a-list-item',
        attrs: { 'data-testid': 'native-guard-card' }
      });
      const top = createEl(doc, 'div', { className: 'agy-a-list-top' });
      top.appendChild(createEl(doc, 'span', {
        className: 'agy-a-list-title',
        text: t('guard.title')
      }));
      const badgeTone = g.circuitOpen ? 'critical' : (s.nativeAutoApproveEnabled ? 'success' : 'neutral');
      const badgeText = g.circuitOpen
        ? t('guard.badge.tripped')
        : (s.nativeAutoApproveEnabled ? t('guard.badge.active') : t('guard.badge.off'));
      top.appendChild(createEl(doc, 'span', {
        className: 'agy-a-badge',
        text: badgeText,
        attrs: { 'data-tone': badgeTone, 'data-testid': 'native-guard-badge' }
      }));
      card.appendChild(top);

      const meta = createEl(doc, 'div', { className: 'agy-a-list-meta' });
      meta.appendChild(createEl(doc, 'span', {
        className: 'agy-a-tabular',
        text: t('guard.meta.stats', {
          approved: g.totalAutoApproved || 0,
          blocked: g.totalBlocked || 0,
          limit: g.maxConsecutiveRepeats || 3
        })
      }));
      const typesList = Array.isArray(s.nativeAllowInteractionTypes) && s.nativeAllowInteractionTypes.length > 0
        ? s.nativeAllowInteractionTypes.join(', ')
        : '—';
      meta.appendChild(createEl(doc, 'span', {
        className: 'agy-a-mono',
        text: t('guard.meta.allowlist', { types: typesList })
      }));
      card.appendChild(meta);

      if (g.circuitOpen) {
        card.appendChild(createEl(doc, 'div', {
          className: 'agy-a-error-box',
          text: t('guard.tripped.banner', { reason: g.trippedReason || 'LIMIT' }),
          attrs: { role: 'alert', 'data-testid': 'native-guard-tripped-banner' }
        }));
        if (onResetNativeGuard) {
          const actions = createEl(doc, 'div', { className: 'agy-a-inline-actions' });
          actions.appendChild(createEl(doc, 'button', {
            className: 'agy-a-btn-secondary',
            type: 'button',
            text: t('guard.reset.btn'),
            attrs: { 'data-testid': 'native-guard-reset-btn' },
            onClick: async () => {
              const res = await onResetNativeGuard();
              if (res?.ok) {
                guardStatus = res;
                guardFeedback = { tone: 'success', text: t('guard.reset.done') };
                render();
              }
            }
          }));
          card.appendChild(actions);
        }
      }
      body.appendChild(card);
    }

    if (onFetchPermissionDrift) {
      const d = driftStatus || { supported: false, drifted: false, items: [] };
      const card = createEl(doc, 'div', {
        className: 'agy-a-list-item',
        attrs: { 'data-testid': 'permission-drift-card' }
      });
      const top = createEl(doc, 'div', { className: 'agy-a-list-top' });
      top.appendChild(createEl(doc, 'span', {
        className: 'agy-a-list-title',
        text: t('drift.title')
      }));
      const badgeTone = !d.supported ? 'neutral' : (d.drifted ? 'high' : 'success');
      const badgeText = !d.supported
        ? t('drift.badge.unavailable')
        : (d.drifted ? t('drift.badge.drifted') : t('drift.badge.aligned'));
      top.appendChild(createEl(doc, 'span', {
        className: 'agy-a-badge',
        text: badgeText,
        attrs: { 'data-tone': badgeTone, 'data-testid': 'permission-drift-badge' }
      }));
      card.appendChild(top);

      const meta = createEl(doc, 'div', { className: 'agy-a-list-meta' });
      if (!d.supported) {
        meta.appendChild(createEl(doc, 'span', { text: t('drift.meta.unavailable') }));
      } else if (d.drifted && Array.isArray(d.items) && d.items.length > 0) {
        const summary = d.items.map((it) => `${it.key}=${it.current}`).join(', ');
        meta.appendChild(createEl(doc, 'span', {
          className: 'agy-a-mono',
          text: t('drift.meta.detail', { items: summary })
        }));
      } else {
        meta.appendChild(createEl(doc, 'span', { text: t('drift.meta.aligned') }));
      }
      card.appendChild(meta);

      const actions = createEl(doc, 'div', { className: 'agy-a-inline-actions' });
      if (d.supported && d.drifted && onFixPermissionDrift) {
        const fixBtn = createEl(doc, 'button', {
          className: 'agy-a-btn-approve',
          type: 'button',
          text: t('drift.fix.btn'),
          attrs: { 'data-testid': 'permission-drift-fix-btn' },
          onClick: async () => {
            if (fixingDrift) return;
            fixingDrift = true;
            guardFeedback = null;
            render();
            try {
              const res = await onFixPermissionDrift();
              if (res?.ok && res.after) {
                driftStatus = res.after;
                guardFeedback = { tone: 'success', text: t('drift.fix.done') };
              } else {
                guardFeedback = { tone: 'error', text: t('drift.fix.error', { message: res?.message || res?.errorCode || 'Unknown' }) };
              }
            } finally {
              fixingDrift = false;
              render();
            }
          }
        });
        fixBtn.disabled = fixingDrift;
        actions.appendChild(fixBtn);
      }
      actions.appendChild(createEl(doc, 'button', {
        className: 'agy-a-btn-secondary',
        type: 'button',
        text: t('drift.recheck.btn'),
        attrs: { 'data-testid': 'permission-drift-recheck-btn' },
        onClick: async () => {
          driftStatus = await onFetchPermissionDrift();
          render();
        }
      }));
      card.appendChild(actions);
      body.appendChild(card);
    }
  }

  function renderPendingTab(body) {
    renderProtectionCards(body);
    const queue = getPendingQueue();
    if (queue.length === 0) {
      body.appendChild(createEl(doc, 'div', {
        className: 'agy-a-empty',
        text: t('center.empty.pending'),
        attrs: { 'data-testid': 'drawer-empty-pending' }
      }));
      return;
    }

    for (const rec of queue) {
      const risk = getEffectiveRiskLevel(rec);
      const rem = getRemainingMs(rec, nowFn());
      const btn = createEl(doc, 'button', {
        className: 'agy-a-list-item agy-a-list-item-btn',
        type: 'button',
        attrs: { 'data-testid': `drawer-pending-${rec.approvalId}` },
        onClick: () => {
          close();
          onSelectPending(rec);
        }
      });

      const top = createEl(doc, 'div', { className: 'agy-a-list-top' });
      top.appendChild(createEl(doc, 'span', {
        className: 'agy-a-list-title',
        text: rec.title || rec.actionType
      }));
      top.appendChild(createEl(doc, 'span', {
        className: 'agy-a-badge',
        text: getRiskLabel(t, risk),
        attrs: { 'data-tone': risk === 'critical' ? 'critical' : 'high' }
      }));

      const meta = createEl(doc, 'div', { className: 'agy-a-list-meta' });
      meta.appendChild(createEl(doc, 'span', { text: rec.requesterPluginId || 'host' }));
      meta.appendChild(createEl(doc, 'span', {
        className: 'agy-a-mono',
        text: rec.worktreePath || t('modal.global')
      }));
      meta.appendChild(createEl(doc, 'span', {
        className: 'agy-a-tabular',
        text: formatCountdown(rem)
      }));

      btn.appendChild(top);
      btn.appendChild(meta);
      body.appendChild(btn);
    }
  }

  function renderHistoryTab(body) {
    const history = getHistoryRecords();
    const recoveryMap = new Map(recoveryPoints.map((pt) => [pt.id, pt]));

    if (recoveryFeedback) {
      body.appendChild(createEl(doc, 'div', {
        className: recoveryFeedback.tone === 'error' ? 'agy-a-error-box' : 'agy-a-success-box',
        text: recoveryFeedback.text,
        attrs: {
          role: recoveryFeedback.tone === 'error' ? 'alert' : 'status',
          'data-testid': 'recovery-feedback'
        }
      }));
    }

    if (history.length === 0 && recoveryPoints.length === 0) {
      body.appendChild(createEl(doc, 'div', {
        className: 'agy-a-empty',
        text: t('center.empty.history'),
        attrs: { 'data-testid': 'drawer-empty-history' }
      }));
      return;
    }

    if (history.length > 0) {
      body.appendChild(createEl(doc, 'div', {
        className: 'agy-a-sec-label',
        text: t('history.section.approvals')
      }));
      for (const rec of history) {
        const item = createEl(doc, 'div', {
          className: 'agy-a-list-item',
          attrs: { 'data-testid': `drawer-history-${rec.approvalId}` }
        });
        const top = createEl(doc, 'div', { className: 'agy-a-list-top' });
        top.appendChild(createEl(doc, 'span', {
          className: 'agy-a-list-title',
          text: rec.title || rec.actionType
        }));
        const tone = rec.status === 'approved' ? 'success' : (rec.status === 'rejected' || rec.status === 'expired' ? 'critical' : 'neutral');
        top.appendChild(createEl(doc, 'span', {
          className: 'agy-a-badge',
          text: formatStatusText(rec.status),
          attrs: { 'data-tone': tone }
        }));

        const meta = createEl(doc, 'div', { className: 'agy-a-list-meta' });
        meta.appendChild(createEl(doc, 'span', {
          text: `${formatChannelLabel(t, rec.resolution?.channel)} · ${rec.resolution?.actor || 'host'}`
        }));
        if (rec.resolvedAt) {
          meta.appendChild(createEl(doc, 'span', {
            className: 'agy-a-tabular',
            text: new Date(rec.resolvedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
          }));
        }

        item.appendChild(top);
        item.appendChild(meta);

        const recPointId = rec.payload?.recoveryPointId || rec.payload?.recoveryId;
        const linkedPt = recPointId ? recoveryMap.get(recPointId) : null;
        if (linkedPt && !linkedPt.restoredAt) {
          item.appendChild(renderRecoveryControls(linkedPt));
        }

        body.appendChild(item);
      }
    }

    if (recoveryPoints.length > 0) {
      body.appendChild(createEl(doc, 'div', {
        className: 'agy-a-sec-label',
        text: t('history.section.recovery')
      }));
      for (const pt of recoveryPoints) {
        const item = createEl(doc, 'div', {
          className: 'agy-a-list-item',
          attrs: { 'data-testid': `drawer-recovery-${pt.id}` }
        });
        const top = createEl(doc, 'div', { className: 'agy-a-list-top' });
        top.appendChild(createEl(doc, 'span', {
          className: 'agy-a-list-title',
          text: pt.summary || `${pt.kind || 'snapshot'} (${pt.id})`
        }));
        if (pt.restoredAt) {
          top.appendChild(createEl(doc, 'span', {
            className: 'agy-a-badge',
            text: t('history.recovery.restored'),
            attrs: { 'data-tone': 'neutral' }
          }));
        }
        const meta = createEl(doc, 'div', { className: 'agy-a-list-meta' });
        meta.appendChild(createEl(doc, 'span', { className: 'agy-a-mono', text: pt.id }));
        meta.appendChild(createEl(doc, 'span', { className: 'agy-a-mono', text: pt.repoPath }));
        item.appendChild(top);
        item.appendChild(meta);
        if (!pt.restoredAt) {
          item.appendChild(renderRecoveryControls(pt));
        }
        body.appendChild(item);
      }
    }
  }

  function renderRecoveryControls(pt) {
    const wrap = createEl(doc, 'div', { className: 'agy-a-inline-actions' });
    if (confirmingRecoveryId === pt.id) {
      wrap.appendChild(createEl(doc, 'span', {
        className: 'agy-a-list-meta',
        text: t('history.recovery.confirm')
      }));
      const confirmBtn = createEl(doc, 'button', {
        className: 'agy-a-btn-approve',
        type: 'button',
        text: t('history.recovery.confirmBtn'),
        attrs: { 'data-danger': 'true', 'data-testid': `recovery-confirm-${pt.id}` },
        onClick: () => void handleRestore(pt)
      });
      confirmBtn.disabled = restoringRecoveryId === pt.id;
      const cancelBtn = createEl(doc, 'button', {
        className: 'agy-a-btn-secondary',
        type: 'button',
        text: t('history.recovery.cancelBtn'),
        onClick: () => {
          confirmingRecoveryId = null;
          render();
        }
      });
      wrap.appendChild(confirmBtn);
      wrap.appendChild(cancelBtn);
      return wrap;
    }

    const restoreBtn = createEl(doc, 'button', {
      className: 'agy-a-btn-secondary',
      type: 'button',
      text: t('history.recovery.restore'),
      attrs: { 'data-testid': `recovery-restore-${pt.id}` },
      onClick: () => {
        confirmingRecoveryId = pt.id;
        recoveryFeedback = null;
        render();
      }
    });
    wrap.appendChild(restoreBtn);
    return wrap;
  }

  function render() {
    if (!openState || !doc.body) return;
    if (!host) {
      const created = createShadowHost(doc, DRAWER_HOST_ID, DRAWER_STYLES);
      host = created.host;
      container = created.container;
      doc.body.appendChild(host);
    }
    clearNode(container);

    const backdrop = createEl(doc, 'div', { className: 'agy-a-drawer-backdrop' });
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) close();
    });

    const drawer = createEl(doc, 'div', {
      className: 'agy-a-drawer',
      attrs: { role: 'dialog', 'aria-label': t('center.title'), 'data-testid': 'approval-drawer' }
    });

    const head = createEl(doc, 'div', { className: 'agy-a-drawer-head' });
    head.appendChild(createEl(doc, 'h2', { className: 'agy-a-drawer-title', text: t('center.title') }));
    const headBtns = createEl(doc, 'div', { className: 'agy-a-inline-actions' });
    headBtns.appendChild(createEl(doc, 'button', {
      className: 'agy-a-close-btn',
      type: 'button',
      text: t('center.refresh'),
      attrs: { 'data-testid': 'drawer-refresh-btn' },
      onClick: () => void refreshAndRender()
    }));
    headBtns.appendChild(createEl(doc, 'button', {
      className: 'agy-a-close-btn',
      type: 'button',
      text: t('center.close'),
      attrs: { 'data-testid': 'drawer-close-btn' },
      onClick: close
    }));
    head.appendChild(headBtns);

    const pendingCount = getPendingQueue().length;
    const tabs = createEl(doc, 'div', {
      className: 'agy-a-tabs',
      attrs: { role: 'tablist' }
    });
    tabs.appendChild(createEl(doc, 'button', {
      className: 'agy-a-tab',
      type: 'button',
      text: `${t('center.tab.pending')} (${pendingCount})`,
      attrs: {
        role: 'tab',
        'aria-selected': activeTab === 'pending' ? 'true' : 'false',
        'data-testid': 'drawer-tab-pending'
      },
      onClick: () => {
        activeTab = 'pending';
        render();
      }
    }));
    tabs.appendChild(createEl(doc, 'button', {
      className: 'agy-a-tab',
      type: 'button',
      text: t('center.tab.history'),
      attrs: {
        role: 'tab',
        'aria-selected': activeTab === 'history' ? 'true' : 'false',
        'data-testid': 'drawer-tab-history'
      },
      onClick: () => {
        activeTab = 'history';
        void refreshAndRender();
      }
    }));

    const body = createEl(doc, 'div', { className: 'agy-a-drawer-body' });
    if (activeTab === 'pending') {
      renderPendingTab(body);
    } else {
      renderHistoryTab(body);
    }

    drawer.appendChild(head);
    drawer.appendChild(tabs);
    drawer.appendChild(body);
    backdrop.appendChild(drawer);
    container.appendChild(backdrop);
  }

  async function refreshAndRender() {
    await onRefreshHistory?.();
    if (onFetchNativeGuardStatus) {
      try {
        guardStatus = await onFetchNativeGuardStatus();
      } catch {}
    }
    if (onFetchPermissionDrift) {
      try {
        driftStatus = await onFetchPermissionDrift();
      } catch {}
    }
    if (activeTab === 'history') {
      await loadRecoveryData();
    }
    render();
  }

  function open(tab = 'pending') {
    openState = true;
    activeTab = tab === 'history' ? 'history' : 'pending';
    attachKeydown();
    render();
    void refreshAndRender();
  }

  function toggle(force) {
    const next = typeof force === 'boolean' ? force : !openState;
    if (next) open(activeTab);
    else close();
    return openState;
  }

  return {
    open,
    close,
    toggle,
    refresh: () => { if (openState) render(); },
    isOpen: () => openState,
    dispose: close
  };
}

module.exports = {
  createApprovalDrawerController,
  DRAWER_HOST_ID
};
