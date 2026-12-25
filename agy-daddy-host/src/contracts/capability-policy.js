// @ts-check
'use strict';

const path = require('node:path');
const {
  TRUST_LEVELS,
  STATIC_PERMISSIONS,
  HIGH_RISK_PERMISSIONS,
  T1_RESTRICTED_PERMISSIONS
} = require('./constants');

const SECRET_ENV_NAMES = Object.freeze(new Set([
  'GITHUB_TOKEN',
  'GH_TOKEN',
  'NPM_TOKEN',
  'NODE_AUTH_TOKEN',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
  'AZURE_CLIENT_SECRET',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'GEMINI_API_KEY',
  'STRIPE_SECRET_KEY',
  'SSH_AUTH_SOCK'
]));

const SECRET_ENV_PATTERN = /(?:^|_)(?:TOKEN|SECRET|API_KEY|APIKEY|PRIVATE_KEY|PASSWORD|PASSWD|CREDENTIAL|CREDENTIALS|AUTH_KEY|ACCESS_KEY|CLIENT_SECRET)$/i;

const DANGEROUS_RUNTIME_ENV_NAMES = Object.freeze(new Set([
  'NODE_OPTIONS',
  'NODE_EXTRA_CA_CERTS',
  'NODE_REDIRECT_WARNINGS',
  'NODE_PATH',
  'NODE_REPL_HISTORY',
  'NODE_TLS_REJECT_UNAUTHORIZED',
  'NODE_V8_COVERAGE',
  'NODE_DEBUG',
  'NODE_INSPECT',
  'ELECTRON_RUN_AS_NODE',
  'ELECTRON_NO_ASAR',
  'ELECTRON_ENABLE_LOGGING',
  'UV_THREADPOOL_SIZE',
  'LD_PRELOAD',
  'LD_LIBRARY_PATH',
  'LD_AUDIT',
  'DYLD_INSERT_LIBRARIES',
  'DYLD_LIBRARY_PATH',
  'DYLD_FRAMEWORK_PATH',
  'DYLD_FALLBACK_LIBRARY_PATH',
  'BASH_ENV',
  'ENV',
  'ZDOTDIR',
  'IFS',
  'PYTHONPATH',
  'PYTHONSTARTUP',
  'PERL5OPT',
  'RUBYOPT',
  'JAVA_TOOL_OPTIONS'
]));

function isSecretEnvVar(name) {
  const key = String(name || '').trim();
  if (!key) return false;
  if (SECRET_ENV_NAMES.has(key.toUpperCase())) return true;
  return SECRET_ENV_PATTERN.test(key);
}

function isDangerousRuntimeEnvVar(name) {
  const key = String(name || '').trim();
  if (!key) return false;
  const upper = key.toUpperCase();
  if (DANGEROUS_RUNTIME_ENV_NAMES.has(upper)) return true;
  if (upper.startsWith('LD_') || upper.startsWith('DYLD_')) return true;
  if (upper.startsWith('NODE_') && upper !== 'NODE_ENV' && upper !== 'NODE_TEST_CONTEXT') return true;
  return false;
}

function isDisallowedWorkerEnvVar(name) {
  return isSecretEnvVar(name) || isDangerousRuntimeEnvVar(name);
}

const FORBIDDEN_FS_PATH_PATTERNS = Object.freeze([
  /^\/+$/,
  /^~\/?$/,
  /^[A-Za-z]:[\\/]?$/,
  /^\/\//,
  /(?:^|\/)\.ssh(?:$|\/)/i,
  /(?:^|\/)\.aws(?:$|\/)/i,
  /(?:^|\/)\.gnupg(?:$|\/)/i,
  /(?:^|\/)\.kube(?:$|\/)/i,
  /(?:^|\/)\.netrc$/i,
  /(?:^|\/)\.npmrc$/i,
  /^\/(?:private\/)?etc(?:$|\/)/i,
  /^\/(?:proc|sys|dev)(?:$|\/)/i,
  /^[A-Za-z]:\/Windows(?:$|\/)/i
]);

