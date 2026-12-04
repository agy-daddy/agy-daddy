'use strict';

const TELEGRAM_API_ORIGIN = 'https://api.telegram.org';
const DEFAULT_TIMEOUT_MS = 4000;
const DEFAULT_MAX_RETRIES = 1;
const DEFAULT_RETRY_DELAY_MS = 300;
const BOT_TOKEN_RE = /^[a-zA-Z0-9:_-]{8,256}$/;

const EVENT_TYPE_LABELS = Object.freeze({
  turn_completed: '回合结束',
  waiting_approval: '等待审批',
  waiting_user_reply: '等待用户回复',
  error: '执行出错',
  test: '测试通知'
});

const TELEGRAM_CHANNEL_SCHEMA = Object.freeze({
  fields: [
    {
      key: 'botToken',
      type: 'string',
      label: 'Bot Token',
      secret: true,
      required: true,
      placeholder: '123456789:ABCdefGHIjklMNOpqrSTUvwxYZ',
      description: '从 @BotFather 获取的 Telegram Bot Token；仅在请求 api.telegram.org/bot<token>/sendMessage 时使用，保存在宿主隔离凭证文件中。'
    },
    {
      key: 'chatId',
      type: 'string',
      label: 'Chat ID',
      required: true,
      placeholder: '例如 123456789 或 -1001234567890',
      description: '接收通知的私聊、群组或频道 Chat ID；插件仅向该目标发送事件类型、会话标题与时间（不含对话正文）。'
    },
    {
      key: 'disableNotification',
      type: 'boolean',
      label: '静默推送（无提示音）',
      default: false,
      description: '开启后调用 Telegram sendMessage 时附带 disable_notification: true，消息静默送达。'
    }
  ]
});

let activeHandle = null;

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableStatus(status) {
  return status === 429 || (status >= 500 && status <= 599);
}

function redactToken(text, botToken) {
  let out = String(text ?? '');
  if (!out) return '';
  if (botToken) {
    out = out.split(botToken).join('<REDACTED>');
  }
  out = out.replace(/\bbot[0-9A-Za-z:_-]{8,}/g, 'bot<REDACTED>');
  return out;
}

/**
 * Format a TaskNotificationEvent into a Telegram plain-text message.
 * Only includes event type, session title, and timestamp; excludes conversation body.
 */
function formatTelegramMessage(event = {}) {
  const type = String(event?.type || 'turn_completed').trim() || 'turn_completed';
  const typeLabel = EVENT_TYPE_LABELS[type] || type;
  const rawTitle = typeof event?.title === 'string' ? event.title.trim() : '';
  const sessionId = typeof event?.sessionId === 'string' ? event.sessionId.trim() : '';
  const title = rawTitle || (sessionId ? `会话 ${sessionId.slice(0, 8)}` : '未命名会话');
  const timestamp = typeof event?.timestamp === 'string' && event.timestamp.trim()
    ? event.timestamp.trim()
    : new Date().toISOString();

  return [
    `[Agy-Daddy] ${typeLabel} (${type})`,
    `会话: ${title}`,
    `时间: ${timestamp}`
  ].join('\n');
}

function validateTelegramConfig(rawConfig = {}) {
  const botToken = String(rawConfig?.botToken ?? '').trim();
  const chatId = String(rawConfig?.chatId ?? '').trim();
  if (!botToken) {
    return { ok: false, error: 'MISSING_CONFIG: 请配置 Telegram Bot Token' };
  }
  if (!BOT_TOKEN_RE.test(botToken)) {
    return { ok: false, error: 'INVALID_CONFIG: Bot Token 格式非法（仅允许字母、数字、冒号、下划线与连字符）' };
  }
  if (!chatId) {
    return { ok: false, error: 'MISSING_CONFIG: 请配置 Telegram Chat ID' };
  }
  return {
    ok: true,
    botToken,
    chatId,
    disableNotification: rawConfig?.disableNotification === true
  };
}

async function readTelegramErrorDescription(res, botToken) {
  if (!res || typeof res.text !== 'function') return '';
  try {
    const raw = await res.text();
    if (!raw) return '';
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.description === 'string' && parsed.description.trim()) {
        return redactToken(parsed.description.trim().slice(0, 200), botToken);
      }
    } catch {}
    return redactToken(String(raw).replace(/\s+/g, ' ').trim().slice(0, 200), botToken);
  } catch {
    return '';
  }
}

async function parseTelegramSuccessResponse(res, botToken) {
  if (!res || typeof res.text !== 'function') {
    return { ok: true, statusCode: res?.status || 200 };
  }
  try {
    const raw = await res.text();
    if (!raw) return { ok: true, statusCode: res.status };
    const parsed = JSON.parse(raw);
    if (parsed && parsed.ok === false) {
      const desc = typeof parsed.description === 'string' && parsed.description.trim()
        ? redactToken(parsed.description.trim().slice(0, 200), botToken)
        : 'Telegram API returned ok=false';
      return {
        ok: false,
        statusCode: Number(parsed.error_code) || res.status || 400,
        error: `TELEGRAM_API_ERROR: ${desc}`
      };
    }
    return { ok: true, statusCode: res.status };
  } catch {
    return { ok: true, statusCode: res.status };
  }
}

