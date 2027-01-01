// TypeScript definitions for @agy-daddy/sdk (Plugin API v1)

export type TrustLevel = 'T0' | 'T1' | 'T2';
export type Realm = 'node' | 'page-main' | 'page-isolated' | 'remote-client';
export type AnchorName =
  | 'topbar.rightCluster'
  | 'composer.root'
  | 'composer.editor'
  | 'composer.sendButton'
  | 'chat.scrollViewport'
  | 'chat.messageList'
  | 'chat.thinkingTrigger'
  | 'chat.actionButtons'
  | 'sidebar.conversationRows'
  | 'sidebar.root'
  | 'fileViewer.header'
  | 'settings.dialog'
  | 'settings.nav'
  | 'settings.content'
  | 'settings.openTrigger';

export type Permission =
  | 'dom:read'
  | 'dom:write'
  | 'page:main-world'
  | 'rpc:read'
  | 'rpc:write'
  | 'bridge:route'
  | 'fs:plugin-data'
  | 'fs:brain-read'
  | 'fs:user-files'
  | `net:outbound:${string}`
  | 'net:listen'
  | 'process:spawn'
  | 'host:launch-args'
  | 'native:install'
  | 'ui:desktop-overlay'
  | 'notifications:channel'
  | 'git:read'
  | 'git:write'
  | 'github:read'
  | 'github:write'
  | 'agents:adapter'
  | 'approvals:request'
  | 'approvals:respond';

export interface LocalizedText {
  'zh-CN'?: string;
  en?: string;
  [locale: string]: string | undefined;
}

export interface SettingsField {
  key: string;
  type: 'boolean' | 'enum' | 'string' | 'number' | 'list';
  default?: unknown;
  min?: number;
  max?: number;
  options?: Array<string | { value: string; label: string | LocalizedText }>;
  label: string | LocalizedText;
  itemEditor?: Record<string, unknown>;
}

export interface SettingsAction {
  id: string;
  command: string;
  label: string | LocalizedText;
  args?: unknown[];
}

export interface SettingsSchema {
  title: string | LocalizedText;
  fields: SettingsField[];
  actions?: SettingsAction[];
}

export interface SettingsUpdateResult {
  ok: boolean;
  values: Record<string, unknown>;
  changedKeys: string[];
  rendererNotified?: number;
  errors?: string[];
}

export interface AgyPluginManifest {
  schemaVersion: 1;
  id: string;
  publisher: string;
  version: string;
  license?: string;
  displayName: string | LocalizedText;
  engines: { agyDaddy: string; antigravity?: string };
  main?: string;
  renderer?: string;
  remote?: string;
  world?: 'main' | 'isolated';
  dataVersion?: number;
  activationEvents?: string[];
  requires?: { anchors?: AnchorName[] };
  provides?: {
    services?: Record<string, string | { version: string; realm?: Realm }>;
    events?: string[];
    states?: string[];
    surfaces?: string[];
  };
  consumes?: Record<string, { version: string; optional?: boolean }>;
  permissions?: Permission[];
  contributes?: {
    'topbar.units'?: Array<{ id: string; order?: number }>;
    'topbar.popovers'?: Array<{ id: string; anchorId: string }>;
    'rightSidebar.entries'?: RightSidebarEntryContribution[];
    'settingsPage.injections'?: SettingsPageInjectionContribution[];
    'tray.menu'?: TrayMenuItemInput[];
    'desktop.overlay'?: { id: string; defaultWidth?: number; defaultHeight?: number };
    settings?: { schema: string };
    'remote.panels'?: Array<{ id: string; service: string; title?: string }>;
    'notifications.channels'?: Array<{ id: string; displayName?: string | LocalizedText }>;
    commands?: Array<{ id: string; title: string | LocalizedText }>;
    'chat.search'?: Array<{ id: string; title?: string | LocalizedText }>;
    locales?: string;
    native?: { mcp?: string; rules?: string[]; skills?: string[]; hooks?: string };
  };
}

export interface RightSidebarEntryContribution {
  id: string;
  label?: string | LocalizedText;
  title?: string | LocalizedText;
  order?: number;
}

export type RightSidebarEntryTone = '' | 'accent' | 'warn' | 'danger';

export interface RightSidebarClickContext {
  id: string;
  fullId: string;
  pluginId: string;
  open: boolean;
  toggle(force?: boolean): boolean | Promise<{ ok: boolean; open: boolean }>;
  update(patch: RightSidebarEntryPatch): { ok: boolean; error?: string } | Promise<{ ok: boolean; error?: string }>;
}

export interface RightSidebarRenderContext {
  id: string;
  fullId: string;
  pluginId: string;
  close(): boolean | Promise<{ ok: boolean; open: boolean }>;
  update(patch: RightSidebarEntryPatch): { ok: boolean; error?: string } | Promise<{ ok: boolean; error?: string }>;
}

export interface RightSidebarEntryInput {
  id: string;
  label: string | LocalizedText;
  iconSvg?: string;
  icon?: string;
  title?: string | LocalizedText;
  badge?: string | number | null;
  tone?: RightSidebarEntryTone | null;
  accentColor?: string | null;
  order?: number;
  panelTitle?: string | LocalizedText;
  panelWidth?: number;
  command?: string;
  args?: unknown[];
  onClick?: (ctx: RightSidebarClickContext) => unknown;
  render?: (panelBodyEl: HTMLElement, ctx: RightSidebarRenderContext) => (() => void) | void;
  onToggle?: (open: boolean) => void;
}

export interface RightSidebarEntryPatch {
  label?: string | LocalizedText;
  iconSvg?: string | null;
  icon?: string | null;
  title?: string | LocalizedText | null;
  badge?: string | number | null;
  tone?: RightSidebarEntryTone | null;
  accentColor?: string | null;
  order?: number;
  panelTitle?: string | LocalizedText | null;
  panelWidth?: number | null;
  command?: string | null;
  args?: unknown[] | null;
  onClick?: ((ctx: RightSidebarClickContext) => unknown) | null;
  render?: ((panelBodyEl: HTMLElement, ctx: RightSidebarRenderContext) => (() => void) | void) | null;
  onToggle?: ((open: boolean) => void) | null;
}

export interface RightSidebarEntryHandle {
  id: string;
  fullId: string;
  update(patch: RightSidebarEntryPatch): { ok: boolean; error?: string } | Promise<{ ok: boolean; error?: string }>;
  toggle(force?: boolean): boolean | Promise<{ ok: boolean; open: boolean }>;
  dispose(): boolean | Promise<boolean>;
}

export interface RightSidebarEntrySnapshot {
  id: string;
  fullId: string;
  pluginId: string;
  label: string;
  title: string;
  badge: string | null;
  tone: string;
  order: number;
  active: boolean;
  hasPanel: boolean;
}

export type SettingsPagePreset =
  | 'any'
  | 'project'
  | 'general'
  | 'account'
  | 'models'
  | 'agent'
  | 'browser'
  | 'shortcuts';

export type SettingsPagePlacement =
  | 'top'
  | 'bottom'
  | 'afterHeader'
  | 'beforeAnchor'
  | 'afterAnchor';

