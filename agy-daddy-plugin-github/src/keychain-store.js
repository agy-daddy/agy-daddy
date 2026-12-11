// @ts-check
'use strict';

const { execFile, spawn } = require('node:child_process');

const DEFAULT_SERVICE = 'agy-daddy.github';
const DEFAULT_TIMEOUT_MS = 10_000;

function makeError(code, message, extra = {}) {
  /** @type {Error & { code?: string }} */
  const err = new Error(message);
  err.code = code;
  Object.assign(err, extra);
  return err;
}

function defaultExecFile(cmd, args, options = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, {
      shell: false,
      windowsHide: true,
      timeout: options.timeoutMs || DEFAULT_TIMEOUT_MS,
      encoding: 'utf8',
      env: options.env || process.env
    }, (err, stdout, stderr) => {
      if (err) {
        resolve({
          ok: false,
          code: err.code || 1,
          stdout: String(stdout || ''),
          stderr: String(stderr || err.message || '')
        });
        return;
      }
      resolve({
        ok: true,
        code: 0,
        stdout: String(stdout || ''),
        stderr: String(stderr || '')
      });
    });
  });
}

function defaultExecWithStdin(cmd, args, stdinText, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: options.env || process.env
    });
    const out = [];
    const err = [];
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill('SIGKILL'); } catch {}
      resolve({ ok: false, code: 1, stdout: out.join(''), stderr: 'KEYCHAIN_TIMEOUT' });
    }, options.timeoutMs || DEFAULT_TIMEOUT_MS);

    child.stdout.on('data', (c) => out.push(c.toString('utf8')));
    child.stderr.on('data', (c) => err.push(c.toString('utf8')));
    child.on('error', (/** @type {NodeJS.ErrnoException} */ e) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: false, code: e.code || 1, stdout: out.join(''), stderr: e.message });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        ok: code === 0,
        code: typeof code === 'number' ? code : 1,
        stdout: out.join(''),
        stderr: err.join('')
      });
    });
    child.stdin.end(String(stdinText || ''), 'utf8');
  });
}

function isKeychainUnavailableFailure(res, stderrText = '') {
  if (res?.code === 'ENOENT') return true;
  const msg = String(stderrText || res?.stderr || '');
  return /ENOENT|command not found|not recognized|autolaunch D-Bus|Cannot create an item in a locked collection|No such interface|secret-tool|User interaction is not allowed|SecKeychain|KEYCHAIN_UNAVAILABLE/i.test(msg);
}

function isKeychainNotFoundFailure(platform, res, stderrText = '') {
  const msg = String(stderrText || res?.stderr || '');
  if (platform === 'darwin') {
    return res?.code === 44 || /could not be found in the keychain/i.test(msg);
  }
  if (platform === 'linux') {
    return res?.code === 1 && !msg.trim();
  }
  if (platform === 'win32') {
    return /NOT_FOUND|Element not found/i.test(msg);
  }
  return false;
}

class KeychainStore {
  constructor(options = {}) {
    this.service = options.service || DEFAULT_SERVICE;
    this.platform = options.platform || process.platform;
    this.execFileFn = typeof options.execFileFn === 'function' ? options.execFileFn : defaultExecFile;
    this.execStdinFn = typeof options.execStdinFn === 'function' ? options.execStdinFn : defaultExecWithStdin;
    this.redactFn = typeof options.redactFn === 'function' ? options.redactFn : ((s) => String(s || ''));
  }

  _unavailableError(detail = '') {
    const clean = this.redactFn(detail);
    return makeError(
      'KEYCHAIN_UNAVAILABLE',
      clean ? `System keychain is unavailable: ${clean}` : 'System keychain is unavailable on this environment',
      {
        hint: 'Switch PAT source to Antigravity Environment Variable (e.g. GITHUB_TOKEN). Plaintext fallback is disabled.'
      }
    );
  }

  isPlatformSupported() {
    return this.platform === 'darwin' || this.platform === 'linux' || this.platform === 'win32';
  }

  async isAvailable() {
    if (!this.isPlatformSupported()) return false;
    try {
      if (this.platform === 'darwin') {
        const res = await this.execFileFn('security', ['list-keychains']);
        return Boolean(res?.ok);
      }
      if (this.platform === 'linux') {
        const res = await this.execFileFn('secret-tool', ['--version']);
        return res?.code !== 'ENOENT';
      }
      if (this.platform === 'win32') {
        const res = await this.execFileFn('powershell', ['-NoProfile', '-Command', 'Write-Output OK']);
        return Boolean(res?.ok);
      }
    } catch {
      return false;
    }
    return false;
  }

