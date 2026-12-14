'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  KNOWN_ANCHORS,
  CONTRIBUTION_POINTS,
  RPC_WRITE_ALLOWLIST
} = require('../src/contracts/constants');
const { createScopedRpcClient } = require('../src/core/rpc');
const {
  parseSemver,
  compareSemver,
  satisfies
} = require('../src/contracts/semver');
const {
  validateManifest,
  validateSettingsSchema,
  validateSettingsValues,
  redactWriteOnlySettings,
  evaluateTrustPolicy
} = require('../src/contracts/manifest-validator');

function makeBaseManifest(overrides = {}) {
  return {
    schemaVersion: 1,
    id: 'community.demo',
    publisher: 'community',
    version: '1.2.0',
    displayName: { 'zh-CN': '示例插件', en: 'Demo' },
    engines: { agyDaddy: '^1.0.0', antigravity: '>=2.32.0' },
    main: './src/node.js',
    renderer: './src/renderer.js',
    world: 'isolated',
    permissions: ['dom:write', 'bridge:route'],
    ...overrides
  };
}

test('semver 解析、比较与区间匹配', () => {
  assert.equal(compareSemver('1.2.0', '1.2.1'), -1);
  assert.equal(compareSemver('2.0.0', '2.0.0-alpha.1'), 1);
  assert.equal(satisfies('1.5.2', '^1.0.0'), true);
  assert.equal(satisfies('2.0.0', '^1.0.0'), false);
  assert.equal(satisfies('0.2.5', '^0.2.0'), true);
  assert.equal(satisfies('0.3.0', '^0.2.0'), false);
  assert.equal(satisfies('2.33.0', '>=2.32.0 <3.0.0'), true);
  assert.equal(satisfies('1.0.0', '2.x || 1.x'), true);
  assert.equal(parseSemver('not-a-ver'), null);
});

test('manifest 校验：合法、非法 ID、主世界缺权限、未知贡献点', () => {
  assert.equal(validateManifest(makeBaseManifest()).ok, true);

  const badId = validateManifest(makeBaseManifest({ id: 'invalid_no_dot' }));
  assert.equal(badId.ok, false);

  const mismatchPub = validateManifest(makeBaseManifest({ publisher: 'other' }));
  assert.equal(mismatchPub.ok, false);

  const mainNoPerm = validateManifest(makeBaseManifest({ world: 'main', permissions: ['dom:write'] }));
  assert.equal(mainNoPerm.ok, false);
  assert.match(mainNoPerm.errors.join(' '), /page:main-world/);

  const badContrib = validateManifest(makeBaseManifest({ contributes: { 'unknown.slot': [] } }));
  assert.equal(badContrib.ok, false);

  // migrations 已彻底从 CONTRIBUTION_POINTS 移除
  assert.equal(CONTRIBUTION_POINTS.includes('migrations'), false);
  const legacyMig = validateManifest(makeBaseManifest({ contributes: { migrations: [{ from: 'legacy', files: [] }] } }));
  assert.equal(legacyMig.ok, false);

  // 15 个具名锚点含 4 个原生设置弹窗锚点
  assert.equal(KNOWN_ANCHORS.length, 15);
  for (const a of ['settings.dialog', 'settings.nav', 'settings.content', 'settings.openTrigger']) {
    assert.ok(KNOWN_ANCHORS.includes(a), `Missing anchor: ${a}`);
  }

  const serviceWithRealm = validateManifest(makeBaseManifest({
    provides: {
      services: { demo: { version: '1.0.0', realm: 'page-isolated' } },
      events: ['demo:ping@1'],
      surfaces: ['demo.panel']
    }
  }));
  assert.equal(serviceWithRealm.ok, true);
});

