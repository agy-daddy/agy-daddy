import type { ComponentType } from 'preact';
import { Component, type ComponentChildren } from 'preact';
import { memo } from 'preact/compat';
import { useCallback, useEffect, useMemo, useState } from 'preact/hooks';
import { ChangeReviewStrip } from './chat/ChangeReviewStrip';
import { isEventAwaitingApproval } from './chat/chatFilter';
import { ChatNavDock } from './chat/ChatNavDock';
import { Composer } from './chat/Composer';
import { PendingFloatingCard } from './chat/PendingFloatingCard';
import { VirtualChatList } from './chat/VirtualChatList';
import { LeftDrawer } from './drawers/LeftDrawer';
import { RightDrawer } from './drawers/RightDrawer';
import { createTranslator, I18nProvider, useI18n } from './i18n';
import { SwipeDrawerShell } from './layout/SwipeDrawerShell';
import { TopBar } from './layout/TopBar';
import { HostApprovalSheet } from './sheets/HostApprovalSheet';
import { isPushSupported } from './store/push';
import {
  formatCompactModelBadge,
  remoteStore,
  resolveUnifiedModelName,
  useRemoteSelector
} from './store/useRemoteStore';
import { ThemeProvider } from './theme/ThemeProvider';
import styles from './App.module.css';

interface ErrorBoundaryState {
  error: Error | null;
}

