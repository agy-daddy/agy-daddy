'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMockDocument, createMockElement } = require('../sdk/mock-harness');
const { createHostRuntime } = require('../src/renderer/host-runtime');

function buildTestAnchors() {
  return {
    schemaVersion: 1,
    anchors: {
      'topbar.rightCluster': { versions: [{ range: '>=2.0.0', selectors: ['[data-testid="toggle-aux-sidebar"]'] }] },
      'composer.root': { versions: [{ range: '>=2.0.0', selectors: ['.surface-composer'] }] }
    }
  };
}

function createMockBridge(handlers = {}) {
  const calls = [];
  const fetchFn = async (url, init = {}) => {
    const parsed = new URL(url);
    const body = init.body ? JSON.parse(init.body) : {};
    calls.push({ path: parsed.pathname, body });
    const handler = handlers[parsed.pathname];
    const result = typeof handler === 'function' ? await handler(body, init) : { ok: true };
    const status = result && Number.isInteger(result.statusCode) ? result.statusCode : 200;
    const payload = result && typeof result === 'object' ? { ...result } : { ok: true };
    delete payload.statusCode;
    return {
      ok: status >= 200 && status < 300,
      status,
      async json() {
        return payload;
      }
    };
  };
  return { calls, fetchFn };
}

async function flushAsync(turns = 6) {
  for (let i = 0; i < turns; i++) {
    await new Promise((r) => setTimeout(r, 5));
  }
}

function collectText(node) {
  if (!node) return '';
  const own = String(node.textContent || '');
  const children = Array.isArray(node.children) ? node.children : [];
  if (children.length === 0) return own;
  return [own, ...children.map(collectText)].filter(Boolean).join(' ');
}

