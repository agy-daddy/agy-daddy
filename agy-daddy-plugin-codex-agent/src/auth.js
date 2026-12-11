// @ts-check
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { expandHomePath, resolvePathModule } = require('./probe');

function parseCodexConfigToml(rawText) {
  const text = String(rawText || '');
  const result = {
    model: '',
    reasoningEffort: '',
    profile: '',
    modelProvider: '',
    providers: {},
    profiles: []
  };
  let currentSection = '';
  let currentProvider = '';

  for (const rawLine of text.split(/\r?\n/)) {
    const noComment = rawLine.replace(/#.*$/, '').trim();
    if (!noComment) continue;

    const secMatch = noComment.match(/^\[([^\]]+)\]$/);
    if (secMatch) {
      currentSection = secMatch[1].trim();
      const provMatch = currentSection.match(/^model_providers\.([^\s.]+)$/);
      if (provMatch) {
        currentProvider = provMatch[1].replace(/^["']|["']$/g, '');
        if (!result.providers[currentProvider]) {
          result.providers[currentProvider] = {};
        }
      } else {
        currentProvider = '';
      }
      const profMatch = currentSection.match(/^profiles\.([^\s.]+)$/);
      if (profMatch) {
        const profName = profMatch[1].replace(/^["']|["']$/g, '');
        if (profName && !result.profiles.includes(profName)) {
          result.profiles.push(profName);
        }
      }
      continue;
    }

    const kvMatch = noComment.match(/^([A-Za-z0-9_.-]+)\s*=\s*(.+)$/);
    if (!kvMatch) continue;
    const key = kvMatch[1].trim();
    const rawVal = kvMatch[2].trim();
    const strMatch = rawVal.match(/^["'](.*)["']$/);
    const val = strMatch ? strMatch[1] : rawVal;

    if (!currentSection) {
      if (key === 'model') result.model = val;
      else if (key === 'model_reasoning_effort') result.reasoningEffort = val;
      else if (key === 'profile') result.profile = val;
      else if (key === 'model_provider') result.modelProvider = val;
    } else if (currentProvider && key === 'env_key') {
      result.providers[currentProvider].envKey = val;
    }
  }
  return result;
}

function inspectAuthJsonDesensitized(authPath, fsImpl = fs) {
  try {
    if (!fsImpl.existsSync(authPath)) {
      return { exists: false, authMode: null };
    }
    const raw = fsImpl.readFileSync(authPath, 'utf8');
    const parsed = JSON.parse(raw);
    const authMode = typeof parsed?.auth_mode === 'string'
      ? parsed.auth_mode
      : (parsed?.tokens ? 'chatgpt' : (parsed?.OPENAI_API_KEY ? 'api_key' : 'present'));
    // Strictly never copy or return tokens/keys
    return { exists: true, authMode };
  } catch {
    return { exists: fsImpl.existsSync(authPath), authMode: 'present' };
  }
}

function checkOsKeyringPresence(options = {}) {
  const platform = options.platform || process.platform;
  const execImpl = options.execFileSync || execFileSync;
  if (platform === 'darwin') {
    // Strictly NEVER pass -w to security find-generic-password
    for (const service of ['Codex Auth', 'openai-codex']) {
      try {
        execImpl('security', ['find-generic-password', '-s', service], {
          timeout: 1500,
          stdio: ['ignore', 'ignore', 'ignore']
        });
        return { checked: true, exists: true, service };
      } catch {
        // continue
      }
    }
    return { checked: true, exists: false, service: null };
  }
  return { checked: false, exists: false, service: null };
}

function runLoginStatusProbe(options = {}) {
  const execImpl = options.execFileSync || execFileSync;
  const binPath = options.binPath;
  if (!binPath) return { supported: false, authenticated: false, method: 'none', rawStatus: 'no_binary' };
  const timeout = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 4000;
  const env = options.env || process.env;

  try {
    let out = '';
    if (options.wsl) {
      const distroArgs = options.wslDistro ? ['-d', options.wslDistro] : [];
      out = execImpl('wsl.exe', [...distroArgs, '--', binPath, 'login', 'status'], {
        timeout,
        encoding: 'utf8',
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      });
    } else {
      out = execImpl(binPath, ['login', 'status'], {
        timeout,
        encoding: 'utf8',
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env
      });
    }
    const text = String(out || '').trim();
    const lower = text.toLowerCase();
    if (/logged\s*in.*chatgpt|chatgpt/i.test(lower)) {
      return { supported: true, authenticated: true, method: 'chatgpt', rawStatus: 'logged_in_chatgpt' };
    }
    if (/api\s*key/i.test(lower)) {
      return { supported: true, authenticated: true, method: 'api_key', rawStatus: 'logged_in_api_key' };
    }
    if (/logged\s*in/i.test(lower)) {
      return { supported: true, authenticated: true, method: 'logged_in', rawStatus: 'logged_in' };
    }
    return { supported: true, authenticated: false, method: 'none', rawStatus: 'not_logged_in' };
  } catch (err) {
    const stderr = String(err?.stderr || err?.stdout || err?.message || '').toLowerCase();
    if (/unknown subcommand|unrecognized|invalid argument.*login|unknown command/i.test(stderr)) {
      return { supported: false, authenticated: false, method: 'unknown', rawStatus: 'unsupported' };
    }
    if (/not logged in|logged out|no active/i.test(stderr)) {
      return { supported: true, authenticated: false, method: 'none', rawStatus: 'not_logged_in' };
    }
    return { supported: false, authenticated: false, method: 'unknown', rawStatus: 'probe_failed' };
  }
}

function probeCodexAuth(options = {}) {
  const env = options.env || process.env;
  const fsImpl = options.fsImpl || fs;
  const platform = options.platform || process.platform;
  const homeDir = options.homeDir !== undefined ? options.homeDir : (env.HOME || env.USERPROFILE || os.homedir());

  const homePathMod = resolvePathModule(undefined, homeDir);
  const rawCodexHome = typeof env.CODEX_HOME === 'string' && env.CODEX_HOME.trim()
    ? expandHomePath(env.CODEX_HOME.trim(), homeDir, platform)
    : (homeDir ? homePathMod.join(homeDir, '.codex') : '');

  const codexHomePathMod = resolvePathModule(undefined, rawCodexHome);
  const authJsonPath = rawCodexHome ? codexHomePathMod.join(rawCodexHome, 'auth.json') : '';
  const configTomlPath = rawCodexHome ? codexHomePathMod.join(rawCodexHome, 'config.toml') : '';

  const loginProbe = runLoginStatusProbe(options);
  const authJson = authJsonPath ? inspectAuthJsonDesensitized(authJsonPath, fsImpl) : { exists: false, authMode: null };
  const keyring = options.skipKeyring ? { checked: false, exists: false, service: null } : checkOsKeyringPresence({
    platform,
    execFileSync: options.execFileSync
  });

  let configSummary = {
    exists: false,
    model: '',
    reasoningEffort: '',
    profile: '',
    modelProvider: '',
    customEnvKey: '',
    hasCustomEnvKey: null
  };
  if (configTomlPath && fsImpl.existsSync(configTomlPath)) {
    try {
      const tomlText = fsImpl.readFileSync(configTomlPath, 'utf8');
      const parsed = parseCodexConfigToml(tomlText);
      const customEnvKey = parsed.modelProvider && parsed.providers[parsed.modelProvider]?.envKey
        ? parsed.providers[parsed.modelProvider].envKey
        : '';
      configSummary = {
        exists: true,
        model: parsed.model,
        reasoningEffort: parsed.reasoningEffort,
        profile: parsed.profile,
        modelProvider: parsed.modelProvider,
        customEnvKey,
        hasCustomEnvKey: customEnvKey ? Boolean(env[customEnvKey]) : null
      };
    } catch {
      configSummary.exists = true;
    }
  }

  // Presence booleans only — NEVER store or return values
  const envPresence = {
    CODEX_API_KEY: Boolean(env.CODEX_API_KEY),
    OPENAI_API_KEY: Boolean(env.OPENAI_API_KEY),
    OPENAI_BASE_URL: Boolean(env.OPENAI_BASE_URL),
    HTTP_PROXY: Boolean(env.HTTP_PROXY || env.http_proxy),
    HTTPS_PROXY: Boolean(env.HTTPS_PROXY || env.https_proxy),
    NO_PROXY: Boolean(env.NO_PROXY || env.no_proxy),
    NODE_EXTRA_CA_CERTS: Boolean(env.NODE_EXTRA_CA_CERTS)
  };

  const hasChatGptLogin = loginProbe.method === 'chatgpt'
    || (!loginProbe.supported && (authJson.authMode === 'chatgpt' || keyring.exists));
  const hasApiKeyEnv = envPresence.CODEX_API_KEY || envPresence.OPENAI_API_KEY;
  const hasCustomProviderAuth = Boolean(configSummary.modelProvider && configSummary.customEnvKey && configSummary.hasCustomEnvKey);

  const warnings = [];
  if (hasChatGptLogin && hasApiKeyEnv) {
    warnings.push({
      code: 'chatgpt_and_api_key_conflict',
      message: {
        'zh-CN': '检测到同时存在 ChatGPT 订阅登录态与 OPENAI_API_KEY/CODEX_API_KEY 环境变量，Codex 可能优先使用环境变量 API Key，请确认计费方式。',
        en: 'Both ChatGPT login and OPENAI_API_KEY/CODEX_API_KEY env var are present; Codex may prefer the API key env var.'
      }
    });
  }
  if (configSummary.modelProvider && configSummary.customEnvKey && !configSummary.hasCustomEnvKey) {
    warnings.push({
      code: 'missing_custom_provider_env_key',
      envKey: configSummary.customEnvKey,
      provider: configSummary.modelProvider,
      message: {
        'zh-CN': `config.toml 启用了自定义 provider "${configSummary.modelProvider}"，但环境变量 ${configSummary.customEnvKey} 未设置。`,
        en: `config.toml enables custom provider "${configSummary.modelProvider}", but env var ${configSummary.customEnvKey} is not set.`
      }
    });
  }

  let authMethod = 'none';
  if (hasCustomProviderAuth) authMethod = 'custom_provider';
  else if (loginProbe.authenticated) authMethod = loginProbe.method;
  else if (hasApiKeyEnv) authMethod = 'api_key';
  else if (authJson.exists || keyring.exists) authMethod = authJson.authMode || 'chatgpt';

  const authenticated = Boolean(
    loginProbe.authenticated || hasApiKeyEnv || hasCustomProviderAuth || authJson.exists || keyring.exists
  );

  return {
    ok: true,
    authenticated,
    authMethod,
    loginStatus: loginProbe.rawStatus,
    loginProbeSupported: loginProbe.supported,
    codexHome: rawCodexHome,
    hasAuthJson: authJson.exists,
    hasKeyring: keyring.exists,
    configSummary,
    envPresence,
    warnings
  };
}

module.exports = {
  parseCodexConfigToml,
  inspectAuthJsonDesensitized,
  checkOsKeyringPresence,
  runLoginStatusProbe,
  probeCodexAuth
};
