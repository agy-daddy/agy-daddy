'use strict';

const { HOST_TOGGLE_CSS, POPOVER_CSS, SHADOW_CSS, NATIVE_TOGGLE_SHADOW_CSS } = require('./styles');
const zhCN = require('../locales/zh-CN.json');
const enUS = require('../locales/en.json');

const DEFAULT_TOKEN_BUDGET = 20000;
const DEFAULT_WARN_RATIO = 0.8;
const ENHANCED_ROOT_ID = 'agy-customizations-enhanced-root';
const NATIVE_TOGGLE_ROOT_ID = 'agy-customizations-native-toggle-root';
const STANDALONE_OVERLAY_ID = 'agy-customizations-page-overlay';
const CUSTOMIZATIONS_PATH_RE = /^\/(?:customizations?|personalization|plugins?)(?:\/|$)/i;

const ICONS = Object.freeze({
  layers: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>',
  plus: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14"/><path d="M5 12h14"/></svg>',
  refresh: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>',
  close: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>',
  search: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  alertTriangle: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>',
  bolt: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>',
  folderSync: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/><path d="M12 10v6"/><path d="m9.5 13.5 2.5 2.5 2.5-2.5"/></svg>',
  globe: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>',
  rotateCcw: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>',
  trash: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>',
  chevronDown: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
  eye: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>',
  edit: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>',
  folderOpen: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/></svg>',
  ban: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/></svg>',
  arrowRight: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>',
  gitRepo: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><line x1="6" y1="3" x2="6" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/></svg>'
});

const ASSET_KIND_BADGES = Object.freeze({
  all: 'All',
  skills: 'Skill',
  rules: 'Rule',
  hooks: 'Hook',
  mcp: 'MCP',
  plugins: 'Plugin',
  agents: 'Agent'
});

let activeDisposers = [];

function isPlainObject(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function normalizeLocaleTag(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s || s.startsWith('zh')) return 'zh-CN';
  return 'en';
}

function extractLocaleFromState(val) {
  const payload = isPlainObject(val) && 'value' in val ? val.value : val;
  if (typeof payload === 'string') return payload;
  if (isPlainObject(payload)) {
    return payload.bcp47 || payload.locale || payload.lang || '';
  }
  return '';
}

function formatText(tpl, vars = {}) {
  return String(tpl || '').replace(/\{([a-zA-Z0-9_]+)\}/g, (_, k) => (
    vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : ''
  ));
}

function formatNumber(n) {
  const num = Math.max(0, Math.round(Number(n) || 0));
  return num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function clampPct(val) {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return 0;
  if (num >= 100) return 100;
  return Math.round(num * 10) / 10;
}

function normalizeKind(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'skill' || s === 'skills') return 'skills';
  if (s === 'rule' || s === 'rules') return 'rules';
  if (s === 'agent' || s === 'agents') return 'agents';
  if (s === 'hook' || s === 'hooks') return 'hooks';
  if (s === 'mcp' || s === 'mcp_server' || s === 'mcp-server' || s === 'server') return 'mcp';
  return 'plugins';
}

function normalizeScope(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'workspace' || s === 'project' || s === 'local' || s === '.agents') return 'workspace';
  return 'global';
}

function resolveBudgetTone(budget) {
  const limit = Math.max(1, Number(budget?.limit) || DEFAULT_TOKEN_BUDGET);
  const used = Math.max(0, Number(budget?.used) || 0);
  const warnAt = Number(budget?.warnThreshold) > 0 ? Number(budget.warnThreshold) : limit * DEFAULT_WARN_RATIO;
  if (Number(budget?.excludedCount) > 0 || used >= limit) return 'danger';
  if (used >= warnAt) return 'warn';
  return 'ok';
}

function getScopeCounts(items = []) {
  let globalCount = 0;
  let workspaceCount = 0;
  for (const it of items) {
    if (!it) continue;
    if (it.scope === 'workspace') workspaceCount += 1;
    else globalCount += 1;
  }
  return { all: items.length, global: globalCount, workspace: workspaceCount };
}

function getTypeCounts(items = [], scopeFilter = 'all') {
  const counts = { all: 0, skills: 0, rules: 0, hooks: 0, mcp: 0, plugins: 0, agents: 0 };
  for (const it of items) {
    if (!it) continue;
    if (scopeFilter !== 'all' && it.scope !== scopeFilter) continue;
    counts.all += 1;
    if (counts[it.kind] !== undefined) counts[it.kind] += 1;
  }
  return counts;
}

function getStatusCounts(items = [], scopeFilter = 'all', typeFilter = 'all') {
  let all = 0;
  let enabled = 0;
  let disabled = 0;
  for (const it of items) {
    if (!it) continue;
    if (scopeFilter !== 'all' && it.scope !== scopeFilter) continue;
    if (typeFilter !== 'all' && it.kind !== typeFilter) continue;
    all += 1;
    if (it.enabled) enabled += 1;
    else disabled += 1;
  }
  return { all, enabled, disabled };
}

function normalizeMcpCallStats(raw) {
  const src = isPlainObject(raw) ? raw : {};
  const rawTools = Array.isArray(src.topTools) ? src.topTools : [];
  const topTools = rawTools
    .filter((entry) => isPlainObject(entry))
    .map((entry) => ({
      key: String(entry.key || entry.toolName || '').trim(),
      serverName: String(entry.serverName || '').trim(),
      toolName: String(entry.toolName || entry.key || '').trim(),
      rawToolName: String(entry.rawToolName || entry.toolName || entry.key || '').trim(),
      count: Math.max(0, Math.round(Number(entry.count) || 0)),
      lastCalledAt: Math.max(0, Math.round(Number(entry.lastCalledAt) || 0))
    }))
    .filter((entry) => entry.toolName && entry.count > 0);
  const sumTop = topTools.reduce((acc, item) => acc + item.count, 0);
  return {
    totalCalls: Math.max(sumTop, Math.round(Number(src.totalCalls) || 0)),
    uniqueTools: Math.max(topTools.length, Math.round(Number(src.uniqueTools) || 0)),
    updatedAt: Math.max(0, Math.round(Number(src.updatedAt) || 0)),
    topTools
  };
}

function computePopoverStats(items = [], budgets = {}) {
  const scopeCounts = getScopeCounts(items);
  const kindOrder = ['skills', 'mcp', 'plugins', 'rules', 'agents', 'hooks'];
  const kindMap = {};
  for (const k of kindOrder) {
    kindMap[k] = { kind: k, total: 0, active: 0, tokens: 0 };
  }

  let activeCount = 0;
  let mcpServersTotal = 0;
  let mcpServersActive = 0;
  let mcpToolsTotal = 0;
  let mcpToolsEager = 0;
  let mcpToolsLazy = 0;
  let mcpToolsExcluded = 0;

  for (const item of items) {
    if (!item) continue;
    const isActive = Boolean(item.enabled && !item.workspaceDisabled);
    if (isActive) activeCount += 1;

    const bucket = kindMap[item.kind];
    if (bucket) {
      bucket.total += 1;
      if (isActive) {
        bucket.active += 1;
        bucket.tokens += item.tokens || 0;
      }
    }

    if (item.kind === 'mcp' && item.mcp) {
      mcpServersTotal += 1;
      if (isActive) {
        mcpServersActive += 1;
        const m = item.mcp;
        const serverTools = m.totalTools > 0 ? m.totalTools : (m.cachedToolCount || 0);
        const serverEager = m.eagerTools || 0;
        const serverLazy = m.totalTools > 0 ? (m.lazyTools || 0) : (m.cachedToolCount || 0);
        mcpToolsTotal += serverTools;
        mcpToolsEager += serverEager;
        mcpToolsLazy += serverLazy;
        mcpToolsExcluded += Array.isArray(m.excludedTools) ? m.excludedTools.length : 0;
      }
    }
  }

  const mainExcluded = Number(budgets?.customizations?.excludedCount) || 0;
  const rulesExcluded = Number(budgets?.rules?.excludedCount) || 0;

  return {
    total: items.length,
    active: activeCount,
    disabled: Math.max(0, items.length - activeCount),
    global: scopeCounts.global,
    workspace: scopeCounts.workspace,
    excludedTotal: mainExcluded + rulesExcluded,
    kinds: kindOrder.map((k) => kindMap[k]),
    mcp: {
      serversTotal: mcpServersTotal,
      serversActive: mcpServersActive,
      toolsTotal: mcpToolsTotal,
      toolsEager: mcpToolsEager,
      toolsLazy: mcpToolsLazy,
      toolsExcluded: mcpToolsExcluded
    }
  };
}

function filterItems(items = [], filters = {}) {
  const scopeFilter = filters.scopeFilter || 'all';
  const typeFilter = filters.typeFilter || 'all';
  const statusFilter = filters.statusFilter || 'all';
  const queryLower = String(filters.queryLower || '').trim().toLowerCase();
  return items.filter((item) => {
    if (!item) return false;
    if (scopeFilter !== 'all' && item.scope !== scopeFilter) return false;
    if (typeFilter !== 'all' && item.kind !== typeFilter) return false;
    if (statusFilter === 'enabled' && !item.enabled) return false;
    if (statusFilter === 'disabled' && item.enabled) return false;
    if (!queryLower) return true;
    const toolNames = (item.mcp?.tools || []).map((t) => t.name).join(' ');
    const agentTools = (item.agent?.tools || []).join(' ');
    const hay = `${item.id} ${item.name} ${item.displayName} ${item.description} ${item.sourcePath} ${item.repo || ''} ${item.kind} ${item.scope} ${item.pluginName || ''} ${item.pluginDisplayName || ''} ${item.mcp?.serverName || ''} ${toolNames} ${agentTools}`.toLowerCase();
    return hay.includes(queryLower);
  });
}

function compareTextNatural(a, b) {
  return String(a || '').localeCompare(String(b || ''), undefined, { numeric: true, sensitivity: 'base' });
}

function sortSkillItems(items = [], sortBy = 'name') {
  const mode = sortBy === 'repo' || sortBy === 'tokens' ? sortBy : 'name';
  return [...items].sort((a, b) => {
    const nameA = a?.displayName || a?.name || '';
    const nameB = b?.displayName || b?.name || '';
    if (mode === 'tokens') {
      const diff = (Number(b?.tokens) || 0) - (Number(a?.tokens) || 0);
      if (diff !== 0) return diff;
      return compareTextNatural(nameA, nameB);
    }
    if (mode === 'repo') {
      const repoA = String(a?.repo || '').trim();
      const repoB = String(b?.repo || '').trim();
      if (repoA && !repoB) return -1;
      if (!repoA && repoB) return 1;
      if (repoA && repoB) {
        const repoDiff = compareTextNatural(repoA, repoB);
        if (repoDiff !== 0) return repoDiff;
      }
      return compareTextNatural(nameA, nameB);
    }
    return compareTextNatural(nameA, nameB);
  });
}

function groupSkillsByRepo(items = [], sortBy = 'name') {
  const mode = sortBy === 'repo' || sortBy === 'tokens' ? sortBy : 'name';
  const buckets = new Map();
  for (const item of items) {
    if (!item) continue;
    const rawRepo = String(item.repo || '').trim();
    const key = rawRepo ? rawRepo.toLowerCase() : '__unassigned__';
    let group = buckets.get(key);
    if (!group) {
      group = {
        key,
        repo: rawRepo || null,
        items: [],
        enabledCount: 0,
        totalTokens: 0
      };
      buckets.set(key, group);
    }
    group.items.push(item);
    if (item.enabled && !item.workspaceDisabled) group.enabledCount += 1;
    group.totalTokens += Math.max(0, Math.round(Number(item.tokens) || 0));
  }

  const itemSort = mode === 'tokens' ? 'tokens' : 'name';
  const groups = Array.from(buckets.values()).map((g) => ({
    ...g,
    items: sortSkillItems(g.items, itemSort)
  }));

  groups.sort((a, b) => {
    if (mode === 'tokens') {
      const tokDiff = b.totalTokens - a.totalTokens;
      if (tokDiff !== 0) return tokDiff;
    }
    if (a.repo && !b.repo) return -1;
    if (!a.repo && b.repo) return 1;
    return compareTextNatural(a.repo || '', b.repo || '');
  });

  return groups;
}

function cleanRepoSummaryText(raw, maxLen = 120) {
  if (!raw || typeof raw !== 'string') return '';
  let s = raw
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '';
  if (s.length > maxLen) {
    const zhSentence = s.match(/^(.{12,120}?[。！？])/);
    if (zhSentence) return zhSentence[1].trim();
    const enSentence = s.match(/^(.{18,120}?[.!?])(?:\s|$)/);
    if (enSentence) return enSentence[1].trim();
    return `${s.slice(0, maxLen - 1).trimEnd()}…`;
  }
  return s;
}

function summarizeRepoGroup(group, tFn) {
  const translate = typeof tFn === 'function' ? tFn : ((k) => k);
  const items = Array.isArray(group?.items) ? group.items : [];
  if (!group?.repo) {
    return translate('skills.unassignedRepoDesc');
  }

  // 1. Explicit repoDescription (e.g. plugin manifest or repo root package.json) when covering majority of group
  const descCounts = new Map();
  for (const it of items) {
    const d = typeof it?.repoDescription === 'string' ? it.repoDescription.trim() : '';
    if (!d) continue;
    descCounts.set(d, (descCounts.get(d) || 0) + 1);
  }
  if (descCounts.size > 0) {
    let bestDesc = '';
    let bestCount = 0;
    for (const [d, c] of descCounts.entries()) {
      if (c > bestCount) {
        bestDesc = d;
        bestCount = c;
      }
    }
    if (bestDesc && bestCount * 2 >= items.length) {
      return cleanRepoSummaryText(bestDesc);
    }
  }

  // 2. Single-skill repo uses that skill's concise description
  if (items.length === 1 && items[0]?.description) {
    const single = cleanRepoSummaryText(items[0].description);
    if (single) return single;
  }

  // 3. Multi-skill repo: look for root/anchor skill matching repo/owner name, common prefix, or router description
  const [owner = '', repoName = ''] = String(group.repo).toLowerCase().split('/');
  const genericTokens = new Set(['skills', 'skill', 'plugins', 'plugin', 'agent-skills', 'cli-skills', 'tools']);
  const candidateTokens = new Set(
    [
      repoName,
      owner,
      repoName.replace(/-?(?:agent-|cli-)?skills?$/i, ''),
      repoName.replace(/-?plugin$/i, ''),
      repoName.split('-')[0]
    ].filter((tok) => tok && tok.length >= 3 && !genericTokens.has(tok))
  );

  let anchor = items.find((it) => {
    const n = String(it?.name || '').toLowerCase();
    if (!n || !it?.description) return false;
    if (candidateTokens.has(n)) return true;
    for (const tok of candidateTokens) {
      if (n === `${tok}-cli` || n === `${tok}-usage` || n === `${tok}-best-practices` || n === `${tok}-overview`) {
        return true;
      }
    }
    return false;
  });

  if (!anchor && items.length >= 2) {
    anchor = items.find((it) => {
      const n = String(it?.name || '').toLowerCase();
      if (!n || n.length < 4 || !it?.description) return false;
      const prefixed = items.filter((other) => {
        const on = String(other?.name || '').toLowerCase();
        return on === n || on.startsWith(`${n}-`);
      }).length;
      return prefixed * 2 >= items.length && prefixed >= 2;
    });
  }

  if (!anchor) {
    anchor = items.find((it) => it?.description && /router\s+(?:for|over)\s+/i.test(String(it.description)));
  }

  if (anchor?.description) {
    const summary = cleanRepoSummaryText(anchor.description);
    if (summary) return summary;
  }

  // 4. Fallback: concise preview of included skill names
  const sep = translate('skills.repoSummaryIncludes', { names: '' }).includes('涵盖') ? '、' : ', ';
  const previewNames = items.slice(0, 4).map((it) => it.displayName || it.name).filter(Boolean).join(sep);
  if (!previewNames) return '';
  return items.length > 4
    ? translate('skills.repoSummaryIncludesMore', { names: previewNames, count: items.length })
    : translate('skills.repoSummaryIncludes', { names: previewNames });
}

function normalizeMcpDetails(rawMcp, itemTokens) {
  if (!isPlainObject(rawMcp)) return null;
  const rawTools = Array.isArray(rawMcp.tools) ? rawMcp.tools : [];
  const tools = rawTools.map((t) => ({
    name: String(t?.name || t?.id || '').trim(),
    tokens: Math.max(0, Math.round(Number(t?.tokens) || 0)),
    eager: t?.eager !== false,
    excluded: Boolean(t?.excluded)
  })).filter((t) => t.name);

  const excludedTools = Array.isArray(rawMcp.excludedTools)
    ? rawMcp.excludedTools.map((x) => String(x)).filter(Boolean)
    : tools.filter((t) => t.excluded).map((t) => t.name);

  const totalTools = Number.isFinite(Number(rawMcp.totalTools))
    ? Math.max(tools.length, Math.round(Number(rawMcp.totalTools)))
    : tools.length;
  const eagerTools = Number.isFinite(Number(rawMcp.eagerTools))
    ? Math.max(0, Math.round(Number(rawMcp.eagerTools)))
    : tools.filter((t) => t.eager).length;
  const lazyTools = Number.isFinite(Number(rawMcp.lazyTools))
    ? Math.max(0, Math.round(Number(rawMcp.lazyTools)))
    : Math.max(0, totalTools - eagerTools);

  let policy = String(rawMcp.policy || '').trim().toLowerCase();
  if (policy !== 'eager' && policy !== 'lazy' && policy !== 'mixed') {
    if (totalTools > 0 && eagerTools === 0) policy = 'lazy';
    else if (totalTools > 0 && eagerTools < totalTools) policy = 'mixed';
    else policy = 'lazy';
  }

  return {
    serverName: String(rawMcp.serverName || rawMcp.name || ''),
    pluginName: rawMcp.pluginName ? String(rawMcp.pluginName) : null,
    configPath: String(rawMcp.configPath || ''),
    policy,
    totalTools,
    cachedToolCount: Math.max(0, Math.round(Number(rawMcp.cachedToolCount) || 0)),
    eagerTools,
    lazyTools,
    excludedTools,
    tools,
    backupCount: Math.max(0, Math.round(Number(rawMcp.backupCount) || 0)),
    estimatedTokens: Number.isFinite(Number(itemTokens)) ? Math.round(Number(itemTokens)) : 0
  };
}

function normalizeAssetItem(raw, budgetLimit = DEFAULT_TOKEN_BUDGET) {
  if (!isPlainObject(raw)) return null;
  const kind = normalizeKind(raw.kind || raw.type);
  const scope = normalizeScope(raw.scope || raw.sourceScope);
  const id = String(raw.id || `${kind}:${scope}:${raw.name || raw.displayName || 'item'}`).trim();
  const name = String(raw.name || raw.displayName || id).trim();
  const displayName = String(raw.displayName || raw.name || id).trim();
  const tokens = Math.max(0, Math.round(Number(raw.tokens ?? raw.tokenCount ?? 0) || 0));
  const mcp = kind === 'mcp' ? normalizeMcpDetails(raw.mcp || raw.mcpMeta, tokens) : null;
  const agent = kind === 'agents' && isPlainObject(raw.agent)
    ? {
        tools: Array.isArray(raw.agent.tools) ? raw.agent.tools.map((x) => String(x)).filter(Boolean) : [],
        color: raw.agent.color ? String(raw.agent.color) : null,
        model: raw.agent.model ? String(raw.agent.model) : null
      }
    : null;
  const excluded = Boolean(raw.excluded || (mcp && mcp.excludedTools.length > 0));
  const rawShare = Number(raw.tokenShare);
  const tokenShare = Number.isFinite(rawShare)
    ? clampPct(rawShare)
    : (budgetLimit > 0 ? clampPct((tokens / budgetLimit) * 100) : 0);

  return {
    id,
    rawType: raw.rawType || (kind === 'skills' ? 'skill' : kind === 'rules' ? 'rule' : kind === 'agents' ? 'agent' : kind === 'hooks' ? 'hook' : kind === 'mcp' ? 'mcp' : 'plugin'),
    name,
    displayName,
    kind,
    scope,
    version: String(raw.version || '1.0.0'),
    description: String(raw.description || ''),
    sourcePath: String(raw.sourcePath || raw.path || ''),
    repo: raw.repo ? String(raw.repo).trim() : null,
    repoDescription: raw.repoDescription ? String(raw.repoDescription).trim() : null,
    pluginName: raw.pluginName ? String(raw.pluginName) : null,
    pluginDisplayName: raw.pluginDisplayName ? String(raw.pluginDisplayName) : (raw.pluginName ? String(raw.pluginName) : null),
    pluginId: raw.pluginId ? String(raw.pluginId) : null,
    enabled: raw.enabled !== false,
    tokens,
    tokenShare,
    excluded,
    excludedReason: String(raw.excludedReason || ''),
    isSymlink: Boolean(raw.isSymlink),
    brokenSymlink: Boolean(raw.brokenSymlink),
    promotedToWorkspace: Boolean(raw.promotedToWorkspace),
    workspaceDisabled: Boolean(raw.workspaceDisabled),
    canWorkspaceOverride: raw.canWorkspaceOverride !== undefined ? Boolean(raw.canWorkspaceOverride) : (scope === 'global' && (kind === 'plugins' || kind === 'skills' || kind === 'mcp')),
    canView: raw.canView !== undefined ? Boolean(raw.canView) : (kind === 'skills' || kind === 'rules' || kind === 'agents'),
    canReveal: raw.canReveal !== undefined ? Boolean(raw.canReveal) : (kind === 'skills' || kind === 'rules' || kind === 'agents'),
    canEdit: raw.canEdit !== undefined ? Boolean(raw.canEdit) : (kind === 'mcp'),
    canToggle: raw.canToggle !== false,
    canUninstall: raw.canUninstall !== false,
    canPromote: raw.canPromote !== undefined ? Boolean(raw.canPromote) : (scope === 'global' && (kind === 'skills' || kind === 'rules' || kind === 'plugins' || kind === 'agents' || kind === 'mcp')),
    canMigrateToGlobal: raw.canMigrateToGlobal !== undefined ? Boolean(raw.canMigrateToGlobal) : (scope === 'workspace' && (kind === 'skills' || kind === 'rules' || kind === 'plugins' || kind === 'agents' || kind === 'mcp')),
    agent,
    mcp
  };
}

function normalizePayload(rawPayload, defaultBudget = DEFAULT_TOKEN_BUDGET) {
  const src = isPlainObject(rawPayload?.payload) ? rawPayload.payload : rawPayload;
  const limit = Math.max(1000, Math.round(Number(src?.budgets?.customizations?.limit) || defaultBudget));
  const items = Array.isArray(src?.items)
    ? src.items.map((it) => normalizeAssetItem(it, limit)).filter(Boolean)
    : [];

  let computedCustomUsed = 0;
  let computedCustomExcluded = 0;
  let computedRulesUsed = 0;
  let computedRulesExcluded = 0;
  for (const item of items) {
    if (!item.enabled || item.workspaceDisabled) continue;
    if (item.kind === 'agents' || item.kind === 'hooks') continue;
    if (item.kind === 'rules') {
      computedRulesUsed += item.tokens;
      if (item.excluded) computedRulesExcluded += 1;
    } else {
      computedCustomUsed += item.tokens;
      if (item.excluded) computedCustomExcluded += (item.mcp?.excludedTools?.length || 1);
    }
  }

  const rawCustom = src?.budgets?.customizations || {};
  const rawRules = src?.budgets?.rules || {};
  const rulesLimit = Math.max(1000, Math.round(Number(rawRules.limit) || limit));
  const budgets = {
    customizations: {
      limit,
      used: Number.isFinite(Number(rawCustom.used)) ? Math.max(0, Math.round(Number(rawCustom.used))) : computedCustomUsed,
      warnThreshold: Math.round(Number(rawCustom.warnThreshold) || limit * DEFAULT_WARN_RATIO),
      excludedCount: Number.isFinite(Number(rawCustom.excludedCount)) ? Math.max(0, Math.round(Number(rawCustom.excludedCount))) : computedCustomExcluded
    },
    rules: {
      limit: rulesLimit,
      used: Number.isFinite(Number(rawRules.used)) ? Math.max(0, Math.round(Number(rawRules.used))) : computedRulesUsed,
      warnThreshold: Math.round(Number(rawRules.warnThreshold) || rulesLimit * DEFAULT_WARN_RATIO),
      excludedCount: Number.isFinite(Number(rawRules.excludedCount)) ? Math.max(0, Math.round(Number(rawRules.excludedCount))) : computedRulesExcluded
    }
  };

  const wsPath = String(src?.workspacePath || src?.workspace?.root || '').trim();
  let wsName = String(src?.workspaceName || '').trim();
  if (!wsName && wsPath) {
    const parts = wsPath.replace(/[\\/]+$/, '').split(/[\\/]/);
    wsName = parts[parts.length - 1] || wsPath;
  }

  return {
    workspacePath: wsPath,
    workspaceName: wsName,
    items,
    budgets,
    mcpCallStats: src?.mcpCallStats ? normalizeMcpCallStats(src.mcpCallStats) : null
  };
}

function getCurrentPathname(win, doc) {
  try {
    if (win?.location?.pathname) return String(win.location.pathname);
    if (win?.location?.href) return new URL(String(win.location.href)).pathname;
    if (doc?.URL) return new URL(String(doc.URL)).pathname;
  } catch {}
  return '';
}

function isInsideOwnElement(el) {
  let cur = el;
  while (cur) {
    if (
      cur.id === ENHANCED_ROOT_ID
      || cur.id === NATIVE_TOGGLE_ROOT_ID
      || cur.id === STANDALONE_OVERLAY_ID
      || cur.id === 'agy-daddy-host'
    ) {
      return true;
    }
    cur = cur.parentElement;
  }
  return false;
}

function isCustomizationsRouteActive(win, doc) {
  const pathname = getCurrentPathname(win, doc);
  if (CUSTOMIZATIONS_PATH_RE.test(pathname)) return true;
  if (!doc || typeof doc.querySelector !== 'function') return false;

  const explicitMarker = doc.querySelector(
    '[data-testid="customizations-page"], [data-testid="customization-page"], [data-testid="customizations-view"], [data-testid="personalization-page"], [data-testid="plugins-page"], [data-testid="plugin-page"], [data-testid="plugins-view"], [data-testid="plugins-tab-browse"], [data-testid="plugins-tab-installed"]'
  );
  if (explicitMarker && !isInsideOwnElement(explicitMarker)) return true;

  const activeNav = doc.querySelector(
    '[data-testid="sidebar-navigation-items"] a[href*="/customizations"][aria-current="page"], [data-testid="sidebar-navigation-items"] a[href*="/personalization"][aria-current="page"], [data-testid="sidebar-navigation-items"] a[href*="/plugins"][aria-current="page"], [data-testid="sidebar-navigation-items"] [data-active="true"][data-testid*="customiz"], [data-testid="sidebar-navigation-items"] [data-active="true"][data-testid*="plugin"], [data-testid="plugins-section"] a[href*="/plugins"][aria-current="page"], [data-testid="plugins-section"] [data-active="true"]'
  );
  if (activeNav && !isInsideOwnElement(activeNav)) return true;

  return false;
}

function resolveContentBodyBelowTitlebar(paneRoot) {
  if (!paneRoot || typeof paneRoot.querySelector !== 'function') return paneRoot;
  const titlebar = paneRoot.querySelector('[class*="@container/titlebar"], [data-testid="pane-titlebar-toolbar"]');
  if (!titlebar) return paneRoot;

  let cur = titlebar;
  while (cur && cur.parentElement && cur !== paneRoot) {
    const parent = cur.parentElement;
    const siblings = Array.from(parent.children || []).filter((ch) => {
      if (!ch || ch === cur || isInsideOwnElement(ch)) return false;
      const tag = String(ch.tagName || '').toLowerCase();
      if (tag === 'style' || tag === 'script') return false;
      const cls = String(ch.className || '');
      if (cls.includes('pointer-events-none')) return false;
      return true;
    });
    if (siblings.length > 0) {
      const preferred = siblings.find((ch) => {
        const cls = String(ch.className || '');
        return cls.includes('flex-1') || cls.includes('min-h-0') || cls.includes('overflow');
      }) || siblings[0];
      if (preferred) return preferred;
    }
    cur = parent;
  }
  return paneRoot;
}

function findNativeSidebarRoot(doc) {
  if (!doc || typeof doc.querySelector !== 'function') return null;
  const selectors = [
    'aside[data-testid="sidebar-panel"]',
    'aside:has([data-testid="plugins-section"])',
    'aside:has([data-testid="conversation-list-sidebar"])',
    'aside:has([data-testid="sidebar-navigation-items"])',
    'aside.bg-sidebar',
    'aside'
  ];
  for (const sel of selectors) {
    try {
      const el = doc.querySelector(sel);
      if (el && !isInsideOwnElement(el)) return el;
    } catch {
      // ignore unsupported :has() in minimal mock DOMs
    }
  }
  const fallbackChild = doc.querySelector('[data-testid="plugins-section"]')
    || doc.querySelector('[data-testid="conversation-list-sidebar"]')
    || doc.querySelector('[data-testid="sidebar-navigation-items"]');
  if (fallbackChild && typeof fallbackChild.closest === 'function') {
    const aside = fallbackChild.closest('aside');
    if (aside && !isInsideOwnElement(aside)) return aside;
  }
  return null;
}

