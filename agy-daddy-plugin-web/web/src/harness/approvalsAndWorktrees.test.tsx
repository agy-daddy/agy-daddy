import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n';
import type { ApprovalRecord, ProjectItem, SessionSummary, WorktreeDto } from '../types';
import { ApprovalCenterDrawer } from './ApprovalCenterDrawer';
import {
  classifyApprovalRiskTier,
  extractApprovalCardDetails,
} from './approvalContract';
import { InlineApprovalCard } from './InlineApprovalCard';
import { computeWorktreeRingStatus, WorktreeSubgroupItem } from './WorktreeSubgroupItem';

function makeRecord(overrides: Partial<ApprovalRecord> = {}): ApprovalRecord {
  return {
    approvalId: 'apr_test_1',
    actionType: 'git.merge',
    riskLevel: 'high',
    title: 'Merge feat/ui into dev',
    summary: 'Merge feat/ui -> dev',
    payload: { sourceBranch: 'feat/ui', targetBranch: 'dev', noFf: true },
    requesterPluginId: 'agy-daddy.git',
    worktreePath: '/workspace/demo-app',
    sessionId: 'sess-1',
    status: 'pending',
    createdAt: '2026-12-08T10:00:00.000Z',
    expiresAt: new Date(Date.now() + 180_000).toISOString(),
    resolvedAt: null,
    resolution: null,
    ...overrides,
  };
}

describe('approvalContract', () => {
  it('classifies extreme vs standard risk tiers across all 4 action types', () => {
    expect(
      classifyApprovalRiskTier(
        makeRecord({ actionType: 'git.push', riskLevel: 'high', payload: { branch: 'feat/a' } }),
      ),
    ).toBe('standard');
    expect(
      classifyApprovalRiskTier(
        makeRecord({ actionType: 'git.push', riskLevel: 'high', payload: { branch: 'main' } }),
      ),
    ).toBe('extreme');
    expect(
      classifyApprovalRiskTier(
        makeRecord({
          actionType: 'git.push',
          riskLevel: 'high',
          payload: { branch: 'feat/a', force: true },
        }),
      ),
    ).toBe('extreme');
    expect(
      classifyApprovalRiskTier(
        makeRecord({ actionType: 'git.push.rollback', riskLevel: 'high', payload: {} }),
      ),
    ).toBe('extreme');
    expect(
      classifyApprovalRiskTier(
        makeRecord({
          actionType: 'git.removeWorktree',
          riskLevel: 'high',
          payload: { uncommittedCount: 2 },
        }),
      ),
    ).toBe('extreme');
    expect(
      classifyApprovalRiskTier(
        makeRecord({
          actionType: 'worktree.remove',
          riskLevel: 'high',
          payload: { uncommittedCount: 0, unpushedCount: 0 },
        }),
      ),
    ).toBe('standard');
    expect(
      classifyApprovalRiskTier(
        makeRecord({
          actionType: 'github.mergePull',
          riskLevel: 'critical',
          payload: { ciState: { overallState: 'success' } },
        }),
      ),
    ).toBe('standard');
    expect(
      classifyApprovalRiskTier(
        makeRecord({
          actionType: 'github.mergePull',
          riskLevel: 'high',
          payload: { ciState: { overallState: 'failure' } },
        }),
      ),
    ).toBe('extreme');
  });

  it('extracts structured details for 4 dedicated action types and generic fallback', () => {
    const pushDetails = extractApprovalCardDetails(
      makeRecord({
        actionType: 'git.push',
        payload: { remote: 'origin', branch: 'main', forceWithLease: true, branchOid: '1234567890' },
      }),
    );
    expect(pushDetails.kind).toBe('git.push');
    if (pushDetails.kind === 'git.push') {
      expect(pushDetails.isProtectedBranch).toBe(true);
      expect(pushDetails.forceWithLease).toBe(true);
      expect(pushDetails.branchOid).toBe('1234567');
    }

    const generic = extractApprovalCardDetails(
      makeRecord({ actionType: 'custom.deploy', payload: { env: 'prod', dryRun: false } }),
    );
    expect(generic.kind).toBe('generic');
    if (generic.kind === 'generic') {
      expect(generic.entries).toEqual([
        { key: 'env', value: 'prod' },
        { key: 'dryRun', value: 'false' },
      ]);
    }
  });
});

