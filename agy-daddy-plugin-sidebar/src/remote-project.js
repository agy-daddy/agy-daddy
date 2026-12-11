// @ts-check
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');

const DEFAULT_EXEC_TIMEOUT_MS = 120_000;
const DEFAULT_PREFLIGHT_TIMEOUT_MS = 3000;
const MOUNT_PROBE_TIMEOUT_MS = 1500;
const CANCEL_KILL_GRACE_MS = 1500;
const MAX_JOBS = 100;
const MAX_BROWSE_ENTRIES = 200;

const OWNER_REPO_SHORTHAND_RE = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+(?:\.git)?$/;
const ALLOWED_GITHUB_URL_RE = /^(?:https:\/\/github\.com\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+(?:\.git)?\/?|git@github\.com:[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+(?:\.git)?|ssh:\/\/git@github\.com\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+(?:\.git)?)$/i;
const GDRIVE_FOLDER_URL_RE = /^https?:\/\/drive\.google\.com\/(?:drive\/(?:u\/\d+\/)?folders\/|open\?id=)([A-Za-z0-9_-]{8,})/i;
const GDRIVE_ID_RE = /^[A-Za-z0-9_-]{8,}$/;
const MY_DRIVE_DIR_NAMES = ['My Drive', '我的云端硬盘', 'マイドライブ', 'Mon Drive', 'Meine Ablage', 'Mi unidad'];
const AUTH_ERROR_RE = /Authentication failed|Permission denied|could not read Username|could not read Password|terminal prompts disabled|unauthorized|invalid_grant|token expired|not authenticated|no account|auth login|not logged|didn't find section in config|\b401\b|\b403\b/i;
const NOT_FOUND_ERROR_RE = /Repository not found|does not appear to be a git repository|directory not found|object not found|file not found|\b404\b/i;

function isPlainObject(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function validateSafeCliArg(val, fieldName) {
  if (typeof val !== 'string') return { ok: true, value: '' };
  const s = val.trim();
  if (!s) return { ok: true, value: '' };
  if (s.startsWith('-')) {
    return {
      ok: false,
      error: 'INVALID_ARGUMENT_INJECTION',
      field: fieldName,
      message: `${fieldName} cannot start with '-'`
    };
  }
  if (/[\0\r\n]/.test(s)) {
    return {
      ok: false,
      error: 'INVALID_ARGUMENT_INJECTION',
      field: fieldName,
      message: `${fieldName} contains control characters`
    };
  }
  return { ok: true, value: s };
}

function validateSingleFolderName(raw, fieldName = 'localDirName') {
  const argCheck = validateSafeCliArg(raw, fieldName);
  if (!argCheck.ok) return argCheck;
  const s = argCheck.value;
  if (
    !s
    || s === '.'
    || s === '..'
    || s.includes('/')
    || s.includes('\\')
    || /[*?"<>|:]/.test(s)
    || path.basename(s) !== s
  ) {
    return {
      ok: false,
      error: 'INVALID_DIR_NAME',
      field: fieldName,
      message: 'Directory name must be a single valid folder name'
    };
  }
  return { ok: true, value: s };
}

function resolveGithubCloneSpec(rawSpec) {
  const check = validateSafeCliArg(rawSpec, 'repoSpec');
  if (!check.ok) return check;
  const s = check.value;
  if (!s) {
    return { ok: false, error: 'MISSING_REPO_SPEC', message: 'Repository URL or owner/repo is required' };
  }
  if (/\s/.test(s)) {
    return { ok: false, error: 'INVALID_GITHUB_URL', message: 'GitHub repository address cannot contain spaces' };
  }
  if (OWNER_REPO_SHORTHAND_RE.test(s)) {
    const clean = s.replace(/\.git$/i, '');
    const defaultDirName = clean.split('/')[1];
    return {
      ok: true,
      cloneUrl: `https://github.com/${clean}.git`,
      ownerRepo: clean,
      defaultDirName
    };
  }
  if (ALLOWED_GITHUB_URL_RE.test(s)) {
    const clean = s.replace(/\/+$/, '');
    const m = clean.match(/github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/i);
    const ownerRepo = m ? m[1] : '';
    const defaultDirName = ownerRepo ? ownerRepo.split('/')[1] : path.basename(clean, '.git');
    return {
      ok: true,
      cloneUrl: clean,
      ownerRepo,
      defaultDirName
    };
  }
  return {
    ok: false,
    error: 'INVALID_GITHUB_URL',
    message: 'Only GitHub HTTPS, SSH, or owner/repo shorthand is supported'
  };
}

function normalizeGoogleDriveCliSource(rawSource, cliTool = 'rclone') {
  const check = validateSafeCliArg(rawSource, 'folderIdOrPath');
  if (!check.ok) return check;
  const s = check.value;
  if (!s) {
    return { ok: false, error: 'INVALID_GDRIVE_SOURCE', message: 'Google Drive folder path or ID is required' };
  }
  const urlMatch = s.match(GDRIVE_FOLDER_URL_RE);
  if (urlMatch) {
    return {
      ok: true,
      value: urlMatch[1],
      isUrlId: true,
      defaultDirName: `gdrive-${urlMatch[1].slice(0, 10)}`
    };
  }
  if (/^https?:\/\//i.test(s)) {
    return {
      ok: false,
      error: 'INVALID_GDRIVE_SOURCE',
      message: 'Unsupported URL. Provide a Google Drive folder URL, folder ID, or remote folder path'
    };
  }
  if (cliTool === 'gdrive' && !GDRIVE_ID_RE.test(s)) {
    return {
      ok: false,
      error: 'INVALID_GDRIVE_SOURCE',
      message: 'Invalid Google Drive folder ID'
    };
  }
  const cleaned = s.replace(/^\/+|\/+$/g, '');
  const segs = cleaned.split(/[\\/]/).filter(Boolean);
  const defaultDirName = segs[segs.length - 1] || 'drive-project';
  return {
    ok: true,
    value: cliTool === 'gdrive' ? s : cleaned,
    isUrlId: false,
    defaultDirName
  };
}

function withTimeout(promise, ms, code = 'TIMEOUT') {
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(Object.assign(new Error(code), { code }));
    }, ms);
    timer.unref?.();
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function buildNonInteractiveEnv(extraEnv = {}) {
  return {
    ...process.env,
    ...extraEnv,
    GIT_TERMINAL_PROMPT: '0',
    GH_PROMPT_DISABLED: '1',
    GCM_INTERACTIVE: 'never',
    LC_ALL: 'C.UTF-8'
  };
}

function runSpawnPromise(spawnFn, bin, args, { timeoutMs = DEFAULT_PREFLIGHT_TIMEOUT_MS, env = {}, onChild = null } = {}) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let killTimer = null;
    let timeoutTimer = null;

    let child;
    try {
      child = spawnFn(bin, args, {
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: buildNonInteractiveEnv(env)
      });
    } catch (err) {
      resolve({
        ok: false,
        code: -1,
        spawnError: err?.code || err?.message || 'SPAWN_FAILED',
        stdout: '',
        stderr: String(err?.message || '')
      });
      return;
    }

    if (typeof onChild === 'function') {
      onChild(child);
    }

    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (killTimer) clearTimeout(killTimer);
      resolve(result);
    };

    timeoutTimer = setTimeout(() => {
      try { child.kill('SIGTERM'); } catch {}
      killTimer = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch {}
      }, CANCEL_KILL_GRACE_MS);
      killTimer.unref?.();
      finish({ ok: false, code: -1, timedOut: true, stdout, stderr });
    }, timeoutMs);
    timeoutTimer.unref?.();

    child.stdout?.on('data', (chunk) => { stdout += String(chunk); });
    child.stderr?.on('data', (chunk) => { stderr += String(chunk); });
    child.on('error', (err) => {
      finish({ ok: false, code: -1, spawnError: err?.code || err?.message || 'SPAWN_ERROR', stdout, stderr });
    });
    child.on('close', (code, signal) => {
      finish({ ok: code === 0, code, signal: signal || null, stdout, stderr });
    });
  });
}

