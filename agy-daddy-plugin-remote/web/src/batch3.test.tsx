import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LeftDrawer, type LeftDrawerProps } from './drawers/LeftDrawer';
import { RightDrawer } from './drawers/RightDrawer';
import { I18nProvider } from './i18n';
import { SwipeDrawerShell } from './layout/SwipeDrawerShell';
import GitWorkbench, { resolveWorktreeInputPath } from './lazy/GitWorkbench';
import WorktreeSheet from './lazy/WorktreeSheet';
import { CustomMenuSheet } from './sheets/CustomMenuSheet';
import { api } from './store/api';
import { ThemeProvider } from './theme/ThemeProvider';

describe('AGYD-54 (Batch 3 #11-#13): Remote UI details & accessibility', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage?.clear();
  });

  afterEach(() => {
    cleanup();
  });

  it('#11: RightDrawer hides top sandbox pill on pty tab so PtyTerminal renders a single sandbox bar', async () => {
    vi.spyOn(api, 'listPtySessions').mockResolvedValue({
      ok: true,
      channel: 'lan',
      confirmRequired: false,
      runtimeAvailable: true,
      sessions: []
    });

    const baseProps = {
      open: true,
      activeTab: 'pty' as const,
      rootPath: '/ws/repo',
      worktreeBranch: 'main',
      sessionId: 's1',
      permissionLevel: 'L2' as const,
      channel: 'lan',
      token: 'tok',
      inspectTargetFile: '',
      onSelectTab: vi.fn(),
      onClose: vi.fn(),
      onInjectQuote: vi.fn(),
      onShowToast: vi.fn(),
      onRefreshDiffBadge: vi.fn()
    };

    const { rerender } = render(
      <I18nProvider locale="zh-CN">
        <RightDrawer {...baseProps} />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('pty-sandbox-capsule')).toBeTruthy();
    });
    expect(screen.queryByTestId('right-drawer-sandbox-pill')).toBeNull();

    rerender(
      <I18nProvider locale="zh-CN">
        <RightDrawer {...baseProps} activeTab="artifacts" />
      </I18nProvider>
    );

    expect(screen.getByTestId('right-drawer-sandbox-pill')).toBeTruthy();
  });

  it('#12a: resolveWorktreeInputPath maps relative paths to sibling dir and flags inside-repo paths', () => {
    expect(resolveWorktreeInputPath('/ws/repo', 'feat/agyd28-wt')).toEqual({
      resolvedPath: '/ws/repo-feat-agyd28-wt',
      isRelativeToParent: true,
      isInsideRepo: false
    });
    expect(resolveWorktreeInputPath('/ws/repo', './inside')).toEqual({
      resolvedPath: '/ws/repo/inside',
      isRelativeToParent: false,
      isInsideRepo: true
    });
    expect(resolveWorktreeInputPath('/ws/repo', '/ws/repo/sub')).toEqual({
      resolvedPath: '/ws/repo/sub',
      isRelativeToParent: false,
      isInsideRepo: true
    });
    expect(resolveWorktreeInputPath('/ws/repo', '../other-wt')).toEqual({
      resolvedPath: '/ws/other-wt',
      isRelativeToParent: false,
      isInsideRepo: false
    });
  });

  it('#12b: GitWorkbench localizes buttons, resolves sibling worktree path, and supports safe worktree removal', async () => {
    vi.spyOn(api, 'getGitDiff').mockResolvedValue({
      ok: true,
      branch: 'main',
      files: [{ path: 'README.md', status: 'M', staged: false, additions: 1, deletions: 0 }]
    });
    vi.spyOn(api, 'getGitWorktrees').mockResolvedValue({
      ok: true,
      worktrees: [
        { path: '/ws/repo', branch: 'main', isCurrent: true, isMain: true },
        { path: '/ws/repo-feat-wt', branch: 'feat/wt', isCurrent: false, isMain: false }
      ]
    });
    const wtSpy = vi.spyOn(api, 'gitWorktree').mockResolvedValue({ ok: true, worktrees: [] });

    render(
      <I18nProvider locale="zh-CN">
        <GitWorkbench
          rootPath="/ws/repo"
          permissionLevel="L2"
          onShowToast={vi.fn()}
          onRefreshDiffBadge={vi.fn()}
        />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('推送')).toBeTruthy();
      expect(screen.getByText('暂存')).toBeTruthy();
      expect(screen.getByText('提交')).toBeTruthy();
    });

    // Relative path resolves to sibling directory with preview hint
    const pathInput = screen.getByPlaceholderText('Worktree 路径') as HTMLInputElement;
    fireEvent.input(pathInput, { target: { value: 'feat/agyd28-wt' } });
    expect(screen.getByTestId('git-wt-path-hint').textContent).toContain('/ws/repo-feat-agyd28-wt');

    fireEvent.click(screen.getByText('+新建'));
    await waitFor(() => {
      expect(wtSpy).toHaveBeenCalledWith({
        root: '/ws/repo',
        action: 'create',
        path: '/ws/repo-feat-agyd28-wt',
        branch: undefined,
        createBranch: false
      });
    });

    // Inside-repo path shows warning
    fireEvent.input(pathInput, { target: { value: './sub' } });
    expect(screen.getByTestId('git-wt-inside-warn')).toBeTruthy();

    // Non-current non-main worktree has two-step remove
    const removeBtns = screen.getAllByTestId('git-wt-remove-btn');
    expect(removeBtns.length).toBe(1);
    fireEvent.click(removeBtns[0]);
    fireEvent.click(screen.getByTestId('git-wt-remove-confirm'));

    await waitFor(() => {
      expect(wtSpy).toHaveBeenCalledWith({
        root: '/ws/repo',
        action: 'remove',
        path: '/ws/repo-feat-wt'
      });
    });
  });

  it('#12c: CustomMenuSheet localizes all 6 diagnostics labels and details in zh-CN', async () => {
    vi.spyOn(api, 'getDiagnostics').mockResolvedValue({
      ok: true,
      mode: 'readonly-safe',
      hostControlAvailable: false,
      checkedAt: Date.now(),
      summary: { okCount: 5, warnCount: 1, failCount: 0 },
      checks: [
        { id: 'rpc', label: 'Antigravity RPC', status: 'ok', detail: 'Connected' },
        { id: 'harness', label: 'Session Harness', status: 'warn', detail: 'Using standalone RPC adapter' },
        { id: 'telemetry_services', label: 'Telemetry Services', status: 'ok', detail: 'context:ok usage:ok quota:off' },
        { id: 'channels_tunnel', label: 'Channels & Tunnel', status: 'ok', detail: 'Local/LAN channels active' },
        { id: 'workspace_roots', label: 'Workspace Roots', status: 'ok', detail: '2/2 readable root(s)' },
        { id: 'push_sse', label: 'SSE & Web Push', status: 'ok', detail: 'SSE + VAPID Push ready' }
      ]
    });
    vi.spyOn(api, 'listCommands').mockResolvedValue({ ok: true, commands: [] });

    render(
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
          onClose={vi.fn()}
        />
      </I18nProvider>
    );

    fireEvent.click(screen.getByTestId('menu-diagnostics-toggle'));

    await waitFor(() => {
      expect(screen.getByText('已连接')).toBeTruthy();
      expect(screen.getByText('会话 Harness')).toBeTruthy();
      expect(screen.getByText('使用独立 RPC 适配器')).toBeTruthy();
      expect(screen.getByText('遥测服务')).toBeTruthy();
      expect(screen.getByText('上下文:正常 用量:正常 配额:关闭')).toBeTruthy();
      expect(screen.getByText('通道与隧道')).toBeTruthy();
      expect(screen.getByText('本地/局域网通道已启用')).toBeTruthy();
      expect(screen.getByText('工作区根目录')).toBeTruthy();
      expect(screen.getByText('2/2 个可读根目录')).toBeTruthy();
      expect(screen.getByText('SSE 与 Web 推送')).toBeTruthy();
      expect(screen.getByText('SSE + VAPID 推送就绪')).toBeTruthy();
    });
  });

  it('#13: SwipeDrawerShell sets inert on closed drawers, RightDrawer close aria-label is fixed, and WorktreeSheet closes on Escape', () => {
    const onSetLeft = vi.fn();
    const onSetRight = vi.fn();
    const onCloseWt = vi.fn();

    const { rerender } = render(
      <I18nProvider locale="zh-CN">
        <SwipeDrawerShell
          leftOpen={false}
          rightOpen={false}
          onSetLeft={onSetLeft}
          onSetRight={onSetRight}
          leftContent={<button type="button">left-btn</button>}
          rightContent={
            <RightDrawer
              open={false}
              activeTab="diff"
              rootPath="/ws/repo"
              sessionId="s1"
              permissionLevel="L2"
              token="tok"
              inspectTargetFile=""
              onSelectTab={vi.fn()}
              onClose={() => onSetRight(false)}
              onInjectQuote={vi.fn()}
              onShowToast={vi.fn()}
              onRefreshDiffBadge={vi.fn()}
            />
          }
        >
          <div>main</div>
        </SwipeDrawerShell>
        <WorktreeSheet
          open={true}
          repoRoot="/ws/repo"
          repoName="repo"
          permissionLevel="L2"
          onSubmit={vi.fn(async () => true)}
          onClose={onCloseWt}
        />
      </I18nProvider>
    );

    const leftDrawer = screen.getByTestId('left-drawer') as HTMLElement & { inert: boolean };
    const rightDrawer = screen.getByTestId('right-drawer') as HTMLElement & { inert: boolean };
    expect(leftDrawer.hasAttribute('inert') || leftDrawer.inert).toBe(true);
    expect(rightDrawer.hasAttribute('inert') || rightDrawer.inert).toBe(true);

    // RightDrawer close button aria-label is "关闭右侧工作区抽屉"
    expect(screen.getByLabelText('关闭右侧工作区抽屉')).toBeTruthy();

    // Pressing Escape closes WorktreeSheet and does not propagate to SwipeDrawerShell
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onCloseWt).toHaveBeenCalledTimes(1);
    expect(onSetLeft).not.toHaveBeenCalled();

    // Opening left drawer removes inert from left-drawer while keeping right-drawer inert
    rerender(
      <I18nProvider locale="zh-CN">
        <SwipeDrawerShell
          leftOpen={true}
          rightOpen={false}
          onSetLeft={onSetLeft}
          onSetRight={onSetRight}
          leftContent={<button type="button">left-btn</button>}
          rightContent={<div />}
        >
          <div>main</div>
        </SwipeDrawerShell>
      </I18nProvider>
    );
    expect(leftDrawer.hasAttribute('inert')).toBe(false);
    expect(rightDrawer.hasAttribute('inert') || rightDrawer.inert).toBe(true);
  });

  it('#13b: real LeftDrawer -> lazy WorktreeSheet unmounts modal on Escape without closing LeftDrawer', async () => {
    const onSetLeft = vi.fn();
    const leftProps: LeftDrawerProps = {
      sessions: [
        {
          cascadeId: 's1',
          title: 'Session One',
          summary: '',
          status: 'IDLE',
          needsAttention: false,
          stepCount: 2,
          lastModifiedTime: '2026-12-05T00:00:00Z',
          workspaceUri: 'file:///ws/repo',
          branchName: 'main',
          projectId: 'proj-repo',
          projectName: 'repo'
        }
      ],
      archivedList: [],
      archivedCount: 0,
      activeSessionId: 's1',
      workspaces: [{ uri: 'file:///ws/repo', name: 'repo', path: '/ws/repo' }],
      groups: [],
      projects: [
        {
          id: 'proj-repo',
          name: 'repo',
          uri: 'file:///ws/repo',
          path: '/ws/repo',
          repoRootPath: '/ws/repo',
          groupId: null,
          pinned: false,
          branchName: 'main',
          sessionCount: 1,
          lastModifiedTime: '2026-12-05T00:00:00Z',
          isMultiWorktree: false,
          worktrees: []
        }
      ],
      collapsedNodes: { projects: {}, worktrees: {} },
      orgRevision: 1,
      pins: { sessions: [], projects: [], groups: [] },
      channel: 'loopback',
      permissionLevel: 'L2',
      token: 'tok',
      appearance: 'auto',
      soundAlert: false,
      vibrateAlert: false,
      pushSubscribed: false,
      pushBusy: false,
      onSelectSession: vi.fn(),
      onCreateSession: vi.fn(async () => {}),
      onTogglePin: vi.fn(async () => {}),
      onCreateGroup: vi.fn(async () => {}),
      onRenameGroup: vi.fn(async () => {}),
      onDeleteGroup: vi.fn(async () => {}),
      onToggleGroupCollapsed: vi.fn(async () => {}),
      onToggleNodeCollapsed: vi.fn(async () => {}),
      onAssignProjectGroup: vi.fn(async () => {}),
      onAssignSessionProject: vi.fn(async () => true),
      onRenameProject: vi.fn(async () => {}),
      onRemoveProject: vi.fn(async () => {}),
      onRefreshWorktrees: vi.fn(async () => {}),
      onMutateWorktree: vi.fn(async () => true),
      onOpenWorktreeInRightDrawer: vi.fn(),
      onShowToast: vi.fn(),
      onReorderOrg: vi.fn(async () => {}),
      onArchiveSession: vi.fn(async () => true),
      onDeleteSession: vi.fn(async () => ({ ok: true })),
      onLoadArchived: vi.fn(async () => {}),
      onOpenNewProject: vi.fn(),
      onCycleAppearance: vi.fn(),
      onToggleSound: vi.fn(),
      onToggleVibrate: vi.fn(),
      onTogglePush: vi.fn(),
      onTestPush: vi.fn(),
      onOpenChannels: vi.fn(),
      onClose: vi.fn()
    };

    const renderShell = (orgRevision: number) => (
      <I18nProvider locale="zh-CN">
        <ThemeProvider>
          <SwipeDrawerShell
            leftOpen={true}
            rightOpen={false}
            onSetLeft={onSetLeft}
            onSetRight={vi.fn()}
            leftContent={<LeftDrawer {...leftProps} orgRevision={orgRevision} />}
            rightContent={<div />}
          >
            <div>main</div>
          </SwipeDrawerShell>
        </ThemeProvider>
      </I18nProvider>
    );

    const { rerender } = render(renderShell(1));

    // 1) Open lazy WorktreeSheet from project '...' menu, press Escape on window
    fireEvent.click(screen.getByTestId('project-more-proj-repo'));
    fireEvent.click(screen.getByTestId('action-new-worktree'));
    expect(await screen.findByTestId('worktree-create-modal')).toBeTruthy();

    fireEvent.keyDown(window, { key: 'Escape' });

    await waitFor(() => {
      expect(screen.queryByTestId('worktree-create-modal')).toBeNull();
    });
    expect(onSetLeft).not.toHaveBeenCalled();

    // 2) Re-open WorktreeSheet, trigger parent re-render, press Escape from focused input inside modal
    fireEvent.click(screen.getByTestId('project-more-proj-repo'));
    fireEvent.click(screen.getByTestId('action-new-worktree'));
    expect(await screen.findByTestId('worktree-create-modal')).toBeTruthy();

    rerender(renderShell(2));
    const branchInput = screen.getByPlaceholderText('feat/my-branch');
    fireEvent.keyDown(branchInput, { key: 'Escape', bubbles: true, cancelable: true });

    await waitFor(() => {
      expect(screen.queryByTestId('worktree-create-modal')).toBeNull();
    });
    expect(onSetLeft).not.toHaveBeenCalled();

    // 3) Subsequent Escape after modal unmounts closes LeftDrawer normally
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onSetLeft).toHaveBeenCalledWith(false);
  });
});
