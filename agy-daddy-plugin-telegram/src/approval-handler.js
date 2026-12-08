'use strict';

const { redactToken } = require('./telegram-api');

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

function formatRemainingTtl(expiresAt, nowMs = Date.now()) {
  if (!expiresAt) return '';
  const expMs = Date.parse(expiresAt);
  if (!Number.isFinite(expMs)) return '';
  const diffMs = expMs - nowMs;
  if (diffMs <= 0) return '已超时';
  const totalSec = Math.ceil(diffMs / 1000);
  if (totalSec < 60) return `${totalSec} 秒`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return secs > 0 ? `${mins} 分 ${secs} 秒` : `${mins} 分钟`;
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

function buildCriticalConfirmWarning(record = {}) {
  const actionType = String(record?.actionType || '').trim();
  const payload = (record?.payload && typeof record.payload === 'object') ? record.payload : {};

  if (actionType === 'git.push.rollback') {
    return '⚠️ 即将执行远端推送回滚（可能改写远端历史），请再次确认';
  }
  if (actionType === 'git.push') {
    if (payload.force === true || payload.forceWithLease === true) {
      return '⚠️ 即将强制覆盖远端历史，请再次确认';
    }
    const branch = String(payload.branch || payload.targetBranch || '').trim();
    if (branch === 'main' || branch === 'master') {
      return `⚠️ 即将直接推送到受保护分支 ${branch}，请再次确认`;
    }
  }
  if (actionType === 'git.removeWorktree' || actionType === 'worktree.remove') {
    return '⚠️ 该 Worktree 存在未提交/未推送改动或强制删除，数据可能丢失，请再次确认';
  }
  if (actionType === 'github.mergePull') {
    return '⚠️ PR 检查尚未全绿，强制合并存在风险，请再次确认';
  }
  return '⚠️ 该操作属于极高危动作，请再次确认后果后执行';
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
  nowMs = Date.now()
} = {}) {
  const lines = [];
  if (kind === 'host') {
    lines.push(critical ? '🚨 [Agy-Daddy] 极高危操作审批（需二次确认）' : '⚠️ [Agy-Daddy] 高危操作审批');
    if (title) lines.push(`标题: ${title}`);
    if (actionType) {
      const riskLabel = critical ? 'critical (极高危)' : (riskLevel || 'high');
      lines.push(`动作: ${actionType} [${riskLabel}]`);
    }
    if (summary && summary !== title) {
      lines.push(`摘要: ${summary}`);
    }
    const shortPath = formatShortWorktreePath(worktreePath);
    if (shortPath) {
      lines.push(`工作区: ${shortPath}`);
    }
    const ttlText = formatRemainingTtl(expiresAt, nowMs);
    if (ttlText) {
      lines.push(`剩余有效期: ${ttlText}`);
    }
  } else {
    lines.push('⚠️ [Agy-Daddy] 工具审批请求');
    if (sessionId) {
      lines.push(`会话: ${String(sessionId).slice(0, 8)}`);
    }
    lines.push(`操作: ${summary || title || '需要确认'}`);
  }
  return redactToken(lines.join('\n'), botToken);
}

function formatResolvedResultLine(recordOrOutcome = {}) {
  const status = String(recordOrOutcome?.status || recordOrOutcome?.decision || '').trim().toLowerCase();
  const channel = String(recordOrOutcome?.resolution?.channel || recordOrOutcome?.channel || '').trim();
  const channelSuffix = channel ? `（来源: ${channel}）` : '';

  if (status === 'approved' || status === 'allow') {
    return `✅ 已批准${channelSuffix}`;
  }
  if (status === 'rejected' || status === 'deny') {
    return `❌ 已拒绝${channelSuffix}`;
  }
  if (status === 'expired') {
    return '⏱ 已超时自动拒绝 (fail-closed)';
  }
  if (status === 'cancelled') {
    return '🚫 已取消';
  }
  return 'ℹ️ 该审批已在其他端处理';
}

