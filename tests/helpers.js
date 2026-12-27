const fs = require('fs');
const path = require('path');
const vm = require('vm');

const APP_DIR = path.join(__dirname, '..', 'app');
const SRC_DIR = path.join(APP_DIR, 'src');

function readApp(name) { return fs.readFileSync(path.join(APP_DIR, name), 'utf8'); }
function readSrc(name) { return fs.readFileSync(path.join(SRC_DIR, name), 'utf8'); }

// 只加载纯解析器（keywords.js + parser.js），不依赖 DOM
function loadParser() {
  const sandbox = { window: {}, console, Date, Math, Number, String, Array, Object, Set, RegExp, JSON };
  vm.createContext(sandbox);
  vm.runInContext(readApp('keywords.js'), sandbox);
  vm.runInContext(readApp('parser.js'), sandbox);
  return sandbox.window.Parser;
}

// 加载 00-boot.js 的状态默认值 / 规范化 / save，DOM 无关；localStorage 用内存 Map 模拟
function loadBoot(options = {}) {
  const store = new Map();
  const toasts = [];
  const sandbox = {
    window: null, console, Date, Math, Number, String, Array, Object, Set, Map, JSON, RegExp, Error,
    parseFloat, parseInt, isNaN, setTimeout, clearTimeout,
    localStorage: {
      getItem: k => store.has(k) ? store.get(k) : null,
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: k => store.delete(k)
    },
    toast: m => toasts.push(m),
    gcChatImages: () => { sandbox.__gcCalls = (sandbox.__gcCalls || 0) + 1; }
  };
  sandbox.window = sandbox;
  if (options.setItem) sandbox.localStorage.setItem = options.setItem;
  vm.createContext(sandbox);
  vm.runInContext(readApp('icons.js'), sandbox);
  vm.runInContext(readApp('keywords.js'), sandbox);
  vm.runInContext(readApp('parser.js'), sandbox);
  vm.runInContext(readSrc('00-boot.js'), sandbox);
  // normalizeState 用到的函数在真实 bundle 里由后续模块提升；测试按同样作用域加载真实实现
  for (const f of ['02a-cats.js', '03-piggy-settle.js', '04-piggy-view.js']) vm.runInContext(readSrc(f), sandbox);
  return {
    sandbox, store, toasts,
    normalize(raw) {
      sandbox.__input = raw;
      const out = vm.runInContext('state = __input; globalThis.__report = normalizeState(); JSON.stringify(state)', sandbox);
      return { state: JSON.parse(out), report: sandbox.__report };
    },
    getState() { return JSON.parse(vm.runInContext('JSON.stringify(state)', sandbox)); },
    save() { return vm.runInContext('save()', sandbox); }
  };
}

// 加载周期 / 汇总 / 储蓄罐纯函数（01 + 02 + 03），DOM 无关
function loadAccounting(initialState, today = '2026-12-24') {
  let currentToday = today;
  const state = initialState;
  const sandbox = {
    state, ui: { cycleStart: null }, console, Date, Math, Number, String, Array, Object, Set, JSON,
    save() {},
    todayStr: () => currentToday,
    fmtDate(d) { const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; },
    pad(n) { return String(n).padStart(2, '0'); },
    roundMoney(n) { const v = Number(n); return Number.isFinite(v) ? Math.round((v + Number.EPSILON) * 100) / 100 : 0; },
    sum(records, type) { return sandbox.roundMoney(records.filter(r => r.type === type).reduce((s, r) => s + (Number(r.amount) || 0), 0)); },
    addRecords(items) {
      const ids = [];
      for (const it of items) {
        const r = Object.assign({ id: 'r' + state.records.length, ledgerId: null, createdAt: Date.now() }, it);
        state.records.push(r); ids.push(r.id);
      }
      return ids;
    }
  };
  vm.createContext(sandbox);
  for (const f of ['01-cycle.js', '02-sum.js', '03-piggy-settle.js']) vm.runInContext(readSrc(f), sandbox);
  return {
    state, sandbox,
    setToday(v) { currentToday = v; },
    settlePiggy: () => vm.runInContext('settlePiggy()', sandbox),
    piggyIn: (amount, fromBalance) => vm.runInContext(`piggyIn(${Number(amount)}, ${fromBalance ? 'true' : 'false'})`, sandbox),
    piggyOut: amount => vm.runInContext(`piggyOut(${Number(amount)})`, sandbox),
    cycleBalance: cs => vm.runInContext(`cycleBalance(${JSON.stringify(cs)})`, sandbox),
    cycleNet: cs => vm.runInContext(`cycleNet(${JSON.stringify(cs)})`, sandbox),
    firstCycle: () => vm.runInContext('firstCycle()', sandbox),
    cycleRecords: cs => vm.runInContext(`cycleRecords(${JSON.stringify(cs)})`, sandbox).map(x => Object.assign({}, x))
  };
}

function makeState(overrides = {}) {
  return Object.assign({
    settings: { resetDay: 1, cycleAnchor: null, initialBalance: 0 },
    records: [],
    piggy: { total: 0, settled: {}, logs: [] }
  }, overrides);
}
function logsSum(state) {
  return Math.round(state.piggy.logs.reduce((s, x) => s + x.amount, 0) * 100) / 100;
}

module.exports = { loadParser, loadBoot, loadAccounting, makeState, logsSum, APP_DIR, SRC_DIR };
