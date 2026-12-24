// @ts-check
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { resolveActiveCdpTarget, CdpClient } = require('./cdp');
const { loadAnchorsRegistry, loadHealthAnchorsRegistry, buildResolvedAnchorsMap } = require('./anchors');
const { buildIsolatedWorldPluginScript } = require('./isolated-runtime');
const { NativeI18nInterceptor } = require('./native-i18n-interceptor');

const DEFAULT_HOST_BUNDLE_PATH = path.resolve(__dirname, '..', '..', 'dist', 'host-renderer.js');
const HOST_PKG_VERSION = require('../../package.json').version;
const hostBundleSourceCache = new Map(); // absPath -> { mtimeMs, size, source }
const pluginRendererBundleCache = new Map(); // `${entryAbs}\0${rootAbs}` -> { deps: [{ fileAbs, mtimeMs, size }], source }

function isBundleCacheFresh(entry) {
  if (!entry || !Array.isArray(entry.deps) || entry.deps.length === 0) return false;
  for (const dep of entry.deps) {
    let st;
    try {
      st = fs.statSync(dep.fileAbs);
    } catch {
      return false;
    }
    if (st.mtimeMs !== dep.mtimeMs || st.size !== dep.size) {
      return false;
    }
  }
  return true;
}

function buildHostBootstrapScript(bundleSource, bootOptions = {}) {
  const serialized = JSON.stringify(bootOptions);
  return `(function(){
'use strict';
globalThis.__AGY_DADDY_BOOT_OPTIONS__ = ${serialized};
${bundleSource}
return { ok: Boolean(globalThis.__AGYDaddyHost), version: globalThis.__AGYDaddyHost && globalThis.__AGYDaddyHost.version ? globalThis.__AGYDaddyHost.version : null };
})();`;
}

function resolveLocalModuleFile(fromFile, reqSpec, pluginRoot) {
  if (!reqSpec.startsWith('./') && !reqSpec.startsWith('../')) return null;
  const base = path.resolve(path.dirname(fromFile), reqSpec);
  const candidates = [base, `${base}.js`, `${base}.json`, path.join(base, 'index.js')];
  const rootPrefix = pluginRoot.endsWith(path.sep) ? pluginRoot : `${pluginRoot}${path.sep}`;
  for (const cand of candidates) {
    if (cand !== pluginRoot && !cand.startsWith(rootPrefix)) continue;
    if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return cand;
  }
  return null;
}

function bundlePluginRendererSource(rendererPath, pluginRoot = path.dirname(path.dirname(rendererPath))) {
  const entryAbs = path.resolve(rendererPath);
  const rootAbs = path.resolve(pluginRoot);
  const cacheKey = `${entryAbs}\0${rootAbs}`;
  const cached = pluginRendererBundleCache.get(cacheKey);
  if (cached && isBundleCacheFresh(cached)) {
    return cached.source;
  }

  const entryStat = fs.statSync(entryAbs);
  const entrySrc = fs.readFileSync(entryAbs, 'utf8');
  if (!/require\(\s*['"]\.\.?\/[^'"]+['"]\s*\)/.test(entrySrc)) {
    if (pluginRendererBundleCache.size >= 200) pluginRendererBundleCache.clear();
    pluginRendererBundleCache.set(cacheKey, {
      deps: [{ fileAbs: entryAbs, mtimeMs: entryStat.mtimeMs, size: entryStat.size }],
      source: entrySrc
    });
    return entrySrc;
  }

  const modules = new Map();
  const deps = [];
  const visitedFiles = new Set();
  const visit = (fileAbs) => {
    const relKey = './' + path.relative(rootAbs, fileAbs).replace(/\\/g, '/');
    if (modules.has(relKey)) return;
    if (!visitedFiles.has(fileAbs)) {
      visitedFiles.add(fileAbs);
      const st = fileAbs === entryAbs ? entryStat : fs.statSync(fileAbs);
      deps.push({ fileAbs, mtimeMs: st.mtimeMs, size: st.size });
    }
    const raw = fileAbs === entryAbs ? entrySrc : fs.readFileSync(fileAbs, 'utf8');
    if (fileAbs.endsWith('.json')) {
      modules.set(relKey, { isJson: true, code: raw, map: {} });
      return;
    }
    const localMap = {};
    const reqRe = /require\(\s*['"](\.\.?\/[^'"]+)['"]\s*\)/g;
    let m;
    const nextFiles = [];
    while ((m = reqRe.exec(raw)) !== null) {
      const spec = m[1];
      const target = resolveLocalModuleFile(fileAbs, spec, rootAbs);
      if (target) {
        const targetRel = './' + path.relative(rootAbs, target).replace(/\\/g, '/');
        localMap[spec] = targetRel;
        nextFiles.push(target);
      }
    }
    modules.set(relKey, { isJson: false, code: raw, map: localMap });
    for (const nf of nextFiles) visit(nf);
  };

  visit(entryAbs);
  const entryKey = './' + path.relative(rootAbs, entryAbs).replace(/\\/g, '/');
  const factories = [];
  for (const [key, mod] of modules.entries()) {
    const mapJson = JSON.stringify(mod.map);
    if (mod.isJson) {
      factories.push(`${JSON.stringify(key)}: function(module){ module.exports = ${mod.code}; }`);
    } else {
      factories.push(
        `${JSON.stringify(key)}: function(module, exports, require, __dirname, __filename){ var __map = ${mapJson}; var __localReq = function(id){ return require(__map[id] || id, id); }; (function(require){ ${mod.code}\n })(__localReq); }`
      );
    }
  }

  const bundled = `(function(){
  var __mods = { ${factories.join(',\n')} };
  var __cache = {};
  function __req(id) {
    if (!Object.prototype.hasOwnProperty.call(__mods, id)) {
      if (typeof require === 'function' && !id.startsWith('.')) {
        try { return require(id); } catch {}
      }
      return {};
    }
    if (__cache[id]) return __cache[id].exports;
    var m = { exports: {} };
    __cache[id] = m;
    __mods[id](m, m.exports, __req, '/', id);
    return m.exports;
  }
  module.exports = __req(${JSON.stringify(entryKey)});
})();`;
  if (pluginRendererBundleCache.size >= 200) pluginRendererBundleCache.clear();
  pluginRendererBundleCache.set(cacheKey, { deps, source: bundled });
  return bundled;
}