test('simplified settings UI: 2 top-level tabs, legacy route aliases, and clean plugins home', async () => {
  const doc = createMockDocument();
  const { fetchFn } = createMockBridge({
    '/host/plugins': () => ({
      ok: true,
      plugins: [
        {
          id: 'agy-daddy.zh-cn',
          displayName: 'Client Localization',
          description: 'Multi-language UI and thinking translation',
          version: '1.2.1',
          trustLevel: 'T0',
          enabled: true,
          active: true,
          hasNative: false,
          permissions: ['dom:read', 'rpc:read'],
          sourceKind: 'local',
          sourceSpec: 'local:/tmp/zh-cn',
          settingsSchema: {
            title: '语言设置',
            fields: [{ key: 'lang', type: 'string', default: 'zh-CN', label: '界面语言' }]
          },
          settingsValues: { lang: 'zh-CN' }
        },
        {
          id: 'agy-daddy.broken',
          displayName: 'Broken Plugin',
          description: 'Test error state',
          version: '1.0.0',
          trustLevel: 'T0',
          enabled: true,
          active: false,
          permissions: ['dom:read'],
          health: { lastError: 'Startup failed', lastErrorCode: 'ACTIVATE_ERR', crashesInWindow: 1 }
        }
      ],
      catalog: [
        {
          id: 'agy-daddy.usage',
          displayName: '用量统计',
          description: '统计消耗与费用',
          version: '1.2.1',
          category: 'observability',
          trustLevel: 'T0',
          permissions: ['fs:brain-read'],
          installSpec: 'usage'
        },
        {
          id: 'third.helper',
          displayName: '社区助手',
          description: '第三方扩展',
          version: '0.1.0',
          category: 'productivity',
          trustLevel: 'T2',
          permissions: ['process:spawn'],
          installSpec: 'github:org/helper'
        }
      ],
      marketplace: {
        sources: [{ id: 'official', type: 'official', name: '官方源', enabled: true, priority: 0, builtIn: true }],
        entriesBySource: {},
        partialErrors: []
      }
    }),
    '/host/notifications/state': () => ({
      ok: true,
      state: {
        enabled: false,
        subscribedEvents: ['turn_completed'],
        eventTypes: [{ id: 'turn_completed', label: '回合结束' }, { id: 'error', label: '执行出错' }],
        channels: [
          { id: 'bark', displayName: 'Bark', builtIn: true, enabled: false, configSchema: { fields: [{ key: 'url', label: 'URL' }] } }
        ],
        recentLogs: []
      }
    }),
    '/host/updates/status': () => ({
      ok: true,
      hostVersion: '1.2.1',
      settings: { updateChannel: 'stable', autoUpdateMode: 'notify' },
      targets: { host: { targetId: 'host', currentVersion: '1.2.1', status: 'up_to_date' } },
      recentHistory: []
    })
  });

  const host = createHostRuntime({
    document: doc,
    fetch: fetchFn,
    bridgePort: 39112,
    hostToken: 'tok-simplified',
    anchorsRegistry: buildTestAnchors(),
    hostSettings: { injectNativeSettings: false }
  });

  try {
    await host.openSettings({ tab: 'plugins' });
    await flushAsync();

    const shadow = doc.getElementById('agy-daddy-host').shadowRoot;
    // 1. 仅 2 个顶层 Tab
    assert.ok(shadow.querySelector('#agy-tab-plugins'));
    assert.ok(shadow.querySelector('#agy-tab-settings'));
    assert.equal(shadow.querySelector('#agy-tab-appearance'), null);
    assert.equal(shadow.querySelector('#agy-tab-notifications'), null);

    // 2. 首页仅保留已安装插件列表 + 发现插件按钮，无安装栏/3卡预览/自动更新卡/诊断大卡片
    assert.ok(shadow.querySelector('#agy-manage-settings-card'));
    assert.ok(shadow.querySelector('#agy-open-discover-btn'));
    assert.equal(shadow.querySelector('#agy-plugin-install-box'), null);
    assert.equal(shadow.querySelector('#agy-plugin-marketplace-preview'), null);
    assert.equal(shadow.querySelector('#agy-host-update-entry-card'), null);
    assert.equal(shadow.querySelector('#agy-diagnostics-summary-card'), null);

    // 正常插件行不堆叠版本/T0标签
    const normalRow = shadow.querySelector('[data-plugin-id="agy-daddy.zh-cn"]');
    assert.ok(normalRow);
    assert.equal(normalRow.querySelector('.ag-plugin-ver'), null);
    assert.equal(normalRow.querySelector('.agy-trust-badge'), null);

    // 3. 点击进入发现市场：默认仅 1 行分类筛选，无信任筛选，点击本地安装展开安装栏
    shadow.querySelector('#agy-open-discover-btn').click();
    assert.ok(shadow.querySelector('#agy-marketplace-full-grid'));
    assert.ok(shadow.querySelector('#agy-marketplace-category-filter-bar'));
    assert.equal(shadow.querySelector('#agy-marketplace-source-filter-bar'), null);
    assert.equal(shadow.querySelector('#agy-marketplace-trust-filter-bar'), null);
    assert.equal(shadow.querySelector('#agy-plugin-install-box'), null);
    shadow.querySelector('#agy-marketplace-local-install-btn').click();
    assert.ok(shadow.querySelector('#agy-plugin-install-box'));

    // 市场卡片不含权限抽屉与统计行，仅 T2 显示第三方标签
    const t0Card = shadow.querySelector('[data-catalog-id="agy-daddy.usage"]');
    const t2Card = shadow.querySelector('[data-catalog-id="third.helper"]');
    assert.equal(t0Card.querySelector('.ag-market-card-perms'), null);
    assert.equal(t0Card.querySelector('.ag-market-card-stats'), null);
    assert.equal(t0Card.querySelector('.agy-trust-badge'), null);
    assert.equal(t2Card.querySelector('.agy-trust-badge').textContent, '第三方');

    // 4. 插件详情页：正常态无诊断卡片，配置置顶，详情与权限默认折叠且展开后显示人话中文权限
    await host.openSettings({ tab: 'plugins', pluginId: 'agy-daddy.zh-cn' });
    assert.equal(shadow.querySelector('#agy-plugin-diagnostics-card'), null);
    assert.ok(shadow.querySelector('#agy-plugin-detail-form'));
    assert.ok(shadow.querySelector('#agy-detail-meta-toggle'));
    assert.equal(shadow.querySelector('#agy-detail-meta-body'), null);
    shadow.querySelector('#agy-detail-meta-toggle').click();
    const metaBody = shadow.querySelector('#agy-detail-meta-body');
    assert.ok(metaBody);
    const metaText = collectText(metaBody);
    assert.match(metaText, /读取页面内容/);
    assert.doesNotMatch(metaText, /\bdom:read\b/);

    // 异常插件详情页：顶部渲染诊断卡片
    await host.openSettings({ tab: 'plugins', pluginId: 'agy-daddy.broken' });
    assert.ok(shadow.querySelector('#agy-plugin-diagnostics-card'));

    // 5. 设置页：包含界面、通知（关闭时折叠为 1 行）、更新（2 行）、高级与维护（默认折叠）
    await host.openSettings({ tab: 'appearance' });
    await flushAsync();
    assert.ok(shadow.querySelector('#agy-entry-settings-card'));
    assert.ok(shadow.querySelector('#agy-host-update-card'));
    assert.equal(shadow.querySelector('#agy-update-interval-select'), null);
    assert.equal(shadow.querySelector('#agy-update-source-select'), null);
    assert.ok(shadow.querySelector('#agy-notify-global-toggle'));
    assert.equal(shadow.querySelector('#agy-notify-card-bark'), null);
    assert.ok(shadow.querySelector('#agy-advanced-settings-toggle'));
    assert.equal(shadow.querySelector('#agy-advanced-settings-body'), null);

    // 展开高级与维护
    shadow.querySelector('#agy-advanced-settings-toggle').click();
    assert.ok(shadow.querySelector('#agy-advanced-settings-body'));
    assert.ok(shadow.querySelector('#agy-reload-all-btn'));
    assert.ok(shadow.querySelector('#agy-restart-daemon-btn'));
    assert.ok(shadow.querySelector('#agy-export-diagnostics-btn'));

    // 旧 diagnostics 路由自动切到设置并展开高级与维护及运行详情
    await host.openSettings({ tab: 'diagnostics' });
    assert.ok(shadow.querySelector('#agy-advanced-settings-body'));
    assert.ok(shadow.querySelector('#agy-diagnostics-detail-body'));

    // 6. 英文语言下设置页与展开态零中文残留
    host.setStickyState('state:host.locale@1', { locale: 'en' });
    const settingsText = collectText(shadow.querySelector('#agy-settings-body'));
    assert.deepEqual(settingsText.match(/[\u4e00-\u9fff]+/g), null, `English settings tab must have no Chinese: ${settingsText.slice(0, 200)}`);
  } finally {
    await host.dispose();
  }
});

