import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { WebPetOverlay } from './pet/WebPetOverlay';
import { createNotificationManager } from './notifications/notificationManager';
import { apiClient } from './api/client';
import type { PetStateResponse } from './types';

function makePetData(kind: 'quota-alert', severity: 'warning' | 'critical'): PetStateResponse {
  const bubble = {
    id: 'qa-1',
    kind,
    severity,
    alertId: 'acc::pool::5h::quota_low::critical::1000',
    cascadeId: '',
    sessionTitle: 'Gemini Main Pool',
    priority: (severity === 'critical' ? 'high' : 'normal') as 'high' | 'normal',
    requiresAction: severity === 'critical',
    summary: '5h remaining 8% (<= 10%)',
  };
  return {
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
      webAnchor: { xRatio: 0.85, yRatio: 0.8 },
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
        unreadReplies: [],
        errors: [],
        activeBubble: bubble,
        activeIndex: 0,
        totalCount: 1,
      },
      updatedAt: Date.now(),
    },
  };
}

describe('PC Web quota alerts & WebPetOverlay', () => {
  beforeEach(() => {
    vi.spyOn(apiClient, 'interactPet').mockResolvedValue({ ok: true });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders critical quota-alert bubble with important tag, opens quota on click, and supports dismiss', () => {
    const onOpenQuota = vi.fn();
    render(
      <WebPetOverlay
        petData={makePetData('quota-alert', 'critical')}
        onSelectSession={vi.fn()}
        onOpenQuota={onOpenQuota}
        onOpenSettings={vi.fn()}
        onRefreshPet={vi.fn()}
      />
    );

    const bubble = screen.getByTestId('web-pet-bubble');
    expect(bubble).toHaveAttribute('data-bubble-kind', 'quota-alert');
    expect(screen.getByTestId('web-pet-bubble-important')).toBeInTheDocument();

    fireEvent.click(bubble);
    expect(onOpenQuota).toHaveBeenCalledTimes(1);
    expect(apiClient.interactPet).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'bubble-click', bubbleId: 'qa-1' })
    );
  });

  it('renders warning quota-alert bubble and dismisses without triggering onOpenQuota', () => {
    const onOpenQuota = vi.fn();
    render(
      <WebPetOverlay
        petData={makePetData('quota-alert', 'warning')}
        onSelectSession={vi.fn()}
        onOpenQuota={onOpenQuota}
        onOpenSettings={vi.fn()}
        onRefreshPet={vi.fn()}
      />
    );

    expect(screen.queryByTestId('web-pet-bubble-important')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('web-pet-bubble-dismiss'));
    expect(onOpenQuota).not.toHaveBeenCalled();
    expect(apiClient.interactPet).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'bubble-dismiss', bubbleId: 'qa-1' })
    );
    expect(screen.queryByTestId('web-pet-bubble')).not.toBeInTheDocument();
  });

  it('NotificationManager sends browser Notification only when backgrounded and enabled', () => {
    const ctorMock = vi.fn();
    class MockNotification {
      static permission: NotificationPermission = 'granted';
      onclick: (() => void) | null = null;
      constructor(title: string, opts?: NotificationOptions) {
        ctorMock(title, opts);
      }
      close() {}
    }
    vi.stubGlobal('Notification', MockNotification);

    const mgr = createNotificationManager(true);

    // Foreground (visible & focused) -> suppressed
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    expect(mgr.notify({ id: 'q1', title: 'Quota', body: 'Low' })).toBeNull();
    expect(ctorMock).not.toHaveBeenCalled();

    // Background (hidden) -> fires Notification
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    expect(mgr.notify({ id: 'q1', title: 'Quota', body: 'Low' })).not.toBeNull();
    expect(ctorMock).toHaveBeenCalledWith('Quota', expect.objectContaining({ body: 'Low' }));
  });
});
