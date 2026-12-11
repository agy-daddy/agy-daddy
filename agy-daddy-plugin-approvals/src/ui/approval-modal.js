'use strict';

const {
  RESOLVED_BANNER_MS,
  isExtremeRisk,
  getEffectiveRiskLevel,
  getRemainingMs,
  isExpiringSoon,
  formatCountdown,
  getExtremeConfirmCopyKey
} = require('../constants');
const { formatChannelLabel } = require('../i18n');
const { MODAL_STYLES, MINIBAR_STYLES } = require('../styles');
const { clearNode, createEl, createShadowHost } = require('./dom-helpers');
const {
  renderSpecializedCard,
  renderPayloadDetails,
  getRiskLabel,
  renderInlineDiffSummary
} = require('./approval-card');

const MODAL_HOST_ID = 'agy-approvals-modal-host';
const MINIBAR_HOST_ID = 'agy-approvals-minibar-host';

function createApprovalModalController({
  doc,
  t,
  nowFn = () => Date.now(),
  onResolve,
  onOpenDiff,
  onFetchInlineDiff,
  onDismissed,
  onNavigateQueue
}) {
  let modalHost = null;
  let modalContainer = null;
  let minibarHost = null;
  let minibarContainer = null;

  let mode = 'closed'; // 'closed' | 'modal' | 'minibar'
  let currentRecord = null;
  let queueList = [];
  let queueIndex = 0;
  let submitting = false;
  let confirmChecked = false;
  let reasonValue = '';
  let resolvedState = null; // { status, text }
  let inlineDiffState = null; // null | 'loading' | data
  let countdownTimer = null;
  let resolvedTimer = null;

  let countdownEl = null;
  let miniCountdownEl = null;

  function clearTimers() {
    if (countdownTimer) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
    if (resolvedTimer) {
      clearTimeout(resolvedTimer);
      resolvedTimer = null;
    }
  }

  function removeHosts() {
    if (modalHost && modalHost.parentNode) modalHost.parentNode.removeChild(modalHost);
    if (minibarHost && minibarHost.parentNode) minibarHost.parentNode.removeChild(minibarHost);
    modalHost = null;
    modalContainer = null;
    minibarHost = null;
    minibarContainer = null;
  }

  function close() {
    clearTimers();
    removeHosts();
    mode = 'closed';
    currentRecord = null;
    submitting = false;
    confirmChecked = false;
    reasonValue = '';
    resolvedState = null;
    inlineDiffState = null;
    countdownEl = null;
    miniCountdownEl = null;
  }

  function updateCountdownDisplay() {
    if (!currentRecord) return;
    const rem = getRemainingMs(currentRecord, nowFn());
    const text = rem <= 0
      ? t('modal.countdown.expired')
      : t('modal.countdown.remaining', { time: formatCountdown(rem) });
    const urgent = isExpiringSoon(currentRecord, nowFn());

    if (countdownEl) {
      countdownEl.textContent = text;
      countdownEl.setAttribute('data-urgent', urgent ? 'true' : 'false');
    }
    if (miniCountdownEl) {
      miniCountdownEl.textContent = text;
      miniCountdownEl.setAttribute('data-urgent', urgent ? 'true' : 'false');
    }
  }

  function startCountdownLoop() {
    if (countdownTimer) clearInterval(countdownTimer);
    updateCountdownDisplay();
    countdownTimer = setInterval(updateCountdownDisplay, 1000);
  }

  async function handleAction(decision) {
    if (!currentRecord || submitting || resolvedState) return;
    const extreme = isExtremeRisk(currentRecord);
    if (decision === 'approved' && extreme && !confirmChecked) return;

    submitting = true;
    render();
    try {
      await onResolve(currentRecord.approvalId, {
        decision,
        ...(decision === 'rejected' && reasonValue.trim() ? { reason: reasonValue.trim() } : {})
      });
    } finally {
      submitting = false;
    }
  }

  async function handleOpenDiff() {
    if (!currentRecord) return;
    const repoHint = currentRecord.worktreePath || currentRecord.payload?.repoRoot || '';
    if (!repoHint) return;

    const openedViewer = await onOpenDiff(repoHint, currentRecord);
    if (openedViewer) {
      mode = 'minibar';
      render();
      return;
    }

    inlineDiffState = 'loading';
    render();
    const res = await onFetchInlineDiff(repoHint);
    inlineDiffState = res || { ok: false };
    render();
  }

  function renderModal() {
    if (!doc.body) return;
    if (minibarHost && minibarHost.parentNode) {
      minibarHost.parentNode.removeChild(minibarHost);
      minibarHost = null;
      minibarContainer = null;
    }
    if (!modalHost) {
      const created = createShadowHost(doc, MODAL_HOST_ID, MODAL_STYLES);
      modalHost = created.host;
      modalContainer = created.container;
      doc.body.appendChild(modalHost);
    }
    clearNode(modalContainer);
    if (!currentRecord) return;

    const rec = currentRecord;
    const extreme = isExtremeRisk(rec);
    const riskLevel = getEffectiveRiskLevel(rec);
    const total = Math.max(1, queueList.length);
    const pos = Math.min(total, Math.max(1, queueIndex + 1));

    const backdrop = createEl(doc, 'div', {
      className: 'agy-a-backdrop',
      attrs: { role: 'presentation' }
    });
    const dialog = createEl(doc, 'div', {
      className: 'agy-a-dialog',
      attrs: {
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': rec.title || rec.actionType,
        'data-extreme': extreme ? 'true' : 'false'
      }
    });

    // Header
    const head = createEl(doc, 'div', { className: 'agy-a-modal-head' });
    const nav = createEl(doc, 'div', { className: 'agy-a-queue-nav' });
    const prevBtn = createEl(doc, 'button', {
      className: 'agy-a-nav-btn',
      type: 'button',
      text: t('modal.queue.prev'),
      attrs: { 'data-testid': 'approval-prev-btn' },
      onClick: () => onNavigateQueue?.(-1)
    });
    prevBtn.disabled = total <= 1 || pos <= 1 || Boolean(resolvedState);

    const posEl = createEl(doc, 'span', {
      className: 'agy-a-queue-pos agy-a-tabular',
      text: `${pos} / ${total}`,
      attrs: { 'data-testid': 'approval-queue-pos' }
    });

    const nextBtn = createEl(doc, 'button', {
      className: 'agy-a-nav-btn',
      type: 'button',
      text: t('modal.queue.next'),
      attrs: { 'data-testid': 'approval-next-btn' },
      onClick: () => onNavigateQueue?.(1)
    });
    nextBtn.disabled = total <= 1 || pos >= total || Boolean(resolvedState);

    nav.appendChild(prevBtn);
    nav.appendChild(posEl);
    nav.appendChild(nextBtn);

    const headActions = createEl(doc, 'div', { className: 'agy-a-head-actions' });
    const closeBtn = createEl(doc, 'button', {
      className: 'agy-a-close-btn',
      type: 'button',
      text: t('modal.close'),
      attrs: { 'data-testid': 'approval-close-btn' },
      onClick: () => {
        close();
        onDismissed?.();
      }
    });
    headActions.appendChild(closeBtn);
    head.appendChild(nav);
    head.appendChild(headActions);

    // Body
    const body = createEl(doc, 'div', { className: 'agy-a-modal-body' });

    const metaBar = createEl(doc, 'div', { className: 'agy-a-meta-bar' });
    const metaLeft = createEl(doc, 'div', { className: 'agy-a-meta-left' });
    metaLeft.appendChild(createEl(doc, 'span', {
      className: 'agy-a-badge',
      text: getRiskLabel(t, riskLevel),
      attrs: { 'data-tone': riskLevel === 'critical' ? 'critical' : 'high', 'data-testid': 'approval-risk-badge' }
    }));
    metaLeft.appendChild(createEl(doc, 'span', {
      className: 'agy-a-chip',
      text: `${t('modal.requester')}: ${rec.requesterPluginId || 'host'}`,
      title: rec.requesterPluginId || 'host'
    }));
    const wtText = rec.worktreePath || t('modal.global');
    metaLeft.appendChild(createEl(doc, 'span', {
      className: 'agy-a-chip agy-a-mono',
      text: wtText,
      title: wtText
    }));

    countdownEl = createEl(doc, 'span', {
      className: 'agy-a-countdown agy-a-tabular',
      attrs: { 'data-testid': 'approval-countdown' }
    });
    metaBar.appendChild(metaLeft);
    metaBar.appendChild(countdownEl);
    body.appendChild(metaBar);

    body.appendChild(createEl(doc, 'h2', {
      className: 'agy-a-title',
      text: rec.title || rec.actionType
    }));
    if (rec.summary) {
      body.appendChild(createEl(doc, 'p', {
        className: 'agy-a-summary',
        text: rec.summary
      }));
    }

    body.appendChild(renderSpecializedCard(doc, t, rec));

    // Diff action + fallback inline diff
    const repoHint = rec.worktreePath || rec.payload?.repoRoot || '';
    if (repoHint) {
      const diffRow = createEl(doc, 'div', { className: 'agy-a-inline-actions' });
      const diffBtn = createEl(doc, 'button', {
        className: 'agy-a-btn-secondary',
        type: 'button',
        text: t('modal.diff.open'),
        attrs: { 'data-testid': 'approval-diff-btn' },
        onClick: () => void handleOpenDiff()
      });
      diffBtn.disabled = Boolean(resolvedState);
      diffRow.appendChild(diffBtn);
      body.appendChild(diffRow);

      if (inlineDiffState !== null) {
        const inlineBox = createEl(doc, 'div', {
          className: 'agy-a-details',
          attrs: { 'data-testid': 'approval-inline-diff' }
        });
        if (inlineDiffState === 'loading') {
          inlineBox.appendChild(createEl(doc, 'div', {
            className: 'agy-a-payload-pre',
            text: t('modal.diff.loading')
          }));
        } else {
          renderInlineDiffSummary(doc, t, inlineBox, inlineDiffState);
        }
        body.appendChild(inlineBox);
      }
    }

    body.appendChild(renderPayloadDetails(doc, t, rec));

    // Resolved banner OR confirmation controls
    if (resolvedState) {
      body.appendChild(createEl(doc, 'div', {
        className: 'agy-a-resolved-banner',
        text: resolvedState.text,
        attrs: {
          role: 'status',
          'data-status': resolvedState.status,
          'data-testid': 'approval-resolved-banner'
        }
      }));
    } else {
      if (extreme) {
        const copySpec = getExtremeConfirmCopyKey(rec);
        const confirmLabel = createEl(doc, 'label', { className: 'agy-a-confirm-box' });
        const cb = createEl(doc, 'input', {
          type: 'checkbox',
          attrs: { 'data-testid': 'approval-extreme-checkbox' }
        });
        cb.checked = confirmChecked;
        cb.addEventListener('change', () => {
          confirmChecked = Boolean(cb.checked);
          render();
        });
        confirmLabel.appendChild(cb);
        confirmLabel.appendChild(createEl(doc, 'span', {
          className: 'agy-a-confirm-text',
          text: t(copySpec.key, copySpec.vars)
        }));
        body.appendChild(confirmLabel);
      }

      const reasonInput = createEl(doc, 'input', {
        className: 'agy-a-reason-input',
        type: 'text',
        attrs: {
          placeholder: t('modal.reason.placeholder'),
          'aria-label': t('modal.reason.label'),
          'data-testid': 'approval-reason-input'
        }
      });
      reasonInput.value = reasonValue;
      reasonInput.addEventListener('input', () => {
        reasonValue = reasonInput.value;
      });
      body.appendChild(reasonInput);
    }

    // Footer
    const foot = createEl(doc, 'div', { className: 'agy-a-modal-foot' });
    const rejectBtn = createEl(doc, 'button', {
      className: 'agy-a-btn-reject',
      type: 'button',
      text: t('modal.reject'),
      attrs: { 'data-testid': 'approval-reject-btn' },
      onClick: () => void handleAction('rejected')
    });
    rejectBtn.disabled = submitting || Boolean(resolvedState);

    const approveBtn = createEl(doc, 'button', {
      className: 'agy-a-btn-approve',
      type: 'button',
      text: submitting ? t('modal.submitting') : (extreme ? t('modal.approve.danger') : t('modal.approve')),
      attrs: {
        'data-danger': extreme ? 'true' : 'false',
        'data-testid': 'approval-approve-btn'
      },
      onClick: () => void handleAction('approved')
    });
    approveBtn.disabled = submitting || Boolean(resolvedState) || (extreme && !confirmChecked);

    foot.appendChild(rejectBtn);
    foot.appendChild(approveBtn);

    dialog.appendChild(head);
    dialog.appendChild(body);
    dialog.appendChild(foot);
    backdrop.appendChild(dialog);
    modalContainer.appendChild(backdrop);

    updateCountdownDisplay();

    // Anti-misclick: normal high-risk puts initial focus on Reject button
    if (!extreme && !resolvedState && !submitting && typeof rejectBtn.focus === 'function') {
      try { rejectBtn.focus({ preventScroll: true }); } catch {}
    }
  }

  function renderMinibar() {
    if (!doc.body) return;
    if (modalHost && modalHost.parentNode) {
      modalHost.parentNode.removeChild(modalHost);
      modalHost = null;
      modalContainer = null;
    }
    if (!minibarHost) {
      const created = createShadowHost(doc, MINIBAR_HOST_ID, MINIBAR_STYLES);
      minibarHost = created.host;
      minibarContainer = created.container;
      doc.body.appendChild(minibarHost);
    }
    clearNode(minibarContainer);
    if (!currentRecord) return;

    const rec = currentRecord;
    const extreme = isExtremeRisk(rec);

    const bar = createEl(doc, 'div', {
      className: 'agy-a-minibar',
      attrs: { role: 'region', 'aria-label': t('minibar.label'), 'data-testid': 'approval-minibar' }
    });
    const info = createEl(doc, 'div', { className: 'agy-a-minibar-info' });
    info.appendChild(createEl(doc, 'div', {
      className: 'agy-a-minibar-title',
      text: resolvedState ? resolvedState.text : (rec.title || rec.actionType)
    }));
    const sub = createEl(doc, 'div', { className: 'agy-a-minibar-sub' });
    miniCountdownEl = createEl(doc, 'span', { className: 'agy-a-tabular' });
    sub.appendChild(createEl(doc, 'span', { text: getRiskLabel(t, getEffectiveRiskLevel(rec)) }));
    sub.appendChild(miniCountdownEl);
    info.appendChild(sub);

    const actions = createEl(doc, 'div', { className: 'agy-a-minibar-actions' });
    const expandBtn = createEl(doc, 'button', {
      className: 'agy-a-mini-btn',
      type: 'button',
      text: t('minibar.expand'),
      attrs: { 'data-testid': 'minibar-expand-btn' },
      onClick: () => {
        mode = 'modal';
        render();
      }
    });
    const rejectBtn = createEl(doc, 'button', {
      className: 'agy-a-mini-btn',
      type: 'button',
      text: t('modal.reject'),
      attrs: { 'data-testid': 'minibar-reject-btn' },
      onClick: () => void handleAction('rejected')
    });
    rejectBtn.disabled = submitting || Boolean(resolvedState);

    const approveBtn = createEl(doc, 'button', {
      className: 'agy-a-mini-btn',
      type: 'button',
      text: t('modal.approve'),
      attrs: {
        'data-variant': 'approve',
        'data-danger': extreme ? 'true' : 'false',
        'data-testid': 'minibar-approve-btn'
      },
      onClick: () => {
        if (extreme && !confirmChecked) {
          mode = 'modal';
          render();
          return;
        }
        void handleAction('approved');
      }
    });
    approveBtn.disabled = submitting || Boolean(resolvedState);

    actions.appendChild(expandBtn);
    actions.appendChild(rejectBtn);
    actions.appendChild(approveBtn);

    bar.appendChild(info);
    bar.appendChild(actions);
    minibarContainer.appendChild(bar);
    updateCountdownDisplay();
  }

  function render() {
    if (mode === 'modal') {
      renderModal();
    } else if (mode === 'minibar') {
      renderMinibar();
    }
  }

  function open(record, sortedQueue = [], { preserveState = false } = {}) {
    if (!record) return;
    const isSame = currentRecord && currentRecord.approvalId === record.approvalId;
    queueList = Array.isArray(sortedQueue) ? sortedQueue : [record];
    const idx = queueList.findIndex((r) => r.approvalId === record.approvalId);
    queueIndex = idx >= 0 ? idx : 0;
    currentRecord = record;

    if (!isSame || !preserveState) {
      confirmChecked = false;
      reasonValue = '';
      resolvedState = null;
      inlineDiffState = null;
      submitting = false;
    }
    if (mode === 'closed') {
      mode = 'modal';
    }
    startCountdownLoop();
    render();
  }

  function updateQueue(sortedQueue = []) {
    queueList = Array.isArray(sortedQueue) ? sortedQueue : [];
    if (!currentRecord || mode === 'closed') return;
    const idx = queueList.findIndex((r) => r.approvalId === currentRecord.approvalId);
    if (idx >= 0) {
      queueIndex = idx;
      currentRecord = queueList[idx];
      render();
    }
  }

  /**
   * @param {any} record
   * @param {{ collision?: boolean; onComplete?: () => void }} [opts]
   */
  function showResolvedBanner(record, { collision = false, onComplete } = {}) {
    if (!currentRecord || mode === 'closed') return false;
    if (!record || record.approvalId !== currentRecord.approvalId) return false;

    clearTimers();
    const channelText = formatChannelLabel(t, record.resolution?.channel);
    let text = '';
    if (collision) {
      text = t('resolved.collision', { channel: channelText });
    } else if (record.status === 'approved') {
      text = t('resolved.approved', { channel: channelText });
    } else if (record.status === 'rejected') {
      text = t('resolved.rejected', { channel: channelText });
    } else if (record.status === 'expired') {
      text = t('resolved.expired');
    } else {
      text = t('resolved.cancelled');
    }

    resolvedState = { status: record.status || 'resolved', text };
    render();

    resolvedTimer = setTimeout(() => {
      resolvedTimer = null;
      if (typeof onComplete === 'function') {
        onComplete();
      } else {
        close();
      }
    }, RESOLVED_BANNER_MS);
    return true;
  }

  return {
    open,
    close,
    refresh: () => { if (mode !== 'closed') render(); },
    updateQueue,
    showResolvedBanner,
    isOpen: () => mode !== 'closed',
    getMode: () => mode,
    getCurrentApprovalId: () => currentRecord?.approvalId || null,
    dispose: close
  };
}

module.exports = {
  createApprovalModalController,
  MODAL_HOST_ID,
  MINIBAR_HOST_ID
};