class ErrorBoundary extends Component<{ children: ComponentChildren }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  private handleReset = () => {
    remoteStore.setLeftOpen(false);
    remoteStore.setRightOpen(false);
    remoteStore.setActiveSheet(null);
    this.setState({ error: null });
  };

  render() {
    if (this.state.error) {
      const tr = createTranslator(remoteStore.getState().locale);
      return (
        <div className="ag-shell">
          <div className={styles.authCard} data-testid="error-boundary-fallback">
            <strong style={{ fontSize: 15 }}>{tr('app.errorTitle')}</strong>
            <div style={{ fontSize: 12.5, color: 'var(--ag-secondary)' }}>
              {this.state.error.message || tr('chat.unknownError')}
            </div>
            <button
              type="button"
              className="ag-pill-btn ag-pill-btn-primary"
              onClick={this.handleReset}
            >
              {tr('app.resetUi')}
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function ConnectedProviders({ children }: { children: ComponentChildren }) {
  const s = useRemoteSelector((st) => ({
    appearance: st.appearance,
    colorTheme: st.colorTheme,
    drawerSpeed: st.drawerSpeed,
    locale: st.locale
  }));

  return (
    <I18nProvider
      locale={s.locale}
      onLocaleChange={(next) => {
        void remoteStore.setLocale(next);
      }}
    >
      <ThemeProvider
        appearance={s.appearance}
        colorTheme={s.colorTheme}
        drawerSpeed={s.drawerSpeed}
        onAppearanceChange={(next) => remoteStore.setAppearance(next)}
        onColorThemeChange={(next) => remoteStore.setColorTheme(next)}
        onDrawerSpeedChange={(next) => remoteStore.setDrawerSpeed(next)}
      >
        {children}
      </ThemeProvider>
    </I18nProvider>
  );
}

export function App() {
  return (
    <ErrorBoundary>
      <ConnectedProviders>
        <AppInner />
      </ConnectedProviders>
    </ErrorBoundary>
  );
}

const EMPTY_WORKSPACES: never[] = [];

const ConnectedLeftDrawer = memo(function ConnectedLeftDrawer() {
  const s = useRemoteSelector((st) => ({
    sessions: st.sessions,
    archivedList: st.archivedList,
    archivedCount: st.archivedCount,
    activeSessionId: st.activeSessionId,
    bootstrapWorkspaces: st.bootstrap?.workspaces,
    groups: st.groups,
    projects: st.projects,
    collapsedNodes: st.collapsedNodes,
    orgRevision: st.orgRevision,
    pins: st.pins,
    groupOrder: st.groupOrder,
    projectOrder: st.projectOrder,
    sessionOrder: st.sessionOrder,
    channel: st.channel,
    permissionLevel: st.permissionLevel,
    token: st.token,
    appearance: st.appearance,
    soundAlert: st.soundAlert,
    vibrateAlert: st.vibrateAlert,
    enablePushNotifications: st.enablePushNotifications,
    pushSubscribed: st.pushSubscribed,
    pushBusy: st.pushBusy,
    quotaAlerts: st.quotaAlerts
  }));

  return (
    <LeftDrawer
      sessions={s.sessions}
      archivedList={s.archivedList}
      archivedCount={s.archivedCount}
      activeSessionId={s.activeSessionId}
      workspaces={s.bootstrapWorkspaces || EMPTY_WORKSPACES}
      groups={s.groups}
      projects={s.projects}
      collapsedNodes={s.collapsedNodes}
      orgRevision={s.orgRevision}
      pins={s.pins}
      groupOrder={s.groupOrder}
      projectOrder={s.projectOrder}
      sessionOrder={s.sessionOrder}
      channel={s.channel}
      permissionLevel={s.permissionLevel}
      token={s.token}
      appearance={s.appearance}
      soundAlert={s.soundAlert}
      vibrateAlert={s.vibrateAlert}
      enablePushNotifications={s.enablePushNotifications}
      pushSubscribed={s.pushSubscribed}
      pushBusy={s.pushBusy}
      onSelectSession={(id) => remoteStore.selectSession(id)}
      onCreateSession={(title, ws, opts) => remoteStore.createNewSession(title, ws, opts)}
      onTogglePin={(kind, id, nextPinned) => remoteStore.togglePin(kind, id, nextPinned)}
      onCreateGroup={(name, icon) => remoteStore.createGroup(name, icon ? { icon } : undefined)}
      onRenameGroup={(groupId, name) => remoteStore.renameGroup(groupId, name)}
      onSetGroupIcon={(groupId, icon) => remoteStore.setGroupIcon(groupId, icon)}
      onDeleteGroup={(groupId) => remoteStore.deleteGroup(groupId)}
      onToggleGroupCollapsed={(groupId, collapsed) =>
        remoteStore.toggleGroupCollapsed(groupId, collapsed)
      }
      onToggleNodeCollapsed={(nodeType, id, collapsed) =>
        remoteStore.setNodeCollapsed(nodeType, id, collapsed)
      }
      onAssignProjectGroup={(groupId, target) => remoteStore.assignProjectGroup(groupId, target)}
      onAssignSessionProject={(cascadeId, projectId) =>
        remoteStore.assignSessionProject(cascadeId, projectId)
      }
      onRenameProject={(projectId, name) => remoteStore.renameProject(projectId, name)}
      onSetProjectIcon={(projectId, icon) => remoteStore.setProjectIcon(projectId, icon)}
      onRemoveProject={(projectId) => remoteStore.removeProject(projectId)}
      onRefreshWorktrees={(rootPath) => remoteStore.refreshWorktrees(rootPath)}
      onMutateWorktree={(payload) => remoteStore.mutateWorktree(payload)}
      onOpenWorktreeInRightDrawer={(worktreePath, tab) =>
        remoteStore.setRightWorkspaceOverride(worktreePath, tab)
      }
      onShowToast={(msg) => remoteStore.showToast(msg)}
      onReorderOrg={(req) => remoteStore.reorderOrg(req)}
      onRenameSession={(cascadeId, title) => remoteStore.renameSession(cascadeId, title)}
      onForkSession={(cascadeId, target) => remoteStore.forkSession(cascadeId, target)}
      onToggleSessionUnread={(cascadeId, unread) => remoteStore.toggleSessionUnread(cascadeId, unread)}
      onArchiveSession={(cascadeId, archived) => remoteStore.archiveSession(cascadeId, archived)}
      onDeleteSession={(cascadeId, mode) => remoteStore.deleteSession(cascadeId, mode)}
      onLoadArchived={() => remoteStore.loadArchivedSessions()}
      onDraggingOrgChange={(dragging) => remoteStore.setDraggingOrg(dragging)}
      onOpenNewProject={() => remoteStore.setActiveSheet('newProject')}
      onCycleAppearance={() => remoteStore.cycleAppearance()}
      onToggleSound={() => remoteStore.toggleSoundAlert()}
      onToggleVibrate={() => remoteStore.toggleVibrateAlert()}
      onTogglePush={() => remoteStore.togglePushSubscription()}
      onTestPush={() => remoteStore.sendTestPush()}
      onOpenChannels={() => remoteStore.setActiveSheet('channels')}
      onClose={() => remoteStore.setLeftOpen(false)}
    />
  );
});

const ConnectedRightDrawer = memo(function ConnectedRightDrawer() {
  const s = useRemoteSelector((st) => ({
    rightOpen: st.rightOpen,
    rightTab: st.rightTab,
    activeSessionId: st.activeSessionId,
    activeSessionMeta: st.activeSession?.metadata,
    sessions: st.sessions,
    projects: st.projects,
    rightWorkspaceOverride: st.rightWorkspaceOverride,
    bootstrapWorkspaces: st.bootstrap?.workspaces,
    channel: st.bootstrap?.channel,
    permissionLevel: st.permissionLevel,
    token: st.token,
    inspectTargetFile: st.inspectTargetFile,
    models: st.models,
    bootstrapModels: st.bootstrap?.models,
    selectedModelId: st.selectedModelId,
    sideChatDispatchReq: st.sideChatDispatchReq
  }));

  const activeCtx = useMemo(() => remoteStore.getActiveWorkspaceContext(), [
    s.activeSessionId,
    s.activeSessionMeta,
    s.sessions,
    s.projects,
    s.rightWorkspaceOverride,
    s.bootstrapWorkspaces
  ]);

  const drawerModels = useMemo(
    () => (s.models.length > 0 ? s.models : s.bootstrapModels || []),
    [s.models, s.bootstrapModels]
  );

  return (
    <RightDrawer
      open={s.rightOpen}
      activeTab={s.rightTab}
      rootPath={activeCtx.rootPath}
      worktreeId={activeCtx.worktreeId}
      worktreeBranch={activeCtx.worktreeBranch}
      isMissingWorktree={activeCtx.isMissing}
      missingWorktreePath={activeCtx.missingPath}
      isOverrideRoot={activeCtx.isOverride}
      sessionId={s.activeSessionId}
      permissionLevel={s.permissionLevel}
      channel={s.channel}
      token={s.token}
      inspectTargetFile={s.inspectTargetFile}
      models={drawerModels}
      activeModelId={s.selectedModelId}
      sideChatDispatchReq={s.sideChatDispatchReq}
      onSelectTab={(tab) => remoteStore.setRightTab(tab)}
      onResetOverride={() => remoteStore.setRightWorkspaceOverride(null)}
      onClose={() => remoteStore.setRightOpen(false)}
      onInjectQuote={(snippet) => remoteStore.injectQuoteToComposer(snippet)}
      onInsertToComposer={(text) => remoteStore.insertTextFromSideChat(text)}
      onShowToast={(msg) => remoteStore.showToast(msg)}
      onRefreshDiffBadge={() => remoteStore.refreshDiffBadge()}
    />
  );
});

const ConnectedTopBar = memo(function ConnectedTopBar() {
  const { t } = useI18n();
  const s = useRemoteSelector((st) => ({
    sessions: st.sessions,
    activeSessionId: st.activeSessionId,
    changedFilesCount: st.changedFilesCount,
    runningTasksCount: st.runningTasksCount,
    permissionLevel: st.permissionLevel,
    telemetry: st.telemetry,
    activeSheet: st.activeSheet,
    telemetryTab: st.telemetryTab
  }));

  const activeSessionSummary = useMemo(
    () => s.sessions.find((item) => item.cascadeId === s.activeSessionId) || null,
    [s.sessions, s.activeSessionId]
  );

  const attentionCount = useMemo(
    () => s.sessions.filter((item) => item.needsAttention && !item.isSubagent).length,
    [s.sessions]
  );

  const activeTitle =
    activeSessionSummary?.title ||
    (s.activeSessionId
      ? t('app.sessionFallback', { id: s.activeSessionId.slice(0, 8) })
      : t('app.title'));

  return (
    <TopBar
      title={activeTitle}
      attentionCount={attentionCount}
      changedFilesCount={s.changedFilesCount}
      runningTasksCount={s.runningTasksCount}
      permissionLevel={s.permissionLevel}
      telemetry={s.telemetry}
      contextExpanded={s.activeSheet === 'telemetry'}
      onOpenLeft={() => remoteStore.setLeftOpen(true)}
      onOpenRight={() => remoteStore.setRightOpen(true)}
      onToggleContext={(tab) => {
        if (s.activeSheet === 'telemetry' && (!tab || s.telemetryTab === tab)) {
          remoteStore.setActiveSheet(null);
        } else {
          remoteStore.setActiveSheet('telemetry', tab || 'context');
        }
      }}
      onOpenTasks={() => remoteStore.setActiveSheet('tasks')}
      onOpenMenu={() => remoteStore.setActiveSheet('menu')}
      onReconnect={() => remoteStore.reconnectSse()}
    />
  );
});

const ConnectedChangeStrip = memo(function ConnectedChangeStrip() {
  const s = useRemoteSelector((st) => ({
    events: st.events,
    changedFilesCount: st.changedFilesCount
  }));

  return (
    <ChangeReviewStrip
      events={s.events}
      changedFilesCount={s.changedFilesCount}
      onReviewFile={(filePath) => remoteStore.openRightDrawerDiffForFile(filePath)}
      onOpenDiffDrawer={() => remoteStore.setRightOpen(true, 'diff')}
    />
  );
});

interface StreamNavProps {
  searchQuery: string;
  searchRegex: boolean;
  searchCaseSensitive: boolean;
  jumpTarget: { seq: number; nonce: number } | null;
  scrollBottomNonce: number;
  scrollTopNonce: number;
}

const ConnectedVirtualChatList = memo(function ConnectedVirtualChatList({
  searchQuery,
  searchRegex,
  searchCaseSensitive,
  jumpTarget,
  scrollBottomNonce,
  scrollTopNonce
}: StreamNavProps) {
  const s = useRemoteSelector((st) => ({
    events: st.events,
    loadingSession: st.loadingSession,
    activeSessionId: st.activeSessionId,
    permissionLevel: st.permissionLevel,
    hideSystemEvents: st.hideSystemEvents,
    thinkingExpandVersion: st.thinkingExpandVersion,
    thinkingExpandTarget: st.thinkingExpandTarget
  }));

  return (
    <VirtualChatList
      events={s.events}
      loading={s.loadingSession}
      activeSessionId={s.activeSessionId}
      permissionLevel={s.permissionLevel}
      hideSystemEvents={s.hideSystemEvents}
      thinkingExpandVersion={s.thinkingExpandVersion}
      thinkingExpandTarget={s.thinkingExpandTarget}
      searchQuery={searchQuery}
      searchRegex={searchRegex}
      searchCaseSensitive={searchCaseSensitive}
      currentMatchSeq={jumpTarget?.seq ?? null}
      jumpTarget={jumpTarget}
      scrollBottomNonce={scrollBottomNonce}
      scrollTopNonce={scrollTopNonce}
      onInspectFile={(filePath) => remoteStore.inspectFileInDrawer(filePath)}
      onViewDiffFile={(filePath) => remoteStore.openRightDrawerDiffForFile(filePath)}
      onApprove={(seq, decision) => remoteStore.approveStep(seq, decision)}
      onAnswer={(seq, answers) => remoteStore.answerStep(seq, answers)}
    />
  );
});

const ConnectedChatNavDock = memo(function ConnectedChatNavDock({
  searchQuery,
  searchRegex,
  searchCaseSensitive,
  onSearchChange,
  onJumpToSeq,
  onScrollTop,
  onScrollBottom
}: {
  searchQuery: string;
  searchRegex: boolean;
  searchCaseSensitive: boolean;
  onSearchChange: (next: { query: string; regex: boolean; caseSensitive: boolean }) => void;
  onJumpToSeq: (seq: number) => void;
  onScrollTop: () => void;
  onScrollBottom: () => void;
}) {
  const { t } = useI18n();
  const s = useRemoteSelector((st) => ({
    events: st.events,
    activeSessionId: st.activeSessionId,
    sessions: st.sessions,
    hideSystemEvents: st.hideSystemEvents,
    thinkingExpandTarget: st.thinkingExpandTarget,
    telemetry: st.telemetry,
    models: st.models,
    bootstrapModels: st.bootstrap?.models,
    bootstrapModelGroups: st.bootstrap?.modelGroups,
    selectedModelId: st.selectedModelId
  }));

  const activeSessionSummary = useMemo(
    () => s.sessions.find((item) => item.cascadeId === s.activeSessionId) || null,
    [s.sessions, s.activeSessionId]
  );

  const catalogModels = useMemo(
    () => (s.models.length > 0 ? s.models : s.bootstrapModels || []),
    [s.models, s.bootstrapModels]
  );

  const modelName = useMemo(
    () =>
      resolveUnifiedModelName(
        s.telemetry,
        catalogModels,
        s.selectedModelId,
        s.bootstrapModelGroups
      ),
    [s.telemetry, catalogModels, s.selectedModelId, s.bootstrapModelGroups]
  );

  return (
    <ChatNavDock
      events={s.events}
      sessionId={s.activeSessionId}
      sessionTitle={activeSessionSummary?.title || t('app.title')}
      modelName={modelName}
      hideSystemEvents={s.hideSystemEvents}
      thinkingExpandedAll={s.thinkingExpandTarget === true}
      searchQuery={searchQuery}
      searchRegex={searchRegex}
      searchCaseSensitive={searchCaseSensitive}
      onSearchChange={onSearchChange}
      onJumpToSeq={onJumpToSeq}
      onScrollTop={onScrollTop}
      onScrollBottom={onScrollBottom}
      onToggleThinkingAll={(expand) => remoteStore.setThinkingExpandAll(expand)}
      onToggleHideSystem={(hide) => remoteStore.setHideSystemEvents(hide)}
      onShowToast={(msg) => remoteStore.showToast(msg)}
    />
  );
});

const ConnectedStreamStage = memo(function ConnectedStreamStage() {
  const [search, setSearch] = useState({ query: '', regex: false, caseSensitive: false });
  const [jumpTarget, setJumpTarget] = useState<{ seq: number; nonce: number } | null>(null);
  const [scrollBottomNonce, setScrollBottomNonce] = useState(0);
  const [scrollTopNonce, setScrollTopNonce] = useState(0);

  const handleJumpToSeq = useCallback((seq: number) => {
    setJumpTarget((prev) => ({ seq, nonce: (prev?.nonce ?? 0) + 1 }));
  }, []);
  const handleScrollTop = useCallback(() => setScrollTopNonce((n) => n + 1), []);
  const handleScrollBottom = useCallback(() => setScrollBottomNonce((n) => n + 1), []);

  return (
    <div className={styles.streamStage}>
      <ConnectedVirtualChatList
        searchQuery={search.query}
        searchRegex={search.regex}
        searchCaseSensitive={search.caseSensitive}
        jumpTarget={jumpTarget}
        scrollBottomNonce={scrollBottomNonce}
        scrollTopNonce={scrollTopNonce}
      />
      <ConnectedChatNavDock
        searchQuery={search.query}
        searchRegex={search.regex}
        searchCaseSensitive={search.caseSensitive}
        onSearchChange={setSearch}
        onJumpToSeq={handleJumpToSeq}
        onScrollTop={handleScrollTop}
        onScrollBottom={handleScrollBottom}
      />
    </div>
  );
});

const ConnectedPendingFloatingCard = memo(function ConnectedPendingFloatingCard() {
  const s = useRemoteSelector((st) => ({
    events: st.events,
    permissionLevel: st.permissionLevel,
    hostApprovals: st.hostApprovals
  }));

  const pendingEvent = useMemo(
    () => s.events.find((ev) => isEventAwaitingApproval(ev)) || null,
    [s.events]
  );

  return (
    <PendingFloatingCard
      pendingEvent={pendingEvent}
      permissionLevel={s.permissionLevel}
      hostApprovals={s.hostApprovals}
      onOpenHostApproval={(id) => remoteStore.openHostApproval(id)}
      onApprove={(seq, decision) => remoteStore.approveStep(seq, decision)}
      onAnswer={(seq, answers) => remoteStore.answerStep(seq, answers)}
    />
  );
});

const ConnectedHostApprovalSheet = memo(function ConnectedHostApprovalSheet() {
  const s = useRemoteSelector((st) => ({
    hostApprovals: st.hostApprovals,
    activeHostApprovalId: st.activeHostApprovalId,
    permissionLevel: st.permissionLevel,
    hostApprovalPolicy: st.hostApprovalPolicy
  }));

  return (
    <HostApprovalSheet
      approvals={s.hostApprovals}
      activeApprovalId={s.activeHostApprovalId}
      permissionLevel={s.permissionLevel}
      policy={s.hostApprovalPolicy}
      onSelectApproval={(id) => remoteStore.openHostApproval(id)}
      onClose={() => remoteStore.closeHostApproval()}
      onPreflight={(id, decision) => remoteStore.preflightHostApproval(id, decision)}
      onResolve={(id, payload) => remoteStore.resolveHostApproval(id, payload)}
    />
  );
});

const ConnectedComposer = memo(function ConnectedComposer() {
  const s = useRemoteSelector((st) => {
    const activeSummary = st.sessions.find((item) => item.cascadeId === st.activeSessionId);
    const statusUpper = (st.activeSession?.status || activeSummary?.status || '').toUpperCase();
    return {
      composerText: st.composerText,
      composerImages: st.composerImages,
      presets: st.presets,
      quickPrompts: st.quickPrompts,
      frequentPrompts: st.frequentPrompts,
      composerSettings: st.composerSettings,
      models: st.models,
      bootstrapModels: st.bootstrap?.models,
      bootstrapModelGroups: st.bootstrap?.modelGroups,
      bootstrapModelTree: st.bootstrap?.modelTree,
      voiceSupported: Boolean(st.bootstrap?.voiceSupported),
      modelGroups: st.modelGroups,
      selectedModelId: st.selectedModelId,
      orchestratorThinking: st.orchestratorThinking,
      activeOrchestratorMaster: st.activeOrchestratorMaster,
      chatMode: st.chatMode,
      dispatchMode: st.dispatchMode,
      permissionLevel: st.permissionLevel,
      permissionInfo: st.permissionInfo,
      bootstrapping: !st.bootstrap && st.bootStatus === 'loading',
      telemetry: st.telemetry,
      activeSessionId: st.activeSessionId,
      queue: st.queue,
      running: statusUpper.includes('RUNNING')
    };
  });

  const catalogModels = useMemo(
    () => (s.models.length > 0 ? s.models : s.bootstrapModels || []),
    [s.models, s.bootstrapModels]
  );

  return (
    <Composer
      text={s.composerText}
      images={s.composerImages}
      presets={s.presets}
      quickPrompts={s.quickPrompts}
      frequentPrompts={s.frequentPrompts}
      composerSettings={s.composerSettings}
      models={catalogModels}
      modelGroups={s.modelGroups}
      backendModelGroups={s.bootstrapModelGroups}
      modelTree={s.bootstrapModelTree}
      selectedModelId={s.selectedModelId}
      orchestratorThinking={s.orchestratorThinking}
      activeOrchestratorMaster={s.activeOrchestratorMaster}
      chatMode={s.chatMode}
      dispatchMode={s.dispatchMode}
      permissionLevel={s.permissionLevel}
      permissionInfo={s.permissionInfo}
      bootstrapping={s.bootstrapping}
      telemetry={s.telemetry}
      activeSessionId={s.activeSessionId}
      queue={s.queue}
      running={s.running}
      voiceSupported={s.voiceSupported}
      onTextChange={(next) => remoteStore.setComposerText(next)}
      onAddImage={(img) => remoteStore.addComposerImage(img)}
      onRemoveImage={(id) => remoteStore.removeComposerImage(id)}
      onModelChange={(id) => remoteStore.setModelId(id)}
      onSelectOrchestrator={(id, master, tier) =>
        remoteStore.setOrchestratorModel(id, master, tier)
      }
      onOpenModelPicker={() => remoteStore.setActiveSheet('modelPicker')}
      onOpenTelemetry={() => remoteStore.setActiveSheet('telemetry', 'context')}
      onCompact={() => remoteStore.compactActiveSession()}
      onChatModeChange={(mode) => remoteStore.setChatMode(mode)}
      onSend={(dm) => remoteStore.sendMessage(dm)}
      onCancel={() => remoteStore.cancelActiveSession()}
      onOptimize={() => remoteStore.optimizeComposerPrompt()}
      onSteerQueueItem={(id) => remoteStore.steerQueuedMessage(id)}
      onEditQueueItem={(id) => remoteStore.editQueuedMessage(id)}
      onRetryQueueItem={(id) => remoteStore.retryQueuedMessage(id)}
      onSendQueueToSideChat={(id) => remoteStore.sendQueuedToSideChat(id)}
      onRemoveQueueItem={(id) => remoteStore.removeQueuedMessage(id)}
    />
  );
});

type LazyNewProjectSheet = ComponentType<Record<string, unknown>>;

const ConnectedSheets = memo(function ConnectedSheets() {
  const { t } = useI18n();
  const s = useRemoteSelector((st) => ({
    activeSheet: st.activeSheet,
    telemetryTab: st.telemetryTab,
    telemetry: st.telemetry,
    models: st.models,
    bootstrapModels: st.bootstrap?.models,
    bootstrapModelGroups: st.bootstrap?.modelGroups,
    bootstrapModelTree: st.bootstrap?.modelTree,
    modelGroups: st.modelGroups,
    selectedModelId: st.selectedModelId,
    orchestratorThinking: st.orchestratorThinking,
    activeOrchestratorMaster: st.activeOrchestratorMaster,
    permissionLevel: st.permissionLevel,
    activeSessionId: st.activeSessionId,
    sessions: st.sessions,
    projects: st.projects,
    groups: st.groups,
    defaultSessionPath: st.defaultSessionPath,
    latestJobEvent: st.latestJobEvent,
    channel: st.channel,
    runningTasksCount: st.runningTasksCount,
    appearance: st.appearance,
    colorTheme: st.colorTheme,
    drawerSpeed: st.drawerSpeed,
    soundAlert: st.soundAlert,
    vibrateAlert: st.vibrateAlert,
    enablePushNotifications: st.enablePushNotifications,
    enableAppBadge: st.enableAppBadge,
    pushSubscribed: st.pushSubscribed,
    pushBusy: st.pushBusy,
    quotaAlerts: st.quotaAlerts
  }));
  const [NewProjectComp, setNewProjectComp] = useState<LazyNewProjectSheet | null>(null);
  const [ModelPickerComp, setModelPickerComp] = useState<ComponentType<Record<string, unknown>> | null>(null);
  const [TelemetryComp, setTelemetryComp] = useState<ComponentType<Record<string, unknown>> | null>(null);
  const [ChannelsComp, setChannelsComp] = useState<ComponentType<Record<string, unknown>> | null>(null);
  const [MenuComp, setMenuComp] = useState<ComponentType<Record<string, unknown>> | null>(null);
  const [TasksComp, setTasksComp] = useState<ComponentType<Record<string, unknown>> | null>(null);

  useEffect(() => {
    let canceled = false;
    if (s.activeSheet === 'newProject' && !NewProjectComp) {
      void import('./lazy/NewProjectSheet')
        .then((mod) => {
          if (!canceled && mod?.default) {
            setNewProjectComp(() => mod.default as unknown as LazyNewProjectSheet);
          }
        })
        .catch((err) => {
          if (!canceled) remoteStore.showToast((err as Error).message);
        });
    } else if (s.activeSheet === 'modelPicker' && !ModelPickerComp) {
      void import('./chat/ModelPickerSheet')
        .then((mod) => {
          if (!canceled && mod?.ModelPickerSheet) {
            setModelPickerComp(() => mod.ModelPickerSheet as unknown as ComponentType<Record<string, unknown>>);
          }
        })
        .catch((err) => {
          if (!canceled) remoteStore.showToast((err as Error).message);
        });
    } else if (s.activeSheet === 'telemetry' && !TelemetryComp) {
      void import('./sheets/TelemetrySheet')
        .then((mod) => {
          if (!canceled && mod?.TelemetrySheet) {
            setTelemetryComp(() => mod.TelemetrySheet as unknown as ComponentType<Record<string, unknown>>);
          }
        })
        .catch((err) => {
          if (!canceled) remoteStore.showToast((err as Error).message);
        });
    } else if (s.activeSheet === 'channels' && !ChannelsComp) {
      void import('./sheets/ChannelSwitcherSheet')
        .then((mod) => {
          if (!canceled && mod?.ChannelSwitcherSheet) {
            setChannelsComp(() => mod.ChannelSwitcherSheet as unknown as ComponentType<Record<string, unknown>>);
          }
        })
        .catch((err) => {
          if (!canceled) remoteStore.showToast((err as Error).message);
        });
    } else if (s.activeSheet === 'menu' && !MenuComp) {
      void import('./sheets/CustomMenuSheet')
        .then((mod) => {
          if (!canceled && mod?.CustomMenuSheet) {
            setMenuComp(() => mod.CustomMenuSheet as unknown as ComponentType<Record<string, unknown>>);
          }
        })
        .catch((err) => {
          if (!canceled) remoteStore.showToast((err as Error).message);
        });
    } else if (s.activeSheet === 'tasks' && !TasksComp) {
      void import('./sheets/BackgroundTasksSheet')
        .then((mod) => {
          if (!canceled && mod?.BackgroundTasksSheet) {
            setTasksComp(() => mod.BackgroundTasksSheet as unknown as ComponentType<Record<string, unknown>>);
          }
        })
        .catch((err) => {
          if (!canceled) remoteStore.showToast((err as Error).message);
        });
    }
    return () => {
      canceled = true;
    };
  }, [s.activeSheet, NewProjectComp, ModelPickerComp, TelemetryComp, ChannelsComp, MenuComp, TasksComp]);

  const catalogModels = useMemo(
    () => (s.models.length > 0 ? s.models : s.bootstrapModels || []),
    [s.models, s.bootstrapModels]
  );

  const modelBadge = useMemo(() => {
    const orchSel = s.activeOrchestratorMaster
      ? { master: s.activeOrchestratorMaster, thinkingMap: s.orchestratorThinking }
      : null;
    if (s.selectedModelId) {
      const bySelected = formatCompactModelBadge(
        s.selectedModelId,
        catalogModels,
        s.bootstrapModelGroups,
        orchSel,
        s.bootstrapModelTree
      );
      if (bySelected.name !== '选择模型') return bySelected;
    }
    const unified = resolveUnifiedModelName(
      s.telemetry,
      catalogModels,
      s.selectedModelId,
      s.bootstrapModelGroups
    );
    const rawBadge = formatCompactModelBadge(
      unified,
      catalogModels,
      s.bootstrapModelGroups,
      orchSel,
      s.bootstrapModelTree
    );
    return rawBadge;
  }, [
    s.selectedModelId,
    s.telemetry,
    catalogModels,
    s.bootstrapModelGroups,
    s.bootstrapModelTree,
    s.activeOrchestratorMaster,
    s.orchestratorThinking
  ]);

  const localizedModelFull = useMemo(() => {
    if (modelBadge.isOrchestrator && modelBadge.shortName === '编排') {
      const sub =
        modelBadge.tag === '标准'
          ? t('model.standard')
          : modelBadge.tag || modelBadge.name;
      return `${t('model.orchestratorShort')} ${sub}`;
    }
    if (modelBadge.name === '选择模型') {
      return t('model.selectTitle');
    }
    return modelBadge.full;
  }, [modelBadge, t]);

  const activeSessionSummary = useMemo(
    () => s.sessions.find((item) => item.cascadeId === s.activeSessionId) || null,
    [s.sessions, s.activeSessionId]
  );

  const activeProject = useMemo(
    () =>
      activeSessionSummary?.projectId
        ? s.projects.find((proj) => proj.id === activeSessionSummary.projectId) || null
        : null,
    [s.projects, activeSessionSummary]
  );

  const activeProjectPath =
    activeProject?.rootPath ||
    activeProject?.path ||
    activeProject?.uri ||
    activeSessionSummary?.workspaceUri ||
    null;

  const closeSheet = useCallback(() => remoteStore.setActiveSheet(null), []);

  return (
    <>
      {ModelPickerComp && s.activeSheet === 'modelPicker' && (
        <ModelPickerComp
          open={true}
          models={catalogModels}
          modelGroups={s.modelGroups}
          backendModelGroups={s.bootstrapModelGroups}
          modelTree={s.bootstrapModelTree}
          selectedModelId={s.selectedModelId}
          orchestratorThinking={s.orchestratorThinking}
          activeOrchestratorMaster={s.activeOrchestratorMaster}
          disabled={s.permissionLevel === 'L0'}
          onSelectModel={(id: string) => {
            remoteStore.setModelId(id);
            remoteStore.setActiveSheet(null);
          }}
          onSelectOrchestrator={(id: string, master: never, tier: never) => {
            remoteStore.setOrchestratorModel(id, master, tier);
            remoteStore.setActiveSheet(null);
          }}
          onClose={closeSheet}
        />
      )}

      {TelemetryComp && s.activeSheet === 'telemetry' && (
        <TelemetryComp
          open={true}
          activeTab={s.telemetryTab}
          telemetry={s.telemetry}
          modelName={localizedModelFull}
          permissionLevel={s.permissionLevel}
          hasActiveSession={Boolean(s.activeSessionId)}
          quotaAlerts={s.quotaAlerts}
          onDismissQuotaAlert={(id: string) => remoteStore.dismissQuotaAlert(id)}
          onSelectTab={(tab: never) => remoteStore.setTelemetryTab(tab)}
          onRunCompact={() => remoteStore.compactActiveSession()}
          onClose={closeSheet}
        />
      )}

      {ChannelsComp && s.activeSheet === 'channels' && (
        <ChannelsComp
          open={true}
          onSwitchInPage={(entry: never) => remoteStore.switchApiChannelInPage(entry)}
          onSwitchWithTicket={(entry: never) => remoteStore.switchChannelWithTicket(entry)}
          onClose={closeSheet}
        />
      )}

      {MenuComp && s.activeSheet === 'menu' && (
        <MenuComp
          open={true}
          channel={s.channel}
          permissionLevel={s.permissionLevel}
          runningTasksCount={s.runningTasksCount}
          appearance={s.appearance}
          colorTheme={s.colorTheme}
          drawerSpeed={s.drawerSpeed}
          soundAlert={s.soundAlert}
          vibrateAlert={s.vibrateAlert}
          enablePushNotifications={s.enablePushNotifications}
          enableAppBadge={s.enableAppBadge}
          pushSubscribed={s.pushSubscribed}
          pushBusy={s.pushBusy}
          onSetAppearance={(next: never) => remoteStore.setAppearance(next)}
          onSetColorTheme={(next: never) => remoteStore.setColorTheme(next)}
          onSetDrawerSpeed={(next: never) => remoteStore.setDrawerSpeed(next)}
          onSetLocale={(next: never) => {
            void remoteStore.setLocale(next);
          }}
          onToggleSound={() => remoteStore.toggleSoundAlert()}
          onToggleVibrate={() => remoteStore.toggleVibrateAlert()}
          onTogglePush={() => {
            void remoteStore.togglePushSubscription();
          }}
          onTestPush={() => {
            void remoteStore.sendTestPush();
          }}
          onOpenChannels={() => remoteStore.setActiveSheet('channels')}
          onOpenTasks={() => remoteStore.setActiveSheet('tasks')}
          onShowToast={(msg: string) => remoteStore.showToast(msg)}
          onLogout={() => remoteStore.logoutToken()}
          onClose={closeSheet}
        />
      )}

      {TasksComp && s.activeSheet === 'tasks' && (
        <TasksComp
          open={true}
          activeSessionId={s.activeSessionId || null}
          activeSessionTitle={activeSessionSummary?.title || null}
          activeProjectPath={activeProjectPath}
          activeProjectName={activeProject?.name || activeSessionSummary?.projectName || null}
          onRunningCountChange={(count: number) => remoteStore.setRunningTasksCount(count)}
          onShowToast={(msg: string) => remoteStore.showToast(msg)}
          onClose={closeSheet}
        />
      )}

      {NewProjectComp && s.activeSheet === 'newProject' && (
        <NewProjectComp
          open={true}
          permissionLevel={s.permissionLevel}
          groups={s.groups}
          defaultSessionPath={s.defaultSessionPath}
          latestJobEvent={s.latestJobEvent}
          onCreateLocalProject={(req: {
            name?: string;
            rootPath: string;
            groupId?: string | null;
            createDir?: boolean;
          }) => remoteStore.createLocalProject(req)}
          onRemoteCreated={(project: unknown) =>
            remoteStore.handleRemoteProjectCreated(project as never)
          }
          onShowToast={(msg: string) => remoteStore.showToast(msg)}
          onClose={closeSheet}
        />
      )}
    </>
  );
});

function AppInner() {
  const { t } = useI18n();
  const s = useRemoteSelector((st) => ({
    token: st.token,
    authError: st.authError,
    pinRequired: st.pinRequired,
    pinVerified: st.pinVerified,
    pinError: st.pinError,
    pinBusy: st.pinBusy,
    ready: st.ready,
    bootStatus: st.bootStatus,
    bootError: st.bootError,
    online: st.online,
    leftOpen: st.leftOpen,
    rightOpen: st.rightOpen,
    confirmPrompt: st.confirmPrompt,
    toast: st.toast,
    toastAction: st.toastAction,
    hasActiveSession: Boolean(st.activeSessionId),
    hasSessions: st.sessions.length > 0,
    enablePushNotifications: st.enablePushNotifications,
    pushSubscribed: st.pushSubscribed,
    pushBusy: st.pushBusy,
    quotaAlerts: st.quotaAlerts
  }));
  const [manualToken, setManualToken] = useState('');
  const [pinInput, setPinInput] = useState('');
  const [confirmCode, setConfirmCode] = useState('');
  const [pushDismissed, setPushDismissed] = useState(() => {
    try {
      return typeof window !== 'undefined' && window.sessionStorage?.getItem('ag_push_guide_dismissed') === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    setConfirmCode('');
  }, [s.confirmPrompt?.confirmId, Boolean(s.confirmPrompt)]);

  useEffect(() => {
    if (!s.confirmPrompt) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        s.confirmPrompt?.resolve('');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [s.confirmPrompt]);

  useEffect(() => {
    remoteStore.init();
  }, []);

  if (!s.token || s.authError) {
    return (
      <div className="ag-shell">
        <main className={styles.authWrap}>
          <form
            className={styles.authCard}
            onSubmit={(e) => {
              e.preventDefault();
              remoteStore.submitManualToken(manualToken);
            }}
          >
            <h1 className={styles.authTitle}>{t('app.title')}</h1>
            <div style={{ fontSize: 12.5, color: 'var(--ag-secondary)' }}>
              {s.authError || t('app.authPrompt')}
            </div>
            <input
              type="password"
              className="ag-input"
              aria-label={t('app.tokenPlaceholder')}
              placeholder={t('app.tokenPlaceholder')}
              value={manualToken}
              onInput={(e) => setManualToken((e.target as HTMLInputElement).value)}
            />
            <button
              type="submit"
              className="ag-pill-btn ag-pill-btn-primary"
              style={{ minHeight: 44 }}
            >
              {t('app.connect')}
            </button>
          </form>
        </main>
      </div>
    );
  }

  if (s.pinRequired && !s.pinVerified) {
    return (
      <div className="ag-shell">
        <main className={styles.authWrap}>
          <form
            className={styles.authCard}
            data-testid="pin-gate-card"
            onSubmit={(e) => {
              e.preventDefault();
              void remoteStore.verifyPin(pinInput).then((ok) => {
                if (ok) setPinInput('');
              });
            }}
          >
            <h1 className={styles.authTitle}>{t('pin.title')}</h1>
            <div style={{ fontSize: 12.5, color: 'var(--ag-secondary)' }}>
              {t('pin.prompt')}
            </div>
            <input
              type="password"
              inputMode="numeric"
              autoComplete="one-time-code"
              className="ag-input"
              data-testid="pin-input"
              aria-label={t('pin.placeholder')}
              placeholder={t('pin.placeholder')}
              value={pinInput}
              disabled={s.pinBusy}
              onInput={(e) => setPinInput((e.target as HTMLInputElement).value)}
            />
            {s.pinError && (
              <div
                role="alert"
                data-testid="pin-error"
                style={{ fontSize: 12.5, color: 'var(--ag-danger)' }}
              >
                {s.pinError}
              </div>
            )}
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="submit"
                className="ag-pill-btn ag-pill-btn-primary"
                style={{ flex: 1, minHeight: 44 }}
                disabled={s.pinBusy || !pinInput.trim()}
                data-testid="pin-submit-btn"
              >
                {s.pinBusy ? t('pin.unlocking') : t('pin.unlock')}
              </button>
              <button
                type="button"
                className="ag-pill-btn"
                style={{ minHeight: 44 }}
                data-testid="pin-switch-token-btn"
                onClick={() => {
                  setPinInput('');
                  remoteStore.logoutToken();
                }}
              >
                {t('pin.switchToken')}
              </button>
            </div>
          </form>
        </main>
      </div>
    );
  }

  return (
    <SwipeDrawerShell
      leftOpen={s.leftOpen}
      rightOpen={s.rightOpen}
      onSetLeft={(open) => remoteStore.setLeftOpen(open)}
      onSetRight={(open) => remoteStore.setRightOpen(open)}
      leftContent={<ConnectedLeftDrawer />}
      rightContent={<ConnectedRightDrawer />}
    >
      <div className={styles.topAnchor}>
        <ConnectedTopBar />
      </div>

      {!s.online && (
        <div className={styles.banner} role="status">
          {t('app.offlineBanner')}
        </div>
      )}

      <main className={styles.main}>
        {s.ready &&
          s.enablePushNotifications &&
          !s.pushSubscribed &&
          !pushDismissed &&
          isPushSupported() && (
          <div className={styles.pushGuideBanner} data-testid="push-onboarding-banner" role="region" aria-label={t('push.guideTitle')}>
            <span className={styles.pushGuideText}>{t('push.guideTitle')}</span>
            <div className={styles.pushGuideActions}>
              <button
                type="button"
                className={`ag-pill-btn ag-pill-btn-primary ${styles.pushGuideBtn}`}
                data-testid="push-onboarding-btn"
                disabled={s.pushBusy}
                onClick={() => void remoteStore.togglePushSubscription()}
              >
                {s.pushBusy ? t('push.guideEnabling') : t('push.guideEnable')}
              </button>
              <button
                type="button"
                className={styles.pushGuideDismiss}
                data-testid="push-onboarding-dismiss"
                aria-label={t('push.guideDismiss')}
                onClick={() => {
                  setPushDismissed(true);
                  try {
                    window.sessionStorage?.setItem('ag_push_guide_dismissed', '1');
                  } catch {}
                }}
              >
                ×
              </button>
            </div>
          </div>
        )}
        <ConnectedChangeStrip />
        {!s.ready && s.bootStatus === 'loading' && !s.hasSessions && (
          <div className={styles.bootSkeletonWrap} role="status" aria-live="polite" data-testid="remote-boot-loading">
            <div className={styles.bootStatusRow}>
              <span className={styles.bootSpinner} aria-hidden="true" />
              <span>{t('app.bootLoading')}</span>
            </div>
            <div className={styles.bootSkeletonCard}>
              <div className={styles.bootSkeletonLine} style={{ width: '42%' }} />
              <div className={styles.bootSkeletonLine} style={{ width: '88%' }} />
              <div className={styles.bootSkeletonLine} style={{ width: '68%' }} />
            </div>
            <div className={styles.bootSkeletonCard}>
              <div className={styles.bootSkeletonLine} style={{ width: '54%' }} />
              <div className={styles.bootSkeletonLine} style={{ width: '82%' }} />
            </div>
          </div>
        )}
        {s.ready && (s.bootStatus === 'error' || s.bootStatus === 'timeout') && !s.hasSessions && !s.hasActiveSession && (
          <div className={styles.bootErrorCard} role="alert" data-testid="remote-boot-error">
            <strong style={{ fontSize: 15 }}>
              {s.bootStatus === 'timeout' ? t('app.bootTimeout') : t('app.bootFailed')}
            </strong>
            {s.bootError && s.bootStatus !== 'timeout' && (
              <div style={{ fontSize: 12.5, color: 'var(--ag-secondary)' }}>{s.bootError}</div>
            )}
            <div className={styles.bootErrorActions}>
              <button
                type="button"
                className="ag-pill-btn ag-pill-btn-primary"
                style={{ minHeight: 44 }}
                data-testid="remote-boot-retry"
                onClick={() => void remoteStore.retryConnect()}
              >
                {t('app.retryLoad')}
              </button>
              <button
                type="button"
                className="ag-pill-btn"
                style={{ minHeight: 44 }}
                onClick={() => remoteStore.logoutToken()}
              >
                {t('app.connect')}
              </button>
            </div>
          </div>
        )}
        {s.ready && s.bootStatus === 'ready' && !s.hasActiveSession && !s.hasSessions && (
          <div className={styles.emptySessionBanner} data-testid="empty-sessions-cta">
            <span>{t('left.emptyChatState')}</span>
            <button
              type="button"
              className="ag-pill-btn ag-pill-btn-primary"
              style={{ minHeight: 44 }}
              onClick={() => remoteStore.setLeftOpen(true)}
            >
              {t('left.emptyChatNewBtn')}
            </button>
          </div>
        )}
        <ConnectedStreamStage />
        <ConnectedPendingFloatingCard />
        <ConnectedComposer />
      </main>

      <ConnectedSheets />
      <ConnectedHostApprovalSheet />

      {s.confirmPrompt && (
        <div
          className={styles.modalBackdrop}
          role="dialog"
          aria-modal="true"
          aria-labelledby="l2-confirm-title"
        >
          <form
            className={styles.modalCard}
            data-testid="l2-confirm-modal"
            onSubmit={(e) => {
              e.preventDefault();
              const clean = confirmCode.trim();
              if (/^\d{6}$/.test(clean)) {
                s.confirmPrompt?.resolve(clean);
              }
            }}
          >
            <strong id="l2-confirm-title" style={{ fontSize: 15 }}>{s.confirmPrompt.title}</strong>
            <div style={{ fontSize: 12.5, color: 'var(--ag-secondary)' }}>
              {s.confirmPrompt.hint}
            </div>
            {s.confirmPrompt.action && (
              <div style={{ fontSize: 11.5, color: 'var(--ag-muted)', fontFamily: 'var(--ag-font-mono)' }}>
                {s.confirmPrompt.action}
              </div>
            )}
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              className="ag-input"
              data-testid="l2-confirm-code-input"
              aria-label={t('store.l2ConfirmCodePlaceholder')}
              placeholder={t('store.l2ConfirmCodePlaceholder')}
              value={confirmCode}
              onInput={(e) => setConfirmCode((e.target as HTMLInputElement).value.replace(/\D+/g, '').slice(0, 6))}
              autoFocus
            />
            <div style={{ fontSize: 11.5, color: 'var(--ag-muted)' }}>
              {t('store.l2ConfirmHostWait')}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button
                type="button"
                className="ag-pill-btn"
                onClick={() => s.confirmPrompt?.resolve('')}
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                className="ag-pill-btn ag-pill-btn-primary"
                disabled={!/^\d{6}$/.test(confirmCode.trim())}
              >
                {t('common.confirm')}
              </button>
            </div>
          </form>
        </div>
      )}

      {s.toast && (
        <div
          className={`${styles.toast} ${s.toastAction ? styles.toastInteractive : ''}`}
          role="status"
          data-testid="app-toast"
        >
          <span className={styles.toastText}>{s.toast}</span>
          {s.toastAction && (
            <button
              type="button"
              className={styles.toastActionBtn}
              data-testid="app-toast-action"
              onClick={() => {
                const act = s.toastAction;
                remoteStore.dismissToast();
                act?.onAction();
              }}
            >
              {s.toastAction.label}
            </button>
          )}
        </div>
      )}
    </SwipeDrawerShell>
  );
}
