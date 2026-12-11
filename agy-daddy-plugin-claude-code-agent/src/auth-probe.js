// @ts-check
'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { expandHomePath, isWindowsBatchFile } = require('./runtime-probe');

const SECRET_PATTERNS = [
  /\bsk-ant-[A-Za-z0-9_-]{8,}\b/g,
  /\bsk-[A-Za-z0-9_-]{12,}\b/g,
  /\bBearer\s+[A-Za-z0-9._-]{8,}\b/gi,
  /\b(?:AKIA|ASIA)[A-Z0-9]{12,}\b/g,
  /([A-Za-z0-9_]*(?:API_KEY|AUTH_TOKEN|OAUTH_TOKEN|BEARER_TOKEN|SECRET|PASSWORD|PRIVATE_KEY)[A-Za-z0-9_]*\s*[:=]\s*)([^\s,;'"`]+)/gi
];

function redactAuthText(text) {
  let out = String(text || '');
  for (let i = 0; i < SECRET_PATTERNS.length; i += 1) {
    const re = SECRET_PATTERNS[i];
    if (i === SECRET_PATTERNS.length - 1) {
      out = out.replace(re, '$1[REDACTED]');
    } else {
      out = out.replace(re, '[REDACTED]');
    }
  }
  return out;
}

function isTruthyFlag(val) {
  const s = String(val || '').trim().toLowerCase();
  return s === '1' || s === 'true' || s === 'yes' || s === 'on';
}

function hasNonEmptyEnv(env, key) {
  return Boolean(env && typeof env[key] === 'string' && env[key].trim().length > 0);
}

function sanitizeSafeUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  try {
    const u = new URL(s);
    return `${u.protocol}//${u.host}${u.pathname === '/' ? '' : u.pathname}`;
  } catch {
    return '[invalid-url]';
  }
}

function fileExistsNonEmpty(filePath, fsImpl = fs) {
  try {
    const st = fsImpl.statSync(filePath);
    return { exists: st.isFile(), nonEmpty: st.isFile() && st.size > 0 };
  } catch {
    return { exists: false, nonEmpty: false };
  }
}

function readClaudeSettingsMeta(settingsPath, fsImpl = fs) {
  try {
    if (!fsImpl.existsSync(settingsPath)) {
      return { exists: false, hasApiKeyHelper: false, envKeys: [] };
    }
    const raw = fsImpl.readFileSync(settingsPath, 'utf8');
    const parsed = JSON.parse(raw);
    const hasApiKeyHelper = typeof parsed?.apiKeyHelper === 'string' && parsed.apiKeyHelper.trim().length > 0;
    const envKeys = parsed?.env && typeof parsed.env === 'object' && !Array.isArray(parsed.env)
      ? Object.keys(parsed.env).filter((k) => typeof parsed.env[k] === 'string' && parsed.env[k].trim().length > 0)
      : [];
    return { exists: true, hasApiKeyHelper, envKeys };
  } catch {
    return { exists: true, hasApiKeyHelper: false, envKeys: [], parseError: true };
  }
}

function checkMacKeychainExists(options = {}) {
  const platform = options.platform || process.platform;
  if (platform !== 'darwin') {
    return { checked: false, exists: false };
  }
  const execImpl = options.execFileSync || execFileSync;
  try {
    // Strictly omit -w so Keychain password/token is never read or exposed.
    execImpl('security', ['find-generic-password', '-s', 'Claude Code-credentials'], {
      timeout: 2000,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    });
    return { checked: true, exists: true };
  } catch {
    return { checked: true, exists: false };
  }
}

function runClaudeAuthStatusProbe(options = {}) {
  const claudePath = typeof options.claudePath === 'string' ? options.claudePath.trim() : '';
  if (!claudePath) {
    return { supported: false, available: false, loggedIn: false, reason: 'cli_not_found' };
  }
  const execImpl = options.execFileSync || execFileSync;
  const target = options.target === 'wsl' ? 'wsl' : 'native';
  const wslDistro = typeof options.wslDistro === 'string' ? options.wslDistro.trim() : '';
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 4000;

  try {
    let stdout = '';
    if (target === 'wsl') {
      const escaped = claudePath.replace(/'/g, "'\\''");
      const wslArgs = [];
      if (wslDistro) wslArgs.push('-d', wslDistro);
      wslArgs.push('sh', '-lc', `'${escaped}' auth status --json 2>&1 || '${escaped}' auth status 2>&1`);
      stdout = execImpl('wsl.exe', wslArgs, {
        timeout: timeoutMs,
        encoding: 'utf8',
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      });
    } else {
      const env = options.env || process.env;
      const platform = options.platform || process.platform;
      const isWinBatch = platform === 'win32' && isWindowsBatchFile(claudePath);
      const execCmd = isWinBatch ? (env.ComSpec || 'cmd.exe') : claudePath;
      const execArgs = isWinBatch ? ['/d', '/c', claudePath, 'auth', 'status'] : ['auth', 'status'];
      stdout = execImpl(execCmd, execArgs, {
        timeout: timeoutMs,
        encoding: 'utf8',
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env
      });
    }

    const trimmed = String(stdout || '').trim();
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed);
        return {
          supported: true,
          available: true,
          loggedIn: Boolean(parsed.loggedIn ?? parsed.authenticated ?? parsed.isAuthenticated),
          authMethod: typeof parsed.authMethod === 'string' ? redactAuthText(parsed.authMethod) : null,
          apiProvider: typeof parsed.apiProvider === 'string' ? redactAuthText(parsed.apiProvider) : null,
          subscriptionType: typeof parsed.subscriptionType === 'string' ? redactAuthText(parsed.subscriptionType) : null,
          configDirectory: typeof parsed.configDirectory === 'string' ? parsed.configDirectory : null,
          expiresAt: typeof parsed.expiresAt === 'string' ? parsed.expiresAt : null,
          reason: null
        };
      } catch {
        // Fall through to text parsing
      }
    }

    const lower = trimmed.toLowerCase();
    if (lower.includes('unknown command') || lower.includes('unrecognized') || lower.includes('unknown option')) {
      return { supported: false, available: true, loggedIn: false, reason: 'legacy_cli_unsupported' };
    }
    const loggedIn = /\b(logged in|authenticated)\b/i.test(trimmed) && !/\bnot logged in\b/i.test(trimmed);
    return {
      supported: true,
      available: true,
      loggedIn,
      authMethod: null,
      apiProvider: null,
      subscriptionType: null,
      configDirectory: null,
      expiresAt: null,
      summary: redactAuthText(trimmed.split(/\r?\n/)[0] || ''),
      reason: null
    };
  } catch (err) {
    const errText = redactAuthText(`${err?.stdout || ''}\n${err?.stderr || ''}\n${err?.message || ''}`);
    const lower = errText.toLowerCase();
    if (lower.includes('unknown command') || lower.includes('unrecognized') || lower.includes('unknown option')) {
      return { supported: false, available: true, loggedIn: false, reason: 'legacy_cli_unsupported' };
    }
    if (err?.code === 'ETIMEDOUT') {
      return { supported: false, available: true, loggedIn: false, reason: 'probe_timeout' };
    }
    if (lower.includes('not logged in') || lower.includes('unauthenticated')) {
      return { supported: true, available: true, loggedIn: false, reason: 'not_logged_in' };
    }
    return {
      supported: false,
      available: true,
      loggedIn: false,
      reason: 'probe_failed',
      summary: errText.split(/\r?\n/).find(Boolean)?.slice(0, 120) || 'probe failed'
    };
  }
}