export type SettingsPageButtonVariant = 'primary' | 'secondary' | 'ghost';
export type SettingsPageTone = '' | 'accent' | 'warn' | 'danger';
export type SettingsPageKind = 'auto' | 'card' | 'button' | 'custom';

export interface SettingsPageInjectionContribution {
  id: string;
  page?: SettingsPagePreset | string;
  title?: string | LocalizedText;
  order?: number;
}

export interface SettingsPageTarget {
  page?: SettingsPagePreset | string;
  selector?: string;
  textMatch?: string | string[];
  navMatch?: string | string[];
  placement?: SettingsPagePlacement;
}

export interface SettingsPageInfo {
  section: string;
  title: string;
  subtitle: string;
  activeNav: string;
  projectName: string;
  projectFolders: string[];
}

export interface SettingsPageClickContext {
  id: string;
  fullId: string;
  pluginId: string;
  buttonId: string;
  page: SettingsPageInfo;
  closeSettings(): Promise<{ ok: boolean; closed: boolean; method?: string }>;
  update(patch: SettingsPageInjectionPatch): { ok: boolean; error?: string } | Promise<{ ok: boolean; error?: string }>;
}

export interface SettingsPageRenderContext {
  id: string;
  fullId: string;
  pluginId: string;
  page: SettingsPageInfo;
  closeSettings(): Promise<{ ok: boolean; closed: boolean; method?: string }>;
  update(patch: SettingsPageInjectionPatch): { ok: boolean; error?: string } | Promise<{ ok: boolean; error?: string }>;
}

export interface SettingsPageButtonInput {
  id: string;
  label: string | LocalizedText;
  title?: string | LocalizedText;
  iconSvg?: string;
  icon?: string;
  variant?: SettingsPageButtonVariant;
  tone?: SettingsPageTone | null;
  disabled?: boolean;
  command?: string;
  args?: unknown[];
  onClick?: (ctx: SettingsPageClickContext) => unknown;
}

export interface SettingsPageInjectionInput {
  id: string;
  target?: SettingsPageTarget;
  kind?: SettingsPageKind;
  order?: number;
  title?: string | LocalizedText;
  description?: string | LocalizedText;
  content?: string | LocalizedText;
  badge?: string | number | null;
  iconSvg?: string;
  icon?: string;
  tone?: SettingsPageTone | null;
  accentColor?: string | null;
  buttons?: SettingsPageButtonInput[];
  button?: SettingsPageButtonInput | null;
  label?: string | LocalizedText;
  command?: string;
  args?: unknown[];
  onClick?: (ctx: SettingsPageClickContext) => unknown;
  render?: (slotEl: HTMLElement, ctx: SettingsPageRenderContext) => (() => void) | void;
  onMount?: (page: SettingsPageInfo) => void;
  onUnmount?: () => void;
}

export interface SettingsPageInjectionPatch {
  target?: SettingsPageTarget;
  kind?: SettingsPageKind;
  order?: number;
  title?: string | LocalizedText | null;
  description?: string | LocalizedText | null;
  content?: string | LocalizedText | null;
  badge?: string | number | null;
  iconSvg?: string | null;
  icon?: string | null;
  tone?: SettingsPageTone | null;
  accentColor?: string | null;
  buttons?: SettingsPageButtonInput[] | null;
  button?: SettingsPageButtonInput | null;
  label?: string | LocalizedText | null;
  command?: string | null;
  args?: unknown[] | null;
  onClick?: ((ctx: SettingsPageClickContext) => unknown) | null;
  render?: ((slotEl: HTMLElement, ctx: SettingsPageRenderContext) => (() => void) | void) | null;
  onMount?: ((page: SettingsPageInfo) => void) | null;
  onUnmount?: (() => void) | null;
}

export interface SettingsPageInjectionHandle {
  id: string;
  fullId: string;
  update(patch: SettingsPageInjectionPatch): { ok: boolean; error?: string } | Promise<{ ok: boolean; error?: string }>;
  dispose(): boolean | Promise<boolean>;
}

export interface SettingsPageInjectionSnapshot {
  id: string;
  fullId: string;
  pluginId: string;
  kind: string;
  page: string;
  placement: string;
  title: string;
  description: string;
  buttonCount: number;
  hasRender: boolean;
  mounted: boolean;
  order: number;
}

export type TrayMenuItemPosition = 'top' | 'plugins' | 'bottom' | { before: string } | { after: string };

export interface TrayMenuClickContext {
  id: string;
  fullId: string;
  pluginId: string;
  checked: boolean;
  update(patch: Partial<TrayMenuItemInput>): boolean | Promise<boolean>;
}

export interface TrayMenuItemInput {
  id: string;
  label?: string;
  type?: 'normal' | 'checkbox' | 'separator' | 'submenu';
  icon?: string;
  tooltip?: string;
  enabled?: boolean;
  checked?: boolean;
  visible?: boolean;
  order?: number;
  weight?: number;
  position?: TrayMenuItemPosition;
  command?: string;
  args?: unknown[];
  onClick?: (ctx: TrayMenuClickContext) => unknown | Promise<unknown>;
  submenu?: TrayMenuItemInput[];
}

export interface TrayMenuItemHandle {
  id: string;
  fullId: string;
  update(patch: Partial<TrayMenuItemInput>): boolean | Promise<boolean>;
  dispose(): boolean | Promise<boolean>;
}

export interface TrayMenuSnapshotItem {
  id: string;
  fullId: string;
  pluginId: string;
  type: 'normal' | 'checkbox' | 'separator' | 'submenu';
  label: string;
  enabled: boolean;
  order: number;
  position: TrayMenuItemPosition;
  faulted: boolean;
}

export interface OverlaySupportInfo {
  supported: boolean;
  platform: string;
  backend: 'macos-appkit' | 'win32-wpf' | 'linux-gtk3' | 'memory' | 'none';
  reason?: string;
}

export interface OverlaySceneLayer {
  id: string;
  kind: 'path' | 'circle' | 'rect' | 'ellipse' | 'sprite';
  d?: string;
  cx?: number;
  cy?: number;
  r?: number;
  rx?: number;
  ry?: number;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  cornerRadius?: number;
  spritePath?: string;
  frameRects?: Array<{ x: number; y: number; w: number; h: number }>;
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  opacity?: number;
  pivotX?: number;
  pivotY?: number;
  motion?: {
    bobAmpY?: number;
    bobFreqHz?: number;
    swayAmpX?: number;
    swayFreqHz?: number;
    rotAmpDeg?: number;
    rotFreqHz?: number;
    phaseRad?: number;
    blinkIntervalMs?: number;
    states?: string[];
  };
}

export interface OverlaySceneSpec {
  sceneId: string;
  viewBox: { width: number; height: number };
  fps?: { active?: number; idle?: number; sleep?: number };
  hitBox: { x: number; y: number; width: number; height: number };
  layers: OverlaySceneLayer[];
  particles?: {
    preset: 'none' | 'bubbles' | 'sparks' | 'pixels' | 'stars' | 'matrix' | 'exhaust';
    color: string;
  };
}

export interface OverlayBubbleSpec {
  id: string;
  kind: 'approval' | 'reply' | 'error' | 'info';
  title: string;
  subtitle?: string;
  badge?: string;
  accentHex?: string;
  dismissible?: boolean;
  important?: boolean;
  index?: number;
  total?: number;
}