function buildMainWorldPluginScript(pluginId, rendererSource, options = {}) {
  const pidJson = JSON.stringify(pluginId);
  const tokenJson = JSON.stringify(options.pluginToken || '');

  return `(async function(){
'use strict';
var module = { exports: {} };
var exports = module.exports;
${rendererSource}
var host = globalThis.__AGYDaddyHost;
if (!host || typeof host.mountPlugin !== 'function') {
  throw new Error('__AGYDaddyHost not initialized before mounting ' + ${pidJson});
}
return await host.mountPlugin(${pidJson}, module.exports, {
  pluginToken: ${tokenJson}
});
})();`;
}

const DEFAULT_INJECT_CONCURRENCY = 8;

/**
 * 以受控并发上限执行异步任务，返回与 Promise.allSettled 等价的结果数组。
 */
async function runWithConcurrency(items, concurrency, workerFn) {
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return [];
  const limit = Math.max(1, Number(concurrency) || 1);
  if (limit >= list.length || list.length === 1) {
    return Promise.allSettled(list.map((item, idx) => Promise.resolve().then(() => workerFn(item, idx))));
  }
  const results = new Array(list.length);
  let cursor = 0;
  const workerCount = Math.min(limit, list.length);
  const runners = Array.from({ length: workerCount }, async () => {
    while (cursor < list.length) {
      const idx = cursor++;
      try {
        const value = await workerFn(list[idx], idx);
        results[idx] = { status: 'fulfilled', value };
      } catch (reason) {
        results[idx] = { status: 'rejected', reason };
      }
    }
  });
  await Promise.all(runners);
  return results;
}

class CdpInjector extends EventEmitter {
  constructor(options = {}) {
    super();
    this.options = options;
    this.hostBundlePath = options.hostBundlePath || DEFAULT_HOST_BUNDLE_PATH;
    this.bridgePortOption = options.bridgePort || 0;
    this.hostTokenOption = options.hostToken || '';
    this.stateDir = options.stateDir;
    this.anchorsPath = options.anchorsPath;
    this.healthAnchors = loadHealthAnchorsRegistry(options);
    this.antigravityVersion = options.antigravityVersion || '2.33.0';
    this.bus = options.bus || null;
    this.WebSocketCtor = options.WebSocket || globalThis.WebSocket;
    this.timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 5000;
    this.cdpOptions = options.cdpOptions || {};
    this.reinjectDebounceMs = Number(options.reinjectDebounceMs) >= 0 ? Number(options.reinjectDebounceMs) : 150;
    this.injectConcurrency = Number(options.injectConcurrency) >= 1
      ? Math.floor(Number(options.injectConcurrency))
      : DEFAULT_INJECT_CONCURRENCY;
    this.getHostSettingsOption = options.getHostSettings || null;
    this.getPluginMetaMapOption = options.getPluginMetaMap || null;
    this.getPluginSettingsOption = options.getPluginSettings || null;
    this.onPluginInjectError = typeof options.onPluginInjectError === 'function' ? options.onPluginInjectError : null;
    this.onPluginInjectSuccess = typeof options.onPluginInjectSuccess === 'function' ? options.onPluginInjectSuccess : null;
    this.sessions = new Map();
    this.lastActivePlugins = [];
    this.lastCdpPort = null;
  }

  getHostSettings() {
    if (typeof this.getHostSettingsOption === 'function') {
      return this.getHostSettingsOption();
    }
    return this.getHostSettingsOption || null;
  }

  getPluginMetaMap() {
    if (typeof this.getPluginMetaMapOption === 'function') {
      return this.getPluginMetaMapOption() || {};
    }
    return this.getPluginMetaMapOption || {};
  }

  getPluginSettings(pluginId, fallback = {}) {
    if (typeof this.getPluginSettingsOption === 'function') {
      try {
        return this.getPluginSettingsOption(pluginId) || fallback;
      } catch {
        return fallback;
      }
    }
    return fallback;
  }

