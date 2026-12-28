const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { loadBoot, SRC_DIR } = require('./helpers');

const readSrc = f => fs.readFileSync(path.join(SRC_DIR, f), 'utf8');
const plain = x => JSON.parse(JSON.stringify(x));

function loadQuick() {
  const h = loadBoot();
  h.sandbox.WeakMap = WeakMap;
  for (const f of ['01-cycle.js', '02-sum.js', '08-chat.js', '09a-quick-presets.js']) vm.runInContext(readSrc(f), h.sandbox);
  const get = expr => vm.runInContext(expr, h.sandbox);
  return { h, get, cats: get('CATEGORIES') };
}

test('快捷预设默认顺序：餐饮第一、人情第二，其余按分类默认顺序，未分类/系统分类不参与', () => {
  const { get, cats } = loadQuick();
  const order = plain(get('quickPresetCategories')([], cats).map(c => c.id));
  assert.deepEqual(order.slice(0, 4), ['dining', 'social', 'fruit', 'transport']);
  assert.equal(order.includes('uncat'), false);
  assert.equal(order.length, cats.filter(c => !c.system).length);
  const withCustom = cats.filter(c => !c.system).concat([{ id: 'pet1', name: '宠物', custom: true }, { id: 'toy1', name: '手办', custom: true }]);
  const order2 = plain(get('quickPresetCategories')([], withCustom).map(c => c.id));
  assert.equal(order2[order2.length - 2], 'pet1');
  assert.equal(order2[order2.length - 1], 'toy1');
});

test('快捷预设频率排序：按普通支出次数降序，同次数保持默认顺序，转账/收入/未分类不计入', () => {
  const { get, cats } = loadQuick();
  const records = [
    { type: 'expense', amount: 10, categoryId: 'transport' },
    { type: 'expense', amount: 10, categoryId: 'transport' },
    { type: 'expense', amount: 10, categoryId: 'transport' },
    { type: 'expense', amount: 10, categoryId: 'dining' },
    { type: 'expense', amount: 10, categoryId: 'dining' },
    { type: 'income', amount: 100, categoryId: null, incomeCat: '工资' },
    { type: 'expense', amount: 10, categoryId: 'fruit', transfer: true },
    { type: 'expense', amount: 10, categoryId: null },
    { type: 'expense', amount: 10, categoryId: 'missing' }
  ];
  const order = plain(get('quickPresetCategories')(records, cats).map(c => c.id));
  assert.deepEqual(order.slice(0, 4), ['transport', 'dining', 'social', 'fruit']);
  const tie = plain(get('quickPresetCategories')([{ type: 'expense', categoryId: 'fruit' }], cats).map(c => c.id));
  assert.deepEqual(tie.slice(0, 3), ['fruit', 'dining', 'social']);
  const withCustom = cats.concat([{ id: 'pet1', name: '宠物', custom: true }]);
  const petHeavy = Array.from({ length: 4 }, () => ({ type: 'expense', categoryId: 'pet1' }));
  assert.equal(get('quickPresetCategories')(petHeavy, withCustom)[0].id, 'pet1');
});

test('点击分类/收入的模式切换：分类→金额、收入→金额、非法分类保持原状态', () => {
  const { get, cats } = loadQuick();
  const init = get('quickInitialState')();
  assert.deepEqual(plain(init), { mode: 'cats', type: 'expense', categoryId: null });
  const picked = get('quickPresetSelectCategory')(init, 'dining', cats);
  assert.deepEqual(plain(picked), { mode: 'amounts', type: 'expense', categoryId: 'dining' });
  assert.equal(get('quickPresetSelectCategory')(init, 'uncat', cats), init);
  assert.equal(get('quickPresetSelectCategory')(init, 'nope', cats), init);
  const inc = get('quickPresetSelectIncome')(picked);
  assert.deepEqual(plain(inc), { mode: 'amounts', type: 'income', categoryId: null });
  const back = get('quickPresetSelectCategory')(inc, 'fruit', cats);
  assert.deepEqual(plain(back), { mode: 'amounts', type: 'expense', categoryId: 'fruit' });
});

test('点击收回与互切：点收入再点收入退回、点分类再点分类退回、收入↔分类互切', () => {
  const { get, cats } = loadQuick();
  const init = get('quickInitialState')();
  const inc = get('quickPresetClickIncome')(init);
  assert.deepEqual(plain(inc), { mode: 'amounts', type: 'income', categoryId: null });
  assert.deepEqual(plain(get('quickPresetClickIncome')(inc)), { mode: 'cats', type: 'expense', categoryId: null });
  const cat = get('quickPresetClickCategory')(init, 'dining', cats);
  assert.deepEqual(plain(cat), { mode: 'amounts', type: 'expense', categoryId: 'dining' });
  assert.deepEqual(plain(get('quickPresetClickCategory')(cat, 'dining', cats)), { mode: 'cats', type: 'expense', categoryId: null });
  assert.deepEqual(plain(get('quickPresetClickCategory')(inc, 'fruit', cats)), { mode: 'amounts', type: 'expense', categoryId: 'fruit' });
  assert.deepEqual(plain(get('quickPresetClickIncome')(cat)), { mode: 'amounts', type: 'income', categoryId: null });
  assert.deepEqual(plain(get('quickPresetClickCategory')(cat, 'transport', cats)), { mode: 'amounts', type: 'expense', categoryId: 'transport' });
  assert.equal(get('quickPresetClickCategory')(cat, 'uncat', cats), cat);
});

