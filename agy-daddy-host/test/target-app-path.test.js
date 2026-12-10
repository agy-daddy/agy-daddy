'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { validateTargetAppPath, resolveTargetAppPath } = require('../src/core/lifecycle');
const { createLauncherController } = require('../src/core/launcher');
const { AgyDaddyDaemon } = require('../src/core/daemon');
const { runDoctor } = require('../src/core/doctor');
const { getHostSettingsPath } = require('../src/core/paths');
const { safeWriteJsonSync } = require('../src/core/storage');

const HOST_ROOT = path.resolve(__dirname, '..');
const CLI_PATH = path.join(HOST_ROOT, 'src', 'cli.js');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeFakeMacApp(dir, name = 'CustomAntigravity.app') {
  const appDir = path.join(dir, name);
  fs.mkdirSync(path.join(appDir, 'Contents', 'MacOS'), { recursive: true });
  return appDir;
}

function makeExecutableFile(dir, name = 'antigravity-custom') {
  const filePath = path.join(dir, name);
  fs.writeFileSync(filePath, '#!/bin/sh\nexit 0\n', 'utf8');
  fs.chmodSync(filePath, 0o755);
  return filePath;
}

test('validateTargetAppPath: 拒绝空字节、非字符串、不存在路径及跨平台非法目标', () => {
  const tmp = makeTempDir('agy-validate-app-');
  try {
    const nullRes = validateTargetAppPath('/Applications/Antigravity.app\0bad');
    assert.equal(nullRes.ok, false);
    assert.equal(nullRes.code, 'NULL_BYTE');

    const typeRes = validateTargetAppPath(12345);
    assert.equal(typeRes.ok, false);
    assert.equal(typeRes.code, 'INVALID_TYPE');

    const missingRes = validateTargetAppPath(path.join(tmp, 'Missing.app'), { platform: 'darwin' });
    assert.equal(missingRes.ok, false);
    assert.equal(missingRes.code, 'PATH_NOT_FOUND');

    const plainDir = path.join(tmp, 'PlainDir');
    fs.mkdirSync(plainDir, { recursive: true });
    const badMacDir = validateTargetAppPath(plainDir, { platform: 'darwin' });
    assert.equal(badMacDir.ok, false);
    assert.equal(badMacDir.code, 'INVALID_TARGET');

    const validMacApp = makeFakeMacApp(tmp, 'MyAntigravity.app');
    const okMacApp = validateTargetAppPath(validMacApp, { platform: 'darwin' });
    assert.equal(okMacApp.ok, true);
    assert.equal(okMacApp.path, validMacApp);

    const nonExecFile = path.join(tmp, 'not-exec');
    fs.writeFileSync(nonExecFile, 'hello', 'utf8');
    fs.chmodSync(nonExecFile, 0o644);
    const badLinuxFile = validateTargetAppPath(nonExecFile, { platform: 'linux' });
    assert.equal(badLinuxFile.ok, false);
    assert.equal(badLinuxFile.code, 'NOT_EXECUTABLE');

    const execFile = makeExecutableFile(tmp, 'antigravity-bin');
    const okLinuxFile = validateTargetAppPath(execFile, { platform: 'linux' });
    assert.equal(okLinuxFile.ok, true);
    assert.equal(okLinuxFile.path, execFile);

    // Windows 模拟文件系统校验
    const winFs = {
      existsSync: (p) => p === 'C:\\Custom\\Antigravity.exe' || p === 'C:\\Custom\\NotExe.txt' || p === 'C:\\Custom\\Dir',
      statSync: (p) => ({
        isFile: () => p === 'C:\\Custom\\Antigravity.exe' || p === 'C:\\Custom\\NotExe.txt',
        isDirectory: () => p === 'C:\\Custom\\Dir'
      })
    };
    const okWin = validateTargetAppPath('C:\\Custom\\Antigravity.exe', { platform: 'win32', fsImpl: winFs });
    assert.equal(okWin.ok, true);
    assert.equal(okWin.path, 'C:\\Custom\\Antigravity.exe');

    const badWinTxt = validateTargetAppPath('C:\\Custom\\NotExe.txt', { platform: 'win32', fsImpl: winFs });
    assert.equal(badWinTxt.ok, false);
    assert.equal(badWinTxt.code, 'INVALID_TARGET');

    const badWinDir = validateTargetAppPath('C:\\Custom\\Dir', { platform: 'win32', fsImpl: winFs });
    assert.equal(badWinDir.ok, false);
    assert.equal(badWinDir.code, 'INVALID_TARGET');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('resolveTargetAppPath: 4 级优先级覆盖顺序 (cli > env > settings > auto) 与空值回退', () => {
  const tmp = makeTempDir('agy-resolve-priority-');
  const stateDir = path.join(tmp, 'state');
  fs.mkdirSync(stateDir, { recursive: true });
  try {
    const cliApp = makeFakeMacApp(tmp, 'CliApp.app');
    const envApp = makeFakeMacApp(tmp, 'EnvApp.app');
    const settingsApp = makeFakeMacApp(tmp, 'SettingsApp.app');

    // 4. 默认 auto
    const autoRes = resolveTargetAppPath({ stateDir, env: {}, platform: 'darwin' });
    assert.equal(autoRes.ok, true);
    assert.equal(autoRes.source, 'auto');
    assert.ok(autoRes.targetAppPath.endsWith('Antigravity.app'));

    // 3. host-settings.json 中的 targetAppPath
    safeWriteJsonSync(getHostSettingsPath({ stateDir }), { targetAppPath: settingsApp });
    const settingsRes = resolveTargetAppPath({ stateDir, env: {}, platform: 'darwin' });
    assert.equal(settingsRes.ok, true);
    assert.equal(settingsRes.source, 'settings');
    assert.equal(settingsRes.targetAppPath, settingsApp);

    // 2. AGY_DADDY_APP_PATH 覆盖 settings
    const envRes = resolveTargetAppPath({ stateDir, env: { AGY_DADDY_APP_PATH: envApp }, platform: 'darwin' });
    assert.equal(envRes.ok, true);
    assert.equal(envRes.source, 'env');
    assert.equal(envRes.targetAppPath, envApp);

    // 1. CLI --app-path 覆盖 env 与 settings
    const cliRes = resolveTargetAppPath({
      stateDir,
      appPath: cliApp,
      env: { AGY_DADDY_APP_PATH: envApp },
      platform: 'darwin'
    });
    assert.equal(cliRes.ok, true);
    assert.equal(cliRes.source, 'cli');
    assert.equal(cliRes.targetAppPath, cliApp);

    // 清空 settings 后回退 auto
    safeWriteJsonSync(getHostSettingsPath({ stateDir }), { targetAppPath: '' });
    const resetRes = resolveTargetAppPath({ stateDir, env: {}, platform: 'darwin' });
    assert.equal(resetRes.ok, true);
    assert.equal(resetRes.source, 'auto');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('AgyDaddyDaemon & createLauncherController: 持久化校验、一键重置与 appPath 透传', async () => {
  const tmp = makeTempDir('agy-daemon-target-');
  const stateDir = path.join(tmp, 'state');
  const pluginsDir = path.join(tmp, 'plugins');
  fs.mkdirSync(stateDir, { recursive: true });
  fs.mkdirSync(pluginsDir, { recursive: true });

  try {
    const validApp = process.platform === 'darwin'
      ? makeFakeMacApp(tmp, 'DaemonTarget.app')
      : makeExecutableFile(tmp, process.platform === 'win32' ? 'DaemonTarget.exe' : 'daemon-target');

    const daemon = new AgyDaddyDaemon({
      stateDir,
      pluginsDir,
      env: { ...process.env, AGY_DADDY_APP_PATH: '' }
    });
    await daemon.start();
    try {
      // 非法路径被拦截
      const badSave = daemon.saveHostSettings({ targetAppPath: path.join(tmp, 'NonExistent.app') });
      assert.equal(badSave.ok, false);
      assert.equal(badSave.code, 'PATH_NOT_FOUND');

      // 合法路径保存成功
      const okSave = daemon.saveHostSettings({ targetAppPath: validApp });
      assert.equal(okSave.ok, true);
      assert.equal(okSave.values.targetAppPath, validApp);
      assert.equal(daemon.getTargetAppResolution().source, 'settings');
      assert.equal(daemon.getTargetAppResolution().targetAppPath, validApp);

      // 一键重置为空回退 auto
      const resetSave = daemon.saveHostSettings({ targetAppPath: '' });
      assert.equal(resetSave.ok, true);
      assert.equal(resetSave.values.targetAppPath, '');
      assert.equal(daemon.getTargetAppResolution().source, 'auto');
    } finally {
      await daemon.stop();
    }

    // createLauncherController 拒绝非法 appPath，接受合法 appPath
    assert.throws(() => {
      createLauncherController({
        stateDir,
        appPath: path.join(tmp, 'DoesNotExist.app'),
        headless: true,
        skipInject: true
      });
    }, /不存在/);

    const launcher = createLauncherController({
      stateDir,
      appPath: validApp,
      headless: true,
      skipInject: true,
      disableWatchdog: true
    });
    const startRes = await launcher.start();
    assert.equal(startRes.ok, true);
    assert.equal(startRes.targetAppPath, validApp);
    assert.equal(startRes.targetAppPathSource, 'cli');
    await launcher.stop();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('CLI doctor / launcher / live: 支持 --app-path 与 AGY_DADDY_APP_PATH 并拦截非法路径', async () => {
  const tmp = makeTempDir('agy-cli-target-');
  const stateDir = path.join(tmp, 'state');
  const pluginsDir = path.join(tmp, 'plugins');
  fs.mkdirSync(stateDir, { recursive: true });
  fs.mkdirSync(pluginsDir, { recursive: true });

  const validEnvApp = process.platform === 'darwin'
    ? makeFakeMacApp(tmp, 'EnvCli.app')
    : makeExecutableFile(tmp, process.platform === 'win32' ? 'EnvCli.exe' : 'env-cli');
  const validCliApp = process.platform === 'darwin'
    ? makeFakeMacApp(tmp, 'FlagCli.app')
    : makeExecutableFile(tmp, process.platform === 'win32' ? 'FlagCli.exe' : 'flag-cli');

  const baseEnv = {
    ...process.env,
    AGY_DADDY_TEST_MODE: '1',
    AGY_DADDY_STATE_DIR: stateDir,
    AGY_DADDY_PLUGINS_DIR: pluginsDir
  };
  delete baseEnv.AGY_DADDY_APP_PATH;

  function runCli(args, extraEnv = {}) {
    return spawnSync(process.execPath, [CLI_PATH, ...args], {
      cwd: HOST_ROOT,
      env: { ...baseEnv, ...extraEnv },
      encoding: 'utf8'
    });
  }

  try {
    // 1. 默认 doctor --json -> auto
    const autoDoc = runCli(['doctor', '--skip-cdp', '--json']);
    assert.equal(autoDoc.status, 0, autoDoc.stderr);
    const autoJson = JSON.parse(autoDoc.stdout);
    assert.equal(autoJson.ok, true);
    assert.equal(autoJson.targetAppPathSource, 'auto');
    assert.ok(typeof autoJson.targetAppPath === 'string' && autoJson.targetAppPath.length > 0);

    // 2. 环境变量 AGY_DADDY_APP_PATH -> env
    const envDoc = runCli(['doctor', '--skip-cdp', '--json'], { AGY_DADDY_APP_PATH: validEnvApp });
    assert.equal(envDoc.status, 0, envDoc.stderr);
    const envJson = JSON.parse(envDoc.stdout);
    assert.equal(envJson.targetAppPathSource, 'env');
    assert.equal(envJson.targetAppPath, validEnvApp);

    // 3. --app-path 覆盖 env -> cli
    const cliDoc = runCli(['doctor', '--skip-cdp', '--app-path', validCliApp, '--json'], {
      AGY_DADDY_APP_PATH: validEnvApp
    });
    assert.equal(cliDoc.status, 0, cliDoc.stderr);
    const cliJson = JSON.parse(cliDoc.stdout);
    assert.equal(cliJson.targetAppPathSource, 'cli');
    assert.equal(cliJson.targetAppPath, validCliApp);

    // 4. 非法路径被明确拦截
    const badDoc = runCli(['doctor', '--skip-cdp', '--app-path', path.join(tmp, 'Missing.app'), '--json']);
    assert.notEqual(badDoc.status, 0);
    const badJson = JSON.parse(badDoc.stdout);
    assert.equal(badJson.ok, false);
    assert.equal(badJson.code, 'PATH_NOT_FOUND');

    // 5. launcher --once & live --once 支持 --app-path
    const launcherRes = runCli(['launcher', '--once', '--skip-inject', '--app-path', validCliApp, '--json']);
    assert.equal(launcherRes.status, 0, launcherRes.stderr);
    const launcherJson = JSON.parse(launcherRes.stdout);
    assert.equal(launcherJson.ok, true);
    assert.equal(launcherJson.targetAppPath, validCliApp);
    assert.equal(launcherJson.targetAppPathSource, 'cli');

    const liveRes = runCli(['live', '--once', '--skip-inject', '--app-path', validCliApp, '--json']);
    assert.equal(liveRes.status, 0, liveRes.stderr);
    assert.equal(JSON.parse(liveRes.stdout).ok, true);

    // 6. runDoctor 直接调用一致性
    const directReport = await runDoctor({ stateDir, pluginsDir, skipCdp: true, appPath: validCliApp });
    assert.equal(directReport.targetAppPath, validCliApp);
    assert.equal(directReport.targetAppPathSource, 'cli');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
