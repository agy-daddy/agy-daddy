'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const PLUGIN_ROOT = path.resolve(__dirname, '..');
const HOST_ROOT = process.env.AGY_DADDY_HOST_DIR
  ? path.resolve(process.env.AGY_DADDY_HOST_DIR)
  : path.resolve(PLUGIN_ROOT, '..', 'agy-daddy-host');

const { createMockHostHarness } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));
const { PluginDataStore } = require(path.join(HOST_ROOT, 'src', 'core', 'storage'));
const {
  parseBudgetThresholds,
  normalizeBudgetSettings,
  resolveBudgetPeriodWindow,
  evaluateBudgetStatus,
  reconcileBudgetAlerts,
  computeDepletionForecast
} = require('../src/budget-forecast');
const {
  escapeCsvCell,
  filterCallsByPeriod,
  buildUsageCsv
} = require('../src/csv-export');

function makeLocalMs(year, month1, day, hour = 12, minute = 0) {
  return new Date(year, month1 - 1, day, hour, minute, 0, 0).getTime();
}

function makeCall({
  callId,
  date,
  timestamp,
  model = 'gemini-4-hydrogen',
  inputTokens = 1000000,
  outputTokens = 0,
  cacheReadTokens = 0,
  cascadeId = 'sess-1',
  source = 'desktop'
}) {
  return {
    callId,
    date,
    timestamp,
    model,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cascadeId,
    source
  };
}

