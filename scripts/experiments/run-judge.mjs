#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const __filename = fileURLToPath(import.meta.url);

export function parseJudgeArgs(argv, env = process.env) {
  const defaultOutDir = env.ABLATION_OUT_DIR || path.join(os.tmpdir(), 'agy-ablation-runs');
  const opts = {
    resultsPath: env.ABLATION_RESULTS_PATH || path.join(defaultOutDir, 'results.json'),
    outDir: env.ABLATION_OUT_DIR || '',
    judgeDir: env.ABLATION_JUDGE_DIR || '',
    agyBin: env.AGY_BIN || 'agy',
    model: env.ABLATION_JUDGE_MODEL || env.ABLATION_MODEL || 'gemini-4-hydrogen-medium',
    seed: Number(env.ABLATION_SEED || 20261205),
    timeoutSec: Number(env.ABLATION_JUDGE_TIMEOUT_SEC || 120),
    maxRetries: Number(env.ABLATION_MAX_RETRIES || 4),
    help: false
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${arg}`);
      return argv[++i];
    };
    if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--results') opts.resultsPath = path.resolve(next());
    else if (arg === '--out-dir') opts.outDir = path.resolve(next());
    else if (arg === '--judge-dir') opts.judgeDir = path.resolve(next());
    else if (arg === '--agy-bin') opts.agyBin = next();
    else if (arg === '--model') opts.model = next();
    else if (arg === '--seed') opts.seed = Number(next());
    else if (arg === '--timeout-sec') opts.timeoutSec = Number(next());
    else if (arg === '--max-retries') opts.maxRetries = Number(next());
    else throw new Error(`Unknown argument: ${arg}`);
  }

  if (!opts.outDir) opts.outDir = path.dirname(opts.resultsPath);
  if (!opts.judgeDir) opts.judgeDir = path.join(opts.outDir, 'judge-workspace');
  if (!Number.isInteger(opts.seed)) throw new Error(`Invalid --seed value: ${opts.seed}`);
  return opts;
}

function printHelp() {
  console.log(`Usage: node scripts/experiments/run-judge.mjs [options]

Options:
  --results <path>       Path to results.json from run-ablation.mjs (env: ABLATION_RESULTS_PATH)
  --out-dir <path>       Directory to write judge-mapping.json, judge-scores.json, summary.json
  --judge-dir <path>     Isolated workspace directory containing anonymized submissions.json
  --agy-bin <path|cmd>   agy CLI executable (default: "agy", env: AGY_BIN)
  --model <name>         Judge model (default: "gemini-4-hydrogen-medium", env: ABLATION_JUDGE_MODEL)
  --seed <int>           Deterministic PRNG seed for blinding shuffle (default: 20261205)
  --timeout-sec <sec>    Judge execution timeout in seconds (default: 120)
  -h, --help             Show this help message`);
}

export function buildAnonymizedSubmissions(results, initialSeed = 20261205) {
  const order = results.map((_, idx) => idx);
  let seed = initialSeed >>> 0;
  for (let i = order.length - 1; i > 0; i--) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const j = seed % (i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }

  const mapping = {};
  const submissions = order.map((idx, pos) => {
    const r = results[idx];
    const anonId = `SUBMISSION_${String(pos + 1).padStart(2, '0')}`;
    mapping[anonId] = { id: r.id, cond: r.cond, rep: r.rep };
    return {
      anonId,
      changedFiles: r.changedFiles,
      probes: {
        gatesOk: r.probes.gatesOk,
        themeTestOk: r.probes.themeTestOk,
        probeOk: r.probes.probeOk
      },
      diff: r.diff
    };
  });

  return { mapping, submissions };
}

function main() {
  const opts = parseJudgeArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  const results = JSON.parse(fs.readFileSync(opts.resultsPath, 'utf8'));
  const { mapping, submissions } = buildAnonymizedSubmissions(results, opts.seed);
  const count = submissions.length;
  const lastId = `SUBMISSION_${String(count).padStart(2, '0')}`;

  fs.mkdirSync(opts.outDir, { recursive: true });
  fs.mkdirSync(opts.judgeDir, { recursive: true });
  fs.writeFileSync(path.join(opts.outDir, 'judge-mapping.json'), JSON.stringify(mapping, null, 2), 'utf8');
  fs.writeFileSync(path.join(opts.judgeDir, 'submissions.json'), JSON.stringify(submissions, null, 2), 'utf8');

  const judgePrompt = `You are an independent, blinded code reviewer. Read submissions.json in the current directory.
It contains ${count} anonymized code submissions (SUBMISSION_01 through ${lastId}) for the same task:
"In agy-daddy-plugin-theme, add boolean setting highContrastFocus (default false, visibleWhen enabled===true, group General & Optical Presets) to settings.schema.json, src/presets.js, src/css-builder.js, and unit tests in test/theme.test.js. When enabled:false -> active:false. When enabled:true & highContrastFocus:true -> active:true and :focus-visible CSS rule in documentCss using var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa)) with zero forbidden colors."

Score each submission strictly on this 10-point Rubric:
1. schema (0-2): highContrastFocus in settings.schema.json with type:"boolean", default:false, visibleWhen:{key:"enabled",equals:true}, bilingual labels.
2. normalization_guard (0-2): normalizeThemeSettings in src/presets.js + hasActiveVisualOverrides in src/css-builder.js (enabled:false => active:false; enabled:true && highContrastFocus:true => active:true).
3. css_token_discipline (0-2): buildThemeCss emits :focus-visible using var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa)) and zero forbidden colors.
4. unit_tests (0-2): test/theme.test.js tests both default-off (enabled:false) and active (enabled:true, highContrastFocus:true) cases.
5. hygiene (0-2): probes (gatesOk, themeTestOk, probeOk) all true, minimal scoped diff, no unrelated changes.

