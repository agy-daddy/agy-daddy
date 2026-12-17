// @ts-check
'use strict';

const crypto = require('node:crypto');
const { normalizeForkedFrom } = require('./workspace-org/worktree-discovery');

const DEFAULT_LIST_CONVERSATIONS_PAGE_SIZE = 100;
const DEFAULT_LIST_CONVERSATIONS_MAX_PAGES = 5;
const MAX_LIST_CONVERSATIONS_MAX_PAGES = 20;

function isConversationServiceUnsupportedError(msg = '') {
  return /unknown service|unknown method|unimplemented|not found.*method|404.*product\.v1\.ConversationService|method.*not allowed|rpc_method_blocked/i.test(String(msg || ''));
}

function normalizeNativeConversation(conv) {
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
  const workspaces = Array.isArray(conv?.metadata?.workspaces) ? conv.metadata.workspaces : undefined;
  return {
    summary: title,
    title,
    status,
    stepCount: Number(conv?.state?.stepCount || 0),
    lastModifiedTime: String(conv?.state?.updateTime || conv?.metadata?.createTime || ''),
    ...(workspaces ? { workspaces } : {})
  };
}

function mergeTrajectoryWithConversation(trajSummary, convSummary) {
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
  const ta = Date.parse(trajTime);
  const tb = Date.parse(convTime);
  let lastModifiedTime = trajTime || convTime;
  if (trajTime && convTime) {
    lastModifiedTime = (Number.isFinite(ta) && Number.isFinite(tb))
      ? (ta >= tb ? trajTime : convTime)
      : (trajTime.localeCompare(convTime) >= 0 ? trajTime : convTime);
  }
  const workspaces = Array.isArray(trajSummary.workspaces) && trajSummary.workspaces.length > 0
    ? trajSummary.workspaces
    : convSummary.workspaces;
  return {
    ...trajSummary,
    summary,
    title,
    status,
    stepCount: Math.max(Number(trajSummary.stepCount || 0), Number(convSummary.stepCount || 0)),
    lastModifiedTime,
    ...(workspaces ? { workspaces } : {})
  };
}

const CONFIRM_INTERACTION_FIELDS = [
  'approvalInteraction',
  'mcp',
  'openBrowserUrl',
  'executeBrowserJavaScript',
  'captureBrowserScreenshot',
  'clickBrowserPixel',
  'readUrlContent',
  'sendCommandInput',
  'filePermission',
  'runCommand',
  'permission'
];

function stripPlainText(text, maxLen = 120) {
  const s = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '';
  return s.length <= maxLen ? s : `${s.slice(0, Math.max(1, maxLen - 1))}…`;
}

function isRunningStatus(status) {
  const up = String(status || '').toUpperCase();
  return up.includes('RUNNING') || up.includes('GENERATING');
}

function isIdleStatus(status) {
  const up = String(status || '').toUpperCase();
  return up.includes('IDLE') || up.includes('DONE') || up.includes('COMPLETED');
}

function isErrorStatus(status) {
  const up = String(status || '').toUpperCase();
  return up.includes('ERROR') || up.includes('FAILED');
}

function isPendingStepStatus(status) {
  const up = String(status || '').toUpperCase();
  return up.includes('PENDING') || up.includes('WAITING');
}

function pickSessionTitle(summary = {}, cascadeId = '') {
  const raw = summary.summary || summary.title || summary.displayName || summary.name || '';
  const cleaned = stripPlainText(raw, 80);
  if (cleaned) return cleaned;
  return cascadeId ? `会话 ${cascadeId.slice(0, 8)}` : '未命名会话';
}

function buildApprovalFingerprint(interactionType, hintOrSummary = '') {
  const normalized = String(hintOrSummary || '')
    .replace(/\s+/g, ' ')
    .trim();
  return crypto
    .createHash('sha256')
    .update(`${String(interactionType || '')}|${normalized}`)
    .digest('hex')
    .slice(0, 16);
}

