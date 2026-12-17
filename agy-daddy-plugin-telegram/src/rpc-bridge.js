// @ts-check
'use strict';

const { t } = require('./i18n');

const DEFAULT_RPC_METADATA = Object.freeze({
  ideName: 'antigravity',
  extensionName: 'agy-daddy-plugin-telegram',
  locale: 'zh-CN'
});

const CONFIRM_INTERACTION_FIELDS = Object.freeze([
  'confirmCommand',
  'confirmBrowser',
  'confirmMcp',
  'confirmFileAccess',
  'confirmAction'
]);

function isPlainObject(v) {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}

function formatRpcError(err, locale = 'zh-CN') {
  const msg = String(err?.message || err || 'RPC_ERROR');
  if (/RPC_PERMISSION_DENIED|PERMISSION_DENIED|lacks rpc:write/i.test(msg)) {
    return t('err.rpcPermissionDenied', {}, locale);
  }
  return msg;
}

function normalizeRunStatus(raw) {
  const s = String(raw || '').toUpperCase();
  if (s.includes('RUNNING')) return 'running';
  if (s.includes('WAITING')) return 'waiting';
  if (s.includes('ERROR') || s.includes('FAILED')) return 'error';
  if (s.includes('CANCEL')) return 'cancelled';
  return 'idle';
}

function pickSessionTitle(summary = {}, id = '', locale = 'zh-CN') {
  const raw = typeof summary?.summary === 'string' && summary.summary.trim()
    ? summary.summary.trim()
    : (typeof summary?.title === 'string' && summary.title.trim() ? summary.title.trim() : '');
  return raw || (id ? t('notify.sessionNamed', { id: id.slice(0, 8) }, locale) : t('notify.sessionUnnamed', {}, locale));
}

function extractAssistantTextFromSteps(steps = [], minStepIndex = 0) {
  if (!Array.isArray(steps) || steps.length === 0) return '';
  let latestText = '';
  for (let i = Math.max(0, minStepIndex); i < steps.length; i++) {
    const step = steps[i];
    if (!isPlainObject(step)) continue;
    const type = String(step.type || '');
    if (type === 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' || isPlainObject(step.plannerResponse)) {
      const pr = step.plannerResponse || {};
      const candidate = typeof pr.modifiedResponse === 'string' && pr.modifiedResponse.trim()
        ? pr.modifiedResponse
        : (typeof pr.response === 'string' ? pr.response : '');
      if (candidate) {
        latestText = candidate;
      }
    }
  }
  return latestText;
}

function hasActiveRequestedInteraction(step) {
  if (!isPlainObject(step)) return false;
  const req = step.requestedInteraction?.interaction || step.requestedInteraction;
  return isPlainObject(req) && Object.keys(req).length > 0;
}

function findPendingApproval(steps = [], cascadeId = '', locale = 'zh-CN') {
  if (!Array.isArray(steps)) return null;
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i];
    if (!isPlainObject(step)) continue;
    const rawStatus = String(step.status || '').toUpperCase();
    const isPending = !rawStatus || rawStatus.includes('PENDING') || rawStatus.includes('WAITING');
    const alreadyAnswered = Array.isArray(step.completedInteractions) && step.completedInteractions.length > 0;
    if (!isPending || alreadyAnswered || !hasActiveRequestedInteraction(step)) continue;

    const reqInt = step.requestedInteraction?.interaction || step.requestedInteraction || {};
    const stepIndex = Number.isInteger(step.sourceTrajectoryStepInfo?.stepIndex)
      ? step.sourceTrajectoryStepInfo.stepIndex
      : (Number.isInteger(step.stepIndex) ? step.stepIndex : i);
    const trajectoryId = step.sourceTrajectoryStepInfo?.trajectoryId || cascadeId;

    let interactionType = 'permission';
    let summary = t('approval.nativeSummaryFallback', {}, locale);
    if (reqInt.runCommand !== undefined) {
      interactionType = 'runCommand';
      const cmd = reqInt.runCommand?.proposedCommandLine || step.runCommand?.commandLine || '';
      summary = cmd ? t('rpc.cmdSummary', { cmd }, locale) : t('rpc.cmdGeneric', {}, locale);
    } else if (reqInt.filePermission !== undefined) {
      interactionType = 'filePermission';
      const fp = reqInt.filePermission?.absolutePathUri || '';
      summary = fp ? t('rpc.filePermSummary', { path: fp }, locale) : t('rpc.filePermGeneric', {}, locale);
    } else {
      const matched = CONFIRM_INTERACTION_FIELDS.find((f) => reqInt[f] !== undefined);
      if (matched) {
        interactionType = matched;
        summary = t('rpc.confirmOp', { name: matched }, locale);
      }
    }

    return {
      cascadeId,
      trajectoryId,
      stepIndex,
      interactionType,
      summary,
      requestedInteraction: reqInt
    };
  }
  return null;
}

