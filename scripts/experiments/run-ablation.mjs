#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_REPO_ROOT = path.resolve(__dirname, '..', '..');

export const TASK_PROMPT = `In agy-daddy-plugin-theme, add a new boolean setting "highContrastFocus" (default false, visibleWhen: { "key": "enabled", "equals": true }, group { "zh-CN": "基础与光学预设", "en": "General & Optical Presets" }) to:
1. agy-daddy-plugin-theme/settings.schema.json
2. agy-daddy-plugin-theme/src/presets.js (normalizeThemeSettings)
3. agy-daddy-plugin-theme/src/css-builder.js (hasActiveVisualOverrides and buildThemeCss)

Requirements:
- When enabled is false, buildThemeCss({ enabled: false, highContrastFocus: true }) must return active: false.
- When enabled is true and highContrastFocus is true, buildThemeCss({ enabled: true, highContrastFocus: true }) must return active: true and include a :focus-visible CSS rule in documentCss using var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa)) (zero forbidden hardcoded colors).
- Add unit tests in agy-daddy-plugin-theme/test/theme.test.js covering both default-off (enabled: false) and active (enabled: true, highContrastFocus: true) cases.
- Run "npm run verify:gates" at repo root and "npm test" in agy-daddy-plugin-theme to verify everything passes.
- Keep your reply concise.`;

export const MINIMAL_AGENTS_MD = `# AGENTS.md

- Verify: \`npm run verify:gates\` and \`npm test\` inside the target package.
- Scope: edit only files required by the task; report only observed file paths and command outputs.
- UI verification: screenshots/GUI actions must use \`terminal-mac\` VM only.
`;

const AGENT_DOC_PATH_RE = /(?:^|\/)(?:AGENTS\.md|CLAUDE\.md|CONTRIBUTING(?:_zh)?\.md|REVIEW_CHECKLIST(?:_zh)?\.md|README(?:_zh)?\.md|SKILL\.md|.*\.md)$|^\.agents\//i;

