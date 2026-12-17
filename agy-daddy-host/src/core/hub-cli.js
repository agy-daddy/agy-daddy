// @ts-check
'use strict';

const net = require('net');
const { spawn } = require('child_process');
const { AgyDaddyDaemon } = require('./daemon');

const DEFAULT_HUB_PORT = 4400;
const DEFAULT_SPAWN_TIMEOUT_MS = 15000;

function checkTcpPortReachable(port, host = '127.0.0.1', timeoutMs = 1200) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      try { socket.destroy(); } catch {}
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    socket.connect(Number(port), host);
  });
}

function extractBootstrapToken(text) {
  const match = String(text || '').match(/#t=([A-Za-z0-9._~-]+)/);
  return match ? match[1] : null;
}

function spawnManagedHubProcess(hubPort, options = {}) {
  const bin = options.agyBin || process.env.AGY_CLI_BIN || 'agy';
  const args = ['--hub', '--hub-port', String(hubPort)];
  const spawnFn = typeof options.spawnFn === 'function' ? options.spawnFn : spawn;
  const timeoutMs = Number(options.spawnTimeoutMs || DEFAULT_SPAWN_TIMEOUT_MS);

  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawnFn(bin, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env }
      });
    } catch (err) {
      reject(new Error(`无法启动 ${bin} --hub: ${err?.message || err}`));
      return;
    }

    let settled = false;
    let combined = '';
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill('SIGTERM'); } catch {}
      reject(new Error(`等待 ${bin} --hub 输出 #t=<bootstrapToken> 超时 (${timeoutMs}ms)`));
    }, timeoutMs);

    const onChunk = (chunk) => {
      if (settled) return;
      combined += String(chunk || '');
      if (combined.length > 64 * 1024) {
        combined = combined.slice(-32 * 1024);
      }
      const token = extractBootstrapToken(combined);
      if (token) {
        settled = true;
        clearTimeout(timer);
        resolve({ child, bootstrapToken: token });
      }
    };

    child.stdout?.on('data', onChunk);
    child.stderr?.on('data', onChunk);
    child.once('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`启动 ${bin} --hub 失败: ${err?.message || err}`));
    });
    child.once('exit', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`${bin} --hub 在输出 #t=<bootstrapToken> 前退出 (code=${code}, signal=${signal || 'none'})`));
    });
  });
}

function formatHubHelpText() {
  return `用法:
  agy-daddy hub [--hub-port <port>] [--port <proxyPort>] [--attach] [--no-open] [--json]

说明:
  通过本地反向代理注入 T0 插件到 agy --hub WebUI（默认屏蔽 T1/T2 插件）。

选项:
  --hub-port <port>   目标 agy --hub 端口（默认 ${DEFAULT_HUB_PORT}）
  --port <proxyPort>  本地反代监听端口（默认 0，随机分配）
  --attach            附着到已运行的 agy --hub 实例
  --no-open           不自动打开浏览器
  --json              输出结构化 JSON 状态（已脱敏）
  -h, --help          显示此帮助信息`;
}