export interface OverlayRuntimeState {
  animState: 'sleeping' | 'idle' | 'thinking' | 'walking' | 'trotting' | 'sprinting' | 'approval' | 'error';
  speedFactor: number;
  tps?: number | null;
  roam: {
    enabled: boolean;
    mode: 'none' | 'bottom-edge' | 'screen-edges' | 'free-workarea';
    baseSpeedPxPerSec: number;
  };
  scale?: number;
  flipX?: boolean;
  statusPill?: { text: string; tone: 'neutral' | 'active' | 'warn' | 'danger' } | null;
  footer?: { primary: string; secondary?: string; tone?: 'neutral' | 'active' | 'warn' | 'danger' } | null;
  bubble?: OverlayBubbleSpec | null;
  contextMenu?: TrayMenuItemInput[];
}

export interface OverlayInteractionEvent {
  type: 'pet-click' | 'pet-double-click' | 'bubble-click' | 'bubble-dismiss' | 'bubble-prev' | 'bubble-next' | 'menu-click' | 'position-changed';
  windowId: string;
  bubbleId?: string;
  itemId?: string;
  bounds?: { x: number; y: number; width: number; height: number; screenIndex?: number };
}

export interface OverlayWindowHandle {
  id: string;
  fullId: string;
  setScene(scene: OverlaySceneSpec): Promise<boolean>;
  updateState(patch: Partial<OverlayRuntimeState>): Promise<boolean>;
  setBounds(bounds: { x?: number; y?: number; width?: number; height?: number; anchor?: 'bottom-right' | 'bottom-left' }): Promise<boolean>;
  setVisible(visible: boolean): Promise<boolean>;
  onInteraction(handler: (event: OverlayInteractionEvent) => void): () => void;
  dispose(): Promise<boolean>;
}

export interface ServiceCallResult<T = unknown> {
  ok: boolean;
  value: T;
  unavailable?: boolean;
  error?: string;
}

export type NotificationEventType =
  | 'turn_completed'
  | 'waiting_approval'
  | 'waiting_user_reply'
  | 'error'
  | 'test';

export interface TaskNotificationEvent {
  id: string;
  type: NotificationEventType;
  sessionId: string;
  title: string;
  timestamp: string;
  summary?: string;
  meta?: Record<string, unknown>;
}

export interface NotificationChannelFieldSchema {
  key: string;
  type: 'string' | 'number' | 'boolean' | 'enum' | 'textarea';
  label: string;
  secret?: boolean;
  required?: boolean;
  default?: unknown;
  placeholder?: string;
  description?: string;
  min?: number;
  max?: number;
  options?: Array<string | { value: string; label: string }>;
}

export interface NotificationChannelConfigSchema {
  fields: NotificationChannelFieldSchema[];
}

export interface NotificationSendContext {
  channelId: string;
  localId: string;
  pluginId: string;
  config: Record<string, unknown>;
  isTest: boolean;
}

export interface NotificationSendResult {
  ok: boolean;
  statusCode?: number;
  error?: string;
}

export interface NotificationChannelDefinition {
  id: string;
  displayName?: string;
  description?: string;
  configSchema: NotificationChannelConfigSchema;
  send(event: TaskNotificationEvent, ctx: NotificationSendContext): Promise<NotificationSendResult | boolean | void> | NotificationSendResult | boolean | void;
  test?(event: TaskNotificationEvent, ctx: NotificationSendContext): Promise<NotificationSendResult | boolean | void> | NotificationSendResult | boolean | void;
}

export interface NotificationChannelHandle {
  id: string;
  fullId: string;
  dispose(): boolean | Promise<boolean>;
}

export interface NotificationChannelSummary {
  id: string;
  localId: string;
  pluginId: string;
  builtIn: boolean;
  displayName: string;
  description: string;
  configSchema: NotificationChannelConfigSchema;
}

export interface NotificationChannelConfigSnapshot {
  enabled: boolean;
  subscribedEvents: NotificationEventType[] | null;
  config: Record<string, unknown>;
}

export type RedactionCategory = 'secret' | 'pii' | 'custom';
export type RedactionConfidence = 'high' | 'medium' | 'low';
export type RedactionMode = 'placeholder' | 'typed' | 'partial' | 'mask' | 'hash';

export interface RedactionRule {
  id: string;
  type?: string;
  category?: RedactionCategory;
  confidence?: RedactionConfidence;
  score?: number;
  description?: string;
  pattern: RegExp | string;
  flags?: string;
  redactGroup?: number;
  placeholder?: string;
  overrideBuiltins?: boolean;
  requiresSubstring?: string;
  validator?: (matchedText: string, match: RegExpExecArray, fullText: string) => boolean;
}

export interface RedactionRuleSummary {
  id: string;
  type: string;
  category: RedactionCategory;
  confidence: RedactionConfidence;
  score: number;
  description: string;
  source: string;
}

export interface RedactionMatch {
  ruleId: string;
  type: string;
  category: RedactionCategory;
  start: number;
  end: number;
  length: number;
  confidence: RedactionConfidence;
  score: number;
  matchPreview: string;
}

export interface RedactOptions {
  includePii?: boolean;
  pii?: boolean;
  categories?: RedactionCategory[];
  rules?: RedactionRule[];
  replaceBuiltins?: boolean;
  disabledRules?: string[];
  extraSecrets?: string[];
  minExtraSecretLength?: number;
  mode?: RedactionMode;
  placeholder?: string;
  replacement?: string | ((rule: RedactionRuleSummary, rawMatch: string) => string);
  sensitiveKeyPattern?: RegExp;
}

export interface RedactorApi {
  detect(text: string, options?: RedactOptions): RedactionMatch[];
  redact(text: string, options?: RedactOptions): string;
  redactObject<T = unknown>(value: T, options?: RedactOptions): T;
  registerRule(rule: RedactionRule): () => void;
  unregisterRule(ruleId: string): boolean;
  listRules(options?: RedactOptions): RedactionRuleSummary[];
  create(options?: RedactOptions): RedactorApi;
}

export interface CapabilityAuditEntry {
  id: string;
  timestamp: string;
  pluginId: string;
  trustLevel: TrustLevel | 'host' | string;
  capability: string;
  category: 'net' | 'fs' | 'process' | 'rpc' | 'host' | 'notifications' | 'git' | 'github' | 'approvals' | 'ui' | 'other';
  action: string;
  target: string;
  outcome: 'allowed' | 'denied' | 'failed';
  statusCode: number | null;
  durationMs: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  detail?: Record<string, unknown>;
  redacted: boolean;
}

export interface CapabilityAuditQuery {
  pluginId?: string;
  capability?: string;
  category?: string;
  outcome?: 'allowed' | 'denied' | 'failed';
  action?: string;
  since?: string;
  until?: string;
  limit?: number;
  offset?: number;
}

export interface CapabilityAuditStats {
  ok: boolean;
  logPath: string;
  maxFileBytes: number;
  maxFiles: number;
  fileCount: number;
  totalBytes: number;
  totalEntries: number;
  countsByOutcome: Record<string, number>;
  countsByCategory: Record<string, number>;
  countsByPlugin: Record<string, number>;
}

