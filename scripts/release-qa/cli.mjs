'use strict';

import path from 'node:path';
import os from 'node:os';

export const ALL_STAGES = Object.freeze([
  'healthcheck',
  'preflight',
  'anchors',
  'injection',
  'native'
]);

export const STAGE_METADATA = Object.freeze({
  healthcheck: Object.freeze({
    id: 'healthcheck',
    code: 'Stage A',
    title: 'Release 预检与本地健康检查',
    description: '串联 scripts/release.js plan（传入 --target 时）与 healthcheck --mode local'
  }),
  preflight: Object.freeze({
    id: 'preflight',
    code: 'Stage B',
    title: 'VM 就绪与环境探针',
    description: '通过 vm-ui.js 加锁、preflight、ssh-check，采集 OS / Node / Antigravity 只读版本元数据'
  }),
  anchors: Object.freeze({
    id: 'anchors',
    code: 'Stage C',
    title: 'Antigravity 上游 DOM 锚点漂移检测',
    description: '读取 agy-daddy-host/data/anchors.json，经受管 SSH+CDP 探测核心选择器命中率与截图留档'
  }),
  injection: Object.freeze({
    id: 'injection',
    code: 'Stage D',
    title: '真实宿主冷启动、CDP 注入与热重载冒烟',
    description: '同步当前版本至客户机，验证冷启动、CDP 注入、插件加载、热重载无重复挂载与进程清理'
  }),
  native: Object.freeze({
    id: 'native',
    code: 'Stage E',
    title: 'macOS 原生能力检查',
    description: '检查 agy-daddy-plugin-pet 浮窗编译/启停与清场恢复、系统托盘/辅助进程状态'
  })
});

export const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;

export function parseOnlyStages(rawOnly) {
  if (rawOnly === undefined || rawOnly === null || String(rawOnly).trim() === '') {
    return [...ALL_STAGES];
  }
  const items = String(rawOnly)
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  if (items.length === 0) {
    throw new Error('--only 不能为空，可选阶段: ' + ALL_STAGES.join(', '));
  }

  const unique = [];
  for (const item of items) {
    if (!ALL_STAGES.includes(item)) {
      throw new Error(`未知阶段 "${item}"，可选阶段: ${ALL_STAGES.join(', ')}`);
    }
    if (!unique.includes(item)) {
      unique.push(item);
    }
  }
  // Preserve canonical execution order
  return ALL_STAGES.filter((s) => unique.includes(s));
}

export function parseCliArgs(argv = process.argv.slice(2), cwd = process.cwd()) {
  const opts = {
    target: 'HEAD',
    targetProvided: false,
    outDir: path.join(os.tmpdir(), `agy-daddy-release-qa-${Date.now()}`),
    outDirProvided: false,
    vm: 'auto',
    only: [...ALL_STAGES],
    dryRun: false,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    json: false,
    help: false,
    owner: 'release-qa',
    issue: 'AGYD-RELEASE-QA',
    cdpPort: 'auto',
    cdpPortProvided: false
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
      continue;
    }
    if (arg === '--dry-run') {
      opts.dryRun = true;
      continue;
    }
    if (arg === '--json') {
      opts.json = true;
      continue;
    }

    const eqIdx = arg.indexOf('=');
    const hasEq = eqIdx !== -1;
    const key = hasEq ? arg.slice(0, eqIdx) : arg;
    const nextVal = hasEq ? arg.slice(eqIdx + 1) : argv[i + 1];

    const consumeValue = () => {
      if (!hasEq) {
        if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) {
          throw new Error(`参数 ${key} 缺少值`);
        }
        i += 1;
      }
      return nextVal;
    };

    switch (key) {
      case '--target':
        opts.target = String(consumeValue()).trim();
        if (!opts.target) throw new Error('--target 不能为空');
        opts.targetProvided = true;
        break;
      case '--out':
        opts.outDir = path.resolve(cwd, String(consumeValue()).trim());
        opts.outDirProvided = true;
        break;
      case '--vm':
        opts.vm = String(consumeValue()).trim();
        if (!opts.vm) throw new Error('--vm 不能为空');
        break;
      case '--only':
        opts.only = parseOnlyStages(consumeValue());
        break;
      case '--timeout': {
        const ms = Number(consumeValue());
        if (!Number.isFinite(ms) || ms <= 0) {
          throw new Error(`--timeout 必须为正整数毫秒数，收到: ${nextVal}`);
        }
        opts.timeoutMs = Math.floor(ms);
        break;
      }
      case '--owner':
        opts.owner = String(consumeValue()).trim() || 'release-qa';
        break;
      case '--issue':
        opts.issue = String(consumeValue()).trim() || 'AGYD-RELEASE-QA';
        break;
      case '--cdp-port': {
        const rawPort = String(consumeValue()).trim();
        if (rawPort.toLowerCase() === 'auto') {
          opts.cdpPort = 'auto';
          opts.cdpPortProvided = false;
          break;
        }
        const port = Number(rawPort);
        if (!Number.isInteger(port) || port <= 0 || port > 65535) {
          throw new Error(`--cdp-port 必须为合法端口号 (1-65535) 或 auto，收到: ${nextVal}`);
        }
        opts.cdpPort = port;
        opts.cdpPortProvided = true;
        break;
      }
      default:
        throw new Error(`未知参数: ${arg}`);
    }
  }

  return opts;
}

export function buildDryRunPlan(opts) {
  const vmRequired = opts.only.some((s) => s !== 'healthcheck');
  return {
    ok: true,
    mode: 'dry-run',
    target: opts.target,
    targetProvided: opts.targetProvided,
    outDir: opts.outDir,
    vm: opts.vm,
    vmRequired,
    timeoutMs: opts.timeoutMs,
    cdpPort: opts.cdpPort,
    cdpPortMode: opts.cdpPort === 'auto' ? 'auto-discover' : 'explicit',
    stages: opts.only.map((id) => ({
      ...STAGE_METADATA[id],
      selected: true
    })),
    safetyRules: [
      '严格通过 .agents/skills/vm-ui-verification/scripts/vm-ui.js 托管 VM 锁、预检、清场、恢复与解锁',
      '绝不触碰宿主机桌面或向宿主机发送截图/输入动作',
      '仅采集 OS/Node/Antigravity 只读版本元数据，绝不采集或落盘账号/Token/隐私信息',
      'BLOCKED / SKIPPED 阶段绝不伪装为 PASS'
    ]
  };
}

export function formatUsage() {
  return [
    'Usage: node scripts/release-qa/run-release-suite.mjs [options]',
    '',
    'Options:',
    '  --target <version-or-ref>                  Release tag or git ref (default: HEAD)',
    '  --out <dir>                                Evidence output directory (default: tmp dir)',
    '  --vm <name|auto>                           VM slot name or auto (default: auto)',
    '  --only <preflight,healthcheck,anchors,injection,native>',
    '                                             Comma-separated subset of stages',
    '  --dry-run                                  Print execution plan without touching VM',
    '  --timeout <ms>                             Outer hard timeout in ms (default: 600000)',
    '  --cdp-port <port|auto>                     Guest Antigravity CDP port or auto-discover (default: auto)',
    '  --owner <name>                             VM lock owner label (default: release-qa)',
    '  --issue <id>                               VM lock issue label (default: AGYD-RELEASE-QA)',
    '  --json                                     Print structured JSON result to stdout',
    '  --help, -h                                 Show this help message'
  ].join('\n');
}