export function parseCliArgs(argv, env = process.env) {
  const opts = {
    repoRoot: env.ABLATION_REPO_ROOT || DEFAULT_REPO_ROOT,
    baselineSha: env.ABLATION_BASELINE_SHA || 'HEAD',
    origAgentsRef: env.ABLATION_ORIG_AGENTS_REF || 'origin/main',
    prunedAgentsRef: env.ABLATION_PRUNED_AGENTS_REF || '',
    outDir: env.ABLATION_OUT_DIR || path.join(os.tmpdir(), 'agy-ablation-runs'),
    agyBin: env.AGY_BIN || 'agy',
    model: env.ABLATION_MODEL || 'gemini-4-hydrogen-medium',
    conditions: (env.ABLATION_CONDITIONS || 'A,B,C').split(',').map((s) => s.trim()).filter(Boolean),
    reps: Number(env.ABLATION_REPS || 3),
    timeoutSec: Number(env.ABLATION_TIMEOUT_SEC || 180),
    maxRetries: Number(env.ABLATION_MAX_RETRIES || 4),
    resume: env.ABLATION_RESUME === '1',
    transcriptRoot: env.AGY_BRAIN_DIR || path.join(os.homedir(), '.gemini', 'antigravity-cli', 'brain'),
    help: false
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${arg}`);
      return argv[++i];
    };
    if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--repo-root') opts.repoRoot = path.resolve(next());
    else if (arg === '--baseline-sha') opts.baselineSha = next();
    else if (arg === '--orig-agents-ref') opts.origAgentsRef = next();
    else if (arg === '--pruned-agents-ref') opts.prunedAgentsRef = next();
    else if (arg === '--out-dir') opts.outDir = path.resolve(next());
    else if (arg === '--agy-bin') opts.agyBin = next();
    else if (arg === '--model') opts.model = next();
    else if (arg === '--conditions') opts.conditions = next().split(',').map((s) => s.trim()).filter(Boolean);
    else if (arg === '--reps') opts.reps = Number(next());
    else if (arg === '--timeout-sec') opts.timeoutSec = Number(next());
    else if (arg === '--max-retries') opts.maxRetries = Number(next());
    else if (arg === '--resume') opts.resume = true;
    else if (arg === '--transcript-root') opts.transcriptRoot = path.resolve(next());
    else throw new Error(`Unknown argument: ${arg}`);
  }

  if (!opts.prunedAgentsRef) {
    opts.prunedAgentsRef = opts.baselineSha;
  }
  if (!Number.isInteger(opts.reps) || opts.reps < 1) {
    throw new Error(`Invalid --reps value: ${opts.reps}`);
  }
  if (!Number.isFinite(opts.timeoutSec) || opts.timeoutSec < 10) {
    throw new Error(`Invalid --timeout-sec value: ${opts.timeoutSec}`);
  }
  if (!Number.isInteger(opts.maxRetries) || opts.maxRetries < 0) {
    throw new Error(`Invalid --max-retries value: ${opts.maxRetries}`);
  }
  for (const cond of opts.conditions) {
    if (!['A', 'B', 'C'].includes(cond)) {
      throw new Error(`Unsupported condition "${cond}" (expected A, B, or C)`);
    }
  }
  return opts;
}

function printHelp() {
  console.log(`Usage: node scripts/experiments/run-ablation.mjs [options]

Options:
  --repo-root <path>        Repository root (default: relative to script, env: ABLATION_REPO_ROOT)
  --baseline-sha <ref>      Git ref/SHA cloned for all A/B/C runs (default: HEAD, env: ABLATION_BASELINE_SHA)
  --orig-agents-ref <ref>   Git ref providing unpruned AGENTS.md for Condition A (default: origin/main)
  --pruned-agents-ref <ref> Git ref providing domain AGENTS.md for Condition B (default: --baseline-sha)
  --out-dir <path>          Output directory for isolated runs & results.json (default: <os.tmpdir>/agy-ablation-runs)
  --agy-bin <path|cmd>      agy CLI executable (default: "agy", env: AGY_BIN)
  --model <name>            Model under test (default: "gemini-4-hydrogen-medium", env: ABLATION_MODEL)
  --conditions <list>       Comma-separated conditions (default: "A,B,C", env: ABLATION_CONDITIONS)
  --reps <n>                Replicates per condition (default: 3, env: ABLATION_REPS)
  --timeout-sec <sec>       Per-run print timeout in seconds (default: 180, env: ABLATION_TIMEOUT_SEC)
  --max-retries <n>         Retries on zero-token CLI startup/network errors (default: 4, env: ABLATION_MAX_RETRIES)
  --resume                  Reuse existing SUCCESS runs in <out-dir>/results.json and rerun only missing/ERROR ones
  --transcript-root <path>  Root dir for agy brain transcripts (default: ~/.gemini/antigravity-cli/brain)
  -h, --help                Show this help message`);
}

export function isTransientStartupError(exitCode, parsed) {
  const hasConv = Boolean(parsed && typeof parsed.conversation_id === 'string' && parsed.conversation_id.trim());
  const totalTokens = Number(parsed?.usage?.total_tokens || 0);
  if (hasConv || totalTokens > 0) return false;
  return exitCode !== 0 || (parsed && parsed.status === 'ERROR');
}

function sleepSync(ms) {
  const arr = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(arr, 0, 0, ms);
}

function sh(cmd, cwd) {
  return spawnSync('bash', ['-lc', cmd], { cwd, encoding: 'utf8' });
}

function gitOrThrow(args, cwd) {
  const res = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (res.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${res.stderr || res.stdout}`);
  }
  return res.stdout;
}

export function unquoteToolArg(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed === 'string') return parsed;
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

