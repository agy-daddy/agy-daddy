// @ts-check
'use strict';

const fs = require('fs');
const path = require('path');
const HOST_PKG_VERSION = require('../../package.json').version;
const { getStateDir, getHostSettingsPath, isTestMode } = require('../core/paths');
const { safeReadJsonSync } = require('../core/storage');
const { resolveActiveCdpTarget, inspectAntigravityHostProcess } = require('../core/cdp');
const {
  readInstalledIndex,
  readManifestFromDir,
  enablePlugin,
  disablePlugin,
  installPlugin
} = require('../core/installer');
const { MarketplaceSourceService } = require('../core/marketplace-sources');
const {
  AgyDaddyDaemon,
  DEFAULT_HOST_SETTINGS,
  normalizeHostSettings,
  isPidAlive
} = require('../core/daemon');
const { createLiveWatchdog } = require('../core/live-watchdog');
const { readSidecarConfig, writeSidecarConfig } = require('./config');

const CDP_REQUIRED_PERMISSIONS = new Set([
  'dom:read',
  'dom:write',
  'page:inject',
  'rpc:read',
  'rpc:write',
  'composer:intercept',
  'topbar:write',
  'settings:inject'
]);

function manifestRequiresCdp(manifest) {
  if (!manifest || typeof manifest !== 'object') return false;
  if (manifest.renderer) return true;
  if (manifest.contributes?.topbar || manifest.contributes?.settingsPage || manifest.contributes?.composer) {
    return true;
  }
  const perms = Array.isArray(manifest.permissions) ? manifest.permissions : [];
  return perms.some((p) => CDP_REQUIRED_PERMISSIONS.has(String(p)));
}

function pickLocalizedText(val, locale = 'zh-CN') {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'object') {
    if (locale === 'en') return String(val.en || val['zh-CN'] || '');
    return String(val['zh-CN'] || val.en || '');
  }
  return String(val);
}

class SidecarCoordinator {
  constructor(options = {}) {
    this.options = options;
    this.stateDir = getStateDir(options);
    this.DaemonClass = options.DaemonClass || AgyDaddyDaemon;
    this.createWatchdog = options.createWatchdog || createLiveWatchdog;
    this.probeCdpFn = options.probeCdpFn || null;
    this.marketplaceSources = options.marketplaceSources || new MarketplaceSourceService({
      ...options,
      stateDir: this.stateDir
    });
    this.managedDaemon = null;
    this.watchdog = null;
    this.disposed = false;
  }

  getConfig() {
    return readSidecarConfig(this.options);
  }

  updatePreferences(patch = {}) {
    const nextPatch = {};
    if (patch.locale !== undefined) nextPatch.locale = patch.locale;
    if (patch.theme !== undefined) nextPatch.theme = patch.theme;
    return writeSidecarConfig(nextPatch, this.options);
  }

  getHostSettings() {
    const raw = safeReadJsonSync(getHostSettingsPath(this.options), null, { quarantineCorrupt: false }).data;
    return normalizeHostSettings(raw || {}, DEFAULT_HOST_SETTINGS);
  }

