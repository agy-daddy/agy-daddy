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

async function flushAsync(turns = 6) {
  for (let i = 0; i < turns; i++) {
    await new Promise((r) => setTimeout(r, 5));
  }
}

function createMockBridgeFetch(handlers = {}) {
  const calls = [];
  const fetchFn = async (url, init = {}) => {
    const parsed = new URL(url);
    const body = init.body ? JSON.parse(init.body) : {};
    calls.push({ path: parsed.pathname, headers: init.headers || {}, body });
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

function createTestHostDoc() {
  const doc = createMockDocument();
  const topbarAnchor = createMockElement('div', doc);
  topbarAnchor.setAttribute('data-testid', 'toggle-aux-sidebar');
  const topbarParent = createMockElement('div', doc);
  topbarParent.appendChild(topbarAnchor);
  doc.body.appendChild(topbarParent);
  const composer = createMockElement('div', doc);
  composer.className = 'surface-composer';
  doc.body.appendChild(composer);
  return doc;
}

test('Discover 视图渲染分类、信任等级、声明权限、可更新标记与多维度筛选/重置', async () => {
  const doc = createTestHostDoc();

  const installedPlugins = [
    {
      id: 'agy-daddy.proxy',
      displayName: '免重启网络代理网关',
      description: '本地固定转发网关',
      version: '1.2.0',
      category: 'network',
      trustLevel: 'T0',
      enabled: true,
      active: true,
      hasNative: false,
      permissions: ['bridge:route', 'net:listen', 'net:outbound:*', 'host:launch-args', 'process:spawn'],
      sourceKind: 'bundled',
      marketplaceSourceId: 'official',
      marketplaceSourceType: 'official',
      updateInfo: {
        targetId: 'agy-daddy.proxy',
        status: 'available',
        currentVersion: '1.2.0',
        latestVersion: '1.3.0',
        addedPermissions: []
      }
    },
    {
      id: 'community.legacy-installed',
      displayName: '旧版兼容插件',
      description: '无分类与权限字段的旧版条目',
      version: '0.1.0',
      trustLevel: 'T1',
      enabled: false,
      active: false,
      hasNative: false,
      permissions: [],
      sourceKind: 'git',
      marketplaceSourceId: 'src_custom',
      marketplaceSourceType: 'github'
    }
  ];

  const catalogEntries = [
    {
      id: 'agy-daddy.design',
      shortName: 'design',
      displayName: 'Agy Design Studio',
      description: '可视化设计工作台',
      version: '0.2.0',
      category: 'design',
      tags: ['design', 'canvas'],
      permissions: ['dom:read', 'dom:write', 'rpc:read', 'fs:user-files', 'net:listen', 'process:spawn'],
      trustLevel: 'T1',
      recommendedSpec: 'design',
      installSpec: 'design',
      sourceId: 'official',
      sourceName: 'Agy-Daddy 官方源',
      sourceType: 'official'
    },
    {
      id: 'third.t2-helper',
      shortName: 't2-helper',
      displayName: '第三方 T2 助手',
      description: '来自社区自定义源的未审核插件',
      version: '0.5.0',
      category: 'productivity',
      tags: ['helper'],
      permissions: ['fs:user-files'],
      trustLevel: 'T2',
      recommendedSpec: 'github:org/t2-helper',
      installSpec: 'github:org/t2-helper',
      sourceId: 'src_custom',
      sourceName: '自定义社区源',
      sourceType: 'github'
    },
    {
      id: 'community.legacy-catalog',
      displayName: '旧版目录条目',
      description: '无 category 与 permissions 的旧版条目',
      version: '0.9.0',
      trustLevel: 'T1',
      installSpec: 'github:org/legacy-catalog',
      sourceId: 'src_custom',
      sourceName: '自定义社区源',
      sourceType: 'github'
    }
  ];

  const marketplacePayload = {
    sources: [
      { id: 'official', type: 'official', name: 'Agy-Daddy 官方源', enabled: true, priority: 0, builtIn: true },
      { id: 'src_custom', type: 'github', name: '自定义社区源', enabled: true, priority: 1, builtIn: false }
    ],
    entriesBySource: {
      official: [
        {
          id: 'agy-daddy.proxy',
          displayName: '免重启网络代理网关',
          description: '本地固定转发网关',
          version: '1.3.0',
          category: 'network',
          permissions: ['bridge:route', 'net:listen', 'net:outbound:*', 'host:launch-args', 'process:spawn'],
          trustLevel: 'T0',
          installSpec: 'proxy',
          installed: true
        },
        catalogEntries[0]
      ],
      src_custom: [
        {
          id: 'community.legacy-installed',
          displayName: '旧版兼容插件',
          description: '无分类与权限字段的旧版条目',
          version: '0.1.0',
          trustLevel: 'T1',
          installSpec: 'github:org/legacy-installed',
          installed: true
        },
        catalogEntries[1],
        catalogEntries[2]
      ]
    },
    partialErrors: [],
    cacheStale: false
  };

  const { calls, fetchFn } = createMockBridgeFetch({
    '/host/plugins': async () => ({
      ok: true,
      plugins: installedPlugins,
      catalog: catalogEntries,
      marketplace: marketplacePayload,
      updatesSummary: { availableCount: 1, pluginAvailableCount: 1, hostAvailable: false, registryAvailable: false, blockedCount: 0 }
    })
  });

  const host = createHostRuntime({
    document: doc,
    window: { innerWidth: 1280, innerHeight: 800 },
    anchorsRegistry: buildTestAnchors(),
    bridgePort: 45451,
    hostToken: 'tok-discover',
    fetch: fetchFn
  });

  try {
    await host.openSettings({ tab: 'discover' });
    await flushAsync();
    const shadow = doc.getElementById('agy-daddy-host').shadowRoot;

    // 1. 验证 Discover 视图标题、顶栏导航收敛、操作按钮语义与卡片信息（渐进式权限披露 + 分类 + 信任等级 + 版本 + 可更新标记）
    assert.ok(shadow.querySelector('#agy-marketplace-full-grid'));
    assert.match(shadow.querySelector('#agy-marketplace-header').textContent, /Discover/);
    const tabBar = shadow.querySelector('#agy-settings-tab-bar');
    assert.equal(Boolean(tabBar?.hidden || tabBar?.getAttribute?.('hidden') != null || tabBar?.style?.display === 'none'), true);

    const chkBtn = shadow.querySelector('#agy-marketplace-check-updates-btn');
    const refBtn = shadow.querySelector('#agy-marketplace-refresh-btn');
    assert.ok(chkBtn);
    assert.ok(refBtn);
    assert.notEqual(
      chkBtn.querySelector('svg')?.innerHTML,
      refBtn.querySelector('svg')?.innerHTML,
      '检查更新与刷新目录不应共用相同图标'
    );

    const proxyCard = shadow.querySelector('[data-market-installed-id="agy-daddy.proxy"]');
    assert.ok(proxyCard);
    assert.equal(proxyCard.querySelector('.ag-market-card-title').tagName.toLowerCase(), 'h3');
    assert.equal(proxyCard.querySelector('.ag-market-card-title').textContent, '免重启网络代理网关');
    assert.equal(proxyCard.querySelector('.ag-market-source-chip'), null, '官方源卡片不应重复显示来源徽章');
    assert.equal(proxyCard.querySelector('.agy-trust-badge').textContent, 'T0 官方');
    assert.equal(proxyCard.querySelector('[data-market-update-badge="agy-daddy.proxy"]').textContent, '可更新 v1.3.0');
    assert.ok(proxyCard.querySelector('[data-market-upgrade="agy-daddy.proxy"]'));
    assert.ok(proxyCard.querySelector('[data-market-toggle="agy-daddy.proxy"]').checked);
    assert.ok(proxyCard.querySelector('[data-market-uninstall="agy-daddy.proxy"]'));

    // 权限渐进式披露：默认折叠为摘要按钮，点击展开后显示具体权限项，再次点击收起
    const proxyPermToggle = proxyCard.querySelector('[data-market-perms="agy-daddy.proxy"]');
    const proxyPermDrawer = proxyCard.querySelector('.ag-market-perm-drawer');
    const isDrawerHidden = (el) => Boolean(el?.hidden || el?.getAttribute?.('hidden') != null || el?.style?.display === 'none');
    assert.equal(proxyPermToggle.textContent, '需 5 项权限 · 查看');
    assert.equal(proxyPermToggle.getAttribute('aria-expanded'), 'false');
    assert.equal(isDrawerHidden(proxyPermDrawer), true);
    proxyPermToggle.click();
    assert.equal(proxyPermToggle.getAttribute('aria-expanded'), 'true');
    assert.equal(proxyPermToggle.textContent, '收起权限 (5)');
    assert.equal(isDrawerHidden(proxyPermDrawer), false);
    assert.match(proxyPermDrawer.textContent, /bridge:route/);
    proxyPermToggle.click();
    assert.equal(proxyPermToggle.getAttribute('aria-expanded'), 'false');
    assert.equal(isDrawerHidden(proxyPermDrawer), true);

    // 官方源 T1 卡片也不应同时出现「官方」+「T1 社区」冲突标签
    const designCard = shadow.querySelector('[data-catalog-id="agy-daddy.design"]');
    assert.ok(designCard);
    assert.equal(designCard.querySelector('.ag-market-source-chip'), null);
    assert.equal(designCard.querySelector('.agy-trust-badge').textContent, 'T1 社区');

    // 非官方来源卡片保留来源徽章 + 信任徽章
    const t2Card = shadow.querySelector('[data-catalog-id="third.t2-helper"]');
    assert.ok(t2Card);
    assert.ok(t2Card.querySelector('.ag-market-source-chip'));
    assert.equal(t2Card.querySelector('.agy-trust-badge').textContent, 'T2 未审核');

    // 旧版条目（无 category/permissions）正常渲染且显示「无额外权限」
    const legacyCard = shadow.querySelector('[data-catalog-id="community.legacy-catalog"]');
    assert.ok(legacyCard);
    assert.equal(legacyCard.querySelector('[data-market-perms="community.legacy-catalog"]').textContent, '无额外权限');

    // 2. 分类筛选
    shadow.querySelector('[data-category-filter="design"]').click();
    assert.ok(shadow.querySelector('[data-catalog-id="agy-daddy.design"]'));
    assert.equal(Boolean(shadow.querySelector('[data-market-installed-id="agy-daddy.proxy"]')), false);
    assert.equal(Boolean(shadow.querySelector('[data-catalog-id="third.t2-helper"]')), false);

    // 3. 信任等级筛选（组合筛选命中空态 -> 一键重置筛选）
    shadow.querySelector('[data-trust-filter="T2"]').click();
    assert.equal(Boolean(shadow.querySelector('#agy-marketplace-full-grid')), false);
    const resetBtn = shadow.querySelector('#agy-marketplace-reset-filters-btn');
    assert.ok(resetBtn);
    resetBtn.click();
    assert.ok(shadow.querySelector('#agy-marketplace-full-grid'));
    assert.ok(shadow.querySelector('[data-catalog-id="third.t2-helper"]'));

    // 4. 按信任等级 T2 + 搜索词筛选
    shadow.querySelector('[data-trust-filter="T2"]').click();
    assert.ok(shadow.querySelector('[data-catalog-id="third.t2-helper"]'));
    assert.equal(Boolean(shadow.querySelector('[data-catalog-id="agy-daddy.design"]')), false);

    shadow.querySelector('[data-trust-filter="all"]').click();
    const searchInput = shadow.querySelector('#agy-settings-search');
    searchInput.value = 'legacy-catalog';
    searchInput.dispatchEvent({ type: 'input' });
    assert.ok(shadow.querySelector('[data-catalog-id="community.legacy-catalog"]'));
    assert.equal(Boolean(shadow.querySelector('[data-catalog-id="agy-daddy.design"]')), false);
    assert.ok(calls.some((c) => c.path === '/host/plugins'));
  } finally {
    await host.dispose();
  }
});

test('Discover 内一站式生命周期：T1/T2 权限确认安装 -> 启用/停用 -> 升级权限确认 -> 二次确认卸载（含原生确认）', async () => {
  const doc = createTestHostDoc();
  let plugins = [
    {
      id: 'third.native-tool',
      displayName: '原生扩展工具',
      description: '带原生扩展的已安装插件',
      version: '1.0.0',
      category: 'productivity',
      trustLevel: 'T1',
      enabled: true,
      active: true,
      hasNative: true,
      nativeInfo: {
        hasNative: true,
        synced: true,
        targetDir: '/tmp/native-tool',
        declared: { skills: ['demo-skill'] },
        syncedAssets: { skills: ['demo-skill'] }
      },
      permissions: ['dom:read'],
      sourceKind: 'git',
      marketplaceSourceId: 'official',
      updateInfo: {
        targetId: 'third.native-tool',
        status: 'blocked',
        blockReason: 'PERMISSION_CONFIRMATION_REQUIRED',
        currentVersion: '1.0.0',
        latestVersion: '1.1.0',
        currentPermissions: ['dom:read'],
        addedPermissions: ['process:spawn'],
        addedHighRiskPermissions: ['process:spawn']
      }
    }
  ];

  let catalog = [
    {
      id: 'third.t2-plugin',
      displayName: 'T2 新插件',
      description: '需要确认权限才能安装',
      version: '0.3.0',
      category: 'productivity',
      permissions: ['fs:user-files', 'net:listen'],
      trustLevel: 'T2',
      installSpec: 'github:org/t2-plugin',
      recommendedSpec: 'github:org/t2-plugin',
      sourceId: 'official',
      sourceName: 'Agy-Daddy 官方源',
      sourceType: 'official'
    }
  ];

  const buildPayload = () => ({
    ok: true,
    plugins,
    catalog,
    marketplace: {
      sources: [{ id: 'official', type: 'official', name: 'Agy-Daddy 官方源', enabled: true, priority: 0, builtIn: true }],
      entriesBySource: { official: [...plugins, ...catalog] },
      partialErrors: [],
      cacheStale: false
    }
  });

  const { calls, fetchFn } = createMockBridgeFetch({
    '/host/plugins': async () => buildPayload(),
    '/host/plugins/install': async (body) => {
      if (!Array.isArray(body.grantedPermissions) || body.grantedPermissions.length === 0) {
        return {
          ok: false,
          errorCode: 'PERMISSION_CONFIRMATION_REQUIRED',
          needsPermissionConfirm: true,
          spec: body.spec,
          trustPolicy: {
            trustLevel: 'T2',
            denied: ['fs:user-files', 'net:listen'],
            needsConfirmation: ['fs:user-files', 'net:listen'],
            granted: [],
            warnings: ['T2 未审核插件需确认危险权限']
          }
        };
      }
      catalog = [];
      const installed = {
        id: 'third.t2-plugin',
        displayName: 'T2 新插件',
        description: '需要确认权限才能安装',
        version: '0.3.0',
        category: 'productivity',
        trustLevel: 'T2',
        enabled: true,
        active: true,
        hasNative: false,
        permissions: body.grantedPermissions
      };
      plugins = [...plugins, installed];
      return { ...buildPayload(), plugin: installed, isFirstInstall: true };
    },
    '/host/plugins/toggle': async (body) => {
      plugins = plugins.map((p) => (p.id === body.pluginId ? { ...p, enabled: Boolean(body.enabled), active: Boolean(body.enabled) } : p));
      const updated = plugins.find((p) => p.id === body.pluginId);
      return { ...buildPayload(), plugin: updated };
    },
    '/host/updates/apply': async (body) => {
      const granted = body.grantedPermissions?.['third.native-tool'];
      if (!Array.isArray(granted) || !granted.includes('process:spawn')) {
        return {
          ok: false,
          needsPermissionConfirm: true,
          needsMajorConfirm: false,
          confirmations: [
            {
              pluginId: 'third.native-tool',
              displayName: '原生扩展工具',
              fromVersion: '1.0.0',
              toVersion: '1.1.0',
              trustLevel: 'T1',
              currentPermissions: ['dom:read'],
              addedPermissions: ['process:spawn'],
              addedHighRiskPermissions: ['process:spawn']
            }
          ]
        };
      }
      plugins = plugins.map((p) => (p.id === 'third.native-tool'
        ? {
            ...p,
            version: '1.1.0',
            permissions: granted,
            updateInfo: { targetId: 'third.native-tool', status: 'up_to_date', currentVersion: '1.1.0', latestVersion: '1.1.0' }
          }
        : p));
      return {
        ...buildPayload(),
        results: [{ targetId: 'third.native-tool', outcome: 'succeeded', fromVersion: '1.0.0', toVersion: '1.1.0' }]
      };
    },
    '/host/plugins/uninstall': async (body) => {
      if (body.pluginId === 'third.native-tool' && body.confirmNativeDelete !== true) {
        return {
          ok: false,
          needsNativeUninstallConfirm: true,
          pluginId: body.pluginId,
          error: '请确认删除原生扩展'
        };
      }
      plugins = plugins.filter((p) => p.id !== body.pluginId);
      return { ...buildPayload(), uninstalled: body.pluginId };
    }
  });

  const host = createHostRuntime({
    document: doc,
    window: { innerWidth: 1280, innerHeight: 800 },
    anchorsRegistry: buildTestAnchors(),
    bridgePort: 45452,
    hostToken: 'tok-discover-actions',
    fetch: fetchFn
  });

  try {
    await host.openSettings({ tab: 'marketplace' });
    await flushAsync();
    const shadow = doc.getElementById('agy-daddy-host').shadowRoot;

    // 1. T2 安装不得绕过权限确认：先弹出 #agy-perm-confirm-box，确认后安装成功
    shadow.querySelector('[data-catalog-install="third.t2-plugin"]').click();
    await flushAsync();
    const permBox = shadow.querySelector('#agy-perm-confirm-box');
    assert.ok(permBox);
    assert.match(permBox.textContent, /fs:user-files/);
    assert.match(permBox.textContent, /net:listen/);
    assert.equal(plugins.some((p) => p.id === 'third.t2-plugin'), false);

    shadow.querySelector('#agy-perm-confirm-btn').click();
    await flushAsync();
    assert.ok(shadow.querySelector('[data-market-installed-id="third.t2-plugin"]'));

    // 2. Discover 内启用/停用切换
    const t2Toggle = shadow.querySelector('[data-market-toggle="third.t2-plugin"]');
    assert.equal(t2Toggle.checked, true);
    t2Toggle.checked = false;
    t2Toggle.dispatchEvent({ type: 'change' });
    await flushAsync();
    assert.equal(shadow.querySelector('[data-market-toggle="third.t2-plugin"]').checked, false);

    // 3. Discover 内点击升级 -> 触发新增权限确认框 #agy-update-confirm-box -> 授权并更新 -> 升至 v1.1.0
    shadow.querySelector('[data-market-upgrade="third.native-tool"]').click();
    await flushAsync();
    const updConfirmBox = shadow.querySelector('#agy-update-confirm-box');
    assert.ok(updConfirmBox);
    assert.match(updConfirmBox.textContent, /process:spawn/);
    shadow.querySelector('#agy-update-confirm-btn').click();
    await flushAsync();
    const upgradedCard = shadow.querySelector('[data-market-installed-id="third.native-tool"]');
    assert.match(upgradedCard.textContent, /v1\.1\.0/);
    assert.equal(Boolean(upgradedCard.querySelector('[data-market-upgrade="third.native-tool"]')), false);

    // 4. Discover 内卸载普通 T2 插件（二次点击确认）
    const unBtn = shadow.querySelector('[data-market-uninstall="third.t2-plugin"]');
    assert.equal(unBtn.textContent, '卸载');
    unBtn.click();
    assert.equal(shadow.querySelector('[data-market-uninstall="third.t2-plugin"]').textContent, '确认卸载?');
    shadow.querySelector('[data-market-uninstall="third.t2-plugin"]').click();
    await flushAsync();
    assert.equal(Boolean(shadow.querySelector('[data-market-installed-id="third.t2-plugin"]')), false);

    // 5. Discover 内卸载含原生扩展插件 -> 弹出 #agy-native-uninstall-confirm-box -> 确认删除并卸载
    shadow.querySelector('[data-market-uninstall="third.native-tool"]').click();
    const nativeBox = shadow.querySelector('#agy-native-uninstall-confirm-box');
    assert.ok(nativeBox);
    assert.match(nativeBox.textContent, /demo-skill/);
    shadow.querySelector('#agy-native-uninstall-confirm-btn').click();
    await flushAsync();
    assert.equal(Boolean(shadow.querySelector('[data-market-installed-id="third.native-tool"]')), false);

    assert.ok(calls.some((c) => c.path === '/host/plugins/toggle' && c.body.enabled === false));
    assert.ok(calls.some((c) => c.path === '/host/updates/apply'));
    assert.ok(calls.some((c) => c.path === '/host/plugins/uninstall' && c.body.confirmNativeDelete === true));
  } finally {
    await host.dispose();
  }
});

test('registry.json 全部分类在 Discover 筛选栏均有中文映射且无裸露英文 key', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const registryPath = path.join(__dirname, '..', 'data', 'registry.json');
  const registry = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
  const registryPlugins = Array.isArray(registry.plugins) ? registry.plugins : [];
  const expectedCategories = Array.from(new Set(registryPlugins.map((p) => p.category).filter(Boolean)));
  assert.ok(expectedCategories.length >= 9, `应至少包含 9 个分类，实际 ${expectedCategories.length}`);

  const doc = createTestHostDoc();
  const fetchFn = async (url) => {
    const pathname = new URL(url).pathname;
    if (pathname === '/host/plugins') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          plugins: [],
          catalog: registryPlugins.map((p) => ({
            ...p,
            sourceId: 'official',
            sourceName: 'Agy-Daddy 官方源',
            sourceType: 'official'
          })),
          sources: [{ id: 'official', name: 'Agy-Daddy 官方源', type: 'official', enabled: true, priority: 0 }]
        })
      };
    }
    if (pathname === '/host/marketplace/sources') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          sources: [{ id: 'official', name: 'Agy-Daddy 官方源', type: 'official', enabled: true, priority: 0 }]
        })
      };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };

  const host = createHostRuntime({
    document: doc,
    window: doc.defaultView,
    bridgePort: 45453,
    hostToken: 'tok-reg-cats',
    fetch: fetchFn
  });

  try {
    await host.openSettings({ tab: 'discover' });
    await flushAsync();
    const shadow = doc.getElementById('agy-daddy-host').shadowRoot;
    for (const cat of expectedCategories) {
      const btn = shadow.querySelector(`[data-category-filter="${cat}"]`);
      assert.ok(btn, `缺少分类按钮: ${cat}`);
      assert.notEqual(btn.textContent.trim(), cat, `分类 ${cat} 仍显示裸英文 key`);
      assert.match(btn.textContent, /[\u4e00-\u9fff]/, `分类 ${cat} 应包含中文标签`);
    }
  } finally {
    await host.dispose();
  }
});
