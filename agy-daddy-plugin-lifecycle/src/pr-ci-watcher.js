// @ts-check
'use strict';

const DEFAULT_POLL_INTERVAL_MS = 60_000;

function normalizeAction(raw) {
  return String(raw || '').trim() === 'codex_review' ? 'codex_review' : 'notify';
}

function resolveChecksOverallState(checksRes = {}) {
  if (checksRes && typeof checksRes.overallState === 'string' && checksRes.overallState) {
    return checksRes.overallState.toLowerCase();
  }
  const list = Array.isArray(checksRes?.checks) ? checksRes.checks : [];
  if (list.length === 0) return 'none';
  let hasPending = false;
  let hasFailed = false;
  for (const item of list) {
    const bucket = String(item?.bucket || '').toLowerCase();
    const state = String(item?.state || item?.conclusion || item?.status || '').toUpperCase();
    if (bucket === 'fail' || ['FAILURE', 'FAILED', 'ERROR', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE'].includes(state)) {
      hasFailed = true;
    } else if (bucket === 'pending' || ['PENDING', 'QUEUED', 'IN_PROGRESS', 'EXPECTED', 'REQUESTED', 'WAITING'].includes(state)) {
      hasPending = true;
    }
  }
  if (hasFailed) return 'failing';
  if (hasPending) return 'pending';
  return 'passing';
}

class PrCiWatcher {
  constructor(options = {}) {
    this.host = options.host;
    this.dataSource = options.dataSource;
    this.onCiStateChanged = typeof options.onCiStateChanged === 'function' ? options.onCiStateChanged : () => {};
    this.onCiPassingReview = typeof options.onCiPassingReview === 'function' ? options.onCiPassingReview : async () => {};

    this.defaults = {
      enabled: Boolean(options.prWatchEnabled),
      action: normalizeAction(options.prWatchAction),
      reviewAdapterId: typeof options.prWatchReviewAdapterId === 'string' && options.prWatchReviewAdapterId.trim()
        ? options.prWatchReviewAdapterId.trim()
        : 'codex'
    };
    this.projects = new Map(); // repoPath -> { enabled, action, reviewAdapterId }
    this.lastObservedState = new Map(); // `${repoPath}#PR${number}@${headSha}` -> state
    this.reviewTriggeredKeys = new Set(); // `${repoPath}#PR${number}@${headSha}`
    this._inFlight = new Set();
    this._timer = null;
    this.pollIntervalMs = Number(options.pollIntervalMs) > 0 ? Number(options.pollIntervalMs) : DEFAULT_POLL_INTERVAL_MS;
  }

  getDefaultConfig() {
    return {
      enabled: this.defaults.enabled,
      action: this.defaults.action,
      reviewAdapterId: this.defaults.reviewAdapterId
    };
  }

  /** @param {Record<string, any>} [settings] @param {Record<string, any>} [options] */
  applySettings(settings = {}, options = {}) {
    /** @type {Record<string, any>} */
    const src = settings && typeof settings === 'object' ? settings : {};
    const patch = {};
    if (src.prWatchEnabled !== undefined) {
      this.defaults.enabled = Boolean(src.prWatchEnabled);
      patch.enabled = this.defaults.enabled;
    }
    if (src.prWatchAction !== undefined) {
      this.defaults.action = normalizeAction(src.prWatchAction);
      patch.action = this.defaults.action;
    }
    if (typeof src.prWatchReviewAdapterId === 'string' && src.prWatchReviewAdapterId.trim()) {
      this.defaults.reviewAdapterId = src.prWatchReviewAdapterId.trim();
      patch.reviewAdapterId = this.defaults.reviewAdapterId;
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
        this.configureProject(repoPath, this.getDefaultConfig());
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
      action: config.action !== undefined
        ? normalizeAction(config.action)
        : (existing.action !== undefined ? existing.action : this.defaults.action),
      reviewAdapterId: typeof config.reviewAdapterId === 'string' && config.reviewAdapterId.trim()
        ? config.reviewAdapterId.trim()
        : (existing.reviewAdapterId || this.defaults.reviewAdapterId)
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
      try {
        results.push(await this.pollProject(repoPath));
      } catch (err) {
        results.push({
          ok: false,
          repoPath,
          error: err?.message || String(err),
          events: []
        });
      }
    }
    return results;
  }

  async _loadPersistedKeys() {
    if (this._loadedPersisted || !this.host?.storage || typeof this.host.storage.readJson !== 'function') return;
    this._loadedPersisted = true;
    try {
      const saved = await this.host.storage.readJson('pr-ci-watcher-state.json');
      const keys = saved?.ok !== false ? saved?.data?.reviewTriggeredKeys : null;
      if (Array.isArray(keys)) {
        for (const k of keys) {
          if (typeof k === 'string' && k) this.reviewTriggeredKeys.add(k);
        }
      }
    } catch {}
  }

  async _persistKeys() {
    if (!this.host?.storage || typeof this.host.storage.writeJson !== 'function') return;
    try {
      await this.host.storage.writeJson('pr-ci-watcher-state.json', {
        reviewTriggeredKeys: Array.from(this.reviewTriggeredKeys).slice(-500)
      });
    } catch {}
  }

  async _resolveRealHeadSha(repoPath, fullRepo, pr) {
    const direct = String(pr?.headRefOid || pr?.headSha || pr?.head?.sha || '').trim();
    if (direct) return direct;
    try {
      const fullPr = await this.dataSource.callGitHubService('getPull', {
        repoPath,
        repo: fullRepo,
        number: Number(pr?.number)
      });
      const fetched = String(fullPr?.pull?.headRefOid || fullPr?.pull?.headSha || fullPr?.pull?.head?.sha || '').trim();
      if (fetched) return fetched;
    } catch {}
    return '';
  }

  async pollProject(repoPath) {
    const cfg = this.getProjectConfig(repoPath);
    if (!cfg.enabled) {
      return { ok: true, repoPath, skipped: true, reason: 'pr_watcher_disabled', events: [] };
    }

    const modeInfo = await this.dataSource.resolveMode(repoPath);
    if (modeInfo.mode !== 'github') {
      return { ok: true, repoPath, skipped: true, reason: 'local_repo_no_github_prs', events: [] };
    }

    await this._loadPersistedKeys();
    const pullsRes = await this.dataSource.callGitHubService('listPulls', {
      repoPath,
      repo: modeInfo.remote?.fullRepo,
      state: 'open'
    });
    const pulls = Array.isArray(pullsRes?.pulls) ? pullsRes.pulls : [];
    const events = [];

    for (const pr of pulls) {
      const prNum = Number(pr?.number);
      if (!Number.isInteger(prNum) || prNum <= 0) continue;
      const headSha = await this._resolveRealHeadSha(repoPath, modeInfo.remote?.fullRepo, pr);
      if (!headSha) continue;
      const key = `${repoPath}#PR${prNum}@${headSha}`;
      if (this._inFlight.has(key)) continue;

      this._inFlight.add(key);
      try {
        const checksRes = await this.dataSource.callGitHubService('getPullChecks', {
          repoPath,
          repo: modeInfo.remote?.fullRepo,
          number: prNum
        });
        const overallState = resolveChecksOverallState(checksRes);
        const prevState = this.lastObservedState.get(key) || null;

        if (prevState !== overallState && (overallState === 'passing' || overallState === 'failing')) {
          const payload = {
            repoPath,
            number: prNum,
            headSha,
            headRefName: pr?.headRefName || '',
            baseRefName: pr?.baseRefName || 'main',
            title: pr?.title || '',
            previousState: prevState,
            overallState,
            summary: checksRes?.summary || null
          };
          let reviewTriggered = false;
          if (overallState === 'passing' && cfg.action === 'codex_review' && !this.reviewTriggeredKeys.has(key)) {
            await this.onCiPassingReview({
              repoPath,
              pull: pr,
              headSha,
              adapterId: cfg.reviewAdapterId,
              checks: checksRes
            });
            this.reviewTriggeredKeys.add(key);
            reviewTriggered = true;
            await this._persistKeys();
          }
          this.lastObservedState.set(key, overallState);
          this.onCiStateChanged(payload);
          events.push({ ...payload, reviewTriggered });
        } else {
          this.lastObservedState.set(key, overallState);
        }
      } finally {
        this._inFlight.delete(key);
      }
    }

    return { ok: true, repoPath, events };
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
  PrCiWatcher,
  resolveChecksOverallState
};
