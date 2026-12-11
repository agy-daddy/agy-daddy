'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');

const rootDir = path.resolve(__dirname, '..');
const srcDir = path.join(rootDir, 'src', 'renderer');
const distDir = path.join(rootDir, 'dist');
const outFile = path.join(distDir, 'host-renderer.js');

function buildHostRenderer() {
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const css = fs.readFileSync(path.join(srcDir, 'styles.css'), 'utf8').trim();
  const lightDomCssPath = path.join(srcDir, 'lightdom-styles.css');
  const lightDomCss = fs.existsSync(lightDomCssPath)
    ? fs.readFileSync(lightDomCssPath, 'utf8').trim()
    : '';
  const themeSrc = fs.existsSync(path.join(srcDir, 'theme.js'))
    ? fs.readFileSync(path.join(srcDir, 'theme.js'), 'utf8').trim()
    : '';
  const marketplaceSourcesSrc = fs.existsSync(path.join(srcDir, 'marketplace-sources-ui.js'))
    ? fs.readFileSync(path.join(srcDir, 'marketplace-sources-ui.js'), 'utf8').trim()
    : '';
  const pluginPermissionsSrc = fs.existsSync(path.join(srcDir, 'plugin-permissions-ui.js'))
    ? fs.readFileSync(path.join(srcDir, 'plugin-permissions-ui.js'), 'utf8').trim()
    : '';
  const notificationsUiSrc = fs.existsSync(path.join(srcDir, 'notifications-ui.js'))
    ? fs.readFileSync(path.join(srcDir, 'notifications-ui.js'), 'utf8').trim()
    : '';
  const externalAgentsUiSrc = fs.existsSync(path.join(srcDir, 'external-agents-ui.js'))
    ? fs.readFileSync(path.join(srcDir, 'external-agents-ui.js'), 'utf8').trim()
    : '';
  const redactorPath = path.join(rootDir, 'src', 'core', 'redactor.js');
  const redactorSrc = fs.existsSync(redactorPath)
    ? fs.readFileSync(redactorPath, 'utf8').trim()
    : '';
  const formatUtilsPath = path.join(rootDir, 'src', 'core', 'format-utils.js');
  const formatUtilsSrc = fs.existsSync(formatUtilsPath)
    ? fs.readFileSync(formatUtilsPath, 'utf8').trim()
    : '';
  const svgSanitizerSrc = fs.existsSync(path.join(srcDir, 'svg-sanitizer.js'))
    ? fs.readFileSync(path.join(srcDir, 'svg-sanitizer.js'), 'utf8').trim()
    : '';
  const hostI18nSrc = fs.existsSync(path.join(srcDir, 'host-i18n.js'))
    ? fs.readFileSync(path.join(srcDir, 'host-i18n.js'), 'utf8').trim()
    : '';
  const localesDir = path.join(rootDir, 'locales');
  const builtinLocales = {};
  for (const loc of ['zh-CN', 'en']) {
    const lp = path.join(localesDir, `${loc}.json`);
    if (fs.existsSync(lp)) {
      builtinLocales[loc] = JSON.parse(fs.readFileSync(lp, 'utf8'));
    }
  }
  const runtime = fs.readFileSync(path.join(srcDir, 'host-runtime.js'), 'utf8').trim();

  const header = [
    "'use strict';",
    `// Agy-Daddy Host Renderer Bundle v${pkg.version}`,
    `const __AGY_HOST_VERSION__ = ${JSON.stringify(pkg.version)};`,
    `const __AGY_HOST_CSS__ = ${JSON.stringify(css)};`,
    `const __AGY_LIGHTDOM_CSS__ = ${JSON.stringify(lightDomCss)};`,
    `const __AGY_HOST_BUILTIN_LOCALES__ = ${JSON.stringify(builtinLocales)};`,
    ''
  ].join('\n');
  const bundle = [header, redactorSrc, formatUtilsSrc, hostI18nSrc, themeSrc, svgSanitizerSrc, marketplaceSourcesSrc, pluginPermissionsSrc, notificationsUiSrc, externalAgentsUiSrc, runtime].filter(Boolean).join('\n\n') + '\n';

  // 构建前严格语法编译验证
  new vm.Script(bundle, { filename: 'host-renderer.js' });

  fs.mkdirSync(distDir, { recursive: true });
  const bytes = Buffer.byteLength(bundle, 'utf8');
  if (fs.existsSync(outFile)) {
    try {
      if (fs.readFileSync(outFile, 'utf8') === bundle) {
        return { outFile, bytes, unchanged: true };
      }
    } catch {}
  }

  const tmpFile = path.join(distDir, `.host-renderer.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  try {
    fs.writeFileSync(tmpFile, bundle, 'utf8');
    fs.renameSync(tmpFile, outFile);
  } catch (err) {
    try {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    } catch {}
    throw err;
  }
  return { outFile, bytes, unchanged: false };
}

if (require.main === module) {
  const res = buildHostRenderer();
  console.log(`[构建成功] 底座渲染层构建完成: ${res.outFile} (${res.bytes} 字节)`);
}

module.exports = { buildHostRenderer };
