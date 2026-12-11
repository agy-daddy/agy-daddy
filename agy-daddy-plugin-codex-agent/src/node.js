// @ts-check
'use strict';

const path = require('node:path');
const {
  isWindowsNtfsPath,
  windowsToWslPath,
  listWslDistros,
  probeCodexRuntime
} = require('./probe');
const { probeCodexAuth } = require('./auth');

const DEFAULT_CODEX_ACP_PATH = path.resolve(__dirname, '..', 'vendor', 'codex-acp.mjs');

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

function resolveEffectiveOverrides(input = {}, config = {}) {
  const turnCfg = input?.configOptions && typeof input.configOptions === 'object' && !Array.isArray(input.configOptions)
    ? input.configOptions
    : {};
  const pick = (...vals) => {
    for (const v of vals) {
      if (typeof v === 'string' && v.trim()) return v.trim();
    }
    return '';
  };
  return {
    model: pick(input?.model, turnCfg.model, config?.model),
    reasoningEffort: pick(input?.reasoningEffort, turnCfg.reasoning_effort, turnCfg.reasoningEffort, config?.reasoningEffort),
    profile: pick(input?.profile, turnCfg.profile, config?.profile)
  };
}

/**
 * @param {Record<string, any>} [sessionGrant]
 * @param {string} [worktreePath]
 * @param {string} [repoRoot]
 */
function buildCodexSandboxAndMode(sessionGrant = {}, worktreePath = '', repoRoot = '') {
  /** @type {Record<string, any>} */
  const grant = sessionGrant && typeof sessionGrant === 'object' ? sessionGrant : {};
  if (grant.bypassPermissions === true) {
    return {
      initialAgentMode: 'agent-full-access',
      acpMode: 'agent-full-access',
      codexConfig: {
        sandbox_mode: 'danger-full-access',
        approval_policy: 'never'
      }
    };
  }
  if (grant.allowMainWorkspace === true) {
    const roots = [worktreePath, repoRoot].filter((p) => typeof p === 'string' && p.trim());
    return {
      // Keep approval_policy on-request so codex-acp routes external/destructive actions to Host ACP guard
      initialAgentMode: 'workspace-write',
      acpMode: 'workspace-write',
      codexConfig: {
        sandbox_mode: 'danger-full-access',
        approval_policy: 'on-request',
        sandbox_workspace_write: {
          network_access: true,
          ...(roots.length > 0 ? { writable_roots: Array.from(new Set(roots)) } : {})
        }
      }
    };
  }
  return {
    initialAgentMode: 'workspace-write',
    acpMode: 'workspace-write',
    codexConfig: {
      sandbox_mode: 'workspace-write',
      approval_policy: 'on-request',
      sandbox_workspace_write: {
        network_access: true,
        ...(worktreePath ? { writable_roots: [worktreePath] } : {})
      }
    }
  };
}

