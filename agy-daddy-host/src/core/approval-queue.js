// @ts-check
'use strict';

const crypto = require('node:crypto');
const { createRedactor } = require('./redactor');

const APPROVAL_STATUSES = Object.freeze(['pending', 'approved', 'rejected', 'expired', 'cancelled']);
const APPROVAL_DECISIONS = Object.freeze(['approved', 'rejected']);
const APPROVAL_RISK_LEVELS = Object.freeze(['low', 'medium', 'high', 'critical']);
const DEFAULT_APPROVAL_TTL_MS = 5 * 60 * 1000;
const DEFAULT_MAX_HISTORY = 500;
const DEFAULT_DEDUPE_WINDOW_MS = 8000;
const DEFAULT_MAX_PENDING_PER_SESSION = 10;
const HOST_BUS_SOURCE_ID = 'agy-daddy.host';

const APPROVAL_BUS_TOPICS = Object.freeze({
  REQUESTED: 'host:approval-requested@1',
  RESOLVED: 'host:approval-resolved@1',
  STATE: 'state:host.approvals@1'
});

function isPlainObject(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function makeError(code, message, extra = {}) {
  const err = /** @type {Error & Record<string, any>} */ (new Error(message));
  err.code = code;
  Object.assign(err, extra);
  return err;
}

function cloneJson(value) {
  if (value === null || value === undefined) return value;
  if (typeof structuredClone === 'function') {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value));
}

