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
      case 'lifecycle_configure_watcher':
        return engine.watcher.configureProject(params.repoPath, params);
      default: {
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

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const port = server.address().port;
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
      await new Promise((resolve) => {
        try {
          server.close(() => resolve());
          try { server.closeAllConnections?.(); } catch {}
        } catch {
          resolve();
        }
      });
    }
  };
}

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
      if (engine.watcher.defaults.enabled) {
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
    mergeLocal: (params = {}) => engine.mergeLocal(params),
    mergePull: (params = {}) => engine.mergePull(params),
    listSessions: () => engine.scheduler.listSessions(),
    configureWatcher: (params = {}) => engine.watcher.configureProject(params.repoPath, params),
    pollWatcher: (params = {}) => (params.repoPath ? engine.watcher.pollProject(params.repoPath) : engine.watcher.pollAll())
  };

  if (host?.services && typeof host.services.provide === 'function') {
    await host.services.provide('lifecycle', serviceMethods, { version: '1.0.0', realm: 'node' });
  }

  if (host?.bridge && typeof host.bridge.registerRoute === 'function') {
    disposers.push(await host.bridge.registerRoute('/snapshot', async (req) => {
      const body = req?.body || req || {};
      const tasks = body.repoPath ? await engine.listTasks({ repoPath: body.repoPath, state: body.state || 'open' }) : null;
      return {
        ok: true,
        sessions: engine.scheduler.listSessions(),
        maxConcurrency: engine.scheduler.maxConcurrency,
        ...(tasks ? { tasks: tasks.tasks, dataSource: tasks.dataSource } : {})
      };
    }));
    disposers.push(await host.bridge.registerRoute('/mcp-dispatch', async (req) => {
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
