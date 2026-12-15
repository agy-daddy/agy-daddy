import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from './i18n';
import { createNotificationManager } from './notifications/notificationManager';
import { WebPetOverlay } from './pet/WebPetOverlay';
import type { PetStateResponse } from './types';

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

  it('WebPetOverlay renders quota-alert bubble with important tag and supports dismiss', () => {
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
              severity: 'critical',
              priority: 'high',
              requiresAction: true,
              badge: '额度告急',
              cascadeId: 'quota:default:claude',
              sessionTitle: 'Claude (5h)',
              summary: '剩余 8% (≤10%) · 1h 20m',
            },
          ],
          unreadReplies: [],
          activeBubble: {
            id: 'quota-alert:default|claude|5h|quota_low|critical|1',
            kind: 'quota-alert',
            severity: 'critical',
            priority: 'high',
            requiresAction: true,
            badge: '额度告急',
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

    render(
      <I18nProvider>
        <WebPetOverlay
          petData={petData}
          onSelectSession={() => {}}
          onOpenSettings={() => {}}
          onRefreshPet={() => {}}
        />
      </I18nProvider>
    );

    expect(screen.getByTestId('web-pet-bubble')).toBeInTheDocument();
    expect(screen.getByTestId('web-pet-bubble-important')).toBeInTheDocument();
    expect(screen.getByTestId('web-pet-bubble').textContent).toContain('额度告急');
    expect(screen.getByTestId('web-pet-bubble').textContent).toContain('Claude (5h)');

    fireEvent.click(screen.getByTestId('web-pet-bubble-dismiss'));
    expect(screen.queryByTestId('web-pet-bubble')).toBeNull();
  });
});
