// @ts-check
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { makeError } = require('./keychain-store');

const PROJECTS_STORAGE_KEY = 'projects.json';
const DEFAULT_KEYCHAIN_REF = 'agy-daddy.github:__default__';
const REPO_SLUG_RE = /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/;
const FORBIDDEN_SECRET_KEYS = new Set(['pat', 'token', 'secret', 'password', 'accessToken', 'apiKey']);

function normalizeRepoPath(rawPath) {
  const trimmed = String(rawPath || '').trim();
  if (!trimmed) return '';
  return path.resolve(trimmed);
}

function parseGitHubSlugFromRemoteUrl(rawUrl = '') {
  const url = String(rawUrl || '').trim();
  if (!url) return '';
  const sshMatch = url.match(/^git@github\.com:([^/]+\/[^/]+?)(?:\.git)?\/?$/i);
  if (sshMatch && REPO_SLUG_RE.test(sshMatch[1])) return sshMatch[1];
  const sshProtoMatch = url.match(/^ssh:\/\/(?:[^@]+@)?github\.com\/([^/]+\/[^/]+?)(?:\.git)?\/?$/i);
  if (sshProtoMatch && REPO_SLUG_RE.test(sshProtoMatch[1])) return sshProtoMatch[1];
  const httpsMatch = url.match(/^https?:\/\/(?:[^@]+@)?github\.com\/([^/]+\/[^/]+?)(?:\.git)?\/?$/i);
  if (httpsMatch && REPO_SLUG_RE.test(httpsMatch[1])) return httpsMatch[1];
  return '';
}

