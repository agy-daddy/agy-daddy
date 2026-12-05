'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT_DIR = path.resolve(__dirname, '..', '..');

const {
  stripJsComments,
  findSandboxEscapeViolations,
  checkCredentialSchemaFields,
  satisfiesMinNodeEngine
} = require(path.join(ROOT_DIR, 'scripts', 'monorepo.js'));

test('monorepo verify:gates passes all 12 static and registry governance gates', () => {
  const res = spawnSync(process.execPath, [path.join(ROOT_DIR, 'scripts', 'monorepo.js'), 'gates'], {
    cwd: ROOT_DIR,
    encoding: 'utf8'
  });
  assert.equal(res.status, 0, `verify:gates failed:\n${res.stdout}\n${res.stderr}`);
  assert.match(res.stdout, /LICENSE file & package\.json license verified/);
  assert.match(res.stdout, /Isolated-world sandbox escape gate passed/);
  assert.match(res.stdout, /Credential redaction contract verified \(3 credential fields checked:/);
  assert.match(res.stdout, /accessPin/);
  assert.match(res.stdout, /tunnelToken/);
  assert.match(res.stdout, /thinkingApiKey/);
  assert.match(res.stdout, /Web UI prebuilt bundles & engines\.node >=22\.4\.0 semver verified/);
});

test('all publishable packages have non-empty LICENSE and matching package.json license', () => {
  const dirs = [
    'agy-daddy-host',
    'agy-daddy-registry',
    ...fs.readdirSync(ROOT_DIR).filter((d) => d.startsWith('agy-daddy-plugin-'))
  ];
  for (const dir of dirs) {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, dir, 'package.json'), 'utf8'));
    const lic = fs.readFileSync(path.join(ROOT_DIR, dir, 'LICENSE'), 'utf8');
    assert.ok(pkg.license && pkg.license.trim(), `${dir}/package.json missing license`);
    assert.ok(lic.trim().length > 20, `${dir}/LICENSE must not be empty`);
  }
});

test('Gate 10: blocks real isolated-world escapes while ignoring comments and non-Electron identifiers', () => {
  assert.ok(findSandboxEscapeViolations('const t = window.__APP_CONFIG__.csrfToken;').length > 0);
  assert.ok(findSandboxEscapeViolations('Object.keys(el).find((k) => k.startsWith("__reactFiber$"))').length > 0);
  assert.ok(findSandboxEscapeViolations('Object.keys(el).find((k) => k.startsWith("__reactProps$"))').length > 0);
  assert.ok(findSandboxEscapeViolations("const { ipcRenderer } = require('electron');").length > 0);
  assert.ok(findSandboxEscapeViolations('window.ipcRenderer.invoke("secret")').length > 0);
  assert.ok(findSandboxEscapeViolations('ipcRenderer.send("channel", data);').length > 0);

  // Comments mentioning ipcRenderer or __APP_CONFIG__ and non-Electron contract labels must not false-positive
  assert.deepEqual(
    findSandboxEscapeViolations('// Note: isolated world cannot touch ipcRenderer or window.__APP_CONFIG__\nconst contract = { ipcRendererBridge: false };'),
    []
  );
  assert.equal(stripJsComments('const a = 1; /* __APP_CONFIG__ */ // ipcRenderer.send()').includes('ipcRenderer'), false);
});

test('Gate 11: inspects both fields[] (agy-daddy schema format) and properties{} for credential redaction', () => {
  const validFieldsSchema = {
    fields: [
      { key: 'accessPin', type: 'string', secret: true, writeOnly: true },
      { key: 'tunnelToken', type: 'string', secret: true, writeOnly: true },
      { key: 'secretGuardEnabled', type: 'boolean', default: true }
    ]
  };
  const validRes = checkCredentialSchemaFields(validFieldsSchema);
  assert.deepEqual(validRes.checked, ['accessPin', 'tunnelToken']);
  assert.deepEqual(validRes.violations, []);

  const badFieldsSchema = {
    fields: [
      { key: 'accessPin', type: 'string', secret: true },
      { key: 'apiKey', type: 'string' }
    ]
  };
  const badRes = checkCredentialSchemaFields(badFieldsSchema);
  assert.deepEqual(badRes.checked, ['accessPin', 'apiKey']);
  assert.deepEqual(badRes.violations, ['accessPin', 'apiKey']);

  const badPropsSchema = {
    properties: {
      webhookSecret: { type: 'string', writeOnly: true }
    }
  };
  const propsRes = checkCredentialSchemaFields(badPropsSchema);
  assert.deepEqual(propsRes.checked, ['webhookSecret']);
  assert.deepEqual(propsRes.violations, ['webhookSecret']);
});

test('Gate 12: enforces semver lower bound >=22.4.0 instead of substring matching', () => {
  assert.equal(satisfiesMinNodeEngine('>=22.4.0'), true);
  assert.equal(satisfiesMinNodeEngine('>=22.4.0 <25.0.0'), true);
  assert.equal(satisfiesMinNodeEngine('>=22.10.0'), true);
  assert.equal(satisfiesMinNodeEngine('>=23.0.0'), true);
  assert.equal(satisfiesMinNodeEngine('^22.4.0'), true);
  assert.equal(satisfiesMinNodeEngine('>=22.4.0 || >=24.0.0'), true);

  assert.equal(satisfiesMinNodeEngine('>=1.22.4.0'), false);
  assert.equal(satisfiesMinNodeEngine('>=22.3.9'), false);
  assert.equal(satisfiesMinNodeEngine('>=20.0.0'), false);
  assert.equal(satisfiesMinNodeEngine('>=22'), false);
  assert.equal(satisfiesMinNodeEngine('>=22.4.0 || >=20.0.0'), false);
  assert.equal(satisfiesMinNodeEngine('*'), false);
  assert.equal(satisfiesMinNodeEngine(''), false);
  assert.equal(satisfiesMinNodeEngine(undefined), false);
});
