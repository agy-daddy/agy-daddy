'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT_DIR = path.resolve(__dirname, '..', '..');

const {
  stripJsComments,
  findSandboxEscapeViolations,
  checkCredentialSchemaFields,
  satisfiesMinNodeEngine,
  validatePluginLocaleParity,
  validateSettingsSchemaBilingual,
  validateWebPluginLocales,
  validateZhCnDictionaries,
  validateHostLocales,
  validateMonorepoI18nGate
} = require(path.join(ROOT_DIR, 'scripts', 'monorepo.js'));

test('monorepo verify:gates passes all 12 static and registry governance gates', () => {
  const res = spawnSync(process.execPath, [path.join(ROOT_DIR, 'scripts', 'monorepo.js'), 'gates'], {
    cwd: ROOT_DIR,
    encoding: 'utf8'
  });
  assert.equal(res.status, 0, `verify:gates failed:\n${res.stdout}\n${res.stderr}`);
  assert.match(res.stdout, /LICENSE file & package\.json license verified/);
  assert.match(res.stdout, /Isolated-world sandbox escape gate passed/);
  assert.match(res.stdout, /Credential redaction contract verified \(4 credential fields checked:/);
  assert.match(res.stdout, /accessPin/);
  assert.match(res.stdout, /tunnelToken/);
  assert.match(res.stdout, /botToken/);
  assert.match(res.stdout, /thinkingApiKey/);
  assert.match(res.stdout, /Web UI prebuilt bundles & engines\.node >=22\.4\.0 semver verified/);
  assert.match(res.stdout, /anchors\.json & registry\.json parity verified/);
  assert.match(res.stdout, /Repo-wide i18n gate passed/);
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

test('Gate 13: i18n static gate catches missing locale keys, empty strings, non-bilingual schemas, and plugin-web 10-locale drift', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agyd-i18n-gate-'));
  try {
    // 1. Missing zh-CN key
    const pMissingZh = path.join(tmp, 'p-missing-zh');
    fs.mkdirSync(path.join(pMissingZh, 'locales'), { recursive: true });
    fs.writeFileSync(path.join(pMissingZh, 'locales', 'en.json'), JSON.stringify({ hello: 'Hello', extra: 'Extra' }));
    fs.writeFileSync(path.join(pMissingZh, 'locales', 'zh-CN.json'), JSON.stringify({ hello: '你好' }));
    assert.throws(() => validatePluginLocaleParity(pMissingZh, 'p-missing-zh'), /zh-CN\.json missing key\(s\): extra/);

    // 2. Missing en key
    const pMissingEn = path.join(tmp, 'p-missing-en');
    fs.mkdirSync(path.join(pMissingEn, 'locales'), { recursive: true });
    fs.writeFileSync(path.join(pMissingEn, 'locales', 'en.json'), JSON.stringify({ hello: 'Hello' }));
    fs.writeFileSync(path.join(pMissingEn, 'locales', 'zh-CN.json'), JSON.stringify({ hello: '你好', onlyZh: '仅中文' }));
    assert.throws(() => validatePluginLocaleParity(pMissingEn, 'p-missing-en'), /en\.json missing key\(s\): onlyZh/);

    // 3. Empty string value
    const pEmpty = path.join(tmp, 'p-empty');
    fs.mkdirSync(path.join(pEmpty, 'locales'), { recursive: true });
    fs.writeFileSync(path.join(pEmpty, 'locales', 'en.json'), JSON.stringify({ hello: '   ' }));
    fs.writeFileSync(path.join(pEmpty, 'locales', 'zh-CN.json'), JSON.stringify({ hello: '你好' }));
    assert.throws(() => validatePluginLocaleParity(pEmpty, 'p-empty'), /empty value for key "hello"/);

    // 4. Non-bilingual settings.schema.json field
    assert.throws(
      () => validateSettingsSchemaBilingual({ fields: [{ key: 'mode', label: '模式', description: { 'zh-CN': '说明', en: 'Desc' } }] }, 'demo'),
      /field "mode\.label" must define non-empty zh-CN and en/
    );

    // 5. plugin-web 10-locale missing key
    const webDir = path.join(tmp, 'web-locales');
    fs.mkdirSync(webDir, { recursive: true });
    const webLocales = ['en', 'zh-CN', 'zh-TW', 'ja', 'ko', 'es', 'pt', 'fr', 'ru', 'it'];
    for (const loc of webLocales) {
      const varName = loc.replace(/-([a-z])/gi, (_, c) => c.toUpperCase());
      const body = loc === 'ja'
        ? `{ 'brand.title': 'Agy-Daddy' }`
        : `{ 'brand.title': 'Agy-Daddy', 'approvals.approve': 'Approve' }`;
      fs.writeFileSync(path.join(webDir, `${loc}.ts`), `import type { I18nMessages } from '../types';\nexport const ${varName}: I18nMessages = ${body};\n`);
    }
    assert.throws(() => validateWebPluginLocales(webDir), /ja\.ts missing key\(s\): approvals\.approve/);

    // 6. plugin-zh-cn empty dictionary
    const dictDir = path.join(tmp, 'zh-cn-data');
    fs.mkdirSync(dictDir, { recursive: true });
    for (const loc of ['zh-CN', 'zh-TW', 'ja', 'ko', 'es', 'pt', 'fr', 'ru', 'it']) {
      fs.writeFileSync(path.join(dictDir, `${loc}.json`), JSON.stringify({ exact: loc === 'ko' ? {} : { Hello: 'Hi' }, patterns: [] }));
    }
    assert.throws(() => validateZhCnDictionaries(dictDir), /ko\.json must contain a non-empty "exact" dictionary/);

    // 7. host 10-locale gate: passes when all 10 match, catches missing file, missing key, empty value, and placeholder mismatch
    const hostDir = path.join(tmp, 'host-locales');
    fs.mkdirSync(hostDir, { recursive: true });
    for (const loc of webLocales) {
      fs.writeFileSync(path.join(hostDir, `${loc}.json`), JSON.stringify({ greeting: 'Hi {name}' }));
    }
    assert.equal(validateHostLocales(hostDir), 10);

    // Placeholder mismatch
    fs.writeFileSync(path.join(hostDir, 'fr.json'), JSON.stringify({ greeting: 'Bonjour {user}' }));
    assert.throws(() => validateHostLocales(hostDir), /fr\.json placeholder mismatch for key "greeting"/);

    // Missing key
    fs.writeFileSync(path.join(hostDir, 'fr.json'), JSON.stringify({}));
    assert.throws(() => validateHostLocales(hostDir), /fr\.json missing key\(s\): greeting/);

    // Missing locale file
    fs.unlinkSync(path.join(hostDir, 'fr.json'));
    assert.throws(() => validateHostLocales(hostDir), /missing agy-daddy-host\/locales\/fr\.json/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Gate 13: validateMonorepoI18nGate validates real repo host 10 locales', () => {
  const summary = validateMonorepoI18nGate(path.resolve(__dirname, '..', '..'));
  assert.equal(summary.ok, true);
  assert.equal(summary.hostLocalesCount, 10);
});
