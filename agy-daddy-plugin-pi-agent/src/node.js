'use strict';

function splitCliArgs(raw) {
  const input = String(raw || '').trim();
  if (!input) return [];
  const args = [];
  let current = '';
  let quote = null;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else if (ch === '\\' && quote === '"' && i + 1 < input.length) {
        current += input[i + 1];
        i += 1;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current) {
        args.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current) args.push(current);
  return args;
}

function extractTextFromPiJsonEvent(evt) {
  if (!evt || typeof evt !== 'object') return '';
  if (evt.type === 'message_update') {
    const ae = evt.assistantMessageEvent || evt.event || {};
    if ((ae.type === 'text_delta' || ae.type === 'text') && typeof ae.delta === 'string') {
      return ae.delta;
    }
    if (typeof evt.delta === 'string') return evt.delta;
    if (typeof evt.text === 'string') return evt.text;
  }
  if (evt.type === 'text_delta' && typeof evt.delta === 'string') {
    return evt.delta;
  }
  if (evt.type === 'assistant_delta' && typeof evt.text === 'string') {
    return evt.text;
  }
  if (typeof evt.delta === 'string') {
    return evt.delta;
  }
  return '';
}

function extractFinalMessageText(evt) {
  if (!evt || typeof evt !== 'object') return '';
  if (evt.type === 'message_end' && evt.message?.role === 'assistant') {
    const content = evt.message.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      return content
        .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
        .map((part) => part.text)
        .join('');
    }
  }
  if (evt.type === 'result' && typeof evt.result === 'string') {
    return evt.result;
  }
  return '';
}

function buildPiArgs(input = {}, config = {}) {
  const prompt = String(input.fullPrompt || input.prompt || '').trim();
  const args = ['-p', '--mode', 'json'];
  const model = typeof config.model === 'string' ? config.model.trim() : '';
  if (model) {
    args.push('--model', model);
  }
  const extra = splitCliArgs(config.extraArgs);
  if (extra.length > 0) {
    args.push(...extra);
  }
  args.push(prompt);
  return args;
}

function activate(host) {
  const activeProcesses = new Map();

  const handle = host.agents.registerAdapter({
    id: 'pi',
    displayName: {
      'zh-CN': 'Pi Coding Agent',
      en: 'Pi Coding Agent'
    },
    description: {
      'zh-CN': '调用本机 pi coding agent CLI（需预先安装 pi 并配置环境变量）',
      en: 'Invoke local pi coding agent CLI (requires pre-installed pi CLI and environment credentials)'
    },
    capabilities: {
      streaming: true,
      cancel: true,
      contextHandoff: true
    },
    defaultTimeoutMs: 120000,

    async sendMessage(ctx, input) {
      const cfg = ctx.config || {};
      const binPath = typeof cfg.binPath === 'string' && cfg.binPath.trim() ? cfg.binPath.trim() : 'pi';
      const args = buildPiArgs(input, cfg);

      let stdoutBuf = '';
      let emittedText = '';
      let fallbackFinalText = '';
      let stderrText = '';
      let spawnError = null;

      const emitText = (chunk) => {
        if (!chunk) return;
        emittedText += chunk;
        ctx.emit({ type: 'text', text: chunk });
      };

      const processLine = (line) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        try {
          const parsed = JSON.parse(trimmed);
          const delta = extractTextFromPiJsonEvent(parsed);
          if (delta) {
            emitText(delta);
            return;
          }
          const finalMsg = extractFinalMessageText(parsed);
          if (finalMsg) {
            fallbackFinalText = finalMsg;
            return;
          }
          if (parsed.type === 'tool_execution_start' || parsed.type === 'tool_call') {
            ctx.emit({
              type: 'tool',
              text: `[tool] ${parsed.toolName || parsed.name || 'running'}`
            });
          } else if (parsed.type === 'error' && parsed.message) {
            ctx.emit({ type: 'error', text: String(parsed.message) });
          }
        } catch {
          // 非 JSON 行时按纯文本回退输出
          emitText(`${line}\n`);
        }
      };

      const proc = await ctx.spawn(binPath, args, {
        cwd: ctx.cwd,
        onStdout(chunk) {
          stdoutBuf += String(chunk || '');
          const lines = stdoutBuf.split(/\r?\n/);
          stdoutBuf = lines.pop() || '';
          for (const line of lines) {
            processLine(line);
          }
        },
        onStderr(chunk) {
          stderrText += String(chunk || '');
        },
        onError(err) {
          spawnError = err;
        }
      });

      activeProcesses.set(ctx.sessionId, proc);
      try {
        const exitInfo = await proc.wait();
        if (stdoutBuf.trim()) {
          processLine(stdoutBuf);
          stdoutBuf = '';
        }
        if (ctx.signal?.aborted) {
          return { ok: false, error: 'Session aborted' };
        }
        if (spawnError) {
          const msg = spawnError.code === 'ENOENT'
            ? `未找到 pi CLI（${binPath}）。请先在本机安装 @mariozechner/pi-coding-agent。`
            : `启动 pi 失败：${spawnError.message || String(spawnError)}`;
          return { ok: false, error: msg };
        }
        if (!emittedText && fallbackFinalText) {
          emitText(fallbackFinalText);
        }
        if (exitInfo && exitInfo.code !== 0 && !emittedText) {
          const msg = stderrText.trim() || `pi exited with code ${exitInfo.code}`;
          return { ok: false, error: msg };
        }
        return { ok: true, outputText: emittedText };
      } finally {
        if (activeProcesses.get(ctx.sessionId) === proc) {
          activeProcesses.delete(ctx.sessionId);
        }
      }
    },

    async cancelSession(ctx) {
      const proc = activeProcesses.get(ctx.sessionId);
      if (proc) {
        try { await proc.kill('SIGTERM'); } catch {}
      }
    },

    async stopSession(ctx) {
      const proc = activeProcesses.get(ctx.sessionId);
      if (proc) {
        activeProcesses.delete(ctx.sessionId);
        try { await proc.kill('SIGTERM'); } catch {}
      }
    }
  });

  return {
    dispose() {
      for (const proc of activeProcesses.values()) {
        try { void proc.kill('SIGKILL'); } catch {}
      }
      activeProcesses.clear();
      return handle.dispose();
    }
  };
}

module.exports = {
  activate,
  buildPiArgs,
  splitCliArgs,
  extractTextFromPiJsonEvent,
  extractFinalMessageText
};
