// @ts-check
'use strict';

const { execFile } = require('node:child_process');
const { KeychainStore, makeError } = require('./keychain-store');
const {
  AuthResolver,
  DEFAULT_KEYCHAIN_REF,
  buildKeychainRef,
  stripForbiddenSecretFields
} = require('./auth-resolver');
const { GitHubRestClient } = require('./rest-client');
const {
  normalizeRepoInfo,
  normalizeIssueItem,
  normalizePullItem,
  normalizeWorkflowRun,
  normalizeRelease,
  truncateAndRedactLogTail
} = require('./normalizer');
const enDict = require('../locales/en.json');
const zhDict = require('../locales/zh-CN.json');

function extractLocaleFromState(val) {
  if (!val) return '';
  if (typeof val === 'string') return val.trim();
  const obj = val && typeof val.value === 'object' && val.value !== null ? val.value : val;
  if (!obj || typeof obj !== 'object') return '';
  return String(obj.bcp47 || obj.locale || obj.lang || '').trim();
}

function createNodeTranslator(host) {
  return (key, params = {}) => {
    const raw = extractLocaleFromState(host?.state?.get?.('state:host.locale@1')) || 'zh-CN';
    const lang = raw.toLowerCase().startsWith('en') ? 'en' : 'zh-CN';
    const dict = lang === 'en' ? enDict : zhDict;
    let tpl = dict[key] || enDict[key] || key;
    for (const [k, v] of Object.entries(params)) {
      tpl = tpl.split(`{${k}}`).join(String(v ?? ''));
    }
    return tpl;
  };
}

function defaultExecGhCli(args = [], options = {}) {
  return new Promise((resolve) => {
    execFile('gh', args, {
      cwd: options.cwd || undefined,
      shell: false,
      windowsHide: true,
      timeout: options.timeoutMs || 15_000,
      maxBuffer: 8 * 1024 * 1024,
      encoding: 'utf8',
      env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1' }
    }, (err, stdout, stderr) => {
      if (err) {
        resolve({
          ok: false,
          code: err.code || 1,
          stdout: String(stdout || ''),
          stderr: String(stderr || err.message || '')
        });
        return;
      }
      resolve({
        ok: true,
        code: 0,
        stdout: String(stdout || ''),
        stderr: String(stderr || '')
      });
    });
  });
}

