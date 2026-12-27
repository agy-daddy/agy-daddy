'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { activate, deactivate } = require('../src/node');

function createMockHost({ settings = {}, ghHandler, approvalHandler, fetchHandler } = {}) {
  let currentSettings = { ...settings };
  const settingsListeners = new Set();
  const storageMap = new Map();
  const auditLines = [];
  const providedServices = new Map();
  const bridgeRoutes = new Map();
  const commands = new Map();
  const states = new Map();
  const events = [];

  const approvalsCalls = [];
  const ghMergeCalls = [];

  const host = {
    settings: {
      get: () => ({ ...currentSettings }),
      save: async (next) => { currentSettings = { ...next }; },
      update: async (patch) => { currentSettings = { ...currentSettings, ...patch }; },
      onChange: (fn) => {
        settingsListeners.add(fn);
        return () => settingsListeners.delete(fn);
      }
    },
    storage: {
      readJson: async (k, fb) => (storageMap.has(k) ? JSON.parse(storageMap.get(k)) : fb),
      writeJson: async (k, v) => { storageMap.set(k, JSON.stringify(v)); },
      appendLine: async (k, line) => { auditLines.push({ k, line }); }
    },
    redactor: {
      redact: (str, opts = {}) => {
        let out = String(str || '');
        for (const s of (opts.extraSecrets || [])) {
          if (s) out = out.split(s).join('[REDACTED]');
        }
        return out.replace(/ghp_[A-Za-z0-9_]+/g, '[REDACTED]');
      }
    },
    services: {
      provide: async (name, methods, meta) => {
        providedServices.set(name, { methods, meta });
      }
    },
    bridge: {
      registerRoute: async (subPath, handler) => {
        bridgeRoutes.set(subPath, handler);
        return () => bridgeRoutes.delete(subPath);
      }
    },
    commands: {
      register: async (id, handler) => {
        commands.set(id, handler);
        return () => commands.delete(id);
      }
    },
    state: {
      set: async (k, v) => { states.set(k, v); }
    },
    events: {
      emit: async (topic, payload) => { events.push({ topic, payload }); }
    },
    approvals: {
      requestAndWait: async (input) => {
        approvalsCalls.push(input);
        if (typeof approvalHandler === 'function') return approvalHandler(input);
        return { approvalId: 'appr_1', status: 'approved' };
      }
    },
    net: {
      fetch: async (url, init) => {
        if (typeof fetchHandler === 'function') return fetchHandler(url, init);
        throw new Error(`Unexpected fetch: ${url}`);
      }
    },
    github: {
      getRepoInfo: async (p) => ghHandler('getRepoInfo', p),
      listIssues: async (p) => ghHandler('listIssues', p),
      getIssue: async (p) => ghHandler('getIssue', p),
      createIssue: async (p) => ghHandler('createIssue', p),
      updateIssue: async (p) => ghHandler('updateIssue', p),
      commentIssue: async (p) => ghHandler('commentIssue', p),
      listPulls: async (p) => ghHandler('listPulls', p),
      getPull: async (p) => ghHandler('getPull', p),
      getPullDiff: async (p) => ghHandler('getPullDiff', p),
      createPull: async (p) => ghHandler('createPull', p),
      commentPull: async (p) => ghHandler('commentPull', p),
      reviewPull: async (p) => ghHandler('reviewPull', p),
      mergePull: async (p) => {
        ghMergeCalls.push(p);
        return ghHandler('mergePull', p);
      },
      getPullChecks: async (p) => ghHandler('getPullChecks', p),
      listWorkflowRuns: async (p) => ghHandler('listWorkflowRuns', p),
      listReleases: async (p) => ghHandler('listReleases', p)
    }
  };

  return {
    host,
    providedServices,
    bridgeRoutes,
    commands,
    auditLines,
    approvalsCalls,
    ghMergeCalls
  };
}

function jsonResponse(data, status = 200, headers = {}) {
  const hdrs = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    status,
    headers: { get: (k) => hdrs.get(String(k).toLowerCase()) || null },
    text: async () => (typeof data === 'string' ? data : JSON.stringify(data))
  };
}

