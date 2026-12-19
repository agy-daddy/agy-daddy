'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const hostI18n = require('../src/renderer/host-i18n');
const { renderDiagnosticsPageHtml, registerStandaloneDiagnostics } = require('../src/core/diagnostics-page');
const { createHostRuntime } = require('../src/renderer/host-runtime');
const { createMockDocument, createMockElement } = require('../sdk/mock-harness');
const { mountExternalAgentsPanel } = require('../src/renderer/external-agents-ui');
const { renderNotificationsTab } = require('../src/renderer/notifications-ui');
const {
  formatPermissionLabel,
  formatIsolationLabel,
  renderPluginPermissionsSection
} = require('../src/renderer/plugin-permissions-ui');
const {
  getSourceTypeLabel,
  formatMarketplaceSourceError,
  validateSourceDraftLocally,
  renderMarketplaceSourcesView,
  renderMarketplaceSourceModal,
  renderCrossSourceConfirmBox
} = require('../src/renderer/marketplace-sources-ui');
const { validateTargetAppPath } = require('../src/core/lifecycle');
const { main: cliMain } = require('../src/cli');

function buildHostDomEnv() {
  const doc = createMockDocument([]);
  const topbar = createMockElement('div', doc);
  topbar.className = 'topbar-right';
  doc.body.appendChild(topbar);
  return { doc, topbar };
}

function collectText(node) {
  if (!node) return '';
  const own = String(node.textContent || '');
  const children = Array.isArray(node.children) ? node.children : [];
  if (children.length === 0) return own;
  return [own, ...children.map(collectText)].filter(Boolean).join(' ');
}

test('host-runtime dynamically switches 1.2.1 UI (targetAppPath, overflow, tabs, notifications, external-agents) via state:host.locale@1', async () => {
  const { doc } = buildHostDomEnv();
  const host = createHostRuntime({
    document: doc,
    window: { location: { href: 'http://127.0.0.1/' } },
    locale: 'zh-CN',
    hostSettings: {
      targetAppPath: '/Applications/Antigravity.app',
      targetAppPathEffective: '/Applications/Antigravity.app',
      targetAppPathSource: 'settings'
    }
  });

  await host.openSettings({ tab: 'appearance' });

  const hostEl = doc.getElementById('agy-daddy-host');
  const shadow = hostEl.shadowRoot;
  assert.ok(shadow);

  // Initial zh-CN assertions
  assert.equal(shadow.querySelector('#agy-tab-plugins').textContent, '通用');
  assert.equal(shadow.querySelector('#agy-tab-appearance').textContent, '外观');
  assert.equal(shadow.querySelector('#agy-tab-notifications').textContent, '通知');
  assert.equal(shadow.querySelector('#agy-topbar-overflow-btn').getAttribute('title'), '更多顶栏插件');
  assert.match(shadow.querySelector('#agy-target-app-path-source').textContent, /当前生效来源：宿主设置/);
  assert.equal(shadow.querySelector('#agy-target-app-path-save-btn').textContent, '保存');
  assert.equal(shadow.querySelector('#agy-target-app-path-reset-btn').textContent, '恢复默认');

  // Switch to en via state:host.locale@1
  host.setStickyState('state:host.locale@1', { locale: 'en' });

  assert.equal(shadow.querySelector('#agy-tab-plugins').textContent, 'General');
  assert.equal(shadow.querySelector('#agy-tab-appearance').textContent, 'Appearance');
  assert.equal(shadow.querySelector('#agy-tab-notifications').textContent, 'Notifications');
  assert.equal(shadow.querySelector('#agy-topbar-overflow-btn').getAttribute('title'), 'More topbar plugins');
  assert.equal(shadow.querySelector('#agy-topbar-overflow-menu').querySelector('.ag-panel-title').textContent, 'More Topbar Plugins');
  assert.match(shadow.querySelector('#agy-target-app-path-source').textContent, /Active source: Host Settings/);
  assert.equal(shadow.querySelector('#agy-target-app-path-save-btn').textContent, 'Save');
  assert.equal(shadow.querySelector('#agy-target-app-path-reset-btn').textContent, 'Reset Default');

  // Verify null-byte error in en
  const targetInput = shadow.querySelector('#agy-target-app-path-input');
  targetInput.value = '/bad/\0path';
  shadow.querySelector('#agy-target-app-path-save-btn').click();
  await new Promise((r) => setTimeout(r, 10));
  const errEl = shadow.querySelector('#agy-target-app-path-error');
  assert.ok(errEl);
  assert.match(errEl.textContent, /Target client path cannot contain null bytes/);

  // Verify notifications tab in en
  shadow.querySelector('#agy-tab-notifications').click();
  const notifyPanel = shadow.querySelector('#agy-notifications-panel');
  assert.ok(notifyPanel);
  assert.match(collectText(notifyPanel), /Task Status Notifications/);
  assert.doesNotMatch(collectText(notifyPanel), /任务状态通知/);

  // Switch back to zh-CN
  host.setStickyState('state:host.locale@1', { locale: 'zh-CN' });
  assert.equal(shadow.querySelector('#agy-tab-notifications').textContent, '通知');
  assert.match(collectText(shadow.querySelector('#agy-notifications-panel')), /任务状态通知/);

  if (typeof host.dispose === 'function') host.dispose();
  else if (typeof host.destroy === 'function') host.destroy();
});

