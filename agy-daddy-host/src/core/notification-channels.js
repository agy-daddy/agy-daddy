// @ts-check
'use strict';

const crypto = require('node:crypto');
const { NOTIFICATION_EVENT_TYPES } = require('../contracts/constants');

const NOTIFICATION_EVENT_LABELS = Object.freeze({
  turn_completed: '回合结束',
  waiting_approval: '等待审批',
  waiting_user_reply: '等待用户回复',
  error: '执行出错',
  test: '测试通知'
});

const SUBSCRIBABLE_EVENT_TYPES = Object.freeze(
  NOTIFICATION_EVENT_TYPES.filter((t) => t !== 'test')
);

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableStatus(status) {
  return status === 429 || (status >= 500 && status <= 599);
}

/**
 * 带超时与有限重试的 HTTP 请求辅助函数。
 * 仅对网络异常、超时、429 和 5xx 重试；普通 4xx 直接返回，不阻塞主流程。
 */
async function fetchWithTimeoutAndRetry(url, init = {}, opts = {}) {
  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new Error('fetch implementation unavailable');
  }
  const timeoutMs = Number.isFinite(Number(opts.timeoutMs)) && Number(opts.timeoutMs) > 0
    ? Number(opts.timeoutMs)
    : 8000;
  const maxRetries = Number.isInteger(opts.maxRetries) && opts.maxRetries >= 0
    ? Math.min(5, opts.maxRetries)
    : 2;
  const retryDelayMs = Number.isFinite(Number(opts.retryDelayMs)) && Number(opts.retryDelayMs) >= 0
    ? Number(opts.retryDelayMs)
    : 400;
  const sleepImpl = typeof opts.sleepImpl === 'function' ? opts.sleepImpl : defaultSleep;

  let lastError = null;
  let lastResponse = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const reqInit = {
        ...init,
        ...(controller ? { signal: controller.signal } : {})
      };
      const res = await fetchImpl(url, reqInit);
      if (timer) clearTimeout(timer);
      if (res && res.ok) {
        return res;
      }
      lastResponse = res;
      if (!res || !isRetryableStatus(res.status) || attempt === maxRetries) {
        return res;
      }
    } catch (err) {
      if (timer) clearTimeout(timer);
      lastError = err;
      if (attempt === maxRetries) {
        throw err;
      }
    }
    const waitMs = retryDelayMs * (attempt + 1);
    if (waitMs > 0) {
      await sleepImpl(waitMs);
    }
  }

  if (lastResponse) return lastResponse;
  throw lastError || new Error('Notification HTTP request failed');
}

function normalizeBaseUrl(rawUrl, fallback = '') {
  const val = String(rawUrl || fallback || '').trim();
  if (!val) return '';
  let parsed;
  try {
    parsed = new URL(val);
  } catch {
    throw new Error('INVALID_URL: 请输入合法的 http:// 或 https:// 地址');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('INVALID_URL: 仅支持 http:// 或 https:// 协议');
  }
  return val.replace(/\/+$/, '');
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

function formatNotificationText(event) {
  const typeLabel = NOTIFICATION_EVENT_LABELS[event.type] || event.type;
  const title = `Agy-Daddy · ${typeLabel}`;
  const parts = [];
  if (event.title) parts.push(`会话: ${event.title}`);
  if (event.summary) parts.push(event.summary);
  if (event.sessionId) parts.push(`ID: ${event.sessionId}`);
  const body = parts.join('\n') || typeLabel;
  return { title, body, typeLabel };
}

function escapeJsonStringContent(val) {
  return JSON.stringify(String(val ?? '')).slice(1, -1);
}

function renderWebhookBody(event, templateStr) {
  const typeLabel = NOTIFICATION_EVENT_LABELS[event.type] || event.type;
  const defaultPayload = {
    id: event.id,
    type: event.type,
    typeLabel,
    sessionId: event.sessionId,
    title: event.title,
    timestamp: event.timestamp,
    ...(event.summary ? { summary: event.summary } : {}),
    ...(event.meta && Object.keys(event.meta).length > 0 ? { meta: event.meta } : {})
  };

  const tpl = typeof templateStr === 'string' ? templateStr.trim() : '';
  if (!tpl) {
    return JSON.stringify(defaultPayload);
  }

  const vars = {
    id: event.id || '',
    type: event.type || '',
    typeLabel,
    sessionId: event.sessionId || '',
    title: event.title || '',
    timestamp: event.timestamp || '',
    summary: event.summary || ''
  };

  const rendered = tpl.replace(/\{\{\s*(id|type|typeLabel|sessionId|title|timestamp|summary)\s*\}\}/g, (_, key) => {
    return escapeJsonStringContent(vars[key]);
  });

  // 验证最终模板是否为合法 JSON，确保通用 Webhook 始终发送规范 JSON POST
  JSON.parse(rendered);
  return rendered;
}

const RESERVED_WEBHOOK_HEADERS = new Set(['content-type', 'x-agy-signature']);

function parseWebhookHeaders(rawHeaders) {
  if (!rawHeaders) return {};
  if (typeof rawHeaders === 'object' && !Array.isArray(rawHeaders)) {
    const out = {};
    for (const [k, v] of Object.entries(rawHeaders)) {
      const normalizedKey = String(k || '').trim().toLowerCase();
      if (normalizedKey && !/[\r\n:]/.test(normalizedKey) && v !== undefined && v !== null && String(v) !== '') {
        out[normalizedKey] = String(v);
      }
    }
    return out;
  }
  const str = String(rawHeaders || '').trim();
  if (!str) return {};
  const parsed = JSON.parse(str);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('INVALID_HEADERS: 自定义 Headers 必须是 JSON 对象');
  }
  const out = {};
  for (const [k, v] of Object.entries(parsed)) {
    const normalizedKey = String(k || '').trim().toLowerCase();
    if (normalizedKey && !/[\r\n:]/.test(normalizedKey) && v !== undefined && v !== null && String(v) !== '') {
      out[normalizedKey] = String(v);
    }
  }
  return out;
}