describe('InlineApprovalCard & ApprovalCenterDrawer', () => {
  it('focuses Reject on standard high-risk and requires checkbox for extreme risk', async () => {
    const onResolve = vi.fn().mockResolvedValue(undefined);
    const onViewDiff = vi.fn();
    const standard = makeRecord({ approvalId: 'apr_std' });

    const { rerender } = render(
      <I18nProvider>
        <InlineApprovalCard
          record={standard}
          canRespond
          autoFocusReject
          onResolve={onResolve}
          onViewDiff={onViewDiff}
        />
      </I18nProvider>,
    );

    expect(document.activeElement).toBe(screen.getByTestId('approval-reject-apr_std'));
    fireEvent.click(screen.getByTestId('approval-view-diff-apr_std'));
    expect(onViewDiff).toHaveBeenCalledWith('/workspace/demo-app');
    fireEvent.click(screen.getByTestId('approval-approve-apr_std'));
    await waitFor(() => expect(onResolve).toHaveBeenCalledWith('apr_std', 'approved', undefined));

    const extreme = makeRecord({
      approvalId: 'apr_ext',
      actionType: 'git.push',
      riskLevel: 'critical',
      payload: { remote: 'origin', branch: 'main', force: true },
    });
    rerender(
      <I18nProvider>
        <InlineApprovalCard
          record={extreme}
          canRespond
          onResolve={onResolve}
          onViewDiff={onViewDiff}
        />
      </I18nProvider>,
    );

    const approveBtn = screen.getByTestId('approval-approve-apr_ext') as HTMLButtonElement;
    expect(approveBtn.disabled).toBe(true);
    fireEvent.click(screen.getByTestId('approval-extreme-checkbox-apr_ext'));
    expect(approveBtn.disabled).toBe(false);
  });

  it('disables actions on L0/L1 remote channel and renders terminal audit card', () => {
    const onResolve = vi.fn();
    const pending = makeRecord({ approvalId: 'apr_ro' });
    const { rerender } = render(
      <I18nProvider>
        <InlineApprovalCard
          record={pending}
          canRespond={false}
          permissionLevel="L1"
          onResolve={onResolve}
        />
      </I18nProvider>,
    );
    expect((screen.getByTestId('approval-approve-apr_ro') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId('approval-readonly-hint-apr_ro')).toHaveTextContent('L1');

    const resolved = makeRecord({
      approvalId: 'apr_ro',
      status: 'rejected',
      resolvedAt: '2026-12-08T10:01:00.000Z',
      resolution: { decision: 'rejected', actor: 'hubert-tg', channel: 'telegram', reason: 'Hold' },
    });
    rerender(
      <I18nProvider>
        <InlineApprovalCard
          record={resolved}
          canRespond
          alreadyResolvedNotice
          onResolve={onResolve}
        />
      </I18nProvider>,
    );
    expect(screen.getByTestId('inline-approval-card-apr_ro')).toHaveTextContent('Telegram');
    expect(screen.getByTestId('approval-already-resolved-notice')).toBeInTheDocument();
  });

  it('renders ApprovalCenterDrawer tabs and jump action', () => {
    const onClose = vi.fn();
    const onJump = vi.fn();
    const onViewDiff = vi.fn();
    const onResolve = vi.fn();
    const items = [
      makeRecord({ approvalId: 'apr_p1', sessionId: null }),
      makeRecord({
        approvalId: 'apr_h1',
        status: 'approved',
        resolvedAt: '2026-12-08T10:02:00.000Z',
        resolution: { decision: 'approved', actor: 'desktop-user', channel: 'desktop' },
      }),
    ];
    render(
      <I18nProvider>
        <ApprovalCenterDrawer
          open
          approvals={items}
          canRespond
          onClose={onClose}
          onResolve={onResolve}
          onJumpToSession={onJump}
          onViewDiff={onViewDiff}
        />
      </I18nProvider>,
    );

    expect(screen.getByTestId('inline-approval-card-apr_p1')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('approval-jump-apr_p1'));
    expect(onJump).toHaveBeenCalledWith(null, '/workspace/demo-app');

    fireEvent.click(screen.getByTestId('approval-drawer-tab-history'));
    expect(screen.getByTestId('inline-approval-card-apr_h1')).toHaveTextContent('Desktop');
  });
});

describe('WorktreeSubgroupItem 5-state ring and 0-session click', () => {
  it('computes 5-state ring priority strictly: needs_approval > running > error > done > idle', () => {
    const runningSess = [{ cascadeId: 's1', isRunning: true } as SessionSummary];
    const unreadSess = [{ cascadeId: 's2', unread: true } as SessionSummary];
    expect(computeWorktreeRingStatus({ sessions: runningSess, pendingApprovalsCount: 1 })).toBe(
      'needs_approval',
    );
    expect(computeWorktreeRingStatus({ sessions: runningSess })).toBe('running');
    expect(
      computeWorktreeRingStatus({
        sessions: unreadSess,
        exposureEntry: { id: 'w', repoRoot: '/r', worktreePath: '/r', status: 'error' },
      }),
    ).toBe('error');
    expect(computeWorktreeRingStatus({ sessions: unreadSess })).toBe('done');
    expect(computeWorktreeRingStatus({ sessions: [] })).toBe('idle');
  });

  it('switches to GitDiffPanel when clicking a 0-session worktree and shows external badge', () => {
    const onOpenWorktreeDiff = vi.fn();
    const onToggleExpand = vi.fn();
    const proj = { id: 'p1', name: 'Demo', rootPath: '/repo' } as ProjectItem;
    const wt: WorktreeDto = {
      worktreeId: 'wt_ext',
      path: '/repo-wt-ext',
      uri: 'file:///repo-wt-ext',
      displaySubpath: 'wt-ext',
      head: 'abc',
      headShort: 'abc',
      branch: 'feat/ext',
      displayLabel: 'feat/ext',
      isMain: false,
      bare: false,
      detached: false,
      locked: false,
      prunable: false,
      exists: true,
      status: 'ready',
      collapsed: false,
      allowed: true,
    };
    render(
      <I18nProvider>
        <WorktreeSubgroupItem
          project={proj}
          worktree={wt}
          sessions={[]}
          exposureEntry={{
            id: 'wt_ext',
            repoRoot: '/repo',
            worktreePath: '/repo-wt-ext',
            agentSource: 'external',
            status: 'idle',
            sessionCount: 0,
          }}
          isExpanded={false}
          isActiveWorktree={false}
          isMenuOpen={false}
          creating={false}
          canMutateOrg
          canAdminWorkspace
          isL0={false}
          t={(k) => k}
          onToggleExpand={onToggleExpand}
          onToggleMenu={vi.fn()}
          onCreateSession={vi.fn()}
          onOpenWorktreeDiff={onOpenWorktreeDiff}
          renderSessionRow={() => null}
        />
      </I18nProvider>,
    );

    expect(screen.getByTestId('worktree-status-ring-wt_ext')).toHaveAttribute(
      'data-ring-status',
      'idle',
    );
    expect(screen.getByTestId('worktree-external-badge-wt_ext')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('worktree-header-wt_ext'));
    expect(onOpenWorktreeDiff).toHaveBeenCalledWith('/repo-wt-ext');
  });
});