test('external-agents-ui prioritizes locale for pickLabel, pickSteps, formatStatusLabel, and live subscribeLocale', () => {
  const doc = createMockDocument([]);
  const panel = createMockElement('div', doc);
  doc.body.appendChild(panel);

  let localeCb = null;
  const dispose = mountExternalAgentsPanel(panel, {
    doc,
    locale: 'en-US',
    subscribeLocale: (fn) => {
      localeCb = fn;
      return () => { localeCb = null; };
    },
    initialAdapters: [
      {
        id: 'codex',
        fullId: 'agy-daddy.plugin-codex-agent:codex',
        displayName: { 'zh-CN': 'Codex 代理', en: 'Codex Agent' },
        availability: { checked: true, available: false, command: 'codex', configBinPathKey: 'binPath' },
        installGuide: {
          title: { 'zh-CN': '未安装 Codex', en: 'Codex CLI Missing' },
          summary: { 'zh-CN': '请先安装 Codex CLI', en: 'Please install Codex CLI first.' },
          command: 'npm i -g @openai/codex',
          steps: {
            'zh-CN': ['步骤一：运行安装命令', '步骤二：点击重新检测'],
            en: ['Step 1: Run install command', 'Step 2: Click Recheck']
          }
        }
      }
    ],
    initialSession: { sessionId: 's1', status: 'running', outputText: '' },
    saveBinPath: async () => ({ ok: true })
  });

  const enText = collectText(panel);
  assert.match(enText, /External Agent Runtime/);
  assert.match(enText, /Codex Agent \(agy-daddy\.plugin-codex-agent:codex\)/);
  assert.match(enText, /Codex CLI Missing/);
  assert.match(enText, /Step 1: Run install command/);
  assert.match(enText, /Running\.\.\./);
  assert.doesNotMatch(enText, /未安装 Codex|步骤一|运行中/);

  // Live switch to zh-CN
  assert.equal(typeof localeCb, 'function');
  localeCb({ locale: 'zh-CN' });
  const zhText = collectText(panel);
  assert.match(zhText, /外部 Agent 运行时/);
  assert.match(zhText, /Codex 代理 \(agy-daddy\.plugin-codex-agent:codex\)/);
  assert.match(zhText, /未安装 Codex/);
  assert.match(zhText, /步骤一：运行安装命令/);
  assert.match(zhText, /运行中\.\.\./);

  dispose();
});

