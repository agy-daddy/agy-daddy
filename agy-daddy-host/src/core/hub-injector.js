// @ts-check
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { bundlePluginRendererSource } = require('./injector');
const { buildIsolatedWorldPluginScript } = require('./isolated-runtime');
const { loadAnchorsRegistry, loadHealthAnchorsRegistry, buildResolvedAnchorsMap } = require('./anchors');

const HOST_PKG_VERSION = require('../../package.json').version;
const HUB_SKIP_REASON = 'HUB_REQUIRES_ISOLATED_WORLD';

function resolveTrustLevel(entry) {
  return String(
    entry?.trustPolicy?.trustLevel
    || entry?.record?.trustLevel
    || entry?.trustLevel
    || 'T2'
  ).toUpperCase();
}

function isHubAllowedPlugin(entry) {
  return resolveTrustLevel(entry) === 'T0';
}

function resolveHubAntigravityVersion(version, fallback = '2.41.1') {
  const clean = typeof version === 'string' ? version.trim() : '';
  return clean || fallback;
}

class HubProxyInjector extends EventEmitter {
  /**
   * @param {{
   *   antigravityVersion?: string,
   *   anchorsRegistry?: any,
   *   healthAnchors?: any,
   *   bridge?: any,
   *   getBridgePort?: () => number,
   *   getHostToken?: () => string,
   *   getHostSettings?: () => any,
   *   getPluginMetaMap?: () => Record<string, any>,
   *   getPluginSettings?: (pluginId: string, fallback?: any) => any,
   *   onPluginInjectSuccess?: (pluginId: string, targetId: string) => void,
   *   onPluginInjectError?: (pluginId: string, err: any, targetId: string) => void
   * }} [options]
   */
  constructor(options = {}) {
    super();
    this.antigravityVersion = resolveHubAntigravityVersion(options.antigravityVersion, '2.41.1');
    this.anchorsRegistry = options.anchorsRegistry || loadAnchorsRegistry();
    this.healthAnchors = options.healthAnchors || loadHealthAnchorsRegistry();
    this.bridge = options.bridge || null;
    this.getBridgePortFn = typeof options.getBridgePort === 'function' ? options.getBridgePort : () => 0;
    this.getHostTokenFn = typeof options.getHostToken === 'function' ? options.getHostToken : () => '';
    this.getHostSettingsFn = typeof options.getHostSettings === 'function' ? options.getHostSettings : () => null;
    this.getPluginMetaMapFn = typeof options.getPluginMetaMap === 'function' ? options.getPluginMetaMap : () => ({});
    this.getPluginSettingsFn = typeof options.getPluginSettings === 'function' ? options.getPluginSettings : (_id, fb) => fb || {};
    this.onPluginInjectSuccess = typeof options.onPluginInjectSuccess === 'function' ? options.onPluginInjectSuccess : null;
    this.onPluginInjectError = typeof options.onPluginInjectError === 'function' ? options.onPluginInjectError : null;

    this.sessions = new Map();
    this.lastActivePlugins = [];
    this.proxyPort = null;
    this.hubPort = null;
    this.xworldNonce = crypto.randomBytes(16).toString('hex');
  }

  getHostSettings() {
    return this.getHostSettingsFn();
  }

  getPluginMetaMap() {
    return this.annotatePluginMetaMap(this.getPluginMetaMapFn() || {});
  }

  getPluginSettings(pluginId, fallback = {}) {
    return this.getPluginSettingsFn(pluginId, fallback);
  }

  getBridgePort() {
    return Number(this.getBridgePortFn() || this.bridge?.port || 0);
  }

  getHostToken() {
    return String(this.getHostTokenFn() || this.bridge?.hostToken || '');
  }

  setAntigravityVersion(version) {
    const clean = typeof version === 'string' ? version.trim() : '';
    if (clean) {
      this.antigravityVersion = clean;
    }
  }

  getResolvedAnchors() {
    return buildResolvedAnchorsMap(this.anchorsRegistry, this.antigravityVersion);
  }

  setProxyPort(port, hubPort = null) {
    this.proxyPort = port ? Number(port) : null;
    if (hubPort !== null && hubPort !== undefined) {
      this.hubPort = Number(hubPort);
    }
  }

  annotatePluginMetaMap(rawMap = {}) {
    const out = {};
    for (const [id, meta] of Object.entries(rawMap || {})) {
      if (!meta || typeof meta !== 'object') continue;
      const level = resolveTrustLevel(meta);
      if (level !== 'T0') {
        out[id] = {
          ...meta,
          hubSkipped: true,
          hubSkipReason: HUB_SKIP_REASON
        };
      } else {
        out[id] = { ...meta, hubSkipped: false };
      }
    }
    return out;
  }