export interface AgyHostApi {
  pluginId: string;
  manifest: AgyPluginManifest;
  permissions: Set<string>;
  storage: {
    readJson<T = unknown>(fileName: string, fallback?: T): { ok: boolean; exists: boolean; corrupted?: boolean; data: T };
    writeJson(fileName: string, data: unknown): { ok: boolean; error?: string };
  };
  bridge: {
    registerRoute(subPath: string, handler: (body: unknown, meta?: unknown) => Promise<unknown> | unknown): Promise<() => void>;
  };
  rpc: {
    capabilities: {
      nativeForkRpc: boolean;
      nativeWorktreeRpc: boolean;
      nativeSideChatRpc: boolean;
    };
    getCapabilities(): {
      nativeForkRpc: boolean;
      nativeWorktreeRpc: boolean;
      nativeSideChatRpc: boolean;
    };
    getOrigin(): Promise<string>;
    call<T = unknown>(method: string, body?: unknown, opts?: { timeoutMs?: number; retryOnTimeout?: boolean }): Promise<T>;
  };
  services: {
    provide(name: string, methods: Record<string, (...args: unknown[]) => unknown>, opts?: { version?: string; realm?: Realm }): () => void;
    call<T = unknown>(name: string, method: string, args?: unknown[], opts?: { optional?: boolean; timeoutMs?: number }): Promise<ServiceCallResult<T>>;
    get<T = Record<string, (...args: unknown[]) => Promise<unknown>>>(name: string, opts?: { optional?: boolean }): T;
  };
  events: {
    emit(topic: string, payload?: unknown): void;
    on(topic: string, handler: (payload: unknown) => void): () => void;
  };
  state: {
    set(key: string, value: unknown): { version: number; value: unknown };
    get(key: string): { version: number; value: unknown } | null;
    subscribe(key: string, handler: (value: unknown, meta: { version: number; replay?: boolean }) => void): () => void;
  };
  hooks: {
    register(name: 'hostLaunchArgs' | 'hostLaunchEnv' | string, handler: (ctx?: unknown) => unknown): () => void;
  };
  net: {
    fetch(url: string, init?: RequestInit): Promise<Response>;
  };
  settings: {
    get(): Record<string, unknown>;
    update(patch: Record<string, unknown>): Promise<SettingsUpdateResult>;
    save?(values: Record<string, unknown>, schema?: SettingsSchema | null): { ok: boolean; error?: string } | Promise<SettingsUpdateResult>;
    onChange(handler: (values: Record<string, unknown>, changedKeys: string[]) => void): () => void;
  };
  commands: {
    register(commandId: string, handler: (...args: unknown[]) => unknown): (() => void) | Promise<() => void>;
    execute<T = unknown>(commandId: string, args?: unknown[]): Promise<T>;
  };
  tray: {
    registerMenuItem(def: TrayMenuItemInput): TrayMenuItemHandle | Promise<TrayMenuItemHandle>;
    updateMenuItem(itemId: string, patch: Partial<TrayMenuItemInput>): boolean | Promise<boolean>;
    unregisterMenuItem(itemId: string): boolean | Promise<boolean>;
    listMenuItems(): TrayMenuSnapshotItem[] | Promise<TrayMenuSnapshotItem[]>;
  };
  overlay: {
    isSupported(): Promise<OverlaySupportInfo>;
    createWindow(def: {
      id: string;
      bounds?: { x?: number; y?: number; width?: number; height?: number; anchor?: 'bottom-right' | 'bottom-left' };
      visible?: boolean;
    }): Promise<OverlayWindowHandle>;
    listWindows(): Array<{ id: string; fullId: string; visible: boolean; bounds: { x: number; y: number; width: number; height: number } }> | Promise<Array<{ id: string; fullId: string; visible: boolean; bounds: { x: number; y: number; width: number; height: number } }>>;
    disposeAll(): Promise<boolean>;
  };
  notifications: {
    registerChannel(def: NotificationChannelDefinition): NotificationChannelHandle | Promise<NotificationChannelHandle>;
    unregisterChannel(localId: string): boolean | Promise<boolean>;
    listChannels(): NotificationChannelSummary[] | Promise<NotificationChannelSummary[]>;
    getChannelConfig(localId: string): NotificationChannelConfigSnapshot | Promise<NotificationChannelConfigSnapshot>;
    onChannelConfigChange(
      localId: string,
      handler: (snapshot: NotificationChannelConfigSnapshot) => void
    ): (() => void) | Promise<() => void>;
  };
  redactor: RedactorApi;
  git: GitHostApi;
  github: GitHubHostApi;
  agents: ExternalAgentsHostApi;
  approvals: ApprovalsHostApi;
  workspace: WorkspaceHostApi;
}

export type WorktreeExposureMode = 'all' | 'whitelist' | 'blacklist';
export type WorktreeSessionStatus = 'running' | 'needs_approval' | 'done' | 'error' | 'idle';
export type WorktreeSessionAgentSource = 'antigravity' | 'external' | 'none';

export interface WorktreeExposureConfig {
  enabled: boolean;
  mode: WorktreeExposureMode;
  includePaths: string[];
  excludePaths: string[];
}

export type WorktreeOrigin = 'native' | 'agy-daddy' | 'external';

export interface ForkedFromMetadata {
  conversationId: string;
  stepIndex: number | null;
  stepType: string | null;
}

export interface WorktreeSessionRecord {
  id: string;
  repoRoot: string;
  worktreePath: string;
  branch: string;
  isMainWorktree: boolean;
  origin?: WorktreeOrigin;
  sessionId: string | null;
  agentSource: WorktreeSessionAgentSource;
  adapterId?: string;
  forkedFrom?: ForkedFromMetadata | null;
  status: WorktreeSessionStatus;
  pendingApprovalIds: string[];
  recoveryPointId?: string;
  updatedAt: string;
}

export interface WorktreeSessionsSnapshot {
  exposure: WorktreeExposureConfig;
  items: WorktreeSessionRecord[];
  count: number;
  updatedAt: string;
}

export interface WorkspaceHostApi {
  listWorktreeSessions(filters?: {
    refresh?: boolean;
    repoRoot?: string;
    worktreePath?: string;
    status?: WorktreeSessionStatus;
  }): Promise<WorktreeSessionsSnapshot>;
  getWorktreeExposureConfig(): WorktreeExposureConfig | Promise<WorktreeExposureConfig>;
  setWorktreeExposureConfig(config: Partial<WorktreeExposureConfig>): Promise<WorktreeExposureConfig>;
}

export type ApprovalRiskLevel = 'low' | 'medium' | 'high' | 'critical';
export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'expired' | 'cancelled';
export type ApprovalDecision = 'approved' | 'rejected';

export interface ApprovalRequestInput {
  actionType: string;
  riskLevel?: ApprovalRiskLevel;
  title?: string;
  summary?: string;
  payload?: Record<string, unknown>;
  worktreePath?: string | null;
  sessionId?: string | null;
  ttlMs?: number;
}

export interface ApprovalResolution {
  decision: 'approved' | 'rejected' | 'expired' | 'cancelled';
  actor: string;
  channel: string;
  reason?: string;
}

