// @ts-check
'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');

const DEFAULT_PROTOCOL = 'http2';
const DEFAULT_RETRIES = 15;
const DEFAULT_HEALTH_INTERVAL_MS = 15000;
const DEFAULT_STARTUP_GRACE_MS = 30000;
const DEFAULT_UNHEALTHY_THRESHOLD = 3;
const DEFAULT_RESTART_BASE_DELAY_MS = 2000;
const DEFAULT_RESTART_MAX_DELAY_MS = 30000;
const DEFAULT_KILL_GRACE_MS = 3000;
const DEFAULT_READY_TIMEOUT_MS = 3000;

function detectCloudflaredBinary(options = {}) {
  if (options.binPath && fs.existsSync(options.binPath)) {
    return { found: true, path: options.binPath };
  }
  const envPath = String((options.env || process.env).PATH || '');
  const sep = process.platform === 'win32' ? ';' : ':';
  const exe = process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared';
  for (const dir of envPath.split(sep).filter(Boolean)) {
    const cand = path.join(dir, exe);
    if ((options.existsSync || fs.existsSync)(cand)) {
      return { found: true, path: cand };
    }
  }
  const fixed = process.platform === 'darwin'
    ? ['/opt/homebrew/bin/cloudflared', '/usr/local/bin/cloudflared']
    : (process.platform === 'win32'
      ? ['C:\\Program Files (x86)\\cloudflared\\cloudflared.exe', 'C:\\Program Files\\cloudflared\\cloudflared.exe']
      : ['/usr/bin/cloudflared', '/usr/local/bin/cloudflared']);
  for (const cand of fixed) {
    if ((options.existsSync || fs.existsSync)(cand)) {
      return { found: true, path: cand };
    }
  }
  return { found: false, path: null };
}

function getCloudflaredInstallHints() {
  return {
    darwin: 'brew install cloudflared',
    win32: 'winget install --id Cloudflare.cloudflared',
    linux: 'curl -fsSL https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 -o ~/.local/bin/cloudflared && chmod +x ~/.local/bin/cloudflared',
    docsUrl: 'https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/'
  };
}

function parseQuickTunnelUrl(chunk) {
  const m = String(chunk || '').match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
  return m ? m[0] : '';
}

function parseMetricsBaseUrl(chunk) {
  const m = String(chunk || '').match(/Starting metrics server on ((?:\[[0-9a-f:]+\]|127\.0\.0\.1|localhost):\d+)/i);
  return m ? `http://${m[1]}` : '';
}

function probeCloudflaredReady(metricsBaseUrl, timeoutMs = DEFAULT_READY_TIMEOUT_MS) {
  return new Promise((resolve) => {
    if (!metricsBaseUrl) {
      resolve({ ok: false, statusCode: 0, readyConnections: 0 });
      return;
    }
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    let req;
    try {
      req = http.get(`${metricsBaseUrl}/ready`, {
        agent: false,
        timeout: timeoutMs,
        headers: { Connection: 'close' }
      }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const statusCode = Number(res.statusCode || 0);
          let readyConnections = statusCode === 200 ? 1 : 0;
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            if (typeof parsed?.readyConnections === 'number' && Number.isFinite(parsed.readyConnections)) {
              readyConnections = parsed.readyConnections;
            }
          } catch {}
          finish({
            ok: statusCode === 200 && readyConnections > 0,
            statusCode,
            readyConnections
          });
        });
        res.on('error', () => finish({ ok: false, statusCode: 0, readyConnections: 0 }));
      });
    } catch {
      finish({ ok: false, statusCode: 0, readyConnections: 0 });
      return;
    }
    req.on('timeout', () => {
      try { req.destroy(); } catch {}
      finish({ ok: false, statusCode: 0, readyConnections: 0 });
    });
    req.on('error', () => {
      finish({ ok: false, statusCode: 0, readyConnections: 0 });
    });
  });
}

function normalizeProtocol(protocol) {
  const p = String(protocol || '').trim().toLowerCase();
  if (p === 'http2' || p === 'quic' || p === 'auto') return p;
  return DEFAULT_PROTOCOL;
}

