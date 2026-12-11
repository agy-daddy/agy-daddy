// @ts-check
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

function formatProbeResult(res, rawBinPath = '') {
  const cleanBin = String(rawBinPath || '').trim();
  if (res && res.found) {
    const resolved = res.resolvedPath || res.path || cleanBin || 'pi';
    const verSuffixZh = res.version ? `（${res.version}）` : '';
    const verSuffixEn = res.version ? ` (${res.version})` : '';
    return {
      ok: true,
      found: true,
      path: resolved,
      version: res.version || null,
      message: {
        'zh-CN': `已检测到：${resolved}${verSuffixZh}`,
        en: `Detected: ${resolved}${verSuffixEn}`
      }
    };
  }
  const reason = res?.reason || 'command_not_found';
  if (reason === 'not_found') {
    return {
      ok: true,
      found: false,
      path: '',
      message: {
        'zh-CN': `未找到指定路径：${cleanBin}。请确认路径正确，或运行 npm install -g @mariozechner/pi-coding-agent 安装。`,
        en: `Executable not found at ${cleanBin}. Verify the path or run: npm install -g @mariozechner/pi-coding-agent`
      }
    };
  }
  if (reason === 'not_a_file') {
    return {
      ok: true,
      found: false,
      path: '',
      message: {
        'zh-CN': `指定路径不是可执行文件：${cleanBin}。请选择 pi 可执行文件。`,
        en: `Path is not a file: ${cleanBin}. Please select the pi executable.`
      }
    };
  }
  if (reason === 'not_executable') {
    return {
      ok: true,
      found: false,
      path: '',
      message: {
        'zh-CN': `指定路径没有执行权限：${cleanBin}。请检查文件权限（chmod +x）或重新选择。`,
        en: `Path is not executable: ${cleanBin}. Check file permissions (chmod +x) or select another file.`
      }
    };
  }
  return {
    ok: true,
    found: false,
    path: '',
    message: {
      'zh-CN': '未检测到 pi CLI。请运行 npm install -g @mariozechner/pi-coding-agent 安装，或手动输入 / 点击「浏览选择」指定可执行文件路径。',
      en: 'pi CLI not detected. Run npm install -g @mariozechner/pi-coding-agent, or enter/browse the executable path.'
    }
  };
}

/** @param {import('../../agy-daddy-host/sdk/index.d.ts').AgyHostApi} host */
function activate(host) {
  const activeProcesses = new Map();

  const stopProbeCmd = host.commands?.register
    ? host.commands.register('pi-agent.probeBinPath', async (/** @type {any} */ opts = {}) => {
        const values = opts?.values && typeof opts.values === 'object' ? opts.values : {};
        const binPath = typeof opts?.binPath === 'string'
          ? opts.binPath
          : (typeof values.binPath === 'string' ? values.binPath : '');
        const res = await host.agents.probeRuntime({ command: 'pi', binPath });
        return formatProbeResult(res, binPath);
      })
    : () => {};

  const stopBrowseCmd = host.commands?.register
    ? host.commands.register('pi-agent.browseBinPath', async () => {
        return await host.agents.browseExecutable({ prompt: '选择 pi 可执行文件' });
      })
    : () => {};

  const handle = host.agents.registerAdapter(/** @type {any} */ ({
    id: 'pi',
    displayName: {
      'zh-CN': 'Pi Coding Agent',
      en: 'Pi Coding Agent'
    },
    description: {
      'zh-CN': '调用本机 pi coding agent CLI（需预先安装 pi 并配置模型 API Key）',
      en: 'Invoke local pi coding agent CLI (requires pre-installed pi CLI and model API key)'
    },
    capabilities: {
      streaming: true,
      cancel: true,
      contextHandoff: true
    },
    defaultTimeoutMs: 120000,
    runtimeCheck: {
      command: 'pi',
      configBinPathKey: 'binPath'
    },
    installGuide: {
      title: {
        'zh-CN': '未检测到 pi CLI，请先安装',
        en: 'pi CLI not detected — installation required'
      },
      summary: {
        'zh-CN': '当前环境未找到可执行命令，请先在本机安装 Pi Coding Agent CLI，完成后点击「重新检测」。',
        en: 'The pi CLI executable was not found in your environment. Install Pi Coding Agent CLI locally, then click Re-check.'
      },
      command: 'npm install -g @mariozechner/pi-coding-agent',
      steps: {
        'zh-CN': [
          '打开本机「终端」应用（macOS：按 Command + 空格输入「终端」并回车；Windows：打开 PowerShell 或终端）。',
          '点击上方「复制安装命令」，粘贴到终端并按回车执行安装。',
          '安装完成后在终端运行 pi --version，若输出版本号即表示安装成功。',
          '按 pi 文档在环境变量或 pi 配置中设置模型 API Key（如安装在自定义路径，可在「设置 → 插件 → Pi Agent 外部智能体」中填写 binPath 绝对路径）。',
          '回到此面板点击「重新检测」，状态变为「已就绪」后即可发送任务。'
        ],
        en: [
          'Open your local Terminal (macOS: Spotlight → Terminal; Windows: PowerShell or Windows Terminal).',
          'Click Copy Install Command above, paste it into your terminal, and press Enter.',
          'Run pi --version to verify that a version number is printed.',
          'Configure your model API key in environment variables or pi config (or set an absolute binPath in Settings → Pi Agent Adapter).',
          'Return to this panel and click Re-check; once Ready, you can send tasks.'
        ]
      }
    },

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
            ? `未找到 pi CLI（${binPath}）。请先在终端执行 npm install -g @mariozechner/pi-coding-agent 完成安装（或在插件设置中配置 binPath 绝对路径），再点击「重新检测」。`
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
  }));

  return {
    dispose() {
      for (const proc of activeProcesses.values()) {
        try { void proc.kill('SIGKILL'); } catch {}
      }
      activeProcesses.clear();
      try { const fn = /** @type {any} */ (stopProbeCmd); if (typeof fn === 'function') fn(); else Promise.resolve(fn).then((f) => typeof f === 'function' && f()); } catch {}
      try { const fn = /** @type {any} */ (stopBrowseCmd); if (typeof fn === 'function') fn(); else Promise.resolve(fn).then((f) => typeof f === 'function' && f()); } catch {}
      const h = /** @type {any} */ (handle);
      return typeof h?.dispose === 'function' ? h.dispose() : Promise.resolve(h).then((x) => x?.dispose?.());
    }
  };
}

module.exports = {
  activate,
  buildPiArgs,
  splitCliArgs,
  extractTextFromPiJsonEvent,
  extractFinalMessageText,
  formatProbeResult
};
