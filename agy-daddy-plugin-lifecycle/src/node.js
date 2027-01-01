// @ts-check
'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const { LifecycleEngine } = require('./lifecycle-engine');

let disposers = [];
let activeEngine = null;
let mcpServer = null;

function safeTokenEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function createMcpActionDispatcher(engine) {
  return async function dispatchMcpAction(action, params = {}) {
    switch (action) {
      case 'lifecycle_list_tasks':
        return engine.listTasks(params);
      case 'lifecycle_derive_worktree':
        return engine.deriveWorktree(params);
      case 'lifecycle_batch_derive_worktrees':
        return engine.batchDeriveWorktrees(params);
      case 'lifecycle_start_session':
        return engine.startTask({ ...params, startHeadless: true });
      case 'lifecycle_pause_session':
        return engine.pauseTask(params);
      case 'lifecycle_list_sessions': {
        let hostSessions = [];
        if (engine.host?.workspace && typeof engine.host.workspace.listWorktreeSessions === 'function') {
          try {
            const res = await engine.host.workspace.listWorktreeSessions(params || {});
            hostSessions = Array.isArray(res)
              ? res
              : (Array.isArray(res?.items) ? res.items : (Array.isArray(res?.records) ? res.records : []));
          } catch {}
        }
        return {
          ok: true,
          headlessSessions: engine.scheduler.listSessions(),
          worktreeSessions: hostSessions
        };
      }
      case 'lifecycle_submit_review':
        return engine.submitForReview(params);
      case 'lifecycle_list_pulls':
        return engine.listPulls(params);
      case 'lifecycle_create_pull':
        return engine.createPullRequest(params);
      case 'lifecycle_get_pull_checks':
        return {
          checks: await engine.getPullChecks(params),
          failedLogs: params.includeFailedLogs ? await engine.getFailedCheckLogs(params) : null
        };
      case 'lifecycle_get_failed_check_logs':
        return engine.getFailedCheckLogs(params);
      case 'lifecycle_merge_pull':
        return engine.mergePull(params);
      case 'lifecycle_merge_local':
        return engine.mergeLocal(params);
      case 'lifecycle_list_releases':
        return engine.listReleases(params);
      case 'lifecycle_create_issue':
        return engine.createIssue(params);
      case 'lifecycle_update_issue':
        return engine.updateIssue(params);
      case 'lifecycle_comment_issue':
        return engine.commentIssue(params);
      case 'lifecycle_get_pull_diff':
        return engine.getPullDiff(params);
      case 'lifecycle_comment_pull':
        return engine.commentPull(params);
      case 'lifecycle_review_pull':
        return engine.reviewPull(params);
      case 'lifecycle_configure_watcher':
        return engine.watcher.configureProject(params.repoPath, params);
      default: {
        /** @type {Error & { code?: string }} */
        const err = new Error(`Unknown lifecycle MCP action: ${action}`);
        err.code = 'UNKNOWN_ACTION';
        throw err;
      }
    }
  };
}

async function startLocalMcpBridge(dispatch, storage) {
  const token = crypto.randomBytes(24).toString('hex');
  const server = http.createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== '/mcp') {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, errorCode: 'NOT_FOUND' }));
      return;
    }
    const provided = String(req.headers['x-agy-lifecycle-token'] || '');
    if (!safeTokenEqual(provided, token)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, errorCode: 'FORBIDDEN' }));
      return;
    }
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        const result = await dispatch(body.action, body.params || {});
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, result }));
      } catch (err) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: false,
          errorCode: err?.code || 'LIFECYCLE_ERROR',
          message: err?.message || String(err),
          ...(err?.hint ? { hint: err.hint } : {}),
          ...(err?.approvalId ? { approvalId: err.approvalId } : {}),
          ...(err?.approvalStatus ? { approvalStatus: err.approvalStatus } : {})
        }));
      }
    });
  });

  await /** @type {Promise<void>} */ (new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  }));

  const addr = server.address();
  const port = addr && typeof addr === 'object' ? addr.port : 0;
  if (storage && typeof storage.writeJson === 'function') {
    await storage.writeJson('mcp-bridge.json', { port, token, pid: process.pid });
  }

  return {
    port,
    token,
    close: async () => {
      if (storage && typeof storage.remove === 'function') {
        try { await storage.remove('mcp-bridge.json'); } catch {}
      }
      await /** @type {Promise<void>} */ (new Promise((resolve) => {
        try {
          server.close(() => resolve());
          try { server.closeAllConnections?.(); } catch {}
        } catch {
          resolve();
        }
      }));
    }
  };
}

