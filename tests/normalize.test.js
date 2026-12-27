const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBoot } = require('./helpers');

test('旧备份/缺字段状态：深度补默认设置、ai、piggy，不崩', () => {
  const h = loadBoot();
  const { state } = h.normalize({ settings: { theme: 'mint' }, records: [], chat: [] });
  assert.equal(state.settings.theme, 'mint');
  assert.equal(state.settings.ai.enabled, false);
  assert.equal(state.settings.ai.baseUrl, '');
  assert.equal(state.settings.resetDay, 1);
  assert.deepEqual(state.piggy, { total: 0, settled: {}, logs: [] });
  assert.deepEqual(state.chat, []);
});

test('非法金额/日期/分类/颜色/ID/超长名称被规范化或拒绝', () => {
  const h = loadBoot();
  const raw = {
    settings: {},
    customCats: [
      { id: 'customX', name: '宠物<script>', icon: 'bad-icon', color: 'red', preset: 'pet' },
      { id: 'dining', name: '冒充内置' },
      { id: 'bad id"', name: '手办', icon: 'text', color: '#123456', preset: null }
    ],
    catKeywords: { customX: ['猫薄荷', '重复词', '12345'] },
    ledgers: [{ id: 'l1', categoryId: 'customX', budget: Infinity, keywords: ['旧识别词'] }],
    learned: { missing: ['x'] },
    records: [
      { id: 'r1', type: 'expense', amount: '15.5', categoryId: 'dining', date: '2026-02-28', note: '午饭' },
      { id: 'r1', type: 'income', amount: 8000, incomeCat: '工资', date: '2026-12-01' },
      { id: 'bad1', type: 'expense', amount: 0, categoryId: 'dining', date: '2026-02-28' },
      { id: 'bad2', type: 'expense', amount: 10, categoryId: 'dining', date: '2026-02-30' },
      { id: 'bad3', type: 'expense', amount: Infinity, categoryId: 'dining', date: '2026-02-28' },
      { id: 'r4', type: 'expense', amount: 20, categoryId: 'customX', date: '2026-12-02' },
      { id: 'r5', type: 'expense', amount: 30, categoryId: 'missing', date: '2026-12-03' },
      { id: 'r6', type: 'expense', amount: 40, categoryId: 'bad id"', date: '2026-12-04' }
    ],
    piggy: { total: 500, settled: [], logs: null },
    chat: [{ role: 'bot', text: 'hi', cards: 'bad' }]
  };
  const { state, report } = h.normalize(raw);
  assert.equal(report.droppedRecords, 3);
  assert.equal(state.customCats.length, 2);
  const pet = state.customCats[0];
  assert.equal(pet.id, 'customX');
  assert.ok(pet.name.length <= 6 && !/[<>&"']/.test(pet.name));
  assert.equal(pet.icon, 'text');
  assert.equal(pet.color, '#B8B0A2');
  assert.equal(pet.preset, 'pet');
  const figure = state.customCats[1];
  assert.match(figure.id, /^[A-Za-z0-9_-]+$/);
  assert.notEqual(figure.id, 'bad id"');
  assert.ok(state.catKeywords.customX.includes('猫薄荷'));
  assert.ok(state.catKeywords.customX.includes('旧识别词'));
  assert.equal(state.catKeywords.customX.includes('12345'), false);
  assert.equal(state.learned.missing, undefined);
  assert.equal(state.ledgers.length, 1);
  assert.equal(state.ledgers[0].budget, 0);
  assert.deepEqual(state.ledgers[0].keywords, []);
  assert.equal(state.records.length, 5);
  const r1 = state.records[0];
  assert.equal(r1.amount, 15.5);
  assert.equal(r1.ledgerId, null);
  const income = state.records[1];
  assert.notEqual(income.id, 'r1');
  assert.equal(income.type, 'income');
  assert.equal(income.categoryId, null);
  const r4 = state.records.find(r => r.amount === 20);
  assert.equal(r4.ledgerId, 'l1');
  const r5 = state.records.find(r => r.amount === 30);
  assert.equal(r5.categoryId, 'uncat');
  const r6 = state.records.find(r => r.amount === 40);
  assert.equal(r6.categoryId, figure.id);
  assert.deepEqual(state.piggy.logs, []);
  assert.equal(state.piggy.total, 500);
  assert.equal(state.chat[0].cards, null);
});

test('save() 配额不足时只清理较早聊天记录，流水保留并提示', () => {
  let limit = Infinity;
  const h = loadBoot({ setItem: (k, v) => { if (String(v).length > limit) { const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e; } h.store.set(k, String(v)); } });
  const chat = Array.from({ length: 120 }, (_, i) => ({ id: 'm' + i, role: 'bot', text: '长消息'.repeat(200) }));
  h.normalize({ records: [{ id: 'keep', type: 'expense', amount: 15, categoryId: 'dining', date: '2026-12-24', note: '午饭' }], settings: {}, chat });
  limit = 30000;
  const saved = h.save();
  assert.equal(saved, true);
  const after = h.getState();
  assert.equal(after.records.length, 1);
  assert.equal(after.records[0].id, 'keep');
  assert.ok(after.chat.length < 120, '聊天应被压缩到能写入为止，实际 ' + after.chat.length);
  assert.equal(after.chat[after.chat.length - 1].id, 'm119', '应保留最新一条聊天');
  assert.ok(h.toasts.some(t => t.includes('已清理较早的聊天记录')));
  assert.ok(h.sandbox.__gcCalls >= 1);
});
