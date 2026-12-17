// @ts-check
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  parseTimestampMs,
  summarizeMetadata,
  analyzeTrajectorySteps,
  extractStepTimestampsFromTrajectory,
  extractCallId,
  parseGeneratorCall,
  collectSessionGeneratorCalls,
  summarizeSessionGeneratorCalls,
  extractMcpToolCallsFromSteps,
  evaluateCacheDiagnostics,
  resolveThresholdTokens,
  formatThresholdLabel,
  getContextLimitForModel
} = require('./context-analyzer');
const { auditAttachments } = require('./attachment-audit');
const { createSpeedBenchmarkStore } = require('./speed-benchmark');

const MAX_RECENT_CALLS = 500;
const MAX_RECENT_MCP_CALLS = 1000;
const TRANSCRIPT_TS_CACHE_MAX = 20;
const SESSION_CACHE_MAX = 16;
const transcriptStepTsCache = new Map();

const TERMINAL_STEP_STATUSES = new Set([
  'CORTEX_STEP_STATUS_DONE',
  'CORTEX_STEP_STATUS_ERROR',
  'CORTEX_STEP_STATUS_CANCELED',
  'CORTEX_STEP_STATUS_CANCELLED',
  'CORTEX_STEP_STATUS_FAILED',
  'done',
  'error',
  'canceled',
  'cancelled',
  'failed'
]);

function isTerminalStep(step) {
  if (!step || typeof step !== 'object') return false;
  const status = String(step.status || '').trim();
  if (!status) return true;
  return TERMINAL_STEP_STATUSES.has(status) || TERMINAL_STEP_STATUSES.has(status.toLowerCase());
}

function computeContiguousTerminalOffset(steps) {
  let offset = 0;
  while (offset < steps.length && isTerminalStep(steps[offset])) {
    offset++;
  }
  return offset;
}

function gmRowIdentityKey(row, cascadeId) {
  if (!row || typeof row !== 'object') return '';
  const cid = extractCallId(row, cascadeId) || '';
  const stepIndices = Array.isArray(row.stepIndices) ? row.stepIndices.join(',') : '';
  const createdAt = row.createdAt || row.chatModel?.chatStartMetadata?.createdAt || '';
  if (cid || stepIndices || createdAt) {
    return `${cid}|${stepIndices}|${createdAt}`;
  }
  try {
    return JSON.stringify(row);
  } catch {
    return '';
  }
}

function looksLikeFullGmArray(returnedRows, existingRows, cascadeId) {
  if (!Array.isArray(returnedRows) || !Array.isArray(existingRows)) return false;
  if (existingRows.length === 0 || returnedRows.length < existingRows.length) return false;
  const firstRet = gmRowIdentityKey(returnedRows[0], cascadeId);
  const firstOld = gmRowIdentityKey(existingRows[0], cascadeId);
  return Boolean(firstRet && firstRet === firstOld);
}

function summarizeStepForFingerprint(step) {
  if (!step || typeof step !== 'object') return 'null';
  const status = String(step.status || '');
  const uLen = typeof step.userInput?.userResponse === 'string' ? step.userInput.userResponse.length : 0;
  const rLen = typeof step.plannerResponse?.response === 'string' ? step.plannerResponse.response.length : 0;
  const tLen = typeof step.plannerResponse?.thinking === 'string' ? step.plannerResponse.thinking.length : 0;
  const mu = step.metadata?.modelUsage || {};
  const muSig = `${mu.inputTokens || 0}:${mu.cacheReadTokens || 0}:${mu.outputTokens || 0}`;
  const toolLen = step.toolCall ? (String(step.toolCall.name || '').length + (typeof step.toolCall.result === 'string' ? step.toolCall.result.length : 0)) : 0;
  const tcCount = Array.isArray(step.plannerResponse?.toolCalls)
    ? step.plannerResponse.toolCalls.length
    : (Array.isArray(step.tool_calls) ? step.tool_calls.length : 0);
  const mcpTag = step.mcpTool ? String(step.mcpTool.toolName || step.mcpTool.mcpToolName || step.mcpTool.name || '1') : '';
  const mediaLen = Array.isArray(step.userInput?.media) ? step.userInput.media.length : 0;
  return `${status}|${uLen}|${rLen}|${tLen}|${muSig}|${toolLen}|${tcCount}|${mcpTag}|${mediaLen}`;
}

function computeTailFingerprint(gmRows, steps, settings, title, cascadeId, currencyKey = '') {
  const lastGm = gmRows.length > 0 ? gmRows[gmRows.length - 1] : null;
  const lastGmUsage = lastGm?.chatModel?.usage || {};
  const lastGmSig = lastGm
    ? `${gmRowIdentityKey(lastGm, cascadeId)}:${lastGm?.chatModel?.model || ''}:${lastGm?.chatModel?.error || ''}:${lastGmUsage.inputTokens || 0}:${lastGmUsage.cacheReadTokens || 0}:${lastGmUsage.outputTokens || 0}:${lastGm?.chatModel?.streamingDuration || ''}`
    : 'none';
  const tailSteps = steps.length > 0
    ? steps.slice(Math.max(0, steps.length - 2)).map(summarizeStepForFingerprint).join('||')
    : 'none';
  const settingsSig = `${settings.showContextDisplay ? 1 : 0}|${settings.attachOfficialContextIndicator ? 1 : 0}|${settings.displayLocation}|${settings.showSpeed ? 1 : 0}|${settings.showCost ? 1 : 0}|${settings.warnThreshold}|${settings.cliffThreshold}|${settings.compactPolicy}|${settings.autoCompactOnCacheDrop ? 1 : 0}`;
  return `${gmRows.length}#${lastGmSig}#${steps.length}#${tailSteps}#${settingsSig}#${title || ''}#${currencyKey || ''}`;
}

function getDefaultBrainDirsForContext() {
  const home = os.homedir();
  return [
    path.join(home, '.gemini', 'antigravity', 'brain'),
    path.join(home, '.gemini', 'antigravity-ide', 'brain'),
    path.join(home, '.gemini', 'antigravity-cli', 'brain')
  ];
}

