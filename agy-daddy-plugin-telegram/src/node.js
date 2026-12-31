// @ts-check
'use strict';

const {
  TELEGRAM_API_ORIGIN,
  DEFAULT_TIMEOUT_MS,
  BOT_TOKEN_RE,
  isRetryableStatus,
  redactToken,
  splitTelegramMessage,
  createTelegramClient
} = require('./telegram-api');
const { createBotRunner } = require('./bot-runner');
const { t, normalizeLang } = require('./i18n');

const DEFAULT_MAX_RETRIES = 1;
const DEFAULT_RETRY_DELAY_MS = 300;

function getEventTypeLabels(locale = 'zh-CN') {
  return {
    turn_completed: t('event.turn_completed', locale),
    waiting_approval: t('event.waiting_approval', locale),
    waiting_user_reply: t('event.waiting_user_reply', locale),
    error: t('event.error', locale),
    test: t('event.test', locale)
  };
}

const EVENT_TYPE_LABELS = Object.freeze(getEventTypeLabels('zh-CN'));

function buildTelegramChannelSchema(locale = 'zh-CN') {
  return {
    fields: [
      {
        key: 'disableNotification',
        type: 'boolean',
        label: t('schema.disableNotification.label', locale),
        default: false
      }
    ]
  };
}

const TELEGRAM_CHANNEL_SCHEMA = Object.freeze(buildTelegramChannelSchema('zh-CN'));

const BOT_CONFIG_KEYS = Object.freeze([
  'botToken',
  'chatId',
  'botEnabled',
  'allowedChatId',
  'allowedUserId',
  'allowPairing',
  'streamingEnabled',
  'outboundFileAttachEnabled',
  'allowAnyOutboxDir',
  'allowedOutboxDirs',
  'maxInboundFileMb',
  'remoteBaseUrl'
]);

const MIGRATABLE_BOT_KEYS = Object.freeze([
  'botToken',
  'chatId',
  'botEnabled',
  'allowedChatId',
  'allowedUserId',
  'outboundFileAttachEnabled',
  'allowedOutboxDirs'
]);

const LEGACY_MIGRATION_STATE_FILE = 'telegram-bot-state.json';

function hasBotConfig(cfg) {
  if (!cfg || typeof cfg !== 'object') return false;
  return Boolean(
    String(cfg.botToken ?? '').trim()
    || String(cfg.chatId ?? '').trim()
    || cfg.botEnabled === true
    || String(cfg.allowedChatId ?? '').trim()
    || String(cfg.allowedUserId ?? '').trim()
    || cfg.allowAnyOutboxDir === true
    || String(cfg.allowedOutboxDirs ?? '').trim()
  );
}

function mergeTelegramConfig(pluginSettings, channelConfig, { pluginAuthoritative = false } = {}) {
  const chCfg = channelConfig && typeof channelConfig === 'object' ? channelConfig : {};
  if (!pluginSettings || typeof pluginSettings !== 'object') {
    return { ...chCfg };
  }
  const useLegacyFallback = !pluginAuthoritative && !hasBotConfig(pluginSettings) && hasBotConfig(chCfg);
  if (useLegacyFallback) {
    return { ...pluginSettings, ...chCfg };
  }
  const merged = { ...chCfg };
  for (const [key, val] of Object.entries(pluginSettings)) {
    if (key === 'disableNotification' && chCfg.disableNotification !== undefined) {
      continue;
    }
    if (val !== undefined) {
      merged[key] = val;
    }
  }
  for (const key of BOT_CONFIG_KEYS) {
    if (pluginSettings[key] !== undefined) {
      merged[key] = pluginSettings[key];
    }
  }
  if (chCfg.disableNotification !== undefined) {
    merged.disableNotification = chCfg.disableNotification;
  }
  return merged;
}

