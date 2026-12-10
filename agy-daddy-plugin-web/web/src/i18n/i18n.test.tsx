import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionSummary } from '../types';
import {
  __resetLocaleCacheForTest,
  createTranslator,
  detectInitialLocale,
  ensureLocaleLoaded,
  formatSessionTitle,
  I18nProvider,
  isLocaleLoaded,
  LOCALE_STORAGE_KEY,
  normalizeLocale,
  SUPPORTED_LANGUAGES,
  useI18n,
} from './index';
import { en } from './locales/en';
import { es } from './locales/es';
import { fr } from './locales/fr';
import { it as itLocale } from './locales/it';
import { ja } from './locales/ja';
import { ko } from './locales/ko';
import { pt } from './locales/pt';
import { ru } from './locales/ru';
import { zhCN } from './locales/zh-CN';
import { zhTW } from './locales/zh-TW';
import type { I18nKey, I18nMessages, Locale } from './types';

const RAW_SOURCE_FILES = import.meta.glob<string>(
  ['../**/*.ts', '../**/*.tsx', '!../i18n/locales/**', '!../**/*.test.ts', '!../**/*.test.tsx'],
  { query: '?raw', import: 'default', eager: true },
);

function I18nProbe({ session }: { session: SessionSummary }) {
  const { locale, supportedLanguages, setLocale, toggleLocale, syncHostLocale, t } = useI18n();
  return (
    <div>
      <span data-testid="locale">{locale}</span>
      <span data-testid="lang-count">{supportedLanguages.length}</span>
      <span data-testid="first-lang">{supportedLanguages[0]?.bcp47}</span>
      <span data-testid="heading">{t('sidebar.sessions')}</span>
      <span data-testid="hidden-show">{t('stream.hiddenEventsShow', { count: 3 })}</span>
      <span data-testid="session-title">{formatSessionTitle(session, t)}</span>
      <button type="button" onClick={toggleLocale} data-testid="toggle-lang">
        toggle
      </button>
      <button type="button" onClick={() => setLocale('ja')} data-testid="set-ja">
        set-ja
      </button>
      <button type="button" onClick={() => syncHostLocale('zh-CN')} data-testid="sync-host-zh">
        sync-zh
      </button>
      <button
        type="button"
        onClick={() =>
          syncHostLocale('fr', [
            { code: 'fr', bcp47: 'fr', nativeName: 'Français', shortLabel: 'FR' },
            { code: 'en', bcp47: 'en', nativeName: 'English', shortLabel: 'EN' },
          ])
        }
        data-testid="sync-host-fr"
      >
        sync-fr
      </button>
    </div>
  );
}

