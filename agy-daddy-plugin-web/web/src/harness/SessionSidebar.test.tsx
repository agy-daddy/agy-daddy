import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ThreeColumnShell } from '../layout/ThreeColumnShell';
import type { ProjectGroup, ProjectItem, SessionSummary } from '../types';
import {
  evaluateEventVisibility,
  partitionTimelineEvents,
  SessionSidebar,
  type VisibilityDecision,
} from './index';
import {
  buildOrderedIdsAfterDrop,
  partitionAndOrderItems,
  reorderWithinZone,
  resolveNextActiveSessionId,
} from './useSidebarDragSort';

function makeSession(overrides: Partial<SessionSummary> & { cascadeId: string }): SessionSummary {
  return {
    title: overrides.cascadeId,
    summary: '',
    status: 'CASCADE_RUN_STATUS_IDLE',
    stepCount: 3,
    lastModifiedTime: '2026-11-24T05:00:00Z',
    createdTime: '2026-11-24T04:00:00Z',
    workspaceUri: null,
    gitRootUri: null,
    repoName: null,
    branchName: null,
    workspaces: [],
    ...overrides,
  };
}

const sampleGroups: ProjectGroup[] = [
  { id: 'grp-work', name: 'Work', sortOrder: 1, collapsed: false },
  { id: 'grp-lab', name: 'Lab', sortOrder: 2, collapsed: true },
];

const sampleProjects: ProjectItem[] = [
  {
    id: 'proj-alpha',
    name: 'Alpha App',
    rootPath: '/Users/dev/alpha',
    groupId: 'grp-work',
    sessionCount: 2,
  },
  {
    id: 'proj-beta',
    name: 'Beta Implicit',
    rootPath: '/Users/dev/beta',
    groupId: null,
    implicit: true,
    sessionCount: 1,
  },
  {
    id: 'proj-lab',
    name: 'Lab Experiment',
    rootPath: '/Users/dev/lab',
    groupId: 'grp-lab',
    sessionCount: 0,
  },
];

describe('harness index visibility exports', () => {
  it('re-exports evaluateEventVisibility, partitionTimelineEvents, and VisibilityDecision', () => {
    const decision: VisibilityDecision = evaluateEventVisibility({
      seq: 1,
      kind: 'system',
      status: 'done',
      rawType: 'SYSTEM',
      payload: { message: '[swarm] internal update' },
    });
    expect(decision.visibility).toBe('hidden_by_default');
    const partitioned = partitionTimelineEvents([]);
    expect(partitioned).toEqual({ visibleEvents: [], hiddenCount: 0 });
  });
});