async function readSafeErrorSnippet(res) {
  if (!res || typeof res.text !== 'function') return '';
  try {
    const txt = await res.text();
    return String(txt || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  } catch {
    return '';
  }
}

function createBuiltInNotificationChannels(options = {}) {
  const fetchOpts = {
    fetchImpl: options.fetch || options.fetchImpl,
    timeoutMs: options.timeoutMs,
    maxRetries: options.maxRetries,
    retryDelayMs: options.retryDelayMs,
    sleepImpl: options.sleepImpl
  };

  const barkChannel = {
    id: 'bark',
    displayName: 'Bark',
    description: '通过 Bark 服务端推送到 iOS / macOS 设备（Key 以请求体传递，不写入 URL）。',
    builtIn: true,
    configSchema: {
      fields: [
        {
          key: 'serverUrl',
          type: 'string',
          label: '服务端地址',
          default: 'https://api.day.app',
          placeholder: 'https://api.day.app'
        },
        {
          key: 'deviceKey',
          type: 'string',
          label: 'Device Key',
          secret: true,
          required: true,
          placeholder: '输入 Bark Device Key'
        },
        {
          key: 'group',
          type: 'string',
          label: '分组名称',
          default: 'Agy-Daddy',
          placeholder: 'Agy-Daddy'
        },
        {
          key: 'sound',
          type: 'string',
          label: '提示音（可选）',
          default: '',
          placeholder: '例如 bell'
        }
      ]
    },
    async send(event, { config }) {
      const serverUrl = normalizeBaseUrl(config.serverUrl, 'https://api.day.app');
      const deviceKey = String(config.deviceKey || '').trim();
      if (!deviceKey) {
        return { ok: false, error: 'MISSING_CONFIG: 请配置 Bark Device Key' };
      }
      const { title, body } = formatNotificationText(event);
      const payload = {
        device_key: deviceKey,
        title,
        body,
        group: String(config.group || 'Agy-Daddy').trim() || 'Agy-Daddy'
      };
      if (config.sound && String(config.sound).trim()) {
        payload.sound = String(config.sound).trim();
      }
      const endpoint = `${serverUrl}/push`;
      const res = await fetchWithTimeoutAndRetry(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify(payload)
      }, fetchOpts);
      if (!res || !res.ok) {
        const snippet = await readSafeErrorSnippet(res);
        return {
          ok: false,
          statusCode: res?.status || 0,
          error: `HTTP_${res?.status || 0}${snippet ? `: ${snippet}` : ''}`
        };
      }
      return { ok: true, statusCode: res.status };
    }
  };

  const gotifyChannel = {
    id: 'gotify',
    displayName: 'Gotify',
    description: '通过自托管 Gotify 服务推送任务提醒（Token 通过 X-Gotify-Key 请求头传递）。',
    builtIn: true,
    configSchema: {
      fields: [
        {
          key: 'serverUrl',
          type: 'string',
          label: '服务地址',
          required: true,
          placeholder: 'https://gotify.example.com'
        },
        {
          key: 'appToken',
          type: 'string',
          label: 'App Token',
          secret: true,
          required: true,
          placeholder: '输入 Gotify App Token'
        },
        {
          key: 'priority',
          type: 'number',
          label: '消息优先级 (0-10)',
          default: 5,
          min: 0,
          max: 10
        },
        {
          key: 'remoteBaseUrl',
          type: 'string',
          label: '远程 PWA 地址（可选）',
          placeholder: 'https://remote.example.com',
          description: '配置后在推送消息中附带直达手机端会话/审批链接（不含任何令牌）'
        }
      ]
    },
    async send(event, { config }) {
      const serverUrl = normalizeBaseUrl(config.serverUrl);
      if (!serverUrl) {
        return { ok: false, error: 'MISSING_CONFIG: 请配置 Gotify 服务地址' };
      }
      const appToken = String(config.appToken || '').trim();
      if (!appToken) {
        return { ok: false, error: 'MISSING_CONFIG: 请配置 Gotify App Token' };
      }
      const { title, body } = formatNotificationText(event);
      const deepLink = buildRemoteDeepLink(config.remoteBaseUrl, event);
      const messageText = deepLink ? `${body}\n直达: ${deepLink}` : body;
      const rawPriority = Number(config.priority);
      const priority = Number.isFinite(rawPriority) ? Math.max(0, Math.min(10, Math.round(rawPriority))) : 5;
      const payload = {
        title,
        message: messageText,
        priority,
        extras: {
          ...(deepLink ? { 'client::notification': { click: { url: deepLink } } } : {}),
          'agy-daddy': {
            id: event.id,
            type: event.type,
            sessionId: event.sessionId,
            timestamp: event.timestamp,
            ...(event?.meta?.approvalId ? { approvalId: event.meta.approvalId } : {}),
            ...(deepLink ? { deepLink } : {})
          }
        }
      };
      const endpoint = `${serverUrl}/message`;
      const res = await fetchWithTimeoutAndRetry(endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'x-gotify-key': appToken
        },
        body: JSON.stringify(payload)
      }, fetchOpts);
      if (!res || !res.ok) {
        const snippet = await readSafeErrorSnippet(res);
        return {
          ok: false,
          statusCode: res?.status || 0,
          error: `HTTP_${res?.status || 0}${snippet ? `: ${snippet}` : ''}`
        };
      }
      return { ok: true, statusCode: res.status };
    }
  };

  const webhookChannel = {
    id: 'webhook',
    displayName: 'Webhook',
    description: '通用 JSON POST Webhook，支持自定义 Header、JSON 模板与 HMAC-SHA256 签名。',
    builtIn: true,
    configSchema: {
      fields: [
        {
          key: 'url',
          type: 'string',
          label: 'Webhook URL',
          required: true,
          placeholder: 'https://example.com/webhook'
        },
        {
          key: 'secret',
          type: 'string',
          label: '签名密钥（可选）',
          secret: true,
          placeholder: '用于计算 X-Agy-Signature (sha256=...)'
        },
        {
          key: 'headers',
          type: 'textarea',
          label: '自定义 Headers（JSON，可选）',
          secret: true,
          placeholder: '{"Authorization": "Bearer ..."}'
        },
        {
          key: 'template',
          type: 'textarea',
          label: 'JSON 载荷模板（可选）',
          placeholder: '{"event":"{{type}}","title":"{{title}}","summary":"{{summary}}"}'
        }
      ]
    },
    async send(event, { config }) {
      const targetUrl = normalizeBaseUrl(config.url);
      if (!targetUrl) {
        return { ok: false, error: 'MISSING_CONFIG: 请配置 Webhook URL' };
      }
      let customHeaders = {};
      try {
        customHeaders = parseWebhookHeaders(config.headers);
      } catch (err) {
        return { ok: false, error: err?.message || 'INVALID_HEADERS' };
      }
      let bodyText;
      try {
        bodyText = renderWebhookBody(event, config.template);
      } catch (err) {
        return { ok: false, error: `INVALID_TEMPLATE: ${err?.message || '模板渲染后不是合法 JSON'}` };
      }

      const headers = {};
      for (const [k, v] of Object.entries(customHeaders)) {
        const lowerKey = String(k || '').trim().toLowerCase();
        if (!lowerKey || RESERVED_WEBHOOK_HEADERS.has(lowerKey)) continue;
        headers[lowerKey] = v;
      }
      headers['content-type'] = 'application/json; charset=utf-8';
      const secret = typeof config.secret === 'string' ? config.secret.trim() : '';
      if (secret) {
        const sig = crypto.createHmac('sha256', secret).update(bodyText, 'utf8').digest('hex');
        headers['x-agy-signature'] = `sha256=${sig}`;
      }

      const res = await fetchWithTimeoutAndRetry(targetUrl, {
        method: 'POST',
        headers,
        body: bodyText
      }, fetchOpts);
      if (!res || !res.ok) {
        const snippet = await readSafeErrorSnippet(res);
        return {
          ok: false,
          statusCode: res?.status || 0,
          error: `HTTP_${res?.status || 0}${snippet ? `: ${snippet}` : ''}`
        };
      }
      return { ok: true, statusCode: res.status };
    }
  };

  return [barkChannel, gotifyChannel, webhookChannel];
}

module.exports = {
  NOTIFICATION_EVENT_LABELS,
  SUBSCRIBABLE_EVENT_TYPES,
  fetchWithTimeoutAndRetry,
  formatNotificationText,
  renderWebhookBody,
  parseWebhookHeaders,
  createBuiltInNotificationChannels
};
