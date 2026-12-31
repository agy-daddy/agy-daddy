// @ts-check
'use strict';

const fs = require('node:fs');
const crypto = require('node:crypto');
const { NOTIFICATION_EVENT_TYPES } = require('../contracts/constants');
const { getNotificationsConfigPath, getNotificationsSecretsPath, redactUrl } = require('./paths');
const { safeReadJsonSync, safeWriteJsonSync, withFileLockSync } = require('./storage');
const { redact } = require('./redactor');
const {
  NOTIFICATION_EVENT_LABELS,
  SUBSCRIBABLE_EVENT_TYPES,
  createBuiltInNotificationChannels
} = require('./notification-channels');

const MAX_RECENT_LOGS = 50;
const MIN_SECRET_REDACT_LENGTH = 6;
const CHANNEL_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const FIELD_TYPES = new Set(['string', 'number', 'boolean', 'enum', 'textarea']);

function isPlainObject(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function normalizeSubscribedEvents(raw, fallback = SUBSCRIBABLE_EVENT_TYPES) {
  if (!Array.isArray(raw)) return [...fallback];
  const valid = new Set(SUBSCRIBABLE_EVENT_TYPES);
  return Array.from(new Set(raw.filter((x) => typeof x === 'string' && valid.has(x))));
}

function normalizeSchemaField(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const key = typeof raw.key === 'string' ? raw.key.trim() : '';
  if (!key || !/^[a-zA-Z0-9_.-]{1,64}$/.test(key)) return null;
  const type = FIELD_TYPES.has(raw.type) ? raw.type : 'string';
  const field = {
    key,
    type,
    label: typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim() : key,
    secret: raw.secret === true,
    required: raw.required === true
  };
  if (raw.default !== undefined) field.default = raw.default;
  if (typeof raw.placeholder === 'string') field.placeholder = raw.placeholder;
  if (typeof raw.description === 'string') field.description = raw.description;
  if (Number.isFinite(Number(raw.min))) field.min = Number(raw.min);
  if (Number.isFinite(Number(raw.max))) field.max = Number(raw.max);
  if (Array.isArray(raw.options)) {
    field.options = raw.options.map((opt) => {
      if (opt && typeof opt === 'object') {
        return { value: String(opt.value ?? ''), label: String(opt.label ?? opt.value ?? '') };
      }
      return { value: String(opt ?? ''), label: String(opt ?? '') };
    });
  }
  return field;
}

function normalizeConfigSchema(rawSchema) {
  const fields = Array.isArray(rawSchema?.fields)
    ? rawSchema.fields.map(normalizeSchemaField).filter(Boolean)
    : [];
  const seen = new Set();
  const deduped = [];
  for (const f of fields) {
    if (seen.has(f.key)) continue;
    seen.add(f.key);
    deduped.push(f);
  }
  return { fields: deduped };
}

function normalizeNotificationEvent(raw = {}) {
  const rawType = typeof raw.type === 'string' ? raw.type.trim() : '';
  const type = NOTIFICATION_EVENT_TYPES.includes(rawType) ? rawType : 'turn_completed';
  const sessionId = typeof raw.sessionId === 'string' ? raw.sessionId.trim() : '';
  const title = typeof raw.title === 'string' && raw.title.trim()
    ? raw.title.trim().slice(0, 200)
    : (sessionId ? `会话 ${sessionId.slice(0, 8)}` : 'Agy-Daddy');
  const summary = typeof raw.summary === 'string' ? raw.summary.trim().slice(0, 300) : '';
  const timestamp = typeof raw.timestamp === 'string' && raw.timestamp.trim()
    ? raw.timestamp.trim()
    : new Date().toISOString();
  const id = typeof raw.id === 'string' && raw.id.trim()
    ? raw.id.trim()
    : `evt_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const meta = isPlainObject(raw.meta) ? { ...raw.meta } : undefined;
  return {
    id,
    type,
    sessionId,
    title,
    timestamp,
    ...(summary ? { summary } : {}),
    ...(meta ? { meta } : {})
  };
}

class NotificationManager {
  constructor(options = {}) {
    this.options = options;
    this.configPath = getNotificationsConfigPath(options);
    this.secretsPath = getNotificationsSecretsPath(options);
    this.channels = new Map(); // id -> channelEntry
    this.channelStatuses = new Map(); // id -> { ok, statusCode, error, at, durationMs }
    this.recentLogs = [];
    this._configChangeListeners = new Map(); // fullChannelId -> Set<fn>
    this.sendTimeoutMs = Number.isFinite(Number(options.sendTimeoutMs)) && Number(options.sendTimeoutMs) > 0
      ? Number(options.sendTimeoutMs)
      : 10000;

    for (const builtIn of createBuiltInNotificationChannels(options)) {
      this._registerInternal(builtIn, { pluginId: '__host__', builtIn: true });
    }
  }

  _registerInternal(def, meta = {}) {
    const id = String(def?.id || '').trim();
    if (!id) throw new Error('Channel id is required');
    const entry = {
      id,
      localId: meta.localId || id,
      pluginId: meta.pluginId || '__host__',
      builtIn: Boolean(meta.builtIn),
      displayName: typeof def.displayName === 'string' && def.displayName.trim() ? def.displayName.trim() : id,
      description: typeof def.description === 'string' ? def.description.trim() : '',
      configSchema: normalizeConfigSchema(def.configSchema),
      send: def.send,
      test: typeof def.test === 'function' ? def.test : null
    };
    this.channels.set(id, entry);
    return entry;
  }

  registerPluginChannel(pluginId, def) {
    const pid = String(pluginId || '').trim();
    if (!pid) throw new Error('pluginId is required');
    const localId = typeof def?.id === 'string' ? def.id.trim() : '';
    if (!localId || !CHANNEL_ID_RE.test(localId)) {
      throw new Error(`INVALID_CHANNEL_ID: ${String(def?.id || '')}`);
    }
    if (typeof def?.send !== 'function') {
      throw new Error(`INVALID_CHANNEL_HANDLER: channel ${localId} must provide send(event, ctx)`);
    }
    const fullId = `${pid}:${localId}`;
    this._registerInternal({ ...def, id: fullId }, { pluginId: pid, localId, builtIn: false });
    return {
      id: localId,
      fullId,
      dispose: () => this.unregisterPluginChannel(pid, localId)
    };
  }

  unregisterPluginChannel(pluginId, localId) {
    const fullId = `${String(pluginId || '').trim()}:${String(localId || '').trim()}`;
    return this.channels.delete(fullId);
  }

  unregisterPluginChannels(pluginId) {
    const pid = String(pluginId || '').trim();
    if (!pid) return 0;
    let count = 0;
    for (const [id, entry] of Array.from(this.channels.entries())) {
      if (!entry.builtIn && entry.pluginId === pid) {
        this.channels.delete(id);
        count++;
      }
    }
    return count;
  }

  listChannels() {
    return Array.from(this.channels.values()).map((ch) => ({
      id: ch.id,
      localId: ch.localId,
      pluginId: ch.pluginId,
      builtIn: ch.builtIn,
      displayName: ch.displayName,
      description: ch.description,
      configSchema: ch.configSchema
    }));
  }

  _resolvePluginChannelFullId(pluginId, localId) {
    const pid = String(pluginId || '').trim();
    const lid = String(localId || '').trim();
    if (!pid) throw new Error('pluginId is required');
    if (!lid || !CHANNEL_ID_RE.test(lid)) {
      throw new Error(`INVALID_CHANNEL_ID: ${String(localId || '')}`);
    }
    return `${pid}:${lid}`;
  }

  getPluginChannelConfig(pluginId, localId) {
    const fullId = this._resolvePluginChannelFullId(pluginId, localId);
    const configDoc = this._readConfigFile();
    const secretsDoc = this._readSecretsFile();
    return this._getMergedChannelConfig(fullId, configDoc, secretsDoc);
  }

  onPluginChannelConfigChange(pluginId, localId, handler) {
    const fullId = this._resolvePluginChannelFullId(pluginId, localId);
    if (typeof handler !== 'function') {
      throw new Error('handler must be a function');
    }
    if (!this._configChangeListeners.has(fullId)) {
      this._configChangeListeners.set(fullId, new Set());
    }
    const listeners = this._configChangeListeners.get(fullId);
    listeners.add(handler);
    return () => {
      listeners.delete(handler);
      if (listeners.size === 0) {
        this._configChangeListeners.delete(fullId);
      }
    };
  }

  createScopedApi(pluginId, { permissions = [] } = {}) {
    const perms = Array.isArray(permissions) ? permissions : [];
    const assertPerm = (action) => {
      if (!perms.includes('notifications:channel')) {
        const err = Object.assign(new Error(`PERMISSION_DENIED: ${pluginId} lacks notifications:channel for ${action}`), {
          code: 'PERMISSION_DENIED',
          statusCode: 403
        });
        throw err;
      }
    };
    const manager = this;
    return {
      registerChannel(def) {
        assertPerm('registerChannel');
        return manager.registerPluginChannel(pluginId, def);
      },
      unregisterChannel(localId) {
        assertPerm('unregisterChannel');
        return manager.unregisterPluginChannel(pluginId, localId);
      },
      listChannels() {
        return manager.listChannels();
      },
      getChannelConfig(localId) {
        assertPerm('getChannelConfig');
        return manager.getPluginChannelConfig(pluginId, localId);
      },
      onChannelConfigChange(localId, handler) {
        assertPerm('onChannelConfigChange');
        return manager.onPluginChannelConfigChange(pluginId, localId, handler);
      }
    };
  }

  _readConfigFile() {
    const { data } = safeReadJsonSync(this.configPath, null, { quarantineCorrupt: false });
    const raw = isPlainObject(data) ? data : {};
    const channels = isPlainObject(raw.channels) ? raw.channels : {};
    return {
      enabled: raw.enabled !== false,
      subscribedEvents: normalizeSubscribedEvents(raw.subscribedEvents, SUBSCRIBABLE_EVENT_TYPES),
      channels
    };
  }

  _writeConfigFile(cfg) {
    return withFileLockSync(this.configPath, () => safeWriteJsonSync(this.configPath, cfg));
  }

  _readSecretsFile() {
    const { data } = safeReadJsonSync(this.secretsPath, null, { quarantineCorrupt: false });
    const raw = isPlainObject(data) ? data : {};
    return {
      channels: isPlainObject(raw.channels) ? raw.channels : {}
    };
  }

  _writeSecretsFile(secretsDoc) {
    return withFileLockSync(this.secretsPath, () => {
      const res = safeWriteJsonSync(this.secretsPath, secretsDoc);
      if (res.ok && process.platform !== 'win32') {
        try { fs.chmodSync(this.secretsPath, 0o600); } catch {}
      }
      return res;
    });
  }

  getAllSecretValues() {
    const secretsDoc = this._readSecretsFile();
    const configDoc = this._readConfigFile();
    const values = new Set();
    for (const chSecrets of Object.values(secretsDoc.channels)) {
      if (!isPlainObject(chSecrets)) continue;
      for (const [k, rawVal] of Object.entries(chSecrets)) {
        if (typeof rawVal !== 'string') continue;
        const val = rawVal.trim();
        if (!val) continue;
        if (val.length >= MIN_SECRET_REDACT_LENGTH) values.add(val);
        // 若是 JSON headers 字段，同时提取每个 header 的值以便彻底脱敏
        if (k === 'headers' || val.startsWith('{')) {
          try {
            const parsed = JSON.parse(val);
            if (isPlainObject(parsed)) {
              for (const hv of Object.values(parsed)) {
                const s = String(hv || '').trim();
                if (s.length >= MIN_SECRET_REDACT_LENGTH) values.add(s);
              }
            }
          } catch {}
        }
      }
    }
    for (const chCfg of Object.values(configDoc.channels)) {
      const cfg = isPlainObject(chCfg?.config) ? chCfg.config : null;
      if (!cfg) continue;
      for (const k of ['url', 'serverUrl']) {
        if (typeof cfg[k] !== 'string' || !cfg[k].trim()) continue;
        try {
          const u = new URL(cfg[k].trim());
          if (u.password && u.password.length >= MIN_SECRET_REDACT_LENGTH) values.add(u.password);
          for (const paramKey of ['token', 't', 'access_token', 'auth', 'key', 'secret', 'password']) {
            const pv = u.searchParams.get(paramKey);
            if (pv && pv.length >= MIN_SECRET_REDACT_LENGTH) values.add(pv);
          }
        } catch {}
      }
    }
    if (typeof this.options.getExtraSecrets === 'function') {
      try {
        const extra = this.options.getExtraSecrets();
        if (Array.isArray(extra)) {
          for (const rawVal of extra) {
            if (typeof rawVal !== 'string') continue;
            const val = rawVal.trim();
            if (val.length >= MIN_SECRET_REDACT_LENGTH) values.add(val);
          }
        }
      } catch {}
    }
    return Array.from(values);
  }

  redactText(text) {
    const out = String(text ?? '');
    if (!out) return '';
    return redact(out, {
      extraSecrets: this.getAllSecretValues(),
      minExtraSecretLength: MIN_SECRET_REDACT_LENGTH
    });
  }

  _getMergedChannelConfig(channelId, configDoc, secretsDoc) {
    const entry = this.channels.get(channelId);
    const chCfg = isPlainObject(configDoc.channels?.[channelId]) ? configDoc.channels[channelId] : {};
    const chSec = isPlainObject(secretsDoc.channels?.[channelId]) ? secretsDoc.channels[channelId] : {};
    const merged = {};
    if (entry) {
      for (const field of entry.configSchema.fields) {
        if (field.default !== undefined) {
          merged[field.key] = field.default;
        }
      }
    }
    if (isPlainObject(chCfg.config)) {
      Object.assign(merged, chCfg.config);
    }
    Object.assign(merged, chSec);
    return {
      enabled: chCfg.enabled === true,
      subscribedEvents: Array.isArray(chCfg.subscribedEvents)
        ? normalizeSubscribedEvents(chCfg.subscribedEvents, configDoc.subscribedEvents)
        : null,
      config: merged
    };
  }

  getSanitizedState() {
    const configDoc = this._readConfigFile();
    const secretsDoc = this._readSecretsFile();
    const channels = [];
    for (const entry of this.channels.values()) {
      const chCfg = isPlainObject(configDoc.channels?.[entry.id]) ? configDoc.channels[entry.id] : {};
      const chSec = isPlainObject(secretsDoc.channels?.[entry.id]) ? secretsDoc.channels[entry.id] : {};
      const publicConfig = {};
      const secretState = {};
      for (const field of entry.configSchema.fields) {
        if (field.secret) {
          secretState[field.key] = Boolean(typeof chSec[field.key] === 'string' && chSec[field.key].trim());
        } else if (isPlainObject(chCfg.config) && chCfg.config[field.key] !== undefined) {
          const val = chCfg.config[field.key];
          publicConfig[field.key] = (field.key === 'url' || field.key === 'serverUrl') && typeof val === 'string'
            ? redactUrl(val)
            : val;
        } else if (field.default !== undefined) {
          publicConfig[field.key] = field.default;
        }
      }
      const lastStatus = this.channelStatuses.get(entry.id) || null;
      channels.push({
        id: entry.id,
        localId: entry.localId,
        pluginId: entry.pluginId,
        builtIn: entry.builtIn,
        displayName: entry.displayName,
        description: entry.description,
        enabled: chCfg.enabled === true,
        subscribedEvents: Array.isArray(chCfg.subscribedEvents)
          ? normalizeSubscribedEvents(chCfg.subscribedEvents, configDoc.subscribedEvents)
          : null,
        configSchema: entry.configSchema,
        config: publicConfig,
        secretState,
        lastStatus: lastStatus
          ? {
              ...lastStatus,
              ...(lastStatus.error ? { error: this.redactText(lastStatus.error) } : {})
            }
          : null
      });
    }
    return {
      enabled: configDoc.enabled,
      subscribedEvents: configDoc.subscribedEvents,
      eventTypes: SUBSCRIBABLE_EVENT_TYPES.map((id) => ({
        id,
        label: NOTIFICATION_EVENT_LABELS[id] || id
      })),
      channels,
      recentLogs: this.recentLogs.map((item) => ({
        ...item,
        ...(item.error ? { error: this.redactText(item.error) } : {}),
        ...(item.summary ? { summary: this.redactText(item.summary) } : {})
      }))
    };
  }

  updateConfig(patch = {}) {
    if (!isPlainObject(patch)) {
      throw new Error('INVALID_PAYLOAD: 配置载荷必须是对象');
    }
    const configDoc = this._readConfigFile();
    const secretsDoc = this._readSecretsFile();

    if (patch.enabled !== undefined) {
      configDoc.enabled = Boolean(patch.enabled);
    }
    if (patch.subscribedEvents !== undefined) {
      configDoc.subscribedEvents = normalizeSubscribedEvents(patch.subscribedEvents, SUBSCRIBABLE_EVENT_TYPES);
    }

    const updatedChannelIds = new Set();

    const applyChannelUpdate = (channelId, chPatch) => {
      const entry = this.channels.get(channelId);
      if (!entry) {
        throw new Error(`CHANNEL_NOT_FOUND: ${channelId}`);
      }
      updatedChannelIds.add(channelId);
      const prevCfg = isPlainObject(configDoc.channels[channelId]) ? configDoc.channels[channelId] : {};
      const nextCfg = {
        enabled: prevCfg.enabled === true,
        ...(Array.isArray(prevCfg.subscribedEvents) ? { subscribedEvents: prevCfg.subscribedEvents } : {}),
        config: isPlainObject(prevCfg.config) ? { ...prevCfg.config } : {}
      };
      const nextSec = isPlainObject(secretsDoc.channels[channelId]) ? { ...secretsDoc.channels[channelId] } : {};

      if (chPatch.enabled !== undefined) {
        nextCfg.enabled = Boolean(chPatch.enabled);
      }
      if (chPatch.subscribedEvents !== undefined) {
        if (chPatch.subscribedEvents === null) {
          delete nextCfg.subscribedEvents;
        } else {
          nextCfg.subscribedEvents = normalizeSubscribedEvents(chPatch.subscribedEvents, configDoc.subscribedEvents);
        }
      }

      const secretKeys = new Set(entry.configSchema.fields.filter((f) => f.secret).map((f) => f.key));
      const fieldMap = new Map(entry.configSchema.fields.map((f) => [f.key, f]));

      if (Array.isArray(chPatch.clearSecrets)) {
        for (const k of chPatch.clearSecrets) {
          delete nextSec[String(k)];
        }
      }

      if (isPlainObject(chPatch.config)) {
        for (const [key, rawVal] of Object.entries(chPatch.config)) {
          const field = fieldMap.get(key);
          if (!field) continue;
          if (secretKeys.has(key)) {
            if (rawVal === null) {
              delete nextSec[key];
            } else if (typeof rawVal === 'string') {
              const trimmed = rawVal.trim();
              if (trimmed) {
                nextSec[key] = trimmed;
              }
            }
          } else if (field.type === 'boolean') {
            nextCfg.config[key] = Boolean(rawVal);
          } else if (field.type === 'number') {
            const n = Number(rawVal);
            if (Number.isFinite(n)) {
              let clamped = n;
              if (field.min !== undefined) clamped = Math.max(field.min, clamped);
              if (field.max !== undefined) clamped = Math.min(field.max, clamped);
              nextCfg.config[key] = clamped;
            }
          } else if (rawVal === null || rawVal === undefined) {
            delete nextCfg.config[key];
          } else {
            const nextStr = String(rawVal);
            const prevStr = typeof nextCfg.config[key] === 'string' ? nextCfg.config[key] : '';
            if ((key === 'url' || key === 'serverUrl') && prevStr && (nextStr.includes('<REDACTED>') || nextStr.includes('***@')) && nextStr === redactUrl(prevStr)) {
              // 保留含敏感 query/userinfo 的原 URL，避免前端提交脱敏占位符覆盖真实地址
            } else {
              nextCfg.config[key] = nextStr;
            }
          }
        }
      }

      configDoc.channels[channelId] = nextCfg;
      if (Object.keys(nextSec).length > 0) {
        secretsDoc.channels[channelId] = nextSec;
      } else {
        delete secretsDoc.channels[channelId];
      }
    };

    if (typeof patch.channelId === 'string' && patch.channelId.trim()) {
      applyChannelUpdate(patch.channelId.trim(), patch);
    }
    if (isPlainObject(patch.channels)) {
      for (const [cid, chPatch] of Object.entries(patch.channels)) {
        if (isPlainObject(chPatch)) {
          applyChannelUpdate(cid, chPatch);
        }
      }
    }

    const cfgWrite = this._writeConfigFile(configDoc);
    if (!cfgWrite.ok) throw new Error(cfgWrite.error || '写入通知配置失败');
    const secWrite = this._writeSecretsFile(secretsDoc);
    if (!secWrite.ok) throw new Error(secWrite.error || '写入通知凭证失败');

    for (const channelId of updatedChannelIds) {
      const listeners = this._configChangeListeners.get(channelId);
      if (!listeners || listeners.size === 0) continue;
      const snapshot = this._getMergedChannelConfig(channelId, configDoc, secretsDoc);
      for (const fn of Array.from(listeners)) {
        try {
          fn(snapshot);
        } catch {}
      }
    }

    return { ok: true, state: this.getSanitizedState() };
  }

  _recordLog(entry) {
    this.recentLogs.unshift({
      ...entry,
      error: entry.error ? this.redactText(entry.error) : null,
      summary: entry.summary ? this.redactText(entry.summary) : ''
    });
    if (this.recentLogs.length > MAX_RECENT_LOGS) {
      this.recentLogs.length = MAX_RECENT_LOGS;
    }
  }

  async _sendToChannel(entry, event, mergedConfig, isTest = false) {
    const start = Date.now();
    let timer = null;
    try {
      const fn = isTest && typeof entry.test === 'function' ? entry.test : entry.send;
      const execPromise = Promise.resolve().then(() => fn(event, {
        channelId: entry.id,
        localId: entry.localId,
        pluginId: entry.pluginId,
        config: mergedConfig,
        isTest
      }));
      const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`CHANNEL_TIMEOUT (${this.sendTimeoutMs}ms)`)), this.sendTimeoutMs);
      });
      const rawRes = await Promise.race([execPromise, timeoutPromise]);
      const durationMs = Date.now() - start;
      const ok = rawRes === undefined ? true : Boolean(rawRes === true || rawRes?.ok !== false);
      const statusCode = Number.isFinite(Number(rawRes?.statusCode)) ? Number(rawRes.statusCode) : (ok ? 200 : 0);
      const error = ok ? null : this.redactText(rawRes?.error || 'SEND_FAILED');
      const statusObj = { ok, statusCode, error, at: new Date().toISOString(), durationMs };
      this.channelStatuses.set(entry.id, statusObj);
      this._recordLog({
        at: statusObj.at,
        channelId: entry.id,
        displayName: entry.displayName,
        eventType: event.type,
        sessionId: event.sessionId,
        summary: event.summary || event.title || '',
        ok,
        statusCode,
        error,
        durationMs,
        isTest
      });
      return { channelId: entry.id, ...statusObj };
    } catch (err) {
      const durationMs = Date.now() - start;
      const error = this.redactText(err?.message || String(err));
      const statusObj = { ok: false, statusCode: 0, error, at: new Date().toISOString(), durationMs };
      this.channelStatuses.set(entry.id, statusObj);
      this._recordLog({
        at: statusObj.at,
        channelId: entry.id,
        displayName: entry.displayName,
        eventType: event.type,
        sessionId: event.sessionId,
        summary: event.summary || event.title || '',
        ok: false,
        statusCode: 0,
        error,
        durationMs,
        isTest
      });
      return { channelId: entry.id, ...statusObj };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async dispatchEvent(rawEvent) {
    const event = normalizeNotificationEvent(rawEvent);
    const configDoc = this._readConfigFile();
    if (!configDoc.enabled) {
      return { ok: true, skipped: true, reason: 'notifications_disabled', results: [] };
    }
    const secretsDoc = this._readSecretsFile();
    const tasks = [];

    for (const entry of this.channels.values()) {
      const ch = this._getMergedChannelConfig(entry.id, configDoc, secretsDoc);
      if (!ch.enabled) continue;
      const effectiveEvents = ch.subscribedEvents || configDoc.subscribedEvents;
      if (event.type !== 'test' && !effectiveEvents.includes(event.type)) continue;
      tasks.push(this._sendToChannel(entry, event, ch.config, event.type === 'test'));
    }

    if (tasks.length === 0) {
      return { ok: true, dispatched: 0, results: [] };
    }
    const settled = await Promise.allSettled(tasks);
    const results = settled.map((s) => (s.status === 'fulfilled' ? s.value : { ok: false, error: this.redactText(s.reason?.message || String(s.reason)) }));
    return {
      ok: results.every((r) => r.ok),
      dispatched: results.length,
      results
    };
  }

  async sendTest(channelId) {
    const cid = String(channelId || '').trim();
    const entry = this.channels.get(cid);
    if (!entry) {
      return { ok: false, channelId: cid, error: `CHANNEL_NOT_FOUND: ${cid}` };
    }
    const configDoc = this._readConfigFile();
    const secretsDoc = this._readSecretsFile();
    const ch = this._getMergedChannelConfig(cid, configDoc, secretsDoc);
    const event = normalizeNotificationEvent({
      type: 'test',
      sessionId: 'test-session',
      title: '测试会话',
      summary: `来自 Agy-Daddy (${entry.displayName}) 的测试通知`
    });
    return this._sendToChannel(entry, event, ch.config, true);
  }
}

module.exports = {
  NotificationManager,
  MIN_SECRET_REDACT_LENGTH,
  normalizeNotificationEvent,
  normalizeConfigSchema
};