test('声明式设置 schema（含可选 actions）与值校验', () => {
  const schema = {
    version: 1,
    fields: [
      { key: 'enabled', type: 'boolean', default: true },
      { key: 'port', type: 'number', min: 1024, max: 65535, default: 18766 },
      { key: 'mode', type: 'enum', options: ['auto', 'direct'], default: 'auto' }
    ],
    actions: [
      { id: 'probe', command: 'proxy.probe', label: { 'zh-CN': '测试连通性', en: 'Probe' } },
      { id: 'reset', command: 'proxy.reset', label: '重置', args: ['soft'] }
    ]
  };
  assert.equal(validateSettingsSchema(schema).ok, true);

  const sliderPreviewSchema = {
    version: 1,
    fields: [
      {
        key: 'fontSize',
        type: 'number',
        control: 'slider',
        min: 11,
        max: 18,
        step: 1,
        default: 13,
        preview: {
          kind: 'typography-list',
          title: { 'zh-CN': '预览', en: 'Preview' },
          items: [
            { role: 'group', label: 'Group', meta: '2' },
            { role: 'session', label: 'Session', active: true }
          ]
        }
      }
    ]
  };
  assert.equal(validateSettingsSchema(sliderPreviewSchema).ok, true);

  const badSliderPreview = validateSettingsSchema({
    fields: [
      { key: 's1', type: 'number', control: 'slider', default: 13 },
      { key: 's2', type: 'number', control: 'invalid-ctrl', default: 13 },
      { key: 's3', type: 'number', step: 0, preview: { kind: 'unknown', items: [] } }
    ]
  });
  assert.equal(badSliderPreview.ok, false);
  assert.ok(badSliderPreview.errors.length >= 4);

  const badActions = validateSettingsSchema({
    fields: [],
    actions: [
      { id: 'dup', command: 'a.b', label: 'OK' },
      { id: 'dup', command: '', label: '' },
      { id: 'badArgs', command: 'a.c', label: 'Bad', args: 'not-array' }
    ]
  });
  assert.equal(badActions.ok, false);
  assert.ok(badActions.errors.length >= 3);

  const okRes = validateSettingsValues(schema, { port: 20000 });
  assert.equal(okRes.ok, true);
  assert.deepEqual(okRes.values, { enabled: true, port: 20000, mode: 'auto' });

  const badRes = validateSettingsValues(schema, { port: 80, mode: 'invalid' });
  assert.equal(badRes.ok, false);
  assert.equal(badRes.errors.length, 2);

  // visibleWhen、secret 与 writeOnly 校验
  const condSchema = {
    fields: [
      { key: 'tunnelMode', type: 'enum', options: ['quick', 'named'], default: 'quick' },
      { key: 'tunnelHostname', type: 'string', default: '', visibleWhen: { key: 'tunnelMode', equals: 'named' } },
      { key: 'tunnelToken', type: 'string', default: '', secret: true, writeOnly: true, visibleWhen: { key: 'tunnelMode', in: ['named'] } }
    ]
  };
  assert.equal(validateSettingsSchema(condSchema).ok, true);

  const redactedSet = redactWriteOnlySettings(condSchema, {
    tunnelMode: 'named',
    tunnelHostname: 'https://ag.example.com',
    tunnelToken: 'secret-token-abc'
  });
  assert.equal(redactedSet.values.tunnelToken, '');
  assert.equal(redactedSet.values.tunnelHostname, 'https://ag.example.com');
  assert.deepEqual(redactedSet.secretState, { tunnelToken: true });

  const redactedEmpty = redactWriteOnlySettings(condSchema, {
    tunnelMode: 'named',
    tunnelHostname: '',
    tunnelToken: ''
  });
  assert.equal(redactedEmpty.values.tunnelToken, '');
  assert.deepEqual(redactedEmpty.secretState, { tunnelToken: false });

  const badCondSchema = validateSettingsSchema({
    fields: [
      { key: 'a', type: 'string', secret: 'yes', writeOnly: 'yes', visibleWhen: { key: '' } }
    ]
  });
  assert.equal(badCondSchema.ok, false);
  assert.ok(badCondSchema.errors.length >= 3);

  const anyOfCondSchema = validateSettingsSchema({
    fields: [
      { key: 'includeCliSessions', type: 'boolean', default: false },
      { key: 'includeCliTrustedProjects', type: 'boolean', default: false },
      {
        key: 'cliAllow',
        type: 'list',
        default: [],
        visibleWhen: {
          anyOf: [
            { key: 'includeCliSessions', equals: true },
            { key: 'includeCliTrustedProjects', equals: true }
          ]
        }
      },
      {
        key: 'cliBlock',
        type: 'list',
        default: [],
        visibleWhen: [
          { key: 'includeCliSessions', equals: true },
          { key: 'includeCliTrustedProjects', equals: true }
        ]
      }
    ]
  });
  assert.equal(anyOfCondSchema.ok, true);

  const badAnyOfSchema = validateSettingsSchema({
    fields: [
      { key: 'bad1', type: 'string', visibleWhen: { anyOf: [] } },
      { key: 'bad2', type: 'string', visibleWhen: { anyOf: [{ key: '' }] } }
    ]
  });
  assert.equal(badAnyOfSchema.ok, false);
  assert.equal(badAnyOfSchema.errors.length, 2);

  // multiline string 与 ordered-preset-list schema 校验
  const richSchema = validateSettingsSchema({
    fields: [
      { key: 'promptTpl', type: 'string', multiline: true, rows: 8, resetToDefault: true, default: 'hi' },
      {
        key: 'promptModal',
        type: 'string',
        editorMode: 'markdown-modal',
        openButtonLabel: { 'zh-CN': '查看 / 编辑', en: 'Edit' },
        modalTitle: '提示词详情',
        resetToDefault: true,
        default: '# Title'
      },
      {
        key: 'shortcutKey',
        type: 'string',
        editorMode: 'shortcut',
        resetToDefault: true,
        default: 'Alt+Shift+O'
      },
      {
        key: 'quickItems',
        type: 'list',
        default: ['a'],
        itemEditor: {
          kind: 'ordered-preset-list',
          allowCustom: true,
          dynamicPresetsCommand: 'demo.listDynamic',
          dynamicPoolTitle: { 'zh-CN': '动态可添加池', en: 'Dynamic Pool' },
          dynamicEmptyHint: '暂无',
          dynamicAction: {
            id: 'refresh-dynamic',
            command: 'demo.refreshDynamic',
            label: { 'zh-CN': '手动生成', en: 'Generate' }
          },
          presets: [{ id: 'a', label: 'A', text: 'cmd A' }, { id: 'b', label: 'B', text: 'cmd B' }]
        }
      }
    ]
  });
  assert.equal(richSchema.ok, true);

  const badRichSchema = validateSettingsSchema({
    fields: [
      { key: 'promptTpl', type: 'string', multiline: 'yes', rows: 99, resetToDefault: 'yes' },
      { key: 'badModal', type: 'string', editorMode: 'popup-unknown', openButtonLabel: 123, modalTitle: false },
      {
        key: 'quickItems',
        type: 'list',
        itemEditor: {
          kind: 'ordered-preset-list',
          allowCustom: 'no',
          dynamicPresetsCommand: 'bad command!',
          dynamicAction: { command: 'bad cmd', label: '' },
          presets: [{ id: '' }]
        }
      }
    ]
  });
  assert.equal(badRichSchema.ok, false);
  assert.ok(badRichSchema.errors.length >= 10);
});

