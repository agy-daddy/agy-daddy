import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { type I18nKey, type TranslateFn, useI18n } from '../i18n';
import { BottomSheet } from '../layout/BottomSheet';
import { api } from '../store/api';
import {
  type CompactDiffResult,
  formatApprovalCountdown,
  isCriticalHostApproval,
  truncateGitDiff
} from '../store/approvalUtils';
import type { HostApprovalPolicy, HostApprovalRecord, PermissionLevel } from '../types';
import styles from './HostApprovalSheet.module.css';

export interface HostApprovalSheetProps {
  approvals: HostApprovalRecord[];
  activeApprovalId: string | null;
  permissionLevel: PermissionLevel;
  policy: HostApprovalPolicy | null;
  onSelectApproval: (approvalId: string) => void;
  onClose: () => void;
  onPreflight: (
    approvalId: string,
    decision: 'approved' | 'rejected'
  ) => Promise<{
    canResolve: boolean;
    resolveNonce?: string;
    requireStepUpPin?: boolean;
    approval?: HostApprovalRecord;
    policy?: HostApprovalPolicy;
    notice?: string;
  }>;
  onResolve: (
    approvalId: string,
    payload: {
      decision: 'approved' | 'rejected';
      resolveNonce: string;
      reason?: string;
      pin?: string;
    }
  ) => Promise<{ ok: boolean; error?: string; remainingAttempts?: number }>;
  onLoadDiff?: (root: string) => Promise<string>;
}