/**
 * Send a TaskNotificationEvent through Telegram Bot API sendMessage.
 * Never embeds botToken into returned errors or logs.
 */
async function sendTelegramNotification(event, ctx = {}, options = {}) {
  const checked = validateTelegramConfig(ctx?.config || {});
  if (!checked.ok) {
    return { ok: false, error: checked.error };
  }

  const fetchImpl = options.fetch || globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    return { ok: false, error: 'FETCH_UNAVAILABLE: 当前运行时缺少 fetch 实现' };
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

  const { botToken, chatId, disableNotification } = checked;
  const endpoint = `${TELEGRAM_API_ORIGIN}/bot${botToken}/sendMessage`;
  const payload = {
    chat_id: chatId,
    text: formatTelegramMessage(event),
    ...(disableNotification ? { disable_notification: true } : {})
  };

  let lastResponse = null;
  let lastFailureError = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify(payload),
        ...(controller ? { signal: controller.signal } : {})
      });
      if (timer) clearTimeout(timer);

      if (res && res.ok) {
        return await parseTelegramSuccessResponse(res, botToken);
      }

      lastResponse = res;
      if (!res || !isRetryableStatus(res.status) || attempt === maxRetries) {
        const snippet = await readTelegramErrorDescription(res, botToken);
        const status = res?.status || 0;
        return {
          ok: false,
          statusCode: status,
          error: `TELEGRAM_HTTP_${status}${snippet ? `: ${snippet}` : ''}`
        };
      }
    } catch (err) {
      if (timer) clearTimeout(timer);
      const isAbort = err?.name === 'AbortError';
      const rawCode = typeof err?.code === 'string' && err.code.trim()
        ? err.code.trim()
        : (typeof err?.cause?.code === 'string' && err.cause.code.trim() ? err.cause.code.trim() : '');
      const errCode = rawCode ? ` (${rawCode})` : '';
      const isNetPermDenied = String(err?.message || '').startsWith('NET_PERMISSION_DENIED');
      lastFailureError = isAbort
        ? `TELEGRAM_TIMEOUT (${timeoutMs}ms)`
        : (isNetPermDenied
            ? redactToken(err.message, botToken)
            : `TELEGRAM_NETWORK_ERROR${errCode}`);
      if (isNetPermDenied || attempt === maxRetries) {
        return { ok: false, statusCode: 0, error: lastFailureError };
      }
    }

    const waitMs = retryDelayMs * (attempt + 1);
    if (waitMs > 0) {
      await sleepImpl(waitMs);
    }
  }

  if (lastResponse) {
    const snippet = await readTelegramErrorDescription(lastResponse, botToken);
    return {
      ok: false,
      statusCode: lastResponse.status || 0,
      error: `TELEGRAM_HTTP_${lastResponse.status || 0}${snippet ? `: ${snippet}` : ''}`
    };
  }

  return { ok: false, statusCode: 0, error: lastFailureError || 'TELEGRAM_REQUEST_FAILED' };
}

function createTelegramChannelDefinition(options = {}) {
  return {
    id: 'telegram',
    displayName: 'Telegram Bot',
    description: '通过 Telegram Bot API (api.telegram.org) 推送任务状态通知，仅含事件类型、会话标题与时间，不含对话正文。',
    configSchema: TELEGRAM_CHANNEL_SCHEMA,
    send: (event, ctx) => sendTelegramNotification(event, ctx, options)
  };
}

async function activate(host, options = {}) {
  if (!host?.notifications || typeof host.notifications.registerChannel !== 'function') {
    throw new Error('HOST_NOTIFICATIONS_UNAVAILABLE: 宿主未提供 host.notifications.registerChannel 接口');
  }

  if (activeHandle && typeof activeHandle.dispose === 'function') {
    await activeHandle.dispose();
    activeHandle = null;
  }

  const fetchImpl = options.fetch || (host?.net?.fetch ? (url, init) => host.net.fetch(url, init) : globalThis.fetch);
  const channelDef = createTelegramChannelDefinition({
    ...options,
    fetch: fetchImpl
  });

  activeHandle = await host.notifications.registerChannel(channelDef);
  return activeHandle;
}

async function deactivate() {
  if (activeHandle && typeof activeHandle.dispose === 'function') {
    await activeHandle.dispose();
  }
  activeHandle = null;
}

module.exports = {
  TELEGRAM_API_ORIGIN,
  TELEGRAM_CHANNEL_SCHEMA,
  EVENT_TYPE_LABELS,
  formatTelegramMessage,
  validateTelegramConfig,
  redactToken,
  sendTelegramNotification,
  createTelegramChannelDefinition,
  activate,
  deactivate
};
