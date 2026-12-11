// @ts-check
'use strict';

const fs = require('fs');
const path = require('path');
const HOST_PKG = require('../../package.json');
const { getDefaultNativePluginsDir } = require('../core/native-sync');
const { readSidecarConfig } = require('./config');

const SIDECAR_SHELL_FOLDER = 'agy-daddy';

function resolveSidecarInstallDir(options = {}) {
  if (options.dir) return path.resolve(options.dir);
  return path.join(getDefaultNativePluginsDir(options), SIDECAR_SHELL_FOLDER);
}

function buildOfficialPluginManifest(options = {}) {
  const version = String(options.version || HOST_PKG.version || '1.2.0');
  return {
    name: 'agy-daddy',
    displayName: 'Agy-Daddy',
    version,
    description: 'Zero-patch CDP plugin host and native sidecar control panel for Google Antigravity Desktop (插件管理 / Discover 市场 / 双模宿主控制).',
    author: {
      name: 'Agy-Daddy Contributors',
      url: 'https://github.com/agy-daddy/agy-daddy'
    },
    homepage: 'https://github.com/agy-daddy/agy-daddy',
    repository: {
      type: 'git',
      url: 'https://github.com/agy-daddy/agy-daddy.git'
    },
    license: 'MIT',
    keywords: [
      'antigravity',
      'agy-daddy',
      'plugin-host',
      'sidecar',
      'cdp',
      'discover'
    ],
    suggestedPrompts: [
      '打开 Agy-Daddy Sidecar 控制台查看宿主与插件状态',
      '在 Agy-Daddy Discover 市场浏览并安装官方插件',
      '检查 Agy-Daddy CDP 与 Daemon 运行状态'
    ]
  };
}

function buildSidecarManifest() {
  return {
    command: 'node',
    args: ['main.mjs'],
    restart_policy: 'always',
    display_name: 'Agy-Daddy Host',
    description: 'Dual-mode Agy-Daddy plugin host, installed plugins manager, and Discover marketplace console.',
    has_web_ui: true,
    agent_permissions: {
      allows_user_interactions: false
    },
    ui_config: {
      display_name: 'Agy-Daddy Host',
      views: [
        {
          title: 'Agy-Daddy',
          path: '/',
          entrypoint: 'SIDECAR_UI_ENTRYPOINT_AUX_PANE'
        },
        {
          title: 'Agy-Daddy Console',
          path: '/full',
          entrypoint: 'SIDECAR_UI_ENTRYPOINT_SIDEBAR'
        }
      ]
    }
  };
}

function buildSidecarEntryScript(hostSidecarEntryPath) {
  const escapedPath = JSON.stringify(path.resolve(hostSidecarEntryPath));
  return `import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const EMBEDDED_HOST_SIDECAR_ENTRY = ${escapedPath};

function resolveSidecarModule() {
  const candidates = [
    process.env.AGY_DADDY_HOST_SIDECAR_ENTRY,
    EMBEDDED_HOST_SIDECAR_ENTRY
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return require(candidate);
    }
  }

  return require('@agy-daddy/host/sidecar');
}

const { runSidecarCli } = resolveSidecarModule();

runSidecarCli(process.argv.slice(2)).catch((err) => {
  console.error('[agy-daddy-sidecar] Fatal startup error:', err?.stack || err?.message || err);
  process.exitCode = 1;
});
`;
}

function installSidecarShell(options = {}) {
  const targetDir = resolveSidecarInstallDir(options);
  const sidecarDir = path.join(targetDir, 'sidecars', 'host');
  fs.mkdirSync(sidecarDir, { recursive: true });

  const pluginJsonPath = path.join(targetDir, 'plugin.json');
  const sidecarJsonPath = path.join(sidecarDir, 'sidecar.json');
  const mainMjsPath = path.join(sidecarDir, 'main.mjs');

  const hostSidecarEntryPath = path.resolve(__dirname, 'index.js');
  const pluginManifest = buildOfficialPluginManifest(options);
  const sidecarManifest = buildSidecarManifest();
  const mainScript = buildSidecarEntryScript(hostSidecarEntryPath);

  fs.writeFileSync(pluginJsonPath, `${JSON.stringify(pluginManifest, null, 2)}\n`, 'utf8');
  fs.writeFileSync(sidecarJsonPath, `${JSON.stringify(sidecarManifest, null, 2)}\n`, 'utf8');
  fs.writeFileSync(mainMjsPath, mainScript, 'utf8');

  return {
    ok: true,
    action: 'installed',
    dir: targetDir,
    version: pluginManifest.version,
    files: [pluginJsonPath, sidecarJsonPath, mainMjsPath]
  };
}

function getSidecarShellStatus(options = {}) {
  const targetDir = resolveSidecarInstallDir(options);
  const pluginJsonPath = path.join(targetDir, 'plugin.json');
  const sidecarJsonPath = path.join(targetDir, 'sidecars', 'host', 'sidecar.json');
  const mainMjsPath = path.join(targetDir, 'sidecars', 'host', 'main.mjs');

  const hasPluginJson = fs.existsSync(pluginJsonPath);
  const hasSidecarJson = fs.existsSync(sidecarJsonPath);
  const hasMainMjs = fs.existsSync(mainMjsPath);
  const installed = hasPluginJson && hasSidecarJson && hasMainMjs;

  let version = null;
  if (hasPluginJson) {
    try {
      const parsed = JSON.parse(fs.readFileSync(pluginJsonPath, 'utf8'));
      version = parsed?.version || null;
    } catch {}
  }

  const config = readSidecarConfig(options);

  return {
    ok: true,
    installed,
    partial: !installed && (hasPluginJson || hasSidecarJson || hasMainMjs),
    dir: targetDir,
    version,
    mode: config.mode,
    files: {
      pluginJson: hasPluginJson,
      sidecarJson: hasSidecarJson,
      mainMjs: hasMainMjs
    }
  };
}

function uninstallSidecarShell(options = {}) {
  const targetDir = resolveSidecarInstallDir(options);
  if (!fs.existsSync(targetDir)) {
    return {
      ok: true,
      removed: false,
      dir: targetDir,
      reason: 'not_installed'
    };
  }

  const pluginJsonPath = path.join(targetDir, 'plugin.json');
  const sidecarJsonPath = path.join(targetDir, 'sidecars', 'host', 'sidecar.json');
  let isAgyDaddyShell = fs.existsSync(sidecarJsonPath);
  if (fs.existsSync(pluginJsonPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(pluginJsonPath, 'utf8'));
      if (parsed?.name === 'agy-daddy') isAgyDaddyShell = true;
    } catch {}
  }

  if (!isAgyDaddyShell) {
    throw new Error(`Refusing to remove ${targetDir}: not an agy-daddy official sidecar shell`);
  }

  fs.rmSync(targetDir, { recursive: true, force: true });
  return {
    ok: true,
    removed: true,
    dir: targetDir
  };
}

module.exports = {
  SIDECAR_SHELL_FOLDER,
  resolveSidecarInstallDir,
  buildOfficialPluginManifest,
  buildSidecarManifest,
  buildSidecarEntryScript,
  installSidecarShell,
  getSidecarShellStatus,
  uninstallSidecarShell
};
