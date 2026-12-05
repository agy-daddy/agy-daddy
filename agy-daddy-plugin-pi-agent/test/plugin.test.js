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
  extractFinalMessageText
} = require('../src/node');

test('manifest declares T1 isolated world and agents:adapter permission only', () => {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', 'agy-plugin.json'), 'utf8')
  );
  assert.equal(manifest.id, 'community.pi-agent');
  assert.equal(manifest.world, 'isolated');
  assert.deepEqual(manifest.permissions, ['agents:adapter']);
  assert.ok(Array.isArray(manifest.contributes?.['agents.adapters']));
  assert.equal(manifest.contributes['agents.adapters'][0].id, 'pi');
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

  pluginHandle.dispose();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
