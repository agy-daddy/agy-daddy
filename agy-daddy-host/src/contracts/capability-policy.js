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

function isSecretEnvVar(name) {
  const key = String(name || '').trim();
  if (!key) return false;
  if (SECRET_ENV_NAMES.has(key.toUpperCase())) return true;
  return SECRET_ENV_PATTERN.test(key);
}

const FORBIDDEN_FS_PATH_PATTERNS = Object.freeze([
  /^\/+$/,
  /^~\/?$/,
  /^[A-Za-z]:[\\/]?$/,
  /(?:^|[\\/])\.ssh(?:$|[\\/])/i,
  /(?:^|[\\/])\.aws(?:$|[\\/])/i,
  /(?:^|[\\/])\.gnupg(?:$|[\\/])/i,
  /(?:^|[\\/])\.kube(?:$|[\\/])/i,
  /(?:^|[\\/])\.netrc$/i,
  /(?:^|[\\/])\.npmrc$/i,
  /^\/(?:private\/)?etc(?:$|[\\/])/i,
  /^[A-Za-z]:[\\/]Windows(?:$|[\\/])/i
]);

function isForbiddenFsPath(rawPath) {
  if (typeof rawPath !== 'string') return true;
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes('\0')) return true;
  const normalized = trimmed.replace(/\\/g, '/').replace(/\/+$/, '') || '/';
  if (normalized.split('/').includes('..')) return true;
  return FORBIDDEN_FS_PATH_PATTERNS.some((re) => re.test(normalized));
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
    enforcementNote: 'Node --permission 仅开放工作区根目录及清单显式声明路径'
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
    enforcementNote: '宿主 Hook 注册门禁强制校验，worker 不直接暴露 hostLaunchArgs'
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
    const secret = isSecretEnvVar(varName);
    return {
      ...CAPABILITY_POLICY_TABLE['env:*'],
      id: perm,
      trust: secret
        ? Object.freeze({ T0: 'auto', T1: 'deny', T2: 'deny' })
        : CAPABILITY_POLICY_TABLE['env:*'].trust
    };
  }
  return null;
}

function assertWorkerIpcAllowed(action, trustLevel = 'T2', grantedPermissions = []) {
  if (!Object.prototype.hasOwnProperty.call(WORKER_IPC_CAPABILITY_TABLE, action)) {
    const err = new Error(`IPC_ACTION_DENIED: Unknown or disallowed worker IPC action: ${String(action)}`);
    err.code = 'IPC_ACTION_DENIED';
    throw err;
  }
  const spec = WORKER_IPC_CAPABILITY_TABLE[action];
  if (!TRUST_LEVELS.includes(trustLevel) || !spec.allowedTrustLevels.includes(trustLevel)) {
    const err = new Error(`IPC_ACTION_DENIED: Trust level ${String(trustLevel)} cannot invoke ${action}`);
    err.code = 'IPC_ACTION_DENIED';
    throw err;
  }
  if (spec.requiredPermission) {
    const granted = Array.isArray(grantedPermissions) ? grantedPermissions : [];
    if (!granted.includes(spec.requiredPermission)) {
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
  const grantedList = Array.isArray(trustPolicy.granted) ? trustPolicy.granted : [];
  const grantedEnv = Array.isArray(trustPolicy.grantedEnv)
    ? trustPolicy.grantedEnv
    : (Array.isArray(isolationMeta?.grantedEnv) ? isolationMeta.grantedEnv : []);

  const grantedCapabilities = grantedList.map((perm) => {
    const policy = getCapabilityPolicy(perm);
    const baseEnforcement = policy ? policy.enforcement : 'declarative';
    let enforced = baseEnforcement === 'enforced' || baseEnforcement === 'host-api-enforced';
    if (nodeIsolation === 'in-process' && (perm.startsWith('fs:') || perm === 'process:spawn' || perm.startsWith('env:'))) {
      enforced = false;
    }
    return {
      permission: perm,
      category: policy?.category || 'other',
      access: policy?.access || 'read',
      enforcement: nodeIsolation === 'in-process' && baseEnforcement === 'enforced' ? 'in-process-trusted' : baseEnforcement,
      enforced,
      note: nodeIsolation === 'in-process'
        ? 'T0 官方插件在宿主进程内运行（无独立进程沙箱）'
        : (policy?.enforcementNote || '声明式权限')
    };
  });

  const enforcedItems = [];
  const nonEnforcedItems = [];
  if (nodeIsolation === 'worker') {
    enforcedItems.push('环境变量白名单（已屏蔽 GITHUB_TOKEN / *_API_KEY 等凭证）');
    if (isolationMeta?.permissionModel && isolationMeta.permissionModel !== 'unsupported') {
      enforcedItems.push(`文件系统隔离（Node ${isolationMeta.permissionModel}）`);
      enforcedItems.push(
        grantedList.includes('process:spawn')
          ? '子进程权限（已显式授权 --allow-child-process）'
          : '子进程禁止（Node --permission 拦截 spawn/exec）'
      );
    } else {
      nonEnforcedItems.push('Node --permission 不可用或未启用，文件系统与子进程未进程级拦截');
    }
    enforcedItems.push('宿主 IPC 能力表与 RPC 白名单校验');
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
    permissionModel: isolationMeta?.permissionModel || (nodeIsolation === 'worker' ? 'pending' : 'in-process'),
    envWhitelistActive: nodeIsolation === 'worker' ? (isolationMeta ? Boolean(isolationMeta.envWhitelistActive) : true) : false,
    grantedEnv,
    grantedFsPaths: Array.isArray(trustPolicy.grantedFsPaths) ? trustPolicy.grantedFsPaths : [],
    grantedCapabilities,
    enforcedSummary: enforcedItems,
    declarativeSummary: nonEnforcedItems,
    t2Warning: trustLevel === 'T2'
      ? 'T2 未审核插件已启用进程级隔离（env 白名单 + 文件系统 + spawn + IPC 能力表），但原始网络（net）与页面 DOM 仍为声明式权限，未强制限网。'
      : null
  };
}

module.exports = {
  SECRET_ENV_NAMES,
  SECRET_ENV_PATTERN,
  FORBIDDEN_FS_PATH_PATTERNS,
  CAPABILITY_POLICY_TABLE,
  WORKER_IPC_CAPABILITY_TABLE,
  isSecretEnvVar,
  isForbiddenFsPath,
  getCapabilityPolicy,
  assertWorkerIpcAllowed,
  buildPluginCapabilityReport,
  _deps: { path, STATIC_PERMISSIONS, HIGH_RISK_PERMISSIONS, T1_RESTRICTED_PERMISSIONS }
};