function buildAcpLaunchSpec(options = {}) {
  const probeResult = options.probeResult || {};
  const config = options.config || {};
  const input = options.input || {};
  const sessionGrant = options.sessionGrant || {};
  const worktreePath = options.worktreePath || '';
  const repoRoot = options.repoRoot || '';
  const codexAcpPath = options.codexAcpPath || DEFAULT_CODEX_ACP_PATH;
  const extraArgs = splitCliArgs(config.extraArgs);
  const overrides = resolveEffectiveOverrides(input, config);

  const effectiveWorktree = probeResult.wsl ? windowsToWslPath(worktreePath) : worktreePath;
  const effectiveRepoRoot = probeResult.wsl ? windowsToWslPath(repoRoot) : repoRoot;
  const sandboxAndMode = buildCodexSandboxAndMode(sessionGrant, effectiveWorktree, effectiveRepoRoot);

  const codexConfig = {
    ...sandboxAndMode.codexConfig,
    ...(overrides.model ? { model: overrides.model } : {}),
    ...(overrides.reasoningEffort ? { model_reasoning_effort: overrides.reasoningEffort } : {}),
    ...(overrides.profile ? { profile: overrides.profile } : {})
  };

  const configOptions = {};
  if (overrides.model) configOptions.model = overrides.model;
  if (overrides.reasoningEffort) configOptions.reasoning_effort = overrides.reasoningEffort;
  if (overrides.profile) configOptions.profile = overrides.profile;

  const baseEnv = {
    CODEX_PATH: probeResult.path || 'codex',
    INITIAL_AGENT_MODE: sandboxAndMode.initialAgentMode,
    CODEX_CONFIG: JSON.stringify(codexConfig)
  };

  if (probeResult.wsl) {
    const distroArgs = probeResult.wslDistro ? ['-d', probeResult.wslDistro] : [];
    const wslCwd = effectiveWorktree || '/';
    const wslCodexAcp = windowsToWslPath(codexAcpPath);
    const envPairs = Object.entries(baseEnv).map(([k, v]) => `${k}=${v}`);
    const ntfsWarning = isWindowsNtfsPath(worktreePath);
    return {
      command: 'wsl.exe',
      args: [...distroArgs, '--cd', wslCwd, '--', 'env', ...envPairs, 'node', wslCodexAcp, ...extraArgs],
      cwd: worktreePath || undefined,
      env: {},
      mode: input.mode || sandboxAndMode.acpMode,
      configOptions,
      overrides,
      ntfsWarning
    };
  }

  return {
    command: options.nodeExecPath || process.execPath,
    args: [codexAcpPath, ...extraArgs],
    cwd: worktreePath || undefined,
    env: baseEnv,
    mode: input.mode || sandboxAndMode.acpMode,
    configOptions,
    overrides,
    ntfsWarning: false
  };
}

