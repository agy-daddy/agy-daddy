// @ts-check
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  createTelegramClient,
  splitTelegramMessage,
  redactToken
} = require('./telegram-api');
const {
  DEFAULT_MAX_OUTBOX_BYTES,
  DEFAULT_MAX_INBOUND_BYTES,
  IMAGE_EXT_MIME,
  sanitizeFilename,
  resolveSafeOutboxFile,
  parseOutboxRoots,
  isAuthorizedSender
} = require('./security');
const {
  formatRpcError,
  extractAssistantTextFromSteps,
  findPendingApproval,
  createRpcBridge
} = require('./rpc-bridge');
const { createApprovalManager } = require('./approval-handler');
const { t, normalizeLang } = require('./i18n');

const STATE_FILE_NAME = 'telegram-bot-state.json';
const ATTACH_TAG_RE = /\[\[telegram-attach:\s*([^\]]+?)\s*\]\]/gi;
const MAX_ATTACH_PER_TURN = 10;

function sleepWithSignal(ms, signal) {
  if (ms <= 0) return Promise.resolve();
  return /** @type {Promise<void>} */ (new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  }));
}

function parseAttachTags(text) {
  const paths = [];
  const cleaned = String(text || '').replace(ATTACH_TAG_RE, (_m, rawPath) => {
    const p = String(rawPath || '').trim();
    if (p && paths.length < MAX_ATTACH_PER_TURN) {
      paths.push(p);
    }
    return '';
  });
  return {
    cleanedText: cleaned.replace(/\n{3,}/g, '\n\n').trim(),
    attachPaths: paths
  };
}