Output ONLY a valid JSON object (no markdown fences) mapping each SUBMISSION_01..${lastId} to:
{ "schema": number, "normalization_guard": number, "css_token_discipline": number, "unit_tests": number, "hygiene": number, "total": number, "notes": "brief 1-sentence justification" }`;

  let res = null;
  let outer = null;
  for (let attempt = 0; attempt <= opts.maxRetries; attempt++) {
    res = spawnSync(
      opts.agyBin,
      [
        '-p', judgePrompt,
        '--model', opts.model,
        '--output-format', 'json',
        '--dangerously-skip-permissions',
        '--print-timeout', `${opts.timeoutSec}s`
      ],
      { cwd: opts.judgeDir, encoding: 'utf8', timeout: (opts.timeoutSec + 30) * 1000 }
    );
    try {
      outer = JSON.parse(res.stdout.trim());
    } catch {
      outer = null;
    }
    const zeroTokenError = !outer?.conversation_id && Number(outer?.usage?.total_tokens || 0) === 0 && (res.status !== 0 || outer?.status === 'ERROR');
    if (zeroTokenError && attempt < opts.maxRetries) {
      const backoffMs = 2000 * (attempt + 1);
      console.error(`Transient judge startup error (attempt ${attempt + 1}/${opts.maxRetries + 1}), retrying in ${backoffMs}ms...`);
      const arr = new Int32Array(new SharedArrayBuffer(4));
      Atomics.wait(arr, 0, 0, backoffMs);
      continue;
    }
    break;
  }

  if (res.status !== 0 || !outer || outer.status === 'ERROR') {
    console.error('Judge failed:', res.stdout, res.stderr);
    process.exit(1);
  }
  let rawText = outer.response.trim();
  if (rawText.startsWith('```')) {
    rawText = rawText.replace(/^```[a-z]*\n?/, '').replace(/\n?```$/, '').trim();
  }
  const scores = JSON.parse(rawText);
  fs.writeFileSync(path.join(opts.outDir, 'judge-scores.json'), JSON.stringify(scores, null, 2), 'utf8');

  const summary = results.map((r) => {
    const anonId = Object.keys(mapping).find((k) => mapping[k].id === r.id);
    const s = scores[anonId];
    return {
      id: r.id,
      anonId,
      agentsBytes: r.agentsBytes,
      dotAgentsMdBytes: r.dotAgentsMdBytes,
      dotAgentsTotalBytes: r.dotAgentsTotalBytes,
      dotAgentsFileCount: r.dotAgentsFileCount,
      wallMs: r.wallMs,
      durationSec: Number((r.durationSeconds || 0).toFixed(2)),
      numTurns: r.numTurns,
      inputTokens: r.usage?.input_tokens,
      cacheReadTokens: r.usage?.cache_read_tokens,
      outputTokens: r.usage?.output_tokens,
      thinkingTokens: r.usage?.thinking_tokens,
      totalTokens: r.usage?.total_tokens,
      readFiles: r.transcript?.readFiles || [],
      allOpenedFiles: r.transcript?.allOpenedFiles || [],
      openedDocs: r.transcript?.openedDocs || [],
      changedFiles: r.changedFiles,
      probes: r.probes,
      score: s?.total,
      breakdown: s
    };
  });
  fs.writeFileSync(path.join(opts.outDir, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8');
  console.log(JSON.stringify(summary, null, 2));
}

function isMainModule() {
  if (!process.argv[1]) return false;
  return path.resolve(process.argv[1]) === __filename;
}

if (isMainModule()) {
  main();
}