function collectEnvChannelStatus(env = process.env, homeDir = os.homedir(), fsImpl = fs) {
  const direct = {
    anthropicApiKey: hasNonEmptyEnv(env, 'ANTHROPIC_API_KEY'),
    anthropicAuthToken: hasNonEmptyEnv(env, 'ANTHROPIC_AUTH_TOKEN'),
    anthropicBaseUrl: sanitizeSafeUrl(env.ANTHROPIC_BASE_URL),
    anthropicCustomHeaders: hasNonEmptyEnv(env, 'ANTHROPIC_CUSTOM_HEADERS')
  };
  const oauth = {
    claudeCodeOauthToken: hasNonEmptyEnv(env, 'CLAUDE_CODE_OAUTH_TOKEN')
  };
  const awsCreds = homeDir
    ? fileExistsNonEmpty(path.join(homeDir, '.aws', 'credentials'), fsImpl)
    : { exists: false, nonEmpty: false };
  const bedrock = {
    enabled: isTruthyFlag(env.CLAUDE_CODE_USE_BEDROCK),
    awsRegion: hasNonEmptyEnv(env, 'AWS_REGION') ? env.AWS_REGION.trim() : (hasNonEmptyEnv(env, 'AWS_DEFAULT_REGION') ? env.AWS_DEFAULT_REGION.trim() : null),
    awsProfile: hasNonEmptyEnv(env, 'AWS_PROFILE') ? env.AWS_PROFILE.trim() : null,
    awsAccessKeyId: hasNonEmptyEnv(env, 'AWS_ACCESS_KEY_ID'),
    awsBearerTokenBedrock: hasNonEmptyEnv(env, 'AWS_BEARER_TOKEN_BEDROCK'),
    awsCredentialsFile: awsCreds.nonEmpty
  };

  const gacPath = hasNonEmptyEnv(env, 'GOOGLE_APPLICATION_CREDENTIALS')
    ? expandHomePath(env.GOOGLE_APPLICATION_CREDENTIALS, homeDir)
    : '';
  const adcPath = homeDir
    ? path.join(homeDir, '.config', 'gcloud', 'application_default_credentials.json')
    : '';
  const vertex = {
    enabled: isTruthyFlag(env.CLAUDE_CODE_USE_VERTEX),
    projectId: hasNonEmptyEnv(env, 'ANTHROPIC_VERTEX_PROJECT_ID') ? env.ANTHROPIC_VERTEX_PROJECT_ID.trim() : null,
    region: hasNonEmptyEnv(env, 'CLOUD_ML_REGION') ? env.CLOUD_ML_REGION.trim() : null,
    googleApplicationCredentials: gacPath ? fileExistsNonEmpty(gacPath, fsImpl).exists : false,
    adcFile: adcPath ? fileExistsNonEmpty(adcPath, fsImpl).nonEmpty : false
  };

  const foundry = {
    enabled: isTruthyFlag(env.CLAUDE_CODE_USE_FOUNDRY),
    resource: hasNonEmptyEnv(env, 'ANTHROPIC_FOUNDRY_RESOURCE') ? env.ANTHROPIC_FOUNDRY_RESOURCE.trim() : null,
    baseUrl: sanitizeSafeUrl(env.ANTHROPIC_FOUNDRY_BASE_URL),
    apiKey: hasNonEmptyEnv(env, 'ANTHROPIC_FOUNDRY_API_KEY')
  };

  const overrides = {
    claudeConfigDir: hasNonEmptyEnv(env, 'CLAUDE_CONFIG_DIR') ? env.CLAUDE_CONFIG_DIR.trim() : null,
    claudeCodeExecutable: hasNonEmptyEnv(env, 'CLAUDE_CODE_EXECUTABLE') ? env.CLAUDE_CODE_EXECUTABLE.trim() : null,
    anthropicModel: hasNonEmptyEnv(env, 'ANTHROPIC_MODEL') ? env.ANTHROPIC_MODEL.trim() : null,
    httpProxy: Boolean(sanitizeSafeUrl(env.HTTP_PROXY || env.http_proxy)),
    httpsProxy: Boolean(sanitizeSafeUrl(env.HTTPS_PROXY || env.https_proxy)),
    noProxy: hasNonEmptyEnv(env, 'NO_PROXY') || hasNonEmptyEnv(env, 'no_proxy'),
    nodeExtraCaCerts: hasNonEmptyEnv(env, 'NODE_EXTRA_CA_CERTS')
  };

  return { direct, oauth, bedrock, vertex, foundry, overrides };
}

