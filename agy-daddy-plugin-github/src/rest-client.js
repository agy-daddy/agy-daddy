// @ts-check
'use strict';

const { makeError } = require('./keychain-store');
const {
  parseUnifiedDiffText,
  normalizeRepoInfo,
  normalizeIssueItem,
  normalizePullItem,
  summarizeChecks,
  normalizeCheckItem,
  normalizeWorkflowRun,
  normalizeRelease,
  truncateAndRedactLogTail
} = require('./normalizer');

const GITHUB_API_BASE = 'https://api.github.com';
const MERGE_METHODS = Object.freeze(['merge', 'squash', 'rebase']);
const REVIEW_EVENT_MAP = Object.freeze({
  approve: 'APPROVE',
  comment: 'COMMENT',
  request_changes: 'REQUEST_CHANGES'
});

function assertPositiveInt(raw, label = 'number') {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw makeError('GITHUB_INVALID_INPUT', `Invalid ${label}: ${raw}`);
  }
  return n;
}

class GitHubRestClient {
  constructor({ fetchFn, approvals, redactFn, auditFn, t = null }) {
    this.fetchFn = fetchFn;
    this.approvals = approvals;
    this.redactFn = typeof redactFn === 'function' ? redactFn : ((s) => String(s || ''));
    this.auditFn = typeof auditFn === 'function' ? auditFn : (() => {});
    this.t = typeof t === 'function' ? t : null;
  }

  _requireRepo(repo) {
    const clean = String(repo || '').trim();
    if (!clean || !/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(clean)) {
      throw makeError('GITHUB_INVALID_REPO', `Unable to resolve GitHub repository (owner/repo): ${clean || '(empty)'}`);
    }
    return clean;
  }

