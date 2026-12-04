import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from './i18n';
import { Composer } from './chat/Composer';
import { NewProjectSheet } from './lazy/NewProjectSheet';
import { RemoteStoreController } from './store/useRemoteStore';
import { api } from './store/api';
import * as idb from './store/idb';

describe('AGYD-53 Batch 2 regressions (#5–#10)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('#5: Composer closes slash presets popover on non-slash input, delete, Escape, and send', () => {
    const onTextChange = vi.fn();
    const onSend = vi.fn();

    const baseProps = {
      text: '',
      images: [],
      presets: [
        { id: 'p1', label: 'Review', prompt: 'Please review', mode: 'chat' as const }
      ],
      models: [{ id: 'm1', label: 'Model 1' }],
      selectedModelId: 'm1',
      chatMode: 'chat' as const,
      permissionLevel: 'L2' as const,
      running: false,
      voiceSupported: false,
      onTextChange,
      onAddImage: vi.fn(),
      onRemoveImage: vi.fn(),
      onModelChange: vi.fn(),
      onChatModeChange: vi.fn(),
      onOpenTelemetry: vi.fn(),
      onCompact: vi.fn(),
      onSend,
      onCancel: vi.fn(),
      onOptimize: vi.fn().mockResolvedValue(null)
    };

    const { rerender } = render(
      <I18nProvider locale="zh-CN" onLocaleChange={vi.fn()}>
        <Composer {...baseProps} />
      </I18nProvider>
    );

    const ta = screen.getByRole('textbox') as HTMLTextAreaElement;

    // Type '/' -> opens popover
    fireEvent.input(ta, { target: { value: '/' } });
    expect(screen.getByText('Review')).toBeInTheDocument();

    // Type non-slash text -> closes popover
    fireEvent.input(ta, { target: { value: 'hello' } });
    expect(screen.queryByText('Review')).not.toBeInTheDocument();

    // Re-open with '/' and delete -> closes popover
    fireEvent.input(ta, { target: { value: '/' } });
    expect(screen.getByText('Review')).toBeInTheDocument();
    fireEvent.input(ta, { target: { value: '' } });
    expect(screen.queryByText('Review')).not.toBeInTheDocument();

    // Re-open with '/' and press Escape -> closes popover
    fireEvent.input(ta, { target: { value: '/' } });
    expect(screen.getByText('Review')).toBeInTheDocument();
    fireEvent.keyDown(ta, { key: 'Escape' });
    expect(screen.queryByText('Review')).not.toBeInTheDocument();

    // Re-open with '/' and send -> closes popover
    rerender(
      <I18nProvider locale="zh-CN" onLocaleChange={vi.fn()}>
        <Composer {...baseProps} text="/" />
      </I18nProvider>
    );
    fireEvent.input(ta, { target: { value: '/' } });
    expect(screen.getByText('Review')).toBeInTheDocument();
    fireEvent.keyDown(ta, { key: 'Enter' });
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Review')).not.toBeInTheDocument();
  });

  it('#6: restores last active session and its draft across plain URL reload', async () => {
    window.localStorage.setItem('agy_remote_last_session_v1', JSON.stringify('sess-2'));
    vi.spyOn(idb, 'loadSessionsCache').mockResolvedValue([
      { cascadeId: 'sess-1', title: 'S1', summary: '', status: 'IDLE', stepCount: 1, lastModifiedTime: '', workspaceUri: '', branchName: '' },
      { cascadeId: 'sess-2', title: 'S2', summary: '', status: 'IDLE', stepCount: 1, lastModifiedTime: '', workspaceUri: '', branchName: '' }
    ]);
    vi.spyOn(idb, 'loadQueue').mockResolvedValue([]);
    vi.spyOn(idb, 'loadSessionSnapshot').mockResolvedValue(null);
    const loadDraftSpy = vi.spyOn(idb, 'loadDraft').mockImplementation(async (sid) =>
      sid === 'sess-2' ? 'my saved draft' : ''
    );

    const store = new RemoteStoreController();
    expect(store.getState().activeSessionId).toBe('sess-2');

    // Call hydrateCachesAndSync with connectAndSync stubbed
    vi.spyOn(store as unknown as { connectAndSync: () => Promise<void> }, 'connectAndSync').mockResolvedValue();
    await (store as unknown as { hydrateCachesAndSync: () => Promise<void> }).hydrateCachesAndSync();

    expect(loadDraftSpy).toHaveBeenCalledWith('sess-2');
    expect(store.getState().activeSessionId).toBe('sess-2');
    expect(store.getState().composerText).toBe('my saved draft');
    store.destroy();
  });

  it('#6 P2 regression: clears stale draft when last active session is gone and connectAndSync falls back to another session', async () => {
    window.localStorage.setItem('agy_remote_last_session_v1', JSON.stringify('gone-session'));
    vi.spyOn(idb, 'loadDraft').mockImplementation(async (sid) =>
      sid === 'gone-session' ? 'OLD DRAFT FROM DELETED SESSION' : ''
    );
    vi.spyOn(api, 'bootstrap').mockResolvedValue({
      ok: true,
      permissionLevel: 'L2',
      writeEnabled: true,
      rpcConnected: true,
      models: []
    } as any);
    vi.spyOn(api, 'listSessions').mockResolvedValue({
      ok: true,
      rpcConnected: true,
      sessions: [
        { cascadeId: 'sess-1', title: 'S1', summary: '', status: 'IDLE', stepCount: 1, lastModifiedTime: '', workspaceUri: '', branchName: '' }
      ]
    } as any);
    vi.spyOn(api, 'getSessionOrg').mockResolvedValue({ ok: true, groups: [], projects: [], pins: { groups: [], projects: [], sessions: [] } } as any);
    vi.spyOn(api, 'getPresets').mockResolvedValue({ ok: true, presets: [], quickPrompts: [], frequentPrompts: [] } as any);
    vi.spyOn(api, 'getSession').mockResolvedValue({ ok: true, session: { cascadeId: 'sess-1', numTotalSteps: 1 }, events: [] } as any);
    vi.spyOn(api, 'listSessionQueue').mockResolvedValue({ ok: true, queue: [] } as any);
    vi.spyOn(api, 'snapshotFallback').mockResolvedValue({ ok: true, panels: {} } as any);

    const store = new RemoteStoreController();
    (store as unknown as { setState: (p: Record<string, unknown>) => void }).setState({
      token: 'tok-123',
      activeSessionId: 'gone-session',
      composerText: 'OLD DRAFT FROM DELETED SESSION'
    });

    await (store as unknown as { connectAndSync: () => Promise<void> }).connectAndSync();

    expect(store.getState().activeSessionId).toBe('sess-1');
    expect(store.getState().composerText).toBe('');
    store.destroy();
  });

  it('#7: syncs permissionLevel in real time on state.patch and logs out immediately on auth.revoked', () => {
    const store = new RemoteStoreController();
    (store as unknown as { setState: (p: Record<string, unknown>) => void }).setState({
      token: 'tok-123',
      permissionLevel: 'L2',
      activeSessionId: 'sess-1',
      sessions: [{ cascadeId: 'sess-1', title: 'S1', status: 'IDLE', stepCount: 1 }]
    });

    const handleStatePatch = (
      store as unknown as { handleStatePatch: (p: Record<string, unknown>) => void }
    ).handleStatePatch.bind(store);

    handleStatePatch({
      key: 'state:host.permission@1',
      value: { permissionLevel: 'L0', allowRemoteWrite: false, writeEnabled: false }
    });
    expect(store.getState().permissionLevel).toBe('L0');

    handleStatePatch({
      key: 'state:host.permission@1',
      value: { permissionLevel: 'L1', allowRemoteWrite: true, writeEnabled: true }
    });
    expect(store.getState().permissionLevel).toBe('L1');

    const handleAuthRevoked = (
      store as unknown as { handleAuthRevoked: () => void }
    ).handleAuthRevoked.bind(store);
    handleAuthRevoked();

    expect(store.getState().token).toBe('');
    expect(store.getState().activeSessionId).toBe('');
    expect(store.getState().sessions).toEqual([]);
    expect(store.getState().authError).toBeTruthy();
    store.destroy();
  });

  it('#8: sendTestPush shows no-subscribers toast when sent === 0', async () => {
    vi.spyOn(api, 'testPush').mockResolvedValue({ ok: true, sent: 0 });
    const store = new RemoteStoreController();
    (store as unknown as { setState: (p: Record<string, unknown>) => void }).setState({ enablePushNotifications: true });

    await store.sendTestPush();
    expect(store.getState().toast).toContain('当前无已订阅的推送设备');
    store.destroy();
  });

  it('#9: NewProjectSheet renders checkingEnv only once and hides unavailable card while checking', async () => {
    let resolvePreflight: ((v: any) => void) | undefined;
    vi.spyOn(api, 'getRemotePreflight').mockImplementation(
      () => new Promise((resolve) => { resolvePreflight = resolve; })
    );
    vi.spyOn(api, 'browseWorkspace').mockResolvedValue({
      ok: true,
      path: '/tmp',
      parent: '/',
      entries: [],
      shortcuts: []
    } as any);

    render(
      <I18nProvider locale="zh-CN" onLocaleChange={vi.fn()}>
        <NewProjectSheet
          open={true}
          permissionLevel="L2"
          groups={[]}
          onCreateLocalProject={vi.fn().mockResolvedValue(null)}
          onRemoteCreated={vi.fn().mockResolvedValue(undefined)}
          onShowToast={vi.fn()}
          onClose={vi.fn()}
        />
      </I18nProvider>
    );

    // Switch to Google Drive tab while preflight is pending
    fireEvent.click(screen.getByText('Google Drive'));
    await waitFor(() => {
      const checkingNodes = screen.getAllByText('正在检测宿主机环境…');
      expect(checkingNodes.length).toBe(1);
    });
    expect(screen.queryByTestId('gdrive-unavailable-card')).not.toBeInTheDocument();

    // Switch to GitHub tab while still pending
    fireEvent.click(screen.getByText('GitHub'));
    const ghCheckingNodes = screen.getAllByText('正在检测宿主机环境…');
    expect(ghCheckingNodes.length).toBe(1);

    resolvePreflight?.({
      ok: true,
      github: { gitInstalled: true, ghInstalled: false, ghAuthenticated: false },
      gdrive: { tier: 'unavailable', mounts: [], rclone: { installed: false, driveRemotes: [] }, gdriveCli: { installed: false, authenticated: false } }
    });
  });

  it('#10: avoids false disconnected/L0 during bootstrapping and clears context for empty sessions', async () => {
    // 1. Composer bootstrapping placeholder
    render(
      <I18nProvider locale="zh-CN" onLocaleChange={vi.fn()}>
        <Composer
          text=""
          images={[]}
          presets={[]}
          models={[]}
          selectedModelId=""
          chatMode="chat"
          permissionLevel="L0"
          bootstrapping={true}
          running={false}
          voiceSupported={false}
          onTextChange={vi.fn()}
          onAddImage={vi.fn()}
          onRemoveImage={vi.fn()}
          onModelChange={vi.fn()}
          onChatModeChange={vi.fn()}
          onOpenTelemetry={vi.fn()}
          onCompact={vi.fn()}
          onSend={vi.fn()}
          onCancel={vi.fn()}
          onOptimize={vi.fn().mockResolvedValue(null)}
        />
      </I18nProvider>
    );
    const ta = screen.getByRole('textbox') as HTMLTextAreaElement;
    expect(ta.placeholder).not.toContain('L0 只读');
    cleanup();

    // 2. Empty session context isolation
    vi.spyOn(idb, 'loadSessionSnapshot').mockResolvedValue(null);
    vi.spyOn(idb, 'loadDraft').mockResolvedValue('');
    const store = new RemoteStoreController();
    (store as unknown as { setState: (p: Record<string, unknown>) => void }).setState({
      token: '',
      sessions: [
        { cascadeId: 'old-s', title: 'Old', status: 'IDLE', stepCount: 5 },
        { cascadeId: 'empty-s', title: 'New Empty', status: 'IDLE', stepCount: 0 }
      ],
      activeSessionId: 'old-s',
      telemetry: {
        context: { available: true, data: { used: 50000, budget: 200000 } }
      }
    });

    await store.selectSession('empty-s');
    expect(store.getState().telemetry.context?.available).toBe(false);
    expect(store.getState().telemetry.context?.data).toBeNull();

    // Incoming global telemetry.patch should not re-pollute empty session context
    const handleTelemetryPatch = (
      store as unknown as { handleTelemetryPatch: (p: Record<string, unknown>) => void }
    ).handleTelemetryPatch.bind(store);
    handleTelemetryPatch({
      panels: { context: { available: true, data: { used: 50000, budget: 200000 } } }
    });
    expect(store.getState().telemetry.context?.available).toBe(false);
    store.destroy();
  });
});