  buildPluginScript(activeEntry, anchorsRegistry = this.getResolvedAnchors()) {
    if (!activeEntry?.manifest?.renderer) {
      return { ok: true, skipped: true, reason: 'NO_RENDERER' };
    }
    const trustLevel = resolveTrustLevel(activeEntry);
    if (!isHubAllowedPlugin(activeEntry)) {
      return {
        ok: true,
        skipped: true,
        trustLevel,
        reason: HUB_SKIP_REASON
      };
    }
    const rendererPath = path.resolve(activeEntry.record.installPath, activeEntry.manifest.renderer);
    if (!fs.existsSync(rendererPath)) {
      throw new Error(`Renderer entry not found for ${activeEntry.id}: ${rendererPath}`);
    }
    const rendererSource = bundlePluginRendererSource(rendererPath, activeEntry.record.installPath);
    const initialSettings = this.getPluginSettings(activeEntry.id, activeEntry.settingsValues || {});
    const script = buildIsolatedWorldPluginScript(activeEntry.id, rendererSource, {
      hubProxyMode: true,
      xworldChannelName: `__agy_xworld_${this.xworldNonce}`,
      xworldNonce: this.xworldNonce,
      bridgePort: this.getBridgePort(),
      pluginToken: activeEntry.pluginToken || '',
      anchorsRegistry,
      hostVersion: HOST_PKG_VERSION,
      initialSettings,
      useHostSharedObserver: true
    });
    return { ok: true, skipped: false, trustLevel, script };
  }

  getBootstrapPayload() {
    const anchorsRegistry = this.getResolvedAnchors();
    const healthAnchors = buildResolvedAnchorsMap(this.healthAnchors, this.antigravityVersion);
    const hostSettings = this.getHostSettings();
    const pluginMeta = this.getPluginMetaMap();
    const plugins = [];
    const skippedPlugins = [];

    for (const entry of this.lastActivePlugins) {
      if (!entry?.manifest?.renderer) continue;
      try {
        const built = this.buildPluginScript(entry, anchorsRegistry);
        if (built.skipped) {
          skippedPlugins.push({
            id: entry.id,
            trustLevel: built.trustLevel || resolveTrustLevel(entry),
            reason: built.reason || HUB_SKIP_REASON
          });
        } else if (built.script) {
          plugins.push({ id: entry.id, script: built.script });
          this.onPluginInjectSuccess?.(entry.id, 'hub-proxy');
        }
      } catch (err) {
        this.onPluginInjectError?.(entry.id, err, 'hub-proxy');
      }
    }

    return {
      hubProxyMode: true,
      transport: 'hub-proxy',
      antigravityVersion: this.antigravityVersion,
      anchorsRegistry,
      healthAnchors,
      bridgePort: this.getBridgePort(),
      hostToken: this.getHostToken(),
      xworldNonce: this.xworldNonce,
      ...(hostSettings ? { hostSettings } : {}),
      pluginMeta,
      plugins,
      skippedPlugins
    };
  }

  _broadcast(eventName, payload) {
    if (!this.bridge || typeof this.bridge.broadcastHostEvent !== 'function') {
      return 0;
    }
    return this.bridge.broadcastHostEvent(eventName, payload);
  }

  async refreshHealthProbes() {
    return { ok: true, transport: 'hub-proxy' };
  }

  async notifyPluginSettingsChanged(pluginId, values = {}, changedKeys = [], secretState = null) {
    const notified = this._broadcast('host.notifyPluginSettingsChanged', {
      pluginId,
      values: values || {},
      changedKeys: Array.isArray(changedKeys) ? changedKeys : [],
      secretState: secretState && typeof secretState === 'object' ? secretState : null
    });
    return { ok: true, notified };
  }

  async syncPluginMeta(pluginMetaMap = null) {
    const meta = this.annotatePluginMetaMap(pluginMetaMap || this.getPluginMetaMapFn() || {});
    const notified = this._broadcast('host.syncPluginMeta', { pluginMeta: meta });
    return { ok: true, notified };
  }

  async openSettingsPanel(opts = {}) {
    const payload = {
      tab: typeof opts?.tab === 'string' && opts.tab.trim() ? opts.tab.trim() : 'plugins',
      ...(typeof opts?.pluginId === 'string' && opts.pluginId.trim() ? { pluginId: opts.pluginId.trim() } : {})
    };
    const openedCount = this._broadcast('host.openSettingsPanel', payload);
    return { ok: true, openedCount };
  }

