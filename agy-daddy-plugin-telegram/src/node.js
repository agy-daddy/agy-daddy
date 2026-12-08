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

const DEFAULT_MAX_RETRIES = 1;
const DEFAULT_RETRY_DELAY_MS = 300;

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
      writeOnly: true,
      required: true,
      placeholder: '123456789:ABCdefGHIjklMNOpqrSTUvwxYZ',
      description: '从 @BotFather 获取的 Telegram Bot Token；仅用于向 api.telegram.org 通信，保存在本机隔离凭据存储（0o600）中。'
    },
    {
      key: 'chatId',
      type: 'string',
      label: 'Chat ID',
      required: true,
      placeholder: '例如 123456789 或 -1001234567890',
      description: '接收单向任务通知的私聊、群组或频道 Chat ID（未开启双向 Bot 时仅发送事件类型、会话标题与时间，不含对话正文）。'
    },
    {
      key: 'disableNotification',
      type: 'boolean',
      label: '静默推送（无提示音）',
      default: false,
      description: '开启后发送静音通知，Telegram 客户端不响铃或震动。'
    },
    {
      key: 'botEnabled',
      type: 'boolean',
      label: '开启双向 Telegram Bot 对话（Opt-in）',
      default: false,
      description: '隐私告知：默认关闭。开启后将通过 api.telegram.org 长轮询接收指令，对话正文、图片/文件及脱敏后的工具/写门禁审批摘要将经由 https://api.telegram.org 传输，并需在插件权限中确认 rpc:write 与 approvals:respond。'
    },
    {
      key: 'allowedChatId',
      type: 'string',
      label: '双向对话白名单 Chat ID',
      placeholder: '留空则复用上方 Chat ID 或使用首次私聊 /start 配对',
      description: '仅允许该 Chat ID 与本地会话双向交互；非白名单聊天消息与审批回调一律忽略。'
    },
    {
      key: 'allowedUserId',
      type: 'string',
      label: '双向对话白名单 User ID',
      placeholder: '可选，Telegram 发送者数字 User ID',
      description: '进一步锁定允许执行命令与审批的 Telegram 用户 ID。'
    },
    {
      key: 'allowPairing',
      type: 'boolean',
      label: '允许首次私聊 /start 配对',
      default: true,
      description: '未配置白名单时，允许首个私聊发送 /start 的用户完成单用户配对绑定。'
    },
    {
      key: 'streamingEnabled',
      type: 'boolean',
      label: '流式回显回复',
      default: true,
      description: '优先使用 sendMessageDraft 流式预览，不支持时自动降级为编辑消息原地更新。'
    },
    {
      key: 'outboundFileAttachEnabled',
      type: 'boolean',
      label: '允许文件与图片双向回传',
      default: true,
      description: '支持入站图片/文件转发，以及通过 [[telegram-attach: <路径>]] 或 /get 回传白名单目录内的文件。'
    },
    {
      key: 'allowedOutboxDirs',
      type: 'string',
      label: '允许出站读取的工作区目录',
      placeholder: '例如 /Users/name/projects/my-app（多个用逗号分隔）',
      description: '限制 /get 与附件标记可读取的目录范围；系统敏感目录（.ssh/.aws/.env 等）与符号链接逃逸始终被拦截。'
    },
    {
      key: 'maxInboundFileMb',
      type: 'number',
      label: '入站文件大小上限（MB）',
      default: 10,
      min: 1,
      max: 20,
      description: '限制从 Telegram 下载到本地插件数据目录的单文件最大体积（Telegram Bot API 上限 20MB）。'
    }
  ]
});

let activeHandle = null;
let activeRunner = null;
let activeConfigUnsub = null;

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
    return { ok: false, error: 'MISSING_CONFIG: 请填写 Telegram Bot Token' };
  }
  if (!BOT_TOKEN_RE.test(botToken)) {
    return { ok: false, error: 'INVALID_CONFIG: Bot Token 格式无效（请从 @BotFather 复制完整 Token）' };
  }
  if (!chatId) {
    return { ok: false, error: 'MISSING_CONFIG: 请填写 Telegram Chat ID' };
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
  const checked = validateTelegramConfig(ctx?.config || {});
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

  const client = createTelegramClient({
    botToken: checked.botToken,
    fetchImpl,
    sleepImpl,
    timeoutMs,
    maxRetries,
    retryDelayMs
  });

  const res = await client.sendMessage({
    chatId: checked.chatId,
    text: formatTelegramMessage(event),
    disableNotification: checked.disableNotification
  });

  if (event?.type === 'waiting_approval' && ctx?.config?.botEnabled === true && activeRunner) {
    void activeRunner.notifyWaitingApproval(event);
  }

  return res.ok
    ? { ok: true, statusCode: res.statusCode || 200 }
    : { ok: false, statusCode: res.statusCode || 0, error: res.error };
}

function createTelegramChannelDefinition(options = {}) {
  return {
    id: 'telegram',
    displayName: 'Telegram Bot',
    description: '推送任务状态通知，并支持可选（默认关闭）的双向 Telegram Bot 对话、媒体收发与工具审批。',
    configSchema: TELEGRAM_CHANNEL_SCHEMA,
    send: (event, ctx) => sendTelegramNotification(event, ctx, options)
  };
}

async function activate(host, options = {}) {
  if (!host?.notifications || typeof host.notifications.registerChannel !== 'function') {
    throw new Error('HOST_NOTIFICATIONS_UNAVAILABLE: 宿主未提供 host.notifications.registerChannel 接口');
  }

  await deactivate();

  const fetchImpl = options.fetch || (host?.net?.fetch ? (url, init) => host.net.fetch(url, init) : globalThis.fetch);
  const channelDef = createTelegramChannelDefinition({
    ...options,
    fetch: fetchImpl
  });

  activeHandle = await host.notifications.registerChannel(channelDef);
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
      const snap = await host.notifications.getChannelConfig('telegram');
      await activeRunner.applyConfig(snap);
    } catch {}
  }

  if (typeof host.notifications.onChannelConfigChange === 'function') {
    try {
      const unsub = await host.notifications.onChannelConfigChange('telegram', (snap) => {
        if (activeRunner) {
          void activeRunner.applyConfig(snap);
        }
      });
      activeConfigUnsub = typeof unsub === 'function' ? unsub : null;
    } catch {}
  }

  return activeHandle;
}

async function deactivate() {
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
  EVENT_TYPE_LABELS,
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