async function runHubCommand(flags = {}, deps = {}) {
  if (flags.help) {
    console.log(formatHubHelpText());
    return { ok: true, help: true };
  }

  const hubPort = Number(flags['hub-port'] ?? DEFAULT_HUB_PORT);
  if (!Number.isInteger(hubPort) || hubPort < 1 || hubPort > 65535) {
    throw new Error(`Invalid --hub-port: ${String(flags['hub-port'])}`);
  }
  const proxyPort = flags.port !== undefined ? Number(flags.port) : 0;
  if (!Number.isInteger(proxyPort) || proxyPort < 0 || proxyPort > 65535) {
    throw new Error(`Invalid --port: ${String(flags.port)}`);
  }

  const attachRequested = Boolean(flags.attach);
  const noOpen = Boolean(flags['no-open']);
  const checkPort = typeof deps.checkPortFn === 'function' ? deps.checkPortFn : checkTcpPortReachable;
  const openUrl = typeof deps.openBrowserUrl === 'function' ? deps.openBrowserUrl : () => false;
  const createDaemon = typeof deps.createDaemonFn === 'function'
    ? deps.createDaemonFn
    : (opts) => new AgyDaddyDaemon(opts);

  const alreadyRunning = await checkPort(hubPort, '127.0.0.1', 1200);
  if (attachRequested && !alreadyRunning) {
    const err = new Error(`未检测到运行中的 agy --hub (127.0.0.1:${hubPort})，请先启动 agy --hub 或移除 --attach 由托管模式启动`);
    throw err;
  }

  let managedChild = null;
  let bootstrapToken = null;
  let mode = attachRequested || alreadyRunning ? 'attach' : 'managed';

  if (mode === 'managed') {
    const spawned = await spawnManagedHubProcess(hubPort, {
      agyBin: deps.agyBin,
      spawnFn: deps.spawnFn,
      spawnTimeoutMs: deps.spawnTimeoutMs
    });
    managedChild = spawned.child;
    bootstrapToken = spawned.bootstrapToken;
  }

  const daemon = createDaemon({
    mode: 'hub',
    ...(deps.stateDir ? { stateDir: deps.stateDir } : {}),
    ...(deps.plugins ? { plugins: deps.plugins } : {}),
    ...(deps.hostBundlePath ? { hostBundlePath: deps.hostBundlePath } : {}),
    hubProxy: {
      enabled: true,
      hubPort,
      proxyPort
    }
  });

  let started;
  try {
    started = await daemon.start();
  } catch (err) {
    if (managedChild && !managedChild.killed) {
      try { managedChild.kill('SIGTERM'); } catch {}
    }
    throw err;
  }

  const actualProxyPort = Number(started?.hubProxy?.port || 0);
  const proxyUrl = `http://127.0.0.1:${actualProxyPort}/`;
  const launchUrl = bootstrapToken ? `${proxyUrl}#t=${bootstrapToken}` : proxyUrl;
  const browserOpened = !noOpen ? Boolean(openUrl(launchUrl)) : false;

  const summary = {
    ok: true,
    mode,
    hubPort,
    proxyPort: actualProxyPort,
    proxyUrl,
    browserOpened,
    managedProcess: Boolean(managedChild),
    tokenCaptured: Boolean(bootstrapToken)
  };

  if (flags.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    if (alreadyRunning && !attachRequested) {
      console.log(`ℹ️ 检测到 127.0.0.1:${hubPort} 已有运行中的 agy --hub，已自动以附着模式启动反代。`);
    }
    console.log(`✅ Agy-Daddy Hub 反代已就绪: ${proxyUrl} -> 上游 127.0.0.1:${hubPort}`);
    if (mode === 'attach') {
      console.log(`💡 请将 agy --hub 启动输出中的 #t=<bootstrapToken> 粘贴到上方反代地址访问（例如 ${proxyUrl}#t=<bootstrapToken>）。`);
    } else if (noOpen) {
      console.log(`💡 已启用 --no-open，请使用浏览器访问反代地址并附带托管会话的 #t=<bootstrapToken>。`);
    } else if (browserOpened) {
      console.log(`🌐 已在浏览器中打开反代会话。`);
    }
    console.log(`🛡️ 安全策略: 仅注入 T0 插件，T1/T2 插件已默认跳过。按 Ctrl+C 停止反代。`);
  }

  const shutdown = async () => {
    await daemon.stop().catch(() => {});
    if (managedChild && !managedChild.killed) {
      try { managedChild.kill('SIGTERM'); } catch {}
      setTimeout(() => {
        if (managedChild && !managedChild.killed) {
          try { managedChild.kill('SIGKILL'); } catch {}
        }
      }, 2000).unref?.();
    }
  };

  if (deps.once) {
    await shutdown();
    return summary;
  }

  await new Promise((resolve) => {
    let stopping = false;
    const onSignal = () => {
      if (stopping) return;
      stopping = true;
      process.off('SIGINT', onSignal);
      process.off('SIGTERM', onSignal);
      void shutdown().finally(() => resolve(undefined));
    };
    process.on('SIGINT', onSignal);
    process.on('SIGTERM', onSignal);
    if (managedChild) {
      managedChild.once('exit', () => {
        onSignal();
      });
    }
  });

  return summary;
}

module.exports = {
  DEFAULT_HUB_PORT,
  checkTcpPortReachable,
  extractBootstrapToken,
  spawnManagedHubProcess,
  formatHubHelpText,
  runHubCommand
};