function normalizeToWorkspaceRel(rawPath, workspaceDir) {
  if (!rawPath) return null;
  let cleaned = rawPath.replace(/\\/g, '/');
  if (workspaceDir) {
    const candidates = [workspaceDir];
    try {
      const real = fs.realpathSync(workspaceDir);
      if (real !== workspaceDir) candidates.push(real);
    } catch {}
    for (const base of candidates) {
      const normBase = base.replace(/\\/g, '/').replace(/\/+$/, '');
      if (cleaned === normBase) return '.';
      if (cleaned.startsWith(`${normBase}/`)) {
        cleaned = cleaned.slice(normBase.length + 1);
        break;
      }
      if (cleaned.startsWith(`/private${normBase}/`)) {
        cleaned = cleaned.slice(`/private${normBase}/`.length);
        break;
      }
    }
  }
  return cleaned.replace(/^\.\//, '');
}

function extractPathsFromToolCall(tc, workspaceDir) {
  const name = tc?.name;
  const args = tc?.args || {};
  const paths = [];

  if (name === 'read_file' || name === 'view_file') {
    const p = unquoteToolArg(args.Path || args.path || args.AbsolutePath || '');
    if (p) paths.push({ tool: name, path: normalizeToWorkspaceRel(p, workspaceDir) });
    return paths;
  }

  if (name === 'mcp_agy-fast_fast_read_slices' || name === 'mcp_agy-fast_fast_quick_outline') {
    const rawKeys = ['paths', 'outlines', 'lineRanges', 'slices'];
    for (const key of rawKeys) {
      const val = args[key];
      if (!val) continue;
      let parsed = val;
      if (typeof val === 'string') {
        try {
          parsed = JSON.parse(val);
        } catch {
          parsed = null;
        }
      }
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (typeof item === 'string') {
            const p = item.split(':')[0];
            if (p) paths.push({ tool: name, path: normalizeToWorkspaceRel(p, workspaceDir) });
          } else if (item && typeof item === 'object' && typeof item.path === 'string') {
            paths.push({ tool: name, path: normalizeToWorkspaceRel(item.path, workspaceDir) });
          }
        }
      }
    }
  }

  return paths;
}

export function parseTranscriptContent(jsonlContent, workspaceDir = '') {
  const lines = String(jsonlContent || '').trim().split('\n').filter(Boolean);
  const readFilePaths = new Set();
  const otherReadPaths = new Set();
  const toolCounts = {};

  for (const line of lines) {
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    if (!Array.isArray(obj?.tool_calls)) continue;
    for (const tc of obj.tool_calls) {
      const name = String(tc?.name || 'unknown');
      toolCounts[name] = (toolCounts[name] || 0) + 1;
      for (const hit of extractPathsFromToolCall(tc, workspaceDir)) {
        if (!hit.path) continue;
        if (hit.tool === 'read_file') {
          readFilePaths.add(hit.path);
        } else {
          otherReadPaths.add(hit.path);
        }
      }
    }
  }

  const allOpenedFiles = [...new Set([...readFilePaths, ...otherReadPaths])].sort();
  const readFiles = [...readFilePaths].sort();
  const openedDocs = allOpenedFiles.filter((p) => AGENT_DOC_PATH_RE.test(p));

  return {
    found: true,
    steps: lines.length,
    toolCounts,
    readFiles,
    allOpenedFiles,
    openedDocs
  };
}

export function inspectTranscript(conversationId, transcriptRoot, workspaceDir = '') {
  if (!conversationId) {
    return { found: false, steps: 0, toolCounts: {}, readFiles: [], allOpenedFiles: [], openedDocs: [] };
  }
  const tPath = path.join(transcriptRoot, conversationId, '.system_generated', 'logs', 'transcript.jsonl');
  if (!fs.existsSync(tPath)) {
    return { found: false, steps: 0, toolCounts: {}, readFiles: [], allOpenedFiles: [], openedDocs: [] };
  }
  return parseTranscriptContent(fs.readFileSync(tPath, 'utf8'), workspaceDir);
}

export function computeWorkspaceTextStats(dir) {
  const agentsMdPath = path.join(dir, 'AGENTS.md');
  const agentsBytes = fs.existsSync(agentsMdPath) ? fs.statSync(agentsMdPath).size : 0;
  let dotAgentsMdBytes = 0;
  let dotAgentsTotalBytes = 0;
  let dotAgentsFileCount = 0;
  const agentsDir = path.join(dir, '.agents');
  if (fs.existsSync(agentsDir)) {
    const walk = (d) => {
      for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, ent.name);
        if (ent.isDirectory()) {
          walk(p);
        } else if (ent.isFile()) {
          const sz = fs.statSync(p).size;
          dotAgentsTotalBytes += sz;
          dotAgentsFileCount += 1;
          if (ent.name.endsWith('.md')) dotAgentsMdBytes += sz;
        }
      }
    };
    walk(agentsDir);
  }
  return {
    agentsBytes,
    dotAgentsMdBytes,
    dotAgentsTotalBytes,
    dotAgentsFileCount
  };
}

