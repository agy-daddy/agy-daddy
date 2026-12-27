// @ts-check
'use strict';

const { spawn } = require('node:child_process');
const path = require('node:path');

const DEFAULT_MAX_CONCURRENCY = 2;
const MAX_LOG_LINES = 200;
const KILL_GRACE_MS = 300;

function clampConcurrency(n, fallback = DEFAULT_MAX_CONCURRENCY) {
  const val = Number(n);
  if (!Number.isFinite(val) || val < 1) return fallback;
  return Math.min(16, Math.floor(val));
}

function killProcessTree(child, signal = 'SIGTERM') {
  if (!child || !child.pid) return;
  try {
    if (process.platform !== 'win32') {
      process.kill(-child.pid, signal);
    } else {
      child.kill(signal);
    }
  } catch {
    try { child.kill(signal); } catch {}
  }
}

function resolveSessionKey(taskId, role = 'code') {
  const cleanTaskId = String(taskId || '').trim();
  const cleanRole = String(role || 'code').trim().toLowerCase() || 'code';
  return cleanRole !== 'code' ? `${cleanTaskId}:${cleanRole}` : cleanTaskId;
}

class HeadlessScheduler {
  constructor(options = {}) {
    this.host = options.host || null;
    this.maxConcurrency = clampConcurrency(options.maxConcurrency, DEFAULT_MAX_CONCURRENCY);
    this.runner = options.runner === 'external' ? 'external' : 'agy';
    this.externalAdapterId = options.externalAdapterId || '';
    this.cliCommand = options.cliCommand || 'agy';
    this.spawnFn = typeof options.spawnFn === 'function' ? options.spawnFn : spawn;
    this.onSessionChanged = typeof options.onSessionChanged === 'function' ? options.onSessionChanged : () => {};

    this.sessions = new Map(); // taskId -> sessionRecord
    this.queue = []; // array of taskId
    this._processes = new Map(); // taskId -> { child, killTimer }
    this._disposed = false;
  }

  setConfig(cfg = {}) {
    if (cfg.maxConcurrency !== undefined) {
      this.maxConcurrency = clampConcurrency(cfg.maxConcurrency, this.maxConcurrency);
    }
    if (cfg.runner === 'agy' || cfg.runner === 'external') {
      this.runner = cfg.runner;
    }
    if (typeof cfg.externalAdapterId === 'string') {
      this.externalAdapterId = cfg.externalAdapterId.trim();
    }
    if (typeof cfg.cliCommand === 'string' && cfg.cliCommand.trim()) {
      this.cliCommand = cfg.cliCommand.trim();
    }
    this._drainQueue();
  }

  _countRunning() {
    let count = 0;
    for (const s of this.sessions.values()) {
      if (s.status === 'running') count++;
    }
    return count;
  }

  _appendLog(session, stream, chunk) {
    const text = String(chunk || '');
    if (!text) return;
    const lines = text.split(/\r?\n/).filter((l) => l.length > 0);
    for (const line of lines) {
      session.logs.push(`[${stream}] ${line}`);
      if (session.logs.length > MAX_LOG_LINES) {
        session.logs.shift();
      }
    }
  }

  _emitChange(session) {
    try {
      this.onSessionChanged(this._serializeSession(session));
    } catch {}
  }

  _serializeSession(s) {
    if (!s) return null;
    return {
      sessionKey: s.sessionKey || s.taskId,
      taskId: s.taskId,
      role: s.role || 'code',
      repoPath: s.repoPath,
      worktreePath: s.worktreePath,
      branch: s.branch,
      runner: s.runner,
      adapterId: s.adapterId || null,
      externalSessionId: s.externalSessionId || null,
      pid: s.pid || null,
      status: s.status,
      exitCode: s.exitCode ?? null,
      error: s.error || null,
      createdAt: s.createdAt,
      startedAt: s.startedAt || null,
      endedAt: s.endedAt || null,
      logTail: s.logs.slice(-20)
    };
  }

  listSessions() {
    return Array.from(this.sessions.values()).map((s) => this._serializeSession(s));
  }

  getSession(taskId, role = 'code') {
    const key = resolveSessionKey(taskId, role);
    return this._serializeSession(this.sessions.get(key));
  }

