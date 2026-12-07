'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const HOST_ROOT = path.resolve(__dirname, '..');
const RENDERER_BUNDLE_PATH = path.join(HOST_ROOT, 'dist', 'host-renderer.js');
const { createMockDocument, createMockElement } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));

function createEnhancedDom() {
  const doc = createMockDocument([]);

  function enhanceEl(el) {
    if (!el || el.__enhanced) return el;
    el.__enhanced = true;
    el.scrollTop = 0;
    el.scrollLeft = 0;
    el.scrollHeight = 1600;
    el.clientHeight = 600;
    el.offsetTop = 0;
    el.isConnected = true;
    el.tabIndex = 0;
    el.focus = () => {};
    el.blur = () => {};
    el.getBoundingClientRect = () => ({
      top: 0, left: 0, right: 900, bottom: 600, width: 900, height: 600
    });
    const origAppend = el.appendChild;
    el.appendChild = (ch) => {
      enhanceEl(ch);
      return origAppend.call(el, ch);
    };
    const origInsert = el.insertBefore;
    el.insertBefore = (ch, ref) => {
      enhanceEl(ch);
      return origInsert.call(el, ch, ref);
    };
    const origAttachShadow = el.attachShadow;
    el.attachShadow = (init) => {
      const sr = origAttachShadow.call(el, init);
      enhanceEl(sr);
      sr.getElementById = (id) => sr.querySelector(`#${id}`);
      return sr;
    };
    return el;
  }

  const origCreateElement = doc.createElement;
  doc.createElement = (tag) => enhanceEl(origCreateElement.call(doc, tag));
  doc.createElementNS = (_ns, tag) => enhanceEl(origCreateElement.call(doc, tag));
  enhanceEl(doc.documentElement);
  enhanceEl(doc.head);
  enhanceEl(doc.body);
  return doc;
}