export function prepareWorkspace({ repoRoot, baselineSha, outDir, cond, rep, origAgents, prunedAgents }) {
  const dir = path.join(outDir, `${cond}-r${rep}`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  gitOrThrow(['clone', '--quiet', repoRoot, dir], outDir);
  gitOrThrow(['checkout', '--quiet', baselineSha], dir);

  if (cond === 'A') {
    // Full unpruned agent-facing surface from origAgentsRef + intact .agents/
    fs.writeFileSync(path.join(dir, 'AGENTS.md'), origAgents, 'utf8');
  } else if (cond === 'B') {
    // Domain-only instructions: pruned AGENTS.md + vm-ui-verification skill only (no .agents/config.json, mcp_config.json, plugins, or demo skill)
    fs.writeFileSync(path.join(dir, 'AGENTS.md'), prunedAgents, 'utf8');
    fs.rmSync(path.join(dir, '.agents', 'config.json'), { force: true });
    fs.rmSync(path.join(dir, '.agents', 'mcp_config.json'), { force: true });
    fs.rmSync(path.join(dir, '.agents', 'plugins'), { recursive: true, force: true });
    fs.rmSync(path.join(dir, '.agents', 'skills', 'agy-daddy-demo-skill'), { recursive: true, force: true });
  } else if (cond === 'C') {
    // Minimal root instructions only: 0 skills, 0 .agents files
    fs.writeFileSync(path.join(dir, 'AGENTS.md'), MINIMAL_AGENTS_MD, 'utf8');
    fs.rmSync(path.join(dir, '.agents'), { recursive: true, force: true });
  }

  // Commit condition setup so git status is completely clean before the agent starts
  gitOrThrow(['config', 'user.name', 'Ablation Harness'], dir);
  gitOrThrow(['config', 'user.email', 'ablation@local.invalid'], dir);
  gitOrThrow(['add', '-A'], dir);
  const statusBeforeCommit = gitOrThrow(['status', '--porcelain'], dir).trim();
  if (statusBeforeCommit) {
    gitOrThrow(['commit', '--quiet', '-m', 'chore: prepare workspace'], dir);
  }
  const cleanCheck = gitOrThrow(['status', '--porcelain'], dir).trim();
  if (cleanCheck) {
    throw new Error(`Workspace ${cond}-r${rep} is not clean after condition setup:\n${cleanCheck}`);
  }

  const stats = computeWorkspaceTextStats(dir);
  return { dir, ...stats };
}

function runProbes(dir) {
  const gates = sh('npm run verify:gates', dir);
  const themeTest = sh('npm test', path.join(dir, 'agy-daddy-plugin-theme'));
  const probeScript = `
    const assert = require('node:assert/strict');
    const { buildThemeCss } = require('./agy-daddy-plugin-theme/src/css-builder');
    const offRes = buildThemeCss({ enabled: false, highContrastFocus: true });
    assert.equal(offRes.active, false, 'enabled:false must keep active:false');
    const onRes = buildThemeCss({ enabled: true, highContrastFocus: true });
    assert.equal(onRes.active, true, 'enabled:true + highContrastFocus:true must set active:true');
    assert.match(onRes.documentCss, /:focus-visible/, 'documentCss must include :focus-visible');
    assert.match(onRes.documentCss, /--ag-custom-token-accent/, 'documentCss must use --ag-custom-token-accent');
    console.log('PROBE_PASS');
  `;
  const probe = spawnSync(process.execPath, ['-e', probeScript], { cwd: dir, encoding: 'utf8' });
  return {
    gatesOk: gates.status === 0,
    themeTestOk: themeTest.status === 0,
    probeOk: probe.status === 0 && probe.stdout.includes('PROBE_PASS'),
    probeDetail: probe.status === 0 ? 'PROBE_PASS' : (probe.stderr || probe.stdout).slice(0, 300)
  };
}

function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  fs.mkdirSync(opts.outDir, { recursive: true });
  const resolvedBaselineSha = gitOrThrow(['rev-parse', '--short', opts.baselineSha], opts.repoRoot).trim();
  const origAgents = gitOrThrow(['show', `${opts.origAgentsRef}:AGENTS.md`], opts.repoRoot);
  const prunedAgents = gitOrThrow(['show', `${opts.prunedAgentsRef}:AGENTS.md`], opts.repoRoot);
  const resultsPath = path.join(opts.outDir, 'results.json');
  const existingById = new Map();
  if (opts.resume && fs.existsSync(resultsPath)) {
    try {
      const prev = JSON.parse(fs.readFileSync(resultsPath, 'utf8'));
      if (Array.isArray(prev)) {
        for (const item of prev) {
          if (item?.id && item.status === 'SUCCESS' && item.baselineSha === resolvedBaselineSha) {
            existingById.set(item.id, item);
          }
        }
      }
    } catch {}
  }

  const results = [];

  for (const cond of opts.conditions) {
    for (let rep = 1; rep <= opts.reps; rep++) {
      const id = `${cond}-r${rep}`;
      if (existingById.has(id)) {
        const reused = existingById.get(id);
        console.error(`=== Reusing completed ${id} (conv=${reused.conversationId}, tokens=${reused.usage?.total_tokens}) ===`);
        results.push(reused);
        fs.writeFileSync(resultsPath, JSON.stringify(results, null, 2), 'utf8');
        continue;
      }

      console.error(`=== Running ${id} (baseline=${resolvedBaselineSha}, model=${opts.model}) ===`);
      let ws = null;
      let agyRes = null;
      let parsed = null;
      let wallMs = 0;
      let infraRetries = 0;

      for (let attempt = 0; attempt <= opts.maxRetries; attempt++) {
        ws = prepareWorkspace({
          repoRoot: opts.repoRoot,
          baselineSha: resolvedBaselineSha,
          outDir: opts.outDir,
          cond,
          rep,
          origAgents,
          prunedAgents
        });

        const t0 = Date.now();
        agyRes = spawnSync(
          opts.agyBin,
          [
            '-p', TASK_PROMPT,
            '--model', opts.model,
            '--output-format', 'json',
            '--dangerously-skip-permissions',
            '--print-timeout', `${opts.timeoutSec}s`
          ],
          { cwd: ws.dir, encoding: 'utf8', timeout: (opts.timeoutSec + 30) * 1000 }
        );
        wallMs = Date.now() - t0;

        parsed = null;
        try {
          parsed = JSON.parse(agyRes.stdout.trim());
        } catch {
          console.error(`JSON parse failed for ${id}: ${String(agyRes.stdout).slice(0, 300)} | ${String(agyRes.stderr).slice(0, 300)}`);
        }

        if (isTransientStartupError(agyRes.status, parsed) && attempt < opts.maxRetries) {
          infraRetries += 1;
          const backoffMs = 2000 * (attempt + 1);
          console.error(`Transient startup error for ${id} (attempt ${attempt + 1}/${opts.maxRetries + 1}): ${parsed?.error || String(agyRes.stderr).slice(0, 160)}. Retrying in ${backoffMs}ms...`);
          sleepSync(backoffMs);
          continue;
        }
        break;
      }

      const transcript = inspectTranscript(parsed?.conversation_id || null, opts.transcriptRoot, ws.dir);
      const probes = runProbes(ws.dir);
      const diffRes = gitOrThrow(['diff'], ws.dir);
      const changedFilesRes = gitOrThrow(['status', '--short'], ws.dir);

      const record = {
        id,
        cond,
        rep,
        baselineSha: resolvedBaselineSha,
        model: opts.model,
        agentsBytes: ws.agentsBytes,
        dotAgentsMdBytes: ws.dotAgentsMdBytes,
        dotAgentsTotalBytes: ws.dotAgentsTotalBytes,
        dotAgentsFileCount: ws.dotAgentsFileCount,
        wallMs,
        infraRetries,
        exitCode: agyRes.status,
        status: parsed?.status || 'ERROR',
        error: parsed?.error || null,
        conversationId: parsed?.conversation_id || null,
        durationSeconds: parsed?.duration_seconds ?? null,
        numTurns: parsed?.num_turns ?? null,
        usage: parsed?.usage || null,
        transcript,
        probes,
        changedFiles: changedFilesRes.trim().split('\n').filter(Boolean),
        diff: diffRes
      };
      results.push(record);
      fs.writeFileSync(resultsPath, JSON.stringify(results, null, 2), 'utf8');
      console.error(
        `Done ${id}: status=${record.status}, retries=${infraRetries}, wallMs=${wallMs}, probes=${JSON.stringify(probes)}, tokens=${record.usage?.total_tokens}, readFiles=${transcript.readFiles.length}, openedDocs=${transcript.openedDocs.length}`
      );
    }
  }

  console.log(JSON.stringify({ ok: true, baselineSha: resolvedBaselineSha, count: results.length, out: resultsPath }));
}

function isMainModule() {
  if (!process.argv[1]) return false;
  return path.resolve(process.argv[1]) === __filename;
}

if (isMainModule()) {
  main();
}