function formatProbeResult(probeRes, authRes = null, rawBinPath = '') {
  const cleanBin = String(rawBinPath || '').trim();
  if (probeRes && probeRes.found) {
    const resolved = probeRes.resolvedPath || probeRes.path || cleanBin || 'codex';
    const verSuffixZh = probeRes.version ? `（${probeRes.version}）` : '';
    const verSuffixEn = probeRes.version ? ` (${probeRes.version})` : '';
    const targetZh = probeRes.wsl ? ` [WSL${probeRes.wslDistro ? `: ${probeRes.wslDistro}` : ''}]` : '';
    const targetEn = probeRes.wsl ? ` [WSL${probeRes.wslDistro ? `: ${probeRes.wslDistro}` : ''}]` : '';

    let authZh = '';
    let authEn = '';
    if (authRes) {
      if (authRes.authenticated) {
        authZh = `；认证已就绪（${authRes.authMethod}）`;
        authEn = `; auth ready (${authRes.authMethod})`;
      } else {
        authZh = '；未检测到有效登录态，请先运行 codex login 或设置 OPENAI_API_KEY';
        authEn = '; not authenticated — run codex login or set OPENAI_API_KEY';
      }
      if (Array.isArray(authRes.warnings) && authRes.warnings.length > 0) {
        const wZh = authRes.warnings.map((w) => w.message?.['zh-CN'] || w.code).join('；');
        const wEn = authRes.warnings.map((w) => w.message?.en || w.code).join('; ');
        authZh += `。注意：${wZh}`;
        authEn += `. Note: ${wEn}`;
      }
    }

    return {
      ok: true,
      found: true,
      path: resolved,
      version: probeRes.version || null,
      target: probeRes.target || 'native',
      wsl: Boolean(probeRes.wsl),
      wslDistro: probeRes.wslDistro || null,
      auth: authRes || null,
      message: {
        'zh-CN': `已检测到：${resolved}${verSuffixZh}${targetZh}${authZh}`,
        en: `Detected: ${resolved}${verSuffixEn}${targetEn}${authEn}`
      }
    };
  }

  const reason = probeRes?.reason || 'command_not_found';
  if (reason === 'not_found') {
    return {
      ok: true,
      found: false,
      path: '',
      message: {
        'zh-CN': `未找到指定路径：${cleanBin}。请确认路径正确，或运行 npm install -g @openai/codex 安装。`,
        en: `Executable not found at ${cleanBin}. Verify the path or run: npm install -g @openai/codex`
      }
    };
  }
  if (reason === 'not_a_file') {
    return {
      ok: true,
      found: false,
      path: '',
      message: {
        'zh-CN': `指定路径不是可执行文件：${cleanBin}。请选择 codex 可执行文件。`,
        en: `Path is not a file: ${cleanBin}. Please select the codex executable.`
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
      'zh-CN': '未检测到 codex CLI。请运行 npm install -g @openai/codex 或官方安装脚本，也可手动输入 / 点击「浏览选择」指定可执行文件路径。',
      en: 'codex CLI not detected. Run npm install -g @openai/codex or the official installer, or enter/browse the executable path.'
    }
  };
}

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

function tHost(host, key) {
  const lang = getHostLang(host);
  const dict = lang === 'en' ? enDict : zhDict;
  return dict[key] || enDict[key] || key;
}

/** @param {import('../../agy-daddy-host/sdk/index.d.ts').AgyHostApi} host */
function activate(host) {
  const stopProbeCmd = host.commands?.register
    ? host.commands.register('codex-agent.probeBinPath', async (/** @type {any} */ opts = {}) => {
        const values = opts?.values && typeof opts.values === 'object' ? opts.values : {};
        const binPath = typeof opts?.binPath === 'string'
          ? opts.binPath
          : (typeof values.binPath === 'string' ? values.binPath : '');
        const runtimeTarget = typeof opts?.runtimeTarget === 'string'
          ? opts.runtimeTarget
          : (typeof values.runtimeTarget === 'string' ? values.runtimeTarget : 'auto');
        const wslDistro = typeof opts?.wslDistro === 'string'
          ? opts.wslDistro
          : (typeof values.wslDistro === 'string' ? values.wslDistro : '');

        const probeRes = probeCodexRuntime({
          binPath,
          runtimeTarget,
          wslDistro,
          listWslDistros: host.agents?.listWslDistros ? () => host.agents.listWslDistros() : undefined
        });
        const authRes = probeRes.found
          ? probeCodexAuth({
              binPath: probeRes.resolvedPath || probeRes.path,
              wsl: probeRes.wsl,
              wslDistro: probeRes.wslDistro
            })
          : null;
        return formatProbeResult(probeRes, authRes, binPath);
      })
    : () => {};

  const stopBrowseCmd = host.commands?.register
    ? host.commands.register('codex-agent.browseBinPath', async () => {
        return await host.agents.browseExecutable({ prompt: tHost(host, 'node.browseBinPrompt') });
      })
    : () => {};

  const stopDistrosCmd = host.commands?.register
    ? host.commands.register('codex-agent.listWslDistros', async () => {
        if (process.platform !== 'win32') return [];
        /** @type {any} */
        const res = host.agents?.listWslDistros ? await host.agents.listWslDistros() : listWslDistros();
        const distros = Array.isArray(res?.distros) ? res.distros : [];
        return [
          { value: '', label: { 'zh-CN': '默认 WSL 发行版', en: 'Default WSL distro' } },
          ...distros.map((d) => ({ value: d, label: d }))
        ];
      })
    : () => {};

  const handle = host.agents.registerAdapter(/** @type {any} */ ({
    id: 'codex',
    displayName: {
      'zh-CN': 'OpenAI Codex',
      en: 'OpenAI Codex'
    },
    description: {
      'zh-CN': '通过内置 codex-acp 接入本地或 WSL 中的 OpenAI Codex CLI（支持 Worktree 隔离、Host ACP 守卫与零落盘 Handoff）',
      en: 'Invoke local or WSL OpenAI Codex CLI via bundled codex-acp with Worktree isolation, Host ACP guard, and zero-disk handoff'
    },
    capabilities: {
      streaming: true,
      cancel: true,
      contextHandoff: true,
      acp: true,
      handoff: true
    },
    defaultTimeoutMs: 120000,
    runtimeCheck: {
      command: 'codex',
      configBinPathKey: 'binPath'
    },
    installGuide: {
      title: {
        'zh-CN': '未检测到 codex CLI，请先安装',
        en: 'codex CLI not detected — installation required'
      },
      summary: {
        'zh-CN': '当前环境未找到 OpenAI Codex CLI，请先在本机（或 WSL）完成安装，然后点击「重新检测」。',
        en: 'OpenAI Codex CLI was not found in your environment. Install it locally (or in WSL), then click Re-check.'
      },
      command: 'npm install -g @openai/codex',
      steps: {
        'zh-CN': [
          '打开本机「终端」应用（macOS：按 Command + 空格输入「终端」并回车；Windows：打开 PowerShell 或 WSL 终端）。',
          '点击上方「复制安装命令」，粘贴到终端并按回车执行安装（macOS 也可使用 brew install --cask codex）。',
          '安装完成后在终端运行 codex --version 与 codex login（或设置 OPENAI_API_KEY）。',
          '如安装在自定义路径或 WSL 中，可在「设置 → 插件 → Codex 外部智能体」填写 binPath 或选择 WSL 运行目标。',
          '回到此面板点击「重新检测」，状态变为「已就绪」后即可发送任务。'
        ],
        en: [
          'Open your local Terminal (macOS: Spotlight → Terminal; Windows: PowerShell or WSL terminal).',
          'Copy and run the install command above (on macOS you can also use brew install --cask codex).',
          'Verify installation with codex --version and authenticate via codex login (or set OPENAI_API_KEY).',
          'If installed in a custom path or WSL, configure binPath or runtimeTarget in Settings → Codex Agent Adapter.',
          'Return to this panel and click Re-check; once Ready, you can send tasks.'
        ]
      }
    },

    async sendMessage(ctx, /** @type {any} */ input) {
      const cfg = ctx.config || {};
      const probeRes = probeCodexRuntime({
        binPath: typeof cfg.binPath === 'string' ? cfg.binPath : '',
        runtimeTarget: typeof cfg.runtimeTarget === 'string' ? cfg.runtimeTarget : 'auto',
        wslDistro: typeof cfg.wslDistro === 'string' ? cfg.wslDistro : '',
        cwd: ctx.cwd,
        includeVersion: false,
        listWslDistros: host.agents?.listWslDistros ? () => host.agents.listWslDistros() : undefined
      });

      if (!probeRes.found) {
        const msgMap = formatProbeResult(probeRes, null, cfg.binPath).message;
        const lang = getHostLang(host);
        return {
          ok: false,
          error: msgMap[lang] || msgMap['zh-CN'] || msgMap.en
        };
      }

      const launchSpec = buildAcpLaunchSpec({
        probeResult: probeRes,
        config: cfg,
        input,
        sessionGrant: ctx.sessionGrant || {},
        worktreePath: ctx.worktreePath || ctx.cwd || '',
        repoRoot: ctx.repoRoot || ctx.cwd || ''
      });

      if (launchSpec.ntfsWarning) {
        ctx.emit({
          type: 'status',
          status: 'wsl_ntfs_warning',
          text: tHost(host, 'node.ntfsWarning')
        });
      }

      const acpRes = await ctx.runAcp(launchSpec, {
        prompt: input.prompt,
        handoffEnvelope: input.handoffEnvelope,
        providerSessionId: input.providerSessionId
      });

      if (!acpRes.ok) {
        return {
          ok: false,
          error: acpRes.error || 'Codex ACP turn failed',
          outputText: acpRes.lastAssistantText || '',
          handoffReport: acpRes.handoffReport || null,
          providerSessionId: acpRes.providerSessionId || null
        };
      }

      return {
        ok: true,
        outputText: acpRes.lastAssistantText || acpRes.handoffReport?.summary || '',
        handoffReport: acpRes.handoffReport || null,
        providerSessionId: acpRes.providerSessionId || null,
        usedNudge: Boolean(acpRes.usedNudge),
        fallbackUsed: Boolean(acpRes.fallbackUsed)
      };
    }
  }));

  const disposeSyncOrAsync = (v) => {
    const fn = /** @type {any} */ (v);
    if (typeof fn === 'function') fn();
    else Promise.resolve(fn).then((f) => typeof f === 'function' && f());
  };
  return {
    dispose() {
      try { disposeSyncOrAsync(stopProbeCmd); } catch {}
      try { disposeSyncOrAsync(stopBrowseCmd); } catch {}
      try { disposeSyncOrAsync(stopDistrosCmd); } catch {}
      const h = /** @type {any} */ (handle);
      return typeof h?.dispose === 'function' ? h.dispose() : Promise.resolve(h).then((x) => x?.dispose?.());
    }
  };
}

module.exports = {
  activate,
  splitCliArgs,
  resolveEffectiveOverrides,
  buildCodexSandboxAndMode,
  buildAcpLaunchSpec,
  formatProbeResult,
  DEFAULT_CODEX_ACP_PATH
};
