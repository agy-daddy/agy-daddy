// @ts-check
'use strict';

function isUnsupportedRpcError(err) {
  const msg = String(err?.message || err || '');
  return /unknown service|unknown method|unimplemented|not found.*method|404.*product\.v1\.ConversationService|method.*not allowed|rpc_method_blocked|rpc_method_not_allowed/i.test(msg);
}

function isNotFoundRpcError(err) {
  const msg = String(err?.message || err || '');
  return /conversation not found|trajectory not found|cascade not found|not_found|no such conversation|does not exist/i.test(msg);
}

function normalizeCascadeIds(rawIds) {
  if (!Array.isArray(rawIds)) return [];
  const out = [];
  const seen = new Set();
  for (const item of rawIds) {
    const clean = String(item || '').trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

function normalizeConversationRecord(raw = {}, fallbackId = '') {
  const cascadeId = String(raw.conversationId || raw.cascadeId || raw.id || fallbackId || '').trim();
  if (!cascadeId) return null;
  const annotations = (raw.annotations && typeof raw.annotations === 'object') ? raw.annotations : {};
  const title = String(annotations.title || raw.title || raw.summary || cascadeId).trim() || cascadeId;
  const archived = Boolean(annotations.archived ?? raw.archived ?? raw.isArchived);
  const updatedAt = String(raw.lastModifiedTime || raw.updatedAt || raw.updateTime || raw.createdTime || '').trim();
  const status = String(raw.status || '').trim();
  const isRunning = Boolean(raw.isRunning || /RUNNING|GENERATING/i.test(status));
  return {
    cascadeId,
    title,
    archived,
    updatedAt,
    status,
    isRunning
  };
}

async function listSessions(rpc, opts = {}) {
  if (!rpc || typeof rpc.call !== 'function') {
    return { ok: false, error: 'RPC_UNAVAILABLE', sessions: [] };
  }

  let sessions = null;
  let source = '';
  let lastError = '';

  const {
    list = null,
    convServiceEmpty = false
  } = await (async () => {
    try {
      const resp = await rpc.call('product.v1.ConversationService/ListConversations', {
        pageSize: Number.isFinite(Number(opts.limit)) ? Math.max(1, Math.min(500, Math.floor(Number(opts.limit)))) : 200,
        includeArchived: true
      });
      const arr = Array.isArray(resp?.conversations)
        ? resp.conversations
        : (Array.isArray(resp?.items) ? resp.items : null);
      return { list: arr, convServiceEmpty: Array.isArray(arr) && arr.length === 0 };
    } catch (err) {
      lastError = String(err?.message || 'LIST_CONVERSATIONS_FAILED');
      return { list: null, convServiceEmpty: false };
    }
  })();

  if (list && list.length > 0) {
    sessions = list
      .map((item) => normalizeConversationRecord(item))
      .filter(Boolean);
    source = 'ConversationService';
  }

  if (!sessions) {
    try {
      const resp = await rpc.call('GetAllCascadeTrajectories', {
        metadata: { ideName: 'antigravity', extensionName: 'antigravity' }
      });
      const summaries = resp?.trajectorySummaries;
      if (summaries && typeof summaries === 'object') {
        sessions = Object.entries(summaries)
          .map(([id, meta]) => normalizeConversationRecord(meta || {}, id))
          .filter(Boolean);
        source = 'GetAllCascadeTrajectories';
      }
    } catch (err) {
      lastError = String(err?.message || lastError || 'RPC_LIST_FAILED');
    }
  }

  if (!sessions && convServiceEmpty) {
    sessions = [];
    source = 'ConversationService';
  }

  if (!sessions) {
    return { ok: false, error: lastError || 'RPC_LIST_UNAVAILABLE', sessions: [] };
  }

  sessions.sort((a, b) => {
    const tA = Date.parse(a.updatedAt || 0) || 0;
    const tB = Date.parse(b.updatedAt || 0) || 0;
    return tB - tA;
  });

  if (opts.filter === 'active') {
    return { ok: true, source, sessions: sessions.filter((s) => !s.archived) };
  }
  if (opts.filter === 'archived') {
    return { ok: true, source, sessions: sessions.filter((s) => s.archived) };
  }
  return { ok: true, source, sessions };
}

async function archiveSingleSession(rpc, cascadeId, archived) {
  try {
    await rpc.call('product.v1.ConversationService/UpdateConversation', {
      conversationId: cascadeId,
      annotations: { archived }
    });
    return { cascadeId, ok: true, archived, method: 'ConversationService/UpdateConversation' };
  } catch (err) {
    if (isNotFoundRpcError(err)) {
      return { cascadeId, ok: false, archived, error: 'SESSION_NOT_FOUND' };
    }
    if (!isUnsupportedRpcError(err)) {
      return {
        cascadeId,
        ok: false,
        archived,
        error: String(err?.message || 'ARCHIVE_FAILED')
      };
    }
    try {
      await rpc.call('UpdateConversationAnnotations', {
        cascadeId,
        annotations: { archived }
      });
      return { cascadeId, ok: true, archived, method: 'UpdateConversationAnnotations' };
    } catch (fbErr) {
      return {
        cascadeId,
        ok: false,
        archived,
        error: String(fbErr?.message || err?.message || 'ARCHIVE_FAILED')
      };
    }
  }
}

async function batchArchiveSessions(rpc, cascadeIds = [], opts = {}) {
  const ids = normalizeCascadeIds(cascadeIds);
  if (ids.length === 0) {
    return { ok: false, error: 'EMPTY_SELECTION', total: 0, succeeded: [], failed: [], results: [] };
  }
  if (typeof opts.archived !== 'boolean') {
    return { ok: false, error: 'INVALID_ARCHIVE_FLAG', total: ids.length, succeeded: [], failed: [], results: [] };
  }
  if (!rpc || typeof rpc.call !== 'function') {
    return { ok: false, error: 'RPC_UNAVAILABLE', total: ids.length, succeeded: [], failed: [], results: [] };
  }

  const results = [];
  const succeeded = [];
  const failed = [];
  for (const id of ids) {
    const item = await archiveSingleSession(rpc, id, opts.archived);
    results.push(item);
    if (item.ok) succeeded.push(item);
    else failed.push(item);
  }
  return {
    ok: succeeded.length > 0,
    partial: succeeded.length > 0 && failed.length > 0,
    archived: opts.archived,
    total: ids.length,
    succeeded,
    failed,
    results
  };
}

async function deleteSingleSession(rpc, cascadeId, opts = {}) {
  const runningSet = opts.runningSet instanceof Set ? opts.runningSet : new Set();
  if (runningSet.has(cascadeId)) {
    await rpc.call('CancelCascadeInvocation', { cascadeId }).catch(() => {});
  }
  try {
    await rpc.call('product.v1.ConversationService/DeleteConversation', {
      conversationId: cascadeId
    });
    return { cascadeId, ok: true, method: 'ConversationService/DeleteConversation' };
  } catch (err) {
    if (isNotFoundRpcError(err)) {
      return { cascadeId, ok: true, alreadyDeleted: true, method: 'ConversationService/DeleteConversation' };
    }
    try {
      await rpc.call('DeleteCascadeTrajectory', { cascadeId });
      return { cascadeId, ok: true, method: 'DeleteCascadeTrajectory' };
    } catch (fbErr) {
      if (isNotFoundRpcError(fbErr)) {
        return { cascadeId, ok: true, alreadyDeleted: true, method: 'DeleteCascadeTrajectory' };
      }
      return {
        cascadeId,
        ok: false,
        error: String(fbErr?.message || err?.message || 'DELETE_FAILED')
      };
    }
  }
}

async function batchDeleteSessions(rpc, cascadeIds = [], opts = {}) {
  if (opts.confirmed !== true) {
    return {
      ok: false,
      error: 'CONFIRMATION_REQUIRED',
      total: 0,
      succeeded: [],
      failed: [],
      results: []
    };
  }
  const ids = normalizeCascadeIds(cascadeIds);
  if (ids.length === 0) {
    return { ok: false, error: 'EMPTY_SELECTION', total: 0, succeeded: [], failed: [], results: [] };
  }
  if (!rpc || typeof rpc.call !== 'function') {
    return { ok: false, error: 'RPC_UNAVAILABLE', total: ids.length, succeeded: [], failed: [], results: [] };
  }

  const runningSet = new Set(normalizeCascadeIds(opts.runningIds));
  const results = [];
  const succeeded = [];
  const failed = [];
  for (const id of ids) {
    const item = await deleteSingleSession(rpc, id, { runningSet });
    results.push(item);
    if (item.ok) succeeded.push(item);
    else failed.push(item);
  }
  return {
    ok: succeeded.length > 0,
    partial: succeeded.length > 0 && failed.length > 0,
    total: ids.length,
    succeeded,
    failed,
    results
  };
}

module.exports = {
  normalizeCascadeIds,
  normalizeConversationRecord,
  listSessions,
  batchArchiveSessions,
  batchDeleteSessions
};
