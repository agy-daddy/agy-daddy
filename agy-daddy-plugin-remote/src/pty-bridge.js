// @ts-check
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { EventEmitter } = require('node:events');
const { StringDecoder } = require('node:string_decoder');
const { resolveWorkspaceOrg } = require('./session-org-store');

const workspaceOrg = resolveWorkspaceOrg(null);

const WS_MAGIC_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_WS_FRAME_BYTES = 16 * 1024 * 1024;
const RING_BUFFER_BYTES = 65536;
const DEFAULT_IDLE_TIMEOUT_MS = 600000;
const DEFAULT_MAX_SESSIONS = 8;
const WS_PING_INTERVAL_MS = 25000;
const PYTHON_PROBE_TIMEOUT_MS = 1500;
const FALLBACK_PYTHON_BINS = ['/usr/bin/python3', '/opt/homebrew/bin/python3', '/usr/local/bin/python3'];

function resolvePythonBin(preferred = 'python3') {
  const clean = typeof preferred === 'string' && preferred.trim() ? preferred.trim() : 'python3';
  if (clean !== 'python3') return clean;
  const pathDirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    const candidate = path.join(dir, 'python3');
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {}
  }
  for (const fallback of FALLBACK_PYTHON_BINS) {
    try {
      fs.accessSync(fallback, fs.constants.X_OK);
      return fallback;
    } catch {}
  }
  return clean;
}

function buildPtyEnv(cols, rows) {
  const env = { ...process.env };
  const currentPath = String(env.PATH || '');
  const extraPaths = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'];
  const parts = currentPath ? currentPath.split(path.delimiter).filter(Boolean) : [];
  for (const p of extraPaths) {
    if (!parts.includes(p)) parts.push(p);
  }
  env.PATH = parts.join(path.delimiter);
  env.TERM = 'xterm-256color';
  env.AGY_PTY_COLS = String(cols);
  env.AGY_PTY_ROWS = String(rows);
  return env;
}

const OPCODE_CONT = 0x0;
const OPCODE_TEXT = 0x1;
const OPCODE_BINARY = 0x2;
const OPCODE_CLOSE = 0x8;
const OPCODE_PING = 0x9;
const OPCODE_PONG = 0xA;

const PYTHON_PTY_SCRIPT = [
  'import os, sys, pty, fcntl, termios, struct, select, signal, json, errno',
  'cols = max(1, min(500, int(os.environ.get("AGY_PTY_COLS", "80"))))',
  'rows = max(1, min(200, int(os.environ.get("AGY_PTY_ROWS", "24"))))',
  'master, slave = pty.openpty()',
  'fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))',
  'pid = os.fork()',
  'if pid == 0:',
  '  os.close(master)',
  '  try: os.close(3)',
  '  except OSError: pass',
  '  os.setsid()',
  '  try: fcntl.ioctl(slave, termios.TIOCSCTTY, 0)',
  '  except OSError: pass',
  '  os.dup2(slave, 0)',
  '  os.dup2(slave, 1)',
  '  os.dup2(slave, 2)',
  '  if slave > 2: os.close(slave)',
  '  shell = os.environ.get("SHELL") or "/bin/sh"',
  '  if not os.path.exists(shell): shell = "/bin/sh"',
  '  os.execvpe(shell, [shell], os.environ)',
  'os.close(slave)',
  'os.set_blocking(master, False)',
  'ctrl_open = True',
  'stdin_open = True',
  'ctrl_buf = b""',
  'exit_code = 0',
  'def cleanup_child():',
  '  try: os.killpg(pid, signal.SIGHUP)',
  '  except OSError:',
  '    try: os.kill(pid, signal.SIGHUP)',
  '    except OSError: pass',
  'def on_term(signum, frame):',
  '  cleanup_child()',
  '  sys.exit(0)',
  'signal.signal(signal.SIGTERM, on_term)',
  'signal.signal(signal.SIGHUP, on_term)',
  'try:',
  '  while True:',
  '    rfds = [master] + ([0] if stdin_open else []) + ([3] if ctrl_open else [])',
  '    r, _, _ = select.select(rfds, [], [], 0.2)',
  '    if ctrl_open and 3 in r:',
  '      c = os.read(3, 4096)',
  '      if not c:',
  '        ctrl_open = False',
  '      else:',
  '        ctrl_buf += c',
  '        while b"\\n" in ctrl_buf:',
  '          line, ctrl_buf = ctrl_buf.split(b"\\n", 1)',
  '          try:',
  '            msg = json.loads(line.decode("utf-8"))',
  '            nc = max(1, min(500, int(msg.get("cols", cols))))',
  '            nr = max(1, min(200, int(msg.get("rows", rows))))',
  '            cols, rows = nc, nr',
  '            fcntl.ioctl(master, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))',
  '            try: os.killpg(pid, signal.SIGWINCH)',
  '            except OSError:',
  '              try: os.kill(pid, signal.SIGWINCH)',
  '              except OSError: pass',
  '          except Exception:',
  '            pass',
  '    if stdin_open and 0 in r:',
  '      d = os.read(0, 4096)',
  '      if not d:',
  '        stdin_open = False',
  '        break',
  '      view = memoryview(d)',
  '      while view:',
  '        try:',
  '          written = os.write(master, view)',
  '          view = view[written:]',
  '        except BlockingIOError:',
  '          select.select([], [master], [], 0.05)',
  '        except OSError:',
  '          stdin_open = False',
  '          break',
  '    if master in r:',
  '      while True:',
  '        try:',
  '          out = os.read(master, 16384)',
  '        except BlockingIOError:',
  '          break',
  '        except OSError as e:',
  '          if e.errno == errno.EIO:',
  '            out = b""',
  '            break',
  '          raise',
  '        if not out:',
  '          break',
  '        os.write(1, out)',
  '    wp, st = os.waitpid(pid, os.WNOHANG)',
  '    if wp != 0:',
  '      while True:',
  '        try:',
  '          tail = os.read(master, 16384)',
  '          if not tail: break',
  '          os.write(1, tail)',
  '        except OSError:',
  '          break',
  '      exit_code = os.waitstatus_to_exitcode(st) if hasattr(os, "waitstatus_to_exitcode") else 0',
  '      break',
  'finally:',
  '  try: os.close(master)',
  '  except OSError: pass',
  '  try:',
  '    wp, _ = os.waitpid(pid, os.WNOHANG)',
  '    if wp == 0:',
  '      cleanup_child()',
  '      os.waitpid(pid, 0)',
  '  except OSError:',
  '    pass',
  'sys.exit(exit_code)'
].join('\n');