test('PAT mode mergePull enforces ApprovalQueue before fetch; rejected/expired never call fetch', async () => {
  const PAT = 'ghp_super_secret_pat_123456';
  let approvalDecision = { approvalId: 'appr_rej', status: 'rejected', resolution: { reason: 'Denied by user' } };
  const fetchCalls = [];

  const mock = createMockHost({
    settings: { defaultMode: 'pat', defaultPatSource: 'env', defaultEnvVar: 'MY_GH_PAT' },
    approvalHandler: () => approvalDecision,
    fetchHandler: async (url, init) => {
      fetchCalls.push({ url, method: init?.method || 'GET' });
      if (url.endsWith('/pulls/42')) {
        return jsonResponse({ number: 42, title: 'Fix auth', base: { ref: 'main' }, head: { ref: 'feat/auth', sha: 'abc123' } });
      }
      if (url.includes('/check-runs')) {
        return jsonResponse({ check_runs: [{ name: 'ci', status: 'completed', conclusion: 'success' }] });
      }
      if (url.endsWith('/pulls/42/merge') && init?.method === 'PUT') {
        return jsonResponse({ merged: true, message: 'Merged' });
      }
      return jsonResponse({}, 404);
    }
  });

  await activate(mock.host, {
    env: { MY_GH_PAT: PAT },
    keychainStore: { getSecret: async () => null, hasSecret: async () => false, isPlatformSupported: () => true }
  });

  const svc = mock.providedServices.get('github').methods;

  // 1. Rejected -> APPROVAL_REJECTED and ZERO PUT /merge fetch calls
  await assert.rejects(
    () => svc.mergePull({ repo: 'agy-daddy/agy-daddy', number: 42, mergeMethod: 'squash' }),
    (err) => err.code === 'APPROVAL_REJECTED'
  );
  assert.equal(fetchCalls.filter((c) => c.method === 'PUT').length, 0);

  // 2. Expired -> APPROVAL_EXPIRED and ZERO PUT /merge fetch calls
  approvalDecision = { approvalId: 'appr_exp', status: 'expired' };
  await assert.rejects(
    () => svc.mergePull({ repo: 'agy-daddy/agy-daddy', number: 42, mergeMethod: 'squash' }),
    (err) => err.code === 'APPROVAL_EXPIRED'
  );
  assert.equal(fetchCalls.filter((c) => c.method === 'PUT').length, 0);

  // 3. Approved -> PUT /merge called once
  approvalDecision = { approvalId: 'appr_ok', status: 'approved' };
  const merged = await svc.mergePull({ repo: 'agy-daddy/agy-daddy', number: 42, mergeMethod: 'squash' });
  assert.equal(merged.ok, true);
  assert.equal(merged.merged, true);
  assert.equal(merged.approvalId, 'appr_ok');
  assert.equal(fetchCalls.filter((c) => c.method === 'PUT').length, 1);

  await deactivate();
});

test('gh mode mergePull passes directly to host.github.mergePull with zero duplicate plugin approval', async () => {
  const mock = createMockHost({
    settings: { defaultMode: 'gh' },
    ghHandler: async (op, p) => {
      if (op === 'mergePull') return { ok: true, merged: true, number: p.number, approvalId: 'host_appr_1' };
      return { ok: true };
    }
  });

  await activate(mock.host, {
    keychainStore: { getSecret: async () => null, hasSecret: async () => false, isPlatformSupported: () => true }
  });
  const svc = mock.providedServices.get('github').methods;

  const res = await svc.mergePull({ repo: 'agy-daddy/agy-daddy', number: 7 });
  assert.equal(res.merged, true);
  assert.equal(mock.ghMergeCalls.length, 1);
  assert.equal(mock.approvalsCalls.length, 0);

  await deactivate();
});

