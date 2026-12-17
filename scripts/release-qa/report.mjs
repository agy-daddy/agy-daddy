'use strict';

import fs from 'node:fs';
import path from 'node:path';

export const STAGE_STATUS = Object.freeze({
  PASS: 'PASS',
  FAIL: 'FAIL',
  BLOCKED: 'BLOCKED',
  SKIPPED: 'SKIPPED'
});

export const VERDICT = Object.freeze({
  GO: 'GO',
  NO_GO: 'NO-GO',
  NEEDS_DECISION: 'NEEDS_DECISION'
});

export function determineVerdict(stages = []) {
  const selected = stages.filter((s) => s && s.selected !== false);
  if (selected.length === 0) {
    return { verdict: VERDICT.NEEDS_DECISION, exitCode: 2, reason: '未执行任何验收阶段' };
  }

  const failed = selected.filter((s) => s.status === STAGE_STATUS.FAIL);
  if (failed.length > 0) {
    return {
      verdict: VERDICT.NO_GO,
      exitCode: 1,
      reason: `存在 ${failed.length} 个失败阶段: ${failed.map((s) => s.id).join(', ')}`
    };
  }

  const blockedOrSkipped = selected.filter(
    (s) => s.status === STAGE_STATUS.BLOCKED || s.status === STAGE_STATUS.SKIPPED
  );
  if (blockedOrSkipped.length > 0) {
    return {
      verdict: VERDICT.NEEDS_DECISION,
      exitCode: 2,
      reason: `存在未完成/阻塞阶段（未伪装为 PASS）: ${blockedOrSkipped.map((s) => `${s.id}(${s.status})`).join(', ')}`
    };
  }

  const allPassed = selected.every((s) => s.status === STAGE_STATUS.PASS);
  if (allPassed) {
    return {
      verdict: VERDICT.GO,
      exitCode: 0,
      reason: `全部 ${selected.length} 个选中阶段均已通过`
    };
  }

  return {
    verdict: VERDICT.NEEDS_DECISION,
    exitCode: 2,
    reason: '存在未知状态的阶段'
  };
}

export function buildReleaseReport({
  target = 'HEAD',
  gitCommit = null,
  generatedAt = new Date().toISOString(),
  outDir = '',
  vm = 'auto',
  environment = {},
  stages = [],
  anchorResult = null,
  evidenceFiles = [],
  timedOut = false,
  suiteError = null
}) {
  const decision = determineVerdict(stages);
  const counts = {
    total: stages.length,
    selected: stages.filter((s) => s.selected !== false).length,
    pass: stages.filter((s) => s.selected !== false && s.status === STAGE_STATUS.PASS).length,
    fail: stages.filter((s) => s.selected !== false && s.status === STAGE_STATUS.FAIL).length,
    blocked: stages.filter((s) => s.selected !== false && s.status === STAGE_STATUS.BLOCKED).length,
    skipped: stages.filter((s) => s.selected !== false && s.status === STAGE_STATUS.SKIPPED).length
  };

  return {
    schemaVersion: 1,
    generatedAt,
    target,
    gitCommit,
    vm,
    outDir,
    verdict: decision.verdict,
    exitCode: decision.exitCode,
    verdictReason: decision.reason,
    counts,
    environment: {
      hostPlatform: process.platform,
      hostNodeVersion: process.version,
      guestOsVersion: environment.guestOsVersion || null,
      guestNodeVersion: environment.guestNodeVersion || null,
      guestAntigravityVersion: environment.guestAntigravityVersion || null
    },
    stages,
    anchors: anchorResult || null,
    evidenceFiles,
    ...(timedOut ? { timedOut: true } : {}),
    ...(suiteError ? { suiteError } : {})
  };
}

