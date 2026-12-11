// @ts-check
'use strict';

const { t } = require('./i18n');
const TELEGRAM_API_ORIGIN = 'https://api.telegram.org';
const DEFAULT_TIMEOUT_MS = 4000;
const DEFAULT_POLL_TIMEOUT_SEC = 25;
const DEFAULT_MAX_RETRIES = 1;
const DEFAULT_RETRY_DELAY_MS = 300;
const TELEGRAM_MAX_MESSAGE_LEN = 4096;
const BOT_TOKEN_RE = /^[a-zA-Z0-9:_-]{8,256}$/;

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
 * Split long text into chunks <= maxLen (4096), preferring paragraph/line boundaries
 * and keeping markdown code fences balanced across chunks.
 */
function splitTelegramMessage(text, maxLen = TELEGRAM_MAX_MESSAGE_LEN) {
  const input = String(text ?? '');
  if (!input) return [''];
  if (input.length <= maxLen) return [input];

  const chunks = [];
  let remaining = input;
  let openFence = '';

  while (remaining.length > 0) {
    const prefix = openFence ? `${openFence}\n` : '';
    const budget = Math.max(128, maxLen - prefix.length - 8); // reserve space for closing fence if needed
    if (remaining.length <= budget) {
      chunks.push(prefix + remaining);
      break;
    }

    let cut = remaining.lastIndexOf('\n\n', budget);
    if (cut < Math.floor(budget * 0.4)) {
      cut = remaining.lastIndexOf('\n', budget);
    }
    if (cut < Math.floor(budget * 0.4)) {
      cut = remaining.lastIndexOf(' ', budget);
    }
    if (cut <= 0) {
      cut = budget;
    }

    let slice = remaining.slice(0, cut);
    remaining = remaining.slice(cut).replace(/^\n+/, '');

    // Track ``` code fence state inside slice
    let nextOpenFence = openFence;
    const lines = slice.split('\n');
    for (const line of lines) {
      const m = line.match(/^\s*(```+|~~~+)(.*)$/);
      if (m) {
        if (nextOpenFence) {
          nextOpenFence = '';
        } else {
          nextOpenFence = m[1] + (m[2] ? m[2].trim() : '');
        }
      }
    }

    let chunk = prefix + slice;
    if (nextOpenFence) {
      const fenceClose = nextOpenFence.startsWith('~~~') ? '~~~' : '```';
      chunk += `\n${fenceClose}`;
    }
    chunks.push(chunk);
    openFence = nextOpenFence;
  }

  return chunks;
}

function combineSignals(signalA, signalB) {
  if (!signalA) return signalB || null;
  if (!signalB) return signalA;
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function') {
    return AbortSignal.any([signalA, signalB]);
  }
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  if (signalA.aborted || signalB.aborted) {
    ctrl.abort();
    return ctrl.signal;
  }
  signalA.addEventListener('abort', onAbort, { once: true });
  signalB.addEventListener('abort', onAbort, { once: true });
  return ctrl.signal;
}

/** @param {Record<string, any>} [opts] */
function createTelegramClient({
  botToken,
  fetchImpl = globalThis.fetch,
  sleepImpl = defaultSleep,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxRetries = DEFAULT_MAX_RETRIES,
  retryDelayMs = DEFAULT_RETRY_DELAY_MS,
  locale = 'zh-CN'
} = {}) {
  const token = String(botToken || '').trim();
  if (!BOT_TOKEN_RE.test(token)) {
    throw new Error(t('err.invalidTokenShort', {}, locale));
  }
  if (typeof fetchImpl !== 'function') {
    throw new Error(t('err.fetchUnavailable', {}, locale));
  }

  async function requestRaw(endpoint, init, opts = {}) {
    const reqTimeoutMs = Number.isFinite(Number(opts.timeoutMs)) && Number(opts.timeoutMs) > 0
      ? Number(opts.timeoutMs)
      : timeoutMs;
    const retries = Number.isInteger(opts.maxRetries) && opts.maxRetries >= 0
      ? Math.min(3, opts.maxRetries)
      : maxRetries;

    let lastResponse = null;
    let lastError = null;

    for (let attempt = 0; attempt <= retries; attempt++) {
      if (opts.signal?.aborted) {
        const abortErr = new Error('TELEGRAM_ABORTED');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      const timeoutCtrl = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = timeoutCtrl ? setTimeout(() => timeoutCtrl.abort(), reqTimeoutMs) : null;
      const signal = combineSignals(opts.signal, timeoutCtrl?.signal);

      try {
        const res = await fetchImpl(endpoint, {
          ...init,
          ...(signal ? { signal } : {})
        });
        if (timer) clearTimeout(timer);

        if (opts.binary) {
          if (res && res.ok) {
            return { ok: true, res };
          }
        } else if (res && res.ok) {
          const raw = typeof res.text === 'function' ? await res.text() : '';
          if (!raw) return { ok: true, statusCode: res.status || 200, result: null };
          try {
            const parsed = JSON.parse(raw);
            if (parsed && parsed.ok === false) {
              const desc = typeof parsed.description === 'string' && parsed.description.trim()
                ? redactToken(parsed.description.trim().slice(0, 200), token)
                : 'Telegram API returned ok=false';
              return {
                ok: false,
                statusCode: Number(parsed.error_code) || res.status || 400,
                error: `TELEGRAM_API_ERROR: ${desc}`,
                parameters: parsed.parameters || null
              };
            }
            return { ok: true, statusCode: res.status || 200, result: parsed?.result ?? parsed };
          } catch {
            return { ok: true, statusCode: res.status || 200, result: null };
          }
        }

        lastResponse = res;
        let retryAfterMs = 0;
        let parsedBody = null;
        if (res && typeof res.text === 'function') {
          try {
            const raw = await res.text();
            if (raw) {
              try {
                parsedBody = JSON.parse(raw);
              } catch {
                parsedBody = { description: raw };
              }
            }
          } catch {}
        }

        if (res?.status === 429 && Number(parsedBody?.parameters?.retry_after) > 0) {
          retryAfterMs = Math.min(10000, Number(parsedBody.parameters.retry_after) * 1000);
        }

        if (!res || !isRetryableStatus(res.status) || attempt === retries) {
          const status = res?.status || 0;
          const desc = typeof parsedBody?.description === 'string' && parsedBody.description.trim()
            ? redactToken(parsedBody.description.replace(/\s+/g, ' ').trim().slice(0, 200), token)
            : '';
          return {
            ok: false,
            statusCode: status,
            error: `TELEGRAM_HTTP_${status}${desc ? `: ${desc}` : ''}`,
            parameters: parsedBody?.parameters || null
          };
        }

        const waitMs = retryAfterMs || (retryDelayMs * (attempt + 1));
        if (waitMs > 0) await sleepImpl(waitMs);
      } catch (err) {
        if (timer) clearTimeout(timer);
        if (opts.signal?.aborted) {
          const abortErr = new Error('TELEGRAM_ABORTED');
          abortErr.name = 'AbortError';
          throw abortErr;
        }
        const isAbort = err?.name === 'AbortError';
        const rawCode = typeof err?.code === 'string' && err.code.trim()
          ? err.code.trim()
          : (typeof err?.cause?.code === 'string' && err.cause.code.trim() ? err.cause.code.trim() : '');
        const errCode = rawCode ? ` (${rawCode})` : '';
        const isNetPermDenied = String(err?.message || '').startsWith('NET_PERMISSION_DENIED');
        lastError = isAbort
          ? `TELEGRAM_TIMEOUT (${reqTimeoutMs}ms)`
          : (isNetPermDenied
              ? redactToken(err.message, token)
              : `TELEGRAM_NETWORK_ERROR${errCode}`);
        if (isNetPermDenied || attempt === retries) {
          return { ok: false, statusCode: 0, error: lastError };
        }
        const waitMs = retryDelayMs * (attempt + 1);
        if (waitMs > 0) await sleepImpl(waitMs);
      }
    }

    return {
      ok: false,
      statusCode: lastResponse?.status || 0,
      error: lastError || 'TELEGRAM_REQUEST_FAILED'
    };
  }

  async function call(method, body = {}, opts = {}) {
    const endpoint = `${TELEGRAM_API_ORIGIN}/bot${token}/${method}`;
    return requestRaw(
      endpoint,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify(body)
      },
      opts
    );
  }

  async function callMultipart(method, formData, opts = {}) {
    const endpoint = `${TELEGRAM_API_ORIGIN}/bot${token}/${method}`;
    return requestRaw(
      endpoint,
      {
        method: 'POST',
        body: formData
      },
      opts
    );
  }

  return {
    call,
    callMultipart,
    /** @param {Record<string, any>} [opts] */
    getUpdates({ offset, timeout = DEFAULT_POLL_TIMEOUT_SEC, limit = 50, allowedUpdates = ['message', 'callback_query'], signal } = {}) {
      const payload = {
        timeout,
        limit,
        allowed_updates: allowedUpdates,
        ...(Number.isInteger(offset) ? { offset } : {})
      };
      return call('getUpdates', payload, {
        signal,
        timeoutMs: Math.max(timeoutMs, (timeout + 10) * 1000),
        maxRetries: 0
      });
    },
    /** @param {Record<string, any>} [opts] */
    sendMessage({ chatId, text, disableNotification = false, replyToMessageId, replyMarkup, parseMode } = {}) {
      const payload = {
        chat_id: chatId,
        text: String(text ?? ''),
        ...(disableNotification ? { disable_notification: true } : {}),
        ...(replyToMessageId ? { reply_to_message_id: replyToMessageId } : {}),
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
        ...(parseMode ? { parse_mode: parseMode } : {})
      };
      return call('sendMessage', payload);
    },
    /** @param {Record<string, any>} [opts] */
    sendMessageDraft({ chatId, draftId, text } = {}) {
      return call(
        'sendMessageDraft',
        {
          chat_id: chatId,
          draft_id: draftId,
          text: String(text ?? '')
        },
        { maxRetries: 0 }
      );
    },
    /** @param {Record<string, any>} [opts] */
    editMessageText({ chatId, messageId, text, replyMarkup, parseMode } = {}) {
      return call('editMessageText', {
        chat_id: chatId,
        message_id: messageId,
        text: String(text ?? ''),
        ...(replyMarkup !== undefined ? { reply_markup: replyMarkup } : {}),
        ...(parseMode ? { parse_mode: parseMode } : {})
      });
    },
    /** @param {Record<string, any>} [opts] */
    sendChatAction({ chatId, action = 'typing' } = {}) {
      return call('sendChatAction', { chat_id: chatId, action }, { maxRetries: 0 });
    },
    /** @param {Record<string, any>} [opts] */
    answerCallbackQuery({ callbackQueryId, text, showAlert = false } = {}) {
      return call('answerCallbackQuery', {
        callback_query_id: callbackQueryId,
        ...(text ? { text } : {}),
        ...(showAlert ? { show_alert: true } : {})
      });
    },
    /** @param {Record<string, any>} [opts] */
    getFile({ fileId } = {}) {
      return call('getFile', { file_id: fileId });
    },
    /** @param {Record<string, any>} [opts] */
    async downloadFile({ filePath, maxBytes = 20 * 1024 * 1024, signal } = {}) {
      const cleanPath = String(filePath || '').replace(/^\/+/, '');
      if (!cleanPath || cleanPath.includes('..')) {
        return { ok: false, error: 'INVALID_FILE_PATH' };
      }
      const endpoint = `${TELEGRAM_API_ORIGIN}/file/bot${token}/${cleanPath}`;
      const resWrap = await requestRaw(endpoint, { method: 'GET' }, { binary: true, signal, timeoutMs: Math.max(timeoutMs, 30000) });
      if (!resWrap.ok) return resWrap;
      const res = resWrap.res;
      const contentLen = Number(res.headers?.get?.('content-length') || 0);
      if (contentLen > maxBytes) {
        return { ok: false, error: `FILE_TOO_LARGE: ${contentLen} > ${maxBytes}` };
      }
      const ab = await res.arrayBuffer();
      const buf = Buffer.from(ab);
      if (buf.length > maxBytes) {
        return { ok: false, error: `FILE_TOO_LARGE: ${buf.length} > ${maxBytes}` };
      }
      return { ok: true, buffer: buf };
    },
    /** @param {Record<string, any>} [opts] */
    sendPhoto({ chatId, fileBuffer, filename = 'image.png', mimeType = 'image/png', caption, disableNotification = false } = {}) {
      const form = new FormData();
      form.append('chat_id', String(chatId));
      form.append('photo', new Blob([fileBuffer], { type: mimeType }), filename);
      if (caption) form.append('caption', String(caption).slice(0, 1024));
      if (disableNotification) form.append('disable_notification', 'true');
      return callMultipart('sendPhoto', form, { timeoutMs: Math.max(timeoutMs, 30000) });
    },
    /** @param {Record<string, any>} [opts] */
    sendDocument({ chatId, fileBuffer, filename = 'file.bin', mimeType = 'application/octet-stream', caption, disableNotification = false } = {}) {
      const form = new FormData();
      form.append('chat_id', String(chatId));
      form.append('document', new Blob([fileBuffer], { type: mimeType }), filename);
      if (caption) form.append('caption', String(caption).slice(0, 1024));
      if (disableNotification) form.append('disable_notification', 'true');
      return callMultipart('sendDocument', form, { timeoutMs: Math.max(timeoutMs, 30000) });
    }
  };
}

module.exports = {
  TELEGRAM_API_ORIGIN,
  DEFAULT_TIMEOUT_MS,
  DEFAULT_POLL_TIMEOUT_SEC,
  TELEGRAM_MAX_MESSAGE_LEN,
  BOT_TOKEN_RE,
  isRetryableStatus,
  redactToken,
  splitTelegramMessage,
  createTelegramClient
};
