// @ts-check
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const inFlightCompiles = new Map();

function createAbortError(message = 'Swift compilation aborted') {
  const err = Object.assign(new Error(message), { code: 'ABORT_ERR' });
  err.name = 'AbortError';
  return err;
}

function safeUnlinkSync(filePath) {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {}
}

function runToolAsync(bin, args = [], options = {}) {
  const spawnFn = options.spawnFn || spawn;
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 15000;
  const signal = options.signal || null;

  if (signal?.aborted) {
    return Promise.resolve({ status: null, stdout: '', stderr: '', error: createAbortError() });
  }

  return new Promise((resolve) => {
    let settled = false;
    let child = null;
    let timer = null;
    const stdoutChunks = [];
    const stderrChunks = [];

    const finish = (res) => {
      if (settled) return;
      settled = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (signal && onAbort) {
        signal.removeEventListener('abort', onAbort);
      }
      resolve(res);
    };

    const onAbort = () => {
      if (child && !child.killed) {
        try { child.kill('SIGKILL'); } catch {}
      }
      finish({ status: null, stdout: '', stderr: '', error: createAbortError() });
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    try {
      child = spawnFn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      finish({ status: null, stdout: '', stderr: '', error: err });
      return;
    }

    timer = setTimeout(() => {
      if (child && !child.killed) {
        try { child.kill('SIGKILL'); } catch {}
      }
      finish({
        status: null,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
        error: new Error(`Tool timed out after ${timeoutMs}ms: ${bin}`)
      });
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();

    child.stdout?.on('data', (chunk) => {
      if (stdoutChunks.length < 32) stdoutChunks.push(Buffer.from(chunk));
    });
    child.stderr?.on('data', (chunk) => {
      if (stderrChunks.length < 32) stderrChunks.push(Buffer.from(chunk));
    });
    child.once('error', (err) => {
      finish({
        status: null,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
        error: err
      });
    });
    child.once('close', (code) => {
      finish({
        status: code,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
        error: null
      });
    });
  });
}

function attachCallerWait(entry, signal) {
  const waiterToken = Symbol('waiter');
  entry.waiters.add(waiterToken);

  return new Promise((resolve, reject) => {
    let done = false;
    const cleanup = () => {
      entry.waiters.delete(waiterToken);
      if (signal && onAbort) {
        signal.removeEventListener('abort', onAbort);
      }
    };
    const onAbort = () => {
      if (done) return;
      done = true;
      cleanup();
      if (entry.waiters.size === 0) {
        entry.abortAll();
      }
      reject(createAbortError());
    };
    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }
    entry.promise.then(
      (val) => {
        if (done) return;
        done = true;
        cleanup();
        resolve(val);
      },
      (err) => {
        if (done) return;
        done = true;
        cleanup();
        reject(err);
      }
    );
  });
}

function compileSwiftBinaryAsync(options = {}) {
  const swiftSrc = options.swiftSrc;
  const exePath = path.resolve(options.exePath);
  const swiftcBin = options.swiftcBin || (fs.existsSync('/usr/bin/swiftc') ? '/usr/bin/swiftc' : 'swiftc');
  const spawnFn = options.spawnFn || spawn;
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 60000;
  const signal = options.signal || null;

  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }

  const existing = inFlightCompiles.get(exePath);
  if (existing) {
    return attachCallerWait(existing, signal);
  }

  const tmpBin = `${exePath}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  let child = null;
  let timer = null;
  let settled = false;
  let rejectFn = null;

  const entry = {
    waiters: new Set(),
    promise: null,
    abortAll: () => {
      if (settled) return;
      settled = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (child && !child.killed) {
        try { child.kill('SIGKILL'); } catch {}
      }
      safeUnlinkSync(tmpBin);
      inFlightCompiles.delete(exePath);
      if (rejectFn) rejectFn(createAbortError());
    }
  };

  entry.promise = new Promise((resolve, reject) => {
    rejectFn = reject;
    const stdoutChunks = [];
    const stderrChunks = [];

    const fail = (err) => {
      if (settled) return;
      settled = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      safeUnlinkSync(tmpBin);
      inFlightCompiles.delete(exePath);
      reject(err);
    };

    try {
      child = spawnFn(swiftcBin, ['-O', swiftSrc, '-o', tmpBin], {
        stdio: ['ignore', 'pipe', 'pipe']
      });
    } catch (err) {
      fail(new Error(`Failed to spawn swiftc for ${path.basename(swiftSrc)}: ${err?.message || String(err)}`));
      return;
    }

    timer = setTimeout(() => {
      if (child && !child.killed) {
        try { child.kill('SIGKILL'); } catch {}
      }
      fail(new Error(`Failed to compile ${path.basename(swiftSrc)}: timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();

    child.stdout?.on('data', (chunk) => {
      if (stdoutChunks.length < 64) stdoutChunks.push(Buffer.from(chunk));
    });
    child.stderr?.on('data', (chunk) => {
      if (stderrChunks.length < 64) stderrChunks.push(Buffer.from(chunk));
    });

    child.once('error', (err) => {
      fail(new Error(`Failed to compile ${path.basename(swiftSrc)}: ${err?.message || String(err)}`));
    });

    child.once('close', (code, exitSignal) => {
      if (settled) return;
      if (code !== 0) {
        const stderr = Buffer.concat(stderrChunks).toString('utf8').trim();
        const stdout = Buffer.concat(stdoutChunks).toString('utf8').trim();
        const detail = stderr || stdout || (exitSignal ? `signal ${exitSignal}` : `exit code ${code}`);
        fail(new Error(`Failed to compile ${path.basename(swiftSrc)}: ${detail}`));
        return;
      }
      try {
        fs.renameSync(tmpBin, exePath);
        fs.chmodSync(exePath, 0o755);
        if (typeof options.onCompiled === 'function') {
          options.onCompiled({ exePath });
        }
        settled = true;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        inFlightCompiles.delete(exePath);
        resolve({ exePath, compiled: true });
      } catch (err) {
        fail(new Error(`Failed to finalize ${path.basename(exePath)}: ${err?.message || String(err)}`));
      }
    });
  });

  inFlightCompiles.set(exePath, entry);
  return attachCallerWait(entry, signal);
}

module.exports = {
  compileSwiftBinaryAsync,
  runToolAsync,
  _getInFlightCompileCount: () => inFlightCompiles.size
};