function findNativeCustomizationsContainer(doc) {
  if (!doc || typeof doc.querySelector !== 'function') return null;

  const explicitSelectors = [
    '[data-testid="customizations-page"]',
    '[data-testid="customization-page"]',
    '[data-testid="customizations-view"]',
    '[data-testid="personalization-page"]',
    '[data-testid="plugins-page"]',
    '[data-testid="plugin-page"]',
    '[data-testid="plugins-view"]',
    '[data-testid="main-content"]'
  ];
  for (const sel of explicitSelectors) {
    const el = doc.querySelector(sel);
    if (el && !isInsideOwnElement(el) && el !== doc.body && el !== doc.documentElement) {
      return el;
    }
  }

  // Antigravity 2.32-2.36+ layout: [data-testid="aux-pane-split"] primary pane (preserve 40px titlebar)
  const auxSplit = doc.querySelector('[data-testid="aux-pane-split"]');
  if (auxSplit && !isInsideOwnElement(auxSplit) && auxSplit.children && auxSplit.children.length > 0) {
    const primaryPane = Array.from(auxSplit.children).find((ch) => {
      if (!ch || isInsideOwnElement(ch)) return false;
      const cls = String(ch.className || '');
      if (cls.includes('pointer-events-none') || cls.includes('w-0')) return false;
      return true;
    }) || auxSplit.children[0];
    if (primaryPane) {
      const bodyBelowTitlebar = resolveContentBodyBelowTitlebar(primaryPane);
      if (bodyBelowTitlebar && bodyBelowTitlebar !== doc.body && bodyBelowTitlebar !== doc.documentElement) {
        return bodyBelowTitlebar;
      }
    }
  }

  // Antigravity 2.32-2.36+ layout fallback: right pane inside [data-testid="sidebar-split"]
  const sidebarSplit = doc.querySelector('[data-testid="sidebar-split"]');
  if (sidebarSplit && !isInsideOwnElement(sidebarSplit) && sidebarSplit.children && sidebarSplit.children.length > 0) {
    const rightPane = Array.from(sidebarSplit.children).find((ch) => {
      if (!ch || isInsideOwnElement(ch)) return false;
      if (typeof ch.querySelector === 'function') {
        if (ch.querySelector('[data-testid="sidebar-navigation-items"]')) return false;
        if (ch.querySelector('[data-testid="sidebar-sash"]')) return false;
        if (ch.querySelector('[role="navigation"].bg-sidebar')) return false;
      }
      const cls = String(ch.className || '');
      if (cls.includes('w-[1px]')) return false;
      return true;
    });
    if (rightPane) {
      const bodyBelowTitlebar = resolveContentBodyBelowTitlebar(rightPane);
      if (bodyBelowTitlebar && bodyBelowTitlebar !== doc.body && bodyBelowTitlebar !== doc.documentElement) {
        return bodyBelowTitlebar;
      }
    }
  }

  const sidebar = findNativeSidebarRoot(doc);
  const mains = typeof doc.querySelectorAll === 'function' ? Array.from(doc.querySelectorAll('main') || []) : [];
  for (const m of mains) {
    if (!m || isInsideOwnElement(m) || m === doc.body) continue;
    if (typeof m.closest === 'function' && m.closest('[role="dialog"]')) continue;
    if (sidebar && typeof m.contains === 'function' && m.contains(sidebar)) continue;
    return m;
  }

  if (sidebar && sidebar.parentElement && sidebar.parentElement.children && sidebar.parentElement.children.length > 0) {
    for (const sib of Array.from(sidebar.parentElement.children)) {
      if (!sib || sib === sidebar || isInsideOwnElement(sib)) continue;
      if (String(sib.tagName || '').toLowerCase() === 'aside') continue;
      if (typeof sib.getAttribute === 'function' && sib.getAttribute('role') === 'dialog') continue;
      return sib;
    }
  }

  return null;
}