test('快捷金额生成记录载荷：支出/收入字段正确，非法金额或未选分类返回 null', () => {
  const { get } = loadQuick();
  const expense = get('quickPresetRecord')({ mode: 'amounts', type: 'expense', categoryId: 'dining' }, 20, '2026-12-28');
  assert.deepEqual(plain(expense), { type: 'expense', amount: 20, categoryId: 'dining', date: '2026-12-28', note: '' });
  const income = get('quickPresetRecord')({ mode: 'amounts', type: 'income', categoryId: null }, 100, '2026-12-28');
  assert.deepEqual(plain(income), { type: 'income', amount: 100, incomeCat: '其他', date: '2026-12-28', note: '' });
  assert.equal(get('quickPresetRecord')({ mode: 'amounts', type: 'expense', categoryId: null }, 20, '2026-12-28'), null);
  assert.equal(get('quickPresetRecord')({ mode: 'amounts', type: 'expense', categoryId: 'uncat' }, 20, '2026-12-28'), null);
  assert.equal(get('quickPresetRecord')({ mode: 'amounts', type: 'expense', categoryId: 'dining' }, 0, '2026-12-28'), null);
  assert.equal(get('quickPresetRecord')({ mode: 'amounts', type: 'expense', categoryId: 'dining' }, -5, '2026-12-28'), null);
  assert.equal(get('quickPresetRecord')({ mode: 'amounts', type: 'expense', categoryId: 'dining' }, 'abc', '2026-12-28'), null);
});

test('快捷记账经 addRecords 写入：账本/结余/周期一致、高频分类前移、旧数据兼容无新 schema 字段', () => {
  const { h, get } = loadQuick();
  // 旧数据（没有快捷预设相关字段）直接兼容
  const old = {
    settings: {},
    records: [{ id: 'old1', type: 'expense', amount: 12, categoryId: 'dining', date: '2026-12-28', note: '旧数据' }],
    chat: []
  };
  const { state: oldState } = h.normalize(old);
  assert.equal(oldState.records.length, 1);
  assert.equal('quickPresets' in oldState, false);
  assert.equal('quickFreq' in oldState, false);
  const cats = get('CATEGORIES');
  let order = plain(get('quickPresetCategories')(oldState.records, cats).map(c => c.id));
  assert.equal(order[0], 'dining');

  const addQuick = (st, amount) => {
    const ids = get('addRecords')([get('quickPresetRecord')(st, amount, '2026-12-28')]);
    assert.equal(ids.length, 1);
    return ids[0];
  };
  const transportSt = get('quickPresetSelectCategory')(get('quickInitialState')(), 'transport', cats);
  addQuick(transportSt, 30);
  addQuick(transportSt, 20);
  let s = h.getState();
  assert.equal(s.records.length, 3);
  const lastExpense = s.records[s.records.length - 1];
  assert.equal(lastExpense.type, 'expense');
  assert.equal(lastExpense.categoryId, 'transport');
  assert.equal(lastExpense.amount, 20);
  assert.equal(lastExpense.date, '2026-12-28');
  assert.equal(lastExpense.note, '');
  order = plain(get('quickPresetCategories')(s.records, cats).map(c => c.id));
  assert.equal(order[0], 'transport', '高频分类应前移');
  assert.equal(get('cycleRecords')('2026-12-28').length, 3);
  assert.equal(get('cycleBalance')('2026-12-28'), -62);

  const incomeSt = get('quickPresetSelectIncome')(get('quickInitialState')());
  addQuick(incomeSt, 100);
  s = h.getState();
  const lastIncome = s.records[s.records.length - 1];
  assert.equal(lastIncome.type, 'income');
  assert.equal(lastIncome.incomeCat, '其他');
  assert.equal(lastIncome.amount, 100);
  assert.equal(get('cycleBalance')('2026-12-28'), 38);
  assert.equal(get('sum')(get('cycleRecords')('2026-12-28'), 'expense'), 62);
  assert.equal(get('sum')(get('cycleRecords')('2026-12-28'), 'income'), 100);
  assert.equal('quickPresets' in s, false);
  assert.equal('quickFreq' in s, false);
});