function buildProjectKey({ repoPath = '', repo = '' } = {}) {
  const normPath = normalizeRepoPath(repoPath);
  if (normPath) {
    const hash = crypto.createHash('sha256').update(normPath).digest('hex').slice(0, 12);
    const base = path.basename(normPath).replace(/[^a-zA-Z0-9._-]/g, '_') || 'repo';
    return `${base}-${hash}`;
  }
  const cleanRepo = String(repo || '').trim();
  if (cleanRepo) {
    return `repo-${cleanRepo.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
  }
  return 'default';
}

function buildKeychainRef(projectKey) {
  const key = String(projectKey || '').trim() || '__default__';
  return `agy-daddy.github:${key}`;
}

function stripForbiddenSecretFields(obj) {
  if (!obj || typeof obj !== 'object') return {};
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (FORBIDDEN_SECRET_KEYS.has(k)) continue;
    out[k] = v;
  }
  return out;
}

function defaultExecGit(args, cwd) {
  return new Promise((resolve) => {
    execFile('git', args, {
      cwd,
      shell: false,
      windowsHide: true,
      timeout: 5000,
      encoding: 'utf8'
    }, (err, stdout, stderr) => {
      if (err) {
        resolve({ ok: false, stdout: String(stdout || ''), stderr: String(stderr || err.message || '') });
        return;
      }
      resolve({ ok: true, stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

class AuthResolver {
  constructor({
    storage,
    getSettings,
    keychainStore,
    redactor = null,
    env = process.env,
    execGitFn = defaultExecGit,
    t = null
  }) {
    this.storage = storage;
    this.getSettings = typeof getSettings === 'function' ? getSettings : (() => ({}));
    this.keychainStore = keychainStore;
    this.redactor = redactor;
    this.env = env || process.env;
    this.execGitFn = execGitFn;
    this.t = typeof t === 'function' ? t : null;
  }

  redactText(text, extraSecrets = []) {
    const raw = String(text || '');
    const secrets = Array.isArray(extraSecrets) ? extraSecrets.filter(Boolean) : [];
    if (this.redactor && typeof this.redactor.redact === 'function') {
      return this.redactor.redact(raw, { extraSecrets: secrets });
    }
    let out = raw;
    for (const s of secrets) {
      if (s && typeof s === 'string') {
        out = out.split(s).join('[REDACTED]');
      }
    }
    return out;
  }

  getDefaultConfig() {
    const raw = this.getSettings() || {};
    const mode = raw.defaultMode === 'pat' ? 'pat' : 'gh';
    const patSource = raw.defaultPatSource === 'env' ? 'env' : 'keychain';
    const envVar = String(raw.defaultEnvVar || 'GITHUB_TOKEN').trim() || 'GITHUB_TOKEN';
    return {
      mode,
      patSource,
      envVar,
      keyRef: DEFAULT_KEYCHAIN_REF
    };
  }

  async listProjects() {
    const data = await this.storage.readJson(PROJECTS_STORAGE_KEY, { projects: [] });
    const list = Array.isArray(data?.projects) ? data.projects : [];
    return list.map((item) => this._normalizeProjectEntry(item));
  }

  _normalizeProjectEntry(raw = {}) {
    const repoPath = normalizeRepoPath(raw.repoPath || '');
    const repo = String(raw.repo || '').trim();
    const id = String(raw.id || buildProjectKey({ repoPath, repo })).trim();
    const mode = raw.mode === 'pat' ? 'pat' : 'gh';
    const patSource = raw.patSource === 'env' ? 'env' : 'keychain';
    const envVar = String(raw.envVar || 'GITHUB_TOKEN').trim() || 'GITHUB_TOKEN';
    const keyRef = String(raw.keyRef || buildKeychainRef(id)).trim();
    return stripForbiddenSecretFields({
      id,
      repoPath,
      repo,
      mode,
      patSource,
      envVar,
      keyRef,
      updatedAt: raw.updatedAt || new Date().toISOString()
    });
  }

  async saveProject(input = {}) {
    const repoPath = normalizeRepoPath(input.repoPath || '');
    const repo = String(input.repo || '').trim();
    if (!repoPath && !repo) {
      throw makeError('GITHUB_INVALID_INPUT', 'Either repoPath or repo (owner/repo) is required');
    }
    if (repo && !REPO_SLUG_RE.test(repo)) {
      throw makeError('GITHUB_INVALID_REPO', `Invalid GitHub repo slug: ${repo}`);
    }

    const projects = await this.listProjects();
    const id = String(input.id || buildProjectKey({ repoPath, repo })).trim();
    const entry = this._normalizeProjectEntry({
      ...input,
      id,
      repoPath,
      repo,
      updatedAt: new Date().toISOString()
    });

    const idx = projects.findIndex((p) => (
      p.id === entry.id
      || (entry.repoPath && p.repoPath === entry.repoPath)
      || (entry.repo && !entry.repoPath && p.repo === entry.repo && !p.repoPath)
    ));
    if (idx >= 0) {
      projects[idx] = entry;
    } else {
      projects.push(entry);
    }
    await this.storage.writeJson(PROJECTS_STORAGE_KEY, { projects });
    return entry;
  }

  async deleteProject(idOrPath) {
    const target = String(idOrPath || '').trim();
    if (!target) return { ok: true, deleted: false };
    const normTarget = path.isAbsolute(target) ? normalizeRepoPath(target) : '';
    const projects = await this.listProjects();
    const removed = projects.find((p) => p.id === target || (normTarget && p.repoPath === normTarget));
    const next = projects.filter((p) => p.id !== target && (!normTarget || p.repoPath !== normTarget));
    await this.storage.writeJson(PROJECTS_STORAGE_KEY, { projects: next });
    return { ok: true, deleted: Boolean(removed), removed: removed || null };
  }

  async resolveRepoSlug({ repoPath = '', repo = '' } = {}) {
    const explicit = String(repo || '').trim();
    if (explicit) {
      if (!REPO_SLUG_RE.test(explicit)) {
        throw makeError('GITHUB_INVALID_REPO', `Invalid GitHub repo slug: ${explicit}`);
      }
      return explicit;
    }

    const normPath = normalizeRepoPath(repoPath);
    if (!normPath) return '';

    const projects = await this.listProjects();
    const matched = projects.find((p) => p.repoPath === normPath && p.repo);
    if (matched?.repo) return matched.repo;

    // Fast-path: read .git/config directly if present
    const gitConfigPath = path.join(normPath, '.git', 'config');
    if (fs.existsSync(gitConfigPath)) {
      try {
        const cfgText = fs.readFileSync(gitConfigPath, 'utf8');
        const originMatch = cfgText.match(/\[remote "origin"\][\s\S]*?url\s*=\s*(.+)/);
        if (originMatch) {
          const slug = parseGitHubSlugFromRemoteUrl(originMatch[1]);
          if (slug) return slug;
        }
      } catch {}
    }

    if (fs.existsSync(normPath)) {
      const res = await this.execGitFn(['remote', 'get-url', 'origin'], normPath);
      if (res?.ok && res.stdout) {
        const slug = parseGitHubSlugFromRemoteUrl(res.stdout);
        if (slug) return slug;
      }
    }

    return '';
  }

  async resolvePolicy({ repoPath = '', repo = '' } = {}) {
    const normPath = normalizeRepoPath(repoPath);
    const cleanRepo = String(repo || '').trim();
    const projects = await this.listProjects();

    let matched = null;
    if (normPath) {
      matched = projects.find((p) => p.repoPath === normPath) || null;
    }
    if (!matched && cleanRepo) {
      matched = projects.find((p) => p.repo === cleanRepo) || null;
    }

    if (matched) {
      return {
        scope: 'project',
        projectId: matched.id,
        repoPath: normPath || matched.repoPath,
        repo: cleanRepo || matched.repo,
        mode: matched.mode,
        patSource: matched.patSource,
        envVar: matched.envVar,
        keyRef: matched.keyRef
      };
    }

    const def = this.getDefaultConfig();
    return {
      scope: 'default',
      projectId: '__default__',
      repoPath: normPath,
      repo: cleanRepo,
      mode: def.mode,
      patSource: def.patSource,
      envVar: def.envVar,
      keyRef: def.keyRef
    };
  }

  async resolveAuth({ repoPath = '', repo = '' } = {}) {
    const policy = await this.resolvePolicy({ repoPath, repo });
    const resolvedRepo = policy.repo || await this.resolveRepoSlug({ repoPath: policy.repoPath, repo: policy.repo });

    if (policy.mode === 'gh') {
      return {
        ...policy,
        repo: resolvedRepo,
        source: 'gh',
        token: null
      };
    }

    if (policy.patSource === 'env') {
      const varName = policy.envVar || 'GITHUB_TOKEN';
      const token = String(this.env?.[varName] || '').trim();
      if (!token) {
        throw makeError(
          'PAT_MISSING',
          `Environment variable ${varName} is not set or empty`,
          {
            hint: this.t
              ? this.t('node.hintEnvPat', { varName })
              : `Ensure ${varName} is exported in Antigravity's process environment, or switch PAT source to System Keychain.`
          }
        );
      }
      return {
        ...policy,
        repo: resolvedRepo,
        source: 'env',
        token
      };
    }

    // Keychain source
    const token = await this.keychainStore.getSecret(policy.keyRef);
    if (!token) {
      throw makeError(
        'PAT_MISSING',
        `No PAT found in System Keychain for reference ${policy.keyRef}`,
        {
          hint: this.t
            ? this.t('node.hintKeychainPat')
            : 'Open Settings -> agy-daddy.github and save a PAT into System Keychain.'
        }
      );
    }
    return {
      ...policy,
      repo: resolvedRepo,
      source: 'keychain',
      token
    };
  }
}

module.exports = {
  PROJECTS_STORAGE_KEY,
  DEFAULT_KEYCHAIN_REF,
  REPO_SLUG_RE,
  normalizeRepoPath,
  parseGitHubSlugFromRemoteUrl,
  buildProjectKey,
  buildKeychainRef,
  stripForbiddenSecretFields,
  AuthResolver
};
