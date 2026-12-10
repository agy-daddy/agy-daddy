import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import type { ApprovalRecord } from '../types';
import {
  classifyApprovalRiskTier,
  extractApprovalCardDetails,
  formatApprovalChannel,
  formatCountdown,
  getApprovalRemainingMs,
  getExtremeRiskConfirmLabel,
} from './approvalContract';
import styles from './InlineApprovalCard.module.css';

export interface InlineApprovalCardProps {
  record: ApprovalRecord;
  canRespond: boolean;
  permissionLevel?: string;
  autoFocusReject?: boolean;
  alreadyResolvedNotice?: boolean;
  onResolve: (
    approvalId: string,
    decision: 'approved' | 'rejected',
    reason?: string,
  ) => Promise<void> | void;
  onViewDiff?: (worktreePath: string) => void;
}

function formatIsoShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export const InlineApprovalCard = React.memo(function InlineApprovalCard({
  record,
  canRespond,
  permissionLevel = 'L0',
  autoFocusReject = false,
  alreadyResolvedNotice = false,
  onResolve,
  onViewDiff,
}: InlineApprovalCardProps) {
  const { t } = useI18n();
  const rejectBtnRef = useRef<HTMLButtonElement | null>(null);
  const [reason, setReason] = useState('');
  const [extremeConfirmed, setExtremeConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState<'approved' | 'rejected' | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const isPending = record.status === 'pending';
  const riskTier = useMemo(() => classifyApprovalRiskTier(record), [record]);
  const isExtreme = riskTier === 'extreme';
  const details = useMemo(() => extractApprovalCardDetails(record), [record]);
  const remainingMs = isPending ? getApprovalRemainingMs(record.expiresAt, nowMs) : 0;
  const isExpired = isPending && remainingMs <= 0;

  useEffect(() => {
    if (!isPending) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isPending, record.expiresAt]);

  useEffect(() => {
    if (isPending && !isExtreme && autoFocusReject && canRespond && !isExpired) {
      rejectBtnRef.current?.focus();
    }
  }, [isPending, isExtreme, autoFocusReject, canRespond, isExpired, record.approvalId]);

  const riskBadgeClass =
    record.riskLevel === 'critical' || isExtreme
      ? styles.riskCritical
      : record.riskLevel === 'high'
        ? styles.riskHigh
        : styles.riskNeutral;

  const riskLabel =
    record.riskLevel === 'critical'
      ? t('approvals.riskCritical')
      : record.riskLevel === 'high'
        ? t('approvals.riskHigh')
        : record.riskLevel === 'medium'
          ? t('approvals.riskMedium')
          : t('approvals.riskLow');

  const handleAction = async (decision: 'approved' | 'rejected') => {
    if (!isPending || !canRespond || isExpired || submitting) return;
    if (decision === 'approved' && isExtreme && !extremeConfirmed) return;
    setSubmitError(null);
    setSubmitting(decision);
    try {
      await onResolve(record.approvalId, decision, reason.trim() || undefined);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(null);
    }
  };

  const renderStructuredDetails = () => {
    if (details.kind === 'git.push') {
      return (
        <div className={styles.detailsGrid} data-testid="approval-details-git-push">
          <div className={styles.detailItem}>
            <span className={styles.detailLabel}>{t('approvals.fieldRemote')}</span>
            <span className={styles.detailValue}>{details.remote}</span>
          </div>
          <div className={styles.detailItem}>
            <span className={styles.detailLabel}>{t('approvals.fieldBranch')}</span>
            <span className={`${styles.detailValue} ${details.isProtectedBranch ? styles.warnValue : ''}`}>
              {details.branch}
              {details.isProtectedBranch ? ` (${t('approvals.fieldProtectedBranch')})` : ''}
            </span>
          </div>
          {(details.force || details.forceWithLease || details.isRollback) && (
            <div className={styles.detailItem}>
              <span className={styles.detailLabel}>
                {details.isRollback
                  ? t('approvals.fieldRollback')
                  : details.forceWithLease
                    ? t('approvals.fieldForceWithLease')
                    : t('approvals.fieldForcePush')}
              </span>
              <span className={`${styles.detailValue} ${styles.warnValue}`}>{t('approvals.yes')}</span>
            </div>
          )}
          {(details.branchOid || details.remoteOid) && (
            <div className={styles.detailItem}>
              <span className={styles.detailLabel}>SHA</span>
              <span className={styles.detailValue}>
                {details.remoteOid ? `${details.remoteOid} → ` : ''}
                {details.branchOid || '—'}
              </span>
            </div>
          )}
          {details.commitSummary && (
            <div className={styles.detailItem}>
              <span className={styles.detailLabel}>{t('approvals.fieldCommit')}</span>
              <span className={styles.detailValue} title={details.commitSummary}>
                {details.commitSummary}
              </span>
            </div>
          )}
        </div>
      );
    }

    if (details.kind === 'git.merge') {
      return (
        <div className={styles.detailsGrid} data-testid="approval-details-git-merge">
          <div className={styles.detailItem}>
            <span className={styles.detailLabel}>{t('approvals.fieldSourceBranch')}</span>
            <span className={styles.detailValue}>{details.sourceBranch}</span>
          </div>
          <div className={styles.detailItem}>
            <span className={styles.detailLabel}>{t('approvals.fieldTargetBranch')}</span>
            <span className={styles.detailValue}>{details.targetBranch}</span>
          </div>
          <div className={styles.detailItem}>
            <span className={styles.detailLabel}>{t('approvals.fieldStrategy')}</span>
            <span className={styles.detailValue}>{details.strategy}</span>
          </div>
          {details.filesChanged !== null && (
            <div className={styles.detailItem}>
              <span className={styles.detailLabel}>{t('approvals.fieldDiffStats')}</span>
              <span className={styles.detailValue}>
                {details.filesChanged}f
                {details.insertions !== null ? ` +${details.insertions}` : ''}
                {details.deletions !== null ? ` -${details.deletions}` : ''}
              </span>
            </div>
          )}
          {details.conflictCount !== null && (
            <div className={styles.detailItem}>
              <span className={styles.detailLabel}>{t('approvals.fieldConflicts')}</span>
              <span className={`${styles.detailValue} ${details.conflictCount > 0 ? styles.warnValue : ''}`}>
                {details.conflictCount}
              </span>
            </div>
          )}
        </div>
      );
    }

    if (details.kind === 'git.removeWorktree') {
      return (
        <div className={styles.detailsGrid} data-testid="approval-details-git-remove-worktree">
          <div className={styles.detailItem}>
            <span className={styles.detailLabel}>{t('approvals.fieldWorktreePath')}</span>
            <span className={styles.detailValue} title={details.worktreePath}>
              {details.worktreePath || '—'}
            </span>
          </div>
          {details.branch && (
            <div className={styles.detailItem}>
              <span className={styles.detailLabel}>{t('approvals.fieldBranch')}</span>
              <span className={styles.detailValue}>{details.branch}</span>
            </div>
          )}
          <div className={styles.detailItem}>
            <span className={styles.detailLabel}>{t('approvals.fieldDirtyFiles')}</span>
            <span className={`${styles.detailValue} ${details.uncommittedCount > 0 ? styles.warnValue : ''}`}>
              {details.uncommittedCount}
            </span>
          </div>
          <div className={styles.detailItem}>
            <span className={styles.detailLabel}>{t('approvals.fieldUnpushedCommits')}</span>
            <span className={`${styles.detailValue} ${details.unpushedCount > 0 ? styles.warnValue : ''}`}>
              {details.unpushedCount}
            </span>
          </div>
          {details.force && (
            <div className={styles.detailItem}>
              <span className={styles.detailLabel}>{t('approvals.fieldForce')}</span>
              <span className={`${styles.detailValue} ${styles.warnValue}`}>{t('approvals.yes')}</span>
            </div>
          )}
        </div>
      );
    }

    if (details.kind === 'github.mergePull') {
      return (
        <div className={styles.detailsGrid} data-testid="approval-details-github-merge-pull">
          <div className={styles.detailItem}>
            <span className={styles.detailLabel}>{t('approvals.fieldPullRequest')}</span>
            <span className={styles.detailValue} title={details.title}>
              #{details.pullNumber || '?'} {details.title}
            </span>
          </div>
          <div className={styles.detailItem}>
            <span className={styles.detailLabel}>{t('approvals.fieldBranch')}</span>
            <span className={styles.detailValue}>
              {details.headBranch} → {details.baseBranch}
            </span>
          </div>
          <div className={styles.detailItem}>
            <span className={styles.detailLabel}>{t('approvals.fieldMergeMethod')}</span>
            <span className={styles.detailValue}>
              {details.mergeMethod}
              {details.deleteBranch ? ` · ${t('approvals.fieldDeleteBranch')}` : ''}
            </span>
          </div>
          <div className={styles.detailItem}>
            <span className={styles.detailLabel}>{t('approvals.fieldCiState')}</span>
            <span className={`${styles.detailValue} ${details.ciAllPassed ? styles.okValue : styles.warnValue}`}>
              {details.ciAllPassed
                ? t('approvals.ciPassed')
                : t('approvals.ciNotPassed', { state: details.ciOverallState })}
            </span>
          </div>
        </div>
      );
    }

    return (
      <>
        {details.summary && <p className={styles.summaryText}>{details.summary}</p>}
        {details.entries.length > 0 && (
          <div className={styles.detailsGrid} data-testid="approval-details-generic">
            {details.entries.map((entry) => (
              <div key={entry.key} className={styles.detailItem}>
                <span className={styles.detailLabel}>{entry.key}</span>
                <span className={styles.detailValue} title={entry.value}>
                  {entry.value}
                </span>
              </div>
            ))}
          </div>
        )}
      </>
    );
  };

  if (!isPending) {
    const channelLabel = formatApprovalChannel(record.resolution?.channel, t);
    const statusText =
      record.status === 'approved'
        ? t('approvals.resolvedApprovedBy', { channel: channelLabel })
        : record.status === 'rejected'
          ? t('approvals.resolvedRejectedBy', { channel: channelLabel })
          : record.status === 'expired'
            ? t('approvals.resolvedExpired')
            : t('approvals.resolvedCancelled');

    const statusClass =
      record.status === 'approved'
        ? styles.auditStatusApproved
        : record.status === 'rejected'
          ? styles.auditStatusRejected
          : styles.auditStatusMuted;

    return (
      <section
        className={`${styles.card} ${styles.cardResolved}`}
        data-testid={`inline-approval-card-${record.approvalId}`}
        data-approval-status={record.status}
      >
        <div className={styles.auditHeader}>
          <div className={styles.headerLeft}>
            <span className={`${styles.riskBadge} ${riskBadgeClass}`}>{riskLabel}</span>
            <span className={`${styles.auditStatus} ${statusClass}`}>{statusText}</span>
          </div>
          <span className={styles.metaPill} title={record.actionType}>
            {record.actionType}
          </span>
        </div>

        <h4 className={styles.title}>{record.title}</h4>

        <div className={styles.auditMeta}>
          {record.resolution?.actor && (
            <span>
              {t('approvals.actorLabel')}: <strong>{record.resolution.actor}</strong>
            </span>
          )}
          {record.resolvedAt && (
            <span>
              {t('approvals.resolvedAtLabel')}: {formatIsoShort(record.resolvedAt)}
            </span>
          )}
          {record.resolution?.reason && (
            <span>
              {t('approvals.reasonLabel')}: {record.resolution.reason}
            </span>
          )}
        </div>

        {alreadyResolvedNotice && (
          <div className={styles.notice} data-testid="approval-already-resolved-notice">
            {t('approvals.alreadyResolvedNotice')}
          </div>
        )}

        <details className={styles.rawPayloadDetails}>
          <summary className={styles.rawPayloadSummary}>{t('approvals.rawPayload')}</summary>
          {renderStructuredDetails()}
          <pre className={styles.rawPayloadPre}>{JSON.stringify(record.payload || {}, null, 2)}</pre>
        </details>
      </section>
    );
  }

  return (
    <section
      className={`${styles.card} ${styles.cardPending} ${isExtreme ? styles.cardExtreme : ''}`}
      data-testid={`inline-approval-card-${record.approvalId}`}
      data-approval-status="pending"
      data-risk-tier={riskTier}
    >
      <div className={styles.header}>
        <div className={styles.headerLeft}>
          <span className={`${styles.riskBadge} ${riskBadgeClass}`}>{riskLabel}</span>
          <h4 className={styles.title}>{record.title}</h4>
        </div>
        <div className={styles.headerRight}>
          <span
            className={`${styles.countdown} ${isExpired ? styles.countdownExpired : ''}`}
            data-testid={`approval-countdown-${record.approvalId}`}
          >
            {isExpired ? t('approvals.expired') : t('approvals.expiresIn', { time: formatCountdown(remainingMs) })}
          </span>
        </div>
      </div>

      <div className={styles.metaRow}>
        <span>{t('approvals.requester', { plugin: record.requesterPluginId })}</span>
        <span className={styles.metaPill}>{record.actionType}</span>
        {record.worktreePath && (
          <span className={styles.metaPill} title={record.worktreePath}>
            {record.worktreePath}
          </span>
        )}
      </div>

      {renderStructuredDetails()}

      <details className={styles.rawPayloadDetails}>
        <summary className={styles.rawPayloadSummary}>{t('approvals.rawPayload')}</summary>
        <pre className={styles.rawPayloadPre}>{JSON.stringify(record.payload || {}, null, 2)}</pre>
      </details>

      {isExtreme && (
        <label className={styles.extremeConfirmBox}>
          <input
            type="checkbox"
            checked={extremeConfirmed}
            disabled={!canRespond || isExpired || Boolean(submitting)}
            onChange={(e) => setExtremeConfirmed(e.target.checked)}
            data-testid={`approval-extreme-checkbox-${record.approvalId}`}
          />
          <span>{getExtremeRiskConfirmLabel(record, t)}</span>
        </label>
      )}

      {!canRespond && (
        <div className={styles.notice} data-testid={`approval-readonly-hint-${record.approvalId}`}>
          {t('approvals.readOnlyHint', { level: permissionLevel })}
        </div>
      )}

      {submitError && <div className={styles.notice}>{submitError}</div>}

      <div className={styles.actionsRow}>
        <input
          type="text"
          className={styles.reasonInput}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={t('approvals.reasonPlaceholder')}
          disabled={!canRespond || isExpired || Boolean(submitting)}
          aria-label={t('approvals.reasonPlaceholder')}
        />
        <div className={styles.buttonGroup}>
          {record.worktreePath && onViewDiff && (
            <button
              type="button"
              className={`${styles.btn} ${styles.btnSecondary}`}
              onClick={() => onViewDiff(record.worktreePath!)}
              data-testid={`approval-view-diff-${record.approvalId}`}
            >
              {t('approvals.viewDiff')}
            </button>
          )}
          <button
            ref={rejectBtnRef}
            type="button"
            className={`${styles.btn} ${styles.btnSecondary}`}
            disabled={!canRespond || isExpired || Boolean(submitting)}
            onClick={() => void handleAction('rejected')}
            data-testid={`approval-reject-${record.approvalId}`}
          >
            {submitting === 'rejected' ? t('approvals.submitting') : t('approvals.reject')}
          </button>
          <button
            type="button"
            className={`${styles.btn} ${isExtreme ? styles.btnDangerApprove : styles.btnApprove}`}
            disabled={!canRespond || isExpired || Boolean(submitting) || (isExtreme && !extremeConfirmed)}
            onClick={() => void handleAction('approved')}
            data-testid={`approval-approve-${record.approvalId}`}
          >
            {submitting === 'approved' ? t('approvals.submitting') : t('approvals.approve')}
          </button>
        </div>
      </div>
    </section>
  );
});
