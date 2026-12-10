'use strict';

const {
  DEFAULT_SETTINGS,
  EVENT_VIEWER_MODE_CHANGED,
  EVENT_DIFF_OPENED,
  EVENT_ARTIFACT_RESULT_ARCHIVED
} = require('./constants');
const { createTranslator } = require('./i18n');
const { createTakeoverController } = require('./ui/takeover-controller');
const { mountMediaViewer } = require('./ui/media-viewer');
const { mountCsvViewer } = require('./ui/csv-viewer');
const { mountSvgViewer } = require('./ui/svg-viewer');
const { mountFontViewer } = require('./ui/font-viewer');
const { mountDiffStage, createWorkspaceDiffDrawer } = require('./ui/git-diff-viewer');
const { mountGitReviewPanel } = require('./ui/git-review-panel');
const { createArtifactResultController } = require('./ui/artifact-result-panel');
const { createChatPathContextMenu } = require('./ui/file-context-menu');

let activeInstance = null;

async function mount(ctx) {
  dispose();

  const doc = globalThis.document;
  const t = createTranslator(doc, ctx);
  let disposed = false;
  const disposers = [];
  let refreshGitReviewLocale = null;

  let currentSettings = {
    ...DEFAULT_SETTINGS,
    ...(ctx?.settings?.get?.() || {})
  };

  const getSettings = () => currentSettings;

  const drawer = createWorkspaceDiffDrawer({
    ctx,
    doc,
    t,
    getSettings,
    onOpenFileInOmni: () => {
      void controller.switchToOmni();
    }
  });

  const artifactController = createArtifactResultController({
    ctx,
    doc,
    t,
    onOpenFileDiff: ({ rootHint, filePath, relPath }) => {
      void drawer.open({
        rootHint: rootHint || '',
        filePath: filePath || '',
        relPath: relPath || '',
        anchorHeaderEl: ctx.anchors.query('fileViewer.header')
      });
    }
  });

  const controller = createTakeoverController({
    ctx,
    doc,
    t,
    getSettings,
    viewers: {
      mountMediaViewer,
      mountCsvViewer,
      mountSvgViewer,
      mountFontViewer,
      mountDiffStage
    }
  });

  const contextMenu = createChatPathContextMenu({
    ctx,
    doc,
    win: globalThis.window,
    t,
    getSettings
  });

  if (ctx?.settings?.onChange) {
    disposers.push(ctx.settings.onChange((nextValues) => {
      if (disposed) return;
      currentSettings = { ...DEFAULT_SETTINGS, ...(nextValues || {}) };
      if (!currentSettings.enabled || currentSettings.enableGitDiff === false) {
        drawer.close();
      }
      if (!currentSettings.enabled || currentSettings.enableChatPathContextMenu === false) {
        contextMenu.closeMenu();
      }
      void controller.onSettingsChanged();
    }));
  }

  if (ctx?.state?.subscribe) {
    disposers.push(ctx.state.subscribe('state:host.locale@1', (val) => {
      if (disposed) return;
      if (!t.setLocale(val)) return;
      contextMenu.closeMenu();
      artifactController.refreshLocale?.();
      if (typeof refreshGitReviewLocale === 'function') {
        refreshGitReviewLocale();
      }
      if (drawer.isOpen()) {
        void drawer.refreshLocale?.();
      }
      void controller.refreshLocale?.();
    }));
  }

  if (ctx?.events?.on) {
    disposers.push(ctx.events.on(EVENT_VIEWER_MODE_CHANGED, (payload) => {
      if (disposed) return;
      if (payload?.requestedAction === 'toggle') {
        void controller.toggleCurrentMode();
      }
    }));

    disposers.push(ctx.events.on(EVENT_DIFF_OPENED, (payload) => {
      if (disposed) return;
      if (payload?.source === 'renderer') return;
      if (!currentSettings.enabled || currentSettings.enableGitDiff === false) return;
      void drawer.open({
        rootHint: payload?.rootHint || '',
        anchorHeaderEl: ctx.anchors.query('fileViewer.header')
      });
    }));

    disposers.push(ctx.events.on(EVENT_ARTIFACT_RESULT_ARCHIVED, (payload) => {
      if (disposed) return;
      artifactController.onArchivedEvent(payload);
    }));
  }

  if (ctx?.services?.provide) {
    disposers.push(ctx.services.provide('viewer', {
      toggleMode: () => controller.toggleCurrentMode(),
      switchToNative: () => controller.switchToNative(),
      switchToOmni: () => controller.switchToOmni(),
      openFileDiff: () => controller.openDiffForCurrent(),
      inspectCurrent: () => controller.refresh(),
      openDiffDrawer: (opts = {}) => drawer.open({
        ...(opts || {}),
        anchorHeaderEl: ctx.anchors.query('fileViewer.header')
      }),
      closeDiffDrawer: () => drawer.close(),
      openArtifactResult: (envelopeOrId, opts = {}) => artifactController.openResult(envelopeOrId, opts),
      listArtifactResults: (filters = {}) => artifactController.listResults(filters),
      closeArtifactResult: () => artifactController.closePanel(),
      getState: () => ({
        ...controller.getState(),
        drawerOpen: drawer.isOpen()
      })
    }));
  }

  if (ctx?.rightSidebar?.registerEntry) {
    const rsHandle = ctx.rightSidebar.registerEntry({
      id: 'git-review',
      label: { 'zh-CN': 'Git 变更审查', en: 'Git Review' },
      title: { 'zh-CN': '打开 Git 变更审查与快捷交付面板', en: 'Open Git Review & Quick Delivery Panel' },
      icon: '⎇',
      order: 40,
      panelTitle: { 'zh-CN': 'Git 变更审查', en: 'Git Review' },
      panelWidth: 420,
      render: (panelBodyEl) => mountGitReviewPanel({
        ctx,
        doc,
        t,
        panelBodyEl,
        getRepoHint: () => controller.getState()?.filePath || '',
        onLocaleRefreshReady: (fn) => {
          refreshGitReviewLocale = fn;
        }
      })
    });
    if (rsHandle?.dispose) {
      disposers.push(() => rsHandle.dispose());
    }

    const artifactRsHandle = ctx.rightSidebar.registerEntry({
      id: 'artifact-results',
      label: { 'zh-CN': 'Artifact 结果', en: 'Artifact Results' },
      title: { 'zh-CN': '打开 Handoff / 工具结果右侧分屏阅读器', en: 'Open Handoff / Tool Result Reader' },
      icon: '◫',
      order: 42,
      panelTitle: { 'zh-CN': 'Artifact 结果', en: 'Artifact Results' },
      panelWidth: 440,
      render: (panelBodyEl) => artifactController.mountPanel(panelBodyEl)
    });
    if (artifactRsHandle?.dispose) {
      disposers.push(() => artifactRsHandle.dispose());
    }
  }

  activeInstance = {
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const fn of disposers) {
        try { if (typeof fn === 'function') fn(); } catch {}
      }
      disposers.length = 0;
      contextMenu.dispose();
      artifactController.dispose();
      drawer.dispose();
      controller.dispose();
    }
  };

  return activeInstance;
}

function dispose() {
  if (activeInstance) {
    const inst = activeInstance;
    activeInstance = null;
    inst.dispose();
  }
}

function isMounted() {
  return Boolean(activeInstance);
}

module.exports = {
  mount,
  dispose,
  isMounted
};