function findNativeCustomizationsNavTrigger(doc) {
  if (!doc || typeof doc.querySelectorAll !== 'function') return null;
  const scopes = [];
  const pluginsSection = doc.querySelector?.('[data-testid="plugins-section"]');
  if (pluginsSection && !isInsideOwnElement(pluginsSection)) scopes.push(pluginsSection);
  const nav = doc.querySelector?.('[data-testid="sidebar-navigation-items"]');
  if (nav && !scopes.includes(nav)) scopes.push(nav);
  const sidebar = findNativeSidebarRoot(doc);
  if (sidebar && !scopes.includes(sidebar)) scopes.push(sidebar);

  const testIdRe = /(?:customiz|personaliz|plugin)/i;
  const hrefRe = /\/(?:customizations?|personalization|plugins?)(?:[/?#]|$)/i;
  const labelRe = /^(?:customizations?|personalization|plugins?|插件|个性化|自定义扩展|自定义)$/i;

  for (const scope of scopes) {
    const els = Array.from(scope.querySelectorAll('a, button, [role="link"], [role="button"], [data-testid]') || []);
    for (const el of els) {
      if (!el || isInsideOwnElement(el)) continue;
      const tid = String(el.getAttribute?.('data-testid') || '').trim();
      if (tid === 'sidebar-navigation-items' || tid === 'plugins-section') continue;
      if (tid && testIdRe.test(tid)) return el;
      const href = String(el.getAttribute?.('href') || '').trim();
      if (href && hrefRe.test(href)) return el;
      const aria = String(el.getAttribute?.('aria-label') || '').trim();
      const titleAttr = String(el.getAttribute?.('title') || '').trim();
      const txt = String(el.textContent || '').replace(/\s+/g, ' ').trim();
      if ((aria && labelRe.test(aria)) || (titleAttr && labelRe.test(titleAttr)) || (txt && labelRe.test(txt))) return el;
    }
  }
  return null;
}

function findNativeInstalledAnchor(container) {
  if (!container || typeof container.querySelectorAll !== 'function') return null;

  const installedLabelRe = /^(?:已安装|installed)(?:\s*[\(\[]?\d+[\)\]]?)?$/i;
  const marketplaceLabelRe = /^(?:插件市场|市场|marketplace|discover|browse)$/i;
  const primaryCandidates = Array.from(
    container.querySelectorAll('button, [role="tab"], [role="radio"], [role="option"], [role="button"], a, [data-testid]') || []
  );

  const isVisibleCandidate = (el) => {
    if (!el || isInsideOwnElement(el)) return false;
    if (el.hidden || el.getAttribute?.('aria-hidden') === 'true') return false;
    if (typeof el.closest === 'function' && el.closest('[hidden], [aria-hidden="true"]')) return false;
    return true;
  };

  const hasNestedInteractive = (el) => {
    if (typeof el?.querySelector !== 'function') return false;
    return Boolean(el.querySelector('button, [role="tab"], [role="radio"], [role="button"], a'));
  };

  const matchesInstalled = (el) => {
    if (el.getAttribute?.('data-testid') === 'plugins-tab-installed') return true;
    const txt = String(el.textContent || '').replace(/\s+/g, ' ').trim();
    const aria = String(el.getAttribute?.('aria-label') || '').replace(/\s+/g, ' ').trim();
    if (txt && installedLabelRe.test(txt)) return true;
    if (!txt && aria && installedLabelRe.test(aria)) return true;
    return false;
  };

  const matchesMarketplace = (el) => {
    if (el.getAttribute?.('data-testid') === 'plugins-tab-browse') return true;
    const txt = String(el.textContent || '').replace(/\s+/g, ' ').trim();
    const aria = String(el.getAttribute?.('aria-label') || '').replace(/\s+/g, ' ').trim();
    return Boolean((txt && marketplaceLabelRe.test(txt)) || (aria && marketplaceLabelRe.test(aria)));
  };

  const pickBestFromList = (list, requireMarketSibling = false) => {
    let best = null;
    for (const el of list) {
      if (!isVisibleCandidate(el) || hasNestedInteractive(el)) continue;
      if (!matchesInstalled(el)) continue;

      let score = 10;
      let hasMarketPeer = false;
      const role = String(el.getAttribute?.('role') || '').toLowerCase();
      if (role === 'tab' || role === 'radio') score += 30;
      if (el.getAttribute?.('aria-selected') !== null && el.getAttribute?.('aria-selected') !== undefined) score += 20;

      let groupEl = el;
      const parent = el.parentElement;
      if (parent && parent !== container && !isInsideOwnElement(parent)) {
        const parentRole = String(parent.getAttribute?.('role') || '').toLowerCase();
        const parentChildren = Array.from(parent.children || []).filter((ch) => ch && !isInsideOwnElement(ch));
        const hasMarketSibling = parentChildren.some((ch) => ch !== el && matchesMarketplace(ch));
        if (hasMarketSibling) {
          score += 100;
          hasMarketPeer = true;
          groupEl = parent;
        } else if ((parentRole === 'tablist' || parentRole === 'radiogroup') && parentChildren.length <= 6) {
          score += 50;
          groupEl = parent;
        } else if (parent.parentElement && parent.parentElement !== container && !isInsideOwnElement(parent.parentElement)) {
          const gp = parent.parentElement;
          const gpChildren = Array.from(gp.children || []).filter((ch) => ch && !isInsideOwnElement(ch));
          if (gpChildren.length <= 6 && gpChildren.some((ch) => ch !== parent && matchesMarketplace(ch))) {
            score += 90;
            hasMarketPeer = true;
            groupEl = gp;
          }
        }
      }

      if (requireMarketSibling && !hasMarketPeer) continue;
      if (!best || score > best.score) {
        best = { score, installedEl: el, anchorEl: groupEl };
      }
    }
    return best;
  };

  let best = pickBestFromList(primaryCandidates, false);
  if (!best) {
    const fallbackCandidates = Array.from(container.querySelectorAll('div, span') || []);
    best = pickBestFromList(fallbackCandidates, true);
  }

  if (!best) return null;

  // Expand past segmented tabs (and any `display: contents` wrapper) to the full header right-control cluster
  // (e.g. Antigravity 2.43+ places `customizations-environment-switcher` next to `plugins-tabs`)
  // while stopping before the header row that contains the page heading (h1/h2) or search input.
  const titleEl = findNativeHeaderTitle(container);
  let cur = best.anchorEl;
  let rightGroup = best.anchorEl;
  for (let depth = 0; depth < 4; depth++) {
    const parent = cur?.parentElement;
    if (!parent || parent === container || isInsideOwnElement(parent)) break;
    if (titleEl && typeof parent.contains === 'function' && parent.contains(titleEl)) break;
    if (typeof parent.querySelector === 'function' && parent.querySelector('h1, h2, input, textarea')) break;
    const children = Array.from(parent.children || []).filter((ch) => ch && !isInsideOwnElement(ch));
    if (children.length === 0 || children.length > 8) break;
    const cls = String(parent.className || '');
    const isContents = /\bcontents\b/.test(cls);
    const pr = typeof parent.getBoundingClientRect === 'function' ? parent.getBoundingClientRect() : null;
    if (pr && pr.height > 96) break;
    cur = parent;
    if (!isContents && (!pr || (pr.width > 0 && pr.height > 0))) {
      rightGroup = parent;
    }
  }

  return { installedEl: best.installedEl, anchorEl: rightGroup };
}

function findNativeMarketplaceTab(container, doc) {
  const scopes = [];
  if (container && typeof container.querySelectorAll === 'function') scopes.push(container);
  if (doc && doc !== container && typeof doc.querySelectorAll === 'function') scopes.push(doc);

  const labelRe = /^(?:插件市场|市场|marketplace|discover|browse)$/i;
  const isVisible = (el) => {
    if (!el || isInsideOwnElement(el)) return false;
    if (el.hidden || el.getAttribute?.('aria-hidden') === 'true') return false;
    if (typeof el.closest === 'function' && el.closest('[hidden], [aria-hidden="true"]')) return false;
    return true;
  };
  const hasNestedInteractive = (el) => {
    if (typeof el?.querySelector !== 'function') return false;
    return Boolean(el.querySelector('button, [role="tab"], [role="radio"], [role="button"], a'));
  };

  for (const scope of scopes) {
    const candidates = Array.from(
      scope.querySelectorAll('[data-testid="plugins-tab-browse"], a, button, [role="tab"], [role="radio"], [role="option"], [role="button"]') || []
    );
    for (const el of candidates) {
      if (!isVisible(el)) continue;
      if (el.getAttribute?.('data-testid') === 'plugins-tab-browse') return el;
    }
    for (const el of candidates) {
      if (!isVisible(el) || hasNestedInteractive(el)) continue;
      const txt = String(el.textContent || '').replace(/\s+/g, ' ').trim();
      const aria = String(el.getAttribute?.('aria-label') || '').replace(/\s+/g, ' ').trim();
      const titleAttr = String(el.getAttribute?.('title') || '').replace(/\s+/g, ' ').trim();
      if ((txt && labelRe.test(txt)) || (aria && labelRe.test(aria)) || (titleAttr && labelRe.test(titleAttr))) {
        return el;
      }
    }
  }
  return null;
}

function findNativeHeaderTitle(container) {
  if (!container || typeof container.querySelectorAll !== 'function') return null;
  const headings = Array.from(container.querySelectorAll('h1, h2') || []);
  for (const el of headings) {
    if (!el || isInsideOwnElement(el)) continue;
    if (el.hidden || el.getAttribute?.('aria-hidden') === 'true') continue;
    if (typeof el.closest === 'function' && el.closest('[hidden], [aria-hidden="true"]')) continue;
    const txt = String(el.textContent || '').replace(/\s+/g, ' ').trim();
    if (!txt) continue;
    return el;
  }
  return null;
}

function resolveThemeMode(themeStateVal, doc) {
  const payload = isPlainObject(themeStateVal) && 'value' in themeStateVal ? themeStateVal.value : themeStateVal;
  const eff = String(payload?.effectiveMode || payload?.mode || '').toLowerCase();
  if (eff === 'light' || eff === 'dark') return eff;
  const bodyCls = String(doc?.body?.className || '').toLowerCase();
  if (bodyCls.includes('theme-light')) return 'light';
  if (bodyCls.includes('theme-dark') || /\bdark\b/.test(bodyCls)) return 'dark';
  const cls = String(doc?.documentElement?.className || '').toLowerCase();
  if (cls.includes('light')) return 'light';
  return 'dark';
}

function createIconEl(doc, svgMarkup, extraClass = '') {
  const span = doc.createElement('span');
  span.className = extraClass ? `cc-svg-icon ${extraClass}` : 'cc-svg-icon';
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = svgMarkup;
  return span;
}

function clearNode(el) {
  if (!el) return;
  el.innerHTML = '';
  if (Array.isArray(el.children)) el.children.length = 0;
}

/** @param {import('../../agy-daddy-host/sdk/index.d.ts').AgyRendererContext} ctx */
async function mount(ctx) {
  dispose();

  const ctxAny = /** @type {any} */ (ctx);
  const doc = ctxAny?.document || globalThis.document;
  const win = ctxAny?.window || globalThis.window || globalThis;
  if (!doc || typeof doc.createElement !== 'function') return;

  let disposed = false;
  let activeLocale = normalizeLocaleTag(
    extractLocaleFromState(ctx?.state?.get?.('state:host.locale@1'))
    || doc?.documentElement?.getAttribute?.('lang')
    || globalThis.navigator?.language
    || 'zh-CN'
  );
  let activeTheme = resolveThemeMode(ctx?.state?.get?.('state:host.theme@1'), doc);

  const readSettings = () => {
    const raw = typeof ctx?.settings?.get === 'function' ? ctx.settings.get() : {};
    const src = isPlainObject(raw) ? raw : {};
    const tb = Number(src.tokenBudget);
    return {
      displayMode: src.displayMode === 'standalone-page' ? 'standalone-page' : 'replace-native',
      viewMode: src.viewMode === 'native' ? 'native' : 'enhanced',
      showTopbarUnit: src.showTopbarUnit !== false,
      tokenBudget: Number.isFinite(tb) && tb >= 1000 ? Math.round(tb) : DEFAULT_TOKEN_BUDGET,
      autoProbeMcpTools: Boolean(src.autoProbeMcpTools)
    };
  };

  let settings = readSettings();

  const t = (key, vars) => {
    const dict = activeLocale === 'en' ? enUS : zhCN;
    const tpl = dict[key] ?? zhCN[key] ?? enUS[key] ?? key;
    return formatText(tpl, vars);
  };

  const state = {
    loading: false,
    loaded: false,
    scanError: null,
    busyId: null,
    toast: null, // { tone: 'info'|'warn'|'error', spinning?: boolean, text: string }
    workspacePath: '',
    workspaceName: '',
    scopeFilter: 'all',
    typeFilter: 'all',
    statusFilter: 'all',
    skillSortBy: 'name',
    skillGroupByRepo: true,
    collapsedSkillRepos: new Set(),
    searchQuery: '',
    items: [],
    budgets: {
      customizations: { limit: settings.tokenBudget, used: 0, warnThreshold: Math.round(settings.tokenBudget * DEFAULT_WARN_RATIO), excludedCount: 0 },
      rules: { limit: settings.tokenBudget, used: 0, warnThreshold: Math.round(settings.tokenBudget * DEFAULT_WARN_RATIO), excludedCount: 0 }
    },
    mcpCallStats: normalizeMcpCallStats(/** @type {any} */ (ctx?.state?.get?.('state:customizations.summary@1'))?.mcpCallStats),
    confirmUninstallId: null,
    expandedMcpIds: new Set(),
    selectedIds: new Set(),
    mcpErrorById: {},
    installModal: null,
    viewerModal: null,
    mcpEditorModal: null,
    mcpDetailsModal: null,
    standaloneOpen: false,
    nativeAttached: false
  };

  let lastModalTrigger = null;

  function resolveTriggerSelector(el) {
    if (!el || typeof el.getAttribute !== 'function') return null;
    if (el.id) return `#${el.id}`;
    for (const attr of ['data-custom-view', 'data-custom-mcp-edit', 'data-custom-mcp-details', 'data-custom-mcp-more']) {
      const val = el.getAttribute(attr);
      if (val) return `[${attr}="${String(val).replace(/"/g, '\\"')}"]`;
    }
    return null;
  }

  function captureModalTrigger(rootShadow) {
    if (lastModalTrigger) return;
    const active = rootShadow?.activeElement || doc?.activeElement || null;
    if (active && typeof active.focus === 'function') {
      lastModalTrigger = {
        el: active,
        selector: resolveTriggerSelector(active)
      };
    }
  }

  function restoreModalTriggerIfIdle(rootShadow) {
    if (state.installModal || state.viewerModal || state.mcpEditorModal || state.mcpDetailsModal) return;
    const trigger = lastModalTrigger;
    lastModalTrigger = null;
    if (!trigger) return;
    const target = (trigger.el && trigger.el.isConnected !== false)
      ? trigger.el
      : (trigger.selector ? rootShadow?.querySelector?.(trigger.selector) : null);
    if (target && typeof target.focus === 'function') {
      try { target.focus(); } catch {}
    }
  }

  function getFocusableInDialog(dialog) {
    if (!dialog || typeof dialog.querySelectorAll !== 'function') return [];
    const nodes = Array.from(dialog.querySelectorAll('button, input, select, textarea, a[href], [tabindex]'));
    return nodes.filter((el) => {
      if (!el || el.disabled || el.hidden) return false;
      if (el.getAttribute?.('aria-hidden') === 'true') return false;
      const ti = el.getAttribute?.('tabindex');
      if (ti === '-1') return false;
      return typeof el.focus === 'function';
    });
  }

  // DOM handles
  let nativeHostContainerEl = null;
  let enhancedRootEl = null;
  let enhancedShadow = null;
  let nativeToggleRootEl = null;
  let nativeToggleShadow = null;
  let standaloneOverlayEl = null;
  let standaloneShadow = null;
  let popoverNode = null;
  let popoverHandle = null;
  let settingsPageHandle = null;
  let pendingWorkspaceOnLoad = '';
  let unitDispose = null;
  let lastTopbarUnitSig = null;
  let domObserver = null;
  let syncTimer = null;
  let nativeToggleResizeObs = null;
  let nativeToggleObservedHost = null;
  let nativeToggleObservedAnchor = null;
  let nativeToggleSpacerEl = null;
  let nativeToggleScrollCleanups = [];
  let nativeToggleWinResizeCleanup = null;
  let nativeTogglePositionRaf = null;
  let lastNativeTogglePosSig = null;
  let nativeLayoutBaseline = null;
  let isMeasuringNativeLayout = false;
  let enhancedLayoutResizeObs = null;
  let enhancedLayoutWinResizeCleanup = null;
  let enhancedLayoutRaf = null;
  let lastEnhancedLayoutSig = null;
  let pendingRedetectOnLoad = false;

  const stopHostCss = typeof ctx?.styles?.inject === 'function'
    ? ctx.styles.inject(HOST_TOGGLE_CSS, { scope: 'document', id: 'customizations-host-toggle' })
    : () => {};
  const stopPopoverCss = typeof ctx?.styles?.inject === 'function'
    ? ctx.styles.inject(POPOVER_CSS, { scope: 'shadow', id: 'customizations-popover-styles' })
    : () => {};
  activeDisposers.push(stopHostCss, stopPopoverCss);

  function applyThemeToRoots() {
    if (enhancedRootEl) enhancedRootEl.setAttribute('data-agy-theme', activeTheme);
    if (nativeToggleRootEl) nativeToggleRootEl.setAttribute('data-agy-theme', activeTheme);
    if (standaloneOverlayEl) standaloneOverlayEl.setAttribute('data-agy-theme', activeTheme);
  }

  function applyPayload(rawPayload) {
    const normalized = normalizePayload(rawPayload, settings.tokenBudget);
    state.workspacePath = normalized.workspacePath;
    state.workspaceName = normalized.workspaceName;
    state.items = normalized.items;
    state.budgets = normalized.budgets;
    if (normalized.mcpCallStats) {
      state.mcpCallStats = normalized.mcpCallStats;
    }
    state.scanError = null;
    state.loaded = true;
    updateTopbarUnit();
  }

  async function fetchScan(opts = {}) {
    if (disposed) return state;
    if (typeof ctx?.bridge?.post !== 'function') {
      state.loaded = true;
      renderAll();
      return state;
    }
    const redetectWorkspace = Boolean(opts.forceRefresh || opts.redetectWorkspace);
    const explicitWorkspace = typeof opts.workspacePath === 'string' && opts.workspacePath.trim()
      ? opts.workspacePath.trim()
      : '';
    state.loading = true;
    state.scanError = null;
    renderAll();
    try {
      const reqBody = {
        tokenBudget: settings.tokenBudget
      };
      if (explicitWorkspace) {
        reqBody.workspacePath = explicitWorkspace;
      } else if (!redetectWorkspace && state.workspacePath) {
        reqBody.workspacePath = state.workspacePath;
      }
      /** @type {any} */
      const res = await ctx.bridge.post('/scan', reqBody);
      if (res && Array.isArray(res.items)) {
        applyPayload(res);
      }
    } catch (err) {
      const errMsg = err?.message || String(err);
      state.scanError = errMsg;
      state.toast = { tone: 'error', text: t('toast.scanFailed', { error: errMsg }) };
    } finally {
      state.loading = false;
      const shouldFollowUp = !disposed && (
        Boolean(pendingWorkspaceOnLoad && pendingWorkspaceOnLoad !== state.workspacePath)
        || (pendingRedetectOnLoad && !state.workspacePath)
      );
      const nextExplicitWs = pendingWorkspaceOnLoad;
      pendingWorkspaceOnLoad = '';
      pendingRedetectOnLoad = false;
      if (!disposed) renderAll();
      if (shouldFollowUp) {
        void fetchScan(nextExplicitWs ? { workspacePath: nextExplicitWs, forceRefresh: true } : { redetectWorkspace: true });
      }
    }
    return state;
  }

  async function runAction(busyId, pendingMsg, fn) {
    if (state.busyId || disposed) return;
    state.busyId = busyId;
    state.toast = { tone: 'info', spinning: true, text: pendingMsg };
    renderAll();
    try {
      await fn();
    } catch (err) {
      if (disposed) return;
      state.toast = { tone: 'error', spinning: false, text: t('toast.actionFailed', { error: err?.message || String(err) }) };
    } finally {
      if (disposed) return;
      state.busyId = null;
      renderAll();
    }
  }

  function updateTopbarUnit() {
    if (!unitDispose || typeof ctx?.topbar?.updateUnit !== 'function') return;
    const mainBudget = state.budgets.customizations;
    const pct = clampPct((mainBudget.used / Math.max(1, mainBudget.limit)) * 100);
    const tone = resolveBudgetTone(mainBudget);
    const badge = mainBudget.excludedCount > 0
      ? `!${mainBudget.excludedCount}`
      : (state.loaded ? `${Math.round(pct)}%` : '');
    const label = t('unit.label');
    const resolvedTone = tone === 'danger' ? 'danger' : (tone === 'warn' ? 'warn' : 'default');
    const title = `${t('title')} (${formatNumber(mainBudget.used)} / ${formatNumber(mainBudget.limit)} Token)`;
    const sig = `${label}|${badge}|${resolvedTone}|${title}`;
    if (sig === lastTopbarUnitSig) return;
    lastTopbarUnitSig = sig;
    try {
      void ctx.topbar.updateUnit('customizations-center', {
        label,
        iconSvg: ICONS.layers,
        badge,
        tone: resolvedTone,
        title
      });
    } catch {}
  }

  function syncTopbarRegistration() {
    if (settings.showTopbarUnit) {
      if (!unitDispose && typeof ctx?.topbar?.registerUnit === 'function') {
        if (typeof ctx?.topbar?.registerPopover === 'function' && !popoverHandle) {
          popoverHandle = ctx.topbar.registerPopover({
            id: 'customizations-popover',
            anchorId: 'customizations-center',
            title: t('popover.title'),
            render(node) {
              popoverNode = node;
              renderPopover();
            },
            onToggle(open) {
              if (open && (!state.loaded || !state.workspacePath) && !state.loading) {
                void fetchScan({ redetectWorkspace: true });
              } else if (open) {
                renderPopover();
              }
            }
          });
        }
        unitDispose = ctx.topbar.registerUnit({
          id: 'customizations-center',
          order: 65,
          label: t('unit.label'),
          iconSvg: ICONS.layers,
          title: t('title'),
          onClick() {
            if (popoverHandle && typeof popoverHandle.toggle === 'function') {
              popoverHandle.toggle();
            } else {
              void openCenter();
            }
          }
        });
        updateTopbarUnit();
      }
    } else {
      if (unitDispose) {
        try { unitDispose(); } catch {}
        unitDispose = null;
        lastTopbarUnitSig = null;
      }
      if (popoverHandle) {
        try { popoverHandle.dispose(); } catch {}
        popoverHandle = null;
        popoverNode = null;
      }
    }
  }

  function teardownNativeToggleAnchorListeners() {
    if (nativeTogglePositionRaf !== null && typeof cancelAnimationFrame === 'function') {
      try { cancelAnimationFrame(nativeTogglePositionRaf); } catch {}
    }
    nativeTogglePositionRaf = null;
    if (nativeToggleResizeObs) {
      try { nativeToggleResizeObs.disconnect(); } catch {}
      nativeToggleResizeObs = null;
    }
    nativeToggleObservedHost = null;
    nativeToggleObservedAnchor = null;
    for (const fn of nativeToggleScrollCleanups.splice(0)) {
      try { fn(); } catch {}
    }
    if (nativeToggleWinResizeCleanup) {
      try { nativeToggleWinResizeCleanup(); } catch {}
      nativeToggleWinResizeCleanup = null;
    }
    lastNativeTogglePosSig = null;
  }

  function clearNativeToggleSpacer() {
    if (nativeToggleSpacerEl) {
      try { nativeToggleSpacerEl.removeAttribute('data-agy-custom-toggle-spacer'); } catch {}
      nativeToggleSpacerEl = null;
    }
  }

  function ensureNativeToggleSpacer(anchorEl) {
    if (!anchorEl || isInsideOwnElement(anchorEl)) {
      clearNativeToggleSpacer();
      return;
    }
    if (nativeToggleSpacerEl && nativeToggleSpacerEl !== anchorEl) {
      try { nativeToggleSpacerEl.removeAttribute('data-agy-custom-toggle-spacer'); } catch {}
    }
    nativeToggleSpacerEl = anchorEl;
    if (anchorEl.getAttribute?.('data-agy-custom-toggle-spacer') !== '1') {
      try { anchorEl.setAttribute('data-agy-custom-toggle-spacer', '1'); } catch {}
    }
  }

  function resetNativeTogglePosition() {
    if (!nativeToggleRootEl) return;
    nativeToggleRootEl.removeAttribute?.('data-anchored');
    nativeToggleRootEl.removeAttribute?.('data-anchor-target');
    nativeToggleRootEl.removeAttribute?.('data-tooltip-align');
    nativeToggleRootEl.style?.removeProperty?.('left');
    nativeToggleRootEl.style?.removeProperty?.('top');
    nativeToggleRootEl.style?.removeProperty?.('visibility');
    lastNativeTogglePosSig = null;
  }

  function syncNativeToggleSwitchVisual(checkedOverride) {
    if (!nativeToggleShadow) return;
    const isEnhanced = typeof checkedOverride === 'boolean'
      ? checkedOverride
      : settings.viewMode === 'enhanced';
    const tipText = t('mode.enterEnhanced');
    const switchEl = nativeToggleShadow.querySelector?.('#agy-custom-enter-enhanced-btn');
    if (switchEl) {
      const nextChecked = isEnhanced ? 'true' : 'false';
      if (switchEl.getAttribute?.('aria-checked') !== nextChecked) {
        switchEl.setAttribute('aria-checked', nextChecked);
      }
      if (switchEl.getAttribute?.('data-checked') !== nextChecked) {
        switchEl.setAttribute('data-checked', nextChecked);
      }
      if (switchEl.getAttribute?.('aria-label') !== tipText) {
        switchEl.setAttribute('aria-label', tipText);
      }
      if (switchEl.getAttribute?.('data-tooltip') !== tipText) {
        switchEl.setAttribute('data-tooltip', tipText);
      }
    }
    const tipEl = nativeToggleShadow.querySelector?.('[data-role="enter-enhanced-label"]');
    if (tipEl && tipEl.textContent !== tipText) {
      tipEl.textContent = tipText;
    }
  }

  function computeNativeSwitchGeometry(container, installedEl, anchorEl) {
    if (
      !container || !installedEl || !anchorEl
      || typeof container.getBoundingClientRect !== 'function'
      || typeof installedEl.getBoundingClientRect !== 'function'
      || typeof anchorEl.getBoundingClientRect !== 'function'
    ) {
      return null;
    }
    const hostRect = container.getBoundingClientRect();
    const installedRect = installedEl.getBoundingClientRect();
    const anchorRect = anchorEl.getBoundingClientRect();
    if (!hostRect || !installedRect || !anchorRect || hostRect.width <= 0 || installedRect.width <= 0 || installedRect.height <= 0) {
      return null;
    }
    const useGroupRight = anchorRect.width > 0 && anchorRect.width < hostRect.width && anchorRect.height <= 96;
    const rightEdge = useGroupRight ? Math.max(anchorRect.right, installedRect.right) : installedRect.right;
    const centerY = installedRect.top + (installedRect.height / 2);
    const scrollLeft = Number(container.scrollLeft) || 0;
    const scrollTop = Number(container.scrollTop) || 0;
    const gapPx = 10;
    const switchW = Number(nativeToggleRootEl?.offsetWidth) > 0 ? Number(nativeToggleRootEl.offsetWidth) : 36;
    const rawLeft = rightEdge - hostRect.left + scrollLeft + gapPx;
    const clampedLeft = hostRect.width > switchW + 16
      ? Math.max(8, Math.min(rawLeft, hostRect.width - switchW - 8))
      : Math.max(8, rawLeft);
    const leftPx = Math.round(clampedLeft);
    const topPx = Math.round(centerY - hostRect.top + scrollTop);
    const scrolledOut = installedRect.bottom <= hostRect.top + 4 || installedRect.top >= hostRect.bottom - 4;
    const alignEnd = (hostRect.width - (leftPx + switchW / 2)) < 56;
    return {
      hostRect,
      installedRect,
      anchorRect,
      switchW,
      leftPx,
      topPx,
      scrolledOut,
      alignEnd
    };
  }

  function measureNativeLayoutBaseline(container) {
    if (!container || isMeasuringNativeLayout) return null;
    if (typeof container.getBoundingClientRect !== 'function') return null;
    const hostRect = container.getBoundingClientRect();
    if (!hostRect || hostRect.width <= 0) return null;

    const hostWidth = Math.round(hostRect.width);
    const wasEnhanced = container.getAttribute?.('data-agy-custom-mode') === 'enhanced';
    if (wasEnhanced && nativeLayoutBaseline && Math.abs(nativeLayoutBaseline.hostWidth - hostWidth) <= 2) {
      return nativeLayoutBaseline;
    }

    const prevEnhancedHidden = enhancedRootEl ? Boolean(enhancedRootEl.hidden) : false;
    isMeasuringNativeLayout = true;
    try {
      if (wasEnhanced) {
        container.setAttribute?.('data-agy-custom-mode', 'native');
        if (enhancedRootEl) enhancedRootEl.hidden = true;
      }

      const titleEl = findNativeHeaderTitle(container);
      const found = findNativeInstalledAnchor(container);
      if (!titleEl || !found || !found.installedEl || !found.anchorEl) {
        return nativeLayoutBaseline;
      }
      if (typeof titleEl.getBoundingClientRect !== 'function') {
        return nativeLayoutBaseline;
      }
      ensureNativeToggleSpacer(found.anchorEl);
      const titleRect = titleEl.getBoundingClientRect();
      const swGeom = computeNativeSwitchGeometry(container, found.installedEl, found.anchorEl);
      if (!titleRect || titleRect.width <= 0 || !swGeom) {
        return nativeLayoutBaseline;
      }

      const leftInset = Math.max(0, Math.round(titleRect.left - swGeom.hostRect.left));
      const topInset = Math.max(0, Math.round(titleRect.top - swGeom.hostRect.top));
      const titleHeight = Math.max(20, Math.round(titleRect.height));
      const switchRightInHost = swGeom.leftPx + swGeom.switchW;
      const rightInset = Math.max(0, Math.round(swGeom.hostRect.width - switchRightInHost));

      nativeLayoutBaseline = {
        hostWidth: Math.round(swGeom.hostRect.width),
        leftInset,
        rightInset,
        topInset,
        titleHeight,
        switchCenterYInHost: swGeom.topPx
      };
      return nativeLayoutBaseline;
    } finally {
      if (wasEnhanced) {
        container.setAttribute?.('data-agy-custom-mode', 'enhanced');
        if (enhancedRootEl) enhancedRootEl.hidden = prevEnhancedHidden;
      }
      isMeasuringNativeLayout = false;
    }
  }

  function teardownEnhancedLayoutListeners() {
    if (enhancedLayoutRaf !== null && typeof cancelAnimationFrame === 'function') {
      try { cancelAnimationFrame(enhancedLayoutRaf); } catch {}
    }
    enhancedLayoutRaf = null;
    if (enhancedLayoutResizeObs) {
      try { enhancedLayoutResizeObs.disconnect(); } catch {}
      enhancedLayoutResizeObs = null;
    }
    if (enhancedLayoutWinResizeCleanup) {
      try { enhancedLayoutWinResizeCleanup(); } catch {}
      enhancedLayoutWinResizeCleanup = null;
    }
    lastEnhancedLayoutSig = null;
  }

  function applyEnhancedLayoutVars(container) {
    if (!enhancedShadow || !container) return;
    const shell = enhancedShadow.querySelector?.('[data-role="enhanced-mount"]');
    if (!shell || !shell.style) return;

    const baseline = measureNativeLayoutBaseline(container);
    const scrollEl = enhancedShadow.querySelector?.('.cc-page-scroll');
    const scrollbarW = scrollEl && typeof scrollEl.offsetWidth === 'number' && typeof scrollEl.clientWidth === 'number'
      ? Math.max(0, Math.round(scrollEl.offsetWidth - scrollEl.clientWidth))
      : 0;

    if (!baseline) {
      if (lastEnhancedLayoutSig !== `fallback|${scrollbarW}`) {
        lastEnhancedLayoutSig = `fallback|${scrollbarW}`;
        shell.removeAttribute?.('data-layout-aligned');
        shell.style.removeProperty('--cc-align-pad-left');
        shell.style.removeProperty('--cc-align-pad-right');
        shell.style.removeProperty('--cc-align-pad-top');
        shell.style.removeProperty('--cc-align-max-width');
        shell.style.removeProperty('--cc-align-title-h');
        shell.style.removeProperty('--cc-align-right-offset-y');
        shell.style.setProperty('--cc-scrollbar-gutter', `${scrollbarW}px`);
      }
      return;
    }

    const expectedCenterY = baseline.topInset + Math.round(baseline.titleHeight / 2);
    const rawOffsetY = baseline.switchCenterYInHost - expectedCenterY;
    const offsetY = Math.max(-16, Math.min(16, rawOffsetY));
    const sig = `${baseline.leftInset}|${baseline.rightInset}|${baseline.topInset}|${baseline.titleHeight}|${offsetY}|${scrollbarW}`;
    if (sig === lastEnhancedLayoutSig) return;
    lastEnhancedLayoutSig = sig;

    shell.setAttribute?.('data-layout-aligned', 'native');
    shell.style.setProperty('--cc-align-pad-left', `${baseline.leftInset}px`);
    shell.style.setProperty('--cc-align-pad-right', `${baseline.rightInset}px`);
    shell.style.setProperty('--cc-align-pad-top', `${baseline.topInset}px`);
    shell.style.setProperty('--cc-align-max-width', 'none');
    shell.style.setProperty('--cc-align-title-h', `${baseline.titleHeight}px`);
    shell.style.setProperty('--cc-align-right-offset-y', `${offsetY}px`);
    shell.style.setProperty('--cc-scrollbar-gutter', `${scrollbarW}px`);
  }

  function ensureEnhancedLayoutListeners(container) {
    if (disposed || !container) return;
    const scheduleSync = () => {
      if (disposed || !nativeHostContainerEl || nativeHostContainerEl.getAttribute?.('data-agy-custom-mode') !== 'enhanced') {
        return;
      }
      if (typeof requestAnimationFrame === 'function') {
        if (enhancedLayoutRaf !== null) return;
        enhancedLayoutRaf = requestAnimationFrame(() => {
          enhancedLayoutRaf = null;
          if (!disposed && nativeHostContainerEl && nativeHostContainerEl.getAttribute?.('data-agy-custom-mode') === 'enhanced') {
            applyEnhancedLayoutVars(nativeHostContainerEl);
          }
        });
      } else {
        applyEnhancedLayoutVars(nativeHostContainerEl);
      }
    };

    if (!enhancedLayoutResizeObs && typeof ResizeObserver === 'function') {
      try {
        enhancedLayoutResizeObs = new ResizeObserver(scheduleSync);
        enhancedLayoutResizeObs.observe(container);
      } catch {}
    }
    if (!enhancedLayoutWinResizeCleanup && typeof win?.addEventListener === 'function') {
      win.addEventListener('resize', scheduleSync);
      enhancedLayoutWinResizeCleanup = () => {
        try { win.removeEventListener('resize', scheduleSync); } catch {}
      };
    }
  }

  function syncNativeToggleAnchor(container) {
    if (disposed || !nativeToggleRootEl || !container || nativeToggleRootEl.hidden) {
      teardownNativeToggleAnchorListeners();
      return;
    }

    const found = findNativeInstalledAnchor(container);
    if (!found || !found.installedEl || !found.anchorEl) {
      teardownNativeToggleAnchorListeners();
      clearNativeToggleSpacer();
      resetNativeTogglePosition();
      return;
    }

    const { installedEl, anchorEl } = found;
    ensureNativeToggleSpacer(anchorEl);
    nativeToggleRootEl.setAttribute?.('data-anchor-target', 'installed');

    const swGeom = computeNativeSwitchGeometry(container, installedEl, anchorEl);
    if (!swGeom) {
      nativeToggleRootEl.setAttribute?.('data-anchored', 'true');
      return;
    }

    const { leftPx, topPx, scrolledOut, alignEnd } = swGeom;

    const posSig = `${leftPx}|${topPx}|${scrolledOut ? 1 : 0}|${alignEnd ? 'end' : 'center'}`;
    if (posSig !== lastNativeTogglePosSig) {
      lastNativeTogglePosSig = posSig;
      nativeToggleRootEl.setAttribute?.('data-anchored', 'true');
      nativeToggleRootEl.setAttribute?.('data-tooltip-align', alignEnd ? 'end' : 'center');
      nativeToggleRootEl.style?.setProperty?.('left', `${leftPx}px`);
      nativeToggleRootEl.style?.setProperty?.('top', `${topPx}px`);
      if (scrolledOut) {
        nativeToggleRootEl.style?.setProperty?.('visibility', 'hidden');
      } else {
        nativeToggleRootEl.style?.removeProperty?.('visibility');
      }
    }

    const scheduleReposition = () => {
      if (disposed || !nativeHostContainerEl || !nativeToggleRootEl || nativeToggleRootEl.hidden) return;
      if (typeof requestAnimationFrame === 'function') {
        if (nativeTogglePositionRaf !== null) return;
        nativeTogglePositionRaf = requestAnimationFrame(() => {
          nativeTogglePositionRaf = null;
          if (!disposed && nativeHostContainerEl && nativeToggleRootEl && !nativeToggleRootEl.hidden) {
            syncNativeToggleAnchor(nativeHostContainerEl);
          }
        });
      } else {
        syncNativeToggleAnchor(nativeHostContainerEl);
      }
    };

    if (nativeToggleObservedHost !== container || nativeToggleObservedAnchor !== anchorEl) {
      teardownNativeToggleAnchorListeners();
      lastNativeTogglePosSig = posSig;
      nativeToggleObservedHost = container;
      nativeToggleObservedAnchor = anchorEl;

      if (typeof ResizeObserver === 'function') {
        try {
          nativeToggleResizeObs = new ResizeObserver(scheduleReposition);
          nativeToggleResizeObs.observe(container);
          nativeToggleResizeObs.observe(anchorEl);
          if (anchorEl.parentElement && anchorEl.parentElement !== container) {
            nativeToggleResizeObs.observe(anchorEl.parentElement);
          }
          if (installedEl !== anchorEl) nativeToggleResizeObs.observe(installedEl);
        } catch {}
      }

      // Track scroll ancestors inside container so toggle stays aligned with the "Installed" row
      let cur = installedEl.parentElement;
      while (cur && cur !== doc.body) {
        if (typeof cur.addEventListener === 'function') {
          const target = cur;
          target.addEventListener('scroll', scheduleReposition, { passive: true });
          nativeToggleScrollCleanups.push(() => {
            try { target.removeEventListener('scroll', scheduleReposition); } catch {}
          });
        }
        if (cur === container) break;
        cur = cur.parentElement;
      }

      if (typeof win?.addEventListener === 'function') {
        win.addEventListener('resize', scheduleReposition);
        nativeToggleWinResizeCleanup = () => {
          try { win.removeEventListener('resize', scheduleReposition); } catch {}
        };
      }
    }
  }

  function detachNativeReplacement() {
    teardownNativeToggleAnchorListeners();
    teardownEnhancedLayoutListeners();
    clearNativeToggleSpacer();
    nativeLayoutBaseline = null;
    if (nativeHostContainerEl) {
      try {
        nativeHostContainerEl.removeAttribute('data-agy-custom-host');
        nativeHostContainerEl.removeAttribute('data-agy-custom-mode');
      } catch {}
    }
    if (enhancedRootEl) {
      enhancedRootEl.hidden = true;
      try { enhancedRootEl.remove(); } catch {}
    }
    if (nativeToggleRootEl) {
      resetNativeTogglePosition();
      nativeToggleRootEl.hidden = true;
      try { nativeToggleRootEl.remove(); } catch {}
    }
    nativeHostContainerEl = null;
    state.nativeAttached = false;
  }

  function ensureEnhancedRoot(container) {
    if (!enhancedRootEl) {
      enhancedRootEl = doc.createElement('div');
      enhancedRootEl.id = ENHANCED_ROOT_ID;
      enhancedRootEl.setAttribute('data-agy-theme', activeTheme);
      enhancedShadow = enhancedRootEl.attachShadow({ mode: 'open' });
      const styleEl = doc.createElement('style');
      styleEl.textContent = SHADOW_CSS;
      enhancedShadow.appendChild(styleEl);
      const mountBox = doc.createElement('div');
      mountBox.className = 'cc-page-shell';
      mountBox.setAttribute('data-role', 'enhanced-mount');
      enhancedShadow.appendChild(mountBox);
    }
    if (enhancedRootEl.parentElement !== container) {
      container.appendChild(enhancedRootEl);
    }

    if (!nativeToggleRootEl) {
      nativeToggleRootEl = doc.createElement('div');
      nativeToggleRootEl.id = NATIVE_TOGGLE_ROOT_ID;
      nativeToggleRootEl.setAttribute('data-agy-theme', activeTheme);
      nativeToggleShadow = nativeToggleRootEl.attachShadow({ mode: 'open' });
      const tStyle = doc.createElement('style');
      tStyle.textContent = NATIVE_TOGGLE_SHADOW_CSS;
      nativeToggleShadow.appendChild(tStyle);

      const wrap = doc.createElement('div');
      wrap.className = 'cc-native-switch-wrap';
      wrap.setAttribute('data-role', 'native-enhanced-switch-wrap');

      const switchBtn = doc.createElement('button');
      switchBtn.type = 'button';
      switchBtn.id = 'agy-custom-enter-enhanced-btn';
      switchBtn.className = 'cc-native-switch';
      switchBtn.setAttribute('role', 'switch');
      switchBtn.setAttribute('data-role', 'native-enhanced-switch');
      switchBtn.setAttribute('aria-checked', settings.viewMode === 'enhanced' ? 'true' : 'false');
      switchBtn.setAttribute('data-checked', settings.viewMode === 'enhanced' ? 'true' : 'false');
      const tipText = t('mode.enterEnhanced');
      switchBtn.setAttribute('aria-label', tipText);
      switchBtn.setAttribute('data-tooltip', tipText);

      const thumb = doc.createElement('span');
      thumb.className = 'cc-native-switch-thumb';
      thumb.setAttribute('aria-hidden', 'true');
      switchBtn.appendChild(thumb);

      const tooltip = doc.createElement('span');
      tooltip.className = 'cc-native-switch-tooltip';
      tooltip.setAttribute('role', 'tooltip');
      tooltip.setAttribute('data-role', 'enter-enhanced-label');
      tooltip.textContent = tipText;

      const onToggleEnhancedMode = (nextEnhanced) => {
        const wantEnhanced = Boolean(nextEnhanced);
        syncNativeToggleSwitchVisual(wantEnhanced);
        return setViewMode(wantEnhanced ? 'enhanced' : 'native');
      };

      switchBtn.addEventListener('click', (ev) => {
        ev?.stopPropagation?.();
        const currentlyOn = switchBtn.getAttribute?.('aria-checked') === 'true';
        void onToggleEnhancedMode(!currentlyOn);
      });

      wrap.appendChild(switchBtn);
      wrap.appendChild(tooltip);
      nativeToggleShadow.appendChild(wrap);
    }
    if (nativeToggleRootEl.parentElement !== container) {
      container.appendChild(nativeToggleRootEl);
    }
  }

  function ensureStandaloneOverlay() {
    if (!standaloneOverlayEl) {
      standaloneOverlayEl = doc.createElement('div');
      standaloneOverlayEl.id = STANDALONE_OVERLAY_ID;
      standaloneOverlayEl.setAttribute('data-agy-theme', activeTheme);
      standaloneOverlayEl.hidden = true;
      standaloneShadow = standaloneOverlayEl.attachShadow({ mode: 'open' });
      const styleEl = doc.createElement('style');
      styleEl.textContent = SHADOW_CSS;
      standaloneShadow.appendChild(styleEl);

      const backdrop = doc.createElement('div');
      backdrop.className = 'cc-overlay-backdrop';
      backdrop.setAttribute('data-role', 'standalone-backdrop');
      backdrop.addEventListener('click', (ev) => {
        if (!ev || ev.target === backdrop) {
          closeCenter();
        }
      });

      const dialog = doc.createElement('div');
      dialog.className = 'cc-overlay-dialog';
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('aria-modal', 'true');
      dialog.setAttribute('aria-label', t('title'));

      const mountBox = doc.createElement('div');
      mountBox.className = 'cc-page-shell';
      mountBox.setAttribute('data-role', 'standalone-mount');
      dialog.appendChild(mountBox);
      backdrop.appendChild(dialog);
      standaloneShadow.appendChild(backdrop);
    }
    if (doc.body && standaloneOverlayEl.parentElement !== doc.body) {
      doc.body.appendChild(standaloneOverlayEl);
    }
  }

  function syncNativeReplacement(opts = {}) {
    if (disposed) return false;
    if (settings.displayMode !== 'replace-native') {
      if (state.nativeAttached || nativeHostContainerEl) detachNativeReplacement();
      return false;
    }
    if (!isCustomizationsRouteActive(win, doc)) {
      if (state.nativeAttached) detachNativeReplacement();
      return false;
    }
    const container = findNativeCustomizationsContainer(doc);
    if (!container) {
      if (state.nativeAttached) detachNativeReplacement();
      return false;
    }

    const showEnhanced = settings.viewMode === 'enhanced';
    const nextMode = showEnhanced ? 'enhanced' : 'native';
    const prevHostAttr = container.getAttribute?.('data-agy-custom-host') || null;
    const prevMode = container.getAttribute?.('data-agy-custom-mode') || null;
    const alreadyAttached = (
      state.nativeAttached
      && nativeHostContainerEl === container
      && enhancedRootEl?.parentElement === container
      && nativeToggleRootEl?.parentElement === container
    );

    if (nativeHostContainerEl && nativeHostContainerEl !== container) {
      detachNativeReplacement();
    }
    nativeHostContainerEl = container;
    ensureEnhancedRoot(container);
    if (prevHostAttr !== '1') {
      container.setAttribute('data-agy-custom-host', '1');
    }
    if (prevMode !== nextMode) {
      container.setAttribute('data-agy-custom-mode', nextMode);
    }
    if (enhancedRootEl.hidden !== !showEnhanced) {
      enhancedRootEl.hidden = !showEnhanced;
    }
    if (nativeToggleRootEl.hidden !== showEnhanced) {
      nativeToggleRootEl.hidden = showEnhanced;
    }
    state.nativeAttached = true;

    syncNativeToggleSwitchVisual(showEnhanced);

    if (showEnhanced) {
      teardownNativeToggleAnchorListeners();
      const mountEl = enhancedShadow?.querySelector?.('[data-role="enhanced-mount"]');
      const mountEmpty = !mountEl || !mountEl.children || mountEl.children.length === 0;
      const enteringEnhanced = !alreadyAttached || prevMode !== 'enhanced';
      const needsRender = !opts?.skipRender && (enteringEnhanced || mountEmpty);
      if (needsRender) {
        renderCenterInto(enhancedShadow, '[data-role="enhanced-mount"]', 'replace-native');
      }
      applyEnhancedLayoutVars(container);
      ensureEnhancedLayoutListeners(container);
      if (!state.loaded || enteringEnhanced) {
        if (state.loading) {
          if (enteringEnhanced && !state.workspacePath) pendingRedetectOnLoad = true;
        } else {
          void fetchScan({ redetectWorkspace: true });
        }
      }
    } else {
      teardownEnhancedLayoutListeners();
      measureNativeLayoutBaseline(container);
      syncNativeToggleAnchor(container);
      if (prevMode !== 'native' && typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          if (!disposed && nativeHostContainerEl === container && nativeToggleRootEl && !nativeToggleRootEl.hidden) {
            syncNativeToggleAnchor(container);
          }
        });
      }
    }
    return true;
  }

  async function setViewMode(nextMode) {
    const clean = nextMode === 'native' ? 'native' : 'enhanced';
    settings.viewMode = clean;
    try { await ctx?.settings?.update?.({ viewMode: clean }); } catch {}
    try { await ctx?.events?.emit?.('customizations:display-mode-changed@1', { displayMode: settings.displayMode, viewMode: clean }); } catch {}
    syncNativeReplacement({ skipRender: true });
    renderAll();
    return { ok: true, viewMode: clean };
  }

  async function setDisplayMode(nextMode) {
    const clean = nextMode === 'standalone-page' ? 'standalone-page' : 'replace-native';
    settings.displayMode = clean;
    try { await ctx?.settings?.update?.({ displayMode: clean }); } catch {}
    try { await ctx?.events?.emit?.('customizations:display-mode-changed@1', { displayMode: clean, viewMode: settings.viewMode }); } catch {}
    if (clean === 'standalone-page') {
      detachNativeReplacement();
    } else {
      syncNativeReplacement({ skipRender: true });
    }
    renderAll();
    return { ok: true, displayMode: clean };
  }

  async function openCenter(opts = {}) {
    if (disposed) return { ok: false, error: 'DISPOSED' };
    if (popoverHandle && typeof popoverHandle.toggle === 'function') {
      try { popoverHandle.toggle(false); } catch {}
    }

    const explicitWorkspace = typeof opts?.workspacePath === 'string' && opts.workspacePath.trim()
      ? opts.workspacePath.trim()
      : '';
    const triggerCenterScan = (forceRedetect = false) => {
      if (explicitWorkspace && explicitWorkspace !== state.workspacePath) {
        if (state.loading) {
          pendingWorkspaceOnLoad = explicitWorkspace;
        } else {
          void fetchScan({ workspacePath: explicitWorkspace, forceRefresh: true });
        }
        return;
      }
      if (forceRedetect || !state.loaded || !state.workspacePath) {
        if (state.loading) {
          if (!state.workspacePath) pendingRedetectOnLoad = true;
        } else {
          void fetchScan({ redetectWorkspace: true });
        }
      }
    };

    const forceStandalone = opts?.standalone === true || settings.displayMode === 'standalone-page';
    if (!forceStandalone) {
      if (settings.viewMode !== 'enhanced') {
        settings.viewMode = 'enhanced';
        try { await ctx?.settings?.update?.({ viewMode: 'enhanced' }); } catch {}
      }
      if (syncNativeReplacement()) {
        state.standaloneOpen = false;
        if (standaloneOverlayEl) standaloneOverlayEl.hidden = true;
        triggerCenterScan(false);
        return { ok: true, mode: 'replace-native' };
      }

      // Attempt to navigate to native /customizations
      const trigger = findNativeCustomizationsNavTrigger(doc);
      if (trigger && typeof trigger.click === 'function') {
        try { trigger.click(); } catch {}
      } else if (typeof ctx?.hostDom?.navigatePath === 'function') {
        try { await ctx.hostDom.navigatePath('/customizations'); } catch {}
      }

      if (syncNativeReplacement()) {
        state.standaloneOpen = false;
        if (standaloneOverlayEl) standaloneOverlayEl.hidden = true;
        triggerCenterScan(false);
        return { ok: true, mode: 'replace-native' };
      }

      // Wait briefly for SPA router (React/TanStack) to settle location.pathname & DOM
      const waitMs = Number(opts?.navWaitMs) >= 0 ? Number(opts.navWaitMs) : 260;
      const deadline = Date.now() + waitMs;
      while (Date.now() < deadline && !disposed) {
        await new Promise((r) => setTimeout(r, 25));
        if (syncNativeReplacement()) {
          state.standaloneOpen = false;
          if (standaloneOverlayEl) standaloneOverlayEl.hidden = true;
          triggerCenterScan(false);
          return { ok: true, mode: 'replace-native' };
        }
      }
    }

    // Standalone full-page overlay (explicit mode or automatic fallback)
    const wasStandaloneOpen = state.standaloneOpen;
    ensureStandaloneOverlay();
    state.standaloneOpen = true;
    standaloneOverlayEl.hidden = false;
    renderCenterInto(standaloneShadow, '[data-role="standalone-mount"]', 'standalone-page');
    triggerCenterScan(!wasStandaloneOpen);
    return { ok: true, mode: forceStandalone ? 'standalone-page' : 'standalone-fallback' };
  }

  async function openNativeMarketplace() {
    if (disposed) return { ok: false, error: 'DISPOSED' };
    state.installModal = null;
    renderAll();

    if (state.standaloneOpen || settings.displayMode === 'standalone-page') {
      state.standaloneOpen = false;
      if (standaloneOverlayEl) standaloneOverlayEl.hidden = true;
    }

    if (!isCustomizationsRouteActive(win, doc) || !findNativeCustomizationsContainer(doc)) {
      const trigger = findNativeCustomizationsNavTrigger(doc);
      if (trigger && typeof trigger.click === 'function') {
        try { trigger.click(); } catch {}
      } else if (typeof ctx?.hostDom?.navigatePath === 'function') {
        try { await ctx.hostDom.navigatePath('/customizations'); } catch {}
      }
    }

    await setViewMode('native');

    const clickTab = () => {
      const container = nativeHostContainerEl || findNativeCustomizationsContainer(doc);
      const tab = findNativeMarketplaceTab(container, doc);
      if (!tab) return false;
      if (typeof tab.click === 'function') {
        tab.click();
        return true;
      }
      if (typeof tab.dispatchEvent === 'function' && typeof win?.MouseEvent === 'function') {
        tab.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
        return true;
      }
      return false;
    };

    let clicked = clickTab();
    if (!clicked) {
      const deadline = Date.now() + 400;
      while (Date.now() < deadline && !disposed) {
        await new Promise((r) => setTimeout(r, 30));
        if (clickTab()) {
          clicked = true;
          break;
        }
      }
    }

    if (clicked) {
      state.toast = { tone: 'info', text: t('toast.switchedToNativeMarket') };
      renderAll();
      return { ok: true, mode: 'native-marketplace' };
    }

    let deeplinkTriggered = false;
    const hostDomAny = /** @type {any} */ (ctx?.hostDom);
    if (typeof hostDomAny?.openExternal === 'function') {
      try {
        await hostDomAny.openExternal('antigravity://customizations/marketplaces');
        deeplinkTriggered = true;
      } catch {}
    } else if (typeof win?.open === 'function') {
      try {
        win.open('antigravity://customizations/marketplaces', '_self');
        deeplinkTriggered = true;
      } catch {}
    }
    state.toast = { tone: 'info', text: t('toast.nativeMarketFallback') };
    renderAll();
    return { ok: true, mode: deeplinkTriggered ? 'deeplink-fallback' : 'toast-fallback' };
  }

  function closeCenter() {
    state.standaloneOpen = false;
    state.installModal = null;
    state.viewerModal = null;
    state.mcpEditorModal = null;
    state.mcpDetailsModal = null;
    if (standaloneOverlayEl) {
      standaloneOverlayEl.hidden = true;
    }
    renderAll();
    return { ok: true };
  }

  function getActionHandlers() {
    const wsOpt = state.workspacePath ? { workspacePath: state.workspacePath } : {};
    return {
      onToggle(item, wantEnabled) {
        state.confirmUninstallId = null;
        const name = item.displayName || item.name;
        void runAction(item.id, t(wantEnabled ? 'toast.enablingItem' : 'toast.disablingItem', { name }), async () => {
          /** @type {any} */
          const res = await ctx.bridge.post('/toggle', {
            id: item.id,
            type: item.rawType,
            kind: item.kind,
            name: item.name,
            serverName: item.mcp?.serverName || item.name,
            pluginName: item.mcp?.pluginName || item.pluginName || undefined,
            mcpConfigPath: item.mcp?.configPath || undefined,
            scope: item.scope,
            enabled: Boolean(wantEnabled),
            ...wsOpt
          });
          if (res?.ok === false) throw new Error(res.error || res.code || 'Toggle failed');
          if (res?.payload || Array.isArray(res?.items)) {
            applyPayload(res.payload || res);
          } else {
            item.enabled = Boolean(wantEnabled);
          }
          state.toast = { tone: 'info', text: t(wantEnabled ? 'toast.enabledItem' : 'toast.disabledItem', { name }) };
        });
      },
      onMigrate(item, direction = 'to-workspace') {
        state.confirmUninstallId = null;
        const name = item.displayName || item.name;
        const label = direction === 'to-global' ? t('toast.targetGlobal') : t('toast.targetWorkspace');
        void runAction(item.id, t('toast.migratingItem', { name, target: label }), async () => {
          /** @type {any} */
          const res = await ctx.bridge.post('/migrate', {
            id: item.id,
            type: item.rawType,
            kind: item.kind,
            name: item.name,
            serverName: item.mcp?.serverName || item.name,
            pluginName: item.mcp?.pluginName || item.pluginName || undefined,
            mcpConfigPath: item.mcp?.configPath || undefined,
            direction,
            ...wsOpt
          });
          if (res?.ok === false) throw new Error(res.error || res.code || 'Migration failed');
          if (res?.payload || Array.isArray(res?.items)) {
            applyPayload(res.payload || res);
          } else if (direction === 'to-workspace') {
            item.promotedToWorkspace = true;
          }
          state.toast = { tone: 'info', text: t('toast.migratedItem', { name, target: label }) };
        });
      },
      onToggleWorkspaceOverride(item, wantDisabled) {
        state.confirmUninstallId = null;
        const name = item.displayName || item.name;
        void runAction(item.id, `${wantDisabled ? t('action.wsDisable') : t('action.wsEnable')} ${name}...`, async () => {
          /** @type {any} */
          const res = await ctx.bridge.post('/workspace-override', {
            id: item.id,
            type: item.rawType,
            kind: item.kind,
            name: item.name,
            serverName: item.mcp?.serverName || item.name,
            disabled: Boolean(wantDisabled),
            ...wsOpt
          });
          if (res?.ok === false) throw new Error(res.error || res.code || 'Workspace override failed');
          if (res?.payload || Array.isArray(res?.items)) {
            applyPayload(res.payload || res);
          } else {
            item.workspaceDisabled = Boolean(wantDisabled);
          }
          state.toast = {
            tone: 'info',
            text: wantDisabled ? t('toast.wsDisabled', { name }) : t('toast.wsRestored', { name })
          };
        });
      },
      onBatchToggle(targetItems, wantEnabled) {
        const list = (Array.isArray(targetItems) ? targetItems : []).filter((it) => it && it.canToggle);
        if (list.length === 0) return;
        const pendingAction = wantEnabled ? (activeLocale === 'en' ? 'Enabling' : '启用') : (activeLocale === 'en' ? 'Disabling' : '禁用');
        const doneAction = wantEnabled ? (activeLocale === 'en' ? 'Enabled' : '启用') : (activeLocale === 'en' ? 'Disabled' : '禁用');
        void runAction('__batch__', t('toast.batchToggling', { action: pendingAction, count: list.length }), async () => {
          /** @type {any} */
          const res = await ctx.bridge.post('/batch-toggle', {
            enabled: Boolean(wantEnabled),
            items: list.map((item) => ({
              id: item.id,
              type: item.rawType,
              kind: item.kind,
              name: item.name,
              serverName: item.mcp?.serverName || item.name,
              pluginName: item.mcp?.pluginName || item.pluginName || undefined,
              mcpConfigPath: item.mcp?.configPath || undefined,
              scope: item.scope
            })),
            ...wsOpt
          });
          if (res?.payload || Array.isArray(res?.items)) {
            applyPayload(res.payload || res);
          }
          state.selectedIds.clear();
          const succeeded = Number(res?.succeeded) || list.length;
          const failed = Number(res?.failed) || 0;
          state.toast = {
            tone: failed > 0 ? 'warn' : 'info',
            text: failed > 0
              ? t('toast.batchToggledPartial', { action: doneAction, succeeded, failed })
              : t('toast.batchToggled', { action: doneAction, succeeded })
          };
        });
      },
      onViewItem(item) {
        state.viewerModal = {
          item,
          loading: true,
          error: null,
          data: null
        };
        renderAll();
        if (typeof ctx?.bridge?.post !== 'function') {
          state.viewerModal = { item, loading: false, error: 'Bridge unavailable', data: null };
          renderAll();
          return;
        }
        void (async () => {
          try {
            /** @type {any} */
            const res = await ctx.bridge.post('/read-content', {
              id: item.id,
              sourcePath: item.sourcePath,
              ...wsOpt
            });
            if (disposed || !state.viewerModal || state.viewerModal.item?.id !== item.id) return;
            if (res?.ok === false) {
              state.viewerModal = { item, loading: false, error: res.error || res.code || 'Read failed', data: null };
            } else {
              state.viewerModal = { item, loading: false, error: null, data: res };
            }
            renderAll();
          } catch (err) {
            if (disposed || !state.viewerModal || state.viewerModal.item?.id !== item.id) return;
            state.viewerModal = { item, loading: false, error: err?.message || String(err), data: null };
            renderAll();
          }
        })();
      },
      onRevealItem(item) {
        if (typeof ctx?.bridge?.post !== 'function') return;
        void (async () => {
          try {
            /** @type {any} */
            const res = await ctx.bridge.post('/reveal', {
              id: item.id,
              sourcePath: item.sourcePath,
              ...wsOpt
            });
            if (res?.ok === false) {
              state.toast = { tone: 'error', text: res.error || res.code || 'Reveal failed' };
            } else {
              state.toast = { tone: 'info', text: t('toast.revealed', { name: item.displayName || item.name }) };
            }
            if (!disposed) renderAll();
          } catch (err) {
            state.toast = { tone: 'error', text: err?.message || String(err) };
            if (!disposed) renderAll();
          }
        })();
      },
      onGoToPlugin(pluginName, scope) {
        const targetName = String(pluginName || '').trim();
        if (!targetName) return;
        state.scopeFilter = scope === 'workspace' ? 'workspace' : 'all';
        state.typeFilter = 'plugins';
        state.statusFilter = 'all';
        state.searchQuery = targetName;
        state.selectedIds.clear();
        renderAll();
      },
      onOpenMcpEditor(item) {
        if (!item?.mcp) return;
        const makeModalFromConfig = (cfg, cachedTools = []) => {
          const clean = isPlainObject(cfg) ? JSON.parse(JSON.stringify(cfg)) : {};
          const transport = clean.command ? 'stdio' : ((clean.url || clean.serverUrl) ? 'http' : 'stdio');
          const urlKey = clean.serverUrl && !clean.url ? 'serverUrl' : 'url';
          const envPairs = isPlainObjLocal(clean.env)
            ? Object.entries(clean.env).map(([k, v]) => ({ key: String(k), value: String(v ?? '') }))
            : [];
          const headerPairs = isPlainObjLocal(clean.headers)
            ? Object.entries(clean.headers).map(([k, v]) => ({ key: String(k), value: String(v ?? '') }))
            : [];
          const toolsList = [];
          if (isPlainObjLocal(clean.tools)) {
            for (const [tName, tVal] of Object.entries(clean.tools)) {
              toolsList.push({
                name: tName,
                eager: isPlainObjLocal(tVal) ? tVal.eager === true : true,
                extra: isPlainObjLocal(tVal) ? { ...tVal } : {}
              });
            }
          } else if (Array.isArray(clean.tools)) {
            for (const entry of clean.tools) {
              if (typeof entry === 'string' && entry.trim()) {
                toolsList.push({ name: entry.trim(), eager: true, extra: {} });
              } else if (isPlainObjLocal(entry) && typeof entry.name === 'string' && entry.name.trim()) {
                toolsList.push({ name: entry.name.trim(), eager: entry.eager !== false, extra: { ...entry } });
              }
            }
          }
          const knownKeys = new Set(['command', 'args', 'cwd', 'env', 'url', 'serverUrl', 'headers', 'disabled', 'tools']);
          const extraFields = {};
          for (const [k, v] of Object.entries(clean)) {
            if (!knownKeys.has(k)) extraFields[k] = v;
          }
          return {
            item,
            tab: 'gui',
            loading: false,
            error: null,
            serverName: item.mcp.serverName || item.name,
            nextServerName: item.mcp.serverName || item.name,
            mcpConfigPath: item.mcp.configPath || '',
            pluginName: item.mcp.pluginName || item.pluginName || null,
            scope: item.scope,
            enabled: clean.disabled !== true,
            transport,
            urlKey,
            command: typeof clean.command === 'string' ? clean.command : '',
            argsText: Array.isArray(clean.args) ? clean.args.join('\n') : '',
            cwd: typeof clean.cwd === 'string' ? clean.cwd : '',
            url: typeof clean.url === 'string' ? clean.url : (typeof clean.serverUrl === 'string' ? clean.serverUrl : ''),
            envPairs,
            headerPairs,
            toolsList,
            newToolName: '',
            cachedTools: Array.isArray(cachedTools) ? cachedTools : [],
            extraFields,
            jsonText: JSON.stringify(clean, null, 2)
          };
        };
        const isPlainObjLocal = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
        state.mcpEditorModal = {
          item,
          tab: 'gui',
          loading: true,
          error: null,
          serverName: item.mcp.serverName || item.name,
          nextServerName: item.mcp.serverName || item.name,
          mcpConfigPath: item.mcp.configPath || '',
          pluginName: item.mcp.pluginName || item.pluginName || null,
          scope: item.scope,
          enabled: item.enabled !== false,
          transport: 'stdio',
          urlKey: 'url',
          command: '',
          argsText: '',
          cwd: '',
          url: '',
          envPairs: [],
          headerPairs: [],
          toolsList: [],
          newToolName: '',
          cachedTools: [],
          extraFields: {},
          jsonText: '{}'
        };
        renderAll();
        if (typeof ctx?.bridge?.post !== 'function') return;
        void (async () => {
          try {
            /** @type {any} */
            const res = await ctx.bridge.post('/mcp/read', {
              id: item.id,
              serverName: item.mcp.serverName || item.name,
              pluginName: item.mcp.pluginName || item.pluginName || undefined,
              mcpConfigPath: item.mcp.configPath || undefined,
              scope: item.scope,
              ...wsOpt
            });
            if (disposed || !state.mcpEditorModal || state.mcpEditorModal.item?.id !== item.id) return;
            if (res?.ok === false) {
              state.mcpEditorModal.loading = false;
              state.mcpEditorModal.error = res.error || res.code || 'Read failed';
            } else {
              state.mcpEditorModal = makeModalFromConfig(res.config, res.cachedTools);
            }
            renderAll();
          } catch (err) {
            if (disposed || !state.mcpEditorModal || state.mcpEditorModal.item?.id !== item.id) return;
            state.mcpEditorModal.loading = false;
            state.mcpEditorModal.error = err?.message || String(err);
            renderAll();
          }
        })();
      },
      onSaveMcpEditor(assembledConfig) {
        const modal = state.mcpEditorModal;
        if (!modal) return;
        const serverName = modal.serverName;
        const nextServerName = String(modal.nextServerName || serverName).trim() || serverName;
        const itemId = modal.item?.id || serverName;
        void runAction(itemId, t('toast.savingMcp', { name: nextServerName }), async () => {
          /** @type {any} */
          const res = await ctx.bridge.post('/mcp/save', {
            id: itemId,
            serverName,
            nextServerName,
            pluginName: modal.pluginName || undefined,
            mcpConfigPath: modal.mcpConfigPath || undefined,
            scope: modal.scope,
            config: assembledConfig,
            ...wsOpt
          });
          if (res?.ok === false) {
            if (state.mcpEditorModal) {
              state.mcpEditorModal.error = res.error || res.code || 'Save failed';
            }
            throw new Error(res.error || res.code || 'Save failed');
          }
          delete state.mcpErrorById[itemId];
          state.mcpEditorModal = null;
          if (res?.payload || Array.isArray(res?.items)) {
            applyPayload(res.payload || res);
          }
          state.toast = { tone: 'info', text: t('mcpEditor.saved', { name: nextServerName }) };
        });
      },
      onUninstall(item) {
        const name = item.displayName || item.name;
        if (state.confirmUninstallId !== item.id) {
          state.confirmUninstallId = item.id;
          state.toast = { tone: 'warn', text: t('toast.confirmUninstall', { name }) };
          renderAll();
          return;
        }
        state.confirmUninstallId = null;
        void runAction(item.id, t('toast.uninstallingItem', { name }), async () => {
          /** @type {any} */
          const res = await ctx.bridge.post('/uninstall', {
            id: item.id,
            type: item.rawType,
            kind: item.kind,
            name: item.name,
            scope: item.scope,
            ...wsOpt
          });
          if (res?.ok === false) throw new Error(res.error || res.code || 'Uninstall failed');
          if (res?.payload || Array.isArray(res?.items)) {
            applyPayload(res.payload || res);
          } else {
            state.items = state.items.filter((x) => x.id !== item.id);
          }
          state.toast = { tone: 'info', text: t('toast.uninstalledItem', { name }) };
        });
      },
      onSetMcpPolicy(item, policy) {
        const mode = policy === 'lazy' ? 'smart-lazy' : 'force-eager';
        const policyLabel = policy === 'lazy' ? t('mcp.policyLazyLabel') : t('mcp.policyEagerLabel');
        delete state.mcpErrorById[item.id];
        void runAction(item.id, t('toast.switchingMcpPolicy', { name: item.displayName || item.name, policy: policyLabel }), async () => {
          /** @type {any} */
          const res = await ctx.bridge.post('/mcp/policy', {
            id: item.id,
            mode,
            policy,
            serverName: item.mcp?.serverName || item.name,
            pluginName: item.mcp?.pluginName || item.pluginName || undefined,
            mcpConfigPath: item.mcp?.configPath || undefined,
            scope: item.scope,
            tokenBudget: settings.tokenBudget,
            ...wsOpt
          });
          if (res?.ok === false) {
            const msg = res.error || res.code || 'MCP policy failed';
            state.mcpErrorById[item.id] = msg;
            throw new Error(msg);
          }
          delete state.mcpErrorById[item.id];
          if (res?.payload || Array.isArray(res?.items)) {
            applyPayload(res.payload || res);
          } else if (item.mcp) {
            item.mcp.policy = policy === 'lazy' ? 'lazy' : 'eager';
            if (policy === 'lazy') {
              item.mcp.excludedTools = [];
              item.excluded = false;
            }
          }
          state.toast = {
            tone: 'info',
            text: t('toast.switchedMcpPolicy', { name: item.displayName || item.name, policy: policyLabel })
          };
        });
      },
      onRollbackMcp(item) {
        const name = item.displayName || item.name;
        void runAction(item.id, t('toast.rollingBackMcp', { name }), async () => {
          /** @type {any} */
          const res = await ctx.bridge.post('/mcp/rollback', {
            id: item.id,
            serverName: item.mcp?.serverName || item.name,
            pluginName: item.mcp?.pluginName || item.pluginName || undefined,
            mcpConfigPath: item.mcp?.configPath || undefined,
            scope: item.scope,
            ...wsOpt
          });
          if (res?.ok === false) throw new Error(res.error || res.code || 'Rollback failed');
          if (res?.payload || Array.isArray(res?.items)) {
            applyPayload(res.payload || res);
          }
          state.toast = { tone: 'info', text: t('toast.rolledBackMcp', { name }) };
        });
      },
      onOpenInstallModal() {
        state.installModal = {
          tab: 'local',
          spec: '',
          kind: state.typeFilter !== 'all' && ['skills', 'rules', 'plugins'].includes(state.typeFilter) ? state.typeFilter : 'auto',
          scope: state.scopeFilter === 'workspace' ? 'workspace' : 'global',
          copy: true
        };
        renderAll();
      },
      onOpenNativeMarketplace() {
        return openNativeMarketplace();
      },
      onInstallLocal() {
        const modal = state.installModal;
        if (!modal) return;
        const spec = String(modal.spec || '').trim();
        if (!spec) {
          state.toast = { tone: 'warn', text: t('toast.enterLocalPath') };
          renderAll();
          return;
        }
        const scope = modal.scope || 'global';
        const kind = modal.kind || 'auto';
        const copy = modal.copy !== false;
        state.installModal = null;
        void runAction('__install__', t('toast.importingSpec', { spec }), async () => {
          /** @type {any} */
          const res = await ctx.bridge.post('/install', {
            sourcePath: spec,
            kind,
            scope,
            mode: copy ? 'copy' : 'symlink',
            copy,
            ...wsOpt
          });
          if (res?.ok === false) throw new Error(res.error || res.code || 'Install failed');
          if (res?.payload || Array.isArray(res?.items)) {
            applyPayload(res.payload || res);
          }
          state.toast = {
            tone: 'info',
            text: t('toast.importedTo', { target: scope === 'workspace' ? t('modal.scopeWorkspace') : t('modal.scopeGlobal') })
          };
        });
      }
    };
  }

  function renderBudgetDashboard(handlers) {
    const hasBridge = typeof ctx?.bridge?.post === 'function';
    const card = doc.createElement('div');
    card.id = 'agy-custom-budget-card';
    card.className = 'cc-card';

    const mainBudget = state.budgets.customizations;
    const rulesBudget = state.budgets.rules;
    const pct = clampPct((mainBudget.used / Math.max(1, mainBudget.limit)) * 100);
    const tone = resolveBudgetTone(mainBudget);
    const excludedItems = state.items.filter((it) => it && it.excluded);
    const mcpItems = state.items.filter((it) => it && it.kind === 'mcp');
    const mcpExcludedCount = mcpItems.reduce((sum, it) => sum + (it.mcp?.excludedTools?.length || (it.excluded ? 1 : 0)), 0);
    const scopeCounts = getScopeCounts(state.items);

    const head = doc.createElement('div');
    head.className = 'cc-budget-head';

    const left = doc.createElement('div');
    left.className = 'cc-form-col';
    const titleRow = doc.createElement('div');
    titleRow.className = 'cc-title-line';
    const titleEl = doc.createElement('span');
    titleEl.className = 'cc-section-title';
    titleEl.textContent = t('budget.title');
    const statusChip = doc.createElement('span');
    statusChip.id = 'agy-custom-budget-status-chip';
    statusChip.className = 'cc-chip';
    statusChip.setAttribute('data-tone', tone === 'ok' ? 'accent' : tone);
    statusChip.textContent = tone === 'danger'
      ? t('budget.danger', { count: mainBudget.excludedCount || excludedItems.length })
      : (tone === 'warn' ? t('budget.warn') : t('budget.ok'));
    titleRow.appendChild(titleEl);
    titleRow.appendChild(statusChip);

    const descEl = doc.createElement('span');
    descEl.className = 'cc-section-desc';
    descEl.textContent = rulesBudget.used > 0
      ? t('budget.descWithRules', { limit: formatNumber(mainBudget.limit), rulesUsed: formatNumber(rulesBudget.used), rulesLimit: formatNumber(rulesBudget.limit) })
      : t('budget.desc', { limit: formatNumber(mainBudget.limit) });
    left.appendChild(titleRow);
    left.appendChild(descEl);

    const figure = doc.createElement('div');
    figure.id = 'agy-custom-budget-figure';
    figure.className = 'cc-budget-figure';
    figure.setAttribute('data-tone', tone);
    figure.textContent = `${formatNumber(mainBudget.used)} / ${formatNumber(mainBudget.limit)} Token (${pct}%)`;

    head.appendChild(left);
    head.appendChild(figure);
    card.appendChild(head);

    const track = doc.createElement('div');
    track.className = 'cc-progress-track';
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', '100');
    track.setAttribute('aria-valuenow', String(pct));
    track.setAttribute('aria-label', t('budget.title'));
    const fill = doc.createElement('div');
    fill.id = 'agy-custom-budget-fill';
    fill.className = 'cc-progress-fill';
    fill.setAttribute('data-tone', tone);
    if (mainBudget.used > 0) fill.setAttribute('data-nonzero', 'true');
    fill.style.setProperty('width', `${Math.min(100, pct)}%`);
    track.appendChild(fill);
    card.appendChild(track);

    const kpiRow = doc.createElement('div');
    kpiRow.className = 'cc-kpi-row';
    for (const k of [
      { label: t('kpi.global'), value: `${scopeCounts.global}` },
      { label: t('kpi.workspace'), value: `${scopeCounts.workspace}` },
      { label: t('kpi.mcp'), value: mcpExcludedCount > 0 ? t('kpi.mcpWithExcluded', { total: mcpItems.length, excluded: mcpExcludedCount }) : `${mcpItems.length}` },
      { label: t('kpi.rules'), value: t('kpi.tokensShort', { count: formatNumber(rulesBudget.used) }) }
    ]) {
      const cell = doc.createElement('div');
      cell.className = 'cc-kpi-cell';
      const l = doc.createElement('span');
      l.className = 'cc-kpi-label';
      l.textContent = k.label;
      const v = doc.createElement('span');
      v.className = 'cc-kpi-value';
      v.textContent = k.value;
      cell.appendChild(l);
      cell.appendChild(v);
      kpiRow.appendChild(cell);
    }
    card.appendChild(kpiRow);

    if (excludedItems.length > 0 || mainBudget.used >= mainBudget.warnThreshold) {
      const alertBox = doc.createElement('div');
      alertBox.id = 'agy-custom-exclusion-alert';
      alertBox.className = tone === 'danger' ? 'cc-alert cc-alert-danger' : 'cc-alert cc-alert-warn';

      const main = doc.createElement('div');
      main.className = 'cc-alert-main';
      main.appendChild(createIconEl(doc, ICONS.alertTriangle, 'cc-alert-icon'));

      const textCol = doc.createElement('div');
      textCol.className = 'cc-form-col';
      const aTitle = doc.createElement('span');
      aTitle.className = 'cc-section-title';
      aTitle.textContent = excludedItems.length > 0
        ? t('budget.alertExcludedTitle', { count: excludedItems.length, limit: formatNumber(mainBudget.limit) })
        : t('budget.alertWarnTitle');
      const aDesc = doc.createElement('span');
      aDesc.className = 'cc-section-desc cc-alert-desc-scroll';
      if (excludedItems.length > 0) {
        const names = excludedItems.map((it) => {
          const exTools = it.mcp?.excludedTools || [];
          return exTools.length > 0
            ? t('budget.alertExcludedTools', { name: it.displayName, tools: exTools.join(', ') })
            : it.displayName;
        }).join(activeLocale === 'en' ? '; ' : '；');
        aDesc.textContent = t('budget.alertAffected', { names });
      } else {
        aDesc.textContent = t('budget.alertWarnDesc');
      }
      textCol.appendChild(aTitle);
      textCol.appendChild(aDesc);
      main.appendChild(textCol);
      alertBox.appendChild(main);

      const fixableMcp = excludedItems.find((it) => it.kind === 'mcp' && it.mcp && it.mcp.policy !== 'lazy')
        || mcpItems.find((it) => it.mcp && it.mcp.policy !== 'lazy' && it.tokens > 0);
      if (fixableMcp) {
        const fixBtn = doc.createElement('button');
        fixBtn.type = 'button';
        fixBtn.className = 'cc-btn cc-btn-primary';
        fixBtn.setAttribute('data-custom-fix-lazy', fixableMcp.id);
        fixBtn.disabled = Boolean(state.busyId) || !hasBridge;
        fixBtn.appendChild(createIconEl(doc, ICONS.bolt));
        const lbl = doc.createElement('span');
        lbl.textContent = t('budget.alertFixLazy', { name: fixableMcp.name });
        fixBtn.appendChild(lbl);
        fixBtn.addEventListener('click', () => handlers.onSetMcpPolicy(fixableMcp, 'lazy'));
        alertBox.appendChild(fixBtn);
      }
      card.appendChild(alertBox);
    }

    return card;
  }

  function renderAssetCard(item, handlers, cardOpts = {}) {
    const hasBridge = typeof ctx?.bridge?.post === 'function';
    const isBusy = state.busyId === item.id;
    const budgetLimit = item.kind === 'rules' ? state.budgets.rules.limit : state.budgets.customizations.limit;

    const card = doc.createElement('article');
    card.className = 'cc-asset-card';
    card.setAttribute('data-custom-card-id', item.id);
    card.setAttribute('data-asset-kind', item.kind);
    card.setAttribute('data-asset-scope', item.scope);
    card.setAttribute('data-enabled', item.enabled ? 'true' : 'false');
    if (state.selectedIds.has(item.id)) card.setAttribute('data-selected', 'true');
    if (item.excluded) card.setAttribute('data-excluded', 'true');

    // Header
    const head = doc.createElement('div');
    head.className = 'cc-card-head';
    const titleRow = doc.createElement('div');
    titleRow.className = 'cc-card-title-row';
    const titleGroup = doc.createElement('div');
    titleGroup.className = 'cc-card-title-group';
    if (item.canToggle) {
      const selBox = doc.createElement('input');
      selBox.type = 'checkbox';
      selBox.className = 'cc-select-box';
      selBox.checked = state.selectedIds.has(item.id);
      selBox.setAttribute('data-custom-select', item.id);
      selBox.setAttribute('aria-label', item.displayName || item.name);
      selBox.addEventListener('change', () => {
        if (selBox.checked) state.selectedIds.add(item.id);
        else state.selectedIds.delete(item.id);
        renderAll();
      });
      titleGroup.appendChild(selBox);
    }
    const fullTitle = item.displayName || item.name || '';
    const nameEl = doc.createElement('span');
    nameEl.className = 'cc-card-title';
    nameEl.textContent = fullTitle;
    nameEl.setAttribute('title', fullTitle);
    const verText = item.kind === 'rules' || item.kind === 'mcp' || item.kind === 'hooks' || item.kind === 'agents'
      ? (item.version || '')
      : `v${item.version || '1.0.0'}`;
    titleGroup.appendChild(nameEl);
    if (verText) {
      const verEl = doc.createElement('span');
      verEl.className = 'cc-card-ver';
      verEl.textContent = verText;
      titleGroup.appendChild(verEl);
    }

    const badges = doc.createElement('div');
    badges.className = 'cc-card-badges';
    const kindChip = doc.createElement('span');
    kindChip.className = 'cc-chip';
    kindChip.setAttribute('data-tone', item.kind === 'mcp' ? 'accent' : 'muted');
    kindChip.textContent = t(`badge.kind.${item.kind}`) !== `badge.kind.${item.kind}`
      ? t(`badge.kind.${item.kind}`)
      : (ASSET_KIND_BADGES[item.kind] || t('badge.kind.asset'));
    const scopeChip = doc.createElement('span');
    scopeChip.className = 'cc-chip';
    scopeChip.setAttribute('data-tone', item.scope === 'workspace' ? 'accent' : 'muted');
    scopeChip.textContent = item.scope === 'workspace' ? t('badge.scope.workspace') : t('badge.scope.global');
    badges.appendChild(kindChip);
    badges.appendChild(scopeChip);

    if (item.kind === 'skills' && item.repo && !cardOpts.hideRepoBadge) {
      const rChip = doc.createElement('span');
      rChip.className = 'cc-chip cc-chip-repo';
      rChip.setAttribute('data-custom-skill-repo', item.repo);
      rChip.setAttribute('title', item.repo);
      rChip.appendChild(createIconEl(doc, ICONS.gitRepo));
      const rTxt = doc.createElement('span');
      rTxt.className = 'cc-chip-repo-text';
      rTxt.textContent = item.repo;
      rChip.appendChild(rTxt);
      badges.appendChild(rChip);
    }

    if (item.kind === 'skills' && item.pluginName) {
      const pChip = doc.createElement('span');
      pChip.className = 'cc-chip';
      pChip.setAttribute('data-tone', 'accent');
      pChip.setAttribute('data-custom-plugin-source', item.pluginName);
      pChip.textContent = t('badge.fromPlugin', { name: item.pluginDisplayName || item.pluginName });
      badges.appendChild(pChip);
    }

    if (item.brokenSymlink) {
      const bChip = doc.createElement('span');
      bChip.className = 'cc-chip';
      bChip.setAttribute('data-tone', 'danger');
      bChip.textContent = t('badge.brokenSymlink');
      badges.appendChild(bChip);
    } else if (item.isSymlink) {
      const sChip = doc.createElement('span');
      sChip.className = 'cc-chip';
      sChip.textContent = t('badge.symlink');
      badges.appendChild(sChip);
    }

    if (item.excluded) {
      const exChip = doc.createElement('span');
      exChip.className = 'cc-chip';
      exChip.setAttribute('data-tone', 'danger');
      exChip.textContent = item.mcp?.excludedTools?.length
        ? t('badge.excludedTools', { count: item.mcp.excludedTools.length })
        : t('badge.excludedOverBudget');
      badges.appendChild(exChip);
    } else if (!item.enabled) {
      const offChip = doc.createElement('span');
      offChip.className = 'cc-chip';
      offChip.textContent = t('badge.disabled');
      badges.appendChild(offChip);
    }
    if (item.workspaceDisabled) {
      const wsOffChip = doc.createElement('span');
      wsOffChip.className = 'cc-chip';
      wsOffChip.setAttribute('data-tone', 'warn');
      wsOffChip.textContent = t('badge.wsDisabled');
      badges.appendChild(wsOffChip);
    }

    titleRow.appendChild(titleGroup);
    titleRow.appendChild(badges);
    head.appendChild(titleRow);

    if (item.description) {
      const desc = doc.createElement('div');
      desc.className = 'cc-card-desc';
      desc.textContent = item.description;
      head.appendChild(desc);
    }
    if (item.sourcePath) {
      const p = doc.createElement('div');
      p.className = 'cc-card-path';
      p.setAttribute('title', item.sourcePath);
      p.textContent = item.sourcePath;
      head.appendChild(p);
    }
    card.appendChild(head);

    if (item.kind === 'skills' && item.pluginName) {
      const pluginLabel = item.pluginDisplayName || item.pluginName;
      const note = doc.createElement('div');
      note.className = 'cc-plugin-origin-note';
      note.setAttribute('data-custom-plugin-hint', item.id);
      const noteText = doc.createElement('span');
      noteText.className = 'cc-plugin-origin-text';
      noteText.textContent = t('skill.pluginManagedHint', { name: pluginLabel });
      note.appendChild(noteText);
      const gotoBtn = doc.createElement('button');
      gotoBtn.type = 'button';
      gotoBtn.className = 'cc-btn cc-btn-compact';
      gotoBtn.setAttribute('data-custom-goto-plugin', item.pluginName);
      gotoBtn.textContent = t('action.goToPlugin');
      gotoBtn.addEventListener('click', () => handlers.onGoToPlugin?.(item.pluginName, item.scope));
      note.appendChild(gotoBtn);
      card.appendChild(note);
    }

    // Token Bar (agents & hooks do not consume the 20K conversation context budget)
    if (item.kind !== 'agents' && item.kind !== 'hooks') {
      const tokenBox = doc.createElement('div');
      tokenBox.className = 'cc-token-box';
      const meta = doc.createElement('div');
      meta.className = 'cc-bar-meta';
      const tLabel = doc.createElement('span');
      tLabel.textContent = item.kind === 'rules' ? t('card.rulesUsage') : t('card.contextUsage');
      const tVal = doc.createElement('span');
      tVal.className = 'cc-token-val';
      const sharePct = item.tokenShare || clampPct((item.tokens / Math.max(1, budgetLimit)) * 100);
      tVal.textContent = `${formatNumber(item.tokens)} Token · ${sharePct}%`;
      meta.appendChild(tLabel);
      meta.appendChild(tVal);
      const track = doc.createElement('div');
      track.className = 'cc-progress-track';
      track.setAttribute('role', 'progressbar');
      track.setAttribute('aria-valuemin', '0');
      track.setAttribute('aria-valuemax', '100');
      track.setAttribute('aria-valuenow', String(sharePct));
      track.setAttribute('aria-label', item.displayName || item.name || t('card.contextUsage'));
      const fill = doc.createElement('div');
      fill.className = 'cc-progress-fill';
      fill.setAttribute('data-tone', item.excluded ? 'danger' : (sharePct >= 15 ? 'warn' : 'ok'));
      if (item.tokens > 0) fill.setAttribute('data-nonzero', 'true');
      fill.style.setProperty('width', `${Math.min(100, sharePct)}%`);
      track.appendChild(fill);
      tokenBox.appendChild(meta);
      tokenBox.appendChild(track);
      card.appendChild(tokenBox);
    }

    // MCP Strategy Section
    if (item.kind === 'mcp' && item.mcp) {
      const mcpBox = doc.createElement('div');
      mcpBox.className = 'cc-mcp-box';
      mcpBox.setAttribute('data-mcp-policy', item.mcp.policy);

      const mcpTop = doc.createElement('div');
      mcpTop.className = 'cc-mcp-top';
      const mcpInfo = doc.createElement('div');
      mcpInfo.className = 'cc-form-col';
      const mcpTitle = doc.createElement('span');
      mcpTitle.className = 'cc-mcp-title';
      const totalTools = item.mcp.totalTools || item.mcp.tools.length;
      mcpTitle.textContent = item.mcp.excludedTools.length > 0
        ? t('mcp.policyTitleExcluded', { count: totalTools, excluded: item.mcp.excludedTools.length })
        : t('mcp.policyTitle', { count: totalTools });
      const mcpHint = doc.createElement('span');
      mcpHint.className = 'cc-mcp-hint';
      mcpHint.textContent = item.mcp.policy === 'lazy'
        ? t('mcp.policyLazyHint')
        : t('mcp.policyEagerHint');
      mcpInfo.appendChild(mcpTitle);
      mcpInfo.appendChild(mcpHint);

      const seg = doc.createElement('div');
      seg.className = 'cc-segmented';
      seg.setAttribute('role', 'group');

      const lazyBtn = doc.createElement('button');
      lazyBtn.type = 'button';
      lazyBtn.className = item.mcp.policy === 'lazy' ? 'cc-seg-btn active' : 'cc-seg-btn';
      lazyBtn.setAttribute('data-custom-mcp-policy', `${item.id}:lazy`);
      lazyBtn.setAttribute('data-active', item.mcp.policy === 'lazy' ? 'true' : 'false');
      lazyBtn.disabled = isBusy || !hasBridge;
      lazyBtn.textContent = t('mcp.policyLazyLabel');
      lazyBtn.addEventListener('click', () => {
        if (item.mcp.policy !== 'lazy') handlers.onSetMcpPolicy(item, 'lazy');
      });

      const eagerBtn = doc.createElement('button');
      eagerBtn.type = 'button';
      eagerBtn.className = item.mcp.policy === 'eager' ? 'cc-seg-btn active' : 'cc-seg-btn';
      eagerBtn.setAttribute('data-custom-mcp-policy', `${item.id}:eager`);
      eagerBtn.setAttribute('data-active', item.mcp.policy === 'eager' ? 'true' : 'false');
      eagerBtn.disabled = isBusy || !hasBridge;
      eagerBtn.textContent = t('mcp.policyEagerLabel');
      eagerBtn.addEventListener('click', () => {
        if (item.mcp.policy !== 'eager') handlers.onSetMcpPolicy(item, 'eager');
      });

      seg.appendChild(lazyBtn);
      seg.appendChild(eagerBtn);
      mcpTop.appendChild(mcpInfo);
      mcpTop.appendChild(seg);
      mcpBox.appendChild(mcpTop);

      if (item.mcp.tools.length > 0) {
        const expBtn = doc.createElement('button');
        expBtn.type = 'button';
        expBtn.className = 'cc-mcp-expand-btn';
        expBtn.setAttribute('data-custom-mcp-expand', item.id);
        expBtn.setAttribute('data-custom-mcp-details', item.id);
        const expLbl = doc.createElement('span');
        expLbl.textContent = t('mcp.expandTools', { count: item.mcp.tools.length });
        expBtn.appendChild(expLbl);
        expBtn.appendChild(createIconEl(doc, ICONS.eye));
        expBtn.addEventListener('click', () => {
          state.mcpDetailsModal = {
            itemId: item.id,
            query: '',
            filter: item.mcp.excludedTools.length > 0 ? 'excluded' : 'all'
          };
          renderAll();
        });
        mcpBox.appendChild(expBtn);

        if (item.mcp.excludedTools.length > 0) {
          const list = doc.createElement('div');
          list.className = 'cc-mcp-tools-list';
          const excludedList = item.mcp.tools.filter((x) => x.excluded);
          const MAX_CARD_PREVIEW = 6;
          for (const tool of excludedList.slice(0, MAX_CARD_PREVIEW)) {
            const chip = doc.createElement('span');
            chip.className = 'cc-chip cc-mcp-tool-chip';
            chip.setAttribute('data-tone', 'danger');
            chip.setAttribute('title', tool.name);
            chip.textContent = `${tool.name} · ${formatNumber(tool.tokens)}t`;
            list.appendChild(chip);
          }
          if (excludedList.length > MAX_CARD_PREVIEW) {
            const moreBtn = doc.createElement('button');
            moreBtn.type = 'button';
            moreBtn.className = 'cc-chip';
            moreBtn.setAttribute('data-tone', 'accent');
            moreBtn.setAttribute('data-custom-mcp-more', item.id);
            moreBtn.style.cursor = 'pointer';
            moreBtn.textContent = `${t('mcp.moreToolsCount', { count: excludedList.length - MAX_CARD_PREVIEW })} · ${t('mcp.viewDetails')}`;
            moreBtn.addEventListener('click', () => {
              state.mcpDetailsModal = { itemId: item.id, query: '', filter: 'excluded' };
              renderAll();
            });
            list.appendChild(moreBtn);
          }
          mcpBox.appendChild(list);
        }
      }

      if (state.mcpErrorById[item.id]) {
        const errBox = doc.createElement('div');
        errBox.className = 'cc-inline-error';
        errBox.setAttribute('role', 'alert');
        errBox.setAttribute('data-custom-mcp-error', item.id);
        errBox.textContent = state.mcpErrorById[item.id];
        mcpBox.appendChild(errBox);
      }

      card.appendChild(mcpBox);
    }

    if (item.kind === 'agents' && item.agent && item.agent.tools.length > 0) {
      const agentToolsWrap = doc.createElement('div');
      agentToolsWrap.className = 'cc-mcp-tools-list';
      const maxPreview = 4;
      for (const toolName of item.agent.tools.slice(0, maxPreview)) {
        const chip = doc.createElement('span');
        chip.className = 'cc-chip cc-mcp-tool-chip';
        chip.textContent = toolName;
        agentToolsWrap.appendChild(chip);
      }
      if (item.agent.tools.length > maxPreview) {
        const moreChip = doc.createElement('span');
        moreChip.className = 'cc-chip';
        moreChip.textContent = `+${item.agent.tools.length - maxPreview}`;
        agentToolsWrap.appendChild(moreChip);
      }
      card.appendChild(agentToolsWrap);
    }

    // Footer
    const foot = doc.createElement('div');
    foot.className = 'cc-card-foot';
    const leftBtns = doc.createElement('div');
    leftBtns.className = 'cc-foot-actions';

    if (item.canView && item.sourcePath) {
      const viewBtn = doc.createElement('button');
      viewBtn.type = 'button';
      viewBtn.className = 'cc-btn cc-btn-compact';
      viewBtn.setAttribute('data-custom-view', item.id);
      viewBtn.disabled = !hasBridge;
      viewBtn.appendChild(createIconEl(doc, ICONS.eye));
      const vLbl = doc.createElement('span');
      vLbl.textContent = t('action.view');
      viewBtn.appendChild(vLbl);
      viewBtn.addEventListener('click', () => handlers.onViewItem(item));
      leftBtns.appendChild(viewBtn);
    }

    if (item.canReveal && item.sourcePath) {
      const revBtn = doc.createElement('button');
      revBtn.type = 'button';
      revBtn.className = 'cc-btn cc-btn-compact';
      revBtn.setAttribute('data-custom-reveal', item.id);
      revBtn.disabled = !hasBridge;
      revBtn.appendChild(createIconEl(doc, ICONS.folderOpen));
      const rvLbl = doc.createElement('span');
      rvLbl.textContent = t('action.reveal');
      revBtn.appendChild(rvLbl);
      revBtn.addEventListener('click', () => handlers.onRevealItem(item));
      leftBtns.appendChild(revBtn);
    }

    if (item.kind === 'mcp' && item.canEdit && item.mcp) {
      const editBtn = doc.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'cc-btn cc-btn-compact';
      editBtn.setAttribute('data-custom-mcp-edit', item.id);
      editBtn.disabled = isBusy || !hasBridge;
      editBtn.appendChild(createIconEl(doc, ICONS.edit));
      const eLbl = doc.createElement('span');
      eLbl.textContent = t('action.edit');
      editBtn.appendChild(eLbl);
      editBtn.addEventListener('click', () => handlers.onOpenMcpEditor(item));
      leftBtns.appendChild(editBtn);
    }

    if (item.scope === 'global' && item.canWorkspaceOverride && state.workspacePath) {
      const ovBtn = doc.createElement('button');
      ovBtn.type = 'button';
      ovBtn.className = item.workspaceDisabled ? 'cc-btn cc-btn-compact cc-btn-primary' : 'cc-btn cc-btn-compact';
      ovBtn.setAttribute('data-custom-ws-override', item.id);
      ovBtn.disabled = isBusy || !hasBridge;
      ovBtn.appendChild(createIconEl(doc, ICONS.ban));
      const oLbl = doc.createElement('span');
      oLbl.textContent = item.workspaceDisabled ? t('action.wsEnable') : t('action.wsDisable');
      ovBtn.appendChild(oLbl);
      ovBtn.addEventListener('click', () => handlers.onToggleWorkspaceOverride(item, !item.workspaceDisabled));
      leftBtns.appendChild(ovBtn);
    }

    if (item.scope === 'global' && item.canPromote) {
      const noWs = !state.workspacePath;
      const tipText = noWs
        ? t('card.promoteNoWorkspace')
        : (item.promotedToWorkspace ? t('card.promoteSynced') : t('card.promoteCopyHint'));
      const btnDisabled = isBusy || !hasBridge || noWs || item.promotedToWorkspace;
      const wrap = doc.createElement('span');
      wrap.className = 'cc-btn-tooltip-wrap';
      wrap.setAttribute('data-disabled', btnDisabled ? 'true' : 'false');
      wrap.setAttribute('title', tipText);
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'cc-btn cc-btn-compact';
      btn.setAttribute('data-custom-promote', item.id);
      btn.disabled = btnDisabled;
      btn.setAttribute('title', tipText);
      btn.appendChild(createIconEl(doc, ICONS.folderSync));
      const lbl = doc.createElement('span');
      lbl.textContent = item.promotedToWorkspace ? t('action.promoted') : t('action.promote');
      btn.appendChild(lbl);
      btn.addEventListener('click', () => handlers.onMigrate(item, 'to-workspace'));
      wrap.appendChild(btn);
      const tip = doc.createElement('span');
      tip.className = 'cc-btn-tooltip';
      tip.setAttribute('role', 'tooltip');
      tip.setAttribute('data-custom-promote-tooltip', item.id);
      tip.textContent = tipText;
      wrap.appendChild(tip);
      leftBtns.appendChild(wrap);
    }

    if (item.scope === 'workspace' && item.canMigrateToGlobal) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'cc-btn cc-btn-compact';
      btn.setAttribute('data-custom-to-global', item.id);
      btn.disabled = isBusy || !hasBridge;
      btn.appendChild(createIconEl(doc, ICONS.globe));
      const lbl = doc.createElement('span');
      lbl.textContent = t('action.toGlobal');
      btn.appendChild(lbl);
      btn.addEventListener('click', () => handlers.onMigrate(item, 'to-global'));
      leftBtns.appendChild(btn);
    }

    if (item.kind === 'mcp' && item.mcp && item.mcp.backupCount > 0) {
      const rbBtn = doc.createElement('button');
      rbBtn.type = 'button';
      rbBtn.className = 'cc-btn cc-btn-compact';
      rbBtn.setAttribute('data-custom-mcp-rollback', item.id);
      rbBtn.disabled = isBusy || !hasBridge;
      rbBtn.appendChild(createIconEl(doc, ICONS.rotateCcw));
      const rbLbl = doc.createElement('span');
      rbLbl.textContent = `${t('action.rollback')} (${item.mcp.backupCount})`;
      rbBtn.appendChild(rbLbl);
      rbBtn.addEventListener('click', () => handlers.onRollbackMcp(item));
      leftBtns.appendChild(rbBtn);
    }

    if (item.canUninstall) {
      const confirming = state.confirmUninstallId === item.id;
      const unBtn = doc.createElement('button');
      unBtn.type = 'button';
      unBtn.className = confirming ? 'cc-btn cc-btn-compact cc-btn-danger' : 'cc-btn cc-btn-compact';
      unBtn.setAttribute('data-custom-uninstall', item.id);
      unBtn.disabled = isBusy || !hasBridge;
      if (!confirming) unBtn.appendChild(createIconEl(doc, ICONS.trash));
      const uLbl = doc.createElement('span');
      uLbl.textContent = confirming ? t('action.confirmUninstall') : t('action.uninstall');
      unBtn.appendChild(uLbl);
      unBtn.addEventListener('click', () => handlers.onUninstall(item));
      leftBtns.appendChild(unBtn);
    }

    const rightControls = doc.createElement('div');
    rightControls.className = 'cc-foot-right';
    if (isBusy) {
      const sp = doc.createElement('span');
      sp.className = 'cc-spinner';
      rightControls.appendChild(sp);
    }
    const toggleLabel = doc.createElement('label');
    toggleLabel.className = 'cc-toggle';
    if (item.kind === 'skills' && item.pluginName) {
      toggleLabel.setAttribute('title', t('skill.pluginManagedHint', { name: item.pluginDisplayName || item.pluginName }));
    }
    const toggleInput = doc.createElement('input');
    toggleInput.type = 'checkbox';
    toggleInput.checked = Boolean(item.enabled);
    toggleInput.disabled = isBusy || !hasBridge || !item.canToggle;
    toggleInput.setAttribute('data-custom-toggle', item.id);
    toggleInput.setAttribute('aria-label', t('card.toggleAria', { name: item.displayName || item.name }));
    toggleInput.addEventListener('change', () => handlers.onToggle(item, Boolean(toggleInput.checked)));
    toggleLabel.appendChild(toggleInput);
    rightControls.appendChild(toggleLabel);

    foot.appendChild(leftBtns);
    foot.appendChild(rightControls);
    card.appendChild(foot);

    return card;
  }

  function renderInstallModal(rootShadow, handlers) {
    if (!rootShadow) return;
    const existingBackdrop = rootShadow.querySelector?.('#agy-custom-install-modal-backdrop') || null;
    const modal = state.installModal;
    if (!modal) {
      if (existingBackdrop?.remove) existingBackdrop.remove();
      restoreModalTriggerIfIdle(rootShadow);
      return;
    }

    captureModalTrigger(rootShadow);
    const activeEl = rootShadow.activeElement || null;
    const activeId = activeEl?.id || '';
    const activeSelStart = typeof activeEl?.selectionStart === 'number' ? activeEl.selectionStart : null;
    const activeSelEnd = typeof activeEl?.selectionEnd === 'number' ? activeEl.selectionEnd : null;

    const hasBridge = typeof ctx?.bridge?.post === 'function';
    let backdrop = existingBackdrop;
    let dialog = existingBackdrop?.querySelector?.('#agy-custom-install-modal') || null;
    const isNewModal = !backdrop || !dialog;

    if (isNewModal) {
      if (existingBackdrop?.remove) existingBackdrop.remove();
      backdrop = doc.createElement('div');
      backdrop.id = 'agy-custom-install-modal-backdrop';
      backdrop.className = 'cc-modal-backdrop';
      backdrop.addEventListener('click', (ev) => {
        if (!ev || ev.target === backdrop) {
          state.installModal = null;
          renderAll();
        }
      });

      dialog = doc.createElement('div');
      dialog.id = 'agy-custom-install-modal';
      dialog.className = 'cc-modal-dialog';
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('aria-modal', 'true');
      dialog.setAttribute('aria-labelledby', 'agy-custom-install-title');
      backdrop.appendChild(dialog);
      rootShadow.appendChild(backdrop);
    } else {
      clearNode(dialog);
    }

    const header = doc.createElement('div');
    header.className = 'cc-modal-header';
    const hLeft = doc.createElement('div');
    const hTitle = doc.createElement('h3');
    hTitle.id = 'agy-custom-install-title';
    hTitle.className = 'cc-modal-title';
    hTitle.textContent = t('modal.title');
    const hDesc = doc.createElement('p');
    hDesc.className = 'cc-modal-desc';
    hDesc.textContent = t('modal.desc');
    hLeft.appendChild(hTitle);
    hLeft.appendChild(hDesc);
    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.id = 'agy-custom-install-close';
    closeBtn.className = 'cc-icon-btn';
    closeBtn.setAttribute('aria-label', t('mode.close'));
    closeBtn.appendChild(createIconEl(doc, ICONS.close));
    closeBtn.addEventListener('click', () => {
      state.installModal = null;
      renderAll();
    });
    header.appendChild(hLeft);
    header.appendChild(closeBtn);
    dialog.appendChild(header);

    const body = doc.createElement('div');
    body.className = 'cc-modal-body';

    const topCtrl = doc.createElement('div');
    topCtrl.className = 'cc-modal-controls';

    const tabSeg = doc.createElement('div');
    tabSeg.className = 'cc-segmented';
    for (const tabOpt of [
      { id: 'local', label: t('modal.tabLocal') },
      { id: 'market', label: t('modal.tabMarket') }
    ]) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      const active = modal.tab === tabOpt.id;
      btn.className = active ? 'cc-seg-btn active' : 'cc-seg-btn';
      btn.setAttribute('data-install-tab', tabOpt.id);
      btn.setAttribute('data-active', active ? 'true' : 'false');
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.textContent = tabOpt.label;
      btn.addEventListener('click', () => {
        if (tabOpt.id === 'market') {
          void handlers.onOpenNativeMarketplace();
          return;
        }
        modal.tab = tabOpt.id;
        renderAll();
      });
      tabSeg.appendChild(btn);
    }

    const scopeSeg = doc.createElement('div');
    scopeSeg.className = 'cc-segmented';
    for (const sOpt of [
      { id: 'global', label: t('modal.scopeGlobal') },
      { id: 'workspace', label: t('modal.scopeWorkspace') }
    ]) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      const active = modal.scope === sOpt.id;
      btn.className = active ? 'cc-seg-btn active' : 'cc-seg-btn';
      btn.setAttribute('data-install-scope', sOpt.id);
      btn.setAttribute('data-active', active ? 'true' : 'false');
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.textContent = sOpt.label;
      btn.addEventListener('click', () => {
        modal.scope = sOpt.id;
        renderAll();
      });
      scopeSeg.appendChild(btn);
    }

    topCtrl.appendChild(tabSeg);
    topCtrl.appendChild(scopeSeg);
    body.appendChild(topCtrl);

    if (modal.tab === 'local') {
      const card = doc.createElement('div');
      card.className = 'cc-card';

      const specCol = doc.createElement('div');
      specCol.className = 'cc-form-col';
      const specLbl = doc.createElement('label');
      specLbl.className = 'cc-field-label';
      specLbl.htmlFor = 'agy-custom-install-spec';
      specLbl.textContent = t('modal.localPathLabel');
      const specInput = doc.createElement('input');
      specInput.type = 'text';
      specInput.id = 'agy-custom-install-spec';
      specInput.className = 'cc-input';
      specInput.placeholder = t('modal.localPathPlaceholder');
      specInput.value = modal.spec || '';
      specInput.addEventListener('input', () => { modal.spec = String(specInput.value || ''); });
      specInput.addEventListener('keydown', (ev) => {
        if (ev?.key === 'Enter') handlers.onInstallLocal();
      });
      specCol.appendChild(specLbl);
      specCol.appendChild(specInput);
      card.appendChild(specCol);

      const kindRow = doc.createElement('div');
      kindRow.className = 'cc-form-row';
      const kLbl = doc.createElement('label');
      kLbl.className = 'cc-field-label';
      kLbl.htmlFor = 'agy-custom-install-kind';
      kLbl.textContent = t('modal.assetKind');
      const kSel = doc.createElement('select');
      kSel.id = 'agy-custom-install-kind';
      kSel.className = 'cc-input';
      kSel.style.width = '180px';
      for (const opt of [
        { value: 'auto', label: t('modal.kindAuto') },
        { value: 'skills', label: t('modal.kindSkills') },
        { value: 'rules', label: t('modal.kindRules') },
        { value: 'plugins', label: t('modal.kindPlugins') }
      ]) {
        const o = doc.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        kSel.appendChild(o);
      }
      kSel.value = modal.kind || 'auto';
      kSel.addEventListener('change', () => { modal.kind = String(kSel.value || 'auto'); });
      kindRow.appendChild(kLbl);
      kindRow.appendChild(kSel);
      card.appendChild(kindRow);

      const modeRow = doc.createElement('div');
      modeRow.className = 'cc-form-row';
      const mLbl = doc.createElement('span');
      mLbl.className = 'cc-field-label';
      mLbl.textContent = modal.copy !== false ? t('modal.importCopyLabel') : t('modal.importSymlinkLabel');
      const copyBtn = doc.createElement('button');
      copyBtn.type = 'button';
      copyBtn.id = 'agy-custom-install-copy-btn';
      copyBtn.className = 'cc-btn';
      copyBtn.textContent = modal.copy !== false ? t('modal.importCopyBtn') : t('modal.importSymlinkBtn');
      copyBtn.addEventListener('click', () => {
        modal.copy = modal.copy === false;
        renderAll();
      });
      modeRow.appendChild(mLbl);
      modeRow.appendChild(copyBtn);
      card.appendChild(modeRow);

      body.appendChild(card);
    }

    dialog.appendChild(body);

    const footer = doc.createElement('div');
    footer.className = 'cc-modal-footer';
    const targetMeta = doc.createElement('span');
    targetMeta.className = 'cc-section-desc';
    targetMeta.textContent = modal.scope === 'workspace'
      ? t('modal.targetWorkspace', { name: state.workspaceName || t('modal.defaultWorkspaceName') })
      : t('modal.targetGlobal');
    const fRight = doc.createElement('div');
    fRight.className = 'cc-foot-actions';
    const cancelBtn = doc.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.id = 'agy-custom-install-cancel';
    cancelBtn.className = 'cc-btn';
    cancelBtn.textContent = t('modal.cancel');
    cancelBtn.addEventListener('click', () => {
      state.installModal = null;
      renderAll();
    });
    fRight.appendChild(cancelBtn);

    if (modal.tab === 'local') {
      const submitBtn = doc.createElement('button');
      submitBtn.type = 'button';
      submitBtn.id = 'agy-custom-install-submit';
      submitBtn.className = 'cc-btn cc-btn-primary';
      submitBtn.disabled = Boolean(state.busyId) || !hasBridge;
      submitBtn.textContent = t('modal.confirmImport');
      submitBtn.addEventListener('click', () => handlers.onInstallLocal());
      fRight.appendChild(submitBtn);
    }
    footer.appendChild(targetMeta);
    footer.appendChild(fRight);
    dialog.appendChild(footer);

    if (activeId === 'agy-custom-install-spec') {
      const nextInput = dialog.querySelector?.(`#${activeId}`);
      if (nextInput && typeof nextInput.focus === 'function') {
        try {
          nextInput.focus();
          if (activeSelStart !== null && typeof nextInput.setSelectionRange === 'function') {
            nextInput.setSelectionRange(activeSelStart, activeSelEnd ?? activeSelStart);
          }
        } catch {}
      }
    } else if (isNewModal) {
      const firstFocus = dialog.querySelector?.('#agy-custom-install-spec') || closeBtn;
      if (firstFocus && typeof firstFocus.focus === 'function') {
        try { firstFocus.focus(); } catch {}
      }
    }
  }

  function renderViewerModal(rootShadow, handlers) {
    if (!rootShadow) return;
    const existingBackdrop = rootShadow.querySelector?.('#agy-custom-viewer-modal-backdrop') || null;
    const modal = state.viewerModal;
    if (!modal) {
      if (existingBackdrop?.remove) existingBackdrop.remove();
      restoreModalTriggerIfIdle(rootShadow);
      return;
    }

    captureModalTrigger(rootShadow);
    let backdrop = existingBackdrop;
    let dialog = existingBackdrop?.querySelector?.('#agy-custom-viewer-modal') || null;
    const isNewModal = !backdrop || !dialog;
    const activeEl = rootShadow.activeElement || null;
    const hadFocusInside = Boolean(!isNewModal && activeEl && dialog.contains?.(activeEl));
    if (isNewModal) {
      if (existingBackdrop?.remove) existingBackdrop.remove();
      backdrop = doc.createElement('div');
      backdrop.id = 'agy-custom-viewer-modal-backdrop';
      backdrop.className = 'cc-modal-backdrop';
      backdrop.addEventListener('click', (ev) => {
        if (!ev || ev.target === backdrop) {
          state.viewerModal = null;
          renderAll();
        }
      });

      dialog = doc.createElement('div');
      dialog.id = 'agy-custom-viewer-modal';
      dialog.className = 'cc-modal-dialog cc-modal-dialog-wide';
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('aria-modal', 'true');
      dialog.setAttribute('aria-labelledby', 'agy-custom-viewer-title');
      backdrop.appendChild(dialog);
      rootShadow.appendChild(backdrop);
    } else {
      clearNode(dialog);
    }

    const item = modal.item || {};
    const header = doc.createElement('div');
    header.className = 'cc-modal-header';
    const hLeft = doc.createElement('div');
    const hTitle = doc.createElement('h3');
    hTitle.id = 'agy-custom-viewer-title';
    hTitle.className = 'cc-modal-title';
    hTitle.textContent = item.displayName || item.name || t('action.view');
    const hDesc = doc.createElement('p');
    hDesc.className = 'cc-modal-desc';
    hDesc.textContent = modal.data?.filePath || item.sourcePath || '';
    hLeft.appendChild(hTitle);
    hLeft.appendChild(hDesc);
    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.id = 'agy-custom-viewer-close';
    closeBtn.className = 'cc-icon-btn';
    closeBtn.setAttribute('aria-label', t('mode.close'));
    closeBtn.appendChild(createIconEl(doc, ICONS.close));
    closeBtn.addEventListener('click', () => {
      state.viewerModal = null;
      renderAll();
    });
    const backBtn = doc.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'cc-btn cc-btn-compact cc-back-to-list-btn';
    backBtn.setAttribute('data-role', 'back-to-list');
    backBtn.textContent = `← ${t('action.backToList')}`;
    backBtn.addEventListener('click', () => {
      state.viewerModal = null;
      renderAll();
    });
    header.appendChild(backBtn);
    header.appendChild(hLeft);
    header.appendChild(closeBtn);
    dialog.appendChild(header);

    const body = doc.createElement('div');
    body.className = 'cc-modal-body';

    if (modal.loading) {
      const box = doc.createElement('div');
      box.className = 'cc-empty-box';
      box.textContent = t('viewer.loading');
      body.appendChild(box);
    } else if (modal.error) {
      const errEl = doc.createElement('div');
      errEl.className = 'cc-inline-error';
      errEl.setAttribute('role', 'alert');
      errEl.textContent = modal.error;
      body.appendChild(errEl);
    } else if (modal.data) {
      const metaRow = doc.createElement('div');
      metaRow.className = 'cc-title-line';
      const metaChip = doc.createElement('span');
      metaChip.className = 'cc-chip';
      metaChip.textContent = t('viewer.meta', { lines: modal.data.lines || 0, bytes: formatNumber(modal.data.bytes || 0) });
      metaRow.appendChild(metaChip);
      if (modal.data.truncated) {
        const trChip = doc.createElement('span');
        trChip.className = 'cc-chip';
        trChip.setAttribute('data-tone', 'warn');
        trChip.textContent = t('viewer.truncated');
        metaRow.appendChild(trChip);
      }
      if (item.agent?.tools?.length) {
        const toolsChip = doc.createElement('span');
        toolsChip.className = 'cc-chip';
        toolsChip.setAttribute('data-tone', 'accent');
        toolsChip.textContent = `${t('agent.toolsLabel')}: ${item.agent.tools.join(', ')}`;
        metaRow.appendChild(toolsChip);
      }
      body.appendChild(metaRow);

      if (Array.isArray(modal.data.files) && modal.data.files.length > 0) {
        const fTitle = doc.createElement('div');
        fTitle.className = 'cc-field-label';
        fTitle.textContent = t('viewer.filesTitle');
        const fList = doc.createElement('div');
        fList.className = 'cc-file-list';
        for (const f of modal.data.files) {
          const fc = doc.createElement('span');
          fc.className = 'cc-chip cc-mcp-tool-chip';
          fc.textContent = f.isDir ? `${f.path}/` : f.path;
          fList.appendChild(fc);
        }
        body.appendChild(fTitle);
        body.appendChild(fList);
      }

      const pre = doc.createElement('pre');
      pre.id = 'agy-custom-viewer-content';
      pre.className = 'cc-code-viewer';
      pre.textContent = modal.data.content || t('viewer.emptyContent');
      body.appendChild(pre);
    }
    dialog.appendChild(body);

    const footer = doc.createElement('div');
    footer.className = 'cc-modal-footer';
    const fLeft = doc.createElement('div');
    fLeft.className = 'cc-foot-actions';
    if (item.sourcePath) {
      const openDirBtn = doc.createElement('button');
      openDirBtn.type = 'button';
      openDirBtn.id = 'agy-custom-viewer-reveal';
      openDirBtn.className = 'cc-btn';
      openDirBtn.appendChild(createIconEl(doc, ICONS.folderOpen));
      const lbl = doc.createElement('span');
      lbl.textContent = t('action.reveal');
      openDirBtn.appendChild(lbl);
      openDirBtn.addEventListener('click', () => handlers.onRevealItem(item));
      fLeft.appendChild(openDirBtn);
    }
    const fRight = doc.createElement('div');
    fRight.className = 'cc-foot-actions';
    const doneBtn = doc.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'cc-btn cc-btn-primary';
    doneBtn.textContent = t('mode.close');
    doneBtn.addEventListener('click', () => {
      state.viewerModal = null;
      renderAll();
    });
    fRight.appendChild(doneBtn);
    footer.appendChild(fLeft);
    footer.appendChild(fRight);
    dialog.appendChild(footer);
    if ((isNewModal || hadFocusInside) && typeof closeBtn.focus === 'function') {
      try { closeBtn.focus(); } catch {}
    }
  }

  function buildMcpConfigFromGuiModal(modal) {
    const out = isPlainObject(modal.extraFields) ? JSON.parse(JSON.stringify(modal.extraFields)) : {};
    if (modal.transport === 'http') {
      const key = modal.urlKey === 'serverUrl' ? 'serverUrl' : 'url';
      out[key] = String(modal.url || '').trim();
      const headers = {};
      for (const pair of (modal.headerPairs || [])) {
        const k = String(pair?.key || '').trim();
        if (k) headers[k] = String(pair?.value ?? '');
      }
      if (Object.keys(headers).length > 0) out.headers = headers;
    } else {
      out.command = String(modal.command || '').trim();
      const args = String(modal.argsText || '')
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (args.length > 0) out.args = args;
      const cwd = String(modal.cwd || '').trim();
      if (cwd) out.cwd = cwd;
      const env = {};
      for (const pair of (modal.envPairs || [])) {
        const k = String(pair?.key || '').trim();
        if (k) env[k] = String(pair?.value ?? '');
      }
      if (Object.keys(env).length > 0) out.env = env;
    }
    if (modal.enabled === false) out.disabled = true;
    else delete out.disabled;

    if (Array.isArray(modal.toolsList) && modal.toolsList.length > 0) {
      const toolsObj = {};
      for (const item of modal.toolsList) {
        const n = String(item?.name || '').trim();
        if (!n) continue;
        const base = isPlainObject(item.extra) ? { ...item.extra } : {};
        base.eager = Boolean(item.eager);
        toolsObj[n] = base;
      }
      if (Object.keys(toolsObj).length > 0) out.tools = toolsObj;
    }
    return out;
  }

  function syncGuiFromJsonIntoModal(modal, parsed) {
    const clean = isPlainObject(parsed) ? parsed : {};
    modal.enabled = clean.disabled !== true;
    modal.transport = clean.command ? 'stdio' : ((clean.url || clean.serverUrl) ? 'http' : modal.transport);
    modal.urlKey = clean.serverUrl && !clean.url ? 'serverUrl' : 'url';
    modal.command = typeof clean.command === 'string' ? clean.command : '';
    modal.argsText = Array.isArray(clean.args) ? clean.args.join('\n') : '';
    modal.cwd = typeof clean.cwd === 'string' ? clean.cwd : '';
    modal.url = typeof clean.url === 'string' ? clean.url : (typeof clean.serverUrl === 'string' ? clean.serverUrl : '');
    modal.envPairs = isPlainObject(clean.env)
      ? Object.entries(clean.env).map(([k, v]) => ({ key: String(k), value: String(v ?? '') }))
      : [];
    modal.headerPairs = isPlainObject(clean.headers)
      ? Object.entries(clean.headers).map(([k, v]) => ({ key: String(k), value: String(v ?? '') }))
      : [];
    const nextTools = [];
    if (isPlainObject(clean.tools)) {
      for (const [tName, tVal] of Object.entries(clean.tools)) {
        nextTools.push({ name: tName, eager: isPlainObject(tVal) ? tVal.eager === true : true, extra: isPlainObject(tVal) ? { ...tVal } : {} });
      }
    } else if (Array.isArray(clean.tools)) {
      for (const entry of clean.tools) {
        if (typeof entry === 'string' && entry.trim()) nextTools.push({ name: entry.trim(), eager: true, extra: {} });
        else if (isPlainObject(entry) && typeof entry.name === 'string' && entry.name.trim()) nextTools.push({ name: entry.name.trim(), eager: entry.eager !== false, extra: { ...entry } });
      }
    }
    modal.toolsList = nextTools;
    const knownKeys = new Set(['command', 'args', 'cwd', 'env', 'url', 'serverUrl', 'headers', 'disabled', 'tools']);
    const extraFields = {};
    for (const [k, v] of Object.entries(clean)) {
      if (!knownKeys.has(k)) extraFields[k] = v;
    }
    modal.extraFields = extraFields;
  }

  function renderMcpEditorModal(rootShadow, handlers) {
    if (!rootShadow) return;
    const existingBackdrop = rootShadow.querySelector?.('#agy-custom-mcp-modal-backdrop') || null;
    const modal = state.mcpEditorModal;
    if (!modal) {
      if (existingBackdrop?.remove) existingBackdrop.remove();
      restoreModalTriggerIfIdle(rootShadow);
      return;
    }

    captureModalTrigger(rootShadow);
    const activeEl = rootShadow.activeElement || null;
    const activeId = activeEl?.id || '';
    const activeSelStart = typeof activeEl?.selectionStart === 'number' ? activeEl.selectionStart : null;
    const activeSelEnd = typeof activeEl?.selectionEnd === 'number' ? activeEl.selectionEnd : null;

    let backdrop = existingBackdrop;
    let dialog = existingBackdrop?.querySelector?.('#agy-custom-mcp-modal') || null;
    const isNewModal = !backdrop || !dialog;
    const hadFocusInside = Boolean(!isNewModal && activeEl && dialog.contains?.(activeEl));
    if (isNewModal) {
      if (existingBackdrop?.remove) existingBackdrop.remove();
      backdrop = doc.createElement('div');
      backdrop.id = 'agy-custom-mcp-modal-backdrop';
      backdrop.className = 'cc-modal-backdrop';
      backdrop.addEventListener('click', (ev) => {
        if (!ev || ev.target === backdrop) {
          state.mcpEditorModal = null;
          renderAll();
        }
      });

      dialog = doc.createElement('div');
      dialog.id = 'agy-custom-mcp-modal';
      dialog.className = 'cc-modal-dialog cc-modal-dialog-wide';
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('aria-modal', 'true');
      dialog.setAttribute('aria-labelledby', 'agy-custom-mcp-editor-title');
      backdrop.appendChild(dialog);
      rootShadow.appendChild(backdrop);
    } else {
      clearNode(dialog);
    }

    const header = doc.createElement('div');
    header.className = 'cc-modal-header';
    const hLeft = doc.createElement('div');
    const hTitle = doc.createElement('h3');
    hTitle.id = 'agy-custom-mcp-editor-title';
    hTitle.className = 'cc-modal-title';
    hTitle.textContent = t('mcpEditor.title', { name: modal.serverName });
    const hDesc = doc.createElement('p');
    hDesc.className = 'cc-modal-desc';
    hDesc.textContent = t('mcpEditor.desc');
    hLeft.appendChild(hTitle);
    hLeft.appendChild(hDesc);
    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.id = 'agy-custom-mcp-editor-close';
    closeBtn.className = 'cc-icon-btn';
    closeBtn.setAttribute('aria-label', t('mode.close'));
    closeBtn.appendChild(createIconEl(doc, ICONS.close));
    closeBtn.addEventListener('click', () => {
      state.mcpEditorModal = null;
      renderAll();
    });
    const backBtn = doc.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'cc-btn cc-btn-compact cc-back-to-list-btn';
    backBtn.setAttribute('data-role', 'back-to-list');
    backBtn.textContent = `← ${t('action.backToList')}`;
    backBtn.addEventListener('click', () => {
      state.mcpEditorModal = null;
      renderAll();
    });
    header.appendChild(backBtn);
    header.appendChild(hLeft);
    header.appendChild(closeBtn);
    dialog.appendChild(header);

    const body = doc.createElement('div');
    body.className = 'cc-modal-body';

    if (modal.loading) {
      const box = doc.createElement('div');
      box.className = 'cc-empty-box';
      box.textContent = t('viewer.loading');
      body.appendChild(box);
    } else {
      const topCtrl = doc.createElement('div');
      topCtrl.className = 'cc-modal-controls';
      const tabSeg = doc.createElement('div');
      tabSeg.className = 'cc-segmented';
      for (const tabOpt of [
        { id: 'gui', label: t('mcpEditor.tabGui') },
        { id: 'json', label: t('mcpEditor.tabJson') }
      ]) {
        const btn = doc.createElement('button');
        btn.type = 'button';
        const active = modal.tab === tabOpt.id;
        btn.className = active ? 'cc-seg-btn active' : 'cc-seg-btn';
        btn.setAttribute('data-mcp-editor-tab', tabOpt.id);
        btn.setAttribute('data-active', active ? 'true' : 'false');
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        btn.textContent = tabOpt.label;
        btn.addEventListener('click', () => {
          if (modal.tab === tabOpt.id) return;
          if (tabOpt.id === 'json') {
            modal.jsonText = JSON.stringify(buildMcpConfigFromGuiModal(modal), null, 2);
            modal.error = null;
          } else {
            try {
              const parsed = JSON.parse(modal.jsonText || '{}');
              if (!isPlainObject(parsed)) throw new Error('JSON root must be an object');
              syncGuiFromJsonIntoModal(modal, parsed);
              modal.error = null;
            } catch (err) {
              modal.error = t('mcpEditor.jsonInvalid', { error: err?.message || String(err) });
              renderAll();
              return;
            }
          }
          modal.tab = tabOpt.id;
          renderAll();
        });
        tabSeg.appendChild(btn);
      }
      topCtrl.appendChild(tabSeg);
      const pathChip = doc.createElement('span');
      pathChip.className = 'cc-section-desc';
      pathChip.textContent = modal.mcpConfigPath || '';
      topCtrl.appendChild(pathChip);
      body.appendChild(topCtrl);

      if (modal.error) {
        const errBox = doc.createElement('div');
        errBox.id = 'agy-custom-mcp-editor-error';
        errBox.className = 'cc-inline-error';
        errBox.setAttribute('role', 'alert');
        errBox.textContent = modal.error;
        body.appendChild(errBox);
      }

      if (modal.tab === 'gui') {
        const card = doc.createElement('div');
        card.className = 'cc-card';

        const nameRow = doc.createElement('div');
        nameRow.className = 'cc-form-col';
        const nLbl = doc.createElement('label');
        nLbl.className = 'cc-field-label';
        nLbl.htmlFor = 'agy-mcp-edit-name';
        nLbl.textContent = t('mcpEditor.serverName');
        const nInput = doc.createElement('input');
        nInput.type = 'text';
        nInput.id = 'agy-mcp-edit-name';
        nInput.className = 'cc-input';
        nInput.value = modal.nextServerName || '';
        nInput.addEventListener('input', () => { modal.nextServerName = String(nInput.value || ''); });
        nameRow.appendChild(nLbl);
        nameRow.appendChild(nInput);
        card.appendChild(nameRow);

        const enRow = doc.createElement('div');
        enRow.className = 'cc-form-row';
        const enLbl = doc.createElement('span');
        enLbl.className = 'cc-field-label';
        enLbl.textContent = t('mcpEditor.enabled');
        const enToggleWrap = doc.createElement('label');
        enToggleWrap.className = 'cc-toggle';
        const enToggle = doc.createElement('input');
        enToggle.type = 'checkbox';
        enToggle.id = 'agy-mcp-edit-enabled';
        enToggle.checked = modal.enabled !== false;
        enToggle.addEventListener('change', () => { modal.enabled = Boolean(enToggle.checked); });
        enToggleWrap.appendChild(enToggle);
        enRow.appendChild(enLbl);
        enRow.appendChild(enToggleWrap);
        card.appendChild(enRow);

        const trRow = doc.createElement('div');
        trRow.className = 'cc-form-row';
        const trLbl = doc.createElement('span');
        trLbl.className = 'cc-field-label';
        trLbl.textContent = t('mcpEditor.transport');
        const trSeg = doc.createElement('div');
        trSeg.className = 'cc-segmented';
        for (const trOpt of [
          { id: 'stdio', label: t('mcpEditor.transportStdio') },
          { id: 'http', label: t('mcpEditor.transportHttp') }
        ]) {
          const b = doc.createElement('button');
          b.type = 'button';
          const act = modal.transport === trOpt.id;
          b.className = act ? 'cc-seg-btn active' : 'cc-seg-btn';
          b.setAttribute('data-mcp-transport', trOpt.id);
          b.textContent = trOpt.label;
          b.addEventListener('click', () => {
            modal.transport = trOpt.id;
            renderAll();
          });
          trSeg.appendChild(b);
        }
        trRow.appendChild(trLbl);
        trRow.appendChild(trSeg);
        card.appendChild(trRow);

        const renderKvEditor = (labelText, pairs, keyPrefix) => {
          const col = doc.createElement('div');
          col.className = 'cc-form-col';
          const headRow = doc.createElement('div');
          headRow.className = 'cc-form-row';
          const lbl = doc.createElement('span');
          lbl.className = 'cc-field-label';
          lbl.textContent = labelText;
          const addBtn = doc.createElement('button');
          addBtn.type = 'button';
          addBtn.className = 'cc-btn cc-btn-compact';
          addBtn.textContent = t('mcpEditor.addPair');
          addBtn.addEventListener('click', () => {
            pairs.push({ key: '', value: '' });
            renderAll();
          });
          headRow.appendChild(lbl);
          headRow.appendChild(addBtn);
          col.appendChild(headRow);

          const kvList = doc.createElement('div');
          kvList.className = 'cc-kv-list';
          pairs.forEach((pair, idx) => {
            const r = doc.createElement('div');
            r.className = 'cc-kv-row';
            const kIn = doc.createElement('input');
            kIn.type = 'text';
            kIn.id = `${keyPrefix}-k-${idx}`;
            kIn.className = 'cc-input';
            kIn.placeholder = t('mcpEditor.keyPlaceholder');
            kIn.value = pair.key || '';
            kIn.addEventListener('input', () => { pair.key = String(kIn.value || ''); });
            const vIn = doc.createElement('input');
            vIn.type = 'text';
            vIn.id = `${keyPrefix}-v-${idx}`;
            vIn.className = 'cc-input';
            vIn.placeholder = t('mcpEditor.valPlaceholder');
            vIn.value = pair.value || '';
            vIn.addEventListener('input', () => { pair.value = String(vIn.value || ''); });
            const rmBtn = doc.createElement('button');
            rmBtn.type = 'button';
            rmBtn.className = 'cc-icon-btn';
            rmBtn.appendChild(createIconEl(doc, ICONS.trash));
            rmBtn.addEventListener('click', () => {
              pairs.splice(idx, 1);
              renderAll();
            });
            r.appendChild(kIn);
            r.appendChild(vIn);
            r.appendChild(rmBtn);
            kvList.appendChild(r);
          });
          col.appendChild(kvList);
          return col;
        };

        if (modal.transport === 'stdio') {
          const cmdCol = doc.createElement('div');
          cmdCol.className = 'cc-form-col';
          const cLbl = doc.createElement('label');
          cLbl.className = 'cc-field-label';
          cLbl.htmlFor = 'agy-mcp-edit-command';
          cLbl.textContent = t('mcpEditor.command');
          const cIn = doc.createElement('input');
          cIn.type = 'text';
          cIn.id = 'agy-mcp-edit-command';
          cIn.className = 'cc-input';
          cIn.value = modal.command || '';
          cIn.addEventListener('input', () => { modal.command = String(cIn.value || ''); });
          cmdCol.appendChild(cLbl);
          cmdCol.appendChild(cIn);
          card.appendChild(cmdCol);

          const argsCol = doc.createElement('div');
          argsCol.className = 'cc-form-col';
          const aLbl = doc.createElement('label');
          aLbl.className = 'cc-field-label';
          aLbl.htmlFor = 'agy-mcp-edit-args';
          aLbl.textContent = t('mcpEditor.args');
          const aTa = doc.createElement('textarea');
          aTa.id = 'agy-mcp-edit-args';
          aTa.className = 'cc-textarea';
          aTa.value = modal.argsText || '';
          aTa.addEventListener('input', () => { modal.argsText = String(aTa.value || ''); });
          argsCol.appendChild(aLbl);
          argsCol.appendChild(aTa);
          card.appendChild(argsCol);

          const cwdCol = doc.createElement('div');
          cwdCol.className = 'cc-form-col';
          const wLbl = doc.createElement('label');
          wLbl.className = 'cc-field-label';
          wLbl.htmlFor = 'agy-mcp-edit-cwd';
          wLbl.textContent = t('mcpEditor.cwd');
          const wIn = doc.createElement('input');
          wIn.type = 'text';
          wIn.id = 'agy-mcp-edit-cwd';
          wIn.className = 'cc-input';
          wIn.value = modal.cwd || '';
          wIn.addEventListener('input', () => { modal.cwd = String(wIn.value || ''); });
          cwdCol.appendChild(wLbl);
          cwdCol.appendChild(wIn);
          card.appendChild(cwdCol);

          card.appendChild(renderKvEditor(t('mcpEditor.env'), modal.envPairs, 'agy-mcp-env'));
        } else {
          const urlCol = doc.createElement('div');
          urlCol.className = 'cc-form-col';
          const uLbl = doc.createElement('label');
          uLbl.className = 'cc-field-label';
          uLbl.htmlFor = 'agy-mcp-edit-url';
          uLbl.textContent = t('mcpEditor.url');
          const uIn = doc.createElement('input');
          uIn.type = 'text';
          uIn.id = 'agy-mcp-edit-url';
          uIn.className = 'cc-input';
          uIn.value = modal.url || '';
          uIn.addEventListener('input', () => { modal.url = String(uIn.value || ''); });
          urlCol.appendChild(uLbl);
          urlCol.appendChild(uIn);
          card.appendChild(urlCol);

          card.appendChild(renderKvEditor(t('mcpEditor.headers'), modal.headerPairs, 'agy-mcp-hdr'));
        }

        // Tools eager/lazy editor
        const toolsCol = doc.createElement('div');
        toolsCol.className = 'cc-form-col';
        const tHead = doc.createElement('div');
        tHead.className = 'cc-form-row';
        const tLbl = doc.createElement('span');
        tLbl.className = 'cc-field-label';
        tLbl.textContent = t('mcpEditor.tools');
        tHead.appendChild(tLbl);
        if (Array.isArray(modal.cachedTools) && modal.cachedTools.length > 0) {
          const impBtn = doc.createElement('button');
          impBtn.type = 'button';
          impBtn.id = 'agy-mcp-import-cached-tools';
          impBtn.className = 'cc-btn cc-btn-compact';
          impBtn.textContent = t('mcpEditor.importCachedTools', { count: modal.cachedTools.length });
          impBtn.addEventListener('click', () => {
            const existing = new Set(modal.toolsList.map((x) => x.name));
            for (const cName of modal.cachedTools) {
              if (!existing.has(cName)) {
                modal.toolsList.push({ name: cName, eager: false, extra: {} });
              }
            }
            renderAll();
          });
          tHead.appendChild(impBtn);
        }
        toolsCol.appendChild(tHead);

        const addToolRow = doc.createElement('div');
        addToolRow.className = 'cc-form-row';
        const newToolIn = doc.createElement('input');
        newToolIn.type = 'text';
        newToolIn.id = 'agy-mcp-edit-new-tool';
        newToolIn.className = 'cc-input';
        newToolIn.placeholder = t('mcpEditor.addToolPlaceholder');
        newToolIn.value = modal.newToolName || '';
        newToolIn.addEventListener('input', () => { modal.newToolName = String(newToolIn.value || ''); });
        const addToolBtn = doc.createElement('button');
        addToolBtn.type = 'button';
        addToolBtn.className = 'cc-btn cc-btn-compact';
        addToolBtn.textContent = t('mcpEditor.addToolBtn');
        addToolBtn.addEventListener('click', () => {
          const n = String(modal.newToolName || '').trim();
          if (!n) return;
          if (!modal.toolsList.some((x) => x.name === n)) {
            modal.toolsList.push({ name: n, eager: true, extra: {} });
          }
          modal.newToolName = '';
          renderAll();
        });
        addToolRow.appendChild(newToolIn);
        addToolRow.appendChild(addToolBtn);
        toolsCol.appendChild(addToolRow);

        if (modal.toolsList.length === 0) {
          const emptyT = doc.createElement('span');
          emptyT.className = 'cc-section-desc';
          emptyT.textContent = t('mcpEditor.toolsEmpty');
          toolsCol.appendChild(emptyT);
        } else {
          const tListEl = doc.createElement('div');
          tListEl.className = 'cc-tools-editor-list';
          modal.toolsList.forEach((toolItem, idx) => {
            const row = doc.createElement('div');
            row.className = 'cc-tool-edit-row';
            const nEl = doc.createElement('span');
            nEl.className = 'cc-tool-edit-name';
            nEl.textContent = toolItem.name;
            const act = doc.createElement('div');
            act.className = 'cc-tool-edit-actions';
            const eLbl = doc.createElement('span');
            eLbl.className = 'cc-section-desc';
            eLbl.textContent = t('mcpEditor.toolEager');
            const eWrap = doc.createElement('label');
            eWrap.className = 'cc-toggle';
            const eChk = doc.createElement('input');
            eChk.type = 'checkbox';
            eChk.checked = Boolean(toolItem.eager);
            eChk.addEventListener('change', () => { toolItem.eager = Boolean(eChk.checked); });
            eWrap.appendChild(eChk);
            const delBtn = doc.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'cc-icon-btn';
            delBtn.setAttribute('aria-label', `${t('action.deleteTool')}: ${toolItem.name}`);
            delBtn.appendChild(createIconEl(doc, ICONS.trash));
            delBtn.addEventListener('click', () => {
              modal.toolsList.splice(idx, 1);
              renderAll();
            });
            act.appendChild(eLbl);
            act.appendChild(eWrap);
            act.appendChild(delBtn);
            row.appendChild(nEl);
            row.appendChild(act);
            tListEl.appendChild(row);
          });
          toolsCol.appendChild(tListEl);
        }
        card.appendChild(toolsCol);
        body.appendChild(card);
      } else {
        const jCol = doc.createElement('div');
        jCol.className = 'cc-form-col';
        const jHead = doc.createElement('div');
        jHead.className = 'cc-form-row';
        const jLbl = doc.createElement('label');
        jLbl.className = 'cc-field-label';
        jLbl.htmlFor = 'agy-mcp-edit-json';
        jLbl.textContent = t('mcpEditor.jsonLabel');
        const fmtBtn = doc.createElement('button');
        fmtBtn.type = 'button';
        fmtBtn.id = 'agy-mcp-json-format';
        fmtBtn.className = 'cc-btn cc-btn-compact';
        fmtBtn.textContent = t('mcpEditor.formatJson');
        fmtBtn.addEventListener('click', () => {
          try {
            const parsed = JSON.parse(modal.jsonText || '{}');
            modal.jsonText = JSON.stringify(parsed, null, 2);
            modal.error = null;
          } catch (err) {
            modal.error = t('mcpEditor.jsonInvalid', { error: err?.message || String(err) });
          }
          renderAll();
        });
        jHead.appendChild(jLbl);
        jHead.appendChild(fmtBtn);
        const jTa = doc.createElement('textarea');
        jTa.id = 'agy-mcp-edit-json';
        jTa.className = 'cc-textarea cc-textarea-json';
        jTa.value = modal.jsonText || '';
        jTa.addEventListener('input', () => {
          modal.jsonText = String(jTa.value || '');
        });
        jCol.appendChild(jHead);
        jCol.appendChild(jTa);
        body.appendChild(jCol);
      }
    }
    dialog.appendChild(body);

    const footer = doc.createElement('div');
    footer.className = 'cc-modal-footer';
    const meta = doc.createElement('span');
    meta.className = 'cc-section-desc';
    meta.textContent = modal.scope === 'workspace' ? t('badge.scope.workspace') : t('badge.scope.global');
    const fRight = doc.createElement('div');
    fRight.className = 'cc-foot-actions';
    const cancelBtn = doc.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.id = 'agy-custom-mcp-editor-cancel';
    cancelBtn.className = 'cc-btn';
    cancelBtn.textContent = t('modal.cancel');
    cancelBtn.addEventListener('click', () => {
      state.mcpEditorModal = null;
      renderAll();
    });
    const saveBtn = doc.createElement('button');
    saveBtn.type = 'button';
    saveBtn.id = 'agy-custom-mcp-editor-save';
    saveBtn.className = 'cc-btn cc-btn-primary';
    saveBtn.disabled = Boolean(modal.loading || state.busyId);
    saveBtn.textContent = t('mcpEditor.save');
    saveBtn.addEventListener('click', () => {
      let assembled;
      if (modal.tab === 'json') {
        try {
          assembled = JSON.parse(modal.jsonText || '{}');
          if (!isPlainObject(assembled)) throw new Error('JSON root must be an object');
          modal.error = null;
        } catch (err) {
          modal.error = t('mcpEditor.jsonInvalid', { error: err?.message || String(err) });
          renderAll();
          return;
        }
      } else {
        assembled = buildMcpConfigFromGuiModal(modal);
      }
      handlers.onSaveMcpEditor(assembled);
    });
    fRight.appendChild(cancelBtn);
    fRight.appendChild(saveBtn);
    footer.appendChild(meta);
    footer.appendChild(fRight);
    dialog.appendChild(footer);

    if (activeId) {
      const nextInput = dialog.querySelector?.(`#${activeId}`);
      if (nextInput && typeof nextInput.focus === 'function') {
        try {
          nextInput.focus();
          if (activeSelStart !== null && typeof nextInput.setSelectionRange === 'function') {
            nextInput.setSelectionRange(activeSelStart, activeSelEnd ?? activeSelStart);
          }
        } catch {}
      }
    } else if (isNewModal || hadFocusInside) {
      const firstFocus = dialog.querySelector?.('#agy-mcp-edit-name, #agy-mcp-edit-json') || closeBtn;
      if (firstFocus && typeof firstFocus.focus === 'function') {
        try { firstFocus.focus(); } catch {}
      }
    }
  }

  function renderMcpDetailsModal(rootShadow) {
    if (!rootShadow) return;
    const existingBackdrop = rootShadow.querySelector?.('#agy-custom-mcp-details-backdrop') || null;
    const modal = state.mcpDetailsModal;
    const item = modal ? state.items.find((it) => it && it.id === modal.itemId) : null;
    if (!modal || !item || !item.mcp) {
      if (existingBackdrop?.remove) existingBackdrop.remove();
      restoreModalTriggerIfIdle(rootShadow);
      return;
    }

    captureModalTrigger(rootShadow);
    const activeEl = rootShadow.activeElement || null;
    const restoreFocus = activeEl?.id === 'agy-mcp-details-search';
    const selStart = restoreFocus && typeof activeEl?.selectionStart === 'number' ? activeEl.selectionStart : null;
    const selEnd = restoreFocus && typeof activeEl?.selectionEnd === 'number' ? activeEl.selectionEnd : null;

    let backdrop = existingBackdrop;
    let dialog = existingBackdrop?.querySelector?.('#agy-custom-mcp-details-modal') || null;
    const isNewModal = !backdrop || !dialog;
    if (isNewModal) {
      if (existingBackdrop?.remove) existingBackdrop.remove();
      backdrop = doc.createElement('div');
      backdrop.id = 'agy-custom-mcp-details-backdrop';
      backdrop.className = 'cc-modal-backdrop';
      backdrop.addEventListener('click', (ev) => {
        if (!ev || ev.target === backdrop) {
          state.mcpDetailsModal = null;
          renderAll();
        }
      });

      dialog = doc.createElement('div');
      dialog.id = 'agy-custom-mcp-details-modal';
      dialog.className = 'cc-modal-dialog cc-modal-dialog-wide';
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('aria-modal', 'true');
      dialog.setAttribute('aria-labelledby', 'agy-custom-mcp-details-title');
      backdrop.appendChild(dialog);
      rootShadow.appendChild(backdrop);
    } else {
      clearNode(dialog);
    }

    const allTools = item.mcp.tools || [];
    const eagerTools = allTools.filter((x) => x.eager);
    const lazyTools = allTools.filter((x) => !x.eager);
    const excludedTools = allTools.filter((x) => x.excluded);

    const header = doc.createElement('div');
    header.className = 'cc-modal-header';
    const hLeft = doc.createElement('div');
    const hTitle = doc.createElement('h3');
    hTitle.id = 'agy-custom-mcp-details-title';
    hTitle.className = 'cc-modal-title';
    hTitle.textContent = t('mcp.detailsTitle', { name: item.displayName || item.name });
    const hDesc = doc.createElement('p');
    hDesc.className = 'cc-modal-desc';
    hDesc.textContent = t('mcp.detailsSummary', {
      total: allTools.length,
      eager: eagerTools.length,
      lazy: lazyTools.length,
      excluded: excludedTools.length
    });
    hLeft.appendChild(hTitle);
    hLeft.appendChild(hDesc);
    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.id = 'agy-custom-mcp-details-close';
    closeBtn.className = 'cc-icon-btn';
    closeBtn.setAttribute('aria-label', t('mode.close'));
    closeBtn.appendChild(createIconEl(doc, ICONS.close));
    closeBtn.addEventListener('click', () => {
      state.mcpDetailsModal = null;
      renderAll();
    });
    const backBtn = doc.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'cc-btn cc-btn-compact cc-back-to-list-btn';
    backBtn.setAttribute('data-role', 'back-to-list');
    backBtn.textContent = `← ${t('action.backToList')}`;
    backBtn.addEventListener('click', () => {
      state.mcpDetailsModal = null;
      renderAll();
    });
    header.appendChild(backBtn);
    header.appendChild(hLeft);
    header.appendChild(closeBtn);
    dialog.appendChild(header);

    const body = doc.createElement('div');
    body.className = 'cc-modal-body';

    const ctrlRow = doc.createElement('div');
    ctrlRow.className = 'cc-modal-controls';
    const filterSeg = doc.createElement('div');
    filterSeg.className = 'cc-segmented';
    for (const opt of [
      { id: 'all', label: t('mcp.detailsFilterAll', { count: allTools.length }) },
      { id: 'excluded', label: t('mcp.detailsFilterExcluded', { count: excludedTools.length }) },
      { id: 'eager', label: t('mcp.detailsFilterEager', { count: eagerTools.length }) },
      { id: 'lazy', label: t('mcp.detailsFilterLazy', { count: lazyTools.length }) }
    ]) {
      const b = doc.createElement('button');
      b.type = 'button';
      const active = modal.filter === opt.id;
      b.className = active ? 'cc-seg-btn active' : 'cc-seg-btn';
      b.setAttribute('data-mcp-details-filter', opt.id);
      b.setAttribute('aria-pressed', active ? 'true' : 'false');
      b.textContent = opt.label;
      b.addEventListener('click', () => {
        modal.filter = opt.id;
        renderAll();
      });
      filterSeg.appendChild(b);
    }
    ctrlRow.appendChild(filterSeg);

    const searchIn = doc.createElement('input');
    searchIn.type = 'text';
    searchIn.id = 'agy-mcp-details-search';
    searchIn.className = 'cc-input';
    searchIn.setAttribute('aria-label', t('mcp.detailsSearchPlaceholder'));
    searchIn.style.maxWidth = '240px';
    searchIn.placeholder = t('mcp.detailsSearchPlaceholder');
    searchIn.value = modal.query || '';
    searchIn.addEventListener('input', () => {
      modal.query = String(searchIn.value || '');
      renderAll();
    });
    ctrlRow.appendChild(searchIn);
    body.appendChild(ctrlRow);

    const q = String(modal.query || '').trim().toLowerCase();
    const filtered = allTools.filter((tool) => {
      if (modal.filter === 'excluded' && !tool.excluded) return false;
      if (modal.filter === 'eager' && !tool.eager) return false;
      if (modal.filter === 'lazy' && tool.eager) return false;
      if (q && !String(tool.name || '').toLowerCase().includes(q)) return false;
      return true;
    });

    const listEl = doc.createElement('div');
    listEl.id = 'agy-custom-mcp-details-list';
    listEl.className = 'cc-details-scroll-list';
    if (filtered.length === 0) {
      const empty = doc.createElement('div');
      empty.className = 'cc-empty-box';
      empty.textContent = t('mcp.detailsEmpty');
      listEl.appendChild(empty);
    } else {
      for (const tool of filtered) {
        const row = doc.createElement('div');
        row.className = 'cc-details-tool-row';
        const nameEl = doc.createElement('span');
        nameEl.className = 'cc-details-tool-name';
        nameEl.setAttribute('title', tool.name);
        nameEl.textContent = tool.name;
        const metaEl = doc.createElement('div');
        metaEl.className = 'cc-details-tool-meta';
        const tokChip = doc.createElement('span');
        tokChip.className = 'cc-chip';
        tokChip.textContent = `${formatNumber(tool.tokens)} Token`;
        const stChip = doc.createElement('span');
        stChip.className = 'cc-chip';
        stChip.setAttribute('data-tone', tool.excluded ? 'danger' : (tool.eager ? 'accent' : 'muted'));
        stChip.textContent = tool.excluded
          ? t('mcp.toolStatusExcluded')
          : (tool.eager ? t('mcp.toolStatusEager') : t('mcp.toolStatusLazy'));
        metaEl.appendChild(tokChip);
        metaEl.appendChild(stChip);
        row.appendChild(nameEl);
        row.appendChild(metaEl);
        listEl.appendChild(row);
      }
    }
    body.appendChild(listEl);
    dialog.appendChild(body);

    const footer = doc.createElement('div');
    footer.className = 'cc-modal-footer';
    const pathEl = doc.createElement('span');
    pathEl.className = 'cc-section-desc';
    pathEl.textContent = item.mcp.configPath || '';
    const doneBtn = doc.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'cc-btn cc-btn-primary';
    doneBtn.textContent = t('mode.close');
    doneBtn.addEventListener('click', () => {
      state.mcpDetailsModal = null;
      renderAll();
    });
    footer.appendChild(pathEl);
    footer.appendChild(doneBtn);
    dialog.appendChild(footer);

    if (restoreFocus && typeof searchIn.focus === 'function') {
      try {
        searchIn.focus();
        if (selStart !== null && typeof searchIn.setSelectionRange === 'function') {
          searchIn.setSelectionRange(selStart, selEnd ?? selStart);
        }
      } catch {}
    } else if (isNewModal && typeof searchIn.focus === 'function') {
      try { searchIn.focus(); } catch {}
    }
  }

  function renderCenterInto(rootShadow, mountSelector, hostMode) {
    if (!rootShadow) return;
    const mountEl = rootShadow.querySelector?.(mountSelector);
    if (!mountEl) return;
    const prevScrollEl = mountEl.querySelector?.('.cc-page-scroll') || null;
    const prevScrollTop = typeof prevScrollEl?.scrollTop === 'number' ? prevScrollEl.scrollTop : 0;
    const activeEl = rootShadow.activeElement || null;
    const hadModalOpen = Boolean(rootShadow.querySelector?.('.cc-modal-backdrop'));
    const anyModalNow = Boolean(state.installModal || state.viewerModal || state.mcpEditorModal || state.mcpDetailsModal);
    if (!hadModalOpen && anyModalNow && activeEl && typeof activeEl.focus === 'function') {
      lastModalTrigger = { el: activeEl, selector: resolveTriggerSelector(activeEl) };
    }
    const restoreSearchFocus = activeEl?.id === 'agy-custom-search-input';
    const searchSelStart = restoreSearchFocus && typeof activeEl?.selectionStart === 'number' ? activeEl.selectionStart : null;
    const searchSelEnd = restoreSearchFocus && typeof activeEl?.selectionEnd === 'number' ? activeEl.selectionEnd : null;

    clearNode(mountEl);

    const handlers = getActionHandlers();
    const hasBridge = typeof ctx?.bridge?.post === 'function';

    // Top Header
    const header = doc.createElement('header');
    header.className = 'cc-page-header';
    const headerInner = doc.createElement('div');
    headerInner.className = 'cc-header-inner';

    const hLeft = doc.createElement('div');
    hLeft.className = 'cc-header-left';
    const titleLine = doc.createElement('div');
    titleLine.className = 'cc-title-line';
    const h1 = doc.createElement('h1');
    h1.className = 'cc-page-title';
    h1.textContent = t('title');
    titleLine.appendChild(h1);
    const sub = doc.createElement('p');
    sub.className = 'cc-page-subtitle';
    sub.textContent = t('subtitle');
    hLeft.appendChild(titleLine);
    hLeft.appendChild(sub);

    const hRight = doc.createElement('div');
    hRight.className = 'cc-header-right';

    const installBtn = doc.createElement('button');
    installBtn.type = 'button';
    installBtn.id = 'agy-custom-open-install-btn';
    installBtn.className = 'cc-btn cc-btn-primary';
    installBtn.disabled = Boolean(state.busyId);
    installBtn.appendChild(createIconEl(doc, ICONS.plus));
    const installLbl = doc.createElement('span');
    installLbl.textContent = t('action.install');
    installBtn.appendChild(installLbl);
    installBtn.addEventListener('click', () => handlers.onOpenInstallModal());
    hRight.appendChild(installBtn);

    if (hasBridge) {
      const refreshBtn = doc.createElement('button');
      refreshBtn.type = 'button';
      refreshBtn.id = 'agy-custom-refresh-btn';
      refreshBtn.className = 'cc-btn';
      refreshBtn.disabled = Boolean(state.loading || state.busyId);
      refreshBtn.appendChild(createIconEl(doc, ICONS.refresh));
      const rLbl = doc.createElement('span');
      rLbl.textContent = t('action.refresh');
      refreshBtn.appendChild(rLbl);
      refreshBtn.addEventListener('click', () => { void fetchScan({ forceRefresh: true }); });
      hRight.appendChild(refreshBtn);
    }

    if (hostMode === 'replace-native') {
      const switchWrap = doc.createElement('div');
      switchWrap.className = 'cc-header-switch-wrap';
      switchWrap.setAttribute('data-role', 'view-mode-switch');

      const switchBtn = doc.createElement('button');
      switchBtn.type = 'button';
      switchBtn.id = 'agy-custom-exit-enhanced-btn';
      switchBtn.className = 'cc-header-switch';
      switchBtn.setAttribute('role', 'switch');
      switchBtn.setAttribute('aria-checked', 'true');
      switchBtn.setAttribute('data-checked', 'true');
      switchBtn.setAttribute('data-view-mode', 'native');
      switchBtn.setAttribute('aria-label', t('mode.exitEnhanced'));
      switchBtn.setAttribute('data-tooltip', t('mode.exitEnhanced'));
      const thumb = doc.createElement('span');
      thumb.className = 'cc-header-switch-thumb';
      thumb.setAttribute('aria-hidden', 'true');
      switchBtn.appendChild(thumb);
      switchBtn.addEventListener('click', () => { void setViewMode('native'); });

      const tip = doc.createElement('span');
      tip.className = 'cc-header-switch-tooltip';
      tip.setAttribute('role', 'tooltip');
      tip.textContent = t('mode.exitEnhanced');

      switchWrap.appendChild(switchBtn);
      switchWrap.appendChild(tip);
      hRight.appendChild(switchWrap);
    }

    if (hostMode === 'standalone-page') {
      const closeBtn = doc.createElement('button');
      closeBtn.type = 'button';
      closeBtn.id = 'agy-custom-overlay-close-btn';
      closeBtn.className = 'cc-icon-btn';
      closeBtn.setAttribute('aria-label', t('mode.close'));
      closeBtn.setAttribute('title', t('mode.close'));
      closeBtn.appendChild(createIconEl(doc, ICONS.close));
      closeBtn.addEventListener('click', () => closeCenter());
      hRight.appendChild(closeBtn);
    }

    headerInner.appendChild(hLeft);
    headerInner.appendChild(hRight);
    header.appendChild(headerInner);
    mountEl.appendChild(header);

    // Scroll Body
    const scroll = doc.createElement('div');
    scroll.className = 'cc-page-scroll';
    const inner = doc.createElement('div');
    inner.id = 'agy-customization-center';
    inner.className = 'cc-page-inner';

    if (state.toast && state.toast.text) {
      const toast = doc.createElement('div');
      toast.id = 'agy-custom-toast';
      toast.className = 'cc-toast';
      toast.setAttribute('role', 'status');
      toast.setAttribute('aria-live', 'polite');
      toast.setAttribute('data-tone', state.toast.tone || 'info');
      if (state.toast.spinning) {
        const sp = doc.createElement('span');
        sp.className = 'cc-spinner';
        toast.appendChild(sp);
      }
      const txt = doc.createElement('span');
      txt.textContent = state.toast.text;
      toast.appendChild(txt);
      inner.appendChild(toast);
    }

    // Budget Dashboard
    inner.appendChild(renderBudgetDashboard(handlers));

    // Assets Catalog Section
    const assetsSec = doc.createElement('section');
    assetsSec.className = 'cc-section';

    const scopeCounts = getScopeCounts(state.items);
    const typeCounts = getTypeCounts(state.items, state.scopeFilter);
    const statusCounts = getStatusCounts(state.items, state.scopeFilter, state.typeFilter);
    const rawFilteredItems = filterItems(state.items, {
      scopeFilter: state.scopeFilter,
      typeFilter: state.typeFilter,
      statusFilter: state.statusFilter,
      queryLower: state.searchQuery.trim().toLowerCase()
    });
    const isSkillsTab = state.typeFilter === 'skills';
    const filteredItems = isSkillsTab
      ? sortSkillItems(rawFilteredItems, state.skillSortBy)
      : rawFilteredItems;
    const skillRepoGroups = isSkillsTab && state.skillGroupByRepo
      ? groupSkillsByRepo(filteredItems, state.skillSortBy)
      : [];
    const toggleableFiltered = filteredItems.filter((it) => it && it.canToggle);
    const selectedFiltered = toggleableFiltered.filter((it) => state.selectedIds.has(it.id));

    const toolbar = doc.createElement('div');
    toolbar.id = 'agy-custom-filter-bar';
    toolbar.className = 'cc-toolbar-row';

    const scopeSeg = doc.createElement('div');
    scopeSeg.id = 'agy-custom-scope-tabs';
    scopeSeg.className = 'cc-segmented';
    scopeSeg.setAttribute('role', 'tablist');
    for (const sOpt of [
      { id: 'all', label: t('filter.allScope', { count: scopeCounts.all }) },
      { id: 'global', label: t('filter.globalScope', { count: scopeCounts.global }) },
      { id: 'workspace', label: t('filter.workspaceScope', { count: scopeCounts.workspace }) }
    ]) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      const active = state.scopeFilter === sOpt.id;
      btn.className = active ? 'cc-seg-btn active' : 'cc-seg-btn';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      btn.setAttribute('data-custom-scope', sOpt.id);
      btn.setAttribute('data-active', active ? 'true' : 'false');
      btn.textContent = sOpt.label;
      btn.addEventListener('click', () => {
        state.scopeFilter = sOpt.id;
        state.confirmUninstallId = null;
        renderAll();
      });
      scopeSeg.appendChild(btn);
    }

    const searchWrap = doc.createElement('div');
    searchWrap.className = 'cc-search-wrap';
    searchWrap.appendChild(createIconEl(doc, ICONS.search, 'cc-search-icon'));
    const searchInput = doc.createElement('input');
    searchInput.type = 'text';
    searchInput.id = 'agy-custom-search-input';
    searchInput.className = 'cc-input cc-search-input';
    searchInput.setAttribute('aria-label', t('filter.searchPlaceholder'));
    searchInput.placeholder = t('filter.searchPlaceholder');
    searchInput.value = state.searchQuery;
    searchInput.addEventListener('input', () => {
      state.searchQuery = String(searchInput.value || '');
      renderAll();
    });
    searchWrap.appendChild(searchInput);

    toolbar.appendChild(scopeSeg);
    toolbar.appendChild(searchWrap);
    assetsSec.appendChild(toolbar);

    const typeRow = doc.createElement('div');
    typeRow.id = 'agy-custom-type-chips';
    typeRow.className = 'cc-type-chips';
    for (const kindKey of ['all', 'skills', 'rules', 'hooks', 'mcp', 'plugins', 'agents']) {
      const chip = doc.createElement('button');
      chip.type = 'button';
      const active = state.typeFilter === kindKey;
      chip.className = 'cc-filter-chip';
      chip.setAttribute('data-custom-type', kindKey);
      chip.setAttribute('data-active', active ? 'true' : 'false');
      chip.setAttribute('aria-pressed', active ? 'true' : 'false');
      chip.textContent = `${t(`kind.${kindKey}`)} (${typeCounts[kindKey] || 0})`;
      chip.addEventListener('click', () => {
        state.typeFilter = kindKey;
        state.confirmUninstallId = null;
        renderAll();
      });
      typeRow.appendChild(chip);
    }
    assetsSec.appendChild(typeRow);

    // Status filter (All / Enabled / Disabled) + Batch Selection Actions
    const subToolbar = doc.createElement('div');
    subToolbar.id = 'agy-custom-status-batch-bar';
    subToolbar.className = 'cc-subtoolbar-row';

    const statusSeg = doc.createElement('div');
    statusSeg.id = 'agy-custom-status-tabs';
    statusSeg.className = 'cc-segmented';
    statusSeg.setAttribute('role', 'tablist');
    for (const stOpt of [
      { id: 'all', label: t('filter.statusAll', { count: statusCounts.all }) },
      { id: 'enabled', label: t('filter.statusEnabled', { count: statusCounts.enabled }) },
      { id: 'disabled', label: t('filter.statusDisabled', { count: statusCounts.disabled }) }
    ]) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      const active = state.statusFilter === stOpt.id;
      btn.className = active ? 'cc-seg-btn active' : 'cc-seg-btn';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      btn.setAttribute('data-custom-status', stOpt.id);
      btn.setAttribute('data-active', active ? 'true' : 'false');
      btn.textContent = stOpt.label;
      btn.addEventListener('click', () => {
        state.statusFilter = stOpt.id;
        renderAll();
      });
      statusSeg.appendChild(btn);
    }
    subToolbar.appendChild(statusSeg);

    if (toggleableFiltered.length > 0) {
      const batchBar = doc.createElement('div');
      batchBar.id = 'agy-custom-batch-bar';
      batchBar.className = 'cc-batch-bar';

      const allSelected = selectedFiltered.length === toggleableFiltered.length && toggleableFiltered.length > 0;
      const selAllBtn = doc.createElement('button');
      selAllBtn.type = 'button';
      selAllBtn.id = 'agy-custom-batch-select-all';
      selAllBtn.className = 'cc-btn cc-btn-compact';
      selAllBtn.textContent = allSelected ? t('batch.deselectAll') : t('batch.selectAll');
      selAllBtn.addEventListener('click', () => {
        if (allSelected) {
          for (const it of toggleableFiltered) state.selectedIds.delete(it.id);
        } else {
          for (const it of toggleableFiltered) state.selectedIds.add(it.id);
        }
        renderAll();
      });
      batchBar.appendChild(selAllBtn);

      if (selectedFiltered.length > 0) {
        const cntSpan = doc.createElement('span');
        cntSpan.className = 'cc-batch-count';
        cntSpan.textContent = t('batch.selectedCount', { count: selectedFiltered.length });
        batchBar.appendChild(cntSpan);

        const enBtn = doc.createElement('button');
        enBtn.type = 'button';
        enBtn.id = 'agy-custom-batch-enable';
        enBtn.className = 'cc-btn cc-btn-compact cc-btn-primary';
        enBtn.disabled = Boolean(state.busyId) || !hasBridge;
        enBtn.textContent = t('batch.enableSelected');
        enBtn.addEventListener('click', () => handlers.onBatchToggle(selectedFiltered, true));
        batchBar.appendChild(enBtn);

        const disBtn = doc.createElement('button');
        disBtn.type = 'button';
        disBtn.id = 'agy-custom-batch-disable';
        disBtn.className = 'cc-btn cc-btn-compact';
        disBtn.disabled = Boolean(state.busyId) || !hasBridge;
        disBtn.textContent = t('batch.disableSelected');
        disBtn.addEventListener('click', () => handlers.onBatchToggle(selectedFiltered, false));
        batchBar.appendChild(disBtn);
      }

      subToolbar.appendChild(batchBar);
    }
    assetsSec.appendChild(subToolbar);

    if (isSkillsTab) {
      const skillsBar = doc.createElement('div');
      skillsBar.id = 'agy-custom-skills-controls';
      skillsBar.className = 'cc-skills-controls';

      const sortGroup = doc.createElement('div');
      sortGroup.className = 'cc-skills-sort-group';

      const sortLbl = doc.createElement('span');
      sortLbl.className = 'cc-skills-sort-label';
      sortLbl.textContent = t('skills.sortLabel');
      sortGroup.appendChild(sortLbl);

      const sortSeg = doc.createElement('div');
      sortSeg.id = 'agy-custom-skills-sort';
      sortSeg.className = 'cc-segmented';
      sortSeg.setAttribute('role', 'group');
      sortSeg.setAttribute('aria-label', t('skills.sortLabel'));
      for (const opt of [
        { id: 'name', label: t('skills.sortName') },
        { id: 'repo', label: t('skills.sortRepo') },
        { id: 'tokens', label: t('skills.sortTokens') }
      ]) {
        const btn = doc.createElement('button');
        btn.type = 'button';
        const active = state.skillSortBy === opt.id;
        btn.className = active ? 'cc-seg-btn active' : 'cc-seg-btn';
        btn.setAttribute('data-skill-sort', opt.id);
        btn.setAttribute('data-active', active ? 'true' : 'false');
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        btn.textContent = opt.label;
        btn.addEventListener('click', () => {
          if (state.skillSortBy === opt.id) return;
          state.skillSortBy = opt.id;
          renderAll();
        });
        sortSeg.appendChild(btn);
      }
      sortGroup.appendChild(sortSeg);
      skillsBar.appendChild(sortGroup);

      const viewActions = doc.createElement('div');
      viewActions.className = 'cc-skills-view-actions';

      const groupBtn = doc.createElement('button');
      groupBtn.type = 'button';
      groupBtn.id = 'agy-custom-skills-group-repo';
      groupBtn.className = 'cc-filter-chip cc-skills-group-toggle';
      groupBtn.setAttribute('data-active', state.skillGroupByRepo ? 'true' : 'false');
      groupBtn.setAttribute('aria-pressed', state.skillGroupByRepo ? 'true' : 'false');
      groupBtn.appendChild(createIconEl(doc, ICONS.gitRepo));
      const gLbl = doc.createElement('span');
      gLbl.textContent = t('skills.groupByRepo');
      groupBtn.appendChild(gLbl);
      groupBtn.addEventListener('click', () => {
        state.skillGroupByRepo = !state.skillGroupByRepo;
        renderAll();
      });
      viewActions.appendChild(groupBtn);

      if (state.skillGroupByRepo && skillRepoGroups.length >= 2) {
        const allCollapsed = skillRepoGroups.every((g) => state.collapsedSkillRepos.has(g.key));
        const toggleAllBtn = doc.createElement('button');
        toggleAllBtn.type = 'button';
        toggleAllBtn.id = 'agy-custom-skills-toggle-all-repos';
        toggleAllBtn.className = 'cc-btn cc-btn-compact';
        toggleAllBtn.textContent = allCollapsed ? t('skills.expandAllRepos') : t('skills.collapseAllRepos');
        toggleAllBtn.addEventListener('click', () => {
          if (allCollapsed) {
            state.collapsedSkillRepos.clear();
          } else {
            for (const g of skillRepoGroups) state.collapsedSkillRepos.add(g.key);
          }
          renderAll();
        });
        viewActions.appendChild(toggleAllBtn);
      }

      skillsBar.appendChild(viewActions);
      assetsSec.appendChild(skillsBar);
    }

    if (state.scopeFilter === 'workspace') {
      const wsBanner = doc.createElement('div');
      wsBanner.id = 'agy-custom-workspace-banner';
      wsBanner.className = 'cc-ws-banner';
      const wTitle = doc.createElement('span');
      wTitle.className = 'cc-ws-banner-title';
      wTitle.textContent = state.workspaceName
        ? t('workspace.bannerTitle', { name: state.workspaceName })
        : t('workspace.bannerNone');
      wsBanner.appendChild(wTitle);
      if (state.workspacePath) {
        const wPath = doc.createElement('span');
        wPath.className = 'cc-ws-banner-path';
        wPath.textContent = `${state.workspacePath}/.agents/`;
        wsBanner.appendChild(wPath);
      }
      assetsSec.appendChild(wsBanner);
    }

    if (state.loading && !state.loaded) {
      const loadCard = doc.createElement('div');
      loadCard.className = 'cc-card';
      const msg = doc.createElement('div');
      msg.className = 'cc-empty-box';
      msg.setAttribute('role', 'status');
      msg.setAttribute('aria-live', 'polite');
      const sp = doc.createElement('span');
      sp.className = 'cc-spinner';
      sp.setAttribute('aria-hidden', 'true');
      const mTxt = doc.createElement('span');
      mTxt.className = 'cc-section-desc';
      mTxt.textContent = t('empty.scanning');
      msg.appendChild(sp);
      msg.appendChild(mTxt);
      loadCard.appendChild(msg);
      assetsSec.appendChild(loadCard);
    } else if (filteredItems.length === 0) {
      const emptyCard = doc.createElement('div');
      emptyCard.id = 'agy-custom-empty-state';
      emptyCard.className = 'cc-card';
      const box = doc.createElement('div');
      box.className = 'cc-empty-box';
      const et = doc.createElement('div');
      et.className = 'cc-section-title';
      et.textContent = state.searchQuery
        ? t('empty.noSearchMatch', { query: state.searchQuery })
        : (state.scopeFilter === 'workspace' ? t('empty.workspaceEmpty') : t('empty.filterEmpty'));
      const ed = doc.createElement('div');
      ed.className = 'cc-section-desc';
      ed.textContent = state.scopeFilter === 'workspace'
        ? t('empty.workspaceGuide')
        : t('empty.defaultGuide');
      box.appendChild(et);
      box.appendChild(ed);
      if (state.searchQuery) {
        const actions = doc.createElement('div');
        actions.className = 'cc-empty-actions';
        const clearBtn = doc.createElement('button');
        clearBtn.type = 'button';
        clearBtn.id = 'agy-custom-clear-search-btn';
        clearBtn.className = 'cc-btn cc-btn-compact';
        clearBtn.textContent = t('empty.clearSearch');
        clearBtn.addEventListener('click', () => {
          state.searchQuery = '';
          renderAll();
        });
        actions.appendChild(clearBtn);
        box.appendChild(actions);
      }
      emptyCard.appendChild(box);
      assetsSec.appendChild(emptyCard);
    } else if (isSkillsTab && state.skillGroupByRepo) {
      const groupsWrap = doc.createElement('div');
      groupsWrap.id = 'agy-custom-repo-groups';
      groupsWrap.className = 'cc-repo-groups';

      for (const grp of skillRepoGroups) {
        const collapsed = state.collapsedSkillRepos.has(grp.key);
        const groupSec = doc.createElement('section');
        groupSec.className = 'cc-repo-group';
        groupSec.setAttribute('data-repo-group', grp.key);
        groupSec.setAttribute('data-collapsed', collapsed ? 'true' : 'false');

        const head = doc.createElement('div');
        head.className = 'cc-repo-group-head';

        const toggleBtn = doc.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = 'cc-repo-group-toggle';
        toggleBtn.setAttribute('data-repo-group-toggle', grp.key);
        toggleBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');

        const titleRow = doc.createElement('div');
        titleRow.className = 'cc-repo-group-title-row';
        titleRow.appendChild(createIconEl(doc, ICONS.chevronDown, 'cc-repo-chevron'));
        titleRow.appendChild(createIconEl(doc, ICONS.gitRepo, 'cc-repo-icon'));

        const nameSpan = doc.createElement('span');
        nameSpan.className = grp.repo ? 'cc-repo-group-name' : 'cc-repo-group-name cc-repo-group-name-unassigned';
        nameSpan.textContent = grp.repo || t('skills.unassignedRepo');
        nameSpan.setAttribute('title', grp.repo || t('skills.unassignedRepo'));
        titleRow.appendChild(nameSpan);

        const metaWrap = doc.createElement('div');
        metaWrap.className = 'cc-repo-group-meta';
        const cntChip = doc.createElement('span');
        cntChip.className = 'cc-chip';
        cntChip.setAttribute('data-tone', 'accent');
        cntChip.textContent = grp.enabledCount < grp.items.length
          ? t('skills.repoEnabledRatio', { enabled: grp.enabledCount, total: grp.items.length })
          : t('skills.repoCount', { count: grp.items.length });
        metaWrap.appendChild(cntChip);

        const tokChip = doc.createElement('span');
        tokChip.className = 'cc-chip';
        tokChip.textContent = t('skills.repoTokens', { count: formatNumber(grp.totalTokens) });
        metaWrap.appendChild(tokChip);
        titleRow.appendChild(metaWrap);
        toggleBtn.appendChild(titleRow);

        const repoSummary = summarizeRepoGroup(grp, t);
        if (repoSummary) {
          const descEl = doc.createElement('div');
          descEl.className = 'cc-repo-group-desc';
          descEl.setAttribute('data-repo-group-desc', grp.key);
          descEl.setAttribute('title', repoSummary);
          descEl.textContent = repoSummary;
          toggleBtn.appendChild(descEl);
        }

        toggleBtn.addEventListener('click', () => {
          if (state.collapsedSkillRepos.has(grp.key)) {
            state.collapsedSkillRepos.delete(grp.key);
          } else {
            state.collapsedSkillRepos.add(grp.key);
          }
          renderAll();
        });
        head.appendChild(toggleBtn);

        const groupToggleables = grp.items.filter((it) => it && it.canToggle);
        if (groupToggleables.length > 0) {
          const allGrpSelected = groupToggleables.every((it) => state.selectedIds.has(it.id));
          const selBtn = doc.createElement('button');
          selBtn.type = 'button';
          selBtn.className = 'cc-btn cc-btn-compact cc-repo-group-select';
          selBtn.setAttribute('data-repo-group-select', grp.key);
          selBtn.textContent = allGrpSelected ? t('skills.deselectRepoGroup') : t('skills.selectRepoGroup');
          selBtn.addEventListener('click', () => {
            if (allGrpSelected) {
              for (const it of groupToggleables) state.selectedIds.delete(it.id);
            } else {
              for (const it of groupToggleables) state.selectedIds.add(it.id);
            }
            renderAll();
          });
          head.appendChild(selBtn);
        }

        groupSec.appendChild(head);

        if (!collapsed) {
          const body = doc.createElement('div');
          body.className = 'cc-repo-group-body';
          const grid = doc.createElement('div');
          grid.className = 'cc-grid';
          for (const item of grp.items) {
            grid.appendChild(renderAssetCard(item, handlers, { hideRepoBadge: true }));
          }
          body.appendChild(grid);
          groupSec.appendChild(body);
        }

        groupsWrap.appendChild(groupSec);
      }

      assetsSec.appendChild(groupsWrap);
    } else {
      const grid = doc.createElement('div');
      grid.id = 'agy-custom-asset-grid';
      grid.className = 'cc-grid';
      for (const item of filteredItems) {
        grid.appendChild(renderAssetCard(item, handlers));
      }
      assetsSec.appendChild(grid);
    }

    inner.appendChild(assetsSec);
    scroll.appendChild(inner);
    mountEl.appendChild(scroll);

    if (prevScrollTop > 0) {
      try { scroll.scrollTop = prevScrollTop; } catch {}
    }
    if (restoreSearchFocus && typeof searchInput.focus === 'function') {
      try {
        searchInput.focus();
        if (searchSelStart !== null && typeof searchInput.setSelectionRange === 'function') {
          searchInput.setSelectionRange(searchSelStart, searchSelEnd ?? searchSelStart);
        }
      } catch {}
    }

    renderInstallModal(rootShadow, handlers);
    renderViewerModal(rootShadow, handlers);
    renderMcpEditorModal(rootShadow, handlers);
    renderMcpDetailsModal(rootShadow);
  }

  function renderPopover() {
    if (!popoverNode) return;
    clearNode(popoverNode);

    const hasBridge = typeof ctx?.bridge?.post === 'function';
    const wrap = doc.createElement('div');
    wrap.className = 'agy-cc-pop';

    const mainBudget = state.budgets.customizations;
    const rulesBudget = state.budgets.rules;
    const pct = clampPct((mainBudget.used / Math.max(1, mainBudget.limit)) * 100);
    const tone = resolveBudgetTone(mainBudget);
    const rulesPct = clampPct((rulesBudget.used / Math.max(1, rulesBudget.limit)) * 100);
    const rulesTone = resolveBudgetTone(rulesBudget);
    const stats = computePopoverStats(state.items, state.budgets);

    // Header bar: active workspace + enabled summary
    const headerBar = doc.createElement('div');
    headerBar.className = 'agy-cc-pop-header-bar';
    const wsSpan = doc.createElement('span');
    wsSpan.className = 'agy-cc-pop-ws';
    wsSpan.setAttribute('data-pop-workspace', state.workspaceName || '');
    wsSpan.textContent = state.workspaceName
      ? t('workspace.chip', { name: state.workspaceName })
      : t('workspace.bannerNone');
    headerBar.appendChild(wsSpan);

    if (state.loaded && stats.total > 0) {
      const activePill = doc.createElement('span');
      activePill.className = 'agy-cc-pop-active-pill';
      activePill.setAttribute('data-pop-active-summary', `${stats.active}/${stats.total}`);
      activePill.textContent = t('popover.activeRatio', { active: stats.active, total: stats.total });
      headerBar.appendChild(activePill);
    }
    wrap.appendChild(headerBar);

    // Error alert (if scan failed)
    if (state.scanError) {
      const errBox = doc.createElement('div');
      errBox.className = 'agy-cc-pop-error-bar';
      errBox.setAttribute('data-pop-state', 'error');
      const errMsg = doc.createElement('span');
      errMsg.className = 'agy-cc-pop-error-text';
      errMsg.textContent = t('popover.error', { error: state.scanError });
      errBox.appendChild(errMsg);
      if (hasBridge) {
        const retryBtn = doc.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'agy-cc-pop-retry-btn';
        retryBtn.setAttribute('data-pop-retry', '1');
        retryBtn.disabled = Boolean(state.loading);
        retryBtn.textContent = t('popover.retry');
        retryBtn.addEventListener('click', () => { void fetchScan({ forceRefresh: true }); });
        errBox.appendChild(retryBtn);
      }
      wrap.appendChild(errBox);
    }

    if (state.loading && !state.loaded) {
      const loadBox = doc.createElement('div');
      loadBox.className = 'agy-cc-pop-state';
      loadBox.setAttribute('data-pop-state', 'loading');
      loadBox.textContent = t('popover.loading');
      wrap.appendChild(loadBox);
    } else if (!state.loaded && state.scanError) {
      // Error box already shown above; keep compact with open button below
    } else {
      // Budget summary card: main context pool + rules independent pool + scope/excluded mini grid
      const summary = doc.createElement('div');
      summary.className = 'agy-cc-pop-summary';

      const meta = doc.createElement('div');
      meta.className = 'agy-cc-pop-meta';
      const mLbl = doc.createElement('span');
      mLbl.textContent = t('popover.budget');
      const mVal = doc.createElement('span');
      mVal.className = 'agy-cc-pop-val';
      mVal.textContent = `${formatNumber(mainBudget.used)} / ${formatNumber(mainBudget.limit)} (${pct}%)`;
      meta.appendChild(mLbl);
      meta.appendChild(mVal);

      const track = doc.createElement('div');
      track.className = 'agy-cc-pop-track';
      const fill = doc.createElement('div');
      fill.className = 'agy-cc-pop-fill';
      fill.setAttribute('data-tone', tone);
      fill.style.setProperty('width', `${Math.min(100, pct)}%`);
      track.appendChild(fill);

      summary.appendChild(meta);
      summary.appendChild(track);

      // Rules independent budget sub-row
      const rulesRow = doc.createElement('div');
      rulesRow.className = 'agy-cc-pop-rules-budget';
      rulesRow.setAttribute('data-pop-stats', 'rules-budget');
      const rMeta = doc.createElement('div');
      rMeta.className = 'agy-cc-pop-sub-meta';
      const rLbl = doc.createElement('span');
      rLbl.textContent = t('popover.rulesBudget');
      const rVal = doc.createElement('span');
      rVal.className = 'agy-cc-pop-sub-val';
      rVal.textContent = `${formatNumber(rulesBudget.used)} / ${formatNumber(rulesBudget.limit)} (${rulesPct}%)`;
      rMeta.appendChild(rLbl);
      rMeta.appendChild(rVal);
      const rTrack = doc.createElement('div');
      rTrack.className = 'agy-cc-pop-sub-track';
      const rFill = doc.createElement('div');
      rFill.className = 'agy-cc-pop-fill';
      rFill.setAttribute('data-tone', rulesTone);
      rFill.style.setProperty('width', `${Math.min(100, rulesPct)}%`);
      rTrack.appendChild(rFill);
      rulesRow.appendChild(rMeta);
      rulesRow.appendChild(rTrack);
      summary.appendChild(rulesRow);

      const miniGrid = doc.createElement('div');
      miniGrid.className = 'agy-cc-pop-mini-grid';
      for (const cInfo of [
        { key: 'global', l: t('popover.global'), v: `${stats.global}`, tone: '' },
        { key: 'workspace', l: t('popover.workspace'), v: `${stats.workspace}`, tone: '' },
        { key: 'excluded', l: t('popover.excluded'), v: `${stats.excludedTotal}`, tone: stats.excludedTotal > 0 ? 'danger' : '' }
      ]) {
        const cell = doc.createElement('div');
        cell.className = 'agy-cc-pop-mini-cell';
        cell.setAttribute('data-pop-kpi', cInfo.key);
        if (cInfo.tone) cell.setAttribute('data-tone', cInfo.tone);
        const l = doc.createElement('span');
        l.className = 'agy-cc-pop-mini-label';
        l.textContent = cInfo.l;
        const v = doc.createElement('span');
        v.className = 'agy-cc-pop-mini-value';
        v.textContent = cInfo.v;
        cell.appendChild(l);
        cell.appendChild(v);
        miniGrid.appendChild(cell);
      }

      summary.appendChild(miniGrid);
      wrap.appendChild(summary);

      if (stats.total === 0) {
        const emptyBox = doc.createElement('div');
        emptyBox.className = 'agy-cc-pop-state';
        emptyBox.setAttribute('data-pop-state', 'empty');
        emptyBox.textContent = t('popover.empty');
        wrap.appendChild(emptyBox);
      } else {
        // Section 1: Asset Breakdown (6 kinds: active/total)
        const kindSec = doc.createElement('div');
        kindSec.className = 'agy-cc-pop-section';
        kindSec.setAttribute('data-pop-stats', 'kinds');
        const kindTitle = doc.createElement('div');
        kindTitle.className = 'agy-cc-pop-sec-title';
        kindTitle.textContent = t('popover.assetBreakdown');
        kindSec.appendChild(kindTitle);

        const kindGrid = doc.createElement('div');
        kindGrid.className = 'agy-cc-pop-kind-grid';
        for (const kStat of stats.kinds) {
          const cell = doc.createElement('div');
          cell.className = 'agy-cc-pop-kind-cell';
          cell.setAttribute('data-pop-kind', kStat.kind);
          if (kStat.total === 0) cell.setAttribute('data-empty', 'true');
          const kLbl = doc.createElement('span');
          kLbl.className = 'agy-cc-pop-kind-label';
          kLbl.textContent = t(`kind.${kStat.kind}`);
          const kVal = doc.createElement('span');
          kVal.className = 'agy-cc-pop-kind-value';
          kVal.textContent = `${kStat.active}/${kStat.total}`;
          cell.appendChild(kLbl);
          cell.appendChild(kVal);
          kindGrid.appendChild(cell);
        }
        kindSec.appendChild(kindGrid);
        wrap.appendChild(kindSec);

        // Section 2: MCP Server & Tools Overview (shown when MCP items exist)
        if (stats.mcp.serversTotal > 0) {
          const mcpSec = doc.createElement('div');
          mcpSec.className = 'agy-cc-pop-section';
          mcpSec.setAttribute('data-pop-stats', 'mcp');
          const mcpTitle = doc.createElement('div');
          mcpTitle.className = 'agy-cc-pop-sec-title';
          mcpTitle.textContent = t('popover.mcpOverview');
          mcpSec.appendChild(mcpTitle);

          const mcpGrid = doc.createElement('div');
          mcpGrid.className = 'agy-cc-pop-mcp-grid';
          for (const mCell of [
            {
              key: 'servers',
              l: t('popover.mcpServers'),
              v: `${stats.mcp.serversActive}/${stats.mcp.serversTotal}`,
              sub: ''
            },
            {
              key: 'tools',
              l: t('popover.mcpTools'),
              v: `${formatNumber(stats.mcp.toolsTotal)}`,
              sub: stats.mcp.toolsExcluded > 0 ? t('popover.mcpToolsExcluded', { count: stats.mcp.toolsExcluded }) : ''
            },
            {
              key: 'split',
              l: t('popover.mcpToolSplit'),
              v: `${stats.mcp.toolsEager} / ${stats.mcp.toolsLazy}`,
              sub: ''
            }
          ]) {
            const cell = doc.createElement('div');
            cell.className = 'agy-cc-pop-mini-cell';
            cell.setAttribute('data-pop-mcp-kpi', mCell.key);
            if (mCell.sub) cell.setAttribute('data-tone', 'danger');
            const l = doc.createElement('span');
            l.className = 'agy-cc-pop-mini-label';
            l.textContent = mCell.l;
            const v = doc.createElement('span');
            v.className = 'agy-cc-pop-mini-value';
            v.textContent = mCell.v;
            cell.appendChild(l);
            cell.appendChild(v);
            if (mCell.sub) {
              const s = doc.createElement('span');
              s.className = 'agy-cc-pop-mini-sub';
              s.textContent = mCell.sub;
              cell.appendChild(s);
            }
            mcpGrid.appendChild(cell);
          }
          mcpSec.appendChild(mcpGrid);
          wrap.appendChild(mcpSec);
        }

        // Section 3: Incremental MCP Tool Call Counts (from host telemetry channel)
        const callStats = state.mcpCallStats || { totalCalls: 0, uniqueTools: 0, topTools: [] };
        const callSec = doc.createElement('div');
        callSec.className = 'agy-cc-pop-section';
        callSec.setAttribute('data-pop-stats', 'mcp-calls');
        const callHead = doc.createElement('div');
        callHead.className = 'agy-cc-pop-sec-head';
        const callTitle = doc.createElement('div');
        callTitle.className = 'agy-cc-pop-sec-title';
        callTitle.textContent = t('popover.mcpCallsTitle');
        callHead.appendChild(callTitle);
        if (callStats.totalCalls > 0) {
          const totalBadge = doc.createElement('span');
          totalBadge.className = 'agy-cc-pop-sec-meta';
          totalBadge.setAttribute('data-pop-mcp-calls-total', String(callStats.totalCalls));
          totalBadge.textContent = t('popover.mcpCallsTotal', { count: formatNumber(callStats.totalCalls) });
          callHead.appendChild(totalBadge);
        }
        callSec.appendChild(callHead);

        if (callStats.topTools.length > 0) {
          const maxCount = Math.max(1, callStats.topTools[0].count || 1);
          const callList = doc.createElement('div');
          callList.className = 'agy-cc-pop-top-list';
          for (const entry of callStats.topTools.slice(0, 5)) {
            const itemRow = doc.createElement('div');
            itemRow.className = 'agy-cc-pop-top-item';
            itemRow.setAttribute('data-pop-mcp-call-item', entry.key);

            const line = doc.createElement('div');
            line.className = 'agy-cc-pop-top-line';
            const left = doc.createElement('div');
            left.className = 'agy-cc-pop-top-left';
            const nameEl = doc.createElement('span');
            nameEl.className = 'agy-cc-pop-top-name';
            nameEl.setAttribute('title', entry.rawToolName || entry.toolName);
            nameEl.textContent = entry.toolName;
            left.appendChild(nameEl);
            if (entry.serverName) {
              const tagEl = doc.createElement('span');
              tagEl.className = 'agy-cc-pop-top-tag';
              tagEl.textContent = entry.serverName;
              left.appendChild(tagEl);
            }

            const countEl = doc.createElement('span');
            countEl.className = 'agy-cc-pop-top-tok';
            countEl.textContent = t('popover.mcpCallsCount', { count: formatNumber(entry.count) });
            line.appendChild(left);
            line.appendChild(countEl);

            const barTrack = doc.createElement('div');
            barTrack.className = 'agy-cc-pop-sub-track';
            const barFill = doc.createElement('div');
            barFill.className = 'agy-cc-pop-fill';
            const widthPct = Math.min(100, Math.max(6, Math.round((entry.count / maxCount) * 100)));
            barFill.style.setProperty('width', `${widthPct}%`);
            barTrack.appendChild(barFill);

            itemRow.appendChild(line);
            itemRow.appendChild(barTrack);
            callList.appendChild(itemRow);
          }
          callSec.appendChild(callList);
        } else {
          const emptyCalls = doc.createElement('div');
          emptyCalls.className = 'agy-cc-pop-inline-empty';
          emptyCalls.setAttribute('data-pop-mcp-calls-empty', '1');
          emptyCalls.textContent = t('popover.mcpCallsEmpty');
          callSec.appendChild(emptyCalls);
        }
        wrap.appendChild(callSec);
      }
    }

    const openBtn = doc.createElement('button');
    openBtn.type = 'button';
    openBtn.id = 'agy-custom-pop-open-center';
    openBtn.className = 'ag-btn ag-btn-primary agy-cc-pop-open-btn';
    openBtn.textContent = t('action.openCenter');
    openBtn.addEventListener('click', () => { void openCenter(); });
    wrap.appendChild(openBtn);

    popoverNode.appendChild(wrap);
  }

  function renderAll() {
    if (disposed) return;
    applyThemeToRoots();
    syncNativeToggleSwitchVisual();
    if (state.nativeAttached && settings.viewMode === 'enhanced' && enhancedShadow) {
      renderCenterInto(enhancedShadow, '[data-role="enhanced-mount"]', 'replace-native');
      if (nativeHostContainerEl) applyEnhancedLayoutVars(nativeHostContainerEl);
    } else if (state.nativeAttached && settings.viewMode === 'native' && nativeHostContainerEl) {
      syncNativeToggleAnchor(nativeHostContainerEl);
    }
    if (state.standaloneOpen && standaloneShadow) {
      standaloneShadow.querySelector?.('[role="dialog"]')?.setAttribute?.('aria-label', t('title'));
      renderCenterInto(standaloneShadow, '[data-role="standalone-mount"]', 'standalone-page');
    }
    renderPopover();
    updateTopbarUnit();
  }

  // Event & Route Listeners
  let navTimerFast = null;
  let navTimerSlow = null;
  const clearNavTimers = () => {
    if (navTimerFast !== null) {
      clearTimeout(navTimerFast);
      navTimerFast = null;
    }
    if (navTimerSlow !== null) {
      clearTimeout(navTimerSlow);
      navTimerSlow = null;
    }
  };
  const onRouteSignal = () => {
    if (disposed) return;
    syncNativeReplacement();
  };
  const onNavClickCapture = (ev) => {
    if (disposed) return;
    if (ev?.target && isInsideOwnElement(ev.target)) return;
    if (typeof ev?.composedPath === 'function') {
      try {
        const path = ev.composedPath();
        if (Array.isArray(path) && path.some((node) => node && isInsideOwnElement(node))) return;
      } catch {}
    }
    clearNavTimers();
    navTimerFast = setTimeout(() => {
      navTimerFast = null;
      if (!disposed) syncNativeReplacement();
    }, 30);
    if (typeof navTimerFast?.unref === 'function') navTimerFast.unref();
    navTimerSlow = setTimeout(() => {
      navTimerSlow = null;
      if (!disposed) syncNativeReplacement();
    }, 180);
    if (typeof navTimerSlow?.unref === 'function') navTimerSlow.unref();
  };
  const onKeyDown = (ev) => {
    if (disposed) return;
    if (ev?.key === 'Tab') {
      const rootShadow = state.standaloneOpen ? standaloneShadow : enhancedShadow;
      const topModal = rootShadow?.querySelector?.('#agy-custom-mcp-details-modal')
        || rootShadow?.querySelector?.('#agy-custom-mcp-modal')
        || rootShadow?.querySelector?.('#agy-custom-viewer-modal')
        || rootShadow?.querySelector?.('#agy-custom-install-modal')
        || null;
      if (topModal) {
        const focusables = getFocusableInDialog(topModal);
        if (focusables.length > 0) {
          const active = rootShadow?.activeElement || doc?.activeElement || null;
          const idx = focusables.indexOf(active);
          if (ev.shiftKey) {
            if (idx <= 0) {
              ev.preventDefault?.();
              try { focusables[focusables.length - 1].focus(); } catch {}
            }
          } else if (idx === -1 || idx >= focusables.length - 1) {
            ev.preventDefault?.();
            try { focusables[0].focus(); } catch {}
          }
        }
      }
      return;
    }
    if (ev?.key !== 'Escape') return;
    if (state.mcpDetailsModal) {
      state.mcpDetailsModal = null;
      renderAll();
      return;
    }
    if (state.mcpEditorModal) {
      state.mcpEditorModal = null;
      renderAll();
      return;
    }
    if (state.viewerModal) {
      state.viewerModal = null;
      renderAll();
      return;
    }
    if (state.installModal) {
      state.installModal = null;
      renderAll();
      return;
    }
    if (state.standaloneOpen) {
      closeCenter();
    }
  };
  if (typeof win?.addEventListener === 'function') {
    win.addEventListener('popstate', onRouteSignal);
    win.addEventListener('hashchange', onRouteSignal);
    activeDisposers.push(() => {
      try { win.removeEventListener('popstate', onRouteSignal); } catch {}
      try { win.removeEventListener('hashchange', onRouteSignal); } catch {}
    });
  }
  if (typeof doc?.addEventListener === 'function') {
    doc.addEventListener('keydown', onKeyDown);
    doc.addEventListener('click', onNavClickCapture, true);
    activeDisposers.push(() => {
      clearNavTimers();
      try { doc.removeEventListener('keydown', onKeyDown); } catch {}
      try { doc.removeEventListener('click', onNavClickCapture, true); } catch {}
    });
  }

  let mutTimer = null;
  const scheduleDomSync = () => {
    if (disposed || mutTimer !== null) return;
    mutTimer = setTimeout(() => {
      mutTimer = null;
      if (disposed) return;
      const bodyTheme = resolveThemeMode(null, doc);
      if (bodyTheme !== activeTheme && !ctx?.state?.get?.('state:host.theme@1')) {
        activeTheme = bodyTheme;
        applyThemeToRoots();
      }
      syncNativeReplacement();
    }, 60);
    if (typeof mutTimer?.unref === 'function') mutTimer.unref();
  };

  if (typeof ctx?.events?.on === 'function' && doc?.documentElement?.getAttribute?.('data-agy-shared-dom-signal') === '1') {
    const stopDomMutSub = ctx.events.on('host:dom-mutated@1', (/** @type {any} */ info) => {
      if (info?.structural) scheduleDomSync();
    });
    activeDisposers.push(stopDomMutSub);
    if (typeof MutationObserver === 'function' && doc.body) {
      domObserver = new MutationObserver(() => {
        scheduleDomSync();
      });
      try {
        domObserver.observe(doc.body, { attributes: true, subtree: false, attributeFilter: ['class'] });
      } catch {}
    }
    activeDisposers.push(() => {
      if (mutTimer !== null) {
        clearTimeout(mutTimer);
        mutTimer = null;
      }
      try { domObserver?.disconnect?.(); } catch {}
      domObserver = null;
    });
  } else if (typeof MutationObserver === 'function' && doc.body) {
    domObserver = new MutationObserver((records) => {
      if (disposed || mutTimer !== null) return;
      if (Array.isArray(records) && records.length > 0) {
        const hasExternalMutation = records.some((rec) => rec?.target && !isInsideOwnElement(rec.target));
        if (!hasExternalMutation) return;
      }
      scheduleDomSync();
    });
    try {
      domObserver.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    } catch {}
    activeDisposers.push(() => {
      if (mutTimer !== null) {
        clearTimeout(mutTimer);
        mutTimer = null;
      }
      try { domObserver?.disconnect?.(); } catch {}
      domObserver = null;
    });
  }

  if (typeof ctx?.schedule?.every === 'function') {
    const stopPoll = ctx.schedule.every(1200, () => {
      if (!disposed) syncNativeReplacement();
    });
    activeDisposers.push(stopPoll);
  } else {
    syncTimer = setInterval(() => {
      if (!disposed) syncNativeReplacement();
    }, 1200);
    if (typeof syncTimer?.unref === 'function') syncTimer.unref();
    activeDisposers.push(() => {
      clearInterval(syncTimer);
      syncTimer = null;
    });
  }

  // Subscriptions to host theme, locale, settings, and plugin events
  if (typeof ctx?.state?.subscribe === 'function') {
    const unsubLocale = ctx.state.subscribe('state:host.locale@1', (val) => {
      const next = normalizeLocaleTag(extractLocaleFromState(val));
      if (next !== activeLocale) {
        activeLocale = next;
        if (settingsPageHandle && typeof settingsPageHandle.update === 'function') {
          try { void settingsPageHandle.update({ badge: t('settingsEntry.badge') }); } catch {}
        }
        renderAll();
      }
    });
    const unsubTheme = ctx.state.subscribe('state:host.theme@1', (val) => {
      const next = resolveThemeMode(val, doc);
      if (next !== activeTheme) {
        activeTheme = next;
        applyThemeToRoots();
      }
    });
    const unsubSummary = ctx.state.subscribe('state:customizations.summary@1', (/** @type {any} */ val) => {
      if (isPlainObject(val?.mcpCallStats)) {
        state.mcpCallStats = normalizeMcpCallStats(val.mcpCallStats);
        renderPopover();
      }
    });
    activeDisposers.push(unsubLocale, unsubTheme, unsubSummary);
  }

  if (typeof ctx?.settings?.onChange === 'function') {
    const unsubSettings = ctx.settings.onChange(() => {
      const next = readSettings();
      const changed = (
        next.displayMode !== settings.displayMode
        || next.viewMode !== settings.viewMode
        || next.showTopbarUnit !== settings.showTopbarUnit
        || next.tokenBudget !== settings.tokenBudget
        || next.autoProbeMcpTools !== settings.autoProbeMcpTools
      );
      if (!changed) return;
      settings = next;
      syncTopbarRegistration();
      syncNativeReplacement({ skipRender: true });
      renderAll();
    });
    activeDisposers.push(unsubSettings);
  }

  if (typeof ctx?.events?.on === 'function') {
    const unsubOpen = ctx.events.on('customizations:open-center@1', (payload) => {
      void openCenter(isPlainObject(payload) ? payload : {});
    });
    const unsubUpdated = ctx.events.on('customizations:updated@1', () => {
      if (state.nativeAttached || state.standaloneOpen || popoverNode) {
        void fetchScan();
      }
    });
    const unsubMode = ctx.events.on('customizations:display-mode-changed@1', (/** @type {any} */ payload) => {
      if (isPlainObject(payload)) {
        const nextViewMode = payload.viewMode ? (payload.viewMode === 'native' ? 'native' : 'enhanced') : settings.viewMode;
        const nextDisplayMode = payload.displayMode ? (payload.displayMode === 'standalone-page' ? 'standalone-page' : 'replace-native') : settings.displayMode;
        if (nextViewMode === settings.viewMode && nextDisplayMode === settings.displayMode) return;
        settings.viewMode = nextViewMode;
        settings.displayMode = nextDisplayMode;
        syncNativeReplacement({ skipRender: true });
        renderAll();
      }
    });
    activeDisposers.push(unsubOpen, unsubUpdated, unsubMode);
  }

  if (typeof ctx?.services?.provide === 'function') {
    const unprovide = ctx.services.provide('customizations', {
      openCenter: (opts) => openCenter(opts),
      closeCenter: () => closeCenter(),
      setDisplayMode: (mode) => setDisplayMode(mode),
      setViewMode: (mode) => setViewMode(mode),
      refresh: (opts) => fetchScan(opts),
      syncNative: () => syncNativeReplacement(),
      getState: () => ({
        displayMode: settings.displayMode,
        viewMode: settings.viewMode,
        nativeAttached: state.nativeAttached,
        standaloneOpen: state.standaloneOpen,
        itemCount: state.items.length,
        budgets: state.budgets
      })
    });
    if (typeof unprovide === 'function') activeDisposers.push(unprovide);
  }

  function syncSettingsPageRegistration() {
    if (settingsPageHandle || typeof ctx?.settingsPage?.register !== 'function') return;
    try {
      settingsPageHandle = ctx.settingsPage.register({
        id: 'project-customizations-entry',
        target: {
          page: 'project',
          placement: 'afterHeader'
        },
        kind: 'card',
        order: 20,
        iconSvg: ICONS.layers,
        title: {
          'zh-CN': zhCN['settingsEntry.title'],
          en: enUS['settingsEntry.title']
        },
        description: {
          'zh-CN': zhCN['settingsEntry.desc'],
          en: enUS['settingsEntry.desc']
        },
        badge: t('settingsEntry.badge'),
        buttons: [
          {
            id: 'open-enhanced',
            label: {
              'zh-CN': zhCN['settingsEntry.button'],
              en: enUS['settingsEntry.button']
            },
            variant: 'primary',
            iconSvg: ICONS.arrowRight,
            async onClick(clickCtx) {
              const projectFolder = Array.isArray(clickCtx?.page?.projectFolders) && clickCtx.page.projectFolders[0]
                ? String(clickCtx.page.projectFolders[0]).trim()
                : '';
              if (typeof clickCtx?.closeSettings === 'function') {
                try { await clickCtx.closeSettings(); } catch {}
              }
              await openCenter({
                workspacePath: projectFolder || undefined
              });
            }
          }
        ]
      });
    } catch {}
  }

  syncTopbarRegistration();
  syncSettingsPageRegistration();
  syncNativeReplacement();
  if (typeof ctx?.bridge?.post === 'function' && !state.loading && !state.loaded) {
    void fetchScan({ redetectWorkspace: true });
  }

  activeDisposers.push(() => {
    disposed = true;
    detachNativeReplacement();
    if (standaloneOverlayEl?.remove) standaloneOverlayEl.remove();
    standaloneOverlayEl = null;
    standaloneShadow = null;
    enhancedRootEl = null;
    enhancedShadow = null;
    nativeToggleRootEl = null;
    nativeToggleShadow = null;
    if (unitDispose) {
      try { unitDispose(); } catch {}
      unitDispose = null;
    }
    if (popoverHandle) {
      try { popoverHandle.dispose(); } catch {}
      popoverHandle = null;
      popoverNode = null;
    }
    if (settingsPageHandle) {
      try { void settingsPageHandle.dispose(); } catch {}
      settingsPageHandle = null;
    }
  });
}

function dispose() {
  for (const fn of activeDisposers.splice(0)) {
    try { fn(); } catch {}
  }
}

module.exports = {
  mount,
  dispose,
  normalizePayload,
  filterItems,
  sortSkillItems,
  groupSkillsByRepo,
  summarizeRepoGroup,
  resolveBudgetTone,
  getScopeCounts,
  getTypeCounts,
  isCustomizationsRouteActive,
  findNativeCustomizationsContainer,
  findNativeCustomizationsNavTrigger,
  findNativeInstalledAnchor,
  findNativeMarketplaceTab
};