test('All 18 service methods work with schema parity across gh & pat, ordinary writes log audit without approval, and getFailedCheckLogs truncates & redacts', async () => {
  const PAT = 'ghp_test_token_redact_me_999';
  const mock = createMockHost({
    settings: { defaultMode: 'pat', defaultPatSource: 'env', defaultEnvVar: 'GH_TOKEN_TEST' },
    ghHandler: async (op, p) => {
      switch (op) {
        case 'getRepoInfo': return { ok: true, repo: { nameWithOwner: 'agy-daddy/agy-daddy', url: 'https://github.com/agy-daddy/agy-daddy', description: 'demo', defaultBranchRef: { name: 'main' }, isPrivate: false } };
        case 'listIssues': return { ok: true, state: 'open', issues: [{ number: 1, title: 'Bug', state: 'OPEN', author: { login: 'hubo' }, labels: [], createdAt: 't1', updatedAt: 't2', url: 'u1' }] };
        case 'getIssue': return { ok: true, issue: { number: 1, title: 'Bug', body: 'desc', state: 'OPEN', author: { login: 'hubo' }, labels: [], comments: [], createdAt: 't1', updatedAt: 't2', url: 'u1' } };
        case 'createIssue': return { ok: true, number: 2, url: 'https://github.com/agy-daddy/agy-daddy/issues/2' };
        case 'updateIssue': return { ok: true, number: p.number, updated: true };
        case 'commentIssue': return { ok: true, number: p.number, url: 'u' };
        case 'listPulls': return { ok: true, state: 'open', pulls: [{ number: 10, title: 'PR', state: 'OPEN', author: { login: 'hubo' }, headRefName: 'feat', baseRefName: 'main', isDraft: false, reviewDecision: '', createdAt: 't1', updatedAt: 't2', url: 'u' }] };
        case 'getPull': return { ok: true, pull: { number: 10, title: 'PR', body: '', state: 'OPEN', author: { login: 'hubo' }, headRefName: 'feat', baseRefName: 'main', isDraft: false, reviewDecision: '', additions: 1, deletions: 0, changedFiles: 1, createdAt: 't1', updatedAt: 't2', url: 'u' } };
        case 'getPullDiff': return { ok: true, number: 10, rawDiff: 'diff --git a/a.js b/a.js\n@@ -1 +1 @@\n+hi\n', files: [{ path: 'a.js', additions: 1, deletions: 0, hunks: ['@@ -1 +1 @@'] }] };
        case 'createPull': return { ok: true, number: 11, url: 'u', draft: false };
        case 'commentPull': return { ok: true, number: 10, url: 'u' };
        case 'reviewPull': return { ok: true, number: 10, event: p.event };
        case 'getPullChecks': return { ok: true, number: 10, overallState: 'passing', summary: { total: 1, passed: 1, failed: 0, pending: 0, skipped: 0 }, checks: [] };
        case 'listWorkflowRuns': return { ok: true, runs: [{ databaseId: 500, displayTitle: 'CI', name: 'CI', headBranch: 'main', headSha: 'sha', status: 'completed', conclusion: 'failure', event: 'push', workflowName: 'CI', createdAt: 't1', updatedAt: 't2', url: 'u' }] };
        case 'listReleases': return { ok: true, releases: [{ databaseId: 9, tagName: 'v1.0.0', name: 'v1.0.0', isDraft: false, isPrerelease: false, isLatest: true, createdAt: 't1', publishedAt: 't2' }] };
        default: return { ok: true };
      }
    },
    fetchHandler: async (url, init) => {
      const m = init?.method || 'GET';
      if (url.endsWith('/user')) return jsonResponse({ login: 'octocat' }, 200, { 'x-oauth-scopes': 'repo, workflow' });
      if (url.endsWith('/repos/agy-daddy/agy-daddy')) return jsonResponse({ full_name: 'agy-daddy/agy-daddy', html_url: 'https://github.com/agy-daddy/agy-daddy', description: 'demo', default_branch: 'main', private: false });
      if (url.includes('/issues?') && m === 'GET') return jsonResponse([{ number: 1, title: 'Bug', state: 'open', user: { login: 'hubo' }, labels: [], created_at: 't1', updated_at: 't2', html_url: 'u1' }]);
      if (url.endsWith('/issues/1') && m === 'GET') return jsonResponse({ number: 1, title: 'Bug', body: 'desc', state: 'open', user: { login: 'hubo' }, labels: [], created_at: 't1', updated_at: 't2', html_url: 'u1' });
      if (url.endsWith('/issues/1/comments') && m === 'GET') return jsonResponse([]);
      if (url.endsWith('/issues') && m === 'POST') return jsonResponse({ number: 2, html_url: 'https://github.com/agy-daddy/agy-daddy/issues/2' }, 201);
      if (url.endsWith('/issues/2') && m === 'PATCH') return jsonResponse({ number: 2, state: 'closed' });
      if (url.endsWith('/issues/2/comments') && m === 'POST') return jsonResponse({ html_url: 'u' }, 201);
      if (url.includes('/pulls?') && m === 'GET') return jsonResponse([{ number: 10, title: 'PR', state: 'open', user: { login: 'hubo' }, head: { ref: 'feat' }, base: { ref: 'main' }, draft: false, created_at: 't1', updated_at: 't2', html_url: 'u' }]);
      if (url.endsWith('/pulls/10') && m === 'GET') {
        if (init?.headers?.Accept === 'application/vnd.github.v3.diff') {
          return jsonResponse('diff --git a/a.js b/a.js\n@@ -1 +1 @@\n+hi\n');
        }
        return jsonResponse({ number: 10, title: 'PR', body: '', state: 'open', user: { login: 'hubo' }, head: { ref: 'feat', sha: 'sha1' }, base: { ref: 'main' }, draft: false, additions: 1, deletions: 0, changed_files: 1, created_at: 't1', updated_at: 't2', html_url: 'u' });
      }
      if (url.endsWith('/pulls') && m === 'POST') return jsonResponse({ number: 11, html_url: 'u', draft: false }, 201);
      if (url.endsWith('/issues/10/comments') && m === 'POST') return jsonResponse({ html_url: 'u' }, 201);
      if (url.endsWith('/pulls/10/reviews') && m === 'POST') return jsonResponse({ id: 1 }, 200);
      if (url.includes('/commits/sha1/check-runs')) return jsonResponse({ check_runs: [{ name: 'test', status: 'completed', conclusion: 'success' }] });
      if (url.includes('/commits/sha1/status')) return jsonResponse({ statuses: [] });
      if (url.includes('/actions/runs?')) return jsonResponse({ workflow_runs: [{ id: 500, name: 'CI', head_branch: 'main', head_sha: 'sha', status: 'completed', conclusion: 'failure', event: 'push', created_at: 't1', updated_at: 't2', html_url: 'u' }] });
      if (url.endsWith('/actions/runs/500/jobs')) return jsonResponse({ jobs: [{ id: 700, name: 'unit-test', conclusion: 'failure' }] });
      if (url.endsWith('/actions/jobs/700/logs')) {
        const lines = Array.from({ length: 300 }, (_, i) => `line ${i} token=${PAT}`);
        return jsonResponse(lines.join('\n'));
      }
      if (url.includes('/releases?')) return jsonResponse([{ id: 9, tag_name: 'v1.0.0', name: 'v1.0.0', draft: false, prerelease: false, created_at: 't1', published_at: 't2', html_url: 'u' }]);
      return jsonResponse({}, 404);
    }
  });

  await activate(mock.host, {
    env: { GH_TOKEN_TEST: PAT },
    keychainStore: { getSecret: async () => null, hasSecret: async () => false, isPlatformSupported: () => true },
    execGhFn: async (args) => {
      if (args[0] === 'auth') return { ok: true, code: 0, stdout: 'Logged in to github.com account octocat\nToken scopes: repo', stderr: '' };
      if (args[0] === 'run') return { ok: true, code: 0, stdout: 'failed log line 1\nfailed log line 2', stderr: '' };
      return { ok: true, code: 0, stdout: '', stderr: '' };
    }
  });

  const svc = mock.providedServices.get('github').methods;
  assert.equal(Object.keys(svc).length, 18);

  const authStatus = await svc.getAuthStatus({ repo: 'agy-daddy/agy-daddy' });
  assert.equal(authStatus.ok, true);
  assert.equal(authStatus.ready, true);
  assert.equal(authStatus.login, 'octocat');
  assert.deepEqual(authStatus.scopes, ['repo', 'workflow']);
  assert.equal(JSON.stringify(authStatus).includes(PAT), false);

  const repoInfoPat = await svc.getRepoInfo({ repo: 'agy-daddy/agy-daddy' });
  const issuesPat = await svc.listIssues({ repo: 'agy-daddy/agy-daddy' });
  const issuePat = await svc.getIssue({ repo: 'agy-daddy/agy-daddy', number: 1 });
  const createdIssue = await svc.createIssue({ repo: 'agy-daddy/agy-daddy', title: 'New' });
  assert.equal(createdIssue.number, 2);
  await svc.updateIssue({ repo: 'agy-daddy/agy-daddy', number: 2, state: 'closed' });
  await svc.commentIssue({ repo: 'agy-daddy/agy-daddy', number: 2, body: 'done' });
  const pullsPat = await svc.listPulls({ repo: 'agy-daddy/agy-daddy' });
  const pullPat = await svc.getPull({ repo: 'agy-daddy/agy-daddy', number: 10 });
  const diffPat = await svc.getPullDiff({ repo: 'agy-daddy/agy-daddy', number: 10 });
  assert.equal(diffPat.files[0].path, 'a.js');
  await svc.createPull({ repo: 'agy-daddy/agy-daddy', title: 'PR', head: 'feat', base: 'main' });
  await svc.commentPull({ repo: 'agy-daddy/agy-daddy', number: 10, body: 'lgtm' });
  await svc.reviewPull({ repo: 'agy-daddy/agy-daddy', number: 10, event: 'approve' });
  const checksPat = await svc.getPullChecks({ repo: 'agy-daddy/agy-daddy', number: 10 });
  assert.equal(checksPat.overallState, 'passing');
  const runsPat = await svc.listWorkflowRuns({ repo: 'agy-daddy/agy-daddy' });
  assert.equal(runsPat.runs[0].databaseId, 500);
  const releasesPat = await svc.listReleases({ repo: 'agy-daddy/agy-daddy' });
  assert.equal(releasesPat.releases[0].tagName, 'v1.0.0');

  // Ordinary writes must NOT call ApprovalQueue, and MUST record audit logs
  assert.equal(mock.approvalsCalls.length, 0);
  assert.equal(mock.auditLines.length, 6);

  // getFailedCheckLogs truncates and redacts PAT
  const logsRes = await svc.getFailedCheckLogs({ repo: 'agy-daddy/agy-daddy', runId: 500, maxLines: 50 });
  assert.equal(logsRes.truncated, true);
  assert.equal(logsRes.totalLines, 300);
  assert.equal(logsRes.returnedLines, 50);
  assert.equal(logsRes.logs.includes(PAT), false);
  assert.equal(logsRes.logs.includes('[REDACTED]'), true);

  // Schema parity check against gh mode for the same repo
  await mock.host.settings.save({ defaultMode: 'gh' });
  const repoInfoGh = await svc.getRepoInfo({ repo: 'agy-daddy/agy-daddy' });
  const issuesGh = await svc.listIssues({ repo: 'agy-daddy/agy-daddy' });
  const pullsGh = await svc.listPulls({ repo: 'agy-daddy/agy-daddy' });
  assert.deepEqual(Object.keys(repoInfoPat.repo).sort(), Object.keys(repoInfoGh.repo).sort());
  assert.deepEqual(Object.keys(issuesPat.issues[0]).sort(), Object.keys(issuesGh.issues[0]).sort());
  assert.deepEqual(Object.keys(pullsPat.pulls[0]).sort(), Object.keys(pullsGh.pulls[0]).sort());

  // Clean up
  await deactivate();
});

