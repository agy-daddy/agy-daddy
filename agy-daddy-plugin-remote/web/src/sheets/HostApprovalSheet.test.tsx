import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PendingFloatingCard } from '../chat/PendingFloatingCard';
import { I18nProvider } from '../i18n';
import {
  filterPendingHostApprovals,
  sortHostApprovals,
  truncateGitDiff
} from '../store/approvalUtils';
import type { HostApprovalPolicy, HostApprovalRecord } from '../types';
import { HostApprovalSheet } from './HostApprovalSheet';

afterEach(() => {
  cleanup();
});

const basePolicy: HostApprovalPolicy = {
  permissionLevel: 'L2',
  canRespond: true,
  channel: 'loopback',
  pinEnabled: false,
  cloudflarePinRequired: false,
  stepUpPinForCritical: false
};

function makeApproval(overrides: Partial<HostApprovalRecord> = {}): HostApprovalRecord {
  const now = Date.now();
  return {
    approvalId: 'apr_test_1',
    actionType: 'git.push',
    riskLevel: 'high',
    isCritical: false,
    title: 'Push feature branch to origin',
    summary: 'git push origin feat/remote-approvals',
    worktreePath: '/tmp/repo-wt',
    projectName: 'AgyDaddy',
    branch: 'feat/remote-approvals',
    payload: {
      remote: 'origin',
      branch: 'feat/remote-approvals',
      force: false
    },
    status: 'pending',
    createdAt: new Date(now - 5000).toISOString(),
    expiresAt: new Date(now + 180_000).toISOString(),
    ...overrides
  };
}

describe('approvalUtils', () => {
  it('filters non-pending and expired approvals and sorts (<60s > critical > FIFO)', () => {
    const now = Date.now();
    const expired = makeApproval({ approvalId: 'expired', expiresAt: new Date(now - 1000).toISOString() });
    const resolved = makeApproval({ approvalId: 'resolved', status: 'approved' });
    const normal = makeApproval({
      approvalId: 'normal',
      createdAt: new Date(now - 10_000).toISOString(),
      expiresAt: new Date(now + 200_000).toISOString()
    });
    const critical = makeApproval({
      approvalId: 'critical',
      isCritical: true,
      riskLevel: 'critical',
      createdAt: new Date(now - 2000).toISOString(),
      expiresAt: new Date(now + 200_000).toISOString()
    });
    const soon = makeApproval({
      approvalId: 'soon',
      createdAt: new Date(now - 1000).toISOString(),
      expiresAt: new Date(now + 30_000).toISOString()
    });

    const filtered = filterPendingHostApprovals([expired, resolved, normal, critical, soon], now);
    expect(filtered.map((a) => a.approvalId)).toEqual(['normal', 'critical', 'soon']);

    const sorted = sortHostApprovals(filtered, now);
    expect(sorted.map((a) => a.approvalId)).toEqual(['soon', 'critical', 'normal']);
  });

  it('truncates long git diffs into bounded file hunks', () => {
    const diff = [
      'diff --git a/src/a.ts b/src/a.ts',
      'index 111..222 100644',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -1,2 +1,3 @@',
      '+const x = 1;',
      ' const y = 2;',
      '-const z = 3;'
    ].join('\n');
    const res = truncateGitDiff(diff, 2, 10);
    expect(res.totalFiles).toBe(1);
    expect(res.files[0].path).toBe('src/a.ts');
    expect(res.files[0].added).toBe(1);
    expect(res.files[0].removed).toBe(1);
    expect(res.files[0].lines.length).toBe(2);
    expect(res.truncated).toBe(true);
  });
});

describe('PendingFloatingCard with HostApprovalRecord', () => {
  it('renders compact host approval bar without any quick-approve button', () => {
    const onOpenHostApproval = vi.fn();
    render(
      <I18nProvider locale="zh-CN">
        <PendingFloatingCard
          pendingEvent={null}
          permissionLevel="L2"
          hostApprovals={[makeApproval(), makeApproval({ approvalId: 'apr_test_2' })]}
          onOpenHostApproval={onOpenHostApproval}
          onApprove={async () => {}}
          onAnswer={async () => {}}
        />
      </I18nProvider>
    );

    expect(screen.getByTestId('host-approval-floating-card')).toBeInTheDocument();
    expect(screen.getByTestId('host-approval-queue-count')).toHaveTextContent('1 / 2');
    expect(screen.queryByTestId('pending-quick-allow')).toBeNull();

    fireEvent.click(screen.getByTestId('host-approval-review-btn'));
    expect(onOpenHostApproval).toHaveBeenCalledWith('apr_test_1');
  });
});