test('信任分级策略 T0 / T1 / T2 与权限隔离判定', () => {
  const manifest = makeBaseManifest({
    publisher: 'agy-daddy',
    id: 'agy-daddy.power',
    world: 'main',
    permissions: ['dom:write', 'page:main-world', 'rpc:write', 'process:spawn', 'net:outbound:api.example.com']
  });

  const t0 = evaluateTrustPolicy(manifest, 'T0');
  assert.equal(t0.allowed, true);
  assert.equal(t0.nodeIsolation, 'in-process');
  assert.equal(t0.world, 'main');
  assert.equal(t0.autoUpdateAllowed, true);

  // T1 默认禁止高危受限权限
  const t1Denied = evaluateTrustPolicy(manifest, 'T1', []);
  assert.equal(t1Denied.allowed, false);
  assert.equal(t1Denied.nodeIsolation, 'worker');
  assert.ok(t1Denied.denied.includes('page:main-world'));
  assert.ok(t1Denied.denied.includes('rpc:write'));
  assert.equal(t1Denied.world, 'isolated');

  // T1 审查批准后允许
  const t1Approved = evaluateTrustPolicy(manifest, 'T1', ['page:main-world', 'rpc:write', 'process:spawn']);
  assert.equal(t1Approved.allowed, true);
  assert.equal(t1Approved.world, 'main');

  // T2 禁止静默更新并标注未审核
  const t2 = evaluateTrustPolicy(manifest, 'T2', []);
  assert.equal(t2.allowed, false);
  assert.equal(t2.badge, '未审核');
  assert.equal(t2.autoUpdateAllowed, false);
  assert.ok(t2.denied.includes('net:outbound:api.example.com'));
});