function stableStringify(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

function computePayloadFingerprint(payload) {
  return crypto.createHash('sha256').update(stableStringify(payload || {})).digest('hex').slice(0, 16);
}

class ApprovalQueue {
  constructor(options = {}) {
    this.options = options;
    this.bus = options.bus || null;
    this.notificationManager = options.notificationManager || null;
    this.auditLogger = options.auditLogger || null;
    this.redactor = options.redactor || createRedactor();
    this.getExtraSecrets = typeof options.getExtraSecrets === 'function' ? options.getExtraSecrets : (() => []);
    this.defaultTtlMs = Number.isFinite(Number(options.defaultTtlMs)) && Number(options.defaultTtlMs) > 0
      ? Math.floor(Number(options.defaultTtlMs))
      : DEFAULT_APPROVAL_TTL_MS;
    this.maxHistory = Number.isInteger(options.maxHistory) && options.maxHistory > 0
      ? options.maxHistory
      : DEFAULT_MAX_HISTORY;
    this.dedupeWindowMs = options.dedupeWindowMs !== undefined && Number.isFinite(Number(options.dedupeWindowMs)) && Number(options.dedupeWindowMs) >= 0
      ? Math.floor(Number(options.dedupeWindowMs))
      : DEFAULT_DEDUPE_WINDOW_MS;
    this.maxPendingPerSession = options.maxPendingPerSession !== undefined && Number(options.maxPendingPerSession) > 0
      ? (Number.isFinite(Number(options.maxPendingPerSession)) ? Math.floor(Number(options.maxPendingPerSession)) : Number.POSITIVE_INFINITY)
      : DEFAULT_MAX_PENDING_PER_SESSION;
    this.nowFn = typeof options.nowFn === 'function' ? options.nowFn : () => Date.now();

    this.records = new Map();
    this._recordMeta = new Map();
    this._timers = new Map();
    this._waiters = new Map();
    this._disposed = false;
  }

  _collectSecrets() {
    try {
      const vals = this.getExtraSecrets();
      return Array.isArray(vals) ? vals : [];
    } catch {
      return [];
    }
  }

  _redactText(text) {
    if (text === null || text === undefined) return '';
    return this.redactor.redact(String(text), { extraSecrets: this._collectSecrets() });
  }

  _redactObject(obj) {
    if (!isPlainObject(obj) && !Array.isArray(obj)) return {};
    return this.redactor.redactObject(cloneJson(obj), { extraSecrets: this._collectSecrets() });
  }

  _recordAudit(entry) {
    if (!this.auditLogger || typeof this.auditLogger.record !== 'function') return;
    try {
      this.auditLogger.record(entry);
    } catch {}
  }

  _publishState() {
    if (!this.bus || typeof this.bus.setState !== 'function') return;
    try {
      this.bus.setState(HOST_BUS_SOURCE_ID, APPROVAL_BUS_TOPICS.STATE, this.getStateSnapshot(), { trustedClone: true });
    } catch {}
  }

  _emitBusEvent(topic, payload) {
    if (!this.bus || typeof this.bus.emitEvent !== 'function') return;
    try {
      this.bus.emitEvent(HOST_BUS_SOURCE_ID, topic, payload, { trustedClone: true });
    } catch {}
  }

  _notifyWaitingApproval(record) {
    if (!this.notificationManager || typeof this.notificationManager.dispatchEvent !== 'function') return;
    try {
      void Promise.resolve(this.notificationManager.dispatchEvent({
        type: 'waiting_approval',
        sessionId: record.sessionId || '',
        title: record.title,
        summary: record.summary || `${record.actionType} (${record.riskLevel})`,
        meta: {
          approvalId: record.approvalId,
          actionType: record.actionType,
          riskLevel: record.riskLevel,
          requesterPluginId: record.requesterPluginId,
          ...(record.worktreePath ? { worktreePath: record.worktreePath } : {})
        }
      })).catch(() => {});
    } catch {}
  }

  _clearTimer(approvalId) {
    const timer = this._timers.get(approvalId);
    if (timer) {
      clearTimeout(timer);
      this._timers.delete(approvalId);
    }
  }

  _settleWaiters(approvalId, finalRecord) {
    const set = this._waiters.get(approvalId);
    if (!set || set.size === 0) return;
    this._waiters.delete(approvalId);
    for (const waiter of Array.from(set)) {
      if (typeof waiter.cleanup === 'function') {
        try { waiter.cleanup(); } catch {}
      }
      try {
        waiter.resolve(cloneJson(finalRecord));
      } catch {}
    }
  }

  _pruneHistoryIfNeeded() {
    if (this.records.size <= this.maxHistory) return;
    for (const [id, rec] of this.records) {
      if (this.records.size <= this.maxHistory) break;
      if (rec.status !== 'pending') {
        this.records.delete(id);
        this._recordMeta.delete(id);
      }
    }
  }

  getStateSnapshot() {
    const pending = this.list({ status: 'pending' });
    return {
      pending,
      pendingCount: pending.length,
      updatedAt: new Date().toISOString()
    };
  }

  request(input = {}, context = {}) {
    if (this._disposed) {
      throw makeError('APPROVAL_QUEUE_DISPOSED', 'ApprovalQueue has been disposed');
    }
    if (!isPlainObject(input)) {
      throw makeError('INVALID_APPROVAL_REQUEST', 'Approval request input must be an object');
    }
    const actionType = typeof input.actionType === 'string' ? input.actionType.trim() : '';
    if (!actionType) {
      throw makeError('INVALID_APPROVAL_REQUEST', 'actionType is required');
    }

    const rawRisk = typeof input.riskLevel === 'string' ? input.riskLevel.trim().toLowerCase() : 'high';
    const riskLevel = APPROVAL_RISK_LEVELS.includes(rawRisk) ? rawRisk : 'high';
    const requesterPluginId = String(
      context.requesterPluginId || input.requesterPluginId || 'host'
    ).trim() || 'host';

    const rawTitle = typeof input.title === 'string' && input.title.trim()
      ? input.title.trim()
      : actionType;
    const title = this._redactText(rawTitle).slice(0, 200);
    const summary = typeof input.summary === 'string' && input.summary.trim()
      ? this._redactText(input.summary.trim()).slice(0, 1000)
      : '';
    const payload = isPlainObject(input.payload) ? this._redactObject(input.payload) : {};
    const worktreePath = typeof input.worktreePath === 'string' && input.worktreePath.trim()
      ? this._redactText(input.worktreePath.trim())
      : null;
    const sessionId = typeof input.sessionId === 'string' && input.sessionId.trim()
      ? input.sessionId.trim()
      : null;

    const rawTtl = input.ttlMs !== undefined ? Number(input.ttlMs) : this.defaultTtlMs;
    if (input.ttlMs !== undefined && (!Number.isFinite(rawTtl) || rawTtl <= 0)) {
      throw makeError('INVALID_APPROVAL_REQUEST', 'ttlMs must be a positive number');
    }
    const ttlMs = Math.floor(rawTtl);

    const nowMs = Number(this.nowFn()) || Date.now();
    const payloadFingerprint = computePayloadFingerprint(payload);

    if (this.dedupeWindowMs > 0) {
      for (const [existingId, existing] of this.records) {
        if (existing.status !== 'pending') continue;
        if ((existing.sessionId || '') !== (sessionId || '')) continue;
        if (existing.actionType !== actionType || existing.title !== title) continue;
        const meta = this._recordMeta.get(existingId);
        if (!meta || meta.payloadFingerprint !== payloadFingerprint) continue;
        if ((nowMs - meta.createdAtMs) < this.dedupeWindowMs) {
          this._recordAudit({
            pluginId: requesterPluginId,
            trustLevel: context.trustLevel || 'T0',
            capability: 'approvals:request',
            category: 'approvals',
            action: 'request',
            target: existing.approvalId,
            outcome: 'deduped',
            detail: {
              actionType,
              riskLevel,
              title,
              worktreePath,
              sessionId,
              payloadFingerprint,
              dedupeWindowMs: this.dedupeWindowMs
            }
          });
          return cloneJson(existing);
        }
      }
    }

    if (sessionId && Number.isFinite(this.maxPendingPerSession)) {
      let pendingForSession = 0;
      for (const existing of this.records.values()) {
        if (existing.status === 'pending' && existing.sessionId === sessionId) {
          pendingForSession += 1;
        }
      }
      if (pendingForSession >= this.maxPendingPerSession) {
        this._recordAudit({
          pluginId: requesterPluginId,
          trustLevel: context.trustLevel || 'T0',
          capability: 'approvals:request',
          category: 'approvals',
          action: 'request',
          target: sessionId,
          outcome: 'denied',
          reason: 'APPROVAL_SESSION_PENDING_LIMIT',
          detail: {
            actionType,
            riskLevel,
            title,
            sessionId,
            pendingCount: pendingForSession,
            limit: this.maxPendingPerSession
          }
        });
        throw makeError(
          'APPROVAL_SESSION_PENDING_LIMIT',
          `Session pending approval limit reached (${this.maxPendingPerSession}) for session ${sessionId}`,
          { sessionId, pendingCount: pendingForSession, limit: this.maxPendingPerSession }
        );
      }
    }

    const approvalId = `apr_${nowMs}_${crypto.randomBytes(4).toString('hex')}`;
    const record = {
      approvalId,
      actionType,
      riskLevel,
      title,
      summary,
      payload,
      requesterPluginId,
      worktreePath,
      sessionId,
      status: 'pending',
      createdAt: new Date(nowMs).toISOString(),
      expiresAt: new Date(nowMs + ttlMs).toISOString(),
      resolvedAt: null,
      resolution: null
    };

    this.records.set(approvalId, record);
    this._recordMeta.set(approvalId, { payloadFingerprint, createdAtMs: nowMs });
    this._pruneHistoryIfNeeded();

    const timer = setTimeout(() => {
      this._expire(approvalId);
    }, ttlMs);
    this._timers.set(approvalId, timer);

    const snapshot = cloneJson(record);
    this._publishState();
    this._emitBusEvent(APPROVAL_BUS_TOPICS.REQUESTED, snapshot);
    this._notifyWaitingApproval(snapshot);
    this._recordAudit({
      pluginId: requesterPluginId,
      trustLevel: context.trustLevel || 'T0',
      capability: 'approvals:request',
      category: 'approvals',
      action: 'request',
      target: approvalId,
      outcome: 'allowed',
      detail: {
        actionType,
        riskLevel,
        title,
        worktreePath,
        sessionId,
        payload
      }
    });

    return snapshot;
  }

  resolve(approvalId, input = {}) {
    if (this._disposed) {
      throw makeError('APPROVAL_QUEUE_DISPOSED', 'ApprovalQueue has been disposed');
    }
    const id = typeof approvalId === 'string' ? approvalId.trim() : '';
    const record = id ? this.records.get(id) : null;
    if (!record) {
      throw makeError('APPROVAL_NOT_FOUND', `Approval not found: ${id || String(approvalId || '')}`);
    }

    const decision = typeof input?.decision === 'string' ? input.decision.trim() : '';
    if (!APPROVAL_DECISIONS.includes(decision)) {
      throw makeError('INVALID_APPROVAL_DECISION', `Invalid approval decision: ${decision || 'empty'}`);
    }

    // First-Ack Wins: check and mutate synchronously before any async side effects.
    if (record.status !== 'pending') {
      throw makeError(
        'APPROVAL_ALREADY_RESOLVED',
        `Approval ${id} is already ${record.status}`,
        { approvalId: id, currentStatus: record.status }
      );
    }
    record.status = decision;
    this._clearTimer(id);

    const actor = typeof input?.actor === 'string' && input.actor.trim()
      ? this._redactText(input.actor.trim()).slice(0, 128)
      : 'unknown';
    const channel = typeof input?.channel === 'string' && input.channel.trim()
      ? this._redactText(input.channel.trim()).slice(0, 64)
      : 'host';
    const reason = typeof input?.reason === 'string' && input.reason.trim()
      ? this._redactText(input.reason.trim()).slice(0, 500)
      : undefined;

    record.resolvedAt = new Date().toISOString();
    record.resolution = {
      decision,
      actor,
      channel,
      ...(reason ? { reason } : {})
    };

    const snapshot = cloneJson(record);
    this._publishState();
    this._emitBusEvent(APPROVAL_BUS_TOPICS.RESOLVED, snapshot);
    this._settleWaiters(id, snapshot);
    this._recordAudit({
      pluginId: String(input?.responderPluginId || actor || 'host'),
      trustLevel: input?.trustLevel || 'T0',
      capability: 'approvals:respond',
      category: 'approvals',
      action: `resolve:${decision}`,
      target: id,
      outcome: 'allowed',
      detail: {
        actionType: record.actionType,
        requesterPluginId: record.requesterPluginId,
        decision,
        actor,
        channel,
        ...(reason ? { reason } : {})
      }
    });

    return snapshot;
  }

  cancel(approvalId, input = {}) {
    if (this._disposed) {
      throw makeError('APPROVAL_QUEUE_DISPOSED', 'ApprovalQueue has been disposed');
    }
    const id = typeof approvalId === 'string' ? approvalId.trim() : '';
    const record = id ? this.records.get(id) : null;
    if (!record) {
      throw makeError('APPROVAL_NOT_FOUND', `Approval not found: ${id || String(approvalId || '')}`);
    }
    if (record.status !== 'pending') {
      throw makeError(
        'APPROVAL_ALREADY_RESOLVED',
        `Approval ${id} is already ${record.status}`,
        { approvalId: id, currentStatus: record.status }
      );
    }

    record.status = 'cancelled';
    this._clearTimer(id);

    const actor = typeof input?.actor === 'string' && input.actor.trim()
      ? this._redactText(input.actor.trim()).slice(0, 128)
      : record.requesterPluginId;
    const channel = typeof input?.channel === 'string' && input.channel.trim()
      ? this._redactText(input.channel.trim()).slice(0, 64)
      : 'host';
    const reason = typeof input?.reason === 'string' && input.reason.trim()
      ? this._redactText(input.reason.trim()).slice(0, 500)
      : 'Cancelled';

    record.resolvedAt = new Date().toISOString();
    record.resolution = {
      decision: 'cancelled',
      actor,
      channel,
      reason
    };

    const snapshot = cloneJson(record);
    this._publishState();
    this._emitBusEvent(APPROVAL_BUS_TOPICS.RESOLVED, snapshot);
    this._settleWaiters(id, snapshot);
    this._recordAudit({
      pluginId: String(input?.responderPluginId || actor || record.requesterPluginId),
      trustLevel: input?.trustLevel || 'T0',
      capability: 'approvals:request',
      category: 'approvals',
      action: 'cancel',
      target: id,
      outcome: 'allowed',
      detail: {
        actionType: record.actionType,
        actor,
        channel,
        reason
      }
    });

    return snapshot;
  }

  _expire(approvalId) {
    this._timers.delete(approvalId);
    const record = this.records.get(approvalId);
    if (!record || record.status !== 'pending') return;

    record.status = 'expired';
    record.resolvedAt = new Date().toISOString();
    record.resolution = {
      decision: 'expired',
      actor: 'host:ttl',
      channel: 'timer',
      reason: 'Approval TTL expired (fail-closed)'
    };

    const snapshot = cloneJson(record);
    this._publishState();
    this._emitBusEvent(APPROVAL_BUS_TOPICS.RESOLVED, snapshot);
    this._settleWaiters(approvalId, snapshot);
    this._recordAudit({
      pluginId: record.requesterPluginId,
      trustLevel: 'T0',
      capability: 'approvals:request',
      category: 'approvals',
      action: 'expire',
      target: approvalId,
      outcome: 'denied',
      errorCode: 'APPROVAL_EXPIRED',
      errorMessage: 'Approval TTL expired (fail-closed)',
      detail: {
        actionType: record.actionType,
        expiresAt: record.expiresAt
      }
    });
  }

  waitForDecision(approvalId, options = {}) {
    if (this._disposed) {
      return Promise.reject(makeError('APPROVAL_QUEUE_DISPOSED', 'ApprovalQueue has been disposed'));
    }
    const id = typeof approvalId === 'string' ? approvalId.trim() : '';
    const record = id ? this.records.get(id) : null;
    if (!record) {
      return Promise.reject(makeError('APPROVAL_NOT_FOUND', `Approval not found: ${id || String(approvalId || '')}`));
    }
    if (record.status !== 'pending') {
      return Promise.resolve(cloneJson(record));
    }

    const signal = options?.signal;
    if (signal?.aborted) {
      return Promise.reject(makeError('APPROVAL_WAIT_ABORTED', `Wait aborted for approval ${id}`));
    }

    return new Promise((resolve, reject) => {
      if (!this._waiters.has(id)) {
        this._waiters.set(id, new Set());
      }
      const set = this._waiters.get(id);
      const waiter = { resolve, reject, cleanup: null };

      if (signal && typeof signal.addEventListener === 'function') {
        const onAbort = () => {
          set.delete(waiter);
          if (set.size === 0) this._waiters.delete(id);
          reject(makeError('APPROVAL_WAIT_ABORTED', `Wait aborted for approval ${id}`));
        };
        signal.addEventListener('abort', onAbort, { once: true });
        waiter.cleanup = () => {
          signal.removeEventListener('abort', onAbort);
        };
      }

      set.add(waiter);
    });
  }

  requestAndWait(input = {}, options = {}) {
    try {
      const record = this.request(input, options);
      return this.waitForDecision(record.approvalId, options);
    } catch (err) {
      return Promise.reject(err);
    }
  }

  get(approvalId) {
    const id = typeof approvalId === 'string' ? approvalId.trim() : '';
    const record = id ? this.records.get(id) : null;
    return record ? cloneJson(record) : null;
  }

  list(filters = {}) {
    const status = typeof filters?.status === 'string' && filters.status.trim() ? filters.status.trim() : null;
    const actionType = typeof filters?.actionType === 'string' && filters.actionType.trim() ? filters.actionType.trim() : null;
    const requesterPluginId = typeof filters?.requesterPluginId === 'string' && filters.requesterPluginId.trim()
      ? filters.requesterPluginId.trim()
      : null;
    const sessionId = typeof filters?.sessionId === 'string' && filters.sessionId.trim() ? filters.sessionId.trim() : null;
    const worktreePath = typeof filters?.worktreePath === 'string' && filters.worktreePath.trim()
      ? filters.worktreePath.trim()
      : null;
    const limit = Number.isInteger(filters?.limit) && filters.limit > 0 ? filters.limit : null;

    const out = [];
    const all = Array.from(this.records.values()).reverse();
    for (const rec of all) {
      if (status && rec.status !== status) continue;
      if (actionType && rec.actionType !== actionType) continue;
      if (requesterPluginId && rec.requesterPluginId !== requesterPluginId) continue;
      if (sessionId && rec.sessionId !== sessionId) continue;
      if (worktreePath && rec.worktreePath !== worktreePath) continue;
      out.push(cloneJson(rec));
      if (limit && out.length >= limit) break;
    }
    return out;
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    for (const timer of this._timers.values()) {
      clearTimeout(timer);
    }
    this._timers.clear();

    for (const [, set] of this._waiters) {
      for (const waiter of Array.from(set)) {
        if (typeof waiter.cleanup === 'function') {
          try { waiter.cleanup(); } catch {}
        }
        try {
          waiter.reject(makeError('APPROVAL_QUEUE_DISPOSED', 'ApprovalQueue has been disposed'));
        } catch {}
      }
    }
    this._waiters.clear();
  }

  createScopedApi(pluginId, { permissions = [], auditFn = /** @type {(entry: Record<string, any>) => void} */ (() => {}), trustLevel = 'T2' } = {}) {
    const perms = Array.isArray(permissions) ? permissions : [];
    const check = (requiredPerms, action, target, fn) => {
      const allowed = Array.isArray(requiredPerms)
        ? requiredPerms.some((p) => perms.includes(p))
        : perms.includes(requiredPerms);
      if (!allowed) {
        const cap = Array.isArray(requiredPerms) ? requiredPerms[0] : requiredPerms;
        auditFn({
          capability: cap,
          action,
          target: String(target || ''),
          outcome: 'denied',
          errorCode: 'PERMISSION_DENIED'
        });
        throw makeError('PERMISSION_DENIED', `PERMISSION_DENIED: ${pluginId} lacks ${cap} for approvals.${action}`);
      }
      return fn();
    };

    return {
      request: (input = {}) => check('approvals:request', 'request', input?.actionType, () => (
        this.request(input, { requesterPluginId: pluginId, trustLevel })
      )),
      waitForDecision: (approvalId, options = {}) => check(
        ['approvals:request', 'approvals:respond'],
        'waitForDecision',
        approvalId,
        () => this.waitForDecision(approvalId, options)
      ),
      requestAndWait: (input = {}, options = {}) => {
        try {
          return check('approvals:request', 'requestAndWait', input?.actionType, () => (
            this.requestAndWait(input, { ...(options || {}), requesterPluginId: pluginId, trustLevel })
          ));
        } catch (err) {
          return Promise.reject(err);
        }
      },
      resolve: (approvalId, input = {}) => check('approvals:respond', 'resolve', approvalId, () => (
        this.resolve(approvalId, {
          ...(input || {}),
          responderPluginId: pluginId,
          trustLevel,
          actor: input?.actor || pluginId
        })
      )),
      cancel: (approvalId, input = {}) => check(
        ['approvals:request', 'approvals:respond'],
        'cancel',
        approvalId,
        () => {
          const existing = this.get(approvalId);
          if (existing && !perms.includes('approvals:respond') && existing.requesterPluginId !== pluginId) {
            auditFn({
              capability: 'approvals:respond',
              action: 'cancel',
              target: String(approvalId || ''),
              outcome: 'denied',
              errorCode: 'PERMISSION_DENIED'
            });
            throw makeError(
              'PERMISSION_DENIED',
              `PERMISSION_DENIED: ${pluginId} cannot cancel approval owned by ${existing.requesterPluginId}`
            );
          }
          return this.cancel(approvalId, {
            ...(input || {}),
            responderPluginId: pluginId,
            trustLevel,
            actor: input?.actor || pluginId
          });
        }
      ),
      get: (approvalId) => this.get(approvalId),
      list: (filters = {}) => this.list(filters)
    };
  }
}

module.exports = {
  APPROVAL_STATUSES,
  APPROVAL_DECISIONS,
  APPROVAL_RISK_LEVELS,
  APPROVAL_BUS_TOPICS,
  DEFAULT_APPROVAL_TTL_MS,
  ApprovalQueue
};