function parseGhAuthOutput(combinedOutput) {
  const accounts = [];
  let activeAccount = null;
  const lines = String(combinedOutput || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/Logged in to [^\s]+ account ([^\s(]+)/i);
    if (m) {
      const acct = m[1].trim();
      if (acct && !accounts.includes(acct)) accounts.push(acct);
      const windowText = lines.slice(i, i + 4).join(' ');
      if (/Active account:\s*true/i.test(windowText) || !activeAccount) {
        activeAccount = acct;
      }
    }
  }
  return {
    ghAuthenticated: accounts.length > 0,
    activeAccount,
    accounts
  };
}

function parseRcloneRemotes(stdout) {
  const driveRemotes = [];
  const lines = String(stdout || '').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const m = trimmed.match(/^([^\s:]+):\s*(\S+)/);
    if (m && m[2].toLowerCase() === 'drive') {
      driveRemotes.push(m[1]);
    }
  }
  return driveRemotes;
}

function createRemoteProjectProvisioner(options = {}) {
  const workspaceOrg = options.workspaceOrg;
  const spawnFn = typeof options.spawnFn === 'function' ? options.spawnFn : spawn;
  const execTimeoutMs = Number.isFinite(Number(options.execTimeoutMs)) && Number(options.execTimeoutMs) > 0
    ? Number(options.execTimeoutMs)
    : DEFAULT_EXEC_TIMEOUT_MS;
  const preflightTimeoutMs = Number.isFinite(Number(options.preflightTimeoutMs)) && Number(options.preflightTimeoutMs) > 0
    ? Number(options.preflightTimeoutMs)
    : DEFAULT_PREFLIGHT_TIMEOUT_MS;
  const gdriveScanRoots = options.gdriveScanRoots;
  const getDefaultWorktreeRoot = typeof options.getDefaultWorktreeRoot === 'function'
    ? options.getDefaultWorktreeRoot
    : () => path.join(os.homedir(), 'antigravity-workspace');
  const createProjectFn = typeof options.createProjectFn === 'function' ? options.createProjectFn : null;
  const checkDuplicateProjectFn = typeof options.checkDuplicateProjectFn === 'function' ? options.checkDuplicateProjectFn : null;
  const onJobUpdated = typeof options.onJobUpdated === 'function' ? options.onJobUpdated : null;

  const normalizeLocalPath = (raw) => workspaceOrg?.normalizeLocalPath?.(raw)
    || (typeof raw === 'string' && raw.trim() ? path.resolve(raw.trim().replace(/^~(?=$|[\\/])/, os.homedir())) : '');
  const isForbiddenSystemRoot = (p) => Boolean(workspaceOrg?.isForbiddenSystemRoot?.(p));
  const isSameOrInside = (child, parent) => {
    if (workspaceOrg?.isSameOrInside) return workspaceOrg.isSameOrInside(child, parent);
    const rel = path.relative(parent, child);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  };
  const findDeepestExistingAncestor = (p) => {
    if (workspaceOrg?.findDeepestExistingAncestor) return workspaceOrg.findDeepestExistingAncestor(p);
    let cur = p;
    while (cur && !fs.existsSync(cur)) {
      const next = path.dirname(cur);
      if (next === cur) break;
      cur = next;
    }
    return cur;
  };
  const safeRealpath = (p) => {
    if (workspaceOrg?.safeRealpath) return workspaceOrg.safeRealpath(p);
    try {
      return (fs.realpathSync.native || fs.realpathSync)(p);
    } catch {
      return '';
    }
  };

  const jobs = new Map();
  const activeProcesses = new Map();

  function emitJob(job) {
    job.updatedAt = new Date().toISOString();
    job.elapsedMs = Math.max(0, Date.now() - job._startedAtMs);
    if (onJobUpdated) {
      try {
        onJobUpdated(serializeJob(job));
      } catch {}
    }
  }

  function serializeJob(job) {
    const copy = { ...job };
    delete copy._startedAtMs;
    delete copy._realParent;
    return copy;
  }

  function pruneOldJobs() {
    if (jobs.size <= MAX_JOBS) return;
    const sorted = Array.from(jobs.values()).sort((a, b) => a._startedAtMs - b._startedAtMs);
    for (const j of sorted) {
      if (jobs.size <= MAX_JOBS) break;
      if (j.status !== 'running') jobs.delete(j.jobId);
    }
  }

  function cleanupCreatedTargetDir(job) {
    if (!job?.createdTargetDir) return;
    const dirToClean = job.createdTargetDir;
    if (isForbiddenSystemRoot(dirToClean)) return;
    if (job._realParent && !isSameOrInside(dirToClean, job._realParent)) return;
    if (dirToClean === job._realParent) return;
    try {
      if (fs.existsSync(dirToClean)) {
        fs.rmSync(dirToClean, { recursive: true, force: true });
      }
    } catch {
      // Best-effort cleanup
    }
  }

  async function probeGithub() {
    const gitRes = await runSpawnPromise(spawnFn, 'git', ['--version'], { timeoutMs: preflightTimeoutMs });
    const gitInstalled = gitRes.ok;
    const gitVersion = gitInstalled ? gitRes.stdout.trim().replace(/^git version\s*/i, '') : null;

    const ghVerRes = await runSpawnPromise(spawnFn, 'gh', ['--version'], { timeoutMs: preflightTimeoutMs });
    const ghInstalled = ghVerRes.ok;

    let ghAuthenticated = false;
    let activeAccount = null;
    let accounts = [];

    if (ghInstalled) {
      const authRes = await runSpawnPromise(spawnFn, 'gh', ['auth', 'status'], { timeoutMs: preflightTimeoutMs });
      const parsed = parseGhAuthOutput(`${authRes.stdout}\n${authRes.stderr}`);
      ghAuthenticated = parsed.ghAuthenticated;
      activeAccount = parsed.activeAccount;
      accounts = parsed.accounts;
    }

    const installHints = {};
    if (!gitInstalled) {
      installHints.git = process.platform === 'darwin'
        ? 'xcode-select --install'
        : (process.platform === 'win32' ? 'winget install Git.Git' : 'Install git via system package manager');
    }
    if (!ghInstalled || !ghAuthenticated) {
      installHints.ghLogin = ghInstalled ? 'gh auth login' : 'Install gh CLI then run: gh auth login';
    }

    return {
      gitInstalled,
      gitVersion,
      ghInstalled,
      ghAuthenticated,
      activeAccount,
      accounts,
      canClonePublicOrSsh: gitInstalled,
      installHints
    };
  }

  async function probeGoogleDrive() {
    const home = os.homedir();
    const scanRoots = Array.isArray(gdriveScanRoots)
      ? gdriveScanRoots
      : [path.join(home, 'Library', 'CloudStorage'), '/Volumes', path.join(home, 'Google Drive')];

    const mounts = [];
    const seenPaths = new Set();

    for (const scanRoot of scanRoots) {
      try {
        if (!fs.existsSync(scanRoot)) continue;
        const candidates = [];
        if (path.basename(scanRoot) === 'Google Drive') {
          candidates.push(scanRoot);
        } else {
          const ents = await withTimeout(
            fs.promises.readdir(scanRoot, { withFileTypes: true }),
            MOUNT_PROBE_TIMEOUT_MS,
            'GDRIVE_SCAN_TIMEOUT'
          );
          for (const ent of ents) {
            if (ent.name.startsWith('GoogleDrive-') || /^GoogleDrive/i.test(ent.name)) {
              candidates.push(path.join(scanRoot, ent.name));
            }
          }
        }
        for (const rootPath of candidates) {
          const norm = normalizeLocalPath(rootPath);
          if (!norm || seenPaths.has(norm)) continue;
          seenPaths.add(norm);
          let responsive = false;
          let myDrivePath = norm;
          try {
            const subEnts = await withTimeout(
              fs.promises.readdir(norm, { withFileTypes: true }),
              MOUNT_PROBE_TIMEOUT_MS,
              'GDRIVE_MOUNT_TIMEOUT'
            );
            responsive = true;
            const myDrive = subEnts.find((e) => e.isDirectory() && MY_DRIVE_DIR_NAMES.includes(e.name));
            if (myDrive) {
              myDrivePath = path.join(norm, myDrive.name);
            }
          } catch {
            responsive = false;
          }
          const baseName = path.basename(norm);
          const account = baseName.startsWith('GoogleDrive-') ? baseName.slice('GoogleDrive-'.length) : null;
          mounts.push({
            id: `gd_mount_${crypto.createHash('sha1').update(norm).digest('hex').slice(0, 8)}`,
            account,
            rootPath: norm,
            myDrivePath,
            responsive
          });
        }
      } catch {
        // Ignore inaccessible scan root
      }
    }

    const rcloneRes = await runSpawnPromise(spawnFn, 'rclone', ['listremotes', '--long'], { timeoutMs: preflightTimeoutMs });
    const rcloneInstalled = rcloneRes.ok || !rcloneRes.spawnError;
    const driveRemotes = rcloneRes.ok ? parseRcloneRemotes(rcloneRes.stdout) : [];

    let gdriveInstalled = false;
    let gdriveAuth = false;
    let gdriveAccount = null;
    const gdVer = await runSpawnPromise(spawnFn, 'gdrive', ['version'], { timeoutMs: preflightTimeoutMs });
    if (!gdVer.spawnError) {
      gdriveInstalled = true;
      const gdAccount = await runSpawnPromise(spawnFn, 'gdrive', ['account', 'list'], { timeoutMs: preflightTimeoutMs });
      if (gdAccount.ok && gdAccount.stdout.trim()) {
        gdriveAuth = true;
        gdriveAccount = gdAccount.stdout.trim().split(/\r?\n/)[0].trim() || null;
      } else {
        const gdStatus = await runSpawnPromise(spawnFn, 'gdrive', ['auth', 'status'], { timeoutMs: preflightTimeoutMs });
        if (gdStatus.ok && !/not\s+authenticated|no\s+account/i.test(gdStatus.stdout + gdStatus.stderr)) {
          gdriveAuth = true;
          const m = (gdStatus.stdout + gdStatus.stderr).match(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/);
          gdriveAccount = m ? m[0] : null;
        }
      }
    }

    const tier = mounts.some((m) => m.responsive) || mounts.length > 0
      ? 'mount'
      : (driveRemotes.length > 0 || gdriveAuth ? 'cli' : 'unavailable');

    const setupHints = [];
    if (tier === 'unavailable') {
      setupHints.push('Install and sign in to Google Drive Desktop to expose a local mount directory.');
      setupHints.push('Or configure rclone (rclone config) / gdrive CLI authentication locally.');
    }

    return {
      tier,
      mounts,
      rclone: {
        installed: rcloneInstalled,
        driveRemotes
      },
      gdriveCli: {
        installed: gdriveInstalled,
        authenticated: gdriveAuth,
        account: gdriveAccount
      },
      setupHints
    };
  }

  async function preflight({ provider = 'all' } = {}) {
    const cleanProv = String(provider || 'all').trim().toLowerCase();
    const res = {
      ok: true,
      defaultWorktreeRoot: normalizeLocalPath(getDefaultWorktreeRoot()) || path.join(os.homedir(), 'antigravity-workspace')
    };
    if (cleanProv === 'all' || cleanProv === 'github') {
      res.github = await probeGithub();
    }
    if (cleanProv === 'all' || cleanProv === 'gdrive') {
      res.gdrive = await probeGoogleDrive();
    }
    return res;
  }

  async function listGithubRepos({ owner = '', limit = 30 } = {}) {
    const ownerCheck = validateSafeCliArg(owner, 'owner');
    if (!ownerCheck.ok) {
      return { ok: false, statusCode: 400, error: ownerCheck.error, message: ownerCheck.message };
    }
    const ghInfo = await probeGithub();
    if (!ghInfo.ghInstalled || !ghInfo.ghAuthenticated) {
      return { ok: false, statusCode: 409, error: 'GH_NOT_AUTHENTICATED' };
    }
    const parsedLimit = Number(limit);
    const boundedLimit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(Math.floor(parsedLimit), 100) : 30;
    const args = ['repo', 'list'];
    if (ownerCheck.value) args.push(ownerCheck.value);
    args.push('--limit', String(boundedLimit), '--json', 'nameWithOwner,url,sshUrl,isPrivate,defaultBranchRef,updatedAt');

    const res = await runSpawnPromise(spawnFn, 'gh', args, { timeoutMs: Math.max(preflightTimeoutMs, 8000) });
    if (!res.ok) {
      const errText = `${res.stderr}\n${res.stdout}`.trim();
      return {
        ok: false,
        statusCode: 502,
        error: AUTH_ERROR_RE.test(errText) ? 'AUTH_REQUIRED' : 'GH_REPO_LIST_FAILED',
        message: errText || 'gh repo list failed'
      };
    }
    try {
      const repos = JSON.parse(res.stdout || '[]');
      return { ok: true, repos: Array.isArray(repos) ? repos : [] };
    } catch {
      return { ok: false, statusCode: 502, error: 'GH_REPO_LIST_PARSE_FAILED' };
    }
  }

  function resolveSafeInitialBrowseDir(rawDirPath, fallbackToAncestor = false) {
    const trimmed = String(rawDirPath || '').trim();
    const homeNorm = normalizeLocalPath(os.homedir());
    if (!trimmed) {
      const defRoot = normalizeLocalPath(getDefaultWorktreeRoot());
      if (defRoot && !isForbiddenSystemRoot(defRoot)) {
        try {
          if (fs.existsSync(defRoot) && fs.statSync(defRoot).isDirectory()) {
            return defRoot;
          }
        } catch {}
      }
      return homeNorm;
    }
    const norm = normalizeLocalPath(trimmed);
    if (!norm) return '';
    if (!fallbackToAncestor) return norm;
    try {
      if (fs.existsSync(norm) && fs.statSync(norm).isDirectory()) return norm;
    } catch {}
    const ancestor = findDeepestExistingAncestor(norm);
    if (ancestor && !isForbiddenSystemRoot(ancestor)) {
      try {
        if (fs.existsSync(ancestor) && fs.statSync(ancestor).isDirectory()) return ancestor;
      } catch {}
    }
    return homeNorm;
  }

  function buildBrowseShortcuts() {
    const shortcuts = [];
    const seen = new Set();
    const homeReal = safeRealpath(normalizeLocalPath(os.homedir()));
    if (homeReal && !isForbiddenSystemRoot(homeReal)) {
      seen.add(homeReal);
      shortcuts.push({ id: 'home', path: homeReal });
    }
    const defNorm = normalizeLocalPath(getDefaultWorktreeRoot());
    if (defNorm && !isForbiddenSystemRoot(defNorm)) {
      const defReal = safeRealpath(defNorm);
      if (defReal && !seen.has(defReal) && !isForbiddenSystemRoot(defReal)) {
        try {
          if (fs.statSync(defReal).isDirectory()) {
            seen.add(defReal);
            shortcuts.push({ id: 'workspace', path: defReal });
          }
        } catch {}
      }
    }
    return { shortcuts, homePath: homeReal || '' };
  }

  async function browseDirectory({ dirPath = '', showHidden = false, fallbackToAncestor = false } = {}) {
    const norm = resolveSafeInitialBrowseDir(dirPath, Boolean(fallbackToAncestor));
    if (!norm) return { ok: false, statusCode: 400, error: 'INVALID_PATH' };
    if (isForbiddenSystemRoot(norm)) return { ok: false, statusCode: 403, error: 'FORBIDDEN_SYSTEM_ROOT' };

    const real = safeRealpath(norm);
    if (!real) return { ok: false, statusCode: 404, error: 'ROOT_NOT_FOUND' };
    if (isForbiddenSystemRoot(real)) return { ok: false, statusCode: 403, error: 'FORBIDDEN_SYSTEM_ROOT' };

    let st;
    try {
      st = fs.statSync(real);
    } catch {
      return { ok: false, statusCode: 404, error: 'ROOT_NOT_FOUND' };
    }
    if (!st.isDirectory()) return { ok: false, statusCode: 400, error: 'ROOT_NOT_DIRECTORY' };

    let dirents = [];
    try {
      dirents = await withTimeout(
        fs.promises.readdir(real, { withFileTypes: true }),
        MOUNT_PROBE_TIMEOUT_MS,
        'DIR_READ_TIMEOUT'
      );
    } catch (err) {
      return { ok: false, statusCode: 500, error: err?.code || 'DIR_READ_FAILED', message: err?.message || '' };
    }

    const entries = [];
    for (const ent of dirents) {
      if (!showHidden && ent.name.startsWith('.')) continue;
      if (!ent.isDirectory()) continue;
      const fullPath = path.join(real, ent.name);
      let isGitRepo = false;
      try {
        isGitRepo = fs.existsSync(path.join(fullPath, '.git'));
      } catch {}
      entries.push({ name: ent.name, path: fullPath, isGitRepo });
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));

    const parentCandidate = path.dirname(real);
    const parentPath = parentCandidate && parentCandidate !== real && !isForbiddenSystemRoot(parentCandidate)
      ? parentCandidate
      : null;
    const { shortcuts, homePath } = buildBrowseShortcuts();

    return {
      ok: true,
      resolvedPath: real,
      parentPath,
      homePath,
      shortcuts,
      entries: entries.slice(0, MAX_BROWSE_ENTRIES)
    };
  }

  function normalizePickedDirectoryPath(rawPath) {
    let cleaned = String(rawPath || '').trim().replace(/^["']|["']$/g, '').trim();
    if (!cleaned) return '';
    cleaned = cleaned.replace(/[\\/]+$/, '') || cleaned;
    return normalizeLocalPath(cleaned);
  }

  async function pickLocalDirectory({ defaultPath = '', title = '' } = {}) {
    const promptText = String(title || 'Select Project Folder').trim() || 'Select Project Folder';

    if (process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT !== undefined) {
      const testRes = String(process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT || '').trim();
      if (!testRes || testRes === '__CANCEL__') {
        return { ok: true, cancelled: true, path: '' };
      }
      if (testRes === '__UNAVAILABLE__') {
        return { ok: false, statusCode: 501, error: 'NATIVE_PICKER_UNAVAILABLE' };
      }
      const picked = normalizePickedDirectoryPath(testRes);
      if (!picked) return { ok: false, statusCode: 400, error: 'INVALID_PATH' };
      if (isForbiddenSystemRoot(picked)) return { ok: false, statusCode: 403, error: 'FORBIDDEN_SYSTEM_ROOT' };
      return { ok: true, cancelled: false, path: picked };
    }
    if (process.env.AGY_DADDY_TEST_MODE === '1' || Boolean(process.env.NODE_TEST_CONTEXT)) {
      return { ok: true, cancelled: true, path: '' };
    }

    const startDir = resolveSafeInitialBrowseDir(defaultPath, true);
    const hasStartDir = Boolean(startDir && fs.existsSync(startDir));
    const platform = process.platform;

    if (platform === 'darwin') {
      const script = hasStartDir
        ? [
            'on run argv',
            '  set pTitle to item 1 of argv',
            '  set pDir to item 2 of argv',
            '  tell current application to activate',
            '  return POSIX path of (choose folder with prompt pTitle default location ((POSIX file pDir) as alias))',
            'end run'
          ].join('\n')
        : [
            'on run argv',
            '  set pTitle to item 1 of argv',
            '  tell current application to activate',
            '  return POSIX path of (choose folder with prompt pTitle)',
            'end run'
          ].join('\n');
      const args = ['-e', script, '--', promptText];
      if (hasStartDir) args.push(startDir);
      const res = await runSpawnPromise(spawnFn, 'osascript', args, { timeoutMs: execTimeoutMs });
      if (!res.ok) {
        if (/-128\b|user canceled|用户已取消/i.test(`${res.stderr} ${res.spawnError || ''}`)) {
          return { ok: true, cancelled: true, path: '' };
        }
        return { ok: false, statusCode: 500, error: 'PICK_DIR_FAILED', message: (res.stderr || res.spawnError || '').trim() };
      }
      const picked = normalizePickedDirectoryPath(res.stdout);
      if (!picked) return { ok: true, cancelled: true, path: '' };
      if (isForbiddenSystemRoot(picked)) return { ok: false, statusCode: 403, error: 'FORBIDDEN_SYSTEM_ROOT' };
      return { ok: true, cancelled: false, path: picked };
    }

    if (platform === 'win32') {
      const psScript = [
        'Add-Type -AssemblyName System.Windows.Forms',
        '$d = New-Object System.Windows.Forms.FolderBrowserDialog',
        '$d.Description = $env:AGY_DLG_TITLE',
        'if ($env:AGY_DLG_DIR -and (Test-Path $env:AGY_DLG_DIR)) { $d.SelectedPath = $env:AGY_DLG_DIR }',
        'if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.SelectedPath }'
      ].join('; ');
      const res = await runSpawnPromise(spawnFn, 'powershell.exe', ['-NoProfile', '-Command', psScript], {
        timeoutMs: execTimeoutMs,
        env: { AGY_DLG_TITLE: promptText, AGY_DLG_DIR: hasStartDir ? startDir : '' }
      });
      if (!res.ok && !res.stdout.trim()) {
        if (res.spawnError === 'ENOENT') {
          return { ok: false, statusCode: 501, error: 'NATIVE_PICKER_UNAVAILABLE' };
        }
        return { ok: false, statusCode: 500, error: 'PICK_DIR_FAILED', message: (res.stderr || res.spawnError || '').trim() };
      }
      const picked = normalizePickedDirectoryPath(res.stdout);
      if (!picked) return { ok: true, cancelled: true, path: '' };
      if (isForbiddenSystemRoot(picked)) return { ok: false, statusCode: 403, error: 'FORBIDDEN_SYSTEM_ROOT' };
      return { ok: true, cancelled: false, path: picked };
    }

    const zenArgs = ['--file-selection', '--directory', `--title=${promptText}`];
    if (hasStartDir) zenArgs.push(`--filename=${startDir.replace(/\/+$/, '')}/`);
    const zen = await runSpawnPromise(spawnFn, 'zenity', zenArgs, { timeoutMs: execTimeoutMs });
    if (zen.ok && zen.stdout.trim()) {
      const picked = normalizePickedDirectoryPath(zen.stdout);
      if (!picked) return { ok: true, cancelled: true, path: '' };
      if (isForbiddenSystemRoot(picked)) return { ok: false, statusCode: 403, error: 'FORBIDDEN_SYSTEM_ROOT' };
      return { ok: true, cancelled: false, path: picked };
    }
    if (zen.spawnError === 'ENOENT') {
      const kdArgs = ['--getexistingdirectory', hasStartDir ? startDir : os.homedir(), '--title', promptText];
      const kd = await runSpawnPromise(spawnFn, 'kdialog', kdArgs, { timeoutMs: execTimeoutMs });
      if (kd.ok && kd.stdout.trim()) {
        const picked = normalizePickedDirectoryPath(kd.stdout);
        if (!picked) return { ok: true, cancelled: true, path: '' };
        if (isForbiddenSystemRoot(picked)) return { ok: false, statusCode: 403, error: 'FORBIDDEN_SYSTEM_ROOT' };
        return { ok: true, cancelled: false, path: picked };
      }
      if (kd.spawnError === 'ENOENT') {
        return { ok: false, statusCode: 501, error: 'NATIVE_PICKER_UNAVAILABLE' };
      }
    }
    return { ok: true, cancelled: true, path: '' };
  }

  function ensureParentDirectory(rawParent, { autoCreateDefault = false, defaultRoot = '' } = {}) {
    const normParent = normalizeLocalPath(rawParent);
    if (!normParent) return { ok: false, statusCode: 400, error: 'INVALID_PARENT_DIR' };
    if (isForbiddenSystemRoot(normParent)) return { ok: false, statusCode: 403, error: 'FORBIDDEN_SYSTEM_ROOT' };

    const isDefaultTarget = autoCreateDefault && (!rawParent || normParent === normalizeLocalPath(defaultRoot));
    if (!fs.existsSync(normParent)) {
      if (!isDefaultTarget) {
        return { ok: false, statusCode: 404, error: 'PARENT_NOT_FOUND' };
      }
      const ancestor = findDeepestExistingAncestor(normParent);
      const realAncestor = safeRealpath(ancestor);
      if (!realAncestor || isForbiddenSystemRoot(realAncestor)) {
        return { ok: false, statusCode: 403, error: 'FORBIDDEN_SYSTEM_ROOT' };
      }
      try {
        fs.mkdirSync(normParent, { recursive: true });
      } catch (err) {
        return { ok: false, statusCode: 400, error: 'CREATE_DIR_FAILED', message: err?.message || 'CREATE_DIR_FAILED' };
      }
    }

    const realParent = safeRealpath(normParent);
    if (!realParent) return { ok: false, statusCode: 404, error: 'PARENT_NOT_FOUND' };
    if (isForbiddenSystemRoot(realParent)) return { ok: false, statusCode: 403, error: 'FORBIDDEN_SYSTEM_ROOT' };
    let st;
    try {
      st = fs.statSync(realParent);
    } catch {
      return { ok: false, statusCode: 404, error: 'PARENT_NOT_FOUND' };
    }
    if (!st.isDirectory()) return { ok: false, statusCode: 400, error: 'PARENT_NOT_DIRECTORY' };
    return { ok: true, realParent };
  }

  async function runJobAsync(job, params) {
    const registerAndFinish = async (projectPayload) => {
      if (job.status === 'cancelled') {
        cleanupCreatedTargetDir(job);
        return;
      }
      job.step = 'registering';
      emitJob(job);
      let regRes;
      try {
        regRes = createProjectFn
          ? await Promise.resolve(createProjectFn(projectPayload))
          : { ok: true, project: { id: `proj_${crypto.randomUUID()}`, ...projectPayload } };
      } catch (err) {
        regRes = { ok: false, error: 'PROJECT_REGISTER_FAILED', message: err?.message || String(err) };
      }
      if (!regRes || regRes.ok === false) {
        cleanupCreatedTargetDir(job);
        job.status = 'failed';
        job.error = regRes?.error || 'PROJECT_REGISTER_FAILED';
        job.message = regRes?.message || job.error;
        emitJob(job);
        return;
      }
      job.status = 'succeeded';
      job.step = 'done';
      job.project = regRes.project || regRes;
      emitJob(job);
    };

    try {
      if (job.status === 'cancelled') return;

      if (job.provider === 'github') {
        const gh = params.github || {};
        const spec = resolveGithubCloneSpec(gh.repoSpec);
        const branchCheck = validateSafeCliArg(gh.branch, 'branch');
        job.step = 'cloning';
        emitJob(job);

        const args = ['clone', '--progress'];
        if (branchCheck.value) args.push('--branch', branchCheck.value);
        args.push('--', spec.cloneUrl, job.targetDir);

        const cloneRes = await runSpawnPromise(spawnFn, 'git', args, {
          timeoutMs: execTimeoutMs,
          onChild: (child) => { activeProcesses.set(job.jobId, child); }
        });
        activeProcesses.delete(job.jobId);

        if (job.status === 'cancelled') {
          cleanupCreatedTargetDir(job);
          return;
        }
        if (!cloneRes.ok) {
          cleanupCreatedTargetDir(job);
          const errText = `${cloneRes.stderr}\n${cloneRes.stdout}`.trim();
          job.status = 'failed';
          if (cloneRes.timedOut) {
            job.error = 'JOB_TIMEOUT';
          } else if (cloneRes.spawnError === 'ENOENT') {
            job.error = 'GIT_NOT_INSTALLED';
          } else if (AUTH_ERROR_RE.test(errText)) {
            job.error = 'AUTH_REQUIRED';
          } else if (NOT_FOUND_ERROR_RE.test(errText)) {
            job.error = 'REPO_NOT_FOUND';
          } else {
            job.error = 'GIT_CLONE_FAILED';
          }
          job.message = errText || job.error;
          emitJob(job);
          return;
        }

        await registerAndFinish({
          name: job.projectName,
          rootPath: job.targetDir,
          groupId: job.groupId,
          source: 'github',
          remote: {
            provider: 'github',
            ownerRepo: spec.ownerRepo,
            repoUrl: spec.cloneUrl,
            ...(branchCheck.value ? { branch: branchCheck.value } : {})
          }
        });
        return;
      }

      if (job.provider === 'gdrive') {
        const gd = params.gdrive || {};
        if (job.mode === 'gdrive_mount_pull') {
          const sourceDir = job._resolvedSourceDir;
          job.step = 'pulling';
          emitJob(job);
          try {
            await withTimeout(
              fs.promises.cp(sourceDir, job.targetDir, { recursive: true, errorOnExist: true }),
              execTimeoutMs,
              'JOB_TIMEOUT'
            );
          } catch (err) {
            cleanupCreatedTargetDir(job);
            job.status = 'failed';
            job.error = err?.code === 'JOB_TIMEOUT'
              ? 'JOB_TIMEOUT'
              : (err?.code === 'EACCES' || err?.code === 'EPERM' ? 'AUTH_REQUIRED' : 'GDRIVE_PULL_FAILED');
            job.message = err?.message || job.error;
            emitJob(job);
            return;
          }
          if (job.status === 'cancelled') {
            cleanupCreatedTargetDir(job);
            return;
          }
          await registerAndFinish({
            name: job.projectName,
            rootPath: job.targetDir,
            groupId: job.groupId,
            source: 'google-drive',
            remote: {
              provider: 'google-drive',
              driveMode: 'mount',
              sourcePath: sourceDir,
              ...(gd.account ? { account: String(gd.account).trim() } : {})
            }
          });
          return;
        }

        if (job.mode === 'gdrive_cli_pull') {
          const cliTool = gd.cliTool === 'gdrive' ? 'gdrive' : 'rclone';
          const remoteName = String(gd.remoteName || '').trim();
          const sourceVal = job._resolvedGdriveSource;
          job.step = 'pulling';
          emitJob(job);

          fs.mkdirSync(job.targetDir, { recursive: true });
          let pullRes;
          if (cliTool === 'rclone') {
            const remoteSrc = `${remoteName}:${sourceVal}`;
            pullRes = await runSpawnPromise(spawnFn, 'rclone', ['copy', remoteSrc, job.targetDir], {
              timeoutMs: execTimeoutMs,
              onChild: (child) => { activeProcesses.set(job.jobId, child); }
            });
          } else {
            pullRes = await runSpawnPromise(
              spawnFn,
              'gdrive',
              ['files', 'download', '--recursive', '--destination', job.targetDir, sourceVal],
              {
                timeoutMs: execTimeoutMs,
                onChild: (child) => { activeProcesses.set(job.jobId, child); }
              }
            );
          }
          activeProcesses.delete(job.jobId);

          if (job.status === 'cancelled') {
            cleanupCreatedTargetDir(job);
            return;
          }
          if (!pullRes.ok) {
            cleanupCreatedTargetDir(job);
            const errText = `${pullRes.stderr}\n${pullRes.stdout}`.trim();
            job.status = 'failed';
            if (pullRes.timedOut) {
              job.error = 'JOB_TIMEOUT';
            } else if (pullRes.spawnError === 'ENOENT') {
              job.error = 'GDRIVE_UNAVAILABLE';
            } else if (AUTH_ERROR_RE.test(errText)) {
              job.error = 'AUTH_REQUIRED';
            } else if (NOT_FOUND_ERROR_RE.test(errText)) {
              job.error = 'GDRIVE_SOURCE_NOT_FOUND';
            } else {
              job.error = 'GDRIVE_CLI_FAILED';
            }
            job.message = errText || job.error;
            emitJob(job);
            return;
          }

          await registerAndFinish({
            name: job.projectName,
            rootPath: job.targetDir,
            groupId: job.groupId,
            source: 'google-drive',
            remote: {
              provider: 'google-drive',
              driveMode: 'cli',
              cliTool,
              ...(remoteName ? { remoteName } : {}),
              ...(sourceVal ? { remoteFolderId: sourceVal } : {})
            }
          });
          return;
        }
      }

      cleanupCreatedTargetDir(job);
      job.status = 'failed';
      job.error = 'UNSUPPORTED_MODE';
      emitJob(job);
    } catch (err) {
      cleanupCreatedTargetDir(job);
      job.status = 'failed';
      job.error = err?.code || 'PROVISION_ERROR';
      job.message = err?.message || 'Provisioning failed';
      emitJob(job);
    }
  }

  function startJob(body = {}) {
    if (!isPlainObject(body)) {
      return { ok: false, statusCode: 400, error: 'INVALID_JOB_BODY' };
    }
    const provider = String(body.provider || '').trim().toLowerCase();
    const rawMode = String(body.mode || '').trim();
    const mode = rawMode || (provider === 'github' ? 'gh_clone' : '');
    const groupId = body.groupId ? String(body.groupId).trim() : null;

    const allowedModes = {
      github: ['gh_clone'],
      gdrive: ['gdrive_mount_pull', 'gdrive_cli_pull']
    };
    if (!allowedModes[provider] || !allowedModes[provider].includes(mode)) {
      return { ok: false, statusCode: 400, error: 'INVALID_PROVIDER_OR_MODE' };
    }

    let defaultDirName = '';
    let resolvedSourceDir = '';
    let resolvedGdriveSource = '';

    if (provider === 'github') {
      const gh = isPlainObject(body.github) ? body.github : {};
      const spec = resolveGithubCloneSpec(gh.repoSpec);
      if (!spec.ok) return { ok: false, statusCode: 400, error: spec.error, message: spec.message };
      const branchCheck = validateSafeCliArg(gh.branch, 'branch');
      if (!branchCheck.ok) return { ok: false, statusCode: 400, error: branchCheck.error, message: branchCheck.message };
      defaultDirName = spec.defaultDirName;
    } else if (provider === 'gdrive') {
      const gd = isPlainObject(body.gdrive) ? body.gdrive : {};
      if (mode === 'gdrive_mount_pull') {
        const rawSource = String(gd.sourcePath || gd.mountPath || '').trim();
        const normSource = normalizeLocalPath(rawSource);
        if (!normSource) return { ok: false, statusCode: 400, error: 'INVALID_GDRIVE_SOURCE' };
        if (isForbiddenSystemRoot(normSource)) return { ok: false, statusCode: 403, error: 'FORBIDDEN_SYSTEM_ROOT' };
        resolvedSourceDir = safeRealpath(normSource);
        if (!resolvedSourceDir) return { ok: false, statusCode: 404, error: 'GDRIVE_SOURCE_NOT_FOUND' };
        if (isForbiddenSystemRoot(resolvedSourceDir)) return { ok: false, statusCode: 403, error: 'FORBIDDEN_SYSTEM_ROOT' };
        let st;
        try {
          st = fs.statSync(resolvedSourceDir);
        } catch {
          return { ok: false, statusCode: 404, error: 'GDRIVE_SOURCE_NOT_FOUND' };
        }
        if (!st.isDirectory()) return { ok: false, statusCode: 400, error: 'ROOT_NOT_DIRECTORY' };
        defaultDirName = path.basename(resolvedSourceDir);
      } else {
        const cliTool = gd.cliTool === 'gdrive' ? 'gdrive' : 'rclone';
        if (cliTool === 'rclone') {
          const remCheck = validateSafeCliArg(gd.remoteName, 'remoteName');
          if (!remCheck.ok || !remCheck.value) {
            return { ok: false, statusCode: 400, error: 'INVALID_GDRIVE_SOURCE', message: 'rclone remote name is required' };
          }
        }
        const srcCheck = normalizeGoogleDriveCliSource(gd.folderIdOrPath, cliTool);
        if (!srcCheck.ok) return { ok: false, statusCode: 400, error: srcCheck.error, message: srcCheck.message };
        resolvedGdriveSource = srcCheck.value;
        defaultDirName = srcCheck.defaultDirName;
      }
    }

    const defaultRoot = normalizeLocalPath(getDefaultWorktreeRoot()) || path.join(os.homedir(), 'antigravity-workspace');
    const rawParent = typeof body.parentDir === 'string' && body.parentDir.trim() ? body.parentDir.trim() : defaultRoot;
    const parentRes = ensureParentDirectory(rawParent, {
      autoCreateDefault: true,
      defaultRoot
    });
    if (!parentRes.ok) return parentRes;
    const realParent = parentRes.realParent;

    const dirNameCheck = validateSingleFolderName(body.localDirName || defaultDirName, 'localDirName');
    if (!dirNameCheck.ok) {
      return { ok: false, statusCode: 400, error: dirNameCheck.error, message: dirNameCheck.message };
    }
    const targetDir = path.join(realParent, dirNameCheck.value);
    if (isForbiddenSystemRoot(targetDir)) return { ok: false, statusCode: 403, error: 'FORBIDDEN_SYSTEM_ROOT' };
    if (resolvedSourceDir && (isSameOrInside(targetDir, resolvedSourceDir) || isSameOrInside(resolvedSourceDir, targetDir))) {
      return { ok: false, statusCode: 400, error: 'INVALID_PATH', message: 'Target directory cannot overlap source directory' };
    }

    const dirExistedBefore = fs.existsSync(targetDir);
    if (dirExistedBefore) {
      try {
        const items = fs.readdirSync(targetDir);
        if (items.length > 0) {
          return { ok: false, statusCode: 409, error: 'TARGET_DIR_EXISTS', targetDir };
        }
      } catch {
        return { ok: false, statusCode: 409, error: 'TARGET_DIR_EXISTS', targetDir };
      }
    }

    if (checkDuplicateProjectFn) {
      const dup = checkDuplicateProjectFn(targetDir);
      if (dup) {
        return { ok: false, statusCode: 409, error: 'PROJECT_ALREADY_EXISTS', project: dup };
      }
    }

    const projectName = (typeof body.projectName === 'string' && body.projectName.trim())
      ? body.projectName.trim()
      : dirNameCheck.value;

    const jobId = `spjob_${crypto.randomBytes(8).toString('hex')}`;
    const nowIso = new Date().toISOString();
    const job = {
      jobId,
      provider,
      mode,
      projectName,
      localDirName: dirNameCheck.value,
      groupId,
      targetDir,
      createdTargetDir: dirExistedBefore ? null : targetDir,
      status: 'running',
      step: 'validating',
      error: null,
      message: null,
      project: null,
      startedAt: nowIso,
      updatedAt: nowIso,
      elapsedMs: 0,
      _startedAtMs: Date.now(),
      _realParent: realParent,
      _resolvedSourceDir: resolvedSourceDir,
      _resolvedGdriveSource: resolvedGdriveSource
    };
    jobs.set(jobId, job);
    pruneOldJobs();
    emitJob(job);

    void runJobAsync(job, body);

    return {
      ok: true,
      statusCode: 202,
      jobId,
      job: serializeJob(job)
    };
  }

  function getJob(jobId) {
    const cleanId = String(jobId || '').trim();
    const job = jobs.get(cleanId);
    if (!job) return { ok: false, statusCode: 404, error: 'JOB_NOT_FOUND' };
    if (job.status === 'running') {
      job.elapsedMs = Math.max(0, Date.now() - job._startedAtMs);
    }
    return { ok: true, job: serializeJob(job) };
  }

  function cancelJob(jobId) {
    const cleanId = String(jobId || '').trim();
    const job = jobs.get(cleanId);
    if (!job) return { ok: false, statusCode: 404, error: 'JOB_NOT_FOUND' };
    if (job.status === 'running') {
      job.status = 'cancelled';
      job.step = 'cancelled';
      job.error = 'JOB_CANCELLED';
      const child = activeProcesses.get(cleanId);
      if (child) {
        try { child.kill('SIGTERM'); } catch {}
        const timer = setTimeout(() => {
          try { child.kill('SIGKILL'); } catch {}
        }, CANCEL_KILL_GRACE_MS);
        timer.unref?.();
        activeProcesses.delete(cleanId);
      }
      cleanupCreatedTargetDir(job);
      emitJob(job);
    }
    return { ok: true, jobId: cleanId, cancelled: true, job: serializeJob(job) };
  }

  function dispose() {
    for (const [jid, child] of activeProcesses.entries()) {
      try { child.kill('SIGKILL'); } catch {}
      const job = jobs.get(jid);
      if (job && job.status === 'running') {
        job.status = 'cancelled';
        cleanupCreatedTargetDir(job);
      }
    }
    activeProcesses.clear();
  }

  return {
    preflight,
    listGithubRepos,
    browseDirectory,
    pickLocalDirectory,
    startJob,
    getJob,
    cancelJob,
    dispose
  };
}

module.exports = {
  createRemoteProjectProvisioner,
  validateSafeCliArg,
  validateSingleFolderName,
  resolveGithubCloneSpec,
  normalizeGoogleDriveCliSource,
  parseGhAuthOutput,
  parseRcloneRemotes
};