class CloudflaredManager {
  constructor(options = {}) {
    this.spawnFn = options.spawn || spawn;
    this.detectFn = options.detect || detectCloudflaredBinary;
    this.probeReadyFn = typeof options.probeReady === 'function' ? options.probeReady : probeCloudflaredReady;
    this.onStateChange = typeof options.onStateChange === 'function' ? options.onStateChange : null;
    this.protocol = normalizeProtocol(options.protocol);
    this.retries = Number.isInteger(options.retries) && options.retries > 0 ? options.retries : DEFAULT_RETRIES;
    this.healthIntervalMs = Number.isFinite(options.healthIntervalMs) && options.healthIntervalMs > 0
      ? options.healthIntervalMs
      : DEFAULT_HEALTH_INTERVAL_MS;
    this.startupGraceMs = Number.isFinite(options.startupGraceMs) && options.startupGraceMs >= 0
      ? options.startupGraceMs
      : DEFAULT_STARTUP_GRACE_MS;
    this.unhealthyThreshold = Number.isInteger(options.unhealthyThreshold) && options.unhealthyThreshold > 0
      ? options.unhealthyThreshold
      : DEFAULT_UNHEALTHY_THRESHOLD;
    this.restartBaseDelayMs = Number.isFinite(options.restartBaseDelayMs) && options.restartBaseDelayMs > 0
      ? options.restartBaseDelayMs
      : DEFAULT_RESTART_BASE_DELAY_MS;
    this.restartMaxDelayMs = Number.isFinite(options.restartMaxDelayMs) && options.restartMaxDelayMs >= this.restartBaseDelayMs
      ? options.restartMaxDelayMs
      : Math.max(DEFAULT_RESTART_MAX_DELAY_MS, this.restartBaseDelayMs);
    this.killGraceMs = Number.isFinite(options.killGraceMs) && options.killGraceMs > 0
      ? options.killGraceMs
      : DEFAULT_KILL_GRACE_MS;

    this.child = null;
    this._trackedChildren = new Set();
    this._onProcessExit = () => {
      for (const ch of this._trackedChildren) {
        if (ch.exitCode === null && ch.signalCode === null) {
          try { ch.kill('SIGKILL'); } catch {}
        }
      }
      this._trackedChildren.clear();
    };
    this._processExitHooked = false;
    this._desired = null;
    this._runSeq = 0;
    this._startedAt = 0;
    this._metricsBaseUrl = '';
    this._healthTimer = null;
    this._healthInFlight = false;
    this._consecutiveUnhealthy = 0;
    this._restartTimer = null;
    this._restartAttempts = 0;
    this._killTimer = null;

    this.state = {
      active: false,
      mode: null,
      publicUrl: '',
      pid: null,
      error: null,
      healthy: false,
      readyConnections: 0,
      protocol: this.protocol,
      restartCount: 0
    };
  }

  _notify() {
    if (!this.onStateChange) return;
    try { this.onStateChange(this.getState()); } catch {}
  }

  _clearTimers() {
    if (this._healthTimer) {
      clearInterval(this._healthTimer);
      this._healthTimer = null;
    }
    if (this._restartTimer) {
      clearTimeout(this._restartTimer);
      this._restartTimer = null;
    }
    if (this._killTimer) {
      clearTimeout(this._killTimer);
      this._killTimer = null;
    }
    this._healthInFlight = false;
  }

  _trackChild(child) {
    if (!child) return;
    this._trackedChildren.add(child);
    if (!this._processExitHooked) {
      this._processExitHooked = true;
      process.on('exit', this._onProcessExit);
    }
    const untrack = () => {
      this._trackedChildren.delete(child);
      if (this._trackedChildren.size === 0 && this._processExitHooked) {
        this._processExitHooked = false;
        process.off('exit', this._onProcessExit);
      }
    };
    child.once('exit', untrack);
    child.once('error', untrack);
  }