describe('SessionSidebar', () => {
  it('renders clean resting session rows without repo/branch/step clutter, shows 4-dot running and unread indicators', () => {
    const now = Date.now();
    const threeMinutesAgo = new Date(now - 3 * 60 * 1000).toISOString();
    const twoHoursAgo = new Date(now - 2 * 60 * 60 * 1000).toISOString();

    const sessions: SessionSummary[] = [
      makeSession({
        cascadeId: 's-running',
        title: 'Running Task',
        status: 'CASCADE_RUN_STATUS_RUNNING',
        isRunning: true,
        unread: true,
        stepCount: 12,
        repoName: 'secret-repo',
        branchName: 'feat/clean-ui',
        workspaceUri: 'file:///Users/dev/secret-ws',
        lastModifiedTime: threeMinutesAgo,
      }),
      makeSession({
        cascadeId: 's-unread',
        title: 'Unread Done Task',
        status: 'CASCADE_RUN_STATUS_IDLE',
        unread: true,
        stepCount: 7,
        repoName: 'alpha-repo',
        branchName: 'main',
        lastCompletedTime: threeMinutesAgo,
        lastModifiedTime: twoHoursAgo,
      }),
      makeSession({
        cascadeId: 's-read',
        title: 'Read Done Task',
        status: 'CASCADE_RUN_STATUS_IDLE',
        unread: false,
        stepCount: 4,
        lastModifiedTime: twoHoursAgo,
      }),
    ];

    render(
      <SessionSidebar
        sessions={sessions}
        activeSessionId="s-unread"
        onSelectSession={vi.fn()}
        onCreateSession={vi.fn()}
        onAssignSessionProject={vi.fn()}
      />,
    );

    const runningRow = document.querySelector('[data-session-id="s-running"]') as HTMLElement;
    const unreadRow = document.querySelector('[data-session-id="s-unread"]') as HTMLElement;
    const readRow = document.querySelector('[data-session-id="s-read"]') as HTMLElement;

    expect(runningRow).toHaveTextContent('Running Task');
    expect(runningRow).not.toHaveTextContent('secret-repo');
    expect(runningRow).not.toHaveTextContent('feat/clean-ui');
    expect(runningRow).not.toHaveTextContent('secret-ws');
    expect(runningRow).not.toHaveTextContent('12 steps');
    expect(screen.queryByTestId('assign-project-s-running')).not.toBeInTheDocument();

    expect(runningRow).toHaveAttribute('data-running', 'true');
    expect(runningRow).toHaveAttribute('aria-busy', 'true');
    expect(within(runningRow).getByTestId('session-running-s-running')).toBeInTheDocument();
    expect(within(runningRow).queryByTestId('session-unread-s-running')).not.toBeInTheDocument();

    expect(unreadRow).toHaveAttribute('data-running', 'false');
    expect(within(unreadRow).getByTestId('session-unread-s-unread')).toBeInTheDocument();
    expect(within(unreadRow).queryByTestId('session-running-s-unread')).not.toBeInTheDocument();
    expect(unreadRow).toHaveAttribute('data-active', 'true');

    expect(within(readRow).queryByTestId('session-unread-s-read')).not.toBeInTheDocument();
    expect(within(readRow).queryByTestId('session-running-s-read')).not.toBeInTheDocument();
  });

  it('orders pinned sessions by pinnedAt desc with project subtitle, and toggles pin without selecting row', () => {
    const onSelectSession = vi.fn();
    const onCreateSession = vi.fn();
    const onPinSession = vi.fn();

    const sessions: SessionSummary[] = [
      makeSession({
        cascadeId: 's-regular-old',
        title: 'Regular Old',
        lastModifiedTime: '2026-11-24T01:00:00Z',
      }),
      makeSession({
        cascadeId: 's-pin-earlier',
        title: 'Pinned Earlier',
        pinned: true,
        pinnedAt: '2026-11-24T06:00:00Z',
        projectId: null,
        lastModifiedTime: '2026-11-24T02:00:00Z',
      }),
      makeSession({
        cascadeId: 's-regular-new',
        title: 'Regular New',
        lastModifiedTime: '2026-11-24T09:00:00Z',
      }),
      makeSession({
        cascadeId: 's-pin-later',
        title: 'Pinned Later',
        pinned: true,
        pinnedAt: '2026-11-24T08:00:00Z',
        projectId: 'proj-alpha',
        lastModifiedTime: '2026-11-24T01:30:00Z',
      }),
    ];

    render(
      <SessionSidebar
        sessions={sessions}
        projects={sampleProjects}
        projectGroups={sampleGroups}
        onSelectSession={onSelectSession}
        onCreateSession={onCreateSession}
        onPinSession={onPinSession}
      />,
    );

    const pinnedSection = screen.getByTestId('pinned-sessions-section');
    const pinnedItems = within(pinnedSection).getAllByRole('listitem');
    expect(pinnedItems.map((el) => el.getAttribute('data-session-id'))).toEqual([
      's-pin-later',
      's-pin-earlier',
    ]);
    expect(pinnedItems[0]).toHaveTextContent('Alpha App');
    expect(pinnedItems[1]).toHaveTextContent('No project (Standalone)');

    const allItems = screen.getAllByRole('listitem');
    expect(allItems.map((el) => el.getAttribute('data-session-id'))).toEqual([
      's-pin-later',
      's-pin-earlier',
      's-regular-new',
      's-regular-old',
    ]);

    fireEvent.click(screen.getByTestId('pin-session-s-regular-new'));
    expect(onPinSession).toHaveBeenCalledWith('s-regular-new', true);
    expect(onSelectSession).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('pin-session-s-pin-later'));
    expect(onPinSession).toHaveBeenCalledWith('s-pin-later', false);
    expect(onSelectSession).not.toHaveBeenCalled();
  });

  it('renders nested project->session tree expanded by default, shows empty project hint, and collapses/expands projects on click', () => {
    const sessions: SessionSummary[] = [
      makeSession({ cascadeId: 's-alpha-1', title: 'Alpha One', projectId: 'proj-alpha' }),
      makeSession({ cascadeId: 's-standalone-1', title: 'Standalone One', projectId: null }),
    ];

    render(
      <SessionSidebar
        sessions={sessions}
        projects={sampleProjects}
        projectGroups={sampleGroups}
        onSelectSession={vi.fn()}
        onCreateSession={vi.fn()}
      />,
    );

    const alphaSessionsContainer = screen.getByTestId('project-sessions-proj-alpha');
    expect(within(alphaSessionsContainer).getByText('Alpha One')).toBeInTheDocument();

    const betaSessionsContainer = screen.getByTestId('project-sessions-proj-beta');
    expect(within(betaSessionsContainer).getByText('No sessions in this project')).toBeInTheDocument();

    const standaloneSection = screen.getByTestId('standalone-sessions-section');
    expect(within(standaloneSection).getByText('Standalone One')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('project-item-proj-alpha'));
    expect(screen.queryByTestId('project-sessions-proj-alpha')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('project-item-proj-alpha'));
    expect(screen.getByTestId('project-sessions-proj-alpha')).toBeInTheDocument();
  });

  it('opens filter drawer for search, standalone filter, and internal sessions toggle', () => {
    const onSelectProjectFilter = vi.fn();
    const onToggleIncludeInternal = vi.fn();

    const sessions: SessionSummary[] = [
      makeSession({ cascadeId: 's-alpha-1', title: 'Alpha Auth', projectId: 'proj-alpha' }),
      makeSession({ cascadeId: 's-alpha-2', title: 'Alpha Billing', projectId: 'proj-alpha' }),
      makeSession({ cascadeId: 's-standalone', title: 'Quick Scratch', projectId: null }),
    ];

    const { rerender } = render(
      <SessionSidebar
        sessions={sessions}
        projects={sampleProjects}
        projectGroups={sampleGroups}
        selectedProjectFilter="all"
        onSelectProjectFilter={onSelectProjectFilter}
        hiddenInternalCount={3}
        includeInternal={false}
        onToggleIncludeInternal={onToggleIncludeInternal}
        onSelectSession={vi.fn()}
        onCreateSession={vi.fn()}
      />,
    );

    expect(screen.queryByTestId('sidebar-filter-drawer')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('sidebar-filter-toggle'));
    expect(screen.getByTestId('sidebar-filter-drawer')).toBeInTheDocument();

    expect(screen.getByText('3 internal hidden')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('toggle-internal-sessions'));
    expect(onToggleIncludeInternal).toHaveBeenCalledWith(true);

    fireEvent.click(screen.getByTestId('project-filter-none'));
    expect(onSelectProjectFilter).toHaveBeenCalledWith('__none__');

    rerender(
      <SessionSidebar
        sessions={sessions}
        projects={sampleProjects}
        projectGroups={sampleGroups}
        selectedProjectFilter="__none__"
        onSelectProjectFilter={onSelectProjectFilter}
        hiddenInternalCount={3}
        includeInternal={true}
        onToggleIncludeInternal={onToggleIncludeInternal}
        onSelectSession={vi.fn()}
        onCreateSession={vi.fn()}
      />,
    );

    expect(screen.getAllByRole('listitem').map((el) => el.getAttribute('data-session-id'))).toEqual([
      's-standalone',
    ]);

    rerender(
      <SessionSidebar
        sessions={sessions}
        projects={sampleProjects}
        projectGroups={sampleGroups}
        selectedProjectFilter="proj-alpha"
        onSelectProjectFilter={onSelectProjectFilter}
        onSelectSession={vi.fn()}
        onCreateSession={vi.fn()}
      />,
    );

    expect(screen.getByTestId('project-item-proj-alpha')).toHaveAttribute('data-active', 'true');
    expect(screen.getAllByRole('listitem').map((el) => el.getAttribute('data-session-id'))).toEqual([
      's-alpha-1',
      's-alpha-2',
    ]);

    fireEvent.change(screen.getByTestId('session-search-input'), { target: { value: 'billing' } });
    expect(screen.getAllByRole('listitem').map((el) => el.getAttribute('data-session-id'))).toEqual([
      's-alpha-2',
    ]);

    fireEvent.click(screen.getByTestId('project-filter-all'));
    expect(onSelectProjectFilter).toHaveBeenCalledWith('all');
  });

  it('renders collapsible project groups, hides collapsed children, and invokes onToggleGroupCollapsed', () => {
    const onToggleGroupCollapsed = vi.fn();
    const onDeleteProject = vi.fn();
    const onUpdateProject = vi.fn();

    render(
      <SessionSidebar
        sessions={[]}
        projects={sampleProjects}
        projectGroups={sampleGroups}
        onSelectSession={vi.fn()}
        onCreateSession={vi.fn()}
        onToggleGroupCollapsed={onToggleGroupCollapsed}
        onDeleteProject={onDeleteProject}
        onUpdateProject={onUpdateProject}
      />,
    );

    const workGroup = screen.getByTestId('project-group-grp-work');
    const labGroup = screen.getByTestId('project-group-grp-lab');

    expect(workGroup).toHaveAttribute('data-collapsed', 'false');
    expect(within(workGroup).getByTestId('project-item-proj-alpha')).toBeInTheDocument();

    expect(labGroup).toHaveAttribute('data-collapsed', 'true');
    expect(within(labGroup).queryByTestId('project-item-proj-lab')).not.toBeInTheDocument();

    expect(screen.getByTestId('project-item-proj-beta')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('project-actions-proj-beta'));
    expect(screen.queryByTestId('delete-project-proj-beta')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('project-actions-proj-alpha'));
    expect(screen.getByTestId('delete-project-proj-alpha')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('toggle-group-grp-work'));
    expect(onToggleGroupCollapsed).toHaveBeenCalledWith('grp-work', true);

    fireEvent.click(screen.getByTestId('toggle-group-grp-lab'));
    expect(onToggleGroupCollapsed).toHaveBeenCalledWith('grp-lab', false);

    fireEvent.click(screen.getByTestId('delete-project-proj-alpha'));
    expect(onDeleteProject).toHaveBeenCalledWith('proj-alpha');
  });

  it('creates a project and a group via inline forms without window.prompt', async () => {
    const onCreateProject = vi.fn().mockResolvedValue(undefined);
    const onCreateGroup = vi.fn().mockResolvedValue(undefined);

    render(
      <SessionSidebar
        sessions={[]}
        projects={sampleProjects}
        projectGroups={sampleGroups}
        defaultSessionPath="/Users/dev/workspace"
        onSelectSession={vi.fn()}
        onCreateSession={vi.fn()}
        onCreateProject={onCreateProject}
        onCreateGroup={onCreateGroup}
      />,
    );

    fireEvent.click(screen.getByTestId('open-new-project-btn'));
    const pathInput = screen.getByTestId('new-project-path') as HTMLInputElement;
    expect(pathInput.value).toBe('/Users/dev/workspace');

    fireEvent.change(screen.getByTestId('new-project-name'), { target: { value: 'Gamma Service' } });
    fireEvent.change(pathInput, { target: { value: '/Users/dev/gamma' } });
    fireEvent.change(screen.getByTestId('new-project-group'), { target: { value: 'grp-work' } });
    fireEvent.click(screen.getByTestId('new-project-createdir'));
    fireEvent.click(screen.getByTestId('create-project-submit'));

    await waitFor(() => {
      expect(onCreateProject).toHaveBeenCalledWith({
        name: 'Gamma Service',
        rootPath: '/Users/dev/gamma',
        groupId: 'grp-work',
        createDir: true,
      });
    });

    fireEvent.click(screen.getByTestId('open-new-group-btn'));
    fireEvent.change(screen.getByTestId('new-group-name'), { target: { value: 'Infra' } });
    fireEvent.click(screen.getByTestId('create-group-submit'));

    await waitFor(() => {
      expect(onCreateGroup).toHaveBeenCalledWith('Infra');
    });
  });

  it('orders header action buttons strictly as Filter -> New Group -> New Project -> New Session without duplicates', () => {
    render(
      <SessionSidebar
        sessions={[]}
        projects={sampleProjects}
        projectGroups={sampleGroups}
        onSelectSession={vi.fn()}
        onCreateSession={vi.fn()}
        onCreateGroup={vi.fn()}
        onCreateProject={vi.fn()}
      />,
    );

    const actionsBar = screen.getByTestId('sidebar-header-actions');
    const buttons = within(actionsBar).getAllByRole('button');
    expect(buttons.map((btn) => btn.getAttribute('data-testid'))).toEqual([
      'sidebar-filter-toggle',
      'open-new-group-btn',
      'open-new-project-btn',
      'new-session-btn',
    ]);

    fireEvent.click(screen.getByTestId('sidebar-filter-toggle'));
    expect(screen.getByTestId('sidebar-filter-drawer')).toBeInTheDocument();
    expect(screen.getAllByTestId('open-new-group-btn')).toHaveLength(1);
  });

  it('starts a standalone session vs a session inside a project, and reassigns a session project via session-actions menu', () => {
    const onCreateSession = vi.fn();
    const onSelectSession = vi.fn();
    const onSelectProjectFilter = vi.fn();
    const onAssignSessionProject = vi.fn();

    const sessions: SessionSummary[] = [
      makeSession({ cascadeId: 's-1', title: 'Session One', projectId: 'proj-alpha' }),
    ];

    render(
      <SessionSidebar
        sessions={sessions}
        projects={sampleProjects}
        projectGroups={sampleGroups}
        onSelectSession={onSelectSession}
        onCreateSession={onCreateSession}
        onSelectProjectFilter={onSelectProjectFilter}
        onAssignSessionProject={onAssignSessionProject}
      />,
    );

    fireEvent.click(screen.getByTestId('new-session-btn'));
    expect(onCreateSession).toHaveBeenCalledWith({ standalone: true });

    fireEvent.click(screen.getByTestId('project-new-session-proj-alpha'));
    expect(onCreateSession).toHaveBeenCalledWith({
      projectId: 'proj-alpha',
      targetScope: 'repo',
      workspaceUri: 'file:///Users/dev/alpha',
    });
    expect(onSelectProjectFilter).not.toHaveBeenCalled();

    expect(screen.queryByTestId('assign-project-s-1')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('session-actions-s-1'));
    expect(onSelectSession).not.toHaveBeenCalled();

    const assignSelect = screen.getByTestId('assign-project-s-1') as HTMLSelectElement;
    expect(assignSelect.value).toBe('proj-alpha');

    fireEvent.change(assignSelect, { target: { value: 'proj-beta' } });
    expect(onAssignSessionProject).toHaveBeenCalledWith('s-1', 'proj-beta');
    expect(onSelectSession).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('session-actions-s-1'));
    fireEvent.change(screen.getByTestId('assign-project-s-1'), { target: { value: '' } });
    expect(onAssignSessionProject).toHaveBeenCalledWith('s-1', null);
    expect(onSelectSession).not.toHaveBeenCalled();
  });

  it('displays synced App projects even with 0 sessions, shows accurate counts, creates sessions, and moves to groups', () => {
    const onCreateSession = vi.fn();
    const onUpdateProject = vi.fn();

    const syncedProjects: ProjectItem[] = [
      {
        id: 'app-proj-zero',
        name: 'App Synced Empty',
        rootPath: '/Users/dev/app-empty',
        groupId: null,
        implicit: false,
        syncedFromApp: true,
        source: 'app',
        sessionCount: 0,
      },
      {
        id: 'app-proj-busy',
        name: 'App Synced Busy',
        rootPath: '/Users/dev/app-busy',
        groupId: 'grp-work',
        implicit: true,
        syncedFromApp: true,
        source: 'app',
        sessionCount: 5,
      },
    ];

    const sessions: SessionSummary[] = [
      makeSession({ cascadeId: 's-busy-1', title: 'Busy One', projectId: 'app-proj-busy' }),
    ];

    render(
      <SessionSidebar
        sessions={sessions}
        projects={syncedProjects}
        projectGroups={sampleGroups}
        onSelectSession={vi.fn()}
        onCreateSession={onCreateSession}
        onUpdateProject={onUpdateProject}
      />,
    );

    expect(screen.getByTestId('sidebar-project-count')).toHaveTextContent('2');
    expect(screen.getByTestId('sidebar-session-count')).toHaveTextContent('1');

    const emptyProject = screen.getByTestId('project-item-app-proj-zero');
    expect(emptyProject).toHaveAttribute('data-source', 'app');
    expect(screen.getByTestId('project-app-badge-app-proj-zero')).toHaveTextContent('App');
    expect(screen.getByTestId('project-session-count-app-proj-zero')).toHaveTextContent('0');
    expect(screen.getByTestId('project-session-count-app-proj-busy')).toHaveTextContent('5');

    fireEvent.click(screen.getByTestId('project-new-session-app-proj-zero'));
    expect(onCreateSession).toHaveBeenCalledWith({
      projectId: 'app-proj-zero',
      targetScope: 'repo',
      workspaceUri: 'file:///Users/dev/app-empty',
    });

    fireEvent.click(screen.getByTestId('project-actions-app-proj-busy'));
    fireEvent.click(screen.getByTestId('project-menu-move-app-proj-busy-grp-lab'));
    expect(onUpdateProject).toHaveBeenCalledWith('app-proj-busy', {
      groupId: 'grp-lab',
      workspaceUri: 'file:///Users/dev/app-busy',
      rootPath: '/Users/dev/app-busy',
    });

    fireEvent.click(screen.getByTestId('sidebar-filter-toggle'));
    fireEvent.change(screen.getByTestId('session-search-input'), { target: { value: 'app-empty' } });
    expect(screen.getByTestId('project-item-app-proj-zero')).toBeInTheDocument();
  });

  it('sorts active/running/unread projects first, folds 4+ empty App projects, and supports rename & quick filters', () => {
    const onUpdateProject = vi.fn();
    const onRenameGroup = vi.fn();

    const manyProjects: ProjectItem[] = [
      { id: 'empty-1', name: 'Empty App 1', rootPath: '/ws/e1', groupId: null, syncedFromApp: true, source: 'app', sessionCount: 20 },
      { id: 'empty-2', name: 'Empty App 2', rootPath: '/ws/e2', groupId: null, syncedFromApp: true, source: 'app', sessionCount: 5 },
      { id: 'empty-3', name: 'Empty App 3', rootPath: '/ws/e3', groupId: null, syncedFromApp: true, source: 'app', sessionCount: 3 },
      { id: 'empty-4', name: 'Empty App 4', rootPath: '/ws/e4', groupId: null, syncedFromApp: true, source: 'app', sessionCount: 0 },
      { id: 'busy-app', name: 'Busy App', rootPath: '/ws/busy', groupId: null, syncedFromApp: true, source: 'app', sessionCount: 4 },
      { id: 'running-app', name: 'Running App', rootPath: '/ws/run', groupId: null, syncedFromApp: true, source: 'app', sessionCount: 1 },
    ];

    const sessions: SessionSummary[] = [
      makeSession({ cascadeId: 's-unread-1', title: 'Unread Session', projectId: 'busy-app', unread: true }),
      makeSession({ cascadeId: 's-run-1', title: 'Running Session', projectId: 'running-app', isRunning: true, status: 'CASCADE_RUN_STATUS_RUNNING' }),
    ];

    render(
      <SessionSidebar
        sessions={sessions}
        projects={manyProjects}
        projectGroups={sampleGroups}
        onSelectSession={vi.fn()}
        onCreateSession={vi.fn()}
        onUpdateProject={onUpdateProject}
        onRenameGroup={onRenameGroup}
      />,
    );

    // Running project and Unread project appear before empty projects; 4 empty App projects fold cleanly
    expect(screen.getByTestId('project-item-running-app')).toBeInTheDocument();
    expect(screen.getByTestId('project-item-busy-app')).toBeInTheDocument();
    expect(screen.queryByTestId('project-item-empty-1')).not.toBeInTheDocument();
    expect(screen.getByTestId('quiet-projects-toggle')).toHaveTextContent('Other projects (4)');

    fireEvent.click(screen.getByTestId('quiet-projects-toggle'));
    expect(screen.getByTestId('project-item-empty-1')).toBeInTheDocument();

    // Quick attention filters
    fireEvent.click(screen.getByTestId('sidebar-filter-running'));
    expect(screen.getAllByRole('listitem').map((el) => el.getAttribute('data-session-id'))).toEqual(['s-run-1']);
    fireEvent.click(screen.getByTestId('sidebar-filter-unread'));
    expect(screen.getAllByRole('listitem').map((el) => el.getAttribute('data-session-id'))).toEqual(['s-unread-1']);

    // Inline project rename via ··· menu
    fireEvent.click(screen.getByTestId('project-actions-busy-app'));
    fireEvent.click(screen.getByTestId('rename-project-busy-app'));
    const renameProjInput = screen.getByLabelText('Rename project') as HTMLInputElement;
    fireEvent.change(renameProjInput, { target: { value: 'Busy Renamed' } });
    fireEvent.submit(renameProjInput.closest('form')!);
    expect(onUpdateProject).toHaveBeenCalledWith('busy-app', { name: 'Busy Renamed' });

    // Inline group rename
    fireEvent.click(screen.getByTestId('rename-group-grp-work'));
    const renameGroupInput = screen.getByLabelText('Rename group') as HTMLInputElement;
    fireEvent.change(renameGroupInput, { target: { value: 'Core Work' } });
    fireEvent.submit(renameGroupInput.closest('form')!);
    expect(onRenameGroup).toHaveBeenCalledWith('grp-work', 'Core Work');
  });
});