describe('HostApprovalSheet', () => {
  it('enforces preflight, secondary confirm modal with default focus on Cancel, critical warning, and Cloudflare step-up PIN', async () => {
    const onPreflight = vi.fn().mockResolvedValue({
      canResolve: true,
      resolveNonce: 'nonce_1',
      requireStepUpPin: true
    });
    const onResolve = vi.fn().mockResolvedValue({ ok: true });
    const onLoadDiff = vi.fn().mockResolvedValue(
      'diff --git a/src/index.ts b/src/index.ts\n@@ -1,1 +1,2 @@\n+console.log(1);'
    );

    const criticalApproval = makeApproval({
      approvalId: 'apr_crit',
      isCritical: true,
      payload: { remote: 'origin', branch: 'main', force: true }
    });

    render(
      <I18nProvider locale="zh-CN">
        <HostApprovalSheet
          approvals={[criticalApproval]}
          activeApprovalId="apr_crit"
          permissionLevel="L2"
          policy={{ ...basePolicy, channel: 'cloudflare', pinEnabled: true, stepUpPinForCritical: true }}
          onSelectApproval={() => {}}
          onClose={() => {}}
          onPreflight={onPreflight}
          onResolve={onResolve}
          onLoadDiff={onLoadDiff}
        />
      </I18nProvider>
    );

    // Expand compact diff
    fireEvent.click(screen.getByTestId('host-approval-diff-toggle'));
    await waitFor(() => {
      expect(screen.getByText('src/index.ts')).toBeInTheDocument();
    });

    // Click Approve -> preflight -> secondary confirm modal
    fireEvent.click(screen.getByTestId('host-approval-approve-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('host-approval-confirm-modal')).toBeInTheDocument();
      expect(document.activeElement).toBe(screen.getByTestId('host-approval-confirm-cancel'));
    });
    expect(screen.getByTestId('host-approval-critical-warning')).toBeInTheDocument();

    // Missing PIN shows inline error
    fireEvent.click(screen.getByTestId('host-approval-confirm-submit'));
    expect(screen.getByTestId('host-approval-modal-error')).toBeInTheDocument();
    expect(onResolve).not.toHaveBeenCalled();

    // Enter PIN and submit
    fireEvent.input(screen.getByTestId('host-approval-pin-input'), {
      target: { value: '246810' }
    });
    fireEvent.click(screen.getByTestId('host-approval-confirm-submit'));
    await waitFor(() => {
      expect(onResolve).toHaveBeenCalledWith('apr_crit', {
        decision: 'approved',
        resolveNonce: 'nonce_1',
        pin: '246810'
      });
    });
  });

  it('aborts secondary modal when preflight detects approval was already resolved', async () => {
    const onPreflight = vi.fn().mockResolvedValue({
      canResolve: false,
      notice: '已由 desktop 处理'
    });

    render(
      <I18nProvider locale="zh-CN">
        <HostApprovalSheet
          approvals={[makeApproval()]}
          activeApprovalId="apr_test_1"
          permissionLevel="L2"
          policy={basePolicy}
          onSelectApproval={() => {}}
          onClose={() => {}}
          onPreflight={onPreflight}
          onResolve={async () => ({ ok: true })}
        />
      </I18nProvider>
    );

    fireEvent.click(screen.getByTestId('host-approval-approve-btn'));
    await waitFor(() => {
      expect(onPreflight).toHaveBeenCalledWith('apr_test_1', 'approved');
    });
    expect(screen.queryByTestId('host-approval-confirm-modal')).toBeNull();
  });

  it('disables actions and shows banner when Cloudflare PIN is not configured', () => {
    render(
      <I18nProvider locale="zh-CN">
        <HostApprovalSheet
          approvals={[makeApproval()]}
          activeApprovalId="apr_test_1"
          permissionLevel="L2"
          policy={{ ...basePolicy, channel: 'cloudflare', cloudflarePinRequired: true, canRespond: false }}
          onSelectApproval={() => {}}
          onClose={() => {}}
          onPreflight={async () => ({ canResolve: false })}
          onResolve={async () => ({ ok: true })}
        />
      </I18nProvider>
    );

    expect(screen.getByTestId('host-approval-cf-pin-banner')).toBeInTheDocument();
    expect(screen.getByTestId('host-approval-approve-btn')).toBeDisabled();
    expect(screen.getByTestId('host-approval-reject-btn')).toBeDisabled();
  });
});