export interface ApprovalRecord {
  approvalId: string;
  actionType: string;
  riskLevel: ApprovalRiskLevel;
  title: string;
  summary: string;
  payload: Record<string, unknown>;
  requesterPluginId: string;
  worktreePath: string | null;
  sessionId: string | null;
  status: ApprovalStatus;
  createdAt: string;
  expiresAt: string;
  resolvedAt: string | null;
  resolution: ApprovalResolution | null;
}

export interface ApprovalResolveInput {
  decision: ApprovalDecision;
  actor?: string;
  channel?: string;
  reason?: string;
}

export interface ApprovalCancelInput {
  actor?: string;
  channel?: string;
  reason?: string;
}

export interface ApprovalListFilters {
  status?: ApprovalStatus;
  actionType?: string;
  requesterPluginId?: string;
  sessionId?: string;
  worktreePath?: string;
  limit?: number;
}

export interface ApprovalsHostApi {
  request(input: ApprovalRequestInput): ApprovalRecord | Promise<ApprovalRecord>;
  waitForDecision(approvalId: string, options?: { signal?: AbortSignal }): Promise<ApprovalRecord>;
  requestAndWait(input: ApprovalRequestInput, options?: { signal?: AbortSignal }): Promise<ApprovalRecord>;
  resolve(approvalId: string, input: ApprovalResolveInput): ApprovalRecord | Promise<ApprovalRecord>;
  cancel(approvalId: string, input?: ApprovalCancelInput): ApprovalRecord | Promise<ApprovalRecord>;
  get(approvalId: string): ApprovalRecord | null | Promise<ApprovalRecord | null>;
  list(filters?: ApprovalListFilters): ApprovalRecord[] | Promise<ApprovalRecord[]>;
}

export interface ExternalAgentAdapterCapabilities {
  streaming?: boolean;
  cancel?: boolean;
  contextHandoff?: boolean;
}

export interface ExternalAgentContextItem {
  id: string;
  role?: 'user' | 'assistant' | 'system';
  label?: string;
  text: string;
}

export interface ExternalAgentSessionEvent {
  seq?: number;
  type: 'text' | 'thinking' | 'tool' | 'status' | 'error';
  text?: string;
  status?: string;
  code?: string;
  meta?: Record<string, unknown>;
  timestamp?: string;
}

export interface ExternalAgentSpawnOptions {
  cwd?: string;
  env?: Record<string, string>;
  stdin?: string;
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
  onExit?: (info: { code: number | null; signal: string | null }) => void;
}

export interface ExternalAgentProcessHandle {
  pid: number | null;
  write(data: string): boolean | Promise<boolean>;
  endStdin(): boolean | Promise<boolean>;
  kill(signal?: string): boolean | Promise<boolean>;
  wait(): Promise<{ code: number | null; signal: string | null }>;
}

export interface ExternalAgentHandoffEnvelope {
  handoffVersion: 1;
  runId: string;
  taskGoal: string;
  selectedContext: ExternalAgentContextItem[];
  repoRoot: string;
  worktreePath: string;
  branch: string | null;
  baseSha: string | null;
  constraints: string[];
  expectedDeliverable: string;
  deltaFromSha?: string;
}

export interface ExternalAgentHandoffResult {
  runId: string;
  sessionId: string;
  adapterId: string;
  status: 'completed' | 'blocked' | 'partial';
  summary: string;
  verification: string[];
  remainingRisks: string[];
  followUpSuggestions: string[];
  changedFiles: string[];
  diffStat: { filesChanged: number; additions: number; deletions: number; summary: string };
  worktreePath: string;
  branch: string | null;
  baseSha: string | null;
  headSha: string | null;
  recoveryPointId: string | null;
  providerSessionId?: string;
  artifacts: Array<string | { path?: string; kind?: string; title?: string; summary?: string }>;
  fallbackUsed?: boolean;
  usedNudge?: boolean;
  createdAt: string;
}

export interface ExternalAgentAcpRunSpec {
  command: string;
  args?: string[];
  cwd?: string;
  env?: Record<string, string>;
  mode?: string;
  configOptions?: Record<string, unknown> | Array<{ configId: string; value: unknown }>;
  prompt?: string;
  providerSessionId?: string;
  requestTimeoutMs?: number;
  turnTimeoutMs?: number;
  approvalTimeoutMs?: number;
  skipNudge?: boolean;
}

export interface ExternalAgentSessionContext {
  sessionId: string;
  adapterId: string;
  cwd: string;
  config: Record<string, unknown>;
  signal: { aborted: boolean };
  emit(event: ExternalAgentSessionEvent): void;
  spawn(command: string, args?: string[], options?: ExternalAgentSpawnOptions): Promise<ExternalAgentProcessHandle> | ExternalAgentProcessHandle;
  runAcp?(spec: ExternalAgentAcpRunSpec, turnOverrides?: Record<string, unknown>): Promise<{
    ok: boolean;
    providerSessionId: string | null;
    handoffReport: Record<string, unknown> | null;
    usedNudge: boolean;
    fallbackUsed: boolean;
    lastAssistantText: string;
    error?: string;
  }>;
}

export interface ExternalAgentRuntimeCheck {
  command: string;
  configBinPathKey?: string;
}

export interface ExternalAgentInstallGuide {
  title?: string | LocalizedText;
  summary?: string | LocalizedText;
  command?: string;
  steps?: string[] | Record<string, string[]>;
  docsUrl?: string;
}

export interface ExternalAgentAvailability {
  checked: boolean;
  available: boolean;
  command: string;
  resolvedPath: string | null;
  source?: string | null;
  reason?: string | null;
  version?: string | null;
  configBinPathKey?: string;
  configuredBinPath?: string;
}

export interface ExternalAgentRuntimeProbeOptions {
  command?: string;
  binPath?: string;
  cwd?: string;
  includeVersion?: boolean;
}

export interface ExternalAgentRuntimeProbeResult {
  ok: boolean;
  found: boolean;
  available: boolean;
  command: string;
  path: string;
  resolvedPath: string | null;
  source?: string | null;
  reason?: string | null;
  version?: string | null;
}

export interface ExternalAgentBrowseOptions {
  prompt?: string;
  defaultLocation?: string;
}

export interface ExternalAgentBrowseResult {
  ok: boolean;
  cancelled?: boolean;
  path: string;
  error?: string;
}

export interface ExternalAgentAdapterDefinition {
  id: string;
  displayName?: string | LocalizedText;
  description?: string | LocalizedText;
  capabilities?: ExternalAgentAdapterCapabilities;
  defaultTimeoutMs?: number;
  runtimeCheck?: ExternalAgentRuntimeCheck;
  installGuide?: ExternalAgentInstallGuide;
  startSession?(ctx: ExternalAgentSessionContext, params?: { title?: string; contextItems?: ExternalAgentContextItem[] }): Promise<unknown> | unknown;
  sendMessage(
    ctx: ExternalAgentSessionContext,
    input: { prompt: string; contextItems?: ExternalAgentContextItem[]; fullPrompt?: string }
  ): Promise<{ ok?: boolean; outputText?: string; error?: string } | void> | { ok?: boolean; outputText?: string; error?: string } | void;
  cancelSession?(ctx: ExternalAgentSessionContext): Promise<void> | void;
  stopSession?(ctx: ExternalAgentSessionContext): Promise<void> | void;
}