function normalizeSlashPath(raw) {
  const forward = String(raw || '').trim().replace(/\\/g, '/');
  if (!forward) return '';
  if (/^\/\/[?.]\//.test(forward) || forward.startsWith('//')) return forward;
  const collapsed = forward.replace(/\/+/g, '/');
  if (/^[A-Za-z]:\/?$/.test(collapsed)) {
    return collapsed.length === 2 ? `${collapsed}/` : collapsed;
  }
  return collapsed.length > 1 ? collapsed.replace(/\/+$/, '') : collapsed;
}

function isForbiddenFsPath(rawPath, options = {}) {
  if (typeof rawPath !== 'string') return true;
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes('\0') || /[*?]/.test(trimmed)) return true;
  if (/^\\\\[?.]\\/.test(trimmed) || trimmed.startsWith('\\\\') || trimmed.startsWith('//')) return true;
  const normalized = normalizeSlashPath(trimmed);
  if (!normalized || normalized.split('/').includes('..')) return true;
  if (FORBIDDEN_FS_PATH_PATTERNS.some((re) => re.test(normalized))) return true;
  if (options && options.homeDir) {
    const normHome = normalizeSlashPath(options.homeDir);
    if (normHome) {
      const isWin = process.platform === 'win32' || /^[A-Za-z]:\//.test(normalized) || /^[A-Za-z]:\//.test(normHome);
      const cmpPath = isWin ? normalized.toLowerCase() : normalized;
      const cmpHome = isWin ? normHome.toLowerCase() : normHome;
      if (cmpPath === cmpHome || cmpHome.startsWith(cmpPath === '/' ? '/' : `${cmpPath}/`)) {
        return true;
      }
    }
  }
  return false;
}

