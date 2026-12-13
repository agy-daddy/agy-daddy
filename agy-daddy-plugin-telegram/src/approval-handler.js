// @ts-check
'use strict';

const { redactToken } = require('./telegram-api');
const { t, normalizeLang } = require('./i18n');

const DEFAULT_CONFIRM_WINDOW_MS = 30 * 1000;
const DEFAULT_NATIVE_APPROVAL_TTL_MS = 10 * 60 * 1000;
const MAX_TRACKED_APPROVALS = 200;

function formatShortWorktreePath(worktreePath) {
  if (typeof worktreePath !== 'string' || !worktreePath.trim()) return '';
  const parts = worktreePath.trim().split(/[/\\]+/).filter(Boolean);
  if (parts.length === 0) return '';
  if (parts.length === 1) return parts[0];
  return parts.slice(-2).join('/');
}

function formatRemainingTtl(expiresAt, nowMs = Date.now(), locale = 'zh-CN') {
  if (!expiresAt) return '';
  const expMs = Date.parse(expiresAt);
  if (!Number.isFinite(expMs)) return '';
  const diffMs = expMs - nowMs;
  if (diffMs <= 0) return t('approval.expired', {}, locale);
  const totalSec = Math.ceil(diffMs / 1000);
  if (totalSec < 60) return t('approval.sec', { n: totalSec }, locale);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return secs > 0
    ? t('approval.minSec', { m: mins, s: secs }, locale)
    : t('approval.min', { m: mins }, locale);
}

function isCriticalApproval(record = {}) {
  const actionType = String(record?.actionType || '').trim();
  const riskLevel = String(record?.riskLevel || '').trim().toLowerCase();
  const payload = (record?.payload && typeof record.payload === 'object') ? record.payload : {};

  if (actionType === 'git.push.rollback') {
    return true;
  }

  if (actionType === 'git.push') {
    const branch = String(payload.branch || payload.targetBranch || '').trim();
    if (
      payload.force === true
      || payload.forceWithLease === true
      || branch === 'main'
      || branch === 'master'
    ) {
      return true;
    }
    return riskLevel === 'critical';
  }

  if (actionType === 'git.removeWorktree' || actionType === 'worktree.remove') {
    const uncommitted = Number(payload.uncommittedCount || 0);
    const unpushed = Number(payload.unpushedCount || 0);
    if (payload.force === true || payload.dirty === true || uncommitted > 0 || unpushed > 0) {
      return true;
    }
    return riskLevel === 'critical';
  }

  if (actionType === 'github.mergePull') {
    const overall = String(payload.ciState?.overallState || '').trim().toLowerCase();
    const isCiGreen = overall === 'success' || overall === 'green' || overall === 'passed';
    return !isCiGreen;
  }

  return riskLevel === 'critical';
}

function buildCriticalConfirmWarning(record = {}, locale = 'zh-CN') {
  const actionType = String(record?.actionType || '').trim();
  const payload = (record?.payload && typeof record.payload === 'object') ? record.payload : {};

  if (actionType === 'git.push.rollback') {
    return t('approval.warnRollback', {}, locale);
  }
  if (actionType === 'git.push') {
    if (payload.force === true || payload.forceWithLease === true) {
      return t('approval.warnForcePush', {}, locale);
    }
    const branch = String(payload.branch || payload.targetBranch || '').trim();
    if (branch === 'main' || branch === 'master') {
      return t('approval.warnProtectedBranch', { branch }, locale);
    }
  }
  if (actionType === 'git.removeWorktree' || actionType === 'worktree.remove') {
    return t('approval.warnWorktree', {}, locale);
  }
  if (actionType === 'github.mergePull') {
    return t('approval.warnMergeNotGreen', {}, locale);
  }
  return t('approval.warnCriticalGeneric', {}, locale);
}