function parseGhAuthStatusText(text = '') {
  const str = String(text || '');
  const loginMatch = str.match(/Logged in to [^\s]+ account ([^\s(]+)/i)
    || str.match(/Logged in to [^\s]+ as ([^\s(]+)/i);
  const scopesMatch = str.match(/Token scopes:\s*(.+)/i);
  const scopes = scopesMatch
    ? scopesMatch[1]
      .replace(/['"`]/g, '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    : [];
  return {
    login: loginMatch ? loginMatch[1].trim() : null,
    scopes
  };
}

let disposers = [];

/** @param {import('../../agy-daddy-host/sdk/index.d.ts').AgyHostApi} host */
async function activate(host, options = {}) {
  disposers = [];
  const t = createNodeTranslator(host);
  const execGhFn = typeof options.execGhFn === 'function' ? options.execGhFn : defaultExecGhCli;
  const redactText = (text, extraSecrets = []) => {
    const raw = String(text || '');
    const secrets = Array.isArray(extraSecrets) ? extraSecrets.filter(Boolean) : [];
    if (host?.redactor && typeof host.redactor.redact === 'function') {
      return host.redactor.redact(raw, { extraSecrets: secrets });
    }
    let out = raw;
    for (const s of secrets) {
      if (s && typeof s === 'string') out = out.split(s).join('[REDACTED]');
    }
    return out;
  };

  const keychainStore = options.keychainStore || new KeychainStore({
    platform: options.platform,
    execFileFn: options.keychainExecFileFn,
    execStdinFn: options.keychainExecStdinFn,
    redactFn: redactText
  });

  const authResolver = new AuthResolver({
    storage: host.storage,
    getSettings: () => host.settings.get(),
    keychainStore,
    redactor: host.redactor,
    env: options.env || process.env,
    execGitFn: options.execGitFn,
    t
  });

  const auditLog = async (entry) => {
    try {
      const cleanEntry = {
        ts: new Date().toISOString(),
        action: String(entry?.action || ''),
        target: redactText(entry?.target || ''),
        outcome: String(entry?.outcome || 'allowed')
      };
      const storageAny = /** @type {any} */ (host?.storage);
      if (storageAny && typeof storageAny.appendLine === 'function') {
        await storageAny.appendLine('audit.log.jsonl', JSON.stringify(cleanEntry));
      }
    } catch {}
  };

  const restClient = new GitHubRestClient({
    fetchFn: options.fetchFn || ((url, init) => host.net.fetch(url, init)),
    approvals: host.approvals,
    redactFn: redactText,
    auditFn: auditLog,
    t
  });

  const publishStatusState = async (notify = false) => {
    const def = authResolver.getDefaultConfig();
    const projects = await authResolver.listProjects();
    const status = {
      defaultMode: def.mode,
      defaultPatSource: def.patSource,
      defaultEnvVar: def.envVar,
      projectCount: projects.length
    };
    try {
      await host.state.set('state:github.status@1', status);
      if (notify) {
        await host.events.emit('github:auth-changed@1', status);
      }
    } catch {}
    return status;
  };

  const stripSecretsFromSettingsIfNeeded = async () => {
    const cur = host.settings.get() || {};
    const cleaned = stripForbiddenSecretFields(cur);
    if (Object.keys(cleaned).length !== Object.keys(cur).length) {
      await host.settings.save(cleaned);
    }
  };
  await stripSecretsFromSettingsIfNeeded();

  const stopSettingsSub = host.settings.onChange(() => {
    void stripSecretsFromSettingsIfNeeded();
    void publishStatusState(true);
  });
  disposers.push(stopSettingsSub);

  const callWithAuth = async (params = {}, handlers = {}) => {
    const auth = await authResolver.resolveAuth({
      repoPath: params?.repoPath,
      repo: params?.repo
    });
    const mergedParams = {
      ...(params || {}),
      ...(auth.repo ? { repo: auth.repo } : {})
    };
    try {
      if (auth.mode === 'gh') {
        return await handlers.onGh(auth, mergedParams);
      }
      return await handlers.onPat(auth, mergedParams);
    } catch (err) {
      const cleanMsg = redactText(err?.message || String(err), auth.token ? [auth.token] : []);
      const wrapped = makeError(err?.code || 'GITHUB_ERROR', cleanMsg, {
        ...(err?.hint ? { hint: redactText(err.hint, auth.token ? [auth.token] : []) } : {}),
        ...(err?.approvalId ? { approvalId: err.approvalId } : {}),
        ...(err?.approvalStatus ? { approvalStatus: err.approvalStatus } : {})
      });
      throw wrapped;
    }
  };

  const getGhAuthStatus = async (auth) => {
    const res = await execGhFn(['auth', 'status']);
    const combined = `${res.stdout || ''}\n${res.stderr || ''}`;
    if (res.code === 'ENOENT' || /ENOENT|spawn gh/i.test(combined)) {
      return {
        ok: false,
        mode: 'gh',
        source: 'gh',
        ready: false,
        login: null,
        scopes: [],
        errorCode: 'GH_NOT_INSTALLED',
        hint: 'Install GitHub CLI (gh) and run "gh auth login", or switch this project to PAT mode.'
      };
    }
    if (!res.ok) {
      return {
        ok: false,
        mode: 'gh',
        source: 'gh',
        ready: false,
        login: null,
        scopes: [],
        errorCode: 'GH_AUTH_REQUIRED',
        hint: 'Run "gh auth login" in your terminal, or switch this project to PAT mode.'
      };
    }
    const parsed = parseGhAuthStatusText(combined);
    let login = parsed.login;
    if (!login) {
      const userRes = await execGhFn(['api', 'user', '--jq', '.login']);
      if (userRes.ok && userRes.stdout.trim()) {
        login = userRes.stdout.trim();
      }
    }
    return {
      ok: true,
      mode: 'gh',
      source: 'gh',
      ready: true,
      login: login || null,
      scopes: parsed.scopes
    };
  };

  const serviceMethods = {
    async getAuthStatus(params = {}) {
      let auth;
      try {
        auth = await authResolver.resolveAuth({
          repoPath: params?.repoPath,
          repo: params?.repo
        });
      } catch (err) {
        const policy = await authResolver.resolvePolicy({
          repoPath: params?.repoPath,
          repo: params?.repo
        });
        return {
          ok: false,
          mode: policy.mode,
          source: policy.mode === 'gh' ? 'gh' : policy.patSource,
          ready: false,
          login: null,
          scopes: [],
          errorCode: err?.code || 'PAT_MISSING',
          hint: redactText(err?.hint || err?.message || t('node.authNotConfigured'))
        };
      }
      if (auth.mode === 'gh') {
        return getGhAuthStatus(auth);
      }
      return restClient.getAuthStatus({ token: auth.token, source: auth.source });
    },

    getRepoInfo(params = {}) {
      return callWithAuth(params, {
        onGh: async (_auth, p) => {
          const res = await host.github.getRepoInfo(p);
          return { ok: true, repo: normalizeRepoInfo(res?.repo || {}) };
        },
        onPat: (auth, p) => restClient.getRepoInfo({ token: auth.token, repo: p.repo })
      });
    },

    listIssues(params = {}) {
      return callWithAuth(params, {
        onGh: async (_auth, p) => {
          const res = await host.github.listIssues(p);
          return {
            ok: true,
            state: res?.state || p.state || 'open',
            issues: (Array.isArray(res?.issues) ? res.issues : []).map(normalizeIssueItem)
          };
        },
        onPat: (auth, p) => restClient.listIssues({ ...p, token: auth.token, repo: p.repo })
      });
    },

    getIssue(params = {}) {
      return callWithAuth(params, {
        onGh: async (_auth, p) => {
          const res = await host.github.getIssue(p);
          /** @type {ReturnType<typeof normalizeIssueItem> & { comments?: any[] }} */
          const issue = normalizeIssueItem(res?.issue || {});
          const rawIssue = /** @type {any} */ (res?.issue);
          if (Array.isArray(rawIssue?.comments)) {
            issue.comments = rawIssue.comments.map((c) => ({
              id: c.id || null,
              body: c.body || '',
              author: { login: c.author?.login || '' },
              createdAt: c.createdAt || ''
            }));
          }
          return { ok: true, issue };
        },
        onPat: (auth, p) => restClient.getIssue({ ...p, token: auth.token, repo: p.repo })
      });
    },

    createIssue(params = {}) {
      return callWithAuth(params, {
        onGh: async (_auth, p) => {
          const res = await host.github.createIssue(p);
          await auditLog({ action: 'createIssue', target: p.repo || p.repoPath || p.title, outcome: 'allowed' });
          return res;
        },
        onPat: (auth, p) => restClient.createIssue({ ...p, token: auth.token, repo: p.repo })
      });
    },

    updateIssue(params = {}) {
      return callWithAuth(params, {
        onGh: async (_auth, p) => {
          const res = await host.github.updateIssue(p);
          await auditLog({ action: 'updateIssue', target: `${p.repo || p.repoPath || ''}#${p.number}`, outcome: 'allowed' });
          return res;
        },
        onPat: (auth, p) => restClient.updateIssue({ ...p, token: auth.token, repo: p.repo })
      });
    },

    commentIssue(params = {}) {
      return callWithAuth(params, {
        onGh: async (_auth, p) => {
          const res = await host.github.commentIssue(p);
          await auditLog({ action: 'commentIssue', target: `${p.repo || p.repoPath || ''}#${p.number}`, outcome: 'allowed' });
          return res;
        },
        onPat: (auth, p) => restClient.commentIssue({ ...p, token: auth.token, repo: p.repo })
      });
    },

    listPulls(params = {}) {
      return callWithAuth(params, {
        onGh: async (_auth, p) => {
          const res = await host.github.listPulls(p);
          return {
            ok: true,
            state: res?.state || p.state || 'open',
            pulls: (Array.isArray(res?.pulls) ? res.pulls : []).map(normalizePullItem)
          };
        },
        onPat: (auth, p) => restClient.listPulls({ ...p, token: auth.token, repo: p.repo })
      });
    },

    getPull(params = {}) {
      return callWithAuth(params, {
        onGh: async (_auth, p) => {
          const res = await host.github.getPull(p);
          return { ok: true, pull: normalizePullItem(res?.pull || {}) };
        },
        onPat: (auth, p) => restClient.getPull({ ...p, token: auth.token, repo: p.repo })
      });
    },

    getPullDiff(params = {}) {
      return callWithAuth(params, {
        onGh: (_auth, p) => host.github.getPullDiff(p),
        onPat: (auth, p) => restClient.getPullDiff({ ...p, token: auth.token, repo: p.repo })
      });
    },

    createPull(params = {}) {
      return callWithAuth(params, {
        onGh: async (_auth, p) => {
          const res = await host.github.createPull(p);
          await auditLog({ action: 'createPull', target: p.repo || p.repoPath || p.title, outcome: 'allowed' });
          return res;
        },
        onPat: (auth, p) => restClient.createPull({ ...p, token: auth.token, repo: p.repo })
      });
    },

    commentPull(params = {}) {
      return callWithAuth(params, {
        onGh: async (_auth, p) => {
          const res = await host.github.commentPull(p);
          await auditLog({ action: 'commentPull', target: `${p.repo || p.repoPath || ''}#${p.number}`, outcome: 'allowed' });
          return res;
        },
        onPat: (auth, p) => restClient.commentPull({ ...p, token: auth.token, repo: p.repo })
      });
    },

    reviewPull(params = {}) {
      return callWithAuth(params, {
        onGh: async (_auth, p) => {
          const res = await host.github.reviewPull(p);
          await auditLog({ action: 'reviewPull', target: `${p.repo || p.repoPath || ''}#${p.number}`, outcome: 'allowed' });
          return res;
        },
        onPat: (auth, p) => restClient.reviewPull({ ...p, token: auth.token, repo: p.repo })
      });
    },

    mergePull(params = {}) {
      return callWithAuth(params, {
        // gh mode: strictly pass through to host.github.mergePull (no duplicate approval in plugin)
        onGh: (_auth, p) => host.github.mergePull(p),
        // pat mode: Before-Action Guard in restClient.mergePull calls host.approvals.requestAndWait first
        onPat: (auth, p) => restClient.mergePull({
          ...p,
          token: auth.token,
          repo: p.repo,
          repoPath: p.repoPath || auth.repoPath
        })
      });
    },

    getPullChecks(params = {}) {
      return callWithAuth(params, {
        onGh: (_auth, p) => host.github.getPullChecks(p),
        onPat: (auth, p) => restClient.getPullChecks({ ...p, token: auth.token, repo: p.repo })
      });
    },

    listWorkflowRuns(params = {}) {
      return callWithAuth(params, {
        onGh: async (_auth, p) => {
          const res = await host.github.listWorkflowRuns(p);
          return {
            ok: true,
            runs: (Array.isArray(res?.runs) ? res.runs : []).map(normalizeWorkflowRun)
          };
        },
        onPat: (auth, p) => restClient.listWorkflowRuns({ ...p, token: auth.token, repo: p.repo })
      });
    },

    getFailedCheckLogs(params = {}) {
      return callWithAuth(params, {
        onGh: async (auth, p) => {
          let runId = p.runId ? Number(p.runId) : null;
          if (!runId && p.number) {
            const pullRes = await host.github.getPull({ repoPath: p.repoPath, repo: p.repo, number: p.number });
            const headBranch = pullRes?.pull?.headRefName;
            const runsRes = await host.github.listWorkflowRuns({ repoPath: p.repoPath, repo: p.repo, branch: headBranch, limit: 20 });
            const failed = (/** @type {any[]} */ (runsRes?.runs || [])).find((r) => ['failure', 'timed_out', 'action_required', 'startup_failure'].includes(String(r.conclusion || '').toLowerCase()));
            runId = failed?.databaseId || null;
          }
          if (!runId) {
            return { ok: true, runId: null, jobId: null, jobName: null, truncated: false, totalLines: 0, returnedLines: 0, logs: '' };
          }
          const args = ['run', 'view', String(runId), '--log-failed'];
          if (p.repo) args.push('-R', p.repo);
          const res = await execGhFn(args, { cwd: auth.repoPath || undefined });
          if (!res.ok) {
            if (res.code === 'ENOENT') throw makeError('GH_NOT_INSTALLED', 'gh CLI is not installed');
            throw makeError('GH_COMMAND_FAILED', redactText(res.stderr || 'Failed to fetch gh run logs'));
          }
          const tail = truncateAndRedactLogTail(res.stdout, {
            maxLines: p.maxLines,
            maxBytes: p.maxBytes,
            redactFn: redactText
          });
          return {
            ok: true,
            runId,
            jobId: null,
            jobName: null,
            ...tail
          };
        },
        onPat: (auth, p) => restClient.getFailedCheckLogs({ ...p, token: auth.token, repo: p.repo })
      });
    },

    listReleases(params = {}) {
      return callWithAuth(params, {
        onGh: async (_auth, p) => {
          const res = await host.github.listReleases(p);
          return {
            ok: true,
            releases: (Array.isArray(res?.releases) ? res.releases : []).map(normalizeRelease)
          };
        },
        onPat: (auth, p) => restClient.listReleases({ ...p, token: auth.token, repo: p.repo })
      });
    }
  };

  await host.services.provide('github', serviceMethods, { version: '1.0.0', realm: 'node' });

  const buildUiConfigPayload = async () => {
    const def = authResolver.getDefaultConfig();
    const projects = await authResolver.listProjects();
    const defaultKeychainSet = await keychainStore.hasSecret(DEFAULT_KEYCHAIN_REF);
    const enrichedProjects = await Promise.all(projects.map(async (proj) => ({
      ...proj,
      hasKeychainSecret: proj.patSource === 'keychain' ? await keychainStore.hasSecret(proj.keyRef) : false
    })));
    return {
      ok: true,
      defaultConfig: {
        ...def,
        hasKeychainSecret: defaultKeychainSet
      },
      projects: enrichedProjects,
      keychainSupported: keychainStore.isPlatformSupported()
    };
  };

  if (host.bridge && typeof host.bridge.registerRoute === 'function') {
    disposers.push(await host.bridge.registerRoute('/config', async () => buildUiConfigPayload()));

    disposers.push(await host.bridge.registerRoute('/projects/save', async (/** @type {any} */ req) => {
      const body = req?.body || req || {};
      const entry = await authResolver.saveProject(body);
      if (typeof body.pat === 'string' && body.pat.trim() && entry.patSource === 'keychain') {
        await keychainStore.setSecret(entry.keyRef, body.pat.trim());
      }
      await publishStatusState(true);
      return buildUiConfigPayload();
    }));

    disposers.push(await host.bridge.registerRoute('/projects/delete', async (/** @type {any} */ req) => {
      const body = req?.body || req || {};
      const delRes = await authResolver.deleteProject(body.id || body.repoPath);
      if (body.clearKeychain !== false && delRes?.removed?.keyRef) {
        try { await keychainStore.deleteSecret(delRes.removed.keyRef); } catch {}
      }
      await publishStatusState(true);
      return buildUiConfigPayload();
    }));

    disposers.push(await host.bridge.registerRoute('/keychain/set', async (/** @type {any} */ req) => {
      const body = req?.body || req || {};
      const refKey = body.projectId && body.projectId !== '__default__'
        ? buildKeychainRef(body.projectId)
        : DEFAULT_KEYCHAIN_REF;
      await keychainStore.setSecret(refKey, body.pat);
      await publishStatusState(true);
      return buildUiConfigPayload();
    }));

    disposers.push(await host.bridge.registerRoute('/keychain/clear', async (/** @type {any} */ req) => {
      const body = req?.body || req || {};
      const refKey = body.projectId && body.projectId !== '__default__'
        ? buildKeychainRef(body.projectId)
        : DEFAULT_KEYCHAIN_REF;
      await keychainStore.deleteSecret(refKey);
      await publishStatusState(true);
      return buildUiConfigPayload();
    }));

    disposers.push(await host.bridge.registerRoute('/test-auth', async (/** @type {any} */ req) => {
      const body = req?.body || req || {};
      return serviceMethods.getAuthStatus({
        repoPath: body.repoPath,
        repo: body.repo
      });
    }));
  }

  if (host.commands && typeof host.commands.register === 'function') {
    disposers.push(await host.commands.register('github.test-auth', async () => {
      const status = await serviceMethods.getAuthStatus({});
      if (status.ok) {
        return {
          ok: true,
          status,
          message: t('node.authConnected', {
            mode: status.mode,
            source: status.source,
            login: status.login || t('node.authAuthenticated')
          })
        };
      }
      return {
        ok: false,
        status,
        error: `${status.errorCode || 'AUTH_FAILED'}: ${status.hint || t('node.authFailed')}`
      };
    }));
  }

  await publishStatusState(false);

  return {
    serviceMethods,
    authResolver,
    keychainStore,
    restClient
  };
}

async function deactivate() {
  for (const d of disposers) {
    try {
      if (typeof d === 'function') await d();
    } catch {}
  }
  disposers = [];
}

module.exports = {
  activate,
  deactivate,
  parseGhAuthStatusText
};