export interface ExternalAgentAdapterHandle {
  id: string;
  fullId: string;
  dispose(): boolean | Promise<boolean>;
}

export interface ExternalAgentAdapterSummary {
  id: string;
  fullId: string;
  pluginId: string;
  displayName: string | LocalizedText;
  description: string | LocalizedText;
  capabilities: ExternalAgentAdapterCapabilities;
  defaultTimeoutMs: number;
  availability?: ExternalAgentAvailability;
  installGuide?: ExternalAgentInstallGuide | null;
}

export interface ExternalAgentsHostApi {
  registerAdapter(def: ExternalAgentAdapterDefinition): ExternalAgentAdapterHandle | Promise<ExternalAgentAdapterHandle>;
  unregisterAdapter(localId: string): boolean | Promise<boolean>;
  listAdapters(): ExternalAgentAdapterSummary[] | Promise<ExternalAgentAdapterSummary[]>;
  probeRuntime(options?: ExternalAgentRuntimeProbeOptions): Promise<ExternalAgentRuntimeProbeResult>;
  browseExecutable(options?: ExternalAgentBrowseOptions): Promise<ExternalAgentBrowseResult>;
  startSession(params: Record<string, unknown>): Promise<Record<string, unknown>>;
  sendMessage(params: Record<string, unknown>): Promise<Record<string, unknown>>;
  getSession(sessionId: string, options?: { sinceSeq?: number }): Promise<Record<string, unknown>> | Record<string, unknown>;
  listSessions(): Promise<Array<Record<string, unknown>>> | Array<Record<string, unknown>>;
  cancelSession(sessionId: string): Promise<Record<string, unknown>>;
  stopSession(sessionId: string): Promise<Record<string, unknown>>;
  grantSessionPermission(sessionId: string, grant: { allowMainWorkspace?: boolean; bypassPermissions?: boolean; reason?: string }, actor?: { actor?: string }): Promise<Record<string, unknown>> | Record<string, unknown>;
  getSessionHandoff(sessionId: string): Promise<ExternalAgentHandoffResult | null> | ExternalAgentHandoffResult | null;
  getHandoffHistory(filters?: { sessionId?: string; worktreePath?: string; limit?: number }): Promise<ExternalAgentHandoffResult[]> | ExternalAgentHandoffResult[];
  listWslDistros(options?: { timeoutMs?: number }): Promise<{ ok: boolean; distros: string[]; reason?: string }> | { ok: boolean; distros: string[]; reason?: string };
}

export interface GitDiffLine {
  type: 'ctx' | 'add' | 'del' | 'meta';
  oldLine: number | null;
  newLine: number | null;
  content: string;
}

export interface GitDiffHunk {
  id: string;
  index: number;
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: GitDiffLine[];
  patch: string;
}

export interface GitFileDiff {
  diffHeader: string[];
  oldPath: string;
  newPath: string;
  isNew: boolean;
  isDeleted: boolean;
  isBinary: boolean;
  hunks: GitDiffHunk[];
}

export interface GitRecoveryPointSummary {
  id: string;
  createdAt: string;
  restoredAt: string | null;
  relPath: string;
  mode: 'file' | 'hunk';
  kind: 'patch' | 'untracked';
  scope: 'unstaged' | 'staged' | 'head';
  hunkHeader: string | null;
  summary: string;
}

export interface GitHostApi {
  getStatus(params: { repoPath: string }): Promise<{
    ok: boolean;
    isGitRepo: boolean;
    repoRoot: string;
    repoName: string;
    branch: string;
    headOid: string | null;
    dirty: boolean;
    counts: { total: number; staged: number; unstaged: number; untracked: number; conflicted: number };
  }>;
  listChanges(params: { repoPath: string; scope?: 'head' | 'unstaged' | 'staged' }): Promise<{
    ok: boolean;
    repoRoot: string;
    repoName: string;
    branch: string;
    scope: string;
    files: Array<{
      relPath: string;
      oldRelPath: string | null;
      status: string;
      stagedStatus: string;
      unstagedStatus: string;
      untracked: boolean;
      conflicted: boolean;
      additions: number;
      deletions: number;
      binary: boolean;
    }>;
  }>;
  getDiff(params: { repoPath: string; filePath?: string; scope?: 'unstaged' | 'staged' | 'head'; contextLines?: number }): Promise<{
    ok: boolean;
    repoRoot: string;
    repoName: string;
    branch: string;
    scope: string;
    files: GitFileDiff[];
  }>;
  listRecoveryPoints(params: { repoPath: string }): Promise<{
    ok: boolean;
    repoRoot: string;
    recoveryPoints: GitRecoveryPointSummary[];
  }>;
  accept(params: { repoPath: string; filePath: string; hunkIndex?: number; hunkHeader?: string; patch?: string }): Promise<{
    ok: boolean;
    accepted: boolean;
    mode: 'file' | 'hunk';
    relPath: string;
    hunkIndex?: number | null;
    hunkHeader?: string | null;
  }>;
  reject(params: { repoPath: string; filePath: string; hunkIndex?: number; hunkHeader?: string; scope?: 'unstaged' | 'staged' | 'head'; patch?: string; reason?: string }): Promise<{
    ok: boolean;
    reverted: boolean;
    mode: 'file' | 'hunk';
    relPath: string;
    hunkIndex?: number | null;
    hunkHeader?: string | null;
    recoveryPoint: GitRecoveryPointSummary;
  }>;
  restoreRecoveryPoint(params: { repoPath: string; recoveryId: string; sessionId?: string; approvalTimeoutMs?: number }): Promise<{
    ok: boolean;
    restored: boolean;
    recoveryId: string;
    kind?: string;
    relPath: string;
    restoredAt: string;
    branch?: string | null;
    headOid?: string | null;
    worktreePath?: string;
    approvalId?: string;
  }>;
  listBranches(params: { repoPath: string; includeRemote?: boolean }): Promise<{
    ok: boolean;
    repoRoot: string;
    currentBranch: string;
    branches: Array<{
      name: string;
      current: boolean;
      headOid: string;
      upstream: string | null;
      track: string | null;
      remote: boolean;
    }>;
  }>;
  createBranch(params: { repoPath: string; branchName: string; startPoint?: string; checkout?: boolean }): Promise<{
    ok: boolean;
    created: boolean;
    branch: string;
    checkedOut: boolean;
    headOid: string | null;
    recoveryPointId: string;
    recoveryPoint: GitRecoveryPointSummary;
  }>;
  checkoutBranch(params: { repoPath: string; branchName: string; create?: boolean; startPoint?: string }): Promise<{
    ok: boolean;
    checkedOut: boolean;
    branch: string;
    previousBranch: string;
    headOid: string | null;
    recoveryPointId: string;
    recoveryPoint: GitRecoveryPointSummary;
  }>;
  commit(params: { repoPath: string; message: string; stagedOnly?: boolean; paths?: string[] }): Promise<{
    ok: boolean;
    committed: boolean;
    commitOid: string | null;
    branch: string;
    message: string;
    recoveryPointId: string;
    recoveryPoint: GitRecoveryPointSummary;
  }>;
  push(params: {
    repoPath: string;
    remote?: string;
    branch?: string;
    force?: boolean;
    forceWithLease?: boolean;
    setUpstream?: boolean;
    sessionId?: string;
    approvalTimeoutMs?: number;
  }): Promise<{
    ok: boolean;
    pushed: boolean;
    remote: string;
    branch: string;
    force: boolean;
    forceWithLease: boolean;
    approvalId: string;
    recoveryPointId: string;
    recoveryPoint: GitRecoveryPointSummary;
  }>;
  merge(params: {
    repoPath: string;
    sourceBranch: string;
    noFf?: boolean;
    squash?: boolean;
    abortOnConflict?: boolean;
    sessionId?: string;
    approvalTimeoutMs?: number;
  }): Promise<{
    ok: boolean;
    merged: boolean;
    sourceBranch: string;
    targetBranch: string;
    headOid: string | null;
    approvalId: string;
    recoveryPointId: string;
    recoveryPoint: GitRecoveryPointSummary;
  }>;
  listWorktrees(params: { repoPath: string }): Promise<{
    ok: boolean;
    repoRoot: string;
    worktrees: Array<{
      worktreeId: string;
      path: string;
      canonicalKey: string;
      uri: string;
      displaySubpath: string;
      head: string;
      headShort: string;
      branch: string;
      displayLabel: string;
      isMain: boolean;
      bare: boolean;
      detached: boolean;
      locked: boolean;
      prunable: boolean;
      exists: boolean;
      status: string;
      collapsed: boolean;
      allowed: boolean;
      isCurrent: boolean;
    }>;
  }>;
  createWorktree(params: {
    repoPath: string;
    worktreePath: string;
    branch?: string;
    createBranch?: boolean;
    startPoint?: string;
    detach?: boolean;
    asyncCheckout?: boolean;
  }): Promise<{
    ok: boolean;
    created: boolean;
    preparing?: boolean;
    worktreePath: string;
    branch: string | null;
    recoveryPointId: string;
    recoveryPoint: GitRecoveryPointSummary;
  }>;
  removeWorktree(params: {
    repoPath: string;
    worktreePath: string;
    force?: boolean;
    sessionId?: string;
    approvalTimeoutMs?: number;
  }): Promise<{
    ok: boolean;
    removed: boolean;
    worktreePath: string;
    force: boolean;
    approvalId: string;
    recoveryPointId: string;
    recoveryPoint: GitRecoveryPointSummary;
  }>;
}