test('notifications-ui, plugin-permissions-ui, and marketplace-sources-ui render complete English UI when locale=en', () => {
  const doc = createMockDocument([]);

  // 1. notifications-ui
  const nBody = createMockElement('div', doc);
  renderNotificationsTab({
    doc,
    body: nBody,
    locale: 'en',
    hasBridge: true,
    loading: false,
    notificationState: {
      enabled: true,
      subscribedEvents: ['turn_completed'],
      eventTypes: [
        { id: 'turn_completed', label: '回合结束' },
        { id: 'error', label: '执行出错' }
      ],
      channels: [
        {
          id: 'bark',
          displayName: 'Bark',
          builtIn: true,
          enabled: true,
          configSchema: { fields: [{ key: 'token', label: 'Token', secret: true }] },
          secretState: { token: true }
        }
      ],
      recentLogs: [{ channelId: 'bark', eventType: 'turn_completed', ok: true, statusCode: 200 }]
    },
    drafts: new Map(),
    handlers: { onRefresh: () => {}, onRender: () => {}, onSaveGlobal: () => {}, onSaveChannel: () => {}, onTestChannel: () => {} }
  });
  const nText = collectText(nBody);
  assert.match(nText, /Task Status Notifications/);
  assert.match(nText, /Turn Completed/);
  assert.match(nText, /Save Config/);
  assert.match(nText, /Send Test/);

  // 2. plugin-permissions-ui
  assert.equal(formatPermissionLabel('dom:read', 'en'), 'Read page content');
  assert.equal(formatIsolationLabel({ permissionModel: 'enforced', nodeIsolation: 'worker' }, {}, 'en'), 'Isolated Worker (Enforced)');
  const permSection = renderPluginPermissionsSection(doc, {
    id: 'demo.p',
    trustLevel: 'T2',
    permissions: ['dom:read', 'net:outbound:*'],
    isolationReport: {
      trustLevel: 'T2',
      nodeIsolation: 'worker',
      permissionModel: 'enforced',
      envWhitelistActive: true,
      grantedCapabilities: [{ permission: 'dom:read', enforcement: 'declarative', enforced: false }]
    }
  }, { locale: 'en' });
  const pText = collectText(permSection);
  assert.match(pText, /Permissions & Runtime Isolation/);
  assert.match(pText, /T2 Unverified/);
  assert.match(pText, /Env Whitelist: Active/);

  // 3. marketplace-sources-ui
  assert.equal(getSourceTypeLabel('official', 'en'), 'Official');
  assert.match(formatMarketplaceSourceError({ errorCode: 'SOURCE_AUTH_FAILED' }, 'Fallback', 'en'), /Authentication failed/);
  const localErr = validateSourceDraftLocally('github', { config: { repo: '' } }, false, false, 'en');
  assert.equal(localErr.ok, false);
  assert.match(localErr.fieldErrors.repo, /Please enter a GitHub repository/);

  const mBody = createMockElement('div', doc);
  renderMarketplaceSourcesView({ doc, body: mBody, locale: 'en', sources: [], hasBridge: true });
  assert.match(collectText(mBody), /Source Settings/);
  assert.match(collectText(mBody), /Add Source/);

  const mContainer = createMockElement('div', doc);
  renderMarketplaceSourceModal({
    doc,
    container: mContainer,
    locale: 'en',
    hasBridge: true,
    modalState: { mode: 'add', type: 'github', config: {} }
  });
  assert.match(collectText(mContainer), /Add Plugin Source/);
  assert.match(collectText(mContainer), /Test Connection/);

  const cContainer = createMockElement('div', doc);
  renderCrossSourceConfirmBox({
    doc,
    containerEl: cContainer,
    locale: 'en',
    pending: { spec: 'demo', conflict: { displayName: 'Demo', fromSourceName: 'A', toSourceName: 'B' } }
  });
  assert.match(collectText(cContainer), /Confirm Cross-Source Overwrite/);
});

test('lifecycle.validateTargetAppPath and cli --app-path support English locale via options/env', async () => {
  const res = validateTargetAppPath('bad\0path', { locale: 'en' });
  assert.equal(res.ok, false);
  assert.equal(res.code, 'NULL_BYTE');
  assert.match(res.error, /Target client path cannot contain null bytes/);

  const prev = process.env.AGY_DADDY_LOCALE;
  process.env.AGY_DADDY_LOCALE = 'en';
  try {
    await assert.rejects(
      () => cliMain(['doctor', '--app-path', '   ']),
      /--app-path cannot be empty/
    );
  } finally {
    if (prev === undefined) delete process.env.AGY_DADDY_LOCALE;
    else process.env.AGY_DADDY_LOCALE = prev;
  }
});

test('all 10 host locales have 100% key and placeholder parity with en.json', () => {
  const localesDir = path.join(__dirname, '..', 'locales');
  const en = JSON.parse(fs.readFileSync(path.join(localesDir, 'en.json'), 'utf8'));
  const enKeys = Object.keys(en).sort();
  assert.ok(enKeys.length >= 1100, `expected >= 1100 locale keys, got ${enKeys.length}`);

  const extractPlaceholders = (s) => (String(s).match(/\{[a-zA-Z0-9_.-]+\}/g) || []).sort();
  for (const loc of hostI18n.SUPPORTED_LOCALES) {
    const filePath = path.join(localesDir, `${loc}.json`);
    assert.ok(fs.existsSync(filePath), `missing locale file ${loc}.json`);
    const dict = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    assert.deepEqual(Object.keys(dict).sort(), enKeys, `${loc}.json must have identical keys to en.json`);
    for (const key of enKeys) {
      assert.equal(typeof dict[key], 'string', `${loc}[${key}] must be string`);
      assert.ok(dict[key].trim().length > 0, `${loc}[${key}] must be non-empty`);
      assert.deepEqual(
        extractPlaceholders(dict[key]),
        extractPlaceholders(en[key]),
        `placeholder mismatch for ${loc}[${key}]`
      );
    }
  }
});

