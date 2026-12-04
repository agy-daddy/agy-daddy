import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, waitFor, cleanup } from '@testing-library/preact';
import { I18nProvider } from '../i18n';
import { CustomMenuSheet, resolveSafeCommandTitle } from './CustomMenuSheet';
import { api } from '../store/api';

describe('AGYD-52 #3 & #4: CustomMenuSheet safe command titles and logout entry', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('resolveSafeCommandTitle resolves localized object, string, and fallback to id', () => {
    const cmd = {
      id: 'health.ping',
      title: { 'zh-CN': '健康探测', en: 'Health Ping' }
    };
    expect(resolveSafeCommandTitle(cmd, 'zh-CN')).toBe('健康探测');
    expect(resolveSafeCommandTitle(cmd, 'en')).toBe('Health Ping');
    expect(resolveSafeCommandTitle(cmd, 'ja')).toBe('健康探测');
    expect(resolveSafeCommandTitle({ id: 'plain', title: 'Plain Title' }, 'en')).toBe('Plain Title');
    expect(resolveSafeCommandTitle({ id: 'empty', title: {} }, 'en')).toBe('empty');
  });

  it('renders localized safe command titles in zh-CN and en when diagnostics is expanded', async () => {
    vi.spyOn(api, 'getDiagnostics').mockResolvedValue({
      ok: true,
      mode: 'standalone',
      hostControlAvailable: true,
      checkedAt: Date.now(),
      summary: { okCount: 1, warnCount: 0, failCount: 0 },
      checks: [{ id: 'c1', label: 'Host', status: 'ok', detail: 'OK' }]
    });
    vi.spyOn(api, 'listCommands').mockResolvedValue({
      ok: true,
      commands: [
        {
          id: 'health.ping',
          minLevel: 'L0',
          title: { 'zh-CN': '健康探测', en: 'Health Ping' },
          allowed: true
        },
        {
          id: 'status.refresh',
          minLevel: 'L0',
          title: { 'zh-CN': '刷新状态', en: 'Refresh Status' },
          allowed: true
        }
      ]
    });

    const baseProps = {
      open: true,
      channel: 'lan',
      permissionLevel: 'L2' as const,
      runningTasksCount: 0,
      appearance: 'auto' as const,
      colorTheme: 'purple' as const,
      drawerSpeed: 'normal' as const,
      soundAlert: true,
      vibrateAlert: true,
      pushSubscribed: false,
      pushBusy: false,
      onSetAppearance: vi.fn(),
      onSetColorTheme: vi.fn(),
      onSetDrawerSpeed: vi.fn(),
      onSetLocale: vi.fn(),
      onToggleSound: vi.fn(),
      onToggleVibrate: vi.fn(),
      onTogglePush: vi.fn(),
      onTestPush: vi.fn(),
      onOpenChannels: vi.fn(),
      onOpenTasks: vi.fn(),
      onShowToast: vi.fn(),
      onClose: vi.fn()
    };

    const { getByTestId, getByText, unmount } = render(
      <I18nProvider locale="zh-CN">
        <CustomMenuSheet {...baseProps} />
      </I18nProvider>
    );

    fireEvent.click(getByTestId('menu-diagnostics-toggle'));
    await waitFor(() => {
      expect(getByText('健康探测')).toBeTruthy();
      expect(getByText('刷新状态')).toBeTruthy();
    });
    unmount();

    const enView = render(
      <I18nProvider locale="en">
        <CustomMenuSheet {...baseProps} />
      </I18nProvider>
    );
    fireEvent.click(enView.getByTestId('menu-diagnostics-toggle'));
    await waitFor(() => {
      expect(enView.getByText('Health Ping')).toBeTruthy();
      expect(enView.getByText('Refresh Status')).toBeTruthy();
    });
  });

  it('requires confirmation before calling onLogout', () => {
    const onLogout = vi.fn();
    const onClose = vi.fn();

    const { getByTestId, queryByTestId } = render(
      <I18nProvider locale="zh-CN">
        <CustomMenuSheet
          open={true}
          channel="lan"
          permissionLevel="L2"
          runningTasksCount={0}
          appearance="auto"
          colorTheme="purple"
          drawerSpeed="normal"
          soundAlert={true}
          vibrateAlert={true}
          pushSubscribed={false}
          pushBusy={false}
          onSetAppearance={vi.fn()}
          onSetColorTheme={vi.fn()}
          onSetDrawerSpeed={vi.fn()}
          onSetLocale={vi.fn()}
          onToggleSound={vi.fn()}
          onToggleVibrate={vi.fn()}
          onTogglePush={vi.fn()}
          onTestPush={vi.fn()}
          onOpenChannels={vi.fn()}
          onOpenTasks={vi.fn()}
          onShowToast={vi.fn()}
          onLogout={onLogout}
          onClose={onClose}
        />
      </I18nProvider>
    );

    fireEvent.click(getByTestId('menu-logout-btn'));
    expect(onLogout).not.toHaveBeenCalled();
    expect(getByTestId('menu-logout-confirm-btn')).toBeTruthy();

    // Cancel returns to initial button without logging out
    fireEvent.click(getByTestId('menu-logout-cancel-btn'));
    expect(onLogout).not.toHaveBeenCalled();
    expect(queryByTestId('menu-logout-confirm-btn')).toBeNull();

    // Confirm triggers onClose and onLogout
    fireEvent.click(getByTestId('menu-logout-btn'));
    fireEvent.click(getByTestId('menu-logout-confirm-btn'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onLogout).toHaveBeenCalledTimes(1);
  });
});
