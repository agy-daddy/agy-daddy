'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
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