test('host-runtime dynamically loads and renders zh-TW, ja, es, fr in settings & modals without bloating dist bundle', async () => {
  const localesDir = path.join(__dirname, '..', 'locales');
  const distPath = path.join(__dirname, '..', 'dist', 'host-renderer.js');
  if (fs.existsSync(distPath)) {
    const distSrc = fs.readFileSync(distPath, 'utf8');
    const m = distSrc.match(/^const __AGY_HOST_BUILTIN_LOCALES__\s*=\s*(\{.+\});$/m);
    assert.ok(m, 'dist/host-renderer.js must define __AGY_HOST_BUILTIN_LOCALES__');
    const builtinKeys = Object.keys(JSON.parse(m[1]));
    assert.deepEqual(builtinKeys.sort(), ['en', 'zh-CN']);
  }

  const samples = [
    { locale: 'zh-TW', tabPlugins: '一般', tabAppearance: '外觀', modalTitle: '新增外掛來源' },
    { locale: 'ja', tabPlugins: '一般', tabAppearance: '外観', modalTitle: 'プラグインソースを追加' },
    { locale: 'es', tabPlugins: 'General', tabAppearance: 'Apariencia', modalTitle: 'Añadir origen de plugins' },
    { locale: 'fr', tabPlugins: 'Général', tabAppearance: 'Apparence', modalTitle: 'Ajouter une source de plugin' }
  ];

  for (const sample of samples) {
    const dict = JSON.parse(fs.readFileSync(path.join(localesDir, `${sample.locale}.json`), 'utf8'));
    const loaded = await hostI18n.ensureLocaleLoaded(sample.locale, async () => ({ ok: true, locale: sample.locale, bundle: dict }));
    assert.equal(loaded, true);

    const { doc, topbar } = buildHostDomEnv();
    const rt = createHostRuntime({
      document: doc,
      window: { document: doc, location: { href: 'http://127.0.0.1/' }, __AGY_HOST_I18N__: hostI18n },
      topbar,
      locale: sample.locale
    });
    await rt.openSettings({ tab: 'plugins' });
    const shadow = doc.getElementById('agy-daddy-host').shadowRoot;
    assert.equal(shadow.querySelector('#agy-tab-plugins').textContent, sample.tabPlugins);
    assert.equal(shadow.querySelector('#agy-tab-appearance').textContent, sample.tabAppearance);

    const modalContainer = createMockElement('div', doc);
    renderMarketplaceSourceModal({
      doc,
      container: modalContainer,
      locale: sample.locale,
      hasBridge: true,
      modalState: { mode: 'add', type: 'github', config: {} }
    });
    assert.match(collectText(modalContainer), new RegExp(sample.modalTitle));
    rt.dispose();
  }
});