  async enqueue(params = {}) {
    if (this._disposed) {
      throw new Error('HeadlessScheduler is disposed');
    }
    const taskId = String(params.taskId || '').trim();
    if (!taskId) throw new Error('taskId is required');
    const role = String(params.role || 'code').trim().toLowerCase() || 'code';
    const sessionKey = resolveSessionKey(taskId, role);
    const worktreePath = String(params.worktreePath || '').trim();
    if (!worktreePath) throw new Error('worktreePath is required');

    const existing = this.sessions.get(sessionKey);
    if (existing && (existing.status === 'running' || existing.status === 'queued')) {
      return this._serializeSession(existing);
    }

    const runner = params.runner === 'external' || params.runner === 'agy' ? params.runner : this.runner;
    const session = {
      sessionKey,
      taskId,
      role,
      repoPath: params.repoPath || '',
      worktreePath,
      branch: params.branch || '',
      prompt: params.prompt || `Work on task ${taskId} described in ${path.join(worktreePath, '.agents', 'CURRENT_TASK.md')}`,
      runner,
      adapterId: params.adapterId || this.externalAdapterId || '',
      mode: typeof params.mode === 'string' && params.mode.trim() ? params.mode.trim() : null,
      cliCommand: params.cliCommand || this.cliCommand,
      cliArgs: Array.isArray(params.cliArgs) ? params.cliArgs : null,
      externalSessionId: null,
      pid: null,
      status: 'queued',
      exitCode: null,
      error: null,
      createdAt: new Date().toISOString(),
      startedAt: null,
      endedAt: null,
      logs: []
    };

    this.sessions.set(sessionKey, session);
    if (!this.queue.includes(sessionKey)) {
      this.queue.push(sessionKey);
    }
    this._emitChange(session);
    this._drainQueue();
    return this._serializeSession(session);
  }

  _drainQueue() {
    if (this._disposed) return;
    while (this._countRunning() < this.maxConcurrency && this.queue.length > 0) {
      const nextTaskId = this.queue.shift();
      const session = this.sessions.get(nextTaskId);
      if (!session || session.status !== 'queued') continue;
      void this._startSession(session);
    }
  }

  async _startSession(session) {
    session.status = 'running';
    session.startedAt = new Date().toISOString();
    session.endedAt = null;
    session.exitCode = null;
    session.error = null;
    this._emitChange(session);

    if (session.runner === 'external' && this.host?.agents) {
      try {
        const started = await this.host.agents.startSession({
          adapterId: session.adapterId,
          cwd: session.worktreePath
        });
        session.externalSessionId = started?.sessionId || null;
        this._emitChange(session);
        const reply = await this.host.agents.sendMessage({
          sessionId: session.externalSessionId,
          prompt: session.prompt,
          ...(session.mode ? { mode: session.mode } : {})
        });
        if (session.status === 'running') {
          const outText = reply?.outputText || reply?.lastHandoff?.summary || reply?.text || '';
          if (outText) this._appendLog(session, 'stdout', outText);
          const replyStatus = String(reply?.status || '').toLowerCase();
          if (replyStatus === 'error' || replyStatus === 'timed_out' || replyStatus === 'cancelled' || replyStatus === 'stopped') {
            const errMsg = reply?.error || `External agent session ${replyStatus}`;
            session.status = 'failed';
            session.error = errMsg;
            session.exitCode = 1;
            this._appendLog(session, 'stderr', errMsg);
          } else {
            session.status = 'completed';
            session.exitCode = 0;
          }
          session.endedAt = new Date().toISOString();
          this._emitChange(session);
        }
      } catch (err) {
        if (session.status === 'running') {
          session.status = 'failed';
          session.error = err?.message || String(err);
          session.exitCode = 1;
          session.endedAt = new Date().toISOString();
          this._appendLog(session, 'stderr', session.error);
          this._emitChange(session);
        }
      } finally {
        this._drainQueue();
      }
      return;
    }

    const args = session.cliArgs || ['-p', session.prompt];
    let child;
    try {
      child = this.spawnFn(session.cliCommand, args, {
        cwd: session.worktreePath,
        shell: false,
        windowsHide: true,
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe']
      });
    } catch (err) {
      session.status = 'failed';
      session.error = err?.message || String(err);
      session.exitCode = 1;
      session.endedAt = new Date().toISOString();
      this._appendLog(session, 'stderr', session.error);
      this._emitChange(session);
      this._drainQueue();
      return;
    }

    session.pid = child.pid || null;
    const procRec = { child, killTimer: null };
    const procKey = session.sessionKey || session.taskId;
    this._processes.set(procKey, procRec);
    this._emitChange(session);

    if (child.stdout) {
      child.stdout.on('data', (d) => this._appendLog(session, 'stdout', d));
    }
    if (child.stderr) {
      child.stderr.on('data', (d) => this._appendLog(session, 'stderr', d));
    }

    const finalize = (nextStatus, code, errMsg = null) => {
      if (procRec.killTimer) {
        clearTimeout(procRec.killTimer);
        procRec.killTimer = null;
      }
      this._processes.delete(procKey);
      session.pid = null;
      if (session.status === 'running') {
        session.status = nextStatus;
        session.exitCode = code;
        if (errMsg) session.error = errMsg;
        session.endedAt = new Date().toISOString();
        this._emitChange(session);
      }
      this._drainQueue();
    };

    child.on('error', (err) => {
      this._appendLog(session, 'stderr', err?.message || String(err));
      finalize('failed', 1, err?.message || String(err));
    });

    child.on('close', (code) => {
      if (session.status === 'paused') {
        finalize('paused', code ?? 0);
        return;
      }
      finalize(code === 0 ? 'completed' : 'failed', code ?? 1, code === 0 ? null : `Process exited with code ${code}`);
    });
  }

