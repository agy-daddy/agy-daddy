import { useEffect, useMemo, useState } from 'react';
import { useI18n } from '../i18n';
import type { ApprovalRecord } from '../types';
import { InlineApprovalCard } from './InlineApprovalCard';
import styles from './ApprovalCenterDrawer.module.css';

export interface ApprovalCenterDrawerProps {
  open: boolean;
  approvals: ApprovalRecord[];
  canRespond: boolean;
  permissionLevel?: string;
  alreadyResolvedIds?: ReadonlySet<string>;
  onClose: () => void;
  onResolve: (
    approvalId: string,
    decision: 'approved' | 'rejected',
    reason?: string,
  ) => Promise<void> | void;
  onJumpToSession: (sessionId: string | null, worktreePath: string | null) => void;
  onViewDiff: (worktreePath: string) => void;
}

export function ApprovalCenterDrawer({
  open,
  approvals,
  canRespond,
  permissionLevel = 'L0',
  alreadyResolvedIds,
  onClose,
  onResolve,
  onJumpToSession,
  onViewDiff,
}: ApprovalCenterDrawerProps) {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<'pending' | 'history'>('pending');

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const pendingItems = useMemo(
    () => approvals.filter((item) => item.status === 'pending'),
    [approvals],
  );
  const historyItems = useMemo(
    () =>
      approvals
        .filter((item) => item.status !== 'pending')
        .sort((a, b) => {
          const ta = Date.parse(a.resolvedAt || a.createdAt || '') || 0;
          const tb = Date.parse(b.resolvedAt || b.createdAt || '') || 0;
          return tb - ta;
        }),
    [approvals],
  );

  if (!open) return null;

  const currentList = activeTab === 'pending' ? pendingItems : historyItems;

  return (
    <div
      className={styles.backdrop}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={t('approvals.drawerTitle')}
      data-testid="approval-center-drawer-backdrop"
    >
      <div
        className={styles.drawer}
        onClick={(e) => e.stopPropagation()}
        data-testid="approval-center-drawer"
      >
        <div className={styles.header}>
          <h3 className={styles.title}>{t('approvals.drawerTitle')}</h3>
          <button
            type="button"
            className={styles.closeBtn}
            onClick={onClose}
            data-testid="approval-drawer-close"
          >
            {t('approvals.close')}
          </button>
        </div>

        <div className={styles.tabs} role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'pending'}
            className={`${styles.tabBtn} ${activeTab === 'pending' ? styles.tabBtnActive : ''}`}
            onClick={() => setActiveTab('pending')}
            data-testid="approval-drawer-tab-pending"
          >
            <span>{t('approvals.tabPending')}</span>
            <span className={styles.tabCount}>{pendingItems.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'history'}
            className={`${styles.tabBtn} ${activeTab === 'history' ? styles.tabBtnActive : ''}`}
            onClick={() => setActiveTab('history')}
            data-testid="approval-drawer-tab-history"
          >
            <span>{t('approvals.tabHistory')}</span>
            <span className={styles.tabCount}>{historyItems.length}</span>
          </button>
        </div>

        <div className={styles.body} data-testid="approval-drawer-body">
          {currentList.length === 0 ? (
            <div className={styles.empty} data-testid="approval-drawer-empty">
              {activeTab === 'pending' ? t('approvals.emptyPending') : t('approvals.emptyHistory')}
            </div>
          ) : (
            currentList.map((record) => (
              <div key={record.approvalId} className={styles.itemWrap}>
                <div className={styles.itemScopeBar}>
                  <span>
                    {record.sessionId
                      ? t('approvals.sessionScope', { id: record.sessionId.slice(0, 12) })
                      : record.worktreePath || t('approvals.globalScope')}
                  </span>
                  {(record.sessionId || record.worktreePath) && (
                    <button
                      type="button"
                      className={styles.jumpBtn}
                      onClick={() => {
                        onJumpToSession(record.sessionId, record.worktreePath);
                        onClose();
                      }}
                      data-testid={`approval-jump-${record.approvalId}`}
                    >
                      {t('approvals.jumpToSession')}
                    </button>
                  )}
                </div>
                <InlineApprovalCard
                  record={record}
                  canRespond={canRespond}
                  permissionLevel={permissionLevel}
                  alreadyResolvedNotice={alreadyResolvedIds?.has(record.approvalId)}
                  onResolve={onResolve}
                  onViewDiff={(wtPath) => {
                    onViewDiff(wtPath);
                    onClose();
                  }}
                />
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
