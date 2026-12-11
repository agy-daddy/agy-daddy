// @ts-check
'use strict';

const {
  isWindowsBatchFile,
  listWslDistros,
  probeAcpBridge,
  probeClaudeRuntime,
  windowsToWslPath
} = require('./runtime-probe');
const {
  probeClaudeAuth,
  redactAuthText
} = require('./auth-probe');
const enDict = require('../locales/en.json');
const zhDict = require('../locales/zh-CN.json');

function getHostLang(host) {
  const raw = host?.state?.get?.('state:host.locale@1');
  let loc = '';
  if (typeof raw === 'string') loc = raw.trim();
  else if (raw && typeof raw === 'object') {
    const obj = raw.value && typeof raw.value === 'object' ? raw.value : raw;
    loc = String(obj.bcp47 || obj.locale || obj.lang || '').trim();
  }
  return loc.toLowerCase().startsWith('en') ? 'en' : 'zh-CN';
}

function tHost(host, key, params = {}) {
  const lang = getHostLang(host);
  const dict = lang === 'en' ? enDict : zhDict;
  let tpl = dict[key] || enDict[key] || key;
  for (const [k, v] of Object.entries(params)) {
    tpl = tpl.split(`{${k}}`).join(String(v ?? ''));
  }
  return tpl;
}

const ACP_BRIDGE_PKG = '@agentclientprotocol/claude-agent-acp';

function formatRuntimeProbeResponse(runtimeRes, bridgeRes, authRes, rawBinPath = '') {
  const cleanBin = String(rawBinPath || '').trim();
  if (!runtimeRes || !runtimeRes.found) {
    const reason = runtimeRes?.reason || 'command_not_found';
    if (reason === 'not_found' && cleanBin) {
      return {
        ok: true,
        found: false,
        path: '',
        runtime: runtimeRes,
        bridge: bridgeRes,
        auth: authRes,
        message: {
          'zh-CN': `未找到指定路径：${cleanBin}。请确认路径正确，或运行 curl -fsSL https://claude.ai/install.sh | bash 安装 Claude Code CLI。`,
          en: `Executable not found at ${cleanBin}. Verify the path or install Claude Code CLI.`
        }
      };
    }
    if (reason === 'not_a_file') {
      return {
        ok: true,
        found: false,
        path: '',
        runtime: runtimeRes,
        bridge: bridgeRes,
        auth: authRes,
        message: {
          'zh-CN': `指定路径不是可执行文件：${cleanBin}。请选择 claude 可执行文件。`,
          en: `Path is not a file: ${cleanBin}. Please select the claude executable.`
        }
      };
    }
    if (reason === 'not_executable') {
      return {
        ok: true,
        found: false,
        path: '',
        runtime: runtimeRes,
        bridge: bridgeRes,
        auth: authRes,
        message: {
          'zh-CN': `指定路径没有执行权限：${cleanBin}。请检查文件权限（chmod +x）或重新选择。`,
          en: `Path is not executable: ${cleanBin}. Check permissions (chmod +x) or select another file.`
        }
      };
    }
    return {
      ok: true,
      found: false,
      path: '',
      runtime: runtimeRes,
      bridge: bridgeRes,
      auth: authRes,
      message: {
        'zh-CN': '未检测到 claude CLI。请先安装 Claude Code CLI（如 curl -fsSL https://claude.ai/install.sh | bash 或 brew install --cask claude-code），或手动指定路径。',
        en: 'claude CLI not detected. Install Claude Code CLI (e.g. curl -fsSL https://claude.ai/install.sh | bash or brew install --cask claude-code) or specify binPath.'
      }
    };
  }

  const verZh = runtimeRes.version ? `（${runtimeRes.version}）` : '';
  const verEn = runtimeRes.version ? ` (${runtimeRes.version})` : '';
  const targetLabel = runtimeRes.target === 'wsl'
    ? ` [WSL${runtimeRes.wslDistro ? `:${runtimeRes.wslDistro}` : ''}]`
    : '';

  let bridgeZh = 'ACP 桥接未就绪（请安装 @agentclientprotocol/claude-agent-acp 或启用 npx 回退）';
  let bridgeEn = 'ACP bridge unavailable (install @agentclientprotocol/claude-agent-acp or enable npx fallback)';
  if (bridgeRes?.found) {
    bridgeZh = `ACP 桥接已安装（${bridgeRes.path}）`;
    bridgeEn = `ACP bridge installed (${bridgeRes.path})`;
  } else if (bridgeRes?.canUseNpx) {
    bridgeZh = 'ACP 桥接将通过 npx 按需拉起';
    bridgeEn = 'ACP bridge will run on demand via npx';
  }

  let authZh = '认证未配置（请运行 claude auth login 或设置 ANTHROPIC_API_KEY）';
  let authEn = 'Auth unconfigured (run claude auth login or set ANTHROPIC_API_KEY)';
  if (authRes?.authenticated) {
    authZh = `认证通道：${authRes.effectiveChannel}`;
    authEn = `Auth channel: ${authRes.effectiveChannel}`;
  }

  const warningsZh = [];
  const warningsEn = [];
  for (const h of runtimeRes.hints || []) {
    if (h['zh-CN']) warningsZh.push(h['zh-CN']);
    if (h.en) warningsEn.push(h.en);
  }
  for (const c of authRes?.conflicts || []) {
    if (c['zh-CN']) warningsZh.push(c['zh-CN']);
    if (c.en) warningsEn.push(c.en);
  }

  const ready = Boolean(bridgeRes?.found || bridgeRes?.canUseNpx);
  const tailZh = warningsZh.length ? `；${warningsZh.join('；')}` : '';
  const tailEn = warningsEn.length ? `; ${warningsEn.join('; ')}` : '';

  return {
    ok: true,
    found: ready,
    cliFound: true,
    path: runtimeRes.path,
    version: runtimeRes.version || null,
    runtime: runtimeRes,
    bridge: bridgeRes,
    auth: authRes,
    message: {
      'zh-CN': `已检测到：${runtimeRes.path}${verZh}${targetLabel}｜${bridgeZh}｜${authZh}${tailZh}`,
      en: `Detected: ${runtimeRes.path}${verEn}${targetLabel} | ${bridgeEn} | ${authEn}${tailEn}`
    }
  };
}