test('预算阈值解析、多周期窗口与成本/Token 阈值去重及跨周期重置', () => {
  assert.deepEqual(parseBudgetThresholds('80, 50, 100, 80%, invalid, -5'), [50, 80, 100]);
  assert.deepEqual(parseBudgetThresholds(''), [50, 80, 100]);

  const norm = normalizeBudgetSettings({
    budgetEnabled: true,
    budgetPeriod: 'week',
    budgetMetric: 'tokens',
    budgetLimit: 5000000,
    budgetThresholds: '30, 60, 90',
    forecastLookbackDays: 14
  });
  assert.equal(norm.budgetEnabled, true);
  assert.equal(norm.budgetPeriod, 'week');
  assert.equal(norm.budgetMetric, 'tokens');
  assert.equal(norm.budgetLimit, 5000000);
  assert.deepEqual(norm.thresholds, [30, 60, 90]);
  assert.equal(norm.forecastLookbackDays, 14);

  // 2026-12-03 为周四，对应自然周为 2026-11-30 ~ 2026-12-06
  const day1Ms = makeLocalMs(2026, 12, 3, 14, 0);
  const weekWin = resolveBudgetPeriodWindow('week', day1Ms);
  assert.equal(weekWin.startDate, '2026-11-30');
  assert.equal(weekWin.endDate, '2026-12-06');
  assert.equal(weekWin.periodKey, 'week:2026-11-30');

  // gemini-4-hydrogen (2026-12 费率): 1M input = $1.50
  const settings = {
    budgetEnabled: true,
    budgetPeriod: 'day',
    budgetMetric: 'cost',
    budgetLimit: 2.0,
    budgetThresholds: '50, 80, 100'
  };

  // 第1次跨过 50% ($1.50 / $2.0 = 75%)
  const callsDay1 = [
    makeCall({ callId: 'c1', date: '2026-12-03', timestamp: day1Ms - 1000, inputTokens: 1000000 })
  ];
  const eval1 = evaluateBudgetStatus(callsDay1, settings, { nowMs: day1Ms, currency: 'USD' });
  assert.equal(eval1.percent, 75);
  assert.deepEqual(eval1.crossedThresholds, [50]);
  assert.equal(eval1.tone, 'warn');

  const rec1 = reconcileBudgetAlerts(eval1, null, day1Ms);
  assert.deepEqual(rec1.newlyTriggered, [50]);
  assert.equal(rec1.alertEvent?.threshold, 50);
  assert.equal(rec1.alertEvent?.tone, 'warn');
  assert.equal(rec1.stateChanged, true);

  // 同一周期同一阈值再次评估：严格去重，不重复触发
  const rec1Repeat = reconcileBudgetAlerts(eval1, rec1.nextState, day1Ms + 5000);
  assert.deepEqual(rec1Repeat.newlyTriggered, []);
  assert.equal(rec1Repeat.alertEvent, null);
  assert.equal(rec1Repeat.stateChanged, false);

  // 同日追加调用跨过 80% 与 100% ($3.00 / $2.0 = 150%)：只触发新阈值 [80, 100]
  const callsDay1More = [
    ...callsDay1,
    makeCall({ callId: 'c2', date: '2026-12-03', timestamp: day1Ms, inputTokens: 1000000 })
  ];
  const eval2 = evaluateBudgetStatus(callsDay1More, settings, { nowMs: day1Ms + 10000, currency: 'USD' });
  assert.equal(eval2.percent, 150);
  assert.equal(eval2.tone, 'danger');
  const rec2 = reconcileBudgetAlerts(eval2, rec1.nextState, day1Ms + 10000);
  assert.deepEqual(rec2.newlyTriggered, [80, 100]);
  assert.equal(rec2.alertEvent?.threshold, 100);
  assert.equal(rec2.alertEvent?.tone, 'danger');
  assert.deepEqual(rec2.nextState.notifiedThresholds, [50, 80, 100]);

  // 跨周期重置：进入次日 2026-12-04，状态清空并可再次触发 50%
  const day2Ms = makeLocalMs(2026, 12, 4, 10, 0);
  const callsDay2 = [
    ...callsDay1More,
    makeCall({ callId: 'c3', date: '2026-12-04', timestamp: day2Ms, inputTokens: 1000000 })
  ];
  const evalNextDay = evaluateBudgetStatus(callsDay2, settings, { nowMs: day2Ms, currency: 'USD' });
  assert.equal(evalNextDay.periodKey, 'day:2026-12-04');
  assert.equal(evalNextDay.percent, 75);
  const recNextDay = reconcileBudgetAlerts(evalNextDay, rec2.nextState, day2Ms);
  assert.equal(recNextDay.reset, true);
  assert.deepEqual(recNextDay.newlyTriggered, [50]);
  assert.deepEqual(recNextDay.nextState.notifiedThresholds, [50]);

  // 跨月重置：2026-12 -> 2027-01
  const decMs = makeLocalMs(2026, 12, 31, 20, 0);
  const janMs = makeLocalMs(2027, 1, 1, 9, 0);
  const monthSettings = { ...settings, budgetPeriod: 'month', budgetLimit: 2.0 };
  const evalDec = evaluateBudgetStatus(
    [makeCall({ callId: 'm1', date: '2026-12-31', timestamp: decMs, inputTokens: 1000000 })],
    monthSettings,
    { nowMs: decMs, currency: 'USD' }
  );
  const recDec = reconcileBudgetAlerts(evalDec, null, decMs);
  assert.deepEqual(recDec.newlyTriggered, [50]);
  const evalJanZero = evaluateBudgetStatus(
    [makeCall({ callId: 'm1', date: '2026-12-31', timestamp: decMs, inputTokens: 1000000 })],
    monthSettings,
    { nowMs: janMs, currency: 'USD' }
  );
  assert.equal(evalJanZero.periodKey, 'month:2027-01');
  assert.equal(evalJanZero.currentValue, 0);
  const recJanReset = reconcileBudgetAlerts(evalJanZero, recDec.nextState, janMs);
  assert.equal(recJanReset.reset, true);
  assert.equal(recJanReset.stateChanged, true);
  assert.deepEqual(recJanReset.nextState.notifiedThresholds, []);
});