function parseTranscriptChunkLines(text, map) {
  if (!text) return '';
  const hasTrailingNewline = text.endsWith('\n');
  const lines = text.split(/\r?\n/);
  const trailing = hasTrailingNewline ? '' : (lines.pop() || '');
  for (const ln of lines) {
    if (!ln || !ln.trim()) continue;
    let ev;
    try {
      ev = JSON.parse(ln);
    } catch {
      continue;
    }
    if (!ev || typeof ev !== 'object') continue;
    const ts = parseTimestampMs(ev.created_at || ev.createdAt || ev.timestamp || ev.chatModel?.chatStartMetadata?.createdAt || ev.chatModel?.createdAt);
    if (ts <= 0) continue;
    const rawStep = ev.step_index ?? ev.stepIndex;
    const parsedStep = rawStep !== undefined && rawStep !== null && rawStep !== '' ? Number(rawStep) : NaN;
    if (Number.isInteger(parsedStep) && parsedStep >= 0 && !map.has(parsedStep)) {
      map.set(parsedStep, ts);
    }
  }
  if (trailing && trailing.trim()) {
    try {
      const ev = JSON.parse(trailing);
      if (ev && typeof ev === 'object') {
        const ts = parseTimestampMs(ev.created_at || ev.createdAt || ev.timestamp || ev.chatModel?.chatStartMetadata?.createdAt || ev.chatModel?.createdAt);
        if (ts > 0) {
          const rawStep = ev.step_index ?? ev.stepIndex;
          const parsedStep = rawStep !== undefined && rawStep !== null && rawStep !== '' ? Number(rawStep) : NaN;
          if (Number.isInteger(parsedStep) && parsedStep >= 0 && !map.has(parsedStep)) {
            map.set(parsedStep, ts);
          }
        }
        return '';
      }
    } catch {
      return trailing;
    }
  }
  return '';
}

