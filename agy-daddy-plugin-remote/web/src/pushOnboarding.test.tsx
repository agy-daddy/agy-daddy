import { fireEvent, render, screen } from '@testing-library/preact';
import { h } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { remoteStore } from './store/useRemoteStore';

describe('AGYD-222: Web Push onboarding banner', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    (window as unknown as { PushManager?: unknown }).PushManager = function PushManager() {};
    (window as unknown as { Notification?: unknown }).Notification = {
      permission: 'default',
      requestPermission: vi.fn().mockResolvedValue('granted')
    };
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { ready: Promise.resolve({ pushManager: { getSubscription: async () => null } }), addEventListener: vi.fn() }
    });
    vi.spyOn(remoteStore, 'init').mockImplementation(async () => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows 1-tap push guide when ready and unsubscribed, triggers togglePushSubscription, and dismisses', async () => {
    const toggleSpy = vi.spyOn(remoteStore, 'togglePushSubscription').mockResolvedValue();
    (remoteStore as unknown as { setState: (p: Record<string, unknown>) => void }).setState({
      token: 'dev-session-tok',
      authError: '',
      pinRequired: false,
      pinVerified: true,
      ready: true,
      bootStatus: 'ready',
      enablePushNotifications: true,
      pushSubscribed: false,
      pushBusy: false
    });

    render(h(App, {}));
    const banner = await screen.findByTestId('push-onboarding-banner');
    expect(banner).toBeTruthy();

    fireEvent.click(screen.getByTestId('push-onboarding-btn'));
    expect(toggleSpy).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('push-onboarding-dismiss'));
    expect(screen.queryByTestId('push-onboarding-banner')).toBeNull();
  });
});