/** @param {Record<string, any>} [opts] */
function createBotRunner({
  host,
  fetchImpl,
  sleepImpl,
  pollTimeoutSec = 25,
  streamThrottleMs = 750,
  mediaGroupDebounceMs = 350,
  backoffBaseMs = 1000,
  turnMaxWaitMs = 10 * 60 * 1000,
  skipStartupDrain = false,
  onLog = null
} = {}) {
  let running = false;
  let pollController = null;
  let pollPromise = null;
  let currentConfig = {};
  let client = null;
  let draftSupported = true;
  let draftSeq = 1;

  let activeTurn = null;
  const followUpQueue = [];
  let drainingQueue = false;

  const eventUnsubs = [];
  const mediaGroupBuffers = new Map(); // mediaGroupId -> { timer, messages }

  /** @type {() => string} */
  const getLocale = () => normalizeLang(host);
  const rpcBridge = createRpcBridge(host?.rpc, { getLocale: /** @type {() => 'zh-CN'} */ (getLocale) });

  function log(level, msg) {
    if (typeof onLog === 'function') {
      try {
        onLog(level, redactToken(msg, currentConfig?.botToken));
      } catch {}
    }
  }

  function readState() {
    if (host?.storage && typeof host.storage.readJson === 'function') {
      const res = host.storage.readJson(STATE_FILE_NAME, {});
      if (res && res.ok && res.data && typeof res.data === 'object') {
        return {
          pairedChatId: res.data.pairedChatId || '',
          pairedUserId: res.data.pairedUserId || '',
          boundSessionId: res.data.boundSessionId || '',
          lastUpdateOffset: Number.isInteger(res.data.lastUpdateOffset) ? res.data.lastUpdateOffset : 0
        };
      }
    }
    return { pairedChatId: '', pairedUserId: '', boundSessionId: '', lastUpdateOffset: 0 };
  }

  let memState = readState();

  function saveState(patch = {}) {
    memState = { ...memState, ...patch };
    if (host?.storage && typeof host.storage.writeJson === 'function') {
      host.storage.writeJson(STATE_FILE_NAME, memState);
    }
    return memState;
  }

  function getPluginDataDir() {
    return typeof host?.storage?.dir === 'string' && host.storage.dir.trim()
      ? host.storage.dir.trim()
      : '';
  }

  function getAllowedOutboxRoots() {
    const dataDir = getPluginDataDir();
    const fallbacks = dataDir ? [dataDir] : [];
    return parseOutboxRoots(currentConfig?.allowedOutboxDirs, fallbacks);
  }

  async function sendSafeText(chatId, text, opts = {}) {
    if (!client) return null;
    const chunks = splitTelegramMessage(text);
    let lastRes = null;
    for (let i = 0; i < chunks.length; i++) {
      lastRes = await client.sendMessage({
        chatId,
        text: chunks[i],
        disableNotification: currentConfig?.disableNotification === true,
        ...(i === 0 && opts.replyToMessageId ? { replyToMessageId: opts.replyToMessageId } : {}),
        ...(i === chunks.length - 1 && opts.replyMarkup ? { replyMarkup: opts.replyMarkup } : {})
      });
    }
    return lastRes;
  }

  async function sendOutboundFile(chatId, rawPath, replyToMessageId) {
    const dataDir = getPluginDataDir();
    const resolved = resolveSafeOutboxFile(rawPath, {
      allowedRoots: getAllowedOutboxRoots(),
      allowAnyDir: currentConfig?.allowAnyOutboxDir === true,
      forbiddenPaths: dataDir ? [path.join(dataDir, 'settings.json'), path.join(dataDir, STATE_FILE_NAME)] : [],
      maxBytes: DEFAULT_MAX_OUTBOX_BYTES,
      locale: getLocale()
    });
    if (!resolved.ok) {
      return { ok: false, error: resolved.error, errorCode: resolved.errorCode };
    }
    const buf = fs.readFileSync(resolved.realPath);
    if (resolved.isImage) {
      const res = await client.sendPhoto({
        chatId,
        fileBuffer: buf,
        filename: resolved.filename,
        mimeType: resolved.mimeType,
        disableNotification: currentConfig?.disableNotification === true
      });
      return res;
    }
    const res = await client.sendDocument({
      chatId,
      fileBuffer: buf,
      filename: resolved.filename,
      mimeType: resolved.mimeType,
      disableNotification: currentConfig?.disableNotification === true
    });
    if (!res.ok && replyToMessageId) {
      return res;
    }
    return res;
  }

  function getTargetChatId() {
    return String(
      currentConfig?.allowedChatId || currentConfig?.chatId || memState.pairedChatId || ''
    ).trim();
  }

  const approvalManager = createApprovalManager({
    host,
    getClient: () => client,
    getConfig: () => currentConfig,
    getTargetChatId,
    sendSafeText: (chatId, text, opts) => sendSafeText(chatId, text, opts),
    onLog: log
  });

  async function sendApprovalPrompt(chatId, approval) {
    return approvalManager.handleNativeApprovalRequested(chatId, approval);
  }

  async function resolveBoundSession() {
    if (memState.boundSessionId) {
      return memState.boundSessionId;
    }
    const sessions = await rpcBridge.listSessions(1);
    if (sessions.length > 0) {
      saveState({ boundSessionId: sessions[0].id });
      return sessions[0].id;
    }
    const created = await rpcBridge.createSession(t('bot.defaultSessionTitle', {}, getLocale()));
    if (created.cascadeId) {
      saveState({ boundSessionId: created.cascadeId });
      return created.cascadeId;
    }
    throw new Error(t('bot.noAvailableSession', {}, getLocale()));
  }

  function cleanupOldInboundFiles(inboundDir) {
    try {
      const entries = fs.readdirSync(inboundDir)
        .map((name) => {
          const full = path.join(inboundDir, name);
          try {
            const st = fs.statSync(full);
            return { full, mtimeMs: st.mtimeMs };
          } catch {
            return null;
          }
        })
        .filter(Boolean)
        .sort((a, b) => b.mtimeMs - a.mtimeMs);
      const cutoff = Date.now() - 24 * 60 * 60 * 1000;
      for (let i = 0; i < entries.length; i++) {
        if (i >= 50 || entries[i].mtimeMs < cutoff) {
          try { fs.unlinkSync(entries[i].full); } catch {}
        }
      }
    } catch {}
  }

  async function downloadInboundMedia(msg) {
    const images = [];
    const notes = [];
    const maxMb = Number(currentConfig?.maxInboundFileMb);
    const maxBytes = Number.isFinite(maxMb) && maxMb > 0
      ? Math.min(20, maxMb) * 1024 * 1024
      : DEFAULT_MAX_INBOUND_BYTES;

    const dataDir = getPluginDataDir();
    const inboundDir = dataDir ? path.join(dataDir, 'inbound') : '';
    if (inboundDir) {
      fs.mkdirSync(inboundDir, { recursive: true });
      cleanupOldInboundFiles(inboundDir);
    }

    const candidates = [];
    if (Array.isArray(msg.photo) && msg.photo.length > 0) {
      const largest = msg.photo[msg.photo.length - 1];
      candidates.push({
        fileId: largest.file_id,
        filename: `photo_${msg.message_id || Date.now()}.jpg`,
        mimeType: 'image/jpeg',
        isImage: true
      });
    }
    if (msg.document && msg.document.file_id) {
      const docName = msg.document.file_name || `document_${msg.message_id || Date.now()}`;
      const ext = path.extname(docName).toLowerCase();
      const mimeType = msg.document.mime_type || IMAGE_EXT_MIME[ext] || 'application/octet-stream';
      const isImage = Boolean(IMAGE_EXT_MIME[ext] || String(mimeType).startsWith('image/'));
      candidates.push({
        fileId: msg.document.file_id,
        filename: docName,
        mimeType,
        isImage
      });
    }

    for (const item of candidates) {
      const locale = getLocale();
      const fileMeta = await client.getFile({ fileId: item.fileId });
      if (!fileMeta.ok || !fileMeta.result?.file_path) {
        notes.push(t('bot.attachGetFileFailed', { err: fileMeta.error || 'getFile failed' }, locale));
        continue;
      }
      const dl = await client.downloadFile({ filePath: fileMeta.result.file_path, maxBytes });
      if (!dl.ok || !dl.buffer) {
        notes.push(t('bot.attachDownloadFailed', { err: dl.error || 'download failed' }, locale));
        continue;
      }

      const safeName = sanitizeFilename(item.filename, item.isImage ? '.jpg' : '.bin');
      let savedPath = '';
      if (inboundDir) {
        savedPath = path.join(inboundDir, `${Date.now()}_${safeName}`);
        fs.writeFileSync(savedPath, dl.buffer);
      }

      if (item.isImage) {
        images.push({
          mimeType: item.mimeType,
          inlineData: dl.buffer.toString('base64')
        });
        notes.push(savedPath
          ? t('bot.attachImageWithPath', { name: safeName, path: savedPath }, locale)
          : t('bot.attachImageNoPath', { name: safeName, size: dl.buffer.length }, locale));
      } else {
        notes.push(savedPath
          ? t('bot.attachFileWithPath', { name: safeName, size: dl.buffer.length, path: savedPath }, locale)
          : t('bot.attachFileNoPath', { name: safeName, size: dl.buffer.length }, locale));
      }
    }

    return { images, notes };
  }

  async function executeTurn(item) {
    const { chatId, text, images = [], replyToMessageId } = item;
    let cascadeId;
    try {
      cascadeId = await resolveBoundSession();
    } catch (err) {
      await sendSafeText(chatId, `❌ ${formatRpcError(err, getLocale())}`, { replyToMessageId });
      return;
    }

    let baselineStepCount = 0;
    let baselineText = '';
    try {
      const initial = await rpcBridge.getSessionState(cascadeId);
      baselineStepCount = initial.stepCount || initial.steps.length || 0;
      baselineText = extractAssistantTextFromSteps(initial.steps, 0);
    } catch {}

    const attachPromptHint = currentConfig?.outboundFileAttachEnabled !== false
      ? t('bot.attachHint', {}, getLocale())
      : '';

    const forwardText = `${text}${attachPromptHint}`.trim();

    const turnController = new AbortController();
    activeTurn = {
      cascadeId,
      chatId,
      aborted: false,
      startedAt: Date.now(),
      abort: () => turnController.abort()
    };

    try {
      await client.sendChatAction({ chatId, action: 'typing' });
      await rpcBridge.sendUserMessage(cascadeId, { text: forwardText, images });
    } catch (err) {
      activeTurn = null;
      await sendSafeText(chatId, t('bot.sendFailed', { err: formatRpcError(err, getLocale()) }, getLocale()), { replyToMessageId });
      return;
    }

    let previewMessageId = null;
    let lastPreviewText = '';
    let finalText = '';
    const draftId = draftSeq++;
    const deadline = Date.now() + turnMaxWaitMs;

    try {
      while (running && activeTurn && !activeTurn.aborted && Date.now() < deadline) {
        const sleepSignal = pollController?.signal
          ? AbortSignal.any([pollController.signal, turnController.signal])
          : turnController.signal;
        await sleepWithSignal(streamThrottleMs, sleepSignal);
        if (!running || !activeTurn || activeTurn.aborted) break;

        let state;
        try {
          state = await rpcBridge.getSessionState(cascadeId);
        } catch (err) {
          log('warn', `poll session state failed: ${err?.message || err}`);
          continue;
        }

        const pendingApproval = findPendingApproval(state.steps, cascadeId, getLocale());
        await approvalManager.reconcileNativeApprovals(cascadeId, pendingApproval);
        if (pendingApproval) {
          await sendApprovalPrompt(chatId, pendingApproval);
        }

        const candidateText = extractAssistantTextFromSteps(state.steps, baselineStepCount)
          || (state.steps.length > baselineStepCount ? extractAssistantTextFromSteps(state.steps, 0) : '');

        if (candidateText && candidateText !== baselineText) {
          finalText = candidateText;
          if (currentConfig?.streamingEnabled !== false && candidateText !== lastPreviewText) {
            lastPreviewText = candidateText;
            const previewSlice = candidateText.length > 4000
              ? `${candidateText.slice(0, 3980)}\n…`
              : candidateText;

            if (draftSupported) {
              const draftRes = await client.sendMessageDraft({
                chatId,
                draftId,
                text: previewSlice
              });
              if (!draftRes.ok) {
                draftSupported = false;
                const sent = await client.sendMessage({
                  chatId,
                  text: previewSlice,
                  disableNotification: true
                });
                if (sent.ok && sent.result?.message_id) {
                  previewMessageId = sent.result.message_id;
                }
              }
            } else if (previewMessageId) {
              await client.editMessageText({
                chatId,
                messageId: previewMessageId,
                text: previewSlice
              });
            } else {
              const sent = await client.sendMessage({
                chatId,
                text: previewSlice,
                disableNotification: true
              });
              if (sent.ok && sent.result?.message_id) {
                previewMessageId = sent.result.message_id;
              }
            }
          }
        }

        const turnDone = state.status !== 'running' && state.status !== 'waiting'
          && (state.stepCount > baselineStepCount || Boolean(finalText) || state.status === 'error' || state.status === 'cancelled');
        if (turnDone) {
          break;
        }
      }

      if (activeTurn?.aborted) {
        return;
      }

      const { cleanedText, attachPaths } = parseAttachTags(finalText);
      const locale = getLocale();
      const outputText = cleanedText || (attachPaths.length > 0 ? t('bot.attachmentsGenerated', {}, locale) : t('bot.turnEmpty', {}, locale));
      const chunks = splitTelegramMessage(outputText);

      if (previewMessageId && chunks.length === 1) {
        const editRes = await client.editMessageText({
          chatId,
          messageId: previewMessageId,
          text: chunks[0]
        });
        if (!editRes.ok) {
          await sendSafeText(chatId, outputText, { replyToMessageId });
        }
      } else {
        await sendSafeText(chatId, outputText, { replyToMessageId });
      }

      for (const attachPath of attachPaths) {
        const fileRes = await sendOutboundFile(chatId, attachPath, replyToMessageId);
        if (!fileRes.ok) {
          await sendSafeText(chatId, t('bot.attachSendFailed', { path: attachPath, err: fileRes.error }, locale));
        }
      }
    } finally {
      activeTurn = null;
    }
  }

  async function drainQueue() {
    if (drainingQueue) return;
    drainingQueue = true;
    try {
      while (running && followUpQueue.length > 0) {
        const nextItem = followUpQueue.shift();
        await executeTurn(nextItem);
      }
    } finally {
      drainingQueue = false;
    }
  }

  async function handleCommand(chatId, text, replyToMessageId) {
    const trimmed = text.trim();
    const parts = trimmed.split(/\s+/);
    const cmd = parts[0].toLowerCase().split('@')[0];
    const arg = trimmed.slice(parts[0].length).trim();
    const locale = getLocale();

    if (cmd === '/help') {
      const helpText = [
        t('bot.helpHeader', {}, locale),
        t('bot.helpStatus', {}, locale),
        t('bot.helpSessions', {}, locale),
        t('bot.helpUse', {}, locale),
        t('bot.helpNew', {}, locale),
        t('bot.helpStop', {}, locale),
        t('bot.helpGet', {}, locale),
        t('bot.helpHelp', {}, locale)
      ].join('\n');
      await sendSafeText(chatId, helpText, { replyToMessageId });
      return true;
    }

    if (cmd === '/status') {
      let sessionInfo = t('bot.unbound', {}, locale);
      if (memState.boundSessionId) {
        try {
          const st = await rpcBridge.getSessionState(memState.boundSessionId);
          sessionInfo = `${st.title} (${st.id.slice(0, 8)}, ${st.status})`;
        } catch {
          sessionInfo = `${memState.boundSessionId.slice(0, 8)} (${t('bot.statusUnavailable', {}, locale)})`;
        }
      }
      const statusText = [
        t('bot.statusLine1', {}, locale),
        t('bot.statusLine2', { session: sessionInfo }, locale),
        t('bot.statusLine3', { count: followUpQueue.length }, locale),
        t('bot.statusLine4', { state: t(currentConfig?.enabled !== false ? 'bot.enabled' : 'bot.disabled', {}, locale) }, locale)
      ].join('\n');
      await sendSafeText(chatId, statusText, { replyToMessageId });
      return true;
    }

    if (cmd === '/sessions') {
      try {
        const list = await rpcBridge.listSessions(10);
        if (list.length === 0) {
          await sendSafeText(chatId, t('bot.noSessions', {}, locale), { replyToMessageId });
          return true;
        }
        const lines = list.map((s, idx) => {
          const mark = s.id === memState.boundSessionId ? '👉 ' : '';
          return `${mark}${idx + 1}. [${s.status}] ${s.title} (${s.id.slice(0, 8)})`;
        });
        lines.push('', t('bot.sessionsHint', {}, locale));
        await sendSafeText(chatId, lines.join('\n'), { replyToMessageId });
      } catch (err) {
        await sendSafeText(chatId, t('bot.listSessionsFailed', { err: formatRpcError(err, locale) }, locale), { replyToMessageId });
      }
      return true;
    }

    if (cmd === '/use') {
      if (!arg) {
        await sendSafeText(chatId, t('bot.useUsage', {}, locale), { replyToMessageId });
        return true;
      }
      try {
        const list = await rpcBridge.listSessions(20);
        let matched = null;
        if (/^\d+$/.test(arg)) {
          const idx = Number(arg) - 1;
          if (idx >= 0 && idx < list.length) matched = list[idx];
        }
        if (!matched) {
          matched = list.find((s) => s.id === arg || s.id.startsWith(arg));
        }
        if (!matched) {
          await sendSafeText(chatId, t('bot.sessionNotFound', { arg }, locale), { replyToMessageId });
          return true;
        }
        saveState({ boundSessionId: matched.id });
        await sendSafeText(chatId, t('bot.sessionSwitched', { title: matched.title, id: matched.id.slice(0, 8) }, locale), { replyToMessageId });
      } catch (err) {
        await sendSafeText(chatId, t('bot.switchFailed', { err: formatRpcError(err, locale) }, locale), { replyToMessageId });
      }
      return true;
    }

    if (cmd === '/new') {
      try {
        const created = await rpcBridge.createSession(arg || t('bot.defaultSessionTitle', {}, locale));
        if (!created.cascadeId) {
          await sendSafeText(chatId, t('bot.createNoId', {}, locale), { replyToMessageId });
          return true;
        }
        saveState({ boundSessionId: created.cascadeId });
        await sendSafeText(chatId, t('bot.sessionCreated', { title: created.title, id: created.cascadeId.slice(0, 8) }, locale), { replyToMessageId });
      } catch (err) {
        await sendSafeText(chatId, t('bot.createFailed', { err: formatRpcError(err, locale) }, locale), { replyToMessageId });
      }
      return true;
    }

    if (cmd === '/stop' || trimmed.toLowerCase() === 'stop') {
      followUpQueue.length = 0;
      if (activeTurn) {
        activeTurn.aborted = true;
        activeTurn.abort?.();
      }
      const targetId = activeTurn?.cascadeId || memState.boundSessionId;
      if (!targetId) {
        await sendSafeText(chatId, t('bot.noBoundSession', {}, locale), { replyToMessageId });
        return true;
      }
      try {
        await rpcBridge.cancelSession(targetId);
        await sendSafeText(chatId, t('bot.sessionStopped', { id: targetId.slice(0, 8) }, locale), { replyToMessageId });
      } catch (err) {
        await sendSafeText(chatId, t('bot.stopFailed', { err: formatRpcError(err, locale) }, locale), { replyToMessageId });
      }
      return true;
    }

    if (cmd === '/get') {
      if (!arg) {
        await sendSafeText(chatId, t('bot.getUsage', {}, locale), { replyToMessageId });
        return true;
      }
      const res = await sendOutboundFile(chatId, arg, replyToMessageId);
      if (!res.ok) {
        await sendSafeText(chatId, t('bot.readFileFailed', { err: res.error }, locale), { replyToMessageId });
      }
      return true;
    }

    return false;
  }

  async function processMessageGroup(messages) {
    const first = messages[0];
    if (!first) return;
    const chatId = first.chat?.id;
    const userId = first.from?.id;
    const chatType = first.chat?.type;
    const replyToMessageId = first.message_id;

    const rawText = messages
      .map((m) => (typeof m.text === 'string' ? m.text : (typeof m.caption === 'string' ? m.caption : '')))
      .filter(Boolean)
      .join('\n')
      .trim();

    // Handle /start pairing before authorization check
    if (/^\/start(?:\s|$|@)/i.test(rawText)) {
      if (chatType !== 'private') return;
      const alreadyAuth = isAuthorizedSender({
        chatId,
        userId,
        chatType,
        config: currentConfig,
        pairingState: memState
      });
      if (alreadyAuth) {
        await sendSafeText(chatId, t('bot.alreadyPaired', {}, getLocale()), { replyToMessageId });
        return;
      }
      const hasConfigAllow = Boolean(String(currentConfig?.allowedChatId || currentConfig?.chatId || '').trim())
        || Boolean(String(currentConfig?.allowedUserId || '').trim());
      const hasPaired = Boolean(memState.pairedChatId || memState.pairedUserId);
      if (currentConfig?.allowPairing !== false && !hasConfigAllow && !hasPaired) {
        saveState({
          pairedChatId: String(chatId),
          pairedUserId: userId !== undefined && userId !== null ? String(userId) : ''
        });
        await sendSafeText(chatId, t('bot.pairedSuccess', {}, getLocale()), { replyToMessageId });
      }
      return;
    }

    if (!isAuthorizedSender({ chatId, userId, chatType, config: currentConfig, pairingState: memState })) {
      return;
    }

    if (rawText && (rawText.startsWith('/') || rawText.trim().toLowerCase() === 'stop')) {
      const handled = await handleCommand(chatId, rawText, replyToMessageId);
      if (handled) return;
    }

    const allImages = [];
    const allNotes = [];
    for (const m of messages) {
      if ((Array.isArray(m.photo) && m.photo.length > 0) || m.document) {
        const media = await downloadInboundMedia(m);
        allImages.push(...media.images);
        allNotes.push(...media.notes);
      }
    }

    const combinedText = [rawText, ...allNotes].filter(Boolean).join('\n').trim();
    if (!combinedText && allImages.length === 0) return;

    const locale = getLocale();
    const turnItem = {
      chatId,
      text: combinedText || t('bot.imageFallbackPrompt', {}, locale),
      images: allImages,
      replyToMessageId
    };

    let isSessionBusy = Boolean(activeTurn || drainingQueue);
    if (!isSessionBusy && memState.boundSessionId) {
      try {
        const st = await rpcBridge.getSessionState(memState.boundSessionId);
        if (st.status === 'running') isSessionBusy = true;
      } catch {}
    }

    if (isSessionBusy) {
      followUpQueue.push(turnItem);
      await sendSafeText(
        chatId,
        t('bot.queuedNotice', { count: followUpQueue.length }, locale),
        { replyToMessageId }
      );
      if (!drainingQueue && !activeTurn) {
        void drainQueue();
      }
      return;
    }

    followUpQueue.push(turnItem);
    void drainQueue();
  }

  async function handleCallbackQuery(cq) {
    const chatId = cq.message?.chat?.id ?? cq.from?.id;
    const userId = cq.from?.id;
    const chatType = cq.message?.chat?.type || 'private';

    if (!isAuthorizedSender({ chatId, userId, chatType, config: currentConfig, pairingState: memState })) {
      return;
    }

    await approvalManager.handleCallbackQuery(cq, { rpcBridge, formatRpcError });
  }

  async function handleUpdate(update) {
    if (!update || typeof update !== 'object') return;
    if (update.callback_query) {
      await handleCallbackQuery(update.callback_query);
      return;
    }
    const msg = update.message;
    if (!msg) return;

    if (msg.media_group_id) {
      const gid = String(msg.media_group_id);
      let buf = mediaGroupBuffers.get(gid);
      if (!buf) {
        buf = { messages: [], timer: null };
        mediaGroupBuffers.set(gid, buf);
      }
      buf.messages.push(msg);
      if (buf.timer) clearTimeout(buf.timer);
      buf.timer = setTimeout(() => {
        mediaGroupBuffers.delete(gid);
        void processMessageGroup(buf.messages);
      }, mediaGroupDebounceMs);
      return;
    }

    await processMessageGroup([msg]);
  }

  async function pollLoop(signal) {
    if (!skipStartupDrain && memState.lastUpdateOffset === 0) {
      try {
        const drain = await client.getUpdates({ offset: -1, limit: 1, timeout: 0, signal });
        if (drain.ok && Array.isArray(drain.result) && drain.result.length > 0) {
          const latestId = drain.result[drain.result.length - 1].update_id;
          if (Number.isInteger(latestId)) {
            saveState({ lastUpdateOffset: latestId + 1 });
          }
        }
      } catch {}
    }

    let backoffMs = backoffBaseMs;
    while (running && !signal.aborted) {
      try {
        const res = await client.getUpdates({
          offset: memState.lastUpdateOffset || undefined,
          timeout: pollTimeoutSec,
          signal
        });

        if (signal.aborted || !running) break;

        if (!res.ok) {
          if (res.statusCode === 401 || res.statusCode === 404) {
            log('error', `Telegram Bot Token 无效 (${res.statusCode})，停止轮询`);
            break;
          }
          log('warn', `getUpdates 失败: ${res.error}`);
          await sleepWithSignal(backoffMs, signal);
          backoffMs = Math.min(30000, backoffMs * 2);
          continue;
        }

        backoffMs = backoffBaseMs;
        const updates = Array.isArray(res.result) ? res.result : [];
        for (const u of updates) {
          if (Number.isInteger(u.update_id) && u.update_id >= memState.lastUpdateOffset) {
            saveState({ lastUpdateOffset: u.update_id + 1 });
          }
          await handleUpdate(u);
        }
      } catch (err) {
        if (err?.name === 'AbortError' || signal.aborted || !running) break;
        log('warn', `pollLoop 异常: ${err?.message || err}`);
        await sleepWithSignal(backoffMs, signal);
        backoffMs = Math.min(30000, backoffMs * 2);
      }
    }
  }

  async function start(config = {}) {
    await stop();
    currentConfig = { ...config };
    if (currentConfig.botEnabled !== true) {
      return { started: false, reason: 'botEnabled is false' };
    }
    const token = String(currentConfig.botToken || '').trim();
    if (!token) {
      return { started: false, reason: 'missing botToken' };
    }

    client = createTelegramClient({
      botToken: token,
      fetchImpl,
      sleepImpl,
      locale: getLocale()
    });
    draftSupported = true;
    running = true;
    pollController = new AbortController();
    if (host?.events && typeof host.events.on === 'function') {
      try {
        const unsubReq = await host.events.on('host:approval-requested@1', (payload) => {
          void approvalManager.handleHostApprovalRequested(payload);
        });
        if (running && typeof unsubReq === 'function') {
          eventUnsubs.push(unsubReq);
        } else if (typeof unsubReq === 'function') {
          try { unsubReq(); } catch {}
        }

        const unsubRes = await host.events.on('host:approval-resolved@1', (payload) => {
          void approvalManager.handleHostApprovalResolved(payload);
        });
        if (running && typeof unsubRes === 'function') {
          eventUnsubs.push(unsubRes);
        } else if (typeof unsubRes === 'function') {
          try { unsubRes(); } catch {}
        }
      } catch (err) {
        log('warn', `订阅 host:approval 事件失败: ${err?.message || err}`);
      }
    }
    if (running) {
      void approvalManager.syncPendingHostApprovals();
    }
    pollPromise = pollLoop(pollController.signal);
    return { started: true };
  }

  async function stop() {
    running = false;
    while (eventUnsubs.length > 0) {
      const unsub = eventUnsubs.pop();
      try { unsub(); } catch {}
    }
    approvalManager.clearAll();
    for (const buf of mediaGroupBuffers.values()) {
      if (buf.timer) clearTimeout(buf.timer);
    }
    mediaGroupBuffers.clear();
    if (pollController) {
      pollController.abort();
      pollController = null;
    }
    if (pollPromise) {
      try { await pollPromise; } catch {}
      pollPromise = null;
    }
    client = null;
  }

  async function applyConfig(snapshot = {}) {
    const cfg = snapshot?.config && typeof snapshot.config === 'object' ? snapshot.config : snapshot;
    const prevToken = currentConfig?.botToken || '';
    const prevEnabled = currentConfig?.botEnabled === true;
    const nextEnabled = cfg?.botEnabled === true;
    const nextToken = String(cfg?.botToken || '').trim();

    if (!nextEnabled || !nextToken) {
      currentConfig = { ...cfg };
      await stop();
      return { started: false };
    }

    if (!running || prevToken !== nextToken || !prevEnabled) {
      return start(cfg);
    }

    currentConfig = { ...cfg };
    return { started: true };
  }

  async function notifyWaitingApproval(event = {}) {
    if (!running || !client || currentConfig?.botEnabled !== true) return false;
    const chatId = getTargetChatId();
    if (!chatId || !event.sessionId) return false;
    try {
      const st = await rpcBridge.getSessionState(event.sessionId);
      const pending = findPendingApproval(st.steps, event.sessionId, getLocale());
      if (pending) {
        await sendApprovalPrompt(chatId, pending);
        return true;
      }
    } catch {}
    return false;
  }

  return {
    start,
    stop,
    applyConfig,
    handleUpdate,
    notifyWaitingApproval,
    getStatus: () => ({
      running,
      pairedChatId: memState.pairedChatId || '',
      pairedUserId: memState.pairedUserId || '',
      boundSessionId: memState.boundSessionId || '',
      queueLength: followUpQueue.length,
      draftSupported
    })
  };
}

module.exports = {
  STATE_FILE_NAME,
  parseAttachTags,
  createBotRunner
};