  async getSecret(refKey) {
    const account = String(refKey || '').trim();
    if (!account) {
      throw makeError('GITHUB_INVALID_INPUT', 'Keychain reference key cannot be empty');
    }
    if (!this.isPlatformSupported()) {
      throw this._unavailableError(`Unsupported platform: ${this.platform}`);
    }

    let res;
    if (this.platform === 'darwin') {
      res = await this.execFileFn('security', ['find-generic-password', '-s', this.service, '-a', account, '-w']);
    } else if (this.platform === 'linux') {
      res = await this.execFileFn('secret-tool', ['lookup', 'service', this.service, 'account', account]);
    } else {
      const psScript = [
        '$ErrorActionPreference = "Stop";',
        'Add-Type -AssemblyName System.Runtime.WindowsRuntime;',
        '$vault = New-Object Windows.Security.Credentials.PasswordVault;',
        'try {',
        `  $cred = $vault.Retrieve('${this.service.replace(/'/g, "''")}', '${account.replace(/'/g, "''")}');`,
        '  $cred.RetrievePassword();',
        '  Write-Output $cred.Password;',
        '} catch { Write-Error "NOT_FOUND"; exit 1 }'
      ].join(' ');
      res = await this.execFileFn('powershell', ['-NoProfile', '-NonInteractive', '-Command', psScript]);
    }

    if (!res?.ok) {
      if (isKeychainNotFoundFailure(this.platform, res, res?.stderr)) {
        return null;
      }
      if (isKeychainUnavailableFailure(res, res?.stderr)) {
        throw this._unavailableError(res?.stderr);
      }
      throw this._unavailableError(res?.stderr || 'Keychain read failed');
    }

    const token = String(res.stdout || '').replace(/\r?\n$/, '');
    return token || null;
  }

  async hasSecret(refKey) {
    try {
      const val = await this.getSecret(refKey);
      return Boolean(val);
    } catch {
      return false;
    }
  }

  async setSecret(refKey, secretValue) {
    const account = String(refKey || '').trim();
    const token = String(secretValue || '').trim();
    if (!account) {
      throw makeError('GITHUB_INVALID_INPUT', 'Keychain reference key cannot be empty');
    }
    if (!token) {
      throw makeError('GITHUB_INVALID_INPUT', 'PAT value cannot be empty');
    }
    if (!this.isPlatformSupported()) {
      throw this._unavailableError(`Unsupported platform: ${this.platform}`);
    }

    let res;
    if (this.platform === 'darwin') {
      res = await this.execFileFn('security', [
        'add-generic-password',
        '-U',
        '-s', this.service,
        '-a', account,
        '-w', token
      ]);
    } else if (this.platform === 'linux') {
      res = await this.execStdinFn(
        'secret-tool',
        ['store', `--label=${this.service}:${account}`, 'service', this.service, 'account', account],
        token
      );
    } else {
      const psScript = [
        '$ErrorActionPreference = "Stop";',
        '$sec = [Console]::In.ReadToEnd().Trim();',
        '$vault = New-Object Windows.Security.Credentials.PasswordVault;',
        `try { $old = $vault.Retrieve('${this.service.replace(/'/g, "''")}', '${account.replace(/'/g, "''")}'); $vault.Remove($old) } catch {}`,
        `$cred = New-Object Windows.Security.Credentials.PasswordCredential('${this.service.replace(/'/g, "''")}', '${account.replace(/'/g, "''")}', $sec);`,
        '$vault.Add($cred);'
      ].join(' ');
      res = await this.execStdinFn('powershell', ['-NoProfile', '-NonInteractive', '-Command', psScript], token);
    }

    if (!res?.ok) {
      throw this._unavailableError(res?.stderr || 'Keychain write failed');
    }
    return { ok: true, refKey: account };
  }

  async deleteSecret(refKey) {
    const account = String(refKey || '').trim();
    if (!account) {
      throw makeError('GITHUB_INVALID_INPUT', 'Keychain reference key cannot be empty');
    }
    if (!this.isPlatformSupported()) {
      throw this._unavailableError(`Unsupported platform: ${this.platform}`);
    }

    let res;
    if (this.platform === 'darwin') {
      res = await this.execFileFn('security', ['delete-generic-password', '-s', this.service, '-a', account]);
    } else if (this.platform === 'linux') {
      res = await this.execFileFn('secret-tool', ['clear', 'service', this.service, 'account', account]);
    } else {
      const psScript = [
        '$ErrorActionPreference = "Stop";',
        '$vault = New-Object Windows.Security.Credentials.PasswordVault;',
        `try { $old = $vault.Retrieve('${this.service.replace(/'/g, "''")}', '${account.replace(/'/g, "''")}'); $vault.Remove($old) } catch { exit 0 }`
      ].join(' ');
      res = await this.execFileFn('powershell', ['-NoProfile', '-NonInteractive', '-Command', psScript]);
    }

    if (!res?.ok) {
      if (isKeychainNotFoundFailure(this.platform, res, res?.stderr)) {
        return { ok: true, deleted: false, refKey: account };
      }
      if (isKeychainUnavailableFailure(res, res?.stderr)) {
        throw this._unavailableError(res?.stderr);
      }
      throw this._unavailableError(res?.stderr || 'Keychain delete failed');
    }
    return { ok: true, deleted: true, refKey: account };
  }
}

module.exports = {
  DEFAULT_SERVICE,
  KeychainStore,
  makeError
};