test('RPC_WRITE_ALLOWLIST 放行 DeleteCascadeTrajectory 且 createScopedRpcClient 强制权限门禁', async () => {
  assert.equal(RPC_WRITE_ALLOWLIST.includes('DeleteCascadeTrajectory'), true);

  const calls = [];
  const transport = {
    getOrigin: async () => 'https://127.0.0.1:50001',
    call: async (method, body) => {
      calls.push({ method, body });
      return { ok: true, method };
    }
  };

  const readOnlyRpc = createScopedRpcClient('agy-daddy.reader', ['rpc:read'], transport);
  await assert.rejects(
    () => readOnlyRpc.call('DeleteCascadeTrajectory', { cascadeId: 'cid-1' }),
    /RPC_PERMISSION_DENIED/
  );

  const writeRpc = createScopedRpcClient('agy-daddy.writer', ['rpc:read', 'rpc:write'], transport);
  const res = await writeRpc.call('DeleteCascadeTrajectory', { cascadeId: 'cid-1' });
  assert.equal(res.ok, true);
  assert.equal(res.method, 'DeleteCascadeTrajectory');
  assert.deepEqual(calls, [{ method: 'DeleteCascadeTrajectory', body: { cascadeId: 'cid-1' } }]);

  await assert.rejects(
    () => writeRpc.call('DropAllTrajectories', {}),
    /RPC_METHOD_BLOCKED/
  );
});

test('enum 字段支持 optionsCommand 动态拉取且校验不误拦截新档位', () => {
  const dynSchema = {
    fields: [
      {
        key: 'thinkingLevel',
        type: 'enum',
        default: 'high',
        options: ['low', 'medium', 'high', 'xhigh'],
        optionsCommand: 'demo.listThinkingLevels'
      },
      {
        key: 'staticMode',
        type: 'enum',
        default: 'auto',
        options: ['auto', 'manual']
      },
      {
        key: 'noStaticOpts',
        type: 'enum',
        default: 'minimal',
        optionsCommand: 'demo.listThinkingLevels'
      }
    ]
  };
  assert.equal(validateSettingsSchema(dynSchema).ok, true);

  const badCmdSchema = validateSettingsSchema({
    fields: [
      {
        key: 'badEnum',
        type: 'enum',
        options: ['a'],
        optionsCommand: 'bad command with spaces'
      }
    ]
  });
  assert.equal(badCmdSchema.ok, false);

  const validDyn = validateSettingsValues(dynSchema, {
    thinkingLevel: 'minimal',
    staticMode: 'manual',
    noStaticOpts: 'off'
  });
  assert.equal(validDyn.ok, true);
  assert.equal(validDyn.values.thinkingLevel, 'minimal');
  assert.equal(validDyn.values.noStaticOpts, 'off');

  const invalidStatic = validateSettingsValues(dynSchema, {
    thinkingLevel: 'minimal',
    staticMode: 'invalid-static'
  });
  assert.equal(invalidStatic.ok, false);
  assert.ok(invalidStatic.errors.some((e) => e.includes('staticMode')));
});

test('ui:desktop-overlay 权限分级与 desktop.overlay 贡献点校验', () => {
  const manifest = makeBaseManifest({
    permissions: ['ui:desktop-overlay'],
    contributes: {
      'desktop.overlay': { id: 'pet', defaultWidth: 220, defaultHeight: 200 }
    }
  });
  assert.equal(validateManifest(manifest).ok, true);

  const badWidth = validateManifest(makeBaseManifest({
    contributes: { 'desktop.overlay': { id: 'pet', defaultWidth: 500 } }
  }));
  assert.equal(badWidth.ok, false);

  const t0 = evaluateTrustPolicy(manifest, 'T0', []);
  assert.equal(t0.allowed, true);
  assert.ok(t0.granted.includes('ui:desktop-overlay'));

  const t1 = evaluateTrustPolicy(manifest, 'T1', []);
  assert.equal(t1.allowed, true);
  assert.equal(t1.nodeIsolation, 'worker');
  assert.ok(t1.needsConfirmation.includes('ui:desktop-overlay'));

  const t2Denied = evaluateTrustPolicy(manifest, 'T2', []);
  assert.equal(t2Denied.allowed, false);
  assert.ok(t2Denied.denied.includes('ui:desktop-overlay'));

  const t2Granted = evaluateTrustPolicy(manifest, 'T2', ['ui:desktop-overlay']);
  assert.equal(t2Granted.allowed, true);
});