/** @param {import('../../agy-daddy-host/sdk/index.d.ts').AgyHostApi} host */
async function activate(host, options = {}) {
  disposers = [];
  const initialSettings = typeof host?.settings?.get === 'function' ? (host.settings.get() || {}) : {};
  const engine = new LifecycleEngine({
    host,
    maxConcurrency: initialSettings.maxConcurrency,
    execGitFn: options.execGitFn,
    cliCommand: options.cliCommand,
    spawnFn: options.spawnFn,
    pollIntervalMs: options.pollIntervalMs
  });
  engine.applySettings(initialSettings, { repoPaths: options.repoPaths });
  await engine.syncWatcherFromWorkspace(initialSettings, { repoPaths: options.repoPaths });
  activeEngine = engine;

  if (host?.settings && typeof host.settings.onChange === 'function') {
    const unsub = host.settings.onChange((nextSettings) => {
      const merged = nextSettings || {};
      engine.applySettings(merged);
      void engine.syncWatcherFromWorkspace(merged).catch(() => {});
      void engine._publishSnapshot().catch(() => {});
    });
    if (typeof unsub === 'function') disposers.push(unsub);
  }

  if (host?.events && typeof host.events.on === 'function') {
    const unsubWs = host.events.on('host:worktree-sessions-changed@1', () => {
      if (engine.watcher.defaults.enabled || engine.prWatcher.defaults.enabled) {
        void engine.syncWatcherFromWorkspace().catch(() => {});
      }
    });
    if (typeof unsubWs === 'function') disposers.push(unsubWs);
  }

  const dispatchMcpAction = createMcpActionDispatcher(engine);

  const serviceMethods = {
    listTasks: (params = {}) => engine.listTasks(params),
    getTask: (params = {}) => engine.dataSource.getTask(params),
    deriveWorktree: (params = {}) => engine.deriveWorktree(params),
    batchDeriveWorktrees: (params = {}) => engine.batchDeriveWorktrees(params),
    startTask: (params = {}) => engine.startTask(params),
    pauseTask: (params = {}) => engine.pauseTask(params),
    submitForReview: (params = {}) => engine.submitForReview(params),
    createPullRequest: (params = {}) => engine.createPullRequest(params),
    listPulls: (params = {}) => engine.listPulls(params),
    getPullChecks: (params = {}) => engine.getPullChecks(params),
    getFailedCheckLogs: (params = {}) => engine.getFailedCheckLogs(params),
    listReleases: (params = {}) => engine.listReleases(params),
    createIssue: (params = {}) => engine.createIssue(params),
    updateIssue: (params = {}) => engine.updateIssue(params),
    commentIssue: (params = {}) => engine.commentIssue(params),
    getPullDiff: (params = {}) => engine.getPullDiff(params),
    commentPull: (params = {}) => engine.commentPull(params),
    reviewPull: (params = {}) => engine.reviewPull(params),
    mergeLocal: (params = {}) => engine.mergeLocal(params),
    mergePull: (params = {}) => engine.mergePull(params),
    listSessions: () => engine.scheduler.listSessions(),
    configureWatcher: (params = {}) => engine.watcher.configureProject(params.repoPath, params),
    pollWatcher: (params = {}) => (params.repoPath ? engine.watcher.pollProject(params.repoPath) : engine.watcher.pollAll()),
    configurePrWatcher: (params = {}) => engine.prWatcher.configureProject(params.repoPath, params),
    pollPrWatcher: (params = {}) => (params.repoPath ? engine.prWatcher.pollProject(params.repoPath) : engine.prWatcher.pollAll())
  };

  if (host?.services && typeof host.services.provide === 'function') {
    await host.services.provide('lifecycle', serviceMethods, { version: '1.0.0', realm: 'node' });
  }

  if (host?.bridge && typeof host.bridge.registerRoute === 'function') {
    disposers.push(await host.bridge.registerRoute('/snapshot', async (/** @type {any} */ req) => {
      const body = req?.body || req || {};
      const snapCtx = await engine.resolveSnapshotContext({
        repoPath: typeof body.repoPath === 'string' ? body.repoPath : '',
        sessionId: typeof body.sessionId === 'string' ? body.sessionId : ''
      });
      const discovered = snapCtx.repoPaths;
      const activeRepoPath = snapCtx.activeRepoPath;

      let tasksRes = null;
      let tasksError = null;
      if (activeRepoPath) {
        try {
          tasksRes = await engine.listTasks({ repoPath: activeRepoPath, state: body.state || 'open' });
        } catch (err) {
          tasksError = {
            code: err?.code || 'LIST_TASKS_ERROR',
            message: err?.message || String(err)
          };
        }
      }

      let recoveryPoints = [];
      if (activeRepoPath && host?.git && typeof host.git.listRecoveryPoints === 'function') {
        try {
          const rpRes = await host.git.listRecoveryPoints({ repoPath: activeRepoPath });
          recoveryPoints = Array.isArray(rpRes?.recoveryPoints)
            ? rpRes.recoveryPoints
            : (Array.isArray(/** @type {any} */ (rpRes)?.items) ? /** @type {any} */ (rpRes).items : (Array.isArray(rpRes) ? rpRes : []));
        } catch {}
      }

      return {
        ok: true,
        repoPath: activeRepoPath || null,
        repoPaths: discovered,
        sessions: engine.scheduler.listSessions(),
        externalSessions: Array.isArray(tasksRes?.externalSessions)
          ? tasksRes.externalSessions
          : snapCtx.externalSessions,
        maxConcurrency: engine.scheduler.maxConcurrency,
        watcher: {
          enabled: engine.watcher.defaults.enabled,
          requireConfirmation: engine.watcher.defaults.requireConfirmation,
          requiredLabel: engine.watcher.defaults.requiredLabel
        },
        ...(tasksRes ? {
          tasks: tasksRes.tasks,
          dataSource: tasksRes.dataSource,
          ...(tasksRes.repo ? { repo: tasksRes.repo } : {}),
          ...(tasksRes.filePath ? { filePath: tasksRes.filePath } : {})
        } : { tasks: [] }),
        ...(tasksError ? { tasksError } : {}),
        recoveryPoints
      };
    }));

    disposers.push(await host.bridge.registerRoute('/transition', async (/** @type {any} */ req) => {
      const body = req?.body || req || {};
      const {
        repoPath,
        taskId,
        fromStage,
        toStage,
        action,
        message,
        title,
        prBody,
        base,
        draft,
        autoCloseIssue,
        requireChecksPassing,
        mergeMethod,
        method,
        cleanupWorktree,
        worktreePath,
        branch,
        number
      } = body;

      try {
        const resolvedAction = action || (
          fromStage === 'Plan' && toStage === 'Work' ? 'start'
            : fromStage === 'Work' && toStage === 'Plan' ? 'pause'
              : fromStage === 'Work' && toStage === 'Review' ? 'submit_review'
                : fromStage === 'Review' && toStage === 'Ship' ? 'create_pull'
                  : ''
        );

        let result;
        if (resolvedAction === 'start') {
          result = await engine.startTask({ repoPath, taskId, worktreePath, branch, startHeadless: true });
        } else if (resolvedAction === 'pause') {
          result = await engine.pauseTask({ taskId });
        } else if (resolvedAction === 'submit_review') {
          try { await engine.pauseTask({ taskId }); } catch {}
          result = await engine.submitForReview({ repoPath, taskId, worktreePath, message });
        } else if (resolvedAction === 'create_pull') {
          const modeInfo = await engine.dataSource.resolveMode(repoPath);
          if (modeInfo.mode === 'github') {
            result = await engine.createPullRequest({
              repoPath,
              taskId,
              worktreePath,
              branch,
              title,
              body: prBody,
              base,
              draft: Boolean(draft),
              ...(autoCloseIssue !== undefined ? { autoCloseIssue } : {})
            });
          } else {
            result = await engine.mergeLocal({ repoPath, taskId, sourceBranch: branch });
          }
        } else if (resolvedAction === 'merge_pull') {
          result = await engine.mergePull({
            repoPath,
            number,
            mergeMethod,
            method,
            ...(requireChecksPassing !== undefined ? { requireChecksPassing } : {}),
            cleanupWorktree: Boolean(cleanupWorktree),
            worktreePath,
            taskId
          });
        } else if (resolvedAction === 'merge_local') {
          result = await engine.mergeLocal({ repoPath, taskId, sourceBranch: branch });
        } else if (resolvedAction === 'cleanup_worktree') {
          if (!host?.git || typeof host.git.removeWorktree !== 'function') {
            return { ok: false, errorCode: 'GIT_UNAVAILABLE', message: 'HostGitService removeWorktree unavailable' };
          }
          result = await host.git.removeWorktree({ repoPath, worktreePath });
          engine._emitEvent('lifecycle:tasks-changed@1', { repoPath, taskId, reason: 'worktree_cleaned' });
        } else if (resolvedAction === 'mark_local_done') {
          result = await engine.dataSource.updateLocalTaskMetadata(repoPath, taskId, {
            done: true,
            section: 'done'
          });
          engine._emitEvent('lifecycle:tasks-changed@1', { repoPath, taskId, stage: 'Done' });
        } else if (resolvedAction === 'close_issue') {
          const issueNum = Number(body.issueNumber || String(taskId || '').replace(/^#/, ''));
          result = await engine.updateIssue({
            repoPath,
            number: issueNum,
            state: 'closed',
            stateReason: 'completed'
          });
        } else {
          return {
            ok: false,
            errorCode: 'UNSUPPORTED_TRANSITION',
            message: `Unsupported transition: ${fromStage || ''} -> ${toStage || ''} (${resolvedAction || 'none'})`
          };
        }

        await engine._publishSnapshot();
        return { ok: true, action: resolvedAction, result };
      } catch (err) {
        return {
          ok: false,
          errorCode: err?.code || 'TRANSITION_FAILED',
          message: err?.message || String(err),
          ...(err?.approvalId ? { approvalId: err.approvalId } : {}),
          ...(err?.approvalStatus ? { approvalStatus: err.approvalStatus } : {}),
          ...(err?.hint ? { hint: err.hint } : {})
        };
      }
    }));

    disposers.push(await host.bridge.registerRoute('/pull-checks', async (/** @type {any} */ req) => {
      const body = req?.body || req || {};
      try {
        const checks = await engine.getPullChecks({ repoPath: body.repoPath, number: body.number });
        let failedLogs = null;
        if (body.includeFailedLogs !== false) {
          try {
            failedLogs = await engine.getFailedCheckLogs({ repoPath: body.repoPath, number: body.number });
          } catch {}
        }
        return { ok: true, checks, failedLogs };
      } catch (err) {
        return { ok: false, errorCode: err?.code || 'PULL_CHECKS_ERROR', message: err?.message || String(err) };
      }
    }));

    disposers.push(await host.bridge.registerRoute('/recovery-points', async (/** @type {any} */ req) => {
      const body = req?.body || req || {};
      if (!host?.git || typeof host.git.listRecoveryPoints !== 'function') {
        return { ok: false, errorCode: 'GIT_UNAVAILABLE', recoveryPoints: [] };
      }
      try {
        /** @type {any} */
        const res = await host.git.listRecoveryPoints({ repoPath: body.repoPath });
        const recoveryPoints = Array.isArray(res?.recoveryPoints)
          ? res.recoveryPoints
          : (Array.isArray(res?.items) ? res.items : (Array.isArray(res) ? res : []));
        return { ok: true, recoveryPoints };
      } catch (err) {
        return { ok: false, errorCode: err?.code || 'RECOVERY_LIST_ERROR', message: err?.message || String(err), recoveryPoints: [] };
      }
    }));

    disposers.push(await host.bridge.registerRoute('/restore-recovery-point', async (/** @type {any} */ req) => {
      const body = req?.body || req || {};
      if (!host?.git || typeof host.git.restoreRecoveryPoint !== 'function') {
        return { ok: false, errorCode: 'GIT_UNAVAILABLE', message: 'HostGitService restoreRecoveryPoint unavailable' };
      }
      try {
        const res = await host.git.restoreRecoveryPoint({ repoPath: body.repoPath, recoveryId: body.recoveryId });
        engine._emitEvent('lifecycle:tasks-changed@1', { repoPath: body.repoPath, reason: 'recovery_restored' });
        await engine._publishSnapshot();
        return { ok: true, result: res };
      } catch (err) {
        return { ok: false, errorCode: err?.code || 'RECOVERY_RESTORE_ERROR', message: err?.message || String(err) };
      }
    }));

    disposers.push(await host.bridge.registerRoute('/mcp-dispatch', async (/** @type {any} */ req) => {
      const body = req?.body || req || {};
      return dispatchMcpAction(body.action, body.params || {});
    }));
  }

  if (!options.disableMcpBridge) {
    mcpServer = await startLocalMcpBridge(dispatchMcpAction, host?.storage);
  }

  await engine._publishSnapshot();

  return {
    engine,
    serviceMethods,
    dispatchMcpAction,
    mcpBridgePort: mcpServer?.port || null
  };
}

async function deactivate() {
  if (mcpServer) {
    try { await mcpServer.close(); } catch {}
    mcpServer = null;
  }
  if (activeEngine) {
    try { await activeEngine.dispose(); } catch {}
    activeEngine = null;
  }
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
  createMcpActionDispatcher
};
