'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { createMockDocument, createMockElement } = require('../sdk/mock-harness');
const { createHostRuntime } = require('../src/renderer/host-runtime');
const sourcesUi = require('../src/renderer/marketplace-sources-ui');

const HOST_ROOT = path.resolve(__dirname, '..');

function buildTestAnchors() {
  return {
    schemaVersion: 1,
    anchors: {
      'topbar.rightCluster': { versions: [{ range: '>=2.0.0', selectors: ['[data-testid="toggle-aux-sidebar"]'] }] },
      'composer.root': { versions: [{ range: '>=2.0.0', selectors: ['.surface-composer'] }] }
    }
  };
}

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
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

test('validateSourceDraftLocally 覆盖 GitHub / npm / 自定义 Git 规范化与安全拦截 (AC-1 ~ AC-3)', () => {
  // 1. GitHub: 完整 URL 规范化 + 拒绝非 github.com + 拒绝 ../ subpath + 拒绝前导 - ref
  const ghValid = sourcesUi.validateSourceDraftLocally('github', {
    name: '团队插件库',
    config: {
      repo: 'https://github.com/hubo1989/agy-plugin-design.git/',
      ref: 'main',
      subpath: 'packages/demo',
      mirrorUrl: 'https://ghfast.top/'
    }
  }, false, false);
  assert.equal(ghValid.ok, true);
  assert.equal(ghValid.normalizedConfig.repo, 'hubo1989/agy-plugin-design');
  assert.equal(ghValid.normalizedConfig.mirrorUrl, 'https://ghfast.top');

  const ghEnterprise = sourcesUi.validateSourceDraftLocally('github', {
    config: { repo: 'https://gitlab.example.com/org/repo' }
  });
  assert.equal(ghEnterprise.ok, false);
  assert.match(ghEnterprise.fieldErrors.repo, /自定义 Git/);

  const ghUnsafe = sourcesUi.validateSourceDraftLocally('github', {
    config: { repo: 'owner/repo', ref: '-upload-pack=evil', subpath: '../etc', mirrorUrl: 'ftp://mirror' }
  });
  assert.equal(ghUnsafe.ok, false);
  assert.ok(ghUnsafe.fieldErrors.ref);
  assert.ok(ghUnsafe.fieldErrors.subpath);
  assert.ok(ghUnsafe.fieldErrors.mirrorUrl);

  // 2. npm: packages 逗号/换行去重、search 校验、非法 URL 拦截
  const npmValid = sourcesUi.validateSourceDraftLocally('npm', {
    config: {
      registryUrl: 'https://registry.npmmirror.com/',
      discoverMode: 'packages',
      packages: '@team/plugin-a, @team/plugin-b\n@team/plugin-a',
      distTag: 'next'
    }
  });
  assert.equal(npmValid.ok, true);
  assert.equal(npmValid.normalizedConfig.registryUrl, 'https://registry.npmmirror.com');
  assert.deepEqual(npmValid.normalizedConfig.packages, ['@team/plugin-a', '@team/plugin-b']);

  const npmSearchInvalid = sourcesUi.validateSourceDraftLocally('npm', {
    config: {
      registryUrl: 'ftp://bad.registry',
      discoverMode: 'search',
      scope: 'team-no-at',
      keyword: ''
    }
  });
  assert.equal(npmSearchInvalid.ok, false);
  assert.ok(npmSearchInvalid.fieldErrors.registryUrl);
  assert.ok(npmSearchInvalid.fieldErrors.scope);

  const npmSearchEmpty = sourcesUi.validateSourceDraftLocally('npm', {
    config: { registryUrl: 'https://registry.npmjs.org', discoverMode: 'search', scope: '', keyword: '' }
  });
  assert.equal(npmSearchEmpty.ok, false);
  assert.ok(npmSearchEmpty.fieldErrors.scope);
  assert.ok(npmSearchEmpty.fieldErrors.keyword);

  // 3. 自定义 Git: 支持 https/ssh/scp/file，拦截前导 -、ext::、URL 内嵌密码、token 必填
  for (const okUrl of [
    'https://gitlab.example.com/team/plugins.git',
    'ssh://git@git.internal/team/plugins.git',
    'git@github.com:org/plugins.git',
    'file:///tmp/local-git-repo'
  ]) {
    const res = sourcesUi.validateSourceDraftLocally('git', {
      config: { repoUrl: okUrl, authType: okUrl.startsWith('http') ? 'none' : 'ssh' }
    });
    assert.equal(res.ok, true, `expected ${okUrl} to pass`);
  }

  for (const badUrl of ['-u./evil', 'ext::sh -c id', 'https://user:pass@gitlab.com/org/repo.git', 'git@host:../escape']) {
    const res = sourcesUi.validateSourceDraftLocally('git', {
      config: { repoUrl: badUrl, authType: 'none' }
    });
    assert.equal(res.ok, false, `expected ${badUrl} to fail`);
    assert.ok(res.fieldErrors.repoUrl);
  }

  const gitTokenRequired = sourcesUi.validateSourceDraftLocally('git', {
    config: { repoUrl: 'https://gitlab.com/org/repo.git', authType: 'token' },
    token: ''
  }, false, false);
  assert.equal(gitTokenRequired.ok, false);
  assert.ok(gitTokenRequired.fieldErrors.token);

  // 编辑态已存在凭据时留空允许保存
  const gitTokenKept = sourcesUi.validateSourceDraftLocally('git', {
    config: { repoUrl: 'https://gitlab.com/org/repo.git', authType: 'token' },
    token: ''
  }, true, true);
  assert.equal(gitTokenKept.ok, true);

  // 错误码格式化
  assert.match(sourcesUi.formatMarketplaceSourceError({ errorCode: 'SOURCE_RATE_LIMITED' }), /限流/);
});

