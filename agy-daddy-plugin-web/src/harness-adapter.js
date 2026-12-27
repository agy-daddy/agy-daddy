// @ts-check
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const APP_SEND_PREFS_CACHE_TTL_MS = 2000;
let cachedAppSendPrefs = null;

function normalizeDispatchMode(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  if (raw === 2) return 'queue';
  if (raw === 1) return 'steer';
  const s = String(raw).trim().toLowerCase();
  if (!s) return null;
  if (s === 'queue' || s === 'when_idle' || s === 'message_delivery_strategy_when_idle' || s === '2') {
    return 'queue';
  }
  if (s === 'steer' || s === 'immediate' || s === 'now' || s === 'next_invocation' || s === 'message_delivery_strategy_next_invocation' || s === '1') {
    return 'steer';
  }
  return null;
}

function readAppSendPreferences(options = {}) {
  const explicitPath = typeof options.configPath === 'string' && options.configPath.trim()
    ? options.configPath.trim()
    : (typeof process.env.AGY_APP_CONFIG_PATH === 'string' && process.env.AGY_APP_CONFIG_PATH.trim()
      ? process.env.AGY_APP_CONFIG_PATH.trim()
      : '');
  if (!explicitPath && isTestModeEnv()) {
    return {
      dispatchMode: 'steer',
      deliveryStrategy: 'MESSAGE_DELIVERY_STRATEGY_UNSPECIFIED',
      source: 'default'
    };
  }
  const configPath = explicitPath || path.join(os.homedir(), '.gemini', 'config', 'config.json');
  const now = Date.now();
  if (
    !options.force &&
    cachedAppSendPrefs &&
    cachedAppSendPrefs.configPath === configPath &&
    (now - cachedAppSendPrefs.fetchedAt) < APP_SEND_PREFS_CACHE_TTL_MS
  ) {
    return { ...cachedAppSendPrefs.value };
  }

  let deliveryStrategy = 'MESSAGE_DELIVERY_STRATEGY_UNSPECIFIED';
  let dispatchMode = 'steer';
  let source = 'app-default';

  try {
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      const us = parsed && typeof parsed === 'object' ? parsed.userSettings : null;
      if (us && typeof us === 'object') {
        const rawStrategy =
          us.queuedMessageDeliveryStrategy
          ?? us.queued_message_delivery_strategy
          ?? us.messageDeliveryStrategy
          ?? us.deliveryStrategy;
        if (rawStrategy !== undefined && rawStrategy !== null && String(rawStrategy).trim() !== '') {
          const normalized = normalizeDispatchMode(rawStrategy);
          if (normalized === 'queue') {
            dispatchMode = 'queue';
            deliveryStrategy = 'MESSAGE_DELIVERY_STRATEGY_WHEN_IDLE';
            source = 'app-config';
          } else if (normalized === 'steer') {
            dispatchMode = 'steer';
            deliveryStrategy = 'MESSAGE_DELIVERY_STRATEGY_NEXT_INVOCATION';
            source = 'app-config';
          } else if (String(rawStrategy).trim().toUpperCase() === 'MESSAGE_DELIVERY_STRATEGY_UNSPECIFIED') {
            dispatchMode = 'steer';
            deliveryStrategy = 'MESSAGE_DELIVERY_STRATEGY_UNSPECIFIED';
            source = 'app-default';
          }
        }
      }
    }
  } catch {
    // Soft-degrade to default when config.json is absent or unreadable
  }

  const value = { dispatchMode, deliveryStrategy, source };
  cachedAppSendPrefs = { configPath, fetchedAt: now, value };
  return { ...value };
}

const DEFAULT_METADATA = Object.freeze({
  ideName: 'antigravity',
  extensionName: 'antigravity'
});

const TERMINAL_STEP_STATUSES = new Set(['done', 'error', 'canceled']);
const DEFAULT_DETAIL_TIMEOUT_MS = 10000;
const DEFAULT_POLL_TIMEOUT_MS = 6000;
const DEFAULT_DETAIL_CACHE_TTL_MS = 1500;
const DEFAULT_DETAIL_CACHE_MAX_ENTRIES = 32;
const DEFAULT_SESSIONS_CACHE_TTL_MS = 500;

function isTestModeEnv() {
  return (
    process.env.AGY_DADDY_TEST_MODE === '1'
    || process.env.NODE_ENV === 'test'
    || Boolean(process.env.NODE_TEST_CONTEXT)
  );
}

const STEP_STATUS_MAP = Object.freeze({
  CORTEX_STEP_STATUS_DONE: 'done',
  CORTEX_STEP_STATUS_GENERATING: 'generating',
  CORTEX_STEP_STATUS_RUNNING: 'running',
  CORTEX_STEP_STATUS_WAITING: 'pending',
  CORTEX_STEP_STATUS_PENDING: 'pending',
  CORTEX_STEP_STATUS_ERROR: 'error',
  CORTEX_STEP_STATUS_FAILED: 'error',
  CORTEX_STEP_STATUS_CANCELED: 'canceled',
  CORTEX_STEP_STATUS_CANCELLED: 'canceled',
  CORTEX_STEP_STATUS_SKIPPED: 'canceled',
  CORTEX_STEP_STATUS_CLEARED: 'canceled',
  CORTEX_STEP_STATUS_UNSPECIFIED: 'canceled',
  done: 'done',
  generating: 'generating',
  running: 'running',
  waiting: 'pending',
  pending: 'pending',
  error: 'error',
  failed: 'error',
  canceled: 'canceled',
  cancelled: 'canceled',
  skipped: 'canceled',
  cleared: 'canceled'
});

function hasActiveRequestedInteraction(step) {
  if (!isPlainObject(step)) return false;
  if (Array.isArray(step.completedInteractions) && step.completedInteractions.length > 0) {
    return false;
  }
  const req = isPlainObject(step.requestedInteraction?.interaction)
    ? step.requestedInteraction.interaction
    : (isPlainObject(step.requestedInteraction) ? step.requestedInteraction : null);
  return Boolean(req && Object.keys(req).length > 0);
}

function computeStepRequiresApproval(step, status, kind) {
  if (status !== 'pending' || kind === 'user') return false;
  if (Array.isArray(step?.completedInteractions) && step.completedInteractions.length > 0) {
    return false;
  }
  if (hasActiveRequestedInteraction(step)) return true;
  if (kind === 'ask_question' && Array.isArray(step?.askQuestion?.questions) && step.askQuestion.questions.length > 0) {
    return true;
  }
  return false;
}

