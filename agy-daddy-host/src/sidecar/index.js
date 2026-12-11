// @ts-check
'use strict';

const {
  VALID_SIDECAR_MODES,
  DEFAULT_SIDECAR_CONFIG,
  getSidecarConfigPath,
  normalizeSidecarConfig,
  readSidecarConfig,
  writeSidecarConfig
} = require('./config');
const { SidecarCoordinator, manifestRequiresCdp } = require('./coordinator');
const { renderSidecarHtml } = require('./ui');
const {
  MAX_BODY_BYTES,
  hasSidecarEnv,
  safeTokenEqual,
  buildSecurityHeaders,
  isAllowedLoopbackHost,
  isAllowedLoopbackOrigin,
  startSidecarServer
} = require('./server');
const {
  SIDECAR_SHELL_FOLDER,
  resolveSidecarInstallDir,
  buildOfficialPluginManifest,
  buildSidecarManifest,
  buildSidecarEntryScript,
  installSidecarShell,
  getSidecarShellStatus,
  uninstallSidecarShell
} = require('./shell');

function parseSidecarCliArgs(argv = []) {
  const opts = {
    standalone: false,
    port: undefined,
    mode: undefined,
    json: false
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--standalone') {
      opts.standalone = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--standalone-port' && argv[i + 1]) {
      opts.port = Number(argv[++i]);
    } else if (arg.startsWith('--standalone-port=')) {
      opts.port = Number(arg.slice('--standalone-port='.length));
    } else if (arg === '--mode' && argv[i + 1]) {
      opts.mode = argv[++i];
    } else if (arg.startsWith('--mode=')) {
      opts.mode = arg.slice('--mode='.length);
    }
  }
  return opts;
}

async function runSidecarCli(argv = []) {
  const opts = parseSidecarCliArgs(argv);
  const handle = await startSidecarServer({
    standalone: opts.standalone,
    port: opts.port,
    mode: /** @type {any} */ (opts.mode)
  });

  if (opts.json) {
    console.log(JSON.stringify({
      ok: true,
      adapter: handle.adapter,
      port: handle.port,
      url: handle.url,
      mode: handle.coordinator.getConfig().mode
    }, null, 2));
  } else {
    console.error(`[agy-daddy-sidecar] Listening (${handle.adapter}) ${handle.url || 'sidecar_sdk'}`);
  }

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    await handle.stop().catch(() => {});
    process.exit(0);
  };

  process.on('SIGTERM', () => { void shutdown(); });
  process.on('SIGINT', () => { void shutdown(); });

  return handle;
}

module.exports = {
  VALID_SIDECAR_MODES,
  DEFAULT_SIDECAR_CONFIG,
  MAX_BODY_BYTES,
  SIDECAR_SHELL_FOLDER,
  getSidecarConfigPath,
  normalizeSidecarConfig,
  readSidecarConfig,
  writeSidecarConfig,
  SidecarCoordinator,
  manifestRequiresCdp,
  renderSidecarHtml,
  hasSidecarEnv,
  safeTokenEqual,
  buildSecurityHeaders,
  isAllowedLoopbackHost,
  isAllowedLoopbackOrigin,
  startSidecarServer,
  resolveSidecarInstallDir,
  buildOfficialPluginManifest,
  buildSidecarManifest,
  buildSidecarEntryScript,
  installSidecarShell,
  getSidecarShellStatus,
  uninstallSidecarShell,
  parseSidecarCliArgs,
  runSidecarCli
};