test('host-i18n normalizes 10 locales, supports fallback chain, and loads/registers mock 3rd locale', async () => {
  const zh = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'locales', 'zh-CN.json'), 'utf8'));
  const en = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'locales', 'en.json'), 'utf8'));
  hostI18n.registerLocaleBundle('zh-CN', zh);
  hostI18n.registerLocaleBundle('en', en);

  assert.deepEqual(hostI18n.SUPPORTED_LOCALES, [
    'zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'es', 'pt', 'fr', 'ru', 'it'
  ]);
  assert.equal(hostI18n.normalizeLocale('zh-Hans'), 'zh-CN');
  assert.equal(hostI18n.normalizeLocale('zh-Hant-TW'), 'zh-TW');
  assert.equal(hostI18n.normalizeLocale('en-US'), 'en');
  assert.equal(hostI18n.normalizeLocale('ja-JP'), 'ja');
  assert.equal(hostI18n.normalizeLocale('ko-KR'), 'ko');
  assert.equal(hostI18n.normalizeLocale('es-419'), 'es');
  assert.equal(hostI18n.normalizeLocale('pt-BR'), 'pt');
  assert.equal(hostI18n.normalizeLocale('fr-FR'), 'fr');
  assert.equal(hostI18n.normalizeLocale('ru-RU'), 'ru');
  assert.equal(hostI18n.normalizeLocale('it-IT'), 'it');

  // Simulate browser/CDP runtime (no fs) to verify async ensureLocaleLoaded + fallback chain: ja -> en -> zh-CN -> key
  const vm = require('node:vm');
  const i18nSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'host-i18n.js'), 'utf8');
  const browserSandbox = { globalThis: {} };
  vm.runInNewContext(i18nSrc, browserSandbox);
  const browserI18n = browserSandbox.globalThis.__AGY_HOST_I18N__;
  browserI18n.registerLocaleBundle('zh-CN', zh);
  browserI18n.registerLocaleBundle('en', en);

  let fetchCalls = 0;
  const loaded = await browserI18n.ensureLocaleLoaded('ja', async (loc) => {
    fetchCalls++;
    assert.equal(loc, 'ja');
    return { ok: true, locale: 'ja', bundle: { 'host.common.save': '保存する' } };
  });
  assert.equal(loaded, true);
  assert.equal(fetchCalls, 1);
  assert.equal(browserI18n.hasLocaleBundle('ja'), true);
  assert.equal(browserI18n.t('host.common.save', null, 'ja'), '保存する');
  assert.equal(browserI18n.t('host.common.cancel', null, 'ja'), en['host.common.cancel']);
  assert.equal(browserI18n.t('non.existent.key', null, 'ja'), 'non.existent.key');
});

test('host-runtime switches to en with zero Chinese text across settings tabs and restores zh-CN', async () => {
  const zh = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'locales', 'zh-CN.json'), 'utf8'));
  const en = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'locales', 'en.json'), 'utf8'));
  hostI18n.registerLocaleBundle('zh-CN', zh);
  hostI18n.registerLocaleBundle('en', en);
  hostI18n.registerLocaleBundle('ja', { 'host.tabs.plugins': '一般設定' });

  const { doc, topbar } = buildHostDomEnv();
  const win = {
    document: doc,
    location: { href: 'http://127.0.0.1/' },
    __AGY_HOST_I18N__: hostI18n
  };
  const rt = createHostRuntime({
    document: doc,
    window: win,
    topbar,
    locale: 'zh-CN',
    plugins: [
      {
        id: 'demo.plugin',
        name: 'Demo Plugin',
        version: '1.0.0',
        enabled: true,
        active: true,
        trustLevel: 'T1',
        permissions: ['dom:read']
      }
    ]
  });

  // Open settings modal in en
  rt.setStickyState('state:host.locale@1', { bcp47: 'en' });
  await rt.openSettings({ tab: 'plugins' });

  const hostEl = doc.getElementById('agy-daddy-host');
  const shadow = hostEl.shadowRoot;
  const findModalText = () => collectText(shadow.querySelector('#agy-settings-body'));

  for (const tabId of ['plugins', 'appearance', 'notifications']) {
    const tabBtn = shadow.querySelector(`#agy-tab-${tabId}`);
    if (tabBtn) tabBtn.click();
    const txt = findModalText();
    assert.equal(/[\u4e00-\u9fff]/.test(txt), false, `tab ${tabId} in en must not contain Chinese text: ${txt.slice(0, 200)}`);
  }

  // Switch to mock 3rd locale (ja) and verify live re-render
  rt.setStickyState('state:host.locale@1', { bcp47: 'ja-JP' });
  assert.equal(shadow.querySelector('#agy-tab-plugins').textContent, '一般設定');

  // Restore zh-CN
  rt.setStickyState('state:host.locale@1', { bcp47: 'zh-CN' });
  assert.equal(shadow.querySelector('#agy-tab-plugins').textContent, '通用');

  rt.dispose();
});