function isPlainObject(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function createAdapterError(message, statusCode, code) {
  /** @type {Error & { statusCode?: number, code?: string }} */
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

function withTimeout(promise, timeoutMs, buildError) {
  const limit = Number(timeoutMs);
  if (!Number.isFinite(limit) || limit <= 0) {
    return Promise.resolve(promise);
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(typeof buildError === 'function' ? buildError() : createAdapterError('Operation timed out', 504, 'ETIMEDOUT'));
    }, limit);
    Promise.resolve(promise).then(
      (val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function isTimeoutLikeError(err) {
  if (!err) return false;
  if (err.code === 'ETIMEDOUT' || err.code === 'SESSION_DETAIL_TIMEOUT' || err.statusCode === 504) {
    return true;
  }
  return /timeout|timed[\s_]*out/i.test(String(err.message || ''));
}

function isRpcUnavailableError(err) {
  if (!err) return false;
  if (err.code === 'RPC_UNAVAILABLE' || err.statusCode === 503) return true;
  return /RPC_UNAVAILABLE|ECONNREFUSED|ECONNRESET|EPIPE|ENOTFOUND|socket hang up|not connected|Unable to resolve LanguageServer/i.test(
    String(err.message || '')
  );
}

function isCascadeNotFoundError(err) {
  if (!err) return false;
  if (err.statusCode === 404 || err.code === 'SESSION_NOT_FOUND') return true;
  return /not[\s_]*found|no[\s_]*trajectory|unknown[\s_]*cascade/i.test(String(err.message || ''));
}

function isNonRetryableClientOrAuthError(err) {
  if (!err) return false;
  if ([400, 401, 403, 404].includes(err.statusCode)) return true;
  return /RPC_METHOD_BLOCKED|RPC_PERMISSION_DENIED|INVALID_CASCADE_ID/i.test(String(err.code || err.message || ''));
}

function extractItemsText(items) {
  if (!Array.isArray(items)) return '';
  return items
    .map((item) => (typeof item === 'string' ? item : (typeof item?.text === 'string' ? item.text : '')))
    .filter(Boolean)
    .join('\n');
}

function normalizeStepStatus(rawStatus) {
  if (typeof rawStatus !== 'string') return 'pending';
  const trimmed = rawStatus.trim();
  if (!trimmed) return 'pending';
  return STEP_STATUS_MAP[trimmed] || STEP_STATUS_MAP[trimmed.toUpperCase()] || 'pending';
}

const STEP_TYPE_MAPPERS = Object.freeze({
  CORTEX_STEP_TYPE_USER_INPUT: Object.freeze({
    kind: 'user',
    field: 'userInput',
    map(raw) {
      const items = Array.isArray(raw.items) ? raw.items : [];
      return {
        ...raw,
        items,
        userResponse: raw.userResponse ?? null,
        activeUserState: raw.activeUserState ?? null,
        userConfig: raw.userConfig ?? null,
        userAgentSpec: raw.userAgentSpec ?? null,
        clientMessageId: raw.clientMessageId ?? null,
        text: raw.userResponse || extractItemsText(items)
      };
    }
  }),
  CORTEX_STEP_TYPE_PLANNER_RESPONSE: Object.freeze({
    kind: 'thinking_and_text',
    field: 'plannerResponse',
    map(raw) {
      const toolCalls = Array.isArray(raw.toolCalls) ? raw.toolCalls : [];
      return {
        ...raw,
        thinking: raw.thinking ?? '',
        messageId: raw.messageId ?? null,
        toolCalls,
        thinkingDuration: raw.thinkingDuration ?? null,
        stopReason: raw.stopReason ?? null,
        response: raw.response ?? '',
        modifiedResponse: raw.modifiedResponse ?? null,
        text: raw.modifiedResponse ?? raw.response ?? ''
      };
    }
  }),
  CORTEX_STEP_TYPE_RUN_COMMAND: Object.freeze({
    kind: 'command',
    field: 'runCommand',
    title: (raw) => raw.commandLine || raw.proposedCommandLine || 'Run Command',
    map(raw) {
      return {
        ...raw,
        commandLine: raw.commandLine ?? '',
        proposedCommandLine: raw.proposedCommandLine ?? null,
        cwd: raw.cwd ?? null,
        waitMsBeforeAsync: raw.waitMsBeforeAsync ?? null,
        blocking: raw.blocking ?? null,
        exitCode: raw.exitCode ?? null,
        combinedOutput: raw.combinedOutput ?? '',
        shellName: raw.shellName ?? null
      };
    }
  }),
  CORTEX_STEP_TYPE_VIEW_FILE: Object.freeze({
    kind: 'file_view',
    field: 'viewFile',
    title: (raw) => raw.absolutePathUri || 'View File',
    map(raw) {
      return {
        ...raw,
        absolutePathUri: raw.absolutePathUri ?? null,
        startLine: raw.startLine ?? null,
        endLine: raw.endLine ?? null,
        content: raw.content ?? '',
        lineRangeBytes: raw.lineRangeBytes ?? null,
        numLines: raw.numLines ?? null,
        numBytes: raw.numBytes ?? null
      };
    }
  }),
  CORTEX_STEP_TYPE_CODE_ACTION: Object.freeze({
    kind: 'code_action',
    field: 'codeAction',
    title: (raw) => raw.actionSpec?.description || raw.actionSpec?.targetFile || 'Code Action',
    map(raw) {
      return {
        ...raw,
        actionSpec: raw.actionSpec ?? null,
        actionResult: raw.actionResult ?? null,
        diffStats: raw.diffStats ?? null
      };
    }
  }),
  CORTEX_STEP_TYPE_ASK_QUESTION: Object.freeze({
    kind: 'ask_question',
    field: 'askQuestion',
    map(raw, step) {
      const completedInteractions = Array.isArray(step?.completedInteractions)
        ? step.completedInteractions
        : (Array.isArray(raw.completedInteractions) ? raw.completedInteractions : []);
      const reqQuestions =
        step?.requestedInteraction?.interaction?.askQuestion?.questions ||
        step?.requestedInteraction?.askQuestion?.questions ||
        null;
      const questions = (Array.isArray(reqQuestions) && reqQuestions.length > 0)
        ? reqQuestions
        : (Array.isArray(raw.questions) ? raw.questions : []);
      return {
        ...raw,
        questions,
        completedInteractions,
        ...(isPlainObject(step?.requestedInteraction) ? { requestedInteraction: step.requestedInteraction } : {})
      };
    }
  }),
  CORTEX_STEP_TYPE_SEARCH_WEB: Object.freeze({
    kind: 'web_search',
    field: 'searchWeb',
    title: (raw) => raw.query || 'Search Web',
    map(raw) {
      return {
        ...raw,
        query: raw.query ?? '',
        webDocuments: Array.isArray(raw.webDocuments) ? raw.webDocuments : [],
        summary: raw.summary ?? '',
        thirdPartyConfig: raw.thirdPartyConfig ?? null,
        searchType: raw.searchType ?? null
      };
    }
  }),
  CORTEX_STEP_TYPE_CHECKPOINT: Object.freeze({
    kind: 'checkpoint',
    field: 'checkpoint',
    title: (raw) => raw.sessionSummary || 'Checkpoint',
    map(raw) {
      return {
        ...raw,
        includedStepIndexEnd: raw.includedStepIndexEnd ?? null,
        sessionSummary: raw.sessionSummary ?? '',
        artifactSnapshots: Array.isArray(raw.artifactSnapshots) ? raw.artifactSnapshots : [],
        capturedUserRequests: Array.isArray(raw.capturedUserRequests) ? raw.capturedUserRequests : [],
        totalSubagentCount: raw.totalSubagentCount ?? 0,
        accumulatedSections: Array.isArray(raw.accumulatedSections) ? raw.accumulatedSections : []
      };
    }
  }),
  CORTEX_STEP_TYPE_SYSTEM_MESSAGE: Object.freeze({
    kind: 'system',
    field: 'systemMessage',
    map(raw) {
      return {
        ...raw,
        message: raw.message ?? '',
        renderInfo: raw.renderInfo ?? null,
        eventType: raw.eventType ?? null
      };
    }
  }),
  CORTEX_STEP_TYPE_GENERIC: Object.freeze({
    kind: 'tool_generic',
    field: 'generic',
    map(raw) {
      return {
        ...raw,
        args: raw.args ?? null,
        result: raw.result ?? null
      };
    }
  }),
  CORTEX_STEP_TYPE_ERROR_MESSAGE: Object.freeze({
    kind: 'error',
    field: 'errorMessage',
    map(raw) {
      return {
        ...raw,
        error: raw.error ?? null
      };
    }
  })
});

function inferStepType(step) {
  if (typeof step.type === 'string' && step.type.trim()) {
    return step.type.trim();
  }
  for (const [stepType, mapper] of Object.entries(STEP_TYPE_MAPPERS)) {
    if (step[mapper.field] !== undefined) {
      return stepType;
    }
  }
  return 'CORTEX_STEP_TYPE_GENERIC';
}

function buildUnknownStepPayload(step) {
  const payload = {};
  for (const [k, v] of Object.entries(step)) {
    if (k === 'type' || k === 'status' || k === 'stepIndex' || k === 'title') continue;
    payload[k] = v;
  }
  return payload;
}

function humanizeStepType(rawType) {
  const stripped = String(rawType || '')
    .trim()
    .replace(/^CORTEX_STEP_TYPE_/i, '')
    .replace(/^_+/, '');
  if (!stripped) return 'Tool';
  return stripped
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ');
}

function stepTypeToCamelKey(rawType) {
  const stripped = String(rawType || '')
    .trim()
    .replace(/^CORTEX_STEP_TYPE_/i, '')
    .replace(/^_+/, '');
  if (!stripped) return '';
  const parts = stripped.split(/[_\s-]+/).filter(Boolean);
  return parts
    .map((part, idx) => {
      const lower = part.toLowerCase();
      return idx === 0 ? lower : lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join('');
}

function collectCandidateObjects(payload, rawType) {
  const seen = new Set();
  const list = [];
  const pushObj = (obj) => {
    if (!isPlainObject(obj) || seen.has(obj)) return;
    seen.add(obj);
    list.push(obj);
  };

  pushObj(payload);
  const camelKey = stepTypeToCamelKey(rawType);
  if (camelKey && isPlainObject(payload[camelKey])) {
    pushObj(payload[camelKey]);
  }
  for (const key of ['toolCall', 'call', 'actionSpec', 'args', 'arguments', 'input']) {
    if (isPlainObject(payload[key])) {
      pushObj(payload[key]);
    }
  }
  for (const val of Object.values(payload)) {
    if (isPlainObject(val)) {
      pushObj(val);
      for (const nestedKey of ['actionSpec', 'args', 'arguments', 'input']) {
        if (isPlainObject(val[nestedKey])) {
          pushObj(val[nestedKey]);
        }
      }
    }
  }
  return list;
}

function pickNonEmptyString(candidates, keys, { ignoreGenericTool = false } = {}) {
  for (const key of keys) {
    for (const obj of candidates) {
      const val = obj[key];
      if (typeof val === 'string') {
        const trimmed = val.trim();
        if (!trimmed) continue;
        if (ignoreGenericTool && trimmed.toLowerCase() === 'tool') continue;
        return trimmed;
      }
    }
  }
  return '';
}

function formatCompactTargetHint(raw) {
  if (typeof raw !== 'string') return '';
  let text = raw.trim().replace(/\s+/g, ' ');
  if (!text) return '';
  if (/^file:\/\//i.test(text)) {
    text = text.replace(/^file:\/\//i, '');
    if (/%[0-9a-f]{2}/i.test(text)) {
      try {
        text = decodeURIComponent(text);
      } catch {
        // Keep un-decoded if malformed
      }
    }
  }
  if (text.length <= 80) return text;
  if (text.includes('/')) {
    const parts = text.split('/').filter(Boolean);
    if (parts.length >= 2) {
      const tail = `.../${parts.slice(-2).join('/')}`;
      if (tail.length <= 80) return tail;
    }
  }
  return `${text.slice(0, 77)}...`;
}

function enrichToolGenericPayload(rawPayload, rawType, explicitTitle) {
  const candidates = collectCandidateObjects(rawPayload, rawType);
  const serverName = pickNonEmptyString(candidates, ['serverName', 'mcpServerName']);
  const cleanToolCandidate = pickNonEmptyString(
    candidates,
    ['toolName', 'name', 'mcpToolName'],
    { ignoreGenericTool: true }
  );
  const actionName = pickNonEmptyString(candidates, ['action'], { ignoreGenericTool: true });

  let toolName = '';
  if (serverName) {
    if (cleanToolCandidate) {
      toolName = cleanToolCandidate.startsWith(`${serverName}/`)
        ? cleanToolCandidate
        : `${serverName}/${cleanToolCandidate}`;
    } else {
      toolName = serverName;
    }
  } else if (cleanToolCandidate) {
    toolName = cleanToolCandidate;
  } else if (actionName) {
    toolName = actionName;
  } else {
    toolName = humanizeStepType(rawType);
  }

  const rawHint = pickNonEmptyString(candidates, [
    'targetFile',
    'path',
    'directoryPath',
    'query',
    'pattern',
    'absolutePathUri'
  ]);
  const targetHint = formatCompactTargetHint(rawHint);

  const cleanExplicitTitle = typeof explicitTitle === 'string' && explicitTitle.trim().toLowerCase() !== 'tool'
    ? explicitTitle.trim()
    : '';
  const title = cleanExplicitTitle || (targetHint && targetHint !== toolName ? `${toolName}: ${targetHint}` : toolName);

  return {
    title,
    payload: {
      ...rawPayload,
      toolName
    }
  };
}

function normalizeStepToSessionEvent(step, seq) {
  const safeStep = isPlainObject(step) ? step : {};
  const resolvedSeq = Number.isInteger(seq)
    ? seq
    : (Number.isInteger(safeStep.stepIndex) ? safeStep.stepIndex : 0);
  const rawType = inferStepType(safeStep);
  const status = normalizeStepStatus(safeStep.status);
  const mapper = STEP_TYPE_MAPPERS[rawType];

  const attachInteractionMeta = (targetPayload) => {
    if (!isPlainObject(targetPayload)) return targetPayload;
    const out = { ...targetPayload };
    if (isPlainObject(safeStep.requestedInteraction) && out.requestedInteraction === undefined) {
      out.requestedInteraction = safeStep.requestedInteraction;
    }
    if (Array.isArray(safeStep.completedInteractions) && out.completedInteractions === undefined) {
      out.completedInteractions = safeStep.completedInteractions;
    }
    if (isPlainObject(safeStep.sourceTrajectoryStepInfo) && out.sourceTrajectoryStepInfo === undefined) {
      out.sourceTrajectoryStepInfo = safeStep.sourceTrajectoryStepInfo;
    }
    return out;
  };

  if (mapper) {
    const rawPayload = isPlainObject(safeStep[mapper.field]) ? safeStep[mapper.field] : {};
    const mappedPayload = attachInteractionMeta(mapper.map(rawPayload, safeStep));
    const requiresApproval = computeStepRequiresApproval(safeStep, status, mapper.kind);
    if (mapper.kind === 'tool_generic') {
      const enriched = enrichToolGenericPayload(mappedPayload, rawType, safeStep.title);
      return {
        seq: resolvedSeq,
        kind: mapper.kind,
        status,
        requiresApproval,
        rawType,
        ...(enriched.title ? { title: enriched.title } : {}),
        payload: enriched.payload
      };
    }
    const title = typeof mapper.title === 'function' ? mapper.title(rawPayload, safeStep) : safeStep.title;
    return {
      seq: resolvedSeq,
      kind: mapper.kind,
      status,
      requiresApproval,
      rawType,
      ...(title ? { title } : {}),
      payload: mappedPayload
    };
  }

  const unknownPayload = attachInteractionMeta(buildUnknownStepPayload(safeStep));
  const enriched = enrichToolGenericPayload(unknownPayload, rawType, safeStep.title);
  return {
    seq: resolvedSeq,
    kind: 'tool_generic',
    status,
    requiresApproval: computeStepRequiresApproval(safeStep, status, 'tool_generic'),
    rawType,
    ...(enriched.title ? { title: enriched.title } : {}),
    payload: enriched.payload
  };
}

function computeEventFingerprint(event) {
  return crypto.createHash('sha1').update(JSON.stringify(event)).digest('hex');
}

function pickSummaryField(entry, meta, keys) {
  for (const key of keys) {
    if (entry[key] !== undefined && entry[key] !== null) return entry[key];
    if (meta[key] !== undefined && meta[key] !== null) return meta[key];
  }
  return undefined;
}

function normalizeForkedFrom(entry, meta) {
  const candidates = [entry?.forkedFrom, meta?.forkedFrom];
  for (const raw of candidates) {
    if (isPlainObject(raw)) {
      const cid = typeof raw.conversationId === 'string' ? raw.conversationId.trim() : '';
      if (cid) {
        const rawStep = raw.stepIndex;
        const stepIndex = rawStep !== null && rawStep !== undefined && Number.isFinite(Number(rawStep))
          ? Math.trunc(Number(rawStep))
          : null;
        const stepType = typeof raw.stepType === 'string' && raw.stepType.trim() ? raw.stepType.trim() : null;
        return { conversationId: cid, stepIndex, stepType };
      }
    }
  }
  const refs = Array.isArray(entry?.trajectory?.parentReferences)
    ? entry.trajectory.parentReferences
    : (Array.isArray(entry?.parentReferences)
      ? entry.parentReferences
      : (Array.isArray(meta?.parentReferences) ? meta.parentReferences : null));
  if (Array.isArray(refs)) {
    for (const ref of refs) {
      if (!isPlainObject(ref)) continue;
      const cid = typeof ref.conversationId === 'string' ? ref.conversationId.trim() : '';
      if (!cid) continue;
      const rawStep = ref.stepIndex;
      const stepIndex = rawStep !== null && rawStep !== undefined && Number.isFinite(Number(rawStep))
        ? Math.trunc(Number(rawStep))
        : null;
      const stepType = typeof ref.stepType === 'string' && ref.stepType.trim() ? ref.stepType.trim() : null;
      return { conversationId: cid, stepIndex, stepType };
    }
  }
  return null;
}

function normalizeSessionSummary(cascadeId, item) {
  const entry = isPlainObject(item) ? item : {};
  const meta = isPlainObject(entry.metadata) ? entry.metadata : {};
  const workspaces = Array.isArray(entry.workspaces) ? entry.workspaces : [];
  const ws0 = isPlainObject(workspaces[0]) ? workspaces[0] : {};
  const annTitle = typeof entry.annotations?.title === 'string' ? entry.annotations.title.trim() : '';
  const entryTitle = typeof entry.title === 'string' ? entry.title.trim() : '';
  const summaryTitle = typeof entry.summary === 'string' ? entry.summary.trim() : '';

  let title = '';
  let titleSource = 'none';
  if (annTitle) {
    title = annTitle;
    titleSource = 'annotation';
  } else if (entryTitle) {
    title = entryTitle;
    titleSource = 'title';
  } else if (summaryTitle) {
    title = summaryTitle;
    titleSource = 'summary';
  }

  const parentConversationId = pickSummaryField(entry, meta, ['parentConversationId', 'parent_conversation_id']);
  const rawNestingDepth = pickSummaryField(entry, meta, ['nestingDepth', 'nesting_depth']);
  const agentName = pickSummaryField(entry, meta, ['agentName', 'agent_name']);
  const isSubagent = pickSummaryField(entry, meta, ['isSubagent', 'is_subagent']);
  const rawLastUserInputStepIndex = pickSummaryField(entry, meta, ['lastUserInputStepIndex', 'last_user_input_step_index']);
  const notFullyIdle = pickSummaryField(entry, meta, ['notFullyIdle', 'not_fully_idle']);
  const killed = pickSummaryField(entry, meta, ['killed']);
  const lastCompletedTime = pickSummaryField(entry, meta, ['lastCompletedTime', 'last_completed_time']);
  const source = pickSummaryField(entry, meta, ['source']);
  const trajectoryType = pickSummaryField(entry, meta, ['trajectoryType', 'trajectory_type']);
  const forkedFrom = normalizeForkedFrom(entry, meta);

  const extra = {};
  if (typeof parentConversationId === 'string' && parentConversationId.trim()) {
    extra.parentConversationId = parentConversationId.trim();
  }
  if (rawNestingDepth !== undefined && Number.isFinite(Number(rawNestingDepth))) {
    extra.nestingDepth = Number(rawNestingDepth);
  }
  if (typeof agentName === 'string' && agentName.trim()) {
    extra.agentName = agentName.trim();
  }
  if (isSubagent !== undefined) {
    extra.isSubagent = Boolean(isSubagent);
  }
  if (rawLastUserInputStepIndex !== undefined && Number.isFinite(Number(rawLastUserInputStepIndex))) {
    extra.lastUserInputStepIndex = Number(rawLastUserInputStepIndex);
  }
  if (notFullyIdle !== undefined) {
    extra.notFullyIdle = Boolean(notFullyIdle);
  }
  if (killed !== undefined) {
    extra.killed = Boolean(killed);
  }
  if (typeof lastCompletedTime === 'string' && lastCompletedTime.trim()) {
    extra.lastCompletedTime = lastCompletedTime.trim();
  }
  if (typeof source === 'string' && source.trim()) {
    extra.source = source.trim();
  }
  if (typeof trajectoryType === 'string' && trajectoryType.trim()) {
    extra.trajectoryType = trajectoryType.trim();
  }
  if (forkedFrom) {
    extra.forkedFrom = forkedFrom;
  }

  return {
    cascadeId,
    shortId: String(cascadeId || '').slice(0, 8),
    hasTitle: Boolean(title),
    titleSource,
    title,
    summary: entry.summary || '',
    status: entry.status || 'CASCADE_RUN_STATUS_IDLE',
    stepCount: Number(entry.stepCount || 0),
    lastModifiedTime: entry.lastModifiedTime || entry.createdTime || null,
    createdTime: entry.createdTime || null,
    workspaceUri: ws0.workspaceFolderAbsoluteUri || ws0.workspaceUri || null,
    gitRootUri: ws0.gitRootAbsoluteUri || ws0.gitRootUri || null,
    repoName: ws0.repository?.computedName || ws0.repository?.name || ws0.repoName || null,
    branchName: ws0.branchName || null,
    workspaces,
    ...extra
  };
}

const INTERNAL_MODEL_ID_RE = /^(?:tab_|gemini-flash-worker|.*-sonar$|.*-tiered(?:-|$))/i;
const PLACEHOLDER_ENUM_RE = /^MODEL_PLACEHOLDER_M\d+$/i;

function isInternalAvailModel(enumId, modelId, item) {
  if (INTERNAL_MODEL_ID_RE.test(modelId) || INTERNAL_MODEL_ID_RE.test(enumId)) {
    return true;
  }
  const hasHumanName = Boolean(
    (typeof item?.displayName === 'string' && item.displayName.trim() && !PLACEHOLDER_ENUM_RE.test(item.displayName.trim()))
    || (typeof item?.label === 'string' && item.label.trim() && !PLACEHOLDER_ENUM_RE.test(item.label.trim()))
  );
  return !hasHumanName;
}

function classifyBadge(tagTitle, tagDescription) {
  const title = typeof tagTitle === 'string' ? tagTitle.trim() : '';
  if (!title) return undefined;
  const lower = title.toLowerCase();
  let kind = 'notice';
  let labelKey = 'models.badge.notice';
  if (lower === 'new') {
    kind = 'new';
    labelKey = 'models.badge.new';
  } else if (lower.includes('leaving')) {
    kind = 'leaving_soon';
    labelKey = 'models.badge.leaving_soon';
  } else if (lower.includes('beta')) {
    kind = 'beta';
    labelKey = 'models.badge.beta';
  }
  return {
    kind,
    labelKey,
    rawTitle: title,
    ...(typeof tagDescription === 'string' && tagDescription.trim()
      ? { description: tagDescription.trim() }
      : {})
  };
}

function buildQuotaSummary(quotaInfo) {
  if (!isPlainObject(quotaInfo)) return null;
  const frac = Number(quotaInfo.remainingFraction);
  if (!Number.isFinite(frac)) return null;
  return {
    remainingFraction: frac,
    resetTime: typeof quotaInfo.resetTime === 'string' ? quotaInfo.resetTime : null
  };
}

const THINKING_LEVEL_BY_NUM = Object.freeze({
  1: 'low',
  2: 'medium',
  3: 'high',
  100: 'xhigh'
});

const THINKING_NUM_BY_SUFFIX = Object.freeze({
  low: 1,
  medium: 2,
  high: 3,
  xhigh: 100
});

const THINKING_DISPLAY_NAME = Object.freeze({
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra High'
});

function normalizeThinkingSuffix(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return THINKING_LEVEL_BY_NUM[raw] || null;
  }
  const str = String(raw).trim();
  if (!str) return null;
  if (/^\d+$/.test(str)) {
    return THINKING_LEVEL_BY_NUM[Number(str)] || null;
  }
  const lower = str.toLowerCase().replace(/^thinking_level_/, '');
  if (lower === 'x-high' || lower === 'extra high' || lower === 'extra_high' || lower === 'xhigh') {
    return 'xhigh';
  }
  if (lower === 'med' || lower === 'medium') return 'medium';
  if (lower === 'low' || lower === 'high') return lower;
  return null;
}

function isOrchestratorEntry(entry) {
  const modelId = String(entry?.modelId || '');
  const label = String(entry?.label || entry?.displayName || '');
  return /^gemini-pro-orchestrator/i.test(modelId) || /^Orchestrator\s*\(/i.test(label);
}

function resolveOrchestratorPlannerInfo(entry, groupedModelsMap) {
  const modelId = String(entry?.modelId || '').trim();
  const label = String(entry?.label || entry?.displayName || '').trim();
  const match = label.match(/^Orchestrator\s*\(([^)]+)\)/i);
  const parenName = match ? match[1].trim() : '';

  let familyId = '';
  if (/^gemini-pro-orchestrator-(.+)$/i.test(modelId)) {
    const suffix = modelId.replace(/^gemini-pro-orchestrator-/i, '').toLowerCase();
    familyId = suffix.startsWith('gemini-') ? suffix : `gemini-4-${suffix}`;
  } else if (modelId === 'gemini-pro-orchestrator') {
    familyId = 'gemini-4-carbon';
  } else if (parenName) {
    familyId = `gemini-4-${parenName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  } else {
    familyId = modelId || String(entry?.id || 'orchestrator').toLowerCase();
  }

  const groupMeta = isPlainObject(groupedModelsMap?.[familyId]) ? groupedModelsMap[familyId] : null;
  const plannerDisplayName = groupMeta?.displayName
    || (parenName ? (/^gemini/i.test(parenName) ? parenName : `Gemini 4 ${parenName}`) : (label || familyId));

  return { familyId, plannerDisplayName };
}

function buildModelCatalogTree({
  orderedConfigs,
  groupedModelsMap,
  defaultModelId,
  fallbackFlatModels
}) {
  const sourceItems = orderedConfigs.length > 0 ? orderedConfigs : fallbackFlatModels;
  const byModelId = new Map();
  for (const item of sourceItems) {
    if (item.modelId && !byModelId.has(item.modelId)) {
      byModelId.set(item.modelId, item);
    }
  }

  // Map "<familyId>-<thinkingSuffix>" -> group metadata
  const variantToFamily = new Map();
  if (isPlainObject(groupedModelsMap)) {
    for (const [familyId, group] of Object.entries(groupedModelsMap)) {
      if (!isPlainObject(group) || !Array.isArray(group.supportedThinkingLevels)) continue;
      for (const level of group.supportedThinkingLevels) {
        const suffix = String(level?.thinkingSuffix || '').trim();
        if (!suffix) continue;
        variantToFamily.set(`${familyId}-${suffix}`, {
          familyId,
          group
        });
      }
    }
  }

  const nodes = [];
  const emittedFamilies = new Set();
  let emittedOrchestrator = false;
  const orchestratorEntries = sourceItems.filter((item) => isOrchestratorEntry(item));

  for (const entry of sourceItems) {
    if (isOrchestratorEntry(entry)) {
      if (emittedOrchestrator) continue;
      emittedOrchestrator = true;

      const children = orchestratorEntries.map((preset) => {
        const { familyId, plannerDisplayName } = resolveOrchestratorPlannerInfo(preset, groupedModelsMap);
        const badge = classifyBadge(preset.tagTitle, preset.tagDescription);
        const quota = buildQuotaSummary(preset.quotaInfo);
        const presetModelId = preset.modelId || preset.id;
        const defaultThinkingSuffix = normalizeThinkingSuffix(preset.thinkingLevel) || 'high';
        const groupMeta = isPlainObject(groupedModelsMap?.[familyId]) ? groupedModelsMap[familyId] : null;
        const groupSuffixes = Array.isArray(groupMeta?.supportedThinkingLevels)
          ? groupMeta.supportedThinkingLevels
              .map((l) => normalizeThinkingSuffix(l?.thinkingSuffix) || String(l?.thinkingSuffix || '').trim().toLowerCase())
              .filter(Boolean)
          : [];
        const fallbackLevels = (familyId.includes('neon') || defaultThinkingSuffix === 'xhigh')
          ? ['low', 'medium', 'high', 'xhigh']
          : ['low', 'medium', 'high'];
        const supportedThinkingLevels = Array.from(
          new Set([
            ...(groupSuffixes.length > 0 ? groupSuffixes : fallbackLevels),
            defaultThinkingSuffix
          ])
        );
        const thinkingDisplay = THINKING_DISPLAY_NAME[defaultThinkingSuffix] || defaultThinkingSuffix;
        return {
          kind: 'leaf',
          key: `orch/${familyId}`,
          role: 'planner_model',
          label: plannerDisplayName,
          secondaryLabel: `${thinkingDisplay} · → Hydrogen`,
          ...(badge ? { badge } : {}),
          quota,
          disabled: Boolean(preset.disabled),
          ...(preset.recommended || preset.isDefault ? { isRecommended: true } : {}),
          supportedThinkingLevels,
          defaultThinkingSuffix,
          ...(preset.thinkingLevel !== null && preset.thinkingLevel !== undefined
            ? { thinkingLevel: preset.thinkingLevel }
            : {}),
          selectedDisplayLabel: `Orchestrator · ${plannerDisplayName} ${thinkingDisplay}`,
          selection: {
            mode: 'orchestrator_preset',
            requestedModel: preset.id,
            modelId: presetModelId,
            plannerFamilyId: familyId,
            executorFamilyId: 'gemini-4-hydrogen',
            plannerThinkingSuffix: defaultThinkingSuffix
          }
        };
      });

      const hasOpusOrch = children.some((c) => /^orch\/claude-opus/i.test(c.key));
      if (!hasOpusOrch) {
        let opusFamilyId = '';
        let opusGroupMeta = null;
        if (isPlainObject(groupedModelsMap)) {
          for (const [fid, grp] of Object.entries(groupedModelsMap)) {
            if (/^claude-opus/i.test(fid)) {
              opusFamilyId = fid;
              opusGroupMeta = isPlainObject(grp) ? grp : null;
              break;
            }
          }
        }
        const opusItems = sourceItems.filter((item) => {
          const mid = String(item?.modelId || '');
          const lbl = String(item?.displayName || item?.label || '');
          if (opusFamilyId) {
            return mid.startsWith(`${opusFamilyId}-`) || mid === opusFamilyId;
          }
          return /^claude-opus/i.test(mid) || /^claude\s+opus/i.test(lbl);
        });
        if (!opusFamilyId && opusItems.length > 0) {
          const firstMid = String(opusItems[0].modelId || '');
          const m = firstMid.match(/^(claude-opus-[\w.]+)-(?:low|medium|high|xhigh)$/i);
          opusFamilyId = m ? m[1] : 'claude-opus-5-5';
        }
        if (opusFamilyId && (opusItems.length > 0 || opusGroupMeta)) {
          const backingModels = {};
          const suffixOrder = [];
          if (Array.isArray(opusGroupMeta?.supportedThinkingLevels)) {
            for (const lvl of opusGroupMeta.supportedThinkingLevels) {
              const sfx = normalizeThinkingSuffix(lvl?.thinkingSuffix)
                || String(lvl?.thinkingSuffix || '').trim().toLowerCase();
              if (!sfx) continue;
              const cfg = byModelId.get(`${opusFamilyId}-${sfx}`);
              if (cfg) {
                backingModels[sfx] = cfg.id;
                if (!suffixOrder.includes(sfx)) suffixOrder.push(sfx);
              }
            }
          }
          for (const item of opusItems) {
            const mid = String(item.modelId || '');
            const tail = mid.replace(new RegExp(`^${opusFamilyId}-`, 'i'), '');
            const sfx = normalizeThinkingSuffix(item.thinkingLevel) || normalizeThinkingSuffix(tail) || 'medium';
            if (!backingModels[sfx]) backingModels[sfx] = item.id;
            if (!suffixOrder.includes(sfx)) suffixOrder.push(sfx);
          }
          const supportedThinkingLevels = suffixOrder.length > 0 ? suffixOrder : ['low', 'medium', 'high'];
          const defaultSuffix = backingModels.high
            ? 'high'
            : (backingModels.medium ? 'medium' : supportedThinkingLevels[0]);
          const defaultBacking = (defaultSuffix && byModelId.get(`${opusFamilyId}-${defaultSuffix}`))
            || opusItems.find((i) => !i.disabled)
            || opusItems[0]
            || null;
          if (defaultBacking || Object.keys(backingModels).length > 0) {
            const rawOpusName = String(
              opusGroupMeta?.displayName
              || defaultBacking?.displayName
              || defaultBacking?.label
              || 'Claude Opus 5.5'
            ).trim();
            const opusDisplayName = rawOpusName.replace(/\s*\((?:low|medium|high|xhigh)\)\s*$/i, '').trim() || 'Claude Opus 5.5';
            const badge = defaultBacking ? classifyBadge(defaultBacking.tagTitle, defaultBacking.tagDescription) : undefined;
            const quota = defaultBacking ? buildQuotaSummary(defaultBacking.quotaInfo) : null;
            const defaultThinkingDisplay = THINKING_DISPLAY_NAME[defaultSuffix] || 'High';
            children.push({
              kind: 'leaf',
              key: `orch/${opusFamilyId}`,
              role: 'planner_model',
              label: opusDisplayName,
              secondaryLabel: `${defaultThinkingDisplay} · → Hydrogen`,
              ...(badge ? { badge } : {}),
              quota,
              disabled: defaultBacking ? Boolean(defaultBacking.disabled) : false,
              supportedThinkingLevels,
              defaultThinkingSuffix: defaultSuffix,
              selectedDisplayLabel: `Orchestrator · ${opusDisplayName} ${defaultThinkingDisplay}`,
              selection: {
                mode: 'orchestrator_preset',
                requestedModel: `orchestrator:${opusFamilyId}`,
                modelId: `${opusFamilyId}-orchestrator`,
                plannerFamilyId: opusFamilyId,
                executorFamilyId: 'gemini-4-hydrogen',
                plannerThinkingSuffix: defaultSuffix,
                backingModels
              }
            });
          }
        }
      }

      const preferredChild =
        children.find((c) => c.selection.requestedModel === defaultModelId && !c.disabled)
        || children.find((c) => c.key === 'orch/gemini-4-neon' && !c.disabled)
        || children.find((c) => !c.disabled)
        || children[0];
      const firstBadge = children.find((c) => c.badge)?.badge;
      const preferredThinkingDisplay = preferredChild
        ? (THINKING_DISPLAY_NAME[preferredChild.defaultThinkingSuffix] || 'High')
        : 'High';

      nodes.push({
        kind: 'branch',
        key: 'orch',
        role: 'orchestrator_root',
        label: 'Orchestrator',
        ...(preferredChild ? { secondaryLabel: `${preferredChild.label} ${preferredThinkingDisplay}` } : {}),
        ...(firstBadge ? { badge: firstBadge } : {}),
        quota: preferredChild?.quota ?? null,
        disabled: children.length > 0 && children.every((c) => c.disabled),
        ...(preferredChild ? { defaultChildKey: preferredChild.key } : {}),
        children
      });
      continue;
    }

    const familyMatch = entry.modelId ? variantToFamily.get(entry.modelId) : null;
    if (familyMatch) {
      const { familyId, group } = familyMatch;
      if (emittedFamilies.has(familyId)) continue;
      emittedFamilies.add(familyId);

      const familySupportedLevels = [];
      const childSpecs = [];
      for (const level of group.supportedThinkingLevels) {
        const suffix = String(level?.thinkingSuffix || '').trim();
        if (!suffix) continue;
        const variantId = `${familyId}-${suffix}`;
        const cfg = byModelId.get(variantId);
        if (!cfg) continue;
        familySupportedLevels.push(suffix);
        childSpecs.push({ level, suffix, variantId, cfg });
      }

      const children = childSpecs.map(({ level, suffix, variantId, cfg }) => {
        const thinkingLabel = String(level.thinkingDisplayName || suffix).trim();
        const badge = classifyBadge(cfg.tagTitle, cfg.tagDescription);
        const quota = buildQuotaSummary(cfg.quotaInfo);
        const familyLabel = String(group.displayName || familyId).trim();
        return {
          kind: 'leaf',
          key: `family/${familyId}/${suffix}`,
          role: 'thinking_level',
          label: thinkingLabel,
          ...(badge ? { badge } : {}),
          quota,
          disabled: Boolean(cfg.disabled),
          ...(suffix === 'medium' || cfg.recommended ? { isRecommended: true } : {}),
          supportedThinkingLevels: [...familySupportedLevels],
          defaultThinkingSuffix: suffix,
          selectedDisplayLabel: `${familyLabel} · ${thinkingLabel}`,
          selection: {
            mode: 'single',
            requestedModel: cfg.id,
            modelId: variantId
          }
        };
      });

      if (children.length > 0) {
        const defaultChild =
          children.find((c) => c.selection.requestedModel === defaultModelId && !c.disabled)
          || children.find((c) => c.key === `family/${familyId}/medium` && !c.disabled)
          || children.find((c) => !c.disabled)
          || children[0];
        const familyBadge = defaultChild?.badge || children.find((c) => c.badge)?.badge;
        nodes.push({
          kind: 'branch',
          key: `family/${familyId}`,
          role: 'family',
          label: String(group.displayName || familyId).trim(),
          ...(defaultChild ? { secondaryLabel: defaultChild.label } : {}),
          ...(familyBadge ? { badge: familyBadge } : {}),
          quota: defaultChild?.quota ?? null,
          disabled: children.every((c) => c.disabled),
          ...(defaultChild ? { defaultChildKey: defaultChild.key } : {}),
          children
        });
        continue;
      }
    }

    // Single-tier / ungrouped model (e.g. GPT-OSS 120B (Medium))
    const slug = String(entry.modelId || entry.id).toLowerCase().replace(/[^a-z0-9._-]+/g, '-');
    const badge = classifyBadge(entry.tagTitle, entry.tagDescription);
    const quota = buildQuotaSummary(entry.quotaInfo);
    const label = entry.displayName || entry.label || entry.id;
    const singleThinking = normalizeThinkingSuffix(entry.thinkingLevel);
    nodes.push({
      kind: 'leaf',
      key: `family/${slug}`,
      role: 'family',
      label,
      ...(badge ? { badge } : {}),
      quota,
      disabled: Boolean(entry.disabled),
      ...(entry.recommended || entry.isDefault ? { isRecommended: true } : {}),
      ...(singleThinking ? { defaultThinkingSuffix: singleThinking } : {}),
      selectedDisplayLabel: label,
      selection: {
        mode: 'single',
        requestedModel: entry.id,
        modelId: entry.modelId || entry.id
      }
    });
  }

  let defaultSelectionKey = null;
  const leaves = [];
  const collectLeaves = (list) => {
    for (const node of list) {
      if (node.kind === 'leaf') leaves.push(node);
      else if (Array.isArray(node.children)) collectLeaves(node.children);
    }
  };
  collectLeaves(nodes);

  const matchedDefault = leaves.find(
    (l) => !l.disabled && (l.selection.requestedModel === defaultModelId || l.selection.modelId === defaultModelId)
  );
  const firstEnabled = leaves.find((l) => !l.disabled);
  defaultSelectionKey = (matchedDefault || firstEnabled || leaves[0])?.key || null;

  return {
    supportsCustomOrchestrator: true,
    defaultSelectionKey,
    nodes
  };
}

function normalizeModelCatalog(userStatusRes, availRes) {
  const userStatusRoot = userStatusRes?.userStatus || userStatusRes || {};
  const modelConfigData = userStatusRoot.cascadeModelConfigData || {};
  const clientConfigs = Array.isArray(modelConfigData.clientModelConfigs)
    ? modelConfigData.clientModelConfigs
    : [];
  const availRoot = availRes?.response || availRes || {};
  const rawAvailModels = availRoot.models;

  const defaultModelId = availRoot.defaultAgentModelId
    || modelConfigData.defaultOverrideModelConfig?.modelOrAlias?.model
    || null;

  const byId = new Map();
  const availByEnum = new Map();
  const availByModelId = new Map();

  const availEntries = Array.isArray(rawAvailModels)
    ? rawAvailModels.map((m) => [m?.modelId || m?.model || m?.id || '', m])
    : (isPlainObject(rawAvailModels) ? Object.entries(rawAvailModels) : []);

  for (const [key, item] of availEntries) {
    if (!isPlainObject(item)) continue;
    const enumId = String(item.model || item.id || key || '').trim();
    if (!enumId) continue;
    const stableModelId = String(item.modelId || (!Array.isArray(rawAvailModels) ? key : '') || '').trim();
    const meta = {
      id: enumId,
      model: enumId,
      modelId: stableModelId || null,
      label: item.label || item.displayName || enumId,
      displayName: item.displayName || item.label || enumId,
      maxTokens: Number.isFinite(Number(item.maxTokens)) ? Number(item.maxTokens) : null,
      disabled: Boolean(item.disabled),
      supportsImages: Boolean(item.supportsImages),
      recommended: Boolean(item.recommended),
      thinkingLevel: item.thinkingLevel ?? null,
      tagTitle: item.tagTitle || null,
      tagDescription: item.tagDescription || null,
      isDefault: enumId === defaultModelId || (stableModelId && stableModelId === defaultModelId),
      quotaInfo: item.quotaInfo || null
    };
    availByEnum.set(enumId, meta);
    if (stableModelId) availByModelId.set(stableModelId, meta);

    // Filter out internal/non-chat models (tab_*, *-sonar, *-tiered, nameless placeholders)
    // unless explicitly whitelisted by clientModelConfigs below.
    if (!isInternalAvailModel(enumId, stableModelId, item)) {
      byId.set(enumId, meta);
    }
  }

  const orderedClientItems = [];
  const seenClientKeys = new Set();

  const pushClientEntry = (cfg) => {
    const id = String(cfg.modelOrAlias?.model || cfg.model || cfg.modelId || '').trim();
    if (!id) return;
    const stableModelId = String(cfg.modelId || '').trim() || null;
    const availMeta = (stableModelId && availByModelId.get(stableModelId)) || availByEnum.get(id) || null;
    const prev = byId.get(id) || availMeta || {
      id,
      model: id,
      modelId: stableModelId,
      label: id,
      displayName: id,
      maxTokens: null,
      disabled: false,
      supportsImages: false,
      recommended: false,
      thinkingLevel: null,
      isDefault: id === defaultModelId,
      quotaInfo: null
    };

    const merged = {
      ...prev,
      id,
      model: id,
      modelId: stableModelId || prev.modelId || null,
      label: cfg.label || prev.label || id,
      displayName: (availMeta?.displayName && !PLACEHOLDER_ENUM_RE.test(availMeta.displayName))
        ? availMeta.displayName
        : (cfg.label || (prev.displayName !== id ? prev.displayName : id)),
      maxTokens: prev.maxTokens ?? null,
      disabled: Boolean(cfg.disabled || cfg.enabled === false || prev.disabled),
      supportsImages: Boolean(cfg.supportsImages || prev.supportsImages),
      recommended: Boolean(cfg.recommended || prev.recommended),
      thinkingLevel: cfg.thinkingLevel ?? prev.thinkingLevel ?? null,
      tagTitle: cfg.tagTitle || prev.tagTitle || null,
      tagDescription: cfg.tagDescription || prev.tagDescription || null,
      quotaInfo: cfg.quotaInfo || prev.quotaInfo || null,
      isDefault: Boolean(id === defaultModelId || (stableModelId && stableModelId === defaultModelId))
    };
    byId.set(id, merged);
    if (!seenClientKeys.has(id)) {
      seenClientKeys.add(id);
      orderedClientItems.push(merged);
    }
  };

  // Respect clientModelSorts or agentModelSorts ordering when present
  const sortLabels = modelConfigData.clientModelSorts?.[0]?.groups?.[0]?.modelLabels;
  const sortModelIds = availRoot.agentModelSorts?.[0]?.groups?.[0]?.modelIds;
  if (Array.isArray(sortLabels) && sortLabels.length > 0) {
    const byLabel = new Map();
    for (const cfg of clientConfigs) {
      if (isPlainObject(cfg) && cfg.label) byLabel.set(cfg.label, cfg);
    }
    for (const lbl of sortLabels) {
      const cfg = byLabel.get(lbl);
      if (cfg) pushClientEntry(cfg);
    }
  } else if (Array.isArray(sortModelIds) && sortModelIds.length > 0) {
    const byCfgModelId = new Map();
    for (const cfg of clientConfigs) {
      if (isPlainObject(cfg) && cfg.modelId) byCfgModelId.set(cfg.modelId, cfg);
    }
    for (const mid of sortModelIds) {
      const cfg = byCfgModelId.get(mid);
      if (cfg) pushClientEntry(cfg);
    }
  }

  for (const cfg of clientConfigs) {
    if (isPlainObject(cfg)) pushClientEntry(cfg);
  }

  // Ensure mergedModels follows clientConfigs order first when clientConfigs exist
  const finalModelsMap = new Map();
  for (const item of orderedClientItems) {
    finalModelsMap.set(item.id, item);
  }
  if (clientConfigs.length === 0) {
    for (const [id, item] of byId.entries()) {
      finalModelsMap.set(id, item);
    }
  } else {
    // Preserve explicit non-internal avail models (e.g. unit test fixtures adding MODEL_C)
    for (const [id, item] of byId.entries()) {
      if (!finalModelsMap.has(id) && !PLACEHOLDER_ENUM_RE.test(id)) {
        finalModelsMap.set(id, item);
      }
    }
  }

  const groupedModelsMap = isPlainObject(modelConfigData.groupedModels)
    ? modelConfigData.groupedModels
    : (isPlainObject(availRoot.groupedModels) ? availRoot.groupedModels : null);

  const groups = Array.isArray(availRoot.groupedModels)
    ? availRoot.groupedModels
    : (groupedModelsMap
      ? Object.entries(groupedModelsMap).map(([groupId, g]) => ({ groupId, ...g }))
      : (Array.isArray(availRoot.agentModelSorts) ? availRoot.agentModelSorts : []));

  const flatModels = Array.from(finalModelsMap.values());
  let canonicalDefaultModelId = defaultModelId;
  if (defaultModelId) {
    const matched = flatModels.find(
      (m) => m.id === defaultModelId || m.modelId === defaultModelId
    ) || availByModelId.get(defaultModelId) || availByEnum.get(defaultModelId);
    if (matched?.id) {
      canonicalDefaultModelId = matched.id;
    }
  }
  for (const item of flatModels) {
    item.isDefault = Boolean(
      canonicalDefaultModelId &&
      (item.id === canonicalDefaultModelId || item.modelId === canonicalDefaultModelId)
    );
  }

  const tree = buildModelCatalogTree({
    orderedConfigs: orderedClientItems,
    groupedModelsMap,
    defaultModelId: canonicalDefaultModelId,
    fallbackFlatModels: flatModels
  });

  return {
    ok: true,
    defaultModelId: canonicalDefaultModelId,
    models: flatModels,
    groups,
    tree
  };
}

function buildMessageItems(text, attachments) {
  const items = [];
  if (typeof text === 'string' && text.trim().length > 0) {
    items.push({ text });
  }
  if (!Array.isArray(attachments) || attachments.length === 0) {
    return items;
  }
  for (const att of attachments) {
    if (typeof att === 'string' && att.trim()) {
      items.push({ text: att });
    } else if (isPlainObject(att) && typeof att.text === 'string' && att.text.trim()) {
      items.push({ text: att.text });
    } else if (isPlainObject(att) && typeof att.content === 'string') {
      const label = typeof att.name === 'string' && att.name.trim() ? att.name.trim() : 'file';
      items.push({ text: `[Attachment: ${label}]\n${att.content}` });
    }
  }
  return items;
}

function normalizeImageAttachments(images) {
  if (!Array.isArray(images) || images.length === 0) return [];
  const out = [];
  for (const img of images) {
    if (!isPlainObject(img)) continue;
    if (typeof img.inlineData === 'string' && img.inlineData) {
      out.push({
        mimeType: img.mimeType || img.mime || 'image/jpeg',
        inlineData: img.inlineData
      });
      continue;
    }
    if (typeof img.dataUrl === 'string' && img.dataUrl.startsWith('data:')) {
      const m = img.dataUrl.match(/^data:([^;]+);base64,(.+)$/);
      if (m) {
        out.push({
          mimeType: img.mime || m[1] || 'image/jpeg',
          inlineData: m[2]
        });
      }
    }
  }
  return out;
}

function buildConversationalPlannerConfig(mode) {
  if (typeof mode !== 'string' || !mode.trim()) return null;
  const clean = mode.trim().toLowerCase();
  if (clean === 'plan' || clean === 'read_only' || clean === 'readonly') {
    return {
      plannerMode: 'CONVERSATIONAL_PLANNER_MODE_READ_ONLY',
      agenticMode: false
    };
  }
  if (clean === 'chat' || clean === 'default' || clean === 'agent') {
    return {
      plannerMode: 'CONVERSATIONAL_PLANNER_MODE_DEFAULT',
      agenticMode: true
    };
  }
  return null;
}

const CONFIRM_INTERACTION_FIELDS = [
  'approvalInteraction',
  'mcp',
  'openBrowserUrl',
  'executeBrowserJavaScript',
  'captureBrowserScreenshot',
  'clickBrowserPixel',
  'readUrlContent',
  'sendCommandInput'
];

/** @param {Record<string, any>} opts */
function buildApprovalInteractionPayload({ step, allow, payload = {} }) {
  const reqInteraction = isPlainObject(step?.requestedInteraction?.interaction)
    ? step.requestedInteraction.interaction
    : (isPlainObject(step?.requestedInteraction)
      ? step.requestedInteraction
      : (isPlainObject(payload?.requestedInteraction) ? payload.requestedInteraction : {}));

  for (const field of CONFIRM_INTERACTION_FIELDS) {
    if (reqInteraction[field] !== undefined) {
      return {
        interactionType: field,
        body: { confirm: allow }
      };
    }
  }

  if (reqInteraction.filePermission !== undefined) {
    return {
      interactionType: 'filePermission',
      body: {
        allow,
        scope: payload?.scope || 'PERMISSION_SCOPE_ONCE',
        absolutePathUri: reqInteraction.filePermission?.absolutePathUri || payload?.absolutePathUri || ''
      }
    };
  }

  if (
    reqInteraction.runCommand !== undefined ||
    (reqInteraction.permission === undefined && step?.type === 'CORTEX_STEP_TYPE_RUN_COMMAND')
  ) {
    const cmdLine =
      payload?.submittedCommandLine ||
      reqInteraction.runCommand?.proposedCommandLine ||
      step?.runCommand?.proposedCommandLine ||
      step?.runCommand?.commandLine ||
      '';
    return {
      interactionType: 'runCommand',
      body: {
        confirm: allow,
        ...(cmdLine ? { proposedCommandLine: cmdLine, submittedCommandLine: cmdLine } : {}),
        ...(payload?.sandboxOverride !== undefined ? { sandboxOverride: Boolean(payload.sandboxOverride) } : {})
      }
    };
  }

  return {
    interactionType: 'permission',
    body: {
      allow,
      scope: payload?.scope || 'PERMISSION_SCOPE_ONCE',
      ...(payload?.editedTarget ? { editedTarget: payload.editedTarget } : {}),
      ...(payload?.userDenyInstruction ? { userDenyInstruction: payload.userDenyInstruction } : {})
    }
  };
}

function normalizeQuestionOptions(rawOptions) {
  if (!Array.isArray(rawOptions)) return [];
  return rawOptions.map((opt, idx) => {
    if (typeof opt === 'string') {
      return { id: opt, text: opt };
    }
    if (isPlainObject(opt)) {
      const text = String(opt.text || opt.label || opt.id || `Option ${idx + 1}`);
      const id = String(opt.id || opt.value || opt.label || opt.text || String(idx));
      return { id, text };
    }
    return { id: String(idx), text: String(opt) };
  });
}

function resolveSelectedOptionIds(rawSelected, rawOptions, normalizedOptions) {
  if (!Array.isArray(rawSelected) || rawSelected.length === 0) return [];
  const rawList = Array.isArray(rawOptions) ? rawOptions : [];
  const seen = new Set();
  const resolved = [];
  for (const item of rawSelected) {
    const val = String(item ?? '').trim();
    if (!val) continue;
    let canonicalId = val;
    const directMatch = normalizedOptions.find((o) => o.id === val || o.text === val);
    if (directMatch) {
      canonicalId = directMatch.id;
    } else {
      const rawIdx = rawList.findIndex((rawOpt) => {
        if (typeof rawOpt === 'string') return rawOpt === val;
        if (!isPlainObject(rawOpt)) return false;
        return [rawOpt.id, rawOpt.value, rawOpt.label, rawOpt.text].some(
          (cand) => typeof cand === 'string' && cand === val
        );
      });
      if (rawIdx >= 0 && normalizedOptions[rawIdx]) {
        canonicalId = normalizedOptions[rawIdx].id;
      }
    }
    if (!seen.has(canonicalId)) {
      seen.add(canonicalId);
      resolved.push(canonicalId);
    }
  }
  return resolved;
}

function buildAskQuestionResponses(step, answers, payload = {}) {
  if (isPlainObject(answers) && Array.isArray(answers.responses)) {
    return answers.responses;
  }
  if (isPlainObject(payload) && Array.isArray(payload.responses)) {
    return payload.responses;
  }

  const stepQuestions =
    step?.requestedInteraction?.interaction?.askQuestion?.questions ||
    step?.requestedInteraction?.askQuestion?.questions ||
    step?.askQuestion?.questions ||
    [];

  const answerList = Array.isArray(answers) ? answers : (isPlainObject(answers) ? [answers] : []);
  const count = Math.max(stepQuestions.length, answerList.length);
  const responses = [];

  for (let idx = 0; idx < count; idx++) {
    const rawQ = stepQuestions[idx];
    const qObj = isPlainObject(rawQ) ? rawQ : {};
    const matchedAns = answerList.find((a) => isPlainObject(a) && a.index === idx) ?? answerList[idx];
    const ansObj = isPlainObject(matchedAns) ? matchedAns : {};

    const questionText =
      (typeof rawQ === 'string' ? rawQ : null) ||
      qObj.question ||
      qObj.prompt ||
      qObj.text ||
      ansObj.question ||
      `Question ${idx + 1}`;

    const rawOptions = qObj.options || ansObj.options;
    const options = normalizeQuestionOptions(rawOptions);

    if (Array.isArray(ansObj.selectedOptionIds) || typeof ansObj.writeInResponse === 'string') {
      const selectedOptionIds = resolveSelectedOptionIds(ansObj.selectedOptionIds, rawOptions, options);
      responses.push({
        question: String(questionText),
        options,
        isMultiSelect: Boolean(qObj.isMultiSelect ?? ansObj.isMultiSelect),
        selectedOptionIds,
        writeInResponse: typeof ansObj.writeInResponse === 'string' ? ansObj.writeInResponse : '',
        skipped: Boolean(ansObj.skipped)
      });
      continue;
    }

    const ansText = typeof matchedAns === 'string'
      ? matchedAns
      : (typeof ansObj.answer === 'string' ? ansObj.answer : '');
    const matchedOpt = options.find((o) => o.id === ansText || o.text === ansText);
    responses.push({
      question: String(questionText),
      options,
      isMultiSelect: Boolean(qObj.isMultiSelect),
      selectedOptionIds: matchedOpt ? [matchedOpt.id] : [],
      writeInResponse: matchedOpt ? '' : ansText,
      skipped: Boolean(ansObj.skipped)
    });
  }

  return responses;
}

/** @param {Record<string, any>} [opts] */
function createHarnessAdapter({
  rpc,
  detailTimeoutMs = DEFAULT_DETAIL_TIMEOUT_MS,
  pollTimeoutMs = DEFAULT_POLL_TIMEOUT_MS,
  detailCacheTtlMs = DEFAULT_DETAIL_CACHE_TTL_MS
} = {}) {
  if (!rpc || typeof rpc.call !== 'function') {
    throw new TypeError('createHarnessAdapter requires an rpc transport with .call(method, params)');
  }

  const resolvedDetailTimeoutMs = Number.isFinite(Number(detailTimeoutMs)) && Number(detailTimeoutMs) > 0
    ? Number(detailTimeoutMs)
    : DEFAULT_DETAIL_TIMEOUT_MS;
  const resolvedPollTimeoutMs = Number.isFinite(Number(pollTimeoutMs)) && Number(pollTimeoutMs) > 0
    ? Number(pollTimeoutMs)
    : DEFAULT_POLL_TIMEOUT_MS;
  const resolvedDetailCacheTtlMs = Number.isFinite(Number(detailCacheTtlMs)) && Number(detailCacheTtlMs) >= 0
    ? Number(detailCacheTtlMs)
    : DEFAULT_DETAIL_CACHE_TTL_MS;

  // Per-session cursor: { stepOffset: number, fingerprints: Map<number, string> }
  const sessionCursors = new Map();
  const createdCascadeIds = new Set();
  const detailCache = new Map(); // cascadeId -> { fetchedAt, detail, rawSteps }
  const trajectoryIdByCascade = new Map(); // cascadeId -> trajectoryId
  const inflightDetails = new Map(); // cascadeId -> Promise
  let inflightSessionsPromises = { active: null, archived: null };
  let sessionsListCache = { active: null, archived: null }; // mode -> { fetchedAt, sessions }
  let conversationServiceSupported = null;
  const modelCatalogCache = {
    variantMap: new Map(),
    idToFamily: new Map(),
    orchestratorIds: new Set(),
    orchestratorBackingMap: new Map()
  };

  function getCachedDetailEntry(cascadeId) {
    if (resolvedDetailCacheTtlMs <= 0) return null;
    const entry = detailCache.get(cascadeId);
    if (!entry) return null;
    if ((Date.now() - entry.fetchedAt) >= resolvedDetailCacheTtlMs) {
      detailCache.delete(cascadeId);
      return null;
    }
    return entry;
  }

  function setCachedDetailEntry(cascadeId, detail, rawSteps) {
    if (resolvedDetailCacheTtlMs <= 0) return;
    detailCache.delete(cascadeId);
    detailCache.set(cascadeId, {
      fetchedAt: Date.now(),
      detail,
      rawSteps: Array.isArray(rawSteps) ? rawSteps : []
    });
    while (detailCache.size > DEFAULT_DETAIL_CACHE_MAX_ENTRIES) {
      const oldestKey = detailCache.keys().next().value;
      if (!oldestKey) break;
      detailCache.delete(oldestKey);
    }
  }

  function invalidateDetailCache(cascadeId = null) {
    if (cascadeId === undefined || cascadeId === null) {
      detailCache.clear();
      return;
    }
    detailCache.delete(String(cascadeId).trim());
  }

  function invalidateSessionsCache() {
    sessionsListCache.active = null;
    sessionsListCache.archived = null;
  }

  function isConversationServiceUnsupportedError(msg = '') {
    return /unknown service|unknown method|unimplemented|not found.*method|404.*product\.v1\.ConversationService|method.*not allowed|rpc_method_blocked/i.test(String(msg || ''));
  }

  function isConversationNotFoundError(msg = '') {
    return /conversation not found|trajectory not found|cascade not found|not_found|no such conversation|does not exist/i.test(String(msg || ''));
  }

  async function callConversationServiceDetailed(method, payload = {}, opts = {}) {
    if (conversationServiceSupported === false) {
      return { ok: false, data: null, unsupported: true, notFound: false, errorMessage: 'CONVERSATION_SERVICE_UNSUPPORTED' };
    }
    try {
      const res = await rpc.call(`product.v1.ConversationService/${method}`, payload, opts);
      if (res && typeof res === 'object') {
        conversationServiceSupported = true;
        return { ok: true, data: res, unsupported: false, notFound: false, errorMessage: '' };
      }
      return { ok: false, data: null, unsupported: false, notFound: false, errorMessage: 'INVALID_RPC_RESPONSE' };
    } catch (err) {
      const msg = String(err?.message || '');
      const notFound = isConversationNotFoundError(msg);
      const unsupported = isConversationServiceUnsupportedError(msg);
      if (unsupported) {
        conversationServiceSupported = false;
      } else if (notFound) {
        conversationServiceSupported = true;
      }
      return { ok: false, data: null, unsupported, notFound, errorMessage: msg };
    }
  }

  async function listNativeConversations({ includeArchived = false } = {}) {
    if (conversationServiceSupported === false) return null;
    const all = [];
    const seen = new Set();
    let pageToken = '';
    for (let page = 0; page < 5; page += 1) {
      const res = await callConversationServiceDetailed('ListConversations', {
        pageSize: 100,
        includeArchived: Boolean(includeArchived),
        ...(pageToken ? { pageToken } : {})
      }, { timeoutMs: 8000 });
      if (!res.ok || !Array.isArray(res.data?.conversations)) {
        return page === 0 ? null : all;
      }
      for (const conv of res.data.conversations) {
        const id = String(conv?.id || '').trim();
        if (!id || seen.has(id)) continue;
        seen.add(id);
        all.push(conv);
      }
      if (!res.data.nextPageToken || res.data.conversations.length === 0) break;
      pageToken = String(res.data.nextPageToken);
    }
    return all;
  }

  function mergeNativeConversationWithTrajectory(conv, traj) {
    const cid = String(conv?.id || traj?.cascadeId || '').trim();
    const runState = String(conv?.state?.runState || '').trim();
    const nativeRunning = runState === 'RUN_STATE_RUNNING' || runState === 'RUN_STATE_CANCELLING';
    const status = nativeRunning
      ? 'CASCADE_RUN_STATUS_RUNNING'
      : (traj?.status || 'CASCADE_RUN_STATUS_IDLE');
    const annTitle = typeof conv?.annotations?.title === 'string' ? conv.annotations.title.trim() : '';
    const stateSummary = typeof conv?.state?.summary === 'string' ? conv.state.summary.trim() : '';
    const resolvedTitle = annTitle || traj?.title || stateSummary || '';
    const resolvedSummary = stateSummary || traj?.summary || resolvedTitle;
    const createdTime = conv?.metadata?.createTime || traj?.createdTime || null;
    const lastModifiedTime = traj?.lastModifiedTime || conv?.state?.updateTime || createdTime || null;
    const rootConversationId = (typeof conv?.metadata?.rootConversationId === 'string' && conv.metadata.rootConversationId.trim())
      ? conv.metadata.rootConversationId.trim()
      : (traj?.rootConversationId || null);
    const parentConversationId = (typeof conv?.metadata?.parentConversationId === 'string' && conv.metadata.parentConversationId.trim())
      ? conv.metadata.parentConversationId.trim()
      : (traj?.parentConversationId || (rootConversationId && rootConversationId !== cid ? rootConversationId : null));
    return {
      ...(traj || {}),
      cascadeId: cid,
      title: resolvedTitle,
      hasTitle: Boolean(resolvedTitle),
      titleSource: annTitle ? 'title' : (traj?.titleSource || (resolvedTitle ? 'title' : 'none')),
      summary: resolvedSummary,
      status,
      notFullyIdle: Boolean(traj?.notFullyIdle || nativeRunning),
      stepCount: Number.isFinite(Number(traj?.stepCount)) ? Number(traj.stepCount) : 0,
      createdTime,
      lastModifiedTime,
      ...(traj?.lastCompletedTime ? { lastCompletedTime: traj.lastCompletedTime } : {}),
      ...(traj?.workspaceUri ? { workspaceUri: traj.workspaceUri } : {}),
      ...(Array.isArray(traj?.workspaces) ? { workspaces: traj.workspaces } : {}),
      ...(parentConversationId ? { parentConversationId } : {}),
      ...(rootConversationId ? { rootConversationId } : {}),
      nativePinned: Boolean(conv?.annotations?.pinned),
      nativeArchived: Boolean(conv?.annotations?.archived),
      fromConversationService: true
    };
  }

  function hasApprovalStepData(step) {
    if (!isPlainObject(step)) return false;
    const reqInt = step.requestedInteraction?.interaction || step.requestedInteraction;
    if (isPlainObject(reqInt) && Object.keys(reqInt).length > 0) return true;
    if (step.type === 'CORTEX_STEP_TYPE_RUN_COMMAND') return true;
    const st = String(step.status || '').toUpperCase();
    return st.includes('PENDING') || st.includes('WAITING');
  }

  function hasAskQuestionStepData(step) {
    if (!isPlainObject(step)) return false;
    const stepQs = step.requestedInteraction?.interaction?.askQuestion?.questions
      || step.requestedInteraction?.askQuestion?.questions
      || step.askQuestion?.questions;
    if (Array.isArray(stepQs) && stepQs.length > 0) return true;
    return step.type === 'CORTEX_STEP_TYPE_ASK_QUESTION';
  }

  function rememberTrajectoryId(cascadeId, trajectoryId) {
    const cid = typeof cascadeId === 'string' ? cascadeId.trim() : '';
    const tid = typeof trajectoryId === 'string' ? trajectoryId.trim() : '';
    if (!cid || !tid) return;
    trajectoryIdByCascade.delete(cid);
    trajectoryIdByCascade.set(cid, tid);
    while (trajectoryIdByCascade.size > 256) {
      const oldest = trajectoryIdByCascade.keys().next().value;
      if (!oldest) break;
      trajectoryIdByCascade.delete(oldest);
    }
  }

  async function fetchStepForInteraction(rpcClient, cascadeId, stepIdx, validator, hintTrajectoryId = null) {
    let step = null;
    let trajectoryId = (typeof hintTrajectoryId === 'string' && hintTrajectoryId.trim())
      ? hintTrajectoryId.trim()
      : (trajectoryIdByCascade.get(cascadeId) || null);

    try {
      const stepsResp = await rpcClient.call('GetCascadeTrajectorySteps', {
        cascadeId,
        stepOffset: stepIdx
      });
      const rawSteps = Array.isArray(stepsResp?.steps)
        ? stepsResp.steps
        : (Array.isArray(stepsResp?.trajectory?.steps) ? stepsResp.trajectory.steps : []);
      const directByIndex = rawSteps.find((s) => Number.isInteger(s?.stepIndex) && s.stepIndex === stepIdx) || null;
      const offsetMatched = directByIndex
        || rawSteps.find((s, i) => (Number.isInteger(s?.stepIndex) ? s.stepIndex : stepIdx + i) === stepIdx)
        || null;
      const fullSliceMatched = (!offsetMatched || (validator && !validator(offsetMatched))) && rawSteps[stepIdx]
        ? rawSteps[stepIdx]
        : null;
      const matched = (offsetMatched && (!validator || validator(offsetMatched)))
        ? offsetMatched
        : (fullSliceMatched && (!validator || validator(fullSliceMatched)) ? fullSliceMatched : null);
      const respTrajId = stepsResp?.trajectory?.trajectoryId || stepsResp?.trajectoryId || null;
      if (respTrajId) {
        trajectoryId = respTrajId;
        rememberTrajectoryId(cascadeId, respTrajId);
      }
      if (matched) {
        step = matched;
      }
    } catch {
      // Fall back to GetCascadeTrajectory below
    }

    const hasStepOwnTrajectory = Boolean(step?.sourceTrajectoryStepInfo?.trajectoryId);
    if (!step || (!trajectoryId && !hasStepOwnTrajectory)) {
      try {
        const detail = await rpcClient.call('GetCascadeTrajectory', { cascadeId });
        const trajectory = isPlainObject(detail?.trajectory) ? detail.trajectory : (isPlainObject(detail) ? detail : {});
        const steps = Array.isArray(trajectory.steps)
          ? trajectory.steps
          : (Array.isArray(detail?.steps) ? detail.steps : []);
        if (!step) {
          step = steps.find((s, i) => (Number.isInteger(s?.stepIndex) ? s.stepIndex : i) === stepIdx) || steps[stepIdx] || null;
        }
        if (trajectory.trajectoryId) {
          trajectoryId = trajectory.trajectoryId;
          rememberTrajectoryId(cascadeId, trajectory.trajectoryId);
        }
      } catch (err) {
        if (!step) throw err;
      }
    }

    return { step, trajectoryId };
  }

  function seedCursorFromEvents(cascadeId, events) {
    const cursor = getOrCreateCursor(cascadeId);
    cursor.fingerprints.clear();
    let contiguousTerminal = 0;
    for (const ev of events) {
      if (ev.seq !== contiguousTerminal) break;
      if (!TERMINAL_STEP_STATUSES.has(ev.status)) break;
      contiguousTerminal++;
    }
    cursor.stepOffset = contiguousTerminal;
    for (const ev of events) {
      if (ev.seq >= contiguousTerminal) {
        cursor.fingerprints.set(ev.seq, computeEventFingerprint(ev));
      }
    }
  }

  function updateModelCatalogCache(catalog) {
    modelCatalogCache.variantMap.clear();
    modelCatalogCache.idToFamily.clear();
    modelCatalogCache.orchestratorIds.clear();
    modelCatalogCache.orchestratorBackingMap.clear();

    const walk = (nodes) => {
      if (!Array.isArray(nodes)) return;
      for (const node of nodes) {
        if (!node || typeof node !== 'object') continue;
        if (node.kind === 'leaf' && node.selection) {
          const req = String(node.selection.requestedModel || '').trim();
          const mid = String(node.selection.modelId || '').trim();
          if (node.selection.mode === 'orchestrator_preset') {
            if (req) modelCatalogCache.orchestratorIds.add(req);
            if (mid) modelCatalogCache.orchestratorIds.add(mid);
            if (isPlainObject(node.selection.backingModels)) {
              if (req) modelCatalogCache.orchestratorBackingMap.set(req, node.selection.backingModels);
              if (mid) modelCatalogCache.orchestratorBackingMap.set(mid, node.selection.backingModels);
            }
          } else if (node.role === 'thinking_level' && node.key.startsWith('family/')) {
            const parts = node.key.split('/');
            if (parts.length >= 3) {
              const familyId = parts[1];
              const suffix = normalizeThinkingSuffix(parts[2]) || parts[2];
              if (req) modelCatalogCache.idToFamily.set(req, familyId);
              if (mid) modelCatalogCache.idToFamily.set(mid, familyId);
              if (familyId && suffix && req) {
                modelCatalogCache.variantMap.set(`${familyId}:${suffix}`, req);
              }
            }
          }
        } else if (Array.isArray(node.children)) {
          walk(node.children);
        }
      }
    };
    walk(catalog?.tree?.nodes);
  }

  function getOrCreateCursor(cascadeId) {
    let cursor = sessionCursors.get(cascadeId);
    if (!cursor) {
      cursor = { stepOffset: 0, fingerprints: new Map() };
      sessionCursors.set(cascadeId, cursor);
    }
    return cursor;
  }

  function assertCascadeId(cascadeId) {
    if (typeof cascadeId !== 'string' || !cascadeId.trim()) {
      throw createAdapterError('cascadeId is required', 400, 'INVALID_CASCADE_ID');
    }
    return cascadeId.trim();
  }

  function buildSessionDetailPayload(id, resp, overrideRawSteps = null, overrideStatus = null, overrideNumTotal = null) {
    const trajectory = isPlainObject(resp?.trajectory) ? resp.trajectory : (isPlainObject(resp) ? resp : {});
    const rawSteps = Array.isArray(overrideRawSteps)
      ? overrideRawSteps
      : (Array.isArray(trajectory.steps)
          ? trajectory.steps
          : (Array.isArray(resp?.steps) ? resp.steps : []));
    const events = rawSteps.map((step, idx) => {
      const seq = Number.isInteger(step?.stepIndex) ? step.stepIndex : idx;
      return normalizeStepToSessionEvent(step, seq);
    });
    const hasNonTerminal = events.some((ev) => !TERMINAL_STEP_STATUSES.has(ev.status));
    const status = (typeof resp?.status === 'string' && resp.status.trim())
      || (typeof trajectory.status === 'string' && trajectory.status.trim())
      || (typeof overrideStatus === 'string' && overrideStatus.trim())
      || (hasNonTerminal ? 'CASCADE_RUN_STATUS_RUNNING' : 'CASCADE_RUN_STATUS_IDLE');
    const rawNumTotal = overrideNumTotal !== null && overrideNumTotal !== undefined
      ? overrideNumTotal
      : resp?.numTotalSteps;
    const hasNumTotal = rawNumTotal !== null
      && rawNumTotal !== undefined
      && Number.isFinite(Number(rawNumTotal));
    const session = {
      cascadeId: trajectory.cascadeId || id,
      trajectoryId: trajectory.trajectoryId || null,
      trajectoryType: trajectory.trajectoryType || null,
      status,
      numTotalSteps: hasNumTotal ? Number(rawNumTotal) : rawSteps.length,
      source: trajectory.source || null,
      metadata: trajectory.metadata || null,
      generatorMetadata: Array.isArray(trajectory.generatorMetadata) ? trajectory.generatorMetadata : []
    };
    if (session.trajectoryId) {
      rememberTrajectoryId(id, session.trajectoryId);
    }
    return {
      detail: { ok: true, session, events },
      rawSteps
    };
  }

  function buildEmptyCreatedSessionDetail(id) {
    return {
      ok: true,
      session: {
        cascadeId: id,
        trajectoryId: null,
        trajectoryType: null,
        status: 'CASCADE_RUN_STATUS_IDLE',
        numTotalSteps: 0,
        source: null,
        metadata: null,
        generatorMetadata: []
      },
      events: []
    };
  }

  return {
    invalidateSessionsCache,

    async listSessions({ limit = 50, includeArchived = false } = {}) {
      const useCache = !isTestModeEnv();
      const cacheKey = includeArchived ? 'archived' : 'active';
      const nowMs = Date.now();
      let sessions = null;
      const cachedBucket = sessionsListCache[cacheKey];
      if (useCache && cachedBucket && (nowMs - cachedBucket.fetchedAt) < DEFAULT_SESSIONS_CACHE_TTL_MS) {
        sessions = cachedBucket.sessions;
      } else {
        if (!inflightSessionsPromises[cacheKey]) {
          inflightSessionsPromises[cacheKey] = Promise.resolve()
            .then(async () => {
              const [trajOutcome, nativeConvs] = await Promise.all([
                rpc.call('GetAllCascadeTrajectories', {}).then(
                  (value) => ({ ok: true, value }),
                  (err) => ({ ok: false, err })
                ),
                listNativeConversations({ includeArchived: Boolean(includeArchived) }).catch(() => null)
              ]);
              if (!trajOutcome.ok && !Array.isArray(nativeConvs)) {
                throw trajOutcome.err;
              }
              const resp = trajOutcome.ok ? trajOutcome.value : null;
              const summaries = isPlainObject(resp?.trajectorySummaries) ? resp.trajectorySummaries : {};
              const trajSessions = Object.entries(summaries)
                .map(([cascadeId, item]) => normalizeSessionSummary(cascadeId, item));

              let normalized;
              if (Array.isArray(nativeConvs)) {
                const trajById = new Map(trajSessions.map((t) => [t.cascadeId, t]));
                const seenIds = new Set();
                normalized = [];
                for (const conv of nativeConvs) {
                  const cid = String(conv?.id || '').trim();
                  if (!cid || seenIds.has(cid)) continue;
                  seenIds.add(cid);
                  normalized.push(mergeNativeConversationWithTrajectory(conv, trajById.get(cid) || null));
                }
                for (const cid of createdCascadeIds) {
                  if (seenIds.has(cid)) continue;
                  const traj = trajById.get(cid);
                  if (traj) {
                    seenIds.add(cid);
                    normalized.push(traj);
                  }
                }
              } else {
                normalized = trajSessions;
              }

              normalized.sort((a, b) => {
                const tb = Date.parse(b.lastModifiedTime || '') || 0;
                const ta = Date.parse(a.lastModifiedTime || '') || 0;
                return tb - ta;
              });
              if (useCache) {
                sessionsListCache[cacheKey] = { fetchedAt: Date.now(), sessions: normalized };
              }
              return normalized;
            })
            .finally(() => {
              inflightSessionsPromises[cacheKey] = null;
            });
        }
        sessions = await inflightSessionsPromises[cacheKey];
      }

      const parsedLimit = Number(limit);
      const bounded = Number.isFinite(parsedLimit) && parsedLimit > 0
        ? sessions.slice(0, Math.floor(parsedLimit))
        : sessions;
      return { ok: true, sessions: bounded };
    },

    getCachedSessionSteps(cascadeId) {
      if (typeof cascadeId !== 'string' || !cascadeId.trim()) return null;
      const entry = getCachedDetailEntry(cascadeId.trim());
      return entry ? [...entry.rawSteps] : null;
    },

    hasActiveDetailRequest() {
      return inflightDetails.size > 0;
    },

    async getSessionDetail(cascadeId) {
      const id = assertCascadeId(cascadeId);
      const cached = getCachedDetailEntry(id);
      if (cached) {
        return cached.detail;
      }
      const existingInflight = inflightDetails.get(id);
      if (existingInflight) {
        return await existingInflight;
      }

      const fetchTask = (async () => {
        const deadlineAt = Date.now() + resolvedDetailTimeoutMs;
        const primaryBudgetMs = Math.max(15, Math.floor(resolvedDetailTimeoutMs * 0.65));
        let resp = null;
        let primaryErr = null;

        try {
          resp = await withTimeout(
            rpc.call('GetCascadeTrajectory', { cascadeId: id }, {
              timeoutMs: primaryBudgetMs,
              retryOnTimeout: false
            }),
            primaryBudgetMs,
            () => createAdapterError('GetCascadeTrajectory timed out', 504, 'SESSION_DETAIL_TIMEOUT')
          );
        } catch (err) {
          primaryErr = err;
        }

        if (primaryErr) {
          if (isCascadeNotFoundError(primaryErr)) {
            if (createdCascadeIds.has(id)) {
              const emptyDetail = buildEmptyCreatedSessionDetail(id);
              seedCursorFromEvents(id, emptyDetail.events);
              setCachedDetailEntry(id, emptyDetail, []);
              return emptyDetail;
            }
            throw createAdapterError(primaryErr?.message || 'Session not found', 404, 'SESSION_NOT_FOUND');
          }
          if (isNonRetryableClientOrAuthError(primaryErr)) {
            throw primaryErr;
          }

          const remainingMs = deadlineAt - Date.now();
          if (remainingMs <= 10) {
            if (isTimeoutLikeError(primaryErr)) {
              throw createAdapterError('Session timeline request timed out', 504, 'SESSION_DETAIL_TIMEOUT');
            }
            if (isRpcUnavailableError(primaryErr)) {
              throw createAdapterError(primaryErr?.message || 'LanguageServer RPC unavailable', 503, 'RPC_UNAVAILABLE');
            }
            throw createAdapterError(
              primaryErr?.message || 'Failed to load session timeline',
              Number.isInteger(primaryErr?.statusCode) ? primaryErr.statusCode : 502,
              primaryErr?.code || 'SESSION_DETAIL_FAILED'
            );
          }

          try {
            const stepResp = await withTimeout(
              rpc.call('GetCascadeTrajectorySteps', { cascadeId: id, stepOffset: 0 }, {
                timeoutMs: remainingMs,
                retryOnTimeout: false
              }),
              remainingMs,
              () => createAdapterError('Session timeline request timed out', 504, 'SESSION_DETAIL_TIMEOUT')
            );
            const fallbackSteps = Array.isArray(stepResp?.steps)
              ? stepResp.steps
              : (Array.isArray(stepResp?.trajectory?.steps) ? stepResp.trajectory.steps : []);
            const built = buildSessionDetailPayload(
              id,
              stepResp,
              fallbackSteps,
              stepResp?.status || stepResp?.trajectory?.status,
              stepResp?.numTotalSteps
            );
            seedCursorFromEvents(id, built.detail.events);
            setCachedDetailEntry(id, built.detail, built.rawSteps);
            return built.detail;
          } catch (fallbackErr) {
            if (isCascadeNotFoundError(fallbackErr) && createdCascadeIds.has(id)) {
              const emptyDetail = buildEmptyCreatedSessionDetail(id);
              seedCursorFromEvents(id, emptyDetail.events);
              setCachedDetailEntry(id, emptyDetail, []);
              return emptyDetail;
            }
            if (isTimeoutLikeError(primaryErr) || isTimeoutLikeError(fallbackErr)) {
              throw createAdapterError('Session timeline request timed out', 504, 'SESSION_DETAIL_TIMEOUT');
            }
            const effectiveErr = fallbackErr || primaryErr;
            if (isRpcUnavailableError(effectiveErr)) {
              throw createAdapterError(effectiveErr?.message || 'LanguageServer RPC unavailable', 503, 'RPC_UNAVAILABLE');
            }
            throw createAdapterError(
              effectiveErr?.message || 'Failed to load session timeline',
              Number.isInteger(effectiveErr?.statusCode) ? effectiveErr.statusCode : 502,
              effectiveErr?.code || 'SESSION_DETAIL_FAILED'
            );
          }
        }

        let built = buildSessionDetailPayload(id, resp);
        if (built.detail.session.numTotalSteps > 0 && built.rawSteps.length === 0) {
          const remainingMs = deadlineAt - Date.now();
          if (remainingMs > 15) {
            try {
              const stepResp = await withTimeout(
                rpc.call('GetCascadeTrajectorySteps', { cascadeId: id, stepOffset: 0 }, {
                  timeoutMs: remainingMs,
                  retryOnTimeout: false
                }),
                remainingMs,
                () => createAdapterError('GetCascadeTrajectorySteps timed out', 504, 'SESSION_DETAIL_TIMEOUT')
              );
              const fallbackSteps = Array.isArray(stepResp?.steps)
                ? stepResp.steps
                : (Array.isArray(stepResp?.trajectory?.steps) ? stepResp.trajectory.steps : []);
              if (fallbackSteps.length > 0) {
                built = buildSessionDetailPayload(
                  id,
                  resp,
                  fallbackSteps,
                  stepResp?.status || stepResp?.trajectory?.status,
                  stepResp?.numTotalSteps ?? resp?.numTotalSteps
                );
              }
            } catch {
              // Keep metadata-only response when primary GetCascadeTrajectory already succeeded.
            }
          }
        }

        seedCursorFromEvents(id, built.detail.events);
        setCachedDetailEntry(id, built.detail, built.rawSteps);
        return built.detail;
      })();

      inflightDetails.set(id, fetchTask);
      try {
        return await fetchTask;
      } finally {
        if (inflightDetails.get(id) === fetchTask) {
          inflightDetails.delete(id);
        }
      }
    },

    /**
     * @param {string} cascadeId
     * @param {Record<string, any>} [opts]
     */
    async pollDelta(cascadeId, { afterSeq } = {}) {
      const id = assertCascadeId(cascadeId);
      const cursor = getOrCreateCursor(id);
      const hasExplicitAfter = afterSeq !== undefined && afterSeq !== null && Number.isInteger(Number(afterSeq));
      const requestOffset = hasExplicitAfter
        ? Math.max(0, Number(afterSeq) + 1)
        : cursor.stepOffset;

      const resp = await withTimeout(
        rpc.call('GetCascadeTrajectorySteps', {
          cascadeId: id,
          stepOffset: requestOffset
        }, {
          timeoutMs: resolvedPollTimeoutMs,
          retryOnTimeout: false
        }),
        resolvedPollTimeoutMs,
        () => createAdapterError('pollDelta timed out', 504, 'SESSION_POLL_TIMEOUT')
      );

      const rawSteps = Array.isArray(resp?.steps)
        ? resp.steps
        : (Array.isArray(resp?.trajectory?.steps) ? resp.trajectory.steps : []);

      const normalized = rawSteps.map((step, idx) => {
        const seq = Number.isInteger(step?.stepIndex) ? step.stepIndex : requestOffset + idx;
        return normalizeStepToSessionEvent(step, seq);
      });

      const emitted = [];
      for (const ev of normalized) {
        if (hasExplicitAfter) {
          emitted.push(ev);
          continue;
        }
        const fp = computeEventFingerprint(ev);
        if (cursor.fingerprints.get(ev.seq) !== fp) {
          cursor.fingerprints.set(ev.seq, fp);
          emitted.push(ev);
        }
      }

      let contiguousTerminal = requestOffset;
      for (const ev of normalized) {
        if (ev.seq !== contiguousTerminal) break;
        if (!TERMINAL_STEP_STATUSES.has(ev.status)) break;
        contiguousTerminal++;
      }

      if (!hasExplicitAfter) {
        cursor.stepOffset = contiguousTerminal;
        for (const seqKey of cursor.fingerprints.keys()) {
          if (seqKey < cursor.stepOffset) {
            cursor.fingerprints.delete(seqKey);
          }
        }
      }

      const activeOffset = hasExplicitAfter ? contiguousTerminal : cursor.stepOffset;
      const totalSteps = Number.isFinite(Number(resp?.numTotalSteps))
        ? Number(resp.numTotalSteps)
        : Math.max(requestOffset + normalized.length, activeOffset);

      const hasNonTerminal = normalized.some((ev) => !TERMINAL_STEP_STATUSES.has(ev.status));
      const status = resp?.status
        || resp?.trajectory?.status
        || (hasNonTerminal ? 'CASCADE_RUN_STATUS_RUNNING' : 'CASCADE_RUN_STATUS_IDLE');

      return {
        ok: true,
        cascadeId: id,
        status,
        totalSteps,
        stepOffset: activeOffset,
        events: emitted,
        hasChanges: emitted.length > 0
      };
    },

    resetSessionCursor(cascadeId) {
      if (cascadeId === undefined || cascadeId === null) {
        sessionCursors.clear();
        invalidateDetailCache();
        return { ok: true };
      }
      const cleanId = String(cascadeId).trim();
      sessionCursors.delete(cleanId);
      invalidateDetailCache(cleanId);
      return { ok: true };
    },

    /** @param {Record<string, any>} [opts] */
    async createSession({ title, workspaceUri, workspaceUris } = {}) {
      const baseParams = {
        source: 'CORTEX_TRAJECTORY_SOURCE_CASCADE_CLIENT',
        metadata: { ...DEFAULT_METADATA }
      };
      const cleanUri = typeof workspaceUri === 'string' && workspaceUri.trim() ? workspaceUri.trim() : '';
      const uriList = [];
      if (Array.isArray(workspaceUris)) {
        for (const u of workspaceUris) {
          const clean = typeof u === 'string' ? u.trim() : '';
          if (clean && !uriList.includes(clean)) uriList.push(clean);
        }
      }
      if (uriList.length === 0 && cleanUri) uriList.push(cleanUri);
      const resp = await rpc.call('StartCascade', uriList.length > 0
        ? { ...baseParams, workspaceUris: uriList }
        : baseParams);
      if (!resp?.cascadeId) {
        throw createAdapterError('StartCascade did not return cascadeId', 502, 'RPC_INVALID_RESPONSE');
      }
      createdCascadeIds.add(resp.cascadeId);
      invalidateSessionsCache();
      return {
        ok: true,
        cascadeId: resp.cascadeId,
        ...(title ? { title } : {}),
        ...(uriList[0] ? { workspaceUri: uriList[0] } : {}),
        ...(uriList.length > 0 ? { workspaceUris: uriList } : {})
      };
    },

    /**
     * @param {string} cascadeId
     * @param {Record<string, any>} [opts]
     */
    async sendMessage(cascadeId, { text, modelId, thinkingLevel, mode, attachments, images, dispatchMode } = {}) {
      const id = assertCascadeId(cascadeId);
      invalidateDetailCache(id);
      invalidateSessionsCache();
      const hasText = typeof text === 'string' && text.trim().length > 0;
      const normalizedImages = normalizeImageAttachments(images);
      if (!hasText && normalizedImages.length === 0) {
        throw createAdapterError('Message text must be a non-empty string', 400, 'EMPTY_MESSAGE_TEXT');
      }
      const params = {
        cascadeId: id,
        items: buildMessageItems(hasText ? text : '', attachments),
        metadata: { ...DEFAULT_METADATA }
      };
      const normDispatch = normalizeDispatchMode(dispatchMode);
      if (normDispatch === 'steer') {
        params.deliveryStrategy = 'MESSAGE_DELIVERY_STRATEGY_NEXT_INVOCATION';
      } else if (normDispatch === 'queue') {
        params.deliveryStrategy = 'MESSAGE_DELIVERY_STRATEGY_WHEN_IDLE';
      }
      if (normalizedImages.length > 0) {
        params.images = normalizedImages;
      }
      const cleanModelId = typeof modelId === 'string' && modelId.trim() ? modelId.trim() : '';
      const cleanThinking = normalizeThinkingSuffix(thinkingLevel);
      const conversational = buildConversationalPlannerConfig(mode);

      if (cleanModelId) {
        let resolvedModel = cleanModelId;
        const isSyntheticOrch = cleanModelId.startsWith('orchestrator:');
        if (isSyntheticOrch && modelCatalogCache.orchestratorBackingMap.size === 0) {
          try {
            await this.listModels();
          } catch {
            // Best-effort cold cache hydration
          }
        }
        const backingMap = modelCatalogCache.orchestratorBackingMap.get(cleanModelId);
        let resolvedFromBacking = false;
        if (backingMap) {
          const targetSuffix = cleanThinking || 'high';
          const candidate = backingMap[targetSuffix]
            || backingMap.high
            || backingMap.medium
            || Object.values(backingMap)[0];
          if (candidate) {
            resolvedModel = candidate;
            resolvedFromBacking = true;
          }
        } else if (isSyntheticOrch) {
          const fam = cleanModelId.slice('orchestrator:'.length).trim();
          const targetSuffix = cleanThinking || 'high';
          const fallbackCandidate = modelCatalogCache.variantMap.get(`${fam}:${targetSuffix}`)
            || modelCatalogCache.variantMap.get(`${fam}:high`)
            || modelCatalogCache.variantMap.get(`${fam}:medium`)
            || modelCatalogCache.variantMap.get(`${fam}:low`);
          if (fallbackCandidate) {
            resolvedModel = fallbackCandidate;
            resolvedFromBacking = true;
          }
        }

        const isOrch = !resolvedFromBacking && (
          modelCatalogCache.orchestratorIds.has(cleanModelId)
          || /^gemini-pro-orchestrator/i.test(cleanModelId)
        );

        if (cleanThinking && !isOrch && !resolvedFromBacking) {
          const familyId = modelCatalogCache.idToFamily.get(cleanModelId);
          const variantModel = familyId
            ? modelCatalogCache.variantMap.get(`${familyId}:${cleanThinking}`)
            : null;
          if (variantModel) {
            resolvedModel = variantModel;
          }
        }

        const basePlannerConfig = {
          requestedModel: {
            model: resolvedModel
          },
          ...(conversational ? { conversational } : {})
        };

        const needsThinkingField = Boolean(
          cleanThinking && !resolvedFromBacking && (isOrch || resolvedModel === cleanModelId)
        );
        if (needsThinkingField) {
          const numericThinking = THINKING_NUM_BY_SUFFIX[cleanThinking];
          const plannerConfigWithThinking = {
            ...basePlannerConfig,
            thinkingLevel: numericThinking || cleanThinking
          };
          try {
            await rpc.call('SendUserCascadeMessage', {
              ...params,
              cascadeConfig: { plannerConfig: plannerConfigWithThinking }
            });
            return { ok: true, cascadeId: id };
          } catch {
            params.cascadeConfig = { plannerConfig: basePlannerConfig };
          }
        } else {
          params.cascadeConfig = { plannerConfig: basePlannerConfig };
        }
      } else if (conversational) {
        params.cascadeConfig = { plannerConfig: { conversational } };
      }

      await rpc.call('SendUserCascadeMessage', params);
      return { ok: true, cascadeId: id };
    },

    async cancelSession(cascadeId) {
      const id = assertCascadeId(cascadeId);
      invalidateDetailCache(id);
      invalidateSessionsCache();
      await rpc.call('CancelCascadeInvocation', { cascadeId: id });
      return { ok: true, cascadeId: id };
    },

    async archiveSession(cascadeId, archived) {
      const id = assertCascadeId(cascadeId);
      const wantArchived = Boolean(archived);
      invalidateSessionsCache();
      const convRes = await callConversationServiceDetailed('UpdateConversation', {
        conversationId: id,
        annotations: { archived: wantArchived }
      });
      if (convRes.ok) {
        return { ok: true, cascadeId: id, archived: wantArchived, nativeSynced: true };
      }
      if (convRes.notFound) {
        sessionCursors.delete(id);
        createdCascadeIds.delete(id);
        invalidateDetailCache(id);
        return {
          ok: true,
          cascadeId: id,
          archived: wantArchived,
          alreadyRemovedOnHost: true,
          nativeSynced: true
        };
      }
      if (convRes.unsupported) {
        try {
          await rpc.call('UpdateConversationAnnotations', {
            cascadeId: id,
            annotations: { archived: wantArchived }
          });
          return { ok: true, cascadeId: id, archived: wantArchived, nativeSynced: true };
        } catch (fallbackErr) {
          const fallbackMsg = String(fallbackErr?.message || '');
          if (isConversationNotFoundError(fallbackMsg)) {
            sessionCursors.delete(id);
            createdCascadeIds.delete(id);
            invalidateDetailCache(id);
            return {
              ok: true,
              cascadeId: id,
              archived: wantArchived,
              alreadyRemovedOnHost: true,
              nativeSynced: true
            };
          }
          return { ok: true, cascadeId: id, archived: wantArchived, nativeSynced: false, unsupported: true };
        }
      }
      throw createAdapterError(convRes.errorMessage || 'HOST_ARCHIVE_SYNC_FAILED', 503, 'HOST_ARCHIVE_SYNC_FAILED');
    },

    async renameSession(cascadeId, title) {
      const id = assertCascadeId(cascadeId);
      const cleanTitle = typeof title === 'string' ? title.trim() : '';
      if (!cleanTitle || cleanTitle.length > 200) {
        throw createAdapterError('Invalid session title', 400, 'INVALID_SESSION_TITLE');
      }
      let updated = false;
      const convRes = await callConversationServiceDetailed('UpdateConversation', {
        conversationId: id,
        annotations: { title: cleanTitle }
      });
      if (convRes.ok) {
        updated = true;
      } else if (convRes.notFound) {
        throw createAdapterError('Session not found', 404, 'SESSION_NOT_FOUND');
      } else {
        try {
          await rpc.call('UpdateConversationAnnotations', {
            cascadeId: id,
            annotations: { title: cleanTitle }
          });
          updated = true;
        } catch (fallbackErr) {
          if (isConversationNotFoundError(fallbackErr?.message)) {
            throw createAdapterError('Session not found', 404, 'SESSION_NOT_FOUND');
          }
        }
      }
      if (!updated) {
        throw createAdapterError('Rename session unavailable on host', 503, 'RENAME_SESSION_UNAVAILABLE');
      }
      invalidateSessionsCache();
      invalidateDetailCache(id);
      return { ok: true, cascadeId: id, title: cleanTitle };
    },

    async syncSessionProjectAnnotation(cascadeId, projectId) {
      const id = assertCascadeId(cascadeId);
      const cleanProjectId = typeof projectId === 'string' ? projectId.trim() : '';
      const nativeProjectId = cleanProjectId || 'outside-of-project';
      try {
        await rpc.call('UpdateConversationAnnotations', {
          cascadeId: id,
          annotations: { projectId: nativeProjectId }
        });
        invalidateSessionsCache();
        invalidateDetailCache(id);
        return { ok: true, cascadeId: id, projectId: cleanProjectId || null, nativeSynced: true };
      } catch (err) {
        const msg = String(err?.message || '');
        if (isConversationNotFoundError(msg)) {
          return { ok: false, statusCode: 404, error: 'SESSION_NOT_FOUND', nativeSynced: false };
        }
        return { ok: true, cascadeId: id, projectId: cleanProjectId || null, nativeSynced: false, unsupported: true };
      }
    },

    /**
     * @param {string} cascadeId
     * @param {Record<string, any>} [opts]
     */
    async forkSession(cascadeId, { target = 'FORK_TARGET_CURRENT_WORKSPACE', forkAtStepIndex } = {}) {
      const id = assertCascadeId(cascadeId);
      if (rpc?.capabilities?.nativeForkRpc === false) {
        throw createAdapterError('Native ForkConversation RPC is unavailable', 503, 'NATIVE_FORK_UNSUPPORTED');
      }
      const allowedTargets = new Set([
        'FORK_TARGET_CURRENT_WORKSPACE',
        'FORK_TARGET_NEW_WORKTREE',
        'FORK_TARGET_NEW_WORKSPACE'
      ]);
      const cleanTarget = typeof target === 'string' && target.trim()
        ? target.trim()
        : 'FORK_TARGET_CURRENT_WORKSPACE';
      if (!allowedTargets.has(cleanTarget)) {
        throw createAdapterError(`Invalid fork target: ${cleanTarget}`, 400, 'INVALID_FORK_TARGET');
      }

      let steps = [];
      try {
        const trajResp = await rpc.call('GetCascadeTrajectory', { cascadeId: id });
        if (Array.isArray(trajResp?.trajectory?.steps)) {
          steps = trajResp.trajectory.steps;
        } else if (Array.isArray(trajResp?.steps)) {
          steps = trajResp.steps;
        }
      } catch (err) {
        if (isConversationNotFoundError(err?.message)) {
          throw createAdapterError('Session not found', 404, 'SESSION_NOT_FOUND');
        }
        throw createAdapterError(err?.message || 'Unable to inspect session steps for fork', 503, 'FORK_STEPS_UNAVAILABLE');
      }

      const isUserStep = (step) => {
        if (!step || typeof step !== 'object') return false;
        const typeStr = String(step.type || '');
        return /USER_INPUT|USER_MESSAGE/i.test(typeStr) || Boolean(step.userInput);
      };

      let resolvedStepIndex;
      if (forkAtStepIndex !== undefined && forkAtStepIndex !== null) {
        const num = Number(forkAtStepIndex);
        if (!Number.isInteger(num) || num < 0) {
          throw createAdapterError('forkAtStepIndex must be a non-negative integer', 400, 'FORK_INVALID_STEP_INDEX');
        }
        if (steps.length === 0) {
          throw createAdapterError('No non-user-message step available to fork from', 400, 'FORK_NO_VALID_STEP');
        }
        if (num >= steps.length) {
          throw createAdapterError('forkAtStepIndex exceeds session step count', 400, 'FORK_INVALID_STEP_INDEX');
        }
        if (isUserStep(steps[num])) {
          throw createAdapterError('forkAtStepIndex must point to a non-user-message step', 400, 'FORK_USER_STEP_FORBIDDEN');
        }
        resolvedStepIndex = num;
      } else {
        resolvedStepIndex = -1;
        for (let i = steps.length - 1; i >= 0; i--) {
          if (!isUserStep(steps[i])) {
            resolvedStepIndex = i;
            break;
          }
        }
        if (resolvedStepIndex < 0) {
          throw createAdapterError('No non-user-message step available to fork from', 400, 'FORK_NO_VALID_STEP');
        }
      }

      const rpcRes = await rpc.call('ForkConversation', {
        sourceCascadeId: id,
        target: cleanTarget,
        forkAtStepIndex: resolvedStepIndex
      });
      const newCascadeId = typeof rpcRes?.cascadeId === 'string' ? rpcRes.cascadeId.trim() : '';
      if (!newCascadeId) {
        throw createAdapterError('ForkConversation did not return cascadeId', 502, 'FORK_EMPTY_RESPONSE');
      }
      invalidateSessionsCache();
      invalidateDetailCache(id);
      return {
        ok: true,
        sourceCascadeId: id,
        cascadeId: newCascadeId,
        target: cleanTarget,
        forkAtStepIndex: resolvedStepIndex
      };
    },

    async deleteSession(cascadeId) {
      const id = assertCascadeId(cascadeId);
      let deletedOnHost = false;
      let alreadyDeletedOnHost = false;
      let lastErr = null;
      const convDel = await callConversationServiceDetailed('DeleteConversation', { conversationId: id });
      if (convDel.ok) {
        deletedOnHost = true;
      } else if (convDel.notFound) {
        deletedOnHost = true;
        alreadyDeletedOnHost = true;
      } else {
        if (convDel.errorMessage) {
          lastErr = new Error(convDel.errorMessage);
        }
        try {
          await rpc.call('DeleteCascadeTrajectory', { cascadeId: id });
          deletedOnHost = true;
        } catch (err) {
          if (isConversationNotFoundError(err?.message)) {
            deletedOnHost = true;
            alreadyDeletedOnHost = true;
          } else {
            lastErr = err;
          }
        }
      }
      if (!deletedOnHost) {
        throw lastErr || createAdapterError('Host session delete unavailable', 503, 'HOST_DELETE_UNAVAILABLE');
      }
      sessionCursors.delete(id);
      createdCascadeIds.delete(id);
      invalidateDetailCache(id);
      invalidateSessionsCache();
      return {
        ok: true,
        cascadeId: id,
        hostCleaned: true,
        ...(alreadyDeletedOnHost ? { alreadyDeletedOnHost: true } : {})
      };
    },

    async approveStep(cascadeId, stepIdx, decision = 'allow', payload = {}) {
      const id = assertCascadeId(cascadeId);
      const cachedTrajectoryId = detailCache.get(id)?.detail?.session?.trajectoryId || trajectoryIdByCascade.get(id) || null;
      invalidateDetailCache(id);
      const idx = Number(stepIdx);
      if (!Number.isInteger(idx) || idx < 0) {
        throw createAdapterError('stepIdx must be a non-negative integer', 400, 'INVALID_STEP_INDEX');
      }
      const allow = typeof decision === 'boolean'
        ? decision
        : !['deny', 'reject', 'false', '0', 'cancel'].includes(String(decision || 'allow').trim().toLowerCase());

      const { step, trajectoryId: fetchedTrajectoryId } = await fetchStepForInteraction(
        rpc,
        id,
        idx,
        hasApprovalStepData,
        payload?.trajectoryId || cachedTrajectoryId
      );
      const trajectoryId = step?.sourceTrajectoryStepInfo?.trajectoryId || payload?.trajectoryId || fetchedTrajectoryId || cachedTrajectoryId || id;
      const resolvedStepIndex = Number.isInteger(step?.sourceTrajectoryStepInfo?.stepIndex)
        ? step.sourceTrajectoryStepInfo.stepIndex
        : (Number.isInteger(step?.stepIndex) ? step.stepIndex : idx);

      if (isPlainObject(step)) {
        const fetchedStatus = normalizeStepStatus(step.status);
        const alreadyNonPending = fetchedStatus !== 'pending';
        const alreadyAnswered = Array.isArray(step.completedInteractions) && step.completedInteractions.length > 0;
        const missingInteraction = !hasActiveRequestedInteraction(step) && !isPlainObject(payload?.requestedInteraction);
        if (alreadyNonPending || alreadyAnswered || missingInteraction) {
          return {
            ok: true,
            supported: true,
            alreadyResolved: true,
            cascadeId: id,
            stepIndex: resolvedStepIndex,
            trajectoryId,
            decision: allow ? 'allow' : 'deny'
          };
        }
      }

      const { interactionType, body } = buildApprovalInteractionPayload({
        step,
        allow,
        payload
      });

      try {
        await rpc.call('HandleCascadeUserInteraction', {
          cascadeId: id,
          interaction: {
            trajectoryId,
            stepIndex: resolvedStepIndex,
            [interactionType]: body
          }
        });
      } catch (rpcErr) {
        const msg = String(rpcErr?.message || '');
        if (/no pending|already|not waiting|failed_precondition|invalid.*step|not awaiting/i.test(msg)) {
          return {
            ok: true,
            supported: true,
            alreadyResolved: true,
            cascadeId: id,
            stepIndex: resolvedStepIndex,
            trajectoryId,
            interactionType,
            decision: allow ? 'allow' : 'deny'
          };
        }
        throw rpcErr;
      }

      return {
        ok: true,
        supported: true,
        cascadeId: id,
        stepIndex: resolvedStepIndex,
        trajectoryId,
        interactionType,
        decision: allow ? 'allow' : 'deny'
      };
    },

    async answerQuestion(cascadeId, stepIdx, answers = [], payload = {}) {
      const id = assertCascadeId(cascadeId);
      const cachedTrajectoryId = detailCache.get(id)?.detail?.session?.trajectoryId || trajectoryIdByCascade.get(id) || null;
      invalidateDetailCache(id);
      const idx = Number(stepIdx);
      if (!Number.isInteger(idx) || idx < 0) {
        throw createAdapterError('stepIdx must be a non-negative integer', 400, 'INVALID_STEP_INDEX');
      }

      const { step, trajectoryId: fetchedTrajectoryId } = await fetchStepForInteraction(
        rpc,
        id,
        idx,
        hasAskQuestionStepData,
        payload?.trajectoryId || cachedTrajectoryId
      );
      const trajectoryId = step?.sourceTrajectoryStepInfo?.trajectoryId || payload?.trajectoryId || fetchedTrajectoryId || cachedTrajectoryId || id;
      const resolvedStepIndex = Number.isInteger(step?.sourceTrajectoryStepInfo?.stepIndex)
        ? step.sourceTrajectoryStepInfo.stepIndex
        : (Number.isInteger(step?.stepIndex) ? step.stepIndex : idx);

      const responses = buildAskQuestionResponses(step, answers, payload);
      const cancelled = Boolean(payload?.cancelled || /** @type {any} */ (answers)?.cancelled);

      await rpc.call('HandleCascadeUserInteraction', {
        cascadeId: id,
        interaction: {
          trajectoryId,
          stepIndex: resolvedStepIndex,
          askQuestion: {
            responses,
            cancelled
          }
        }
      });

      return {
        ok: true,
        supported: true,
        cascadeId: id,
        stepIndex: resolvedStepIndex,
        trajectoryId,
        responses
      };
    },

    async listModels() {
      const [userStatusOutcome, availOutcome] = await Promise.allSettled([
        rpc.call('GetUserStatus', { metadata: { ...DEFAULT_METADATA } }),
        rpc.call('GetAvailableModels', { forceRefresh: false })
      ]);

      if (userStatusOutcome.status === 'rejected' && availOutcome.status === 'rejected') {
        throw availOutcome.reason || userStatusOutcome.reason;
      }

      const userStatusRes = userStatusOutcome.status === 'fulfilled' ? userStatusOutcome.value : {};
      const availRes = availOutcome.status === 'fulfilled' ? availOutcome.value : {};
      const catalog = normalizeModelCatalog(userStatusRes, availRes);
      updateModelCatalogCache(catalog);
      return catalog;
    }
  };
}

module.exports = {
  normalizeStepStatus,
  normalizeStepToSessionEvent,
  normalizeSessionSummary,
  normalizeDispatchMode,
  readAppSendPreferences,
  STEP_TYPE_MAPPERS,
  createHarnessAdapter
};
