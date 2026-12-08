import { useEffect, useState } from 'preact/hooks';
import { type TranslateFn, useI18n } from '../i18n';
import { formatApprovalCountdown, isCriticalHostApproval } from '../store/approvalUtils';
import type { HostApprovalRecord, PermissionLevel, SessionEvent } from '../types';
import { summarizeToolEvent } from './chatFilter';
import styles from './PendingFloatingCard.module.css';

export interface PendingFloatingCardProps {
  pendingEvent: SessionEvent | null;
  permissionLevel: PermissionLevel;
  onApprove: (seq: number, decision: 'allow' | 'deny') => Promise<void>;
  onAnswer: (seq: number, answers: unknown) => Promise<void>;
  onJumpToStep?: (seq: number) => void;
  hostApprovals?: HostApprovalRecord[];
  onOpenHostApproval?: (approvalId: string) => void;
}

function getPendingPreview(ev: SessionEvent, t: TranslateFn): string {
  const p = ev.payload || {};
  if (ev.kind === 'ask_question') {
    const reqInt =
      p.requestedInteraction && typeof p.requestedInteraction === 'object'
        ? (p.requestedInteraction as Record<string, unknown>)
        : null;
    const nested =
      reqInt?.interaction && typeof reqInt.interaction === 'object'
        ? (reqInt.interaction as Record<string, unknown>)
        : reqInt;
    const askObj =
      nested?.askQuestion && typeof nested.askQuestion === 'object'
        ? (nested.askQuestion as Record<string, unknown>)
        : null;
    const questions =
      (Array.isArray(p.questions) && p.questions.length > 0 && p.questions) ||
      (Array.isArray(askObj?.questions) && askObj.questions) ||
      [];
    const first = questions[0];
    if (typeof first === 'string' && first.trim()) return first.trim();
    if (first && typeof first === 'object') {
      const obj = first as Record<string, unknown>;
      const txt = String(obj.question || obj.prompt || obj.text || '').trim();
      if (txt) return txt;
    }
    return t('pending.questionFallback');
  }

  return summarizeToolEvent(ev, t);
}

export function PendingFloatingCard({
  pendingEvent,
  permissionLevel,
  onApprove,
  onJumpToStep,
  hostApprovals = [],
  onOpenHostApproval
}: PendingFloatingCardProps) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const activeHostApproval = hostApprovals.length > 0 ? hostApprovals[0] : null;

  useEffect(() => {
    if (!activeHostApproval) return undefined;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [activeHostApproval?.approvalId]);

  if (activeHostApproval) {
    const isCritical = isCriticalHostApproval(activeHostApproval);
    const countdown = formatApprovalCountdown(activeHostApproval.expiresAt, nowMs);
    const isReadOnly = permissionLevel === 'L0';
    return (
      <div
        className={`${styles.floatBar} ${isCritical ? styles.floatBarCritical : ''}`}
        data-testid="host-approval-floating-card"
        role="region"
        aria-label={t('hostApproval.sheetTitle')}
      >
        <button
          type="button"
          className={styles.infoBtn}
          onClick={() => onOpenHostApproval?.(activeHostApproval.approvalId)}
          data-testid="host-approval-floating-open"
        >
          <span
            className={`${styles.pulseDot} ${isCritical ? styles.pulseDotCritical : ''}`}
            aria-hidden="true"
          />
          <div className={styles.infoText}>
            <div className={styles.headLine}>
              <span className={`${styles.riskPill} ${isCritical ? styles.riskPillCritical : styles.riskPillHigh}`}>
                {isCritical ? t('hostApproval.criticalBadge') : t('hostApproval.highBadge')}
              </span>
              <span className={styles.actionTag}>{activeHostApproval.actionType}</span>
              <span
                className={`${styles.countdown} ${countdown.expiringSoon ? styles.countdownSoon : ''}`}
                data-testid="host-approval-floating-countdown"
              >
                {countdown.expired ? t('hostApproval.expiredTag') : countdown.label}
              </span>
              <span className={styles.queueCount} data-testid="host-approval-queue-count">
                1 / {hostApprovals.length}
              </span>
              {isReadOnly && <span className={styles.roBadge}>{t('pending.readOnlyBadge')}</span>}
            </div>
            <div className={styles.preview}>{activeHostApproval.title}</div>
          </div>
        </button>

        <div className={styles.actions}>
          <button
            type="button"
            className={`${styles.compactBtn} ${isCritical ? styles.reviewBtnCritical : styles.allowBtn}`}
            onClick={() => onOpenHostApproval?.(activeHostApproval.approvalId)}
            data-testid="host-approval-review-btn"
          >
            {t('hostApproval.reviewBtn')}
          </button>
        </div>
      </div>
    );
  }

  if (!pendingEvent) return null;

  const isReadOnly = permissionLevel === 'L0';
  const isAsk = pendingEvent.kind === 'ask_question';
  const preview = getPendingPreview(pendingEvent, t);

  const jumpToInlineCard = () => {
    if (onJumpToStep) {
      onJumpToStep(pendingEvent.seq);
      return;
    }
    if (typeof document !== 'undefined') {
      const target = document.querySelector(`[data-testid="step-card-${pendingEvent.seq}"]`);
      if (target && typeof (target as HTMLElement).scrollIntoView === 'function') {
        (target as HTMLElement).scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
  };

  const handleDecision = async (decision: 'allow' | 'deny') => {
    if (isReadOnly || busy) return;
    setBusy(true);
    try {
      await onApprove(pendingEvent.seq, decision);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className={styles.floatBar}
      data-testid="pending-floating-card"
      role="region"
      aria-label={t('pending.regionLabel')}
    >
      <button
        type="button"
        className={styles.infoBtn}
        onClick={jumpToInlineCard}
        title={t('pending.jumpTitle')}
      >
        <span className={styles.pulseDot} aria-hidden="true" />
        <div className={styles.infoText}>
          <div className={styles.headLine}>
            <span className={styles.badge}>
              {isAsk ? t('pending.askBadge') : t('pending.approvalBadge')}
            </span>
            <span className={styles.seq}>#{pendingEvent.seq}</span>
            {isReadOnly && <span className={styles.roBadge}>{t('pending.readOnlyBadge')}</span>}
          </div>
          <div className={styles.preview}>{preview}</div>
        </div>
      </button>

      <div className={styles.actions}>
        {isAsk ? (
          <button
            type="button"
            className={`${styles.compactBtn} ${styles.allowBtn}`}
            onClick={jumpToInlineCard}
            data-testid="pending-jump-answer"
          >
            {t('pending.answerBtn')}
          </button>
        ) : (
          <>
            <button
              type="button"
              className={`${styles.compactBtn} ${styles.denyBtn}`}
              disabled={isReadOnly || busy}
              aria-label={t('pending.deny')}
              onClick={() => handleDecision('deny')}
              data-testid="pending-quick-deny"
            >
              {t('pending.deny')}
            </button>
            <button
              type="button"
              className={`${styles.compactBtn} ${styles.allowBtn}`}
              disabled={isReadOnly || busy}
              aria-label={t('pending.allow')}
              onClick={() => handleDecision('allow')}
              data-testid="pending-quick-allow"
            >
              {busy ? '...' : t('pending.allow')}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
