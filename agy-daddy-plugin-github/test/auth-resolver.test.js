'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  AuthResolver,
  parseGitHubSlugFromRemoteUrl
} = require('../src/auth-resolver');

function createMemoryStorage() {
  const files = new Map();
  return {
    files,
    async readJson(name, fallback) {
      return files.has(name) ? JSON.parse(files.get(name)) : fallback;
    },
    async writeJson(name, data) {
      files.set(name, JSON.stringify(data, null, 2));
    }
  };
}

test('parseGitHubSlugFromRemoteUrl handles ssh, https, and git+ssh URLs', () => {
  assert.equal(parseGitHubSlugFromRemoteUrl('git@github.com:agy-daddy/agy-daddy.git'), 'agy-daddy/agy-daddy');
  assert.equal(parseGitHubSlugFromRemoteUrl('https://github.com/agy-daddy/agy-daddy.git'), 'agy-daddy/agy-daddy');
  assert.equal(parseGitHubSlugFromRemoteUrl('ssh://git@github.com/octocat/hello-world.git'), 'octocat/hello-world');
  assert.equal(parseGitHubSlugFromRemoteUrl('https://gitlab.com/a/b.git'), '');
});

test('AuthResolver routes per-project gh, pat+keychain, pat+env, and never persists PAT plaintext', async () => {
  const storage = createMemoryStorage();
  const secrets = new Map();
  const keychainStore = {
    async getSecret(ref) { return secrets.get(ref) || null; },
    async setSecret(ref, val) { secrets.set(ref, val); },
    async deleteSecret(ref) { secrets.delete(ref); },
    async hasSecret(ref) { return secrets.has(ref); }
  };

  let settings = { defaultMode: 'gh', defaultPatSource: 'keychain', defaultEnvVar: 'GITHUB_TOKEN' };
  const resolver = new AuthResolver({
    storage,
    getSettings: () => settings,
    keychainStore,
    env: {
      GITHUB_TOKEN: 'ghp_default_env_token',
      GH_PAT_WORK: 'ghp_work_custom_env_token'
    }
  });

  const savedKc = await resolver.saveProject({
    repoPath: '/tmp/repo-kc',
    repo: 'org/repo-kc',
    mode: 'pat',
    patSource: 'keychain',
    pat: 'ghp_should_be_stripped_from_storage'
  });
  await keychainStore.setSecret(savedKc.keyRef, 'ghp_keychain_secret_val');

  await resolver.saveProject({
    repoPath: '/tmp/repo-env',
    repo: 'org/repo-env',
    mode: 'pat',
    patSource: 'env',
    envVar: 'GH_PAT_WORK'
  });

  await resolver.saveProject({
    repoPath: '/tmp/repo-gh',
    repo: 'org/repo-gh',
    mode: 'gh'
  });

  // Verify storage JSON never contains plaintext PAT
  const rawStored = storage.files.get('projects.json');
  assert.equal(rawStored.includes('ghp_should_be_stripped_from_storage'), false);
  assert.equal(rawStored.includes('ghp_keychain_secret_val'), false);
  assert.equal(rawStored.includes('ghp_work_custom_env_token'), false);

  const authKc = await resolver.resolveAuth({ repoPath: '/tmp/repo-kc' });
  assert.equal(authKc.mode, 'pat');
  assert.equal(authKc.source, 'keychain');
  assert.equal(authKc.token, 'ghp_keychain_secret_val');
  assert.equal(authKc.repo, 'org/repo-kc');

  const authEnv = await resolver.resolveAuth({ repoPath: '/tmp/repo-env' });
  assert.equal(authEnv.mode, 'pat');
  assert.equal(authEnv.source, 'env');
  assert.equal(authEnv.token, 'ghp_work_custom_env_token');

  const authGh = await resolver.resolveAuth({ repoPath: '/tmp/repo-gh' });
  assert.equal(authGh.mode, 'gh');
  assert.equal(authGh.source, 'gh');
  assert.equal(authGh.token, null);

  // Missing env var throws PAT_MISSING
  await resolver.saveProject({
    repoPath: '/tmp/repo-missing-env',
    repo: 'org/missing',
    mode: 'pat',
    patSource: 'env',
    envVar: 'NON_EXISTENT_GH_PAT'
  });
  await assert.rejects(
    () => resolver.resolveAuth({ repoPath: '/tmp/repo-missing-env' }),
    (err) => err.code === 'PAT_MISSING'
  );
});

test('AuthResolver auto-derives owner/repo from .git/config when repo param is omitted', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-gh-test-'));
  try {
    fs.mkdirSync(path.join(tmpDir, '.git'));
    fs.writeFileSync(
      path.join(tmpDir, '.git', 'config'),
      '[remote "origin"]\n\turl = git@github.com:agy-daddy/agy-daddy.git\n',
      'utf8'
    );
    const resolver = new AuthResolver({
      storage: createMemoryStorage(),
      getSettings: () => ({ defaultMode: 'gh' }),
      keychainStore: { getSecret: async () => null }
    });
    const slug = await resolver.resolveRepoSlug({ repoPath: tmpDir });
    assert.equal(slug, 'agy-daddy/agy-daddy');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
