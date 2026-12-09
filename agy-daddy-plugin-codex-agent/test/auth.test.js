'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { parseCodexConfigToml, probeCodexAuth } = require('../src/auth');
const { formatProbeResult } = require('../src/node');

test('parseCodexConfigToml extracts model, reasoning effort, profile, and custom provider env_key', () => {
  const toml = `
model = "gpt-5.3-codex"
model_reasoning_effort = "high"
profile = "work"
model_provider = "azure_proxy"

[model_providers.azure_proxy]
name = "Azure Proxy"
base_url = "https://proxy.example.com/v1"
env_key = "AZURE_CODEX_KEY"

[profiles.work]
approval_policy = "on-request"
`;
  const parsed = parseCodexConfigToml(toml);
  assert.equal(parsed.model, 'gpt-5.3-codex');
  assert.equal(parsed.reasoningEffort, 'high');
  assert.equal(parsed.profile, 'work');
  assert.equal(parsed.modelProvider, 'azure_proxy');
  assert.equal(parsed.providers.azure_proxy.envKey, 'AZURE_CODEX_KEY');
  assert.deepEqual(parsed.profiles, ['work']);
});

test('probeCodexAuth detects login status, legacy fallback, keychain without -w, conflicts, and leaks zero secrets', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-auth-test-'));
  const sentinelJwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.SUPER_SECRET_TOKEN_DO_NOT_LEAK';
  const sentinelApiKey = 'sk-proj-SUPER_SECRET_API_KEY_99999';
  const sentinelCustomKey = 'custom-secret-key-88888';

  try {
    fs.writeFileSync(path.join(tmpDir, 'auth.json'), JSON.stringify({
      auth_mode: 'chatgpt',
      tokens: { access_token: sentinelJwt, refresh_token: 'refresh-secret-abc' },
      OPENAI_API_KEY: sentinelApiKey
    }));
    fs.writeFileSync(path.join(tmpDir, 'config.toml'), [
      'model_provider = "corp"',
      '[model_providers.corp]',
      'env_key = "CORP_CODEX_KEY"'
    ].join('\n'));

    // 1. Primary probe succeeds with ChatGPT + API Key conflict + missing custom env_key
    const secCalls = [];
    const res1 = probeCodexAuth({
      binPath: '/usr/local/bin/codex',
      platform: 'darwin',
      env: {
        CODEX_HOME: tmpDir,
        OPENAI_API_KEY: sentinelApiKey
      },
      execFileSync: (cmd, args) => {
        if (cmd === 'security') {
          secCalls.push(args);
          assert.ok(!args.includes('-w'), 'security command MUST NOT pass -w');
          return '';
        }
        if (cmd === '/usr/local/bin/codex' && args[0] === 'login' && args[1] === 'status') {
          return 'Logged in using ChatGPT\n';
        }
        throw new Error(`unexpected ${cmd}`);
      }
    });

    assert.equal(res1.authenticated, true);
    assert.equal(res1.authMethod, 'chatgpt');
    assert.equal(res1.hasAuthJson, true);
    assert.equal(res1.hasKeyring, true);
    assert.equal(res1.envPresence.OPENAI_API_KEY, true);
    assert.equal(res1.configSummary.modelProvider, 'corp');
    assert.equal(res1.configSummary.customEnvKey, 'CORP_CODEX_KEY');
    assert.equal(res1.configSummary.hasCustomEnvKey, false);
    assert.ok(res1.warnings.some((w) => w.code === 'chatgpt_and_api_key_conflict'));
    assert.ok(res1.warnings.some((w) => w.code === 'missing_custom_provider_env_key'));
    assert.ok(secCalls.length >= 1);

    // Zero leakage check across both raw auth result and formatted UI message
    const formatted = formatProbeResult({ found: true, resolvedPath: '/usr/local/bin/codex', version: '0.174.0' }, res1);
    const serialized = JSON.stringify({ res1, formatted });
    assert.ok(!serialized.includes(sentinelJwt), 'must never leak JWT token');
    assert.ok(!serialized.includes(sentinelApiKey), 'must never leak OPENAI_API_KEY');
    assert.ok(!serialized.includes('refresh-secret-abc'), 'must never leak refresh token');

    // 2. Legacy CLI fallback when `codex login status` is unsupported, plus custom provider env_key present
    const res2 = probeCodexAuth({
      binPath: '/usr/local/bin/codex',
      platform: 'linux',
      skipKeyring: true,
      env: {
        CODEX_HOME: tmpDir,
        CORP_CODEX_KEY: sentinelCustomKey
      },
      execFileSync: () => {
        const err = new Error('unknown subcommand login');
        err.stderr = 'error: unknown subcommand login';
        throw err;
      }
    });
    assert.equal(res2.loginProbeSupported, false);
    assert.equal(res2.authenticated, true);
    assert.equal(res2.authMethod, 'custom_provider');
    assert.equal(res2.configSummary.hasCustomEnvKey, true);
    assert.ok(!JSON.stringify(res2).includes(sentinelCustomKey), 'must never leak custom env key');

    // 3. Cross-platform CODEX_HOME tilde expansion on both darwin and win32
    const mockFsDarwin = {
      existsSync: (p) => p === '/Users/alice/.codex-alt/auth.json',
      readFileSync: () => JSON.stringify({ auth_mode: 'chatgpt' })
    };
    const resDarwinHome = probeCodexAuth({
      platform: 'darwin',
      homeDir: '/Users/alice',
      skipKeyring: true,
      fsImpl: mockFsDarwin,
      env: { CODEX_HOME: '~/.codex-alt' }
    });
    assert.equal(resDarwinHome.codexHome, '/Users/alice/.codex-alt');
    assert.equal(resDarwinHome.hasAuthJson, true);

    const mockFsWin = {
      existsSync: (p) => p === 'C:\\Users\\Alice\\.codex-alt\\auth.json',
      readFileSync: () => JSON.stringify({ auth_mode: 'chatgpt' })
    };
    const resWinHome = probeCodexAuth({
      platform: 'win32',
      homeDir: 'C:\\Users\\Alice',
      skipKeyring: true,
      fsImpl: mockFsWin,
      env: { CODEX_HOME: '~/.codex-alt' }
    });
    assert.equal(resWinHome.codexHome, 'C:\\Users\\Alice\\.codex-alt');
    assert.equal(resWinHome.hasAuthJson, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