let activeHandle = null;
let activeRunner = null;
let activeConfigUnsub = null;
let activeSettingsUnsub = null;

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildRemoteDeepLink(rawBaseUrl, event = {}) {
  const val = String(rawBaseUrl || '').trim();
  if (!val) return '';
  let parsed;
  try {
    parsed = new URL(val);
  } catch {
    return '';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return '';
  }
  parsed.username = '';
  parsed.password = '';
  parsed.search = '';
  parsed.hash = '';
  parsed.searchParams.set('enter', '1');
  const approvalId = typeof event?.meta?.approvalId === 'string' ? event.meta.approvalId.trim() : '';
  const sessionId = typeof event?.sessionId === 'string' ? event.sessionId.trim() : '';
  if (approvalId) parsed.searchParams.set('approvalId', approvalId);
  if (sessionId) parsed.searchParams.set('session', sessionId);
  return parsed.toString();
}

/**
 * Format a TaskNotificationEvent into a Telegram plain-text message.
 * Only includes event type, session title, and timestamp; excludes conversation body.
 */
function formatTelegramMessage(event = {}, options = {}) {
  const locale = options?.locale || 'zh-CN';
  const labels = getEventTypeLabels(locale);
  const type = String(event?.type || 'turn_completed').trim() || 'turn_completed';
  const typeLabel = labels[type] || type;
  const rawTitle = typeof event?.title === 'string' ? event.title.trim() : '';
  const sessionId = typeof event?.sessionId === 'string' ? event.sessionId.trim() : '';
  const title = rawTitle || (sessionId ? t('notify.sessionNamed', { id: sessionId.slice(0, 8) }, locale) : t('notify.sessionUnnamed', {}, locale));
  const timestamp = typeof event?.timestamp === 'string' && event.timestamp.trim()
    ? event.timestamp.trim()
    : new Date().toISOString();

  return [
    `[Agy-Daddy] ${typeLabel} (${type})`,
    t('notify.lineSession', { title }, locale),
    t('notify.lineTime', { timestamp }, locale)
  ].join('\n');
}

function validateTelegramConfig(rawConfig = {}, options = {}) {
  const locale = options?.locale || 'zh-CN';
  const botToken = String(rawConfig?.botToken ?? '').trim();
  const chatId = String(rawConfig?.chatId ?? '').trim();
  if (!botToken) {
    return { ok: false, error: t('err.missingBotToken', {}, locale) };
  }
  if (!BOT_TOKEN_RE.test(botToken)) {
    return { ok: false, error: t('err.invalidBotToken', {}, locale) };
  }
  if (!chatId) {
    return { ok: false, error: t('err.missingChatId', {}, locale) };
  }
  return {
    ok: true,
    botToken,
    chatId,
    disableNotification: rawConfig?.disableNotification === true
  };
}

/**
 * Send a TaskNotificationEvent through Telegram Bot API sendMessage.
 * Never embeds botToken into returned errors or logs.
 */
async function sendTelegramNotification(event, ctx = {}, options = {}) {
  const locale = typeof options.getLocale === 'function' ? options.getLocale() : (options.locale || 'zh-CN');
  const checked = validateTelegramConfig(ctx?.config || {}, { locale });
  if (!checked.ok) {
    return { ok: false, error: checked.error };
  }

  const botEnabled = ctx?.config?.botEnabled === true;
  const hasApprovalId = typeof event?.meta?.approvalId === 'string' && event.meta.approvalId.trim().length > 0;
  if (botEnabled && hasApprovalId) {
    return { ok: true, skipped: true, reason: 'handled_by_bot_runner' };
  }

  const fetchImpl = options.fetch || globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    return { ok: false, error: t('err.fetchUnavailable', {}, locale) };
  }

  const timeoutMs = Number.isFinite(Number(options.timeoutMs)) && Number(options.timeoutMs) > 0
    ? Number(options.timeoutMs)
    : DEFAULT_TIMEOUT_MS;
  const maxRetries = Number.isInteger(options.maxRetries) && options.maxRetries >= 0
    ? Math.min(3, options.maxRetries)
    : DEFAULT_MAX_RETRIES;
  const retryDelayMs = Number.isFinite(Number(options.retryDelayMs)) && options.retryDelayMs >= 0
    ? Number(options.retryDelayMs)
    : DEFAULT_RETRY_DELAY_MS;
  const sleepImpl = typeof options.sleepImpl === 'function' ? options.sleepImpl : defaultSleep;

  const client = createTelegramClient({
    botToken: checked.botToken,
    fetchImpl,
    sleepImpl,
    timeoutMs,
    maxRetries,
    retryDelayMs,
    locale
  });

  const deepLink = buildRemoteDeepLink(ctx?.config?.remoteBaseUrl, event);
  const res = await client.sendMessage({
    chatId: checked.chatId,
    text: formatTelegramMessage(event, { locale }),
    disableNotification: checked.disableNotification,
    ...(deepLink ? { replyMarkup: { inline_keyboard: [[{ text: t('notify.btnOpenRemote', {}, locale), url: deepLink }]] } } : {})
  });

  if (event?.type === 'waiting_approval' && ctx?.config?.botEnabled === true && activeRunner) {
    void activeRunner.notifyWaitingApproval(event);
  }

  return res.ok
    ? { ok: true, statusCode: res.statusCode || 200 }
    : { ok: false, statusCode: res.statusCode || 0, error: res.error };
}

