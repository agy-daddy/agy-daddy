// @ts-check
'use strict';

const DEFAULT_POLL_INTERVAL_MS = 60_000;
const DEFAULT_CONFIRM_TTL_MS = 5 * 60 * 1000;

class IssueWatcher {
  constructor(options = {}) {
    this.host = options.host;
    this.dataSource = options.dataSource;
    this.onApprovedTask = typeof options.onApprovedTask === 'function' ? options.onApprovedTask : async () => {};
    this.onWatcherEvent = typeof options.onWatcherEvent === 'function' ? options.onWatcherEvent : () => {};

    this.defaults = {
      enabled: Boolean(options.watchEnabled),
      requireConfirmation: options.watchRequireConfirmation !== undefined
        ? Boolean(options.watchRequireConfirmation)
        : true,
      requiredLabel: typeof options.watchLabel === 'string'
        ? options.watchLabel.trim()
        : 'agy:auto',
      ttlMs: Number(options.ttlMs) > 0 ? Number(options.ttlMs) : DEFAULT_CONFIRM_TTL_MS
    };
    this.projects = new Map(); // repoPath -> { enabled, requireConfirmation, requiredLabel, allowAuthors, ttlMs }
    this.processedKeys = new Set();
    this._inFlight = new Set();
    this._timer = null;
    this.pollIntervalMs = Number(options.pollIntervalMs) > 0 ? Number(options.pollIntervalMs) : DEFAULT_POLL_INTERVAL_MS;
  }

  getDefaultConfig() {
    return {
      enabled: this.defaults.enabled,
      requireConfirmation: this.defaults.requireConfirmation,
      requiredLabel: this.defaults.requiredLabel,
      allowAuthors: [],
      ttlMs: this.defaults.ttlMs
    };
  }

  /** @param {Record<string, any>} [settings] @param {Record<string, any>} [options] */
  applySettings(settings = {}, options = {}) {
    /** @type {Record<string, any>} */
    const src = settings && typeof settings === 'object' ? settings : {};
    const patch = {};
    if (src.watchEnabled !== undefined) {
      this.defaults.enabled = Boolean(src.watchEnabled);
      patch.enabled = this.defaults.enabled;
    }
    if (src.watchRequireConfirmation !== undefined) {
      this.defaults.requireConfirmation = Boolean(src.watchRequireConfirmation);
      patch.requireConfirmation = this.defaults.requireConfirmation;
    }
    if (typeof src.watchLabel === 'string') {
      this.defaults.requiredLabel = src.watchLabel.trim();
      patch.requiredLabel = this.defaults.requiredLabel;
    }

    const hasPatch = Object.keys(patch).length > 0;
    if (hasPatch) {
      for (const repoPath of this.projects.keys()) {
        this.configureProject(repoPath, patch);
      }
    }

    const repoPaths = Array.isArray(options.repoPaths) ? options.repoPaths : [];
    for (const rawRepoPath of repoPaths) {
      const repoPath = typeof rawRepoPath === 'string' ? rawRepoPath.trim() : '';
      if (!repoPath) continue;
      if (this.projects.has(repoPath)) {
        if (hasPatch) this.configureProject(repoPath, patch);
      } else if (this.defaults.enabled || options.configureDisabled === true) {
        this.configureProject(repoPath, {
          enabled: this.defaults.enabled,
          requireConfirmation: this.defaults.requireConfirmation,
          requiredLabel: this.defaults.requiredLabel,
          ttlMs: this.defaults.ttlMs
        });
      }
    }

    this._syncTimer();
    return {
      ok: true,
      defaults: this.getDefaultConfig(),
      configuredProjects: Array.from(this.projects.keys())
    };
  }

  configureProject(repoPath, config = {}) {
    if (!repoPath || typeof repoPath !== 'string') {
      throw new Error('repoPath is required');
    }
    const existing = this.projects.get(repoPath) || {};
    const next = {
      enabled: config.enabled !== undefined
        ? Boolean(config.enabled)
        : (existing.enabled !== undefined ? Boolean(existing.enabled) : this.defaults.enabled),
      requireConfirmation: config.requireConfirmation !== undefined
        ? Boolean(config.requireConfirmation)
        : (existing.requireConfirmation !== undefined ? existing.requireConfirmation : this.defaults.requireConfirmation),
      requiredLabel: typeof config.requiredLabel === 'string'
        ? config.requiredLabel.trim()
        : (existing.requiredLabel !== undefined ? existing.requiredLabel : this.defaults.requiredLabel),
      allowAuthors: Array.isArray(config.allowAuthors)
        ? config.allowAuthors.map((a) => String(a || '').trim().toLowerCase()).filter(Boolean)
        : (existing.allowAuthors || []),
      ttlMs: Number(config.ttlMs) > 0 ? Number(config.ttlMs) : (existing.ttlMs || this.defaults.ttlMs)
    };
    this.projects.set(repoPath, next);
    this._syncTimer();
    return { ok: true, repoPath, config: next };
  }