function bootHostRenderer({ updatesStatus, pluginsList, hostRestartNotice = null } = {}) {
  const doc = createEnhancedDom();
  const requests = [];
  const samplePlugins = pluginsList || [
    {
      id: 'agy-daddy.alpha',
      displayName: 'Alpha 插件',
      description: 'Alpha description',
      version: '1.0.0',
      enabled: true,
      trustLevel: 'official',
      settingsSchema: { fields: [{ key: 'optA', label: '选项 A', type: 'string', default: 'x' }] },
      settingsValues: { optA: 'x' }
    },
    {
      id: 'agy-daddy.beta',
      displayName: 'Beta 插件',
      description: 'Beta description',
      version: '1.2.0',
      enabled: true,
      trustLevel: 'official',
      settingsSchema: { fields: [{ key: 'optB', label: '选项 B', type: 'string', default: 'y' }] },
      settingsValues: { optB: 'y' }
    }
  ];

  const defaultUpdatesStatus = updatesStatus || {
    ok: true,
    hostVersion: '1.1.7',
    anchorsVersion: '1.0.0',
    installMode: 'npm-global',
    targets: {
      host: {
        id: 'host',
        status: 'available',
        currentVersion: '1.1.7',
        latestVersion: '1.1.8',
        installMode: 'npm-global'
      },
      'plugin:agy-daddy.alpha': {
        id: 'plugin:agy-daddy.alpha',
        status: 'available',
        currentVersion: '1.0.0',
        latestVersion: '2.0.0'
      },
      'plugin:agy-daddy.beta': {
        id: 'plugin:agy-daddy.beta',
        status: 'available',
        currentVersion: '1.2.0',
        latestVersion: '3.0.0'
      }
    },
    history: [
      { id: 'h1', targetId: 'host', targetType: 'host', outcome: 'up_to_date', at: '2026-11-30T01:00:00Z', message: 'Host checked' },
      { id: 'p1', targetId: 'plugin:agy-daddy.alpha', targetType: 'plugin', outcome: 'available', at: '2026-11-30T01:01:00Z', message: 'Plugin alpha update' }
    ],
    scheduler: { lastCheckedAt: '2026-11-30T02:00:00Z' }
  };

  const jsonResp = (data) => ({
    ok: true,
    status: 200,
    async text() { return JSON.stringify(data); },
    async json() { return data; }
  });

  const mockFetch = async (urlStr, opts = {}) => {
    const u = new URL(urlStr);
    const pathname = u.pathname;
    let body = null;
    if (opts.body) {
      try { body = JSON.parse(opts.body); } catch { body = opts.body; }
    }
    requests.push({ method: opts.method || 'GET', pathname, body });

    if (pathname === '/host/plugins' || pathname === '/host/manage/plugins') {
      return jsonResp({
        ok: true,
        plugins: samplePlugins,
        catalog: [],
        hostRestartNotice
      });
    }
    if (pathname === '/host/updates/status') {
      return jsonResp(defaultUpdatesStatus);
    }
    if (pathname === '/host/updates/check') {
      return jsonResp({
        ok: true,
        available: ['host', 'plugin:agy-daddy.alpha'],
        status: defaultUpdatesStatus,
        summary: {
          hostAvailable: true,
          pluginUpdateCount: 2
        }
      });
    }
    if (pathname === '/host/marketplace/sources') {
      return jsonResp({ ok: true, sources: [] });
    }
    return jsonResp({ ok: true });
  };

  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Promise,
    URL,
    Date,
    Math,
    JSON,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Error,
    RegExp,
    document: doc,
    navigator: { language: 'zh-CN' },
    fetch: mockFetch,
    requestAnimationFrame: (fn) => setTimeout(fn, 0),
    cancelAnimationFrame: (id) => clearTimeout(id),
    CustomEvent: class CustomEvent {
      constructor(type, init = {}) {
        this.type = type;
        this.detail = init.detail;
      }
    },
    MutationObserver: class MutationObserver {
      observe() {}
      disconnect() {}
    },
    __AGY_DADDY_BOOT_OPTIONS__: {
      document: doc,
      bridgePort: 45678,
      hostToken: 'test-host-token',
      fetch: mockFetch,
      plugins: samplePlugins,
      updateInfo: { hasUpdate: true, currentVersion: '1.1.7', latestVersion: '1.1.8' }
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;

  const bundle = fs.readFileSync(RENDERER_BUNDLE_PATH, 'utf8');
  vm.runInNewContext(bundle, sandbox, { filename: 'host-renderer.js' });

  const hostApi = sandbox.__AGYDaddyHost;
  assert.ok(hostApi, 'Host runtime API must mount on __AGYDaddyHost');

  const getModalShadow = () => {
    const hostEl = doc.getElementById('agy-daddy-host');
    return hostEl?.shadowRoot || null;
  };

  return { doc, sandbox, hostApi, requests, getModalShadow };
}

test('Host Item 1: auto-update only shows host status/history/checks and excludes plugin updates', async () => {
  const { hostApi, requests, getModalShadow } = bootHostRenderer({
    updatesStatus: {
      ok: true,
      hostVersion: '1.1.7',
      anchorsVersion: '1.0.0',
      installMode: 'npm-global',
      targets: {
        host: { id: 'host', status: 'up_to_date', currentVersion: '1.1.7', latestVersion: '1.1.7', installMode: 'npm-global' },
        'plugin:agy-daddy.alpha': { id: 'plugin:agy-daddy.alpha', status: 'available', currentVersion: '1.0.0', latestVersion: '2.0.0' }
      },
      history: [
        { id: 'h1', targetId: 'host', targetType: 'host', outcome: 'up_to_date', at: '2026-11-30T01:00:00Z', message: 'Host ok' },
        { id: 'p1', targetId: 'plugin:agy-daddy.alpha', targetType: 'plugin', outcome: 'available', at: '2026-11-30T01:01:00Z', message: 'Alpha update' }
      ]
    }
  });

  await hostApi.openSettings({ tab: 'plugins' });
  const sr = getModalShadow();
  const chip = sr.querySelector('#agy-host-update-entry-card .ag-chip:not([data-tone])') || sr.querySelector('#agy-host-update-entry-card');
  assert.ok(chip.textContent.includes('已是最新'), 'Host is up to date even when plugin updates exist');
  assert.equal(chip.textContent.includes('插件'), false, 'Auto-update entry must not show plugin update count');

  // Open auto-update detail view
  const entryRow = sr.querySelector('#agy-host-update-entry-card .settings-pref-row');
  entryRow.click();
  await new Promise((r) => setTimeout(r, 20));

  const detailSection = sr.querySelector('#agy-host-update-section');
  assert.ok(detailSection, 'Host update detail section rendered');
  assert.equal(detailSection.textContent.includes('plugin:agy-daddy.alpha'), false, 'Detail view must not include plugin target status');
  assert.equal(detailSection.textContent.includes('Alpha update'), false, 'Detail history must exclude plugin update history');
  assert.equal(sr.querySelector('#agy-update-all-btn'), null, 'Update All button must not exist in host update detail');

  // Click Check Updates -> targets must only request ['host'] and toast reports host state only
  const checkBtn = sr.querySelector('#agy-check-updates-btn');
  checkBtn.click();
  await new Promise((r) => setTimeout(r, 30));

  const checkReq = requests.find((r) => r.pathname === '/host/updates/check');
  assert.ok(checkReq, 'Check updates endpoint invoked');
  assert.deepEqual(checkReq.body?.targets, ['host'], 'Check updates must only query host target');
  const toastLayer = sr.querySelector('#agy-settings-toast-layer');
  assert.ok(toastLayer.textContent.includes('发现可用底座更新') || toastLayer.textContent.includes('已是最新'));
  assert.equal(toastLayer.textContent.includes('项插件'), false, 'Check toast must not mention plugin updates');

  hostApi.dispose();
});

test('AGYD-90 Stage 1: 亮暗双主题 WCAG AA 语义色、表单 A11y、矮视口弹窗与诊断页响应式回归门禁', () => {
  const css = fs.readFileSync(path.join(HOST_ROOT, 'src', 'renderer', 'styles.css'), 'utf8');
  assert.match(css, /--ag-text-warn:\s*#fbbf24/);
  assert.match(css, /--ag-text-danger:\s*#f87171/);
  assert.match(css, /--ag-text-warn:\s*#9a5400/);
  assert.match(css, /--ag-text-danger:\s*#b42318/);
  assert.match(css, /\.ag-t2-warn-box\b/);
  assert.match(css, /\.ag-ext-error-box\b/);
  assert.match(css, /\.ag-source-input\[aria-invalid="true"\]/);
  assert.match(css, /@media\s*\(max-height:\s*700px\),\s*\(max-width:\s*760px\)/);

  const { renderNotificationsTab } = require(path.join(HOST_ROOT, 'src', 'renderer', 'notifications-ui.js'));
  const nDoc = createEnhancedDom();
  const nBody = nDoc.createElement('div');
  renderNotificationsTab({
    doc: nDoc,
    body: nBody,
    hasBridge: true,
    loading: false,
    drafts: new Map(),
    notificationState: {
      enabled: true,
      subscribedEvents: ['turn_completed'],
      eventTypes: [{ id: 'turn_completed', label: '回合结束' }],
      channels: [{
        id: 'webhook',
        displayName: 'Webhook',
        builtIn: true,
        enabled: true,
        configSchema: {
          fields: [
            { key: 'url', label: '地址', type: 'string', required: true },
            { key: 'strict', label: '严格模式', type: 'boolean', default: false }
          ]
        }
      }],
      recentLogs: []
    },
    handlers: { onSaveGlobal: () => {}, onRefresh: () => {}, onSaveChannel: () => {}, onTestChannel: () => {}, onRender: () => {} }
  });
  assert.ok(nBody.querySelector('#agy-notify-global-toggle')?.getAttribute('aria-label'));
  assert.ok(nBody.querySelector('#agy-notify-enable-webhook')?.getAttribute('aria-label'));
  assert.equal(nBody.querySelector('label[for="agy-notify-field-webhook-url"]')?.tagName, 'LABEL');
  assert.ok(nBody.querySelector('#agy-notify-field-webhook-strict')?.getAttribute('aria-label'));
  assert.ok(nBody.querySelector('[aria-live="polite"]'));

  const { renderMarketplaceSourceModal } = require(path.join(HOST_ROOT, 'src', 'renderer', 'marketplace-sources-ui.js'));
  const mDoc = createEnhancedDom();
  const mWrap = mDoc.createElement('div');
  renderMarketplaceSourceModal({
    doc: mDoc,
    container: mWrap,
    hasBridge: true,
    modalState: {
      mode: 'add',
      type: 'github',
      config: { repo: '' },
      fieldErrors: { repo: '请填写 GitHub 仓库' },
      formError: '提交失败'
    },
    handlers: {}
  });
  const repoInput = mWrap.querySelector('#agy-source-field-repo');
  assert.equal(repoInput?.getAttribute('aria-invalid'), 'true');
  assert.equal(repoInput?.getAttribute('aria-describedby'), 'agy-source-field-repo-error');
  assert.equal(mWrap.querySelector('#agy-source-field-repo-error')?.getAttribute('role'), 'alert');
  assert.equal(mWrap.querySelector('#agy-source-modal-form-error')?.getAttribute('role'), 'alert');

  const { renderDiagnosticsPageHtml } = require(path.join(HOST_ROOT, 'src', 'core', 'diagnostics-page.js'));
  const diagHtml = renderDiagnosticsPageHtml({ port: 39481, canRelaunch: true });
  assert.match(diagHtml, /\.table-wrap\s*\{/);
  assert.match(diagHtml, /prefers-reduced-motion:\s*reduce/);
  assert.match(diagHtml, /:focus-visible/);
});

test('Host Item 2 & 3: restart/alert banners render in floating toast layer, back button sits in sticky header, and scroll positions stay isolated', async () => {
  const { hostApi, getModalShadow } = bootHostRenderer({
    hostRestartNotice: { required: true, reason: 'launch_args', message: '更新已完成，需要重启 Antigravity 才能生效' }
  });

  await hostApi.openSettings({ tab: 'plugins' });
  await new Promise((r) => setTimeout(r, 30));
  const sr = getModalShadow();

  const stickyHeader = sr.querySelector('#agy-settings-sticky-header');
  const stickySlot = sr.querySelector('#agy-settings-sticky-inner');
  const toastLayer = sr.querySelector('#agy-settings-toast-layer');
  const scrollEl = sr.querySelector('#agy-settings-scroll');
  assert.ok(stickyHeader && stickySlot && toastLayer && scrollEl);

  // Restart notice is in floating toast layer, not in flow body
  const restartToast = toastLayer.querySelector('#agy-host-restart-banner');
  assert.ok(restartToast, 'Restart notice must mount inside floating #agy-settings-toast-layer');
  assert.equal(scrollEl.querySelector('#agy-host-restart-banner'), null, 'Restart notice must NOT sit inside scrollable body');

  // Scroll Host home to 120
  scrollEl.scrollTop = 120;
  scrollEl.dispatchEvent({ type: 'scroll', target: scrollEl });

  // Open Alpha plugin detail -> Alpha starts at 0 and sticky breadcrumb mounts "< 返回插件列表"
  const alphaRow = sr.querySelector('[data-plugin-open-detail="agy-daddy.alpha"]');
  assert.ok(alphaRow, 'Alpha plugin detail trigger rendered');
  alphaRow.click();
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(scrollEl.scrollTop, 0, 'Entering plugin detail starts at top (0)');
  const backBtn = stickySlot.querySelector('#agy-detail-back-btn');
  assert.ok(backBtn && backBtn.textContent.includes('返回插件列表'), 'Back button must mount inside sticky header slot #agy-settings-sticky-inner');
  assert.equal(scrollEl.querySelector('#agy-detail-back-btn'), null, 'Back button must NOT be in scroll body');

  // Scroll Alpha detail to bottom (480), then click back to Host
  scrollEl.scrollTop = 480;
  scrollEl.dispatchEvent({ type: 'scroll', target: scrollEl });
  backBtn.click();
  await new Promise((r) => setTimeout(r, 20));

  // Host retains its own scrollTop (120), NOT Alpha's 480; going back into Alpha restores 480; Beta starts at 0
  assert.equal(scrollEl.scrollTop, 120, 'Host must restore its own scroll position (120) instead of staying at plugin 480');

  const alphaRowAgain = sr.querySelector('[data-plugin-open-detail="agy-daddy.alpha"]');
  alphaRowAgain.click();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(scrollEl.scrollTop, 480, 'Re-entering Alpha plugin restores Alpha saved scrollTop 480');

  stickySlot.querySelector('#agy-detail-back-btn').click();
  await new Promise((r) => setTimeout(r, 20));
  const betaRow = sr.querySelector('[data-plugin-open-detail="agy-daddy.beta"]');
  betaRow.click();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(scrollEl.scrollTop, 0, 'Entering another plugin Beta starts at 0');

  hostApi.dispose();
});

test('AGYD-90 Stage 1: 亮暗双主题 WCAG AA 语义色、表单 A11y、矮视口弹窗与诊断页响应式回归门禁', () => {
  const css = fs.readFileSync(path.join(HOST_ROOT, 'src', 'renderer', 'styles.css'), 'utf8');
  assert.match(css, /--ag-text-warn:\s*#fbbf24/);
  assert.match(css, /--ag-text-danger:\s*#f87171/);
  assert.match(css, /--ag-text-warn:\s*#9a5400/);
  assert.match(css, /--ag-text-danger:\s*#b42318/);
  assert.match(css, /\.ag-t2-warn-box\b/);
  assert.match(css, /\.ag-ext-error-box\b/);
  assert.match(css, /\.ag-source-input\[aria-invalid="true"\]/);
  assert.match(css, /@media\s*\(max-height:\s*700px\),\s*\(max-width:\s*760px\)/);

  const { renderNotificationsTab } = require(path.join(HOST_ROOT, 'src', 'renderer', 'notifications-ui.js'));
  const nDoc = createEnhancedDom();
  const nBody = nDoc.createElement('div');
  renderNotificationsTab({
    doc: nDoc,
    body: nBody,
    hasBridge: true,
    loading: false,
    drafts: new Map(),
    notificationState: {
      enabled: true,
      subscribedEvents: ['turn_completed'],
      eventTypes: [{ id: 'turn_completed', label: '回合结束' }],
      channels: [{
        id: 'webhook',
        displayName: 'Webhook',
        builtIn: true,
        enabled: true,
        configSchema: {
          fields: [
            { key: 'url', label: '地址', type: 'string', required: true },
            { key: 'strict', label: '严格模式', type: 'boolean', default: false }
          ]
        }
      }],
      recentLogs: []
    },
    handlers: { onSaveGlobal: () => {}, onRefresh: () => {}, onSaveChannel: () => {}, onTestChannel: () => {}, onRender: () => {} }
  });
  assert.ok(nBody.querySelector('#agy-notify-global-toggle')?.getAttribute('aria-label'));
  assert.ok(nBody.querySelector('#agy-notify-enable-webhook')?.getAttribute('aria-label'));
  assert.equal(nBody.querySelector('label[for="agy-notify-field-webhook-url"]')?.tagName, 'LABEL');
  assert.ok(nBody.querySelector('#agy-notify-field-webhook-strict')?.getAttribute('aria-label'));
  assert.ok(nBody.querySelector('[aria-live="polite"]'));

  const { renderMarketplaceSourceModal } = require(path.join(HOST_ROOT, 'src', 'renderer', 'marketplace-sources-ui.js'));
  const mDoc = createEnhancedDom();
  const mWrap = mDoc.createElement('div');
  renderMarketplaceSourceModal({
    doc: mDoc,
    container: mWrap,
    hasBridge: true,
    modalState: {
      mode: 'add',
      type: 'github',
      config: { repo: '' },
      fieldErrors: { repo: '请填写 GitHub 仓库' },
      formError: '提交失败'
    },
    handlers: {}
  });
  const repoInput = mWrap.querySelector('#agy-source-field-repo');
  assert.equal(repoInput?.getAttribute('aria-invalid'), 'true');
  assert.equal(repoInput?.getAttribute('aria-describedby'), 'agy-source-field-repo-error');
  assert.equal(mWrap.querySelector('#agy-source-field-repo-error')?.getAttribute('role'), 'alert');
  assert.equal(mWrap.querySelector('#agy-source-modal-form-error')?.getAttribute('role'), 'alert');

  const { renderDiagnosticsPageHtml } = require(path.join(HOST_ROOT, 'src', 'core', 'diagnostics-page.js'));
  const diagHtml = renderDiagnosticsPageHtml({ port: 39481, canRelaunch: true });
  assert.match(diagHtml, /\.table-wrap\s*\{/);
  assert.match(diagHtml, /prefers-reduced-motion:\s*reduce/);
  assert.match(diagHtml, /:focus-visible/);
});

test('Host Item 4: clicking top-right agy-daddy button (#agy-btn-settings) always lands on host home', async () => {
  const { hostApi, getModalShadow } = bootHostRenderer();

  // Open directly into a plugin detail + closed state
  await hostApi.openSettings({ tab: 'plugins', pluginId: 'agy-daddy.alpha' });
  await new Promise((r) => setTimeout(r, 30));
  const sr = getModalShadow();
  const settingsBtn = sr.querySelector('#agy-btn-settings');
  assert.ok(settingsBtn, 'Top-right #agy-btn-settings button rendered');
  const stickySlot = sr.querySelector('#agy-settings-sticky-inner');
  assert.ok(stickySlot.querySelector('#agy-detail-back-btn'), 'Started inside Alpha plugin detail');

  // Clicking #agy-btn-settings while inside plugin detail jumps back to host home instead of closing
  settingsBtn.click();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(sr.querySelector('#agy-settings-modal-backdrop').hidden, false, 'Modal stays open when returning to host home');
  assert.equal(stickySlot.querySelector('#agy-detail-back-btn'), null, 'Clicking top-right entry inside plugin detail returns to host home');
  assert.ok(sr.querySelector('#agy-host-update-entry-card'), 'Host home view is visible');

  // Clicking #agy-btn-settings while already on host home closes the modal
  settingsBtn.click();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(sr.querySelector('#agy-settings-modal-backdrop').hidden, true, 'Clicking top-right entry on host home closes settings');

  // Simulate user opening settings to Appearance tab or Plugin subview, closing it, then clicking #agy-btn-settings again
  await hostApi.openSettings({ tab: 'appearance' });
  await new Promise((r) => setTimeout(r, 20));
  hostApi.closeSettings();
  assert.equal(sr.querySelector('#agy-settings-modal-backdrop').hidden, true);

  settingsBtn.click();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(sr.querySelector('#agy-settings-modal-backdrop').hidden, false, 'Re-opened settings via top-right entry');
  assert.ok(sr.querySelector('#agy-host-update-entry-card'), 'Re-opening from top-right entry always resets to host plugins home tab');
  assert.equal(stickySlot.querySelector('#agy-detail-back-btn'), null, 'Re-opening from top-right entry clears selected plugin');

  hostApi.dispose();
});

test('AGYD-90 Stage 1: 亮暗双主题 WCAG AA 语义色、表单 A11y、矮视口弹窗与诊断页响应式回归门禁', () => {
  const css = fs.readFileSync(path.join(HOST_ROOT, 'src', 'renderer', 'styles.css'), 'utf8');
  assert.match(css, /--ag-text-warn:\s*#fbbf24/);
  assert.match(css, /--ag-text-danger:\s*#f87171/);
  assert.match(css, /--ag-text-warn:\s*#9a5400/);
  assert.match(css, /--ag-text-danger:\s*#b42318/);
  assert.match(css, /\.ag-t2-warn-box\b/);
  assert.match(css, /\.ag-ext-error-box\b/);
  assert.match(css, /\.ag-source-input\[aria-invalid="true"\]/);
  assert.match(css, /@media\s*\(max-height:\s*700px\),\s*\(max-width:\s*760px\)/);

  const { renderNotificationsTab } = require(path.join(HOST_ROOT, 'src', 'renderer', 'notifications-ui.js'));
  const nDoc = createEnhancedDom();
  const nBody = nDoc.createElement('div');
  renderNotificationsTab({
    doc: nDoc,
    body: nBody,
    hasBridge: true,
    loading: false,
    drafts: new Map(),
    notificationState: {
      enabled: true,
      subscribedEvents: ['turn_completed'],
      eventTypes: [{ id: 'turn_completed', label: '回合结束' }],
      channels: [{
        id: 'webhook',
        displayName: 'Webhook',
        builtIn: true,
        enabled: true,
        configSchema: {
          fields: [
            { key: 'url', label: '地址', type: 'string', required: true },
            { key: 'strict', label: '严格模式', type: 'boolean', default: false }
          ]
        }
      }],
      recentLogs: []
    },
    handlers: { onSaveGlobal: () => {}, onRefresh: () => {}, onSaveChannel: () => {}, onTestChannel: () => {}, onRender: () => {} }
  });
  assert.ok(nBody.querySelector('#agy-notify-global-toggle')?.getAttribute('aria-label'));
  assert.ok(nBody.querySelector('#agy-notify-enable-webhook')?.getAttribute('aria-label'));
  assert.equal(nBody.querySelector('label[for="agy-notify-field-webhook-url"]')?.tagName, 'LABEL');
  assert.ok(nBody.querySelector('#agy-notify-field-webhook-strict')?.getAttribute('aria-label'));
  assert.ok(nBody.querySelector('[aria-live="polite"]'));

  const { renderMarketplaceSourceModal } = require(path.join(HOST_ROOT, 'src', 'renderer', 'marketplace-sources-ui.js'));
  const mDoc = createEnhancedDom();
  const mWrap = mDoc.createElement('div');
  renderMarketplaceSourceModal({
    doc: mDoc,
    container: mWrap,
    hasBridge: true,
    modalState: {
      mode: 'add',
      type: 'github',
      config: { repo: '' },
      fieldErrors: { repo: '请填写 GitHub 仓库' },
      formError: '提交失败'
    },
    handlers: {}
  });
  const repoInput = mWrap.querySelector('#agy-source-field-repo');
  assert.equal(repoInput?.getAttribute('aria-invalid'), 'true');
  assert.equal(repoInput?.getAttribute('aria-describedby'), 'agy-source-field-repo-error');
  assert.equal(mWrap.querySelector('#agy-source-field-repo-error')?.getAttribute('role'), 'alert');
  assert.equal(mWrap.querySelector('#agy-source-modal-form-error')?.getAttribute('role'), 'alert');

  const { renderDiagnosticsPageHtml } = require(path.join(HOST_ROOT, 'src', 'core', 'diagnostics-page.js'));
  const diagHtml = renderDiagnosticsPageHtml({ port: 39481, canRelaunch: true });
  assert.match(diagHtml, /\.table-wrap\s*\{/);
  assert.match(diagHtml, /prefers-reduced-motion:\s*reduce/);
  assert.match(diagHtml, /:focus-visible/);
});

test('Host Toast Centering, Enum Switch Toggle & Localized Field Probe', async () => {
  const cssSrc = fs.readFileSync(path.join(HOST_ROOT, 'src', 'renderer', 'styles.css'), 'utf8');
  assert.match(cssSrc, /\.ag-toast-layer\s*\{[^}]*left:\s*50%;[^}]*transform:\s*translateX\(-50%\);/s, 'Toast layer must center horizontally');
  assert.match(cssSrc, /\.ag-toast-layer\s*\{[^}]*max-width:\s*min\(460px,\s*calc\(100%\s*-\s*136px\)\);/s, 'Toast layer must reserve horizontal margin from close button');

  const switchPlugin = {
    id: 'agy-daddy.sidebar',
    displayName: '侧边栏增强',
    description: 'Switch test',
    version: '1.1.1',
    enabled: true,
    trustLevel: 'T0',
    settingsSchema: {
      fields: [
        {
          key: 'viewMode',
          type: 'enum',
          control: 'switch',
          default: 'enhanced',
          label: { 'zh-CN': '侧边栏显示模式', en: 'Sidebar view mode' },
          options: [
            { value: 'enhanced', label: { 'zh-CN': '增强视图', en: 'Enhanced View' } },
            { value: 'native', label: { 'zh-CN': '原生视图', en: 'Native View' } }
          ]
        },
        {
          key: 'worktreeBasePath',
          type: 'string',
          default: '',
          label: { 'zh-CN': '新建 Worktree 路径', en: 'New Worktree Base Path' },
          probe: { command: 'sidebar.validate-worktree-path', runOnOpen: true, buttonLabel: { 'zh-CN': '校验路径', en: 'Validate Path' } }
        },
        {
          key: 'fontSize',
          type: 'number',
          control: 'slider',
          default: 13,
          min: 11,
          max: 18,
          step: 1,
          unit: 'px',
          label: { 'zh-CN': '增强视图字号', en: 'Enhanced view font size' },
          preview: {
            kind: 'typography-list',
            title: { 'zh-CN': '实时效果预览', en: 'Live Preview' },
            items: [
              { role: 'group', label: { 'zh-CN': '工作分组', en: 'Workspace Group' }, meta: '2' },
              { role: 'project', label: 'agy-daddy', meta: 'main' },
              { role: 'session', label: { 'zh-CN': '示例会话', en: 'Sample Session' }, meta: '12m', active: true }
            ]
          }
        }
      ]
    },
    settingsValues: { viewMode: 'enhanced', worktreeBasePath: '', fontSize: 13 }
  };

  const savedPatches = [];
  const probePayloads = [];
  const doc = createEnhancedDom();
  const jsonResp = (data) => ({
    ok: true,
    status: 200,
    async text() { return JSON.stringify(data); },
    async json() { return data; }
  });
  const mockFetch = async (urlStr, opts = {}) => {
    const pathname = new URL(urlStr).pathname;
    const body = opts.body ? JSON.parse(opts.body) : {};
    if (pathname === '/host/plugins') {
      return jsonResp({ ok: true, plugins: [switchPlugin], catalog: [] });
    }
    if (pathname === '/host/updates/status') {
      return jsonResp({ ok: true, hostVersion: '1.1.7', targets: { host: { id: 'host', status: 'up_to_date' } } });
    }
    if (pathname === '/host/settings') {
      savedPatches.push(body);
      switchPlugin.settingsValues = { ...switchPlugin.settingsValues, ...(body.values || {}) };
      return jsonResp({ ok: true, values: switchPlugin.settingsValues });
    }
    if (pathname === '/host/commands/run') {
      probePayloads.push(body);
      const loc = body.args?.[0]?.locale || 'zh-CN';
      return jsonResp({
        ok: true,
        result: {
          found: true,
          path: '',
          message: loc === 'en' ? 'English probe message' : '中文探针消息'
        }
      });
    }
    return jsonResp({ ok: true });
  };

  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Promise,
    URL,
    Date,
    Math,
    JSON,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Error,
    RegExp,
    document: doc,
    navigator: { language: 'en-US' },
    fetch: mockFetch,
    requestAnimationFrame: (fn) => setTimeout(fn, 0),
    cancelAnimationFrame: (id) => clearTimeout(id),
    CustomEvent: class CustomEvent { constructor(t, i = {}) { this.type = t; this.detail = i.detail; } },
    MutationObserver: class MutationObserver { observe() {} disconnect() {} },
    __AGY_DADDY_BOOT_OPTIONS__: {
      document: doc,
      bridgePort: 45679,
      hostToken: 'test-host-token',
      locale: 'en',
      fetch: mockFetch,
      plugins: [switchPlugin]
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;

  vm.runInNewContext(fs.readFileSync(RENDERER_BUNDLE_PATH, 'utf8'), sandbox, { filename: 'host-renderer.js' });
  const hostApi = sandbox.__AGYDaddyHost;
  await hostApi.openSettings({ tab: 'plugins', pluginId: 'agy-daddy.sidebar' });
  await new Promise((r) => setTimeout(r, 40));

  const sr = doc.getElementById('agy-daddy-host').shadowRoot;
  const switchWrap = sr.querySelector('[data-setting-control="switch"][data-setting-key="viewMode"]');
  assert.ok(switchWrap, 'Enum field with control=switch must render .ag-enum-switch');
  assert.equal(sr.querySelector('select[data-setting-key="viewMode"]'), null, 'Dropdown <select> must not render when control=switch');

  const input = switchWrap.querySelector('input[role="switch"]');
  assert.ok(input, 'Switch renders accessible checkbox role="switch"');
  assert.equal(input.checked, true);
  assert.equal(input.getAttribute('aria-checked'), 'true');
  assert.equal(switchWrap.querySelector('[data-option-value="enhanced"]').getAttribute('data-active'), 'true');
  assert.equal(switchWrap.querySelector('[data-option-value="native"]').getAttribute('data-active'), 'false');

  // Toggle to native
  input.checked = false;
  input.dispatchEvent({ type: 'change', target: input });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(input.getAttribute('aria-checked'), 'false');
  assert.equal(switchWrap.querySelector('[data-option-value="native"]').getAttribute('data-active'), 'true');
  assert.equal(savedPatches.some((p) => p.values?.viewMode === 'native'), true, 'Toggling switch off saves native viewMode');

  // Click Enhanced label -> toggles back to enhanced
  switchWrap.querySelector('[data-option-value="enhanced"]').click();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(input.checked, true);
  assert.equal(savedPatches.some((p) => p.values?.viewMode === 'enhanced'), true, 'Clicking on-option label saves enhanced viewMode');

  // Verify runFieldProbe passed locale='en' and rendered English message
  assert.ok(probePayloads.length >= 1, 'Field probe ran on open');
  assert.equal(probePayloads[0].args?.[0]?.locale, 'en');
  assert.equal(sr.querySelector('[data-field-probe-key="worktreeBasePath"]')?.textContent, 'English probe message');

  // Verify number slider & live typography preview
  const sliderInput = sr.querySelector('input.ag-range-slider[data-setting-key="fontSize"]');
  const previewBox = sr.querySelector('[data-field-preview="fontSize"]');
  const previewBadge = sr.querySelector('[data-preview-size-badge="fontSize"]');
  assert.ok(sliderInput && sliderInput.type === 'range', 'Number field with control=slider must render <input type="range">');
  assert.ok(previewBox && previewBadge, 'Preview typography-list must render in plugin settings page');
  assert.equal(previewBox.style.getPropertyValue('--ag-preview-font-size'), '13px');
  assert.equal(previewBadge.textContent, '13px (Default)');

  // Live input updates preview CSS variable & badge immediately without saving yet
  sliderInput.value = '16';
  sliderInput.dispatchEvent({ type: 'input', target: sliderInput });
  assert.equal(previewBox.style.getPropertyValue('--ag-preview-font-size'), '16px');
  assert.equal(previewBadge.textContent, '16px');
  assert.equal(sr.querySelector('[data-setting-slider-value="fontSize"]')?.textContent, '16px');

  // Change commits the value and renders Reset button when non-default
  sliderInput.dispatchEvent({ type: 'change', target: sliderInput });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(savedPatches.some((p) => p.values?.fontSize === 16), true, 'Slider change saves fontSize');
  const resetBtn = sr.querySelector('[data-slider-reset="fontSize"]');
  assert.ok(resetBtn, 'Reset button renders when fontSize differs from default');
  resetBtn.click();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(savedPatches.some((p) => p.values?.fontSize === 13), true, 'Clicking reset restores default fontSize=13');

  hostApi.dispose();
});

test('AGYD-90 Stage 1: 亮暗双主题 WCAG AA 语义色、表单 A11y、矮视口弹窗与诊断页响应式回归门禁', () => {
  const css = fs.readFileSync(path.join(HOST_ROOT, 'src', 'renderer', 'styles.css'), 'utf8');
  assert.match(css, /--ag-text-warn:\s*#fbbf24/);
  assert.match(css, /--ag-text-danger:\s*#f87171/);
  assert.match(css, /--ag-text-warn:\s*#9a5400/);
  assert.match(css, /--ag-text-danger:\s*#b42318/);
  assert.match(css, /\.ag-t2-warn-box\b/);
  assert.match(css, /\.ag-ext-error-box\b/);
  assert.match(css, /\.ag-source-input\[aria-invalid="true"\]/);
  assert.match(css, /@media\s*\(max-height:\s*700px\),\s*\(max-width:\s*760px\)/);

  const { renderNotificationsTab } = require(path.join(HOST_ROOT, 'src', 'renderer', 'notifications-ui.js'));
  const nDoc = createEnhancedDom();
  const nBody = nDoc.createElement('div');
  renderNotificationsTab({
    doc: nDoc,
    body: nBody,
    hasBridge: true,
    loading: false,
    drafts: new Map(),
    notificationState: {
      enabled: true,
      subscribedEvents: ['turn_completed'],
      eventTypes: [{ id: 'turn_completed', label: '回合结束' }],
      channels: [{
        id: 'webhook',
        displayName: 'Webhook',
        builtIn: true,
        enabled: true,
        configSchema: {
          fields: [
            { key: 'url', label: '地址', type: 'string', required: true },
            { key: 'strict', label: '严格模式', type: 'boolean', default: false }
          ]
        }
      }],
      recentLogs: []
    },
    handlers: { onSaveGlobal: () => {}, onRefresh: () => {}, onSaveChannel: () => {}, onTestChannel: () => {}, onRender: () => {} }
  });
  assert.ok(nBody.querySelector('#agy-notify-global-toggle')?.getAttribute('aria-label'));
  assert.ok(nBody.querySelector('#agy-notify-enable-webhook')?.getAttribute('aria-label'));
  assert.equal(nBody.querySelector('label[for="agy-notify-field-webhook-url"]')?.tagName, 'LABEL');
  assert.ok(nBody.querySelector('#agy-notify-field-webhook-strict')?.getAttribute('aria-label'));
  assert.ok(nBody.querySelector('[aria-live="polite"]'));

  const { renderMarketplaceSourceModal } = require(path.join(HOST_ROOT, 'src', 'renderer', 'marketplace-sources-ui.js'));
  const mDoc = createEnhancedDom();
  const mWrap = mDoc.createElement('div');
  renderMarketplaceSourceModal({
    doc: mDoc,
    container: mWrap,
    hasBridge: true,
    modalState: {
      mode: 'add',
      type: 'github',
      config: { repo: '' },
      fieldErrors: { repo: '请填写 GitHub 仓库' },
      formError: '提交失败'
    },
    handlers: {}
  });
  const repoInput = mWrap.querySelector('#agy-source-field-repo');
  assert.equal(repoInput?.getAttribute('aria-invalid'), 'true');
  assert.equal(repoInput?.getAttribute('aria-describedby'), 'agy-source-field-repo-error');
  assert.equal(mWrap.querySelector('#agy-source-field-repo-error')?.getAttribute('role'), 'alert');
  assert.equal(mWrap.querySelector('#agy-source-modal-form-error')?.getAttribute('role'), 'alert');

  const { renderDiagnosticsPageHtml } = require(path.join(HOST_ROOT, 'src', 'core', 'diagnostics-page.js'));
  const diagHtml = renderDiagnosticsPageHtml({ port: 39481, canRelaunch: true });
  assert.match(diagHtml, /\.table-wrap\s*\{/);
  assert.match(diagHtml, /prefers-reduced-motion:\s*reduce/);
  assert.match(diagHtml, /:focus-visible/);
});
