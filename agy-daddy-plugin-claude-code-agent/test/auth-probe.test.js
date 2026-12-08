'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { probeClaudeAuth, redactAuthText } = require('../src/auth-probe');

test('redactAuthText strips API keys, bearer tokens, and AWS keys', () => {
  const raw = 'ANTHROPIC_API_KEY=sk-ant-api03-SECRETVALUE123456 Bearer eyJhbGciOiJIUzI1NiJ9.abcdef AKIA1234567890ABCDEF';
  const redacted = redactAuthText(raw);
  assert.doesNotMatch(redacted, /SECRETVALUE123456/);
  assert.doesNotMatch(redacted, /eyJhbGciOiJIUzI1NiJ9/);
  assert.doesNotMatch(redacted, /AKIA1234567890ABCDEF/);
  assert.match(redacted, /\[REDACTED\]/);
});

test('probeClaudeAuth handles claude auth status success, failure, and legacy CLI fallback', () => {
  const okRes = probeClaudeAuth({
    platform: 'linux',
    claudePath: '/usr/local/bin/claude',
    env: {},
    homeDir: '/tmp/nonexistent-home',
    execFileSync(cmd, args) {
      assert.equal(cmd, '/usr/local/bin/claude');
      assert.deepEqual(args, ['auth', 'status']);
      return JSON.stringify({
        loggedIn: true,
        authMethod: 'claude.ai',
        apiProvider: 'firstParty',
        subscriptionType: 'max',
        configDirectory: '/home/alice/.claude'
      });
    }
  });
  assert.equal(okRes.authenticated, true);
  assert.equal(okRes.effectiveChannel, 'oauth-subscription');
  assert.equal(okRes.authStatus.supported, true);
  assert.equal(okRes.authStatus.loggedIn, true);
  assert.equal(okRes.authStatus.subscriptionType, 'max');

  const legacyRes = probeClaudeAuth({
    platform: 'linux',
    claudePath: '/usr/local/bin/claude',
    env: { ANTHROPIC_API_KEY: 'sk-ant-super-secret-value-9999' },
    homeDir: '/tmp/nonexistent-home',
    execFileSync() {
      const err = new Error('error: unknown command auth');
      err.stderr = 'error: unknown command auth';
      throw err;
    }
  });
  assert.equal(legacyRes.authStatus.supported, false);
  assert.equal(legacyRes.authStatus.reason, 'legacy_cli_unsupported');
  assert.equal(legacyRes.authenticated, true);
  assert.equal(legacyRes.effectiveChannel, 'anthropic-api-key');
  assert.doesNotMatch(JSON.stringify(legacyRes), /sk-ant-super-secret-value-9999/);
});

test('probeClaudeAuth detects Bedrock, Vertex, Foundry, settings.json, .credentials.json, and Keychain without -w', () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-auth-home-'));
  try {
    const claudeDir = path.join(tmpHome, '.claude');
    const awsDir = path.join(tmpHome, '.aws');
    const gcloudDir = path.join(tmpHome, '.config', 'gcloud');
    fs.mkdirSync(claudeDir, { recursive: true });
    fs.mkdirSync(awsDir, { recursive: true });
    fs.mkdirSync(gcloudDir, { recursive: true });

    fs.writeFileSync(path.join(claudeDir, 'settings.json'), JSON.stringify({
      apiKeyHelper: '/usr/local/bin/get-key.sh',
      env: { ANTHROPIC_AUTH_TOKEN: 'secret-token-should-never-appear' }
    }));
    fs.writeFileSync(path.join(claudeDir, '.credentials.json'), '{"claudeAiOauth":{"accessToken":"secret-oauth-xyz"}}');
    fs.writeFileSync(path.join(awsDir, 'credentials'), '[default]\naws_access_key_id=AKIA0000000000000000\n');
    fs.writeFileSync(path.join(gcloudDir, 'application_default_credentials.json'), '{"type":"authorized_user"}');

    const seenCommands = [];
    const res = probeClaudeAuth({
      platform: 'darwin',
      claudePath: '',
      homeDir: tmpHome,
      env: {
        CLAUDE_CODE_USE_BEDROCK: '1',
        AWS_REGION: 'us-east-1',
        CLAUDE_CODE_USE_VERTEX: 'true',
        ANTHROPIC_VERTEX_PROJECT_ID: 'proj-123',
        CLOUD_ML_REGION: 'us-east5',
        CLAUDE_CODE_USE_FOUNDRY: '1',
        ANTHROPIC_FOUNDRY_RESOURCE: 'my-foundry',
        ANTHROPIC_FOUNDRY_API_KEY: 'foundry-secret-key-abc'
      },
      execFileSync(cmd, args) {
        seenCommands.push({ cmd, args });
        if (cmd === 'security') {
          assert.ok(!args.includes('-w'), 'Keychain probe must NEVER pass -w');
          return 'keychain: "/Users/test/Library/Keychains/login.keychain-db"';
        }
        return '';
      }
    });

    assert.equal(seenCommands.length, 1);
    assert.equal(seenCommands[0].cmd, 'security');
    assert.equal(res.localConfig.keychain.exists, true);
    assert.equal(res.localConfig.credentialsFile.nonEmpty, true);
    assert.equal(res.localConfig.settingsJson.hasApiKeyHelper, true);
    assert.deepEqual(res.localConfig.settingsJson.envKeys, ['ANTHROPIC_AUTH_TOKEN']);
    assert.equal(res.channels.bedrock.awsCredentialsFile, true);
    assert.equal(res.channels.vertex.adcFile, true);
    assert.equal(res.channels.foundry.apiKey, true);
    assert.ok(res.conflicts.some((c) => c.code === 'API_KEY_OVERRIDES_OAUTH'));
    assert.ok(res.conflicts.some((c) => c.code === 'MULTIPLE_CLOUD_PROVIDERS'));

    const serialized = JSON.stringify(res);
    assert.doesNotMatch(serialized, /secret-token-should-never-appear/);
    assert.doesNotMatch(serialized, /secret-oauth-xyz/);
    assert.doesNotMatch(serialized, /foundry-secret-key-abc/);
    assert.doesNotMatch(serialized, /AKIA0000000000000000/);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});
