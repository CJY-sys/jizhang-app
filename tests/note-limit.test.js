const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { loadBoot, SRC_DIR } = require('./helpers');

const readSrc = f => fs.readFileSync(path.join(SRC_DIR, f), 'utf8');

test('规范化：超长备注截断到上限，短备注保留，非字符串仍按空备注', () => {
  const h = loadBoot();
  const limit = vm.runInContext('MAX_NOTE_CHARS', h.sandbox);
  assert.ok(Number.isInteger(limit) && limit > 0);
  const long = '长'.repeat(limit + 25);
  const { state } = h.normalize({
    settings: {},
    records: [
      { id: 'r1', type: 'expense', amount: 15, categoryId: 'dining', date: '2026-12-24', note: long },
      { id: 'r2', type: 'expense', amount: 16, categoryId: 'dining', date: '2026-12-24', note: '午饭' },
      { id: 'r3', type: 'expense', amount: 17, categoryId: 'dining', date: '2026-12-24', note: 12345 }
    ],
    chat: []
  });
  assert.equal(state.records[0].note.length, limit);
  assert.equal(state.records[0].note, long.slice(0, limit));
  assert.equal(state.records[1].note, '午饭');
  assert.equal(state.records[2].note, '');
});

test('addRecords：录入路径超长备注写入时截断', () => {
  const h = loadBoot();
  h.sandbox.WeakMap = WeakMap;
  for (const f of ['01-cycle.js', '02-sum.js', '08-chat.js']) vm.runInContext(readSrc(f), h.sandbox);
  const limit = vm.runInContext('MAX_NOTE_CHARS', h.sandbox);
  const long = 'x'.repeat(limit + 10);
  vm.runInContext(`addRecords([{ type: 'expense', amount: 12, categoryId: 'dining', date: '2026-12-24', note: ${JSON.stringify(long)} }])`, h.sandbox);
  const st = h.getState();
  assert.equal(st.records.length, 1);
  assert.equal(st.records[0].note.length, limit);
  assert.equal(st.records[0].note, long.slice(0, limit));
});

test('AI 解析：超长 note 截断到上限', async () => {
  const h = loadBoot();
  const limit = vm.runInContext('MAX_NOTE_CHARS', h.sandbox);
  const long = 'a'.repeat(limit + 30);
  h.sandbox.AbortController = AbortController;
  h.sandbox.fetch = async () => ({
    ok: true,
    json: async () => ({
      choices: [{ message: { content: JSON.stringify({ items: [{ type: 'expense', amount: 12, category: '餐饮', date: '2026-12-24', note: long }] }) } }]
    })
  });
  vm.runInContext(readSrc('15-ai.js'), h.sandbox);
  vm.runInContext("state.settings.ai = { enabled: true, baseUrl: 'https://example.com', apiKey: 'test', model: 'mock' };", h.sandbox);
  const r = await vm.runInContext("aiParse('午饭 12', null)", h.sandbox);
  assert.equal(r.kind, 'records');
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].note.length, limit);
  assert.equal(r.items[0].note, long.slice(0, limit));
});