test('diagnostics-page renders English without hardcoded Chinese when locale=en', () => {
  const html = renderDiagnosticsPageHtml({
    port: 47777,
    token: 'test-token',
    canRelaunch: true,
    locale: 'en',
    nonce: 'abc123',
    initialHealth: {
      daemon: { pid: 100, bridgePort: 47777, startedAt: '2026-01-01', uptimeMs: 5000, inheritedSessionVars: [], hasSessionEnvPollution: false },
      antigravity: { running: true, pid: 200, version: '1.0.0', hasDebugSwitch: true, upgradeEvents: [] },
      cdp: { port: 9222, reachable: true, targets: { total: 0, matched: [], filtered: [] } },
      injection: { injectedCount: 1, probeSource: 'runtime', antigravityVersion: '1.0.0', anchors: { total: 15, healthyCount: 15, missingCount: 0, items: [] } },
      plugins: [],
      fault: { active: false }
    }
  });
  assert.match(html, /<html lang="en">/);
  assert.match(html, /Agy-Daddy Standalone Diagnostics/);
  // Outside the legacy enforcementLabel string guard, zero Chinese characters may appear
  const cleaned = html.replace(/if \(raw && raw !== 'IPC 强制' && raw !== '主进程信任' && raw !== '仅 fetch 校验'\)/g, '');
  assert.equal(/[\u4e00-\u9fff]/.test(cleaned), false, 'diagnostics-page en HTML must have zero Chinese characters');
});

test('registerStandaloneDiagnostics resolves active host locale from daemon.bus state:host.locale@1 and respects ?lang= override', async () => {
  let registeredHandler = null;
  const mockDaemon = {
    bridge: {
      registerDiagnosticsPage(fn) {
        registeredHandler = fn;
        return () => { registeredHandler = null; };
      }
    },
    bus: {
      getState(key) {
        if (key === 'state:host.locale@1') {
          return { value: { bcp47: 'en', locale: 'en' }, version: 1 };
        }
        return null;
      }
    }
  };

  const dispose = registerStandaloneDiagnostics(mockDaemon);
  try {
    assert.equal(typeof registeredHandler, 'function');
    const enHtml = await registeredHandler({ port: 47777, token: 'tok', nonce: 'n1' });
    assert.match(enHtml, /<html lang="en">/);
    assert.match(enHtml, /Agy-Daddy Standalone Diagnostics/);

    const zhOverrideHtml = await registeredHandler({ port: 47777, token: 'tok', nonce: 'n2', locale: 'zh-CN' });
    assert.match(zhOverrideHtml, /<html lang="zh-CN">/);
    assert.match(zhOverrideHtml, /Agy-Daddy 独立健康诊断面板/);
  } finally {
    dispose();
  }
});

