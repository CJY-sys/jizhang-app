const test = require('node:test');
const assert = require('node:assert/strict');
const { loadAccounting, makeState, logsSum } = require('./helpers');

test('P0-1 改重置日重新对账，不再重复结转', () => {
  const s = makeState({ records: [
    { type: 'income', amount: 1000, date: '2026-01-05' },
    { type: 'expense', amount: 400, date: '2026-01-10' }
  ] });
  const a = loadAccounting(s);
  a.settlePiggy();
  assert.equal(s.piggy.total, 600);
  assert.equal(logsSum(s), 600);
  s.settings.resetDay = 15;
  a.settlePiggy();
  assert.equal(s.piggy.total, 600);
  assert.equal(logsSum(s), 600);
  assert.equal(Object.keys(s.piggy.settled).includes('2026-01-01'), false);
  assert.equal(s.piggy.settled['2025-12-15'], 600);
  s.settings.resetDay = 1;
  a.settlePiggy();
  assert.equal(s.piggy.total, 600);
  assert.equal(s.piggy.logs.filter(x => x.type === 'settle').length, 1);
});

test('P0-2 删除最早周期最后一笔后撤销旧结转、期初只算一次', () => {
  const s = makeState({ settings: { resetDay: 1, cycleAnchor: null, initialBalance: 1000 }, records: [
    { type: 'income', amount: 500, date: '2025-12-20' },
    { type: 'income', amount: 1000, date: '2026-01-05' },
    { type: 'expense', amount: 400, date: '2026-01-10' }
  ] });
  const a = loadAccounting(s);
  a.settlePiggy();
  assert.equal(s.piggy.total, 2100);
  s.records = s.records.filter(r => r.date !== '2025-12-20');
  a.settlePiggy();
  assert.equal(s.piggy.total, 1600);
  assert.equal(logsSum(s), 1600);
  assert.deepEqual(Object.keys(s.piggy.settled), ['2026-01-01']);
});

test('P0-3 转账在当期计入结余与结转；删除手动日志对应记录会体现在重算（UI 侧已禁止）', () => {
  const s = makeState({ records: [{ type: 'income', amount: 1000, date: '2026-12-05' }] });
  const a = loadAccounting(s, '2026-12-24');
  a.piggyIn(100, true);
  assert.equal(s.piggy.total, 100);
  assert.equal(logsSum(s), 100);
  assert.equal(a.cycleBalance('2026-12-01'), 900);
  // 进入下一周期：12 月已结束，自动结转净结余 900；罐内 = 手动转入 100 + 自动 900
  a.setToday('2027-01-05');
  a.settlePiggy();
  assert.equal(s.piggy.total, 1000);
  assert.equal(logsSum(s), 1000);
  assert.equal(a.cycleBalance('2027-01-01'), 0);
  // 已有存款不影响账本；取出减少罐内并计入当期收入
  a.piggyIn(200, false);
  assert.equal(s.piggy.total, 1200);
  assert.equal(a.cycleBalance('2027-01-01'), 0);
  a.piggyOut(50);
  assert.equal(s.piggy.total, 1150);
  assert.equal(a.cycleBalance('2027-01-01'), 50);
  assert.equal(logsSum(s), 1150);
});

test('P0-4 期初余额只计入最早一期，账本/统计口径一致', () => {
  const s = makeState({ settings: { resetDay: 1, cycleAnchor: null, initialBalance: 1000 }, records: [
    { type: 'income', amount: 100, date: '2026-01-05' },
    { type: 'expense', amount: 50, date: '2026-02-05' }
  ] });
  const a = loadAccounting(s);
  assert.equal(a.firstCycle(), '2026-01-01');
  assert.equal(a.cycleBalance('2026-01-01'), 1100);
  assert.equal(a.cycleBalance('2026-02-01'), -50);
  assert.equal(a.cycleNet('2026-01-01'), 1100);
  assert.equal(a.cycleNet('2026-02-01'), -50);
});

test('P0-1 补丁 手动开始新一期不与之前的自然周期重叠', () => {
  const s = makeState({ settings: { resetDay: 15, cycleAnchor: '2026-02-20', initialBalance: 0 }, records: [
    { type: 'income', amount: 1000, date: '2026-02-18' }, // 锚点前：属于 02-15 ~ 02-19 的短周期
    { type: 'expense', amount: 300, date: '2026-02-21' }, // 锚点后：属于锚点当期
    { type: 'income', amount: 200, date: '2026-03-02' } // 仍在锚点当期
  ] });
  const a = loadAccounting(s, '2026-03-05');
  assert.equal(a.firstCycle(), '2026-02-15');
  assert.equal(a.sandbox.nextResetAfter('2026-02-15'), '2026-02-20');
  assert.equal(a.cycleBalance('2026-02-15'), 1000);
  assert.equal(a.cycleBalance('2026-02-20'), -100);
  a.settlePiggy();
  // 只有已结束的短周期 02-15~02-19 被结转；锚点当期（到 03-14）还没结束
  assert.equal(s.piggy.total, 1000);
  assert.equal(logsSum(s), 1000);
  assert.deepEqual(Object.keys(s.piggy.settled), ['2026-02-15']);
  // 3/15 后锚点当期结束，结转 -100；之前短周期仍是 1000，不会重叠重复
  a.setToday('2026-03-15');
  a.settlePiggy();
  assert.equal(s.piggy.settled['2026-02-15'], 1000);
  assert.equal(s.piggy.settled['2026-02-20'], -100);
  assert.equal(s.piggy.total, 900);
  assert.equal(logsSum(s), 900);
});

test('P0-1 再次修改 cycleAnchor 也不会留下孤立旧周期重复入罐', () => {
  const s = makeState({ settings: { resetDay: 15, cycleAnchor: null, initialBalance: 0 }, records: [
    { type: 'income', amount: 1000, date: '2026-01-20' },
    { type: 'expense', amount: 200, date: '2026-02-21' }
  ] });
  const a = loadAccounting(s, '2026-03-20');
  s.settings.cycleAnchor = '2026-02-20';
  a.settlePiggy();
  const first = s.piggy.total;
  assert.equal(logsSum(s), first);
  // 再往后一个月重新开始一期，旧锚点周期成为已结束周期，应被正确结转且不重复
  a.setToday('2026-04-10');
  s.settings.cycleAnchor = '2026-04-10';
  a.settlePiggy();
  assert.equal(logsSum(s), s.piggy.total);
  // 从流水按当前规则重算的期望：1/20 收入 1000 属于 1/15~2/14 周期；2/21 支出 200 属于 2/20~3/14 锚点周期
  assert.equal(s.piggy.total, 800);
});