function encodeWsFrame(opcode, payloadBuf, fin = true) {
  const payload = Buffer.isBuffer(payloadBuf) ? payloadBuf : Buffer.from(payloadBuf || '');
  const len = payload.length;
  let headerLen = 2;
  if (len >= 126 && len <= 65535) headerLen += 2;
  else if (len > 65535) headerLen += 8;

  const frame = Buffer.allocUnsafe(headerLen + len);
  frame[0] = (fin ? 0x80 : 0x00) | (opcode & 0x0f);

  if (len < 126) {
    frame[1] = len;
  } else if (len <= 65535) {
    frame[1] = 126;
    frame.writeUInt16BE(len, 2);
  } else {
    frame[1] = 127;
    frame.writeBigUInt64BE(BigInt(len), 2);
  }

  if (len > 0) {
    payload.copy(frame, headerLen);
  }
  return frame;
}

/**
 * Pure Node RFC 6455 WebSocket server-side upgrade & framing EventEmitter.
 */
function acceptWebSocket(req, socket, head = Buffer.alloc(0)) {
  const upgrade = String(req?.headers?.upgrade || '').toLowerCase();
  const key = String(req?.headers?.['sec-websocket-key'] || '').trim();
  if (upgrade !== 'websocket' || !key) {
    socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    socket.destroy();
    throw new Error('INVALID_WEBSOCKET_UPGRADE');
  }

  const accept = crypto
    .createHash('sha1')
    .update(key + WS_MAGIC_GUID, 'utf8')
    .digest('base64');

  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n` +
    '\r\n'
  );

  if (typeof socket.setNoDelay === 'function') {
    socket.setNoDelay(true);
  }
  if (typeof socket.setKeepAlive === 'function') {
    socket.setKeepAlive(true, 15000);
  }

  /** @type {any} */
  const emitter = new EventEmitter();
  emitter.readyState = 'OPEN';

  let buffer = head && head.length > 0 ? Buffer.from(head) : Buffer.alloc(0);
  let closeSent = false;
  let closedEmitted = false;
  let fragOpcode = null;
  let fragChunks = [];
  let fragTotalBytes = 0;

  function emitClose(code = 1005, reason = '') {
    if (closedEmitted) return;
    closedEmitted = true;
    emitter.readyState = 'CLOSED';
    emitter.emit('close', code, reason);
  }

  function writeRaw(buf) {
    if (emitter.readyState !== 'OPEN' || socket.destroyed) return false;
    try {
      socket.write(buf);
      return true;
    } catch (err) {
      emitter.emit('error', err);
      return false;
    }
  }

  function sendCloseFrame(code = 1000, reason = '') {
    if (closeSent || socket.destroyed) return;
    closeSent = true;
    const reasonBuf = reason ? Buffer.from(String(reason), 'utf8').subarray(0, 123) : Buffer.alloc(0);
    const payload = Buffer.allocUnsafe(2 + reasonBuf.length);
    payload.writeUInt16BE(code, 0);
    if (reasonBuf.length > 0) reasonBuf.copy(payload, 2);
    try {
      socket.write(encodeWsFrame(OPCODE_CLOSE, payload));
    } catch {
      // Ignore write error during close
    }
  }

  emitter.sendText = function sendText(str) {
    return writeRaw(encodeWsFrame(OPCODE_TEXT, Buffer.from(String(str ?? ''), 'utf8')));
  };

  emitter.sendBinary = function sendBinary(buf) {
    const data = Buffer.isBuffer(buf) ? buf : Buffer.from(buf || '');
    return writeRaw(encodeWsFrame(OPCODE_BINARY, data));
  };

  emitter.sendPing = function sendPing(payload = Buffer.alloc(0)) {
    const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload));
    return writeRaw(encodeWsFrame(OPCODE_PING, data.subarray(0, 125)));
  };

  emitter.sendPong = function sendPong(payload = Buffer.alloc(0)) {
    const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload));
    return writeRaw(encodeWsFrame(OPCODE_PONG, data.subarray(0, 125)));
  };

  emitter.close = function close(code = 1000, reason = '') {
    if (emitter.readyState === 'CLOSED') return;
    emitter.readyState = 'CLOSING';
    sendCloseFrame(code, reason);
    try {
      socket.end();
    } catch {
      // Ignore end error
    }
    setImmediate(() => {
      if (!socket.destroyed) socket.destroy();
      emitClose(code, reason);
    });
  };

  function failProtocol(code = 1002, reason = 'Protocol error') {
    if (emitter.readyState === 'CLOSED') return;
    emitter.readyState = 'CLOSING';
    sendCloseFrame(code, reason);
    socket.destroy();
    emitClose(code, reason);
  }

  function processBuffer() {
    while (buffer.length >= 2 && emitter.readyState === 'OPEN') {
      const b0 = buffer[0];
      const b1 = buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const rsv = b0 & 0x70;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (rsv !== 0) {
        failProtocol(1002, 'Unsupported RSV bits');
        return;
      }

      if (!masked) {
        failProtocol(1002, 'Client frames must be masked');
        return;
      }

      if (payloadLen === 126) {
        if (buffer.length < offset + 2) return;
        payloadLen = buffer.readUInt16BE(offset);
        offset += 2;
      } else if (payloadLen === 127) {
        if (buffer.length < offset + 8) return;
        const bigLen = buffer.readBigUInt64BE(offset);
        if (bigLen > BigInt(MAX_WS_FRAME_BYTES)) {
          failProtocol(1009, 'Frame too large');
          return;
        }
        payloadLen = Number(bigLen);
        offset += 8;
      }

      if (payloadLen > MAX_WS_FRAME_BYTES) {
        failProtocol(1009, 'Frame too large');
        return;
      }

      const maskLen = 4;
      const totalFrameBytes = offset + maskLen + payloadLen;
      if (buffer.length < totalFrameBytes) return;

      const maskKey = buffer.subarray(offset, offset + 4);
      offset += 4;

      const payload = Buffer.allocUnsafe(payloadLen);
      for (let i = 0; i < payloadLen; i++) {
        payload[i] = buffer[offset + i] ^ maskKey[i & 3];
      }

      buffer = buffer.subarray(totalFrameBytes);

      // Control frames (Close/Ping/Pong) must not be fragmented and may interleave.
      if (opcode >= 0x8) {
        if (!fin || payloadLen > 125) {
          failProtocol(1002, 'Invalid control frame');
          return;
        }
        if (opcode === OPCODE_PING) {
          emitter.sendPong(payload);
          emitter.emit('ping', payload);
        } else if (opcode === OPCODE_PONG) {
          emitter.emit('pong', payload);
        } else if (opcode === OPCODE_CLOSE) {
          let closeCode = 1005;
          let closeReason = '';
          if (payload.length >= 2) {
            closeCode = payload.readUInt16BE(0);
            closeReason = payload.subarray(2).toString('utf8');
          }
          emitter.readyState = 'CLOSING';
          if (!closeSent) {
            sendCloseFrame(closeCode === 1005 ? 1000 : closeCode, closeReason);
          }
          socket.end();
          emitClose(closeCode, closeReason);
          return;
        } else {
          failProtocol(1002, 'Unknown control opcode');
          return;
        }
        continue;
      }

      if (opcode === OPCODE_CONT) {
        if (fragOpcode === null) {
          failProtocol(1002, 'Unexpected continuation frame');
          return;
        }
        fragTotalBytes += payload.length;
        if (fragTotalBytes > MAX_WS_FRAME_BYTES) {
          failProtocol(1009, 'Message too large');
          return;
        }
        fragChunks.push(payload);
        if (fin) {
          const fullPayload = Buffer.concat(fragChunks, fragTotalBytes);
          const msgOpcode = fragOpcode;
          fragOpcode = null;
          fragChunks = [];
          fragTotalBytes = 0;
          if (msgOpcode === OPCODE_TEXT) {
            emitter.emit('message', fullPayload.toString('utf8'), { isBinary: false });
          } else {
            emitter.emit('message', fullPayload, { isBinary: true });
          }
        }
        continue;
      }

      if (opcode === OPCODE_TEXT || opcode === OPCODE_BINARY) {
        if (fragOpcode !== null) {
          failProtocol(1002, 'Expected continuation frame');
          return;
        }
        if (!fin) {
          fragOpcode = opcode;
          fragChunks = [payload];
          fragTotalBytes = payload.length;
        } else if (opcode === OPCODE_TEXT) {
          emitter.emit('message', payload.toString('utf8'), { isBinary: false });
        } else {
          emitter.emit('message', payload, { isBinary: true });
        }
        continue;
      }

      failProtocol(1002, 'Unsupported opcode');
      return;
    }
  }

  socket.on('data', (chunk) => {
    buffer = buffer.length > 0 ? Buffer.concat([buffer, chunk]) : chunk;
    processBuffer();
  });

  socket.on('error', (err) => {
    if (emitter.readyState === 'CLOSED' || emitter.listenerCount('error') === 0) {
      return;
    }
    emitter.emit('error', err);
  });

  socket.on('close', () => {
    emitClose(1006, '');
  });

  // Process any initial bytes carried in `head` asynchronously after listeners attach.
  if (buffer.length > 0) {
    setImmediate(processBuffer);
  }

  return emitter;
}

class RingBuffer64K {
  constructor(capacity = RING_BUFFER_BYTES) {
    this.capacity = capacity;
    this.buf = Buffer.allocUnsafe(capacity);
    this.writePos = 0;
    this.size = 0;
  }

  push(chunk) {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    if (data.length === 0) return;

    if (data.length >= this.capacity) {
      data.copy(this.buf, 0, data.length - this.capacity, data.length);
      this.writePos = 0;
      this.size = this.capacity;
      return;
    }

    const firstPart = Math.min(data.length, this.capacity - this.writePos);
    data.copy(this.buf, this.writePos, 0, firstPart);
    if (firstPart < data.length) {
      data.copy(this.buf, 0, firstPart, data.length);
    }
    this.writePos = (this.writePos + data.length) % this.capacity;
    this.size = Math.min(this.capacity, this.size + data.length);
  }

  snapshot() {
    if (this.size === 0) return Buffer.alloc(0);
    if (this.size < this.capacity) {
      return Buffer.from(this.buf.subarray(0, this.size));
    }
    return Buffer.concat([
      this.buf.subarray(this.writePos, this.capacity),
      this.buf.subarray(0, this.writePos)
    ]);
  }
}

class PtySession extends EventEmitter {
  /** @param {Record<string, any>} [opts] */
  constructor({ sessionId, cwd, realCwd = null, worktreeId = null, cols = 80, rows = 24, pythonBin = 'python3', spawnFn = spawn } = {}) {
    super();
    this.sessionId = sessionId || crypto.randomUUID();
    this.cwd = cwd;
    this.realCwd = realCwd || cwd;
    this.worktreeId = worktreeId || null;
    this.cols = clampDim(cols, 80, 1, 500);
    this.rows = clampDim(rows, 24, 1, 200);
    this.createdAt = Date.now();
    this.lastActivityAt = this.createdAt;
    this.clients = new Set();
    this.ring = new RingBuffer64K(RING_BUFFER_BYTES);
    this.decoder = new StringDecoder('utf8');
    this.alive = true;
    this.disposed = false;
    this.exitCode = null;
    this.signal = null;
    this.endedAt = null;
    this._killTimer = null;

    const effectivePythonBin = spawnFn === spawn ? resolvePythonBin(pythonBin) : pythonBin;
    this.child = spawnFn(effectivePythonBin, ['-u', '-c', PYTHON_PTY_SCRIPT], {
      cwd: this.cwd,
      env: buildPtyEnv(this.cols, this.rows),
      stdio: ['pipe', 'pipe', 'pipe', 'pipe']
    });

    this.child.stdout.on('data', (chunk) => {
      this.lastActivityAt = Date.now();
      this.ring.push(chunk);
      const text = this.decoder.write(chunk);
      if (text) {
        for (const ws of this.clients) {
          ws.sendText(text);
        }
      }
      this.emit('data', chunk);
    });

    this.child.stderr.on('data', (chunk) => {
      this.lastActivityAt = Date.now();
      this.ring.push(chunk);
      const text = this.decoder.write(chunk);
      if (text) {
        for (const ws of this.clients) {
          ws.sendText(text);
        }
      }
      this.emit('data', chunk);
    });

    this.child.on('error', (err) => {
      this.alive = false;
      this.endedAt = this.endedAt || Date.now();
      const errMsg = `\r\n[PTY spawn failed: ${/** @type {any} */ (err)?.code || err?.message || 'UNKNOWN_ERROR'}]\r\n`;
      this.ring.push(Buffer.from(errMsg, 'utf8'));
      for (const ws of Array.from(this.clients)) {
        ws.sendText(errMsg);
        ws.close(1011, 'PTY spawn failed');
      }
      this.clients.clear();
      if (this.listenerCount('error') > 0) {
        this.emit('error', err);
      }
    });

    this.child.on('exit', (code, signal) => {
      this.alive = false;
      this.exitCode = code ?? null;
      this.signal = signal ?? null;
      this.endedAt = Date.now();
      if (this._killTimer) {
        clearTimeout(this._killTimer);
        this._killTimer = null;
      }
      const tail = this.decoder.end();
      if (tail) {
        for (const ws of this.clients) {
          ws.sendText(tail);
        }
      }
      for (const ws of Array.from(this.clients)) {
        ws.close(1000, 'PTY exited');
      }
      this.clients.clear();
      this.emit('exit', code, signal);
    });
  }

  write(data) {
    if (!this.alive || this.disposed || !this.child?.stdin || this.child.stdin.destroyed) {
      return false;
    }
    this.lastActivityAt = Date.now();
    try {
      this.child.stdin.write(data);
      return true;
    } catch {
      return false;
    }
  }

  resize(cols, rows) {
    const nextCols = clampDim(cols, this.cols, 1, 500);
    const nextRows = clampDim(rows, this.rows, 1, 200);
    this.cols = nextCols;
    this.rows = nextRows;
    this.lastActivityAt = Date.now();
    const ctrlPipe = /** @type {any} */ (this.child?.stdio?.[3]);
    if (!this.alive || this.disposed || !ctrlPipe || ctrlPipe.destroyed) {
      return false;
    }
    try {
      ctrlPipe.write(`${JSON.stringify({ cols: nextCols, rows: nextRows })}\n`);
      return true;
    } catch {
      return false;
    }
  }

  getReplayBuffer() {
    return this.ring.snapshot();
  }

  attachClient(ws) {
    this.clients.add(ws);
    this.lastActivityAt = Date.now();

    const replay = this.getReplayBuffer();
    if (replay.length > 0) {
      ws.sendText(replay.toString('utf8'));
    }

    const onMessage = (data, meta) => {
      this.lastActivityAt = Date.now();
      if (!meta?.isBinary && typeof data === 'string' && data.startsWith('{')) {
        try {
          const parsed = JSON.parse(data);
          if (parsed && parsed.type === 'resize') {
            this.resize(parsed.cols, parsed.rows);
            return;
          }
          if (parsed && parsed.type === 'input' && typeof parsed.data === 'string') {
            this.write(parsed.data);
            return;
          }
        } catch {
          // Not JSON control frame; treat as literal TTY input.
        }
      }
      this.write(data);
    };

    const pingTimer = setInterval(() => {
      if (ws.readyState === 'OPEN') {
        ws.sendPing();
      }
    }, WS_PING_INTERVAL_MS);
    if (typeof pingTimer.unref === 'function') {
      pingTimer.unref();
    }

    const onClose = () => {
      clearInterval(pingTimer);
      this.clients.delete(ws);
      this.lastActivityAt = Date.now();
      ws.removeListener('message', onMessage);
      ws.removeListener('close', onClose);
      ws.removeListener('error', onError);
      this.emit('clientDetach', ws);
    };

    const onError = () => {
      onClose();
    };

    ws.on('message', onMessage);
    ws.on('close', onClose);
    ws.on('error', onError);
    this.emit('clientAttach', ws);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.alive = false;

    for (const ws of Array.from(this.clients)) {
      ws.close(1000, 'Session closed');
    }
    this.clients.clear();

    try { this.child?.stdin?.end(); } catch {}
    try { /** @type {any} */ (this.child?.stdio?.[3])?.end(); } catch {}

    if (this.child && this.child.exitCode === null && !this.child.killed) {
      try {
        this.child.kill('SIGTERM');
      } catch {}
      this._killTimer = setTimeout(() => {
        this._killTimer = null;
        if (this.child && this.child.exitCode === null) {
          try { this.child.kill('SIGKILL'); } catch {}
        }
      }, 400);
      if (typeof this._killTimer.unref === 'function') {
        this._killTimer.unref();
      }
    }
  }
}

function clampDim(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function isInsideDir(targetPath, baseDir) {
  return workspaceOrg.isSameOrInside(targetPath, baseDir);
}

function resolveAllowedRoots(allowedRoots) {
  const raw = typeof allowedRoots === 'function' ? allowedRoots() : allowedRoots;
  if (!Array.isArray(raw)) return [];
  const realRoots = [];
  for (const r of raw) {
    if (typeof r !== 'string' || !r || r.includes('\0')) continue;
    try {
      realRoots.push(workspaceOrg.resolveRealPath(r));
    } catch {
      // Ignore non-existent roots
    }
  }
  return realRoots;
}

/**
 * Manages isolated PTY sessions backed by python3 pty.openpty and RFC 6455 WebSocket.
 */
/** @param {Record<string, any>} [opts] */
function createPtyManager({
  allowedRoots = [],
  defaultCwd = '',
  idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
  maxSessions = DEFAULT_MAX_SESSIONS,
  pythonBin = 'python3',
  spawnFn = spawn,
  onTaskEvent = null,
  worktreeDiscovery = null
} = {}) {
  const RECENT_CLOSED_LIMIT = 12;
  const DATA_EVENT_THROTTLE_MS = 1000;
  const sessions = new Map();
  const idleTimers = new Map();
  const recentClosedSessions = [];
  const dataThrottleTimers = new Map();
  const lastDataEventAt = new Map();
  let disposed = false;
  let cachedRuntime = null;
  let runtimeProbePromise = null;

  async function checkRuntime() {
    if (cachedRuntime) return cachedRuntime;
    if (runtimeProbePromise) return runtimeProbePromise;
    runtimeProbePromise = (async () => {
      if (process.platform === 'win32') {
        cachedRuntime = { available: false, reason: 'UNSUPPORTED_PLATFORM' };
        return cachedRuntime;
      }
      const bin = resolvePythonBin(pythonBin);
      cachedRuntime = await new Promise((resolve) => {
        execFile(bin, ['-c', 'import pty'], { timeout: PYTHON_PROBE_TIMEOUT_MS }, (err) => {
          if (err) {
            resolve({ available: false, reason: 'PYTHON_PTY_MISSING' });
          } else {
            resolve({ available: true, reason: null });
          }
        });
      });
      return cachedRuntime;
    })();
    return runtimeProbePromise;
  }

  const effectiveIdleMs = Number.isFinite(Number(idleTimeoutMs)) && Number(idleTimeoutMs) > 0
    ? Math.floor(Number(idleTimeoutMs))
    : DEFAULT_IDLE_TIMEOUT_MS;
  const effectiveMax = Number.isFinite(Number(maxSessions)) && Number(maxSessions) >= 1
    ? Math.floor(Number(maxSessions))
    : DEFAULT_MAX_SESSIONS;

  function validateCwd(rawCwd) {
    const roots = resolveAllowedRoots(allowedRoots);
    if (roots.length === 0) {
      return { ok: false, statusCode: 403, error: 'PATH_OUTSIDE_WORKSPACE' };
    }
    const rawCandidate = (typeof rawCwd === 'string' && rawCwd.trim())
      ? rawCwd.trim()
      : (typeof defaultCwd === 'string' && defaultCwd.trim() ? defaultCwd.trim() : roots[0]);
    const candidate = workspaceOrg.normalizeLocalPath(rawCandidate) || rawCandidate;

    if (typeof candidate !== 'string' || !candidate || candidate.includes('\0')) {
      return { ok: false, statusCode: 400, error: 'INVALID_CWD' };
    }

    let realCwd;
    try {
      realCwd = workspaceOrg.resolveRealPath(candidate);
    } catch {
      return { ok: false, statusCode: 403, error: 'PATH_OUTSIDE_WORKSPACE' };
    }

    if (!roots.some((r) => isInsideDir(realCwd, r))) {
      return { ok: false, statusCode: 403, error: 'PATH_OUTSIDE_WORKSPACE' };
    }

    let stat;
    try {
      stat = fs.statSync(realCwd);
    } catch {
      return { ok: false, statusCode: 403, error: 'PATH_OUTSIDE_WORKSPACE' };
    }
    if (!stat.isDirectory()) {
      return { ok: false, statusCode: 400, error: 'CWD_NOT_DIRECTORY' };
    }

    return { ok: true, realCwd };
  }

  function clearIdleTimer(sessionId) {
    const timer = idleTimers.get(sessionId);
    if (timer) {
      clearTimeout(timer);
      idleTimers.delete(sessionId);
    }
  }

  function armIdleTimer(session) {
    clearIdleTimer(session.sessionId);
    if (disposed || session.clients.size > 0 || !session.alive) return;
    const timer = setTimeout(() => {
      idleTimers.delete(session.sessionId);
      if (session.clients.size === 0) {
        closeSession(session.sessionId);
      }
    }, effectiveIdleMs);
    if (typeof timer.unref === 'function') timer.unref();
    idleTimers.set(session.sessionId, timer);
  }

  function clearDataThrottle(sessionId) {
    const timer = dataThrottleTimers.get(sessionId);
    if (timer) {
      clearTimeout(timer);
      dataThrottleTimers.delete(sessionId);
    }
    lastDataEventAt.delete(sessionId);
  }

  function emitTaskEvent(sessionId, status) {
    if (typeof onTaskEvent !== 'function') return;
    try {
      onTaskEvent({ taskId: `pty:${sessionId}`, status });
    } catch {}
  }

  function scheduleDataTaskEvent(session) {
    if (disposed || typeof onTaskEvent !== 'function' || !session?.alive) return;
    const sid = session.sessionId;
    const now = Date.now();
    const last = lastDataEventAt.get(sid) || 0;
    const elapsed = now - last;
    if (elapsed >= DATA_EVENT_THROTTLE_MS) {
      lastDataEventAt.set(sid, now);
      emitTaskEvent(sid, 'running');
      return;
    }
    if (dataThrottleTimers.has(sid)) return;
    const timer = setTimeout(() => {
      dataThrottleTimers.delete(sid);
      if (disposed || !sessions.has(sid)) return;
      lastDataEventAt.set(sid, Date.now());
      emitTaskEvent(sid, 'running');
    }, Math.max(10, DATA_EVENT_THROTTLE_MS - elapsed));
    if (typeof timer.unref === 'function') timer.unref();
    dataThrottleTimers.set(sid, timer);
  }

  function recordClosedSession(session, statusOverride = null) {
    if (!session || session._recordedClosed) return;
    session._recordedClosed = true;
    clearDataThrottle(session.sessionId);
    const endedAt = session.endedAt || Date.now();
    const exitCode = session.exitCode ?? null;
    const signal = session.signal ?? null;
    const status = statusOverride || (signal ? 'stopped' : (exitCode !== null && exitCode !== 0 ? 'failed' : 'completed'));
    const entry = {
      id: session.sessionId,
      sessionId: session.sessionId,
      cwd: session.cwd,
      createdAt: session.createdAt,
      endedAt,
      exitCode,
      signal,
      alive: false,
      status,
      logBuffer: session.getReplayBuffer()
    };
    const existingIdx = recentClosedSessions.findIndex((item) => item.id === entry.id);
    if (existingIdx !== -1) recentClosedSessions.splice(existingIdx, 1);
    recentClosedSessions.push(entry);
    while (recentClosedSessions.length > RECENT_CLOSED_LIMIT) {
      recentClosedSessions.shift();
    }
  }

  function resolveCwdWorktreeInfo(realCwd) {
    const knownWts = worktreeDiscovery ? worktreeDiscovery.getAllKnownWorktrees() : [];
    const matched = knownWts.length > 0
      ? workspaceOrg.matchWorktreeByLongestPrefix(realCwd, knownWts)
      : null;
    return {
      realCwd,
      worktreeId: matched ? matched.worktreeId : workspaceOrg.makeWorktreeId(realCwd)
    };
  }

  function listSessions(opts = {}) {
    const all = Array.from(sessions.values()).map((s) => ({
      sessionId: s.sessionId,
      cwd: s.cwd,
      realCwd: s.realCwd,
      worktreeId: s.worktreeId,
      cols: s.cols,
      rows: s.rows,
      clients: s.clients.size,
      createdAt: s.createdAt,
      lastActivityAt: s.lastActivityAt,
      alive: s.alive
    }));
    const rawCwd = typeof opts?.cwd === 'string' && opts.cwd.trim() ? opts.cwd.trim() : '';
    if (!rawCwd) return all;
    const targetCanon = workspaceOrg.canonicalizePath(rawCwd) || workspaceOrg.normalizeLocalPath(rawCwd);
    if (!targetCanon) return [];
    const targetKey = workspaceOrg.canonicalKey(targetCanon);
    const knownWts = worktreeDiscovery ? [...worktreeDiscovery.getAllKnownWorktrees()] : [];
    if (!knownWts.some((w) => w.canonicalKey === targetKey || workspaceOrg.canonicalKey(w.path) === targetKey)) {
      knownWts.push({
        path: targetCanon,
        canonicalKey: targetKey,
        worktreeId: workspaceOrg.makeWorktreeId(targetCanon)
      });
    }
    const targetMatch = workspaceOrg.matchWorktreeByLongestPrefix(targetCanon, knownWts);
    const targetWtId = targetMatch?.worktreeId || workspaceOrg.makeWorktreeId(targetCanon);
    return all.filter((dto) => {
      const sessPath = dto.realCwd || dto.cwd || '';
      const matched = workspaceOrg.matchWorktreeByLongestPrefix(sessPath, knownWts);
      if (matched) return matched.worktreeId === targetWtId;
      return workspaceOrg.isSameOrInside(sessPath, targetCanon);
    });
  }

  function listTaskRecords() {
    const active = Array.from(sessions.values()).map((s) => ({
      id: s.sessionId,
      sessionId: s.sessionId,
      cwd: s.cwd,
      realCwd: s.realCwd,
      worktreeId: s.worktreeId,
      createdAt: s.createdAt,
      endedAt: null,
      exitCode: null,
      signal: null,
      alive: true,
      status: 'running',
      logBuffer: s.getReplayBuffer()
    }));
    const closed = recentClosedSessions.slice().reverse().map((r) => ({ ...r }));
    return [...active, ...closed];
  }

  function getTaskRecord(ptyId) {
    const cleanId = String(ptyId || '').trim();
    if (!cleanId) return null;
    const active = sessions.get(cleanId);
    if (active) {
      return {
        id: active.sessionId,
        sessionId: active.sessionId,
        cwd: active.cwd,
        realCwd: active.realCwd,
        worktreeId: active.worktreeId,
        createdAt: active.createdAt,
        endedAt: null,
        exitCode: null,
        signal: null,
        alive: true,
        status: 'running',
        logBuffer: active.getReplayBuffer()
      };
    }
    const closed = recentClosedSessions.find((r) => r.id === cleanId || r.sessionId === cleanId);
    return closed ? { ...closed } : null;
  }

  /** @param {Record<string, any>} [opts] */
  function getOrCreateSession({ sessionId, cwd, cols = 80, rows = 24 } = {}) {
    if (disposed) {
      return { ok: false, statusCode: 503, error: 'PTY_MANAGER_DISPOSED' };
    }

    const cleanId = typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : '';
    if (cleanId && sessions.has(cleanId)) {
      const existing = sessions.get(cleanId);
      if (existing.alive && !existing.disposed) {
        if (typeof cwd === 'string' && cwd.trim()) {
          const cwdCheck = validateCwd(cwd);
          if (!cwdCheck.ok) return cwdCheck;
          const targetInfo = resolveCwdWorktreeInfo(cwdCheck.realCwd);
          if (workspaceOrg.canonicalKey(existing.realCwd) !== workspaceOrg.canonicalKey(cwdCheck.realCwd)
            || existing.worktreeId !== targetInfo.worktreeId) {
            return {
              ok: false,
              statusCode: 409,
              error: 'PTY_CWD_MISMATCH',
              expectedCwd: existing.realCwd,
              requestedCwd: cwdCheck.realCwd
            };
          }
        }
        if (cols !== undefined && rows !== undefined) {
          existing.resize(cols, rows);
        }
        return { ok: true, session: existing, created: false };
      }
      sessions.delete(cleanId);
      clearIdleTimer(cleanId);
    }

    if (sessions.size >= effectiveMax) {
      return { ok: false, statusCode: 429, error: 'MAX_SESSIONS_REACHED' };
    }

    const cwdCheck = validateCwd(cwd);
    if (!cwdCheck.ok) return cwdCheck;
    const wtInfo = resolveCwdWorktreeInfo(cwdCheck.realCwd);

    const session = new PtySession({
      sessionId: cleanId || crypto.randomUUID(),
      cwd: cwdCheck.realCwd,
      realCwd: wtInfo.realCwd,
      worktreeId: wtInfo.worktreeId,
      cols,
      rows,
      pythonBin,
      spawnFn
    });

    sessions.set(session.sessionId, session);
    session.on('clientAttach', () => clearIdleTimer(session.sessionId));
    session.on('clientDetach', () => armIdleTimer(session));
    session.on('data', () => scheduleDataTaskEvent(session));
    session.on('error', () => {
      clearIdleTimer(session.sessionId);
      sessions.delete(session.sessionId);
      recordClosedSession(session, 'failed');
      emitTaskEvent(session.sessionId, 'failed');
    });
    session.on('exit', () => {
      clearIdleTimer(session.sessionId);
      sessions.delete(session.sessionId);
      recordClosedSession(session);
      const finalStatus = session.signal ? 'stopped' : (session.exitCode !== null && session.exitCode !== 0 ? 'failed' : 'completed');
      emitTaskEvent(session.sessionId, finalStatus);
    });
    armIdleTimer(session);
    emitTaskEvent(session.sessionId, 'running');

    return { ok: true, session, created: true };
  }

  function closeSession(id) {
    const session = sessions.get(id);
    clearIdleTimer(id);
    if (!session) {
      return { ok: true, closed: false };
    }
    sessions.delete(id);
    session.dispose();
    recordClosedSession(session, 'stopped');
    emitTaskEvent(id, 'stopped');
    return { ok: true, closed: true };
  }

  function handleUpgrade(req, socket, head, opts = {}) {
    if (disposed) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return { ok: false, statusCode: 503, error: 'PTY_MANAGER_DISPOSED' };
    }

    let urlObj;
    try {
      urlObj = new URL(req.url || '/', 'http://127.0.0.1');
    } catch {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return { ok: false, statusCode: 400, error: 'INVALID_URL' };
    }

    const sessionId = opts.sessionId ?? urlObj.searchParams.get('sessionId') ?? undefined;
    const cwd = opts.cwd ?? urlObj.searchParams.get('cwd') ?? undefined;
    const cols = opts.cols ?? (urlObj.searchParams.get('cols') || 80);
    const rows = opts.rows ?? (urlObj.searchParams.get('rows') || 24);

    const res = getOrCreateSession({ sessionId, cwd, cols, rows });
    if (!res.ok) {
      const statusText = res.statusCode === 403
        ? 'Forbidden'
        : (res.statusCode === 409
          ? 'Conflict'
          : (res.statusCode === 429 ? 'Too Many Requests' : 'Bad Request'));
      socket.write(`HTTP/1.1 ${res.statusCode} ${statusText}\r\nConnection: close\r\n\r\n`);
      socket.destroy();
      return res;
    }

    let ws;
    try {
      ws = acceptWebSocket(req, socket, head);
    } catch {
      return { ok: false, statusCode: 400, error: 'INVALID_WEBSOCKET_UPGRADE' };
    }
    res.session.attachClient(ws);
    return { ok: true, session: res.session, ws, created: res.created };
  }

  function disposeAll() {
    disposed = true;
    for (const timer of idleTimers.values()) {
      clearTimeout(timer);
    }
    idleTimers.clear();
    for (const timer of dataThrottleTimers.values()) {
      clearTimeout(timer);
    }
    dataThrottleTimers.clear();
    lastDataEventAt.clear();
    for (const session of Array.from(sessions.values())) {
      session.dispose();
      recordClosedSession(session, 'stopped');
    }
    sessions.clear();
  }

  return {
    checkRuntime,
    listSessions,
    listTaskRecords,
    getTaskRecord,
    getOrCreateSession,
    closeSession,
    handleUpgrade,
    disposeAll
  };
}

module.exports = {
  RING_BUFFER_BYTES,
  acceptWebSocket,
  PtySession,
  createPtyManager
};