test('slimmed plugin detail UI: hides field.key fallback, collapses advanced fields, and toggles detailDescription', async () => {
  const doc = createMockDocument();
  const { fetchFn } = createMockBridge({
    '/host/plugins': () => ({
      ok: true,
      plugins: [
        {
          id: 'agy-daddy.slim-demo',
          displayName: '精简示例',
          description: '一句话简介',
          detailDescription: '这里是悬停或点击后才会展开的完整插件功能说明。',
          version: '1.0.0',
          trustLevel: 'T0',
          enabled: true,
          active: true,
          settingsSchema: {
            title: { 'zh-CN': '精简示例', en: 'Slim Demo' },
            fields: [
              { key: 'primaryToggle', type: 'boolean', default: true, label: { 'zh-CN': '主选项', en: 'Primary' } },
              { key: 'advOption', type: 'string', default: '', advanced: true, label: { 'zh-CN': '高级项', en: 'Advanced' } }
            ]
          },
          settingsValues: { primaryToggle: true, advOption: '' }
        }
      ],
      catalog: []
    })
  });

  const host = createHostRuntime({
    document: doc,
    fetch: fetchFn,
    bridgePort: 39113,
    hostToken: 'tok-slim-demo',
    anchorsRegistry: buildTestAnchors(),
    hostSettings: { injectNativeSettings: false }
  });

  try {
    await host.openSettings({ tab: 'plugins', pluginId: 'agy-daddy.slim-demo' });
    await flushAsync();
    const shadow = doc.getElementById('agy-daddy-host').shadowRoot;

    // 1. 无 description 时不裸露 field.key 代码变量名
    assert.equal(shadow.querySelector('.ag-field-key'), null);
    assert.ok(shadow.querySelector('[data-setting-key="primaryToggle"]'));

    // 2. advanced 字段默认折叠，点击展开后显示
    assert.equal(shadow.querySelector('[data-setting-key="advOption"]'), null);
    const advToggle = shadow.querySelector('#agy-plugin-advanced-toggle');
    assert.ok(advToggle);
    advToggle.click();
    assert.ok(shadow.querySelector('[data-setting-key="advOption"]'));

    // 3. 顶部精简副标题 + 悬停/点击展开详情入口
    const infoBtn = shadow.querySelector('#agy-plugin-detail-info-btn');
    assert.ok(infoBtn);
    assert.equal(infoBtn.getAttribute('title'), '这里是悬停或点击后才会展开的完整插件功能说明。');
    assert.equal(shadow.querySelector('#agy-plugin-detail-intro-card'), null);
    infoBtn.click();
    const introCard = shadow.querySelector('#agy-plugin-detail-intro-card');
    assert.ok(introCard);
    assert.equal(introCard.textContent, '这里是悬停或点击后才会展开的完整插件功能说明。');
  } finally {
    await host.dispose();
  }
});