test('来源设置管理页：加载态 spinner、新增/预设/测试连接/保存/行操作防连点、编辑与 Esc 关闭、全禁用空态 (AC-1~AC-5, AC-13)', async () => {
  const doc = createMockDocument();
  const sourcesDeferred = createDeferred();
  const testDraftDeferred = createDeferred();
  const saveDraftDeferred = createDeferred();
  const toggleRowDeferred = createDeferred();

  const store = {
    sources: [
      {
        id: 'official',
        type: 'official',
        name: 'Agy-Daddy 官方源',
        enabled: true,
        priority: 0,
        builtIn: true,
        config: {},
        hasToken: false,
        targetSummary: '内置 registry.json',
        syncState: { status: 'ok', pluginCount: 1 }
      },
      {
        id: 'src_existing',
        type: 'github',
        name: '团队插件库',
        enabled: true,
        priority: 1,
        builtIn: false,
        config: { repo: 'team/plugins', ref: 'main', subpath: '', mirrorUrl: '' },
        hasToken: true,
        targetSummary: 'team/plugins#main',
        syncState: { status: 'ok', pluginCount: 2 }
      }
    ]
  };

  function buildMarketPayload() {
    const officialOn = store.sources.find((s) => s.id === 'official')?.enabled !== false;
    const anyOn = store.sources.some((s) => s.enabled !== false);
    const catalog = [];
    if (officialOn) {
      catalog.push({
        id: 'agy-daddy.cli',
        displayName: 'CLI Helper',
        description: 'Official plugin',
        version: '1.0.0',
        trustLevel: 'T0',
        recommendedSpec: 'npm:@agy-daddy/plugin-cli',
        sourceId: 'official',
        sourceName: 'Agy-Daddy 官方源',
        sourceType: 'official'
      });
    }
    return {
      ok: true,
      plugins: [],
      catalog: anyOn ? catalog : [],
      marketplace: {
        sources: store.sources.map((s) => ({ ...s })),
        entriesBySource: {},
        partialErrors: []
      }
    };
  }

  const { calls, fetchFn } = createMockBridgeFetch({
    '/host/plugins': () => buildMarketPayload(),
    '/host/marketplace/sources': async () => {
      await sourcesDeferred.promise;
      return { ok: true, sources: store.sources.map((s) => ({ ...s })) };
    },
    '/host/marketplace/sources/test': async (body) => {
      if (!body.sourceId) {
        await testDraftDeferred.promise;
        return {
          ok: true,
          latencyMs: 185,
          pluginCount: 2,
          samplePlugins: [{ id: 'team.a', displayName: 'Team A', version: '1.0.0' }]
        };
      }
      return { ok: true, latencyMs: 90, pluginCount: 2 };
    },
    '/host/marketplace/sources/save': async (body) => {
      await saveDraftDeferred.promise;
      const newSrc = {
        id: body.id || 'src_npm_new',
        type: body.type,
        name: body.name || 'npm: registry.npmmirror.com',
        enabled: body.enabled !== false,
        priority: body.id ? 1 : store.sources.length,
        builtIn: false,
        config: body.config,
        hasToken: Boolean(body.token) || (Boolean(body.id) && !body.clearToken),
        targetSummary: `${body.config.registryUrl} (${(body.config.packages || []).join(', ')})`,
        syncState: { status: 'error', pluginCount: 0, errorMessage: '模拟同步超时' }
      };
      if (!body.id) {
        store.sources.push(newSrc);
      } else {
        const idx = store.sources.findIndex((s) => s.id === body.id);
        if (idx >= 0) store.sources[idx] = { ...store.sources[idx], ...newSrc };
      }
      return {
        ok: true,
        saved: true,
        source: newSrc,
        sources: store.sources.map((s) => ({ ...s })),
        syncOk: false,
        syncError: { errorCode: 'SOURCE_NETWORK_TIMEOUT', errorMessage: '连接超时' },
        ...buildMarketPayload()
      };
    },
    '/host/marketplace/sources/toggle': async (body) => {
      await toggleRowDeferred.promise;
      const target = store.sources.find((s) => s.id === body.sourceId);
      if (target) target.enabled = Boolean(body.enabled);
      return { ok: true, source: target, sources: store.sources.map((s) => ({ ...s })), ...buildMarketPayload() };
    },
    '/host/marketplace/sources/reorder': (body) => {
      const idx = store.sources.findIndex((s) => s.id === body.sourceId);
      if (idx > 1 && body.direction === 'up') {
        const tmp = store.sources[idx - 1];
        store.sources[idx - 1] = store.sources[idx];
        store.sources[idx] = tmp;
        store.sources.forEach((s, i) => { s.priority = i; });
      }
      return { ok: true, sources: store.sources.map((s) => ({ ...s })), ...buildMarketPayload() };
    },
    '/host/marketplace/sources/remove': (body) => {
      store.sources = store.sources.filter((s) => s.id !== body.sourceId);
      store.sources.forEach((s, i) => { s.priority = i; });
      return { ok: true, removedId: body.sourceId, sources: store.sources.map((s) => ({ ...s })), ...buildMarketPayload() };
    }
  });

  const host = createHostRuntime({
    document: doc,
    window: { location: { href: 'https://127.0.0.1:51410/' } },
    fetch: fetchFn,
    bridgePort: 19888,
    hostToken: 'test-token',
    anchorsRegistry: buildTestAnchors()
  });

  try {
    await host.openSettings({ tab: 'plugins' });
    await flushAsync();
    const shadow = doc.getElementById('agy-daddy-host').shadowRoot;

    // 1. 通用页市场预览区存在「来源设置」入口按钮
    const entryBtn = shadow.querySelector('#agy-marketplace-sources-entry-btn');
    assert.ok(entryBtn);
    entryBtn.click();

    // 2. 点击「来源设置」后立即展示 loading spinner，不得空白等待
    const loadingRow = shadow.querySelector('#agy-marketplace-sources-loading');
    assert.ok(loadingRow);
    assert.ok(loadingRow.querySelector('.ag-spinner'));
    assert.match(loadingRow.textContent, /正在加载来源配置/);

    sourcesDeferred.resolve();
    await flushAsync();

    // 3. 内置 official 仅允许 toggle，隐藏编辑/删除/排序
    const officialRow = shadow.querySelector('[data-source-row="official"]');
    assert.ok(officialRow);
    assert.ok(officialRow.querySelector('[data-source-toggle="official"]'));
    assert.equal(officialRow.querySelector('[data-source-edit="official"]'), null);
    assert.equal(officialRow.querySelector('[data-source-delete="official"]'), null);
    assert.equal(officialRow.querySelector('[data-source-move-up="official"]'), null);

    // 4. 点击「添加来源」打开弹窗，切换 npm，点击 npmmirror 预设胶囊，填写包名
    shadow.querySelector('#agy-source-add-btn').click();
    assert.ok(shadow.querySelector('#agy-marketplace-source-modal'));

    // Esc 仅关子弹窗，不关闭设置面板
    doc.dispatchEvent({ type: 'keydown', key: 'Escape' });
    assert.equal(shadow.querySelector('#agy-marketplace-source-modal'), null);
    assert.equal(host.getSettingsMode(), 'modal');

    // 重新打开添加弹窗，切到 npm，测试连接 spinner 与禁用防连点
    shadow.querySelector('#agy-source-add-btn').click();
    shadow.querySelector('[data-source-type-tab="npm"]').click();
    shadow.querySelector('[data-npm-preset="npmmirror"]').click();
    assert.equal(shadow.querySelector('#agy-source-field-registryUrl').value, 'https://registry.npmmirror.com');

    const pkgInput = shadow.querySelector('#agy-source-field-packages');
    pkgInput.value = '@my-team/plugin-a';
    pkgInput.dispatchEvent({ type: 'input', target: pkgInput });

    shadow.querySelector('#agy-source-modal-test-btn').click();
    const testBtnBusy = shadow.querySelector('#agy-source-modal-test-btn');
    assert.equal(testBtnBusy.disabled, true);
    assert.ok(testBtnBusy.querySelector('.ag-spinner'));
    assert.match(testBtnBusy.textContent, /测试连接中/);
    assert.equal(shadow.querySelector('[data-source-type-tab="github"]').disabled, true);

    testDraftDeferred.resolve();
    await flushAsync();
    const testRes = shadow.querySelector('#agy-source-modal-test-result');
    assert.ok(testRes);
    assert.equal(testRes.getAttribute('data-tone'), 'ok');
    assert.match(testRes.textContent, /连接成功.*2 个插件/);

    // 5. 点击「保存」-> 立即展示保存并同步中 spinner & 禁用，保存后即使同步失败仍保留配置
    shadow.querySelector('#agy-source-modal-save-btn').click();
    const saveBtnBusy = shadow.querySelector('#agy-source-modal-save-btn');
    assert.equal(saveBtnBusy.disabled, true);
    assert.ok(saveBtnBusy.querySelector('.ag-spinner'));
    assert.match(saveBtnBusy.textContent, /保存并同步中/);

    saveDraftDeferred.resolve();
    await flushAsync();
    assert.equal(shadow.querySelector('#agy-marketplace-source-modal'), null);
    assert.ok(shadow.querySelector('[data-source-row="src_npm_new"]'));
    assert.equal(shadow.querySelector('#agy-manage-toast').getAttribute('data-tone'), 'warn');

    // 6. 上移排序
    shadow.querySelector('[data-source-move-up="src_npm_new"]').click();
    await flushAsync();
    assert.ok(calls.some((c) => c.path === '/host/marketplace/sources/reorder' && c.body.sourceId === 'src_npm_new' && c.body.direction === 'up'));

    // 7. 编辑既有来源：类型锁定不可改，hasToken 留空保持不变，支持清除凭据
    shadow.querySelector('[data-source-edit="src_existing"]').click();
    assert.equal(shadow.querySelector('[data-source-type-tab="npm"]').disabled, true);
    assert.match(shadow.querySelector('#agy-source-field-token').placeholder, /留空保持不变/);
    shadow.querySelector('#agy-source-clear-token-btn').click();
    assert.match(shadow.querySelector('#agy-source-clear-token-btn').textContent, /已标记清除/);
    shadow.querySelector('#agy-source-modal-cancel-btn').click();

    // 8. 两步确认删除
    shadow.querySelector('[data-source-delete="src_existing"]').click();
    assert.match(shadow.querySelector('[data-source-delete="src_existing"]').textContent, /确认删除\?/);
    shadow.querySelector('[data-source-delete="src_existing"]').click();
    await flushAsync();
    assert.equal(shadow.querySelector('[data-source-row="src_existing"]'), null);

    // 9. 行内禁用（带 spinner 与行内禁用）并将全部来源禁用后返回通用页验证空态
    const officialToggle = shadow.querySelector('[data-source-toggle="official"]');
    officialToggle.checked = false;
    officialToggle.dispatchEvent({ type: 'change', target: officialToggle });
    assert.ok(shadow.querySelector('[data-source-busy="official"] .ag-spinner'));
    assert.equal(shadow.querySelector('[data-source-toggle="official"]').disabled, true);
    toggleRowDeferred.resolve();
    await flushAsync();

    // 停用剩余源
    const npmToggle = shadow.querySelector('[data-source-toggle="src_npm_new"]');
    npmToggle.checked = false;
    npmToggle.dispatchEvent({ type: 'change', target: npmToggle });
    await flushAsync();

    shadow.querySelector('#agy-marketplace-sources-back-btn').click();
    const preview = shadow.querySelector('#agy-plugin-marketplace-preview');
    assert.ok(preview);
    assert.match(preview.textContent, /当前未启用任何插件来源/);
    assert.ok(preview.querySelector('#agy-marketplace-empty-manage-sources-btn'));
  } finally {
    await host.dispose();
  }
});