  async focusWindow() {
    return { ok: false, focusedCount: 0, reason: 'HUB_PROXY_NO_CDP' };
  }

  async openSession(cascadeId) {
    const cleanId = String(cascadeId || '').trim();
    if (!cleanId || !/^[a-zA-Z0-9._-]+$/.test(cleanId)) {
      return { ok: false, openedCount: 0, error: 'INVALID_CASCADE_ID' };
    }
    const openedCount = this._broadcast('host.openSession', { cascadeId: cleanId });
    return { ok: openedCount > 0, openedCount, transport: 'hub-proxy' };
  }

  async injectAllActiveTargets(activePlugins = []) {
    this.lastActivePlugins = Array.from(activePlugins || []);
    const anchorsRegistry = this.getResolvedAnchors();
    let pluginsInjected = 0;
    const errors = [];
    const skipped = [];

    for (const entry of this.lastActivePlugins) {
      if (!entry?.manifest?.renderer) continue;
      if (!isHubAllowedPlugin(entry)) {
        skipped.push({
          id: entry.id,
          trustLevel: resolveTrustLevel(entry),
          reason: HUB_SKIP_REASON
        });
        continue;
      }
      pluginsInjected++;
    }

    const clients = this.bridge?.hostEventClients?.size || 0;
    if (clients > 0) {
      await this.syncPluginMeta(null);
      for (const entry of this.lastActivePlugins) {
        if (!entry?.manifest?.renderer || !isHubAllowedPlugin(entry)) continue;
        try {
          const built = this.buildPluginScript(entry, anchorsRegistry);
          if (built.script) {
            this._broadcast('host.injectPlugin', { pluginId: entry.id, script: built.script });
            this.onPluginInjectSuccess?.(entry.id, 'hub-proxy');
          }
        } catch (err) {
          this.onPluginInjectError?.(entry.id, err, 'hub-proxy');
          errors.push({ pluginId: entry.id, error: err?.message || String(err) });
        }
      }
    }

    return {
      ok: true,
      transport: 'hub-proxy',
      port: this.proxyPort,
      targetsFound: clients,
      targetsInjected: clients,
      pluginsInjected,
      skipped,
      errors
    };
  }

  async reloadPlugin(pluginId, activeEntry = null) {
    this.lastActivePlugins = this.lastActivePlugins.filter((p) => p.id !== pluginId);
    if (activeEntry) {
      this.lastActivePlugins.push(activeEntry);
    }

    this._broadcast('host.disposePlugin', { pluginId });
    const errors = [];
    if (activeEntry?.manifest?.renderer) {
      if (isHubAllowedPlugin(activeEntry)) {
        try {
          const built = this.buildPluginScript(activeEntry);
          if (built.script) {
            this._broadcast('host.injectPlugin', { pluginId, script: built.script });
            this.onPluginInjectSuccess?.(pluginId, 'hub-proxy');
          }
        } catch (err) {
          this.onPluginInjectError?.(pluginId, err, 'hub-proxy');
          errors.push({ targetId: 'hub-proxy', error: err?.message || String(err) });
        }
      } else {
        await this.syncPluginMeta(null);
      }
    }

    const sessionsUpdated = this.bridge?.hostEventClients?.size || 0;
    return { ok: errors.length === 0, sessionsUpdated, errors };
  }

  async reloadAllSessions(activePlugins = [], options = {}) {
    this.lastActivePlugins = Array.from(activePlugins || []);
    /** @type {Record<string, any>} */
    const payload = this.getBootstrapPayload();
    if (options?.restoreView) {
      payload.initialView = options.restoreView;
    }
    const sessionsUpdated = this._broadcast('host.reloadAll', payload);
    this.emit('reinjected', {
      targetId: 'hub-proxy',
      xworldNonce: this.xworldNonce,
      pluginsInjected: payload.plugins.length,
      errors: []
    });
    return {
      ok: true,
      sessionsUpdated,
      pluginsInjected: payload.plugins.length,
      errors: []
    };
  }

  getActiveCdpSnapshot() {
    return {
      port: this.proxyPort && Number.isFinite(this.proxyPort) ? this.proxyPort : null,
      targetsCount: this.bridge?.hostEventClients?.size || 0,
      transport: 'hub-proxy'
    };
  }

  async disposeAll() {
    this._broadcast('host.dispose', {});
    this.sessions.clear();
    this.lastActivePlugins = [];
  }
}

module.exports = {
  HubProxyInjector,
  HUB_SKIP_REASON,
  isHubAllowedPlugin,
  resolveTrustLevel
};