test('PAT mode mergePull with requireChecksPassing=true fails closed on failing/pending/unknown before ApprovalQueue', async () => {
  let checkPayload = { check_runs: [{ name: 'ci', status: 'completed', conclusion: 'failure' }] };
  let mergeCalled = 0;
  const mock = createMockHost({
    settings: { defaultMode: 'pat', defaultPatSource: 'env', defaultEnvVar: 'TEST_PAT' },
    fetchHandler: async (url, init) => {
      if (url.endsWith('/pulls/10')) {
        return jsonResponse({ number: 10, title: 'Demo PR', base: { ref: 'main' }, head: { ref: 'feat/x', sha: 'deadbeef' } });
      }
      if (url.includes('/commits/deadbeef/check-runs')) {
        return jsonResponse(checkPayload);
      }
      if (url.includes('/commits/deadbeef/status')) {
        return jsonResponse({ statuses: [] });
      }
      if (url.endsWith('/pulls/10/merge') && init?.method === 'PUT') {
        mergeCalled += 1;
        return jsonResponse({ merged: true, sha: 'mergedsha' });
      }
      return jsonResponse({});
    }
  });
  await activate(mock.host, { env: { TEST_PAT: 'ghp_test_token' } });
  const svc = mock.providedServices.get('github').methods;

  // Failing -> blocked before ApprovalQueue
  await assert.rejects(
    () => svc.mergePull({ repo: 'agy-daddy/agy-daddy', number: 10, requireChecksPassing: true }),
    (err) => err.code === 'GITHUB_CI_NOT_PASSING'
  );
  assert.equal(mock.approvalsCalls.length, 0);
  assert.equal(mergeCalled, 0);

  // Pending -> blocked before ApprovalQueue
  checkPayload = { check_runs: [{ name: 'ci', status: 'in_progress', conclusion: null }] };
  await assert.rejects(
    () => svc.mergePull({ repo: 'agy-daddy/agy-daddy', number: 10, requireChecksPassing: true }),
    (err) => err.code === 'GITHUB_CI_NOT_PASSING'
  );
  assert.equal(mock.approvalsCalls.length, 0);
  assert.equal(mergeCalled, 0);

  // Passing -> proceeds to ApprovalQueue and merges
  checkPayload = { check_runs: [{ name: 'ci', status: 'completed', conclusion: 'success' }] };
  const okRes = await svc.mergePull({ repo: 'agy-daddy/agy-daddy', number: 10, requireChecksPassing: true });
  assert.equal(okRes.merged, true);
  assert.equal(mock.approvalsCalls.length, 1);
  assert.equal(mergeCalled, 1);

  // Passing check-run + failing legacy commit status -> blocked before ApprovalQueue
  let statusPayload = { total_count: 1, state: 'failure', statuses: [{ context: 'legacy/ci', state: 'failure', description: 'failed' }] };
  let statusHttpCode = 200;
  const statusMock = createMockHost({
    settings: { defaultMode: 'pat', defaultPatSource: 'env', defaultEnvVar: 'TEST_PAT' },
    fetchHandler: async (url) => {
      if (url.endsWith('/pulls/10')) {
        return jsonResponse({ number: 10, title: 'Demo PR', base: { ref: 'main' }, head: { ref: 'feat/x', sha: 'deadbeef' } });
      }
      if (url.includes('/commits/deadbeef/check-runs')) {
        return jsonResponse({ total_count: 1, check_runs: [{ name: 'ci', status: 'completed', conclusion: 'success' }] });
      }
      if (url.includes('/commits/deadbeef/status')) {
        if (statusHttpCode >= 400) return jsonResponse({ message: 'server error' }, statusHttpCode);
        return jsonResponse(statusPayload);
      }
      return jsonResponse({});
    }
  });
  await activate(statusMock.host, { env: { TEST_PAT: 'ghp_test_token' } });
  const statusSvc = statusMock.providedServices.get('github').methods;
  await assert.rejects(
    () => statusSvc.mergePull({ repo: 'agy-daddy/agy-daddy', number: 10, requireChecksPassing: true }),
    (err) => err.code === 'GITHUB_CI_NOT_PASSING'
  );
  assert.equal(statusMock.approvalsCalls.length, 0);

  // Passing check-run + /status HTTP 500 -> fails closed (blocked before ApprovalQueue)
  statusHttpCode = 500;
  await assert.rejects(
    () => statusSvc.mergePull({ repo: 'agy-daddy/agy-daddy', number: 10, requireChecksPassing: true }),
    (err) => err.code === 'GITHUB_CI_NOT_PASSING'
  );
  assert.equal(statusMock.approvalsCalls.length, 0);

  await deactivate();
});