describe('ThreeColumnShell bottom-left settings footer', () => {
  it('pins the bottom-left settings entry in both expanded drawer and collapsed rail', () => {
    const onOpenSettings = vi.fn();

    render(
      <ThreeColumnShell
        viewportWidth={1440}
        sidebar={
          <SessionSidebar
            sessions={[]}
            projects={sampleProjects}
            projectGroups={sampleGroups}
            onSelectSession={vi.fn()}
            onCreateSession={vi.fn()}
          />
        }
        onOpenSettings={onOpenSettings}
        center={<div>Center</div>}
      />,
    );

    const expandedDrawer = screen.getByTestId('shell-sidebar-drawer');
    expect(expandedDrawer).toHaveAttribute('aria-hidden', 'false');
    const expandedFooter = within(expandedDrawer).getByTestId('sidebar-footer');
    const expandedSettingsBtn = within(expandedFooter).getByTestId('bottom-left-settings-btn');
    expect(expandedSettingsBtn).toHaveTextContent('Settings');
    fireEvent.click(expandedSettingsBtn);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('toggle-sidebar-btn'));

    expect(screen.getByTestId('shell-sidebar')).toHaveAttribute('data-collapsed', 'true');
    const collapsedRail = screen.getByTestId('shell-sidebar-rail');
    expect(collapsedRail).toHaveAttribute('aria-hidden', 'false');
    const collapsedFooter = within(collapsedRail).getByTestId('sidebar-collapsed-footer');
    const collapsedSettingsBtn = within(collapsedFooter).getByTestId('bottom-left-settings-btn');
    fireEvent.click(collapsedSettingsBtn);
    expect(onOpenSettings).toHaveBeenCalledTimes(2);
  });

  it('supports custom sidebarFooter slot in the expanded drawer', () => {
    render(
      <ThreeColumnShell
        viewportWidth={1440}
        sidebar={<div>Sidebar</div>}
        sidebarFooter={<button type="button" data-testid="custom-footer-btn">Custom Settings</button>}
        center={<div>Center</div>}
      />,
    );

    const footer = screen.getByTestId('sidebar-footer');
    expect(within(footer).getByTestId('custom-footer-btn')).toHaveTextContent('Custom Settings');
  });
});