  detectExternalDaemon() {
    const lockPath = path.join(this.stateDir, 'daemon.lock');
    const lock = safeReadJsonSync(lockPath, null, { quarantineCorrupt: false }).data;
    const pid = Number(lock?.pid);
    if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid || !isPidAlive(pid)) {
      return { running: false, external: false, pid: null, port: null, startedAt: null, activePlugins: [] };
    }
    const livePath = path.join(this.stateDir, '.live-session.json');
    const live = safeReadJsonSync(livePath, null, { quarantineCorrupt: false }).data;
    const sameLive = live && Number(live.pid) === pid ? live : null;
    return {
      running: true,
      external: true,
      pid,
      port: Number(sameLive?.port) || null,
      startedAt: sameLive?.startedAt || lock?.startedAt || null,
      activePlugins: Array.isArray(sameLive?.activePlugins) ? sameLive.activePlugins : []
    };
  }

  async probeCdp() {
    if (typeof this.probeCdpFn === 'function') {
      return await this.probeCdpFn();
    }
    const hostProc = (this.options.inspectHostProcess || inspectAntigravityHostProcess)(this.options);
    if (this.options.skipCdp) {
      return {
        online: false,
        port: null,
        wsUrl: null,
        hostRunning: Boolean(hostProc?.running),
        hasCdpFlag: Boolean(hostProc?.hasCdpFlag),
        pid: hostProc?.pid || null
      };
    }
    let target = null;
    try {
      target = await resolveActiveCdpTarget({ timeoutMs: 700, ...this.options });
    } catch {}
    return {
      online: Boolean(target?.wsUrl),
      port: target?.port || null,
      wsUrl: target?.wsUrl || null,
      hostRunning: Boolean(hostProc?.running),
      hasCdpFlag: Boolean(hostProc?.hasCdpFlag),
      pid: hostProc?.pid || null
    };
  }

  async setMode(targetMode) {
    if (targetMode !== 'sidecar-only' && targetMode !== 'dual') {
      throw new Error(`Invalid sidecar mode: ${String(targetMode)}`);
    }
    const config = writeSidecarConfig({ mode: targetMode }, this.options);

    if (targetMode === 'sidecar-only') {
      await this._stopManagedDaemon();
      return {
        ok: true,
        mode: config.mode,
        daemonOwnership: this.detectExternalDaemon().running ? 'external' : 'none',
        reusedExternalDaemon: this.detectExternalDaemon().running
      };
    }

    // dual mode: reuse external daemon if running, otherwise start managed daemon
    const external = this.detectExternalDaemon();
    if (external.running) {
      return {
        ok: true,
        mode: config.mode,
        daemonOwnership: 'external',
        reusedExternalDaemon: true,
        daemonPid: external.pid,
        daemonPort: external.port
      };
    }

    if (!this.managedDaemon) {
      const daemon = new this.DaemonClass({
        ...this.options,
        stateDir: this.stateDir
      });
      await daemon.start();
      this.managedDaemon = daemon;
      if (!isTestMode() && this.options.enableWatchdog !== false) {
        try {
          this.watchdog = this.createWatchdog(daemon, {
            autoRelaunch: false,
            silent: true
          });
          this.watchdog?.start?.();
          void this.watchdog?.tick?.().catch(() => {});
        } catch {}
      }
    }

    return {
      ok: true,
      mode: config.mode,
      daemonOwnership: 'managed',
      reusedExternalDaemon: false,
      daemonPid: process.pid,
      daemonPort: this.managedDaemon?.bridge?.port || null
    };
  }

  async initModeOnStartup(overrideMode = null) {
    const mode = overrideMode || this.getConfig().mode;
    return await this.setMode(mode);
  }

  async _stopManagedDaemon() {
    if (this.watchdog) {
      try { this.watchdog.stop(); } catch {}
      this.watchdog = null;
    }
    if (this.managedDaemon) {
      const d = this.managedDaemon;
      this.managedDaemon = null;
      try { await d.stop(); } catch {}
    }
  }

  listInstalledPluginsView(locale = 'zh-CN') {
    const index = readInstalledIndex(this.options);
    const records = Object.values(index?.plugins || {});
    return records.map((rec) => {
      let manifest = null;
      if (rec.installPath && fs.existsSync(rec.installPath)) {
        try { manifest = readManifestFromDir(rec.installPath); } catch {}
      }
      return {
        id: rec.id,
        name: pickLocalizedText(manifest?.displayName, locale) || rec.id,
        description: pickLocalizedText(manifest?.description, locale) || '',
        version: manifest?.version || rec.version || '0.0.0',
        enabled: rec.enabled !== false,
        trustLevel: rec.trustLevel || 'T1',
        requiresCdp: manifestRequiresCdp(manifest),
        installPath: rec.installPath || null,
        sourceSpec: rec.sourceSpec || ''
      };
    });
  }

  async togglePlugin(pluginId, enabled) {
    if (!pluginId || typeof pluginId !== 'string') {
      throw new Error('pluginId is required');
    }
    const res = enabled
      ? enablePlugin(pluginId, this.options)
      : disablePlugin(pluginId, this.options);
    return {
      ok: true,
      pluginId,
      enabled: Boolean(res?.plugin?.enabled !== false)
    };
  }

  async listDiscoverCatalog({ refresh = false, locale = 'zh-CN' } = {}) {
    if (refresh) {
      await this.marketplaceSources.refreshAllSources({ force: true }).catch(() => {});
    }
    const index = readInstalledIndex(this.options);
    const installedRecords = Object.values(index?.plugins || {});
    const installedIds = new Set(installedRecords.map((r) => r.id));
    const installedRecordsById = new Map(installedRecords.map((r) => [r.id, r]));
    const snap = this.marketplaceSources.getCatalogSnapshot({
      installedIds,
      installedRecordsById
    });
    const allEntries = Object.values(snap.entriesBySource || {}).flat();
    const items = [];
    const seen = new Set();
    for (const item of [...(snap.catalog || []), ...allEntries]) {
      if (!item || !item.id || seen.has(item.id)) continue;
      seen.add(item.id);
      items.push({
        id: item.id,
        name: pickLocalizedText(item.displayName || item.name, locale) || item.id,
        description: pickLocalizedText(item.description, locale) || '',
        version: item.version || '0.0.0',
        trustLevel: item.trustLevel || 'T1',
        category: item.category || 'general',
        installSpec: item.installSpec || item.recommendedSpec || item.npmPackage || item.id,
        installed: Boolean(installedIds.has(item.id)),
        enabled: installedRecordsById.has(item.id) ? installedRecordsById.get(item.id).enabled !== false : null,
        requiresCdp: Boolean(item.requiresCdp)
      });
    }
    return {
      ok: true,
      items,
      sources: snap.sources || [],
      partialErrors: snap.partialErrors || []
    };
  }

  async installFromDiscover(specOrId) {
    if (!specOrId || typeof specOrId !== 'string') {
      throw new Error('specOrId is required');
    }
    const res = await installPlugin(specOrId, {
      ...this.options,
      stateDir: this.stateDir
    });
    return {
      ok: true,
      plugin: {
        id: res?.plugin?.id || specOrId,
        version: res?.plugin?.version || null,
        enabled: res?.plugin?.enabled !== false
      }
    };
  }

  async getStatus() {
    const config = this.getConfig();
    const external = this.detectExternalDaemon();
    const cdp = await this.probeCdp();
    const plugins = this.listInstalledPluginsView(config.locale === 'en' ? 'en' : 'zh-CN');
    const enabledCount = plugins.filter((p) => p.enabled).length;
    const managedRunning = Boolean(this.managedDaemon?.running);

    let ownership = 'none';
    let daemonRunning = false;
    let daemonPid = null;
    let daemonPort = null;
    let activePlugins = [];

    if (managedRunning) {
      ownership = 'managed';
      daemonRunning = true;
      daemonPid = process.pid;
      daemonPort = this.managedDaemon?.bridge?.port || null;
      activePlugins = Array.from(this.managedDaemon?.activePlugins?.keys?.() || []);
    } else if (external.running) {
      ownership = 'external';
      daemonRunning = true;
      daemonPid = external.pid;
      daemonPort = external.port;
      activePlugins = external.activePlugins;
    }

    const safeMode = Boolean(this.managedDaemon?.health?.safeMode);

    return {
      ok: true,
      version: HOST_PKG_VERSION,
      mode: config.mode,
      locale: config.locale,
      theme: config.theme,
      safeMode,
      daemon: {
        running: daemonRunning,
        ownership,
        pid: daemonPid,
        port: daemonPort,
        activePlugins
      },
      cdp,
      pluginsSummary: {
        total: plugins.length,
        enabled: enabledCount,
        cdpDependent: plugins.filter((p) => p.requiresCdp).length
      }
    };
  }

  async dispose() {
    if (this.disposed) return;
    this.disposed = true;
    await this._stopManagedDaemon();
  }
}

module.exports = {
  SidecarCoordinator,
  manifestRequiresCdp
};
