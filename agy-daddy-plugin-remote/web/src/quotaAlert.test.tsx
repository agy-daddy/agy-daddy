import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/preact';
import { TelemetrySheet } from './sheets/TelemetrySheet';
import { remoteStore } from './store/useRemoteStore';

describe('PWA quota alerts', () => {
  it('renders quota-alert-banner in TelemetrySheet quota tab and supports dismiss', () => {
    const onDismiss = vi.fn();
    render(
      <TelemetrySheet
        open={true}
        activeTab="quota"
        telemetry={{
          quota: {
            available: true,
            data: {
              planTier: 'ultra',
              pools: []
            }
          }
        }}
        modelName="Gemini"
        permissionLevel="L1"
        hasActiveSession={true}
        quotaAlerts={[
          {
            id: 'a1',
            kind: 'quota_low',
            severity: 'critical',
            accountLabel: 'hu***@example.com',
            poolId: 'shared_gemini_main',
            poolTitle: 'Gemini Main Pool',
            windowKey: '5h',
            remainingPercent: 8,
            channels: { pwa: true, web: true, pet: true }
          }
        ]}
        onDismissQuotaAlert={onDismiss}
        onSelectTab={vi.fn()}
        onRunCompact={vi.fn(async () => true)}
        onClose={vi.fn()}
      />
    );

    const banner = screen.getByTestId('quota-alert-banner');
    expect(banner).toBeInTheDocument();
    expect(screen.getByTestId('quota-alert-item-critical')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('quota-alert-dismiss-btn'));
    expect(onDismiss).toHaveBeenCalledWith('a1');
  });

  it('handles quota.alert in remoteStore and triggers toast with view action', () => {
    const storePriv = remoteStore as unknown as {
      handleQuotaAlert: (p: Record<string, unknown>) => void;
    };
    storePriv.handleQuotaAlert({
      alert: {
        id: 'a2',
        kind: 'quota_low',
        severity: 'warning',
        poolId: 'shared_3p_pool',
        poolTitle: 'Claude Pool',
        windowKey: 'weekly',
        remainingPercent: 18,
        channels: { pwa: true, web: true, pet: true }
      }
    });

    const st = remoteStore.getState();
    expect(st.quotaAlerts.some((a) => a.id === 'a2')).toBe(true);
    expect(st.toast).toContain('18%');
    expect(st.toastAction).not.toBeNull();
  });
});