describe('SessionSidebar v2 org: pinning, archive, permissions, keyboard/menu reorder, and drag helpers', () => {
  it('orders pinned groups and pinned projects first with zone dividers and pin toggles', () => {
    const onPinGroup = vi.fn();
    const onPinProject = vi.fn();
    const groups: ProjectGroup[] = [
      { id: 'g-normal', name: 'Normal Group', sortOrder: 1, collapsed: false, pinned: false },
      { id: 'g-pinned', name: 'Pinned Group', sortOrder: 2, collapsed: false, pinned: true },
    ];
    const projects: ProjectItem[] = [
      { id: 'p-normal', name: 'Normal Proj', rootPath: '/ws/pn', groupId: 'g-normal', pinned: false },
      { id: 'p-pinned', name: 'Pinned Proj', rootPath: '/ws/pp', groupId: 'g-normal', pinned: true },
    ];

    render(
      <SessionSidebar
        sessions={[]}
        projects={projects}
        projectGroups={groups}
        onSelectSession={vi.fn()}
        onCreateSession={vi.fn()}
        onPinGroup={onPinGroup}
        onPinProject={onPinProject}
      />,
    );

    const renderedGroups = Array.from(document.querySelectorAll('[data-dnd-type="group"]'));
    expect(renderedGroups.map((el) => el.getAttribute('data-dnd-id'))).toEqual([
      'g-pinned',
      'g-normal',
    ]);
    expect(screen.getByTestId('group-zone-divider')).toBeInTheDocument();
    expect(screen.getByTestId('group-pinned-badge-g-pinned')).toBeInTheDocument();

    const gNormalEl = screen.getByTestId('project-group-g-normal');
    const renderedProjects = Array.from(gNormalEl.querySelectorAll('[data-dnd-type="project"]'));
    expect(renderedProjects.map((el) => el.getAttribute('data-dnd-id'))).toEqual([
      'p-pinned',
      'p-normal',
    ]);
    expect(screen.getByTestId('project-zone-divider-g-normal')).toBeInTheDocument();
    expect(screen.getByTestId('project-pinned-badge-p-pinned')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('pin-group-g-normal'));
    expect(onPinGroup).toHaveBeenCalledWith(expect.objectContaining({ id: 'g-normal' }), true);

    fireEvent.click(screen.getByTestId('pin-project-p-normal'));
    expect(onPinProject).toHaveBeenCalledWith(expect.objectContaining({ id: 'p-normal' }), true);
  });

  it('switches to Archived view, supports restore/delete, and shows archived search jump hint', () => {
    const onArchiveSession = vi.fn();
    const onRequestDeleteSession = vi.fn();
    const sessions: SessionSummary[] = [
      makeSession({ cascadeId: 's-active', title: 'Active Work', archived: false }),
    ];
    const archivedSessions: SessionSummary[] = [
      makeSession({
        cascadeId: 's-arch-1',
        title: 'Legacy Billing Migration',
        archived: true,
        archivedAt: '2026-11-24T10:00:00Z',
        projectName: 'Alpha App',
      }),
    ];

    render(
      <SessionSidebar
        sessions={sessions}
        archivedCount={1}
        archivedSessions={archivedSessions}
        projects={sampleProjects}
        projectGroups={sampleGroups}
        onSelectSession={vi.fn()}
        onCreateSession={vi.fn()}
        onArchiveSession={onArchiveSession}
        onRequestDeleteSession={onRequestDeleteSession}
      />,
    );

    expect(screen.getByTestId('sidebar-filter-archived')).toHaveTextContent('Archived (1)');

    // Search for archived session while in active view
    fireEvent.click(screen.getByTestId('sidebar-filter-toggle'));
    fireEvent.change(screen.getByTestId('session-search-input'), {
      target: { value: 'billing' },
    });
    const jumpBtn = screen.getByTestId('archived-search-jump');
    expect(jumpBtn).toHaveTextContent('Found 1 matching session(s) in Archived');
    fireEvent.click(jumpBtn);

    expect(screen.getByTestId('archived-sessions-view')).toBeInTheDocument();
    expect(screen.getByTestId('archived-session-row-s-arch-1')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('restore-session-s-arch-1'));
    expect(onArchiveSession).toHaveBeenCalledWith(
      expect.objectContaining({ cascadeId: 's-arch-1' }),
      false,
    );

    fireEvent.click(screen.getByTestId('delete-archived-session-s-arch-1'));
    expect(onRequestDeleteSession).toHaveBeenCalledWith(
      expect.objectContaining({ cascadeId: 's-arch-1' }),
    );
  });

  it('enforces L0 read-only and L1 delete/new-project permission locks', () => {
    const sessions: SessionSummary[] = [
      makeSession({ cascadeId: 's-1', title: 'One', projectId: 'proj-alpha' }),
    ];

    const { rerender } = render(
      <SessionSidebar
        sessions={sessions}
        projects={sampleProjects}
        projectGroups={sampleGroups}
        channel="cloudflare"
        permissionLevel="L0"
        onSelectSession={vi.fn()}
        onCreateSession={vi.fn()}
        onPinSession={vi.fn()}
        onArchiveSession={vi.fn()}
        onRequestDeleteSession={vi.fn()}
        onOpenNewProjectModal={vi.fn()}
      />,
    );

    expect(screen.getByTestId('sidebar-l0-notice')).toBeInTheDocument();
    expect(screen.getByTestId('pin-session-s-1')).toBeDisabled();
    expect(screen.getByTestId('open-new-project-btn')).toBeDisabled();
    expect(screen.getByTestId('new-session-btn')).toBeDisabled();

    rerender(
      <SessionSidebar
        sessions={sessions}
        projects={sampleProjects}
        projectGroups={sampleGroups}
        channel="lan"
        permissionLevel="L1"
        onSelectSession={vi.fn()}
        onCreateSession={vi.fn()}
        onPinSession={vi.fn()}
        onArchiveSession={vi.fn()}
        onRequestDeleteSession={vi.fn()}
        onOpenNewProjectModal={vi.fn()}
      />,
    );

    expect(screen.queryByTestId('sidebar-l0-notice')).not.toBeInTheDocument();
    expect(screen.getByTestId('pin-session-s-1')).not.toBeDisabled();
    expect(screen.getByTestId('open-new-project-btn')).toBeDisabled();

    fireEvent.click(screen.getByTestId('session-actions-s-1'));
    expect(screen.getByTestId('archive-session-s-1')).not.toBeDisabled();
    expect(screen.getByTestId('delete-session-s-1')).toBeDisabled();
  });

  it('supports keyboard Space+ArrowDown+Space and menu reorder with aria-live announcements', () => {
    const onReorderOrg = vi.fn();
    const groups: ProjectGroup[] = [
      { id: 'g-1', name: 'Group One', sortOrder: 1, collapsed: false },
      { id: 'g-2', name: 'Group Two', sortOrder: 2, collapsed: false },
    ];

    render(
      <SessionSidebar
        sessions={[]}
        projects={[]}
        projectGroups={groups}
        onSelectSession={vi.fn()}
        onCreateSession={vi.fn()}
        onReorderOrg={onReorderOrg}
      />,
    );

    // Drag handle buttons must be removed; keyboard reorder works directly on the group row
    expect(document.querySelectorAll('[data-drag-handle="1"]')).toHaveLength(0);
    const groupToggle = screen.getByTestId('toggle-group-g-1');
    fireEvent.keyDown(groupToggle, { key: ' ' });
    expect(screen.getByTestId('dnd-aria-live')).toHaveTextContent('Reordering Group One, position 1 of 2');

    fireEvent.keyDown(groupToggle, { key: 'ArrowDown' });
    expect(screen.getByTestId('dnd-aria-live')).toHaveTextContent('Moved Group One to position 2 of 2');

    fireEvent.keyDown(groupToggle, { key: ' ' });
    expect(onReorderOrg).toHaveBeenCalledWith({
      targetType: 'group',
      containerId: '__groups__',
      zone: 'normal',
      orderedIds: ['g-2', 'g-1'],
    });

    // Menu reorder fallback
    fireEvent.click(screen.getByTestId('group-actions-g-1'));
    expect(screen.getByTestId('reorder-group-first-g-1')).toBeDisabled();
    fireEvent.click(screen.getByTestId('reorder-group-down-g-1'));
    expect(onReorderOrg).toHaveBeenCalledTimes(2);
  });

  it('verifies pure ordering, drop clamping, and focus fallback helper invariants', () => {
    const items = [
      { id: 'a', pinned: false, score: 1 },
      { id: 'b', pinned: true, score: 2 },
      { id: 'c', pinned: false, score: 3 },
      { id: 'd', pinned: false, score: 4 },
    ];
    const part = partitionAndOrderItems({
      items,
      isPinned: (x) => x.pinned,
      getId: (x) => x.id,
      order: { pinned: ['b'], normal: ['a', 'c'] },
      defaultPinnedCompare: (x, y) => y.score - x.score,
      defaultNormalCompare: (x, y) => y.score - x.score,
    });
    expect(part.pinned.map((x) => x.id)).toEqual(['b']);
    // Unlisted 'd' inserts at TOP of normal without disrupting ['a', 'c']
    expect(part.normal.map((x) => x.id)).toEqual(['d', 'a', 'c']);

    expect(reorderWithinZone(['a', 'b', 'c'], 'a', 'up')).toBeNull();
    expect(reorderWithinZone(['a', 'b', 'c'], 'a', 'last')).toEqual(['b', 'c', 'a']);
    expect(buildOrderedIdsAfterDrop(['a', 'b', 'c'], 'a', 3)).toEqual(['b', 'c', 'a']);

    const sessList: SessionSummary[] = [
      makeSession({ cascadeId: 'p1-s1', projectId: 'p1', lastModifiedTime: '2026-11-24T01:00:00Z' }),
      makeSession({ cascadeId: 'p1-s2', projectId: 'p1', lastModifiedTime: '2026-11-24T02:00:00Z' }),
      makeSession({ cascadeId: 'p2-s1', projectId: 'p2', lastModifiedTime: '2026-11-24T05:00:00Z' }),
    ];
    expect(resolveNextActiveSessionId(sessList, 'p1-s1', 'p1-s1')).toBe('p1-s2');
    expect(resolveNextActiveSessionId(sessList.slice(1), 'p1-s2', 'p1-s2')).toBe('p2-s1');
    expect(resolveNextActiveSessionId([sessList[0]], 'p1-s1', 'p1-s1')).toBeNull();
  });

  it('HUB-319: renders and updates custom icons on groups and projects, including new group icon', async () => {
    const onUpdateProject = vi.fn().mockResolvedValue(undefined);
    const onUpdateGroup = vi.fn().mockResolvedValue(undefined);
    const onCreateGroup = vi.fn().mockResolvedValue(undefined);

    const groups: ProjectGroup[] = [
      { id: 'g-1', name: 'Core', icon: 'preset:layers', sortOrder: 0, collapsed: false },
    ];
    const projects: ProjectItem[] = [
      { id: 'p-1', name: 'Alpha', icon: '🚀', rootPath: '/ws/alpha', groupId: 'g-1' },
    ];

    render(
      <SessionSidebar
        sessions={[]}
        projects={projects}
        projectGroups={groups}
        onSelectSession={vi.fn()}
        onCreateSession={vi.fn()}
        onUpdateProject={onUpdateProject}
        onUpdateGroup={onUpdateGroup}
        onCreateGroup={onCreateGroup}
      />,
    );

    // Existing custom icons render
    expect(screen.getByTestId('group-icon-g-1').querySelector('[data-entity-icon="preset:layers"]')).toBeTruthy();
    expect(screen.getByTestId('project-icon-p-1')).toHaveTextContent('🚀');

    // Update project icon via action popover -> preset icon
    fireEvent.click(screen.getByTestId('project-actions-p-1'));
    fireEvent.click(screen.getByTestId('set-project-icon-p-1'));
    fireEvent.click(screen.getByTestId('project-icon-p-1-preset-code'));
    expect(onUpdateProject).toHaveBeenCalledWith('p-1', { icon: 'preset:code' });

    // Update group icon via action popover -> custom emoji input
    fireEvent.click(screen.getByTestId('group-actions-g-1'));
    fireEvent.click(screen.getByTestId('set-group-icon-g-1'));
    fireEvent.change(screen.getByTestId('group-icon-g-1-custom-input'), { target: { value: '🔥' } });
    fireEvent.click(screen.getByTestId('group-icon-g-1-custom-apply'));
    expect(onUpdateGroup).toHaveBeenCalledWith('g-1', { icon: '🔥' });

    // Create new group with selected icon
    fireEvent.click(screen.getByTestId('open-new-group-btn'));
    fireEvent.click(screen.getByTestId('new-group-icon-btn'));
    fireEvent.click(screen.getByTestId('new-group-icon-emoji-⚡'));
    fireEvent.change(screen.getByTestId('new-group-name'), { target: { value: 'Infra' } });
    fireEvent.click(screen.getByTestId('create-group-submit'));
    expect(onCreateGroup).toHaveBeenCalledWith('Infra', '⚡');
  });

  it('requires confirmation modal when deleting a non-empty group, while deleting empty groups directly', () => {
    const onDeleteGroup = vi.fn();
    const groups: ProjectGroup[] = [
      { id: 'grp-empty', name: 'EmptyGroup', sortOrder: 0, collapsed: false },
      { id: 'grp-busy', name: 'BusyGroup', sortOrder: 1, collapsed: false },
    ];
    const projects: ProjectItem[] = [
      { id: 'p-1', name: 'Alpha', rootPath: '/ws/a', groupId: 'grp-busy' },
      { id: 'p-2', name: 'Beta', rootPath: '/ws/b', groupId: 'grp-busy' },
    ];

    render(
      <SessionSidebar
        sessions={[]}
        projects={projects}
        projectGroups={groups}
        onSelectSession={vi.fn()}
        onCreateSession={vi.fn()}
        onDeleteGroup={onDeleteGroup}
      />,
    );

    // Empty group deletes immediately without modal
    fireEvent.click(screen.getByTestId('delete-group-grp-empty'));
    expect(screen.queryByTestId('delete-group-modal')).not.toBeInTheDocument();
    expect(onDeleteGroup).toHaveBeenCalledWith('grp-empty');

    // Non-empty group opens modal showing project count 2
    fireEvent.click(screen.getByTestId('delete-group-grp-busy'));
    const modal = screen.getByTestId('delete-group-modal');
    expect(modal).toHaveTextContent('BusyGroup');
    expect(modal).toHaveTextContent('2');
    expect(onDeleteGroup).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('delete-group-cancel'));
    expect(screen.queryByTestId('delete-group-modal')).not.toBeInTheDocument();
    expect(onDeleteGroup).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('delete-group-grp-busy'));
    fireEvent.click(screen.getByTestId('delete-group-confirm'));
    expect(onDeleteGroup).toHaveBeenCalledWith('grp-busy');
  });

  it('moves project across groups via unified ··· menu', () => {
    const onUpdateProject = vi.fn();
    const groups: ProjectGroup[] = [
      { id: 'grp-1', name: 'Backend', sortOrder: 0, collapsed: false },
      { id: 'grp-2', name: 'Frontend', sortOrder: 1, collapsed: false },
    ];
    const projects: ProjectItem[] = [
      { id: 'proj-move', name: 'Gateway', rootPath: '/ws/gw', groupId: 'grp-1' },
    ];

    render(
      <SessionSidebar
        sessions={[]}
        projects={projects}
        projectGroups={groups}
        onSelectSession={vi.fn()}
        onCreateSession={vi.fn()}
        onUpdateProject={onUpdateProject}
      />,
    );

    fireEvent.click(screen.getByTestId('project-actions-proj-move'));
    fireEvent.click(screen.getByTestId('project-menu-move-proj-move-grp-2'));
    expect(onUpdateProject).toHaveBeenCalledWith('proj-move', { groupId: 'grp-2' });

    fireEvent.click(screen.getByTestId('project-actions-proj-move'));
    fireEvent.click(screen.getByTestId('project-menu-move-proj-move-__ungrouped__'));
    expect(onUpdateProject).toHaveBeenCalledWith('proj-move', { groupId: null });
  });

  it('keeps project hover bar compact on the far right and expands vertical menu on ··· click', () => {
    const onPinProject = vi.fn();
    const onUpdateProject = vi.fn();
    const onDeleteProject = vi.fn();
    const groups: ProjectGroup[] = [
      { id: 'grp-1', name: 'Backend', sortOrder: 0, collapsed: false },
    ];
    const projects: ProjectItem[] = [
      { id: 'proj-compact', name: 'CompactApp', rootPath: '/ws/compact', groupId: 'grp-1' },
    ];

    render(
      <SessionSidebar
        sessions={[]}
        projects={projects}
        projectGroups={groups}
        onSelectSession={vi.fn()}
        onCreateSession={vi.fn()}
        onPinProject={onPinProject}
        onUpdateProject={onUpdateProject}
        onDeleteProject={onDeleteProject}
      />,
    );

    const projectRow = screen.getByTestId('project-item-proj-compact');
    expect(projectRow).toHaveAttribute('data-menu-open', 'false');

    const actionBar = screen.getByTestId('project-actions-proj-compact').parentElement!;
    const buttons = Array.from(actionBar.querySelectorAll('button'));
    expect(buttons.map((b) => b.getAttribute('data-testid'))).toEqual([
      'pin-project-proj-compact',
      'project-new-session-proj-compact',
      'project-actions-proj-compact',
    ]);
    expect(screen.queryByTestId('move-project-group-proj-compact')).not.toBeInTheDocument();
    expect(screen.queryByTestId('rename-project-proj-compact')).not.toBeInTheDocument();
    expect(screen.queryByTestId('delete-project-proj-compact')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('project-actions-proj-compact'));
    expect(projectRow).toHaveAttribute('data-menu-open', 'true');
    const menu = screen.getByTestId('project-menu-proj-compact');
    expect(menu).toHaveAttribute('role', 'menu');
    expect(within(menu).getByTestId('rename-project-proj-compact')).toBeInTheDocument();
    expect(within(menu).getByTestId('set-project-icon-proj-compact')).toBeInTheDocument();
    expect(within(menu).getByTestId('project-menu-pin-proj-compact')).toBeInTheDocument();
    expect(within(menu).getByTestId('project-menu-move-proj-compact')).toBeInTheDocument();
    expect(within(menu).getByTestId('delete-project-proj-compact')).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(projectRow).toHaveAttribute('data-menu-open', 'false');
    expect(screen.queryByTestId('project-menu-proj-compact')).not.toBeInTheDocument();
  });

  it('persists project/worktree collapse anchored on orgRevision and restores after search clear', () => {
    const onToggleNodeCollapsed = vi.fn();
    const projects: ProjectItem[] = [
      {
        id: 'proj-wt',
        name: 'Monorepo',
        rootPath: '/repo',
        groupId: null,
        isMultiWorktree: true,
        worktrees: [
          {
            worktreeId: 'wt-main',
            path: '/repo',
            uri: 'file:///repo',
            displaySubpath: 'repo',
            head: '1111111',
            headShort: '1111111',
            branch: 'main',
            displayLabel: 'main',
            isMain: true,
            bare: false,
            detached: false,
            locked: false,
            prunable: false,
            exists: true,
            status: 'ready',
            collapsed: false,
            allowed: true,
          },
          {
            worktreeId: 'wt-feat',
            path: '/repo-feat',
            uri: 'file:///repo-feat',
            displaySubpath: 'repo-feat',
            head: '2222222',
            headShort: '2222222',
            branch: 'feat/wt',
            displayLabel: 'feat/wt',
            isMain: false,
            bare: false,
            detached: false,
            locked: false,
            prunable: false,
            exists: true,
            status: 'ready',
            collapsed: true,
            allowed: true,
          },
        ],
      },
    ];
    const sessions: SessionSummary[] = [
      makeSession({
        cascadeId: 's-feat-1',
        title: 'Build Worktree Match',
        projectId: 'proj-wt',
        worktreeId: 'wt-feat',
        worktreePath: '/repo-feat',
      }),
    ];

    const { rerender } = render(
      <SessionSidebar
        sessions={sessions}
        projects={projects}
        projectGroups={[]}
        orgRevision={5}
        collapsedNodes={{ projects: { 'proj-wt': true }, worktrees: { 'wt-feat': true } }}
        onSelectSession={vi.fn()}
        onCreateSession={vi.fn()}
        onToggleNodeCollapsed={onToggleNodeCollapsed}
      />,
    );

    // Initially persisted-collapsed project hides worktrees
    expect(screen.queryByTestId('worktree-subgroup-wt-feat')).not.toBeInTheDocument();

    // Searching temporarily expands matching project + worktree without calling onToggleNodeCollapsed
    fireEvent.click(screen.getByTestId('sidebar-filter-toggle'));
    fireEvent.change(screen.getByTestId('session-search-input'), { target: { value: 'Worktree Match' } });
    expect(screen.getByTestId('worktree-subgroup-wt-feat')).toBeInTheDocument();
    expect(screen.getByText('Build Worktree Match')).toBeInTheDocument();
    expect(onToggleNodeCollapsed).not.toHaveBeenCalled();

    // Clearing search restores persisted collapsed state
    fireEvent.change(screen.getByTestId('session-search-input'), { target: { value: '' } });
    expect(screen.queryByTestId('worktree-subgroup-wt-feat')).not.toBeInTheDocument();

    // Toggling project triggers optimistic expand and persists via onToggleNodeCollapsed
    fireEvent.click(screen.getByTestId('toggle-project-proj-wt'));
    expect(onToggleNodeCollapsed).toHaveBeenCalledWith('project', 'proj-wt', false);
    expect(screen.getByTestId('worktree-subgroup-wt-feat')).toBeInTheDocument();
    expect(screen.queryByTestId('worktree-sessions-wt-feat')).not.toBeInTheDocument();

    // Server catching up with newer orgRevision overrides optimistic state cleanly
    rerender(
      <SessionSidebar
        sessions={sessions}
        projects={projects}
        projectGroups={[]}
        orgRevision={6}
        collapsedNodes={{ projects: {}, worktrees: { 'wt-feat': false } }}
        onSelectSession={vi.fn()}
        onCreateSession={vi.fn()}
        onToggleNodeCollapsed={onToggleNodeCollapsed}
      />,
    );
    expect(screen.getByTestId('worktree-sessions-wt-feat')).toBeInTheDocument();
  });

  it('renders zero worktree redundancy for single repo, upgrades dynamically, and isolates nested worktrees & actions', () => {
    const onCreateSession = vi.fn();
    const onMutateWorktree = vi.fn().mockResolvedValue({ ok: true });
    const onOpenWorktreeTerminal = vi.fn();
    const onOpenWorktreeDiff = vi.fn();

    const baseProject: ProjectItem = {
      id: 'proj-dyn',
      name: 'CoreRepo',
      rootPath: '/ws/core',
      groupId: null,
      isMultiWorktree: false,
      worktrees: [
        {
          worktreeId: 'wt-single',
          path: '/ws/core',
          uri: 'file:///ws/core',
          displaySubpath: 'core',
          head: 'aaaaaaa',
          headShort: 'aaaaaaa',
          branch: 'main',
          displayLabel: 'main',
          isMain: true,
          bare: false,
          detached: false,
          locked: false,
          prunable: false,
          exists: true,
          status: 'ready',
          collapsed: false,
          allowed: true,
        },
      ],
    };

    const sessions: SessionSummary[] = [
      makeSession({
        cascadeId: 'sess-main',
        title: 'Main Session',
        projectId: 'proj-dyn',
        workspaceUri: 'file:///ws/core',
      }),
      makeSession({
        cascadeId: 'sess-nested',
        title: 'Nested Inner WT',
        projectId: 'proj-dyn',
        workspaceUri: 'file:///ws/core/.worktrees/wt-inner/packages/ui',
      }),
    ];

    const { rerender } = render(
      <SessionSidebar
        sessions={sessions}
        projects={[baseProject]}
        projectGroups={[]}
        onSelectSession={vi.fn()}
        onCreateSession={onCreateSession}
        onMutateWorktree={onMutateWorktree}
        onOpenWorktreeTerminal={onOpenWorktreeTerminal}
        onOpenWorktreeDiff={onOpenWorktreeDiff}
      />,
    );

    // Single worktree => zero subgroup redundancy
    expect(screen.queryByTestId('project-worktrees-proj-dyn')).not.toBeInTheDocument();
    expect(screen.getByTestId('project-sessions-proj-dyn')).toBeInTheDocument();

    // Dynamic upgrade to multi-worktree with main, nested inner, detached+locked, missing, bare
    const multiProject: ProjectItem = {
      ...baseProject,
      isMultiWorktree: true,
      worktrees: [
        baseProject.worktrees![0],
        {
          worktreeId: 'wt-inner',
          path: '/ws/core/.worktrees/wt-inner',
          uri: 'file:///ws/core/.worktrees/wt-inner',
          displaySubpath: '.worktrees/wt-inner',
          head: 'deadbeef1234',
          headShort: 'deadbee',
          branch: '',
          displayLabel: 'detached @ deadbee',
          isMain: false,
          bare: false,
          detached: true,
          locked: true,
          prunable: false,
          exists: true,
          status: 'locked',
          collapsed: false,
          allowed: true,
        },
        {
          worktreeId: 'wt-gone',
          path: '/ws/core-gone',
          uri: 'file:///ws/core-gone',
          displaySubpath: 'core-gone',
          head: '0000000',
          headShort: '0000000',
          branch: 'feat/gone',
          displayLabel: 'feat/gone',
          isMain: false,
          bare: false,
          detached: false,
          locked: false,
          prunable: true,
          exists: false,
          status: 'missing',
          collapsed: false,
          allowed: true,
        },
      ],
    };

    rerender(
      <SessionSidebar
        sessions={sessions}
        projects={[multiProject]}
        projectGroups={[]}
        permissionLevel="L2"
        channel="loopback"
        onSelectSession={vi.fn()}
        onCreateSession={onCreateSession}
        onMutateWorktree={onMutateWorktree}
        onOpenWorktreeTerminal={onOpenWorktreeTerminal}
        onOpenWorktreeDiff={onOpenWorktreeDiff}
      />,
    );

    expect(screen.getByTestId('project-worktree-count-proj-dyn')).toHaveTextContent('3 wt');
    expect(screen.getByTestId('worktree-main-badge-wt-single')).toBeInTheDocument();
    expect(screen.getByTestId('worktree-locked-badge-wt-inner')).toBeInTheDocument();
    expect(screen.getByTestId('worktree-missing-badge-wt-gone')).toBeInTheDocument();

    // Longest prefix isolation: nested session belongs strictly to wt-inner, NOT wt-single
    expect(within(screen.getByTestId('worktree-sessions-wt-inner')).getByText('Nested Inner WT')).toBeInTheDocument();
    expect(within(screen.getByTestId('worktree-sessions-wt-single')).queryByText('Nested Inner WT')).not.toBeInTheDocument();
    expect(within(screen.getByTestId('worktree-sessions-wt-single')).getByText('Main Session')).toBeInTheDocument();

    // Worktree + creates session bound to exact worktreePath
    fireEvent.click(screen.getByTestId('worktree-new-session-wt-inner'));
    expect(onCreateSession).toHaveBeenCalledWith({
      projectId: 'proj-dyn',
      workspaceUri: 'file:///ws/core/.worktrees/wt-inner',
      worktreePath: '/ws/core/.worktrees/wt-inner',
    });

    // Missing worktree disables + session creation
    expect(screen.getByTestId('worktree-new-session-wt-gone')).toBeDisabled();

    // Worktree ··· Open in Terminal & Diff
    fireEvent.click(screen.getByTestId('worktree-actions-wt-inner'));
    fireEvent.click(screen.getByTestId('worktree-open-terminal-wt-inner'));
    expect(onOpenWorktreeTerminal).toHaveBeenCalledWith('/ws/core/.worktrees/wt-inner');

    fireEvent.click(screen.getByTestId('worktree-actions-wt-inner'));
    fireEvent.click(screen.getByTestId('worktree-open-diff-wt-inner'));
    expect(onOpenWorktreeDiff).toHaveBeenCalledWith('/ws/core/.worktrees/wt-inner');

    // Locked worktree disables remove action inside menu
    fireEvent.click(screen.getByTestId('worktree-actions-wt-inner'));
    expect(screen.getByTestId('worktree-remove-wt-inner')).toBeDisabled();

    // Project ··· Create Worktree modal submits add mutation
    fireEvent.click(screen.getByTestId('project-actions-proj-dyn'));
    fireEvent.click(screen.getByTestId('new-worktree-proj-dyn'));
    fireEvent.change(screen.getByTestId('create-worktree-branch-input'), {
      target: { value: 'feat/new-wt' },
    });
    fireEvent.click(screen.getByTestId('create-worktree-submit'));
    expect(onMutateWorktree).toHaveBeenCalledWith({
      action: 'add',
      root: '/ws/core',
      path: '/ws/core-feat-new-wt',
      branch: 'feat/new-wt',
      createBranch: true,
    });
  });

  it('aligns Web sidebar with desktop: removes drag handles, supports archived projects section, copy project name/path, session menu pin, autoSortByLatestReply, and refresh worktrees', () => {
    const onUpdateProject = vi.fn();
    const onPinSession = vi.fn();
    const onRefreshWorktrees = vi.fn();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const projects: ProjectItem[] = [
      { id: 'p-old', name: 'Old Project', rootPath: '/ws/old', groupId: null, archived: false },
      { id: 'p-new', name: 'New Project', rootPath: '/ws/new', groupId: null, archived: false },
      { id: 'p-arch', name: 'Archived Project', rootPath: '/ws/arch', groupId: null, archived: true },
    ];
    const sessions: SessionSummary[] = [
      makeSession({
        cascadeId: 's-old',
        title: 'Old Chat',
        projectId: 'p-old',
        lastModifiedTime: '2026-11-29T01:00:00Z',
      }),
      makeSession({
        cascadeId: 's-new',
        title: 'New Chat',
        projectId: 'p-new',
        lastModifiedTime: '2026-12-01T10:00:00Z',
      }),
    ];

    render(
      <SessionSidebar
        sessions={sessions}
        projects={projects}
        projectGroups={[]}
        autoSortByLatestReply={true}
        onSelectSession={vi.fn()}
        onCreateSession={vi.fn()}
        onUpdateProject={onUpdateProject}
        onPinSession={onPinSession}
        onRefreshWorktrees={onRefreshWorktrees}
        onReorderOrg={vi.fn()}
      />,
    );

    // 1. Zero drag handle icons rendered anywhere; rows expose direct drag surface
    expect(document.querySelectorAll('[data-drag-handle="1"]')).toHaveLength(0);
    expect(screen.getByTestId('toggle-project-p-new')).toHaveAttribute('data-drag-surface', '1');

    // 2. Active project count excludes archived projects & autoSortByLatestReply orders newest project first
    expect(screen.getByTestId('sidebar-project-count')).toHaveTextContent('2');
    const activeOrder = Array.from(document.querySelectorAll('[data-dnd-type="project"]')).map((el) =>
      el.getAttribute('data-dnd-id'),
    );
    expect(activeOrder).toEqual(['p-new', 'p-old']);

    // 3. Project ··· menu includes Copy Project Name, Copy Path, and Archive Project
    fireEvent.click(screen.getByTestId('project-actions-p-new'));
    fireEvent.click(screen.getByTestId('copy-project-name-p-new'));
    expect(writeText).toHaveBeenCalledWith('New Project');
    fireEvent.click(screen.getByTestId('copy-project-path-p-new'));
    expect(writeText).toHaveBeenCalledWith('/ws/new');
    fireEvent.click(screen.getByTestId('archive-project-p-new'));
    expect(onUpdateProject).toHaveBeenCalledWith(
      'p-new',
      expect.objectContaining({ archived: true, rootPath: '/ws/new' }),
    );

    // 4. Collapsible Archived Projects section at bottom expands and allows Restore Project
    expect(screen.getByTestId('archived-projects-section')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('archived-projects-toggle'));
    expect(screen.getByTestId('project-item-p-arch')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('project-actions-p-arch'));
    fireEvent.click(screen.getByTestId('archive-project-p-arch'));
    expect(onUpdateProject).toHaveBeenCalledWith(
      'p-arch',
      expect.objectContaining({ archived: false, rootPath: '/ws/arch' }),
    );

    // 5. Session ··· menu includes Pin Session action
    fireEvent.click(screen.getByTestId('session-actions-s-new'));
    fireEvent.click(screen.getByTestId('menu-pin-session-s-new'));
    expect(onPinSession).toHaveBeenCalledWith('s-new', true);

    // 6. Filter drawer includes Refresh Worktrees button
    fireEvent.click(screen.getByTestId('sidebar-filter-toggle'));
    fireEvent.click(screen.getByTestId('sidebar-refresh-worktrees-btn'));
    expect(onRefreshWorktrees).toHaveBeenCalledTimes(1);
  });

  it('opens New Group in an isolated modal dialog supporting auto-focus, Enter submit, and Escape close', async () => {
    const onCreateGroup = vi.fn().mockResolvedValue(undefined);
    const parentKeyDown = vi.fn();
    render(
      <div onKeyDown={parentKeyDown}>
        <SessionSidebar
          sessions={[]}
          projects={[]}
          projectGroups={[]}
          onSelectSession={vi.fn()}
          onCreateSession={vi.fn()}
          onCreateGroup={onCreateGroup}
        />
      </div>,
    );

    fireEvent.click(screen.getByTestId('open-new-group-btn'));
    const dialog = screen.getByTestId('new-group-modal');
    expect(dialog).toHaveAttribute('role', 'dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    const nameInput = screen.getByTestId('new-group-name');
    expect(document.activeElement).toBe(nameInput);

    // Keydowns inside modal do not bubble to global/parent shortcut listeners
    fireEvent.change(nameInput, { target: { value: 'Core Services' } });
    fireEvent.keyDown(nameInput, { key: 'v', metaKey: true });
    expect(parentKeyDown).not.toHaveBeenCalled();
    expect(nameInput).toHaveValue('Core Services');

    // Escape closes modal without creating group
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByTestId('new-group-modal')).not.toBeInTheDocument();
    expect(onCreateGroup).not.toHaveBeenCalled();

    // Re-open and submit via form submit (Enter)
    fireEvent.click(screen.getByTestId('open-new-group-btn'));
    fireEvent.change(screen.getByTestId('new-group-name'), { target: { value: 'Core Services' } });
    fireEvent.submit(screen.getByTestId('new-group-form'));
    await waitFor(() => {
      expect(onCreateGroup).toHaveBeenCalledWith('Core Services');
    });
  });

  it('keeps active session project collapsed after projects and sessions refresh', () => {
    const onToggleNodeCollapsed = vi.fn();
    const proj: ProjectItem = {
      id: 'proj-active-collapse',
      name: 'ActiveRepo',
      rootPath: '/ws/active-repo',
      groupId: null,
      sessionCount: 1,
      collapsed: false,
    };
    const sess = makeSession({
      cascadeId: 's-active-1',
      title: 'Current Active Session',
      projectId: 'proj-active-collapse',
    });

    const { rerender } = render(
      <SessionSidebar
        sessions={[sess]}
        projects={[proj]}
        projectGroups={[]}
        activeSessionId="s-active-1"
        orgRevision={10}
        collapsedNodes={{ projects: {}, worktrees: {} }}
        onSelectSession={vi.fn()}
        onCreateSession={vi.fn()}
        onToggleNodeCollapsed={onToggleNodeCollapsed}
      />,
    );

    expect(screen.getByTestId('project-item-proj-active-collapse')).toHaveAttribute('data-expanded', 'true');
    expect(screen.getByText('Current Active Session')).toBeInTheDocument();

    // Collapse the project containing the active session
    fireEvent.click(screen.getByTestId('toggle-project-proj-active-collapse'));
    expect(onToggleNodeCollapsed).toHaveBeenCalledWith('project', 'proj-active-collapse', true);
    expect(screen.getByTestId('project-item-proj-active-collapse')).toHaveAttribute('data-expanded', 'false');
    expect(screen.queryByText('Current Active Session')).not.toBeInTheDocument();

    // Simulate refreshProjects() + session poll returning fresh array references and updated orgRevision
    rerender(
      <SessionSidebar
        sessions={[{ ...sess }]}
        projects={[{ ...proj, collapsed: true }]}
        projectGroups={[]}
        activeSessionId="s-active-1"
        orgRevision={11}
        collapsedNodes={{ projects: { 'proj-active-collapse': true }, worktrees: {} }}
        onSelectSession={vi.fn()}
        onCreateSession={vi.fn()}
        onToggleNodeCollapsed={onToggleNodeCollapsed}
      />,
    );

    expect(screen.getByTestId('project-item-proj-active-collapse')).toHaveAttribute('data-expanded', 'false');
    expect(screen.queryByText('Current Active Session')).not.toBeInTheDocument();
  });

  it('autoSortByLatestReply sorts by latest completion time and does not jump on running outputs', () => {
    const projects: ProjectItem[] = [
      {
        id: 'p-old',
        name: 'Old Project',
        rootPath: '/ws/old',
        groupId: null,
        archived: false,
        lastModifiedTime: '2026-12-01T12:00:00Z',
      },
      {
        id: 'p-done',
        name: 'Done Project',
        rootPath: '/ws/done',
        groupId: null,
        archived: false,
        lastModifiedTime: '2026-12-01T10:00:00Z',
      },
    ];

    const runningOld = makeSession({
      cascadeId: 's-old-running',
      title: 'Old Running Chat',
      projectId: 'p-old',
      status: 'CASCADE_RUN_STATUS_RUNNING',
      isRunning: true,
      lastCompletedTime: '2026-12-01T08:00:00Z',
      lastModifiedTime: '2026-12-01T12:00:00Z',
    });
    const doneSession = makeSession({
      cascadeId: 's-done',
      title: 'Done Chat',
      projectId: 'p-done',
      status: 'CASCADE_RUN_STATUS_IDLE',
      isRunning: false,
      lastCompletedTime: '2026-12-01T10:00:00Z',
      lastModifiedTime: '2026-12-01T10:00:00Z',
    });

    const { rerender } = render(
      <SessionSidebar
        sessions={[runningOld, doneSession]}
        projects={projects}
        projectGroups={[]}
        autoSortByLatestReply={true}
        onSelectSession={vi.fn()}
        onCreateSession={vi.fn()}
      />,
    );

    const orderWhileRunning = Array.from(document.querySelectorAll('[data-dnd-type="project"]')).map((el) =>
      el.getAttribute('data-dnd-id'),
    );
    expect(orderWhileRunning).toEqual(['p-done', 'p-old']);

    // Once s-old-running finishes, p-old moves to the top
    rerender(
      <SessionSidebar
        sessions={[
          {
            ...runningOld,
            status: 'CASCADE_RUN_STATUS_IDLE',
            isRunning: false,
            lastCompletedTime: '2026-12-01T12:05:00Z',
            lastModifiedTime: '2026-12-01T12:05:00Z',
          },
          doneSession,
        ]}
        projects={projects}
        projectGroups={[]}
        autoSortByLatestReply={true}
        onSelectSession={vi.fn()}
        onCreateSession={vi.fn()}
      />,
    );

    const orderAfterDone = Array.from(document.querySelectorAll('[data-dnd-type="project"]')).map((el) =>
      el.getAttribute('data-dnd-id'),
    );
    expect(orderAfterDone).toEqual(['p-old', 'p-done']);
  });

  it('creates multi-workspace group session via group header + button, respects L0 read-only guard, and renders direct group sessions inside group rather than standalone', () => {
    const onCreateSession = vi.fn();
    const sessions: SessionSummary[] = [
      makeSession({
        cascadeId: 's-grp-direct',
        title: 'Group Multi-Repo Chat',
        projectId: null,
        groupId: 'grp-work',
      }),
      makeSession({
        cascadeId: 's-standalone',
        title: 'Pure Standalone Chat',
        projectId: null,
        groupId: null,
      }),
    ];

    const { rerender } = render(
      <SessionSidebar
        sessions={sessions}
        projects={sampleProjects}
        projectGroups={sampleGroups}
        onSelectSession={vi.fn()}
        onCreateSession={onCreateSession}
      />,
    );

    const groupAddBtn = screen.getByTestId('group-new-session-grp-work');
    expect(groupAddBtn).not.toBeDisabled();
    fireEvent.click(groupAddBtn);
    expect(onCreateSession).toHaveBeenCalledWith({
      groupId: 'grp-work',
      targetScope: 'group',
    });

    const groupDirectContainer = screen.getByTestId('group-sessions-grp-work');
    expect(groupDirectContainer).toHaveTextContent('Group Multi-Repo Chat');
    expect(groupDirectContainer).not.toHaveTextContent('Pure Standalone Chat');

    // L0 read-only disables group + button
    onCreateSession.mockClear();
    rerender(
      <SessionSidebar
        sessions={sessions}
        projects={sampleProjects}
        projectGroups={sampleGroups}
        channel="cloudflare"
        permissionLevel="L0"
        onSelectSession={vi.fn()}
        onCreateSession={onCreateSession}
      />,
    );
    const disabledBtn = screen.getByTestId('group-new-session-grp-work');
    expect(disabledBtn).toBeDisabled();
    fireEvent.click(disabledBtn);
    expect(onCreateSession).not.toHaveBeenCalled();
  });
});
