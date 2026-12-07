'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const {
  activate,
  buildPiArgs,
  splitCliArgs,
  extractTextFromPiJsonEvent,
  extractFinalMessageText,
  formatProbeResult
} = require('../src/node');

test('manifest declares T1 isolated world, agents:adapter only, and valid settings.schema.json with probe/browse', () => {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', 'agy-plugin.json'), 'utf8')
  );
  assert.equal(manifest.id, 'community.pi-agent');
  assert.equal(manifest.world, 'isolated');
  assert.deepEqual(manifest.permissions, ['agents:adapter']);
  assert.deepEqual(manifest.contributes?.settings, { schema: './settings.schema.json' });
  assert.ok(Array.isArray(manifest.contributes?.['agents.adapters']));
  assert.equal(manifest.contributes['agents.adapters'][0].id, 'pi');

  const schema = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', 'settings.schema.json'), 'utf8')
  );
  const keys = schema.fields.map((f) => f.key);
  assert.deepEqual(keys, ['binPath', 'model', 'timeoutMs', 'extraArgs']);
  const binField = schema.fields.find((f) => f.key === 'binPath');
  assert.equal(binField.probe?.command, 'pi-agent.probeBinPath');
  assert.equal(binField.probe?.runOnOpen, true);
  assert.equal(binField.browse?.command, 'pi-agent.browseBinPath');
});

test('probeBinPath and browseBinPath commands delegate to host.agents and format install hints', async () => {
  const commands = new Map();
  let probeReturn = { ok: true, found: false, reason: 'command_not_found', path: '' };
  const host = {
    commands: {
      register(id, fn) {
        commands.set(id, fn);
        return () => commands.delete(id);
      }
    },
    agents: {
      registerAdapter(def) {
        return { id: def.id, fullId: `community.pi-agent:${def.id}`, dispose: () => true };
      },
      async probeRuntime() {
        return probeReturn;
      },
      async browseExecutable() {
        return { ok: true, cancelled: false, path: '/opt/homebrew/bin/pi' };
      }
    }
  };

  const handle = activate(host);
  assert.ok(commands.has('pi-agent.probeBinPath'));
  assert.ok(commands.has('pi-agent.browseBinPath'));

  const missing = await commands.get('pi-agent.probeBinPath')({ values: { binPath: '' } });
  assert.equal(missing.found, false);
  assert.match(missing.message['zh-CN'], /npm install -g @mariozechner\/pi-coding-agent/);

  const noExec = formatProbeResult({ ok: true, found: false, reason: 'not_executable' }, '/tmp/pi');
  assert.equal(noExec.found, false);
  assert.match(noExec.message['zh-CN'], /没有执行权限/);

  probeReturn = { ok: true, found: true, resolvedPath: '/opt/homebrew/bin/pi', version: '0.1.0' };
  const ready = await commands.get('pi-agent.probeBinPath')({ values: { binPath: '' } });
  assert.equal(ready.found, true);
  assert.equal(ready.path, '/opt/homebrew/bin/pi');
  assert.match(ready.message['zh-CN'], /0\.1\.0/);

  const browsed = await commands.get('pi-agent.browseBinPath')({});
  assert.equal(browsed.ok, true);
  assert.equal(browsed.path, '/opt/homebrew/bin/pi');

  handle.dispose();
  assert.equal(commands.size, 0);
});

test('buildPiArgs and JSON event extractors handle streaming and fallback events', () => {
  assert.deepEqual(splitCliArgs('--no-session --tools "read,grep"'), ['--no-session', '--tools', 'read,grep']);
  assert.deepEqual(
    buildPiArgs({ fullPrompt: 'hello world' }, { model: 'anthropic/claude-sonnet-4', extraArgs: '--no-session' }),
    ['-p', '--mode', 'json', '--model', 'anthropic/claude-sonnet-4', '--no-session', 'hello world']
  );

  assert.equal(
    extractTextFromPiJsonEvent({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'abc' } }),
    'abc'
  );
  assert.equal(
    extractFinalMessageText({ type: 'message_end', message: { role: 'assistant', content: [{ type: 'text', text: 'final' }] } }),
    'final'
  );
});

test('activate registers pi adapter and streams JSONL output from mock pi process', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-mock-'));
  const mockBin = path.join(tmpDir, 'mock-pi.js');
  fs.writeFileSync(
    mockBin,
    `#!/usr/bin/env node
console.log(JSON.stringify({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'Streamed ' } }));
console.log(JSON.stringify({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'from pi' } }));
`,
    { mode: 0o755 }
  );

  let registeredDef = null;
  const emitted = [];
  const host = {
    agents: {
      registerAdapter(def) {
        registeredDef = def;
        return { id: def.id, fullId: `community.pi-agent:${def.id}`, dispose: () => true };
      }
    }
  };

  const pluginHandle = activate(host);
  assert.ok(registeredDef);
  assert.equal(registeredDef.id, 'pi');
  assert.deepEqual(registeredDef.runtimeCheck, { command: 'pi', configBinPathKey: 'binPath' });
  assert.equal(registeredDef.installGuide?.command, 'npm install -g @mariozechner/pi-coding-agent');
  assert.ok(Array.isArray(registeredDef.installGuide?.steps?.['zh-CN']));
  assert.ok(registeredDef.installGuide.steps['zh-CN'].length >= 3);

  const res = await registeredDef.sendMessage(
    {
      sessionId: 's1',
      cwd: tmpDir,
      config: { binPath: process.execPath, extraArgs: '' },
      signal: { aborted: false },
      emit: (ev) => emitted.push(ev),
      spawn(cmd, args, opts) {
        // Replace first arg with mockBin when running under node
        const child = spawn(process.execPath, [mockBin, ...args], { cwd: opts.cwd, stdio: ['ignore', 'pipe', 'pipe'] });
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', (d) => opts.onStdout?.(d));
        child.stderr.setEncoding('utf8');
        child.stderr.on('data', (d) => opts.onStderr?.(d));
        const waitPromise = new Promise((resolve) => {
          child.on('close', (code, signal) => resolve({ code, signal }));
        });
        return {
          pid: child.pid,
          kill: (sig) => child.kill(sig),
          wait: () => waitPromise
        };
      }
    },
    { prompt: 'hi', fullPrompt: 'hi' }
  );

  assert.equal(res.ok, true);
  assert.equal(res.outputText, 'Streamed from pi');
  assert.deepEqual(emitted.map((e) => e.text).join(''), 'Streamed from pi');

  // Verify ENOENT error message includes actionable install command
  const missingRes = await registeredDef.sendMessage(
    {
      sessionId: 's2',
      cwd: tmpDir,
      config: { binPath: 'pi' },
      signal: { aborted: false },
      emit: () => {},
      spawn(_cmd, _args, opts) {
        opts.onError?.({ code: 'ENOENT', message: 'spawn pi ENOENT' });
        return {
          pid: null,
          kill: () => false,
          wait: async () => ({ code: null, signal: 'ENOENT' })
        };
      }
    },
    { prompt: 'hi', fullPrompt: 'hi' }
  );
  assert.equal(missingRes.ok, false);
  assert.match(missingRes.error, /npm install -g @mariozechner\/pi-coding-agent/);

  pluginHandle.dispose();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
