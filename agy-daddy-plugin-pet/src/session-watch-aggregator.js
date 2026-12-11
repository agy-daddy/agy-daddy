// @ts-check
'use strict';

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

function stripMarkdownToPlain(text, maxLen = 120) {
  const s = String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#+\s+/gm, '')
    .replace(/[*_~>]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '';
  if (s.length <= maxLen) return s;
  return `${s.slice(0, Math.max(1, maxLen - 1))}…`;
}

function normalizePathKey(raw) {
  if (!raw) return '';
  let s = String(raw).trim();
  if (s.startsWith('file://')) {
    try { s = decodeURIComponent(new URL(s).pathname); } catch {}
  }
  return s.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

function resolveSessionOrgInfo(session = {}, orgSummary = null) {
  const cascadeId = String(session.cascadeId || '').trim();
  const projects = Array.isArray(orgSummary?.projects) ? orgSummary.projects : [];
  const groups = Array.isArray(orgSummary?.groups) ? orgSummary.groups : [];
  const projectGroupMap = orgSummary?.projectGroupMap || {};
  const sessionGroupMap = orgSummary?.sessionGroupMap || {};
  const sessionProjectOverrides = orgSummary?.sessionProjectOverrides || {};

  let matchedProject = null;
  const overridePid = sessionProjectOverrides[cascadeId];
  if (overridePid) {
    matchedProject = projects.find((p) => p.id === overridePid || (Array.isArray(p.aliases) && p.aliases.includes(overridePid))) || null;
  }

  if (!matchedProject) {
    const wsKey = normalizePathKey(session.workspaceUri || session.workspacePath || '');
    const explicitPid = String(session.projectId || '').trim();
    if (explicitPid) {
      matchedProject = projects.find((p) => p.id === explicitPid || (Array.isArray(p.aliases) && p.aliases.includes(explicitPid))) || null;
    }
    if (!matchedProject && wsKey) {
      matchedProject = projects.find((p) => {
        const pKey = normalizePathKey(p.rootPath || p.uri);
        return pKey && (wsKey === pKey || wsKey.startsWith(`${pKey}/`));
      }) || null;
    }
  }

  const projectId = matchedProject?.id || (session.projectId ? String(session.projectId) : null);
  const projectName = matchedProject?.name || session.projectName || null;
  const groupId = sessionGroupMap[cascadeId] || (projectId ? projectGroupMap[projectId] : null) || matchedProject?.groupId || session.groupId || null;
  const groupObj = groupId ? groups.find((g) => g.id === groupId) : null;

  return {
    projectId,
    projectAliases: Array.isArray(matchedProject?.aliases) ? matchedProject.aliases : [],
    projectName,
    groupId,
    groupName: groupObj?.name || null
  };
}

function isSessionLifecycleExcluded(session = {}, orgSummary = null) {
  if (session.isSubagent === true) return true;
  const cascadeId = String(session.cascadeId || '').trim();
  if (!cascadeId) return true;
  const deletedSet = new Set(Array.isArray(orgSummary?.deletedSessionIds) ? orgSummary.deletedSessionIds : []);
  const archivedSet = new Set(Array.isArray(orgSummary?.archivedSessionIds) ? orgSummary.archivedSessionIds : []);
  return deletedSet.has(cascadeId) || archivedSet.has(cascadeId);
}

function normalizeModelName(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (/^(unknown|n\/a|none|null|undefined|-+|—+)$/i.test(s)) return null;
  return s;
}

function isShadowOrImageModel(modelId) {
  if (!modelId) return false;
  const s = String(modelId).toUpperCase();
  return s.includes('_M50') || s === 'M50' || s.includes('FLASH_LITE') || s.includes('_M21') || s === 'M21' || s.includes('BANANA');
}

const RAW_MODEL_ID_PREFIX_RE = /^(?:MODEL_|word\/|models\/|orchestrator:|tab_)/i;
const RAW_MODEL_LOWER_SLUG_RE = /^[a-z0-9]+(?:[-_.][a-z0-9]+)+$/;
const PLACEHOLDER_ENUM_RE = /^(?:MODEL_PLACEHOLDER_)?M\d{2,4}$/i;

const KNOWN_PLACEHOLDER_DISPLAY_NAMES = Object.freeze({
  m532: 'Gemini 4 Neon (High)',
  m533: 'Gemini 4 Neon (Medium)',
  m537: 'Orchestrator (Neon)',
  m667: 'Orchestrator (Carbon)',
  m668: 'Gemini 4 Argon',
  m670: 'Gemini 4 Carbon',
  m681: 'Orchestrator (Argon)'
});

const THINKING_SUFFIX_LABELS = Object.freeze({
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra High'
});

function looksLikeRawModelId(raw) {
  const s = normalizeModelName(raw);
  if (!s) return false;
  if (RAW_MODEL_ID_PREFIX_RE.test(s)) return true;
  if (PLACEHOLDER_ENUM_RE.test(s)) return true;
  if (!/\s/.test(s) && RAW_MODEL_LOWER_SLUG_RE.test(s)) return true;
  return false;
}

function collectModelLookupKeys(raw) {
  const keys = [];
  const push = (val) => {
    const k = String(val || '').trim().toLowerCase();
    if (!k) return;
    if (!keys.includes(k)) keys.push(k);
  };
  const base = String(raw || '').trim();
  if (!base) return keys;
  push(base);
  const noPrefix = base.replace(/^(?:word|models)\//i, '').replace(/^orchestrator:/i, '');
  push(noPrefix);
  const noEnum = noPrefix.replace(/^model_placeholder_/i, '').replace(/^model_/i, '');
  push(noEnum);
  const mTag = noPrefix.match(/\b(m\d{2,4})\b/i);
  if (mTag) push(mTag[1]);
  return keys;
}

function lookupModelDisplayName(raw, modelDisplayNameMap) {
  if (!(modelDisplayNameMap instanceof Map) || modelDisplayNameMap.size === 0) return null;
  const keys = collectModelLookupKeys(raw);
  for (const k of keys) {
    const found = modelDisplayNameMap.get(k);
    if (found) return found;
  }
  return null;
}

function buildModelDisplayNameMap(userStatusRes = null, availRes = null) {
  const map = new Map();
  const addEntry = (rawKeys, displayName, overwrite = false) => {
    const clean = normalizeModelName(displayName);
    if (!clean || looksLikeRawModelId(clean) || isShadowOrImageModel(clean)) return;
    for (const rk of rawKeys) {
      for (const k of collectModelLookupKeys(rk)) {
        if (overwrite || !map.has(k)) {
          map.set(k, clean);
        }
      }
    }
  };

  const userStatusRoot = userStatusRes?.userStatus || userStatusRes || {};
  const modelConfigData = userStatusRoot.cascadeModelConfigData || {};
  const clientConfigs = Array.isArray(modelConfigData.clientModelConfigs)
    ? modelConfigData.clientModelConfigs
    : [];
  for (const cfg of clientConfigs) {
    if (!cfg || typeof cfg !== 'object') continue;
    const rawKeys = [cfg.modelOrAlias?.model, cfg.model, cfg.modelId].filter(Boolean);
    addEntry(rawKeys, cfg.label || cfg.displayName, true);
  }

  const groupedModels = modelConfigData.groupedModels;
  if (groupedModels && typeof groupedModels === 'object' && !Array.isArray(groupedModels)) {
    for (const [familyId, group] of Object.entries(groupedModels)) {
      if (!group || typeof group !== 'object') continue;
      const baseName = normalizeModelName(group.displayName);
      if (!baseName || looksLikeRawModelId(baseName)) continue;
      addEntry([familyId], baseName, false);
      if (Array.isArray(group.supportedThinkingLevels)) {
        for (const lvl of group.supportedThinkingLevels) {
          const suffix = String(lvl?.thinkingSuffix || '').trim().toLowerCase();
          if (!suffix) continue;
          const thinkingDisp = normalizeModelName(lvl?.thinkingDisplayName) || THINKING_SUFFIX_LABELS[suffix] || '';
          const fullLabel = thinkingDisp ? `${baseName} (${thinkingDisp})` : baseName;
          addEntry([`${familyId}-${suffix}`, `${familyId}_${suffix}`], fullLabel, false);
        }
      }
    }
  }

  const availRoot = availRes?.response || availRes || {};
  const rawAvail = availRoot.models;
  const availEntries = Array.isArray(rawAvail)
    ? rawAvail.map((m) => [m?.modelId || m?.model || m?.id || '', m])
    : (rawAvail && typeof rawAvail === 'object' ? Object.entries(rawAvail) : []);
  for (const [key, item] of availEntries) {
    if (!item || typeof item !== 'object') continue;
    const rawKeys = [item.model, item.modelId, item.id, key].filter(Boolean);
    addEntry(rawKeys, item.displayName || item.label, false);
  }

  return map;
}

function formatModelFamilySlug(slug) {
  const s = String(slug || '').trim().toLowerCase().replace(/_/g, '-');
  if (!s) return '';
  const claudeMatch = s.match(/^claude-(opus|sonnet|haiku)-(\d+)[-.](\d+)$/);
  if (claudeMatch) {
    const tier = claudeMatch[1].charAt(0).toUpperCase() + claudeMatch[1].slice(1);
    return `Claude ${tier} ${claudeMatch[2]}.${claudeMatch[3]}`;
  }
  const geminiMatch = s.match(/^gemini-(\d+(?:\.\d+)?)-([a-z0-9-]+)$/);
  if (geminiMatch) {
    const rest = geminiMatch[2]
      .split('-')
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
    return `Gemini ${geminiMatch[1]} ${rest}`.trim();
  }
  if (/^gpt-oss-(\d+[a-z]*)$/i.test(s)) {
    const size = s.replace(/^gpt-oss-/i, '').toUpperCase();
    return `GPT-OSS ${size}`;
  }
  return s
    .split('-')
    .filter(Boolean)
    .map((w) => (w === 'gpt' || w === 'oss' ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ');
}

function humanizeModelIdFallback(raw) {
  const s = normalizeModelName(raw);
  if (!s) return null;
  const clean = s.replace(/^(?:word|models)\//i, '').trim();
  if (!clean) return null;

  const placeholderTag = clean.match(/^(?:MODEL_PLACEHOLDER_)?(M\d{2,4})$/i);
  if (placeholderTag) {
    return KNOWN_PLACEHOLDER_DISPLAY_NAMES[placeholderTag[1].toLowerCase()] || null;
  }
  if (RAW_MODEL_ID_PREFIX_RE.test(clean) && /^MODEL_/i.test(clean)) {
    const knownTag = clean.match(/\b(m\d{2,4})\b/i);
    if (knownTag && KNOWN_PLACEHOLDER_DISPLAY_NAMES[knownTag[1].toLowerCase()]) {
      return KNOWN_PLACEHOLDER_DISPLAY_NAMES[knownTag[1].toLowerCase()];
    }
    const ossMatch = clean.match(/GPT_OSS_(\d+[A-Z]*)_(LOW|MEDIUM|HIGH|XHIGH)/i);
    if (ossMatch) {
      const tLabel = THINKING_SUFFIX_LABELS[ossMatch[2].toLowerCase()] || ossMatch[2];
      return `GPT-OSS ${ossMatch[1].toUpperCase()} (${tLabel})`;
    }
    return null;
  }

  const orchColonMatch = clean.match(/^orchestrator:(.+)$/i);
  if (orchColonMatch) {
    const innerRaw = orchColonMatch[1].trim();
    const inner = humanizeModelIdFallback(innerRaw) || formatModelFamilySlug(innerRaw);
    return inner ? `Orchestrator (${inner})` : 'Orchestrator';
  }

  const orchPresetMatch = clean.match(/^gemini-pro-orchestrator(?:-([a-z0-9-]+))?$/i);
  if (orchPresetMatch) {
    const suffix = (orchPresetMatch[1] || 'carbon').toLowerCase();
    const formatted = suffix
      .split('-')
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
    return `Orchestrator (${formatted || 'Carbon'})`;
  }

  if (!looksLikeRawModelId(clean)) {
    return clean;
  }

  let base = clean;
  let thinkingLabel = '';
  const suffixMatch = clean.match(/^(.+)-(low|medium|high|xhigh)$/i);
  if (suffixMatch) {
    base = suffixMatch[1];
    thinkingLabel = THINKING_SUFFIX_LABELS[suffixMatch[2].toLowerCase()] || '';
  }
  const familyName = formatModelFamilySlug(base);
  if (!familyName) return null;
  return thinkingLabel ? `${familyName} (${thinkingLabel})` : familyName;
}

function resolveModelDisplayName(primary, fallbackRaw = null, modelDisplayNameMap = null) {
  const p = normalizeModelName(primary);
  const f = normalizeModelName(fallbackRaw);

  if (p) {
    const mappedP = lookupModelDisplayName(p, modelDisplayNameMap);
    if (mappedP) return mappedP;
    if (!looksLikeRawModelId(p)) return p;
  }
  if (f) {
    const mappedF = lookupModelDisplayName(f, modelDisplayNameMap);
    if (mappedF) return mappedF;
  }
  const humanized = (p ? humanizeModelIdFallback(p) : null) || (f ? humanizeModelIdFallback(f) : null);
  if (humanized) return humanized;
  if (f && !looksLikeRawModelId(f)) return f;
  return null;
}

function extractModelFromSteps(steps = []) {
  const list = Array.isArray(steps) ? steps : [];
  for (let i = list.length - 1; i >= 0; i--) {
    const s = list[i];
    if (!s || typeof s !== 'object') continue;
    const meta = s.metadata && typeof s.metadata === 'object' ? s.metadata : {};
    const cm = meta.chatModel || s.chatModel || {};
    const mu = meta.modelUsage || s.modelUsage || s.checkpoint?.modelUsage || s.usage || {};
    const rawId = cm.model || mu.model || meta.generatorModel || s.model || '';
    if (rawId && isShadowOrImageModel(rawId)) continue;
    const candidates = [
      cm.modelDisplayName,
      cm.responseModel,
      cm.model,
      mu.model,
      meta.generatorModel,
      meta.requestedModel?.model,
      s.model,
      s.modelUsage?.model
    ];
    for (const cand of candidates) {
      const name = normalizeModelName(cand);
      if (name && !isShadowOrImageModel(name)) {
        return name;
      }
    }
  }
  return null;
}

function extractModelFromSummary(summary = null) {
  if (!summary || typeof summary !== 'object') return null;
  const rawId = summary.model || summary.requestedModel?.model || summary.metadata?.model || '';
  if (rawId && isShadowOrImageModel(rawId)) return null;
  const candidates = [
    summary.modelDisplayName,
    summary.model,
    summary.requestedModel?.model,
    summary.metadata?.modelDisplayName,
    summary.metadata?.model
  ];
  for (const cand of candidates) {
    const name = normalizeModelName(cand);
    if (name && !isShadowOrImageModel(name)) {
      return name;
    }
  }
  return null;
}

function formatTpsValue(tps) {
  const n = Number(tps);
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 100) return String(Math.round(n));
  return String(Number(n.toFixed(1)));
}

/**
 * Deterministic 4D Watch Filter evaluation matching DESKTOP_PET_DESIGN.md Section 3.4:
 * 1. Lifecycle exclusion (deleted / archived / isSubagent)
 * 2. Hard exclusion (excludeCurrentSession && cascadeId === currentFocusSessionId)
 * 3. Whitelist union (projectWhitelist ∪ groupWhitelist) or followCurrentSession
 */
function isSessionWatched(session = {}, filterConfig = {}, orgSummary = null, currentFocusSessionId = null) {
  const cascadeId = String(session.cascadeId || '').trim();
  if (!cascadeId) return false;

  // 1. Lifecycle exclusion
  if (isSessionLifecycleExcluded(session, orgSummary)) return false;

  // 2. Highest-priority hard exclusion
  const isCurrentFocus = Boolean(currentFocusSessionId && cascadeId === currentFocusSessionId);
  if (filterConfig.excludeCurrentSession === true && isCurrentFocus) {
    return false;
  }

  // 3. Whitelist evaluation
  const projectWhitelist = Array.isArray(filterConfig.projectWhitelist) ? filterConfig.projectWhitelist.filter(Boolean) : [];
  const groupWhitelist = Array.isArray(filterConfig.groupWhitelist) ? filterConfig.groupWhitelist.filter(Boolean) : [];
  const hasWhitelist = projectWhitelist.length > 0 || groupWhitelist.length > 0;
  const followCurrent = filterConfig.followCurrentSession !== false;

  if (!hasWhitelist) {
    return true;
  }

  const orgInfo = resolveSessionOrgInfo(session, orgSummary);
  const projectMatch = orgInfo.projectId
    ? (projectWhitelist.includes(orgInfo.projectId) || orgInfo.projectAliases.some((a) => projectWhitelist.includes(a)))
    : false;
  const groupMatch = orgInfo.groupId ? groupWhitelist.includes(orgInfo.groupId) : false;

  if (projectMatch || groupMatch) return true;
  if (followCurrent && isCurrentFocus) return true;
  return false;
}

function classifyStepAttention(step, stepIndex, sessionMeta = {}) {
  if (!step || typeof step !== 'object') return null;
  const status = String(step.status || '').toUpperCase();
  const type = String(step.type || '').toUpperCase();
  const isPending = status.includes('PENDING') || status.includes('WAITING');
  const cascadeId = String(sessionMeta.cascadeId || '');
  const sessionTitle = String(sessionMeta.sessionTitle || cascadeId.slice(0, 8));

  const req = step.requestedInteraction?.interaction || step.requestedInteraction;
  if (isPending && req && typeof req === 'object') {
    const matchedField = CONFIRM_INTERACTION_FIELDS.find((f) => req[f] !== undefined && req[f] !== null)
      || (req.filePermission ? 'filePermission' : null)
      || (req.runCommand ? 'runCommand' : null)
      || (req.permission ? 'permission' : null);
    if (matchedField) {
      return {
        id: `${cascadeId}:${stepIndex}:approval`,
        kind: 'approval',
        cascadeId,
        sessionTitle,
        projectId: sessionMeta.projectId || null,
        projectName: sessionMeta.projectName || null,
        groupId: sessionMeta.groupId || null,
        stepIndex,
        interactionType: matchedField,
        requiresAction: true,
        priority: 'high',
        summary: stripMarkdownToPlain(
          req.runCommand?.commandLine || req.approvalInteraction?.summary || `等待人工审核 (${matchedField})`,
          120
        ) || `等待人工审核 (${matchedField})`,
        createdAt: Date.now()
      };
    }
  }

  if (isPending && type === 'CORTEX_STEP_TYPE_ASK_QUESTION' && (!Array.isArray(step.completedInteractions) || step.completedInteractions.length === 0)) {
    return {
      id: `${cascadeId}:${stepIndex}:approval`,
      kind: 'approval',
      cascadeId,
      sessionTitle,
      projectId: sessionMeta.projectId || null,
      projectName: sessionMeta.projectName || null,
      groupId: sessionMeta.groupId || null,
      stepIndex,
      interactionType: 'askQuestion',
      requiresAction: true,
      priority: 'high',
      summary: stripMarkdownToPlain(step.askQuestion?.question || '等待回答确认问题', 120) || '等待回答确认问题',
      createdAt: Date.now()
    };
  }

  if (type === 'CORTEX_STEP_TYPE_ERROR_MESSAGE' || status.includes('ERROR')) {
    const errText = stripMarkdownToPlain(step.errorMessage?.message || step.error || '会话执行异常', 120);
    if (errText) {
      return {
        id: `${cascadeId}:${stepIndex}:error`,
        kind: 'error',
        cascadeId,
        sessionTitle,
        projectId: sessionMeta.projectId || null,
        projectName: sessionMeta.projectName || null,
        groupId: sessionMeta.groupId || null,
        stepIndex,
        requiresAction: false,
        priority: 'normal',
        summary: errText,
        createdAt: Date.now()
      };
    }
  }

  if (type === 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' && status.includes('DONE')) {
    const rawResp = step.plannerResponse?.modifiedResponse || step.plannerResponse?.response || '';
    const summary = stripMarkdownToPlain(rawResp, 120);
    if (summary) {
      return {
        id: `${cascadeId}:${stepIndex}:reply`,
        kind: 'reply',
        cascadeId,
        sessionTitle,
        projectId: sessionMeta.projectId || null,
        projectName: sessionMeta.projectName || null,
        groupId: sessionMeta.groupId || null,
        stepIndex,
        requiresAction: false,
        priority: 'normal',
        summary,
        createdAt: Date.now()
      };
    }
  }

  return null;
}

function estimateTextTokens(text) {
  const s = String(text || '');
  if (!s) return 0;
  let cjk = 0;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if ((code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3040 && code <= 0x30ff) || (code >= 0xac00 && code <= 0xd7af)) {
      cjk++;
    }
  }
  return (s.length - cjk) / 4 + cjk * 1.2;
}

class TailStepTpsEstimator {
  constructor(windowMs = 3000) {
    this.windowMs = windowMs;
    this.sessions = new Map();
  }

  sample(cascadeId, running, tailText, nowMs = Date.now()) {
    if (!running) {
      this.sessions.delete(cascadeId);
      return null;
    }
    const curTokens = estimateTextTokens(tailText);
    let rec = this.sessions.get(cascadeId);
    if (!rec || curTokens < rec.lastTokens) {
      rec = { samples: [{ t: nowMs, tokens: curTokens }], lastTokens: curTokens };
      this.sessions.set(cascadeId, rec);
      return null;
    }
    rec.lastTokens = curTokens;
    rec.samples.push({ t: nowMs, tokens: curTokens });
    const cutoff = nowMs - this.windowMs;
    while (rec.samples.length > 2 && rec.samples[1].t <= cutoff) {
      rec.samples.shift();
    }
    const anchor = rec.samples[0];
    const dtSec = (nowMs - anchor.t) / 1000;
    const dTok = curTokens - anchor.tokens;
    if (dtSec >= 0.4 && dTok >= 2) {
      return Number((dTok / dtSec).toFixed(1));
    }
    return null;
  }

  clear(cascadeId) {
    this.sessions.delete(cascadeId);
  }
}

module.exports = {
  CONFIRM_INTERACTION_FIELDS,
  stripMarkdownToPlain,
  resolveSessionOrgInfo,
  isSessionLifecycleExcluded,
  normalizeModelName,
  isShadowOrImageModel,
  looksLikeRawModelId,
  lookupModelDisplayName,
  buildModelDisplayNameMap,
  humanizeModelIdFallback,
  resolveModelDisplayName,
  extractModelFromSteps,
  extractModelFromSummary,
  formatTpsValue,
  isSessionWatched,
  classifyStepAttention,
  TailStepTpsEstimator
};