test('全屏市场：来源筛选、同 ID 冲突提示、部分失败降级横幅、隐私统计隔离与跨源覆盖 + 权限确认 (AC-7 ~ AC-13)', async () => {
  const doc = createMockDocument();
  const refreshDeferred = createDeferred();

  const payload = {
    ok: true,
    plugins: [
      {
        id: 'third.demo',
        displayName: 'Third Demo',
        description: 'Already installed from A',
        version: '1.0.0',
        trustLevel: 'T2',
        enabled: true,
        active: true,
        permissions: [],
        marketplaceSourceId: 'src_a',
        marketplaceSourceType: 'npm',
        privateSource: true
      }
    ],
    catalog: [
      {
        id: 'shared.plugin',
        displayName: 'Shared Plugin',
        description: 'From private npm source A',
        version: '2.0.0',
        trustLevel: 'T2',
        recommendedSpec: 'npm:@team/shared@2.0.0',
        installSpec: 'npm:@team/shared@2.0.0',
        sourceId: 'src_a',
        sourceName: '团队私服 npm',
        sourceType: 'npm',
        privateSource: true,
        shadowedCount: 1,
        shadowedSources: [{ sourceId: 'src_b', sourceName: '自建 Git', sourceType: 'git', version: '1.5.0' }],
        marketStats: { eligible: false, privateSource: true }
      },
      {
        id: 'git.only',
        displayName: 'Git Custom Plugin',
        description: 'From custom git',
        version: '1.1.0',
        trustLevel: 'T2',
        recommendedSpec: 'git+https://git.corp/plugins/demo.git',
        installSpec: 'git+https://git.corp/plugins/demo.git',
        sourceId: 'src_b',
        sourceName: '自建 Git',
        sourceType: 'git',
        privateSource: true,
        shadowedCount: 0,
        marketStats: { eligible: false, privateSource: true }
      }
    ],
    marketplace: {
      sources: [
        { id: 'official', type: 'official', name: 'Agy-Daddy 官方源', enabled: true, priority: 0, builtIn: true },
        { id: 'src_a', type: 'npm', name: '团队私服 npm', enabled: true, priority: 1, builtIn: false },
        { id: 'src_b', type: 'git', name: '自建 Git', enabled: true, priority: 2, builtIn: false }
      ],
      entriesBySource: {
        official: [],
        src_a: [
          {
            id: 'third.demo',
            displayName: 'Third Demo',
            description: 'From A',
            version: '1.0.0',
            trustLevel: 'T2',
            installSpec: 'npm:@team/demo@1.0.0',
            sourceId: 'src_a',
            sourceName: '团队私服 npm',
            sourceType: 'npm',
            privateSource: true,
            installed: true,
            installedFromSourceId: 'src_a'
          },
          {
            id: 'shared.plugin',
            displayName: 'Shared Plugin',
            description: 'From A',
            version: '2.0.0',
            trustLevel: 'T2',
            installSpec: 'npm:@team/shared@2.0.0',
            sourceId: 'src_a',
            sourceName: '团队私服 npm',
            sourceType: 'npm',
            privateSource: true
          }
        ],
        src_b: [
          {
            id: 'third.demo',
            displayName: 'Third Demo',
            description: 'From B (cross-source)',
            version: '1.2.0',
            trustLevel: 'T2',
            installSpec: 'https://git.corp/plugins/demo.git',
            sourceId: 'src_b',
            sourceName: '自建 Git',
            sourceType: 'git',
            privateSource: true,
            installed: true,
            installedFromSourceId: 'src_a'
          }
        ]
      },
      partialErrors: [
        { sourceId: 'src_b', sourceName: '自建 Git', errorCode: 'SOURCE_NETWORK_TIMEOUT', errorMessage: '连接超时', usingCachedFallback: true }
      ]
    }
  };

  const { calls, fetchFn } = createMockBridgeFetch({
    '/host/plugins': () => payload,
    '/host/marketplace/refresh': async () => {
      await refreshDeferred.promise;
      return { ...payload, refreshedAt: '2026-11-29T16:00:00.000Z' };
    },
    '/host/plugins/install': (body) => {
      if (body.sourceId === 'src_b' && !body.confirmCrossSourceReplace) {
        return {
          ok: false,
          errorCode: 'CROSS_SOURCE_REPLACE_CONFIRM',
          needsCrossSourceConfirm: true,
          conflict: {
            pluginId: 'third.demo',
            displayName: 'Third Demo',
            fromSourceId: 'src_a',
            fromSourceName: '团队私服 npm',
            fromVersion: '1.0.0',
            toSourceId: 'src_b',
            toSourceName: '自建 Git',
            toVersion: '1.2.0',
            spec: body.spec
          }
        };
      }
      if (body.confirmCrossSourceReplace && (!body.grantedPermissions || body.grantedPermissions.length === 0)) {
        return {
          ok: false,
          needsPermissionConfirm: true,
          spec: body.spec,
          trustPolicy: { trustLevel: 'T2', denied: ['fs:user-files'], needsConfirmation: [], granted: [], warnings: [] }
        };
      }
      return {
        ok: true,
        plugin: { id: 'third.demo', version: '1.2.0' },
        ...payload
      };
    }
  });

  const host = createHostRuntime({
    document: doc,
    window: { location: { href: 'https://127.0.0.1:51410/' } },
    fetch: fetchFn,
    bridgePort: 19888,
    hostToken: 'test-token',
    anchorsRegistry: buildTestAnchors()
  });

  try {
    await host.openSettings({ tab: 'marketplace' });
    await flushAsync();
    const shadow = doc.getElementById('agy-daddy-host').shadowRoot;

    // 1. 部分失败降级横幅与来源筛选栏
    assert.ok(shadow.querySelector('#agy-marketplace-partial-error-banner'));
    assert.match(shadow.querySelector('#agy-marketplace-partial-error-banner').textContent, /自建 Git/);
    assert.ok(shadow.querySelector('#agy-marketplace-source-filter-bar'));

    // 2. 全部视图卡片展示冲突提示与私有源统计隔离
    const sharedCard = shadow.querySelector('[data-catalog-id="shared.plugin"]');
    assert.ok(sharedCard);
    assert.match(sharedCard.textContent, /另有 1 个来源包含同名插件/);
    assert.equal(sharedCard.querySelector('[data-market-stat="private-source"]').textContent, 'npm · 私有源');
    assert.equal(sharedCard.querySelector('[data-market-stat="stars"]'), null);

    const gitCard = shadow.querySelector('[data-catalog-id="git.only"]');
    assert.equal(gitCard.querySelector('[data-market-stat="private-source"]').textContent, 'Git · 自定义');

    // 3. 刷新目录立即渲染 spinner 并禁用
    shadow.querySelector('#agy-marketplace-refresh-btn').click();
    const refreshBusy = shadow.querySelector('#agy-marketplace-refresh-btn');
    assert.equal(refreshBusy.disabled, true);
    assert.ok(refreshBusy.querySelector('.ag-spinner'));
    assert.match(refreshBusy.textContent, /刷新中/);
    refreshDeferred.resolve();
    await flushAsync();

    // 4. 切换筛选到低优先级来源 src_b，触发跨源覆盖确认 -> 再触发 T2 权限确认 -> 成功安装
    shadow.querySelector('[data-source-filter="src_b"]').click();
    const crossCard = shadow.querySelector('[data-market-installed-id="third.demo"]');
    assert.ok(crossCard);
    const installBtn = crossCard.querySelector('[data-catalog-install="third.demo"]');
    assert.match(installBtn.textContent, /覆盖安装/);
    installBtn.click();
    await flushAsync();

    const crossBox = shadow.querySelector('#agy-cross-source-confirm-box');
    assert.ok(crossBox);
    assert.match(crossBox.textContent, /团队私服 npm.*自建 Git/);
    shadow.querySelector('#agy-cross-source-confirm-btn').click();
    await flushAsync();

    // 确认跨源后紧接着出现 T2 权限确认，且确认权限时保留 confirmCrossSourceReplace 和 sourceId
    assert.ok(shadow.querySelector('#agy-perm-confirm-box'));
    shadow.querySelector('#agy-perm-confirm-btn').click();
    await flushAsync();

    const finalInstallCall = calls.filter((c) => c.path === '/host/plugins/install').pop();
    assert.equal(finalInstallCall.body.sourceId, 'src_b');
    assert.equal(finalInstallCall.body.confirmCrossSourceReplace, true);
    assert.deepEqual(finalInstallCall.body.grantedPermissions, ['fs:user-files']);

    // 5. 底座自动更新页包含跳转「来源设置」入口链接
    await host.openSettings({ tab: 'updates' });
    await flushAsync();
    const jumpBtn = shadow.querySelector('#agy-jump-marketplace-sources-btn');
    assert.ok(jumpBtn);
    jumpBtn.click();
    await flushAsync();
    assert.ok(shadow.querySelector('#agy-marketplace-sources-view'));
  } finally {
    await host.dispose();
  }
});

