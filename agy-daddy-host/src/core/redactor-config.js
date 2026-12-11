// @ts-check
'use strict';

const { getRedactionRulesPath } = require('./paths');
const { safeReadJsonSync, safeWriteJsonSync, withFileLockSync } = require('./storage');
const { validateRedactionRule } = require('./redactor');

function serializeRuleForDisk(rawRule) {
  const compiled = validateRedactionRule(rawRule);
  return {
    id: compiled.id,
    type: compiled.type,
    category: compiled.category,
    confidence: compiled.confidence,
    score: compiled.score,
    description: compiled.description,
    pattern: compiled.pattern.source,
    flags: compiled.pattern.flags,
    redactGroup: compiled.redactGroup,
    placeholder: compiled.placeholder,
    ...(rawRule?.overrideBuiltins ? { overrideBuiltins: true } : {}),
    source: 'user'
  };
}

function loadUserRedactionRules(options = {}) {
  const rulesPath = options.rulesPath || getRedactionRulesPath(options);
  const { data } = safeReadJsonSync(rulesPath, null, { quarantineCorrupt: false });
  const rawList = Array.isArray(data?.rules) ? data.rules : (Array.isArray(data) ? data : []);
  const valid = [];
  for (const item of rawList) {
    try {
      const compiled = validateRedactionRule({ ...item, source: 'user' });
      valid.push({
        id: compiled.id,
        type: compiled.type,
        category: compiled.category,
        confidence: compiled.confidence,
        score: compiled.score,
        description: compiled.description,
        pattern: compiled.pattern.source,
        flags: compiled.pattern.flags,
        redactGroup: compiled.redactGroup,
        placeholder: compiled.placeholder,
        source: 'user'
      });
    } catch {}
  }
  return valid;
}

function saveUserRedactionRules(rules = [], options = {}) {
  const rulesPath = options.rulesPath || getRedactionRulesPath(options);
  const serialized = [];
  const seen = new Set();
  for (const raw of Array.isArray(rules) ? rules : []) {
    const clean = serializeRuleForDisk(raw);
    if (seen.has(clean.id)) continue;
    seen.add(clean.id);
    serialized.push(clean);
  }
  const writeRes = withFileLockSync(rulesPath, () =>
    safeWriteJsonSync(rulesPath, { schemaVersion: 1, updatedAt: new Date().toISOString(), rules: serialized })
  );
  return { ...writeRes, rules: serialized };
}

function addUserRedactionRule(rawRule, options = {}) {
  const clean = serializeRuleForDisk(rawRule);
  const current = loadUserRedactionRules(options).filter((r) => r.id !== clean.id);
  current.push(clean);
  return saveUserRedactionRules(current, options);
}

function removeUserRedactionRule(ruleId, options = {}) {
  const id = String(ruleId || '').trim();
  const current = loadUserRedactionRules(options);
  const next = current.filter((r) => r.id !== id);
  const res = saveUserRedactionRules(next, options);
  return { ...res, removed: next.length < current.length };
}

module.exports = {
  serializeRuleForDisk,
  loadUserRedactionRules,
  saveUserRedactionRules,
  addUserRedactionRule,
  removeUserRedactionRule
};