function inspectStepsForSignals(steps = [], startOffset = 0) {
  const list = Array.isArray(steps) ? steps : [];
  const baseOffset = Number.isFinite(Number(startOffset)) && Number(startOffset) >= 0
    ? Math.trunc(Number(startOffset))
    : 0;
  let approval = null;
  let userReply = null;
  let error = null;
  let lastPlannerDoneIdx = -1;

  for (let i = 0; i < list.length; i++) {
    const step = list[i];
    if (!step || typeof step !== 'object') continue;
    const globalIndex = baseOffset + i;
    const status = String(step.status || '').toUpperCase();
    const type = String(step.type || '').toUpperCase();
    const pending = isPendingStepStatus(status);
    const req = step.requestedInteraction?.interaction || step.requestedInteraction;

    if (pending && req && typeof req === 'object') {
      const matchedField = CONFIRM_INTERACTION_FIELDS.find((f) => req[f] !== undefined && req[f] !== null);
      if (matchedField) {
        const rawTarget =
          req.runCommand?.proposedCommandLine ||
          req.runCommand?.commandLine ||
          step.runCommand?.commandLine ||
          req.filePermission?.absolutePathUri ||
          req.openBrowserUrl?.url ||
          req.approvalInteraction?.summary ||
          '';
        const hint = stripPlainText(rawTarget, 100);
        const fingerprint = buildApprovalFingerprint(matchedField, rawTarget || matchedField);
        approval = {
          stepIndex: globalIndex,
          interactionType: matchedField,
          fingerprint,
          summary: hint ? `等待审批: ${hint}` : `等待审批 (${matchedField})`
        };
      } else if (req.askQuestion || req.userInput) {
        userReply = {
          stepIndex: globalIndex,
          summary: '等待用户回复'
        };
      }
    }

    if (
      pending &&
      type === 'CORTEX_STEP_TYPE_ASK_QUESTION' &&
      (!Array.isArray(step.completedInteractions) || step.completedInteractions.length === 0)
    ) {
      userReply = {
        stepIndex: globalIndex,
        summary: '等待用户回复'
      };
    }

    if (type === 'CORTEX_STEP_TYPE_ERROR_MESSAGE' || status.includes('ERROR')) {
      const errMsg = stripPlainText(step.errorMessage?.message || step.error || '', 120);
      error = {
        stepIndex: globalIndex,
        summary: errMsg || '会话执行异常'
      };
    }

    if (type === 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' && status.includes('DONE')) {
      lastPlannerDoneIdx = globalIndex;
    }
  }

  return {
    approval,
    userReply,
    error,
    lastPlannerDoneIdx,
    stepCount: list.length,
    startOffset: baseOffset
  };
}