const CAPABILITY_POLICY_TABLE = Object.freeze({
  'dom:read': Object.freeze({
    id: 'dom:read',
    category: 'dom',
    access: 'read',
    trust: Object.freeze({ T0: 'auto', T1: 'auto', T2: 'auto' }),
    enforcement: 'declarative',
    enforcementNote: '声明式权限，在浏览器渲染世界读取 DOM，Node worker 无强制限制'
  }),
  'dom:write': Object.freeze({
    id: 'dom:write',
    category: 'dom',
    access: 'write',
    trust: Object.freeze({ T0: 'auto', T1: 'auto', T2: 'auto' }),
    enforcement: 'declarative',
    enforcementNote: '声明式权限，在浏览器渲染世界写入 DOM，Node worker 无强制限制'
  }),
  'page:main-world': Object.freeze({
    id: 'page:main-world',
    category: 'dom',
    access: 'control',
    trust: Object.freeze({ T0: 'auto', T1: 'confirm', T2: 'confirm' }),
    enforcement: 'host-api-enforced',
    enforcementNote: '宿主注入器与静态门禁控制，社区与第三方插件禁止主世界注入'
  }),
  'rpc:read': Object.freeze({
    id: 'rpc:read',
    category: 'rpc',
    access: 'read',
    trust: Object.freeze({ T0: 'auto', T1: 'auto', T2: 'auto' }),
    enforcement: 'host-api-enforced',
    enforcementNote: '宿主 IPC 白名单（RPC_READ_ALLOWLIST）强制校验'
  }),
  'rpc:write': Object.freeze({
    id: 'rpc:write',
    category: 'rpc',
    access: 'write',
    trust: Object.freeze({ T0: 'auto', T1: 'confirm', T2: 'confirm' }),
    enforcement: 'host-api-enforced',
    enforcementNote: '宿主 IPC 白名单（RPC_WRITE_ALLOWLIST）与权限校验强制隔离'
  }),
  'bridge:route': Object.freeze({
    id: 'bridge:route',
    category: 'bridge',
    access: 'write',
    trust: Object.freeze({ T0: 'auto', T1: 'auto', T2: 'auto' }),
    enforcement: 'host-api-enforced',
    enforcementNote: '宿主 Bridge 路由注册门禁强制校验'
  }),
  'fs:plugin-data': Object.freeze({
    id: 'fs:plugin-data',
    category: 'fs',
    access: 'write',
    trust: Object.freeze({ T0: 'auto', T1: 'auto', T2: 'auto' }),
    enforcement: 'enforced',
    enforcementNote: 'Node --permission 仅允许读写本插件数据目录及只读插件目录'
  }),
  'fs:brain-read': Object.freeze({
    id: 'fs:brain-read',
    category: 'fs',
    access: 'read',
    trust: Object.freeze({ T0: 'auto', T1: 'auto', T2: 'auto' }),
    enforcement: 'enforced',
    enforcementNote: 'Node --permission 仅开放 ~/.gemini/antigravity/brain 等目录只读'
  }),
  'fs:user-files': Object.freeze({
    id: 'fs:user-files',
    category: 'fs',
    access: 'write',
    trust: Object.freeze({ T0: 'auto', T1: 'warn-auto', T2: 'confirm' }),
    enforcement: 'enforced',
    enforcementNote: '写权限默认仅限本插件数据目录；fs:user-files 默认开放显式配置的工作区与声明路径只读，并可通过宿主动态授权指定工作区目录读写'
  }),
  'net:listen': Object.freeze({
    id: 'net:listen',
    category: 'net',
    access: 'control',
    trust: Object.freeze({ T0: 'auto', T1: 'warn-auto', T2: 'confirm' }),
    enforcement: 'declarative',
    enforcementNote: '声明式权限，Node 22/24 进程级未限制网络监听（未强制）'
  }),
  'net:outbound:*': Object.freeze({
    id: 'net:outbound:*',
    category: 'net',
    access: 'write',
    trust: Object.freeze({ T0: 'auto', T1: 'warn-auto', T2: 'confirm' }),
    enforcement: 'host-api-enforced',
    enforcementNote: '仅在 host.net.fetch 上强制校验，Node 22/24 进程级未限制原始网络出站（未强制）'
  }),
  'process:spawn': Object.freeze({
    id: 'process:spawn',
    category: 'process',
    access: 'exec',
    trust: Object.freeze({ T0: 'auto', T1: 'confirm', T2: 'confirm' }),
    enforcement: 'enforced',
    enforcementNote: 'Node --permission 通过 --allow-child-process 进程级强制隔离'
  }),
  'host:launch-args': Object.freeze({
    id: 'host:launch-args',
    category: 'host',
    access: 'control',
    trust: Object.freeze({ T0: 'auto', T1: 'confirm', T2: 'confirm' }),
    enforcement: 'host-api-enforced',
    enforcementNote: '宿主 Hook 注册门禁强制校验，worker 需持有 host:launch-args 权限方可注册 hostLaunchArgs/hostLaunchEnv'
  }),
  'host:control': Object.freeze({
    id: 'host:control',
    category: 'host',
    access: 'control',
    trust: Object.freeze({ T0: 'auto', T1: 'confirm', T2: 'confirm' }),
    enforcement: 'host-api-enforced',
    enforcementNote: '宿主 IPC 白名单（HOST_CONTROL_ROUTE_ALLOWLIST）强制校验'
  }),
  'native:install': Object.freeze({
    id: 'native:install',
    category: 'native',
    access: 'write',
    trust: Object.freeze({ T0: 'auto', T1: 'warn-auto', T2: 'confirm' }),
    enforcement: 'host-api-enforced',
    enforcementNote: '宿主安装器控制原生规则同步，非 T0 受限'
  }),
  'ui:desktop-overlay': Object.freeze({
    id: 'ui:desktop-overlay',
    category: 'ui',
    access: 'write',
    trust: Object.freeze({ T0: 'auto', T1: 'warn-auto', T2: 'confirm' }),
    enforcement: 'host-api-enforced',
    enforcementNote: '宿主 IPC 覆盖层窗口门禁强制校验'
  }),
  'notifications:channel': Object.freeze({
    id: 'notifications:channel',
    category: 'notifications',
    access: 'write',
    trust: Object.freeze({ T0: 'auto', T1: 'warn-auto', T2: 'confirm' }),
    enforcement: 'host-api-enforced',
    enforcementNote: '宿主通知底座通道注册门禁强制校验，需持有 notifications:channel 权限方可注册通知通道'
  }),
  'git:read': Object.freeze({
    id: 'git:read',
    category: 'git',
    access: 'read',
    trust: Object.freeze({ T0: 'auto', T1: 'warn-auto', T2: 'confirm' }),
    enforcement: 'host-api-enforced',
    enforcementNote: '宿主 Git 底座只读接口门禁强制校验，需持有 git:read 权限方可读取工作区状态、diff 与恢复点'
  }),
  'git:write': Object.freeze({
    id: 'git:write',
    category: 'git',
    access: 'write',
    trust: Object.freeze({ T0: 'auto', T1: 'confirm', T2: 'confirm' }),
    enforcement: 'host-api-enforced',
    enforcementNote: '宿主 Git 底座写接口门禁强制校验，需持有 git:write 权限方可执行按 hunk/文件接受、回退与恢复点恢复'
  }),
  'github:read': Object.freeze({
    id: 'github:read',
    category: 'github',
    access: 'read',
    trust: Object.freeze({ T0: 'auto', T1: 'warn-auto', T2: 'confirm' }),
    enforcement: 'host-api-enforced',
    enforcementNote: '宿主 GitHub 连接只读接口门禁强制校验，需持有 github:read 权限方可读取 issue、PR 与 PR diff'
  }),
  'github:write': Object.freeze({
    id: 'github:write',
    category: 'github',
    access: 'write',
    trust: Object.freeze({ T0: 'auto', T1: 'confirm', T2: 'confirm' }),
    enforcement: 'host-api-enforced',
    enforcementNote: '宿主 GitHub 连接写接口门禁强制校验，需持有 github:write 权限方可执行 PR/issue 评论与审批'
  }),
  'agents:adapter': Object.freeze({
    id: 'agents:adapter',
    category: 'agents',
    access: 'write',
    trust: Object.freeze({ T0: 'auto', T1: 'warn-auto', T2: 'confirm' }),
    enforcement: 'host-api-enforced',
    enforcementNote: '宿主外部 Agent 底座适配器注册与托管进程门禁强制校验，需持有 agents:adapter 权限方可注册适配器与请求宿主托管子进程'
  }),
  'approvals:request': Object.freeze({
    id: 'approvals:request',
    category: 'approvals',
    access: 'write',
    trust: Object.freeze({ T0: 'auto', T1: 'warn-auto', T2: 'confirm' }),
    enforcement: 'host-api-enforced',
    enforcementNote: '宿主审批队列申请门禁强制校验，需持有 approvals:request 权限方可发起高危动作审批请求'
  }),
  'approvals:respond': Object.freeze({
    id: 'approvals:respond',
    category: 'approvals',
    access: 'control',
    trust: Object.freeze({ T0: 'auto', T1: 'confirm', T2: 'confirm' }),
    enforcement: 'host-api-enforced',
    enforcementNote: '宿主审批队列决议门禁强制校验，需持有 approvals:respond 权限方可执行批准或拒绝'
  }),
  'env:*': Object.freeze({
    id: 'env:*',
    category: 'env',
    access: 'read',
    trust: Object.freeze({ T0: 'auto', T1: 'confirm', T2: 'confirm' }),
    enforcement: 'enforced',
    enforcementNote: 'worker 启动环境变量白名单强制隔离，凭证类变量对非 T0 一律拒绝'
  })
});

