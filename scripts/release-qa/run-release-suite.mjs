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
  classifyStageError,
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
      console.log(`Target: ${plan.target} | VM: ${plan.vm} | CDP: ${plan.cdpPort} (${plan.cdpPortMode}) | Timeout: ${plan.timeoutMs}ms`);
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
    vmFatalBlock: null,
    guiBlockResult: null,
    preflightResult: null,
    sshCheckResult: null,
    sshReady: null,
    environment: {
      guestOsVersion: null,
      guestNodeVersion: null,
      guestAntigravityVersion: null
    },
    cdpResolution: null,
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
  const collectedStages = [];
  let currentStageId = null;
  let currentStageStartedAt = 0;

  const persistAndEmitReport = (report, extra = {}) => {
    let written = null;
    let writeError = null;
    try {
      written = writeReleaseReport(opts.outDir, report);
      report.evidenceFiles.push(
        { kind: 'JSON 验收报告', path: written.jsonPath, requiresManualPiiReview: false },
        { kind: 'Markdown 验收报告', path: written.mdPath, requiresManualPiiReview: false }
      );
      // Re-write once so report.json/REPORT.md index includes themselves cleanly
      writeReleaseReport(opts.outDir, report);
    } catch (wErr) {
      writeError = wErr;
      console.error(`[release-qa] 报告落盘失败 (${opts.outDir}): ${wErr?.stack || wErr}`);
    }

    if (opts.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`Agy-Daddy Tier 2 Release QA Verdict: ${report.verdict} (exit=${report.exitCode})`);
      if (written) {
        console.log(`Report: ${written.mdPath}`);
      }
    }

    return {
      exitCode: report.exitCode,
      report,
      written,
      ...extra,
      ...(writeError ? { writeError: writeError.message } : {})
    };
  };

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
      // Keep hardTimer ref'd while active so a stalled stage without active I/O handles
      // cannot drain the Node event loop before the hard timeout fires; finally always clears it.
      hardTimer = setTimeout(() => {
        timedOut = true;
        reject(new Error(`Release QA 总耗时超过硬超时限制 (${opts.timeoutMs}ms)`));
      }, opts.timeoutMs);
    });

    const runners = {
      healthcheck: deps.runHealthcheckStage || runHealthcheckStage,
      preflight: deps.runPreflightStage || runPreflightStage,
      anchors: deps.runAnchorsStage || runAnchorsStage,
      injection: deps.runInjectionStage || runInjectionStage,
      native: deps.runNativeStage || runNativeStage
    };

    const executeStages = async () => {
      for (const stageId of ALL_STAGES) {
        if (timedOut) break;
        if (!opts.only.includes(stageId)) {
          collectedStages.push({
            ...STAGE_METADATA[stageId],
            selected: false,
            status: STAGE_STATUS.SKIPPED,
            durationMs: 0,
            summary: '未选中（--only 过滤）'
          });
          continue;
        }
        currentStageId = stageId;
        currentStageStartedAt = Date.now();
        try {
          const res = await runners[stageId](ctx, opts, stageDeps);
          if (timedOut) break;
          collectedStages.push(res);
        } catch (stageErr) {
          if (timedOut) break;
          const classified = classifyStageError(stageErr);
          collectedStages.push({
            ...STAGE_METADATA[stageId],
            selected: true,
            status: classified.status,
            durationMs: Date.now() - currentStageStartedAt,
            summary: `${classified.code}: ${classified.message}`,
            details: {
              code: classified.code,
              error: classified.message
            }
          });
        } finally {
          if (!timedOut) {
            currentStageId = null;
          }
        }
      }
      return collectedStages;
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

    return persistAndEmitReport(report);
  } catch (err) {
    if (hardTimer) clearTimeout(hardTimer);
    const msg = err && err.message ? err.message : String(err);
    const byId = new Map(collectedStages.map((s) => [s.id, s]));
    const stages = [];
    let errorRecorded = false;

    for (const stageId of ALL_STAGES) {
      if (byId.has(stageId)) {
        stages.push(byId.get(stageId));
        continue;
      }
      if (!opts.only.includes(stageId)) {
        stages.push({
          ...STAGE_METADATA[stageId],
          selected: false,
          status: STAGE_STATUS.SKIPPED,
          durationMs: 0,
          summary: '未选中（--only 过滤）'
        });
        continue;
      }
      if (stageId === currentStageId) {
        errorRecorded = true;
        if (timedOut) {
          stages.push({
            ...STAGE_METADATA[stageId],
            selected: true,
            status: STAGE_STATUS.BLOCKED,
            durationMs: Math.max(0, Date.now() - currentStageStartedAt),
            summary: msg,
            details: {
              code: 'RELEASE_QA_TIMEOUT',
              timedOut: true,
              error: msg
            }
          });
        } else {
          const classified = classifyStageError(err);
          stages.push({
            ...STAGE_METADATA[stageId],
            selected: true,
            status: classified.status,
            durationMs: Math.max(0, Date.now() - currentStageStartedAt),
            summary: `${classified.code}: ${classified.message}`,
            details: {
              code: classified.code,
              error: classified.message
            }
          });
        }
        continue;
      }
      stages.push({
        ...STAGE_METADATA[stageId],
        selected: true,
        status: STAGE_STATUS.SKIPPED,
        durationMs: 0,
        summary: timedOut ? '因套件硬超时跳过' : '因套件异常跳过'
      });
    }

    if (!errorRecorded) {
      const classified = timedOut
        ? { status: STAGE_STATUS.BLOCKED, code: 'RELEASE_QA_TIMEOUT', message: msg }
        : classifyStageError(err);
      const firstSkipped = stages.find((s) => s.selected !== false && s.status === STAGE_STATUS.SKIPPED);
      if (firstSkipped) {
        firstSkipped.status = classified.status;
        firstSkipped.summary = `${classified.code}: ${classified.message}`;
        firstSkipped.details = {
          code: classified.code,
          ...(timedOut ? { timedOut: true } : {}),
          error: classified.message
        };
      }
    }

    const gitCommit = deps.gitCommit !== undefined ? deps.gitCommit : getGitHeadShort(rootDir);
    const report = buildReleaseReport({
      target: opts.target,
      gitCommit,
      outDir: opts.outDir,
      vm: ctx.lockedVm || opts.vm,
      environment: ctx.environment,
      stages,
      anchorResult: ctx.anchorResult,
      evidenceFiles: ctx.evidenceFiles,
      timedOut,
      suiteError: msg
    });

    if (!opts.json) {
      console.error(`[release-qa] 执行${timedOut ? '超时' : '异常'}: ${msg}`);
    }
    return persistAndEmitReport(report, timedOut ? { timedOut: true } : { error: msg });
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