function renderApprovalCard({
  kind = 'host',
  title = '',
  actionType = '',
  riskLevel = '',
  summary = '',
  worktreePath = '',
  expiresAt = '',
  critical = false,
  sessionId = '',
  botToken = '',
  nowMs = Date.now(),
  locale = 'zh-CN'
} = {}) {
  const lines = [];
  if (kind === 'host') {
    lines.push(t(critical ? 'approval.cardHostCritical' : 'approval.cardHostNormal', {}, locale));
    if (title) lines.push(t('approval.cardTitle', { title }, locale));
    if (actionType) {
      const riskLabel = critical ? t('approval.riskCritical', {}, locale) : (riskLevel || 'high');
      lines.push(t('approval.cardAction', { actionType, riskLabel }, locale));
    }
    if (summary && summary !== title) {
      lines.push(t('approval.cardSummary', { summary }, locale));
    }
    const shortPath = formatShortWorktreePath(worktreePath);
    if (shortPath) {
      lines.push(t('approval.cardWorkspace', { path: shortPath }, locale));
    }
    const ttlText = formatRemainingTtl(expiresAt, nowMs, locale);
    if (ttlText) {
      lines.push(t('approval.cardTtl', { ttl: ttlText }, locale));
    }
  } else {
    lines.push(t('approval.cardNativeHeader', {}, locale));
    if (sessionId) {
      lines.push(t('approval.cardNativeSession', { session: String(sessionId).slice(0, 8) }, locale));
    }
    lines.push(t('approval.cardNativeOp', { op: summary || title || t('approval.needsConfirm', {}, locale) }, locale));
  }
  return redactToken(lines.join('\n'), botToken);
}

function formatResolvedResultLine(recordOrOutcome = {}, locale = 'zh-CN') {
  const status = String(recordOrOutcome?.status || recordOrOutcome?.decision || '').trim().toLowerCase();
  const channel = String(recordOrOutcome?.resolution?.channel || recordOrOutcome?.channel || '').trim();
  const suffix = channel ? t('approval.channelSuffix', { channel }, locale) : '';

  if (status === 'approved' || status === 'allow') {
    return t('approval.resolvedApproved', { suffix }, locale);
  }
  if (status === 'rejected' || status === 'deny') {
    return t('approval.resolvedRejected', { suffix }, locale);
  }
  if (status === 'expired') {
    return t('approval.resolvedExpired', {}, locale);
  }
  if (status === 'cancelled') {
    return t('approval.resolvedCancelled', {}, locale);
  }
  return t('approval.resolvedElsewhere', {}, locale);
}

function buildHostInitialKeyboard(entry, locale = 'zh-CN') {
  const id = entry.approvalId;
  /** @type {Array<Array<{ text: string, callback_data?: string, url?: string }>>} */
  const rows = [[
    {
      text: t(entry.critical ? 'approval.btnApproveConfirm' : 'approval.btnApprove', {}, locale),
      callback_data: `hq:a:${id}`
    },
    {
      text: t(entry.critical ? 'approval.btnRejectConfirm' : 'approval.btnReject', {}, locale),
      callback_data: `hq:r:${id}`
    }
  ]];
  if (entry.remoteUrl) {
    rows.push([{ text: t('approval.btnOpenRemote', {}, locale), url: entry.remoteUrl }]);
  }
  return { inline_keyboard: rows };
}

function buildHostConfirmKeyboard(entry, locale = 'zh-CN') {
  const id = entry.approvalId;
  return {
    inline_keyboard: [[
      { text: t('approval.btnConfirmExec', {}, locale), callback_data: `hq:c:${id}` },
      { text: t('approval.btnBackCancel', {}, locale), callback_data: `hq:b:${id}` }
    ]]
  };
}