  /** @param {string} pathOrUrl @param {{ token?: string; method?: string; body?: any; accept?: string; rawText?: boolean }} [opts] */
  async _request(pathOrUrl, { token, method = 'GET', body, accept = 'application/vnd.github+json', rawText = false } = {}) {
    const url = pathOrUrl.startsWith('http') ? pathOrUrl : `${GITHUB_API_BASE}${pathOrUrl}`;
    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: accept,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'agy-daddy-plugin-github/1.0.0'
    };
    const init = { method, headers };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }

    let res;
    try {
      res = await this.fetchFn(url, init);
    } catch (err) {
      throw makeError('GITHUB_NETWORK_ERROR', this.redactFn(err?.message || String(err), [token]));
    }

    const status = Number(res?.status || 0);
    const rateRemaining = res?.headers?.get?.('x-ratelimit-remaining');
    const scopesHeader = res?.headers?.get?.('x-oauth-scopes') || '';

    if (status === 401) {
      throw makeError('PAT_INVALID', 'GitHub rejected the PAT (401 Unauthorized)', {
        hint: 'Verify the PAT is valid and not expired.'
      });
    }
    if (status === 403 && rateRemaining === '0') {
      throw makeError('RATE_LIMITED', 'GitHub API rate limit exceeded (403)', {
        hint: 'Wait for the rate limit window to reset or use a different token.'
      });
    }
    if (status === 429) {
      throw makeError('RATE_LIMITED', 'GitHub API secondary rate limit exceeded (429)');
    }
    if (status === 404) {
      throw makeError('GITHUB_NOT_FOUND', `GitHub resource not found: ${pathOrUrl}`);
    }
    if (status < 200 || status >= 300) {
      let errText = '';
      try {
        errText = await res.text();
      } catch {}
      const cleanErr = this.redactFn(errText || `HTTP ${status}`, [token]);
      throw makeError('GITHUB_API_ERROR', `GitHub API error (${status}): ${cleanErr}`);
    }

    if (rawText) {
      const text = await res.text();
      return { data: text, scopesHeader };
    }
    if (status === 204) {
      return { data: null, scopesHeader };
    }
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    return { data, scopesHeader };
  }

  async getAuthStatus({ token, source }) {
    try {
      const { data, scopesHeader } = await this._request('/user', { token });
      const scopes = String(scopesHeader || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      return {
        ok: true,
        mode: 'pat',
        source,
        ready: true,
        login: data?.login || null,
        scopes
      };
    } catch (err) {
      return {
        ok: false,
        mode: 'pat',
        source,
        ready: false,
        login: null,
        scopes: [],
        errorCode: err?.code || 'PAT_INVALID',
        hint: err?.hint || this.redactFn(err?.message || 'PAT authentication failed', [token])
      };
    }
  }

  async getRepoInfo({ token, repo }) {
    const slug = this._requireRepo(repo);
    const { data } = await this._request(`/repos/${slug}`, { token });
    return { ok: true, repo: normalizeRepoInfo(data) };
  }

  async listIssues({ token, repo, state = 'open', labels, author, milestone, since, limit = 20 }) {
    const slug = this._requireRepo(repo);
    const cleanState = ['open', 'closed', 'all'].includes(state) ? state : 'open';
    const perPage = Number.isInteger(Number(limit)) && Number(limit) > 0 ? Math.min(Number(limit), 100) : 20;
    const qs = new URLSearchParams({ state: cleanState, per_page: String(perPage) });
    if (Array.isArray(labels) && labels.length > 0) qs.set('labels', labels.join(','));
    else if (typeof labels === 'string' && labels.trim()) qs.set('labels', labels.trim());
    if (author) qs.set('creator', String(author).trim());
    if (milestone) qs.set('milestone', String(milestone).trim());
    if (since) qs.set('since', String(since).trim());

    const { data } = await this._request(`/repos/${slug}/issues?${qs.toString()}`, { token });
    const list = (Array.isArray(data) ? data : [])
      .filter((item) => !item.pull_request)
      .map(normalizeIssueItem);
    return { ok: true, state: cleanState, issues: list };
  }

  async getIssue({ token, repo, number }) {
    const slug = this._requireRepo(repo);
    const num = assertPositiveInt(number, 'issue number');
    const [{ data: issue }, { data: comments }] = await Promise.all([
      this._request(`/repos/${slug}/issues/${num}`, { token }),
      this._request(`/repos/${slug}/issues/${num}/comments`, { token })
    ]);
    /** @type {ReturnType<typeof normalizeIssueItem> & { comments?: any[] }} */
    const normalized = normalizeIssueItem(issue);
    normalized.comments = (Array.isArray(comments) ? comments : []).map((c) => ({
      id: c.id,
      body: c.body || '',
      author: { login: c.user?.login || '' },
      createdAt: c.created_at || ''
    }));
    return { ok: true, issue: normalized };
  }

  async createIssue({ token, repo, title, body = '', labels = [], assignees = [], milestone }) {
    const slug = this._requireRepo(repo);
    const cleanTitle = String(title || '').trim();
    if (!cleanTitle) throw makeError('GITHUB_EMPTY_TITLE', 'Issue title cannot be empty');
    const payload = {
      title: cleanTitle,
      body: typeof body === 'string' ? body : '',
      ...(Array.isArray(labels) && labels.length ? { labels } : {}),
      ...(Array.isArray(assignees) && assignees.length ? { assignees } : {}),
      ...(milestone !== undefined ? { milestone } : {})
    };
    const { data } = await this._request(`/repos/${slug}/issues`, { token, method: 'POST', body: payload });
    await this.auditFn({ action: 'createIssue', target: `${slug}#${data?.number || ''}`, outcome: 'allowed' });
    return {
      ok: true,
      url: data?.html_url || '',
      number: Number(data?.number)
    };
  }

  async updateIssue({ token, repo, number, title, body, state, stateReason, labels, addLabels, removeLabels, assignees, addAssignees, removeAssignees }) {
    const slug = this._requireRepo(repo);
    const num = assertPositiveInt(number, 'issue number');
    const patch = {};
    if (typeof title === 'string' && title.trim()) patch.title = title.trim();
    if (typeof body === 'string') patch.body = body;
    if (state !== undefined && state !== null && String(state).trim()) {
      const cleanState = String(state).trim().toLowerCase();
      if (cleanState !== 'open' && cleanState !== 'closed') {
        throw makeError('GITHUB_INVALID_STATE', `Invalid issue state: ${state}`);
      }
      patch.state = cleanState;
      if (cleanState === 'closed' && (stateReason === 'completed' || stateReason === 'not_planned')) {
        patch.state_reason = stateReason;
      }
    }
    const needLabelMerge = !Array.isArray(labels) && ((Array.isArray(addLabels) && addLabels.length) || (Array.isArray(removeLabels) && removeLabels.length));
    const needAssigneeMerge = !Array.isArray(assignees) && ((Array.isArray(addAssignees) && addAssignees.length) || (Array.isArray(removeAssignees) && removeAssignees.length));
    let currentData = null;
    if (needLabelMerge || needAssigneeMerge) {
      const current = await this._request(`/repos/${slug}/issues/${num}`, { token });
      currentData = current.data || {};
    }
    if (Array.isArray(labels)) {
      patch.labels = labels;
    } else if (needLabelMerge) {
      const curSet = new Set((currentData?.labels || []).map((l) => (typeof l === 'string' ? l : l?.name)).filter(Boolean));
      for (const l of (addLabels || [])) curSet.add(String(l));
      for (const l of (removeLabels || [])) curSet.delete(String(l));
      patch.labels = [...curSet];
    }
    if (Array.isArray(assignees)) {
      patch.assignees = assignees;
    } else if (needAssigneeMerge) {
      const curAssignees = new Set((currentData?.assignees || []).map((a) => (typeof a === 'string' ? a : a?.login)).filter(Boolean));
      for (const a of (addAssignees || [])) curAssignees.add(String(a));
      for (const a of (removeAssignees || [])) curAssignees.delete(String(a));
      patch.assignees = [...curAssignees];
    }

    if (Object.keys(patch).length === 0) {
      throw makeError('GITHUB_INVALID_INPUT', 'At least one update field or state must be provided');
    }

    await this._request(`/repos/${slug}/issues/${num}`, { token, method: 'PATCH', body: patch });
    await this.auditFn({ action: 'updateIssue', target: `${slug}#${num}`, outcome: 'allowed' });
    return {
      ok: true,
      number: num,
      ...(patch.state ? { state: patch.state } : {}),
      updated: true
    };
  }

  async commentIssue({ token, repo, number, body }) {
    const slug = this._requireRepo(repo);
    const num = assertPositiveInt(number, 'issue number');
    const cleanBody = String(body || '').trim();
    if (!cleanBody) throw makeError('GITHUB_EMPTY_BODY', 'Comment body cannot be empty');
    const { data } = await this._request(`/repos/${slug}/issues/${num}/comments`, {
      token,
      method: 'POST',
      body: { body: cleanBody }
    });
    await this.auditFn({ action: 'commentIssue', target: `${slug}#${num}`, outcome: 'allowed' });
    return { ok: true, number: num, url: data?.html_url || '' };
  }

  async listPulls({ token, repo, state = 'open', head, base, limit = 20 }) {
    const slug = this._requireRepo(repo);
    const cleanState = ['open', 'closed', 'all'].includes(state) ? state : 'open';
    const perPage = Number.isInteger(Number(limit)) && Number(limit) > 0 ? Math.min(Number(limit), 100) : 20;
    const qs = new URLSearchParams({ state: cleanState, per_page: String(perPage) });
    if (head) qs.set('head', String(head).trim());
    if (base) qs.set('base', String(base).trim());

    const { data } = await this._request(`/repos/${slug}/pulls?${qs.toString()}`, { token });
    const pulls = (Array.isArray(data) ? data : []).map(normalizePullItem);
    return { ok: true, state: cleanState, pulls };
  }

  async getPull({ token, repo, number }) {
    const slug = this._requireRepo(repo);
    const num = assertPositiveInt(number, 'pull number');
    const { data } = await this._request(`/repos/${slug}/pulls/${num}`, { token });
    return { ok: true, pull: normalizePullItem(data) };
  }

  async getPullDiff({ token, repo, number }) {
    const slug = this._requireRepo(repo);
    const num = assertPositiveInt(number, 'pull number');
    const { data: rawDiff } = await this._request(`/repos/${slug}/pulls/${num}`, {
      token,
      accept: 'application/vnd.github.v3.diff',
      rawText: true
    });
    return {
      ok: true,
      number: num,
      rawDiff: String(rawDiff || ''),
      files: parseUnifiedDiffText(rawDiff || '')
    };
  }

  async createPull({ token, repo, title, body = '', head, base, draft = false, closesIssues }) {
    const slug = this._requireRepo(repo);
    const cleanTitle = String(title || '').trim();
    if (!cleanTitle) throw makeError('GITHUB_EMPTY_TITLE', 'Pull request title cannot be empty');
    if (!head || !base) throw makeError('GITHUB_INVALID_INPUT', 'Both head and base branches are required');

    let finalBody = typeof body === 'string' ? body.trim() : '';
    const closesList = closesIssues === undefined || closesIssues === null
      ? []
      : (Array.isArray(closesIssues) ? closesIssues : [closesIssues]).map((n) => assertPositiveInt(n, 'issue number'));
    if (closesList.length > 0) {
      const lines = closesList
        .filter((n) => !new RegExp(`\\bCloses\\s+#${n}\\b`, 'i').test(finalBody))
        .map((n) => `Closes #${n}`);
      if (lines.length > 0) {
        finalBody = finalBody ? `${finalBody}\n\n${lines.join('\n')}` : lines.join('\n');
      }
    }

    const { data } = await this._request(`/repos/${slug}/pulls`, {
      token,
      method: 'POST',
      body: {
        title: cleanTitle,
        body: finalBody,
        head: String(head).trim(),
        base: String(base).trim(),
        draft: Boolean(draft)
      }
    });
    await this.auditFn({ action: 'createPull', target: `${slug}#${data?.number || ''}`, outcome: 'allowed' });
    return {
      ok: true,
      url: data?.html_url || '',
      draft: Boolean(data?.draft ?? draft),
      number: Number(data?.number)
    };
  }

  async commentPull({ token, repo, number, body }) {
    const slug = this._requireRepo(repo);
    const num = assertPositiveInt(number, 'pull number');
    const cleanBody = String(body || '').trim();
    if (!cleanBody) throw makeError('GITHUB_EMPTY_BODY', 'Comment body cannot be empty');
    const { data } = await this._request(`/repos/${slug}/issues/${num}/comments`, {
      token,
      method: 'POST',
      body: { body: cleanBody }
    });
    await this.auditFn({ action: 'commentPull', target: `${slug}#${num}`, outcome: 'allowed' });
    return { ok: true, number: num, url: data?.html_url || '' };
  }

  async reviewPull({ token, repo, number, event, body = '' }) {
    const slug = this._requireRepo(repo);
    const num = assertPositiveInt(number, 'pull number');
    const cleanEvent = String(event || '').trim();
    const mappedEvent = REVIEW_EVENT_MAP[cleanEvent];
    if (!mappedEvent) {
      throw makeError('GITHUB_INVALID_REVIEW_EVENT', `Invalid review event: ${cleanEvent}`);
    }
    const cleanBody = String(body || '').trim();
    if ((cleanEvent === 'comment' || cleanEvent === 'request_changes') && !cleanBody) {
      throw makeError('GITHUB_EMPTY_BODY', `Review body is required for ${cleanEvent}`);
    }
    await this._request(`/repos/${slug}/pulls/${num}/reviews`, {
      token,
      method: 'POST',
      body: {
        event: mappedEvent,
        ...(cleanBody ? { body: cleanBody } : {})
      }
    });
    await this.auditFn({ action: 'reviewPull', target: `${slug}#${num} (${cleanEvent})`, outcome: 'allowed' });
    return { ok: true, number: num, event: cleanEvent };
  }

  async getPullChecks({ token, repo, number }) {
    const slug = this._requireRepo(repo);
    const num = assertPositiveInt(number, 'pull number');
    const { data: prData } = await this._request(`/repos/${slug}/pulls/${num}`, { token });
    const sha = prData?.head?.sha;
    if (!sha) {
      return {
        ok: true,
        number: num,
        overallState: 'none',
        summary: { total: 0, passed: 0, failed: 0, pending: 0, skipped: 0 },
        checks: []
      };
    }
    const checks = [];
    const perPage = 100;
    const maxPages = 10;
    for (let page = 1; page <= maxPages; page += 1) {
      const { data: checkRunsData } = await this._request(
        `/repos/${slug}/commits/${sha}/check-runs?per_page=${perPage}&page=${page}`,
        { token }
      );
      const batch = Array.isArray(checkRunsData?.check_runs) ? checkRunsData.check_runs : [];
      for (const run of batch) checks.push(normalizeCheckItem(run));
      const totalCount = Number(checkRunsData?.total_count);
      if (batch.length < perPage || (Number.isFinite(totalCount) && checks.length >= totalCount)) {
        break;
      }
    }
    let statusCount = 0;
    let statusTotal = NaN;
    let combinedStatusState = '';
    for (let page = 1; page <= maxPages; page += 1) {
      const { data: statusData } = await this._request(
        `/repos/${slug}/commits/${sha}/status?per_page=${perPage}&page=${page}`,
        { token }
      );
      if (page === 1) {
        statusTotal = Number(statusData?.total_count);
        combinedStatusState = String(statusData?.state || '').toLowerCase();
      }
      const statuses = Array.isArray(statusData?.statuses) ? statusData.statuses : [];
      for (const st of statuses) {
        statusCount += 1;
        const sState = String(st?.state || '').toLowerCase();
        const bucket = sState === 'success'
          ? 'pass'
          : (sState === 'failure' || sState === 'error' ? 'fail' : 'pending');
        checks.push({
          name: String(st?.context || 'status'),
          bucket,
          state: sState.toUpperCase(),
          description: String(st?.description || ''),
          link: String(st?.target_url || ''),
          workflow: '',
          event: 'status',
          startedAt: String(st?.created_at || ''),
          completedAt: String(st?.updated_at || '')
        });
      }
      if (statuses.length < perPage || (Number.isFinite(statusTotal) && statusCount >= statusTotal)) {
        break;
      }
    }
    if (Number.isFinite(statusTotal) && statusCount < statusTotal && ['failure', 'error', 'pending'].includes(combinedStatusState)) {
      checks.push({
        name: 'combined-status',
        bucket: combinedStatusState === 'pending' ? 'pending' : 'fail',
        state: combinedStatusState.toUpperCase(),
        description: `Truncated combined commit status (${statusCount}/${statusTotal})`,
        link: '',
        workflow: '',
        event: 'status',
        startedAt: '',
        completedAt: ''
      });
    }
    const { overallState, summary } = summarizeChecks(checks);
    return { ok: true, number: num, headSha: sha, overallState, summary, checks };
  }

  /** @param {{ token?: string; repo?: string; branch?: string; status?: string; limit?: number }} params */
  async listWorkflowRuns({ token, repo, branch, status, limit = 20 }) {
    const slug = this._requireRepo(repo);
    const perPage = Number.isInteger(Number(limit)) && Number(limit) > 0 ? Math.min(Number(limit), 100) : 20;
    const qs = new URLSearchParams({ per_page: String(perPage) });
    if (branch) qs.set('branch', String(branch).trim());
    if (status) qs.set('status', String(status).trim());
    const { data } = await this._request(`/repos/${slug}/actions/runs?${qs.toString()}`, { token });
    const runs = (Array.isArray(data?.workflow_runs) ? data.workflow_runs : []).map(normalizeWorkflowRun);
    return { ok: true, runs };
  }

  async getFailedCheckLogs({ token, repo, runId, number, maxLines = 200, maxBytes = 16384 }) {
    const slug = this._requireRepo(repo);
    let targetRunId = runId ? assertPositiveInt(runId, 'runId') : null;

    if (!targetRunId && number) {
      const num = assertPositiveInt(number, 'pull number');
      const { data: prData } = await this._request(`/repos/${slug}/pulls/${num}`, { token });
      const headBranch = prData?.head?.ref;
      const headSha = prData?.head?.sha;
      const { runs } = await this.listWorkflowRuns({ token, repo: slug, branch: headBranch, limit: 20 });
      const failedRun = runs.find((r) => (
        (!headSha || r.headSha === headSha)
        && ['failure', 'timed_out', 'action_required', 'startup_failure'].includes(String(r.conclusion || '').toLowerCase())
      )) || runs.find((r) => ['failure', 'timed_out'].includes(String(r.conclusion || '').toLowerCase()));
      if (!failedRun) {
        return { ok: true, runId: null, jobId: null, jobName: null, truncated: false, totalLines: 0, returnedLines: 0, logs: '' };
      }
      targetRunId = failedRun.databaseId;
    }

    if (!targetRunId) {
      throw makeError('GITHUB_INVALID_INPUT', 'Either runId or number is required for getFailedCheckLogs');
    }

    const { data: jobsData } = await this._request(`/repos/${slug}/actions/runs/${targetRunId}/jobs`, { token });
    const jobs = Array.isArray(jobsData?.jobs) ? jobsData.jobs : [];
    const failedJob = jobs.find((j) => ['failure', 'timed_out', 'cancelled'].includes(String(j.conclusion || '').toLowerCase())) || jobs[0];
    if (!failedJob) {
      return { ok: true, runId: targetRunId, jobId: null, jobName: null, truncated: false, totalLines: 0, returnedLines: 0, logs: '' };
    }

    const { data: rawLog } = await this._request(`/repos/${slug}/actions/jobs/${failedJob.id}/logs`, {
      token,
      rawText: true
    });
    const tail = truncateAndRedactLogTail(rawLog, {
      maxLines,
      maxBytes,
      redactFn: (text) => this.redactFn(text, [token])
    });

    return {
      ok: true,
      runId: targetRunId,
      jobId: Number(failedJob.id),
      jobName: String(failedJob.name || ''),
      ...tail
    };
  }

  async listReleases({ token, repo, limit = 20 }) {
    const slug = this._requireRepo(repo);
    const perPage = Number.isInteger(Number(limit)) && Number(limit) > 0 ? Math.min(Number(limit), 100) : 20;
    const { data } = await this._request(`/repos/${slug}/releases?per_page=${perPage}`, { token });
    const releases = (Array.isArray(data) ? data : []).map(normalizeRelease);
    return { ok: true, releases };
  }

  async mergePull({
    token,
    repo,
    repoPath,
    number,
    mergeMethod = 'merge',
    commitTitle,
    commitMessage,
    deleteBranch = false,
    worktreePath = null,
    sessionId = null,
    approvalTimeoutMs,
    requireChecksPassing = false
  }) {
    const slug = this._requireRepo(repo);
    const num = assertPositiveInt(number, 'pull number');
    const method = String(mergeMethod || 'merge').trim();
    if (!MERGE_METHODS.includes(method)) {
      throw makeError('GITHUB_INVALID_MERGE_METHOD', `Invalid merge method: ${method}`);
    }

    if (!this.approvals || typeof this.approvals.requestAndWait !== 'function') {
      throw makeError('APPROVAL_QUEUE_UNAVAILABLE', 'ApprovalQueue is required for github.mergePull');
    }

    // Fetch PR metadata & CI summary for approval dialog (read-only)
    const { data: prData } = await this._request(`/repos/${slug}/pulls/${num}`, { token });
    const prTitle = this.redactFn(prData?.title || `PR #${num}`, [token]);
    const baseBranch = prData?.base?.ref || 'unknown';
    const headBranch = prData?.head?.ref || null;
    const approvedSha = typeof prData?.head?.sha === 'string' && prData.head.sha.trim() ? prData.head.sha.trim() : null;

    let ciState = { overallState: 'unknown', summary: { total: 0, passed: 0, failed: 0, pending: 0, skipped: 0 } };
    try {
      const checksRes = await this.getPullChecks({ token, repo: slug, number: num });
      ciState = { overallState: checksRes.overallState, summary: checksRes.summary };
    } catch {}

    if (requireChecksPassing === true && ciState.overallState !== 'passing') {
      throw makeError(
        'GITHUB_CI_NOT_PASSING',
        `Merge blocked: PR #${num} CI state is "${ciState.overallState}" (requireChecksPassing=true)`,
        { ciState }
      );
    }

    const ciText = ciState.overallState === 'unknown'
      ? (this.t ? this.t('node.mergePullCiUnknown') : 'unknown')
      : (this.t
        ? this.t('node.mergePullCiSummary', {
            state: ciState.overallState,
            passed: ciState.summary.passed,
            failed: ciState.summary.failed,
            pending: ciState.summary.pending
          })
        : `${ciState.overallState} (${ciState.summary.passed} passed, ${ciState.summary.failed} failed, ${ciState.summary.pending} pending)`);

    const approvalRecord = await this.approvals.requestAndWait({
      actionType: 'github.mergePull',
      riskLevel: 'high',
      title: this.t ? this.t('node.mergePullTitle', { number: num, title: prTitle }) : `Merge PR #${num}: ${prTitle}`,
      summary: this.t
        ? this.t('node.mergePullSummary', { repo: slug, number: num, title: prTitle, base: baseBranch, method, ci: ciText })
        : `${slug} PR #${num} "${prTitle}" -> ${baseBranch} | method: ${method} | CI: ${ciText}`,
      payload: {
        repo: slug,
        repoPath: repoPath || null,
        number: num,
        title: prTitle,
        headBranch,
        headSha: approvedSha,
        baseBranch,
        mergeMethod: method,
        deleteBranch: Boolean(deleteBranch),
        ciState
      },
      ...(worktreePath ? { worktreePath } : (repoPath ? { worktreePath: repoPath } : {})),
      ...(sessionId ? { sessionId } : {}),
      ...(Number.isFinite(Number(approvalTimeoutMs)) && Number(approvalTimeoutMs) > 0
        ? { ttlMs: Math.floor(Number(approvalTimeoutMs)) }
        : {})
    });

    if (approvalRecord?.status !== 'approved') {
      if (approvalRecord?.status === 'expired') {
        throw makeError('APPROVAL_EXPIRED', approvalRecord?.resolution?.reason || 'Approval expired (fail-closed)', {
          approvalId: approvalRecord?.approvalId || null,
          approvalStatus: 'expired'
        });
      }
      throw makeError('APPROVAL_REJECTED', approvalRecord?.resolution?.reason || `Approval ${approvalRecord?.status || 'rejected'} for github.mergePull`, {
        approvalId: approvalRecord?.approvalId || null,
        approvalStatus: approvalRecord?.status || 'rejected'
      });
    }

    if (requireChecksPassing === true) {
      const { data: rePrData } = await this._request(`/repos/${slug}/pulls/${num}`, { token });
      const currentSha = typeof rePrData?.head?.sha === 'string' && rePrData.head.sha.trim() ? rePrData.head.sha.trim() : null;
      if (approvedSha && currentSha && currentSha !== approvedSha) {
        throw makeError(
          'GITHUB_PR_HEAD_CHANGED',
          `Merge blocked: PR #${num} head changed during approval (${approvedSha} -> ${currentSha})`,
          { approvedSha, currentSha }
        );
      }
      let reCiState = { overallState: 'unknown', summary: { total: 0, passed: 0, failed: 0, pending: 0, skipped: 0 } };
      try {
        const reChecks = await this.getPullChecks({ token, repo: slug, number: num });
        reCiState = { overallState: reChecks.overallState, summary: reChecks.summary };
      } catch {}
      if (reCiState.overallState !== 'passing') {
        throw makeError(
          'GITHUB_CI_NOT_PASSING',
          `Merge blocked after approval: PR #${num} CI state is "${reCiState.overallState}"`,
          { ciState: reCiState }
        );
      }
    }

    /** @type {Record<string, unknown>} */
    const mergeBody = {
      merge_method: method,
      ...(approvedSha ? { sha: approvedSha } : {})
    };
    if (typeof commitTitle === 'string' && commitTitle.trim()) mergeBody.commit_title = commitTitle.trim();
    if (typeof commitMessage === 'string' && commitMessage.trim()) mergeBody.commit_message = commitMessage.trim();

    const { data: mergeRes } = await this._request(`/repos/${slug}/pulls/${num}/merge`, {
      token,
      method: 'PUT',
      body: mergeBody
    });

    if (deleteBranch && headBranch) {
      try {
        await this._request(`/repos/${slug}/git/refs/heads/${encodeURIComponent(headBranch)}`, {
          token,
          method: 'DELETE'
        });
      } catch {}
    }

    return {
      ok: true,
      merged: Boolean(mergeRes?.merged ?? true),
      number: num,
      mergeMethod: method,
      approvalId: approvalRecord.approvalId,
      baseBranch,
      ciState,
      output: this.redactFn(mergeRes?.message || 'Pull request merged', [token])
    };
  }
}

module.exports = {
  GitHubRestClient
};