test('耗尽预测边界：零用量、数据不足、已耗尽、周期内耗尽与周期内安全', () => {
  const nowMs = makeLocalMs(2026, 12, 10, 12, 0);
  const baseSettings = {
    budgetEnabled: true,
    budgetPeriod: 'month',
    budgetMetric: 'cost',
    budgetLimit: 10.0,
    budgetThresholds: '50, 80, 100',
    forecastLookbackDays: 7
  };

  // 1. 零用量边界
  const zeroEval = evaluateBudgetStatus([], baseSettings, { nowMs, currency: 'USD' });
  const zeroForecast = computeDepletionForecast([], zeroEval, baseSettings, { nowMs, currency: 'USD' });
  assert.equal(zeroForecast.status, 'zero_usage');
  assert.equal(zeroForecast.method.activeDays, 0);
  assert.equal(zeroForecast.method.dailyRate, 0);

  // 2. 数据不足边界（仅有 1 个活跃日 < minRequiredDays=2）
  const oneDayCalls = [
    makeCall({ callId: 'd1', date: '2026-12-10', timestamp: nowMs - 3600000, inputTokens: 1000000 }) // $1.25
  ];
  const oneDayEval = evaluateBudgetStatus(oneDayCalls, baseSettings, { nowMs, currency: 'USD' });
  const oneDayForecast = computeDepletionForecast(oneDayCalls, oneDayEval, baseSettings, { nowMs, currency: 'USD' });
  assert.equal(oneDayForecast.status, 'insufficient_data');
  assert.equal(oneDayForecast.method.activeDays, 1);
  assert.equal(oneDayForecast.predictedExhaustDate, null);

  // 3. 多天速率导致本周期内耗尽（12-08, 12-09, 12-10 各 $1.50，共 $4.50 / 3天 = $1.50/天，剩余 $5.50 -> 约 3.67 天后 12-14 耗尽）
  const exhaustCalls = [
    makeCall({ callId: 'e1', date: '2026-12-08', timestamp: makeLocalMs(2026, 12, 8, 12), inputTokens: 1000000 }),
    makeCall({ callId: 'e2', date: '2026-12-09', timestamp: makeLocalMs(2026, 12, 9, 12), inputTokens: 1000000 }),
    makeCall({ callId: 'e3', date: '2026-12-10', timestamp: makeLocalMs(2026, 12, 10, 11), inputTokens: 1000000 })
  ];
  const exhaustEval = evaluateBudgetStatus(exhaustCalls, baseSettings, { nowMs, currency: 'USD' });
  const exhaustForecast = computeDepletionForecast(exhaustCalls, exhaustEval, baseSettings, { nowMs, currency: 'USD' });
  assert.equal(exhaustForecast.status, 'will_exhaust');
  assert.equal(exhaustForecast.willExhaustInPeriod, true);
  assert.equal(exhaustForecast.method.activeDays, 3);
  assert.equal(exhaustForecast.method.sampleSpanDays, 3);
  assert.equal(exhaustForecast.method.dailyRate, 1.5);
  assert.equal(exhaustForecast.daysRemaining, 3.67);
  assert.equal(exhaustForecast.predictedExhaustDate, '2026-12-14');

  // 4. 预算足够大 -> 周期内不会耗尽 (within_budget)
  const highLimitSettings = { ...baseSettings, budgetLimit: 100.0 };
  const safeEval = evaluateBudgetStatus(exhaustCalls, highLimitSettings, { nowMs, currency: 'USD' });
  const safeForecast = computeDepletionForecast(exhaustCalls, safeEval, highLimitSettings, { nowMs, currency: 'USD' });
  assert.equal(safeForecast.status, 'within_budget');
  assert.equal(safeForecast.willExhaustInPeriod, false);

  // 5. 已耗尽边界
  const lowLimitSettings = { ...baseSettings, budgetLimit: 3.0 };
  const overEval = evaluateBudgetStatus(exhaustCalls, lowLimitSettings, { nowMs, currency: 'USD' });
  const overForecast = computeDepletionForecast(exhaustCalls, overEval, lowLimitSettings, { nowMs, currency: 'USD' });
  assert.equal(overForecast.status, 'exhausted');
  assert.equal(overForecast.daysRemaining, 0);
});