  async pause(taskId, role) {
    const rawKey = String(taskId || '').trim();
    const key = role !== undefined
      ? resolveSessionKey(rawKey, role)
      : (this.sessions.has(rawKey) ? rawKey : resolveSessionKey(rawKey, 'code'));
    const session = this.sessions.get(key);
    if (!session) {
      return { ok: false, errorCode: 'SESSION_NOT_FOUND', taskId: key };
    }

    const qIdx = this.queue.indexOf(key);
    if (qIdx >= 0) {
      this.queue.splice(qIdx, 1);
    }

    if (session.status === 'queued') {
      session.status = 'paused';
      session.endedAt = new Date().toISOString();
      this._emitChange(session);
      return { ok: true, session: this._serializeSession(session), worktreePreserved: true };
    }

    if (session.status !== 'running') {
      return { ok: true, session: this._serializeSession(session), worktreePreserved: true };
    }

    session.status = 'paused';
    session.endedAt = new Date().toISOString();

    if (session.runner === 'external' && session.externalSessionId && this.host?.agents) {
      try {
        await this.host.agents.stopSession(session.externalSessionId);
      } catch {}
      this._emitChange(session);
      this._drainQueue();
      return { ok: true, session: this._serializeSession(session), worktreePreserved: true };
    }

    const procRec = this._processes.get(key);
    if (procRec && procRec.child) {
      await /** @type {Promise<void>} */ (new Promise((resolve) => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          if (procRec.killTimer) {
            clearTimeout(procRec.killTimer);
            procRec.killTimer = null;
          }
          resolve();
        };
        procRec.child.once('close', done);
        killProcessTree(procRec.child, 'SIGTERM');
        procRec.killTimer = setTimeout(() => {
          killProcessTree(procRec.child, 'SIGKILL');
          done();
        }, KILL_GRACE_MS);
        if (typeof procRec.killTimer.unref === 'function') procRec.killTimer.unref();
      }));
    }

    this._emitChange(session);
    this._drainQueue();
    return { ok: true, session: this._serializeSession(session), worktreePreserved: true };
  }

  async dispose() {
    this._disposed = true;
    this.queue.length = 0;
    const activeIds = Array.from(this._processes.keys());
    await Promise.all(activeIds.map((id) => this.pause(id).catch(() => {})));
    for (const procRec of this._processes.values()) {
      if (procRec.killTimer) clearTimeout(procRec.killTimer);
      killProcessTree(procRec.child, 'SIGKILL');
    }
    this._processes.clear();
  }
}

module.exports = {
  DEFAULT_MAX_CONCURRENCY,
  HeadlessScheduler
};