function normalizeConversationSummary(conv) {
  const runState = String(conv?.state?.runState || '').toUpperCase();
  let status = 'CASCADE_RUN_STATUS_IDLE';
  if (runState.includes('RUNNING') || runState.includes('CANCELLING')) {
    status = 'CASCADE_RUN_STATUS_RUNNING';
  } else if (runState.includes('WAITING') || runState.includes('PENDING')) {
    status = 'CASCADE_RUN_STATUS_WAITING_FOR_USER';
  } else if (runState.includes('ERROR') || runState.includes('FAILED')) {
    status = 'CASCADE_RUN_STATUS_ERROR';
  }
  const title = typeof conv?.annotations?.title === 'string' && conv.annotations.title.trim()
    ? conv.annotations.title.trim()
    : (typeof conv?.state?.summary === 'string' ? conv.state.summary.trim() : '');
  return {
    summary: title,
    title,
    status,
    stepCount: Number(conv?.state?.stepCount || 0),
    lastModifiedTime: String(conv?.state?.updateTime || conv?.metadata?.createTime || '')
  };
}

function createRpcBridge(rpc, { getLocale = () => 'zh-CN' } = {}) {
  function ensureRpc() {
    if (!rpc || typeof rpc.call !== 'function') {
      throw new Error(t('err.hostRpcUnavailable', {}, getLocale()));
    }
  }

  return {
    async listSessions(limit = 10) {
      ensureRpc();
      const resp = await rpc.call('GetAllCascadeTrajectories', {});
      const summaries = isPlainObject(resp?.trajectorySummaries) ? resp.trajectorySummaries : {};
      let entries = Object.entries(summaries);
      if (entries.length === 0) {
        const convRes = await rpc.call('product.v1.ConversationService/ListConversations', {
          pageSize: Math.max(20, limit),
          includeArchived: false
        }).catch(() => null);
        if (Array.isArray(convRes?.conversations)) {
          entries = convRes.conversations
            .filter((c) => typeof c?.id === 'string' && c.id.trim())
            .map((c) => [c.id.trim(), normalizeConversationSummary(c)]);
        }
      }
      return entries
        .map(([id, s]) => ({
          id,
          title: pickSessionTitle(s, id),
          status: normalizeRunStatus(s?.status),
          rawStatus: String(s?.status || ''),
          stepCount: Number(s?.stepCount || 0),
          lastModifiedTime: String(s?.lastModifiedTime || '')
        }))
        .sort((a, b) => b.lastModifiedTime.localeCompare(a.lastModifiedTime))
        .slice(0, limit);
    },

    async getSessionState(cascadeId) {
      ensureRpc();
      const [trajRes, stepsRes] = await Promise.all([
        rpc.call('GetAllCascadeTrajectories', {}),
        rpc.call('GetCascadeTrajectorySteps', { cascadeId })
      ]);
      const summaries = isPlainObject(trajRes?.trajectorySummaries) ? trajRes.trajectorySummaries : {};
      let summary = summaries[cascadeId] || null;
      if (!summary) {
        const convRes = await rpc.call('product.v1.ConversationService/ListConversations', {
          pageSize: 100,
          includeArchived: true
        }).catch(() => null);
        const matched = Array.isArray(convRes?.conversations)
          ? convRes.conversations.find((c) => String(c?.id || '').trim() === cascadeId)
          : null;
        if (matched) {
          summary = normalizeConversationSummary(matched);
        }
      }
      const steps = Array.isArray(stepsRes?.steps) ? stepsRes.steps : [];
      return {
        exists: Boolean(summary),
        id: cascadeId,
        title: pickSessionTitle(summary, cascadeId),
        status: normalizeRunStatus(summary?.status),
        rawStatus: String(summary?.status || ''),
        stepCount: Number(summary?.stepCount || steps.length || 0),
        steps
      };
    },

    async createSession(title) {
      ensureRpc();
      const params = {
        source: 'CORTEX_TRAJECTORY_SOURCE_CASCADE_CLIENT',
        metadata: { ...DEFAULT_RPC_METADATA }
      };
      const resp = await rpc.call('StartCascade', params);
      const cascadeId = resp?.cascadeId || '';
      return {
        ok: true,
        cascadeId,
        title: title ? String(title).trim() : (cascadeId ? t('notify.sessionNamed', { id: cascadeId.slice(0, 8) }, getLocale()) : t('rpc.sessionNew', {}, getLocale()))
      };
    },

/** @param {string} cascadeId @param {{ text?: string; images?: any[] }} [opts] */
    async sendUserMessage(cascadeId, { text, images = [] } = {}) {
      ensureRpc();
      const items = [];
      if (typeof text === 'string' && text.trim()) {
        items.push({ text: text.trim() });
      }
      const normImages = [];
      if (Array.isArray(images)) {
        for (const img of images) {
          if (isPlainObject(img) && img.mimeType && img.inlineData) {
            normImages.push({ mimeType: img.mimeType, inlineData: img.inlineData });
          }
        }
      }
      const params = {
        cascadeId,
        items,
        metadata: { ...DEFAULT_RPC_METADATA },
        ...(normImages.length > 0 ? { images: normImages } : {})
      };
      await rpc.call('SendUserCascadeMessage', params);
      return { ok: true, cascadeId };
    },

    async cancelSession(cascadeId) {
      ensureRpc();
      await rpc.call('CancelCascadeInvocation', { cascadeId });
      return { ok: true, cascadeId };
    },

    /** @param {string} cascadeId @param {number} stepIndex @param {string | boolean} [decision] @param {Record<string, any>} [payload] */
    async submitApproval(cascadeId, stepIndex, decision = 'allow', payload = {}) {
      ensureRpc();
      const allow = decision === true || decision === 'allow' || decision === 'approve';
      const stepsRes = await rpc.call('GetCascadeTrajectorySteps', { cascadeId });
      const steps = Array.isArray(stepsRes?.steps) ? stepsRes.steps : [];
      const pending = findPendingApproval(steps, cascadeId);
      const step = steps.find((s, idx) => {
        const idxVal = Number.isInteger(s?.sourceTrajectoryStepInfo?.stepIndex)
          ? s.sourceTrajectoryStepInfo.stepIndex
          : (Number.isInteger(s?.stepIndex) ? s.stepIndex : idx);
        return idxVal === stepIndex;
      }) || null;

      if (step) {
        const rawSt = String(step.status || '').toUpperCase();
        const nonPending = rawSt && !rawSt.includes('PENDING') && !rawSt.includes('WAITING');
        const alreadyAnswered = Array.isArray(step.completedInteractions) && step.completedInteractions.length > 0;
        if (nonPending || alreadyAnswered || !hasActiveRequestedInteraction(step)) {
          return { ok: true, alreadyResolved: true, cascadeId, stepIndex };
        }
      } else if (!pending && !payload?.requestedInteraction) {
        return { ok: true, alreadyResolved: true, cascadeId, stepIndex };
      }

      const reqInt = step?.requestedInteraction?.interaction
        || step?.requestedInteraction
        || payload?.requestedInteraction
        || pending?.requestedInteraction
        || {};
      const trajectoryId = step?.sourceTrajectoryStepInfo?.trajectoryId
        || payload?.trajectoryId
        || pending?.trajectoryId
        || cascadeId;

      let interactionType = 'permission';
      /** @type {Record<string, any>} */
      let interactionBody = { allow, scope: payload?.scope || 'PERMISSION_SCOPE_ONCE' };
      const matchedConfirm = CONFIRM_INTERACTION_FIELDS.find((f) => reqInt[f] !== undefined);
      if (matchedConfirm) {
        interactionType = matchedConfirm;
        interactionBody = { confirm: allow };
      } else if (reqInt.filePermission !== undefined) {
        interactionType = 'filePermission';
        interactionBody = {
          allow,
          scope: payload?.scope || 'PERMISSION_SCOPE_ONCE',
          absolutePathUri: reqInt.filePermission?.absolutePathUri || payload?.absolutePathUri || ''
        };
      } else if (reqInt.runCommand !== undefined || (reqInt.permission === undefined && step?.type === 'CORTEX_STEP_TYPE_RUN_COMMAND')) {
        interactionType = 'runCommand';
        const cmd = payload?.submittedCommandLine || reqInt.runCommand?.proposedCommandLine || step?.runCommand?.commandLine || '';
        interactionBody = { confirm: allow, ...(cmd ? { proposedCommandLine: cmd, submittedCommandLine: cmd } : {}) };
      }

      try {
        await rpc.call('HandleCascadeUserInteraction', {
          cascadeId,
          interaction: {
            trajectoryId,
            stepIndex,
            [interactionType]: interactionBody
          }
        });
      } catch (rpcErr) {
        const msg = String(rpcErr?.message || '');
        if (/no pending|already|not waiting|failed_precondition|invalid.*step|not awaiting/i.test(msg)) {
          return { ok: true, alreadyResolved: true, cascadeId, stepIndex, interactionType };
        }
        throw rpcErr;
      }

      return { ok: true, alreadyResolved: false, cascadeId, stepIndex, interactionType };
    }
  };
}

module.exports = {
  DEFAULT_RPC_METADATA,
  formatRpcError,
  normalizeRunStatus,
  pickSessionTitle,
  extractAssistantTextFromSteps,
  findPendingApproval,
  createRpcBridge
};