export interface GitHubIssueSummary {
  number: number;
  title: string;
  state: string;
  author?: { login?: string };
  labels?: Array<{ name: string; color?: string }>;
  createdAt?: string;
  updatedAt?: string;
  url: string;
}

export interface GitHubPullSummary {
  number: number;
  title: string;
  state: string;
  author?: { login?: string };
  headRefName?: string;
  baseRefName?: string;
  isDraft?: boolean;
  reviewDecision?: string;
  createdAt?: string;
  updatedAt?: string;
  url: string;
}

export interface GitHubHostApi {
  getRepoInfo(params?: { repoPath?: string; repo?: string }): Promise<{
    ok: boolean;
    repo: { nameWithOwner: string; url: string; description?: string; defaultBranchRef?: { name: string }; isPrivate?: boolean };
  }>;
  listIssues(params?: { repoPath?: string; repo?: string; state?: 'open' | 'closed' | 'all'; limit?: number }): Promise<{
    ok: boolean;
    state: string;
    issues: GitHubIssueSummary[];
  }>;
  getIssue(params: { repoPath?: string; repo?: string; number: number }): Promise<{
    ok: boolean;
    issue: GitHubIssueSummary & { body?: string; comments?: unknown[] };
  }>;
  listPulls(params?: { repoPath?: string; repo?: string; state?: 'open' | 'closed' | 'merged' | 'all'; limit?: number }): Promise<{
    ok: boolean;
    state: string;
    pulls: GitHubPullSummary[];
  }>;
  getPull(params: { repoPath?: string; repo?: string; number: number }): Promise<{
    ok: boolean;
    pull: GitHubPullSummary & { body?: string; additions?: number; deletions?: number; changedFiles?: number; files?: unknown[]; comments?: unknown[]; reviews?: unknown[] };
  }>;
  getPullDiff(params: { repoPath?: string; repo?: string; number: number }): Promise<{
    ok: boolean;
    number: number;
    rawDiff: string;
    files: GitFileDiff[];
  }>;
  commentIssue(params: { repoPath?: string; repo?: string; number: number; body: string }): Promise<{
    ok: boolean;
    number: number;
    url: string;
  }>;
  commentPull(params: { repoPath?: string; repo?: string; number: number; body: string }): Promise<{
    ok: boolean;
    number: number;
    url: string;
  }>;
  reviewPull(params: { repoPath?: string; repo?: string; number: number; event: 'approve' | 'comment' | 'request_changes'; body?: string }): Promise<{
    ok: boolean;
    number: number;
    event: string;
  }>;
  getPullChecks(params: { repoPath?: string; repo?: string; number: number }): Promise<{
    ok: boolean;
    number: number;
    overallState: 'passing' | 'failing' | 'pending' | 'none';
    summary: { total: number; passed: number; failed: number; pending: number; skipped: number };
    checks: unknown[];
  }>;
  listWorkflowRuns(params?: { repoPath?: string; repo?: string; branch?: string; workflow?: string; status?: string; limit?: number }): Promise<{
    ok: boolean;
    runs: unknown[];
  }>;
  listReleases(params?: { repoPath?: string; repo?: string; limit?: number; excludeDrafts?: boolean; excludePreReleases?: boolean }): Promise<{
    ok: boolean;
    releases: unknown[];
  }>;
  createIssue(params: { repoPath?: string; repo?: string; title: string; body?: string; labels?: string[]; assignees?: string[] }): Promise<{
    ok: boolean;
    url: string;
    number?: number;
  }>;
  updateIssue(params: { repoPath?: string; repo?: string; number: number; title?: string; body?: string; state?: 'open' | 'closed'; stateReason?: 'completed' | 'not_planned'; addLabels?: string[]; removeLabels?: string[]; addAssignees?: string[]; removeAssignees?: string[] }): Promise<{
    ok: boolean;
    number: number;
    state?: string;
    updated: boolean;
  }>;
  createPull(params: { repoPath?: string; repo?: string; title: string; body?: string; base?: string; head?: string; draft?: boolean; closesIssues?: number | number[] }): Promise<{
    ok: boolean;
    url: string;
    draft: boolean;
    number?: number;
  }>;
  mergePull(params: { repoPath?: string; repo?: string; number: number; mergeMethod?: 'merge' | 'squash' | 'rebase'; deleteBranch?: boolean; commitTitle?: string; commitBody?: string; approvalTimeoutMs?: number; sessionId?: string }): Promise<{
    ok: boolean;
    merged: boolean;
    number: number;
    mergeMethod: 'merge' | 'squash' | 'rebase';
    approvalId: string;
    baseBranch: string;
    ciState: { overallState: string; summary: { total: number; passed: number; failed: number; pending: number; skipped: number } };
    output: string;
  }>;
}

