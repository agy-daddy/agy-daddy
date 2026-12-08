import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { I18nProvider } from './i18n';
import { BottomSheet } from './layout/BottomSheet';
import { __resetIdbForTests } from './store/idb';
import { remoteStore } from './store/useRemoteStore';

class MockEventSource {
  static instances: MockEventSource[] = [];
  url: string;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(url: string) {
    this.url = url;
    MockEventSource.instances.push(this);
  }
  addEventListener() {}
  close() {}
}

function makeTouchEvent(type: string, target: EventTarget, clientY = 100, clientX = 100): Event {
  const ev = new Event(type, { bubbles: true, cancelable: true }) as unknown as TouchEvent & {
    touches: Array<{ clientX: number; clientY: number }>;
    changedTouches: Array<{ clientX: number; clientY: number }>;
  };
  const pt = { clientX, clientY };
  Object.defineProperty(ev, 'touches', { value: type === 'touchend' ? [] : [pt] });
  Object.defineProperty(ev, 'changedTouches', { value: [pt] });
  Object.defineProperty(ev, 'target', { value: target });
  return ev;
}

describe('BottomSheet animation & touch close resilience', () => {
  beforeEach(() => {
    document.documentElement.style.setProperty('--ag-drawer-duration', '200ms');
  });

  afterEach(() => {
    cleanup();
    document.documentElement.style.removeProperty('--ag-drawer-duration');
  });

  it('does not set data-dragging on close button touch and clears data-entering after animationend', () => {
    const onClose = vi.fn();
    render(
      <I18nProvider locale="zh-CN">
        <BottomSheet open={true} title="设置与工具" testId="test-sheet" onClose={onClose}>
          <div>Body</div>
        </BottomSheet>
      </I18nProvider>
    );

    const dialog = screen.getByTestId('test-sheet');
    const sheetEl = dialog.firstElementChild as HTMLElement;
    const closeBtn = screen.getByTestId('test-sheet-close');
    const titleEl = screen.getByRole('heading', { name: '设置与工具' });
    expect(dialog.getAttribute('aria-labelledby')).toBe(titleEl.id);

    // Initial mount sets data-entering when duration > 0
    expect(sheetEl.dataset.entering).toBe('1');
    expect(dialog.dataset.entering).toBe('1');

    // Touching close button never toggles data-dragging
    act(() => {
      closeBtn.dispatchEvent(makeTouchEvent('touchstart', closeBtn, 40, 200));
    });
    expect(sheetEl.dataset.dragging).toBeUndefined();
    act(() => {
      closeBtn.dispatchEvent(makeTouchEvent('touchend', closeBtn, 40, 200));
      fireEvent.click(closeBtn);
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    // animationend clears data-entering so changing --ag-drawer-duration later cannot replay entrance
    act(() => {
      sheetEl.dispatchEvent(new Event('animationend', { bubbles: false }));
    });
    expect(sheetEl.dataset.entering).toBeUndefined();
    expect(dialog.dataset.entering).toBeUndefined();

    document.documentElement.style.setProperty('--ag-drawer-duration', '320ms');
    expect(sheetEl.dataset.entering).toBeUndefined();
  });
});

describe('Remote Access PIN lock gate', () => {
  beforeEach(async () => {
    MockEventSource.instances = [];
    window.localStorage.clear();
    window.sessionStorage.clear();
    await __resetIdbForTests();
    remoteStore.logoutToken();
    remoteStore.destroy();
  });

  afterEach(() => {
    cleanup();
    remoteStore.logoutToken();
    remoteStore.destroy();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('locks behind PIN gate before calling bootstrap, handles wrong PIN, and keeps pinSessionToken strictly in memory', async () => {
    window.history.replaceState(null, '', '/?t=tok-pin-test');
    vi.stubGlobal('EventSource', MockEventSource as unknown as typeof EventSource);

    let bootstrapCalls = 0;
    let receivedPinSessionHeader = '';

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = new Headers(init?.headers || {});
        if (url.includes('/api/v1/auth/pin-status')) {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ ok: true, pinRequired: true, pinVerified: false })
          };
        }
        if (url.includes('/api/v1/auth/verify-pin')) {
          const body = JSON.parse(String(init?.body || '{}')) as { pin?: string };
          if (body.pin !== '2580') {
            return {
              ok: false,
              status: 401,
              text: async () =>
                JSON.stringify({ ok: false, error: 'INVALID_PIN', remainingAttempts: 4 })
            };
          }
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                ok: true,
                pinRequired: true,
                pinVerified: true,
                pinSessionToken: 'mem-pin-session-xyz'
              })
          };
        }
        if (url.includes('/api/v1/bootstrap')) {
          bootstrapCalls += 1;
          receivedPinSessionHeader = headers.get('X-Agy-Pin-Session') || '';
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                ok: true,
                channel: 'cloudflare',
                permissionLevel: 'L1',
                writeEnabled: true,
                models: [],
                workspaces: [],
                sessions: []
              })
          };
        }
        return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
      })
    );

    render(<App />);

    // PIN gate appears and bootstrap has NOT been called yet
    expect(await screen.findByTestId('pin-gate-card')).toBeInTheDocument();
    expect(screen.getByRole('main')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(bootstrapCalls).toBe(0);

    // Wrong PIN displays remaining attempts
    const pinInput = screen.getByTestId('pin-input') as HTMLInputElement;
    expect(pinInput.getAttribute('aria-label')).toBeTruthy();
    fireEvent.input(pinInput, { target: { value: '0000' } });
    fireEvent.click(screen.getByTestId('pin-submit-btn'));
    expect(await screen.findByTestId('pin-error')).toBeInTheDocument();
    expect(bootstrapCalls).toBe(0);

    // Correct PIN unlocks, calls bootstrap with X-Agy-Pin-Session, and never persists pinSessionToken
    fireEvent.input(pinInput, { target: { value: '2580' } });
    fireEvent.click(screen.getByTestId('pin-submit-btn'));

    await waitFor(() => {
      expect(screen.queryByTestId('pin-gate-card')).toBeNull();
      expect(bootstrapCalls).toBe(1);
      expect(MockEventSource.instances.length).toBeGreaterThan(0);
    });
    expect(receivedPinSessionHeader).toBe('mem-pin-session-xyz');
    expect(MockEventSource.instances[0].url).toContain('pin_session=mem-pin-session-xyz');

    // Verify pinSessionToken is NEVER written to localStorage or sessionStorage
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i) || '';
      expect(window.localStorage.getItem(k)).not.toContain('mem-pin-session-xyz');
    }
    for (let i = 0; i < window.sessionStorage.length; i++) {
      const k = window.sessionStorage.key(i) || '';
      expect(window.sessionStorage.getItem(k)).not.toContain('mem-pin-session-xyz');
    }
  });
});