  getBridgePort() {
    if (typeof this.bridgePortOption === 'function') {
      return Number(this.bridgePortOption() || 0);
    }
    return Number(this.bridgePortOption || 0);
  }

  getHostToken() {
    if (typeof this.hostTokenOption === 'function') {
      return String(this.hostTokenOption() || '');
    }
    return String(this.hostTokenOption || '');
  }

  getResolvedAnchors() {
    const raw = loadAnchorsRegistry({ stateDir: this.stateDir, anchorsPath: this.anchorsPath });
    return buildResolvedAnchorsMap(raw, this.antigravityVersion);
  }

  async refreshHealthProbes(targets = [], options = {}) {
    if (targets.length === 0) return;
    const force = options?.force === true;
    let anchorSelectorsJson = null;
    const getAnchorSelectorsJson = () => {
      if (anchorSelectorsJson === null) {
        const registry = buildResolvedAnchorsMap(this.healthAnchors, this.antigravityVersion);
        const anchorSelectors = Object.fromEntries(Object.entries(registry.anchors).map(([name, def]) => [
          name, def.versions[0].selectors
        ]));
        anchorSelectorsJson = JSON.stringify(anchorSelectors);
      }
      return anchorSelectorsJson;
    };
    const probes = targets.map(async (target) => {
      const session = this.sessions.get(target.id || target.webSocketDebuggerUrl);
      if (!session?.readyForNavEvents || session.closed || session.reinjectInFlight ||
          session.target.webSocketDebuggerUrl !== target.webSocketDebuggerUrl) return;
      if (!force && session.runtimeHealthReport && (Date.now() - session.runtimeHealthReport.at <= 15000)) {
        return;
      }
      const reportId = session.xworldNonce;
      const result = await session.client.evaluate(`(() => {
        const host = globalThis.__AGYDaddyHost;
        if (!host || !document.body) return null;
        const items = Object.entries(${getAnchorSelectorsJson()}).map(([name, selectors]) => {
          const matchedSelector = selectors.find((selector) => {
            try {
              return Array.from(document.querySelectorAll(selector)).some((el) =>
                !el.closest('#agy-daddy-host,#agy-native-settings-mount,#agy-settings-modal,#agy-popover-browser-occluder'));
            } catch { return false; }
          }) || null;
          return { name, matchedSelector };
        });
        const settingsExpected = host.getSettingsMode?.() === 'native' ||
          Boolean(document.querySelector('[data-testid="settings-dialog"],[data-testid="settings-sidebar"],[data-testid="settings-content"]'));
        return { items, settingsExpected };
      })()`).catch(() => null);
      if (session.closed || session.xworldNonce !== reportId) return;
      session.healthProbe = Array.isArray(result?.items) ? result : null;
    });
    await Promise.all(probes);
  }

