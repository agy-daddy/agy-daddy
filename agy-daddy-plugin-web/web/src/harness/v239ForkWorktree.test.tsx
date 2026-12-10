import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n';
import type { ProjectItem, SessionSummary, WorktreeDto } from '../types';
import { SessionSidebar } from './SessionSidebar';
import { WorktreeSubgroupItem } from './WorktreeSubgroupItem';

function makeSession(overrides: Partial<SessionSummary> & { cascadeId: string }): SessionSummary {
  return {
    title: overrides.cascadeId,
    summary: '',
    status: 'CASCADE_RUN_STATUS_IDLE',
    stepCount: 4,
    lastModifiedTime: '2026-12-10T01:00:00.000Z',
    createdTime: '2026-12-10T00:00:00.000Z',
    workspaceUri: 'file:///workspace/demo',
    gitRootUri: 'file:///workspace/demo',
    repoName: 'demo',
    branchName: 'main',
    workspaces: [],
    ...overrides,
  };
}

function makeWorktree(overrides: Partial<WorktreeDto> & { worktreeId: string; path: string }): WorktreeDto {
  return {
    uri: `file://${overrides.path}`,
    displaySubpath: 'wt-1',
    head: 'abcdef1234567890',
    headShort: 'abcdef1',
    branch: 'feat/v239',
    displayLabel: 'feat/v239',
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

const DEMO_PROJECT: ProjectItem = {
  id: 'proj-1',
  name: 'demo',
  rootPath: '/workspace/demo',
  repoRootPath: '/workspace/demo',
  groupId: null,
  pinned: false,
  collapsed: false,
};

describe('v2.39 Fork, forkedFrom badge, and native worktree badge (PC Web)', () => {
  it('renders native origin badge on WorktreeSubgroupItem when origin=native', () => {
    const wt = makeWorktree({
      worktreeId: 'wt-native-1',
      path: '/Users/dev/.gemini/antigravity/worktrees/demo/wt-1',
      origin: 'native',
    });
    render(
      <I18nProvider>
        <WorktreeSubgroupItem
          project={DEMO_PROJECT}
          worktree={wt}
          sessions={[]}
          isExpanded={false}
          isActiveWorktree={false}
          isMenuOpen={false}
          creating={false}
          canMutateOrg={true}
          canAdminWorkspace={true}
          isL0={false}
          t={(key) => (key === 'worktree.nativeTag' ? 'Official' : key)}
          onToggleExpand={vi.fn()}
          onToggleMenu={vi.fn()}
          onCreateSession={vi.fn()}
          renderSessionRow={() => null}
        />
      </I18nProvider>,
    );
    expect(screen.getByTestId('worktree-native-badge-wt-native-1')).toHaveTextContent('Official');
  });

  it('renders forkedFrom badge and Fork menu actions (disabling 0/1-step sessions)', () => {
    const onForkSession = vi.fn();
    const sessions: SessionSummary[] = [
      makeSession({
        cascadeId: 'cid-forked',
        title: 'Forked Child',
        projectId: 'proj-1',
        stepCount: 4,
        forkedFrom: { conversationId: 'cid-parent-1234', stepIndex: 3 },
      }),
      makeSession({
        cascadeId: 'cid-zero',
        title: 'Zero Step',
        projectId: 'proj-1',
        stepCount: 0,
      }),
    ];

    render(
      <I18nProvider>
        <SessionSidebar
          sessions={sessions}
          projects={[DEMO_PROJECT]}
          activeSessionId="cid-forked"
          permissionLevel="L1"
          onSelectSession={vi.fn()}
          onCreateSession={vi.fn()}
          onForkSession={onForkSession}
        />
      </I18nProvider>,
    );

    expect(screen.getByTestId('session-forked-badge-cid-forked')).toBeInTheDocument();

    // Open menu for cid-forked
    fireEvent.click(screen.getByTestId('session-actions-cid-forked'));
    const forkCurrent = screen.getByTestId('fork-current-session-cid-forked');
    const forkWorktree = screen.getByTestId('fork-worktree-session-cid-forked');
    expect(forkCurrent).not.toBeDisabled();
    expect(forkWorktree).not.toBeDisabled();

    fireEvent.click(forkWorktree);
    expect(onForkSession).toHaveBeenCalledWith(
      expect.objectContaining({ cascadeId: 'cid-forked' }),
      'FORK_TARGET_NEW_WORKTREE',
    );

    // Open menu for cid-zero (0 steps -> disabled with unavailable hint)
    fireEvent.click(screen.getByTestId('session-actions-cid-zero'));
    expect(screen.getByTestId('fork-current-session-cid-zero')).toBeDisabled();
    expect(screen.getByTestId('fork-worktree-session-cid-zero')).toBeDisabled();
  });
});
