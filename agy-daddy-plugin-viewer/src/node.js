// @ts-check
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const {
  SERVICE_NODE_NAME,
  STATE_GATEWAY_KEY,
  EVENT_DIFF_OPENED,
  EVENT_AGENT_HANDOFF_COMPLETED,
  EVENT_ARTIFACT_CARD,
  EVENT_ARTIFACT_RESULT_ARCHIVED,
  DEFAULT_SETTINGS,
  ERROR_CODES,
  classifyExtension,
  safeErrorPayload
} = require('./constants');
const { validatePathAccess } = require('./path-guard');
const { createWorkspaceRootsResolver } = require('./workspace-roots');
const { inspectCsvHeaderSample, createCsvEngine } = require('./csv-engine');
const { createGatewayServer } = require('./gateway-server');
const { createGitDiffService, probeRepoDeliveryMeta } = require('./git-diff-service');
const { computeFileFingerprint, createMarkersStore } = require('./markers-store');
const {
  generateLocalCommitDraft,
  buildCommitMessagePrompt,
  cleanCommitMessageOutput,
  buildCommitModelCandidates,
  selectCommitModelCandidates
} = require('./commit-message');
const { createArtifactResultsStore } = require('./artifact-results-store');
const { createFileActionsService } = require('./file-actions');

function isTestMode() {
  return (
    process.env.AGY_DADDY_TEST_MODE === '1'
    || process.env.NODE_ENV === 'test'
    || Boolean(process.env.NODE_TEST_CONTEXT)
  );
}

function normalizePickedDirPath(raw) {
  return String(raw || '').trim().replace(/[\r\n]+$/, '');
}

function runExecFileAsync(bin, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(bin, args, { shell: false, windowsHide: true, ...opts }, (err, stdout, stderr) => {
      if (err) {
        resolve({ ok: false, error: err.message, stdout: String(stdout || ''), stderr: String(stderr || '') });
      } else {
        resolve({ ok: true, stdout: String(stdout || ''), stderr: String(stderr || '') });
      }
    });
  });
}

async function openAllowedRootDirectoryDialog(opts = {}) {
  const defaultDir = normalizePickedDirPath(opts.defaultDir || '') || os.homedir();
  const promptText = String(opts.title || '选择允许访问的工作区根目录').trim();

  if (typeof opts.dirPickerFn === 'function') {
    const res = await opts.dirPickerFn({ defaultDir, title: promptText });
    if (res && res.ok === false) {
      return { ok: false, cancelled: false, path: '', error: String(res.error || '无法打开文件夹选择对话框') };
    }
    if (!res || res.cancelled || !res.path) {
      return { ok: true, cancelled: true, path: '' };
    }
    return { ok: true, cancelled: false, path: normalizePickedDirPath(res.path) };
  }

  if (isTestMode() || process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT !== undefined) {
    const testResult = String(process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT || '').trim();
    if (!testResult || testResult === '__CANCEL__') {
      return { ok: true, cancelled: true, path: '' };
    }
    return { ok: true, cancelled: false, path: normalizePickedDirPath(testResult) };
  }

  const platform = opts.platform || process.platform;
  if (platform === 'darwin') {
    const hasDir = defaultDir && fs.existsSync(defaultDir);
    const script = hasDir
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
    if (hasDir) args.push(defaultDir);
    const res = await runExecFileAsync('osascript', args, { timeout: 120_000 });
    if (!res.ok) {
      if (/-128\b|user canceled|用户已取消/i.test(`${res.stderr} ${res.error}`)) {
        return { ok: true, cancelled: true, path: '' };
      }
      return { ok: false, cancelled: false, path: '', error: (res.stderr || res.error || '无法打开文件夹选择对话框').trim() };
    }
    const picked = normalizePickedDirPath(res.stdout);
    return picked ? { ok: true, cancelled: false, path: picked } : { ok: true, cancelled: true, path: '' };
  }

  if (platform === 'win32') {
    const psScript = [
      'Add-Type -AssemblyName System.Windows.Forms',
      '$d = New-Object System.Windows.Forms.FolderBrowserDialog',
      '$d.Description = $env:AGY_DLG_TITLE',
      'if ($env:AGY_DLG_DIR -and (Test-Path $env:AGY_DLG_DIR)) { $d.SelectedPath = $env:AGY_DLG_DIR }',
      'if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.SelectedPath }'
    ].join('; ');
    const res = await runExecFileAsync('powershell.exe', ['-NoProfile', '-Command', psScript], {
      timeout: 120_000,
      env: { ...process.env, AGY_DLG_TITLE: promptText, AGY_DLG_DIR: defaultDir }
    });
    if (!res.ok && !res.stdout.trim()) {
      return { ok: false, cancelled: false, path: '', error: (res.stderr || res.error || '无法打开文件夹选择对话框').trim() };
    }
    const picked = normalizePickedDirPath(res.stdout);
    return picked ? { ok: true, cancelled: false, path: picked } : { ok: true, cancelled: true, path: '' };
  }

  const zen = await runExecFileAsync('zenity', ['--file-selection', '--directory', `--title=${promptText}`, `--filename=${defaultDir}/`], { timeout: 120_000 });
  if (zen.ok && zen.stdout.trim()) {
    return { ok: true, cancelled: false, path: normalizePickedDirPath(zen.stdout) };
  }
  return { ok: true, cancelled: true, path: '' };
}