test('构建产物 dist/host-renderer.js 可在隔离 VM 上下文编译并暴露 __AGYMarketplaceSourcesUI', async () => {
  const bundlePath = path.join(HOST_ROOT, 'dist', 'host-renderer.js');
  const code = fs.readFileSync(bundlePath, 'utf8');
  const doc = createMockDocument();
  const ctx = vm.createContext({
    document: doc,
    location: { href: 'https://127.0.0.1:51410/' },
    URL,
    console,
    Math,
    Date,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval
  });
  ctx.window = ctx;
  ctx.globalThis = ctx;
  ctx.self = ctx;

  new vm.Script(code, { filename: 'host-renderer.js' }).runInContext(ctx);
  assert.ok(ctx.__AGYMarketplaceSourcesUI);
  assert.equal(typeof ctx.__AGYMarketplaceSourcesUI.validateSourceDraftLocally, 'function');
  assert.ok(ctx.__AGYDaddyHost);
  await ctx.__AGYDaddyHost.dispose();
});

test('弹窗视口/容器高度约束与滚动布局回归测试 (AGYD-81)', () => {
  const cssPath = path.join(HOST_ROOT, 'src', 'renderer', 'styles.css');
  const css = fs.readFileSync(cssPath, 'utf8');

  const extractBlock = (selector) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = css.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\}`, 'm'));
    assert.ok(match, `missing CSS rule for ${selector}`);
    return match[1];
  };

  for (const backdropSel of ['.ag-modal-backdrop', '.ag-field-modal-backdrop']) {
    const block = extractBlock(backdropSel);
    assert.match(block, /box-sizing:\s*border-box/);
    assert.match(block, /overflow:\s*hidden/);
    assert.match(block, /overscroll-behavior:\s*contain/);
  }

  for (const dialogSel of ['.ag-modal-dialog', '.ag-field-modal-dialog', '.ag-source-modal-dialog']) {
    const block = extractBlock(dialogSel);
    assert.match(block, /max-width:\s*100%/);
    assert.match(block, /max-height:\s*100%/);
    assert.match(block, /min-height:\s*0/);
    assert.doesNotMatch(block, /100vh|100vw/);
  }

  const bodyBlock = extractBlock('.ag-field-modal-body');
  assert.match(bodyBlock, /flex:\s*1\s+1\s+auto/);
  assert.match(bodyBlock, /min-height:\s*0/);
  assert.match(bodyBlock, /overflow-y:\s*auto/);
  assert.match(bodyBlock, /overscroll-behavior:\s*contain/);

  const sourceBodyChildBlock = extractBlock('.ag-source-modal-body > *');
  assert.match(sourceBodyChildBlock, /flex-shrink:\s*0/);

  // 验证三种页签与编辑态均具备固定 Header + 可滚动 Body + 固定 Footer 结构
  const bundlePath = path.join(HOST_ROOT, 'dist', 'host-renderer.js');
  const code = fs.readFileSync(bundlePath, 'utf8');
  const doc = createMockDocument();
  const ctx = vm.createContext({
    document: doc,
    location: { href: 'https://127.0.0.1:51410/' },
    URL,
    console,
    Math,
    Date,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval
  });
  ctx.window = ctx;
  ctx.globalThis = ctx;
  ctx.self = ctx;
  new vm.Script(code, { filename: 'host-renderer.js' }).runInContext(ctx);
  const msui = ctx.__AGYMarketplaceSourcesUI;

  try {
    for (const [type, mode] of [['github', 'create'], ['npm', 'create'], ['git', 'create'], ['github', 'edit']]) {
      const container = doc.createElement('div');
      msui.renderMarketplaceSourceModal({
        doc,
        container,
        modalState: {
          mode,
          type,
          name: '',
          enabled: true,
          token: '',
          hasToken: mode === 'edit',
          clearToken: false,
          config: type === 'npm'
            ? { registryUrl: 'https://registry.npmjs.org', discoverMode: 'packages', packages: '@demo/a' }
            : (type === 'git' ? { repoUrl: 'https://gitlab.com/org/repo.git', authType: 'token' } : { repo: '' }),
          fieldErrors: { repo: 'invalid' },
          formError: 'check fields',
          testResult: { ok: false, error: 'timeout' },
          testing: false,
          saving: false
        },
        hasBridge: true,
        handlers: {}
      });
      const dialog = container.querySelector('#agy-marketplace-source-modal');
      assert.ok(dialog, `${type}/${mode}: missing dialog`);
      assert.ok(dialog.querySelector('.ag-field-modal-header'), `${type}/${mode}: missing header`);
      assert.ok(dialog.querySelector('.ag-field-modal-body.ag-source-modal-body'), `${type}/${mode}: missing scrollable body`);
      assert.ok(dialog.querySelector('.ag-field-modal-footer'), `${type}/${mode}: missing footer`);
      assert.ok(dialog.querySelector('#agy-source-modal-close'), `${type}/${mode}: missing close btn`);
      assert.ok(dialog.querySelector('#agy-source-modal-save-btn'), `${type}/${mode}: missing save btn`);
      assert.ok(dialog.querySelector('#agy-source-field-enabled'), `${type}/${mode}: missing enabled toggle`);
    }
  } finally {
    void ctx.__AGYDaddyHost?.dispose?.();
  }
});
