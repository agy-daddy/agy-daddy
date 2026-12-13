// @ts-check
'use strict';

const {
  TOPIC_APPROVAL_REQUESTED,
  TOPIC_APPROVAL_RESOLVED,
  STATE_HOST_APPROVALS,
  DEFAULT_SETTINGS
} = require('./constants');
const {
  normalizeGuardSettings,
  buildNativeFingerprint,
  evaluateNativeApprovalSafety,
  createNativeGuardState,
  submitNativeApproval
} = require('./native-guard');
const {
  checkPermissionDrift,
  alignPermissionSettings
} = require('./permission-drift');

const MAX_EVENT_BUFFER = 200;

let disposers = [];

function unwrapState(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return 'value' in raw ? raw.value : raw;
}

function safeError(err, fallbackCode = 'INTERNAL_ERROR') {
  return {
    ok: false,
    errorCode: String(err?.code || fallbackCode),
    message: String(err?.message || err || 'Unknown error')
  };
}

/** @param {import('../../agy-daddy-host/sdk/index.d.ts').AgyHostApi} ctx */
async function activate(ctx) {
  await deactivate();
  let disposed = false;
  let seq = 0;
  const eventLog = [];
  let lastStateSnapshot = null;
  const ctxAny = /** @type {any} */ (ctx);
  let guardSettings = normalizeGuardSettings({
    ...DEFAULT_SETTINGS,
    ...(ctx?.settings?.get?.() || {})
  });
  const nativeGuard = createNativeGuardState({
    maxConsecutiveRepeats: guardSettings.nativeCircuitBreakerLimit,
    nowFn: typeof ctxAny?.nowFn === 'function' ? ctxAny.nowFn : () => Date.now()
  });

  function refreshGuardSettings(nextRaw) {
    guardSettings = normalizeGuardSettings({
      ...DEFAULT_SETTINGS,
      ...(nextRaw || ctx?.settings?.get?.() || {})
    });
    nativeGuard.setLimit(guardSettings.nativeCircuitBreakerLimit);
  }

  function writeGuardAudit(action, target, outcome, detail = {}) {
    if (typeof ctxAny?.audit?.record === 'function') {
      try {
        ctxAny.audit.record({
          pluginId: 'agy-daddy.approvals',
          category: 'approvals',
          action,
          target,
          outcome,
          detail
        });
      } catch {}
    }
  }

  async function handleTaskEventForNativeGuard(event) {
    if (disposed || !event || event.type !== 'waiting_approval') return;
    if (!guardSettings.nativeAutoApproveEnabled) return;
    const cascadeId = String(event.sessionId || '').trim();
    const stepIndex = event.meta?.stepIndex;
    if (!cascadeId || !Number.isInteger(stepIndex)) return;
    if (!ctxAny?.rpc || typeof ctxAny.rpc.call !== 'function') return;

    const gate = nativeGuard.canAutoApprove();
    const fp = String(event.meta?.fingerprint || buildNativeFingerprint({
      interactionType: event.meta?.interactionType,
      summary: event.summary
    }));
    if (!gate.ok) {
      nativeGuard.recordBlocked(cascadeId, fp, gate.reason, { stepIndex });
      writeGuardAudit('native_auto_approve', cascadeId, 'denied', { reason: gate.reason, stepIndex, fingerprint: fp });
      return;
    }

    try {
      const stepsRes = await ctxAny.rpc.call('GetCascadeTrajectorySteps', { cascadeId });
      const steps = Array.isArray(stepsRes?.steps) ? stepsRes.steps : [];
      const step = steps.find((s, idx) => {
        const idxVal = Number.isInteger(s?.sourceTrajectoryStepInfo?.stepIndex)
          ? s.sourceTrajectoryStepInfo.stepIndex
          : (Number.isInteger(s?.stepIndex) ? s.stepIndex : idx);
        return idxVal === stepIndex;
      }) || null;
      const reqInt = step?.requestedInteraction?.interaction || step?.requestedInteraction || {};
      const interactionType = String(event.meta?.interactionType || Object.keys(reqInt)[0] || '');
      const commandLine = reqInt.runCommand?.proposedCommandLine || reqInt.runCommand?.commandLine || step?.runCommand?.commandLine || '';
      const absolutePathUri = reqInt.filePermission?.absolutePathUri || '';
      const safety = evaluateNativeApprovalSafety({
        cascadeId,
        stepIndex,
        interactionType,
        commandLine,
        absolutePathUri,
        summary: event.summary || ''
      }, guardSettings);

      const exactFp = buildNativeFingerprint({
        interactionType,
        commandLine,
        absolutePathUri,
        summary: event.summary || ''
      });

      if (!safety.allowed) {
        nativeGuard.recordBlocked(cascadeId, exactFp, safety.reason, { stepIndex, interactionType });
        writeGuardAudit('native_auto_approve', cascadeId, 'denied', {
          reason: safety.reason,
          stepIndex,
          interactionType,
          fingerprint: exactFp
        });
        return;
      }

      const rpcRes = await submitNativeApproval(ctxAny.rpc, {
        cascadeId,
        stepIndex,
        decision: 'allow'
      });
      if (rpcRes?.ok && !rpcRes.alreadyResolved) {
        const trippedInfo = nativeGuard.recordAutoApprove(cascadeId, exactFp, {
          stepIndex,
          interactionType
        });
        writeGuardAudit('native_auto_approve', cascadeId, 'allowed', {
          stepIndex,
          interactionType,
          fingerprint: exactFp,
          tripped: trippedInfo.tripped,
          countInWindow: trippedInfo.countInWindow
        });
      }
    } catch (err) {
      nativeGuard.recordBlocked(cascadeId, fp, 'RPC_ERROR', { message: String(err?.message || err) });
    }
  }

  function pushEvent(type, record) {
    if (!record || typeof record !== 'object') return;
    seq += 1;
    eventLog.push({ seq, type, record });
    if (eventLog.length > MAX_EVENT_BUFFER) {
      eventLog.splice(0, eventLog.length - MAX_EVENT_BUFFER);
    }
  }

  if (ctx?.events?.on) {
    const unsubReq = await ctx.events.on(TOPIC_APPROVAL_REQUESTED, (payload) => {
      if (disposed) return;
      pushEvent('requested', payload);
    });
    if (typeof unsubReq === 'function') disposers.push(unsubReq);

    const unsubRes = await ctx.events.on(TOPIC_APPROVAL_RESOLVED, (payload) => {
      if (disposed) return;
      pushEvent('resolved', payload);
    });
    if (typeof unsubRes === 'function') disposers.push(unsubRes);

    const unsubTask = await ctx.events.on('host.task.event', (payload) => handleTaskEventForNativeGuard(payload));
    if (typeof unsubTask === 'function') disposers.push(unsubTask);
  }

  if (ctx?.settings?.onChange) {
    const unsubSettings = await ctx.settings.onChange((next) => {
      if (!disposed) refreshGuardSettings(next);
    });
    if (typeof unsubSettings === 'function') disposers.push(unsubSettings);
  }

  if (ctx?.state?.subscribe) {
    const unsubState = await ctx.state.subscribe(STATE_HOST_APPROVALS, (raw) => {
      if (disposed) return;
      const val = unwrapState(raw);
      if (val && typeof val === 'object') {
        lastStateSnapshot = val;
      }
    });
    if (typeof unsubState === 'function') disposers.push(unsubState);
  }

  async function listApprovalsSafe(filters = {}) {
    if (typeof ctx?.approvals?.list === 'function') {
      return await ctx.approvals.list(filters || {});
    }
    return Array.isArray(lastStateSnapshot?.pending) ? lastStateSnapshot.pending : [];
  }

  if (ctx?.bridge?.registerRoute) {
    disposers.push(await ctx.bridge.registerRoute('/approvals/sync', async (/** @type {any} */ body = {}) => {
      const sinceSeq = Number(body?.sinceSeq || 0);
      const records = await listApprovalsSafe(body?.filters || {});
      const events = eventLog.filter((e) => e.seq > sinceSeq);
      const pendingCount = records.filter((r) => r && r.status === 'pending').length;
      return {
        ok: true,
        seq,
        pendingCount,
        records,
        events
      };
    }));

    disposers.push(await ctx.bridge.registerRoute('/approvals/list', async (/** @type {any} */ body = {}) => {
      try {
        const records = await listApprovalsSafe(body || {});
        return { ok: true, records };
      } catch (err) {
        return safeError(err, 'APPROVAL_LIST_FAILED');
      }
    }));

    disposers.push(await ctx.bridge.registerRoute('/approvals/get', async (/** @type {any} */ body = {}) => {
      try {
        const record = typeof ctx?.approvals?.get === 'function'
          ? await ctx.approvals.get(body?.approvalId)
          : null;
        return { ok: Boolean(record), record };
      } catch (err) {
        return safeError(err, 'APPROVAL_GET_FAILED');
      }
    }));

    disposers.push(await ctx.bridge.registerRoute('/approvals/resolve', async (/** @type {any} */ body = {}) => {
      const approvalId = String(body?.approvalId || '').trim();
      const input = body?.input && typeof body.input === 'object' ? body.input : {};
      try {
        const record = await ctx.approvals.resolve(approvalId, {
          ...input,
          channel: input.channel || 'desktop'
        });
        return { ok: true, record };
      } catch (err) {
        const out = safeError(err, 'APPROVAL_RESOLVE_FAILED');
        if (out.errorCode === 'APPROVAL_ALREADY_RESOLVED' && typeof ctx?.approvals?.get === 'function') {
          try {
            out.currentRecord = await ctx.approvals.get(approvalId);
          } catch {}
        }
        return out;
      }
    }));

    disposers.push(await ctx.bridge.registerRoute('/git/status', async (/** @type {any} */ body = {}) => {
      try {
        return await ctx.git.getStatus(/** @type {any} */ (body || {}));
      } catch (err) {
        return safeError(err, 'GIT_STATUS_FAILED');
      }
    }));

    disposers.push(await ctx.bridge.registerRoute('/git/changes', async (/** @type {any} */ body = {}) => {
      try {
        return await ctx.git.listChanges(/** @type {any} */ (body || {}));
      } catch (err) {
        return safeError(err, 'GIT_CHANGES_FAILED');
      }
    }));

    disposers.push(await ctx.bridge.registerRoute('/git/recovery-points', async (/** @type {any} */ body = {}) => {
      try {
        return await ctx.git.listRecoveryPoints(/** @type {any} */ (body || {}));
      } catch (err) {
        return safeError(err, 'GIT_RECOVERY_LIST_FAILED');
      }
    }));

    disposers.push(await ctx.bridge.registerRoute('/git/restore-recovery-point', async (/** @type {any} */ body = {}) => {
      try {
        return await ctx.git.restoreRecoveryPoint(/** @type {any} */ (body || {}));
      } catch (err) {
        return safeError(err, 'GIT_RECOVERY_RESTORE_FAILED');
      }
    }));

    disposers.push(await ctx.bridge.registerRoute('/approvals/native-guard-status', async () => {
      refreshGuardSettings();
      return {
        ok: true,
        settings: guardSettings,
        guard: nativeGuard.getStatus()
      };
    }));

    disposers.push(await ctx.bridge.registerRoute('/approvals/native-guard-reset', async () => {
      const guard = nativeGuard.resetCircuit();
      writeGuardAudit('native_guard_reset', 'circuit', 'allowed', {});
      return {
        ok: true,
        settings: guardSettings,
        guard
      };
    }));

    disposers.push(await ctx.bridge.registerRoute('/approvals/permission-drift', async () => {
      return await checkPermissionDrift(ctxAny?.rpc);
    }));

    disposers.push(await ctx.bridge.registerRoute('/approvals/permission-drift-fix', async () => {
      const res = await alignPermissionSettings(ctxAny?.rpc);
      writeGuardAudit('permission_drift_align', 'global', res.ok ? 'allowed' : 'error', {
        aligned: Boolean(res.aligned),
        errorCode: res.errorCode || null
      });
      return res;
    }));
  }

  disposers.push(() => {
    disposed = true;
    eventLog.length = 0;
  });
}

async function deactivate() {
  const list = disposers.splice(0, disposers.length);
  for (const fn of list) {
    try {
      await fn();
    } catch {}
  }
}

module.exports = {
  activate,
  deactivate
};