  _terminateChild(child) {
    if (!child) return;
    try { child.kill('SIGTERM'); } catch {}
    const timer = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) {
        try { child.kill('SIGKILL'); } catch {}
      }
    }, this.killGraceMs);
    if (typeof timer.unref === 'function') timer.unref();
    if (this._killTimer) {
      clearTimeout(this._killTimer);
    }
    this._killTimer = timer;
  }

  _startHealthWatchdog(runSeq) {
    if (this._healthTimer) {
      clearInterval(this._healthTimer);
      this._healthTimer = null;
    }
    const timer = setInterval(() => {
      void this._runHealthCheck(runSeq);
    }, this.healthIntervalMs);
    if (typeof timer.unref === 'function') timer.unref();
    this._healthTimer = timer;
  }

  async _runHealthCheck(runSeq) {
    if (this._runSeq !== runSeq || !this.child || !this._desired || this._healthInFlight) return;
    this._healthInFlight = true;
    try {
      const elapsed = Date.now() - this._startedAt;
      if (!this._metricsBaseUrl) {
        if (elapsed >= this.startupGraceMs) {
          this._handleUnhealthySample(runSeq, 0);
        }
        return;
      }
      const res = await this.probeReadyFn(this._metricsBaseUrl, DEFAULT_READY_TIMEOUT_MS);
      if (this._runSeq !== runSeq || !this.child || !this._desired) return;
      if (res && res.ok) {
        const changed =
          !this.state.healthy ||
          this.state.readyConnections !== res.readyConnections ||
          this.state.error !== null;
        this._consecutiveUnhealthy = 0;
        this._restartAttempts = 0;
        this.state.healthy = true;
        this.state.readyConnections = res.readyConnections;
        this.state.error = null;
        if (changed) this._notify();
        return;
      }
      const readyConnections = Number(res?.readyConnections || 0);
      const changed = this.state.healthy || this.state.readyConnections !== readyConnections;
      this.state.healthy = false;
      this.state.readyConnections = readyConnections;
      if (elapsed >= this.startupGraceMs) {
        this._handleUnhealthySample(runSeq, readyConnections);
      } else if (changed) {
        this._notify();
      }
    } finally {
      this._healthInFlight = false;
    }
  }

  _handleUnhealthySample(runSeq, readyConnections) {
    if (this._runSeq !== runSeq || !this.child || !this._desired) return;
    this._consecutiveUnhealthy += 1;
    this.state.healthy = false;
    this.state.readyConnections = readyConnections;
    if (this._consecutiveUnhealthy < this.unhealthyThreshold) {
      this._notify();
      return;
    }
    const staleChild = this.child;
    this.child = null;
    this._metricsBaseUrl = '';
    this._consecutiveUnhealthy = 0;
    if (this._healthTimer) {
      clearInterval(this._healthTimer);
      this._healthTimer = null;
    }
    this.state.active = false;
    this.state.pid = null;
    this.state.error = 'TUNNEL_UNHEALTHY_RESTARTING';
    this._notify();
    this._terminateChild(staleChild);
    this._scheduleRestart(runSeq);
  }

  _scheduleRestart(expectedRunSeq) {
    if (this._runSeq !== expectedRunSeq || !this._desired || this._restartTimer) return;
    this._restartAttempts += 1;
    const delay = Math.min(
      this.restartBaseDelayMs * (2 ** Math.max(0, this._restartAttempts - 1)),
      this.restartMaxDelayMs
    );
    const timer = setTimeout(() => {
      this._restartTimer = null;
      if (this._runSeq !== expectedRunSeq || !this._desired) return;
      this.state.restartCount += 1;
      void this._spawnCurrentDesired(true);
    }, delay);
    if (typeof timer.unref === 'function') timer.unref();
    this._restartTimer = timer;
  }

  _spawnCurrentDesired(isRestart = false) {
    const desired = this._desired;
    if (!desired) return { ok: false, error: 'NO_DESIRED_TUNNEL' };
    const bin = this.detectFn();
    if (!bin.found) {
      this._desired = null;
      this._clearTimers();
      this.state = {
        ...this.state,
        active: false,
        mode: desired.mode,
        publicUrl: '',
        pid: null,
        error: 'CLOUDFLARED_NOT_INSTALLED',
        healthy: false,
        readyConnections: 0
      };
      this._notify();
      return { ok: false, error: 'CLOUDFLARED_NOT_INSTALLED', installHints: getCloudflaredInstallHints() };
    }

    const protocol = normalizeProtocol(desired.options?.protocol || this.protocol);
    const args = [
      'tunnel',
      '--no-autoupdate',
      '--protocol',
      protocol,
      '--metrics',
      '127.0.0.1:0',
      '--retries',
      String(this.retries)
    ];
    if (desired.mode === 'named') {
      args.push('run', '--token', desired.token);
    } else {
      args.push('--url', `http://127.0.0.1:${desired.localPort}`);
    }

    const runSeq = ++this._runSeq;
    const child = this.spawnFn(bin.path, args, {
      stdio: ['ignore', 'pipe', 'pipe']
    });
    this._trackChild(child);
    this.child = child;
    this._startedAt = Date.now();
    this._metricsBaseUrl = '';
    this._consecutiveUnhealthy = 0;
    this.state = {
      active: true,
      mode: desired.mode,
      publicUrl: desired.mode === 'named' ? (desired.hostname || '') : '',
      pid: child.pid || null,
      error: null,
      healthy: false,
      readyConnections: 0,
      protocol,
      restartCount: isRestart ? this.state.restartCount : 0
    };

    const handleChunk = (chunk) => {
      if (this._runSeq !== runSeq || this.child !== child) return;
      const metricsUrl = parseMetricsBaseUrl(chunk);
      if (metricsUrl && metricsUrl !== this._metricsBaseUrl) {
        this._metricsBaseUrl = metricsUrl;
        void this._runHealthCheck(runSeq);
      }
      if (desired.mode === 'quick') {
        const url = parseQuickTunnelUrl(chunk);
        if (url && url !== this.state.publicUrl) {
          this.state.publicUrl = url;
          this._notify();
        }
      }
    };

    // Always drain both stdout and stderr so the OS pipe buffer never fills and deadlocks cloudflared.
    child.stderr?.on('data', handleChunk);
    child.stdout?.on('data', handleChunk);

    const handleChildGone = (err) => {
      if (this._runSeq !== runSeq || this.child !== child) return;
      this.child = null;
      this._metricsBaseUrl = '';
      if (this._healthTimer) {
        clearInterval(this._healthTimer);
        this._healthTimer = null;
      }
      this.state.active = false;
      this.state.pid = null;
      this.state.healthy = false;
      this.state.readyConnections = 0;
      if (err) {
        this.state.error = err.code || err.message || 'CLOUDFLARED_SPAWN_ERROR';
      } else if (this._desired) {
        this.state.error = 'TUNNEL_EXITED_RESTARTING';
      }
      this._notify();
      if (this._desired) {
        this._scheduleRestart(runSeq);
      }
    };

    child.once('error', handleChildGone);
    child.once('exit', () => handleChildGone(null));

    this._startHealthWatchdog(runSeq);
    if (isRestart) this._notify();
    return { ok: true, ...this.state };
  }

  getState() {
    return {
      ...this.state,
      binary: this.detectFn(),
      installHints: getCloudflaredInstallHints()
    };
  }

  async startQuickTunnel(localPort, options = {}) {
    await this.stop();
    if (options.dryRun) {
      this.state = {
        active: true,
        mode: 'quick',
        publicUrl: options.mockUrl || `https://agy-dryrun-${localPort}.trycloudflare.com`,
        pid: null,
        error: null,
        healthy: true,
        readyConnections: 1,
        protocol: normalizeProtocol(options.protocol || this.protocol),
        restartCount: 0
      };
      return { ok: true, dryRun: true, ...this.state };
    }

    this._desired = { mode: 'quick', localPort, options };
    return this._spawnCurrentDesired(false);
  }

  async startNamedTunnel(token, hostname, options = {}) {
    await this.stop();
    if (options.dryRun) {
      this.state = {
        active: true,
        mode: 'named',
        publicUrl: hostname || '',
        pid: null,
        error: null,
        healthy: true,
        readyConnections: 1,
        protocol: normalizeProtocol(options.protocol || this.protocol),
        restartCount: 0
      };
      return { ok: true, dryRun: true, ...this.state };
    }

    this._desired = { mode: 'named', token, hostname: hostname || '', options };
    return this._spawnCurrentDesired(false);
  }

  async stop() {
    this._runSeq += 1;
    this._desired = null;
    this._clearTimers();
    this._metricsBaseUrl = '';
    this._consecutiveUnhealthy = 0;
    this._restartAttempts = 0;

    if (this.child) {
      const ch = this.child;
      this.child = null;
      this._terminateChild(ch);
    }
    this.state.active = false;
    this.state.pid = null;
    this.state.publicUrl = '';
    this.state.error = null;
    this.state.healthy = false;
    this.state.readyConnections = 0;
    return true;
  }
}

module.exports = {
  detectCloudflaredBinary,
  getCloudflaredInstallHints,
  parseQuickTunnelUrl,
  parseMetricsBaseUrl,
  probeCloudflaredReady,
  CloudflaredManager
};
