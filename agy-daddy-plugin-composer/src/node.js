// @ts-check
'use strict';

const {
  BUILTIN_QUICK_POOL,
  DEFAULT_QUICK_ITEMS,
  DEFAULT_OPTIMIZER_SHORTCUT,
  DEFAULT_OPTIMIZER_PROMPT,
  splitSlashDraft,
  buildPromptOptimizeInstruction,
  cleanOptimizedPromptOutput,
  buildOptimizeModelCandidates,
  selectOptimizerCandidates,
  optimizePromptText
} = require('./quick-prompts');
const path = require('node:path');
const {
  collectManualUserMessages,
  buildFrequentPromptsInstruction,
  parseFrequentPromptsResponse
} = require('./frequent-prompts');
const {
  normalizeHandoffEnvelope,
  resolveHighRiskLevel
} = require('./external-agent');

const SCHEMA_SETTING_KEYS = Object.freeze([
  'dispatchMode',
  'showQuickBar',
  'ghostSuggest',
  'arrowUpRecallLastSent',
  'contextAwareQuickItems',
  'autoSummarizeFrequentPrompts',
  'quickItems',
  'showPromptOptimizer',
  'optimizerShortcut',
  'optimizerPrompt',
  'autoAccept',
  'pushHighRiskToApprovalQueue',
  'pushHighRiskWithoutAutoAccept'
]);

const DEFAULT_SETTINGS = Object.freeze({
  dispatchMode: 'queue',
  showQuickBar: true,
  ghostSuggest: true,
  arrowUpRecallLastSent: true,
  contextAwareQuickItems: true,
  autoSummarizeFrequentPrompts: false,
  quickItems: [...DEFAULT_QUICK_ITEMS],
  showPromptOptimizer: true,
  optimizerShortcut: DEFAULT_OPTIMIZER_SHORTCUT,
  optimizerPrompt: DEFAULT_OPTIMIZER_PROMPT,
  autoAccept: false,
  pushHighRiskToApprovalQueue: true,
  pushHighRiskWithoutAutoAccept: false
});

const DEFAULT_QUICK_POOL_STATE = Object.freeze(
  Object.fromEntries(BUILTIN_QUICK_POOL.map((q) => [q.id, Boolean(q.defaultEnabled)]))
);

let disposers = [];
let activeHost = null;

/** @param {Record<string, any>} [raw] */
function normalizeHostedSettings(raw = {}) {
  /** @type {Record<string, any>} */
  const merged = { ...DEFAULT_SETTINGS, ...(raw && typeof raw === 'object' ? raw : {}) };
  // 安全不变式：未明确开启时强制关闭自动化危险动作
  merged.dispatchMode = merged.dispatchMode === 'steer' ? 'steer' : 'queue';
  merged.autoAccept = merged.autoAccept === true;
  merged.pushHighRiskToApprovalQueue = merged.pushHighRiskToApprovalQueue !== false;
  merged.pushHighRiskWithoutAutoAccept = merged.pushHighRiskWithoutAutoAccept === true;
  merged.arrowUpRecallLastSent = merged.arrowUpRecallLastSent !== false;
  merged.contextAwareQuickItems = merged.contextAwareQuickItems !== false;
  merged.autoSummarizeFrequentPrompts = merged.autoSummarizeFrequentPrompts === true;
  merged.showPromptOptimizer = merged.showPromptOptimizer !== false;
  merged.optimizerShortcut = typeof merged.optimizerShortcut === 'string'
    ? merged.optimizerShortcut.trim()
    : DEFAULT_OPTIMIZER_SHORTCUT;
  if (!Array.isArray(merged.quickItems)) {
    merged.quickItems = [...DEFAULT_QUICK_ITEMS];
  } else {
    merged.quickItems = merged.quickItems.filter((it) => it !== 'copyid' && it !== 'export');
  }
  if (typeof merged.optimizerPrompt !== 'string') {
    merged.optimizerPrompt = DEFAULT_OPTIMIZER_PROMPT;
  }
  return merged;
}