let activeRuntime = null;

async function activate(host) {
  await deactivate();

  let disposers = [];
  function readSettings() {
    return {
      ...DEFAULT_SETTINGS,
      ...(host?.settings?.get?.() || {})
    };
  }

  let currentSettings = readSettings();
  const rootsResolver = createWorkspaceRootsResolver();
  const csvEngine = createCsvEngine();
  const markersStore = createMarkersStore(host?.storage);
  const artifactResultsStore = createArtifactResultsStore(host?.storage, {
    redactor: host?.redactor || null
  });

  const publishGatewayState = (statusObj) => {
    try {
      host?.state?.set?.(STATE_GATEWAY_KEY, statusObj);
    } catch {}
  };

  const gatewayServer = createGatewayServer({
    resolveAllowedRoots: ({ settings, host: h }) => rootsResolver.resolveAllowedRoots({ settings: settings || currentSettings, host: h || host }),
    csvEngine,
    onStateChange: publishGatewayState
  });

  const gitDiffService = createGitDiffService({
    resolveAllowedRoots: ({ settings, host: h }) => rootsResolver.resolveAllowedRoots({ settings: settings || currentSettings, host: h || host })
  });

  const fileActionsService = createFileActionsService({
    resolveAllowedRoots: ({ settings, host: h }) => rootsResolver.resolveAllowedRoots({ settings: settings || currentSettings, host: h || host })
  });

  async function syncGatewayLifecycle(nextSettings, prevSettings = null) {
    if (!nextSettings.enabled) {
      return await gatewayServer.stop();
    }
    const modeChanged = prevSettings && (
      prevSettings.gatewayPortMode !== nextSettings.gatewayPortMode
      || prevSettings.gatewayPort !== nextSettings.gatewayPort
    );
    if (modeChanged && gatewayServer.getPublicStatus().running) {
      await gatewayServer.stop();
    }
    return await gatewayServer.start({
      portMode: nextSettings.gatewayPortMode,
      gatewayPort: nextSettings.gatewayPort,
      getSettings: () => currentSettings,
      host
    });
  }

  await syncGatewayLifecycle(currentSettings, null);

  async function inspectFile(body = {}) {
    const rawPath = body?.rawPath || body?.filePath || '';
    const allowedRealRoots = await rootsResolver.resolveAllowedRoots({ settings: currentSettings, host });

    // Build fallback candidate when rawPath is relative (e.g. from hintText) against first root
    let checkRes = validatePathAccess(rawPath, {
      allowedRealRoots,
      mustExist: false,
      requireRegularFile: false
    });

    if (!checkRes.ok && checkRes.errorCode === ERROR_CODES.INVALID_PATH && typeof rawPath === 'string' && !path.isAbsolute(rawPath) && allowedRealRoots.length > 0) {
      for (const root of allowedRealRoots) {
        const candidate = validatePathAccess(rawPath, {
          allowedRealRoots,
          baseRoot: root,
          mustExist: false,
          requireRegularFile: false
        });
        if (candidate.ok && candidate.exists) {
          checkRes = candidate;
          break;
        }
      }
    }

    if (!checkRes.ok) {
      return {
        ok: true,
        authorized: false,
        exists: false,
        errorCode: checkRes.errorCode,
        category: 'other',
        filePath: null,
        name: null,
        ext: '',
        size: 0,
        mtimeMs: 0
      };
    }

    const realPath = checkRes.realPath;
    const name = path.basename(realPath);
    const ext = path.extname(realPath).toLowerCase();
    const { category } = classifyExtension(ext);
    const exists = Boolean(checkRes.exists && checkRes.stat?.isFile());
    const size = exists ? Number(checkRes.stat.size) : 0;
    const mtimeMs = exists ? Number(checkRes.stat.mtimeMs) : 0;

    const out = {
      ok: true,
      authorized: true,
      exists,
      category,
      filePath: realPath,
      name,
      ext,
      size,
      mtimeMs
    };

    if (exists && category === 'csv') {
      try {
        const sample = inspectCsvHeaderSample(realPath, size);
        out.estimatedLines = sample.estimatedLines;
      } catch {}
    }

    if (currentSettings.enableGitDiff) {
      try {
        const diffProbe = await gitDiffService.getFileDiff({
          filePath: realPath,
          scope: currentSettings.diffDefaultScope,
          contextLines: 0,
          wordHighlight: false,
          settings: currentSettings,
          host
        });
        if (diffProbe?.ok && diffProbe.isGitRepo) {
          out.gitChanged = diffProbe.state !== 'NO_CHANGES';
          if (out.gitChanged) {
            out.gitStats = {
              additions: diffProbe.stats?.additions || 0,
              deletions: diffProbe.stats?.deletions || 0,
              status: diffProbe.status || 'M'
            };
          }
        }
      } catch {}
    }

    return out;
  }

  async function issueGatewayTicket(body = {}) {
    currentSettings = readSettings();
    if (!currentSettings.enabled) {
      return safeErrorPayload(ERROR_CODES.GATEWAY_DISABLED);
    }
    return await gatewayServer.issueTicket({
      filePath: body?.filePath,
      purpose: body?.purpose,
      clientOrigin: body?.clientOrigin || '',
      host,
      settings: currentSettings
    });
  }

  async function getMarkersForFile(body = {}) {
    const allowedRealRoots = await rootsResolver.resolveAllowedRoots({ settings: currentSettings, host });
    const check = validatePathAccess(body?.filePath, {
      allowedRealRoots,
      mustExist: true,
      requireRegularFile: true
    });
    if (!check.ok) {
      return { ok: false, errorCode: check.errorCode, message: check.message };
    }
    const fp = computeFileFingerprint(check.realPath, check.stat.size, check.stat.mtimeMs);
    return markersStore.getMarkers(fp);
  }

  async function saveMarkersForFile(body = {}) {
    const allowedRealRoots = await rootsResolver.resolveAllowedRoots({ settings: currentSettings, host });
    const check = validatePathAccess(body?.filePath, {
      allowedRealRoots,
      mustExist: true,
      requireRegularFile: true
    });
    if (!check.ok) {
      return { ok: false, errorCode: check.errorCode, message: check.message };
    }
    const fp = computeFileFingerprint(check.realPath, check.stat.size, check.stat.mtimeMs);
    return markersStore.saveMarkers(fp, body?.markers);
  }

  async function resolveRepoPath(body = {}) {
    const explicit = String(body?.repoPath || body?.rootHint || body?.filePath || '').trim();
    if (explicit) return explicit;
    const roots = await rootsResolver.resolveAllowedRoots({ settings: currentSettings, host });
    return roots[0] || '';
  }

  function wrapGitCall(fn) {
    return async (body = {}) => {
      try {
        const repoPath = await resolveRepoPath(body);
        return await fn({ ...(body || {}), repoPath });
      } catch (err) {
        return { ok: false, errorCode: err?.code || 'GIT_ERROR', message: err?.message || String(err) };
      }
    };
  }

  function wrapGitHubCall(fn) {
    return async (body = {}) => {
      try {
        const repoPath = await resolveRepoPath(body);
        return await fn({ ...(body || {}), repoPath });
      } catch (err) {
        return { ok: false, errorCode: err?.code || err?.errorCode || 'GITHUB_ERROR', message: err?.message || String(err) };
      }
    };
  }

  let modelCache = { candidates: [], fetchedAt: 0 };

  async function resolveFastModelCandidates(opts = {}) {
    let candidates = [];
    if (!opts.forceRefreshModels && modelCache.candidates.length > 0 && (Date.now() - modelCache.fetchedAt) < 60000) {
      candidates = modelCache.candidates;
    }

    if (candidates.length === 0 && !Array.isArray(opts.availableModels) && typeof host?.rpc?.call === 'function') {
      try {
        const userStatus = await host.rpc.call('GetUserStatus', {}, { timeoutMs: 8000 });
        const cfgData = userStatus?.userStatus?.cascadeModelConfigData || userStatus?.cascadeModelConfigData || null;
        const built = buildCommitModelCandidates(cfgData);
        if (built.length > 0) {
          candidates = built;
          modelCache = { candidates: built, fetchedAt: Date.now() };
        }
      } catch {}
    }

    if (candidates.length === 0) {
      let availableModels = Array.isArray(opts.availableModels) ? opts.availableModels : [];
      if (availableModels.length === 0 && typeof host?.rpc?.call === 'function') {
        try {
          const res = await host.rpc.call('GetAvailableModels', { forceRefresh: false }, { timeoutMs: 8000 });
          availableModels = res?.response?.models || res?.models || [];
        } catch {}
      }
      let quotaSnap = opts.quotaSnapshot || null;
      if (!quotaSnap && typeof host?.services?.call === 'function') {
        try {
          const qRes = await host.services.call('quota', 'getSnapshot', [], { optional: true });
          if (qRes?.ok) quotaSnap = qRes.value;
        } catch {}
      }
      candidates = selectCommitModelCandidates(availableModels, quotaSnap);
    }

    return candidates;
  }

  function formatDiffPayloadToText(diffRes) {
    if (!diffRes || !Array.isArray(diffRes.files)) return '';
    const chunks = [];
    for (const f of diffRes.files) {
      chunks.push(`--- a/${f.relPath || f.path || ''}`);
      chunks.push(`+++ b/${f.relPath || f.path || ''}`);
      for (const h of (f.hunks || [])) {
        if (h.header) chunks.push(h.header);
        for (const ln of (h.lines || [])) {
          const prefix = ln.type === 'add' ? '+' : (ln.type === 'del' ? '-' : ' ');
          chunks.push(`${prefix}${ln.content ?? ''}`);
        }
      }
    }
    return chunks.join('\n');
  }

  function parseTrackCounts(track = '') {
    const s = String(track || '');
    const aheadMatch = s.match(/ahead\s+(\d+)/i);
    const behindMatch = s.match(/behind\s+(\d+)/i);
    return {
      ahead: aheadMatch ? Number(aheadMatch[1]) : 0,
      behind: behindMatch ? Number(behindMatch[1]) : 0
    };
  }

  const gitDeliveryState = wrapGitCall(async (p) => {
    const [statusRes, branchesRes] = await Promise.all([
      host.git.getStatus({ repoPath: p.repoPath }),
      typeof host.git.listBranches === 'function'
        ? host.git.listBranches({ repoPath: p.repoPath, includeRemote: Boolean(p.includeRemote) }).catch(() => null)
        : Promise.resolve(null)
    ]);
    const meta = await probeRepoDeliveryMeta(statusRes.repoRoot);
    const branchList = Array.isArray(branchesRes?.branches) ? branchesRes.branches : [];
    const currentEntry = branchList.find((b) => b.current || b.name === statusRes.branch) || null;
    const upstream = currentEntry?.upstream || null;
    const { ahead, behind } = parseTrackCounts(currentEntry?.track || '');
    return {
      ...statusRes,
      upstream,
      hasUpstream: Boolean(upstream),
      ahead,
      behind,
      branches: branchList.map((b) => ({ name: b.name, current: b.current, upstream: b.upstream, remote: b.remote })),
      ...meta
    };
  });

  const gitCommit = wrapGitCall(async (p) => {
    if (p.amend === true || p.noVerify === true) {
      return { ok: false, errorCode: 'GIT_UNSAFE_OPTION', message: 'amend and noVerify options are prohibited' };
    }
    return await host.git.commit({
      repoPath: p.repoPath,
      message: p.message,
      stagedOnly: true
    });
  });

  const gitPush = wrapGitCall(async (p) => {
    return await host.git.push({
      repoPath: p.repoPath,
      remote: p.remote || 'origin',
      branch: p.branch,
      setUpstream: Boolean(p.setUpstream),
      approvalTimeoutMs: p.approvalTimeoutMs,
      sessionId: p.sessionId
    });
  });

  const gitBranches = wrapGitCall((p) => host.git.listBranches(p));

  const generateCommitMessage = wrapGitCall(async (p) => {
    const [statusRes, changesRes] = await Promise.all([
      host.git.getStatus({ repoPath: p.repoPath }),
      host.git.listChanges({ repoPath: p.repoPath, scope: 'staged' })
    ]);
    const files = Array.isArray(changesRes?.files) ? changesRes.files : [];
    if (files.length === 0) {
      return {
        ok: false,
        errorCode: 'GIT_NOTHING_TO_COMMIT',
        message: 'No staged changes to generate commit message for'
      };
    }
    const branch = statusRes?.branch || '';
    const localDraft = generateLocalCommitDraft({ files, branch, type: p.type });
    if (p.mode === 'local') {
      return { ok: true, source: 'local', ...localDraft };
    }

    if (typeof host?.rpc?.call !== 'function') {
      return { ok: true, source: 'local-fallback', ...localDraft, attempts: [] };
    }

    const diffRes = await host.git.getDiff({ repoPath: p.repoPath, scope: 'staged', contextLines: 2 }).catch(() => null);
    const diffText = formatDiffPayloadToText(diffRes);
    const prompt = buildCommitMessagePrompt({
      files,
      branch,
      diffText,
      preferredType: p.type
    });

    const startedAt = Date.now();
    const overallBudgetMs = Number(p.overallTimeoutMs) > 0 ? Number(p.overallTimeoutMs) : 30000;
    const attemptTimeoutMs = Number(p.attemptTimeoutMs) > 0 ? Number(p.attemptTimeoutMs) : 15000;
    const candidates = await resolveFastModelCandidates(p);
    const attempts = [];

    for (const cand of candidates.slice(0, 4)) {
      const remainingMs = overallBudgetMs - (Date.now() - startedAt);
      if (remainingMs <= 500) break;
      const modelEnum = String(cand?.model || '').trim();
      if (!modelEnum) continue;
      const callTimeoutMs = Math.max(1, Math.min(attemptTimeoutMs, remainingMs));
      try {
        const resPayload = await host.rpc.call(
          'GetModelResponse',
          { prompt, model: modelEnum },
          { timeoutMs: callTimeoutMs, retryOnTimeout: false }
        );
        const rawResp = resPayload?.response ?? resPayload?.text ?? '';
        const cleaned = cleanCommitMessageOutput(rawResp);
        if (!cleaned) {
          /** @type {Error & { status?: number }} */
          const emptyErr = new Error('Model returned empty or non-conventional commit message');
          emptyErr.status = 200;
          throw emptyErr;
        }
        const [subjectLine, ...rest] = cleaned.split('\n');
        const typeMatch = subjectLine.match(/^([a-z]+)/i);
        return {
          ok: true,
          source: 'llm',
          type: typeMatch ? typeMatch[1].toLowerCase() : localDraft.type,
          subject: subjectLine.trim(),
          body: rest.join('\n').trim(),
          message: cleaned,
          model: modelEnum,
          label: cand.label || modelEnum,
          attempts
        };
      } catch (err) {
        const msg = String(err?.message || 'failed');
        const statusMatch = msg.match(/\bHTTP\s+(\d{3})\b/i);
        const status = Number(err?.status || (statusMatch ? statusMatch[1] : 0));
        attempts.push({ model: modelEnum, label: cand.label || modelEnum, status, error: msg });
        if (status === 401 || status === 403) break;
      }
    }

    return {
      ok: true,
      source: 'local-fallback',
      ...localDraft,
      attempts
    };
  });

  const githubCreatePull = wrapGitHubCall(async (p) => {
    const pullParams = {
      repoPath: p.repoPath,
      title: p.title,
      body: p.body || '',
      ...(p.base ? { base: p.base } : {}),
      ...(p.head ? { head: p.head } : {}),
      draft: Boolean(p.draft)
    };

    if (typeof host?.services?.call === 'function') {
      try {
        const svcRes = await host.services.call('github', 'createPull', [pullParams], { optional: true });
        const unavailable = !svcRes
          || svcRes.skipped === true
          || svcRes.errorCode === 'SERVICE_NOT_FOUND'
          || svcRes.error === 'SERVICE_NOT_FOUND'
          || svcRes.reason === 'SERVICE_NOT_FOUND';
        if (!unavailable) {
          const inner = (svcRes && typeof svcRes === 'object' && 'value' in svcRes) ? svcRes.value : svcRes;
          if (inner && inner.ok) {
            return { ...inner, via: 'plugin:github' };
          }
          if (svcRes.ok === false) {
            return {
              ok: false,
              errorCode: svcRes.errorCode || inner?.errorCode || 'GITHUB_ERROR',
              message: svcRes.message || inner?.message || 'Create PR failed',
              via: 'plugin:github'
            };
          }
          if (inner && inner.ok === false) {
            return { ...inner, via: 'plugin:github' };
          }
        }
      } catch (err) {
        const code = err?.code || err?.errorCode || '';
        if (code !== 'SERVICE_NOT_FOUND') {
          return {
            ok: false,
            errorCode: code || 'GITHUB_ERROR',
            message: err?.message || String(err),
            via: 'plugin:github'
          };
        }
      }
    }

    const res = await host.github.createPull(pullParams);
    return { ...res, via: 'host:github' };
  });

  const serviceMethods = {
    inspectFile,
    issueTicket: issueGatewayTicket,
    revokeTicket: (body = {}) => gatewayServer.revokeTicket(body || {}),
    getGatewayStatus: () => gatewayServer.getPublicStatus(),
    getFileDiff: (body = {}) => gitDiffService.getFileDiff({ ...(body || {}), settings: currentSettings, host }),
    getWorkspaceDiff: (body = {}) => gitDiffService.getWorkspaceChanges({ ...(body || {}), settings: currentSettings, host }),
    getDiffContext: (body = {}) => gitDiffService.getContextLines({ ...(body || {}), settings: currentSettings, host }),
    gitStatus: wrapGitCall((p) => host.git.getStatus(p)),
    gitDeliveryState,
    gitChanges: wrapGitCall((p) => host.git.listChanges(p)),
    gitDiff: wrapGitCall((p) => host.git.getDiff(p)),
    gitAccept: wrapGitCall((p) => host.git.accept(p)),
    gitReject: wrapGitCall((p) => host.git.reject(p)),
    gitCommit,
    gitPush,
    gitBranches,
    generateCommitMessage,
    gitListRecoveryPoints: wrapGitCall((p) => host.git.listRecoveryPoints(p)),
    gitRestoreRecoveryPoint: wrapGitCall((p) => host.git.restoreRecoveryPoint(p)),
    githubRepoInfo: wrapGitHubCall((p) => host.github.getRepoInfo(p)),
    githubCreatePull,
    getMarkers: getMarkersForFile,
    saveMarkers: saveMarkersForFile,
    saveArtifactResult: (body = {}) => {
      const envelope = body?.envelope && typeof body.envelope === 'object' ? body.envelope : body;
      return artifactResultsStore.saveResult(envelope);
    },
    listArtifactResults: (body = {}) => artifactResultsStore.listResults(body || {}),
    getArtifactResult: (body = {}) => artifactResultsStore.getResult(body?.id || body?.runId || ''),
    deleteArtifactResult: (body = {}) => artifactResultsStore.deleteResult(body?.id || body?.runId || ''),
    async browseAllowedRoot(opts = {}) {
      const valueRoots = Array.isArray(opts?.values?.allowedRoots) ? opts.values.allowedRoots : [];
      const existing = valueRoots.length > 0
        ? valueRoots
        : (Array.isArray(currentSettings.allowedRoots) ? currentSettings.allowedRoots : []);
      const lastRoot = existing.length > 0 ? String(existing[existing.length - 1] || '').trim() : '';
      let defaultDir = typeof opts.defaultDir === 'string' && opts.defaultDir.trim() ? opts.defaultDir.trim() : '';
      if (!defaultDir && lastRoot) {
        defaultDir = fs.existsSync(lastRoot) ? lastRoot : path.dirname(lastRoot);
      }
      const picked = await openAllowedRootDirectoryDialog({
        defaultDir: defaultDir || os.homedir(),
        title: opts.title || '选择允许访问的工作区根目录',
        dirPickerFn: opts.dirPickerFn
      });
      if (picked.ok && !picked.cancelled && picked.path && opts.applyToSettings !== false && host?.settings?.update) {
        const nextRoots = existing.includes(picked.path) ? existing : [...existing, picked.path];
        try {
          await host.settings.update({ allowedRoots: nextRoots });
        } catch {}
      }
      return picked;
    },
    inspectContextTarget: (body = {}) => fileActionsService.inspectContextTarget(body || {}, { settings: currentSettings, host }),
    revealInFileManager: (body = {}) => fileActionsService.revealInFileManager(body || {}, { settings: currentSettings, host }),
    openWithApp: (body = {}) => fileActionsService.openWithApp(body || {}, { settings: currentSettings, host }),
    openDefault: (body = {}) => fileActionsService.openDefault(body || {}, { settings: currentSettings, host }),
    copyFileToClipboard: (body = {}) => fileActionsService.copyFileToClipboard(body || {}, { settings: currentSettings, host })
  };

  if (host?.services?.provide) {
    disposers.push(await host.services.provide(SERVICE_NODE_NAME, serviceMethods, { realm: 'node', version: '1.0.0' }));
  }

  if (host?.bridge?.registerRoute) {
    disposers.push(await host.bridge.registerRoute('/file/inspect', (body) => serviceMethods.inspectFile(body || {})));
    disposers.push(await host.bridge.registerRoute('/gateway/ticket', (body) => serviceMethods.issueTicket(body || {})));
    disposers.push(await host.bridge.registerRoute('/gateway/revoke', (body) => serviceMethods.revokeTicket(body || {})));
    disposers.push(await host.bridge.registerRoute('/gateway/status', () => serviceMethods.getGatewayStatus()));
    disposers.push(await host.bridge.registerRoute('/diff/file', (body) => serviceMethods.getFileDiff(body || {})));
    disposers.push(await host.bridge.registerRoute('/diff/workspace', (body) => serviceMethods.getWorkspaceDiff(body || {})));
    disposers.push(await host.bridge.registerRoute('/diff/context', (body) => serviceMethods.getDiffContext(body || {})));
    disposers.push(await host.bridge.registerRoute('/git/status', (body) => serviceMethods.gitStatus(body || {})));
    disposers.push(await host.bridge.registerRoute('/git/delivery-state', (body) => serviceMethods.gitDeliveryState(body || {})));
    disposers.push(await host.bridge.registerRoute('/git/changes', (body) => serviceMethods.gitChanges(body || {})));
    disposers.push(await host.bridge.registerRoute('/git/diff', (body) => serviceMethods.gitDiff(body || {})));
    disposers.push(await host.bridge.registerRoute('/git/accept', (body) => serviceMethods.gitAccept(body || {})));
    disposers.push(await host.bridge.registerRoute('/git/reject', (body) => serviceMethods.gitReject(body || {})));
    disposers.push(await host.bridge.registerRoute('/git/commit', (body) => serviceMethods.gitCommit(body || {})));
    disposers.push(await host.bridge.registerRoute('/git/push', (body) => serviceMethods.gitPush(body || {})));
    disposers.push(await host.bridge.registerRoute('/git/branches', (body) => serviceMethods.gitBranches(body || {})));
    disposers.push(await host.bridge.registerRoute('/git/commit-message/generate', (body) => serviceMethods.generateCommitMessage(body || {})));
    disposers.push(await host.bridge.registerRoute('/git/recovery/list', (body) => serviceMethods.gitListRecoveryPoints(body || {})));
    disposers.push(await host.bridge.registerRoute('/git/recovery/restore', (body) => serviceMethods.gitRestoreRecoveryPoint(body || {})));
    disposers.push(await host.bridge.registerRoute('/github/repo', (body) => serviceMethods.githubRepoInfo(body || {})));
    disposers.push(await host.bridge.registerRoute('/github/pull/create', (body) => serviceMethods.githubCreatePull(body || {})));
    disposers.push(await host.bridge.registerRoute('/markers/get', (body) => serviceMethods.getMarkers(body || {})));
    disposers.push(await host.bridge.registerRoute('/markers/save', (body) => serviceMethods.saveMarkers(body || {})));
    disposers.push(await host.bridge.registerRoute('/artifact-results/save', (body) => serviceMethods.saveArtifactResult(body || {})));
    disposers.push(await host.bridge.registerRoute('/artifact-results/list', (body) => serviceMethods.listArtifactResults(body || {})));
    disposers.push(await host.bridge.registerRoute('/artifact-results/get', (body) => serviceMethods.getArtifactResult(body || {})));
    disposers.push(await host.bridge.registerRoute('/artifact-results/delete', (body) => serviceMethods.deleteArtifactResult(body || {})));
    disposers.push(await host.bridge.registerRoute('/file/context-actions/inspect', (body) => serviceMethods.inspectContextTarget(body || {})));
    disposers.push(await host.bridge.registerRoute('/file/context-actions/reveal', (body) => serviceMethods.revealInFileManager(body || {})));
    disposers.push(await host.bridge.registerRoute('/file/context-actions/open-with', (body) => serviceMethods.openWithApp(body || {})));
    disposers.push(await host.bridge.registerRoute('/file/context-actions/open-default', (body) => serviceMethods.openDefault(body || {})));
    disposers.push(await host.bridge.registerRoute('/file/context-actions/copy-file', (body) => serviceMethods.copyFileToClipboard(body || {})));
  }

  if (host?.events?.on) {
    const handleIncomingArtifactEvent = (eventTopic, payload) => {
      if (!payload || typeof payload !== 'object') return;
      const envelope = (payload.envelope && typeof payload.envelope === 'object')
        ? payload.envelope
        : (payload.handoff && typeof payload.handoff === 'object')
          ? payload.handoff
          : payload;
      const res = artifactResultsStore.saveResult(envelope);
      if (res?.ok && res.entry) {
        try {
          host?.events?.emit?.(EVENT_ARTIFACT_RESULT_ARCHIVED, {
            id: res.entry.id,
            sourceEvent: eventTopic,
            summary: res.summary
          });
        } catch {}
      }
    };
    disposers.push(host.events.on(EVENT_AGENT_HANDOFF_COMPLETED, (payload) => handleIncomingArtifactEvent(EVENT_AGENT_HANDOFF_COMPLETED, payload)));
    disposers.push(host.events.on(EVENT_ARTIFACT_CARD, (payload) => handleIncomingArtifactEvent(EVENT_ARTIFACT_CARD, payload)));
  }

  if (host?.commands?.register) {
    disposers.push(await host.commands.register('viewer.toggleOmniViewer', () => {
      host?.events?.emit?.('viewer:viewer-mode-changed@1', { requestedAction: 'toggle' });
      return { ok: true, action: 'toggleOmniViewer' };
    }));
    disposers.push(await host.commands.register('viewer.openGitDiff', async (opts = {}) => {
      const diffSummary = await serviceMethods.getWorkspaceDiff(opts || {});
      host?.events?.emit?.(EVENT_DIFF_OPENED, {
        isGitRepo: Boolean(diffSummary?.isGitRepo),
        totalChangedFiles: diffSummary?.totalChangedFiles || 0
      });
      return diffSummary;
    }));
    disposers.push(await host.commands.register('viewer.gatewayStatus', () => serviceMethods.getGatewayStatus()));
    disposers.push(await host.commands.register('viewer.browseAllowedRoot', (opts = {}) => serviceMethods.browseAllowedRoot(opts || {})));
  }

  if (host?.settings?.onChange) {
    disposers.push(host.settings.onChange((nextValues) => {
      const prev = currentSettings;
      currentSettings = { ...DEFAULT_SETTINGS, ...(nextValues || {}) };
      rootsResolver.invalidateCache();
      void syncGatewayLifecycle(currentSettings, prev).catch(() => {});
    }));
  }

  publishGatewayState(gatewayServer.getPublicStatus());

  activeRuntime = {
    async stop() {
      for (const fn of disposers) {
        try {
          if (typeof fn === 'function') await fn();
        } catch {}
      }
      disposers = [];
      rootsResolver.invalidateCache();
      await gatewayServer.stop();
    }
  };

  return serviceMethods;
}

async function deactivate() {
  if (activeRuntime) {
    const rt = activeRuntime;
    activeRuntime = null;
    await rt.stop();
  }
}

module.exports = {
  activate,
  deactivate,
  openAllowedRootDirectoryDialog
};
