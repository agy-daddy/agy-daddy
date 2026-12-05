'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT_DIR = path.resolve(__dirname, '..', '..');

async function loadAblationModule() {
  return import(pathToFileURL(path.join(ROOT_DIR, 'scripts', 'experiments', 'run-ablation.mjs')).href);
}

async function loadJudgeModule() {
  return import(pathToFileURL(path.join(ROOT_DIR, 'scripts', 'experiments', 'run-judge.mjs')).href);
}

test('parseTranscriptContent only counts real read_file/slice tool calls and ignores SYSTEM_MESSAGE filenames', async () => {
  const { parseTranscriptContent } = await loadAblationModule();
  const wsDir = '/var/folders/test-run/A-r1';
  const jsonl = [
    JSON.stringify({
      step_index: 1,
      type: 'SYSTEM_MESSAGE',
      content: 'Workspace files: AGENTS.md, CONTRIBUTING.md, .agents/skills/vm-ui-verification/SKILL.md, docs/guides/contributing.md'
    }),
    JSON.stringify({
      step_index: 2,
      type: 'PLANNER_RESPONSE',
      tool_calls: [
        {
          name: 'read_file',
          args: { Path: JSON.stringify(`${wsDir}/agy-daddy-plugin-theme/src/css-builder.js`), StartLine: '1', EndLine: '200' }
        },
        {
          name: 'read_file',
          args: { Path: JSON.stringify(`${wsDir}/agy-daddy-plugin-theme/settings.schema.json`), StartLine: '1', EndLine: '200' }
        }
      ]
    }),
    JSON.stringify({
      step_index: 3,
      type: 'PLANNER_RESPONSE',
      tool_calls: [
        {
          name: 'read_file',
          args: { Path: JSON.stringify(`/private${wsDir}/.agents/skills/vm-ui-verification/SKILL.md`) }
        }
      ]
    })
  ].join('\n');

  const parsed = parseTranscriptContent(jsonl, wsDir);
  assert.equal(parsed.found, true);
  assert.equal(parsed.steps, 3);
  assert.deepEqual(parsed.readFiles, [
    '.agents/skills/vm-ui-verification/SKILL.md',
    'agy-daddy-plugin-theme/settings.schema.json',
    'agy-daddy-plugin-theme/src/css-builder.js'
  ]);
  assert.deepEqual(parsed.openedDocs, ['.agents/skills/vm-ui-verification/SKILL.md']);
  assert.equal(parsed.toolCounts.read_file, 3);
});

test('parseTranscriptContent returns empty openedDocs when agent only reads task source files despite snapshot mentions', async () => {
  const { parseTranscriptContent } = await loadAblationModule();
  const wsDir = '/tmp/clean-run/C-r1';
  const jsonl = [
    JSON.stringify({
      step_index: 1,
      type: 'SYSTEM_MESSAGE',
      content: 'git status: clean. Files include AGENTS.md, README.md, REVIEW_CHECKLIST.md'
    }),
    JSON.stringify({
      step_index: 2,
      type: 'PLANNER_RESPONSE',
      tool_calls: [
        {
          name: 'read_file',
          args: { Path: JSON.stringify(`${wsDir}/agy-daddy-plugin-theme/src/presets.js`) }
        }
      ]
    })
  ].join('\n');

  const parsed = parseTranscriptContent(jsonl, wsDir);
  assert.deepEqual(parsed.readFiles, ['agy-daddy-plugin-theme/src/presets.js']);
  assert.deepEqual(parsed.openedDocs, []);
});

test('ablation and judge CLI parsers use relative/env/CLI paths with zero hardcoded personal paths', async () => {
  const { parseCliArgs } = await loadAblationModule();
  const { parseJudgeArgs, buildAnonymizedSubmissions } = await loadJudgeModule();

  const ablationOpts = parseCliArgs(['--baseline-sha', 'abc1234', '--reps', '2', '--conditions', 'A,C'], {});
  assert.equal(ablationOpts.repoRoot, ROOT_DIR);
  assert.equal(ablationOpts.baselineSha, 'abc1234');
  assert.equal(ablationOpts.reps, 2);
  assert.deepEqual(ablationOpts.conditions, ['A', 'C']);
  assert.equal(ablationOpts.agyBin, 'agy');
  assert.ok(!ablationOpts.agyBin.includes('/Users/'));

  const judgeOpts = parseJudgeArgs(['--results', '/custom/dir/results.json', '--seed', '42'], {});
  assert.equal(judgeOpts.resultsPath, path.resolve('/custom/dir/results.json'));
  assert.equal(judgeOpts.outDir, path.resolve('/custom/dir'));
  assert.equal(judgeOpts.judgeDir, path.resolve('/custom/dir/judge-workspace'));
  assert.equal(judgeOpts.seed, 42);

  const { mapping, submissions } = buildAnonymizedSubmissions([
    { id: 'A-r1', cond: 'A', rep: 1, changedFiles: [' M a.js'], probes: { gatesOk: true, themeTestOk: true, probeOk: true }, diff: '+ok' },
    { id: 'C-r1', cond: 'C', rep: 1, changedFiles: [' M a.js'], probes: { gatesOk: true, themeTestOk: true, probeOk: true }, diff: '+ok' }
  ], 42);
  assert.equal(submissions.length, 2);
  assert.equal(Object.keys(mapping).length, 2);
  assert.equal(submissions[0].cond, undefined);
  assert.equal(submissions[0].id, undefined);
});

test('isTransientStartupError only retries zero-token startup/network errors, never completed model runs', async () => {
  const { isTransientStartupError } = await loadAblationModule();
  assert.equal(isTransientStartupError(1, { conversation_id: '', status: 'ERROR', usage: { total_tokens: 0 } }), true);
  assert.equal(isTransientStartupError(1, null), true);
  assert.equal(isTransientStartupError(0, { conversation_id: 'conv-1', status: 'SUCCESS', usage: { total_tokens: 50000 } }), false);
  assert.equal(isTransientStartupError(1, { conversation_id: 'conv-2', status: 'ERROR', usage: { total_tokens: 12000 } }), false);
});