describe('I18nProvider & formatSessionTitle', () => {
  beforeEach(() => {
    window.localStorage.clear();
    __resetLocaleCacheForTest();
  });

  afterEach(() => {
    __resetLocaleCacheForTest();
  });

  const untitledSession: SessionSummary = {
    cascadeId: '1050fb4f-4c80-4df1-ac7d-d640eb91ddf5',
    shortId: '1050fb4f',
    hasTitle: false,
    titleSource: 'none',
    title: '1050fb4f-4c80-4df1-ac7d-d640eb91ddf5',
    summary: '',
    status: 'CASCADE_RUN_STATUS_IDLE',
    stepCount: 5,
    lastModifiedTime: null,
    createdTime: null,
    workspaceUri: null,
    gitRootUri: null,
    repoName: 'agy-daddy/agy-daddy',
    branchName: 'main',
    workspaces: [],
  };

  it('defaults to English baseline and switches cleanly between en and zh-CN', async () => {
    render(
      <I18nProvider>
        <I18nProbe session={untitledSession} />
      </I18nProvider>,
    );

    expect(screen.getByTestId('locale')).toHaveTextContent('en');
    expect(screen.getByTestId('lang-count')).toHaveTextContent('10');
    expect(screen.getByTestId('heading')).toHaveTextContent('Sessions');
    expect(screen.getByTestId('hidden-show')).toHaveTextContent('Show 3 hidden internal events');
    expect(screen.getByTestId('session-title')).toHaveTextContent('Untitled · agy-daddy/agy-daddy #1050fb4f');
    expect(screen.getByTestId('session-title').textContent).not.toContain('4c80-4df1');

    fireEvent.click(screen.getByTestId('sync-host-zh'));
    await waitFor(() => {
      expect(screen.getByTestId('locale')).toHaveTextContent('zh-CN');
      expect(screen.getByTestId('heading')).toHaveTextContent('会话列表');
    });

    fireEvent.click(screen.getByTestId('toggle-lang'));
    expect(screen.getByTestId('locale')).toHaveTextContent('en');
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('en');
  });

  it('invokes onLocaleChange on setLocale and lets syncHostLocale override manual choice immediately', async () => {
    const onLocaleChange = vi.fn();
    render(
      <I18nProvider onLocaleChange={onLocaleChange}>
        <I18nProbe session={untitledSession} />
      </I18nProvider>,
    );

    fireEvent.click(screen.getByTestId('set-ja'));
    await waitFor(() => {
      expect(screen.getByTestId('locale')).toHaveTextContent('ja');
      expect(screen.getByTestId('heading')).toHaveTextContent('セッション');
    });
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('ja');
    expect(onLocaleChange).toHaveBeenCalledTimes(1);
    expect(onLocaleChange).toHaveBeenCalledWith('ja');

    // Host locale push must always update active locale even after manual setLocale
    fireEvent.click(screen.getByTestId('sync-host-fr'));
    await waitFor(() => {
      expect(screen.getByTestId('locale')).toHaveTextContent('fr');
      expect(screen.getByTestId('lang-count')).toHaveTextContent('2');
      expect(screen.getByTestId('first-lang')).toHaveTextContent('fr');
    });
    // syncHostLocale should not loop back via onLocaleChange
    expect(onLocaleChange).toHaveBeenCalledTimes(1);
  });

  it('loads only English synchronously and deduplicates concurrent dynamic locale loads', async () => {
    expect(isLocaleLoaded('en')).toBe(true);
    expect(isLocaleLoaded('ja')).toBe(false);
    expect(isLocaleLoaded('zh-CN')).toBe(false);

    const jaLoader = vi.fn(async () => ({ 'sidebar.sessions': 'セッション-mock' }));
    __resetLocaleCacheForTest({ ja: jaLoader });

    const [d1, d2] = await Promise.all([ensureLocaleLoaded('ja'), ensureLocaleLoaded('ja')]);
    expect(d1['sidebar.sessions']).toBe('セッション-mock');
    expect(d2).toBe(d1);
    expect(jaLoader).toHaveBeenCalledTimes(1);
    expect(isLocaleLoaded('ja')).toBe(true);
  });

  it('resolves rapid consecutive locale switches in favor of the latest choice and falls back safely on load error', async () => {
    let resolveJa!: (dict: Record<string, string>) => void;
    let resolveFr!: (dict: Record<string, string>) => void;
    const jaPromise = new Promise<Record<string, string>>((r) => {
      resolveJa = r;
    });
    const frPromise = new Promise<Record<string, string>>((r) => {
      resolveFr = r;
    });

    let failZh = true;
    const zhLoader = vi.fn(async () => {
      if (failZh) throw new Error('network error');
      return { 'sidebar.sessions': '会话列表' };
    });

    __resetLocaleCacheForTest({
      ja: () => jaPromise,
      fr: () => frPromise,
      'zh-CN': zhLoader,
    });

    const onLocaleChange = vi.fn();
    render(
      <I18nProvider onLocaleChange={onLocaleChange}>
        <I18nProbe session={untitledSession} />
      </I18nProvider>,
    );

    // Trigger ja then immediately switch to fr while ja is still pending
    fireEvent.click(screen.getByTestId('set-ja'));
    fireEvent.click(screen.getByTestId('sync-host-fr'));
    expect(screen.getByTestId('locale')).toHaveTextContent('en');

    // Resolve fr first, then stale ja later: fr must win
    await act(async () => {
      resolveFr({ 'sidebar.sessions': 'Sessions' });
      await frPromise;
    });
    expect(screen.getByTestId('locale')).toHaveTextContent('fr');

    await act(async () => {
      resolveJa({ 'sidebar.sessions': 'セッション' });
      await jaPromise;
    });
    expect(screen.getByTestId('locale')).toHaveTextContent('fr');
    expect(onLocaleChange).not.toHaveBeenCalledWith('ja');

    // Trigger zh-CN failure: keeps current loaded locale ('fr') without crashing
    fireEvent.click(screen.getByTestId('sync-host-zh'));
    await waitFor(() => expect(zhLoader).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('locale')).toHaveTextContent('fr');

    // Retry zh-CN after failure: succeeds
    failZh = false;
    fireEvent.click(screen.getByTestId('sync-host-zh'));
    await waitFor(() => {
      expect(screen.getByTestId('locale')).toHaveTextContent('zh-CN');
      expect(screen.getByTestId('heading')).toHaveTextContent('会话列表');
    });
  });

  it('normalizes and translates all 10 supported host locales with English fallback', async () => {
    const cases: Array<[string, Locale]> = [
      ['zh', 'zh-CN'],
      ['zh-CN', 'zh-CN'],
      ['zh-tw', 'zh-TW'],
      ['zh_Hant', 'zh-TW'],
      ['ja', 'ja'],
      ['ja-JP', 'ja'],
      ['ko', 'ko'],
      ['es', 'es'],
      ['pt', 'pt'],
      ['fr', 'fr'],
      ['ru', 'ru'],
      ['it', 'it'],
      ['en', 'en'],
    ];
    for (const [raw, expected] of cases) {
      expect(normalizeLocale(raw)).toBe(expected);
    }
    expect(normalizeLocale('unknown-xx')).toBeNull();
    expect(SUPPORTED_LANGUAGES.map((l) => l.bcp47)).toEqual([
      'zh-CN',
      'zh-TW',
      'ja',
      'ko',
      'es',
      'pt',
      'fr',
      'ru',
      'it',
      'en',
    ]);

    const expectedHeadings: Record<Locale, string> = {
      en: 'Sessions',
      'zh-CN': '会话列表',
      'zh-TW': '工作階段列表',
      ja: 'セッション',
      ko: '세션',
      es: 'Sesiones',
      pt: 'Sessões',
      fr: 'Sessions',
      ru: 'Сессии',
      it: 'Sessioni',
    };

    await Promise.all((Object.keys(expectedHeadings) as Locale[]).map((loc) => ensureLocaleLoaded(loc)));

    for (const loc of Object.keys(expectedHeadings) as Locale[]) {
      const t = createTranslator(loc);
      expect(t('sidebar.sessions')).toBe(expectedHeadings[loc]);
      // Partial dictionaries fall back cleanly to English for omitted keys
      expect(t('admin.doctor.rawJson')).toBeTruthy();
      expect(t('admin.doctor.rawJson')).not.toBe('admin.doctor.rawJson');
    }

    // Verify all en keys are also defined in zh-CN
    for (const key of Object.keys(en) as I18nKey[]) {
      expect(zhCN[key]).toBeTruthy();
    }
  });

  it('contains zero hardcoded CJK characters outside i18n/locales and test files', () => {
    const fileEntries = Object.entries(RAW_SOURCE_FILES);
    expect(fileEntries.length).toBeGreaterThan(20);

    const cjkRe = /[\u4e00-\u9fff]/;
    const offenders: string[] = [];
    for (const [filePath, content] of fileEntries) {
      if (cjkRe.test(content)) {
        offenders.push(filePath);
      }
    }

    expect(offenders).toEqual([]);
  });

  it('covers 100% of new feature keys across all 10 locales without English fallback leakage', async () => {
    const REQUIRED_NEW_FEATURE_KEYS: I18nKey[] = [
      'topbar.sessionRunning',
      'topbar.sessionIdle',
      'topbar.tasks',
      'topbar.tasksRunningCount',
      'topbar.customMenu',
      'topbar.diffReview',
      'menu.title',
      'menu.connectionStatus',
      'menu.channelLabel',
      'menu.refreshSession',
      'menu.pluginsSection',
      'menu.openFullAdmin',
      'menu.viewAllPlugins',
      'menu.pluginSettings',
      'menu.disableWebTitle',
      'menu.disableWebConfirm',
      'menu.disableWebAction',
      'menu.permLockedL0L1',
      'menu.preferencesSection',
      'menu.themeMode',
      'menu.language',
      'menu.backgroundTasks',
      'admin.confirmNativeUninstall',
      'admin.confirmNativeUninstallYes',
      'admin.confirmNativeUninstallNo',
      'admin.permLockedL0L1',
      'contextBar.label',
      'contextBar.cacheHit',
      'contextBar.speed',
      'contextBar.compactBtn',
      'contextBar.warnLabel',
      'contextBar.cliffLabel',
      'models.level3Title',
      'models.pickerTitle',
      'dock.tab.terminal',
      'dock.tab.sideChat',
      'terminal.sessionSelect',
      'terminal.newSession',
      'terminal.clear',
      'terminal.closeSession',
      'terminal.reconnect',
      'terminal.emptyTitle',
      'terminal.emptyDesc',
      'terminal.statusConnecting',
      'terminal.statusConnected',
      'terminal.statusDisconnected',
      'terminal.statusExited',
      'terminal.permLocked',
      'terminal.unavailableTitle',
      'terminal.unavailableDesc',
      'terminal.sessionLimitReached',
      'terminal.inputPlaceholder',
      'sideChat.title',
      'sideChat.isolationBadge',
      'sideChat.scopeLabel',
      'sideChat.scopeNone',
      'sideChat.scopeSession',
      'sideChat.scopeSelection',
      'sideChat.modelAuto',
      'sideChat.emptyTitle',
      'sideChat.emptyDesc',
      'sideChat.placeholder',
      'sideChat.send',
      'sideChat.stop',
      'sideChat.clear',
      'sideChat.clearConfirm',
      'sideChat.copy',
      'sideChat.copied',
      'sideChat.insertToComposer',
      'sideChat.insertedNotice',
      'sideChat.l0ReadOnly',
      'tasks.title',
      'tasks.runningSection',
      'tasks.recentSection',
      'tasks.empty',
      'tasks.kind.command',
      'tasks.kind.session',
      'tasks.kind.subagent',
      'tasks.kind.pty',
      'tasks.status.running',
      'tasks.status.pending',
      'tasks.status.stopping',
      'tasks.status.done',
      'tasks.status.error',
      'tasks.status.canceled',
      'tasks.viewDetail',
      'tasks.stop',
      'tasks.backToList',
      'tasks.jumpToSession',
      'tasks.autoScroll',
      'tasks.copyLog',
      'tasks.truncatedNotice',
      'tasks.noOutput',
      'tasks.stopConfirmTitle',
      'tasks.stopConfirmSessionScope',
      'tasks.stopConfirmPtyScope',
      'tasks.stopConfirmDefaultScope',
      'tasks.alreadyFinishedNotice',
      'tasks.l0StopDisabled',
      'tasks.l1PtyStopDisabled',
      'sidebarOrg.pinProject',
      'sidebarOrg.pinGroup',
      'sidebarOrg.archiveSession',
      'sidebarOrg.deleteSession',
      'sidebarOrg.archivedFilter',
      'sidebarOrg.archivedCountFilter',
      'sidebarOrg.moveUp',
      'sidebarOrg.deleteModalTitle',
      'newProject.title',
      'newProject.tabLocal',
      'newProject.tabGithub',
      'newProject.tabGdrive',
      'newProject.submitLocal',
      'newProject.gdUnavailableTitle',
      'dock.workspaceSessionTag',
      'dock.workspaceGroupSession',
      'dock.workspaceGroupOther',
      'dock.workspaceSearchPlaceholder',
      'dock.workspaceNoMatches',
      'dock.workspaceSelectAria',
      'errors.sessionDetailTimeout',
      'tasks.filterAllProjects',
      'tasks.filterCurrentProject',
      'tasks.filterAllSessions',
      'tasks.filterCurrentSession',
      'tasks.filterClear',
      'tasks.filterEmpty',
      'tasks.filterProjectAria',
      'tasks.filterSessionAria',
      'notifications.taskDoneTitle',
      'notifications.taskDoneBody',
      'notifications.taskErrorTitle',
      'notifications.taskErrorBody',
      'notifications.sessionDoneTitle',
      'notifications.sessionDoneBody',
      'notifications.sessionErrorTitle',
      'notifications.sessionErrorBody',
      'notifications.approvalTitle',
      'notifications.approvalBody',
      'notifications.permissionPromptTitle',
      'notifications.permissionGrantBtn',
      'notifications.permissionDeniedHint',
      'notifications.permissionGrantedHint',
      'notifications.unsupportedHint',
      'sidebarOrg.deleteGroupModalTitle',
      'sidebarOrg.deleteGroupModalDesc',
      'sidebarOrg.deleteGroupModalConfirm',
      'worktree.badgeCount',
      'worktree.mainTag',
      'worktree.bareTag',
      'worktree.detachedAt',
      'worktree.lockedTag',
      'worktree.missingTag',
      'worktree.newSessionIn',
      'worktree.openTerminal',
      'worktree.openDiff',
      'worktree.copyPath',
      'worktree.copiedPath',
      'worktree.refresh',
      'worktree.newWorktree',
      'worktree.removeWorktree',
      'worktree.pruneWorktrees',
      'worktree.lockedRemoveHint',
      'worktree.runningRemoveHint',
      'worktree.missingDisabledHint',
      'worktree.bareDisabledHint',
      'worktree.l2RequiredHint',
      'worktree.noSessions',
      'worktree.createModalTitle',
      'worktree.createPathLabel',
      'worktree.createPathPlaceholder',
      'worktree.createBranchLabel',
      'worktree.createBranchPlaceholder',
      'worktree.createNewBranchCheck',
      'worktree.createSubmit',
      'worktree.removeModalTitle',
      'worktree.removeModalDesc',
      'worktree.removeModalConfirm',
      'worktree.prunedToast',
      'worktree.createdToast',
      'worktree.removedToast',
      'worktree.crossContainerForbidden',
      'dock.sandboxMismatch',
      'dock.switchBackWorktree',
      'dock.worktreeMissingTitle',
      'dock.worktreeMissingDesc',
      'terminal.emptyWorktreeTitle',
      'terminal.emptyWorktreeDesc',
      'terminal.sandboxLabel',
      'updates.sectionTitle',
      'updates.hostVersionLabel',
      'updates.anchorsVersionLabel',
      'updates.lastChecked',
      'updates.neverChecked',
      'updates.latestPublished',
      'updates.latestPublishedUnknown',
      'updates.modeWrapper',
      'updates.modeNpmGlobal',
      'updates.modeGit',
      'updates.upToDate',
      'updates.availableBadge',
      'updates.hostAvailable',
      'updates.checkBtn',
      'updates.checkingBtn',
      'updates.updateBtn',
      'updates.reviewUpdateBtn',
      'updates.updateAllBtn',
      'updates.updatingBtn',
      'updates.rollbackHostBtn',
      'updates.rollingBackBtn',
      'updates.releaseNotes',
      'updates.wrapperHint',
      'updates.channelLabel',
      'updates.channelStable',
      'updates.channelNext',
      'updates.autoModeLabel',
      'updates.autoModeNotify',
      'updates.autoModeSafe',
      'updates.autoModeManual',
      'updates.intervalLabel',
      'updates.interval1h',
      'updates.interval6h',
      'updates.interval12h',
      'updates.interval24h',
      'updates.sourceLabel',
      'updates.sourceAuto',
      'updates.sourceNpm',
      'updates.sourceGithub',
      'updates.registryPlaceholder',
      'updates.saveRegistryBtn',
      'updates.invalidRegistryUrl',
      'updates.settingsSaved',
      'updates.pinnedBadge',
      'updates.pinBtn',
      'updates.unpinBtn',
      'updates.pinUpdated',
      'updates.checkDoneAvailable',
      'updates.checkDoneUpToDate',
      'updates.checkDoneHostUpToDate',
      'updates.checkDonePluginsUpToDate',
      'updates.checkDebounced',
      'updates.handoffNotice',
      'updates.deferredReloadNotice',
      'updates.hostRestartNotice',
      'updates.applySucceeded',
      'updates.applyRolledBack',
      'updates.applyFailed',
      'updates.rollbackDone',
      'updates.confirmTitle',
      'updates.confirmMajorBadge',
      'updates.confirmCurrentPerms',
      'updates.confirmAddedPerms',
      'updates.confirmHighRiskTag',
      'updates.confirmApproveBtn',
      'updates.l2RequiredHint',
      'updates.doctorTitle',
    ];

    const ALL_LOCALES: Locale[] = ['en', 'zh-CN', 'zh-TW', 'ja', 'ko', 'es', 'pt', 'fr', 'ru', 'it'];
    const NON_ENGLISH_LOCALES = ALL_LOCALES.filter((l) => l !== 'en');
    await Promise.all(ALL_LOCALES.map((loc) => ensureLocaleLoaded(loc)));

    for (const loc of ALL_LOCALES) {
      const t = createTranslator(loc);
      for (const k of REQUIRED_NEW_FEATURE_KEYS) {
        const val = t(k, { count: 2, tier: 'L0', rate: 42, model: 'Neon', code: 0, reason: 'missing', max: 8, status: 'done', name: 'Core', branch: 'feat/wt', sha: 'a1b2c3d', path: '/repo-wt' });
        expect(val, `${loc} missing ${k}`).toBeTruthy();
        expect(val, `${loc} leaked raw key ${k}`).not.toBe(k);
      }
    }

    const DISTINCT_UI_KEYS: I18nKey[] = [
      'dock.tab.sideChat',
      'topbar.tasks',
      'menu.title',
      'sideChat.isolationBadge',
    ];
    for (const loc of NON_ENGLISH_LOCALES) {
      const tLoc = createTranslator(loc);
      const tEn = createTranslator('en');
      for (const k of DISTINCT_UI_KEYS) {
        expect(tLoc(k), `${loc} fell back to English for ${k}`).not.toBe(tEn(k));
      }
    }
    expect(createTranslator('zh-CN')('dock.tab.sideChat')).toBe('旁路对话');
    expect(createTranslator('zh-CN')('updates.sectionTitle')).toBe('自动更新');
    expect(createTranslator('zh-TW')('dock.tab.sideChat')).toBe('旁路對話');
    expect(createTranslator('ja')('dock.tab.sideChat')).toBe('サイドチャット');
    expect(createTranslator('ko')('dock.tab.sideChat')).toBe('사이드 대화');
  });

  it('detects browser locale when localStorage is empty and translates authUnlock/pinGate across all 10 locales', async () => {
    const origLanguages = navigator.languages;
    const origLanguage = navigator.language;
    try {
      window.localStorage.removeItem(LOCALE_STORAGE_KEY);
      Object.defineProperty(navigator, 'languages', { value: ['zh-CN', 'en-US'], configurable: true });
      Object.defineProperty(navigator, 'language', { value: 'en-US', configurable: true });
      expect(detectInitialLocale()).toBe('zh-CN');

      Object.defineProperty(navigator, 'languages', { value: ['ja-JP'], configurable: true });
      expect(detectInitialLocale()).toBe('ja');

      Object.defineProperty(navigator, 'languages', { value: [], configurable: true });
      Object.defineProperty(navigator, 'language', { value: 'zh-TW', configurable: true });
      expect(detectInitialLocale()).toBe('zh-TW');

      Object.defineProperty(navigator, 'language', { value: 'xx-UNKNOWN', configurable: true });
      expect(detectInitialLocale('en')).toBe('en');
    } finally {
      Object.defineProperty(navigator, 'languages', { value: origLanguages, configurable: true });
      Object.defineProperty(navigator, 'language', { value: origLanguage, configurable: true });
    }

    const LOCK_KEYS: I18nKey[] = [
      'authUnlock.title',
      'authUnlock.description',
      'authUnlock.placeholder',
      'authUnlock.submit',
      'authUnlock.submitting',
      'authUnlock.invalid',
      'pinGate.title',
      'pinGate.description',
      'pinGate.placeholder',
      'pinGate.submit',
      'pinGate.submitting',
      'pinGate.invalid',
      'pinGate.invalidWithRemaining',
      'pinGate.rateLimited',
    ];
    const ALL_LOCALES: Locale[] = ['en', 'zh-CN', 'zh-TW', 'ja', 'ko', 'es', 'pt', 'fr', 'ru', 'it'];
    await Promise.all(ALL_LOCALES.map((loc) => ensureLocaleLoaded(loc)));
    const tEn = createTranslator('en');
    for (const loc of ALL_LOCALES) {
      const tLoc = createTranslator(loc);
      for (const key of LOCK_KEYS) {
        const rendered = tLoc(key, { count: 3, seconds: 45 });
        expect(rendered, `${loc} missing ${key}`).toBeTruthy();
        expect(rendered, `${loc} leaked raw key ${key}`).not.toBe(key);
        if (loc !== 'en') {
          expect(rendered, `${loc} fell back to English for ${key}`).not.toBe(tEn(key, { count: 3, seconds: 45 }));
        }
      }
      expect(tLoc('pinGate.invalidWithRemaining', { count: 3 })).toContain('3');
      expect(tLoc('pinGate.rateLimited', { seconds: 45 })).toContain('45');
    }
  });

  it('achieves 100% key parity, non-empty values, and placeholder consistency across all 10 locales', () => {
    const ALL_DICTS: Record<Locale, I18nMessages> = {
      en,
      'zh-CN': zhCN,
      'zh-TW': zhTW,
      ja,
      ko,
      es,
      pt,
      fr,
      ru,
      it: itLocale,
    };
    const extractPlaceholders = (text: string): string[] =>
      Array.from(new Set(text.match(/\{[a-zA-Z0-9_]+\}/g) || [])).sort();

    const enKeys = Object.keys(en).sort() as I18nKey[];
    expect(enKeys.length).toBeGreaterThan(1300);

    for (const [loc, dict] of Object.entries(ALL_DICTS) as Array<[Locale, I18nMessages]>) {
      const locKeys = Object.keys(dict).sort();
      const missing = enKeys.filter((k) => !(k in dict));
      const extra = locKeys.filter((k) => !(k in en));
      expect(missing, `${loc} missing keys`).toEqual([]);
      expect(extra, `${loc} extra keys`).toEqual([]);

      for (const key of enKeys) {
        const val = dict[key];
        expect(typeof val, `${loc}.${key} must be string`).toBe('string');
        expect(val.trim().length, `${loc}.${key} must be non-empty`).toBeGreaterThan(0);
        expect(extractPlaceholders(val), `${loc}.${key} placeholder mismatch`).toEqual(
          extractPlaceholders(en[key]),
        );
      }

      if (loc !== 'en') {
        expect(dict['approvals.drawerTitle'], `${loc} approvals.drawerTitle fell back to en`).not.toBe(
          en['approvals.drawerTitle'],
        );
        expect(dict['worktree.statusNeedsApproval'], `${loc} worktree.statusNeedsApproval fell back to en`).not.toBe(
          en['worktree.statusNeedsApproval'],
        );
        expect(dict['sidebar.forkCurrent'], `${loc} sidebar.forkCurrent fell back to en`).not.toBe(
          en['sidebar.forkCurrent'],
        );
      }
    }
  });
});