function formatAcpBridgeProbeResponse(bridgeRes, rawPath = '') {
  if (bridgeRes?.found) {
    const verZh = bridgeRes.version ? `（${bridgeRes.version}）` : '';
    const verEn = bridgeRes.version ? ` (${bridgeRes.version})` : '';
    return {
      ok: true,
      found: true,
      path: bridgeRes.path,
      version: bridgeRes.version || null,
      bridge: bridgeRes,
      message: {
        'zh-CN': `已检测到 ACP 桥接：${bridgeRes.path}${verZh}`,
        en: `Detected ACP bridge: ${bridgeRes.path}${verEn}`
      }
    };
  }
  if (bridgeRes?.canUseNpx) {
    return {
      ok: true,
      found: true,
      path: '',
      bridge: bridgeRes,
      message: {
        'zh-CN': `未检测到全局 claude-agent-acp，已启用 npx 按需拉起（npx -y ${ACP_BRIDGE_PKG}）`,
        en: `Global claude-agent-acp not found; npx on-demand fallback is enabled (npx -y ${ACP_BRIDGE_PKG})`
      }
    };
  }
  const clean = String(rawPath || '').trim();
  return {
    ok: true,
    found: false,
    path: '',
    bridge: bridgeRes,
    message: {
      'zh-CN': clean
        ? `未找到指定 ACP 桥接路径：${clean}。请运行 npm install -g ${ACP_BRIDGE_PKG} 或开启 npx 按需拉起。`
        : `未检测到 claude-agent-acp。请运行 npm install -g ${ACP_BRIDGE_PKG} 安装，或开启「允许 npx 按需拉起」。`,
      en: clean
        ? `ACP bridge not found at ${clean}. Run npm install -g ${ACP_BRIDGE_PKG} or enable npx fallback.`
        : `claude-agent-acp not detected. Run npm install -g ${ACP_BRIDGE_PKG} or enable npx fallback.`
    }
  };
}