function getCriticalWarningKeys(approval: HostApprovalRecord): I18nKey[] {
  const payload = approval.payload || {};
  const keys: I18nKey[] = [];

  if (approval.actionType === 'git.push.rollback') {
    keys.push('hostApproval.criticalWarnRollback');
  }
  if (approval.actionType === 'git.push') {
    if (payload.force === true || payload.forceWithLease === true) {
      keys.push('hostApproval.criticalWarnForcePush');
    }
    const branches = [payload.branch, payload.targetBranch, payload.remoteBranch, payload.ref]
      .map((b) => String(b || '').replace(/^refs\/heads\//i, '').replace(/^origin\//i, '').toLowerCase());
    if (payload.isProtected === true || branches.includes('main') || branches.includes('master')) {
      keys.push('hostApproval.criticalWarnProtectedBranch');
    }
  }
  if (approval.actionType === 'git.removeWorktree' || approval.actionType === 'worktree.remove') {
    keys.push('hostApproval.criticalWarnDirtyWorktree');
  }
  if (approval.actionType === 'github.mergePull') {
    const ciState = payload.ciState as { overallState?: string } | undefined;
    if (ciState?.overallState && !['success', 'green', 'passed'].includes(String(ciState.overallState).toLowerCase())) {
      keys.push('hostApproval.criticalWarnCiNotGreen');
    }
  }
  if (keys.length === 0 && isCriticalHostApproval(approval)) {
    keys.push('hostApproval.criticalWarnGeneric');
  }
  return keys;
}

interface ActionSummaryRow {
  label: string;
  value: string;
  tone?: 'danger' | 'ok';
}

function buildActionSummaryRows(approval: HostApprovalRecord, t: TranslateFn): ActionSummaryRow[] {
  const p = approval.payload || {};
  const rows: ActionSummaryRow[] = [];

  if (approval.actionType === 'git.push' || approval.actionType === 'git.push.rollback') {
    if (p.remote) rows.push({ label: t('hostApproval.summaryRemote'), value: String(p.remote) });
    const branch = p.branch || p.targetBranch || p.remoteBranch || p.ref;
    if (branch) rows.push({ label: t('hostApproval.branchLabel'), value: String(branch) });
    if (p.force === true || p.forceWithLease === true) {
      rows.push({
        label: t('hostApproval.summaryMode'),
        value: p.forceWithLease ? 'force-with-lease' : 'force',
        tone: 'danger'
      });
    }
    if (p.isProtected === true) {
      rows.push({ label: t('hostApproval.summaryProtected'), value: 'true', tone: 'danger' });
    }
    return rows;
  }

  if (approval.actionType === 'git.merge') {
    const src = p.sourceBranch || p.from || p.branch;
    const dst = p.targetBranch || p.into || p.baseBranch;
    if (src || dst) {
      rows.push({ label: t('hostApproval.summaryMerge'), value: `${String(src || '?')} -> ${String(dst || '?')}` });
    }
    if (p.strategy || p.mode) rows.push({ label: t('hostApproval.summaryStrategy'), value: String(p.strategy || p.mode) });
    if (p.conflictsCount !== undefined) {
      rows.push({
        label: t('hostApproval.summaryConflicts'),
        value: String(p.conflictsCount),
        tone: Number(p.conflictsCount) > 0 ? 'danger' : 'ok'
      });
    }
    if (p.filesChanged !== undefined) {
      rows.push({ label: t('hostApproval.summaryFiles'), value: String(p.filesChanged) });
    }
    return rows;
  }

  if (approval.actionType === 'git.removeWorktree' || approval.actionType === 'worktree.remove') {
    if (p.branch) rows.push({ label: t('hostApproval.branchLabel'), value: String(p.branch) });
    if (p.uncommittedCount !== undefined) {
      rows.push({
        label: t('hostApproval.summaryUncommitted'),
        value: String(p.uncommittedCount),
        tone: Number(p.uncommittedCount) > 0 ? 'danger' : undefined
      });
    }
    if (p.unpushedCount !== undefined) {
      rows.push({
        label: t('hostApproval.summaryUnpushed'),
        value: String(p.unpushedCount),
        tone: Number(p.unpushedCount) > 0 ? 'danger' : undefined
      });
    }
    if (p.force === true) {
      rows.push({ label: t('hostApproval.summaryForce'), value: 'true', tone: 'danger' });
    }
    return rows;
  }

  if (approval.actionType === 'github.mergePull') {
    const prNum = p.pullNumber || p.number || p.prNumber;
    if (prNum !== undefined) {
      rows.push({ label: t('hostApproval.summaryPr'), value: `#${String(prNum)}${p.prTitle ? ` ${String(p.prTitle)}` : ''}` });
    }
    if (p.baseBranch || p.targetBranch) {
      rows.push({ label: t('hostApproval.summaryTarget'), value: String(p.baseBranch || p.targetBranch) });
    }
    if (p.mergeMethod || p.method) {
      rows.push({ label: t('hostApproval.summaryMethod'), value: String(p.mergeMethod || p.method) });
    }
    const ciState = p.ciState as { overallState?: string } | undefined;
    if (ciState?.overallState) {
      const green = ['success', 'green', 'passed'].includes(String(ciState.overallState).toLowerCase());
      rows.push({
        label: t('hostApproval.summaryCi'),
        value: String(ciState.overallState),
        tone: green ? 'ok' : 'danger'
      });
    }
    return rows;
  }

  // Generic KV fallback for unknown actionType
  for (const [k, v] of Object.entries(p).slice(0, 5)) {
    if (v === null || v === undefined) continue;
    const str = typeof v === 'object' ? JSON.stringify(v) : String(v);
    rows.push({ label: k, value: str.slice(0, 120) });
  }
  return rows;
}

export function HostApprovalSheet({
  approvals,
  activeApprovalId,
  permissionLevel,
  policy,
  onSelectApproval,
  onClose,
  onPreflight,
  onResolve,
  onLoadDiff
}: HostApprovalSheetProps) {
  const { t } = useI18n();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [diffExpanded, setDiffExpanded] = useState(false);
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffData, setDiffData] = useState<CompactDiffResult | null>(null);
  const [diffUnavailable, setDiffUnavailable] = useState(false);

  const [preflightBusy, setPreflightBusy] = useState(false);
  const [confirmState, setConfirmState] = useState<{
    decision: 'approved' | 'rejected';
    resolveNonce: string;
    requireStepUpPin: boolean;
  } | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [stepUpPin, setStepUpPin] = useState('');
  const [submitBusy, setSubmitBusy] = useState(false);
  const [modalError, setModalError] = useState('');
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);

  const currentIdx = useMemo(() => {
    if (!activeApprovalId) return -1;
    const idx = approvals.findIndex((a) => a.approvalId === activeApprovalId);
    return idx >= 0 ? idx : (approvals.length > 0 ? 0 : -1);
  }, [approvals, activeApprovalId]);

  const approval = currentIdx >= 0 ? approvals[currentIdx] : null;
  const isOpen = Boolean(activeApprovalId && approval);

  useEffect(() => {
    if (!isOpen) {
      setDiffExpanded(false);
      setDiffData(null);
      setDiffUnavailable(false);
      setConfirmState(null);
      setRejectReason('');
      setStepUpPin('');
      setModalError('');
      return undefined;
    }
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [isOpen, approval?.approvalId]);

  useEffect(() => {
    if (confirmState && cancelBtnRef.current) {
      cancelBtnRef.current.focus();
    }
  }, [confirmState]);

  if (!approval || !activeApprovalId) return null;

  const isCritical = isCriticalHostApproval(approval);
  const countdown = formatApprovalCountdown(approval.expiresAt, nowMs);
  const isL0 = permissionLevel === 'L0';
  const needL2 = permissionLevel !== 'L2';
  const cfPinMissing = Boolean(policy?.cloudflarePinRequired);
  const actionDisabled = countdown.expired || needL2 || cfPinMissing || preflightBusy;
  const criticalWarnKeys = getCriticalWarningKeys(approval);
  const actionRows = buildActionSummaryRows(approval, t);

  const handleToggleDiff = async () => {
    if (diffExpanded) {
      setDiffExpanded(false);
      return;
    }
    setDiffExpanded(true);
    if (diffData || diffUnavailable) return;

    const root = String(approval.worktreePath || approval.payload?.worktreePath || approval.payload?.root || '').trim();
    if (!root) {
      setDiffUnavailable(true);
      return;
    }
    setDiffLoading(true);
    try {
      const rawDiff = onLoadDiff
        ? await onLoadDiff(root)
        : (await api.getGitDiff(root)).diffText || '';
      const parsed = truncateGitDiff(rawDiff);
      if (parsed.files.length === 0) {
        setDiffUnavailable(true);
      } else {
        setDiffData(parsed);
      }
    } catch {
      setDiffUnavailable(true);
    } finally {
      setDiffLoading(false);
    }
  };

  const handleStartDecision = async (decision: 'approved' | 'rejected') => {
    if (actionDisabled) return;
    setPreflightBusy(true);
    setModalError('');
    try {
      const pre = await onPreflight(approval.approvalId, decision);
      if (!pre.canResolve || !pre.resolveNonce) {
        return;
      }
      setRejectReason('');
      setStepUpPin('');
      setConfirmState({
        decision,
        resolveNonce: pre.resolveNonce,
        requireStepUpPin: Boolean(pre.requireStepUpPin)
      });
    } catch {
      // toast handled by store or network error
    } finally {
      setPreflightBusy(false);
    }
  };

  const handleSubmitConfirm = async () => {
    if (!confirmState || submitBusy) return;
    if (confirmState.requireStepUpPin && !stepUpPin.trim()) {
      setModalError(t('hostApproval.stepUpPinRequired'));
      return;
    }
    setSubmitBusy(true);
    setModalError('');
    try {
      const res = await onResolve(approval.approvalId, {
        decision: confirmState.decision,
        resolveNonce: confirmState.resolveNonce,
        ...(confirmState.decision === 'rejected' && rejectReason.trim()
          ? { reason: rejectReason.trim() }
          : {}),
        ...(confirmState.requireStepUpPin ? { pin: stepUpPin.trim() } : {})
      });
      if (res.ok) {
        setConfirmState(null);
      } else if (res.error === 'STEP_UP_PIN_REQUIRED') {
        setModalError(t('hostApproval.stepUpPinRequired'));
      } else if (res.error === 'INVALID_STEP_UP_PIN') {
        setModalError(
          t('hostApproval.stepUpPinInvalid', { remaining: res.remainingAttempts ?? 0 })
        );
      } else if (res.error === 'PIN_RATE_LIMITED') {
        setModalError(t('hostApproval.stepUpPinRateLimited'));
      } else if (res.error === 'APPROVAL_ALREADY_RESOLVED' || res.error === 'APPROVAL_NOT_PENDING') {
        setConfirmState(null);
      } else {
        setModalError(res.error || t('hostApproval.resolveFailed'));
      }
    } finally {
      setSubmitBusy(false);
    }
  };

  const queueSwitcher = approvals.length > 1 ? (
    <div className={styles.queueNav}>
      <button
        type="button"
        className={styles.navBtn}
        disabled={currentIdx <= 0}
        aria-label={t('hostApproval.prevItem')}
        onClick={() => onSelectApproval(approvals[currentIdx - 1].approvalId)}
        data-testid="host-approval-prev"
      >
        ‹
      </button>
      <span className={styles.queueIndex} data-testid="host-approval-sheet-queue">
        {currentIdx + 1} / {approvals.length}
      </span>
      <button
        type="button"
        className={styles.navBtn}
        disabled={currentIdx >= approvals.length - 1}
        aria-label={t('hostApproval.nextItem')}
        onClick={() => onSelectApproval(approvals[currentIdx + 1].approvalId)}
        data-testid="host-approval-next"
      >
        ›
      </button>
    </div>
  ) : undefined;

  return (
    <BottomSheet
      open={isOpen}
      title={t('hostApproval.sheetTitle')}
      headerActions={queueSwitcher}
      onClose={onClose}
      testId="host-approval-sheet"
      ariaLabel={t('hostApproval.sheetTitle')}
    >
      <div className={styles.sheetBody}>
        <div className={styles.metaHeader}>
          <span
            className={`${styles.riskBadge} ${isCritical ? styles.riskCritical : styles.riskHigh}`}
            data-testid="host-approval-risk-badge"
          >
            {isCritical ? t('hostApproval.criticalBadge') : t('hostApproval.highBadge')}
          </span>
          <span className={styles.actionPill}>{approval.actionType}</span>
          <span
            className={`${styles.countdownPill} ${countdown.expiringSoon ? styles.countdownSoon : ''}`}
            data-testid="host-approval-sheet-countdown"
          >
            {t('hostApproval.countdownLabel')}: {countdown.expired ? t('hostApproval.expiredTag') : countdown.label}
          </span>
        </div>

        <div className={styles.titleBlock}>{approval.title}</div>
        {approval.summary && <div className={styles.summaryText}>{approval.summary}</div>}

        <div className={styles.kvCard}>
          {(approval.projectName || approval.worktreePath) && (
            <div className={styles.kvRow}>
              <span className={styles.kvKey}>{t('hostApproval.projectLabel')}</span>
              <span className={styles.kvVal}>{approval.projectName || approval.worktreePath}</span>
            </div>
          )}
          {approval.worktreePath && (
            <div className={styles.kvRow}>
              <span className={styles.kvKey}>{t('hostApproval.worktreeLabel')}</span>
              <span className={styles.kvVal}>{approval.worktreePath}</span>
            </div>
          )}
          {approval.branch && (
            <div className={styles.kvRow}>
              <span className={styles.kvKey}>{t('hostApproval.branchLabel')}</span>
              <span className={styles.kvVal}>{approval.branch}</span>
            </div>
          )}
          {actionRows.map((row) => (
            <div className={styles.kvRow} key={`${row.label}:${row.value}`}>
              <span className={styles.kvKey}>{row.label}</span>
              <span
                className={`${styles.kvVal} ${
                  row.tone === 'danger' ? styles.kvValDanger : row.tone === 'ok' ? styles.kvValOk : ''
                }`}
              >
                {row.value}
              </span>
            </div>
          ))}
        </div>

        {cfPinMissing && (
          <div className={styles.policyBanner} data-testid="host-approval-cf-pin-banner">
            {t('hostApproval.cfPinRequired')}
          </div>
        )}
        {!cfPinMissing && isL0 && (
          <div className={styles.policyBanner} data-testid="host-approval-readonly-banner">
            {t('hostApproval.readOnlyL0')}
          </div>
        )}
        {!cfPinMissing && !isL0 && needL2 && (
          <div className={styles.policyBanner} data-testid="host-approval-need-l2-banner">
            {t('hostApproval.needL2', { level: permissionLevel })}
          </div>
        )}

        <button
          type="button"
          className={styles.diffToggleBtn}
          onClick={handleToggleDiff}
          data-testid="host-approval-diff-toggle"
        >
          <span>{diffExpanded ? t('hostApproval.hideDiff') : t('hostApproval.viewDiff')}</span>
          <span>{diffExpanded ? '▲' : '▼'}</span>
        </button>

        {diffExpanded && (
          <div className={styles.diffSection} data-testid="host-approval-diff-section">
            {diffLoading && <div className={styles.summaryText}>{t('hostApproval.diffLoading')}</div>}
            {!diffLoading && diffData && diffData.files.map((f) => (
              <div className={styles.diffFile} key={f.path}>
                <div className={styles.diffFileHead}>
                  <span className={styles.diffFilePath}>{f.path}</span>
                  <span className={styles.diffStats}>
                    <span className={styles.diffAddStat}>+{f.added}</span>
                    <span className={styles.diffDelStat}>-{f.removed}</span>
                  </span>
                </div>
                <pre className={styles.diffLines}>
                  {f.lines.map((line, i) => {
                    const cls = line.startsWith('+')
                      ? styles.diffLineAdd
                      : line.startsWith('-')
                        ? styles.diffLineDel
                        : line.startsWith('@@')
                          ? styles.diffLineHunk
                          : '';
                    return (
                      <div className={`${styles.diffLine} ${cls}`} key={i}>
                        {line}
                      </div>
                    );
                  })}
                </pre>
              </div>
            ))}
            {!diffLoading && diffUnavailable && (
              <div className={styles.summaryText} data-testid="host-approval-diff-fallback">
                {t('hostApproval.diffUnavailable')}
              </div>
            )}
            <details className={styles.payloadDetails}>
              <summary className={styles.payloadSummary}>{t('hostApproval.rawPayload')}</summary>
              <pre className={styles.payloadPre}>
                {JSON.stringify(approval.payload || {}, null, 2)}
              </pre>
            </details>
          </div>
        )}

        <div className={styles.stickyBar}>
          <button
            type="button"
            className={`${styles.actionBtn} ${styles.rejectBtn}`}
            disabled={actionDisabled}
            onClick={() => handleStartDecision('rejected')}
            data-testid="host-approval-reject-btn"
          >
            {t('hostApproval.rejectBtn')}
          </button>
          <button
            type="button"
            className={`${styles.actionBtn} ${isCritical ? styles.approveBtnCritical : styles.approveBtn}`}
            disabled={actionDisabled}
            onClick={() => handleStartDecision('approved')}
            data-testid="host-approval-approve-btn"
          >
            {t('hostApproval.approveBtn')}
          </button>
        </div>
      </div>

      {confirmState && (
        <div
          className={styles.confirmOverlay}
          role="alertdialog"
          aria-modal="true"
          aria-label={
            confirmState.decision === 'approved'
              ? t('hostApproval.confirmApproveTitle')
              : t('hostApproval.confirmRejectTitle')
          }
          data-testid="host-approval-confirm-modal"
        >
          <div className={styles.confirmDialog}>
            <div className={styles.confirmTitle}>
              {confirmState.decision === 'approved'
                ? t('hostApproval.confirmApproveTitle')
                : t('hostApproval.confirmRejectTitle')}
            </div>
            <div className={styles.confirmDesc}>
              {confirmState.decision === 'approved'
                ? t('hostApproval.confirmApproveDesc')
                : t('hostApproval.confirmRejectDesc')}
            </div>

            {isCritical && confirmState.decision === 'approved' && (
              <div className={styles.criticalBox} data-testid="host-approval-critical-warning">
                <div className={styles.criticalBoxTitle}>{t('hostApproval.criticalWarningTitle')}</div>
                {criticalWarnKeys.map((k) => (
                  <div className={styles.criticalBoxItem} key={k}>
                    • {t(k)}
                  </div>
                ))}
              </div>
            )}

            {confirmState.decision === 'rejected' && (
              <div className={styles.fieldGroup}>
                <label className={styles.fieldLabel} htmlFor="host-approval-reason-input">
                  {t('hostApproval.reasonLabel')}
                </label>
                <textarea
                  id="host-approval-reason-input"
                  className={styles.textareaInput}
                  value={rejectReason}
                  onInput={(e) => setRejectReason((e.target as HTMLTextAreaElement).value)}
                  placeholder={t('hostApproval.reasonPlaceholder')}
                  data-testid="host-approval-reason-input"
                />
              </div>
            )}

            {confirmState.requireStepUpPin && (
              <div className={styles.fieldGroup}>
                <label className={styles.fieldLabel} htmlFor="host-approval-pin-input">
                  {t('hostApproval.stepUpPinLabel')}
                </label>
                <input
                  id="host-approval-pin-input"
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  className={styles.textInput}
                  value={stepUpPin}
                  onInput={(e) => setStepUpPin((e.target as HTMLInputElement).value)}
                  placeholder={t('hostApproval.stepUpPinPlaceholder')}
                  data-testid="host-approval-pin-input"
                />
              </div>
            )}

            {modalError && (
              <div className={styles.pinErrorText} data-testid="host-approval-modal-error">
                {modalError}
              </div>
            )}

            <div className={styles.confirmActions}>
              <button
                ref={cancelBtnRef}
                type="button"
                autoFocus
                className={styles.cancelBtn}
                disabled={submitBusy}
                onClick={() => {
                  setConfirmState(null);
                  setModalError('');
                }}
                data-testid="host-approval-confirm-cancel"
              >
                {t('hostApproval.confirmCancel')}
              </button>
              <button
                type="button"
                className={`${styles.actionBtn} ${
                  confirmState.decision === 'approved'
                    ? (isCritical ? styles.approveBtnCritical : styles.approveBtn)
                    : styles.rejectBtn
                }`}
                disabled={submitBusy}
                onClick={handleSubmitConfirm}
                data-testid="host-approval-confirm-submit"
              >
                {submitBusy
                  ? t('hostApproval.submitting')
                  : confirmState.decision === 'approved'
                    ? t('hostApproval.confirmApproveSubmit')
                    : t('hostApproval.confirmRejectSubmit')}
              </button>
            </div>
          </div>
        </div>
      )}
    </BottomSheet>
  );
}
