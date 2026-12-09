'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  redactSensitiveDiff,
  truncateDiffForPrompt,
  extractIssueIdFromBranch,
  inferScopeFromFiles,
  inferCommitTypeFromFiles,
  generateLocalCommitDraft,
  validateConventionalCommit,
  buildCommitMessagePrompt,
  cleanCommitMessageOutput,
  buildCommitModelCandidates,
  selectCommitModelCandidates
} = require('../src/commit-message');

test('commit-message: redactSensitiveDiff masks tokens, keys, and passwords', () => {
  const raw = [
    '+const tok = "ghp_1234567890abcdef1234567890";',
    '+const key = "sk-proj-abcdef1234567890xyz";',
    '+const auth = "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9";',
    '+password = "superSecret123"',
    '-----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAK\n-----END RSA PRIVATE KEY-----'
  ].join('\n');

  const redacted = redactSensitiveDiff(raw);
  assert.doesNotMatch(redacted, /ghp_1234567890/);
  assert.doesNotMatch(redacted, /sk-proj-abcdef/);
  assert.doesNotMatch(redacted, /eyJhbGciOi/);
  assert.doesNotMatch(redacted, /superSecret123/);
  assert.doesNotMatch(redacted, /MIIEpAIBAAK/);
  assert.match(redacted, /\[REDACTED\]/);
});

test('commit-message: truncateDiffForPrompt truncates cleanly within budget', () => {
  const longDiff = Array.from({ length: 200 }, (_, i) => `+line ${i} ${'x'.repeat(50)}`).join('\n');
  const out = truncateDiffForPrompt(longDiff, 500);
  assert.ok(out.length <= 530);
  assert.match(out, /\.\.\. \[truncated\]$/);
});

test('commit-message: 2A local deterministic draft infers scope, type, and branch issue ID', () => {
  assert.equal(extractIssueIdFromBranch('feat/agyd-132-delivery-bar'), 'AGYD-132');
  assert.equal(inferScopeFromFiles([
    { relPath: 'agy-daddy-plugin-viewer/src/node.js' },
    { relPath: 'agy-daddy-plugin-viewer/src/ui/git-review-panel.js' }
  ]), 'plugin-viewer');
  assert.equal(inferCommitTypeFromFiles([{ relPath: 'agy-daddy-plugin-viewer/test/a.test.js' }]), 'test');
  assert.equal(inferCommitTypeFromFiles([{ relPath: 'docs/guide.md' }]), 'docs');

  const draft = generateLocalCommitDraft({
    files: [
      { relPath: 'agy-daddy-plugin-viewer/src/node.js' },
      { relPath: 'agy-daddy-plugin-viewer/src/styles.js' }
    ],
    branch: 'feat/AGYD-132-viewer-delivery'
  });
  assert.equal(draft.type, 'feat');
  assert.equal(draft.scope, 'plugin-viewer');
  assert.match(draft.subject, /^feat\(plugin-viewer\): update node\.js and styles\.js \(AGYD-132\)$/);
  assert.equal(validateConventionalCommit(draft.message).valid, true);
});

test('commit-message: cleanCommitMessageOutput strips fences/chatter and rejects invalid output', () => {
  const fenced = 'Here is the commit message:\n```text\nfeat(viewer): add commit bar\n\n- mount bottom bar\n```';
  assert.equal(cleanCommitMessageOutput(fenced), 'feat(viewer): add commit bar\n\n- mount bottom bar');
  assert.equal(cleanCommitMessageOutput('Sure, I can help with that!'), '');
  assert.equal(cleanCommitMessageOutput('   '), '');
});

test('commit-message: buildCommitMessagePrompt includes sanitized diff and branch context', () => {
  const prompt = buildCommitMessagePrompt({
    files: [{ relPath: 'agy-daddy-plugin-viewer/src/node.js', status: 'M', additions: 10, deletions: 2 }],
    branch: 'feat/AGYD-132',
    diffText: '+const api_key = "sk-secret1234567890abcdef";',
    preferredType: 'feat'
  });
  assert.match(prompt, /AGYD-132/);
  assert.match(prompt, /agy-daddy-plugin-viewer\/src\/node\.js/);
  assert.doesNotMatch(prompt, /sk-secret1234567890abcdef/);
  assert.match(prompt, /\[REDACTED\]/);
});

test('commit-message: model candidate scoring prioritizes fast models and cross-family diversity', () => {
  const cands = buildCommitModelCandidates({
    defaultOverrideModelConfig: { modelOrAlias: { model: 'MODEL_CLAUDE_SONNET' } },
    clientModelConfigs: [
      { modelId: 'orch', label: 'Orchestrator', modelOrAlias: { model: 'MODEL_ORCH' }, quotaInfo: { remainingFraction: 1 } },
      { modelId: 'flash-low', label: 'Gemini Flash (Low)', modelOrAlias: { model: 'MODEL_FLASH_LOW' }, quotaInfo: { remainingFraction: 0.9 } },
      { modelId: 'flash-empty', label: 'Gemini Flash Lite', modelOrAlias: { model: 'MODEL_FLASH_EMPTY' }, quotaInfo: { remainingFraction: 0 } },
      { modelId: 'sonnet', label: 'Claude Sonnet', modelOrAlias: { model: 'MODEL_CLAUDE_SONNET' }, quotaInfo: { remainingFraction: 0.8 } }
    ]
  });
  assert.equal(cands[0].model, 'MODEL_FLASH_LOW');
  assert.ok(cands.some((c) => c.model === 'MODEL_CLAUDE_SONNET'));
  assert.equal(cands[cands.length - 1].model, 'MODEL_FLASH_EMPTY');

  const fallbackCands = selectCommitModelCandidates(
    [
      { model: 'MODEL_A', displayName: 'GPT Mini', remainingFraction: 1 },
      { model: 'MODEL_B', displayName: 'Gemini Flash Low', remainingFraction: 1 }
    ],
    null
  );
  assert.equal(fallbackCands[0].model, 'MODEL_B');
});