function buildHostInitialKeyboard(entry) {
  const id = entry.approvalId;
  return {
    inline_keyboard: [[
      {
        text: entry.critical ? '⚠️ 批准（需二次确认）' : '✅ 批准 / Approve',
        callback_data: `hq:a:${id}`
      },
      {
        text: entry.critical ? '❌ 拒绝' : '❌ 拒绝 / Reject',
        callback_data: `hq:r:${id}`
      }
    ]]
  };
}

function buildHostConfirmKeyboard(entry) {
  const id = entry.approvalId;
  return {
    inline_keyboard: [[
      { text: '🔴 确认执行', callback_data: `hq:c:${id}` },
      { text: '↩️ 返回取消', callback_data: `hq:b:${id}` }
    ]]
  };
}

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

  async function dismissMessage(entry, resultLine) {
    const client = getClient?.();
    if (!client || !entry?.chatId || !entry?.messageId) return;
    const text = redactToken(`${entry.baseText}\n\n审批结果: ${resultLine}`, getBotToken());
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
      nowMs: nowFn()
    });

    const entry = {
      approvalId: id,
      chatId,
      messageId: null,
      baseText,
      record,
      critical,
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
      replyMarkup: buildHostInitialKeyboard(entry)
    });

    if (!sent?.ok) {
      hostApprovals.delete(id);
      return false;
    }

    entry.messageId = sent.result?.message_id ?? null;
    if (entry.status !== 'pending' && !entry.dismissed && entry.messageId) {
      entry.dismissed = true;
      await dismissMessage(entry, formatResolvedResultLine(entry.resolvedRecord || { status: entry.status }));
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
    await dismissMessage(entry, formatResolvedResultLine(record));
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
        text: '宿主不支持审批接口',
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

      const label = decision === 'approved' ? '✅ 已批准' : '❌ 已拒绝';
      await client.answerCallbackQuery({ callbackQueryId: cq.id, text: label });

      if (!entry.dismissed) {
        entry.dismissed = true;
        const resultLine = formatResolvedResultLine(resolved || { status: decision, resolution: { channel: 'telegram' } });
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

        await client.answerCallbackQuery({ callbackQueryId: cq.id, text: 'ℹ️ 该审批已在其他端处理' });
        if (!entry.dismissed) {
          entry.dismissed = true;
          const resultLine = latest ? formatResolvedResultLine(latest) : 'ℹ️ 该审批已在其他端处理';
          await dismissMessage(entry, resultLine);
        }
        return;
      }

      await client.answerCallbackQuery({ callbackQueryId: cq.id, text: '审批提交失败', showAlert: true });
      if (typeof sendSafeText === 'function') {
        await sendSafeText(chatId, redactToken(`❌ 审批提交失败: ${err?.message || err}`, getBotToken()));
      }
    }
  }

  async function handleHostCallback(action, approvalId, cq, chatId, userId) {
    const client = getClient?.();
    if (!client) return;
    const entry = hostApprovals.get(approvalId);
    if (!entry || entry.status !== 'pending') {
      await client.answerCallbackQuery({ callbackQueryId: cq.id, text: '该审批已处理或已失效' });
      return;
    }

    if (action === 'r') {
      entry.confirmPending = null;
      await submitHostResolution(entry, 'rejected', cq, userId, chatId);
      return;
    }

    if (action === 'b') {
      entry.confirmPending = null;
      if (entry.messageId) {
        await client.editMessageText({
          chatId: entry.chatId,
          messageId: entry.messageId,
          text: entry.baseText,
          replyMarkup: buildHostInitialKeyboard(entry)
        });
      }
      await client.answerCallbackQuery({ callbackQueryId: cq.id, text: '已返回首屏' });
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
        await client.answerCallbackQuery({ callbackQueryId: cq.id, text: '该审批已处理或已失效' });
        return;
      }

      entry.confirmPending = { expiresAt: confirmExpiresAt };
      const warning = buildCriticalConfirmWarning(entry.record);
      const confirmText = redactToken(`${entry.baseText}\n\n${warning}`, getBotToken());
      if (entry.messageId) {
        await client.editMessageText({
          chatId: entry.chatId,
          messageId: entry.messageId,
          text: confirmText,
          replyMarkup: buildHostConfirmKeyboard(entry)
        });
      }
      await client.answerCallbackQuery({ callbackQueryId: cq.id, text: '请再次确认极高危操作' });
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
        if (entry.messageId) {
          await client.editMessageText({
            chatId: entry.chatId,
            messageId: entry.messageId,
            text: entry.baseText,
            replyMarkup: buildHostInitialKeyboard(entry)
          });
        }
        await client.answerCallbackQuery({ callbackQueryId: cq.id, text: '二次确认已过期，请重新点击批准' });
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

    const nativeId = `nt_${++nativeSeq}`;
    const baseText = renderApprovalCard({
      kind: 'native',
      sessionId: approval.cascadeId,
      summary: approval.summary,
      botToken: getBotToken(),
      nowMs: nowFn()
    });

    const entry = {
      id: nativeId,
      chatId,
      messageId: null,
      baseText,
      cascadeId: approval.cascadeId,
      trajectoryId: approval.trajectoryId || approval.cascadeId,
      stepIndex: approval.stepIndex,
      summary: approval.summary || '工具操作需要审批',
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
          { text: '✅ 批准 / Approve', callback_data: `nt:a:${nativeId}` },
          { text: '❌ 拒绝 / Reject', callback_data: `nt:r:${nativeId}` }
        ]]
      }
    });

    if (sent?.ok) {
      entry.messageId = sent.result?.message_id ?? null;
    }
    return Boolean(sent?.ok);
  }

  async function reconcileNativeApprovals(cascadeId, currentPendingApproval = null) {
    for (const entry of nativeApprovals.values()) {
      if (entry.cascadeId !== cascadeId || entry.resolved || entry.dismissed) continue;
      if (currentPendingApproval && currentPendingApproval.stepIndex === entry.stepIndex) continue;
      entry.resolved = true;
      entry.dismissed = true;
      await dismissMessage(entry, 'ℹ️ 该审批已在其他端处理');
    }
  }

  async function handleNativeCallback(action, nativeId, cq, chatId, rpcBridge, formatRpcError) {
    const client = getClient?.();
    if (!client) return;
    const entry = nativeApprovals.get(nativeId);
    const expired = !entry || entry.resolved || (nowFn() - entry.createdAt > nativeTtlMs);
    if (expired) {
      await client.answerCallbackQuery({ callbackQueryId: cq.id, text: '该审批已处理或已失效' });
      return;
    }

    const decision = action === 'a' ? 'allow' : 'deny';
    entry.resolved = true;
    try {
      const res = await rpcBridge.submitApproval(entry.cascadeId, entry.stepIndex, decision, {
        trajectoryId: entry.trajectoryId
      });
      const label = res.alreadyResolved
        ? 'ℹ️ 该审批已在其他端处理'
        : (decision === 'allow' ? '✅ 已批准' : '❌ 已拒绝');
      await client.answerCallbackQuery({ callbackQueryId: cq.id, text: label });
      const msgId = cq.message?.message_id || entry.messageId;
      if (msgId && !entry.dismissed) {
        entry.dismissed = true;
        entry.messageId = msgId;
        await dismissMessage(entry, label);
      }
    } catch (err) {
      entry.resolved = false;
      await client.answerCallbackQuery({ callbackQueryId: cq.id, text: '审批提交失败', showAlert: true });
      if (typeof sendSafeText === 'function') {
        await sendSafeText(chatId, redactToken(`❌ 审批提交失败: ${formatRpcError(err)}`, getBotToken()));
      }
    }
  }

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

    await client.answerCallbackQuery({ callbackQueryId: cq.id, text: '该审批已处理或已失效' });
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