function createTelegramChannelDefinition(options = {}) {
  const locale = typeof options.getLocale === 'function' ? options.getLocale() : (options.locale || 'zh-CN');
  const resolveConfig = typeof options.resolveConfig === 'function' ? options.resolveConfig : null;
  return {
    id: 'telegram',
    displayName: t('channel.displayName', {}, locale),
    description: t('channel.description', {}, locale),
    configSchema: buildTelegramChannelSchema(locale),
    send: (event, ctx) => {
      const effectiveConfig = resolveConfig ? resolveConfig(ctx?.config || {}) : (ctx?.config || {});
      return sendTelegramNotification(event, { ...ctx, config: effectiveConfig }, options);
    }
  };
}

/** @param {import('../../agy-daddy-host/sdk/index.d.ts').AgyHostApi} host */
async function activate(host, options = {}) {
  const getLocale = () => normalizeLang(host);
  if (!host?.notifications || typeof host.notifications.registerChannel !== 'function') {
    throw new Error(t('err.hostNotificationsUnavailable', {}, getLocale()));
  }

  await deactivate();

  const hasPluginSettingsApi = Boolean(host?.settings && typeof host.settings.get === 'function');
  let latestPluginSettings = hasPluginSettingsApi ? (host.settings.get() || {}) : null;
  let latestChannelSnap = null;
  let pluginAuthoritative = false;

  const readMigrationMarker = () => {
    if (!host?.storage || typeof host.storage.readJson !== 'function') return false;
    try {
      const res = host.storage.readJson(LEGACY_MIGRATION_STATE_FILE, {});
      const data = /** @type {Record<string, any>} */ (res?.data && typeof res.data === 'object' ? res.data : {});
      return Boolean(res?.ok && data.migratedLegacyConfig === true);
    } catch {
      return false;
    }
  };

  const writeMigrationMarker = () => {
    if (!host?.storage || typeof host.storage.writeJson !== 'function') return;
    try {
      const cur = typeof host.storage.readJson === 'function'
        ? (host.storage.readJson(LEGACY_MIGRATION_STATE_FILE, {})?.data || {})
        : {};
      host.storage.writeJson(LEGACY_MIGRATION_STATE_FILE, {
        ...(cur && typeof cur === 'object' ? cur : {}),
        migratedLegacyConfig: true
      });
    } catch {}
  };

  if (hasPluginSettingsApi && (hasBotConfig(latestPluginSettings) || readMigrationMarker())) {
    pluginAuthoritative = true;
  }

  const getEffectiveConfig = (overrideChannelConfig = null) => {
    const pluginCfg = hasPluginSettingsApi
      ? (host.settings.get() || latestPluginSettings || {})
      : latestPluginSettings;
    const chCfg = overrideChannelConfig && typeof overrideChannelConfig === 'object'
      ? overrideChannelConfig
      : (latestChannelSnap?.config && typeof latestChannelSnap.config === 'object' ? latestChannelSnap.config : {});
    return mergeTelegramConfig(pluginCfg, chCfg, { pluginAuthoritative });
  };

  const applyEffectiveRunnerConfig = async () => {
    if (!activeRunner) return;
    const merged = getEffectiveConfig();
    if (latestChannelSnap && typeof latestChannelSnap.enabled === 'boolean') {
      merged.enabled = latestChannelSnap.enabled;
    }
    await activeRunner.applyConfig(merged);
  };

  const fetchImpl = options.fetch || (host?.net?.fetch ? (url, init) => host.net.fetch(url, init) : globalThis.fetch);
  const channelDef = createTelegramChannelDefinition({
    ...options,
    getLocale,
    fetch: fetchImpl,
    resolveConfig: (channelCfg) => getEffectiveConfig(channelCfg)
  });

  activeHandle = await host.notifications.registerChannel(/** @type {any} */ (channelDef));
  activeRunner = createBotRunner({
    host,
    fetchImpl,
    sleepImpl: options.sleepImpl,
    pollTimeoutSec: options.pollTimeoutSec,
    streamThrottleMs: options.streamThrottleMs,
    mediaGroupDebounceMs: options.mediaGroupDebounceMs,
    backoffBaseMs: options.backoffBaseMs,
    turnMaxWaitMs: options.turnMaxWaitMs,
    skipStartupDrain: options.skipStartupDrain
  });

  if (typeof host.notifications.getChannelConfig === 'function') {
    try {
      latestChannelSnap = await host.notifications.getChannelConfig('telegram');
    } catch {}
  }

  const legacyChannelCfg = latestChannelSnap?.config && typeof latestChannelSnap.config === 'object'
    ? latestChannelSnap.config
    : {};

  if (
    hasPluginSettingsApi
    && !pluginAuthoritative
    && !hasBotConfig(latestPluginSettings)
    && hasBotConfig(legacyChannelCfg)
    && typeof host.settings.update === 'function'
  ) {
    const migrated = {};
    for (const key of MIGRATABLE_BOT_KEYS) {
      const val = legacyChannelCfg[key];
      if (val !== undefined && val !== '') {
        migrated[key] = val;
      }
    }
    if (Object.keys(migrated).length > 0) {
      try {
        const upd = await host.settings.update(migrated);
        latestPluginSettings = upd?.values && typeof upd.values === 'object'
          ? { ...upd.values }
          : { ...(latestPluginSettings || {}), ...migrated };
        pluginAuthoritative = true;
        writeMigrationMarker();
      } catch {}
    }
  }

  await applyEffectiveRunnerConfig();

  if (hasPluginSettingsApi && typeof host.settings.onChange === 'function') {
    try {
      const unsubSettings = host.settings.onChange((nextValues) => {
        if (nextValues && typeof nextValues === 'object') {
          latestPluginSettings = { ...nextValues };
        }
        pluginAuthoritative = true;
        writeMigrationMarker();
        void applyEffectiveRunnerConfig();
      });
      activeSettingsUnsub = typeof unsubSettings === 'function' ? unsubSettings : null;
    } catch {}
  }

  if (typeof host.notifications.onChannelConfigChange === 'function') {
    try {
      const unsub = await host.notifications.onChannelConfigChange('telegram', (snap) => {
        latestChannelSnap = snap;
        void applyEffectiveRunnerConfig();
      });
      activeConfigUnsub = typeof unsub === 'function' ? unsub : null;
    } catch {}
  }

  return activeHandle;
}

async function deactivate() {
  if (typeof activeSettingsUnsub === 'function') {
    try { activeSettingsUnsub(); } catch {}
    activeSettingsUnsub = null;
  }
  if (typeof activeConfigUnsub === 'function') {
    try { activeConfigUnsub(); } catch {}
    activeConfigUnsub = null;
  }
  if (activeRunner) {
    await activeRunner.stop();
    activeRunner = null;
  }
  if (activeHandle && typeof activeHandle.dispose === 'function') {
    await activeHandle.dispose();
  }
  activeHandle = null;
}

module.exports = {
  TELEGRAM_API_ORIGIN,
  TELEGRAM_CHANNEL_SCHEMA,
  buildTelegramChannelSchema,
  mergeTelegramConfig,
  EVENT_TYPE_LABELS,
  getEventTypeLabels,
  isRetryableStatus,
  formatTelegramMessage,
  validateTelegramConfig,
  redactToken,
  splitTelegramMessage,
  sendTelegramNotification,
  createTelegramChannelDefinition,
  createBotRunner,
  activate,
  deactivate,
  getActiveRunner: () => activeRunner
};