/** @param {import('../../agy-daddy-host/sdk/index.d.ts').AgyHostApi} host */
async function activate(host) {
  activeHost = host;
  let hostedSettings = normalizeHostedSettings(host.settings?.get?.() || {});
  let modelCache = { candidates: [], fetchedAt: 0 };
  let summarizeInFlight = null;
  let autoSummarizeTimer = null;

  // 自定义快捷提示词与内置开关池独立持久化在 quick-prompts.json，避免被托管 schema 校验裁掉
  /** @type {Record<string, any>} */
  const savedPrompts = host.storage.readJson('quick-prompts.json', {}).data || {};
  let quickPoolState = {
    ...DEFAULT_QUICK_POOL_STATE,
    ...(savedPrompts.quickPoolState && typeof savedPrompts.quickPoolState === 'object' ? savedPrompts.quickPoolState : {})
  };
  let customQuickPrompts = Array.isArray(savedPrompts.customQuickPrompts) ? [...savedPrompts.customQuickPrompts] : [];

  /** @type {Record<string, any>} */
  const savedFrequent = host.storage.readJson('frequent-prompts.json', {}).data || {};
  let frequentPromptsCache = {
    items: Array.isArray(savedFrequent.items) ? [...savedFrequent.items] : [],
    meta: savedFrequent.meta && typeof savedFrequent.meta === 'object' ? { ...savedFrequent.meta } : {}
  };

  const MAX_HANDOFF_CARDS = 50;
  /** @type {Record<string, any>} */
  const savedHandoffs = host.storage.readJson('handoff-cards.json', {}).data || {};
  let handoffCards = Array.isArray(savedHandoffs.items) ? [...savedHandoffs.items] : [];
  const delegationChatSessionMap = new Map();
  const inFlightApprovals = new Map();

  function redactTextSafe(value) {
    const str = String(value || '');
    if (!str) return '';
    try {
      if (typeof host.redactor?.redact === 'function') {
        const res = /** @type {any} */ (host.redactor.redact(str));
        return typeof res === 'string' ? res : String(res?.text ?? str);
      }
    } catch {}
    return str;
  }

  function redactHandoffCard(envelope) {
    if (!envelope) return null;
    return {
      ...envelope,
      summary: redactTextSafe(envelope.summary),
      verification: (envelope.verification || []).map(redactTextSafe),
      remainingRisks: (envelope.remainingRisks || []).map(redactTextSafe),
      followUpSuggestions: (envelope.followUpSuggestions || []).map(redactTextSafe)
    };
  }

  function persistHandoffCards() {
    host.storage.writeJson('handoff-cards.json', {
      items: handoffCards.slice(0, MAX_HANDOFF_CARDS)
    });
  }

  function upsertHandoffCard(rawEnvelope) {
    const normalized = normalizeHandoffEnvelope(rawEnvelope);
    if (!normalized) return null;
    const mappedChatSessionId = delegationChatSessionMap.get(normalized.sessionId) || normalized.chatSessionId || '';
    const card = redactHandoffCard({
      ...normalized,
      chatSessionId: mappedChatSessionId
    });
    handoffCards = [card, ...handoffCards.filter((c) => c.runId !== card.runId)].slice(0, MAX_HANDOFF_CARDS);
    persistHandoffCards();
    return card;
  }

  function persistFrequentPrompts() {
    host.storage.writeJson('frequent-prompts.json', {
      items: frequentPromptsCache.items,
      meta: frequentPromptsCache.meta
    });
  }

  function persistQuickPrompts() {
    host.storage.writeJson('quick-prompts.json', {
      quickPoolState,
      customQuickPrompts
    });
  }

  function getCombinedSettings() {
    hostedSettings = normalizeHostedSettings(host.settings?.get?.() || hostedSettings);
    return {
      ...hostedSettings,
      quickPoolState: { ...quickPoolState },
      customQuickPrompts: [...customQuickPrompts]
    };
  }

  function publishComposerState() {
    host.state?.set?.('state:composer.settings@1', {
      available: true,
      settings: getCombinedSettings(),
      ...serviceMethods.listQuickPrompts(),
      updatedAt: Date.now()
    });
  }

  async function resolveFastModelCandidates(opts = {}) {
    let candidates = [];
    if (!opts.forceRefreshModels && modelCache.candidates.length > 0 && (Date.now() - modelCache.fetchedAt) < 60000) {
      candidates = modelCache.candidates;
    }

    if (candidates.length === 0 && !Array.isArray(opts.availableModels)) {
      try {
        /** @type {any} */
        const userStatus = await /** @type {any} */ (host.rpc).call('GetUserStatus', {}, { timeoutMs: 8000 });
        const cfgData = userStatus?.userStatus?.cascadeModelConfigData || userStatus?.cascadeModelConfigData || null;
        const built = buildOptimizeModelCandidates(cfgData);
        if (built.length > 0) {
          candidates = built;
          modelCache = { candidates: built, fetchedAt: Date.now() };
        }
      } catch {}
    }

    if (candidates.length === 0) {
      let availableModels = Array.isArray(opts.availableModels) ? opts.availableModels : [];
      if (availableModels.length === 0) {
        try {
          /** @type {any} */
          const res = await /** @type {any} */ (host.rpc).call('GetAvailableModels', { forceRefresh: false }, { timeoutMs: 8000 });
          availableModels = res?.response?.models || res?.models || [];
        } catch {}
      }
      let quotaSnap = opts.quotaSnapshot || null;
      if (!quotaSnap) {
        try {
          const qRes = await host.services.call('quota', 'getSnapshot', [], { optional: true });
          if (qRes?.ok) quotaSnap = qRes.value;
        } catch {}
      }
      candidates = selectOptimizerCandidates(availableModels, quotaSnap);
    }

    return candidates;
  }

  const serviceMethods = {
    getSettings() {
      return getCombinedSettings();
    },
    async saveSettings(patch = {}) {
      const schemaPatch = {};
      let quickDirty = false;
      for (const [k, v] of Object.entries(patch || {})) {
        if (SCHEMA_SETTING_KEYS.includes(k)) {
          schemaPatch[k] = v;
        } else if (k === 'quickPoolState' && v && typeof v === 'object') {
          quickPoolState = { ...quickPoolState, ...v };
          quickDirty = true;
        } else if (k === 'customQuickPrompts' && Array.isArray(v)) {
          customQuickPrompts = [...v];
          quickDirty = true;
        }
      }
      if (quickDirty) persistQuickPrompts();
      if (Object.keys(schemaPatch).length > 0 && host.settings?.update) {
        const res = await host.settings.update(schemaPatch);
        hostedSettings = normalizeHostedSettings(res?.values || host.settings.get());
      }
      publishComposerState();
      return getCombinedSettings();
    },
    listQuickPrompts() {
      const builtins = BUILTIN_QUICK_POOL.map((item) => ({
        ...item,
        enabled: typeof quickPoolState[item.id] === 'boolean' ? quickPoolState[item.id] : Boolean(item.defaultEnabled),
        builtin: true
      }));
      return { builtins, custom: [...customQuickPrompts], quickPoolState: { ...quickPoolState } };
    },
    addCustomPrompt(item = {}) {
      const label = String(item.label || '').trim();
      const text = String(item.text || '').trim();
      if (!label || !text) return { ok: false, error: 'INVALID_PROMPT' };
      const id = String(item.id || `custom_${Date.now().toString(36)}`).trim();
      const entry = {
        id,
        group: 'custom',
        label,
        text,
        slash: item.slash ? String(item.slash) : '',
        title: String(item.title || label),
        builtin: false
      };
      customQuickPrompts = customQuickPrompts.filter((c) => c.id !== id).concat([entry]);
      persistQuickPrompts();
      publishComposerState();
      return { ok: true, item: entry, custom: [...customQuickPrompts] };
    },
    removeCustomPrompt(id) {
      const targetId = String(id || '').trim();
      const before = customQuickPrompts.length;
      customQuickPrompts = customQuickPrompts.filter((c) => c.id !== targetId);
      persistQuickPrompts();
      publishComposerState();
      return { ok: true, removed: customQuickPrompts.length < before, custom: [...customQuickPrompts] };
    },
    async optimizePrompt(rawText = '', opts = {}) {
      const text = String(rawText || '').trim();
      if (!text) return { ok: false, error: 'EMPTY_PROMPT', message: '先输入提示词草稿，再点击优化' };

      const { slashPrefix, draftBody, isSlashOnly } = splitSlashDraft(text);
      if (isSlashOnly) {
        return { ok: false, error: 'SLASH_ONLY', message: '当前仅包含斜杠命令，无需优化' };
      }

      const startedAt = Date.now();
      const overallBudgetMs = Number(opts.overallTimeoutMs) > 0 ? Number(opts.overallTimeoutMs) : 45000;
      const attemptTimeoutMs = Number(opts.attemptTimeoutMs) > 0 ? Number(opts.attemptTimeoutMs) : 18000;
      const candidates = await resolveFastModelCandidates(opts);

      const liveSettings = host.settings?.get?.();
      const customTemplate = opts.customPrompt !== undefined
        ? String(opts.customPrompt || '')
        : String(liveSettings?.optimizerPrompt ?? hostedSettings.optimizerPrompt ?? '');
      const prompt = buildPromptOptimizeInstruction(draftBody, customTemplate);
      const attempts = [];

      for (const cand of candidates.slice(0, 4)) {
        const remainingMs = overallBudgetMs - (Date.now() - startedAt);
        if (remainingMs <= 500) break;
        const modelEnum = String(cand?.model || '').trim();
        if (!modelEnum) continue;
        const callTimeoutMs = Math.max(1, Math.min(attemptTimeoutMs, remainingMs));
        try {
          const resPayload = await /** @type {any} */ (host.rpc).call(
            'GetModelResponse',
            { prompt, model: modelEnum },
            { timeoutMs: callTimeoutMs, retryOnTimeout: false }
          );
          const rawResp = resPayload?.response ?? resPayload?.text ?? '';
          const cleaned = cleanOptimizedPromptOutput(rawResp, slashPrefix);
          if (!cleaned) {
            /** @type {Error & { status?: number }} */
            const emptyErr = new Error('模型未返回有效优化文本');
            emptyErr.status = 200;
            throw emptyErr;
          }
          return {
            ok: true,
            source: 'llm',
            original: text,
            optimized: cleaned,
            candidate: modelEnum,
            model: modelEnum,
            label: cand.label || cand.displayName || modelEnum,
            candidates: candidates.map((c) => c.model),
            attempts
          };
        } catch (err) {
          const msg = String(err?.message || 'failed');
          const statusMatch = msg.match(/\bHTTP\s+(\d{3})\b/i);
          const status = Number(err?.status || (statusMatch ? statusMatch[1] : 0));
          attempts.push({
            model: modelEnum,
            label: cand.label || cand.displayName || modelEnum,
            status,
            error: msg
          });
          if (status === 401 || status === 403) break;
        }
      }

      if (opts.allowLocalFallback === true) {
        const fallbackText = optimizePromptText(draftBody);
        const optimized = slashPrefix ? `${slashPrefix} ${fallbackText}` : fallbackText;
        return {
          ok: true,
          source: 'local-fallback',
          original: text,
          optimized,
          candidate: 'local-structurer',
          candidates: candidates.map((c) => c.model),
          attempts
        };
      }

      modelCache.fetchedAt = 0;

      const lastAttempt = attempts[attempts.length - 1];
      const summary = lastAttempt
        ? `${lastAttempt.error}${attempts.length > 1 ? `（已尝试 ${attempts.length} 个模型）` : ''}`
        : '未能连接语言模型服务，请确认 Antigravity 已登录且模型可用';
      return {
        ok: false,
        error: summary,
        message: summary,
        detail: attempts.map((a) => `${a.label || a.model}: ${a.error}`).join(' | '),
        attempts
      };
    },
    listFrequentPrompts() {
      return {
        ok: true,
        presets: [...frequentPromptsCache.items],
        items: [...frequentPromptsCache.items],
        meta: { ...frequentPromptsCache.meta }
      };
    },
    async summarizeFrequentPrompts(opts = {}) {
      if (summarizeInFlight) {
        return summarizeInFlight;
      }
      const run = async () => {
        const stats = await collectManualUserMessages({
          brainDirs: opts.brainDirs,
          rpc: host.rpc,
          skipDiskScan: opts.skipDiskScan,
          builtinPool: BUILTIN_QUICK_POOL,
          maxSessions: opts.maxSessions || 500
        });
        if (!stats.messagesScanned) {
          return {
            ok: false,
            error: 'NO_MANUAL_MESSAGES',
            message: '未在历史会话中扫描到足够的手动发送记录',
            presets: [...frequentPromptsCache.items],
            items: [...frequentPromptsCache.items],
            meta: { ...frequentPromptsCache.meta }
          };
        }

        const startedAt = Date.now();
        const overallBudgetMs = Number(opts.overallTimeoutMs) > 0 ? Number(opts.overallTimeoutMs) : 45000;
        const attemptTimeoutMs = Number(opts.attemptTimeoutMs) > 0 ? Number(opts.attemptTimeoutMs) : 20000;
        const candidates = await resolveFastModelCandidates(opts);
        const prompt = buildFrequentPromptsInstruction(stats, BUILTIN_QUICK_POOL);
        const attempts = [];

        for (const cand of candidates.slice(0, 4)) {
          if ((Date.now() - startedAt) >= overallBudgetMs) break;
          const modelEnum = String(cand?.model || '').trim();
          if (!modelEnum) continue;
          try {
            const resPayload = await /** @type {any} */ (host.rpc).call(
              'GetModelResponse',
              { prompt, model: modelEnum },
              { timeoutMs: attemptTimeoutMs }
            );
            const rawResp = resPayload?.response ?? resPayload?.text ?? '';
            const nowIso = new Date().toISOString();
            const parsedItems = parseFrequentPromptsResponse(rawResp, BUILTIN_QUICK_POOL, nowIso);
            if (parsedItems.length === 0) {
              /** @type {Error & { status?: number }} */
              const emptyErr = new Error('模型未返回有效高频指令 JSON 列表');
              emptyErr.status = 200;
              throw emptyErr;
            }
            const meta = {
              sessionsScanned: stats.sessionsScanned,
              messagesScanned: stats.messagesScanned,
              uniqueCount: stats.uniqueCount,
              model: modelEnum,
              label: cand.label || cand.displayName || modelEnum,
              trigger: String(opts.trigger || 'manual'),
              updatedAt: nowIso
            };
            frequentPromptsCache = { items: parsedItems, meta };
            persistFrequentPrompts();
            return {
              ok: true,
              message: `已从 ${stats.sessionsScanned} 个会话提炼 ${parsedItems.length} 条高频指令`,
              presets: [...parsedItems],
              items: [...parsedItems],
              meta
            };
          } catch (err) {
            const msg = String(err?.message || 'failed');
            const statusMatch = msg.match(/\bHTTP\s+(\d{3})\b/i);
            const status = Number(err?.status || (statusMatch ? statusMatch[1] : 0));
            attempts.push({
              model: modelEnum,
              label: cand.label || cand.displayName || modelEnum,
              status,
              error: msg
            });
            if (status === 401 || status === 403) break;
          }
        }

        modelCache.fetchedAt = 0;

      const lastAttempt = attempts[attempts.length - 1];
        const summary = lastAttempt
          ? `${lastAttempt.error}${attempts.length > 1 ? `（已尝试 ${attempts.length} 个模型）` : ''}`
          : '未能连接语言模型服务，请确认 Antigravity 已登录且模型可用';
        return {
          ok: false,
          error: summary,
          message: summary,
          detail: attempts.map((a) => `${a.label || a.model}: ${a.error}`).join(' | '),
          attempts,
          presets: [...frequentPromptsCache.items],
          items: [...frequentPromptsCache.items],
          meta: { ...frequentPromptsCache.meta }
        };
      };

      summarizeInFlight = run().finally(() => {
        summarizeInFlight = null;
      });
      return summarizeInFlight;
    },
    async listExternalAdapters() {
      if (typeof host.agents?.listAdapters !== 'function') {
        return { ok: false, adapters: [], error: 'AGENTS_API_UNAVAILABLE' };
      }
      const adapters = await host.agents.listAdapters();
      return { ok: true, adapters: Array.isArray(adapters) ? adapters : [] };
    },
    async probeExternalRuntime(opts = {}) {
      if (typeof host.agents?.probeRuntime !== 'function') {
        return { ok: false, error: 'AGENTS_API_UNAVAILABLE' };
      }
      return host.agents.probeRuntime(opts);
    },
    async listWorktrees(opts = {}) {
      const repoPath = String(opts.repoPath || /** @type {any} */ (host).cwd || process.cwd()).trim();
      if (typeof host.git?.listWorktrees !== 'function') {
        return { ok: false, worktrees: [], dirty: false, error: 'GIT_API_UNAVAILABLE' };
      }
      const [wtRes, statusRes] = await Promise.all([
        host.git.listWorktrees({ repoPath }),
        typeof host.git.getStatus === 'function' ? host.git.getStatus({ repoPath }).catch(() => null) : Promise.resolve(null)
      ]);
      return {
        ok: wtRes?.ok !== false,
        repoRoot: wtRes?.repoRoot || statusRes?.repoRoot || repoPath,
        worktrees: Array.isArray(wtRes?.worktrees) ? wtRes.worktrees : [],
        dirty: Boolean(statusRes?.dirty),
        counts: statusRes?.counts || null
      };
    },
    async createIsolatedWorktree(opts = {}) {
      const repoPath = String(opts.repoPath || /** @type {any} */ (host).cwd || process.cwd()).trim();
      if (typeof host.git?.createWorktree !== 'function') {
        return { ok: false, error: 'GIT_API_UNAVAILABLE' };
      }
      const slug = String(opts.adapterId || 'agent').replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 24) || 'agent';
      const stamp = Date.now().toString(36);
      const repoName = path.basename(repoPath) || 'repo';
      const worktreePath = opts.worktreePath
        ? String(opts.worktreePath).trim()
        : path.join(path.dirname(repoPath), `${repoName}-wt-${slug}-${stamp}`);
      const branch = opts.branch
        ? String(opts.branch).trim()
        : `agy-agent/${slug}-${stamp}`;
      const res = await host.git.createWorktree({
        repoPath,
        worktreePath,
        branch,
        createBranch: opts.createBranch !== false
      });
      return res;
    },
    async startExternalDelegation(opts = {}) {
      if (typeof host.agents?.sendMessage !== 'function') {
        return { ok: false, error: 'AGENTS_API_UNAVAILABLE' };
      }
      const adapterId = String(opts.adapterId || '').trim();
      const prompt = String(opts.prompt || '').trim();
      if (!adapterId || !prompt) {
        return { ok: false, error: 'INVALID_DELEGATION_PARAMS' };
      }
      const baseRepoPath = String(opts.repoPath || /** @type {any} */ (host).cwd || process.cwd()).trim();
      let targetWorktreePath = String(opts.worktreePath || baseRepoPath).trim();
      let targetBranch = opts.branch ? String(opts.branch).trim() : null;
      let recoveryPointId = opts.recoveryPointId ? String(opts.recoveryPointId).trim() : null;

      if (opts.worktreeMode === 'new') {
        /** @type {any} */
        const wtCreated = await serviceMethods.createIsolatedWorktree({
          repoPath: baseRepoPath,
          adapterId
        });
        if (!wtCreated?.ok) {
          return { ok: false, error: wtCreated?.error || 'CREATE_WORKTREE_FAILED' };
        }
        targetWorktreePath = wtCreated.worktreePath;
        targetBranch = wtCreated.branch || targetBranch;
        recoveryPointId = wtCreated.recoveryPointId || recoveryPointId;
      }

      const chatSessionId = String(opts.chatSessionId || '').trim();
      if (typeof host.agents.startSession === 'function') {
        const session = await host.agents.startSession({
          adapterId,
          cwd: targetWorktreePath,
          worktreePath: targetWorktreePath,
          repoRoot: baseRepoPath,
          branch: targetBranch,
          recoveryPointId,
          title: opts.title || `${adapterId} delegation`
        });
        const agentSessionId = String(session?.sessionId || '').trim();
        if (agentSessionId && chatSessionId) {
          delegationChatSessionMap.set(agentSessionId, chatSessionId);
        }
        void Promise.resolve(host.agents.sendMessage({
          sessionId: agentSessionId,
          adapterId,
          cwd: targetWorktreePath,
          worktreePath: targetWorktreePath,
          repoRoot: baseRepoPath,
          branch: targetBranch,
          recoveryPointId,
          prompt
        })).catch((err) => {
          host.events?.emit?.('composer:delegation-error@1', {
            sessionId: agentSessionId,
            chatSessionId,
            adapterId,
            error: String(err?.message || 'Delegation failed')
          });
        });
        return {
          ok: true,
          sessionId: agentSessionId,
          adapterId,
          worktreePath: targetWorktreePath,
          branch: targetBranch,
          recoveryPointId
        };
      }

      const sendRes = await host.agents.sendMessage({
        adapterId,
        cwd: targetWorktreePath,
        worktreePath: targetWorktreePath,
        repoRoot: baseRepoPath,
        branch: targetBranch,
        recoveryPointId,
        prompt
      });
      return {
        ok: true,
        sessionId: String(sendRes?.sessionId || ''),
        adapterId,
        worktreePath: targetWorktreePath,
        branch: targetBranch,
        recoveryPointId
      };
    },
    async cancelExternalDelegation(sessionId) {
      if (typeof host.agents?.cancelSession !== 'function') {
        return { ok: false, error: 'AGENTS_API_UNAVAILABLE' };
      }
      return host.agents.cancelSession(String(sessionId || '').trim());
    },
    listHandoffCards(filters = {}) {
      const chatSid = String(filters.chatSessionId || '').trim();
      const sid = String(filters.sessionId || '').trim();
      const items = handoffCards.filter((card) => {
        if (chatSid && card.chatSessionId && card.chatSessionId !== chatSid) return false;
        if (sid && card.sessionId !== sid && card.chatSessionId !== sid) return false;
        return true;
      });
      return { ok: true, items };
    },
    async requestHighRiskApproval(opts = {}) {
      const canSplit = typeof host.approvals?.request === 'function' && typeof host.approvals?.waitForDecision === 'function';
      if (!canSplit && typeof host.approvals?.requestAndWait !== 'function') {
        return { ok: false, error: 'APPROVALS_API_UNAVAILABLE' };
      }
      const sessionId = String(opts.sessionId || '').trim();
      const fingerprint = String(opts.fingerprint || '').trim();
      const dedupeKey = `${sessionId}::${fingerprint}`;
      const existing = inFlightApprovals.get(dedupeKey);
      if (existing) {
        return existing.promise;
      }

      const labels = Array.isArray(opts.labels) ? opts.labels : [];
      const commandSummary = redactTextSafe(opts.commandSummary || '').slice(0, 500);
      const riskLevel = resolveHighRiskLevel(labels);
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const entry = { promise: null, controller, sessionId, fingerprint, approvalId: '' };

      const promise = (async () => {
        try {
          const reqInput = {
            actionType: 'composer.auto_accept_high_risk',
            riskLevel,
            title: String(opts.title || `高危命令审批 (${labels.join(', ') || 'high-risk'})`),
            summary: commandSummary || '检测到需要审批的高危命令操作',
            sessionId: sessionId || null,
            worktreePath: opts.worktreePath || null,
            payload: {
              labels,
              commandSummary,
              sessionId,
              fingerprint
            }
          };
          let record;
          if (canSplit) {
            const created = await host.approvals.request(/** @type {any} */ (reqInput));
            entry.approvalId = String(created?.approvalId || '').trim();
            record = await host.approvals.waitForDecision(
              entry.approvalId,
              controller ? { signal: controller.signal } : undefined
            );
          } else {
            record = await host.approvals.requestAndWait(
              /** @type {any} */ (reqInput),
              controller ? { signal: controller.signal } : undefined
            );
            entry.approvalId = String(record?.approvalId || '').trim();
          }
          return { ok: true, record };
        } catch (err) {
          return { ok: false, error: String(err?.message || 'APPROVAL_FAILED') };
        } finally {
          inFlightApprovals.delete(dedupeKey);
        }
      })();

      entry.promise = promise;
      inFlightApprovals.set(dedupeKey, entry);
      return promise;
    },
    async cancelHighRiskApproval(opts = {}) {
      const approvalId = String(opts.approvalId || '').trim();
      const sessionId = String(opts.sessionId || '').trim();
      const fingerprint = String(opts.fingerprint || '').trim();
      const dedupeKey = `${sessionId}::${fingerprint}`;
      const entry = inFlightApprovals.get(dedupeKey);
      const effectiveApprovalId = approvalId || entry?.approvalId || '';
      if (entry?.controller) {
        try { entry.controller.abort(); } catch {}
      }
      inFlightApprovals.delete(dedupeKey);
      if (effectiveApprovalId && typeof host.approvals?.cancel === 'function') {
        try {
          const record = await host.approvals.cancel(effectiveApprovalId, {
            channel: 'antigravity-native',
            reason: 'handled_natively'
          });
          return { ok: true, record };
        } catch (err) {
          return { ok: false, error: String(err?.message || 'CANCEL_FAILED') };
        }
      }
      return { ok: true };
    }
  };

  const stopSettings = host.settings?.onChange?.((nextValues) => {
    const prevAuto = hostedSettings.autoSummarizeFrequentPrompts;
    hostedSettings = normalizeHostedSettings(nextValues);
    publishComposerState();
    if (!prevAuto && hostedSettings.autoSummarizeFrequentPrompts && host.rpc) {
      void serviceMethods.summarizeFrequentPrompts({ trigger: 'auto' }).catch(() => {});
    }
  });

  const isTestEnv = process.env.AGY_DADDY_TEST_MODE === '1' || Boolean(process.env.NODE_TEST_CONTEXT);
  if (!isTestEnv) {
    const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
    const STALE_MS = 24 * 60 * 60 * 1000;
    if (hostedSettings.autoSummarizeFrequentPrompts && host.rpc) {
      const updatedMs = Date.parse(frequentPromptsCache.meta?.updatedAt || '') || 0;
      if (frequentPromptsCache.items.length === 0 || (Date.now() - updatedMs) > STALE_MS) {
        void serviceMethods.summarizeFrequentPrompts({ trigger: 'startup' }).catch(() => {});
      }
    }
    autoSummarizeTimer = setInterval(() => {
      if (!hostedSettings.autoSummarizeFrequentPrompts || !host.rpc) return;
      const updatedMs = Date.parse(frequentPromptsCache.meta?.updatedAt || '') || 0;
      if ((Date.now() - updatedMs) > STALE_MS) {
        void serviceMethods.summarizeFrequentPrompts({ trigger: 'schedule' }).catch(() => {});
      }
    }, SIX_HOURS_MS);
    autoSummarizeTimer.unref?.();
  }

  const stopSvc = await host.services.provide('composer-node', serviceMethods, { realm: 'node', version: '1.0.0' });
  const bridgeAny = /** @type {any} */ (host.bridge);
  const stopQuickRoute = await bridgeAny.registerRoute('/quick-prompts', async (/** @type {any} */ body) => {
    if (body?.action === 'add') return serviceMethods.addCustomPrompt(body.item);
    if (body?.action === 'remove') return serviceMethods.removeCustomPrompt(body.id);
    return serviceMethods.listQuickPrompts();
  });
  const stopFrequentRoute = await bridgeAny.registerRoute('/frequent-prompts', async (/** @type {any} */ body) => {
    if (body?.action === 'summarize') return serviceMethods.summarizeFrequentPrompts(body || {});
    return serviceMethods.listFrequentPrompts();
  }, { timeoutMs: 50000 });
  const stopOptRoute = await bridgeAny.registerRoute('/optimize-prompt', async (/** @type {any} */ body) => {
    return serviceMethods.optimizePrompt(body?.text || '', body || {});
  }, { timeoutMs: 50000 });
  const stopExtAgentsRoute = await bridgeAny.registerRoute('/external-agents', async (/** @type {any} */ body) => {
    const act = body?.action;
    if (act === 'probeRuntime') return serviceMethods.probeExternalRuntime(body);
    if (act === 'startDelegation') return serviceMethods.startExternalDelegation(body);
    if (act === 'cancelDelegation') return serviceMethods.cancelExternalDelegation(body?.sessionId);
    if (act === 'getSession' && typeof host.agents?.getSession === 'function') {
      return host.agents.getSession(String(body?.sessionId || '').trim());
    }
    return serviceMethods.listExternalAdapters();
  }, { timeoutMs: 30000 });
  const stopWorktreesRoute = await bridgeAny.registerRoute('/worktrees', async (/** @type {any} */ body) => {
    if (body?.action === 'create') return serviceMethods.createIsolatedWorktree(body);
    return serviceMethods.listWorktrees(body);
  });
  const stopHandoffCardsRoute = await bridgeAny.registerRoute('/handoff-cards', async (/** @type {any} */ body) => {
    if (body?.action === 'archive' && body?.envelope) {
      const card = upsertHandoffCard(body.envelope);
      return { ok: Boolean(card), card };
    }
    return serviceMethods.listHandoffCards(body || {});
  });
  const stopApprovalRoute = await bridgeAny.registerRoute('/high-risk-approval', async (/** @type {any} */ body) => {
    if (body?.action === 'cancel') return serviceMethods.cancelHighRiskApproval(body);
    return serviceMethods.requestHighRiskApproval(body);
  }, { timeoutMs: 300000 });

  const stopHandoffSub = host.events?.on?.('host:agent-handoff-completed@1', (payload) => {
    const card = upsertHandoffCard(payload);
    if (card) {
      host.events?.emit?.('composer:handoff-card-updated@1', { card });
    }
  });

  const stopCmdCompact = await host.commands.register('composer.compact', () => {
    host.events.emit('composer:command@1', { command: 'compact', text: '/compact' });
    return { ok: true, command: 'composer.compact', text: '/compact' };
  });
  const stopCmdListFrequent = await host.commands.register('composer.listFrequentPrompts', () => {
    return serviceMethods.listFrequentPrompts();
  });
  const stopCmdSummarizeFrequent = await host.commands.register('composer.summarizeFrequentPrompts', (arg = {}) => {
    return serviceMethods.summarizeFrequentPrompts(arg && typeof arg === 'object' ? arg : {});
  });

  disposers.push(
    () => {
      if (autoSummarizeTimer) {
        clearInterval(autoSummarizeTimer);
        autoSummarizeTimer = null;
      }
    },
    stopSettings,
    stopSvc,
    stopQuickRoute,
    stopFrequentRoute,
    stopOptRoute,
    stopExtAgentsRoute,
    stopWorktreesRoute,
    stopHandoffCardsRoute,
    stopApprovalRoute,
    stopHandoffSub,
    () => {
      for (const entry of inFlightApprovals.values()) {
        try { entry.controller?.abort?.(); } catch {}
      }
      inFlightApprovals.clear();
      delegationChatSessionMap.clear();
    },
    stopCmdCompact,
    stopCmdListFrequent,
    stopCmdSummarizeFrequent
  );

  publishComposerState();
}

async function deactivate() {
  for (const fn of disposers) {
    try { if (typeof fn === 'function') fn(); } catch {}
  }
  disposers = [];
  const host = activeHost;
  activeHost = null;
  try {
    host?.state?.set?.('state:composer.settings@1', {
      available: false,
      updatedAt: Date.now()
    });
  } catch {}
}

module.exports = {
  activate,
  deactivate
};