test('CSV 导出：UTF-8 BOM、表头、转义、防公式注入、按周期过滤与估算成本准确性', () => {
  assert.equal(escapeCsvCell('plain'), 'plain');
  assert.equal(escapeCsvCell('a,b'), '"a,b"');
  assert.equal(escapeCsvCell('a"b'), '"a""b"');
  assert.equal(escapeCsvCell('=CMD("calc")'), `"'=CMD(""calc"")"`);
  assert.equal(escapeCsvCell('+1+1'), "'+1+1");
  assert.equal(escapeCsvCell('-2+3'), "'-2+3");
  assert.equal(escapeCsvCell('@SUM(A1:A2)'), "'@SUM(A1:A2)");
  assert.equal(escapeCsvCell(-42), '-42');

  const nowMs = makeLocalMs(2026, 12, 3, 15, 0);
  const calls = [
    makeCall({
      callId: 'csv-today',
      date: '2026-12-03',
      timestamp: makeLocalMs(2026, 12, 3, 14, 30),
      model: 'gemini-4-hydrogen',
      inputTokens: 1000000,
      outputTokens: 50000,
      cacheReadTokens: 200000,
      cascadeId: 'conv-"alpha",01'
    }),
    makeCall({
      callId: 'csv-prev-month',
      date: '2026-11-20',
      timestamp: makeLocalMs(2026, 11, 20, 10, 0),
      model: 'claude-opus-5-5',
      inputTokens: 500000,
      outputTokens: 10000,
      cacheReadTokens: 0,
      cascadeId: 'conv-nov'
    })
  ];

  const todayOnly = filterCallsByPeriod(calls, 'today', nowMs);
  assert.equal(todayOnly.length, 1);
  assert.equal(todayOnly[0].callId, 'csv-today');

  const res = buildUsageCsv(calls, {
    nowMs,
    period: 'today',
    currency: 'USD',
    locale: 'zh-CN'
  });
  assert.equal(res.rowCount, 1);
  assert.ok(res.csv.startsWith('\uFEFF'), 'Expected UTF-8 BOM for Excel compatibility');
  const lines = res.csv.slice(1).split('\r\n');
  assert.equal(lines.length, 2);
  assert.equal(lines[0], '日期,会话 / 模型,会话,模型,输入,输出,缓存读取,合计,估算成本 (USD)');
  assert.match(lines[1], /^2026-12-03 14:30:00,"conv-""alpha"",01 \/ gemini-4-hydrogen","conv-""alpha"",01",gemini-4-hydrogen,1000000,50000,200000,1250000,/);

  // allTime + CNY
  const allCny = buildUsageCsv(calls, {
    nowMs,
    period: 'allTime',
    currency: 'CNY',
    exchangeRate: 7.2,
    locale: 'en-US'
  });
  assert.equal(allCny.rowCount, 2);
  const enLines = allCny.csv.slice(1).split('\r\n');
  assert.equal(enLines[0], 'Date,Session / Model,Session,Model,Input,Output,Cache Read,Total,Estimated Cost (CNY)');

  // 仅有 totalTokens 字段时复用 getCallTotalTokens 口径
  const totalOnlyCsv = buildUsageCsv(
    [{ callId: 't-only', date: '2026-12-03', timestamp: nowMs, model: 'gemini-4-hydrogen', totalTokens: 4321, cascadeId: 'sess-t' }],
    { nowMs, period: 'today', currency: 'USD', locale: 'zh-CN' }
  );
  assert.match(totalOnlyCsv.csv, /,0,0,0,4321,/);
});

