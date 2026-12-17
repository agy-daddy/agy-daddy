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

const DEFAULT_LIST_CONVERSATIONS_PAGE_SIZE = 100;
const DEFAULT_LIST_CONVERSATIONS_MAX_PAGES = 5;
const MAX_LIST_CONVERSATIONS_MAX_PAGES = 20;

function isConversationServiceUnsupportedError(msg = '') {
  return /unknown service|unknown method|unimplemented|not found.*method|404.*product\.v1\.ConversationService|method.*not allowed|rpc_method_blocked/i.test(String(msg || ''));
}

function compareIsoTimeDesc(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  const ta = Date.parse(sa);
  const tb = Date.parse(sb);
  const aValid = Number.isFinite(ta);
  const bValid = Number.isFinite(tb);
  if (aValid && bValid && ta !== tb) {
    return tb - ta;
  }
  return sb.localeCompare(sa);
}

function mergeSummaryWithConversation(trajSummary, convSummary) {
  if (!trajSummary) return convSummary;
  if (!convSummary) return trajSummary;
  const convRunning = convSummary.status === 'CASCADE_RUN_STATUS_RUNNING';
  const status = convRunning ? convSummary.status : (trajSummary.status || convSummary.status);
  const summary = typeof trajSummary.summary === 'string' && trajSummary.summary.trim()
    ? trajSummary.summary
    : convSummary.summary;
  const title = typeof trajSummary.title === 'string' && trajSummary.title.trim()
    ? trajSummary.title
    : convSummary.title;
  const trajTime = String(trajSummary.lastModifiedTime || '');
  const convTime = String(convSummary.lastModifiedTime || '');
  const lastModifiedTime = !trajTime
    ? convTime
    : (!convTime ? trajTime : (compareIsoTimeDesc(trajTime, convTime) <= 0 ? trajTime : convTime));
  return {
    ...trajSummary,
    summary,
    title,
    status,
    stepCount: Math.max(Number(trajSummary.stepCount || 0), Number(convSummary.stepCount || 0)),
    lastModifiedTime
  };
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
  /** @type {boolean | null} */
  let listConversationsSupported = null;
  /** @type {boolean | null} */
  let getConversationSupported = null;

  function ensureRpc() {
    if (!rpc || typeof rpc.call !== 'function') {
      throw new Error(t('err.hostRpcUnavailable', {}, getLocale()));
    }
  }

  async function listNativeConversations({ includeArchived = false, maxPages = DEFAULT_LIST_CONVERSATIONS_MAX_PAGES } = {}) {
    if (listConversationsSupported === false) return null;
    const pageCap = Math.max(
      1,
      Math.min(MAX_LIST_CONVERSATIONS_MAX_PAGES, Math.trunc(Number(maxPages) || DEFAULT_LIST_CONVERSATIONS_MAX_PAGES))
    );
    /** @type {any[]} */
    const all = [];
    const seenIds = new Set();
    const seenTokens = new Set();
    let pageToken = '';

    for (let page = 0; page < pageCap; page += 1) {
      let res = null;
      try {
        res = await rpc.call('product.v1.ConversationService/ListConversations', {
          pageSize: DEFAULT_LIST_CONVERSATIONS_PAGE_SIZE,
          includeArchived: Boolean(includeArchived),
          ...(pageToken ? { pageToken } : {})
        });
      } catch (err) {
        if (isConversationServiceUnsupportedError(err?.message || '')) {
          listConversationsSupported = false;
        }
        return page === 0 ? null : all;
      }
      if (!Array.isArray(res?.conversations)) {
        return page === 0 ? null : all;
      }
      listConversationsSupported = true;
      for (const conv of res.conversations) {
        const id = typeof conv?.id === 'string' ? conv.id.trim() : '';
        if (!id || seenIds.has(id)) continue;
        seenIds.add(id);
        all.push(conv);
      }
      const nextToken = typeof res?.nextPageToken === 'string' ? res.nextPageToken.trim() : '';
      if (!nextToken || res.conversations.length === 0 || seenTokens.has(nextToken)) {
        break;
      }
      seenTokens.add(nextToken);
      pageToken = nextToken;
    }
    return all;
  }

  async function getNativeConversation(cascadeId) {
    if (getConversationSupported === false || !cascadeId) return null;
    try {
      const res = await rpc.call('product.v1.ConversationService/GetConversation', {
        conversationId: cascadeId
      });
      const conv = isPlainObject(res?.conversation) ? res.conversation : res;
      if (isPlainObject(conv) && String(conv.id || '').trim() === cascadeId) {
        getConversationSupported = true;
        return conv;
      }
      return null;
    } catch (err) {
      if (isConversationServiceUnsupportedError(err?.message || '')) {
        getConversationSupported = false;
      }
      return null;
    }
  }

  return {
    async listSessions(limit = 10) {
      ensureRpc();
      const parsedLimit = Number.isFinite(Number(limit)) && Number(limit) > 0
        ? Math.floor(Number(limit))
        : 10;
      const maxPages = Math.max(
        DEFAULT_LIST_CONVERSATIONS_MAX_PAGES,
        Math.ceil(parsedLimit / DEFAULT_LIST_CONVERSATIONS_PAGE_SIZE)
      );
      const [trajOutcome, nativeConvs] = await Promise.all([
        Promise.resolve()
          .then(() => rpc.call('GetAllCascadeTrajectories', {}))
          .then((value) => ({ ok: true, value, err: null }), (err) => ({ ok: false, value: null, err })),
        listNativeConversations({ includeArchived: false, maxPages }).catch(() => null)
      ]);
      if (!trajOutcome.ok && !Array.isArray(nativeConvs)) {
        throw trajOutcome.err;
      }
      const summaries = trajOutcome.ok && isPlainObject(trajOutcome.value?.trajectorySummaries)
        ? trajOutcome.value.trajectorySummaries
        : {};
      /** @type {Map<string, any>} */
      const mergedById = new Map();
      for (const [id, summary] of Object.entries(summaries)) {
        if (!id || !isPlainObject(summary)) continue;
        mergedById.set(id, summary);
      }
      if (Array.isArray(nativeConvs)) {
        for (const conv of nativeConvs) {
          const id = typeof conv?.id === 'string' ? conv.id.trim() : '';
          if (!id) continue;
          const convSummary = normalizeConversationSummary(conv);
          mergedById.set(id, mergeSummaryWithConversation(mergedById.get(id) || null, convSummary));
        }
      }
      return Array.from(mergedById.entries())
        .map(([id, s]) => ({
          id,
          title: pickSessionTitle(s, id),
          status: normalizeRunStatus(s?.status),
          rawStatus: String(s?.status || ''),
          stepCount: Number(s?.stepCount || 0),
          lastModifiedTime: String(s?.lastModifiedTime || '')
        }))
        .sort((a, b) => compareIsoTimeDesc(a.lastModifiedTime, b.lastModifiedTime))
        .slice(0, parsedLimit);
    },

    async getSessionState(cascadeId) {
      ensureRpc();
      const [trajOutcome, stepsRes] = await Promise.all([
        Promise.resolve()
          .then(() => rpc.call('GetAllCascadeTrajectories', {}))
          .then((value) => ({ ok: true, value, err: null }), (err) => ({ ok: false, value: null, err })),
        rpc.call('GetCascadeTrajectorySteps', { cascadeId })
      ]);
      const summaries = trajOutcome.ok && isPlainObject(trajOutcome.value?.trajectorySummaries)
        ? trajOutcome.value.trajectorySummaries
        : {};
      let summary = summaries[cascadeId] || null;
      if (!summary) {
        const directConv = await getNativeConversation(cascadeId);
        if (directConv) {
          summary = normalizeConversationSummary(directConv);
        } else {
          const nativeConvs = await listNativeConversations({
            includeArchived: true,
            maxPages: DEFAULT_LIST_CONVERSATIONS_MAX_PAGES
          }).catch(() => null);
          const matched = Array.isArray(nativeConvs)
            ? nativeConvs.find((c) => String(c?.id || '').trim() === cascadeId)
            : null;
          if (matched) {
            summary = normalizeConversationSummary(matched);
          }
        }
      }
      if (!summary && !trajOutcome.ok && getConversationSupported === false && listConversationsSupported === false) {
        throw trajOutcome.err;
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