function buildAcpLaunchSpec(opts = {}) {
  const runtimeRes = opts.runtimeRes || {};
  const bridgeRes = opts.bridgeRes || {};
  const config = opts.config || {};
  const cwd = typeof opts.cwd === 'string' && opts.cwd.trim() ? opts.cwd.trim() : process.cwd();
  const model = typeof config.model === 'string' ? config.model.trim() : '';

  const env = {
    CLAUDE_CODE_EXECUTABLE: runtimeRes.resolvedPath || runtimeRes.path || 'claude'
  };
  if (model) {
    env.ANTHROPIC_MODEL = model;
  }

  const platform = opts.platform || process.platform;
  if (runtimeRes.target === 'wsl' && platform === 'win32') {
    const wslCwd = windowsToWslPath(cwd) || '.';
    const wslArgs = [];
    if (runtimeRes.wslDistro) {
      wslArgs.push('-d', runtimeRes.wslDistro);
    }
    wslArgs.push('--cd', wslCwd, '--', 'env', `CLAUDE_CODE_EXECUTABLE=${env.CLAUDE_CODE_EXECUTABLE}`);
    if (model) {
      wslArgs.push(`ANTHROPIC_MODEL=${model}`);
    }
    if (bridgeRes.found && bridgeRes.resolvedPath) {
      wslArgs.push(bridgeRes.resolvedPath);
    } else {
      wslArgs.push(bridgeRes.npxPath || 'npx', '-y', ACP_BRIDGE_PKG);
    }
    return {
      command: 'wsl.exe',
      args: wslArgs,
      env: {},
      cwd
    };
  }

  const rawCommand = (bridgeRes.found && bridgeRes.resolvedPath)
    ? bridgeRes.resolvedPath
    : (bridgeRes.npxPath || 'npx');
  const rawArgs = (bridgeRes.found && bridgeRes.resolvedPath)
    ? []
    : ['-y', ACP_BRIDGE_PKG];

  if (platform === 'win32' && isWindowsBatchFile(rawCommand)) {
    return {
      command: process.env.ComSpec || 'cmd.exe',
      args: ['/d', '/c', rawCommand, ...rawArgs],
      env,
      cwd
    };
  }

  return {
    command: rawCommand,
    args: rawArgs,
    env,
    cwd
  };
}

function buildRuntimeOptionsFromValues(values = {}) {
  return {
    binPath: typeof values.binPath === 'string' ? values.binPath.trim() : '',
    acpBridgePath: typeof values.acpBridgePath === 'string' ? values.acpBridgePath.trim() : '',
    allowNpxBridge: values.allowNpxBridge !== false,
    runtimeTarget: typeof values.runtimeTarget === 'string' ? values.runtimeTarget.trim() : 'auto',
    wslDistro: typeof values.wslDistro === 'string' ? values.wslDistro.trim() : ''
  };
}

async function resolveRuntimeWithHost(host, parsed, worktreePath = '') {
  const localRes = probeClaudeRuntime({ ...parsed, worktreePath });
  if (localRes.found || parsed.runtimeTarget === 'wsl') {
    return localRes;
  }
  if (typeof host?.agents?.probeRuntime === 'function') {
    try {
      const hostRes = await host.agents.probeRuntime({
        command: 'claude',
        binPath: parsed.binPath
      });
      if (hostRes && hostRes.found) {
        return {
          ok: true,
          found: true,
          target: 'native',
          inWsl: false,
          wslDistro: null,
          distros: [],
          command: parsed.binPath || 'claude',
          path: hostRes.resolvedPath || hostRes.path || '',
          resolvedPath: hostRes.resolvedPath || hostRes.path || null,
          source: hostRes.source || 'host',
          reason: null,
          version: hostRes.version || null,
          hints: localRes.hints || []
        };
      }
      if (hostRes && hostRes.reason) {
        return { ...localRes, reason: hostRes.reason };
      }
    } catch {}
  }
  return localRes;
}

async function resolveBridgeWithHost(host, parsed) {
  const localRes = probeAcpBridge(parsed);
  if (localRes.found || parsed.runtimeTarget === 'wsl') {
    return localRes;
  }
  if (typeof host?.agents?.probeRuntime === 'function') {
    try {
      const hostBridge = await host.agents.probeRuntime({
        command: 'claude-agent-acp',
        binPath: parsed.acpBridgePath,
        includeVersion: false
      });
      if (hostBridge && hostBridge.found) {
        return {
          ok: true,
          found: true,
          target: 'native',
          wslDistro: null,
          path: hostBridge.resolvedPath || hostBridge.path || '',
          resolvedPath: hostBridge.resolvedPath || hostBridge.path || null,
          version: hostBridge.version || null,
          source: hostBridge.source || 'host',
          reason: null,
          npxAvailable: false,
          npxPath: '',
          canUseNpx: false
        };
      }
      if (parsed.allowNpxBridge && !localRes.canUseNpx) {
        const hostNpx = await host.agents.probeRuntime({
          command: 'npx',
          includeVersion: false
        });
        if (hostNpx && hostNpx.found) {
          return {
            ...localRes,
            npxAvailable: true,
            npxPath: hostNpx.resolvedPath || hostNpx.path || '',
            canUseNpx: true
          };
        }
      }
    } catch {}
  }
  return localRes;
}

