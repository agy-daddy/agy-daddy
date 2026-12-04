'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { resolveActiveCdpTarget, CdpClient } = require('./cdp');
const { loadAnchorsRegistry, loadHealthAnchorsRegistry, buildResolvedAnchorsMap } = require('./anchors');

const DEFAULT_HOST_BUNDLE_PATH = path.resolve(__dirname, '..', '..', 'dist', 'host-renderer.js');
const REDACTOR_SOURCE_CODE = fs.readFileSync(path.resolve(__dirname, 'redactor.js'), 'utf8').trim();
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

function buildIsolatedWorldPluginScript(pluginId, rendererSource, options = {}) {
  const pidJson = JSON.stringify(pluginId);
  const channelJson = JSON.stringify(options.xworldChannelName || '');
  const xworldNonceJson = JSON.stringify(options.xworldNonce || (String(options.xworldChannelName || '').startsWith('__agy_xworld_') ? String(options.xworldChannelName).slice('__agy_xworld_'.length) : ''));
  const bridgePortNum = Number(options.bridgePort || 0);
  const tokenJson = JSON.stringify(options.pluginToken || '');
  const anchorsJson = JSON.stringify(options.anchorsRegistry || { anchors: {} });
  const hostVersionJson = JSON.stringify(options.hostVersion || HOST_PKG_VERSION);
  const initialSettingsJson = JSON.stringify(options.initialSettings && typeof options.initialSettings === 'object' ? options.initialSettings : {});
  const useHostSharedObserverFlag = Boolean(options.useHostSharedObserver);

  return `(async function(){
'use strict';
if (typeof globalThis.__agyIsolatedDispose === 'function') {
  try { await globalThis.__agyIsolatedDispose(); } catch {}
}

var pluginId = ${pidJson};
var channelName = ${channelJson};
var lifecycleEventName = '__agy_xworld_lifecycle__';
var myNonce = ${xworldNonceJson};
var instanceId = pluginId + ':' + Date.now().toString(36) + ':' + Math.random().toString(36).slice(2);
var bridgePort = ${bridgePortNum};
var privateToken = ${tokenJson};
var anchorsRegistry = ${anchorsJson};
var hostVersion = ${hostVersionJson};
var currentSettings = ${initialSettingsJson};
var useHostSharedObserver = ${useHostSharedObserverFlag};
var doc = globalThis.document;
var fetchFn = globalThis.fetch;

var reqSeq = 0;
var styleSeq = 0;
var pendingReqs = new Map();
var unitClickHandlers = new Map();
var popoverToggleHandlers = new Map();
var rightSidebarEntries = new Map();
var settingsPageInjections = new Map();
var settingsChangeHandlers = new Set();
var eventHandlers = new Map();
var stateHandlers = new Map();
var providedServices = new Map();
var providedSurfaces = new Map();
var surfaceSubs = new Map();
var injectedStyleIds = new Set();
var localTimers = new Set();
var localObservers = new Set();
var pendingSyncOps = [];
var disposed = false;

function dispatchToMain(detail) {
  if (!doc || typeof doc.dispatchEvent !== 'function') return;
  var ev = typeof CustomEvent === 'function'
    ? new CustomEvent(channelName, { detail: detail })
    : { type: channelName, detail: detail };
  doc.dispatchEvent(ev);
}

function sendToMain(payload, timeoutMs) {
  if (disposed) return Promise.reject(new Error('Isolated plugin disposed'));
  var reqId = pluginId + ':' + (++reqSeq) + ':' + Math.random().toString(36).slice(2);
  var limit = Number(timeoutMs) > 0 ? Number(timeoutMs) : 5000;
  return new Promise(function(resolve, reject) {
    var timer = setTimeout(function() {
      pendingReqs.delete(reqId);
      reject(new Error('XWORLD_TIMEOUT: ' + (payload.action || 'request')));
    }, limit);
    pendingReqs.set(reqId, { resolve: resolve, reject: reject, timer: timer });
    dispatchToMain(Object.assign({ direction: 'to-main', reqId: reqId, pluginId: pluginId }, payload));
  });
}

function findShadowNode(selector) {
  if (!doc || !selector) return null;
  var hostEl = typeof doc.getElementById === 'function'
    ? doc.getElementById('agy-daddy-host')
    : (typeof doc.querySelector === 'function' ? doc.querySelector('#agy-daddy-host') : null);
  if (!hostEl || !hostEl.shadowRoot || typeof hostEl.shadowRoot.querySelector !== 'function') return null;
  try { return hostEl.shadowRoot.querySelector(selector); } catch { return null; }
}

function findSettingsPageSlot(hostId, slotSelector) {
  if (!doc || !hostId || !slotSelector) return null;
  var hostNode = typeof doc.getElementById === 'function'
    ? doc.getElementById(hostId)
    : (typeof doc.querySelector === 'function' ? doc.querySelector('#' + hostId) : null);
  if (!hostNode) return null;
  var root = hostNode.shadowRoot || hostNode;
  if (!root || typeof root.querySelector !== 'function') return null;
  try { return root.querySelector(slotSelector); } catch { return null; }
}

function resolveAnchorSelectors(anchorName) {
  var def = anchorsRegistry && anchorsRegistry.anchors && anchorsRegistry.anchors[anchorName];
  if (!def || !Array.isArray(def.versions) || !def.versions.length) return [];
  return def.versions[0].selectors || [];
}

function queryAnchor(anchorName) {
  if (!doc || typeof doc.querySelector !== 'function') return null;
  var sels = resolveAnchorSelectors(anchorName);
  for (var i = 0; i < sels.length; i++) {
    try {
      var el = doc.querySelector(sels[i]);
      if (el) return el;
    } catch {}
  }
  return null;
}

function queryAnchorAll(anchorName) {
  if (!doc || typeof doc.querySelectorAll !== 'function') return [];
  var sels = resolveAnchorSelectors(anchorName);
  for (var i = 0; i < sels.length; i++) {
    try {
      var list = Array.from(doc.querySelectorAll(sels[i]));
      if (list.length > 0) return list;
    } catch {}
  }
  return [];
}

var anchorSubs = new Set();
var sharedAnchorObserver = null;
var hostDomSubscribed = false;
var anchorFlushRafPending = false;
var anchorFlushThrottleTimer = null;
var lastAnchorFlushAt = 0;
var ANCHOR_OBSERVER_THROTTLE_MS = 100;

function flushAnchorSubs() {
  anchorFlushRafPending = false;
  if (disposed || anchorSubs.size === 0) return;
  lastAnchorFlushAt = Date.now();
  anchorSubs.forEach(function(sub) {
    if (sub.disposed || disposed) return;
    var nextHit = queryAnchor(sub.anchorName);
    if (nextHit !== sub.lastHit) {
      sub.lastHit = nextHit;
      if (typeof sub.fn === 'function') {
        try { sub.fn(nextHit); } catch {}
      }
    }
  });
}

function scheduleAnchorFlush() {
  if (disposed || anchorSubs.size === 0) return;
  if (anchorFlushRafPending || anchorFlushThrottleTimer !== null) return;
  var triggerRaf = function() {
    if (disposed || anchorSubs.size === 0 || anchorFlushRafPending) return;
    anchorFlushRafPending = true;
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(flushAnchorSubs);
    } else {
      var timerRec = { kind: 'timeout', id: null };
      timerRec.id = setTimeout(function() {
        localTimers.delete(timerRec);
        flushAnchorSubs();
      }, 16);
      localTimers.add(timerRec);
    }
  };
  var elapsed = Date.now() - lastAnchorFlushAt;
  if (elapsed >= ANCHOR_OBSERVER_THROTTLE_MS) {
    triggerRaf();
  } else {
    var waitMs = Math.max(16, ANCHOR_OBSERVER_THROTTLE_MS - elapsed);
    var throttleRec = { kind: 'timeout', id: null };
    throttleRec.id = setTimeout(function() {
      anchorFlushThrottleTimer = null;
      localTimers.delete(throttleRec);
      triggerRaf();
    }, waitMs);
    anchorFlushThrottleTimer = throttleRec;
    localTimers.add(throttleRec);
  }
}

function ensureSharedAnchorObserver() {
  if (useHostSharedObserver) {
    if (!hostDomSubscribed && !disposed) {
      hostDomSubscribed = true;
      var op = sendToMain({ action: 'dom.subscribe', source: 'anchors' }).catch(function(){});
      pendingSyncOps.push(op);
    }
    return;
  }
  if (sharedAnchorObserver || typeof MutationObserver !== 'function' || !doc || !doc.documentElement) return;
  sharedAnchorObserver = new MutationObserver(function() {
    scheduleAnchorFlush();
  });
  try { sharedAnchorObserver.observe(doc.documentElement, { childList: true, subtree: true }); } catch {}
  localObservers.add(sharedAnchorObserver);
}

function teardownSharedAnchorObserver() {
  if (useHostSharedObserver && hostDomSubscribed) {
    hostDomSubscribed = false;
    if (!disposed) {
      void sendToMain({ action: 'dom.unsubscribe', source: 'anchors' }).catch(function(){});
    }
  }
  if (anchorFlushThrottleTimer !== null) {
    clearTimeout(anchorFlushThrottleTimer.id);
    localTimers.delete(anchorFlushThrottleTimer);
    anchorFlushThrottleTimer = null;
  }
  anchorFlushRafPending = false;
  if (sharedAnchorObserver) {
    try { sharedAnchorObserver.disconnect(); } catch {}
    localObservers.delete(sharedAnchorObserver);
    sharedAnchorObserver = null;
  }
}

function observeAnchor(anchorName, fn) {
  var lastHit = queryAnchor(anchorName);
  if (lastHit && typeof fn === 'function') {
    try { fn(lastHit); } catch {}
  }
  var sub = { anchorName: anchorName, fn: fn, lastHit: lastHit, disposed: false };
  anchorSubs.add(sub);
  ensureSharedAnchorObserver();
  return function() {
    if (sub.disposed) return;
    sub.disposed = true;
    anchorSubs.delete(sub);
    if (anchorSubs.size === 0) {
      teardownSharedAnchorObserver();
    }
  };
}

function findSurfaceElement(surfaceName, selector) {
  if (!doc || typeof doc.querySelector !== 'function') return null;
  if (selector) {
    try {
      var direct = doc.querySelector(selector);
      if (direct) return direct;
    } catch {}
  }
  try {
    return doc.querySelector('[data-agy-surface="' + surfaceName + '"]');
  } catch {
    return null;
  }
}

function teardownSurfaceSub(sub) {
  if (typeof sub.currentCleanup === 'function') {
    try { sub.currentCleanup(); } catch {}
  }
  sub.currentCleanup = null;
  sub.currentEl = null;
  sub.usingFallback = false;
}

function syncSurfaceSub(sub, available, selector) {
  if (sub.disposed || disposed) return;
  if (available) {
    var el = findSurfaceElement(sub.surfaceName, selector);
    if (el) {
      if (sub.currentEl === el && !sub.usingFallback) return;
      teardownSurfaceSub(sub);
      if (sub.stopFallbackObs) {
        try { sub.stopFallbackObs(); } catch {}
        sub.stopFallbackObs = null;
      }
      sub.currentEl = el;
      sub.usingFallback = false;
      try {
        var cleanup = sub.mountFn(el, { surfaceName: sub.surfaceName, fallback: false });
        if (typeof cleanup === 'function') sub.currentCleanup = cleanup;
      } catch {}
      return;
    }
  }
  if (!sub.usingFallback && sub.currentEl) {
    teardownSurfaceSub(sub);
  }
  if (sub.fallbackAnchor) {
    var mountFallback = function(anchorEl) {
      if (sub.disposed || disposed || (sub.currentEl && !sub.usingFallback)) return;
      if (anchorEl && sub.currentEl !== anchorEl) {
        teardownSurfaceSub(sub);
        sub.currentEl = anchorEl;
        sub.usingFallback = true;
        try {
          var fc = sub.mountFn(anchorEl, { surfaceName: sub.surfaceName, fallback: true });
          if (typeof fc === 'function') sub.currentCleanup = fc;
        } catch {}
      }
    };
    var fallbackEl = queryAnchor(sub.fallbackAnchor);
    if (fallbackEl) mountFallback(fallbackEl);
    if (!sub.stopFallbackObs) {
      sub.stopFallbackObs = observeAnchor(sub.fallbackAnchor, mountFallback);
    }
  }
}

function onChannelMessage(ev) {
  var detail = ev && ev.detail;
  if (!detail || detail.direction !== 'to-isolated') return;
  if (detail.reqId && pendingReqs.has(detail.reqId)) {
    var pending = pendingReqs.get(detail.reqId);
    pendingReqs.delete(detail.reqId);
    clearTimeout(pending.timer);
    if (detail.reply && detail.reply.ok) {
      pending.resolve(detail.reply.value);
    } else {
      pending.reject(new Error((detail.reply && detail.reply.error) || 'Cross-world call failed'));
    }
    return;
  }
  if (detail.event === 'unit.click' && detail.pluginId === pluginId) {
    var clickFn = unitClickHandlers.get(detail.unitId);
    if (typeof clickFn === 'function') {
      try { clickFn(); } catch {}
    }
    return;
  }
  if (detail.event === 'popover.toggle' && detail.pluginId === pluginId) {
    var toggleFn = popoverToggleHandlers.get(detail.popoverId);
    if (typeof toggleFn === 'function') {
      try { toggleFn(Boolean(detail.open)); } catch {}
    }
    return;
  }
  if (detail.event === 'rightSidebar.click' && detail.pluginId === pluginId) {
    var rsClickRec = rightSidebarEntries.get(detail.entryId);
    if (rsClickRec && typeof rsClickRec.onClick === 'function') {
      try {
        rsClickRec.onClick({
          id: rsClickRec.id,
          fullId: rsClickRec.fullId,
          pluginId: pluginId,
          open: Boolean(detail.open),
          toggle: function(force) { return ctx.rightSidebar.toggleEntry(rsClickRec.id, force); },
          update: function(patch) { return ctx.rightSidebar.updateEntry(rsClickRec.id, patch); }
        });
      } catch {}
    }
    return;
  }
  if (detail.event === 'rightSidebar.toggle' && detail.pluginId === pluginId) {
    var rsToggleRec = rightSidebarEntries.get(detail.entryId);
    if (rsToggleRec) {
      if (detail.panelSlotSelector) rsToggleRec.panelSlotSelector = detail.panelSlotSelector;
      var isOpen = Boolean(detail.open);
      rsToggleRec.open = isOpen;
      if (isOpen && typeof rsToggleRec.render === 'function' && !rsToggleRec.panelRendered) {
        var rsSlot = findShadowNode(rsToggleRec.panelSlotSelector);
        if (rsSlot) {
          rsToggleRec.panelRendered = true;
          try {
            var rsCleanup = rsToggleRec.render(rsSlot, {
              id: rsToggleRec.id,
              fullId: rsToggleRec.fullId,
              pluginId: pluginId,
              close: function() { return ctx.rightSidebar.toggleEntry(rsToggleRec.id, false); },
              update: function(patch) { return ctx.rightSidebar.updateEntry(rsToggleRec.id, patch); }
            });
            if (typeof rsCleanup === 'function') rsToggleRec.renderCleanup = rsCleanup;
          } catch {}
        }
      }
      if (typeof rsToggleRec.onToggle === 'function') {
        try { rsToggleRec.onToggle(isOpen); } catch {}
      }
    }
    return;
  }
  if (detail.event === 'settingsPage.click' && detail.pluginId === pluginId) {
    var spClickRec = settingsPageInjections.get(detail.injectionId);
    if (spClickRec) {
      var btnHandler = spClickRec.buttonHandlers && spClickRec.buttonHandlers.get(detail.buttonId);
      if (typeof btnHandler === 'function') {
        try {
          btnHandler({
            id: spClickRec.id,
            fullId: spClickRec.fullId,
            pluginId: pluginId,
            buttonId: String(detail.buttonId || ''),
            page: detail.page && typeof detail.page === 'object' ? Object.assign({}, detail.page) : { section: 'unknown', title: '', subtitle: '', activeNav: '', projectName: '', projectFolders: [] },
            closeSettings: function() { return ctx.settingsPage.closeSettings(); },
            update: function(patch) { return ctx.settingsPage.update(spClickRec.id, patch); }
          });
        } catch {}
      }
    }
    return;
  }
  if (detail.event === 'settingsPage.mount' && detail.pluginId === pluginId) {
    var spMountRec = settingsPageInjections.get(detail.injectionId);
    if (spMountRec) {
      if (typeof spMountRec.renderCleanup === 'function') {
        var prevClean = spMountRec.renderCleanup;
        spMountRec.renderCleanup = null;
        try { prevClean(); } catch {}
      }
      spMountRec.hostId = detail.hostId || spMountRec.hostId;
      spMountRec.slotSelector = detail.slotSelector || spMountRec.slotSelector;
      var pageData = detail.page && typeof detail.page === 'object' ? Object.assign({}, detail.page) : { section: 'unknown', title: '', subtitle: '', activeNav: '', projectName: '', projectFolders: [] };
      if (typeof spMountRec.render === 'function' && spMountRec.hostId && spMountRec.slotSelector) {
        var spSlot = findSettingsPageSlot(spMountRec.hostId, spMountRec.slotSelector);
        if (spSlot) {
          try {
            var spCleanup = spMountRec.render(spSlot, {
              id: spMountRec.id,
              fullId: spMountRec.fullId,
              pluginId: pluginId,
              page: pageData,
              closeSettings: function() { return ctx.settingsPage.closeSettings(); },
              update: function(patch) { return ctx.settingsPage.update(spMountRec.id, patch); }
            });
            if (typeof spCleanup === 'function') spMountRec.renderCleanup = spCleanup;
          } catch {}
        }
      }
      if (typeof spMountRec.onMount === 'function') {
        try { spMountRec.onMount(pageData); } catch {}
      }
    }
    return;
  }
  if (detail.event === 'settingsPage.unmount' && detail.pluginId === pluginId) {
    var spUnmountRec = settingsPageInjections.get(detail.injectionId);
    if (spUnmountRec) {
      if (typeof spUnmountRec.renderCleanup === 'function') {
        var fnClean = spUnmountRec.renderCleanup;
        spUnmountRec.renderCleanup = null;
        try { fnClean(); } catch {}
      }
      if (typeof spUnmountRec.onUnmount === 'function') {
        try { spUnmountRec.onUnmount(); } catch {}
      }
    }
    return;
  }
  if (detail.event === 'settings.changed' && detail.pluginId === pluginId) {
    var nextValues = detail.values && typeof detail.values === 'object' ? Object.assign({}, detail.values) : {};
    var changedKeys = Array.isArray(detail.changedKeys) ? detail.changedKeys.slice() : [];
    currentSettings = nextValues;
    Array.from(settingsChangeHandlers).forEach(function(fn) {
      try { fn(Object.assign({}, currentSettings), changedKeys.slice()); } catch {}
    });
    return;
  }
  if (detail.event === 'surface.changed' && (!detail.pluginId || detail.pluginId === pluginId)) {
    var subs = surfaceSubs.get(detail.surfaceName);
    if (subs) {
      Array.from(subs).forEach(function(sub) {
        syncSurfaceSub(sub, Boolean(detail.available), detail.selector || null);
      });
    }
    return;
  }
  if (detail.event === 'dom.mutated') {
    if (disposed) return;
    if (anchorSubs.size > 0) {
      flushAnchorSubs();
    }
    var domMutSet = eventHandlers.get('host:dom-mutated@1');
    if (domMutSet && domMutSet.size > 0) {
      var domMutPayload = {
        structural: Boolean(detail.structural),
        chat: Boolean(detail.chat),
        roots: Array.isArray(detail.roots) ? detail.roots : [],
        rootsTruncated: Boolean(detail.rootsTruncated),
        seq: detail.seq,
        ts: detail.ts
      };
      if (domMutPayload.rootsTruncated) {
        if (Number.isFinite(Number(detail.omittedRootsCount))) {
          domMutPayload.omittedRootsCount = Number(detail.omittedRootsCount);
        }
        if (Array.isArray(detail.overflowKinds)) {
          domMutPayload.overflowKinds = detail.overflowKinds.slice();
        }
      }
      Array.from(domMutSet).forEach(function(fn) {
        try { fn(domMutPayload, { topic: 'host:dom-mutated@1' }); } catch {}
      });
    }
    return;
  }
  if (detail.event === 'bus.event' && (!detail.pluginId || detail.pluginId === pluginId)) {
    var evSet = eventHandlers.get(detail.topic);
    if (evSet) {
      Array.from(evSet).forEach(function(fn) {
        try { fn(detail.payload, { topic: detail.topic }); } catch {}
      });
    }
    return;
  }
  if (detail.event === 'bus.state' && (!detail.pluginId || detail.pluginId === pluginId)) {
    var stSet = stateHandlers.get(detail.key);
    if (stSet) {
      Array.from(stSet).forEach(function(entry) {
        if (typeof detail.version === 'number' && detail.version <= entry.lastVersion) return;
        if (typeof detail.version === 'number') entry.lastVersion = detail.version;
        try {
          entry.fn(detail.value, { key: detail.key, version: detail.version, replay: Boolean(detail.replay) });
        } catch {}
      });
    }
    return;
  }
  if (detail.event === 'service.invoke' && detail.pluginId === pluginId) {
    var svcName = detail.service || detail.name;
    var svcMethods = providedServices.get(svcName);
    void (async function() {
      try {
        if (!svcMethods || typeof svcMethods[detail.method] !== 'function') {
          throw new Error('SERVICE_METHOD_NOT_FOUND: ' + svcName + '.' + detail.method);
        }
        var out = await svcMethods[detail.method].apply(svcMethods, Array.isArray(detail.args) ? detail.args : []);
        var safeOut = out === undefined ? null : JSON.parse(JSON.stringify(out));
        dispatchToMain({
          direction: 'to-main',
          action: 'service.reply',
          pluginId: pluginId,
          invokeId: detail.invokeId,
          ok: true,
          value: safeOut
        });
      } catch (err) {
        dispatchToMain({
          direction: 'to-main',
          action: 'service.reply',
          pluginId: pluginId,
          invokeId: detail.invokeId,
          ok: false,
          error: (err && err.message) || String(err)
        });
      }
    })();
  }
}

function onLifecycleEvent(ev) {
  var d = ev && ev.detail;
  if (!d || typeof d !== 'object' || disposed) return;
  if (d.type === 'host.reset' && d.nextNonce && d.nextNonce !== myNonce) {
    if (typeof globalThis.__agyIsolatedDispose === 'function') {
      void globalThis.__agyIsolatedDispose();
    }
    return;
  }
  if (d.type === 'host.dispose' && (!d.nonce || d.nonce === myNonce)) {
    if (typeof globalThis.__agyIsolatedDispose === 'function') {
      void globalThis.__agyIsolatedDispose();
    }
    return;
  }
  if (d.type === 'plugin.dispose' && d.pluginId === pluginId && d.instanceId !== instanceId) {
    if (typeof globalThis.__agyIsolatedDispose === 'function') {
      void globalThis.__agyIsolatedDispose();
    }
  }
}

if (doc && typeof doc.dispatchEvent === 'function') {
  var evPre = typeof CustomEvent === 'function'
    ? new CustomEvent(lifecycleEventName, { detail: { type: 'plugin.dispose', pluginId: pluginId, instanceId: instanceId } })
    : { type: lifecycleEventName, detail: { type: 'plugin.dispose', pluginId: pluginId, instanceId: instanceId } };
  try { doc.dispatchEvent(evPre); } catch {}
}

if (doc && typeof doc.addEventListener === 'function') {
  doc.addEventListener(channelName, onChannelMessage);
  doc.addEventListener(lifecycleEventName, onLifecycleEvent);
}

var sendTextSeq = 0;

var hostDom = {
  getSessionId: function() {
    var href = String((globalThis.location && globalThis.location.href) || (doc && doc.URL) || '');
    var m = href.match(/([0-9a-f]{8}-[0-9a-f-]{27,})/i);
    return m ? m[1] : null;
  },
  getComposer: function() {
    return queryAnchor('composer.editor') || queryAnchor('composer.root');
  },
  getScrollViewport: function() {
    return queryAnchor('chat.scrollViewport');
  },
  getSidebarRows: function() {
    return queryAnchorAll('sidebar.conversationRows');
  },
  navigatePath: function(targetPath) {
    return sendToMain({ action: 'hostDom.navigatePath', path: String(targetPath || '') });
  },
  openNativeSettings: function(section, opts) {
    var payload = typeof section === 'object' && section !== null
      ? Object.assign({ action: 'hostDom.openNativeSettings' }, section)
      : Object.assign({ action: 'hostDom.openNativeSettings', section: section ? String(section) : '' }, opts || {});
    return sendToMain(payload);
  },
  closeNativeSettings: function() {
    return sendToMain({ action: 'hostDom.closeNativeSettings' });
  },
  isAssistantBusy: function() {
    var cancelBtn = doc && typeof doc.querySelector === 'function'
      ? doc.querySelector('.surface-composer [data-testid="input-cancel-button"], [data-testid="input-cancel-button"]')
      : null;
    return Boolean(cancelBtn && !cancelBtn.disabled);
  },
  sendText: function(text) {
    var editor = queryAnchor('composer.editor');
    if (!editor) return false;
    var raw = String(text || '');
    if (!doc || typeof doc.execCommand !== 'function') {
      if ('textContent' in editor) editor.textContent = raw;
      var sendBtn = queryAnchor('composer.sendButton');
      if (sendBtn && !sendBtn.disabled && typeof sendBtn.click === 'function') {
        sendBtn.click();
        return true;
      }
      return false;
    }

    var seq = ++sendTextSeq;
    var trimmed = raw.trim();
    var slashMatch = trimmed.match(/^\\/([a-zA-Z0-9][a-zA-Z0-9_.:-]*)(?:\\s+([\\s\\S]*))?$/);
    var restText = slashMatch ? String(slashMatch[2] || '').trim() : '';
    var insertStr = slashMatch ? ('/' + slashMatch[1]) : raw;

    function readNormalizedEditorText(ed) {
      if (!ed) return '';
      var cur = String((typeof ed.innerText === 'string' && ed.innerText.length > 0 ? ed.innerText : ed.textContent) || '');
      return cur.replace(/[\\u200B-\\u200D\\uFEFF]/g, '').replace(/\\r?\\n$/, '');
    }

    function insertTextSafely(ed, str) {
      var beforeText = readNormalizedEditorText(ed);
      var capturedBeforeInput = null;
      var onBeforeInput = function(ev) {
        if (!ev) return;
        if (!ev.inputType || ev.inputType === 'insertText') {
          capturedBeforeInput = ev;
        }
      };
      var canListenDoc = typeof doc.addEventListener === 'function' && typeof doc.removeEventListener === 'function';
      var canListenEd = ed && typeof ed.addEventListener === 'function' && typeof ed.removeEventListener === 'function';
      if (canListenDoc) doc.addEventListener('beforeinput', onBeforeInput, true);
      if (canListenEd) ed.addEventListener('beforeinput', onBeforeInput, true);
      var inserted = false;
      try {
        inserted = Boolean(doc.execCommand('insertText', false, str));
      } finally {
        if (canListenDoc) doc.removeEventListener('beforeinput', onBeforeInput, true);
        if (canListenEd) ed.removeEventListener('beforeinput', onBeforeInput, true);
      }
      var prevented = Boolean(capturedBeforeInput && capturedBeforeInput.defaultPrevented);
      var afterText = readNormalizedEditorText(ed);
      var textApplied = Boolean(str) && afterText !== beforeText && (afterText === str || afterText.endsWith(str));
      if (!inserted && !prevented && !textApplied && typeof globalThis.InputEvent === 'function') {
        ed.dispatchEvent && ed.dispatchEvent(new globalThis.InputEvent('beforeinput', {
          bubbles: true,
          cancelable: true,
          inputType: 'insertText',
          data: str
        }));
      }
      return Boolean(inserted || prevented || textApplied);
    }

    function hasPendingContent() {
      var cur = readNormalizedEditorText(editor).trim();
      if (cur.length > 0) return true;
      return Boolean(editor.querySelector && editor.querySelector('[data-lexical-decorator], [data-uri]'));
    }

    function clickSendIfReady() {
      if (!hasPendingContent()) return false;
      var btn = queryAnchor('composer.sendButton');
      if (btn && !btn.disabled && typeof btn.click === 'function') {
        btn.click();
        return true;
      }
      return false;
    }

    function isOptionVisible(opt) {
      var cur = opt;
      while (cur && cur !== doc.body && cur !== doc.documentElement) {
        if (cur.hidden === true) return false;
        if (cur.getAttribute && cur.getAttribute('aria-hidden') === 'true') return false;
        if (cur.getAttribute && cur.getAttribute('hidden') !== null && cur.getAttribute('hidden') !== undefined) return false;
        if (cur.style && (cur.style.display === 'none' || cur.style.visibility === 'hidden')) return false;
        cur = cur.parentElement || cur.parentNode || null;
      }
      if (opt.closest && opt.closest('#agy-daddy-host, #agy-native-settings-mount, #agy-quick-capsule-bar, [data-agy-surface], [hidden], [aria-hidden="true"]')) {
        return false;
      }
      return true;
    }

    function extractNonSvgText(el) {
      if (!el) return '';
      var chNodes = Array.prototype.slice.call(el.childNodes || []);
      var elKids = Array.prototype.slice.call(el.children || []);
      var hasSvgChild = elKids.some(function(ch) {
        return String((ch && (ch.tagName || ch.nodeName)) || '').toUpperCase() === 'SVG';
      });
      if (!hasSvgChild && elKids.length === 0) {
        return String(el.textContent || '');
      }
      if (chNodes.length > 0) {
        var out = '';
        for (var i = 0; i < chNodes.length; i++) {
          var ch = chNodes[i];
          if (!ch) continue;
          if (ch.nodeType === 3) {
            out += String(ch.nodeValue || '');
          } else {
            var tag = String(ch.tagName || ch.nodeName || '').toUpperCase();
            if (tag === 'SVG') continue;
            out += extractNonSvgText(ch);
          }
        }
        if (out) return out;
      }
      return String(el.textContent || '');
    }

    function findSlashOption(cmdName) {
      var lower = String(cmdName || '').trim().replace(/^\\/+/, '').toLowerCase();
      if (!lower || typeof doc.querySelectorAll !== 'function') return null;
      var withSlash = '/' + lower;
      var escaped = lower.replace(/[.*+?^$\{}()|[\\]\\\\]/g, '\\\\$&');
      var prefixRe = new RegExp('^(\\\\/?' + escaped + ')', 'i');
      var matchesExact = function(rawVal) {
        var norm = String(rawVal || '').trim().toLowerCase();
        return norm === lower || norm === withSlash;
      };
      var matchesBoundaryPrefix = function(rawText) {
        var full = String(rawText || '').replace(/\\s+/g, ' ').trim();
        if (!full) return false;
        var m = full.match(prefixRe);
        if (!m) return false;
        var matchedSlice = m[1].replace(/^\\//, '');
        var nextCh = full.slice(m[0].length, m[0].length + 1);
        if (!nextCh) return true;
        if (/[\\s:\\-—·(（\\/\\u4e00-\\u9fff]/.test(nextCh)) return true;
        if (/[A-Z]/.test(nextCh) && /[a-z]/.test(matchedSlice)) return true;
        return false;
      };

      var opts = Array.prototype.slice.call(doc.querySelectorAll('[role="listbox"] [role="option"], [role="menu"] [role="menuitem"], [role="option"]') || []).filter(function(opt) {
        return Boolean(opt && isOptionVisible(opt));
      });

      var attrs = ['data-command', 'data-slash-command', 'data-value', 'data-agy-orig-text'];
      for (var i = 0; i < opts.length; i++) {
        var opt = opts[i];
        var nodes = [opt].concat(Array.prototype.slice.call((opt.querySelectorAll && opt.querySelectorAll('*')) || []));
        for (var j = 0; j < nodes.length; j++) {
          var node = nodes[j];
          if (!node || typeof node.getAttribute !== 'function') continue;
          for (var a = 0; a < attrs.length; a++) {
            if (matchesExact(node.getAttribute(attrs[a]))) return opt;
          }
        }
      }

      for (var p = 0; p < opts.length; p++) {
        var pOpt = opts[p];
        var candidates = [pOpt].concat(Array.prototype.slice.call((pOpt.querySelectorAll && pOpt.querySelectorAll('span, div, code, strong, p, button, li, a')) || []));
        for (var c = 0; c < candidates.length; c++) {
          var el = candidates[c];
          var elKids = Array.prototype.slice.call(el.children || []);
          var nonSvgKids = elKids.filter(function(ch) {
            return String((ch && (ch.tagName || ch.nodeName)) || '').toUpperCase() !== 'SVG';
          });
          if (nonSvgKids.length === 0) {
            if (matchesExact(extractNonSvgText(el))) return pOpt;
          } else if (nonSvgKids.length <= 2 && nonSvgKids.every(function(ch) { return !ch.children || ch.children.length === 0; })) {
            if (extractNonSvgText(el).trim().toLowerCase() === withSlash) return pOpt;
          }
        }
      }

      for (var k = 0; k < opts.length; k++) {
        var kOpt = opts[k];
        if (matchesBoundaryPrefix(kOpt.textContent)) return kOpt;
        var origNodes = Array.prototype.slice.call((kOpt.querySelectorAll && kOpt.querySelectorAll('[data-agy-orig-text]')) || []);
        for (var o = 0; o < origNodes.length; o++) {
          if (matchesBoundaryPrefix(origNodes[o].getAttribute && origNodes[o].getAttribute('data-agy-orig-text'))) return kOpt;
        }
        if (matchesBoundaryPrefix(kOpt.getAttribute && kOpt.getAttribute('data-agy-orig-text'))) return kOpt;
      }
      return null;
    }

    function trackTimeout(fn, ms) {
      var entry = { id: null, kind: 'timeout' };
      entry.id = setTimeout(function() {
        localTimers.delete(entry);
        if (!disposed && seq === sendTextSeq) fn();
      }, ms);
      localTimers.add(entry);
    }

    function runInsertAndSend() {
      if (disposed || seq !== sendTextSeq) return;
      try {
        editor.focus && editor.focus();
        var sel = typeof globalThis.getSelection === 'function' ? globalThis.getSelection() : null;
        if (sel && typeof doc.createRange === 'function') {
          var r = doc.createRange();
          r.selectNodeContents(editor);
          r.collapse(false);
          sel.removeAllRanges();
          sel.addRange(r);
        }
        insertTextSafely(editor, insertStr);
      } catch {
        if ('textContent' in editor) editor.textContent = insertStr;
      }

      if (slashMatch) {
        var cmd = slashMatch[1];
        var attempt = 0;
        var pollSlash = function() {
          if (seq !== sendTextSeq) return;
          var opt = findSlashOption(cmd);
          if (opt) {
            var target = (opt.querySelector && opt.querySelector('div.cursor-pointer')) || opt;
            try {
              if (typeof globalThis.MouseEvent === 'function') {
                target.dispatchEvent && target.dispatchEvent(new globalThis.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
              }
            } catch {}
            target.click && target.click();
            trackTimeout(function() {
              if (restText) {
                try {
                  editor.focus && editor.focus();
                  var sel = typeof globalThis.getSelection === 'function' ? globalThis.getSelection() : null;
                  if (sel && typeof doc.createRange === 'function') {
                    var r = doc.createRange();
                    r.selectNodeContents(editor);
                    r.collapse(false);
                    sel.removeAllRanges();
                    sel.addRange(r);
                  }
                  var curText = readNormalizedEditorText(editor);
                  var prefix = (curText && !/[ \\t]$/.test(curText)) ? ' ' : '';
                  insertTextSafely(editor, prefix + restText);
                } catch {}
              }
              clickSendIfReady();
            }, 40);
            return;
          }
          if (attempt++ < 18) {
            trackTimeout(pollSlash, 35);
          } else if (restText) {
            try {
              var curText2 = readNormalizedEditorText(editor);
              var prefix2 = (curText2 && !/[ \\t]$/.test(curText2)) ? ' ' : '';
              insertTextSafely(editor, prefix2 + restText);
            } catch {}
          }
        };
        pollSlash();
        return;
      }

      if (!clickSendIfReady()) {
        trackTimeout(function() {
          clickSendIfReady();
        }, 35);
      }
    }

    if (hasPendingContent()) {
      try {
        editor.focus && editor.focus();
        doc.execCommand('selectAll', false, null);
        doc.execCommand('delete', false, null);
      } catch {}
      if (!hasPendingContent()) {
        runInsertAndSend();
      } else {
        trackTimeout(runInsertAndSend, 20);
      }
    } else {
      runInsertAndSend();
    }
    return true;
  }
};

var ctx = {
  pluginId: pluginId,
  hostVersion: hostVersion,
  hostDom: hostDom,
  anchors: {
    query: queryAnchor,
    queryAll: queryAnchorAll,
    observe: observeAnchor
  },
  styles: {
    inject: function(cssText, opts) {
      var o = opts && typeof opts === 'object' ? opts : {};
      var styleId = o.id ? String(o.id) : (pluginId + ':style:' + (++styleSeq));
      var scope = o.scope === 'shadow' ? 'shadow' : 'document';
      injectedStyleIds.add(styleId);
      var op = sendToMain({
        action: 'styles.inject',
        styleId: styleId,
        css: String(cssText || ''),
        scope: scope
      });
      pendingSyncOps.push(op);
      return function() {
        injectedStyleIds.delete(styleId);
        if (!disposed) {
          void sendToMain({ action: 'styles.dispose', styleId: styleId }).catch(function(){});
        }
      };
    }
  },
  topbar: {
    registerUnit: function(def) {
      if (!def || !def.id) throw new Error('registerUnit requires id');
      var handlerFn = typeof def.onClick === 'function' ? def.onClick : null;
      if (handlerFn) {
        unitClickHandlers.set(def.id, handlerFn);
      }
      var op = sendToMain({
        action: 'topbar.registerUnit',
        unit: {
          id: def.id,
          order: def.order,
          label: def.label !== undefined ? def.label : def.id,
          iconSvg: def.iconSvg || null,
          segments: Array.isArray(def.segments) ? def.segments : null,
          title: typeof def.title === 'string' ? def.title : undefined,
          badge: def.badge !== undefined ? def.badge : null,
          tone: def.tone || null,
          accentColor: def.accentColor || null,
          effect: typeof def.effect === 'string' ? def.effect : null
        }
      }).then(function(res) {
        if (!disposed && typeof def.render === 'function' && res && res.slotSelector) {
          var node = findShadowNode(res.slotSelector);
          if (node) {
            try { def.render(node); } catch {}
          }
        }
        return res;
      });
      pendingSyncOps.push(op);
      return function() {
        if (!handlerFn || unitClickHandlers.get(def.id) === handlerFn) {
          unitClickHandlers.delete(def.id);
        }
        if (!disposed) {
          void sendToMain({ action: 'topbar.disposeUnit', unitId: def.id }).catch(function(){});
        }
      };
    },
    updateUnit: function(unitId, patch) {
      if (!unitId) return Promise.resolve({ ok: false });
      var p = patch && typeof patch === 'object' ? patch : {};
      if (typeof p.onClick === 'function') {
        unitClickHandlers.set(unitId, p.onClick);
      }
      var cleanPatch = {};
      if (p.label !== undefined) cleanPatch.label = p.label;
      if (p.iconSvg !== undefined) cleanPatch.iconSvg = p.iconSvg;
      if (p.segments !== undefined) cleanPatch.segments = Array.isArray(p.segments) ? p.segments : null;
      if (p.title !== undefined) cleanPatch.title = p.title;
      if (p.badge !== undefined) cleanPatch.badge = p.badge;
      if (p.tone !== undefined) cleanPatch.tone = p.tone;
      if (p.accentColor !== undefined) cleanPatch.accentColor = p.accentColor;
      if (p.effect !== undefined) cleanPatch.effect = p.effect;
      if (p.order !== undefined) cleanPatch.order = p.order;
      return sendToMain({
        action: 'topbar.updateUnit',
        unitId: unitId,
        patch: cleanPatch
      }).then(function(res) {
        if (!disposed && typeof p.render === 'function' && res && res.slotSelector) {
          var node = findShadowNode(res.slotSelector);
          if (node) {
            try { p.render(node); } catch {}
          }
        }
        return res;
      });
    },
    setAvailable: function(available) {
      void sendToMain({ action: 'topbar.setAvailable', available: available !== false }).catch(function(){});
    },
    registerPopover: function(def) {
      if (!def || !def.id) throw new Error('registerPopover requires id');
      if (typeof def.onToggle === 'function') {
        popoverToggleHandlers.set(def.id, def.onToggle);
      }
      var op = sendToMain({
        action: 'topbar.registerPopover',
        popover: {
          id: def.id,
          anchorId: def.anchorId || null,
          title: def.title || def.id
        }
      }).then(function(res) {
        if (!disposed && typeof def.render === 'function' && res && res.slotSelector) {
          var bodyNode = findShadowNode(res.slotSelector);
          if (bodyNode) {
            try { def.render(bodyNode); } catch {}
          }
        }
        return res;
      });
      pendingSyncOps.push(op);
      return {
        toggle: function(force, opts) {
          var resolvedForce = force;
          var resolvedOpts = opts && typeof opts === 'object' ? opts : {};
          if (force && typeof force === 'object') {
            resolvedOpts = force;
            resolvedForce = force.force;
          }
          var cleanRect = null;
          var rawRect = resolvedOpts.anchorRect;
          if (rawRect && typeof rawRect === 'object') {
            var rt = Number(rawRect.top), rl = Number(rawRect.left), rr = Number(rawRect.right), rb = Number(rawRect.bottom), rw = Number(rawRect.width), rh = Number(rawRect.height);
            if (isFinite(rt) && isFinite(rl) && isFinite(rr) && isFinite(rb) && isFinite(rw) && isFinite(rh) && (rw > 0 || rh > 0)) {
              cleanRect = { top: rt, left: rl, right: rr, bottom: rb, width: rw, height: rh };
            }
          }
          return sendToMain({
            action: 'topbar.togglePopover',
            popoverId: def.id,
            force: typeof resolvedForce === 'boolean' ? resolvedForce : undefined,
            anchorRect: cleanRect,
            placement: typeof resolvedOpts.placement === 'string' ? resolvedOpts.placement : undefined
          });
        },
        dispose: function() {
          popoverToggleHandlers.delete(def.id);
          if (!disposed) {
            void sendToMain({ action: 'topbar.disposePopover', popoverId: def.id }).catch(function(){});
          }
        }
      };
    }
  },
  rightSidebar: (function() {
    var ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
    var VALID_TONES = { '': true, accent: true, warn: true, danger: true };
    function isPlainObj(v) {
      return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
    }
    function isNonEmptyLocaleOrStr(v) {
      if (typeof v === 'string') return v.trim().length > 0;
      if (isPlainObj(v)) {
        return Object.keys(v).some(function(k) { return typeof v[k] === 'string' && v[k].trim().length > 0; });
      }
      return false;
    }
    function isOptionalLocaleOrStr(v) {
      if (typeof v === 'string') return true;
      if (isPlainObj(v)) {
        return Object.keys(v).every(function(k) { return v[k] === undefined || typeof v[k] === 'string'; });
      }
      return false;
    }
    function sanitizeSvg(raw) {
      if (typeof raw !== 'string') return '';
      var trimmed = raw.trim();
      if (!/^<svg\\b[\\s\\S]*<\\/svg>$/i.test(trimmed)) return '';
      if (/<(?:script|iframe|object|embed|foreignObject|link|style)\\b/i.test(trimmed)) return '';
      if (/\\bon[a-z]+\\s*=/i.test(trimmed)) return '';
      if (/javascript\\s*:/i.test(trimmed)) return '';
      return trimmed;
    }
    function isValidHex(raw) {
      return typeof raw === 'string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(raw.trim());
    }
    function runEntryCleanup(rec) {
      if (!rec) return;
      if (typeof rec.renderCleanup === 'function') {
        var fn = rec.renderCleanup;
        rec.renderCleanup = null;
        try { fn(); } catch {}
      }
      rec.panelRendered = false;
      if (rec.panelSlotSelector) {
        var slotEl = findShadowNode(rec.panelSlotSelector);
        if (slotEl) {
          try { slotEl.textContent = ''; } catch {}
        }
      }
    }
    function validateAndBuildWire(def, isPatch) {
      if (!isPlainObj(def)) {
        throw new TypeError(
          isPatch
            ? 'RIGHT_SIDEBAR_INVALID_PATCH: patch must be a plain object'
            : 'RIGHT_SIDEBAR_INVALID_ENTRY: entry definition must be a plain object'
        );
      }
      var wire = {};
      if (!isPatch) {
        if (typeof def.id !== 'string' || !ID_RE.test(def.id.trim())) {
          throw new TypeError('RIGHT_SIDEBAR_INVALID_ID: id must be a non-empty identifier matching /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/');
        }
        wire.id = def.id.trim();
        if (!isNonEmptyLocaleOrStr(def.label)) {
          throw new TypeError('RIGHT_SIDEBAR_INVALID_LABEL: label must be a non-empty string or locale map');
        }
        wire.label = typeof def.label === 'string' ? def.label.trim() : Object.assign({}, def.label);
      } else if ('label' in def) {
        if (!isNonEmptyLocaleOrStr(def.label)) {
          throw new TypeError('RIGHT_SIDEBAR_INVALID_LABEL: label must be a non-empty string or locale map');
        }
        wire.label = typeof def.label === 'string' ? def.label.trim() : Object.assign({}, def.label);
      }
      if ('title' in def) {
        if (def.title === null || def.title === undefined) wire.title = null;
        else if (!isOptionalLocaleOrStr(def.title)) throw new TypeError('RIGHT_SIDEBAR_INVALID_TITLE: title must be a string or locale map');
        else wire.title = typeof def.title === 'string' ? def.title.trim() : Object.assign({}, def.title);
      }
      if ('panelTitle' in def) {
        if (def.panelTitle === null || def.panelTitle === undefined) wire.panelTitle = null;
        else if (!isOptionalLocaleOrStr(def.panelTitle)) throw new TypeError('RIGHT_SIDEBAR_INVALID_TITLE: panelTitle must be a string or locale map');
        else wire.panelTitle = typeof def.panelTitle === 'string' ? def.panelTitle.trim() : Object.assign({}, def.panelTitle);
      }
      if ('iconSvg' in def) {
        if (def.iconSvg === null || def.iconSvg === undefined || def.iconSvg === '') wire.iconSvg = '';
        else if (typeof def.iconSvg !== 'string' || !sanitizeSvg(def.iconSvg)) {
          throw new TypeError('RIGHT_SIDEBAR_INVALID_ICON: iconSvg must be valid safe <svg> markup');
        } else wire.iconSvg = sanitizeSvg(def.iconSvg);
      }
      if ('icon' in def) {
        if (def.icon === null || def.icon === undefined || def.icon === '') wire.icon = '';
        else if (typeof def.icon !== 'string' || /[<>]/.test(def.icon.trim()) || Array.from(def.icon.trim()).length > 8) {
          throw new TypeError('RIGHT_SIDEBAR_INVALID_ICON: icon must be <= 8 chars without HTML markup (use iconSvg for SVG)');
        } else wire.icon = def.icon.trim();
      }
      if ('badge' in def) {
        if (def.badge === null || def.badge === undefined || def.badge === '') wire.badge = null;
        else if (typeof def.badge === 'string') wire.badge = def.badge.trim() ? def.badge.trim().slice(0, 12) : null;
        else if (typeof def.badge === 'number' && Number.isFinite(def.badge)) wire.badge = String(def.badge).slice(0, 12);
        else throw new TypeError('RIGHT_SIDEBAR_INVALID_BADGE: badge must be a string or finite number');
      }
      if ('tone' in def) {
        if (def.tone === null || def.tone === undefined || def.tone === '') wire.tone = '';
        else if (typeof def.tone !== 'string' || !VALID_TONES[def.tone.trim()]) {
          throw new TypeError('RIGHT_SIDEBAR_INVALID_TONE: tone must be one of "", "accent", "warn", "danger"');
        } else wire.tone = def.tone.trim();
      }
      if ('accentColor' in def) {
        if (def.accentColor === null || def.accentColor === undefined || def.accentColor === '') wire.accentColor = '';
        else if (!isValidHex(def.accentColor)) {
          throw new TypeError('RIGHT_SIDEBAR_INVALID_ACCENT_COLOR: accentColor must be a #RGB or #RRGGBB hex color');
        } else wire.accentColor = def.accentColor.trim();
      }
      if ('order' in def) {
        if (def.order === null || def.order === undefined) { if (!isPatch) wire.order = 50; }
        else if (typeof def.order !== 'number' || !Number.isFinite(def.order)) {
          throw new TypeError('RIGHT_SIDEBAR_INVALID_ORDER: order must be a finite number');
        } else wire.order = def.order;
      }
      if ('panelWidth' in def) {
        if (def.panelWidth === null || def.panelWidth === undefined) wire.panelWidth = null;
        else if (typeof def.panelWidth !== 'number' || !Number.isFinite(def.panelWidth) || def.panelWidth <= 0) {
          throw new TypeError('RIGHT_SIDEBAR_INVALID_PANEL_WIDTH: panelWidth must be a positive finite number');
        } else wire.panelWidth = def.panelWidth;
      }
      if ('command' in def) {
        if (def.command === null || def.command === undefined || def.command === '') wire.command = '';
        else if (typeof def.command !== 'string' || !def.command.trim()) {
          throw new TypeError('RIGHT_SIDEBAR_INVALID_COMMAND: command must be a non-empty string');
        } else wire.command = def.command.trim();
      }
      if ('args' in def) {
        if (def.args === null || def.args === undefined) wire.args = [];
        else if (!Array.isArray(def.args)) throw new TypeError('RIGHT_SIDEBAR_INVALID_ARGS: args must be an array');
        else wire.args = def.args.slice();
      }
      ['onClick', 'render', 'onToggle'].forEach(function(cb) {
        if (cb in def && def[cb] !== null && def[cb] !== undefined && typeof def[cb] !== 'function') {
          throw new TypeError('RIGHT_SIDEBAR_INVALID_CALLBACK: ' + cb + ' must be a function');
        }
      });
      return wire;
    }

    return {
      registerEntry: function(def) {
        var wire = validateAndBuildWire(def, false);
        if (rightSidebarEntries.has(wire.id)) {
          throw new Error('RIGHT_SIDEBAR_DUPLICATE_ENTRY: entry "' + wire.id + '" is already registered for plugin "' + pluginId + '"');
        }
        var hasPanel = typeof def.render === 'function';
        var hasAction = typeof def.onClick === 'function' || Boolean(wire.command);
        if (!hasPanel && !hasAction) {
          throw new TypeError('RIGHT_SIDEBAR_MISSING_ACTION: entry must provide at least one of onClick, render, or command');
        }
        wire.hasPanel = hasPanel;
        wire.hasAction = typeof def.onClick === 'function';
        var fullId = pluginId + ':' + wire.id;
        var rec = {
          id: wire.id,
          fullId: fullId,
          hasPanel: hasPanel,
          hasAction: hasAction,
          command: wire.command || '',
          onClick: typeof def.onClick === 'function' ? def.onClick : null,
          render: typeof def.render === 'function' ? def.render : null,
          onToggle: typeof def.onToggle === 'function' ? def.onToggle : null,
          panelSlotSelector: hasPanel ? ('[data-agy-slot="right-sidebar-panel:' + fullId + '"]') : null,
          panelRendered: false,
          renderCleanup: null,
          open: false
        };
        rightSidebarEntries.set(wire.id, rec);
        var op = sendToMain({
          action: 'rightSidebar.registerEntry',
          entry: wire
        }).then(function(res) {
          if (res && res.panelSlotSelector) rec.panelSlotSelector = res.panelSlotSelector;
          return res;
        }).catch(function(err) {
          if (rightSidebarEntries.get(wire.id) === rec) rightSidebarEntries.delete(wire.id);
          throw err;
        });
        pendingSyncOps.push(op);
        return {
          id: wire.id,
          fullId: fullId,
          update: function(patch) { return ctx.rightSidebar.updateEntry(wire.id, patch); },
          toggle: function(force) { return ctx.rightSidebar.toggleEntry(wire.id, force); },
          dispose: function() { return ctx.rightSidebar.unregisterEntry(wire.id); }
        };
      },
      updateEntry: function(entryId, patch) {
        if (typeof entryId !== 'string' || !entryId.trim()) {
          throw new TypeError('RIGHT_SIDEBAR_INVALID_ID: entryId must be a non-empty string');
        }
        var cleanId = entryId.trim();
        var wire = validateAndBuildWire(patch, true);
        var rec = rightSidebarEntries.get(cleanId);
        if (!rec) {
          return Promise.resolve({ ok: false, error: 'RIGHT_SIDEBAR_ENTRY_NOT_FOUND: ' + pluginId + ':' + cleanId });
        }
        var nextRender = ('render' in patch) ? (typeof patch.render === 'function' ? patch.render : null) : rec.render;
        var nextOnClick = ('onClick' in patch) ? (typeof patch.onClick === 'function' ? patch.onClick : null) : rec.onClick;
        var nextCommand = ('command' in wire) ? wire.command : rec.command;
        var nextHasPanel = typeof nextRender === 'function';
        var nextHasAction = typeof nextOnClick === 'function' || Boolean(nextCommand);
        if (!nextHasPanel && !nextHasAction) {
          throw new TypeError('RIGHT_SIDEBAR_MISSING_ACTION: cannot remove the only action/render from an entry');
        }
        var renderChanged = ('render' in patch) && nextRender !== rec.render;
        if (renderChanged) runEntryCleanup(rec);
        rec.render = nextRender;
        rec.onClick = nextOnClick;
        rec.command = nextCommand;
        if ('onToggle' in patch) rec.onToggle = typeof patch.onToggle === 'function' ? patch.onToggle : null;
        rec.hasPanel = nextHasPanel;
        rec.hasAction = nextHasAction;
        wire.hasPanel = nextHasPanel;
        wire.hasAction = typeof nextOnClick === 'function';
        return sendToMain({
          action: 'rightSidebar.updateEntry',
          entryId: cleanId,
          patch: wire
        }).then(function(res) {
          if (res && 'panelSlotSelector' in res) rec.panelSlotSelector = res.panelSlotSelector || null;
          if (!disposed && renderChanged && rec.open && typeof rec.render === 'function' && rec.panelSlotSelector) {
            var slotEl = findShadowNode(rec.panelSlotSelector);
            if (slotEl) {
              rec.panelRendered = true;
              try {
                var cleanup = rec.render(slotEl, {
                  id: rec.id,
                  fullId: rec.fullId,
                  pluginId: pluginId,
                  close: function() { return ctx.rightSidebar.toggleEntry(rec.id, false); },
                  update: function(p) { return ctx.rightSidebar.updateEntry(rec.id, p); }
                });
                if (typeof cleanup === 'function') rec.renderCleanup = cleanup;
              } catch {}
            }
          }
          return res;
        });
      },
      unregisterEntry: function(entryId) {
        if (typeof entryId !== 'string' || !entryId.trim()) return Promise.resolve(false);
        var cleanId = entryId.trim();
        var rec = rightSidebarEntries.get(cleanId);
        if (!rec) return Promise.resolve(false);
        runEntryCleanup(rec);
        rightSidebarEntries.delete(cleanId);
        if (disposed) return Promise.resolve(true);
        return sendToMain({
          action: 'rightSidebar.unregisterEntry',
          entryId: cleanId
        }).then(function(res) {
          return Boolean(res && res.removed !== false);
        });
      },
      toggleEntry: function(entryId, force) {
        if (typeof entryId !== 'string' || !entryId.trim()) return Promise.resolve({ ok: false, open: false });
        return sendToMain({
          action: 'rightSidebar.toggleEntry',
          entryId: entryId.trim(),
          force: typeof force === 'boolean' ? force : undefined
        });
      },
      listEntries: function() {
        return sendToMain({ action: 'rightSidebar.listEntries' });
      }
    };
  })(),
  settingsPage: (function() {
    var ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
    var VALID_TONES = { '': true, accent: true, warn: true, danger: true };
    var VALID_VARIANTS = { primary: true, secondary: true, ghost: true };
    var VALID_KINDS = { auto: true, card: true, button: true, custom: true };
    var VALID_PLACEMENTS = { top: true, bottom: true, afterHeader: true, beforeAnchor: true, afterAnchor: true };
    function isPlainObj(v) {
      return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
    }
    function isNonEmptyLocaleOrStr(v) {
      if (typeof v === 'string') return v.trim().length > 0;
      if (isPlainObj(v)) {
        return Object.keys(v).some(function(k) { return typeof v[k] === 'string' && v[k].trim().length > 0; });
      }
      return false;
    }
    function isOptionalLocaleOrStr(v) {
      if (typeof v === 'string') return true;
      if (isPlainObj(v)) {
        return Object.keys(v).every(function(k) { return v[k] === undefined || typeof v[k] === 'string'; });
      }
      return false;
    }
    function sanitizeSvg(raw) {
      if (typeof raw !== 'string') return '';
      var trimmed = raw.trim();
      if (!/^<svg\\b[\\s\\S]*<\\/svg>$/i.test(trimmed)) return '';
      if (/<(?:script|iframe|object|embed|foreignObject|link|style)\\b/i.test(trimmed)) return '';
      if (/\\bon[a-z]+\\s*=/i.test(trimmed)) return '';
      if (/javascript\\s*:/i.test(trimmed)) return '';
      return trimmed;
    }
    function isValidHex(raw) {
      return typeof raw === 'string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(raw.trim());
    }
    function normalizeStrList(val, fieldName) {
      if (val === null || val === undefined) return [];
      if (typeof val === 'string') return val.trim() ? [val.trim()] : [];
      if (Array.isArray(val)) {
        return val.map(function(item) {
          if (typeof item !== 'string' || !item.trim()) {
            throw new TypeError('SETTINGS_PAGE_INVALID_TARGET: ' + fieldName + ' entries must be non-empty strings');
          }
          return item.trim();
        });
      }
      throw new TypeError('SETTINGS_PAGE_INVALID_TARGET: ' + fieldName + ' must be a string or string[]');
    }
    function validateTarget(target) {
      if (target === null || target === undefined) {
        return { page: 'any', selector: '', textMatch: [], navMatch: [], placement: 'afterHeader' };
      }
      if (!isPlainObj(target)) throw new TypeError('SETTINGS_PAGE_INVALID_TARGET: target must be a plain object');
      var out = { page: 'any', selector: '', textMatch: [], navMatch: [], placement: 'afterHeader' };
      if (target.page !== undefined && target.page !== null && target.page !== '') {
        if (typeof target.page !== 'string' || !target.page.trim()) throw new TypeError('SETTINGS_PAGE_INVALID_TARGET: target.page must be a non-empty string');
        out.page = target.page.trim();
      }
      if (target.selector !== undefined && target.selector !== null && target.selector !== '') {
        if (typeof target.selector !== 'string' || !target.selector.trim()) throw new TypeError('SETTINGS_PAGE_INVALID_TARGET: target.selector must be a non-empty string');
        out.selector = target.selector.trim();
      }
      if ('textMatch' in target) out.textMatch = normalizeStrList(target.textMatch, 'target.textMatch');
      if ('navMatch' in target) out.navMatch = normalizeStrList(target.navMatch, 'target.navMatch');
      if (target.placement !== undefined && target.placement !== null && target.placement !== '') {
        if (typeof target.placement !== 'string' || !VALID_PLACEMENTS[target.placement.trim()]) {
          throw new TypeError('SETTINGS_PAGE_INVALID_TARGET: target.placement must be one of "top", "bottom", "afterHeader", "beforeAnchor", "afterAnchor"');
        }
        out.placement = target.placement.trim();
      }
      return out;
    }
    function validateButton(btn, idx, handlerMap) {
      if (!isPlainObj(btn)) throw new TypeError('SETTINGS_PAGE_INVALID_BUTTON: buttons[' + idx + '] must be a plain object');
      var rawId = btn.id !== undefined ? btn.id : ('btn-' + (idx + 1));
      if (typeof rawId !== 'string' || !ID_RE.test(rawId.trim())) {
        throw new TypeError('SETTINGS_PAGE_INVALID_BUTTON: buttons[' + idx + '].id must be a valid identifier');
      }
      if (!isNonEmptyLocaleOrStr(btn.label)) {
        throw new TypeError('SETTINGS_PAGE_INVALID_BUTTON: buttons[' + idx + '].label must be a non-empty string or locale map');
      }
      var cleanId = rawId.trim();
      var wireBtn = {
        id: cleanId,
        label: typeof btn.label === 'string' ? btn.label.trim() : Object.assign({}, btn.label),
        title: null,
        iconSvg: '',
        icon: '',
        variant: 'secondary',
        tone: '',
        disabled: Boolean(btn.disabled),
        command: '',
        args: [],
        hasAction: false
      };
      if (btn.title !== undefined && btn.title !== null) {
        if (!isOptionalLocaleOrStr(btn.title)) throw new TypeError('SETTINGS_PAGE_INVALID_BUTTON: buttons[' + idx + '].title must be a string or locale map');
        wireBtn.title = typeof btn.title === 'string' ? btn.title.trim() : Object.assign({}, btn.title);
      }
      if (btn.iconSvg !== undefined && btn.iconSvg !== null && btn.iconSvg !== '') {
        if (typeof btn.iconSvg !== 'string' || !sanitizeSvg(btn.iconSvg)) {
          throw new TypeError('SETTINGS_PAGE_INVALID_ICON: buttons[' + idx + '].iconSvg must be valid safe <svg> markup');
        }
        wireBtn.iconSvg = sanitizeSvg(btn.iconSvg);
      }
      if (btn.icon !== undefined && btn.icon !== null && btn.icon !== '') {
        if (typeof btn.icon !== 'string' || /[<>]/.test(btn.icon.trim()) || Array.from(btn.icon.trim()).length > 8) {
          throw new TypeError('SETTINGS_PAGE_INVALID_ICON: buttons[' + idx + '].icon must be <= 8 chars without HTML markup');
        }
        wireBtn.icon = btn.icon.trim();
      }
      if (btn.variant !== undefined && btn.variant !== null && btn.variant !== '') {
        if (typeof btn.variant !== 'string' || !VALID_VARIANTS[btn.variant.trim()]) {
          throw new TypeError('SETTINGS_PAGE_INVALID_BUTTON: buttons[' + idx + '].variant must be one of "primary", "secondary", "ghost"');
        }
        wireBtn.variant = btn.variant.trim();
      }
      if (btn.tone !== undefined && btn.tone !== null && btn.tone !== '') {
        if (typeof btn.tone !== 'string' || !VALID_TONES[btn.tone.trim()]) {
          throw new TypeError('SETTINGS_PAGE_INVALID_TONE: buttons[' + idx + '].tone must be one of "", "accent", "warn", "danger"');
        }
        wireBtn.tone = btn.tone.trim();
      }
      if (btn.command !== undefined && btn.command !== null && btn.command !== '') {
        if (typeof btn.command !== 'string' || !btn.command.trim()) {
          throw new TypeError('SETTINGS_PAGE_INVALID_COMMAND: buttons[' + idx + '].command must be a non-empty string');
        }
        wireBtn.command = btn.command.trim();
      }
      if (btn.args !== undefined && btn.args !== null) {
        if (!Array.isArray(btn.args)) throw new TypeError('SETTINGS_PAGE_INVALID_ARGS: buttons[' + idx + '].args must be an array');
        wireBtn.args = btn.args.slice();
      }
      if (btn.onClick !== undefined && btn.onClick !== null) {
        if (typeof btn.onClick !== 'function') throw new TypeError('SETTINGS_PAGE_INVALID_CALLBACK: buttons[' + idx + '].onClick must be a function');
        wireBtn.hasAction = true;
        handlerMap.set(cleanId, btn.onClick);
      }
      if (!wireBtn.hasAction && !wireBtn.command) {
        throw new TypeError('SETTINGS_PAGE_MISSING_ACTION: buttons[' + idx + '] must provide onClick or command');
      }
      return wireBtn;
    }
    function validateAndBuildWire(def, isPatch) {
      if (!isPlainObj(def)) {
        throw new TypeError(
          isPatch
            ? 'SETTINGS_PAGE_INVALID_PATCH: patch must be a plain object'
            : 'SETTINGS_PAGE_INVALID_ENTRY: injection definition must be a plain object'
        );
      }
      var wire = {};
      var buttonHandlers = new Map();
      if (!isPatch) {
        if (typeof def.id !== 'string' || !ID_RE.test(def.id.trim())) {
          throw new TypeError('SETTINGS_PAGE_INVALID_ID: id must be a non-empty identifier matching /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/');
        }
        wire.id = def.id.trim();
        wire.target = validateTarget(def.target);
        wire.order = 50;
        wire.kind = 'auto';
      } else if ('target' in def) {
        wire.target = validateTarget(def.target);
      }
      if ('kind' in def) {
        if (def.kind === null || def.kind === undefined || def.kind === '') wire.kind = 'auto';
        else if (typeof def.kind !== 'string' || !VALID_KINDS[def.kind.trim()]) {
          throw new TypeError('SETTINGS_PAGE_INVALID_KIND: kind must be one of "auto", "card", "button", "custom"');
        } else wire.kind = def.kind.trim();
      }
      if ('order' in def) {
        if (def.order === null || def.order === undefined) { if (!isPatch) wire.order = 50; }
        else if (typeof def.order !== 'number' || !Number.isFinite(def.order)) {
          throw new TypeError('SETTINGS_PAGE_INVALID_ORDER: order must be a finite number');
        } else wire.order = def.order;
      }
      ['title', 'description', 'content', 'label'].forEach(function(tf) {
        if (tf in def) {
          if (def[tf] === null || def[tf] === undefined) wire[tf] = null;
          else if (!isOptionalLocaleOrStr(def[tf])) throw new TypeError('SETTINGS_PAGE_INVALID_TEXT: ' + tf + ' must be a string or locale map');
          else wire[tf] = typeof def[tf] === 'string' ? def[tf].trim() : Object.assign({}, def[tf]);
        }
      });
      if ('badge' in def) {
        if (def.badge === null || def.badge === undefined || def.badge === '') wire.badge = null;
        else if (typeof def.badge === 'string') wire.badge = def.badge.trim() ? def.badge.trim().slice(0, 24) : null;
        else if (typeof def.badge === 'number' && Number.isFinite(def.badge)) wire.badge = String(def.badge).slice(0, 24);
        else throw new TypeError('SETTINGS_PAGE_INVALID_BADGE: badge must be a string or finite number');
      }
      if ('iconSvg' in def) {
        if (def.iconSvg === null || def.iconSvg === undefined || def.iconSvg === '') wire.iconSvg = '';
        else if (typeof def.iconSvg !== 'string' || !sanitizeSvg(def.iconSvg)) {
          throw new TypeError('SETTINGS_PAGE_INVALID_ICON: iconSvg must be valid safe <svg> markup');
        } else wire.iconSvg = sanitizeSvg(def.iconSvg);
      }
      if ('icon' in def) {
        if (def.icon === null || def.icon === undefined || def.icon === '') wire.icon = '';
        else if (typeof def.icon !== 'string' || /[<>]/.test(def.icon.trim()) || Array.from(def.icon.trim()).length > 8) {
          throw new TypeError('SETTINGS_PAGE_INVALID_ICON: icon must be <= 8 chars without HTML markup');
        } else wire.icon = def.icon.trim();
      }
      if ('tone' in def) {
        if (def.tone === null || def.tone === undefined || def.tone === '') wire.tone = '';
        else if (typeof def.tone !== 'string' || !VALID_TONES[def.tone.trim()]) {
          throw new TypeError('SETTINGS_PAGE_INVALID_TONE: tone must be one of "", "accent", "warn", "danger"');
        } else wire.tone = def.tone.trim();
      }
      if ('accentColor' in def) {
        if (def.accentColor === null || def.accentColor === undefined || def.accentColor === '') wire.accentColor = '';
        else if (!isValidHex(def.accentColor)) {
          throw new TypeError('SETTINGS_PAGE_INVALID_ACCENT_COLOR: accentColor must be a #RGB or #RRGGBB hex color');
        } else wire.accentColor = def.accentColor.trim();
      }
      if ('command' in def) {
        if (def.command === null || def.command === undefined || def.command === '') wire.command = '';
        else if (typeof def.command !== 'string' || !def.command.trim()) {
          throw new TypeError('SETTINGS_PAGE_INVALID_COMMAND: command must be a non-empty string');
        } else wire.command = def.command.trim();
      }
      if ('args' in def) {
        if (def.args === null || def.args === undefined) wire.args = [];
        else if (!Array.isArray(def.args)) throw new TypeError('SETTINGS_PAGE_INVALID_ARGS: args must be an array');
        else wire.args = def.args.slice();
      }
      ['onClick', 'render', 'onMount', 'onUnmount'].forEach(function(cb) {
        if (cb in def && def[cb] !== null && def[cb] !== undefined && typeof def[cb] !== 'function') {
          throw new TypeError('SETTINGS_PAGE_INVALID_CALLBACK: ' + cb + ' must be a function');
        }
      });
      var hasButtonsInput = ('buttons' in def) || ('button' in def);
      if (hasButtonsInput) {
        var rawList = [];
        if ('buttons' in def && def.buttons !== null && def.buttons !== undefined) {
          if (!Array.isArray(def.buttons)) throw new TypeError('SETTINGS_PAGE_INVALID_BUTTON: buttons must be an array');
          rawList = def.buttons;
        } else if ('button' in def && def.button !== null && def.button !== undefined) {
          rawList = [def.button];
        }
        var seenBtnIds = {};
        wire.buttons = rawList.map(function(b, i) {
          var parsed = validateButton(b, i, buttonHandlers);
          if (seenBtnIds[parsed.id]) {
            throw new TypeError('SETTINGS_PAGE_INVALID_BUTTON: duplicate button id "' + parsed.id + '"');
          }
          seenBtnIds[parsed.id] = true;
          return parsed;
        });
      } else if (!isPatch && (wire.label || typeof def.onClick === 'function' || wire.command)) {
        if (typeof def.onClick === 'function' || wire.command) {
          wire.buttons = [
            validateButton({
              id: 'primary',
              label: wire.label || wire.title || wire.id,
              iconSvg: wire.iconSvg || '',
              icon: wire.icon || '',
              variant: 'primary',
              tone: wire.tone || '',
              command: wire.command || '',
              args: wire.args || [],
              onClick: typeof def.onClick === 'function' ? def.onClick : null
            }, 0, buttonHandlers)
          ];
        } else {
          wire.buttons = [];
        }
      }
      return { wire: wire, buttonHandlers: buttonHandlers, hasButtonsInput: hasButtonsInput };
    }

    return {
      register: function(def) {
        var parsed = validateAndBuildWire(def, false);
        var wire = parsed.wire;
        if (settingsPageInjections.has(wire.id)) {
          throw new Error('SETTINGS_PAGE_DUPLICATE_ENTRY: injection "' + wire.id + '" is already registered for plugin "' + pluginId + '"');
        }
        var hasRender = typeof def.render === 'function';
        var hasButtons = Array.isArray(wire.buttons) && wire.buttons.length > 0;
        var hasContent = Boolean(
          isNonEmptyLocaleOrStr(wire.title)
          || isNonEmptyLocaleOrStr(wire.description)
          || isNonEmptyLocaleOrStr(wire.content)
        );
        if (!hasRender && !hasButtons && !hasContent) {
          throw new TypeError('SETTINGS_PAGE_EMPTY_INJECTION: injection must provide content (title/description/content), buttons, or render');
        }
        wire.hasRender = hasRender;
        var fullId = pluginId + ':' + wire.id;
        var rec = {
          id: wire.id,
          fullId: fullId,
          hostId: 'agy-sp-host-' + fullId.replace(/[^a-zA-Z0-9_-]/g, '_'),
          slotSelector: '[data-agy-slot="settings-page-body:' + fullId + '"]',
          buttonHandlers: parsed.buttonHandlers,
          render: typeof def.render === 'function' ? def.render : null,
          onMount: typeof def.onMount === 'function' ? def.onMount : null,
          onUnmount: typeof def.onUnmount === 'function' ? def.onUnmount : null,
          renderCleanup: null
        };
        settingsPageInjections.set(wire.id, rec);
        var op = sendToMain({
          action: 'settingsPage.register',
          entry: wire
        }).then(function(res) {
          if (res && res.hostId) rec.hostId = res.hostId;
          if (res && res.slotSelector) rec.slotSelector = res.slotSelector;
          return res;
        }).catch(function(err) {
          if (settingsPageInjections.get(wire.id) === rec) settingsPageInjections.delete(wire.id);
          throw err;
        });
        pendingSyncOps.push(op);
        return {
          id: wire.id,
          fullId: fullId,
          update: function(patch) { return ctx.settingsPage.update(wire.id, patch); },
          dispose: function() { return ctx.settingsPage.unregister(wire.id); }
        };
      },
      update: function(injectionId, patch) {
        if (typeof injectionId !== 'string' || !injectionId.trim()) {
          throw new TypeError('SETTINGS_PAGE_INVALID_ID: injectionId must be a non-empty string');
        }
        var cleanId = injectionId.trim();
        var parsed = validateAndBuildWire(patch, true);
        var wire = parsed.wire;
        var rec = settingsPageInjections.get(cleanId);
        if (!rec) {
          return Promise.resolve({ ok: false, error: 'SETTINGS_PAGE_ENTRY_NOT_FOUND: ' + pluginId + ':' + cleanId });
        }
        if (parsed.hasButtonsInput) {
          rec.buttonHandlers = parsed.buttonHandlers;
        }
        if ('render' in patch) {
          var nextRender = typeof patch.render === 'function' ? patch.render : null;
          if (nextRender !== rec.render && typeof rec.renderCleanup === 'function') {
            var fn = rec.renderCleanup;
            rec.renderCleanup = null;
            try { fn(); } catch {}
          }
          rec.render = nextRender;
          wire.hasRender = typeof nextRender === 'function';
        }
        if ('onMount' in patch) rec.onMount = typeof patch.onMount === 'function' ? patch.onMount : null;
        if ('onUnmount' in patch) rec.onUnmount = typeof patch.onUnmount === 'function' ? patch.onUnmount : null;
        return sendToMain({
          action: 'settingsPage.update',
          injectionId: cleanId,
          patch: wire
        });
      },
      unregister: function(injectionId) {
        if (typeof injectionId !== 'string' || !injectionId.trim()) return Promise.resolve(false);
        var cleanId = injectionId.trim();
        var rec = settingsPageInjections.get(cleanId);
        if (!rec) return Promise.resolve(false);
        if (typeof rec.renderCleanup === 'function') {
          var fn = rec.renderCleanup;
          rec.renderCleanup = null;
          try { fn(); } catch {}
        }
        settingsPageInjections.delete(cleanId);
        if (disposed) return Promise.resolve(true);
        return sendToMain({
          action: 'settingsPage.unregister',
          injectionId: cleanId
        }).then(function(res) {
          return Boolean(res && res.removed !== false);
        });
      },
      list: function() {
        return sendToMain({ action: 'settingsPage.list' });
      },
      closeSettings: function() {
        return sendToMain({ action: 'settingsPage.closeSettings' });
      }
    };
  })(),
  surfaces: {
    provide: function(surfaceName, el) {
      if (!surfaceName || !el) throw new Error('surfaces.provide requires surfaceName and element');
      if (typeof el.setAttribute === 'function') {
        el.setAttribute('data-agy-surface', surfaceName);
      }
      providedSurfaces.set(surfaceName, el);
      var op = sendToMain({ action: 'surfaces.provide', surfaceName: surfaceName });
      pendingSyncOps.push(op);
      return function() {
        if (providedSurfaces.get(surfaceName) === el) providedSurfaces.delete(surfaceName);
        if (typeof el.removeAttribute === 'function' && typeof el.getAttribute === 'function' && el.getAttribute('data-agy-surface') === surfaceName) {
          el.removeAttribute('data-agy-surface');
        }
        if (!disposed) {
          void sendToMain({ action: 'surfaces.revoke', surfaceName: surfaceName }).catch(function(){});
        }
      };
    },
    mount: function(surfaceName, mountFn, opts) {
      if (!surfaceName || typeof mountFn !== 'function') {
        throw new Error('surfaces.mount requires surfaceName and mountFn');
      }
      var sub = {
        surfaceName: surfaceName,
        mountFn: mountFn,
        fallbackAnchor: opts && opts.fallbackAnchor ? opts.fallbackAnchor : null,
        currentEl: null,
        currentCleanup: null,
        usingFallback: false,
        stopFallbackObs: null,
        disposed: false
      };
      if (!surfaceSubs.has(surfaceName)) surfaceSubs.set(surfaceName, new Set());
      surfaceSubs.get(surfaceName).add(sub);
      var op = sendToMain({ action: 'surfaces.subscribe', surfaceName: surfaceName }).then(function(res) {
        if (!sub.disposed && !disposed) {
          syncSurfaceSub(sub, Boolean(res && res.available), res && res.selector ? res.selector : null);
        }
        return res;
      }).catch(function() {
        if (!sub.disposed && !disposed) {
          syncSurfaceSub(sub, false, null);
        }
      });
      pendingSyncOps.push(op);
      return function() {
        sub.disposed = true;
        teardownSurfaceSub(sub);
        if (sub.stopFallbackObs) {
          try { sub.stopFallbackObs(); } catch {}
          sub.stopFallbackObs = null;
        }
        var set = surfaceSubs.get(surfaceName);
        if (set) {
          set.delete(sub);
          if (set.size === 0) {
            surfaceSubs.delete(surfaceName);
            if (!disposed) {
              void sendToMain({ action: 'surfaces.unsubscribe', surfaceName: surfaceName }).catch(function(){});
            }
          }
        }
      };
    }
  },
  settings: {
    get: function() {
      return Object.assign({}, currentSettings);
    },
    update: function(patch) {
      var p = patch && typeof patch === 'object' ? patch : {};
      return sendToMain({ action: 'settings.update', values: p, patch: p }).then(function(res) {
        if (res && typeof res === 'object') {
          if (res.ok !== false && res.values && typeof res.values === 'object') {
            currentSettings = Object.assign({}, res.values);
          } else if (res.ok === undefined) {
            currentSettings = Object.assign({}, res);
          }
        }
        return res;
      });
    },
    onChange: function(fn) {
      if (typeof fn !== 'function') return function() {};
      settingsChangeHandlers.add(fn);
      return function() {
        settingsChangeHandlers.delete(fn);
      };
    },
    open: function(opts) {
      var tab = 'plugins';
      var targetPluginId = pluginId;
      if (typeof opts === 'string' && opts.trim()) {
        tab = opts.trim();
        if (tab !== 'plugins') targetPluginId = undefined;
      } else if (opts && typeof opts === 'object') {
        if (typeof opts.tab === 'string' && opts.tab.trim()) tab = opts.tab.trim();
        if ('pluginId' in opts) {
          targetPluginId = typeof opts.pluginId === 'string' && opts.pluginId.trim() ? opts.pluginId.trim() : undefined;
        } else if (tab !== 'plugins') {
          targetPluginId = undefined;
        }
      }
      return sendToMain({
        action: 'settings.open',
        tab: tab,
        pluginId: targetPluginId,
        targetPluginId: targetPluginId
      });
    }
  },
  schedule: {
    every: function(ms, fn, opts) {
      var intervalMs = Math.max(50, Number(ms) || 1000);
      var runInBackground = Boolean(opts && opts.runInBackground === true);
      var skippedWhileHidden = false;
      var active = true;
      var invoke = function() {
        if (!active || disposed) return;
        try { fn(); } catch {}
      };
      var id = setInterval(function() {
        if (!active || disposed) return;
        if (!runInBackground && doc && doc.hidden === true) {
          skippedWhileHidden = true;
          return;
        }
        skippedWhileHidden = false;
        invoke();
      }, intervalMs);
      var onVisibilityChange = function() {
        if (!active || disposed) return;
        if (skippedWhileHidden && (!doc || doc.hidden !== true)) {
          skippedWhileHidden = false;
          invoke();
        }
      };
      if (!runInBackground && doc && typeof doc.addEventListener === 'function') {
        doc.addEventListener('visibilitychange', onVisibilityChange);
      }
      var cleanup = function() {
        if (!active) return;
        active = false;
        skippedWhileHidden = false;
        clearInterval(id);
        if (!runInBackground && doc && typeof doc.removeEventListener === 'function') {
          try { doc.removeEventListener('visibilitychange', onVisibilityChange); } catch {}
        }
      };
      var rec = { kind: 'interval', id: id, cleanup: cleanup };
      localTimers.add(rec);
      return function() {
        cleanup();
        localTimers.delete(rec);
      };
    },
    idle: function(fn) {
      var rec = { kind: 'timeout', id: null };
      rec.id = setTimeout(function() {
        localTimers.delete(rec);
        if (disposed) return;
        try { fn(); } catch {}
      }, 50);
      localTimers.add(rec);
      return function() {
        clearTimeout(rec.id);
        localTimers.delete(rec);
      };
    }
  },
  services: {
    provide: function(name, methods) {
      if (!name || !methods || typeof methods !== 'object') {
        throw new Error('services.provide requires name and methods object');
      }
      providedServices.set(name, methods);
      var methodNames = Object.keys(methods).filter(function(k) { return typeof methods[k] === 'function'; });
      var op = sendToMain({
        action: 'services.provide',
        name: name,
        service: name,
        methods: methodNames
      });
      pendingSyncOps.push(op);
      return function() {
        if (providedServices.get(name) === methods) providedServices.delete(name);
        if (!disposed) {
          void sendToMain({ action: 'services.revoke', name: name, service: name }).catch(function(){});
        }
      };
    },
    call: function(service, method, args) {
      return sendToMain({
        action: 'services.call',
        service: service,
        name: service,
        method: method,
        args: Array.isArray(args) ? args : []
      });
    },
    get: function(service) {
      return new Proxy({}, {
        get: function(_, prop) {
          if (prop === 'then') return undefined;
          return function() {
            var args = Array.prototype.slice.call(arguments);
            return sendToMain({
              action: 'services.call',
              service: service,
              name: service,
              method: String(prop),
              args: args
            });
          };
        }
      });
    }
  },
  events: {
    emit: function(topic, payload) {
      return sendToMain({ action: 'events.emit', topic: topic, payload: payload });
    },
    on: function(topic, fn) {
      if (typeof fn !== 'function') return function() {};
      var first = !eventHandlers.has(topic);
      if (first) eventHandlers.set(topic, new Set());
      eventHandlers.get(topic).add(fn);
      if (first) {
        var op = sendToMain({ action: 'events.subscribe', topic: topic });
        pendingSyncOps.push(op);
      }
      return function() {
        var set = eventHandlers.get(topic);
        if (set) {
          set.delete(fn);
          if (set.size === 0) {
            eventHandlers.delete(topic);
            if (!disposed) {
              void sendToMain({ action: 'events.unsubscribe', topic: topic }).catch(function(){});
            }
          }
        }
      };
    }
  },
  state: {
    set: function(key, value) {
      return sendToMain({ action: 'state.set', key: key, value: value });
    },
    get: function(key) {
      return sendToMain({ action: 'state.get', key: key });
    },
    subscribe: function(key, fn) {
      if (typeof fn !== 'function') return function() {};
      var entry = { fn: fn, lastVersion: -1 };
      var first = !stateHandlers.has(key);
      if (first) stateHandlers.set(key, new Set());
      stateHandlers.get(key).add(entry);
      var op = sendToMain({ action: 'state.subscribe', key: key }).then(function(res) {
        if (!disposed && res && typeof res === 'object' && 'value' in res) {
          if (typeof res.version !== 'number' || res.version > entry.lastVersion) {
            if (typeof res.version === 'number') entry.lastVersion = res.version;
            try { entry.fn(res.value, { key: key, version: res.version, replay: true }); } catch {}
          }
        }
      }).catch(function(){});
      pendingSyncOps.push(op);
      return function() {
        var set = stateHandlers.get(key);
        if (set) {
          set.delete(entry);
          if (set.size === 0) {
            stateHandlers.delete(key);
            if (!disposed) {
              void sendToMain({ action: 'state.unsubscribe', key: key }).catch(function(){});
            }
          }
        }
      };
    }
  },
  commands: {
    execute: function(commandId, args) {
      return sendToMain({
        action: 'commands.execute',
        commandId: commandId,
        args: Array.isArray(args) ? args : []
      });
    }
  },
  bridge: {
    post: async function(subPath, payload, opts) {
      if (!bridgePort || typeof fetchFn !== 'function') {
        throw new Error('Bridge unavailable in isolated world');
      }
      var clean = String(subPath || '/').startsWith('/') ? String(subPath) : '/' + String(subPath);
      var fetchInit = {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-AGY-Plugin-Token': privateToken
        },
        body: JSON.stringify(payload === undefined ? {} : payload)
      };
      if (opts && opts.signal) fetchInit.signal = opts.signal;
      var resp = await fetchFn.call(globalThis, 'http://127.0.0.1:' + bridgePort + '/plugins/' + pluginId + clean, fetchInit);
      if (typeof resp.text === 'function') {
        var rawText = await resp.text();
        if (rawText) {
          try {
            return JSON.parse(rawText);
          } catch {}
        }
        if (!resp.ok) {
          return {
            ok: false,
            status: resp.status,
            error: 'HTTP ' + resp.status + (rawText ? ': ' + rawText.slice(0, 200) : '')
          };
        }
        return { ok: true };
      }
      if (typeof resp.json === 'function') {
        return await resp.json();
      }
      return { ok: Boolean(resp.ok), status: resp.status };
    }
  },
  redactor: (function() {
    var m = { exports: {} };
    (function(module, exports) {
${REDACTOR_SOURCE_CODE}
    })(m, m.exports);
    return m.exports && typeof m.exports.createRedactor === 'function' ? m.exports.createRedactor() : m.exports;
  })()
};

var module = { exports: {} };
var exports = module.exports;
${rendererSource}

globalThis.__agyIsolatedDispose = async function() {
  if (disposed) return;
  disposed = true;
  if (module.exports && typeof module.exports.dispose === 'function') {
    try { await module.exports.dispose(); } catch {}
  }
  surfaceSubs.forEach(function(set) {
    set.forEach(function(sub) {
      sub.disposed = true;
      teardownSurfaceSub(sub);
      if (sub.stopFallbackObs) {
        try { sub.stopFallbackObs(); } catch {}
        sub.stopFallbackObs = null;
      }
    });
  });
  surfaceSubs.clear();
  providedSurfaces.forEach(function(el, surfaceName) {
    try {
      if (el && typeof el.removeAttribute === 'function' && el.getAttribute('data-agy-surface') === surfaceName) {
        el.removeAttribute('data-agy-surface');
      }
    } catch {}
  });
  providedSurfaces.clear();
  anchorSubs.clear();
  teardownSharedAnchorObserver();
  localTimers.forEach(function(t) {
    if (typeof t.cleanup === 'function') {
      try { t.cleanup(); } catch {}
    } else if (t.kind === 'interval') {
      clearInterval(t.id);
    } else {
      clearTimeout(t.id);
    }
  });
  localTimers.clear();
  localObservers.forEach(function(obs) {
    try { obs.disconnect(); } catch {}
  });
  localObservers.clear();
  pendingReqs.forEach(function(entry) {
    clearTimeout(entry.timer);
    entry.reject(new Error('Isolated plugin disposed'));
  });
  pendingReqs.clear();
  unitClickHandlers.clear();
  popoverToggleHandlers.clear();
  rightSidebarEntries.forEach(function(rec) {
    if (typeof rec.renderCleanup === 'function') {
      try { rec.renderCleanup(); } catch {}
    }
  });
  rightSidebarEntries.clear();
  settingsPageInjections.forEach(function(rec) {
    if (typeof rec.renderCleanup === 'function') {
      try { rec.renderCleanup(); } catch {}
    }
  });
  settingsPageInjections.clear();
  settingsChangeHandlers.clear();
  eventHandlers.clear();
  stateHandlers.clear();
  providedServices.clear();
  injectedStyleIds.clear();
  if (doc && typeof doc.removeEventListener === 'function') {
    doc.removeEventListener(channelName, onChannelMessage);
    doc.removeEventListener(lifecycleEventName, onLifecycleEvent);
  }
  dispatchToMain({ direction: 'to-main', action: 'plugin.dispose', pluginId: pluginId });
  try { delete globalThis.__agyIsolatedDispose; } catch {}
};

if (module.exports && typeof module.exports.mount === 'function') {
  await module.exports.mount(ctx);
}
while (pendingSyncOps.length > 0) {
  var batch = pendingSyncOps.splice(0, pendingSyncOps.length);
  await Promise.all(batch);
}
return { ok: true, pluginId: pluginId, world: 'isolated' };
})();`;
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

  async reinjectSession(session) {
    if (session.closed || session.reinjectInFlight) return;
    session.reinjectInFlight = true;
    try {
      for (const pid of Array.from(session.mountedPlugins.keys())) {
        await this.disposePluginFromSession(session, pid).catch(() => {});
      }
      session.mountedPlugins.clear();
      session.mountErrors?.clear();
      session.frameId = await session.client.getMainFrameId();
      await this.injectHostShell(session);
      const errors = [];
      let pluginsInjected = 0;
      for (const entry of session.activePlugins) {
        try {
          const res = await this.injectPluginIntoSession(session, entry);
          if (!res.skipped) pluginsInjected++;
        } catch (err) {
          this.recordMountError(session, entry.id, err);
          errors.push({ pluginId: entry.id, error: err?.message || String(err) });
        }
      }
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
      readyForNavEvents: false,
      closed: false
    };
    this.sessions.set(targetId, session);

    client.on('executionContextsCleared', () => this.scheduleReinject(session));
    client.on('frameNavigated', (params) => {
      if (!params?.frame?.parentId) {
        this.scheduleReinject(session);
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
      session.frameId = await client.getMainFrameId();
      await this.injectHostShell(session);

      const errors = [];
      let pluginsInjected = 0;
      for (const entry of session.activePlugins) {
        try {
          const res = await this.injectPluginIntoSession(session, entry);
          if (!res.skipped) pluginsInjected++;
        } catch (err) {
          this.recordMountError(session, entry.id, err);
          errors.push({ pluginId: entry.id, error: err?.message || String(err) });
        }
      }
      if (errors.length > 0) {
        await this.syncPluginMeta(null, session).catch(() => {});
      }
      session.readyForNavEvents = true;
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

  async detachSession(targetId) {
    const session = this.sessions.get(targetId);
    if (!session) return false;
    session.closed = true;
    if (session.reinjectTimer) {
      clearTimeout(session.reinjectTimer);
      session.reinjectTimer = null;
    }
    this.sessions.delete(targetId);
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

    for (const session of this.sessions.values()) {
      if (session.closed || !session.client?.ws) continue;
      try {
        for (const pid of Array.from(session.mountedPlugins.keys())) {
          await this.disposePluginFromSession(session, pid);
        }
        session.mountedPlugins.clear();
        session.mountErrors?.clear();
        session.activePlugins = Array.from(this.lastActivePlugins);
        try {
          session.frameId = await session.client.getMainFrameId();
        } catch {}

        await this.injectHostShell(
          session,
          options?.restoreView ? { initialView: options.restoreView } : {}
        );

        let sessionPluginsInjected = 0;
        const sessionErrors = [];
        for (const entry of session.activePlugins) {
          try {
            const res = await this.injectPluginIntoSession(session, entry);
            if (!res.skipped) {
              sessionPluginsInjected++;
              pluginsInjected++;
            }
          } catch (err) {
            const msg = err?.message || String(err);
            this.recordMountError(session, entry.id, err);
            sessionErrors.push({ pluginId: entry.id, error: msg });
            errors.push({ targetId: session.targetId, pluginId: entry.id, error: msg });
          }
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
    }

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
    this.lastCdpPort = null;
  }
}

module.exports = {
  DEFAULT_HOST_BUNDLE_PATH,
  bundlePluginRendererSource,
  buildHostBootstrapScript,
  buildMainWorldPluginScript,
  buildIsolatedWorldPluginScript,
  CdpInjector
};