export interface AgyRendererContext {
  pluginId: string;
  hostVersion: string;
  hostDom: {
    getSessionId(): string | null;
    getComposer(): HTMLElement | null;
    getScrollViewport(): HTMLElement | null;
    getSidebarRows(): HTMLElement[];
    navigatePath?(path: string): { ok: boolean; path?: string; error?: string } | Promise<{ ok: boolean; path?: string; error?: string }>;
    openNativeSettings?(
      section?: string | { section?: string; waitMs?: number },
      opts?: { waitMs?: number }
    ): Promise<{ ok: boolean; opened: boolean; section?: string; matchedNav?: boolean; error?: string }>;
    closeNativeSettings?(): Promise<{ ok: boolean; closed: boolean; method?: string }>;
    isAssistantBusy(): boolean;
    sendText(text: string): boolean;
  };
  anchors: {
    query(name: AnchorName): HTMLElement | null;
    queryAll(name: AnchorName): HTMLElement[];
    observe(name: AnchorName, callback: (el: HTMLElement | null) => void): () => void;
  };
  styles: {
    inject(cssText: string, opts?: { scope?: 'document' | 'shadow'; id?: string }): () => void;
  };
  topbar: {
    registerUnit(def: {
      id: string;
      order?: number;
      label?: string;
      iconSvg?: string;
      segments?: Array<{
        iconSvg?: string;
        text?: string;
        tone?: string;
        muted?: boolean;
        title?: string;
      }>;
      title?: string;
      badge?: string;
      tone?: string;
      accentColor?: string;
      effect?: string | null;
      render?: (node: HTMLElement) => void;
      onClick?: () => void;
    }): () => void;
    updateUnit(unitId: string, patch: {
      label?: string;
      iconSvg?: string;
      segments?: Array<{
        iconSvg?: string;
        text?: string;
        tone?: string;
        muted?: boolean;
        title?: string;
      }> | null;
      title?: string;
      badge?: string;
      tone?: string;
      accentColor?: string;
      effect?: string | null;
      order?: number;
      render?: (node: HTMLElement) => void;
      onClick?: () => void;
    }): Promise<unknown>;
    registerPopover(def: {
      id: string;
      anchorId?: string;
      title?: string;
      render?: (node: HTMLElement) => void;
      onToggle?: (open: boolean) => void;
    }): {
      toggle(
        force?: boolean | {
          force?: boolean;
          anchorRect?: { top: number; left: number; right: number; bottom: number; width: number; height: number } | null;
          placement?: 'top' | 'bottom' | 'auto';
        },
        opts?: {
          anchorRect?: { top: number; left: number; right: number; bottom: number; width: number; height: number } | null;
          placement?: 'top' | 'bottom' | 'auto';
        }
      ): boolean | Promise<unknown>;
      dispose(): void;
    };
  };
  rightSidebar: {
    registerEntry(def: RightSidebarEntryInput): RightSidebarEntryHandle;
    updateEntry(entryId: string, patch: RightSidebarEntryPatch): { ok: boolean; error?: string } | Promise<{ ok: boolean; error?: string }>;
    unregisterEntry(entryId: string): boolean | Promise<boolean>;
    toggleEntry(entryId: string, force?: boolean): boolean | Promise<{ ok: boolean; open: boolean }>;
    listEntries(): RightSidebarEntrySnapshot[] | Promise<RightSidebarEntrySnapshot[]>;
  };
  settingsPage: {
    register(def: SettingsPageInjectionInput): SettingsPageInjectionHandle;
    update(injectionId: string, patch: SettingsPageInjectionPatch): { ok: boolean; error?: string } | Promise<{ ok: boolean; error?: string }>;
    unregister(injectionId: string): boolean | Promise<boolean>;
    list(): SettingsPageInjectionSnapshot[] | Promise<SettingsPageInjectionSnapshot[]>;
    closeSettings(): Promise<{ ok: boolean; closed: boolean; method?: string }>;
  };
  surfaces: {
    provide(surfaceName: string, el: HTMLElement): () => void;
    mount(
      surfaceName: string,
      mountFn: (slotEl: HTMLElement, meta: { surfaceName: string; fallback: boolean }) => (() => void) | void,
      opts?: { fallbackAnchor?: AnchorName }
    ): () => void;
  };
  settings: {
    get(): Record<string, unknown>;
    update(patch: Record<string, unknown>): Promise<SettingsUpdateResult>;
    onChange(handler: (values: Record<string, unknown>, changedKeys: string[]) => void): () => void;
    open(opts?: string | { tab?: string; pluginId?: string }): Promise<unknown>;
  };
  schedule: {
    every(ms: number, fn: () => void): () => void;
    idle(fn: () => void): () => void;
  };
  services: {
    provide(name: string, methods: Record<string, (...args: unknown[]) => unknown>): () => void;
    call<T = unknown>(name: string, method: string, args?: unknown[]): Promise<T>;
    get(name: string): Record<string, (...args: unknown[]) => unknown> | null;
  };
  events: {
    emit(topic: string, payload?: unknown): void | Promise<unknown>;
    on(topic: string, handler: (payload: unknown) => void): () => void;
  };
  state: {
    set(key: string, value: unknown): { version: number; value: unknown } | Promise<unknown>;
    get(key: string): { version: number; value: unknown } | null | Promise<unknown>;
    subscribe(key: string, handler: (value: unknown, meta: { version: number; replay?: boolean }) => void): () => void;
  };
  commands: {
    execute<T = unknown>(commandId: string, args?: unknown[]): Promise<T>;
  };
  bridge: {
    post<T = unknown>(subPath: string, payload?: unknown): Promise<T>;
  };
  redactor: RedactorApi;
}

export const BUILTIN_REDACTION_RULES: readonly RedactionRuleSummary[];
export const BUILTIN_RULE_SAMPLES: Record<string, { hits: string[]; nonHits: string[] }>;
export function validateRedactionRule(rule: RedactionRule): RedactionRule;
export function createRedactor(options?: RedactOptions): RedactorApi;
export function detect(text: string, options?: RedactOptions): RedactionMatch[];
export function redact(text: string, options?: RedactOptions): string;
export function redactObject<T = unknown>(value: T, options?: RedactOptions): T;
export function listRedactionRules(options?: RedactOptions): RedactionRuleSummary[];

export function escapeHtml(value: unknown, options?: { escapeSingleQuote?: boolean }): string;
export function formatBytes(bytes: unknown): string;
export function formatDurationMs(ms: unknown): string;

export function createPluginScaffold(targetDir: string, options?: {
  id?: string;
  displayName?: string | LocalizedText;
  world?: 'main' | 'isolated';
  permissions?: Permission[];
  anchors?: AnchorName[];
}): { ok: boolean; targetDir: string; pluginId: string; files: string[] };

export function createMockHostHarness(options?: {
  stateDir?: string;
  origin?: string;
  onRpc?: (method: string, body: unknown) => unknown;
  seedAnchors?: Array<{ tag: string; attr: string; val: string }>;
}): unknown;
