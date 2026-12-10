#!/usr/bin/env node
'use strict';

import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

import {
  ALL_STAGES,
  STAGE_METADATA,
  parseCliArgs,
  buildDryRunPlan,
  formatUsage
} from './cli.mjs';
import {
  STAGE_STATUS,
  buildReleaseReport,
  writeReleaseReport
} from './report.mjs';
import {
  runHealthcheckStage,
  runPreflightStage,
  runAnchorsStage,
  runInjectionStage,
  runNativeStage
} from './stages.mjs';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT_DIR = path.resolve(__dirname, '..', '..');

function loadDefaultVmUi(rootDir) {
  const vmUiPath = path.join(rootDir, '.agents', 'skills', 'vm-ui-verification', 'scripts', 'vm-ui.js');
  return require(vmUiPath);
}

function getGitHeadShort(rootDir) {
  const res = spawnSync('git', ['rev-parse', '--short', 'HEAD'], {
    cwd: rootDir,
    encoding: 'utf8',
    timeout: 5_000
  });
  return res.status === 0 ? res.stdout.trim() : null;
}

export async function runReleaseSuite(argv = process.argv.slice(2), deps = {}) {
  const rootDir = deps.rootDir || DEFAULT_ROOT_DIR;
  let opts;
  try {
    opts = parseCliArgs(argv, deps.cwd || process.cwd());
  } catch (err) {
    const errObj = { ok: false, code: 'INVALID_ARGS', error: err.message };
    if (argv.includes('--json')) {
      console.error(JSON.stringify(errObj, null, 2));
    } else {
      console.error(`[release-qa] 参数错误: ${err.message}\n`);
      console.error(formatUsage());
    }
    return { exitCode: 1, error: errObj };
  }

  if (opts.help) {
    console.log(formatUsage());
    return { exitCode: 0, help: true };
  }

  if (opts.dryRun) {
    const plan = buildDryRunPlan(opts);
    if (opts.json) {
      console.log(JSON.stringify(plan, null, 2));
    } else {
      console.log(`Agy-Daddy Tier 2 Release QA (dry-run)`);
      console.log(`Target: ${plan.target} | VM: ${plan.vm} | Timeout: ${plan.timeoutMs}ms`);
      console.log(`Output: ${plan.outDir}`);
      console.log('\nSelected stages:');
      for (const s of plan.stages) {
        console.log(`  - [${s.code}] ${s.id}: ${s.title}`);
      }
    }
    return { exitCode: 0, plan };
  }

  const vmUi = deps.vmUi || loadDefaultVmUi(rootDir);
  const stageDeps = { ...deps, vmUi };

  const ctx = {
    rootDir,
    lockAcquired: false,
    lockedVm: null,
    preflightResult: null,
    sshCheckResult: null,
    sshReady: null,
    environment: {
      guestOsVersion: null,
      guestNodeVersion: null,
      guestAntigravityVersion: null
    },
    anchorResult: null,
    evidenceFiles: []
  };

  let cleanedUp = false;
  const cleanupVm = async () => {
    if (cleanedUp || !ctx.lockAcquired) return;
    cleanedUp = true;
    try {
      await vmUi.restoreClean({ vm: ctx.lockedVm });
    } catch {
      // best effort restore
    }
    try {
      vmUi.releaseLock({ vm: ctx.lockedVm, owner: opts.owner, force: true });
    } catch {
      // best effort unlock
    }
  };

  let timedOut = false;
  let hardTimer = null;
  const onSignal = async (sig) => {
    await cleanupVm();
    process.exit(sig === 'SIGINT' ? 130 : 143);
  };

  if (deps.registerSignals !== false) {
    process.on('SIGINT', onSignal);
    process.on('SIGTERM', onSignal);
  }

  try {
    const timeoutPromise = new Promise((_, reject) => {
      hardTimer = setTimeout(() => {
        timedOut = true;
        reject(new Error(`Release QA 总耗时超过硬超时限制 (${opts.timeoutMs}ms)`));
      }, opts.timeoutMs);
      if (typeof hardTimer.unref === 'function') {
        hardTimer.unref();
      }
    });

    const runners = {
      healthcheck: deps.runHealthcheckStage || runHealthcheckStage,
      preflight: deps.runPreflightStage || runPreflightStage,
      anchors: deps.runAnchorsStage || runAnchorsStage,
      injection: deps.runInjectionStage || runInjectionStage,
      native: deps.runNativeStage || runNativeStage
    };

    const executeStages = async () => {
      const stageResults = [];
      for (const stageId of ALL_STAGES) {
        if (!opts.only.includes(stageId)) {
          stageResults.push({
            ...STAGE_METADATA[stageId],
            selected: false,
            status: STAGE_STATUS.SKIPPED,
            durationMs: 0,
            summary: '未选中（--only 过滤）'
          });
          continue;
        }
        const res = await runners[stageId](ctx, opts, stageDeps);
        stageResults.push(res);
      }
      return stageResults;
    };

    const stages = await Promise.race([executeStages(), timeoutPromise]);
    clearTimeout(hardTimer);

    const gitCommit = deps.gitCommit !== undefined ? deps.gitCommit : getGitHeadShort(rootDir);
    const report = buildReleaseReport({
      target: opts.target,
      gitCommit,
      outDir: opts.outDir,
      vm: ctx.lockedVm || opts.vm,
      environment: ctx.environment,
      stages,
      anchorResult: ctx.anchorResult,
      evidenceFiles: ctx.evidenceFiles
    });

    const written = writeReleaseReport(opts.outDir, report);
    report.evidenceFiles.push(
      { kind: 'JSON 验收报告', path: written.jsonPath, requiresManualPiiReview: false },
      { kind: 'Markdown 验收报告', path: written.mdPath, requiresManualPiiReview: false }
    );
    // Re-write once so report.json/REPORT.md index includes themselves cleanly
    writeReleaseReport(opts.outDir, report);

    if (opts.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`Agy-Daddy Tier 2 Release QA Verdict: ${report.verdict} (exit=${report.exitCode})`);
      console.log(`Report: ${written.mdPath}`);
    }

    return { exitCode: report.exitCode, report, written };
  } catch (err) {
    if (hardTimer) clearTimeout(hardTimer);
    const msg = err && err.message ? err.message : String(err);
    const errReport = {
      ok: false,
      timedOut,
      error: msg
    };
    if (opts.json) {
      console.error(JSON.stringify(errReport, null, 2));
    } else {
      console.error(`[release-qa] 执行失败: ${msg}`);
    }
    return { exitCode: 1, error: errReport };
  } finally {
    if (hardTimer) clearTimeout(hardTimer);
    if (deps.registerSignals !== false) {
      process.removeListener('SIGINT', onSignal);
      process.removeListener('SIGTERM', onSignal);
    }
    await cleanupVm();
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isDirectRun) {
  runReleaseSuite().then((res) => {
    process.exitCode = res?.exitCode ?? 1;
  }).catch((err) => {
    console.error(`[release-qa] 未捕获异常: ${err?.message || err}`);
    process.exitCode = 1;
  });
}