function readFileByteRangeUtf8(fp, startByte, endByte) {
  const length = Math.max(0, endByte - startByte);
  if (length === 0) return '';
  const buf = Buffer.allocUnsafe(length);
  const fd = fs.openSync(fp, 'r');
  try {
    let totalRead = 0;
    while (totalRead < length) {
      const n = fs.readSync(fd, buf, totalRead, length - totalRead, startByte + totalRead);
      if (n <= 0) break;
      totalRead += n;
    }
    return buf.subarray(0, totalRead).toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

function setTranscriptTsCacheEntry(fp, entry) {
  if (transcriptStepTsCache.has(fp)) {
    transcriptStepTsCache.delete(fp);
  } else {
    while (transcriptStepTsCache.size >= TRANSCRIPT_TS_CACHE_MAX) {
      const oldestKey = transcriptStepTsCache.keys().next().value;
      if (oldestKey === undefined) break;
      transcriptStepTsCache.delete(oldestKey);
    }
  }
  transcriptStepTsCache.set(fp, entry);
}

function readTranscriptStepTimestampsCached(cascadeId, brainDirs = null) {
  if (!cascadeId) return null;
  const skipDisk = !Array.isArray(brainDirs) && (process.env.AGY_DADDY_TEST_MODE === '1' || Boolean(process.env.NODE_TEST_CONTEXT));
  if (skipDisk) return null;
  const dirs = Array.isArray(brainDirs) ? brainDirs : getDefaultBrainDirsForContext();
  for (const bDir of dirs) {
    const candidates = [
      path.join(bDir, String(cascadeId), '.system_generated', 'logs', 'transcript.jsonl'),
      path.join(bDir, String(cascadeId), 'transcript.jsonl')
    ];
    for (const fp of candidates) {
      let st;
      try {
        st = fs.statSync(fp);
      } catch {
        continue;
      }
      const cached = transcriptStepTsCache.get(fp);
      if (cached && cached.size === st.size && cached.mtimeMs === st.mtimeMs) {
        setTranscriptTsCacheEntry(fp, cached);
        return cached.map;
      }
      if (cached && st.size > cached.byteOffset) {
        let appended = '';
        try {
          appended = readFileByteRangeUtf8(fp, cached.byteOffset, st.size);
        } catch {
          continue;
        }
        const nextPartial = parseTranscriptChunkLines(`${cached.partialLine || ''}${appended}`, cached.map);
        cached.size = st.size;
        cached.mtimeMs = st.mtimeMs;
        cached.byteOffset = st.size;
        cached.partialLine = nextPartial;
        setTranscriptTsCacheEntry(fp, cached);
        return cached.map;
      }
      let content = '';
      try {
        content = readFileByteRangeUtf8(fp, 0, st.size);
      } catch {
        continue;
      }
      const map = new Map();
      const partialLine = parseTranscriptChunkLines(content, map);
      setTranscriptTsCacheEntry(fp, {
        size: st.size,
        mtimeMs: st.mtimeMs,
        byteOffset: st.size,
        partialLine,
        map
      });
      return map;
    }
  }
  return null;
}

let disposers = [];
let activeHost = null;

function pickTargetCascadeId(requestedId, summariesObj = {}) {
  if (requestedId) return requestedId;
  const entries = Object.entries(summariesObj || {});
  if (!entries.length) return null;
  entries.sort((a, b) => {
    const tA = Date.parse(a[1]?.lastModifiedTime || 0) || 0;
    const tB = Date.parse(b[1]?.lastModifiedTime || 0) || 0;
    return tB - tA;
  });
  return entries[0][0];
}

function buildAlerts(snapshot, settings = {}) {
  const alerts = [];
  const used = Number(snapshot?.used || 0);
  const budget = Number(snapshot?.budget || 0);
  const warnRaw = settings.warnThreshold ?? settings.warnThresholdTokens ?? '240K';
  const cliffRaw = settings.cliffThreshold ?? settings.cliffThresholdTokens ?? '328K';
  const warnInfo = formatThresholdLabel(warnRaw, budget, 240000);
  const cliffInfo = formatThresholdLabel(cliffRaw, budget, 328000);
  if (snapshot?.cacheDiagnostics?.state === 'critical_drop' || snapshot?.cacheDropDetected) {
    alerts.push({ level: 'danger', code: 'cache_drop', message: '检测到多轮缓存失效' });
  } else if (snapshot?.cacheDiagnostics?.state === 'warn_drop') {
    alerts.push({ level: 'warn', code: 'cache_warn_drop', message: '多轮缓存命中偏低' });
  }
  if (used >= cliffInfo.tokens) {
    alerts.push({ level: 'danger', code: 'cache_cliff', message: `高风险断崖区 (>=${cliffInfo.shortLabel})` });
  } else if (used >= warnInfo.tokens) {
    alerts.push({ level: 'warn', code: 'cache_warn', message: `建议压缩上下文 (>${warnInfo.shortLabel} 缓存衰减风险)` });
  }
  if (snapshot?.compressionDetected) {
    alerts.push({ level: 'info', code: 'compressed', message: '检测到自动上下文压缩' });
  }
  return alerts;
}

/** @param {import('../../agy-daddy-host/sdk/index.d.ts').AgyHostApi} host */
async function activate(host) {
  activeHost = host;
  let deactivated = false;
  const availableModels = new Map();
  const seenCallIds = new Set();
  const recentCalls = [];
  const seenMcpCallIds = new Set();
  const recentMcpCalls = [];
  const contextCacheBySession = new Map();
  const sessionCache = new Map();
  const speedBenchmarkStore = createSpeedBenchmarkStore({ storage: host.storage });
  let latestSnapshot = null;
  let lastSessionCalls = [];
  let lastUsageCurrencyKey = '';
  let lastPersistedSnapshotSig = '';

  function buildSnapshotPersistSignature(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return '';
    const { updatedAt, ...rest } = snapshot;
    try {
      return JSON.stringify(rest);
    } catch {
      return '';
    }
  }

  async function persistSnapshotIfChanged(snapshot) {
    const sig = buildSnapshotPersistSignature(snapshot);
    if (sig && sig === lastPersistedSnapshotSig) return false;
    lastPersistedSnapshotSig = sig;
    const storageAny = /** @type {any} */ (host.storage);
    if (typeof storageAny?.writeJsonAsync === 'function') {
      await storageAny.writeJsonAsync('latest-snapshot.json', snapshot);
    } else if (typeof host.storage?.writeJson === 'function') {
      host.storage.writeJson('latest-snapshot.json', snapshot);
    }
    return true;
  }

  function getOrCreateSessionCache(cascadeId) {
    let entry = sessionCache.get(cascadeId);
    if (entry) {
      sessionCache.delete(cascadeId);
      sessionCache.set(cascadeId, entry);
      return entry;
    }
    while (sessionCache.size >= SESSION_CACHE_MAX) {
      const oldestKey = sessionCache.keys().next().value;
      if (oldestKey === undefined) break;
      sessionCache.delete(oldestKey);
    }
    entry = {
      gmOffset: 0,
      gmRows: [],
      stepOffset: 0,
      steps: [],
      lastTailFp: '',
      revision: 0,
      snapshot: null
    };
    sessionCache.set(cascadeId, entry);
    return entry;
  }

  function loadSettings() {
    const saved = (typeof host.settings?.get === 'function' ? host.settings.get() : null) || {};
    const showContextDisplay = saved.showContextDisplay !== false && saved.displayLocation !== 'off';
    const attachOfficialContextIndicator = saved.attachOfficialContextIndicator === true;
    let displayLocation = 'composer';
    if (saved.displayLocation === 'topbar' || saved.displayLocation === 'composer') {
      displayLocation = saved.displayLocation;
    } else if (saved.showPulseCapsule === false) {
      displayLocation = 'topbar';
    }
    const showSpeed = saved.showSpeed !== undefined
      ? saved.showSpeed !== false
      : saved.showSpeedInTopbar !== false;
    const showCost = saved.showCost !== false;
    const VALID_COMPACT_POLICIES = new Set(['remind', 'idle_prompt', 'cliff_auto', 'idle_and_cliff']);
    const compactPolicy = VALID_COMPACT_POLICIES.has(String(saved.compactPolicy))
      ? saved.compactPolicy
      : 'remind';
    const warnThreshold = String(saved.warnThreshold ?? (saved.warnThresholdTokens ? String(saved.warnThresholdTokens) : '240K')).trim() || '240K';
    const cliffThreshold = String(saved.cliffThreshold ?? (saved.cliffThresholdTokens ? String(saved.cliffThresholdTokens) : '328K')).trim() || '328K';
    return {
      showContextDisplay,
      attachOfficialContextIndicator,
      displayLocation,
      showSpeed,
      showCost,
      showCacheHitBadge: saved.showCacheHitBadge !== false,
      showTopbarCompactButton: saved.showTopbarCompactButton !== false,
      enableSpeedBenchmark: saved.enableSpeedBenchmark !== false,
      pollIntervalMs: Number(saved.pollIntervalMs) >= 1000 ? Number(saved.pollIntervalMs) : 3000,
      warnThreshold,
      cliffThreshold,
      compactPolicy,
      autoCompactOnCacheDrop: saved.autoCompactOnCacheDrop === true
    };
  }

  async function checkUsageServiceAvailable() {
    try {
      const servicesAny = /** @type {any} */ (host.services);
      if (typeof servicesAny?.has === 'function') {
        return Boolean(await Promise.resolve(servicesAny.has('usage')));
      }
    } catch {}
    return false;
  }

  function buildEmptySnapshot(settings = loadSettings(), usageAvailable = null) {
    return {
      ok: true,
      hasSession: false,
      cascadeId: null,
      status: 'idle',
      used: null,
      budget: null,
      percent: null,
      remainPercent: null,
      model: null,
      speed: null,
      sessionUsage: summarizeSessionGeneratorCalls([]),
      groups: null,
      attachments: { items: [], totals: { count: 0, chars: 0, bytes: 0, low: 0, high: 0 } },
      alerts: [],
      cacheDiagnostics: evaluateCacheDiagnostics({}),
      referenceCost: null,
      usageServiceAvailable: usageAvailable,
      showContextDisplay: settings.showContextDisplay,
      attachOfficialContextIndicator: settings.attachOfficialContextIndicator,
      displayLocation: settings.displayLocation,
      showSpeed: settings.showSpeed,
      showCost: settings.showCost,
      showCacheHitBadge: settings.showCacheHitBadge,
      showTopbarCompactButton: settings.showTopbarCompactButton,
      enableSpeedBenchmark: settings.enableSpeedBenchmark,
      compactPolicy: settings.compactPolicy,
      warnThreshold: settings.warnThreshold,
      cliffThreshold: settings.cliffThreshold,
      updatedAt: Date.now()
    };
  }

  function syncSnapshotFromSettings() {
    const settings = loadSettings();
    if (!latestSnapshot || !latestSnapshot.hasSession) {
      latestSnapshot = {
        ...(latestSnapshot || buildEmptySnapshot(settings)),
        showContextDisplay: settings.showContextDisplay,
        attachOfficialContextIndicator: settings.attachOfficialContextIndicator,
        displayLocation: settings.displayLocation,
        showSpeed: settings.showSpeed,
        showCost: settings.showCost,
        showCacheHitBadge: settings.showCacheHitBadge,
        showTopbarCompactButton: settings.showTopbarCompactButton,
        enableSpeedBenchmark: settings.enableSpeedBenchmark,
        compactPolicy: settings.compactPolicy,
        warnThreshold: settings.warnThreshold,
        cliffThreshold: settings.cliffThreshold,
        updatedAt: Date.now()
      };
      host.state?.set?.('state:context.snapshot@1', latestSnapshot);
      return;
    }
    const used = Number(latestSnapshot.used || 0);
    const warnTokens = resolveThresholdTokens(settings.warnThreshold, latestSnapshot.budget, 240000);
    const cliffTokens = resolveThresholdTokens(settings.cliffThreshold, latestSnapshot.budget, 328000);
    const cacheCliffRisk = used >= cliffTokens
      ? 'critical'
      : (used >= warnTokens ? 'warn' : 'none');
    const prevShowCost = latestSnapshot.showCost !== false;
    latestSnapshot = {
      ...latestSnapshot,
      showContextDisplay: settings.showContextDisplay,
      attachOfficialContextIndicator: settings.attachOfficialContextIndicator,
      displayLocation: settings.displayLocation,
      showSpeed: settings.showSpeed,
      showCost: settings.showCost,
      showCacheHitBadge: settings.showCacheHitBadge,
      showTopbarCompactButton: settings.showTopbarCompactButton,
      enableSpeedBenchmark: settings.enableSpeedBenchmark,
      referenceCost: settings.showCost ? latestSnapshot.referenceCost : null,
      compactPolicy: settings.compactPolicy,
      warnThreshold: settings.warnThreshold,
      cliffThreshold: settings.cliffThreshold,
      warnThresholdTokens: warnTokens,
      cliffThresholdTokens: cliffTokens,
      cacheCliffRisk,
      alerts: buildAlerts({ ...latestSnapshot, cacheCliffRisk }, settings),
      revision: (Number(latestSnapshot.revision) || 0) + 1,
      updatedAt: Date.now()
    };
    if (latestSnapshot.cascadeId && sessionCache.has(latestSnapshot.cascadeId)) {
      const entry = sessionCache.get(latestSnapshot.cascadeId);
      entry.revision = latestSnapshot.revision;
      entry.snapshot = latestSnapshot;
      entry.lastTailFp = computeTailFingerprint(entry.gmRows, entry.steps, settings, latestSnapshot.title || '', latestSnapshot.cascadeId, lastUsageCurrencyKey);
    }
    void persistSnapshotIfChanged(latestSnapshot).catch(() => {});
    host.state?.set?.('state:context.snapshot@1', latestSnapshot);
    if (!prevShowCost && settings.showCost && !deactivated) {
      void scanCascade({ cascadeId: latestSnapshot.cascadeId, force: true }).catch(() => {});
    }
  }

  function recordNewGeneratorCalls(rows, cascadeId, parseOptions = {}) {
    const newCalls = [];
    for (let i = 0; i < rows.length; i++) {
      const parsed = parseGeneratorCall(rows[i], cascadeId, 'desktop', i, parseOptions);
      if (!parsed) continue;
      if (seenCallIds.has(parsed.callId)) continue;
      seenCallIds.add(parsed.callId);
      recentCalls.push(parsed);
      newCalls.push(parsed);
      while (recentCalls.length > MAX_RECENT_CALLS) {
        const dropped = recentCalls.shift();
        if (dropped?.callId) seenCallIds.delete(dropped.callId);
      }
    }
    if (newCalls.length > 0) {
      host.events.emit('telemetry:generator-calls@1', { cascadeId, calls: newCalls });
    }
    return newCalls;
  }

  function recordNewMcpToolCalls(steps, cascadeId, parseOptions = {}) {
    const extracted = extractMcpToolCallsFromSteps(steps, cascadeId, parseOptions);
    const newCalls = [];
    for (const entry of extracted) {
      if (!entry?.callId || seenMcpCallIds.has(entry.callId)) continue;
      seenMcpCallIds.add(entry.callId);
      recentMcpCalls.push(entry);
      newCalls.push(entry);
      while (recentMcpCalls.length > MAX_RECENT_MCP_CALLS) {
        const dropped = recentMcpCalls.shift();
        if (dropped?.callId) seenMcpCallIds.delete(dropped.callId);
      }
    }
    if (newCalls.length > 0) {
      host.events.emit('telemetry:mcp-tool-calls@1', { cascadeId, calls: newCalls });
    }
    return newCalls;
  }

  async function scanCascade(options = {}) {
    const settings = loadSettings();
    const isolated = options.isolated === true;
    let cascadeId = options.cascadeId || null;

    if (availableModels.size === 0) {
      try {
        /** @type {any} */
        const availResp = await host.rpc.call('GetAvailableModels', { forceRefresh: false });
        const modelsObj = availResp?.response?.models || availResp?.models || {};
        const entries = Array.isArray(modelsObj)
          ? modelsObj.map((m) => [m.model || m.modelId || '', m])
          : Object.entries(modelsObj);
        for (const [k, v] of entries) {
          if (!v || typeof v !== 'object') continue;
          const idKey = String(v.model || v.modelId || k || '').trim().toLowerCase();
          if (idKey && Number(v.maxTokens) > 0) {
            availableModels.set(idKey, { maxTokens: Number(v.maxTokens), displayName: v.displayName || v.label || k });
          }
        }
      } catch {}
    }

    let summaries = {};
    if (!cascadeId && !options.isNewChat) {
      try {
        /** @type {any} */
        const allResp = await host.rpc.call('GetAllCascadeTrajectories', {
          metadata: { ideName: 'antigravity', extensionName: 'antigravity' }
        });
        summaries = allResp?.trajectorySummaries || {};
        if (Object.keys(summaries).length === 0) {
          try {
            /** @type {any} */
            const listResp = await host.rpc.call('product.v1.ConversationService/ListConversations', {
              pageSize: 100,
              includeArchived: false
            });
            const convs = Array.isArray(listResp?.conversations) ? listResp.conversations : [];
            if (convs.length > 0) {
              summaries = Object.fromEntries(
                convs
                  .map((c) => [String(c?.conversationId || c?.cascadeId || c?.id || '').trim(), c])
                  .filter(([id]) => Boolean(id))
              );
            }
          } catch {}
        }
        cascadeId = pickTargetCascadeId(null, summaries);
      } catch {}
    }

    if (!cascadeId) {
      const usageAvailable = await checkUsageServiceAvailable();
      const emptySnap = buildEmptySnapshot(settings, usageAvailable);
      if (!isolated) {
        lastSessionCalls = [];
        latestSnapshot = emptySnap;
        await persistSnapshotIfChanged(emptySnap);
        host.state?.set?.('state:context.snapshot@1', emptySnap);
      }
      return emptySnap;
    }

    const cache = getOrCreateSessionCache(cascadeId);
    const gmReqOffset = options.force ? 0 : cache.gmOffset;
    try {
      /** @type {any} */
      const gmResp = await host.rpc.call('GetCascadeTrajectoryGeneratorMetadata', {
        cascadeId,
        generatorMetadataOffset: gmReqOffset,
        includeMessages: false
      });
      if (Array.isArray(gmResp?.generatorMetadata)) {
        const returned = gmResp.generatorMetadata;
        if (options.force || cache.gmOffset === 0) {
          cache.gmRows = returned.slice();
          cache.gmOffset = cache.gmRows.length;
        } else if (returned.length > 0) {
          if (looksLikeFullGmArray(returned, cache.gmRows, cascadeId)) {
            cache.gmRows = returned.slice();
            cache.gmOffset = cache.gmRows.length;
          } else {
            for (const row of returned) cache.gmRows.push(row);
            cache.gmOffset = cache.gmRows.length;
          }
        }
      }
    } catch {}

    const gmRows = cache.gmRows;
    let needFullTrajectory = Boolean(options.force) || cache.steps.length === 0;
    if (!needFullTrajectory) {
      const probeOffset = Math.max(0, cache.stepOffset - 1);
      try {
        /** @type {any} */
        const tailResp = await host.rpc.call('GetCascadeTrajectorySteps', {
          cascadeId,
          stepOffset: probeOffset
        });
        const hasStepsArr = Array.isArray(tailResp?.steps) || Array.isArray(tailResp?.trajectory?.steps);
        const rawNumTotal = tailResp?.numTotalSteps;
        const hasNumTotal = rawNumTotal !== undefined && rawNumTotal !== null && Number.isFinite(Number(rawNumTotal));
        if (!hasStepsArr && !hasNumTotal) {
          needFullTrajectory = true;
        } else if (hasNumTotal && Number(rawNumTotal) < cache.stepOffset) {
          needFullTrajectory = true;
        } else {
          const tailSteps = Array.isArray(tailResp?.steps)
            ? tailResp.steps
            : (Array.isArray(tailResp?.trajectory?.steps) ? tailResp.trajectory.steps : []);
          if (
            probeOffset > 0 &&
            hasNumTotal &&
            tailSteps.length === Number(rawNumTotal) &&
            probeOffset + tailSteps.length > Number(rawNumTotal)
          ) {
            cache.steps = tailSteps.slice();
          } else if (tailSteps.length > 0) {
            for (let i = 0; i < tailSteps.length; i++) {
              const s = tailSteps[i];
              const idx = Number.isInteger(s?.stepIndex) ? s.stepIndex : (probeOffset + i);
              cache.steps[idx] = s;
            }
            const nextLen = hasNumTotal
              ? Math.max(Number(rawNumTotal), probeOffset + tailSteps.length)
              : Math.max(cache.steps.length, probeOffset + tailSteps.length);
            if (cache.steps.length > nextLen) cache.steps.length = nextLen;
          }
          cache.stepOffset = computeContiguousTerminalOffset(cache.steps);
        }
      } catch {
        needFullTrajectory = true;
      }
    }

    if (needFullTrajectory) {
      try {
        /** @type {any} */
        const trajResp = await host.rpc.call('GetCascadeTrajectory', { cascadeId });
        if (Array.isArray(trajResp?.steps)) {
          cache.steps = trajResp.steps.slice();
        } else if (Array.isArray(trajResp?.trajectory?.steps)) {
          cache.steps = trajResp.trajectory.steps.slice();
        }
        cache.stepOffset = computeContiguousTerminalOffset(cache.steps);
      } catch {}
    }

    const steps = cache.steps;
    const title = summaries[cascadeId]?.annotations?.title || summaries[cascadeId]?.summary || cache.snapshot?.title || '';
    const tailFp = computeTailFingerprint(gmRows, steps, settings, title, cascadeId, lastUsageCurrencyKey);

    if (!options.force && cache.snapshot && tailFp === cache.lastTailFp) {
      if (!isolated) {
        latestSnapshot = cache.snapshot;
      }
      if (options.knownRevision !== undefined && options.knownRevision !== null && Number(options.knownRevision) === cache.revision) {
        return { ok: true, unchanged: true, revision: cache.revision };
      }
      return cache.snapshot;
    }

    const prevCtx = contextCacheBySession.get(cascadeId) || null;
    let metaSummary = null;
    for (let i = gmRows.length - 1; i >= 0; i--) {
      const s = summarizeMetadata(gmRows[i], {
        previousValidContext: prevCtx,
        availableModels,
        currentModel: summaries[cascadeId]?.lastModel
      });
      if (s) {
        metaSummary = s;
        break;
      }
    }

    const stepTimestamps = extractStepTimestampsFromTrajectory(steps);
    const transcriptTsMap = readTranscriptStepTimestampsCached(cascadeId);
    if (transcriptTsMap instanceof Map) {
      for (const [s, ts] of transcriptTsMap.entries()) {
        if (!stepTimestamps.has(s)) stepTimestamps.set(s, ts);
      }
    }
    const fallbackTimestampMs =
      parseTimestampMs(summaries[cascadeId]?.createdTime) ||
      parseTimestampMs(summaries[cascadeId]?.lastModifiedTime) ||
      0;

    const newCalls = recordNewGeneratorCalls(gmRows, cascadeId, {
      stepTimestamps,
      fallbackTimestampMs
    });
    recordNewMcpToolCalls(steps, cascadeId, {
      stepTimestamps,
      fallbackTimestampMs
    });
    const sessionCalls = collectSessionGeneratorCalls(gmRows, {
      cascadeId,
      source: 'desktop',
      stepTimestamps,
      fallbackTimestampMs
    });
    const sessionUsage = summarizeSessionGeneratorCalls(gmRows, { cascadeId });
    if (settings.enableSpeedBenchmark !== false && !isolated) {
      const benchInput = newCalls.length > 0
        ? newCalls
        : (speedBenchmarkStore.size() === 0 ? sessionCalls : []);
      if (benchInput.length > 0) {
        await speedBenchmarkStore.recordCalls(benchInput, { enabled: true });
      }
    }

    const stepAnalysis = analyzeTrajectorySteps(steps, {
      preferredModelId: metaSummary?.modelRaw || '',
      preferredModelLabel: metaSummary?.model || '',
      runtimeBudget: metaSummary?.budget || 0,
      warnThreshold: settings.warnThreshold,
      cliffThreshold: settings.cliffThreshold
    });

    const attachmentAudit = auditAttachments(stepAnalysis.media);
    const budget = metaSummary?.budget || stepAnalysis.budget || getContextLimitForModel(metaSummary?.modelRaw, metaSummary?.model, { availableModels });
    const used = metaSummary?.used ?? stepAnalysis.preciseUsed ?? (stepAnalysis.steps > 0 ? stepAnalysis.total.high : null);
    const percent = used !== null && budget > 0 ? Number(((used / budget) * 100).toFixed(1)) : null;
    const remainPercent = percent !== null ? Number(Math.max(0, 100 - percent).toFixed(1)) : null;
    const warnThresholdTokens = resolveThresholdTokens(settings.warnThreshold, budget, 240000);
    const cliffThresholdTokens = resolveThresholdTokens(settings.cliffThreshold, budget, 328000);
    const effectiveUsed = used ?? stepAnalysis.total.high;
    const cacheCliffRisk = effectiveUsed >= cliffThresholdTokens
      ? 'critical'
      : (effectiveUsed >= warnThresholdTokens ? 'warn' : 'none');

    const effectiveHitRate = metaSummary?.cacheHitRate ?? stepAnalysis.cacheHitRate;
    const effectiveCached = metaSummary?.cached ?? stepAnalysis.cacheReadTokens;
    const effectiveUncached = metaSummary?.uncachedInput ?? stepAnalysis.inputTokens;
    const cacheDiagnostics = evaluateCacheDiagnostics({
      hasPreciseUsage: stepAnalysis.hasPreciseUsage || metaSummary?.actual !== null,
      turnsWithUsage: stepAnalysis.turnsWithUsage,
      callsCount: sessionUsage.callsCount,
      userMessages: stepAnalysis.userMessages,
      latestInput: effectiveUncached,
      latestCacheRead: effectiveCached,
      cacheHitRate: effectiveHitRate,
      maxPriorCacheRead: stepAnalysis.maxPriorCacheRead,
      peakPriorHitRate: stepAnalysis.peakPriorHitRate,
      sessionUsage,
      warnThreshold: warnThresholdTokens,
      compressionDetected: stepAnalysis.compressionDetected
    });

    if (metaSummary && metaSummary.actual !== null) {
      contextCacheBySession.set(cascadeId, metaSummary);
    }

    // 软消费可选 usage 服务获取本会话参考费用（usage 未安装或开关关闭时安全返回 null）
    let referenceCost = null;
    let usageServiceAvailable = false;
    const callsForSession = recentCalls.filter((c) => c.cascadeId === cascadeId);
    const costInput = sessionCalls.length ? sessionCalls : (callsForSession.length ? callsForSession : newCalls);
    if (!isolated) {
      lastSessionCalls = costInput;
    }
    if (settings.showCost && costInput.length > 0) {
      try {
        const usageRes = await host.services.call('usage', 'estimateCallsCost', [costInput], { optional: true, timeoutMs: 2000 });
        if (usageRes?.ok) {
          usageServiceAvailable = true;
          if (usageRes.value) {
            referenceCost = usageRes.value;
            if (referenceCost.currency) {
              lastUsageCurrencyKey = `${referenceCost.currency}:${referenceCost.exchangeRate || ''}:${referenceCost.currencySymbol || ''}`;
            }
          }
        }
      } catch {}
    } else {
      usageServiceAvailable = await checkUsageServiceAvailable();
    }

    cache.revision += 1;
    const snapshot = {
      ok: true,
      hasSession: true,
      cascadeId,
      revision: cache.revision,
      title,
      model: metaSummary?.model || stepAnalysis.modelId || 'Unknown',
      modelRaw: metaSummary?.modelRaw || stepAnalysis.modelId || '',
      status: metaSummary?.status || (used !== null ? 'reported' : 'idle'),
      error: metaSummary?.error || '',
      errorClassification: metaSummary?.errorClassification || { kind: 'none' },
      used,
      actual: metaSummary?.actual ?? stepAnalysis.preciseUsed,
      estimate: metaSummary?.estimate ?? null,
      budget,
      percent,
      remainPercent,
      inputTokens: metaSummary?.input ?? stepAnalysis.inputTokens,
      cachedTokens: metaSummary?.cached ?? stepAnalysis.cacheReadTokens,
      uncachedInput: metaSummary?.uncachedInput ?? null,
      cacheHitRate: metaSummary?.cacheHitRate ?? stepAnalysis.cacheHitRate,
      outputTokens: metaSummary?.output ?? stepAnalysis.outputTokens,
      speed: metaSummary?.speed || null,
      sessionUsage,
      groups: stepAnalysis.groups,
      stepsCount: stepAnalysis.steps,
      userMessages: stepAnalysis.userMessages,
      assistantMessages: stepAnalysis.assistantMessages,
      cacheDropDetected: cacheDiagnostics.cacheDropDetected,
      cacheDiagnostics,
      cacheCliffRisk,
      warnThreshold: settings.warnThreshold,
      cliffThreshold: settings.cliffThreshold,
      warnThresholdTokens,
      cliffThresholdTokens,
      compressionDetected: stepAnalysis.compressionDetected,
      compressionDrop: stepAnalysis.compressionDrop,
      attachments: attachmentAudit,
      referenceCost,
      usageServiceAvailable,
      alerts: [],
      showContextDisplay: settings.showContextDisplay,
      attachOfficialContextIndicator: settings.attachOfficialContextIndicator,
      displayLocation: settings.displayLocation,
      showSpeed: settings.showSpeed,
      showCost: settings.showCost,
      showCacheHitBadge: settings.showCacheHitBadge,
      showTopbarCompactButton: settings.showTopbarCompactButton,
      enableSpeedBenchmark: settings.enableSpeedBenchmark,
      compactPolicy: settings.compactPolicy,
      updatedAt: Date.now()
    };
    snapshot.alerts = buildAlerts(snapshot, settings);

    cache.lastTailFp = computeTailFingerprint(gmRows, steps, settings, title, cascadeId, lastUsageCurrencyKey);
    cache.snapshot = snapshot;
    if (!isolated) {
      latestSnapshot = snapshot;
      await persistSnapshotIfChanged(snapshot);
      host.state.set('state:context.snapshot@1', snapshot);
    }
    return snapshot;
  }

  const serviceMethods = {
    getSettings() {
      return loadSettings();
    },
    async getSnapshot(opts = {}) {
      if (opts.isNewChat && !opts.cascadeId) {
        return await scanCascade(opts);
      }
      if (opts.isolated === true && opts.cascadeId) {
        const cached = sessionCache.get(opts.cascadeId);
        if (!opts.force && cached?.snapshot && Date.now() - cached.snapshot.updatedAt < 1000) {
          if (opts.knownRevision !== undefined && opts.knownRevision !== null && Number(opts.knownRevision) === cached.snapshot.revision) {
            return { ok: true, unchanged: true, revision: cached.snapshot.revision };
          }
          return cached.snapshot;
        }
        return await scanCascade(opts);
      }
      if (!opts.force && latestSnapshot && (!opts.cascadeId || opts.cascadeId === latestSnapshot.cascadeId) && Date.now() - latestSnapshot.updatedAt < 1000) {
        if (opts.knownRevision !== undefined && opts.knownRevision !== null && Number(opts.knownRevision) === latestSnapshot.revision) {
          return { ok: true, unchanged: true, revision: latestSnapshot.revision };
        }
        return latestSnapshot;
      }
      return await scanCascade(opts);
    },
    async rescan(opts = {}) {
      return await scanCascade({ ...opts, force: true });
    },
    getRecentCalls(sinceMs = 0) {
      const cutoff = Number(sinceMs) || 0;
      return recentCalls.filter((c) => (c.timestamp || 0) >= cutoff);
    },
    getRecentMcpToolCalls(sinceMs = 0) {
      const cutoff = Number(sinceMs) || 0;
      return recentMcpCalls.filter((c) => (c.timestamp || 0) >= cutoff);
    },
    auditAttachments(mediaList = []) {
      return auditAttachments(mediaList);
    },
    async getSpeedBenchmark(opts = {}) {
      const settings = loadSettings();
      const data = await speedBenchmarkStore.query(opts || {});
      return {
        ok: true,
        enabled: settings.enableSpeedBenchmark !== false,
        ...data
      };
    },
    async getMobileSnapshot(opts = {}) {
      const settings = loadSettings();
      const snap = latestSnapshot || await scanCascade(opts);
      const groups = snap.groups && typeof snap.groups === 'object'
        ? {
            user: Number(snap.groups.user?.high || 0),
            assistant: Number(snap.groups.assistant?.high || 0),
            thinking: Number(snap.groups.thinking?.high || 0),
            tools: Number(snap.groups.tools?.high || 0),
            summaries: Number(snap.groups.summaries?.high || 0)
          }
        : null;
      return {
        hasSession: snap.hasSession,
        cascadeId: snap.cascadeId,
        title: snap.title || '',
        model: snap.model,
        status: snap.status,
        used: snap.used,
        budget: snap.budget,
        percent: snap.percent,
        remainPercent: snap.remainPercent,
        inputTokens: snap.inputTokens,
        cachedTokens: snap.cachedTokens,
        cacheHitRate: snap.cacheHitRate,
        outputTokens: snap.outputTokens,
        tokPerSec: snap.speed?.tps ?? null,
        speed: snap.speed || null,
        cacheCliffRisk: snap.cacheCliffRisk || 'none',
        cacheDropDetected: Boolean(snap.cacheDropDetected),
        warnThreshold: snap.warnThreshold || settings.warnThreshold,
        cliffThreshold: snap.cliffThreshold || settings.cliffThreshold,
        warnThresholdTokens: snap.warnThresholdTokens ?? resolveThresholdTokens(settings.warnThreshold, snap.budget, 240000),
        cliffThresholdTokens: snap.cliffThresholdTokens ?? resolveThresholdTokens(settings.cliffThreshold, snap.budget, 328000),
        groups,
        sessionUsage: snap.sessionUsage || summarizeSessionGeneratorCalls([]),
        alerts: snap.alerts || [],
        attachmentSummary: snap.attachments?.totals || { count: 0, high: 0 },
        referenceCost: settings.showCost ? (snap.referenceCost || null) : null,
        usageServiceAvailable: snap.usageServiceAvailable ?? null,
        showCost: settings.showCost,
        updatedAt: snap.updatedAt
      };
    },
    /** @param {Record<string, any>} [payload] */
    ingestRendererSnapshot(payload = {}) {
      if (!payload || typeof payload !== 'object') return { ok: false };
      const settings = loadSettings();
      latestSnapshot = {
        ...(latestSnapshot || {}),
        ...payload,
        showContextDisplay: payload.showContextDisplay ?? settings.showContextDisplay,
        attachOfficialContextIndicator: payload.attachOfficialContextIndicator ?? settings.attachOfficialContextIndicator,
        displayLocation: payload.displayLocation ?? settings.displayLocation,
        showSpeed: payload.showSpeed ?? settings.showSpeed,
        showCost: payload.showCost ?? settings.showCost,
        compactPolicy: payload.compactPolicy ?? settings.compactPolicy,
        updatedAt: Date.now()
      };
      host.state?.set?.('state:context.snapshot@1', latestSnapshot);
      return { ok: true, snapshot: latestSnapshot };
    },
    /** @param {Record<string, any> | null} [payload] */
    ingestLiveState(payload = {}) {
      if (payload === null) {
        host.state?.set?.('state:context.live@1', null);
        return { ok: true, live: null };
      }
      if (!payload || typeof payload !== 'object') return { ok: false };
      const live = {
        cascadeId: payload.cascadeId ? String(payload.cascadeId) : null,
        busy: Boolean(payload.busy),
        phase: String(payload.phase || (payload.busy ? 'waiting' : 'idle')),
        tps: payload.tps === null || payload.tps === undefined ? null : Number(payload.tps),
        ttft: payload.ttft === null || payload.ttft === undefined ? null : Number(payload.ttft),
        estimatedOutputTokens: Number(payload.estimatedOutputTokens || 0),
        updatedAt: Number(payload.updatedAt) || Date.now()
      };
      host.state?.set?.('state:context.live@1', live);
      return { ok: true, live };
    }
  };

  const stopSvc = host.services.provide('context', serviceMethods, { realm: 'node', version: '1.0.0' });
  const stopSnapRoute = await host.bridge.registerRoute('/snapshot', async (body) => serviceMethods.getSnapshot(body || {}));
  const stopRescanRoute = await host.bridge.registerRoute('/rescan', async (body) => serviceMethods.rescan(body || {}));
  const stopAuditRoute = await host.bridge.registerRoute('/audit-attachments', async (/** @type {any} */ body) => serviceMethods.auditAttachments(body?.media || []));
  const stopBenchmarkRoute = await host.bridge.registerRoute('/speed-benchmark', async (body) => serviceMethods.getSpeedBenchmark(body || {}));
  const stopIngestRoute = await host.bridge.registerRoute('/ingest-renderer-snapshot', async (body) => serviceMethods.ingestRendererSnapshot(body || {}));
  const stopLiveRoute = await host.bridge.registerRoute('/live-state', async (body) => serviceMethods.ingestLiveState(body ?? null));
  const stopSettingsSub = typeof host.settings?.onChange === 'function'
    ? host.settings.onChange(() => {
        syncSnapshotFromSettings();
      })
    : () => {};
  const stopUsageStateSub = typeof host.state?.subscribe === 'function'
    ? await Promise.resolve(host.state.subscribe('state:usage.summary@1', (/** @type {any} */ rawVal) => {
        if (deactivated) return;
        /** @type {Record<string, any>} */
        const val = (rawVal && typeof rawVal === 'object' && 'value' in rawVal) ? rawVal.value : rawVal;
        if (!val || typeof val !== 'object') return;
        const settings = loadSettings();
        const curKey = `${val.currency || ''}:${val.exchangeRate || ''}:${val.currencySymbol || ''}`;
        const currencyChanged = Boolean(val.currency) && curKey !== lastUsageCurrencyKey;
        if (val.currency) lastUsageCurrencyKey = curKey;

        if (!settings.showCost || !latestSnapshot?.hasSession) return;
        if (latestSnapshot.referenceCost && currencyChanged && Number.isFinite(Number(latestSnapshot.referenceCost.totalUsd))) {
          const rate = Number(val.exchangeRate) > 0 ? Number(val.exchangeRate) : (val.currency === 'CNY' ? 7.25 : 1);
          const symbol = val.currencySymbol || (val.currency === 'CNY' ? '¥' : '$');
          const nextCost = {
            ...latestSnapshot.referenceCost,
            currency: val.currency,
            exchangeRate: rate,
            currencySymbol: symbol,
            totalDisplayCost: Number((Number(latestSnapshot.referenceCost.totalUsd) * rate).toFixed(4))
          };
          latestSnapshot = {
            ...latestSnapshot,
            referenceCost: nextCost,
            usageServiceAvailable: true,
            revision: (Number(latestSnapshot.revision) || 0) + 1,
            updatedAt: Date.now()
          };
          if (latestSnapshot.cascadeId && sessionCache.has(latestSnapshot.cascadeId)) {
            const entry = sessionCache.get(latestSnapshot.cascadeId);
            entry.revision = latestSnapshot.revision;
            entry.snapshot = latestSnapshot;
            entry.lastTailFp = computeTailFingerprint(entry.gmRows, entry.steps, settings, latestSnapshot.title || '', latestSnapshot.cascadeId, lastUsageCurrencyKey);
          }
          void persistSnapshotIfChanged(latestSnapshot).catch(() => {});
          host.state?.set?.('state:context.snapshot@1', latestSnapshot);
          return;
        }
        if (!latestSnapshot.referenceCost && lastSessionCalls.length > 0) {
          void host.services.call('usage', 'estimateCallsCost', [lastSessionCalls], { optional: true, timeoutMs: 2000 })
            .then((/** @type {any} */ res) => {
              if (deactivated || !res?.ok || !res.value || !latestSnapshot?.hasSession) return;
              if (res.value.currency) {
                lastUsageCurrencyKey = `${res.value.currency}:${res.value.exchangeRate || ''}:${res.value.currencySymbol || ''}`;
              }
              const curSettings = loadSettings();
              latestSnapshot = {
                ...latestSnapshot,
                referenceCost: res.value,
                usageServiceAvailable: true,
                revision: (Number(latestSnapshot.revision) || 0) + 1,
                updatedAt: Date.now()
              };
              if (latestSnapshot.cascadeId && sessionCache.has(latestSnapshot.cascadeId)) {
                const entry = sessionCache.get(latestSnapshot.cascadeId);
                entry.revision = latestSnapshot.revision;
                entry.snapshot = latestSnapshot;
                entry.lastTailFp = computeTailFingerprint(entry.gmRows, entry.steps, curSettings, latestSnapshot.title || '', latestSnapshot.cascadeId, lastUsageCurrencyKey);
              }
              void persistSnapshotIfChanged(latestSnapshot).catch(() => {});
              host.state?.set?.('state:context.snapshot@1', latestSnapshot);
            })
            .catch(() => {});
        }
      }))
    : () => {};
  const stopRescanCmd = typeof host.commands?.register === 'function'
    ? await host.commands.register('context.rescan', async (opts = {}) => serviceMethods.rescan(opts || {}))
    : () => {};

  disposers.push(
    () => { deactivated = true; },
    stopSvc,
    stopSnapRoute,
    stopRescanRoute,
    stopAuditRoute,
    stopBenchmarkRoute,
    stopIngestRoute,
    stopLiveRoute,
    stopSettingsSub,
    stopUsageStateSub,
    stopRescanCmd
  );
}

async function deactivate() {
  for (const fn of disposers) {
    try { if (typeof fn === 'function') fn(); } catch {}
  }
  disposers = [];
  const host = activeHost;
  activeHost = null;
  try {
    host?.state?.set?.('state:context.snapshot@1', null);
    host?.state?.set?.('state:context.live@1', null);
  } catch {}
}

module.exports = {
  pickTargetCascadeId,
  buildAlerts,
  readTranscriptStepTimestampsCached,
  transcriptStepTsCache,
  TRANSCRIPT_TS_CACHE_MAX,
  activate,
  deactivate
};
