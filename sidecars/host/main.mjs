import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

function resolveSidecarModule() {
  const candidates = [
    process.env.AGY_DADDY_HOST_SIDECAR_ENTRY,
    path.resolve(__dirname, '../../agy-daddy-host/src/sidecar/index.js'),
    path.resolve(__dirname, '../../host/src/sidecar/index.js')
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
