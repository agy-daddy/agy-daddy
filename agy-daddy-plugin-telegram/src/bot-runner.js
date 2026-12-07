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

const STATE_FILE_NAME = 'telegram-bot-state.json';
const ATTACH_TAG_RE = /\[\[telegram-attach:\s*([^\]]+?)\s*\]\]/gi;
const MAX_ATTACH_PER_TURN = 10;
const APPROVAL_TTL_MS = 30 * 60 * 1000;

function sleepWithSignal(ms, signal) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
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
  });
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
  let approvalSeq = 0;

  let activeTurn = null;
  const followUpQueue = [];
  let drainingQueue = false;

  const pendingApprovals = new Map(); // approvalId -> entry
  const sentApprovalKeys = new Set(); // `${cascadeId}:${stepIndex}`
  const mediaGroupBuffers = new Map(); // mediaGroupId -> { timer, messages }

  const rpcBridge = createRpcBridge(host?.rpc);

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
    const resolved = resolveSafeOutboxFile(rawPath, {
      allowedRoots: getAllowedOutboxRoots(),
      maxBytes: DEFAULT_MAX_OUTBOX_BYTES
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

  async function sendApprovalPrompt(chatId, approval) {
    if (!client || !approval) return;
    const dedupeKey = `${approval.cascadeId}:${approval.stepIndex}`;
    if (sentApprovalKeys.has(dedupeKey)) return;
    sentApprovalKeys.add(dedupeKey);

    const approvalId = `ap_${++approvalSeq}`;
    pendingApprovals.set(approvalId, {
      id: approvalId,
      cascadeId: approval.cascadeId,
      trajectoryId: approval.trajectoryId || approval.cascadeId,
      stepIndex: approval.stepIndex,
      summary: approval.summary || '工具操作需要审批',
      resolved: false,
      createdAt: Date.now()
    });

    const promptText = [
      '⚠️ [Agy-Daddy] 工具审批请求',
      `会话: ${approval.cascadeId.slice(0, 8)}`,
      `操作: ${approval.summary || '需要确认'}`
    ].join('\n');

    await client.sendMessage({
      chatId,
      text: promptText,
      disableNotification: currentConfig?.disableNotification === true,
      replyMarkup: {
        inline_keyboard: [[
          { text: '✅ 批准 / Approve', callback_data: `approve:${approvalId}` },
          { text: '❌ 拒绝 / Reject', callback_data: `reject:${approvalId}` }
        ]]
      }
    });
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
    const created = await rpcBridge.createSession('Telegram Bot 会话');
    if (created.cascadeId) {
      saveState({ boundSessionId: created.cascadeId });
      return created.cascadeId;
    }
    throw new Error('NO_AVAILABLE_SESSION: 无法获取或创建 Antigravity 会话');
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
      const fileMeta = await client.getFile({ fileId: item.fileId });
      if (!fileMeta.ok || !fileMeta.result?.file_path) {
        notes.push(`[附件下载失败: ${fileMeta.error || 'getFile failed'}]`);
        continue;
      }
      const dl = await client.downloadFile({ filePath: fileMeta.result.file_path, maxBytes });
      if (!dl.ok || !dl.buffer) {
        notes.push(`[附件下载失败: ${dl.error || 'download failed'}]`);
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
          ? `[Telegram 图片附件: ${safeName}, 本地路径: ${savedPath}]`
          : `[Telegram 图片附件: ${safeName}, ${dl.buffer.length} B]`);
      } else {
        notes.push(savedPath
          ? `[Telegram 文件附件: ${safeName}, 大小: ${dl.buffer.length} B, 本地路径: ${savedPath}]`
          : `[Telegram 文件附件: ${safeName}, 大小: ${dl.buffer.length} B]`);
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
      await sendSafeText(chatId, `❌ ${formatRpcError(err)}`, { replyToMessageId });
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
      ? '\n\n[提示: 如需向 Telegram 回传本地文件或图片，请在回复末尾另起一行输出 [[telegram-attach: <文件路径>]]]'
      : '';

    const forwardText = `${text}${attachPromptHint}`.trim();

    activeTurn = {
      cascadeId,
      chatId,
      aborted: false,
      startedAt: Date.now()
    };

    try {
      await client.sendChatAction({ chatId, action: 'typing' });
      await rpcBridge.sendUserMessage(cascadeId, { text: forwardText, images });
    } catch (err) {
      activeTurn = null;
      await sendSafeText(chatId, `❌ 发送失败: ${formatRpcError(err)}`, { replyToMessageId });
      return;
    }

    let previewMessageId = null;
    let lastPreviewText = '';
    let finalText = '';
    const draftId = draftSeq++;
    const deadline = Date.now() + turnMaxWaitMs;

    try {
      while (running && activeTurn && !activeTurn.aborted && Date.now() < deadline) {
        await sleepWithSignal(streamThrottleMs, pollController?.signal);
        if (!running || !activeTurn || activeTurn.aborted) break;

        let state;
        try {
          state = await rpcBridge.getSessionState(cascadeId);
        } catch (err) {
          log('warn', `poll session state failed: ${err?.message || err}`);
          continue;
        }

        const pendingApproval = findPendingApproval(state.steps, cascadeId);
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
      const outputText = cleanedText || (attachPaths.length > 0 ? '📎 已生成附件：' : '（回合已结束，无文本输出）');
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
          await sendSafeText(chatId, `⚠️ 无法回传附件 ${attachPath}: ${fileRes.error}`);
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

    if (cmd === '/help') {
      const helpText = [
        '🤖 Agy-Daddy Telegram Bot 命令帮助 / Commands:',
        '/status - 查看 Bot、会话与队列状态',
        '/sessions - 列出最近 Antigravity 会话',
        '/use <编号|ID前缀> - 切换绑定会话',
        '/new [标题] - 新建会话并绑定',
        '/stop 或 stop - 中断当前运行并清空排队',
        '/get <文件路径> - 回传工作区或数据目录中的文件',
        '/help - 显示本帮助'
      ].join('\n');
      await sendSafeText(chatId, helpText, { replyToMessageId });
      return true;
    }

    if (cmd === '/status') {
      let sessionInfo = '未绑定';
      if (memState.boundSessionId) {
        try {
          const st = await rpcBridge.getSessionState(memState.boundSessionId);
          sessionInfo = `${st.title} (${st.id.slice(0, 8)}, ${st.status})`;
        } catch {
          sessionInfo = `${memState.boundSessionId.slice(0, 8)} (无法读取状态)`;
        }
      }
      const statusText = [
        '📡 Bot 状态: 运行中 (Long Polling)',
        `🔗 当前绑定会话: ${sessionInfo}`,
        `⏳ 排队消息数: ${followUpQueue.length}`,
        `🔔 单向通知通道: ${currentConfig?.enabled !== false ? '已启用' : '未启用'}`
      ].join('\n');
      await sendSafeText(chatId, statusText, { replyToMessageId });
      return true;
    }

    if (cmd === '/sessions') {
      try {
        const list = await rpcBridge.listSessions(10);
        if (list.length === 0) {
          await sendSafeText(chatId, '暂无会话，可发送 /new 创建新会话。', { replyToMessageId });
          return true;
        }
        const lines = list.map((s, idx) => {
          const mark = s.id === memState.boundSessionId ? '👉 ' : '';
          return `${mark}${idx + 1}. [${s.status}] ${s.title} (${s.id.slice(0, 8)})`;
        });
        lines.push('', '使用 /use <编号或ID前缀> 切换会话');
        await sendSafeText(chatId, lines.join('\n'), { replyToMessageId });
      } catch (err) {
        await sendSafeText(chatId, `❌ 获取会话失败: ${formatRpcError(err)}`, { replyToMessageId });
      }
      return true;
    }

    if (cmd === '/use') {
      if (!arg) {
        await sendSafeText(chatId, '用法: /use <编号或sessionId前缀>', { replyToMessageId });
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
          await sendSafeText(chatId, `未找到匹配会话: ${arg}`, { replyToMessageId });
          return true;
        }
        saveState({ boundSessionId: matched.id });
        await sendSafeText(chatId, `✅ 已切换到会话: ${matched.title} (${matched.id.slice(0, 8)})`, { replyToMessageId });
      } catch (err) {
        await sendSafeText(chatId, `❌ 切换会话失败: ${formatRpcError(err)}`, { replyToMessageId });
      }
      return true;
    }

    if (cmd === '/new') {
      try {
        const created = await rpcBridge.createSession(arg || 'Telegram Bot 会话');
        if (!created.cascadeId) {
          await sendSafeText(chatId, '❌ 创建会话失败：未返回 cascadeId', { replyToMessageId });
          return true;
        }
        saveState({ boundSessionId: created.cascadeId });
        await sendSafeText(chatId, `✅ 已新建并绑定会话: ${created.title} (${created.cascadeId.slice(0, 8)})`, { replyToMessageId });
      } catch (err) {
        await sendSafeText(chatId, `❌ 新建会话失败: ${formatRpcError(err)}`, { replyToMessageId });
      }
      return true;
    }

    if (cmd === '/stop' || trimmed.toLowerCase() === 'stop') {
      followUpQueue.length = 0;
      if (activeTurn) {
        activeTurn.aborted = true;
      }
      const targetId = activeTurn?.cascadeId || memState.boundSessionId;
      if (!targetId) {
        await sendSafeText(chatId, '当前没有绑定会话。', { replyToMessageId });
        return true;
      }
      try {
        await rpcBridge.cancelSession(targetId);
        await sendSafeText(chatId, `🛑 已中断会话 (${targetId.slice(0, 8)}) 并清空排队。`, { replyToMessageId });
      } catch (err) {
        await sendSafeText(chatId, `❌ 中断失败: ${formatRpcError(err)}`, { replyToMessageId });
      }
      return true;
    }

    if (cmd === '/get') {
      if (!arg) {
        await sendSafeText(chatId, '用法: /get <文件路径>', { replyToMessageId });
        return true;
      }
      const res = await sendOutboundFile(chatId, arg, replyToMessageId);
      if (!res.ok) {
        await sendSafeText(chatId, `❌ 无法读取文件: ${res.error}`, { replyToMessageId });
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
        await sendSafeText(chatId, '✅ 已配对绑定。发送消息即可对话，输入 /help 查看命令。', { replyToMessageId });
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
        await sendSafeText(chatId, '✅ 配对成功！已绑定当前私聊账号。\n发送消息即可与 Antigravity 对话，输入 /help 查看命令。', { replyToMessageId });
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

    const turnItem = {
      chatId,
      text: combinedText || '请查看附带的图片。',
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
        `⏳ 当前会话运行中，已加入排队（第 ${followUpQueue.length} 条）。发送 /stop 可中断。`,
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

    const data = String(cq.data || '');
    const m = data.match(/^(approve|reject):(.+)$/);
    if (!m) {
      await client.answerCallbackQuery({ callbackQueryId: cq.id, text: '未知操作' });
      return;
    }

    const decision = m[1] === 'approve' ? 'allow' : 'deny';
    const approvalId = m[2];
    const entry = pendingApprovals.get(approvalId);
    const expired = !entry || entry.resolved || (Date.now() - entry.createdAt > APPROVAL_TTL_MS);

    if (expired) {
      await client.answerCallbackQuery({ callbackQueryId: cq.id, text: '该审批已处理或已过期' });
      return;
    }

    entry.resolved = true;
    try {
      const res = await rpcBridge.submitApproval(entry.cascadeId, entry.stepIndex, decision, {
        trajectoryId: entry.trajectoryId
      });
      const label = res.alreadyResolved
        ? 'ℹ️ 该审批已在其他端处理'
        : (decision === 'allow' ? '✅ 已批准' : '❌ 已拒绝');
      await client.answerCallbackQuery({ callbackQueryId: cq.id, text: label });
      if (cq.message?.message_id) {
        const baseText = cq.message.text || entry.summary;
        await client.editMessageText({
          chatId,
          messageId: cq.message.message_id,
          text: `${baseText}\n\n审批结果: ${label}`,
          replyMarkup: { inline_keyboard: [] }
        });
      }
    } catch (err) {
      entry.resolved = false;
      await client.answerCallbackQuery({ callbackQueryId: cq.id, text: '审批提交失败', showAlert: true });
      await sendSafeText(chatId, `❌ 审批提交失败: ${formatRpcError(err)}`);
    }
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
      sleepImpl
    });
    draftSupported = true;
    running = true;
    pollController = new AbortController();
    pollPromise = pollLoop(pollController.signal);
    return { started: true };
  }

  async function stop() {
    running = false;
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
    const chatId = String(
      currentConfig?.allowedChatId || currentConfig?.chatId || memState.pairedChatId || ''
    ).trim();
    if (!chatId || !event.sessionId) return false;
    try {
      const st = await rpcBridge.getSessionState(event.sessionId);
      const pending = findPendingApproval(st.steps, event.sessionId);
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