/** @param {Record<string, any>} [opts] */
function createApprovalManager({
  host,
  getClient,
  getConfig,
  getTargetChatId,
  sendSafeText,
  onLog = () => {},
  confirmWindowMs = DEFAULT_CONFIRM_WINDOW_MS,
  nativeTtlMs = DEFAULT_NATIVE_APPROVAL_TTL_MS,
  maxTracked = MAX_TRACKED_APPROVALS,
  nowFn = () => Date.now()
} = {}) {
  const hostApprovals = new Map(); // approvalId -> entry
  const nativeApprovals = new Map(); // nativeId -> entry
  const sentNativeKeys = new Set(); // `${cascadeId}:${stepIndex}`
  const nativeLoopWindow = new Map(); // `${cascadeId}:${interactionType}:${fingerprint}` -> number[]
  const nativeLoopWindowMs = Number.isFinite(Number(getConfig?.()?.nativeLoopWindowMs))
    ? Math.max(0, Math.trunc(Number(getConfig?.()?.nativeLoopWindowMs)))
    : 30_000;
  const nativeLoopThreshold = Number.isFinite(Number(getConfig?.()?.nativeLoopThreshold))
    ? Math.max(2, Math.trunc(Number(getConfig?.()?.nativeLoopThreshold)))
    : 2;
  let nativeSeq = 0;

  function pruneMap(map, isTerminalFn) {
    if (map.size <= maxTracked) return;
    for (const [key, entry] of map) {
      if (map.size <= maxTracked) break;
      if (isTerminalFn(entry)) {
        map.delete(key);
      }
    }
  }

  function getBotToken() {
    return getConfig?.()?.botToken || '';
  }

  function getLocale() {
    return normalizeLang(host);
  }

  async function dismissMessage(entry, resultLine) {
    const client = getClient?.();
    if (!client || !entry?.chatId || !entry?.messageId) return;
    const text = redactToken(`${entry.baseText}\n\n${t('approval.resultPrefix', { line: resultLine }, getLocale())}`, getBotToken());
    try {
      await client.editMessageText({
        chatId: entry.chatId,
        messageId: entry.messageId,
        text,
        replyMarkup: { inline_keyboard: [] }
      });
    } catch (err) {
      onLog('warn', `editMessageText 消警失败: ${err?.message || err}`);
    }
  }

  async function handleHostApprovalRequested(record) {
    if (!record || typeof record !== 'object' || !record.approvalId) return false;
    if (record.status && record.status !== 'pending') return false;
    const id = String(record.approvalId).trim();
    if (!id || hostApprovals.has(id)) return false;

    const client = getClient?.();
    const chatId = getTargetChatId?.();
    if (!client || !chatId) return false;

    const critical = isCriticalApproval(record);
    const locale = getLocale();
    const baseText = renderApprovalCard({
      kind: 'host',
      title: record.title,
      actionType: record.actionType,
      riskLevel: record.riskLevel,
      summary: record.summary,
      worktreePath: record.worktreePath,
      expiresAt: record.expiresAt,
      critical,
      botToken: getBotToken(),
      nowMs: nowFn(),
      locale
    });

    const entry = {
      approvalId: id,
      chatId,
      messageId: null,
      baseText,
      record,
      critical,
      remoteUrl: (() => {
        const rawBase = String(getConfig?.()?.remoteBaseUrl || '').trim();
        if (!rawBase) return '';
        try {
          const parsed = new URL(rawBase);
          if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
          parsed.username = '';
          parsed.password = '';
          parsed.search = '';
          parsed.hash = '';
          parsed.searchParams.set('enter', '1');
          parsed.searchParams.set('approvalId', id);
          if (record.sessionId) parsed.searchParams.set('session', String(record.sessionId).trim());
          return parsed.toString();
        } catch {
          return '';
        }
      })(),
      status: 'pending',
      confirmPending: null,
      dismissed: false,
      createdAt: nowFn(),
      resolvedAt: null
    };
    hostApprovals.set(id, entry);
    pruneMap(hostApprovals, (e) => e.status !== 'pending');

    const sent = await client.sendMessage({
      chatId,
      text: baseText,
      disableNotification: getConfig?.()?.disableNotification === true,
      replyMarkup: buildHostInitialKeyboard(entry, locale)
    });

    if (!sent?.ok) {
      hostApprovals.delete(id);
      return false;
    }

    entry.messageId = sent.result?.message_id ?? null;
    if (entry.status !== 'pending' && !entry.dismissed && entry.messageId) {
      entry.dismissed = true;
      await dismissMessage(entry, formatResolvedResultLine(entry.resolvedRecord || { status: entry.status }, getLocale()));
    }
    return true;
  }

  async function handleHostApprovalResolved(record) {
    if (!record || typeof record !== 'object' || !record.approvalId) return false;
    const id = String(record.approvalId).trim();
    const entry = hostApprovals.get(id);
    if (!entry) return false;

    entry.status = record.status || 'resolved';
    entry.resolvedRecord = record;
    entry.resolvedAt = nowFn();
    entry.confirmPending = null;

    if (entry.dismissed) return true;
    entry.dismissed = true;
    await dismissMessage(entry, formatResolvedResultLine(record, getLocale()));
    return true;
  }

  async function syncPendingHostApprovals() {
    if (!host?.approvals || typeof host.approvals.list !== 'function') return;
    try {
      const pending = await host.approvals.list({ status: 'pending' });
      if (!Array.isArray(pending)) return;
      for (const record of pending) {
        await handleHostApprovalRequested(record);
      }
    } catch (err) {
      onLog('warn', `同步待处理 Host 审批失败: ${err?.message || err}`);
    }
  }

  async function submitHostResolution(entry, decision, cq, userId, chatId) {
    const client = getClient?.();
    if (!client) return;
    if (!host?.approvals || typeof host.approvals.resolve !== 'function') {
      await client.answerCallbackQuery({
        callbackQueryId: cq.id,
        text: t('approval.hostUnsupported', {}, getLocale()),
        showAlert: true
      });
      return;
    }

    const actor = userId ? `telegram:${userId}` : `telegram:${chatId}`;
    try {
      const resolved = await host.approvals.resolve(entry.approvalId, {
        decision,
        actor,
        channel: 'telegram'
      });
      entry.status = resolved?.status || decision;
      entry.resolvedRecord = resolved;
      entry.resolvedAt = nowFn();
      entry.confirmPending = null;

      const locale = getLocale();
      const label = t(decision === 'approved' ? 'approval.toastApproved' : 'approval.toastRejected', {}, locale);
      await client.answerCallbackQuery({ callbackQueryId: cq.id, text: label });

      if (!entry.dismissed) {
        entry.dismissed = true;
        const resultLine = formatResolvedResultLine(resolved || { status: decision, resolution: { channel: 'telegram' } }, locale);
        await dismissMessage(entry, resultLine);
      }
    } catch (err) {
      const isAlreadyResolved = err?.code === 'APPROVAL_ALREADY_RESOLVED'
        || /APPROVAL_ALREADY_RESOLVED/i.test(String(err?.message || ''));
      if (isAlreadyResolved) {
        let latest = null;
        if (typeof host.approvals.get === 'function') {
          try {
            latest = await host.approvals.get(entry.approvalId);
          } catch {}
        }
        entry.status = latest?.status || 'resolved';
        entry.resolvedRecord = latest;
        entry.resolvedAt = nowFn();
        entry.confirmPending = null;

        const locale = getLocale();
        await client.answerCallbackQuery({ callbackQueryId: cq.id, text: t('approval.resolvedElsewhere', {}, locale) });
        if (!entry.dismissed) {
          entry.dismissed = true;
          const resultLine = latest ? formatResolvedResultLine(latest, locale) : t('approval.resolvedElsewhere', {}, locale);
          await dismissMessage(entry, resultLine);
        }
        return;
      }

      const locale = getLocale();
      await client.answerCallbackQuery({ callbackQueryId: cq.id, text: t('approval.submitFailed', {}, locale), showAlert: true });
      if (typeof sendSafeText === 'function') {
        await sendSafeText(chatId, redactToken(t('approval.submitFailedMsg', { err: err?.message || err }, locale), getBotToken()));
      }
    }
  }

  async function handleHostCallback(action, approvalId, cq, chatId, userId) {
    const client = getClient?.();
    if (!client) return;
    const locale = getLocale();
    const entry = hostApprovals.get(approvalId);
    if (!entry || entry.status !== 'pending') {
      await client.answerCallbackQuery({ callbackQueryId: cq.id, text: t('approval.staleOrInvalid', {}, locale) });
      return;
    }

    const targetMessageId = entry.messageId ?? cq?.message?.message_id ?? null;
    if (!entry.messageId && targetMessageId) {
      entry.messageId = targetMessageId;
    }

    if (action === 'r') {
      entry.confirmPending = null;
      await submitHostResolution(entry, 'rejected', cq, userId, chatId);
      return;
    }

    if (action === 'b') {
      entry.confirmPending = null;
      if (targetMessageId) {
        await client.editMessageText({
          chatId: entry.chatId,
          messageId: targetMessageId,
          text: entry.baseText,
          replyMarkup: buildHostInitialKeyboard(entry, locale)
        });
      }
      await client.answerCallbackQuery({ callbackQueryId: cq.id, text: t('approval.returnedHome', {}, locale) });
      return;
    }

    if (action === 'a') {
      if (!entry.critical) {
        await submitHostResolution(entry, 'approved', cq, userId, chatId);
        return;
      }

      const now = nowFn();
      const recordExpMs = Date.parse(entry.record?.expiresAt || '');
      const confirmExpiresAt = Number.isFinite(recordExpMs)
        ? Math.min(now + confirmWindowMs, recordExpMs)
        : now + confirmWindowMs;

      if (confirmExpiresAt <= now) {
        await client.answerCallbackQuery({ callbackQueryId: cq.id, text: t('approval.staleOrInvalid', {}, locale) });
        return;
      }

      entry.confirmPending = { expiresAt: confirmExpiresAt };
      const warning = buildCriticalConfirmWarning(entry.record, locale);
      const confirmText = redactToken(`${entry.baseText}\n\n${warning}`, getBotToken());
      if (targetMessageId) {
        await client.editMessageText({
          chatId: entry.chatId,
          messageId: targetMessageId,
          text: confirmText,
          replyMarkup: buildHostConfirmKeyboard(entry, locale)
        });
      }
      await client.answerCallbackQuery({ callbackQueryId: cq.id, text: t('approval.confirmPrompt', {}, locale) });
      return;
    }

    if (action === 'c') {
      if (!entry.critical) {
        await submitHostResolution(entry, 'approved', cq, userId, chatId);
        return;
      }

      const now = nowFn();
      if (!entry.confirmPending || now > entry.confirmPending.expiresAt) {
        entry.confirmPending = null;
        if (targetMessageId) {
          await client.editMessageText({
            chatId: entry.chatId,
            messageId: targetMessageId,
            text: entry.baseText,
            replyMarkup: buildHostInitialKeyboard(entry, locale)
          });
        }
        await client.answerCallbackQuery({ callbackQueryId: cq.id, text: t('approval.confirmExpired', {}, locale) });
        return;
      }

      entry.confirmPending = null;
      await submitHostResolution(entry, 'approved', cq, userId, chatId);
    }
  }

  async function handleNativeApprovalRequested(chatId, approval) {
    const client = getClient?.();
    if (!client || !approval || !chatId) return false;
    const dedupeKey = `${approval.cascadeId}:${approval.stepIndex}`;
    if (sentNativeKeys.has(dedupeKey)) return false;
    sentNativeKeys.add(dedupeKey);

    const nowMs = nowFn();
    const interactionType = String(approval.interactionType || approval.meta?.interactionType || 'native');
    const fingerprint = String(
      approval.fingerprint ||
      approval.meta?.fingerprint ||
      `${interactionType}|${String(approval.summary || '').replace(/\s+/g, ' ').trim()}`
    );
    const loopKey = `${approval.cascadeId}:${interactionType}:${fingerprint}`;
    const recent = (nativeLoopWindow.get(loopKey) || []).filter((ts) => (nowMs - ts) < nativeLoopWindowMs);
    recent.push(nowMs);
    nativeLoopWindow.set(loopKey, recent);
    if (approval.meta?.loopDetected === true || (nativeLoopWindowMs > 0 && recent.length >= nativeLoopThreshold)) {
      onLog('warn', `检测到原生审批循环，已抑制重复推送: ${approval.cascadeId} step=${approval.stepIndex} repeat=${recent.length}`);
      return false;
    }

    const locale = getLocale();
    const nativeId = `nt_${++nativeSeq}`;
    const baseText = renderApprovalCard({
      kind: 'native',
      sessionId: approval.cascadeId,
      summary: approval.summary,
      botToken: getBotToken(),
      nowMs: nowFn(),
      locale
    });

    const entry = {
      id: nativeId,
      chatId,
      messageId: null,
      baseText,
      cascadeId: approval.cascadeId,
      trajectoryId: approval.trajectoryId || approval.cascadeId,
      stepIndex: approval.stepIndex,
      summary: approval.summary || t('approval.nativeSummaryFallback', {}, locale),
      resolved: false,
      dismissed: false,
      createdAt: nowFn()
    };
    nativeApprovals.set(nativeId, entry);
    pruneMap(nativeApprovals, (e) => e.resolved);

    const sent = await client.sendMessage({
      chatId,
      text: baseText,
      disableNotification: getConfig?.()?.disableNotification === true,
      replyMarkup: {
        inline_keyboard: [[
          { text: t('approval.btnApprove', {}, locale), callback_data: `nt:a:${nativeId}` },
          { text: t('approval.btnReject', {}, locale), callback_data: `nt:r:${nativeId}` }
        ]]
      }
    });

    if (sent?.ok) {
      entry.messageId = sent.result?.message_id ?? null;
    }
    return Boolean(sent?.ok);
  }

  async function reconcileNativeApprovals(cascadeId, currentPendingApproval = null) {
    const locale = getLocale();
    for (const entry of nativeApprovals.values()) {
      if (entry.cascadeId !== cascadeId || entry.resolved || entry.dismissed) continue;
      if (currentPendingApproval && currentPendingApproval.stepIndex === entry.stepIndex) continue;
      entry.resolved = true;
      entry.dismissed = true;
      await dismissMessage(entry, t('approval.resolvedElsewhere', {}, locale));
    }
  }

  async function handleNativeCallback(action, nativeId, cq, chatId, rpcBridge, formatRpcError) {
    const client = getClient?.();
    if (!client) return;
    const locale = getLocale();
    const entry = nativeApprovals.get(nativeId);
    const expired = !entry || entry.resolved || (nowFn() - entry.createdAt > nativeTtlMs);
    if (expired) {
      await client.answerCallbackQuery({ callbackQueryId: cq.id, text: t('approval.staleOrInvalid', {}, locale) });
      return;
    }

    const decision = action === 'a' ? 'allow' : 'deny';
    entry.resolved = true;
    try {
      const res = await rpcBridge.submitApproval(entry.cascadeId, entry.stepIndex, decision, {
        trajectoryId: entry.trajectoryId
      });
      const label = res.alreadyResolved
        ? t('approval.resolvedElsewhere', {}, locale)
        : t(decision === 'allow' ? 'approval.toastApproved' : 'approval.toastRejected', {}, locale);
      await client.answerCallbackQuery({ callbackQueryId: cq.id, text: label });
      const msgId = cq.message?.message_id || entry.messageId;
      if (msgId && !entry.dismissed) {
        entry.dismissed = true;
        entry.messageId = msgId;
        await dismissMessage(entry, label);
      }
    } catch (err) {
      entry.resolved = false;
      await client.answerCallbackQuery({ callbackQueryId: cq.id, text: t('approval.submitFailed', {}, locale), showAlert: true });
      if (typeof sendSafeText === 'function') {
        await sendSafeText(chatId, redactToken(t('approval.submitFailedMsg', { err: formatRpcError(err, locale) }, locale), getBotToken()));
      }
    }
  }

  /** @param {any} cq @param {Record<string, any>} [opts] */
  async function handleCallbackQuery(cq, { rpcBridge, formatRpcError } = {}) {
    const client = getClient?.();
    if (!client) return;
    const chatId = cq.message?.chat?.id ?? cq.from?.id;
    const userId = cq.from?.id;
    const data = String(cq.data || '');

    const hqMatch = data.match(/^hq:(a|r|c|b):(.+)$/);
    if (hqMatch) {
      await handleHostCallback(hqMatch[1], hqMatch[2], cq, chatId, userId);
      return;
    }

    const ntMatch = data.match(/^nt:(a|r):(.+)$/);
    if (ntMatch) {
      await handleNativeCallback(ntMatch[1], ntMatch[2], cq, chatId, rpcBridge, formatRpcError);
      return;
    }

    await client.answerCallbackQuery({ callbackQueryId: cq.id, text: t('approval.staleOrInvalid', {}, getLocale()) });
  }

  function clearAll() {
    hostApprovals.clear();
    nativeApprovals.clear();
    sentNativeKeys.clear();
  }

  return {
    handleHostApprovalRequested,
    handleHostApprovalResolved,
    syncPendingHostApprovals,
    handleNativeApprovalRequested,
    reconcileNativeApprovals,
    handleCallbackQuery,
    clearAll,
    getState: () => ({
      hostCount: hostApprovals.size,
      nativeCount: nativeApprovals.size
    })
  };
}

module.exports = {
  DEFAULT_CONFIRM_WINDOW_MS,
  DEFAULT_NATIVE_APPROVAL_TTL_MS,
  formatShortWorktreePath,
  formatRemainingTtl,
  isCriticalApproval,
  buildCriticalConfirmWarning,
  renderApprovalCard,
  formatResolvedResultLine,
  createApprovalManager
};
