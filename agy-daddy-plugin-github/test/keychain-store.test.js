'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { KeychainStore } = require('../src/keychain-store');

test('KeychainStore darwin CRUD via security CLI', async () => {
  const calls = [];
  const storeMap = new Map();
  const ks = new KeychainStore({
    platform: 'darwin',
    execFileFn: async (cmd, args) => {
      calls.push([cmd, args]);
      if (cmd !== 'security') return { ok: false, code: 'ENOENT', stderr: 'ENOENT' };
      const sub = args[0];
      const acct = args[args.indexOf('-a') + 1];
      if (sub === 'add-generic-password') {
        const val = args[args.indexOf('-w') + 1];
        storeMap.set(acct, val);
        return { ok: true, code: 0, stdout: '', stderr: '' };
      }
      if (sub === 'find-generic-password') {
        if (!storeMap.has(acct)) {
          return { ok: false, code: 44, stdout: '', stderr: 'The specified item could not be found in the keychain.' };
        }
        return { ok: true, code: 0, stdout: `${storeMap.get(acct)}\n`, stderr: '' };
      }
      if (sub === 'delete-generic-password') {
        const existed = storeMap.delete(acct);
        if (!existed) {
          return { ok: false, code: 44, stdout: '', stderr: 'The specified item could not be found in the keychain.' };
        }
        return { ok: true, code: 0, stdout: '', stderr: '' };
      }
      return { ok: true, code: 0, stdout: '', stderr: '' };
    }
  });

  assert.equal(await ks.getSecret('agy-daddy.github:proj1'), null);
  await ks.setSecret('agy-daddy.github:proj1', 'ghp_secret_abc');
  assert.equal(await ks.getSecret('agy-daddy.github:proj1'), 'ghp_secret_abc');
  assert.equal(await ks.hasSecret('agy-daddy.github:proj1'), true);

  const delRes = await ks.deleteSecret('agy-daddy.github:proj1');
  assert.equal(delRes.deleted, true);
  assert.equal(await ks.getSecret('agy-daddy.github:proj1'), null);
  assert.equal(calls.length >= 4, true);
});

test('KeychainStore linux CRUD via secret-tool', async () => {
  const storeMap = new Map();
  const ks = new KeychainStore({
    platform: 'linux',
    execFileFn: async (cmd, args) => {
      assert.equal(cmd, 'secret-tool');
      const acct = args[args.indexOf('account') + 1];
      if (args[0] === 'lookup') {
        if (!storeMap.has(acct)) return { ok: false, code: 1, stdout: '', stderr: '' };
        return { ok: true, code: 0, stdout: storeMap.get(acct), stderr: '' };
      }
      if (args[0] === 'clear') {
        storeMap.delete(acct);
        return { ok: true, code: 0, stdout: '', stderr: '' };
      }
      return { ok: true, code: 0, stdout: '', stderr: '' };
    },
    execStdinFn: async (cmd, args, stdinText) => {
      assert.equal(cmd, 'secret-tool');
      const acct = args[args.indexOf('account') + 1];
      storeMap.set(acct, stdinText);
      return { ok: true, code: 0, stdout: '', stderr: '' };
    }
  });

  await ks.setSecret('agy-daddy.github:linux1', 'ghp_linux_123');
  assert.equal(await ks.getSecret('agy-daddy.github:linux1'), 'ghp_linux_123');
  await ks.deleteSecret('agy-daddy.github:linux1');
  assert.equal(await ks.getSecret('agy-daddy.github:linux1'), null);
});

test('KeychainStore win32 CRUD via powershell PasswordVault', async () => {
  const storeMap = new Map();
  const ks = new KeychainStore({
    platform: 'win32',
    execFileFn: async (cmd) => {
      assert.equal(cmd, 'powershell');
      const val = storeMap.get('win1');
      if (!val) return { ok: false, code: 1, stdout: '', stderr: 'NOT_FOUND' };
      return { ok: true, code: 0, stdout: `${val}\r\n`, stderr: '' };
    },
    execStdinFn: async (cmd, _args, stdinText) => {
      assert.equal(cmd, 'powershell');
      storeMap.set('win1', stdinText);
      return { ok: true, code: 0, stdout: '', stderr: '' };
    }
  });

  await ks.setSecret('agy-daddy.github:win1', 'ghp_win_999');
  assert.equal(await ks.getSecret('agy-daddy.github:win1'), 'ghp_win_999');
});

test('KeychainStore throws KEYCHAIN_UNAVAILABLE and never falls back to plaintext', async () => {
  const ks = new KeychainStore({
    platform: 'linux',
    execFileFn: async () => ({ ok: false, code: 'ENOENT', stdout: '', stderr: 'spawn secret-tool ENOENT' }),
    execStdinFn: async () => ({ ok: false, code: 'ENOENT', stdout: '', stderr: 'spawn secret-tool ENOENT' })
  });

  await assert.rejects(
    () => ks.setSecret('agy-daddy.github:p1', 'ghp_never_disk'),
    (err) => err.code === 'KEYCHAIN_UNAVAILABLE'
  );
  await assert.rejects(
    () => ks.getSecret('agy-daddy.github:p1'),
    (err) => err.code === 'KEYCHAIN_UNAVAILABLE'
  );
});
