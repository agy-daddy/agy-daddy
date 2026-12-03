'use strict';

const crypto = require('node:crypto');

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

function inspectStepsForSignals(steps = []) {
  const list = Array.isArray(steps) ? steps : [];
  let approval = null;
  let userReply = null;
  let error = null;
  let lastPlannerDoneIdx = -1;

  for (let i = 0; i < list.length; i++) {
    const step = list[i];
    if (!step || typeof step !== 'object') continue;
    const status = String(step.status || '').toUpperCase();
    const type = String(step.type || '').toUpperCase();
    const pending = isPendingStepStatus(status);
    const req = step.requestedInteraction?.interaction || step.requestedInteraction;

    if (pending && req && typeof req === 'object') {
      const matchedField = CONFIRM_INTERACTION_FIELDS.find((f) => req[f] !== undefined && req[f] !== null);
      if (matchedField) {
        const hint = stripPlainText(
          req.runCommand?.commandLine || req.approvalInteraction?.summary || '',
          100
        );
        approval = {
          stepIndex: i,
          interactionType: matchedField,
          summary: hint ? `等待审批: ${hint}` : `等待审批 (${matchedField})`
        };
      } else if (req.askQuestion || req.userInput) {
        userReply = {
          stepIndex: i,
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
        stepIndex: i,
        summary: '等待用户回复'
      };
    }

    if (type === 'CORTEX_STEP_TYPE_ERROR_MESSAGE' || status.includes('ERROR')) {
      const errMsg = stripPlainText(step.errorMessage?.message || step.error || '', 120);
      error = {
        stepIndex: i,
        summary: errMsg || '会话执行异常'
      };
    }

    if (type === 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' && status.includes('DONE')) {
      lastPlannerDoneIdx = i;
    }
  }

  return {
    approval,
    userReply,
    error,
    lastPlannerDoneIdx,
    stepCount: list.length
  };
}

class TaskEventMonitor {
  constructor(options = {}) {
    this.rpcTransport = options.rpcTransport || null;
    this.bus = options.bus || null;
    this.notificationManager = options.notificationManager || null;
    this.pollIntervalMs = Number.isFinite(Number(options.pollIntervalMs)) && Number(options.pollIntervalMs) >= 200
      ? Number(options.pollIntervalMs)
      : 2000;
    this.maxDedupeEntries = 500;
    this.seeded = false;
    this.running = false;
    this._timer = null;
    this._polling = false;
    this._sessionStates = new Map(); // cascadeId -> { status, stepCount, lastModifiedTime, approvalKey, userReplyKey, errorKey, lastPlannerDoneIdx }
    this._emittedKeys = new Set();
    this._emittedOrder = [];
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
    if (this.notificationManager && typeof this.notificationManager.dispatchEvent === 'function') {
      // 异步触发推送，不阻塞轮询与主流程
      void Promise.resolve()
        .then(() => this.notificationManager.dispatchEvent(event))
        .catch(() => {});
    }
    return event;
  }

  async _fetchTrajectorySteps(cascadeId, summary) {
    if (!this.rpcTransport || typeof this.rpcTransport.call !== 'function') return [];
    const total = Number(summary?.stepCount);
    const body = Number.isFinite(total) && total > 40
      ? { cascadeId, startIndex: Math.max(0, total - 40), endIndex: total }
      : { cascadeId };
    try {
      const resp = await this.rpcTransport.call('GetCascadeTrajectorySteps', body, { timeoutMs: 5000 });
      if (Array.isArray(resp?.steps)) return resp.steps;
      if (Array.isArray(resp?.trajectory?.steps)) return resp.trajectory.steps;
    } catch {}
    return [];
  }

  async pollOnce() {
    if (this._polling) return [];
    if (!this.rpcTransport || typeof this.rpcTransport.call !== 'function') return [];
    this._polling = true;
    const emitted = [];

    try {
      const resp = await this.rpcTransport.call('GetAllCascadeTrajectories', {}, { timeoutMs: 5000 });
      const summaries = resp?.trajectorySummaries && typeof resp.trajectorySummaries === 'object'
        ? resp.trajectorySummaries
        : {};
      const entries = Object.entries(summaries);

      for (const [cascadeId, summary] of entries) {
        if (!cascadeId || !summary || typeof summary !== 'object') continue;
        if (summary.isSubagent === true) continue;

        const prev = this._sessionStates.get(cascadeId) || null;
        const rawStatus = String(summary.status || 'CASCADE_RUN_STATUS_IDLE');
        const stepCount = Number(summary.stepCount || 0);
        const lastModifiedTime = String(summary.lastModifiedTime || '');
        const title = pickSessionTitle(summary, cascadeId);

        const changed = !prev ||
          prev.status !== rawStatus ||
          prev.stepCount !== stepCount ||
          prev.lastModifiedTime !== lastModifiedTime;

        let signals = null;
        if (!this.seeded || changed || isRunningStatus(rawStatus) || isPendingStepStatus(rawStatus)) {
          const steps = await this._fetchTrajectorySteps(cascadeId, summary);
          signals = inspectStepsForSignals(steps);
        }

        const nextApprovalKey = signals?.approval
          ? `${signals.approval.stepIndex}:${signals.approval.interactionType}`
          : null;
        const nextUserReplyKey = signals?.userReply
          ? `${signals.userReply.stepIndex}`
          : null;
        const nextErrorKey = signals?.error
          ? `${signals.error.stepIndex}:${signals.error.summary}`
          : (isErrorStatus(rawStatus) ? `status:${rawStatus}:${stepCount}` : null);

        if (this.seeded) {
          if (nextApprovalKey && nextApprovalKey !== prev?.approvalKey) {
            const key = `${cascadeId}:waiting_approval:${nextApprovalKey}`;
            if (this._markDedupe(key)) {
              emitted.push(this.emitEvent({
                type: 'waiting_approval',
                sessionId: cascadeId,
                title,
                summary: signals.approval.summary,
                meta: { interactionType: signals.approval.interactionType }
              }));
            }
          }

          if (nextUserReplyKey && nextUserReplyKey !== prev?.userReplyKey) {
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

          if (nextErrorKey && nextErrorKey !== prev?.errorKey) {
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

          const wasRunning = prev && isRunningStatus(prev.status);
          const nowIdle = isIdleStatus(rawStatus);
          const hasNewPlannerReply = Boolean(
            signals &&
            signals.lastPlannerDoneIdx >= 0 &&
            (prev?.lastPlannerDoneIdx === undefined || signals.lastPlannerDoneIdx > prev.lastPlannerDoneIdx)
          );
          if (nowIdle && !nextApprovalKey && !nextUserReplyKey && !nextErrorKey && (wasRunning || (prev && hasNewPlannerReply))) {
            const turnStamp = `${stepCount}:${signals?.lastPlannerDoneIdx ?? -1}`;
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

        this._sessionStates.set(cascadeId, {
          status: rawStatus,
          stepCount,
          lastModifiedTime,
          approvalKey: nextApprovalKey,
          userReplyKey: nextUserReplyKey,
          errorKey: nextErrorKey,
          lastPlannerDoneIdx: signals?.lastPlannerDoneIdx ?? prev?.lastPlannerDoneIdx ?? -1
        });
      }

      if (!this.seeded) {
        this.seeded = true;
      }
      return emitted;
    } catch {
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
