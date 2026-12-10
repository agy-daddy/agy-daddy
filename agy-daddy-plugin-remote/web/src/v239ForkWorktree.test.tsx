import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LeftDrawer } from './drawers/LeftDrawer';
import { I18nProvider } from './i18n';
import { ThemeProvider } from './theme/ThemeProvider';
import type { HostProject, SessionSummary, WorktreeDto } from './types';

function makeWorktree(overrides: Partial<WorktreeDto> & { worktreeId: string; path: string }): WorktreeDto {
  return {
    uri: `file://${overrides.path}`,
    displaySubpath: 'wt-1',
    branch: 'feat/native',
    displayLabel: 'feat/native',
    isMain: false,
    bare: false,
    detached: false,
    locked: false,
    prunable: false,
    exists: true,
    status: 'ready',
    collapsed: false,
    allowed: true,
    ...overrides,
  };
}

function makeSession(overrides: Partial<SessionSummary> & { cascadeId: string }): SessionSummary {
  return {
    title: overrides.cascadeId,
    summary: '',
    status: 'CASCADE_RUN_STATUS_IDLE',
    stepCount: 4,
    lastModifiedTime: '2026-12-10T01:00:00.000Z',
    workspaceUri: 'file:///workspace/demo',
    branchName: 'main',
    projectId: 'proj-1',
    ...overrides,
  };
}

describe('v2.39 Fork, forkedFrom badge, native worktree & 5-state ring (Mobile PWA)', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders native origin badge, 5-state ring, forkedFrom badge, and Fork action sheet items', () => {
    const onForkSession = vi.fn().mockResolvedValue(true);
    const wtNative = makeWorktree({
      worktreeId: 'wt-native',
      path: '/Users/dev/.gemini/antigravity/worktrees/demo/wt-1',
      origin: 'native',
      needsAttentionCount: 1,
    });
    const wtMain = makeWorktree({
      worktreeId: 'wt-main',
      path: '/workspace/demo',
      isMain: true,
      displaySubpath: 'Main',
      branch: 'main',
      displayLabel: 'main',
    });

    const proj: HostProject = {
      id: 'proj-1',
      name: 'demo',
      uri: 'file:///workspace/demo',
      path: '/workspace/demo',
      rootPath: '/workspace/demo',
      repoRootPath: '/workspace/demo',
      isMultiWorktree: true,
      worktrees: [wtMain, wtNative],
    };

    const sessions: SessionSummary[] = [
      makeSession({
        cascadeId: 'cid-child',
        title: 'Forked Mobile',
        worktreeId: 'wt-native',
        worktreePath: wtNative.path,
        stepCount: 4,
        forkedFrom: { conversationId: 'cid-parent-9999', stepIndex: 2 },
      }),
    ];

    render(
      <ThemeProvider>
        <I18nProvider>
          <LeftDrawer
            workspaces={[{ uri: 'file:///workspace/demo', name: 'demo', path: '/workspace/demo' }]}
            orgRevision={1}
            pins={{ sessions: [], projects: [], groups: [] }}
            channel="loopback"
            token="tok"
            appearance="auto"
            soundAlert={false}
            vibrateAlert={false}
            pushSubscribed={false}
            pushBusy={false}
            onTogglePin={vi.fn(async () => {})}
            onCreateGroup={vi.fn(async () => {})}
            onRenameGroup={vi.fn(async () => {})}
            onDeleteGroup={vi.fn(async () => {})}
            onToggleGroupCollapsed={vi.fn(async () => {})}
            onToggleNodeCollapsed={vi.fn(async () => {})}
            onAssignProjectGroup={vi.fn(async () => {})}
            onRenameProject={vi.fn(async () => {})}
            onRemoveProject={vi.fn(async () => {})}
            onRefreshWorktrees={vi.fn(async () => {})}
            onMutateWorktree={vi.fn(async () => true)}
            onOpenWorktreeInRightDrawer={vi.fn()}
            onShowToast={vi.fn()}
            onReorderOrg={vi.fn(async () => {})}
            onArchiveSession={vi.fn(async () => true)}
            onDeleteSession={vi.fn(async () => ({ ok: true }))}
            onLoadArchived={vi.fn(async () => {})}
            onOpenNewProject={vi.fn()}
            onCycleAppearance={vi.fn()}
            onToggleSound={vi.fn()}
            onToggleVibrate={vi.fn()}
            onTogglePush={vi.fn()}
            onTestPush={vi.fn()}
            onOpenChannels={vi.fn()}
            onClose={vi.fn()}
            sessions={sessions}
            projects={[proj]}
            groups={[]}
            collapsedNodes={{ projects: {}, worktrees: {} }}
            permissionLevel="L1"
            activeSessionId="cid-child"
            onSelectSession={vi.fn()}
            onCreateSession={vi.fn()}
            onForkSession={onForkSession}
            onAssignSessionProject={vi.fn()}
          />
        </I18nProvider>
      </ThemeProvider>,
    );

    expect(screen.getByTestId('worktree-native-badge-wt-native')).toBeTruthy();
    expect(screen.getByTestId('worktree-ring-wt-native')).toHaveAttribute(
      'data-ring-status',
      'needs_approval',
    );
    expect(screen.getByTestId('worktree-ring-wt-main')).toHaveAttribute('data-ring-status', 'idle');
    expect(screen.getByTestId('session-forked-badge-cid-child')).toBeTruthy();

    // Open session action sheet via context menu
    const row = screen.getByTestId('session-forked-badge-cid-child').closest('[data-dnd-id]') as HTMLElement;
    fireEvent.contextMenu(row);

    const forkCurrentBtn = screen.getByTestId('action-fork-current');
    const forkWorktreeBtn = screen.getByTestId('action-fork-worktree');
    expect(forkCurrentBtn).not.toBeDisabled();
    expect(forkWorktreeBtn).not.toBeDisabled();

    fireEvent.click(forkCurrentBtn);
    expect(onForkSession).toHaveBeenCalledWith('cid-child', 'FORK_TARGET_CURRENT_WORKSPACE');
  });
});