export function renderMarkdownReport(report) {
  const lines = [];
  lines.push('# Agy-Daddy Tier 2 Release QA Report');
  lines.push('');
  lines.push(`- **结论 (Verdict)**: \`${report.verdict}\` (${report.verdictReason})`);
  lines.push(`- **退出码 (Exit Code)**: \`${report.exitCode}\``);
  lines.push(`- **测试对象 (Target)**: \`${report.target}\`${report.gitCommit ? ` (\`${report.gitCommit}\`)` : ''}`);
  lines.push(`- **虚拟机槽位 (VM)**: \`${report.vm}\``);
  lines.push(`- **生成时间 (Generated At)**: \`${report.generatedAt}\``);
  if (report.timedOut) {
    lines.push(`- **硬超时 (Timed Out)**: \`true\``);
  }
  if (report.suiteError) {
    lines.push(`- **套件异常摘要 (Suite Error)**: ${String(report.suiteError).replace(/\n/g, ' ')}`);
  }
  lines.push('');

  lines.push('## 环境元数据（只读，不含个人凭据）');
  lines.push('');
  lines.push('| 项目 | 值 |');
  lines.push('|---|---|');
  lines.push(`| 宿主机平台 / Node | \`${report.environment.hostPlatform}\` / \`${report.environment.hostNodeVersion}\` |`);
  lines.push(`| 客户机 macOS 版本 | \`${report.environment.guestOsVersion || 'not measured'}\` |`);
  lines.push(`| 客户机 Node 版本 | \`${report.environment.guestNodeVersion || 'not measured'}\` |`);
  lines.push(`| 客户机 Antigravity 版本 | \`${report.environment.guestAntigravityVersion || 'not measured'}\` |`);
  lines.push('');

  lines.push('## 分项验收状态');
  lines.push('');
  lines.push('| 阶段 | 名称 | 状态 | 耗时 | 摘要 |');
  lines.push('|---|---|---|---|---|');
  for (const s of report.stages) {
    const duration = typeof s.durationMs === 'number' ? `${s.durationMs}ms` : '-';
    const note = s.selected === false
      ? '未选中（--only 过滤）'
      : (s.summary || s.reason || '-').replace(/\|/g, '\\|').replace(/\n/g, ' ');
    const statusLabel = s.selected === false ? 'SKIPPED (unselected)' : s.status;
    lines.push(`| ${s.code || s.id} | ${s.title || s.id} | **${statusLabel}** | ${duration} | ${note} |`);
  }
  lines.push('');

  if (report.anchors && report.anchors.evaluation) {
    const ev = report.anchors.evaluation;
    const pct = `${Math.round((ev.hitRate || 0) * 10000) / 100}%`;
    lines.push('## Antigravity DOM 锚点漂移检测');
    lines.push('');
    lines.push(`- **核心锚点命中率**: \`${ev.coreMatchedCount}/${ev.coreAnchors}\` (${pct})`);
    lines.push(`- **总锚点命中**: \`${ev.matchedCount}/${ev.totalAnchors}\``);
    if (report.anchors.cdpPort) {
      const srcText = report.anchors.cdpPortSource === 'explicit' ? '显式指定' : '自动发现';
      lines.push(`- **CDP 端口**: \`${report.anchors.cdpPort}\` (${srcText})`);
    }
    if (report.anchors.targetTitle || report.anchors.targetUrl) {
      lines.push(`- **探测页面**: ${report.anchors.targetTitle || '-'} (\`${report.anchors.targetUrl || '-'}\`)`);
    }
    lines.push('');

    if (ev.driftErrors && ev.driftErrors.length > 0) {
      lines.push('### 核心锚点缺失 / 漂移告警');
      lines.push('');
      for (const err of ev.driftErrors) {
        lines.push(`- \`${err.key}\`: ${err.reason}`);
      }
      lines.push('');
    }

    if (ev.driftWarnings && ev.driftWarnings.length > 0) {
      lines.push('### 可见性告警');
      lines.push('');
      for (const warn of ev.driftWarnings) {
        lines.push(`- \`${warn.key}\`: ${warn.reason}`);
      }
      lines.push('');
    }

    lines.push('| 锚点 | 核心 | 状态 | 命中选择器 | 匹配数/可见数 |');
    lines.push('|---|---|---|---|---|');
    for (const item of ev.items || []) {
      const sel = item.matchedSelector ? `\`${item.matchedSelector}\`` : '-';
      lines.push(`| \`${item.key}\` | ${item.core ? '是' : '否'} | ${item.status} | ${sel} | ${item.matchCount}/${item.visibleCount} |`);
    }
    lines.push('');
  }

  lines.push('## 证据文件索引');
  lines.push('');
  if (!report.evidenceFiles || report.evidenceFiles.length === 0) {
    lines.push('- 无额外证据文件');
  } else {
    for (const file of report.evidenceFiles) {
      const piiNote = file.requiresManualPiiReview ? '（需人工确认不含个人信息）' : '';
      lines.push(`- \`${file.path}\` — ${file.kind || 'artifact'}${piiNote}`);
    }
  }
  lines.push('');

  return lines.join('\n');
}

export function writeReleaseReport(outDir, report) {
  fs.mkdirSync(outDir, { recursive: true });
  const jsonPath = path.join(outDir, 'report.json');
  const mdPath = path.join(outDir, 'REPORT.md');
  fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  fs.writeFileSync(mdPath, renderMarkdownReport(report) + '\n', 'utf8');
  return { jsonPath, mdPath };
}
