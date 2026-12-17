import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TopbarCapsules } from './host-admin/TopbarCapsules';
import { I18nProvider } from './i18n';
import { createNotificationManager } from './notifications/notificationManager';
import { WebPetOverlay } from './pet/WebPetOverlay';
import type { PetStateResponse, QuotaAlertItem } from './types';

vi.mock('./api/client', () => ({
  apiClient: {
    interactPet: vi.fn().mockResolvedValue({ ok: true }),
    importPetTheme: vi.fn().mockResolvedValue({ ok: true }),
    savePluginSettings: vi.fn().mockResolvedValue({ ok: true, values: {} }),
  },
}));

describe('PC Web quota alerts & WebPetOverlay quota-alert bubble', () => {
  const origNotification = window.Notification;
  const origVisibility = Object.getOwnPropertyDescriptor(document, 'visibilityState');

  afterEach(() => {
    Object.defineProperty(window, 'Notification', {
      configurable: true,
      writable: true,
      value: origNotification,
    });
    if (origVisibility) {
      Object.defineProperty(document, 'visibilityState', origVisibility);
    }
  });

  it('notificationManager dispatches browser Notification for quota alert when page is inactive', () => {
    const ctorMock = vi.fn().mockImplementation(function MockNotification() {
      return { close: vi.fn(), onclick: null };
    });
    (ctorMock as unknown as { permission: NotificationPermission }).permission = 'granted';
    Object.defineProperty(window, 'Notification', {
      configurable: true,
      writable: true,
      value: ctorMock,
    });
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'hidden',
    });

    const mgr = createNotificationManager(true);
    const notif = mgr.notify({
      id: 'quota-alert:1',
      title: 'Quota Critical · Claude (5h)',
      body: '8% remaining (≤ 10%)',
      tag: 'agy-quota-alert-1',
    });
    expect(notif).not.toBeNull();
    expect(ctorMock).toHaveBeenCalledTimes(1);
    expect(ctorMock.mock.calls[0][0]).toBe('Quota Critical · Claude (5h)');
  });

  it('WebPetOverlay renders quota-alert bubble with localized 10-locale text, important tag, onOpenQuota, and supports dismiss', () => {
    const onSelectSession = vi.fn();
    const onOpenQuota = vi.fn();
    const petData: PetStateResponse = {
      ok: true,
      available: true,
      scene: null,
      themes: [],
      state: {
        enabled: true,
        desktopVisible: true,
        webVisible: true,
        themeId: 'daddy-orb',
        petScale: 1,
        roamMode: 'none',
        webAnchor: { xRatio: 0.8, yRatio: 0.8 },
        motion: {
          animState: 'idle',
          tps: 0,
          speedFactor: 1,
          roamSpeedPxPerSec: 0,
          primarySessionId: null,
          primarySessionTitle: '',
          watchedRunningCount: 0,
        },
        attention: {
          pendingApprovals: [],
          quotaAlerts: [
            {
              id: 'quota-alert:default|claude|5h|quota_low|critical|1',
              kind: 'quota-alert',
              alertKind: 'quota_low',
              severity: 'critical',
              priority: 'high',
              requiresAction: true,
              badge: '额度告急',
              poolId: 'claude',
              poolTitle: 'Claude',
              windowKey: '5h',
              remainingPercent: 8,
              usedPercent: 92,
              threshold: 10,
              countdownText: '1h 20m',
              cascadeId: 'quota:default:claude',
              sessionTitle: 'Claude (5h)',
              summary: '剩余 8% (≤10%) · 1h 20m',
            },
          ],
          unreadReplies: [],
          activeBubble: {
            id: 'quota-alert:default|claude|5h|quota_low|critical|1',
            kind: 'quota-alert',
            alertKind: 'quota_low',
            severity: 'critical',
            priority: 'high',
            requiresAction: true,
            badge: '额度告急',
            poolId: 'claude',
            poolTitle: 'Claude',
            windowKey: '5h',
            remainingPercent: 8,
            usedPercent: 92,
            threshold: 10,
            countdownText: '1h 20m',
            cascadeId: 'quota:default:claude',
            sessionTitle: 'Claude (5h)',
            summary: '剩余 8% (≤10%) · 1h 20m',
          },
          activeIndex: 0,
          totalCount: 1,
        },
        updatedAt: Date.now(),
      },
    };

    const { unmount } = render(
      <I18nProvider defaultLocale="en">
        <WebPetOverlay
          petData={petData}
          onSelectSession={onSelectSession}
          onOpenQuota={onOpenQuota}
          onOpenSettings={() => {}}
          onRefreshPet={() => {}}
        />
      </I18nProvider>
    );

    const bubble = screen.getByTestId('web-pet-bubble');
    expect(bubble).toBeInTheDocument();
    expect(screen.getByTestId('web-pet-bubble-important')).toBeInTheDocument();
    // Frontend 10-locale translation must take precedence over any hardcoded Chinese badge/summary
    expect(bubble.textContent).toContain('Quota Critical');
    expect(bubble.textContent).not.toContain('额度告急');
    expect(bubble.textContent).toContain('8% remaining (≤ 10%)');
    expect(bubble.textContent).toContain('Claude (5h)');

    fireEvent.click(bubble);
    expect(onOpenQuota).toHaveBeenCalledTimes(1);
    expect(onSelectSession).not.toHaveBeenCalled();
    expect(screen.queryByTestId('web-pet-bubble')).toBeNull();
    unmount();

    // Fresh render to verify explicit dismiss button interaction
    render(
      <I18nProvider defaultLocale="en">
        <WebPetOverlay
          petData={petData}
          onSelectSession={onSelectSession}
          onOpenQuota={onOpenQuota}
          onOpenSettings={() => {}}
          onRefreshPet={() => {}}
        />
      </I18nProvider>
    );
    fireEvent.click(screen.getByTestId('web-pet-bubble-dismiss'));
    expect(screen.queryByTestId('web-pet-bubble')).toBeNull();
  });

  it('TopbarCapsules opens quota popover via openPopoverRequest and renders/dismisses synced quotaAlerts', () => {
    const onDismiss = vi.fn();
    const alerts: QuotaAlertItem[] = [
      {
        id: 'alert-sync-1',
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
        channels: { pwa: true, web: true, pet: true },
      },
    ];

    render(
      <I18nProvider defaultLocale="en">
        <TopbarCapsules
          panels={{
            context: { available: false },
            usage: { available: false },
            quota: {
              available: true,
              data: {
                gemini: { remainingFraction: 0.18, percentText: '18%' },
              },
            },
          }}
          openPopoverRequest={{ key: 'quota', nonce: 1 }}
          quotaAlerts={alerts}
          onDismissQuotaAlert={onDismiss}
        />
      </I18nProvider>
    );

    expect(screen.getByTestId('topbar-popover-quota')).toBeInTheDocument();
    const alertSection = screen.getByTestId('popover-quota-alerts');
    expect(alertSection).toBeInTheDocument();
    expect(alertSection.textContent).toContain('al***@example.com');
    expect(alertSection.textContent).toContain('18% remaining (≤ 20%)');

    fireEvent.click(screen.getByTestId('popover-quota-alert-dismiss-alert-sync-1'));
    expect(onDismiss).toHaveBeenCalledWith('alert-sync-1');
  });
});