/** @param {import('../../agy-daddy-host/sdk/index.d.ts').AgyHostApi} host */
function activate(host) {
  const stopProbeCmd = host.commands?.register
    ? host.commands.register('claude-code-agent.probeRuntime', async (/** @type {any} */ opts = {}) => {
        const values = opts?.values && typeof opts.values === 'object' ? opts.values : {};
        const parsed = buildRuntimeOptionsFromValues({
          ...values,
          ...(typeof opts?.binPath === 'string' ? { binPath: opts.binPath } : {})
        });
        const runtimeRes = await resolveRuntimeWithHost(host, parsed);
        const bridgeRes = await resolveBridgeWithHost(host, parsed);
        const authRes = probeClaudeAuth({
          claudePath: runtimeRes.found ? runtimeRes.resolvedPath : '',
          target: runtimeRes.target,
          wslDistro: runtimeRes.wslDistro
        });
        return formatRuntimeProbeResponse(runtimeRes, bridgeRes, authRes, parsed.binPath);
      })
    : () => {};

  const stopBrowseBinCmd = host.commands?.register
    ? host.commands.register('claude-code-agent.browseBinPath', async () => {
        return await host.agents.browseExecutable({ prompt: tHost(host, 'node.browseBinPrompt') });
      })
    : () => {};

  const stopProbeBridgeCmd = host.commands?.register
    ? host.commands.register('claude-code-agent.probeAcpBridge', async (/** @type {any} */ opts = {}) => {
        const values = opts?.values && typeof opts.values === 'object' ? opts.values : {};
        const parsed = buildRuntimeOptionsFromValues({
          ...values,
          ...(typeof opts?.acpBridgePath === 'string' ? { acpBridgePath: opts.acpBridgePath } : {})
        });
        const bridgeRes = await resolveBridgeWithHost(host, parsed);
        return formatAcpBridgeProbeResponse(bridgeRes, parsed.acpBridgePath);
      })
    : () => {};

  const stopBrowseBridgeCmd = host.commands?.register
    ? host.commands.register('claude-code-agent.browseAcpBridge', async () => {
        return await host.agents.browseExecutable({ prompt: tHost(host, 'node.browseBridgePrompt') });
      })
    : () => {};

  const stopListWslCmd = host.commands?.register
    ? host.commands.register('claude-code-agent.listWslDistros', async () => {
        /** @type {any} */
        const res = typeof host.agents?.listWslDistros === 'function'
          ? await host.agents.listWslDistros()
          : listWslDistros();
        return (res?.distros || []).map((name) => ({ value: name, label: name }));
      })
    : () => {};

  const handle = host.agents.registerAdapter(/** @type {any} */ ({
    id: 'claude-code',
    displayName: {
      'zh-CN': 'Claude Code',
      en: 'Claude Code'
    },
    description: {
      'zh-CN': '通过 ACP 桥接调用本机或 WSL Claude Code CLI（独立 Worktree 权限守卫与零落盘交接）',
      en: 'Invoke local or WSL Claude Code CLI via ACP bridge with Worktree permission guard and zero-disk handoff'
    },
    capabilities: {
      streaming: false,
      cancel: true,
      contextHandoff: true,
      acp: true,
      handoff: true
    },
    defaultTimeoutMs: 300000,
    runtimeCheck: {
      command: 'claude',
      configBinPathKey: 'binPath'
    },
    installGuide: {
      title: {
        'zh-CN': '未检测到 Claude Code CLI，请先安装',
        en: 'Claude Code CLI not detected — installation required'
      },
      summary: {
        'zh-CN': '当前环境未找到 claude 可执行文件。请先安装 Claude Code CLI（并可选安装 ACP 桥接包或开启 npx 按需拉起），完成后点击「重新检测」。',
        en: 'The claude CLI executable was not found. Install Claude Code CLI (and optionally @agentclientprotocol/claude-agent-acp or enable npx fallback), then click Re-check.'
      },
      command: 'curl -fsSL https://claude.ai/install.sh | bash',
      steps: {
        'zh-CN': [
          '打开本机「终端」（macOS/Linux/WSL）或 PowerShell（Windows：irm https://claude.ai/install.ps1 | iex）。',
          '执行上方安装命令（或使用 brew install --cask claude-code / npm install -g @anthropic-ai/claude-code）。',
          '运行 claude --version 与 claude auth login（或设置 ANTHROPIC_API_KEY）完成安装与认证。',
          '如需离线使用 ACP 桥接，可额外运行 npm install -g @agentclientprotocol/claude-agent-acp（或保持开启「允许 npx 按需拉起」）。',
          '回到此面板点击「重新检测」，确认 CLI、ACP 桥接与认证通道均就绪后即可委派任务。'
        ],
        en: [
          'Open Terminal (macOS/Linux/WSL) or PowerShell (Windows: irm https://claude.ai/install.ps1 | iex).',
          'Run the install command above (or brew install --cask claude-code / npm install -g @anthropic-ai/claude-code).',
          'Verify with claude --version and authenticate via claude auth login (or set ANTHROPIC_API_KEY).',
          'Optionally install the ACP bridge globally: npm install -g @agentclientprotocol/claude-agent-acp (or keep npx fallback enabled).',
          'Return here and click Re-check until CLI, ACP bridge, and auth channel are ready.'
        ]
      }
    },

    async sendMessage(ctx, /** @type {any} */ input = {}) {
      const cfg = ctx.config || {};
      const parsed = buildRuntimeOptionsFromValues(cfg);
      const runtimeRes = await resolveRuntimeWithHost(host, parsed, ctx.cwd);
      if (!runtimeRes.found) {
        return {
          ok: false,
          error: tHost(host, 'node.cliNotFound')
        };
      }

      const bridgeRes = await resolveBridgeWithHost(host, parsed);
      if (!bridgeRes.found && !bridgeRes.canUseNpx) {
        return {
          ok: false,
          error: tHost(host, 'node.bridgeNotFound', { pkg: ACP_BRIDGE_PKG })
        };
      }

      const lang = getHostLang(host);
      for (const hint of runtimeRes.hints || []) {
        ctx.emit({ type: 'status', text: hint[lang] || hint['zh-CN'] || hint.en });
      }

      const spec = buildAcpLaunchSpec({
        runtimeRes,
        bridgeRes,
        config: cfg,
        cwd: ctx.cwd
      });

      try {
        const acpRes = await ctx.runAcp(
          {
            command: spec.command,
            args: spec.args,
            env: spec.env,
            cwd: spec.cwd
          },
          {
            prompt: input.fullPrompt || input.prompt || '',
            handoffEnvelope: input.handoffEnvelope || null,
            providerSessionId: input.providerSessionId || null,
            mode: input.mode,
            configOptions: input.configOptions
          }
        );

        if (!acpRes || acpRes.ok === false) {
          return {
            ok: false,
            error: redactAuthText(acpRes?.error || 'ACP turn failed')
          };
        }

        return {
          ok: true,
          outputText: redactAuthText(acpRes.lastAssistantText || acpRes.outputText || ''),
          providerSessionId: acpRes.providerSessionId || null,
          handoffReport: acpRes.handoffReport || null
        };
      } catch (err) {
        return {
          ok: false,
          error: redactAuthText(err?.message || String(err))
        };
      }
    },

    async cancelSession() {},
    async stopSession() {}
  }));

  const disposeSyncOrAsync = (v) => {
    const fn = /** @type {any} */ (v);
    if (typeof fn === 'function') fn();
    else Promise.resolve(fn).then((f) => typeof f === 'function' && f());
  };
  return {
    dispose() {
      try { disposeSyncOrAsync(stopProbeCmd); } catch {}
      try { disposeSyncOrAsync(stopBrowseBinCmd); } catch {}
      try { disposeSyncOrAsync(stopProbeBridgeCmd); } catch {}
      try { disposeSyncOrAsync(stopBrowseBridgeCmd); } catch {}
      try { disposeSyncOrAsync(stopListWslCmd); } catch {}
      const h = /** @type {any} */ (handle);
      return typeof h?.dispose === 'function' ? h.dispose() : Promise.resolve(h).then((x) => x?.dispose?.());
    }
  };
}

module.exports = {
  ACP_BRIDGE_PKG,
  activate,
  buildAcpLaunchSpec,
  buildRuntimeOptionsFromValues,
  formatAcpBridgeProbeResponse,
  formatRuntimeProbeResponse
};
