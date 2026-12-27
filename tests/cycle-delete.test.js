const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { loadAccounting, makeState, logsSum } = require('./helpers');

function seed() {
  const state = makeState({
    settings: { resetDay: 1, cycleAnchor: null, initialBalance: 0, ledgerWarned: { 'l1@2026-11-01': 2, 'l1@2026-10-01': 1 } },
    records: [
      { id: 'oct', type: 'expense', amount: 30, date: '2026-10-12', categoryId: 'transport' },
      { id: 'novIn', type: 'income', amount: 500, date: '2026-11-05', categoryId: null, incomeCat: '工资' },
      { id: 'novOut', type: 'expense', amount: 100, date: '2026-11-10', categoryId: 'dining' },
      { id: 'dec', type: 'expense', amount: 20, date: '2026-12-25', categoryId: 'dining' }
    ],
    piggy: {
      total: 50, settled: {},
      logs: [{ type: 'external', amount: 50, at: new Date(2026, 10, 15, 12).getTime() }]
    },
    lastAction: { type: 'add', recordIds: ['novIn', 'dec'] },
    hiddenCycles: []
  });
  const h = loadAccounting(state, '2026-12-25');
  h.settlePiggy();
  return h;
}

test('删除历史周期：流水与手动储蓄日志一并移除，自动结转重算，总额仍等于日志之和', () => {
  const h = seed();
  const before = JSON.parse(vm.runInContext('JSON.stringify(state.piggy)', h.sandbox));
  assert.equal(before.total, 420);
  assert.equal(before.settled['2026-11-01'], 400);
  assert.equal(h.cycleBalance('2026-11-01'), 400);

  const res = JSON.parse(vm.runInContext("JSON.stringify(deleteCycleData('2026-11-01'))", h.sandbox));
  assert.deepEqual(res, { records: 2, manualLogs: 1, income: 500, expense: 100 });
  assert.deepEqual(h.state.records.map(r => r.id), ['oct', 'dec']);
  assert.ok(h.state.hiddenCycles.includes('2026-11-01'));
  assert.equal(h.sandbox.cycleList().includes('2026-11-01'), false);
  assert.equal(h.state.piggy.logs.some(x => x.type === 'settle' && x.cycle === '2026-11-01'), false);
  assert.equal(h.state.piggy.logs.some(x => x.type === 'external'), false);
  assert.equal(h.state.piggy.total, -30);
  assert.equal(h.state.piggy.total, logsSum(h.state));
  assert.equal(h.state.piggy.settled['2026-11-01'], undefined);
  assert.equal(h.state.settings.ledgerWarned['l1@2026-11-01'], undefined);
  assert.equal(h.state.settings.ledgerWarned['l1@2026-10-01'], 1);
  assert.deepEqual(JSON.parse(JSON.stringify(h.state.lastAction)), { type: 'add', recordIds: ['dec'] });
  assert.equal(h.cycleBalance('2026-11-01'), 0, '被删周期不再计入收支');
  assert.equal(h.cycleBalance('2026-10-01'), -30, '其它周期不受影响');
});

test('当前周期不能删除；删除当前正在查看的历史周期后数据与其它周期仍一致', () => {
  const h = seed();
  const before = JSON.stringify(h.state);
  const cur = JSON.parse(vm.runInContext('JSON.stringify(deleteCycleData(currentCycle()))', h.sandbox));
  assert.equal(cur, null);
  assert.equal(JSON.stringify(h.state), before);

  vm.runInContext("deleteCycleData('2026-10-01')", h.sandbox);
  assert.deepEqual(h.state.records.map(r => r.id), ['novIn', 'novOut', 'dec']);
  assert.ok(h.state.hiddenCycles.includes('2026-10-01'));
  assert.equal(h.cycleBalance('2026-10-01'), 0);
  assert.equal(h.state.piggy.total, logsSum(h.state));
  assert.equal(h.state.piggy.total, 450, '删除最早周期后，剩余最早周期承接期初口径；11 月手动存款 50 + 自动结转 400');
});

test('删除空周期只隐藏；之后同周期补记流水会自动恢复显示；隐藏列表会持久化并过滤非法值', () => {
  const h = seed();
  const res = JSON.parse(vm.runInContext("JSON.stringify(deleteCycleData('2026-09-01'))", h.sandbox));
  assert.deepEqual(res, { records: 0, manualLogs: 0, income: 0, expense: 0 });
  assert.equal(h.sandbox.cycleList().includes('2026-09-01'), false);
  assert.ok(h.state.hiddenCycles.includes('2026-09-01'));
  assert.equal(h.state.records.length, 4);

  h.state.records.push({ id: 'sepNew', type: 'expense', amount: 12, date: '2026-09-20', categoryId: 'dining' });
  assert.ok(h.sandbox.cycleList().includes('2026-09-01'), '补记后即使仍留隐藏标记，也应按有流水恢复显示');
});

test('状态规范化保留合法的已删除周期，去重并丢弃非法日期', () => {
  const { loadBoot } = require('./helpers');
  const h = loadBoot();
  const { state } = h.normalize({
    settings: {}, records: [], chat: [],
    hiddenCycles: ['2026-11-01', '2026-11-01', 'bad-date', null, 20261101, '2026-02-30', '2026-09-01']
  });
  assert.deepEqual(state.hiddenCycles, ['2026-11-01', '2026-09-01']);
});