  readHostBundleSource() {
    const absPath = path.resolve(this.hostBundlePath);
    let stat;
    try {
      stat = fs.statSync(absPath);
    } catch {
      hostBundleSourceCache.delete(absPath);
      throw new Error(`Missing host renderer bundle at ${this.hostBundlePath}; run npm run build:renderer first`);
    }
    const cached = hostBundleSourceCache.get(absPath);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      return cached.source;
    }
    const source = fs.readFileSync(absPath, 'utf8');
    if (hostBundleSourceCache.size >= 32) hostBundleSourceCache.clear();
    hostBundleSourceCache.set(absPath, {
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      source
    });
    return source;
  }

  async injectHostShell(session, extraBootOptions = {}) {
    session.xworldNonce = crypto.randomBytes(16).toString('hex');
    session.xworldChannelName = `__agy_xworld_${session.xworldNonce}`;
    session.healthProbe = null;
    session.runtimeHealthReport = null;
    session.anchorsRegistry = this.getResolvedAnchors();
    const bundleSource = this.readHostBundleSource();
    const hostSettings = this.getHostSettings();
    const pluginMeta = this.getPluginMetaMap();
    const bootScript = buildHostBootstrapScript(bundleSource, {
      antigravityVersion: this.antigravityVersion,
      anchorsRegistry: session.anchorsRegistry,
      bridgePort: this.getBridgePort(),
      hostToken: this.getHostToken(),
      xworldNonce: session.xworldNonce,
      healthTargetId: session.targetId,
      healthReportId: session.xworldNonce,
      healthAnchors: buildResolvedAnchorsMap(this.healthAnchors, this.antigravityVersion),
      ...(hostSettings ? { hostSettings } : {}),
      pluginMeta,
      ...(extraBootOptions && extraBootOptions.initialView ? { initialView: extraBootOptions.initialView } : {})
    });
    const result = await session.client.evaluate(bootScript);
    if (result?.ok === false) throw new Error('Host renderer bootstrap did not mount');
    return result;
  }

  async notifyPluginSettingsChanged(pluginId, values = {}, changedKeys = [], secretState = null) {
    let notified = 0;
    const expr = `globalThis.__AGYDaddyHost && typeof globalThis.__AGYDaddyHost.notifyPluginSettingsChanged === 'function' ? globalThis.__AGYDaddyHost.notifyPluginSettingsChanged(${JSON.stringify(pluginId)}, ${JSON.stringify(values || {})}, ${JSON.stringify(Array.isArray(changedKeys) ? changedKeys : [])}, ${JSON.stringify(secretState && typeof secretState === 'object' ? secretState : null)}) : false`;
    for (const session of this.sessions.values()) {
      if (session.closed || !session.client?.ws) continue;
      try {
        await session.client.evaluate(expr);
        notified++;
      } catch {}
    }
    return { ok: true, notified };
  }

  async syncPluginMeta(pluginMetaMap = null, targetSession = null) {
    const meta = pluginMetaMap || this.getPluginMetaMap();
    const expr = `globalThis.__AGYDaddyHost && typeof globalThis.__AGYDaddyHost.syncPluginStates === 'function' ? globalThis.__AGYDaddyHost.syncPluginStates(${JSON.stringify(meta)}) : false`;
    const list = targetSession ? [targetSession] : Array.from(this.sessions.values());
    let notified = 0;
    for (const session of list) {
      if (!session || session.closed || !session.client?.ws) continue;
      try {
        await session.client.evaluate(expr);
        notified++;
      } catch {}
    }
    return { ok: true, notified };
  }

  async openSettingsPanel(opts = {}) {
    let openedCount = 0;
    const payload = {
      tab: typeof opts?.tab === 'string' && opts.tab.trim() ? opts.tab.trim() : 'plugins',
      ...(typeof opts?.pluginId === 'string' && opts.pluginId.trim() ? { pluginId: opts.pluginId.trim() } : {})
    };
    const expr = `globalThis.__AGYDaddyHost && typeof globalThis.__AGYDaddyHost.openSettings === 'function' ? globalThis.__AGYDaddyHost.openSettings(${JSON.stringify(payload)}) : false`;
    for (const session of this.sessions.values()) {
      if (session.closed || !session.client?.ws) continue;
      try {
        const res = await session.client.evaluate(expr);
        if (res !== false) openedCount++;
      } catch {}
    }
    return { ok: true, openedCount };
  }

  async focusWindow(opts = {}) {
    const live = Array.from(this.sessions.values()).filter((s) => s && !s.closed && s.client?.ws);
    if (live.length === 0) {
      return { ok: false, focusedCount: 0, reason: 'NO_ACTIVE_SESSION' };
    }
    const preferred = opts.targetId ? live.find((s) => s.targetId === opts.targetId) : null;
    const selected = preferred || live[0];
    let focusedCount = 0;
    try {
      await selected.client.send('Page.bringToFront', {});
      focusedCount++;
    } catch {}
    try {
      await selected.client.evaluate('typeof window !== "undefined" && typeof window.focus === "function" ? (window.focus(), true) : true');
    } catch {}
    return { ok: focusedCount > 0, focusedCount, targetId: selected.targetId };
  }

  async openSession(cascadeId) {
    const cleanId = String(cascadeId || '').trim();
    if (!cleanId || !/^[a-zA-Z0-9._-]+$/.test(cleanId)) {
      return { ok: false, openedCount: 0, error: 'INVALID_CASCADE_ID' };
    }
    const live = Array.from(this.sessions.values()).filter((s) => s && !s.closed && s.client?.ws);
    if (live.length === 0) {
      return { ok: false, openedCount: 0, reason: 'NO_ACTIVE_SESSION' };
    }
    let selected = live[0];
    if (live.length > 1) {
      const idMatched = live.find((s) => String(s.url || '').includes(cleanId));
      if (idMatched) {
        selected = idMatched;
      } else {
        let visibleCandidate = null;
        for (const s of live) {
          try {
            const info = await s.client.evaluate('({ href: String(location.href || ""), vis: String(document.visibilityState || "") })');
            if (info && typeof info.href === 'string' && info.href.includes(cleanId)) {
              selected = s;
              visibleCandidate = null;
              break;
            }
            if (!visibleCandidate && info?.vis === 'visible') {
              visibleCandidate = s;
            }
          } catch {}
        }
        if (visibleCandidate && !String(selected.url || '').includes(cleanId)) {
          selected = visibleCandidate;
        }
      }
    }
    const idJson = JSON.stringify(cleanId);
    const expr = `(() => {
      const cid = ${idJson};
      if (globalThis.__AGYDaddyHost && typeof globalThis.__AGYDaddyHost.openSession === 'function') {
        return globalThis.__AGYDaddyHost.openSession(cid);
      }
      const targetPath = '/c/' + encodeURIComponent(cid);
      if (String(location.href || '').includes(cid)) {
        return { ok: true, cascadeId: cid, path: targetPath, method: 'already-active' };
      }
      const rows = Array.from(document.querySelectorAll('[data-testid="conversation-row-sidebar"]'));
      for (const row of rows) {
        const rowCid = row.getAttribute('data-cascade-id');
        const link = row.querySelector('a[href]');
        const href = link ? link.getAttribute('href') : null;
        if (rowCid === cid || href === targetPath) {
          (link || row).click();
          return { ok: true, cascadeId: cid, path: targetPath, method: 'sidebar-link' };
        }
      }
      if (typeof history !== 'undefined' && typeof history.pushState === 'function') {
        const isNative = Function.prototype.toString.call(history.pushState).includes('[native code]');
        history.pushState(null, '', targetPath);
        if (isNative && typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
          try { window.dispatchEvent(new PopStateEvent('popstate')); } catch {}
        }
        return { ok: true, cascadeId: cid, path: targetPath, method: 'history-push' };
      }
      return { ok: false, cascadeId: cid, error: 'NAVIGATION_FAILED' };
    })()`;
    let res = null;
    try {
      res = await selected.client.evaluate(expr);
    } catch (err) {
      return { ok: false, openedCount: 0, targetId: selected.targetId, error: err?.message || String(err) };
    }
    try { await selected.client.send('Page.bringToFront', {}); } catch {}
    try {
      await selected.client.evaluate('typeof window !== "undefined" && typeof window.focus === "function" ? (window.focus(), true) : true');
    } catch {}
    return {
      ok: Boolean(res?.ok),
      openedCount: res?.ok ? 1 : 0,
      targetId: selected.targetId,
      result: res
    };
  }

  async injectPluginIntoSession(session, activeEntry) {
    if (!activeEntry?.manifest?.renderer) {
      return { ok: true, skipped: true };
    }
    const rendererPath = path.resolve(activeEntry.record.installPath, activeEntry.manifest.renderer);
    if (!fs.existsSync(rendererPath)) {
      throw new Error(`Renderer entry not found for ${activeEntry.id}: ${rendererPath}`);
    }
    const rendererSource = bundlePluginRendererSource(rendererPath, activeEntry.record.installPath);

    if (session.mountedPlugins.has(activeEntry.id)) {
      await this.disposePluginFromSession(session, activeEntry.id);
    }

    const world = activeEntry.trustPolicy?.world || 'isolated';
    if (world === 'isolated') {
      if (!session.frameId) {
        session.frameId = await session.client.getMainFrameId();
      }
      const contextId = await session.client.createIsolatedWorld(
        session.frameId,
        `agy-daddy:${activeEntry.id}`
      );
      const anchorsRegistry = session.anchorsRegistry || this.getResolvedAnchors();
      const initialSettings = this.getPluginSettings(activeEntry.id, activeEntry.settingsValues || {});
      const isoScript = buildIsolatedWorldPluginScript(activeEntry.id, rendererSource, {
        xworldChannelName: session.xworldChannelName,
        xworldNonce: session.xworldNonce || '',
        bridgePort: this.getBridgePort(),
        pluginToken: activeEntry.pluginToken || '',
        anchorsRegistry,
        hostVersion: HOST_PKG_VERSION,
        initialSettings,
        useHostSharedObserver: true
      });
      const evalRes = await session.client.evaluate(isoScript, { contextId });
      if (evalRes?.ok === false) throw new Error(evalRes.error || 'Renderer mount failed');
      session.mountedPlugins.set(activeEntry.id, {
        world: 'isolated',
        contextId,
        version: activeEntry.manifest.version
      });
      session.mountErrors?.delete(activeEntry.id);
      this.onPluginInjectSuccess?.(activeEntry.id, session.targetId);
      return { ok: true, world: 'isolated', contextId, evalRes };
    }

    const mainScript = buildMainWorldPluginScript(activeEntry.id, rendererSource, {
      pluginToken: activeEntry.pluginToken || ''
    });
    const evalRes = await session.client.evaluate(mainScript);
    if (evalRes?.ok === false) throw new Error(evalRes.error || 'Renderer mount failed');
    session.mountedPlugins.set(activeEntry.id, {
      world: 'main',
      contextId: null,
      version: activeEntry.manifest.version
    });
    session.mountErrors?.delete(activeEntry.id);
    this.onPluginInjectSuccess?.(activeEntry.id, session.targetId);
    return { ok: true, world: 'main', evalRes };
  }

  recordMountError(session, pluginId, err) {
    session.mountErrors.set(pluginId, { message: err?.message || String(err), stack: err?.stack || null, at: Date.now() });
    this.onPluginInjectError?.(pluginId, err, session.targetId);
  }

  async disposePluginFromSession(session, pluginId) {
    session.mountErrors?.delete(pluginId);
    const mounted = session.mountedPlugins.get(pluginId);
    session.mountedPlugins.delete(pluginId);
    if (!session.client?.ws) return false;

    if (mounted?.world === 'isolated' && typeof mounted.contextId === 'number') {
      try {
        await session.client.evaluate(
          'typeof globalThis.__agyIsolatedDispose === "function" ? globalThis.__agyIsolatedDispose() : false',
          { contextId: mounted.contextId }
        );
      } catch {}
    }

    try {
      await session.client.evaluate(
        `globalThis.__AGYDaddyHost && typeof globalThis.__AGYDaddyHost.disposePlugin === 'function' ? globalThis.__AGYDaddyHost.disposePlugin(${JSON.stringify(pluginId)}) : false`
      );
    } catch {}
    return true;
  }

  async _disposeMountedPlugins(session, concurrency = this.injectConcurrency) {
    const pids = Array.from(session.mountedPlugins.keys());
    if (pids.length === 0) return;
    await runWithConcurrency(pids, concurrency, async (pid) => {
      await this.disposePluginFromSession(session, pid).catch(() => {});
    });
    session.mountedPlugins.clear();
  }

  async _injectActivePlugins(session, concurrency = this.injectConcurrency) {
    if (session.closed || !session.client?.ws) {
      return { pluginsInjected: 0, errors: [] };
    }
    const entries = Array.isArray(session.activePlugins) ? session.activePlugins : [];
    if (entries.length === 0) {
      return { pluginsInjected: 0, errors: [] };
    }
    if (
      !session.frameId &&
      entries.some((e) => (e?.trustPolicy?.world || 'isolated') === 'isolated' && e?.manifest?.renderer)
    ) {
      session.frameId = await session.client.getMainFrameId();
    }

    let pluginsInjected = 0;
    const errors = [];
    const settled = await runWithConcurrency(entries, concurrency, async (entry) => {
      if (session.closed || !session.client?.ws) {
        return { ok: true, skipped: true };
      }
      return this.injectPluginIntoSession(session, entry);
    });

    settled.forEach((res, idx) => {
      const entry = entries[idx];
      if (res.status === 'fulfilled') {
        if (!res.value?.skipped) pluginsInjected++;
      } else if (!session.closed) {
        const err = res.reason;
        this.recordMountError(session, entry.id, err);
        errors.push({ pluginId: entry.id, error: err?.message || String(err) });
      }
    });

    return { pluginsInjected, errors };
  }

  async reinjectSession(session) {
    if (session.closed || session.reinjectInFlight) {
      if (!session.closed && session.reinjectInFlight) {
        session.reinjectPending = true;
      }
      return;
    }
    session.reinjectInFlight = true;
    try {
      await this._disposeMountedPlugins(session);
      if (session.closed || !session.client?.ws) return;
      session.mountErrors?.clear();
      session.frameId = await session.client.getMainFrameId();
      if (session.closed || !session.client?.ws) return;
      await this.injectHostShell(session);
      if (session.closed || !session.client?.ws) return;
      const { pluginsInjected, errors } = await this._injectActivePlugins(session);
      if (session.closed) return;
      if (errors.length > 0) {
        await this.syncPluginMeta(null, session).catch(() => {});
      }
      this.emit('reinjected', {
        targetId: session.targetId,
        xworldNonce: session.xworldNonce,
        pluginsInjected,
        errors
      });
    } finally {
      session.reinjectInFlight = false;
      if (session.reinjectPending && !session.closed && session.client?.ws) {
        session.reinjectPending = false;
        this.scheduleReinject(session);
      }
    }
  }

  scheduleReinject(session) {
    if (session.closed || !session.readyForNavEvents) return;
    if (session.reinjectTimer) {
      clearTimeout(session.reinjectTimer);
    }
    session.reinjectTimer = setTimeout(() => {
      session.reinjectTimer = null;
      void this.reinjectSession(session).catch((err) => {
        if (this.sessions.get(session.targetId) === session) {
          this.emit('reinjectionFailed', { targetId: session.targetId, error: err?.message || String(err) });
          void this.detachSession(session.targetId).catch(() => {});
        }
      });
    }, this.reinjectDebounceMs);
  }

  async attachTarget(target, activePlugins = [], options = {}) {
    if (!target?.webSocketDebuggerUrl) {
      throw new Error('Target missing webSocketDebuggerUrl');
    }
    const targetId = target.id || target.webSocketDebuggerUrl;
    if (this.sessions.has(targetId)) {
      await this.detachSession(targetId);
    }

    const client = new CdpClient(target.webSocketDebuggerUrl, {
      WebSocket: options.WebSocket || this.WebSocketCtor,
      timeoutMs: options.timeoutMs || this.timeoutMs
    });

    const session = {
      targetId,
      target,
      client,
      frameId: null,
      xworldNonce: '',
      xworldChannelName: '',
      anchorsRegistry: null,
      mountedPlugins: new Map(),
      mountErrors: new Map(),
      activePlugins: Array.from(activePlugins || []),
      reinjectTimer: null,
      reinjectInFlight: false,
      reinjectPending: false,
      readyForNavEvents: false,
      nativeI18n: null,
      closed: false
    };
    this.sessions.set(targetId, session);

    let attachPhase = 'connecting';
    let navInvalidatedDuringAttach = false;
    const onNavEvent = () => {
      if (session.closed) return;
      if (session.readyForNavEvents) {
        this.scheduleReinject(session);
      } else if (attachPhase === 'injecting') {
        navInvalidatedDuringAttach = true;
      }
    };

    client.on('executionContextsCleared', onNavEvent);
    client.on('frameNavigated', (params) => {
      if (!params?.frame?.parentId) {
        onNavEvent();
      }
    });
    client.on('close', () => {
      session.closed = true;
      if (session.reinjectTimer) {
        clearTimeout(session.reinjectTimer);
        session.reinjectTimer = null;
      }
      if (this.sessions.get(targetId) === session) this.sessions.delete(targetId);
    });

    try {
      await client.connect();
      await client.enable();

      const hostSettings = this.getHostSettings();
      await this.attachNativeI18n(session, hostSettings);

      let pluginsInjected = 0;
      let errors = [];
      const maxAttachAttempts = 3;
      for (let attempt = 1; attempt <= maxAttachAttempts; attempt++) {
        navInvalidatedDuringAttach = false;
        attachPhase = 'injecting';
        session.mountErrors?.clear();
        session.frameId = await client.getMainFrameId();
        await this.injectHostShell(session);
        if (navInvalidatedDuringAttach && attempt < maxAttachAttempts && !session.closed && client.ws) {
          continue;
        }
        const injectRes = await this._injectActivePlugins(session);
        pluginsInjected = injectRes.pluginsInjected;
        errors = injectRes.errors;
        if (navInvalidatedDuringAttach && attempt < maxAttachAttempts && !session.closed && client.ws) {
          await this._disposeMountedPlugins(session).catch(() => {});
          continue;
        }
        break;
      }

      if (errors.length > 0) {
        await this.syncPluginMeta(null, session).catch(() => {});
      }
      session.readyForNavEvents = true;
      if (navInvalidatedDuringAttach && !session.closed && client.ws) {
        this.scheduleReinject(session);
      }
      if (Array.isArray(activePlugins) && activePlugins.length > 0) {
        this.lastActivePlugins = Array.from(activePlugins);
      }
      const wsMatch = String(target.webSocketDebuggerUrl || '').match(/127\.0\.0\.1:(\d+)/);
      if (wsMatch) {
        const parsedPort = Number(wsMatch[1]);
        if (Number.isInteger(parsedPort) && parsedPort > 0) {
          this.lastCdpPort = parsedPort;
        }
      }

      return { targetId, url: target.url || '', pluginsInjected, errors, xworldNonce: session.xworldNonce };
    } catch (err) {
      await this.detachSession(targetId);
      throw err;
    }
  }

  /**
   * Install (or tear down) the zero-patch official i18n bridge for one session.
   * Called on attach and whenever `enableNativeI18n` changes, so the toggle is
   * honoured without a daemon restart.
   */
  async attachNativeI18n(session, hostSettings = this.getHostSettings()) {
    const { targetId, client } = session;
    const enabled = hostSettings?.enableNativeI18n === true;
    const nativeI18n = new NativeI18nInterceptor(client, {
      enabled,
      antigravityVersion: this.antigravityVersion
    });
    session.nativeI18n = nativeI18n;
    nativeI18n.on('diagnostic', (detail) => {
      this.emit('nativeI18nDiagnostic', { targetId, ...detail });
    });
    await nativeI18n.install();
    const earlyState = await nativeI18n.ensureEarlyInitialization();
    if (earlyState.reload && !session.closed && client.ws) {
      await client.send('Page.reload', { ignoreCache: true });
      const ready = await nativeI18n.verifyActive();
      if (!ready) {
        this.emit('injectionError', new Error(`Native i18n early initialization failed: ${nativeI18n.lastReason}`));
      }
    }
    return nativeI18n.snapshot();
  }

  /**
   * Apply a native-i18n host-setting change to every live session. Disabling
   * restores the un-injected behaviour (no Fetch interception, no early script);
   * enabling attaches a fresh interceptor and lets the renderer observe the gate.
   */
  async applyNativeI18nSettingsChange(hostSettings = this.getHostSettings()) {
    const enabled = hostSettings?.enableNativeI18n === true;
    const results = [];
    for (const session of Array.from(this.sessions.values())) {
      if (session.closed || !session.client?.ws) continue;
      const wasInstalled = Boolean(session.nativeI18n?.snapshot().installed);
      if (session.nativeI18n && wasInstalled === enabled) {
        results.push(session.nativeI18n.snapshot());
        continue;
      }
      if (session.nativeI18n) {
        await session.nativeI18n.dispose().catch(() => {});
        session.nativeI18n = null;
      }
      if (enabled) {
        results.push(await this.attachNativeI18n(session, hostSettings).catch((err) => ({
          enabled, active: false, reason: err?.message || String(err)
        })));
      } else {
        results.push({ enabled: false, active: false, reason: 'disabled' });
      }
    }
    return { enabled, sessions: results };
  }

  async detachSession(targetId) {
    const session = this.sessions.get(targetId);
    if (!session) return false;
    session.closed = true;
    if (session.reinjectTimer) {
      clearTimeout(session.reinjectTimer);
      session.reinjectTimer = null;
    }
    this.sessions.delete(targetId);
    await session.nativeI18n?.dispose?.();
    if (session.client?.ws) {
      for (const [pluginId, mounted] of session.mountedPlugins.entries()) {
        if (mounted.world === 'isolated' && typeof mounted.contextId === 'number') {
          try {
            await session.client.evaluate(
              'typeof globalThis.__agyIsolatedDispose === "function" ? globalThis.__agyIsolatedDispose() : false',
              { contextId: mounted.contextId }
            );
          } catch {}
        }
        session.mountedPlugins.delete(pluginId);
      }
      try {
        await session.client.evaluate(
          'globalThis.__AGYDaddyHost && typeof globalThis.__AGYDaddyHost.dispose === "function" ? globalThis.__AGYDaddyHost.dispose() : false'
        );
      } catch {}
      session.client.close();
    }
    return true;
  }

  async injectAllActiveTargets(activePlugins = [], options = {}) {
    this.lastActivePlugins = Array.from(activePlugins || []);
    let port = options.port || null;
    let targets = Array.isArray(options.targets) ? options.targets : null;
    let discovery = options.discovery || null;

    if (!targets) {
      discovery = await resolveActiveCdpTarget({ ...this.cdpOptions, ...(options.cdpOptions || {}) });
      port = discovery.port;
      targets = discovery.targets;
    }

    if (port) {
      this.lastCdpPort = Number(port);
    } else if ((!targets || targets.length === 0) && this.sessions.size === 0) {
      this.lastCdpPort = null;
    }

    const results = [];
    const errors = [];
    let targetsInjected = 0;
    let pluginsInjected = 0;

    for (const target of targets || []) {
      try {
        const res = await this.attachTarget(target, this.lastActivePlugins, options);
        results.push(res);
        targetsInjected++;
        pluginsInjected += res.pluginsInjected;
        for (const e of res.errors) {
          errors.push({ targetId: res.targetId, ...e });
        }
      } catch (err) {
        errors.push({ targetId: target?.id || 'unknown', error: err?.message || String(err) });
      }
    }

    return {
      ok: true,
      port,
      targetsFound: (targets || []).length,
      discovery: discovery || { port, targets },
      targetsInjected,
      pluginsInjected,
      results,
      errors
    };
  }

  async reloadPlugin(pluginId, activeEntry = null) {
    this.lastActivePlugins = this.lastActivePlugins.filter((p) => p.id !== pluginId);
    if (activeEntry) {
      this.lastActivePlugins.push(activeEntry);
    }

    let sessionsUpdated = 0;
    const errors = [];
    for (const session of this.sessions.values()) {
      session.activePlugins = session.activePlugins.filter((p) => p.id !== pluginId);
      if (activeEntry) {
        session.activePlugins.push(activeEntry);
      }
      try {
        await this.disposePluginFromSession(session, pluginId);
        if (activeEntry?.manifest?.renderer) {
          await this.injectPluginIntoSession(session, activeEntry);
        }
        sessionsUpdated++;
      } catch (err) {
        this.recordMountError(session, pluginId, err);
        errors.push({ targetId: session.targetId, error: err?.message || String(err) });
      }
    }
    return { ok: errors.length === 0, sessionsUpdated, errors };
  }

  async reloadAllSessions(activePlugins = [], options = {}) {
    this.lastActivePlugins = Array.from(activePlugins || []);
    let sessionsUpdated = 0;
    let pluginsInjected = 0;
    const errors = [];

    const liveSessions = Array.from(this.sessions.values()).filter((s) => !s.closed && s.client?.ws);
    await runWithConcurrency(liveSessions, this.injectConcurrency, async (session) => {
      try {
        await this._disposeMountedPlugins(session);
        session.mountErrors?.clear();
        session.activePlugins = Array.from(this.lastActivePlugins);
        try {
          session.frameId = await session.client.getMainFrameId();
        } catch {}

        await this.injectHostShell(
          session,
          options?.restoreView ? { initialView: options.restoreView } : {}
        );

        const { pluginsInjected: sessionPluginsInjected, errors: sessionErrors } = await this._injectActivePlugins(session);
        pluginsInjected += sessionPluginsInjected;
        for (const se of sessionErrors) {
          errors.push({ targetId: session.targetId, pluginId: se.pluginId, error: se.error });
        }
        if (sessionErrors.length > 0) {
          await this.syncPluginMeta(null, session).catch(() => {});
        }
        sessionsUpdated++;
        this.emit('reinjected', {
          targetId: session.targetId,
          xworldNonce: session.xworldNonce,
          pluginsInjected: sessionPluginsInjected,
          errors: sessionErrors
        });
      } catch (err) {
        errors.push({ targetId: session.targetId, error: err?.message || String(err) });
      }
    });

    return { ok: errors.length === 0, sessionsUpdated, pluginsInjected, errors };
  }

  getActiveCdpSnapshot() {
    let port = this.lastCdpPort ? Number(this.lastCdpPort) : null;
    if (!port) {
      for (const session of this.sessions.values()) {
        const wsUrl = String(session?.target?.webSocketDebuggerUrl || session?.wsUrl || '');
        const match = wsUrl.match(/127\.0\.0\.1:(\d+)/);
        if (match) {
          port = Number(match[1]);
          break;
        }
      }
    }
    return {
      port: port && Number.isFinite(port) ? port : null,
      targetsCount: this.sessions.size
    };
  }

  async disposeAll() {
    const ids = Array.from(this.sessions.keys());
    for (const id of ids) {
      await this.detachSession(id);
    }
    this.lastActivePlugins = [];
    this.lastCdpPort = null;
  }
}

module.exports = {
  DEFAULT_HOST_BUNDLE_PATH,
  DEFAULT_INJECT_CONCURRENCY,
  runWithConcurrency,
  bundlePluginRendererSource,
  buildHostBootstrapScript,
  buildMainWorldPluginScript,
  buildIsolatedWorldPluginScript,
  CdpInjector
};