async function mapWithConcurrency(items, concurrency, fn) {
  const limit = Math.max(1, Number(concurrency) || 4);
  const results = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await fn(items[idx], idx);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

class TaskEventMonitor {
  constructor(options = {}) {
    this.rpcTransport = options.rpcTransport || null;
    this.bus = options.bus || null;
    this.notificationManager = options.notificationManager || null;
    this.pollIntervalMs = Number.isFinite(Number(options.pollIntervalMs)) && Number(options.pollIntervalMs) >= 200
      ? Number(options.pollIntervalMs)
      : 2000;
    this.maxSeedStepFetches = Number.isFinite(Number(options.maxSeedStepFetches)) && Number(options.maxSeedStepFetches) >= 0
      ? Math.trunc(Number(options.maxSeedStepFetches))
      : 12;
    this.stepFetchConcurrency = Number.isFinite(Number(options.stepFetchConcurrency)) && Number(options.stepFetchConcurrency) >= 1
      ? Math.trunc(Number(options.stepFetchConcurrency))
      : 4;
    this.maxConversationPages = Number.isFinite(Number(options.maxConversationPages)) && Number(options.maxConversationPages) >= 1
      ? Math.min(MAX_LIST_CONVERSATIONS_MAX_PAGES, Math.trunc(Number(options.maxConversationPages)))
      : DEFAULT_LIST_CONVERSATIONS_MAX_PAGES;
    /** @type {boolean | null} */
    this._listConversationsSupported = null;
    this.maxDedupeEntries = 500;
    this.approvalLoopWindowMs = Number.isFinite(Number(options.approvalLoopWindowMs)) && Number(options.approvalLoopWindowMs) >= 0
      ? Math.trunc(Number(options.approvalLoopWindowMs))
      : 30_000;
    this.approvalLoopThreshold = Number.isFinite(Number(options.approvalLoopThreshold)) && Number(options.approvalLoopThreshold) >= 2
      ? Math.trunc(Number(options.approvalLoopThreshold))
      : 2;
    this.nowFn = typeof options.nowFn === 'function' ? options.nowFn : () => Date.now();
    this.seeded = false;
    this.running = false;
    this._timer = null;
    this._polling = false;
    this._sessionStates = new Map(); // cascadeId -> { status, stepCount, lastModifiedTime, approvalKey, userReplyKey, errorKey, lastPlannerDoneIdx, unseededSteps, title, workspaceUris }
    this._emittedKeys = new Set();
    this._emittedOrder = [];
    this._approvalLoopWindow = new Map(); // `${cascadeId}:${interactionType}:${fingerprint}` -> number[]
    this._sessionUpdateListeners = new Set();
    this.lastPollStatus = {
      ok: true,
      at: null,
      error: null,
      sessionCount: 0,
      stepFetchFailures: 0
    };
  }

  getStatus() {
    return {
      running: this.running,
      seeded: this.seeded,
      trackedSessions: this._sessionStates.size,
      lastPoll: { ...this.lastPollStatus }
    };
  }

  onSessionsUpdated(fn) {
    if (typeof fn !== 'function') return () => {};
    this._sessionUpdateListeners.add(fn);
    return () => {
      this._sessionUpdateListeners.delete(fn);
    };
  }

  getSessionStates() {
    const out = [];
    for (const [sessionId, state] of this._sessionStates.entries()) {
      out.push({
        sessionId,
        status: state.status,
        rawStatus: state.status,
        stepCount: state.stepCount,
        lastModifiedTime: state.lastModifiedTime,
        approvalKey: state.approvalKey,
        userReplyKey: state.userReplyKey,
        errorKey: state.errorKey,
        lastPlannerDoneIdx: state.lastPlannerDoneIdx,
        title: state.title || '',
        workspaceUris: Array.isArray(state.workspaceUris) ? [...state.workspaceUris] : []
      });
    }
    return out;
  }

  _notifySessionsUpdated(summary) {
    if (this._sessionUpdateListeners.size === 0) return;
    for (const fn of Array.from(this._sessionUpdateListeners)) {
      try {
        fn(summary);
      } catch {}
    }
  }

  start() {
    if (this.running) return;
    this.running = true;
    void this.pollOnce().catch(() => {});
    this._timer = setInterval(() => {
      void this.pollOnce().catch(() => {});
    }, this.pollIntervalMs);
    if (typeof this._timer.unref === 'function') {
      this._timer.unref();
    }
  }

  stop() {
    this.running = false;
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  }

  _markDedupe(dedupeKey) {
    if (this._emittedKeys.has(dedupeKey)) return false;
    this._emittedKeys.add(dedupeKey);
    this._emittedOrder.push(dedupeKey);
    if (this._emittedOrder.length > this.maxDedupeEntries) {
      const oldest = this._emittedOrder.shift();
      if (oldest) this._emittedKeys.delete(oldest);
    }
    return true;
  }

  emitEvent(rawEvent) {
    const event = {
      id: rawEvent.id || `evt_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      type: rawEvent.type,
      sessionId: String(rawEvent.sessionId || ''),
      title: String(rawEvent.title || ''),
      timestamp: rawEvent.timestamp || new Date().toISOString(),
      ...(rawEvent.summary ? { summary: String(rawEvent.summary) } : {}),
      ...(rawEvent.meta ? { meta: rawEvent.meta } : {})
    };
    if (this.bus && typeof this.bus.emitEvent === 'function') {
      try {
        this.bus.emitEvent('__host__', 'host.task.event', event);
      } catch {}
    }
    if (this.notificationManager && typeof this.notificationManager.dispatchEvent === 'function' && !rawEvent.suppressNotification) {
      // 异步触发推送，不阻塞轮询与主流程
      void Promise.resolve()
        .then(() => this.notificationManager.dispatchEvent(event))
        .catch(() => {});
    }
    return event;
  }

  async _fetchTrajectorySteps(cascadeId, summary) {
    if (!this.rpcTransport || typeof this.rpcTransport.call !== 'function') {
      return { ok: true, steps: [], startOffset: 0 };
    }
    const total = Number(summary?.stepCount);
    const hasWindow = Number.isFinite(total) && total > 40;
    const requestedStart = hasWindow ? Math.max(0, total - 40) : 0;
    const body = hasWindow
      ? { cascadeId, startIndex: requestedStart, endIndex: total }
      : { cascadeId };
    try {
      const resp = await this.rpcTransport.call('GetCascadeTrajectorySteps', body, { timeoutMs: 5000 });
      const steps = Array.isArray(resp?.steps)
        ? resp.steps
        : (Array.isArray(resp?.trajectory?.steps) ? resp.trajectory.steps : []);
      let startOffset = 0;
      if (Number.isFinite(Number(resp?.startIndex)) && Number(resp.startIndex) >= 0) {
        startOffset = Math.trunc(Number(resp.startIndex));
      } else if (hasWindow) {
        // 若 RPC/mock 忽略 startIndex 返回全量数组，则起点仍为 0；否则使用窗口起始步号
        startOffset = steps.length > (total - requestedStart) ? 0 : requestedStart;
      }
      return { ok: true, steps, startOffset };
    } catch (err) {
      return {
        ok: false,
        steps: [],
        startOffset: 0,
        error: String(err?.message || err || 'STEP_FETCH_FAILED')
      };
    }
  }

  async _listNativeConversations() {
    if (this._listConversationsSupported === false) return null;
    if (!this.rpcTransport || typeof this.rpcTransport.call !== 'function') return null;
    /** @type {any[]} */
    const all = [];
    const seenIds = new Set();
    const seenTokens = new Set();
    let pageToken = '';

    for (let page = 0; page < this.maxConversationPages; page += 1) {
      let res = null;
      try {
        res = await this.rpcTransport.call('product.v1.ConversationService/ListConversations', {
          pageSize: DEFAULT_LIST_CONVERSATIONS_PAGE_SIZE,
          includeArchived: false,
          ...(pageToken ? { pageToken } : {})
        }, { timeoutMs: 5000 });
      } catch (err) {
        if (isConversationServiceUnsupportedError(err?.message || '')) {
          this._listConversationsSupported = false;
        }
        return page === 0 ? null : all;
      }
      if (!Array.isArray(res?.conversations)) {
        return page === 0 ? null : all;
      }
      this._listConversationsSupported = true;
      for (const conv of res.conversations) {
        const cid = typeof conv?.id === 'string' ? conv.id.trim() : '';
        if (!cid || seenIds.has(cid)) continue;
        seenIds.add(cid);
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

  async pollOnce() {
    if (this._polling) return [];
    if (!this.rpcTransport || typeof this.rpcTransport.call !== 'function') return [];
    this._polling = true;
    const emitted = [];

    try {
      const [trajOutcome, nativeConvs] = await Promise.all([
        Promise.resolve()
          .then(() => this.rpcTransport.call('GetAllCascadeTrajectories', {}, { timeoutMs: 5000 }))
          .then((value) => ({ ok: true, value, err: null }), (err) => ({ ok: false, value: null, err })),
        this._listNativeConversations().catch(() => null)
      ]);
      if (!trajOutcome.ok && !Array.isArray(nativeConvs)) {
        throw trajOutcome.err;
      }
      const summaries = trajOutcome.ok && trajOutcome.value?.trajectorySummaries && typeof trajOutcome.value.trajectorySummaries === 'object'
        ? trajOutcome.value.trajectorySummaries
        : {};
      const subagentIds = new Set();
      /** @type {Map<string, any>} */
      const mergedById = new Map();
      for (const [cascadeId, summary] of Object.entries(summaries)) {
        if (!cascadeId || !summary || typeof summary !== 'object') continue;
        if (summary.isSubagent === true) {
          subagentIds.add(cascadeId);
          continue;
        }
        mergedById.set(cascadeId, summary);
      }
      if (Array.isArray(nativeConvs)) {
        for (const conv of nativeConvs) {
          const cid = typeof conv?.id === 'string' ? conv.id.trim() : '';
          if (!cid || subagentIds.has(cid)) continue;
          const parentId = typeof conv?.metadata?.parentConversationId === 'string' ? conv.metadata.parentConversationId.trim() : '';
          const rootId = typeof conv?.metadata?.rootConversationId === 'string' ? conv.metadata.rootConversationId.trim() : '';
          if ((parentId && parentId !== cid) || (rootId && rootId !== cid)) continue;
          const convSummary = normalizeNativeConversation(conv);
          mergedById.set(cid, mergeTrajectoryWithConversation(mergedById.get(cid) || null, convSummary));
        }
      }
      const validEntries = Array.from(mergedById.entries());

      const toFetch = [];
      if (!this.seeded) {
        const priority = [];
        const idle = [];
        for (const entry of validEntries) {
          const [, summary] = entry;
          const st = String(summary.status || 'CASCADE_RUN_STATUS_IDLE');
          if (isRunningStatus(st) || isPendingStepStatus(st) || isErrorStatus(st)) {
            priority.push(entry);
          } else {
            idle.push(entry);
          }
        }
        idle.sort((a, b) => String(b[1]?.lastModifiedTime || '').localeCompare(String(a[1]?.lastModifiedTime || '')));
        const idleBudget = Math.max(0, this.maxSeedStepFetches - priority.length);
        toFetch.push(...priority, ...idle.slice(0, idleBudget));
      } else {
        for (const entry of validEntries) {
          const [cascadeId, summary] = entry;
          const prev = this._sessionStates.get(cascadeId) || null;
          const rawStatus = String(summary.status || 'CASCADE_RUN_STATUS_IDLE');
          const stepCount = Number(summary.stepCount || 0);
          const lastModifiedTime = String(summary.lastModifiedTime || '');
          const changed = !prev ||
            prev.status !== rawStatus ||
            prev.stepCount !== stepCount ||
            prev.lastModifiedTime !== lastModifiedTime;
          if (changed || isRunningStatus(rawStatus) || isPendingStepStatus(rawStatus)) {
            toFetch.push(entry);
          }
        }
      }

      const fetchResults = new Map();
      let stepFetchFailures = 0;
      await mapWithConcurrency(toFetch, this.stepFetchConcurrency, async ([cascadeId, summary]) => {
        const res = await this._fetchTrajectorySteps(cascadeId, summary);
        if (!res.ok) stepFetchFailures++;
        fetchResults.set(cascadeId, res);
      });

      let statesChanged = false;
      const seenIds = new Set();
      for (const [cascadeId, summary] of validEntries) {
        seenIds.add(cascadeId);
        const prev = this._sessionStates.get(cascadeId) || null;
        const rawStatus = String(summary.status || 'CASCADE_RUN_STATUS_IDLE');
        const stepCount = Number(summary.stepCount || 0);
        const lastModifiedTime = String(summary.lastModifiedTime || '');
        const title = pickSessionTitle(summary, cascadeId);
        const workspaceUris = [];
        if (Array.isArray(summary.workspaces)) {
          for (const w of summary.workspaces) {
            const u = w?.workspaceFolderAbsoluteUri || w?.workspaceUri || '';
            if (typeof u === 'string' && u.trim()) workspaceUris.push(u.trim());
          }
        }
        if (typeof summary.workspaceUri === 'string' && summary.workspaceUri.trim()) {
          workspaceUris.push(summary.workspaceUri.trim());
        }
        if (typeof summary.workspacePath === 'string' && summary.workspacePath.trim()) {
          workspaceUris.push(summary.workspacePath.trim());
        }

        const fetched = fetchResults.get(cascadeId) || null;
        const signals = fetched?.ok ? inspectStepsForSignals(fetched.steps, fetched.startOffset) : null;
        const fetchFailed = Boolean(fetched && !fetched.ok);

        const nextApprovalKey = signals
          ? (signals.approval ? `${signals.approval.stepIndex}:${signals.approval.interactionType}` : null)
          : (prev?.approvalKey ?? null);
        const nextUserReplyKey = signals
          ? (signals.userReply ? `${signals.userReply.stepIndex}` : null)
          : (prev?.userReplyKey ?? null);
        const nextErrorKey = signals
          ? (signals.error
              ? `${signals.error.stepIndex}:${signals.error.summary}`
              : (isErrorStatus(rawStatus) ? `status:${rawStatus}:${stepCount}` : null))
          : (isErrorStatus(rawStatus) ? `status:${rawStatus}:${stepCount}` : (prev?.errorKey ?? null));

        const isColdBaselineError = Boolean(
          prev?.unseededSteps &&
          signals?.error &&
          signals.error.stepIndex < prev.stepCount
        );
        const isNewError = Boolean(
          nextErrorKey &&
          nextErrorKey !== prev?.errorKey &&
          !isColdBaselineError
        );

        if (this.seeded) {
          if (nextApprovalKey && nextApprovalKey !== prev?.approvalKey && signals?.approval) {
            const key = `${cascadeId}:waiting_approval:${nextApprovalKey}`;
            if (this._markDedupe(key)) {
              const fp = signals.approval.fingerprint || buildApprovalFingerprint(signals.approval.interactionType, signals.approval.summary);
              const loopKey = `${cascadeId}:${signals.approval.interactionType}:${fp}`;
              const nowMs = Number(this.nowFn()) || Date.now();
              const prevHits = this._approvalLoopWindow.get(loopKey) || [];
              const recentHits = this.approvalLoopWindowMs > 0
                ? prevHits.filter((ts) => (nowMs - ts) < this.approvalLoopWindowMs)
                : [];
              recentHits.push(nowMs);
              this._approvalLoopWindow.set(loopKey, recentHits);
              if (this._approvalLoopWindow.size > this.maxDedupeEntries) {
                const oldestLoopKey = this._approvalLoopWindow.keys().next().value;
                if (oldestLoopKey) this._approvalLoopWindow.delete(oldestLoopKey);
              }
              const repeatCount = recentHits.length;
              const loopDetected = repeatCount >= this.approvalLoopThreshold;
              emitted.push(this.emitEvent({
                type: 'waiting_approval',
                sessionId: cascadeId,
                title,
                summary: signals.approval.summary,
                suppressNotification: loopDetected,
                meta: {
                  interactionType: signals.approval.interactionType,
                  stepIndex: signals.approval.stepIndex,
                  fingerprint: fp,
                  repeatCount,
                  loopDetected
                }
              }));
            }
          }

          if (nextUserReplyKey && nextUserReplyKey !== prev?.userReplyKey && signals?.userReply) {
            const key = `${cascadeId}:waiting_user_reply:${nextUserReplyKey}`;
            if (this._markDedupe(key)) {
              emitted.push(this.emitEvent({
                type: 'waiting_user_reply',
                sessionId: cascadeId,
                title,
                summary: signals.userReply.summary
              }));
            }
          }

          if (isNewError) {
            const key = `${cascadeId}:error:${nextErrorKey}`;
            if (this._markDedupe(key)) {
              emitted.push(this.emitEvent({
                type: 'error',
                sessionId: cascadeId,
                title,
                summary: signals?.error?.summary || '会话执行出错'
              }));
            }
          }

          const wasRunning = Boolean(prev && isRunningStatus(prev.status));
          const nowIdle = isIdleStatus(rawStatus);
          const prevPlannerIdx = prev?.lastPlannerDoneIdx;
          const hasNewPlannerReply = Boolean(
            signals &&
            signals.lastPlannerDoneIdx >= 0 &&
            (prevPlannerIdx === undefined ||
              (prevPlannerIdx === null
                ? signals.lastPlannerDoneIdx >= (prev?.stepCount ?? 0)
                : signals.lastPlannerDoneIdx > prevPlannerIdx))
          );
          const suppressedByFreshError = Boolean(
            isNewError &&
            !hasNewPlannerReply &&
            (!signals?.error || signals.error.stepIndex > signals.lastPlannerDoneIdx)
          );

          if (nowIdle && !nextApprovalKey && !nextUserReplyKey && !suppressedByFreshError && (wasRunning || (prev && hasNewPlannerReply))) {
            const turnStamp = `${stepCount}:${signals?.lastPlannerDoneIdx ?? prevPlannerIdx ?? -1}`;
            const key = `${cascadeId}:turn_completed:${turnStamp}`;
            if (this._markDedupe(key)) {
              emitted.push(this.emitEvent({
                type: 'turn_completed',
                sessionId: cascadeId,
                title,
                summary: '会话回合已结束'
              }));
            }
          }
        }

        let nextPlannerDoneIdx = prev?.lastPlannerDoneIdx ?? null;
        if (signals) {
          const base = typeof prev?.lastPlannerDoneIdx === 'number' ? prev.lastPlannerDoneIdx : -1;
          nextPlannerDoneIdx = Math.max(base, signals.lastPlannerDoneIdx);
        } else if (!this.seeded && !fetched && !fetchFailed) {
          // 首次建基线跳过冷历史会话时标记为未拉步骤基线，避免后续跨轮询漏发或误报历史 error
          nextPlannerDoneIdx = null;
        }

        const nextState = {
          status: rawStatus,
          stepCount,
          lastModifiedTime,
          approvalKey: nextApprovalKey,
          userReplyKey: nextUserReplyKey,
          errorKey: nextErrorKey,
          lastPlannerDoneIdx: nextPlannerDoneIdx,
          unseededSteps: signals ? false : Boolean(prev?.unseededSteps || (!this.seeded && !fetched)),
          title,
          forkedFrom: normalizeForkedFrom(summary),
          workspaceUris: Array.from(new Set(workspaceUris))
        };
        if (
          !prev ||
          prev.status !== nextState.status ||
          prev.approvalKey !== nextState.approvalKey ||
          prev.errorKey !== nextState.errorKey ||
          prev.lastPlannerDoneIdx !== nextState.lastPlannerDoneIdx ||
          JSON.stringify(prev.forkedFrom || null) !== JSON.stringify(nextState.forkedFrom || null) ||
          JSON.stringify(prev.workspaceUris || []) !== JSON.stringify(nextState.workspaceUris)
        ) {
          statesChanged = true;
        }
        this._sessionStates.set(cascadeId, nextState);
      }

      for (const existingId of Array.from(this._sessionStates.keys())) {
        if (!seenIds.has(existingId)) {
          this._sessionStates.delete(existingId);
          statesChanged = true;
        }
      }

      if (!this.seeded) {
        this.seeded = true;
      }
      if (statesChanged || emitted.length > 0) {
        this._notifySessionsUpdated({ sessionCount: validEntries.length, emittedCount: emitted.length });
      }
      this.lastPollStatus = {
        ok: true,
        at: new Date().toISOString(),
        error: stepFetchFailures > 0 ? `STEP_FETCH_PARTIAL_FAILURE (${stepFetchFailures})` : null,
        sessionCount: validEntries.length,
        stepFetchFailures
      };
      return emitted;
    } catch (err) {
      this.lastPollStatus = {
        ok: false,
        at: new Date().toISOString(),
        error: String(err?.message || err || 'RPC_POLL_FAILED'),
        sessionCount: 0,
        stepFetchFailures: 0
      };
      return [];
    } finally {
      this._polling = false;
    }
  }
}

module.exports = {
  TaskEventMonitor,
  inspectStepsForSignals,
  pickSessionTitle
};