  getProjectConfig(repoPath) {
    return this.projects.get(repoPath) || this.getDefaultConfig();
  }

  _syncTimer() {
    const anyEnabled = Array.from(this.projects.values()).some((c) => c.enabled);
    if (anyEnabled && !this._timer) {
      this._timer = setInterval(() => {
        void this.pollAll().catch(() => {});
      }, this.pollIntervalMs);
      if (typeof this._timer.unref === 'function') this._timer.unref();
    } else if (!anyEnabled && this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  }

  async pollAll() {
    const results = [];
    for (const [repoPath, cfg] of this.projects.entries()) {
      if (!cfg.enabled) continue;
      results.push(await this.pollProject(repoPath));
    }
    return results;
  }

  async _resolveAllowedAuthors(repoPath, cfg) {
    const set = new Set(cfg.allowAuthors || []);
    try {
      const auth = await this.dataSource.callGitHubService('getAuthStatus', { repoPath });
      if (auth?.ok && auth.login) {
        set.add(String(auth.login).trim().toLowerCase());
      }
    } catch {}
    return set;
  }

  _matchesIssue(issue, cfg, allowedAuthors) {
    if (!issue || String(issue.state || 'open').toLowerCase() === 'closed') return false;
    const author = String(issue.author || '').trim().toLowerCase();
    if (allowedAuthors.size > 0 && (!author || !allowedAuthors.has(author))) {
      return false;
    }
    if (cfg.requiredLabel) {
      const targetLabel = cfg.requiredLabel.toLowerCase();
      const labels = (Array.isArray(issue.labels) ? issue.labels : []).map((l) =>
        String(typeof l === 'string' ? l : (l?.name || '')).trim().toLowerCase()
      );
      if (!labels.includes(targetLabel)) return false;
    }
    return true;
  }

  async pollProject(repoPath) {
    const cfg = this.getProjectConfig(repoPath);
    if (!cfg.enabled) {
      return { ok: true, repoPath, skipped: true, reason: 'watcher_disabled', triggered: [] };
    }

    const modeInfo = await this.dataSource.resolveMode(repoPath);
    if (modeInfo.mode !== 'github') {
      return { ok: true, repoPath, skipped: true, reason: 'local_repo_no_github_issues', triggered: [] };
    }

    const allowedAuthors = await this._resolveAllowedAuthors(repoPath, cfg);
    const listRes = await this.dataSource.listTasks({ repoPath, state: 'open' });
    const issues = Array.isArray(listRes?.tasks) ? listRes.tasks : [];

    const triggered = [];
    for (const issue of issues) {
      const key = `${repoPath}#${issue.number || issue.id}`;
      if (this.processedKeys.has(key) || this._inFlight.has(key)) continue;
      if (!this._matchesIssue(issue, cfg, allowedAuthors)) continue;

      this._inFlight.add(key);
      try {
        const outcome = await this.handleMatchedIssue({ repoPath, issue, config: cfg });
        this.processedKeys.add(key);
        triggered.push({ taskId: issue.id, ...outcome });
      } finally {
        this._inFlight.delete(key);
      }
    }

    return { ok: true, repoPath, triggered };
  }

  async handleMatchedIssue({ repoPath, issue, config }) {
    const cfg = config || this.getProjectConfig(repoPath);

    if (cfg.requireConfirmation) {
      if (!this.host?.approvals || typeof this.host.approvals.requestAndWait !== 'function') {
        return { started: false, status: 'blocked', reason: 'APPROVAL_QUEUE_UNAVAILABLE' };
      }

      this.onWatcherEvent('auto-code-requested', { repoPath, taskId: issue.id, title: issue.title });

      let decision;
      try {
        decision = await this.host.approvals.requestAndWait({
          actionType: 'lifecycle.autoCode',
          riskLevel: 'medium',
          title: `Auto-code ${issue.id}: ${issue.title}`,
          summary: `Start background headless coding for ${issue.id} (${issue.author || 'unknown'}) in ${repoPath}`,
          payload: {
            repoPath,
            taskId: issue.id,
            number: issue.number || null,
            author: issue.author || null,
            labels: issue.labels || []
          },
          ttlMs: cfg.ttlMs || DEFAULT_CONFIRM_TTL_MS
        }, { timeoutMs: (cfg.ttlMs || DEFAULT_CONFIRM_TTL_MS) + 5000 });
      } catch (err) {
        return {
          started: false,
          status: 'rejected',
          reason: err?.code || 'APPROVAL_FAILED',
          message: err?.message || String(err)
        };
      }

      if (!decision || decision.status !== 'approved') {
        return {
          started: false,
          status: decision?.status || 'rejected',
          approvalId: decision?.approvalId || null,
          reason: `CONFIRMATION_${String(decision?.status || 'REJECTED').toUpperCase()}`
        };
      }
    }

    const result = await this.onApprovedTask({ repoPath, issue });
    return {
      started: true,
      status: 'approved',
      result
    };
  }

  dispose() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
    this._inFlight.clear();
  }
}

module.exports = {
  IssueWatcher
};
