const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { SRC_DIR } = require('./helpers');

function loadBackup(useAndroid) {
  const saved = [], toasts = [], blobs = [], clicks = [];
  class FakeBlob {
    constructor(parts, opts) { this.parts = parts; this.type = opts && opts.type; blobs.push(this); }
  }
  const sandbox = {
    window: {}, console, Date, Math, Number, String, Array, Object, Set, Map, JSON, RegExp, Error,
    encodeURIComponent, unescape, btoa,
    setTimeout: () => 0, clearTimeout: () => {},
    toast: m => toasts.push(m),
    money: n => Number(n).toFixed(2),
    Blob: FakeBlob,
    URL: { createObjectURL: () => 'blob:test', revokeObjectURL: () => {} },
    document: { createElement: () => ({ click() { clicks.push('click'); } }) }
  };
  sandbox.window = sandbox;
  if (useAndroid) sandbox.Android = { saveFile: (name, b64) => { saved.push({ name, b64 }); return '已保存'; } };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(SRC_DIR, '14-backup.js'), 'utf8'), sandbox);
  return { sandbox, saved, toasts, blobs, clicks };
}

test('CSV 导出：所有字段加引号并转义引号，逗号/换行不串列，公式开头加单引号', () => {
  const h = loadBackup(false);
  const buildCsv = vm.runInContext('buildCsv', h.sandbox);
  const records = [
    { id: 'r1', type: 'expense', amount: 12.5, categoryId: 'c1', ledgerId: 'l1', date: '2026-12-02', note: '他说"好",然后\n换行' },
    { id: 'r2', type: 'income', amount: 8000, incomeCat: '工资', ledgerId: null, date: '2026-12-01', note: '=1+1' },
    { id: 'r3', type: 'expense', amount: 3, categoryId: 'c2', ledgerId: null, date: '2026-12-03', note: '-cmd' },
    { id: 'r4', type: 'expense', amount: 4, categoryId: 'c1', ledgerId: null, date: '2026-12-04', note: '+cmd' },
    { id: 'r5', type: 'expense', amount: 5, categoryId: 'c1', ledgerId: null, date: '2026-12-05', note: '@cmd' },
    { id: 'r6', type: 'expense', amount: 6, categoryId: 'c1', ledgerId: null, date: '2026-12-06', note: '\tcmd' },
    { id: 'r7', type: 'expense', amount: 7, categoryId: 'c1', ledgerId: null, date: '2026-12-07', note: '' }
  ];
  const names = { c1: '餐饮,外卖', c2: '=HYPERLINK("x")' };
  const ledgers = [{ id: 'l1', categoryId: 'c1' }];
  const csv = buildCsv(records, ledgers, id => names[id] || '未分类');
  const lines = csv.split('\r\n');
  assert.equal(lines.length, 8);
  assert.equal(lines[0], '"日期","类型","大类","子账本","金额","备注"');
  assert.equal(lines[1], '"2026-12-01","收入","工资","","8000.00","\'=1+1"');
  assert.equal(lines[2], '"2026-12-02","支出","餐饮,外卖","餐饮,外卖","-12.50","他说""好"",然后\n换行"');
  assert.equal(lines[3], '"2026-12-03","支出","\'=HYPERLINK(""x"")","","-3.00","\'-cmd"');
  assert.equal(lines[4], '"2026-12-04","支出","餐饮,外卖","","-4.00","\'+cmd"');
  assert.equal(lines[5], '"2026-12-05","支出","餐饮,外卖","","-5.00","\'@cmd"');
  assert.equal(lines[6], '"2026-12-06","支出","餐饮,外卖","","-6.00","\'\tcmd"');
  assert.equal(lines[7], '"2026-12-07","支出","餐饮,外卖","","-7.00",""');
});

test('备份剔除 AI 与 STT 的 API Key，其余设置保留', async () => {
  const h = loadBackup(true);
  h.sandbox.todayStr = () => '2026-12-28';
  h.sandbox.exportChatImages = async () => ({});
  h.sandbox.state = {
    records: [],
    settings: {
      theme: 'yellow',
      ai: { enabled: true, baseUrl: 'https://ai.example', apiKey: 'secret-ai', model: 'm' },
      stt: { baseUrl: 'https://stt.example/v1', apiKey: 'secret-stt', model: 'whisper-1', language: 'zh' }
    },
    chat: []
  };
  await vm.runInContext('exportJson()', h.sandbox);
  assert.equal(h.saved.length, 1);
  const jsonText = Buffer.from(h.saved[0].b64, 'base64').toString('utf8');
  assert.equal(jsonText.includes('secret-ai'), false);
  assert.equal(jsonText.includes('secret-stt'), false);
  const obj = JSON.parse(jsonText);
  assert.equal(obj.settings.ai.apiKey, '');
  assert.equal(obj.settings.stt.apiKey, '');
  assert.equal(obj.settings.ai.baseUrl, 'https://ai.example');
  assert.equal(obj.settings.stt.baseUrl, 'https://stt.example/v1');
  assert.equal(obj.settings.stt.model, 'whisper-1');
  assert.equal(obj.settings.stt.language, 'zh');
  assert.equal(obj.settings.theme, 'yellow');
});

test('下载：Android 分支 CSV 带 UTF-8 BOM，JSON 不带 BOM；浏览器分支行为一致', () => {
  const h = loadBackup(true);
  const csvContent = '日期,类型\r\n2026-12-27,支出';
  const jsonContent = '{"records":[]}';
  vm.runInContext(`downloadFile('a.csv', ${JSON.stringify(csvContent)}, 'text/csv', true)`, h.sandbox);
  vm.runInContext(`downloadFile('a.json', ${JSON.stringify(jsonContent)}, 'application/json', false)`, h.sandbox);
  assert.equal(h.saved.length, 2);
  const csvBytes = Buffer.from(h.saved[0].b64, 'base64');
  assert.deepEqual([...csvBytes.subarray(0, 3)], [0xEF, 0xBB, 0xBF]);
  assert.equal(csvBytes.subarray(3).toString('utf8'), csvContent);
  assert.equal(h.saved[0].name, 'a.csv');
  const jsonBytes = Buffer.from(h.saved[1].b64, 'base64');
  assert.equal(jsonBytes[0], 0x7B);
  assert.equal(jsonBytes.toString('utf8'), jsonContent);

  const b = loadBackup(false);
  vm.runInContext(`downloadFile('b.csv', ${JSON.stringify(csvContent)}, 'text/csv', true)`, b.sandbox);
  vm.runInContext(`downloadFile('b.json', ${JSON.stringify(jsonContent)}, 'application/json', false)`, b.sandbox);
  assert.equal(b.blobs.length, 2);
  assert.equal(b.blobs[0].parts[0], '\ufeff' + csvContent);
  assert.equal(b.blobs[1].parts[0], jsonContent);
  assert.equal(b.clicks.length, 2);
});