const WORKER_IPC_CAPABILITY_TABLE = Object.freeze({
  registerRoute: Object.freeze({
    access: 'write',
    requiredPermission: 'bridge:route',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  rpcGetOrigin: Object.freeze({
    access: 'read',
    requiredPermission: null,
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  rpcCall: Object.freeze({
    access: 'write',
    requiredPermission: null, // 由 createScopedRpcClient 按 RPC_READ_ALLOWLIST / RPC_WRITE_ALLOWLIST 校验
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  provideService: Object.freeze({
    access: 'write',
    requiredPermission: null,
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  callService: Object.freeze({
    access: 'write',
    requiredPermission: null,
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  hasService: Object.freeze({
    access: 'read',
    requiredPermission: null,
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  emitEvent: Object.freeze({
    access: 'write',
    requiredPermission: null,
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  subscribeEvent: Object.freeze({
    access: 'read',
    requiredPermission: null,
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  setState: Object.freeze({
    access: 'write',
    requiredPermission: null,
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  getState: Object.freeze({
    access: 'read',
    requiredPermission: null,
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  subscribeState: Object.freeze({
    access: 'read',
    requiredPermission: null,
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  getSettings: Object.freeze({
    access: 'read',
    requiredPermission: null,
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  updateSettings: Object.freeze({
    access: 'write',
    requiredPermission: null,
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  registerCommand: Object.freeze({
    access: 'write',
    requiredPermission: null,
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  unregisterCommand: Object.freeze({
    access: 'write',
    requiredPermission: null,
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  executeCommand: Object.freeze({
    access: 'write',
    requiredPermission: null,
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  registerTrayMenuItem: Object.freeze({
    access: 'write',
    requiredPermission: null,
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  updateTrayMenuItem: Object.freeze({
    access: 'write',
    requiredPermission: null,
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  unregisterTrayMenuItem: Object.freeze({
    access: 'write',
    requiredPermission: null,
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  listTrayMenuItems: Object.freeze({
    access: 'read',
    requiredPermission: null,
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'overlay:isSupported': Object.freeze({
    access: 'read',
    requiredPermission: null,
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'overlay:listWindows': Object.freeze({
    access: 'read',
    requiredPermission: null,
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'overlay:createWindow': Object.freeze({
    access: 'write',
    requiredPermission: 'ui:desktop-overlay',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'overlay:setScene': Object.freeze({
    access: 'write',
    requiredPermission: 'ui:desktop-overlay',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'overlay:updateState': Object.freeze({
    access: 'write',
    requiredPermission: 'ui:desktop-overlay',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'overlay:setBounds': Object.freeze({
    access: 'write',
    requiredPermission: 'ui:desktop-overlay',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'overlay:setVisible': Object.freeze({
    access: 'write',
    requiredPermission: 'ui:desktop-overlay',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'overlay:dispose': Object.freeze({
    access: 'write',
    requiredPermission: 'ui:desktop-overlay',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'overlay:disposeAll': Object.freeze({
    access: 'write',
    requiredPermission: 'ui:desktop-overlay',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  hostControl: Object.freeze({
    access: 'control',
    requiredPermission: 'host:control',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  registerHook: Object.freeze({
    access: 'control',
    requiredPermission: 'host:launch-args',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  unregisterHook: Object.freeze({
    access: 'control',
    requiredPermission: 'host:launch-args',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'notifications:registerChannel': Object.freeze({
    access: 'write',
    requiredPermission: 'notifications:channel',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'notifications:unregisterChannel': Object.freeze({
    access: 'write',
    requiredPermission: 'notifications:channel',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'notifications:listChannels': Object.freeze({
    access: 'read',
    requiredPermission: null,
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'notifications:getChannelConfig': Object.freeze({
    access: 'read',
    requiredPermission: 'notifications:channel',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'notifications:subscribeChannelConfig': Object.freeze({
    access: 'read',
    requiredPermission: 'notifications:channel',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'git:status': Object.freeze({
    access: 'read',
    requiredPermission: 'git:read',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'git:changes': Object.freeze({
    access: 'read',
    requiredPermission: 'git:read',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'git:diff': Object.freeze({
    access: 'read',
    requiredPermission: 'git:read',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'git:listRecoveryPoints': Object.freeze({
    access: 'read',
    requiredPermission: 'git:read',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'git:accept': Object.freeze({
    access: 'write',
    requiredPermission: 'git:write',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'git:reject': Object.freeze({
    access: 'write',
    requiredPermission: 'git:write',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'git:restoreRecoveryPoint': Object.freeze({
    access: 'write',
    requiredPermission: 'git:write',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'git:listBranches': Object.freeze({
    access: 'read',
    requiredPermission: 'git:read',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'git:createBranch': Object.freeze({
    access: 'write',
    requiredPermission: 'git:write',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'git:checkoutBranch': Object.freeze({
    access: 'write',
    requiredPermission: 'git:write',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'git:commit': Object.freeze({
    access: 'write',
    requiredPermission: 'git:write',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'git:push': Object.freeze({
    access: 'write',
    requiredPermission: 'git:write',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'git:merge': Object.freeze({
    access: 'write',
    requiredPermission: 'git:write',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'git:listWorktrees': Object.freeze({
    access: 'read',
    requiredPermission: 'git:read',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'git:createWorktree': Object.freeze({
    access: 'write',
    requiredPermission: 'git:write',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'git:removeWorktree': Object.freeze({
    access: 'write',
    requiredPermission: 'git:write',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'github:repoInfo': Object.freeze({
    access: 'read',
    requiredPermission: 'github:read',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'github:listIssues': Object.freeze({
    access: 'read',
    requiredPermission: 'github:read',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'github:getIssue': Object.freeze({
    access: 'read',
    requiredPermission: 'github:read',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'github:listPulls': Object.freeze({
    access: 'read',
    requiredPermission: 'github:read',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'github:getPull': Object.freeze({
    access: 'read',
    requiredPermission: 'github:read',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'github:getPullDiff': Object.freeze({
    access: 'read',
    requiredPermission: 'github:read',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'github:commentIssue': Object.freeze({
    access: 'write',
    requiredPermission: 'github:write',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'github:commentPull': Object.freeze({
    access: 'write',
    requiredPermission: 'github:write',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'github:reviewPull': Object.freeze({
    access: 'write',
    requiredPermission: 'github:write',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'github:getPullChecks': Object.freeze({
    access: 'read',
    requiredPermission: 'github:read',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'github:listWorkflowRuns': Object.freeze({
    access: 'read',
    requiredPermission: 'github:read',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'github:listReleases': Object.freeze({
    access: 'read',
    requiredPermission: 'github:read',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'github:createIssue': Object.freeze({
    access: 'write',
    requiredPermission: 'github:write',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'github:updateIssue': Object.freeze({
    access: 'write',
    requiredPermission: 'github:write',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'github:createPull': Object.freeze({
    access: 'write',
    requiredPermission: 'github:write',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'github:mergePull': Object.freeze({
    access: 'write',
    requiredPermission: 'github:write',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'agents:registerAdapter': Object.freeze({
    access: 'write',
    requiredPermission: 'agents:adapter',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'agents:unregisterAdapter': Object.freeze({
    access: 'write',
    requiredPermission: 'agents:adapter',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'agents:listAdapters': Object.freeze({
    access: 'read',
    requiredPermission: null,
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'agents:sessionEvent': Object.freeze({
    access: 'write',
    requiredPermission: 'agents:adapter',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'agents:spawnProcess': Object.freeze({
    access: 'exec',
    requiredPermission: 'agents:adapter',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'agents:killProcess': Object.freeze({
    access: 'exec',
    requiredPermission: 'agents:adapter',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'agents:probeRuntime': Object.freeze({
    access: 'read',
    requiredPermission: 'agents:adapter',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'agents:browseExecutable': Object.freeze({
    access: 'read',
    requiredPermission: 'agents:adapter',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'agents:runAcp': Object.freeze({
    access: 'exec',
    requiredPermission: 'agents:adapter',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'agents:startSession': Object.freeze({
    access: 'write',
    requiredPermission: 'agents:adapter',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'agents:sendMessage': Object.freeze({
    access: 'write',
    requiredPermission: 'agents:adapter',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'agents:getSession': Object.freeze({
    access: 'read',
    requiredPermission: null,
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'agents:listSessions': Object.freeze({
    access: 'read',
    requiredPermission: null,
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'agents:cancelSession': Object.freeze({
    access: 'write',
    requiredPermission: 'agents:adapter',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'agents:stopSession': Object.freeze({
    access: 'write',
    requiredPermission: 'agents:adapter',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'agents:grantSessionPermission': Object.freeze({
    access: 'write',
    requiredPermission: 'agents:adapter',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'agents:getSessionHandoff': Object.freeze({
    access: 'read',
    requiredPermission: null,
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'agents:getHandoffHistory': Object.freeze({
    access: 'read',
    requiredPermission: null,
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'agents:listWslDistros': Object.freeze({
    access: 'read',
    requiredPermission: 'agents:adapter',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'approvals:request': Object.freeze({
    access: 'write',
    requiredPermission: 'approvals:request',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'approvals:requestAndWait': Object.freeze({
    access: 'write',
    requiredPermission: 'approvals:request',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'approvals:waitForDecision': Object.freeze({
    access: 'read',
    requiredPermission: null,
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'approvals:resolve': Object.freeze({
    access: 'write',
    requiredPermission: 'approvals:respond',
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'approvals:cancel': Object.freeze({
    access: 'write',
    requiredPermission: null,
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'approvals:get': Object.freeze({
    access: 'read',
    requiredPermission: null,
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'approvals:list': Object.freeze({
    access: 'read',
    requiredPermission: null,
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'workspace:listWorktreeSessions': Object.freeze({
    access: 'read',
    requiredPermission: null,
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'workspace:getWorktreeExposureConfig': Object.freeze({
    access: 'read',
    requiredPermission: null,
    allowedTrustLevels: Object.freeze(['T0', 'T1', 'T2'])
  }),
  'workspace:setWorktreeExposureConfig': Object.freeze({
    access: 'write',
    requiredPermission: null,
    allowedTrustLevels: Object.freeze(['T0'])
  })
});

function getCapabilityPolicy(perm) {
  if (typeof perm !== 'string' || !perm) return null;
  if (Object.prototype.hasOwnProperty.call(CAPABILITY_POLICY_TABLE, perm)) {
    return CAPABILITY_POLICY_TABLE[perm];
  }
  if (perm.startsWith('net:outbound:')) {
    const domain = perm.slice('net:outbound:'.length);
    if (!domain || (domain !== '*' && !/^[a-zA-Z0-9*.-]+(?::\d+)?$/.test(domain))) {
      return null;
    }
    return {
      ...CAPABILITY_POLICY_TABLE['net:outbound:*'],
      id: perm
    };
  }
  if (perm.startsWith('env:')) {
    const varName = perm.slice('env:'.length);
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(varName)) return null;
    const disallowed = isDisallowedWorkerEnvVar(varName);
    return {
      ...CAPABILITY_POLICY_TABLE['env:*'],
      id: perm,
      trust: disallowed
        ? Object.freeze({ T0: 'auto', T1: 'deny', T2: 'deny' })
        : CAPABILITY_POLICY_TABLE['env:*'].trust
    };
  }
  return null;
}

const HOST_COMMAND_REQUIRED_PERMISSIONS = Object.freeze({
  'host.focusWindow': 'host:control',
  'host.openSession': 'host:control',
  'host.openPluginSettings': 'host:control'
});

function assertHostCommandAllowed(commandId, callerPermissions = [], callerPluginId = '') {
  if (!callerPluginId || callerPluginId === '__host__') return null;
  const required = HOST_COMMAND_REQUIRED_PERMISSIONS[commandId] || 'host:control';
  const granted = Array.isArray(callerPermissions) ? callerPermissions : [];
  if (!granted.includes(required)) {
    /** @type {Error & { code?: string, statusCode?: number }} */
    const err = new Error(`PERMISSION_DENIED: plugin ${callerPluginId} lacks ${required} to execute host command ${commandId}`);
    err.code = 'PERMISSION_DENIED';
    err.statusCode = 403;
    throw err;
  }
  return required;
}

function assertWorkerIpcAllowed(action, trustLevel = 'T2', grantedPermissions = []) {
  if (!Object.prototype.hasOwnProperty.call(WORKER_IPC_CAPABILITY_TABLE, action)) {
    /** @type {Error & { code?: string }} */
    const err = new Error(`IPC_ACTION_DENIED: Unknown or disallowed worker IPC action: ${String(action)}`);
    err.code = 'IPC_ACTION_DENIED';
    throw err;
  }
  const spec = WORKER_IPC_CAPABILITY_TABLE[action];
  if (!TRUST_LEVELS.includes(trustLevel) || !spec.allowedTrustLevels.includes(trustLevel)) {
    /** @type {Error & { code?: string }} */
    const err = new Error(`IPC_ACTION_DENIED: Trust level ${String(trustLevel)} cannot invoke ${action}`);
    err.code = 'IPC_ACTION_DENIED';
    throw err;
  }
  if (spec.requiredPermission) {
    const granted = Array.isArray(grantedPermissions) ? grantedPermissions : [];
    if (!granted.includes(spec.requiredPermission)) {
      /** @type {Error & { code?: string }} */
      const err = new Error(`PERMISSION_DENIED: missing required capability ${spec.requiredPermission} for ${action}`);
      err.code = 'PERMISSION_DENIED';
      throw err;
    }
  }
  return spec;
}

function buildPluginCapabilityReport(manifest, trustPolicy = {}, isolationMeta = null) {
  const trustLevel = trustPolicy.trustLevel || 'T2';
  const nodeIsolation = trustPolicy.nodeIsolation || (trustLevel === 'T0' ? 'in-process' : 'worker');
  const permissionModel = isolationMeta?.permissionModel || (nodeIsolation === 'worker' ? 'pending' : 'in-process');
  const refusalReason = isolationMeta?.refusalReason ? String(isolationMeta.refusalReason) : null;
  const permModelActive = nodeIsolation === 'worker' && permissionModel !== 'unsupported' && permissionModel !== 'pending';
  const envWhitelistActive = nodeIsolation === 'worker' ? Boolean(isolationMeta?.envWhitelistActive) : false;
  const grantedList = Array.isArray(trustPolicy.granted) ? trustPolicy.granted : [];
  const grantedEnv = Array.isArray(trustPolicy.grantedEnv)
    ? trustPolicy.grantedEnv
    : (Array.isArray(isolationMeta?.grantedEnv) ? isolationMeta.grantedEnv : []);

  const grantedCapabilities = grantedList.map((perm) => {
    const policy = getCapabilityPolicy(perm);
    const baseEnforcement = policy ? policy.enforcement : 'declarative';
    let enforcement = baseEnforcement;
    let enforced = baseEnforcement === 'enforced' || baseEnforcement === 'host-api-enforced';
    let enforcementLabel = '仅声明';
    let note = policy?.enforcementNote || '声明式权限';

    if (nodeIsolation === 'in-process' && (perm.startsWith('fs:') || perm === 'process:spawn' || perm.startsWith('env:'))) {
      enforcement = 'in-process-trusted';
      enforced = false;
      enforcementLabel = '主进程信任';
      note = 'T0 官方插件在宿主进程内运行（无独立进程沙箱）';
    } else if (nodeIsolation === 'in-process') {
      enforcementLabel = baseEnforcement === 'host-api-enforced'
        ? (perm.startsWith('net:outbound:') ? '仅 fetch 校验' : 'IPC 强制')
        : '主进程信任';
      note = baseEnforcement === 'host-api-enforced'
        ? (policy?.enforcementNote || '宿主 API 门禁校验')
        : 'T0 官方插件在宿主进程内运行（无独立进程沙箱）';
    } else if (perm.startsWith('fs:') || perm === 'process:spawn') {
      if (permModelActive) {
        enforcement = 'enforced';
        enforced = true;
        enforcementLabel = '已启用';
      } else if (permissionModel === 'pending') {
        enforcement = 'pending';
        enforced = false;
        enforcementLabel = '未启动';
        note = 'worker 尚未启动，Node --permission 隔离待启动后生效';
      } else {
        enforcement = 'unsupported';
        enforced = false;
        enforcementLabel = '未启用';
        note = '当前运行时不支持 Node --permission，已拒绝启动非 T0 worker';
      }
    } else if (perm.startsWith('env:')) {
      if (envWhitelistActive) {
        enforcement = 'enforced';
        enforced = true;
        enforcementLabel = '已启用';
      } else if (permissionModel === 'pending') {
        enforcement = 'pending';
        enforced = false;
        enforcementLabel = '未启动';
        note = 'worker 尚未启动，环境变量白名单待启动后生效';
      } else {
        enforcement = 'unsupported';
        enforced = false;
        enforcementLabel = '未启用';
        note = '当前运行时隔离未启用，worker 未启动';
      }
    } else if (perm.startsWith('net:outbound:')) {
      enforcement = 'host-api-enforced';
      enforced = true;
      enforcementLabel = '仅 fetch 校验';
    } else if (baseEnforcement === 'host-api-enforced') {
      enforcement = 'host-api-enforced';
      enforced = true;
      enforcementLabel = 'IPC 强制';
    }

    return {
      permission: perm,
      category: policy?.category || 'other',
      access: policy?.access || 'read',
      enforcement,
      enforcementLabel,
      enforced,
      note
    };
  });

  const enforcedItems = [];
  const nonEnforcedItems = [];
  let t2Warning = null;
  if (nodeIsolation === 'worker') {
    enforcedItems.push('宿主 IPC 能力表与 RPC 白名单校验');
    if (permModelActive) {
      if (envWhitelistActive) {
        enforcedItems.push('环境变量白名单（已屏蔽凭证与危险运行时注入变量）');
      } else {
        nonEnforcedItems.push('环境变量白名单未激活');
      }
      enforcedItems.push(`文件系统隔离（Node ${permissionModel}）`);
      enforcedItems.push(
        grantedList.includes('process:spawn')
          ? '子进程权限（已显式授权 --allow-child-process）'
          : '子进程禁止（Node --permission 拦截 spawn/exec）'
      );
      t2Warning = 'T2 未审核插件已启用进程级隔离（env 白名单 + 文件系统 + spawn + IPC 能力表），但原始网络（net）与页面 DOM 仍为声明式权限，未强制限网。';
    } else if (permissionModel === 'pending') {
      nonEnforcedItems.push('worker 未启动（env 白名单与 Node --permission 文件/子进程隔离待启动后生效）');
      t2Warning = 'T2 未审核插件当前未启动；启动后将启用进程级隔离（env 白名单 + 文件系统 + spawn + IPC 能力表），但原始网络（net）与页面 DOM 仍为声明式权限，未强制限网。';
    } else {
      const reasonSuffix = refusalReason ? `（${refusalReason}）` : '';
      nonEnforcedItems.push(`当前运行时不支持 Node --permission，文件系统与子进程隔离未启用，宿主已拒绝启动非 T0 worker${reasonSuffix}`);
      t2Warning = `T2 未审核插件：当前运行时不支持 Node --permission，进程级隔离未启用，宿主已拒绝启动该插件的 worker${reasonSuffix}。`;
    }
    nonEnforcedItems.push('原始网络出站/监听（Node 22/24 未进程级限网，仅 host.net.fetch 受 net:outbound:* 约束）');
    if (grantedList.some((p) => p.startsWith('dom:'))) {
      nonEnforcedItems.push('页面 DOM 读写（运行于浏览器隔离世界，无细粒度 DOM 拦截）');
    }
  } else {
    enforcedItems.push('仅 RPC / Bridge 等宿主 API 白名单');
    nonEnforcedItems.push('T0 官方插件运行于宿主主进程内，未启用子进程沙箱');
  }

  return {
    trustLevel,
    badge: trustPolicy.badge || (trustLevel === 'T2' ? '未审核' : (trustLevel === 'T1' ? '社区已审' : '官方')),
    nodeIsolation,
    permissionModel,
    envWhitelistActive,
    refusalReason,
    grantedEnv,
    grantedFsPaths: Array.isArray(trustPolicy.grantedFsPaths) ? trustPolicy.grantedFsPaths : [],
    approvedWritePaths: Array.isArray(isolationMeta?.approvedWritePaths) ? [...isolationMeta.approvedWritePaths] : [],
    fsWritePaths: Array.isArray(isolationMeta?.fsWritePaths) ? [...isolationMeta.fsWritePaths] : [],
    grantedCapabilities,
    enforcedSummary: enforcedItems,
    declarativeSummary: nonEnforcedItems,
    t2Warning: trustLevel === 'T2' ? t2Warning : null
  };
}

module.exports = {
  SECRET_ENV_NAMES,
  SECRET_ENV_PATTERN,
  DANGEROUS_RUNTIME_ENV_NAMES,
  FORBIDDEN_FS_PATH_PATTERNS,
  CAPABILITY_POLICY_TABLE,
  WORKER_IPC_CAPABILITY_TABLE,
  HOST_COMMAND_REQUIRED_PERMISSIONS,
  isSecretEnvVar,
  isDangerousRuntimeEnvVar,
  isDisallowedWorkerEnvVar,
  isForbiddenFsPath,
  getCapabilityPolicy,
  assertWorkerIpcAllowed,
  assertHostCommandAllowed,
  buildPluginCapabilityReport,
  _deps: { path, STATIC_PERMISSIONS, HIGH_RISK_PERMISSIONS, T1_RESTRICTED_PERMISSIONS }
};