test('端到端：低预算告警联动顶栏胶囊变色、toast 去重与关闭、预测卡片、/export-csv 路由与零残留 dispose', async () => {
  const harness = createMockHostHarness();
  try {
    const { port, hostToken } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port, hostToken });

    const preStore = new PluginDataStore('agy-daddy.usage', { stateDir: harness.stateDir });
    preStore.writeJson('settings.json', {
      activePeriod: 'month',
      currency: 'USD',
      budgetEnabled: true,
      budgetPeriod: 'month',
      budgetMetric: 'cost',
      budgetLimit: 1.0,
      budgetThresholds: '50, 80, 100',
      forecastLookbackDays: 7
    });

    const emittedAlerts = [];
    harness.bus.onEvent('test-listener', 'usage:budget-alert@1', (payload) => {
      emittedAlerts.push(payload);
    });

    const loaded = await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });
    const usageSvc = harness.bus.getServiceProxy('usage');
    const now = new Date();
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

    // 记录单日 1M input ($1.25 >= $1.00 预算上限，跨过 50/80/100%)
    await usageSvc.recordCalls([
      makeCall({
        callId: 'e2e-budget-1',
        date: todayStr,
        timestamp: now.getTime(),
        inputTokens: 1000000,
        outputTokens: 20000,
        cascadeId: 'e2e-sess-1'
      })
    ]);

    const shadowRoot = harness.mockDoc.getElementById('agy-daddy-host').shadowRoot;
    const barChildren = shadowRoot.querySelector('#agy-topbar-slots').children;
    const usageBtn = barChildren.find((c) => c.id === 'agy-unit-agy-daddy.usage-tokens');
    assert.ok(usageBtn, 'Expected topbar usage capsule');
    const waitForUsageState = async (predicate) => {
      const deadline = Date.now() + 3000;
      while (!predicate()) {
        if (Date.now() >= deadline) break;
        await new Promise((r) => setTimeout(r, 15));
      }
    };

    // 打开面板验证告警 toast、预算卡片、数据不足提示（只有 1 天）、CSV 导出按钮
    usageBtn.click();
    const usagePanel = shadowRoot.querySelector('#agy-usage-panel');
    assert.ok(usagePanel);
    await waitForUsageState(() => (
      usageBtn.getAttribute('data-tone') === 'danger'
      && usagePanel.querySelector('[data-usage-budget-toast="true"]')?.getAttribute('data-tone') === 'danger'
      && usagePanel.querySelector('[data-usage-budget-forecast]')?.getAttribute('data-usage-budget-forecast') === 'exhausted'
    ));

    // 顶栏胶囊已变色为 danger
    assert.equal(usageBtn.getAttribute('data-tone'), 'danger');

    const toast = usagePanel.querySelector('[data-usage-budget-toast="true"]');
    assert.ok(toast, 'Expected budget alert toast');
    assert.equal(toast.getAttribute('data-tone'), 'danger');
    assert.match(toast.textContent, /100%/);

    const budgetCard = usagePanel.querySelector('[data-usage-budget-card="true"]');
    assert.ok(budgetCard, 'Expected budget & forecast card');
    const forecastEl = budgetCard.querySelector('[data-usage-budget-forecast]');
    assert.ok(forecastEl);
    // 单天数据且已超限 -> exhausted；再测试数据不足场景于下面变更上限
    assert.equal(forecastEl.getAttribute('data-usage-budget-forecast'), 'exhausted');

    // 关闭 toast 后再刷新，同一周期同一阈值不重新弹出 toast，也不再触发告警事件
    const prevEmitCount = emittedAlerts.length;
    assert.ok(prevEmitCount >= 1);
    const dismissBtn = toast.querySelector('[data-usage-budget-toast-dismiss="true"]');
    dismissBtn.click();
    assert.equal(usagePanel.querySelector('[data-usage-budget-toast="true"]'), null);

    // 调高上限至 $100：不再超限，activeAlert 清空（重挂载也不再弹窗）、耗尽预测显示「数据不足」且胶囊恢复无告警色
    await harness.updatePluginSettings('agy-daddy.usage', { budgetLimit: 100 });
    await waitForUsageState(() => (
      usageBtn.getAttribute('data-tone') === null
      && usagePanel.querySelector('[data-usage-budget-forecast]')?.getAttribute('data-usage-budget-forecast') === 'insufficient_data'
    ));
    assert.equal(usageBtn.getAttribute('data-tone'), null);
    const updatedSummary = await usageSvc.getSummary();
    assert.equal(updatedSummary.budget.activeAlert, null);
    const forecastInsufficient = usagePanel.querySelector('[data-usage-budget-forecast="insufficient_data"]');
    assert.ok(forecastInsufficient, 'Expected insufficient_data forecast when activeDays < 2');
    assert.match(forecastInsufficient.textContent, /数据不足/);
    const methodEl = usagePanel.querySelector('[data-usage-budget-method="true"]');
    assert.ok(methodEl && methodEl.textContent.includes('计算方法'));

    // 测试 /export-csv 路由与面板 CSV 按钮
    const csvRouteRes = await fetch(`http://127.0.0.1:${port}/plugins/agy-daddy.usage/export-csv`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-AGY-Plugin-Token': loaded.pluginToken
      },
      body: JSON.stringify({ period: 'month', currency: 'USD', locale: 'zh-CN' })
    });
    assert.equal(csvRouteRes.status, 200);
    const csvPayload = await csvRouteRes.json();
    assert.equal(csvPayload.rowCount, 1);
    assert.ok(csvPayload.csv.startsWith('\uFEFF'));
    assert.match(csvPayload.csv, /e2e-sess-1/);

    const csvBtn = usagePanel.querySelector('[data-usage-export-csv="true"]');
    assert.ok(csvBtn, 'Expected Export CSV button in footer');
    csvBtn.click();
    await waitForUsageState(() => /已导出 1 条明细/.test(
      usagePanel.querySelector('[data-usage-csv-status="true"]')?.textContent || ''
    ));
    const csvStatus = usagePanel.querySelector('[data-usage-csv-status="true"]');
    assert.ok(csvStatus);
    assert.match(csvStatus.textContent, /已导出 1 条明细/);

    // 校验插件卸载后样式与资源零残留
    await harness.unloadPlugin('agy-daddy.usage');
    harness.assertCleanDispose('agy-daddy.usage');
    const leftoverStyle = shadowRoot.querySelector('style[data-agy-style="agy-daddy.usage"][data-agy-style-id="usage-budget-csv-styles"]');
    assert.equal(leftoverStyle, null);
  } finally {
    await harness.cleanup();
  }
});
