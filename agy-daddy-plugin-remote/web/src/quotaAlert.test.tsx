import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/preact';
import { I18nProvider } from './i18n';
import { TelemetrySheet } from './sheets/TelemetrySheet';
import { api } from './store/api';
import { remoteStore, type QuotaAlertItem } from './store/useRemoteStore';

describe('PWA quota alerts', () => {
  it('RemoteStore handles quota.alert SSE payload, sets quotaAlerts, and shows toast', () => {
    const store = remoteStore;
    const alert: QuotaAlertItem = {
      id: 'quota-alert:default|claude|5h|quota_low|critical|1',
      kind: 'quota_low',
      severity: 'critical',
      accountId: 'default',
      accountLabel: '',
      poolId: 'claude',
      poolTitle: 'Claude',
      windowKey: '5h',
      remainingPercent: 8,
      usedPercent: 92,
      threshold: 10,
      countdownText: '1h 20m',
      channels: { pwa: true, web: true, pet: true },
      triggeredAt: Date.now()
    };

    // Trigger private handler via type cast
    (store as unknown as { handleQuotaAlert: (p: Record<string, unknown>) => void }).handleQuotaAlert({ alert });

    const st = store.getState();
    expect(st.quotaAlerts).toHaveLength(1);
    expect(st.quotaAlerts[0].id).toBe(alert.id);
    expect(st.toast).toContain('Claude');
    expect(st.toastAction).not.toBeNull();

    // Clicking toast action opens telemetry sheet on quota tab
    st.toastAction?.onAction();
    expect(store.getState().activeSheet).toBe('telemetry');
    expect(store.getState().telemetryTab).toBe('quota');

    // Channels pwa=false is ignored
    (store as unknown as { handleQuotaAlert: (p: Record<string, unknown>) => void }).handleQuotaAlert({
      alert: { ...alert, id: 'ignored-alert', channels: { pwa: false, web: true, pet: true } }
    });
    expect(store.getState().quotaAlerts).toHaveLength(1);
  });

  it('TelemetrySheet renders quota-alert-banner and invokes onDismissQuotaAlert', () => {
    const onDismiss = vi.fn();
    const alerts: QuotaAlertItem[] = [
      {
        id: 'alert-1',
        kind: 'quota_low',
        severity: 'warning',
        accountId: 'acc-1',
        accountLabel: 'al***@example.com',
        poolId: 'gemini',
        poolTitle: 'Gemini',
        windowKey: '5h',
        remainingPercent: 18,
        usedPercent: 82,
        threshold: 20,
        countdownText: '2h 10m',
        channels: { pwa: true, web: true, pet: true }
      }
    ];

    render(
      <I18nProvider locale="zh-CN">
        <TelemetrySheet
          open={true}
          activeTab="quota"
          telemetry={{
            context: { available: false },
            usage: { available: false },
            quota: {
              available: true,
              data: {
                gemini: { remainingPercent: 18, percentText: '18%' }
              }
            }
          }}
          quotaAlerts={alerts}
          onDismissQuotaAlert={onDismiss}
          modelName="Gemini"
          permissionLevel="L1"
          hasActiveSession={true}
          onSelectTab={() => {}}
          onRunCompact={async () => true}
          onClose={() => {}}
        />
      </I18nProvider>
    );

    const banner = screen.getByTestId('quota-alert-banner');
    expect(banner).toBeInTheDocument();
    expect(banner.textContent).toContain('al***@example.com');
    expect(banner.textContent).toContain('18%');

    fireEvent.click(screen.getByTestId('quota-alert-dismiss-alert-1'));
    expect(onDismiss).toHaveBeenCalledWith('alert-1');
  });

  it('dismissQuotaAlert removes alert locally and posts to /api/v1/quota/alerts/dismiss via api client', () => {
    const store = remoteStore;
    const dismissSpy = vi.spyOn(api, 'dismissQuotaAlert').mockResolvedValue({ ok: true, dismissed: true });
    (store as unknown as { setState: (p: Record<string, unknown>) => void }).setState({
      token: 'test-token',
      quotaAlerts: [
        {
          id: 'alert-dismiss-1',
          kind: 'quota_low',
          severity: 'warning',
          accountId: 'default',
          accountLabel: '',
          poolId: 'gemini',
          poolTitle: 'Gemini',
          windowKey: '5h',
          remainingPercent: 18,
          usedPercent: 82,
          threshold: 20,
          channels: { pwa: true, web: true, pet: true }
        }
      ]
    });

    store.dismissQuotaAlert('alert-dismiss-1');
    expect(store.getState().quotaAlerts).toHaveLength(0);
    expect(dismissSpy).toHaveBeenCalledWith('alert-dismiss-1');
    dismissSpy.mockRestore();
  });
});
