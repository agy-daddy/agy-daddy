// @ts-check
'use strict';

const path = require('node:path');
const {
  DEFAULT_TOKEN_BUDGET,
  detectActiveWorkspaceRoot,
  normalizeSingularType,
  scanCustomizations,
  buildUiPayload,
  setCustomizationEnabled,
  installCustomization,
  uninstallCustomization,
  migrateCustomizationToWorkspace,
  setWorkspaceOverride,
  readMcpServerConfig,
  saveMcpServerConfig,
  readCustomizationContent,
  revealCustomizationPath,
  listMcpConfigBackups,
  rollbackMcpConfig,
  applyMcpPolicy,
  McpToolCallLedger
} = require('./core');

const PLUGIN_ID = 'agy-daddy.customizations';

let disposers = [];
let activeHost = null;
let activeMcpCallLedger = null;
let lastPublishedPayload = null;

function isPlainObj(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function resolveSettings(host) {
  const raw = typeof host?.settings?.get === 'function' ? host.settings.get() : {};
  const src = isPlainObj(raw) ? raw : {};
  const tokenBudget = Number(src.tokenBudget);
  return {
    displayMode: src.displayMode === 'standalone-page' ? 'standalone-page' : 'replace-native',
    viewMode: src.viewMode === 'native' ? 'native' : 'enhanced',
    showTopbarUnit: src.showTopbarUnit !== false,
    tokenBudget: Number.isFinite(tokenBudget) && tokenBudget >= 1000 ? Math.round(tokenBudget) : DEFAULT_TOKEN_BUDGET,
    autoProbeMcpTools: Boolean(src.autoProbeMcpTools)
  };
}

function resolveBaseOptions(host, body = {}) {
  const settings = resolveSettings(host);
  const explicitStateDir = body?.stateDir
    || (typeof host?.storage?.dir === 'string' && host.storage.dir ? path.dirname(host.storage.dir) : undefined)
    || (typeof host?.storage?.baseDir === 'string' && host.storage.baseDir ? path.dirname(host.storage.baseDir) : undefined);
  /** @type {Record<string, any>} */
  const base = {
    rpc: host?.rpc || null,
    tokenBudget: Number(body?.tokenBudget) > 0 ? Number(body.tokenBudget) : settings.tokenBudget,
    ...(explicitStateDir ? { stateDir: explicitStateDir } : {}),
    ...(body?.geminiConfigDir ? { geminiConfigDir: body.geminiConfigDir } : {}),
    ...(body?.homeDir ? { homeDir: body.homeDir } : {}),
    ...(body?.nativePluginsDir ? { nativePluginsDir: body.nativePluginsDir } : {}),
    ...(body?.skipRpc === true ? { skipRpc: true } : {})
  };
  const explicitWs = body?.workspaceRoot || body?.workspacePath || null;
  if (typeof explicitWs === 'string' && explicitWs.trim()) {
    base.workspaceRoot = path.resolve(explicitWs.trim());
  }
  return base;
}

async function resolveOptionsWithWorkspace(host, body = {}) {
  const opts = resolveBaseOptions(host, body);
  if (!opts.workspaceRoot) {
    const wsInfo = await detectActiveWorkspaceRoot(opts);
    if (wsInfo.root) {
      opts.workspaceRoot = wsInfo.root;
    }
  }
  return opts;
}

function buildMcpCallStatsForPayload(payload) {
  if (!activeMcpCallLedger) {
    return { totalCalls: 0, uniqueTools: 0, updatedAt: 0, topTools: [] };
  }
  const mcpItems = Array.isArray(payload?.items)
    ? payload.items.filter((it) => it && it.kind === 'mcp')
    : [];
  return activeMcpCallLedger.getSummary({ knownMcpItems: mcpItems, limit: 5 });
}

function publishSummaryState(host, payload) {
  if (!host?.state?.set || !payload) return;
  const mainBudget = payload.budgets?.customizations || { limit: DEFAULT_TOKEN_BUDGET, used: 0, warnThreshold: 16000, excludedCount: 0 };
  const rulesBudget = payload.budgets?.rules || { limit: DEFAULT_TOKEN_BUDGET, used: 0, warnThreshold: 16000, excludedCount: 0 };
  const mcpCallStats = payload.mcpCallStats || buildMcpCallStatsForPayload(payload);
  const summary = {
    scannedAt: payload.scannedAt,
    workspacePath: payload.workspacePath || '',
    workspaceName: payload.workspaceName || '',
    total: Array.isArray(payload.items) ? payload.items.length : 0,
    budgets: {
      customizations: mainBudget,
      rules: rulesBudget
    },
    mcpCallStats
  };
  try {
    host.state.set('state:customizations.summary@1', summary);
  } catch {}
}

function publishMcpStatsOnly(host) {
  if (!host?.state?.set) return;
  const base = lastPublishedPayload || {
    scannedAt: new Date().toISOString(),
    workspacePath: '',
    workspaceName: '',
    items: [],
    budgets: {
      customizations: { limit: DEFAULT_TOKEN_BUDGET, used: 0, warnThreshold: 16000, excludedCount: 0 },
      rules: { limit: DEFAULT_TOKEN_BUDGET, used: 0, warnThreshold: 16000, excludedCount: 0 }
    }
  };
  const nextStats = buildMcpCallStatsForPayload(base);
  if (lastPublishedPayload) {
    lastPublishedPayload = { ...lastPublishedPayload, mcpCallStats: nextStats };
  }
  publishSummaryState(host, { ...base, mcpCallStats: nextStats });
}

/**
 * @param {Record<string, any>} [body]
 * @param {any} [existingPayload]
 */
function resolveMutationTargetFromBody(body = {}, existingPayload = null) {
  /** @type {Record<string, any>} */
  const out = { ...body };
  if (out.id && Array.isArray(existingPayload?.items)) {
    const found = existingPayload.items.find((it) => it && it.id === out.id);
    if (found) {
      if (!out.type && !out.kind) out.type = found.rawType || found.kind;
      if (!out.name) out.name = found.name;
      if (!out.scope) out.scope = found.scope;
      if (found.kind === 'mcp' && found.mcp) {
        if (!out.serverName) out.serverName = found.mcp.serverName || found.name;
        if (!out.pluginName && found.mcp.pluginName) out.pluginName = found.mcp.pluginName;
        if (!out.mcpConfigPath && found.mcp.configPath) out.mcpConfigPath = found.mcp.configPath;
      }
    }
  }
  if (!out.type && out.kind) {
    out.type = normalizeSingularType(out.kind);
  }
  return out;
}

async function scanAndPublish(host, body = {}) {
  const opts = await resolveOptionsWithWorkspace(host, body);
  const rawScan = await scanCustomizations(opts);
  const payload = buildUiPayload(rawScan, opts);
  payload.mcpCallStats = buildMcpCallStatsForPayload(payload);
  lastPublishedPayload = payload;
  publishSummaryState(host, payload);
  return { opts, rawScan, payload };
}

/** @param {import('../../agy-daddy-host/sdk/index.d.ts').AgyHostApi} host */
async function activate(host) {
  await deactivate();
  activeHost = host;
  activeMcpCallLedger = new McpToolCallLedger(host?.storage || null);
  activeMcpCallLedger.load();
  disposers.push(() => {
    if (activeMcpCallLedger) {
      activeMcpCallLedger.flush();
      activeMcpCallLedger.clearPendingFlush();
      activeMcpCallLedger = null;
    }
    lastPublishedPayload = null;
  });

  const registerRoute = async (subPath, handler) => {
    if (typeof host?.bridge?.registerRoute !== 'function') return;
    const unreg = await host.bridge.registerRoute(subPath, handler);
    if (typeof unreg === 'function') disposers.push(unreg);
  };

  const handleScan = async (body = {}) => {
    const { payload } = await scanAndPublish(host, body || {});
    return payload;
  };

  const handleToggle = async (body = {}) => {
    const opts = await resolveOptionsWithWorkspace(host, body || {});
    let targetBody = body || {};
    if (targetBody.id && (!targetBody.name || (!targetBody.type && !targetBody.kind))) {
      const preScan = buildUiPayload(await scanCustomizations(opts), opts);
      targetBody = resolveMutationTargetFromBody(targetBody, preScan);
    }
    const result = setCustomizationEnabled(targetBody, opts);
    if (!result?.ok) return result;
    const { payload } = await scanAndPublish(host, { ...body, workspaceRoot: opts.workspaceRoot });
    try { host?.events?.emit?.('customizations:updated@1', { action: 'toggle', result }); } catch {}
    return { ...result, items: payload.items, budgets: payload.budgets, payload };
  };

  const handleInstall = async (body = {}) => {
    const opts = await resolveOptionsWithWorkspace(host, body || {});
    const req = body || {};

    // Legacy compatibility for plugin-web (/api/v1/customizations/market/catalog);
    // customizations renderer UI now switches directly to native Antigravity Marketplace (Option A).
    if (req.mode === 'market') {
      const scope = String(req.scope || 'global').trim().toLowerCase();
      const spec = String(req.source || req.spec || req.pluginId || '').trim();
      if (!spec) {
        return { ok: false, code: 'SOURCE_REQUIRED', error: 'Market plugin spec is required' };
      }
      if (scope === 'workspace' && req.isRemoteCustom) {
        return {
          ok: false,
          code: 'WORKSPACE_MARKET_UNSUPPORTED',
          error: '自定义来源插件仅支持安装到「全局」'
        };
      }
      const hostAny = /** @type {any} */ (host);
      if (scope === 'global' && typeof hostAny?.control?.invoke === 'function') {
        const installRes = await hostAny.control.invoke('/host/plugins/install', {
          spec,
          trustLevel: req.trustLevel,
          copy: req.copy !== false,
          ...(req.sourceId ? { sourceId: req.sourceId } : {})
        });
        const { payload } = await scanAndPublish(host, { ...body, workspaceRoot: opts.workspaceRoot });
        try { host?.events?.emit?.('customizations:updated@1', { action: 'install-market', result: installRes }); } catch {}
        return { ...installRes, items: payload.items, budgets: payload.budgets, payload };
      }
      return {
        ok: false,
        code: 'HOST_CONTROL_UNAVAILABLE',
        error: '当前环境未授予宿主插件安装控制权限，请前往 Agy-Daddy 插件市场安装。'
      };
    }

    const result = installCustomization(req, opts);
    if (!result?.ok) return result;
    const { payload } = await scanAndPublish(host, { ...body, workspaceRoot: opts.workspaceRoot });
    try { host?.events?.emit?.('customizations:updated@1', { action: 'install', result }); } catch {}
    return { ...result, items: payload.items, budgets: payload.budgets, payload };
  };

  const handleUninstall = async (body = {}) => {
    const opts = await resolveOptionsWithWorkspace(host, body || {});
    let targetBody = body || {};
    if (targetBody.id && (!targetBody.name || (!targetBody.type && !targetBody.kind))) {
      const preScan = buildUiPayload(await scanCustomizations(opts), opts);
      targetBody = resolveMutationTargetFromBody(targetBody, preScan);
    }
    const result = uninstallCustomization(targetBody, opts);
    if (!result?.ok) return result;
    const { payload } = await scanAndPublish(host, { ...body, workspaceRoot: opts.workspaceRoot });
    try { host?.events?.emit?.('customizations:updated@1', { action: 'uninstall', result }); } catch {}
    return { ...result, items: payload.items, budgets: payload.budgets, payload };
  };

  const handleMigrate = async (body = {}) => {
    const opts = await resolveOptionsWithWorkspace(host, body || {});
    let targetBody = body || {};
    if (targetBody.id && (!targetBody.name || (!targetBody.type && !targetBody.kind))) {
      const preScan = buildUiPayload(await scanCustomizations(opts), opts);
      targetBody = resolveMutationTargetFromBody(targetBody, preScan);
    }
    const result = migrateCustomizationToWorkspace(targetBody, opts);
    if (!result?.ok) return result;
    const { payload } = await scanAndPublish(host, { ...body, workspaceRoot: opts.workspaceRoot });
    try { host?.events?.emit?.('customizations:updated@1', { action: 'migrate', result }); } catch {}
    return { ...result, items: payload.items, budgets: payload.budgets, payload };
  };

  const handleMcpPolicy = async (body = {}) => {
    const settings = resolveSettings(host);
    const opts = await resolveOptionsWithWorkspace(host, body || {});
    let targetBody = body || {};
    if (targetBody.id && (!targetBody.serverName || !targetBody.mcpConfigPath)) {
      const preScan = buildUiPayload(await scanCustomizations(opts), opts);
      targetBody = resolveMutationTargetFromBody(targetBody, preScan);
    }
    const effectiveBody = {
      ...targetBody,
      probeTools: targetBody.probeTools !== undefined ? Boolean(targetBody.probeTools) : settings.autoProbeMcpTools,
      tokenBudget: Number(targetBody.tokenBudget) > 0 ? Number(targetBody.tokenBudget) : settings.tokenBudget
    };
    const result = await applyMcpPolicy(effectiveBody, opts);
    if (!result?.ok) return result;
    const { payload } = await scanAndPublish(host, { ...body, workspaceRoot: opts.workspaceRoot });
    try { host?.events?.emit?.('customizations:updated@1', { action: 'mcp-policy', result }); } catch {}
    return { ...result, items: payload.items, budgets: payload.budgets, payload };
  };

  const handleMcpRollback = async (body = {}) => {
    const opts = await resolveOptionsWithWorkspace(host, body || {});
    let targetBody = body || {};
    if (targetBody.id && (!targetBody.mcpConfigPath && !targetBody.pluginName)) {
      const preScan = buildUiPayload(await scanCustomizations(opts), opts);
      targetBody = resolveMutationTargetFromBody(targetBody, preScan);
    }
    const result = rollbackMcpConfig(targetBody, opts);
    if (!result?.ok) return result;
    const { payload } = await scanAndPublish(host, { ...body, workspaceRoot: opts.workspaceRoot });
    try { host?.events?.emit?.('customizations:updated@1', { action: 'mcp-rollback', result }); } catch {}
    return { ...result, items: payload.items, budgets: payload.budgets, payload };
  };

  const handleMcpBackups = async (body = {}) => {
    const opts = await resolveOptionsWithWorkspace(host, body || {});
    const backups = listMcpConfigBackups(body || {}, opts);
    return { ok: true, backups };
  };

  const handleBatchToggle = async (body = {}) => {
    const opts = await resolveOptionsWithWorkspace(host, body || {});
    const rawItems = Array.isArray(body?.items) ? body.items : [];
    const enabled = Boolean(body?.enabled);
    if (rawItems.length === 0) {
      return { ok: false, code: 'ITEMS_REQUIRED', error: 'No items selected for batch toggle' };
    }
    const preScan = buildUiPayload(await scanCustomizations(opts), opts);
    const results = [];
    let succeeded = 0;
    let failed = 0;
    for (const entry of rawItems) {
      try {
        const targetBody = resolveMutationTargetFromBody({ ...entry, enabled }, preScan);
        const res = setCustomizationEnabled(targetBody, opts);
        results.push({ id: entry.id || targetBody.name, ...res });
        if (res?.ok) succeeded += 1;
        else failed += 1;
      } catch (err) {
        failed += 1;
        results.push({ id: entry.id || entry.name, ok: false, error: err?.message || String(err) });
      }
    }
    const { payload } = await scanAndPublish(host, { ...body, workspaceRoot: opts.workspaceRoot });
    try { host?.events?.emit?.('customizations:updated@1', { action: 'batch-toggle', enabled, succeeded, failed }); } catch {}
    return { ok: failed === 0, enabled, succeeded, failed, results, items: payload.items, budgets: payload.budgets, payload };
  };

  const handleWorkspaceOverride = async (body = {}) => {
    const opts = await resolveOptionsWithWorkspace(host, body || {});
    let targetBody = body || {};
    if (targetBody.id && (!targetBody.name || (!targetBody.type && !targetBody.kind))) {
      const preScan = buildUiPayload(await scanCustomizations(opts), opts);
      targetBody = resolveMutationTargetFromBody(targetBody, preScan);
    }
    const result = setWorkspaceOverride(targetBody, opts);
    if (!result?.ok) return result;
    const { payload } = await scanAndPublish(host, { ...body, workspaceRoot: opts.workspaceRoot });
    try { host?.events?.emit?.('customizations:updated@1', { action: 'workspace-override', result }); } catch {}
    return { ...result, items: payload.items, budgets: payload.budgets, payload };
  };

  const handleMcpRead = async (body = {}) => {
    const opts = await resolveOptionsWithWorkspace(host, body || {});
    let targetBody = body || {};
    if (targetBody.id && (!targetBody.serverName || !targetBody.mcpConfigPath)) {
      const preScan = buildUiPayload(await scanCustomizations(opts), opts);
      targetBody = resolveMutationTargetFromBody(targetBody, preScan);
    }
    return readMcpServerConfig(targetBody, opts);
  };

  const handleMcpSave = async (body = {}) => {
    const opts = await resolveOptionsWithWorkspace(host, body || {});
    let targetBody = body || {};
    if (targetBody.id && (!targetBody.serverName || !targetBody.mcpConfigPath)) {
      const preScan = buildUiPayload(await scanCustomizations(opts), opts);
      targetBody = resolveMutationTargetFromBody(targetBody, preScan);
    }
    const result = saveMcpServerConfig(targetBody, opts);
    if (!result?.ok) return result;
    const { payload } = await scanAndPublish(host, { ...body, workspaceRoot: opts.workspaceRoot });
    try { host?.events?.emit?.('customizations:updated@1', { action: 'mcp-save', result }); } catch {}
    return { ...result, items: payload.items, budgets: payload.budgets, payload };
  };

  const handleReadContent = async (body = {}) => {
    const opts = await resolveOptionsWithWorkspace(host, body || {});
    let targetBody = body || {};
    if (targetBody.id && !targetBody.sourcePath && !targetBody.path) {
      const preScan = buildUiPayload(await scanCustomizations(opts), opts);
      const found = preScan.items.find((it) => it && it.id === targetBody.id);
      if (found?.sourcePath) targetBody = { ...targetBody, sourcePath: found.sourcePath };
    }
    return readCustomizationContent(targetBody, opts);
  };

  const handleReveal = async (body = {}) => {
    const opts = await resolveOptionsWithWorkspace(host, body || {});
    let targetBody = body || {};
    if (targetBody.id && !targetBody.sourcePath && !targetBody.path) {
      const preScan = buildUiPayload(await scanCustomizations(opts), opts);
      const found = preScan.items.find((it) => it && it.id === targetBody.id);
      if (found?.sourcePath) targetBody = { ...targetBody, sourcePath: found.sourcePath };
    }
    return revealCustomizationPath(targetBody, opts);
  };

  // Legacy compatibility for plugin-web; customizations renderer UI no longer calls /market/catalog.
  const handleMarketCatalog = async () => {
    const hostAny = /** @type {any} */ (host);
    if (typeof hostAny?.control?.invoke !== 'function') {
      return { ok: true, catalog: [], available: false };
    }
    try {
      const res = await hostAny.control.invoke('/host/plugins', {});
      const catalog = Array.isArray(res?.catalog) ? res.catalog : [];
      return { ok: true, catalog, available: true };
    } catch (err) {
      return { ok: false, catalog: [], available: false, error: err?.message || String(err) };
    }
  };

  const handleMcpCallStats = async (body = {}) => {
    const limit = Number(body?.limit) > 0 ? Number(body.limit) : 5;
    const mcpItems = Array.isArray(lastPublishedPayload?.items)
      ? lastPublishedPayload.items.filter((it) => it && it.kind === 'mcp')
      : [];
    const stats = activeMcpCallLedger
      ? activeMcpCallLedger.getSummary({ knownMcpItems: mcpItems, limit })
      : { totalCalls: 0, uniqueTools: 0, updatedAt: 0, topTools: [] };
    return { ok: true, mcpCallStats: stats };
  };

  if (typeof host?.events?.on === 'function') {
    const unsubMcpCalls = await host.events.on('telemetry:mcp-tool-calls@1', (/** @type {any} */ payload) => {
      const calls = Array.isArray(payload?.calls) ? payload.calls : [];
      if (calls.length === 0 || !activeMcpCallLedger) return;
      const res = activeMcpCallLedger.recordCalls(calls, { deferPersist: true, debounceMs: 1200 });
      if (res.changed) {
        publishMcpStatsOnly(host);
      }
    });
    if (typeof unsubMcpCalls === 'function') disposers.push(unsubMcpCalls);
  }

  // 晚启动回拉：软消费可选 context.getRecentMcpToolCalls(0)
  if (typeof host?.services?.call === 'function') {
    try {
      const bf = await host.services.call('context', 'getRecentMcpToolCalls', [0], { optional: true, timeoutMs: 2000 });
      if (bf?.ok && Array.isArray(bf.value) && bf.value.length > 0 && activeMcpCallLedger) {
        const res = activeMcpCallLedger.recordCalls(bf.value, { deferPersist: true, debounceMs: 1200 });
        if (res.changed) publishMcpStatsOnly(host);
      }
    } catch {}
  }

  await registerRoute('/scan', handleScan);
  await registerRoute('/toggle', handleToggle);
  await registerRoute('/batch-toggle', handleBatchToggle);
  await registerRoute('/workspace-override', handleWorkspaceOverride);
  await registerRoute('/install', handleInstall);
  await registerRoute('/uninstall', handleUninstall);
  await registerRoute('/migrate', handleMigrate);
  await registerRoute('/promote', handleMigrate);
  await registerRoute('/mcp/policy', handleMcpPolicy);
  await registerRoute('/mcp-policy', handleMcpPolicy);
  await registerRoute('/mcp/read', handleMcpRead);
  await registerRoute('/mcp/save', handleMcpSave);
  await registerRoute('/mcp/rollback', handleMcpRollback);
  await registerRoute('/mcp/backups', handleMcpBackups);
  await registerRoute('/mcp/call-stats', handleMcpCallStats);
  await registerRoute('/read-content', handleReadContent);
  await registerRoute('/reveal', handleReveal);
  await registerRoute('/market/catalog', handleMarketCatalog);

  if (typeof host?.services?.provide === 'function') {
    const unprovide = await host.services.provide('customizations-node', {
      scan: (body) => handleScan(body),
      toggle: (body) => handleToggle(body),
      batchToggle: (body) => handleBatchToggle(body),
      workspaceOverride: (body) => handleWorkspaceOverride(body),
      install: (body) => handleInstall(body),
      uninstall: (body) => handleUninstall(body),
      migrate: (body) => handleMigrate(body),
      readContent: (body) => handleReadContent(body),
      mcpRead: (body) => handleMcpRead(body),
      mcpSave: (body) => handleMcpSave(body),
      applyMcpPolicy: (body) => handleMcpPolicy(body),
      rollbackMcpConfig: (body) => handleMcpRollback(body),
      listMcpBackups: (body) => handleMcpBackups(body),
      getMcpCallStats: (body) => handleMcpCallStats(body),
      marketCatalog: () => handleMarketCatalog()
    }, { version: '1.0.0', realm: 'node' });
    if (typeof unprovide === 'function') disposers.push(unprovide);
  }

  if (typeof host?.commands?.register === 'function') {
    const regCmd = async (id, fn) => {
      const un = await host.commands.register(id, fn);
      if (typeof un === 'function') disposers.push(un);
    };
    await regCmd('customizations.openCenter', async (opts = {}) => {
      try {
        if (typeof host?.services?.call === 'function') {
          const res = await host.services.call('customizations', 'openCenter', [opts], { optional: true });
          if (res?.ok) return res.value;
        }
      } catch {}
      try { host?.events?.emit?.('customizations:open-center@1', opts || {}); } catch {}
      return { ok: true, dispatched: true };
    });
    await regCmd('customizations.toggleViewMode', async () => {
      const cur = resolveSettings(host);
      const nextViewMode = cur.viewMode === 'native' ? 'enhanced' : 'native';
      if (typeof host?.settings?.update === 'function') {
        await host.settings.update({ viewMode: nextViewMode });
      }
      try { host?.events?.emit?.('customizations:display-mode-changed@1', { viewMode: nextViewMode, displayMode: cur.displayMode }); } catch {}
      return { ok: true, viewMode: nextViewMode };
    });
    await regCmd('customizations.refresh', async (body = {}) => {
      return await handleScan(body);
    });
  }

  if (typeof host?.settings?.onChange === 'function') {
    const unsubSettings = host.settings.onChange((vals, changedKeys) => {
      if (Array.isArray(changedKeys) && changedKeys.includes('tokenBudget')) {
        void scanAndPublish(host, {}).catch(() => {});
      }
    });
    if (typeof unsubSettings === 'function') disposers.push(unsubSettings);
  }
}

async function deactivate() {
  for (const fn of disposers.splice(0)) {
    try { await fn(); } catch {}
  }
  activeHost = null;
}

module.exports = {
  PLUGIN_ID,
  activate,
  deactivate,
  resolveSettings
};