test('detectNativeClientI18n and resolveHostLocale cover all 5 official i18n scenarios and negative guards', () => {
  const makeEnv = ({ uiLanguage, htmlLang, resourceNames = [], messageMap = {}, bodyText = '' }) => ({
    window: {
      chrome: uiLanguage !== undefined || Object.keys(messageMap).length > 0
        ? {
            i18n: {
              ...(uiLanguage !== undefined ? { getUILanguage: () => uiLanguage } : {}),
              ...(Object.keys(messageMap).length > 0 ? { getMessage: (id) => messageMap[id] || '' } : {})
            }
          }
        : undefined
    },
    document: {
      documentElement: { lang: htmlLang || '' },
      body: { textContent: bodyText }
    },
    performance: {
      getEntriesByType: (type) => type === 'resource' ? resourceNames.map((name) => ({ name })) : []
    }
  });

  // 1. Official Chinese enabled
  const zhEnv = makeEnv({
    uiLanguage: 'zh-CN',
    htmlLang: 'zh-CN',
    resourceNames: ['http://127.0.0.1:4400/i18n/zh-CN.json?v=1'],
    messageMap: { '3413783541743956796': '设置' }
  });
  const zhState = hostI18n.getNativeClientI18nState(zhEnv);
  assert.equal(zhState.active, true);
  assert.equal(zhState.locale, 'zh-CN');
  assert.equal(zhState.isZh, true);
  assert.deepEqual(
    hostI18n.resolveHostLocale({ env: zhEnv }).locale,
    'zh-CN'
  );
  assert.equal(hostI18n.resolveHostLocale({ env: zhEnv }).source, 'native');

  // 2. Official other supported locale (ja)
  const jaEnv = makeEnv({
    uiLanguage: 'ja',
    htmlLang: 'ja',
    resourceNames: ['http://127.0.0.1:4400/i18n/ja.json'],
    messageMap: { '3413783541743956796': '設定' }
  });
  const jaState = hostI18n.detectNativeClientI18n(jaEnv);
  assert.equal(jaState.active, true);
  assert.equal(jaState.locale, 'ja');
  assert.equal(jaState.isZh, false);
  const jaResolved = hostI18n.resolveHostLocale({ env: jaEnv });
  assert.equal(jaResolved.locale, 'ja');
  assert.equal(jaResolved.source, 'native');

  // 3. Official i18n NOT enabled (default English, even if /i18n/zh-CN.json exists or page has Chinese text)
  const defaultEnEnv = makeEnv({
    uiLanguage: 'en',
    htmlLang: 'en',
    resourceNames: ['http://127.0.0.1:4400/i18n/zh-CN.json'],
    bodyText: '用户聊天内容里的中文文本'
  });
  const enState = hostI18n.detectNativeClientI18n(defaultEnEnv);
  assert.equal(enState.active, false);
  assert.equal(enState.locale, null);
  assert.equal(enState.reason, 'default-english');
  const enFallback = hostI18n.resolveHostLocale({ env: defaultEnEnv });
  assert.equal(enFallback.locale, 'zh-CN');
  assert.equal(enFallback.source, 'default');

  // Negative guard: uiLanguage claims zh-CN, but chrome.i18n.getMessage still returns English 'Settings'
  const fakeZhEnv = makeEnv({
    uiLanguage: 'zh-CN',
    htmlLang: 'zh-CN',
    messageMap: { '3413783541743956796': 'Settings' }
  });
  const fakeZhState = hostI18n.detectNativeClientI18n(fakeZhEnv);
  assert.equal(fakeZhState.active, false);
  assert.equal(fakeZhState.reason, 'sample-not-localized');

  // Negative guard: getUILanguage claims zh-CN, but documentElement.lang is missing,
  // no /i18n/zh-CN.json bundle was loaded, and getMessage returns nothing. A single
  // getUILanguage() signal must not be enough to treat official i18n as active.
  const unconfirmedZhEnv = makeEnv({ uiLanguage: 'zh-CN', htmlLang: '' });
  const unconfirmedZhState = hostI18n.detectNativeClientI18n(unconfirmedZhEnv);
  assert.equal(unconfirmedZhState.active, false);
  assert.equal(unconfirmedZhState.locale, null);
  assert.equal(unconfirmedZhState.reason, 'insufficient-signals');
  assert.equal(hostI18n.resolveHostLocale({ env: unconfirmedZhEnv }).source, 'default');

  // Positive guard: a localized getMessage sample alone corroborates the target locale
  // even when documentElement.lang is absent and no /i18n/ resource entry was recorded.
  const sampleOnlyZhEnv = makeEnv({
    uiLanguage: 'zh-CN',
    htmlLang: '',
    messageMap: { '3413783541743956796': '设置' }
  });
  const sampleOnlyZhState = hostI18n.detectNativeClientI18n(sampleOnlyZhEnv);
  assert.equal(sampleOnlyZhState.active, true);
  assert.equal(sampleOnlyZhState.locale, 'zh-CN');

  // 4. Unknown locale fallback
  const unknownEnv = makeEnv({ uiLanguage: 'xx-UNKNOWN', htmlLang: 'xx-UNKNOWN' });
  const unknownState = hostI18n.detectNativeClientI18n(unknownEnv);
  assert.equal(unknownState.active, false);
  assert.equal(unknownState.reason, 'unsupported-locale');
  const unknownResolved = hostI18n.resolveHostLocale({ env: unknownEnv });
  assert.equal(unknownResolved.locale, 'zh-CN');
  assert.equal(unknownResolved.source, 'default');

  // 5. User explicit override > native official locale
  const overrideResolved = hostI18n.resolveHostLocale({
    explicitLocale: 'en',
    env: zhEnv
  });
  assert.equal(overrideResolved.locale, 'en');
  assert.equal(overrideResolved.source, 'explicit');

  // host-runtime follows native official locale when explicit locale is not provided
  const { doc } = buildHostDomEnv();
  doc.documentElement = { lang: 'ja' };
  const jaWin = {
    location: { href: 'http://127.0.0.1/' },
    chrome: { i18n: { getUILanguage: () => 'ja', getMessage: () => '設定' } },
    performance: { getEntriesByType: () => [{ name: 'http://127.0.0.1/i18n/ja.json' }] }
  };
  const runtimeJa = createHostRuntime({
    document: doc,
    window: jaWin
  });
  assert.equal(jaWin.__AGYHostLocale, 'ja');
  assert.equal(hostI18n.getLocale(), 'ja');
  runtimeJa.dispose?.();
  hostI18n.setLocale('zh-CN');
});