function probeClaudeAuth(options = {}) {
  const platform = options.platform || process.platform;
  const env = options.env && typeof options.env === 'object' ? options.env : process.env;
  const fsImpl = options.fsImpl || fs;
  const homeDir = options.homeDir !== undefined
    ? options.homeDir
    : (env.HOME || env.USERPROFILE || os.homedir());

  const configDir = hasNonEmptyEnv(env, 'CLAUDE_CONFIG_DIR')
    ? expandHomePath(env.CLAUDE_CONFIG_DIR, homeDir)
    : (homeDir ? path.join(homeDir, '.claude') : '');

  const authStatus = runClaudeAuthStatusProbe(options);
  const channels = collectEnvChannelStatus(env, homeDir, fsImpl);

  const settingsJson = configDir
    ? readClaudeSettingsMeta(path.join(configDir, 'settings.json'), fsImpl)
    : { exists: false, hasApiKeyHelper: false, envKeys: [] };
  const settingsLocalJson = configDir
    ? readClaudeSettingsMeta(path.join(configDir, 'settings.local.json'), fsImpl)
    : { exists: false, hasApiKeyHelper: false, envKeys: [] };
  const credentialsFile = configDir
    ? fileExistsNonEmpty(path.join(configDir, '.credentials.json'), fsImpl)
    : { exists: false, nonEmpty: false };
  const keychain = checkMacKeychainExists({ platform, execFileSync: options.execFileSync });

  const settingsEnvKeys = new Set([...settingsJson.envKeys, ...settingsLocalJson.envKeys]);
  const hasApiKeyOrToken = channels.direct.anthropicApiKey
    || channels.direct.anthropicAuthToken
    || channels.oauth.claudeCodeOauthToken
    || settingsEnvKeys.has('ANTHROPIC_API_KEY')
    || settingsEnvKeys.has('ANTHROPIC_AUTH_TOKEN')
    || settingsEnvKeys.has('CLAUDE_CODE_OAUTH_TOKEN')
    || settingsJson.hasApiKeyHelper
    || settingsLocalJson.hasApiKeyHelper;

  const hasOAuthLogin = authStatus.loggedIn || keychain.exists || credentialsFile.nonEmpty;

  const activeCloudSwitches = [];
  if (channels.bedrock.enabled) activeCloudSwitches.push('Bedrock');
  if (channels.vertex.enabled) activeCloudSwitches.push('Vertex');
  if (channels.foundry.enabled) activeCloudSwitches.push('Foundry');

  const conflicts = [];
  if (hasApiKeyOrToken && hasOAuthLogin) {
    conflicts.push({
      code: 'API_KEY_OVERRIDES_OAUTH',
      'zh-CN': '检测到同时存在 API Key / Auth Token 环境变量（或 settings 配置）与 OAuth 订阅登录；Claude Code 将优先使用 API Key / Auth Token，可能产生按量计费而非订阅额度。',
      en: 'Both API Key/Auth Token and OAuth subscription login are present; Claude Code gives precedence to API Key/Auth Token, which may bill usage instead of your subscription.'
    });
  }
  if (activeCloudSwitches.length > 1) {
    conflicts.push({
      code: 'MULTIPLE_CLOUD_PROVIDERS',
      'zh-CN': `检测到多个云端开关同时启用（${activeCloudSwitches.join(' / ')}），存在通道冲突风险，请只保留一个云端提供商开关。`,
      en: `Multiple cloud provider flags enabled simultaneously (${activeCloudSwitches.join(' / ')}); keep only one provider enabled to avoid routing conflicts.`
    });
  }

  let effectiveChannel = 'unconfigured';
  if (activeCloudSwitches.length > 0) {
    effectiveChannel = activeCloudSwitches[0].toLowerCase();
  } else if (channels.direct.anthropicApiKey || settingsEnvKeys.has('ANTHROPIC_API_KEY')) {
    effectiveChannel = channels.direct.anthropicBaseUrl ? 'gateway-api-key' : 'anthropic-api-key';
  } else if (channels.direct.anthropicAuthToken || settingsEnvKeys.has('ANTHROPIC_AUTH_TOKEN')) {
    effectiveChannel = channels.direct.anthropicBaseUrl ? 'gateway-auth-token' : 'anthropic-auth-token';
  } else if (channels.oauth.claudeCodeOauthToken || settingsEnvKeys.has('CLAUDE_CODE_OAUTH_TOKEN')) {
    effectiveChannel = 'oauth-token-env';
  } else if (settingsJson.hasApiKeyHelper || settingsLocalJson.hasApiKeyHelper) {
    effectiveChannel = 'api-key-helper';
  } else if (hasOAuthLogin) {
    effectiveChannel = 'oauth-subscription';
  }

  const authenticated = effectiveChannel !== 'unconfigured';

  return {
    ok: true,
    authenticated,
    effectiveChannel,
    authStatus,
    channels,
    localConfig: {
      configDir: configDir || null,
      settingsJson,
      settingsLocalJson,
      credentialsFile,
      keychain
    },
    conflicts
  };
}

module.exports = {
  redactAuthText,
  runClaudeAuthStatusProbe,
  collectEnvChannelStatus,
  probeClaudeAuth
};
